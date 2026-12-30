import {
  Category,
  Profile,
  Ledger,
  RecurringRule,
  Transaction,
  PaymentAccount,
  LedgerTimetable,
  DeletedTransactionRecord,
} from '../types/database';
import { getInvoicePeriodKey, getLatestDrawnPeriodKey } from '../lib/invoice';
import { getOfficialLotteryDraws } from '../lib/lottery';
import {
  buildPeriodsForPreset,
  buildDefaultSubjectRulesForPreset,
  formatLocalYmd,
} from '../lib/timetable';
import { appendRecurringCheckInLog } from '../lib/memo';
import { DEMO_LEDGER_ID } from './ledgerDefaults';

export const SWEETHOME_LEDGER_ID = 'ee100000-0000-4000-8000-000000000001';
export const SWEETHOME_SCHOOL_MEETING_MEMO_ID = 'ee400000-0000-4000-8000-000000000027';
export const SWEETHOME_VOTE_MEMO_ID = 'ee400000-0000-4000-8000-000000000033';
export const SWEETHOME_RELAY_MEMO_ID = 'ee400000-0000-4000-8000-000000000036';
export const SWEETHOME_LUNAR_RECURRING_MEMO_ID = 'ee400000-0000-4000-8000-000000000038';
export const SWEETHOME_WEEKLY_RECURRING_MEMO_ID = 'ee400000-0000-4000-8000-000000000039';
export const SWEETHOME_PERSONAL_MEMO_ID = 'ee400000-0000-4000-8000-000000000040';
export const SWEETHOME_SCHOLARSHIP_MEMO_ID = 'ee400000-0000-4000-8000-000000000041';
export const SWEETHOME_FAMILY_NOTICE_MEMO_ID = 'ee400000-0000-4000-8000-000000000042';
export const SWEETHOME_DELETED_TX_ID = 'ee400000-0000-4000-8000-000000000091';
export const SWEETHOME_KID3_TIMETABLE_ID = 'ee600000-0000-4000-8000-000000000001';
export const SWEETHOME_KID1_TIMETABLE_ID = 'ee600000-0000-4000-8000-000000000002';
export const SWEETHOME_INVITE_CODE = 'SWEETHOME';

export const SWEETHOME_CATEGORY_IDS = {
  food: 'ee300000-0000-4000-8000-000000000001',
  grocery: 'ee300000-0000-4000-8000-000000000002',
  utility: 'ee300000-0000-4000-8000-000000000003',
  transport: 'ee300000-0000-4000-8000-000000000004',
  entertainment: 'ee300000-0000-4000-8000-000000000005',
  medical: 'ee300000-0000-4000-8000-000000000006',
  education: 'ee300000-0000-4000-8000-000000000007',
  clothing: 'ee300000-0000-4000-8000-000000000008',
  tech: 'ee300000-0000-4000-8000-000000000009',
  finance: 'ee300000-0000-4000-8000-000000000014',
  gift: 'ee300000-0000-4000-8000-000000000015',
  salary: 'ee300000-0000-4000-8000-000000000010',
  investment: 'ee300000-0000-4000-8000-000000000011',
  allowance: 'ee300000-0000-4000-8000-000000000012',
  memo: 'ee300000-0000-4000-8000-000000000013',
} as const;

// 判斷是否為示範體驗帳本 (包含舊 DEMO 與新 SWEETHOME)
export const isDemoLedgerId = (id?: string | null): boolean => {
  if (!id) return false;
  return (
    id === 'demo-ledger-id' ||
    id === DEMO_LEDGER_ID ||
    id === SWEETHOME_LEDGER_ID ||
    id.toLowerCase().includes('sweethome')
  );
};

export const normalizeDemoLedgerName = (ledgerId: string | null | undefined, name: string): string => {
  if (!isDemoLedgerId(ledgerId)) return name;
  const cleaned = (name || '').replace(/\s*\(SWEETHOME\)/i, '').trim();
  return cleaned || SWEETHOME_LEDGER.name;
};

export const SWEETHOME_MEMBERS: Profile[] = [
  { id: 'ee200000-0000-4000-8000-000000000001', display_name: '智爸 (爸爸)', avatar_url: '👨', role: 'owner' },
  { id: 'ee200000-0000-4000-8000-000000000002', display_name: '瑩媽 (媽媽)', avatar_url: '👩', role: 'member' },
  { id: 'ee200000-0000-4000-8000-000000000003', display_name: '洋洋 (哥哥)', avatar_url: '👦', role: 'member' },
  { id: 'ee200000-0000-4000-8000-000000000004', display_name: '豆豆 (妹妹)', avatar_url: '👧', role: 'member' },
];

/**
 * 將示範帳本的成員清單嚴格過濾並正規化為 SWEETHOME 官方 4 位成員，
 * 剔除任何外部帳號或跨帳本洩漏成員，同時保留本機玩家已自訂的暱稱與頭像。
 */
export const sanitizeSweethomeMembers = (rawMembers?: Profile[] | null): Profile[] => {
  const validSource = Array.isArray(rawMembers) ? rawMembers : [];
  return SWEETHOME_MEMBERS.map((dm) => {
    const matched = validSource.find((m) => m && m.id === dm.id);
    if (!matched) return { ...dm };
    const cleanName = typeof matched.display_name === 'string' ? matched.display_name.trim() : '';
    const cleanAvatar = typeof matched.avatar_url === 'string' ? matched.avatar_url.trim() : '';
    return {
      ...dm,
      display_name: cleanName || dm.display_name,
      avatar_url: cleanAvatar || dm.avatar_url,
    };
  });
};

export const SWEETHOME_LEDGER: Ledger = {
  id: SWEETHOME_LEDGER_ID,
  name: '💖 甜心示範家庭',
  description: '甜心記帳本官方標準示範家庭帳本（體驗試玩專用）',
  currency: 'TWD',
  created_by: SWEETHOME_MEMBERS[0].id,
  created_at: new Date().toISOString(),
};

export const SWEETHOME_CATEGORIES: Category[] = [
  { id: 'ee300000-0000-4000-8000-000000000001', ledger_id: SWEETHOME_LEDGER_ID, name: '餐飲伙食', icon: '🍲', color: '#EF4444', type: 'expense', sort_order: 1 },
  { id: 'ee300000-0000-4000-8000-000000000002', ledger_id: SWEETHOME_LEDGER_ID, name: '生鮮超市', icon: '🛒', color: '#F59E0B', type: 'expense', sort_order: 2 },
  { id: 'ee300000-0000-4000-8000-000000000003', ledger_id: SWEETHOME_LEDGER_ID, name: '居家水電', icon: '💡', color: '#3B82F6', type: 'expense', sort_order: 3 },
  { id: 'ee300000-0000-4000-8000-000000000004', ledger_id: SWEETHOME_LEDGER_ID, name: '交通出行', icon: '🚗', color: '#10B981', type: 'expense', sort_order: 4 },
  { id: 'ee300000-0000-4000-8000-000000000005', ledger_id: SWEETHOME_LEDGER_ID, name: '休閒娛樂', icon: '🎬', color: '#8B5CF6', type: 'expense', sort_order: 5 },
  { id: 'ee300000-0000-4000-8000-000000000006', ledger_id: SWEETHOME_LEDGER_ID, name: '醫療保健', icon: '💊', color: '#EC4899', type: 'expense', sort_order: 6 },
  { id: 'ee300000-0000-4000-8000-000000000007', ledger_id: SWEETHOME_LEDGER_ID, name: '育兒教育', icon: '👶', color: '#06B6D4', type: 'expense', sort_order: 7 },
  { id: 'ee300000-0000-4000-8000-000000000008', ledger_id: SWEETHOME_LEDGER_ID, name: '衣飾美容', icon: '👕', color: '#8B5CF6', type: 'expense', sort_order: 8 },
  { id: 'ee300000-0000-4000-8000-000000000009', ledger_id: SWEETHOME_LEDGER_ID, name: '數位３Ｃ', icon: '💻', color: '#6B7280', type: 'expense', sort_order: 9 },
  { id: 'ee300000-0000-4000-8000-000000000014', ledger_id: SWEETHOME_LEDGER_ID, name: '金融稅保', icon: '🛡️', color: '#475569', type: 'expense', sort_order: 10 },
  { id: 'ee300000-0000-4000-8000-000000000015', ledger_id: SWEETHOME_LEDGER_ID, name: '人情其他', icon: '🎁', color: '#D97706', type: 'expense', sort_order: 11 },
  { id: 'ee300000-0000-4000-8000-000000000010', ledger_id: SWEETHOME_LEDGER_ID, name: '薪資收入', icon: '💰', color: '#059669', type: 'income', sort_order: 12 },
  { id: 'ee300000-0000-4000-8000-000000000011', ledger_id: SWEETHOME_LEDGER_ID, name: '投資理財', icon: '📈', color: '#2563EB', type: 'income', sort_order: 13 },
  { id: 'ee300000-0000-4000-8000-000000000012', ledger_id: SWEETHOME_LEDGER_ID, name: '零用錢', icon: '💵', color: '#10B981', type: 'income', sort_order: 14 },
  { id: 'ee300000-0000-4000-8000-000000000013', ledger_id: SWEETHOME_LEDGER_ID, name: '生活備忘', icon: '📌', color: '#8B5CF6', type: 'expense', sort_order: 16 },
];

