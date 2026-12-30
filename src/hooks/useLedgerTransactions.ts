import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Category,
  DeletedTransactionRecord,
  DeleteTransactionSource,
  Ledger,
  PaymentAccount,
  PaymentMethod,
  Profile,
  Transaction,
  TransactionType,
} from '../types/database';
import { LiveToastNotification } from '../context/ledgerContextTypes';
import { getSupabaseAnonKey, getSupabaseUrl, supabase } from '../lib/supabase';
import {
  DEMO_LEDGER_ID,
  DEMO_USER_DAD,
  DEFAULT_CATEGORIES,
  STORAGE_KEYS,
  isValidUUID,
} from '../constants/ledgerDefaults';
import {
  getSweethomeInitialDeletedTransactions,
  isDemoLedgerId,
  isDemoPublicVisitorMemo,
} from '../constants/sweethomeDemo';
import { generateUUID } from '../lib/uuid';
import { getTransferFeeAmount } from '../lib/payment';
import {
  RECYCLE_BIN_RETENTION_DAYS,
  canViewDeletedTransactionRecord,
  computeRestoreBalanceDeltas,
  isWithinRecycleBinWindow,
} from '../lib/recycleBin';
import {
  appendRecurringCheckInLog,
  computeNextRelayReminderDate,
  decodeMemoMerchantTag,
  encodeMemoMerchantTag,
  extractMemoTag,
  findMergeableLegacyRecurringMemos,
  getLocalDateYmd,
  getMemoRelayOffsetDays,
  isMemoRelayEnabled,
  parseMemoNote,
  parseRecurringCheckInLog,
  removeLatestRecurringCheckInLog,
  sanitizeRecurringCheckInNote,
  stripMemoInternalTag,
  toggleChecklistItem,
} from '../lib/memo';
import {
  CalendarSystem,
  MemoRepeatFrequency,
  formatMemoReminderBadge,
  resolveRecurringMemoSchedule,
} from '../lib/lunar';
import {
  decodeInvoiceTag,
  encodeInvoiceTag,
  formatInvoiceNumber,
  getInvoicePeriodKey,
  resolveUpdatedTransactionInvoiceState,
  stripInvoiceTag,
} from '../lib/invoice';
import { shouldRecordMerchantToHistory } from '../lib/cloudInvoiceSync';
import { checkInvoiceWinning } from '../lib/lottery';
import { scheduleMemoReminderNotifications } from '../lib/billingNotifications';
import { resolveUpdatedTransactionImageUrl } from '../lib/receiptStorage';
import { cancelOfflineMutationByTxId, enqueueOfflineMutation } from '../lib/offlineQueue';
import {
  hydrateTransactionWithInvoice,
  safeAlert,
  upsertAndSortTransactionsByDate,
} from '../lib/ledgerUtils';
import { sendFamilyPushNotification } from '../lib/pushDispatcher';
import {
  createGroupOrderAppendPushNotification,
  createGroupOrderPushNotification,
  createGroupOrderUpdatePushNotification,
  detectCollaborativeOrderMode,
  extractStoreNameFromMemo,
  findMemberByCollaborativeName,
  isGroupOrderMemo,
  parseNoticeBoardSummary,
  shouldPushFamilyNotice,
} from '../lib/groupOrder';

const getStorageServiceToken = (): string => getSupabaseAnonKey();
const DEMO_RECYCLE_BIN_SEEDED_KEY = '@sweethome_recycle_bin_seeded_v1';

export interface UseLedgerTransactionsParams {
  currentLedger: Ledger;
  currentLedgerRef: React.MutableRefObject<Ledger>;
  currentUser: Profile;
  effectiveCurrentUser: Profile;
  effectiveIsAdminMode: boolean;
  members: Profile[];
  memberAliasMap: Record<string, Profile>;
  categories: Category[];
  transactions: Transaction[];
  transactionsRef: React.MutableRefObject<Transaction[]>;
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  saveTransactionsToStorage: (newTx: Transaction[]) => Promise<void>;
  paymentAccounts: PaymentAccount[];
  setPaymentAccounts: React.Dispatch<React.SetStateAction<PaymentAccount[]>>;
  savePaymentAccountsToStorage: (accounts: PaymentAccount[]) => Promise<void>;
  syncAccountBalanceToCloud: (accountId: string, balance: number, targetLedgerId?: string) => Promise<void>;
  isConfigured: boolean;
  isCloudSynced: boolean;
  channelRef: React.MutableRefObject<any>;
  deletedTxIdsRef: React.MutableRefObject<Set<string>>;
  localMutatedTxIdsRef: React.MutableRefObject<Map<string, number>>;
  recentChecklistToggleTxIdsRef: React.MutableRefObject<Map<string, number>>;
  recentSilentSyncTxIdsRef: React.MutableRefObject<Map<string, number>>;
  recentUpdatersRef: React.MutableRefObject<Map<string, { updaterId: string; updaterName: string; updaterAvatar: string; timestamp: number }>>;
  getAccountById: (id?: string) => PaymentAccount | undefined;
  getCategoryById: (categoryId?: string, txCategory?: Category) => Category;
  getMemberById: (id?: string) => Profile | undefined;
  recordMerchant: (merchant: string) => Promise<void>;
  recordMemoTag: (tag: string, isManual?: boolean) => Promise<void>;
  triggerLiveToast: (toast: LiveToastNotification) => void;
  touchLedgerLastVisited: (ledgerId?: string | null, candidateTimestamps?: Array<string | null | undefined>) => Promise<void>;
  cleanTransactionForSync: (raw: any, fallbackCreatorId?: string, fallbackLedgerId?: string) => Record<string, any>;
  insertDeletedTransactionTombstoneWithFallback: (params: {
    id: string;
    ledgerId: string;
    snapshot?: any;
    splitsSnapshot?: any[];
    deletedBy?: string | null;
    deletedByName?: string | null;
    deleteSource?: string | null;
  }) => Promise<void>;
}

/**
 * 交易明細 CRUD、零用錢撥款、交易回收桶、發票兌領與生活記事打卡管理
 */
