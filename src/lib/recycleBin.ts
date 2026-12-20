import {
  DeletedTransactionRecord,
  PaymentAccount,
  Transaction,
  TransactionType,
} from '../types/database';
import { decodeMemoMerchantTag, parseMemoNote, stripMemoInternalTag } from './memo';
import { stripInvoiceTag } from './invoice';
import { getTransferFeeAmount } from './payment';
import { hydrateTransactionWithInvoice } from './ledgerUtils';

export const RECYCLE_BIN_RETENTION_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * 計算刪除快照尚餘多少天保留期（最小為 0，向上取整以利友善顯示「剩 X 天」）
 */
export function computeRemainingRetentionDays(
  deletedAtIso: string,
  retentionDays: number = RECYCLE_BIN_RETENTION_DAYS,
  nowMs: number = Date.now()
): number {
  if (!deletedAtIso) return 0;
  const deletedMs = new Date(deletedAtIso).getTime();
  if (Number.isNaN(deletedMs)) return 0;
  const expireMs = deletedMs + Math.max(1, retentionDays) * MS_PER_DAY;
  const remainingMs = expireMs - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / MS_PER_DAY);
}

/**
 * 判斷刪除紀錄是否仍在回收桶保留期限內（預設 30 天）
 */
export function isWithinRecycleBinWindow(
  deletedAtIso: string,
  retentionDays: number = RECYCLE_BIN_RETENTION_DAYS,
  nowMs: number = Date.now()
): boolean {
  if (!deletedAtIso) return false;
  const deletedMs = new Date(deletedAtIso).getTime();
  if (Number.isNaN(deletedMs)) return false;
  const cutoffMs = nowMs - Math.max(1, retentionDays) * MS_PER_DAY;
  return deletedMs >= cutoffMs;
}

/**
 * 判斷目前使用者是否可檢視特定刪除紀錄（嚴格保護個人專屬生活記事隱私）
 */
export function canViewDeletedTransactionRecord(
  record: DeletedTransactionRecord,
  currentUserId?: string | null
): boolean {
  const snap = record?.snapshot;
  if (!snap) return true;

  const decodedMemo = decodeMemoMerchantTag(snap.merchant);
  const isMemo = snap.type === 'memo' || decodedMemo.isMemo;
  const effectiveTarget = decodedMemo.reminderTarget || snap.reminder_target;

  if (isMemo && effectiveTarget === 'personal') {
    if (!currentUserId) return false;
    const ownerIds = [snap.paid_by, snap.creator_id].filter(Boolean);
    if (ownerIds.length === 0) return false;
    return ownerIds.includes(currentUserId);
  }

  return true;
}

/**
 * 取得刪除來源的顯示文字、圖示與色彩語意
 */
export function getDeleteSourceLabel(
  source?: string | null
): { label: string; icon: string; tone: 'manual' | 'merge' | 'sync' } {
  switch (source) {
    case 'duplicate_merge':
      return { label: '發票重複合併', icon: '🔗', tone: 'merge' };
    case 'offline_sync':
      return { label: '離線同步刪除', icon: '☁️', tone: 'sync' };
    default:
      return { label: '手動刪除', icon: '🗑️', tone: 'manual' };
  }
}

/**
 * 計算還原交易時各帳戶／儲值卡需要補回或扣回的餘額差額（精確反向對稱 deleteTransaction）
 */