export const SWEETHOME_ACCOUNTS: PaymentAccount[] = [
  {
    id: 'ee500000-0000-4000-8000-000000000001',
    ledger_id: SWEETHOME_LEDGER_ID,
    name: '智爸現金皮夾',
    type: 'cash',
    balance: 3500,
    user_id: 'ee200000-0000-4000-8000-000000000001',
    color: '#10B981',
    icon: '💵',
    sort_order: 1,
    created_at: new Date().toISOString(),
  },
  {
    id: 'ee500000-0000-4000-8000-000000000002',
    ledger_id: SWEETHOME_LEDGER_ID,
    name: '富邦家庭公帳',
    type: 'bank',
    balance: 128000,
    user_id: undefined,
    color: '#3B82F6',
    icon: '🏦',
    sort_order: 2,
    created_at: new Date().toISOString(),
  },
  {
    id: 'ee500000-0000-4000-8000-000000000003',
    ledger_id: SWEETHOME_LEDGER_ID,
    name: '國泰世華 CUBE 卡',
    type: 'credit_card',
    balance: -12450,
    user_id: 'ee200000-0000-4000-8000-000000000001',
    billing_cycle_date: 15,
    color: '#059669',
    icon: '💳',
    sort_order: 3,
    created_at: new Date().toISOString(),
  },
  {
    id: 'ee500000-0000-4000-8000-000000000004',
    ledger_id: SWEETHOME_LEDGER_ID,
    name: '台新玫瑰卡',
    type: 'credit_card',
    balance: -4890,
    user_id: 'ee200000-0000-4000-8000-000000000002',
    billing_cycle_date: 20,
    color: '#EC4899',
    icon: '💳',
    sort_order: 4,
    created_at: new Date().toISOString(),
  },
  {
    id: 'ee500000-0000-4000-8000-000000000005',
    ledger_id: SWEETHOME_LEDGER_ID,
    name: '洋洋學生悠遊卡',
    type: 'stored_value',
    balance: 751,
    user_id: 'ee200000-0000-4000-8000-000000000003',
    card_number: '1234567890',
    color: '#F59E0B',
    icon: '🚌',
    sort_order: 5,
    created_at: new Date().toISOString(),
  },
  {
    id: 'ee500000-0000-4000-8000-000000000006',
    ledger_id: SWEETHOME_LEDGER_ID,
    name: '豆豆存錢筒',
    type: 'cash',
    balance: 155,
    user_id: 'ee200000-0000-4000-8000-000000000004',
    color: '#8B5CF6',
    icon: '🪙',
    sort_order: 6,
    created_at: new Date().toISOString(),
  },
];

