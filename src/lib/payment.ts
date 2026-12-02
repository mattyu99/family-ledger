import { PaymentMethod, PaymentAccount, CustomPaymentMethod, Profile, Category } from '../types/database';

export interface PaymentMethodOption {
  key: PaymentMethod;
  name: string;
  icon: string;
  color: string;
  description: string;
}

export const DEFAULT_PAYMENT_METHODS: CustomPaymentMethod[] = [
  {
    id: 'cash',
    name: '現金',
    icon: '💵',
    color: '#10B981',
    type: 'cash',
    supports_credit_card: false,
    is_enabled: true,
    is_system: true,
    sort_order: 1,
  },
  {
    id: 'credit_card',
    name: '信用卡',
    icon: '💳',
    color: '#3B82F6',
    type: 'credit_card',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 2,
  },
  {
    id: 'line_pay',
    name: 'LINE Pay',
    icon: '🟢',
    color: '#06C755',
    type: 'e_wallet',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 3,
  },
  {
    id: 'px_pay',
    name: '全支付',
    icon: '🔵',
    color: '#0055B8',
    type: 'e_wallet',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 4,
  },
  {
    id: 'easycard_pay',
    name: '悠遊付',
    icon: '🩵',
    color: '#00A3E0',
    type: 'e_wallet',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 5,
  },
  {
    id: 'jkopay',
    name: '街口支付',
    icon: '🟣',
    color: '#D8232A',
    type: 'e_wallet',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 6,
  },
  {
    id: 'stored_value',
    name: '悠遊卡/儲值卡',
    icon: '🚌',
    color: '#0284C7',
    type: 'stored_value',
    supports_credit_card: false,
    is_enabled: true,
    is_system: true,
    sort_order: 7,
  },
  {
    id: 'transfer',
    name: '銀行轉帳',
    icon: '🏦',
    color: '#8B5CF6',
    type: 'bank',
    supports_credit_card: false,
    is_enabled: true,
    is_system: true,
    sort_order: 8,
  },
  {
    id: 'google_pay',
    name: 'Google Pay',
    icon: '🏦',
    color: '#0055B8',
    type: 'e_wallet',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 9,
  },
  {
    id: 'medical_pay',
    name: '醫指付',
    icon: '🍎',
    color: '#0055B8',
    type: 'e_wallet',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 10,
  },
  {
    id: 'dali_pay',
    name: '大利PAY',
    icon: '⛽',
    color: '#0055B8',
    type: 'e_wallet',
    supports_credit_card: true,
    is_enabled: true,
    is_system: true,
    sort_order: 11,
  },
];

// 已知雲端資料庫自訂付款方式 UUID 映射表（確保舊交易付款方式 100% 完整解析至對應預設選項）
export const KNOWN_PAYMENT_METHOD_UUIDS: Record<string, string> = {
  'a54ba77c-4f3b-4ccd-b650-0379794ab007': 'google_pay',
  'b4ecbb07-6b78-4ef6-a665-898bd0378b8f': 'medical_pay',
  '6c8c83ca-cc8c-4e54-a296-74999477523e': 'dali_pay',
};

export const PAYMENT_METHOD_OPTIONS: PaymentMethodOption[] = DEFAULT_PAYMENT_METHODS.map(m => ({
  key: m.id,
  name: m.name,
  icon: m.icon,
  color: m.color,
  description: m.supports_credit_card ? '可綁定信用卡或帳戶扣款' : '直接扣款',
}));

export const DEMO_PAYMENT_ACCOUNTS: PaymentAccount[] = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    ledger_id: '10000000-0000-4000-8000-000000000001',
    name: '富邦 Costco 聯名卡',
    type: 'credit_card',
    user_id: '20000000-0000-4000-8000-000000000001', // 爸爸
    last_four_digits: '8829',
    billing_cycle_date: 15,
    balance: 0,
    color: '#1E40AF',
    icon: '💳',
    sort_order: 1,
    created_at: new Date().toISOString(),
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    ledger_id: '10000000-0000-4000-8000-000000000001',
    name: '國泰 CUBE 卡',
    type: 'credit_card',
    user_id: '20000000-0000-4000-8000-000000000002', // 媽媽
    last_four_digits: '1234',
    billing_cycle_date: 27,
    balance: 0,
    color: '#047857',
    icon: '💳',
    sort_order: 2,
    created_at: new Date().toISOString(),
  },
  {
    id: '50000000-0000-4000-8000-000000000003',
    ledger_id: '10000000-0000-4000-8000-000000000001',
    name: '爸爸悠遊卡',
    type: 'stored_value',
    user_id: '20000000-0000-4000-8000-000000000001',
    last_four_digits: '',
    balance: 350,
    color: '#0284C7',
    icon: '🚌',
    sort_order: 3,
    created_at: new Date().toISOString(),
  },
  {
    id: '50000000-0000-4000-8000-000000000004',
    ledger_id: '10000000-0000-4000-8000-000000000001',
    name: '媽媽悠遊卡',
    type: 'stored_value',
    user_id: '20000000-0000-4000-8000-000000000002',
    last_four_digits: '',
    balance: 500,
    color: '#EC4899',
    icon: '🚌',
    sort_order: 4,
    created_at: new Date().toISOString(),
  },
];

