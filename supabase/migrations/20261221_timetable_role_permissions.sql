-- ============================================================================
-- Migration: 20261221_timetable_role_permissions
-- 目的：為家庭學校與課後課表系統 (ledger_timetables) 補齊伺服器端角色／本人權限控管：
--       1. 新增 public.is_ledger_member_self(ledger_id, member_id)
--       2. 收緊 INSERT / UPDATE / DELETE RLS Policy（SELECT 維持全家共享）
--       3. 升級 secure_upsert_ledger_timetable：
--          - 新增：僅管理員或本人可為自己建立
--          - 更新：管理員可完整更新；本人可更新自己課表但不可轉移歸屬；
--                  其他家人僅允許異動 day_overrides（單日臨時異動與接送換手）
--       4. 升級 secure_delete_ledger_timetable：僅帳本管理員可永久刪除
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 新增判斷「是否為目標帳本成員本人」安全函式
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_ledger_member_self(
    target_ledger_id UUID,
    target_member_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
    v_user_email TEXT;
BEGIN
    IF target_ledger_id IS NULL OR target_member_id IS NULL OR auth.uid() IS NULL THEN
        RETURN FALSE;
    END IF;

    -- 1. 當前連線 UID 直接等於目標成員，且為該帳本成員
    IF auth.uid() = target_member_id THEN
        IF EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = target_ledger_id AND user_id = target_member_id
        ) THEN
            RETURN TRUE;
        END IF;
    END IF;

    -- 2. 依序從 auth_session_links -> profiles (locked) -> auth.jwt() 解析已認證信箱
    SELECT lower(trim(auth_email)) INTO v_user_email
    FROM public.auth_session_links
    WHERE session_uid = auth.uid()
    LIMIT 1;

    IF v_user_email IS NULL OR v_user_email = '' THEN
        SELECT lower(trim(auth_email)) INTO v_user_email
        FROM public.profiles
        WHERE id = auth.uid() AND auth_email IS NOT NULL AND is_locked = true
        LIMIT 1;
    END IF;

    IF v_user_email IS NULL OR v_user_email = '' THEN
        v_user_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    END IF;

    -- 3. 若具合法非虛擬信箱，比對同帳本目標成員之 auth_email
    IF v_user_email IS NOT NULL
       AND v_user_email <> ''
       AND position('@' in v_user_email) > 0
       AND right(v_user_email, 13) <> '@family.local'
       AND v_user_email NOT LIKE '%anonymous%'
    THEN
        IF EXISTS (
            SELECT 1
            FROM public.ledger_members lm
            JOIN public.profiles p ON lm.user_id = p.id
            WHERE lm.ledger_id = target_ledger_id
              AND lm.user_id = target_member_id
              AND p.auth_email IS NOT NULL
              AND lower(trim(p.auth_email)) = v_user_email
        ) THEN
            RETURN TRUE;
        END IF;
    END IF;

    RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.is_ledger_member_self(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_ledger_member_self(UUID, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. 更新 ledger_timetables 行級安全政策 (RLS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.ledger_timetables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "成員可讀取所屬帳本的課表" ON public.ledger_timetables;
CREATE POLICY "成員可讀取所屬帳本的課表"
    ON public.ledger_timetables
    FOR SELECT
    USING (public.is_ledger_member(ledger_id));

DROP POLICY IF EXISTS "成員可新增所屬帳本的課表" ON public.ledger_timetables;
CREATE POLICY "成員可新增所屬帳本的課表"
    ON public.ledger_timetables
    FOR INSERT
    WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
        AND (
            public.is_ledger_admin(ledger_id)
            OR public.is_ledger_member_self(ledger_id, member_id)
        )
    );

DROP POLICY IF EXISTS "成員可更新所屬帳本的課表" ON public.ledger_timetables;
CREATE POLICY "成員可更新所屬帳本的課表"
    ON public.ledger_timetables
    FOR UPDATE
    USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
        AND (
            public.is_ledger_admin(ledger_id)
            OR public.is_ledger_member_self(ledger_id, member_id)
        )
    )
    WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
        AND (
            public.is_ledger_admin(ledger_id)
            OR public.is_ledger_member_self(ledger_id, member_id)
        )
    );

