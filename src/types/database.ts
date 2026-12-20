export type RoleType = 'owner' | 'admin' | 'member' | 'viewer';
export type TransactionType = 'expense' | 'income' | 'transfer' | 'memo';
export type CategoryType = 'expense' | 'income';

export interface Profile {
  id: string;
  email?: string;
  display_name: string;
  avatar_url?: string;
  custom_name?: string | null; // 帳本專屬自訂暱稱 (覆蓋 display_name)
  custom_avatar?: string | null; // 帳本專屬自訂頭像 (覆蓋 avatar_url)
  role?: RoleType;
  auth_email?: string;
  auth_provider?: 'google' | null;
  is_locked?: boolean;
  mof_barcode?: string; // 財政部手機條碼 (例如 "/ABC+123")
  mof_sync_enabled?: boolean; // 是否啟用雲端發票自動同步
  mof_last_synced_at?: string; // 最後同步時間戳記
}

export interface Ledger {
  id: string;
  name: string;
  description?: string;
  currency: string;
  created_by: string;
  created_at: string;
  updated_at?: string;
  userRole?: RoleType;
  userDisplayName?: string;
  userAvatar?: string;
  is_read_only?: boolean;
  allow_new_members?: boolean;
}

export interface LedgerMember {
  id: string;
  ledger_id: string;
  user_id: string;
  role: RoleType;
  joined_at: string;
  custom_name?: string | null;
  custom_avatar?: string | null;
  profile?: Profile;
}

export interface Category {
  id: string;
  ledger_id?: string;
  name: string;
  icon: string;
  color: string;
  type: CategoryType;
  sort_order: number;
}

export interface TransactionSplit {
  id: string;
  transaction_id: string;
  user_id: string;
  split_amount: number;
  is_settled: boolean;
  settled_at?: string;
  user_name?: string;
}

export type PaymentMethod =
  | 'cash'
  | 'credit_card'
  | 'line_pay'
  | 'px_pay'
  | 'easycard_pay'
  | 'jkopay'
  | 'stored_value'
  | 'transfer'
  | 'google_pay'
  | 'medical_pay'
  | 'dali_pay'
  | 'other'
  | (string & {});

export interface CustomPaymentMethod {
  id: string; // 例如：cash, credit_card, line_pay, px_pay, easycard_pay, jkopay, stored_value, transfer 或 UUID
  ledger_id?: string;
  name: string; // 例如：全支付, 悠遊付, 街口支付, 現金, 信用卡
  icon: string; // 例如：🔵, 🩵, 🟣, 💵, 💳, 🚌, 🏦
  color: string; // 識別色 (十六進位色碼)
  type?: 'cash' | 'credit_card' | 'e_wallet' | 'stored_value' | 'bank' | 'other';
  supports_credit_card?: boolean; // 是否支援綁定信用卡扣款（如 LINE Pay、全支付、街口、Apple Pay）
  is_enabled: boolean; // 是否啟用/顯示於記帳選單（使用者可隨時隱藏不常用的）
  is_system?: boolean; // 是否為系統預設項目（預設不可刪除，但可自由停用/隱藏與調整順序）
  sort_order: number;
  created_at?: string;
}

export type AccountType = 'credit_card' | 'stored_value' | 'cash' | 'bank' | 'carrier' | 'other';

export interface PaymentAccount {
  id: string;
  ledger_id: string;
  name: string; // 例如：富邦 Costco 卡, 國泰 CUBE 卡, 爸爸悠遊卡
  type: AccountType; // 'credit_card' | 'stored_value' | 'cash' | 'bank' | 'other'
  user_id?: string; // 持卡人 / 歸屬成員 ID
  last_four_digits?: string; // 末四碼 (如 8829)
  card_number?: string; // 完整卡號 (悠遊卡/一卡通可填 10~16 碼，供官網查帳與一鍵複製)
  billing_cycle_date?: number; // 信用卡結帳日 (每月 1~31 號)
  payment_due_day?: number | null; // 信用卡繳款截止日 (每月 1~31 號，選填；留空時預設結帳日 + 20 天)
  issuer_bank?: string | null; // 發卡銀行/機構識別（例如：國泰世華銀行、台北富邦銀行），用於同銀行歸戶與帳單共享
  balance: number; // 儲值卡/帳戶餘額 (悠遊卡使用)
  color?: string; // 卡片識別色
  icon?: string; // 卡片圖示 (如 🚌, 💳)
  sort_order: number;
  created_at: string;
  updated_at?: string;
}

