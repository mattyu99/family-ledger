-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第八波 P0 修復管理函式 NULL 權限繞過、門禁與示範子表防護及外鍵索引 (Phase 8)
-- 目的：
--   1. P0 緊急止血：修復 update_admin_pin、update_allow_new_members、set_member_role
--      因 SQL 三值邏輯 (!= auth.uid() 遇 NULL 回傳 UNKNOWN) 導致未登入可越權竄改的漏洞，
--      改用 auth.uid() IS NULL OR NOT is_ledger_admin(...) 嚴格攔截，並撤銷 anon 執行權
--   2. 修復 join_ledger_by_invite 入口 auth.uid() IS NULL 防護，並修正其與
--      get_ledger_invite_preview 門禁鎖的 != auth.uid() NULL 比較陷阱 (改用 IS DISTINCT FROM)
--   3. 補齊官方示範帳本 (SWEETHOME) transaction_splits 與 deleted_transactions 漏網唯讀鎖
--      (刻意保留 member_devices 開放訪客試玩統計)
--   4. 補建 ledger_members(user_id)、ledgers(created_by) 與 6 張高頻子表 ledger_id 外鍵索引
-- 日期：2026-12-01
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. P0 修復三支管理 RPC：消除 NULL 權限繞過、加上示範唯讀鎖並撤銷 anon 權限
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_admin_pin(
    target_ledger_id UUID,
    new_pin TEXT
)
RETURNS JSONB AS $$
DECLARE
    clean_pin TEXT := TRIM(COALESCE(new_pin, ''));