export function computeRestoreBalanceDeltas(
  tx: Partial<Transaction>,
  paymentAccounts: PaymentAccount[]
): Map<string, number> {
  const deltaMap = new Map<string, number>();
  if (!tx || !Array.isArray(paymentAccounts) || paymentAccounts.length === 0) {
    return deltaMap;
  }

  const amount = Number(tx.amount || 0);
  if (!Number.isFinite(amount) || amount === 0) {
    return deltaMap;
  }

  if (
    (tx.type === 'expense' || tx.type === 'income') &&
    tx.payment_method === 'stored_value' &&
    tx.account_id
  ) {
    const targetAcc = paymentAccounts.find((a) => a.id === tx.account_id);
    if (targetAcc) {
      // 刪除時支出退回 (+amount)、收入扣回 (-amount)；還原時反向操作
      const delta = tx.type === 'expense' ? -amount : amount;
      deltaMap.set(targetAcc.id, Number(delta.toFixed(2)));
    }
    return deltaMap;
  }

  if (tx.type === 'transfer') {
    const transferFee = getTransferFeeAmount(tx as Transaction);
    const linkedToAcc = tx.linked_transaction_id
      ? paymentAccounts.find((a) => a.id === tx.linked_transaction_id)
      : undefined;
    const fromAcc = tx.account_id
      ? paymentAccounts.find((a) => a.id === tx.account_id)
      : undefined;

    const isAccountTransfer = Boolean(linkedToAcc);
    const shouldDeductFrom =
      fromAcc &&
      fromAcc.type !== 'credit_card' &&
      (isAccountTransfer || tx.payment_method === 'stored_value');

    const fallbackToAcc =
      linkedToAcc ||
      paymentAccounts.find(
        (a) =>
          a.type === 'stored_value' &&
          (tx.merchant === `${a.name}儲值` ||
            tx.merchant === `${a.name}加值` ||
            tx.note?.includes(`存入【${a.name}】`))
      );

    const shouldCreditTo =
      fallbackToAcc &&
      (fallbackToAcc.type === 'bank' ||
        fallbackToAcc.type === 'cash' ||
        fallbackToAcc.type === 'stored_value');

    if (shouldDeductFrom && fromAcc) {
      const prev = deltaMap.get(fromAcc.id) || 0;
      deltaMap.set(fromAcc.id, Number((prev - (amount + transferFee)).toFixed(2)));
    }
    if (shouldCreditTo && fallbackToAcc) {
      const prev = deltaMap.get(fallbackToAcc.id) || 0;
      deltaMap.set(fallbackToAcc.id, Number((prev + amount).toFixed(2)));
    }
  }

  return deltaMap;
}

/**
 * 格式化回收桶交易快照摘要，徹底過濾發票標籤 `[🧾 ...]` 與系統內部標籤 `[memo|...]`、`[remind:...]`
 */
export function formatDeletedSnapshotSummary(
  record: DeletedTransactionRecord,
  options?: { categoryName?: string }
): {
  title: string;
  subtitleNote: string;
  txType: TransactionType;
  amount: number;
  invoiceNumber?: string;
} {
  const rawSnap = record?.snapshot;
  if (!rawSnap) {
    return {
      title: '系統升級前刪除紀錄',
      subtitleNote: '無保留交易內容快照',
      txType: 'expense',
      amount: 0,
    };
  }

  const hydrated = hydrateTransactionWithInvoice({
    ...rawSnap,
    id: record.id,
    ledger_id: record.ledger_id,
    amount: Number(rawSnap.amount || 0),
    type: (rawSnap.type || 'expense') as TransactionType,
    note: rawSnap.note || '',
  } as Transaction);

  const decodedMemo = decodeMemoMerchantTag(hydrated.merchant);
  const isMemo =
    hydrated.type === 'memo' ||
    decodedMemo.isMemo ||
    (hydrated.type === 'transfer' && Number(hydrated.amount || 0) === 0);

  const txType: TransactionType = isMemo ? 'memo' : hydrated.type;
  const amount = isMemo ? 0 : Number(hydrated.amount || 0);
  const invoiceNumber = hydrated.invoice_number || undefined;

  const cleanNoteBase = stripInvoiceTag(stripMemoInternalTag(hydrated.note || '')).trim();

  if (isMemo) {
    const parsedMemo = parseMemoNote(cleanNoteBase);
    const memoTitle = (parsedMemo.title || '').trim();
    const firstLine = cleanNoteBase
      .split('\n')
      .map((line) => line.replace(/^-\s*\[[ xX]\]\s*/, '').trim())
      .find(Boolean);
    const fallbackTitle = options?.categoryName?.trim() || '生活記事';
    const title = memoTitle || firstLine || fallbackTitle;
    const extraBody = (parsedMemo.cleanContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    const subtitleNote =
      extraBody && extraBody !== title
        ? extraBody
        : cleanNoteBase && cleanNoteBase !== title
        ? cleanNoteBase.replace(/\s+/g, ' ').trim()
        : '';

    return {
      title,
      subtitleNote,
      txType: 'memo',
      amount: 0,
    };
  }

  const rawMerchant = (hydrated.merchant || '').trim();
  const isInternalMerchantTag =
    /^memo(?:\||$)/i.test(rawMerchant) || /^remind:/i.test(rawMerchant);
  const cleanMerchant = isInternalMerchantTag ? '' : rawMerchant;

  const title =
    cleanMerchant ||
    options?.categoryName?.trim() ||
    (txType === 'income' ? '未填來源收入' : txType === 'transfer' ? '帳戶轉帳' : '未填店家支出');

  const subtitleNote = cleanNoteBase.replace(/\s+/g, ' ').trim();

  return {
    title,
    subtitleNote,
    txType,
    amount,
    invoiceNumber,
  };
}
