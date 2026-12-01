-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第五波 LINE 通知 RPC 權限閉環與匿名權限收斂 (Phase 5)
-- 目的：
--   1. 新增內部授權檢核函式 can_act_as_line_user(p_target_user_id UUID)，嚴格驗證
--      呼叫者必須為 service_role、本人／同人別名，或同屬非示範真實家庭帳本成員
--   2. 為個人 LINE RPC（generate_line_bind_code / get_line_notification_settings /
--      save_line_user_preferences / unbind_line_user）補齊身分檢核，封堵個人綁定
--      劫持、設定偷看與任意解除綁定漏洞，並防止透過 p_ledger_id 探測他家群組名稱
--   3. 全面撤銷 6 支 LINE 通知相關 RPC 之 PUBLIC 與 anon 執行權限，僅開放 authenticated / service_role
-- 日期：2026-12-01
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 內部輔助函式：驗證呼叫者是否有權代表目標成員執行個人 LINE 設定操作
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_act_as_line_user(
    p_target_user_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
    v_target_ids UUID[];
    v_caller_email TEXT;
BEGIN
    IF p_target_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    -- 1. LINE Webhook / 日報排程等伺服端 service_role 無條件放行
    IF coalesce(auth.role(), '') = 'service_role' THEN
        RETURN TRUE;
    END IF;

    -- 2. 未登入的匿名連線一律拒絕
    IF auth.uid() IS NULL THEN
        RETURN FALSE;
    END IF;

    -- 3. 目標帳號為呼叫者本人或其同人別名 UUID
    v_target_ids := public.resolve_same_member_ids(p_target_user_id);
    IF auth.uid() = p_target_user_id OR auth.uid() = ANY(v_target_ids) THEN
        RETURN TRUE;
    END IF;

    -- 4. 跨裝置 Google 登入與 auth_session_links 同信箱成員放行
    v_caller_email := public.get_verified_session_email();
    IF v_caller_email IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = ANY(v_target_ids)
          AND p.auth_email IS NOT NULL
          AND lower(trim(p.auth_email)) = v_caller_email
    ) THEN
        RETURN TRUE;
    END IF;

    -- 5. 同屬至少一個真實非示範帳本的家庭成員，維持家人可代為管理虛擬成員之相容性
    --    嚴格排除官方示範帳本 (SWEETHOME)，防止陌生人透過示範帳本越權
    IF EXISTS (
        SELECT 1 FROM public.ledgers l
        WHERE l.id <> 'ee100000-0000-4000-8000-000000000001'::uuid
          AND public.is_ledger_member(l.id)
          AND (
              l.created_by = ANY(v_target_ids)
              OR EXISTS (
                  SELECT 1 FROM public.ledger_members lm
                  WHERE lm.ledger_id = l.id
                    AND lm.user_id = ANY(v_target_ids)
              )
          )
    ) THEN
        RETURN TRUE;
    END IF;

    RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.can_act_as_line_user(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_act_as_line_user(UUID) TO service_role;

-- ------------------------------------------------------------------------------
-- 2. 強化 generate_line_bind_code：為個人綁定補上 can_act_as_line_user 權限檢核
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_line_bind_code(
    p_user_id UUID,
    p_target_type TEXT DEFAULT 'user',
    p_ledger_id UUID DEFAULT NULL,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_target_type TEXT := lower(trim(coalesce(p_target_type, 'user')));
    v_prefix TEXT;
    v_chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    v_code TEXT;
    v_suffix TEXT;
    v_expires_at TIMESTAMPTZ := NOW() + INTERVAL '10 minutes';
    v_i INT;
    v_attempt INT := 0;
BEGIN
    IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'profile_not_found', 'message', '找不到對應的家庭成員資料');
    END IF;

    IF v_target_type NOT IN ('user', 'group') THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_target_type', 'message', '不支援的綁定類型');
    END IF;

    IF v_target_type = 'user' THEN
        IF NOT public.can_act_as_line_user(p_user_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '無權為此成員產生個人 LINE 綁定碼');
        END IF;
    END IF;

    IF v_target_type = 'group' THEN
        IF p_ledger_id IS NULL OR p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
            RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_not_allowed', 'message', '示範帳本不支援綁定家庭 LINE 群組');
        END IF;

        IF NOT EXISTS (SELECT 1 FROM public.ledgers WHERE id = p_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的家庭帳本');
        END IF;

        IF NOT public.can_manage_line_group(p_ledger_id, p_user_id, p_admin_pin) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能產生家庭 LINE 群組綁定碼');
        END IF;
    END IF;

    DELETE FROM public.line_bind_tokens
    WHERE expires_at < NOW()
       OR (
           user_id = p_user_id
           AND target_type = v_target_type
           AND (v_target_type = 'user' OR ledger_id IS NOT DISTINCT FROM p_ledger_id)
       );

    v_prefix := CASE WHEN v_target_type = 'group' THEN 'GRP-' ELSE 'BIND-' END;

    LOOP
        v_attempt := v_attempt + 1;
        v_suffix := '';
        FOR v_i IN 1..6 LOOP
            v_suffix := v_suffix || substr(v_chars, 1 + floor(random() * length(v_chars))::INT, 1);
        END LOOP;
        v_code := v_prefix || v_suffix;

        IF NOT EXISTS (SELECT 1 FROM public.line_bind_tokens WHERE code = v_code) THEN
            EXIT;
        END IF;

        IF v_attempt >= 10 THEN
            RETURN jsonb_build_object('success', false, 'error', 'code_generation_failed', 'message', '產生綁定碼失敗，請稍後再試');
        END IF;
    END LOOP;

    INSERT INTO public.line_bind_tokens (code, target_type, user_id, ledger_id, expires_at)
    VALUES (
        v_code,
        v_target_type,
        p_user_id,
        CASE WHEN p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN NULL ELSE p_ledger_id END,
        v_expires_at
    );

    RETURN jsonb_build_object(
        'success', true,
        'code', v_code,
        'target_type', v_target_type,
        'expires_at', v_expires_at
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'internal_error', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.generate_line_bind_code(UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_line_bind_code(UUID, TEXT, UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. 強化 get_line_notification_settings：成員身分檢核 ＋ 防止 p_ledger_id 跨家庭探測
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_line_notification_settings(
    p_user_id UUID,
    p_ledger_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_user_ids UUID[];
    v_binding RECORD;
    v_effective_binding_uid UUID;
    v_user_binding JSONB;
    v_ledger_subs JSONB;
    v_group RECORD;
    v_group_binding JSONB;
BEGIN
    IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'profile_not_found', 'message', '找不到對應的成員資料');
    END IF;

    IF NOT public.can_act_as_line_user(p_user_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '無權讀取此成員的 LINE 通知設定');
    END IF;

    v_user_ids := public.resolve_same_member_ids(p_user_id);

    SELECT user_id, line_display_name, enabled, skip_quiet_day, bound_at
    INTO v_binding
    FROM public.line_user_bindings
    WHERE user_id = ANY(v_user_ids)
    ORDER BY (user_id = p_user_id) DESC, updated_at DESC
    LIMIT 1;

    IF v_binding.user_id IS NOT NULL THEN
        v_effective_binding_uid := v_binding.user_id;
        v_user_binding := jsonb_build_object(
            'is_bound', true,
            'line_display_name', v_binding.line_display_name,
            'enabled', v_binding.enabled,
            'skip_quiet_day', v_binding.skip_quiet_day,
            'bound_at', v_binding.bound_at
        );
    ELSE
        v_effective_binding_uid := p_user_id;
        v_user_binding := jsonb_build_object(
            'is_bound', false,
            'line_display_name', null,
            'enabled', false,
            'skip_quiet_day', false,
            'bound_at', null
        );
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::jsonb) INTO v_ledger_subs
    FROM (
        SELECT
            l.id AS "ledgerId",
            l.name AS "ledgerName",
            COALESCE(
                (
                    SELECT lm.role FROM public.ledger_members lm
                    WHERE lm.ledger_id = l.id AND lm.user_id = ANY(v_user_ids)
                    ORDER BY (lm.role = 'owner') DESC, (lm.role = 'admin') DESC
                    LIMIT 1
                ),
                CASE WHEN l.created_by = ANY(v_user_ids) THEN 'owner' ELSE 'member' END
            ) AS "role",
            COALESCE(s.enabled, false) AS "enabled",
            COALESCE(s.include_summary, true) AS "includeSummary",
            COALESCE(s.include_credit_cards, true) AS "includeCreditCards",
            COALESCE(s.include_memos, true) AS "includeMemos"
        FROM public.ledgers l
        LEFT JOIN public.line_ledger_subscriptions s
            ON s.ledger_id = l.id AND s.user_id = v_effective_binding_uid
        WHERE l.id <> 'ee100000-0000-4000-8000-000000000001'::uuid
          AND lower(l.name) NOT LIKE '%sweethome%'
          AND (
              l.created_by = ANY(v_user_ids)
              OR EXISTS (
                  SELECT 1 FROM public.ledger_members lm
                  WHERE lm.ledger_id = l.id AND lm.user_id = ANY(v_user_ids)
              )
          )
        ORDER BY l.created_at ASC
    ) sub;

    IF p_ledger_id IS NOT NULL
       AND p_ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
       AND (
           coalesce(auth.role(), '') = 'service_role'
           OR EXISTS (
               SELECT 1 FROM public.ledgers l
               WHERE l.id = p_ledger_id
                 AND (
                     l.created_by = ANY(v_user_ids)
                     OR EXISTS (
                         SELECT 1 FROM public.ledger_members lm
                         WHERE lm.ledger_id = p_ledger_id AND lm.user_id = ANY(v_user_ids)
                     )
                 )
           )
       )
    THEN
        SELECT ledger_id, group_name, enabled, skip_quiet_day, include_credit_cards, bound_at
        INTO v_group
        FROM public.line_group_bindings
        WHERE ledger_id = p_ledger_id
        LIMIT 1;
    END IF;

    IF v_group.ledger_id IS NOT NULL THEN
        v_group_binding := jsonb_build_object(
            'is_bound', true,
            'group_name', v_group.group_name,
            'enabled', v_group.enabled,
            'skip_quiet_day', v_group.skip_quiet_day,
            'include_credit_cards', v_group.include_credit_cards,
            'bound_at', v_group.bound_at
        );
    ELSE
        v_group_binding := jsonb_build_object(
            'is_bound', false,
            'group_name', null,
            'enabled', false,
            'skip_quiet_day', false,
            'include_credit_cards', false,
            'bound_at', null
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'user_binding', v_user_binding,
        'ledger_subscriptions', v_ledger_subs,
        'group_binding', v_group_binding
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'internal_error', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.get_line_notification_settings(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_line_notification_settings(UUID, UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. 強化 save_line_user_preferences：補上 can_act_as_line_user 權限檢核
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_line_user_preferences(
    p_user_id UUID,
    p_enabled BOOLEAN DEFAULT NULL,
    p_skip_quiet_day BOOLEAN DEFAULT NULL,
    p_ledger_id UUID DEFAULT NULL,
    p_ledger_enabled BOOLEAN DEFAULT NULL,
    p_include_summary BOOLEAN DEFAULT NULL,
    p_include_credit_cards BOOLEAN DEFAULT NULL,
    p_include_memos BOOLEAN DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_user_ids UUID[];
    v_binding_user_id UUID;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_user', 'message', '無效的使用者識別碼');
    END IF;

    IF NOT public.can_act_as_line_user(p_user_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '無權修改此成員的 LINE 通知偏好');
    END IF;

    v_user_ids := public.resolve_same_member_ids(p_user_id);

    SELECT user_id INTO v_binding_user_id
    FROM public.line_user_bindings
    WHERE user_id = ANY(v_user_ids)
    ORDER BY (user_id = p_user_id) DESC, updated_at DESC
    LIMIT 1;

    IF v_binding_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_bound', 'message', '尚未完成 LINE 帳號綁定');
    END IF;

    IF p_enabled IS NOT NULL OR p_skip_quiet_day IS NOT NULL THEN
        UPDATE public.line_user_bindings
        SET
            enabled = COALESCE(p_enabled, enabled),
            skip_quiet_day = COALESCE(p_skip_quiet_day, skip_quiet_day),
            updated_at = NOW()
        WHERE user_id = v_binding_user_id;
    END IF;

    IF p_ledger_id IS NOT NULL THEN
        IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
            RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_not_allowed', 'message', '示範帳本不可設定 LINE 日報');
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.ledgers l
            WHERE l.id = p_ledger_id
              AND (
                  l.created_by = ANY(v_user_ids)
                  OR EXISTS (
                      SELECT 1 FROM public.ledger_members lm
                      WHERE lm.ledger_id = p_ledger_id AND lm.user_id = ANY(v_user_ids)
                  )
              )
        ) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized_ledger', 'message', '您不是該帳本的成員');
        END IF;

        INSERT INTO public.line_ledger_subscriptions (
            user_id, ledger_id, enabled, include_summary, include_credit_cards, include_memos, updated_at
        ) VALUES (
            v_binding_user_id,
            p_ledger_id,
            COALESCE(p_ledger_enabled, true),
            COALESCE(p_include_summary, true),
            COALESCE(p_include_credit_cards, true),
            COALESCE(p_include_memos, true),
            NOW()
        )
        ON CONFLICT (user_id, ledger_id) DO UPDATE SET
            enabled = COALESCE(p_ledger_enabled, public.line_ledger_subscriptions.enabled),
            include_summary = COALESCE(p_include_summary, public.line_ledger_subscriptions.include_summary),
            include_credit_cards = COALESCE(p_include_credit_cards, public.line_ledger_subscriptions.include_credit_cards),
            include_memos = COALESCE(p_include_memos, public.line_ledger_subscriptions.include_memos),
            updated_at = NOW();
    END IF;

    RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'internal_error', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.save_line_user_preferences(UUID, BOOLEAN, BOOLEAN, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_line_user_preferences(UUID, BOOLEAN, BOOLEAN, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. 強化 unbind_line_user：補上 can_act_as_line_user 權限檢核
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.unbind_line_user(p_user_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_user_ids UUID[];
BEGIN
    IF p_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_user', 'message', '無效的使用者識別碼');
    END IF;

    IF NOT public.can_act_as_line_user(p_user_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '無權解除此成員的 LINE 綁定');
    END IF;

    v_user_ids := public.resolve_same_member_ids(p_user_id);

    DELETE FROM public.line_ledger_subscriptions WHERE user_id = ANY(v_user_ids);
    DELETE FROM public.line_user_bindings WHERE user_id = ANY(v_user_ids);
    DELETE FROM public.line_bind_tokens WHERE user_id = ANY(v_user_ids) AND target_type = 'user';

    RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'internal_error', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.unbind_line_user(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unbind_line_user(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. 收斂群組 LINE RPC 權限：全面撤銷 PUBLIC 與 anon 執行權限
-- ------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.save_line_group_preferences(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_line_group_preferences(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.unbind_line_group(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unbind_line_group(UUID, UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. 登記遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261201_phase5_line_rpc_auth',
    '第五波 LINE 通知 RPC 權限閉環：新增 can_act_as_line_user 驗證防個人綁定劫持、設定偷看與任意解綁，並全面撤銷 6 支 LINE RPC 之匿名權限'
)
ON CONFLICT (version) DO UPDATE SET description = EXCLUDED.description, applied_at = NOW();