export interface BillingCycleOption {
  key: string; // e.g. "2026-10" or "unbilled"
  label: string; // e.g. "10月帳單 (9/16 ~ 10/15)"
  cycleName: string; // e.g. "2026年10月號帳單"
  rangeText: string; // e.g. "09/16 - 10/15"
  startDate: Date;
  endDate: Date;
  isCurrent: boolean; // 當前正在進行或本期
  isClosed: boolean; // 結帳日已過
}

// 取得特定年月的最後一日
export const getDaysInMonth = (year: number, monthIndex: number): number => {
  return new Date(year, monthIndex + 1, 0).getDate();
};

/**
 * 依據信用卡的結帳日 (billingCycleDate: 1~31)，精確計算出過去與當期的信用卡帳單週期
 * 例如結帳日為 15 號：
 * - 10 月帳單：9/16 00:00:00 ~ 10/15 23:59:59
 * - 9 月帳單：8/16 00:00:00 ~ 9/15 23:59:59
 * - 若今天為 10/20，則當前已進入 11 月帳單 (10/16 ~ 11/15)
 */
export const getCreditCardBillingCycles = (
  rawCycleDate?: number,
  refDate: Date = new Date(),
  cycleCount: number = 6
): BillingCycleOption[] => {
  const cycleDate = Math.max(1, Math.min(31, rawCycleDate || 15));
  const cycles: BillingCycleOption[] = [];

  const nowYear = refDate.getFullYear();
  const nowMonth = refDate.getMonth(); // 0-indexed
  const nowDay = refDate.getDate();

  // 判斷今日屬於哪一個帳單月
  // 若今天日期 > 結帳日，代表本月帳單已結，今日落入「下個月」帳單期
  const baseMonthOffset = nowDay > cycleDate ? 1 : 0;

  for (let i = 0; i < cycleCount; i++) {
    // 週期基準月份（0 為當期最新，1 為上一期，依此類推）
    const targetMonthDate = new Date(nowYear, nowMonth + baseMonthOffset - i, 1);
    const targetYear = targetMonthDate.getFullYear();
    const targetMonth = targetMonthDate.getMonth(); // 帳單所屬月份 (0-indexed)

    // 上個月
    const prevMonthDate = new Date(targetYear, targetMonth - 1, 1);
    const prevYear = prevMonthDate.getFullYear();
    const prevMonth = prevMonthDate.getMonth();

    // 週期起日：上個月 (cycleDate + 1)
    const prevMaxDays = getDaysInMonth(prevYear, prevMonth);
    const startDay = Math.min(cycleDate + 1, prevMaxDays);
    const startDate = new Date(prevYear, prevMonth, startDay, 0, 0, 0, 0);

    // 週期訖日：本月 cycleDate
    const targetMaxDays = getDaysInMonth(targetYear, targetMonth);
    const endDay = Math.min(cycleDate, targetMaxDays);
    const endDate = new Date(targetYear, targetMonth, endDay, 23, 59, 59, 999);

    const isCurrent = refDate >= startDate && refDate <= endDate;
    const isClosed = refDate > endDate;

    const startText = `${startDate.getMonth() + 1}/${startDate.getDate()}`;
    const endText = `${endDate.getMonth() + 1}/${endDate.getDate()}`;
    const rangeText = `${startText} ~ ${endText}`;

    const cycleYear = targetYear;
    const cycleMonthNum = targetMonth + 1;
    const cycleName = `${cycleYear}年${cycleMonthNum}月號帳單`;
    const label = `${cycleMonthNum}月帳單 (${rangeText})${isCurrent ? ' [本期]' : ''}`;

    cycles.push({
      key: `${targetYear}-${String(cycleMonthNum).padStart(2, '0')}`,
      label,
      cycleName,
      rangeText,
      startDate,
      endDate,
      isCurrent,
      isClosed,
    });
  }

  return cycles;
};

/**
 * 依據自然月份 (1號 00:00:00 ~ 當月最後一日 23:59:59)，計算過去與當期的自然月週期
 * 適用於悠遊卡/儲值卡對帳 (沒有結帳日，以自然月份為單位)
 */
