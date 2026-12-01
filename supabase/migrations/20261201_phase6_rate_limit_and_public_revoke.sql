-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第六波安全強化 — 管理員安全碼帳本級全域節流、邀請碼防猜測與函式權限收斂 (Phase 6)
-- 目的：
--   A. 強化 check_and_verify_ledger_pin：在既有單一呼叫者 5 次限制外，新增「每個帳本
--      全域 15 分鐘 20 次」累計鎖定，防堵透過重複匿名登入 (signInAnonymously) 繞過節流
--   B. 新建 invite_lookup_attempts 獨立節流表（與 ledger_pin_attempts 脫鉤以免外鍵衝突），
--      同步保護 get_ledger_invite_preview 與 join_ledger_by_invite 採單帳號 10 次節流
--      （不做全站全域鎖以杜絕 DoS，並豁免 SWEETHOME 示範帳本）
--   C. 全面補齊全站 13 支早期 SECURITY DEFINER 函式之 REVOKE ALL ... FROM PUBLIC 權限收斂
--      （含兩支觸發器函式 handle_new_user 與 log_transaction_deletion 徹底撤銷外部執行權）
-- 日期：2026-12-01
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- A. 強化管理員安全 PIN 碼防爆破：單帳號 5 次 + 單一帳本全域 20 次雙重節流
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_and_verify_ledger_pin(
    p_ledger_id UUID,
    p_input_pin TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_global_key CONSTANT TEXT := '__ledger_global__';
    v_actor_key TEXT;

    -- 單一呼叫者紀錄
    v_has_attempt BOOLEAN := FALSE;
    v_failed_count INT := 0;
    v_first_failed_at TIMESTAMPTZ;
    v_existing_locked_until TIMESTAMPTZ;

    -- 同一帳本全域累計紀錄（防換匿名 UID 繞過）
    v_has_global BOOLEAN := FALSE;
    v_global_failed_count INT := 0;
    v_global_first_failed_at TIMESTAMPTZ;
    v_global_locked_until TIMESTAMPTZ;

    v_stored_pin TEXT;
    v_clean_input TEXT := TRIM(COALESCE(p_input_pin, ''));

    v_next_count INT;
    v_window_start TIMESTAMPTZ;
    v_locked_until TIMESTAMPTZ;

    v_next_global_count INT;
    v_global_window_start TIMESTAMPTZ;
    v_global_locked_until_new TIMESTAMPTZ;
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN jsonb_build_object('verified', false, 'locked', false, 'not_found', true, 'message', '找不到指定的帳本');
    END IF;

    v_actor_key := COALESCE(auth.uid()::text, 'anon');

    SELECT failed_count, first_failed_at, locked_until
    INTO v_failed_count, v_first_failed_at, v_existing_locked_until
    FROM public.ledger_pin_attempts
    WHERE ledger_id = p_ledger_id AND actor_key = v_actor_key;
    v_has_attempt := FOUND;

    SELECT failed_count, first_failed_at, locked_until
    INTO v_global_failed_count, v_global_first_failed_at, v_global_locked_until
    FROM public.ledger_pin_attempts
    WHERE ledger_id = p_ledger_id AND actor_key = v_global_key;
    v_has_global := FOUND;

    IF (v_has_attempt AND v_existing_locked_until IS NOT NULL AND v_existing_locked_until > NOW())
       OR (v_has_global AND v_global_locked_until IS NOT NULL AND v_global_locked_until > NOW()) THEN
        RETURN jsonb_build_object(
            'verified', false,
            'locked', true,
            'message', '安全碼錯誤次數過多，已暫時鎖定 15 分鐘，請稍後再試'
        );
    END IF;

    SELECT TRIM(admin_pin) INTO v_stored_pin
    FROM public.ledgers
    WHERE id = p_ledger_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('verified', false, 'locked', false, 'not_found', true, 'message', '找不到指定的帳本');
    END IF;

    IF v_clean_input <> '' AND v_clean_input = COALESCE(NULLIF(v_stored_pin, ''), '8888') THEN
        DELETE FROM public.ledger_pin_attempts
        WHERE ledger_id = p_ledger_id
          AND actor_key IN (v_actor_key, v_global_key);

        RETURN jsonb_build_object('verified', true, 'locked', false);
    END IF;

    -- 1. 累計單一呼叫者失敗次數（15 分鐘內達 5 次鎖定）
    IF NOT v_has_attempt OR v_first_failed_at IS NULL OR v_first_failed_at < NOW() - INTERVAL '15 minutes' THEN
        v_next_count := 1;
        v_window_start := NOW();
    ELSE
        v_next_count := COALESCE(v_failed_count, 0) + 1;
        v_window_start := v_first_failed_at;
    END IF;

    IF v_next_count >= 5 THEN
        v_locked_until := NOW() + INTERVAL '15 minutes';
    ELSE
        v_locked_until := NULL;
    END IF;

    -- 2. 累計同一帳本全域失敗次數（15 分鐘內達 20 次鎖定）
    IF NOT v_has_global OR v_global_first_failed_at IS NULL OR v_global_first_failed_at < NOW() - INTERVAL '15 minutes' THEN
        v_next_global_count := 1;
        v_global_window_start := NOW();
    ELSE
        v_next_global_count := COALESCE(v_global_failed_count, 0) + 1;
        v_global_window_start := v_global_first_failed_at;
    END IF;

    IF v_next_global_count >= 20 THEN
        v_global_locked_until_new := NOW() + INTERVAL '15 minutes';
    ELSE
        v_global_locked_until_new := NULL;
    END IF;

    INSERT INTO public.ledger_pin_attempts (
        ledger_id, actor_key, failed_count, first_failed_at, locked_until, updated_at
    ) VALUES (
        p_ledger_id, v_actor_key, v_next_count, v_window_start, v_locked_until, NOW()
    )
    ON CONFLICT (ledger_id, actor_key) DO UPDATE SET
        failed_count = EXCLUDED.failed_count,
        first_failed_at = EXCLUDED.first_failed_at,
        locked_until = EXCLUDED.locked_until,
        updated_at = NOW();

    INSERT INTO public.ledger_pin_attempts (
        ledger_id, actor_key, failed_count, first_failed_at, locked_until, updated_at
    ) VALUES (
        p_ledger_id, v_global_key, v_next_global_count, v_global_window_start, v_global_locked_until_new, NOW()
    )
    ON CONFLICT (ledger_id, actor_key) DO UPDATE SET
        failed_count = EXCLUDED.failed_count,
        first_failed_at = EXCLUDED.first_failed_at,
        locked_until = EXCLUDED.locked_until,
        updated_at = NOW();

    IF v_next_count >= 5 OR v_next_global_count >= 20 THEN
        RETURN jsonb_build_object(
            'verified', false,
            'locked', true,
            'remaining', 0,
            'message', '安全碼連續錯誤次數過多，已暫時鎖定 15 分鐘，請稍後再試'
        );
    END IF;

    RETURN jsonb_build_object(
        'verified', false,
        'locked', false,
        'remaining', LEAST(GREATEST(0, 5 - v_next_count), GREATEST(0, 20 - v_next_global_count)),
        'message', '管理員安全 PIN 碼錯誤'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.check_and_verify_ledger_pin(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_verify_ledger_pin(UUID, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- B. 邀請碼猜測單帳號防爆破節流（獨立節流表 + 預覽/加入雙入口共用）
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invite_lookup_attempts (
    actor_key TEXT PRIMARY KEY,
    failed_count INT NOT NULL DEFAULT 0,
    first_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 安全原則：刻意不建任何公開 Policy，僅允許內部 SECURITY DEFINER RPC 讀寫
ALTER TABLE public.invite_lookup_attempts ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_invite_lookup_locked()
RETURNS BOOLEAN AS $$
DECLARE
    v_actor_key TEXT;
    v_locked_until TIMESTAMPTZ;
BEGIN
    IF coalesce(auth.role(), '') = 'service_role' THEN
        RETURN FALSE;
    END IF;

    v_actor_key := COALESCE(auth.uid()::text, 'anon');

    SELECT locked_until INTO v_locked_until
    FROM public.invite_lookup_attempts
    WHERE actor_key = v_actor_key;

    IF FOUND AND v_locked_until IS NOT NULL AND v_locked_until > NOW() THEN
        RETURN TRUE;
    END IF;

    RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.is_invite_lookup_locked() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_invite_lookup_locked() TO service_role;

CREATE OR REPLACE FUNCTION public.record_invite_lookup_result(p_success BOOLEAN)
RETURNS JSONB AS $$
DECLARE
    v_actor_key TEXT;
    v_has_attempt BOOLEAN := FALSE;
    v_failed_count INT := 0;
    v_first_failed_at TIMESTAMPTZ;
    v_next_count INT;
    v_window_start TIMESTAMPTZ;
    v_locked_until TIMESTAMPTZ;
BEGIN
    IF coalesce(auth.role(), '') = 'service_role' THEN
        RETURN jsonb_build_object('locked', false);
    END IF;

    v_actor_key := COALESCE(auth.uid()::text, 'anon');

    IF p_success THEN
        DELETE FROM public.invite_lookup_attempts
        WHERE actor_key = v_actor_key;

        RETURN jsonb_build_object('locked', false);
    END IF;

    SELECT failed_count, first_failed_at
    INTO v_failed_count, v_first_failed_at
    FROM public.invite_lookup_attempts
    WHERE actor_key = v_actor_key;
    v_has_attempt := FOUND;

    IF NOT v_has_attempt OR v_first_failed_at IS NULL OR v_first_failed_at < NOW() - INTERVAL '15 minutes' THEN
        v_next_count := 1;
        v_window_start := NOW();
    ELSE
        v_next_count := COALESCE(v_failed_count, 0) + 1;
        v_window_start := v_first_failed_at;
    END IF;

    IF v_next_count >= 10 THEN
        v_locked_until := NOW() + INTERVAL '15 minutes';
    ELSE
        v_locked_until := NULL;
    END IF;

    INSERT INTO public.invite_lookup_attempts (
        actor_key, failed_count, first_failed_at, locked_until, updated_at
    ) VALUES (
        v_actor_key, v_next_count, v_window_start, v_locked_until, NOW()
    )
    ON CONFLICT (actor_key) DO UPDATE SET
        failed_count = EXCLUDED.failed_count,
        first_failed_at = EXCLUDED.first_failed_at,
        locked_until = EXCLUDED.locked_until,
        updated_at = NOW();

    RETURN jsonb_build_object(
        'locked', (v_next_count >= 10),
        'remaining', GREATEST(0, 10 - v_next_count)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.record_invite_lookup_result(BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_invite_lookup_result(BOOLEAN) TO service_role;

-- 更新 join_ledger_by_invite：加入單帳號猜碼節流、示範帳本豁免，並改用純量變數避免未指派紀錄存取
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

    -- 門禁安全鎖檢查：若帳本已關閉新成員加入，且呼叫者既非建立者也非既有成員，則阻斷加入
    IF v_allow_new_members = FALSE THEN
        IF (v_ledger_created_by IS NULL OR v_ledger_created_by != auth.uid()) AND NOT EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = v_ledger_id AND user_id = auth.uid()
        ) THEN
            RETURN jsonb_build_object(
                'success', false,
                'is_gate_locked', true,
                'message', '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！'
            );
        END IF;
    END IF;

    -- 若目前呼叫者為該帳本建立者，角色自動恢復為 'owner'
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

    -- 先嘗試更新既有成員紀錄之角色
    UPDATE public.ledger_members
    SET role = assigned_role
    WHERE ledger_id = v_ledger_id AND user_id = auth.uid();

    -- 若尚未加入過，則新增成員紀錄（防幽靈假人：若帳本已有具名成員，嚴禁以預設「家庭成員」直接插入）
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

    -- 累加已使用次數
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

-- 更新 get_ledger_invite_preview：同步套用單帳號猜碼節流與示範帳本豁免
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

    -- 1. 先嘗試以邀請碼比對 (不分大小寫)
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
        -- 2. 備用：若傳入的是 ledger UUID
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

    -- 門禁安全鎖檢查：若帳本已關閉新成員加入，且呼叫者既非建立者也非既有成員，直接阻斷預覽，保護成員名冊絕不外洩
    IF v_allow_new_members = FALSE THEN
        IF (v_ledger_created_by IS NULL OR v_ledger_created_by != auth.uid()) AND NOT EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = v_ledger_id AND user_id = auth.uid()
        ) THEN
            RETURN jsonb_build_object(
                'success', false,
                'is_gate_locked', true,
                'ledger_name', v_ledger_name,
                'message', '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！'
            );
        END IF;
    END IF;

    -- 3. 查詢該帳本既有成員清單 (依 display_name 去重，保留最早加入者)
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
-- C. 收斂早期 13 支 SECURITY DEFINER 函式之 PUBLIC 預設執行權
-- ------------------------------------------------------------------------------
-- 1. 觸發器專用函式：僅系統觸發器自動調用，撤銷所有外部 RPC 執行權
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_transaction_deletion() FROM PUBLIC, anon, authenticated;

-- 2. RLS 輔助與既有業務 RPC：撤銷 PUBLIC 並明確授與所需角色（維持 100% 既有行為）
REVOKE ALL ON FUNCTION public.is_ledger_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_ledger_member(UUID) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_ledger_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_ledger_admin(UUID) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_admin_pin(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_admin_pin(UUID, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_allow_new_members(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_allow_new_members(UUID, BOOLEAN) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.add_family_member(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_family_member(UUID, TEXT, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.set_member_role(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, UUID, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.delete_cloud_ledger_admin(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_cloud_ledger_admin(UUID, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.secure_update_ledger(UUID, JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.secure_update_ledger(UUID, JSONB, UUID, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.secure_set_invite_code(UUID, TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.secure_set_invite_code(UUID, TEXT, UUID, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.secure_remove_member(UUID, UUID, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.secure_remove_member(UUID, UUID, UUID, UUID, TEXT) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- D. 登記遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261201_phase6_rate_limit_and_public_revoke',
    '第六波安全強化：新增管理員安全碼帳本級全域節流、邀請碼防猜測單帳號節流表、補齊全站 SECURITY DEFINER 函式 REVOKE FROM PUBLIC 權限收斂'
)
ON CONFLICT (version) DO UPDATE SET description = EXCLUDED.description, applied_at = NOW();
