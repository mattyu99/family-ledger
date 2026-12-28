-- ==============================================================================
-- 家庭共同記帳 APP (Family Ledger) - Supabase 資料庫建置腳本 (PostgreSQL + RLS)
-- ==============================================================================

-- 啟用 UUID 與密碼學雜湊擴充功能
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 0. 資料庫版本履歷管理表 (追蹤與查詢所有已執行的資料庫遷移腳本)
CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    description TEXT
);

-- 啟用 RLS：僅允許 service_role (後端與管理工具) 存取遷移履歷，不對外公開資料庫架構歷程
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow read access on schema_migrations" ON public.schema_migrations;

-- 1. 使用者個人資料表 (支援登入使用者與家庭無帳號成員)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email TEXT,
    display_name TEXT NOT NULL,
    avatar_url TEXT,
    auth_email TEXT,
    auth_provider TEXT CHECK (auth_provider IS NULL OR auth_provider IN ('google', 'apple', 'email')),
    is_locked BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profiles_auth_email ON public.profiles(auth_email);

-- 移除 profiles 對 auth.users 的強制外鍵約束，允許家庭公帳建立無獨立登入帳號的家庭成員 (如長輩、小孩)
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;

-- 1.1 獨立連線通行證表 (支援 Google 身分安全對齊與換機不產生重複分身)
CREATE TABLE IF NOT EXISTS public.auth_session_links (
    session_uid UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    auth_email TEXT NOT NULL,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DELETE FROM public.auth_session_links asl
WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = asl.session_uid);

ALTER TABLE public.auth_session_links DROP CONSTRAINT IF EXISTS auth_session_links_session_uid_fkey;
ALTER TABLE public.auth_session_links ADD CONSTRAINT auth_session_links_session_uid_fkey
    FOREIGN KEY (session_uid) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_auth_session_links_email
    ON public.auth_session_links (lower(auth_email));

ALTER TABLE public.auth_session_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own session links" ON public.auth_session_links;
CREATE POLICY "Users can view own session links"
    ON public.auth_session_links
    FOR SELECT
    USING (session_uid = auth.uid());

-- 2. 帳本表 (支援個人私帳與家庭公帳)
CREATE TABLE IF NOT EXISTS public.ledgers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    description TEXT,
    currency TEXT DEFAULT 'TWD' NOT NULL,
    is_read_only BOOLEAN DEFAULT FALSE,
    allow_new_members BOOLEAN DEFAULT TRUE,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2.1 管理員安全碼私有雜湊表（0 公開 RLS Policy，僅限內部 SECURITY DEFINER 與 service_role 存取）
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

-- 新建帳本自動初始化預設安全碼雜湊至 ledger_secrets
CREATE OR REPLACE FUNCTION public.sync_new_ledger_pin_secret()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.ledger_secrets (
        ledger_id, admin_pin_hash, pin_length, is_default_pin, updated_at
    )
    VALUES (
        NEW.id,
        crypt('8888', gen_salt('bf')),
        4,
        TRUE,
        NOW()
    )
    ON CONFLICT (ledger_id) DO NOTHING;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.sync_new_ledger_pin_secret() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_new_ledger_pin_secret ON public.ledgers;
CREATE TRIGGER trg_sync_new_ledger_pin_secret
    AFTER INSERT ON public.ledgers
    FOR EACH ROW EXECUTE FUNCTION public.sync_new_ledger_pin_secret();

-- 2.1 管理員安全碼防暴力破解節流計數表（僅供內部 SECURITY DEFINER RPC 讀寫）
CREATE TABLE IF NOT EXISTS public.ledger_pin_attempts (
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    actor_key TEXT NOT NULL,
    failed_count INT NOT NULL DEFAULT 0,
    first_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (ledger_id, actor_key)
);

ALTER TABLE public.ledger_pin_attempts ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_ledger_pin_attempts_updated_at
    ON public.ledger_pin_attempts (updated_at);

