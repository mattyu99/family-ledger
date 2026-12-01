-- ============================================================================
-- Phase 11: 管理員安全碼全面升級私有表雜湊隔離 (2026-12-01)
-- #1 / #2 方案 A：
--   1. 啟用 pgcrypto 擴充，建立 0 公開 RLS Policy 之私有密鑰表 public.ledger_secrets
--   2. 無損將既有 ledgers.admin_pin 轉為 bcrypt 單向雜湊存於 ledger_secrets 並清空明文
--   3. 解除 ledgers.admin_pin 之 NOT NULL 與 DEFAULT '8888'（保留欄位維持舊版相容）
--   4. 新增觸發器自動為新建立帳本產生雜湊並清除 ledgers.admin_pin 明文
--   5. 更新 PIN 驗證、設定、授權清單 RPC，並新增 get_ledger_pin_status 安全查詢介面
-- ============================================================================

-- 1. 啟用 pgcrypto 擴充功能（支援 crypt / gen_salt('bf')）
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. 建立管理員安全碼私有雜湊表（0 公開 RLS Policy，僅限內部 SECURITY DEFINER 與 service_role 存取）
CREATE TABLE IF NOT EXISTS public.ledger_secrets (
    ledger_id UUID PRIMARY KEY REFERENCES public.ledgers(id) ON DELETE CASCADE,
    admin_pin_hash TEXT NOT NULL,
    pin_length INT NOT NULL DEFAULT 4,
    is_default_pin BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.ledger_secrets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ledger_secrets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ledger_secrets TO service_role;

-- 3. 解除 ledgers.admin_pin 的預設值與非空約束（保留欄位本身以向下相容舊版查詢，但禁止存放明文）
ALTER TABLE public.ledgers ALTER COLUMN admin_pin DROP DEFAULT;
ALTER TABLE public.ledgers ALTER COLUMN admin_pin DROP NOT NULL;

-- 4. 無損遷移既有帳本安全碼至 ledger_secrets，並清除所有 ledgers.admin_pin 明文
DO $$
DECLARE
    v_row RECORD;
    v_raw TEXT;
BEGIN
    PERFORM set_config('search_path', 'public, extensions', true);

    FOR v_row IN
        SELECT id, admin_pin
        FROM public.ledgers
    LOOP
        v_raw := COALESCE(NULLIF(TRIM(v_row.admin_pin), ''), '8888');
        INSERT INTO public.ledger_secrets (
            ledger_id, admin_pin_hash, pin_length, is_default_pin, updated_at
        )
        VALUES (
            v_row.id,
            crypt(v_raw, gen_salt('bf')),
            length(v_raw),
            (v_raw = '8888'),
            NOW()
        )
        ON CONFLICT (ledger_id) DO NOTHING;
    END LOOP;

    UPDATE public.ledgers
    SET admin_pin = NULL
    WHERE admin_pin IS NOT NULL;
END $$;

-- 5. 新建帳本自動同步安全碼雜湊至 ledger_secrets，並清除 ledgers.admin_pin 明文
CREATE OR REPLACE FUNCTION public.sync_new_ledger_pin_secret()
RETURNS TRIGGER AS $$
DECLARE
    v_raw TEXT;
BEGIN
    v_raw := COALESCE(NULLIF(TRIM(NEW.admin_pin), ''), '8888');

    INSERT INTO public.ledger_secrets (
        ledger_id, admin_pin_hash, pin_length, is_default_pin, updated_at
    )
    VALUES (
        NEW.id,
        crypt(v_raw, gen_salt('bf')),
        length(v_raw),
        (v_raw = '8888'),
        NOW()
    )
    ON CONFLICT (ledger_id) DO NOTHING;

    IF NEW.admin_pin IS NOT NULL THEN
        UPDATE public.ledgers
        SET admin_pin = NULL
        WHERE id = NEW.id;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.sync_new_ledger_pin_secret() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_new_ledger_pin_secret ON public.ledgers;
CREATE TRIGGER trg_sync_new_ledger_pin_secret
    AFTER INSERT ON public.ledgers
    FOR EACH ROW EXECUTE FUNCTION public.sync_new_ledger_pin_secret();

-- 6. 更新管理員安全 PIN 碼防暴力破解檢核函式（改查 ledger_secrets bcrypt 雜湊比對）
CREATE OR REPLACE FUNCTION public.check_and_verify_ledger_pin(
    p_ledger_id UUID,
    p_input_pin TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_global_key CONSTANT TEXT := '__ledger_global__';
    v_actor_key TEXT;

    v_has_attempt BOOLEAN := FALSE;
    v_failed_count INT := 0;
    v_first_failed_at TIMESTAMPTZ;
    v_existing_locked_until TIMESTAMPTZ;

    v_has_global BOOLEAN := FALSE;
    v_global_failed_count INT := 0;
    v_global_first_failed_at TIMESTAMPTZ;
    v_global_locked_until TIMESTAMPTZ;

    v_pin_hash TEXT;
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

    IF NOT EXISTS (SELECT 1 FROM public.ledgers WHERE id = p_ledger_id) THEN
        RETURN jsonb_build_object('verified', false, 'locked', false, 'not_found', true, 'message', '找不到指定的帳本');
    END IF;

    SELECT admin_pin_hash INTO v_pin_hash
    FROM public.ledger_secrets
    WHERE ledger_id = p_ledger_id;

    IF v_clean_input <> '' AND v_pin_hash IS NOT NULL AND crypt(v_clean_input, v_pin_hash) = v_pin_hash THEN
        DELETE FROM public.ledger_pin_attempts
        WHERE ledger_id = p_ledger_id
          AND actor_key IN (v_actor_key, v_global_key);

        RETURN jsonb_build_object('verified', true, 'locked', false);
    END IF;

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

    IF random() < 0.1 THEN
        DELETE FROM public.ledger_pin_attempts
        WHERE updated_at < NOW() - INTERVAL '1 day'
          AND (locked_until IS NULL OR locked_until < NOW());
    END IF;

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

-- 7. 更新安全設定管理員 PIN 碼 RPC（寫入 bcrypt 雜湊至 ledger_secrets 並清空 ledgers.admin_pin）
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

    IF NOT EXISTS (SELECT 1 FROM public.ledgers WHERE id = p_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    INSERT INTO public.ledger_secrets (
        ledger_id, admin_pin_hash, pin_length, is_default_pin, updated_at
    )
    VALUES (
        p_ledger_id,
        crypt(v_clean_pin, gen_salt('bf')),
        length(v_clean_pin),
        (v_clean_pin = '8888'),
        NOW()
    )
    ON CONFLICT (ledger_id) DO UPDATE SET
        admin_pin_hash = EXCLUDED.admin_pin_hash,
        pin_length = EXCLUDED.pin_length,
        is_default_pin = EXCLUDED.is_default_pin,
        updated_at = NOW();

    UPDATE public.ledgers
    SET admin_pin = NULL,
        updated_at = NOW()
    WHERE id = p_ledger_id;

    RETURN jsonb_build_object(
        'success', true,
        'ledger_id', p_ledger_id,
        'pin_length', length(v_clean_pin),
        'is_default_pin', (v_clean_pin = '8888')
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_set_admin_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_set_admin_pin(UUID, TEXT) TO authenticated, service_role;

-- 8. 同步更新舊版介面 update_admin_pin RPC（寫入 bcrypt 雜湊且不再回傳明文）
DROP FUNCTION IF EXISTS public.update_admin_pin(UUID, TEXT);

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

    IF coalesce(auth.role(), '') <> 'service_role'
       AND (auth.uid() IS NULL OR NOT public.is_ledger_admin(target_ledger_id))
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能修改安全 PIN 碼');
    END IF;

    IF length(clean_pin) < 4 OR length(clean_pin) > 8 THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_pin_length', 'message', 'PIN 碼長度需在 4 至 8 碼之間');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.ledgers WHERE id = target_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    INSERT INTO public.ledger_secrets (
        ledger_id, admin_pin_hash, pin_length, is_default_pin, updated_at
    )
    VALUES (
        target_ledger_id,
        crypt(clean_pin, gen_salt('bf')),
        length(clean_pin),
        (clean_pin = '8888'),
        NOW()
    )
    ON CONFLICT (ledger_id) DO UPDATE SET
        admin_pin_hash = EXCLUDED.admin_pin_hash,
        pin_length = EXCLUDED.pin_length,
        is_default_pin = EXCLUDED.is_default_pin,
        updated_at = NOW();

    UPDATE public.ledgers
    SET admin_pin = NULL,
        updated_at = NOW()
    WHERE id = target_ledger_id;

    RETURN jsonb_build_object(
        'success', true,
        'ledger_id', target_ledger_id,
        'pin_length', length(clean_pin),
        'is_default_pin', (clean_pin = '8888')
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.update_admin_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_admin_pin(UUID, TEXT) TO authenticated, service_role;

-- 9. 新增安全查詢帳本安全碼狀態之 RPC（僅回傳狀態與位數，絕不洩漏明文或雜湊）
CREATE OR REPLACE FUNCTION public.get_ledger_pin_status(
    p_ledger_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_secret RECORD;
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required', 'message', '帳本 ID 不得為空');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND (auth.uid() IS NULL OR NOT public.is_ledger_member(p_ledger_id))
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '無權查詢此帳本安全碼狀態');
    END IF;

    SELECT pin_length, is_default_pin, updated_at
    INTO v_secret
    FROM public.ledger_secrets
    WHERE ledger_id = p_ledger_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', true,
            'has_pin', false,
            'is_default_pin', true,
            'pin_length', 4,
            'updated_at', NULL
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'has_pin', true,
        'is_default_pin', COALESCE(v_secret.is_default_pin, true),
        'pin_length', COALESCE(v_secret.pin_length, 4),
        'updated_at', v_secret.updated_at
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.get_ledger_pin_status(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ledger_pin_status(UUID) TO authenticated, service_role;

-- 10. 更新取得使用者已授權公帳清單 RPC（不再回傳 admin_pin 明文，改附帶加密狀態欄位）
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
            NULL::TEXT AS admin_pin,
            COALESCE(ls.is_default_pin, TRUE) AS is_default_pin,
            COALESCE(ls.pin_length, 4) AS pin_length,
            l.is_read_only,
            l.allow_new_members,
            l.created_by,
            COALESCE(lm.role, CASE WHEN l.created_by = p.id THEN 'owner' ELSE 'member' END) AS "userRole",
            COALESCE(NULLIF(trim(lm.custom_name), ''), p.display_name, '家庭成員') AS "userDisplayName",
            COALESCE(NULLIF(trim(lm.custom_avatar), ''), p.avatar_url, '👤') AS "userAvatar"
        FROM public.ledgers l
        LEFT JOIN public.ledger_secrets ls ON ls.ledger_id = l.id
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

-- 11. 登記版本遷移履歷
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261201_phase11_ledger_secrets_pin_hash',
    '第十一波商用級安全升級：啟用 pgcrypto 並建立私有表 ledger_secrets 單向雜湊隔離管理員安全碼、清空 ledgers 明文、新增狀態查詢與自動同步觸發器'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW(), description = EXCLUDED.description;