export const getCalendarMonthCycles = (
  refDate: Date = new Date(),
  cycleCount: number = 6
): BillingCycleOption[] => {
  const cycles: BillingCycleOption[] = [];
  const nowYear = refDate.getFullYear();
  const nowMonth = refDate.getMonth(); // 0-indexed

  for (let i = 0; i < cycleCount; i++) {
    const targetMonthDate = new Date(nowYear, nowMonth - i, 1);
    const targetYear = targetMonthDate.getFullYear();
    const targetMonth = targetMonthDate.getMonth(); // 0-indexed

    const startDate = new Date(targetYear, targetMonth, 1, 0, 0, 0, 0);
    const maxDays = getDaysInMonth(targetYear, targetMonth);
    const endDate = new Date(targetYear, targetMonth, maxDays, 23, 59, 59, 999);

    const isCurrent = refDate >= startDate && refDate <= endDate;
    const isClosed = refDate > endDate;

    const startText = `${targetMonth + 1}/01`;
    const endText = `${targetMonth + 1}/${String(maxDays).padStart(2, '0')}`;
    const rangeText = `${startText} ~ ${endText}`;

    const cycleYear = targetYear;
    const cycleMonthNum = targetMonth + 1;
    const cycleName = `${cycleYear}年${cycleMonthNum}月份`;
    const label = `${cycleMonthNum}月份 (${rangeText})${isCurrent ? ' [本月]' : ''}`;

    cycles.push({
      key: `${targetYear}-${String(cycleMonthNum).padStart(2, '0')}`,
      label,
      cycleName,
      rangeText,
      startDate,
      endDate,
      isCurrent,
      isClosed,
    });
  }

  return cycles;
};

/**
 * 檢查交易日期是否落入某個帳單區間內
 */
export const isDateInBillingCycle = (
  transactedAt: string | Date,
  startDate: Date,
  endDate: Date
): boolean => {
  const t = new Date(transactedAt).getTime();
  return t >= startDate.getTime() && t <= endDate.getTime();
};

/**
 * 取得精簡的卡片識別名稱 (用於在有限的手機標籤空間中顯示)
 * 例如：「富邦 Costco 聯名卡」->「富邦 Costco」或「國泰 CUBE 卡」->「國泰 CUBE」
 */
export const getShortCardName = (fullName: string): string => {
  if (!fullName) return '';
  let clean = fullName.replace(/聯名卡|信用卡|卡片/g, '').trim();
  if (clean.endsWith('卡') && clean.length > 2) {
    clean = clean.slice(0, -1).trim();
  }
  if (clean.length > 6) {
    clean = clean.slice(0, 6);
  }
  return clean || fullName.slice(0, 4);
};

/**
 * 格式化顯示付款標籤 (包含圖示與卡片末四碼或電支複合標籤)
 */
