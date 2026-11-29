-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：收支分類防重複保護與安全合併去重 RPC
-- 目的：
--   1. 強化 secure_add_category，若同帳本已存在相同收支類型與名稱之分類，直接更新並回傳既有 ID
--   2. 提供 secure_deduplicate_ledger_categories，於刪除重複分類前先無損轉移交易與週期規則關聯
-- 日期：2026-11-29
-- ==============================================================================

-- 確保 categories 表具備 updated_at 欄位（向下相容）
ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

-- 1. 強化安全新增記帳分類：同帳本 (type, trim(name)) 防重
CREATE OR REPLACE FUNCTION public.secure_add_category(
    p_category JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_id UUID;
    v_ledger_id UUID;
    v_name TEXT;
    v_icon TEXT;
    v_color TEXT;
    v_sort_order INT;
    v_type TEXT;
    v_existing_id UUID;
BEGIN
    v_id := COALESCE(NULLIF(p_category->>'id', '')::UUID, uuid_generate_v4());
    v_ledger_id := NULLIF(p_category->>'ledger_id', '')::UUID;
    v_name := COALESCE(NULLIF(TRIM(p_category->>'name'), ''), '新分類');
    v_icon := COALESCE(NULLIF(p_category->>'icon', ''), '🏷️');
    v_color := COALESCE(NULLIF(p_category->>'color', ''), '#6B7280');
    v_sort_order := COALESCE(NULLIF(p_category->>'sort_order', '')::INT, 0);
    v_type := CASE WHEN (p_category->>'type') = 'income' THEN 'income' ELSE 'expense' END;

    IF v_ledger_id IS NOT NULL THEN
        SELECT id INTO v_existing_id
        FROM public.categories
        WHERE ledger_id = v_ledger_id
          AND type = v_type
          AND TRIM(name) = v_name
        ORDER BY created_at ASC, id ASC
        LIMIT 1;

        IF v_existing_id IS NOT NULL THEN
            UPDATE public.categories
            SET icon = v_icon,
                color = v_color,
                sort_order = v_sort_order,
                updated_at = NOW()
            WHERE id = v_existing_id;

            RETURN jsonb_build_object(
                'success', true,
                'id', v_existing_id,
                'deduplicated', true
            );
        END IF;
    END IF;

    INSERT INTO public.categories (
        id,
        ledger_id,
        name,
        icon,
        color,
        sort_order,
        type,
        created_at,
        updated_at
    ) VALUES (
        v_id,
        v_ledger_id,
        v_name,
        v_icon,
        v_color,
        v_sort_order,
        v_type,
        COALESCE(NULLIF(p_category->>'created_at', '')::TIMESTAMPTZ, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        icon = EXCLUDED.icon,
        color = EXCLUDED.color,
        sort_order = EXCLUDED.sort_order,
        type = EXCLUDED.type,
        updated_at = NOW();

    RETURN jsonb_build_object('success', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.secure_add_category(JSONB) TO anon, authenticated;

-- 2. 安全合併清理指定帳本的重複分類（保留交易引用最多或最早建立者，無損轉移關聯後才刪除）
CREATE OR REPLACE FUNCTION public.secure_deduplicate_ledger_categories(
    p_ledger_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_group RECORD;
    v_keep_id UUID;
    v_dup_ids UUID[];
    v_moved_tx INT := 0;
    v_moved_rules INT := 0;
    v_deleted_cats INT := 0;
    v_step_rows INT := 0;
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required');
    END IF;

    FOR v_group IN
        SELECT type, TRIM(name) AS norm_name
        FROM public.categories
        WHERE ledger_id = p_ledger_id
        GROUP BY type, TRIM(name)
        HAVING COUNT(*) > 1
    LOOP
        SELECT c.id INTO v_keep_id
        FROM public.categories c
        LEFT JOIN (
            SELECT category_id, COUNT(*)::INT AS cnt
            FROM public.transactions
            WHERE ledger_id = p_ledger_id AND category_id IS NOT NULL
            GROUP BY category_id
        ) tx_cnt ON tx_cnt.category_id = c.id
        LEFT JOIN (
            SELECT category_id, COUNT(*)::INT AS cnt
            FROM public.recurring_rules
            WHERE ledger_id = p_ledger_id AND category_id IS NOT NULL
            GROUP BY category_id
        ) rr_cnt ON rr_cnt.category_id = c.id
        WHERE c.ledger_id = p_ledger_id
          AND c.type = v_group.type
          AND TRIM(c.name) = v_group.norm_name
        ORDER BY (COALESCE(tx_cnt.cnt, 0) + COALESCE(rr_cnt.cnt, 0)) DESC,
                 c.created_at ASC,
                 c.id ASC
        LIMIT 1;

        SELECT ARRAY_AGG(id) INTO v_dup_ids
        FROM public.categories
        WHERE ledger_id = p_ledger_id
          AND type = v_group.type
          AND TRIM(name) = v_group.norm_name
          AND id <> v_keep_id;

        IF v_keep_id IS NOT NULL AND v_dup_ids IS NOT NULL AND array_length(v_dup_ids, 1) > 0 THEN
            UPDATE public.transactions
            SET category_id = v_keep_id
            WHERE ledger_id = p_ledger_id
              AND category_id = ANY(v_dup_ids);
            GET DIAGNOSTICS v_step_rows = ROW_COUNT;
            v_moved_tx := v_moved_tx + v_step_rows;

            UPDATE public.recurring_rules
            SET category_id = v_keep_id
            WHERE ledger_id = p_ledger_id
              AND category_id = ANY(v_dup_ids);
            GET DIAGNOSTICS v_step_rows = ROW_COUNT;
            v_moved_rules := v_moved_rules + v_step_rows;

            DELETE FROM public.categories
            WHERE ledger_id = p_ledger_id
              AND id = ANY(v_dup_ids);
            GET DIAGNOSTICS v_step_rows = ROW_COUNT;
            v_deleted_cats := v_deleted_cats + v_step_rows;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'ledger_id', p_ledger_id,
        'moved_transactions', v_moved_tx,
        'moved_recurring_rules', v_moved_rules,
        'deleted_categories', v_deleted_cats
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.secure_deduplicate_ledger_categories(UUID) TO anon, authenticated;

-- 登記資料庫遷移版本履歷
INSERT INTO public.schema_migrations (version, description)
VALUES ('20261129_deduplicate_categories_and_guard', '強化記帳分類防重複保護並新增安全無損合併清理重複分類預存程序')
ON CONFLICT (version) DO UPDATE SET applied_at = NOW();