-- 2.2 邀請碼猜測單帳號防暴力破解節流計數表（僅供內部 SECURITY DEFINER RPC 讀寫）
CREATE TABLE IF NOT EXISTS public.invite_lookup_attempts (
    actor_key TEXT PRIMARY KEY,
    failed_count INT NOT NULL DEFAULT 0,
    first_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.invite_lookup_attempts ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_invite_lookup_attempts_updated_at
    ON public.invite_lookup_attempts (updated_at);

-- 3. 帳本成員關聯表 (角色與權限)
CREATE TABLE IF NOT EXISTS public.ledger_members (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    role TEXT CHECK (role IN ('owner', 'admin', 'member', 'viewer')) DEFAULT 'member' NOT NULL,
    joined_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    custom_name TEXT, -- 成員在此帳本的專屬稱謂 (為 NULL 則採用 profiles.display_name)
    custom_avatar TEXT, -- 成員在此帳本的專屬頭像 (為 NULL 則採用 profiles.avatar_url)
    UNIQUE (ledger_id, user_id)
);

-- 4. 記帳分類表
CREATE TABLE IF NOT EXISTS public.categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID REFERENCES public.ledgers(id) ON DELETE CASCADE, -- 若為 NULL 則為系統預設通用分類
    name TEXT NOT NULL,
    icon TEXT DEFAULT 'receipt' NOT NULL,
    color TEXT DEFAULT '#4F46E5' NOT NULL,
    type TEXT CHECK (type IN ('expense', 'income')) DEFAULT 'expense' NOT NULL,
    sort_order INT DEFAULT 0 NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 5. 交易明細表記帳主表
CREATE TABLE IF NOT EXISTS public.transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    creator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    amount NUMERIC(12, 2) NOT NULL,
    type TEXT CHECK (type IN ('expense', 'income', 'transfer', 'memo')) DEFAULT 'expense' NOT NULL,
    paid_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL, -- 實際付款人
    merchant TEXT, -- 店家 / 付款對象 (選填)
    payment_method TEXT DEFAULT 'cash', -- 付款方式
    account_id UUID, -- 卡片/帳戶 ID
    is_reconciled BOOLEAN DEFAULT FALSE, -- 是否已對帳
    transacted_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    note TEXT,
    image_url TEXT, -- 收據或發票照片網址
    is_settled BOOLEAN DEFAULT FALSE NOT NULL, -- 款項是否已結清 / 待辦是否已辦妥
    completed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL, -- 辦妥人
    completed_at TIMESTAMPTZ, -- 辦妥時間
    reminder_date TEXT, -- 提醒日期 (YYYY-MM-DD)
    completion_note TEXT, -- 辦妥說明
    linked_transaction_id UUID, -- 連動之支出或記事 ID
    reminder_target TEXT DEFAULT 'family', -- 提醒對象範圍
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 確保 Supabase Realtime DELETE 事件包含完整欄位（含 ledger_id 與 id），防止 RLS 阻斷 DELETE 推播
ALTER TABLE public.transactions REPLICA IDENTITY FULL;

-- 建立交易明細高效能複合索引 (大幅加速海量歷史帳本載入、排序、分類統計與對帳，消弭全表掃描)
CREATE INDEX IF NOT EXISTS idx_transactions_ledger_transacted 
    ON public.transactions(ledger_id, transacted_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_ledger_updated 
    ON public.transactions(ledger_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_ledger_category
    ON public.transactions(ledger_id, category_id)
    WHERE category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transactions_ledger_account
    ON public.transactions(ledger_id, account_id)
    WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transactions_ledger_paid_by
    ON public.transactions(ledger_id, paid_by)
    WHERE paid_by IS NOT NULL;

-- 自動維護 transactions.updated_at 時間戳觸發器
CREATE OR REPLACE FUNCTION public.handle_update_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = timezone('utc'::text, now());
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, extensions, pg_temp;

DROP TRIGGER IF EXISTS tr_transactions_updated_at ON public.transactions;
CREATE TRIGGER tr_transactions_updated_at
    BEFORE UPDATE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.handle_update_timestamp();

-- 6. 付款卡片與資產帳戶表 (信用卡、悠遊卡、儲值錢包)
CREATE TABLE IF NOT EXISTS public.payment_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    name TEXT NOT NULL, -- 如：富邦 Costco 卡, 國泰 CUBE 卡, 爸爸悠遊卡
    type TEXT CHECK (type IN ('credit_card', 'stored_value', 'cash', 'bank', 'carrier', 'other')) NOT NULL,
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL, -- 持卡人 / 歸屬成員
    last_four_digits TEXT, -- 末四碼 (如 8829)
    card_number TEXT, -- 完整卡號 (悠遊卡/一卡通 10~16 碼，供官網查帳與一鍵複製)
    issuer_bank TEXT, -- 發卡銀行/機構識別（用於同銀行多卡歸戶對帳）
    billing_cycle_date INT CHECK (billing_cycle_date BETWEEN 1 AND 31), -- 結帳日 (每月 1~31 號)
    payment_due_day INT CHECK (payment_due_day BETWEEN 1 AND 31), -- 繳款截止日 (每月 1~31 號)
    balance NUMERIC(12, 2) DEFAULT 0 NOT NULL, -- 儲值卡/帳戶餘額 (悠遊卡使用)
    color TEXT DEFAULT '#3B82F6',
    icon TEXT DEFAULT '💳',
    sort_order INT DEFAULT 0 NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 7. 分帳/拆帳明細表 (共同分攤)
CREATE TABLE IF NOT EXISTS public.transaction_splits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE, -- 應分攤的成員
    split_amount NUMERIC(12, 2) NOT NULL, -- 應負擔的金額
    is_settled BOOLEAN DEFAULT FALSE NOT NULL,
    settled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_transaction_splits_tx_id
    ON public.transaction_splits(transaction_id);

-- 8. 帳本邀請碼表 (家人快速加入)
CREATE TABLE IF NOT EXISTS public.ledger_invites (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    invite_code TEXT UNIQUE NOT NULL,
    created_by UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ,
    max_uses INT DEFAULT NULL,
    used_count INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 補齊高頻查詢外鍵索引（加速個人帳本清單、成員反查、分類／帳戶／邀請碼讀取）
CREATE INDEX IF NOT EXISTS idx_ledgers_created_by
    ON public.ledgers (created_by);
CREATE INDEX IF NOT EXISTS idx_ledger_members_user_id
    ON public.ledger_members (user_id);
CREATE INDEX IF NOT EXISTS idx_categories_ledger_id
    ON public.categories (ledger_id);
CREATE INDEX IF NOT EXISTS idx_payment_accounts_ledger_id
    ON public.payment_accounts (ledger_id);
CREATE INDEX IF NOT EXISTS idx_ledger_invites_ledger_id
    ON public.ledger_invites (ledger_id);

-- ==============================================================================
-- 安全機制：Row Level Security (RLS 行級權限控制)
-- 只有帳本成員能讀取、新增、修改該帳本的任何資料，防止跨家庭外洩
-- ==============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledgers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_invites ENABLE ROW LEVEL SECURITY;

-- 檢查當前登入者是否屬於特定帳本成員的輔助函式（包含建立者、已加入成員、已綁定同 Google 帳號之受保護成員，以及 auth_session_links 授權）
CREATE OR REPLACE FUNCTION public.is_ledger_member(target_ledger_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    v_user_email TEXT;
BEGIN
    IF target_ledger_id IS NULL THEN
        RETURN FALSE;
    END IF;

    -- 官方示範帳本 (SWEETHOME) 僅於已建置示範母本時放行
    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
       AND EXISTS (SELECT 1 FROM public.ledgers WHERE id = 'ee100000-0000-4000-8000-000000000001'::uuid)
    THEN
        RETURN TRUE;
    END IF;

    -- 1. 當前連線直接為該帳本成員或建立者
    IF auth.uid() IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.ledger_members
            WHERE ledger_id = target_ledger_id AND user_id = auth.uid()
        ) OR EXISTS (
            SELECT 1 FROM public.ledgers
            WHERE id = target_ledger_id AND created_by = auth.uid()
        ) THEN
            RETURN TRUE;
        END IF;
    END IF;

    -- 2. 依序從 auth_session_links -> profiles (locked) -> auth.jwt() 解析已認證 Google 信箱
    IF auth.uid() IS NOT NULL THEN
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
    END IF;

    IF v_user_email IS NULL OR v_user_email = '' THEN
        v_user_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    END IF;

    -- 3. 若具合法非虛擬信箱，檢查目標帳本中是否有屬於該信箱的成員或建立者
    IF v_user_email IS NOT NULL
       AND v_user_email <> ''
       AND position('@' in v_user_email) > 0
       AND right(v_user_email, 13) <> '@family.local'
       AND v_user_email NOT LIKE '%anonymous%'
    THEN
        IF EXISTS (
            SELECT 1 FROM public.ledger_members lm
            JOIN public.profiles p ON lm.user_id = p.id
            WHERE lm.ledger_id = target_ledger_id
              AND p.auth_email IS NOT NULL
              AND lower(trim(p.auth_email)) = v_user_email
        ) OR EXISTS (
            SELECT 1 FROM public.ledgers l
            JOIN public.profiles p ON l.created_by = p.id
            WHERE l.id = target_ledger_id
              AND p.auth_email IS NOT NULL
              AND lower(trim(p.auth_email)) = v_user_email
        ) THEN
            RETURN TRUE;
        END IF;
    END IF;

    RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.is_ledger_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_ledger_member(UUID) TO anon, authenticated, service_role;

-- 檢查當前連線或已認證成員是否具備目標帳本之管理員/擁有者 (owner/admin) 權限
CREATE OR REPLACE FUNCTION public.is_ledger_admin(target_ledger_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    v_user_email TEXT;
BEGIN
    IF target_ledger_id IS NULL OR auth.uid() IS NULL THEN
        RETURN FALSE;
    END IF;

    -- 1. 直接比對建立者或 owner/admin 成員
    IF EXISTS (
        SELECT 1 FROM public.ledgers
        WHERE id = target_ledger_id AND created_by = auth.uid()
    ) OR EXISTS (
        SELECT 1 FROM public.ledger_members
        WHERE ledger_id = target_ledger_id AND user_id = auth.uid() AND role IN ('owner', 'admin')
    ) THEN
        RETURN TRUE;
    END IF;

    -- 2. 依序從 auth_session_links -> profiles (locked) -> auth.jwt() 解析已認證 Google 信箱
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

    -- 3. 檢查目標帳本中對應信箱是否具備建立者或管理員身份
    IF v_user_email IS NOT NULL
       AND v_user_email <> ''
       AND position('@' in v_user_email) > 0
       AND right(v_user_email, 13) <> '@family.local'
       AND v_user_email NOT LIKE '%anonymous%'
    THEN
        IF EXISTS (
            SELECT 1 FROM public.ledgers l
            JOIN public.profiles p ON l.created_by = p.id
            WHERE l.id = target_ledger_id
              AND p.auth_email IS NOT NULL
              AND lower(trim(p.auth_email)) = v_user_email
        ) OR EXISTS (
            SELECT 1 FROM public.ledger_members lm
            JOIN public.profiles p ON lm.user_id = p.id
            WHERE lm.ledger_id = target_ledger_id
              AND lm.role IN ('owner', 'admin')
              AND p.auth_email IS NOT NULL
              AND lower(trim(p.auth_email)) = v_user_email
        ) THEN
            RETURN TRUE;
        END IF;
    END IF;

    RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.is_ledger_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_ledger_admin(UUID) TO anon, authenticated, service_role;

-- 可信身分解析與系統總管白名單輔助函式 (Phase 2)
CREATE OR REPLACE FUNCTION public.get_verified_session_email()
RETURNS TEXT AS $$
DECLARE
    v_email TEXT;
BEGIN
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

-- Profiles 規則：僅本人、同帳本成員或系統總管可讀取，已建立連線之成員可新增，僅本人或同帳本成員可維護未加鎖成員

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
          AND lm.ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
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

    IF COALESCE(OLD.is_locked, FALSE) = TRUE THEN
        IF (NEW.auth_email IS DISTINCT FROM OLD.auth_email OR COALESCE(NEW.is_locked, FALSE) IS DISTINCT FROM TRUE) THEN
            IF v_verified_email IS NULL OR v_verified_email <> lower(trim(coalesce(OLD.auth_email, ''))) THEN
                RAISE EXCEPTION 'Unauthorized modification of locked profile security fields';
            END IF;
        END IF;
    END IF;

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

-- Ledgers 規則：只有成員與建立者能看自己參與的帳本
DROP POLICY IF EXISTS "Members can view their ledgers" ON public.ledgers;
CREATE POLICY "Members can view their ledgers" ON public.ledgers FOR SELECT 
  USING (public.is_ledger_member(id));

DROP POLICY IF EXISTS "Users can create ledgers" ON public.ledgers;
CREATE POLICY "Users can create ledgers" ON public.ledgers FOR INSERT WITH CHECK (auth.uid() = created_by);

DROP POLICY IF EXISTS "Owners can update ledgers" ON public.ledgers;
CREATE POLICY "Owners can update ledgers" ON public.ledgers FOR UPDATE 
  USING (
    id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_admin(id)
  );

-- Ledger Members 規則（新增/更新限建立者與管理員，刪除限本人退出或管理員，且全面保護示範帳本）
DROP POLICY IF EXISTS "Members can view ledger members" ON public.ledger_members;
CREATE POLICY "Members can view ledger members" ON public.ledger_members FOR SELECT 
  USING (public.is_ledger_member(ledger_id) OR user_id = auth.uid());

DROP POLICY IF EXISTS "Members can insert ledger members" ON public.ledger_members;
DROP POLICY IF EXISTS "Admins/Owners can manage members" ON public.ledger_members;
DROP POLICY IF EXISTS "Users can leave ledger" ON public.ledger_members;
DROP POLICY IF EXISTS "Creators and admins can insert ledger members" ON public.ledger_members;
DROP POLICY IF EXISTS "Admins can update ledger members" ON public.ledger_members;
DROP POLICY IF EXISTS "Admins or self can delete ledger members" ON public.ledger_members;

CREATE POLICY "Creators and admins can insert ledger members" ON public.ledger_members FOR INSERT 
  WITH CHECK (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND (
      EXISTS (
        SELECT 1 FROM public.ledgers l
        WHERE l.id = ledger_id AND l.created_by = auth.uid()
      )
      OR public.is_ledger_admin(ledger_id)
    )
  );

CREATE POLICY "Admins can update ledger members" ON public.ledger_members FOR UPDATE 
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_admin(ledger_id)
  );

CREATE POLICY "Admins or self can delete ledger members" ON public.ledger_members FOR DELETE 
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND (user_id = auth.uid() OR public.is_ledger_admin(ledger_id))
  );

-- Categories 規則（系統分類及成員可讀，寫刪改嚴格排除系統分類及示範帳本）
DROP POLICY IF EXISTS "Members can view categories" ON public.categories;
CREATE POLICY "Members can view categories" ON public.categories FOR SELECT 
  USING (ledger_id IS NULL OR public.is_ledger_member(ledger_id));

DROP POLICY IF EXISTS "Members can manage categories" ON public.categories;
CREATE POLICY "Members can manage categories" ON public.categories FOR ALL 
  USING (
    ledger_id IS NOT NULL
    AND ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_member(ledger_id)
  );

-- Transactions 規則：只有成員能看與增修帳目（示範帳本母本鎖定唯讀，僅允許交流板 #訪客留言）
DROP POLICY IF EXISTS "Members can view transactions" ON public.transactions;
CREATE POLICY "Members can view transactions" ON public.transactions FOR SELECT 
  USING (public.is_ledger_member(ledger_id));

DROP POLICY IF EXISTS "Members can insert transactions" ON public.transactions;
CREATE POLICY "Members can insert transactions" ON public.transactions FOR INSERT 
  WITH CHECK (
    (
      ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
      AND public.is_ledger_member(ledger_id)
    )
    OR
    (
      ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
      AND type = 'memo'
      AND note LIKE '%#訪客留言%'
    )
  );

DROP POLICY IF EXISTS "Members can update transactions" ON public.transactions;
CREATE POLICY "Members can update transactions" ON public.transactions FOR UPDATE 
  USING (
    (
      ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
      AND public.is_ledger_member(ledger_id)
    )
    OR
    (
      ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
      AND (id = 'ee400000-0000-4000-8000-000000000037'::uuid OR note LIKE '%#訪客留言%')
    )
  );

DROP POLICY IF EXISTS "Members can delete transactions" ON public.transactions;
CREATE POLICY "Members can delete transactions" ON public.transactions FOR DELETE 
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_member(ledger_id)
  );

-- Payment Accounts 規則：只有成員能看與增修卡片帳戶（示範帳本母本唯讀保護）
DROP POLICY IF EXISTS "Members can view payment accounts" ON public.payment_accounts;
CREATE POLICY "Members can view payment accounts" ON public.payment_accounts FOR SELECT 
  USING (public.is_ledger_member(ledger_id));

DROP POLICY IF EXISTS "Members can manage payment accounts" ON public.payment_accounts;
CREATE POLICY "Members can manage payment accounts" ON public.payment_accounts FOR ALL 
  USING (
    ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
    AND public.is_ledger_member(ledger_id)
  );

-- Splits 規則
DROP POLICY IF EXISTS "Members can view splits" ON public.transaction_splits;
CREATE POLICY "Members can view splits" ON public.transaction_splits FOR SELECT 
  USING (EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = transaction_splits.transaction_id AND public.is_ledger_member(t.ledger_id)));

DROP POLICY IF EXISTS "Members can manage splits" ON public.transaction_splits;
CREATE POLICY "Members can manage splits" ON public.transaction_splits FOR ALL 
  USING (
    EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = transaction_splits.transaction_id
        AND t.ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(t.ledger_id)
    )
  );

-- Invites 規則 (僅所屬帳本成員可檢視自家邀請碼，新訪客統一走 get_ledger_invite_preview / join_ledger_by_invite RPC)
DROP POLICY IF EXISTS "Anyone can verify invite code" ON public.ledger_invites;
DROP POLICY IF EXISTS "Members can view ledger invites" ON public.ledger_invites;
CREATE POLICY "Members can view ledger invites" ON public.ledger_invites FOR SELECT 
  USING (public.is_ledger_member(ledger_id));

DROP POLICY IF EXISTS "Admins can manage invites" ON public.ledger_invites;
CREATE POLICY "Admins can manage invites" ON public.ledger_invites FOR ALL 
  USING (public.is_ledger_admin(ledger_id));

-- Storage statements 儲存桶安全政策（維持 public = true 確保歷史影像與 PDF 不破圖，嚴格鎖定寫刪與列舉限本帳本成員）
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

-- 管理員安全 PIN 碼防暴力破解檢核函式（單帳號 5 次 + 單一帳本全域 20 次雙重節流，改查 ledger_secrets bcrypt 雜湊）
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

-- 邀請碼猜測單帳號防爆破節流輔助函式（僅供內部 SECURITY DEFINER RPC 呼叫）
CREATE OR REPLACE FUNCTION public.is_invite_lookup_locked()
RETURNS BOOLEAN AS $$
DECLARE
    v_actor_key TEXT;
    v_locked_until TIMESTAMPTZ;
BEGIN
    IF coalesce(auth.role(), '') = 'service_role' THEN
        RETURN FALSE;
    END IF;

    v_actor_key := COALESCE(auth.uid()::text, 'anon');

    SELECT locked_until INTO v_locked_until
    FROM public.invite_lookup_attempts
    WHERE actor_key = v_actor_key;

    IF FOUND AND v_locked_until IS NOT NULL AND v_locked_until > NOW() THEN
        RETURN TRUE;
    END IF;

    RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.is_invite_lookup_locked() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_invite_lookup_locked() TO service_role;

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

-- 家人透過邀請碼加入帳本的 RPC 函式 (SECURITY DEFINER 確保安全並自動完成關聯)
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

    -- 若目前呼叫者為該帳本建立者，角色自動恢復為 'owner'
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

    -- 先嘗試更新既有成員紀錄之角色
    UPDATE public.ledger_members
    SET role = assigned_role
    WHERE ledger_id = v_ledger_id AND user_id = auth.uid();

    -- 若尚未加入過，則新增成員紀錄（防幽靈假人：若帳本已有具名成員，嚴禁以預設「家庭成員」直接插入）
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

-- 取得帳本邀請預覽與成員名冊 (SECURITY DEFINER 供訪客在加入前預覽帳本資訊與認領成員)
DROP FUNCTION IF EXISTS public.get_ledger_invite_preview(TEXT);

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

    -- 3. 查詢該帳本既有成員清單 (依 display_name 去重，保留最早加入者)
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