export const getSweethomeInitialTransactions = (): Transaction[] => {
  const now = new Date();
  const txBaseTime = now.getTime();
  const todayYmd = formatLocalYmd(now);
  const nextWeekDate = new Date(txBaseTime + 7 * 86400000);
  const nextWeekYmd = formatLocalYmd(nextWeekDate);
  const personalDueYmd = formatLocalYmd(new Date(txBaseTime + 2 * 86400000));
  const currPeriodKey = getInvoicePeriodKey(now).periodKey;
  const latestDrawn = getLatestDrawnPeriodKey(now);

  // 預計算農曆初一十五拜拜近期打卡履歷（30 天前、15 天前）
  const lunar30Date = new Date(txBaseTime - 30 * 86400000);
  const lunar15Date = new Date(txBaseTime - 15 * 86400000);
  const lunar30Ymd = formatLocalYmd(lunar30Date);
  const lunar15Ymd = formatLocalYmd(lunar15Date);
  let lunarCheckInLog = appendRecurringCheckInLog('', {
    dateYmd: lunar30Ymd,
    memberName: '智爸',
    periodYmd: lunar30Ymd,
    note: '買了蘋果與香蕉，土地公香油錢 $100',
  });
  lunarCheckInLog = appendRecurringCheckInLog(lunarCheckInLog, {
    dateYmd: lunar15Ymd,
    memberName: '瑩媽',
    periodYmd: lunar15Ymd,
    note: '水果與發財金已拜妥求平安',
  });

  // 預計算國曆每週藥盒整理近期打卡履歷（21 天前、14 天前、7 天前）
  const weekly21Date = new Date(txBaseTime - 21 * 86400000);
  const weekly14Date = new Date(txBaseTime - 14 * 86400000);
  const weekly7Date = new Date(txBaseTime - 7 * 86400000);
  const weekly21Ymd = formatLocalYmd(weekly21Date);
  const weekly14Ymd = formatLocalYmd(weekly14Date);
  const weekly7Ymd = formatLocalYmd(weekly7Date);
  let weeklyCheckInLog = appendRecurringCheckInLog('', {
    dateYmd: weekly21Ymd,
    memberName: '智爸',
    periodYmd: weekly21Ymd,
    note: '已補齊 7 天份降血壓藥',
  });
  weeklyCheckInLog = appendRecurringCheckInLog(weeklyCheckInLog, {
    dateYmd: weekly14Ymd,
    memberName: '瑩媽',
    periodYmd: weekly14Ymd,
    note: '順便核對本週早晚血壓正常',
  });
  weeklyCheckInLog = appendRecurringCheckInLog(weeklyCheckInLog, {
    dateYmd: weekly7Ymd,
    memberName: '智爸',
    periodYmd: weekly7Ymd,
    note: '藥量充足，剩餘庫存約 2 週',
  });

  // 取得最新已開獎期別之官方獎號，動態提取頭獎末三碼（六獎 200 元中獎組）
  const draws = getOfficialLotteryDraws();
  const drawData = draws[latestDrawn.periodKey];
  const firstPrize = drawData?.firstPrizes?.[0] || '54348835';
  const winningLast3 = firstPrize.slice(-3);
  const winningInvoiceNumber = `HQ-74291${winningLast3}`;

  // 動態推算該中獎發票之消費日期：設定於該已開獎雙月期第二個月 15 日，確保真實處於兌領效期內
  const [dYearStr, dMonthStr] = latestDrawn.periodKey.split('-');
  const dYear = parseInt(dYearStr, 10);
  const dMonth = parseInt(dMonthStr, 10);
  const wonTransactedDate = new Date(dYear, dMonth - 1, 15, 8, 30);

  // 動態推算慢箋多期接力日期（以今天為基準，第 2 次為今天到期、第 3 次為 4 週後、回診看診為 8 週後）
  const rocYear = now.getFullYear() - 1911;
  const d2Str = `${rocYear}/${now.getMonth() + 1}/${now.getDate()}`;
  const d3Date = new Date(txBaseTime + 28 * 86400000);
  const d3RocYear = d3Date.getFullYear() - 1911;
  const d3Str = `${d3RocYear}/${d3Date.getMonth() + 1}/${d3Date.getDate()}`;
  const finalClinicDate = new Date(txBaseTime + 56 * 86400000);
  const finalRocYear = finalClinicDate.getFullYear() - 1911;
  const finalStr = `${finalRocYear}/${finalClinicDate.getMonth() + 1}/${finalClinicDate.getDate()}`;

  return [
    {
      id: 'ee400000-0000-4000-8000-000000000001',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 85,
      merchant: '7-11 統一超商',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[0].id,
      invoice_number: winningInvoiceNumber,
      invoice_period: latestDrawn.periodKey,
      invoice_random_code: '8888',
      invoice_status: 'won',
      invoice_prize_amount: 200,
      invoice_prize_name: '六獎',
      note: `☕ 大杯美式咖啡＋鮪魚蛋沙拉三明治 [🧾 ${winningInvoiceNumber}|${latestDrawn.periodKey}|8888|won|200|六獎]`,
      transacted_at: wonTransactedDate.toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: wonTransactedDate.toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000002',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 3850,
      merchant: '好市多 Costco',
      category_id: SWEETHOME_CATEGORY_IDS.grocery,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[2].id,
      invoice_number: 'HQ-89214532',
      invoice_period: currPeriodKey,
      invoice_status: 'pending',
      note: `全脂鮮奶 2 瓶、牛排牛肉片、三層厚抽取衛生紙 [🧾 HQ-89214532|${currPeriodKey}|1234|pending|0|]`,
      transacted_at: new Date(txBaseTime - 3600000 * 26).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 26).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000003',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'expense',
      amount: 680,
      merchant: '全聯福利中心',
      category_id: SWEETHOME_CATEGORY_IDS.grocery,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[3].id,
      invoice_number: 'HQ-55124098',
      invoice_period: currPeriodKey,
      invoice_status: 'pending',
      note: `【🎁 福利點 折抵 $50 · 原價 $730】晚餐食材：有機高麗菜、去骨雞胸肉、雞蛋、豆腐 [🧾 HQ-55124098|${currPeriodKey}|5678|pending|0|]`,
      transacted_at: new Date(txBaseTime - 3600000 * 30).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 30).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000004',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 1200,
      merchant: '台灣中油直營站',
      category_id: SWEETHOME_CATEGORY_IDS.transport,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[2].id,
      invoice_number: 'HQ-67812903',
      invoice_period: currPeriodKey,
      invoice_status: 'pending',
      note: `家庭休旅車 95 無鉛汽油加滿 [🧾 HQ-67812903|${currPeriodKey}|9999|pending|0|]`,
      transacted_at: new Date(txBaseTime - 3600000 * 48).toISOString(),
      is_settled: false,
      is_reconciled: true,
      created_at: new Date(txBaseTime - 3600000 * 48).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000005',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 2480,
      merchant: '金色三麥啤酒餐廳',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'transfer',
      account_id: SWEETHOME_ACCOUNTS[1].id,
      note: '週五全家歡聚家庭晚餐＋招牌椒麻雞',
      transacted_at: new Date(txBaseTime - 3600000 * 60).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 60).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000006',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'income',
      amount: 72000,
      merchant: '公司薪轉戶',
      category_id: SWEETHOME_CATEGORY_IDS.salary,
      payment_method: 'transfer',
      account_id: SWEETHOME_ACCOUNTS[1].id,
      note: '智爸 本月正式薪資入帳（已扣勞健保）',
      transacted_at: new Date(txBaseTime - 3600000 * 72).toISOString(),
      is_settled: true,
      is_reconciled: true,
      created_at: new Date(txBaseTime - 3600000 * 72).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000007',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'income',
      amount: 15000,
      merchant: '出版社合作',
      category_id: SWEETHOME_CATEGORY_IDS.salary,
      payment_method: 'transfer',
      account_id: SWEETHOME_ACCOUNTS[1].id,
      note: '瑩媽 自由接案圖文插畫稿費入帳',
      transacted_at: new Date(txBaseTime - 3600000 * 80).toISOString(),
      is_settled: true,
      is_reconciled: true,
      created_at: new Date(txBaseTime - 3600000 * 80).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000008',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 500,
      merchant: '洋洋學生悠遊卡加值',
      category_id: SWEETHOME_CATEGORY_IDS.transport,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[0].id,
      note: '智爸 現金皮夾 轉帳加值到洋洋學生悠遊卡',
      transacted_at: new Date(txBaseTime - 3600000 * 90).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 90).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000009',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[2].id,
      paid_by: SWEETHOME_MEMBERS[2].id,
      type: 'expense',
      amount: 35,
      merchant: '台北捷運',
      category_id: SWEETHOME_CATEGORY_IDS.transport,
      payment_method: 'stored_value',
      account_id: SWEETHOME_ACCOUNTS[4].id,
      note: '洋洋放學搭乘捷運淡水信義線',
      transacted_at: new Date(txBaseTime - 3600000 * 15).toISOString(),
      is_settled: true,
      is_reconciled: true,
      created_at: new Date(txBaseTime - 3600000 * 15).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000010',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[2].id,
      paid_by: SWEETHOME_MEMBERS[2].id,
      type: 'expense',
      amount: 55,
      merchant: '全家便利商店',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'stored_value',
      account_id: SWEETHOME_ACCOUNTS[4].id,
      note: '放學課後點心：低糖豆漿＋茶葉蛋 2 顆 [🧾 HQ-12349876|11309|4321|pending|0|]',
      transacted_at: new Date(txBaseTime - 3600000 * 18).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 18).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000011',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[3].id,
      paid_by: SWEETHOME_MEMBERS[3].id,
      type: 'expense',
      amount: 120,
      merchant: '文具王國',
      category_id: SWEETHOME_CATEGORY_IDS.education,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[5].id,
      note: '豆豆用自己的零用錢撲滿買 24 色粉蠟筆',
      transacted_at: new Date(txBaseTime - 3600000 * 40).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 40).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000012',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'expense',
      amount: 1590,
      merchant: 'UNIQLO 門市',
      category_id: SWEETHOME_CATEGORY_IDS.clothing,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[3].id,
      note: '換季採買：洋洋發熱衣 2 件、豆豆保暖刷毛褲',
      transacted_at: new Date(txBaseTime - 3600000 * 55).toISOString(),
      is_settled: false,
      is_reconciled: true,
      created_at: new Date(txBaseTime - 3600000 * 55).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000013',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 850,
      merchant: '大樹連鎖藥局',
      category_id: SWEETHOME_CATEGORY_IDS.medical,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[0].id,
      note: '全家常備補給品：兒童維他命滴劑＋家庭綜合感冒藥水',
      transacted_at: new Date(txBaseTime - 3600000 * 85).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 85).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000014',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 60,
      merchant: '市府地下停車場',
      category_id: SWEETHOME_CATEGORY_IDS.transport,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[0].id,
      note: '週末親子館停車費 2 小時',
      transacted_at: new Date(txBaseTime - 3600000 * 95).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 95).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000015',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 165,
      merchant: '早安美而美',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[0].id,
      note: '全家週六早午餐：豬排蛋餅、蘿蔔糕加蛋、溫紅茶 2 杯',
      transacted_at: new Date(txBaseTime - 3600000 * 105).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 105).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000016',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'expense',
      amount: 4500,
      merchant: '長頸鹿英語補習班',
      category_id: SWEETHOME_CATEGORY_IDS.education,
      payment_method: 'transfer',
      account_id: SWEETHOME_ACCOUNTS[1].id,
      note: '洋洋本期英語會話與課輔月費',
      transacted_at: new Date(txBaseTime - 3600000 * 120).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 120).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000017',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 420,
      merchant: '威秀影城',
      category_id: SWEETHOME_CATEGORY_IDS.entertainment,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[2].id,
      note: '帶洋洋與豆豆看週末動畫電影《腦筋急轉彎 2》',
      transacted_at: new Date(txBaseTime - 3600000 * 135).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 135).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000018',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'expense',
      amount: 320,
      merchant: '50嵐 飲料店',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'line_pay',
      account_id: SWEETHOME_ACCOUNTS[3].id,
      note: '露營採買路上請朋友喝四季春珍波椰 4 杯',
      transacted_at: new Date(txBaseTime - 3600000 * 145).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 145).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000019',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 980,
      merchant: '特力屋 B&Q',
      category_id: SWEETHOME_CATEGORY_IDS.utility,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[2].id,
      note: '居家修繕：浴室防滑條、LED 省電燈泡 4 顆組',
      transacted_at: new Date(txBaseTime - 3600000 * 160).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 160).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000020',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 520,
      merchant: '蝦皮拍賣',
      category_id: SWEETHOME_CATEGORY_IDS.tech,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[2].id,
      note: 'Type-C 快充編織充電線 2 條組',
      transacted_at: new Date(txBaseTime - 3600000 * 170).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 170).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000021',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'expense',
      amount: 250,
      merchant: '屈臣氏',
      category_id: SWEETHOME_CATEGORY_IDS.medical,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[3].id,
      note: '戶外防蚊噴霧液＋草本保濕洗手乳',
      transacted_at: new Date(txBaseTime - 3600000 * 180).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 180).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000022',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'income',
      amount: 3200,
      merchant: '元大高股息 0056',
      category_id: SWEETHOME_CATEGORY_IDS.investment,
      payment_method: 'transfer',
      account_id: SWEETHOME_ACCOUNTS[1].id,
      note: '本季 ETF 0056 現金股利配息入帳',
      transacted_at: new Date(txBaseTime - 3600000 * 200).toISOString(),
      is_settled: true,
      is_reconciled: true,
      created_at: new Date(txBaseTime - 3600000 * 200).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000023',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 150,
      merchant: '清心福全',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[0].id,
      note: '烏龍綠茶 2 杯＋布丁奶茶 1 杯',
      transacted_at: new Date(txBaseTime - 3600000 * 210).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 210).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000024',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'expense',
      amount: 890,
      merchant: '誠品生活書店',
      category_id: SWEETHOME_CATEGORY_IDS.education,
      payment_method: 'credit_card',
      account_id: SWEETHOME_ACCOUNTS[3].id,
      note: '洋洋科學小百科童書＋豆豆立體翻翻繪本',
      transacted_at: new Date(txBaseTime - 3600000 * 220).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 220).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000025',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 45,
      merchant: 'OK 便利商店',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[0].id,
      note: '礦泉水與洋芋片零嘴',
      transacted_at: new Date(txBaseTime - 3600000 * 230).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 230).toISOString(),
    },
    // 五大記事協作看板與共享生活備忘錄範例
    {
      id: 'ee400000-0000-4000-8000-000000000031',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '🧋 宵夜點餐',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🧋 點餐開團] 週末宵夜開源社香雞排\n店家：開源社香雞排\n截止時間：21:30 (可修改時間)\n大家直接點右上方【＋我也要】快速報單！\n- [ ] 智爸：香雞排 (小辣 切塊) $65\n- [ ] 瑩媽：四季豆＋甜不辣 (椒鹽多) $75\n- [ ] 洋洋：無骨鹽酥雞 (不辣) $60 (智爸：要加九層塔嗎？)\n- [ ] 豆豆：甘梅薯條 (梅粉分開) $40',
      transacted_at: new Date(txBaseTime - 3600000 * 1).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 1).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000032',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'memo',
      amount: 0,
      merchant: '🧹 家事挑戰',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🧹 家事懸賞] 週末大掃除零用錢任務榜\n任務主題：週末大掃除零用錢挑戰\n孩子完成後打勾，爸媽點擊【💰 核發零用錢】一鍵分流入帳！\n- [x] 洋洋：吸客廳地板＋擦餐桌 $50\n- [x] 豆豆：幫忙摺衣服＋收玩具 $30\n- [ ] 待認領：幫忙倒垃圾與分類回收 $30\n- [ ] 待認領：刷洗前陽台與澆花 $50',
      transacted_at: new Date(txBaseTime - 3600000 * 2).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 2).toISOString(),
    },
    {
      id: SWEETHOME_VOTE_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'memo',
      amount: 0,
      merchant: '🗳️ 家庭投票',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🗳️ 家庭投票] 週日家庭聚餐吃哪間？\n議題：週日家庭聚餐吃哪間？\n大家點擊下方選項【👍 +1 投票】，拍板後可一鍵轉點餐開團！\n- [ ] 鼎泰豐小籠包（智爸、瑩媽 +2）（瑩媽：想吃排骨蛋炒飯！）\n- [ ] 藏壽司抽扭蛋（洋洋、豆豆 +2）（洋洋：我想抽扭蛋～）\n- [ ] 海底撈火鍋（瑩媽 +1）',
      transacted_at: new Date(txBaseTime - 3600000 * 3).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 3).toISOString(),
    },
    {
      id: SWEETHOME_FAMILY_NOTICE_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'memo',
      amount: 0,
      merchant: '📢 家庭留言',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[📢 家庭留言]\n🚨 重要留言\n🎯 對象：智爸、洋洋\n今晚媽媽臨時加班晚點回家，晚餐大家外食自理，備用鑰匙放在玄關鞋櫃上喔！\n- [ ] 確認已收到（洋洋：收到，我帶弟弟吃八方雲集！）',
      transacted_at: new Date(txBaseTime - 1800000).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 1800000).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000026',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '🛒 好市多採買',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🛒 採買清單] 週末好市多生鮮與家庭補貨\n賣場：好市多 Costco\n大家直接點右上方【＋我要買】追加補貨，或進【🛒 推車看板】邊逛邊勾！\n- [x] 瑩媽：防蚊液與草本貼片 $299\n- [x] 洋洋：草莓夾心可頌麵包 $198\n- [ ] 智爸：頂級無骨牛小排 (2盒) $1280 (瑩媽：挑油花均勻一點的)\n- [ ] 智爸：金色三麥精釀啤酒 (6罐) $450\n- [ ] 瑩媽：買鮮奶 (科克蘭雙瓶裝) $269\n- [ ] 智爸：三層抽取式衛生紙 (1串) $389',
      transacted_at: new Date(txBaseTime - 3600000 * 5).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 5).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000034',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '📦 包裹與湊單',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[📦 包裹代領] 超商待領包裹與蝦皮湊免運\n平台/超商：7-11 甜心門市 & 蝦皮\n大家直接點右上方【＋加湊/代領】登記末三碼或湊單商品！\n- [x] 瑩媽：7-11 包裹代領 (末三碼 889・已付款) $0\n- [ ] 智爸：7-11 貨到付款包裹 (末三碼 312) $490 (智爸：下班順路幫領感謝！)\n- [ ] 洋洋：蝦皮湊免運 - 國中數學講義 $220',
      transacted_at: new Date(txBaseTime - 3600000 * 6).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 6).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000035',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'memo',
      amount: 0,
      merchant: '🏠 家中缺貨待補',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🏠 家中缺貨] 日常消耗品待補貨 (可在推車看板一鍵匯入！)\n- [ ] 抽取式廚房紙巾 1 串\n- [ ] 兒童含氟牙膏 2 條',
      transacted_at: new Date(txBaseTime - 3600000 * 7).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 7).toISOString(),
    },
    {
      id: SWEETHOME_RELAY_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: `remind:${todayYmd}|tgt:family|relay:1`,
      reminder_target: 'family',
      reminder_relay: true,
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: `[💊 慢箋接力] 阿公心臟內科看診與慢箋 (${finalStr}早28號看診)\n- [ ] ${d2Str}第2次慢箋 (台大醫院·今天到期)\n- [ ] ${d3Str}第3次慢箋 (大樹藥局領藥)\n醫療院所：台大醫院心臟內科\n領藥號碼：慢性病連續處方箋第 2 次 (共 3 次)\n💡 試玩接力：點擊上方「第2次慢箋」打勾辦妥，系統將自動智慧接力排入第 3 次領藥提醒！`,
      transacted_at: new Date(txBaseTime - 3600000 * 8).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 8).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000037',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '💌 迎賓留言板',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[💌 訪客留言] SWEETHOME 迎賓交流板與許願池 #訪客留言\n歡迎來到甜心記帳本示範家庭！本則記事已公開至全台示範看板。\n大家可直接在下方留言交流，或點擊頂部【＋記一筆】發布新留言！\n- [ ] 試用心得回饋 (台北小智: 介面好清爽，五大協作看板超實用！) (台中林小姐: 點餐大字報單在櫃檯超讚 👍)\n- [ ] 新功能許願池 (高雄阿豪: 希望增加更多圖示與主題色) (官方接待員: 收到！已排入設計開發排程囉 🚀)',
      transacted_at: new Date(txBaseTime - 3600000 * 9).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 9).toISOString(),
    },
    {
      id: SWEETHOME_LUNAR_RECURRING_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'memo',
      amount: 0,
      merchant: '🏮 土地公拜拜',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🏮 土地公拜拜] 農曆初一十五祈福水果與金紙\n地點：社區福德宮土地公廟\n準備物品：三色當季水果、土地公發財金一盒\n提醒：每月農曆初一、十五向土地公祈福求平安（已自動換算國曆對應日期，辦妥後同一張卡原地推進下期）。\n- [ ] 瑩媽：早市採買新鮮水果 $150\n- [ ] 智爸：金紙店準備發財金一份 $100',
      transacted_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
      reminder_date: todayYmd,
      reminder_calendar: 'lunar',
      reminder_repeat: 'lunar_1_15',
      completed_by: SWEETHOME_MEMBERS[1].id,
      completed_at: lunar15Date.toISOString(),
      completion_note: lunarCheckInLog,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
    },
    {
      id: SWEETHOME_WEEKLY_RECURRING_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '🩺 每週藥盒整理',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🩺 健康用藥] 每週日裝填阿公一週藥盒與核對血壓紀錄\n固定週期：每週重複提醒，辦妥打卡後同一張卡原地推進下週不洗版！\n- [ ] 核對早晚慢箋藥量並補齊 7 天分裝藥盒\n- [ ] 記錄本週居家血壓與脈搏變化\n💡 試玩打卡：點擊「辦妥打卡」體驗原地推進下期、檢視近期打卡履歷與撤銷／略過！',
      transacted_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
      reminder_date: todayYmd,
      reminder_calendar: 'solar',
      reminder_repeat: 'weekly',
      completed_by: SWEETHOME_MEMBERS[0].id,
      completed_at: weekly7Date.toISOString(),
      completion_note: weeklyCheckInLog,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
    },
    {
      id: SWEETHOME_PERSONAL_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '💼 汽車定期保養',
      reminder_target: 'personal',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[💼 重要備忘] 預約休旅車 5 萬公里定期保養與輪胎對調\n地點：原廠服務中心（已約本週六上午 09:30）\n🔒 個人專屬提醒：僅「智爸」本人可見，切換成其他家人視角會自動隱藏，生活行事曆「我的／全家」也能清楚區隔！\n- [ ] 攜帶行照與原廠保養手冊\n- [ ] 檢查雨刷膠條與冷氣濾網',
      transacted_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
      reminder_date: personalDueYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
    },
    {
      id: SWEETHOME_SCHOLARSHIP_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '🏆 段考獎學金',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🏆 獎學金懸賞] 第三次段考成績獎學金榜\n主題：第三次段考獎學金（洋洋、豆豆加油！）\n孩子登錄成績後，爸媽核對打勾點【💰 核發零用錢】一鍵轉帳獎勵！\n- [x] 洋洋：數學段考 96 分 (達 90+ 門檻) $100\n- [x] 豆豆：英文段考 100 分 (滿分獎勵) $100\n- [ ] 待認領：洋洋 班排前三名衝刺獎 $500\n- [ ] 待認領：豆豆 自然科 95 分以上 $100',
      transacted_at: new Date(txBaseTime - 3600000 * 4).toISOString(),
      reminder_date: todayYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 4).toISOString(),
    },
    {
      id: SWEETHOME_SCHOOL_MEETING_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'memo',
      amount: 0,
      merchant: '🏫 國小親師座談會',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[🎒 學校親子] 下週四豆豆國小親師座談會\n時間：週四晚上 19:00～20:30\n地點：四年二班教室\n提醒：智爸下班順路接豆豆，瑩媽負責帶聯絡簿與簽到資料。',
      transacted_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
      reminder_date: nextWeekYmd,
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 10).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000028',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '✨ 體驗帳本秘訣',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORY_IDS.memo,
      note: '[💡 靈感筆記] 甜心記帳本體驗小秘訣 (歡迎試玩！)\n- [x] 點擊頂部任務條，把「智爸」換成您自己的名字！\n- [x] 點擊發票對獎，看那張中了 200 元的幸運發票。\n- [ ] 試玩置頂的「點餐開團、家事懸賞、家庭投票」五大協作看板！\n- [ ] 試著新增一筆咖啡消費，體驗極速記帳手感。\n- [ ] 試玩所有變更僅存於本機，隨時可一鍵還原！',
      transacted_at: new Date(txBaseTime - 3600000 * 20).toISOString(),
      is_settled: false,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 20).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000029',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[3].id,
      paid_by: SWEETHOME_MEMBERS[3].id,
      type: 'income',
      amount: 100,
      merchant: '阿公給的獎勵金',
      category_id: SWEETHOME_CATEGORY_IDS.allowance,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[5].id,
      note: '豆豆幫忙收玩具，阿公獎勵投進存錢筒',
      transacted_at: new Date(txBaseTime - 3600000 * 48).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 48).toISOString(),
    },
    {
      id: 'ee400000-0000-4000-8000-000000000030',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[3].id,
      paid_by: SWEETHOME_MEMBERS[3].id,
      type: 'expense',
      amount: 25,
      merchant: '美芝城早餐店',
      category_id: SWEETHOME_CATEGORY_IDS.food,
      payment_method: 'cash',
      account_id: SWEETHOME_ACCOUNTS[5].id,
      note: '豆豆放學買小美香草冰淇淋',
      transacted_at: new Date(txBaseTime - 3600000 * 12).toISOString(),
      is_settled: true,
      is_reconciled: false,
      created_at: new Date(txBaseTime - 3600000 * 12).toISOString(),
    },
  ];
};

