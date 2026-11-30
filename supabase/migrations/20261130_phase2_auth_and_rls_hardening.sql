-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第二波資料庫安全加固 — 封堵跨家庭越權側門 (Phase 2 Auth & RLS Hardening)
-- 目的：
--   1. 新增可信身分解析輔助函式 get_verified_session_email() 與系統總管白名單 is_system_super_admin()
--   2. 封堵 link_session_to_email() 與 get_user_authorized_ledgers() 信任前端任意 p_email 的冒領側門：
--      - 移除 anon 授權、強制 auth.uid() 本人操作
--      - 僅接受真實 Google OAuth JWT、有效未過期一次性 claim_code（驗證後原子核銷）、或本人已加鎖 profile
--   3. 封堵 get_all_cloud_ledgers_summary() 全站帳本與邀請碼外洩：
--      - 移除 anon 授權、僅系統總管白名單可巡檢全庫，一般使用者嚴格限定僅見自己參與的帳本
--   4. 收緊 batch_purge_ghost_ledgers_admin() 僅允許系統總管或帳本建立者清理真幽靈帳本
--   5. 收緊 ledger_invites SELECT 政策為僅所屬帳本成員可讀（訪客走受控 RPC）
--   6. 收緊 profiles INSERT / UPDATE 政策（未鎖定成員限同帳本操作）並加裝 guard_profile_lock_changes 防奪舍觸發器
-- 日期：2026-11-30
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 內部可信身分解析與系統總管判斷函式
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_verified_session_email()
RETURNS TEXT AS $$
DECLARE
    v_email TEXT;
BEGIN
    -- 1. 最高可信度：Supabase 簽發之真實 OAuth JWT 信箱
    v_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    IF v_email <> ''
       AND position('@' in v_email) > 0
       AND right(v_email, 13) <> '@family.local'
       AND v_email NOT LIKE '%anonymous%'
    THEN
        RETURN v_email;
    END IF;

    IF auth.uid() IS NULL THEN
        RETURN NULL;
    END IF;

    -- 2. 次高可信度：已通過驗證核發之獨立連線通行證 auth_session_links
    SELECT lower(trim(auth_email)) INTO v_email
    FROM public.auth_session_links
    WHERE session_uid = auth.uid()
    LIMIT 1;

    IF v_email IS NOT NULL
       AND v_email <> ''
       AND position('@' in v_email) > 0
       AND right(v_email, 13) <> '@family.local'
       AND v_email NOT LIKE '%anonymous%'
    THEN
        RETURN v_email;
    END IF;

    -- 3. 本人 auth.uid() 名下已加鎖之 profiles 紀錄
    SELECT lower(trim(auth_email)) INTO v_email
    FROM public.profiles
    WHERE id = auth.uid()
      AND auth_email IS NOT NULL
      AND is_locked = TRUE
    LIMIT 1;

    IF v_email IS NOT NULL
       AND v_email <> ''
       AND position('@' in v_email) > 0
       AND right(v_email, 13) <> '@family.local'
       AND v_email NOT LIKE '%anonymous%'
    THEN
        RETURN v_email;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.get_verified_session_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_verified_session_email() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_system_super_admin()
RETURNS BOOLEAN AS $$
DECLARE
    v_email TEXT;