export interface Transaction {
  id: string;
  ledger_id: string;
  creator_id: string;
  category_id: string;
  amount: number;
  type: TransactionType;
  paid_by: string;
  transacted_at: string;
  merchant?: string; // 店家 / 付款對象 (例如：全聯、好市多、中油...)
  payment_method?: PaymentMethod; // 付款方式：cash | credit_card | line_pay | stored_value | transfer
  account_id?: string; // 具體卡片或儲值帳戶 ID
  is_reconciled?: boolean; // 信用卡對帳：是否已核對/已核銷
  note?: string;
  reminder_date?: string; // 選填生活記事提醒日期 (YYYY-MM-DD)
  reminder_calendar?: 'solar' | 'lunar'; // 提醒曆法基準：'solar' (國曆) | 'lunar' (農曆)
  reminder_repeat?: 'once' | 'weekly' | 'biweekly' | 'monthly' | 'lunar_1_15' | 'lunar_2_16' | 'yearly'; // 提醒重複週期
  reminder_target?: 'family' | 'personal'; // 提醒對象範圍：'family' (全家提醒，預設) | 'personal' (個人專屬)
  reminder_relay?: boolean; // 是否開啟「隨子項目日期自動接力提醒」（預設 false，固定提醒不被子項目覆蓋）
  reminder_relay_offset?: number; // 接力模式單則提醒時機覆寫（undefined=跟隨設定頁預設, 0=僅當天, -1=提前1天+當天, -3=提前3天+當天）
  is_pinned?: boolean; // 生活記事置頂標記 (跨月常駐於首頁與待辦榜首)
  completed_by?: string; // 完成此待辦事項的家庭成員 ID (Profile ID)
  completed_at?: string; // 辦妥此待辦事項的精確時間戳記 (ISO 8601)
  completion_note?: string; // 辦妥此待辦事項的補充說明 / 回報備註
  linked_transaction_id?: string; // 連動之交易 ID (記事連動之支出 ID，或支出反向關聯之記事 ID)
  invoice_number?: string; // 統一發票號碼 (例如 "AB-12345678")
  invoice_period?: string; // 統一發票所屬開獎期別 (例如 "2026-10")
  invoice_random_code?: string; // 電子發票隨機碼 (4碼)
  invoice_status?: 'pending' | 'won' | 'missed' | 'claimed'; // 對獎狀態：待開獎 | 已中獎 | 未中獎 | 已領獎
  invoice_prize_amount?: number; // 中獎金額 (如 200, 1000)
  invoice_prize_name?: string; // 中獎獎項 (如 "六獎", "特別獎")
  invoice_sync_status?: 'manual' | 'matched_cloud' | 'cloud_imported'; // 發票同步來源：手動記帳 | 雲端自動媒合升級 | 雲端全新匯入
  cloud_synced_at?: string; // 雲端同步完成時間 (ISO 8601)
  cloud_reviewed_at?: string; // 雲端發票已核對完成時間 (ISO 8601)
  invoice_dismissed_dup_ids?: string[]; // 透過發票標籤跨裝置同步之「已確認不是同一筆」對象交易 ID 清單
  invoice_items?: { name: string; quantity: number; unit_price: number; amount: number }[]; // 發票品項細項清單
  cloud_carrier_name?: string; // 來源載具卡片名稱 (例如 "智市民卡 (悠遊卡)")
  image_url?: string;
  is_settled: boolean;
  created_at: string;
  updated_at?: string;
  category?: Category;
  payer_profile?: Profile;
  payment_account?: PaymentAccount;
  splits?: TransactionSplit[];
}

