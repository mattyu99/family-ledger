import React, { useState, useCallback, useRef, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Ledger,
  Profile,
  Category,
  PaymentAccount,
  Transaction,
  TransactionType,
  RecurringRule,
  CustomPaymentMethod,
  LedgerBudget,
  CarrierRule,
  LedgerTimetable,
} from '../types/database';
import { generateUUID } from '../lib/uuid';
import { APP_FULL_VERSION } from '../constants/version';
import { STORAGE_KEYS, isValidUUID } from '../constants/ledgerDefaults';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import { hydrateTransactionWithInvoice, deduplicateMembers, buildMemberAliasMap } from '../lib/ledgerUtils';
import { deduplicateCategories, normalizeCategoryKey } from '../lib/categoryUtils';
import { encodeMemoMerchantTag, decodeMemoMerchantTag, isMemoRelayEnabled, getMemoRelayOffsetDays } from '../lib/memo';
import { loadCarrierRules, persistCarrierRules } from '../lib/carrierRules';
import { serializeTimetableToCloudRow } from '../lib/timetable';
import { DEFAULT_PAYMENT_METHODS } from '../lib/payment';
import { decodeInvoiceTag, encodeInvoiceTag, formatInvoiceNumber, stripInvoiceTag } from '../lib/invoice';
import { getScopedStorageKey } from '../lib/supabase';
import {
  StatementFile,
  loadCachedStatements,
  loadCachedRecurringStatements,
  saveCachedStatements,
  saveCachedRecurringStatements,
  listLedgerStatements,
  listAllRecurringStatements,
} from '../lib/statementStorage';
// supabaseAdmin removed for zero-token architecture

export const SYSTEM_PAYMENT_METHOD_IDS = new Set<string>([
  ...DEFAULT_PAYMENT_METHODS.map(m => m.id),
  'other',
]);

/**
 * 解析還原時付款方式應使用的 ID：
 * 系統預設代碼（cash、credit_card、line_pay 等）與 custom_ 前綴代碼永久保留，
 * 僅在跨帳本還原且原為 UUID 的自訂付款方式才重新配發 UUID。
 */
export const resolveRestoredPaymentMethodId = (
  bm: { id?: string; is_system?: boolean },
  isCrossLedgerRestore: boolean
): string => {
  const rawId = typeof bm?.id === 'string' ? bm.id.trim() : '';
  if (!rawId) {
    return generateUUID();
  }
  if (SYSTEM_PAYMENT_METHOD_IDS.has(rawId)) {
    return rawId;
  }
  if (!isValidUUID(rawId)) {
    return rawId;
  }
  if (!isCrossLedgerRestore) {
    return rawId;
  }
  return generateUUID();
};

/**
 * 確保含發票資料的交易在備註 note 內保有完整的 9 欄 [🧾 ...] 同步標籤，
 * 避免雲端無獨立發票欄位時於還原後遺失同步狀態、同步時間與來源載具。
 */
export const ensureInvoiceTagInNote = (tx: Partial<Transaction>): string => {
  const rawNote = tx.note || '';
  if (!tx.invoice_number) {
    return rawNote;
  }

  const normalizedNumber = formatInvoiceNumber(tx.invoice_number);
  const decoded = decodeInvoiceTag(rawNote);

  const desiredDismissedIds =
    tx.invoice_dismissed_dup_ids && tx.invoice_dismissed_dup_ids.length > 0
      ? tx.invoice_dismissed_dup_ids
      : decoded?.dismissedDupIds;
  const decodedDismissedStr = (decoded?.dismissedDupIds || []).join(',');
  const desiredDismissedStr = (desiredDismissedIds || []).join(',');

  const needsRewrite =
    !decoded ||
    decoded.invoiceNumber !== normalizedNumber ||
    (tx.invoice_period && decoded.periodKey !== tx.invoice_period) ||
    (tx.invoice_random_code && decoded.randomCode !== tx.invoice_random_code) ||
    (tx.invoice_status && decoded.status !== tx.invoice_status) ||
    (tx.invoice_prize_amount !== undefined && decoded.prizeAmount !== tx.invoice_prize_amount) ||
    (tx.invoice_prize_name && decoded.prizeName !== tx.invoice_prize_name) ||
    (tx.invoice_sync_status && decoded.syncStatus !== tx.invoice_sync_status) ||
    (tx.cloud_synced_at && decoded.syncedAt !== tx.cloud_synced_at) ||
    (tx.cloud_reviewed_at && decoded.reviewedAt !== tx.cloud_reviewed_at) ||
    (tx.cloud_carrier_name && decoded.carrierName !== tx.cloud_carrier_name) ||
    (desiredDismissedStr && decodedDismissedStr !== desiredDismissedStr);

  if (!needsRewrite) {
    return rawNote;
  }

  const cleanBase = stripInvoiceTag(rawNote);
  const tag = encodeInvoiceTag({
    invoiceNumber: normalizedNumber,
    periodKey: tx.invoice_period || decoded?.periodKey,
    randomCode: tx.invoice_random_code || decoded?.randomCode,
    status: tx.invoice_status || decoded?.status,
    prizeAmount: tx.invoice_prize_amount !== undefined ? tx.invoice_prize_amount : decoded?.prizeAmount,
    prizeName: tx.invoice_prize_name || decoded?.prizeName,
    syncStatus: tx.invoice_sync_status || decoded?.syncStatus,
    syncedAt: tx.cloud_synced_at || decoded?.syncedAt,
    carrierName: tx.cloud_carrier_name || decoded?.carrierName,
    reviewedAt: tx.cloud_reviewed_at || decoded?.reviewedAt,
    dismissedDupIds: desiredDismissedIds,
  });

  return cleanBase ? `${cleanBase} ${tag}` : tag;
};

/**
 * 組裝寫入雲端 public.transactions 資料表的合法欄位負載，
 * 嚴格只包含資料庫實際存在的欄位，防止因不存在欄位觸發降級而誤刪既有欄位。
 */
export const buildCloudTransactionUpsertRow = (
  t: Transaction,
  options: {
    fallbackCreatorId?: string;
  } = {}
): Record<string, any> => {
  const creatorId = (t.creator_id && isValidUUID(t.creator_id))
    ? t.creator_id
    : (options.fallbackCreatorId && isValidUUID(options.fallbackCreatorId) ? options.fallbackCreatorId : t.creator_id);

  const p: Record<string, any> = {
    id: t.id,
    ledger_id: t.ledger_id,
    creator_id: creatorId,
    category_id: (t.category_id && isValidUUID(t.category_id)) ? t.category_id : null,
    amount: t.amount,
    type: t.type,
    paid_by: (t.paid_by && isValidUUID(t.paid_by)) ? t.paid_by : null,
    transacted_at: t.transacted_at,
    is_settled: Boolean(t.is_settled),
    note: t.note || '',
    merchant: t.merchant || null,
    created_at: t.created_at || new Date().toISOString(),
    updated_at: t.updated_at || new Date().toISOString(),
  };

  if (t.image_url) {
    p.image_url = t.image_url;
  }
  if (t.payment_method) {
    p.payment_method = t.payment_method;
  }
  if (t.account_id && isValidUUID(t.account_id) && !t.account_id.startsWith('50000000')) {
    p.account_id = t.account_id;
  }
  if (t.is_reconciled !== undefined) {
    p.is_reconciled = t.is_reconciled;
  }

  // 雲端 public.transactions 實際存在的 6 個待辦/記事延伸欄位
  if (t.reminder_date) p.reminder_date = t.reminder_date;
  if (t.reminder_target) p.reminder_target = t.reminder_target;
  if (t.completed_by && isValidUUID(t.completed_by)) p.completed_by = t.completed_by;
  if (t.completed_at) p.completed_at = t.completed_at;
  if (t.completion_note) p.completion_note = t.completion_note;
  if (t.linked_transaction_id && isValidUUID(t.linked_transaction_id)) p.linked_transaction_id = t.linked_transaction_id;

  return p;
};

export interface BuildTransactionsCsvParams {
  transactions: Transaction[];
  getCategoryById: (id?: string, fallback?: Category) => Category;
  getMemberById: (id?: string) => Profile | undefined;
  getPaymentMethodById?: (id?: string) => CustomPaymentMethod | undefined;
  getAccountById?: (id?: string) => PaymentAccount | undefined;
}

const csvEscape = (val?: string | number | null): string => {
  const str = val === undefined || val === null ? '' : String(val);
  return `"${str.replace(/"/g, '""')}"`;
};

const formatCsvTransactionType = (type?: TransactionType | string): string => {
  if (type === 'expense') return '支出';
  if (type === 'income') return '收入';
  if (type === 'transfer') return '轉帳';
  if (type === 'memo') return '生活記事';
  return '支出';
};

/**
 * 建構相容 Excel / Google 試算表之 UTF-8 BOM CSV 報表（11 欄完整明細）
 */
export const buildTransactionsCsv = ({
  transactions,
  getCategoryById,
  getMemberById,
  getPaymentMethodById,
  getAccountById,
}: BuildTransactionsCsvParams): string => {
  const BOM = '\uFEFF';
  const headers = [
    '日期',
    '類型',
    '分類',
    '金額',
    '付款人',
    '店家/對象',
    '備註',
    '付款方式',
    '卡片/帳戶',
    '發票號碼',
    '狀態',
  ];
  const rows = transactions.map(t => {
    const isMemo = t.type === 'memo';
    const cat = isMemo ? '生活記事' : (getCategoryById(t.category_id, t.category)?.name || '未分類');
    const payer = getMemberById(t.paid_by)?.display_name || t.payer_profile?.display_name || '家庭成員';
    const typeStr = formatCsvTransactionType(t.type);
    const dateStr = t.transacted_at ? new Date(t.transacted_at).toLocaleDateString('zh-TW') : '';

    const merchantStr = isMemo
      ? (t.reminder_date ? `提醒 ${t.reminder_date}` : '')
      : (t.merchant || '');
    const noteStr = isMemo ? (t.note || '') : stripInvoiceTag(t.note);

    const paymentMethodStr = isMemo
      ? ''
      : (
          getPaymentMethodById?.(t.payment_method)?.name ||
          DEFAULT_PAYMENT_METHODS.find(m => m.id === t.payment_method)?.name ||
          t.payment_method ||
          ''
        );

    const sourceAcc = t.account_id ? (getAccountById?.(t.account_id) || t.payment_account) : undefined;
    let accountStr = sourceAcc?.name || '';
    if (t.type === 'transfer' && t.linked_transaction_id) {
      const targetAcc = getAccountById?.(t.linked_transaction_id);
      if (targetAcc?.name) {
        accountStr = sourceAcc?.name ? `${sourceAcc.name} → ${targetAcc.name}` : `→ ${targetAcc.name}`;
      }
    }

    const invoiceStr = t.invoice_number || '';
    const statusStr = isMemo
      ? (t.is_settled ? '已辦妥' : '待辦中')
      : t.is_reconciled
      ? '已對帳'
      : t.is_settled
      ? '已結清'
      : '';

    return [
      csvEscape(dateStr),
      csvEscape(typeStr),
      csvEscape(cat),
      Number(t.amount) || 0,
      csvEscape(payer),
      csvEscape(merchantStr),
      csvEscape(noteStr),
      csvEscape(paymentMethodStr),
      csvEscape(accountStr),
      csvEscape(invoiceStr),
      csvEscape(statusStr),
    ].join(',');
  });
  return BOM + [headers.join(','), ...rows].join('\n');
};

