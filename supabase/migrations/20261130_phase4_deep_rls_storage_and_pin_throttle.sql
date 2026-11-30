-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第四波精準無痛加固 — 成員與帳本防越權、儲存桶保護、PIN 防爆破與索引優化 (Phase 4)
-- 目的：
--   1. 收緊 ledger_members (INSERT/UPDATE/DELETE) 與 ledgers (UPDATE) 為僅限建立者或管理員，堵死越權提權漏洞
--   2. 收緊 profiles 行級 SELECT 為僅限本人、同帳本成員或系統總管（不採欄位 REVOKE，完全相容 select('*')）並清空殘留認領碼
--   3. 鎖死 Storage statements 儲存桶之列舉/上傳/更新/刪除僅限該帳本所屬成員（維持 public = true 確保歷史圖片與 PDF 不破圖）
--   4. 補齊 ledgers.admin_pin NOT NULL、建立 ledger_pin_attempts 防暴力破解節流表，並強制 p_operator_id 軌道須為帳本成員
--   5. 補齊官方示範帳本 (SWEETHOME) 其餘資料表之表層 RLS 唯讀鎖，並撤銷 get_ledger_invite_preview 的 anon 權限
--   6. 修復 transactions.creator_id 矛盾約束、auth_session_links 外鍵與補齊 4 個高頻查詢索引
-- 日期：2026-11-30
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. A / B / C 核心資料表 RLS 閉環（無痛版）
-- ------------------------------------------------------------------------------

-- 1.1 A. ledger_members：拔除無條件 user_id = auth.uid() 與一般成員 FOR ALL，收斂為建立者或管理員
DROP POLICY IF EXISTS "Members can view ledger members" ON public.ledger_members;
CREATE POLICY "Members can view ledger members" ON public.ledger_members
    FOR SELECT USING (public.is_ledger_member(ledger_id) OR user_id = auth.uid());

DROP POLICY IF EXISTS "Members can insert ledger members" ON public.ledger_members;
DROP POLICY IF EXISTS "Admins/Owners can manage members" ON public.ledger_members;
DROP POLICY IF EXISTS "Users can leave ledger" ON public.ledger_members;
DROP POLICY IF EXISTS "Creators and admins can insert ledger members" ON public.ledger_members;
DROP POLICY IF EXISTS "Admins can update ledger members" ON public.ledger_members;
DROP POLICY IF EXISTS "Admins or self can delete ledger members" ON public.ledger_members;

CREATE POLICY "Creators and admins can insert ledger members" ON public.ledger_members
    FOR INSERT WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND (
            EXISTS (
                SELECT 1 FROM public.ledgers l
                WHERE l.id = ledger_id AND l.created_by = auth.uid()
            )
            OR public.is_ledger_admin(ledger_id)
        )
    );

CREATE POLICY "Admins can update ledger members" ON public.ledger_members
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_admin(ledger_id)
    );

CREATE POLICY "Admins or self can delete ledger members" ON public.ledger_members
    FOR DELETE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND (user_id = auth.uid() OR public.is_ledger_admin(ledger_id))
    );

-- 1.2 B. ledgers：收緊 UPDATE 僅限管理員（且禁止異動示範帳本）
DROP POLICY IF EXISTS "Owners can update ledgers" ON public.ledgers;
CREATE POLICY "Owners can update ledgers" ON public.ledgers
    FOR UPDATE USING (
        id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_admin(id)
    );

-- 1.3 C. profiles：清空歷史殘留 claim_code，並收緊行級 SELECT 為僅限本人、同帳本成員或系統總管
UPDATE public.profiles
SET claim_code = NULL,
    claim_code_expires_at = NULL
WHERE claim_code IS NOT NULL;