export interface LedgerInvite {
  id: string;
  ledger_id: string;
  invite_code: string;
  created_by: string;
  expires_at: string;
  max_uses: number;
  used_count: number;
  created_at: string;
  updated_at?: string;
}

export type RecurringFrequency = 'monthly' | 'bimonthly' | 'quarterly' | 'yearly';
export type RecurringAmountType = 'fixed' | 'variable';

export interface RecurringRule {
  id: string;
  ledger_id: string;
  name: string; // 例如：台灣電力公司 電費、中華電信 手機費、大樓管理費
  amount_type: RecurringAmountType; // 'fixed' (固定金額) | 'variable' (浮動金額如水電瓦斯)
  default_amount: number; // 固定金額或浮動預估參考值
  category_id: string; // 分類 ID
  merchant?: string; // 付款對象/機構 (如：台灣電力公司、中華電信)
  paid_by: string; // 預設付款家庭成員 UUID
  payment_method: PaymentMethod; // 付款方式
  account_id?: string; // 扣款卡片/帳戶 ID
  frequency: RecurringFrequency; // 週期：'monthly' (每月) | 'bimonthly' (雙月) | 'quarterly' (季) | 'yearly' (年)
  due_day: number; // 扣款日 / 帳單日 (1~31)
  bimonthly_start_month?: 1 | 2; // 雙月繳之出帳月份：1 (1,3,5,7,9,11月) 或 2 (2,4,6,8,10,12月)
  is_active: boolean; // 是否啟用
  last_recorded_period?: string; // 最後已記帳之週期標籤 (例如 "2026-10")，避免重複入帳
  note?: string; // 備註
  // 📦 分期付款支援欄位
  is_installment?: boolean; // 是否為分期付款 (例如：手機分期、家電、機車、保費分期)
  total_installments?: number; // 總期數 (例如 12)
  current_installment?: number; // 當前進行中 / 下一期應繳期數 (1-indexed，例如 3 代表第 3 期)
  installment_start_period?: string; // 分期首期年月，格式 "YYYY-MM" (例如 "2026-10")
  created_at: string;
  updated_at: string;
}

export interface MemberDevice {
  id: string;
  ledger_id: string;
  member_id: string;
  device_id: string;
  device_name: string;
  platform: 'ios' | 'android' | 'web';
  app_version?: string;
  push_token?: string;
  last_active_at: string;
  created_at: string;
  updated_at?: string;
}

export interface LedgerBudget {
  id?: string;
  ledger_id: string;
  is_enabled: boolean; // 是否啟用預算控管
  monthly_total: number; // 月度總預算 (例如 45000)
  alert_threshold: number; // 預警門檻百分比 (例如 80)
  category_budgets: Record<string, number>; // 各分類上限，Key 為 category_id，Value 為預算金額
  member_budgets?: Record<string, number>; // 成員個人獨立預算，Key 為 member_id，Value 為個人每月額度
  updated_at?: string;
}

export interface CloudInvoiceItem {
  invoiceNumber: string; // 發票號碼 (例如 "EF-21608064")
  invoiceDate: string; // 交易日期 "YYYY-MM-DD"
  invoiceTime?: string; // 交易時間 "HH:mm:ss"
  sellerName: string; // 營業人名稱 (例如 "全家便利商店忠孝店")
  sellerTaxId?: string; // 賣方統編 (8碼)
  amount: number; // 發票總金額
  carrierType?: string; // 載具類別代碼 (例如 "1K0001" 悠遊卡, "2G0001" 信用卡, "3J0002" 手機條碼)
  carrierName?: string; // 載具名稱 (例如 "手機條碼", "悠遊卡", "一卡通", "信用卡", "跨境電商電子郵件載具")
  carrierNo?: string; // 載具顯碼或卡號 (悠遊卡16碼或信用卡末4碼)
  randomCode?: string; // 4 碼防偽隨機碼
  items?: {
    name: string;
    quantity: number;
    unit_price: number;
    amount: number;
  }[];
}