BEGIN
    IF coalesce(auth.role(), '') = 'service_role' THEN
        RETURN TRUE;
    END IF;

    v_email := public.get_verified_session_email();
    IF v_email IS NULL THEN
        RETURN FALSE;
    END IF;

    RETURN v_email IN ('mattyu09@gmail.com');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.is_system_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_system_super_admin() TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. 封堵 link_session_to_email 冒領側門（先移除舊 2 參數重載防止殘留繞過）
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.link_session_to_email(TEXT, UUID);
DROP FUNCTION IF EXISTS public.link_session_to_email(TEXT, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.link_session_to_email(
    p_email TEXT,
    p_session_uid UUID DEFAULT NULL,
    p_claim_code TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_clean_email TEXT;
    v_jwt_email TEXT;
    v_uid UUID;
    v_clean_code TEXT;
    v_is_verified BOOLEAN := FALSE;
    v_matched_profile_id UUID;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '需先建立有效連線後才可核發通行證');
    END IF;

    -- 嚴格鎖定僅能為當前登入 Session 本人核發通行證
    IF p_session_uid IS NOT NULL AND p_session_uid <> auth.uid() THEN
        RETURN jsonb_build_object('success', false, 'error', 'session_mismatch', 'message', '無權限替其他裝置連線建立通行證');
    END IF;

    v_uid := auth.uid();
    v_clean_email := lower(trim(coalesce(p_email, '')));

    IF v_clean_email = ''
       OR position('@' in v_clean_email) = 0
       OR right(v_clean_email, 13) = '@family.local'
       OR v_clean_email LIKE '%anonymous%'
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_email', 'message', '未提供有效的認證信箱');
    END IF;

    -- 確認目標信箱確實為已受保護的真實成員身分
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE auth_email IS NOT NULL
          AND lower(trim(auth_email)) = v_clean_email
          AND is_locked = TRUE
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'profile_not_found', 'message', '找不到受保護的對應 Google 身分');
    END IF;

    -- 憑證驗證 1：Supabase 簽發之真實 Google OAuth JWT 信箱相符
    v_jwt_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    IF v_jwt_email = v_clean_email THEN
        v_is_verified := TRUE;
    END IF;

    -- 憑證驗證 2：有效且未過期的一次性認領驗證碼（通過後立即原子核銷防重放）
    v_clean_code := NULLIF(trim(coalesce(p_claim_code, '')), '');
    IF NOT v_is_verified AND v_clean_code IS NOT NULL THEN
        SELECT id INTO v_matched_profile_id
        FROM public.profiles
        WHERE auth_email IS NOT NULL
          AND lower(trim(auth_email)) = v_clean_email
          AND is_locked = TRUE
          AND claim_code = v_clean_code
          AND (claim_code_expires_at IS NULL OR claim_code_expires_at > NOW())
        LIMIT 1;

        IF v_matched_profile_id IS NOT NULL THEN
            UPDATE public.profiles
            SET claim_code = NULL,
                claim_code_expires_at = NULL,
                updated_at = NOW()
            WHERE id = v_matched_profile_id;
            v_is_verified := TRUE;
        END IF;
    END IF;

    -- 憑證驗證 3：目前 auth.uid() 本人名下已加鎖之 profiles 紀錄相符
    IF NOT v_is_verified THEN
        v_is_verified := EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = v_uid
              AND auth_email IS NOT NULL
              AND lower(trim(auth_email)) = v_clean_email
              AND is_locked = TRUE
        );
    END IF;

    IF NOT v_is_verified THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'verification_required',
            'message', '身分驗證未通過：請透過 Google 登入或輸入有效的 6 位數認領驗證碼'
        );
    END IF;

    INSERT INTO public.auth_session_links (session_uid, auth_email, linked_at)
    VALUES (v_uid, v_clean_email, NOW())
    ON CONFLICT (session_uid) DO UPDATE
    SET auth_email = EXCLUDED.auth_email,
        linked_at = NOW();

    RETURN jsonb_build_object(
        'success', true,
        'session_uid', v_uid,
        'email', v_clean_email
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.link_session_to_email(TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_session_to_email(TEXT, UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. 封堵 get_user_authorized_ledgers 冒領側門（僅認已驗證之可信身分來源）
-- ------------------------------------------------------------------------------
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

    -- 若呼叫端明確指定 p_email，必須與已驗證之信箱相符，徹底禁止探測他人公帳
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

    -- 僅在具備真實 Google OAuth JWT 背書時，自動幫當前 auth.uid() 建立/續期獨立通行證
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
            l.admin_pin,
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

-- ------------------------------------------------------------------------------
-- 4. 封堵 get_all_cloud_ledgers_summary 全站帳本與邀請碼外洩
--    系統總管白名單可檢視全庫；一般登入者嚴格限定僅能查看自己參與的帳本
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_all_cloud_ledgers_summary()
RETURNS JSONB AS $$
DECLARE
    result JSONB;
    v_is_super_admin BOOLEAN := FALSE;
BEGIN
    IF auth.uid() IS NULL AND coalesce(auth.role(), '') <> 'service_role' THEN
        RETURN jsonb_build_object(
            'ledgers', '[]'::jsonb,
            'totalCount', 0,
            'ghostCount', 0,
            'activeCount', 0,
            'scope', 'unauthorized'
        );
    END IF;

    v_is_super_admin := public.is_system_super_admin();

    WITH visible_ledgers AS (
        SELECT l.*
        FROM public.ledgers l
        WHERE v_is_super_admin OR public.is_ledger_member(l.id)
    ),
    ledger_tx_summary AS (
        SELECT
            t.ledger_id,
            COUNT(*)::INT AS tx_count,
            MAX(t.transacted_at) AS latest_tx_date
        FROM public.transactions t
        JOIN visible_ledgers vl ON vl.id = t.ledger_id
        GROUP BY t.ledger_id
    ),
    ledger_mem_summary AS (
        SELECT
            lm.ledger_id,
            COUNT(*)::INT AS member_count,
            COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'userId', lm.user_id,
                        'displayName', COALESCE(NULLIF(trim(lm.custom_name), ''), p.display_name, '未命名'),
                        'avatarUrl', COALESCE(NULLIF(trim(lm.custom_avatar), ''), p.avatar_url, '👤'),
                        'role', lm.role
                    )
                ) FILTER (WHERE lm.user_id IS NOT NULL),
                '[]'::jsonb
            ) AS members
        FROM public.ledger_members lm
        JOIN visible_ledgers vl ON vl.id = lm.ledger_id
        LEFT JOIN public.profiles p ON p.id = lm.user_id
        GROUP BY lm.ledger_id
    ),
    ledger_inv_summary AS (
        SELECT DISTINCT ON (inv.ledger_id)
            inv.ledger_id,
            inv.invite_code
        FROM public.ledger_invites inv
        JOIN visible_ledgers vl ON vl.id = inv.ledger_id
        ORDER BY inv.ledger_id, inv.created_at DESC
    ),
    full_ledgers AS (
        SELECT
            l.id,
            l.name,
            l.description,
            l.created_at,
            l.created_by,
            COALESCE(l.allow_new_members, TRUE) AS allow_new_members,
            CASE
                WHEN v_is_super_admin OR public.is_ledger_admin(l.id) THEN COALESCE(inv.invite_code, '')
                ELSE ''
            END AS invite_code,
            COALESCE(m.member_count, 0) AS member_count,
            COALESCE(m.members, '[]'::jsonb) AS members,
            COALESCE(t.tx_count, 0) AS tx_count,
            t.latest_tx_date,
            (COALESCE(m.member_count, 0) = 0 AND COALESCE(t.tx_count, 0) = 0) AS is_ghost,
            (COALESCE(t.tx_count, 0) = 0 AND COALESCE(m.member_count, 0) <= 1) AS is_test
        FROM visible_ledgers l
        LEFT JOIN ledger_tx_summary t ON t.ledger_id = l.id
        LEFT JOIN ledger_mem_summary m ON m.ledger_id = l.id
        LEFT JOIN ledger_inv_summary inv ON inv.ledger_id = l.id
        ORDER BY l.created_at ASC
    )
    SELECT jsonb_build_object(
        'ledgers', COALESCE(jsonb_agg(row_to_json(fl)), '[]'::jsonb),
        'totalCount', COUNT(*)::INT,
        'ghostCount', COUNT(*) FILTER (WHERE fl.is_ghost)::INT,
        'activeCount', COUNT(*) FILTER (WHERE fl.tx_count > 0)::INT,
        'scope', CASE WHEN v_is_super_admin THEN 'super_admin' ELSE 'member_only' END
    ) INTO result
    FROM full_ledgers fl;

    RETURN result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.get_all_cloud_ledgers_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_all_cloud_ledgers_summary() TO authenticated, service_role;