export interface BuildBackupPayloadInput {
  currentLedger: Ledger;
  members: Profile[];
  categories: Category[];
  paymentAccounts: PaymentAccount[];
  transactions: Transaction[];
  recurringRules: RecurringRule[];
  paymentMethods: CustomPaymentMethod[];
  statements: StatementFile[];
  recurringStatements: StatementFile[];
  budget: LedgerBudget | null;
  carrierRules: CarrierRule[];
  timetables?: LedgerTimetable[];
}

/**
 * 建構完整 JSON 備份結構（嚴格排除 admin_pin、invite_code、email/auth_email 等機密憑證）
 */
export const buildBackupPayload = ({
  currentLedger,
  members,
  categories,
  paymentAccounts,
  transactions,
  recurringRules,
  paymentMethods,
  statements,
  recurringStatements,
  budget,
  carrierRules,
  timetables,
}: BuildBackupPayloadInput) => ({
  app: '甜心記帳本',
  version: APP_FULL_VERSION,
  exported_at: new Date().toISOString(),
  ledger: {
    id: currentLedger.id,
    name: currentLedger.name,
    description: currentLedger.description || '',
    currency: currentLedger.currency || 'TWD',
    is_read_only: currentLedger.is_read_only,
    allow_new_members: currentLedger.allow_new_members,
  },
  members: members.map(m => ({
    id: m.id,
    display_name: m.display_name,
    avatar_url: m.avatar_url,
    role: m.role,
    custom_name: m.custom_name,
    custom_avatar: m.custom_avatar,
    mof_barcode: m.mof_barcode,
    mof_sync_enabled: m.mof_sync_enabled,
    mof_last_synced_at: m.mof_last_synced_at,
  })),
  categories: categories.map(c => ({
    id: c.id,
    name: c.name,
    icon: c.icon,
    color: c.color,
    type: c.type,
    sort_order: c.sort_order,
  })),
  payment_accounts: (paymentAccounts || [])
    .filter(a => a.ledger_id === currentLedger.id)
    .map(a => ({
      id: a.id,
      name: a.name,
      type: a.type,
      user_id: a.user_id,
      last_four_digits: a.last_four_digits,
      card_number: a.card_number,
      issuer_bank: a.issuer_bank,
      billing_cycle_date: a.billing_cycle_date,
      payment_due_day: a.payment_due_day ?? null,
      balance: a.balance,
      color: a.color,
      icon: a.icon,
      sort_order: a.sort_order,
    })),
  transactions: transactions.map(t => {
    const isMemo = t.type === 'memo';
    const decodedPrev = isMemo ? decodeMemoMerchantTag(t.merchant) : undefined;
    const isRelay = isMemo ? isMemoRelayEnabled(t) : false;
    const relayOffset = isMemo && isRelay ? getMemoRelayOffsetDays(t) : undefined;
    const encodedMerchant = isMemo
      ? encodeMemoMerchantTag({
          reminderDate: t.reminder_date || decodedPrev?.reminderDate,
          reminderCalendar: t.reminder_calendar || decodedPrev?.reminderCalendar,
          reminderRepeat: t.reminder_repeat || decodedPrev?.reminderRepeat,
          reminderTarget: t.reminder_target || decodedPrev?.reminderTarget,
          completedBy: t.completed_by || decodedPrev?.completedBy,
          completedAt: t.completed_at || decodedPrev?.completedAt,
          isPinned: t.is_pinned !== undefined ? t.is_pinned : decodedPrev?.isPinned,
          isRelay,
          relayOffsetDays: relayOffset,
        })
      : t.merchant;
    const exportedNote = isMemo ? (t.note || '') : ensureInvoiceTagInNote(t);

    return {
      id: t.id,
      creator_id: t.creator_id,
      created_at: t.created_at,
      updated_at: t.updated_at,
      amount: t.amount,
      type: t.type,
      reminder_date: t.reminder_date,
      reminder_calendar: t.reminder_calendar,
      reminder_repeat: t.reminder_repeat,
      reminder_target: t.reminder_target,
      reminder_relay: isMemo ? isRelay : undefined,
      reminder_relay_offset: isMemo && isRelay ? relayOffset : undefined,
      is_pinned: t.is_pinned,
      completed_by: t.completed_by,
      completed_at: t.completed_at,
      completion_note: t.completion_note,
      linked_transaction_id: t.linked_transaction_id,
      category_id: t.category_id,
      paid_by: t.paid_by,
      transacted_at: t.transacted_at,
      merchant: encodedMerchant,
      note: exportedNote,
      image_url: t.image_url,
      payment_method: t.payment_method,
      account_id: t.account_id,
      is_reconciled: t.is_reconciled,
      is_settled: t.is_settled,
      // 統一發票與雲端載具延伸明細
      invoice_number: t.invoice_number,
      invoice_period: t.invoice_period,
      invoice_random_code: t.invoice_random_code,
      invoice_status: t.invoice_status,
      invoice_prize_amount: t.invoice_prize_amount,
      invoice_prize_name: t.invoice_prize_name,
      invoice_sync_status: t.invoice_sync_status,
      cloud_synced_at: t.cloud_synced_at,
      cloud_reviewed_at: t.cloud_reviewed_at,
      invoice_dismissed_dup_ids: t.invoice_dismissed_dup_ids,
      invoice_items: t.invoice_items,
      cloud_carrier_name: t.cloud_carrier_name,
      // 多人分攤明細
      splits: t.splits,
    };
  }),
  statement_attachments: (statements || []).map(s => ({
    path: s.path,
    fileName: s.fileName,
    cardId: s.cardId,
    targetId: s.targetId || s.cardId,
    ruleId: s.ruleId,
    cycleKey: s.cycleKey,
    originalName: s.originalName,
    mimeType: s.mimeType,
    size: s.size,
    createdAt: s.createdAt,
    publicUrl: s.publicUrl,
  })),
  recurring_statement_attachments: (recurringStatements || []).map(s => ({
    path: s.path,
    fileName: s.fileName,
    cardId: s.cardId,
    targetId: s.targetId || s.cardId,
    ruleId: s.ruleId,
    cycleKey: s.cycleKey,
    originalName: s.originalName,
    mimeType: s.mimeType,
    size: s.size,
    createdAt: s.createdAt,
    publicUrl: s.publicUrl,
  })),
  recurring_rules: recurringRules
    .filter(r => !r.ledger_id || r.ledger_id === currentLedger.id)
    .map(r => ({
      id: r.id,
      name: r.name,
      amount_type: r.amount_type,
      default_amount: r.default_amount,
      category_id: r.category_id,
      merchant: r.merchant,
      paid_by: r.paid_by,
      payment_method: r.payment_method,
      account_id: r.account_id,
      frequency: r.frequency,
      due_day: r.due_day,
      bimonthly_start_month: r.bimonthly_start_month,
      is_active: r.is_active,
      last_recorded_period: r.last_recorded_period,
      is_installment: r.is_installment,
      total_installments: r.total_installments,
      current_installment: r.current_installment,
      installment_start_period: r.installment_start_period,
      note: r.note,
      created_at: r.created_at,
    })),
  payment_methods: paymentMethods.map(m => ({
    id: m.id,
    name: m.name,
    icon: m.icon,
    color: m.color,
    type: m.type,
    supports_credit_card: m.supports_credit_card,
    is_enabled: m.is_enabled,
    is_system: m.is_system,
    sort_order: m.sort_order,
  })),
  budget: budget || undefined,
  carrier_rules: (carrierRules && carrierRules.length > 0) ? carrierRules : undefined,
  timetables: (timetables || []).filter(t => !t.ledger_id || t.ledger_id === currentLedger.id),
});

export interface ExecuteLedgerRestoreContext {
  jsonStr: string;
  options?: { mode?: 'merge' | 'overwrite' };
  currentLedger: Ledger;
  setCurrentLedger: React.Dispatch<React.SetStateAction<Ledger>>;
  currentUser: Profile;
  memberAliasMap: Record<string, Profile>;
  deletedTxIdsRef: React.MutableRefObject<Set<string>>;
  setLedgers: React.Dispatch<React.SetStateAction<Ledger[]>>;
  members: Profile[];
  setMembers: React.Dispatch<React.SetStateAction<Profile[]>>;
  setMemberAliasMap: React.Dispatch<React.SetStateAction<Record<string, Profile>>>;
  categories: Category[];
  setCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  paymentAccounts: PaymentAccount[];
  setPaymentAccounts: React.Dispatch<React.SetStateAction<PaymentAccount[]>>;
  savePaymentAccountsToStorage: (accounts: PaymentAccount[]) => Promise<void>;
  transactions: Transaction[];
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  saveTransactionsToStorage: (txs: Transaction[]) => Promise<void>;
  recurringRules: RecurringRule[];
  setRecurringRules: React.Dispatch<React.SetStateAction<RecurringRule[]>>;
  saveRecurringRulesToStorage: (rules: RecurringRule[], targetLedgerId?: string) => Promise<void>;
  paymentMethods: CustomPaymentMethod[];
  setPaymentMethods: React.Dispatch<React.SetStateAction<CustomPaymentMethod[]>>;
  savePaymentMethodsToStorage: (methods: CustomPaymentMethod[]) => Promise<void>;
  effectiveIsOwner: boolean;
  isConfigured: boolean;
  supabase: any;
  cachedStatementsRef: React.MutableRefObject<StatementFile[]>;
  cachedRecurringStatementsRef: React.MutableRefObject<StatementFile[]>;
  cachedBudgetRef: React.MutableRefObject<LedgerBudget | null>;
  cachedCarrierRulesRef: React.MutableRefObject<CarrierRule[]>;
  setCurrentBudget?: React.Dispatch<React.SetStateAction<LedgerBudget | null>>;
  timetables?: LedgerTimetable[];
  replaceTimetablesLocally?: (targetLedgerId: string, nextList: LedgerTimetable[]) => Promise<void>;
}

/**
 * 執行完整 JSON 備份還原管線（含本機寫入、防跨帳本衝突、與 Supabase 雲端安全同步）
 */
