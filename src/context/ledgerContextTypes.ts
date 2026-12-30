import {
  Category,
  CategoryType,
  CustomPaymentMethod,
  DeletedTransactionRecord,
  DeleteTransactionSource,
  Ledger,
  LedgerBudget,
  LedgerTimetable,
  MemberDevice,
  PaymentAccount,
  PaymentMethod,
  Profile,
  RecurringRule,
  TimetableDayOverride,
  Transaction,
  TransactionType,
} from '../types/database';
import { ActiveEndpointInfo } from '../lib/supabase';
import { CalendarSystem, MemoRepeatFrequency } from '../lib/lunar';
import { OfflineMutation } from '../lib/offlineQueue';

export interface InviteMeta {
  expiresAt: string | null;
  maxUses: number | null;
  usedCount: number;
}

export interface InviteCodeOptions {
  expiresInDays?: number | null;
  maxUses?: number | null;
}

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

export interface LedgerContextType {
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