export const useLedgerTransactions = ({
  currentLedger,
  currentLedgerRef,
  currentUser,
  effectiveCurrentUser,
  effectiveIsAdminMode,
  members,
  memberAliasMap,
  categories,
  transactions,
  transactionsRef,
  setTransactions,
  saveTransactionsToStorage,
  paymentAccounts,
  setPaymentAccounts,
  savePaymentAccountsToStorage,
  syncAccountBalanceToCloud,
  isConfigured,
  isCloudSynced,
  channelRef,
  deletedTxIdsRef,
  localMutatedTxIdsRef,
  recentChecklistToggleTxIdsRef,
  recentSilentSyncTxIdsRef,
  recentUpdatersRef,
  getAccountById,
  getCategoryById,
  getMemberById,
  recordMerchant,
  recordMemoTag,
  triggerLiveToast,
  touchLedgerLastVisited,
  cleanTransactionForSync,
  insertDeletedTransactionTombstoneWithFallback,
}: UseLedgerTransactionsParams) => {
  const addTransaction = async (data: {
    id?: string;
    amount: number;
    type: TransactionType;
    category_id: string;
    paid_by: string;
    merchant?: string;
    note?: string;
    reminder_date?: string;
    reminder_calendar?: CalendarSystem;
    reminder_repeat?: MemoRepeatFrequency;
    reminder_target?: 'family' | 'personal';
    reminder_relay?: boolean;
    reminder_relay_offset?: number;
    is_pinned?: boolean;
    completed_by?: string;
    transacted_at?: string;
    payment_method?: PaymentMethod;
    account_id?: string;
    is_reconciled?: boolean;
    completion_note?: string;
    linked_transaction_id?: string;
    invoice_number?: string;
    invoice_random_code?: string;
    invoice_period?: string;
    invoice_status?: 'pending' | 'won' | 'missed' | 'claimed';
    invoice_prize_amount?: number;
    invoice_prize_name?: string;
    image_url?: string;
    invoice_sync_status?: 'manual' | 'matched_cloud' | 'cloud_imported';
    cloud_synced_at?: string;
    invoice_items?: { name: string; quantity: number; unit_price: number; amount: number }[];
    cloud_carrier_name?: string;
    splitWithIds?: string[];
    skipRecordMerchant?: boolean;
  }): Promise<string> => {
    if (currentLedger.is_read_only) {
      safeAlert('🔒 唯讀帳本保護中', `「${currentLedger.name}」已開啟唯讀封存保護，無法新增記帳。\n若需記帳，請先至「切換帳本」解除唯讀鎖定。`);
      throw new Error('此帳本已開啟唯讀保護，無法新增記帳');
    }
    const txId = data.id || generateUUID();
    let cleanMerchant = data.merchant ? data.merchant.trim() : undefined;
    const effectiveRelay = data.type === 'memo' ? Boolean(data.reminder_relay) : false;
    const effectiveRelayOffset =
      effectiveRelay && data.reminder_relay_offset !== undefined && data.reminder_relay_offset !== null && Number.isFinite(data.reminder_relay_offset)
        ? Math.trunc(data.reminder_relay_offset)
        : undefined;
    const computedRelayYmd =
      data.type === 'memo' && effectiveRelay && data.note
        ? computeNextRelayReminderDate(data.note, new Date(), data.transacted_at, 0)
        : null;
    const effectiveReminderDate = data.type === 'memo' && effectiveRelay
      ? (computedRelayYmd || data.reminder_date)
      : data.reminder_date;

    const effectiveReminderCal: CalendarSystem | undefined =
      data.type === 'memo' && effectiveReminderDate
        ? (effectiveRelay
            ? 'solar'
            : (data.reminder_repeat === 'lunar_1_15' || data.reminder_repeat === 'lunar_2_16'
                ? 'lunar'
                : (data.reminder_calendar || 'solar')))
        : undefined;
    const effectiveReminderRep: MemoRepeatFrequency | undefined =
      data.type === 'memo' && effectiveReminderDate
        ? (effectiveRelay ? 'once' : (data.reminder_repeat || 'once'))
        : undefined;

    if (data.type === 'memo') {
      cleanMerchant = encodeMemoMerchantTag({
        reminderDate: effectiveReminderDate,
        reminderCalendar: effectiveReminderCal,
        reminderRepeat: effectiveReminderRep,
        reminderTarget: data.reminder_target || 'family',
        completedBy: data.completed_by,
        isPinned: Boolean(data.is_pinned),
        isRelay: effectiveRelay,
        relayOffsetDays: effectiveRelayOffset,
      });
      if (data.note) {
        const memoTag = extractMemoTag(data.note);
        if (memoTag) recordMemoTag(memoTag);
      }
    } else if (
      cleanMerchant &&
      shouldRecordMerchantToHistory(cleanMerchant, {
        syncStatus: data.invoice_sync_status,
        note: data.note,
        skipRecordMerchant: data.skipRecordMerchant,
      })
    ) {
      recordMerchant(cleanMerchant);
    }

    // 發票資訊處理與自動對獎
    let formattedInvoiceNumber: string | undefined = undefined;
    let invoicePeriod = data.invoice_period;
    let invoiceRandomCode = data.invoice_random_code ? data.invoice_random_code.trim() : undefined;
    let invoiceStatus = data.invoice_status || 'pending';
    let invoicePrizeAmount = data.invoice_prize_amount || 0;
    let invoicePrizeName = data.invoice_prize_name;

    if (data.invoice_number && data.invoice_number.trim()) {
      formattedInvoiceNumber = formatInvoiceNumber(data.invoice_number.trim());
      if (!invoicePeriod) {
        invoicePeriod = getInvoicePeriodKey(data.transacted_at || new Date().toISOString()).periodKey;
      }
      if (invoiceStatus !== 'claimed' && invoicePeriod) {
        const check = checkInvoiceWinning(formattedInvoiceNumber, invoicePeriod);
        if (check.isDrawn) {
          if (check.isWon) {
            invoiceStatus = 'won';
            invoicePrizeAmount = check.prizeAmount;
            invoicePrizeName = check.prizeName;
          } else {
            invoiceStatus = 'missed';
            invoicePrizeAmount = 0;
            invoicePrizeName = undefined;
          }
        }
      }
    }

    let finalNote = data.note || '';
    if (formattedInvoiceNumber) {
      const cleanUserNote = stripInvoiceTag(finalNote);
      const invoiceTag = encodeInvoiceTag({
        invoiceNumber: formattedInvoiceNumber,
        periodKey: invoicePeriod,
        randomCode: invoiceRandomCode,
        status: invoiceStatus,
        prizeAmount: invoicePrizeAmount,
        prizeName: invoicePrizeName,
        syncStatus: data.invoice_sync_status,
        syncedAt: data.cloud_synced_at,
        carrierName: data.cloud_carrier_name,
      });
      finalNote = cleanUserNote ? `${cleanUserNote} ${invoiceTag}` : invoiceTag;
    }

    let authUserId: string | undefined;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      authUserId = session?.user?.id;
    } catch {}
    let validCreatorId: string =
      effectiveCurrentUser?.id && isValidUUID(effectiveCurrentUser.id) && !effectiveCurrentUser.id.startsWith('20000000')
        ? effectiveCurrentUser.id
        : (authUserId && isValidUUID(authUserId)
            ? authUserId
            : (members.find(m => isValidUUID(m.id) && !m.id.startsWith('20000000'))?.id || DEMO_USER_DAD));

    // 嚴格確保 validPaidBy 存在於當前家庭成員名冊，避免觸發 Supabase 外鍵約束失敗
    let candidatePaidBy = data.paid_by;
    let matchedPayer = members.find(m => m.id === candidatePaidBy);
    if (!matchedPayer && candidatePaidBy) {
      const alias = memberAliasMap[candidatePaidBy];
      if (alias) matchedPayer = alias;
    }
    if (!matchedPayer) {
      matchedPayer = members.find(m => m.id === effectiveCurrentUser?.id) || members[0];
    }
    const validPaidBy = matchedPayer?.id || validCreatorId;

    let validLedgerId = currentLedger.id;
    if (!isValidUUID(validLedgerId)) {
      validLedgerId = DEMO_LEDGER_ID;
    }

    // 嚴格確保 validCategoryId 存在於分類列表，避免觸發 Supabase 外鍵約束失敗
    let validCategoryId = data.category_id;
    const catExists = categories.some(c => c.id === validCategoryId);
    if (!catExists) {
      const fallbackCat = categories.find(c => isValidUUID(c.id) && !c.id.startsWith('30000000')) || categories[0];
      if (fallbackCat) {
        validCategoryId = fallbackCat.id;
      }
    }

    const resolvedCategory = getCategoryById(validCategoryId);
    const resolvedAccount = data.account_id ? getAccountById(data.account_id) : undefined;

    const newTx: Transaction = {
      id: txId,
      ledger_id: validLedgerId,
      creator_id: validCreatorId,
      category_id: validCategoryId,
      category: resolvedCategory,
      amount: data.type === 'memo' ? 0 : (data.amount || 0),
      type: data.type,
      reminder_date: effectiveReminderDate,
      reminder_calendar: effectiveReminderCal,
      reminder_repeat: effectiveReminderRep,
      reminder_target: data.reminder_target || 'family',
      reminder_relay: effectiveRelay,
      reminder_relay_offset: effectiveRelayOffset,
      is_pinned: Boolean(data.is_pinned),
      completed_by: data.completed_by,
      completion_note: data.completion_note || undefined,
      linked_transaction_id: data.linked_transaction_id || undefined,
      invoice_number: formattedInvoiceNumber,
      invoice_period: invoicePeriod,
      invoice_random_code: invoiceRandomCode,
      invoice_status: formattedInvoiceNumber ? invoiceStatus : undefined,
      invoice_prize_amount: formattedInvoiceNumber ? invoicePrizeAmount : undefined,
      invoice_prize_name: formattedInvoiceNumber ? invoicePrizeName : undefined,
      invoice_sync_status: data.invoice_sync_status,
      cloud_synced_at: data.cloud_synced_at,
      invoice_items: data.invoice_items,
      cloud_carrier_name: data.cloud_carrier_name,
      paid_by: validPaidBy,
      merchant: cleanMerchant,
      payment_method: data.payment_method || 'cash',
      account_id: data.account_id || undefined,
      payment_account: resolvedAccount,
      is_reconciled: data.is_reconciled || false,
      image_url: data.image_url,
      note: finalNote,
      transacted_at: data.transacted_at || new Date().toISOString(),
      is_settled: false,
      created_at: new Date().toISOString(),
      splits: data.splitWithIds?.map(userId => ({
        id: generateUUID(),
        transaction_id: txId,
        user_id: isValidUUID(userId) ? userId : validCreatorId,
        split_amount: data.amount / (data.splitWithIds?.length || 1),
        is_settled: false,
      })),
    };

    // 若為儲值卡 (stored_value) 且指定了 account_id，自動增減該卡餘額 (支出扣款、收入退款) 並同步至雲端
    if ((data.type === 'expense' || data.type === 'income') && data.payment_method === 'stored_value' && data.account_id) {
      const delta = data.type === 'expense' ? -data.amount : data.amount;
      if (delta !== 0) {
        let finalNewBalance: number | undefined;
        setPaymentAccounts((prev) => {
          const updated = prev.map(acc => {
            if (acc.id === data.account_id) {
              finalNewBalance = Number((acc.balance + delta).toFixed(2));
              return { ...acc, balance: finalNewBalance };
            }
            return acc;
          });
          savePaymentAccountsToStorage(updated).catch(() => {});
          return updated;
        });

        if (isConfigured && !isDemoLedgerId(currentLedger.id) && !data.account_id.startsWith('50000000')) {
          const targetAcc = paymentAccounts.find(a => a.id === data.account_id);
          const newBal = finalNewBalance !== undefined ? finalNewBalance : (targetAcc ? Number((targetAcc.balance + delta).toFixed(2)) : undefined);
          if (newBal !== undefined) {
            syncAccountBalanceToCloud(data.account_id, newBal);
          }
        }
      }
    }

    // 樂觀更新本地畫面（預先標記 _isPendingSync，確保在收到雲端成功回執前若重新整理頁面絕不遺失）
    const isDemoPublic = isDemoLedgerId(currentLedger.id) && Boolean((data as any).is_demo_public);
    if (isDemoPublic) {
      (newTx as any).is_demo_public = true;
    }
    const isOnlinePublishing = (isConfigured && isCloudSynced && !isDemoLedgerId(newTx.ledger_id)) || (isConfigured && isDemoPublic);
    (newTx as any)._isPendingSync = true;
    const currentTxList = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const updated = [newTx, ...currentTxList.filter(t => t.id !== newTx.id)];
    updated.sort((a, b) => new Date(b.transacted_at).getTime() - new Date(a.transacted_at).getTime());
    transactionsRef.current = updated;
    setTransactions(updated);
    await saveTransactionsToStorage(updated);
    touchLedgerLastVisited(currentLedger.id, [newTx.created_at]).catch(() => {});

    if (newTx.type === 'memo') {
      scheduleMemoReminderNotifications(updated, members, currentUser?.id).catch(() => {});
    }

    // 若雲端已連線且為正式雲端帳本，推送至 Supabase PostgreSQL
    if (isOnlinePublishing) {
      try {
        const insertPayload: any = {
          id: newTx.id,
          ledger_id: newTx.ledger_id,
          creator_id: newTx.creator_id,
          category_id: newTx.category_id,
          amount: newTx.amount,
          type: newTx.type,
          paid_by: newTx.paid_by,
          transacted_at: newTx.transacted_at,
          is_settled: newTx.is_settled,
          merchant: newTx.merchant || null,
          note: newTx.type === 'memo' ? stripMemoInternalTag(newTx.note) : newTx.note,
        };

        if (newTx.payment_method) insertPayload.payment_method = newTx.payment_method;
        if (newTx.account_id && !newTx.account_id.startsWith('50000000')) {
          insertPayload.account_id = newTx.account_id;
        }
        if (newTx.is_reconciled !== undefined) insertPayload.is_reconciled = newTx.is_reconciled;

        if (newTx.completion_note) insertPayload.completion_note = newTx.completion_note;
        if (newTx.linked_transaction_id && isValidUUID(newTx.linked_transaction_id)) {
          insertPayload.linked_transaction_id = newTx.linked_transaction_id;
        }
        if (newTx.image_url) {
          insertPayload.image_url = newTx.image_url;
        }
        if (newTx.reminder_target) {
          insertPayload.reminder_target = newTx.reminder_target;
        }

        let txError: any = null;

        // 零金鑰免登入架構優化：若當前裝置無 Supabase Auth 工作階段 (無 authUserId)，
        // 表級 RLS insert 必定拋出 42501，故直接走 secure_batch_add_transactions 安全預存程序，
        // 消除多餘的 300~500ms 網路往返延遲
        if (!authUserId) {
          try {
            const clean = cleanTransactionForSync(insertPayload, validCreatorId, currentLedger.id);
            const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
              p_transactions: [clean],
            });
            if (!rpcErr && rpcRes && rpcRes.success !== false) {
              txError = null;
            } else {
              txError = rpcErr || { message: rpcRes?.message || 'RPC insert failed' };
            }
          } catch (e: any) {
            txError = e;
          }
        } else {
          const insertRes = await supabase.from('transactions').insert(insertPayload);
          txError = insertRes.error;

          // 若因外鍵 (23503) 約束報錯，自動修正為安全成員與預設分類並重試
          if (txError && (txError.code === '23503' || txError.message?.includes('foreign key'))) {
            delete insertPayload.account_id;
            insertPayload.paid_by = validCreatorId || authUserId;
            insertPayload.category_id = null;
            const retryFkRes = await supabase.from('transactions').insert(insertPayload);
            txError = retryFkRes.error;
          }

          // 雙軌穿透：若一般 Supabase 寫入因 RLS / Session 報錯，優先嘗試安全預存程序 RPC 穿透寫入
          if (txError) {
            try {
              const clean = cleanTransactionForSync(insertPayload, validCreatorId, currentLedger.id);
              const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
                p_transactions: [clean],
              });
              if (!rpcErr && rpcRes && rpcRes.success !== false) {
                txError = null;
              }
            } catch {}
          }
        }

        if (txError) {
          try {
            const token = getStorageServiceToken();
            const clean = cleanTransactionForSync(insertPayload, validCreatorId, currentLedger.id);
            const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions`, {
              method: 'POST',
              headers: {
                apikey: token,
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                Prefer: 'resolution=merge-duplicates',
              },
              body: JSON.stringify(clean),
            });
            if (res.ok) {
              txError = null;
            }
          } catch {}
        }

        if (txError) {
          console.warn('雲端寫入交易失敗 (保留本地待補同步):', txError.message);
          enqueueOfflineMutation({
            type: 'insert_transaction',
            ledgerId: currentLedger.id,
            payload: { tx: cleanTransactionForSync(newTx, validCreatorId, currentLedger.id) },
          }).catch(() => {});
        } else {
          // 雲端確認成功寫入，解除待同步標記並更新快取
          delete (newTx as any)._isPendingSync;
          const latestList = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
          const freshList = [newTx, ...latestList.filter(t => t.id !== newTx.id)];
          freshList.sort((a, b) => new Date(b.transacted_at).getTime() - new Date(a.transacted_at).getTime());
          transactionsRef.current = freshList;
          saveTransactionsToStorage(freshList).catch(() => {});

          if (newTx.splits && newTx.splits.length > 0) {
            // 同步分攤明細至 transaction_splits
            await supabase.from('transaction_splits').insert(
              newTx.splits.map(s => ({
                id: s.id,
                transaction_id: newTx.id,
                user_id: s.user_id,
                split_amount: s.split_amount,
                is_settled: s.is_settled,
              }))
            );
          }
        }
      } catch (err) {
        console.warn('雲端新增交易連線延遲，已保存於本機離線隊列稍後重試:', err);
        enqueueOfflineMutation({
          type: 'insert_transaction',
          ledgerId: currentLedger.id,
          payload: { tx: cleanTransactionForSync(newTx, validCreatorId, currentLedger.id) },
        }).catch(() => {});
      }
    } else if (!isDemoLedgerId(currentLedger.id)) {
      // 處於離線狀態或未配置即時發布時，排入本機離線隊列
      enqueueOfflineMutation({
        type: 'insert_transaction',
        ledgerId: currentLedger.id,
        payload: { tx: cleanTransactionForSync(newTx, validCreatorId, currentLedger.id) },
      }).catch(() => {});
    }

    // 若為生活待辦記事，向同公帳其他成員之裝置發送跨裝置即時推播 (含背景喚醒同步小工具)
    if (newTx.type === 'memo' && isConfigured && !isDemoLedgerId(currentLedger.id)) {
      // 個人專屬私密記事絕不打擾其他家庭成員
      if (newTx.reminder_target !== 'personal') {
        const parsedMemo = parseMemoNote(newTx.note);
        const categoryName = categories.find(c => c.id === newTx.category_id)?.name || parsedMemo.title;
        const isOrder = isGroupOrderMemo(categoryName, newTx.note);
        const isImportantGeneralMemo = Boolean(newTx.is_pinned) || Boolean(newTx.reminder_date);
        const sender = currentUser.display_name || '家人';

        if (isOrder) {
          const mode = detectCollaborativeOrderMode(categoryName, newTx.note);
          const storeName = extractStoreNameFromMemo(categoryName, newTx.note);

          if (mode === 'notice') {
            const noticeInfo = parseNoticeBoardSummary(newTx.note || '', categoryName);
            const targetMemberIds = !noticeInfo.isAllFamily && noticeInfo.targetNames.length > 0
              ? Array.from(
                  new Set(
                    noticeInfo.targetNames
                      .map((name) => findMemberByCollaborativeName(members, name)?.id)
                      .filter((id): id is string => Boolean(id && id !== currentUser.id))
                  )
                )
              : null;

            if (shouldPushFamilyNotice(noticeInfo)) {
              const pushContent = createGroupOrderPushNotification({
                mode,
                storeName,
                senderName: sender,
                isImportant: noticeInfo.isImportant,
                bodySnippet: noticeInfo.bodyText,
              });
              if (targetMemberIds !== null) {
                if (targetMemberIds.length > 0) {
                  sendFamilyPushNotification({
                    ledgerId: currentLedger.id,
                    senderName: sender,
                    title: pushContent.title,
                    body: pushContent.body,
                    type: 'memo_added',
                    data: { id: txId, mode, storeName, isImportant: true },
                    targetMemberIds,
                  }).catch(() => {});
                }
              } else {
                sendFamilyPushNotification({
                  ledgerId: currentLedger.id,
                  senderName: sender,
                  title: pushContent.title,
                  body: pushContent.body,
                  type: 'memo_added',
                  data: { id: txId, mode, storeName, isImportant: true },
                }).catch(() => {});
              }
            } else {
              // 一般家庭留言：僅背景靜默同步不響鈴推播，家人開啟 App 時於首頁提醒底座與看板安靜呈現
              sendFamilyPushNotification({
                ledgerId: currentLedger.id,
                senderName: sender,
                title: '',
                body: '',
                type: 'widget_sync',
                isSilent: true,
                data: { id: txId, mode, action: 'add_normal_notice' },
                ...(targetMemberIds && targetMemberIds.length > 0 ? { targetMemberIds } : {}),
              }).catch(() => {});
            }
          } else {
            const pushContent = createGroupOrderPushNotification({ mode, storeName, senderName: sender });

            sendFamilyPushNotification({
              ledgerId: currentLedger.id,
              senderName: sender,
              title: pushContent.title,
              body: pushContent.body,
              type: 'memo_added',
              data: { id: txId, mode, storeName },
            }).catch(() => {});
          }
        } else if (isImportantGeneralMemo) {
          // 僅當勾選「置頂 📌」或設定「到期提醒 🔔」的重要家庭記事時，才發送可視系統推播
          sendFamilyPushNotification({
            ledgerId: currentLedger.id,
            senderName: currentUser.display_name || '家庭成員',
            title: `📋 ${currentLedger.name} 重要待辦記事`,
            body: `${currentUser.display_name || '家庭成員'} 新增了待辦：${parsedMemo.title || '生活備忘'}`,
            type: 'memo_added',
            data: { id: txId },
          }).catch(() => {});
        } else {
          // 一般未置頂且無提醒之日常記事：僅發送無標題無內文之純背景同步，絕不彈出通知打擾家人
          sendFamilyPushNotification({
            ledgerId: currentLedger.id,
            senderName: currentUser.display_name || '家庭成員',
            title: '',
            body: '',
            type: 'widget_sync',
            isSilent: true,
            data: { id: txId, action: 'add_normal_memo' },
          }).catch(() => {});
        }
      }
    }

    return txId;
  };

  // 家長一鍵撥款 / 轉帳記帳（支援「內部轉帳」與「雙向收支記帳」雙模式）
  const transferAllowance = async (data: {
    amount: number;
    fromMemberId: string;
    toMemberId: string;
    mode?: 'transfer' | 'expense_income';
    expenseCategoryId?: string;
    incomeCategoryId?: string;
    paymentMethod?: PaymentMethod;
    accountId?: string;
    transacted_at?: string;
    note?: string;
    linked_transaction_id?: string;
  }): Promise<{ success: boolean; error?: string; parentTxId?: string; kidTxId?: string; transferTxId?: string }> => {
    if (currentLedger.is_read_only) {
      return { success: false, error: '此帳本已開啟唯讀封存保護，無法進行轉帳或零用錢發放' };
    }
    if (!data.amount || isNaN(data.amount) || data.amount <= 0) {
      return { success: false, error: '請輸入大於 0 的有效金額' };
    }

    const fromMember = members.find(m => m.id === data.fromMemberId) || getMemberById(data.fromMemberId) || effectiveCurrentUser;
    const toMember = members.find(m => m.id === data.toMemberId) || getMemberById(data.toMemberId);

    if (!toMember) {
      return { success: false, error: '請選擇受款成員' };
    }
    if (fromMember.id === toMember.id) {
      return { success: false, error: '出資成員與受款成員不能相同' };
    }

    const isTransferMode = data.mode !== 'expense_income';

    // 1. 解析出資方支出分類 (優先取指定分類、育兒教育、零用錢)
    let expCat = (data.expenseCategoryId ? getCategoryById(data.expenseCategoryId) : undefined);
    if (!expCat || expCat.type !== 'expense') {
      expCat = categories.find(c => c.type === 'expense' && (c.name.includes('育兒') || c.name.includes('教育') || c.name.includes('零用')))
        || categories.find(c => c.type === 'expense')
        || DEFAULT_CATEGORIES.find(c => c.name === '育兒教育')
        || DEFAULT_CATEGORIES[0];
    }

    // 2. 解析受款方收入分類 (優先取「零用錢」收入分類)
    let incCat = (data.incomeCategoryId ? getCategoryById(data.incomeCategoryId) : undefined);
    if (!incCat || incCat.type !== 'income') {
      incCat = categories.find(c => c.type === 'income' && (c.name.includes('零用') || c.name === '零用錢'))
        || categories.find(c => c.type === 'income')
        || DEFAULT_CATEGORIES.find(c => c.name === '零用錢')
        || DEFAULT_CATEGORIES[7];
    }

    const parentTxId = generateUUID();
    const kidTxId = generateUUID();

    let authUserId: string | undefined;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      authUserId = session?.user?.id;
    } catch {}
    let validCreatorId: string =
      effectiveCurrentUser?.id && isValidUUID(effectiveCurrentUser.id) && !effectiveCurrentUser.id.startsWith('20000000')
        ? effectiveCurrentUser.id
        : (authUserId && isValidUUID(authUserId)
            ? authUserId
            : (members.find(m => isValidUUID(m.id) && !m.id.startsWith('20000000'))?.id || DEMO_USER_DAD));

    let validLedgerId = currentLedger.id;
    if (!isValidUUID(validLedgerId)) {
      validLedgerId = DEMO_LEDGER_ID;
    }

    const baseDate = data.transacted_at ? new Date(data.transacted_at) : new Date();
    const parentTransactedAt = !isNaN(baseDate.getTime()) ? baseDate.toISOString() : new Date().toISOString();
    const kidTransactedAt = !isNaN(baseDate.getTime()) ? new Date(baseDate.getTime() + 1).toISOString() : new Date().toISOString();

    const customNote = (data.note || '').trim();
    const transferNote = customNote ? `給${toMember.display_name}零用錢: ${customNote}` : `給 ${toMember.display_name} 零用錢`;
    const parentNote = customNote ? `給${toMember.display_name}零用錢: ${customNote}` : `給 ${toMember.display_name} 零用錢`;
    const kidNote = customNote ? `${fromMember.display_name}給的零用錢: ${customNote}` : `${fromMember.display_name} 給的零用錢`;

    const resolvedAccount = data.accountId ? getAccountById(data.accountId) : undefined;

    const transferTx: Transaction = {
      id: parentTxId,
      ledger_id: validLedgerId,
      creator_id: validCreatorId,
      category_id: expCat.id,
      category: expCat,
      amount: data.amount,
      type: 'transfer',
      paid_by: fromMember.id,
      completed_by: toMember.id,
      merchant: toMember.display_name,
      payment_method: data.paymentMethod || 'cash',
      account_id: data.accountId || undefined,
      payment_account: resolvedAccount,
      is_reconciled: false,
      note: transferNote,
      transacted_at: parentTransactedAt,
      linked_transaction_id: data.linked_transaction_id,
      is_settled: true,
      created_at: new Date().toISOString(),
    };

    const parentTx: Transaction = {
      id: parentTxId,
      ledger_id: validLedgerId,
      creator_id: validCreatorId,
      category_id: expCat.id,
      category: expCat,
      amount: data.amount,
      type: 'expense',
      paid_by: fromMember.id,
      merchant: toMember.display_name,
      payment_method: data.paymentMethod || 'cash',
      account_id: data.accountId || undefined,
      payment_account: resolvedAccount,
      is_reconciled: false,
      note: parentNote,
      transacted_at: parentTransactedAt,
      linked_transaction_id: data.linked_transaction_id,
      is_settled: false,
      created_at: new Date().toISOString(),
    };

    const kidTx: Transaction = {
      id: kidTxId,
      ledger_id: validLedgerId,
      creator_id: validCreatorId,
      category_id: incCat.id,
      category: incCat,
      amount: data.amount,
      type: 'income',
      paid_by: toMember.id,
      merchant: fromMember.display_name,
      payment_method: data.paymentMethod || 'cash',
      is_reconciled: false,
      note: kidNote,
      transacted_at: kidTransactedAt,
      is_settled: true,
      created_at: new Date().toISOString(),
    };

    // 若出資方式為儲值卡 (stored_value) 且有指定卡片，扣減該卡餘額並同步雲端
    if (data.paymentMethod === 'stored_value' && data.accountId) {
      let finalNewBalance: number | undefined;
      setPaymentAccounts((prev) => {
        const updated = prev.map(acc => {
          if (acc.id === data.accountId) {
            finalNewBalance = Number((acc.balance - data.amount).toFixed(2));
            return { ...acc, balance: finalNewBalance };
          }
          return acc;
        });
        savePaymentAccountsToStorage(updated).catch(() => {});
        return updated;
      });

      if (isConfigured && !isDemoLedgerId(validLedgerId) && !data.accountId.startsWith('50000000')) {
        const targetAcc = paymentAccounts.find(a => a.id === data.accountId);
        const newBal = finalNewBalance !== undefined ? finalNewBalance : (targetAcc ? Number((targetAcc.balance - data.amount).toFixed(2)) : undefined);
        if (newBal !== undefined) {
          syncAccountBalanceToCloud(data.accountId, newBal, validLedgerId);
        }
      }
    }

    const createdTxs = isTransferMode ? [transferTx] : [parentTx, kidTx];

    // 樂觀更新本地畫面
    const isOnlinePublishing = isConfigured && isCloudSynced && !isDemoLedgerId(validLedgerId);
    createdTxs.forEach(t => {
      (t as any)._isPendingSync = true;
    });

    setTransactions((prev) => {
      const nextTx = [...createdTxs, ...prev];
      saveTransactionsToStorage(nextTx).catch(() => {});
      return nextTx;
    });

    // 廣播即時通知
    triggerLiveToast({
      id: `allowance-${parentTxId}-${Date.now()}`,
      type: 'insert',
      actorName: fromMember.display_name,
      avatar: fromMember.avatar_url || '🎁',
      title: isTransferMode ? '🎁 零用錢內部轉帳' : '🎁 發放零用錢',
      message: isTransferMode
        ? `轉帳 NT$ ${data.amount.toLocaleString()} 給 ${toMember.display_name}（內部轉帳，不計家庭支出）`
        : `撥款 NT$ ${data.amount.toLocaleString()} 給 ${toMember.display_name}（已自動產生雙向紀錄）`,
      amount: data.amount,
      createdAt: Date.now(),
    });
    touchLedgerLastVisited(currentLedger.id).catch(() => {});

    const makeAllowancePayload = (tx: Transaction) => {
      const payload: any = {
        id: tx.id,
        ledger_id: tx.ledger_id,
        creator_id: tx.creator_id,
        category_id: tx.category_id,
        amount: tx.amount,
        type: tx.type,
        paid_by: tx.paid_by,
        transacted_at: tx.transacted_at,
        is_settled: tx.is_settled,
      };
      if (tx.completed_by) {
        payload.completed_by = tx.completed_by;
      }
      payload.merchant = tx.merchant || null;
      payload.note = tx.type === 'memo' ? stripMemoInternalTag(tx.note) : tx.note;
      if (tx.payment_method) payload.payment_method = tx.payment_method;
      if (tx.account_id && !tx.account_id.startsWith('50000000')) payload.account_id = tx.account_id;
      if (tx.is_reconciled !== undefined) payload.is_reconciled = tx.is_reconciled;
      if (tx.linked_transaction_id && isValidUUID(tx.linked_transaction_id)) {
        payload.linked_transaction_id = tx.linked_transaction_id;
      }
      return payload;
    };

    const allowancePayloads = createdTxs.map(makeAllowancePayload);
    const enqueueAllowanceTxsOffline = async () => {
      for (let i = 0; i < createdTxs.length; i++) {
        const tx = createdTxs[i];
        const insertPayload = allowancePayloads[i];
        await enqueueOfflineMutation({
          type: 'insert_transaction',
          ledgerId: validLedgerId,
          payload: { tx, insertPayload },
        }).catch(() => {});
      }
    };

    // 若正式雲端帳本，同步寫入 Supabase
    if (isOnlinePublishing) {
      try {
        const payloads = allowancePayloads;
        let txError: any = null;

        // 零金鑰免登入架構優化：若無 Supabase Auth session，直接調用 secure_batch_add_transactions
        if (!authUserId) {
          try {
            const cleanPayloads = payloads.map(p => cleanTransactionForSync(p, validCreatorId, currentLedger.id));
            const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
              p_transactions: cleanPayloads,
            });
            if (!rpcErr && rpcRes && rpcRes.success !== false) {
              txError = null;
            } else {
              txError = rpcErr || { message: rpcRes?.message || 'RPC insert failed' };
            }
          } catch (e: any) {
            txError = e;
          }
        } else {
          const insertRes = await supabase.from('transactions').insert(payloads);
          txError = insertRes.error;

          if (txError && (txError.code === '23503' || txError.message?.includes('foreign key'))) {
            const safePayloads = payloads.map(p => ({
              ...p,
              paid_by: validCreatorId || authUserId,
              category_id: null,
              account_id: null,
            }));
            const retryFkRes = await supabase.from('transactions').insert(safePayloads);
            txError = retryFkRes.error;
          }

          // 雙軌穿透：若一般連線受限於 RLS 或 Session 報錯，嘗試安全預存程序 RPC 穿透寫入
          if (txError) {
            try {
              const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
                p_transactions: payloads,
              });
              if (!rpcErr && rpcRes && rpcRes.success !== false) {
                txError = null;
              }
            } catch {}
          }
        }

        if (txError) {
          console.warn('雲端寫入零用錢交易失敗，排入離線隊列待補傳:', txError.message);
          await enqueueAllowanceTxsOffline();
        } else {
          const syncedIds = new Set(createdTxs.map(t => t.id));
          setTransactions((prev) => {
            const nextTx = prev.map(t => (syncedIds.has(t.id) ? { ...t, _isPendingSync: false } : t));
            saveTransactionsToStorage(nextTx).catch(() => {});
            return nextTx;
          });
        }
      } catch (err: any) {
        console.warn('雲端推送零用錢交易異常，排入離線隊列待補傳:', err?.message || err);
        await enqueueAllowanceTxsOffline();
      }
    } else if (!isDemoLedgerId(validLedgerId)) {
      await enqueueAllowanceTxsOffline();
    }

    return {
      success: true,
      parentTxId,
      kidTxId: isTransferMode ? undefined : kidTxId,
      transferTxId: isTransferMode ? parentTxId : undefined,
    };
  };

  // 刪除交易（同步留存 30 天回收桶快照與操作稽核資訊）
  const deleteTransaction = async (id: string, options?: { source?: DeleteTransactionSource }) => {
    if (currentLedger.is_read_only) {
      safeAlert('🔒 唯讀帳本保護中', `「${currentLedger.name}」已開啟唯讀封存保護，無法刪除記帳。\n若需刪除，請先至「切換帳本」解除唯讀鎖定。`);
      return;
    }
    const deleteSource: DeleteTransactionSource = options?.source || 'manual';
    const deletedById = effectiveCurrentUser?.id || currentUser?.id || null;
    const deletedByName = effectiveCurrentUser?.display_name || currentUser?.display_name || '家人';
    deletedTxIdsRef.current.add(id);
    const targetTx = (transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions).find(t => t.id === id);
    const deleteSnapshot = targetTx
      ? cleanTransactionForSync(targetTx, currentLedger?.created_by || currentUser?.id, currentLedger.id)
      : null;
    const deleteSplitsSnapshot = Array.isArray(targetTx?.splits) ? targetTx.splits : [];

    // 0. 本機暫存刪除快照（支援離線、示範帳本與回收桶即時檢視）
    if (targetTx && deleteSnapshot) {
      try {
        const snapKey = `${STORAGE_KEYS.DELETED_TX_SNAPSHOTS}_${currentLedger.id}`;
        const savedSnapStr = await AsyncStorage.getItem(snapKey);
        const existingSnaps: DeletedTransactionRecord[] = savedSnapStr ? JSON.parse(savedSnapStr) : [];
        const newSnap: DeletedTransactionRecord = {
          id: targetTx.id,
          ledger_id: currentLedger.id,
          deleted_at: new Date().toISOString(),
          snapshot: deleteSnapshot,
          splits_snapshot: deleteSplitsSnapshot,
          deleted_by: deletedById,
          deleted_by_name: deletedByName,
          delete_source: deleteSource,
        };
        const mergedSnaps = [
          newSnap,
          ...(Array.isArray(existingSnaps) ? existingSnaps : []).filter(
            (s) => s && s.id !== targetTx.id && isWithinRecycleBinWindow(s.deleted_at, RECYCLE_BIN_RETENTION_DAYS)
          ),
        ].slice(0, 100);
        await AsyncStorage.setItem(snapKey, JSON.stringify(mergedSnaps));
      } catch {}
    }

    // 若為儲值卡消費、退款或轉帳，更新卡片餘額並同步雲端
    if (targetTx) {
      if ((targetTx.type === 'expense' || targetTx.type === 'income') && targetTx.payment_method === 'stored_value' && targetTx.account_id) {
        const delta = targetTx.type === 'expense' ? targetTx.amount : -targetTx.amount;
        if (delta !== 0) {
          let finalNewBalance: number | undefined;
          setPaymentAccounts((prev) => {
            const updated = prev.map(acc => {
              if (acc.id === targetTx.account_id) {
                finalNewBalance = Number((acc.balance + delta).toFixed(2));
                return { ...acc, balance: finalNewBalance };
              }
              return acc;
            });
            savePaymentAccountsToStorage(updated).catch(() => {});
            return updated;
          });

          if (isConfigured && !isDemoLedgerId(currentLedger.id) && !targetTx.account_id.startsWith('50000000')) {
            const targetAcc = paymentAccounts.find(a => a.id === targetTx.account_id);
            const newBal = finalNewBalance !== undefined ? finalNewBalance : (targetAcc ? Number((targetAcc.balance + delta).toFixed(2)) : undefined);
            if (newBal !== undefined) {
              syncAccountBalanceToCloud(targetTx.account_id, newBal);
            }
          }
        }
      } else if (targetTx.type === 'transfer') {
        const transferFee = getTransferFeeAmount(targetTx);
        const linkedToAcc = targetTx.linked_transaction_id
          ? paymentAccounts.find(a => a.id === targetTx.linked_transaction_id)
          : undefined;
        const fromAcc = targetTx.account_id
          ? paymentAccounts.find(a => a.id === targetTx.account_id)
          : undefined;

        const isAccountTransfer = Boolean(linkedToAcc);
        const shouldRefundFrom =
          fromAcc &&
          fromAcc.type !== 'credit_card' &&
          (isAccountTransfer || targetTx.payment_method === 'stored_value');

        const fallbackToAcc =
          linkedToAcc ||
          paymentAccounts.find(
            a =>
              a.type === 'stored_value' &&
              (targetTx.merchant === `${a.name}儲值` ||
                targetTx.merchant === `${a.name}加值` ||
                targetTx.note?.includes(`存入【${a.name}】`))
          );

        const shouldDeductTo =
          fallbackToAcc &&
          (fallbackToAcc.type === 'bank' ||
            fallbackToAcc.type === 'cash' ||
            fallbackToAcc.type === 'stored_value');

        const deltaMap = new Map<string, number>();
        if (shouldRefundFrom && fromAcc) {
          deltaMap.set(fromAcc.id, (deltaMap.get(fromAcc.id) || 0) + targetTx.amount + transferFee);
        }
        if (shouldDeductTo && fallbackToAcc) {
          deltaMap.set(fallbackToAcc.id, (deltaMap.get(fallbackToAcc.id) || 0) - targetTx.amount);
        }

        if (deltaMap.size > 0) {
          const finalBalances = new Map<string, number>();
          setPaymentAccounts((prev) => {
            const updated = prev.map(acc => {
              const delta = deltaMap.get(acc.id);
              if (delta !== undefined && delta !== 0) {
                const newBal = Number((acc.balance + delta).toFixed(2));
                finalBalances.set(acc.id, newBal);
                return { ...acc, balance: newBal };
              }
              return acc;
            });
            savePaymentAccountsToStorage(updated).catch(() => {});
            return updated;
          });

          if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
            deltaMap.forEach((delta, accId) => {
              if (!accId.startsWith('50000000') && delta !== 0) {
                const accObj = paymentAccounts.find(a => a.id === accId);
                const newBal =
                  finalBalances.get(accId) ??
                  (accObj ? Number((accObj.balance + delta).toFixed(2)) : undefined);
                if (newBal !== undefined) {
                  syncAccountBalanceToCloud(accId, newBal);
                }
              }
            });
          }
        }
      }
    }

    // 1. 本地立即清除，並同步解除指向此已刪除交易的孤兒連動 ID (linked_transaction_id)
    const hasLinkedPeers = transactions.some(t => t.id !== id && t.linked_transaction_id === id);
    const updated = transactions
      .filter(t => t.id !== id)
      .map(t => (t.linked_transaction_id === id ? { ...t, linked_transaction_id: undefined } : t));
    setTransactions(updated);
    await saveTransactionsToStorage(updated);

    if (hasLinkedPeers && isConfigured && !isDemoLedgerId(currentLedger.id)) {
      supabase
        .from('transactions')
        .update({ linked_transaction_id: null })
        .eq('ledger_id', currentLedger.id)
        .eq('linked_transaction_id', id)
        .then(() => {}, () => {});
    }

    if (targetTx?.type === 'memo') {
      scheduleMemoReminderNotifications(updated, members, currentUser?.id).catch(() => {});
    }

    // 1.1 核心防護：立即自離線待補佇列中撤回該交易的所有 pending 操作（防杜後續補傳將剛刪除之交易復活回雲端！）
    cancelOfflineMutationByTxId(id).catch(() => {});

    // 2. 記錄至已刪除清單，避免離線補同步時誤當作未上傳交易重新插入
    try {
      const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${currentLedger.id}`;
      const savedDeletedStr = await AsyncStorage.getItem(deletedKey);
      const deletedList: string[] = savedDeletedStr ? JSON.parse(savedDeletedStr) : [];
      if (!deletedList.includes(id)) {
        deletedList.push(id);
        if (deletedList.length > 500) deletedList.shift();
        await AsyncStorage.setItem(deletedKey, JSON.stringify(deletedList));
      }
    } catch {}

    // 3. 即時廣播給所有已連線裝置（跨裝置毫秒級同步；示範體驗沙盒嚴格禁止跨裝置串音）
    if (channelRef.current && !isDemoLedgerId(currentLedger.id)) {
      try {
        channelRef.current.send({
          type: 'broadcast',
          event: 'TX_DELETED',
          payload: {
            id,
            txType: targetTx?.type,
            actorName: effectiveCurrentUser?.display_name || '家人',
            ledgerId: currentLedger.id,
          },
        });
      } catch (err) {
        console.warn('Realtime 廣播刪除事件失敗:', err);
      }
    }

    // 4. 雲端同步刪除 (優先透過資料庫 SECURITY DEFINER RPC 安全刪除並保存快照，遇舊版資料庫自動降級 2 參數)
    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        let deletedOk = false;
        try {
          let { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_delete_transaction', {
            p_tx_id: id,
            p_ledger_id: currentLedger.id,
            p_deleted_by: deletedById,
            p_deleted_by_name: deletedByName,
            p_delete_source: deleteSource,
          });
          if (
            rpcErr &&
            (rpcErr.code === 'PGRST202' ||
              String(rpcErr.message || '').toLowerCase().includes('function') ||
              String(rpcErr.message || '').toLowerCase().includes('parameter'))
          ) {
            const legacyRes = await supabase.rpc('secure_delete_transaction', {
              p_tx_id: id,
              p_ledger_id: currentLedger.id,
            });
            rpcRes = legacyRes.data;
            rpcErr = legacyRes.error;
          }
          if (!rpcErr && rpcRes && rpcRes.success !== false) {
            deletedOk = true;
          }
        } catch {}

        if (!deletedOk) {
          try {
            await supabase.from('transaction_splits').delete().eq('transaction_id', id);
          } catch {}

          // 先寫入墓碑表以防舊裝置復活（優先寫入完整回收桶快照與操作稽核）
          await insertDeletedTransactionTombstoneWithFallback({
            id,
            ledgerId: currentLedger.id,
            snapshot: deleteSnapshot,
            splitsSnapshot: deleteSplitsSnapshot,
            deletedBy: deletedById,
            deletedByName,
            deleteSource,
          });

          let { data: delRows, error } = await supabase.from('transactions').delete().eq('id', id).select('id');
          let rowsAffected = delRows ? delRows.length : 0;

          if (error || rowsAffected === 0) {
            try {
              const token = getStorageServiceToken();
              if (token) {
                const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions?id=eq.${id}&ledger_id=eq.${currentLedger.id}`, {
                  method: 'DELETE',
                  headers: {
                    apikey: token,
                    Authorization: `Bearer ${token}`,
                  },
                });
                if (res.ok) {
                  error = null;
                  rowsAffected = 1;
                }
              }
            } catch {}
          }

          if (error || rowsAffected === 0) {
            console.warn('雲端刪除交易失敗或受影響筆數為 0，排入離線隊列稍後重試:', error?.message || '0 rows deleted');
            enqueueOfflineMutation({
              type: 'delete_transaction',
              ledgerId: currentLedger.id,
              payload: {
                id,
                deletedBy: deletedById,
                deletedByName,
                deleteSource,
                snapshot: deleteSnapshot,
                splitsSnapshot: deleteSplitsSnapshot,
              },
            }).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('雲端刪除交易連線失敗，排入離線隊列稍後重試:', err);
        enqueueOfflineMutation({
          type: 'delete_transaction',
          ledgerId: currentLedger.id,
          payload: {
            id,
            deletedBy: deletedById,
            deletedByName,
            deleteSource,
            snapshot: deleteSnapshot,
            splitsSnapshot: deleteSplitsSnapshot,
          },
        }).catch(() => {});
      }
    } else if (!isDemoLedgerId(currentLedger.id)) {
      enqueueOfflineMutation({
        type: 'delete_transaction',
        ledgerId: currentLedger.id,
        payload: {
          id,
          deletedBy: deletedById,
          deletedByName,
          deleteSource,
          snapshot: deleteSnapshot,
          splitsSnapshot: deleteSplitsSnapshot,
        },
      }).catch(() => {});
    }

    // 若刪除生活待辦記事，發送無標題無內文之純背景同步通知，僅刷新小工具，絕不彈出通知打擾家人
    if (targetTx?.type === 'memo' && isConfigured && !isDemoLedgerId(currentLedger.id)) {
      sendFamilyPushNotification({
        ledgerId: currentLedger.id,
        senderName: currentUser.display_name || '家庭成員',
        title: '',
        body: '',
        type: 'widget_sync',
        isSilent: true,
        data: { id, action: 'delete' },
      }).catch(() => {});
    }
  };

  // 讀取近 30 天交易回收桶刪除紀錄
  const fetchDeletedTransactions = async (): Promise<{
    items: DeletedTransactionRecord[];
    schemaUpgraded: boolean;
    error?: string;
  }> => {
    const activeLedger = currentLedgerRef.current || currentLedger;
    const ledgerId = activeLedger?.id;
    const viewerId = effectiveCurrentUser?.id || currentUser?.id;
    if (!ledgerId) return { items: [], schemaUpgraded: true };

    const snapKey = `${STORAGE_KEYS.DELETED_TX_SNAPSHOTS}_${ledgerId}`;
    const readLocalSnaps = async (): Promise<DeletedTransactionRecord[]> => {
      try {
        const raw = await AsyncStorage.getItem(snapKey);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
          .filter((r: any) => r && r.id && isWithinRecycleBinWindow(r.deleted_at, RECYCLE_BIN_RETENTION_DAYS))
          .filter((r: DeletedTransactionRecord) => canViewDeletedTransactionRecord(r, viewerId));
      } catch {
        return [];
      }
    };

    if (!isConfigured || isDemoLedgerId(ledgerId)) {
      if (isDemoLedgerId(ledgerId)) {
        try {
          const seededKey = `${DEMO_RECYCLE_BIN_SEEDED_KEY}_${ledgerId}`;
          const [rawSnaps, seededFlag] = await Promise.all([
            AsyncStorage.getItem(snapKey),
            AsyncStorage.getItem(seededKey),
          ]);
          if (rawSnaps === null && seededFlag !== '1') {
            const seededDemo = getSweethomeInitialDeletedTransactions().map((r) => ({
              ...r,
              ledger_id: ledgerId,
              snapshot: r.snapshot ? { ...r.snapshot, ledger_id: ledgerId } : r.snapshot,
            }));
            await AsyncStorage.setItem(snapKey, JSON.stringify(seededDemo));
            await AsyncStorage.setItem(seededKey, '1');
            const visibleSeeded = seededDemo.filter((r) => canViewDeletedTransactionRecord(r, viewerId));
            return { items: visibleSeeded, schemaUpgraded: true };
          }
        } catch {}
      }
      const localItems = await readLocalSnaps();
      return { items: localItems, schemaUpgraded: true };
    }

    const cutoffIso = new Date(Date.now() - RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    try {
      const { data, error } = await supabase
        .from('deleted_transactions')
        .select('id, ledger_id, deleted_at, snapshot, splits_snapshot, deleted_by, deleted_by_name, delete_source')
        .eq('ledger_id', ledgerId)
        .gte('deleted_at', cutoffIso)
        .order('deleted_at', { ascending: false })
        .limit(200);

      if (!error && Array.isArray(data)) {
        const records = data as DeletedTransactionRecord[];
        // 以雲端為準並保留僅在本地且尚未同步的極端快照
        const localSnaps = await readLocalSnaps().catch(() => []);
        const cloudById = new Map<string, DeletedTransactionRecord>(records.map((r) => [r.id, r]));
        const mergedForCache = records.map((r) => {
          if (!r.snapshot) {
            const localMatch = localSnaps.find((ls) => ls.id === r.id && Boolean(ls.snapshot));
            if (localMatch) return { ...r, ...localMatch, deleted_at: r.deleted_at };
          }
          return r;
        });
        AsyncStorage.setItem(snapKey, JSON.stringify(mergedForCache.slice(0, 200))).catch(() => {});
        const visibleItems = mergedForCache.filter((r) => {
          if (!cloudById.has(r.id)) return false;
          return canViewDeletedTransactionRecord(r, viewerId);
        });
        return { items: visibleItems, schemaUpgraded: true };
      }

      // 尚未套用 20261220_transaction_recycle_bin.sql：優雅降級為基本欄位查詢
      if (error && (error.code === '42703' || String(error.message || '').includes('does not exist'))) {
        const { data: legacyRows, error: legacyErr } = await supabase
          .from('deleted_transactions')
          .select('id, ledger_id, deleted_at')
          .eq('ledger_id', ledgerId)
          .gte('deleted_at', cutoffIso)
          .order('deleted_at', { ascending: false })
          .limit(200);
        if (!legacyErr && Array.isArray(legacyRows)) {
          const localSnaps = await readLocalSnaps();
          const localMap = new Map(localSnaps.map((s) => [s.id, s]));
          const mapped = legacyRows.map((row: any) => {
            const localHit = localMap.get(row.id);
            return localHit ? { ...row, ...localHit, deleted_at: row.deleted_at } : row;
          }) as DeletedTransactionRecord[];
          return {
            items: mapped.filter((r) => canViewDeletedTransactionRecord(r, viewerId)),
            schemaUpgraded: false,
          };
        }
      }

      const fallbackLocal = await readLocalSnaps();
      return {
        items: fallbackLocal,
        schemaUpgraded: true,
        error: error?.message || '讀取雲端回收桶失敗，已暫時顯示本機紀錄',
      };
    } catch (err: any) {
      const fallbackLocal = await readLocalSnaps();
      return {
        items: fallbackLocal,
        schemaUpgraded: true,
        error: err?.message || '目前為離線狀態，已顯示本機暫存刪除紀錄',
      };
    }
  };

  // 一鍵還原回收桶中的已刪除交易（含卡片／帳戶餘額同步回寫與即時廣播）
  const restoreDeletedTransaction = async (
    record: DeletedTransactionRecord
  ): Promise<{ success: boolean; error?: string }> => {
    const activeLedger = currentLedgerRef.current || currentLedger;
    if (!activeLedger?.id) return { success: false, error: '找不到目前帳本' };
    if (activeLedger.is_read_only) {
      safeAlert('🔒 唯讀帳本保護中', `「${activeLedger.name}」已開啟唯讀封存保護，無法還原交易。`);
      return { success: false, error: '唯讀帳本保護中，無法還原' };
    }
    if (!record?.snapshot) {
      return { success: false, error: '此筆紀錄缺少內容快照，無法還原' };
    }

    let restoredRaw: any = { ...record.snapshot, id: record.id, ledger_id: activeLedger.id };
    if (isConfigured && !isDemoLedgerId(activeLedger.id)) {
      try {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_restore_deleted_transaction', {
          p_tx_id: record.id,
          p_ledger_id: activeLedger.id,
        });
        if (rpcErr) {
          const msg =
            rpcErr.code === 'PGRST202' || String(rpcErr.message || '').includes('does not exist')
              ? '雲端資料庫尚未套用交易回收桶遷移腳本（20261220_transaction_recycle_bin.sql），請先於 Supabase SQL Editor 執行後再試。'
              : rpcErr.message || '雲端還原失敗';
          return { success: false, error: msg };
        }
        if (!rpcRes || rpcRes.success === false) {
          return { success: false, error: rpcRes?.message || rpcRes?.error || '雲端還原失敗' };
        }
        if (rpcRes.transaction) {
          restoredRaw = rpcRes.transaction;
        }
      } catch (err: any) {
        return { success: false, error: err?.message || '連線失敗，無法還原交易' };
      }
    }

    // 1. 移除本機刪除黑名單與本機回收桶快照
    deletedTxIdsRef.current.delete(record.id);
    try {
      const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${activeLedger.id}`;
      const savedDeletedStr = await AsyncStorage.getItem(deletedKey);
      if (savedDeletedStr) {
        const list = JSON.parse(savedDeletedStr);
        if (Array.isArray(list)) {
          await AsyncStorage.setItem(deletedKey, JSON.stringify(list.filter((x: string) => x !== record.id)));
        }
      }
    } catch {}
    try {
      const snapKey = `${STORAGE_KEYS.DELETED_TX_SNAPSHOTS}_${activeLedger.id}`;
      const savedSnapStr = await AsyncStorage.getItem(snapKey);
      if (savedSnapStr) {
        const list: DeletedTransactionRecord[] = JSON.parse(savedSnapStr);
        if (Array.isArray(list)) {
          await AsyncStorage.setItem(snapKey, JSON.stringify(list.filter((s) => s.id !== record.id)));
        }
      }
    } catch {}

    // 2. 正規化並合併回目前交易列表與快取
    const decodedMemo = decodeMemoMerchantTag(restoredRaw.merchant);
    const resolvedType: TransactionType =
      decodedMemo.isMemo || (restoredRaw.type === 'transfer' && Number(restoredRaw.amount || 0) === 0)
        ? 'memo'
        : ((restoredRaw.type || 'expense') as TransactionType);
    const normalizedTx: Transaction = hydrateTransactionWithInvoice({
      ...restoredRaw,
      id: record.id,
      ledger_id: activeLedger.id,
      type: resolvedType,
      amount: Number(restoredRaw.amount || 0),
      note: resolvedType === 'memo' ? stripMemoInternalTag(restoredRaw.note || '') : restoredRaw.note || '',
      reminder_date: decodedMemo.reminderDate || restoredRaw.reminder_date,
      reminder_calendar: decodedMemo.reminderCalendar || restoredRaw.reminder_calendar,
      reminder_repeat: decodedMemo.reminderRepeat || restoredRaw.reminder_repeat,
      reminder_target: decodedMemo.reminderTarget || restoredRaw.reminder_target || 'family',
      reminder_relay: Boolean(decodedMemo.isRelay ?? restoredRaw.reminder_relay),
      reminder_relay_offset: decodedMemo.relayOffsetDays ?? restoredRaw.reminder_relay_offset,
      completed_by: decodedMemo.completedBy || restoredRaw.completed_by,
      completed_at: decodedMemo.completedAt || restoredRaw.completed_at,
      is_pinned: Boolean(decodedMemo.isPinned ?? restoredRaw.is_pinned),
      splits: Array.isArray(record.splits_snapshot) ? record.splits_snapshot : restoredRaw.splits,
      category: getCategoryById(restoredRaw.category_id),
      payer_profile: getMemberById(restoredRaw.paid_by),
      payment_account: restoredRaw.account_id ? getAccountById(restoredRaw.account_id) : undefined,
    });

    const baseList = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const nextList = upsertAndSortTransactionsByDate(baseList, normalizedTx, 'insert');
    transactionsRef.current = nextList;
    setTransactions(nextList);
    await saveTransactionsToStorage(nextList);

    // 3. 若為儲值卡消費／退款或帳戶轉帳，反向同步回復帳戶餘額
    const deltaMap = computeRestoreBalanceDeltas(normalizedTx, paymentAccounts);
    if (deltaMap.size > 0) {
      const finalBalances = new Map<string, number>();
      setPaymentAccounts((prev) => {
        const updatedAccs = prev.map((acc) => {
          const delta = deltaMap.get(acc.id);
          if (delta !== undefined && delta !== 0) {
            const newBal = Number((acc.balance + delta).toFixed(2));
            finalBalances.set(acc.id, newBal);
            return { ...acc, balance: newBal };
          }
          return acc;
        });
        savePaymentAccountsToStorage(updatedAccs).catch(() => {});
        return updatedAccs;
      });
      if (isConfigured && !isDemoLedgerId(activeLedger.id)) {
        deltaMap.forEach((delta, accId) => {
          if (!accId.startsWith('50000000') && delta !== 0) {
            const accObj = paymentAccounts.find((a) => a.id === accId);
            const newBal =
              finalBalances.get(accId) ??
              (accObj ? Number((accObj.balance + delta).toFixed(2)) : undefined);
            if (newBal !== undefined) {
              syncAccountBalanceToCloud(accId, newBal);
            }
          }
        });
      }
    }

    // 4. 生活記事重排提醒與跨裝置即時廣播
    if (normalizedTx.type === 'memo') {
      scheduleMemoReminderNotifications(nextList, members, currentUser?.id).catch(() => {});
    }
    if (channelRef.current && !isDemoLedgerId(activeLedger.id)) {
      try {
        channelRef.current.send({
          type: 'broadcast',
          event: 'TX_RESTORED',
          payload: {
            id: record.id,
            ledgerId: activeLedger.id,
            actorName: effectiveCurrentUser?.display_name || '家人',
          },
        });
      } catch {}
    }

    if (isDemoLedgerId(activeLedger.id)) {
      AsyncStorage.getItem('@sweethome_completed_quests')
        .then((raw) => {
          const parsed = raw ? JSON.parse(raw) : [];
          if (Array.isArray(parsed) && !parsed.includes('quest_recycle_bin')) {
            AsyncStorage.setItem(
              '@sweethome_completed_quests',
              JSON.stringify([...parsed, 'quest_recycle_bin'])
            ).catch(() => {});
          }
        })
        .catch(() => {});
    }

    return { success: true };
  };

  // 永久清除單筆或整本帳本刪除快照（僅限管理員模式；保留墓碑 ID 防舊裝置復活）
  const purgeDeletedSnapshot = async (
    txId?: string
  ): Promise<{ success: boolean; purgedCount?: number; error?: string }> => {
    const activeLedger = currentLedgerRef.current || currentLedger;
    if (!activeLedger?.id) return { success: false, error: '找不到目前帳本' };
    if (!effectiveIsAdminMode) {
      return { success: false, error: '永久清除僅限管理員模式操作，請先至首頁切換為管理員模式。' };
    }
    if (activeLedger.is_read_only) {
      return { success: false, error: '唯讀帳本保護中，無法清除快照。' };
    }

    let purgedCount = 0;
    if (isConfigured && !isDemoLedgerId(activeLedger.id)) {
      try {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_purge_deleted_snapshot', {
          p_ledger_id: activeLedger.id,
          p_tx_id: txId ?? null,
        });
        if (rpcErr) {
          const msg =
            rpcErr.code === 'PGRST202' || String(rpcErr.message || '').includes('does not exist')
              ? '雲端資料庫尚未套用交易回收桶遷移腳本（20261220_transaction_recycle_bin.sql），請先於 Supabase SQL Editor 執行後再試。'
              : rpcErr.message || '清除快照失敗';
          return { success: false, error: msg };
        }
        if (!rpcRes || rpcRes.success === false) {
          return { success: false, error: rpcRes?.message || rpcRes?.error || '清除快照失敗' };
        }
        purgedCount = Number(rpcRes.rows_affected || 0);
      } catch (err: any) {
        return { success: false, error: err?.message || '連線失敗，無法清除快照' };
      }
    }

    try {
      const snapKey = `${STORAGE_KEYS.DELETED_TX_SNAPSHOTS}_${activeLedger.id}`;
      const savedSnapStr = await AsyncStorage.getItem(snapKey);
      if (savedSnapStr) {
        const list: DeletedTransactionRecord[] = JSON.parse(savedSnapStr);
        if (Array.isArray(list)) {
          if (txId) {
            const nextList = list.filter((s) => s.id !== txId);
            if (!isConfigured || isDemoLedgerId(activeLedger.id)) purgedCount = list.length - nextList.length;
            await AsyncStorage.setItem(snapKey, JSON.stringify(nextList));
          } else {
            if (!isConfigured || isDemoLedgerId(activeLedger.id)) purgedCount = list.length;
            await AsyncStorage.setItem(snapKey, JSON.stringify([]));
          }
        }
      }
    } catch {}

    return { success: true, purgedCount };
  };

  // 修改編輯既有交易明細
  const updateTransaction = async (
    id: string,
    data: {
      amount?: number;
      type?: TransactionType;
      category_id?: string;
      paid_by?: string;
      merchant?: string;
      note?: string;
      reminder_date?: string | null;
      reminder_calendar?: CalendarSystem | null;
      reminder_repeat?: MemoRepeatFrequency | null;
      reminder_target?: 'family' | 'personal' | null;
      reminder_relay?: boolean | null;
      reminder_relay_offset?: number | null;
      is_pinned?: boolean | null;
      completed_by?: string;
      completed_at?: string;
      completion_note?: string;
      linked_transaction_id?: string;
      invoice_number?: string;
      invoice_random_code?: string;
      invoice_period?: string;
      invoice_status?: 'pending' | 'won' | 'missed' | 'claimed';
      invoice_prize_amount?: number;
      invoice_prize_name?: string;
      invoice_sync_status?: 'manual' | 'matched_cloud' | 'cloud_imported';
      cloud_synced_at?: string;
      cloud_reviewed_at?: string;
      invoice_dismissed_dup_ids?: string[];
      invoice_items?: { name: string; quantity: number; unit_price: number; amount: number }[];
      cloud_carrier_name?: string;
      image_url?: string | null;
      transacted_at?: string;
      payment_method?: PaymentMethod;
      account_id?: string;
      is_reconciled?: boolean;
      is_settled?: boolean;
      orderAppendInfo?: {
        memberName: string;
        itemName: string;
        specs?: string;
        price?: number;
        voters?: string[];
      };
      orderMutationInfo?: {
        action: 'update' | 'delete';
        memberName: string;
        itemName: string;
        specs?: string;
        price?: number;
      };
      isChecklistToggle?: boolean;
      silentSync?: boolean;
      skipRecordMerchant?: boolean;
      recurringAction?: 'complete_period' | 'skip_period' | 'stop_and_settle' | 'undo_latest_checkin';
    }
  ): Promise<boolean> => {
    if (currentLedger.is_read_only) {
      safeAlert('🔒 唯讀帳本保護中', `「${currentLedger.name}」已開啟唯讀封存保護，無法修改記帳。\n若需修改，請先至「切換帳本」解除唯讀鎖定。`);
      return false;
    }
    try {
      // 標記本機剛剛發起變更，避免收到 Realtime 回傳時產生自發自收之回音泡泡
      localMutatedTxIdsRef.current.set(id, Date.now());
      if (data.isChecklistToggle) {
        recentChecklistToggleTxIdsRef.current.set(id, Date.now());
      }
      if (data.silentSync) {
        recentSilentSyncTxIdsRef.current.set(id, Date.now());
      }
      const currentList = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
      const targetTx = currentList.find(t => t.id === id);
      const isTargetMemo = data.type === 'memo' || targetTx?.type === 'memo';
      let cleanMerchant = data.merchant !== undefined ? (data.merchant ? data.merchant.trim() : undefined) : undefined;

      let effectiveReminder: string | undefined;
      let effectiveCalendar: CalendarSystem | undefined;
      let effectiveRepeat: MemoRepeatFrequency | undefined;
      let effectiveReminderTarget: 'family' | 'personal' = 'family';
      let effectiveSettled: boolean | undefined;
      let effectivePinned: boolean | undefined;
      let effectiveRelay: boolean | undefined;
      let effectiveRelayOffset: number | undefined;
      let effectiveCompletedBy: string | undefined;
      let effectiveCompletedAt: string | undefined;
      let effectiveCompletionNote: string | undefined;
      let isRecurringInPlaceAction = false;
      let recurringToast: { title: string; message: string; avatar: string } | null = null;
      let isRecurringNewlyCheckedIn = false;

      if (isTargetMemo) {
        const decodedTargetMemo = decodeMemoMerchantTag(targetTx?.merchant);
        const todayYmd = getLocalDateYmd(new Date());
        effectiveSettled = data.is_settled !== undefined ? data.is_settled : targetTx?.is_settled;
        const currentMemoNote = data.note !== undefined ? data.note : targetTx?.note;
        const isExplicitlyClearingDate =
          data.reminder_date !== undefined &&
          !(data.reminder_date && data.reminder_date.trim());

        if (isExplicitlyClearingDate && data.reminder_relay !== true) {
          effectiveRelay = false;
          effectiveRelayOffset = undefined;
        } else {
          effectiveRelay = data.reminder_relay !== undefined
            ? Boolean(data.reminder_relay)
            : isMemoRelayEnabled(targetTx);
          const rawOffset = data.reminder_relay_offset === null
            ? undefined
            : data.reminder_relay_offset !== undefined
            ? (Number.isFinite(data.reminder_relay_offset) ? Math.trunc(data.reminder_relay_offset) : undefined)
            : getMemoRelayOffsetDays(targetTx);
          effectiveRelayOffset = effectiveRelay ? rawOffset : undefined;
        }

        effectiveReminder = data.reminder_date !== undefined
          ? (data.reminder_date && data.reminder_date.trim() ? data.reminder_date.trim() : undefined)
          : (targetTx?.reminder_date || decodedTargetMemo.reminderDate);

        if (effectiveRelay && currentMemoNote) {
          const anchorDate = data.transacted_at || targetTx?.transacted_at || targetTx?.created_at;
          const relayYmd = computeNextRelayReminderDate(currentMemoNote, new Date(), anchorDate, 0);
          if (relayYmd) {
            effectiveReminder = relayYmd;
          }
        }

        const rawRepeat = effectiveRelay
          ? 'once'
          : (data.reminder_repeat !== undefined
              ? (data.reminder_repeat || undefined)
              : (targetTx?.reminder_repeat || decodedTargetMemo.reminderRepeat || 'once'));
        const rawCal = effectiveRelay
          ? 'solar'
          : (data.reminder_calendar !== undefined
              ? (data.reminder_calendar || undefined)
              : (targetTx?.reminder_calendar || decodedTargetMemo.reminderCalendar || 'solar'));

        effectiveCalendar = effectiveReminder
          ? (rawRepeat === 'lunar_1_15' || rawRepeat === 'lunar_2_16' ? 'lunar' : (rawCal || 'solar'))
          : undefined;
        effectiveRepeat = effectiveReminder ? (rawRepeat || 'once') : undefined;

        effectivePinned = data.is_pinned !== undefined
          ? Boolean(data.is_pinned)
          : (targetTx?.is_pinned !== undefined ? targetTx.is_pinned : decodedTargetMemo.isPinned);

        effectiveReminderTarget = data.reminder_target !== undefined
          ? (data.reminder_target || 'family')
          : (targetTx?.reminder_target || decodedTargetMemo.reminderTarget || 'family');

        const isActiveRecurringMemo = Boolean(
          targetTx &&
          !targetTx.is_settled &&
          !effectiveRelay &&
          effectiveReminder &&
          effectiveRepeat &&
          effectiveRepeat !== 'once'
        );

        const parsedMemoForToast = parseMemoNote(currentMemoNote);

        if (data.recurringAction === 'stop_and_settle') {
          // 🛑 停止週期並結案歸檔
          effectiveRepeat = 'once';
          effectiveSettled = true;
          effectivePinned = false;
          effectiveCompletedBy = data.completed_by || effectiveCurrentUser?.id || currentUser?.id;
          effectiveCompletedAt = data.completed_at || new Date().toISOString();
          const stopExtra = sanitizeRecurringCheckInNote(data.completion_note, targetTx?.completion_note);
          const existingLog = targetTx?.completion_note || '';
          if (stopExtra && stopExtra !== existingLog) {
            effectiveCompletionNote = existingLog ? `${existingLog}\n${stopExtra}` : stopExtra;
          } else {
            effectiveCompletionNote = existingLog || undefined;
          }
          isRecurringInPlaceAction = true;
        } else if (isActiveRecurringMemo && data.recurringAction === 'undo_latest_checkin') {
          // ↩️ 撤銷最近一次打卡（僅移除最新一筆，其餘歷史完整保留）
          const { removed, remainingNote, previousRecord } = removeLatestRecurringCheckInLog(targetTx?.completion_note);
          effectiveSettled = false;
          if (removed?.periodYmd) {
            effectiveReminder = removed.periodYmd;
          }
          effectiveCompletionNote = remainingNote || undefined;
          if (previousRecord) {
            const prevMember = members.find(m => m.display_name === previousRecord.memberName);
            effectiveCompletedBy = prevMember?.id || targetTx?.completed_by;
            effectiveCompletedAt = `${previousRecord.dateYmd}T12:00:00.000Z`;
          } else {
            effectiveCompletedBy = undefined;
            effectiveCompletedAt = undefined;
          }
          isRecurringInPlaceAction = true;
          const backBadge = formatMemoReminderBadge(effectiveReminder, effectiveCalendar, effectiveRepeat);
          recurringToast = {
            title: '↩️ 已撤銷最近一次打卡',
            message: `【${parsedMemoForToast.title}】已退回提醒：${backBadge?.fullText || effectiveReminder}`,
            avatar: parsedMemoForToast.icon || '↩️',
          };
        } else if (isActiveRecurringMemo && data.recurringAction === 'skip_period' && effectiveReminder && effectiveRepeat) {
          // ⏭️ 略過本期（不留打卡紀錄，保留原有履歷）
          const schedule = resolveRecurringMemoSchedule(
            effectiveReminder,
            effectiveRepeat,
            effectiveCalendar || 'solar',
            todayYmd
          );
          effectiveSettled = false;
          if (schedule?.nextYmd) {
            effectiveReminder = schedule.nextYmd;
          }
          effectiveCompletedBy = targetTx?.completed_by;
          effectiveCompletedAt = targetTx?.completed_at;
          effectiveCompletionNote = targetTx?.completion_note;
          isRecurringInPlaceAction = true;
          const nextBadge = formatMemoReminderBadge(effectiveReminder, effectiveCalendar, effectiveRepeat);
          recurringToast = {
            title: '⏭️ 已略過本期提醒',
            message: `【${parsedMemoForToast.title}】下次提醒：${nextBadge?.fullText || effectiveReminder}`,
            avatar: parsedMemoForToast.icon || '⏭️',
          };
        } else if (
          isActiveRecurringMemo &&
          (data.recurringAction === 'complete_period' || data.is_settled === true) &&
          effectiveReminder &&
          effectiveRepeat
        ) {
          // 🔄 方案 A：單筆週期記事原地推進下期（不生新卡、不清空打卡履歷、不改原建立日）
          const schedule = resolveRecurringMemoSchedule(
            effectiveReminder,
            effectiveRepeat,
            effectiveCalendar || 'solar',
            todayYmd
          );
          effectiveSettled = false;
          effectiveCompletedBy = data.completed_by || effectiveCurrentUser?.id || currentUser?.id;
          effectiveCompletedAt = data.completed_at || new Date().toISOString();
          const actorName = getMemberById(effectiveCompletedBy)?.display_name || effectiveCurrentUser?.display_name || '成員';
          const linkedNoteHint = data.linked_transaction_id ? (() => {
            const linkedTx = currentList.find(t => t.id === data.linked_transaction_id);
            if (!linkedTx || linkedTx.type === 'memo') return '';
            const amt = Number(linkedTx.amount || 0).toLocaleString('zh-TW');
            return `${linkedTx.type === 'income' ? '連動收入' : linkedTx.type === 'transfer' ? '連動轉帳' : '連動支出'} $${amt}`;
          })() : '';
          const userExtraNote = sanitizeRecurringCheckInNote(data.completion_note, targetTx?.completion_note);
          const combinedNote = [userExtraNote, linkedNoteHint].filter(Boolean).join(' · ');
          effectiveCompletionNote = appendRecurringCheckInLog(targetTx?.completion_note, {
            dateYmd: todayYmd,
            memberName: actorName,
            periodYmd: schedule?.effectiveYmd || effectiveReminder,
            note: combinedNote || undefined,
          });
          if (schedule?.nextYmd) {
            effectiveReminder = schedule.nextYmd;
          }
          isRecurringInPlaceAction = true;
          isRecurringNewlyCheckedIn = true;
          if (isDemoLedgerId(currentLedger?.id)) {
            AsyncStorage.getItem('@sweethome_completed_quests')
              .then((raw) => {
                const parsed = raw ? JSON.parse(raw) : [];
                if (Array.isArray(parsed) && !parsed.includes('quest_recurring_memo')) {
                  AsyncStorage.setItem(
                    '@sweethome_completed_quests',
                    JSON.stringify([...parsed, 'quest_recurring_memo'])
                  ).catch(() => {});
                }
              })
              .catch(() => {});
          }
          const nextBadge = formatMemoReminderBadge(effectiveReminder, effectiveCalendar, effectiveRepeat);
          recurringToast = {
            title: '🔄 已打卡並推進下一期提醒！',
            message: `【${parsedMemoForToast.title}】下次提醒：${nextBadge?.fullText || effectiveReminder}`,
            avatar: parsedMemoForToast.icon || '🔄',
          };
        } else if (
          targetTx?.is_settled &&
          data.is_settled === false &&
          !effectiveRelay &&
          effectiveReminder &&
          effectiveRepeat &&
          effectiveRepeat !== 'once'
        ) {
          // ♻️ 重啟已辦妥的舊週期卡：自動對齊至最新一期（做法 3）
          const schedule = resolveRecurringMemoSchedule(
            effectiveReminder,
            effectiveRepeat,
            effectiveCalendar || 'solar',
            todayYmd
          );
          if (schedule) {
            effectiveReminder = schedule.effectiveYmd < todayYmd ? schedule.nextYmd : schedule.effectiveYmd;
          }
          effectiveCompletedBy = undefined;
          effectiveCompletedAt = undefined;
          effectiveCompletionNote = undefined;
          isRecurringInPlaceAction = true;
        } else if (isActiveRecurringMemo) {
          // 一般編輯進行中週期記事：完整保留既有打卡履歷不被清空
          effectiveSettled = false;
          effectiveCompletedBy = targetTx?.completed_by;
          effectiveCompletedAt = targetTx?.completed_at;
          effectiveCompletionNote = data.completion_note !== undefined
            ? (data.completion_note || undefined)
            : targetTx?.completion_note;
          isRecurringInPlaceAction = true;
        } else {
          // 一般單次記事：維持原有邏輯
          effectiveCompletedBy = effectiveSettled
            ? (data.completed_by !== undefined ? data.completed_by : targetTx?.completed_by)
            : undefined;
          effectiveCompletedAt = effectiveSettled
            ? (data.completed_at !== undefined ? data.completed_at : (targetTx?.completed_at || new Date().toISOString()))
            : undefined;
          effectiveCompletionNote = effectiveSettled
            ? (data.completion_note !== undefined ? (data.completion_note || undefined) : targetTx?.completion_note)
            : undefined;
        }

        cleanMerchant = encodeMemoMerchantTag({
          reminderDate: effectiveReminder,
          reminderCalendar: effectiveCalendar,
          reminderRepeat: effectiveRepeat,
          reminderTarget: effectiveReminderTarget,
          completedBy: effectiveCompletedBy,
          completedAt: effectiveCompletedAt,
          isPinned: effectivePinned,
          isRelay: effectiveRelay,
          relayOffsetDays: effectiveRelayOffset,
        });
        if (currentMemoNote) {
          const memoTag = extractMemoTag(currentMemoNote);
          if (memoTag) recordMemoTag(memoTag);
        }
      } else if (
        cleanMerchant &&
        shouldRecordMerchantToHistory(cleanMerchant, {
          syncStatus: data.invoice_sync_status,
          note: data.note,
          skipRecordMerchant: data.skipRecordMerchant,
        })
      ) {
        recordMerchant(cleanMerchant);
      }

      // 發票資訊處理與自動對獎（若明確傳入空字串 invoice_number 則徹底清除發票與雲端同步狀態）
      const rawNote = data.note !== undefined ? data.note : (targetTx?.note || '');
      const cleanUserNote = isTargetMemo ? stripMemoInternalTag(stripInvoiceTag(rawNote)) : stripInvoiceTag(rawNote);
      const invoiceState = resolveUpdatedTransactionInvoiceState({
        data: {
          note: data.note,
          transacted_at: data.transacted_at,
          invoice_number: data.invoice_number,
          invoice_period: data.invoice_period,
          invoice_random_code: data.invoice_random_code,
          invoice_status: data.invoice_status,
          invoice_prize_amount: data.invoice_prize_amount,
          invoice_prize_name: data.invoice_prize_name,
          invoice_sync_status: data.invoice_sync_status,
          cloud_synced_at: data.cloud_synced_at,
          cloud_reviewed_at: data.cloud_reviewed_at,
          invoice_dismissed_dup_ids: data.invoice_dismissed_dup_ids,
          cloud_carrier_name: data.cloud_carrier_name,
          invoice_items: data.invoice_items,
        },
        existing: targetTx,
        cleanUserNote,
      });
      const effectiveNote = invoiceState.effectiveNote;

      // 儲值卡餘額連動校正
      const oldAmount = targetTx?.amount || 0;
      const oldMethod = targetTx?.payment_method;
      const oldAccId = targetTx?.account_id;
      const oldType = targetTx?.type;

      const newAmount = data.amount !== undefined ? data.amount : oldAmount;
      const newMethod = data.payment_method !== undefined ? data.payment_method : oldMethod;
      const newAccId = data.account_id !== undefined ? data.account_id : oldAccId;
      const newType = data.type !== undefined ? data.type : oldType;

      let nextAccounts: PaymentAccount[] = [];
      const accDeltaMap = new Map<string, number>();

      if ((oldType === 'expense' || oldType === 'income') && oldMethod === 'stored_value' && oldAccId) {
        // 退回舊交易對餘額之影響 (舊為支出則退回+，舊為收入則退回-)
        const oldRefundDelta = oldType === 'expense' ? oldAmount : -oldAmount;
        accDeltaMap.set(oldAccId, Number(((accDeltaMap.get(oldAccId) || 0) + oldRefundDelta).toFixed(2)));
      }
      if ((newType === 'expense' || newType === 'income') && newMethod === 'stored_value' && newAccId) {
        // 應用新交易之餘額影響
        const newApplyDelta = newType === 'expense' ? -newAmount : newAmount;
        accDeltaMap.set(newAccId, Number(((accDeltaMap.get(newAccId) || 0) + newApplyDelta).toFixed(2)));
      }

      const affectedAccEntries = Array.from(accDeltaMap.entries()).filter(([, delta]) => delta !== 0);
      if (affectedAccEntries.length > 0) {
        const effectiveDeltaMap = new Map<string, number>(affectedAccEntries);
        setPaymentAccounts((prev) => {
          const updated = prev.map(acc => {
            const delta = effectiveDeltaMap.get(acc.id);
            return delta ? { ...acc, balance: Number((acc.balance + delta).toFixed(2)) } : acc;
          });
          savePaymentAccountsToStorage(updated).catch(() => {});
          nextAccounts = updated;
          return updated;
        });

        if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
          affectedAccEntries.forEach(([accId]) => {
            if (!accId.startsWith('50000000')) {
              const found = nextAccounts.find(a => a.id === accId) || paymentAccounts.find(a => a.id === accId);
              if (found) {
                syncAccountBalanceToCloud(accId, found.balance);
              }
            }
          });
        }
      }

      const baseTxs = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
      const updatedTxs = baseTxs.map(t => {
        if (t.id === id) {
          const effectivePaidBy = data.paid_by !== undefined ? data.paid_by : t.paid_by;
          const canonicalPayer = getMemberById(effectivePaidBy);
          const effectiveAccId = data.account_id !== undefined ? data.account_id : t.account_id;
          const resolvedAccount = effectiveAccId ? getAccountById(effectiveAccId) : undefined;
          const rowSettled = isTargetMemo && effectiveSettled !== undefined
            ? effectiveSettled
            : (data.is_settled !== undefined ? data.is_settled : t.is_settled);
          const rowCompletedBy = isTargetMemo
            ? effectiveCompletedBy
            : (rowSettled ? (data.completed_by !== undefined ? data.completed_by : t.completed_by) : undefined);
          return {
            ...t,
            ...data,
            note: (data.note !== undefined || invoiceState.hasFormattedInvoiceNumber || invoiceState.isClearingInvoice || data.cloud_reviewed_at !== undefined || data.invoice_dismissed_dup_ids !== undefined) ? effectiveNote : t.note,
            invoice_number: invoiceState.invoice_number,
            invoice_period: invoiceState.invoice_period,
            invoice_random_code: invoiceState.invoice_random_code,
            invoice_status: invoiceState.invoice_status,
            invoice_prize_amount: invoiceState.invoice_prize_amount,
            invoice_prize_name: invoiceState.invoice_prize_name,
            invoice_sync_status: invoiceState.invoice_sync_status,
            cloud_synced_at: invoiceState.cloud_synced_at,
            cloud_reviewed_at: invoiceState.cloud_reviewed_at,
            invoice_dismissed_dup_ids: invoiceState.invoice_dismissed_dup_ids,
            cloud_carrier_name: invoiceState.cloud_carrier_name,
            invoice_items: invoiceState.invoice_items,
            amount: isTargetMemo ? 0 : (data.amount !== undefined ? data.amount : t.amount),
            reminder_date: isTargetMemo ? effectiveReminder : (data.reminder_date !== undefined ? (data.reminder_date || undefined) : t.reminder_date),
            reminder_calendar: isTargetMemo ? effectiveCalendar : (data.reminder_calendar !== undefined ? (data.reminder_calendar || undefined) : t.reminder_calendar),
            reminder_repeat: isTargetMemo ? effectiveRepeat : (data.reminder_repeat !== undefined ? (data.reminder_repeat || undefined) : t.reminder_repeat),
            reminder_target: isTargetMemo
              ? effectiveReminderTarget
              : (data.reminder_target !== undefined ? (data.reminder_target || undefined) : t.reminder_target),
            reminder_relay: isTargetMemo ? effectiveRelay : t.reminder_relay,
            reminder_relay_offset: isTargetMemo ? effectiveRelayOffset : t.reminder_relay_offset,
            is_pinned: isTargetMemo ? effectivePinned : t.is_pinned,
            is_settled: rowSettled,
            completed_by: rowCompletedBy,
            completed_at: isTargetMemo ? effectiveCompletedAt : (data.completed_at !== undefined ? data.completed_at : t.completed_at),
            completion_note: isTargetMemo ? effectiveCompletionNote : (data.completion_note !== undefined ? (data.completion_note || undefined) : t.completion_note),
            linked_transaction_id: isRecurringInPlaceAction && isRecurringNewlyCheckedIn
              ? (t.linked_transaction_id || data.linked_transaction_id || undefined)
              : (data.linked_transaction_id !== undefined ? (data.linked_transaction_id || undefined) : t.linked_transaction_id),
            merchant: (data.merchant !== undefined || isTargetMemo) ? cleanMerchant : t.merchant,
            image_url: resolveUpdatedTransactionImageUrl(data.image_url, t.image_url).localImageUrl,
            category: data.category_id ? getCategoryById(data.category_id, t.category) : t.category,
            payer_profile: canonicalPayer || t.payer_profile,
            payment_account: resolvedAccount || t.payment_account,
          };
        }
        return t;
      });

      const finalTxs = [...updatedTxs];
      finalTxs.sort((a, b) => new Date(b.transacted_at).getTime() - new Date(a.transacted_at).getTime());
      transactionsRef.current = finalTxs;
      setTransactions(finalTxs);
      await saveTransactionsToStorage(finalTxs);

      if (isTargetMemo) {
        scheduleMemoReminderNotifications(finalTxs, members, currentUser?.id).catch(() => {});
      }

      if (recurringToast) {
        triggerLiveToast({
          id: `recurring-memo-${id}-${Date.now()}`,
          type: 'info',
          actorName: effectiveCurrentUser?.display_name || '系統提醒',
          avatar: recurringToast.avatar,
          title: recurringToast.title,
          message: recurringToast.message,
          createdAt: Date.now(),
        });
      }

      const isDemoPublicTx = isDemoLedgerId(currentLedger.id) && (
        isDemoPublicVisitorMemo(targetTx as any) ||
        isDemoPublicVisitorMemo({ note: data.note, merchant: data.merchant })
      );

      // 優先於雲端寫入前即刻發送 Broadcast，確保其他裝置先收到 isChecklistToggle 與更新者身分標記
      if (channelRef.current && (!isDemoLedgerId(currentLedger.id) || isDemoPublicTx)) {
        try {
          const updaterId = effectiveCurrentUser?.id || currentUser?.id;
          const updater = getMemberById(updaterId);
          const updaterName = updater?.display_name || '家人';
          const updaterAvatar = updater?.avatar_url || '✏️';
          if (updaterId) {
            recentUpdatersRef.current.set(id, { updaterId, updaterName, updaterAvatar, timestamp: Date.now() });
            channelRef.current.send({
              type: 'broadcast',
              event: 'TX_UPDATED',
              payload: {
                id,
                updaterId,
                updaterName,
                updaterAvatar,
                ledgerId: currentLedger.id,
                isDemoPublic: isDemoPublicTx,
                orderMutationInfo: data.orderMutationInfo,
                orderAppendInfo: data.orderAppendInfo,
                isChecklistToggle: Boolean(data.isChecklistToggle || data.silentSync),
                silentSync: data.silentSync,
                note: effectiveNote || data.note,
                txType: isTargetMemo ? 'memo' : (data.type || targetTx?.type),
                memoTitle: isTargetMemo ? parseMemoNote(data.note || targetTx?.note).title : undefined,
              },
            });
          }
        } catch (err) {}
      }

      if (isConfigured && (!isDemoLedgerId(currentLedger.id) || isDemoPublicTx)) {
        const updatePayload: any = {};
        if (data.amount !== undefined) updatePayload.amount = isTargetMemo ? 0 : data.amount;
        if (data.type !== undefined) updatePayload.type = data.type;
        if (data.category_id !== undefined) updatePayload.category_id = data.category_id;
        if (data.paid_by !== undefined) updatePayload.paid_by = data.paid_by;
        if (data.transacted_at !== undefined) updatePayload.transacted_at = data.transacted_at;
        if (data.payment_method !== undefined) updatePayload.payment_method = data.payment_method;
        if (data.account_id !== undefined) updatePayload.account_id = data.account_id;
        if (data.is_reconciled !== undefined) updatePayload.is_reconciled = data.is_reconciled;
        if (isTargetMemo && isRecurringInPlaceAction) {
          // 🔄 方案 A 單筆週期記事原地更新：不清空 completed_* / completion_note，完整同步最新狀態
          updatePayload.is_settled = Boolean(effectiveSettled);
          updatePayload.completed_by = effectiveCompletedBy || null;
          updatePayload.completed_at = effectiveCompletedAt || null;
          updatePayload.completion_note = effectiveCompletionNote || null;
          updatePayload.reminder_date = effectiveReminder || null;
          if (isRecurringNewlyCheckedIn && data.linked_transaction_id && !targetTx?.linked_transaction_id) {
            updatePayload.linked_transaction_id = data.linked_transaction_id;
          }
        } else {
          if (data.is_settled !== undefined) {
            updatePayload.is_settled = data.is_settled;
            if (!data.is_settled) {
              updatePayload.completed_by = null;
              updatePayload.completed_at = null;
              updatePayload.completion_note = null;
              updatePayload.linked_transaction_id = null;
            }
          }
          if (data.completed_by !== undefined) {
            updatePayload.completed_by = data.completed_by || null;
          }
          if (data.completed_at !== undefined || (isTargetMemo && effectiveSettled)) {
            updatePayload.completed_at = (isTargetMemo && effectiveSettled ? effectiveCompletedAt : data.completed_at) || null;
          }
          if (data.completion_note !== undefined) {
            updatePayload.completion_note = data.completion_note ? data.completion_note.trim() : null;
          }
          if (data.linked_transaction_id !== undefined) {
            updatePayload.linked_transaction_id = data.linked_transaction_id || null;
          }
          if (data.reminder_date !== undefined) {
            updatePayload.reminder_date = isTargetMemo
              ? (effectiveReminder || null)
              : (data.reminder_date && data.reminder_date.trim() ? data.reminder_date.trim() : null);
          } else if (isTargetMemo && effectiveRelay && effectiveReminder !== targetTx?.reminder_date) {
            updatePayload.reminder_date = effectiveReminder || null;
          }
        }
        if (data.reminder_target !== undefined) {
          updatePayload.reminder_target = data.reminder_target || 'family';
        }
        updatePayload.updated_at = new Date().toISOString();

        if (data.merchant !== undefined || isTargetMemo) updatePayload.merchant = cleanMerchant || null;
        if (data.note !== undefined || invoiceState.hasFormattedInvoiceNumber || invoiceState.isClearingInvoice || data.cloud_reviewed_at !== undefined || data.invoice_dismissed_dup_ids !== undefined) updatePayload.note = effectiveNote;
        const imageUrlUpdate = resolveUpdatedTransactionImageUrl(data.image_url, targetTx?.image_url);
        if (imageUrlUpdate.hasUpdate) {
          updatePayload.image_url = imageUrlUpdate.cloudImageUrl;
        }

        // 1. 優先嘗試資料庫安全預存程序 RPC (完全無需 service_role 超管金鑰，安全穿透 RLS)
        let rowsAffected = 0;
        let error: any = null;

        const clean = cleanTransactionForSync(updatePayload);
        delete clean.id;
        delete clean.ledger_id;
        delete clean.creator_id;

        try {
          const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_update_transaction', {
            p_tx_id: id,
            p_payload: clean,
          });

          if (!rpcErr && rpcRes && rpcRes.success !== false) {
            error = null;
            rowsAffected = (rpcRes.rows_affected !== undefined && rpcRes.rows_affected > 0) ? rpcRes.rows_affected : 1;
          } else if (rpcErr || rpcRes?.error) {
            error = rpcErr || new Error(rpcRes?.error);
          }
        } catch (rpcEx) {
          error = rpcEx;
        }

        // 2. 若 RPC 尚未就緒或失敗，嘗試標準用戶客戶端更新（嚴格使用清洗後的 clean 欄位）
        if (rowsAffected === 0) {
          const { data: updatedRows, error: stdErr } = await supabase
            .from('transactions')
            .update(clean)
            .eq('id', id)
            .select('id');

          if (!stdErr && updatedRows && updatedRows.length > 0) {
            error = null;
            rowsAffected = updatedRows.length;
          } else {
            error = stdErr;
          }
        }

        // 3. 備用 fetch REST API 穿透
        if (error || rowsAffected === 0) {
          try {
            const token = getStorageServiceToken();
            if (token) {
              const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions?id=eq.${id}`, {
                method: 'PATCH',
                headers: {
                  apikey: token,
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                  Prefer: 'return=representation',
                },
                body: JSON.stringify(clean),
              });
              if (res.ok) {
                const patchData = await res.json().catch(() => null);
                if (patchData && patchData.length > 0) {
                  error = null;
                  rowsAffected = patchData.length;
                }
              }
            }
          } catch (penetrationErr) {
            console.warn('REST 備援更新異常:', penetrationErr);
          }
        }

        // 3. 若所有線上通道仍未成功更新 (如完全離線)，且非示範體驗帳本時，排入離線隊列稍後補傳
        if (!isDemoLedgerId(currentLedger.id) && (error || rowsAffected === 0)) {
          console.warn('雲端更新交易失敗或受影響筆數為 0，已排入離線隊列稍後補傳:', error || '0 rows updated');
          const cleanQueuePayload = cleanTransactionForSync(updatePayload);
          delete cleanQueuePayload.id;
          delete cleanQueuePayload.ledger_id;
          delete cleanQueuePayload.creator_id;
          enqueueOfflineMutation({
            type: 'update_transaction',
            ledgerId: currentLedger.id,
            payload: { id, data: cleanQueuePayload },
          }).catch(() => {});
          return true;
        }
      }

      if (!isCloudSynced && !isDemoLedgerId(currentLedger.id)) {
        const normalizedOfflineData =
          data.image_url !== undefined
            ? {
                ...data,
                image_url: resolveUpdatedTransactionImageUrl(data.image_url, targetTx?.image_url).cloudImageUrl,
              }
            : data;
        enqueueOfflineMutation({
          type: 'update_transaction',
          ledgerId: currentLedger.id,
          payload: { id, data: cleanTransactionForSync(normalizedOfflineData) },
        }).catch(() => {});
      }

      // 若為生活待辦記事，向紀錄者發送跨裝置溫馨即時推播，並向全家裝置發送背景靜默推播刷新桌面小工具
      if (isTargetMemo && isConfigured && !isDemoLedgerId(currentLedger.id)) {
        const completerId = data.completed_by || currentUser?.id;
        const completer = getMemberById(completerId);
        const updaterName = completer?.display_name || currentUser?.display_name || '家庭成員';
        const parsedMemo = parseMemoNote(data.note !== undefined ? data.note : (targetTx?.note || ''));
        const memoTitle = parsedMemo.title || '生活待辦';
        const completionNote = (data as any)?.completion_note || targetTx?.completion_note;
        const isNewlyCompleted = (!targetTx?.is_settled && effectiveSettled === true) || isRecurringNewlyCheckedIn;
        const creatorId = targetTx?.creator_id || targetTx?.paid_by;

        if (isNewlyCompleted) {
          // 🎯 待辦辦妥：僅精準通知該記事之紀錄者 (防自己吵自己：自己辦妥自己建立的不發推播)
          if (creatorId && completerId && creatorId !== completerId) {
            const pushTitle = `💌 甜心生活回報 · 待辦辦妥囉！`;
            const pushBody = completionNote
              ? `${updaterName} 已為您辦妥「${memoTitle}」！\n💬 貼心回報：${completionNote} 🥰`
              : `${updaterName} 已為您辦妥「${memoTitle}」囉！✨`;

            sendFamilyPushNotification({
              ledgerId: currentLedger.id,
              senderName: updaterName,
              title: pushTitle,
              body: pushBody,
              type: 'memo_completed',
              data: { id, isSettled: true, creatorId, completerId },
              targetMemberId: creatorId,
            }).catch(() => {});
          }

          // 對全家其他裝置發送靜默推播（更新桌面小工具待辦計數與清單，不響鈴打擾）
          sendFamilyPushNotification({
            ledgerId: currentLedger.id,
            senderName: updaterName,
            title: '',
            body: '',
            type: 'widget_sync',
            data: { id, isSettled: true },
            isSilent: true,
          }).catch(() => {});
        } else {
          // 若為家人追加開團/採買品項，精準向開團發起人發送即時報單推播 (不干擾其他家人)
          if (data.orderAppendInfo && creatorId && creatorId !== currentUser.id) {
            const noteText = data.note || targetTx?.note || '';
            const categoryName = targetTx?.category?.name;
            const mode = detectCollaborativeOrderMode(categoryName, noteText);
            const storeName = extractStoreNameFromMemo(categoryName, noteText);
            const push = createGroupOrderAppendPushNotification({
              mode,
              storeName,
              senderName: data.orderAppendInfo.memberName || data.orderAppendInfo.voters?.[0] || updaterName,
              item: data.orderAppendInfo,
            });

            sendFamilyPushNotification({
              ledgerId: currentLedger.id,
              senderName: updaterName,
              title: push.title,
              body: push.body,
              type: 'memo_updated',
              data: { id, action: 'order_append', mode, storeName },
              targetMemberId: creatorId,
            }).catch(() => {});
          }

          // 若為家人修改/更正/取消點單品項，精準向開團發起人發送即時異動推播
          if (data.orderMutationInfo && creatorId && creatorId !== currentUser.id) {
            const noteText = data.note || targetTx?.note || '';
            const categoryName = targetTx?.category?.name;
            const mode = detectCollaborativeOrderMode(categoryName, noteText);
            const storeName = extractStoreNameFromMemo(categoryName, noteText);
            const push = createGroupOrderUpdatePushNotification({
              mode,
              storeName,
              senderName: data.orderMutationInfo.memberName || updaterName,
              action: data.orderMutationInfo.action,
              item: data.orderMutationInfo,
            });

            sendFamilyPushNotification({
              ledgerId: currentLedger.id,
              senderName: updaterName,
              title: push.title,
              body: push.body,
              type: 'memo_updated',
              data: { id, action: `order_${data.orderMutationInfo.action}`, mode, storeName },
              targetMemberId: creatorId,
            }).catch(() => {});
          }

          // 一般待辦更新：維持靜默桌面小工具同步
          sendFamilyPushNotification({
            ledgerId: currentLedger.id,
            senderName: updaterName,
            title: '',
            body: '',
            type: 'widget_sync',
            data: { id, isSettled: !!effectiveSettled },
            isSilent: true,
          }).catch(() => {});
        }
      }

      return true;
    } catch (err) {
      console.warn('更新交易例外錯誤，排入離線隊列稍後重試:', err);
      const normalizedCatchData =
        data.image_url !== undefined
          ? {
              ...data,
              image_url: resolveUpdatedTransactionImageUrl(data.image_url).cloudImageUrl,
            }
          : data;
      enqueueOfflineMutation({
        type: 'update_transaction',
        ledgerId: currentLedger.id,
        payload: { id, data: cleanTransactionForSync(normalizedCatchData) },
      }).catch(() => {});
      return true;
    }
  };

  // 統一發票中獎一鍵兌領入帳：更新該發票為 claimed，並自動新增一筆收入明細
  const claimInvoicePrize = async (transactionId: string): Promise<boolean> => {
    try {
      const targetTx = transactions.find(t => t.id === transactionId);
      if (!targetTx) {
        safeAlert('找不到發票', '查無此筆交易明細，無法兌領。');
        return false;
      }

      if (!targetTx.invoice_number) {
        safeAlert('無發票資訊', '此筆明細並無發票號碼。');
        return false;
      }

      if (targetTx.invoice_status === 'claimed') {
        safeAlert('已兌領過', '此張發票先前已經兌領入帳囉！');
        return false;
      }

      const prizeAmount = targetTx.invoice_prize_amount || 0;
      if (prizeAmount <= 0) {
        safeAlert('未中獎', '此張發票未中獎或獎金為 0 元，無法兌領。');
        return false;
      }

      // 1. 將該發票明細標記為已兌領 (claimed)，同時保留既有的雲端同步與略過標記
      const cleanUserNote = stripInvoiceTag(targetTx.note);
      const decodedTarget = decodeInvoiceTag(targetTx.note);
      const updatedTag = encodeInvoiceTag({
        invoiceNumber: targetTx.invoice_number,
        periodKey: targetTx.invoice_period,
        randomCode: targetTx.invoice_random_code,
        status: 'claimed',
        prizeAmount: prizeAmount,
        prizeName: targetTx.invoice_prize_name,
        syncStatus: targetTx.invoice_sync_status || decodedTarget?.syncStatus,
        syncedAt: targetTx.cloud_synced_at || decodedTarget?.syncedAt,
        carrierName: targetTx.cloud_carrier_name || decodedTarget?.carrierName,
        reviewedAt: targetTx.cloud_reviewed_at || decodedTarget?.reviewedAt,
        dismissedDupIds: targetTx.invoice_dismissed_dup_ids || decodedTarget?.dismissedDupIds,
      });
      const updatedNote = cleanUserNote ? `${cleanUserNote} ${updatedTag}` : updatedTag;

      await updateTransaction(transactionId, {
        note: updatedNote,
        invoice_status: 'claimed',
      });

      // 2. 自動尋找收入分類 (優先尋找「獎金回饋」、「零用錢」、「投資理財」或「薪資收入」，或任何 income 分類)
      const incomeCategory =
        categories.find(c => c.type === 'income' && (c.name === '獎金回饋' || c.name.includes('獎') || c.name.includes('回饋'))) ||
        categories.find(c => c.type === 'income' && (c.name.includes('零用') || c.name.includes('理財') || c.name.includes('薪資'))) ||
        categories.find(c => c.type === 'income') ||
        DEFAULT_CATEGORIES.find(c => c.name === '獎金回饋') ||
        DEFAULT_CATEGORIES[9]; // 零用錢

      // 3. 自動新增一筆收入 (歸屬於發票持有/記帳者)
      const prizeName = targetTx.invoice_prize_name || '中獎';
      const payerId = targetTx.paid_by || targetTx.creator_id || effectiveCurrentUser?.id || DEMO_USER_DAD;

      await addTransaction({
        amount: prizeAmount,
        type: 'income',
        category_id: incomeCategory.id,
        paid_by: payerId,
        merchant: '統一發票中獎',
        note: `🎉 發票兌領入帳：${targetTx.invoice_number} (${prizeName})`,
        linked_transaction_id: targetTx.id,
      });

      triggerLiveToast({
        id: `invoice-claimed-${Date.now()}`,
        type: 'complete',
        actorName: effectiveCurrentUser?.display_name || '發票中心',
        avatar: '🎉',
        title: '🎉 發票獎金兌領成功！',
        message: `已將發票 ${targetTx.invoice_number} 獎金 NT$ ${prizeAmount.toLocaleString()} 入帳至家庭記帳本`,
        createdAt: Date.now(),
      });

      return true;
    } catch (err) {
      console.warn('發票獎金兌領失敗:', err);
      safeAlert('兌領失敗', '處理發票兌領入帳時發生錯誤，請稍後再試。');
      return false;
    }
  };

  // 一鍵切換生活記事完成/待辦狀態（自動記錄是哪位家庭成員打勾完成的）
  const toggleMemoSettled = async (id: string, completedByUserId?: string): Promise<boolean> => {
    const target = transactions.find(t => t.id === id);
    if (!target) return false;
    const nextSettled = !target.is_settled;
    const effectiveCompleter = nextSettled
      ? (completedByUserId || effectiveCurrentUser?.id || currentUser?.id)
      : undefined;
    const effectiveCompletedAt = nextSettled ? new Date().toISOString() : undefined;

    // 即時廣播給所有已連線裝置（跨裝置毫秒級通知；示範體驗沙盒嚴格禁止跨裝置串音）
    if (channelRef.current && !isDemoLedgerId(currentLedger.id)) {
      try {
        const actor = getMemberById(effectiveCompleter || effectiveCurrentUser?.id || currentUser?.id);
        channelRef.current.send({
          type: 'broadcast',
          event: 'TX_MEMO_TOGGLED',
          payload: {
            id,
            is_settled: nextSettled,
            completed_by: effectiveCompleter,
            completed_at: effectiveCompletedAt,
            actorId: effectiveCompleter || effectiveCurrentUser?.id || currentUser?.id,
            actorName: actor?.display_name || '家人',
            actorAvatar: actor?.avatar_url || (nextSettled ? '✓' : '⚪'),
            ledgerId: currentLedger.id,
          },
        });
      } catch (err) {
        console.warn('Realtime 廣播待辦切換事件失敗:', err);
      }
    }

    const updateSuccess = await updateTransaction(id, {
      is_settled: nextSettled,
      completed_by: effectiveCompleter,
      completed_at: effectiveCompletedAt,
    });

    if (updateSuccess) {
      const latestTxs = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
      scheduleMemoReminderNotifications(latestTxs, members, currentUser?.id).catch(() => {});
    }

    return updateSuccess;
  };

  // 一鍵整併同主題舊的已辦妥重複週期卡：收錄打卡履歷後將舊卡安全移至交易回收桶（30 天內可還原）
  const mergeLegacyRecurringMemos = async (activeMemoId: string): Promise<{ mergedCount: number }> => {
    const currentList = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const activeMemo = currentList.find(t => t.id === activeMemoId);
    if (!activeMemo || activeMemo.type !== 'memo' || activeMemo.is_settled) {
      return { mergedCount: 0 };
    }
    const candidates = findMergeableLegacyRecurringMemos(activeMemo, currentList);
    if (candidates.length === 0) {
      return { mergedCount: 0 };
    }

    // 由舊到新依序追加進打卡履歷，確保最終最新一筆在最上方
    const existingKeys = new Set(
      parseRecurringCheckInLog(activeMemo.completion_note).map(
        r => `${r.dateYmd}|${r.memberName}|${r.note || ''}`
      )
    );
    let mergedNote = activeMemo.completion_note || '';
    const ascCandidates = [...candidates].sort((a, b) => {
      const ta = new Date(a.completed_at || a.transacted_at || 0).getTime();
      const tb = new Date(b.completed_at || b.transacted_at || 0).getTime();
      return ta - tb;
    });

    for (const legacy of ascCandidates) {
      const doneIso = legacy.completed_at || legacy.transacted_at || legacy.created_at;
      const doneDate = doneIso ? getLocalDateYmd(new Date(doneIso)) : getLocalDateYmd();
      const actor = legacy.completed_by ? getMemberById(legacy.completed_by) : getMemberById(legacy.paid_by);
      const memberName = actor?.display_name || '成員';
      const legacyNote = (legacy.completion_note || '').replace(/\r?\n/g, ' ').trim();
      const key = `${doneDate}|${memberName}|${legacyNote}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);

      const decodedLegacy = decodeMemoMerchantTag(legacy.merchant);
      mergedNote = appendRecurringCheckInLog(mergedNote, {
        dateYmd: doneDate,
        memberName,
        periodYmd: legacy.reminder_date || decodedLegacy.reminderDate,
        note: legacyNote || undefined,
      });
    }

    const latestLegacy = candidates[0];
    const shouldBackfillLatest = !activeMemo.completed_at && Boolean(latestLegacy?.completed_at || latestLegacy?.transacted_at);

    await updateTransaction(activeMemoId, {
      completion_note: mergedNote || undefined,
      ...(shouldBackfillLatest
        ? {
            completed_by: latestLegacy.completed_by || latestLegacy.paid_by,
            completed_at: latestLegacy.completed_at || latestLegacy.transacted_at,
          }
        : {}),
    });

    for (const legacy of candidates) {
      await deleteTransaction(legacy.id, { source: 'manual' });
    }

    triggerLiveToast({
      id: `merge-legacy-${activeMemoId}-${Date.now()}`,
      type: 'info',
      actorName: effectiveCurrentUser?.display_name || '系統整理',
      avatar: '🧹',
      title: `🧹 已整併 ${candidates.length} 筆舊重複紀錄`,
      message: '已收錄進近期打卡紀錄，舊卡已移至交易回收桶（30 天內可還原）。',
      createdAt: Date.now(),
    });

    return { mergedCount: candidates.length };
  };

  // 切換生活記事內特定子檢核清單項目的勾選狀態 [ ] <-> [x]，並智慧接力推進下一期提醒日期
  const toggleMemoChecklistItem = React.useCallback(async (transactionId: string, itemIndex: number): Promise<boolean> => {
    const targetTx = transactions.find(t => t.id === transactionId);
    // 已辦妥歸檔的記事處於唯讀封存狀態，禁止直接異動子清單勾選與接力提醒
    if (!targetTx || !targetTx.note || targetTx.is_settled) return false;
    const nextNote = toggleChecklistItem(targetTx.note, itemIndex);
    if (nextNote === targetTx.note) return false;

    // 💡 接力式推進提醒日計算（方案 A 到期日歸到期日、提前預告歸推播）：
    // 僅當該記事顯式開啟「隨子項目自動接力」模式時，才在打勾子項目後推進至下一站真實到期日；
    // 一般固定提醒與無提醒記事皆嚴格維持原設定，絕不擅自覆蓋提醒日期！
    const isRelay = isMemoRelayEnabled(targetTx);
    const nextRelayDate = isRelay
      ? computeNextRelayReminderDate(nextNote, new Date(), targetTx.transacted_at || targetTx.created_at, 0)
      : null;
    const shouldUpdateReminder = isRelay && !!nextRelayDate && nextRelayDate !== targetTx.reminder_date;

    const updates: any = {
      note: nextNote,
      isChecklistToggle: true,
      ...(shouldUpdateReminder ? { reminder_date: nextRelayDate } : {}),
    };

    // 🎮 示範帳本新手任務連動：試玩阿公慢箋打勾辦妥時，自動標記任務 7 通關
    if (transactionId === 'ee400000-0000-4000-8000-000000000036' || targetTx.merchant?.includes('慢箋') || targetTx.note?.includes('慢箋')) {
      AsyncStorage.getItem('@sweethome_completed_quests').then(raw => {
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed) && !parsed.includes('quest_relay_memo')) {
          AsyncStorage.setItem('@sweethome_completed_quests', JSON.stringify([...parsed, 'quest_relay_memo'])).catch(() => {});
        }
      }).catch(() => {});
    }

    return updateTransaction(transactionId, updates);
  }, [transactions, updateTransaction]);

  return {
    addTransaction,
    transferAllowance,
    deleteTransaction,
    fetchDeletedTransactions,
    restoreDeletedTransaction,
    purgeDeletedSnapshot,
    updateTransaction,
    claimInvoicePrize,
    toggleMemoSettled,
    mergeLegacyRecurringMemos,
    toggleMemoChecklistItem,
  };
};
