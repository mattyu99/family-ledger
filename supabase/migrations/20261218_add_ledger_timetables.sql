-- ============================================================================
-- Migration: 20261218_add_ledger_timetables
-- 目的：建立家庭學校與課後課表系統 (ledger_timetables) 資料表、RLS、
--       Zero-Token 安全預存程序 (SECURITY DEFINER RPC) 與 Realtime 訂閱支援。
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ledger_timetables (
    id UUID PRIMARY KEY,
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    member_id UUID NOT NULL,
    title TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'school',
    is_archived BOOLEAN NOT NULL DEFAULT false,
    sort_order INT NOT NULL DEFAULT 0,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_timetables_ledger_archived_sort
    ON public.ledger_timetables (ledger_id, is_archived, sort_order);

-- ----------------------------------------------------------------------------
-- 1. 行級安全政策 (RLS)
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
    );

DROP POLICY IF EXISTS "成員可更新所屬帳本的課表" ON public.ledger_timetables;
CREATE POLICY "成員可更新所屬帳本的課表"
    ON public.ledger_timetables
    FOR UPDATE
    USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "成員可刪除所屬帳本的課表" ON public.ledger_timetables;
CREATE POLICY "成員可刪除所屬帳本的課表"
    ON public.ledger_timetables
    FOR DELETE
    USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- ----------------------------------------------------------------------------
-- 2. Zero-Token SECURITY DEFINER RPC
-- ----------------------------------------------------------------------------

-- 2.1 取得所屬帳本課表清單
CREATE OR REPLACE FUNCTION public.secure_get_ledger_timetables(
    p_ledger_id UUID
)
RETURNS SETOF public.ledger_timetables AS $$
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN;
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT *
    FROM public.ledger_timetables
    WHERE ledger_id = p_ledger_id
    ORDER BY is_archived ASC, sort_order ASC, created_at ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_get_ledger_timetables(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_get_ledger_timetables(UUID) TO authenticated, service_role;

-- 2.2 新增或更新課表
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

    INSERT INTO public.ledger_timetables (
        id, ledger_id, member_id, title, mode, is_archived, sort_order, payload, created_at, updated_at
    )
    VALUES (
        v_id, v_ledger_id, v_member_id, v_title, v_mode, v_is_archived, v_sort_order, v_payload, v_created_at, v_updated_at
    )
    ON CONFLICT (id) DO UPDATE SET
        member_id = EXCLUDED.member_id,
        title = EXCLUDED.title,
        mode = EXCLUDED.mode,
        is_archived = EXCLUDED.is_archived,
        sort_order = EXCLUDED.sort_order,
        payload = EXCLUDED.payload,
        updated_at = EXCLUDED.updated_at
    WHERE public.ledger_timetables.ledger_id = EXCLUDED.ledger_id;

    RETURN jsonb_build_object('success', true, 'id', v_id, 'ledger_id', v_ledger_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM, 'id', v_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_upsert_ledger_timetable(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_upsert_ledger_timetable(JSONB) TO authenticated, service_role;

-- 2.3 安全刪除課表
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
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限刪除此課表',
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
-- 3. 將 ledger_timetables 安全加入 Realtime Publication
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.ledger_timetables;
        EXCEPTION
            WHEN duplicate_object THEN NULL;
            WHEN OTHERS THEN NULL;
        END;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. 登記版本遷移履歷 (public.schema_migrations)
-- ----------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261218_add_ledger_timetables',
    '新增家庭學校與課後課表系統資料表 (ledger_timetables)、RLS、Zero-Token 安全預存程序與 Realtime 訂閱支援'
)
ON CONFLICT (version) DO UPDATE SET applied_at = NOW(), description = EXCLUDED.description;
