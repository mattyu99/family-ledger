-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第一波資料庫安全無痛加固 (Phase 1 Security Hardening)
-- 目的：
--   1. 加固 batch_purge_ghost_ledgers_admin：移除 anon 授權、強制登入驗證，且 SQL 層強制限定僅刪除真幽靈帳本（0 成員且 0 交易，並排除示範帳本）
--   2. 封堵 SWEETHOME 官方示範帳本透過 SECURITY DEFINER RPC 繞過 RLS 的寫入/刪除漏洞，並同步強化表層 RLS 唯讀政策
--   3. 移除 secure_update_ledger 與 can_manage_line_group 的孤兒帳本無條件放行保底
--   4. 收緊 schema_migrations 與未啟用預留表 demo_tryouts 的公開政策
--   5. 為 profiles.auth_provider 加上白名單 CHECK 約束（先安全正規化異常空白值）
--   6. 為全站 SECURITY DEFINER 與觸發器函式統一設定 SET search_path = public, extensions, pg_temp
-- 日期：2026-11-30
-- ==============================================================================
--
-- 【執行前建議備查（可單獨反白執行確認）】
-- 查詢雲端是否存在「無建立者且無任何管理員」的孤兒帳本：
--   SELECT l.id, l.name, l.created_at
--   FROM public.ledgers l
--   WHERE l.created_by IS NULL
--     AND NOT EXISTS (
--       SELECT 1 FROM public.ledger_members lm
--       WHERE lm.ledger_id = l.id AND lm.role IN ('owner', 'admin')
--     );
-- 若有查到且為使用中家庭帳本，請先於 ledger_members 指定該家庭管理員的 role = 'owner'。
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 關閉 schema_migrations 與未啟用預留表 demo_tryouts 的公開存取政策
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        EXECUTE 'DROP POLICY IF EXISTS "Allow read access on schema_migrations" ON public.schema_migrations';
    END IF;

    -- demo_tryouts 目前為未啟用預留表（訪客打點已統一由 member_devices 記錄），表存在時才移除匿名全權政策
    IF to_regclass('public.demo_tryouts') IS NOT NULL THEN
        EXECUTE 'DROP POLICY IF EXISTS "訪客可匿名打點登記試玩" ON public.demo_tryouts';
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. profiles.auth_provider 安全正規化與白名單約束
-- ------------------------------------------------------------------------------
UPDATE public.profiles
SET auth_provider = NULL
WHERE auth_provider IS NOT NULL
  AND auth_provider NOT IN ('google', 'apple', 'email');

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_auth_provider_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_auth_provider_check
    CHECK (auth_provider IS NULL OR auth_provider IN ('google', 'apple', 'email'));

-- ------------------------------------------------------------------------------
-- 3. 確保 SWEETHOME 官方示範帳本表層 RLS 唯讀政策與總綱一致
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can delete transactions" ON public.transactions;
CREATE POLICY "Members can delete transactions" ON public.transactions FOR DELETE
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_member(ledger_id)
  );

DROP POLICY IF EXISTS "Members can update transactions" ON public.transactions;
CREATE POLICY "Members can update transactions" ON public.transactions FOR UPDATE
  USING (
    (
      ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
      AND public.is_ledger_member(ledger_id)
    )
    OR
    (
      ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
      AND (id = 'ee400000-0000-4000-8000-000000000037'::uuid OR note LIKE '%#訪客留言%')
    )
  );

DROP POLICY IF EXISTS "Members can insert transactions" ON public.transactions;
CREATE POLICY "Members can insert transactions" ON public.transactions FOR INSERT
  WITH CHECK (
    (
      ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
      AND public.is_ledger_member(ledger_id)
    )
    OR
    (
      ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
      AND type = 'memo'
      AND note LIKE '%#訪客留言%'
    )
  );

DROP POLICY IF EXISTS "Members can manage payment accounts" ON public.payment_accounts;
CREATE POLICY "Members can manage payment accounts" ON public.payment_accounts FOR ALL
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_member(ledger_id)
  );

DROP POLICY IF EXISTS "成員可刪除所屬帳本的付款方式" ON public.payment_methods;
CREATE POLICY "成員可刪除所屬帳本的付款方式" ON public.payment_methods FOR DELETE
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_member(ledger_id)
  );

DROP POLICY IF EXISTS "成員可刪除所屬帳本的週期規則" ON public.recurring_rules;
CREATE POLICY "成員可刪除所屬帳本的週期規則" ON public.recurring_rules FOR DELETE
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_member(ledger_id)
  );