export const getSweethomeRecurringRules = (): RecurringRule[] => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const powerDueDateObj = new Date(now.getTime() + 3 * 86400000);
  const powerDueDay = powerDueDateObj.getDate();
  const powerDueMonth = powerDueDateObj.getMonth() + 1;
  // 雙月出帳判定：若 3 天後為單數月則設為 1，雙數月則設為 2，確保該帳單精準列入當期待繳
  const powerStartMonth: 1 | 2 = powerDueMonth % 2 === 1 ? 1 : 2;

  const netDueDateObj = new Date(now.getTime() + 7 * 86400000);
  const netDueDay = netDueDateObj.getDate();

  // 動態推算分期首期年月：設定為當前月份前 2 個月，使當月剛好進入「第 3/12 期」
  const instStartDate = new Date(year, month - 2, 1);
  const instStartPeriod = `${instStartDate.getFullYear()}-${String(instStartDate.getMonth() + 1).padStart(2, '0')}`;

  return [
    {
      id: 'ee600000-0000-4000-8000-000000000001',
      ledger_id: SWEETHOME_LEDGER_ID,
      name: '台電家庭電費',
      default_amount: 2340,
      merchant: '台灣電力公司',
      paid_by: SWEETHOME_MEMBERS[0].id,
      payment_method: 'transfer',
      category_id: SWEETHOME_CATEGORY_IDS.utility,
      account_id: SWEETHOME_ACCOUNTS[1].id,
      frequency: 'bimonthly',
      bimonthly_start_month: powerStartMonth,
      due_day: powerDueDay,
      is_active: true,
      amount_type: 'fixed',
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    },
    {
      id: 'ee600000-0000-4000-8000-000000000002',
      ledger_id: SWEETHOME_LEDGER_ID,
      name: '中華電信光世代 500M',
      default_amount: 1099,
      merchant: '中華電信',
      paid_by: SWEETHOME_MEMBERS[0].id,
      payment_method: 'credit_card',
      category_id: SWEETHOME_CATEGORY_IDS.tech,
      account_id: SWEETHOME_ACCOUNTS[2].id,
      frequency: 'monthly',
      due_day: netDueDay,
      is_active: true,
      amount_type: 'fixed',
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    },
    {
      id: 'ee600000-0000-4000-8000-000000000003',
      ledger_id: SWEETHOME_LEDGER_ID,
      name: '台北自來水費',
      default_amount: 480,
      merchant: '台北自來水事業處',
      paid_by: SWEETHOME_MEMBERS[1].id,
      payment_method: 'transfer',
      category_id: SWEETHOME_CATEGORY_IDS.utility,
      account_id: SWEETHOME_ACCOUNTS[1].id,
      frequency: 'bimonthly',
      due_day: 25,
      is_active: true,
      amount_type: 'variable',
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    },
    {
      id: 'ee600000-0000-4000-8000-000000000004',
      ledger_id: SWEETHOME_LEDGER_ID,
      name: 'Netflix 高級方案 4K',
      default_amount: 390,
      merchant: 'Netflix',
      paid_by: SWEETHOME_MEMBERS[1].id,
      payment_method: 'credit_card',
      category_id: SWEETHOME_CATEGORY_IDS.entertainment,
      account_id: SWEETHOME_ACCOUNTS[3].id,
      frequency: 'monthly',
      due_day: 18,
      is_active: true,
      amount_type: 'fixed',
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    },
    {
      id: 'ee600000-0000-4000-8000-000000000005',
      ledger_id: SWEETHOME_LEDGER_ID,
      name: 'Dyson 智慧涼暖空氣清淨機 (12 期)',
      default_amount: 2890,
      merchant: 'Dyson 官方直營',
      paid_by: SWEETHOME_MEMBERS[0].id,
      payment_method: 'credit_card',
      category_id: SWEETHOME_CATEGORY_IDS.tech,
      account_id: SWEETHOME_ACCOUNTS[2].id,
      frequency: 'monthly',
      due_day: 15,
      is_active: true,
      amount_type: 'fixed',
      is_installment: true,
      total_installments: 12,
      current_installment: 3,
      installment_start_period: instStartPeriod,
      note: '客廳清淨冷暖氣機，每期 NT$ 2,890 (共 12 期，國泰世華 CUBE 卡自動分期扣繳)',
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    },
  ];
};

