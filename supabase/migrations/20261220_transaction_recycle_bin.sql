-- ============================================================================
-- Migration: 20261220_transaction_recycle_bin.sql
-- 功能：交易回收桶與刪除紀錄快照機制（預設保留 30 天、一鍵還原、管理員永久清除）
-- 說明：本腳本具備完整冪等性 (idempotent)，可安全重複執行；
--       對舊版 App 100% 向後相容（2 參數呼叫與觸發器皆會自動留存快照）。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 擴充 public.deleted_transactions 欄位、索引與 UPDATE RLS 政策
-- ----------------------------------------------------------------------------
ALTER TABLE public.deleted_transactions
    ADD COLUMN IF NOT EXISTS snapshot JSONB;

ALTER TABLE public.deleted_transactions
    ADD COLUMN IF NOT EXISTS splits_snapshot JSONB;

ALTER TABLE public.deleted_transactions
    ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.deleted_transactions
    ADD COLUMN IF NOT EXISTS deleted_by_name TEXT;

ALTER TABLE public.deleted_transactions
    ADD COLUMN IF NOT EXISTS delete_source TEXT DEFAULT 'manual';

CREATE INDEX IF NOT EXISTS idx_deleted_transactions_ledger_deleted_at
    ON public.deleted_transactions (ledger_id, deleted_at DESC);

ALTER TABLE public.deleted_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "帳本成員可更新墓碑快照" ON public.deleted_transactions;
CREATE POLICY "帳本成員可更新墓碑快照" ON public.deleted_transactions
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    )
    WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- ----------------------------------------------------------------------------
-- 2. 升級 BEFORE DELETE 觸發器：任何途徑刪除交易時自動保存完整快照
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_transaction_deletion()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.deleted_transactions (id, ledger_id, snapshot, deleted_at)
    VALUES (OLD.id, OLD.ledger_id, to_jsonb(OLD), timezone('utc'::text, now()))
    ON CONFLICT (id) DO UPDATE SET
        snapshot = COALESCE(public.deleted_transactions.snapshot, EXCLUDED.snapshot),
        deleted_at = EXCLUDED.deleted_at;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.log_transaction_deletion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_log_transaction_deletion ON public.transactions;
CREATE TRIGGER tr_log_transaction_deletion
    BEFORE DELETE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.log_transaction_deletion();

-- ----------------------------------------------------------------------------
-- 3. 升級 public.secure_delete_transaction（保留 2 參數預設向後相容）
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.secure_delete_transaction(UUID, UUID);

