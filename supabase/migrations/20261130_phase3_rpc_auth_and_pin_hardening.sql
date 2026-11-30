-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第三波資料庫安全加固 — 寫入型 RPC 權限閉環與 PIN 現代化驗證 (Phase 3)
-- 目的：
--   1. 為全數 15 支寫入型 SECURITY DEFINER RPC 補上嚴格的帳本成員/管理員權限查核，並全面撤銷 anon 執行權
--   2. 禁止一般使用者透過分類 RPC 增刪改系統預設通用分類 (ledger_id IS NULL)
--   3. 強化 get_user_authorized_ledgers：僅對 owner/admin 回傳 admin_pin，一般 member 一律回傳 NULL
--   4. 新增雲端驗證 RPC public.verify_admin_pin(p_ledger_id, p_pin)，不暴露密碼明文並預留雜湊相容
-- 日期：2026-11-30
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 交易明細寫入型 RPC（3 支）：補上 is_ledger_member 權限閉環 + 撤銷 anon
-- ------------------------------------------------------------------------------

-- 1.1 secure_delete_transaction
CREATE OR REPLACE FUNCTION public.secure_delete_transaction(
    p_tx_id UUID,
    p_ledger_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_actual_ledger_id UUID;
    v_target_ledger_id UUID;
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

    DELETE FROM public.transaction_splits WHERE transaction_id = p_tx_id;

    IF EXISTS (SELECT 1 FROM public.ledgers WHERE id = v_target_ledger_id) THEN
        INSERT INTO public.deleted_transactions (id, ledger_id)
        VALUES (p_tx_id, v_target_ledger_id)
        ON CONFLICT (id) DO NOTHING;
    END IF;

    DELETE FROM public.transactions
    WHERE id = p_tx_id AND ledger_id = v_target_ledger_id;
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

REVOKE ALL ON FUNCTION public.secure_delete_transaction(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_transaction(UUID, UUID) TO authenticated, service_role;

-- 1.2 secure_update_transaction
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
    ELSIF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_existing.ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限修改此筆交易',
            'id', p_tx_id
        );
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

REVOKE ALL ON FUNCTION public.secure_update_transaction(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_transaction(UUID, JSONB) TO authenticated, service_role;

-- 1.3 secure_batch_add_transactions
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
    v_is_existing BOOLEAN := FALSE;
BEGIN
    FOR item IN SELECT * FROM jsonb_array_elements(p_transactions)
    LOOP
        v_item_id := COALESCE(NULLIF(item->>'id', '')::UUID, uuid_generate_v4());
        v_item_ledger_id := NULLIF(item->>'ledger_id', '')::UUID;

        IF v_item_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required', 'message', '交易缺少帳本識別碼');
        END IF;

        SELECT id, ledger_id, note INTO v_existing
        FROM public.transactions
        WHERE id = v_item_id;
        v_is_existing := FOUND;

        IF v_item_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
           OR (v_is_existing AND v_existing.ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid)
        THEN
            IF NOT (
                COALESCE(item->>'type', 'expense') = 'memo'
                AND COALESCE(item->>'note', '') LIKE '%#訪客留言%'
                AND (
                    NOT v_is_existing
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
        ELSIF coalesce(auth.role(), '') <> 'service_role' THEN
            IF NOT public.is_ledger_member(v_item_ledger_id) THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'unauthorized',
                    'message', '您不是此帳本的成員，無權限寫入交易明細'
                );
            END IF;

            -- 嚴禁透過相同 UUID 覆蓋其他帳本既有明細
            IF v_is_existing AND v_existing.ledger_id <> v_item_ledger_id THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'cross_ledger_conflict',
                    'message', '偵測到跨帳本交易識別碼衝突，已拒絕寫入'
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
            updated_at = NOW()
        WHERE transactions.ledger_id = EXCLUDED.ledger_id;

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

REVOKE ALL ON FUNCTION public.secure_batch_add_transactions(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_batch_add_transactions(JSONB) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. 卡片與帳戶寫入型 RPC（4 支）：補上 is_ledger_member 權限閉環 + 撤銷 anon
-- ------------------------------------------------------------------------------

-- 2.1 secure_update_account_balance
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
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_account_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本帳戶受保護，不可修改餘額',
            'id', p_account_id
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限調整帳戶餘額',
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

REVOKE ALL ON FUNCTION public.secure_update_account_balance(UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_account_balance(UUID, NUMERIC) TO authenticated, service_role;

-- 2.2 secure_add_payment_account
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
    v_ledger_id := NULLIF(p_account->>'ledger_id', '')::UUID;

    IF v_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required', 'message', '缺少帳本識別碼');
    END IF;

    SELECT ledger_id INTO v_existing_ledger_id FROM public.payment_accounts WHERE id = v_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
       OR v_existing_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可新增或修改');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限新增或修改帳戶');
        END IF;

        IF v_existing_ledger_id IS NOT NULL AND v_existing_ledger_id <> v_ledger_id THEN
            RETURN jsonb_build_object('success', false, 'error', 'cross_ledger_conflict', 'message', '偵測到跨帳本帳戶識別碼衝突，已拒絕寫入');
        END IF;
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

REVOKE ALL ON FUNCTION public.secure_add_payment_account(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_add_payment_account(JSONB) TO authenticated, service_role;

-- 2.3 secure_update_payment_account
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

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限修改帳戶', 'id', p_account_id);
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

REVOKE ALL ON FUNCTION public.secure_update_payment_account(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_payment_account(UUID, JSONB) TO authenticated, service_role;

-- 2.4 secure_delete_payment_account
CREATE OR REPLACE FUNCTION public.secure_delete_payment_account(
    p_account_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.payment_accounts WHERE id = p_account_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_account_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可刪除', 'id', p_account_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限刪除帳戶', 'id', p_account_id);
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

REVOKE ALL ON FUNCTION public.secure_delete_payment_account(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_payment_account(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. 記帳分類寫入型 RPC（4 支）：補上成員權限閉環 + 保護系統預設分類 + 撤銷 anon
-- ------------------------------------------------------------------------------

-- 3.1 secure_add_category
CREATE OR REPLACE FUNCTION public.secure_add_category(
    p_category JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_id UUID;
    v_ledger_id UUID;
    v_existing_ledger_id UUID;
    v_is_existing BOOLEAN := FALSE;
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
    v_is_existing := FOUND;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
       OR v_existing_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可新增或修改');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF v_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'system_category_protected', 'message', '不可新增或修改系統預設分類');
        END IF;

        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限管理分類');
        END IF;

        IF v_is_existing AND (v_existing_ledger_id IS NULL OR v_existing_ledger_id <> v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'cross_ledger_conflict', 'message', '偵測到跨帳本或系統分類識別碼衝突，已拒絕寫入');
        END IF;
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
        updated_at = NOW()
    WHERE categories.ledger_id IS NOT DISTINCT FROM EXCLUDED.ledger_id;

    RETURN jsonb_build_object('success', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_add_category(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_add_category(JSONB) TO authenticated, service_role;

-- 3.2 secure_update_category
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

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF v_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'system_category_protected', 'message', '系統預設分類受保護，不可修改', 'id', p_cat_id);
        END IF;

        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限修改分類', 'id', p_cat_id);
        END IF;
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

    UPDATE public.categories SET updated_at = NOW() WHERE id = p_cat_id;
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

REVOKE ALL ON FUNCTION public.secure_update_category(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_category(UUID, JSONB) TO authenticated, service_role;

-- 3.3 secure_delete_category
CREATE OR REPLACE FUNCTION public.secure_delete_category(
    p_cat_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.categories WHERE id = p_cat_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_cat_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可刪除', 'id', p_cat_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF v_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'system_category_protected', 'message', '系統預設分類受保護，不可刪除', 'id', p_cat_id);
        END IF;

        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限刪除分類', 'id', p_cat_id);
        END IF;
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

REVOKE ALL ON FUNCTION public.secure_delete_category(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_category(UUID) TO authenticated, service_role;

-- 3.4 secure_deduplicate_ledger_categories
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

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限清理重複分類');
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

REVOKE ALL ON FUNCTION public.secure_deduplicate_ledger_categories(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_deduplicate_ledger_categories(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. 週期規則寫入型 RPC（2 支）：補上 is_ledger_member 權限閉環 + 撤銷 anon
-- ------------------------------------------------------------------------------

-- 4.1 secure_update_recurring_rule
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

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限修改週期規則', 'id', p_rule_id);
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

REVOKE ALL ON FUNCTION public.secure_update_recurring_rule(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_recurring_rule(UUID, JSONB) TO authenticated, service_role;

-- 4.2 secure_delete_recurring_rule
CREATE OR REPLACE FUNCTION public.secure_delete_recurring_rule(
    p_rule_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.recurring_rules WHERE id = p_rule_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_rule_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本週期規則受保護，不可刪除', 'id', p_rule_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限刪除週期規則', 'id', p_rule_id);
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

REVOKE ALL ON FUNCTION public.secure_delete_recurring_rule(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_recurring_rule(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. 成員解綁與管理員 PIN 設定 RPC（2 支）：補上嚴格權限驗證 + 撤銷 anon
-- ------------------------------------------------------------------------------

-- 5.1 secure_unlink_profile（僅限本人或同帳本管理員）
CREATE OR REPLACE FUNCTION public.secure_unlink_profile(
    p_profile_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_target_email TEXT;
    v_verified_email TEXT;
    v_is_authorized BOOLEAN := FALSE;
BEGIN
    IF p_profile_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_profile_id', 'message', '無效的成員識別碼');
    END IF;

    SELECT lower(trim(auth_email)) INTO v_target_email
    FROM public.profiles
    WHERE id = p_profile_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'profile_not_found', 'message', '找不到指定的成員檔案');
    END IF;

    IF coalesce(auth.role(), '') = 'service_role' THEN
        v_is_authorized := TRUE;
    ELSIF auth.uid() IS NOT NULL THEN
        v_verified_email := public.get_verified_session_email();
        IF p_profile_id = auth.uid() THEN
            v_is_authorized := TRUE;
        ELSIF v_target_email IS NOT NULL AND v_verified_email IS NOT NULL AND v_target_email = v_verified_email THEN
            v_is_authorized := TRUE;
        ELSIF EXISTS (
            SELECT 1 FROM public.ledger_members lm
            WHERE lm.user_id = p_profile_id
              AND lm.ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
              AND public.is_ledger_admin(lm.ledger_id)
        ) THEN
            v_is_authorized := TRUE;
        END IF;
    END IF;

    IF NOT v_is_authorized THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有本人或所屬帳本管理員才能解除 Google 身分鎖定');
    END IF;

    UPDATE public.profiles
    SET
        auth_email = NULL,
        auth_provider = NULL,
        is_locked = FALSE,
        claim_code = NULL,
        claim_code_expires_at = NULL,
        updated_at = NOW()
    WHERE id = p_profile_id;

    RETURN jsonb_build_object('success', true, 'id', p_profile_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_unlink_profile(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_unlink_profile(UUID) TO authenticated, service_role;

-- 5.2 secure_set_admin_pin（僅限帳本管理員，強制 4~8 碼長度驗證）
CREATE OR REPLACE FUNCTION public.secure_set_admin_pin(
    p_ledger_id UUID,
    p_admin_pin TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_clean_pin TEXT := TRIM(COALESCE(p_admin_pin, ''));
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required', 'message', '帳本 ID 不得為空');
    END IF;

    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可變更安全碼');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_admin(p_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能修改管理員安全 PIN 碼');
    END IF;

    IF length(v_clean_pin) < 4 OR length(v_clean_pin) > 8 THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_pin_length', 'message', 'PIN 碼長度需在 4 至 8 碼之間');
    END IF;

    UPDATE public.ledgers
    SET admin_pin = v_clean_pin, updated_at = NOW()
    WHERE id = p_ledger_id;

    RETURN jsonb_build_object('success', true, 'ledger_id', p_ledger_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_set_admin_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_set_admin_pin(UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. 區塊 B（方案 1）：admin_pin 防一般成員外洩 ＋ 新增雲端驗證 RPC verify_admin_pin
-- ------------------------------------------------------------------------------

-- 6.1 強化 get_user_authorized_ledgers：僅對 owner / admin 回傳 admin_pin，一般 member 一律回傳 NULL
CREATE OR REPLACE FUNCTION public.get_user_authorized_ledgers(
    p_email TEXT DEFAULT NULL,
    p_link_user_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_requested_email TEXT;
    v_jwt_email TEXT;
    v_clean_email TEXT;
    v_ledgers JSONB;
BEGIN
    IF auth.uid() IS NULL AND coalesce(auth.role(), '') <> 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '需登入後才可查詢授權公帳清單');
    END IF;

    v_requested_email := lower(trim(coalesce(p_email, '')));
    v_jwt_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));

    IF coalesce(auth.role(), '') = 'service_role' AND v_requested_email <> '' THEN
        v_clean_email := v_requested_email;
    ELSE
        v_clean_email := public.get_verified_session_email();
    END IF;

    IF v_clean_email IS NULL OR v_clean_email = '' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unverified_session',
            'message', '請先透過 Google 登入驗證身分後再載入名下公帳'
        );
    END IF;

    IF v_requested_email <> '' AND v_requested_email <> v_clean_email THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'email_mismatch',
            'message', '查詢信箱與目前驗證身分不符，已拒絕存取'
        );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE auth_email IS NOT NULL AND lower(trim(auth_email)) = v_clean_email
    ) THEN
        RETURN jsonb_build_object('success', false, 'message', '此信箱尚未關聯任何家庭公帳');
    END IF;

    IF auth.uid() IS NOT NULL
       AND v_jwt_email = v_clean_email
       AND position('@' in v_clean_email) > 0
       AND right(v_clean_email, 13) <> '@family.local'
       AND v_clean_email NOT LIKE '%anonymous%'
    THEN
        INSERT INTO public.auth_session_links (session_uid, auth_email, linked_at)
        VALUES (auth.uid(), v_clean_email, NOW())
        ON CONFLICT (session_uid) DO UPDATE
        SET auth_email = EXCLUDED.auth_email,
            linked_at = NOW();
    END IF;

    SELECT jsonb_agg(sub) INTO v_ledgers
    FROM (
        SELECT DISTINCT ON (l.id)
            l.id,
            l.name,
            l.description,
            l.currency,
            l.created_at,
            l.updated_at,
            CASE
                WHEN l.created_by = p.id OR lm.role IN ('owner', 'admin') THEN l.admin_pin
                ELSE NULL
            END AS admin_pin,
            l.is_read_only,
            l.allow_new_members,
            l.created_by,
            COALESCE(lm.role, CASE WHEN l.created_by = p.id THEN 'owner' ELSE 'member' END) AS "userRole",
            COALESCE(NULLIF(trim(lm.custom_name), ''), p.display_name, '家庭成員') AS "userDisplayName",
            COALESCE(NULLIF(trim(lm.custom_avatar), ''), p.avatar_url, '👤') AS "userAvatar"
        FROM public.ledgers l
        LEFT JOIN public.ledger_members lm ON l.id = lm.ledger_id
        LEFT JOIN public.profiles p ON (lm.user_id = p.id OR l.created_by = p.id)
        WHERE (p.auth_email IS NOT NULL AND lower(trim(p.auth_email)) = v_clean_email)
           OR l.id = 'ee100000-0000-4000-8000-000000000001'::uuid
        ORDER BY
            l.id,
            COALESCE(l.created_by = p.id, FALSE) DESC,
            COALESCE(lm.role = 'owner', FALSE) DESC,
            COALESCE(p.is_locked, FALSE) DESC,
            (coalesce(lm.custom_avatar, p.avatar_url, '') NOT LIKE 'http%') DESC,
            l.created_at DESC NULLS LAST
    ) sub;

    RETURN jsonb_build_object(
        'success', true,
        'email', v_clean_email,
        'count', jsonb_array_length(COALESCE(v_ledgers, '[]'::jsonb)),
        'ledgers', COALESCE(v_ledgers, '[]'::jsonb)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.get_user_authorized_ledgers(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_authorized_ledgers(TEXT, UUID) TO authenticated, service_role;

-- 6.2 新增雲端 PIN 驗證專用 RPC（僅回傳 verified 布林值，絕不外洩 PIN 值本身）
CREATE OR REPLACE FUNCTION public.verify_admin_pin(
    p_ledger_id UUID,
    p_pin TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_input_pin TEXT := TRIM(COALESCE(p_pin, ''));
    v_stored_pin TEXT;
    v_verified BOOLEAN := FALSE;
BEGIN
    IF p_ledger_id IS NULL OR v_input_pin = '' THEN
        RETURN jsonb_build_object('success', true, 'verified', false);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'verified', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員');
    END IF;

    SELECT COALESCE(NULLIF(TRIM(admin_pin), ''), '8888')
    INTO v_stored_pin
    FROM public.ledgers
    WHERE id = p_ledger_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'verified', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    v_verified := (v_input_pin = v_stored_pin);

    RETURN jsonb_build_object(
        'success', true,
        'verified', v_verified
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'verified', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.verify_admin_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_admin_pin(UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. 登記資料庫遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261130_phase3_rpc_auth_and_pin_hardening',
    '第三波資料庫安全加固：15 支寫入型 RPC 全面補上成員與管理員權限閉環、保護系統預設分類、限制管理員 PIN 僅管理員可見並新增 verify_admin_pin 雲端驗證'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW();