-- 同步強化 batch_purge_ghost_ledgers_admin：限定僅系統總管或該空帳本建立者可清理
CREATE OR REPLACE FUNCTION public.batch_purge_ghost_ledgers_admin(ghost_ledger_ids UUID[])
RETURNS JSONB AS $$
DECLARE
    deleted_count INT := 0;
    v_is_super_admin BOOLEAN := FALSE;
BEGIN
    IF auth.uid() IS NULL AND coalesce(auth.role(), '') <> 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '需登入授權後才能執行幽靈帳本清理');
    END IF;

    IF ghost_ledger_ids IS NULL OR array_length(ghost_ledger_ids, 1) = 0 THEN
        RETURN jsonb_build_object('success', true, 'count', 0);
    END IF;

    v_is_super_admin := public.is_system_super_admin();

    DELETE FROM public.ledgers l
    WHERE l.id = ANY(ghost_ledger_ids)
      AND l.id <> 'ee100000-0000-4000-8000-000000000001'::uuid
      AND (v_is_super_admin OR l.created_by = auth.uid())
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
-- 5. 收緊 ledger_invites 讀取與管理政策（禁止陌生人全表掃描所有家庭邀請碼）
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Anyone can verify invite code" ON public.ledger_invites;
DROP POLICY IF EXISTS "Members can view ledger invites" ON public.ledger_invites;
CREATE POLICY "Members can view ledger invites" ON public.ledger_invites
    FOR SELECT USING (public.is_ledger_member(ledger_id));

DROP POLICY IF EXISTS "Admins can manage invites" ON public.ledger_invites;
CREATE POLICY "Admins can manage invites" ON public.ledger_invites
    FOR ALL USING (public.is_ledger_admin(ledger_id));