/**
 * 判斷是否為缺乏子檢核項目 (- [ ] / - [x]) 之舊版慢箋純文字示範記事
 */
export const isLegacyDemoRelayMemo = (tx?: { id?: string; note?: string | null } | null): boolean => {
  if (!tx || tx.id !== SWEETHOME_RELAY_MEMO_ID) return false;
  return !/^\s*[-*]\s*\[[ xX]\]/m.test(tx.note || '');
};

/**
 * 將本機快取中舊版純文字慢箋記事無痛升級為最新多期接力清單版本，
 * 若使用者已包含子項目或試玩進度 (- [ ] / - [x]) 則嚴格保留不覆蓋。
 */
export const upgradeLegacyDemoRelayMemo = <T extends { id?: string; note?: string | null }>(
  txs: T[],
  freshDemoTxs: Transaction[] = getSweethomeInitialTransactions()
): T[] => {
  if (!Array.isArray(txs) || txs.length === 0) return txs;
  const freshRelay = freshDemoTxs.find((t) => t.id === SWEETHOME_RELAY_MEMO_ID);
  if (!freshRelay) return txs;

  let changed = false;
  const next = txs.map((t) => {
    if (isLegacyDemoRelayMemo(t)) {
      changed = true;
      return { ...t, ...freshRelay } as T;
    }
    return t;
  });
  return changed ? next : txs;
};

