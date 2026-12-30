import React, { createContext, useContext, useState, useEffect, useRef, useMemo } from 'react';
import { Platform, AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Transaction, Category, Ledger, Profile, TransactionType, CategoryType, PaymentMethod, PaymentAccount, AccountType, CustomPaymentMethod, RecurringRule, MemberDevice, LedgerBudget, LedgerTimetable, TimetableDayOverride, DeletedTransactionRecord, DeleteTransactionSource } from '../types/database';
import {
  RECYCLE_BIN_RETENTION_DAYS,
  canViewDeletedTransactionRecord,
  computeRestoreBalanceDeltas,
  isWithinRecycleBinWindow,
} from '../lib/recycleBin';
import {
  supabase,
  ActiveEndpointInfo,
  initSupabaseEndpoint,
  isSupabaseConfigured,
  isCustomSupabaseBackend,
  getSupabaseUrl,
  getSupabaseAnonKey,
  getActiveEndpointInfo,
  getScopedStorageKey,
  applyCustomSupabaseEndpoint,
  resetToOfficialSupabaseEndpoint,
} from '../lib/supabase';
// 零金鑰架構：所有 REST/穿透呼叫皆採用當前啟用後端之 anonKey，由資料庫端 RLS 政策放行讀取
const getStorageServiceToken = (): string => getSupabaseAnonKey();
const scopedKey = (key: string): string => getScopedStorageKey(key);
import { generateUUID } from '../lib/uuid';
import { hashPinForOffline, generateRandomPin } from '../lib/pinHash';
import {
  DEMO_PAYMENT_ACCOUNTS,
  DEFAULT_PAYMENT_METHODS,
  isAccountBelongingToMember,
  KNOWN_PAYMENT_METHOD_UUIDS,
  getTransferFeeAmount,
} from '../lib/payment';
import { mergeCloudPaymentAccountsWithLocal } from '../lib/bankIssuer';
import { DEFAULT_RECURRING_PRESETS, getCurrentPeriodKey, getBillPeriodLabel, getInstallmentInfo, appendPeriodKey } from '../lib/recurring';
import {
  parseMemoNote,
  encodeMemoMerchantTag,
  decodeMemoMerchantTag,
  DEFAULT_MEMO_QUICK_TAGS,
  extractMemoTag,
  toggleChecklistItem,
  stripMemoInternalTag,
  isValidMerchantName,
  computeNextRelayReminderDate,
  isMemoActionTag,
  isMemoRelayEnabled,
  getMemoRelayOffsetDays,
  getLocalDateYmd,
  appendRecurringCheckInLog,
  removeLatestRecurringCheckInLog,
  parseRecurringCheckInLog,
  sanitizeRecurringCheckInNote,
  findMergeableLegacyRecurringMemos,
  formatMemoCompletedDate,
} from '../lib/memo';
import { CalendarSystem, MemoRepeatFrequency, resolveRecurringMemoSchedule, formatMemoReminderBadge } from '../lib/lunar';
import { formatInvoiceNumber, getInvoicePeriodKey, encodeInvoiceTag, decodeInvoiceTag, stripInvoiceTag, resolveUpdatedTransactionInvoiceState } from '../lib/invoice';
import {
  buildDuplicatePairKey,
  canModifyTransactionInCurrentMode,
  extractCloudDismissedDuplicatePairKeys,
  mergeDismissedDuplicatePairKeys,
  shouldRecordMerchantToHistory,
} from '../lib/cloudInvoiceSync';
import { checkInvoiceWinning, syncLotteryDrawsAsync } from '../lib/lottery';
import { APP_FULL_VERSION } from '../constants/version';
import { getDeviceId, getDeviceName, getDevicePlatform } from '../lib/device';
import {
  scheduleBillingReminderNotifications,
  scheduleMemoReminderNotifications,
  cancelBillingScheduledNotifications,
  cancelMemoScheduledNotifications,
} from '../lib/billingNotifications';
import { scheduleTimetableReminderNotifications } from '../lib/timetableNotifications';
import {
  LEGACY_GLOBAL_TRANSACTIONS_KEY,
  persistTransactionsSafely,
  readCachedTransactionsRaw,
  measureTransactionCacheBytes,
  reclaimTransactionStorageSpaceWithStats,
  multiGetAsMap,
} from '../lib/storageCache';
import { resolveUpdatedTransactionImageUrl } from '../lib/receiptStorage';
import { executeCloudRemoveMember } from '../lib/memberRemoval';
import { isCancelledAuthDeepLink, parseAuthSuccessDeepLink } from '../lib/authDeepLink';
import { isBusinessRejectionRpcResponse, resolveOfflineMutationOutcome } from '../lib/offlineSyncPolicy';
import { executeCloudWrite, shouldPreserveCloudMembershipOnLeave } from '../lib/cloudWritePolicy';
import {
  OfflineMutation,
  getOfflineQueue,
  enqueueOfflineMutation,
  dequeueOfflineMutation,
  updateMutationFailure,
  subscribeOfflineQueue,
  cancelOfflineMutationByTxId,
  resetOfflineQueueMemoryCache,
  isTransactionExplicitlyDeleted,
} from '../lib/offlineQueue';


// 常數與預設示範資料已模組化抽離至 src/constants/ledgerDefaults.ts
import {
  DEMO_LEDGER_ID,
  DEMO_USER_DAD,
  DEMO_USER_MOM,
  DEMO_USER_KID,
  DEFAULT_CATEGORIES,
  DEFAULT_MEMBERS,
  DEFAULT_LEDGER,
  DEMO_RECURRING_RULES,
  INITIAL_TRANSACTIONS,
  STORAGE_KEYS,
  DEFAULT_POPULAR_MERCHANTS,
  KNOWN_CATEGORY_UUIDS,
  isValidUUID,
} from '../constants/ledgerDefaults';

import {
  SWEETHOME_LEDGER_ID,
  SWEETHOME_INVITE_CODE,
  SWEETHOME_LEDGER,
  SWEETHOME_CATEGORIES,
  SWEETHOME_MEMBERS,
  SWEETHOME_ACCOUNTS,
  getSweethomeInitialTransactions,
  getSweethomeRecurringRules,
  getSweethomeTimetables,
  getSweethomeInitialDeletedTransactions,
  isDemoLedgerId,
  normalizeDemoLedgerName,
  isDemoPublicVisitorMemo,
  sanitizeSweethomeMembers,
  upgradeLegacyDemoTransactions,
} from '../constants/sweethomeDemo';

const DEMO_RECYCLE_BIN_SEEDED_KEY = '@sweethome_recycle_bin_seeded_v1';

export interface InviteMeta {
  expiresAt: string | null;
  maxUses: number | null;
  usedCount: number;
}

export interface InviteCodeOptions {
  expiresInDays?: number | null;
  maxUses?: number | null;
}

// 判斷是否為示範體驗帳本 (包含舊 DEMO 與新 SWEETHOME)
export { isDemoLedgerId };

// 無狀態純工具函式已模組化抽離至 src/lib/ledgerUtils.ts
import {
  safeAlert,
  hydrateTransactionWithInvoice,
  deduplicateMembers,
  buildMemberAliasMap,
  mergePaymentMethods,
  isAccountBoundToUser,
  isDemoMemberProfile,
  isRealAuthEmail,
  upsertAndSortTransactionsByDate,
  formatCrossDayToastDateTag,
  shouldSuppressMemoUpdateToast,
  PreBroadcastNoteSnapshot,
  extractLegacyBracketMerchant,
  resolveRealtimeUpdatedMerchant,
  stripNoteDerivedInvoiceFieldsForRealtime,
  resolvePreservedCloudFieldsOnFetch,
  isUnverifiedSessionRpcResult,
  mergeLedgerListSafely,
  resolveMemberMatchEmail,
} from '../lib/ledgerUtils';
import {
  deduplicateCategories,
  normalizeCategoryKey,
  resolveCategoryById,
} from '../lib/categoryUtils';
import { recordDemoTryoutSafely } from '../lib/demoAnalytics';
import {
  resolveLatestVisitedIso,
  collectOwnIdentityIdsForLedger,
  isCrossLedgerNotifyableTx,
  countUnreadCandidateTxs,
} from '../lib/unreadLedger';

// 領域狀態 Hooks
import { useLedgerBudget } from '../hooks/useLedgerBudget';
import { usePaymentAccounts } from '../hooks/usePaymentAccounts';
import { useRecurringRules } from '../hooks/useRecurringRules';
import { useDeviceAuth } from '../hooks/useDeviceAuth';
import { useLedgerBackup } from '../hooks/useLedgerBackup';
import { useLedgerTimetables } from '../hooks/useLedgerTimetables';
import { syncWidgetData } from '../lib/widgetSync';
import { sendFamilyPushNotification } from '../lib/pushDispatcher';
import {
  isGroupOrderMemo,
  computeGroupOrderSummary,
  detectCollaborativeOrderMode,
  extractStoreNameFromMemo,
  createGroupOrderPushNotification,
  createGroupOrderAppendPushNotification,
  createGroupOrderUpdatePushNotification,
  parseNoticeBoardSummary,
  findMemberByCollaborativeName,
  resolveNoticeAckStatus,
  shouldPushFamilyNotice,
} from '../lib/groupOrder';
import * as Notifications from 'expo-notifications';

// 保持 100% 向後相容導出，確保全 App 任何既有 import 完全不壞
export {
  DEFAULT_CATEGORIES,
  DEFAULT_MEMBERS,
  DEFAULT_LEDGER,
  DEMO_RECURRING_RULES,
  DEFAULT_POPULAR_MERCHANTS,
  KNOWN_CATEGORY_UUIDS,
} from '../constants/ledgerDefaults';

export {
  hydrateTransactionWithInvoice,
  deduplicateMembers,
  buildMemberAliasMap,
  mergePaymentMethods,
  isDemoMemberProfile,
  isRealAuthEmail,
} from '../lib/ledgerUtils';

const mapLedgerMemberRowsToProfiles = (
  memberRows: any[],
  ledgerId: string,
  creatorId?: string,
  filterDemoLeaks = false
): Profile[] => {
  const isDemo = isDemoLedgerId(ledgerId);
  return memberRows
    .map((r: any) => {
      if (!r?.profiles) return null;
      const isThisCreator = creatorId === r.user_id;
      const effectiveName = (r.custom_name || '').trim() || r.profiles.display_name || '家庭成員';
      const effectiveAvatar = (r.custom_avatar || '').trim() || r.profiles.avatar_url || '👤';
      if (
        filterDemoLeaks &&
        !isDemo &&
        !isThisCreator &&
        !r.profiles.is_locked &&
        !isRealAuthEmail(r.profiles.auth_email) &&
        isDemoMemberProfile({ id: r.user_id, display_name: effectiveName })
      ) {
        return null;
      }
      return {
        ...r.profiles,
        display_name: effectiveName,
        avatar_url: effectiveAvatar,
        custom_name: r.custom_name || null,
        custom_avatar: r.custom_avatar || null,
        role: isThisCreator ? 'owner' : (r.role || 'member'),
      } as Profile;
    })
    .filter(Boolean) as Profile[];
};

const fetchLedgerMemberRowsWithFallback = async (ledgerId: string): Promise<any[] | null> => {
  let memberRows: any[] | null = null;
  const { data: clientRows, error: clientErr } = await supabase
    .from('ledger_members')
    .select('user_id, role, custom_name, custom_avatar, profiles(*)')
    .eq('ledger_id', ledgerId);

  if (!clientErr && clientRows && clientRows.length > 0) {
    memberRows = clientRows;
  } else if (clientErr?.message?.includes('custom_name')) {
    const { data: legacyRows } = await supabase
      .from('ledger_members')
      .select('user_id, role, profiles(*)')
      .eq('ledger_id', ledgerId);
    if (legacyRows && legacyRows.length > 0) memberRows = legacyRows;
  }

  if ((!memberRows || memberRows.length === 0) && !isDemoLedgerId(ledgerId)) {
    try {
      const token = getStorageServiceToken();
      const headers = { apikey: token, Authorization: `Bearer ${token}` };
      let res = await fetch(
        `${getSupabaseUrl()}/rest/v1/ledger_members?ledger_id=eq.${encodeURIComponent(ledgerId)}&select=user_id,role,custom_name,custom_avatar,profiles(*)`,
        { headers }
      );
      if (!res.ok) {
        res = await fetch(
          `${getSupabaseUrl()}/rest/v1/ledger_members?ledger_id=eq.${encodeURIComponent(ledgerId)}&select=user_id,role,profiles(*)`,
          { headers }
        );
      }
      if (res.ok) {
        const anonRows = await res.json();
        if (Array.isArray(anonRows) && anonRows.length > 0) memberRows = anonRows;
      }
    } catch {}
  }

  return memberRows;
};

const removeGhostOrLeakedMemberFromCloud = async (
  ledgerId: string,
  targetUserId: string,
  transferToId?: string,
  operatorId?: string
): Promise<void> => {
  try {
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_remove_member', {
      p_ledger_id: ledgerId,
      p_user_id: targetUserId,
      p_transfer_to_id: transferToId || null,
      p_operator_id: operatorId || transferToId || null,
    });
    if (!rpcErr && rpcRes && rpcRes.success !== false) {
      return;
    }
  } catch {}

  await supabase
    .from('ledger_members')
    .delete()
    .eq('ledger_id', ledgerId)
    .eq('user_id', targetUserId);
};

export interface LiveToastNotification {
  id: string;
  type: 'insert' | 'update' | 'delete' | 'info' | 'complete';
  actorName: string;
  avatar: string;
  title: string;
  message: string;
  amount?: number;
  createdAt: number;
}

interface LedgerContextType {
  currentLedger: Ledger;
  ledgers: Ledger[];
  members: Profile[];
  categories: Category[];
  transactions: Transaction[];
  currentUser: Profile;
  setCurrentUser: (user: Profile) => void;
  addTransaction: (data: {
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
  }) => Promise<string>;
  updateTransaction: (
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
  ) => Promise<boolean>;
  claimInvoicePrize: (transactionId: string) => Promise<boolean>;
  toggleMemoSettled: (id: string, completedByUserId?: string) => Promise<boolean>;
  mergeLegacyRecurringMemos: (activeMemoId: string) => Promise<{ mergedCount: number }>;
  deleteTransaction: (id: string, options?: { source?: DeleteTransactionSource }) => Promise<void>;
  fetchDeletedTransactions: () => Promise<{ items: DeletedTransactionRecord[]; schemaUpgraded: boolean; error?: string }>;
  restoreDeletedTransaction: (record: DeletedTransactionRecord) => Promise<{ success: boolean; error?: string }>;
  purgeDeletedSnapshot: (txId?: string) => Promise<{ success: boolean; purgedCount?: number; error?: string }>;
  transferAllowance: (data: {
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
  }) => Promise<{ success: boolean; error?: string; parentTxId?: string; kidTxId?: string; transferTxId?: string }>;
  paymentAccounts: PaymentAccount[];
  addPaymentAccount: (account: Omit<PaymentAccount, 'id' | 'ledger_id' | 'created_at'>) => Promise<PaymentAccount>;
  updatePaymentAccount: (id: string, data: Partial<PaymentAccount>) => Promise<boolean>;
  syncPaymentAccountsBillingDates: (targetIds: string[], billingCycleDate: number, paymentDueDay: number | null) => Promise<boolean>;
  deletePaymentAccount: (id: string) => Promise<boolean>;
  restoreDefaultAccounts: () => Promise<void>;
  paymentMethods: CustomPaymentMethod[];
  addPaymentMethod: (data: Omit<CustomPaymentMethod, 'id' | 'sort_order'>) => Promise<CustomPaymentMethod>;
  updatePaymentMethod: (id: string, data: Partial<CustomPaymentMethod>) => Promise<boolean>;
  deletePaymentMethod: (id: string) => Promise<boolean>;
  togglePaymentMethodEnabled: (id: string) => Promise<boolean>;
  reorderPaymentMethods: (methods: CustomPaymentMethod[]) => Promise<void>;
  restoreDefaultPaymentMethods: () => Promise<void>;
  getPaymentMethodById: (id?: string) => CustomPaymentMethod | undefined;
  recurringRules: RecurringRule[];
  addRecurringRule: (
    rule: Omit<RecurringRule, 'id' | 'ledger_id' | 'created_at' | 'updated_at'>
  ) => Promise<RecurringRule>;
  updateRecurringRule: (
    id: string,
    data: Partial<Omit<RecurringRule, 'id' | 'ledger_id'>>
  ) => Promise<boolean>;
  deleteRecurringRule: (id: string) => Promise<boolean>;
  recordRecurringBill: (
    ruleId: string,
    customAmount?: number,
    transactedAt?: string,
    note?: string,
    targetPeriodDate?: Date
  ) => Promise<boolean>;
  skipRecurringBill: (ruleId: string, periodKey?: string) => Promise<boolean>;
  restoreDefaultRecurringRules: () => Promise<void>;
  topUpAccountBalance: (
    id: string,
    amount: number,
    options?: {
      sourceType?: PaymentMethod | 'cash' | 'credit_card' | 'transfer' | string;
      sourceAccountId?: string;
      payerId?: string;
      recordExpense?: boolean;
      note?: string;
    } | string
  ) => Promise<boolean>;
  adjustAccountBalance: (id: string, newBalance: number) => Promise<boolean>;
  toggleReconcileTransaction: (transactionId: string) => Promise<boolean>;
  getAccountById: (id?: string) => PaymentAccount | undefined;
  recentMerchants: string[];
  recordMerchant: (merchant: string) => Promise<void>;
  taxIdMerchantMap: Record<string, string>;
  recordTaxIdMerchant: (taxId: string, merchantName: string) => Promise<void>;
  recentMemoTags: string[];
  dismissedMemoTags: string[];
  recordMemoTag: (tag: string, isManual?: boolean) => Promise<void>;
  removeRecentMemoTag: (tag: string) => Promise<void>;
  dismissedRelayPromptIds: string[];
  dismissRelayPrompt: (transactionId: string) => void;
  dismissedDuplicatePairs: string[];
  dismissDuplicatePair: (txIdA: string, txIdB: string) => void;
  restoreDismissedDuplicatePair: (pairKey: string) => void;
  restoreAllDismissedDuplicatePairs: () => void;
  toggleMemoChecklistItem: (transactionId: string, itemIndex: number) => Promise<boolean>;
  exportToCSV: () => string;
  exportToJSON: () => string;
  refreshBackupSnapshots: () => Promise<void>;
  restoreFromJSON: (
    jsonStr: string,
    options?: { mode?: 'merge' | 'overwrite' }
  ) => Promise<{ success: boolean; message: string; restoredCount?: number }>;
  lastBackupAt: string | null;
  autoBackupEnabled: boolean;
  autoBackupInterval: 7 | 14 | 30;
  recordBackupComplete: () => Promise<void>;
  updateAutoBackupConfig: (enabled: boolean, intervalDays: 7 | 14 | 30) => Promise<void>;
  liveToast: LiveToastNotification | null;
  dismissLiveToast: () => void;
  triggerLiveToast: (toast: LiveToastNotification) => void;
  addMember: (name: string, avatar?: string) => Promise<void>;
  updateMember: (id: string, name: string, avatar: string) => Promise<boolean>;
  deleteMember: (id: string, transferToId?: string) => Promise<boolean | void>;
  isDeviceBound: boolean;
  bindDeviceToMember: (member: Profile) => Promise<void>;
  unbindDevice: () => Promise<void>;
  switchCurrentUser: (member: Profile, pin?: string) => Promise<{ success: boolean; message?: string }>;
  isCloudSynced: boolean;
  historySyncProgress: { loaded: number; total: number } | null;
  settlementInfo: {
    totalExpense: number;
    totalIncome: number;
    netBalance: number;
    paidByMembers: Record<string, number>;
  };
  hasJoinedLedger: boolean;
  isOwner: boolean;
  isReadOnly: boolean;
  toggleLedgerReadOnly: (ledgerId: string, readOnly?: boolean) => Promise<boolean>;
  allowNewMembers: boolean;
  updateAllowNewMembers: (allowed: boolean, targetLedgerId?: string) => Promise<{ success: boolean; message?: string }>;
  inviteCode: string;
  createLedger: (
    name?: string,
    creatorName?: string,
    avatar?: string,
    isReadOnly?: boolean,
    initialAdminPin?: string
  ) => Promise<string | void>;
  updateLedgerName: (newName: string) => Promise<boolean>;
  joinLedgerByCode: (
    codeOrUrl: string,
    memberName?: string,
    avatar?: string,
    claimedMember?: Profile,
    adminPin?: string
  ) => Promise<{ success: boolean; message?: string }>;
  pinStatus: { isDefaultPin: boolean; pinLength: number };
  refreshPinStatus: (ledgerId?: string) => Promise<void>;
  updateAdminPin: (newPin: string) => Promise<boolean>;
  previewInvite: (codeOrUrl: string) => Promise<{
    success: boolean;
    ledgerId?: string;
    ledgerName?: string;
    members?: Profile[];
    message?: string;
    isGateLocked?: boolean;
  }>;
  inviteMeta: InviteMeta;
  regenerateInviteCode: (options?: InviteCodeOptions) => Promise<string>;
  updateInviteCode: (customCode: string, options?: InviteCodeOptions) => Promise<boolean>;
  getInviteLink: () => string;
  pendingInviteCode: string | null;
  confirmPendingInvite: (name?: string, avatar?: string, claimedMember?: Profile) => Promise<void>;
  cancelPendingInvite: () => void;
  leaveCurrentLedger: () => Promise<void>;
  switchLedgerById: (ledgerId: string) => Promise<void>;
  leaveLedgerById: (ledgerId: string) => Promise<void>;
  unreadLedgerMap: Record<string, number>;
  hasOtherUnread: boolean;
  checkUnreadLedgers: () => Promise<void>;
  updateMemberRole: (memberId: string, newRole: 'owner' | 'member') => Promise<boolean>;
  claimAdminRoleWithPin: (pin: string) => Promise<{ success: boolean; message?: string }>;
  getMemberById: (id?: string) => Profile | undefined;
  memberAliasMap: Record<string, Profile>;
  getCategoryById: (categoryId?: string, txCategory?: Category) => Category;
  addCategory: (data: {
    name: string;
    icon: string;
    color: string;
    type: CategoryType;
  }) => Promise<boolean>;
  updateCategory: (
    id: string,
    data: {
      name?: string;
      icon?: string;
      color?: string;
      type?: CategoryType;
    }
  ) => Promise<boolean>;
  deleteCategory: (id: string) => Promise<{ success: boolean; error?: string }>;
  refreshLedger: () => Promise<void>;
  previewMember: Profile | null;
  isPreviewMode: boolean;
  startMemberPreview: (member: Profile) => void;
  exitMemberPreview: () => void;
  realCurrentUser: Profile;
  realIsOwner: boolean;
  realUserRole: 'owner' | 'admin' | 'member';
  isAdminMode: boolean;
  setIsAdminMode: (enabled: boolean) => void;
  verifyAdminPin: (pin: string, targetLedgerId?: string) => Promise<boolean>;
  enableAdminMode: (pin: string) => Promise<{ success: boolean; message?: string }>;
  enableAdminModeWithBiometrics: () => Promise<{ success: boolean; fallbackToPin?: boolean; message?: string }>;
  disableAdminMode: () => void;
  requireAdminAuth: (actionDesc?: string, onFallbackToPin?: () => void) => Promise<boolean>;
  isAdminUnlocked: boolean;
  setIsAdminUnlocked: (unlocked: boolean) => void;
  unlockAdmin: (pin: string) => Promise<{ success: boolean; message?: string }>;
  lockAdmin: () => void;
  memberDevices: MemberDevice[];
  currentDeviceId: string;
  fetchMemberDevices: (ledgerId?: string, memberId?: string) => Promise<void>;
  registerDevice: (memberId?: string, ledgerId?: string) => Promise<void>;
  removeDevice: (deviceId: string) => Promise<boolean>;
  linkGoogleAccount: (targetProfileId?: string, actionType?: 'bind_google' | 'claim') => Promise<{ success: boolean; message?: string }>;
  unlinkGoogleAccount: (targetProfileId?: string) => Promise<{ success: boolean; message?: string }>;
  claimGoogleIdentity: (codeOrEmail: string) => Promise<{ success: boolean; message?: string; profile?: Profile }>;
  resetLocalCacheAndResync: () => Promise<{
    success: boolean;
    txCount: number;
    memberCount: number;
    accountCount: number;
    freedBytes?: number;
    removedCacheCount?: number;
    remainingCacheBytes?: number;
    skippedProtectedCount?: number;
    message?: string;
  }>;
  isCurrentUserLocked: boolean;
  signInWithGoogle: () => Promise<{ success: boolean; message?: string }>;
  signOutGoogle: () => Promise<void>;
  isGoogleAuthenticated: boolean;
    googleUserEmail: string | null;
  currentBudget: LedgerBudget | null;
  isBudgetWidgetVisibleOnDevice: boolean;
  setBudgetWidgetVisibleOnDevice: (visible: boolean) => Promise<void>;
  updateBudget: (newBudget: Partial<LedgerBudget>) => Promise<void>;
  getBudgetProgress: (targetMonthYm?: string, targetMemberId?: string) => {
    isEnabled: boolean;
    isMemberPerspective: boolean;
    targetMemberName?: string;
    hasMemberBudgetConfigured?: boolean;
    totalBudget: number;
    spentAmount: number;
    remainingAmount: number;
    spentRatio: number;
    isWarning: boolean;
    isOverBudget: boolean;
    daysRemaining: number;
    dailyAvailable: number;
  };
  getMoMComparison: (targetMonthYm?: string) => {
    currentYm: string;
    prevYm: string;
    currentExpense: number;
    prevExpense: number;
    expenseDiff: number;
    expenseDiffRate: number;
    currentIncome: number;
    prevIncome: number;
    incomeDiff: number;
    incomeDiffRate: number;
    topIncreasedCategory?: { name: string; icon: string; diff: number };
    topDecreasedCategory?: { name: string; icon: string; diff: number };
  };
  getSixMonthTrend: () => Array<{
    ym: string;
    label: string;
    income: number;
    expense: number;
    balance: number;
  }>;
  executeTransfer: (params: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    fee?: number;
    payerId?: string;
    transactedAt?: string;
    note?: string;
  }) => Promise<{ success: boolean; error?: string; transactionId?: string }>;
  getNetWorthSummary: (targetMemberId?: string) => {
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
    bankTotal: number;
    cashTotal: number;
    storedValueTotal: number;
    creditCardTotal: number;
    accounts: {
      banks: PaymentAccount[];
      cash: PaymentAccount[];
      storedValues: PaymentAccount[];
      creditCards: Array<PaymentAccount & { outstandingDebt: number }>;
    };
  };
  offlineQueue: OfflineMutation[];
  pendingOfflineCount: number; // 當前帳本待補傳筆數
  totalPendingOfflineCount: number; // 全帳本待補傳總筆數
  offlineCountByLedgerMap: Record<string, number>; // 各帳本待補傳筆數字典
  isProcessingQueue: boolean;
  processOfflineQueue: () => Promise<{ success: boolean; syncedCount: number; failedCount: number }>;
  refreshLedgerList: () => Promise<{ success: boolean; count: number; message?: string; requiresReauth?: boolean }>;
  isDemoLedger: boolean;
  isLocalHydrated: boolean;
  resetDemoLedger: () => Promise<void>;
  activeEndpoint: ActiveEndpointInfo;
  isCustomBackend: boolean;
  switchCloudBackend: (
    mode: 'official' | 'custom',
    url?: string,
    anonKey?: string,
  ) => Promise<{ success: boolean; message?: string }>;
  timetables: LedgerTimetable[];
  upsertTimetable: (item: LedgerTimetable) => Promise<LedgerTimetable>;
  deleteTimetable: (timetableId: string) => Promise<boolean>;
  toggleArchiveTimetable: (timetableId: string, archived: boolean) => Promise<boolean>;
  duplicateTimetableToNewTerm: (
    sourceId: string,
    options: {
      newTitle: string;
      keepAfterSchoolEvents?: boolean;
      clearSchoolGrid?: boolean;
      keepSubjectRules?: boolean;
    }
  ) => Promise<LedgerTimetable | null>;
  upsertDayOverride: (
    timetableId: string,
    override: Omit<TimetableDayOverride, 'id'> & { id?: string }
  ) => Promise<boolean>;
  removeDayOverride: (timetableId: string, overrideId: string) => Promise<boolean>;
}

const LedgerContext = createContext<LedgerContextType | null>(null);

export const LedgerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeEndpoint, setActiveEndpoint] = useState<ActiveEndpointInfo>(() => getActiveEndpointInfo());
  const isConfigured = isSupabaseConfigured();
  const isCustomBackend = activeEndpoint.mode === 'custom';
  const notificationRescheduleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingBackendRescheduleRef = useRef<boolean>(false);
  const [currentLedger, setCurrentLedger] = useState<Ledger>(DEFAULT_LEDGER);
  const [ledgers, setLedgers] = useState<Ledger[]>([DEFAULT_LEDGER]);
  const [members, setMembers] = useState<Profile[]>(DEFAULT_MEMBERS);
  const [rawMembers, setRawMembers] = useState<Profile[]>([]);
  const [memberAliasMap, setMemberAliasMap] = useState<Record<string, Profile>>({});
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [categoryAliasMap, setCategoryAliasMap] = useState<Record<string, string>>({});

  const applyCategoriesList = React.useCallback(
    (rows: Category[], ledgerId?: string | null): Category[] => {
      const { categories: cleanRows, aliasMap } = deduplicateCategories(rows, ledgerId);
      setCategories(cleanRows);
      setCategoryAliasMap(aliasMap);
      return cleanRows;
    },
    []
  );
  const [transactions, setTransactions] = useState<Transaction[]>(() => INITIAL_TRANSACTIONS.map(hydrateTransactionWithInvoice));
  const [currentUser, setCurrentUser] = useState<Profile>(DEFAULT_MEMBERS[0]);
  const [isCloudSynced, setIsCloudSynced] = useState<boolean>(false);
  const [historySyncProgress, setHistorySyncProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineMutation[]>([]);
  const [isProcessingQueue, setIsProcessingQueue] = useState<boolean>(false);

  useEffect(() => {
    const unsub = subscribeOfflineQueue((q) => {
      setOfflineQueue(q);
    });
    return unsub;
  }, []);

  const totalPendingOfflineCount = offlineQueue.length;

  // 當前公帳的待補傳筆數（隔離其他帳本，避免非當前帳本之任務誤導首頁連線狀態）
  const pendingOfflineCount = React.useMemo(() => {
    return offlineQueue.filter(item => !item.ledgerId || item.ledgerId === currentLedger?.id).length;
  }, [offlineQueue, currentLedger?.id]);

  // 各公帳待補傳筆數映射表（供帳本切換選單顯示徽章）
  const offlineCountByLedgerMap = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of offlineQueue) {
      const lId = item.ledgerId || currentLedger?.id;
      if (lId) {
        map[lId] = (map[lId] || 0) + 1;
      }
    }
    return map;
  }, [offlineQueue, currentLedger?.id]);

  const activeLoadingLedgerIdRef = useRef<string | null>(null);
  const inMemoryLedgerTxCacheRef = useRef<Map<string, Transaction[]>>(new Map());

  // 本地快取儲存容量防禦：單份帳本專屬瘦身快取 + 滿載自動回收其他帳本/舊鍵，避開 Android 6MB / Web 5MB 配額觸發 SQLITE_FULL
  const persistTransactionsCache = async (txList: Transaction[], ledgerId: string) => {
    await persistTransactionsSafely(txList, ledgerId);
  };

  const [hasJoinedLedger, setHasJoinedLedger] = useState<boolean>(true);
  const [isLocalHydrated, setIsLocalHydrated] = useState<boolean>(false);
  const [inviteCode, setInviteCode] = useState<string>(SWEETHOME_INVITE_CODE);
  const [inviteMeta, setInviteMeta] = useState<InviteMeta>({
    expiresAt: null,
    maxUses: null,
    usedCount: 0,
  });
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);

  // 即時 App 內通知泡泡 (In-App Toast Notification)
  const [liveToast, setLiveToast] = useState<LiveToastNotification | null>(null);
  const currentUserRef = useRef<Profile>(currentUser);
  const currentLedgerRef = useRef<Ledger>(currentLedger);
  const transactionsRef = useRef<Transaction[]>(transactions);
  const isProcessingQueueRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    currentLedgerRef.current = currentLedger;
  }, [currentLedger]);

  useEffect(() => {
    transactionsRef.current = transactions;
  }, [transactions]);

  const membersRef = useRef<Profile[]>(members);
  useEffect(() => {
    membersRef.current = members;
  }, [members]);

  const dismissLiveToast = React.useCallback(() => {
    setLiveToast(null);
  }, []);

  const triggerLiveToast = React.useCallback((toast: LiveToastNotification) => {
    setLiveToast(toast);
  }, []);

  // 跨帳本未讀動態與紅點標記 (Record<ledger_id, unread_count>)
  const [unreadLedgerMap, setUnreadLedgerMap] = useState<Record<string, number>>({});
  const multiLedgerChannelRef = useRef<any>(null);

  const hasOtherUnread = React.useMemo(() => {
    return Object.entries(unreadLedgerMap).some(([lid, cnt]) => lid !== currentLedger.id && cnt > 0);
  }, [unreadLedgerMap, currentLedger.id]);

  // 智慧店家 / 對象自學習名單與雲端欄位探測
  const [recentMerchants, setRecentMerchants] = useState<string[]>(DEFAULT_POPULAR_MERCHANTS);
  const [recentMemoTags, setRecentMemoTags] = useState<string[]>(DEFAULT_MEMO_QUICK_TAGS);
  const [dismissedMemoTags, setDismissedMemoTags] = useState<string[]>([]);
  const [dismissedRelayPromptIds, setDismissedRelayPromptIds] = useState<string[]>([]);
  const [localDismissedDuplicatePairs, setLocalDismissedDuplicatePairs] = useState<string[]>([]);
  const dismissedMemoTagsRef = useRef<Set<string>>(new Set());
  const deletedTxIdsRef = useRef<Set<string>>(new Set());
  const recentToastTimestampsRef = useRef<Map<string, number>>(new Map());
  const recentUpdatersRef = useRef<Map<string, { updaterId: string; updaterName: string; updaterAvatar: string; timestamp: number }>>(new Map());
  // 本機發起變更之短期快取（防回音：本機自己操作的變更，收到 Realtime 廣播時絕不對自己彈出通知泡泡）
  const localMutatedTxIdsRef = useRef<Map<string, number>>(new Map());
  // 記錄最近發生的核取清單打勾微操作（防泡泡轟炸：打勾純屬微進度，雙方畫面秒級劃線跳變，徹底靜默不彈泡泡）
  const recentChecklistToggleTxIdsRef = useRef<Map<string, number>>(new Map());
  // 記錄最近發生的靜默狀態更新（例如雲端發票標記已核對，跨裝置同步但不打擾家人）
  const recentSilentSyncTxIdsRef = useRef<Map<string, number>>(new Map());
  // 暫存 TX_UPDATED Broadcast 搶先套用前的原始 note，供隨後到達的 postgres_changes UPDATE 準確比對差異
  const broadcastPreUpdatedNoteRef = useRef<Map<string, PreBroadcastNoteSnapshot>>(new Map());

  const shouldShowToast = React.useCallback((id: string, actionType: string): boolean => {
    // 若該筆更新為本機 15 秒內剛剛發起的操作，一律靜默同步，絕不對自己彈泡泡
    const localMutatedTime = localMutatedTxIdsRef.current.get(id);
    if (localMutatedTime && Date.now() - localMutatedTime < 15000) {
      return false;
    }
    const key = `${id}:${actionType}`;
    const now = Date.now();
    const last = recentToastTimestampsRef.current.get(key);
    if (last && now - last < 4000) {
      return false;
    }
    recentToastTimestampsRef.current.set(key, now);
    return true;
  }, []);

  const recordMerchant = React.useCallback(async (m: string) => {
    const clean = (m || '').trim();
    if (!clean || !isValidMerchantName(clean)) return;
    setRecentMerchants(prev => {
      const filtered = prev.filter(item => item.toLowerCase() !== clean.toLowerCase() && isValidMerchantName(item));
      const updated = [clean, ...filtered].slice(0, 50);
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECENT_MERCHANTS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  const [taxIdMerchantMap, setTaxIdMerchantMap] = useState<Record<string, string>>({});

  const recordTaxIdMerchant = React.useCallback(async (taxId: string, merchantName: string) => {
    const cleanId = (taxId || '').trim();
    const cleanName = (merchantName || '').trim();
    if (!cleanId || !cleanName) return;

    setTaxIdMerchantMap(prev => {
      const updated = { ...prev, [cleanId]: cleanName };
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.TAX_ID_MERCHANTS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  const recordMemoTag = React.useCallback(async (tag: string, isManual = false) => {
    const clean = (tag || '').trim();
    if (!clean) return;
    if (isMemoActionTag(clean)) return;
    const lower = clean.toLowerCase();

    // 若非使用者手動點擊/輸入，且已被使用者主動移除過，嚴格阻絕歷史交易載入時自動加回
    if (!isManual && dismissedMemoTagsRef.current.has(lower)) {
      return;
    }

    // 若為使用者手動套用，視為使用者解除移除狀態
    if (isManual && dismissedMemoTagsRef.current.has(lower)) {
      dismissedMemoTagsRef.current.delete(lower);
      setDismissedMemoTags(prev => {
        const next = prev.filter(t => t.toLowerCase() !== lower);
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.DISMISSED_MEMO_TAGS), JSON.stringify(next)).catch(() => {});
        return next;
      });
    }

    setRecentMemoTags(prev => {
      const filtered = prev.filter(item => item.toLowerCase() !== lower);
      const updated = [clean, ...filtered].slice(0, 30);
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECENT_MEMO_TAGS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  const removeRecentMemoTag = React.useCallback(async (tag: string) => {
    const clean = (tag || '').trim();
    if (!clean) return;
    const lower = clean.toLowerCase();

    // 1. 登記到被主動移除的黑名單中並持久化，確保跨同步與重載時絕不再自動跑出
    dismissedMemoTagsRef.current.add(lower);
    setDismissedMemoTags(prev => {
      if (prev.some(t => t.toLowerCase() === lower)) return prev;
      const updated = [...prev, clean];
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.DISMISSED_MEMO_TAGS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });

    // 2. 從常用標籤清單中移除
    setRecentMemoTags(prev => {
      const updated = prev.filter(item => item.toLowerCase() !== lower);
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECENT_MEMO_TAGS), JSON.stringify(updated)).catch(() => {});
      return updated;
    });
  }, []);

  // 依當前帳本讀取單則記事已略過的「智慧接力提示」ID 清單
  useEffect(() => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId) {
      setDismissedRelayPromptIds([]);
      return;
    }
    let cancelled = false;
    AsyncStorage.getItem(`${STORAGE_KEYS.DISMISSED_RELAY_PROMPTS}_${ledgerId}`)
      .then((raw) => {
        if (cancelled) return;
        if (!raw) {
          setDismissedRelayPromptIds([]);
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          setDismissedRelayPromptIds(
            Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : []
          );
        } catch {
          setDismissedRelayPromptIds([]);
        }
      })
      .catch(() => {
        if (!cancelled) setDismissedRelayPromptIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentLedger?.id]);

  // 永久略過特定記事卡片上的「智慧接力提示條」（寫入本機帳本隔離快取，最多保留 200 筆）
  const dismissRelayPrompt = React.useCallback((transactionId: string) => {
    const cleanId = (transactionId || '').trim();
    const ledgerId = currentLedger?.id;
    if (!cleanId || !ledgerId) return;
    setDismissedRelayPromptIds((prev) => {
      if (prev.includes(cleanId)) return prev;
      const next = [...prev, cleanId].slice(-200);
      AsyncStorage.setItem(`${STORAGE_KEYS.DISMISSED_RELAY_PROMPTS}_${ledgerId}`, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, [currentLedger?.id]);

  // 依當前帳本讀取本機暫存之已忽略重複消費配對清單（並與雲端發票標籤中之跨裝置清單整合）
  useEffect(() => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId) {
      setLocalDismissedDuplicatePairs([]);
      return;
    }
    let cancelled = false;
    AsyncStorage.getItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`)
      .then((raw) => {
        if (cancelled) return;
        if (!raw) {
          setLocalDismissedDuplicatePairs([]);
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          setLocalDismissedDuplicatePairs(
            Array.isArray(parsed)
              ? parsed.filter((k): k is string => typeof k === 'string' && k.includes('|'))
              : []
          );
        } catch {
          setLocalDismissedDuplicatePairs([]);
        }
      })
      .catch(() => {
        if (!cancelled) setLocalDismissedDuplicatePairs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentLedger?.id]);

  const cloudDismissedDuplicatePairs = React.useMemo(
    () => extractCloudDismissedDuplicatePairKeys(transactions),
    [transactions]
  );

  const dismissedDuplicatePairs = React.useMemo(
    () => mergeDismissedDuplicatePairKeys(cloudDismissedDuplicatePairs, localDismissedDuplicatePairs),
    [cloudDismissedDuplicatePairs, localDismissedDuplicatePairs]
  );

  const getMemberById = React.useCallback(
    (id?: string): Profile | undefined => {
      if (!id) return undefined;
      const direct = members.find(m => m.id === id);
      if (direct) return direct;
      if (memberAliasMap && memberAliasMap[id]) return memberAliasMap[id];
      if (id === DEMO_USER_DAD) return members.find(m => m.display_name.includes('爸') || m.role === 'owner') || members[0];
      if (id === DEMO_USER_MOM) return members.find(m => m.display_name.includes('媽')) || members[1] || members[0];
      if (id === DEMO_USER_KID) return members.find(m => m.display_name.includes('寶') || m.display_name.includes('孩')) || members[2] || members[0];
      const raw = rawMembers.find(m => m.id === id);
      if (raw) {
        const canonical = members.find(
          m => (m.display_name || '').trim().toLowerCase() === (raw.display_name || '').trim().toLowerCase()
        );
        if (canonical) return canonical;
      }
      return undefined;
    },
    [members, memberAliasMap, rawMembers]
  );

  const getCategoryById = React.useCallback(
    (categoryId?: string, fallbackCategory?: Category): Category =>
      resolveCategoryById(categoryId, categories, categoryAliasMap, fallbackCategory),
    [categories, categoryAliasMap]
  );

  const channelRef = useRef<any>(null);
  const loadBudgetRef = useRef<((id: string) => Promise<void>) | null>(null);
  const loadTimetablesRef = useRef<((id: string) => Promise<void>) | null>(null);
  const initLedgerRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const refreshLedgerRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const processOfflineQueueRef = useRef<() => Promise<{ success: boolean; syncedCount: number; failedCount: number }>>(() =>
    Promise.resolve({ success: true, syncedCount: 0, failedCount: 0 })
  );
  const triggerLiveToastRef = useRef<(toast: any) => void>(() => {});
  const addTransactionRef = useRef<(data: any) => Promise<string>>(() => Promise.resolve(''));
  const saveTransactionsToStorageRef = useRef<(txs: Transaction[]) => Promise<void>>(async () => {});

  // 1. 裝置、認證、成員身分與管理員 PIN 碼模組
  const {
    memberDevices,
    setMemberDevices,
    currentDeviceId,
    setCurrentDeviceId,
    isDeviceBound,
    setIsDeviceBound,
    userRole,
    setUserRole,
    pinStatus,
    refreshPinStatus,
    isAdminMode,
    setIsAdminMode,
    verifyAdminPin,
    enableAdminMode,
    enableAdminModeWithBiometrics,
    disableAdminMode,
    requireAdminAuth,
    previewMember,
    setPreviewMember,
    isPreviewMode,
    effectiveCurrentUser,
    isOwner,
    effectiveIsAdminMode,
    effectiveIsOwner,
    effectiveRealIsOwner,
    effectiveUserRole,
    isCurrentUserLocked,
    isGoogleAuthenticated,
    setIsGoogleAuthenticated,
    googleUserEmail,
    setGoogleUserEmail,
    startMemberPreview,
    exitMemberPreview,
    updateAdminPin,
    fetchMemberDevices,
    registerDevice,
    removeDevice,
    linkGoogleAccount,
    unlinkGoogleAccount,
    claimGoogleIdentity,
    signInWithGoogle,
    signOutGoogle,
    switchCurrentUser,
    bindDeviceToMember,
    unbindDevice,
    updateMemberRole,
    claimAdminRoleWithPin,
  } = useDeviceAuth({
    currentLedger,
    setCurrentLedger,
    currentUser,
    setCurrentUser,
    members,
    setMembers,
    setLedgers,
    isConfigured,
    supabase,
    triggerLiveToast: (t) => triggerLiveToastRef.current(t),
    initLedger: async () => initLedgerRef.current(),
    refreshLedger: async () => refreshLedgerRef.current(),
  });

  const googleUserEmailRef = useRef<string | null>(googleUserEmail);
  useEffect(() => {
    googleUserEmailRef.current = googleUserEmail;
  }, [googleUserEmail]);

  const handledDeepLinkKeysRef = useRef<Set<string>>(new Set());
  const unclaimedAlertedLedgerIdRef = useRef<string | null>(null);
  const claimGoogleIdentityRef = useRef(claimGoogleIdentity);
  useEffect(() => {
    claimGoogleIdentityRef.current = claimGoogleIdentity;
  }, [claimGoogleIdentity]);

  const getLatestCreatedAtForLedger = (txList: Transaction[], ledgerId: string): string | undefined => {
    let latestIso: string | undefined;
    let latestMs = -Infinity;
    for (const tx of txList) {
      if (!tx || tx.ledger_id !== ledgerId) continue;
      const ts = tx.created_at || tx.transacted_at;
      if (!ts) continue;
      const ms = new Date(ts).getTime();
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latestIso = ts;
      }
    }
    return latestIso;
  };

  const touchLedgerLastVisited = async (
    ledgerId?: string | null,
    candidateTimestamps?: Array<string | null | undefined>
  ) => {
    if (!ledgerId || !isValidUUID(ledgerId) || isDemoLedgerId(ledgerId)) return;
    const visitKey = `${STORAGE_KEYS.LAST_VISITED_PREFIX}${ledgerId}`;
    const existing = await AsyncStorage.getItem(visitKey);
    const nextIso = resolveLatestVisitedIso(existing, candidateTimestamps);
    if (nextIso !== existing) {
      await AsyncStorage.setItem(visitKey, nextIso);
    }
  };

  const getOwnIdentityIdsForLedger = async (
    ledgerId: string,
    authId?: string | null
  ): Promise<Set<string>> => {
    let cachedLedgerUser: { id?: string | null; auth_email?: string | null } | null = null;
    let cachedLedgerMembers: Array<{ id?: string | null; auth_email?: string | null; email?: string | null }> | null = null;

    try {
      const [userStr, membersStr] = await Promise.all([
        AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${ledgerId}`),
        AsyncStorage.getItem(`${STORAGE_KEYS.MEMBERS}_${ledgerId}`),
      ]);
      if (userStr) {
        const parsedUser = JSON.parse(userStr);
        if (parsedUser && typeof parsedUser === 'object') {
          cachedLedgerUser = parsedUser;
        }
      }
      if (membersStr) {
        const parsedMembers = JSON.parse(membersStr);
        if (Array.isArray(parsedMembers)) {
          cachedLedgerMembers = parsedMembers;
        }
      }
    } catch {}

    return collectOwnIdentityIdsForLedger({
      authId,
      currentUserId: currentUserRef.current?.id,
      cachedLedgerUser,
      cachedLedgerMembers,
      googleEmail: googleUserEmailRef.current || currentUserRef.current?.auth_email,
    });
  };

  // 2. 四大支付帳戶、自訂付款方式、轉帳與淨值看板模組
  const {
    paymentAccounts,
    setPaymentAccounts,
    paymentMethods,
    setPaymentMethods,
    addPaymentAccount,
    updatePaymentAccount,
    syncPaymentAccountsBillingDates,
    deletePaymentAccount,
    restoreDefaultAccounts,
    savePaymentAccountsToStorage,
    addPaymentMethod,
    updatePaymentMethod,
    deletePaymentMethod,
    togglePaymentMethodEnabled,
    reorderPaymentMethods,
    restoreDefaultPaymentMethods,
    getPaymentMethodById,
    savePaymentMethodsToStorage,
    topUpAccountBalance,
    adjustAccountBalance,
    toggleReconcileTransaction,
    getAccountById,
    getNetWorthSummary,
    executeTransfer,
  } = usePaymentAccounts({
    currentLedger,
    currentUser,
    effectiveCurrentUser,
    effectiveIsOwner,
    members,
    categories,
    transactions,
    setTransactions,
    saveTransactionsToStorage: async (txs) => saveTransactionsToStorageRef.current(txs),
    addTransaction: async (data) => addTransactionRef.current(data),
    isConfigured,
    supabase,
    getMemberById,
  });

  const paymentAccountsRef = useRef<PaymentAccount[]>(paymentAccounts);
  useEffect(() => {
    paymentAccountsRef.current = paymentAccounts;
  }, [paymentAccounts]);

  // 自動將最新待辦、收支、手機條碼載具與帳本資訊同步至桌面小工具快照 (Widget Snapshot)
  useEffect(() => {
    if (!isLocalHydrated || !currentLedger?.id) return;
    syncWidgetData(currentLedger, transactions, members, currentUser?.id, paymentAccounts).catch(err => {
      console.warn('[WidgetSync] 背景同步快照失敗:', err);
    });
  }, [isLocalHydrated, transactions, currentLedger, members, currentUser?.id, paymentAccounts]);

  // 跨裝置靜默推播喚醒監聽：當收到其他成員發布的待辦同步通知時，在背景自動更新小工具快照
  useEffect(() => {
    if (Platform.OS === 'web') return;
    try {
      const sub = Notifications.addNotificationReceivedListener(notification => {
        const data = notification.request.content.data;
        if (data && (data.type === 'widget_sync' || data.type === 'memo_added' || data.type === 'memo_completed' || data.type === 'memo_updated')) {
          if (currentLedger?.id) {
            syncWidgetData(
              currentLedger,
              transactionsRef.current,
              membersRef.current,
              currentUserRef.current?.id,
              paymentAccountsRef.current
            ).catch(() => {});
          }
        }
      });
      return () => {
        sub.remove();
      };
    } catch (e) {
      console.warn('[Push] 註冊推播同步監聽異常:', e);
    }
  }, [currentLedger]);

  // 3. 固定收支與週期扣款規則模組
  const {
    recurringRules,
    setRecurringRules,
    saveRecurringRulesToStorage,
    addRecurringRule,
    updateRecurringRule,
    deleteRecurringRule,
    recordRecurringBill,
    skipRecurringBill,
    restoreDefaultRecurringRules,
  } = useRecurringRules({
    currentLedger,
    currentUser,
    categories,
    paymentAccounts,
    addTransaction: async (data) => addTransactionRef.current(data),
    isConfigured,
    supabase,
  });

  // 4. 預算控管、超支警戒與 6 個月趨勢模組
  const {
    currentBudget,
    setCurrentBudget,
    isBudgetWidgetVisibleOnDevice,
    hydrateBudgetCacheFromRaw,
    loadBudget,
    setBudgetWidgetVisibleOnDevice,
    updateBudget,
    getBudgetProgress,
    getMoMComparison,
    getSixMonthTrend,
  } = useLedgerBudget({
    ledgerId: currentLedger.id,
    members,
    currentUser,
    isOwner: effectiveIsOwner,
    transactions,
    categories,
    getCategoryById,
    getMemberById,
    isConfigured,
    supabase,
    isLocalHydrated,
  });
  loadBudgetRef.current = loadBudget;

  // 4.5 家庭學校與課後課表模組
  const {
    timetables,
    setTimetables,
    loadTimetables,
    loadTimetablesRef: timetableLoaderRef,
    upsertTimetable,
    deleteTimetable,
    toggleArchiveTimetable,
    duplicateTimetableToNewTerm,
    upsertDayOverride,
    removeDayOverride,
    replaceTimetablesLocally,
  } = useLedgerTimetables({
    ledgerId: currentLedger.id,
    isConfigured,
    supabase,
    isLocalHydrated,
  });
  loadTimetablesRef.current = loadTimetables;
  void timetableLoaderRef;

  // 5. 備份排程、JSON/CSV 匯出與整本還原模組
  const {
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
  } = useLedgerBackup({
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
    saveTransactionsToStorage: async (txs) => saveTransactionsToStorageRef.current(txs),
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
    timetables,
    replaceTimetablesLocally,
  });

  const loadLocalCacheInternal = async (): Promise<boolean> => {
    let hasCachedJoined = false;
    try {
      await initSupabaseEndpoint();
      const nextActiveEndpoint = getActiveEndpointInfo();

      // 階段 1：並行批次讀取全域本機快取鍵與裝置指紋
      const keyCategories = scopedKey(STORAGE_KEYS.CATEGORIES);
      const keyLedger = scopedKey(STORAGE_KEYS.LEDGER);
      const keyDeletedIds = scopedKey(STORAGE_KEYS.DELETED_TX_IDS);
      const keyCurrentUser = scopedKey(STORAGE_KEYS.CURRENT_USER);
      const keyMembers = scopedKey(STORAGE_KEYS.MEMBERS);
      const keyAliasMap = scopedKey(STORAGE_KEYS.ALIAS_MAP);
      const keyHasJoined = scopedKey(STORAGE_KEYS.HAS_JOINED);
      const keyInviteCode = scopedKey(STORAGE_KEYS.INVITE_CODE);
      const keyLedgers = scopedKey(STORAGE_KEYS.LEDGERS);
      const keyDeviceBound = scopedKey(STORAGE_KEYS.DEVICE_BOUND);
      const keyUserRole = scopedKey(STORAGE_KEYS.USER_ROLE);
      const keyLastBackup = scopedKey(STORAGE_KEYS.LAST_BACKUP_AT);
      const keyAutoBackup = scopedKey(STORAGE_KEYS.AUTO_BACKUP_CONFIG);
      const keyRecentMerchants = scopedKey(STORAGE_KEYS.RECENT_MERCHANTS);
      const keyRecentMemoTags = scopedKey(STORAGE_KEYS.RECENT_MEMO_TAGS);
      const keyDismissedMemoTags = scopedKey(STORAGE_KEYS.DISMISSED_MEMO_TAGS);
      const keyTaxIdMerchants = scopedKey(STORAGE_KEYS.TAX_ID_MERCHANTS);
      const keyPaymentAccounts = scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS);
      const keyPaymentMethods = scopedKey(STORAGE_KEYS.PAYMENT_METHODS);

      const stage1Keys = [
        keyCategories,
        keyLedger,
        keyDeletedIds,
        keyCurrentUser,
        keyMembers,
        keyAliasMap,
        keyHasJoined,
        keyInviteCode,
        keyLedgers,
        keyDeviceBound,
        keyUserRole,
        keyLastBackup,
        keyAutoBackup,
        keyRecentMerchants,
        keyRecentMemoTags,
        keyDismissedMemoTags,
        keyTaxIdMerchants,
        keyPaymentAccounts,
        keyPaymentMethods,
      ];

      const [stage1Map, devId] = await Promise.all([
        multiGetAsMap(stage1Keys),
        getDeviceId(),
      ]);

      const savedLedgerStr = stage1Map[keyLedger];
      let parsedSavedLedger: Ledger | null = null;
      let parsedLedgerId: string | null = null;
      if (savedLedgerStr) {
        try {
          const parsed = JSON.parse(savedLedgerStr);
          if (parsed && typeof parsed === 'object') {
            parsedSavedLedger = parsed as Ledger;
            parsedLedgerId = parsed.id || null;
          }
        } catch {}
      }

      // 階段 2：依帳本 ID 並行讀取帳本專屬交易、成員、帳戶、週期規則與預算快取
      const keyScopedDeletedIds = parsedLedgerId ? `${STORAGE_KEYS.DELETED_TX_IDS}_${parsedLedgerId}` : '';
      const keyScopedTx = parsedLedgerId ? `${LEGACY_GLOBAL_TRANSACTIONS_KEY}_${parsedLedgerId}` : '';
      const keyScopedUser = parsedLedgerId ? `${STORAGE_KEYS.CURRENT_USER}_${parsedLedgerId}` : '';
      const keyScopedMembers = parsedLedgerId ? `${STORAGE_KEYS.MEMBERS}_${parsedLedgerId}` : '';
      const keyScopedAccounts = parsedLedgerId ? `${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${parsedLedgerId}` : '';
      const keyScopedMethods = parsedLedgerId ? `${STORAGE_KEYS.PAYMENT_METHODS}_${parsedLedgerId}` : '';
      const keyScopedRecurring = parsedLedgerId ? `${STORAGE_KEYS.RECURRING_RULES}_${parsedLedgerId}` : '';
      const keyScopedDevices = parsedLedgerId ? `${STORAGE_KEYS.MEMBER_DEVICES}_${parsedLedgerId}` : '';
      const keyScopedBudget = parsedLedgerId ? `${STORAGE_KEYS.BUDGET}_${parsedLedgerId}` : '';
      const keyScopedBudgetVisible = parsedLedgerId ? `@family_ledger_budget_visible_${parsedLedgerId}` : '';

      const stage2Keys = [
        LEGACY_GLOBAL_TRANSACTIONS_KEY,
        keyScopedDeletedIds,
        keyScopedTx,
        keyScopedUser,
        keyScopedMembers,
        keyScopedAccounts,
        keyScopedMethods,
        keyScopedRecurring,
        keyScopedDevices,
        keyScopedBudget,
        keyScopedBudgetVisible,
      ].filter(Boolean);

      const stage2Map = await multiGetAsMap(stage2Keys);

      // 純記憶體整理所有狀態，避免分段觸發 React 重繪造成閃跳
      const bgWrites: Promise<unknown>[] = [];
      let nextCategories: Category[] | null = null;
      let nextCategoryAliasMap: Record<string, string> | null = null;
      let nextLedgersList: Ledger[] | null = null;
      let prependSavedLedgerToList: Ledger | null = null;
      let nextCurrentLedger: Ledger | null = null;
      let nextTransactions: Transaction[] | null = null;
      let nextCurrentUser: Profile | null = null;
      let nextMembers: Profile[] | null = null;
      let nextRawMembers: Profile[] | null = null;
      let nextAliasMap: Record<string, Profile> | null = null;
      let nextInviteCode: string | null = null;
      let nextHasJoinedLedger: boolean | null = null;
      let nextDeviceBound = false;
      let nextUserRole: 'owner' | 'member' | null = null;
      let nextLastBackupAt: string | null = null;
      let nextAutoBackupEnabled: boolean | null = null;
      let nextAutoBackupInterval: 7 | 14 | 30 | null = null;
      let nextRecentMerchants: string[] | null = null;
      let nextRecentMemoTags: string[] | null = null;
      let nextDismissedMemoTags: string[] | null = null;
      let nextTaxIdMerchantMap: Record<string, string> | null = null;
      let nextPaymentAccounts: PaymentAccount[] | null = null;
      let nextPaymentMethods: CustomPaymentMethod[] | null = null;
      let nextRecurringRules: RecurringRule[] | null = null;
      let nextMemberDevices: MemberDevice[] | null = null;

      // 1. 分類快取
      const savedCategories = stage1Map[keyCategories];
      let activeCategories = DEFAULT_CATEGORIES;
      if (savedCategories) {
        try {
          const parsed = JSON.parse(savedCategories);
          if (Array.isArray(parsed) && parsed.length > 0) {
            if (!parsed.some((c: any) => c.type === 'expense' && (c.name === '金融稅保' || c.name.includes('金融') || c.name.includes('稅保') || c.name.includes('保險') || c.name.includes('手續')))) {
              const financeCat = DEFAULT_CATEGORIES.find(c => c.name === '金融稅保');
              if (financeCat) parsed.push(financeCat);
            }
            if (!parsed.some((c: any) => c.type === 'expense' && (c.name === '人情其他' || c.name.includes('人情') || c.name.includes('其他')))) {
              const socialCat = DEFAULT_CATEGORIES.find(c => c.name === '人情其他');
              if (socialCat) parsed.push(socialCat);
            }
            if (!parsed.some((c: any) => c.type === 'income' && (c.name.includes('零用') || c.name === '零用錢'))) {
              const allowanceCat = DEFAULT_CATEGORIES.find(c => c.name === '零用錢');
              if (allowanceCat) parsed.push(allowanceCat);
            }
            if (!parsed.some((c: any) => c.type === 'income' && (c.name === '獎金回饋' || c.name.includes('獎金') || c.name.includes('回饋')))) {
              const bonusCat = DEFAULT_CATEGORIES.find(c => c.name === '獎金回饋');
              if (bonusCat) parsed.push(bonusCat);
            }
            const { categories: cleanParsed, aliasMap: parsedAliasMap } = deduplicateCategories(parsed);
            activeCategories = cleanParsed;
            nextCategories = cleanParsed;
            nextCategoryAliasMap = parsedAliasMap;
          }
        } catch {}
      }

      // 2. 已刪除交易黑名單
      const deletedRawList = [
        stage1Map[keyDeletedIds],
        keyScopedDeletedIds ? stage2Map[keyScopedDeletedIds] : null,
      ];
      for (const savedDeleted of deletedRawList) {
        if (!savedDeleted) continue;
        try {
          const arr = JSON.parse(savedDeleted);
          if (Array.isArray(arr)) {
            arr.forEach((id: string) => {
              deletedTxIdsRef.current.add(id);
            });
          }
        } catch {}
      }

      // 3. 交易明細快取（帳本專屬鍵優先，否則回退全域舊鍵）
      const scopedTxStr = keyScopedTx ? stage2Map[keyScopedTx] : null;
      const savedTx = scopedTxStr || stage2Map[LEGACY_GLOBAL_TRANSACTIONS_KEY];
      if (parsedLedgerId && scopedTxStr) {
        bgWrites.push(AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.TRANSACTIONS)).catch(() => {}));
      }
      if (savedTx) {
        const parsedRaw = JSON.parse(savedTx);
        const parsed =
          Array.isArray(parsedRaw) &&
          (parsedLedgerId === SWEETHOME_LEDGER_ID || parsedRaw.some((t: any) => t?.ledger_id === SWEETHOME_LEDGER_ID))
            ? upgradeLegacyDemoTransactions(parsedRaw)
            : parsedRaw;
        const validTx = parsed
          .filter((t: any) => isValidUUID(t.id) && isValidUUID(t.ledger_id))
          .map((t: any) => {
            const matchedCat =
              activeCategories.find((c: any) => c.id === t.category_id) ||
              DEFAULT_CATEGORIES.find(c => c.id === t.category_id) ||
              (t.category_id && KNOWN_CATEGORY_UUIDS[t.category_id]
                ? {
                    id: t.category_id,
                    name: KNOWN_CATEGORY_UUIDS[t.category_id].name || '其他',
                    icon: KNOWN_CATEGORY_UUIDS[t.category_id].icon || '📝',
                    color: KNOWN_CATEGORY_UUIDS[t.category_id].color || '#6B7280',
                    type: KNOWN_CATEGORY_UUIDS[t.category_id].type || 'expense',
                    sort_order: 99,
                  }
                : null) ||
              t.category;
            let parsedMerchant = t.merchant;
            let parsedNote = t.note;
            if (t.type !== 'memo' && !parsedMerchant && t.note) {
              const extracted = extractLegacyBracketMerchant(parsedMerchant, t.note);
              parsedMerchant = extracted.merchant;
              parsedNote = extracted.note;
            }
            const decodedLocalMemo = decodeMemoMerchantTag(parsedMerchant);
            const isDemoRelayLegacy = t.id === 'ee400000-0000-4000-8000-000000000036' && !decodedLocalMemo.isMemo;
            const restoredRelay = decodedLocalMemo.isMemo
              ? Boolean(decodedLocalMemo.isRelay)
              : (t.reminder_relay !== undefined ? Boolean(t.reminder_relay) : isDemoRelayLegacy);
            const restoredRelayOffset = decodedLocalMemo.isMemo
              ? decodedLocalMemo.relayOffsetDays
              : (t.reminder_relay_offset !== undefined && t.reminder_relay_offset !== null && Number.isFinite(t.reminder_relay_offset)
                  ? Math.trunc(t.reminder_relay_offset)
                  : undefined);
            return {
              ...t,
              type: decodedLocalMemo.isMemo ? 'memo' : t.type,
              reminder_date: decodedLocalMemo.reminderDate || t.reminder_date,
              reminder_calendar: decodedLocalMemo.reminderCalendar || t.reminder_calendar,
              reminder_repeat: decodedLocalMemo.reminderRepeat || t.reminder_repeat,
              reminder_relay: restoredRelay,
              reminder_relay_offset: restoredRelay ? restoredRelayOffset : undefined,
              completed_by: decodedLocalMemo.completedBy || t.completed_by,
              is_pinned: t.is_pinned !== undefined ? Boolean(t.is_pinned) : Boolean(decodedLocalMemo.isPinned),
              merchant: parsedMerchant || t.merchant || undefined,
              note: parsedNote || '',
              category: matchedCat || t.category,
            };
          });
        if (validTx.length > 0) nextTransactions = validTx;
      }

      // 4. 當前使用者與家庭成員快取
      const perLedgerUser = keyScopedUser ? stage2Map[keyScopedUser] : null;
      const savedUserStr = stage1Map[keyCurrentUser];
      const savedUser = perLedgerUser || savedUserStr;
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        if (isValidUUID(parsed.id)) {
          nextCurrentUser = parsed;
        } else {
          bgWrites.push(AsyncStorage.removeItem(keyCurrentUser).catch(() => {}));
        }
      }

      if (isDemoLedgerId(parsedLedgerId)) {
        const perLedgerMembersStr = keyScopedMembers ? stage2Map[keyScopedMembers] : null;
        const globalMembersStr = stage1Map[keyMembers];
        let rawParsed: any[] = [];
        try {
          if (perLedgerMembersStr) {
            const p = JSON.parse(perLedgerMembersStr);
            if (Array.isArray(p)) rawParsed = p;
          } else if (globalMembersStr) {
            const p = JSON.parse(globalMembersStr);
            if (Array.isArray(p)) rawParsed = p;
          }
        } catch {}
        const sanitizedDemoMembers = sanitizeSweethomeMembers(rawParsed);
        nextMembers = sanitizedDemoMembers;
        if (
          rawParsed.length !== SWEETHOME_MEMBERS.length ||
          rawParsed.some((m: any) => !m || !SWEETHOME_MEMBERS.some(sm => sm.id === m.id))
        ) {
          if (parsedLedgerId) {
            bgWrites.push(AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${parsedLedgerId}`, JSON.stringify(sanitizedDemoMembers)).catch(() => {}));
          }
          bgWrites.push(AsyncStorage.setItem(keyMembers, JSON.stringify(sanitizedDemoMembers)).catch(() => {}));
        }
      } else {
        const savedMembers = stage1Map[keyMembers];
        if (savedMembers) {
          const parsed = JSON.parse(savedMembers);
          const validMembers = parsed.filter((m: any) => isValidUUID(m.id));
          if (validMembers.length > 0) {
            nextMembers = validMembers;
          } else {
            bgWrites.push(AsyncStorage.removeItem(keyMembers).catch(() => {}));
          }
        }
      }

      const savedAlias = stage1Map[keyAliasMap];
      if (savedAlias) {
        try {
          nextAliasMap = JSON.parse(savedAlias);
        } catch {}
      }

      const savedHasJoined = stage1Map[keyHasJoined];
      const savedCode = stage1Map[keyInviteCode];
      if (savedCode) nextInviteCode = savedCode;

      const savedLedgersStr = stage1Map[keyLedgers];
      if (savedLedgersStr) {
        try {
          const parsedList = JSON.parse(savedLedgersStr);
          if (Array.isArray(parsedList) && parsedList.length > 0) {
            nextLedgersList = parsedList;
          }
        } catch {}
      }

      if (parsedSavedLedger && isValidUUID(parsedSavedLedger.id) && !isDemoLedgerId(parsedSavedLedger.id)) {
        if (nextLedgersList) {
          if (!nextLedgersList.some(l => l.id === parsedSavedLedger!.id)) {
            nextLedgersList = [parsedSavedLedger, ...nextLedgersList];
          }
        } else {
          prependSavedLedgerToList = parsedSavedLedger;
        }
        nextCurrentLedger = parsedSavedLedger;
        nextHasJoinedLedger = true;
        if (savedHasJoined !== 'true') {
          bgWrites.push(AsyncStorage.setItem(keyHasJoined, 'true').catch(() => {}));
        }
      }

      // 本機快取黃金絕對鎖定 (Local-First Absolute Lock)：
      // 只要本機存有真實帳本、已加入標記、邀請碼或使用者身分紀錄，100% 鎖死為已加入狀態
      if (savedLedgerStr || savedHasJoined === 'true' || savedCode || savedUserStr) {
        hasCachedJoined = true;
        nextHasJoinedLedger = true;
      } else {
        // 僅在「完全無任何帳本快取、身分紀錄與邀請碼」的全新冷啟動時，才顯示初始歡迎畫面
        hasCachedJoined = false;
        nextHasJoinedLedger = false;
        if (isCustomSupabaseBackend()) {
          nextTransactions = [];
          nextMembers = [];
          nextRawMembers = [];
          nextAliasMap = {};
          nextLedgersList = [];
          prependSavedLedgerToList = null;
          nextInviteCode = '';
          nextCurrentLedger = {
            id: '',
            name: '尚未建立帳本',
            currency: 'TWD',
            created_by: '',
            created_at: '',
          };
          nextCurrentUser = {
            id: '',
            display_name: '新成員',
            avatar_url: '👤',
            role: 'member',
          } as Profile;
        }
      }

      // 5. 裝置綁定、角色、備份與自學習快取
      if (stage1Map[keyDeviceBound] === 'true') nextDeviceBound = true;

      const savedRole = stage1Map[keyUserRole];
      if (savedRole === 'owner' || savedRole === 'member') {
        nextUserRole = savedRole as 'owner' | 'member';
      }

      bgWrites.push(AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.ADMIN_PIN)).catch(() => {}));

      const savedLastBackup = stage1Map[keyLastBackup];
      if (savedLastBackup) nextLastBackupAt = savedLastBackup;

      const savedAutoBackup = stage1Map[keyAutoBackup];
      if (savedAutoBackup) {
        try {
          const parsed = JSON.parse(savedAutoBackup);
          if (typeof parsed.enabled === 'boolean') nextAutoBackupEnabled = parsed.enabled;
          if ([7, 14, 30].includes(parsed.intervalDays)) nextAutoBackupInterval = parsed.intervalDays;
        } catch {}
      }

      const savedRecentMerchants = stage1Map[keyRecentMerchants];
      if (savedRecentMerchants) {
        try {
          const parsed = JSON.parse(savedRecentMerchants);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const cleaned = parsed.filter(isValidMerchantName);
            nextRecentMerchants = cleaned;
            if (cleaned.length !== parsed.length) {
              bgWrites.push(AsyncStorage.setItem(keyRecentMerchants, JSON.stringify(cleaned)).catch(() => {}));
            }
          }
        } catch {}
      }

      const savedRecentMemoTags = stage1Map[keyRecentMemoTags];
      if (savedRecentMemoTags) {
        try {
          const parsed = JSON.parse(savedRecentMemoTags);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const cleaned = parsed.filter(t => typeof t === 'string' && !isMemoActionTag(t));
            nextRecentMemoTags = cleaned;
            if (cleaned.length !== parsed.length) {
              bgWrites.push(AsyncStorage.setItem(keyRecentMemoTags, JSON.stringify(cleaned)).catch(() => {}));
            }
          }
        } catch {}
      }

      const savedDismissedMemoTags = stage1Map[keyDismissedMemoTags];
      if (savedDismissedMemoTags) {
        try {
          const parsed = JSON.parse(savedDismissedMemoTags);
          if (Array.isArray(parsed) && parsed.length > 0) {
            nextDismissedMemoTags = parsed;
            dismissedMemoTagsRef.current = new Set(parsed.map((t: string) => (t || '').trim().toLowerCase()));
          }
        } catch {}
      }

      const savedTaxIdMerchants = stage1Map[keyTaxIdMerchants];
      if (savedTaxIdMerchants) {
        try {
          const parsed = JSON.parse(savedTaxIdMerchants);
          if (parsed && typeof parsed === 'object') {
            nextTaxIdMerchantMap = parsed;
          }
        } catch {}
      }

      // 6. 付款帳戶、付款方式、週期規則與成員裝置（嚴格依帳本隔離）
      const ledgerId = parsedLedgerId;
      const savedAccounts =
        (keyScopedAccounts ? stage2Map[keyScopedAccounts] : null) ||
        (!isDemoLedgerId(ledgerId) ? stage1Map[keyPaymentAccounts] : null);
      if (savedAccounts) {
        try {
          const parsed = JSON.parse(savedAccounts);
          const matchingAccs = Array.isArray(parsed)
            ? (ledgerId ? parsed.filter((a: any) => a && a.ledger_id === ledgerId) : parsed)
            : [];
          if (matchingAccs.length > 0) {
            nextPaymentAccounts = matchingAccs;
          } else if (!ledgerId || ledgerId === SWEETHOME_LEDGER_ID) {
            nextPaymentAccounts = SWEETHOME_ACCOUNTS;
          }
        } catch {}
      } else if ((!ledgerId && !isCustomSupabaseBackend()) || ledgerId === SWEETHOME_LEDGER_ID) {
        nextPaymentAccounts = SWEETHOME_ACCOUNTS;
      } else {
        nextPaymentAccounts = [];
      }

      const savedMethods = (keyScopedMethods ? stage2Map[keyScopedMethods] : null) || stage1Map[keyPaymentMethods];
      if (savedMethods) {
        try {
          const parsed = JSON.parse(savedMethods);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const merged = [...parsed];
            DEFAULT_PAYMENT_METHODS.forEach(defM => {
              if (!merged.some(m => m.id === defM.id)) {
                merged.push(defM);
              }
            });
            nextPaymentMethods = merged.map(m => m.id === 'cash' ? { ...m, is_enabled: true } : m);
          }
        } catch {}
      } else {
        nextPaymentMethods = DEFAULT_PAYMENT_METHODS;
      }

      const savedRecurringStr = keyScopedRecurring ? stage2Map[keyScopedRecurring] : null;
      if (savedRecurringStr) {
        try {
          const parsed = JSON.parse(savedRecurringStr);
          if (Array.isArray(parsed)) {
            let validRules = parsed.filter((r: any) => r.ledger_id === ledgerId);
            if (ledgerId === SWEETHOME_LEDGER_ID && !validRules.some((r: any) => r.is_installment)) {
              validRules = getSweethomeRecurringRules();
              bgWrites.push(AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(validRules)).catch(() => {}));
            }
            nextRecurringRules = validRules;
          }
        } catch {}
      } else if ((ledgerId === DEMO_LEDGER_ID || !ledgerId) && !isCustomSupabaseBackend()) {
        nextRecurringRules = DEMO_RECURRING_RULES;
      } else if (ledgerId === SWEETHOME_LEDGER_ID && !isCustomSupabaseBackend()) {
        const freshDemoRules = getSweethomeRecurringRules();
        nextRecurringRules = freshDemoRules;
        bgWrites.push(AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(freshDemoRules)).catch(() => {}));
      } else {
        nextRecurringRules = [];
      }
      bgWrites.push(AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.RECURRING_RULES)).catch(() => {}));

      const savedDevicesStr = keyScopedDevices ? stage2Map[keyScopedDevices] : null;
      if (savedDevicesStr) {
        try {
          const parsed = JSON.parse(savedDevicesStr);
          if (Array.isArray(parsed)) nextMemberDevices = parsed;
        } catch {}
      }

      // 7. 單一同步區塊集中提交所有本機快取狀態，最後再開啟 isLocalHydrated 閘門
      setActiveEndpoint(nextActiveEndpoint);
      if (nextCategories) setCategories(nextCategories);
      if (nextCategoryAliasMap) setCategoryAliasMap(nextCategoryAliasMap);
      if (nextLedgersList !== null) {
        setLedgers(
          nextLedgersList.map((l) => {
            const cleanName = normalizeDemoLedgerName(l.id, l.name);
            return cleanName === l.name ? l : { ...l, name: cleanName };
          })
        );
      } else if (prependSavedLedgerToList) {
        const cleanPrependName = normalizeDemoLedgerName(prependSavedLedgerToList.id, prependSavedLedgerToList.name);
        const targetLedger = cleanPrependName === prependSavedLedgerToList.name
          ? prependSavedLedgerToList
          : { ...prependSavedLedgerToList, name: cleanPrependName };
        setLedgers(prev => (prev.some(l => l.id === targetLedger.id) ? prev : [targetLedger, ...prev]));
      }
      if (nextCurrentLedger !== null) {
        const cleanCurrentName = normalizeDemoLedgerName(nextCurrentLedger.id, nextCurrentLedger.name);
        setCurrentLedger(
          cleanCurrentName === nextCurrentLedger.name
            ? nextCurrentLedger
            : { ...nextCurrentLedger, name: cleanCurrentName }
        );
      }
      if (nextTransactions !== null) setTransactions(nextTransactions);
      if (nextCurrentUser !== null) setCurrentUser(nextCurrentUser);
      if (nextMembers !== null) setMembers(nextMembers);
      if (nextRawMembers !== null) setRawMembers(nextRawMembers);
      if (nextAliasMap !== null) setMemberAliasMap(nextAliasMap);
      if (nextInviteCode !== null) setInviteCode(nextInviteCode);
      if (nextHasJoinedLedger !== null) setHasJoinedLedger(nextHasJoinedLedger);
      if (nextDeviceBound) setIsDeviceBound(true);
      if (nextUserRole !== null) setUserRole(nextUserRole);
      if (nextLastBackupAt !== null) setLastBackupAt(nextLastBackupAt);
      if (nextAutoBackupEnabled !== null) setAutoBackupEnabled(nextAutoBackupEnabled);
      if (nextAutoBackupInterval !== null) setAutoBackupInterval(nextAutoBackupInterval);
      if (nextRecentMerchants !== null) setRecentMerchants(nextRecentMerchants);
      if (nextRecentMemoTags !== null) setRecentMemoTags(nextRecentMemoTags);
      if (nextDismissedMemoTags !== null) setDismissedMemoTags(nextDismissedMemoTags);
      if (nextTaxIdMerchantMap !== null) setTaxIdMerchantMap(nextTaxIdMerchantMap);
      if (nextPaymentAccounts !== null) setPaymentAccounts(nextPaymentAccounts);
      if (nextPaymentMethods !== null) setPaymentMethods(nextPaymentMethods);
      if (nextRecurringRules !== null) setRecurringRules(nextRecurringRules);
      setCurrentDeviceId(devId);
      if (nextMemberDevices !== null) setMemberDevices(nextMemberDevices);
      if (parsedLedgerId) {
        hydrateBudgetCacheFromRaw(
          parsedLedgerId,
          keyScopedBudget ? (stage2Map[keyScopedBudget] ?? null) : null,
          keyScopedBudgetVisible ? (stage2Map[keyScopedBudgetVisible] ?? null) : null
        );
      }
      setIsLocalHydrated(true);

      if (bgWrites.length > 0) {
        Promise.all(bgWrites).catch(() => {});
      }

      // 全自動背景連線同步財政部最新統一發票開獎號碼庫並即時重新對獎
      syncLotteryDrawsAsync()
        .then(() => {
          setTransactions(prev => prev.map(hydrateTransactionWithInvoice));
        })
        .catch(() => {});
    } catch (err) {
      console.warn('載入本地記帳快取失敗:', err);
    } finally {
      setIsLocalHydrated(true);
    }
    return hasCachedJoined;
  };

  useEffect(() => {
    loadLocalCacheInternal();
  }, []);

  // 輔助函式：建立 Realtime WebSocket 訂閱
  const setupRealtimeSubscription = (ledgerId: string) => {
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
    }

    const channel = supabase
      .channel(`ledger-${ledgerId}-realtime`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'transactions',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        (payload) => {
          const newRow = payload.new as any;
          if (!newRow) return;
          if (isDemoLedgerId(ledgerId) && !isDemoPublicVisitorMemo(newRow)) return;

          // 若此 ID 先前曾存在於本機刪除快取，由於雲端已確認寫入新交易/還原紀錄，解除本機刪除標記
          if (deletedTxIdsRef.current.has(newRow.id)) {
            deletedTxIdsRef.current.delete(newRow.id);
            const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${ledgerId}`;
            AsyncStorage.getItem(deletedKey)
              .then((raw) => {
                if (!raw) return;
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.includes(newRow.id)) {
                  AsyncStorage.setItem(deletedKey, JSON.stringify(parsed.filter((x: string) => x !== newRow.id))).catch(() => {});
                }
              })
              .catch(() => {});
          }
          let { merchant: parsedMerchant, note: parsedNote } = extractLegacyBracketMerchant(
            newRow.merchant,
            newRow.note
          );

          let reminderDate: string | undefined = undefined;
          let reminderCalendar: CalendarSystem | undefined = newRow.reminder_calendar;
          let reminderRepeat: MemoRepeatFrequency | undefined = newRow.reminder_repeat;
          let completedBy: string | undefined = newRow.completed_by;
          let resolvedType: TransactionType = newRow.type;

          let isPinned = Boolean(newRow.is_pinned);
          let reminderRelay = newRow.reminder_relay !== undefined ? Boolean(newRow.reminder_relay) : false;
          let reminderRelayOffset: number | undefined =
            newRow.reminder_relay_offset !== undefined && newRow.reminder_relay_offset !== null && Number.isFinite(newRow.reminder_relay_offset)
              ? Math.trunc(newRow.reminder_relay_offset)
              : undefined;

          const decodedMemo = decodeMemoMerchantTag(parsedMerchant);
          if (decodedMemo.isMemo) {
            resolvedType = 'memo';
            reminderDate = decodedMemo.reminderDate;
            reminderCalendar = decodedMemo.reminderCalendar;
            reminderRepeat = decodedMemo.reminderRepeat;
            reminderRelay = Boolean(decodedMemo.isRelay);
            reminderRelayOffset = decodedMemo.relayOffsetDays;
            if (decodedMemo.completedBy) completedBy = decodedMemo.completedBy;
            if (decodedMemo.isPinned) isPinned = true;
          } else if (newRow.type === 'memo' || (newRow.type === 'transfer' && Number(newRow.amount) === 0)) {
            resolvedType = 'memo';
            parsedNote = newRow.note;
            if (newRow.id === 'ee400000-0000-4000-8000-000000000036') {
              reminderRelay = true;
              reminderRelayOffset = undefined;
            }
          } else if (
            parsedMerchant &&
            shouldRecordMerchantToHistory(parsedMerchant, { note: parsedNote || newRow.note })
          ) {
            recordMerchant(parsedMerchant);
          }

          if (resolvedType === 'memo' && newRow.note) {
            const memoTag = extractMemoTag(newRow.note);
            if (memoTag) recordMemoTag(memoTag);
          }

          setTransactions((prev) => {
            if (prev.some((t) => t.id === newRow.id)) return prev;
            const canonicalPayer = getMemberById(newRow.paid_by);
            const item: Transaction = hydrateTransactionWithInvoice({
              ...newRow,
              type: resolvedType,
              reminder_date: reminderDate || newRow.reminder_date,
              reminder_calendar: reminderCalendar || newRow.reminder_calendar,
              reminder_repeat: reminderRepeat || newRow.reminder_repeat,
              reminder_target: newRow.reminder_target || 'family',
              reminder_relay: reminderRelay,
              reminder_relay_offset: reminderRelay ? reminderRelayOffset : undefined,
              completed_by: completedBy || newRow.completed_by,
              is_pinned: isPinned,
              merchant: parsedMerchant || newRow.merchant || undefined,
              note: parsedNote || '',
              amount: resolvedType === 'memo' ? 0 : Number(newRow.amount),
              paid_by: canonicalPayer?.id || newRow.paid_by,
              payer_profile: canonicalPayer || newRow.payer_profile,
              category: getCategoryById(newRow.category_id, newRow.category),
            });
            const updated = upsertAndSortTransactionsByDate(prev, item, 'insert');
            transactionsRef.current = updated;
            inMemoryLedgerTxCacheRef.current.set(ledgerId, updated);
            persistTransactionsCache(updated, ledgerId);
            return updated;
          });
          touchLedgerLastVisited(ledgerId, [newRow.created_at, newRow.transacted_at]).catch(() => {});

          // 若這筆記帳/記事由其他裝置寫入，觸發即時通知泡泡
          const myId = currentUserRef.current?.id;
          const isFromOther = !myId || (newRow.creator_id && newRow.creator_id !== myId);
          if (isFromOther && shouldShowToast(newRow.id, 'insert')) {
            const actor = getMemberById(newRow.paid_by) || getMemberById(newRow.creator_id);
            const actorName = actor?.display_name || '家人';
            const actorAvatar = actor?.avatar_url || '👤';

            if (resolvedType === 'memo') {
              const memoData = parseMemoNote(parsedNote);
              const effectiveTarget = newRow.reminder_target || decodedMemo.reminderTarget || 'family';
              const isImportantMemo =
                effectiveTarget !== 'personal' &&
                (isGroupOrderMemo(memoData.title, parsedNote) ||
                  Boolean(isPinned) ||
                  Boolean(reminderDate || newRow.reminder_date));

              // 僅針對重要記事（六大互動看板、置頂記事、或有設定到期提醒）彈出頂部泡泡，一般隨手記事保持安靜不打擾
              if (isImportantMemo) {
                const insertOrderMode = isGroupOrderMemo(memoData.title, parsedNote)
                  ? detectCollaborativeOrderMode(memoData.title, parsedNote)
                  : null;
                if (insertOrderMode === 'notice') {
                  const noticeInfo = parseNoticeBoardSummary(parsedNote, memoData.title);
                  const ackStatus = resolveNoticeAckStatus({
                    tx: {
                      paid_by: newRow.paid_by,
                      creator_id: newRow.creator_id,
                      is_settled: Boolean(newRow.is_settled),
                    },
                    notice: noticeInfo,
                    members: membersRef.current || members,
                    currentUser: currentUserRef.current,
                  });
                  if (ackStatus.isCurrentUserTarget && shouldPushFamilyNotice(noticeInfo)) {
                    const snippet = (noticeInfo.bodyText || memoData.cleanContent || '快來查看家庭留言').replace(/\s+/g, ' ').trim();
                    setLiveToast({
                      id: `insert-notice-${newRow.id}-${Date.now()}`,
                      type: 'insert',
                      actorName,
                      avatar: '🚨',
                      title: `🚨 ${actorName} 發佈重要家庭留言！`,
                      message: snippet.length > 60 ? `${snippet.slice(0, 60)}…` : snippet,
                      createdAt: Date.now(),
                    });
                  }
                } else {
                  setLiveToast({
                    id: `insert-memo-${newRow.id}-${Date.now()}`,
                    type: 'insert',
                    actorName,
                    avatar: memoData.icon || actorAvatar,
                    title: `📝 ${actorName} 留了一則生活記事！`,
                    message: `[${memoData.title}] ${memoData.cleanContent}`,
                    createdAt: Date.now(),
                  });
                }
              }
            } else {
              const cat = getCategoryById(newRow.category_id);
              const isIncome = newRow.type === 'income';
              const amountStr = Number(newRow.amount).toLocaleString();
              const cleanNote = stripInvoiceTag(parsedNote || '');
              const displayDetail = [parsedMerchant ? `[${parsedMerchant}]` : '', cleanNote].filter(Boolean).join(' ');
              const dateTag = formatCrossDayToastDateTag(newRow.transacted_at);

              setLiveToast({
                id: `insert-${newRow.id}-${Date.now()}`,
                type: 'insert',
                actorName,
                avatar: actorAvatar,
                title: dateTag ? `🎉 ${actorName} 補記了一筆 (${dateTag})！` : `🎉 ${actorName} 剛記了一筆！`,
                message: `${cat.icon} ${cat.name} ${isIncome ? '+' : '-'}NT$ ${amountStr}${displayDetail ? ` (${displayDetail})` : ''}`,
                amount: Number(newRow.amount),
                createdAt: Date.now(),
              });
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'transactions',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        (payload) => {
          const updatedRow = payload.new as any;
          if (!updatedRow) return;
          if (isDemoLedgerId(ledgerId) && !isDemoPublicVisitorMemo(updatedRow)) return;
          let { merchant: parsedMerchant, note: parsedNote } = extractLegacyBracketMerchant(
            updatedRow.merchant,
            updatedRow.note
          );

          let reminderDate: string | undefined = undefined;
          let reminderCalendar: CalendarSystem | undefined = updatedRow.reminder_calendar;
          let reminderRepeat: MemoRepeatFrequency | undefined = updatedRow.reminder_repeat;
          let completedBy: string | undefined = updatedRow.completed_by;
          let resolvedType: TransactionType = updatedRow.type;

          let isPinned = updatedRow.is_pinned !== undefined ? Boolean(updatedRow.is_pinned) : undefined;
          let reminderRelay: boolean | undefined = updatedRow.reminder_relay !== undefined ? Boolean(updatedRow.reminder_relay) : undefined;
          let reminderRelayOffset: number | undefined = updatedRow.reminder_relay_offset;

          const decodedMemo = decodeMemoMerchantTag(parsedMerchant);
          if (decodedMemo.isMemo) {
            resolvedType = 'memo';
            reminderDate = decodedMemo.reminderDate;
            reminderCalendar = decodedMemo.reminderCalendar;
            reminderRepeat = decodedMemo.reminderRepeat;
            reminderRelay = Boolean(decodedMemo.isRelay);
            reminderRelayOffset = decodedMemo.relayOffsetDays;
            if (decodedMemo.completedBy) completedBy = decodedMemo.completedBy;
            if (decodedMemo.isPinned !== undefined) isPinned = decodedMemo.isPinned;
          } else if (updatedRow.type === 'memo' || (updatedRow.type === 'transfer' && Number(updatedRow.amount) === 0)) {
            resolvedType = 'memo';
            parsedNote = updatedRow.note;
            if (updatedRow.id === 'ee400000-0000-4000-8000-000000000036') {
              reminderRelay = true;
              reminderRelayOffset = undefined;
            }
          } else if (
            parsedMerchant &&
            shouldRecordMerchantToHistory(parsedMerchant, { note: parsedNote || updatedRow.note })
          ) {
            recordMerchant(parsedMerchant);
          }

          if (resolvedType === 'memo' && updatedRow.note) {
            const memoTag = extractMemoTag(updatedRow.note);
            if (memoTag) recordMemoTag(memoTag);
          }

          const prevTx = transactionsRef.current.find((t) => t.id === updatedRow.id);
          setTransactions((prev) => {
            const existingTx = prev.find((t) => t.id === updatedRow.id);
            const canonicalPayer = getMemberById(updatedRow.paid_by);
            const nextItem: Transaction = hydrateTransactionWithInvoice({
              ...stripNoteDerivedInvoiceFieldsForRealtime(existingTx, updatedRow),
              ...updatedRow,
              type: resolvedType,
              reminder_date: decodedMemo.isMemo ? decodedMemo.reminderDate : (reminderDate !== undefined ? reminderDate : existingTx?.reminder_date),
              reminder_calendar: decodedMemo.isMemo ? decodedMemo.reminderCalendar : (reminderCalendar !== undefined ? reminderCalendar : existingTx?.reminder_calendar),
              reminder_repeat: decodedMemo.isMemo ? decodedMemo.reminderRepeat : (reminderRepeat !== undefined ? reminderRepeat : existingTx?.reminder_repeat),
              reminder_target: updatedRow.reminder_target || existingTx?.reminder_target || 'family',
              reminder_relay: reminderRelay !== undefined ? reminderRelay : Boolean(existingTx?.reminder_relay),
              reminder_relay_offset: decodedMemo.isMemo
                ? (reminderRelay ? reminderRelayOffset : undefined)
                : (reminderRelayOffset !== undefined ? (reminderRelay ? reminderRelayOffset : undefined) : existingTx?.reminder_relay_offset),
              completed_by: updatedRow.is_settled ? (completedBy || existingTx?.completed_by) : undefined,
              is_pinned: isPinned !== undefined ? isPinned : Boolean(existingTx?.is_pinned),
              merchant: resolveRealtimeUpdatedMerchant(parsedMerchant, updatedRow, existingTx?.merchant),
              note: parsedNote || '',
              amount: resolvedType === 'memo' ? 0 : Number(updatedRow.amount),
              paid_by: canonicalPayer?.id || updatedRow.paid_by || existingTx?.paid_by,
              payer_profile: canonicalPayer || updatedRow.payer_profile || existingTx?.payer_profile,
              category: getCategoryById(updatedRow.category_id, updatedRow.category || existingTx?.category),
            });
            const updated = upsertAndSortTransactionsByDate(prev, nextItem, 'update');
            transactionsRef.current = updated;
            inMemoryLedgerTxCacheRef.current.set(ledgerId, updated);
            persistTransactionsCache(updated, ledgerId);
            return updated;
          });

          // 若更新由其他裝置發起，觸發即時通知泡泡
          const myId = currentUserRef.current?.id;
          const isMemo = resolvedType === 'memo' || prevTx?.type === 'memo';

          const recentUpdater = recentUpdatersRef.current.get(updatedRow.id);
          const isFreshUpdater = recentUpdater && (Date.now() - recentUpdater.timestamp < 15000);
          const effectiveUpdaterId = isFreshUpdater ? recentUpdater.updaterId : undefined;

          if (isMemo) {
            const wasSettledBefore = !!prevTx?.is_settled;
            const isSettledNow = !!updatedRow.is_settled;

            if (!wasSettledBefore && isSettledNow) {
              // 待辦打勾完成！
              const isLocalMutated = localMutatedTxIdsRef.current.has(updatedRow.id) && (Date.now() - (localMutatedTxIdsRef.current.get(updatedRow.id) || 0) < 15000);
              const completerId = completedBy || prevTx?.completed_by;
              const isFromOther = !isLocalMutated && (!myId || (completerId && completerId !== myId));
              const creatorId = updatedRow.creator_id || prevTx?.creator_id || updatedRow.paid_by || prevTx?.paid_by;
              const isCreator = Boolean(creatorId && myId && creatorId === myId);

              // 🎯 家人即時通知：僅通知該記事之紀錄者 (Creator)，其他家人不打擾
              if (isFromOther && isCreator && shouldShowToast(updatedRow.id, 'done')) {
                const completer = getMemberById(completerId);
                const completerName = completer?.display_name || '家人';
                const memoData = parseMemoNote(parsedNote || prevTx?.note);
                const completionNote = updatedRow.completion_note || prevTx?.completion_note;
                setLiveToast({
                  id: `complete-${updatedRow.id}-${Date.now()}`,
                  type: 'complete',
                  actorName: completerName,
                  avatar: '💌',
                  title: `💌 ${completerName} 已為您辦妥待辦！`,
                  message: completionNote
                    ? `「${memoData.title}」\n💬 貼心回報：${completionNote} 🥰`
                    : `已為您辦妥「${memoData.title}」囉！✨`,
                  createdAt: Date.now(),
                });

                // 🔔 手機端退回桌面或在後台時，才觸發本機系統下拉通知（開著 App 時專注顯示粉紫泡泡，不重複轟炸）
                if (Platform.OS !== 'web' && AppState.currentState !== 'active') {
                  Notifications.scheduleNotificationAsync({
                    content: {
                      title: `💌 ${completerName} 已為您辦妥待辦！`,
                      body: completionNote
                        ? `「${memoData.title}」\n💬 貼心回報：${completionNote} 🥰`
                        : `已為您辦妥「${memoData.title}」囉！✨`,
                      sound: 'default',
                      priority: Notifications.AndroidNotificationPriority.HIGH,
                    },
                    trigger: null,
                  }).catch(() => {});
                }
              }
            } else if (wasSettledBefore && !isSettledNow) {
              // 取消完成（重新開啟待辦）
              const isFromOther = !myId || (effectiveUpdaterId ? effectiveUpdaterId !== myId : (updatedRow.creator_id && updatedRow.creator_id !== myId));
              const effectiveTarget = updatedRow.reminder_target || prevTx?.reminder_target || decodedMemo.reminderTarget || 'family';
              const effectivePinnedNow = isPinned !== undefined ? isPinned : Boolean(prevTx?.is_pinned);
              const effectiveReminderNow = reminderDate !== undefined ? reminderDate : prevTx?.reminder_date;
              const memoData = parseMemoNote(parsedNote || prevTx?.note);
              const isImportantMemo =
                effectiveTarget !== 'personal' &&
                (isGroupOrderMemo(memoData.title, parsedNote || prevTx?.note) ||
                  Boolean(effectivePinnedNow) ||
                  Boolean(effectiveReminderNow));

              if (isFromOther && isImportantMemo && shouldShowToast(updatedRow.id, 'reopen')) {
                const actorName = (isFreshUpdater && recentUpdater.updaterName) || getMemberById(updatedRow.paid_by)?.display_name || getMemberById(updatedRow.creator_id)?.display_name || '家人';
                setLiveToast({
                  id: `reopen-${updatedRow.id}-${Date.now()}`,
                  type: 'update',
                  actorName,
                  avatar: '⚪',
                  title: `⚪ ${actorName} 重新開啟了待辦事項`,
                  message: `[${memoData.title}] ${memoData.cleanContent}`,
                  createdAt: Date.now(),
                });
              }
            } else {
              // 生活記事內容更新：僅重要記事（互動看板、置頂、到期提醒）彈出泡泡，一般記事靜默更新
              const isLocalMutated = localMutatedTxIdsRef.current.has(updatedRow.id) && (Date.now() - (localMutatedTxIdsRef.current.get(updatedRow.id) || 0) < 15000);
              const isFromOther = !isLocalMutated && (!effectiveUpdaterId || effectiveUpdaterId !== myId);
              const effectiveTarget = updatedRow.reminder_target || prevTx?.reminder_target || decodedMemo.reminderTarget || 'family';
              const effectivePinnedNow = isPinned !== undefined ? isPinned : Boolean(prevTx?.is_pinned);
              const effectiveReminderNow = reminderDate !== undefined ? reminderDate : prevTx?.reminder_date;
              const memoNoteText = parsedNote || prevTx?.note || '';
              const memoData = parseMemoNote(memoNoteText);
              const groupSummary = computeGroupOrderSummary(memoNoteText, memoData.title);
              const isGroupOrder = isGroupOrderMemo(memoData.title, memoNoteText) || groupSummary.isGroupOrder;
              const isImportantMemo =
                effectiveTarget !== 'personal' &&
                (isGroupOrder ||
                  Boolean(effectivePinnedNow) ||
                  Boolean(effectiveReminderNow));

              // 🎯 方案 A：核取清單微進度過濾器
              // 若此筆更新「純粹僅為勾選/取消打勾品項」，僅即時同步畫面劃線與進度，雙方徹底靜默不彈泡泡打擾！
              const isChecklistToggleFresh = recentChecklistToggleTxIdsRef.current.has(updatedRow.id) &&
                (Date.now() - (recentChecklistToggleTxIdsRef.current.get(updatedRow.id) || 0) < 15000);
              const preBroadcastSnapshot = broadcastPreUpdatedNoteRef.current.get(updatedRow.id);
              const isMicroProgress = shouldSuppressMemoUpdateToast({
                prevNote: prevTx?.note,
                nextNote: parsedNote,
                isChecklistToggleFresh,
                preBroadcastSnapshot,
              });
              if (preBroadcastSnapshot && preBroadcastSnapshot.appliedNote === (parsedNote || '')) {
                broadcastPreUpdatedNoteRef.current.delete(updatedRow.id);
              }

              if (isFromOther && isImportantMemo && !isMicroProgress && shouldShowToast(updatedRow.id, 'update-memo')) {
                const actorName = (isFreshUpdater && recentUpdater.updaterName) || (effectiveUpdaterId ? getMemberById(effectiveUpdaterId)?.display_name : undefined) || '家人';
                setLiveToast({
                  id: `update-memo-${updatedRow.id}-${Date.now()}`,
                  type: 'update',
                  actorName,
                  avatar: memoData.icon || (isGroupOrder ? '🧋' : '📝'),
                  title: isGroupOrder ? `🧋 ${actorName} 更新了點餐開團` : `📝 ${actorName} 更新了生活記事`,
                  message: `[${memoData.title}] ${memoData.cleanContent}`,
                  createdAt: Date.now(),
                });
              }
            }
          } else {
            const isSilentSyncFresh = recentSilentSyncTxIdsRef.current.has(updatedRow.id) &&
              (Date.now() - (recentSilentSyncTxIdsRef.current.get(updatedRow.id) || 0) < 15000);
            const isFromOther = !myId || (effectiveUpdaterId ? effectiveUpdaterId !== myId : (updatedRow.creator_id && updatedRow.creator_id !== myId));
            if (isFromOther && !isSilentSyncFresh && shouldShowToast(updatedRow.id, 'update')) {
              const actorName = (isFreshUpdater && recentUpdater.updaterName) || getMemberById(updatedRow.paid_by)?.display_name || getMemberById(updatedRow.creator_id)?.display_name || '家人';
              const actorAvatar = (isFreshUpdater && recentUpdater.updaterAvatar) || getMemberById(updatedRow.paid_by)?.avatar_url || '✏️';
              const cat = getCategoryById(updatedRow.category_id);
              const isIncome = updatedRow.type === 'income';
              const amountStr = Number(updatedRow.amount).toLocaleString();
              const cleanNote = stripInvoiceTag(parsedNote || '');
              const displayDetail = [parsedMerchant ? `[${parsedMerchant}]` : '', cleanNote].filter(Boolean).join(' ');
              const dateTag = formatCrossDayToastDateTag(updatedRow.transacted_at || prevTx?.transacted_at);

              setLiveToast({
                id: `update-${updatedRow.id}-${Date.now()}`,
                type: 'update',
                actorName,
                avatar: actorAvatar,
                title: dateTag ? `✏️ ${actorName} 更新了帳目 (${dateTag})` : `✏️ ${actorName} 更新了帳目`,
                message: `${cat.icon} ${cat.name} ${isIncome ? '+' : '-'}NT$ ${amountStr}${displayDetail ? ` (${displayDetail})` : ''}`,
                amount: Number(updatedRow.amount),
                createdAt: Date.now(),
              });
            }
          }
        }
      )
      .on(
        'broadcast',
        { event: 'TX_UPDATED' },
        (payload: any) => {
          const data = payload?.payload;
          if (!data || !data.id || !data.updaterId) return;
          if (isDemoLedgerId(ledgerId) && !isDemoPublicVisitorMemo({ note: data.note, is_demo_public: Boolean(data.isDemoPublic) })) return;
          recentUpdatersRef.current.set(data.id, {
            updaterId: data.updaterId,
            updaterName: data.updaterName || '家人',
            updaterAvatar: data.updaterAvatar || '✏️',
            timestamp: Date.now(),
          });

          if (data.isChecklistToggle) {
            recentChecklistToggleTxIdsRef.current.set(data.id, Date.now());
          }
          if (data.silentSync) {
            recentSilentSyncTxIdsRef.current.set(data.id, Date.now());
          }

          const myId = currentUserRef.current?.id;
          const isFromOther = !myId || data.updaterId !== myId;
          if (!isFromOther) return;

          // 若附帶新 note，先保存修改前快照供隨後 postgres_changes 比對，再即刻同步更新本機 state (零延遲無縫刷新畫面與看板)
          if (data.note !== undefined) {
            const currentTarget = transactionsRef.current.find((t) => t.id === data.id);
            const nextNoteStr = data.note || '';
            if (currentTarget && (currentTarget.note || '') !== nextNoteStr) {
              const existingSnap = broadcastPreUpdatedNoteRef.current.get(data.id);
              const nowTs = Date.now();
              if (existingSnap && nowTs - existingSnap.timestamp < 15000) {
                broadcastPreUpdatedNoteRef.current.set(data.id, {
                  prevNote: existingSnap.prevNote,
                  appliedNote: nextNoteStr,
                  timestamp: nowTs,
                });
              } else {
                broadcastPreUpdatedNoteRef.current.set(data.id, {
                  prevNote: currentTarget.note || '',
                  appliedNote: nextNoteStr,
                  timestamp: nowTs,
                });
              }
            }

            setTransactions((prev) => {
              const target = prev.find((t) => t.id === data.id);
              if (!target) return prev;
              const decodedBroadcastInv = decodeInvoiceTag(data.note);
              const nextReviewedAt = decodedBroadcastInv
                ? decodedBroadcastInv.reviewedAt
                : target.cloud_reviewed_at;
              const nextSyncedAt = decodedBroadcastInv?.syncedAt || target.cloud_synced_at;
              const nextDismissedDupIds = decodedBroadcastInv
                ? decodedBroadcastInv.dismissedDupIds
                : target.invoice_dismissed_dup_ids;
              const updated = prev.map((t) =>
                t.id === data.id
                  ? {
                      ...t,
                      note: data.note,
                      cloud_reviewed_at: nextReviewedAt,
                      cloud_synced_at: nextSyncedAt,
                      invoice_dismissed_dup_ids: nextDismissedDupIds,
                    }
                  : t
              );
              transactionsRef.current = updated;
              inMemoryLedgerTxCacheRef.current.set(ledgerId, updated);
              persistTransactionsCache(updated, ledgerId);
              return updated;
            });
          }

          // 🎯 若為點餐/開團的異動（修改、更正或取消），精準彈出粉紫色通知泡泡
          if (data.orderMutationInfo && shouldShowToast(data.id, `mutation-${data.orderMutationInfo.action}`)) {
            const mut = data.orderMutationInfo;
            const isDel = mut.action === 'delete';
            const titleText = isDel
              ? `🗑️ ${data.updaterName} 取消了點單`
              : `🧋 ${data.updaterName} 更正了點單！`;
            const detailSpecs = mut.specs ? ` (${mut.specs})` : '';
            const detailPrice = mut.price > 0 ? ` $${mut.price}` : '';
            const messageText = isDel
              ? `已為您取消「${mut.memberName ? `${mut.memberName}：` : ''}${mut.itemName}」`
              : `「${mut.memberName ? `${mut.memberName}：` : ''}${mut.itemName}${detailSpecs}${detailPrice}」`;

            setLiveToast({
              id: `broadcast-mutation-${data.id}-${Date.now()}`,
              type: isDel ? 'delete' : 'update',
              actorName: data.updaterName,
              avatar: isDel ? '🗑️' : '🧋',
              title: titleText,
              message: messageText,
              createdAt: Date.now(),
            });
          } else if (data.orderAppendInfo && shouldShowToast(data.id, 'mutation-append')) {
            const appItem = data.orderAppendInfo;
            const detailSpecs = appItem.specs ? ` (${appItem.specs})` : '';
            const detailPrice = appItem.price && appItem.price > 0 ? ` $${appItem.price}` : '';
            setLiveToast({
              id: `broadcast-append-${data.id}-${Date.now()}`,
              type: 'insert',
              actorName: data.updaterName,
              avatar: '🧋',
              title: `🧋 ${data.updaterName} 報單加一！`,
              message: `「${appItem.memberName ? `${appItem.memberName}：` : ''}${appItem.itemName}${detailSpecs}${detailPrice}」`,
              createdAt: Date.now(),
            });
          }
        }
      )
      .on(
        'broadcast',
        { event: 'TX_MEMO_TOGGLED' },
        async (payload: any) => {
          if (isDemoLedgerId(ledgerId)) return;
          const data = payload?.payload;
          if (!data || !data.id) return;
          const { id, is_settled, actorId, actorName, completed_by, completed_at } = data;
          const myId = currentUserRef.current?.id;
          if (myId && actorId === myId) return;

          const targetTx = transactionsRef.current.find((t) => t.id === id);
          const targetNote = targetTx?.note || '';
          const targetCreatorId = targetTx?.creator_id;
          const targetCompletionNote = targetTx?.completion_note;
          const parsedTargetMemo = parseMemoNote(targetNote);
          const isImportantTarget = Boolean(
            targetTx &&
              targetTx.reminder_target !== 'personal' &&
              (isGroupOrderMemo(parsedTargetMemo.title, targetNote) ||
                Boolean(targetTx.is_pinned) ||
                Boolean(targetTx.reminder_date))
          );
          setTransactions((prev) => {
            const target = prev.find((t) => t.id === id);
            if (!target) return prev;
            const updated = prev.map((t) =>
              t.id === id
                ? {
                    ...t,
                    is_settled,
                    completed_by: is_settled ? (completed_by || actorId) : undefined,
                    completed_at: is_settled ? (completed_at || new Date().toISOString()) : undefined,
                  }
                : t
            );
            transactionsRef.current = updated;
            inMemoryLedgerTxCacheRef.current.set(ledgerId, updated);
            persistTransactionsCache(updated, ledgerId);
            return updated;
          });

          const completerName = actorName || '家人';
          const memoData = parseMemoNote(targetNote);
          if (is_settled) {
            const isLocalMutated = localMutatedTxIdsRef.current.has(id) && (Date.now() - (localMutatedTxIdsRef.current.get(id) || 0) < 15000);
            const isCreator = !isLocalMutated && Boolean(targetCreatorId && myId && targetCreatorId === myId);
            // 🎯 家人即時通知：僅通知該記事之紀錄者 (Creator)，其他家人不打擾
            if (isCreator && shouldShowToast(id, 'done')) {
              setLiveToast({
                id: `memo-done-${id}-${Date.now()}`,
                type: 'complete',
                actorName: completerName,
                avatar: '💌',
                title: `💌 ${completerName} 已為您辦妥待辦！`,
                message: targetCompletionNote
                  ? `「${memoData.title}」\n💬 貼心回報：${targetCompletionNote} 🥰`
                  : `已為您辦妥「${memoData.title}」囉！✨`,
                createdAt: Date.now(),
              });

              // 🔔 手機端退回桌面或在後台時，才觸發本機系統下拉通知（開著 App 時專注顯示粉紫泡泡，不重複轟炸）
              if (Platform.OS !== 'web' && AppState.currentState !== 'active') {
                Notifications.scheduleNotificationAsync({
                  content: {
                    title: `💌 ${completerName} 已為您辦妥待辦！`,
                    body: targetCompletionNote
                      ? `「${memoData.title}」\n💬 貼心回報：${targetCompletionNote} 🥰`
                      : `已為您辦妥「${memoData.title}」囉！✨`,
                    sound: 'default',
                    priority: Notifications.AndroidNotificationPriority.HIGH,
                  },
                  trigger: null,
                }).catch(() => {});
              }
            }
          } else {
            if (isImportantTarget && shouldShowToast(id, 'reopen')) {
              setLiveToast({
                id: `memo-reopen-${id}-${Date.now()}`,
                type: 'update',
                actorName: completerName,
                avatar: '⚪',
                title: `⚪ ${completerName} 重新開啟了待辦事項`,
                message: `[${memoData.title}] ${memoData.cleanContent}`,
                createdAt: Date.now(),
              });
            }
          }
        }
      )
      .on(
        'broadcast',
        { event: 'TX_DELETED' },
        async (payload: any) => {
          if (isDemoLedgerId(ledgerId)) return;
          const deletedId = payload?.payload?.id;
          const actorName = payload?.payload?.actorName || '家人';
          const broadcastTxType = payload?.payload?.txType;
          if (!deletedId) return;

          deletedTxIdsRef.current.add(deletedId);
          try {
            const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${ledgerId}`;
            const savedDeletedStr = await AsyncStorage.getItem(deletedKey);
            const deletedList: string[] = savedDeletedStr ? JSON.parse(savedDeletedStr) : [];
            if (!deletedList.includes(deletedId)) {
              deletedList.push(deletedId);
              if (deletedList.length > 500) deletedList.shift();
              await AsyncStorage.setItem(deletedKey, JSON.stringify(deletedList));
            }
          } catch {}

          const existingDeletedTx = transactionsRef.current.find((t) => t.id === deletedId);
          const wasMemo = broadcastTxType === 'memo' || existingDeletedTx?.type === 'memo';
          setTransactions((prev) => {
            const target = prev.find((t) => t.id === deletedId);
            if (!target) return prev;
            const updated = prev.filter((t) => t.id !== deletedId);
            transactionsRef.current = updated;
            inMemoryLedgerTxCacheRef.current.set(ledgerId, updated);
            persistTransactionsCache(updated, ledgerId);
            return updated;
          });

          // 移除生活記事時保持安靜不彈泡泡；僅在移除實際收支記帳時提示
          if (!wasMemo && shouldShowToast(deletedId, 'delete')) {
            setLiveToast({
              id: `delete-${deletedId}-${Date.now()}`,
              type: 'delete',
              actorName,
              avatar: '🗑️',
              title: `🗑️ ${actorName} 刪除了一筆記帳`,
              message: '該筆明細已從全體裝置同步移除',
              createdAt: Date.now(),
            });
          }
        }
      )
      .on(
        'broadcast',
        { event: 'TX_RESTORED' },
        async (payload: any) => {
          if (isDemoLedgerId(ledgerId)) return;
          const restoredId = payload?.payload?.id;
          const actorName = payload?.payload?.actorName || '家人';
          if (!restoredId) return;

          deletedTxIdsRef.current.delete(restoredId);
          try {
            const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${ledgerId}`;
            const savedDeletedStr = await AsyncStorage.getItem(deletedKey);
            if (savedDeletedStr) {
              const deletedList: string[] = JSON.parse(savedDeletedStr);
              if (Array.isArray(deletedList) && deletedList.includes(restoredId)) {
                await AsyncStorage.setItem(
                  deletedKey,
                  JSON.stringify(deletedList.filter((x) => x !== restoredId))
                );
              }
            }
          } catch {}
          try {
            const snapKey = `${STORAGE_KEYS.DELETED_TX_SNAPSHOTS}_${ledgerId}`;
            const savedSnapStr = await AsyncStorage.getItem(snapKey);
            if (savedSnapStr) {
              const snaps: DeletedTransactionRecord[] = JSON.parse(savedSnapStr);
              if (Array.isArray(snaps)) {
                await AsyncStorage.setItem(
                  snapKey,
                  JSON.stringify(snaps.filter((s) => s.id !== restoredId))
                );
              }
            }
          } catch {}

          refreshLedgerRef.current();
          if (shouldShowToast(restoredId, 'insert')) {
            setLiveToast({
              id: `restore-${restoredId}-${Date.now()}`,
              type: 'insert',
              actorName,
              avatar: '♻️',
              title: `♻️ ${actorName} 還原了一筆已刪除明細`,
              message: '正在同步最新帳本資料…',
              createdAt: Date.now(),
            });
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'transactions',
        },
        async (payload) => {
          if (isDemoLedgerId(ledgerId)) return;
          const oldRow = payload.old as any;
          const deletedId = oldRow?.id;
          if (deletedId) {
            deletedTxIdsRef.current.add(deletedId);
            try {
              const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${ledgerId}`;
              const savedDeletedStr = await AsyncStorage.getItem(deletedKey);
              const deletedList: string[] = savedDeletedStr ? JSON.parse(savedDeletedStr) : [];
              if (!deletedList.includes(deletedId)) {
                deletedList.push(deletedId);
                if (deletedList.length > 500) deletedList.shift();
                await AsyncStorage.setItem(deletedKey, JSON.stringify(deletedList));
              }
            } catch {}

            const existingDeletedTx = transactionsRef.current.find((t) => t.id === deletedId);
            const wasMemo = oldRow?.type === 'memo' || existingDeletedTx?.type === 'memo';
            const hadTargetInState = Boolean(existingDeletedTx);
            setTransactions((prev) => {
              const target = prev.find((t) => t.id === deletedId);
              if (!target) return prev;
              const updated = prev.filter((t) => t.id !== deletedId);
              transactionsRef.current = updated;
              inMemoryLedgerTxCacheRef.current.set(ledgerId, updated);
              persistTransactionsCache(updated, ledgerId);
              return updated;
            });

            // 移除生活記事時保持安靜不彈泡泡；僅在實際移除收支記帳時提示
            if (hadTargetInState && !wasMemo && shouldShowToast(deletedId, 'delete')) {
              setLiveToast({
                id: `delete-${deletedId}-${Date.now()}`,
                type: 'delete',
                actorName: '家人',
                avatar: '🗑️',
                title: '🗑️ 家人刪除了一筆記帳',
                message: '該筆明細已從全體裝置同步移除',
                createdAt: Date.now(),
              });
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'ledger_members',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        async (payload: any) => {
          // 示範體驗沙盒成員名冊鎖定為官方 4 人，絕不受雲端真實帳本成員變動覆寫
          if (isDemoLedgerId(ledgerId)) return;
          // 當有成員變動（如角色升降級、新增或刪除成員）時，即時推播刷新全體成員名單
          try {
            if (payload?.eventType === 'DELETE') {
              const deletedUserId = payload.old?.user_id;
              const { data: { session } } = await supabase.auth.getSession();
              const myAuthId = session?.user?.id;
              if (deletedUserId && myAuthId && deletedUserId === myAuthId) {
                // 本機裝置已被管理員移出帳本！清理本地資料回到首頁
                await leaveCurrentLedger();
                safeAlert('帳本通知', '您已被管理員移出此帳本');
                return;
              }

              // 其他成員被刪除：立刻從本地狀態中移除，所有手機畫面同步更新
              if (deletedUserId) {
                setMembers((prev) => {
                  const updated = prev.filter((m) => m.id !== deletedUserId);
                  AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
                  AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${ledgerId}`, JSON.stringify(updated));
                  return updated;
                });
              }
            }

            const memberRows = await fetchLedgerMemberRowsWithFallback(ledgerId);

            if (memberRows && memberRows.length > 0) {
              const loadedMembers = mapLedgerMemberRowsToProfiles(
                memberRows,
                ledgerId,
                currentLedger.created_by,
                true
              );

              setRawMembers(loadedMembers);
              const dedupedMembers = deduplicateMembers(loadedMembers, currentLedger.created_by);
              const updatedAliasMap = buildMemberAliasMap(dedupedMembers, loadedMembers);
              setMemberAliasMap(updatedAliasMap);
              await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ALIAS_MAP), JSON.stringify(updatedAliasMap));
              await AsyncStorage.setItem(`${STORAGE_KEYS.ALIAS_MAP}_${ledgerId}`, JSON.stringify(updatedAliasMap));

              if (dedupedMembers.length > 0) {
                setMembers(dedupedMembers);
                await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(dedupedMembers));
                await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${ledgerId}`, JSON.stringify(dedupedMembers));
              }

              // 即時同步本機使用者之角色權限 (跨裝置同名或同信箱身分自動對齊)
              const { data: { session } } = await supabase.auth.getSession();
              const myAuthId = session?.user?.id;
              const myAuthEmail = isRealAuthEmail(currentUser.auth_email)
                ? currentUser.auth_email!.trim().toLowerCase()
                : '';
              if (myAuthId || myAuthEmail) {
                const myRow = myAuthId ? memberRows.find((r: any) => r.user_id === myAuthId) : undefined;
                const myName = ((myRow?.custom_name || (myRow?.profiles as any)?.display_name || currentUser.display_name) || '').trim().toLowerCase();
                const creatorRow = memberRows.find((r: any) => r.user_id === currentLedger.created_by);
                const creatorName = ((creatorRow?.custom_name || (creatorRow?.profiles as any)?.display_name) || '').trim().toLowerCase();
                const isMeCreator = (Boolean(myAuthId) && currentLedger.created_by === myAuthId) || Boolean(creatorName && myName && creatorName === myName);
                const hasAdminByName = memberRows.some((r: any) => {
                  const rName = ((r.custom_name || (r.profiles as any)?.display_name) || '').trim().toLowerCase();
                  return (r.role === 'owner' || r.role === 'admin' || r.user_id === currentLedger.created_by) && rName && rName === myName;
                });
                const hasAdminByEmail = Boolean(myAuthEmail) && memberRows.some((r: any) => {
                  const rEmail = ((r.profiles as any)?.auth_email || '').trim().toLowerCase();
                  return (r.role === 'owner' || r.role === 'admin' || r.user_id === currentLedger.created_by) && rEmail === myAuthEmail;
                });
                const isMeAdmin = isMeCreator || hasAdminByName || hasAdminByEmail || (myRow?.role === 'owner' || myRow?.role === 'admin');
                const newRole = isMeAdmin ? 'owner' : ((myRow?.role as 'owner' | 'admin' | 'member') || 'member');
                setUserRole(newRole);
                await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), newRole);
              }
            }
          } catch (err) {
            console.warn('Realtime 刷新成員名冊失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'profiles',
        },
        async () => {
          // 示範體驗沙盒成員名冊鎖定為官方 4 人，絕不受外部使用者 Profile 更新覆寫
          if (isDemoLedgerId(ledgerId)) return;
          // 當有成員資料（如大頭貼或暱稱）變更時，刷新成員名單
          try {
            const memberRows = await fetchLedgerMemberRowsWithFallback(ledgerId);

            if (memberRows && memberRows.length > 0) {
              const loadedMembers = mapLedgerMemberRowsToProfiles(
                memberRows,
                ledgerId,
                currentLedger.created_by,
                true
              );

              setRawMembers(loadedMembers);
              const dedupedMembers = deduplicateMembers(loadedMembers, currentLedger.created_by);
              const updatedAliasMap = buildMemberAliasMap(dedupedMembers, loadedMembers);
              setMemberAliasMap(updatedAliasMap);
              await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ALIAS_MAP), JSON.stringify(updatedAliasMap));
              await AsyncStorage.setItem(`${STORAGE_KEYS.ALIAS_MAP}_${ledgerId}`, JSON.stringify(updatedAliasMap));

              if (dedupedMembers.length > 0) {
                setMembers(dedupedMembers);
                await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(dedupedMembers));
                await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${ledgerId}`, JSON.stringify(dedupedMembers));
              }
            }
          } catch (err) {
            console.warn('Realtime 依 Profile 刷新成員失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'categories',
        },
        async () => {
          // 當有分類被新增、修改或刪除時，即時重整全體成員的手機分類清單
          try {
            let catRows: Category[] = [];
            const { data: clientCats } = await supabase
              .from('categories')
              .select('*')
              .or(`ledger_id.eq.${ledgerId},ledger_id.is.null`)
              .order('sort_order', { ascending: true });

            if (clientCats && clientCats.length > 0) {
              catRows = clientCats;
            } else if (!isDemoLedgerId(ledgerId)) {
              try {
                const token = getStorageServiceToken();
                const res = await fetch(
                  `${getSupabaseUrl()}/rest/v1/categories?or=(ledger_id.eq.${encodeURIComponent(ledgerId)},ledger_id.is.null)&select=*&order=sort_order.asc`,
                  { headers: { apikey: token, Authorization: `Bearer ${token}` } }
                );
                if (res.ok) {
                  const anonCats = await res.json();
                  if (Array.isArray(anonCats) && anonCats.length > 0) catRows = anonCats;
                }
              } catch {}
            }

            if (catRows && catRows.length > 0) {
              const cleanRows = applyCategoriesList(catRows, ledgerId);
              AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(cleanRows));
              AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${ledgerId}`, JSON.stringify(cleanRows));
            }
          } catch (err) {
            console.warn('Realtime 刷新分類失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'payment_accounts',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        async () => {
          // 當卡片被新增、更新或餘額變更時，即時更新全體裝置
          try {
            let freshAccounts: PaymentAccount[] = [];
            const { data: accRows } = await supabase
              .from('payment_accounts')
              .select('*')
              .eq('ledger_id', ledgerId)
              .order('sort_order', { ascending: true });

            if (accRows && accRows.length > 0) {
              freshAccounts = accRows;
            } else if (!isDemoLedgerId(ledgerId)) {
              const token = getStorageServiceToken();
              const res = await fetch(`${getSupabaseUrl()}/rest/v1/payment_accounts?ledger_id=eq.${ledgerId}&select=*&order=sort_order.asc`, {
                headers: { apikey: token, Authorization: `Bearer ${token}` },
              });
              if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data) && data.length > 0) freshAccounts = data;
              }
            }

            if (freshAccounts.length > 0) {
              let localAccounts: PaymentAccount[] = [];
              try {
                const localStr =
                  (await AsyncStorage.getItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${ledgerId}`)) ||
                  (await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS)));
                if (localStr) {
                  const parsed = JSON.parse(localStr);
                  if (Array.isArray(parsed)) localAccounts = parsed;
                }
              } catch {}
              const mergedAccounts = mergeCloudPaymentAccountsWithLocal(freshAccounts, localAccounts);
              setPaymentAccounts(mergedAccounts);
              AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS), JSON.stringify(mergedAccounts));
              AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${ledgerId}`, JSON.stringify(mergedAccounts));
            }
          } catch (err) {
            console.warn('Realtime 刷新卡片帳戶失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'payment_methods',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        async () => {
          // 當管理員新增、編輯或刪除自訂付款方式時，即時推播至全體家庭成員
          try {
            let cloudMethods: any[] | null = null;
            const { data: clientMethods } = await supabase
              .from('payment_methods')
              .select('*')
              .eq('ledger_id', ledgerId);

            if (clientMethods && clientMethods.length > 0) {
              cloudMethods = clientMethods;
            } else if (!isDemoLedgerId(ledgerId)) {
              try {
                const token = getStorageServiceToken();
                const res = await fetch(
                  `${getSupabaseUrl()}/rest/v1/payment_methods?ledger_id=eq.${encodeURIComponent(ledgerId)}&select=*&order=sort_order.asc`,
                  { headers: { apikey: token, Authorization: `Bearer ${token}` } }
                );
                if (res.ok) {
                  const anonMethods = await res.json();
                  if (Array.isArray(anonMethods)) cloudMethods = anonMethods;
                }
              } catch {}
            }

            if (cloudMethods !== null) {
              const methodLedgerKey = `${STORAGE_KEYS.PAYMENT_METHODS}_${ledgerId}`;
              const savedMethodsStr = (await AsyncStorage.getItem(methodLedgerKey)) || (await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.PAYMENT_METHODS)));
              let localSaved: CustomPaymentMethod[] = [];
              if (savedMethodsStr) {
                try { localSaved = JSON.parse(savedMethodsStr); } catch {}
              }

              const allDefs: CustomPaymentMethod[] = [
                ...DEFAULT_PAYMENT_METHODS,
                ...(cloudMethods || []).map((cm: any) => ({
                  id: cm.id,
                  ledger_id: ledgerId,
                  name: cm.name,
                  icon: cm.icon || '📱',
                  color: cm.color || '#0055B8',
                  type: cm.type || 'e_wallet',
                  supports_credit_card: !!cm.supports_credit_card,
                  is_enabled: true,
                  is_system: false,
                  sort_order: cm.sort_order || 99,
                  created_at: cm.created_at,
                })),
              ];

              const merged = mergePaymentMethods(allDefs, localSaved);
              setPaymentMethods(merged);
              await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_METHODS), JSON.stringify(merged));
              await AsyncStorage.setItem(methodLedgerKey, JSON.stringify(merged));
            }
          } catch (err) {
            console.warn('Realtime 刷新付款方式失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'recurring_rules',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        async () => {
          try {
            let rulesList: RecurringRule[] = [];
            const { data: ruleRows } = await supabase
              .from('recurring_rules')
              .select('*')
              .eq('ledger_id', ledgerId)
              .order('created_at', { ascending: false });

            if (ruleRows && ruleRows.length > 0) {
              rulesList = ruleRows;
            } else if (!isDemoLedgerId(ledgerId)) {
              const token = getStorageServiceToken();
              const res = await fetch(`${getSupabaseUrl()}/rest/v1/recurring_rules?ledger_id=eq.${ledgerId}&select=*&order=created_at.desc`, {
                headers: { apikey: token, Authorization: `Bearer ${token}` },
              });
              if (res.ok) {
                const d = await res.json();
                if (Array.isArray(d) && d.length > 0) rulesList = d;
              }
            }

            if (rulesList.length > 0) {
              setRecurringRules(rulesList);
              AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${ledgerId}`, JSON.stringify(rulesList));
            }
          } catch (err) {
            console.warn('Realtime 刷新週期扣款規則失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'member_devices',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        async () => {
          try {
            let devRows: MemberDevice[] | null = null;
            const { data } = await supabase
              .from('member_devices')
              .select('*')
              .eq('ledger_id', ledgerId)
              .order('last_active_at', { ascending: false });

            if (data && Array.isArray(data)) {
              devRows = data as MemberDevice[];
            }

            if (!devRows || devRows.length <= 1) {
              try {
                const token = getStorageServiceToken();
                const res = await fetch(
                  `${getSupabaseUrl()}/rest/v1/member_devices?ledger_id=eq.${encodeURIComponent(ledgerId)}&select=*&order=last_active_at.desc`,
                  {
                    headers: {
                      apikey: token,
                      Authorization: `Bearer ${token}`,
                    },
                  }
                );
                if (res.ok) {
                  const anonRows = await res.json();
                  if (Array.isArray(anonRows) && (!devRows || anonRows.length >= devRows.length)) {
                    devRows = anonRows as MemberDevice[];
                  }
                }
              } catch {}
            }

            if (devRows && Array.isArray(devRows) && devRows.length > 0) {
              setMemberDevices(devRows as MemberDevice[]);
              AsyncStorage.setItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${ledgerId}`, JSON.stringify(devRows)).catch(() => {});
            }
          } catch (err) {
            console.warn('Realtime 刷新成員裝置失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'ledger_budgets',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        async () => {
          // 當公帳總預算或成員個人額度變更時，即時推播刷新全體家庭裝置
          try {
            if (loadBudgetRef.current) {
              await loadBudgetRef.current(ledgerId);
            }
          } catch (err) {
            console.warn('Realtime 刷新預算失敗:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'ledger_timetables',
          filter: `ledger_id=eq.${ledgerId}`,
        },
        async () => {
          try {
            if (loadTimetablesRef.current) {
              await loadTimetablesRef.current(ledgerId);
            }
          } catch (err) {
            console.warn('Realtime 刷新課表失敗:', err);
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsCloudSynced(true);
        }
      });

    channelRef.current = channel;
  };

  // 讀取指定帳本的成員連線裝置清單
  const loadLedgerData = async (
    targetLedger: Ledger,
    authUserId: string,
    verifiedGoogleEmail?: string | null
  ) => {
    setCurrentLedger(targetLedger);
    activeLoadingLedgerIdRef.current = targetLedger.id;
    setHistorySyncProgress(null);

    // 同步隔離交易明細與 Ref，徹底消除「新帳本＋舊帳本交易」的切換空窗期
    const instantMemCached = inMemoryLedgerTxCacheRef.current.get(targetLedger.id);
    const instantMatchingMem = instantMemCached
      ? instantMemCached.filter((t: any) => t && t.ledger_id === targetLedger.id)
      : [];
    if (instantMatchingMem.length > 0) {
      const hydratedInstant = instantMatchingMem.map(hydrateTransactionWithInvoice);
      transactionsRef.current = hydratedInstant;
      setTransactions(hydratedInstant);
    } else {
      setTransactions((prev) => {
        const sameLedgerOnly = prev.filter((t) => t && t.ledger_id === targetLedger.id);
        transactionsRef.current = sameLedgerOnly;
        return sameLedgerOnly;
      });
    }

    // 🚀 極速並發管線：於函式啟動瞬間一次性並發向 Supabase 發送 9 大核心查詢，將 15 次循序 RTT 壓縮至單一網路週期 (<300ms)
    const safeQuery = async <T,>(p: PromiseLike<T>): Promise<T | { error: any; data: null; count?: null }> => {
      try {
        return await p;
      } catch (err) {
        return { error: err, data: null };
      }
    };

    const cloudQueriesPromise = (isConfigured && !isDemoLedgerId(targetLedger.id))
      ? Promise.all([
          safeQuery(supabase.from('ledgers').select('*').eq('id', targetLedger.id).maybeSingle()),
          safeQuery(supabase.from('ledger_invites').select('invite_code, expires_at, max_uses, used_count').eq('ledger_id', targetLedger.id).order('created_at', { ascending: false }).limit(1)),
          safeQuery(supabase.from('categories').select('*').or(`ledger_id.eq.${targetLedger.id},ledger_id.is.null`).order('sort_order', { ascending: true })),
          safeQuery(
            supabase
              .from('ledger_members')
              .select('user_id, role, custom_name, custom_avatar, profiles(*)')
              .eq('ledger_id', targetLedger.id)
          ).then(async (res: any) => {
            if (res?.error && res.error.message?.includes('custom_name')) {
              return safeQuery(
                supabase
                  .from('ledger_members')
                  .select('user_id, role, profiles(*)')
                  .eq('ledger_id', targetLedger.id)
              );
            }
            return res;
          }),
          safeQuery(supabase.from('deleted_transactions').select('id').eq('ledger_id', targetLedger.id).order('deleted_at', { ascending: false }).limit(500)),
          safeQuery(supabase.from('transactions').select('*', { count: 'exact' }).eq('ledger_id', targetLedger.id).order('transacted_at', { ascending: false }).range(0, 999)),
          safeQuery(supabase.from('payment_accounts').select('*').eq('ledger_id', targetLedger.id).order('sort_order', { ascending: true })),
          safeQuery(supabase.from('payment_methods').select('*').eq('ledger_id', targetLedger.id).order('sort_order', { ascending: true })),
          safeQuery(supabase.from('recurring_rules').select('*').eq('ledger_id', targetLedger.id).order('created_at', { ascending: false })),
        ])
      : null;

    // 立即同步預載目標帳本之專屬使用者身分與成員快取 (Local-First Optimistic User & Members)
    // 確保 currentLedger 與 currentUser 同步切換，絕不殘留上一本帳本之稱謂 (徹底杜絕「倉鼠」短暫閃爍為「智爸」之問題)
    try {
      const savedUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedger.id}`);
      if (savedUserStr) {
        const parsedUser = JSON.parse(savedUserStr);
        if (parsedUser && parsedUser.display_name) {
          setCurrentUser(parsedUser);
        }
      } else if (targetLedger.userDisplayName) {
        setCurrentUser(prev => ({
          ...prev,
          display_name: targetLedger.userDisplayName!,
          avatar_url: targetLedger.userAvatar || prev.avatar_url,
        }));
      }
    } catch {}

    try {
      const savedMembersStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBERS}_${targetLedger.id}`);
      if (savedMembersStr) {
        const parsedMembers = JSON.parse(savedMembersStr);
        if (Array.isArray(parsedMembers) && parsedMembers.length > 0) {
          if (isDemoLedgerId(targetLedger.id)) {
            const sanitizedDemoMembers = sanitizeSweethomeMembers(parsedMembers);
            setMembers(sanitizedDemoMembers);
            if (
              parsedMembers.length !== SWEETHOME_MEMBERS.length ||
              parsedMembers.some((m: any) => !m || !SWEETHOME_MEMBERS.some(sm => sm.id === m.id))
            ) {
              AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${targetLedger.id}`, JSON.stringify(sanitizedDemoMembers)).catch(() => {});
              AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(sanitizedDemoMembers)).catch(() => {});
            }
          } else {
            setMembers(parsedMembers);
          }
        }
      } else if (isDemoLedgerId(targetLedger.id)) {
        setMembers(SWEETHOME_MEMBERS);
      }
    } catch {}

    try {
      const savedAliasStr = await AsyncStorage.getItem(`${STORAGE_KEYS.ALIAS_MAP}_${targetLedger.id}`);
      if (savedAliasStr) {
        const parsedAlias = JSON.parse(savedAliasStr);
        if (parsedAlias && typeof parsedAlias === 'object') {
          setMemberAliasMap(parsedAlias);
        }
      } else {
        setMemberAliasMap({});
      }
    } catch {}

    try {
      if (isDemoLedgerId(targetLedger.id)) {
        setMemberDevices([]);
      } else {
        const savedDevsStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${targetLedger.id}`);
        if (savedDevsStr) {
          const parsedDevs = JSON.parse(savedDevsStr);
          if (Array.isArray(parsedDevs)) {
            setMemberDevices(parsedDevs.filter((d: any) => d && (!d.ledger_id || d.ledger_id === targetLedger.id)));
          }
        } else {
          setMemberDevices(prev => prev.filter(d => d.ledger_id === targetLedger.id));
        }
      }
    } catch {}

    if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

    // 本地快取秒開搶先渲染 (Local-First Optimistic Preload)
    // 優先檢查記憶體快取 (RAM cache)：若本會話已載入過海量明細，0 秒即刻完整展示；否則讀取 AsyncStorage 於 0.05 秒內搶先渲染最新明細
    let hasLocalCache = false;
    let localCachedTransactions: Transaction[] = [];

    const memCached = inMemoryLedgerTxCacheRef.current.get(targetLedger.id);
    if (memCached && memCached.length > 0) {
      const matchingMem = memCached.filter((t: any) => t && t.ledger_id === targetLedger.id);
      if (matchingMem.length > 0) {
        hasLocalCache = true;
        const hydratedMem = matchingMem.map(hydrateTransactionWithInvoice);
        localCachedTransactions = hydratedMem;
        setTransactions(hydratedMem);
      } else if (targetLedger.id === SWEETHOME_LEDGER_ID) {
        const freshDemoTxs = getSweethomeInitialTransactions().map(hydrateTransactionWithInvoice);
        hasLocalCache = true;
        localCachedTransactions = freshDemoTxs;
        setTransactions(freshDemoTxs);
      } else {
        setTransactions([]);
      }
    } else {
      try {
        const savedTxStr = await AsyncStorage.getItem(`${STORAGE_KEYS.TRANSACTIONS}_${targetLedger.id}`);
        if (savedTxStr) {
          const parsed = JSON.parse(savedTxStr);
          if (Array.isArray(parsed) && parsed.length > 0) {
            let matching = parsed.filter((t: any) => t && t.ledger_id === targetLedger.id);
            if (targetLedger.id === SWEETHOME_LEDGER_ID) {
              const freshDemoTxs = getSweethomeInitialTransactions();
              const freshFirstTx = freshDemoTxs[0];
              const idx = matching.findIndex((t: any) => t.id === freshFirstTx.id);
              if (idx !== -1 && matching[idx].invoice_status !== 'claimed' && matching[idx].invoice_period !== freshFirstTx.invoice_period) {
                matching[idx] = { ...matching[idx], ...freshFirstTx };
              }
              // 🛡️ 示範快取版本自動升級：若本機快取為舊版（缺少五大協作看板、採買記事為舊露營版、或殘留舊置頂標籤）
              const fresh0026 = freshDemoTxs.find(t => t.id === 'ee400000-0000-4000-8000-000000000026');
              const idx0026 = matching.findIndex((t: any) => t.id === 'ee400000-0000-4000-8000-000000000026');
              if (idx0026 !== -1 && fresh0026 && (!matching[idx0026].note?.includes('Costco') && !matching[idx0026].note?.includes('好市多'))) {
                matching[idx0026] = { ...fresh0026 };
              }
              matching = upgradeLegacyDemoTransactions(matching, freshDemoTxs);
              // 清理協作看板舊版置頂殘留 (協作活動天然常駐首頁最上方，不需也不佔置頂名額)
              matching = matching.map((t: any) => {
                if (t.id === 'ee400000-0000-4000-8000-000000000031' || t.id === 'ee400000-0000-4000-8000-000000000032') {
                  return { ...t, is_pinned: false, merchant: t.merchant === '📌 置頂' ? (t.id === 'ee400000-0000-4000-8000-000000000031' ? '🧋 宵夜點餐' : '🧹 家事挑戰') : t.merchant };
                }
                return t;
              });
              const existingIds = new Set(matching.map((t: any) => t.id));
              const missingTxs = freshDemoTxs.filter(t => !existingIds.has(t.id));
              if (missingTxs.length > 0) {
                matching = [...missingTxs, ...matching];
              }
              persistTransactionsCache(matching, SWEETHOME_LEDGER_ID).catch(() => {});
            }
            if (matching.length > 0) {
              hasLocalCache = true;
              const hydratedMatching = matching.map(hydrateTransactionWithInvoice);
              localCachedTransactions = hydratedMatching;
              setTransactions(hydratedMatching);
            } else if (targetLedger.id === SWEETHOME_LEDGER_ID) {
              const freshDemoTxs = getSweethomeInitialTransactions().map(hydrateTransactionWithInvoice);
              hasLocalCache = true;
              localCachedTransactions = freshDemoTxs;
              setTransactions(freshDemoTxs);
            } else {
              setTransactions([]);
            }
          } else if (targetLedger.id === SWEETHOME_LEDGER_ID) {
            const freshDemoTxs = getSweethomeInitialTransactions().map(hydrateTransactionWithInvoice);
            hasLocalCache = true;
            localCachedTransactions = freshDemoTxs;
            setTransactions(freshDemoTxs);
          } else {
            setTransactions([]);
          }
        } else if (targetLedger.id === SWEETHOME_LEDGER_ID) {
          const freshDemoTxs = getSweethomeInitialTransactions().map(hydrateTransactionWithInvoice);
          hasLocalCache = true;
          localCachedTransactions = freshDemoTxs;
          setTransactions(freshDemoTxs);
        } else {
          setTransactions([]);
        }
      } catch {
        if (targetLedger.id === SWEETHOME_LEDGER_ID) {
          const freshDemoTxs = getSweethomeInitialTransactions().map(hydrateTransactionWithInvoice);
          hasLocalCache = true;
          localCachedTransactions = freshDemoTxs;
          setTransactions(freshDemoTxs);
        } else {
          setTransactions([]);
        }
      }
    }

    if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

    // 僅清除非當前目標帳本之規則與卡片；若為同帳本重整則保留現有快取，避免雲端載入期間橫條短暫消失閃爍
    setRecurringRules(prev => prev.filter(r => r.ledger_id === targetLedger.id));
    setPaymentAccounts(prev => prev.filter(a => a.ledger_id === targetLedger.id));
    try {
      const cachedAccsStr = await AsyncStorage.getItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${targetLedger.id}`);
      if (cachedAccsStr) {
        const parsed = JSON.parse(cachedAccsStr);
        if (Array.isArray(parsed)) {
          const matchingAccs = parsed.filter((a: any) => a && a.ledger_id === targetLedger.id);
          if (matchingAccs.length > 0) {
            setPaymentAccounts(matchingAccs);
          } else if (targetLedger.id === SWEETHOME_LEDGER_ID) {
            setPaymentAccounts(SWEETHOME_ACCOUNTS);
          }
        }
      } else if (targetLedger.id === SWEETHOME_LEDGER_ID) {
        setPaymentAccounts(SWEETHOME_ACCOUNTS);
      }
    } catch {}
    try {
      const cachedRulesStr = await AsyncStorage.getItem(`${STORAGE_KEYS.RECURRING_RULES}_${targetLedger.id}`);
      if (cachedRulesStr) {
        const parsed = JSON.parse(cachedRulesStr);
        if (Array.isArray(parsed)) {
          let valid = parsed.filter((r: any) => r.ledger_id === targetLedger.id);
          if (targetLedger.id === SWEETHOME_LEDGER_ID && !valid.some((r: any) => r.is_installment)) {
            valid = getSweethomeRecurringRules();
            await AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(valid));
          }
          if (valid.length > 0) {
            setRecurringRules(valid);
          }
        }
      } else if (targetLedger.id === SWEETHOME_LEDGER_ID) {
        const freshDemoRules = getSweethomeRecurringRules();
        setRecurringRules(freshDemoRules);
        await AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(freshDemoRules));
      }
    } catch {}
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(targetLedger));

    // 記錄當前帳本最後造訪時間，並消除本機該帳本的未讀紅點標記
    await touchLedgerLastVisited(targetLedger.id);
    setUnreadLedgerMap(prev => {
      if (!prev[targetLedger.id]) return prev;
      const next = { ...prev };
      delete next[targetLedger.id];
      return next;
    });

    // 檢查此帳本是否開啟唯讀封存保護與門禁安全鎖
    try {
      const savedReadOnly = await AsyncStorage.getItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${targetLedger.id}`);
      if (savedReadOnly === 'true' || targetLedger.is_read_only) {
        targetLedger = { ...targetLedger, is_read_only: true };
      }
      const savedAllowNewMembers = await AsyncStorage.getItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${targetLedger.id}`);
      if (savedAllowNewMembers !== null) {
        targetLedger = { ...targetLedger, allow_new_members: savedAllowNewMembers === 'true' };
      }
    } catch {}

    // 等候並行查詢抵達（此時本地快取已預載完畢，無縫銜接雲端最新權威資料）
    const [
      ledgerRes,
      inviteRes,
      catRes,
      memberRes,
      deletedRes,
      txRes,
      accountRes,
      methodRes,
      ruleRes,
    ] = cloudQueriesPromise ? await cloudQueriesPromise : [null, null, null, null, null, null, null, null, null];

    if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

    // (A-0) 載入帳本最新雲端資訊 (created_by, is_read_only, allow_new_members 等，並同步安全碼狀態)
    refreshPinStatus(targetLedger.id).catch(() => {});
    AsyncStorage.removeItem(`${STORAGE_KEYS.ADMIN_PIN}_${targetLedger.id}`).catch(() => {});
    const lData = ledgerRes?.data;
    if (lData) {
      let needsUpdate = false;
      const cloudReadOnly = Boolean(lData.is_read_only || lData.description?.includes('[READ_ONLY]'));
      if (cloudReadOnly !== Boolean(targetLedger.is_read_only)) {
        targetLedger = { ...targetLedger, is_read_only: cloudReadOnly };
        AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${targetLedger.id}`, String(cloudReadOnly)).catch(() => {});
        needsUpdate = true;
      }
      if (lData.allow_new_members !== undefined && lData.allow_new_members !== targetLedger.allow_new_members) {
        targetLedger = { ...targetLedger, allow_new_members: lData.allow_new_members };
        AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${targetLedger.id}`, String(lData.allow_new_members)).catch(() => {});
        needsUpdate = true;
      }
      if (lData.created_by && lData.created_by !== targetLedger.created_by) {
        targetLedger = { ...targetLedger, ...lData };
        needsUpdate = true;
      }
      if (needsUpdate) {
        setCurrentLedger(targetLedger);
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(targetLedger)).catch(() => {});
      }
    }

    // (A) 載入或獲取邀請碼與期限／次數上限中繼資料
    const inviteRows = inviteRes?.data;
    if (isDemoLedgerId(targetLedger.id)) {
      const demoCode = targetLedger.id === DEMO_LEDGER_ID ? 'FAM-8823' : SWEETHOME_INVITE_CODE;
      setInviteCode(demoCode);
      setInviteMeta({ expiresAt: null, maxUses: null, usedCount: 0 });
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), demoCode).catch(() => {});
    } else if (inviteRows && inviteRows.length > 0 && inviteRows[0].invite_code) {
      const inv = inviteRows[0];
      setInviteCode(inv.invite_code);
      setInviteMeta({
        expiresAt: inv.expires_at ?? null,
        maxUses: typeof inv.max_uses === 'number' ? inv.max_uses : null,
        usedCount: typeof inv.used_count === 'number' ? inv.used_count : 0,
      });
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), inv.invite_code).catch(() => {});
    } else {
      const fallbackCode = 'FAM-' + (targetLedger.id ? targetLedger.id.replace(/-/g, '').slice(0, 4).toUpperCase() : '8823');
      const fallbackExpiresAt = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
      setInviteCode(fallbackCode);
      setInviteMeta({ expiresAt: fallbackExpiresAt, maxUses: null, usedCount: 0 });
      AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), fallbackCode).catch(() => {});
      if (isConfigured && !isDemoLedgerId(targetLedger.id)) {
        supabase.from('ledger_invites').upsert({
          ledger_id: targetLedger.id,
          invite_code: fallbackCode,
          created_by: authUserId,
          expires_at: fallbackExpiresAt,
          max_uses: null,
        }, { onConflict: 'ledger_id,invite_code' }).then();
      }
    }

    // (B) 載入分類表
    if (isDemoLedgerId(targetLedger.id)) {
      const demoCats =
        targetLedger.id === SWEETHOME_LEDGER_ID ? SWEETHOME_CATEGORIES : DEFAULT_CATEGORIES;
      const cleanDemoCats = applyCategoriesList(demoCats, targetLedger.id);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(cleanDemoCats));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${targetLedger.id}`, JSON.stringify(cleanDemoCats));
    } else {
      let activeCatRows: Category[] = (!catRes?.error && catRes?.data && catRes.data.length > 0) ? catRes.data : [];

      // 服務權杖穿透雙軌韌性備援：若客戶端因 RLS 權限受限拉取為 0 筆，無縫啟用穿透拉取
      if (activeCatRows.length === 0) {
        try {
          const token = getStorageServiceToken();
          const res = await fetch(
            `${getSupabaseUrl()}/rest/v1/categories?or=(ledger_id.eq.${targetLedger.id},ledger_id.is.null)&select=*&order=sort_order.asc`,
            {
              headers: {
                apikey: token,
                Authorization: `Bearer ${token}`,
              },
            }
          );
          if (res.ok) {
            const d = await res.json();
            if (Array.isArray(d) && d.length > 0) {
              activeCatRows = d;
            }
          }
        } catch (fallbackErr) {
          console.warn('穿透拉取分類失敗:', fallbackErr);
        }
      }

      if (activeCatRows.length > 0) {
        let finalCats = applyCategoriesList(activeCatRows, targetLedger.id);
        let appendedCat = false;
        const canAutoSyncMissingDefaults = Boolean(!catRes?.error && isConfigured && !isDemoLedgerId(targetLedger.id));

        const hasFinanceTaxInsurance = finalCats.some(
          c => c.type === 'expense' && (c.name === '金融稅保' || c.name.includes('金融') || c.name.includes('稅保') || c.name.includes('保險') || c.name.includes('手續'))
        );
        if (!hasFinanceTaxInsurance && canAutoSyncMissingDefaults) {
          const financeCat = {
            id: generateUUID(),
            ledger_id: targetLedger.id,
            name: '金融稅保',
            icon: '🛡️',
            color: '#475569',
            type: 'expense' as CategoryType,
            sort_order: 10,
          };
          try {
            supabase.from('categories').insert(financeCat).then(({ error }) => {
              if (error) console.warn('自動同步金融稅保分類失敗:', error.message);
            });
            finalCats.push(financeCat);
            appendedCat = true;
          } catch {}
        } else if (!hasFinanceTaxInsurance) {
          const defaultFinance = DEFAULT_CATEGORIES.find(c => c.name === '金融稅保');
          if (defaultFinance) {
            finalCats.push(defaultFinance);
            appendedCat = true;
          }
        }

        const hasSocialOther = finalCats.some(
          c => c.type === 'expense' && (c.name === '人情其他' || c.name.includes('人情') || c.name.includes('其他'))
        );
        if (!hasSocialOther && canAutoSyncMissingDefaults) {
          const socialCat = {
            id: generateUUID(),
            ledger_id: targetLedger.id,
            name: '人情其他',
            icon: '🎁',
            color: '#D97706',
            type: 'expense' as CategoryType,
            sort_order: 11,
          };
          try {
            supabase.from('categories').insert(socialCat).then(({ error }) => {
              if (error) console.warn('自動同步人情其他分類失敗:', error.message);
            });
            finalCats.push(socialCat);
            appendedCat = true;
          } catch {}
        } else if (!hasSocialOther) {
          const defaultSocial = DEFAULT_CATEGORIES.find(c => c.name === '人情其他');
          if (defaultSocial) {
            finalCats.push(defaultSocial);
            appendedCat = true;
          }
        }

        const hasAllowance = finalCats.some(c => c.type === 'income' && (c.name.includes('零用') || c.name === '零用錢'));
        if (!hasAllowance && canAutoSyncMissingDefaults) {
          const allowanceCat = {
            id: generateUUID(),
            ledger_id: targetLedger.id,
            name: '零用錢',
            icon: '💵',
            color: '#10B981',
            type: 'income' as CategoryType,
            sort_order: (finalCats[finalCats.length - 1]?.sort_order || 9) + 1,
          };
          try {
            supabase.from('categories').insert(allowanceCat).then(({ error }) => {
              if (error) console.warn('自動同步零用錢分類失敗:', error.message);
            });
            finalCats.push(allowanceCat);
            appendedCat = true;
          } catch {}
        } else if (!hasAllowance) {
          const defaultAllowance = DEFAULT_CATEGORIES.find(c => c.name === '零用錢');
          if (defaultAllowance) {
            finalCats.push(defaultAllowance);
            appendedCat = true;
          }
        }

        const hasBonusRebate = finalCats.some(c => c.type === 'income' && (c.name === '獎金回饋' || c.name.includes('獎金') || c.name.includes('回饋')));
        if (!hasBonusRebate && canAutoSyncMissingDefaults) {
          const bonusCat = {
            id: generateUUID(),
            ledger_id: targetLedger.id,
            name: '獎金回饋',
            icon: '🎁',
            color: '#F59E0B',
            type: 'income' as CategoryType,
            sort_order: (finalCats[finalCats.length - 1]?.sort_order || 10) + 1,
          };
          try {
            supabase.from('categories').insert(bonusCat).then(({ error }) => {
              if (error) console.warn('自動同步獎金回饋分類失敗:', error.message);
            });
            finalCats.push(bonusCat);
            appendedCat = true;
          } catch {}
        } else if (!hasBonusRebate) {
          const defaultBonus = DEFAULT_CATEGORIES.find(c => c.name === '獎金回饋');
          if (defaultBonus) {
            finalCats.push(defaultBonus);
            appendedCat = true;
          }
        }

        if (appendedCat) {
          finalCats = applyCategoriesList(finalCats, targetLedger.id);
        }
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(finalCats));
        await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${targetLedger.id}`, JSON.stringify(finalCats));
      } else {
        // 查詢為空或失敗時絕不擅自往雲端補插預設分類，避免產生重複項目；優先保留本機快取
        console.warn('雲端分類查詢為空或發生錯誤，改以本機快取安全保留顯示:', {
          ledgerId: targetLedger.id,
          error: catRes?.error?.message || catRes?.error || null,
        });
        let cachedCats: Category[] = [];
        try {
          const ledgerCatStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CATEGORIES}_${targetLedger.id}`);
          if (ledgerCatStr) {
            const parsed = JSON.parse(ledgerCatStr);
            if (Array.isArray(parsed) && parsed.length > 0) cachedCats = parsed;
          }
          if (cachedCats.length === 0) {
            const globalCatStr = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.CATEGORIES));
            if (globalCatStr) {
              const parsed = JSON.parse(globalCatStr);
              if (Array.isArray(parsed) && parsed.length > 0) {
                const scoped = parsed.filter((c: any) => c?.ledger_id === targetLedger.id);
                if (scoped.length > 0) cachedCats = scoped;
              }
            }
          }
        } catch {}

        if (cachedCats.length > 0) {
          applyCategoriesList(cachedCats, targetLedger.id);
        } else {
          applyCategoriesList(DEFAULT_CATEGORIES, targetLedger.id);
        }
      }
    }

    // (C) 載入全體家庭成員
    const memberRows = memberRes?.data;
    const memErr = memberRes?.error;
    let activeMemberRows = (!memErr && memberRows && memberRows.length > 0) ? memberRows : [];

    if (activeMemberRows.length === 0 && !isDemoLedgerId(targetLedger.id)) {
      try {
        const token = getStorageServiceToken();
        const headers = { apikey: token, Authorization: `Bearer ${token}` };
        let res = await fetch(
          `${getSupabaseUrl()}/rest/v1/ledger_members?ledger_id=eq.${targetLedger.id}&select=user_id,role,custom_name,custom_avatar,profiles(*)`,
          { headers }
        );
        if (!res.ok) {
          res = await fetch(
            `${getSupabaseUrl()}/rest/v1/ledger_members?ledger_id=eq.${targetLedger.id}&select=user_id,role,profiles(*)`,
            { headers }
          );
        }
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data) && data.length > 0) {
            activeMemberRows = data;
          }
        }
      } catch (memFallbackErr) {
        console.warn('服務權杖穿透拉取成員備援失敗:', memFallbackErr);
      }
    }

    let loadedMembers: Profile[] = [];
    if (isDemoLedgerId(targetLedger.id)) {
      // 示範體驗沙盒：成員名冊永遠嚴格鎖定為 SWEETHOME 4 位成員，杜絕任何外部第 5 人
      let parsedLocal: Profile[] | null = null;
      try {
        const localSavedMembersStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBERS}_${targetLedger.id}`);
        if (localSavedMembersStr) {
          const parsed = JSON.parse(localSavedMembersStr);
          if (Array.isArray(parsed) && parsed.length > 0) {
            parsedLocal = parsed;
          }
        }
      } catch {}
      loadedMembers = sanitizeSweethomeMembers(parsedLocal);
    } else if (activeMemberRows && activeMemberRows.length > 0) {
      loadedMembers = mapLedgerMemberRowsToProfiles(activeMemberRows, targetLedger.id, targetLedger.created_by, false);

      // deduplicateMembers 會在記憶體中自動整併 Google OAuth 影子紀錄至受保護稱謂（如「倉鼠」或「智爸」），名冊呈現始終純淨
    }

    // 若雲端已有成員，以雲端為準；離線時僅在本地記憶體中載入快取，絕不盲目向雲端 insert 避免跨帳本身分污染
    if (!isDemoLedgerId(targetLedger.id) && loadedMembers.length === 0) {
      const localSavedMembersStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBERS}_${targetLedger.id}`);
      if (localSavedMembersStr) {
        try {
          const localMembers: Profile[] = JSON.parse(localSavedMembersStr);
          const validLocals = localMembers.filter(lm =>
            isValidUUID(lm.id) &&
            !isDemoMemberProfile(lm) &&
            lm.id !== 'e6a2d1ec-3b2a-495f-b24e-71c2647d9a86' &&
            (lm.display_name || '').trim() !== '寶可夢'
          );
          if (validLocals.length > 0) {
            loadedMembers = validLocals;
          }
        } catch (err) {
          console.warn('解析本地成員快取失敗:', err);
        }
      }
    }

    // 讀取本地針對此帳本所記錄之專屬身分稱謂
    const savedLedgerUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedger.id}`);
    let targetSavedUser: Profile | null = null;
    if (savedLedgerUserStr) {
      try { targetSavedUser = JSON.parse(savedLedgerUserStr); } catch {}
    }

    setRawMembers(loadedMembers);
    let dedupedMembers = deduplicateMembers(loadedMembers, targetLedger.created_by);
    let aliasMap = buildMemberAliasMap(dedupedMembers, loadedMembers);
    let canonicalMe: Profile | undefined = undefined;

    // 雲端幽靈成員自動自癒清理：若名冊中已存在具名自訂成員，但雲端仍殘留未命名的預設「家庭成員」假人，自動自雲端抹除
    if (isConfigured && !isDemoLedgerId(targetLedger.id) && dedupedMembers.length > 0) {
      const ghostRows = activeMemberRows.filter((r: any) => {
        if (!r.profiles || r.user_id === targetLedger.created_by) return false;
        if (r.profiles.is_locked || isRealAuthEmail(r.profiles.auth_email)) return false;
        const effectiveName = (r.custom_name || '').trim() || (r.profiles.display_name || '').trim();
        return effectiveName === '家庭成員' || effectiveName === '';
      });
      if (ghostRows.length > 0) {
        for (const ghost of ghostRows) {
          removeGhostOrLeakedMemberFromCloud(
            targetLedger.id,
            ghost.user_id,
            targetLedger.created_by || undefined,
            targetLedger.created_by || authUserId
          ).then(
            () => {
              console.log(`[自癒] 已自雲端清理殘留之幽靈成員: ${ghost.user_id}`);
            },
            (err: any) => {
              console.warn('[自癒] 雲端清理幽靈成員失敗:', err);
            }
          );
        }
      }
    }

    // 🛡️ 示範成員防污染自癒防護：若在真實帳本中偵測到由示範帳本誤寫入之示範成員稱謂（例如「智爸 (爸爸)」、「豆豆 (妹妹)」），且該帳本已有正常自訂名冊，自動自真實帳本清理剔除
    const hasRealNamedMembers = dedupedMembers.some(m => {
      const n = (m.display_name || '').trim();
      return n !== '' && n !== '家庭成員' && !isDemoMemberProfile(m);
    });
    if (isConfigured && !isDemoLedgerId(targetLedger.id) && activeMemberRows && activeMemberRows.length > 0 && hasRealNamedMembers) {
      const demoLeakRows = activeMemberRows.filter((r: any) => {
        if (!r.profiles || r.user_id === targetLedger.created_by) return false;
        if (r.profiles.is_locked || isRealAuthEmail(r.profiles.auth_email)) return false;
        const effectiveName = (r.custom_name || '').trim() || r.profiles.display_name || '';
        return (
          SWEETHOME_MEMBERS.some(sm => sm.id === r.user_id) ||
          isDemoMemberProfile({ id: r.user_id, display_name: effectiveName })
        );
      });
      if (demoLeakRows.length > 0) {
        for (const leak of demoLeakRows) {
          removeGhostOrLeakedMemberFromCloud(
            targetLedger.id,
            leak.user_id,
            targetLedger.created_by || undefined,
            targetLedger.created_by || authUserId
          ).then(
            () => console.log(`[自癒] 已自真實帳本清理受污染之示範成員: ${leak.user_id}`),
            (err: any) => console.warn('[自癒] 清理污染成員失敗:', err)
          );
        }
        loadedMembers = loadedMembers.filter(lm => !demoLeakRows.some((dl: any) => dl.user_id === lm.id));
        dedupedMembers = deduplicateMembers(loadedMembers, targetLedger.created_by);
        aliasMap = buildMemberAliasMap(dedupedMembers, loadedMembers);
      }
    }

    setMemberAliasMap(aliasMap);
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ALIAS_MAP), JSON.stringify(aliasMap));
    await AsyncStorage.setItem(`${STORAGE_KEYS.ALIAS_MAP}_${targetLedger.id}`, JSON.stringify(aliasMap));

    if (dedupedMembers.length > 0) {
      setMembers(dedupedMembers);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(dedupedMembers));
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${targetLedger.id}`, JSON.stringify(dedupedMembers));

      const myMemberRow = activeMemberRows?.find((r: any) => r.user_id === authUserId);
      const isCreator = targetLedger.created_by === authUserId;
      const myDisplayName = (myMemberRow?.profiles as any)?.display_name;

      // 尋找此裝置對應的成員（按安全信賴等級由高至低嚴格比對）：
      let isUnclaimedMember = false;

      const savedLedgerUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedger.id}`);
      let targetSavedUser: Profile | null = null;
      if (savedLedgerUserStr) {
        try { targetSavedUser = JSON.parse(savedLedgerUserStr); } catch {}
      }

      // 1. 最高信賴度：此裝置已登入 Google 帳號，且此帳本名冊中有綁定相同 Google 信箱的成員
      let sessionOAuthEmail: string | null = null;
      if (!verifiedGoogleEmail && !googleUserEmailRef.current && isConfigured) {
        try {
          const { data: { session: liveSession } } = await supabase.auth.getSession();
          const liveUser = liveSession?.user;
          if (liveUser && !liveUser.is_anonymous && isRealAuthEmail(liveUser.email)) {
            sessionOAuthEmail = liveUser.email!.trim().toLowerCase();
          }
        } catch {}
      }
      const userGoogleEmail = resolveMemberMatchEmail({
        verifiedSessionEmail: verifiedGoogleEmail || sessionOAuthEmail,
        googleUserEmail: googleUserEmailRef.current,
        currentUserAuthEmail: currentUserRef.current?.auth_email || currentUser?.auth_email,
        targetSavedUserAuthEmail: targetSavedUser?.auth_email,
      });
      if (userGoogleEmail) {
        canonicalMe = dedupedMembers.find(
          m => (m.auth_email || '').trim().toLowerCase() === userGoogleEmail.trim().toLowerCase() &&
               (!m.avatar_url || (!m.avatar_url.startsWith('http://') && !m.avatar_url.startsWith('https://')))
        ) || dedupedMembers.find(
          m => (m.auth_email || '').trim().toLowerCase() === userGoogleEmail.trim().toLowerCase()
        );
      }

      // 2. 次高信賴度：本機雲端 Session (authUserId) 為該帳本建立者，或在 ledger_members 中有直接綁定紀錄
      if (!canonicalMe && isCreator) {
        canonicalMe = dedupedMembers.find(m => m.id === authUserId);
      }
      if (!canonicalMe && authUserId) {
        canonicalMe = dedupedMembers.find(
          m => m.id === authUserId || (myMemberRow && myMemberRow.user_id === m.id)
        );
      }

      // 3. 本地記憶且與本機當前暱稱相同，或已通過身分鎖定比對之快取
      if (!canonicalMe && targetSavedUser) {
        const matched = dedupedMembers.find(
          m => (isValidUUID(targetSavedUser?.id) && m.id === targetSavedUser?.id) ||
               (targetSavedUser?.display_name && (m.display_name || '').trim().toLowerCase() === targetSavedUser.display_name.trim().toLowerCase())
        );
        // 🛡️ 安全防禦：如果本地記憶的成員是管理員 (owner/admin)，但本機既非 creator 也無 Google 信箱相符，
        // 且此快取名稱與本機原本使用的稱謂不同（例如本機是「智爸」，快取卻被舊版 bug 寫成「洋洋」），
        // 則判定為非法/受污染的快取，堅決拒絕繼承！
        if (matched) {
          const isTargetAdmin = matched.role === 'owner' || matched.role === 'admin' || targetLedger.created_by === matched.id;
          const nameMatchesCurrent = currentUser?.display_name && (matched.display_name || '').trim().toLowerCase() === currentUser.display_name.trim().toLowerCase();
          if (isTargetAdmin && !nameMatchesCurrent && !userGoogleEmail && !isCreator) {
            console.warn(`[Security] 阻斷非法的管理員快取繼承: ${matched.display_name}`);
          } else {
            canonicalMe = matched;
          }
        }
      }

      // 4. 稱謂相符比對：若當前手機的 currentUser.display_name 在這個帳本的名冊中剛好存在同名成員 (例如在多本公帳都叫智爸)
      if (!canonicalMe && currentUser?.display_name) {
        const curName = (currentUser.display_name || '').trim().toLowerCase();
        canonicalMe = dedupedMembers.find(
          m => (m.display_name || '').trim().toLowerCase() === curName
        );
      }

      if (isDemoLedgerId(targetLedger.id)) {
        // 示範體驗沙盒：檢查本地記憶的角色是否為這 4 位成員之一
        if (targetSavedUser && dedupedMembers.some(m => m.id === targetSavedUser?.id)) {
          canonicalMe = dedupedMembers.find(m => m.id === targetSavedUser?.id);
        } else {
          // 否則自動對齊為示範主角智爸 (爸爸)
          canonicalMe = dedupedMembers[0];
        }
        isUnclaimedMember = false;
      } else if (!canonicalMe) {
        // 🛡️ 安全核心防線：若以上嚴格比對皆未匹配，絕對嚴禁自動退回名冊首位（dedupedMembers[0]）！
        // 否則會造成切換帳本時擅自冒用其他成員、甚至無痛繼承管理員特權的重大資安漏洞。
        isUnclaimedMember = true;
        // 以當前手機的原稱謂（例如「智爸」）保持本機身分，角色一律為一般成員（訪客），絕不賦予管理員權限
        canonicalMe = {
          id: authUserId || generateUUID(),
          display_name: currentUser?.display_name || '訪客',
          avatar_url: currentUser?.avatar_url || '👤',
          role: 'member',
          is_locked: false,
        };
      }

      // 跨裝置管理員身分統一辨識：
      const creatorRow = activeMemberRows?.find((r: any) => r.user_id === targetLedger.created_by);
      const creatorName = ((creatorRow?.profiles as any)?.display_name || '').trim().toLowerCase();
      const myName = (canonicalMe?.display_name || '').trim().toLowerCase();
      const isCreatorByName = !isUnclaimedMember && Boolean(creatorName && myName && creatorName === myName && isCreator);

      // 🛡️ 嚴格防止提權：未認領身分絕不可視為建立者
      const isMeCreator = isCreator || isCreatorByName;

      const myRow = !isUnclaimedMember
        ? activeMemberRows?.find((r: any) => r.user_id === authUserId || (canonicalMe && r.user_id === canonicalMe.id))
        : null;

      const hasAdminByName = !isUnclaimedMember && activeMemberRows?.some((r: any) => {
        const rName = ((r.profiles as any)?.display_name || '').trim().toLowerCase();
        return (r.role === 'owner' || r.role === 'admin' || r.user_id === targetLedger.created_by) && rName && rName === myName;
      });

      const isMeAdmin = !isUnclaimedMember && (
        isMeCreator ||
        (canonicalMe ? (canonicalMe.role === 'owner' || canonicalMe.role === 'admin') : false) ||
        Boolean(hasAdminByName)
      );

      let role: 'owner' | 'admin' | 'member' = isDemoLedgerId(targetLedger.id) ? 'member' : (isMeAdmin ? 'owner' : 'member');

      // 0 管理員自癒保護：若雲端帳本全體成員皆無任何管理員 (0 admin)，且本機曾記錄為管理員，自動救援恢復為 owner
      if (!isUnclaimedMember) {
        const hasAnyAdminInLedger = dedupedMembers.some(m => m.role === 'owner' || m.role === 'admin' || targetLedger.created_by === m.id);
        const savedLocalRole = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.USER_ROLE));
        if (!hasAnyAdminInLedger && (savedLocalRole === 'owner' || savedLocalRole === 'admin')) {
          role = 'owner';
        }
      }

      // 若未認領訪客，嚴禁發送 Supabase 提權更新；且僅同步實際匹配的成員列，絕不提權不相關的 authUserId
      if (
        !isUnclaimedMember &&
        role === 'owner' &&
        canonicalMe &&
        myMemberRow &&
        myMemberRow.user_id === canonicalMe.id &&
        myMemberRow.role !== 'owner' &&
        isConfigured &&
        !isDemoLedgerId(targetLedger.id)
      ) {
        supabase.from('ledger_members').update({ role: 'owner' }).eq('ledger_id', targetLedger.id).eq('user_id', canonicalMe.id).then();
      }

      if (canonicalMe && role === 'owner' && !isUnclaimedMember) {
        canonicalMe.role = 'owner';
        dedupedMembers = dedupedMembers.map(m => m.id === canonicalMe?.id || ((m.display_name || '').trim().toLowerCase() === myName) ? { ...m, role: 'owner' as const } : m);
        setMembers(dedupedMembers);
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(dedupedMembers));
        AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${targetLedger.id}`, JSON.stringify(dedupedMembers));
      }

      setUserRole(role);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), role);

      if (canonicalMe) {
        const activeMe = canonicalMe;
        setCurrentUser(activeMe);
        if (!isDemoLedgerId(targetLedger.id)) {
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(activeMe));
        }
        // 關鍵：未認領身分絕不寫入該帳本專屬記憶快取！避免將未認領狀態或冒用狀態固化
        if (!isUnclaimedMember) {
          await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedger.id}`, JSON.stringify(activeMe));
        } else {
          // 清除該帳本可能殘留的受污染快取
          await AsyncStorage.removeItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedger.id}`);
        }
        setLedgers(prev => prev.map(l => l.id === targetLedger.id ? {
          ...l,
          userDisplayName: isUnclaimedMember ? undefined : activeMe.display_name,
          userAvatar: isUnclaimedMember ? undefined : activeMe.avatar_url,
          userRole: role,
        } : l));
      }

      if (!isUnclaimedMember && unclaimedAlertedLedgerIdRef.current === targetLedger.id) {
        unclaimedAlertedLedgerIdRef.current = null;
      }

      if (isUnclaimedMember) {
        if (unclaimedAlertedLedgerIdRef.current !== targetLedger.id) {
          unclaimedAlertedLedgerIdRef.current = targetLedger.id;
          safeAlert(
            '未認領公帳身分提示',
            `您已進入「${targetLedger.name}」。\n\n您在此帳本尚未建立或認領專屬成員身分，目前以「${canonicalMe?.display_name || '訪客'}（訪客）」身分瀏覽。\n\n如需代表特定成員記帳或恢復管理員權限，請至「家庭設定」選擇身分認領或輸入安全 PIN 碼。`
          );
        }
      }

      // 若身為建立者但雲端成員身分被誤設為 member，自動在雲端校正回 owner
      if (!isUnclaimedMember && isMeCreator && myRow && myRow.role !== 'owner' && isConfigured) {
        supabase
          .from('ledger_members')
          .update({ role: 'owner' })
          .eq('ledger_id', targetLedger.id)
          .eq('user_id', myRow.user_id || authUserId)
          .then();
      }
    }

    // 排除本機已知已刪除之交易 ID（避免極端 Realtime 延遲時短暫重現）
    const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${targetLedger.id}`;
    let deletedList: string[] = [];
    try {
      const savedDeletedStr = await AsyncStorage.getItem(deletedKey);
      if (savedDeletedStr) deletedList = JSON.parse(savedDeletedStr);
    } catch {}
    const deletedSet = new Set(deletedList);
    deletedList.forEach(id => deletedTxIdsRef.current.add(id));

    // 查詢雲端墓碑表 (Tombstone)，同步全體裝置的刪除名單 (具備雙軌 anon 穿透備援)
    let cloudDeletedRows = (!deletedRes?.error && deletedRes?.data) ? deletedRes.data : [];
    if (cloudDeletedRows.length === 0 && isConfigured && !isDemoLedgerId(targetLedger.id)) {
      try {
        const token = getStorageServiceToken();
        const res = await fetch(
          `${getSupabaseUrl()}/rest/v1/deleted_transactions?ledger_id=eq.${encodeURIComponent(targetLedger.id)}&select=id&order=deleted_at.desc&limit=500`,
          { headers: { apikey: token, Authorization: `Bearer ${token}` } }
        );
        if (res.ok) {
          const anonDeleted = await res.json();
          if (Array.isArray(anonDeleted) && anonDeleted.length > 0) {
            cloudDeletedRows = anonDeleted;
          }
        }
      } catch {}
    }
    const cloudDeletedIdSet = new Set<string>();
    if (cloudDeletedRows && cloudDeletedRows.length > 0) {
      cloudDeletedRows.forEach((r: any) => {
        if (r.id) {
          cloudDeletedIdSet.add(r.id);
          deletedList.push(r.id);
          deletedSet.add(r.id);
          deletedTxIdsRef.current.add(r.id);
        }
      });
      const dedupedDeleted = Array.from(deletedSet).slice(-500);
      AsyncStorage.setItem(deletedKey, JSON.stringify(dedupedDeleted)).catch(() => {});
    }

    const healList: { id: string; paid_by: string }[] = [];

    // 單筆明細正規化轉換函式
    const transformSingleTx = (t: any): Transaction => {
      const canonicalPayer = aliasMap[t.paid_by] || dedupedMembers.find(m => m.id === t.paid_by);
      let correctedPaidBy = t.paid_by;
      const isPlaceholderPaidBy = !isValidUUID(t.paid_by) || t.paid_by.startsWith('20000000') || t.paid_by.startsWith('offline-');
      if (
        canonicalPayer &&
        isValidUUID(canonicalPayer.id) &&
        !canonicalPayer.id.startsWith('20000000') &&
        isPlaceholderPaidBy &&
        canonicalPayer.id !== t.paid_by
      ) {
        correctedPaidBy = canonicalPayer.id;
        healList.push({ id: t.id, paid_by: canonicalPayer.id });
      }

      let parsedMerchant = t.merchant;
      let parsedNote = t.note;

      // 智慧自癒修復：若 note 前綴殘留系統內部中繼標籤 (如 [memo|done:...], [remind:...])
      if (parsedNote && /^[\[［【]\s*(?:memo|remind:)[^\]］】]*[\]］】]/i.test(parsedNote)) {
        if (!parsedMerchant) {
          const match = parsedNote.match(/^[\[［【](.*?)[\]］】]\s*(.*)$/);
          if (match) {
            parsedMerchant = match[1];
          }
        }
        parsedNote = stripMemoInternalTag(parsedNote);
      } else if (!parsedMerchant && t.note) {
        const extracted = extractLegacyBracketMerchant(parsedMerchant, t.note);
        parsedMerchant = extracted.merchant;
        parsedNote = extracted.note;
      }
      let reminderDate: string | undefined = undefined;
      let reminderCalendar: CalendarSystem | undefined = t.reminder_calendar;
      let reminderRepeat: MemoRepeatFrequency | undefined = t.reminder_repeat;
      let completedBy: string | undefined = t.completed_by;
      let completedAt: string | undefined = t.completed_at;
      let resolvedType: TransactionType = t.type;
      let isPinned = Boolean(t.is_pinned);
      let reminderRelay = t.reminder_relay !== undefined ? Boolean(t.reminder_relay) : false;
      let reminderRelayOffset: number | undefined =
        t.reminder_relay_offset !== undefined && t.reminder_relay_offset !== null && Number.isFinite(t.reminder_relay_offset)
          ? Math.trunc(t.reminder_relay_offset)
          : undefined;

      const decodedMemo = decodeMemoMerchantTag(parsedMerchant);
      let reminderTarget = t.reminder_target;
      if (decodedMemo.isMemo) {
        resolvedType = 'memo';
        reminderDate = decodedMemo.reminderDate;
        reminderCalendar = decodedMemo.reminderCalendar;
        reminderRepeat = decodedMemo.reminderRepeat;
        reminderRelay = Boolean(decodedMemo.isRelay);
        reminderRelayOffset = decodedMemo.relayOffsetDays;
        if (decodedMemo.reminderTarget) reminderTarget = decodedMemo.reminderTarget;
        if (decodedMemo.completedBy) completedBy = decodedMemo.completedBy;
        if (decodedMemo.completedAt) completedAt = decodedMemo.completedAt;
        if (decodedMemo.isPinned) isPinned = true;
      } else if (t.type === 'memo' || (t.type === 'transfer' && Number(t.amount) === 0)) {
        resolvedType = 'memo';
        parsedNote = stripMemoInternalTag(t.note);
        if (t.id === 'ee400000-0000-4000-8000-000000000036') {
          reminderRelay = true;
          reminderRelayOffset = undefined;
        }
      } else if (
        parsedMerchant &&
        isValidMerchantName(parsedMerchant) &&
        shouldRecordMerchantToHistory(parsedMerchant, { note: parsedNote || t.note })
      ) {
        recordMerchant(parsedMerchant);
      }

      if (resolvedType === 'memo' && parsedNote) {
        parsedNote = stripMemoInternalTag(parsedNote);
        const memoTag = extractMemoTag(parsedNote);
        if (memoTag) recordMemoTag(memoTag);
      }

      return hydrateTransactionWithInvoice({
        ...t,
        type: resolvedType,
        reminder_date: reminderDate || t.reminder_date,
        reminder_calendar: reminderCalendar || t.reminder_calendar,
        reminder_repeat: reminderRepeat || t.reminder_repeat,
        reminder_target: reminderTarget || t.reminder_target || 'family',
        reminder_relay: reminderRelay,
        reminder_relay_offset: reminderRelay ? reminderRelayOffset : undefined,
        completed_by: completedBy || t.completed_by,
        completed_at: completedAt || t.completed_at,
        is_pinned: isPinned,
        merchant: parsedMerchant || t.merchant || undefined,
        note: parsedNote || '',
        amount: Number(t.amount),
        paid_by: correctedPaidBy,
        payer_profile: canonicalPayer || t.payer_profile,
        category: getCategoryById(t.category_id, t.category),
      });
    };

    // (D) 載入交易明細：本地快取搶先秒開 + 高效並發漸進載入海量歷史明細
    let finalTx: Transaction[] = [];
    let cloudTotalCount: number | null = null;
    let firstChunk: any[] = [];

    if (isConfigured && !isDemoLedgerId(targetLedger.id)) {
      if (!txRes?.error && txRes?.data && txRes.data.length > 0) {
        firstChunk = txRes.data;
        cloudTotalCount = txRes.count ?? null;
      }

      // 服務權杖穿透雙軌韌性備援：若客戶端因 RLS 權限受限拉取為 0 筆，無縫啟用服務權杖穿透拉取
      if (firstChunk.length === 0) {
        try {
          const token = getStorageServiceToken();
          const res = await fetch(
            `${getSupabaseUrl()}/rest/v1/transactions?ledger_id=eq.${targetLedger.id}&select=*&order=transacted_at.desc&limit=1000`,
            {
              headers: {
                apikey: token,
                Authorization: `Bearer ${token}`,
                Prefer: 'count=exact',
              },
            }
          );
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data) && data.length > 0) {
              firstChunk = data;
              const countHeader = res.headers.get('content-range');
              if (countHeader && countHeader.includes('/')) {
                const total = parseInt(countHeader.split('/')[1], 10);
                if (!isNaN(total)) cloudTotalCount = total;
              } else {
                cloudTotalCount = data.length;
              }
            }
          }
        } catch (fallbackErr) {
          console.warn('服務權杖穿透拉取明細備援失敗:', fallbackErr);
        }
      }

      if (firstChunk.length > 0) {
        const transformedFirst = firstChunk.map(transformSingleTx);
        const mergedMap = new Map<string, Transaction>();
        const localTxById = new Map<string, Transaction>();
        if (hasLocalCache && localCachedTransactions.length > 0) {
          localCachedTransactions.forEach(lt => {
            if (lt && lt.id) localTxById.set(lt.id, lt);
          });
        }

        // 讀取當前離線佇列中尚未送達雲端的更新與刪除操作，防止雲端尚未落盤的舊資料覆蓋本地最新修改
        const pendingOfflineMutations = await getOfflineQueue().catch(() => []);
        const pendingUpdateMap = new Map<string, any>();
        const pendingDeleteIdSet = new Set<string>();
        pendingOfflineMutations.forEach(m => {
          if (m.ledgerId === targetLedger.id && m.type === 'update_transaction' && m.payload?.id && m.payload?.data) {
            pendingUpdateMap.set(m.payload.id, m.payload.data);
          } else if (m.ledgerId === targetLedger.id && m.type === 'delete_transaction' && m.payload?.id) {
            pendingDeleteIdSet.add(m.payload.id);
          }
        });

        let deletedIdsChanged = false;
        transformedFirst.forEach(t => {
          // 跨裝置還原防二次誤濾：若交易已明確存在於雲端，且不在雲端墓碑表與本機待補刪佇列中，自動解除本機刪除黑名單
          if (deletedSet.has(t.id) && !cloudDeletedIdSet.has(t.id) && !pendingDeleteIdSet.has(t.id)) {
            deletedSet.delete(t.id);
            deletedTxIdsRef.current.delete(t.id);
            deletedIdsChanged = true;
          }
          if (!deletedSet.has(t.id)) {
            const localTx = localTxById.get(t.id);
            const preservedCloudFields = resolvePreservedCloudFieldsOnFetch(t, localTx);
            const pendingData = pendingUpdateMap.get(t.id);
            if (pendingData) {
              mergedMap.set(t.id, { ...t, ...preservedCloudFields, ...pendingData });
            } else {
              mergedMap.set(t.id, { ...t, ...preservedCloudFields });
            }
          }
        });
        if (deletedIdsChanged) {
          AsyncStorage.setItem(deletedKey, JSON.stringify(Array.from(deletedSet).slice(-500))).catch(() => {});
        }
        if (hasLocalCache && localCachedTransactions.length > 0) {
          // 嚴格保護：雲端已有權威明細時，本地只允許合併「真正帶有 _isPendingSync 標記之離線新記帳」
          // 或本工作階段記憶體快取已載入之全量海量歷史明細 (>1500 筆，避免切換帳本時反覆向雲端發送 2.6 萬筆重複網路請求)
          localCachedTransactions.forEach(t => {
            if (
              (Boolean((t as any)._isPendingSync) || (memCached && memCached.length > 1500)) &&
              !mergedMap.has(t.id) &&
              !deletedSet.has(t.id)
            ) {
              mergedMap.set(t.id, t);
            }
          });
        }
        finalTx = Array.from(mergedMap.values());
      } else if (hasLocalCache && localCachedTransactions.length > 0) {
        finalTx = localCachedTransactions.filter(t => !deletedSet.has(t.id));
      }
    }

    // 檢查是否有未在 aliasMap 中的付款人 ID，額外向 profiles 查詢補充
    if (finalTx && finalTx.length > 0) {
      const missingPayerIds = Array.from(new Set(
        finalTx
          .slice(0, 1000)
          .map((t: any) => t.paid_by)
          .filter((id: string) => id && isValidUUID(id) && !aliasMap[id] && !id.startsWith('20000000-0000-4000-8000'))
      ));

      if (missingPayerIds.length > 0) {
        try {
          const { data: missingProfiles } = await supabase
            .from('profiles')
            .select('*')
            .in('id', missingPayerIds);
          if (missingProfiles && missingProfiles.length > 0) {
            aliasMap = buildMemberAliasMap(dedupedMembers, loadedMembers, missingProfiles);
            setMemberAliasMap(aliasMap);
            AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ALIAS_MAP), JSON.stringify(aliasMap)).catch(() => {});
            AsyncStorage.setItem(`${STORAGE_KEYS.ALIAS_MAP}_${targetLedger.id}`, JSON.stringify(aliasMap)).catch(() => {});
          }
        } catch (e) {
          console.warn('補載入付款人 Profile 失敗:', e);
        }
      }
    }

    // 自動校正雲端 Supabase 中的歷史付款人 ID（背景執行）
    if (healList.length > 0 && !isDemoLedgerId(targetLedger.id) && isConfigured) {
      Promise.all(
        healList.map(item =>
          supabase.from('transactions').update({ paid_by: item.paid_by }).eq('id', item.id)
        )
      ).catch(err => {
        console.warn('自動修復歷史交易付款人 ID 失敗:', err);
      });
    }

    // 檢查本地是否有離線建立、尚未成功送至雲端的交易（僅補同步真正標記為 _isPendingSync 的離線新明細，絕不復活已被刪除的舊交易）
    const localSavedTxStr = await readCachedTransactionsRaw(targetLedger.id);
    if (localSavedTxStr && !isDemoLedgerId(targetLedger.id)) {
      try {
        const localTxList: Transaction[] = JSON.parse(localSavedTxStr);
        const unsyncedTx = localTxList.filter(
          lt => isValidUUID(lt.id) &&
          lt.ledger_id === targetLedger.id &&
          Boolean((lt as any)._isPendingSync) &&
          !finalTx.some(ct => ct.id === lt.id) &&
          !deletedSet.has(lt.id) &&
          !lt.id.startsWith('40000000-0000-4000-8000')
        );

        let sessionAuthUserId: string | undefined;
        try {
          const { data: { session } } = await supabase.auth.getSession();
          sessionAuthUserId = session?.user?.id;
        } catch {}

        for (const ut of unsyncedTx) {
          try {
            const safePaidBy = members.some(m => m.id === ut.paid_by)
              ? ut.paid_by
              : (canonicalMe?.id || members[0]?.id || authUserId);
            const safeCatId = categories.some(c => c.id === ut.category_id)
              ? ut.category_id
              : (categories[0]?.id || null);

            const syncPayload: any = {
              id: ut.id,
              ledger_id: ut.ledger_id,
              creator_id: ut.creator_id && !ut.creator_id.startsWith('20000000') ? ut.creator_id : (sessionAuthUserId || authUserId),
              category_id: safeCatId,
              amount: ut.amount,
              type: ut.type,
              paid_by: safePaidBy,
              transacted_at: ut.transacted_at,
              note: ut.note,
              merchant: ut.merchant || null,
              is_settled: ut.is_settled,
              reminder_target: ut.reminder_target || 'family',
              reminder_date: ut.reminder_date || null,
            };

            if (ut.payment_method) syncPayload.payment_method = ut.payment_method;
            if (ut.account_id && !ut.account_id.startsWith('50000000')) syncPayload.account_id = ut.account_id;
            if (ut.is_reconciled !== undefined) syncPayload.is_reconciled = ut.is_reconciled;

            const cleanSyncPayload = cleanTransactionForSync(
              syncPayload,
              syncPayload.creator_id,
              ut.ledger_id
            );

            let insErr: any = null;
            if (!sessionAuthUserId) {
              const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
                p_transactions: [cleanSyncPayload],
              });
              if (rpcErr || rpcRes?.success === false) {
                insErr = rpcErr || { message: rpcRes?.message || rpcRes?.error || 'RPC insert failed' };
              }
            } else {
              const directRes = await supabase.from('transactions').insert(cleanSyncPayload);
              insErr = directRes.error;
              if (insErr) {
                try {
                  const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
                    p_transactions: [cleanSyncPayload],
                  });
                  if (!rpcErr && rpcRes && rpcRes.success !== false) {
                    insErr = null;
                  }
                } catch {}
              }
            }

            if (!insErr) {
              delete (ut as any)._isPendingSync;
            } else {
              console.warn('補同步本地交易至雲端重試失敗:', insErr.message);
            }
          } catch (e) {
            console.warn('補同步本地交易至雲端失敗:', ut.id, e);
          }
          // 關鍵保證：無論當前雲端補同步是否成功，本地此筆明細均保留在 finalTx，絕不在刷新後遺失！
          finalTx.push({
            ...ut,
            category: getCategoryById(ut.category_id, ut.category),
            payer_profile: aliasMap[ut.paid_by] || dedupedMembers.find(m => m.id === ut.paid_by) || ut.payer_profile,
            payment_account: ut.account_id ? getAccountById(ut.account_id) : undefined,
          });
        }
      } catch (err) {
        console.warn('解析本地交易快取失敗:', err);
      }
    }

    // 示範體驗帳本專屬載入：優先採用該示範帳本快取，若為空則自動初始化標準示範母本，絕不被清空為 0 筆
    if (isDemoLedgerId(targetLedger.id)) {
      if (localCachedTransactions.length > 0) {
        finalTx = localCachedTransactions
          .filter(t => t && t.ledger_id === targetLedger.id)
          .map(transformSingleTx);
      }
      if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

      if (targetLedger.id === SWEETHOME_LEDGER_ID) {
        const freshDemoTxs = getSweethomeInitialTransactions();
        const fresh0026 = freshDemoTxs.find(t => t.id === 'ee400000-0000-4000-8000-000000000026');
        const idx0026 = finalTx.findIndex(t => t.id === 'ee400000-0000-4000-8000-000000000026');
        if (idx0026 !== -1 && fresh0026 && (!finalTx[idx0026].note?.includes('Costco') && !finalTx[idx0026].note?.includes('好市多'))) {
          finalTx[idx0026] = transformSingleTx(fresh0026);
        }
        finalTx = upgradeLegacyDemoTransactions(finalTx, freshDemoTxs);
        finalTx = finalTx.map(t => {
          if (t.id === 'ee400000-0000-4000-8000-000000000031' || t.id === 'ee400000-0000-4000-8000-000000000032') {
            return { ...t, is_pinned: false, merchant: t.merchant === '📌 置頂' ? (t.id === 'ee400000-0000-4000-8000-000000000031' ? '🧋 宵夜點餐' : '🧹 家事挑戰') : t.merchant };
          }
          return t;
        });
        const existingIds = new Set(finalTx.map(t => t.id));
        const missingTxs = freshDemoTxs.filter(t => !existingIds.has(t.id)).map(transformSingleTx);
        if (missingTxs.length > 0) {
          finalTx = [...missingTxs, ...finalTx];
        }

        // 🌐 示範家庭全台看板迴響：僅在官方預設雲端才同步雲端「公開生活記事與訪客留言」，自建雲端絕對隔離
        if (isConfigured && !isCustomSupabaseBackend()) {
          try {
            const { data: cloudDemoTxs } = await supabase
              .from('transactions')
              .select('*')
              .eq('ledger_id', SWEETHOME_LEDGER_ID)
              .eq('type', 'memo')
              .order('transacted_at', { ascending: false })
              .limit(50);
            if (cloudDemoTxs && cloudDemoTxs.length > 0) {
              const transformedCloud = cloudDemoTxs.map(transformSingleTx);
              const localMap = new Map(finalTx.map(t => [t.id, t]));
              for (const cTx of transformedCloud) {
                // 防污染守則：僅納入訪客公開留言或非靜態預設之新記事，嚴防舊版露營採買覆蓋本地好市多採買
                const isVisitorMemo =
                  cTx.note?.includes('#訪客留言') ||
                  (cTx.merchant && cTx.merchant.startsWith('💌')) ||
                  !cTx.id.startsWith('ee400000-');

                if (!isVisitorMemo) continue;

                if (!localMap.has(cTx.id)) {
                  finalTx.push(cTx);
                } else {
                  const local = localMap.get(cTx.id)!;
                  if (cTx.updated_at && (!local.updated_at || new Date(cTx.updated_at) > new Date(local.updated_at))) {
                    Object.assign(local, cTx);
                  }
                }
              }
            }
          } catch (demoSyncErr) {
            console.warn('同步示範看板雲端留言失敗 (不影響離線體驗):', demoSyncErr);
          }
        }

        persistTransactionsCache(finalTx, SWEETHOME_LEDGER_ID).catch(() => {});
      }
      if (finalTx.length === 0) {
        const initialDemoRaw =
          targetLedger.id === DEMO_LEDGER_ID
            ? INITIAL_TRANSACTIONS
            : getSweethomeInitialTransactions();
        finalTx = initialDemoRaw.map(transformSingleTx);
      }
    } else if (finalTx.length === 0) {
      // 雲端查詢失敗或無資料時的 Local-First 保底：絕不將本機快取的交易明細覆蓋成空陣列（嚴格限定屬於目標帳本之明細）
      if (localCachedTransactions.length > 0) {
        finalTx = localCachedTransactions.filter(t => t && t.ledger_id === targetLedger.id);
      } else {
        try {
          const savedTxStr = await AsyncStorage.getItem(`${STORAGE_KEYS.TRANSACTIONS}_${targetLedger.id}`);
          if (savedTxStr) {
            const cachedTx = JSON.parse(savedTxStr);
            if (Array.isArray(cachedTx) && cachedTx.length > 0) {
              finalTx = cachedTx.filter((t: any) => t && t.ledger_id === targetLedger.id);
            }
          }
        } catch {}
      }
    }

    // 嚴格隔離防污染：確保 finalTx 中每一筆明細皆百分之百屬於當前 targetLedger.id
    finalTx = finalTx.filter(t => t && t.ledger_id === targetLedger.id);

    // 💡 離線同步貼心回報偵測：比對本機原先快取與雲端最新狀態
    // 若在離線/背景休眠期間，有家人為本機登入成員打勾辦妥了生活待辦，於開啟 App 時自動補發溫馨粉紫泡泡！
    const prevList = transactionsRef.current && transactionsRef.current.length > 0
      ? transactionsRef.current
      : (localCachedTransactions && localCachedTransactions.length > 0 ? localCachedTransactions : []);
    const myId = currentUserRef.current?.id || authUserId;

    if (prevList.length > 0 && myId) {
      const prevMap = new Map<string, Transaction>();
      prevList.forEach(t => prevMap.set(t.id, t));

      const newlyCompletedList: Array<{
        memo: Transaction;
        completerName: string;
        title: string;
        note?: string;
      }> = [];

      finalTx.forEach(freshTx => {
        if (freshTx.type === 'memo' && freshTx.is_settled) {
          const prevTx = prevMap.get(freshTx.id);
          // 若原本在本地是未辦妥，但在雲端剛變成已辦妥
          if (prevTx && !prevTx.is_settled) {
            const creatorId = freshTx.creator_id || freshTx.paid_by || prevTx.creator_id || prevTx.paid_by;
            const completerId = freshTx.completed_by;
            const isCreator = Boolean(creatorId && creatorId === myId);
            const isFromOther = Boolean(completerId && completerId !== myId);

            if (isCreator && isFromOther && shouldShowToast(freshTx.id, 'done')) {
              const completer = getMemberById(completerId);
              const completerName = completer?.display_name || '家人';
              const memoData = parseMemoNote(freshTx.note);
              newlyCompletedList.push({
                memo: freshTx,
                completerName,
                title: memoData.title || '生活待辦',
                note: freshTx.completion_note,
              });
            }
          }
        }
      });

      if (newlyCompletedList.length === 1) {
        // 🎯 單筆待辦：詳細呈現完整事項標題與貼心留言回報
        const item = newlyCompletedList[0];
        setTimeout(() => {
          triggerLiveToast({
            id: `sync-complete-${item.memo.id}-${Date.now()}`,
            type: 'complete',
            actorName: item.completerName,
            avatar: '💌',
            title: `💌 ${item.completerName} 已為您辦妥待辦！`,
            message: item.note
              ? `「${item.title}」\n💬 貼心回報：${item.note} 🥰`
              : `已為您辦妥「${item.title}」囉！✨`,
            createdAt: Date.now(),
          });
        }, 600);
      } else if (newlyCompletedList.length > 1) {
        // 🎯 多筆待辦：智慧彙總呈現，一眼掌握所有進度，不覆蓋也不霸屏
        const first = newlyCompletedList[0];
        const count = newlyCompletedList.length;
        const allSameActor = newlyCompletedList.every(i => i.completerName === first.completerName);
        const actorLabel = allSameActor ? first.completerName : '家人';

        let summaryMsg = '';
        if (count === 2) {
          const item1 = newlyCompletedList[0];
          const item2 = newlyCompletedList[1];
          summaryMsg = `✓「${item1.title}」${item1.note ? `（${item1.note}）` : ''}\n✓「${item2.title}」${item2.note ? `（${item2.note}）` : ''}`;
        } else {
          const sampleTitles = newlyCompletedList.slice(0, 2).map(i => `「${i.title}」`).join('、');
          summaryMsg = `已一口氣搞定 ${sampleTitles} 等共 ${count} 項生活清單！✨`;
        }

        setTimeout(() => {
          triggerLiveToast({
            id: `sync-multi-complete-${Date.now()}`,
            type: 'complete',
            actorName: actorLabel,
            avatar: '💌',
            title: `💌 ${actorLabel} 一口氣為您辦妥了 ${count} 筆待辦！`,
            message: summaryMsg,
            createdAt: Date.now(),
          });
        }, 600);
      }
    }

    if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

    finalTx.sort((a, b) => (b.transacted_at > a.transacted_at ? 1 : b.transacted_at < a.transacted_at ? -1 : 0));
    transactionsRef.current = finalTx;
    setTransactions(finalTx);
    inMemoryLedgerTxCacheRef.current.set(targetLedger.id, finalTx);
    await persistTransactionsCache(finalTx, targetLedger.id);
    setIsCloudSynced(!isDemoLedgerId(targetLedger.id));
    const latestSyncedCreatedAt = getLatestCreatedAtForLedger(finalTx, targetLedger.id);
    touchLedgerLastVisited(
      targetLedger.id,
      latestSyncedCreatedAt ? [latestSyncedCreatedAt] : undefined
    ).catch(() => {});

    // 若雲端總筆數大於目前已載入筆數 (例如 25,980 > 1,000)，啟動高效游標式接力拉取，補齊海量歷史明細 (Keyset Pagination)
    const targetLedgerId = targetLedger.id;
    const needsHistoricalSync = Boolean(
      isConfigured &&
      !isDemoLedgerId(targetLedgerId) &&
      ((cloudTotalCount !== null && cloudTotalCount > finalTx.length) || (cloudTotalCount === null && firstChunk.length === 1000))
    );

    if (needsHistoricalSync) {
      const expectedTotal = cloudTotalCount || 26000;
      setHistorySyncProgress({ loaded: finalTx.length, total: expectedTotal });

      (async () => {
        try {
          const CHUNK_SIZE = 1000;
          let hasMore = true;

          // 建立累積對照表，直接在記憶體中維護即時全量資料 (不依賴 React 非同步 state updater 回調，確保計數零延遲準確)
          const accumulatedMap = new Map<string, Transaction>();
          finalTx.forEach(t => {
            if (!deletedSet.has(t.id)) accumulatedMap.set(t.id, t);
          });

          // 初始化游標：以當前已載入資料中最舊之一筆交易時間為起點
          let cursor: string | null = finalTx.length > 0 ? finalTx[finalTx.length - 1].transacted_at : null;
          let useStrictLt = false;

          while (hasMore && activeLoadingLedgerIdRef.current === targetLedgerId) {
            let rawRows: any[] | null = null;

            for (let attempt = 0; attempt <= 2; attempt++) {
              if (activeLoadingLedgerIdRef.current !== targetLedgerId) break;

              try {
                let query = supabase
                  .from('transactions')
                  .select('*')
                  .eq('ledger_id', targetLedgerId)
                  .order('transacted_at', { ascending: false })
                  .limit(CHUNK_SIZE);

                if (cursor) {
                  query = useStrictLt ? query.lt('transacted_at', cursor) : query.lte('transacted_at', cursor);
                }

                const { data, error } = await query;
                if (!error && data && data.length > 0) {
                  rawRows = data;
                  break;
                }

                // 雙軌服務權杖穿透拉取歷史分批 (REST Keyset Fallback)
                const token = getStorageServiceToken();
                let restUrl = `${getSupabaseUrl()}/rest/v1/transactions?ledger_id=eq.${targetLedgerId}&select=*&order=transacted_at.desc&limit=${CHUNK_SIZE}`;
                if (cursor) {
                  restUrl += `&transacted_at=${useStrictLt ? 'lt' : 'lte'}.${encodeURIComponent(cursor)}`;
                }

                const res = await fetch(restUrl, {
                  headers: {
                    apikey: token,
                    Authorization: `Bearer ${token}`,
                  },
                });
                if (res.ok) {
                  const d = await res.json();
                  if (Array.isArray(d) && d.length > 0) {
                    rawRows = d;
                    break;
                  }
                }

                if (attempt < 2) await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
              } catch (err) {
                if (attempt < 2) await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
              }
            }

            if (activeLoadingLedgerIdRef.current !== targetLedgerId) {
              break;
            }

            if (!rawRows || rawRows.length === 0) {
              hasMore = false;
              break;
            }

            const transformedBatch = rawRows.map(transformSingleTx);
            let newItemsCount = 0;
            transformedBatch.forEach(t => {
              if (!deletedSet.has(t.id)) {
                if (!accumulatedMap.has(t.id)) {
                  newItemsCount++;
                }
                accumulatedMap.set(t.id, t);
              }
            });

            const lastRow = rawRows[rawRows.length - 1];
            const nextCursor = lastRow?.transacted_at;

            if (newItemsCount === 0) {
              // 若整頁 1,000 筆資料皆已在累積對照表中（極端情況下剛好踩在相同時間戳），強制向前跨步 (<)
              if (nextCursor) {
                cursor = nextCursor;
                useStrictLt = true;
              } else {
                hasMore = false;
                break;
              }
            } else {
              cursor = nextCursor;
              useStrictLt = false;
            }

            const combinedList = Array.from(accumulatedMap.values());
            combinedList.sort((a, b) => (b.transacted_at > a.transacted_at ? 1 : b.transacted_at < a.transacted_at ? -1 : 0));
            const currentTotalLoaded = combinedList.length;

            inMemoryLedgerTxCacheRef.current.set(targetLedgerId, combinedList);
            setTransactions(combinedList);

            const displayTotal = cloudTotalCount || Math.max(expectedTotal, currentTotalLoaded);
            setHistorySyncProgress({ loaded: currentTotalLoaded, total: displayTotal });

            if (rawRows.length < CHUNK_SIZE || (cloudTotalCount !== null && accumulatedMap.size >= cloudTotalCount)) {
              hasMore = false;
            }
          }
        } catch (bgErr) {
          console.warn('海量歷史資料接力拉取異常:', bgErr);
        } finally {
          if (activeLoadingLedgerIdRef.current === targetLedgerId) {
            setHistorySyncProgress(null);
            const cachedAll = inMemoryLedgerTxCacheRef.current.get(targetLedgerId);
            if (cachedAll && cachedAll.length > 0) {
              persistTransactionsCache(cachedAll, targetLedgerId);
            }
          }
        }
      })();
    }

    if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

    // (E) 載入付款帳戶與卡片
    try {
      const ledgerSpecificKey = `${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${targetLedger.id}`;
      const savedLedgerAccounts = await AsyncStorage.getItem(ledgerSpecificKey);

      const accountRows = accountRes?.data;
      const accErr = accountRes?.error;
      let loadedCloudAccounts: PaymentAccount[] = (!accErr && accountRows && accountRows.length > 0)
        ? accountRows
        : [];

      if (loadedCloudAccounts.length === 0 && !isDemoLedgerId(targetLedger.id)) {
        try {
          const token = getStorageServiceToken();
          const res = await fetch(
            `${getSupabaseUrl()}/rest/v1/payment_accounts?ledger_id=eq.${targetLedger.id}&select=*&order=sort_order.asc`,
            {
              headers: {
                apikey: token,
                Authorization: `Bearer ${token}`,
              },
            }
          );
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data) && data.length > 0) {
              loadedCloudAccounts = data;
            }
          }
        } catch (accFallbackErr) {
          console.warn('服務權杖穿透拉取卡片備援失敗:', accFallbackErr);
        }
      }

      if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

      if (targetLedger.id === SWEETHOME_LEDGER_ID) {
        const savedDemo = await AsyncStorage.getItem(ledgerSpecificKey);
        let validDemoAccs: PaymentAccount[] = [];
        if (savedDemo) {
          try {
            const parsed = JSON.parse(savedDemo);
            if (Array.isArray(parsed)) {
              validDemoAccs = parsed.filter((a: any) => a && a.ledger_id === SWEETHOME_LEDGER_ID);
            }
          } catch {}
        }
        if (validDemoAccs.length > 0) {
          setPaymentAccounts(validDemoAccs);
        } else {
          setPaymentAccounts(SWEETHOME_ACCOUNTS);
          await AsyncStorage.setItem(ledgerSpecificKey, JSON.stringify(SWEETHOME_ACCOUNTS));
        }
      } else if (targetLedger.id === DEMO_LEDGER_ID) {
        const savedDemo = await AsyncStorage.getItem(ledgerSpecificKey);
        let validDemoAccs: PaymentAccount[] = [];
        if (savedDemo) {
          try {
            const parsed = JSON.parse(savedDemo);
            if (Array.isArray(parsed)) {
              validDemoAccs = parsed.filter((a: any) => a && a.ledger_id === DEMO_LEDGER_ID);
            }
          } catch {}
        }
        if (validDemoAccs.length > 0) {
          setPaymentAccounts(validDemoAccs);
        } else {
          setPaymentAccounts(DEMO_PAYMENT_ACCOUNTS);
          await AsyncStorage.setItem(ledgerSpecificKey, JSON.stringify(DEMO_PAYMENT_ACCOUNTS));
        }
      } else {
        const initKey = `${STORAGE_KEYS.ACCOUNTS_INITIALIZED}_${targetLedger.id}`;

        // 辨識舊版背景誤塞入之 4 張預設示範卡（若無任何交易綁定，自動從真實帳本清除）
        const isLegacyAutoPresetAccount = (acc: PaymentAccount): boolean => {
          if (!acc) return false;
          if (
            acc.name === '富邦 Costco 聯名卡' &&
            acc.type === 'credit_card' &&
            acc.last_four_digits === '8829' &&
            Number(acc.billing_cycle_date) === 15
          ) {
            return true;
          }
          if (
            acc.name === '國泰 CUBE 卡' &&
            acc.type === 'credit_card' &&
            acc.last_four_digits === '1234' &&
            Number(acc.billing_cycle_date) === 27
          ) {
            return true;
          }
          if (
            acc.name === '爸爸悠遊卡' &&
            acc.type === 'stored_value' &&
            Number(acc.balance) === 350 &&
            acc.color === '#0284C7'
          ) {
            return true;
          }
          if (
            acc.name === '媽媽悠遊卡' &&
            acc.type === 'stored_value' &&
            Number(acc.balance) === 500 &&
            acc.color === '#EC4899'
          ) {
            return true;
          }
          return false;
        };

        const ledgerTxs = inMemoryLedgerTxCacheRef.current.get(targetLedger.id) || [];
        const usedAccountIds = new Set<string>();
        for (const tx of ledgerTxs) {
          if (tx.account_id) usedAccountIds.add(tx.account_id);
        }

        if (loadedCloudAccounts.length > 0) {
          let scopedCloudAccs = loadedCloudAccounts.filter(a => a.ledger_id === targetLedger.id);

          // 自動清理舊版誤塞入真實帳本之無交易預設示範卡與重複卡片
          const pollutedIds: string[] = [];
          const seenKeys = new Set<string>();
          scopedCloudAccs = scopedCloudAccs.filter(acc => {
            if (isLegacyAutoPresetAccount(acc) && !usedAccountIds.has(acc.id)) {
              pollutedIds.push(acc.id);
              return false;
            }
            const dedupeKey = `${(acc.name || '').trim()}|${acc.type || ''}|${acc.last_four_digits || ''}|${acc.user_id || ''}`;
            if (seenKeys.has(dedupeKey) && !usedAccountIds.has(acc.id)) {
              pollutedIds.push(acc.id);
              return false;
            }
            seenKeys.add(dedupeKey);
            return true;
          });

          if (pollutedIds.length > 0 && isConfigured && !isDemoLedgerId(targetLedger.id)) {
            (async () => {
              for (const pid of pollutedIds) {
                try {
                  await supabase.rpc('secure_delete_payment_account', { p_account_id: pid });
                } catch {}
              }
              try {
                await supabase.from('payment_accounts').delete().in('id', pollutedIds);
              } catch {}
            })();
          }

          // 🛡️ 卡片持有人自癒校正：修復歷史因去重或備份導入誤將個人專用卡設為 null 之異常
          let healedAny = false;
          scopedCloudAccs = scopedCloudAccs.map(acc => {
            let targetUserId = acc.user_id;
            if (targetUserId) {
              const canonical = aliasMap[targetUserId] || dedupedMembers.find(m => m.id === targetUserId);
              if (canonical && canonical.id !== targetUserId) {
                healedAny = true;
                return { ...acc, user_id: canonical.id };
              }
              return acc;
            }
            // 若 user_id 為空（且非示範家庭公帳），嘗試智慧反查
            if (targetLedger.id !== SWEETHOME_LEDGER_ID && acc.name !== '富邦家庭公帳') {
              // 1. 卡片名稱匹配成員稱謂（例如「瑩市民卡」-> 瑩媽、「智市民卡」-> 智爸）
              const matchedByName = dedupedMembers.find(m => {
                const dName = (m.display_name || '').trim();
                if (!dName) return false;
                return acc.name.includes(dName) || (dName.length >= 1 && acc.name.startsWith(dName[0]));
              });
              if (matchedByName) {
                healedAny = true;
                return { ...acc, user_id: matchedByName.id };
              }
              // 2. 伴隨卡推導（例如「富邦J悠遊卡」跟隨「富邦J卡」持有人、「U熊悠遊卡」跟隨「玉山U熊卡」持有人）
              if (acc.name.includes('悠遊卡')) {
                const baseName = acc.name.replace('悠遊卡', '').trim();
                const parent = scopedCloudAccs.find(p => p.id !== acc.id && p.name.includes(baseName) && p.user_id);
                if (parent && parent.user_id) {
                  healedAny = true;
                  return { ...acc, user_id: parent.user_id };
                }
              }
            }
            return acc;
          });

          if (healedAny && isConfigured && !isDemoLedgerId(targetLedger.id)) {
            for (const acc of scopedCloudAccs) {
              if (acc.user_id) {
                supabase.from('payment_accounts').update({ user_id: acc.user_id, updated_at: new Date().toISOString() }).eq('id', acc.id).then();
              }
            }
          }

          let localCachedAccounts: PaymentAccount[] = [];
          if (savedLedgerAccounts) {
            try {
              const parsedLocal = JSON.parse(savedLedgerAccounts);
              if (Array.isArray(parsedLocal)) {
                localCachedAccounts = parsedLocal;
              }
            } catch {}
          }
          scopedCloudAccs = mergeCloudPaymentAccountsWithLocal(scopedCloudAccs, localCachedAccounts);

          setPaymentAccounts(scopedCloudAccs);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS), JSON.stringify(scopedCloudAccs));
          await AsyncStorage.setItem(ledgerSpecificKey, JSON.stringify(scopedCloudAccs));
          await AsyncStorage.setItem(initKey, 'true');
        } else if (savedLedgerAccounts) {
          // 離線快取卡片：優先保全本地既有卡片資料，並過濾誤塞入之無交易預設示範卡
          try {
            const parsed = JSON.parse(savedLedgerAccounts);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const scopedLocalAccs = parsed.filter(
                (a: any) => a && a.ledger_id === targetLedger.id && !(isLegacyAutoPresetAccount(a) && !usedAccountIds.has(a.id))
              );
              setPaymentAccounts(scopedLocalAccs);
              await AsyncStorage.setItem(ledgerSpecificKey, JSON.stringify(scopedLocalAccs));
            } else {
              setPaymentAccounts([]);
            }
          } catch {
            setPaymentAccounts([]);
          }
          await AsyncStorage.setItem(initKey, 'true');
        } else {
          // 全新建立或雲端無卡片的真實帳本：一律保持純淨 0 張卡片，絕不自動塞入預設示範卡片
          setPaymentAccounts([]);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS), JSON.stringify([]));
          await AsyncStorage.setItem(ledgerSpecificKey, JSON.stringify([]));
          await AsyncStorage.setItem(initKey, 'true');
        }
      }
    } catch (accLoadErr) {
      console.warn('載入雲端付款帳戶失敗，使用本地快取:', accLoadErr);
    }

    // (E-2) 載入自訂/常用付款方式 (定義雲端共享，開關各自獨立)
    try {
      const methodLedgerKey = `${STORAGE_KEYS.PAYMENT_METHODS}_${targetLedger.id}`;
      const savedMethodsStr = (await AsyncStorage.getItem(methodLedgerKey)) || (await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.PAYMENT_METHODS)));
      let localSaved: CustomPaymentMethod[] = [];
      if (savedMethodsStr) {
        try {
          const parsed = JSON.parse(savedMethodsStr);
          if (Array.isArray(parsed) && parsed.length > 0) {
            localSaved = parsed;
          }
        } catch {}
      }

      let cloudMethods: any[] = (!methodRes?.error && Array.isArray(methodRes?.data) && methodRes.data.length > 0) ? methodRes.data : [];
      let cloudFetchSuccess = Boolean(!methodRes?.error && methodRes?.data);

      if (isConfigured && !isDemoLedgerId(targetLedger.id)) {

        // 服務權杖穿透雙軌韌性備援：若客戶端因 RLS 權限受限拉取為 0 筆，無縫啟用服務權杖穿透拉取
        if (cloudMethods.length === 0) {
          try {
            const token = getStorageServiceToken();
            const res = await fetch(
              `${getSupabaseUrl()}/rest/v1/payment_methods?ledger_id=eq.${targetLedger.id}&select=*&order=sort_order.asc`,
              {
                headers: {
                  apikey: token,
                  Authorization: `Bearer ${token}`,
                },
              }
            );
            if (res.ok) {
              const d = await res.json();
              if (Array.isArray(d) && d.length > 0) {
                cloudMethods = d;
                cloudFetchSuccess = true;
              }
            }
          } catch (pmFallbackErr) {
            console.warn('服務權杖穿透拉取付款方式失敗:', pmFallbackErr);
          }
        }

        // 若為管理員，自動檢查本地是否有尚未上雲的自訂付款方式（例如先前本機建立的 Google Pay），自動補登至雲端
        if (effectiveIsOwner && cloudFetchSuccess && localSaved.length > 0) {
          const localCustoms = localSaved.filter(m => !m.is_system);
          const missingInCloud = localCustoms.filter(lm => !cloudMethods.some(cm => cm.id === lm.id || cm.name === lm.name));
          if (missingInCloud.length > 0) {
            try {
              const toInsert = missingInCloud.map(m => ({
                id: m.id,
                ledger_id: targetLedger.id,
                name: m.name,
                icon: m.icon || '📱',
                color: m.color || '#0055B8',
                type: m.type || (m.supports_credit_card ? 'e_wallet' : 'other'),
                supports_credit_card: !!m.supports_credit_card,
                is_system: false,
                sort_order: m.sort_order || 99,
              }));
              await supabase.from('payment_methods').upsert(toInsert);
              cloudMethods.push(...toInsert);
            } catch (syncErr) {
              console.warn('自動同步本地付款方式至雲端失敗:', syncErr);
            }
          }
        }
      }

      // 組裝全體可用定義 (自動依照名稱或已知 UUID 去重，防止自訂與預設重複)
      const existingNames = new Set(DEFAULT_PAYMENT_METHODS.map(m => m.name.trim().toLowerCase()));
      const customCloudMethods = cloudMethods.filter(cm => {
        if (!cm.name) return false;
        if (KNOWN_PAYMENT_METHOD_UUIDS[cm.id]) return false;
        return !existingNames.has(cm.name.trim().toLowerCase());
      });

      const allDefs: CustomPaymentMethod[] = [
        ...DEFAULT_PAYMENT_METHODS,
        ...customCloudMethods.map(cm => ({
          id: cm.id,
          ledger_id: targetLedger.id,
          name: cm.name,
          icon: cm.icon || '📱',
          color: cm.color || '#0055B8',
          type: cm.type || 'e_wallet',
          supports_credit_card: !!cm.supports_credit_card,
          is_enabled: true,
          is_system: false,
          sort_order: cm.sort_order || 99,
          created_at: cm.created_at,
        })),
      ];

      // 若雲端連線失敗，保留本地既有自訂項目以防離線遺失
      if (!cloudFetchSuccess && localSaved.length > 0) {
        localSaved.filter(m => !m.is_system).forEach(cm => {
          if (!allDefs.some(d => d.id === cm.id)) {
            allDefs.push(cm);
          }
        });
      }

      if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

      const merged = mergePaymentMethods(allDefs, localSaved);
      setPaymentMethods(merged);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_METHODS), JSON.stringify(merged));
      await AsyncStorage.setItem(methodLedgerKey, JSON.stringify(merged));
    } catch (methodErr) {
      console.warn('載入付款方式失敗:', methodErr);
    }

    // (E-3) 載入週期扣款規則 (嚴格綁定 targetLedger.id，絕不跨帳本共享)
    try {
      const recurringLedgerKey = `${STORAGE_KEYS.RECURRING_RULES}_${targetLedger.id}`;
      let loadedRules: RecurringRule[] = [];

      // 1. 若有雲端資料表支援，優先自雲端取得該帳本之週期規則
      if (isConfigured && !isDemoLedgerId(targetLedger.id)) {
        const cloudRules = ruleRes?.data;
        const cloudErr = ruleRes?.error;
        if (!cloudErr && Array.isArray(cloudRules) && cloudRules.length > 0) {
          loadedRules = cloudRules;
        }

        // 服務權杖穿透雙軌韌性備援：若客戶端因 RLS 權限受限拉取為 0 筆，無縫啟用服務權杖穿透拉取
        if (loadedRules.length === 0) {
          try {
            const token = getStorageServiceToken();
            const res = await fetch(
              `${getSupabaseUrl()}/rest/v1/recurring_rules?ledger_id=eq.${targetLedger.id}&select=*&order=created_at.desc`,
              {
                headers: {
                  apikey: token,
                  Authorization: `Bearer ${token}`,
                },
              }
            );
            if (res.ok) {
              const d = await res.json();
              if (Array.isArray(d) && d.length > 0) {
                loadedRules = d;
              }
            }
          } catch {}
        }
      }

      // 2. 若雲端未取得或無雲端表，自該帳本專屬本機快取讀取
      if (loadedRules.length === 0) {
        const savedRecurringStr = await AsyncStorage.getItem(recurringLedgerKey);
        if (savedRecurringStr) {
          try {
            const parsed = JSON.parse(savedRecurringStr);
            if (Array.isArray(parsed)) {
              // 關鍵隔離防護：只保留明確歸屬於 targetLedger.id 的規則，排除任何跨帳本洩漏的規則
              loadedRules = parsed.filter((r: any) => r.ledger_id === targetLedger.id);
            }
          } catch {}
        }
      }

      // 3. 若為 DEMO/SWEETHOME 帳本且從無規則紀錄或缺少示範分期，提供預設示範規則；真實帳本則維持空白（使用者自訂或點擊預設導入）
      if (targetLedger.id === SWEETHOME_LEDGER_ID && (loadedRules.length === 0 || !loadedRules.some(r => r.is_installment))) {
        loadedRules = getSweethomeRecurringRules();
      } else if (loadedRules.length === 0 && targetLedger.id === DEMO_LEDGER_ID) {
        loadedRules = DEMO_RECURRING_RULES;
      }

      if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

      setRecurringRules(loadedRules);
      // 僅存入目標帳本專屬快取，絕不寫入全域無前綴 key，避免污染其他帳本
      await AsyncStorage.setItem(recurringLedgerKey, JSON.stringify(loadedRules));
    } catch (recErr) {
      console.warn('載入週期扣款規則失敗:', recErr);
    }

    // (E-4) 載入成員裝置清單並為本機自動登記心跳 (非同步背景執行，不阻塞主畫面下拉轉圈)
    try {
      const activeMemberId = canonicalMe?.id || authUserId;
      registerDevice(activeMemberId, targetLedger.id)
        .then(() => fetchMemberDevices(targetLedger.id, activeMemberId))
        .catch(() => {});
    } catch (devErr) {
      console.warn('背景登記成員裝置失敗:', devErr);
    }

    if (activeLoadingLedgerIdRef.current !== targetLedger.id) return;

    // (F) Realtime 訂閱
    setupRealtimeSubscription(targetLedger.id);
  };

  // 重新向雲端拉取並刷新當前使用者名下的所有公帳清單 (支援 Google 信箱全庫自動反查與跨裝置同步)
  const refreshLedgerList = async (): Promise<{ success: boolean; count: number; message?: string; requiresReauth?: boolean }> => {
    try {
      if (!isConfigured) return { success: false, count: 0, message: '未連線至雲端資料庫' };
      let { data: { session } } = await supabase.auth.getSession();
      const authUser = session?.user;
      const sessionOAuthEmail =
        authUser?.email && !authUser.is_anonymous && isRealAuthEmail(authUser.email)
          ? authUser.email.trim().toLowerCase()
          : null;

      let candidateUserIds = authUser ? [authUser.id] : [];
      let lookupEmail: string | undefined = sessionOAuthEmail || undefined;

      if (!lookupEmail && googleUserEmail && isRealAuthEmail(googleUserEmail)) {
        lookupEmail = googleUserEmail.trim().toLowerCase();
      }

      if (!lookupEmail) {
        try {
          const savedGoogleEmail = await AsyncStorage.getItem(scopedKey('@family_ledger_google_email'));
          if (savedGoogleEmail && isRealAuthEmail(savedGoogleEmail)) {
            lookupEmail = savedGoogleEmail.trim().toLowerCase();
          }
        } catch {}
      }

      if (!lookupEmail) {
        try {
          const savedUserStr = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.CURRENT_USER));
          if (savedUserStr) {
            const u = JSON.parse(savedUserStr);
            if (u?.auth_email && isRealAuthEmail(u.auth_email)) {
              lookupEmail = u.auth_email.trim().toLowerCase();
            }
          }
        } catch {}
      }

      if (!lookupEmail && authUser?.id) {
        try {
          const { data: myProf } = await supabase
            .from('profiles')
            .select('auth_email')
            .eq('id', authUser.id)
            .maybeSingle();
          if (myProf?.auth_email && isRealAuthEmail(myProf.auth_email)) {
            lookupEmail = myProf.auth_email.trim().toLowerCase();
          }
        } catch {}
      }

      if (!lookupEmail && !authUser) {
        return { success: false, count: 0, message: '尚未登入或未連結 Google 帳號' };
      }

      let rpcFailureMessage = '';
      if (lookupEmail) {
        // 🚀 優先走「專屬安全通行管道 (RPC)」一次性拉取名下全部授權公帳清單
        try {
          const { data: rpcRes, error: rpcErr } = await supabase.rpc('get_user_authorized_ledgers', {
            p_email: lookupEmail.toLowerCase(),
            p_link_user_id: authUser?.id || null,
          });
          if (!rpcErr && isUnverifiedSessionRpcResult(rpcRes)) {
            setIsGoogleAuthenticated(false);
            setGoogleUserEmail(null);
            googleUserEmailRef.current = null;
            AsyncStorage.removeItem(scopedKey('@family_ledger_google_email')).catch(() => {});
            return {
              success: false,
              count: 0,
              requiresReauth: true,
              message: 'Google 登入驗證已過期，請重新點擊「使用 Google 帳號一鍵登入」以同步名下家庭公帳。',
            };
          }
          if (!rpcErr && rpcRes?.success && Array.isArray(rpcRes.ledgers) && rpcRes.ledgers.length > 0) {
            const verifiedEmail =
              (typeof rpcRes.email === 'string' && isRealAuthEmail(rpcRes.email)
                ? rpcRes.email
                : lookupEmail
              ).trim().toLowerCase();
            setIsGoogleAuthenticated(true);
            setGoogleUserEmail(verifiedEmail);
            googleUserEmailRef.current = verifiedEmail;
            AsyncStorage.setItem(scopedKey('@family_ledger_google_email'), verifiedEmail).catch(() => {});

            const mappedLedgers: Ledger[] = rpcRes.ledgers.map((l: any) => ({
              ...l,
              userRole: l.userRole || (authUser && l.created_by === authUser.id ? 'owner' : 'member'),
              userDisplayName: l.userDisplayName || '',
              userAvatar: l.userAvatar || '',
            }));

            setLedgers(prev => {
              const merged = mergeLedgerListSafely(prev, mappedLedgers);
              AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(merged)).catch(() => {});
              return merged;
            });
            return { success: true, count: mappedLedgers.length };
          }
          if (rpcErr?.message) {
            rpcFailureMessage = rpcErr.message;
          } else if (rpcRes && rpcRes.success === false && rpcRes.message) {
            rpcFailureMessage = String(rpcRes.message);
          }
        } catch (rpcEx: any) {
          rpcFailureMessage = rpcEx?.message || 'rpc_error';
          console.warn('專屬安全通行管道呼叫失敗，啟用備援通道:', rpcEx);
        }

        try {
          const { data: boundProfiles } = await supabase
            .from('profiles')
            .select('id')
            .eq('auth_email', lookupEmail.toLowerCase());
          if (boundProfiles && boundProfiles.length > 0) {
            candidateUserIds = [...new Set([...candidateUserIds, ...boundProfiles.map(p => p.id)])];
          }
        } catch (e) {
          console.warn('反查 Google 綁定帳本身分失敗:', e);
        }
      }

      let memberLedgers: any[] | null = null;
      const { data: clientMemberLedgers } = await supabase
        .from('ledger_members')
        .select('ledger_id, role, joined_at, ledgers(*), profiles(*)')
        .in('user_id', candidateUserIds)
        .order('joined_at', { ascending: false });

      if (clientMemberLedgers && clientMemberLedgers.length > 0) {
        memberLedgers = clientMemberLedgers;
      }

      try {
        const token = getStorageServiceToken();
        const inList = candidateUserIds.map(id => encodeURIComponent(id)).join(',');
        const res = await fetch(
          `${getSupabaseUrl()}/rest/v1/ledger_members?user_id=in.(${inList})&select=ledger_id,role,joined_at,ledgers(*),profiles(*)&order=joined_at.desc`,
          { headers: { apikey: token, Authorization: `Bearer ${token}` } }
        );
        if (res.ok) {
          const anonMemberLedgers = await res.json();
          if (Array.isArray(anonMemberLedgers) && (!memberLedgers || anonMemberLedgers.length >= memberLedgers.length)) {
            memberLedgers = [...(memberLedgers || []), ...anonMemberLedgers];
          }
        }
      } catch {}

      let validMemberLedgers = (memberLedgers || []).map((m: any) => {
        if (m.ledgers && isValidUUID(m.ledgers.id)) return m;
        if (m.ledger_id && isValidUUID(m.ledger_id)) {
          // 嘗試從本地快取或當前帳本中還原帳本名稱
          const cached = ledgers.find(l => l.id === m.ledger_id) || (currentLedger.id === m.ledger_id ? currentLedger : null);
          if (cached) {
            return { ...m, ledgers: cached };
          }
        }
        return m;
      }).filter((m: any) => m.ledgers && isValidUUID(m.ledgers.id));

      try {
        const { data: createdLedgers } = await supabase
          .from('ledgers')
          .select('*')
          .in('created_by', candidateUserIds);
        if (createdLedgers && createdLedgers.length > 0) {
          for (const cl of createdLedgers) {
            const exists = validMemberLedgers.some((m: any) => {
              const lObj = Array.isArray(m.ledgers) ? m.ledgers[0] : m.ledgers;
              return lObj?.id === cl.id || m.ledger_id === cl.id;
            });
            if (!exists) {
              validMemberLedgers.push({
                ledger_id: cl.id,
                role: 'owner',
                joined_at: cl.created_at || new Date().toISOString(),
                ledgers: cl,
                profiles: null,
              } as any);
            }
          }
        }
      } catch (e) {
        console.warn('反查建立之帳本失敗:', e);
      }

      const ledgerMap = new Map<string, any>();
      for (const m of validMemberLedgers) {
        const lObj = Array.isArray(m.ledgers) ? m.ledgers[0] : m.ledgers;
        const lId = m.ledger_id || lObj?.id;
        if (!lId) continue;
        if (!ledgerMap.has(lId)) {
          ledgerMap.set(lId, m);
        } else {
          const existing = ledgerMap.get(lId);
          const prof = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
          const isCustom = prof?.avatar_url && !prof.avatar_url.startsWith('http');
          const existingProf = Array.isArray(existing.profiles) ? existing.profiles[0] : existing.profiles;
          const existingIsUrl = existingProf?.avatar_url && existingProf.avatar_url.startsWith('http');
          if (isCustom || existingIsUrl) {
            ledgerMap.set(lId, m);
          }
        }
      }
      const uniqueMemberLedgers = Array.from(ledgerMap.values());

      const allUserLedgers: Ledger[] = await Promise.all(uniqueMemberLedgers.map(async (m: any) => {
        const l = (Array.isArray(m.ledgers) ? m.ledgers[0] : m.ledgers) as unknown as Ledger;
        const isCreator = Boolean(authUser?.id && l.created_by === authUser.id);
        let savedName = '';
        let savedAvatar = '';
        try {
          const savedUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${l.id}`);
          if (savedUserStr) {
            const u = JSON.parse(savedUserStr);
            savedName = u.display_name;
            savedAvatar = u.avatar_url;
          }
        } catch {}
        if (!savedName && m.profiles) {
          const prof = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
          if (prof?.display_name && (!prof.avatar_url || !prof.avatar_url.startsWith('http'))) {
            savedName = prof.display_name;
            savedAvatar = prof.avatar_url;
          }
        }
        if (!savedName && lookupEmail) {
          try {
            let bMems: any[] | null = null;
            const { data: clientBMems } = await supabase
              .from('ledger_members')
              .select('profiles(id, display_name, avatar_url, auth_email)')
              .eq('ledger_id', l.id);

            if (clientBMems && clientBMems.length > 0) {
              bMems = clientBMems;
            } else {
              try {
                const token = getStorageServiceToken();
                const res = await fetch(
                  `${getSupabaseUrl()}/rest/v1/ledger_members?ledger_id=eq.${encodeURIComponent(l.id)}&select=profiles(id,display_name,avatar_url,auth_email)`,
                  { headers: { apikey: token, Authorization: `Bearer ${token}` } }
                );
                if (res.ok) {
                  const anonBMems = await res.json();
                  if (Array.isArray(anonBMems)) bMems = anonBMems;
                }
              } catch {}
            }

            if (bMems && bMems.length > 0) {
              const match = bMems.find((bm: any) => {
                const bp = Array.isArray(bm.profiles) ? bm.profiles[0] : bm.profiles;
                return bp && (bp.auth_email || '').toLowerCase() === lookupEmail.toLowerCase() &&
                       (!bp.avatar_url || !bp.avatar_url.startsWith('http'));
              });
              if (match) {
                const bp = Array.isArray(match.profiles) ? match.profiles[0] : match.profiles;
                savedName = bp.display_name;
                savedAvatar = bp.avatar_url;
              }
            }
          } catch {}
        }
        let ledgerReadOnly = Boolean(l.is_read_only || l.description?.includes('[READ_ONLY]'));
        try {
          const savedReadOnly = await AsyncStorage.getItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${l.id}`);
          if (savedReadOnly === 'true') ledgerReadOnly = true;
        } catch {}
        return {
          ...l,
          is_read_only: ledgerReadOnly,
          userRole: (isCreator ? 'owner' : m.role) as any,
          userDisplayName: savedName,
          userAvatar: savedAvatar,
        };
      }));

      if (allUserLedgers.length > 0) {
        const onlyDemoReturned = !allUserLedgers.some(l => !isDemoLedgerId(l.id));
        if (!sessionOAuthEmail && rpcFailureMessage && onlyDemoReturned) {
          return {
            success: false,
            count: 0,
            message: rpcFailureMessage || '連線逾時，請稍後重試',
          };
        }
        setLedgers(prev => {
          const merged = mergeLedgerListSafely(prev, allUserLedgers);
          AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(merged)).catch(() => {});
          return merged;
        });
      }
      return { success: true, count: allUserLedgers.length };
    } catch (e: any) {
      console.warn('刷新公帳清單失敗:', e);
      return { success: false, count: 0, message: e?.message };
    }
  };

  // 判定當前帳本是否為體驗沙盒帳本
  const isDemoLedger = isDemoLedgerId(currentLedger?.id);

  // 一鍵還原 SWEETHOME 體驗帳本至標準初始母本
  const resetDemoLedger = async () => {
    try {
      const demoTxs = getSweethomeInitialTransactions().map(hydrateTransactionWithInvoice);
      const demoAccounts = SWEETHOME_ACCOUNTS;
      const demoRules = getSweethomeRecurringRules();
      const demoTimetables = getSweethomeTimetables();

      setTransactions(demoTxs);
      setPaymentAccounts(demoAccounts);
      setRecurringRules(demoRules);
      setTimetables(demoTimetables);
      setMembers(SWEETHOME_MEMBERS);
      setCurrentUser(SWEETHOME_MEMBERS[0]);
      setInviteCode(SWEETHOME_INVITE_CODE);

      // 同步更新本機快取
      await persistTransactionsCache(demoTxs, SWEETHOME_LEDGER_ID);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), SWEETHOME_INVITE_CODE);
      await AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(demoAccounts));
      await AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(demoRules));
      await AsyncStorage.setItem(scopedKey(`${STORAGE_KEYS.TIMETABLES}_${SWEETHOME_LEDGER_ID}`), JSON.stringify(demoTimetables));
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(SWEETHOME_MEMBERS));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(SWEETHOME_MEMBERS[0]));
      const demoDeleted = getSweethomeInitialDeletedTransactions();
      const activeDemoId =
        currentLedgerRef.current?.id && isDemoLedgerId(currentLedgerRef.current.id)
          ? currentLedgerRef.current.id
          : SWEETHOME_LEDGER_ID;
      const demoIdsToReset = Array.from(new Set([SWEETHOME_LEDGER_ID, activeDemoId]));
      for (const dId of demoIdsToReset) {
        const scopedDeleted = demoDeleted.map((r) => ({
          ...r,
          ledger_id: dId,
          snapshot: r.snapshot ? { ...r.snapshot, ledger_id: dId } : r.snapshot,
        }));
        await AsyncStorage.setItem(`${STORAGE_KEYS.DELETED_TX_SNAPSHOTS}_${dId}`, JSON.stringify(scopedDeleted));
        await AsyncStorage.setItem(`${DEMO_RECYCLE_BIN_SEEDED_KEY}_${dId}`, '1');
        await AsyncStorage.setItem(`${STORAGE_KEYS.DELETED_TX_IDS}_${dId}`, JSON.stringify([]));
      }
      deletedTxIdsRef.current.clear();

      triggerLiveToast({
        id: `reset-demo-${Date.now()}`,
        type: 'complete',
        actorName: '示範帳本',
        avatar: '🔄',
        title: '示範資料已還原！',
        message: `SWEETHOME 已恢復至初始乾淨的 ${demoTxs.length} 筆家庭紀錄。`,
        createdAt: Date.now(),
      });
    } catch (e) {
      console.warn('還原示範資料失敗:', e);
    }
  };

  // 2. 當連線設定具備時，啟動 Supabase 身分驗證與雲端即時同步
  const initLedger = async () => {
    try {
      await initSupabaseEndpoint();
      setActiveEndpoint(getActiveEndpointInfo());
      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        // Web 端 AsyncStorage 非同步讀取 localStorage，給予多次漸進式重試，杜絕太早放棄而建立新匿名帳號
        for (let i = 0; i < 4; i++) {
          await new Promise(r => setTimeout(r, 150));
          const retryGet = await supabase.auth.getSession();
          if (retryGet.data?.session) {
            session = retryGet.data.session;
            break;
          }
        }
        if (!session) {
          const { data: anonData, error: anonError } = await supabase.auth.signInAnonymously();
          if (anonError) {
            console.warn('Supabase 匿名登入失敗:', anonError.message);
            return;
          }
          session = anonData.session;
        }
      }

      const authUser = session?.user;
      if (!authUser || !isMountedRef.current) return;

      let savedGoogleEmail = '';
      try {
        savedGoogleEmail = (await AsyncStorage.getItem(scopedKey('@family_ledger_google_email'))) || '';
        if (!savedGoogleEmail) {
          const savedUserStr = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.CURRENT_USER));
          if (savedUserStr) {
            const u = JSON.parse(savedUserStr);
            if (u?.auth_email && isRealAuthEmail(u.auth_email)) {
              savedGoogleEmail = u.auth_email.trim().toLowerCase();
            }
          }
        } else if (!isRealAuthEmail(savedGoogleEmail)) {
          savedGoogleEmail = '';
        } else {
          savedGoogleEmail = savedGoogleEmail.trim().toLowerCase();
        }
      } catch {}

      const sessionOAuthEmail =
        authUser?.email && !authUser.is_anonymous && isRealAuthEmail(authUser.email)
          ? authUser.email.trim().toLowerCase()
          : null;

      if (sessionOAuthEmail) {
        setIsGoogleAuthenticated(true);
        setGoogleUserEmail(sessionOAuthEmail);
        googleUserEmailRef.current = sessionOAuthEmail;
        AsyncStorage.setItem(scopedKey('@family_ledger_google_email'), sessionOAuthEmail).catch(() => {});
      } else {
        setIsGoogleAuthenticated(false);
        setGoogleUserEmail(null);
        googleUserEmailRef.current = null;
      }

        // 使用者 Profile 初始化
        let savedLocalName = '';
        let savedLocalAvatar = '';
        try {
          const savedUserStr = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.CURRENT_USER));
          if (savedUserStr) {
            const u = JSON.parse(savedUserStr);
            if (u?.display_name && u.display_name.trim() !== '家庭成員' && !isDemoMemberProfile(u)) {
              savedLocalName = u.display_name.trim();
              savedLocalAvatar = u.avatar_url;
            }
          }
        } catch {}

        const { data: existingProfile } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', authUser.id)
          .maybeSingle();

        let myProfile: Profile;
        if (!existingProfile) {
          const fallbackName = savedLocalName ||
            (authUser as any)?.user_metadata?.full_name ||
            (authUser as any)?.user_metadata?.name ||
            (authUser?.email ? authUser.email.split('@')[0] : '家庭成員');
          const fallbackAvatar = savedLocalAvatar || (authUser as any)?.user_metadata?.avatar_url || '👤';
          myProfile = {
            id: authUser.id,
            email: authUser.email || undefined,
            display_name: fallbackName,
            avatar_url: fallbackAvatar,
          };
          await supabase.from('profiles').upsert(myProfile);
        } else {
          // 若 Profile 為預設「家庭成員」或曾受示範稱謂污染，且本地記有真實稱謂，自動洗淨修復為真實稱謂
          if ((existingProfile.display_name === '家庭成員' || isDemoMemberProfile(existingProfile)) && savedLocalName) {
            existingProfile.display_name = savedLocalName;
            if (savedLocalAvatar) existingProfile.avatar_url = savedLocalAvatar;
            await supabase.from('profiles').update({
              display_name: savedLocalName,
              avatar_url: existingProfile.avatar_url,
              updated_at: new Date().toISOString(),
            }).eq('id', authUser.id);
          }
          myProfile = existingProfile;
        }

        // 偵測網址是否帶有邀請參數或 Google 綁定回傳
        let urlInviteCode: string | null = null;
        let urlJoinId: string | null = null;
        let urlAuthAction: string | null = null;
        let urlProfileId: string | null = null;

        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
          const params = new URLSearchParams(window.location.search);
          urlInviteCode = params.get('invite');
          urlJoinId = params.get('join') || params.get('ledger');
          urlAuthAction = params.get('action');
          urlProfileId = params.get('profile_id');

          // 若為 Web Google OAuth 綁定回傳
          if (urlAuthAction === 'bind_google' && urlProfileId && authUser?.email) {
            try {
              await supabase.from('profiles').update({
                auth_email: authUser.email.toLowerCase(),
                auth_provider: 'google',
                is_locked: true,
                updated_at: new Date().toISOString(),
              }).eq('id', urlProfileId);
            } catch (err) {
              console.warn('Web Google 綁定更新失敗:', err);
            }
          }

          // 網址列第 0 秒靜默洗淨：一旦讀取出參數，立即清洗瀏覽器網址列，避免使用者未來按 F5 重新整理時再度夾帶 Query 參數
          if ((urlInviteCode || urlJoinId || urlAuthAction) && window.history) {
            try {
              window.history.replaceState({}, document.title, window.location.pathname);
            } catch {}
          }
        }

        // 查詢該用戶目前已加入的帳本清單 (依加入時間新到舊排序)
        // 跨裝置 Google 帳號整合：若當前登入者具備 Google 信箱，反查全庫所有綁定此信箱的身分 ID，實現多帳本全自動反查！
        let candidateUserIds = [authUser.id];
        let lookupEmail: string | undefined = sessionOAuthEmail || savedGoogleEmail || undefined;

        if (!lookupEmail && authUser?.id) {
          try {
            const { data: myProf } = await supabase
              .from('profiles')
              .select('auth_email')
              .eq('id', authUser.id)
              .maybeSingle();
            if (myProf?.auth_email && isRealAuthEmail(myProf.auth_email)) {
              lookupEmail = myProf.auth_email.trim().toLowerCase();
            }
          } catch {}
        }

        let validMemberLedgers: any[] = [];
        let isSessionUnverified = false;
        let verifiedGoogleEmail: string | null = sessionOAuthEmail;

        if (lookupEmail) {
          // 🚀 核心升級：initialize 優先走專屬安全通行管道 (RPC)，一次性拉取名下全部授權公帳
          try {
            const { data: rpcRes, error: rpcErr } = await supabase.rpc('get_user_authorized_ledgers', {
              p_email: lookupEmail.toLowerCase(),
              p_link_user_id: authUser?.id || null,
            });
            if (!rpcErr && isUnverifiedSessionRpcResult(rpcRes)) {
              isSessionUnverified = true;
              verifiedGoogleEmail = null;
              setIsGoogleAuthenticated(false);
              setGoogleUserEmail(null);
              googleUserEmailRef.current = null;
              AsyncStorage.removeItem(scopedKey('@family_ledger_google_email')).catch(() => {});
            } else if (!rpcErr && rpcRes?.success && Array.isArray(rpcRes.ledgers) && rpcRes.ledgers.length > 0) {
              verifiedGoogleEmail =
                (typeof rpcRes.email === 'string' && isRealAuthEmail(rpcRes.email)
                  ? rpcRes.email
                  : lookupEmail
                ).trim().toLowerCase() || null;
              if (verifiedGoogleEmail) {
                setIsGoogleAuthenticated(true);
                setGoogleUserEmail(verifiedGoogleEmail);
                googleUserEmailRef.current = verifiedGoogleEmail;
                AsyncStorage.setItem(scopedKey('@family_ledger_google_email'), verifiedGoogleEmail).catch(() => {});
              }
              validMemberLedgers = rpcRes.ledgers.map((l: any) => ({
                ledger_id: l.id,
                role: l.userRole || (l.created_by === authUser.id ? 'owner' : 'member'),
                joined_at: l.created_at || new Date().toISOString(),
                ledgers: l,
                profiles: {
                  id: authUser.id,
                  display_name: l.userDisplayName || '',
                  avatar_url: l.userAvatar || '',
                  auth_email: verifiedGoogleEmail || lookupEmail,
                },
              }));
            }
          } catch (rpcErr) {
            console.warn('initialize 專屬安全通道 RPC 失敗，啟用備援通道:', rpcErr);
          }

          if (!isSessionUnverified) {
            try {
              const { data: boundProfiles } = await supabase
                .from('profiles')
                .select('id')
                .eq('auth_email', lookupEmail.toLowerCase());
              if (boundProfiles && boundProfiles.length > 0) {
                candidateUserIds = [...new Set([...candidateUserIds, ...boundProfiles.map(p => p.id)])];
              }
            } catch (e) {
              console.warn('反查 Google 綁定帳本身分失敗:', e);
            }
          }
        } else if (!sessionOAuthEmail) {
          setIsGoogleAuthenticated(false);
          setGoogleUserEmail(null);
          googleUserEmailRef.current = null;
        }

        // 若專屬通道未取得帳本且非驗證失效狀態，才走舊式查詢作為備援（避免匿名帳號透過 SWEETHOME 開放 RLS 撈回 1 本示範帳本誤覆蓋清單）
        if (validMemberLedgers.length === 0 && !isSessionUnverified) {
          const { data: memberLedgers } = await supabase
            .from('ledger_members')
            .select('ledger_id, role, joined_at, ledgers(*), profiles(*)')
            .in('user_id', candidateUserIds)
            .order('joined_at', { ascending: false });

          const savedLedgerStr = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.LEDGER));
          validMemberLedgers = (memberLedgers || []).map((m: any) => {
            if (m.ledgers && isValidUUID(m.ledgers.id)) return m;
            if (m.ledger_id && isValidUUID(m.ledger_id)) {
              const cached = (ledgers || []).find(l => l.id === m.ledger_id) || (savedLedgerStr ? JSON.parse(savedLedgerStr) : null);
              if (cached && cached.id === m.ledger_id) {
                return { ...m, ledgers: cached };
              }
            }
            return m;
          }).filter((m: any) => m.ledgers && isValidUUID(m.ledgers.id));
        }

        const targetInvite = urlInviteCode || urlJoinId;

        // 讀取本地快取的帳本 ID 與邀請碼
        const savedLedgerStr = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.LEDGER));
        let savedLedgerId: string | null = null;
        if (savedLedgerStr) {
          try {
            const parsed = JSON.parse(savedLedgerStr);
            if (isValidUUID(parsed?.id) && !isDemoLedgerId(parsed.id)) {
              savedLedgerId = parsed.id;
            }
          } catch {}
        }
        const savedCode = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.INVITE_CODE));

        // 額外保底：查出由 candidateUserIds 建立之所有帳本，確保發起人永遠能見到自己建立的公帳
        try {
          const { data: createdLedgers } = await supabase
            .from('ledgers')
            .select('*')
            .in('created_by', candidateUserIds);
          if (createdLedgers && createdLedgers.length > 0) {
            for (const cl of createdLedgers) {
              const exists = validMemberLedgers.some((m: any) => {
                const lObj = Array.isArray(m.ledgers) ? m.ledgers[0] : m.ledgers;
                return lObj?.id === cl.id || m.ledger_id === cl.id;
              });
              if (!exists) {
                validMemberLedgers.push({
                  ledger_id: cl.id,
                  role: 'owner',
                  joined_at: cl.created_at || new Date().toISOString(),
                  ledgers: cl,
                  profiles: null,
                } as any);
              }
            }
          }
        } catch (e) {
          console.warn('反查建立之帳本失敗:', e);
        }

        // 僅在使用者主動點擊全新邀請網址 (targetInvite) 且本機查無任何成員記錄時，才允許自動加入；
        // 絕不允許無邀請連結時在背景隱式自動重入，徹底杜絕已被移除之成員（如跨帳本誤入者）回滾復活！
        let shouldAutoJoin = validMemberLedgers.length === 0 && Boolean(targetInvite);

        // 嚴格安全防護：
        // 1. 若該本機已有 lookupEmail (Google 綁定信箱)，絕不允許匿名 Session 自動以「家庭成員」加入！
        if (shouldAutoJoin && lookupEmail) {
          shouldAutoJoin = false;
        }

        // 2. 檢查雲端是否已存在此 Google 信箱所保護的成員稱謂（防止以 Google OAuth 影子身分或匿名 Session 重複加入）
        if (shouldAutoJoin && (savedLedgerId || targetInvite)) {
          try {
            const checkEmail = (authUser?.email && !authUser.email.endsWith('@family.local')) ? authUser.email : lookupEmail;
            if (checkEmail) {
              const { data: boundProfiles } = await supabase
                .from('profiles')
                .select('id, display_name, auth_email')
                .eq('auth_email', checkEmail.toLowerCase())
                .eq('is_locked', true);

              if (boundProfiles && boundProfiles.length > 0) {
                shouldAutoJoin = false;
              }
            }
          } catch (e) {}
        }

        // 3. 嚴密安全防護：若本機無具名稱謂（全新訪客），絕不允許在背景自動以預設「家庭成員」假人加入！保留至彈窗引導認領或輸入暱稱
        if (shouldAutoJoin && (!savedLocalName || savedLocalName === '家庭成員')) {
          shouldAutoJoin = false;
          if (targetInvite) {
            setPendingInviteCode(targetInvite);
          }
        }

        if (shouldAutoJoin) {
          try {
            let foundLedger: any = null;
            const savedRole = (await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.USER_ROLE))) || 'member';

            // 1. 優先以邀請碼呼叫 RPC 重新綁定當前 Supabase Session（已屬原成員或建立者由後端自動識別，不傳入預設明文 PIN）
            if (savedCode) {
              const { data: rpcRes } = await supabase.rpc('join_ledger_by_invite', {
                invite_code_input: savedCode.trim(),
                claimed_role: savedRole,
                admin_pin_input: null,
              });
              if (rpcRes?.success && rpcRes?.ledger_id) {
                foundLedger = {
                  id: rpcRes.ledger_id,
                  name: rpcRes.ledger_name || (savedLedgerStr ? JSON.parse(savedLedgerStr)?.name : '家庭公帳'),
                  currency: 'TWD',
                  description: '全家共享日常開銷帳本',
                  created_at: new Date().toISOString(),
                };
                const { data: lData } = await supabase
                  .from('ledgers')
                  .select('*')
                  .eq('id', rpcRes.ledger_id)
                  .maybeSingle();
                if (lData) foundLedger = lData;
              } else if (!rpcRes?.success) {
                // 若以 admin/owner 被 PIN 擋下或失敗，100% 自動降級為 member 保底加入，確保雲端綁定成功絕不被踢出！
                const { data: fallbackRpc } = await supabase.rpc('join_ledger_by_invite', {
                  invite_code_input: savedCode.trim(),
                  claimed_role: 'member',
                  admin_pin_input: null,
                });
                if (fallbackRpc?.success && fallbackRpc?.ledger_id) {
                  foundLedger = {
                    id: fallbackRpc.ledger_id,
                    name: fallbackRpc.ledger_name || (savedLedgerStr ? JSON.parse(savedLedgerStr)?.name : '家庭公帳'),
                    currency: 'TWD',
                    description: '全家共享日常開銷帳本',
                    created_at: new Date().toISOString(),
                  };
                  const { data: lData } = await supabase
                    .from('ledgers')
                    .select('*')
                    .eq('id', fallbackRpc.ledger_id)
                    .maybeSingle();
                  if (lData) foundLedger = lData;
                }
              }
            }

            // 2. 若邀請碼未成功但有 savedLedgerId，以帳本 ID 重新綁定
            if (!foundLedger && savedLedgerId) {
              const { data: rpcRes } = await supabase.rpc('join_ledger_by_invite', {
                invite_code_input: savedLedgerId,
                claimed_role: savedRole,
                admin_pin_input: null,
              });
              if (rpcRes?.success && rpcRes?.ledger_id) {
                foundLedger = {
                  id: rpcRes.ledger_id,
                  name: rpcRes.ledger_name || (savedLedgerStr ? JSON.parse(savedLedgerStr)?.name : '家庭公帳'),
                  currency: 'TWD',
                  description: '全家共享日常開銷帳本',
                  created_at: new Date().toISOString(),
                };
                const { data: lData } = await supabase
                  .from('ledgers')
                  .select('*')
                  .eq('id', rpcRes.ledger_id)
                  .maybeSingle();
                if (lData) foundLedger = lData;
              } else if (!rpcRes?.success) {
                const { data: fallbackRpc } = await supabase.rpc('join_ledger_by_invite', {
                  invite_code_input: savedLedgerId,
                  claimed_role: 'member',
                  admin_pin_input: null,
                });
                if (fallbackRpc?.success && fallbackRpc?.ledger_id) {
                  foundLedger = {
                    id: fallbackRpc.ledger_id,
                    name: fallbackRpc.ledger_name || (savedLedgerStr ? JSON.parse(savedLedgerStr)?.name : '家庭公帳'),
                    currency: 'TWD',
                    description: '全家共享日常開銷帳本',
                    created_at: new Date().toISOString(),
                  };
                  const { data: lData } = await supabase
                    .from('ledgers')
                    .select('*')
                    .eq('id', fallbackRpc.ledger_id)
                    .maybeSingle();
                  if (lData) foundLedger = lData;
                }
              }
            }

            // 3. 備援：若 RPC 沒能查到但 directLedger 查得到
            if (!foundLedger && savedLedgerId) {
              const { data: directLedger } = await supabase
                .from('ledgers')
                .select('*')
                .eq('id', savedLedgerId)
                .maybeSingle();
              if (directLedger) foundLedger = directLedger;
            }

            // 4. 終極保底：若雲端都未回應，但本機快取存有有效的 cachedLedger，直接認領為當前帳本
            if (!foundLedger && savedLedgerStr) {
              try {
                const cl = JSON.parse(savedLedgerStr);
                if (cl && isValidUUID(cl.id) && !isDemoLedgerId(cl.id)) {
                  foundLedger = cl;
                }
              } catch {}
            }

            if (foundLedger && isValidUUID(foundLedger.id)) {
              validMemberLedgers = [
                {
                  ledger_id: foundLedger.id,
                  role: savedRole,
                  joined_at: new Date().toISOString(),
                  ledgers: foundLedger,
                  profiles: null,
                } as any,
              ];
            }
          } catch (bindErr) {
            console.warn('本機已存帳本自動關聯失敗:', bindErr);
          }
        }
        // 對 validMemberLedgers 進行帳本去重，並優先保留具有專屬自訂家庭稱謂（非 Google HTTP 頭像影子成員）的紀錄
        const ledgerMap = new Map<string, any>();
        for (const m of validMemberLedgers) {
          const lObj = (Array.isArray(m.ledgers) ? m.ledgers[0] : m.ledgers) as any;
          const lId = lObj?.id;
          if (!lId) continue;
          if (!ledgerMap.has(lId)) {
            ledgerMap.set(lId, m);
          } else {
            const existing = ledgerMap.get(lId);
            const prof = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
            const isCustom = prof?.avatar_url && !prof.avatar_url.startsWith('http');
            const existingProf = Array.isArray(existing.profiles) ? existing.profiles[0] : existing.profiles;
            const existingIsUrl = existingProf?.avatar_url && existingProf.avatar_url.startsWith('http');
            if (isCustom || existingIsUrl) {
              ledgerMap.set(lId, m);
            }
          }
        }
        const uniqueMemberLedgers = Array.from(ledgerMap.values());

        const allUserLedgers: Ledger[] = await Promise.all(uniqueMemberLedgers.map(async (m: any) => {
          const l = m.ledgers as unknown as Ledger;
          const isCreator = Boolean(authUser?.id && l.created_by === authUser.id);
          let savedName = '';
          let savedAvatar = '';
          try {
            const savedUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${l.id}`);
            if (savedUserStr) {
              const u = JSON.parse(savedUserStr);
              savedName = u.display_name;
              savedAvatar = u.avatar_url;
            }
          } catch {}
          if (!savedName && m.profiles) {
            const prof = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
            if (prof?.display_name && (!prof.avatar_url || !prof.avatar_url.startsWith('http'))) {
              savedName = prof.display_name;
              savedAvatar = prof.avatar_url;
            }
          }
          if (!savedName && lookupEmail) {
            try {
              const { data: bMems } = await supabase
                .from('ledger_members')
                .select('profiles(id, display_name, avatar_url, auth_email)')
                .eq('ledger_id', l.id);
              if (bMems && bMems.length > 0) {
                const match = bMems.find((bm: any) => {
                  const bp = Array.isArray(bm.profiles) ? bm.profiles[0] : bm.profiles;
                  return bp && (bp.auth_email || '').toLowerCase() === lookupEmail.toLowerCase() &&
                         (!bp.avatar_url || !bp.avatar_url.startsWith('http'));
                });
                if (match) {
                  const bp = Array.isArray(match.profiles) ? match.profiles[0] : match.profiles;
                  savedName = bp.display_name;
                  savedAvatar = bp.avatar_url;
                }
              }
            } catch {}
          }
          let ledgerReadOnly = Boolean(l.is_read_only || l.description?.includes('[READ_ONLY]'));
          try {
            const savedReadOnly = await AsyncStorage.getItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${l.id}`);
            if (savedReadOnly === 'true') ledgerReadOnly = true;
          } catch {}
          return {
            ...l,
            is_read_only: ledgerReadOnly,
            userRole: (isCreator ? 'owner' : m.role) as any,
            userDisplayName: savedName,
            userAvatar: savedAvatar,
          };
        }));
        if (allUserLedgers.length > 0) {
          setLedgers(prev => {
            const merged = mergeLedgerListSafely(prev, allUserLedgers);
            AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(merged)).catch(() => {});
            return merged;
          });
        }

        // 情境 A：網址自帶邀請碼
        if (targetInvite) {
          // 清理網址列，避免使用者往後重新整理時再次觸發邀請參數
          if (Platform.OS === 'web' && typeof window !== 'undefined' && window.history) {
            window.history.replaceState({}, '', window.location.pathname);
          }

          const alreadyInThisLedger = validMemberLedgers.some(
            (m: any) =>
              (urlJoinId && (m.ledger_id === urlJoinId || m.ledgers?.id === urlJoinId)) ||
              (urlInviteCode && savedCode && savedCode.toUpperCase() === urlInviteCode.toUpperCase())
          ) || (savedLedgerId && urlJoinId && savedLedgerId === urlJoinId)
            || (savedLedgerId && !urlJoinId) // 若本機已有有效帳本，且網址僅為一般邀請碼，不應強制跳加入彈窗
            || (validMemberLedgers.length > 0 && !urlJoinId); // 若已在有效成員帳本中，不強制跳彈窗

          if (!alreadyInThisLedger) {
            // 收到邀請：交給 Join Modal 讓使用者填寫自己的暱稱與頭像確認加入，絕不可在背景偷偷產生「家庭成員」假人
            setPendingInviteCode(targetInvite);
          }
        }

        // 情境 B：一般進入（已在某帳本內）
        if (validMemberLedgers.length > 0) {
          // 精確決定啟動帳本優先順序：
          // 1. 網址指定的 join ID
          // 2. 本地儲存的邀請碼匹配之帳本 (避免回到舊帳本)
          // 3. 本地儲存的有效帳本 ID (若仍在成員名冊中)
          // 4. 最新加入的帳本 (validMemberLedgers[0]，joined_at DESC)
          let targetRecord: any = null;

          if (urlJoinId) {
            targetRecord = validMemberLedgers.find(
              (m: any) => m.ledger_id === urlJoinId || m.ledgers?.id === urlJoinId
            );
          }

          if (!targetRecord && (urlInviteCode || savedCode)) {
            const inviteToMatch = (urlInviteCode || savedCode || '').trim().toUpperCase();
            const ledgerIds = validMemberLedgers.map((m: any) => m.ledger_id);
            const { data: matchedInvites } = await supabase
              .from('ledger_invites')
              .select('ledger_id, invite_code')
              .in('ledger_id', ledgerIds)
              .ilike('invite_code', inviteToMatch);

            if (matchedInvites && matchedInvites.length > 0) {
              const matchedLedgerId = matchedInvites[0].ledger_id;
              targetRecord = validMemberLedgers.find((m: any) => m.ledger_id === matchedLedgerId);
            }
          }

          if (!targetRecord && savedLedgerId) {
            targetRecord = validMemberLedgers.find(
              (m: any) => m.ledger_id === savedLedgerId || m.ledgers?.id === savedLedgerId
            );
          }

          if (!targetRecord && validMemberLedgers.length > 0) {
            targetRecord = validMemberLedgers[0];
          }

          if (targetRecord) {
            const activeLedger = targetRecord.ledgers as unknown as Ledger;
            const isCreator = activeLedger.created_by === authUser.id;
            const role = isCreator ? 'owner' : ((targetRecord.role as 'owner' | 'admin' | 'member') || 'member');
            setUserRole(role);
            await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), role);
            if (!isMountedRef.current) return;

            await loadLedgerData(activeLedger, authUser.id, verifiedGoogleEmail);
            processOfflineQueueRef.current().catch(() => {});
            setHasJoinedLedger(true);
            await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'true');
          }
        } else {
          // 情境 C：雲端查無成員名冊或離線狀態 (Local-First: 絕對不可任意清理使用者本地已加入的帳本！)
          if (!isMountedRef.current) return;
          const savedLedgerStr = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.LEDGER));
          if (savedLedgerStr) {
            try {
              const cachedLedger = JSON.parse(savedLedgerStr);
              if (cachedLedger && isValidUUID(cachedLedger.id) && !isDemoLedgerId(cachedLedger.id)) {
                console.log('雲端未查詢到即時名冊，但本機具備有效帳本快取：維持本地離線優先狀態，絕不踢出帳本');
                setLedgers(prev => {
                  const merged = mergeLedgerListSafely(prev, [cachedLedger]);
                  AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(merged)).catch(() => {});
                  return merged;
                });
                setCurrentLedger(cachedLedger);
                setHasJoinedLedger(true);
                setIsCloudSynced(false);
                await loadLedgerData(cachedLedger, authUser.id, verifiedGoogleEmail);
                return;
              }
            } catch {}
          }
          // 僅在確定本機「完全沒有任何帳本快取、身分紀錄與邀請碼」時，才顯示初始加入畫面
          const savedHasJoined = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.HAS_JOINED));
          const savedCode = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.INVITE_CODE));
          const savedUser = await AsyncStorage.getItem(scopedKey(STORAGE_KEYS.CURRENT_USER));
          if (savedHasJoined !== 'true' && !savedLedgerStr && !savedCode && !savedUser) {
            setHasJoinedLedger(false);
          } else {
            setHasJoinedLedger(true);
          }
        }
      } catch (err) {
        console.warn('初始化 Supabase 連線或即時同步時發生錯誤:', err);
        setIsCloudSynced(false);
      }
    };

    useEffect(() => {
      isMountedRef.current = true;
      let cancelled = false;
      (async () => {
        await initSupabaseEndpoint();
        if (cancelled || !isMountedRef.current) return;
        setActiveEndpoint(getActiveEndpointInfo());
        if (!isSupabaseConfigured()) {
          setIsCloudSynced(false);
          return;
        }
        await initLedger();
      })();

      return () => {
        cancelled = true;
        isMountedRef.current = false;
        if (channelRef.current) {
          supabase.removeChannel(channelRef.current);
        }
      };
    }, []);

  // 資料庫 transactions 資料表純淨欄位白名單（徹底過濾客戶端內部 _isPendingSync、category 物件等虛擬關聯欄位）
  const VALID_TRANSACTION_COLUMNS = new Set([
    'id',
    'ledger_id',
    'creator_id',
    'category_id',
    'amount',
    'type',
    'paid_by',
    'transacted_at',
    'merchant',
    'payment_method',
    'account_id',
    'is_reconciled',
    'note',
    'reminder_date',
    'reminder_target',
    'completed_by',
    'completed_at',
    'completion_note',
    'linked_transaction_id',
    'image_url',
    'is_settled',
    'created_at',
    'updated_at',
  ]);

  const cleanTransactionForSync = (
    raw: any,
    fallbackCreatorId?: string,
    fallbackLedgerId?: string
  ): Record<string, any> => {
    if (!raw || typeof raw !== 'object') return {};
    const clean: Record<string, any> = {};
    for (const [key, val] of Object.entries(raw)) {
      if (VALID_TRANSACTION_COLUMNS.has(key) && val !== undefined) {
        clean[key] = val;
      }
    }

    if (!clean.ledger_id && fallbackLedgerId) {
      clean.ledger_id = fallbackLedgerId;
    }

    if (!clean.creator_id) {
      clean.creator_id = fallbackCreatorId || clean.paid_by || raw.paid_by;
    }

    // 嚴格清洗無效的空字串 UUID 欄位，轉為 null，徹底杜絕 invalid input syntax for type uuid: "" 報錯
    const UUID_FIELDS = ['category_id', 'paid_by', 'account_id', 'completed_by', 'linked_transaction_id'];
    for (const f of UUID_FIELDS) {
      if (clean[f] !== undefined) {
        if (!clean[f] || clean[f] === '' || clean[f] === 'null' || !isValidUUID(clean[f])) {
          clean[f] = null;
        }
      }
    }

    if (clean.completed_at !== undefined && (!clean.completed_at || clean.completed_at === '' || clean.completed_at === 'null')) {
      clean.completed_at = null;
    }

    if (clean.type === 'memo' || (clean.note && /^[\[［【]\s*(?:memo|remind:)/i.test(clean.note))) {
      clean.note = stripMemoInternalTag(clean.note);
    }

    return clean;
  };

  // 檢查特定交易在指定帳本中是否已明確被刪除（僅認明確刪除黑名單，絕不以畫面快取缺席誤判為已刪除）
  const isTransactionDeletedForLedger = async (txId: string, ledgerId: string): Promise<boolean> => {
    if (!txId) return false;
    if (isTransactionExplicitlyDeleted(txId, deletedTxIdsRef.current)) return true;

    try {
      const deletedKey = `${STORAGE_KEYS.DELETED_TX_IDS}_${ledgerId}`;
      const legacyDeletedKey = scopedKey(STORAGE_KEYS.DELETED_TX_IDS);
      const [savedScopedStr, savedLegacyStr] = await Promise.all([
        AsyncStorage.getItem(deletedKey),
        legacyDeletedKey !== deletedKey ? AsyncStorage.getItem(legacyDeletedKey) : Promise.resolve(null),
      ]);
      return isTransactionExplicitlyDeleted(txId, deletedTxIdsRef.current, [savedScopedStr, savedLegacyStr]);
    } catch {}

    return false;
  };

  // 雙軌雲端同步卡片帳戶餘額 (優先呼叫 SECURITY DEFINER RPC，無需 service_role 金鑰即可安全更新)
  const syncAccountBalanceToCloud = async (accountId: string, balance: number, targetLedgerId?: string) => {
    const lid = targetLedgerId || currentLedger?.id;
    if (!isConfigured || isDemoLedgerId(lid) || !accountId || accountId.startsWith('50000000')) return;
    const payload = { balance, updated_at: new Date().toISOString() };
    try {
      const { data, error } = await supabase
        .from('payment_accounts')
        .update(payload)
        .eq('id', accountId)
        .select('id');
      if (error || !data || data.length === 0) {
        await supabase.rpc('secure_update_account_balance', {
          p_account_id: accountId,
          p_balance: balance,
        });
      }
    } catch {
      try {
        await supabase.rpc('secure_update_account_balance', {
          p_account_id: accountId,
          p_balance: balance,
        });
      } catch {}
    }
  };

  // 處理並批次上傳離線佇列中的待補變更 (支援跨帳本安全補同步與雙軌服務權杖穿透)
  // 寫入雲端墓碑表（優先保存完整 30 天回收桶快照與操作稽核，遇舊版自建資料表自動降級寫入 id + ledger_id）
  const insertDeletedTransactionTombstoneWithFallback = async (params: {
    id: string;
    ledgerId: string;
    snapshot?: any;
    splitsSnapshot?: any[];
    deletedBy?: string | null;
    deletedByName?: string | null;
    deleteSource?: string | null;
  }) => {
    try {
      const { error: richErr } = await supabase.from('deleted_transactions').upsert(
        {
          id: params.id,
          ledger_id: params.ledgerId,
          deleted_at: new Date().toISOString(),
          snapshot: params.snapshot || null,
          splits_snapshot: Array.isArray(params.splitsSnapshot) ? params.splitsSnapshot : [],
          deleted_by: params.deletedBy || null,
          deleted_by_name: params.deletedByName || null,
          delete_source: params.deleteSource || 'manual',
        },
        { onConflict: 'id' }
      );
      if (richErr) {
        await supabase.from('deleted_transactions').insert({
          id: params.id,
          ledger_id: params.ledgerId,
        });
      }
    } catch {}
  };

  const processOfflineQueue = async (): Promise<{ success: boolean; syncedCount: number; failedCount: number }> => {
    if (isProcessingQueueRef.current) return { success: false, syncedCount: 0, failedCount: 0 };
    if (!isConfigured) return { success: false, syncedCount: 0, failedCount: 0 };

    const queue = await getOfflineQueue();
    if (queue.length === 0) {
      return { success: true, syncedCount: 0, failedCount: 0 };
    }

    isProcessingQueueRef.current = true;
    setIsProcessingQueue(true);
    let synced = 0;
    let failed = 0;
    const syncedLedgerIds = new Set<string>();

    try {
      for (const item of queue) {
        const activeLedger = currentLedgerRef.current || currentLedger;
        const activeUser = currentUserRef.current || currentUser;
        const targetLedgerId = item.ledgerId || activeLedger?.id;
        if (!targetLedgerId || isDemoLedgerId(targetLedgerId)) {
          // 示範帳本之離線異動不向雲端上傳，直接出列
          await dequeueOfflineMutation(item.id);
          continue;
        }

        try {
          if (item.type === 'insert_transaction') {
            const raw = item.payload?.insertPayload || item.payload?.tx;
            if (raw) {
              const cleanPayload = cleanTransactionForSync(
                raw,
                activeLedger?.created_by || activeUser?.id,
                targetLedgerId
              );

              // 核心防護：僅依明確刪除黑名單檢查此交易是否已在本地刪除，絕不以畫面缺席誤判或主動寫入雲端墓碑
              const txId = cleanPayload.id;
              const isDeletedLocally = await isTransactionDeletedForLedger(txId, targetLedgerId);

              if (isDeletedLocally) {
                console.log(`[OfflineOutbox] 交易 ${txId} 已在明確刪除名單內，取消補傳並自佇列剔除`);
                await dequeueOfflineMutation(item.id);
                continue;
              }

            // 雙軌穿透：標準與安全預存程序 / 服務權杖多重穿透
            let { error } = await supabase.from('transactions').upsert(cleanPayload);
            if (error) {
              // 優先嘗試安全預存程序 RPC (無需 service_role 金鑰，安全穿透 RLS)
              try {
                const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_batch_add_transactions', {
                  p_transactions: [cleanPayload],
                });
                if (!rpcErr && rpcRes && rpcRes.success !== false) {
                  error = null;
                }
              } catch {}
            }
            if (error) {
              try {
                const token = getStorageServiceToken();
                const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions`, {
                  method: 'POST',
                  headers: {
                    apikey: token,
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    Prefer: 'resolution=merge-duplicates',
                  },
                  body: JSON.stringify(cleanPayload),
                });
                if (res.ok) {
                  error = null;
                } else {
                  const errBody = await res.text();
                  console.warn('[OfflineOutbox] 補同步未通過:', errBody);
                }
              } catch (bypassErr: any) {
                console.warn('[OfflineOutbox] 穿透通道例外:', bypassErr?.message);
              }
            }

            if (error) throw error;

            // 若有 splits 亦一併同步
            const splits = raw.splits;
            if (Array.isArray(splits) && splits.length > 0) {
              try {
                const splitRows = splits.map((s: any) => ({
                  id: s.id,
                  transaction_id: cleanPayload.id,
                  user_id: s.user_id,
                  split_amount: s.split_amount,
                  is_settled: s.is_settled,
                }));
                await supabase.from('transaction_splits').upsert(splitRows);
              } catch {}
            }

            // 本地快取解除 _isPendingSync 標記
            if (targetLedgerId === activeLedger?.id) {
              setTransactions(prev => {
                const nextList = prev.map(t => (t.id === cleanPayload.id ? { ...t, _isPendingSync: false } : t));
                transactionsRef.current = nextList;
                inMemoryLedgerTxCacheRef.current.set(targetLedgerId, nextList);
                persistTransactionsCache(nextList, targetLedgerId).catch(() => {});
                return nextList;
              });
            } else {
              const memList = inMemoryLedgerTxCacheRef.current.get(targetLedgerId);
              if (memList) {
                inMemoryLedgerTxCacheRef.current.set(
                  targetLedgerId,
                  memList.map(t => t.id === cleanPayload.id ? { ...t, _isPendingSync: false } : t)
                );
              }
              try {
                const storageKey = `${STORAGE_KEYS.TRANSACTIONS}_${targetLedgerId}`;
                const savedTxStr = await AsyncStorage.getItem(storageKey);
                if (savedTxStr) {
                  const list = JSON.parse(savedTxStr);
                  if (Array.isArray(list)) {
                    const updatedList = list.map((t: any) => t.id === cleanPayload.id ? { ...t, _isPendingSync: false } : t);
                    await AsyncStorage.setItem(storageKey, JSON.stringify(updatedList));
                  }
                }
              } catch {}
            }
          }
          await dequeueOfflineMutation(item.id);
          synced++;
          syncedLedgerIds.add(targetLedgerId);
        } else if (item.type === 'update_transaction') {
          const { id, data } = item.payload;
          const isDeletedLocally = await isTransactionDeletedForLedger(id, targetLedgerId);
          if (id && isDeletedLocally) {
            console.log(`[OfflineOutbox] 交易 ${id} 已於本地刪除，取消更新補傳`);
            await dequeueOfflineMutation(item.id);
            continue;
          }
          if (id && data) {
            const cleanData = cleanTransactionForSync(data);
            cleanData.updated_at = new Date().toISOString();
            delete cleanData.id;
            delete cleanData.ledger_id;
            delete cleanData.creator_id;

            let rowsAffected = 0;
            let syncError: any = null;
            let rpcSucceeded = false;
            let businessRejected = false;

            // 優先透過資料庫安全預存程序 RPC 更新 (完全無需 service_role 金鑰，安全性最高且直接穿透 RLS)
            try {
              const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_update_transaction', {
                p_tx_id: id,
                p_payload: cleanData,
              });
              if (!rpcErr && rpcRes && rpcRes.success !== false) {
                rpcSucceeded = true;
                syncError = null;
                // 若 RPC 執行成功，即使 rows_affected === 0 (可能雲端資料已不存在或已被清理)，亦視為已處置完成
                rowsAffected = (rpcRes.rows_affected !== undefined && rpcRes.rows_affected > 0) ? rpcRes.rows_affected : 1;
              } else if (!rpcErr && isBusinessRejectionRpcResponse(rpcRes)) {
                businessRejected = true;
                syncError = new Error(rpcRes?.message || rpcRes?.error || '雲端規則拒絕更新此明細');
              } else if (rpcErr || (rpcRes && rpcRes.error)) {
                syncError = rpcErr || new Error(rpcRes?.error);
              }
            } catch (rpcEx) {
              syncError = rpcEx;
            }

            // 僅當 RPC 非業務拒絕且未成功時，嘗試標準客戶端更新通道
            if (!rpcSucceeded && !businessRejected && rowsAffected === 0) {
              const { data: syncRows, error: stdErr } = await supabase.from('transactions').update(cleanData).eq('id', id).select('id');
              if (!stdErr && syncRows && syncRows.length > 0) {
                syncError = null;
                rowsAffected = syncRows.length;
              } else if (stdErr) {
                syncError = stdErr;
              }
            }

            // REST API 穿透通道備援（僅非業務拒絕）
            if (!rpcSucceeded && !businessRejected && rowsAffected === 0) {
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
                    body: JSON.stringify(cleanData),
                  });
                  if (res.ok) {
                    const patchData = await res.json().catch(() => null);
                    if (patchData && patchData.length > 0) {
                      syncError = null;
                      rowsAffected = patchData.length;
                    }
                  }
                }
              } catch {}
            }

            const outcome = resolveOfflineMutationOutcome({
              succeeded: rpcSucceeded || (rowsAffected > 0 && !syncError),
              rowsAffected,
              error: syncError,
              businessRejected,
              retryCount: item.retryCount,
            });

            if (outcome.action === 'retry') {
              throw outcome.error;
            }
            if (outcome.action === 'drop_obsolete') {
              console.warn(`[OfflineOutbox] 交易 ${id} ${outcome.reason}`);
              await dequeueOfflineMutation(item.id);
              continue;
            }
            if (outcome.action === 'drop_permanent') {
              console.warn(`[OfflineOutbox] 交易 ${id} 永久性放棄補同步 (${outcome.reason})`);
              await dequeueOfflineMutation(item.id);
              failed++;
              continue;
            }
          }
          await dequeueOfflineMutation(item.id);
          synced++;
          syncedLedgerIds.add(targetLedgerId);
        } else if (item.type === 'delete_transaction') {
          const { id, deletedBy, deletedByName, deleteSource, snapshot, splitsSnapshot } = item.payload;
          if (id) {
            let deletedOk = false;
            let businessRejected = false;
            let deleteError: any = null;
            let rowsAffected = 0;

            // 優先嘗試資料庫安全預存程序 RPC (5 參數含快照與稽核資訊，遇舊版資料庫自動降級 2 參數)
            try {
              let { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_delete_transaction', {
                p_tx_id: id,
                p_ledger_id: targetLedgerId,
                p_deleted_by: deletedBy || null,
                p_deleted_by_name: deletedByName || null,
                p_delete_source: deleteSource || 'manual',
              });
              if (
                rpcErr &&
                (rpcErr.code === 'PGRST202' ||
                  String(rpcErr.message || '').toLowerCase().includes('function') ||
                  String(rpcErr.message || '').toLowerCase().includes('parameter'))
              ) {
                const legacyRes = await supabase.rpc('secure_delete_transaction', {
                  p_tx_id: id,
                  p_ledger_id: targetLedgerId,
                });
                rpcRes = legacyRes.data;
                rpcErr = legacyRes.error;
              }
              if (!rpcErr && rpcRes && rpcRes.success !== false) {
                deletedOk = true;
                rowsAffected = 1;
              } else if (!rpcErr && isBusinessRejectionRpcResponse(rpcRes)) {
                businessRejected = true;
                deleteError = new Error(rpcRes?.message || rpcRes?.error || '雲端規則拒絕刪除此明細');
              } else if (rpcErr || (rpcRes && rpcRes.error)) {
                deleteError = rpcErr || new Error(rpcRes?.error);
              }
            } catch (rpcEx) {
              deleteError = rpcEx;
            }

            if (!deletedOk && !businessRejected) {
              try {
                await supabase.from('transaction_splits').delete().eq('transaction_id', id);
              } catch {}
              const { data: delRows, error: stdDelErr } = await supabase.from('transactions').delete().eq('id', id).select('id');
              rowsAffected = delRows ? delRows.length : 0;
              if (!stdDelErr && rowsAffected > 0) {
                deleteError = null;
              } else if (stdDelErr) {
                deleteError = stdDelErr;
              }

              if (rowsAffected === 0 || deleteError) {
                try {
                  const token = getStorageServiceToken();
                  if (token) {
                    const res = await fetch(`${getSupabaseUrl()}/rest/v1/transactions?id=eq.${id}`, {
                      method: 'DELETE',
                      headers: {
                        apikey: token,
                        Authorization: `Bearer ${token}`,
                      },
                    });
                    if (res.ok) {
                      deleteError = null;
                      rowsAffected = 1;
                    }
                  }
                } catch {}
              }

              if (!deleteError) {
                // 補入墓碑表防復活（優先寫入完整回收桶快照與操作稽核）
                await insertDeletedTransactionTombstoneWithFallback({
                  id,
                  ledgerId: targetLedgerId,
                  snapshot,
                  splitsSnapshot,
                  deletedBy,
                  deletedByName,
                  deleteSource,
                });
              }
            }

            const outcome = resolveOfflineMutationOutcome({
              succeeded: deletedOk || (rowsAffected > 0 && !deleteError),
              rowsAffected: deletedOk ? 1 : rowsAffected,
              error: deleteError,
              businessRejected,
              retryCount: item.retryCount,
            });

            if (outcome.action === 'retry') {
              throw outcome.error;
            }
            if (outcome.action === 'drop_obsolete') {
              console.warn(`[OfflineOutbox] 交易 ${id} ${outcome.reason}`);
              await dequeueOfflineMutation(item.id);
              continue;
            }
            if (outcome.action === 'drop_permanent') {
              console.warn(`[OfflineOutbox] 交易 ${id} 永久性放棄刪除補同步 (${outcome.reason})`);
              await dequeueOfflineMutation(item.id);
              failed++;
              continue;
            }
          }
          await dequeueOfflineMutation(item.id);
          synced++;
          syncedLedgerIds.add(targetLedgerId);
        }
        } catch (err: any) {
          failed++;
          console.warn(`[OfflineOutbox] 補同步失敗 [${item.id}]:`, err?.message || err);
          await updateMutationFailure(item.id, err?.message);
        }
      }
    } finally {
      isProcessingQueueRef.current = false;
      setIsProcessingQueue(false);
    }

    if (synced > 0) {
      setIsCloudSynced(true);
      triggerLiveToast({
        id: `offline-sync-${Date.now()}`,
        type: 'insert',
        actorName: '雲端同步中樞',
        avatar: '☁️',
        title: '🎉 離線記帳已全數同步至雲端公帳！',
        message: `成功自動補傳 ${synced} 筆離線記帳與異動紀錄。`,
        createdAt: Date.now(),
      });
    }

    return { success: failed === 0, syncedCount: synced, failedCount: failed };
  };

  // 手動 / 前景重新整理當前帳本完整資料
  const refreshLedger = async () => {
    if (isConfigured && currentLedger) {
      try {
        if (!isDemoLedgerId(currentLedger.id)) {
          // 離線佇列掛載 3 秒超時防護，即使離線網路抖動亦絕不卡死下拉轉圈
          await Promise.race([
            processOfflineQueueRef.current(),
            new Promise(resolve => setTimeout(resolve, 3000)),
          ]);
        }
        const { data: { session } } = await supabase.auth.getSession();
        const authUserId = session?.user?.id || currentUser?.id || '';
        await Promise.all([
          loadLedgerData(currentLedger, authUserId),
          (!isDemoLedgerId(currentLedger.id) && loadBudgetRef.current && currentLedger?.id)
            ? loadBudgetRef.current(currentLedger.id)
            : Promise.resolve(),
          (!isDemoLedgerId(currentLedger.id) && loadTimetablesRef.current && currentLedger?.id)
            ? loadTimetablesRef.current(currentLedger.id)
            : Promise.resolve(),
        ]);
      } catch (err) {
        console.warn('重新整理帳本資料失敗:', err);
      }
    }
  };

  // 重新校準本機資料 (清理其他帳本舊暫存與冗餘鍵並釋放空間、保留離線未同步帳本，並從雲端重載最新明細，絕不影響雲端資料)
  const resetLocalCacheAndResync = async (): Promise<{
    success: boolean;
    txCount: number;
    memberCount: number;
    accountCount: number;
    freedBytes?: number;
    removedCacheCount?: number;
    remainingCacheBytes?: number;
    skippedProtectedCount?: number;
    message?: string;
  }> => {
    try {
      if (!isConfigured || !currentLedger?.id || isDemoLedgerId(currentLedger.id)) {
        return { success: false, txCount: 0, memberCount: 0, accountCount: 0, message: '目前為離線或示範模式，無需重新同步' };
      }

      let authUserId = currentUser?.id || '';
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id) {
          authUserId = session.user.id;
        }
      } catch {}

      // 1. 量測清理前大小並保護仍有離線待上傳明細的其他帳本，接著釋放冗餘舊全域鍵與其餘帳本交易快取
      const beforeStats = await measureTransactionCacheBytes();
      let protectedLedgerIds: string[] = [];
      try {
        const queue = await getOfflineQueue();
        protectedLedgerIds = Array.from(
          new Set(queue.map((item) => item.ledgerId).filter((id): id is string => Boolean(id)))
        );
      } catch {}

      const reclaimStats = await reclaimTransactionStorageSpaceWithStats(
        currentLedger.id,
        undefined,
        protectedLedgerIds
      );

      // 2. 清除墓碑 ID 紀錄與記憶體快取，準備從雲端重抓最新明細並重建瘦身後快取
      deletedTxIdsRef.current.clear();
      await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.DELETED_TX_IDS)).catch(() => {});
      await AsyncStorage.removeItem(`${STORAGE_KEYS.DELETED_TX_IDS}_${currentLedger.id}`).catch(() => {});
      inMemoryLedgerTxCacheRef.current.delete(currentLedger.id);

      // 3. 重新從雲端載入該帳本的權威最新資料（並行載入加速）
      await Promise.all([
        loadLedgerData(currentLedger, authUserId),
        loadBudgetRef.current ? loadBudgetRef.current(currentLedger.id) : Promise.resolve(),
      ]);

      const afterStats = await measureTransactionCacheBytes();
      const freedBytes = Math.max(
        reclaimStats.removedBytes,
        Math.max(0, beforeStats.totalBytes - afterStats.totalBytes)
      );

      // 4. 獲取重新整理後的最新資料數量
      const freshTxs = inMemoryLedgerTxCacheRef.current.get(currentLedger.id) || transactions;
      const finalTxCount = freshTxs.length;
      const finalMemberCount = members.length;
      let finalAccountCount = paymentAccounts.length;

      // 透過雙軌服務權杖確保查詢最新計數精準無誤
      try {
        const token = getStorageServiceToken();
        const headers = { apikey: token, Authorization: `Bearer ${token}` };
        const [accRes] = await Promise.all([
          fetch(`${getSupabaseUrl()}/rest/v1/payment_accounts?ledger_id=eq.${currentLedger.id}&select=id`, { headers }),
        ]);
        if (accRes.ok) {
          const accs = await accRes.json();
          if (Array.isArray(accs) && accs.length > 0) finalAccountCount = accs.length;
        }
      } catch {}

      return {
        success: true,
        txCount: finalTxCount,
        memberCount: finalMemberCount,
        accountCount: finalAccountCount,
        freedBytes,
        removedCacheCount: reclaimStats.removedKeys.length,
        remainingCacheBytes: afterStats.totalBytes,
        skippedProtectedCount: reclaimStats.skippedProtectedLedgerIds.length,
      };
    } catch (err: any) {
      console.warn('重新校準本機資料失敗:', err);
      return { success: false, txCount: 0, memberCount: 0, accountCount: 0, message: err?.message || '重整快取失敗' };
    }
  };

  // 切換雲端資料庫後端（官方預設雲端 ↔ 自建私有雲端）
  const switchCloudBackend = async (
    mode: 'official' | 'custom',
    url?: string,
    anonKey?: string,
  ): Promise<{ success: boolean; message?: string }> => {
    try {
      // 1. 方式 1：先清除前一個後端所排定的本地推播提醒，保留使用者通知偏好，並標記待新後端帳本載入完成後自動重排
      pendingBackendRescheduleRef.current = true;
      if (notificationRescheduleTimerRef.current) {
        clearTimeout(notificationRescheduleTimerRef.current);
        notificationRescheduleTimerRef.current = null;
      }
      await Promise.all([
        cancelBillingScheduledNotifications().catch(() => {}),
        cancelMemoScheduledNotifications().catch(() => {}),
      ]);

      // 2. 斷開舊後端 Realtime WebSocket 訂閱
      if (channelRef.current) {
        try {
          supabase.removeChannel(channelRef.current);
        } catch {}
        channelRef.current = null;
      }

      // 3. 套用新的目標端點（官方預設 / 自建私有雲端）
      if (mode === 'official') {
        await resetToOfficialSupabaseEndpoint();
      } else {
        await applyCustomSupabaseEndpoint(url || '', anonKey || '');
      }

      const nextEndpoint = getActiveEndpointInfo();
      setActiveEndpoint(nextEndpoint);

      // 4. 重新載入對應命名空間的離線待補傳佇列
      const nextQueue = await resetOfflineQueueMemoryCache();
      setOfflineQueue(nextQueue);

      // 5. 重置當前記憶體狀態，準備載入新後端本地快取或進入乾淨歡迎頁
      activeLoadingLedgerIdRef.current = null;
      inMemoryLedgerTxCacheRef.current.clear();
      deletedTxIdsRef.current.clear();
      setIsCloudSynced(false);
      setIsGoogleAuthenticated(false);
      setGoogleUserEmail(null);
      setIsDeviceBound(false);
      setUserRole('member');
      setPendingInviteCode(null);
      setInviteCode(nextEndpoint.mode === 'custom' ? '' : SWEETHOME_INVITE_CODE);

      const hasCachedLedger = await loadLocalCacheInternal();
      if (!hasCachedLedger) {
        if (nextEndpoint.mode === 'custom') {
          setTransactions([]);
          setMembers([]);
          setRawMembers([]);
          setMemberAliasMap({});
          setCategories(DEFAULT_CATEGORIES);
          setCategoryAliasMap({});
          setLedgers([]);
          setPaymentAccounts([]);
          setPaymentMethods(DEFAULT_PAYMENT_METHODS);
          setRecurringRules([]);
          setMemberDevices([]);
          setCurrentLedger({
            id: '',
            name: '尚未建立帳本',
            currency: 'TWD',
            created_by: '',
            created_at: '',
          });
          setCurrentUser({
            id: '',
            display_name: '新成員',
            avatar_url: '👤',
            role: 'member',
          } as Profile);
        } else {
          setLedgers([DEFAULT_LEDGER]);
          setCurrentLedger(DEFAULT_LEDGER);
          setMembers(DEFAULT_MEMBERS);
          setTransactions(INITIAL_TRANSACTIONS.map(hydrateTransactionWithInvoice));
          setCurrentUser(DEFAULT_MEMBERS[0]);
          setPaymentAccounts(SWEETHOME_ACCOUNTS);
          setPaymentMethods(DEFAULT_PAYMENT_METHODS);
          setRecurringRules(DEMO_RECURRING_RULES);
        }
        setHasJoinedLedger(false);
      }

      // 6. 若已配置有效雲端連線，立即啟動新後端認證與帳本同步（同時重新排程提醒）
      if (isSupabaseConfigured()) {
        await initLedger();
      }

      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || '切換雲端資料庫失敗，請檢查連線設定',
      };
    }
  };

  // Google 帳號一鍵登入與同步 (Phase 3)
  // 3. 當 App 從背景回到前景時，自動檢查並重新載入最新雲端資料，並自動完成待處理的 Google 授權同步
  useEffect(() => {
    const subscription = AppState.addEventListener('change', async (nextAppState) => {
      if (nextAppState === 'active' && isConfigured) {
        try {
          const pendingSyncCode = await AsyncStorage.getItem(scopedKey('@family_ledger_pending_sync_code'));
          if (pendingSyncCode) {
            console.log('App 回到前景，自動檢查待驗證 Google 授權碼:', pendingSyncCode);
            const res = await claimGoogleIdentity(pendingSyncCode);
            if (res.success) {
              await AsyncStorage.removeItem(scopedKey('@family_ledger_pending_sync_code'));
              await initLedgerRef.current();
              triggerLiveToast({
                id: `auth-sync-${Date.now()}`,
                type: 'complete',
                actorName: '帳號同步',
                avatar: '🎉',
                title: 'Google 帳號同步成功！',
                message: `已自動還原為【${res.profile?.display_name || 'Google 使用者'}】，名下公帳已全部解鎖！`,
                createdAt: Date.now(),
              });
            }
          }
        } catch (e) {
          console.warn('檢查待處理授權碼失敗:', e);
        }

        const activeLedger = currentLedgerRef.current || currentLedger;
        if (activeLedger && !isDemoLedgerId(activeLedger.id)) {
          refreshLedgerRef.current();
        }
      } else if (nextAppState === 'background' || nextAppState === 'inactive') {
        const activeLedger = currentLedgerRef.current || currentLedger;
        if (activeLedger && !isDemoLedgerId(activeLedger.id)) {
          const latestCurCreatedAt = getLatestCreatedAtForLedger(transactionsRef.current || [], activeLedger.id);
          touchLedgerLastVisited(
            activeLedger.id,
            latestCurCreatedAt ? [latestCurCreatedAt] : undefined
          ).catch(() => {});
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [isConfigured, activeEndpoint.url]);

  // 4. 監聽行動端 Deep Link 與 Supabase Auth 事件 (Phase 2 Google 綁定與授權回傳)
  useEffect(() => {
    // 檢查 Web 端是否有取消或錯誤的授權回呼殘留
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
      const search = window.location.search || '';
      const hash = window.location.hash || '';
      if (
        search.includes('error') ||
        search.includes('access_denied') ||
        hash.includes('error') ||
        hash.includes('access_denied')
      ) {
        console.log('Web 端檢測到 Google 授權取消或失敗，清理網址列');
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }

    const handleUrl = async (event: { url: string }) => {
      try {
        const linkUrl = event?.url;
        if (!linkUrl) return;
        console.log('收到 Deep Link 呼叫:', linkUrl);

        // 若使用者在 Google 畫面點擊取消或出錯，靜默忽略，絕不彈出成功通知
        if (isCancelledAuthDeepLink(linkUrl)) {
          console.log('Deep Link 包含取消或錯誤，忽略處理');
          return;
        }

        const parsed = parseAuthSuccessDeepLink(linkUrl);
        if (!parsed) return;

        // 嚴格去重：防止 Android getInitialURL() 與狀態更新造成無限迴圈
        if (handledDeepLinkKeysRef.current.has(parsed.dedupKey)) {
          return;
        }
        handledDeepLinkKeysRef.current.add(parsed.dedupKey);

        // 若回呼帶有真實 Google OAuth tokens，先建立 App 端正式 Session
        let verifiedSessionEmail: string | null = null;
        if (parsed.accessToken && parsed.refreshToken && isConfigured) {
          try {
            const { data: setSessData, error: setSessErr } = await supabase.auth.setSession({
              access_token: parsed.accessToken,
              refresh_token: parsed.refreshToken,
            });
            const sessUser = setSessData?.session?.user;
            if (!setSessErr && sessUser?.email && !sessUser.is_anonymous && isRealAuthEmail(sessUser.email)) {
              verifiedSessionEmail = sessUser.email.trim().toLowerCase();
              setIsGoogleAuthenticated(true);
              setGoogleUserEmail(verifiedSessionEmail);
              googleUserEmailRef.current = verifiedSessionEmail;
              await AsyncStorage.setItem(scopedKey('@family_ledger_google_email'), verifiedSessionEmail).catch(() => {});
              await AsyncStorage.removeItem(scopedKey('@family_ledger_pending_sync_code')).catch(() => {});
              if (sessUser.id) {
                try {
                  await supabase.rpc('link_session_to_email', {
                    p_email: verifiedSessionEmail,
                    p_session_uid: sessUser.id,
                  });
                } catch {}
              }
            }
          } catch (sessErr) {
            console.warn('建立 Google OAuth Session 失敗:', sessErr);
          }
        }

        if (parsed.action === 'claim' && (verifiedSessionEmail || parsed.code || parsed.email)) {
          await claimGoogleIdentityRef.current(verifiedSessionEmail || parsed.email || parsed.code!);
        } else if (parsed.action === 'login') {
          let activeRealEmail = verifiedSessionEmail;
          if (!activeRealEmail && isConfigured) {
            try {
              const { data: { session: liveSession } } = await supabase.auth.getSession();
              const liveUser = liveSession?.user;
              if (liveUser && !liveUser.is_anonymous && isRealAuthEmail(liveUser.email)) {
                activeRealEmail = liveUser.email!.trim().toLowerCase();
              }
            } catch {}
          }

          if (activeRealEmail) {
            unclaimedAlertedLedgerIdRef.current = null;
            await initLedgerRef.current();
            triggerLiveToast({
              id: `auth-login-${Date.now()}`,
              type: 'complete',
              actorName: '帳號同步',
              avatar: '🎉',
              title: 'Google 帳號登入成功',
              message: `已成功登入【${activeRealEmail}】！已同步解鎖名下的家庭公帳。`,
              createdAt: Date.now(),
            });
          } else {
            await initLedgerRef.current();
            triggerLiveToast({
              id: `auth-login-incomplete-${Date.now()}`,
              type: 'info',
              actorName: '帳號同步',
              avatar: '⚠️',
              title: '尚未取得完整授權憑證',
              message: '請確認網頁版登入回呼已更新後，再重試「使用 Google 帳號一鍵登入」。',
              createdAt: Date.now(),
            });
          }
        } else {
          await refreshLedgerRef.current();
          triggerLiveToast({
            id: `auth-link-${Date.now()}`,
            type: 'complete',
            actorName: '帳號安全',
            avatar: '🛡️',
            title: 'Google 帳號綁定成功',
            message: (verifiedSessionEmail || parsed.email)
              ? `已成功綁定【${verifiedSessionEmail || parsed.email}】！身分稱謂已受安全保護。`
              : '您的身分稱謂已受 Google 帳號安全保護！',
            createdAt: Date.now(),
          });
        }
      } catch (err) {
        console.warn('解析 Deep Link 異常:', err);
      }
    };

    const linkSub = Linking.addEventListener('url', handleUrl);
    Linking.getInitialURL().then(initialUrl => {
      // 僅在非 Web 或原生 scheme 時解析 initialURL，避免 Web 刷新重複誤判
      if (initialUrl && !initialUrl.startsWith('http')) {
        handleUrl({ url: initialUrl });
      }
    }).catch(() => {});

    let authListener: any = null;
    if (isConfigured) {
      const res = supabase.auth.onAuthStateChange(async (event, currentSession) => {
        if (event === 'SIGNED_IN' && currentSession?.user?.email) {
          const userEmail = currentSession.user.email.toLowerCase();
          const isRealGoogle = !userEmail.endsWith('@family.local') && !currentSession.user.is_anonymous;
          if (isRealGoogle) {
            setIsGoogleAuthenticated(true);
            setGoogleUserEmail(userEmail);
            googleUserEmailRef.current = userEmail;
          }
          console.log('Supabase 使用者已登入:', userEmail);

          if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
            const params = new URLSearchParams(window.location.search);
            const action = params.get('action');
            const profileId = params.get('profile_id');

            if (action === 'bind_google' && profileId) {
              const { error: upErr } = await supabase.from('profiles').update({
                auth_email: userEmail,
                auth_provider: 'google',
                is_locked: true,
                updated_at: new Date().toISOString(),
              }).eq('id', profileId);

              window.history.replaceState({}, document.title, window.location.pathname);

              if (!upErr) {
                if (currentSession?.user?.id && isRealAuthEmail(userEmail)) {
                  supabase.rpc('link_session_to_email', {
                    p_email: userEmail,
                    p_session_uid: currentSession.user.id,
                  }).then(() => {}, () => {});
                }
                const activeLedger = currentLedgerRef.current;
                // 本地同步更新 currentUser
                setCurrentUser(prev => {
                  const updated: Profile = {
                    ...prev,
                    auth_email: userEmail,
                    auth_provider: 'google',
                    is_locked: true,
                  };
                  AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updated)).catch(() => {});
                  if (activeLedger?.id) {
                    AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${activeLedger.id}`, JSON.stringify(updated)).catch(() => {});
                  }
                  return updated;
                });
                await refreshLedgerRef.current();
                triggerLiveToast({
                  id: `auth-link-${Date.now()}`,
                  type: 'complete',
                  actorName: '帳號安全',
                  avatar: '🛡️',
                  title: 'Google 帳號綁定成功',
                  message: `已成功綁定【${userEmail}】！身分稱謂已受安全保護。`,
                  createdAt: Date.now(),
                });
              } else {
                console.error('更新 Profile 鎖定失敗:', upErr);
              }
            } else if (action === 'claim') {
              const { data: matchedProfiles, error: claimErr } = await supabase
                .from('profiles')
                .select('*')
                .eq('auth_email', userEmail)
                .eq('is_locked', true);

              window.history.replaceState({}, document.title, window.location.pathname);

              if (!claimErr && matchedProfiles && matchedProfiles.length > 0) {
                const activeLedger = currentLedgerRef.current;
                const inCurrentLedger = (matchedProfiles as any[]).find((p: any) => members.some(m => m.id === p.id));
                const realProfile = (matchedProfiles as any[]).find(
                  (p: any) =>
                    (p.display_name || '').trim() !== '家庭成員' &&
                    (!p.avatar_url || (!p.avatar_url.startsWith('http://') && !p.avatar_url.startsWith('https://')))
                );
                const matched = (inCurrentLedger || realProfile || matchedProfiles[0]) as Profile;
                if (currentSession?.user?.id && isRealAuthEmail(userEmail)) {
                  try {
                    await supabase.rpc('link_session_to_email', {
                      p_email: userEmail,
                      p_session_uid: currentSession.user.id,
                    });
                  } catch {}
                }
                if (activeLedger?.id) {
                  await registerDevice(matched.id, activeLedger.id);
                }
                setCurrentUser(matched);
                await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(matched));
                if (activeLedger?.id) {
                  await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${activeLedger.id}`, JSON.stringify(matched));
                }
                if (matched.role === 'owner' || matched.role === 'admin' || activeLedger?.created_by === matched.id) {
                  const targetRole = matched.role === 'owner' || matched.role === 'admin' ? matched.role : 'owner';
                  setUserRole(targetRole);
                  await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), targetRole);
                }
                unclaimedAlertedLedgerIdRef.current = null;
                await refreshLedgerRef.current();
                triggerLiveToast({
                  id: `auth-claim-${Date.now()}`,
                  type: 'complete',
                  actorName: matched.display_name,
                  avatar: matched.avatar_url || '🔑',
                  title: '🎉 身分認領成功！',
                  message: `已成功恢復為【${matched.display_name}】(${matched.auth_email})`,
                  createdAt: Date.now(),
                });
              } else {
                triggerLiveToast({
                  id: `auth-claim-warn-${Date.now()}`,
                  type: 'info',
                  actorName: '帳號安全',
                  avatar: '⚠️',
                  title: '找不到受保護身分',
                  message: `未找到綁定此信箱 (${userEmail}) 的受保護稱謂。`,
                  createdAt: Date.now(),
                });
              }
            } else if (action === 'login' || (!action && isRealGoogle)) {
              window.history.replaceState({}, document.title, window.location.pathname);
              unclaimedAlertedLedgerIdRef.current = null;
              await initLedgerRef.current();
              triggerLiveToast({
                id: `auth-login-${Date.now()}`,
                type: 'complete',
                actorName: '帳號同步',
                avatar: '🎉',
                title: 'Google 帳號登入成功',
                message: `已成功登入【${userEmail}】！已同步解鎖名下的家庭公帳。`,
                createdAt: Date.now(),
              });
            }
          }
        } else if (event === 'SIGNED_OUT') {
          setIsGoogleAuthenticated(false);
          setGoogleUserEmail(null);
          googleUserEmailRef.current = null;
        }
      });
      authListener = res?.data?.subscription;
    }

    return () => {
      linkSub.remove();
      authListener?.unsubscribe?.();
    };
  }, [isConfigured, activeEndpoint.url]);

  // 檢查使用者所屬之其他帳本是否有未讀新動態
  const checkUnreadLedgers = async (
    targetLedgers?: Ledger[],
    activeLedgerId?: string,
    currentAuthUserId?: string
  ) => {
    if (!isConfigured) return;
    try {
      const ledgerList = targetLedgers || ledgers;
      const activeId = activeLedgerId || currentLedger.id;
      if (!ledgerList || ledgerList.length <= 1) return;

      const otherLedgers = ledgerList.filter(
        l => l.id !== activeId && isValidUUID(l.id) && !isDemoLedgerId(l.id)
      );
      if (otherLedgers.length === 0) return;

      let authId = currentAuthUserId;
      if (!authId) {
        const { data: { session } } = await supabase.auth.getSession();
        authId = session?.user?.id;
      }

      const newUnreadMap: Record<string, number> = {};

      for (const otherL of otherLedgers) {
        const visitKey = `${STORAGE_KEYS.LAST_VISITED_PREFIX}${otherL.id}`;
        const lastVisitedStr = await AsyncStorage.getItem(visitKey);

        if (!lastVisitedStr) {
          // 初次使用或未記錄過離開時間：以目前時間為起點，避免將歷史舊帳誤判為未讀紅點
          await AsyncStorage.setItem(visitKey, new Date().toISOString());
          continue;
        }

        // 查詢該帳本在最後造訪時間之後建立的新交易，並過濾本人跨帳本記帳、個人私密記事及一般隨手記事
        const { data: latestTxs, error: latestTxsError } = await supabase
          .from('transactions')
          .select('id, type, amount, created_at, transacted_at, creator_id, paid_by, merchant, note, reminder_date, reminder_target')
          .eq('ledger_id', otherL.id)
          .gt('created_at', lastVisitedStr)
          .order('created_at', { ascending: false })
          .limit(20);

        if (latestTxsError) {
          console.warn('查詢跨帳本未讀動態失敗:', otherL.id, latestTxsError.message);
        }

        if (latestTxs && latestTxs.length > 0) {
          const ownIds = await getOwnIdentityIdsForLedger(otherL.id, authId);
          const unreadCount = countUnreadCandidateTxs(latestTxs, lastVisitedStr, ownIds);
          if (unreadCount > 0) {
            newUnreadMap[otherL.id] = unreadCount;
          }
        }
      }

      setUnreadLedgerMap(prev => {
        const next = { ...prev };
        otherLedgers.forEach(ol => {
          if (newUnreadMap[ol.id]) {
            next[ol.id] = newUnreadMap[ol.id];
          } else {
            delete next[ol.id];
          }
        });
        return next;
      });
    } catch (err) {
      console.warn('檢查跨帳本未讀動態失敗:', err);
    }
  };

  // 4. 跨帳本即時動態與紅點監聽器：當 ledgers 變更或切換帳本時自動維護
  useEffect(() => {
    if (!isConfigured || ledgers.length <= 1) {
      if (multiLedgerChannelRef.current) {
        supabase.removeChannel(multiLedgerChannelRef.current);
        multiLedgerChannelRef.current = null;
      }
      return;
    }

    let isSubscribed = true;

    const initMultiLedgerRealtime = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const authId = session?.user?.id;

      if (!isSubscribed) return;

      // 1. 靜態檢查其他帳本是否有新動態
      await checkUnreadLedgers(ledgers, currentLedger.id, authId);

      if (!isSubscribed) return;

      // 2. 訂閱其他帳本的 Realtime 廣播
      if (multiLedgerChannelRef.current) {
        supabase.removeChannel(multiLedgerChannelRef.current);
        multiLedgerChannelRef.current = null;
      }

      const otherLedgers = ledgers.filter(
        l => l.id !== currentLedger.id && isValidUUID(l.id) && !isDemoLedgerId(l.id)
      );
      if (otherLedgers.length === 0) return;

      const ownIdsEntries = await Promise.all(
        otherLedgers.map(async (ol) => [ol.id, await getOwnIdentityIdsForLedger(ol.id, authId)] as const)
      );
      if (!isSubscribed) return;
      const ownIdsMap = new Map<string, Set<string>>(ownIdsEntries);

      const channel = supabase.channel(`multi-ledger-unread-${currentLedger.id}-${Date.now()}`);

      otherLedgers.forEach((otherL) => {
        channel.on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'transactions',
            filter: `ledger_id=eq.${otherL.id}`,
          },
          (payload) => {
            const newRow = payload.new as any;
            if (!newRow) return;

            // 防呆：排除自己跨帳本的記帳、他人私密記事與一般未置頂/無提醒生活記事
            const ownIds = ownIdsMap.get(otherL.id) || new Set<string>();
            if (!isCrossLedgerNotifyableTx(newRow, ownIds)) return;

            // 1. 標記該帳本未讀
            setUnreadLedgerMap(prev => ({
              ...prev,
              [otherL.id]: (prev[otherL.id] || 0) + 1,
            }));

            // 2. 彈出頂部跨帳本即時動態泡泡
            let displayMerchant = '記事';
            const decodedCrossMemo = decodeMemoMerchantTag(newRow.merchant);
            const isCrossMemo =
              newRow.type === 'memo' ||
              decodedCrossMemo.isMemo ||
              (newRow.type === 'transfer' && Number(newRow.amount ?? 0) === 0);

            if (isCrossMemo) {
              const memoData = parseMemoNote(newRow.note);
              displayMerchant = `[${memoData.title}] ${memoData.cleanContent}`;
            } else {
              const { merchant: parsedMerchant } = extractLegacyBracketMerchant(newRow.merchant, newRow.note);
              displayMerchant = parsedMerchant || (newRow.type === 'expense' ? '支出' : '收入');
            }
            const displayAmount = !isCrossMemo && newRow.amount ? ` NT$ ${Number(newRow.amount).toLocaleString('zh-TW')}` : '';

            triggerLiveToast({
              id: `cross-ledger-${otherL.id}-${newRow.id || Date.now()}`,
              type: 'insert',
              actorName: otherL.name,
              avatar: '📬',
              title: `📬 [${otherL.name}] 新記帳`,
              message: `${displayMerchant}${displayAmount}`,
              amount: !isCrossMemo && newRow.amount ? Number(newRow.amount) : undefined,
              createdAt: Date.now(),
            });
          }
        );
      });

      channel.subscribe();
      multiLedgerChannelRef.current = channel;
    };

    initMultiLedgerRealtime();

    return () => {
      isSubscribed = false;
      if (multiLedgerChannelRef.current) {
        supabase.removeChannel(multiLedgerChannelRef.current);
        multiLedgerChannelRef.current = null;
      }
    };
  }, [ledgers, currentLedger.id, isConfigured]);

  // 建立新的家庭公帳 (Owner 發起，高效標準客戶端驗證秒開架構，並啟用單向雜湊安全碼)
  const createLedger = async (
    name: string = '幸福家庭帳本',
    creatorName?: string,
    avatar?: string,
    isReadOnly: boolean = false,
    initialAdminPin?: string
  ): Promise<string | void> => {
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        const { data: anonData } = await supabase.auth.signInAnonymously();
        session = anonData?.session || null;
      }
      const authUserId = session?.user?.id;
      const newLedgerId = generateUUID();
      const newCode = 'FAM-' + Math.floor(1000 + Math.random() * 9000);
      const finalPin = (initialAdminPin || '').trim() || generateRandomPin(6);

      // 若有登入使用者，created_by 優先使用 authUserId 以符合 Supabase RLS (auth.uid() = created_by)
      const creatorProfileId = authUserId || generateUUID();
      const chosenName = creatorName?.trim() || '爸爸 (我)';
      const chosenAvatar = avatar || '👨';

      const isFromDemoUser = isDemoLedgerId(currentLedger?.id) || SWEETHOME_MEMBERS.some(sm => sm.id === currentUser?.id);
      const userGoogleEmail = (!isFromDemoUser ? currentUser?.auth_email : undefined) || (session?.user?.email && !session.user.email.endsWith('@family.local') ? session.user.email : null);

      const newLedger: Ledger = {
        id: newLedgerId,
        name: name.trim() || '幸福家庭帳本',
        description: isReadOnly ? '[READ_ONLY] 全家共享日常開銷帳本' : '全家共享日常開銷帳本',
        currency: 'TWD',
        created_by: creatorProfileId,
        created_at: new Date().toISOString(),
        is_read_only: isReadOnly,
        allow_new_members: true,
      };

      const catsToInsert = DEFAULT_CATEGORIES.map(c => ({
        id: generateUUID(),
        ledger_id: newLedger.id,
        name: c.name,
        icon: c.icon,
        color: c.color,
        type: c.type,
        sort_order: c.sort_order,
      }));

      if (isConfigured) {
        // 步驟 1：建立/更新 Profile (若此 Profile 已存在則不覆寫 display_name，避免污染其他帳本稱謂)
        const { data: existingProf } = await supabase
          .from('profiles')
          .select('id, display_name, is_locked')
          .eq('id', creatorProfileId)
          .maybeSingle();

        if (!existingProf) {
          const profilePayload: Record<string, any> = {
            id: creatorProfileId,
            display_name: chosenName,
            avatar_url: chosenAvatar,
          };
          if (userGoogleEmail) {
            profilePayload.auth_email = userGoogleEmail;
            profilePayload.auth_provider = 'google';
            profilePayload.is_locked = true;
          }
          await supabase.from('profiles').upsert(profilePayload, { onConflict: 'id' });
        } else if (userGoogleEmail && !existingProf.is_locked) {
          await supabase.from('profiles').update({
            auth_email: userGoogleEmail,
            auth_provider: 'google',
            is_locked: true,
          }).eq('id', creatorProfileId);
        }

        // 步驟 2：透過標準 Supabase 客戶端建立 Ledger 主檔（不再寫入明文 admin_pin）
        const { error: lErr } = await supabase.from('ledgers').insert({
          id: newLedger.id,
          name: newLedger.name,
          description: newLedger.description,
          currency: newLedger.currency,
          created_by: creatorProfileId,
          allow_new_members: true,
          is_read_only: isReadOnly,
        });

        if (lErr) {
          console.error('建立帳本雲端主檔失敗:', lErr);
          throw new Error('建立雲端帳本失敗: ' + (lErr.message || 'RLS 權限檢查不通過'));
        }

        // 步驟 3：並行寫入 Owner 成員（帶入此帳本專屬稱謂與頭像）、邀請碼與預設分類
        await Promise.all([
          supabase.from('ledger_members').insert({
            ledger_id: newLedger.id,
            user_id: creatorProfileId,
            role: 'owner',
            custom_name: chosenName,
            custom_avatar: chosenAvatar,
          }).then(res => {
            // 若雲端資料庫尚未遷移 custom_name 欄位，自動降級為標準 insert
            if (res.error && res.error.message?.includes('custom_name')) {
              return supabase.from('ledger_members').insert({
                ledger_id: newLedger.id,
                user_id: creatorProfileId,
                role: 'owner',
              });
            }
            return res;
          }),
          supabase.from('ledger_invites').insert({
            ledger_id: newLedger.id,
            invite_code: newCode,
            created_by: creatorProfileId,
            expires_at: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
            max_uses: null,
          }),
          supabase.from('categories').insert(catsToInsert),
        ]);

        // 步驟 3.1：建立管理員記錄後，透過安全 RPC 將應急安全碼單向雜湊寫入 ledger_secrets
        try {
          const { error: pinErr } = await supabase.rpc('secure_set_admin_pin', {
            p_ledger_id: newLedger.id,
            p_admin_pin: finalPin,
          });
          if (pinErr) {
            console.warn('雲端設定新建帳本安全碼失敗:', pinErr);
          }
        } catch (pinRpcErr) {
          console.warn('雲端設定新建帳本安全碼異常:', pinRpcErr);
        }
      }

      // 步驟 4：本地狀態與快取秒開初始化（0ms 極速切換，離線驗證改存單向 SHA-256 雜湊）
      setUserRole('owner');
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), 'owner');
      setInviteCode(newCode);
      setInviteMeta({
        expiresAt: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
        maxUses: null,
        usedCount: 0,
      });
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), newCode);
      const offlineHash = hashPinForOffline(newLedger.id, finalPin);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ADMIN_PIN_HASH), offlineHash);
      await AsyncStorage.setItem(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${newLedger.id}`, offlineHash);
      await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.ADMIN_PIN)).catch(() => {});
      await AsyncStorage.removeItem(`${STORAGE_KEYS.ADMIN_PIN}_${newLedger.id}`).catch(() => {});
      await refreshPinStatus(newLedger.id);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'true');
      setHasJoinedLedger(true);
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${newLedger.id}`, String(isReadOnly));
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${newLedger.id}`, 'true');

      // 關鍵：全新帳本明細、卡片帳戶與週期規則 100% 清零，並清除全域遺留快取
      setTransactions([]);
      inMemoryLedgerTxCacheRef.current.set(newLedger.id, []);
      await AsyncStorage.setItem(`${STORAGE_KEYS.TRANSACTIONS}_${newLedger.id}`, '[]');
      AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.TRANSACTIONS)).catch(() => {});

      setPaymentAccounts([]);
      await AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${newLedger.id}`, '[]');
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS), '[]');
      await AsyncStorage.setItem(`${STORAGE_KEYS.ACCOUNTS_INITIALIZED}_${newLedger.id}`, 'true');

      setRecurringRules([]);
      await AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${newLedger.id}`, '[]');
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.RECURRING_RULES), '[]');

      setPaymentMethods(DEFAULT_PAYMENT_METHODS);
      await AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_METHODS}_${newLedger.id}`, JSON.stringify(DEFAULT_PAYMENT_METHODS));
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_METHODS), JSON.stringify(DEFAULT_PAYMENT_METHODS));

      const cleanNewCats = applyCategoriesList(catsToInsert, newLedger.id);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(cleanNewCats));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${newLedger.id}`, JSON.stringify(cleanNewCats));

      const updatedMe: Profile = {
        id: creatorProfileId,
        display_name: chosenName,
        avatar_url: chosenAvatar,
        custom_name: chosenName,
        custom_avatar: chosenAvatar,
        role: 'owner',
        auth_email: userGoogleEmail || undefined,
        is_locked: Boolean(userGoogleEmail),
      };
      setCurrentUser(updatedMe);
      setMembers([updatedMe]);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedMe));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${newLedger.id}`, JSON.stringify(updatedMe));
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${newLedger.id}`, JSON.stringify([updatedMe]));

      setCurrentLedger(newLedger);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(newLedger));

      const updatedLedgerItem = {
        ...newLedger,
        userRole: 'owner' as const,
        userDisplayName: chosenName,
        userAvatar: chosenAvatar,
      };

      setLedgers(prev => {
        const nextList = [
          updatedLedgerItem,
          ...(prev || []).filter(l => l.id !== newLedger.id),
        ];
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(nextList)).catch(() => {});
        return nextList;
      });

      // 背景接力建立 Realtime 訂閱，不阻擋介面響應
      setupRealtimeSubscription(newLedger.id);
      return newLedger.id;
    } catch (err: any) {
      console.warn('建立帳本失敗:', err);
      safeAlert('建立失敗', '建立帳本時發生錯誤: ' + (err.message || '請檢查網路連線'));
      throw err;
    }
  };

  // 切換指定帳本之唯讀鎖定保護模式 (防止意外異動與歷史歸檔)
  const toggleLedgerReadOnly = async (ledgerId: string, readOnly?: boolean): Promise<boolean> => {
    try {
      const target = ledgers.find(l => l.id === ledgerId) || (currentLedger.id === ledgerId ? currentLedger : null);
      if (!target) return false;
      const prevLedgers = ledgers;
      const prevCurrentLedger = currentLedger;
      const prevReadOnly = Boolean(target.is_read_only);
      const nextVal = readOnly !== undefined ? readOnly : !target.is_read_only;

      const updatedLedgers = ledgers.map(l => l.id === ledgerId ? { ...l, is_read_only: nextVal } : l);
      setLedgers(updatedLedgers);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(updatedLedgers));
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${ledgerId}`, String(nextVal));

      if (currentLedger.id === ledgerId) {
        const updatedCur = { ...currentLedger, is_read_only: nextVal };
        setCurrentLedger(updatedCur);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updatedCur));
      }

      if (isConfigured && !isDemoLedgerId(ledgerId)) {
        const currentDesc = target.description || '';
        let newDesc = currentDesc;
        if (nextVal) {
          if (!newDesc.includes('[READ_ONLY]')) {
            newDesc = `[READ_ONLY] ${newDesc}`.trim();
          }
        } else {
          newDesc = newDesc.replace(/\[READ_ONLY\]\s*/g, '').trim();
        }
        const cloudRes = await executeCloudWrite({
          callRpc: () =>
            supabase.rpc('secure_update_ledger', {
              p_ledger_id: ledgerId,
              p_payload: { is_read_only: nextVal, description: newDesc },
              p_operator_id: currentUser?.id,
              p_admin_pin: undefined,
            }),
          runFallback: async () => {
            const { error } = await supabase
              .from('ledgers')
              .update({
                description: newDesc,
                is_read_only: nextVal,
                updated_at: new Date().toISOString(),
              })
              .eq('id', ledgerId);
            if (error) return { ok: false, error: error.message };
            return { ok: true };
          },
          defaultErrorMessage: '切換唯讀鎖定失敗，請稍後再試',
        });

        if (!cloudRes.ok) {
          setLedgers(prevLedgers);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(prevLedgers));
          await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_READ_ONLY}_${ledgerId}`, String(prevReadOnly));
          if (prevCurrentLedger.id === ledgerId) {
            setCurrentLedger(prevCurrentLedger);
            await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(prevCurrentLedger));
          }
          safeAlert('設定失敗', cloudRes.message || '切換唯讀鎖定失敗');
          return false;
        }
      }
      return true;
    } catch (err) {
      console.error('toggleLedgerReadOnly 失敗:', err);
      return false;
    }
  };

  // 切換家庭門禁安全鎖 (僅限 Owner/Admin 操作，關閉時阻斷新成員加入)
  const updateAllowNewMembers = async (allowed: boolean, targetLedgerId?: string): Promise<{ success: boolean; message?: string }> => {
    try {
      const targetId = targetLedgerId || currentLedger.id;
      if (isDemoLedgerId(targetId)) {
        if (targetId === currentLedger.id) {
          const updated = { ...currentLedger, allow_new_members: allowed };
          setCurrentLedger(updated);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updated));
        }
        await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${targetId}`, String(allowed));
        return { success: true };
      }

      if (isConfigured) {
        const cloudRes = await executeCloudWrite({
          callRpc: () =>
            supabase.rpc('secure_update_ledger', {
              p_ledger_id: targetId,
              p_payload: { allow_new_members: allowed },
              p_operator_id: currentUser?.id,
              p_admin_pin: undefined,
            }),
          runFallback: async () => {
            const { error } = await supabase
              .from('ledgers')
              .update({ allow_new_members: allowed, updated_at: new Date().toISOString() })
              .eq('id', targetId);
            if (error) return { ok: false, error: error.message };
            return { ok: true };
          },
          defaultErrorMessage: '切換家庭門禁失敗，請稍後再試',
        });

        if (!cloudRes.ok) {
          return { success: false, message: cloudRes.message || '切換家庭門禁失敗' };
        }
      }

      if (targetId === currentLedger.id) {
        const updated = { ...currentLedger, allow_new_members: allowed };
        setCurrentLedger(updated);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updated));
      }
      setLedgers(prev => prev.map(l => (l.id === targetId ? { ...l, allow_new_members: allowed } : l)));
      await AsyncStorage.setItem(`${STORAGE_KEYS.LEDGER_ALLOW_NEW_MEMBERS}_${targetId}`, String(allowed));
      return { success: true };
    } catch (err: any) {
      console.warn('切換家庭門禁安全鎖出錯:', err);
      return { success: false, message: err?.message || '操作失敗，請稍後重試' };
    }
  };

  // 修改家庭公帳名稱 (管理員專屬)
  const updateLedgerName = async (newName: string): Promise<boolean> => {
    const clean = newName.trim();
    if (!clean) {
      safeAlert('提示', '帳本名稱不能為空');
      return false;
    }
    const prevCurrentLedger = currentLedger;
    const prevLedgers = ledgers;
    const updatedLedger = { ...currentLedger, name: clean };
    setCurrentLedger(updatedLedger);
    setLedgers(prev => prev.map(l => (l.id === currentLedger.id ? { ...l, name: clean } : l)));
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(updatedLedger));

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      const cloudRes = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('secure_update_ledger', {
            p_ledger_id: currentLedger.id,
            p_payload: { name: clean },
            p_operator_id: currentUser?.id,
            p_admin_pin: undefined,
          }),
        runFallback: async () => {
          const { error } = await supabase
            .from('ledgers')
            .update({ name: clean, updated_at: new Date().toISOString() })
            .eq('id', currentLedger.id);
          if (error) return { ok: false, error: error.message };
          return { ok: true };
        },
        defaultErrorMessage: '修改帳本名稱失敗，請稍後再試',
      });

      if (!cloudRes.ok) {
        setCurrentLedger(prevCurrentLedger);
        setLedgers(prevLedgers);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(prevCurrentLedger));
        safeAlert('修改失敗', cloudRes.message || '修改帳本名稱失敗');
        return false;
      }
    }
    return true;
  };

  // 透過邀請碼或專屬連結加入帳本 (家人加入或認領既有身分，支援管理員 PIN 碼驗證)
  const joinLedgerByCode = async (
    codeOrUrl: string,
    memberName?: string,
    avatar?: string,
    claimedMember?: Profile,
    adminPinInput?: string
  ): Promise<{ success: boolean; message?: string }> => {
    try {
      if (!codeOrUrl || !codeOrUrl.trim()) {
        return { success: false, message: '請輸入有效的邀請碼或邀請連結' };
      }

      let code = codeOrUrl.trim();
      let extractedJoinId = '';

      if (code.includes('http://') || code.includes('https://') || code.includes('?')) {
        try {
          const urlObj = new URL(code.startsWith('http') ? code : `https://dummy.com/${code}`);
          const pInvite = urlObj.searchParams.get('invite');
          const pJoin = urlObj.searchParams.get('join') || urlObj.searchParams.get('ledger');
          if (pInvite) code = pInvite.trim();
          if (pJoin) extractedJoinId = pJoin.trim();
        } catch {
          // ignore parsing error
        }
      }

      // 🎮 官方示範體驗帳本 (SWEETHOME)：100% 純本機沙盒加入，絕不觸碰雲端表單（自建雲端不啟用）
      if (
        code.toUpperCase() === SWEETHOME_INVITE_CODE ||
        isDemoLedgerId(code) ||
        isDemoLedgerId(extractedJoinId)
      ) {
        if (isCustomSupabaseBackend()) {
          return {
            success: false,
            message: '目前為自建私有雲端模式，未提供官方示範帳本，請輸入家庭邀請碼或建立新帳本。',
          };
        }
        const demoUser = claimedMember || SWEETHOME_MEMBERS[0];
        const demoRole: 'owner' | 'admin' | 'member' =
          demoUser.id === SWEETHOME_MEMBERS[0].id ? 'owner' : 'member';
        setCurrentUser(demoUser);
        setMembers(SWEETHOME_MEMBERS);
        setUserRole(demoRole);
        setInviteCode(SWEETHOME_INVITE_CODE);
        setPendingInviteCode(null);
        setHasJoinedLedger(true);
        // 示範沙盒僅寫入 SWEETHOME 專屬記憶快取，絕不覆寫真實帳本共用的全域 CURRENT_USER
        await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${SWEETHOME_LEDGER_ID}`, JSON.stringify(demoUser));
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), demoRole);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), SWEETHOME_INVITE_CODE);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'true');
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(SWEETHOME_LEDGER));
        await loadLedgerData(SWEETHOME_LEDGER, demoUser.id);

        // 🎮 匿名訪客試玩打點統計（三層白名單嚴格排除智爸、家人與開發環境）
        recordDemoTryoutSafely({
          userEmail: currentUser?.email,
          authEmail: currentUser?.auth_email,
          currentLedgerId: currentLedger?.id,
          inAdminMode: Boolean(isAdminMode || isOwner),
        }).catch(() => {});

        return { success: true };
      }

      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        const { data: anonData } = await supabase.auth.signInAnonymously();
        session = anonData?.session || null;
      }
      const authUserId = session?.user?.id || generateUUID();

      let targetLedger: Ledger | null = null;
      let targetLedgerId = extractedJoinId;

      const targetRole = claimedMember?.role || undefined;
      const isClaimingAdmin = claimedMember?.role === 'owner' || claimedMember?.role === 'admin';

      // Google 電子鎖保護：若欲認領之成員已鎖定，禁止一般邀請碼直接冒名認領
      if (claimedMember?.is_locked) {
        if (!currentUser.auth_email || currentUser.auth_email.toLowerCase() !== (claimedMember.auth_email || '').toLowerCase()) {
          return {
            success: false,
            message: `「${claimedMember.display_name}」身分已受 Google 帳號鎖定保護，無法直接透過邀請碼認領。請在加入後使用「以 Google 帳號認領身分」！`
          };
        }
      }

      // 嚴格門禁防護：絕不允許未選身分且未填寫暱稱時，在背景自動以「家庭成員」假人新增成員
      if (!claimedMember && (!memberName || !memberName.trim() || memberName.trim() === '家庭成員')) {
        return {
          success: false,
          message: '請選擇您在家庭中的稱謂或輸入您的專屬暱稱，無法建立空白或匿名成員。',
        };
      }

      const initialDisplayName = claimedMember
        ? claimedMember.display_name
        : (memberName?.trim() || '新成員');
      const initialAvatar = claimedMember
        ? claimedMember.avatar_url
        : (avatar || '👤');

      if (isConfigured && authUserId) {
        // 先將當前裝置 Session 的 Profile 稱謂對齊 (無論是認領身分或新建暱稱，杜絕在資料庫以預設「家庭成員」被插入)
        await supabase.from('profiles').upsert({
          id: authUserId,
          display_name: initialDisplayName,
          avatar_url: initialAvatar,
          updated_at: new Date().toISOString(),
        });
      }

      // 1. 優先使用 SECURITY DEFINER 的 join_ledger_by_invite 函式以邀請碼加入 (自動驗證 PIN 與繞過 RLS 限制)
      if (code) {
        try {
          const { data: rpcRes } = await supabase.rpc('join_ledger_by_invite', {
            invite_code_input: code,
            claimed_role: targetRole,
            admin_pin_input: adminPinInput?.trim() || null,
          });

          if (rpcRes) {
            if (!rpcRes.success) {
              return { success: false, message: rpcRes.message || '加入帳本失敗' };
            }
            if (rpcRes.ledger_id) {
              targetLedgerId = rpcRes.ledger_id;
            }
          }
        } catch (rpcE) {
          console.warn('RPC 加入帳本嘗試失敗，改用備用邏輯:', rpcE);
        }
      }

      // 2. 獲取帳本實體
      if (isValidUUID(targetLedgerId)) {
        const { data: lData } = await supabase.from('ledgers').select('*').eq('id', targetLedgerId).maybeSingle();
        if (lData) targetLedger = lData as unknown as Ledger;
      }

      if (!targetLedger) {
        const { data: invRow } = await supabase
          .from('ledger_invites')
          .select('ledger_id, invite_code, ledgers(*)')
          .ilike('invite_code', code)
          .maybeSingle();

        if (invRow && invRow.ledgers) {
          targetLedger = invRow.ledgers as unknown as Ledger;
          targetLedgerId = targetLedger.id;
        }
      }

      if (!targetLedger && isValidUUID(code)) {
        const { data: lData } = await supabase.from('ledgers').select('*').eq('id', code).maybeSingle();
        if (lData) {
          targetLedger = lData as unknown as Ledger;
          targetLedgerId = lData.id;
        }
      }

      if (!targetLedger) {
        return { success: false, message: '找不到此邀請碼對應的帳本，請確認代碼是否正確！' };
      }

      const isCreator = targetLedger.created_by === authUserId;

      // 門禁安全鎖檢查：若帳本已關閉新成員加入，且呼叫者既非建立者也非現有成員，則阻斷加入
      if (targetLedger.allow_new_members === false) {
        let isExistingMember = false;
        if (isConfigured) {
          const { data: memCheck } = await supabase
            .from('ledger_members')
            .select('user_id')
            .eq('ledger_id', targetLedger.id)
            .eq('user_id', authUserId)
            .maybeSingle();
          if (memCheck) isExistingMember = true;

          // 跨裝置 Google 身分穿透辨識：若該裝置的 Google 綁定信箱已屬於該帳本成員（例如瑩媽），視為合法家庭成員放行
          if (!isExistingMember) {
            const checkEmail = (session?.user?.email && !session.user.email.endsWith('@family.local'))
              ? session.user.email
              : (currentUser.auth_email || currentUser.email || null);
            if (checkEmail) {
              const { data: boundInLedger } = await supabase
                .from('ledger_members')
                .select('user_id, profiles!inner(auth_email)')
                .eq('ledger_id', targetLedger.id)
                .ilike('profiles.auth_email', checkEmail);
              if (boundInLedger && boundInLedger.length > 0) {
                isExistingMember = true;
              }
            }
          }
        }
        if (!isCreator && !isExistingMember) {
          return {
            success: false,
            message: '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
          };
        }
      }

      // 若非原始建立者，但試圖認領管理員身分，改由雲端安全碼雜湊 RPC 核對（不再於前端比對明文）
      if (!isCreator && isClaimingAdmin) {
        const cleanInputPin = adminPinInput?.trim() || '';
        if (!cleanInputPin) {
          return {
            success: false,
            message: '請輸入管理員安全碼！若您是一般家庭成員，請直接點選其他家庭成員稱謂或建立新身分。',
          };
        }
        if (isConfigured && !isDemoLedgerId(targetLedger.id)) {
          const { data: verifyRes, error: verifyErr } = await supabase.rpc('verify_admin_pin', {
            p_ledger_id: targetLedger.id,
            p_pin: cleanInputPin,
          });
          if (verifyErr || !verifyRes?.verified) {
            return {
              success: false,
              message:
                verifyRes?.message ||
                '管理員安全 PIN 碼錯誤！若您是一般家庭成員，請直接點選其他家庭成員稱謂或建立新身分。',
            };
          }
        }
      }

      const assignedRole: 'owner' | 'admin' | 'member' = isCreator
        ? 'owner'
        : (isClaimingAdmin ? (claimedMember?.role === 'admin' ? 'admin' : 'owner') : 'member');

      const finalDisplayName = claimedMember
        ? claimedMember.display_name
        : (memberName?.trim() || (isCreator ? '爸爸 (我)' : '新成員'));
      const finalAvatar = claimedMember
        ? claimedMember.avatar_url
        : (avatar || (isCreator ? '👨' : '👩'));

      if (isConfigured) {
        // 1. 同步當前裝置 Session 在 profiles 中的稱謂與頭像 (無論新成員或認領，Profile 始終對齊真實稱謂，杜絕預設「家庭成員」殘留)
        await supabase.from('profiles').upsert({
          id: authUserId,
          display_name: finalDisplayName,
          avatar_url: finalAvatar,
          updated_at: new Date().toISOString(),
        });

        // 2. 寫入 ledger_members 表
        await supabase.from('ledger_members').upsert({
          ledger_id: targetLedger.id,
          user_id: authUserId,
          role: assignedRole,
        }, { onConflict: 'ledger_id,user_id' });
      }

      // 決定本機裝置上活躍的成員 Profile (若認領既有身分，本機身分即為該成員)
      const updatedMe: Profile = claimedMember ? {
        ...claimedMember,
        role: assignedRole,
      } : {
        id: authUserId,
        display_name: finalDisplayName,
        avatar_url: finalAvatar,
        role: assignedRole,
      };

      setCurrentUser(updatedMe);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedMe));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedger.id}`, JSON.stringify(updatedMe));

      setUserRole(assignedRole);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), assignedRole);
      setInviteCode(code);
      setPendingInviteCode(null);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), code);

      const cleanedInputPin = adminPinInput?.trim();
      if (cleanedInputPin && (isCreator || isClaimingAdmin)) {
        const offlineHash = hashPinForOffline(targetLedger.id, cleanedInputPin);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.ADMIN_PIN_HASH), offlineHash);
        await AsyncStorage.setItem(`${STORAGE_KEYS.ADMIN_PIN_HASH}_${targetLedger.id}`, offlineHash);
      }
      await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.ADMIN_PIN)).catch(() => {});
      await AsyncStorage.removeItem(`${STORAGE_KEYS.ADMIN_PIN}_${targetLedger.id}`).catch(() => {});
      await refreshPinStatus(targetLedger.id);

      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'true');
      setHasJoinedLedger(true);
      setLedgers(prev => {
        const nextList = mergeLedgerListSafely(prev, [
          { ...targetLedger, userRole: assignedRole, userDisplayName: finalDisplayName, userAvatar: finalAvatar },
        ]);
        const sorted = [
          nextList.find(l => l.id === targetLedger.id)!,
          ...nextList.filter(l => l.id !== targetLedger.id),
        ];
        AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(sorted)).catch(() => {});
        return sorted;
      });

      await loadLedgerData(targetLedger, authUserId);
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.history) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      return { success: true };
    } catch (err: any) {
      console.warn('加入帳本時出錯:', err);
      return { success: false, message: err.message || '加入帳本失敗，請稍後重試' };
    }
  };

  // 預覽邀請碼對應的帳本與既有成員名單（供認領身分使用）
  const previewInvite = async (
    codeOrUrl: string
  ): Promise<{
    success: boolean;
    ledgerId?: string;
    ledgerName?: string;
    members?: Profile[];
    message?: string;
    isGateLocked?: boolean;
  }> => {
    try {
      if (!codeOrUrl || !codeOrUrl.trim()) {
        return { success: false, message: '請輸入有效的邀請碼或邀請連結' };
      }

      let code = codeOrUrl.trim();
      let extractedJoinId = '';

      if (code.includes('http://') || code.includes('https://') || code.includes('?')) {
        try {
          const urlObj = new URL(code.startsWith('http') ? code : `https://dummy.com/${code}`);
          const pInvite = urlObj.searchParams.get('invite');
          const pJoin = urlObj.searchParams.get('join') || urlObj.searchParams.get('ledger');
          if (pInvite) code = pInvite.trim();
          if (pJoin) extractedJoinId = pJoin.trim();
        } catch {
          // ignore parsing error
        }
      }

      const lookupCode = code || extractedJoinId;

      // 🎮 官方示範體驗帳本 (SWEETHOME)：本機即刻預覽 4 位示範成員（自建雲端不啟用）
      if (
        lookupCode.toUpperCase() === SWEETHOME_INVITE_CODE ||
        isDemoLedgerId(lookupCode) ||
        isDemoLedgerId(extractedJoinId)
      ) {
        if (isCustomSupabaseBackend()) {
          return {
            success: false,
            message: '目前為自建私有雲端模式，未提供官方示範帳本。',
          };
        }
        return {
          success: true,
          ledgerId: SWEETHOME_LEDGER_ID,
          ledgerName: SWEETHOME_LEDGER.name,
          members: SWEETHOME_MEMBERS,
        };
      }

      // 1. 優先嘗試 RPC 獲取預覽 (SECURITY DEFINER 供訪客查詢成員與帳本名稱)
      if (isConfigured) {
        try {
          const { data: rpcRes, error: rpcErr } = await supabase.rpc('get_ledger_invite_preview', {
            invite_code_input: lookupCode,
          });

          if (!rpcErr && rpcRes && rpcRes.success) {
            const rawMems: Profile[] = (rpcRes.members || []).map((m: any) => ({
              id: m.id,
              display_name: m.display_name,
              avatar_url: m.avatar_url,
              role: m.role || 'member',
            }));
            return {
              success: true,
              ledgerId: rpcRes.ledger_id,
              ledgerName: rpcRes.ledger_name,
              members: deduplicateMembers(rawMems),
            };
          } else if (rpcRes && !rpcRes.success && (rpcRes.is_gate_locked || rpcRes.message?.includes('門禁') || rpcRes.message?.includes('關閉'))) {
            return {
              success: false,
              isGateLocked: true,
              message: rpcRes.message || '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
            };
          } else if (
            rpcRes &&
            !rpcRes.success &&
            (rpcRes.error === 'invite_expired' ||
              rpcRes.error === 'invite_max_uses_reached' ||
              rpcRes.error === 'invite_lookup_locked' ||
              rpcRes.is_expired ||
              rpcRes.is_max_uses_reached)
          ) {
            return {
              success: false,
              message: rpcRes.message || '此邀請碼已過期或已達使用次數上限，請聯繫帳本管理員重新產生',
            };
          }
        } catch (rpcErr) {
          console.warn('RPC 預覽邀請碼失敗，改用備用查詢:', rpcErr);
        }

        // 2. 備用查詢（若尚未在 Supabase 執行新 RPC 腳本）
        let targetLedgerId = extractedJoinId;
        let targetLedgerName = '';

        if (!targetLedgerId && lookupCode) {
          const { data: invRow } = await supabase
            .from('ledger_invites')
            .select('ledger_id, ledgers(id, name, created_by, allow_new_members)')
            .ilike('invite_code', lookupCode)
            .maybeSingle();

          if (invRow) {
            targetLedgerId = invRow.ledger_id;
            targetLedgerName = (invRow.ledgers as any)?.name || '';
            const ledgerMeta = invRow.ledgers as any;
            if (ledgerMeta && ledgerMeta.allow_new_members === false) {
              const { data: { session } } = await supabase.auth.getSession();
              const uid = session?.user?.id || currentUser.id;
              const isCreator = ledgerMeta.created_by === uid;
              const { data: existingMem } = await supabase
                .from('ledger_members')
                .select('user_id')
                .eq('ledger_id', targetLedgerId)
                .eq('user_id', uid)
                .maybeSingle();

              let isBoundFamilyMember = false;
              const checkEmail = (session?.user?.email && !session.user.email.endsWith('@family.local'))
                ? session.user.email
                : (currentUser.auth_email || currentUser.email || null);
              if (checkEmail && isConfigured) {
                try {
                  const { data: boundInLedger } = await supabase
                    .from('ledger_members')
                    .select('user_id, profiles!inner(auth_email)')
                    .eq('ledger_id', targetLedgerId)
                    .ilike('profiles.auth_email', checkEmail);
                  if (boundInLedger && boundInLedger.length > 0) {
                    isBoundFamilyMember = true;
                  }
                } catch {}
              }

              if (!isCreator && !existingMem && !isBoundFamilyMember) {
                return {
                  success: false,
                  isGateLocked: true,
                  message: '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
                };
              }
            }
          }
        }

        if (targetLedgerId) {
          if (!targetLedgerName) {
            const { data: lData } = await supabase
              .from('ledgers')
              .select('id, name, created_by, allow_new_members')
              .eq('id', targetLedgerId)
              .maybeSingle();
            if (lData) {
              targetLedgerName = lData.name;
              if (lData.allow_new_members === false) {
                const { data: { session } } = await supabase.auth.getSession();
                const uid = session?.user?.id || currentUser.id;
                const isCreator = lData.created_by === uid;
                const { data: existingMem } = await supabase
                  .from('ledger_members')
                  .select('user_id')
                  .eq('ledger_id', targetLedgerId)
                  .eq('user_id', uid)
                  .maybeSingle();

                let isBoundFamilyMember = false;
                const checkEmail = (session?.user?.email && !session.user.email.endsWith('@family.local'))
                  ? session.user.email
                  : (currentUser.auth_email || currentUser.email || null);
                if (checkEmail && isConfigured) {
                  try {
                    const { data: boundInLedger } = await supabase
                      .from('ledger_members')
                      .select('user_id, profiles!inner(auth_email)')
                      .eq('ledger_id', targetLedgerId)
                      .ilike('profiles.auth_email', checkEmail);
                    if (boundInLedger && boundInLedger.length > 0) {
                      isBoundFamilyMember = true;
                    }
                  } catch {}
                }

                if (!isCreator && !existingMem && !isBoundFamilyMember) {
                  return {
                    success: false,
                    isGateLocked: true,
                    message: '🔒 此家庭公帳已啟動門禁安全防護（已關閉新成員加入通道），無法加入。若您是家庭成員，請聯繫管理員暫時開啟門禁！',
                  };
                }
              }
            }
          }

          const { data: memRows } = await supabase
            .from('ledger_members')
            .select('user_id, role, profiles(*)')
            .eq('ledger_id', targetLedgerId);

          const foundMembers: Profile[] = (memRows || [])
            .map((r: any) => {
              if (!r.profiles) return null;
              return {
                ...r.profiles,
                role: r.role || 'member',
              };
            })
            .filter(Boolean);

          return {
            success: true,
            ledgerId: targetLedgerId,
            ledgerName: targetLedgerName || '家庭共享帳本',
            members: deduplicateMembers(foundMembers),
          };
        }
      }

      return { success: false, message: '找不到此邀請碼對應的帳本或邀請已失效' };
    } catch (e: any) {
      return { success: false, message: e.message || '查詢邀請失敗' };
    }
  };

  // 重新產生邀請碼 (Owner 專屬，舊代碼作廢，支援可選效期與次數上限)
  const regenerateInviteCode = async (options?: InviteCodeOptions): Promise<string> => {
    const newCode = 'FAM-' + Math.floor(1000 + Math.random() * 9000);
    const expiresInDays = options?.expiresInDays === undefined ? 365 : options.expiresInDays;
    const maxUses = options?.maxUses === undefined ? null : options.maxUses;
    let resolvedExpiresAt: string | null =
      expiresInDays === null || expiresInDays <= 0
        ? null
        : new Date(Date.now() + expiresInDays * 24 * 3600 * 1000).toISOString();

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id || currentUser.id;

      const cloudRes = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('secure_set_invite_code', {
            p_ledger_id: currentLedger.id,
            p_invite_code: newCode,
            p_operator_id: uid,
            p_admin_pin: undefined,
            p_expires_in_days: expiresInDays,
            p_max_uses: maxUses,
          }),
        runFallback: async () => {
          const { error: delErr } = await supabase
            .from('ledger_invites')
            .delete()
            .eq('ledger_id', currentLedger.id);
          if (delErr) return { ok: false, error: delErr.message };

          const { error: insErr } = await supabase.from('ledger_invites').insert({
            ledger_id: currentLedger.id,
            invite_code: newCode,
            created_by: uid,
            expires_at: resolvedExpiresAt,
            max_uses: maxUses,
            used_count: 0,
          });
          if (insErr) return { ok: false, error: insErr.message };
          return { ok: true };
        },
        defaultErrorMessage: '雲端更新邀請碼失敗，請稍後再試',
      });

      if (!cloudRes.ok) {
        safeAlert('產生邀請碼失敗', cloudRes.message || '雲端更新邀請碼失敗');
        return inviteCode;
      }

      if (cloudRes.data && 'expires_at' in cloudRes.data) {
        resolvedExpiresAt = cloudRes.data.expires_at ?? null;
      }
    }

    setInviteCode(newCode);
    setInviteMeta({
      expiresAt: resolvedExpiresAt,
      maxUses: maxUses && maxUses > 0 ? maxUses : null,
      usedCount: 0,
    });
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), newCode);
    return newCode;
  };

  // 自訂邀請碼 (Owner 專屬，支援設定有效期限與使用次數上限)
  const updateInviteCode = async (customCode: string, options?: InviteCodeOptions): Promise<boolean> => {
    const clean = customCode.trim().toUpperCase();
    if (clean.length < 3 || clean.length > 15) {
      safeAlert('邀請碼設定', '邀請碼長度需在 3 至 15 個字元之間');
      return false;
    }

    const expiresInDays = options?.expiresInDays === undefined ? 365 : options.expiresInDays;
    const maxUses = options?.maxUses === undefined ? null : options.maxUses;
    let resolvedExpiresAt: string | null =
      expiresInDays === null || expiresInDays <= 0
        ? null
        : new Date(Date.now() + expiresInDays * 24 * 3600 * 1000).toISOString();

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const uid = session?.user?.id || currentUser.id;

        // 1. 優先嘗試零金鑰安全預存程序 secure_set_invite_code
        let rpcHandled = false;
        try {
          const { data: rpcRes, error: rpcErr } = await supabase.rpc('secure_set_invite_code', {
            p_ledger_id: currentLedger.id,
            p_invite_code: clean,
            p_operator_id: uid,
            p_admin_pin: undefined,
            p_expires_in_days: expiresInDays,
            p_max_uses: maxUses,
          });
          if (!rpcErr && rpcRes) {
            rpcHandled = true;
            if (rpcRes.success === false) {
              safeAlert('邀請碼設定', rpcRes.message || '此自訂代碼已被其他家庭使用，請換一個！');
              return false;
            }
            if ('expires_at' in rpcRes) {
              resolvedExpiresAt = rpcRes.expires_at ?? null;
            }
          }
        } catch {}

        if (!rpcHandled) {
          // 檢查此代碼是否已被「其他家庭」使用
          const { data: existing } = await supabase
            .from('ledger_invites')
            .select('id, ledger_id')
            .ilike('invite_code', clean)
            .maybeSingle();

          if (existing && existing.ledger_id !== currentLedger.id) {
            safeAlert('邀請碼設定', '此自訂代碼已被其他家庭使用，請換一個！');
            return false;
          }

          await supabase.from('ledger_invites').delete().eq('ledger_id', currentLedger.id);
          const { error } = await supabase.from('ledger_invites').insert({
            ledger_id: currentLedger.id,
            invite_code: clean,
            created_by: uid,
            expires_at: resolvedExpiresAt,
            max_uses: maxUses,
            used_count: 0,
          });
          if (error) {
            safeAlert('邀請碼設定', '此自訂代碼已被其他家庭使用，請換一個！');
            return false;
          }
        }
      } catch (e) {
        console.warn('自訂邀請碼時發生錯誤:', e);
        safeAlert('邀請碼設定', '變更邀請碼失敗，請稍後再試');
        return false;
      }
    }

    setInviteCode(clean);
    setInviteMeta({
      expiresAt: resolvedExpiresAt,
      maxUses: maxUses && maxUses > 0 ? maxUses : null,
      usedCount: 0,
    });
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.INVITE_CODE), clean);
    return true;
  };

  // 自訂管理員安全 PIN 碼 (Owner 專屬)
  const getInviteLink = (): string => {
    let base = 'https://mattyu99.github.io/family-ledger/';
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
      base = window.location.origin + window.location.pathname;
    }
    if (currentLedger.id === SWEETHOME_LEDGER_ID || isDemoLedgerId(currentLedger.id)) {
      return `${base}?invite=${SWEETHOME_INVITE_CODE}`;
    }
    return `${base}?invite=${inviteCode}&join=${currentLedger.id}`;
  };

  // 確認切換至新邀請碼帳本
  const confirmPendingInvite = async (name?: string, avatar?: string, claimedMember?: Profile) => {
    if (pendingInviteCode) {
      const joinName = name || (currentUser.display_name !== '家庭成員' ? currentUser.display_name : '媽媽');
      const joinAvatar = avatar || currentUser.avatar_url || '👩';
      await joinLedgerByCode(pendingInviteCode, joinName, joinAvatar, claimedMember);
      setPendingInviteCode(null);
    }
  };

  // 取消切換
  const cancelPendingInvite = () => {
    setPendingInviteCode(null);
  };

  // 離開當前帳本 (回到冷啟動首頁，並從雲端解除成員綁定)
  const leaveCurrentLedger = async () => {
    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const myAuthId = session?.user?.id;
        const userIdsToRemove = Array.from(new Set([myAuthId, currentUser?.id].filter(Boolean) as string[]));
        const leaveGuard = shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: currentLedger.created_by,
          userIdsToRemove,
          members,
        });
        if (!leaveGuard.preserveCloudMembership && userIdsToRemove.length > 0) {
          await supabase
            .from('ledger_members')
            .delete()
            .eq('ledger_id', currentLedger.id)
            .in('user_id', userIdsToRemove);
        }
        // 清除此裝置在該帳本的註冊記錄
        const devId = await getDeviceId();
        await supabase
          .from('member_devices')
          .delete()
          .eq('ledger_id', currentLedger.id)
          .eq('device_id', devId);
      } catch (e) {
        console.warn('雲端退出帳本失敗:', e);
      }
    }

    // 清理此帳本的本地專屬身分與快取記錄
    await AsyncStorage.removeItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.TRANSACTIONS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_METHODS}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.RECURRING_RULES}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.BUDGET}_${currentLedger.id}`);
    await AsyncStorage.removeItem(`${STORAGE_KEYS.LAST_VISITED_PREFIX}${currentLedger.id}`);

    // 徹底清除全域交易與快取，避免殘留孤兒明細污染下一本帳本或重新加入時膨脹
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.TRANSACTIONS));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.MEMBERS));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.ALIAS_MAP));
    inMemoryLedgerTxCacheRef.current.clear();
    setTransactions([]);
    setMembers([]);
    setPaymentAccounts([]);
    setMemberAliasMap({});

    // 重要：自帳本清單中移除當前帳本，避免切換清單殘留幽靈帳本
    setLedgers(prev => prev.filter(l => l.id !== currentLedger.id));

    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.HAS_JOINED), 'false');
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.LEDGER));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.USER_ROLE));
    await AsyncStorage.removeItem(scopedKey(STORAGE_KEYS.INVITE_CODE));
    setUserRole('member');
    setIsAdminMode(false);
    unclaimedAlertedLedgerIdRef.current = null;
    setHasJoinedLedger(false);
  };

  // 依帳本 ID 直接在使用者已加入的帳本間無縫切換
  const switchLedgerById = async (targetLedgerId: string) => {
    try {
      // 離開當前帳本前先更新其最後造訪時間，避免停留期間已看過的新記帳在切走後又誤亮紅點
      if (currentLedger?.id && currentLedger.id !== targetLedgerId) {
        const latestCurCreatedAt = getLatestCreatedAtForLedger(transactionsRef.current || [], currentLedger.id);
        await touchLedgerLastVisited(
          currentLedger.id,
          latestCurCreatedAt ? [latestCurCreatedAt] : undefined
        );
      }
      setIsAdminMode(false);
      setRecurringRules(prev => prev.filter(r => r.ledger_id === targetLedgerId));
      setPaymentAccounts(prev => prev.filter(a => a.ledger_id === targetLedgerId));
      const { data: { session } } = await supabase.auth.getSession();
      const authUserId = session?.user?.id || (isDemoLedgerId(targetLedgerId) ? SWEETHOME_MEMBERS[0].id : undefined);
      if (!authUserId) return;

      // 優先從現有 ledgers 狀態中尋找目標帳本
      let targetLedger =
        targetLedgerId === SWEETHOME_LEDGER_ID
          ? SWEETHOME_LEDGER
          : ledgers.find(l => l.id === targetLedgerId);
      let targetRole = targetLedger?.userRole || 'member';

      if (!targetLedger && isConfigured && !isDemoLedgerId(targetLedgerId)) {
        const { data: lData } = await supabase
          .from('ledgers')
          .select('*')
          .eq('id', targetLedgerId)
          .maybeSingle();
        if (lData) {
          targetLedger = lData as unknown as Ledger;
        }
      }

      if (targetLedger) {
        const isCreator = targetLedger.created_by === authUserId || targetLedgerId === SWEETHOME_LEDGER_ID;
        if (isCreator) {
          targetRole = 'owner';
        } else if (isConfigured && !isDemoLedgerId(targetLedgerId)) {
          const { data: memberRow } = await supabase
            .from('ledger_members')
            .select('role')
            .eq('ledger_id', targetLedgerId)
            .eq('user_id', authUserId)
            .maybeSingle();
          if (memberRow?.role) targetRole = memberRow.role as any;
        }

        const validRole: 'owner' | 'admin' | 'member' =
          (targetRole === 'owner' || targetRole === 'admin') ? targetRole : 'member';
        setUserRole(validRole);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.USER_ROLE), validRole);
        await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGER), JSON.stringify(targetLedger));

        // 關鍵防閃爍機制：切換前立即預載目標帳本之專屬使用者身分與成員快取
        // 確保 currentLedger 與 currentUser 同步切換，絕不殘留上一本帳本之稱謂 (避免「倉鼠」短暫閃爍為「智爸」)
        let targetUser: Profile | null = null;
        try {
          const savedUserStr = await AsyncStorage.getItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedgerId}`);
          if (savedUserStr) {
            targetUser = JSON.parse(savedUserStr);
          }
        } catch {}

        if (targetUser && targetUser.display_name) {
          setCurrentUser(targetUser);
        } else if (targetLedgerId === SWEETHOME_LEDGER_ID) {
          setCurrentUser(SWEETHOME_MEMBERS[0]);
        } else if (targetLedger?.userDisplayName) {
          setCurrentUser(prev => ({
            ...prev,
            display_name: targetLedger!.userDisplayName!,
            avatar_url: targetLedger!.userAvatar || prev.avatar_url,
            role: validRole,
          }));
        }

        try {
          const savedMembersStr = await AsyncStorage.getItem(`${STORAGE_KEYS.MEMBERS}_${targetLedgerId}`);
          if (savedMembersStr) {
            const parsedMems = JSON.parse(savedMembersStr);
            if (Array.isArray(parsedMems) && parsedMems.length > 0) {
              if (isDemoLedgerId(targetLedgerId)) {
                const sanitizedDemoMembers = sanitizeSweethomeMembers(parsedMems);
                setMembers(sanitizedDemoMembers);
                if (
                  parsedMems.length !== SWEETHOME_MEMBERS.length ||
                  parsedMems.some((m: any) => !m || !SWEETHOME_MEMBERS.some(sm => sm.id === m.id))
                ) {
                  AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${targetLedgerId}`, JSON.stringify(sanitizedDemoMembers)).catch(() => {});
                  AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(sanitizedDemoMembers)).catch(() => {});
                }
              } else {
                setMembers(parsedMems);
              }
            }
          } else if (isDemoLedgerId(targetLedgerId)) {
            setMembers(SWEETHOME_MEMBERS);
          }
        } catch {}

        try {
          const savedAccountsStr = await AsyncStorage.getItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${targetLedgerId}`);
          if (savedAccountsStr) {
            const parsedAccs = JSON.parse(savedAccountsStr);
            const matchingAccs = Array.isArray(parsedAccs) ? parsedAccs.filter(a => a && a.ledger_id === targetLedgerId) : [];
            if (matchingAccs.length > 0) {
              setPaymentAccounts(matchingAccs);
            } else if (targetLedgerId === SWEETHOME_LEDGER_ID) {
              setPaymentAccounts(SWEETHOME_ACCOUNTS);
            } else {
              setPaymentAccounts([]);
            }
          } else if (targetLedgerId === SWEETHOME_LEDGER_ID) {
            setPaymentAccounts(SWEETHOME_ACCOUNTS);
          } else {
            setPaymentAccounts([]);
          }
        } catch {}

        await loadLedgerData(targetLedger, authUserId);
        processOfflineQueueRef.current().catch(() => {});
      }
    } catch (e) {
      console.warn('切換帳本失敗:', e);
    }
  };

  // 退出指定帳本（從雲端 ledger_members 徹底刪除關係）
  const leaveLedgerById = async (targetLedgerId: string) => {
    try {
      let authUserId: string | undefined;
      if (isConfigured && !isDemoLedgerId(targetLedgerId)) {
        const { data: { session } } = await supabase.auth.getSession();
        authUserId = session?.user?.id;
        const userIdsToRemove = Array.from(new Set([authUserId, currentUser?.id].filter(Boolean) as string[]));
        const targetLedgerMeta =
          ledgers.find(l => l.id === targetLedgerId) ||
          (currentLedger.id === targetLedgerId ? currentLedger : undefined);
        const leaveGuard = shouldPreserveCloudMembershipOnLeave({
          ledgerCreatedBy: targetLedgerMeta?.created_by,
          userIdsToRemove,
          members: targetLedgerId === currentLedger.id ? members : [],
        });
        if (!leaveGuard.preserveCloudMembership && userIdsToRemove.length > 0) {
          await supabase
            .from('ledger_members')
            .delete()
            .eq('ledger_id', targetLedgerId)
            .in('user_id', userIdsToRemove);
        }

        const devId = await getDeviceId();
        await supabase
          .from('member_devices')
          .delete()
          .eq('ledger_id', targetLedgerId)
          .eq('device_id', devId);
      }

      await AsyncStorage.removeItem(`${STORAGE_KEYS.CURRENT_USER}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBERS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.TRANSACTIONS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.PAYMENT_METHODS}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.RECURRING_RULES}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.MEMBER_DEVICES}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.BUDGET}_${targetLedgerId}`);
      await AsyncStorage.removeItem(`${STORAGE_KEYS.LAST_VISITED_PREFIX}${targetLedgerId}`);
      inMemoryLedgerTxCacheRef.current.delete(targetLedgerId);
      setUnreadLedgerMap(prev => {
        if (!prev[targetLedgerId]) return prev;
        const next = { ...prev };
        delete next[targetLedgerId];
        return next;
      });

      const remainingLedgers = ledgers.filter(l => l.id !== targetLedgerId);
      setLedgers(remainingLedgers);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.LEDGERS), JSON.stringify(remainingLedgers));

      // 若退出的是目前正在使用的帳本，自動切換至其他已加入帳本或返回首頁
      if (currentLedger.id === targetLedgerId) {
        if (remainingLedgers.length > 0 && authUserId) {
          const nextLedger = remainingLedgers[0];
          await switchLedgerById(nextLedger.id);
        } else {
          await leaveCurrentLedger();
        }
      }
    } catch (err) {
      console.warn('退出特定帳本失敗:', err);
    }
  };

  // 更新交易並保存至本地快取
  const saveTransactionsToStorage = async (newTx: Transaction[]) => {
    setTransactions(newTx);
    if (currentLedger?.id) {
      inMemoryLedgerTxCacheRef.current.set(currentLedger.id, newTx);
      await persistTransactionsCache(newTx, currentLedger.id);
    }
  };


  saveTransactionsToStorageRef.current = saveTransactionsToStorage;
  initLedgerRef.current = initLedger;
  refreshLedgerRef.current = refreshLedger;
  processOfflineQueueRef.current = processOfflineQueue;
  triggerLiveToastRef.current = triggerLiveToast;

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

  // 永久記住特定兩筆交易「不是同一筆」：
  // 具編輯權限時優先透過發票隱藏標籤靜默同步至雲端（全家裝置即時互通）；否則寫入本機暫存
  const dismissDuplicatePair = React.useCallback((txIdA: string, txIdB: string) => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId || !txIdA || !txIdB) return;

    const pool = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const txA = pool.find((t) => t.id === txIdA);
    const txB = pool.find((t) => t.id === txIdB);
    const invoiceTx = txA?.invoice_number ? txA : (txB?.invoice_number ? txB : undefined);
    const partnerTx = invoiceTx ? (invoiceTx.id === txA?.id ? txB : txA) : undefined;
    const inAdmin = Boolean(effectiveIsAdminMode || effectiveIsOwner);
    const ledgerReadOnly = Boolean(currentLedger?.is_read_only);

    if (
      !ledgerReadOnly &&
      invoiceTx &&
      partnerTx &&
      canModifyTransactionInCurrentMode(
        invoiceTx,
        effectiveCurrentUser,
        inAdmin,
        getMemberById(invoiceTx.paid_by)
      )
    ) {
      const existingIds =
        invoiceTx.invoice_dismissed_dup_ids ||
        decodeInvoiceTag(invoiceTx.note)?.dismissedDupIds ||
        [];
      if (!existingIds.includes(partnerTx.id)) {
        const nextIds = [...existingIds, partnerTx.id].slice(-20);
        updateTransaction(invoiceTx.id, {
          invoice_dismissed_dup_ids: nextIds,
          silentSync: true,
        }).catch(() => {});
      }
      return;
    }

    const key = buildDuplicatePairKey(txIdA, txIdB);
    setLocalDismissedDuplicatePairs((prev) => {
      if (prev.includes(key)) return prev;
      const next = [...prev, key].slice(-300);
      AsyncStorage.setItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, [currentLedger?.id, currentLedger?.is_read_only, transactions, effectiveIsAdminMode, effectiveIsOwner, effectiveCurrentUser, getMemberById]);

  // 還原單筆已略過之疑似重複配對（同時清理本機與雲端發票隱藏標籤）
  const restoreDismissedDuplicatePair = React.useCallback((pairKey: string) => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId || !pairKey) return;

    setLocalDismissedDuplicatePairs((prev) => {
      if (!prev.includes(pairKey)) return prev;
      const next = prev.filter((k) => k !== pairKey);
      AsyncStorage.setItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`, JSON.stringify(next)).catch(() => {});
      return next;
    });

    const parts = pairKey.split('|');
    if (parts.length !== 2 || currentLedger?.is_read_only) return;
    const [id1, id2] = parts;
    const pool = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const tx1 = pool.find((t) => t.id === id1);
    const tx2 = pool.find((t) => t.id === id2);
    const inAdmin = Boolean(effectiveIsAdminMode || effectiveIsOwner);

    for (const [candidate, otherId] of [[tx1, id2], [tx2, id1]] as const) {
      if (!candidate || !candidate.invoice_number) continue;
      const existingIds =
        candidate.invoice_dismissed_dup_ids ||
        decodeInvoiceTag(candidate.note)?.dismissedDupIds ||
        [];
      if (!existingIds.includes(otherId)) continue;
      if (
        !canModifyTransactionInCurrentMode(
          candidate,
          effectiveCurrentUser,
          inAdmin,
          getMemberById(candidate.paid_by)
        )
      ) {
        continue;
      }
      const nextIds = existingIds.filter((id) => id !== otherId);
      updateTransaction(candidate.id, {
        invoice_dismissed_dup_ids: nextIds,
        silentSync: true,
      }).catch(() => {});
    }
  }, [currentLedger?.id, currentLedger?.is_read_only, transactions, effectiveIsAdminMode, effectiveIsOwner, effectiveCurrentUser, getMemberById]);

  // 一次還原當前帳本全部已略過之疑似重複配對（清空本機與可編輯之雲端發票標籤）
  const restoreAllDismissedDuplicatePairs = React.useCallback(() => {
    const ledgerId = currentLedger?.id;
    if (!ledgerId) return;
    setLocalDismissedDuplicatePairs([]);
    AsyncStorage.removeItem(`${STORAGE_KEYS.DISMISSED_DUPLICATE_PAIRS}_${ledgerId}`).catch(() => {});

    if (currentLedger?.is_read_only) return;
    const pool = transactionsRef.current && transactionsRef.current.length > 0 ? transactionsRef.current : transactions;
    const inAdmin = Boolean(effectiveIsAdminMode || effectiveIsOwner);

    for (const tx of pool) {
      if (!tx || !tx.invoice_number) continue;
      const existingIds =
        tx.invoice_dismissed_dup_ids ||
        decodeInvoiceTag(tx.note)?.dismissedDupIds ||
        [];
      if (existingIds.length === 0) continue;
      if (
        !canModifyTransactionInCurrentMode(
          tx,
          effectiveCurrentUser,
          inAdmin,
          getMemberById(tx.paid_by)
        )
      ) {
        continue;
      }
      updateTransaction(tx.id, {
        invoice_dismissed_dup_ids: [],
        silentSync: true,
      }).catch(() => {});
    }
  }, [currentLedger?.id, currentLedger?.is_read_only, transactions, effectiveIsAdminMode, effectiveIsOwner, effectiveCurrentUser, getMemberById]);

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

  // 匯出為 CSV 格式 (自帶 UTF-8 BOM，防止 Windows Excel 雙擊開啟出現繁體中文亂碼)

  addTransactionRef.current = addTransaction;

  const settlementInfo = React.useMemo(() => {
    let totalExpense = 0;
    let totalIncome = 0;
    const paidByMembers: Record<string, number> = {};

    members.forEach(m => {
      paidByMembers[m.id] = 0;
    });

    transactions.forEach(t => {
      if (t.type === 'expense') {
        totalExpense += Number(t.amount);
        const canonical = getMemberById(t.paid_by);
        const targetId = canonical ? canonical.id : t.paid_by;
        if (paidByMembers[targetId] !== undefined) {
          paidByMembers[targetId] += Number(t.amount);
        } else {
          paidByMembers[targetId] = Number(t.amount);
        }
      } else if (t.type === 'income') {
        totalIncome += Number(t.amount);
      } else if (t.type === 'transfer') {
        const fee = getTransferFeeAmount(t);
        if (fee > 0) {
          totalExpense += fee;
          const canonical = getMemberById(t.paid_by);
          const targetId = canonical ? canonical.id : t.paid_by;
          if (paidByMembers[targetId] !== undefined) {
            paidByMembers[targetId] += fee;
          } else {
            paidByMembers[targetId] = fee;
          }
        }
      }
    });

    return {
      totalExpense,
      totalIncome,
      netBalance: totalIncome - totalExpense,
      paidByMembers,
    };
  }, [transactions, members, getMemberById]);

  // 新增家庭成員 (僅在管理員模式下可操作)
  const addMember = async (name: string, avatar: string = '😊') => {
    if (!effectiveIsOwner) {
      safeAlert('權限不足', '只有在管理員模式下才能新增家庭成員');
      return;
    }

    let newMemberId = generateUUID();
    let newMember: Profile = {
      id: newMemberId,
      display_name: name,
      avatar_url: avatar,
    };

    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      const cloudRes = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('add_family_member', {
            target_ledger_id: currentLedger.id,
            member_name: name,
            member_avatar: avatar,
          }),
        runFallback: async () => {
          const { error: profErr } = await supabase.from('profiles').upsert(newMember);
          if (profErr) return { ok: false, error: profErr.message };
          const { error: memErr } = await supabase.from('ledger_members').insert({
            ledger_id: currentLedger.id,
            user_id: newMember.id,
            role: 'member',
            custom_name: name,
            custom_avatar: avatar,
          });
          if (memErr) return { ok: false, error: memErr.message };
          return { ok: true, data: { member: newMember } };
        },
        defaultErrorMessage: '雲端新增成員失敗，請稍後再試',
      });

      if (!cloudRes.ok) {
        safeAlert('新增成員失敗', cloudRes.message || '雲端新增成員失敗');
        return;
      }

      if (cloudRes.data?.member) {
        newMember = {
          id: cloudRes.data.member.id,
          display_name: cloudRes.data.member.display_name,
          avatar_url: cloudRes.data.member.avatar_url,
          custom_name: cloudRes.data.member.display_name,
          custom_avatar: cloudRes.data.member.avatar_url,
        };
      }
    }

    const updated = [...members.filter(m => m.id !== newMember.id), newMember];
    setMembers(updated);
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updated));
    }
  };

  // 編輯成員資料 (名稱與頭像)
  const updateMember = async (id: string, name: string, avatar: string): Promise<boolean> => {
    const cleanName = name.trim();
    if (!cleanName) return false;

    const oldMember = members.find(m => m.id === id);
    const oldName = oldMember?.display_name;

    // 只有本機上的成員才允許編輯稱謂，其他非本機成員不允許，但以管理員身分登入的成員例外
    const isCurrent = currentUser.id === id || (!!oldName && !!currentUser.display_name && currentUser.display_name === oldName);
    if (!isCurrent && !isOwner) {
      safeAlert('提示', '只有本機成員或帳本管理員可以修改此成員稱謂');
      return false;
    }

    // Google 電子鎖保護：若成員已鎖定且非本人修改，全面阻斷竄改
    if (oldMember?.is_locked && !isCurrent) {
      safeAlert('身分受保護', `「${oldName}」已受 Google 帳號電子鎖保護（${oldMember.auth_email || '已加密保護'}），無法由其他裝置直接修改其稱謂。`);
      return false;
    }

    // 1. 本地更新
    const updated = members.map(m => (m.id === id ? { ...m, display_name: cleanName, avatar_url: avatar, custom_name: cleanName, custom_avatar: avatar } : m));
    setMembers(updated);

    // 若修改的是目前使用中的成員身分，同步更新 currentUser
    if (currentUser.id === id || (oldName && currentUser.display_name === oldName)) {
      const updatedMe: Profile = {
        ...currentUser,
        display_name: cleanName,
        avatar_url: avatar,
        custom_name: cleanName,
        custom_avatar: avatar,
      };
      setCurrentUser(updatedMe);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(updatedMe));
      if (currentLedger?.id) {
        await AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`, JSON.stringify(updatedMe));
      }
    }

    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
    await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updated));

    // 2. 雲端同步更新 (優先更新此帳本專屬的 custom_name，避免污染其他帳本稱謂)
    if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
      try {
        const { error: lmErr } = await supabase
          .from('ledger_members')
          .update({ custom_name: cleanName, custom_avatar: avatar })
          .eq('ledger_id', currentLedger.id)
          .eq('user_id', id);

        if (lmErr && lmErr.message?.includes('custom_name')) {
          await supabase
            .from('profiles')
            .update({ display_name: cleanName, avatar_url: avatar, updated_at: new Date().toISOString() })
            .eq('id', id);
        }
      } catch (err) {
        console.warn('雲端更新成員資料失敗:', err);
      }
    }

    return true;
  };

  // 刪除家庭成員 (僅在管理員模式下可操作，支援一鍵移轉帳目)
  const deleteMember = async (id: string, transferToId?: string): Promise<boolean> => {
    if (members.length <= 1) {
      safeAlert('無法刪除', '家庭至少需保留一位成員');
      return false;
    }

    if (!effectiveIsOwner) {
      safeAlert('權限不足', '只有在管理員模式下才能移除家庭成員');
      return false;
    }

    const targetMember = members.find(m => m.id === id);
    const isDeletingSelf = currentUser.id === id || (targetMember && currentUser.display_name === targetMember.display_name);
    if (isDeletingSelf) {
      safeAlert('無法刪除', '無法移除自己正在使用的身分，若要離開此帳本請使用「退出帳本」功能');
      return false;
    }

    // 管理員可自本公帳名冊中移除成員關係 (僅解除此帳本之 ledger_members 關聯，絕不抹除其全域 Profile 或 Google 帳號)

    // 檢查是否有「該成員實際付款」且金額大於 0 的紀錄
    const paidTxs = transactions.filter(t => t.paid_by === id);
    const paidTotal = paidTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    if (paidTotal > 0 && !transferToId) {
      safeAlert('無法刪除成員', `該成員尚有 ${paidTxs.length} 筆付款紀錄（合計 NT$ ${paidTotal.toLocaleString()}）。為確保帳目歷史準確，無法直接刪除。若要清理，請先將這些紀錄的付款人變更為其他成員。`);
      return false;
    }

    const finalTransferToId = transferToId || currentUser.id;

    // 先執行雲端移除（確認成功才更新本機狀態與快取，避免業務拒絕或斷網失敗時本機資料提前受損）
    if (isConfigured && currentLedger?.id && !isDemoLedgerId(currentLedger.id)) {
      const ledgerId = currentLedger.id;
      const cloudRes = await executeCloudRemoveMember({
        callRpc: async () =>
          supabase.rpc('secure_remove_member', {
            p_ledger_id: ledgerId,
            p_user_id: id,
            p_transfer_to_id: finalTransferToId,
            p_operator_id: currentUser?.id,
            p_admin_pin: undefined,
          }),
        runFallback: async () => {
          try {
            const { error: txCreatorErr } = await supabase
              .from('transactions')
              .update({ creator_id: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('creator_id', id);
            if (txCreatorErr) return { ok: false, error: txCreatorErr.message };

            const { error: txPaidByErr } = await supabase
              .from('transactions')
              .update({ paid_by: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('paid_by', id);
            if (txPaidByErr) return { ok: false, error: txPaidByErr.message };

            const { error: accountErr } = await supabase
              .from('payment_accounts')
              .update({ user_id: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('user_id', id);
            if (accountErr) return { ok: false, error: accountErr.message };

            const { error: recurringErr } = await supabase
              .from('recurring_rules')
              .update({ paid_by: finalTransferToId })
              .eq('ledger_id', ledgerId)
              .eq('paid_by', id);
            if (recurringErr) return { ok: false, error: recurringErr.message };

            const { error: memberErr } = await supabase
              .from('ledger_members')
              .delete()
              .eq('ledger_id', ledgerId)
              .eq('user_id', id);
            if (memberErr) return { ok: false, error: memberErr.message };

            const { error: deviceErr } = await supabase
              .from('member_devices')
              .delete()
              .eq('ledger_id', ledgerId)
              .eq('member_id', id);
            if (deviceErr) {
              console.warn('雲端清理成員裝置失敗:', deviceErr);
            }

            return { ok: true };
          } catch (err: any) {
            return { ok: false, error: err?.message || '雲端移除成員失敗，請稍後再試' };
          }
        },
      });

      if (!cloudRes.ok) {
        safeAlert('無法刪除成員', cloudRes.message || '雲端移除成員失敗，請稍後再試');
        return false;
      }
    }

    // 雲端確認成功（或離線／示範帳本）後，同步更新本機交易、卡片帳戶、週期帳單與成員名冊
    const cleanTxs = transactions.map(t => {
      let updated = { ...t };
      if (t.creator_id === id) updated.creator_id = finalTransferToId;
      if (t.paid_by === id) updated.paid_by = finalTransferToId;
      return updated;
    });
    setTransactions(cleanTxs);
    await saveTransactionsToStorage(cleanTxs);

    const cleanAccounts = (paymentAccounts || []).map(a =>
      a.ledger_id === currentLedger?.id && a.user_id === id
        ? { ...a, user_id: finalTransferToId }
        : a
    );
    setPaymentAccounts(cleanAccounts);
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.PAYMENT_ACCOUNTS), JSON.stringify(cleanAccounts));
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.PAYMENT_ACCOUNTS}_${currentLedger.id}`, JSON.stringify(cleanAccounts));
    }

    const cleanRules = (recurringRules || []).map(r =>
      r.ledger_id === currentLedger?.id && r.paid_by === id
        ? { ...r, paid_by: finalTransferToId }
        : r
    );
    setRecurringRules(cleanRules);
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.RECURRING_RULES}_${currentLedger.id}`, JSON.stringify(cleanRules));
    }

    const updated = members.filter(m => m.id !== id);
    setMembers(updated);
    if (currentUser.id === id) {
      setCurrentUser(updated[0]);
    }
    await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.MEMBERS), JSON.stringify(updated));
    if (currentLedger?.id) {
      await AsyncStorage.setItem(`${STORAGE_KEYS.MEMBERS}_${currentLedger.id}`, JSON.stringify(updated));
    }

    return true;
  };

  // 新增記帳分類 (僅管理員權限呼叫)
  const addCategory = async (data: {
    name: string;
    icon: string;
    color: string;
    type: CategoryType;
  }): Promise<boolean> => {
    try {
      const trimmedName = data.name.trim();
      if (!trimmedName) return false;

      const targetKey = normalizeCategoryKey(data.type, trimmedName);
      if (categories.some(c => normalizeCategoryKey(c.type, c.name) === targetKey)) {
        return false;
      }

      const newCatId = generateUUID();
      const newCat: Category = {
        id: newCatId,
        ledger_id: currentLedger.id,
        name: trimmedName,
        icon: data.icon.trim() || '📝',
        color: data.color || '#4F46E5',
        type: data.type,
        sort_order: categories.length + 1,
      };

      const prevCategories = categories;
      const updated = applyCategoriesList([...categories, newCat], currentLedger.id);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(updated));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(updated));

      if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
        const catPayload = {
          id: newCat.id,
          ledger_id: currentLedger.id,
          name: newCat.name,
          icon: newCat.icon,
          color: newCat.color,
          type: newCat.type,
          sort_order: newCat.sort_order,
        };
        const cloudRes = await executeCloudWrite({
          callRpc: () => supabase.rpc('secure_add_category', { p_category: catPayload }),
          runFallback: async () => {
            const { error } = await supabase.from('categories').insert(catPayload);
            if (error) return { ok: false, error: error.message };
            return { ok: true };
          },
          defaultErrorMessage: '雲端新增分類失敗',
        });
        if (!cloudRes.ok) {
          console.warn('雲端新增分類失敗:', cloudRes.message);
          applyCategoriesList(prevCategories, currentLedger.id);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(prevCategories));
          await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(prevCategories));
          return false;
        }
      }
      return true;
    } catch (err) {
      console.error('新增分類發生異常:', err);
      return false;
    }
  };

  // 修改編輯記帳分類 (僅管理員權限呼叫)
  const updateCategory = async (
    id: string,
    data: {
      name?: string;
      icon?: string;
      color?: string;
      type?: CategoryType;
    }
  ): Promise<boolean> => {
    try {
      const prevCategories = categories;
      const prevTransactions = transactions;
      const updated = categories.map((c) =>
        c.id === id
          ? {
              ...c,
              ...data,
              name: data.name !== undefined ? data.name.trim() : c.name,
              icon: data.icon !== undefined ? data.icon.trim() : c.icon,
            }
          : c
      );
      setCategories(updated);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(updated));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(updated));

      // 同步更新當前交易中的 category 引用
      const targetCat = updated.find((c) => c.id === id);
      if (targetCat) {
        setTransactions((prev) =>
          prev.map((t) => (t.category_id === id ? { ...t, category: targetCat } : t))
        );
      }

      if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
        const updatePayload: any = {};
        if (data.name !== undefined) updatePayload.name = data.name.trim();
        if (data.icon !== undefined) updatePayload.icon = data.icon.trim();
        if (data.color !== undefined) updatePayload.color = data.color;
        if (data.type !== undefined) updatePayload.type = data.type;

        const cloudRes = await executeCloudWrite({
          callRpc: () =>
            supabase.rpc('secure_update_category', {
              p_cat_id: id,
              p_payload: updatePayload,
            }),
          runFallback: async () => {
            const { data: updRows, error } = await supabase
              .from('categories')
              .update(updatePayload)
              .eq('id', id)
              .select('id');
            if (error) return { ok: false, error: error.message };
            if (!updRows || updRows.length === 0) return { ok: false, error: '找不到可更新的分類' };
            return { ok: true };
          },
          defaultErrorMessage: '雲端更新分類失敗',
        });
        if (!cloudRes.ok) {
          console.warn('雲端更新分類失敗:', cloudRes.message);
          setCategories(prevCategories);
          setTransactions(prevTransactions);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(prevCategories));
          await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(prevCategories));
          return false;
        }
      }
      return true;
    } catch (err) {
      console.error('更新分類發生異常:', err);
      return false;
    }
  };

  // 刪除記帳分類 (僅管理員權限呼叫)
  const deleteCategory = async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const prevCategories = categories;
      const prevTransactions = transactions;
      const updated = categories.filter((c) => c.id !== id);
      setCategories(updated);
      await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(updated));
      await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(updated));

      // 更新現有交易中指向此分類的項目為 fallback 分類
      setTransactions((prev) =>
        prev.map((t) =>
          t.category_id === id
            ? {
                ...t,
                category: {
                  id,
                  name: '其他',
                  icon: '📝',
                  color: '#6B7280',
                  type: t.type === 'income' ? 'income' : 'expense',
                  sort_order: 99,
                },
              }
            : t
        )
      );

      if (isConfigured && !isDemoLedgerId(currentLedger.id)) {
        const cloudRes = await executeCloudWrite({
          callRpc: () => supabase.rpc('secure_delete_category', { p_cat_id: id }),
          runFallback: async () => {
            const { data: delRows, error } = await supabase
              .from('categories')
              .delete()
              .eq('id', id)
              .select('id');
            if (error) return { ok: false, error: error.message };
            if (!delRows || delRows.length === 0) return { ok: false, error: '找不到可刪除的分類' };
            return { ok: true };
          },
          defaultErrorMessage: '刪除分類失敗',
        });
        if (!cloudRes.ok) {
          const errMsg = cloudRes.message || '刪除分類失敗';
          console.warn('雲端刪除分類失敗:', errMsg);
          setCategories(prevCategories);
          setTransactions(prevTransactions);
          await AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CATEGORIES), JSON.stringify(prevCategories));
          await AsyncStorage.setItem(`${STORAGE_KEYS.CATEGORIES}_${currentLedger.id}`, JSON.stringify(prevCategories));
          return { success: false, error: errMsg };
        }
      }
      return { success: true };
    } catch (err: any) {
      console.error('刪除分類發生異常:', err);
      return { success: false, error: err.message || '刪除分類失敗' };
    }
  };

  // 關鍵防線：確保支付卡片與帳戶嚴格隔離於當前帳本 (杜絕切換或建立新帳本時跨帳本卡片殘留)
  const scopedPaymentAccounts = useMemo(() => {
    if (!currentLedger?.id) return [];
    return (paymentAccounts || []).filter(a => a.ledger_id === currentLedger.id);
  }, [paymentAccounts, currentLedger?.id]);

  // 方式 1：切換雲端後端後，待新後端帳本與交易/卡片資料載入就緒，自動依新帳本重排本機推播提醒
  useEffect(() => {
    if (!pendingBackendRescheduleRef.current || Platform.OS === 'web') return;
    if (!isLocalHydrated || !hasJoinedLedger || !currentLedger?.id || isDemoLedgerId(currentLedger.id)) {
      return;
    }

    if (notificationRescheduleTimerRef.current) {
      clearTimeout(notificationRescheduleTimerRef.current);
    }

    const syncedAtSchedule = isCloudSynced;
    notificationRescheduleTimerRef.current = setTimeout(() => {
      notificationRescheduleTimerRef.current = null;
      Promise.all([
        scheduleBillingReminderNotifications(
          scopedPaymentAccounts,
          transactions,
          currentUser?.id,
          getMemberById,
        ).catch(() => {}),
        scheduleMemoReminderNotifications(transactions, members, currentUser?.id).catch(() => {}),
        scheduleTimetableReminderNotifications(timetables, members, currentUser).catch(() => {}),
      ]).finally(() => {
        if (syncedAtSchedule || !isSupabaseConfigured()) {
          pendingBackendRescheduleRef.current = false;
        }
      });
    }, 800);

    return () => {
      if (notificationRescheduleTimerRef.current) {
        clearTimeout(notificationRescheduleTimerRef.current);
        notificationRescheduleTimerRef.current = null;
      }
    };
  }, [
    activeEndpoint.url,
    currentLedger?.id,
    hasJoinedLedger,
    isLocalHydrated,
    isCloudSynced,
    scopedPaymentAccounts,
    transactions,
    timetables,
    members,
    currentUser,
    getMemberById,
  ]);

  const normalizedCurrentLedger = React.useMemo(() => {
    const cleanName = normalizeDemoLedgerName(currentLedger.id, currentLedger.name);
    return cleanName === currentLedger.name ? currentLedger : { ...currentLedger, name: cleanName };
  }, [currentLedger]);

  const normalizedLedgers = React.useMemo(() => {
    let changed = false;
    const mapped = ledgers.map((l) => {
      const cleanName = normalizeDemoLedgerName(l.id, l.name);
      if (cleanName === l.name) return l;
      changed = true;
      return { ...l, name: cleanName };
    });
    return changed ? mapped : ledgers;
  }, [ledgers]);

  // 一鍵切換本機成員身分（包含管理員 PIN 碼權限防護）
  return (
    <LedgerContext.Provider
      value={{
        currentLedger: normalizedCurrentLedger,
        ledgers: normalizedLedgers,
        members,
        categories,
        transactions,
        currentUser: effectiveCurrentUser,
        setCurrentUser: (u: Profile) => {
          setCurrentUser(u);
          AsyncStorage.setItem(scopedKey(STORAGE_KEYS.CURRENT_USER), JSON.stringify(u));
          if (currentLedger?.id) {
            AsyncStorage.setItem(`${STORAGE_KEYS.CURRENT_USER}_${currentLedger.id}`, JSON.stringify(u));
          }
          // 同步為該身分登記本裝置
          registerDevice(u.id, currentLedger?.id).catch(() => {});
        },
        addTransaction,
        updateTransaction,
        claimInvoicePrize,
        toggleMemoSettled,
        mergeLegacyRecurringMemos,
        deleteTransaction,
        fetchDeletedTransactions,
        restoreDeletedTransaction,
        purgeDeletedSnapshot,
        transferAllowance,
        recentMerchants,
        recordMerchant,
        taxIdMerchantMap,
        recordTaxIdMerchant,
        recentMemoTags,
        dismissedMemoTags,
        dismissedRelayPromptIds,
        dismissRelayPrompt,
        dismissedDuplicatePairs,
        dismissDuplicatePair,
        restoreDismissedDuplicatePair,
        restoreAllDismissedDuplicatePairs,
        recordMemoTag,
        removeRecentMemoTag,
        toggleMemoChecklistItem,
        exportToCSV,
        exportToJSON,
        refreshBackupSnapshots,
        restoreFromJSON,
        lastBackupAt,
        autoBackupEnabled,
        autoBackupInterval,
        recordBackupComplete,
        updateAutoBackupConfig,
        liveToast,
        dismissLiveToast,
        triggerLiveToast,
        addMember,
        updateMember,
        deleteMember,
        isDeviceBound,
        bindDeviceToMember,
        unbindDevice,
        switchCurrentUser,
        isCloudSynced,
        historySyncProgress,
        settlementInfo,
        hasJoinedLedger,
        isOwner: effectiveIsOwner,
        previewMember,
        isPreviewMode,
        startMemberPreview,
        exitMemberPreview,
        realCurrentUser: currentUser,
        realIsOwner: effectiveRealIsOwner,
        realUserRole: effectiveUserRole,
        isAdminMode: effectiveIsAdminMode,
        setIsAdminMode,
        verifyAdminPin,
    enableAdminMode,
        enableAdminModeWithBiometrics,
        disableAdminMode,
        requireAdminAuth,
        isAdminUnlocked: effectiveIsAdminMode,
        setIsAdminUnlocked: setIsAdminMode,
        unlockAdmin: enableAdminMode,
        lockAdmin: disableAdminMode,
        inviteCode: currentLedger.id === SWEETHOME_LEDGER_ID ? SWEETHOME_INVITE_CODE : inviteCode,
        inviteMeta: currentLedger.id === SWEETHOME_LEDGER_ID
          ? { expiresAt: null, maxUses: null, usedCount: 0 }
          : inviteMeta,
        pinStatus,
        refreshPinStatus,
        updateAdminPin,
        isReadOnly: Boolean(currentLedger.is_read_only),
        toggleLedgerReadOnly,
        allowNewMembers: currentLedger.allow_new_members !== false,
        updateAllowNewMembers,
        createLedger,
        updateLedgerName,
        joinLedgerByCode,
        previewInvite,
        regenerateInviteCode,
        updateInviteCode,
        getInviteLink,
        pendingInviteCode,
        confirmPendingInvite,
        cancelPendingInvite,
        leaveCurrentLedger,
        switchLedgerById,
        leaveLedgerById,
        unreadLedgerMap,
        hasOtherUnread,
        checkUnreadLedgers,
        updateMemberRole,
        claimAdminRoleWithPin,
        getMemberById,
        memberAliasMap,
        getCategoryById,
        addCategory,
        updateCategory,
        deleteCategory,
        refreshLedger,
        paymentAccounts: scopedPaymentAccounts,
        addPaymentAccount,
        updatePaymentAccount,
        syncPaymentAccountsBillingDates,
        deletePaymentAccount,
        restoreDefaultAccounts,
        paymentMethods,
        addPaymentMethod,
        updatePaymentMethod,
        deletePaymentMethod,
        togglePaymentMethodEnabled,
        reorderPaymentMethods,
        restoreDefaultPaymentMethods,
        getPaymentMethodById,
        recurringRules,
        addRecurringRule,
        updateRecurringRule,
        deleteRecurringRule,
        recordRecurringBill,
        skipRecurringBill,
        restoreDefaultRecurringRules,
        topUpAccountBalance,
        adjustAccountBalance,
        toggleReconcileTransaction,
        getAccountById,
        memberDevices,
        currentDeviceId,
        fetchMemberDevices,
        registerDevice,
        removeDevice,
        linkGoogleAccount,
        unlinkGoogleAccount,
        claimGoogleIdentity,
        resetLocalCacheAndResync,
        isCurrentUserLocked,
        signInWithGoogle,
        signOutGoogle,
        isGoogleAuthenticated,
        googleUserEmail,
        currentBudget,
        isBudgetWidgetVisibleOnDevice,
        setBudgetWidgetVisibleOnDevice,
        updateBudget,
        getBudgetProgress,
        getMoMComparison,
        getSixMonthTrend,
        executeTransfer,
        getNetWorthSummary,
        offlineQueue,
        pendingOfflineCount,
        totalPendingOfflineCount,
        offlineCountByLedgerMap,
        isProcessingQueue,
        processOfflineQueue,
        refreshLedgerList,
        isDemoLedger,
        isLocalHydrated,
        resetDemoLedger,
        activeEndpoint,
        isCustomBackend,
        switchCloudBackend,
        timetables,
        upsertTimetable,
        deleteTimetable,
        toggleArchiveTimetable,
        duplicateTimetableToNewTerm,
        upsertDayOverride,
        removeDayOverride,
      }}
    >
      {children}
    </LedgerContext.Provider>
  );
};

export const useLedger = () => {
  const context = useContext(LedgerContext);
  if (!context) {
    throw new Error('useLedger 必須在 LedgerProvider 內部使用');
  }
  return context;
};