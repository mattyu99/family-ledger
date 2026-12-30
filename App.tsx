import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  View,
  Text as RNText,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Platform,
  TextProps,
  TextInputProps,
  TextInput as RNTextInput,
  Linking,
  AppState,
  AppStateStatus,
  useWindowDimensions,
  Animated,
  Easing,
  Image,
  BackHandler,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Updates from 'expo-updates';
import * as QuickActions from 'expo-quick-actions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { APP_BASE_VERSION } from './src/constants/version';

import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { getDemoUiColors } from './src/theme/colors';
import { FontSizeProvider, useFontSize } from './src/theme/FontSizeContext';
import { Text } from './src/components/common/Text';
import { ThemedAlertHost } from './src/components/common/ThemedAlertHost';
import { LedgerProvider, useLedger } from './src/context/LedgerContext';
import { PrivacyProvider, usePrivacy } from './src/context/PrivacyContext';
import {
  setupQuickActions,
  parseQuickAction,
  parseQuickActionUrlDetails,
  createQuickActionDedupeState,
  shouldExecuteQuickActionFromUrl,
  recordQuickActionHandled,
  QuickActionKind,
  QuickActionDedupeState,
} from './src/lib/quickActions';
import {
  preventNativeSplashAutoHide,
  hideNativeSplash,
  isNativeSplashAvailable,
} from './src/lib/splashScreen';

// 新版原生 APK 於模組載入期即暫留原生開機圖，待本機快取就緒後再平滑淡出
preventNativeSplashAutoHide();
import { showAlert, showConfirm } from './src/lib/alert';
import { parseMemoNote } from './src/lib/memo';
import { getRollingPendingBills } from './src/lib/recurring';
import { Transaction, Profile } from './src/types';

// Screens
import {
  TransactionsScreen,
  LifeScreen,
  LifeSubTab,
  AnalyticsScreen,
  BillsScreen,
  FamilySettingsScreen,
} from './src/screens';
import { computeLifeTabBadgeCount } from './src/lib/lifeCalendar';
import type { CloudSyncViewMode } from './src/screens/TransactionsScreen';
import type { CloudSyncChangeFilter } from './src/lib/cloudInvoiceSync';

// Modals
import {
  CreateLedgerModal,
  JoinLedgerModal,
  SwitchLedgerModal,
  PendingInviteModal,
  EditLedgerModal,
  CustomCodeModal,
  ChangePinModal,
  ClaimAdminModal,
  AdminModeModal,
  EditMemberModal,
  ClaimGoogleModal,
  TransferDeleteModal,
  AddMemberModal,
  ExportBackupModal,
} from './src/components/modals';

// Feature Modals & Widgets
import { AddTransactionModal } from './src/components/AddTransactionModal';
import { EditTransactionModal } from './src/components/EditTransactionModal';
import { FamilyTimetableModal } from './src/components/FamilyTimetableModal';
import { MemoCompletionModal } from './src/components/MemoCompletionModal';
import { CategoryManageModal } from './src/components/CategoryManageModal';
import { InvoiceLotteryModal } from './src/components/InvoiceLotteryModal';
import { CloudInvoiceSyncModal } from './src/components/CloudInvoiceSyncModal';
import { DuplicateInvoiceMergeModal } from './src/components/DuplicateInvoiceMergeModal';
import { MobileBarcodeModal } from './src/components/MobileBarcodeModal';
import { TransactionFilterModal } from './src/components/TransactionFilterModal';
import { MonthPickerModal } from './src/components/MonthPickerModal';
import { CreditCardReconciliationModal } from './src/components/CreditCardReconciliationModal';
import { PaymentAccountsManageModal } from './src/components/PaymentAccountsManageModal';
import { PaymentMethodsManageModal } from './src/components/PaymentMethodsManageModal';
import { RecurringBillsManageModal } from './src/components/RecurringBillsManageModal';
import { BudgetManageModal } from './src/components/BudgetManageModal';
import { ProductGuideModal } from './src/components/ProductGuideModal';
import { ChangelogModal } from './src/components/ChangelogModal';
import { CloudLedgerManagerModal } from './src/components/CloudLedgerManagerModal';
import { ImageViewerModal } from './src/components/ImageViewerModal';
import { LiveToastBanner } from './src/components/LiveToastBanner';
import { AppLockOverlay } from './src/components/AppLockOverlay';
import { AppearanceThemeModal, CloudBackendConfigModal, DeletedTransactionsModal } from './src/components/settings';
import { DemoQuestBanner, STORAGE_KEY_QUESTS } from './src/components/DemoQuestBanner';
import { SWEETHOME_WEEKLY_RECURRING_MEMO_ID } from './src/constants/sweethomeDemo';
import { getLatestDrawnPeriodKey } from './src/lib/invoice';
import { computeGroupOrderSummary, generateGroupOrderSettlementNote, getGroupOrderSettlementStats } from './src/lib/groupOrder';