/**
 * 判斷該示範帳本記事是否為允許跨裝置公開同步的全台訪客留言板項目
 */
export const isDemoPublicVisitorMemo = (tx?: {
  note?: string | null;
  merchant?: string | null;
  is_demo_public?: boolean;
} | null): boolean => {
  if (!tx) return false;
  if (tx.is_demo_public) return true;
  if (typeof tx.note === 'string' && tx.note.includes('#訪客留言')) return true;
  if (typeof tx.merchant === 'string' && tx.merchant.startsWith('💌')) return true;
  return false;
};

/**
 * 判斷是否為缺少計票標記 (+N) 之舊版家庭投票示範記事
 */
export const isLegacyDemoVoteMemo = (tx?: { id?: string; note?: string | null } | null): boolean => {
  if (!tx || tx.id !== SWEETHOME_VOTE_MEMO_ID) return false;
  const note = tx.note || '';
  const optionLines = note
    .split('\n')
    .filter((line) => /^\s*[-*]?\s*\[[ xX✓]\]/.test(line));
  const hasLegacyOption = optionLines.some((line) => /\(\s*智爸、瑩媽\s*\)/.test(line));
  const hasCountedOption = optionLines.some((line) => /[（(][^）)]*\+\d+\s*(?:票)?\s*[）)]/.test(line));
  return hasLegacyOption && !hasCountedOption;
};

/**
 * 將本機快取中舊版無計票標記的示範家庭投票升級為最新標準計票格式，
 * 若使用者已包含 +N 計票或試玩進度則嚴格保留不覆蓋。
 */
export const upgradeLegacyDemoVoteMemo = <T extends { id?: string; note?: string | null }>(
  txs: T[],
  freshDemoTxs: Transaction[] = getSweethomeInitialTransactions()
): T[] => {
  if (!Array.isArray(txs) || txs.length === 0) return txs;
  const freshVote = freshDemoTxs.find((t) => t.id === SWEETHOME_VOTE_MEMO_ID);
  if (!freshVote) return txs;

  let changed = false;
  const next = txs.map((t) => {
    if (isLegacyDemoVoteMemo(t)) {
      changed = true;
      return { ...t, ...freshVote } as T;
    }
    return t;
  });
  return changed ? next : txs;
};

/**
 * SWEETHOME 官方示範家庭課表（含國三衝刺課表、國小四年級課表、家長每週運動課表）
 */