DROP POLICY IF EXISTS "Public profiles are viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "Authorized users can view profiles" ON public.profiles;
CREATE POLICY "Authorized users can view profiles" ON public.profiles
    FOR SELECT USING (
        id = auth.uid()
        OR (auth_email IS NOT NULL AND lower(trim(auth_email)) = public.get_verified_session_email())
        OR EXISTS (
            SELECT 1 FROM public.ledger_members lm
            WHERE lm.user_id = profiles.id
              AND public.is_ledger_member(lm.ledger_id)
        )
        OR public.is_system_super_admin()
    );

-- ------------------------------------------------------------------------------
-- 2. D. Storage statements Bucket 寫/改/刪/列舉保護（維持 public = true 不破圖）
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_access_statement_object(
    p_object_name TEXT,
    p_for_write BOOLEAN DEFAULT FALSE
)
RETURNS BOOLEAN AS $$
DECLARE
    v_folder TEXT;
    v_ledger_id UUID;
BEGIN
    IF coalesce(auth.role(), '') = 'service_role' THEN
        RETURN TRUE;
    END IF;

    IF auth.uid() IS NULL THEN
        RETURN FALSE;
    END IF;

    v_folder := split_part(coalesce(p_object_name, ''), '/', 1);
    IF v_folder !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN FALSE;
    END IF;

    v_ledger_id := v_folder::uuid;

    IF p_for_write AND v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN FALSE;
    END IF;

    RETURN public.is_ledger_member(v_ledger_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.can_access_statement_object(TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_statement_object(TEXT, BOOLEAN) TO authenticated, service_role;

DO $$
BEGIN
    EXECUTE 'DROP POLICY IF EXISTS "Anyone can view statements" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Anyone can upload statements" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Anyone can update statements" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Anyone can delete statements" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Members can list statements" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Members can upload statements" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Members can update statements" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Members can delete statements" ON storage.objects';

    EXECUTE 'CREATE POLICY "Members can list statements" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = ''statements'' AND public.can_access_statement_object(name, false))';
    EXECUTE 'CREATE POLICY "Members can upload statements" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = ''statements'' AND public.can_access_statement_object(name, true))';
    EXECUTE 'CREATE POLICY "Members can update statements" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = ''statements'' AND public.can_access_statement_object(name, true)) WITH CHECK (bucket_id = ''statements'' AND public.can_access_statement_object(name, true))';
    EXECUTE 'CREATE POLICY "Members can delete statements" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = ''statements'' AND public.can_access_statement_object(name, true))';
EXCEPTION
    WHEN insufficient_privilege THEN
        RAISE NOTICE 'Insufficient privilege to alter storage.objects policies directly: %', SQLERRM;
END $$;

-- ------------------------------------------------------------------------------
-- 3. PIN 防暴力破解節流表與 admin_pin NOT NULL 收尾
-- ------------------------------------------------------------------------------
UPDATE public.ledgers
SET admin_pin = '8888'
WHERE admin_pin IS NULL OR TRIM(admin_pin) = '';

ALTER TABLE public.ledgers ALTER COLUMN admin_pin SET DEFAULT '8888';
ALTER TABLE public.ledgers ALTER COLUMN admin_pin SET NOT NULL;

CREATE TABLE IF NOT EXISTS public.ledger_pin_attempts (
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    actor_key TEXT NOT NULL,
    failed_count INT NOT NULL DEFAULT 0,
    first_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (ledger_id, actor_key)
);

-- 安全原則：刻意不對一般用戶建立公開 Policy，僅允許內部 SECURITY DEFINER RPC 讀寫
ALTER TABLE public.ledger_pin_attempts ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.check_and_verify_ledger_pin(
    p_ledger_id UUID,
    p_input_pin TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_actor_key TEXT;
    v_has_attempt BOOLEAN := FALSE;
    v_failed_count INT := 0;
    v_first_failed_at TIMESTAMPTZ;
    v_existing_locked_until TIMESTAMPTZ;
    v_stored_pin TEXT;
    v_clean_input TEXT := TRIM(COALESCE(p_input_pin, ''));
    v_next_count INT;
    v_window_start TIMESTAMPTZ;
    v_locked_until TIMESTAMPTZ;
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

    IF v_has_attempt AND v_existing_locked_until IS NOT NULL AND v_existing_locked_until > NOW() THEN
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
        WHERE ledger_id = p_ledger_id AND actor_key = v_actor_key;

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

    INSERT INTO public.ledger_pin_attempts (
        ledger_id,
        actor_key,
        failed_count,
        first_failed_at,
        locked_until,
        updated_at
    ) VALUES (
        p_ledger_id,
        v_actor_key,
        v_next_count,
        v_window_start,
        v_locked_until,
        NOW()
    )
    ON CONFLICT (ledger_id, actor_key) DO UPDATE SET
        failed_count = EXCLUDED.failed_count,
        first_failed_at = EXCLUDED.first_failed_at,
        locked_until = EXCLUDED.locked_until,
        updated_at = NOW();

    IF v_next_count >= 5 THEN
        RETURN jsonb_build_object(
            'verified', false,
            'locked', true,
            'remaining', 0,
            'message', '安全碼連續錯誤達 5 次，已暫時鎖定 15 分鐘，請稍後再試'
        );
    END IF;

    RETURN jsonb_build_object(
        'verified', false,
        'locked', false,
        'remaining', GREATEST(0, 5 - v_next_count),
        'message', '管理員安全 PIN 碼錯誤'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.check_and_verify_ledger_pin(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_verify_ledger_pin(UUID, TEXT) TO service_role;

-- 3.1 verify_admin_pin：接入防暴力破解節流
CREATE OR REPLACE FUNCTION public.verify_admin_pin(
    p_ledger_id UUID,
    p_pin TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_input_pin TEXT := TRIM(COALESCE(p_pin, ''));
    v_pin_res JSONB;
BEGIN
    IF p_ledger_id IS NULL OR v_input_pin = '' THEN
        RETURN jsonb_build_object('success', true, 'verified', false);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'verified', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員');
    END IF;

    v_pin_res := public.check_and_verify_ledger_pin(p_ledger_id, v_input_pin);

    IF COALESCE((v_pin_res->>'not_found')::boolean, false) THEN
        RETURN jsonb_build_object('success', false, 'verified', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    IF COALESCE((v_pin_res->>'locked')::boolean, false) THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'locked', true,
            'error', 'pin_locked',
            'message', v_pin_res->>'message'
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'verified', COALESCE((v_pin_res->>'verified')::boolean, false)
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'verified', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.verify_admin_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_admin_pin(UUID, TEXT) TO authenticated, service_role;

-- 3.2 join_ledger_by_invite：接入防爆破檢核並排除空 PIN 放行
DROP FUNCTION IF EXISTS public.join_ledger_by_invite(TEXT);
DROP FUNCTION IF EXISTS public.join_ledger_by_invite(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.join_ledger_by_invite(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.join_ledger_by_invite(
    invite_code_input TEXT,
    claimed_role TEXT DEFAULT NULL,
    admin_pin_input TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    target_invite RECORD;
    target_ledger RECORD;
    assigned_role TEXT;
    v_pin_res JSONB;
BEGIN
    SELECT * INTO target_invite FROM public.ledger_invites
    WHERE UPPER(TRIM(invite_code)) = UPPER(TRIM(invite_code_input))
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 1;

    IF NOT FOUND THEN
        BEGIN
            SELECT * INTO target_ledger FROM public.ledgers WHERE id = invite_code_input::UUID;
        EXCEPTION WHEN others THEN
            target_ledger := NULL;
        END;

        IF target_ledger IS NULL THEN
            RETURN jsonb_build_object('success', false, 'message', '找不到此邀請碼或邀請碼已失效');
        END IF;
    ELSE
        SELECT * INTO target_ledger FROM public.ledgers WHERE id = target_invite.ledger_id;
    END IF;

    -- 門禁安全鎖檢查：若帳本已關閉新成員加入，且呼叫者既非建立者也非既有成員，則阻斷加入
    IF COALESCE(target_ledger.allow_new_members, TRUE) = FALSE THEN
        IF (target_ledger.created_by IS NULL OR target_ledger.created_by != auth.uid()) AND NOT EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = target_ledger.id AND user_id = auth.uid()
        ) THEN
            RETURN jsonb_build_object(
                'success', false,
                'is_gate_locked', true,
                'message', '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！'
            );
        END IF;
    END IF;

    -- 若目前呼叫者為該帳本建立者，角色自動恢復為 'owner'
    IF target_ledger.created_by = auth.uid() THEN
        assigned_role := 'owner';
    ELSIF claimed_role IN ('owner', 'admin') THEN
        v_pin_res := public.check_and_verify_ledger_pin(target_ledger.id, admin_pin_input);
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
    WHERE ledger_id = target_ledger.id AND user_id = auth.uid();

    -- 若尚未加入過，則新增成員紀錄（防幽靈假人：若帳本已有具名成員，嚴禁以預設「家庭成員」直接插入）
    IF NOT FOUND THEN
        IF EXISTS (
            SELECT 1 FROM public.ledger_members lm
            JOIN public.profiles p ON p.id = lm.user_id
            WHERE lm.ledger_id = target_ledger.id AND p.display_name != '家庭成員' AND TRIM(COALESCE(p.display_name, '')) != ''
        ) AND EXISTS (
            SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND (p.display_name = '家庭成員' OR TRIM(COALESCE(p.display_name, '')) = '')
        ) THEN
            RETURN jsonb_build_object(
                'success', true,
                'ledger_id', target_ledger.id,
                'ledger_name', target_ledger.name,
                'requires_identity', true,
                'message', '請先選擇或輸入您在家庭中的稱謂'
            );
        END IF;

        INSERT INTO public.ledger_members (ledger_id, user_id, role)
        VALUES (target_ledger.id, auth.uid(), assigned_role);
    END IF;

    -- 累加已使用次數
    IF target_invite.id IS NOT NULL THEN
        UPDATE public.ledger_invites
        SET used_count = used_count + 1
        WHERE id = target_invite.id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'ledger_id', target_ledger.id,
        'ledger_name', target_ledger.name,
        'assigned_role', assigned_role,
        'invite_code', COALESCE(target_invite.invite_code, invite_code_input)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.join_ledger_by_invite(TEXT, TEXT, TEXT) TO anon, authenticated;

-- 3.3 delete_cloud_ledger_admin：接入防爆破檢核並排除空 PIN 放行
CREATE OR REPLACE FUNCTION public.delete_cloud_ledger_admin(
    target_ledger_id UUID,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_is_authorized BOOLEAN := FALSE;
    v_ledger RECORD;
    v_pin_res JSONB;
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

    -- 權限檢查 2：管理員安全 PIN 碼（須傳入非空值並通過防爆破檢核）
    IF NOT v_is_authorized AND NULLIF(TRIM(COALESCE(p_admin_pin, '')), '') IS NOT NULL THEN
        v_pin_res := public.check_and_verify_ledger_pin(target_ledger_id, p_admin_pin);
        IF COALESCE((v_pin_res->>'locked')::boolean, false) THEN
            RETURN jsonb_build_object('success', false, 'locked', true, 'message', v_pin_res->>'message');
        END IF;
        v_is_authorized := COALESCE((v_pin_res->>'verified')::boolean, false);
    END IF;

    IF NOT v_is_authorized THEN
        RETURN jsonb_build_object('success', false, 'message', '無權限刪除此帳本：只有帳本建立者或具備 owner 權限之管理員可執行此操作');
    END IF;

    DELETE FROM public.ledgers WHERE id = target_ledger_id;

    RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.delete_cloud_ledger_admin(UUID, TEXT) TO anon, authenticated;

-- 3.4 secure_update_ledger：p_operator_id 軌道須為本帳本成員 + PIN 軌道防爆破檢核
CREATE OR REPLACE FUNCTION public.secure_update_ledger(
    p_ledger_id UUID,
    p_payload JSONB,
    p_operator_id UUID DEFAULT NULL,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_is_authorized BOOLEAN := FALSE;
    v_pin_res JSONB;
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

    -- 軌道 2：透過本地活動成員 ID（必須當前連線本身亦通過本帳本成員驗證，封殺跨家庭冒用）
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

    -- 軌道 3：透過管理員 PIN 碼驗證（禁止空 PIN 放行 + 節流保護）
    IF NOT v_is_authorized AND NULLIF(TRIM(COALESCE(p_admin_pin, '')), '') IS NOT NULL THEN
        v_pin_res := public.check_and_verify_ledger_pin(p_ledger_id, p_admin_pin);
        IF COALESCE((v_pin_res->>'locked')::boolean, false) THEN
            RETURN jsonb_build_object('success', false, 'error', 'pin_locked', 'locked', true, 'message', v_pin_res->>'message');
        END IF;
        v_is_authorized := COALESCE((v_pin_res->>'verified')::boolean, false);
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

-- 3.5 secure_set_invite_code：p_operator_id 軌道須為本帳本成員 + PIN 軌道防爆破檢核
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
    v_pin_res JSONB;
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

-- 3.6 secure_remove_member：p_operator_id 軌道須為本帳本成員 + PIN 軌道防爆破檢核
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
    v_pin_res JSONB;
BEGIN
    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受保護，不可移除成員');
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

-- 3.7 can_manage_line_group：p_operator_id 軌道須為本帳本成員 + PIN 軌道防爆破檢核
CREATE OR REPLACE FUNCTION public.can_manage_line_group(
    p_ledger_id UUID,
    p_operator_id UUID,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS BOOLEAN AS $$
DECLARE
    v_is_authorized BOOLEAN := FALSE;
    v_operator_ids UUID[];
    v_pin_res JSONB;
BEGIN
    IF p_ledger_id IS NULL OR p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN FALSE;
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_is_authorized := public.is_ledger_admin(p_ledger_id);
    END IF;

    IF NOT v_is_authorized
       AND p_operator_id IS NOT NULL
       AND (coalesce(auth.role(), '') = 'service_role' OR public.is_ledger_member(p_ledger_id))
    THEN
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
        v_pin_res := public.check_and_verify_ledger_pin(p_ledger_id, p_admin_pin);
        v_is_authorized := COALESCE((v_pin_res->>'verified')::boolean, false);
    END IF;

    RETURN v_is_authorized;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.can_manage_line_group(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_line_group(UUID, UUID, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 4. 示範帳本 (SWEETHOME) 其餘資料表唯讀保護 ＋ 撤銷 get_ledger_invite_preview 之 anon
-- ------------------------------------------------------------------------------

-- 4.1 categories（保留系統分類及成員讀取，寫入嚴格排除 NULL 及示範帳本）
DROP POLICY IF EXISTS "Members can manage categories" ON public.categories;
CREATE POLICY "Members can manage categories" ON public.categories
    FOR ALL USING (
        ledger_id IS NOT NULL
        AND ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 4.2 ledger_budgets
DROP POLICY IF EXISTS "成員可新增所屬帳本的預算設定" ON public.ledger_budgets;
CREATE POLICY "成員可新增所屬帳本的預算設定" ON public.ledger_budgets
    FOR INSERT WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "成員可更新所屬帳本的預算設定" ON public.ledger_budgets;
CREATE POLICY "成員可更新所屬帳本的預算設定" ON public.ledger_budgets
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "成員可刪除所屬帳本的預算設定" ON public.ledger_budgets;
CREATE POLICY "成員可刪除所屬帳本的預算設定" ON public.ledger_budgets
    FOR DELETE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 4.3 payment_methods
DROP POLICY IF EXISTS "成員可新增所屬帳本的付款方式" ON public.payment_methods;
CREATE POLICY "成員可新增所屬帳本的付款方式" ON public.payment_methods
    FOR INSERT WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "成員可更新所屬帳本的付款方式" ON public.payment_methods;
CREATE POLICY "成員可更新所屬帳本的付款方式" ON public.payment_methods
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 4.4 recurring_rules
DROP POLICY IF EXISTS "成員可新增所屬帳本的週期規則" ON public.recurring_rules;
CREATE POLICY "成員可新增所屬帳本的週期規則" ON public.recurring_rules
    FOR INSERT WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "成員可更新所屬帳本的週期規則" ON public.recurring_rules;
CREATE POLICY "成員可更新所屬帳本的週期規則" ON public.recurring_rules
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 4.5 member_devices（保留示範帳本訪客打點 INSERT / UPDATE，僅禁止刪除示範帳本裝置記錄）
DROP POLICY IF EXISTS "成員可管理所屬帳本的裝置" ON public.member_devices;
DROP POLICY IF EXISTS "成員可讀取所屬帳本的裝置清單" ON public.member_devices;
DROP POLICY IF EXISTS "成員可登記所屬帳本的裝置" ON public.member_devices;
DROP POLICY IF EXISTS "成員可更新所屬帳本的裝置心跳" ON public.member_devices;
DROP POLICY IF EXISTS "成員可解除所屬帳本的裝置綁定" ON public.member_devices;

CREATE POLICY "成員可讀取所屬帳本的裝置清單" ON public.member_devices
    FOR SELECT USING (public.is_ledger_member(ledger_id));

CREATE POLICY "成員可登記所屬帳本的裝置" ON public.member_devices
    FOR INSERT WITH CHECK (public.is_ledger_member(ledger_id));

CREATE POLICY "成員可更新所屬帳本的裝置心跳" ON public.member_devices
    FOR UPDATE USING (public.is_ledger_member(ledger_id));

CREATE POLICY "成員可解除所屬帳本的裝置綁定" ON public.member_devices
    FOR DELETE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 4.6 撤銷 get_ledger_invite_preview 的 anon 授權（限 authenticated / service_role）
REVOKE ALL ON FUNCTION public.get_ledger_invite_preview(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ledger_invite_preview(TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. 無痛結構修復與效能索引
-- ------------------------------------------------------------------------------

-- 5.1 解除 transactions.creator_id 同時 NOT NULL 與 ON DELETE SET NULL 的矛盾
ALTER TABLE public.transactions ALTER COLUMN creator_id DROP NOT NULL;

-- 5.2 清理 auth_session_links 孤兒紀錄並補上 CASCADE 外鍵至 auth.users(id)
DELETE FROM public.auth_session_links asl
WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = asl.session_uid);

ALTER TABLE public.auth_session_links DROP CONSTRAINT IF EXISTS auth_session_links_session_uid_fkey;
ALTER TABLE public.auth_session_links ADD CONSTRAINT auth_session_links_session_uid_fkey
    FOREIGN KEY (session_uid) REFERENCES auth.users(id) ON DELETE CASCADE;

-- 5.3 補齊 4 個高頻查詢索引（大幅加速拆帳、分類統計、信用卡對帳與付款人篩選）
CREATE INDEX IF NOT EXISTS idx_transaction_splits_tx_id
    ON public.transaction_splits(transaction_id);

CREATE INDEX IF NOT EXISTS idx_transactions_ledger_category
    ON public.transactions(ledger_id, category_id)
    WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_ledger_account
    ON public.transactions(ledger_id, account_id)
    WHERE account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_ledger_paid_by
    ON public.transactions(ledger_id, paid_by)
    WHERE paid_by IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 6. 登記資料庫遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261130_phase4_deep_rls_storage_and_pin_throttle',
    '第四波精準無痛加固：收緊成員與帳本更新防越權、保護個人檔案與儲存桶寫刪列舉、新增安全碼防暴力破解節流、補齊示範帳本全表唯讀與高頻效能索引'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW();