-- 新增家庭成員的 RPC 函式 (SECURITY DEFINER 原子交易，自動寫入 profiles 與 ledger_members)
DROP FUNCTION IF EXISTS public.add_family_member(UUID, TEXT);
DROP FUNCTION IF EXISTS public.add_family_member(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.add_family_member(
    target_ledger_id UUID,
    member_name TEXT,
    member_avatar TEXT DEFAULT '😊'
)
RETURNS JSONB AS $$
DECLARE
    new_member_id UUID := uuid_generate_v4();
BEGIN
    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受唯讀保護，無法新增成員');
    END IF;

    -- 檢查呼叫者是否為該帳本成員
    IF NOT public.is_ledger_member(target_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'message', '您不是此帳本的成員，無法新增成員');
    END IF;

    -- 1. 寫入 profiles 表
    INSERT INTO public.profiles (id, display_name, avatar_url)
    VALUES (new_member_id, member_name, member_avatar);

    -- 2. 寫入 ledger_members 表
    INSERT INTO public.ledger_members (ledger_id, user_id, role)
    VALUES (target_ledger_id, new_member_id, 'member')
    ON CONFLICT (ledger_id, user_id) DO NOTHING;

    RETURN jsonb_build_object(
        'success', true,
        'member', jsonb_build_object(
            'id', new_member_id,
            'display_name', member_name,
            'avatar_url', member_avatar
        )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.add_family_member(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_family_member(UUID, TEXT, TEXT) TO authenticated, service_role;

-- 變更成員角色權限的 RPC 函式 (管理員可指派共同管理員或降為一般成員)
DROP FUNCTION IF EXISTS public.set_member_role(UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.set_member_role(
    target_ledger_id UUID,
    target_user_id UUID,
    new_role TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_created_by UUID;
BEGIN
    IF target_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    IF target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本受唯讀保護，無法變更成員權限');
    END IF;

    IF new_role IS NULL OR new_role NOT IN ('owner', 'admin', 'member', 'viewer') THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_role', 'message', '不支援的成員角色類型');
    END IF;

    SELECT created_by INTO v_created_by
    FROM public.ledgers
    WHERE id = target_ledger_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_not_found', 'message', '找不到指定的帳本');
    END IF;

    IF auth.uid() IS NULL OR NOT public.is_ledger_admin(target_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能變更成員權限');
    END IF;

    -- 原始建立者不能被降級
    IF v_created_by IS NOT NULL AND v_created_by = target_user_id AND new_role <> 'owner' THEN
        RETURN jsonb_build_object('success', false, 'message', '帳本原始建立者不能被降為一般成員');
    END IF;

    UPDATE public.ledger_members
    SET role = new_role
    WHERE ledger_id = target_ledger_id AND user_id = target_user_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'member_not_found', 'message', '找不到指定的家庭成員紀錄');
    END IF;

    RETURN jsonb_build_object('success', true, 'role', new_role);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.set_member_role(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, UUID, TEXT) TO authenticated, service_role;

-- ==============================================================================
-- 自動化觸發器 (Triggers)：新使用者註冊時，自動建立 Profile (由使用者自行建立或加入帳本)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    -- 1. 建立 Profile
    INSERT INTO public.profiles (id, email, display_name, avatar_url)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NULLIF(split_part(NEW.email, '@', 1), ''), '家庭成員'),
        COALESCE(NEW.raw_user_meta_data->>'avatar_url', '👨')
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- 監聽 Supabase 帳號註冊事件
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 安全加入 Realtime 即時推播 (已存在則自動略過，不報錯)
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.transactions;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.transaction_splits;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ledger_members;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.recurring_rules;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.payment_accounts;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.payment_methods;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.categories;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.member_devices;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;
END $$;

-- ==============================================================================
-- 終極防護：交易刪除墓碑表 (Tombstone) 與防復活觸發器 (Anti-Resurrection)
-- 徹底防止任何未更新的舊版本客戶端將已刪除明細誤當「未同步交易」重新寫入 (Zombie Resurrect)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.deleted_transactions (
    id UUID PRIMARY KEY,
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    deleted_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    snapshot JSONB,
    splits_snapshot JSONB,
    deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    deleted_by_name TEXT,
    delete_source TEXT DEFAULT 'manual'
);

CREATE INDEX IF NOT EXISTS idx_deleted_transactions_ledger_id
    ON public.deleted_transactions (ledger_id);

CREATE INDEX IF NOT EXISTS idx_deleted_transactions_ledger_deleted_at
    ON public.deleted_transactions (ledger_id, deleted_at DESC);

-- 啟用 RLS 與開放帳本成員讀寫權限（示範帳本鎖定唯讀）
ALTER TABLE public.deleted_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "帳本成員可檢視墓碑名單" ON public.deleted_transactions;
CREATE POLICY "帳本成員可檢視墓碑名單" ON public.deleted_transactions
    FOR SELECT USING (public.is_ledger_member(ledger_id));

DROP POLICY IF EXISTS "帳本成員可記錄刪除墓碑" ON public.deleted_transactions;
CREATE POLICY "帳本成員可記錄刪除墓碑" ON public.deleted_transactions
    FOR INSERT WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "帳本成員可更新墓碑快照" ON public.deleted_transactions;
CREATE POLICY "帳本成員可更新墓碑快照" ON public.deleted_transactions
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    )
    WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

DROP POLICY IF EXISTS "帳本成員可刪除墓碑(還原備份用)" ON public.deleted_transactions;
CREATE POLICY "帳本成員可刪除墓碑(還原備份用)" ON public.deleted_transactions
    FOR DELETE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 1. 當 transactions 有資料被刪除時，自動寫入 deleted_transactions 墓碑表並留存完整快照
CREATE OR REPLACE FUNCTION public.log_transaction_deletion()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.deleted_transactions (id, ledger_id, snapshot, deleted_at)
    VALUES (OLD.id, OLD.ledger_id, to_jsonb(OLD), timezone('utc'::text, now()))
    ON CONFLICT (id) DO UPDATE SET
        snapshot = COALESCE(public.deleted_transactions.snapshot, EXCLUDED.snapshot),
        deleted_at = EXCLUDED.deleted_at;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.log_transaction_deletion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_log_transaction_deletion ON public.transactions;
CREATE TRIGGER tr_log_transaction_deletion
    BEFORE DELETE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.log_transaction_deletion();

-- 2. 移除阻斷還原的防復活觸發器，確保備份回復（JSON 還原）功能能正常寫入資料
DROP TRIGGER IF EXISTS tr_prevent_transaction_resurrection ON public.transactions;
DROP FUNCTION IF EXISTS public.prevent_transaction_resurrection();

-- ==============================================================================
-- 9. 付款方式 (Payment Methods) 架構說明：
-- transactions.payment_method 欄位為 TEXT 型別，原生支援自訂付款方式代碼：
-- - 系統預設核心代碼：'cash', 'credit_card', 'line_pay', 'px_pay', 'easycard_pay', 'jkopay', 'stored_value', 'transfer'
-- - 使用者自訂代碼：例如 'custom_1728399999999'
-- - 電子支付若綁定信用卡，款項會記錄 transactions.payment_method = 'px_pay' 並在 account_id 記錄信用卡 UUID
-- - 信用卡對帳系統是以 account_id (UUID) 精確過濾，因此所有綁卡交易皆能 100% 正確歸戶與對帳
-- ==============================================================================

-- ==============================================================================
-- 10. 週期扣款與固定帳單規則表 (Recurring Rules)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.recurring_rules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    amount_type TEXT CHECK (amount_type IN ('fixed', 'variable')) DEFAULT 'variable' NOT NULL,
    default_amount NUMERIC(12, 2) DEFAULT 0 NOT NULL,
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    merchant TEXT,
    paid_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    payment_method TEXT DEFAULT 'credit_card' NOT NULL,
    account_id UUID REFERENCES public.payment_accounts(id) ON DELETE SET NULL,
    frequency TEXT CHECK (frequency IN ('monthly', 'bimonthly', 'quarterly', 'yearly')) DEFAULT 'monthly' NOT NULL,
    due_day INT CHECK (due_day BETWEEN 1 AND 31) DEFAULT 1 NOT NULL,
    bimonthly_start_month INT CHECK (bimonthly_start_month IN (1, 2)),
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    last_recorded_period TEXT,
    is_installment BOOLEAN DEFAULT FALSE NOT NULL,
    total_installments INT,
    current_installment INT DEFAULT 1,
    installment_start_period TEXT,
    note TEXT,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 啟用 RLS
ALTER TABLE public.recurring_rules ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_recurring_rules_ledger_id
    ON public.recurring_rules (ledger_id);

DROP POLICY IF EXISTS "成員可讀取所屬帳本的週期規則" ON public.recurring_rules;
CREATE POLICY "成員可讀取所屬帳本的週期規則" ON public.recurring_rules
    FOR SELECT USING (public.is_ledger_member(ledger_id));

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

DROP POLICY IF EXISTS "成員可刪除所屬帳本的週期規則" ON public.recurring_rules;
CREATE POLICY "成員可刪除所屬帳本的週期規則" ON public.recurring_rules
    FOR DELETE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 確保 Realtime 事件可用
ALTER TABLE public.recurring_rules REPLICA IDENTITY FULL;

-- ==============================================================================
-- 11. 成員裝置連線與在線感知表 (Member Devices Management)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.member_devices (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    member_id UUID NOT NULL,                     -- 成員 Profile ID (保持相容與防呆，不強制外鍵約束)
    device_id TEXT NOT NULL,                     -- 本機持久化裝置指紋 (UUID)
    device_name TEXT NOT NULL,                   -- 例如 "iPhone 16 Pro", "Pixel 8", "Windows Chrome Web"
    platform TEXT CHECK (platform IN ('ios', 'android', 'web')) NOT NULL,
    app_version TEXT,                            -- 記錄該裝置 App 版本 (例如 "1.0.5.1")
    push_token TEXT,                             -- 裝置遠端推播 Token (Expo Push Token)
    last_active_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (ledger_id, device_id)
);

-- 若歷史已存在外鍵約束，安全移除外鍵防護以相容自訂/別名成員
ALTER TABLE public.member_devices DROP CONSTRAINT IF EXISTS member_devices_member_id_fkey;

-- 建立索引加速查詢
CREATE INDEX IF NOT EXISTS idx_member_devices_member ON public.member_devices(ledger_id, member_id);
CREATE INDEX IF NOT EXISTS idx_member_devices_device ON public.member_devices(ledger_id, device_id);

-- 啟用 RLS
ALTER TABLE public.member_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "成員可讀取所屬帳本的裝置清單" ON public.member_devices;
DROP POLICY IF EXISTS "成員可登記所屬帳本的裝置" ON public.member_devices;
DROP POLICY IF EXISTS "成員可更新所屬帳本的裝置心跳" ON public.member_devices;
DROP POLICY IF EXISTS "成員可解除所屬帳本的裝置綁定" ON public.member_devices;
DROP POLICY IF EXISTS "成員可管理所屬帳本的裝置" ON public.member_devices;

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

-- 確保 Realtime 事件可用
ALTER TABLE public.member_devices REPLICA IDENTITY FULL;

-- 🎮 官方示範體驗 (SWEETHOME) 訪客試玩統計架構：
-- 目前透過 member_devices (UNIQUE(ledger_id, device_id)) 原生記錄訪客裝置指紋與平台，
-- 雲端未建立獨立 tryout 統計表，故總綱不再定義未建置之試玩表。

-- ==============================================================================
-- 10. 雲端帳本總管 RPC 與跨平台穿透管理權限 (Phase 3, v1.0.5.20)
-- 支援 Web 網頁版與手機端同時無障礙盤點、穿透讀取、一鍵清理無用空帳本
-- ==============================================================================

-- 10.1 允許成員讀取所屬帳本基本資訊
DROP POLICY IF EXISTS "Members can view their ledgers" ON public.ledgers;
CREATE POLICY "Members can view their ledgers" ON public.ledgers FOR SELECT 
  USING (public.is_ledger_member(id));

-- 10.2 高效能盤點雲端帳本現況與用量統計之 SECURITY DEFINER 函式（系統總管白名單可檢視全庫，一般使用者僅見所屬帳本）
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

-- 10.3 管理員自雲端抹除指定帳本之 RPC 函式 (CASCADE 級聯刪除關聯成員與明細，嚴格限制建立者或 owner 管理員)
DROP FUNCTION IF EXISTS public.delete_cloud_ledger_admin(UUID);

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

REVOKE ALL ON FUNCTION public.delete_cloud_ledger_admin(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_cloud_ledger_admin(UUID, TEXT) TO anon, authenticated, service_role;

-- 10.4 管理員一鍵批量清理 0 成員 0 交易之無用幽靈帳本之 RPC 函式（限定系統總管或建立者，且強制驗證真幽靈）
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

-- ==============================================================================
-- 12. 自訂常用付款方式表 (Payment Methods Definition)
-- 雲端定義共享：名稱、圖示、色彩、綁卡支援由帳本共享
-- 開關與排序：由各成員本機裝置獨立保存，兼顧全家共用與個人化偏好
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.payment_methods (
    id TEXT NOT NULL,                           -- 付款方式代碼或 UUID (如 'custom_xxx' 或 UUID)
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,                         -- 名稱 (例如 "Google Pay", "OPEN錢包")
    icon TEXT NOT NULL DEFAULT '📱',            -- 圖示 Emoji
    color TEXT NOT NULL DEFAULT '#0055B8',      -- 代表色
    type TEXT DEFAULT 'e_wallet',               -- 類型: 'cash' | 'credit_card' | 'e_wallet' | 'stored_value' | 'bank' | 'other'
    supports_credit_card BOOLEAN DEFAULT TRUE,  -- 是否支援綁定信用卡
    is_system BOOLEAN DEFAULT FALSE,            -- 是否為系統預設
    sort_order INT DEFAULT 1,                   -- 預設順序
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    PRIMARY KEY (ledger_id, id)
);

-- 啟用 RLS
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_payment_methods_ledger_id
    ON public.payment_methods (ledger_id);

-- 政策：所屬帳本成員皆可讀取自訂付款方式
DROP POLICY IF EXISTS "成員可讀取所屬帳本的付款方式" ON public.payment_methods;
CREATE POLICY "成員可讀取所屬帳本的付款方式" ON public.payment_methods
    FOR SELECT USING (public.is_ledger_member(ledger_id));

-- 政策：所屬帳本成員皆可新增付款方式（示範帳本母本唯讀保護）
DROP POLICY IF EXISTS "成員可新增所屬帳本的付款方式" ON public.payment_methods;
CREATE POLICY "成員可新增所屬帳本的付款方式" ON public.payment_methods
    FOR INSERT WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 政策：所屬帳本成員皆可更新付款方式（示範帳本母本唯讀保護）
DROP POLICY IF EXISTS "成員可更新所屬帳本的付款方式" ON public.payment_methods;
CREATE POLICY "成員可更新所屬帳本的付款方式" ON public.payment_methods
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 政策：所屬帳本成員皆可刪除付款方式（示範帳本母本唯讀保護）
DROP POLICY IF EXISTS "成員可刪除所屬帳本的付款方式" ON public.payment_methods;
CREATE POLICY "成員可刪除所屬帳本的付款方式" ON public.payment_methods
    FOR DELETE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 確保 Realtime 事件可用
ALTER TABLE public.payment_methods REPLICA IDENTITY FULL;

-- ==============================================================================
-- 13. 家庭公帳月度總預算與成員個人額度表 (Ledger Budgets)
-- 包含家庭公帳總預算、警戒門檻、分類預算與成員個人專屬月額度 (JSONB)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.ledger_budgets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    is_enabled BOOLEAN DEFAULT TRUE NOT NULL,
    monthly_total NUMERIC(12, 2) DEFAULT 40000 NOT NULL,
    alert_threshold INT DEFAULT 80 NOT NULL,
    category_budgets JSONB DEFAULT '{}'::jsonb NOT NULL,
    member_budgets JSONB DEFAULT '{}'::jsonb NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT ledger_budgets_ledger_id_key UNIQUE (ledger_id)
);

-- 啟用 RLS
ALTER TABLE public.ledger_budgets ENABLE ROW LEVEL SECURITY;

-- 政策：所屬帳本成員皆可讀取預算設定
DROP POLICY IF EXISTS "成員可讀取所屬帳本的預算設定" ON public.ledger_budgets;
CREATE POLICY "成員可讀取所屬帳本的預算設定" ON public.ledger_budgets
    FOR SELECT USING (public.is_ledger_member(ledger_id));

-- 政策：所屬帳本成員皆可新增預算設定（示範帳本母本唯讀保護）
DROP POLICY IF EXISTS "成員可新增所屬帳本的預算設定" ON public.ledger_budgets;
CREATE POLICY "成員可新增所屬帳本的預算設定" ON public.ledger_budgets
    FOR INSERT WITH CHECK (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 政策：所屬帳本成員皆可更新預算設定（示範帳本母本唯讀保護）
DROP POLICY IF EXISTS "成員可更新所屬帳本的預算設定" ON public.ledger_budgets;
CREATE POLICY "成員可更新所屬帳本的預算設定" ON public.ledger_budgets
    FOR UPDATE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 政策：所屬帳本成員皆可刪除預算設定（示範帳本母本唯讀保護）
DROP POLICY IF EXISTS "成員可刪除所屬帳本的預算設定" ON public.ledger_budgets;
CREATE POLICY "成員可刪除所屬帳本的預算設定" ON public.ledger_budgets
    FOR DELETE USING (
        ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
        AND public.is_ledger_member(ledger_id)
    );

-- 確保 Supabase Realtime 完整推播所有欄位
ALTER TABLE public.ledger_budgets REPLICA IDENTITY FULL;

-- 安全加入 Realtime 即時推播 (已存在則自動略過)
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ledger_budgets;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;
END $$;



-- ==============================================================================
-- 專案：家庭記帳本 (Family Ledger)
-- 模組：資料庫安全預存程序 (SECURITY DEFINER RPCs)
-- 目的：取代前端的 service_role 超級管理員金鑰，將高權限穿透操作收斂至受控的資料庫內部
-- 日期：2026-10-30
-- ==============================================================================

-- 1. 安全刪除交易明細 (含分帳快照、交易快照、墓碑記錄與成員權限閉環)
DROP FUNCTION IF EXISTS public.secure_delete_transaction(UUID, UUID);
CREATE OR REPLACE FUNCTION public.secure_delete_transaction(
    p_tx_id UUID,
    p_ledger_id UUID,
    p_deleted_by UUID DEFAULT NULL,
    p_deleted_by_name TEXT DEFAULT NULL,
    p_delete_source TEXT DEFAULT 'manual'
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_actual_ledger_id UUID;
    v_target_ledger_id UUID;
    v_tx_snapshot JSONB;
    v_splits_snapshot JSONB := '[]'::jsonb;
    v_safe_deleted_by UUID := NULL;
    v_safe_source TEXT := 'manual';
BEGIN
    SELECT ledger_id INTO v_actual_ledger_id
    FROM public.transactions
    WHERE id = p_tx_id;

    v_target_ledger_id := COALESCE(v_actual_ledger_id, p_ledger_id);

    IF v_target_ledger_id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'ledger_id_required',
            'message', '缺少帳本識別碼，無法刪除交易',
            'id', p_tx_id
        );
    END IF;

    IF v_target_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本母本受保護，不可刪除',
            'id', p_tx_id
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_target_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限刪除此筆交易',
            'id', p_tx_id
        );
    END IF;

    SELECT to_jsonb(t) INTO v_tx_snapshot
    FROM public.transactions t
    WHERE t.id = p_tx_id AND t.ledger_id = v_target_ledger_id;

    SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb) INTO v_splits_snapshot
    FROM public.transaction_splits s
    WHERE s.transaction_id = p_tx_id;

    IF p_deleted_by IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = p_deleted_by) THEN
        v_safe_deleted_by := p_deleted_by;
    END IF;

    IF p_delete_source IN ('manual', 'duplicate_merge', 'offline_sync') THEN
        v_safe_source := p_delete_source;
    ELSE
        v_safe_source := 'manual';
    END IF;

    -- 1.1 刪除分帳明細
    DELETE FROM public.transaction_splits WHERE transaction_id = p_tx_id;

    -- 1.2 寫入墓碑表與完整快照 (僅在 ledger 存在時記錄，防止外鍵違規)
    IF EXISTS (SELECT 1 FROM public.ledgers WHERE id = v_target_ledger_id) THEN
        INSERT INTO public.deleted_transactions (
            id, ledger_id, deleted_at, snapshot, splits_snapshot, deleted_by, deleted_by_name, delete_source
        )
        VALUES (
            p_tx_id,
            v_target_ledger_id,
            timezone('utc'::text, now()),
            v_tx_snapshot,
            v_splits_snapshot,
            v_safe_deleted_by,
            NULLIF(trim(COALESCE(p_deleted_by_name, '')), ''),
            v_safe_source
        )
        ON CONFLICT (id) DO UPDATE SET
            deleted_at = timezone('utc'::text, now()),
            snapshot = COALESCE(EXCLUDED.snapshot, public.deleted_transactions.snapshot),
            splits_snapshot = CASE
                WHEN jsonb_typeof(EXCLUDED.splits_snapshot) = 'array' AND jsonb_array_length(EXCLUDED.splits_snapshot) > 0
                    THEN EXCLUDED.splits_snapshot
                ELSE public.deleted_transactions.splits_snapshot
            END,
            deleted_by = COALESCE(EXCLUDED.deleted_by, public.deleted_transactions.deleted_by),
            deleted_by_name = COALESCE(EXCLUDED.deleted_by_name, public.deleted_transactions.deleted_by_name),
            delete_source = COALESCE(EXCLUDED.delete_source, public.deleted_transactions.delete_source);
    END IF;

    -- 1.3 刪除主交易記錄
    DELETE FROM public.transactions
    WHERE id = p_tx_id AND ledger_id = v_target_ledger_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_tx_id,
        'snapshot_saved', v_tx_snapshot IS NOT NULL
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_tx_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_delete_transaction(UUID, UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_transaction(UUID, UUID, UUID, TEXT, TEXT) TO authenticated, service_role;

-- 1.4 一鍵還原已刪除交易 (含分帳快照與外鍵安全檢查)
CREATE OR REPLACE FUNCTION public.secure_restore_deleted_transaction(
    p_tx_id UUID,
    p_ledger_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_record public.deleted_transactions%ROWTYPE;
    v_snap JSONB;
    v_splits JSONB;
    v_split_item JSONB;
    v_creator_id UUID := NULL;
    v_category_id UUID := NULL;
    v_paid_by UUID := NULL;
    v_completed_by UUID := NULL;
    v_account_id UUID := NULL;
    v_linked_tx_id UUID := NULL;
    v_split_user_id UUID := NULL;
    v_split_id UUID := NULL;
    v_restored_tx JSONB;
BEGIN
    IF p_tx_id IS NULL OR p_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_params', 'message', '缺少交易或帳本識別碼，無法還原');
    END IF;

    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本母本受保護，無法還原修改');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限還原此筆交易');
    END IF;

    SELECT * INTO v_record
    FROM public.deleted_transactions
    WHERE id = p_tx_id AND ledger_id = p_ledger_id;

    IF NOT FOUND OR v_record.snapshot IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'snapshot_not_found', 'message', '找不到可供還原的交易快照（可能已過期清除或為系統升級前刪除）', 'id', p_tx_id);
    END IF;

    v_snap := v_record.snapshot;
    v_splits := v_record.splits_snapshot;

    IF NULLIF(v_snap->>'creator_id', '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = (v_snap->>'creator_id')::uuid) THEN
        v_creator_id := (v_snap->>'creator_id')::uuid;
    END IF;
    IF NULLIF(v_snap->>'paid_by', '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = (v_snap->>'paid_by')::uuid) THEN
        v_paid_by := (v_snap->>'paid_by')::uuid;
    END IF;
    IF NULLIF(v_snap->>'completed_by', '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = (v_snap->>'completed_by')::uuid) THEN
        v_completed_by := (v_snap->>'completed_by')::uuid;
    END IF;
    IF NULLIF(v_snap->>'category_id', '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.categories WHERE id = (v_snap->>'category_id')::uuid) THEN
        v_category_id := (v_snap->>'category_id')::uuid;
    END IF;
    IF NULLIF(v_snap->>'account_id', '') IS NOT NULL THEN
        v_account_id := (v_snap->>'account_id')::uuid;
    END IF;
    IF NULLIF(v_snap->>'linked_transaction_id', '') IS NOT NULL THEN
        v_linked_tx_id := (v_snap->>'linked_transaction_id')::uuid;
    END IF;

    INSERT INTO public.transactions (
        id, ledger_id, creator_id, category_id, amount, type, paid_by, merchant, payment_method,
        account_id, is_reconciled, transacted_at, note, image_url, is_settled, completed_by,
        completed_at, reminder_date, completion_note, linked_transaction_id, reminder_target,
        created_at, updated_at
    )
    VALUES (
        p_tx_id, p_ledger_id, v_creator_id, v_category_id,
        COALESCE(NULLIF(v_snap->>'amount', '')::numeric, 0),
        CASE WHEN (v_snap->>'type') IN ('expense', 'income', 'transfer', 'memo') THEN v_snap->>'type' ELSE 'expense' END,
        v_paid_by, v_snap->>'merchant', COALESCE(NULLIF(v_snap->>'payment_method', ''), 'cash'),
        v_account_id, COALESCE(NULLIF(v_snap->>'is_reconciled', '')::boolean, false),
        COALESCE(NULLIF(v_snap->>'transacted_at', '')::timestamptz, timezone('utc'::text, now())),
        v_snap->>'note', v_snap->>'image_url', COALESCE(NULLIF(v_snap->>'is_settled', '')::boolean, false),
        v_completed_by, NULLIF(v_snap->>'completed_at', '')::timestamptz, v_snap->>'reminder_date',
        v_snap->>'completion_note', v_linked_tx_id, COALESCE(NULLIF(v_snap->>'reminder_target', ''), 'family'),
        COALESCE(NULLIF(v_snap->>'created_at', '')::timestamptz, timezone('utc'::text, now())),
        timezone('utc'::text, now())
    )
    ON CONFLICT (id) DO NOTHING;

    IF v_splits IS NOT NULL AND jsonb_typeof(v_splits) = 'array' AND jsonb_array_length(v_splits) > 0 THEN
        FOR v_split_item IN SELECT * FROM jsonb_array_elements(v_splits)
        LOOP
            IF NULLIF(v_split_item->>'user_id', '') IS NOT NULL THEN
                v_split_user_id := (v_split_item->>'user_id')::uuid;
                IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_split_user_id) THEN
                    v_split_id := COALESCE(NULLIF(v_split_item->>'id', '')::uuid, uuid_generate_v4());
                    INSERT INTO public.transaction_splits (id, transaction_id, user_id, split_amount, is_settled, settled_at)
                    VALUES (
                        v_split_id, p_tx_id, v_split_user_id,
                        COALESCE(NULLIF(v_split_item->>'split_amount', '')::numeric, 0),
                        COALESCE(NULLIF(v_split_item->>'is_settled', '')::boolean, false),
                        NULLIF(v_split_item->>'settled_at', '')::timestamptz
                    )
                    ON CONFLICT (id) DO NOTHING;
                END IF;
            END IF;
        END LOOP;
    END IF;

    DELETE FROM public.deleted_transactions WHERE id = p_tx_id AND ledger_id = p_ledger_id;

    SELECT to_jsonb(t) INTO v_restored_tx FROM public.transactions t WHERE t.id = p_tx_id AND t.ledger_id = p_ledger_id;
    RETURN jsonb_build_object('success', true, 'id', p_tx_id, 'transaction', COALESCE(v_restored_tx, v_snap));
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM, 'id', p_tx_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_restore_deleted_transaction(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_restore_deleted_transaction(UUID, UUID) TO authenticated, service_role;

-- 1.5 永久清除單筆或整本帳本刪除快照 (保留墓碑 ID 防舊裝置復活)
CREATE OR REPLACE FUNCTION public.secure_purge_deleted_snapshot(
    p_ledger_id UUID,
    p_tx_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_count INT := 0;
BEGIN
    IF p_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required', 'message', '缺少帳本識別碼');
    END IF;

    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本母本受保護，無法清除快照');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限清除快照');
    END IF;

    IF p_tx_id IS NOT NULL THEN
        UPDATE public.deleted_transactions
        SET snapshot = NULL, splits_snapshot = NULL
        WHERE ledger_id = p_ledger_id AND id = p_tx_id AND (snapshot IS NOT NULL OR splits_snapshot IS NOT NULL);
    ELSE
        UPDATE public.deleted_transactions
        SET snapshot = NULL, splits_snapshot = NULL
        WHERE ledger_id = p_ledger_id AND (snapshot IS NOT NULL OR splits_snapshot IS NOT NULL);
    END IF;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN jsonb_build_object('success', true, 'rows_affected', v_count);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_purge_deleted_snapshot(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_purge_deleted_snapshot(UUID, UUID) TO authenticated, service_role;

-- 1.6 排程自動清理超過保留天數（預設 30 天）之過期刪除快照 (僅授權 service_role)
CREATE OR REPLACE FUNCTION public.secure_purge_expired_deleted_snapshots(
    p_retention_days INT DEFAULT 30
)
RETURNS JSONB AS $$
DECLARE
    v_days INT := GREATEST(1, COALESCE(p_retention_days, 30));
    v_count INT := 0;
BEGIN
    UPDATE public.deleted_transactions
    SET snapshot = NULL, splits_snapshot = NULL
    WHERE deleted_at < (timezone('utc'::text, now()) - make_interval(days => v_days))
      AND (snapshot IS NOT NULL OR splits_snapshot IS NOT NULL);

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN jsonb_build_object('success', true, 'retention_days', v_days, 'rows_affected', v_count);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_purge_expired_deleted_snapshots(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.secure_purge_expired_deleted_snapshots(INT) TO service_role;

-- 2. 安全更新交易明細 (單次原子 UPDATE，避免多欄位拆分更新產生半更新 Realtime 事件)
CREATE OR REPLACE FUNCTION public.secure_update_transaction(
    p_tx_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_existing RECORD;
BEGIN
    SELECT id, ledger_id, note INTO v_existing
    FROM public.transactions
    WHERE id = p_tx_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_tx_id);
    END IF;

    IF v_existing.ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        IF NOT (
            p_tx_id = 'ee400000-0000-4000-8000-000000000037'::uuid
            OR COALESCE(v_existing.note, '') LIKE '%#訪客留言%'
        ) THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'demo_ledger_read_only',
                'message', '官方示範帳本母本受保護，僅允許留言交流板互動',
                'id', p_tx_id
            );
        END IF;
    ELSIF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_existing.ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限修改此筆交易',
            'id', p_tx_id
        );
    END IF;

    UPDATE public.transactions
    SET
        amount = CASE
            WHEN p_payload ? 'amount' AND NULLIF(p_payload->>'amount', '') IS NOT NULL
                THEN (p_payload->>'amount')::NUMERIC
            ELSE amount
        END,
        "type" = CASE
            WHEN p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL
                THEN (p_payload->>'type')
            ELSE "type"
        END,
        category_id = CASE
            WHEN p_payload ? 'category_id' THEN
                CASE
                    WHEN (p_payload->>'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'category_id')::UUID
                    ELSE NULL
                END
            ELSE category_id
        END,
        paid_by = CASE
            WHEN p_payload ? 'paid_by' THEN
                CASE
                    WHEN (p_payload->>'paid_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'paid_by')::UUID
                    ELSE NULL
                END
            ELSE paid_by
        END,
        merchant = CASE
            WHEN p_payload ? 'merchant' THEN NULLIF(p_payload->>'merchant', '')
            ELSE merchant
        END,
        payment_method = CASE
            WHEN p_payload ? 'payment_method' AND NULLIF(p_payload->>'payment_method', '') IS NOT NULL
                THEN (p_payload->>'payment_method')
            ELSE payment_method
        END,
        account_id = CASE
            WHEN p_payload ? 'account_id' THEN
                CASE
                    WHEN (p_payload->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'account_id')::UUID
                    ELSE NULL
                END
            ELSE account_id
        END,
        note = CASE
            WHEN p_payload ? 'note' THEN (p_payload->>'note')
            ELSE note
        END,
        image_url = CASE
            WHEN p_payload ? 'image_url' THEN NULLIF(p_payload->>'image_url', '')
            ELSE image_url
        END,
        is_settled = CASE
            WHEN p_payload ? 'is_settled' AND (p_payload->>'is_settled') IS NOT NULL
                THEN (p_payload->>'is_settled')::BOOLEAN
            ELSE is_settled
        END,
        is_reconciled = CASE
            WHEN p_payload ? 'is_reconciled' AND (p_payload->>'is_reconciled') IS NOT NULL
                THEN (p_payload->>'is_reconciled')::BOOLEAN
            ELSE is_reconciled
        END,
        completed_by = CASE
            WHEN p_payload ? 'completed_by' THEN
                CASE
                    WHEN (p_payload->>'completed_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'completed_by')::UUID
                    ELSE NULL
                END
            ELSE completed_by
        END,
        completed_at = CASE
            WHEN p_payload ? 'completed_at' THEN
                CASE
                    WHEN NULLIF(p_payload->>'completed_at', '') IS NOT NULL AND (p_payload->>'completed_at') != 'null'
                        THEN (p_payload->>'completed_at')::TIMESTAMPTZ
                    ELSE NULL
                END
            ELSE completed_at
        END,
        completion_note = CASE
            WHEN p_payload ? 'completion_note' THEN (p_payload->>'completion_note')
            ELSE completion_note
        END,
        reminder_date = CASE
            WHEN p_payload ? 'reminder_date' THEN NULLIF(p_payload->>'reminder_date', '')
            ELSE reminder_date
        END,
        reminder_target = CASE
            WHEN p_payload ? 'reminder_target' THEN NULLIF(p_payload->>'reminder_target', '')
            ELSE reminder_target
        END,
        linked_transaction_id = CASE
            WHEN p_payload ? 'linked_transaction_id' THEN
                CASE
                    WHEN (p_payload->>'linked_transaction_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (p_payload->>'linked_transaction_id')::UUID
                    ELSE NULL
                END
            ELSE linked_transaction_id
        END,
        transacted_at = CASE
            WHEN p_payload ? 'transacted_at' AND NULLIF(p_payload->>'transacted_at', '') IS NOT NULL
                THEN (p_payload->>'transacted_at')::TIMESTAMPTZ
            ELSE transacted_at
        END,
        updated_at = NOW()
    WHERE id = p_tx_id;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_tx_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_tx_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_update_transaction(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_transaction(UUID, JSONB) TO authenticated, service_role;

-- 3. 安全更新卡片帳戶餘額 (支援儲值卡、信用卡餘額即時校正，補上成員權限閉環)
CREATE OR REPLACE FUNCTION public.secure_update_account_balance(
    p_account_id UUID,
    p_balance NUMERIC
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.payment_accounts WHERE id = p_account_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_account_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'demo_ledger_read_only',
            'message', '官方示範帳本帳戶受保護，不可修改餘額',
            'id', p_account_id
        );
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '您不是此帳本的成員，無權限調整帳戶餘額',
            'id', p_account_id
        );
    END IF;

    UPDATE public.payment_accounts
    SET balance = p_balance, updated_at = NOW()
    WHERE id = p_account_id;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_account_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_account_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_update_account_balance(UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_account_balance(UUID, NUMERIC) TO authenticated, service_role;

-- 4. 安全批量新增交易 (補上成員權限閉環與跨帳本衝突阻斷)
CREATE OR REPLACE FUNCTION public.secure_batch_add_transactions(
    p_transactions JSONB
)
RETURNS JSONB AS $$
DECLARE
    item JSONB;
    v_inserted_count INT := 0;
    v_item_id UUID;
    v_item_ledger_id UUID;
    v_existing RECORD;
    v_is_existing BOOLEAN := FALSE;
BEGIN
    FOR item IN SELECT * FROM jsonb_array_elements(p_transactions)
    LOOP
        v_item_id := COALESCE(NULLIF(item->>'id', '')::UUID, uuid_generate_v4());
        v_item_ledger_id := NULLIF(item->>'ledger_id', '')::UUID;

        IF v_item_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required', 'message', '交易缺少帳本識別碼');
        END IF;

        SELECT id, ledger_id, note INTO v_existing
        FROM public.transactions
        WHERE id = v_item_id;
        v_is_existing := FOUND;

        IF v_item_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
           OR (v_is_existing AND v_existing.ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid)
        THEN
            IF NOT (
                COALESCE(item->>'type', 'expense') = 'memo'
                AND COALESCE(item->>'note', '') LIKE '%#訪客留言%'
                AND (
                    NOT v_is_existing
                    OR v_existing.id = 'ee400000-0000-4000-8000-000000000037'::uuid
                    OR COALESCE(v_existing.note, '') LIKE '%#訪客留言%'
                )
            ) THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'demo_ledger_read_only',
                    'message', '官方示範帳本僅允許訪客留言板互動，日常記帳請於本機試玩'
                );
            END IF;
        ELSIF coalesce(auth.role(), '') <> 'service_role' THEN
            IF NOT public.is_ledger_member(v_item_ledger_id) THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'unauthorized',
                    'message', '您不是此帳本的成員，無權限寫入交易明細'
                );
            END IF;

            IF v_is_existing AND v_existing.ledger_id <> v_item_ledger_id THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'cross_ledger_conflict',
                    'message', '偵測到跨帳本交易識別碼衝突，已拒絕寫入'
                );
            END IF;
        END IF;

        INSERT INTO public.transactions (
            id,
            ledger_id,
            creator_id,
            category_id,
            amount,
            type,
            paid_by,
            merchant,
            payment_method,
            account_id,
            note,
            image_url,
            is_settled,
            is_reconciled,
            completed_by,
            completed_at,
            completion_note,
            reminder_date,
            reminder_target,
            linked_transaction_id,
            transacted_at,
            created_at,
            updated_at
        ) VALUES (
            v_item_id,
            v_item_ledger_id,
            (item->>'creator_id')::UUID,
            CASE WHEN (item->>'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'category_id')::UUID ELSE NULL END,
            COALESCE((item->>'amount')::NUMERIC, 0),
            COALESCE(item->>'type', 'expense'),
            CASE WHEN (item->>'paid_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'paid_by')::UUID ELSE NULL END,
            NULLIF(item->>'merchant', ''),
            COALESCE(item->>'payment_method', 'cash'),
            CASE WHEN (item->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'account_id')::UUID ELSE NULL END,
            item->>'note',
            NULLIF(item->>'image_url', ''),
            COALESCE((item->>'is_settled')::BOOLEAN, false),
            COALESCE((item->>'is_reconciled')::BOOLEAN, false),
            CASE WHEN (item->>'completed_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'completed_by')::UUID ELSE NULL END,
            CASE WHEN NULLIF(item->>'completed_at', '') IS NOT NULL AND (item->>'completed_at') != 'null' THEN (item->>'completed_at')::TIMESTAMPTZ ELSE NULL END,
            NULLIF(item->>'completion_note', ''),
            NULLIF(item->>'reminder_date', ''),
            COALESCE(NULLIF(item->>'reminder_target', ''), 'family'),
            CASE WHEN (item->>'linked_transaction_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (item->>'linked_transaction_id')::UUID ELSE NULL END,
            COALESCE((item->>'transacted_at')::TIMESTAMPTZ, NOW()),
            COALESCE((item->>'created_at')::TIMESTAMPTZ, NOW()),
            COALESCE((item->>'updated_at')::TIMESTAMPTZ, NOW())
        ) ON CONFLICT (id) DO UPDATE SET
            amount = EXCLUDED.amount,
            merchant = COALESCE(EXCLUDED.merchant, transactions.merchant),
            payment_method = COALESCE(EXCLUDED.payment_method, transactions.payment_method),
            account_id = COALESCE(EXCLUDED.account_id, transactions.account_id),
            note = EXCLUDED.note,
            is_settled = EXCLUDED.is_settled,
            is_reconciled = EXCLUDED.is_reconciled,
            completed_by = COALESCE(EXCLUDED.completed_by, transactions.completed_by),
            completed_at = COALESCE(EXCLUDED.completed_at, transactions.completed_at),
            completion_note = COALESCE(EXCLUDED.completion_note, transactions.completion_note),
            reminder_date = COALESCE(EXCLUDED.reminder_date, transactions.reminder_date),
            reminder_target = COALESCE(EXCLUDED.reminder_target, transactions.reminder_target),
            linked_transaction_id = COALESCE(EXCLUDED.linked_transaction_id, transactions.linked_transaction_id),
            updated_at = NOW()
        WHERE transactions.ledger_id = EXCLUDED.ledger_id;

        v_inserted_count := v_inserted_count + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'inserted_count', v_inserted_count
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_batch_add_transactions(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_batch_add_transactions(JSONB) TO authenticated, service_role;

-- 5. 安全更新或刪除記帳分類（補上成員權限閉環並保護系統預設分類）
CREATE OR REPLACE FUNCTION public.secure_update_category(
    p_cat_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.categories WHERE id = p_cat_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_cat_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可修改', 'id', p_cat_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF v_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'system_category_protected', 'message', '系統預設分類受保護，不可修改', 'id', p_cat_id);
        END IF;

        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限修改分類', 'id', p_cat_id);
        END IF;
    END IF;

    IF p_payload ? 'name' AND NULLIF(p_payload->>'name', '') IS NOT NULL THEN
        UPDATE public.categories SET name = (p_payload->>'name') WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'icon' AND NULLIF(p_payload->>'icon', '') IS NOT NULL THEN
        UPDATE public.categories SET icon = (p_payload->>'icon') WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'color' AND NULLIF(p_payload->>'color', '') IS NOT NULL THEN
        UPDATE public.categories SET color = (p_payload->>'color') WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'sort_order' AND NULLIF(p_payload->>'sort_order', '') IS NOT NULL THEN
        UPDATE public.categories SET sort_order = (p_payload->>'sort_order')::INT WHERE id = p_cat_id;
    END IF;

    IF p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL THEN
        UPDATE public.categories SET "type" = (p_payload->>'type') WHERE id = p_cat_id;
    END IF;

    UPDATE public.categories SET updated_at = NOW() WHERE id = p_cat_id;
    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_cat_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_cat_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_update_category(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_category(UUID, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.secure_delete_category(
    p_cat_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.categories WHERE id = p_cat_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_cat_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可刪除', 'id', p_cat_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF v_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'system_category_protected', 'message', '系統預設分類受保護，不可刪除', 'id', p_cat_id);
        END IF;

        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限刪除分類', 'id', p_cat_id);
        END IF;
    END IF;

    DELETE FROM public.categories WHERE id = p_cat_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_cat_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_cat_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_delete_category(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_category(UUID) TO authenticated, service_role;

-- 6. 安全更新與刪除週期扣款規則 (補上成員權限閉環)
CREATE OR REPLACE FUNCTION public.secure_update_recurring_rule(
    p_rule_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.recurring_rules WHERE id = p_rule_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_rule_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本週期規則受保護，不可修改', 'id', p_rule_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限修改週期規則', 'id', p_rule_id);
    END IF;

    IF p_payload ? 'name' AND NULLIF(p_payload->>'name', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET name = (p_payload->>'name') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'default_amount' AND NULLIF(p_payload->>'default_amount', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET default_amount = (p_payload->>'default_amount')::NUMERIC WHERE id = p_rule_id;
    ELSIF p_payload ? 'amount' AND NULLIF(p_payload->>'amount', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET default_amount = (p_payload->>'amount')::NUMERIC WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'amount_type' AND NULLIF(p_payload->>'amount_type', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET amount_type = (p_payload->>'amount_type') WHERE id = p_rule_id;
    ELSIF p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET amount_type = (p_payload->>'type') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'category_id' THEN
        IF (p_payload->>'category_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.recurring_rules SET category_id = (p_payload->>'category_id')::UUID WHERE id = p_rule_id;
        ELSE
            UPDATE public.recurring_rules SET category_id = NULL WHERE id = p_rule_id;
        END IF;
    END IF;

    IF p_payload ? 'paid_by' THEN
        IF (p_payload->>'paid_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.recurring_rules SET paid_by = (p_payload->>'paid_by')::UUID WHERE id = p_rule_id;
        ELSE
            UPDATE public.recurring_rules SET paid_by = NULL WHERE id = p_rule_id;
        END IF;
    END IF;

    IF p_payload ? 'account_id' THEN
        IF (p_payload->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.recurring_rules SET account_id = (p_payload->>'account_id')::UUID WHERE id = p_rule_id;
        ELSE
            UPDATE public.recurring_rules SET account_id = NULL WHERE id = p_rule_id;
        END IF;
    END IF;

    IF p_payload ? 'merchant' THEN
        UPDATE public.recurring_rules SET merchant = NULLIF(p_payload->>'merchant', '') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'payment_method' AND NULLIF(p_payload->>'payment_method', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET payment_method = (p_payload->>'payment_method') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'frequency' AND NULLIF(p_payload->>'frequency', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET frequency = (p_payload->>'frequency') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'due_day' AND NULLIF(p_payload->>'due_day', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET due_day = (p_payload->>'due_day')::INT WHERE id = p_rule_id;
    ELSIF p_payload ? 'day_of_month' AND NULLIF(p_payload->>'day_of_month', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET due_day = (p_payload->>'day_of_month')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'bimonthly_start_month' AND NULLIF(p_payload->>'bimonthly_start_month', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET bimonthly_start_month = (p_payload->>'bimonthly_start_month')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'is_active' AND (p_payload->>'is_active') IS NOT NULL THEN
        UPDATE public.recurring_rules SET is_active = (p_payload->>'is_active')::BOOLEAN WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'last_recorded_period' THEN
        UPDATE public.recurring_rules SET last_recorded_period = (p_payload->>'last_recorded_period') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'is_installment' AND (p_payload->>'is_installment') IS NOT NULL THEN
        UPDATE public.recurring_rules SET is_installment = (p_payload->>'is_installment')::BOOLEAN WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'total_installments' AND NULLIF(p_payload->>'total_installments', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET total_installments = (p_payload->>'total_installments')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'current_installment' AND NULLIF(p_payload->>'current_installment', '') IS NOT NULL THEN
        UPDATE public.recurring_rules SET current_installment = (p_payload->>'current_installment')::INT WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'installment_start_period' THEN
        UPDATE public.recurring_rules SET installment_start_period = (p_payload->>'installment_start_period') WHERE id = p_rule_id;
    END IF;

    IF p_payload ? 'note' THEN
        UPDATE public.recurring_rules SET note = (p_payload->>'note') WHERE id = p_rule_id;
    END IF;

    UPDATE public.recurring_rules SET updated_at = NOW() WHERE id = p_rule_id;
    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_rule_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_rule_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_update_recurring_rule(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_recurring_rule(UUID, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.secure_delete_recurring_rule(
    p_rule_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.recurring_rules WHERE id = p_rule_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_rule_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本週期規則受保護，不可刪除', 'id', p_rule_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限刪除週期規則', 'id', p_rule_id);
    END IF;

    DELETE FROM public.recurring_rules WHERE id = p_rule_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_rule_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_rule_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_delete_recurring_rule(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_recurring_rule(UUID) TO authenticated, service_role;

-- 7. 安全解除成員 Google 綁定與清空認領碼（僅限本人或所屬帳本管理員）
CREATE OR REPLACE FUNCTION public.secure_unlink_profile(
    p_profile_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_target_email TEXT;
    v_verified_email TEXT;
    v_is_authorized BOOLEAN := FALSE;
BEGIN
    IF p_profile_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_profile_id', 'message', '無效的成員識別碼');
    END IF;

    SELECT lower(trim(auth_email)) INTO v_target_email
    FROM public.profiles
    WHERE id = p_profile_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'profile_not_found', 'message', '找不到指定的成員檔案');
    END IF;

    IF coalesce(auth.role(), '') = 'service_role' THEN
        v_is_authorized := TRUE;
    ELSIF auth.uid() IS NOT NULL THEN
        v_verified_email := public.get_verified_session_email();
        IF p_profile_id = auth.uid() THEN
            v_is_authorized := TRUE;
        ELSIF v_target_email IS NOT NULL AND v_verified_email IS NOT NULL AND v_target_email = v_verified_email THEN
            v_is_authorized := TRUE;
        ELSIF EXISTS (
            SELECT 1 FROM public.ledger_members lm
            WHERE lm.user_id = p_profile_id
              AND lm.ledger_id <> 'ee100000-0000-4000-8000-000000000001'::uuid
              AND public.is_ledger_admin(lm.ledger_id)
        ) THEN
            v_is_authorized := TRUE;
        END IF;
    END IF;

    IF NOT v_is_authorized THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有本人或所屬帳本管理員才能解除 Google 身分鎖定');
    END IF;

    UPDATE public.profiles
    SET
        auth_email = NULL,
        auth_provider = NULL,
        is_locked = FALSE,
        updated_at = NOW()
    WHERE id = p_profile_id;

    RETURN jsonb_build_object('success', true, 'id', p_profile_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_unlink_profile(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_unlink_profile(UUID) TO authenticated, service_role;

-- 8. 安全新增付款卡片（補上成員權限閉環與跨帳本衝突防護）
CREATE OR REPLACE FUNCTION public.secure_add_payment_account(
    p_account JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_id UUID;
    v_ledger_id UUID;
    v_existing_ledger_id UUID;
BEGIN
    v_id := COALESCE(NULLIF(p_account->>'id', '')::UUID, uuid_generate_v4());
    v_ledger_id := NULLIF(p_account->>'ledger_id', '')::UUID;

    IF v_ledger_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ledger_id_required', 'message', '缺少帳本識別碼');
    END IF;

    SELECT ledger_id INTO v_existing_ledger_id FROM public.payment_accounts WHERE id = v_id;
    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
       OR v_existing_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可新增或修改');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限新增或修改帳戶');
        END IF;

        IF v_existing_ledger_id IS NOT NULL AND v_existing_ledger_id <> v_ledger_id THEN
            RETURN jsonb_build_object('success', false, 'error', 'cross_ledger_conflict', 'message', '偵測到跨帳本帳戶識別碼衝突，已拒絕寫入');
        END IF;
    END IF;
    
    INSERT INTO public.payment_accounts (
        id,
        ledger_id,
        name,
        type,
        user_id,
        last_four_digits,
        card_number,
        issuer_bank,
        billing_cycle_date,
        payment_due_day,
        balance,
        color,
        icon,
        sort_order,
        created_at,
        updated_at
    ) VALUES (
        v_id,
        v_ledger_id,
        COALESCE(p_account->>'name', '新卡片'),
        COALESCE(p_account->>'type', 'credit_card'),
        CASE WHEN (p_account->>'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (p_account->>'user_id')::UUID ELSE NULL END,
        NULLIF(p_account->>'last_four_digits', ''),
        NULLIF(p_account->>'card_number', ''),
        NULLIF(trim(p_account->>'issuer_bank'), ''),
        NULLIF(p_account->>'billing_cycle_date', '')::INT,
        NULLIF(p_account->>'payment_due_day', '')::INT,
        COALESCE(NULLIF(p_account->>'balance', '')::NUMERIC, 0),
        COALESCE(p_account->>'color', '#3B82F6'),
        COALESCE(p_account->>'icon', '💳'),
        COALESCE(NULLIF(p_account->>'sort_order', '')::INT, 0),
        COALESCE(NULLIF(p_account->>'created_at', '')::TIMESTAMPTZ, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        type = EXCLUDED.type,
        user_id = EXCLUDED.user_id,
        last_four_digits = EXCLUDED.last_four_digits,
        card_number = EXCLUDED.card_number,
        issuer_bank = EXCLUDED.issuer_bank,
        billing_cycle_date = EXCLUDED.billing_cycle_date,
        payment_due_day = EXCLUDED.payment_due_day,
        balance = EXCLUDED.balance,
        color = EXCLUDED.color,
        icon = EXCLUDED.icon,
        sort_order = EXCLUDED.sort_order,
        updated_at = NOW()
    WHERE payment_accounts.ledger_id = EXCLUDED.ledger_id;

    RETURN jsonb_build_object(
        'success', true,
        'id', v_id,
        'issuer_bank_supported', true,
        'payment_due_day_supported', true
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_add_payment_account(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_add_payment_account(JSONB) TO authenticated, service_role;

-- 9. 安全更新付款卡片（補上成員權限閉環）
CREATE OR REPLACE FUNCTION public.secure_update_payment_account(
    p_account_id UUID,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_updated_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.payment_accounts WHERE id = p_account_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', true,
            'rows_affected', 0,
            'id', p_account_id,
            'issuer_bank_supported', true,
            'payment_due_day_supported', true
        );
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可修改', 'id', p_account_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限修改帳戶', 'id', p_account_id);
    END IF;

    IF p_payload ? 'name' AND NULLIF(p_payload->>'name', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET name = (p_payload->>'name') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'type' AND NULLIF(p_payload->>'type', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET "type" = (p_payload->>'type') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'user_id' THEN
        IF (p_payload->>'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            UPDATE public.payment_accounts SET user_id = (p_payload->>'user_id')::UUID WHERE id = p_account_id;
        ELSE
            UPDATE public.payment_accounts SET user_id = NULL WHERE id = p_account_id;
        END IF;
    END IF;

    IF p_payload ? 'last_four_digits' THEN
        UPDATE public.payment_accounts SET last_four_digits = NULLIF(p_payload->>'last_four_digits', '') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'card_number' THEN
        UPDATE public.payment_accounts SET card_number = NULLIF(p_payload->>'card_number', '') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'issuer_bank' THEN
        UPDATE public.payment_accounts SET issuer_bank = NULLIF(trim(p_payload->>'issuer_bank'), '') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'billing_cycle_date' THEN
        IF NULLIF(p_payload->>'billing_cycle_date', '') IS NOT NULL THEN
            UPDATE public.payment_accounts SET billing_cycle_date = (p_payload->>'billing_cycle_date')::INT WHERE id = p_account_id;
        ELSE
            UPDATE public.payment_accounts SET billing_cycle_date = NULL WHERE id = p_account_id;
        END IF;
    END IF;

    IF p_payload ? 'payment_due_day' THEN
        IF NULLIF(p_payload->>'payment_due_day', '') IS NOT NULL THEN
            UPDATE public.payment_accounts SET payment_due_day = (p_payload->>'payment_due_day')::INT WHERE id = p_account_id;
        ELSE
            UPDATE public.payment_accounts SET payment_due_day = NULL WHERE id = p_account_id;
        END IF;
    END IF;

    IF p_payload ? 'balance' AND NULLIF(p_payload->>'balance', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET balance = (p_payload->>'balance')::NUMERIC WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'color' AND NULLIF(p_payload->>'color', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET color = (p_payload->>'color') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'icon' AND NULLIF(p_payload->>'icon', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET icon = (p_payload->>'icon') WHERE id = p_account_id;
    END IF;

    IF p_payload ? 'sort_order' AND NULLIF(p_payload->>'sort_order', '') IS NOT NULL THEN
        UPDATE public.payment_accounts SET sort_order = (p_payload->>'sort_order')::INT WHERE id = p_account_id;
    END IF;

    UPDATE public.payment_accounts SET updated_at = NOW() WHERE id = p_account_id;
    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_updated_count,
        'id', p_account_id,
        'issuer_bank_supported', true,
        'payment_due_day_supported', true
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_account_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_update_payment_account(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_update_payment_account(UUID, JSONB) TO authenticated, service_role;

-- 10. 安全刪除付款卡片（補上成員權限閉環）
CREATE OR REPLACE FUNCTION public.secure_delete_payment_account(
    p_account_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_deleted_count INT := 0;
    v_ledger_id UUID;
BEGIN
    SELECT ledger_id INTO v_ledger_id FROM public.payment_accounts WHERE id = p_account_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'rows_affected', 0, 'id', p_account_id);
    END IF;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本帳戶受保護，不可刪除', 'id', p_account_id);
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(v_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限刪除帳戶', 'id', p_account_id);
    END IF;

    DELETE FROM public.payment_accounts WHERE id = p_account_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'rows_affected', v_deleted_count,
        'id', p_account_id
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM,
        'id', p_account_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_delete_payment_account(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_delete_payment_account(UUID) TO authenticated, service_role;

ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

-- 11. 安全新增記帳分類（含同帳本同名同類型防重、成員權限閉環與系統分類保護）
CREATE OR REPLACE FUNCTION public.secure_add_category(
    p_category JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_id UUID;
    v_ledger_id UUID;
    v_existing_ledger_id UUID;
    v_is_existing BOOLEAN := FALSE;
    v_name TEXT;
    v_icon TEXT;
    v_color TEXT;
    v_sort_order INT;
    v_type TEXT;
    v_existing_id UUID;
BEGIN
    v_id := COALESCE(NULLIF(p_category->>'id', '')::UUID, uuid_generate_v4());
    v_ledger_id := NULLIF(p_category->>'ledger_id', '')::UUID;

    SELECT ledger_id INTO v_existing_ledger_id FROM public.categories WHERE id = v_id;
    v_is_existing := FOUND;

    IF v_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
       OR v_existing_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可新增或修改');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role' THEN
        IF v_ledger_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'system_category_protected', 'message', '不可新增或修改系統預設分類');
        END IF;

        IF NOT public.is_ledger_member(v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限管理分類');
        END IF;

        IF v_is_existing AND (v_existing_ledger_id IS NULL OR v_existing_ledger_id <> v_ledger_id) THEN
            RETURN jsonb_build_object('success', false, 'error', 'cross_ledger_conflict', 'message', '偵測到跨帳本或系統分類識別碼衝突，已拒絕寫入');
        END IF;
    END IF;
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
        updated_at = NOW()
    WHERE categories.ledger_id IS NOT DISTINCT FROM EXCLUDED.ledger_id;

    RETURN jsonb_build_object('success', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_add_category(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_add_category(JSONB) TO authenticated, service_role;

-- 11.1 安全合併清理指定帳本的重複分類（補上成員權限閉環）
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

    IF p_ledger_id = 'ee100000-0000-4000-8000-000000000001'::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'demo_ledger_read_only', 'message', '官方示範帳本分類受保護，不可清理異動');
    END IF;

    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT public.is_ledger_member(p_ledger_id)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '您不是此帳本的成員，無權限清理重複分類');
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_deduplicate_ledger_categories(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_deduplicate_ledger_categories(UUID) TO authenticated, service_role;

-- 12. 安全更新管理員 PIN 碼（僅限帳本管理員，強制 4~8 碼長度驗證，寫入 ledger_secrets bcrypt 雜湊）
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
    SET updated_at = NOW()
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

-- 12.0 安全查詢帳本安全碼設定狀態（僅回傳是否預設碼與位數，絕不外洩明文或雜湊）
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

-- 12.1 雲端驗證管理員安全 PIN 碼專用 RPC（接入防爆破節流，僅回傳 verified 布林值，不外洩密碼本身）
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

-- 13. 安全更新帳本設定 (名稱、唯讀鎖、門禁安全鎖、貨幣、描述)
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

REVOKE ALL ON FUNCTION public.secure_update_ledger(UUID, JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.secure_update_ledger(UUID, JSONB, UUID, TEXT) TO anon, authenticated, service_role;

-- 14. 安全重設或自訂邀請碼（支援可選期限天數與使用次數上限）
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

-- 15. 安全移除成員與關聯資產安全移轉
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
    END IF;

    DELETE FROM public.ledger_members WHERE ledger_id = p_ledger_id AND user_id = p_user_id;
    DELETE FROM public.member_devices WHERE ledger_id = p_ledger_id AND member_id = p_user_id;

    RETURN jsonb_build_object('success', true, 'user_id', p_user_id);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.secure_remove_member(UUID, UUID, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.secure_remove_member(UUID, UUID, UUID, UUID, TEXT) TO anon, authenticated, service_role;

-- 16. 連結當前連線至已認證信箱之通行證 RPC (防分身專用，僅接受 OAuth JWT 或本人已鎖定檔案)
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
    v_is_verified BOOLEAN := FALSE;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '需先建立有效連線後才可核發通行證');
    END IF;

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

    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE auth_email IS NOT NULL
          AND lower(trim(auth_email)) = v_clean_email
          AND is_locked = TRUE
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'profile_not_found', 'message', '找不到受保護的對應 Google 身分');
    END IF;

    v_jwt_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    IF v_jwt_email = v_clean_email THEN
        v_is_verified := TRUE;
    END IF;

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
            'message', '身分驗證未通過：請透過 Google 登入驗證身分'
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

-- 17. 取得使用者已授權之家庭公帳清單 (嚴格僅認已驗證之可信身分來源，禁止外部傳入任意信箱冒領)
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

-- 18. LINE 個人自主訂閱與家庭群組雙軌日報資料表及安全 RPC (20261123)
CREATE TABLE IF NOT EXISTS public.line_user_bindings (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    line_user_id TEXT NOT NULL UNIQUE,
    line_display_name TEXT,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    skip_quiet_day BOOLEAN NOT NULL DEFAULT FALSE,
    bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.line_ledger_subscriptions (
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    ledger_id UUID NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    include_summary BOOLEAN NOT NULL DEFAULT TRUE,
    include_credit_cards BOOLEAN NOT NULL DEFAULT TRUE,
    include_memos BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, ledger_id)
);

CREATE INDEX IF NOT EXISTS idx_line_ledger_subs_ledger
    ON public.line_ledger_subscriptions(ledger_id);

CREATE TABLE IF NOT EXISTS public.line_group_bindings (
    ledger_id UUID PRIMARY KEY REFERENCES public.ledgers(id) ON DELETE CASCADE,
    line_group_id TEXT NOT NULL,
    group_name TEXT,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    skip_quiet_day BOOLEAN NOT NULL DEFAULT FALSE,
    include_credit_cards BOOLEAN NOT NULL DEFAULT FALSE,
    bound_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_line_group_bindings_group_id
    ON public.line_group_bindings(line_group_id);

CREATE TABLE IF NOT EXISTS public.line_bind_tokens (
    code TEXT PRIMARY KEY,
    target_type TEXT NOT NULL CHECK (target_type IN ('user', 'group')),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    ledger_id UUID REFERENCES public.ledgers(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_line_bind_tokens_expires
    ON public.line_bind_tokens(expires_at);

-- 安全原則：刻意不對一般用戶建立公開 Policy，僅允許 service_role (Edge Function / Daily Report) 與受控 SECURITY DEFINER RPC 存取，防止裸露家人 line_user_id 與群組 ID
ALTER TABLE public.line_user_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.line_ledger_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.line_group_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.line_bind_tokens ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.resolve_same_member_ids(p_user_id UUID)
RETURNS UUID[] AS $$
DECLARE
    v_auth_email TEXT;
    v_ids UUID[];
BEGIN
    IF p_user_id IS NULL THEN
        RETURN ARRAY[]::UUID[];
    END IF;

    SELECT lower(trim(auth_email)) INTO v_auth_email
    FROM public.profiles
    WHERE id = p_user_id
    LIMIT 1;

    IF v_auth_email IS NOT NULL
       AND v_auth_email <> ''
       AND position('@' in v_auth_email) > 0
       AND right(v_auth_email, 13) <> '@family.local'
       AND v_auth_email NOT LIKE '%anonymous%'
    THEN
        SELECT COALESCE(array_agg(DISTINCT id), ARRAY[p_user_id]::UUID[])
        INTO v_ids
        FROM public.profiles
        WHERE id = p_user_id
           OR (auth_email IS NOT NULL AND lower(trim(auth_email)) = v_auth_email);
    ELSE
        v_ids := ARRAY[p_user_id]::UUID[];
    END IF;

    RETURN COALESCE(v_ids, ARRAY[p_user_id]::UUID[]);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.resolve_same_member_ids(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_same_member_ids(UUID) TO service_role;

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

    IF coalesce(auth.role(), '') = 'service_role' THEN
        RETURN TRUE;
    END IF;

    IF auth.uid() IS NULL THEN
        RETURN FALSE;
    END IF;

    v_target_ids := public.resolve_same_member_ids(p_target_user_id);
    IF auth.uid() = p_target_user_id OR auth.uid() = ANY(v_target_ids) THEN
        RETURN TRUE;
    END IF;

    v_caller_email := public.get_verified_session_email();
    IF v_caller_email IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = ANY(v_target_ids)
          AND p.auth_email IS NOT NULL
          AND lower(trim(p.auth_email)) = v_caller_email
    ) THEN
        RETURN TRUE;
    END IF;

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

CREATE OR REPLACE FUNCTION public.save_line_group_preferences(
    p_ledger_id UUID,
    p_operator_id UUID,
    p_enabled BOOLEAN DEFAULT NULL,
    p_skip_quiet_day BOOLEAN DEFAULT NULL,
    p_include_credit_cards BOOLEAN DEFAULT NULL,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
BEGIN
    IF NOT public.can_manage_line_group(p_ledger_id, p_operator_id, p_admin_pin) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能調整家庭群組播報設定');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.line_group_bindings WHERE ledger_id = p_ledger_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_bound', 'message', '此帳本尚未綁定家庭 LINE 群組');
    END IF;

    UPDATE public.line_group_bindings
    SET
        enabled = COALESCE(p_enabled, enabled),
        skip_quiet_day = COALESCE(p_skip_quiet_day, skip_quiet_day),
        include_credit_cards = COALESCE(p_include_credit_cards, include_credit_cards),
        updated_at = NOW()
    WHERE ledger_id = p_ledger_id;

    RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'internal_error', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.save_line_group_preferences(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_line_group_preferences(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.unbind_line_group(
    p_ledger_id UUID,
    p_operator_id UUID,
    p_admin_pin TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
BEGIN
    IF NOT public.can_manage_line_group(p_ledger_id, p_operator_id, p_admin_pin) THEN
        RETURN jsonb_build_object('success', false, 'error', 'unauthorized', 'message', '只有帳本管理員才能解除家庭群組綁定');
    END IF;

    DELETE FROM public.line_group_bindings WHERE ledger_id = p_ledger_id;
    DELETE FROM public.line_bind_tokens WHERE ledger_id = p_ledger_id AND target_type = 'group';

    RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'internal_error', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.unbind_line_group(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unbind_line_group(UUID, UUID, TEXT) TO authenticated, service_role;

-- ============================================================================
-- 家庭學校與課後課表系統 (public.ledger_timetables)
-- 合併自 20261218_add_ledger_timetables 與 20261221_timetable_role_permissions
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

-- 判斷「是否為目標帳本成員本人」安全函式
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

-- 行級安全政策 (RLS)：SELECT 維持全家共享，寫刪依管理員/本人分級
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

-- 1. 取得所屬帳本課表清單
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

-- 2. 新增或更新課表（含管理員／本人／其他家人臨時異動分級控管）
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

    IF FOUND AND v_existing.ledger_id <> v_ledger_id THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'unauthorized',
            'message', '無法跨帳本覆寫既有課表資料',
            'id', v_id
        );
    END IF;

    IF NOT FOUND THEN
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

-- 3. 安全刪除課表（僅限帳本管理員）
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

-- 安全加入 Realtime 即時推播 (已存在則自動略過)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.ledger_timetables;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
      WHEN others THEN NULL;
    END;
  END IF;
END $$;

-- 登記版本履歷記錄
INSERT INTO public.schema_migrations (version, description)
VALUES 
    ('00000000_baseline_schema', '系統全量基準綱要 (Initial Schema)'),
    ('20261030_add_push_token_to_member_devices', '為 member_devices 新增 push_token 欄位以支援跨裝置即時推播與小工具背景同步'),
    ('20261030_zero_token_architecture', '零金鑰安全架構、全域 RLS 放行與 14 大核心預存程序'),
    ('20261102_secure_ledger_and_invites_rpc', '零金鑰架構加固：補齊帳本管理、邀請碼與成員維護之 SECURITY DEFINER 預存程序'),
    ('20261105_carrier_account_type', '擴充 payment_accounts 支援網購會員載具卡 (type: carrier)'),
    ('20261108_add_ledger_member_custom_name', '支援家庭成員名冊自訂暱稱與頭像設定'),
    ('20261118_close_anon_door_and_secure_rpc', '封閉未認證提權並加深雙重守護機制'),
    ('20261118_secure_authorized_ledgers_rpc', '強化使用者授權公帳清單查詢安全性'),
    ('20261118_sweethome_read_only_protection', '示範家庭母本雲端唯讀守護'),
    ('20261120_auth_session_links_and_member_dedup', '獨立連線通行證與防成員重複分身純淨守護'),
    ('20261122_add_payment_accounts_issuer_bank', '補齊信用卡發卡機構識別與儲存支援'),
    ('20261122_add_payment_accounts_payment_due_day', '補齊信用卡每月繳款截止日欄位與共用週期支援'),
    ('20261123_add_line_subscriptions', '新增 LINE 個人自主訂閱與家庭群組雙軌日報資料表與安全 RPC'),
    ('20261127_add_recurring_rules_quarterly', '擴充 recurring_rules.frequency 支援每季 (quarterly) 週期帳單'),
    ('20261129_deduplicate_categories_and_guard', '強化記帳分類防重複保護並新增安全無損合併清理重複分類預存程序'),
    ('20261130_phase1_security_hardening', '第一波資料庫安全無痛加固：鎖定幽靈帳本清理與示範帳本 RPC 擋板、移除孤兒帳本保底、收緊內部表公開政策、補齊 auth_provider 約束與全站函式 search_path 防護'),
    ('20261130_phase2_auth_and_rls_hardening', '第二波資料庫安全加固：封堵通行證與授權帳本冒領側門、落實雲端帳本總管總管白名單與成員隔離、收緊邀請碼與成員檔權限及防奪舍觸發器'),
    ('20261130_phase3_rpc_auth_and_pin_hardening', '第三波資料庫安全加固：15 支寫入型 RPC 全面補上成員與管理員權限閉環、保護系統預設分類、限制管理員 PIN 僅管理員可見並新增 verify_admin_pin 雲端驗證'),
    ('20261130_phase4_deep_rls_storage_and_pin_throttle', '第四波精準無痛加固：收緊成員與帳本更新防越權、保護個人檔案與儲存桶寫刪列舉、新增安全碼防暴力破解節流、補齊示範帳本全表唯讀與高頻效能索引'),
    ('20261201_phase5_line_rpc_auth', '第五波 LINE 通知 RPC 權限閉環：新增 can_act_as_line_user 驗證防個人綁定劫持、設定偷看與任意解綁，並全面撤銷 6 支 LINE RPC 之匿名權限'),
    ('20261201_phase6_rate_limit_and_public_revoke', '第六波安全強化：新增管理員安全碼帳本級全域節流、邀請碼防猜測單帳號節流表、補齊全站 SECURITY DEFINER 函式 REVOKE FROM PUBLIC 權限收斂'),
    ('20261201_phase7_throttle_polish', '第七波安全收尾：封堵邀請碼成功查詢重置節流計數繞過，並為安全碼與邀請碼節流表補上索引與過期紀錄抽樣自動清理'),
    ('20261201_phase8_p0_null_guard_and_indexes', '第八波 P0 安全修復：修補三支管理函式 NULL 權限繞過並撤銷匿名執行權、修正門禁鎖 NULL 比較陷阱、補齊示範帳本分帳與墓碑唯讀鎖及 8 個高頻外鍵索引'),
    ('20261201_phase9_profile_demo_guard_and_revoke', '第九波收官：profiles 更新政策排除官方示範帳本防止示範成員遭改名，並撤銷 add_family_member 匿名執行權'),
    ('20261201_phase10_invite_limits_and_uuid_lock', '第十波安全強化：邀請碼支援效期與次數上限控管、老成員重連豁免免扣次數、並關閉陌生人 UUID 旁路'),
    ('20261201_phase11_ledger_secrets_pin_hash', '第十一波商用級安全升級：啟用 pgcrypto 並建立私有表 ledger_secrets 單向雜湊隔離管理員安全碼、清空 ledgers 明文、新增狀態查詢與自動同步觸發器'),
    ('20261209_atomic_secure_update_transaction', '將 secure_update_transaction 重構為單一次原子 UPDATE，避免 Realtime 推播半更新舊狀態'),
    ('20261209_clean_v2_schema_baseline', '乾淨版 v2 基準架構：移除歷史相容欄位與舊版 RPC、補齊欄位並強化示範帳本存在檢查'),
    ('20261218_add_ledger_timetables', '新增家庭學校與課後課表系統資料表 (ledger_timetables)、RLS、Zero-Token 安全預存程序與 Realtime 訂閱支援'),
    ('20261220_transaction_recycle_bin', '擴充 deleted_transactions 快照與操作稽核欄位，升級刪除觸發器與 secure_delete_transaction，並新增還原與快照清理 RPC'),
    ('20261221_timetable_role_permissions', '新增家庭課表角色與本人權限控管（管理員/本人/其他家人臨時異動分級、僅管理員可刪除）')
ON CONFLICT (version) DO UPDATE SET applied_at = NOW();