BEGIN
    IF target_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受唯讀保護，無法修改安全 PIN 碼');
    END IF;

    IF auth.uid() IS NULL OR NOT public.is_ledger_admin(target_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能修改安全 PIN 碼');
    END IF;

    IF length(clean_pin) < 4 OR length(clean_pin) > 8 THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_pin_length', 'message', 'PIN 碼長度需在 4 至 8 碼之間');
    END IF;

    UPDATE public.ledgers
    SET admin_pin = clean_pin,
        updated_at = NOW()
    WHERE id = target_ledger_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    RETURN jsonb_build_object('success', true, 'pin', clean_pin);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.update_admin_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_admin_pin(UUID, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_allow_new_members(
    target_ledger_id UUID,
    is_allowed BOOLEAN
)
RETURNS JSONB AS $$
BEGIN
    IF target_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受唯讀保護，無法調整門禁安全設定');
    END IF;

    IF auth.uid() IS NULL OR NOT public.is_ledger_admin(target_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能調整門禁安全設定');
    END IF;

    UPDATE public.ledgers
    SET allow_new_members = COALESCE(is_allowed, TRUE),
        updated_at = NOW()
    WHERE id = target_ledger_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    RETURN jsonb_build_object('success', true, 'allow_new_members', COALESCE(is_allowed, TRUE));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.update_allow_new_members(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_allow_new_members(UUID, BOOLEAN) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_member_role(
    target_ledger_id UUID,
    target_user_id UUID,
    new_role TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_created_by UUID;
BEGIN
    IF target_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受唯讀保護，無法變更成員權限');
    END IF;

    IF new_role IS NULL OR new_role NOT IN ('owner', 'admin', 'member', 'viewer') THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_role', 'message', '不支援的成員角色類型');
    END IF;

    SELECT created_by INTO v_created_by
    FROM public.ledgers
    WHERE id = target_ledger_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    IF auth.uid() IS NULL OR NOT public.is_ledger_admin(target_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能變更成員權限');
    END IF;

    IF v_created_by IS NOT NULL AND v_created_by = target_user_id AND new_role <> 'owner' THEN
        RETURN jsonb_build_object('success', false, 'message', '帳本原始建立者不能被降為一般成員');
    END IF;

    UPDATE public.ledger_members
    SET role = new_role
    WHERE ledger_id = target_ledger_id AND user_id = target_user_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'member_not_found', 'message', '找不到指定的家庭成員紀錄');
    END IF;

    RETURN jsonb_build_object('success', true, 'role', new_role);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.set_member_role(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. 修正 join_ledger_by_invite 與 get_ledger_invite_preview 的門禁 NULL 比較陷阱
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.join_ledger_by_invite(
    invite_code_input TEXT,
    claimed_role TEXT DEFAULT NULL,
    admin_pin_input TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_clean_code TEXT := UPPER(TRIM(COALESCE(invite_code_input, '')));
    v_is_demo_code BOOLEAN := (v_clean_code IN ('SWEETHOME', 'EE100000-0000-4000-8000-000000000001'));
    v_throttle_res JSONB;

    v_invite_id UUID := NULL;
    v_invite_ledger_id UUID := NULL;
    v_invite_code TEXT := NULL;

    v_ledger_id UUID := NULL;
    v_ledger_name TEXT := NULL;
    v_ledger_created_by UUID := NULL;
    v_allow_new_members BOOLEAN := TRUE;

    assigned_role TEXT;
    v_pin_res JSONB;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '請先建立連線身分後再加入帳本'
        );
    END IF;

    IF NOT v_is_demo_code AND public.is_invite_lookup_locked() THEN
        RETURN jsonb_build_object(
            'success', false,
            'locked', true,
            'error', 'invite_lookup_locked',
            'message', '邀請碼輸入錯誤次數過多，已暫時鎖定 15 分鐘，請稍後再試'
        );
    END IF;

    SELECT id, ledger_id, invite_code
    INTO v_invite_id, v_invite_ledger_id, v_invite_code
    FROM public.ledger_invites
    WHERE UPPER(TRIM(invite_code)) = v_clean_code
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 1;

    IF v_invite_ledger_id IS NOT NULL THEN
        SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
        INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
        FROM public.ledgers
        WHERE id = v_invite_ledger_id;
    ELSE
        BEGIN
            SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
            INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
            FROM public.ledgers
            WHERE id = TRIM(COALESCE(invite_code_input, ''))::UUID;
        EXCEPTION WHEN others THEN
            v_ledger_id := NULL;
        END;
    END IF;

    IF v_ledger_id IS NULL THEN
        IF NOT v_is_demo_code THEN
            v_throttle_res := public.record_invite_lookup_result(false);
            IF COALESCE((v_throttle_res->>'locked')::boolean, false) THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'locked', true,
                    'error', 'invite_lookup_locked',
                    'message', '邀請碼輸入錯誤次數過多，已暫時鎖定 15 分鐘，請稍後再試'
                );
            END IF;
        END IF;
        RETURN jsonb_build_object('success', false, 'message', '找不到此邀請碼或邀請碼已失效');
    END IF;

    IF NOT v_is_demo_code THEN
        PERFORM public.record_invite_lookup_result(true);
    END IF;

    -- 門禁安全鎖檢查：使用 IS DISTINCT FROM 避免 NULL 比較陷阱，並放行既有成員回歸
    IF v_allow_new_members = FALSE THEN
        IF NOT public.is_ledger_member(v_ledger_id)
           AND v_ledger_created_by IS DISTINCT FROM auth.uid() THEN
            RETURN jsonb_build_object(
                'success', false,
                'is_gate_locked', true,
                'message', '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！'
            );
        END IF;
    END IF;

    IF v_ledger_created_by = auth.uid() THEN
        assigned_role := 'owner';
    ELSIF claimed_role IN ('owner', 'admin') THEN
        v_pin_res := public.check_and_verify_ledger_pin(v_ledger_id, admin_pin_input);
        IF NOT COALESCE((v_pin_res->>'verified')::boolean, false) THEN
            RETURN jsonb_build_object(
                'success', false,
                'locked', COALESCE((v_pin_res->>'locked')::boolean, false),
                'message', COALESCE(v_pin_res->>'message', '管理員安全 PIN 碼錯誤，無法取得管理員權限！')
            );
        END IF;
        assigned_role := claimed_role;
    ELSE
        assigned_role := 'member';
    END IF;

    UPDATE public.ledger_members
    SET role = assigned_role
    WHERE ledger_id = v_ledger_id AND user_id = auth.uid();

    IF NOT FOUND THEN
        IF EXISTS (
            SELECT 1 FROM public.ledger_members lm
            JOIN public.profiles p ON p.id = lm.user_id
            WHERE lm.ledger_id = v_ledger_id AND p.display_name != '家庭成員' AND TRIM(COALESCE(p.display_name, '')) != ''
        ) AND EXISTS (
            SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND (p.display_name = '家庭成員' OR TRIM(COALESCE(p.display_name, '')) = '')
        ) THEN
            RETURN jsonb_build_object(
                'success', true,
                'ledger_id', v_ledger_id,
                'ledger_name', v_ledger_name,
                'requires_identity', true,
                'message', '請先選擇或輸入您在家庭中的稱謂'
            );
        END IF;

        INSERT INTO public.ledger_members (ledger_id, user_id, role)
        VALUES (v_ledger_id, auth.uid(), assigned_role);
    END IF;

    IF v_invite_id IS NOT NULL THEN
        UPDATE public.ledger_invites
        SET used_count = used_count + 1
        WHERE id = v_invite_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'ledger_id', v_ledger_id,
        'ledger_name', v_ledger_name,
        'assigned_role', assigned_role,
        'invite_code', COALESCE(v_invite_code, invite_code_input)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.join_ledger_by_invite(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_ledger_by_invite(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_ledger_invite_preview(invite_code_input TEXT)
RETURNS JSONB AS $$
DECLARE
    v_clean_code TEXT := UPPER(TRIM(COALESCE(invite_code_input, '')));
    v_is_demo_code BOOLEAN := (v_clean_code IN ('SWEETHOME', 'EE100000-0000-4000-8000-000000000001'));
    v_throttle_res JSONB;

    v_invite_ledger_id UUID := NULL;
    v_invite_code TEXT := NULL;

    v_ledger_id UUID := NULL;
    v_ledger_name TEXT := NULL;
    v_ledger_created_by UUID := NULL;
    v_allow_new_members BOOLEAN := TRUE;

    members_json JSONB;
BEGIN
    IF NOT v_is_demo_code AND public.is_invite_lookup_locked() THEN
        RETURN jsonb_build_object(
            'success', false,
            'locked', true,
            'error', 'invite_lookup_locked',
            'message', '邀請碼輸入錯誤次數過多，已暫時鎖定 15 分鐘，請稍後再試'
        );
    END IF;

    SELECT ledger_id, invite_code
    INTO v_invite_ledger_id, v_invite_code
    FROM public.ledger_invites
    WHERE UPPER(TRIM(invite_code)) = v_clean_code
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 1;

    IF v_invite_ledger_id IS NOT NULL THEN
        SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
        INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
        FROM public.ledgers
        WHERE id = v_invite_ledger_id;
    ELSE
        BEGIN
            SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
            INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
            FROM public.ledgers
            WHERE id = TRIM(COALESCE(invite_code_input, ''))::UUID;
        EXCEPTION WHEN others THEN
            v_ledger_id := NULL;
        END;
    END IF;

    IF v_ledger_id IS NULL THEN
        IF NOT v_is_demo_code THEN
            v_throttle_res := public.record_invite_lookup_result(false);
            IF COALESCE((v_throttle_res->>'locked')::boolean, false) THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'locked', true,
                    'error', 'invite_lookup_locked',
                    'message', '邀請碼輸入錯誤次數過多，已暫時鎖定 15 分鐘，請稍後再試'
                );
            END IF;
        END IF;
        RETURN jsonb_build_object('success', false, 'message', '找不到此邀請碼對應的帳本或邀請碼已失效');
    END IF;

    IF NOT v_is_demo_code THEN
        PERFORM public.record_invite_lookup_result(true);
    END IF;

    -- 門禁安全鎖檢查：使用 IS DISTINCT FROM 避免 NULL 比較陷阱
    IF v_allow_new_members = FALSE THEN
        IF NOT public.is_ledger_member(v_ledger_id)
           AND v_ledger_created_by IS DISTINCT FROM auth.uid() THEN
            RETURN jsonb_build_object(
                'success', false,
                'is_gate_locked', true,
                'ledger_name', v_ledger_name,
                'message', '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！'
            );
        END IF;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', sub.id,
                'display_name', sub.display_name,
                'avatar_url', sub.avatar_url,
                'role', sub.role
            ) ORDER BY sub.joined_at ASC
        ), '[]'::jsonb
    ) INTO members_json
    FROM (
        SELECT DISTINCT ON (p.display_name)
            p.id,
            p.display_name,
            p.avatar_url,
            lm.role,
            lm.joined_at
        FROM public.ledger_members lm
        JOIN public.profiles p ON lm.user_id = p.id
        WHERE lm.ledger_id = v_ledger_id
        ORDER BY p.display_name, lm.joined_at ASC
    ) sub;

    RETURN jsonb_build_object(
        'success', true,
        'ledger_id', v_ledger_id,
        'ledger_name', v_ledger_name,
        'invite_code', COALESCE(v_invite_code, invite_code_input),
        'members', members_json
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.get_ledger_invite_preview(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ledger_invite_preview(TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. 補齊示範帳本 SWEETHOME 2 張漏網子表之表層 RLS 唯讀保護
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can manage splits" ON public.transaction_splits;
CREATE POLICY "Members can manage splits" ON public.transaction_splits
    FOR ALL
    USING (
        EXISTS (
            SELECT 1 FROM public.transactions t
            WHERE t.id = transaction_splits.transaction_id
              AND t.ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
              AND public.is_ledger_member(t.ledger_id)
        )
    );

DROP POLICY IF EXISTS "帳本成員可記錄刪除墓碑" ON public.deleted_transactions;
CREATE POLICY "帳本成員可記錄刪除墓碑" ON public.deleted_transactions
    FOR INSERT
    WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "帳本成員可刪除墓碑(還原備份用)" ON public.deleted_transactions;
CREATE POLICY "帳本成員可刪除墓碑(還原備份用)" ON public.deleted_transactions
    FOR DELETE
    USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- ------------------------------------------------------------------------------
-- 4. 補建 8 個高頻外鍵查詢索引（純效能優化）
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_ledger_members_user_id
    ON public.ledger_members (user_id);

CREATE INDEX IF NOT EXISTS idx_ledgers_created_by
    ON public.ledgers (created_by);

CREATE INDEX IF NOT EXISTS idx_categories_ledger_id
    ON public.categories (ledger_id);

CREATE INDEX IF NOT EXISTS idx_payment_accounts_ledger_id
    ON public.payment_accounts (ledger_id);

CREATE INDEX IF NOT EXISTS idx_recurring_rules_ledger_id
    ON public.recurring_rules (ledger_id);

CREATE INDEX IF NOT EXISTS idx_payment_methods_ledger_id
    ON public.payment_methods (ledger_id);

CREATE INDEX IF NOT EXISTS idx_deleted_transactions_ledger_id
    ON public.deleted_transactions (ledger_id);

CREATE INDEX IF NOT EXISTS idx_ledger_invites_ledger_id
    ON public.ledger_invites (ledger_id);

-- ------------------------------------------------------------------------------
-- 5. 登記遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261201_phase8_p0_null_guard_and_indexes',
    '第八波 P0 安全修復：修補三支管理函式 NULL 權限繞過並撤銷匿名執行權、修正門禁鎖 NULL 比較陷阱、補齊示範帳本分帳與墓碑唯讀鎖及 8 個高頻外鍵索引'
)
ON CONFLICT (version) DO UPDATE SET description = EXCLUDED.description, applied_at = NOW();