export const executeLedgerRestore = async ({
  jsonStr,
  options,
  currentLedger,
  setCurrentLedger,
  currentUser,
  memberAliasMap,
  deletedTxIdsRef,
  setLedgers,
  members,
  setMembers,
  setMemberAliasMap,
  categories,
  setCategories,
  paymentAccounts,
  setPaymentAccounts,
  savePaymentAccountsToStorage,
  transactions,
  setTransactions,
  saveTransactionsToStorage,
  recurringRules,
  setRecurringRules,
  saveRecurringRulesToStorage,
  paymentMethods,
  setPaymentMethods,
  savePaymentMethodsToStorage,
  effectiveIsOwner,
  isConfigured,
  supabase,
  cachedStatementsRef,
  cachedRecurringStatementsRef,
  cachedBudgetRef,
  cachedCarrierRulesRef,
  setCurrentBudget,
  timetables = [],
  replaceTimetablesLocally,
}: ExecuteLedgerRestoreContext): Promise<{ success: boolean; message: string; restoredCount?: number }> => {
  if (!effectiveIsOwner) {
    return { success: false, message: '權限不足：只有帳本管理員才能回復帳本資料' };
  }
  const mode = options?.mode || 'merge';
  try {
    if (!jsonStr || typeof jsonStr !== 'string' || !jsonStr.trim()) {
      return { success: false, message: '請提供有效的 JSON 備份內容' };
    }

    let backup: any;
    try {
      backup = JSON.parse(jsonStr.trim());
    } catch {
      return { success: false, message: 'JSON 格式解析錯誤，請確認文字內容完整' };
    }

    if (!backup || typeof backup !== 'object') {
      return { success: false, message: '備份檔內容格式不正確' };
    }

    if (!Array.isArray(backup.transactions)) {
      return { success: false, message: '備份檔中缺少交易明細資料 (transactions)' };
    }

    const isRealCloud = Boolean(isConfigured && currentLedger?.id && !isDemoLedgerId(currentLedger.id));
    // 跨帳本還原防護：若備份檔來自不同帳本，強制生成全套全新 UUID，絕不重用原帳本 ID，杜絕跨帳本碰撞覆蓋原帳本卡片與設定
    const isCrossLedgerRestore = Boolean(backup.ledger?.id && currentLedger?.id && backup.ledger.id !== currentLedger.id);

    // 1. 還原/合併 家庭成員 (Members)
    let nextMembers = [...members];
    const memberIdMap: Record<string, string> = {};
    let activeAliasMap: Record<string, Profile> = buildMemberAliasMap(nextMembers, members);

    nextMembers.forEach(m => {
      if (m.id) {
        memberIdMap[m.id] = m.id;
      }
    });

    if (Array.isArray(backup.members) && backup.members.length > 0) {
      const validBackupMembers = backup.members.filter(
        (m: any) => m && (m.display_name || m.name)
      );

      if (mode === 'overwrite') {
        const newMemberList: Profile[] = [];
        if (currentUser?.id) {
          newMemberList.push({ ...currentUser });
          memberIdMap[currentUser.id] = currentUser.id;
        }

        for (const bm of validBackupMembers) {
          const rawName = (bm.display_name || bm.name || '').trim();
          const nameKey = rawName.toLowerCase();
          const backupId = bm.id;

          const existing = newMemberList.find(
            m => (backupId && m.id === backupId) ||
                 (m.display_name || '').trim().toLowerCase() === nameKey ||
                 (nameKey && (m.display_name || '').trim().toLowerCase().startsWith(nameKey)) ||
                 ((m.display_name || '').trim() && nameKey.startsWith((m.display_name || '').trim().toLowerCase()))
          );

          if (existing) {
            if (backupId) {
              memberIdMap[backupId] = existing.id;
            }
            if (bm.avatar_url && !existing.avatar_url) {
              existing.avatar_url = bm.avatar_url;
            }
            if (bm.custom_name && !existing.custom_name) {
              existing.custom_name = bm.custom_name;
            }
            if (bm.custom_avatar && !existing.custom_avatar) {
              existing.custom_avatar = bm.custom_avatar;
            }
            if (bm.mof_barcode && !existing.mof_barcode) {
              existing.mof_barcode = bm.mof_barcode;
            }
            if (bm.mof_sync_enabled !== undefined && existing.mof_sync_enabled === undefined) {
              existing.mof_sync_enabled = bm.mof_sync_enabled;
            }
            if (bm.mof_last_synced_at && !existing.mof_last_synced_at) {
              existing.mof_last_synced_at = bm.mof_last_synced_at;
            }
          } else {
            const isDemoConst = backupId?.startsWith('20000000');
            const targetId = (backupId && isValidUUID(backupId) && !isCrossLedgerRestore && (!isRealCloud || !isDemoConst))
              ? backupId
              : generateUUID();

            const prevMatched = members.find(m => m.id === targetId);
            const restoredProf: Profile = {
              id: targetId,
              display_name: rawName,
              avatar_url: bm.avatar_url || '😊',
              role: bm.role || 'member',
              email: prevMatched?.email,
              auth_email: prevMatched?.auth_email,
              auth_provider: prevMatched?.auth_provider,
              is_locked: prevMatched?.is_locked,
              custom_name: bm.custom_name || null,
              custom_avatar: bm.custom_avatar || null,
              mof_barcode: bm.mof_barcode || undefined,
              mof_sync_enabled: bm.mof_sync_enabled !== undefined ? bm.mof_sync_enabled : undefined,
              mof_last_synced_at: bm.mof_last_synced_at || undefined,
            };
            newMemberList.push(restoredProf);
            if (backupId) {
              memberIdMap[backupId] = targetId;
            }
          }
        }
        nextMembers = deduplicateMembers(newMemberList);
      } else {
        for (const bm of validBackupMembers) {
          const rawName = (bm.display_name || bm.name || '').trim();
          const nameKey = rawName.toLowerCase();
          const backupId = bm.id;

          const existing = nextMembers.find(
            m => (backupId && m.id === backupId) ||
                 (m.display_name || '').trim().toLowerCase() === nameKey ||
                 (nameKey && (m.display_name || '').trim().toLowerCase().startsWith(nameKey)) ||
                 ((m.display_name || '').trim() && nameKey.startsWith((m.display_name || '').trim().toLowerCase()))
          );

          if (existing) {
            if (backupId) {
              memberIdMap[backupId] = existing.id;
            }
            if (bm.custom_name && !existing.custom_name) {
              existing.custom_name = bm.custom_name;
            }
            if (bm.custom_avatar && !existing.custom_avatar) {
              existing.custom_avatar = bm.custom_avatar;
            }
            if (bm.mof_barcode && !existing.mof_barcode) {
              existing.mof_barcode = bm.mof_barcode;
            }
            if (bm.mof_sync_enabled !== undefined && existing.mof_sync_enabled === undefined) {
              existing.mof_sync_enabled = bm.mof_sync_enabled;
            }
            if (bm.mof_last_synced_at && !existing.mof_last_synced_at) {
              existing.mof_last_synced_at = bm.mof_last_synced_at;
            }
          } else {
            const isDemoConst = backupId?.startsWith('20000000');
            const targetId = (backupId && isValidUUID(backupId) && !isCrossLedgerRestore && (!isRealCloud || !isDemoConst))
              ? backupId
              : generateUUID();

            const newProf: Profile = {
              id: targetId,
              display_name: rawName,
              avatar_url: bm.avatar_url || '😊',
              role: bm.role || 'member',
              custom_name: bm.custom_name || null,
              custom_avatar: bm.custom_avatar || null,
              mof_barcode: bm.mof_barcode || undefined,
              mof_sync_enabled: bm.mof_sync_enabled !== undefined ? bm.mof_sync_enabled : undefined,
              mof_last_synced_at: bm.mof_last_synced_at || undefined,
            };
            nextMembers.push(newProf);
            if (backupId) {
              memberIdMap[backupId] = targetId;
            }
          }
        }
        nextMembers = deduplicateMembers(nextMembers);
      }

      setMembers(nextMembers);
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.MEMBERS), JSON.stringify(nextMembers));
      if (currentLedger?.id) {
        await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(nextMembers));
      }

      // 若為已連線之 Supabase 雲端帳本，僅對雲端尚無的成員補寫 profiles（絕不覆蓋既有成員信箱與鎖定狀態），
      // 並以 (ledger_id, user_id) 複合鍵安全 upsert ledger_members
      if (isRealCloud) {
        try {
          let existingProfileIds = new Set<string>();
          let profileCheckOk = false;
          try {
            const { data: existingProfRows, error: profSelErr } = await supabase
              .from('profiles')
              .select('id')
              .in('id', nextMembers.map(m => m.id));
            if (!profSelErr && Array.isArray(existingProfRows)) {
              existingProfileIds = new Set(existingProfRows.map((r: any) => r.id));
              profileCheckOk = true;
            }
          } catch {}

          for (const m of nextMembers) {
            if (!profileCheckOk || !existingProfileIds.has(m.id)) {
              try {
                await supabase.from('profiles').upsert(
                  {
                    id: m.id,
                    display_name: m.display_name,
                    avatar_url: m.avatar_url || '😊',
                    email: `${(m.display_name || 'member').toLowerCase()}@family.local`,
                  },
                  { onConflict: 'id', ignoreDuplicates: true }
                );
              } catch {}
            }
            try {
              await supabase.from('ledger_members').upsert(
                {
                  ledger_id: currentLedger.id,
                  user_id: m.id,
                  role: m.role || 'member',
                  custom_name: m.custom_name || null,
                  custom_avatar: m.custom_avatar || null,
                },
                { onConflict: 'ledger_id,user_id' }
              );
            } catch {}
          }
        } catch (e) {
          console.warn('雲端還原同步成員名冊失敗:', e);
        }
      }

      const updatedAliasMap = buildMemberAliasMap(nextMembers, nextMembers);
      activeAliasMap = updatedAliasMap;
      setMemberAliasMap(updatedAliasMap);
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.ALIAS_MAP), JSON.stringify(updatedAliasMap));
      if (currentLedger?.id) {
        await AsyncStorage.setItem(`${STORAGE_KEYS.ALIAS_MAP}_${currentLedger.id}`, JSON.stringify(updatedAliasMap));
      }

      for (const [origId, mappedId] of Object.entries(memberIdMap)) {
        const canonical = activeAliasMap[mappedId] || nextMembers.find(m => m.id === mappedId);
        if (canonical) {
          memberIdMap[origId] = canonical.id;
        }
      }
    }

    // 2. 還原/合併 自訂分類
    let referenceCategories: Category[] = [...categories];
    if (isRealCloud && currentLedger?.id) {
      try {
        const { data: cloudCats, error: cloudCatErr } = await supabase
          .from('categories')
          .select('*')
          .eq('ledger_id', currentLedger.id);
        if (!cloudCatErr && Array.isArray(cloudCats) && cloudCats.length > 0) {
          referenceCategories = deduplicateCategories(
            [...cloudCats, ...categories],
            currentLedger.id
          ).categories;
        }
      } catch {}
    }

    let nextCategories = [...referenceCategories];
    const categoryIdMap: Record<string, string> = {};

    nextCategories.forEach(c => {
      if (c.id) categoryIdMap[c.id] = c.id;
    });

    if (Array.isArray(backup.categories) && backup.categories.length > 0) {
      const findExistingByKey = (cat: any, pool: Category[]): Category | undefined => {
        const key = normalizeCategoryKey(cat?.type, cat?.name);
        return (
          pool.find(
            c =>
              normalizeCategoryKey(c.type, c.name) === key &&
              isValidUUID(c.id) &&
              !c.id.startsWith('30000000')
          ) ||
          pool.find(c => normalizeCategoryKey(c.type, c.name) === key) ||
          (cat?.id ? pool.find(c => c.id === cat.id) : undefined)
        );
      };

      if (mode === 'overwrite') {
        const validBackupCats = backup.categories.filter((c: any) => c && c.name && c.id);
        if (validBackupCats.length > 0) {
          nextCategories = validBackupCats.map((bc: any) => {
            const existingSame = findExistingByKey(bc, referenceCategories);
            const isDemoConst = bc.id?.startsWith('30000000');
            const targetId =
              existingSame && isValidUUID(existingSame.id) && !existingSame.id.startsWith('30000000')
                ? existingSame.id
                : (bc.id && isValidUUID(bc.id) && !isCrossLedgerRestore && (!isRealCloud || !isDemoConst))
                  ? bc.id
                  : generateUUID();
            if (bc.id) categoryIdMap[bc.id] = targetId;
            return {
              id: targetId,
              ledger_id: currentLedger?.id,
              name: bc.name.trim(),
              icon: bc.icon || '📝',
              color: bc.color || '#6B7280',
              type: bc.type || 'expense',
              sort_order: bc.sort_order || 1,
            };
          });
        }
      } else {
        backup.categories.forEach((bc: any) => {
          if (!bc || !bc.name) return;
          const existing = findExistingByKey(bc, nextCategories);
          if (existing) {
            if (bc.id) categoryIdMap[bc.id] = existing.id;
          } else {
            const isDemoConst = bc.id?.startsWith('30000000');
            const targetId = (bc.id && isValidUUID(bc.id) && !isCrossLedgerRestore && (!isRealCloud || !isDemoConst))
              ? bc.id
              : generateUUID();
            const newCat = {
              id: targetId,
              ledger_id: currentLedger?.id,
              name: bc.name.trim(),
              icon: bc.icon || '📝',
              color: bc.color || '#6B7280',
              type: bc.type || 'expense',
              sort_order: bc.sort_order || nextCategories.length + 1,
            };
            nextCategories.push(newCat);
            if (bc.id) categoryIdMap[bc.id] = targetId;
          }
        });
      }

      const { categories: cleanNextCategories, aliasMap: dedupAliasMap } = deduplicateCategories(
        nextCategories,
        currentLedger?.id
      );
      nextCategories = cleanNextCategories;
      Object.entries(categoryIdMap).forEach(([srcId, mappedId]) => {
        if (dedupAliasMap[mappedId]) {
          categoryIdMap[srcId] = dedupAliasMap[mappedId];
        }
      });
      Object.entries(dedupAliasMap).forEach(([dupId, canonicalId]) => {
        if (!categoryIdMap[dupId]) {
          categoryIdMap[dupId] = canonicalId;
        }
      });

      setCategories(nextCategories);
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(nextCategories));
      if (currentLedger?.id) {
        await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(nextCategories));
      }
      if (isRealCloud) {
        try {
          for (const cat of nextCategories) {
            if (cat.id && isValidUUID(cat.id) && !cat.id.startsWith('30000000')) {
              await supabase.rpc('secure_add_category', {
                p_category: {
                  ...cat,
                  ledger_id: currentLedger.id,
                },
              });
            }
          }
        } catch (catSyncErr) {
          console.warn('雲端還原同步分類失敗:', catSyncErr);
        }
      }
    }

    // 3. 還原/合併 支付卡片與帳戶
    let nextAccounts = (paymentAccounts || []).filter(a => a.ledger_id === currentLedger.id).map(a => ({ ...a }));
    const accountIdMap: Record<string, string> = {};

    nextAccounts.forEach(a => {
      if (a.id) accountIdMap[a.id] = a.id;
    });

    if (Array.isArray(backup.payment_accounts) && backup.payment_accounts.length > 0) {
      const resolveMappedUserId = (ba: any) => {
        let mappedUserId = ba.user_id;
        if (ba.user_id) {
          if (memberIdMap[ba.user_id]) {
            mappedUserId = memberIdMap[ba.user_id];
          } else if (activeAliasMap && activeAliasMap[ba.user_id]) {
            mappedUserId = activeAliasMap[ba.user_id].id;
          } else if (!nextMembers.some(m => m.id === ba.user_id)) {
            const matchedMember = nextMembers.find(m => {
              const dName = (m.display_name || '').trim().toLowerCase();
              const bName = (ba.name || '').trim().toLowerCase();
              if (!dName || !bName) return false;
              return bName.includes(dName) ||
                     (dName.length >= 1 && bName.includes(dName[0])) ||
                     (dName.length >= 1 && bName.startsWith(dName[0]));
            });
            mappedUserId = matchedMember ? matchedMember.id : undefined;
          }
        }
        return mappedUserId;
      };

      const processAccount = (ba: any): PaymentAccount => {
        let mappedUserId = resolveMappedUserId(ba);

        if (!mappedUserId) {
          const existingInLedger = nextAccounts.find(
            a => a.id === ba.id || (a.name === ba.name && a.last_four_digits === ba.last_four_digits)
          );
          if (existingInLedger && existingInLedger.user_id) {
            mappedUserId = existingInLedger.user_id;
          }
        }

        const isDemoConst = ba.id?.startsWith('50000000');
        const targetId = (ba.id && isValidUUID(ba.id) && !isCrossLedgerRestore && (!isRealCloud || !isDemoConst))
          ? ba.id
          : generateUUID();

        if (ba.id) {
          accountIdMap[ba.id] = targetId;
        }

        return {
          ...ba,
          id: targetId,
          user_id: mappedUserId,
          ledger_id: currentLedger.id,
        };
      };

      if (mode === 'overwrite') {
        nextAccounts = backup.payment_accounts
          .filter((a: any) => a && a.name)
          .map(processAccount);
      } else {
        backup.payment_accounts.forEach((ba: any) => {
          if (!ba || !ba.name) return;
          const existingIndex = nextAccounts.findIndex(
            a => a.id === ba.id || (a.name === ba.name && (a.last_four_digits || '') === (ba.last_four_digits || ''))
          );
          if (existingIndex >= 0) {
            const existing = nextAccounts[existingIndex];
            if (ba.id) accountIdMap[ba.id] = existing.id;
            const resolvedUid = resolveMappedUserId(ba);
            nextAccounts[existingIndex] = {
              ...existing,
              issuer_bank: existing.issuer_bank || ba.issuer_bank || undefined,
              payment_due_day: existing.payment_due_day ?? (ba.payment_due_day ?? undefined),
              card_number: existing.card_number || ba.card_number || undefined,
              billing_cycle_date: existing.billing_cycle_date ?? ba.billing_cycle_date,
              last_four_digits: existing.last_four_digits || ba.last_four_digits || undefined,
              user_id: existing.user_id || resolvedUid || undefined,
              color: existing.color || ba.color || undefined,
              icon: existing.icon || ba.icon || undefined,
              sort_order: existing.sort_order ?? ba.sort_order,
              balance:
                existing.balance === 0 && typeof ba.balance === 'number' && ba.balance !== 0
                  ? ba.balance
                  : existing.balance,
            };
          } else {
            nextAccounts.push(processAccount(ba));
          }
        });
      }
      setPaymentAccounts(nextAccounts);
      await savePaymentAccountsToStorage(nextAccounts);

      // 同步卡片至 Supabase 雲端 (若為已連線雲端帳本)
      if (isRealCloud) {
        try {
          const accountsToSync = nextAccounts.map(acc => {
            const validUserId = acc.user_id && (nextMembers.some(m => m.id === acc.user_id) || (activeAliasMap && activeAliasMap[acc.user_id]))
              ? (activeAliasMap && activeAliasMap[acc.user_id] ? activeAliasMap[acc.user_id].id : acc.user_id)
              : (acc.user_id || null);

            return {
              id: acc.id,
              ledger_id: currentLedger.id,
              name: acc.name,
              type: acc.type,
              user_id: validUserId,
              last_four_digits: acc.last_four_digits || '',
              card_number: acc.card_number || null,
              issuer_bank: acc.issuer_bank || null,
              billing_cycle_date: acc.billing_cycle_date ?? (acc.type === 'credit_card' ? 1 : null),
              payment_due_day: acc.payment_due_day ?? null,
              balance: acc.balance || 0,
              color: acc.color || '#3B82F6',
              icon: acc.icon || '💳',
              sort_order: acc.sort_order || 1,
            };
          });
          for (const acc of accountsToSync) {
            const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_add_payment_account', { p_account: acc });
            if (rpcErr || rpcRes?.success === false) {
              await supabase.from('payment_accounts').upsert(acc, { onConflict: 'id' });
            }
          }
        } catch (e) {
          console.warn('雲端還原同步卡片帳戶失敗:', e);
        }
      }
    }

    // 3.5 還原/合併 週期扣款規則 (Recurring Rules)
    let nextRecurringRules = [...recurringRules];
    const recurringRuleIdMap: Record<string, string> = {};
    nextRecurringRules.forEach(r => {
      if (r.id) recurringRuleIdMap[r.id] = r.id;
    });

    if (Array.isArray(backup.recurring_rules) && backup.recurring_rules.length > 0) {
      const processRule = (br: any): RecurringRule => {
        let mappedPaidBy = br.paid_by;
        if (br.paid_by && memberIdMap[br.paid_by]) {
          mappedPaidBy = memberIdMap[br.paid_by];
        } else if (currentUser?.id) {
          mappedPaidBy = currentUser.id;
        }

        let mappedCategoryId = br.category_id;
        if (br.category_id && categoryIdMap[br.category_id]) {
          mappedCategoryId = categoryIdMap[br.category_id];
        }

        let mappedAccountId = br.account_id;
        if (br.account_id && accountIdMap[br.account_id]) {
          mappedAccountId = accountIdMap[br.account_id];
        }

        const targetRuleId = (!isCrossLedgerRestore && br.id && isValidUUID(br.id)) ? br.id : generateUUID();
        if (br.id) {
          recurringRuleIdMap[br.id] = targetRuleId;
        }

        return {
          ...br,
          id: targetRuleId,
          ledger_id: currentLedger.id,
          paid_by: mappedPaidBy,
          category_id: mappedCategoryId || nextCategories[0]?.id || '',
          account_id: mappedAccountId,
          is_installment: br.is_installment,
          total_installments: br.total_installments,
          current_installment: br.current_installment,
          installment_start_period: br.installment_start_period,
          created_at: br.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
      };

      if (mode === 'overwrite') {
        nextRecurringRules = backup.recurring_rules
          .filter((r: any) => r && r.name)
          .map(processRule);
      } else {
        backup.recurring_rules.forEach((br: any) => {
          if (!br || !br.name) return;
          const existing = nextRecurringRules.find(r => r.id === br.id || r.name === br.name);
          if (existing) {
            if (br.id) recurringRuleIdMap[br.id] = existing.id;
          } else {
            nextRecurringRules.push(processRule(br));
          }
        });
      }
      setRecurringRules(nextRecurringRules);
      await saveRecurringRulesToStorage(nextRecurringRules, currentLedger.id);

      if (isRealCloud && nextRecurringRules.length > 0) {
        try {
          const rulesToUpsert = nextRecurringRules.map(r => ({
            id: r.id,
            ledger_id: currentLedger.id,
            name: r.name,
            amount_type: r.amount_type || 'variable',
            default_amount: Number(r.default_amount) || 0,
            category_id: r.category_id || null,
            merchant: r.merchant || null,
            paid_by: r.paid_by || null,
            payment_method: r.payment_method || 'credit_card',
            account_id: r.account_id && !r.account_id.startsWith('50000000') ? r.account_id : null,
            frequency: r.frequency || 'monthly',
            due_day: r.due_day || 1,
            bimonthly_start_month: r.bimonthly_start_month || null,
            is_active: r.is_active ?? true,
            last_recorded_period: r.last_recorded_period || null,
            is_installment: Boolean(r.is_installment),
            total_installments: r.total_installments || null,
            current_installment: r.current_installment || 1,
            installment_start_period: r.installment_start_period || null,
            note: r.note || null,
          }));
          const { error: ruleBatchErr } = await supabase.from('recurring_rules').upsert(rulesToUpsert, { onConflict: 'id' });
          if (ruleBatchErr) {
            for (const ruleRow of rulesToUpsert) {
              try {
                await supabase.from('recurring_rules').upsert(ruleRow, { onConflict: 'id' });
              } catch {}
            }
          }
        } catch (ruleCloudErr) {
          console.warn('雲端還原同步週期規則失敗:', ruleCloudErr);
        }
      }
    }

    // 3.6 還原/合併 自訂付款方式 (Payment Methods)
    let nextPaymentMethods = [...paymentMethods];
    const paymentMethodIdMap: Record<string, string> = {};
    nextPaymentMethods.forEach(m => {
      if (m.id) paymentMethodIdMap[m.id] = m.id;
    });

    if (Array.isArray(backup.payment_methods) && backup.payment_methods.length > 0) {
      if (mode === 'overwrite') {
        nextPaymentMethods = backup.payment_methods
          .filter((bm: any) => bm && bm.name)
          .map((bm: any) => {
            const targetId = resolveRestoredPaymentMethodId(bm, isCrossLedgerRestore);
            if (bm.id) paymentMethodIdMap[bm.id] = targetId;
            return {
              id: targetId,
              ledger_id: currentLedger.id,
              name: bm.name,
              icon: bm.icon || '💳',
              color: bm.color || '#6366F1',
              type: bm.type || 'other',
              supports_credit_card: !!bm.supports_credit_card,
              is_enabled: bm.is_enabled !== false,
              is_system: SYSTEM_PAYMENT_METHOD_IDS.has(targetId) ? true : !!bm.is_system,
              sort_order: bm.sort_order || 1,
              created_at: new Date().toISOString(),
            };
          });
      } else {
        backup.payment_methods.forEach((bm: any) => {
          if (!bm || !bm.name) return;
          const existingIndex = nextPaymentMethods.findIndex(m => m.id === bm.id || m.name === bm.name);
          if (existingIndex >= 0) {
            const existing = nextPaymentMethods[existingIndex];
            if (bm.id) paymentMethodIdMap[bm.id] = existing.id;
            nextPaymentMethods[existingIndex] = {
              ...existing,
              icon: existing.icon || bm.icon || '💳',
              color: existing.color || bm.color || '#6366F1',
              type: existing.type || bm.type || 'other',
              supports_credit_card: existing.supports_credit_card ?? !!bm.supports_credit_card,
              is_enabled: bm.is_enabled !== false,
              sort_order: bm.sort_order ?? existing.sort_order,
            };
          } else {
            const targetId = resolveRestoredPaymentMethodId(bm, isCrossLedgerRestore);
            if (bm.id) paymentMethodIdMap[bm.id] = targetId;
            nextPaymentMethods.push({
              id: targetId,
              ledger_id: currentLedger.id,
              name: bm.name,
              icon: bm.icon || '💳',
              color: bm.color || '#6366F1',
              type: bm.type || 'other',
              supports_credit_card: !!bm.supports_credit_card,
              is_enabled: bm.is_enabled !== false,
              is_system: SYSTEM_PAYMENT_METHOD_IDS.has(targetId) ? true : !!bm.is_system,
              sort_order: bm.sort_order || nextPaymentMethods.length + 1,
              created_at: new Date().toISOString(),
            });
          }
        });
      }
      setPaymentMethods(nextPaymentMethods);
      await savePaymentMethodsToStorage(nextPaymentMethods);

      if (isRealCloud && nextPaymentMethods.length > 0) {
        try {
          const methodsToUpsert = nextPaymentMethods.map(m => ({
            id: m.id,
            ledger_id: currentLedger.id,
            name: m.name,
            icon: m.icon || '📱',
            color: m.color || '#0055B8',
            type: m.type || 'other',
            supports_credit_card: Boolean(m.supports_credit_card),
            is_system: Boolean(m.is_system),
            sort_order: m.sort_order || 1,
          }));
          await supabase.from('payment_methods').upsert(methodsToUpsert, { onConflict: 'ledger_id,id' });
        } catch (pmCloudErr) {
          console.warn('雲端還原同步付款方式失敗:', pmCloudErr);
        }
      }
    }

    // 4. 還原/合併 交易明細
    const backupTxs = Array.isArray(backup.transactions) ? backup.transactions : [];
    const targetLedgerId = currentLedger.id;
    const fallbackPayerId = currentUser?.id || nextMembers[0]?.id || 'unknown';

    // 覆蓋模式先刪除舊交易（可能觸發墓碑寫入），再清空本機與雲端墓碑名冊，防止任何還原紀錄被刪除快取或墓碑阻擋
    if (mode === 'overwrite' && isRealCloud) {
      try {
        await supabase.from('transactions').delete().eq('ledger_id', targetLedgerId);
      } catch (e) {
        console.warn('覆蓋模式清空舊交易失敗:', e);
      }
    }

    deletedTxIdsRef.current.clear();
    try {
      await AsyncStorage.removeItem(getScopedStorageKey(STORAGE_KEYS.DELETED_TX_IDS));
      await AsyncStorage.removeItem(`${STORAGE_KEYS.DELETED_TX_IDS}_${targetLedgerId}`);
      if (isRealCloud) {
        await supabase.from('deleted_transactions').delete().eq('ledger_id', targetLedgerId);
      }
    } catch {}

    const existingFingerprints = new Set(
      transactions.map(t => `${t.type}_${Number(t.amount)}_${t.transacted_at}_${t.merchant || ''}_${t.note || ''}`)
    );

    const txIdMap: Record<string, string> = {};
    for (const t of backupTxs) {
      if (t && t.id) {
        txIdMap[t.id] = generateUUID();
      }
    }

    const sanitizedTxs: Transaction[] = [];

    for (const t of backupTxs) {
      if (!t || isNaN(Number(t.amount))) continue;

      const fingerprint = `${t.type}_${Number(t.amount)}_${t.transacted_at}_${t.merchant || ''}_${t.note || ''}`;
      if (mode === 'merge' && existingFingerprints.has(fingerprint)) {
        continue;
      }

      const targetCatId = t.category_id && categoryIdMap[t.category_id] ? categoryIdMap[t.category_id] : t.category_id;
      const matchedCategory = nextCategories.find(c => c.id === targetCatId) || nextCategories[0];

      let resolvedPaidBy = fallbackPayerId;
      if (t.paid_by) {
        if (memberIdMap[t.paid_by]) {
          resolvedPaidBy = memberIdMap[t.paid_by];
        } else if (nextMembers.some(m => m.id === t.paid_by)) {
          resolvedPaidBy = t.paid_by;
        } else if (memberAliasMap[t.paid_by]) {
          resolvedPaidBy = memberAliasMap[t.paid_by].id;
        }
      }

      let resolvedCreatorId = currentUser.id;
      if (t.creator_id) {
        if (memberIdMap[t.creator_id]) {
          resolvedCreatorId = memberIdMap[t.creator_id];
        } else if (nextMembers.some(m => m.id === t.creator_id)) {
          resolvedCreatorId = t.creator_id;
        }
      }

      let resolvedAccountId = t.account_id;
      if (resolvedAccountId && accountIdMap[resolvedAccountId]) {
        resolvedAccountId = accountIdMap[resolvedAccountId];
      }

      let resolvedPaymentMethod = t.payment_method || 'cash';
      if (resolvedPaymentMethod && paymentMethodIdMap[resolvedPaymentMethod]) {
        resolvedPaymentMethod = paymentMethodIdMap[resolvedPaymentMethod];
      }

      let resolvedLinkedTxId: string | undefined = undefined;
      if (typeof t.linked_transaction_id === 'string' && t.linked_transaction_id.trim()) {
        if (t.linked_transaction_id.startsWith('rec_')) {
          const origRuleId = t.linked_transaction_id.slice(4);
          const mappedRuleId = recurringRuleIdMap[origRuleId] || origRuleId;
          resolvedLinkedTxId = `rec_${mappedRuleId}`;
        } else {
          resolvedLinkedTxId =
            txIdMap[t.linked_transaction_id] ||
            accountIdMap[t.linked_transaction_id] ||
            t.linked_transaction_id;
        }
      }

      const freshTxId = (t.id && txIdMap[t.id]) ? txIdMap[t.id] : generateUUID();

      // 待辦與生活備忘資訊解析
      const decodedMemo = decodeMemoMerchantTag(t.merchant);
      const isBackupMemo = t.type === 'memo' || (t.type === 'transfer' && Number(t.amount) === 0) || decodedMemo.isMemo;
      const restoredType: TransactionType = isBackupMemo ? 'memo' : (t.type === 'income' ? 'income' : (t.type === 'transfer' ? 'transfer' : 'expense'));

      const restoredReminderDate = t.reminder_date || decodedMemo.reminderDate || undefined;
      const restoredReminderCal = t.reminder_calendar || decodedMemo.reminderCalendar || undefined;
      const restoredReminderRep = t.reminder_repeat || decodedMemo.reminderRepeat || undefined;
      const restoredReminderTarget = t.reminder_target || decodedMemo.reminderTarget || 'family';
      const restoredCompletedBy = t.completed_by ? (memberIdMap[t.completed_by] || t.completed_by) : (decodedMemo.completedBy ? (memberIdMap[decodedMemo.completedBy] || decodedMemo.completedBy) : undefined);
      const restoredCompletedAt = t.completed_at || decodedMemo.completedAt || undefined;
      const restoredCompletionNote = t.completion_note || undefined;

      const isPinned = isBackupMemo ? Boolean(t.is_pinned || decodedMemo.isPinned) : undefined;
      const restoredIsRelay = isBackupMemo
        ? Boolean(t.reminder_relay !== undefined ? t.reminder_relay : decodedMemo.isRelay)
        : false;
      const restoredRelayOffset = (isBackupMemo && restoredIsRelay)
        ? (t.reminder_relay_offset !== undefined && t.reminder_relay_offset !== null && Number.isFinite(t.reminder_relay_offset)
            ? Math.trunc(t.reminder_relay_offset)
            : decodedMemo.relayOffsetDays)
        : undefined;
      const restoredMerchant = isBackupMemo
        ? encodeMemoMerchantTag({
            reminderDate: restoredReminderDate,
            reminderCalendar: restoredReminderCal,
            reminderRepeat: restoredReminderRep,
            reminderTarget: restoredReminderTarget,
            completedBy: restoredCompletedBy,
            completedAt: restoredCompletedAt,
            isPinned: isPinned,
            isRelay: restoredIsRelay,
            relayOffsetDays: restoredRelayOffset,
          })
        : (t.merchant || undefined);

      // 分攤明細 (splits) 成員 ID 重新對齊
      let restoredSplits = t.splits;
      if (Array.isArray(t.splits) && t.splits.length > 0) {
        restoredSplits = t.splits.map((s: any) => ({
          ...s,
          id: generateUUID(),
          transaction_id: freshTxId,
          user_id: memberIdMap[s.user_id] || s.user_id,
        }));
      }

      const rawDismissedDupIds: string[] | undefined =
        Array.isArray(t.invoice_dismissed_dup_ids) && t.invoice_dismissed_dup_ids.length > 0
          ? t.invoice_dismissed_dup_ids.filter((id: any): id is string => typeof id === 'string' && id.trim().length > 0)
          : decodeInvoiceTag(t.note)?.dismissedDupIds;
      const remappedDismissedDupIds: string[] | undefined =
        rawDismissedDupIds && rawDismissedDupIds.length > 0
          ? Array.from(
              new Set<string>(
                rawDismissedDupIds
                  .map((id: string) => txIdMap[id] || id)
                  .filter((id): id is string => Boolean(id))
              )
            )
          : undefined;

      const restoredNote = isBackupMemo
        ? (t.note || '')
        : ensureInvoiceTagInNote({
            ...t,
            invoice_dismissed_dup_ids: remappedDismissedDupIds,
          });

      const baseTx: Transaction = {
        id: freshTxId,
        ledger_id: targetLedgerId,
        creator_id: resolvedCreatorId,
        category_id: matchedCategory?.id || targetCatId,
        amount: isBackupMemo ? 0 : Number(t.amount),
        type: restoredType,
        reminder_date: restoredReminderDate,
        reminder_calendar: restoredReminderCal,
        reminder_repeat: restoredReminderRep,
        reminder_target: restoredReminderTarget,
        reminder_relay: isBackupMemo ? restoredIsRelay : undefined,
        reminder_relay_offset: (isBackupMemo && restoredIsRelay) ? restoredRelayOffset : undefined,
        is_pinned: isPinned,
        completed_by: restoredCompletedBy,
        completed_at: restoredCompletedAt,
        completion_note: restoredCompletionNote,
        linked_transaction_id: resolvedLinkedTxId,
        paid_by: resolvedPaidBy,
        transacted_at: t.transacted_at || new Date().toISOString(),
        merchant: restoredMerchant,
        note: restoredNote,
        image_url: t.image_url || undefined,
        payment_method: resolvedPaymentMethod,
        account_id: resolvedAccountId || undefined,
        is_reconciled: Boolean(t.is_reconciled),
        category: matchedCategory,
        is_settled: t.is_settled ?? false,
        created_at: t.created_at || new Date().toISOString(),
        updated_at: t.updated_at || new Date().toISOString(),
        // 發票延伸明細
        invoice_number: t.invoice_number || undefined,
        invoice_period: t.invoice_period || undefined,
        invoice_random_code: t.invoice_random_code || undefined,
        invoice_status: t.invoice_status || undefined,
        invoice_prize_amount: t.invoice_prize_amount || undefined,
        invoice_prize_name: t.invoice_prize_name || undefined,
        invoice_sync_status: t.invoice_sync_status || undefined,
        cloud_synced_at: t.cloud_synced_at || undefined,
        cloud_reviewed_at: t.cloud_reviewed_at || undefined,
        invoice_dismissed_dup_ids: remappedDismissedDupIds,
        invoice_items: t.invoice_items || undefined,
        cloud_carrier_name: t.cloud_carrier_name || undefined,
        splits: restoredSplits,
      };

      const hydratedTx = hydrateTransactionWithInvoice(baseTx);
      sanitizedTxs.push({
        ...baseTx,
        ...hydratedTx,
        invoice_sync_status: hydratedTx.invoice_sync_status || baseTx.invoice_sync_status,
        cloud_synced_at: hydratedTx.cloud_synced_at || baseTx.cloud_synced_at,
        cloud_reviewed_at: hydratedTx.cloud_reviewed_at || baseTx.cloud_reviewed_at,
        invoice_dismissed_dup_ids: hydratedTx.invoice_dismissed_dup_ids || baseTx.invoice_dismissed_dup_ids,
        cloud_carrier_name: hydratedTx.cloud_carrier_name || baseTx.cloud_carrier_name,
        invoice_items: baseTx.invoice_items,
        splits: baseTx.splits,
      });
    }

    let finalTxs: Transaction[];
    if (mode === 'overwrite') {
      finalTxs = sanitizedTxs;
    } else {
      finalTxs = [...transactions, ...sanitizedTxs];
    }

    finalTxs.sort((a, b) => new Date(b.transacted_at).getTime() - new Date(a.transacted_at).getTime());

    setTransactions(finalTxs);
    await saveTransactionsToStorage(finalTxs);

    // 同步還原交易至 Supabase 雲端 (若為已連線雲端帳本)
    if (isRealCloud && sanitizedTxs.length > 0) {
      try {
        const txsToUpsert = sanitizedTxs.map(t =>
          buildCloudTransactionUpsertRow(t, {
            fallbackCreatorId: currentUser?.id,
          })
        );

        for (let i = 0; i < txsToUpsert.length; i += 500) {
          const batch = txsToUpsert.slice(i, i + 500);
          const { error: batchErr } = await supabase.from('transactions').upsert(batch, { onConflict: 'id' });
          if (batchErr) {
            await supabase.rpc('secure_batch_add_transactions', { p_transactions: batch });
          }
        }

        // 同步還原多人分攤明細至 Supabase 雲端 (若有分攤記錄)
        const allSplitsToSync: any[] = [];
        for (const st of sanitizedTxs) {
          if (Array.isArray(st.splits) && st.splits.length > 0) {
            for (const sp of st.splits) {
              allSplitsToSync.push({
                id: sp.id,
                transaction_id: sp.transaction_id,
                user_id: sp.user_id,
                split_amount: sp.split_amount,
                is_settled: sp.is_settled ?? false,
                settled_at: sp.settled_at || null,
              });
            }
          }
        }
        if (allSplitsToSync.length > 0) {
          try {
            for (let i = 0; i < allSplitsToSync.length; i += 500) {
              const splitBatch = allSplitsToSync.slice(i, i + 500);
              await supabase.from('transaction_splits').upsert(splitBatch, { onConflict: 'id' });
            }
          } catch (splitErr) {
            console.warn('雲端還原同步分攤明細失敗 (非阻斷):', splitErr);
          }
        }
      } catch (cloudErr) {
        console.warn('雲端還原同步交易失敗:', cloudErr);
      }
    }

    // 5. 還原/合併 電子帳單與繳費單附件清單 (Statement Attachments)
    const stmtsFromBackup = backup.statement_attachments || backup.statements;
    if (Array.isArray(stmtsFromBackup) && stmtsFromBackup.length > 0) {
      try {
        const mappedStmts: StatementFile[] = stmtsFromBackup.map((bs: StatementFile) => {
          if (!bs) return bs;
          const mappedCardId = (bs.cardId && accountIdMap[bs.cardId]) ? accountIdMap[bs.cardId] : bs.cardId;
          const mappedTargetId = (bs.targetId && accountIdMap[bs.targetId]) ? accountIdMap[bs.targetId] : (mappedCardId || bs.targetId);
          return {
            ...bs,
            cardId: mappedCardId,
            targetId: mappedTargetId,
          };
        });

        let mergedStatements = [...cachedStatementsRef.current];
        if (mode === 'overwrite') {
          mergedStatements = mappedStmts;
        } else {
          mappedStmts.forEach((bs: StatementFile) => {
            if (!bs || !bs.path) return;
            if (!mergedStatements.some(s => s.path === bs.path)) {
              mergedStatements.push(bs);
            }
          });
        }
        cachedStatementsRef.current = mergedStatements;
        await saveCachedStatements(targetLedgerId, mergedStatements);
      } catch (stmtErr) {
        console.warn('還原信用卡帳單中繼資料快取失敗:', stmtErr);
      }
    }

    const recStmtsFromBackup = backup.recurring_statement_attachments || backup.recurring_statements;
    if (Array.isArray(recStmtsFromBackup) && recStmtsFromBackup.length > 0) {
      try {
        const mappedRecStmts: StatementFile[] = recStmtsFromBackup.map((bs: StatementFile) => {
          if (!bs) return bs;
          const mappedRuleId = (bs.ruleId && recurringRuleIdMap[bs.ruleId]) ? recurringRuleIdMap[bs.ruleId] : bs.ruleId;
          let mappedTargetId = bs.targetId;
          if (typeof bs.targetId === 'string' && bs.targetId.startsWith('rule_')) {
            const origTargetRuleId = bs.targetId.slice(5);
            const resolvedRuleId = recurringRuleIdMap[origTargetRuleId] || mappedRuleId || origTargetRuleId;
            mappedTargetId = `rule_${resolvedRuleId}`;
          } else {
            mappedTargetId = (bs.targetId && recurringRuleIdMap[bs.targetId])
              ? recurringRuleIdMap[bs.targetId]
              : (mappedRuleId || bs.targetId);
          }

          let mappedCardId = bs.cardId;
          if (typeof bs.cardId === 'string' && bs.cardId.startsWith('rule_')) {
            const origCardRuleId = bs.cardId.slice(5);
            const resolvedRuleId = recurringRuleIdMap[origCardRuleId] || mappedRuleId || origCardRuleId;
            mappedCardId = `rule_${resolvedRuleId}`;
          } else if (bs.cardId && recurringRuleIdMap[bs.cardId]) {
            mappedCardId = recurringRuleIdMap[bs.cardId];
          }

          return {
            ...bs,
            ruleId: mappedRuleId,
            targetId: mappedTargetId,
            cardId: mappedCardId,
          };
        });

        let mergedRecurring = [...cachedRecurringStatementsRef.current];
        if (mode === 'overwrite') {
          mergedRecurring = mappedRecStmts;
        } else {
          mappedRecStmts.forEach((bs: StatementFile) => {
            if (!bs || !bs.path) return;
            if (!mergedRecurring.some(s => s.path === bs.path)) {
              mergedRecurring.push(bs);
            }
          });
        }
        cachedRecurringStatementsRef.current = mergedRecurring;
        await saveCachedRecurringStatements(targetLedgerId, mergedRecurring);
      } catch (recStmtErr) {
        console.warn('還原固定帳單中繼資料快取失敗:', recStmtErr);
      }
    }

    // 6. 還原/合併 月度總預算設定 (Ledger Budget)
    if (backup.budget) {
      try {
        const rawBudget = backup.budget;
        const remappedCategoryBudgets: Record<string, number> = {};
        if (rawBudget.category_budgets) {
          for (const [catId, amt] of Object.entries(rawBudget.category_budgets)) {
            const targetCatId = categoryIdMap[catId] || catId;
            remappedCategoryBudgets[targetCatId] = Number(amt) || 0;
          }
        }
        const remappedMemberBudgets: Record<string, number> = {};
        if (rawBudget.member_budgets) {
          for (const [memId, amt] of Object.entries(rawBudget.member_budgets)) {
            const targetMemId = memberIdMap[memId] || memId;
            remappedMemberBudgets[targetMemId] = Number(amt) || 0;
          }
        }
        const restoredBudget: LedgerBudget = {
          ledger_id: currentLedger.id,
          is_enabled: rawBudget.is_enabled ?? true,
          monthly_total: Number(rawBudget.monthly_total) || 40000,
          alert_threshold: Number(rawBudget.alert_threshold) || 80,
          category_budgets: remappedCategoryBudgets,
          member_budgets: remappedMemberBudgets,
          updated_at: new Date().toISOString(),
        };
        cachedBudgetRef.current = restoredBudget;
        setCurrentBudget?.(restoredBudget);
        await AsyncStorage.setItem(`${STORAGE_KEYS.BUDGET}_${currentLedger.id}`, JSON.stringify(restoredBudget));
        if (isRealCloud) {
          try {
            await supabase.from('ledger_budgets').upsert({
              ledger_id: currentLedger.id,
              is_enabled: restoredBudget.is_enabled,
              monthly_total: restoredBudget.monthly_total,
              alert_threshold: restoredBudget.alert_threshold,
              category_budgets: restoredBudget.category_budgets,
              member_budgets: restoredBudget.member_budgets,
              updated_at: new Date().toISOString(),
            }, { onConflict: 'ledger_id' });
          } catch (bCloudErr) {
            console.warn('雲端還原同步預算失敗:', bCloudErr);
          }
        }
      } catch (budgetErr) {
        console.warn('還原預算失敗:', budgetErr);
      }
    }

    // 7. 還原/合併 雲端發票載具歸屬規則 (Carrier Rules)
    if (Array.isArray(backup.carrier_rules) && backup.carrier_rules.length > 0) {
      try {
        const restoredCarrierRules: CarrierRule[] = backup.carrier_rules.map((cr: any) => {
          const targetUserId = cr.user_id ? (memberIdMap[cr.user_id] || cr.user_id) : fallbackPayerId;
          const targetAccId = cr.account_id ? (accountIdMap[cr.account_id] || cr.account_id) : undefined;
          return {
            id: (!isCrossLedgerRestore && cr.id && isValidUUID(cr.id)) ? cr.id : generateUUID(),
            ledger_id: currentLedger.id,
            carrier_no: cr.carrier_no,
            carrier_name: cr.carrier_name,
            user_id: targetUserId,
            account_id: targetAccId,
            created_at: cr.created_at || new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
        });

        let finalCarrierRules: CarrierRule[];
        if (mode === 'overwrite') {
          finalCarrierRules = restoredCarrierRules;
        } else {
          const existingRules =
            cachedCarrierRulesRef.current.length > 0
              ? [...cachedCarrierRulesRef.current]
              : await loadCarrierRules(currentLedger.id).catch(() => []);
          finalCarrierRules = [...existingRules];
          for (const rc of restoredCarrierRules) {
            const normNo = (rc.carrier_no || '').trim().toLowerCase();
            const existingIdx = finalCarrierRules.findIndex(
              er =>
                (normNo && (er.carrier_no || '').trim().toLowerCase() === normNo) ||
                (rc.id && er.id === rc.id)
            );
            if (existingIdx >= 0) {
              const ex = finalCarrierRules[existingIdx];
              finalCarrierRules[existingIdx] = {
                ...ex,
                carrier_name: ex.carrier_name || rc.carrier_name,
                account_id: ex.account_id || rc.account_id,
                user_id: ex.user_id || rc.user_id,
                updated_at: new Date().toISOString(),
              };
            } else {
              finalCarrierRules.push(rc);
            }
          }
        }

        cachedCarrierRulesRef.current = finalCarrierRules;
        await persistCarrierRules(currentLedger.id, finalCarrierRules);
      } catch (crErr) {
        console.warn('還原發票載具規則失敗:', crErr);
      }
    }

    // 7.5 還原/合併 家庭課表與作息 (Timetables)
    let nextTimetablesCount = 0;
    if (Array.isArray(backup.timetables) && (backup.timetables.length > 0 || mode === 'overwrite')) {
      try {
        const mappedRestoredTimetables: LedgerTimetable[] = backup.timetables
          .filter((bt: any) => bt && bt.title)
          .map((bt: any, idx: number) => {
            const targetId =
              !isCrossLedgerRestore && bt.id && isValidUUID(bt.id) ? bt.id : generateUUID();
            const mappedMemberId =
              bt.member_id && memberIdMap[bt.member_id]
                ? memberIdMap[bt.member_id]
                : bt.member_id || fallbackPayerId;
            const mappedEvents = Array.isArray(bt.after_school_events)
              ? bt.after_school_events.map((ev: any) => ({
                  ...ev,
                  id: !isCrossLedgerRestore && ev.id ? ev.id : generateUUID(),
                  pickupMemberId: ev.pickupMemberId
                    ? memberIdMap[ev.pickupMemberId] || ev.pickupMemberId
                    : undefined,
                }))
              : [];
            const mappedOverrides = Array.isArray(bt.day_overrides)
              ? bt.day_overrides.map((ov: any) => ({
                  ...ov,
                  id: !isCrossLedgerRestore && ov.id ? ov.id : generateUUID(),
                  pickupMemberIdOverride: ov.pickupMemberIdOverride
                    ? memberIdMap[ov.pickupMemberIdOverride] || ov.pickupMemberIdOverride
                    : undefined,
                }))
              : [];
            const mappedSubjectRules = Array.isArray(bt.subject_rules)
              ? bt.subject_rules.map((sr: any) => ({
                  ...sr,
                  id: !isCrossLedgerRestore && sr.id ? sr.id : generateUUID(),
                }))
              : [];
            const mappedExamCountdowns = Array.isArray(bt.exam_countdowns)
              ? bt.exam_countdowns.map((ec: any) => ({
                  ...ec,
                  id: !isCrossLedgerRestore && ec.id ? ec.id : generateUUID(),
                }))
              : [];
            return {
              ...bt,
              id: targetId,
              ledger_id: currentLedger.id,
              member_id: mappedMemberId,
              mode: bt.mode === 'schedule' ? 'schedule' : 'school',
              is_archived: Boolean(bt.is_archived),
              sort_order: Number(bt.sort_order ?? idx),
              after_school_events: mappedEvents,
              day_overrides: mappedOverrides,
              subject_rules: mappedSubjectRules,
              exam_countdowns: mappedExamCountdowns,
              created_at: bt.created_at || new Date().toISOString(),
              updated_at: new Date().toISOString(),
            } as LedgerTimetable;
          });

        let finalTimetables: LedgerTimetable[];
        if (mode === 'overwrite') {
          finalTimetables = mappedRestoredTimetables;
        } else {
          finalTimetables = [...timetables];
          mappedRestoredTimetables.forEach((rt) => {
            const idx = finalTimetables.findIndex(
              (et) =>
                et.id === rt.id ||
                (et.member_id === rt.member_id && et.title === rt.title)
            );
            if (idx >= 0) {
              finalTimetables[idx] = { ...rt, id: finalTimetables[idx].id };
            } else {
              finalTimetables.push(rt);
            }
          });
        }
        nextTimetablesCount = mappedRestoredTimetables.length;

        if (replaceTimetablesLocally) {
          await replaceTimetablesLocally(currentLedger.id, finalTimetables);
        } else {
          await AsyncStorage.setItem(
            `${STORAGE_KEYS.TIMETABLES}_${currentLedger.id}`,
            JSON.stringify(finalTimetables)
          );
        }

        if (isRealCloud) {
          if (mode === 'overwrite') {
            let deletedViaTable = false;
            try {
              const { error: delTtErr } = await supabase
                .from('ledger_timetables')
                .delete()
                .eq('ledger_id', currentLedger.id);
              if (!delTtErr) {
                deletedViaTable = true;
              }
            } catch {}

            if (!deletedViaTable) {
              const existingOldTimetables = (timetables || []).filter(
                (t) => (!t.ledger_id || t.ledger_id === currentLedger.id) && isValidUUID(t.id)
              );
              for (const oldTt of existingOldTimetables) {
                try {
                  await supabase.rpc('secure_delete_ledger_timetable', {
                    p_timetable_id: oldTt.id,
                  });
                } catch {}
              }
            }
          }

          if (finalTimetables.length > 0) {
            for (const tt of finalTimetables) {
              try {
                const cloudRow = serializeTimetableToCloudRow(tt);
                const { data: rpcRes, error: rpcErr } = await supabase.rpc(
                  'secure_upsert_ledger_timetable',
                  { p_payload: cloudRow }
                );
                if (rpcErr || rpcRes?.success === false) {
                  await supabase
                    .from('ledger_timetables')
                    .upsert(cloudRow, { onConflict: 'id' });
                }
              } catch {}
            }
          }
        }
      } catch (ttErr) {
        console.warn('還原家庭課表失敗:', ttErr);
      }
    }

    // 8. 還原/更新 帳本非機密安全保護設定 (僅同帳本還原時同步 is_read_only、allow_new_members 與 description；嚴格不覆寫 admin_pin)
    if (backup.ledger && !isCrossLedgerRestore) {
      try {
        const ledgerUpdatePayload: Record<string, any> = {};
        if (backup.ledger.is_read_only !== undefined) {
          const readOnlyFlag = Boolean(backup.ledger.is_read_only);
          await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${currentLedger.id}`, readOnlyFlag ? 'true' : 'false');
          setCurrentLedger(prev => ({ ...prev, is_read_only: readOnlyFlag }));
          setLedgers(prev => prev.map(l => l.id === currentLedger.id ? { ...l, is_read_only: readOnlyFlag } : l));
          ledgerUpdatePayload.is_read_only = readOnlyFlag;
        }
        if (backup.ledger.allow_new_members !== undefined) {
          const allowFlag = Boolean(backup.ledger.allow_new_members);
          await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${currentLedger.id}`, allowFlag ? 'true' : 'false');
          setCurrentLedger(prev => ({ ...prev, allow_new_members: allowFlag }));
          setLedgers(prev => prev.map(l => l.id === currentLedger.id ? { ...l, allow_new_members: allowFlag } : l));
          ledgerUpdatePayload.allow_new_members = allowFlag;
        }
        if (typeof backup.ledger.description === 'string') {
          const incomingDesc = backup.ledger.description;
          const currentDesc = currentLedger.description || '';
          const shouldApplyDesc =
            mode === 'overwrite'
              ? incomingDesc !== currentDesc
              : !currentDesc.trim() && incomingDesc.trim().length > 0;
          if (shouldApplyDesc) {
            setCurrentLedger(prev => ({ ...prev, description: incomingDesc }));
            setLedgers(prev => prev.map(l => l.id === currentLedger.id ? { ...l, description: incomingDesc } : l));
            ledgerUpdatePayload.description = incomingDesc;
          }
        }

        if (isRealCloud && Object.keys(ledgerUpdatePayload).length > 0) {
          try {
            const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_update_ledger', {
              p_ledger_id: currentLedger.id,
              p_payload: ledgerUpdatePayload,
              p_operator_id: currentUser?.id || null,
            });
            if (rpcErr || rpcRes?.success === false) {
              await supabase
                .from('ledgers')
                .update({ ...ledgerUpdatePayload, updated_at: new Date().toISOString() })
                .eq('id', currentLedger.id);
            }
          } catch {}
        }
      } catch (lErr) {
        console.warn('還原帳本設定失敗:', lErr);
      }
    }

    const parts: string[] = [`${sanitizedTxs.length} 筆明細`];
    if (Array.isArray(backup.members) && backup.members.length > 0) {
      parts.push(`${nextMembers.length} 位成員`);
    }
    if (Array.isArray(backup.payment_accounts) && backup.payment_accounts.length > 0) {
      parts.push(`${nextAccounts.length} 張卡片`);
    }
    if (Array.isArray(backup.categories) && backup.categories.length > 0) {
      parts.push(`${nextCategories.length} 個分類`);
    }
    if (Array.isArray(backup.recurring_rules) && backup.recurring_rules.length > 0) {
      parts.push(`${nextRecurringRules.length} 個週期規則`);
    }
    if (Array.isArray(backup.payment_methods) && backup.payment_methods.length > 0) {
      parts.push(`${nextPaymentMethods.length} 個付款方式`);
    }
    if (Array.isArray(stmtsFromBackup) && stmtsFromBackup.length > 0) {
      parts.push(`${stmtsFromBackup.length} 份帳單附件`);
    }
    if (Array.isArray(recStmtsFromBackup) && recStmtsFromBackup.length > 0) {
      parts.push(`${recStmtsFromBackup.length} 份固定帳單附件`);
    }
    if (backup.budget) {
      parts.push('1 組月度預算');
    }
    if (Array.isArray(backup.carrier_rules) && backup.carrier_rules.length > 0) {
      parts.push(`${backup.carrier_rules.length} 條載具規則`);
    }
    if (nextTimetablesCount > 0) {
      parts.push(`${nextTimetablesCount} 份家庭課表`);
    }

    return {
      success: true,
      message: `成功還原！${mode === 'overwrite' ? '已覆蓋還原' : '已合併補入'} ${parts.join('、')}。`,
      restoredCount: sanitizedTxs.length,
    };
  } catch (err: any) {
    console.error('restoreFromJSON 錯誤:', err);
    return { success: false, message: `還原失敗: ${err?.message || '未知錯誤'}` };
  }
};

