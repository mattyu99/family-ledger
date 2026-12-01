-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第十波安全強化 — 邀請碼效期與次數上限控管、防誤扣次數與關閉陌生人 UUID 旁路 (Phase 10)
-- 目的：
--   1. 安全調整 ledger_invites：允許 expires_at 為 NULL（支援永久有效），將 max_uses 預設
--      改為 NULL，並將既有歷史預設 max_uses = 10 轉為 NULL（不中斷現行家庭舊邀請碼）
--   2. 升級 secure_set_invite_code：向下相容新增 p_expires_in_days 與 p_max_uses 參數
--   3. 升級 get_ledger_invite_preview 與 join_ledger_by_invite（嚴謹安全版）：
--      - 強制驗證 expires_at 與 max_uses（僅針對非既有成員之新訪客；老成員重連豁免）
--      - 僅於真正新增 ledger_members 時才累加 used_count，杜絕老成員重連耗盡次數
--      - 關閉陌生人直接使用帳本 UUID 繞過邀請碼加入／預覽之旁路
-- 日期：2026-12-01
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 調整 ledger_invites 表約束並安全保護既有舊邀請碼
-- ------------------------------------------------------------------------------
ALTER TABLE public.ledger_invites
    ALTER COLUMN expires_at DROP NOT NULL;

ALTER TABLE public.ledger_invites
    ALTER COLUMN max_uses DROP DEFAULT;

UPDATE public.ledger_invites
SET max_uses = NULL
WHERE max_uses = 10;

