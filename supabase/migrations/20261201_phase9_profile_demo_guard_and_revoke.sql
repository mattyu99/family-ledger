-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第九波迷你收官 — 示範成員檔案防改名保護與 add_family_member 匿名權限收斂 (Phase 9)
-- 目的：
--   1. 為 profiles 的 UPDATE 政策補上排除官方示範帳本 (SWEETHOME)，防止已登入訪客
--      透過「同帳本協作改名」側門修改官方示範帳本成員名稱與頭像（維持 SELECT 公開讀取）
--   2. 撤銷 add_family_member 之 PUBLIC 與 anon 執行權，僅保留 authenticated 與 service_role
-- 日期：2026-12-01
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 收緊 profiles UPDATE 政策：排除 SWEETHOME 官方示範帳本
-- ------------------------------------------------------------------------------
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
                  AND lm.ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
                  AND public.is_ledger_member(lm.ledger_id)
            )
        )
    );

-- ------------------------------------------------------------------------------
-- 2. 撤銷 add_family_member 之匿名執行權限
-- ------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.add_family_member(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_family_member(UUID, TEXT, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. 登記遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261201_phase9_profile_demo_guard_and_revoke',
    '第九波收官：profiles 更新政策排除官方示範帳本防止示範成員遭改名，並撤銷 add_family_member 匿名執行權'
)
ON CONFLICT (version) DO UPDATE SET description = EXCLUDED.description, applied_at = NOW();