export interface UseLedgerBackupProps {
  currentLedger: Ledger;
  setCurrentLedger: React.Dispatch<React.SetStateAction<Ledger>>;
  currentUser: Profile;
  memberAliasMap: Record<string, Profile>;
  deletedTxIdsRef: React.MutableRefObject<Set<string>>;
  setLedgers: React.Dispatch<React.SetStateAction<Ledger[]>>;
  members: Profile[];
  setMembers: React.Dispatch<React.SetStateAction<Profile[]>>;
  setMemberAliasMap: React.Dispatch<React.SetStateAction<Record<string, Profile>>>;
  categories: Category[];
  setCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  paymentAccounts: PaymentAccount[];
  setPaymentAccounts: React.Dispatch<React.SetStateAction<PaymentAccount[]>>;
  savePaymentAccountsToStorage: (accounts: PaymentAccount[]) => Promise<void>;
  transactions: Transaction[];
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  saveTransactionsToStorage: (txs: Transaction[]) => Promise<void>;
  recurringRules: RecurringRule[];
  setRecurringRules: React.Dispatch<React.SetStateAction<RecurringRule[]>>;
  saveRecurringRulesToStorage: (rules: RecurringRule[], targetLedgerId?: string) => Promise<void>;
  paymentMethods: CustomPaymentMethod[];
  setPaymentMethods: React.Dispatch<React.SetStateAction<CustomPaymentMethod[]>>;
  savePaymentMethodsToStorage: (methods: CustomPaymentMethod[]) => Promise<void>;
  inviteCode?: string;
  effectiveIsOwner: boolean;
  isConfigured: boolean;
  supabase: any;
  getCategoryById: (id?: string, fallback?: Category) => Category;
  getMemberById: (id?: string) => Profile | undefined;
  getPaymentMethodById?: (id?: string) => CustomPaymentMethod | undefined;
  getAccountById?: (id?: string) => PaymentAccount | undefined;
  setCurrentBudget?: React.Dispatch<React.SetStateAction<LedgerBudget | null>>;
  timetables?: LedgerTimetable[];
  replaceTimetablesLocally?: (targetLedgerId: string, nextList: LedgerTimetable[]) => Promise<void>;
}

