-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：第七波安全收尾 — 邀請碼節流防重置強化與節流表過期清理 (Phase 7)
-- 目的：
--   G. 封堵邀請碼「穿插有效邀請碼重置失敗計數」之繞過：record_invite_lookup_result(true)
--      不再清空失敗次數，失敗累計一律依既有 15 分鐘滑動視窗自然過期
--   H. 為兩張節流表 (ledger_pin_attempts、invite_lookup_attempts) 補上 updated_at 索引，
--      並於寫入失敗紀錄時以 10% 機率抽樣自動清理超過 1 天且已解鎖的過期舊列
-- 日期：2026-12-01
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 為節流表補齊 updated_at 索引，確保定期清理不造成掃表延遲
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_ledger_pin_attempts_updated_at
    ON public.ledger_pin_attempts (updated_at);

CREATE INDEX IF NOT EXISTS idx_invite_lookup_attempts_updated_at
    ON public.invite_lookup_attempts (updated_at);

-- ------------------------------------------------------------------------------
-- 2. 更新邀請碼節流計數函式（項目 G：成功不再重置計數；項目 H：10% 抽樣清理舊列）
-- ------------------------------------------------------------------------------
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

    -- 項目 G：查對成功僅正常放行，不清空先前失敗累計，杜絕「猜 9 錯 1 對」重置計數
    IF p_success THEN
        RETURN jsonb_build_object('locked', false);
    END IF;

    v_actor_key := COALESCE(auth.uid()::text, 'anon');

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

    -- 項目 H：10% 抽樣清理超過 1 天且已過鎖定期間的歷史舊列，抑制節流表膨脹
    IF random() < 0.1 THEN
        DELETE FROM public.invite_lookup_attempts
        WHERE updated_at < NOW() - INTERVAL '1 day'
          AND (locked_until IS NULL OR locked_until < NOW());
    END IF;

    RETURN jsonb_build_object(
        'locked', (v_next_count >= 10),
        'remaining', GREATEST(0, 10 - v_next_count)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.record_invite_lookup_result(BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_invite_lookup_result(BOOLEAN) TO service_role;

-- ------------------------------------------------------------------------------
-- 3. 更新管理員 PIN 防爆破函式（項目 H：失敗寫入時 10% 抽樣清理 1 天前舊列）
-- ------------------------------------------------------------------------------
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

-- ------------------------------------------------------------------------------
-- 4. 登記遷移版本履歷
-- ------------------------------------------------------------------------------
INSERT INTO public.schema_migrations (version, description)
VALUES (
    '20261201_phase7_throttle_polish',
    '第七波安全收尾：封堵邀請碼成功查詢重置節流計數繞過，並為安全碼與邀請碼節流表補上索引與過期紀錄抽樣自動清理'
)
ON CONFLICT (version) DO UPDATE SET description = EXCLUDED.description, applied_at = NOW();