-- ------------------------------------------------------------------------------
-- 2. 升級 secure_set_invite_code（支援可選期限天數與使用次數上限）
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.secure_set_invite_code(UUID, TEXT, UUID, TEXT);
DROP FUNCTION IF EXISTS public.secure_set_invite_code(UUID, TEXT, UUID, TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.secure_set_invite_code(
    p_ledger_id UUID,
    p_invite_code TEXT,
    p_operator_id UUID DEFAULT NULL,
    p_admin_pin TEXT DEFAULT NULL,
    p_expires_in_days INT DEFAULT 365,
    p_max_uses INT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_clean_code TEXT;
    v_is_authorized BOOLEAN := FALSE;
    v_pin_res JSONB;
    v_expires_at TIMESTAMPTZ;
    v_max_uses INT;
BEGIN
    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可變更邀請碼');
    END IF;

    v_clean_code := UPPER(TRIM(COALESCE(p_invite_code, '')));
    IF LENGTH(v_clean_code) < 3 OR LENGTH(v_clean_code) > 15 THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_code_length', 'message', '邀請碼長度需在 3 至 15 個字元之間');
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_is_authorized := public.is_ledger_admin(p_ledger_id);
    END IF;

    IF NOT v_is_authorized
       AND p_operator_id IS NOT NULL
       AND (coalesce(auth.role(), '') = 'service_role' OR public.is_ledger_member(p_ledger_id))
    THEN
        v_is_authorized := EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = p_ledger_id AND user_id = p_operator_id AND role IN ('owner', 'admin')
        ) OR EXISTS (
            SELECT 1 FROM public.ledgers WHERE id = p_ledger_id AND created_by = p_operator_id
        );
    END IF;

    IF NOT v_is_authorized AND NULLIF(TRIM(COALESCE(p_admin_pin, '')), '') IS NOT NULL THEN
        v_pin_res := public.check_and_verify_ledger_pin(p_ledger_id, p_admin_pin);
        IF COALESCE((v_pin_res->>'locked')::boolean, false) THEN
            RETURN jsonb_build_object('success', false, 'error', 'pin_locked', 'locked', true, 'message', v_pin_res->>'message');
        END IF;
        v_is_authorized := COALESCE((v_pin_res->>'verified')::boolean, false);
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

    IF p_expires_in_days IS NULL OR p_expires_in_days <= 0 THEN
        v_expires_at := NULL;
    ELSE
        v_expires_at := NOW() + make_interval(days => LEAST(p_expires_in_days, 3650));
    END IF;

    IF p_max_uses IS NULL OR p_max_uses <= 0 THEN
        v_max_uses := NULL;
    ELSE
        v_max_uses := LEAST(p_max_uses, 999);
    END IF;

    DELETE FROM public.ledger_invites WHERE ledger_id = p_ledger_id;

    INSERT INTO public.ledger_invites (
        ledger_id,
        invite_code,
        created_by,
        expires_at,
        max_uses,
        used_count,
        created_at
    ) VALUES (
        p_ledger_id,
        v_clean_code,
        COALESCE(auth.uid(), p_operator_id),
        v_expires_at,
        v_max_uses,
        0,
        NOW()
    );

    RETURN jsonb_build_object(
        'success', true,
        'invite_code', v_clean_code,
        'expires_at', v_expires_at,
        'max_uses', v_max_uses,
        'used_count', 0
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_set_invite_code(UUID, TEXT, UUID, TEXT, INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.secure_set_invite_code(UUID, TEXT, UUID, TEXT, INT, INT) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. 升級 get_ledger_invite_preview（嚴格校驗效期/次數並關閉陌生人 UUID 旁路）
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ledger_invite_preview(invite_code_input TEXT)
RETURNS JSONB AS $$
DECLARE
    v_clean_code TEXT := UPPER(TRIM(COALESCE(invite_code_input, '')));
    v_is_demo_code BOOLEAN := (v_clean_code IN ('SWEETHOME', 'EE100000-0000-4000-8000-000000000001'));
    v_throttle_res JSONB;

    v_invite_ledger_id UUID := NULL;
    v_invite_code TEXT := NULL;
    v_invite_expires_at TIMESTAMPTZ := NULL;
    v_invite_max_uses INT := NULL;
    v_invite_used_count INT := 0;

    v_ledger_id UUID := NULL;
    v_ledger_name TEXT := NULL;
    v_ledger_created_by UUID := NULL;
    v_allow_new_members BOOLEAN := TRUE;
    v_is_existing_member BOOLEAN := FALSE;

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

    -- 1. 先嘗試以邀請碼比對 (暫不在 SQL 過濾期限，以便回傳清楚的過期或額滿原因)
    SELECT ledger_id, invite_code, expires_at, max_uses, COALESCE(used_count, 0)
    INTO v_invite_ledger_id, v_invite_code, v_invite_expires_at, v_invite_max_uses, v_invite_used_count
    FROM public.ledger_invites
    WHERE UPPER(TRIM(invite_code)) = v_clean_code
    LIMIT 1;

    IF v_invite_ledger_id IS NOT NULL THEN
        SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
        INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
        FROM public.ledgers
        WHERE id = v_invite_ledger_id;
    ELSE
        -- 2. 備用：傳入 ledger UUID（僅允許示範帳本或已是該帳本成員，關閉陌生人 UUID 旁路）
        BEGIN
            SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
            INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
            FROM public.ledgers
            WHERE id = TRIM(COALESCE(invite_code_input, ''))::UUID;
        EXCEPTION WHEN others THEN
            v_ledger_id := NULL;
        END;

        IF v_ledger_id IS NOT NULL THEN
            v_is_existing_member := public.is_ledger_member(v_ledger_id)
                OR (auth.uid() IS NOT NULL AND v_ledger_created_by IS NOT DISTINCT FROM auth.uid());
            IF NOT v_is_demo_code AND NOT v_is_existing_member THEN
                v_ledger_id := NULL;
            END IF;
        END IF;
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

    v_is_existing_member := public.is_ledger_member(v_ledger_id)
        OR (auth.uid() IS NOT NULL AND v_ledger_created_by IS NOT DISTINCT FROM auth.uid());

    -- 非既有成員檢查邀請碼是否過期或已達次數上限
    IF v_invite_ledger_id IS NOT NULL AND NOT v_is_demo_code AND NOT v_is_existing_member THEN
        IF v_invite_expires_at IS NOT NULL AND v_invite_expires_at <= NOW() THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'invite_expired',
                'is_expired', true,
                'message', '此邀請碼已過期，請聯繫帳本管理員重新產生'
            );
        END IF;

        IF v_invite_max_uses IS NOT NULL AND v_invite_used_count >= v_invite_max_uses THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'invite_max_uses_reached',
                'is_max_uses_reached', true,
                'message', '此邀請碼已達使用次數上限，請聯繫帳本管理員重設'
            );
        END IF;
    END IF;

    -- 門禁安全鎖檢查
    IF v_allow_new_members = FALSE AND NOT v_is_existing_member THEN
        RETURN jsonb_build_object(
            'success', false,
            'is_gate_locked', true,
            'ledger_name', v_ledger_name,
            'message', '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！'
        );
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
-- 4. 升級 join_ledger_by_invite（嚴格校驗效期/次數、僅新成員扣次數、關閉陌生人 UUID 旁路）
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
    v_invite_expires_at TIMESTAMPTZ := NULL;
    v_invite_max_uses INT := NULL;
    v_invite_used_count INT := 0;

    v_ledger_id UUID := NULL;
    v_ledger_name TEXT := NULL;
    v_ledger_created_by UUID := NULL;
    v_allow_new_members BOOLEAN := TRUE;
    v_is_existing_member BOOLEAN := FALSE;
    v_did_insert_member BOOLEAN := FALSE;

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

    SELECT id, ledger_id, invite_code, expires_at, max_uses, COALESCE(used_count, 0)
    INTO v_invite_id, v_invite_ledger_id, v_invite_code, v_invite_expires_at, v_invite_max_uses, v_invite_used_count
    FROM public.ledger_invites
    WHERE UPPER(TRIM(invite_code)) = v_clean_code
    LIMIT 1;

    IF v_invite_ledger_id IS NOT NULL THEN
        SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
        INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
        FROM public.ledgers
        WHERE id = v_invite_ledger_id;
    ELSE
        -- 備用：傳入 ledger UUID（僅允許示範帳本或已是該帳本成員，關閉陌生人 UUID 旁路）
        BEGIN
            SELECT id, name, created_by, COALESCE(allow_new_members, TRUE)
            INTO v_ledger_id, v_ledger_name, v_ledger_created_by, v_allow_new_members
            FROM public.ledgers
            WHERE id = TRIM(COALESCE(invite_code_input, ''))::UUID;
        EXCEPTION WHEN others THEN
            v_ledger_id := NULL;
        END;

        IF v_ledger_id IS NOT NULL THEN
            v_is_existing_member := public.is_ledger_member(v_ledger_id)
                OR (v_ledger_created_by IS NOT DISTINCT FROM auth.uid());
            IF NOT v_is_demo_code AND NOT v_is_existing_member THEN
                v_ledger_id := NULL;
            END IF;
        END IF;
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

    v_is_existing_member := public.is_ledger_member(v_ledger_id)
        OR (v_ledger_created_by IS NOT DISTINCT FROM auth.uid());

    -- 非既有成員檢查邀請碼效期與次數上限
    IF v_invite_id IS NOT NULL AND NOT v_is_demo_code AND NOT v_is_existing_member THEN
        IF v_invite_expires_at IS NOT NULL AND v_invite_expires_at <= NOW() THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'invite_expired',
                'is_expired', true,
                'message', '此邀請碼已過期，請聯繫帳本管理員重新產生'
            );
        END IF;

        IF v_invite_max_uses IS NOT NULL AND v_invite_used_count >= v_invite_max_uses THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'invite_max_uses_reached',
                'is_max_uses_reached', true,
                'message', '此邀請碼已達使用次數上限，請聯繫帳本管理員重設'
            );
        END IF;
    END IF;

    -- 門禁安全鎖檢查
    IF v_allow_new_members = FALSE AND NOT v_is_existing_member THEN
        RETURN jsonb_build_object(
            'success', false,
            'is_gate_locked', true,
            'message', '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！'
        );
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
        v_did_insert_member := TRUE;
    END IF;

    -- 僅真正新增成員時才累加使用次數，避免老成員自動重連耗盡額度
    IF v_invite_id IS NOT NULL AND v_did_insert_member THEN
        UPDATE public.ledger_invites
        SET used_count = COALESCE(used_count, 0) + 1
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

-- ------------------------------------------------------------------------------
-- 5. 登記遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261201_phase10_invite_limits_and_uuid_lock',
    '第十波安全強化：邀請碼支援效期與次數上限控管、老成員重連豁免免扣次數、並關閉陌生人 UUID 旁路'
)
ON CONFLICT (version) DO UPDATE SET description = EXCLUDED.description, applied_at = NOW();