export const formatPaymentLabel = (
  paymentMethod?: PaymentMethod,
  account?: PaymentAccount,
  customMethods?: CustomPaymentMethod[]
): { icon: string; text: string; shortText: string; color: string } => {
  const allMethods = customMethods && customMethods.length > 0 ? customMethods : DEFAULT_PAYMENT_METHODS;
  const normalizedId = (paymentMethod && KNOWN_PAYMENT_METHOD_UUIDS[paymentMethod]) || (paymentMethod === 'bank_transfer' ? 'transfer' : paymentMethod);
  const currentMethod = allMethods.find(m => m.id === paymentMethod || m.id === normalizedId);

  if (account) {
    if (account.type === 'credit_card') {
      const isPureCreditCard = !paymentMethod || paymentMethod === 'credit_card';

      if (isPureCreditCard) {
        // 純信用卡：直接顯示卡片名稱（例如「中信熊大卡」），空間不足時降級為「信用卡」
        return {
          icon: '💳',
          text: account.name || (account.last_four_digits ? `*${account.last_four_digits}` : '信用卡'),
          shortText: '信用卡',
          color: account.color || '#3B82F6',
        };
      }

      // 透過電子支付 (如 全支付, LINE Pay, 悠遊付, 街口 等) 綁定信用卡扣款：
      // 完整版顯示「支付名稱·後四碼」，空間不足時降級為主要付款方式名稱（省略綁定卡別）
      const methodName = currentMethod ? currentMethod.name : (paymentMethod || '行動支付');
      const methodIcon = currentMethod ? currentMethod.icon : '📱';
      const methodColor = currentMethod ? currentMethod.color : (account.color || '#3B82F6');
      const shortCard = getShortCardName(account.name);
      const cardSuffix = account.last_four_digits ? account.last_four_digits : shortCard;
      const combinedText = `${methodName}·${cardSuffix}`;

      return {
        icon: methodIcon,
        text: combinedText,
        shortText: methodName,
        color: methodColor,
      };
    }
    if (account.type === 'stored_value') {
      const shortName = account.name.length <= 4
        ? account.name
        : (currentMethod?.name === '悠遊卡/儲值卡' ? '儲值卡' : (currentMethod?.name || '儲值卡'));
      return {
        icon: account.icon || '🚌',
        text: account.name,
        shortText: shortName,
        color: account.color || '#0284C7',
      };
    }
    if (account.type === 'bank') {
      const lastDigits = account.last_four_digits ? `*${account.last_four_digits}` : '';
      return {
        icon: account.icon || '🏦',
        text: `轉帳·${account.name}${lastDigits ? `(${lastDigits})` : ''}`,
        shortText: '轉帳',
        color: account.color || '#8B5CF6',
      };
    }
    return {
      icon: account.icon || '💳',
      text: account.name,
      shortText: currentMethod?.name || account.name,
      color: account.color || '#4F46E5',
    };
  }

  // 無綁定卡片（純錢包餘額、純現金、純轉帳等）
  if (currentMethod) {
    return {
      icon: currentMethod.icon,
      text: currentMethod.name,
      shortText: currentMethod.name === '悠遊卡/儲值卡' ? '悠遊卡' : currentMethod.name,
      color: currentMethod.color,
    };
  }

  switch (paymentMethod) {
    case 'credit_card':
      return { icon: '💳', text: '信用卡', shortText: '信用卡', color: '#3B82F6' };
    case 'line_pay':
      return { icon: '🟢', text: 'LINE Pay', shortText: 'LINE Pay', color: '#06C755' };
    case 'px_pay':
      return { icon: '🔵', text: '全支付', shortText: '全支付', color: '#0055B8' };
    case 'easycard_pay':
      return { icon: '🩵', text: '悠遊付', shortText: '悠遊付', color: '#00A3E0' };
    case 'jkopay':
      return { icon: '🟣', text: '街口支付', shortText: '街口支付', color: '#D8232A' };
    case 'stored_value':
      return { icon: '🚌', text: '悠遊卡', shortText: '悠遊卡', color: '#0284C7' };
    case 'transfer':
    case 'bank_transfer':
      return { icon: '🏦', text: '轉帳', shortText: '轉帳', color: '#8B5CF6' };
    case 'cash':
      return { icon: '💵', text: '現金', shortText: '現金', color: '#10B981' };
    default: {
      const fallback = paymentMethod || '現金';
      return { icon: '💵', text: fallback, shortText: fallback, color: '#6B7280' };
    }
  }
};

/**
 * 將支付卡片/帳戶列表排序：
 * 1. 優先將指定置頂 (priorityAccountId) 的卡片置頂於第 1 位，確保開窗即直接可見無需手動橫向滑動
 * 2. 其次將本機使用成員 (或當前選定付款人) 的卡片排在前面以利優先選取
 * 3. 最後依自訂排序序號 (sort_order) 排序
 */
export const sortAccountsByUser = (
  accounts: PaymentAccount[],
  preferredUserId?: string,
  priorityAccountId?: string
): PaymentAccount[] => {
  if (!accounts || accounts.length === 0) return [];
  return [...accounts].sort((a, b) => {
    // 1. 若有指定置頂卡片/帳戶，優先排在最前面，確保開窗即直接可見
    if (priorityAccountId) {
      const aIsPriority = a.id === priorityAccountId ? 1 : 0;
      const bIsPriority = b.id === priorityAccountId ? 1 : 0;
      if (aIsPriority !== bIsPriority) {
        return bIsPriority - aIsPriority;
      }
    }
    const aIsPreferred = preferredUserId && a.user_id === preferredUserId ? 1 : 0;
    const bIsPreferred = preferredUserId && b.user_id === preferredUserId ? 1 : 0;
    if (aIsPreferred !== bIsPreferred) {
      return bIsPreferred - aIsPreferred; // 本機使用成員或優先成員排在最前面
    }
    return (a.sort_order || 0) - (b.sort_order || 0);
  });
};

/**
 * 依據管理員模式與本機使用成員過濾支付卡片/帳戶：
 * - 管理員模式 (inAdminMode = true)：列出該類別的所有帳戶，並將優先成員 (targetPayerId) 排序在最前
 * - 日常成員模式 (inAdminMode = false)：僅列出綁定目前本機使用成員 (currentUser) 的卡片與帳戶，
 *   避免誤用到其他成員的卡片或帳戶；若當前明細已選定某帳戶 (selectedAccountId)，亦一併保留以供檢視目前狀態
 */