DROP POLICY IF EXISTS "成員可刪除所屬帳本的課表" ON public.ledger_timetables;
CREATE POLICY "成員可刪除所屬帳本的課表"
    ON public.ledger_timetables
    FOR DELETE
    USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_admin(ledger_id)
    );

-- ----------------------------------------------------------------------------
-- 3. 升級 Zero-Token SECURITY DEFINER RPC
-- ----------------------------------------------------------------------------

-- 3.1 新增或更新課表（含管理員／本人／其他家人臨時異動分級控管）
CREATE OR REPLACE FUNCTION public.secure_upsert_ledger_timetable(
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_id UUID;
    v_ledger_id UUID;
    v_member_id UUID;
    v_title TEXT;
    v_mode TEXT;
    v_is_archived BOOLEAN;
    v_sort_order INT;
    v_payload JSONB;
    v_created_at TIMESTAMPTZ;
    v_updated_at TIMESTAMPTZ;
    v_existing public.ledger_timetables%ROWTYPE;
    v_is_admin BOOLEAN := false;
    v_is_self BOOLEAN := false;
    v_is_existing_owner BOOLEAN := false;
    v_is_override_only BOOLEAN := false;
BEGIN
    IF p_payload IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_payload', 'message', '缺少課表資料');
    END IF;

    BEGIN
        v_id := (p_payload->>'id')::UUID;
        v_ledger_id := (p_payload->>'ledger_id')::UUID;
        v_member_id := (p_payload->>'member_id')::UUID;
    EXCEPTION WHEN OTHERS THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_uuid', 'message', '課表識別碼格式無效');
    END;

    IF v_id IS NULL OR v_ledger_id IS NULL OR v_member_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'missing_required_ids', 'message', '缺少必要識別碼');
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本受保護，課表異動僅保留於本機體驗沙盒',
            'id', v_id
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限修改課表',
            'id', v_id
        );
    END IF;

    v_title := COALESCE(NULLIF(trim(p_payload->>'title'), ''), '我的課表');
    v_mode := CASE WHEN (p_payload->>'mode') = 'schedule' THEN 'schedule' ELSE 'school' END;
    v_is_archived := COALESCE((p_payload->>'is_archived')::BOOLEAN, false);
    v_sort_order := COALESCE((p_payload->>'sort_order')::INT, 0);
    v_payload := COALESCE(p_payload->'payload', '{}'::jsonb);
    v_created_at := COALESCE(NULLIF(p_payload->>'created_at', '')::TIMESTAMPTZ, NOW());
    v_updated_at := COALESCE(NULLIF(p_payload->>'updated_at', '')::TIMESTAMPTZ, NOW());

    v_is_admin := (coalesce(auth.role(), '') = 'service_role')
                  OR public.is_ledger_admin(v_ledger_id);

    SELECT * INTO v_existing
    FROM public.ledger_timetables
    WHERE id = v_id;

    -- 若此 ID 屬於其他帳本，一律拒絕避免跨帳本覆寫
    IF FOUND AND v_existing.ledger_id <> v_ledger_id THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '無法跨帳本覆寫既有課表資料',
            'id', v_id
        );
    END IF;

    IF NOT FOUND THEN
        -- INSERT 分支：僅管理員或本人可建立課表
        v_is_self := public.is_ledger_member_self(v_ledger_id, v_member_id);
        IF NOT v_is_admin AND NOT v_is_self THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'unauthorized',
                'message', '一般成員僅能為自己建立課表，如需替其他家人建表請由管理員操作',
                'id', v_id
            );
        END IF;

        INSERT INTO public.ledger_timetables (
            id, ledger_id, member_id, title, mode, is_archived, sort_order, payload, created_at, updated_at
        )
        VALUES (
            v_id, v_ledger_id, v_member_id, v_title, v_mode, v_is_archived, v_sort_order, v_payload, v_created_at, v_updated_at
        );
    ELSE
        -- UPDATE 分支：分級驗證
        IF v_is_admin THEN
            UPDATE public.ledger_timetables SET
                member_id = v_member_id,
                title = v_title,
                mode = v_mode,
                is_archived = v_is_archived,
                sort_order = v_sort_order,
                payload = v_payload,
                updated_at = v_updated_at
            WHERE id = v_id AND ledger_id = v_ledger_id;
        ELSE
            v_is_existing_owner := public.is_ledger_member_self(v_ledger_id, v_existing.member_id);
            IF v_is_existing_owner THEN
                IF v_member_id <> v_existing.member_id THEN
                    RETURN jsonb_build_object(
                        'success', false,
                        'error', 'unauthorized',
                        'message', '一般成員不可將課表歸屬轉移給其他家人，如需變更請由管理員操作',
                        'id', v_id
                    );
                END IF;

                UPDATE public.ledger_timetables SET
                    title = v_title,
                    mode = v_mode,
                    is_archived = v_is_archived,
                    sort_order = v_sort_order,
                    payload = v_payload,
                    updated_at = v_updated_at
                WHERE id = v_id AND ledger_id = v_ledger_id;
            ELSE
                -- 其他帳本成員：僅允許更新 day_overrides（單日臨時異動與接送換手）
                v_is_override_only := (
                    v_member_id = v_existing.member_id
                    AND v_title = v_existing.title
                    AND v_mode = v_existing.mode
                    AND v_is_archived = v_existing.is_archived
                    AND v_sort_order = v_existing.sort_order
                    AND (v_payload - 'day_overrides') = (v_existing.payload - 'day_overrides')
                );

                IF NOT v_is_override_only THEN
                    RETURN jsonb_build_object(
                        'success', false,
                        'error', 'unauthorized',
                        'message', '僅管理員或課表本人可修改課表內容，其他家人僅可登記單日臨時異動與接送換手',
                        'id', v_id
                    );
                END IF;

                UPDATE public.ledger_timetables SET
                    payload = jsonb_set(
                        v_existing.payload,
                        '{day_overrides}',
                        COALESCE(v_payload->'day_overrides', '[]'::jsonb),
                        true
                    ),
                    updated_at = v_updated_at
                WHERE id = v_id AND ledger_id = v_ledger_id;
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object('success', true, 'id', v_id, 'ledger_id', v_ledger_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM, 'id', v_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_upsert_ledger_timetable(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_upsert_ledger_timetable(JSONB) TO authenticated, service_role;

-- 3.2 安全刪除課表（僅限帳本管理員）
CREATE OR REPLACE FUNCTION public.secure_delete_ledger_timetable(
    p_timetable_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_ledger_id UUID;
    v_deleted_count INT := 0;
BEGIN
    IF p_timetable_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_id');
    END IF;

    SELECT ledger_id INTO v_ledger_id
    FROM public.ledger_timetables
    WHERE id = p_timetable_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_timetable_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本母本受保護，不可刪除',
            'id', p_timetable_id
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_admin(v_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '僅帳本管理員有權限永久刪除課表',
            'id', p_timetable_id
        );
    END IF;

    DELETE FROM public.ledger_timetables
    WHERE id = p_timetable_id AND ledger_id = v_ledger_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object('success', true, 'rows_affected', v_deleted_count, 'id', p_timetable_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM, 'id', p_timetable_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_delete_ledger_timetable(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_ledger_timetable(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. 登記版本遷移履歷 (public.schema_migrations)
-- ----------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261221_timetable_role_permissions',
    '新增家庭課表角色與本人權限控管（管理員/本人/其他家人臨時異動分級、僅管理員可刪除）'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW(), description = EXCLUDED.description;