export const getSweethomeTimetables = (): LedgerTimetable[] => {
  const now = new Date();
  const todayYmd = formatLocalYmd(now);
  const examDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 148);
  const quizDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 12);
  const elementaryExamDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 20);
  const nowIso = now.toISOString();

  const dadId = 'ee200000-0000-4000-8000-000000000001';
  const momId = 'ee200000-0000-4000-8000-000000000002';
  const kid3Id = 'ee200000-0000-4000-8000-000000000003';
  const kid1Id = 'ee200000-0000-4000-8000-000000000004';

  const jhPeriods = buildPeriodsForPreset('junior_high');
  const elemPeriods = buildPeriodsForPreset('elementary');

  return [
    {
      id: SWEETHOME_KID3_TIMETABLE_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      member_id: kid3Id,
      title: '115上 · 國三衝刺課表',
      mode: 'school',
      preset: 'junior_high',
      is_archived: false,
      show_weekend: true,
      sort_order: 1,
      periods: jhPeriods,
      school_grid: {
        mon: {
          early: { subject: '班會晨考' },
          '1': { subject: '國文', teacher: '王老師' },
          '2': { subject: '英文', teacher: '陳老師' },
          '3': { subject: '數學', teacher: '張老師' },
          '4': { subject: '理化實驗', teacher: '林老師', room: '理化實驗室' },
          '5': { subject: '歷史' },
          '6': { subject: '體育', room: '大操場' },
          '7': { subject: '公民' },
          '8': { subject: '數學輔導', teacher: '張老師' },
        },
        tue: {
          early: { subject: '英聽早讀' },
          '1': { subject: '數學', teacher: '張老師' },
          '2': { subject: '國文', teacher: '王老師' },
          '3': { subject: '地理' },
          '4': { subject: '英文', teacher: '陳老師' },
          '5': { subject: '理化', teacher: '林老師' },
          '6': { subject: '音樂', room: '音樂教室' },
          '7': { subject: '資訊', room: '電腦教室' },
          '8': { subject: '英文輔導', teacher: '陳老師' },
        },
        wed: {
          early: { subject: '國文小考' },
          '1': { subject: '理化', teacher: '林老師' },
          '2': { subject: '數學', teacher: '張老師' },
          '3': { subject: '體育', room: '大操場' },
          '4': { subject: '國文', teacher: '王老師' },
          '5': { subject: '生物複習' },
          '6': { subject: '輔導' },
          '7': { subject: '自習' },
          '8': { subject: '理化輔導', teacher: '林老師' },
        },
        thu: {
          early: { subject: '數學晨測' },
          '1': { subject: '英文', teacher: '陳老師' },
          '2': { subject: '歷史' },
          '3': { subject: '理化實驗', teacher: '林老師', room: '理化實驗室' },
          '4': { subject: '國文', teacher: '王老師' },
          '5': { subject: '數學', teacher: '張老師' },
          '6': { subject: '美術', room: '美術教室' },
          '7': { subject: '地理' },
          '8': { subject: '國文輔導', teacher: '王老師' },
        },
        fri: {
          early: { subject: '全科模考' },
          '1': { subject: '數學', teacher: '張老師' },
          '2': { subject: '英文', teacher: '陳老師' },
          '3': { subject: '國文', teacher: '王老師' },
          '4': { subject: '公民' },
          '5': { subject: '地球科學' },
          '6': { subject: '社團' },
          '7': { subject: '自習' },
          '8': { subject: '數學輔導', teacher: '張老師' },
        },
      },
      after_school_events: [
        {
          id: 'ee610000-0000-4000-8000-000000000001',
          day: 'mon',
          title: '數學會考衝刺班',
          startTime: '18:30',
          endTime: '21:15',
          location: '陳立數學',
          pickupMode: 'member',
          pickupMemberId: dadId,
          bringItems: ['數學講義'],
          needsDinnerFee: true,
        },
        {
          id: 'ee610000-0000-4000-8000-000000000002',
          day: 'tue',
          title: '學校晚自習',
          startTime: '18:00',
          endTime: '20:30',
          location: '九年一班教室',
          pickupMode: 'member',
          pickupMemberId: momId,
          needsDinnerFee: true,
        },
        {
          id: 'ee610000-0000-4000-8000-000000000003',
          day: 'wed',
          title: '自然理化加強班',
          startTime: '18:30',
          endTime: '21:00',
          location: '拓人教室',
          pickupMode: 'member',
          pickupMemberId: dadId,
          bringItems: ['理化筆記本'],
          needsDinnerFee: true,
        },
        {
          id: 'ee610000-0000-4000-8000-000000000004',
          day: 'thu',
          title: '學校晚自習',
          startTime: '18:00',
          endTime: '20:30',
          location: '圖書館自習室',
          pickupMode: 'member',
          pickupMemberId: momId,
          needsDinnerFee: true,
        },
        {
          id: 'ee610000-0000-4000-8000-000000000005',
          day: 'fri',
          title: '英文寫作模擬考',
          startTime: '18:30',
          endTime: '21:00',
          location: '飛哥英文',
          pickupMode: 'member',
          pickupMemberId: dadId,
          needsDinnerFee: true,
        },
        {
          id: 'ee610000-0000-4000-8000-000000000006',
          day: 'sat',
          title: '會考全真模擬衝刺班',
          startTime: '09:00',
          endTime: '12:30',
          location: '補習班大教室',
          pickupMode: 'self',
          bringItems: ['2B鉛筆與橡皮擦'],
        },
      ],
      subject_rules: buildDefaultSubjectRulesForPreset('junior_high'),
      exam_countdowns: [
        {
          id: 'ee620000-0000-4000-8000-000000000001',
          title: '國中教育會考',
          date: formatLocalYmd(examDate),
        },
        {
          id: 'ee620000-0000-4000-8000-000000000002',
          title: '第三次段考',
          date: formatLocalYmd(quizDate),
        },
      ],
      day_overrides: [
        {
          id: 'ee630000-0000-4000-8000-000000000001',
          date: todayYmd,
          note: '記得帶 100 元訂班上合購晚餐便當',
          extraBringItems: ['訂晚餐 100 元'],
        },
      ],
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: SWEETHOME_KID1_TIMETABLE_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      member_id: kid1Id,
      title: '115上 · 國小四年級課表',
      mode: 'school',
      preset: 'elementary',
      is_archived: false,
      show_weekend: false,
      sort_order: 2,
      periods: elemPeriods,
      school_grid: {
        mon: {
          '1': { subject: '國語', teacher: '黃老師' },
          '2': { subject: '數學', teacher: '黃老師' },
          '3': { subject: '英語', teacher: 'Amy 老師', room: '英語教室' },
          '4': { subject: '自然', teacher: '許老師', room: '自然教室' },
          '5': { subject: '體育', room: '大操場' },
          '6': { subject: '美勞', room: '美勞教室' },
          '7': { subject: '美勞', room: '美勞教室' },
        },
        tue: {
          '1': { subject: '數學', teacher: '黃老師' },
          '2': { subject: '國語', teacher: '黃老師' },
          '3': { subject: '社會' },
          '4': { subject: '音樂', teacher: '周老師', room: '音樂教室' },
          '5': { subject: '本土語' },
          '6': { subject: '綜合' },
          '7': { subject: '健康' },
        },
        wed: {
          '1': { subject: '國語', teacher: '黃老師' },
          '2': { subject: '國語', teacher: '黃老師' },
          '3': { subject: '自然', teacher: '許老師', room: '自然教室' },
          '4': { subject: '自然', teacher: '許老師', room: '自然教室' },
        },
        thu: {
          '1': { subject: '英語', teacher: 'Amy 老師', room: '英語教室' },
          '2': { subject: '數學', teacher: '黃老師' },
          '3': { subject: '國語', teacher: '黃老師' },
          '4': { subject: '體育', room: '大操場' },
          '5': { subject: '社會' },
          '6': { subject: '資訊', room: '電腦教室' },
          '7': { subject: '綜合' },
        },
        fri: {
          '1': { subject: '數學', teacher: '黃老師' },
          '2': { subject: '國語', teacher: '黃老師' },
          '3': { subject: '社會' },
          '4': { subject: '英語', teacher: 'Amy 老師', room: '英語教室' },
          '5': { subject: '音樂', teacher: '周老師', room: '音樂教室' },
          '6': { subject: '綜合' },
          '7': { subject: '閱讀' },
        },
      },
      after_school_events: [
        {
          id: 'ee610000-0000-4000-8000-000000000011',
          day: 'mon',
          title: '佳音美語進階班',
          startTime: '17:30',
          endTime: '19:30',
          location: '站前分校',
          pickupMode: 'member',
          pickupMemberId: momId,
          bringItems: ['英語課本與聯絡簿'],
        },
        {
          id: 'ee610000-0000-4000-8000-000000000014',
          day: 'tue',
          title: '學校桌球社',
          startTime: '16:10',
          endTime: '17:30',
          location: '活動中心',
          pickupMode: 'member',
          pickupMemberId: dadId,
          bringItems: ['桌球拍與水壺'],
        },
        {
          id: 'ee610000-0000-4000-8000-000000000012',
          day: 'wed',
          title: '鋼琴一對一練習',
          startTime: '16:30',
          endTime: '17:30',
          location: '雅音教室',
          pickupMode: 'member',
          pickupMemberId: momId,
          bringItems: ['鋼琴檢定譜'],
        },
        {
          id: 'ee610000-0000-4000-8000-000000000013',
          day: 'thu',
          title: '佳音美語進階班',
          startTime: '17:30',
          endTime: '19:30',
          location: '站前分校',
          pickupMode: 'member',
          pickupMemberId: dadId,
          bringItems: ['英語課本與聯絡簿'],
        },
      ],
      subject_rules: buildDefaultSubjectRulesForPreset('elementary'),
      exam_countdowns: [
        {
          id: 'ee620000-0000-4000-8000-000000000011',
          title: '國小期末考',
          date: formatLocalYmd(elementaryExamDate),
        },
      ],
      day_overrides: [],
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'ee600000-0000-4000-8000-000000000003',
      ledger_id: SWEETHOME_LEDGER_ID,
      member_id: dadId,
      title: '爸爸每週運動排程',
      mode: 'schedule',
      preset: 'adult_schedule',
      is_archived: false,
      show_weekend: true,
      sort_order: 3,
      periods: [],
      school_grid: {},
      after_school_events: [
        {
          id: 'ee610000-0000-4000-8000-000000000021',
          day: 'tue',
          title: '健身房核心重訓',
          startTime: '19:30',
          endTime: '20:45',
          location: '國民運動中心',
          pickupMode: 'none',
          bringItems: ['運動鞋、毛巾、水壺'],
        },
        {
          id: 'ee610000-0000-4000-8000-000000000022',
          day: 'thu',
          title: '社區羽球社團',
          startTime: '20:00',
          endTime: '21:30',
          location: '活動中心羽球場',
          pickupMode: 'none',
          bringItems: ['羽球拍、替換上衣'],
        },
        {
          id: 'ee610000-0000-4000-8000-000000000023',
          day: 'sun',
          title: '親子慢跑與伸展',
          startTime: '08:00',
          endTime: '09:30',
          location: '河濱公園',
          pickupMode: 'none',
        },
      ],
      subject_rules: [],
      exam_countdowns: [],
      day_overrides: [],
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];
};

/**
 * SWEETHOME 官方示範交易回收桶初始快照（預載 1 筆 2 小時前手動誤刪之悠遊卡消費，供體驗一鍵還原）
 */