CREATE OR REPLACE FUNCTION public.secure_delete_transaction(
    p_tx_id UUID,
    p_ledger_id UUID,
    p_deleted_by UUID DEFAULT NULL,
    p_deleted_by_name TEXT DEFAULT NULL,
    p_delete_source TEXT DEFAULT 'manual'
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_actual_ledger_id UUID;
    v_target_ledger_id UUID;
    v_tx_snapshot JSONB;
    v_splits_snapshot JSONB := '[]'::jsonb;
    v_safe_deleted_by UUID := NULL;
    v_safe_source TEXT := 'manual';
BEGIN
    SELECT ledger_id INTO v_actual_ledger_id
    FROM public.transactions
    WHERE id = p_tx_id;

    v_target_ledger_id := COALESCE(v_actual_ledger_id, p_ledger_id);

    IF v_target_ledger_id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'ledger_id_required',
            'message', '缺少帳本識別碼，無法刪除交易',
            'id', p_tx_id
        );
    END IF;

    IF v_target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本母本受保護，不可刪除',
            'id', p_tx_id
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_target_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限刪除此筆交易',
            'id', p_tx_id
        );
    END IF;

    -- 3.1 刪除前先完整擷取交易與分帳明細快照
    SELECT to_jsonb(t) INTO v_tx_snapshot
    FROM public.transactions t
    WHERE t.id = p_tx_id AND t.ledger_id = v_target_ledger_id;

    SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb) INTO v_splits_snapshot
    FROM public.transaction_splits s
    WHERE s.transaction_id = p_tx_id;

    IF p_deleted_by IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = p_deleted_by) THEN
        v_safe_deleted_by := p_deleted_by;
    END IF;

    IF p_delete_source IN ('manual', 'duplicate_merge', 'offline_sync') THEN
        v_safe_source := p_delete_source;
    ELSE
        v_safe_source := 'manual';
    END IF;

    -- 3.2 刪除分帳明細
    DELETE FROM public.transaction_splits WHERE transaction_id = p_tx_id;

    -- 3.3 寫入墓碑表與完整快照（僅在 ledger 存在時記錄，防止外鍵違規）
    IF EXISTS (SELECT 1 FROM public.ledgers WHERE id = v_target_ledger_id) THEN
        INSERT INTO public.deleted_transactions (
            id,
            ledger_id,
            deleted_at,
            snapshot,
            splits_snapshot,
            deleted_by,
            deleted_by_name,
            delete_source
        )
        VALUES (
            p_tx_id,
            v_target_ledger_id,
            timezone('utc'::text, now()),
            v_tx_snapshot,
            v_splits_snapshot,
            v_safe_deleted_by,
            NULLIF(trim(COALESCE(p_deleted_by_name, '')), ''),
            v_safe_source
        )
        ON CONFLICT (id) DO UPDATE SET
            deleted_at = timezone('utc'::text, now()),
            snapshot = COALESCE(EXCLUDED.snapshot, public.deleted_transactions.snapshot),
            splits_snapshot = CASE
                WHEN jsonb_typeof(EXCLUDED.splits_snapshot) = 'array' AND jsonb_array_length(EXCLUDED.splits_snapshot) > 0
                    THEN EXCLUDED.splits_snapshot
                ELSE public.deleted_transactions.splits_snapshot
            END,
            deleted_by = COALESCE(EXCLUDED.deleted_by, public.deleted_transactions.deleted_by),
            deleted_by_name = COALESCE(EXCLUDED.deleted_by_name, public.deleted_transactions.deleted_by_name),
            delete_source = COALESCE(EXCLUDED.delete_source, public.deleted_transactions.delete_source);
    END IF;

    -- 3.4 刪除主交易記錄
    DELETE FROM public.transactions
    WHERE id = p_tx_id AND ledger_id = v_target_ledger_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_tx_id,
        'snapshot_saved', v_tx_snapshot IS NOT NULL
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_tx_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_delete_transaction(UUID, UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_transaction(UUID, UUID, UUID, TEXT, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. 新增：一鍵還原已刪除交易（含分帳快照與外鍵安全檢查）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.secure_restore_deleted_transaction(
    p_tx_id UUID,
    p_ledger_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_record public.deleted_transactions%ROWTYPE;
    v_snap JSONB;
    v_splits JSONB;
    v_split_item JSONB;
    v_creator_id UUID := NULL;
    v_category_id UUID := NULL;
    v_paid_by UUID := NULL;
    v_completed_by UUID := NULL;
    v_account_id UUID := NULL;
    v_linked_tx_id UUID := NULL;
    v_split_user_id UUID := NULL;
    v_split_id UUID := NULL;
    v_restored_tx JSONB;
BEGIN
    IF p_tx_id IS NULL OR p_ledger_id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'invalid_params',
            'message', '缺少交易或帳本識別碼，無法還原'
        );
    END IF;

    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本母本受保護，無法還原修改'
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限還原此筆交易'
        );
    END IF;

    SELECT * INTO v_record
    FROM public.deleted_transactions
    WHERE id = p_tx_id AND ledger_id = p_ledger_id;

    IF NOT FOUND OR v_record.snapshot IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'snapshot_not_found',
            'message', '找不到可供還原的交易快照（可能已過期清除或為系統升級前刪除）',
            'id', p_tx_id
        );
    END IF;

    v_snap := v_record.snapshot;
    v_splits := v_record.splits_snapshot;

    -- 4.1 外鍵安全檢查（避免原本成員或分類已移除導致還原失敗）
    IF NULLIF(v_snap->>'creator_id', '') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.profiles WHERE id = (v_snap->>'creator_id')::uuid) THEN
            v_creator_id := (v_snap->>'creator_id')::uuid;
        END IF;
    END IF;

    IF NULLIF(v_snap->>'paid_by', '') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.profiles WHERE id = (v_snap->>'paid_by')::uuid) THEN
            v_paid_by := (v_snap->>'paid_by')::uuid;
        END IF;
    END IF;

    IF NULLIF(v_snap->>'completed_by', '') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.profiles WHERE id = (v_snap->>'completed_by')::uuid) THEN
            v_completed_by := (v_snap->>'completed_by')::uuid;
        END IF;
    END IF;

    IF NULLIF(v_snap->>'category_id', '') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.categories WHERE id = (v_snap->>'category_id')::uuid) THEN
            v_category_id := (v_snap->>'category_id')::uuid;
        END IF;
    END IF;

    IF NULLIF(v_snap->>'account_id', '') IS NOT NULL THEN
        v_account_id := (v_snap->>'account_id')::uuid;
    END IF;

    IF NULLIF(v_snap->>'linked_transaction_id', '') IS NOT NULL THEN
        v_linked_tx_id := (v_snap->>'linked_transaction_id')::uuid;
    END IF;

    -- 4.2 還原主交易紀錄（保留原 ID、原交易時間與所有內容欄位）
    INSERT INTO public.transactions (
        id,
        ledger_id,
        creator_id,
        category_id,
        amount,
        type,
        paid_by,
        merchant,
        payment_method,
        account_id,
        is_reconciled,
        transacted_at,
        note,
        image_url,
        is_settled,
        completed_by,
        completed_at,
        reminder_date,
        completion_note,
        linked_transaction_id,
        reminder_target,
        created_at,
        updated_at
    )
    VALUES (
        p_tx_id,
        p_ledger_id,
        v_creator_id,
        v_category_id,
        COALESCE(NULLIF(v_snap->>'amount', '')::numeric, 0),
        CASE
            WHEN (v_snap->>'type') IN ('expense', 'income', 'transfer', 'memo') THEN v_snap->>'type'
            ELSE 'expense'
        END,
        v_paid_by,
        v_snap->>'merchant',
        COALESCE(NULLIF(v_snap->>'payment_method', ''), 'cash'),
        v_account_id,
        COALESCE(NULLIF(v_snap->>'is_reconciled', '')::boolean, false),
        COALESCE(NULLIF(v_snap->>'transacted_at', '')::timestamptz, timezone('utc'::text, now())),
        v_snap->>'note',
        v_snap->>'image_url',
        COALESCE(NULLIF(v_snap->>'is_settled', '')::boolean, false),
        v_completed_by,
        NULLIF(v_snap->>'completed_at', '')::timestamptz,
        v_snap->>'reminder_date',
        v_snap->>'completion_note',
        v_linked_tx_id,
        COALESCE(NULLIF(v_snap->>'reminder_target', ''), 'family'),
        COALESCE(NULLIF(v_snap->>'created_at', '')::timestamptz, timezone('utc'::text, now())),
        timezone('utc'::text, now())
    )
    ON CONFLICT (id) DO NOTHING;

    -- 4.3 還原分帳明細（僅還原 user_id 仍存在於 profiles 之分帳列）
    IF v_splits IS NOT NULL AND jsonb_typeof(v_splits) = 'array' AND jsonb_array_length(v_splits) > 0 THEN
        FOR v_split_item IN SELECT * FROM jsonb_array_elements(v_splits)
        LOOP
            IF NULLIF(v_split_item->>'user_id', '') IS NOT NULL THEN
                v_split_user_id := (v_split_item->>'user_id')::uuid;
                IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_split_user_id) THEN
                    v_split_id := COALESCE(NULLIF(v_split_item->>'id', '')::uuid, uuid_generate_v4());
                    INSERT INTO public.transaction_splits (
                        id,
                        transaction_id,
                        user_id,
                        split_amount,
                        is_settled,
                        settled_at
                    )
                    VALUES (
                        v_split_id,
                        p_tx_id,
                        v_split_user_id,
                        COALESCE(NULLIF(v_split_item->>'split_amount', '')::numeric, 0),
                        COALESCE(NULLIF(v_split_item->>'is_settled', '')::boolean, false),
                        NULLIF(v_split_item->>'settled_at', '')::timestamptz
                    )
                    ON CONFLICT (id) DO NOTHING;
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- 4.4 還原完成後移除墓碑紀錄
    DELETE FROM public.deleted_transactions
    WHERE id = p_tx_id AND ledger_id = p_ledger_id;

    SELECT to_jsonb(t) INTO v_restored_tx
    FROM public.transactions t
    WHERE t.id = p_tx_id AND t.ledger_id = p_ledger_id;

    RETURN jsonb_build_object(
        'success', true,
        'id', p_tx_id,
        'transaction', COALESCE(v_restored_tx, v_snap)
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_tx_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_restore_deleted_transaction(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_restore_deleted_transaction(UUID, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. 新增：永久清除單筆或整本帳本刪除快照（保留墓碑 ID 防舊裝置復活）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.secure_purge_deleted_snapshot(
    p_ledger_id UUID,
    p_tx_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_count INT := 0;
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'ledger_id_required',
            'message', '缺少帳本識別碼'
        );
    END IF;

    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本母本受保護，無法清除快照'
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限清除快照'
        );
    END IF;

    IF p_tx_id IS NOT NULL THEN
        UPDATE public.deleted_transactions
        SET snapshot = NULL, splits_snapshot = NULL
        WHERE ledger_id = p_ledger_id
          AND id = p_tx_id
          AND (snapshot IS NOT NULL OR splits_snapshot IS NOT NULL);
    ELSE
        UPDATE public.deleted_transactions
        SET snapshot = NULL, splits_snapshot = NULL
        WHERE ledger_id = p_ledger_id
          AND (snapshot IS NOT NULL OR splits_snapshot IS NOT NULL);
    END IF;

    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_count
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_purge_deleted_snapshot(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_purge_deleted_snapshot(UUID, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. 新增：排程自動清理超過保留天數（預設 30 天）的過期刪除快照
--    （僅授權 service_role，供每日日報排程自動瘦身呼叫）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.secure_purge_expired_deleted_snapshots(
    p_retention_days INT DEFAULT 30
)
RETURNS JSONB AS $$
DECLARE
    v_days INT := GREATEST(1, COALESCE(p_retention_days, 30));
    v_count INT := 0;
BEGIN
    UPDATE public.deleted_transactions
    SET snapshot = NULL, splits_snapshot = NULL
    WHERE deleted_at < (timezone('utc'::text, now()) - make_interval(days => v_days))
      AND (snapshot IS NOT NULL OR splits_snapshot IS NOT NULL);

    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'retention_days', v_days,
        'rows_affected', v_count
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_purge_expired_deleted_snapshots(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.secure_purge_expired_deleted_snapshots(INT) TO service_role;

-- ----------------------------------------------------------------------------
-- 7. 登記版本遷移履歷 (public.schema_migrations)
-- ----------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261220_transaction_recycle_bin',
    '擴充 deleted_transactions 快照與操作稽核欄位，升級刪除觸發器與 secure_delete_transaction，並新增還原與快照清理 RPC'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW(), description = EXCLUDED.description;