export const filterAccountsForUser = (
  accounts: PaymentAccount[],
  options: {
    type: 'credit_card' | 'stored_value' | 'bank' | 'carrier' | 'other' | 'all';
    currentUser?: Profile | null;
    inAdminMode?: boolean;
    selectedAccountId?: string;
    priorityAccountId?: string;
    getMemberById?: (id?: string) => Profile | undefined;
    targetPayerId?: string;
  }
): PaymentAccount[] => {
  if (!accounts || accounts.length === 0) return [];
  const {
    type,
    currentUser,
    inAdminMode = false,
    selectedAccountId,
    priorityAccountId,
    getMemberById,
    targetPayerId,
  } = options;

  // 決定置頂卡片：若有明確傳入 priorityAccountId 則使用；若無但有 selectedAccountId 亦一併置頂
  const targetPriorityId = priorityAccountId !== undefined ? priorityAccountId : selectedAccountId;

  // 1. 先依帳戶類型過濾（'all' 模式專供記帳扣款帳戶選單，預設排除純網購載具 'carrier'）
  const ofType = type === 'all'
    ? accounts.filter(a => a.type !== 'carrier')
    : accounts.filter(a => a.type === type);
  if (ofType.length === 0) return [];

  const preferredUser = targetPayerId || currentUser?.id;

  // 2. 若為管理員模式，顯示全部帳戶（依優先成員排序）
  if (inAdminMode) {
    return sortAccountsByUser(ofType, preferredUser, targetPriorityId);
  }

  // 3. 非管理員模式（日常成員模式）：
  // 優先以當前交易付款人 (targetPayerId) 過濾；若未指定付款人則以本機使用成員 (currentUser) 過濾
  const activeUserId = targetPayerId || currentUser?.id;
  const payerProfile = (activeUserId && getMemberById) ? getMemberById(activeUserId) : null;
  const activeDisplayName = (payerProfile?.display_name || (activeUserId === currentUser?.id ? currentUser?.display_name : ''))?.trim().toLowerCase();

  const filtered = ofType.filter(acc => {
    // 1. 未綁定特定成員的通用公用卡 (例如全家公用信用卡、悠遊卡)，任何人皆可選用
    if (!acc.user_id) {
      return true;
    }

    // 2. 直接 ID 吻合
    if (activeUserId && acc.user_id === activeUserId) {
      return true;
    }

    // 3. 透過別名/名冊比對 (例如 Google 影子帳號或同名成員)
    if (getMemberById) {
      const owner = getMemberById(acc.user_id);
      if (owner) {
        if (activeUserId && owner.id === activeUserId) return true;
        if (activeDisplayName && owner.display_name?.trim().toLowerCase() === activeDisplayName) {
          return true;
        }
      }
    }

    // 4. 若此卡已被當前交易選定，且未限定 targetPayerId（例如開啟舊明細檢視）時才保留顯示
    if (selectedAccountId && acc.id === selectedAccountId && !targetPayerId) {
      return true;
    }

    return false;
  });

  // 🛡️ 容錯保底：若日常模式過濾後結果為空 (例如新成員尚未綁卡、或當前身分未綁定專屬卡)，
  // 但帳本中已存在卡片，至少提供通用公用卡供使用者記帳選擇，避免記帳選單空白卡死；
  // 但若有明確指定 targetPayerId（使用者切換至特定成員），且該成員確實無卡也無公用卡，精準回傳空陣列，絕不越權塞入他人卡片
  if (filtered.length === 0 && ofType.length > 0) {
    const publicCards = ofType.filter(a => !a.user_id);
    if (publicCards.length > 0) {
      return sortAccountsByUser(publicCards, preferredUser, targetPriorityId);
    }
    if (targetPayerId) {
      return [];
    }
    return sortAccountsByUser(ofType, preferredUser, targetPriorityId);
  }

  return sortAccountsByUser(filtered, preferredUser, targetPriorityId);
};

/**
 * 判斷指定支付帳戶/卡片是否歸屬於特定成員 (支援 ID 比對、名稱包含、中央別名穿透反查與單成員帳本容錯)
 */