export interface CarrierRule {
  id: string;
  ledger_id: string;
  carrier_no: string; // 載具代碼 (如 16729177, mattyu09@gmail.com, 201103507225)
  carrier_name?: string; // 載具名稱 (如 【蝦皮購物】載具, 跨境電商PSN, MOMO購物)
  user_id: string; // 歸屬成員 ID (如雅媽)
  account_id?: string; // 選填：預設扣款卡片 (如國泰 CUBE 卡)
  created_at: string;
  updated_at?: string;
}

// ----------------------------------------------------------------------------
// 🎒 家庭學校與課後課表系統 (Timetable & Family Schedule)
// ----------------------------------------------------------------------------

export type TimetableMode = 'school' | 'schedule';
export type TimetablePreset =
  | 'junior_high'
  | 'high_school'
  | 'elementary'
  | 'university'
  | 'adult_schedule';
export type TimetableDayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface TimetablePeriodSlot {
  key: string; // 例如 'early', '1'..'10'
  label: string; // 例如 '早自習', '第1節'..'第8節'
  startTime: string; // 'HH:mm'
  endTime: string; // 'HH:mm'
}

export interface TimetableSchoolCell {
  subject: string;
  teacher?: string;
  room?: string;
  note?: string;
}

export type TimetablePickupMode = 'member' | 'self' | 'none';

export interface TimetableAfterSchoolEvent {
  id: string;
  day: TimetableDayKey;
  title: string;
  startTime: string; // 'HH:mm'
  endTime?: string; // 'HH:mm'
  location?: string;
  pickupMode: TimetablePickupMode;
  pickupMemberId?: string;
  bringItems?: string[];
  needsDinnerFee?: boolean;
  note?: string;
}

export interface TimetableSubjectRule {
  id: string;
  keyword: string; // 比對科目關鍵字，如 '體育', '游泳', '音樂', '實驗'
  badge: string; // 例如 '👕 穿運動服'
  isOutfit?: boolean;
}

export interface TimetableExamCountdown {
  id: string;
  title: string; // 例如 '國中教育會考' 或 '第三次段考'
  date: string; // 'YYYY-MM-DD'
}

export interface TimetableDayOverride {
  id: string;
  date: string; // 'YYYY-MM-DD'
  note: string; // 例如 '第8節停課'、'模擬考提早放學'
  dismissalTimeOverride?: string; // 'HH:mm'
  pickupMemberIdOverride?: string; // 臨時改派接送人
  extraBringItems?: string[];
}

export interface TimetableDailyDismissal {
  time?: string; // 'HH:mm'
  label?: string; // 例如 '含第8節', '半天', '晚自習'
}

export interface LedgerTimetable {
  id: string;
  ledger_id: string;
  member_id: string; // 關聯家庭成員 ID
  title: string; // 例如 '115上 · 國三衝刺課表'
  mode: TimetableMode; // 'school' 學校節次＋課後 | 'schedule' 純時段運動進修
  preset?: TimetablePreset;
  is_archived: boolean;
  show_weekend?: boolean;
  sort_order: number;
  periods: TimetablePeriodSlot[];
  school_grid: Partial<Record<TimetableDayKey, Record<string, TimetableSchoolCell>>>;
  daily_dismissal?: Partial<Record<TimetableDayKey, TimetableDailyDismissal>>;
  after_school_events: TimetableAfterSchoolEvent[];
  subject_rules: TimetableSubjectRule[];
  exam_countdowns?: TimetableExamCountdown[];
  day_overrides?: TimetableDayOverride[];
  created_at: string;
  updated_at?: string;
}

export type DeleteTransactionSource = 'manual' | 'duplicate_merge' | 'offline_sync';

export interface DeletedTransactionRecord {
  id: string;
  ledger_id: string;
  deleted_at: string;
  snapshot?: Partial<Transaction> | null;
  splits_snapshot?: TransactionSplit[] | null;
  deleted_by?: string | null;
  deleted_by_name?: string | null;
  delete_source?: DeleteTransactionSource | string | null;
}