// Web 專用重設樣式注入
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const meta = document.querySelector('meta[name="viewport"]');
  if (meta) {
    meta.setAttribute(
      'content',
      'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, shrink-to-fit=no, viewport-fit=cover'
    );
  }
  const styleId = 'family-ledger-web-reset';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      html, body, #root {
        overflow-x: hidden !important;
        width: 100% !important;
        max-width: 100vw !important;
      }
    `;
    document.head.appendChild(style);
  }
}

// 模組層早期事件捕獲：確保 AppBootGate 載入或背景喚醒瞬間絕不漏接小工具連結與捷徑事件
let earlyBufferedQuickActionUrl: string | null = null;
let earlyBufferedQuickActionObj: QuickActions.Action | null = null;
let activeQuickActionUrlHandler: ((url: string) => void) | null = null;
let activeQuickActionObjHandler: ((action: QuickActions.Action) => void) | null = null;
let earlyInitialQuickLaunchDetected = false;
try {
  if (QuickActions?.initial && parseQuickAction(QuickActions.initial)) {
    earlyInitialQuickLaunchDetected = true;
  }
} catch {}
const quickLaunchDetectedListeners = new Set<() => void>();
const notifyEarlyQuickLaunchDetected = () => {
  if (earlyInitialQuickLaunchDetected) return;
  earlyInitialQuickLaunchDetected = true;
  quickLaunchDetectedListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
};

if (Platform.OS !== 'web') {
  try {
    Linking.getInitialURL()
      .then((url) => {
        if (parseQuickActionUrlDetails(url)) {
          notifyEarlyQuickLaunchDetected();
        }
      })
      .catch(() => {});
  } catch {}

  try {
    Linking.addEventListener('url', (event: { url?: string }) => {
      if (!event?.url) return;
      if (parseQuickActionUrlDetails(event.url)) {
        notifyEarlyQuickLaunchDetected();
      }
      if (activeQuickActionUrlHandler) {
        activeQuickActionUrlHandler(event.url);
      } else if (parseQuickActionUrlDetails(event.url)) {
        earlyBufferedQuickActionUrl = event.url;
      }
    });
  } catch (err) {
    console.warn('[DeepLink] 早期監聽註冊失敗:', err);
  }

  try {
    if (typeof QuickActions?.addListener === 'function') {
      QuickActions.addListener((action: QuickActions.Action) => {
        if (parseQuickAction(action)) {
          notifyEarlyQuickLaunchDetected();
        }
        if (activeQuickActionObjHandler) {
          activeQuickActionObjHandler(action);
        } else if (parseQuickAction(action)) {
          earlyBufferedQuickActionObj = action;
        }
      });
    }
  } catch (err) {
    console.warn('[QuickActions] 早期監聽註冊失敗:', err);
  }
}

const AppContent: React.FC = () => {
  const { themeMode, themePreset, isDark, colors, toggleTheme } = useTheme();
  const demoColors = useMemo(() => getDemoUiColors(themePreset, isDark), [themePreset, isDark]);
  const { fontScale } = useFontSize();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomNavPaddingBottom =
    Platform.OS === 'android'
      ? insets.bottom >= 36
        ? insets.bottom
        : insets.bottom > 0
          ? Math.max(insets.bottom - 10, 8)
          : 8
      : Math.max(insets.bottom, 8);
  const isCompactTopBar = fontScale >= 1.12 && windowWidth < 385;
  const {
    currentLedger,
    ledgers,
    members,
    transactions,
    currentUser,
    isOwner,
    realIsOwner,
    hasJoinedLedger,
    isAdminMode,
    disableAdminMode,
    requireAdminAuth,
    isCloudSynced,
    historySyncProgress,
    refreshLedger,
    hasOtherUnread,
    previewMember,
    isPreviewMode,
    exitMemberPreview,
    recurringRules,
    getMemberById,
    fetchMemberDevices,
    signInWithGoogle,
    liveToast,
    dismissLiveToast,
    triggerLiveToast,
    updateTransaction,
    pendingInviteCode,
    confirmPendingInvite,
    cancelPendingInvite,
    pendingOfflineCount,
    totalPendingOfflineCount,
    isProcessingQueue,
    processOfflineQueue,
    isDemoLedger,
    isLocalHydrated,
    resetDemoLedger,
    switchCurrentUser,
    activeEndpoint,
    isCustomBackend,
    categories,
    paymentMethods,
    paymentAccounts,
    fetchDeletedTransactions,
    restoreDeletedTransaction,
    purgeDeletedSnapshot,
  } = useLedger();

  // 僅在本機快取讀取完成後才顯示體驗帳本紫色導覽 UI，防止更新或冷啟動瞬間閃爍
  const showDemoUi = isLocalHydrated && isDemoLedger;

  // 分頁狀態（依日常使用頻率：明細 → 生活 → 統計 → 帳單 → 設定）
  const [activeTab, setActiveTab] = useState<'transactions' | 'life' | 'analytics' | 'bills' | 'family'>('transactions');
  const [lifeSubTab, setLifeSubTab] = useState<LifeSubTab>('todo');
  const [lifeFocusMemoId, setLifeFocusMemoId] = useState<string | null>(null);
  const [lifeAutoOpenPosterRequest, setLifeAutoOpenPosterRequest] = useState<{
    tick: number;
    memberId?: string;
  } | null>(null);
  const [lifeAutoSelectCalendarMemberRequest, setLifeAutoSelectCalendarMemberRequest] = useState<{
    tick: number;
    memberId?: string;
  } | null>(null);
  const pendingQuickActionMemberIdRef = useRef<string | undefined>(undefined);
  const quickLaunchDirectModalRef = useRef<'timetable' | 'transit' | 'tx' | 'barcode' | null>(null);
  const clearQuickLaunchDirectModal = useCallback(() => {
    quickLaunchDirectModalRef.current = null;
  }, []);
  const triggerQuickLaunchHardwareBackExit = useCallback(
    (expected: 'timetable' | 'transit' | 'tx' | 'barcode') => {
      if (Platform.OS === 'android' && quickLaunchDirectModalRef.current === expected) {
        quickLaunchDirectModalRef.current = null;
        setTimeout(() => {
          try {
            BackHandler.exitApp();
          } catch {}
        }, 50);
      } else {
        quickLaunchDirectModalRef.current = null;
      }
    },
    []
  );
  useEffect(() => {
    if (activeTab !== 'life') {
      setLifeFocusMemoId(null);
    }
  }, [activeTab]);
  const [appearanceModalVisible, setAppearanceModalVisible] = useState<boolean>(false);
  const [cloudBackendModalVisible, setCloudBackendModalVisible] = useState<boolean>(false);
  const [demoRecycleBinModalVisible, setDemoRecycleBinModalVisible] = useState<boolean>(false);

  // 明細篩選狀態
  const [filterMonth, setFilterMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [filterMemberId, setFilterMemberId] = useState<string>(() => currentUser?.id || 'all');
  const [hasManuallySelectedMember, setHasManuallySelectedMember] = useState<boolean>(false);
  const [filterModalType, setFilterModalType] = useState<'month' | 'member' | null>(null);
  const [cloudSyncViewMode, setCloudSyncViewMode] = useState<CloudSyncViewMode>('off');
  const [cloudSyncTypeFilter, setCloudSyncTypeFilter] = useState<CloudSyncChangeFilter>('all');
  const [txFilterByLedger, setTxFilterByLedger] = useState<{
    ledgerId: string;
    searchQuery: string;
    typeFilter: 'all' | 'financial' | 'memo';
  }>({
    ledgerId: currentLedger.id,
    searchQuery: '',
    typeFilter: 'all',
  });
  const txSearchQuery =
    txFilterByLedger.ledgerId === currentLedger.id ? txFilterByLedger.searchQuery : '';
  const txTypeFilter =
    txFilterByLedger.ledgerId === currentLedger.id ? txFilterByLedger.typeFilter : 'all';
  const setTxSearchQuery = useCallback(
    (query: string) => {
      setTxFilterByLedger((prev) =>
        prev.ledgerId === currentLedger.id
          ? { ...prev, searchQuery: query }
          : { ledgerId: currentLedger.id, searchQuery: query, typeFilter: 'all' }
      );
    },
    [currentLedger.id]
  );
  const setTxTypeFilter = useCallback(
    (typeFilter: 'all' | 'financial' | 'memo') => {
      setTxFilterByLedger((prev) =>
        prev.ledgerId === currentLedger.id
          ? { ...prev, typeFilter }
          : { ledgerId: currentLedger.id, searchQuery: '', typeFilter }
      );
    },
    [currentLedger.id]
  );

  // 統計月份狀態
  const [analyticsMonth, setAnalyticsMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [monthPickerVisible, setMonthPickerVisible] = useState(false);

  // 帳單與支付範圍
  const [billsScope, setBillsScope] = useState<'my' | 'all'>('my');

  // 手動更新狀態
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshLedger();
    } catch (e) {
      console.warn('手動同步失敗:', e);
    } finally {
      setIsRefreshing(false);
    }
  };

  // 切換為管理員模式 (頂部總開關)
  const handleSwitchToAdminMode = async () => {
    const authed = await requireAdminAuth('啟用管理員模式', () => {
      setAdminModeModalVisible(true);
    });
    if (authed) {
      triggerLiveToast({
        id: `admin-mode-${Date.now()}`,
        type: 'info',
        actorName: '系統管理',
        avatar: '👑',
        title: '👑 管理員模式已啟用',
        message: '已解除全域管理防護，可自由維護帳本、卡片與設定（10分鐘內有效）',
        createdAt: Date.now(),
      });
    }
  };

  // 切回日常成員模式
  const handleSwitchToDailyMemberMode = () => {
    showConfirm(
      '切回日常成員模式',
      '確定要切回日常成員模式嗎？\n切回後所有全家管理設定將自動上鎖保護，日常記帳更安心防誤觸。',
      () => {
        disableAdminMode();
        triggerLiveToast({
          id: `daily-mode-${Date.now()}`,
          type: 'info',
          actorName: '系統管理',
          avatar: '🛡️',
          title: '🛡️ 已切回日常模式',
          message: '全家公用設定已安全上鎖保護',
          createdAt: Date.now(),
        });
      }
    );
  };

  // 輕量記憶「明細」頁捲動位置與展開筆數（離開時正常卸載零背景耗能，切帳本自動歸零）
  const transactionsScrollRef = useRef<ScrollView | null>(null);
  const transactionsScrollYRef = useRef<number>(0);
  const transactionsPaginationRef = useRef<{ filterKey: string; count: number }>({
    filterKey: '',
    count: 0,
  });

  useEffect(() => {
    transactionsScrollYRef.current = 0;
    transactionsPaginationRef.current = { filterKey: '', count: 0 };
  }, [currentLedger?.id]);

  // 當前使用者變更時同步篩選
  useEffect(() => {
    if (!hasManuallySelectedMember && currentUser?.id) {
      setFilterMemberId(currentUser.id);
    }
  }, [currentUser?.id, hasManuallySelectedMember]);

  // 新增/編輯交易表單狀態
  const [modalVisible, setModalVisible] = useState(false);
  const modalVisibleRef = useRef<boolean>(false);
  useEffect(() => {
    modalVisibleRef.current = modalVisible;
  }, [modalVisible]);

  const [modalResetKey, setModalResetKey] = useState<number>(0);
  const [modalMode, setModalMode] = useState<'expense' | 'income' | 'transfer' | 'allowance' | 'memo'>('expense');
  const [modalRecipientId, setModalRecipientId] = useState<string | undefined>(undefined);
  const [modalDefaultPayerId, setModalDefaultPayerId] = useState<string | undefined>(undefined);
  const [modalDefaultNote, setModalDefaultNote] = useState<string | undefined>(undefined);
  const [modalDefaultReminderDate, setModalDefaultReminderDate] = useState<string | undefined>(undefined);
  const [modalDefaultAmount, setModalDefaultAmount] = useState<string | undefined>(undefined);
  const [modalDefaultMerchant, setModalDefaultMerchant] = useState<string | undefined>(undefined);
  const [modalLinkedMemoId, setModalLinkedMemoId] = useState<string | undefined>(undefined);
  const [modalLinkedCompletionNote, setModalLinkedCompletionNote] = useState<string | undefined>(undefined);
  const [modalDefaultDemoPublicMemo, setModalDefaultDemoPublicMemo] = useState<boolean>(false);
  const [modalTransferMemberId, setModalTransferMemberId] = useState<string | undefined>(undefined);
  const [modalTransferCategory, setModalTransferCategory] = useState<'banks' | 'cash' | undefined>(undefined);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [duplicateMergeModalVisible, setDuplicateMergeModalVisible] = useState(false);
  const [duplicateMergeInitialScope, setDuplicateMergeInitialScope] = useState<'recent' | 'all'>('recent');
  const [duplicateMergeInitialScrollY, setDuplicateMergeInitialScrollY] = useState<number>(0);
  const returnToInvoiceLotteryRef = useRef<boolean>(false);
  const returnToCloudInvoiceSyncRef = useRef<boolean>(false);
  const returnToDuplicateMergeRef = useRef<boolean>(false);
  const returnToCloudSyncAfterBarcodeRef = useRef<boolean>(false);
  const returnToCloudSyncAfterAccountsRef = useRef<boolean>(false);
  const returnToAccountsAfterBarcodeRef = useRef<boolean>(false);

  // 隱私鎖與桌面快捷動作 (Quick Actions)
  const { isAppLocked, isPendingResumeLock } = usePrivacy();
  const isAppLockedRef = useRef<boolean>(isAppLocked);
  useEffect(() => {
    isAppLockedRef.current = isAppLocked;
  }, [isAppLocked]);

  const [settingsDismissSignal, setSettingsDismissSignal] = useState<number>(0);
  const [modalAutoOpenScanner, setModalAutoOpenScanner] = useState<boolean>(false);
  const pendingQuickActionRef = useRef<QuickActionKind | null>(null);
  const initialActionHandledRef = useRef<boolean>(false);
  const initialUrlHandledRef = useRef<boolean>(false);
  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  const hasAnyOverlayOpenRef = useRef<boolean>(false);
  const quickActionOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLockFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quickActionDedupeRef = useRef<QuickActionDedupeState>(createQuickActionDedupeState());

  // 生活記事待辦與家庭課表設定彈窗狀態
  const [timetableModalVisible, setTimetableModalVisible] = useState(false);
  const [timetableModalInitialId, setTimetableModalInitialId] = useState<string | undefined>(undefined);
  const [completedDemoQuestIds, setCompletedDemoQuestIds] = useState<string[]>([]);
  const [completingMemo, setCompletingMemo] = useState<Transaction | null>(null);
  const [completionTempNote, setCompletionTempNote] = useState<string>('');
  const [completionTempCompleter, setCompletionTempCompleter] = useState<string>('');

  // 載入示範任務完成狀態
  useEffect(() => {
    if (showDemoUi) {
      AsyncStorage.getItem(STORAGE_KEY_QUESTS).then((val: string | null) => {
        if (val) {
          try {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed)) setCompletedDemoQuestIds(parsed);
          } catch {}
        }
      });
    }
  }, [showDemoUi]);

  const handleMarkQuestCompleted = useCallback((questId: string) => {
    setCompletedDemoQuestIds(prev => {
      if (prev.includes(questId)) return prev;
      const next = [...prev, questId];
      AsyncStorage.setItem(STORAGE_KEY_QUESTS, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const availableMonths = useMemo(() => {
    const monthMap = new Map<string, number>();
    const now = new Date();
    const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    monthMap.set(currentYm, 0);

    transactions.forEach(t => {
      if (t.transacted_at) {
        const d = new Date(t.transacted_at);
        if (!isNaN(d.getTime())) {
          const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          monthMap.set(ym, (monthMap.get(ym) || 0) + 1);
        }
      }
    });

    return Array.from(monthMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([ym, count]) => ({
        ym,
        label: `${ym.split('-')[0]} 年 ${parseInt(ym.split('-')[1], 10)} 月`,
        count,
      }));
  }, [transactions]);

  const availableYears = useMemo(() => {
    const yearMap = new Map<number, number>();
    const currentYear = new Date().getFullYear();
    yearMap.set(currentYear, 0);

    transactions.forEach(t => {
      if (t.transacted_at) {
        const d = new Date(t.transacted_at);
        if (!isNaN(d.getTime())) {
          const y = d.getFullYear();
          yearMap.set(y, (yearMap.get(y) || 0) + 1);
        }
      }
    });

    return Array.from(yearMap.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([year, count]) => ({
        year,
        label: `${year} 全年`,
        count,
      }));
  }, [transactions]);

  const handleOpenMemoCompletion = (tx: Transaction) => {
    setCompletingMemo(tx);
    setCompletionTempNote(tx.completion_note || '');
    setCompletionTempCompleter(tx.completed_by || currentUser?.id || members[0]?.id || '');
  };

  const handleCompleteMemoOnly = async (memoId: string, completedBy: string, note?: string) => {
    await updateTransaction(memoId, {
      is_settled: true,
      completed_by: completedBy,
      completed_at: new Date().toISOString(),
      completion_note: note || undefined,
      linked_transaction_id: undefined,
    });
    setCompletingMemo(null);
    setCompletionTempNote('');
    setCompletionTempCompleter('');
  };

  const handleSkipMemoPeriod = async (memoId: string) => {
    await updateTransaction(memoId, {
      recurringAction: 'skip_period',
    });
    setCompletingMemo(null);
    setCompletionTempNote('');
    setCompletionTempCompleter('');
  };

  const handleStopRecurringMemo = async (memoId: string, completedBy: string, note?: string) => {
    await updateTransaction(memoId, {
      recurringAction: 'stop_and_settle',
      completed_by: completedBy,
      completed_at: new Date().toISOString(),
      completion_note: note || undefined,
    });
    setCompletingMemo(null);
    setCompletionTempNote('');
    setCompletionTempCompleter('');
  };

  const handleLinkExpenseFromCompletion = (memo: Transaction, completedBy: string, note?: string) => {
    setModalMode('expense');
    setModalLinkedMemoId(memo.id);
    setModalDefaultPayerId(completedBy || currentUser?.id);
    const memoData = parseMemoNote(memo.note);
    const groupSummary = computeGroupOrderSummary(memo.note || '', memoData.title);
    const settleStats = getGroupOrderSettlementStats(groupSummary);
    if (settleStats.hasEffectiveAmount && settleStats.effectiveAmount > 0) {
      setModalDefaultAmount(String(settleStats.effectiveAmount));
    } else if (groupSummary.hasAmount && groupSummary.totalAmount > 0) {
      setModalDefaultAmount(String(groupSummary.totalAmount));
    } else {
      setModalDefaultAmount(undefined);
    }
    if (
      groupSummary.storeName &&
      groupSummary.storeName !== '點餐店家' &&
      groupSummary.storeName !== '採買賣場' &&
      groupSummary.storeName !== '網購包裹' &&
      groupSummary.storeName !== '家庭任務' &&
      groupSummary.storeName !== '家庭決策'
    ) {
      setModalDefaultMerchant(groupSummary.storeName);
    } else {
      setModalDefaultMerchant(undefined);
    }
    setModalDefaultNote(generateGroupOrderSettlementNote(groupSummary, memoData.title));
    setModalLinkedCompletionNote(note);
    setCompletionTempCompleter(completedBy);
    setCompletionTempNote(note || '');
    setModalVisible(true);
  };

  // 各功能彈窗顯示狀態
  const [createLedgerModalVisible, setCreateLedgerModalVisible] = useState(false);
  const [joinLedgerModalVisible, setJoinLedgerModalVisible] = useState(false);
  const [switchLedgerModalVisible, setSwitchLedgerModalVisible] = useState(false);
  const [pendingInviteModalVisible, setPendingInviteModalVisible] = useState(false);
  const [editLedgerModalVisible, setEditLedgerModalVisible] = useState(false);
  const [customCodeModalVisible, setCustomCodeModalVisible] = useState(false);
  const [changePinModalVisible, setChangePinModalVisible] = useState(false);
  const [claimAdminModalVisible, setClaimAdminModalVisible] = useState(false);
  const [adminModeModalVisible, setAdminModeModalVisible] = useState(false);
  const [addMemberModalVisible, setAddMemberModalVisible] = useState(false);
  const [editMemberModalVisible, setEditMemberModalVisible] = useState(false);
  const [editingMember, setEditingMember] = useState<Profile | null>(null);
  const [claimGoogleModalVisible, setClaimGoogleModalVisible] = useState(false);
  const [claimGoogleTargetMember, setClaimGoogleTargetMember] = useState<Profile | null>(null);
  const [transferDeleteModalVisible, setTransferDeleteModalVisible] = useState(false);
  const [transferDeleteTargetMember, setTransferDeleteTargetMember] = useState<Profile | null>(null);

  const [exportModalVisible, setExportModalVisible] = useState(false);
  const [exportModalTab, setExportModalTab] = useState<'csv' | 'json' | 'attachments' | 'restore'>('csv');
  const [cloudLedgerManagerVisible, setCloudLedgerManagerVisible] = useState(false);
  const [productGuideModalVisible, setProductGuideModalVisible] = useState(false);
  const [changelogModalVisible, setChangelogModalVisible] = useState(false);

  // 圖片全螢幕預覽
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [imageViewerUrl, setImageViewerUrl] = useState('');
  const [imageViewerTitle, setImageViewerTitle] = useState<string | undefined>(undefined);

  const handleViewImage = (url: string, title?: string) => {
    setImageViewerUrl(url);
    setImageViewerTitle(title);
    setImageViewerVisible(true);
  };

  // 預算管理
  const [budgetManageModalVisible, setBudgetManageModalVisible] = useState(false);
  const [budgetManageModalTab, setBudgetManageModalTab] = useState<'family' | 'members'>('family');

  // 帳單與支付
  const [accountsManageModalVisible, setAccountsManageModalVisible] = useState(false);
  const [accountsManageModalScope, setAccountsManageModalScope] = useState<'all' | 'my'>('my');
  const [accountsManageModalInitialTab, setAccountsManageModalInitialTab] = useState<'credit_card' | 'stored_value' | 'bank' | 'cash' | 'carrier' | undefined>(undefined);
  const [accountsManageModalTargetMemberId, setAccountsManageModalTargetMemberId] = useState<string | undefined>(undefined);
  const modalSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [paymentMethodsModalVisible, setPaymentMethodsModalVisible] = useState(false);
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [recurringModalVisible, setRecurringModalVisible] = useState(false);
  const [recurringModalScope, setRecurringModalScope] = useState<'all' | 'my'>('all');
  const [recurringModalTargetMemberId, setRecurringModalTargetMemberId] = useState<string | undefined>(undefined);
  const [recurringModalInitialTab, setRecurringModalInitialTab] = useState<'pending' | 'rules'>('rules');

  // 對帳
  const [reconcileModalVisible, setReconcileModalVisible] = useState(false);
  const [reconcileAccountType, setReconcileAccountType] = useState<'credit_card' | 'stored_value'>('credit_card');
  const [reconcileAccountId, setReconcileAccountId] = useState<string | undefined>(undefined);
  const [reconcileModalScope, setReconcileModalScope] = useState<'my' | 'all'>('my');
  const [reconcileModalTargetMemberId, setReconcileModalTargetMemberId] = useState<string | undefined>(undefined);

  // 發票對獎
  const [invoiceLotteryModalVisible, setInvoiceLotteryModalVisible] = useState(false);
  const [invoiceLotteryTargetPeriod, setInvoiceLotteryTargetPeriod] = useState<string | undefined>(undefined);

  // 財政部雲端發票智慧同步與出示手機條碼
  const [cloudInvoiceModalVisible, setCloudInvoiceModalVisible] = useState(false);
  const [mobileBarcodeModalVisible, setMobileBarcodeModalVisible] = useState(false);
  const [mobileBarcodeInitialCode, setMobileBarcodeInitialCode] = useState<string | undefined>(undefined);

  // 追蹤目前是否有任何上層彈窗開啟，供桌面小工具執行兩段式安全釋放 Dialog
  useEffect(() => {
    hasAnyOverlayOpenRef.current = Boolean(
      modalVisible ||
      editingTransaction ||
      completingMemo ||
      mobileBarcodeModalVisible ||
      cloudInvoiceModalVisible ||
      invoiceLotteryModalVisible ||
      duplicateMergeModalVisible ||
      reconcileModalVisible ||
      accountsManageModalVisible ||
      paymentMethodsModalVisible ||
      categoryModalVisible ||
      recurringModalVisible ||
      budgetManageModalVisible ||
      timetableModalVisible ||
      filterModalType ||
      monthPickerVisible ||
      imageViewerVisible ||
      productGuideModalVisible ||
      changelogModalVisible ||
      cloudLedgerManagerVisible ||
      exportModalVisible ||
      appearanceModalVisible ||
      cloudBackendModalVisible ||
      demoRecycleBinModalVisible ||
      createLedgerModalVisible ||
      joinLedgerModalVisible ||
      switchLedgerModalVisible ||
      editLedgerModalVisible ||
      customCodeModalVisible ||
      changePinModalVisible ||
      claimAdminModalVisible ||
      adminModeModalVisible ||
      addMemberModalVisible ||
      editMemberModalVisible ||
      claimGoogleModalVisible ||
      transferDeleteModalVisible
    );
  }, [
    modalVisible,
    editingTransaction,
    completingMemo,
    mobileBarcodeModalVisible,
    cloudInvoiceModalVisible,
    invoiceLotteryModalVisible,
    duplicateMergeModalVisible,
    reconcileModalVisible,
    accountsManageModalVisible,
    paymentMethodsModalVisible,
    categoryModalVisible,
    recurringModalVisible,
    budgetManageModalVisible,
    timetableModalVisible,
    filterModalType,
    monthPickerVisible,
    imageViewerVisible,
    productGuideModalVisible,
    changelogModalVisible,
    cloudLedgerManagerVisible,
    exportModalVisible,
    appearanceModalVisible,
    cloudBackendModalVisible,
    demoRecycleBinModalVisible,
    createLedgerModalVisible,
    joinLedgerModalVisible,
    switchLedgerModalVisible,
    editLedgerModalVisible,
    customCodeModalVisible,
    changePinModalVisible,
    claimAdminModalVisible,
    adminModeModalVisible,
    addMemberModalVisible,
    editMemberModalVisible,
    claimGoogleModalVisible,
    transferDeleteModalVisible,
  ]);

  const closeAllOverlaysForQuickAction = useCallback(() => {
    setModalVisible(false);
    setModalAutoOpenScanner(false);
    setEditingTransaction(null);
    setCompletingMemo(null);
    setMobileBarcodeModalVisible(false);
    setMobileBarcodeInitialCode(undefined);
    setCloudInvoiceModalVisible(false);
    setInvoiceLotteryModalVisible(false);
    setInvoiceLotteryTargetPeriod(undefined);
    setDuplicateMergeModalVisible(false);
    setDuplicateMergeInitialScrollY(0);
    setReconcileModalVisible(false);
    setReconcileModalTargetMemberId(undefined);
    setAccountsManageModalVisible(false);
    setAccountsManageModalInitialTab(undefined);
    setAccountsManageModalTargetMemberId(undefined);
    setPaymentMethodsModalVisible(false);
    setCategoryModalVisible(false);
    setRecurringModalVisible(false);
    setRecurringModalTargetMemberId(undefined);
    setBudgetManageModalVisible(false);
    setTimetableModalVisible(false);
    setTimetableModalInitialId(undefined);
    setFilterModalType(null);
    setMonthPickerVisible(false);
    setImageViewerVisible(false);
    setProductGuideModalVisible(false);
    setChangelogModalVisible(false);
    setCloudLedgerManagerVisible(false);
    setExportModalVisible(false);
    setAppearanceModalVisible(false);
    setCloudBackendModalVisible(false);
    setDemoRecycleBinModalVisible(false);
    setCreateLedgerModalVisible(false);
    setJoinLedgerModalVisible(false);
    setSwitchLedgerModalVisible(false);
    setEditLedgerModalVisible(false);
    setCustomCodeModalVisible(false);
    setChangePinModalVisible(false);
    setClaimAdminModalVisible(false);
    setAdminModeModalVisible(false);
    setAddMemberModalVisible(false);
    setEditMemberModalVisible(false);
    setEditingMember(null);
    setClaimGoogleModalVisible(false);
    setClaimGoogleTargetMember(null);
    setTransferDeleteModalVisible(false);
    setTransferDeleteTargetMember(null);
    setSettingsDismissSignal(prev => prev + 1);

    // 清空返回旗標
    returnToInvoiceLotteryRef.current = false;
    returnToCloudInvoiceSyncRef.current = false;
    returnToDuplicateMergeRef.current = false;
    returnToCloudSyncAfterBarcodeRef.current = false;
    returnToCloudSyncAfterAccountsRef.current = false;
    returnToAccountsAfterBarcodeRef.current = false;

    // 清空任何暫存之特定付款人與連結備註，確保快捷直達完全回歸當前本機成員
    setModalDefaultPayerId(undefined);
    setModalDefaultNote(undefined);
    setModalDefaultReminderDate(undefined);
    setModalDefaultAmount(undefined);
    setModalDefaultMerchant(undefined);
    setModalLinkedMemoId(undefined);
    setModalLinkedCompletionNote(undefined);
    setModalDefaultDemoPublicMemo(false);
    setModalTransferMemberId(undefined);
    setModalTransferCategory(undefined);
  }, []);

  const executeQuickAction = useCallback((kind: QuickActionKind, options?: { memberId?: string }) => {
    if (quickActionOpenTimerRef.current) {
      clearTimeout(quickActionOpenTimerRef.current);
      quickActionOpenTimerRef.current = null;
    }

    const needsDialogRelease = hasAnyOverlayOpenRef.current || activeTabRef.current === 'family';
    closeAllOverlaysForQuickAction();

    if (kind === 'todo') {
      quickLaunchDirectModalRef.current = null;
      setLifeSubTab('todo');
      setActiveTab('life');
      return;
    }
    if (kind === 'calendar') {
      quickLaunchDirectModalRef.current = null;
      if (options?.memberId) {
        setLifeAutoSelectCalendarMemberRequest({ tick: Date.now(), memberId: options.memberId });
      }
      setLifeSubTab('calendar');
      setActiveTab('life');
      return;
    }
    if (kind === 'timetable') {
      quickLaunchDirectModalRef.current = 'timetable';
      setLifeSubTab('weekly');
      setActiveTab('life');
      setLifeAutoOpenPosterRequest({ tick: Date.now(), memberId: options?.memberId });
      return;
    }
    if (kind === 'transit') {
      quickLaunchDirectModalRef.current = 'transit';
      const targetMemberId = options?.memberId || undefined;
      const isOtherMember = Boolean(targetMemberId && currentUser?.id && targetMemberId !== currentUser.id);
      setActiveTab('bills');
      const openTransit = () => {
        setReconcileAccountType('stored_value');
        setReconcileAccountId(undefined);
        setReconcileModalScope(isOtherMember ? 'all' : 'my');
        setReconcileModalTargetMemberId(targetMemberId);
        setReconcileModalVisible(true);
      };
      if (needsDialogRelease) {
        quickActionOpenTimerRef.current = setTimeout(() => {
          quickActionOpenTimerRef.current = null;
          openTransit();
        }, Platform.OS === 'ios' ? 220 : 120);
      } else {
        openTransit();
      }
      return;
    }

    const openTarget = () => {
      if (kind === 'barcode') {
        quickLaunchDirectModalRef.current = 'barcode';
        setMobileBarcodeInitialCode(undefined);
        setMobileBarcodeModalVisible(true);
        return;
      }
      quickLaunchDirectModalRef.current = 'tx';
      const targetMode = kind === 'scan' ? 'expense' : kind;
      const shouldScan = kind === 'scan';
      setModalMode(targetMode);
      setModalRecipientId(undefined);
      setModalDefaultPayerId(options?.memberId || undefined);
      setModalAutoOpenScanner(shouldScan);
      setModalResetKey(prev => prev + 1);
      setModalVisible(true);
    };

    if (needsDialogRelease) {
      quickActionOpenTimerRef.current = setTimeout(() => {
        quickActionOpenTimerRef.current = null;
        openTarget();
      }, Platform.OS === 'ios' ? 220 : 120);
    } else {
      openTarget();
    }
  }, [closeAllOverlaysForQuickAction, currentUser?.id]);

  const dispatchQuickAction = useCallback((kind: QuickActionKind, options?: { memberId?: string }) => {
    if (isAppLockedRef.current || isPendingResumeLock()) {
      pendingQuickActionRef.current = kind;
      pendingQuickActionMemberIdRef.current = options?.memberId;
      if (pendingLockFallbackTimerRef.current) {
        clearTimeout(pendingLockFallbackTimerRef.current);
        pendingLockFallbackTimerRef.current = null;
      }
      if (!isAppLockedRef.current) {
        pendingLockFallbackTimerRef.current = setTimeout(() => {
          pendingLockFallbackTimerRef.current = null;
          if (!isAppLockedRef.current && pendingQuickActionRef.current === kind) {
            const queuedMemberId = pendingQuickActionMemberIdRef.current;
            pendingQuickActionRef.current = null;
            pendingQuickActionMemberIdRef.current = undefined;
            executeQuickAction(kind, queuedMemberId ? { memberId: queuedMemberId } : undefined);
          }
        }, 600);
      }
    } else {
      executeQuickAction(kind, options);
    }
  }, [executeQuickAction, isPendingResumeLock]);

  const handleIncomingQuickActionUrl = useCallback(
    (url: string | null | undefined, source: 'event' | 'initial' | 'resume_poll') => {
      const parsed = parseQuickActionUrlDetails(url);
      if (!parsed) return;
      if (!shouldExecuteQuickActionFromUrl(parsed, source, quickActionDedupeRef.current)) return;
      recordQuickActionHandled(quickActionDedupeRef.current, parsed);
      dispatchQuickAction(parsed.kind, parsed.memberId ? { memberId: parsed.memberId } : undefined);
    },
    [dispatchQuickAction]
  );

  // 監聽 App 背景與前景切換：
  // 1) 移至背景時僅重設單次自動掃描旗標（保留編輯中彈窗避免拍照選圖時跳出）
  // 2) 回到前景時安全補撿漏接之桌面小工具 Intent
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'background') {
        setModalAutoOpenScanner(false);
      } else if (nextState === 'active' && Platform.OS !== 'web') {
        Linking.getInitialURL()
          .then((url) => {
            handleIncomingQuickActionUrl(url, 'resume_poll');
          })
          .catch(() => {});
      }
    });
    return () => sub.remove();
  }, [handleIncomingQuickActionUrl]);

  // 當 AppLock 解鎖完成時，若有排隊的 Quick Action 則立即執行
  useEffect(() => {
    if (isAppLocked && pendingLockFallbackTimerRef.current) {
      clearTimeout(pendingLockFallbackTimerRef.current);
      pendingLockFallbackTimerRef.current = null;
    }
    if (!isAppLocked && pendingQuickActionRef.current) {
      if (pendingLockFallbackTimerRef.current) {
        clearTimeout(pendingLockFallbackTimerRef.current);
        pendingLockFallbackTimerRef.current = null;
      }
      const queuedAction = pendingQuickActionRef.current;
      const queuedMemberId = pendingQuickActionMemberIdRef.current;
      pendingQuickActionRef.current = null;
      pendingQuickActionMemberIdRef.current = undefined;
      const timer = setTimeout(() => {
        executeQuickAction(queuedAction, queuedMemberId ? { memberId: queuedMemberId } : undefined);
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [isAppLocked, executeQuickAction]);

  // 註冊與監聽桌面快捷動作 (Quick Actions / 3D Touch) 與 Deep Link（接管模組層早期暫存）
  useEffect(() => {
    try {
      setupQuickActions();

      if (!initialActionHandledRef.current) {
        initialActionHandledRef.current = true;
        const initialAction = QuickActions?.initial;
        if (initialAction) {
          const kind = parseQuickAction(initialAction);
          if (kind) {
            dispatchQuickAction(kind);
          }
        }
      }
    } catch (err) {
      console.warn('[QuickActions] 初始化讀取失敗:', err);
    }

    activeQuickActionObjHandler = (action) => {
      const kind = parseQuickAction(action);
      if (kind) {
        dispatchQuickAction(kind);
      }
    };
    if (earlyBufferedQuickActionObj) {
      const bufferedObj = earlyBufferedQuickActionObj;
      earlyBufferedQuickActionObj = null;
      const kind = parseQuickAction(bufferedObj);
      if (kind) {
        dispatchQuickAction(kind);
      }
    }

    activeQuickActionUrlHandler = (url) => {
      handleIncomingQuickActionUrl(url, 'event');
    };
    if (earlyBufferedQuickActionUrl) {
      const bufferedUrl = earlyBufferedQuickActionUrl;
      earlyBufferedQuickActionUrl = null;
      handleIncomingQuickActionUrl(bufferedUrl, 'event');
    }

    try {
      if (!initialUrlHandledRef.current) {
        initialUrlHandledRef.current = true;
        Linking.getInitialURL()
          .then((url) => {
            handleIncomingQuickActionUrl(url, 'initial');
          })
          .catch(() => {});
      }
    } catch (err) {
      console.warn('[DeepLink] 初始連結讀取失敗:', err);
    }

    return () => {
      activeQuickActionObjHandler = null;
      activeQuickActionUrlHandler = null;
    };
  }, [dispatchQuickAction, handleIncomingQuickActionUrl]);

  // 檢查更新狀態
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const handleCheckForUpdates = async () => {
    if (Platform.OS === 'web') {
      showAlert('網頁版已是最新狀態', '網頁版在您每次開啟或重新整理網頁時，皆會自動載入最新程式碼與功能。');
      return;
    }

    if (!Updates.isEnabled) {
      showAlert(
        '目前為獨立安裝版 (APK)',
        '此安裝檔為獨立 APK 版本，未開啟 EAS OTA 遠端熱更新通道。\n\n若您有編譯新版 APK，重新下載安裝後即可啟用「免重新安裝即可遠端更新」功能！'
      );
      return;
    }
    try {
      setIsCheckingUpdate(true);
      const update = await Updates.checkForUpdateAsync();
      if (update.isAvailable) {
        showConfirm(
          '發現新版本！',
          '雲端已發布最新功能更新，是否立即下載並重新啟動應用程式？',
          async () => {
            try {
              await Updates.fetchUpdateAsync();
              await Updates.reloadAsync();
            } catch (e: any) {
              showAlert('更新失敗', e.message || '下載更新時發生問題，請稍後再試');
            }
          }
        );
      } else {
        showAlert('已是最新版本', '目前 App 已運行最新的程式碼，無需更新！');
      }
    } catch (err: any) {
      showAlert('檢查更新完成', '目前已是最新版本，或暫無可用的遠端更新包。');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  // 底部「生活」分頁急迫待辦／進行中互動看板紅點數
  const lifeTabBadgeCount = useMemo(() => {
    return computeLifeTabBadgeCount(transactions, currentUser?.id);
  }, [transactions, currentUser?.id]);

  // 本期待繳帳單筆數 (支援滾動未來 7 天時間軸與已逾期項目，與 BillsScreen 100% 同步)
  const pendingRecurringBillsCount = useMemo(() => {
    const now = new Date();
    const scopedRules = (recurringRules || []).filter(
      r => (!r.ledger_id || r.ledger_id === currentLedger?.id) && r.is_active
    );
    return getRollingPendingBills(scopedRules, now, 7).length;
  }, [recurringRules, currentLedger?.id]);

  // 開啟成員編輯
  const handleStartEditMember = (member: Profile) => {
    setEditingMember(member);
    setEditMemberModalVisible(true);
    fetchMemberDevices(currentLedger.id, member.id).catch(() => {});
  };

  useEffect(() => {
    return () => {
      if (modalSwitchTimerRef.current) {
        clearTimeout(modalSwitchTimerRef.current);
      }
      if (quickActionOpenTimerRef.current) {
        clearTimeout(quickActionOpenTimerRef.current);
      }
      if (pendingLockFallbackTimerRef.current) {
        clearTimeout(pendingLockFallbackTimerRef.current);
      }
    };
  }, []);

  // 開啟對帳看板
  const openReconcileModalForCurrentFilter = (
    accountType: 'credit_card' | 'stored_value',
    accountId?: string,
    scopeOverride?: 'my' | 'all',
    targetMemberIdOverride?: string
  ) => {
    setReconcileAccountType(accountType);
    setReconcileAccountId(accountId);
    if (targetMemberIdOverride && targetMemberIdOverride !== 'all') {
      setReconcileModalScope('all');
      setReconcileModalTargetMemberId(targetMemberIdOverride);
    } else if (scopeOverride) {
      setReconcileModalScope(scopeOverride);
      setReconcileModalTargetMemberId(undefined);
    } else if (filterMemberId === 'all') {
      setReconcileModalScope('all');
      setReconcileModalTargetMemberId(undefined);
    } else {
      const targetM = members.find(m => m.id === filterMemberId);
      const isMe =
        filterMemberId === currentUser?.id ||
        (!!currentUser?.display_name && targetM?.display_name === currentUser.display_name);
      if (isMe) {
        setReconcileModalScope('my');
        setReconcileModalTargetMemberId(undefined);
      } else {
        setReconcileModalScope('all');
        setReconcileModalTargetMemberId(filterMemberId);
      }
    }
    setReconcileModalVisible(true);
  };

  // 對帳 ⇄ 卡片帳戶管理 平滑雙向跳轉
  const handleSwitchReconcileToManageAccounts = (
    initialTab: 'credit_card' | 'stored_value',
    scope: 'my' | 'all'
  ) => {
    if (modalSwitchTimerRef.current) {
      clearTimeout(modalSwitchTimerRef.current);
    }
    setReconcileModalVisible(false);
    setReconcileModalTargetMemberId(undefined);
    const delay = Platform.OS === 'ios' ? 220 : 60;
    modalSwitchTimerRef.current = setTimeout(() => {
      setAccountsManageModalScope(scope);
      setAccountsManageModalInitialTab(initialTab);
      setAccountsManageModalTargetMemberId(undefined);
      setAccountsManageModalVisible(true);
    }, delay);
  };

  const handleSwitchManageAccountsToReconcile = (
    accountType: 'credit_card' | 'stored_value',
    scope: 'my' | 'all',
    targetMemberId?: string
  ) => {
    if (modalSwitchTimerRef.current) {
      clearTimeout(modalSwitchTimerRef.current);
    }
    returnToCloudSyncAfterAccountsRef.current = false;
    setAccountsManageModalVisible(false);
    setAccountsManageModalInitialTab(undefined);
    setAccountsManageModalTargetMemberId(undefined);
    const delay = Platform.OS === 'ios' ? 220 : 60;
    modalSwitchTimerRef.current = setTimeout(() => {
      openReconcileModalForCurrentFilter(accountType, undefined, scope, targetMemberId);
    }, delay);
  };

  // 1. 若尚未加入或建立帳本，呈現歡迎與引導卡片
  if (!hasJoinedLedger) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={colors.background.card} translucent={true} />
        <ScrollView contentContainerStyle={styles.welcomeScroll}>
          <View style={styles.welcomeContainer}>
            <View style={styles.welcomeHero}>
              <View
                style={[
                  styles.welcomeBadge,
                  {
                    backgroundColor: isCustomBackend
                      ? colors.status.incomeBg
                      : colors.brand.primarySubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.welcomeBadgeText,
                    {
                      color: isCustomBackend
                        ? colors.status.income
                        : colors.brand.primaryText,
                    },
                  ]}
                >
                  {isCustomBackend
                    ? `🏠 自建私有雲端 (${activeEndpoint.projectRef || '自訂'})`
                    : '跨裝置即時同步'}
                </Text>
              </View>
              <Text style={[styles.welcomeTitle, { color: colors.text.primary }]}>甜心小管家</Text>
              <Text style={[styles.welcomeDesc, { color: colors.text.secondary }]}>
                專為家庭打造的智慧生活與理財中樞。支援多人即時記帳、零用錢撥款、生活待辦、家庭課表與六大協作看板。
              </Text>
            </View>

            <View style={styles.welcomeActionGroup}>
              <TouchableOpacity
                style={styles.welcomeGoogleCard}
                onPress={async () => {
                  const res = await signInWithGoogle();
                  if (!res.success && res.message) {
                    showAlert('登入提示', res.message);
                  }
                }}
                activeOpacity={0.85}
              >
                <View style={styles.welcomeCardHeader}>
                  <Text style={styles.welcomeGoogleBadge}>已有帳號 / 換手機 / 跨裝置</Text>
                  <Text style={styles.welcomeCardArrow}>→</Text>
                </View>
                <Text style={styles.welcomeGoogleTitle}>🟢 使用 Google 帳號一鍵登入</Text>
                <Text style={styles.welcomeGoogleDesc}>
                  曾綁定過 Google 帳號？登入後立即自動還原並解鎖名下的所有家庭公帳與身分稱謂！
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.welcomePrimaryCard, { backgroundColor: colors.brand.primary, shadowColor: colors.brand.primary }]}
                onPress={() => setCreateLedgerModalVisible(true)}
                activeOpacity={0.85}
              >
                <View style={styles.welcomeCardHeader}>
                  <Text style={styles.welcomeCardBadge}>我是發起人</Text>
                  <Text style={styles.welcomeCardArrow}>→</Text>
                </View>
                <Text style={styles.welcomeCardTitle}>🏠 建立新的家庭公帳</Text>
                <Text style={styles.welcomeCardDesc}>
                  適合第一位建立家庭帳本的人。建立後系統會自動為您產生專屬邀請碼，分享給伴侶或家人加入。
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.welcomeSecondaryCard, { backgroundColor: colors.background.card, borderColor: colors.border.default }]}
                onPress={() => setJoinLedgerModalVisible(true)}
                activeOpacity={0.85}
              >
                <View style={styles.welcomeCardHeader}>
                  <Text style={[styles.welcomeCardBadgeSecondary, { backgroundColor: colors.brand.primarySubtle, color: colors.brand.primaryText }]}>我是家人</Text>
                  <Text style={[styles.welcomeCardArrowSecondary, { color: colors.brand.primary }]}>→</Text>
                </View>
                <Text style={[styles.welcomeCardTitleSecondary, { color: colors.text.primary }]}>🔗 輸入邀請碼加入現有帳本</Text>
                <Text style={[styles.welcomeCardDescSecondary, { color: colors.text.secondary }]}>
                  家人已建立帳本？輸入 4~8 碼邀請代碼（或貼上 LINE 邀請連結）立即進入同一本公帳。
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.welcomeCloudSwitchBtn,
                  {
                    backgroundColor: colors.background.cardSubtle,
                    borderColor: colors.border.default,
                  },
                ]}
                onPress={() => setCloudBackendModalVisible(true)}
                activeOpacity={0.8}
              >
                <Text style={[styles.welcomeCloudSwitchText, { color: colors.text.secondary }]}>
                  {isCustomBackend
                    ? '☁️ 變更雲端資料庫 / 切回官方雲端'
                    : '☁️ 進階：連接自建私有雲端資料庫'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>

        <CreateLedgerModal
          visible={createLedgerModalVisible}
          onClose={() => setCreateLedgerModalVisible(false)}
          onSuccess={() => setCreateLedgerModalVisible(false)}
        />
        <JoinLedgerModal
          visible={joinLedgerModalVisible}
          onClose={() => setJoinLedgerModalVisible(false)}
          onSuccess={() => setJoinLedgerModalVisible(false)}
        />
        <PendingInviteModal
          visible={!!pendingInviteCode}
          inviteCode={pendingInviteCode}
          onConfirm={(code) => confirmPendingInvite()}
          onCancel={cancelPendingInvite}
        />
        <CloudBackendConfigModal
          visible={cloudBackendModalVisible}
          onClose={() => setCloudBackendModalVisible(false)}
        />
      </SafeAreaView>
    );
  }

  // 2. 主介面視圖
  return (
    <View style={[styles.container, { backgroundColor: colors.background.canvas }]}>
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background.canvas }]} edges={['left', 'right']}>
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={colors.background.card} translucent={true} />

      {/* 頂部導航列 (溫馨雙行品牌架構) */}
      <View style={[styles.topBar, { backgroundColor: colors.background.card, borderBottomColor: colors.border.default }]}>
        <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
          {/* 第一行：純品牌 Slogan 緩衝列 */}
          <View style={styles.topBarSubtitleRow}>
            <Text style={[styles.ledgerSubtitle, { color: colors.text.muted }]} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.15}>
              💖 甜心小管家 · 一起守護家的日常
            </Text>
          </View>

          {/* 第二行：帳本主標題 (點擊自帶下拉切換) + 權限安全開關 */}
          <View style={styles.topBarTitleRow}>
            <TouchableOpacity
              style={styles.ledgerTitleClickable}
              onPress={() => setSwitchLedgerModalVisible(true)}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            >
              <Text style={[styles.ledgerTitle, { color: colors.text.primary }]} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.15}>
                {isDemoLedger ? currentLedger.name.replace(/\s*\(SWEETHOME\)/i, '') : currentLedger.name}
              </Text>
              <Text style={[styles.ledgerDropdownArrow, { color: colors.text.secondary }]}>▾</Text>
              {hasOtherUnread && <View style={styles.ledgerDropdownRedDot} />}
            </TouchableOpacity>

            {Boolean(currentLedger.is_read_only) && (
              <View style={[styles.topBarReadOnlyBadge, { backgroundColor: colors.background.cardSubtle }]}>
                <Text style={[styles.topBarReadOnlyBadgeText, { color: colors.text.secondary }]}>🔒 唯讀</Text>
              </View>
            )}

            {/* 全域安全模式開關 (管理員專屬) */}
            {realIsOwner && (
              isAdminMode ? (
                <TouchableOpacity
                  style={[styles.ownerTopBadge, { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder }]}
                  onPress={handleSwitchToDailyMemberMode}
                  activeOpacity={0.7}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                >
                  <Text style={[styles.ownerTopBadgeText, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.15} numberOfLines={1}>
                    {isCompactTopBar ? '👑 管理' : '👑 管理員模式'}
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[styles.dailyModeTopBadge, { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default }]}
                  onPress={handleSwitchToAdminMode}
                  activeOpacity={0.7}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                >
                  <Text style={[styles.dailyModeTopBadgeText, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.15} numberOfLines={1}>
                    {isCompactTopBar ? '🛡️ 日常' : '🛡️ 日常模式'}
                  </Text>
                </TouchableOpacity>
              )
            )}
          </View>
        </View>

        {/* 右側操作按鈕群組 (精減短版) */}
        <View style={styles.topBarRightActions}>
          <TouchableOpacity
            style={[
              styles.themeToggleBtn,
              {
                backgroundColor: colors.background.cardSubtle,
                borderColor: colors.border.default,
              },
            ]}
            onPress={toggleTheme}
            onLongPress={() => setAppearanceModalVisible(true)}
            delayLongPress={350}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            accessibilityLabel="切換明暗模式，長按開啟佈景主題設定"
          >
            <Text style={styles.themeToggleBtnIcon}>
              {themeMode === 'light' ? '☀️' : themeMode === 'dark' ? '🌙' : '🌓'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.syncBadge,
              showDemoUi
                ? {
                    backgroundColor: demoColors.badgeBg,
                    borderColor: demoColors.badgeBorder,
                  }
                : pendingOfflineCount > 0
                ? styles.syncOfflinePending
                : isCloudSynced
                ? styles.syncOnline
                : styles.syncLocal,
              isDark && !showDemoUi && {
                backgroundColor:
                  pendingOfflineCount > 0
                    ? 'rgba(239, 68, 68, 0.15)'
                    : isCloudSynced
                    ? 'rgba(16, 185, 129, 0.15)'
                    : 'rgba(245, 158, 11, 0.15)',
                borderColor:
                  pendingOfflineCount > 0
                    ? 'rgba(239, 68, 68, 0.35)'
                    : isCloudSynced
                    ? 'rgba(16, 185, 129, 0.35)'
                    : 'rgba(245, 158, 11, 0.35)',
              },
            ]}
            onPress={async () => {
              if (isDemoLedger) {
                showAlert(
                  '🎮 本機體驗中',
                  '您目前正在「SWEETHOME 展示帳本」！\n\n所有新增、修改與對獎操作均保留在您的這支手機上試玩，不會同步到雲端或影響他人，請放心隨意體驗！'
                );
                return;
              }
              if (pendingOfflineCount > 0) {
                await processOfflineQueue();
              }
              handleRefresh();
            }}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          >
            <Text style={styles.syncDot}>
              {showDemoUi
                ? '🎮'
                : historySyncProgress || isRefreshing || isProcessingQueue
                ? '🔄'
                : pendingOfflineCount > 0
                ? '📴'
                : isCloudSynced
                ? '🟢'
                : '🟡'}
            </Text>
            <Text
              style={[
                styles.syncText,
                showDemoUi && { color: demoColors.badgeText, fontWeight: '700' },
                !showDemoUi && pendingOfflineCount > 0 && { color: isDark ? '#FCA5A5' : '#B91C1C' },
                !showDemoUi && isDark && pendingOfflineCount === 0 && { color: colors.text.secondary },
              ]}
              maxFontSizeMultiplier={1.2}
            >
              {showDemoUi
                ? '體驗'
                : historySyncProgress || isRefreshing || isProcessingQueue
                ? '同步中'
                : pendingOfflineCount > 0
                ? `${pendingOfflineCount}筆`
                : isCloudSynced
                ? '同步'
                : '快取'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 角色預覽模式橫幅 */}
      {isPreviewMode && previewMember && (
        <View
          style={[
            styles.previewModeBanner,
            isDark && {
              backgroundColor: 'rgba(245, 158, 11, 0.16)',
              borderColor: 'rgba(245, 158, 11, 0.4)',
            },
          ]}
        >
          <View style={styles.previewModeBannerTitleGroup}>
            <Text style={styles.previewModeBannerIcon}>👀</Text>
            <Text
              style={[
                styles.previewModeBannerTitle,
                isDark && { color: '#FDE68A' },
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {`預覽：${previewMember.display_name}・一般成員視角`}
            </Text>
          </View>
          <TouchableOpacity
            style={[
              styles.exitPreviewBtn,
              isDark && { backgroundColor: '#B45309' },
            ]}
            activeOpacity={0.8}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            onPress={() => {
              exitMemberPreview();
              showAlert('已結束預覽', '已安全恢復為管理員身分！');
            }}
          >
            <Text style={styles.exitPreviewBtnText}>✕ 結束</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* 主頁籤內容 */}
      <View style={{ flex: 1, position: 'relative' }}>
        {/* 🎮 體驗帳本專屬新手任務探索橫幅 */}
        {showDemoUi && (
          <DemoQuestBanner
            isDark={isDark}
            activeTab={activeTab}
            currentUser={currentUser}
            members={members}
            isInputModalOpen={
              modalVisible ||
              editMemberModalVisible ||
              invoiceLotteryModalVisible ||
              recurringModalVisible ||
              reconcileModalVisible ||
              createLedgerModalVisible ||
              appearanceModalVisible ||
              demoRecycleBinModalVisible ||
              !!editingTransaction ||
              !!completingMemo
            }
            completedQuestIdsOverride={completedDemoQuestIds}
            onMarkQuestCompleted={handleMarkQuestCompleted}
            onSwitchMember={async (m) => {
              const res = await switchCurrentUser(m);
              if (res.success) {
                showAlert(
                  `👀 已切換為「${m.display_name}」視角！`,
                  `・首頁記帳付款人已預設帶入「${m.display_name}」\n・支付卡片與扣繳帳單已自動對齊\n\n💡 提醒：在真實家庭中每位家人各自使用獨立手機，無法跨成員切換，個人隱私 100% 受保護！`
                );
              } else {
                showAlert('切換失敗', res.message || '無法切換身分');
              }
            }}
            onEditName={() => handleStartEditMember(currentUser)}
            onOpenAppearance={() => setAppearanceModalVisible(true)}
            onAddExpense={() => {
              setModalMode('expense');
              setModalRecipientId(undefined);
              setModalAutoOpenScanner(false);
              setModalVisible(true);
            }}
            onOpenLottery={() => {
              setInvoiceLotteryTargetPeriod(getLatestDrawnPeriodKey().periodKey);
              setInvoiceLotteryModalVisible(true);
            }}
            onOpenBills={() => {
              setRecurringModalScope('all');
              setRecurringModalInitialTab('pending');
              setRecurringModalVisible(true);
            }}
            onOpenReconciliation={() => openReconcileModalForCurrentFilter('credit_card')}
            onOpenMemos={() => {
              setLifeSubTab('todo');
              setActiveTab('life');
            }}
            onOpenRelayMemo={() => {
              setLifeFocusMemoId('ee400000-0000-4000-8000-000000000036');
              setLifeSubTab('todo');
              setActiveTab('life');
            }}
            onOpenPublicMemo={() => {
              setModalMode('memo');
              setModalDefaultDemoPublicMemo(true);
              setModalDefaultNote('[💌 訪客留言] ');
              setModalRecipientId(undefined);
              setModalAutoOpenScanner(false);
              setModalVisible(true);
            }}
            onOpenTimetable={() => {
              setLifeSubTab('weekly');
              setActiveTab('life');
            }}
            onOpenRecurringMemo={() => {
              setLifeFocusMemoId(SWEETHOME_WEEKLY_RECURRING_MEMO_ID);
              setLifeSubTab('todo');
              setActiveTab('life');
            }}
            onOpenRecycleBin={() => setDemoRecycleBinModalVisible(true)}
            onCreateLedger={() => setCreateLedgerModalVisible(true)}
            onResetDemo={() => {
              setCompletedDemoQuestIds([]);
              resetDemoLedger();
            }}
          />
        )}

        {activeTab === 'transactions' && (
          <TransactionsScreen
            scrollRef={transactionsScrollRef}
            initialScrollY={transactionsScrollYRef.current}
            onScrollYChange={(y) => {
              transactionsScrollYRef.current = y;
            }}
            savedFilterKey={transactionsPaginationRef.current.filterKey}
            initialDisplayCount={transactionsPaginationRef.current.count}
            onDisplayCountChange={(fk, count) => {
              transactionsPaginationRef.current = { filterKey: fk, count };
            }}
            filterMonth={filterMonth}
            setFilterMonth={setFilterMonth}
            filterMemberId={filterMemberId}
            setFilterMemberId={setFilterMemberId}
            onOpenModal={(mode, recipientId, transferOptions) => {
              setModalMode(mode);
              setModalRecipientId(recipientId);
              setModalTransferMemberId(transferOptions?.targetMemberId);
              setModalTransferCategory(transferOptions?.preferredCategory);
              setModalVisible(true);
            }}
            onOpenEditTransaction={(tx) => setEditingTransaction(tx)}
            onOpenMemoCompletion={handleOpenMemoCompletion}
            onOpenBudgetManageModal={(tab) => {
              setBudgetManageModalTab(tab || 'family');
              setBudgetManageModalVisible(true);
            }}
            onOpenAccountsManageModal={(scope, initialTab, targetMemberId) => {
              setAccountsManageModalScope(scope || 'all');
              setAccountsManageModalInitialTab(initialTab);
              setAccountsManageModalTargetMemberId(targetMemberId);
              setAccountsManageModalVisible(true);
            }}
            onOpenRecurringModal={(scope, targetMemberId, initialTab) => {
              setRecurringModalScope(scope);
              setRecurringModalTargetMemberId(targetMemberId);
              setRecurringModalInitialTab(initialTab === 'pending' ? 'pending' : 'rules');
              setRecurringModalVisible(true);
            }}
            onOpenMemoTodoModal={(focusMemoId?: string) => {
              if (typeof focusMemoId === 'string' && focusMemoId.trim()) {
                setLifeFocusMemoId(focusMemoId);
              } else {
                setLifeFocusMemoId(null);
              }
              setLifeSubTab('todo');
              setActiveTab('life');
            }}
            onOpenTimetableModal={() => {
              setLifeSubTab('calendar');
              setActiveTab('life');
            }}
            onOpenInvoiceLotteryModal={() => {
              setInvoiceLotteryTargetPeriod(undefined);
              setInvoiceLotteryModalVisible(true);
            }}
            onOpenCloudInvoiceModal={() => setCloudInvoiceModalVisible(true)}
            onOpenDuplicateMergeModal={() => {
              setDuplicateMergeInitialScope('recent');
              setDuplicateMergeInitialScrollY(0);
              setDuplicateMergeModalVisible(true);
            }}
            onOpenReconcileModal={openReconcileModalForCurrentFilter}
            onOpenExportModal={(tab) => {
              setExportModalTab(tab);
              setExportModalVisible(true);
            }}
            onViewImage={handleViewImage}
            onOpenFilterModal={(type) => setFilterModalType(type)}
            cloudSyncViewMode={cloudSyncViewMode}
            setCloudSyncViewMode={setCloudSyncViewMode}
            cloudSyncTypeFilter={cloudSyncTypeFilter}
            setCloudSyncTypeFilter={setCloudSyncTypeFilter}
            searchQuery={txSearchQuery}
            setSearchQuery={setTxSearchQuery}
            transactionTypeFilter={txTypeFilter}
            setTransactionTypeFilter={setTxTypeFilter}
          />
        )}

        {activeTab === 'life' && (
          <LifeScreen
            activeSubTab={lifeSubTab}
            onChangeSubTab={setLifeSubTab}
            focusMemoId={lifeFocusMemoId}
            onClearFocusMemoId={() => setLifeFocusMemoId(null)}
            isCovered={Boolean(modalVisible || editingTransaction || completingMemo)}
            onEditMemo={(tx) => setEditingTransaction(tx)}
            onAddMemo={(options) => {
              setModalDefaultPayerId(options?.defaultPayerId);
              setModalDefaultNote(options?.defaultNote);
              setModalDefaultReminderDate(options?.defaultReminderDate);
              setModalDefaultMerchant(undefined);
              setModalLinkedMemoId(undefined);
              setModalLinkedCompletionNote(undefined);
              setModalResetKey(prev => prev + 1);
              setModalMode('memo');
              setModalRecipientId(undefined);
              setModalVisible(true);
            }}
            onCompleteMemo={handleOpenMemoCompletion}
            onQuickAddExpense={({ payerId, note, merchant }) => {
              setModalDefaultPayerId(payerId);
              setModalDefaultNote(note);
              setModalDefaultReminderDate(undefined);
              setModalDefaultMerchant(merchant);
              setModalLinkedMemoId(undefined);
              setModalLinkedCompletionNote(undefined);
              setModalResetKey(prev => prev + 1);
              setModalMode('expense');
              setModalRecipientId(undefined);
              setModalVisible(true);
            }}
            onOpenTimetableSettings={(initialTimetableId) => {
              setTimetableModalInitialId(initialTimetableId);
              setTimetableModalVisible(true);
            }}
            autoOpenPosterRequest={lifeAutoOpenPosterRequest}
            onConsumeAutoOpenPoster={() => setLifeAutoOpenPosterRequest(null)}
            autoSelectCalendarMemberRequest={lifeAutoSelectCalendarMemberRequest}
            onConsumeAutoSelectCalendarMember={() => setLifeAutoSelectCalendarMemberRequest(null)}
            onPosterClose={clearQuickLaunchDirectModal}
            onPosterHardwareBackClose={() => triggerQuickLaunchHardwareBackExit('timetable')}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsScreen
            analyticsMonth={analyticsMonth}
            setAnalyticsMonth={setAnalyticsMonth}
            onOpenMonthPicker={() => setMonthPickerVisible(true)}
          />
        )}

        {activeTab === 'bills' && (
          <BillsScreen
            onOpenAccountsManageModal={(scope, initialTab) => {
              setAccountsManageModalScope(scope || 'my');
              setAccountsManageModalInitialTab(initialTab);
              setAccountsManageModalTargetMemberId(undefined);
              setAccountsManageModalVisible(true);
            }}
            onOpenPaymentMethodsModal={() => setPaymentMethodsModalVisible(true)}
            onOpenCategoryModal={() => setCategoryModalVisible(true)}
            onOpenRecurringModal={(scope, targetMemberId, initialTab) => {
              setRecurringModalScope(scope);
              setRecurringModalTargetMemberId(targetMemberId);
              setRecurringModalInitialTab(initialTab === 'pending' ? 'pending' : 'rules');
              setRecurringModalVisible(true);
            }}
            onOpenReconcileModal={openReconcileModalForCurrentFilter}
          />
        )}

        {activeTab === 'family' && (
          <FamilySettingsScreen
            onOpenModal={(mode, recipientId) => {
              setModalMode(mode);
              setModalRecipientId(recipientId);
              setModalAutoOpenScanner(false);
              setModalVisible(true);
            }}
            onTriggerQuickAction={dispatchQuickAction}
            onOpenAddMemberModal={() => {
              if (isDemoLedger) {
                showAlert(
                  '🔒 管理員專屬功能',
                  '在甜心小管家裡，只有「家庭創建者（管理員）」可以邀請或管理家庭成員，確保家庭財務資料不被誤刪或外洩。\n\n當您建立自己的正式帳本時，您就是最高管理員喔！'
                );
                return;
              }
              setAddMemberModalVisible(true);
            }}
            onOpenEditMemberModal={handleStartEditMember}
            onOpenClaimAdminModal={() => setClaimAdminModalVisible(true)}
            onOpenEditLedgerModal={() => setEditLedgerModalVisible(true)}
            onOpenCustomCodeModal={() => {
              if (isDemoLedger) {
                showAlert(
                  '🔒 管理員專屬功能',
                  '在正式帳本中，家長管理員可以自訂家庭專屬的英文邀請代碼（例如 SWEETHOME、MYFAMILY）。\n\n建立屬於您自己的家庭帳本時，就能自由設定囉！'
                );
                return;
              }
              setCustomCodeModalVisible(true);
            }}
            onOpenChangePinModal={() => {
              if (isDemoLedger) {
                showAlert(
                  '🔒 管理員專屬功能',
                  '管理員 4 位數安全 PIN 碼用於保護預算修改與敏感操作。在示範帳本中鎖定保護。\n\n建立正式帳本時即可自行設定專屬 PIN 碼！'
                );
                return;
              }
              setChangePinModalVisible(true);
            }}
            onOpenSwitchLedgerModal={() => setSwitchLedgerModalVisible(true)}
            onOpenBudgetManageModal={() => {
              setBudgetManageModalTab('family');
              setBudgetManageModalVisible(true);
            }}
            onOpenExportModal={(tab) => {
              setExportModalTab(tab);
              setExportModalVisible(true);
            }}
            onOpenCloudLedgerManager={() => setCloudLedgerManagerVisible(true)}
            onOpenProductGuideModal={() => setProductGuideModalVisible(true)}
            onOpenChangelogModal={() => setChangelogModalVisible(true)}
            onOpenAdminModeModal={() => setAdminModeModalVisible(true)}
            onOpenAppearanceModal={() => setAppearanceModalVisible(true)}
            onCheckForUpdates={handleCheckForUpdates}
            isCheckingUpdate={isCheckingUpdate}
            onOpenCloudInvoiceModal={() => setCloudInvoiceModalVisible(true)}
            dismissSheetSignal={settingsDismissSignal}
            onOpenTimetableModal={() => {
              setTimetableModalInitialId(undefined);
              setTimetableModalVisible(true);
            }}
            onTriggerLiveToastDemo={() => {
              triggerLiveToast({
                id: `demo-${Date.now()}`,
                type: 'insert',
                actorName: '媽媽',
                avatar: '👩',
                title: '🎉 媽媽 剛記了一筆！',
                message: '🛒 全聯生鮮超市 -NT$ 680 (鮮乳、有機蛋)',
                amount: 680,
                createdAt: Date.now(),
              });
            }}
          />
        )}

        {/* 浮動記帳按鈕 (FAB) - 僅在「明細」分頁顯示 */}
        {activeTab === 'transactions' && (
          Boolean(currentLedger.is_read_only) ? (
            <TouchableOpacity
              style={[styles.fab, { backgroundColor: '#64748B' }]}
              onPress={() => {
                showAlert(
                  '🔒 唯讀帳本保護中',
                  `「${currentLedger.name}」已開啟唯讀封存保護，無法新增記帳。\n若需異動，管理員可至「切換帳本」解除唯讀鎖定。`
                );
              }}
            >
              <Text style={styles.fabText}>🔒</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.fab, { backgroundColor: colors.brand.primary, shadowColor: colors.brand.primary }]}
              onPress={() => {
                setModalMode('expense');
                setModalRecipientId(undefined);
                setModalVisible(true);
              }}
            >
              <Text style={[styles.fabText, { color: colors.brand.onPrimary }]}>＋</Text>
            </TouchableOpacity>
          )
        )}
      </View>

      {/* 🌟 SWEETHOME 體驗帳本專屬轉換橫幅 */}
      {showDemoUi && (
        <View
          style={[
            styles.demoBottomBar,
            isDark && styles.demoBottomBarDark,
            {
              backgroundColor: demoColors.bannerBg,
              borderTopColor: demoColors.bannerBorder,
              borderTopWidth: 1.5,
            },
          ]}
        >
          <Text
            style={[
              styles.demoBottomBarText,
              isDark && styles.demoBottomBarTextDark,
              { color: demoColors.accentText },
            ]}
          >
            🌟 正在體驗 SWEETHOME 展示帳本
          </Text>
          <TouchableOpacity
            style={[styles.demoBottomBarBtn, { backgroundColor: demoColors.accent }]}
            onPress={() => setCreateLedgerModalVisible(true)}
            activeOpacity={0.8}
          >
            <Text style={[styles.demoBottomBarBtnText, { color: demoColors.onAccent }]}>
              ＋ 建立我的專屬帳本
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* 底部導航頁籤（依日常使用頻率：明細 → 生活 → 統計 → 帳單 → 設定） */}
      <View
        style={[
          styles.bottomNav,
          {
            backgroundColor: colors.background.card,
            borderTopColor: colors.border.default,
            paddingBottom: bottomNavPaddingBottom,
          },
        ]}
      >
        <TouchableOpacity
          style={[styles.navItem, activeTab === 'transactions' && { borderTopColor: colors.brand.primary }]}
          onPress={() => {
            clearQuickLaunchDirectModal();
            if (activeTab === 'transactions') {
              transactionsScrollYRef.current = 0;
              transactionsScrollRef.current?.scrollTo({ y: 0, animated: true });
            } else {
              setActiveTab('transactions');
            }
          }}
        >
          <Text style={styles.navIcon}>📝</Text>
          <Text
            style={[styles.navText, activeTab === 'transactions' && styles.navTextActive, { color: activeTab === 'transactions' ? colors.brand.primaryText : colors.text.muted }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.12}
          >
            明細
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'life' && { borderTopColor: colors.brand.primary }]}
          onPress={() => {
            clearQuickLaunchDirectModal();
            setActiveTab('life');
          }}
        >
          <View style={{ position: 'relative' }}>
            <Text style={styles.navIcon}>🗓️</Text>
            {lifeTabBadgeCount > 0 && <View style={styles.navBadgeDot} />}
          </View>
          <Text
            style={[styles.navText, activeTab === 'life' && styles.navTextActive, { color: activeTab === 'life' ? colors.brand.primaryText : colors.text.muted }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.12}
          >
            生活
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'analytics' && { borderTopColor: colors.brand.primary }]}
          onPress={() => {
            clearQuickLaunchDirectModal();
            setActiveTab('analytics');
          }}
        >
          <Text style={styles.navIcon}>📊</Text>
          <Text
            style={[styles.navText, activeTab === 'analytics' && styles.navTextActive, { color: activeTab === 'analytics' ? colors.brand.primaryText : colors.text.muted }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.12}
          >
            統計
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'bills' && { borderTopColor: colors.brand.primary }]}
          onPress={() => {
            clearQuickLaunchDirectModal();
            setActiveTab('bills');
          }}
        >
          <View style={{ position: 'relative' }}>
            <Text style={styles.navIcon}>💳</Text>
            {pendingRecurringBillsCount > 0 && <View style={styles.navBadgeDot} />}
          </View>
          <Text
            style={[styles.navText, activeTab === 'bills' && styles.navTextActive, { color: activeTab === 'bills' ? colors.brand.primaryText : colors.text.muted }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.12}
          >
            帳單
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'family' && { borderTopColor: colors.brand.primary }]}
          onPress={() => {
            clearQuickLaunchDirectModal();
            setActiveTab('family');
          }}
        >
          <Text style={styles.navIcon}>⚙️</Text>
          <Text
            style={[styles.navText, activeTab === 'family' && styles.navTextActive, { color: activeTab === 'family' ? colors.brand.primaryText : colors.text.muted }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.12}
          >
            設定
          </Text>
        </TouchableOpacity>
      </View>

      {/* 全域彈窗調度 */}
      <AddTransactionModal
        key={`add-tx-modal-${modalResetKey}`}
        visible={modalVisible}
        initialMode={modalMode}
        defaultRecipientId={modalRecipientId}
        defaultPayerId={modalDefaultPayerId}
        defaultNote={modalDefaultNote}
        defaultReminderDate={modalDefaultReminderDate}
        defaultAmount={modalDefaultAmount}
        defaultMerchant={modalDefaultMerchant}
        linkedMemoId={modalLinkedMemoId}
        linkedCompletionNote={modalLinkedCompletionNote}
        autoOpenScanner={modalAutoOpenScanner}
        onClearAutoOpenScanner={() => setModalAutoOpenScanner(false)}
        resetKey={modalResetKey}
        defaultDemoPublicMemo={modalDefaultDemoPublicMemo}
        defaultTransferMemberId={modalTransferMemberId}
        defaultTransferCategory={modalTransferCategory}
        onSuccess={() => {
          clearQuickLaunchDirectModal();
          if (isDemoLedger) {
            handleMarkQuestCompleted('quest_public_memo');
          }
          setCompletingMemo(null);
          setCompletionTempNote('');
          setCompletionTempCompleter('');
          setModalDefaultPayerId(undefined);
          setModalDefaultNote(undefined);
          setModalDefaultReminderDate(undefined);
          setModalDefaultAmount(undefined);
          setModalDefaultMerchant(undefined);
          setModalDefaultDemoPublicMemo(false);
          setModalTransferMemberId(undefined);
          setModalTransferCategory(undefined);
        }}
        onClose={() => {
          clearQuickLaunchDirectModal();
          setModalVisible(false);
          setModalRecipientId(undefined);
          setModalDefaultPayerId(undefined);
          setModalDefaultNote(undefined);
          setModalDefaultReminderDate(undefined);
          setModalDefaultAmount(undefined);
          setModalDefaultMerchant(undefined);
          setModalLinkedMemoId(undefined);
          setModalLinkedCompletionNote(undefined);
          setModalAutoOpenScanner(false);
          setModalDefaultDemoPublicMemo(false);
          setModalTransferMemberId(undefined);
          setModalTransferCategory(undefined);
        }}
        onHardwareBackClose={() => {
          setModalVisible(false);
          setModalRecipientId(undefined);
          setModalDefaultPayerId(undefined);
          setModalDefaultNote(undefined);
          setModalDefaultReminderDate(undefined);
          setModalDefaultAmount(undefined);
          setModalDefaultMerchant(undefined);
          setModalLinkedMemoId(undefined);
          setModalLinkedCompletionNote(undefined);
          setModalAutoOpenScanner(false);
          setModalDefaultDemoPublicMemo(false);
          setModalTransferMemberId(undefined);
          setModalTransferCategory(undefined);
          triggerQuickLaunchHardwareBackExit('tx');
        }}
      />

      <EditTransactionModal
        key={editingTransaction?.id || 'edit-tx-modal'}
        visible={!!editingTransaction}
        transaction={editingTransaction}
        onClose={() => {
          setEditingTransaction(null);
          if (returnToInvoiceLotteryRef.current) {
            returnToInvoiceLotteryRef.current = false;
            setInvoiceLotteryModalVisible(true);
          } else if (returnToCloudInvoiceSyncRef.current) {
            returnToCloudInvoiceSyncRef.current = false;
            setCloudInvoiceModalVisible(true);
          } else if (returnToDuplicateMergeRef.current) {
            returnToDuplicateMergeRef.current = false;
            setDuplicateMergeModalVisible(true);
          }
        }}
        onLinkExpense={(memoTx) => {
          setEditingTransaction(null);
          setModalMode('expense');
          setModalLinkedMemoId(memoTx.id);
          setModalDefaultPayerId(memoTx.completed_by || currentUser?.id);
          const memoData = parseMemoNote(memoTx.note);
          const groupSummary = computeGroupOrderSummary(memoTx.note || '', memoData.title);
          const settleStats = getGroupOrderSettlementStats(groupSummary);
          if (settleStats.hasEffectiveAmount && settleStats.effectiveAmount > 0) {
            setModalDefaultAmount(String(settleStats.effectiveAmount));
          } else if (groupSummary.hasAmount && groupSummary.totalAmount > 0) {
            setModalDefaultAmount(String(groupSummary.totalAmount));
          } else {
            setModalDefaultAmount(undefined);
          }
          if (
            groupSummary.storeName &&
            groupSummary.storeName !== '點餐店家' &&
            groupSummary.storeName !== '採買賣場' &&
            groupSummary.storeName !== '網購包裹' &&
            groupSummary.storeName !== '家庭任務' &&
            groupSummary.storeName !== '家庭決策'
          ) {
            setModalDefaultMerchant(groupSummary.storeName);
          } else {
            setModalDefaultMerchant(undefined);
          }
          setModalDefaultNote(generateGroupOrderSettlementNote(groupSummary, memoData.title));
          setModalLinkedCompletionNote(memoTx.completion_note);
          setModalVisible(true);
        }}
        onOpenLinkedExpense={(expenseTx) => {
          setEditingTransaction(expenseTx);
        }}
      />

      <MemoCompletionModal
        visible={!!completingMemo && !modalVisible}
        memo={completingMemo}
        initialNote={completionTempNote}
        initialCompleterId={completionTempCompleter}
        onClose={() => {
          setCompletingMemo(null);
          setCompletionTempNote('');
          setCompletionTempCompleter('');
        }}
        onCompleteOnly={handleCompleteMemoOnly}
        onLinkExpense={handleLinkExpenseFromCompletion}
        onSkipPeriod={handleSkipMemoPeriod}
        onStopRecurring={handleStopRecurringMemo}
      />

      <CategoryManageModal
        visible={categoryModalVisible}
        onClose={() => setCategoryModalVisible(false)}
      />

      <InvoiceLotteryModal
        visible={invoiceLotteryModalVisible}
        initialPeriodKey={invoiceLotteryTargetPeriod}
        onClose={() => {
          returnToInvoiceLotteryRef.current = false;
          setInvoiceLotteryModalVisible(false);
          setInvoiceLotteryTargetPeriod(undefined);
        }}
        onSelectTransaction={(tx) => {
          returnToInvoiceLotteryRef.current = true;
          setInvoiceLotteryModalVisible(false);
          setInvoiceLotteryTargetPeriod(undefined);
          setEditingTransaction(tx);
        }}
        onOpenCloudInvoiceSync={() => {
          setInvoiceLotteryModalVisible(false);
          setCloudInvoiceModalVisible(true);
        }}
        onOpenMobileBarcode={() => {
          returnToCloudSyncAfterBarcodeRef.current = false;
          returnToAccountsAfterBarcodeRef.current = false;
          setInvoiceLotteryModalVisible(false);
          setMobileBarcodeInitialCode(undefined);
          setMobileBarcodeModalVisible(true);
        }}
      />

      <CloudInvoiceSyncModal
        visible={cloudInvoiceModalVisible}
        onClose={() => {
          returnToCloudInvoiceSyncRef.current = false;
          returnToCloudSyncAfterAccountsRef.current = false;
          setCloudInvoiceModalVisible(false);
        }}
        onSelectTransaction={(tx) => {
          returnToCloudInvoiceSyncRef.current = true;
          setCloudInvoiceModalVisible(false);
          setEditingTransaction(tx);
        }}
        onOpenMobileBarcode={(code) => {
          returnToCloudSyncAfterBarcodeRef.current = true;
          returnToAccountsAfterBarcodeRef.current = false;
          setCloudInvoiceModalVisible(false);
          setMobileBarcodeInitialCode(code);
          setMobileBarcodeModalVisible(true);
        }}
        onOpenManageAccounts={(initialTab = 'carrier') => {
          returnToCloudSyncAfterAccountsRef.current = true;
          setCloudInvoiceModalVisible(false);
          setAccountsManageModalScope((isOwner || isAdminMode) ? 'all' : 'my');
          setAccountsManageModalInitialTab(initialTab);
          setAccountsManageModalTargetMemberId(undefined);
          setAccountsManageModalVisible(true);
        }}
        onOpenAllCloudSyncedInLedger={(initialFilter, options) => {
          returnToCloudInvoiceSyncRef.current = false;
          returnToCloudSyncAfterAccountsRef.current = false;
          returnToInvoiceLotteryRef.current = false;
          returnToDuplicateMergeRef.current = false;
          setCloudInvoiceModalVisible(false);
          setInvoiceLotteryModalVisible(false);
          setDuplicateMergeModalVisible(false);
          setDuplicateMergeInitialScrollY(0);
          setInvoiceLotteryTargetPeriod(undefined);
          setActiveTab('transactions');
          setFilterMonth('all');
          setFilterMemberId(options?.memberId || 'all');
          setCloudSyncTypeFilter(initialFilter || 'all');
          setCloudSyncViewMode(options?.viewMode || 'all');
        }}
      />

      <DuplicateInvoiceMergeModal
        visible={duplicateMergeModalVisible}
        initialScanScope={duplicateMergeInitialScope}
        initialScrollY={duplicateMergeInitialScrollY}
        onClose={() => {
          returnToDuplicateMergeRef.current = false;
          setDuplicateMergeInitialScrollY(0);
          setDuplicateMergeModalVisible(false);
        }}
        onOpenEditTransaction={(tx, currentScope, currentScrollY) => {
          returnToDuplicateMergeRef.current = true;
          setDuplicateMergeInitialScope(currentScope || 'recent');
          setDuplicateMergeInitialScrollY(Math.max(0, currentScrollY || 0));
          setDuplicateMergeModalVisible(false);
          setEditingTransaction(tx);
        }}
      />

      <MobileBarcodeModal
        visible={mobileBarcodeModalVisible}
        initialBarcode={mobileBarcodeInitialCode}
        onClose={() => {
          clearQuickLaunchDirectModal();
          setMobileBarcodeModalVisible(false);
          setMobileBarcodeInitialCode(undefined);
          if (returnToAccountsAfterBarcodeRef.current) {
            returnToAccountsAfterBarcodeRef.current = false;
            setAccountsManageModalVisible(true);
          } else if (returnToCloudSyncAfterBarcodeRef.current) {
            returnToCloudSyncAfterBarcodeRef.current = false;
            setCloudInvoiceModalVisible(true);
          }
        }}
        onHardwareBackClose={() => {
          setMobileBarcodeModalVisible(false);
          setMobileBarcodeInitialCode(undefined);
          if (returnToAccountsAfterBarcodeRef.current) {
            returnToAccountsAfterBarcodeRef.current = false;
            setAccountsManageModalVisible(true);
            clearQuickLaunchDirectModal();
            return;
          } else if (returnToCloudSyncAfterBarcodeRef.current) {
            returnToCloudSyncAfterBarcodeRef.current = false;
            setCloudInvoiceModalVisible(true);
            clearQuickLaunchDirectModal();
            return;
          }
          triggerQuickLaunchHardwareBackExit('barcode');
        }}
        onOpenManageBarcodes={() => {
          returnToCloudSyncAfterBarcodeRef.current = false;
          returnToAccountsAfterBarcodeRef.current = false;
          setMobileBarcodeModalVisible(false);
          setMobileBarcodeInitialCode(undefined);
          setAccountsManageModalScope((isOwner || isAdminMode) ? 'all' : 'my');
          setAccountsManageModalInitialTab('carrier');
          setAccountsManageModalTargetMemberId(undefined);
          setAccountsManageModalVisible(true);
        }}
      />

      <TransactionFilterModal
        visible={!!filterModalType}
        type={filterModalType}
        onClose={() => setFilterModalType(null)}
        selectedMonth={filterMonth}
        onSelectMonth={setFilterMonth}
        selectedMemberId={filterMemberId}
        onSelectMember={(mId) => {
          setFilterMemberId(mId);
          setHasManuallySelectedMember(true);
        }}
        availableMonths={availableMonths}
        availableYears={availableYears}
        members={members}
        currentUser={currentUser}
        transactions={transactions}
        getMemberById={getMemberById}
      />

      <MonthPickerModal
        visible={monthPickerVisible}
        onClose={() => setMonthPickerVisible(false)}
        selectedMonth={analyticsMonth}
        onSelectMonth={setAnalyticsMonth}
        availableMonths={availableMonths}
        availableYears={availableYears}
      />

      <CreditCardReconciliationModal
        visible={reconcileModalVisible}
        onClose={() => {
          clearQuickLaunchDirectModal();
          setReconcileModalVisible(false);
          setReconcileModalTargetMemberId(undefined);
        }}
        onHardwareBackClose={() => {
          setReconcileModalVisible(false);
          setReconcileModalTargetMemberId(undefined);
          triggerQuickLaunchHardwareBackExit('transit');
        }}
        onEditTransaction={tx => setEditingTransaction(tx)}
        initialAccountType={reconcileAccountType}
        initialAccountId={reconcileAccountId}
        scope={reconcileModalScope}
        targetMemberId={reconcileModalTargetMemberId}
        onOpenManageAccounts={handleSwitchReconcileToManageAccounts}
      />

      <PaymentAccountsManageModal
        visible={accountsManageModalVisible}
        onClose={() => {
          setAccountsManageModalVisible(false);
          setAccountsManageModalInitialTab(undefined);
          setAccountsManageModalTargetMemberId(undefined);
          if (returnToCloudSyncAfterAccountsRef.current) {
            returnToCloudSyncAfterAccountsRef.current = false;
            setCloudInvoiceModalVisible(true);
          }
        }}
        initialTab={accountsManageModalInitialTab}
        scope={accountsManageModalScope}
        targetMemberId={accountsManageModalTargetMemberId}
        onOpenReconcile={handleSwitchManageAccountsToReconcile}
        onOpenMobileBarcode={(code) => {
          returnToAccountsAfterBarcodeRef.current = true;
          setAccountsManageModalVisible(false);
          setMobileBarcodeInitialCode(code);
          setMobileBarcodeModalVisible(true);
        }}
      />

      <PaymentMethodsManageModal
        visible={paymentMethodsModalVisible}
        onClose={() => setPaymentMethodsModalVisible(false)}
      />

      <RecurringBillsManageModal
        visible={recurringModalVisible}
        initialTab={recurringModalInitialTab}
        onClose={() => {
          setRecurringModalVisible(false);
          setRecurringModalTargetMemberId(undefined);
        }}
        scope={recurringModalScope}
        targetMemberId={recurringModalTargetMemberId}
      />

      <BudgetManageModal
        visible={budgetManageModalVisible}
        initialTab={budgetManageModalTab}
        onClose={() => setBudgetManageModalVisible(false)}
      />

      <ProductGuideModal
        visible={productGuideModalVisible}
        onClose={() => setProductGuideModalVisible(false)}
      />

      <ChangelogModal
        visible={changelogModalVisible}
        onClose={() => setChangelogModalVisible(false)}
      />

      <CloudLedgerManagerModal
        visible={cloudLedgerManagerVisible}
        currentLedgerId={currentLedger.id}
        onClose={() => setCloudLedgerManagerVisible(false)}
      />

      <ImageViewerModal
        visible={imageViewerVisible}
        imageUrl={imageViewerUrl}
        title={imageViewerTitle}
        onClose={() => setImageViewerVisible(false)}
      />

      {/* 獨立模組化彈窗群 (src/components/modals) */}
      <CreateLedgerModal
        visible={createLedgerModalVisible}
        onClose={() => setCreateLedgerModalVisible(false)}
        onSuccess={() => setCreateLedgerModalVisible(false)}
      />

      <JoinLedgerModal
        visible={joinLedgerModalVisible}
        onClose={() => setJoinLedgerModalVisible(false)}
        onSuccess={() => setJoinLedgerModalVisible(false)}
      />

      <SwitchLedgerModal
        visible={switchLedgerModalVisible}
        onClose={() => setSwitchLedgerModalVisible(false)}
        onOpenCreateLedger={() => {
          setSwitchLedgerModalVisible(false);
          setCreateLedgerModalVisible(true);
        }}
      />

      <PendingInviteModal
        visible={!!pendingInviteCode}
        inviteCode={pendingInviteCode}
        onConfirm={(code) => confirmPendingInvite()}
        onCancel={cancelPendingInvite}
      />

      <EditLedgerModal
        visible={editLedgerModalVisible}
        onClose={() => setEditLedgerModalVisible(false)}
      />

      <CustomCodeModal
        visible={customCodeModalVisible}
        onClose={() => setCustomCodeModalVisible(false)}
      />

      <ChangePinModal
        visible={changePinModalVisible}
        onClose={() => setChangePinModalVisible(false)}
      />

      <ClaimAdminModal
        visible={claimAdminModalVisible}
        onClose={() => setClaimAdminModalVisible(false)}
      />

      <AdminModeModal
        visible={adminModeModalVisible}
        onClose={() => setAdminModeModalVisible(false)}
      />

      <AddMemberModal
        visible={addMemberModalVisible}
        onClose={() => setAddMemberModalVisible(false)}
      />

      <EditMemberModal
        visible={editMemberModalVisible}
        memberId={editingMember?.id || null}
        onClose={() => {
          setEditMemberModalVisible(false);
          setEditingMember(null);
        }}
        onOpenClaimGoogle={() => {
          setClaimGoogleModalVisible(true);
        }}
        onOpenTransferDelete={(targetMember: Profile) => {
          setTransferDeleteTargetMember(targetMember);
          setTransferDeleteModalVisible(true);
        }}
      />

      <ClaimGoogleModal
        visible={claimGoogleModalVisible}
        onClose={() => {
          setClaimGoogleModalVisible(false);
          setClaimGoogleTargetMember(null);
        }}
      />

      <TransferDeleteModal
        visible={transferDeleteModalVisible}
        memberToDelete={transferDeleteTargetMember}
        onClose={() => {
          setTransferDeleteModalVisible(false);
          setTransferDeleteTargetMember(null);
        }}
      />

      <ExportBackupModal
        visible={exportModalVisible}
        initialTab={exportModalTab}
        onClose={() => setExportModalVisible(false)}
        onOpenClaimAdmin={() => {
          setExportModalVisible(false);
          setClaimAdminModalVisible(true);
        }}
      />

      {/* 🎨 佈景主題與外觀設定彈窗（支援長按頂部明暗鈕或從家庭設定開啟） */}
      <AppearanceThemeModal
        visible={appearanceModalVisible}
        onClose={() => setAppearanceModalVisible(false)}
      />

      {/* 🗑️ 示範帳本探索任務直達之交易回收桶彈窗 */}
      <DeletedTransactionsModal
        visible={demoRecycleBinModalVisible}
        onClose={() => setDemoRecycleBinModalVisible(false)}
        ledgerName={currentLedger?.name || '家庭公帳'}
        isReadOnly={Boolean(currentLedger?.is_read_only)}
        isAdminMode={isAdminMode}
        categories={categories}
        paymentMethods={paymentMethods}
        paymentAccounts={paymentAccounts}
        getMemberById={getMemberById}
        fetchDeletedTransactions={fetchDeletedTransactions}
        restoreDeletedTransaction={async (rec) => {
          const res = await restoreDeletedTransaction(rec);
          if (res.success && showDemoUi) handleMarkQuestCompleted('quest_recycle_bin');
          return res;
        }}
        purgeDeletedSnapshot={purgeDeletedSnapshot}
      />

      {/* 🔐 全域生物辨識 / PIN 碼安全防護鎖 */}
      <AppLockOverlay />
      </SafeAreaView>

      <FamilyTimetableModal
        visible={timetableModalVisible}
        isCovered={Boolean(modalVisible || editingTransaction)}
        initialTimetableId={timetableModalInitialId}
        onClose={() => {
          setTimetableModalVisible(false);
          setTimetableModalInitialId(undefined);
        }}
      />

      {/* App 內即時溫馨動態泡泡（置於覆蓋層之上） */}
      <LiveToastBanner toast={liveToast} onDismiss={dismissLiveToast} />
    </View>
  );
};

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: any) {
    console.error('[RootErrorBoundary] 補捉到未處理之錯誤:', error, info);
    hideNativeSplash();
  }

  handleRestart = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: '#0F172A',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 24,
            paddingTop: Platform.OS === 'android' ? Math.max(StatusBar.currentHeight || 0, 28) + 24 : 24,
          }}
        >
          <View style={{ backgroundColor: '#1E293B', borderRadius: 16, padding: 24, width: '100%', maxWidth: 400, alignItems: 'center', borderWidth: 1, borderColor: '#334155' }}>
            <RNText style={{ fontSize: 36, marginBottom: 12 }}>🛡️</RNText>
            <RNText style={{ fontSize: 18, fontWeight: '700', color: '#F8FAFC', marginBottom: 8, textAlign: 'center' }}>
              甜心小管家 安全啟動防護
            </RNText>
            <RNText style={{ fontSize: 13, color: '#94A3B8', marginBottom: 12, textAlign: 'center', lineHeight: 20 }}>
              應用程式偵測到載入異常，已自動啟動防護機制，點擊下方按鈕即可重新進入。
            </RNText>
            {Boolean(this.state.error?.message) && (
              <RNText style={{ fontSize: 11, color: '#F87171', marginBottom: 16, textAlign: 'center', backgroundColor: 'rgba(239, 68, 68, 0.1)', padding: 8, borderRadius: 8, width: '100%' }}>
                {this.state.error?.message}
              </RNText>
            )}
            <TouchableOpacity
              onPress={this.handleRestart}
              style={{ backgroundColor: '#6366F1', paddingVertical: 12, paddingHorizontal: 24, borderRadius: 10, width: '100%', alignItems: 'center' }}
            >
              <RNText style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '600' }}>點擊重新載入</RNText>
            </TouchableOpacity>
          </View>
        </View>
      );
    }
    return this.props.children;
  }
}

const AppBootGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isLoaded: isThemeLoaded, isDark, colors } = useTheme();
  const { isLoaded: isFontLoaded } = useFontSize();
  const { isLocalHydrated } = useLedger();
  const { isLoaded: isPrivacyLoaded } = usePrivacy();

  const [isQuickLaunch, setIsQuickLaunch] = useState<boolean>(
    () =>
      earlyInitialQuickLaunchDetected ||
      Boolean(earlyBufferedQuickActionUrl) ||
      Boolean(earlyBufferedQuickActionObj)
  );

  useEffect(() => {
    if (isQuickLaunch) return;
    const onDetected = () => setIsQuickLaunch(true);
    quickLaunchDetectedListeners.add(onDetected);
    if (Platform.OS !== 'web') {
      Linking.getInitialURL()
        .then((url) => {
          if (parseQuickActionUrlDetails(url)) {
            notifyEarlyQuickLaunchDetected();
          }
        })
        .catch(() => {});
    }
    return () => {
      quickLaunchDetectedListeners.delete(onDetected);
    };
  }, [isQuickLaunch]);

  const nativeSplashActive = useMemo(() => isNativeSplashAvailable(), []);
  const hasHiddenSplashRef = useRef<boolean>(false);
  const hasStartedFadeRef = useRef<boolean>(false);
  const handoffAtRef = useRef<number>(Date.now());

  const [handoffDone, setHandoffDone] = useState<boolean>(() => !nativeSplashActive);
  const [overlayVisible, setOverlayVisible] = useState<boolean>(true);
  const [isFadingOut, setIsFadingOut] = useState<boolean>(false);

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const textOpacity = useRef(new Animated.Value(0)).current;
  const textTranslateY = useRef(new Animated.Value(10)).current;

  const isBootReady = isThemeLoaded && isFontLoaded && isLocalHydrated && isPrivacyLoaded;
  const bootBgColor = nativeSplashActive
    ? (isDark ? '#0F172A' : '#FFF0F5')
    : colors.background.canvas;

  // 主題就緒且第一幀繪製後瞬切交棒，確保中央正圓與原生開機圖 1:1 接軌無重影
  useEffect(() => {
    if (!nativeSplashActive || !isThemeLoaded || hasHiddenSplashRef.current) return;
    const completeHandoff = () => {
      if (hasHiddenSplashRef.current) return;
      hasHiddenSplashRef.current = true;
      hideNativeSplash();
      handoffAtRef.current = Date.now();
      setHandoffDone(true);
    };

    let rafId: number | null = null;
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(completeHandoff);
    } else {
      completeHandoff();
    }
    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [nativeSplashActive, isThemeLoaded]);

  // 原生啟動圖 4 秒保底防呆
  useEffect(() => {
    if (!nativeSplashActive) return;
    const fallbackTimer = setTimeout(() => {
      if (!hasHiddenSplashRef.current) {
        hasHiddenSplashRef.current = true;
        hideNativeSplash();
        handoffAtRef.current = Date.now();
        setHandoffDone(true);
      }
    }, 4000);
    return () => clearTimeout(fallbackTimer);
  }, [nativeSplashActive]);

  // 交棒完成後，下方品牌標題與溫馨標語柔順上浮淡入，中央小豬圓圖保持原位不動（快啟模式略過）
  useEffect(() => {
    if (!handoffDone || isQuickLaunch) return;
    Animated.parallel([
      Animated.timing(textOpacity, {
        toValue: 1,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(textTranslateY, {
        toValue: 0,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [handoffDone, isQuickLaunch, textOpacity, textTranslateY]);

  // 自交棒完成起算停留時間；桌面小工具／捷徑快啟則 0ms 立即進入目標畫面
  useEffect(() => {
    if (!isBootReady || hasStartedFadeRef.current) return;
    if (isQuickLaunch) {
      if (!hasHiddenSplashRef.current) {
        hasHiddenSplashRef.current = true;
        hideNativeSplash();
      }
      hasStartedFadeRef.current = true;
      setOverlayVisible(false);
      return;
    }
    if (!handoffDone) return;
    const minHoldMs = 650;
    const fadeMs = 240;
    const elapsed = Date.now() - handoffAtRef.current;
    const remainingMs = Math.max(0, minHoldMs - elapsed);

    let safetyTimer: ReturnType<typeof setTimeout> | null = null;
    const holdTimer = setTimeout(() => {
      if (hasStartedFadeRef.current) return;
      hasStartedFadeRef.current = true;
      setIsFadingOut(true);

      safetyTimer = setTimeout(() => {
        setOverlayVisible(false);
      }, fadeMs + 150);

      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: fadeMs,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(() => {
        if (safetyTimer) clearTimeout(safetyTimer);
        setOverlayVisible(false);
      });
    }, remainingMs);

    return () => {
      clearTimeout(holdTimer);
      if (safetyTimer) clearTimeout(safetyTimer);
    };
  }, [isBootReady, handoffDone, isQuickLaunch, overlayOpacity]);

  return (
    <View style={styles.container}>
      {isBootReady ? children : null}
      {overlayVisible && (
        <Animated.View
          pointerEvents={isFadingOut ? 'none' : 'auto'}
          style={[
            styles.bootOverlay,
            {
              backgroundColor: bootBgColor,
              opacity: overlayOpacity,
            },
          ]}
        >
          <StatusBar
            barStyle={isDark ? 'light-content' : 'dark-content'}
            backgroundColor={bootBgColor}
            translucent={true}
          />
          {/* 1:1 還原 Android 12+ 原生開機圖幾何：螢幕正中央正圓遮罩（快啟模式不重播品牌開機圖） */}
          {!isQuickLaunch && (
            <>
              <View style={styles.bootCenterCircleSlot}>
                <Image
                  source={require('./assets/android-icon-foreground.png')}
                  style={styles.bootIconImage}
                  resizeMode="contain"
                />
              </View>
              <Animated.View
                style={[
                  styles.bootTextBlock,
                  {
                    opacity: textOpacity,
                    transform: [{ translateY: textTranslateY }],
                  },
                ]}
              >
                <RNText style={[styles.bootTitle, { color: colors.text.primary }]}>
                  甜心小管家
                </RNText>
                <View
                  style={[
                    styles.bootSubtitlePill,
                    {
                      backgroundColor: colors.brand.primarySubtle,
                      borderColor: colors.brand.primaryBorder,
                    },
                  ]}
                >
                  <RNText style={[styles.bootSubtitleText, { color: colors.brand.primaryText }]}>
                    💖 一起守護家的日常
                  </RNText>
                </View>
              </Animated.View>
              <Animated.View style={[styles.bootFooterWrap, { opacity: textOpacity }]}>
                <RNText style={[styles.bootFooterText, { color: colors.text.muted }]}>
                  把生活點滴化作溫暖足跡 · v{APP_BASE_VERSION}
                </RNText>
              </Animated.View>
            </>
          )}
        </Animated.View>
      )}
    </View>
  );
};

export default function App() {
  return (
    <RootErrorBoundary>
      <SafeAreaProvider>
        <ThemeProvider>
          <FontSizeProvider>
            <LedgerProvider>
              <PrivacyProvider>
                <AppBootGate>
                  <AppContent />
                </AppBootGate>
              </PrivacyProvider>
            </LedgerProvider>
            <ThemedAlertHost />
          </FontSizeProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </RootErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  welcomeScroll: {
    padding: 24,
    justifyContent: 'center',
    minHeight: '100%',
  },
  welcomeContainer: {
    maxWidth: 500,
    width: '100%',
    alignSelf: 'center',
  },
  welcomeHero: {
    alignItems: 'center',
    marginBottom: 32,
  },
  welcomeBadge: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 12,
  },
  welcomeBadgeText: {
    color: '#4F46E5',
    fontSize: 12,
    fontWeight: '700',
  },
  welcomeTitle: {
    fontSize: 32,
    fontWeight: '900',
    marginBottom: 12,
  },
  welcomeDesc: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
  },
  welcomeActionGroup: {
    gap: 16,
  },
  welcomeGoogleCard: {
    backgroundColor: '#10B981',
    borderRadius: 18,
    padding: 18,
    width: '100%',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 4,
  },
  welcomeGoogleBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  welcomeGoogleTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  welcomeGoogleDesc: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.9)',
    lineHeight: 18,
  },
  welcomePrimaryCard: {
    backgroundColor: '#6366F1',
    borderRadius: 18,
    padding: 18,
    width: '100%',
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 4,
  },
  welcomeCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  welcomeCardBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  welcomeCardArrow: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  welcomeCardTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  welcomeCardDesc: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.9)',
    lineHeight: 18,
  },
  welcomeSecondaryCard: {
    borderRadius: 18,
    padding: 18,
    width: '100%',
    borderWidth: 1,
  },
  welcomeCardBadgeSecondary: {
    backgroundColor: '#E0E7FF',
    color: '#4338CA',
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  welcomeCardArrowSecondary: {
    color: '#6366F1',
    fontSize: 18,
    fontWeight: '700',
  },
  welcomeCardTitleSecondary: {
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 6,
  },
  welcomeCardDescSecondary: {
    fontSize: 13,
    lineHeight: 18,
  },
  welcomeCloudSwitchBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  welcomeCloudSwitchText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? Math.min(Math.max((StatusBar.currentHeight || 46) - 10, 32), 40) : 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  topBarSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ledgerSubtitle: {
    fontSize: 11,
    fontWeight: '500',
  },
  topBarTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
    minWidth: 0,
  },
  ownerTopBadge: {
    backgroundColor: '#FCE7F3',
    borderColor: '#F472B6',
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
    flexShrink: 0,
  },
  ownerTopBadgeText: {
    color: '#DB2777',
    fontSize: 10,
    fontWeight: '700',
  },
  dailyModeTopBadge: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
    flexShrink: 0,
  },
  dailyModeTopBadgeText: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '600',
  },
  ledgerTitleClickable: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
  },
  ledgerTitle: {
    fontSize: 18,
    fontWeight: '800',
    flexShrink: 1,
  },
  ledgerDropdownArrow: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    marginLeft: 3,
    marginTop: 1,
    flexShrink: 0,
  },
  ledgerDropdownRedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#EF4444',
    marginLeft: 2,
    marginTop: -8,
  },
  topBarReadOnlyBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    flexShrink: 0,
  },
  topBarReadOnlyBadgeText: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '700',
  },
  topBarRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  themeToggleBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 16,
    borderWidth: 1,
  },
  themeToggleBtnIcon: {
    fontSize: 13,
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 16,
    borderWidth: 1,
    gap: 4,
  },
  syncOnline: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  syncLocal: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  syncOfflinePending: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  syncDot: {
    fontSize: 11,
  },
  syncText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#065F46',
  },
  previewModeBanner: {
    backgroundColor: '#FEF3C7',
    borderBottomWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewModeBannerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  previewModeBannerIcon: {
    fontSize: 14,
    marginRight: 5,
    flexShrink: 0,
  },
  previewModeBannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
    flex: 1,
    minWidth: 0,
  },
  exitPreviewBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    flexShrink: 0,
  },
  exitPreviewBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 16,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#6366F1',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    zIndex: 99,
  },
  fabText: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '300',
    lineHeight: 32,
  },
  demoBottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FAF5FF',
    borderTopWidth: 1,
    borderTopColor: '#E9D5FF',
  },
  demoBottomBarDark: {
    backgroundColor: '#261C3B',
    borderTopColor: '#4C1D95',
  },
  demoBottomBarText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#7E22CE',
  },
  demoBottomBarTextDark: {
    color: '#D8B4FE',
  },
  demoBottomBarBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#9333EA',
  },
  demoBottomBarBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 6,
    paddingBottom: 8,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    borderTopWidth: 2,
    borderTopColor: 'transparent',
  },
  navItemActive: {
    borderTopColor: '#6366F1',
  },
  navIcon: {
    fontSize: 20,
    marginBottom: 2,
  },
  navBadgeDot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  navText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  navTextActive: {
    color: '#6366F1',
    fontWeight: '700',
  },
  bootOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9999,
    elevation: 999,
  },
  bootCenterCircleSlot: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 192,
    height: 192,
    marginTop: -96,
    marginLeft: -96,
    borderRadius: 96,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bootIconImage: {
    width: 200,
    height: 200,
  },
  bootTextBlock: {
    position: 'absolute',
    top: '50%',
    left: 24,
    right: 24,
    marginTop: 116,
    alignItems: 'center',
  },
  bootTitle: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 12,
  },
  bootSubtitlePill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  bootSubtitleText: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  bootFooterWrap: {
    position: 'absolute',
    bottom: 36,
    left: 24,
    right: 24,
    alignItems: 'center',
  },
  bootFooterText: {
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.4,
  },
});