export const isAccountBelongingToMember = (
  account: PaymentAccount,
  targetMemberId?: string,
  targetMember?: Profile,
  currentUser?: Profile,
  members: Profile[] = [],
  getMemberById?: (id?: string) => Profile | undefined
): boolean => {
  if (!targetMemberId || targetMemberId === 'all') return true;

  // 1. 直接 ID 比對
  if (account.user_id && account.user_id === targetMemberId) {
    return true;
  }

  // 取得目標成員物件 (優先以 getMemberById 反查)
  const target = targetMember || (getMemberById ? getMemberById(targetMemberId) : members.find(m => m.id === targetMemberId));

  // 取得卡片持有人物件 (優先透過中央別名穿透器 getMemberById 反查歷史/Google ID，回退 members.find)
  const owner = account.user_id
    ? (getMemberById ? getMemberById(account.user_id) : members.find(m => m.id === account.user_id))
    : undefined;

  // 1.5 卡片持有人 ID 與目標成員或其代表身分吻合
  if (owner) {
    if (owner.id === targetMemberId) return true;
    if (target && owner.id === target.id) return true;
  }

  // 2. 目標成員名冊與名稱比對
  if (target) {
    if (account.user_id === target.id) return true;
    if (
      owner?.display_name &&
      target.display_name &&
      owner.display_name.trim().toLowerCase() === target.display_name.trim().toLowerCase()
    ) {
      return true;
    }
    if (!account.user_id && target.display_name && account.name.includes(target.display_name)) {
      return true;
    }
  }

  // 3. 本機使用成員 (currentUser) 比對
  const isMe =
    targetMemberId === currentUser?.id ||
    (!!currentUser?.display_name && target?.display_name?.trim().toLowerCase() === currentUser.display_name.trim().toLowerCase());

  if (isMe && currentUser) {
    if (account.user_id === currentUser.id) return true;
    if (owner) {
      if (owner.id === currentUser.id) return true;
      if (
        owner.display_name &&
        currentUser.display_name &&
        owner.display_name.trim().toLowerCase() === currentUser.display_name.trim().toLowerCase()
      ) {
        return true;
      }
    }
    if (!account.user_id && currentUser.display_name && account.name.includes(currentUser.display_name)) {
      return true;
    }
  }

  // 4. 單成員帳本容錯：若帳本中僅有一位成員，所有未特別指定歸屬的帳戶均視為該成員所有
  if (!account.user_id && members.length === 1 && (isMe || targetMemberId === members[0]?.id)) {
    return true;
  }

  return false;
};

export const DISCOUNT_PRESET_LABELS: string[] = [
  'LINE Points',
  '街口幣',
  'mo幣',
  '全點',
  '悠遊付回饋',
  '全聯福利點',
  'OPENPOINT',
  '全家點數',
  '蝦皮幣',
  '好市多好多金',
  '小樹點',
  '折價券',
];

export const getRecommendedDiscountLabel = (
  paymentMethod?: string,
  methodName?: string
): string => {
  const m = (paymentMethod || '').toLowerCase();
  const n = (methodName || '').toLowerCase();
  if (m === 'line_pay' || n.includes('line')) return 'LINE Points';
  if (m === 'jkopay' || n.includes('街口')) return '街口幣';
  if (m === 'px_pay' || n.includes('全支付')) return '全點';
  if (m === 'easycard_pay' || n.includes('悠遊付')) return '悠遊付回饋';
  if (m === 'credit_card' || n.includes('信用卡')) return '小樹點';
  return 'LINE Points';
};

export interface ParsedExpenseDiscount {
  hasDiscount: boolean;
  discountAmount: number;
  discountLabel: string;
  originalAmount?: number;
  cleanNote: string;
  badgeText: string;
  shortBadgeText: string; // 🎯 緊湊型折抵標籤 (專用於與店家標籤並列時，免去長串金額擠壓版面)
}

const EXPENSE_DISCOUNT_REGEX =
  /^【🎁\s*([^】]*?)\s*折抵\s*\$([\d,]+(?:\.\d+)?)(?:\s*·\s*原價\s*\$([\d,]+(?:\.\d+)?))?】\s*/;

export const parseExpenseDiscount = (note?: string): ParsedExpenseDiscount => {
  const raw = note || '';
  const match = raw.match(EXPENSE_DISCOUNT_REGEX);
  if (!match) {
    return {
      hasDiscount: false,
      discountAmount: 0,
      discountLabel: '',
      cleanNote: raw,
      badgeText: '',
      shortBadgeText: '',
    };
  }

  const discountLabel = (match[1] || '點數').trim() || '點數';
  const discountAmount = parseFloat((match[2] || '0').replace(/,/g, '')) || 0;
  const originalAmount = match[3] ? parseFloat(match[3].replace(/,/g, '')) || undefined : undefined;
  const cleanNote = raw.slice(match[0].length).trim();

  if (discountAmount <= 0) {
    return {
      hasDiscount: false,
      discountAmount: 0,
      discountLabel: '',
      cleanNote: raw,
      badgeText: '',
      shortBadgeText: '',
    };
  }

  const isFullRebate = originalAmount !== undefined && originalAmount > 0 && originalAmount <= discountAmount;
  const badgeText = isFullRebate
    ? `🎁 ${discountLabel} 全額折 $${discountAmount.toLocaleString()}`
    : `🎁 ${discountLabel} 折 $${discountAmount.toLocaleString()}`;
  const shortBadgeText = isFullRebate
    ? `🎁 ${discountLabel}全折 $${discountAmount.toLocaleString()}`
    : discountLabel.endsWith('折')
    ? `🎁 ${discountLabel} $${discountAmount.toLocaleString()}`
    : `🎁 ${discountLabel}折 $${discountAmount.toLocaleString()}`;

  return {
    hasDiscount: true,
    discountAmount,
    discountLabel,
    originalAmount,
    cleanNote,
    badgeText,
    shortBadgeText,
  };
};

