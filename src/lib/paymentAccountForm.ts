import { AccountType, PaymentAccount } from '../types/database';
import { isMobileBarcodeAccount } from './code39';

export const BALANCE_ENABLED_ACCOUNT_TYPES: readonly AccountType[] = [
  'stored_value',
  'bank',
  'cash',
];

/**
 * 判斷是否為真實金融支付卡片或帳戶（排除手機條碼與網購會員載具）。
 */
export const isFinancialPaymentAccount = (
  acc?: Pick<PaymentAccount, 'type'> | null
): boolean => Boolean(acc && acc.type !== 'carrier');

/**
 * 判斷是否為網購與會員分流載具（排除手機條碼）。
 */
export const isShoppingCarrierAccount = (
  acc?: Pick<PaymentAccount, 'type' | 'card_number'> | null
): boolean => Boolean(acc && acc.type === 'carrier' && !isMobileBarcodeAccount(acc));

export type FinancialAccountGroupType =
  | 'credit_card'
  | 'stored_value'
  | 'bank'
  | 'cash'
  | 'other';

export interface FinancialAccountGroup {
  type: FinancialAccountGroupType;
  icon: string;
  label: string;
  unit: string;
  accounts: PaymentAccount[];
}

export interface GroupAndSortFinancialAccountsOptions {
  isPreferredAccount?: (acc: PaymentAccount) => boolean;
}

const FINANCIAL_ACCOUNT_GROUP_META: readonly {
  type: FinancialAccountGroupType;
  icon: string;
  label: string;
  unit: string;
}[] = [
  { type: 'credit_card', icon: '💳', label: '信用卡', unit: '張' },
  { type: 'stored_value', icon: '🚌', label: '悠遊卡 / 儲值卡', unit: '張' },
  { type: 'bank', icon: '🏦', label: '銀行帳戶', unit: '個' },
  { type: 'cash', icon: '💵', label: '現金帳戶', unit: '個' },
  { type: 'other', icon: '💳', label: '其他帳戶', unit: '個' },
];

const resolveFinancialGroupType = (type: AccountType): FinancialAccountGroupType => {
  if (type === 'credit_card' || type === 'stored_value' || type === 'bank' || type === 'cash') {
    return type;
  }
  return 'other';
};

const getBillingCycleSortKey = (billingCycleDate?: number | null): number => {
  if (
    typeof billingCycleDate === 'number' &&
    Number.isInteger(billingCycleDate) &&
    billingCycleDate >= 1 &&
    billingCycleDate <= 31
  ) {
    return billingCycleDate;
  }
  return 999;
};

/**
 * 將真實金融支付卡片與帳戶依分類分組並排序（排除發票載具）。
 * - 分組順序：信用卡 ➔ 悠遊卡 / 儲值卡 ➔ 銀行帳戶 ➔ 現金帳戶 ➔ 其他帳戶（空分類不回傳）
 * - 信用卡：結帳日由小到大（未設定排最後）➔ 本人優先 ➔ sort_order ➔ 名稱
 * - 其他分類：本人優先 ➔ sort_order ➔ 名稱
 */
export const groupAndSortFinancialAccounts = (
  accounts: PaymentAccount[],
  options?: GroupAndSortFinancialAccountsOptions
): FinancialAccountGroup[] => {
  const buckets = new Map<FinancialAccountGroupType, PaymentAccount[]>();
  const isPreferred = options?.isPreferredAccount;

  for (const acc of accounts) {
    if (!isFinancialPaymentAccount(acc)) continue;
    const groupType = resolveFinancialGroupType(acc.type);
    const list = buckets.get(groupType);
    if (list) {
      list.push(acc);
    } else {
      buckets.set(groupType, [acc]);
    }
  }

  const compareCommon = (a: PaymentAccount, b: PaymentAccount): number => {
    if (isPreferred) {
      const aPref = isPreferred(a) ? 1 : 0;
      const bPref = isPreferred(b) ? 1 : 0;
      if (aPref !== bPref) return bPref - aPref;
    }
    const orderDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return (a.name || '').localeCompare(b.name || '', 'zh-Hant');
  };

  const groups: FinancialAccountGroup[] = [];
  for (const meta of FINANCIAL_ACCOUNT_GROUP_META) {
    const list = buckets.get(meta.type);
    if (!list || list.length === 0) continue;

    const sorted = [...list].sort((a, b) => {
      if (meta.type === 'credit_card') {
        const cycleDiff =
          getBillingCycleSortKey(a.billing_cycle_date) -
          getBillingCycleSortKey(b.billing_cycle_date);
        if (cycleDiff !== 0) return cycleDiff;
      }
      return compareCommon(a, b);
    });

    groups.push({
      type: meta.type,
      icon: meta.icon,
      label: meta.label,
      unit: meta.unit,
      accounts: sorted,
    });
  }

  return groups;
};

/**
 * 清理並標準化信用卡發票載具代碼（支援逗號、全形逗號、分號、換行分隔並去重）。
 */
export const normalizeCreditCardCarrierCodes = (raw?: string | null): string => {
  if (!raw || typeof raw !== 'string') return '';
  const tokens = raw
    .split(/[,，;\n\r]+/)
    .map(t => t.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of tokens) {
    const key = token.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(token);
    }
  }
  return unique.join(', ');
};