export const getSweethomeInitialDeletedTransactions = (): DeletedTransactionRecord[] => {
  const now = Date.now();
  const deletedAtIso = new Date(now - 2 * 3600000).toISOString();
  const transactedAtIso = new Date(now - 6 * 3600000).toISOString();

  return [
    {
      id: SWEETHOME_DELETED_TX_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      deleted_at: deletedAtIso,
      deleted_by: SWEETHOME_MEMBERS[0].id,
      deleted_by_name: '智爸 (爸爸)',
      delete_source: 'manual_delete',
      snapshot: {
        id: SWEETHOME_DELETED_TX_ID,
        ledger_id: SWEETHOME_LEDGER_ID,
        creator_id: SWEETHOME_MEMBERS[0].id,
        paid_by: SWEETHOME_MEMBERS[2].id,
        type: 'expense',
        amount: 65,
        merchant: '路易莎咖啡',
        category_id: SWEETHOME_CATEGORY_IDS.food,
        payment_method: 'stored_value',
        account_id: SWEETHOME_ACCOUNTS[4].id,
        note: '洋洋補習前買紅茶拿鐵與烤腿排吐司（示範誤刪：一鍵還原會同步回復悠遊卡餘額）',
        transacted_at: transactedAtIso,
        is_settled: true,
        is_reconciled: false,
        created_at: transactedAtIso,
      },
    },
  ];
};

/**
 * 非破壞式升級本機快取中的舊版 SWEETHOME 示範交易：
 * 1. 升級舊版慢箋純文字記事與缺少 +N 計票的家庭投票
 * 2. 修復過去分類陣列索引錯位的官方範例交易（薪資／配息／獎勵金／全部記事）
 * 3. 為未辦妥且尚無打卡履歷的土地公拜拜 (0038) 補齊初始履歷
 * 4. 將未辦妥的舊版幼稚園座談會 (0027) 更新為國小親師座談會
 */
export const upgradeLegacyDemoTransactions = <T extends Transaction>(
  txs: T[],
  freshDemoTxs: Transaction[] = getSweethomeInitialTransactions()
): T[] => {
  if (!Array.isArray(txs) || txs.length === 0) return txs;

  let working = upgradeLegacyDemoVoteMemo(
    upgradeLegacyDemoRelayMemo(txs, freshDemoTxs),
    freshDemoTxs
  );
  const freshLunar = freshDemoTxs.find((t) => t.id === SWEETHOME_LUNAR_RECURRING_MEMO_ID);
  const freshMeeting = freshDemoTxs.find((t) => t.id === SWEETHOME_SCHOOL_MEETING_MEMO_ID);

  let changed = working !== txs;

  const next = working.map((t) => {
    if (!t || !t.id) return t;
    let updated = t;
    let itemChanged = false;

    // 1. 分類索引錯位自動修復
    if (
      (t.id === 'ee400000-0000-4000-8000-000000000006' || t.id === 'ee400000-0000-4000-8000-000000000007') &&
      t.category_id === SWEETHOME_CATEGORY_IDS.finance
    ) {
      updated = { ...updated, category_id: SWEETHOME_CATEGORY_IDS.salary };
      itemChanged = true;
    } else if (
      t.id === 'ee400000-0000-4000-8000-000000000022' &&
      t.category_id === SWEETHOME_CATEGORY_IDS.gift
    ) {
      updated = { ...updated, category_id: SWEETHOME_CATEGORY_IDS.investment };
      itemChanged = true;
    } else if (
      t.id === 'ee400000-0000-4000-8000-000000000029' &&
      t.category_id === SWEETHOME_CATEGORY_IDS.salary
    ) {
      updated = { ...updated, category_id: SWEETHOME_CATEGORY_IDS.allowance };
      itemChanged = true;
    } else if (
      t.id.startsWith('ee400000-') &&
      t.type === 'memo' &&
      t.category_id === SWEETHOME_CATEGORY_IDS.investment
    ) {
      updated = { ...updated, category_id: SWEETHOME_CATEGORY_IDS.memo };
      itemChanged = true;
    }

    // 2. 土地公拜拜 (0038)：僅在未辦妥且尚無打卡履歷時補齊示範履歷
    if (
      t.id === SWEETHOME_LUNAR_RECURRING_MEMO_ID &&
      !t.is_settled &&
      !t.completion_note &&
      freshLunar?.completion_note
    ) {
      updated = {
        ...updated,
        note: t.note && t.note.includes('原地推進') ? t.note : freshLunar.note,
        completed_by: t.completed_by || freshLunar.completed_by,
        completed_at: t.completed_at || freshLunar.completed_at,
        completion_note: freshLunar.completion_note,
      };
      itemChanged = true;
    }

    // 3. 豆豆座談會 (0027)：配合國小四年級課表更新舊版幼兒園/幼稚園文字
    if (
      t.id === SWEETHOME_SCHOOL_MEETING_MEMO_ID &&
      !t.is_settled &&
      freshMeeting &&
      ((t.merchant || '').includes('幼兒園') ||
        (t.note || '').includes('幼稚園') ||
        (t.note || '').includes('幼兒園'))
    ) {
      updated = {
        ...updated,
        merchant: freshMeeting.merchant,
        note: freshMeeting.note,
      };
      itemChanged = true;
    }

    if (itemChanged) {
      changed = true;
      return updated;
    }
    return t;
  });

  return changed ? next : txs;
};

/**
 * 非破壞式升級本機快取中的舊版 SWEETHOME 示範課表：
 * 1. 將豆豆舊版國一課表升級為國小四年級 7 節制課表與對應國小規則
 * 2. 若洋洋課表尚無任何教室／老師資訊，非破壞式補入預設教室與老師（保留自訂異動與倒數）
 */
export const upgradeLegacyDemoTimetables = (
  cached: LedgerTimetable[],
  freshDemoTimetables: LedgerTimetable[] = getSweethomeTimetables()
): { list: LedgerTimetable[]; changed: boolean } => {
  if (!Array.isArray(cached) || cached.length === 0) {
    return { list: cached, changed: false };
  }

  const freshKid3 = freshDemoTimetables.find((t) => t.id === SWEETHOME_KID3_TIMETABLE_ID);
  const freshKid1 = freshDemoTimetables.find((t) => t.id === SWEETHOME_KID1_TIMETABLE_ID);

  let changed = false;
  const list = cached.map((item) => {
    if (!item || !item.id) return item;

    if (
      item.id === SWEETHOME_KID1_TIMETABLE_ID &&
      freshKid1 &&
      item.preset === 'junior_high' &&
      (item.title || '').includes('國一課表')
    ) {
      changed = true;
      return {
        ...freshKid1,
        day_overrides: item.day_overrides && item.day_overrides.length > 0 ? item.day_overrides : freshKid1.day_overrides,
      };
    }

    if (item.id === SWEETHOME_KID3_TIMETABLE_ID && freshKid3) {
      const hasMeta = Object.values(item.school_grid || {}).some((dayCols) =>
        Object.values(dayCols || {}).some((cell) => Boolean(cell?.room || cell?.teacher))
      );
      if (!hasMeta) {
        const mergedGrid = { ...(item.school_grid || {}) };
        let gridTouched = false;
        for (const [dayKey, freshDayCols] of Object.entries(freshKid3.school_grid || {})) {
          const dk = dayKey as keyof typeof mergedGrid;
          const existingDay = mergedGrid[dk] ? { ...mergedGrid[dk] } : {};
          for (const [periodKey, freshCell] of Object.entries(freshDayCols || {})) {
            const existingCell = existingDay[periodKey];
            if (
              existingCell &&
              existingCell.subject === freshCell.subject &&
              (freshCell.room || freshCell.teacher)
            ) {
              existingDay[periodKey] = {
                ...existingCell,
                ...(freshCell.teacher ? { teacher: freshCell.teacher } : {}),
                ...(freshCell.room ? { room: freshCell.room } : {}),
              };
              gridTouched = true;
            }
          }
          mergedGrid[dk] = existingDay;
        }
        if (gridTouched) {
          changed = true;
          return {
            ...item,
            school_grid: mergedGrid,
          };
        }
      }
    }

    return item;
  });

  return { list: changed ? list : cached, changed };
};