-- ------------------------------------------------------------------------------
-- 4. 加固 batch_purge_ghost_ledgers_admin（移除 anon、強制僅刪真幽靈帳本）
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.batch_purge_ghost_ledgers_admin(ghost_ledger_ids UUID[])
RETURNS JSONB AS $$
DECLARE
    deleted_count INT := 0;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '需登入授權後才能執行幽靈帳本清理');
    END IF;

    IF ghost_ledger_ids IS NULL OR array_length(ghost_ledger_ids, 1) = 0 THEN
        RETURN jsonb_build_object('success', true, 'count', 0);
    END IF;

    -- 雙重保險：排除示範帳本，且只允許刪除真正「0 成員 且 0 交易」的無用幽靈帳本
    DELETE FROM public.ledgers l
    WHERE l.id = ANY(ghost_ledger_ids)
      AND l.id <> 'ee100000-0000-4000-8000-000000000001'::uuid
      AND NOT EXISTS (
          SELECT 1 FROM public.ledger_members lm WHERE lm.ledger_id = l.id
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.transactions t WHERE t.ledger_id = l.id
      );

    GET DIAGNOSTICS deleted_count = ROW_COUNT;

    RETURN jsonb_build_object('success', true, 'count', deleted_count);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.batch_purge_ghost_ledgers_admin(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_purge_ghost_ledgers_admin(UUID[]) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. 強化 delete_cloud_ledger_admin 與 add_family_member（禁止異動示範帳本）
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_cloud_ledger_admin(
    target_ledger_id UUID,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_is_authorized BOOLEAN := FALSE;
    v_ledger RECORD;
BEGIN
    IF target_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', '帳本 ID 不得為空');
    END IF;

    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可刪除');
    END IF;

    SELECT * INTO v_ledger FROM public.ledgers WHERE id = target_ledger_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'message', '找不到指定的帳本');
    END IF;

    -- 權限檢查 1：已登入建立者、owner/admin 成員或 auth_session_links 授權鏈接
    IF auth.uid() IS NOT NULL THEN
        v_is_authorized := public.is_ledger_admin(target_ledger_id);
    END IF;

    -- 權限檢查 2：管理員安全 PIN 碼
    IF NOT v_is_authorized AND p_admin_pin IS NOT NULL AND v_ledger.admin_pin IS NOT NULL THEN
        IF trim(p_admin_pin) = trim(v_ledger.admin_pin) THEN
            v_is_authorized := TRUE;
        END IF;
    END IF;

    IF NOT v_is_authorized THEN
        RETURN jsonb_build_object('success', false, 'message', '無權限刪除此帳本：只有帳本建立者或具備 owner 權限之管理員可執行此操作');
    END IF;

    DELETE FROM public.ledgers WHERE id = target_ledger_id;

    RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.delete_cloud_ledger_admin(UUID, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.add_family_member(
    target_ledger_id UUID,
    member_name TEXT,
    member_avatar TEXT DEFAULT '😊'
)
RETURNS JSONB AS $$
DECLARE
    new_member_id UUID := uuid_generate_v4();
BEGIN
    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受唯讀保護，無法新增成員');
    END IF;

    IF NOT public.is_ledger_member(target_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'message', '您不是此帳本的成員，無法新增成員');
    END IF;

    INSERT INTO public.profiles (id, display_name, avatar_url)
    VALUES (new_member_id, member_name, member_avatar);

    INSERT INTO public.ledger_members (ledger_id, user_id, role)
    VALUES (target_ledger_id, new_member_id, 'member')
    ON CONFLICT (ledger_id, user_id) DO NOTHING;

    RETURN jsonb_build_object(
        'success', true,
        'member', jsonb_build_object(
            'id', new_member_id,
            'display_name', member_name,
            'avatar_url', member_avatar
        )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.add_family_member(UUID, TEXT, TEXT) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 6. 封堵全部寫入型 SECURITY DEFINER RPC 對示範帳本母本的繞過漏洞
--    並移除孤兒帳本無條件放行保底
-- ------------------------------------------------------------------------------

-- 6.1 secure_delete_transaction
CREATE OR REPLACE FUNCTION public.secure_delete_transaction(
    p_tx_id UUID,
    p_ledger_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_actual_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_actual_ledger_id
    FROM public.transactions
    WHERE id = p_tx_id;

    IF COALESCE(v_actual_ledger_id, p_ledger_id) = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本母本受保護，不可刪除',
            'id', p_tx_id
        );
    END IF;

    DELETE FROM public.transaction_splits WHERE transaction_id = p_tx_id;

    IF p_ledger_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.ledgers WHERE id = p_ledger_id) THEN
        INSERT INTO public.deleted_transactions (id, ledger_id)
        VALUES (p_tx_id, p_ledger_id)
        ON CONFLICT (id) DO NOTHING;
    END IF;

    DELETE FROM public.transactions WHERE id = p_tx_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_tx_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_tx_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_delete_transaction(UUID, UUID) TO anon, authenticated;

-- 6.2 secure_update_transaction（示範帳本僅放行迎賓交流板與 #訪客留言）
CREATE OR REPLACE FUNCTION public.secure_update_transaction(
    p_tx_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_existing RECORD;
BEGIN
    SELECT id, ledger_id, note INTO v_existing
    FROM public.transactions
    WHERE id = p_tx_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_tx_id);
    END IF;

    IF v_existing.ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        IF NOT (
            p_tx_id = 'ee400000-0000-4000-8000-000000000037'::uuid
            OR COALESCE(v_existing.note, '') LIKE '%#訪客留言%'
        ) THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'demo_ledger_read_only',
                'message', '官方示範帳本母本受保護，僅允許留言交流板互動',
                'id', p_tx_id
            );
        END IF;
    END IF;

    IF p_payload ? 'amount' AND NULLIF(p_payload->>'amount', '') IS NOT NULL THEN
        UPDATE public.transactions SET amount = (p_payload->>'amount')::NUMERIC WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL THEN
        UPDATE public.transactions SET "type" = (p_payload->>'type') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'category_id' THEN
        IF (p_payload->>'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.transactions SET category_id = (p_payload->>'category_id')::UUID WHERE id = p_tx_id;
        ELSE
            UPDATE public.transactions SET category_id = NULL WHERE id = p_tx_id;
        END IF;
    END IF;

    IF p_payload ? 'paid_by' THEN
        IF (p_payload->>'paid_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.transactions SET paid_by = (p_payload->>'paid_by')::UUID WHERE id = p_tx_id;
        ELSE
            UPDATE public.transactions SET paid_by = NULL WHERE id = p_tx_id;
        END IF;
    END IF;

    IF p_payload ? 'merchant' THEN
        UPDATE public.transactions SET merchant = NULLIF(p_payload->>'merchant', '') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'payment_method' AND NULLIF(p_payload->>'payment_method', '') IS NOT NULL THEN
        UPDATE public.transactions SET payment_method = (p_payload->>'payment_method') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'account_id' THEN
        IF (p_payload->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.transactions SET account_id = (p_payload->>'account_id')::UUID WHERE id = p_tx_id;
        ELSE
            UPDATE public.transactions SET account_id = NULL WHERE id = p_tx_id;
        END IF;
    END IF;

    IF p_payload ? 'note' THEN
        UPDATE public.transactions SET note = (p_payload->>'note') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'image_url' THEN
        UPDATE public.transactions SET image_url = NULLIF(p_payload->>'image_url', '') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'is_settled' AND (p_payload->>'is_settled') IS NOT NULL THEN
        UPDATE public.transactions SET is_settled = (p_payload->>'is_settled')::BOOLEAN WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'is_reconciled' AND (p_payload->>'is_reconciled') IS NOT NULL THEN
        UPDATE public.transactions SET is_reconciled = (p_payload->>'is_reconciled')::BOOLEAN WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'completed_by' THEN
        IF (p_payload->>'completed_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.transactions SET completed_by = (p_payload->>'completed_by')::UUID WHERE id = p_tx_id;
        ELSE
            UPDATE public.transactions SET completed_by = NULL WHERE id = p_tx_id;
        END IF;
    END IF;

    IF p_payload ? 'completed_at' THEN
        IF NULLIF(p_payload->>'completed_at', '') IS NOT NULL AND (p_payload->>'completed_at') != 'null' THEN
            UPDATE public.transactions SET completed_at = (p_payload->>'completed_at')::TIMESTAMPTZ WHERE id = p_tx_id;
        ELSE
            UPDATE public.transactions SET completed_at = NULL WHERE id = p_tx_id;
        END IF;
    END IF;

    IF p_payload ? 'completion_note' THEN
        UPDATE public.transactions SET completion_note = (p_payload->>'completion_note') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'reminder_date' THEN
        UPDATE public.transactions SET reminder_date = NULLIF(p_payload->>'reminder_date', '') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'reminder_target' THEN
        UPDATE public.transactions SET reminder_target = NULLIF(p_payload->>'reminder_target', '') WHERE id = p_tx_id;
    END IF;

    IF p_payload ? 'linked_transaction_id' THEN
        IF (p_payload->>'linked_transaction_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.transactions SET linked_transaction_id = (p_payload->>'linked_transaction_id')::UUID WHERE id = p_tx_id;
        ELSE
            UPDATE public.transactions SET linked_transaction_id = NULL WHERE id = p_tx_id;
        END IF;
    END IF;

    IF p_payload ? 'transacted_at' AND NULLIF(p_payload->>'transacted_at', '') IS NOT NULL THEN
        UPDATE public.transactions SET transacted_at = (p_payload->>'transacted_at')::TIMESTAMPTZ WHERE id = p_tx_id;
    END IF;

    UPDATE public.transactions SET updated_at = NOW() WHERE id = p_tx_id;
    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_tx_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_tx_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_update_transaction(UUID, JSONB) TO anon, authenticated;

-- 6.3 secure_update_account_balance
CREATE OR REPLACE FUNCTION public.secure_update_account_balance(
    p_account_id UUID,
    p_balance NUMERIC
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.payment_accounts WHERE id = p_account_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本帳戶受保護，不可修改餘額',
            'id', p_account_id
        );
    END IF;

    UPDATE public.payment_accounts
    SET balance = p_balance, updated_at = NOW()
    WHERE id = p_account_id;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_account_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_account_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_update_account_balance(UUID, NUMERIC) TO anon, authenticated;

-- 6.4 secure_batch_add_transactions（示範帳本僅放行 #訪客留言，並防止透過 ON CONFLICT 覆蓋既有母本）
CREATE OR REPLACE FUNCTION public.secure_batch_add_transactions(
    p_transactions JSONB
)
RETURNS JSONB AS $$
DECLARE
    item JSONB;
    v_inserted_count INT := 0;
    v_item_id UUID;
    v_item_ledger_id UUID;
    v_existing RECORD;
BEGIN
    FOR item IN SELECT * FROM jsonb_array_elements(p_transactions)
    LOOP
        v_item_id := COALESCE(NULLIF(item->>'id', '')::UUID, uuid_generate_v4());
        v_item_ledger_id := (item->>'ledger_id')::UUID;

        SELECT id, ledger_id, note INTO v_existing
        FROM public.transactions
        WHERE id = v_item_id;

        IF v_item_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
           OR (FOUND AND v_existing.ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid)
        THEN
            IF NOT (
                COALESCE(item->>'type', 'expense') = 'memo'
                AND COALESCE(item->>'note', '') LIKE '%#訪客留言%'
                AND (
                    NOT FOUND
                    OR v_existing.id = 'ee400000-0000-4000-8000-000000000037'::uuid
                    OR COALESCE(v_existing.note, '') LIKE '%#訪客留言%'
                )
            ) THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'demo_ledger_read_only',
                    'message', '官方示範帳本僅允許訪客留言板互動，日常記帳請於本機試玩'
                );
            END IF;
        END IF;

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
            note,
            image_url,
            is_settled,
            is_reconciled,
            completed_by,
            completed_at,
            completion_note,
            reminder_date,
            reminder_target,
            linked_transaction_id,
            transacted_at,
            created_at,
            updated_at
        ) VALUES (
            v_item_id,
            v_item_ledger_id,
            (item->>'creator_id')::UUID,
            CASE WHEN (item->>'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'category_id')::UUID ELSE NULL END,
            COALESCE((item->>'amount')::NUMERIC, 0),
            COALESCE(item->>'type', 'expense'),
            CASE WHEN (item->>'paid_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'paid_by')::UUID ELSE NULL END,
            NULLIF(item->>'merchant', ''),
            COALESCE(item->>'payment_method', 'cash'),
            CASE WHEN (item->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'account_id')::UUID ELSE NULL END,
            item->>'note',
            NULLIF(item->>'image_url', ''),
            COALESCE((item->>'is_settled')::BOOLEAN, false),
            COALESCE((item->>'is_reconciled')::BOOLEAN, false),
            CASE WHEN (item->>'completed_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'completed_by')::UUID ELSE NULL END,
            CASE WHEN NULLIF(item->>'completed_at', '') IS NOT NULL AND (item->>'completed_at') != 'null' THEN (item->>'completed_at')::TIMESTAMPTZ ELSE NULL END,
            NULLIF(item->>'completion_note', ''),
            NULLIF(item->>'reminder_date', ''),
            COALESCE(NULLIF(item->>'reminder_target', ''), 'family'),
            CASE WHEN (item->>'linked_transaction_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'linked_transaction_id')::UUID ELSE NULL END,
            COALESCE((item->>'transacted_at')::TIMESTAMPTZ, NOW()),
            COALESCE((item->>'created_at')::TIMESTAMPTZ, NOW()),
            COALESCE((item->>'updated_at')::TIMESTAMPTZ, NOW())
        ) ON CONFLICT (id) DO UPDATE SET
            amount = EXCLUDED.amount,
            merchant = COALESCE(EXCLUDED.merchant, transactions.merchant),
            payment_method = COALESCE(EXCLUDED.payment_method, transactions.payment_method),
            account_id = COALESCE(EXCLUDED.account_id, transactions.account_id),
            note = EXCLUDED.note,
            is_settled = EXCLUDED.is_settled,
            is_reconciled = EXCLUDED.is_reconciled,
            completed_by = COALESCE(EXCLUDED.completed_by, transactions.completed_by),
            completed_at = COALESCE(EXCLUDED.completed_at, transactions.completed_at),
            completion_note = COALESCE(EXCLUDED.completion_note, transactions.completion_note),
            reminder_date = COALESCE(EXCLUDED.reminder_date, transactions.reminder_date),
            reminder_target = COALESCE(EXCLUDED.reminder_target, transactions.reminder_target),
            linked_transaction_id = COALESCE(EXCLUDED.linked_transaction_id, transactions.linked_transaction_id),
            updated_at = NOW();

        v_inserted_count := v_inserted_count + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'inserted_count', v_inserted_count
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_batch_add_transactions(JSONB) TO anon, authenticated;

-- 6.5 secure_update_category & secure_delete_category
CREATE OR REPLACE FUNCTION public.secure_update_category(
    p_cat_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.categories WHERE id = p_cat_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_cat_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可修改', 'id', p_cat_id);
    END IF;

    IF p_payload ? 'name' AND NULLIF(p_payload->>'name', '') IS NOT NULL THEN
        UPDATE public.categories SET name = (p_payload->>'name') WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'icon' AND NULLIF(p_payload->>'icon', '') IS NOT NULL THEN
        UPDATE public.categories SET icon = (p_payload->>'icon') WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'color' AND NULLIF(p_payload->>'color', '') IS NOT NULL THEN
        UPDATE public.categories SET color = (p_payload->>'color') WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'sort_order' AND NULLIF(p_payload->>'sort_order', '') IS NOT NULL THEN
        UPDATE public.categories SET sort_order = (p_payload->>'sort_order')::INT WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL THEN
        UPDATE public.categories SET "type" = (p_payload->>'type') WHERE id = p_cat_id;
    END IF;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_cat_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_cat_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_update_category(UUID, JSONB) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.secure_delete_category(
    p_cat_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.categories WHERE id = p_cat_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可刪除', 'id', p_cat_id);
    END IF;

    DELETE FROM public.categories WHERE id = p_cat_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_cat_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_cat_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_delete_category(UUID) TO anon, authenticated;

-- 6.6 secure_update_recurring_rule & secure_delete_recurring_rule
CREATE OR REPLACE FUNCTION public.secure_update_recurring_rule(
    p_rule_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.recurring_rules WHERE id = p_rule_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_rule_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本週期規則受保護，不可修改', 'id', p_rule_id);
    END IF;

    IF p_payload ? 'name' AND NULLIF(p_payload->>'name', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET name = (p_payload->>'name') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'default_amount' AND NULLIF(p_payload->>'default_amount', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET default_amount = (p_payload->>'default_amount')::NUMERIC WHERE id = p_rule_id;
    ELSIF p_payload ? 'amount' AND NULLIF(p_payload->>'amount', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET default_amount = (p_payload->>'amount')::NUMERIC WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'amount_type' AND NULLIF(p_payload->>'amount_type', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET amount_type = (p_payload->>'amount_type') WHERE id = p_rule_id;
    ELSIF p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET amount_type = (p_payload->>'type') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'category_id' THEN
        IF (p_payload->>'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.recurring_rules SET category_id = (p_payload->>'category_id')::UUID WHERE id = p_rule_id;
        ELSE
            UPDATE public.recurring_rules SET category_id = NULL WHERE id = p_rule_id;
        END IF;
    END IF;

    IF p_payload ? 'paid_by' THEN
        IF (p_payload->>'paid_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.recurring_rules SET paid_by = (p_payload->>'paid_by')::UUID WHERE id = p_rule_id;
        ELSE
            UPDATE public.recurring_rules SET paid_by = NULL WHERE id = p_rule_id;
        END IF;
    END IF;

    IF p_payload ? 'account_id' THEN
        IF (p_payload->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.recurring_rules SET account_id = (p_payload->>'account_id')::UUID WHERE id = p_rule_id;
        ELSE
            UPDATE public.recurring_rules SET account_id = NULL WHERE id = p_rule_id;
        END IF;
    END IF;

    IF p_payload ? 'merchant' THEN
        UPDATE public.recurring_rules SET merchant = NULLIF(p_payload->>'merchant', '') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'payment_method' AND NULLIF(p_payload->>'payment_method', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET payment_method = (p_payload->>'payment_method') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'frequency' AND NULLIF(p_payload->>'frequency', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET frequency = (p_payload->>'frequency') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'due_day' AND NULLIF(p_payload->>'due_day', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET due_day = (p_payload->>'due_day')::INT WHERE id = p_rule_id;
    ELSIF p_payload ? 'day_of_month' AND NULLIF(p_payload->>'day_of_month', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET due_day = (p_payload->>'day_of_month')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'bimonthly_start_month' AND NULLIF(p_payload->>'bimonthly_start_month', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET bimonthly_start_month = (p_payload->>'bimonthly_start_month')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'is_active' AND (p_payload->>'is_active') IS NOT NULL THEN
        UPDATE public.recurring_rules SET is_active = (p_payload->>'is_active')::BOOLEAN WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'last_recorded_period' THEN
        UPDATE public.recurring_rules SET last_recorded_period = (p_payload->>'last_recorded_period') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'is_installment' AND (p_payload->>'is_installment') IS NOT NULL THEN
        UPDATE public.recurring_rules SET is_installment = (p_payload->>'is_installment')::BOOLEAN WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'total_installments' AND NULLIF(p_payload->>'total_installments', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET total_installments = (p_payload->>'total_installments')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'current_installment' AND NULLIF(p_payload->>'current_installment', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET current_installment = (p_payload->>'current_installment')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'installment_start_period' THEN
        UPDATE public.recurring_rules SET installment_start_period = (p_payload->>'installment_start_period') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'note' THEN
        UPDATE public.recurring_rules SET note = (p_payload->>'note') WHERE id = p_rule_id;
    END IF;

    UPDATE public.recurring_rules SET updated_at = NOW() WHERE id = p_rule_id;
    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_rule_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_rule_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_update_recurring_rule(UUID, JSONB) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.secure_delete_recurring_rule(
    p_rule_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.recurring_rules WHERE id = p_rule_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本週期規則受保護，不可刪除', 'id', p_rule_id);
    END IF;

    DELETE FROM public.recurring_rules WHERE id = p_rule_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_rule_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_rule_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_delete_recurring_rule(UUID) TO anon, authenticated;

-- 6.7 secure_add_payment_account, secure_update_payment_account, secure_delete_payment_account
CREATE OR REPLACE FUNCTION public.secure_add_payment_account(
    p_account JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_id UUID;
    v_ledger_id UUID;
    v_existing_ledger_id UUID;
BEGIN
    v_id := COALESCE(NULLIF(p_account->>'id', '')::UUID, uuid_generate_v4());
    v_ledger_id := (p_account->>'ledger_id')::UUID;

    SELECT ledger_id INTO v_existing_ledger_id FROM public.payment_accounts WHERE id = v_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
       OR v_existing_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可新增或修改');
    END IF;

    INSERT INTO public.payment_accounts (
        id,
        ledger_id,
        name,
        type,
        user_id,
        last_four_digits,
        card_number,
        issuer_bank,
        billing_cycle_date,
        payment_due_day,
        balance,
        color,
        icon,
        sort_order,
        created_at,
        updated_at
    ) VALUES (
        v_id,
        v_ledger_id,
        COALESCE(p_account->>'name', '新卡片'),
        COALESCE(p_account->>'type', 'credit_card'),
        CASE WHEN (p_account->>'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (p_account->>'user_id')::UUID ELSE NULL END,
        NULLIF(p_account->>'last_four_digits', ''),
        NULLIF(p_account->>'card_number', ''),
        NULLIF(trim(p_account->>'issuer_bank'), ''),
        NULLIF(p_account->>'billing_cycle_date', '')::INT,
        NULLIF(p_account->>'payment_due_day', '')::INT,
        COALESCE(NULLIF(p_account->>'balance', '')::NUMERIC, 0),
        COALESCE(p_account->>'color', '#3B82F6'),
        COALESCE(p_account->>'icon', '💳'),
        COALESCE(NULLIF(p_account->>'sort_order', '')::INT, 0),
        COALESCE(NULLIF(p_account->>'created_at', '')::TIMESTAMPTZ, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        type = EXCLUDED.type,
        user_id = EXCLUDED.user_id,
        last_four_digits = EXCLUDED.last_four_digits,
        card_number = EXCLUDED.card_number,
        issuer_bank = EXCLUDED.issuer_bank,
        billing_cycle_date = EXCLUDED.billing_cycle_date,
        payment_due_day = EXCLUDED.payment_due_day,
        balance = EXCLUDED.balance,
        color = EXCLUDED.color,
        icon = EXCLUDED.icon,
        sort_order = EXCLUDED.sort_order,
        updated_at = NOW()
    WHERE payment_accounts.ledger_id = EXCLUDED.ledger_id;

    RETURN jsonb_build_object(
        'success', true,
        'id', v_id,
        'issuer_bank_supported', true,
        'payment_due_day_supported', true
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_add_payment_account(JSONB) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.secure_update_payment_account(
    p_account_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.payment_accounts WHERE id = p_account_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', true,
            'rows_affected', 0,
            'id', p_account_id,
            'issuer_bank_supported', true,
            'payment_due_day_supported', true
        );
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可修改', 'id', p_account_id);
    END IF;

    IF p_payload ? 'name' AND NULLIF(p_payload->>'name', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET name = (p_payload->>'name') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET "type" = (p_payload->>'type') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'user_id' THEN
        IF (p_payload->>'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.payment_accounts SET user_id = (p_payload->>'user_id')::UUID WHERE id = p_account_id;
        ELSE
            UPDATE public.payment_accounts SET user_id = NULL WHERE id = p_account_id;
        END IF;
    END IF;

    IF p_payload ? 'last_four_digits' THEN
        UPDATE public.payment_accounts SET last_four_digits = NULLIF(p_payload->>'last_four_digits', '') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'card_number' THEN
        UPDATE public.payment_accounts SET card_number = NULLIF(p_payload->>'card_number', '') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'issuer_bank' THEN
        UPDATE public.payment_accounts SET issuer_bank = NULLIF(trim(p_payload->>'issuer_bank'), '') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'billing_cycle_date' THEN
        IF NULLIF(p_payload->>'billing_cycle_date', '') IS NOT NULL THEN
            UPDATE public.payment_accounts SET billing_cycle_date = (p_payload->>'billing_cycle_date')::INT WHERE id = p_account_id;
        ELSE
            UPDATE public.payment_accounts SET billing_cycle_date = NULL WHERE id = p_account_id;
        END IF;
    END IF;

    IF p_payload ? 'payment_due_day' THEN
        IF NULLIF(p_payload->>'payment_due_day', '') IS NOT NULL THEN
            UPDATE public.payment_accounts SET payment_due_day = (p_payload->>'payment_due_day')::INT WHERE id = p_account_id;
        ELSE
            UPDATE public.payment_accounts SET payment_due_day = NULL WHERE id = p_account_id;
        END IF;
    END IF;

    IF p_payload ? 'balance' AND NULLIF(p_payload->>'balance', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET balance = (p_payload->>'balance')::NUMERIC WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'color' AND NULLIF(p_payload->>'color', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET color = (p_payload->>'color') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'icon' AND NULLIF(p_payload->>'icon', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET icon = (p_payload->>'icon') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'sort_order' AND NULLIF(p_payload->>'sort_order', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET sort_order = (p_payload->>'sort_order')::INT WHERE id = p_account_id;
    END IF;

    UPDATE public.payment_accounts SET updated_at = NOW() WHERE id = p_account_id;
    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_account_id,
        'issuer_bank_supported', true,
        'payment_due_day_supported', true
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_account_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_update_payment_account(UUID, JSONB) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.secure_delete_payment_account(
    p_account_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.payment_accounts WHERE id = p_account_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可刪除', 'id', p_account_id);
    END IF;

    DELETE FROM public.payment_accounts WHERE id = p_account_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_account_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_account_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_delete_payment_account(UUID) TO anon, authenticated;

-- 6.8 secure_add_category & secure_deduplicate_ledger_categories
ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

CREATE OR REPLACE FUNCTION public.secure_add_category(
    p_category JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_id UUID;
    v_ledger_id UUID;
    v_existing_ledger_id UUID;
    v_name TEXT;
    v_icon TEXT;
    v_color TEXT;
    v_sort_order INT;
    v_type TEXT;
    v_existing_id UUID;
BEGIN
    v_id := COALESCE(NULLIF(p_category->>'id', '')::UUID, uuid_generate_v4());
    v_ledger_id := NULLIF(p_category->>'ledger_id', '')::UUID;

    SELECT ledger_id INTO v_existing_ledger_id FROM public.categories WHERE id = v_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
       OR v_existing_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可新增或修改');
    END IF;

    v_name := COALESCE(NULLIF(TRIM(p_category->>'name'), ''), '新分類');
    v_icon := COALESCE(NULLIF(p_category->>'icon', ''), '🏷️');
    v_color := COALESCE(NULLIF(p_category->>'color', ''), '#6B7280');
    v_sort_order := COALESCE(NULLIF(p_category->>'sort_order', '')::INT, 0);
    v_type := CASE WHEN (p_category->>'type') = 'income' THEN 'income' ELSE 'expense' END;

    IF v_ledger_id IS NOT NULL THEN
        SELECT id INTO v_existing_id
        FROM public.categories
        WHERE ledger_id = v_ledger_id
          AND type = v_type
          AND TRIM(name) = v_name
        ORDER BY created_at ASC, id ASC
        LIMIT 1;

        IF v_existing_id IS NOT NULL THEN
            UPDATE public.categories
            SET icon = v_icon,
                color = v_color,
                sort_order = v_sort_order,
                updated_at = NOW()
            WHERE id = v_existing_id;

            RETURN jsonb_build_object(
                'success', true,
                'id', v_existing_id,
                'deduplicated', true
            );
        END IF;
    END IF;

    INSERT INTO public.categories (
        id,
        ledger_id,
        name,
        icon,
        color,
        sort_order,
        type,
        created_at,
        updated_at
    ) VALUES (
        v_id,
        v_ledger_id,
        v_name,
        v_icon,
        v_color,
        v_sort_order,
        v_type,
        COALESCE(NULLIF(p_category->>'created_at', '')::TIMESTAMPTZ, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        icon = EXCLUDED.icon,
        color = EXCLUDED.color,
        sort_order = EXCLUDED.sort_order,
        type = EXCLUDED.type,
        updated_at = NOW();

    RETURN jsonb_build_object('success', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_add_category(JSONB) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.secure_deduplicate_ledger_categories(
    p_ledger_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_group RECORD;
    v_keep_id UUID;
    v_dup_ids UUID[];
    v_moved_tx INT := 0;
    v_moved_rules INT := 0;
    v_deleted_cats INT := 0;
    v_step_rows INT := 0;
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required');
    END IF;

    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可清理異動');
    END IF;

    FOR v_group IN
        SELECT type, TRIM(name) AS norm_name
        FROM public.categories
        WHERE ledger_id = p_ledger_id
        GROUP BY type, TRIM(name)
        HAVING COUNT(*) > 1
    LOOP
        SELECT c.id INTO v_keep_id
        FROM public.categories c
        LEFT JOIN (
            SELECT category_id, COUNT(*)::INT AS cnt
            FROM public.transactions
            WHERE ledger_id = p_ledger_id AND category_id IS NOT NULL
            GROUP BY category_id
        ) tx_cnt ON tx_cnt.category_id = c.id
        LEFT JOIN (
            SELECT category_id, COUNT(*)::INT AS cnt
            FROM public.recurring_rules
            WHERE ledger_id = p_ledger_id AND category_id IS NOT NULL
            GROUP BY category_id
        ) rr_cnt ON rr_cnt.category_id = c.id
        WHERE c.ledger_id = p_ledger_id
          AND c.type = v_group.type
          AND TRIM(c.name) = v_group.norm_name
        ORDER BY (COALESCE(tx_cnt.cnt, 0) + COALESCE(rr_cnt.cnt, 0)) DESC,
                 c.created_at ASC,
                 c.id ASC
        LIMIT 1;

        SELECT ARRAY_AGG(id) INTO v_dup_ids
        FROM public.categories
        WHERE ledger_id = p_ledger_id
          AND type = v_group.type
          AND TRIM(name) = v_group.norm_name
          AND id <> v_keep_id;

        IF v_keep_id IS NOT NULL AND v_dup_ids IS NOT NULL AND array_length(v_dup_ids, 1) > 0 THEN
            UPDATE public.transactions
            SET category_id = v_keep_id
            WHERE ledger_id = p_ledger_id
              AND category_id = ANY(v_dup_ids);
            GET DIAGNOSTICS v_step_rows = ROW_COUNT;
            v_moved_tx := v_moved_tx + v_step_rows;

            UPDATE public.recurring_rules
            SET category_id = v_keep_id
            WHERE ledger_id = p_ledger_id
              AND category_id = ANY(v_dup_ids);
            GET DIAGNOSTICS v_step_rows = ROW_COUNT;
            v_moved_rules := v_moved_rules + v_step_rows;

            DELETE FROM public.categories
            WHERE ledger_id = p_ledger_id
              AND id = ANY(v_dup_ids);
            GET DIAGNOSTICS v_step_rows = ROW_COUNT;
            v_deleted_cats := v_deleted_cats + v_step_rows;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'ledger_id', p_ledger_id,
        'moved_transactions', v_moved_tx,
        'moved_recurring_rules', v_moved_rules,
        'deleted_categories', v_deleted_cats
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_deduplicate_ledger_categories(UUID) TO anon, authenticated;

-- 6.9 secure_set_admin_pin, secure_update_ledger（移除孤兒保底）, secure_set_invite_code, secure_remove_member
CREATE OR REPLACE FUNCTION public.secure_set_admin_pin(
    p_ledger_id UUID,
    p_admin_pin TEXT
)
RETURNS JSONB AS $$
BEGIN
    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可變更安全碼');
    END IF;

    UPDATE public.ledgers
    SET admin_pin = NULLIF(p_admin_pin, ''), updated_at = NOW()
    WHERE id = p_ledger_id;

    RETURN jsonb_build_object('success', true, 'ledger_id', p_ledger_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_set_admin_pin(UUID, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.secure_update_ledger(
    p_ledger_id UUID,
    p_payload JSONB,
    p_operator_id UUID DEFAULT NULL,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_is_authorized BOOLEAN := FALSE;
BEGIN
    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可修改帳本設定');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.ledgers WHERE id = p_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    -- 軌道 1：透過 Auth Session 或 auth_session_links 授權鏈接
    IF auth.uid() IS NOT NULL THEN
        v_is_authorized := public.is_ledger_admin(p_ledger_id);
    END IF;

    -- 軌道 2：透過本地活動成員 ID (免登入成員，名冊中登記為 owner/admin 或帳本建立者)
    IF NOT v_is_authorized AND p_operator_id IS NOT NULL THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = p_ledger_id AND user_id = p_operator_id AND role IN ('owner', 'admin')
        ) OR EXISTS (
            SELECT 1 FROM public.ledgers WHERE id = p_ledger_id AND created_by = p_operator_id
        );
    END IF;

    -- 軌道 3：透過管理員 PIN 碼驗證
    IF NOT v_is_authorized AND p_admin_pin IS NOT NULL THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledgers WHERE id = p_ledger_id AND (admin_pin = p_admin_pin OR admin_pin IS NULL)
        );
    END IF;

    IF NOT v_is_authorized THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能修改帳本設定');
    END IF;

    IF p_payload ? 'name' AND NULLIF(p_payload->>'name', '') IS NOT NULL THEN
        UPDATE public.ledgers SET name = TRIM(p_payload->>'name') WHERE id = p_ledger_id;
    END IF;

    IF p_payload ? 'allow_new_members' AND (p_payload->>'allow_new_members') IS NOT NULL THEN
        UPDATE public.ledgers SET allow_new_members = (p_payload->>'allow_new_members')::BOOLEAN WHERE id = p_ledger_id;
    END IF;

    IF p_payload ? 'is_read_only' AND (p_payload->>'is_read_only') IS NOT NULL THEN
        UPDATE public.ledgers SET is_read_only = (p_payload->>'is_read_only')::BOOLEAN WHERE id = p_ledger_id;
    END IF;

    IF p_payload ? 'description' THEN
        UPDATE public.ledgers SET description = (p_payload->>'description') WHERE id = p_ledger_id;
    END IF;

    IF p_payload ? 'currency' AND NULLIF(p_payload->>'currency', '') IS NOT NULL THEN
        UPDATE public.ledgers SET currency = (p_payload->>'currency') WHERE id = p_ledger_id;
    END IF;

    UPDATE public.ledgers SET updated_at = NOW() WHERE id = p_ledger_id;

    RETURN jsonb_build_object('success', true, 'ledger_id', p_ledger_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_update_ledger(UUID, JSONB, UUID, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.secure_set_invite_code(
    p_ledger_id UUID,
    p_invite_code TEXT,
    p_operator_id UUID DEFAULT NULL,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_clean_code TEXT;
    v_is_authorized BOOLEAN := FALSE;
BEGIN
    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可變更邀請碼');
    END IF;

    v_clean_code := UPPER(TRIM(p_invite_code));
    IF LENGTH(v_clean_code) < 3 OR LENGTH(v_clean_code) > 15 THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_code_length', 'message', '邀請碼長度需在 3 至 15 個字元之間');
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_is_authorized := public.is_ledger_admin(p_ledger_id);
    END IF;

    IF NOT v_is_authorized AND p_operator_id IS NOT NULL THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = p_ledger_id AND user_id = p_operator_id AND role IN ('owner', 'admin')
        ) OR EXISTS (
            SELECT 1 FROM public.ledgers WHERE id = p_ledger_id AND created_by = p_operator_id
        );
    END IF;

    IF NOT v_is_authorized AND p_admin_pin IS NOT NULL THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledgers WHERE id = p_ledger_id AND (admin_pin = p_admin_pin OR admin_pin IS NULL)
        );
    END IF;

    IF NOT v_is_authorized THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能變更邀請碼');
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ledger_invites
        WHERE UPPER(TRIM(invite_code)) = v_clean_code AND ledger_id != p_ledger_id
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'code_taken', 'message', '此自訂邀請碼已被其他家庭使用，請換一個！');
    END IF;

    DELETE FROM public.ledger_invites WHERE ledger_id = p_ledger_id;

    INSERT INTO public.ledger_invites (
        ledger_id,
        invite_code,
        created_by,
        expires_at,
        created_at
    ) VALUES (
        p_ledger_id,
        v_clean_code,
        COALESCE(auth.uid(), p_operator_id),
        NOW() + INTERVAL '1 year',
        NOW()
    );

    RETURN jsonb_build_object('success', true, 'invite_code', v_clean_code);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_set_invite_code(UUID, TEXT, UUID, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.secure_remove_member(
    p_ledger_id UUID,
    p_user_id UUID,
    p_transfer_to_id UUID DEFAULT NULL,
    p_operator_id UUID DEFAULT NULL,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_is_authorized BOOLEAN := FALSE;
    v_ledger_creator UUID;
BEGIN
    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可移除成員');
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_is_authorized := public.is_ledger_admin(p_ledger_id);
    END IF;

    IF NOT v_is_authorized AND p_operator_id IS NOT NULL THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = p_ledger_id AND user_id = p_operator_id AND role IN ('owner', 'admin')
        ) OR EXISTS (
            SELECT 1 FROM public.ledgers WHERE id = p_ledger_id AND created_by = p_operator_id
        );
    END IF;

    IF NOT v_is_authorized AND p_admin_pin IS NOT NULL THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledgers WHERE id = p_ledger_id AND (admin_pin = p_admin_pin OR admin_pin IS NULL)
        );
    END IF;

    IF NOT v_is_authorized THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能移除家庭成員');
    END IF;

    SELECT created_by INTO v_ledger_creator FROM public.ledgers WHERE id = p_ledger_id;
    IF v_ledger_creator IS NOT NULL AND p_user_id = v_ledger_creator THEN
        RETURN jsonb_build_object('success', false, 'error', 'cannot_remove_creator', 'message', '無法移除帳本原始建立者');
    END IF;

    IF p_transfer_to_id IS NOT NULL AND p_transfer_to_id <> p_user_id THEN
        UPDATE public.transactions
        SET creator_id = p_transfer_to_id
        WHERE ledger_id = p_ledger_id AND creator_id = p_user_id;

        UPDATE public.transactions
        SET paid_by = p_transfer_to_id
        WHERE ledger_id = p_ledger_id AND paid_by = p_user_id;

        UPDATE public.payment_accounts
        SET user_id = p_transfer_to_id
        WHERE ledger_id = p_ledger_id AND user_id = p_user_id;

        UPDATE public.recurring_rules
        SET paid_by = p_transfer_to_id
        WHERE ledger_id = p_ledger_id AND paid_by = p_user_id;

        IF to_regclass('public.transaction_splits') IS NOT NULL THEN
            UPDATE public.transaction_splits ts_keep
            SET split_amount = COALESCE(ts_keep.split_amount, 0) + COALESCE(ts_dup.split_amount, 0)
            FROM public.transaction_splits ts_dup
            JOIN public.transactions t ON t.id = ts_dup.transaction_id
            WHERE t.ledger_id = p_ledger_id
              AND ts_dup.user_id = p_user_id
              AND ts_keep.transaction_id = ts_dup.transaction_id
              AND ts_keep.user_id = p_transfer_to_id;

            DELETE FROM public.transaction_splits ts_dup
            USING public.transactions t
            WHERE ts_dup.transaction_id = t.id
              AND t.ledger_id = p_ledger_id
              AND ts_dup.user_id = p_user_id
              AND EXISTS (
                  SELECT 1 FROM public.transaction_splits ts_keep
                  WHERE ts_keep.transaction_id = ts_dup.transaction_id
                    AND ts_keep.user_id = p_transfer_to_id
              );

            UPDATE public.transaction_splits ts
            SET user_id = p_transfer_to_id
            FROM public.transactions t
            WHERE ts.transaction_id = t.id
              AND t.ledger_id = p_ledger_id
              AND ts.user_id = p_user_id;
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'ledger_budgets'
              AND column_name = 'member_budgets'
        ) THEN
            EXECUTE '
                UPDATE public.ledger_budgets
                SET member_budgets = CASE
                    WHEN NOT (member_budgets ? $1::text) THEN
                        (member_budgets - $2::text) || jsonb_build_object($1::text, member_budgets -> $2::text)
                    ELSE
                        member_budgets - $2::text
                END
                WHERE ledger_id = $3
                  AND member_budgets IS NOT NULL
                  AND member_budgets ? $2::text'
            USING p_transfer_to_id, p_user_id, p_ledger_id;
        END IF;

        IF to_regclass('public.carrier_rules') IS NOT NULL THEN
            EXECUTE 'UPDATE public.carrier_rules SET user_id = $1 WHERE ledger_id = $2 AND user_id = $3'
            USING p_transfer_to_id, p_ledger_id, p_user_id;
        END IF;
    END IF;

    DELETE FROM public.ledger_members WHERE ledger_id = p_ledger_id AND user_id = p_user_id;
    DELETE FROM public.member_devices WHERE ledger_id = p_ledger_id AND member_id = p_user_id;

    RETURN jsonb_build_object('success', true, 'user_id', p_user_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.secure_remove_member(UUID, UUID, UUID, UUID, TEXT) TO anon, authenticated, service_role;

-- 6.10 can_manage_line_group（移除孤兒帳本無條件放行保底）
CREATE OR REPLACE FUNCTION public.can_manage_line_group(
    p_ledger_id UUID,
    p_operator_id UUID,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS BOOLEAN AS $$
DECLARE
    v_is_authorized BOOLEAN := FALSE;
    v_operator_ids UUID[];
BEGIN
    IF p_ledger_id IS NULL OR p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN FALSE;
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_is_authorized := public.is_ledger_admin(p_ledger_id);
    END IF;

    IF NOT v_is_authorized AND p_operator_id IS NOT NULL THEN
        v_operator_ids := public.resolve_same_member_ids(p_operator_id);
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = p_ledger_id AND user_id = ANY(v_operator_ids) AND role IN ('owner', 'admin')
        ) OR EXISTS (
            SELECT 1 FROM public.ledgers
            WHERE id = p_ledger_id AND created_by = ANY(v_operator_ids)
        );
    END IF;

    IF NOT v_is_authorized AND NULLIF(trim(coalesce(p_admin_pin, '')), '') IS NOT NULL THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledgers
            WHERE id = p_ledger_id AND (admin_pin = p_admin_pin OR admin_pin IS NULL)
        );
    END IF;

    RETURN v_is_authorized;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.can_manage_line_group(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_line_group(UUID, UUID, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 7. 全站其餘 SECURITY DEFINER 與觸發器函式統一補上 search_path 防護
--    納入 extensions schema 以確保 uuid_generate_v4() 等擴充函式正常運作
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    v_sig TEXT;
    v_sigs TEXT[] := ARRAY[
        'public.handle_update_timestamp()',
        'public.is_ledger_member(uuid)',
        'public.is_ledger_admin(uuid)',
        'public.join_ledger_by_invite(text, text, text)',
        'public.update_admin_pin(uuid, text)',
        'public.update_allow_new_members(uuid, boolean)',
        'public.get_ledger_invite_preview(text)',
        'public.set_member_role(uuid, uuid, text)',
        'public.handle_new_user()',
        'public.log_transaction_deletion()',
        'public.get_all_cloud_ledgers_summary()',
        'public.secure_unlink_profile(uuid)',
        'public.link_session_to_email(text, uuid)',
        'public.get_user_authorized_ledgers(text, uuid)',
        'public.resolve_same_member_ids(uuid)',
        'public.generate_line_bind_code(uuid, text, uuid, text)',
        'public.get_line_notification_settings(uuid, uuid)',
        'public.save_line_user_preferences(uuid, boolean, boolean, uuid, boolean, boolean, boolean, boolean)',
        'public.unbind_line_user(uuid)',
        'public.save_line_group_preferences(uuid, uuid, boolean, boolean, boolean, text)',
        'public.unbind_line_group(uuid, uuid, text)'
    ];
BEGIN
    FOREACH v_sig IN ARRAY v_sigs LOOP
        IF to_regprocedure(v_sig) IS NOT NULL THEN
            EXECUTE format('ALTER FUNCTION %s SET search_path = public, extensions, pg_temp', v_sig);
        END IF;
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 8. 登記資料庫遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261130_phase1_security_hardening',
    '第一波資料庫安全無痛加固：鎖定幽靈帳本清理與示範帳本 RPC 擋板、移除孤兒帳本保底、收緊內部表公開政策、補齊 auth_provider 約束與全站函式 search_path 防護'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW();