/**
 * 判斷指定帳戶類型是否支援維護與儲存餘額。
 */
export const accountTypeSupportsBalance = (type: AccountType): boolean =>
  BALANCE_ENABLED_ACCOUNT_TYPES.includes(type);

/**
 * 將使用者輸入的餘額字串（含千分位逗號與前後空白）安全解析為數值。
 */
export const parseAccountBalanceInput = (
  rawBalance: string | number | null | undefined
): number => {
  if (typeof rawBalance === 'number') {
    return Number.isFinite(rawBalance) ? rawBalance : 0;
  }
  if (typeof rawBalance !== 'string') return 0;
  const parsed = parseFloat(rawBalance.replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

export interface PaymentAccountFormValues {
  type: AccountType;
  name: string;
  userId: string | null;
  lastFour: string;
  cardNumber: string;
  cycleDate: string;
  dueDay: string;
  issuerBank: string;
  balance: string;
  color: string;
}

export interface BuildPaymentAccountPayloadsResult {
  updatePayload: Partial<PaymentAccount>;
  createPayload: Omit<PaymentAccount, 'id' | 'ledger_id' | 'created_at'>;
  validCycle: number;
  validDueDay: number | null;
}

const resolveAccountIcon = (
  type: AccountType,
  cleanName: string,
  rawCardNumber: string
): string => {
  if (type === 'credit_card') return '💳';
  if (type === 'bank') return '🏦';
  if (type === 'cash') return '💵';
  if (type === 'carrier') {
    return cleanName.includes('@') || rawCardNumber.includes('@') ? '📧' : '🛍️';
  }
  return '🚌';
};

/**
 * 將卡片與帳戶管理表單欄位轉換為一致的新增與更新資料庫 payload。
 */
export const buildPaymentAccountPayloads = (
  values: PaymentAccountFormValues,
  sortOrder: number
): BuildPaymentAccountPayloadsResult => {
  const cleanName = values.name.trim();
  const cleanCardNumber = values.cardNumber.replace(/\D/g, '').slice(0, 16);
  const cleanCreditCarrierCodes = normalizeCreditCardCarrierCodes(values.cardNumber);
  const cleanLastFour = values.lastFour.trim();

  const finalCardNumber =
    values.type === 'stored_value'
      ? (cleanCardNumber || undefined)
      : values.type === 'credit_card'
      ? (cleanCreditCarrierCodes || undefined)
      : values.type === 'bank' || values.type === 'cash'
      ? undefined
      : (values.cardNumber.trim() || undefined);

  const finalCardNumberForUpdate =
    finalCardNumber !== undefined
      ? finalCardNumber
      : (null as unknown as string | undefined);

  const finalLastFour =
    values.type === 'stored_value'
      ? (cleanCardNumber
          ? (cleanCardNumber.length > 4 ? cleanCardNumber.slice(-4) : cleanCardNumber)
          : (cleanLastFour || undefined))
      : values.type === 'carrier'
      ? undefined
      : (cleanLastFour || undefined);

  const cleanIssuerBank = values.issuerBank.trim();
  const finalIssuerBankForAdd =
    values.type === 'credit_card' ? (cleanIssuerBank || undefined) : undefined;
  const finalIssuerBankForUpdate =
    values.type === 'credit_card' ? (cleanIssuerBank || null) : null;

  const cycleNum = parseInt(values.cycleDate, 10);
  const validCycle = isNaN(cycleNum) ? 15 : Math.max(1, Math.min(31, cycleNum));

  const parsedDueNum = parseInt(values.dueDay.trim(), 10);
  const validDueDay: number | null =
    values.type === 'credit_card' &&
    !isNaN(parsedDueNum) &&
    parsedDueNum >= 1 &&
    parsedDueNum <= 31
      ? parsedDueNum
      : null;

  const balance = accountTypeSupportsBalance(values.type)
    ? parseAccountBalanceInput(values.balance)
    : 0;

  // 全家通用在資料庫對應 null，保留給 Supabase/本機型別相容
  const userIdValue = (values.userId || null) as unknown as string | undefined;

  const sharedFields: Partial<PaymentAccount> = {
    name: cleanName,
    type: values.type,
    user_id: userIdValue,
    last_four_digits: finalLastFour,
    card_number: finalCardNumber,
    billing_cycle_date: values.type === 'credit_card' ? validCycle : undefined,
    payment_due_day: values.type === 'credit_card' ? validDueDay : undefined,
    balance,
    color: values.color,
  };

  const updatePayload: Partial<PaymentAccount> = {
    ...sharedFields,
    card_number: finalCardNumberForUpdate,
    issuer_bank: finalIssuerBankForUpdate,
  };

  const createPayload: Omit<PaymentAccount, 'id' | 'ledger_id' | 'created_at'> = {
    ...(sharedFields as Omit<PaymentAccount, 'id' | 'ledger_id' | 'created_at'>),
    name: cleanName,
    type: values.type,
    balance,
    issuer_bank: finalIssuerBankForAdd,
    icon: resolveAccountIcon(values.type, cleanName, values.cardNumber),
    sort_order: sortOrder,
  };

  return {
    updatePayload,
    createPayload,
    validCycle,
    validDueDay,
  };
};