-- ------------------------------------------------------------------------------
-- 6. 收緊 profiles 寫入與更新政策，並加裝防奪舍保護觸發器
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Anyone can insert profiles" ON public.profiles;
DROP POLICY IF EXISTS "Authenticated users can insert profiles" ON public.profiles;
CREATE POLICY "Authenticated users can insert profiles" ON public.profiles
    FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Anyone can update profiles" ON public.profiles;
DROP POLICY IF EXISTS "Authorized users can update profiles" ON public.profiles;
CREATE POLICY "Authorized users can update profiles" ON public.profiles
    FOR UPDATE USING (
        id = auth.uid()
        OR (
            auth_email IS NOT NULL
            AND lower(trim(auth_email)) = public.get_verified_session_email()
        )
        OR (
            NOT COALESCE(is_locked, FALSE)
            AND auth.uid() IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM public.ledger_members lm
                WHERE lm.user_id = profiles.id
                  AND public.is_ledger_member(lm.ledger_id)
            )
        )
    );

-- 防奪舍觸發器：一般連線新增或異動 auth_email / 加解鎖 is_locked 時，必須由真實 Google OAuth JWT 或本人驗證背書
CREATE OR REPLACE FUNCTION public.guard_profile_lock_changes()
RETURNS TRIGGER AS $$
DECLARE
    v_jwt_email TEXT;
    v_verified_email TEXT;
BEGIN
    -- 後端 service_role 或 SECURITY DEFINER 內部函式放行
    IF current_user IN ('postgres', 'supabase_admin', 'service_role')
       OR coalesce(auth.role(), '') = 'service_role'
    THEN
        RETURN NEW;
    END IF;

    v_jwt_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    v_verified_email := public.get_verified_session_email();

    IF TG_OP = 'INSERT' THEN
        IF NULLIF(trim(coalesce(NEW.auth_email, '')), '') IS NOT NULL
           OR COALESCE(NEW.is_locked, FALSE) = TRUE
        THEN
            IF v_jwt_email = ''
               OR position('@' in v_jwt_email) = 0
               OR right(v_jwt_email, 13) = '@family.local'
               OR v_jwt_email LIKE '%anonymous%'
               OR lower(trim(coalesce(NEW.auth_email, ''))) <> v_jwt_email
            THEN
                RAISE EXCEPTION 'Inserting locked profile or auth_email requires a matching verified Google OAuth session';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE：1. 若原紀錄已上鎖，禁止非本人竄改 auth_email 或解除 is_locked
    IF COALESCE(OLD.is_locked, FALSE) = TRUE THEN
        IF (NEW.auth_email IS DISTINCT FROM OLD.auth_email OR COALESCE(NEW.is_locked, FALSE) IS DISTINCT FROM TRUE) THEN
            IF v_verified_email IS NULL OR v_verified_email <> lower(trim(coalesce(OLD.auth_email, ''))) THEN
                RAISE EXCEPTION 'Unauthorized modification of locked profile security fields';
            END IF;
        END IF;
    END IF;

    -- UPDATE：2. 若試圖新綁定真實 auth_email 或將 is_locked 設為 TRUE，必須與真實 Google OAuth JWT 信箱一致
    IF (NEW.auth_email IS DISTINCT FROM OLD.auth_email AND NULLIF(trim(coalesce(NEW.auth_email, '')), '') IS NOT NULL)
       OR (COALESCE(NEW.is_locked, FALSE) = TRUE AND COALESCE(OLD.is_locked, FALSE) = FALSE)
    THEN
        IF v_jwt_email = ''
           OR position('@' in v_jwt_email) = 0
           OR right(v_jwt_email, 13) = '@family.local'
           OR v_jwt_email LIKE '%anonymous%'
           OR lower(trim(coalesce(NEW.auth_email, ''))) <> v_jwt_email
        THEN
            RAISE EXCEPTION 'Binding or locking auth_email requires a matching verified Google OAuth session';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, extensions, pg_temp;

DROP TRIGGER IF EXISTS tr_guard_profile_lock_changes ON public.profiles;
CREATE TRIGGER tr_guard_profile_lock_changes
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.guard_profile_lock_changes();

-- ------------------------------------------------------------------------------
-- 7. 登記資料庫遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261130_phase2_auth_and_rls_hardening',
    '第二波資料庫安全加固：封堵通行證與授權帳本冒領側門、落實雲端帳本總管總管白名單與成員隔離、收緊邀請碼與成員檔權限及防奪舍觸發器'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW();