export const formatExpenseNoteWithDiscount = (
  rawNote: string,
  discountAmount?: number,
  discountLabel?: string,
  originalAmount?: number
): string => {
  const parsed = parseExpenseDiscount(rawNote);
  const clean = parsed.cleanNote;
  const amt = Number(discountAmount || 0);
  if (isNaN(amt) || amt <= 0) {
    return clean;
  }
  const label = (discountLabel || '點數').trim() || '點數';
  const origPart =
    originalAmount && originalAmount >= amt ? ` · 原價 $${originalAmount.toLocaleString()}` : '';
  const prefix = `【🎁 ${label} 折抵 $${amt.toLocaleString()}${origPart}】`;
  return clean ? `${prefix}${clean}` : prefix;
};

/**
 * 智慧折抵名稱膠囊清單：自動從帳本歷史交易中學習常用的自訂折抵名稱（例如「mo幣」、「P幣」、「中信紅利」），
 * 並按使用頻率與最近使用順序排在前方，無需修改程式碼即可自動加入快捷膠囊。
 */
export const getSmartDiscountLabels = (
  transactions?: { note?: string; type?: string }[]
): string[] => {
  const counts = new Map<string, { label: string; count: number; firstIdx: number }>();
  if (Array.isArray(transactions)) {
    transactions.forEach((tx, idx) => {
      if (tx.type && tx.type !== 'expense') return;
      if (!tx.note || !tx.note.includes('🎁')) return;
      const parsed = parseExpenseDiscount(tx.note);
      if (parsed.hasDiscount && parsed.discountLabel) {
        const key = parsed.discountLabel.toLowerCase();
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { label: parsed.discountLabel, count: 1, firstIdx: idx });
        }
      }
    });
  }

  const learned = Array.from(counts.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.firstIdx - b.firstIdx;
    })
    .map(item => item.label);

  const merged: string[] = [...learned];
  const seenLower = new Set(learned.map(l => l.toLowerCase()));
  for (const preset of DISCOUNT_PRESET_LABELS) {
    if (!seenLower.has(preset.toLowerCase())) {
      seenLower.add(preset.toLowerCase());
      merged.push(preset);
    }
  }
  return merged;
};

/**
 * 判斷一筆轉帳交易是否為指定成員的「轉入款項 / 零用錢進帳」
 * 包含：
 * 1. completed_by 為該成員 ID
 * 2. merchant 欄位等於該成員暱稱 (如 "小寶")
 * 3. 悠遊卡儲值且該儲值卡屬於該成員 (透過 linked_transaction_id 反查卡片或名稱)
 * 4. merchant 欄位包含該成員暱稱 (如 "小寶悠遊卡儲值")
 */
export const isTransferToMember = (
  transaction: {
    type?: string;
    completed_by?: string;
    merchant?: string;
    linked_transaction_id?: string;
  },
  memberId?: string,
  memberDisplayName?: string,
  accounts?: { id: string; user_id?: string; name: string }[]
): boolean => {
  if (!transaction || transaction.type !== 'transfer' || !memberId) return false;

  // 1. 指定受款人 ID
  if (transaction.completed_by && transaction.completed_by === memberId) {
    return true;
  }

  // 2. 受款店家名稱精確等於成員暱稱 (例如 "小寶")
  if (memberDisplayName && transaction.merchant === memberDisplayName) {
    return true;
  }

  // 3. 悠遊卡/儲值卡充值：關聯卡片的持卡人為該成員
  if (transaction.linked_transaction_id && accounts && accounts.length > 0) {
    const acc = accounts.find(a => a.id === transaction.linked_transaction_id);
    if (acc) {
      if (acc.user_id && acc.user_id === memberId) return true;
      if (memberDisplayName && acc.name.includes(memberDisplayName)) return true;
    }
  }

  // 4. 受款店家名稱包含成員暱稱 (例如 "小寶悠遊卡儲值")
  if (memberDisplayName && transaction.merchant && transaction.merchant.includes(memberDisplayName)) {
    return true;
  }

  return false;
};

/** 將深色十六進位色碼在深色模式下提亮為高對比柔和色彩 */
export const resolveReadableDarkHex = (hex?: string, fallback = '#93C5FD'): string => {
  if (!hex || typeof hex !== 'string') return fallback;
  let cleaned = hex.trim();
  if (!cleaned.startsWith('#')) return fallback;
  if (cleaned.length === 4) {
    cleaned = `#${cleaned[1]}${cleaned[1]}${cleaned[2]}${cleaned[2]}${cleaned[3]}${cleaned[3]}`;
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(cleaned)) return fallback;

  const r = parseInt(cleaned.slice(1, 3), 16);
  const g = parseInt(cleaned.slice(3, 5), 16);
  const b = parseInt(cleaned.slice(5, 7), 16);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (lum >= 165) return cleaned;

  const ratio = lum < 90 ? 0.58 : 0.42;
  const nr = Math.round(r + (255 - r) * ratio);
  const ng = Math.round(g + (255 - g) * ratio);
  const nb = Math.round(b + (255 - b) * ratio);
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
};