export function useLedgerBackup({
  currentLedger,
  setCurrentLedger,
  setLedgers,
  members,
  setMembers,
  setMemberAliasMap,
  categories,
  setCategories,
  paymentAccounts,
  setPaymentAccounts,
  savePaymentAccountsToStorage,
  transactions,
  setTransactions,
  saveTransactionsToStorage,
  recurringRules,
  setRecurringRules,
  saveRecurringRulesToStorage,
  paymentMethods,
  setPaymentMethods,
  savePaymentMethodsToStorage,
  inviteCode,
  effectiveIsOwner,
  isConfigured,
  supabase,
  getCategoryById,
  getMemberById,
  getPaymentMethodById,
  getAccountById,
  setCurrentBudget,
  currentUser,
  memberAliasMap,
  deletedTxIdsRef,
  timetables = [],
  replaceTimetablesLocally,
}: UseLedgerBackupProps) {
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(true);
  const [autoBackupInterval, setAutoBackupInterval] = useState<7 | 14 | 30>(7);

  const cachedStatementsRef = useRef<StatementFile[]>([]);
  const cachedRecurringStatementsRef = useRef<StatementFile[]>([]);
  const cachedBudgetRef = useRef<LedgerBudget | null>(null);
  const cachedCarrierRulesRef = useRef<CarrierRule[]>([]);
  const paymentAccountsRef = useRef<PaymentAccount[]>(paymentAccounts);
  paymentAccountsRef.current = paymentAccounts;
  const recurringRulesRef = useRef<RecurringRule[]>(recurringRules);
  recurringRulesRef.current = recurringRules;

  const refreshBackupSnapshots = useCallback(async () => {
    if (!currentLedger?.id) return;
    const ledgerId = currentLedger.id;
    try {
      const [cachedStmts, cachedRecStmts, budget, carrierRules] = await Promise.all([
        loadCachedStatements(ledgerId).catch(() => []),
        loadCachedRecurringStatements(ledgerId).catch(() => []),
        AsyncStorage.getItem(`${STORAGE_KEYS.BUDGET}_${ledgerId}`)
          .then(str => (str ? JSON.parse(str) : null))
          .catch(() => null),
        loadCarrierRules(ledgerId).catch(() => []),
      ]);
      let nextStmts = cachedStmts || [];
      let nextRecStmts = cachedRecStmts || [];

      if (isConfigured && !isDemoLedgerId(ledgerId)) {
        const creditCardIds = (paymentAccountsRef.current || [])
          .filter(a => a.ledger_id === ledgerId && a.type === 'credit_card' && a.id && !a.id.startsWith('50000000'))
          .map(a => a.id);
        const ruleIds = (recurringRulesRef.current || [])
          .filter(r => (!r.ledger_id || r.ledger_id === ledgerId) && r.id && !r.id.startsWith('60000000'))
          .map(r => r.id);

        const [cloudStmts, cloudRecStmts] = await Promise.all([
          creditCardIds.length > 0 ? listLedgerStatements(ledgerId, creditCardIds).catch(() => null) : Promise.resolve(null),
          ruleIds.length > 0 ? listAllRecurringStatements(ledgerId, ruleIds).catch(() => null) : Promise.resolve(null),
        ]);

        if (Array.isArray(cloudStmts)) {
          if (cloudStmts.length > 0) {
            nextStmts = cloudStmts;
          } else if (nextStmts.length > 0) {
            // 若離線或權限異常導致空回傳，還原本機快取以免被 listLedgerStatements 清空
            await saveCachedStatements(ledgerId, nextStmts).catch(() => {});
          }
        }
        if (Array.isArray(cloudRecStmts)) {
          if (cloudRecStmts.length > 0) {
            nextRecStmts = cloudRecStmts;
          } else if (nextRecStmts.length > 0) {
            await saveCachedRecurringStatements(ledgerId, nextRecStmts).catch(() => {});
          }
        }
      }

      cachedStatementsRef.current = nextStmts;
      cachedRecurringStatementsRef.current = nextRecStmts;
      cachedBudgetRef.current = budget || null;
      cachedCarrierRulesRef.current = carrierRules || [];
    } catch {}
  }, [currentLedger?.id, isConfigured]);

  useEffect(() => {
    refreshBackupSnapshots();
  }, [refreshBackupSnapshots]);

  const recordBackupComplete = useCallback(async () => {
    const nowIso = new Date().toISOString();
    setLastBackupAt(nowIso);
    try {
      await AsyncStorage.setItem(getScopedStorageKey(STORAGE_KEYS.LAST_BACKUP_AT), nowIso);
    } catch {}
  }, []);

  const updateAutoBackupConfig = useCallback(async (enabled: boolean, intervalDays: 7 | 14 | 30) => {
    setAutoBackupEnabled(enabled);
    setAutoBackupInterval(intervalDays);
    try {
      await AsyncStorage.setItem(
        getScopedStorageKey(STORAGE_KEYS.AUTO_BACKUP_CONFIG),
        JSON.stringify({ enabled, intervalDays })
      );
    } catch {}
  }, []);

  const exportToCSV = (): string => {
    return buildTransactionsCsv({
      transactions,
      getCategoryById,
      getMemberById,
      getPaymentMethodById,
      getAccountById,
    });
  };

  const exportToJSON = (): string => {
    const backupData = buildBackupPayload({
      currentLedger,
      members,
      categories,
      paymentAccounts,
      transactions,
      recurringRules,
      paymentMethods,
      statements: cachedStatementsRef.current,
      recurringStatements: cachedRecurringStatementsRef.current,
      budget: cachedBudgetRef.current,
      carrierRules: cachedCarrierRulesRef.current,
      timetables,
    });
    return JSON.stringify(backupData, null, 2);
  };

  const restoreFromJSON = async (
    jsonStr: string,
    options?: { mode?: 'merge' | 'overwrite' }
  ): Promise<{ success: boolean; message: string; restoredCount?: number }> => {
    return executeLedgerRestore({
      jsonStr,
      options,
      currentLedger,
      setCurrentLedger,
      currentUser,
      memberAliasMap,
      deletedTxIdsRef,
      setLedgers,
      members,
      setMembers,
      setMemberAliasMap,
      categories,
      setCategories,
      paymentAccounts,
      setPaymentAccounts,
      savePaymentAccountsToStorage,
      transactions,
      setTransactions,
      saveTransactionsToStorage,
      recurringRules,
      setRecurringRules,
      saveRecurringRulesToStorage,
      paymentMethods,
      setPaymentMethods,
      savePaymentMethodsToStorage,
      effectiveIsOwner,
      isConfigured,
      supabase,
      cachedStatementsRef,
      cachedRecurringStatementsRef,
      cachedBudgetRef,
      cachedCarrierRulesRef,
      setCurrentBudget,
      timetables,
      replaceTimetablesLocally,
    });
  };

  return {
    lastBackupAt,
    setLastBackupAt,
    autoBackupEnabled,
    setAutoBackupEnabled,
    autoBackupInterval,
    setAutoBackupInterval,
    recordBackupComplete,
    updateAutoBackupConfig,
    refreshBackupSnapshots,
    exportToCSV,
    exportToJSON,
    restoreFromJSON,
  };
}
