-- ============================================================================
-- Migration: 20261209_atomic_secure_update_transaction
-- 目的：將 secure_update_transaction 重構為單一次原子 UPDATE，
--       避免多欄位更新時拆成多筆 UPDATE 造成 Realtime 推送半更新舊狀態。
-- ============================================================================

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

    UPDATE public.transactions
    SET
        amount = CASE
            WHEN p_payload ? 'amount' AND NULLIF(p_payload->>'amount', '') IS NOT NULL
                THEN (p_payload->>'amount')::NUMERIC
            ELSE amount
        END,
        "type" = CASE
            WHEN p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL
                THEN (p_payload->>'type')
            ELSE "type"
        END,
        category_id = CASE
            WHEN p_payload ? 'category_id' THEN
                CASE
                    WHEN (p_payload->>'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'category_id')::UUID
                    ELSE NULL
                END
            ELSE category_id
        END,
        paid_by = CASE
            WHEN p_payload ? 'paid_by' THEN
                CASE
                    WHEN (p_payload->>'paid_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'paid_by')::UUID
                    ELSE NULL
                END
            ELSE paid_by
        END,
        merchant = CASE
            WHEN p_payload ? 'merchant' THEN NULLIF(p_payload->>'merchant', '')
            ELSE merchant
        END,
        payment_method = CASE
            WHEN p_payload ? 'payment_method' AND NULLIF(p_payload->>'payment_method', '') IS NOT NULL
                THEN (p_payload->>'payment_method')
            ELSE payment_method
        END,
        account_id = CASE
            WHEN p_payload ? 'account_id' THEN
                CASE
                    WHEN (p_payload->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'account_id')::UUID
                    ELSE NULL
                END
            ELSE account_id
        END,
        note = CASE
            WHEN p_payload ? 'note' THEN (p_payload->>'note')
            ELSE note
        END,
        image_url = CASE
            WHEN p_payload ? 'image_url' THEN NULLIF(p_payload->>'image_url', '')
            ELSE image_url
        END,
        is_settled = CASE
            WHEN p_payload ? 'is_settled' AND (p_payload->>'is_settled') IS NOT NULL
                THEN (p_payload->>'is_settled')::BOOLEAN
            ELSE is_settled
        END,
        is_reconciled = CASE
            WHEN p_payload ? 'is_reconciled' AND (p_payload->>'is_reconciled') IS NOT NULL
                THEN (p_payload->>'is_reconciled')::BOOLEAN
            ELSE is_reconciled
        END,
        completed_by = CASE
            WHEN p_payload ? 'completed_by' THEN
                CASE
                    WHEN (p_payload->>'completed_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'completed_by')::UUID
                    ELSE NULL
                END
            ELSE completed_by
        END,
        completed_at = CASE
            WHEN p_payload ? 'completed_at' THEN
                CASE
                    WHEN NULLIF(p_payload->>'completed_at', '') IS NOT NULL AND (p_payload->>'completed_at') != 'null'
                        THEN (p_payload->>'completed_at')::TIMESTAMPTZ
                    ELSE NULL
                END
            ELSE completed_at
        END,
        completion_note = CASE
            WHEN p_payload ? 'completion_note' THEN (p_payload->>'completion_note')
            ELSE completion_note
        END,
        reminder_date = CASE
            WHEN p_payload ? 'reminder_date' THEN NULLIF(p_payload->>'reminder_date', '')
            ELSE reminder_date
        END,
        reminder_target = CASE
            WHEN p_payload ? 'reminder_target' THEN NULLIF(p_payload->>'reminder_target', '')
            ELSE reminder_target
        END,
        linked_transaction_id = CASE
            WHEN p_payload ? 'linked_transaction_id' THEN
                CASE
                    WHEN (p_payload->>'linked_transaction_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'linked_transaction_id')::UUID
                    ELSE NULL
                END
            ELSE linked_transaction_id
        END,
        transacted_at = CASE
            WHEN p_payload ? 'transacted_at' AND NULLIF(p_payload->>'transacted_at', '') IS NOT NULL
                THEN (p_payload->>'transacted_at')::TIMESTAMPTZ
            ELSE transacted_at
        END,
        updated_at = NOW()
    WHERE id = p_tx_id;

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

-- 登記版本遷移履歷 (public.schema_migrations)
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261209_atomic_secure_update_transaction',
    '重構 secure_update_transaction 為單一次原子 UPDATE，避免多欄位更新造成 Realtime 推送半更新舊狀態'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW(), description = EXCLUDED.description;