/** 依目前明暗模式解析卡片識別色（深色自動提亮確保可讀對比） */
export const resolveCardAccentColor = (
  rawColor: string | undefined,
  isDark: boolean,
  fallbackLight = '#1E40AF',
  fallbackDark = '#60A5FA'
): string => {
  if (!isDark) {
    return rawColor || fallbackLight;
  }
  return resolveReadableDarkHex(rawColor, fallbackDark);
};

export interface ParsedTransferFee {
  hasFee: boolean;
  feeAmount: number;
  cleanNote: string;
  badgeText: string;
  shortBadgeText: string;
}

export const VIRTUAL_TRANSFER_FEE_CATEGORY: Category = {
  id: '__virtual_transfer_fee__',
  name: '轉帳手續費',
  icon: '🏦',
  color: '#64748B',
  type: 'expense',
  sort_order: 998,
};

const TRANSFER_FEE_TAG_REGEX =
  /(?:【\s*(?:🏦\s*)?手續費\s*(?:NT\$\s*|\$\s*)?([\d,]+(?:\.\d+)?)\s*】|\[\s*(?:🏦\s*)?手續費\s*(?:NT\$\s*|\$\s*)?([\d,]+(?:\.\d+)?)\s*\])\s*/;

export const parseTransferFee = (note?: string | null): ParsedTransferFee => {
  const raw = note || '';
  const match = raw.match(TRANSFER_FEE_TAG_REGEX);
  if (!match) {
    return {
      hasFee: false,
      feeAmount: 0,
      cleanNote: raw,
      badgeText: '',
      shortBadgeText: '',
    };
  }

  const numStr = match[1] || match[2] || '0';
  const feeAmount = parseFloat(numStr.replace(/,/g, '')) || 0;
  const cleanNote = raw.replace(TRANSFER_FEE_TAG_REGEX, '').trim();

  if (feeAmount <= 0) {
    return {
      hasFee: false,
      feeAmount: 0,
      cleanNote,
      badgeText: '',
      shortBadgeText: '',
    };
  }

  return {
    hasFee: true,
    feeAmount,
    cleanNote,
    badgeText: `🏦 手續費 $${feeAmount.toLocaleString()}`,
    shortBadgeText: `🏦 費$${feeAmount.toLocaleString()}`,
  };
};

export const formatTransferNoteWithFee = (
  rawNote: string,
  feeAmount?: number
): string => {
  const parsed = parseTransferFee(rawNote);
  const clean = parsed.cleanNote;
  const amt = Number(feeAmount || 0);
  if (isNaN(amt) || amt <= 0) {
    return clean;
  }
  const rounded = Math.round(amt * 100) / 100;
  const prefix = `【🏦 手續費 $${rounded.toLocaleString()}】`;
  return clean ? `${prefix}${clean}` : prefix;
};

export const getTransferFeeAmount = (
  tx?: { type?: string; note?: string | null } | null
): number => {
  if (!tx || tx.type !== 'transfer') return 0;
  return parseTransferFee(tx.note).feeAmount;
};

export const resolveTransferFeeCategory = (categories: Category[] = []): Category => {
  const expenseCats = categories.filter(c => c.type === 'expense');
  const exact = expenseCats.find(c => c.name === '金融稅保');
  if (exact) return exact;
  const matched = expenseCats.find(
    c =>
      c.name.includes('金融') ||
      c.name.includes('稅保') ||
      c.name.includes('手續') ||
      c.name.includes('保險')
  );
  return matched || VIRTUAL_TRANSFER_FEE_CATEGORY;
};

/**
 * 去除轉帳交易 merchant 的外層包裹（例如 "轉入【洋-郵局】" -> "洋-郵局"），
 * 讓卡片標題與目標流向簡潔易讀、避免過早被截斷。
 */
export const stripTransferMerchantWrapper = (merchant?: string | null): string => {
  const raw = (merchant || '').trim();
  if (!raw) return '';
  const payCardMatch = raw.match(/^繳納【([^】]+)】卡費$/);
  if (payCardMatch && payCardMatch[1]) {
    return `繳${payCardMatch[1].trim()}卡費`;
  }
  const wrapMatch = raw.match(/^(?:轉入|存入|轉出)「?【([^】]+)】」?$/);
  if (wrapMatch && wrapMatch[1]) {
    return wrapMatch[1].trim();
  }
  return raw;
};





