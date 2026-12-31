import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  AppState,
  View,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  Keyboard,
  Platform,
  StyleSheet,
  Animated,
  useWindowDimensions,
} from 'react-native';
import { Text, TextInput } from '../components/common/Text';
import { showAlert } from '../lib/alert';

import { useLedger } from '../context/LedgerContext';
import { usePrivacy } from '../context/PrivacyContext';
import { useTheme } from '../theme/ThemeContext';
import { useFontSize } from '../theme/FontSizeContext';
import { ThemeColors } from '../theme/colors';
import { Transaction } from '../types/database';
import { TransactionItem } from '../components/TransactionItem';
import { CompactMemoRow } from '../components/CompactMemoRow';
import { GroupOrderCounterModal } from '../components/GroupOrderCounterModal';
import { NetWorthWidget, AccountsManageTab } from '../components/NetWorthWidget';
import { StoredValueWidget } from '../components/StoredValueWidget';
import { HorizontalScrollView } from '../components/HorizontalScrollView';
import { SmartNoticeDock, SmartNoticeItem } from '../components/SmartNoticeDock';
import { isTransferToMember, getTransferFeeAmount } from '../lib/payment';
import { getRollingPendingBills } from '../lib/recurring';
import { getLocalDateYmd, isMemoPinned, checkMemoPinQuota, isValidMerchantName, parseMemoNote, getEffectiveMemoReminderDate } from '../lib/memo';
import { buildCompactMemoDisplayData } from '../lib/compactMemoSummary';
import {
  isGroupOrderMemo,
  computeGroupOrderSummary,
  resolveNoticeAckStatus,
  toggleNoticeAck,
  setNoticeReply,
  NoticeBoardSummary,
} from '../lib/groupOrder';
import { buildHeaderNoticeInfo } from '../lib/headerNotice';
import { buildSmartNoticeTimetableSummary } from '../lib/timetable';
import { checkInvoiceWinning, isInvoiceClaimExpired } from '../lib/lottery';
import { getInvoicePeriodKey } from '../lib/invoice';
import {
  DUPLICATE_SCAN_DEFAULT_DAYS,
  findAllPotentialDuplicateInvoicePairs,
  getRecentCloudSyncedTransactions,
  getPendingCloudReviewTransactions,
  matchesDuplicatePairMemberFilter,
  matchesDuplicatePairMonthFilter,
  CloudSyncChangeFilter,
} from '../lib/cloudInvoiceSync';

export type CloudSyncViewMode = 'off' | 'unreviewed' | 'recent24h' | 'all';

const PAGE_SIZE = 40;
const WEEKDAY_NAMES = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];

function getLocalDateKeyFromIso(iso?: string): string {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDayGroupLabel(
  ymd: string,
  todayYmd: string,
  yesterdayYmd: string,
  currentYear: number
): string {
  if (ymd === 'unknown') return '未註明日期';
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return ymd;

  const d = new Date(year, month - 1, day);
  const weekday = WEEKDAY_NAMES[d.getDay()] || '';
  if (ymd === todayYmd) {
    return `今天 · ${month}/${day} (${weekday})`;
  }
  if (ymd === yesterdayYmd) {
    return `昨天 · ${month}/${day} (${weekday})`;
  }
  if (year !== currentYear) {
    return `${year}/${month}/${day} (${weekday})`;
  }
  return `${month}/${day} (${weekday})`;
}

function shiftYm(ym: string, delta: number): string {
  const parts = ym.split('-');
  if (parts.length !== 2) return ym;
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  if (isNaN(year) || isNaN(month)) return ym;
  const d = new Date(year, month - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export interface TransactionsScreenProps {
  scrollRef?: React.RefObject<ScrollView | null>;
  initialScrollY?: number;
  onScrollYChange?: (y: number) => void;
  savedFilterKey?: string;
  initialDisplayCount?: number;
  onDisplayCountChange?: (filterKey: string, count: number) => void;
  keyboardOffset?: number;
  filterMonth: string;
  setFilterMonth: (month: string) => void;
  filterMemberId: string;
  setFilterMemberId: (memberId: string) => void;
  onOpenModal: (
    mode: 'expense' | 'income' | 'transfer' | 'allowance' | 'memo',
    recipientId?: string,
    transferOptions?: { preferredCategory?: 'banks' | 'cash'; targetMemberId?: string }
  ) => void;
  onOpenEditTransaction: (tx: Transaction) => void;
  onOpenMemoCompletion: (tx: Transaction) => void;
  onOpenBudgetManageModal: (tab?: 'family' | 'members') => void;
  onOpenAccountsManageModal: (scope?: 'all' | 'my', initialTab?: AccountsManageTab, targetMemberId?: string) => void;
  onOpenRecurringModal: (scope: 'all' | 'my', targetMemberId?: string, initialTab?: 'bills' | 'pending' | 'installments') => void;
  onOpenMemoTodoModal: (focusMemoId?: string) => void;
  onOpenTimetableModal?: () => void;
  onOpenInvoiceLotteryModal: () => void;
  onOpenCloudInvoiceModal?: () => void;
  onOpenDuplicateMergeModal?: () => void;
  onOpenReconcileModal: (type: 'credit_card' | 'stored_value', cardId?: string) => void;
  onOpenExportModal: (tab: 'csv' | 'json' | 'attachments' | 'restore') => void;
  onViewImage: (url: string, title?: string) => void;
  onOpenFilterModal: (type: 'month' | 'member') => void;
  cloudSyncViewMode?: CloudSyncViewMode;
  setCloudSyncViewMode?: (mode: CloudSyncViewMode) => void;
  cloudSyncTypeFilter?: CloudSyncChangeFilter;
  setCloudSyncTypeFilter?: (filter: CloudSyncChangeFilter) => void;
  searchQuery?: string;
  setSearchQuery?: (query: string) => void;
  transactionTypeFilter?: 'all' | 'financial' | 'memo';
  setTransactionTypeFilter?: (filter: 'all' | 'financial' | 'memo') => void;
}

export const TransactionsScreen: React.FC<TransactionsScreenProps> = ({
  scrollRef,
  initialScrollY = 0,
  onScrollYChange,
  savedFilterKey,
  initialDisplayCount,
  onDisplayCountChange,
  keyboardOffset = 0,
  filterMonth,
  setFilterMonth,
  filterMemberId,
  setFilterMemberId,
  onOpenModal,
  onOpenEditTransaction,
  onOpenMemoCompletion,
  onOpenBudgetManageModal,
  onOpenAccountsManageModal,
  onOpenRecurringModal,
  onOpenMemoTodoModal,
  onOpenTimetableModal,
  onOpenInvoiceLotteryModal,
  onOpenCloudInvoiceModal,
  onOpenDuplicateMergeModal,
  onOpenReconcileModal,
  onOpenExportModal,
  onViewImage,
  onOpenFilterModal,
  cloudSyncViewMode: propCloudSyncViewMode,
  setCloudSyncViewMode: propSetCloudSyncViewMode,
  cloudSyncTypeFilter: propCloudSyncTypeFilter,
  setCloudSyncTypeFilter: propSetCloudSyncTypeFilter,
  searchQuery: propSearchQuery,
  setSearchQuery: propSetSearchQuery,
  transactionTypeFilter: propTransactionTypeFilter,
  setTransactionTypeFilter: propSetTransactionTypeFilter,
}) => {
  const { isDark, colors } = useTheme();
  const { fontScale } = useFontSize();
  const { width: windowWidth } = useWindowDimensions();
  const isLargeFont = fontScale >= 1.12;
  const styles = useMemo(() => getStyles(isDark, colors, fontScale), [isDark, colors, fontScale]);

  const {
    transactions,
    members,
    currentUser,
    currentLedger,
    isReadOnly,
    dismissedDuplicatePairs,
    historySyncProgress,
    lastBackupAt,
    autoBackupInterval,
    autoBackupEnabled,
    refreshLedger,
    updateTransaction,
    paymentAccounts,
    recurringRules,
    getMemberById,
    getCategoryById,
    recentMerchants,
    getBudgetProgress,
    isBudgetWidgetVisibleOnDevice,
    getNetWorthSummary,
    timetables,
  } = useLedger();

  const { isPrivacyMaskActive } = usePrivacy();

  const internalScrollRef = useRef<ScrollView | null>(null);
  const activeScrollRef = scrollRef || internalScrollRef;
  const hasRestoredScrollRef = useRef(false);

  const [internalSearchQuery, setInternalSearchQuery] = useState('');
  const [internalTransactionTypeFilter, setInternalTransactionTypeFilter] = useState<'all' | 'financial' | 'memo'>('all');
  const searchQuery = propSearchQuery ?? internalSearchQuery;
  const setSearchQuery = propSetSearchQuery ?? setInternalSearchQuery;
  const transactionTypeFilter = propTransactionTypeFilter ?? internalTransactionTypeFilter;
  const setTransactionTypeFilter = propSetTransactionTypeFilter ?? setInternalTransactionTypeFilter;
  const [internalCloudSyncViewMode, setInternalCloudSyncViewMode] = useState<CloudSyncViewMode>('off');
  const [internalCloudSyncTypeFilter, setInternalCloudSyncTypeFilter] = useState<CloudSyncChangeFilter>('all');
  const [activeNoticeModalTxId, setActiveNoticeModalTxId] = useState<string | null>(null);
  const [isDuplicateFilterActive, setIsDuplicateFilterActive] = useState<boolean>(false);
  const [duplicateSubFilter, setDuplicateSubFilter] = useState<'all' | 'invoice' | 'manual'>('all');
  const cloudSyncViewMode = propCloudSyncViewMode ?? internalCloudSyncViewMode;
  const setCloudSyncViewMode = propSetCloudSyncViewMode ?? setInternalCloudSyncViewMode;
  const cloudSyncTypeFilter = propCloudSyncTypeFilter ?? internalCloudSyncTypeFilter;
  const setCloudSyncTypeFilter = propSetCloudSyncTypeFilter ?? setInternalCloudSyncTypeFilter;
  const [isRefreshing, setIsRefreshing] = useState(false);
  const filterKey = `${filterMonth}|${filterMemberId}|${searchQuery}|${transactionTypeFilter}|${cloudSyncViewMode}|${cloudSyncTypeFilter}|${isDuplicateFilterActive ? 'dup' : ''}|${duplicateSubFilter}`;
  const [paginationState, setPaginationState] = useState<{ filterKey: string; count: number }>(() => {
    if (savedFilterKey === filterKey && initialDisplayCount && initialDisplayCount > PAGE_SIZE) {
      return { filterKey, count: initialDisplayCount };
    }
    return { filterKey, count: PAGE_SIZE };
  });
  const displayCount = paginationState.filterKey === filterKey ? paginationState.count : PAGE_SIZE;
  const updateDisplayCount = useCallback((nextCount: number | ((prev: number) => number)) => {
    setPaginationState(prev => {
      const currentCount = prev.filterKey === filterKey ? prev.count : PAGE_SIZE;
      const resolved = typeof nextCount === 'function' ? nextCount(currentCount) : nextCount;
      onDisplayCountChange?.(filterKey, resolved);
      return { filterKey, count: resolved };
    });
  }, [filterKey, onDisplayCountChange]);
  const [nowTimestamp, setNowTimestamp] = useState(() => Date.now());
  const [isReminderDismissed, setIsReminderDismissed] = useState(false);
  const [isAssetSectionExpanded, setIsAssetSectionExpanded] = useState(false);
  const [isNoticeDockExpanded, setIsNoticeDockExpanded] = useState(false);
  const [isCollabExpanded, setIsCollabExpanded] = useState<boolean>(false);
  const [isPinnedExpanded, setIsPinnedExpanded] = useState<boolean>(false);
  const [expandedCompactMemoState, setExpandedCompactMemoState] = useState<{ scope: string; id: string } | null>(null);
  const [isSummaryExpanded, setIsSummaryExpanded] = useState<boolean>(true);
  const [isSearchFocused, setIsSearchFocused] = useState<boolean>(false);
  const searchBarYRef = useRef<number>(260);

  // 外部獨立固定浮層（Sticky Overlay）狀態與位置量測 Refs，避免原生 stickyHeaderIndices 在 Android Fabric 下平移後觸控失效
  const [isHeaderPinned, setIsHeaderPinned] = useState(false);
  const isHeaderPinnedRef = useRef(false);
  const headerOuterYRef = useRef(0);
  const headerOuterMeasuredRef = useRef(false);
  const tabsOffsetInHeaderRef = useRef(0);
  const tabsOffsetMeasuredRef = useRef(false);
  const tabsHeightRef = useRef(0);
  const stickyOverlayHeightRef = useRef(0);
  const scrollYRef = useRef(0);
  const scrollViewHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const ledgerSheetBodyRef = useRef<View | null>(null);
  const ledgerSheetBodyYRef = useRef(0);
  const topBoardCardRef = useRef<View | null>(null);
  const topBoardCardYRef = useRef(0);
  const collabSectionHeaderRef = useRef<View | null>(null);
  const collabSectionHeaderYRef = useRef(0);
  const pinnedSectionHeaderRef = useRef<View | null>(null);
  const pinnedSectionHeaderYRef = useRef(0);
  const dayGroupCardYMapRef = useRef<Map<string, number>>(new Map());
  const compactMemoRowViewRefs = useRef<Map<string, View | null>>(new Map());
  const compactMemoRowLayoutMapRef = useRef<Map<string, { sectionKey: string; y: number; height: number }>>(new Map());
  const pendingCompactMemoScrollRef = useRef<{
    memoId: string;
    mode: 'expand' | 'collapse';
    prevExpandedAbove: boolean;
    createdAt: number;
  } | null>(null);
  const compactMemoScrollRafRef = useRef<number | null>(null);
  const lastScrollPillUpdateRef = useRef(0);
  const lastScrollPillTextRef = useRef('');

  const getStickyThresholdY = useCallback(
    () => Math.max(0, headerOuterYRef.current + tabsOffsetInHeaderRef.current - 8),
    []
  );

  const getStickyOverlayHeight = useCallback(
    () => stickyOverlayHeightRef.current || (tabsHeightRef.current > 0 ? tabsHeightRef.current + 17 : 58),
    []
  );

  const syncHeaderPinned = useCallback((nextPinned: boolean) => {
    if (isHeaderPinnedRef.current !== nextPinned) {
      isHeaderPinnedRef.current = nextPinned;
      setIsHeaderPinned(nextPinned);
    }
  }, []);

  const recomputeHeaderPinned = useCallback(() => {
    if (!headerOuterMeasuredRef.current || !tabsOffsetMeasuredRef.current) return;
    const threshold = getStickyThresholdY();
    syncHeaderPinned(scrollYRef.current >= Math.max(0, threshold - 1));
  }, [getStickyThresholdY, syncHeaderPinned]);

  // 從其他主分頁切回「明細」時，輕量還原一次前次捲動位置（不常駐背景元件、不干擾後續手動捲動）
  const tryRestoreScrollPosition = useCallback(
    (contentHeight?: number) => {
      if (hasRestoredScrollRef.current) return;
      if (!initialScrollY || initialScrollY <= 0) {
        hasRestoredScrollRef.current = true;
        return;
      }
      if (contentHeight !== undefined && scrollViewHeightRef.current > 0) {
        const availableMaxY = Math.max(0, contentHeight - scrollViewHeightRef.current);
        if (availableMaxY < initialScrollY - 12) {
          return;
        }
      }
      hasRestoredScrollRef.current = true;
      scrollYRef.current = initialScrollY;
      activeScrollRef.current?.scrollTo({ y: initialScrollY, animated: false });
      recomputeHeaderPinned();
    },
    [initialScrollY, activeScrollRef, recomputeHeaderPinned]
  );

  useEffect(() => {
    if (!initialScrollY || initialScrollY <= 0) {
      hasRestoredScrollRef.current = true;
      return;
    }
    const rafId = requestAnimationFrame(() => {
      tryRestoreScrollPosition();
    });
    return () => cancelAnimationFrame(rafId);
  }, [initialScrollY, tryRestoreScrollPosition]);

  // 剛才查看之高光錨點紀錄（自動維持 6 秒讓使用者退回列表時瞬間鎖定焦點）
  const [lastViewedTxId, setLastViewedTxId] = useState<string | null>(null);
  const lastViewedTxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 浮動捲動進度小藥丸（滾動時浮現、靜止 1.2 秒自動平滑淡出）
  const [scrollPillText, setScrollPillText] = useState<string>('');
  const [scrollPillOpacity] = useState(() => new Animated.Value(0));
  const scrollPillTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearScrollPill = useCallback(() => {
    if (scrollPillTimer.current) {
      clearTimeout(scrollPillTimer.current);
      scrollPillTimer.current = null;
    }
    lastScrollPillTextRef.current = '';
    setScrollPillText('');
    scrollPillOpacity.setValue(0);
  }, [scrollPillOpacity]);

  const handleSelectTransactionType = useCallback(
    (nextType: 'all' | 'financial' | 'memo') => {
      pendingCompactMemoScrollRef.current = null;
      clearScrollPill();
      setTransactionTypeFilter(nextType);
      if (
        isHeaderPinnedRef.current &&
        headerOuterMeasuredRef.current &&
        tabsOffsetMeasuredRef.current
      ) {
        const targetY = Math.ceil(getStickyThresholdY()) + 1;
        scrollYRef.current = targetY;
        activeScrollRef.current?.scrollTo({ y: targetY, animated: false });
      }
    },
    [activeScrollRef, clearScrollPill, getStickyThresholdY, setTransactionTypeFilter]
  );

  const handleSelectCloudSyncType = useCallback(
    (nextType: CloudSyncChangeFilter) => {
      pendingCompactMemoScrollRef.current = null;
      clearScrollPill();
      setCloudSyncTypeFilter(nextType);
      if (
        isHeaderPinnedRef.current &&
        headerOuterMeasuredRef.current &&
        tabsOffsetMeasuredRef.current
      ) {
        const targetY = Math.ceil(getStickyThresholdY()) + 1;
        scrollYRef.current = targetY;
        activeScrollRef.current?.scrollTo({ y: targetY, animated: false });
      }
    },
    [activeScrollRef, clearScrollPill, getStickyThresholdY, setCloudSyncTypeFilter]
  );

  const handleSelectDuplicateSubFilter = useCallback(
    (nextSub: 'all' | 'invoice' | 'manual') => {
      pendingCompactMemoScrollRef.current = null;
      clearScrollPill();
      setDuplicateSubFilter(nextSub);
      if (
        isHeaderPinnedRef.current &&
        headerOuterMeasuredRef.current &&
        tabsOffsetMeasuredRef.current
      ) {
        const targetY = Math.ceil(getStickyThresholdY()) + 1;
        scrollYRef.current = targetY;
        activeScrollRef.current?.scrollTo({ y: targetY, animated: false });
      }
    },
    [activeScrollRef, clearScrollPill, getStickyThresholdY]
  );

  useEffect(() => {
    if (lastViewedTxId) {
      if (lastViewedTxTimer.current) clearTimeout(lastViewedTxTimer.current);
      lastViewedTxTimer.current = setTimeout(() => {
        setLastViewedTxId(null);
      }, 6000);
    }
  }, [lastViewedTxId]);

  useEffect(() => {
    return () => {
      if (lastViewedTxTimer.current) clearTimeout(lastViewedTxTimer.current);
      if (scrollPillTimer.current) clearTimeout(scrollPillTimer.current);
    };
  }, []);

  // 當前與可選月份計算
  const currentMonthYm = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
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

  // 備份提醒計算
  const daysSinceLastBackup = useMemo(() => {
    if (!lastBackupAt) return null;
    const lastDate = new Date(lastBackupAt);
    if (isNaN(lastDate.getTime())) return null;
    const diffMs = nowTimestamp - lastDate.getTime();
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }, [lastBackupAt, nowTimestamp]);

  // 定期備份橫幅邏輯
  const isBackupDue = useMemo(() => {
    if (!autoBackupEnabled) return false;
    if (daysSinceLastBackup === null) {
      return transactions.length >= 10;
    }
    return daysSinceLastBackup >= autoBackupInterval;
  }, [autoBackupEnabled, daysSinceLastBackup, autoBackupInterval, transactions.length]);

  const showBackupBanner = isBackupDue && !isReminderDismissed;

  // 待辦記事計算
  const pendingMemos = useMemo(() => {
    const todayYmd = getLocalDateYmd();
    return transactions.filter(t => {
      if (t.type !== 'memo') return false;
      if (t.is_settled) return false;
      const effDate = getEffectiveMemoReminderDate(t);
      if (!effDate) return false;
      return effDate <= todayYmd;
    }).sort((a, b) => (getEffectiveMemoReminderDate(a) || '').localeCompare(getEffectiveMemoReminderDate(b) || ''));
  }, [transactions]);

  // 待繳週期帳單計算
  const isMatchedToCurrentUser = useMemo(() => {
    return (paidById?: string) => {
      if (!paidById) return false;
      if (paidById === currentUser?.id) return true;
      const mem = getMemberById(paidById);
      if (mem && currentUser?.display_name && mem.display_name === currentUser.display_name) return true;
      return false;
    };
  }, [currentUser, getMemberById]);

  const isMatchedToTargetMember = useMemo(() => {
    return (paidById?: string, targetId?: string) => {
      if (!paidById || !targetId) return false;
      if (paidById === targetId) return true;
      const mem = getMemberById(paidById);
      const targetM = getMemberById(targetId);
      if (mem && targetM && mem.display_name === targetM.display_name) return true;
      return false;
    };
  }, [getMemberById]);

  const scopedRecurringRules = useMemo(() => {
    return (recurringRules || []).filter(r => !r.ledger_id || r.ledger_id === currentLedger?.id);
  }, [recurringRules, currentLedger?.id]);

  const currentFilterPendingBills = useMemo(() => {
    const now = new Date();
    // 支援滾動未來 7 天時間軸（跨月平滑預告，已逾期 -> 今日 -> 7天內扣款）
    const rollingBills = getRollingPendingBills(scopedRecurringRules, now, 7);

    if (filterMemberId === 'all') {
      return rollingBills;
    }

    const targetM = members.find(m => m.id === filterMemberId);
    const isMe =
      filterMemberId === currentUser?.id ||
      (!!currentUser?.display_name && targetM?.display_name === currentUser.display_name);

    if (isMe) {
      return rollingBills.filter(item => isMatchedToCurrentUser(item.rule.paid_by));
    }

    return rollingBills.filter(item => isMatchedToTargetMember(item.rule.paid_by, filterMemberId));
  }, [scopedRecurringRules, filterMemberId, currentUser, members, isMatchedToCurrentUser, isMatchedToTargetMember]);

  // 提取此帳本現有紀錄中的店家清單（嚴格排除生活備忘與中繼標籤）
  const activeMerchantsInLedger = useMemo(() => {
    const counts = new Map<string, number>();
    transactions.forEach(t => {
      if (t.type === 'memo') return; // 生活記事絕非消費店家！
      const m = (t.merchant || '').trim();
      if (m && isValidMerchantName(m)) {
        counts.set(m, (counts.get(m) || 0) + 1);
      }
    });
    const fromTx = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([m]) => m);

    const validRecent = (recentMerchants || []).filter(isValidMerchantName);
    const combined = Array.from(new Set([...fromTx, ...validRecent]));
    return combined.slice(0, 15);
  }, [transactions, recentMerchants]);

  // 計算各類型數量（全部 / 僅看收支 / 僅看生活備忘）
  // 必須與列表篩選邏輯完全一致，包含五大進行中活動與置頂記事跨月常駐與全家/個人視角隔離
  const typeCountStats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    // 1. 未結案之五大協作看板 (點餐、投票、懸賞、採買、包裹) - 跨月常駐，全家共享人人可見
    const collabActivities = transactions.filter(t => {
      if (t.type !== 'memo' || t.is_settled) return false;
      const parsed = parseMemoNote(t.note);
      if (!isGroupOrderMemo(parsed.title || t.category?.name, t.note)) return false;

      // 成員過濾 (全家共享人人可見；個人專屬視角隔離)
      if (filterMemberId !== 'all') {
        const isFamily = !t.reminder_target || t.reminder_target === 'family';
        if (!isFamily) {
          const payer = getMemberById(t.paid_by) || t.payer_profile;
          const targetMember = members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined);
          const isMatch =
            (payer && payer.id === filterMemberId) ||
            t.paid_by === filterMemberId ||
            (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name));
          if (!isMatch) return false;
        }
      } else {
        if (t.reminder_target === 'personal') {
          const isMine =
            (t.paid_by && t.paid_by === currentUser?.id) ||
            (t.creator_id && t.creator_id === currentUser?.id) ||
            (t.paid_by && currentUser?.display_name && (getMemberById(t.paid_by)?.display_name === currentUser.display_name));
          if (!isMine) return false;
        }
      }

      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch) return false;
      }

      return true;
    });

    const collabIds = new Set(collabActivities.map(c => c.id));

    // 2. 符合條件的未完成置頂記事 (排除五大協作活動後，跨月常駐，不受 filterMonth 限制)
    const pinnedMemos = transactions.filter(t => {
      if (collabIds.has(t.id)) return false;
      if (!isMemoPinned(t)) return false;

      // 成員過濾 (全家共享人人可見；個人專屬視角隔離)
      if (filterMemberId !== 'all') {
        const isFamily = !t.reminder_target || t.reminder_target === 'family';
        if (!isFamily) {
          const payer = getMemberById(t.paid_by) || t.payer_profile;
          const targetMember = members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined);
          const isMatch =
            (payer && payer.id === filterMemberId) ||
            t.paid_by === filterMemberId ||
            (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name));
          if (!isMatch) return false;
        }
      } else {
        if (t.reminder_target === 'personal') {
          const isMine =
            (t.paid_by && t.paid_by === currentUser?.id) ||
            (t.creator_id && t.creator_id === currentUser?.id) ||
            (t.paid_by && currentUser?.display_name && (getMemberById(t.paid_by)?.display_name === currentUser.display_name));
          if (!isMine) return false;
        }
      }

      // 關鍵字過濾
      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch) return false;
      }

      return true;
    });

    const topIds = new Set([...collabIds, ...pinnedMemos.map(p => p.id)]);
    let normalMemoCount = 0;
    let financial = 0;

    // 3. 常規紀錄過濾 (排除已在頂部常駐之協作看板與置頂備忘，受 filterMonth 限制)
    transactions.forEach(t => {
      if (topIds.has(t.id)) return;

      if (filterMonth !== 'all') {
        if (!t.transacted_at) return;
        const d = new Date(t.transacted_at);
        if (isNaN(d.getTime())) return;
        if (/^\d{4}$/.test(filterMonth)) {
          if (d.getFullYear() !== parseInt(filterMonth, 10)) return;
        } else {
          const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          if (ym !== filterMonth) return;
        }
      }

      if (filterMemberId !== 'all') {
        const payer = getMemberById(t.paid_by) || t.payer_profile;
        const targetMember = members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined);
        const isTransferIn = isTransferToMember(t, filterMemberId, targetMember?.display_name, paymentAccounts);
        const isMatch =
          (payer && payer.id === filterMemberId) ||
          t.paid_by === filterMemberId ||
          (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name)) ||
          isTransferIn;
        if (!isMatch) return;
      } else {
        if (t.type === 'memo' && t.reminder_target === 'personal') {
          const isMine =
            (t.paid_by && t.paid_by === currentUser?.id) ||
            (t.creator_id && t.creator_id === currentUser?.id) ||
            (t.paid_by && currentUser?.display_name && (getMemberById(t.paid_by)?.display_name === currentUser.display_name));
          if (!isMine) return;
        }
      }

      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch) return;
      }

      if (t.type === 'memo') {
        normalMemoCount++;
      } else {
        financial++;
      }
    });

    const memo = collabActivities.length + pinnedMemos.length + normalMemoCount;
    const all = financial + memo;

    return { all, financial, memo };
  }, [transactions, filterMonth, filterMemberId, searchQuery, getMemberById, getCategoryById, members, currentUser, paymentAccounts]);

  // 近 14 天尚未核對、近 24 小時與歷史全部雲端發票自動新增或補齊的交易清單
  const unreviewedCloud14d = useMemo(() => {
    return getPendingCloudReviewTransactions(transactions);
  }, [transactions]);

  const matchesCloudMemberFilter = useCallback(
    (t: Transaction): boolean => {
      if (filterMemberId === 'all') return true;
      const payer = getMemberById(t.paid_by) || t.payer_profile;
      const targetMember =
        members.find(m => m.id === filterMemberId) ||
        (currentUser?.id === filterMemberId ? currentUser : undefined);
      const isTransferIn = isTransferToMember(t, filterMemberId, targetMember?.display_name, paymentAccounts);
      return (
        (payer && payer.id === filterMemberId) ||
        t.paid_by === filterMemberId ||
        (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name)) ||
        isTransferIn
      );
    },
    [filterMemberId, getMemberById, members, currentUser, paymentAccounts]
  );

  // 近 60 天疑似重複消費（同店家 ±7 天／不同店家 ±1 天「一筆有發票、一筆無發票」1 對 1 配對，已扣除雲端＋本機永久略過清單）
  const allRecentDuplicatePairs = useMemo(() => {
    if (isReadOnly || currentLedger?.is_read_only) return [];
    return findAllPotentialDuplicateInvoicePairs(transactions, {
      withinDays: DUPLICATE_SCAN_DEFAULT_DAYS,
      ignoredPairKeys: dismissedDuplicatePairs,
    });
  }, [transactions, dismissedDuplicatePairs, isReadOnly, currentLedger?.is_read_only]);

  // 成員維度完整跟隨篩選列 filterMemberId（預設為本機成員；切換成員或看全家時底座與篩選列數字同步變動）
  const recentDuplicatePairs = useMemo(() => {
    if (filterMemberId === 'all') return allRecentDuplicatePairs;
    return allRecentDuplicatePairs.filter((pair) =>
      matchesDuplicatePairMemberFilter(pair, matchesCloudMemberFilter)
    );
  }, [allRecentDuplicatePairs, filterMemberId, matchesCloudMemberFilter]);

  // 全帳本歷史疑似重複消費（不限天數，供篩選列「🔗 疑似重複」完整檢視並跟隨月份／成員篩選）
  const allHistoryDuplicatePairs = useMemo(() => {
    if (isReadOnly || currentLedger?.is_read_only) return [];
    return findAllPotentialDuplicateInvoicePairs(transactions, {
      ignoredPairKeys: dismissedDuplicatePairs,
    });
  }, [transactions, dismissedDuplicatePairs, isReadOnly, currentLedger?.is_read_only]);

  // 全歷史疑似重複依目前成員篩選（filterMemberId）過濾，組內任一筆屬於該成員即保留成對
  const memberScopedAllDuplicatePairs = useMemo(() => {
    if (filterMemberId === 'all') return allHistoryDuplicatePairs;
    return allHistoryDuplicatePairs.filter((pair) =>
      matchesDuplicatePairMemberFilter(pair, matchesCloudMemberFilter)
    );
  }, [allHistoryDuplicatePairs, filterMemberId, matchesCloudMemberFilter]);

  const recent24hCloudSynced = useMemo(() => {
    return getRecentCloudSyncedTransactions(transactions, { withinHours: 24 });
  }, [transactions]);

  const allCloudSynced = useMemo(() => {
    return getRecentCloudSyncedTransactions(transactions);
  }, [transactions]);

  const allCloudTotalCount = allCloudSynced.length;

  const memberScopedUnreviewedStats = useMemo(() => {
    let total = 0;
    let matchedCount = 0;
    let importedCount = 0;
    for (const item of unreviewedCloud14d) {
      if (!matchesCloudMemberFilter(item.transaction)) continue;
      total++;
      if (item.syncType === 'matched_cloud') matchedCount++;
      else if (item.syncType === 'cloud_imported') importedCount++;
    }
    return { total, matchedCount, importedCount };
  }, [unreviewedCloud14d, matchesCloudMemberFilter]);

  const memberScopedAllCloudCount = useMemo(() => {
    return allCloudSynced.filter(item => matchesCloudMemberFilter(item.transaction)).length;
  }, [allCloudSynced, matchesCloudMemberFilter]);

  const matchesCloudScopeFilters = useCallback(
    (t: Transaction): boolean => {
      if (filterMonth !== 'all') {
        if (!t.transacted_at) return false;
        const d = new Date(t.transacted_at);
        if (isNaN(d.getTime())) return false;
        if (/^\d{4}$/.test(filterMonth)) {
          if (d.getFullYear() !== parseInt(filterMonth, 10)) return false;
        } else {
          const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          if (ym !== filterMonth) return false;
        }
      }

      if (!matchesCloudMemberFilter(t)) return false;

      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        const invMatch = t.invoice_number && t.invoice_number.toLowerCase().includes(q);
        const carrierMatch = t.cloud_carrier_name && t.cloud_carrier_name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch && !invMatch && !carrierMatch) return false;
      }

      return true;
    },
    [filterMonth, matchesCloudMemberFilter, searchQuery, getCategoryById]
  );

  const scopedAllCloudItems = useMemo(() => {
    return allCloudSynced.filter(item => matchesCloudScopeFilters(item.transaction));
  }, [allCloudSynced, matchesCloudScopeFilters]);

  const scopedAllCloudCount = scopedAllCloudItems.length;

  // 依據當前雲端發票檢視模式（近 24 小時／全部雲端）與月份／成員／搜尋條件計算清單與統計
  const activeCloudSyncedScope = useMemo(() => {
    if (cloudSyncViewMode === 'off') {
      return {
        scopedItems: [] as typeof allCloudSynced,
        total: 0,
        matchedCount: 0,
        importedCount: 0,
        filteredTransactions: [] as Transaction[],
      };
    }

    const scopedItems =
      cloudSyncViewMode === 'unreviewed'
        ? unreviewedCloud14d.filter(item => matchesCloudScopeFilters(item.transaction))
        : cloudSyncViewMode === 'recent24h'
        ? recent24hCloudSynced.filter(item => matchesCloudScopeFilters(item.transaction))
        : scopedAllCloudItems;

    let matchedCount = 0;
    let importedCount = 0;
    for (const item of scopedItems) {
      if (item.syncType === 'matched_cloud') matchedCount++;
      else if (item.syncType === 'cloud_imported') importedCount++;
    }

    const filteredTransactions = scopedItems
      .filter(item => cloudSyncTypeFilter === 'all' || item.syncType === cloudSyncTypeFilter)
      .map(item => item.transaction);

    return {
      scopedItems,
      total: scopedItems.length,
      matchedCount,
      importedCount,
      filteredTransactions,
    };
  }, [
    cloudSyncViewMode,
    cloudSyncTypeFilter,
    unreviewedCloud14d,
    recent24hCloudSynced,
    scopedAllCloudItems,
    matchesCloudScopeFilters,
  ]);

  const effectiveDuplicateFilterActive =
    isDuplicateFilterActive && allHistoryDuplicatePairs.length > 0 && cloudSyncViewMode === 'off';

  const activeDuplicateScope = useMemo(() => {
    if (!effectiveDuplicateFilterActive) {
      return {
        total: 0,
        matchedPairCount: 0,
        invoiceCount: 0,
        manualCount: 0,
        filteredTransactions: [] as Transaction[],
      };
    }

    const monthScopedPairs = memberScopedAllDuplicatePairs.filter((pair) =>
      matchesDuplicatePairMonthFilter(pair, filterMonth)
    );
    const q = searchQuery.trim().toLowerCase();
    const seenIds = new Set<string>();
    const allItems: { tx: Transaction; hasInvoice: boolean }[] = [];

    const pushIfNew = (tx: Transaction, hasInvoice: boolean) => {
      if (!tx || seenIds.has(tx.id)) return;
      if (q) {
        const mMatch = tx.merchant && tx.merchant.toLowerCase().includes(q);
        const nMatch = tx.note && tx.note.toLowerCase().includes(q);
        const cat = getCategoryById(tx.category_id, tx.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        const invMatch = tx.invoice_number && tx.invoice_number.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch && !invMatch) return;
      }
      seenIds.add(tx.id);
      allItems.push({ tx, hasInvoice });
    };

    for (const pair of monthScopedPairs) {
      pushIfNew(pair.invoiceTx, true);
      pushIfNew(pair.manualTx, false);
    }

    allItems.sort((a, b) => (b.tx.transacted_at || '').localeCompare(a.tx.transacted_at || ''));

    let invoiceCount = 0;
    let manualCount = 0;
    for (const item of allItems) {
      if (item.hasInvoice) invoiceCount++;
      else manualCount++;
    }

    const filteredTransactions = allItems
      .filter((item) => {
        if (duplicateSubFilter === 'invoice') return item.hasInvoice;
        if (duplicateSubFilter === 'manual') return !item.hasInvoice;
        return true;
      })
      .map((item) => item.tx);

    return {
      total: allItems.length,
      matchedPairCount: monthScopedPairs.length,
      invoiceCount,
      manualCount,
      filteredTransactions,
    };
  }, [effectiveDuplicateFilterActive, memberScopedAllDuplicatePairs, filterMonth, searchQuery, getCategoryById, duplicateSubFilter]);

  // 依據篩選條件計算 groupedFilteredTransactions (支援方案 C 智慧分流與方案 1 全家/個人置頂)
  const groupedFilteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    // 0. 若啟用雲端發票集中檢視模式（近 24 小時或全部雲端發票），直接呈現對應交易
    if (cloudSyncViewMode !== 'off') {
      const list = activeCloudSyncedScope.filteredTransactions;
      return { collabActivities: [], pinnedMemos: [], normalTransactions: list, all: list };
    }

    // 0.5 若啟用篩選列「疑似重複」純篩選模式，直接複用 activeDuplicateScope（確保月份、成員與搜尋過濾與上方總覽一致）
    if (effectiveDuplicateFilterActive) {
      const list = activeDuplicateScope.filteredTransactions;
      return { collabActivities: [], pinnedMemos: [], normalTransactions: list, all: list };
    }

    // 1. 若篩選為「僅看收支」，直接排除所有 memo（包含置頂）
    if (transactionTypeFilter === 'financial') {
      const list = transactions.filter(t => {
        if (t.type === 'memo') return false;

        if (filterMonth !== 'all') {
          if (!t.transacted_at) return false;
          const d = new Date(t.transacted_at);
          if (isNaN(d.getTime())) return false;
          if (/^\d{4}$/.test(filterMonth)) {
            if (d.getFullYear() !== parseInt(filterMonth, 10)) return false;
          } else {
            const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            if (ym !== filterMonth) return false;
          }
        }

        if (filterMemberId !== 'all') {
          const payer = getMemberById(t.paid_by) || t.payer_profile;
          const targetMember = members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined);
          const isTransferIn = isTransferToMember(t, filterMemberId, targetMember?.display_name, paymentAccounts);
          const isMatch =
            (payer && payer.id === filterMemberId) ||
            t.paid_by === filterMemberId ||
            (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name)) ||
            isTransferIn;
          if (!isMatch) return false;
        }

        if (q) {
          const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
          const nMatch = t.note && t.note.toLowerCase().includes(q);
          const cat = getCategoryById(t.category_id, t.category);
          const cMatch = cat && cat.name.toLowerCase().includes(q);
          if (!mMatch && !nMatch && !cMatch) return false;
        }

        return true;
      });
      return { collabActivities: [], pinnedMemos: [], normalTransactions: list, all: list };
    }

    // 2. 篩選「全部記錄」或「僅看記事」：
    // (A) 尋找未結案之五大協作看板 (點餐、投票、懸賞、採買、包裹)
    // 關鍵架構分流：進行中協作活動天然保證常駐於首頁最上方，不佔用也不受限於常態置頂 5 筆上限！
    const collabActivities = transactions.filter(t => {
      if (t.type !== 'memo' || t.is_settled) return false;
      const parsed = parseMemoNote(t.note);
      if (!isGroupOrderMemo(parsed.title || t.category?.name, t.note)) return false;

      // 成員過濾 (全家共享人人可見；個人專屬視角隔離)
      if (filterMemberId !== 'all') {
        const isFamily = !t.reminder_target || t.reminder_target === 'family';
        if (!isFamily) {
          const payer = getMemberById(t.paid_by) || t.payer_profile;
          const targetMember = members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined);
          const isMatch =
            (payer && payer.id === filterMemberId) ||
            t.paid_by === filterMemberId ||
            (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name));
          if (!isMatch) return false;
        }
      } else {
        if (t.reminder_target === 'personal') {
          const isMine =
            (t.paid_by && t.paid_by === currentUser?.id) ||
            (t.creator_id && t.creator_id === currentUser?.id) ||
            (t.paid_by && currentUser?.display_name && (getMemberById(t.paid_by)?.display_name === currentUser.display_name));
          if (!isMine) return false;
        }
      }

      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch) return false;
      }

      return true;
    }).sort((a, b) => (b.transacted_at || '').localeCompare(a.transacted_at || ''));

    const collabIds = new Set(collabActivities.map(c => c.id));

    // (B) 尋找未完成的常態置頂記事 (排除五大協作活動後，專屬於慢箋藥單、日常備忘等，享有獨立 5 筆全家額度)
    const pinnedMemos = transactions.filter(t => {
      if (collabIds.has(t.id)) return false;
      if (!isMemoPinned(t)) return false;

      // 成員過濾 (方案 1: 全家共享人人可見；個人專屬視角隔離)
      if (filterMemberId !== 'all') {
        const isFamily = !t.reminder_target || t.reminder_target === 'family';
        if (!isFamily) {
          // 個人專屬：必須為本人記錄或指名給本人
          const payer = getMemberById(t.paid_by) || t.payer_profile;
          const targetMember = members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined);
          const isMatch =
            (payer && payer.id === filterMemberId) ||
            t.paid_by === filterMemberId ||
            (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name));
          if (!isMatch) return false;
        }
      } else {
        // 當查看全體「全部」視角時：
        // 全家共享項目對全體家庭成員公開；個人專屬記事僅本人可見，隱藏其他家人的私人備忘
        if (t.reminder_target === 'personal') {
          const isMine =
            (t.paid_by && t.paid_by === currentUser?.id) ||
            (t.creator_id && t.creator_id === currentUser?.id) ||
            (t.paid_by && currentUser?.display_name && (getMemberById(t.paid_by)?.display_name === currentUser.display_name));
          if (!isMine) return false;
        }
      }

      // 關鍵字搜尋過濾
      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch) return false;
      }

      return true;
    }).sort((a, b) => (b.transacted_at || '').localeCompare(a.transacted_at || ''));

    const topIds = new Set([...collabIds, ...pinnedMemos.map(p => p.id)]);

    // (C) 一般時間序列常規過濾 (排除已在上方展示之協作活動與置頂備忘，避免重複渲染)
    const normalTransactions = transactions.filter(t => {
      if (topIds.has(t.id)) return false;
      if (transactionTypeFilter === 'memo' && t.type !== 'memo') return false;

      if (filterMonth !== 'all') {
        if (!t.transacted_at) return false;
        const d = new Date(t.transacted_at);
        if (isNaN(d.getTime())) return false;
        if (/^\d{4}$/.test(filterMonth)) {
          if (d.getFullYear() !== parseInt(filterMonth, 10)) return false;
        } else {
          const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          if (ym !== filterMonth) return false;
        }
      }

      if (filterMemberId !== 'all') {
        const payer = getMemberById(t.paid_by) || t.payer_profile;
        const targetMember = members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined);
        const isTransferIn = isTransferToMember(t, filterMemberId, targetMember?.display_name, paymentAccounts);
        const isMatch =
          (payer && payer.id === filterMemberId) ||
          t.paid_by === filterMemberId ||
          (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name)) ||
          isTransferIn;
        if (!isMatch) return false;
      } else {
        // 全家「全部」視角：個人專屬純記事不打擾其他家庭成員
        if (t.type === 'memo' && t.reminder_target === 'personal') {
          const isMine =
            (t.paid_by && t.paid_by === currentUser?.id) ||
            (t.creator_id && t.creator_id === currentUser?.id) ||
            (t.paid_by && currentUser?.display_name && (getMemberById(t.paid_by)?.display_name === currentUser.display_name));
          if (!isMine) return false;
        }
      }

      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch) return false;
      }

      return true;
    });

    return {
      collabActivities,
      pinnedMemos,
      normalTransactions,
      all: [...collabActivities, ...pinnedMemos, ...normalTransactions],
    };
  }, [transactions, transactionTypeFilter, cloudSyncViewMode, activeCloudSyncedScope, effectiveDuplicateFilterActive, activeDuplicateScope, filterMonth, filterMemberId, searchQuery, getMemberById, getCategoryById, members, currentUser, paymentAccounts]);

  const filteredTransactions = useMemo(() => {
    return groupedFilteredTransactions.all || [];
  }, [groupedFilteredTransactions]);

  const collabActivitiesList = useMemo(() => {
    return groupedFilteredTransactions.collabActivities || [];
  }, [groupedFilteredTransactions]);

  const pinnedMemosList = useMemo(() => {
    return groupedFilteredTransactions.pinnedMemos || [];
  }, [groupedFilteredTransactions]);

  const normalTransactionsList = useMemo(() => {
    return groupedFilteredTransactions.normalTransactions || [];
  }, [groupedFilteredTransactions]);

  const knownMemberNames = useMemo(
    () => members.map((m) => m.display_name).filter(Boolean),
    [members]
  );

  const isFlatMemoDayList = transactionTypeFilter === 'memo';

  const isCompactAllMemoView =
    transactionTypeFilter === 'all' &&
    cloudSyncViewMode === 'off' &&
    !effectiveDuplicateFilterActive;

  const compactMemoExpandScope = `${isCompactAllMemoView ? '1' : '0'}|${filterMonth}|${filterMemberId}`;
  const expandedCompactMemoId =
    expandedCompactMemoState?.scope === compactMemoExpandScope ? expandedCompactMemoState.id : null;

  const combinedTopMemos = useMemo(() => {
    return [...collabActivitiesList, ...pinnedMemosList];
  }, [collabActivitiesList, pinnedMemosList]);

  const visibleTopBoardMemos = useMemo(() => {
    if (combinedTopMemos.length <= 3 || isPinnedExpanded) {
      return combinedTopMemos;
    }
    return combinedTopMemos.slice(0, 3);
  }, [combinedTopMemos, isPinnedExpanded]);

  const getCachedCompactMemoTopY = useCallback((memoId: string): number | null => {
    const rowLayout = compactMemoRowLayoutMapRef.current.get(memoId);
    if (!rowLayout) return null;
    const sectionY =
      rowLayout.sectionKey === 'pinned_board'
        ? topBoardCardYRef.current
        : dayGroupCardYMapRef.current.get(rowLayout.sectionKey);
    if (typeof sectionY !== 'number') return null;
    return ledgerSheetBodyYRef.current + sectionY + rowLayout.y;
  }, []);

  const isMemoOrderBefore = useCallback(
    (prevId: string, nextId: string): boolean => {
      const prevTopY = getCachedCompactMemoTopY(prevId);
      const nextTopY = getCachedCompactMemoTopY(nextId);
      if (prevTopY !== null && nextTopY !== null && Math.abs(prevTopY - nextTopY) > 1) {
        return prevTopY < nextTopY;
      }
      const prevBoardIdx = visibleTopBoardMemos.findIndex((m) => m.id === prevId);
      const nextBoardIdx = visibleTopBoardMemos.findIndex((m) => m.id === nextId);
      if (prevBoardIdx !== -1 && nextBoardIdx !== -1) {
        return prevBoardIdx < nextBoardIdx;
      }
      if (prevBoardIdx !== -1 && nextBoardIdx === -1) {
        return true;
      }
      if (prevBoardIdx === -1 && nextBoardIdx !== -1) {
        return false;
      }
      const prevNormalIdx = normalTransactionsList.findIndex((m) => m.id === prevId);
      const nextNormalIdx = normalTransactionsList.findIndex((m) => m.id === nextId);
      if (prevNormalIdx !== -1 && nextNormalIdx !== -1) {
        return prevNormalIdx < nextNormalIdx;
      }
      return false;
    },
    [getCachedCompactMemoTopY, visibleTopBoardMemos, normalTransactionsList]
  );

  const TOP_BOARD_SECTION_ANCHOR_ID = '__section_top_board__';
  const COLLAB_SECTION_ANCHOR_ID = '__section_collab__';
  const PINNED_SECTION_ANCHOR_ID = '__section_pinned__';

  const measureCompactMemoInScroll = useCallback(
    (memoId: string, onMeasured: (topY: number, height: number) => void) => {
      const bodyNode = ledgerSheetBodyRef.current;

      if (
        memoId === TOP_BOARD_SECTION_ANCHOR_ID ||
        memoId === COLLAB_SECTION_ANCHOR_ID ||
        memoId === PINNED_SECTION_ANCHOR_ID
      ) {
        const targetNode =
          memoId === TOP_BOARD_SECTION_ANCHOR_ID
            ? topBoardCardRef.current
            : memoId === COLLAB_SECTION_ANCHOR_ID
            ? collabSectionHeaderRef.current
            : pinnedSectionHeaderRef.current;
        const fallbackLocalY =
          memoId === TOP_BOARD_SECTION_ANCHOR_ID
            ? topBoardCardYRef.current
            : memoId === COLLAB_SECTION_ANCHOR_ID
            ? collabSectionHeaderYRef.current
            : pinnedSectionHeaderYRef.current;
        const fallbackHeight = memoId === TOP_BOARD_SECTION_ANCHOR_ID ? 48 : 28;
        const fallbackSection = () => {
          onMeasured(ledgerSheetBodyYRef.current + fallbackLocalY, fallbackHeight);
        };
        if (targetNode && bodyNode && typeof (targetNode as any).measureLayout === 'function') {
          try {
            (targetNode as any).measureLayout(
              bodyNode,
              (_x: number, y: number, _w: number, height: number) => {
                if (Number.isFinite(y) && Number.isFinite(height)) {
                  onMeasured(ledgerSheetBodyYRef.current + y, Math.max(height, 1));
                } else {
                  fallbackSection();
                }
              },
              () => {
                fallbackSection();
              }
            );
            return;
          } catch {
            fallbackSection();
            return;
          }
        }
        fallbackSection();
        return;
      }

      const fallbackToCache = () => {
        const cached = compactMemoRowLayoutMapRef.current.get(memoId);
        const topY = getCachedCompactMemoTopY(memoId);
        if (cached && topY !== null && cached.height > 0) {
          onMeasured(topY, cached.height);
        }
      };

      const rowNode = compactMemoRowViewRefs.current.get(memoId);
      if (rowNode && bodyNode && typeof (rowNode as any).measureLayout === 'function') {
        try {
          (rowNode as any).measureLayout(
            bodyNode,
            (_x: number, y: number, _w: number, height: number) => {
              if (Number.isFinite(y) && Number.isFinite(height) && height > 0) {
                onMeasured(ledgerSheetBodyYRef.current + y, height);
              } else {
                fallbackToCache();
              }
            },
            () => {
              fallbackToCache();
            }
          );
          return;
        } catch {
          fallbackToCache();
          return;
        }
      }
      fallbackToCache();
    },
    [getCachedCompactMemoTopY]
  );

  const flushPendingCompactMemoScroll = useCallback(() => {
    const pending = pendingCompactMemoScrollRef.current;
    if (!pending) return;
    if (Date.now() - pending.createdAt > 600) {
      pendingCompactMemoScrollRef.current = null;
      return;
    }

    measureCompactMemoInScroll(pending.memoId, (itemTopY, itemHeight) => {
      const latestPending = pendingCompactMemoScrollRef.current;
      if (!latestPending || latestPending.memoId !== pending.memoId || itemHeight <= 0) return;

      const overlayH = getStickyOverlayHeight();
      const topGap = 10;
      const topClearance = overlayH + topGap;
      const currentScrollY = scrollYRef.current;
      const viewportH = scrollViewHeightRef.current;
      const visibleTopY = currentScrollY + (isHeaderPinnedRef.current ? topClearance : topGap);
      const bottomSafeGap = 96;
      const visibleBottomY = currentScrollY + Math.max(140, viewportH - bottomSafeGap);
      const itemBottomY = itemTopY + itemHeight;
      const maxScrollY =
        contentHeightRef.current > 0 && viewportH > 0
          ? Math.max(0, contentHeightRef.current - viewportH)
          : Number.POSITIVE_INFINITY;
      const topAlignedTargetY = Math.min(maxScrollY, Math.max(0, itemTopY - topClearance));

      let nextY: number | null = null;
      let animated = false;

      if (latestPending.mode === 'expand') {
        if (latestPending.prevExpandedAbove || itemTopY < visibleTopY - 2) {
          nextY = topAlignedTargetY;
          animated = !latestPending.prevExpandedAbove;
        } else if (viewportH > 0 && itemBottomY > visibleBottomY) {
          if (itemHeight <= viewportH - topClearance - bottomSafeGap) {
            nextY = Math.min(
              topAlignedTargetY,
              Math.min(maxScrollY, Math.max(0, itemBottomY - (viewportH - bottomSafeGap)))
            );
          } else {
            nextY = topAlignedTargetY;
          }
          animated = true;
        }
      } else if (itemTopY < visibleTopY - 2) {
        nextY = topAlignedTargetY;
        animated = false;
      }

      if (nextY !== null && Math.abs(nextY - currentScrollY) > 2) {
        activeScrollRef.current?.scrollTo({ y: nextY, animated });
        if (!animated) {
          scrollYRef.current = nextY;
          onScrollYChange?.(nextY);
          recomputeHeaderPinned();
        }
      }

      pendingCompactMemoScrollRef.current = null;
    });
  }, [
    activeScrollRef,
    getStickyOverlayHeight,
    measureCompactMemoInScroll,
    onScrollYChange,
    recomputeHeaderPinned,
  ]);

  const scheduleCompactMemoScrollSync = useCallback(() => {
    if (compactMemoScrollRafRef.current !== null) {
      cancelAnimationFrame(compactMemoScrollRafRef.current);
      compactMemoScrollRafRef.current = null;
    }
    const raf1 = requestAnimationFrame(() => {
      const raf2 = requestAnimationFrame(() => {
        compactMemoScrollRafRef.current = null;
        flushPendingCompactMemoScroll();
      });
      compactMemoScrollRafRef.current = raf2;
    });
    compactMemoScrollRafRef.current = raf1;
  }, [flushPendingCompactMemoScroll]);

  useEffect(() => {
    return () => {
      if (compactMemoScrollRafRef.current !== null) {
        cancelAnimationFrame(compactMemoScrollRafRef.current);
        compactMemoScrollRafRef.current = null;
      }
      pendingCompactMemoScrollRef.current = null;
    };
  }, []);

  const handleToggleExpandCompactMemo = useCallback(
    (memoId: string) => {
      const prevId = expandedCompactMemoId;
      if (prevId === memoId) {
        pendingCompactMemoScrollRef.current = {
          memoId,
          mode: 'collapse',
          prevExpandedAbove: false,
          createdAt: Date.now(),
        };
        setExpandedCompactMemoState(null);
      } else {
        const prevExpandedAbove = Boolean(prevId && prevId !== memoId && isMemoOrderBefore(prevId, memoId));
        pendingCompactMemoScrollRef.current = {
          memoId,
          mode: 'expand',
          prevExpandedAbove,
          createdAt: Date.now(),
        };
        setExpandedCompactMemoState({ scope: compactMemoExpandScope, id: memoId });
      }
      scheduleCompactMemoScrollSync();
    },
    [compactMemoExpandScope, expandedCompactMemoId, isMemoOrderBefore, scheduleCompactMemoScrollSync]
  );

  const clearExpandedCompactMemo = useCallback(
    (collapsedMemoId?: string) => {
      if (collapsedMemoId) {
        pendingCompactMemoScrollRef.current = {
          memoId: collapsedMemoId,
          mode: 'collapse',
          prevExpandedAbove: false,
          createdAt: Date.now(),
        };
        setExpandedCompactMemoState(null);
        scheduleCompactMemoScrollSync();
      } else {
        pendingCompactMemoScrollRef.current = null;
        setExpandedCompactMemoState(null);
      }
    },
    [scheduleCompactMemoScrollSync]
  );

  const setCompactMemoRowRef = useCallback((memoId: string, node: View | null) => {
    if (node) {
      compactMemoRowViewRefs.current.set(memoId, node);
    } else {
      compactMemoRowViewRefs.current.delete(memoId);
    }
  }, []);

  const handleCompactMemoRowLayout = useCallback(
    (memoId: string, sectionKey: string, y: number, height: number) => {
      compactMemoRowLayoutMapRef.current.set(memoId, { sectionKey, y, height });
      if (pendingCompactMemoScrollRef.current?.memoId === memoId) {
        scheduleCompactMemoScrollSync();
      }
    },
    [scheduleCompactMemoScrollSync]
  );

  const scheduleSectionCollapseScroll = useCallback(
    (sectionAnchorId: string) => {
      pendingCompactMemoScrollRef.current = {
        memoId: sectionAnchorId,
        mode: 'collapse',
        prevExpandedAbove: false,
        createdAt: Date.now(),
      };
      scheduleCompactMemoScrollSync();
    },
    [scheduleCompactMemoScrollSync]
  );

  // 進行中協作防霸屏折疊：預設常駐前 2 筆，超過 2 筆時折疊收合
  const visibleCollabActivities = useMemo(() => {
    if (collabActivitiesList.length <= 2 || isCollabExpanded) {
      return collabActivitiesList;
    }
    return collabActivitiesList.slice(0, 2);
  }, [collabActivitiesList, isCollabExpanded]);

  // 首頁置頂防霸屏折疊：預設常駐前 2 筆最新置頂記事，超過 2 筆時折疊收合
  const visiblePinnedMemos = useMemo(() => {
    if (pinnedMemosList.length <= 2 || isPinnedExpanded) {
      return pinnedMemosList;
    }
    return pinnedMemosList.slice(0, 2);
  }, [pinnedMemosList, isPinnedExpanded]);

  const displayedNormalTransactions = useMemo(() => {
    return normalTransactionsList.slice(0, displayCount);
  }, [normalTransactionsList, displayCount]);

  const displayedTransactions = useMemo(() => {
    if (isCompactAllMemoView) {
      return [...visibleTopBoardMemos, ...displayedNormalTransactions];
    }
    return [...visibleCollabActivities, ...visiblePinnedMemos, ...displayedNormalTransactions];
  }, [
    isCompactAllMemoView,
    visibleTopBoardMemos,
    visibleCollabActivities,
    visiblePinnedMemos,
    displayedNormalTransactions,
  ]);

  // 預先建立記事與交易雙向關聯索引表，避免單筆卡片渲染重複掃描整份明細陣列
  const { linkedMemoByTxId, linkedTargetsByMemoId } = useMemo(() => {
    const byId = new Map<string, Transaction>();
    transactions.forEach(t => {
      byId.set(t.id, t);
    });

    const memoByTx = new Map<string, Transaction>();
    const targetsByMemo = new Map<string, Transaction[]>();

    transactions.forEach(t => {
      if (t.type !== 'memo') return;
      const targets: Transaction[] = [];
      if (t.linked_transaction_id) {
        const direct = byId.get(t.linked_transaction_id);
        if (direct) {
          targets.push(direct);
          if (direct.type !== 'memo' && !memoByTx.has(direct.id)) {
            memoByTx.set(direct.id, t);
          }
        }
      }
      targetsByMemo.set(t.id, targets);
    });

    transactions.forEach(t => {
      if (t.linked_transaction_id) {
        const linkedOwner = byId.get(t.linked_transaction_id);
        if (linkedOwner) {
          if (t.type !== 'memo' && linkedOwner.type === 'memo' && !memoByTx.has(t.id)) {
            memoByTx.set(t.id, linkedOwner);
          }
          if (linkedOwner.type === 'memo' && t.id !== linkedOwner.id) {
            const list = targetsByMemo.get(linkedOwner.id);
            if (list && !list.some(existing => existing.id === t.id)) {
              list.push(t);
            }
          }
        }
      }
    });

    return { linkedMemoByTxId: memoByTx, linkedTargetsByMemoId: targetsByMemo };
  }, [transactions]);

  // 計算各日收支小計與已展開清單的按日分組結構
  const todayYmd = getLocalDateYmd();
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayYmd = `${yesterdayDate.getFullYear()}-${String(yesterdayDate.getMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`;
  const currentYearNum = new Date().getFullYear();

  const dailySummaryMap = useMemo(() => {
    const map = new Map<string, { expense: number; income: number; memoCount: number }>();
    const isMemberFilter = filterMemberId !== 'all';
    const targetMember = isMemberFilter
      ? (members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined))
      : undefined;

    normalTransactionsList.forEach(t => {
      const ymd = getLocalDateKeyFromIso(t.transacted_at);
      let entry = map.get(ymd);
      if (!entry) {
        entry = { expense: 0, income: 0, memoCount: 0 };
        map.set(ymd, entry);
      }
      if (t.type === 'expense') {
        entry.expense += Number(t.amount);
      } else if (t.type === 'income') {
        entry.income += Number(t.amount);
      } else if (t.type === 'memo') {
        entry.memoCount += 1;
      } else if (t.type === 'transfer') {
        const fee = getTransferFeeAmount(t);
        if (isMemberFilter) {
          const isTransferIn = isTransferToMember(t, filterMemberId, targetMember?.display_name, paymentAccounts);
          const isTransferOut = t.paid_by === filterMemberId;
          if (isTransferIn && !isTransferOut) {
            entry.income += Number(t.amount);
          } else if (isTransferOut && !isTransferIn) {
            entry.expense += Number(t.amount);
          }
          if (fee > 0 && isMatchedToTargetMember(t.paid_by, filterMemberId)) {
            entry.expense += fee;
          }
        } else if (fee > 0) {
          entry.expense += fee;
        }
      }
    });

    return map;
  }, [normalTransactionsList, filterMemberId, members, currentUser, paymentAccounts, isMatchedToTargetMember]);

  const groupedNormalTransactions = useMemo(() => {
    const groupsMap = new Map<string, {
      ymd: string;
      label: string;
      items: Transaction[];
      expense: number;
      income: number;
      memoCount: number;
    }>();

    displayedNormalTransactions.forEach(item => {
      const ymd = getLocalDateKeyFromIso(item.transacted_at);
      let group = groupsMap.get(ymd);
      if (!group) {
        const summary = dailySummaryMap.get(ymd) || { expense: 0, income: 0, memoCount: 0 };
        group = {
          ymd,
          label: formatDayGroupLabel(ymd, todayYmd, yesterdayYmd, currentYearNum),
          items: [],
          expense: summary.expense,
          income: summary.income,
          memoCount: summary.memoCount,
        };
        groupsMap.set(ymd, group);
      }
      group.items.push(item);
    });

    return Array.from(groupsMap.values());
  }, [displayedNormalTransactions, dailySummaryMap, todayYmd, yesterdayYmd, currentYearNum]);

  // 共用置頂切換處理（協作看板、置頂區與常規明細共用）
  const handleTogglePinMemo = useCallback(async (tx: Transaction) => {
    const parsed = parseMemoNote(tx.note);
    if (isGroupOrderMemo(parsed.title || tx.category?.name, tx.note)) {
      showAlert(
        '協作活動進行中',
        '此為進行中之家庭協作活動看板，系統已自動常駐於首頁最上方，拍板結案後將自動歸檔，不需也不佔用置頂名額。'
      );
      return;
    }
    const currentlyPinned = isMemoPinned(tx);
    if (!currentlyPinned) {
      const targetScope = tx.reminder_target === 'personal' ? 'personal' : 'family';
      const quota = checkMemoPinQuota(transactions, {
        targetScope,
        memberId: tx.paid_by || currentUser?.id,
        excludeTxId: tx.id,
      });
      if (!quota.canPin) {
        showAlert(
          targetScope === 'personal' ? '個人置頂已達上限' : '全家置頂已達上限',
          quota.errorMessage || '置頂已達 5 筆上限，請先辦妥或取消現有置頂事項。'
        );
        return;
      }
    }
    await updateTransaction(tx.id, { is_pinned: !currentlyPinned });
  }, [transactions, currentUser?.id, updateTransaction]);

  // 篩選出當前成員尚未按「👌 收到」的未結案家庭留言（重要優先、新到舊），統一彙整於首頁智慧提醒底座第 1 條（絕不爆版）
  const pendingFamilyNotices = useMemo(() => {
    const items: Array<{
      tx: Transaction;
      notice: NoticeBoardSummary;
      senderName: string;
      snippet: string;
      targetLabel: string;
    }> = [];

    transactions.forEach((tx) => {
      if (tx.type !== 'memo' || tx.is_settled) return;
      const parsed = parseMemoNote(tx.note, tx.category?.name, tx.category?.icon);
      if (!isGroupOrderMemo(parsed.title || tx.category?.name, tx.note)) return;
      const summary = computeGroupOrderSummary(
        tx.note || '',
        parsed.title || tx.category?.name,
        getEffectiveMemoReminderDate(tx) || tx.transacted_at || tx.created_at,
        knownMemberNames
      );
      if (summary.mode !== 'notice' || !summary.noticeInfo) return;

      const ackStatus = resolveNoticeAckStatus({
        tx,
        notice: summary.noticeInfo,
        members,
        currentUser,
      });
      if (!ackStatus.needsCurrentUserAck) return;

      const rawSnippet = (summary.noticeInfo.bodyText || summary.storeName || parsed.title || '家庭留言')
        .split('\n')
        .map(l => l.trim())
        .find(Boolean) || '家庭留言';
      const targetLabel = !summary.noticeInfo.isAllFamily && summary.noticeInfo.targetNames.length > 0
        ? `給 ${summary.noticeInfo.targetNames.join('、')}`
        : '全體家人';

      items.push({
        tx,
        notice: summary.noticeInfo,
        senderName: ackStatus.senderName,
        snippet: rawSnippet,
        targetLabel,
      });
    });

    return items.sort((a, b) => {
      if (a.notice.isImportant !== b.notice.isImportant) {
        return a.notice.isImportant ? -1 : 1;
      }
      return (b.tx.transacted_at || b.tx.created_at || '').localeCompare(a.tx.transacted_at || a.tx.created_at || '');
    });
  }, [transactions, knownMemberNames, members, currentUser]);

  const activeNoticeModalData = useMemo(() => {
    if (!activeNoticeModalTxId) return null;
    const tx = transactions.find(t => t.id === activeNoticeModalTxId);
    if (!tx) return null;
    const parsed = parseMemoNote(tx.note, tx.category?.name, tx.category?.icon);
    const summary = computeGroupOrderSummary(
      tx.note || '',
      parsed.title || tx.category?.name,
      getEffectiveMemoReminderDate(tx) || tx.transacted_at || tx.created_at,
      knownMemberNames
    );
    if (summary.mode !== 'notice') return null;
    return { tx, parsed, summary };
  }, [activeNoticeModalTxId, transactions, knownMemberNames]);

  // 上方智慧提醒狀態與搜尋列待辦角標資訊
  const headerNoticeInfo = useMemo(() => {
    return buildHeaderNoticeInfo({
      transactions,
      pendingMemos,
      pendingBills: currentFilterPendingBills,
      filterMemberId,
      currentUser,
      members,
      isPrivacyMaskActive,
    });
  }, [transactions, pendingMemos, currentFilterPendingBills, filterMemberId, currentUser, members, isPrivacyMaskActive]);

  const handleToggleNoticeDock = useCallback(() => {
    setIsNoticeDockExpanded(prev => {
      const next = !prev;
      if (next) setIsAssetSectionExpanded(false);
      return next;
    });
  }, []);

  const handleCollapseNoticeDock = useCallback(() => {
    setIsNoticeDockExpanded(false);
  }, []);

  // 每分鐘與 App 回到前景時推進時鐘刻度，讓課表提醒能於接送緩衝結束後即時自動切換
  const [noticeClockMinute, setNoticeClockMinute] = useState(() =>
    Math.floor(Date.now() / 60000)
  );
  useEffect(() => {
    const syncClockMinute = () => {
      const next = Math.floor(Date.now() / 60000);
      setNoticeClockMinute((prev) => (prev === next ? prev : next));
    };
    const intervalId = setInterval(syncClockMinute, 30000);
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncClockMinute();
    });
    return () => {
      clearInterval(intervalId);
      appStateSub.remove();
    };
  }, []);

  // 整合式智慧提醒底座資料清單（依急迫度排序：帳單 -> 待辦/協作 -> 發票核對 -> 重複整理 -> 定期備份）
  const smartNoticeItems = useMemo<SmartNoticeItem[]>(() => {
    const list: SmartNoticeItem[] = [];

    if (pendingFamilyNotices.length > 0) {
      const top = pendingFamilyNotices[0];
      const count = pendingFamilyNotices.length;
      const importantCount = pendingFamilyNotices.filter(n => n.notice.isImportant).length;
      const hasImportant = importantCount > 0;
      if (count === 1) {
        list.push({
          id: 'family_notice',
          icon: top.notice.isImportant ? '🚨' : '📢',
          tone: top.notice.isImportant ? 'danger' : 'warning',
          tickerText: `${top.senderName}：${top.snippet}`,
          expandedTitle: `${top.notice.isImportant ? '重要家庭留言' : '家庭留言'} · ${top.senderName}`,
          expandedSubtext: `${top.targetLabel} · ${top.snippet}`,
          trailingBadge: '待確認',
          actionLabel: '👌 去確認',
          onPress: () => setActiveNoticeModalTxId(top.tx.id),
        });
      } else {
        list.push({
          id: 'family_notice',
          icon: hasImportant ? '🚨' : '📢',
          tone: hasImportant ? 'danger' : 'warning',
          tickerText: `${count} 則留言待確認 · ${top.senderName}：${top.snippet}`,
          expandedTitle: `${count} 則家庭留言待確認${importantCount > 0 ? `（含${importantCount}則重要）` : ''}`,
          expandedSubtext: `最新：${top.senderName}「${top.snippet}」`,
          trailingBadge: `${count}則待確認`,
          actionLabel: '查看確認',
          onPress: () => setActiveNoticeModalTxId(top.tx.id),
        });
      }
    }

    if (headerNoticeInfo.hasPendingBills && currentFilterPendingBills.length > 0) {
      const billCount = currentFilterPendingBills.length;
      const billOverdueCount = headerNoticeInfo.billOverdueCount;
      const billExpandedTitle =
        billCount === 1
          ? billOverdueCount > 0
            ? '1 筆帳單待繳 (已逾期)'
            : '1 筆帳單待繳'
          : billOverdueCount > 0
            ? `${billCount} 筆帳單待繳 (逾期${billOverdueCount}筆)`
            : `${billCount} 筆帳單待繳`;
      list.push({
        id: 'bill',
        icon: '🗓️',
        tone: 'danger',
        tickerText: headerNoticeInfo.billFullTitle,
        expandedTitle: billExpandedTitle,
        expandedSubtext: headerNoticeInfo.billFullSubtext,
        trailingBadge: headerNoticeInfo.billFullBadge,
        actionLabel: '去繳費',
        onPress: () => {
          if (filterMemberId === 'all') {
            onOpenRecurringModal('all', undefined, 'pending');
          } else if (headerNoticeInfo.isMe) {
            onOpenRecurringModal('my', undefined, 'pending');
          } else {
            onOpenRecurringModal('all', filterMemberId, 'pending');
          }
        },
      });
    }

    if (headerNoticeInfo.hasMemoNotice) {
      list.push({
        id: 'memo',
        icon: headerNoticeInfo.chipIcon,
        tone: 'warning',
        tickerText: headerNoticeInfo.memoFullTitle,
        expandedTitle: headerNoticeInfo.memoTitle,
        expandedSubtext: headerNoticeInfo.memoFullSubtext,
        trailingBadge: headerNoticeInfo.memoFullBadge,
        actionLabel: '查看',
        onPress: () => onOpenMemoTodoModal(),
      });
    }

    const timetableNotice = buildSmartNoticeTimetableSummary(
      timetables,
      members,
      currentUser,
      new Date(noticeClockMinute * 60000)
    );
    if (timetableNotice && onOpenTimetableModal) {
      list.push({
        id: 'timetable',
        icon: '🎒',
        tone: 'teal',
        tickerText: timetableNotice.tickerText,
        expandedTitle: timetableNotice.expandedTitle,
        expandedSubtext: timetableNotice.expandedSubtext,
        trailingBadge: timetableNotice.trailingBadge,
        actionLabel: '看課表',
        onPress: onOpenTimetableModal,
      });
    }

    if (memberScopedUnreviewedStats.total > 0) {
      const { total, matchedCount, importedCount } = memberScopedUnreviewedStats;
      const tickerDetail =
        matchedCount > 0 && importedCount > 0
          ? `補${matchedCount} 新${importedCount}`
          : matchedCount > 0
          ? `補齊 ${matchedCount} 筆`
          : `新增 ${importedCount} 筆`;
      const expandedDetail =
        matchedCount > 0 && importedCount > 0
          ? `自動補齊 ${matchedCount} 筆 · 雲端新增 ${importedCount} 筆`
          : matchedCount > 0
          ? `自動補齊 ${matchedCount} 筆`
          : `雲端新增 ${importedCount} 筆`;
      const isReviewingUnreviewed = cloudSyncViewMode === 'unreviewed';
      list.push({
        id: 'invoice',
        icon: '🔍',
        tone: 'info',
        tickerText: isReviewingUnreviewed
          ? `發票核對中 (${total} 筆) · 點此結束`
          : `${total} 筆發票待核對 · ${tickerDetail}`,
        expandedTitle: isReviewingUnreviewed ? `發票核對中 (${total} 筆)` : `${total} 筆發票待核對`,
        expandedSubtext: expandedDetail,
        actionLabel: isReviewingUnreviewed ? '結束核對' : '開始核對',
        onPress: () => {
          if (isReviewingUnreviewed) {
            setCloudSyncViewMode('off');
            setCloudSyncTypeFilter('all');
          } else {
            setIsDuplicateFilterActive(false);
            setDuplicateSubFilter('all');
            setFilterMonth('all');
            setCloudSyncTypeFilter('all');
            setCloudSyncViewMode('unreviewed');
          }
        },
      });
    }

    if (recentDuplicatePairs.length > 0) {
      const dupText = `偵測到 ${recentDuplicatePairs.length} 組疑似重複消費`;
      list.push({
        id: 'duplicate',
        icon: '🔗',
        tone: 'primary',
        tickerText: dupText,
        expandedTitle: dupText,
        actionLabel: '立即整理',
        onPress: () => onOpenDuplicateMergeModal?.(),
      });
    }

    if (showBackupBanner) {
      list.push({
        id: 'backup',
        icon: '☁️',
        tone: 'success',
        tickerText:
          daysSinceLastBackup === null
            ? '帳本尚未備份 · 建議存檔雲端'
            : `已 ${daysSinceLastBackup} 天未備份 · 點此立即存檔`,
        expandedTitle:
          daysSinceLastBackup === null
            ? '帳本尚未備份'
            : '定期備份提醒',
        expandedSubtext:
          daysSinceLastBackup === null
            ? `已有 ${transactions.length} 筆明細 · 建議存檔雲端`
            : `每 ${autoBackupInterval} 天提醒 · 已間隔 ${daysSinceLastBackup} 天`,
        actionLabel: '立即備份',
        dismissLabel: '✕ 稍後',
        hasExpandableDetail: true,
        onPress: () => onOpenExportModal('json'),
        onDismiss: () => setIsReminderDismissed(true),
      });
    }

    return list;
  }, [
    pendingFamilyNotices,
    headerNoticeInfo,
    currentFilterPendingBills,
    filterMemberId,
    onOpenRecurringModal,
    onOpenMemoTodoModal,
    timetables,
    members,
    currentUser,
    noticeClockMinute,
    onOpenTimetableModal,
    cloudSyncViewMode,
    memberScopedUnreviewedStats,
    setFilterMonth,
    setCloudSyncTypeFilter,
    setCloudSyncViewMode,
    recentDuplicatePairs.length,
    onOpenDuplicateMergeModal,
    showBackupBanner,
    daysSinceLastBackup,
    transactions.length,
    autoBackupInterval,
    onOpenExportModal,
  ]);

  const effectiveNoticeDockExpanded = isNoticeDockExpanded && smartNoticeItems.length > 0;

  const defaultMemberId = currentUser?.id || 'all';
  const isScopeFiltered =
    filterMonth !== currentMonthYm ||
    filterMemberId !== defaultMemberId ||
    !!searchQuery.trim() ||
    cloudSyncViewMode !== 'off' ||
    effectiveDuplicateFilterActive;
  const isFiltered = isScopeFiltered || transactionTypeFilter !== 'all';
  const scopedTotalCount =
    cloudSyncViewMode !== 'off'
      ? activeCloudSyncedScope.total
      : effectiveDuplicateFilterActive
      ? activeDuplicateScope.total
      : typeCountStats.all;
  const isSingleMonthFilter = /^\d{4}-\d{2}$/.test(filterMonth);
  const maxSelectableMonthYm = useMemo(() => {
    const firstYm = availableMonths[0]?.ym;
    return firstYm && firstYm > currentMonthYm ? firstYm : currentMonthYm;
  }, [availableMonths, currentMonthYm]);
  const canGoNextMonth = isSingleMonthFilter && filterMonth < maxSelectableMonthYm;

  // 上方收支總覽來源（一般模式下依月份／成員／搜尋計算，不受底下「全部／收支／記事」切換而歸零或跳動高度）
  const summarySourceTransactions = useMemo(() => {
    if (cloudSyncViewMode !== 'off') {
      return activeCloudSyncedScope.filteredTransactions;
    }
    if (effectiveDuplicateFilterActive) {
      return activeDuplicateScope.filteredTransactions;
    }

    const q = searchQuery.trim().toLowerCase();
    const targetMember = filterMemberId !== 'all'
      ? (members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined))
      : undefined;

    return transactions.filter(t => {
      if (t.type === 'memo') return false;

      if (filterMonth !== 'all') {
        if (!t.transacted_at) return false;
        const d = new Date(t.transacted_at);
        if (isNaN(d.getTime())) return false;
        if (/^\d{4}$/.test(filterMonth)) {
          if (d.getFullYear() !== parseInt(filterMonth, 10)) return false;
        } else {
          const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          if (ym !== filterMonth) return false;
        }
      }

      if (filterMemberId !== 'all') {
        const payer = getMemberById(t.paid_by) || t.payer_profile;
        const isTransferIn = isTransferToMember(t, filterMemberId, targetMember?.display_name, paymentAccounts);
        const isMatch =
          (payer && payer.id === filterMemberId) ||
          t.paid_by === filterMemberId ||
          (targetMember && (payer?.display_name === targetMember.display_name || (t as any).payer_name === targetMember.display_name)) ||
          isTransferIn;
        if (!isMatch) return false;
      }

      if (q) {
        const mMatch = t.merchant && t.merchant.toLowerCase().includes(q);
        const nMatch = t.note && t.note.toLowerCase().includes(q);
        const cat = getCategoryById(t.category_id, t.category);
        const cMatch = cat && cat.name.toLowerCase().includes(q);
        if (!mMatch && !nMatch && !cMatch) return false;
      }

      return true;
    });
  }, [cloudSyncViewMode, activeCloudSyncedScope, effectiveDuplicateFilterActive, activeDuplicateScope, transactions, filterMonth, filterMemberId, searchQuery, members, currentUser, getMemberById, getCategoryById, paymentAccounts]);

  // 收支總計
  const displaySummary = useMemo(() => {
    let totalExpense = 0;
    let totalIncome = 0;
    let personalTransferIn = 0;
    let personalTransferOut = 0;

    const targetMember = filterMemberId !== 'all'
      ? (members.find(m => m.id === filterMemberId) || (currentUser?.id === filterMemberId ? currentUser : undefined))
      : undefined;

    summarySourceTransactions.forEach(t => {
      if (t.type === 'expense') {
        totalExpense += Number(t.amount);
      } else if (t.type === 'income') {
        totalIncome += Number(t.amount);
      } else if (t.type === 'transfer') {
        const fee = getTransferFeeAmount(t);
        if (filterMemberId !== 'all') {
          const isTransferIn = isTransferToMember(t, filterMemberId, targetMember?.display_name, paymentAccounts);
          const isTransferOut = t.paid_by === filterMemberId;
          if (isTransferIn && !isTransferOut) {
            personalTransferIn += Number(t.amount);
          } else if (isTransferOut && !isTransferIn) {
            personalTransferOut += Number(t.amount);
          }
          if (fee > 0 && isMatchedToTargetMember(t.paid_by, filterMemberId)) {
            totalExpense += fee;
          }
        } else if (fee > 0) {
          totalExpense += fee;
        }
      }
    });

    const isMemberFilter = filterMemberId !== 'all';
    const effectiveIncome = isMemberFilter ? (totalIncome + personalTransferIn) : totalIncome;
    const effectiveExpense = isMemberFilter ? (totalExpense + personalTransferOut) : totalExpense;
    const netBalance = effectiveIncome - effectiveExpense;

    return {
      totalExpense,
      totalIncome,
      personalTransferIn,
      personalTransferOut,
      effectiveIncome,
      effectiveExpense,
      netBalance,
      isMemberFilter,
    };
  }, [summarySourceTransactions, filterMemberId, members, currentUser, paymentAccounts, isMatchedToTargetMember]);

  const selectedMember = members.find(m => m.id === filterMemberId);
  const selectedMonthObj = availableMonths.find(m => m.ym === filterMonth);

  const cloudScopeLabel = useMemo(() => {
    if (filterMonth === 'all' && filterMemberId === 'all') return '';
    const parts: string[] = [];
    if (filterMonth !== 'all') {
      if (filterMonth === currentMonthYm) {
        parts.push('本月');
      } else if (/^\d{4}$/.test(filterMonth)) {
        const y = parseInt(filterMonth, 10);
        parts.push(y === currentYearNum ? '今年' : `${y}年`);
      } else if (filterMonth.includes('-')) {
        const [yStr, mStr] = filterMonth.split('-');
        const y = parseInt(yStr, 10);
        const m = parseInt(mStr, 10);
        parts.push(y === currentYearNum ? `${m}月` : `${y}/${m}月`);
      }
    }
    if (filterMemberId !== 'all') {
      if (filterMemberId === currentUser?.id) {
        const rawName = currentUser?.display_name || '我';
        parts.push(rawName.replace(/\s*\(我\)$/, ''));
      } else if (selectedMember?.display_name) {
        parts.push(selectedMember.display_name);
      }
    }
    return parts.join('·');
  }, [filterMonth, filterMemberId, currentMonthYm, currentYearNum, currentUser, selectedMember]);

  const summaryCardTitle = useMemo(() => {
    if (cloudSyncViewMode !== 'off') {
      const baseTitle = cloudSyncViewMode === 'unreviewed'
        ? (cloudScopeLabel ? `🔍 ${cloudScopeLabel} 待核對發票` : '🔍 待核對雲端發票')
        : cloudSyncViewMode === 'recent24h'
        ? (cloudScopeLabel ? `✨ ${cloudScopeLabel} 近 24h 雲端` : '✨ 近 24 小時雲端異動')
        : (cloudScopeLabel ? `☁️ ${cloudScopeLabel} 雲端發票` : '☁️ 全部雲端發票');
      if (cloudSyncTypeFilter === 'matched_cloud') return `${baseTitle} · 僅補齊`;
      if (cloudSyncTypeFilter === 'cloud_imported') return `${baseTitle} · 僅新增`;
      return baseTitle;
    }
    if (effectiveDuplicateFilterActive) {
      const pairCount = activeDuplicateScope.matchedPairCount;
      const baseTitle = cloudScopeLabel
        ? `🔗 ${cloudScopeLabel} 疑似重複 (${pairCount} 組)`
        : `🔗 疑似重複消費 (${pairCount} 組)`;
      if (duplicateSubFilter === 'invoice') return `${baseTitle} · 有發票`;
      if (duplicateSubFilter === 'manual') return `${baseTitle} · 無發票`;
      return baseTitle;
    }
    if (searchQuery.trim()) {
      return `🔍「${searchQuery.trim()}」消費總覽`;
    }
    const isMe = filterMemberId === currentUser?.id;
    if (filterMonth === currentMonthYm && filterMemberId === 'all') {
      return '本月全家總覽';
    }
    if (filterMonth === currentMonthYm && isMe) {
      return `本月「${currentUser?.display_name || '我'}」收支總覽`;
    }
    if (filterMonth === 'all' && filterMemberId === 'all') {
      return '全部歷史家庭總覽';
    }
    if (filterMonth === 'all' && isMe) {
      return `全部歷史「${currentUser?.display_name || '我'}」總覽`;
    }
    const parts: string[] = [];
    if (filterMonth === 'all') {
      parts.push('全部歷史');
    } else if (/^\d{4}$/.test(filterMonth)) {
      const year = parseInt(filterMonth, 10);
      const nowY = new Date().getFullYear();
      parts.push(year === nowY ? `今年 (${year} 全年)` : `${year} 全年`);
    } else if (selectedMonthObj) {
      parts.push(selectedMonthObj.label);
    } else if (filterMonth && filterMonth.includes('-')) {
      const p = filterMonth.split('-');
      parts.push(`${p[0]} 年 ${parseInt(p[1], 10)} 月`);
    }
    if (filterMemberId !== 'all') {
      if (isMe) {
        parts.push(`${currentUser?.display_name || '我'} (本機)`);
      } else if (selectedMember) {
        parts.push(selectedMember.display_name);
      }
    } else {
      parts.push('全體成員');
    }
    return `${parts.join(' ‧ ')} 總覽`;
  }, [cloudSyncViewMode, cloudSyncTypeFilter, cloudScopeLabel, effectiveDuplicateFilterActive, activeDuplicateScope.matchedPairCount, duplicateSubFilter, filterMonth, filterMemberId, searchQuery, currentMonthYm, selectedMonthObj, selectedMember, currentUser]);

  const resetFilters = () => {
    setFilterMonth(currentMonthYm);
    setFilterMemberId(currentUser?.id || 'all');
    setSearchQuery('');
    setTransactionTypeFilter('all');
    setCloudSyncViewMode('off');
    setCloudSyncTypeFilter('all');
    setIsDuplicateFilterActive(false);
    setDuplicateSubFilter('all');
    clearExpandedCompactMemo();
  };

  const invoiceLotteryStats = useMemo(() => {
    let wonCount = 0;
    transactions.forEach(t => {
      if (t.invoice_number) {
        const pk = t.transacted_at ? getInvoicePeriodKey(t.transacted_at).periodKey : (t.invoice_period || '');
        if (t.invoice_status === 'claimed' || isInvoiceClaimExpired(pk)) {
          return;
        }
        if (t.invoice_status === 'won') {
          wonCount++;
        } else {
          const res = checkInvoiceWinning(t.invoice_number, pk);
          if (res.isWon) wonCount++;
        }
      }
    });
    return { wonCount };
  }, [transactions]);

  // 方向 1：預算進度內嵌與資產淨值折疊計算
  const budgetProgress = useMemo(() => {
    return getBudgetProgress(filterMonth === 'all' ? undefined : filterMonth, filterMemberId);
  }, [getBudgetProgress, filterMonth, filterMemberId]);

  const netWorthSummary = useMemo(() => {
    return getNetWorthSummary(filterMemberId);
  }, [getNetWorthSummary, filterMemberId]);

  const maskedNetWorth = useMemo(() => {
    if (isPrivacyMaskActive) return 'NT$ ••••••';
    return `NT$ ${netWorthSummary.netWorth.toLocaleString()}`;
  }, [isPrivacyMaskActive, netWorthSummary.netWorth]);

  const compactMaskedNetWorth = useMemo(() => {
    if (isPrivacyMaskActive) return '$••••••';
    return netWorthSummary.netWorth < 0
      ? `-$${Math.abs(netWorthSummary.netWorth).toLocaleString()}`
      : `$${netWorthSummary.netWorth.toLocaleString()}`;
  }, [isPrivacyMaskActive, netWorthSummary.netWorth]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshLedger();
    } finally {
      setNowTimestamp(Date.now());
      setIsRefreshing(false);
    }
  };

  const renderTypeFilterTabs = () => (
    <View
      style={[
        styles.typeFilterInlineContainer,
        {
          backgroundColor: isDark ? colors.background.root : colors.background.cardSubtle,
          borderColor: colors.border.default,
          borderWidth: 1,
        },
      ]}
    >
      {cloudSyncViewMode === 'off' && !effectiveDuplicateFilterActive ? (
        <>
          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              transactionTypeFilter === 'all' && styles.typeFilterInlineTabActiveAll,
            ]}
            onPress={() => handleSelectTransactionType('all')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                transactionTypeFilter === 'all' && styles.typeFilterInlineTabTextActiveAll,
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              全部 {typeCountStats.all.toLocaleString()}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              transactionTypeFilter === 'financial' && styles.typeFilterInlineTabActiveFinancial,
            ]}
            onPress={() => handleSelectTransactionType('financial')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                transactionTypeFilter === 'financial' && styles.typeFilterInlineTabTextActiveFinancial,
                isDark && transactionTypeFilter !== 'financial' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              💳 收支 {typeCountStats.financial.toLocaleString()}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              transactionTypeFilter === 'memo' && styles.typeFilterInlineTabActiveMemo,
            ]}
            onPress={() => handleSelectTransactionType('memo')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                transactionTypeFilter === 'memo' && styles.typeFilterInlineTabTextActiveMemo,
                isDark && transactionTypeFilter !== 'memo' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              📝 記事 {typeCountStats.memo.toLocaleString()}
            </Text>
          </TouchableOpacity>
        </>
      ) : effectiveDuplicateFilterActive ? (
        <>
          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              duplicateSubFilter === 'all' && styles.typeFilterInlineTabActiveAll,
            ]}
            onPress={() => handleSelectDuplicateSubFilter('all')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                duplicateSubFilter === 'all' && styles.typeFilterInlineTabTextActiveAll,
                isDark && duplicateSubFilter !== 'all' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              全部 {activeDuplicateScope.total.toLocaleString()}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              duplicateSubFilter === 'invoice' && styles.typeFilterInlineTabActiveFinancial,
            ]}
            onPress={() => handleSelectDuplicateSubFilter('invoice')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                duplicateSubFilter === 'invoice' && styles.typeFilterInlineTabTextActiveFinancial,
                isDark && duplicateSubFilter !== 'invoice' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              🧾 有發票 {activeDuplicateScope.invoiceCount.toLocaleString()}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              duplicateSubFilter === 'manual' && styles.typeFilterInlineTabActiveMemo,
            ]}
            onPress={() => handleSelectDuplicateSubFilter('manual')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                duplicateSubFilter === 'manual' && styles.typeFilterInlineTabTextActiveMemo,
                isDark && duplicateSubFilter !== 'manual' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              ✏️ 無發票 {activeDuplicateScope.manualCount.toLocaleString()}
            </Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              cloudSyncTypeFilter === 'all' && styles.typeFilterInlineTabActiveAll,
              isDark && cloudSyncTypeFilter === 'all' && {
                borderColor: colors.border.strong,
              },
            ]}
            onPress={() => handleSelectCloudSyncType('all')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                cloudSyncTypeFilter === 'all' && { color: isDark ? '#7DD3FC' : '#0369A1', fontWeight: '800' },
                isDark && cloudSyncTypeFilter !== 'all' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              全部 {activeCloudSyncedScope.total.toLocaleString()}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              cloudSyncTypeFilter === 'matched_cloud' && styles.typeFilterInlineTabActiveMemo,
            ]}
            onPress={() => handleSelectCloudSyncType('matched_cloud')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                cloudSyncTypeFilter === 'matched_cloud' && styles.typeFilterInlineTabTextActiveMemo,
                isDark && cloudSyncTypeFilter !== 'matched_cloud' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              ✏️ 補齊 {activeCloudSyncedScope.matchedCount.toLocaleString()}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.typeFilterInlineTab,
              cloudSyncTypeFilter === 'cloud_imported' && styles.typeFilterInlineTabActiveFinancial,
            ]}
            onPress={() => handleSelectCloudSyncType('cloud_imported')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.typeFilterInlineTabText,
                cloudSyncTypeFilter === 'cloud_imported' && styles.typeFilterInlineTabTextActiveFinancial,
                isDark && cloudSyncTypeFilter !== 'cloud_imported' && { color: colors.text.secondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.1}
            >
              🆕 新增 {activeCloudSyncedScope.importedCount.toLocaleString()}
            </Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );

  return (
    <View style={styles.screenContainer}>
      <ScrollView
        ref={activeScrollRef}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={{ backgroundColor: isDark ? colors.background.root : colors.background.cardSubtle }}
        contentContainerStyle={styles.scrollContent}
        onLayout={(e) => {
          scrollViewHeightRef.current = e.nativeEvent.layout.height;
        }}
        onScrollBeginDrag={() => {
          pendingCompactMemoScrollRef.current = null;
        }}
        onContentSizeChange={(_, contentHeight) => {
          contentHeightRef.current = contentHeight;
          if (!hasRestoredScrollRef.current && initialScrollY > 0) {
            tryRestoreScrollPosition(contentHeight);
          }
          const maxScrollY = Math.max(0, contentHeight - scrollViewHeightRef.current);
          if (scrollYRef.current > maxScrollY) {
            scrollYRef.current = maxScrollY;
          }
          if (
            headerOuterMeasuredRef.current &&
            tabsOffsetMeasuredRef.current &&
            maxScrollY < getStickyThresholdY() - 1
          ) {
            syncHeaderPinned(false);
          } else {
            recomputeHeaderPinned();
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={[colors.brand.primary]}
            tintColor={colors.brand.primary}
          />
        }
        onScroll={({ nativeEvent }) => {
          const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
          scrollViewHeightRef.current = layoutMeasurement.height;
          scrollYRef.current = contentOffset.y;
          if (hasRestoredScrollRef.current) {
            onScrollYChange?.(contentOffset.y);
          }
          recomputeHeaderPinned();

          const now = Date.now();
          if (now - lastScrollPillUpdateRef.current < 100) {
            return;
          }
          lastScrollPillUpdateRef.current = now;

          const paddingToBottom = 160;
          if (
            layoutMeasurement.height + contentOffset.y >=
            contentSize.height - paddingToBottom
          ) {
            if (displayCount < normalTransactionsList.length) {
              updateDisplayCount(prev => Math.min(prev + PAGE_SIZE, normalTransactionsList.length));
            }
          }

          // 浮動捲動進度小藥丸計算
          const total = displayedTransactions.length;
          if (total > 3) {
            const scrollable = contentSize.height - layoutMeasurement.height;
            if (scrollable > 0) {
              const ratio = Math.max(0, Math.min(1, contentOffset.y / scrollable));
              const currentIndex = Math.min(total, Math.max(1, Math.round(ratio * (total - 1)) + 1));
              const currentItem = displayedTransactions[currentIndex - 1];
              const dateStr = currentItem?.transacted_at ? currentItem.transacted_at.split('T')[0].slice(5) : '';

              const pillText = dateStr
                ? `第 ${currentIndex} / ${total} 筆 · ${dateStr}`
                : `第 ${currentIndex} / ${total} 筆 (${Math.round(ratio * 100)}%)`;

              if (pillText !== lastScrollPillTextRef.current) {
                lastScrollPillTextRef.current = pillText;
                setScrollPillText(pillText);
              }

              Animated.timing(scrollPillOpacity, {
                toValue: 1,
                duration: 150,
                useNativeDriver: true,
              }).start();

              if (scrollPillTimer.current) {
                clearTimeout(scrollPillTimer.current);
              }
              scrollPillTimer.current = setTimeout(() => {
                Animated.timing(scrollPillOpacity, {
                  toValue: 0,
                  duration: 350,
                  useNativeDriver: true,
                }).start();
              }, 1200);
            }
          }
        }}
        scrollEventThrottle={16}
      >
      {/* 子節點 [0]：上方總覽與篩選控制台區（以自身高度即時回報下方切換列起點，確保 Web ResizeObserver 與原生皆準確） */}
      <View
        style={styles.topControlZone}
        onLayout={(e) => {
          headerOuterYRef.current = e.nativeEvent.layout.height;
          headerOuterMeasuredRef.current = true;
          recomputeHeaderPinned();
        }}
      >
      {/* 本月收支摘要卡片 + 底部整合式智慧提醒底座 */}
      <View style={styles.summaryHeroContainer}>
      <View
        style={[
          styles.summaryCard,
          isDark && {
            borderColor: colors.brand.primaryBorder,
            borderWidth: 1,
            shadowOpacity: 0.15,
          },
          !isSummaryExpanded && styles.summaryCardCollapsed,
          smartNoticeItems.length > 0 && styles.summaryCardWithDock,
        ]}
      >
        <View style={[styles.summaryHeader, !isSummaryExpanded && styles.summaryHeaderCollapsed]}>
          <TouchableOpacity
            style={styles.summaryTitleTouchArea}
            activeOpacity={0.7}
            onPress={() => setIsSummaryExpanded(prev => !prev)}
          >
            <Text
              style={styles.summaryTitle}
              numberOfLines={1}
              ellipsizeMode="tail"
              adjustsFontSizeToFit
              minimumFontScale={0.9}
              maxFontSizeMultiplier={1.2}
            >
              {summaryCardTitle}
            </Text>
          </TouchableOpacity>

          <View style={styles.summaryHeaderRight}>
            {filterMemberId !== 'all' && filterMemberId !== currentUser?.id && (
              <TouchableOpacity
                style={styles.summaryAllowanceBtn}
                onPress={() => onOpenModal('allowance', filterMemberId)}
                activeOpacity={0.7}
              >
                <Text style={styles.summaryAllowanceBtnText} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                  🎁 撥零用錢
                </Text>
              </TouchableOpacity>
            )}

            {/* 方案 1: 一鍵收折切換按鈕 */}
            <TouchableOpacity
              style={styles.summaryCollapseBtn}
              onPress={() => setIsSummaryExpanded(prev => !prev)}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={isSummaryExpanded ? '收合收支總覽' : '展開收支總覽'}
            >
              <Text style={styles.summaryCollapseBtnText} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                {isSummaryExpanded ? '▴' : '▾'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {!isSummaryExpanded ? (
          /* 緊湊單行摘要 (收折時：左右對稱顯示結餘與淨值) */
          <TouchableOpacity
            style={styles.summaryCollapsedBar}
            onPress={() => setIsSummaryExpanded(true)}
            activeOpacity={0.7}
          >
            <View style={styles.summaryCollapsedGroup}>
              <Text style={styles.summaryCollapsedLabel} numberOfLines={1} maxFontSizeMultiplier={1.1}>
                結餘
              </Text>
              <Text
                style={[
                  styles.summaryCollapsedVal,
                  displaySummary.netBalance > 0
                    ? styles.incomeVal
                    : displaySummary.netBalance < 0
                    ? styles.expenseVal
                    : styles.summaryCollapsedNeutralVal,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={1.1}
              >
                {displaySummary.netBalance > 0 ? '+' : displaySummary.netBalance < 0 ? '-' : ''}${Math.abs(displaySummary.netBalance).toLocaleString()}
              </Text>
            </View>

            <View style={[styles.summaryCollapsedGroup, styles.summaryCollapsedGroupRight]}>
              <Text style={styles.summaryCollapsedLabel} numberOfLines={1} maxFontSizeMultiplier={1.1}>
                💎 淨值
              </Text>
              <Text
                style={[styles.summaryCollapsedVal, styles.summaryCollapsedNeutralVal]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={1.1}
              >
                {compactMaskedNetWorth}
              </Text>
            </View>
          </TouchableOpacity>
        ) : (
          /* 展開時完整內容 */
          <>
            <View style={styles.summaryGrid}>
              <View style={styles.summaryCol}>
                <Text
                  style={[styles.summaryLabel, isLargeFont && styles.summaryLabelLargeFont]}
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                >
                  {displaySummary.isMemberFilter && displaySummary.personalTransferOut > 0
                    ? (isLargeFont ? '支出(含轉出)' : '總支出 (含轉出)')
                    : '總支出'}
                </Text>
                <Text
                  style={[styles.summaryVal, isLargeFont && styles.summaryValLargeFont, styles.expenseVal]}
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  -{isLargeFont ? '$' : 'NT$ '}{displaySummary.effectiveExpense.toLocaleString()}
                </Text>
              </View>

              <View style={[styles.summaryDivider, isLargeFont && { marginHorizontal: 4 }]} />

              <View style={styles.summaryCol}>
                <Text
                  style={[styles.summaryLabel, isLargeFont && styles.summaryLabelLargeFont]}
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                >
                  {displaySummary.isMemberFilter && displaySummary.personalTransferIn > 0
                    ? (displaySummary.totalIncome > 0
                        ? (isLargeFont ? '進帳(含轉入)' : '總進帳 (含轉入)')
                        : '轉入款項')
                    : '總收入'}
                </Text>
                <Text
                  style={[styles.summaryVal, isLargeFont && styles.summaryValLargeFont, styles.incomeVal]}
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  +{isLargeFont ? '$' : 'NT$ '}{displaySummary.effectiveIncome.toLocaleString()}
                </Text>
              </View>

              <View style={[styles.summaryDivider, isLargeFont && { marginHorizontal: 4 }]} />

              <View style={styles.summaryCol}>
                <Text
                  style={[styles.summaryLabel, isLargeFont && styles.summaryLabelLargeFont]}
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                >
                  結餘
                </Text>
                <Text
                  style={[
                    styles.summaryVal,
                    isLargeFont && styles.summaryValLargeFont,
                    displaySummary.netBalance > 0
                      ? styles.incomeVal
                      : displaySummary.netBalance < 0
                      ? styles.expenseVal
                      : null,
                  ]}
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  {displaySummary.netBalance > 0 ? '+' : displaySummary.netBalance < 0 ? '-' : ''}{isLargeFont ? '$' : 'NT$ '}{Math.abs(displaySummary.netBalance).toLocaleString()}
                </Text>
              </View>
            </View>

            {/* 內嵌預算迷你進度條 (收支三欄下方，邏輯更連貫) */}
            {isBudgetWidgetVisibleOnDevice && (
              <View style={styles.summaryBudgetSection}>
                {!budgetProgress.isEnabled ? (
                  <TouchableOpacity
                    style={styles.summaryBudgetUnconfiguredRow}
                    onPress={() => onOpenBudgetManageModal('family')}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={styles.summaryBudgetUnconfiguredText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      maxFontSizeMultiplier={1.08}
                    >
                      {isLargeFont
                        ? '🎯 尚未設定預算 · 點此開啟控管 ›'
                        : '🎯 尚未設定每月預算 · 點擊立即開啟預算控管 ›'}
                    </Text>
                  </TouchableOpacity>
                ) : budgetProgress.isMemberPerspective && !budgetProgress.hasMemberBudgetConfigured ? (
                  <TouchableOpacity
                    style={styles.summaryBudgetUnconfiguredRow}
                    onPress={() => onOpenBudgetManageModal('members')}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={styles.summaryBudgetUnconfiguredText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      maxFontSizeMultiplier={1.08}
                    >
                      👤 點此設定 {budgetProgress.targetMemberName || '該成員'} 的專屬預算額度 ›
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={styles.summaryBudgetBarWrap}
                    onPress={() => onOpenBudgetManageModal(budgetProgress.isMemberPerspective ? 'members' : 'family')}
                    activeOpacity={0.75}
                  >
                    <View style={styles.summaryBudgetInfoRow}>
                      <Text style={styles.summaryBudgetLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                        {budgetProgress.isOverBudget
                          ? `🚨 預算超支 ${isPrivacyMaskActive ? '••••••' : `NT$ ${Math.abs(budgetProgress.remainingAmount).toLocaleString()}`}`
                          : `🎯 預算剩餘 ${isPrivacyMaskActive ? '••••••' : `NT$ ${budgetProgress.remainingAmount.toLocaleString()}`}`}
                      </Text>
                      <View style={styles.summaryBudgetRightWrap}>
                        <Text
                          style={[
                            styles.summaryBudgetPercent,
                            budgetProgress.isOverBudget && styles.summaryBudgetPercentOver,
                            budgetProgress.isWarning && styles.summaryBudgetPercentWarning,
                          ]}
                          maxFontSizeMultiplier={1.08}
                        >
                          {budgetProgress.spentRatio}%
                        </Text>
                        <Text style={styles.summaryBudgetArrow} maxFontSizeMultiplier={1.08}>›</Text>
                      </View>
                    </View>
                    <View style={styles.summaryBudgetTrack}>
                      <View
                        style={[
                          styles.summaryBudgetFill,
                          {
                            width: `${Math.min(100, Math.max(0, budgetProgress.spentRatio))}%`,
                            backgroundColor: budgetProgress.isOverBudget
                              ? '#EF4444'
                              : budgetProgress.isWarning
                              ? '#F59E0B'
                              : '#10B981',
                          },
                        ]}
                      />
                    </View>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* 方案 3: 卡片底部轉出款項與淨值資產展開條（貼近下方展開之資產卡片） */}
            {(() => {
              const hasTransferHint =
                displaySummary.isMemberFilter &&
                (displaySummary.personalTransferIn > 0 || displaySummary.personalTransferOut > 0);
              return (
                <View style={styles.summaryBottomInfoRow}>
                  {hasTransferHint && (
                    <View style={styles.summaryTransferHintCol}>
                      {displaySummary.personalTransferIn > 0 && (
                        <Text
                          style={styles.summaryTransferHintText}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.8}
                          maxFontSizeMultiplier={1.08}
                        >
                          📥 轉入 +${displaySummary.personalTransferIn.toLocaleString()}
                        </Text>
                      )}
                      {displaySummary.personalTransferOut > 0 && (
                        <Text
                          style={styles.summaryTransferHintText}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.8}
                          maxFontSizeMultiplier={1.08}
                        >
                          📤 轉出 -${displaySummary.personalTransferOut.toLocaleString()}
                        </Text>
                      )}
                    </View>
                  )}

                  {/* 💎 方案 3 內嵌淨值與展開資產按鈕（與提醒底座互斥自動收合） */}
                  <TouchableOpacity
                    style={[
                      styles.summaryNetWorthInlineBtn,
                      !hasTransferHint && styles.summaryNetWorthInlineBtnFull,
                      hasTransferHint && { flexShrink: 0 },
                      isAssetSectionExpanded && styles.summaryNetWorthInlineBtnActive,
                    ]}
                    onPress={() => {
                      setIsAssetSectionExpanded(prev => {
                        const next = !prev;
                        if (next) setIsNoticeDockExpanded(false);
                        return next;
                      });
                    }}
                    activeOpacity={0.7}
                  >
                    {!hasTransferHint ? (
                      <>
                        <View style={styles.summaryNetWorthLeftGroup}>
                          <Text style={styles.summaryNetWorthInlineIcon}>💎</Text>
                          <Text
                            style={styles.summaryNetWorthInlineText}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            maxFontSizeMultiplier={1.08}
                          >
                            {filterMemberId === 'all' ? '全家淨值' : '淨值'} {maskedNetWorth}
                          </Text>
                        </View>
                        <View style={styles.summaryNetWorthRightGroup}>
                          {netWorthSummary.accounts.storedValues.length > 0 && (
                            <View style={styles.summaryNetWorthStoredBadge}>
                              <Text style={styles.summaryNetWorthStoredText} maxFontSizeMultiplier={1.08}>
                                💳 {netWorthSummary.accounts.storedValues.length}
                              </Text>
                            </View>
                          )}
                          <Text style={styles.summaryNetWorthInlineArrow} maxFontSizeMultiplier={1.08}>
                            {isAssetSectionExpanded ? '收起資產 ▴' : '資產明細 ▾'}
                          </Text>
                        </View>
                      </>
                    ) : (
                      <>
                        <Text style={styles.summaryNetWorthInlineIcon}>💎</Text>
                        <Text
                          style={styles.summaryNetWorthInlineText}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.08}
                        >
                          {windowWidth < 375 && isLargeFont
                            ? compactMaskedNetWorth
                            : `淨值 ${compactMaskedNetWorth}`}
                        </Text>
                        {netWorthSummary.accounts.storedValues.length > 0 && (
                          <View style={styles.summaryNetWorthStoredBadge}>
                            <Text style={styles.summaryNetWorthStoredText} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                              💳{netWorthSummary.accounts.storedValues.length}
                            </Text>
                          </View>
                        )}
                        <Text style={styles.summaryNetWorthInlineArrow} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                          {isAssetSectionExpanded ? '收起 ▴' : '資產 ▾'}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              );
            })()}
          </>
        )}
      </View>

      {/* 總覽卡片底部整合式智慧提醒底座（預設單行輪播、點擊展開全部、清空自動隱藏） */}
      <SmartNoticeDock
        items={smartNoticeItems}
        isExpanded={effectiveNoticeDockExpanded}
        onToggleExpand={handleToggleNoticeDock}
        onCollapse={handleCollapseNoticeDock}
      />
      </View>

      {/* 方案 3: 展開之資產明細 (僅於點擊展開時顯示) */}
      {isAssetSectionExpanded && (
        <View style={styles.expandedAssetContentStandalone}>
          <NetWorthWidget
            filterMemberId={filterMemberId}
            onOpenTransferModal={(transferOptions) => onOpenModal('transfer', undefined, transferOptions)}
            onOpenAccountsManageModal={(initialTab) => {
              if (!filterMemberId || filterMemberId === 'all') {
                onOpenAccountsManageModal('all', initialTab, undefined);
                return;
              }
              const targetM = members.find(m => m.id === filterMemberId) || getMemberById(filterMemberId);
              const isMe =
                filterMemberId === currentUser?.id ||
                (!!currentUser?.display_name &&
                  targetM?.display_name?.trim().toLowerCase() === currentUser.display_name.trim().toLowerCase());
              if (isMe) {
                onOpenAccountsManageModal('my', initialTab, undefined);
              } else {
                onOpenAccountsManageModal('all', initialTab, filterMemberId);
              }
            }}
            onOpenReconcileModal={(type, accountId) => onOpenReconcileModal(type, accountId)}
          />
          <StoredValueWidget
            filterMemberId={filterMemberId}
            onOpenReconcile={(card) => onOpenReconcileModal('stored_value', card?.id)}
          />
        </View>
      )}
      </View>

      {/* 子節點 [1]：獨立明細帳本面板頂部（整合搜尋列、篩選列、明細筆數與雙行滿版切換列；切換列捲動時由外部浮層接手置頂） */}
      <View
        style={styles.ledgerSheetHeaderOuter}
        onLayout={(e) => {
          headerOuterYRef.current = e.nativeEvent.layout.y;
          headerOuterMeasuredRef.current = true;
          recomputeHeaderPinned();
        }}
      >
      <View style={styles.ledgerSheetHeader}>
      <View style={styles.ledgerSheetHandle} />

      {/* 頂部主標題：置頂領軍整張明細面板（依模式於右側呈現成對結束鈕或清除篩選） */}
      {(() => {
        const displayedTitleCount = filteredTransactions.length;
        const titleText = historySyncProgress
          ? `明細 · 載入中 ${Math.max(historySyncProgress.loaded, transactions.length).toLocaleString()} / ${historySyncProgress.total.toLocaleString()} 筆`
          : displayedTitleCount < transactions.length
          ? `明細 · ${isFiltered ? '篩選' : '本月'} ${displayedTitleCount.toLocaleString()} / 共 ${transactions.length.toLocaleString()} 筆`
          : `明細 · 共 ${transactions.length.toLocaleString()} 筆`;
        return (
          <View style={styles.sectionHeaderTitleRow}>
            <Text
              style={[styles.sectionInlineTitle, isDark && { color: colors.text.primary }]}
              numberOfLines={1}
              ellipsizeMode="tail"
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.12}
            >
              {titleText}
            </Text>
            {cloudSyncViewMode === 'unreviewed' ? (
              <TouchableOpacity
                activeOpacity={0.78}
                onPress={() => {
                  setCloudSyncViewMode('off');
                  setCloudSyncTypeFilter('all');
                }}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={[styles.headerActionBtn, styles.headerActionBlue]}
              >
                <Text
                  style={[styles.headerActionBtnText, styles.headerActionBlueText]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  ✕ 結束核對
                </Text>
              </TouchableOpacity>
            ) : cloudSyncViewMode !== 'off' ? (
              <TouchableOpacity
                activeOpacity={0.78}
                onPress={() => {
                  setCloudSyncViewMode('off');
                  setCloudSyncTypeFilter('all');
                }}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={[styles.headerActionBtn, styles.headerActionBlue]}
              >
                <Text
                  style={[styles.headerActionBtnText, styles.headerActionBlueText]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  ✕ 結束檢視
                </Text>
              </TouchableOpacity>
            ) : effectiveDuplicateFilterActive ? (
              <TouchableOpacity
                activeOpacity={0.78}
                onPress={() => {
                  setIsDuplicateFilterActive(false);
                  setDuplicateSubFilter('all');
                }}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={[styles.headerActionBtn, styles.headerActionPrimary]}
              >
                <Text
                  style={[styles.headerActionBtnText, styles.headerActionPrimaryText]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  ✕ 結束檢視
                </Text>
              </TouchableOpacity>
            ) : isFiltered ? (
              <TouchableOpacity
                activeOpacity={0.78}
                onPress={resetFilters}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={[styles.headerActionBtn, styles.headerActionReset]}
              >
                <Text
                  style={[styles.headerActionBtnText, styles.headerActionResetText]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  清除篩選 ↺
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        );
      })()}

      {/* 🔍 店家 / 關鍵字即時搜尋列 + 🧾 發票對獎（待辦已升級至底部「生活」獨立分頁） */}
      <View
        style={styles.searchBarContainer}
        onLayout={(e) => {
          searchBarYRef.current = e.nativeEvent.layout.y;
        }}
      >
        <View style={[styles.searchBarInner, isDark && { backgroundColor: colors.background.input, borderColor: colors.border.default }]}>
          <Text style={styles.searchBarIcon}>🔍</Text>
          <TextInput
            style={[styles.searchBarInput, isDark && { color: colors.text.primary }]}
            placeholder="搜尋店家、備註..."
            placeholderTextColor={isDark ? colors.text.muted : '#9CA3AF'}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
            onSubmitEditing={Keyboard.dismiss}
            onFocus={() => {
              setIsSearchFocused(true);
              if (Platform.OS !== 'web') {
                setTimeout(() => {
                  activeScrollRef.current?.scrollTo({
                    y: Math.max(0, headerOuterYRef.current + searchBarYRef.current - 12),
                    animated: true,
                  });
                }, 120);
              }
            }}
            onBlur={() => {
              setIsSearchFocused(false);
            }}
          />
          {!!searchQuery && (
            <TouchableOpacity
              style={styles.searchClearBtn}
              onPress={() => setSearchQuery('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.searchClearText}>✕</Text>
            </TouchableOpacity>
          )}
          {keyboardOffset > 0 && Platform.OS !== 'web' && (
            <TouchableOpacity
              style={styles.searchDismissBtn}
              onPress={Keyboard.dismiss}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.dismissKeyboardText} maxFontSizeMultiplier={1.08}>收鍵盤▾</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* 🧾 發票工具按鈕 (點擊直達統一發票對獎中心，有中獎時高亮變身 🎉 中獎) */}
        <TouchableOpacity
          activeOpacity={0.7}
          style={[
            styles.invoiceMenuBtn,
            isDark && {
              backgroundColor: colors.background.cardSubtle,
              borderColor: colors.border.default,
            },
            invoiceLotteryStats.wonCount > 0 && {
              borderColor: '#F59E0B',
              backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
            },
          ]}
          onPress={onOpenInvoiceLotteryModal}
        >
          <Text style={styles.invoiceMenuBtnIcon}>
            {invoiceLotteryStats.wonCount > 0 ? '🎉' : '🧾'}
          </Text>
          <Text
            style={[
              styles.invoiceMenuBtnText,
              isDark && { color: colors.text.primary },
              invoiceLotteryStats.wonCount > 0 && {
                color: isDark ? '#FBBF24' : '#B45309',
                fontWeight: '700',
              },
            ]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.08}
          >
            {invoiceLotteryStats.wonCount > 0
              ? `中獎 (${invoiceLotteryStats.wonCount})`
              : '發票'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* 🏷️ 店家 1 鍵快速篩選膠囊橫向列 (方案 2: 點擊搜尋框輸入或有搜尋字時才展開，平時不佔空間) */}
      {activeMerchantsInLedger.length > 0 && (isSearchFocused || !!searchQuery.trim()) && (
        <HorizontalScrollView
          showScrollHints
          scrollHintBgColor={colors.background.card}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.merchantFilterScroll}
          keyboardShouldPersistTaps="handled"
        >
          {activeMerchantsInLedger.map((mName) => {
            const isSelected = searchQuery.trim().toLowerCase() === mName.toLowerCase();
            return (
              <TouchableOpacity
                key={mName}
                style={[
                  styles.merchantFilterChip,
                  isSelected && styles.merchantFilterChipActive,
                ]}
                onPress={() => setSearchQuery(isSelected ? '' : mName)}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.merchantFilterChipText,
                    isSelected && styles.merchantFilterChipTextActive,
                  ]}
                  maxFontSizeMultiplier={1.08}
                >
                  {isSelected ? `✓ ${mName}` : mName}
                </Text>
              </TouchableOpacity>
            );
          })}
        </HorizontalScrollView>
      )}

      {/* 🔍 選項 B：搜尋即時統計橫條 */}
      {!!searchQuery.trim() && (
        <View style={styles.searchStatsBar}>
          <Text
            style={styles.searchStatsText}
            numberOfLines={2}
            maxFontSizeMultiplier={1.1}
          >
            🔍「{searchQuery.trim()}」共 {scopedTotalCount} 筆
            {displaySummary.effectiveExpense > 0
              ? ` · 支 -NT$ ${displaySummary.effectiveExpense.toLocaleString()}`
              : ''}
            {displaySummary.effectiveIncome > 0
              ? ` · 收 +NT$ ${displaySummary.effectiveIncome.toLocaleString()}`
              : ''}
          </Text>
          {filterMonth !== 'all' && (
            <TouchableOpacity
              style={styles.searchStatsAllMonthBtn}
              onPress={() => setFilterMonth('all')}
              activeOpacity={0.7}
            >
              <Text
                style={styles.searchStatsAllMonthText}
                maxFontSizeMultiplier={1.08}
              >
                查全部月份
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* 篩選工具列：單月前後箭頭快切 + 成員選擇 + 一鍵切全家/我 + 清除篩選 */}
      <HorizontalScrollView
        horizontal
        showScrollHints
        scrollHintBgColor={colors.background.card}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterToolbarScroll}
        style={styles.filterToolbarWrapper}
        keyboardShouldPersistTaps="handled"
      >
        {isSingleMonthFilter ? (
          <View
            style={[
              styles.monthStepperGroup,
              filterMonth !== currentMonthYm && styles.filterChipActive,
            ]}
          >
            <TouchableOpacity
              style={styles.monthStepperArrowBtn}
              onPress={() => setFilterMonth(shiftYm(filterMonth, -1))}
              activeOpacity={0.6}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 2 }}
            >
              <Text
                style={[
                  styles.monthStepperArrowText,
                  filterMonth !== currentMonthYm && styles.filterChipTextActive,
                ]}
                maxFontSizeMultiplier={1.08}
              >
                ◀
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.monthStepperCenterBtn}
              onPress={() => onOpenFilterModal('month')}
              activeOpacity={0.7}
            >
              <Text style={styles.filterChipIcon}>📅</Text>
              <Text
                style={[
                  styles.filterChipText,
                  filterMonth !== currentMonthYm && styles.filterChipTextActive,
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.1}
              >
                {filterMonth === currentMonthYm
                  ? `本月 (${parseInt(currentMonthYm.split('-')[1], 10)}月)`
                  : (selectedMonthObj?.label || filterMonth)}
              </Text>
              <Text
                style={[
                  styles.filterChipArrow,
                  filterMonth !== currentMonthYm && styles.filterChipArrowActive,
                ]}
              >
                ▾
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.monthStepperArrowBtn, !canGoNextMonth && styles.monthStepperArrowDisabled]}
              disabled={!canGoNextMonth}
              onPress={() => setFilterMonth(shiftYm(filterMonth, 1))}
              activeOpacity={0.6}
              hitSlop={{ top: 6, bottom: 6, left: 2, right: 6 }}
            >
              <Text
                style={[
                  styles.monthStepperArrowText,
                  filterMonth !== currentMonthYm && styles.filterChipTextActive,
                ]}
                maxFontSizeMultiplier={1.08}
              >
                ▶
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            activeOpacity={0.7}
            style={[
              styles.filterChip,
              filterMonth !== currentMonthYm && styles.filterChipActive,
            ]}
            onPress={() => onOpenFilterModal('month')}
          >
            <Text style={styles.filterChipIcon}>
              {/^\d{4}$/.test(filterMonth) ? '🗓️' : '🌐'}
            </Text>
            <Text
              style={[
                styles.filterChipText,
                filterMonth !== currentMonthYm && styles.filterChipTextActive,
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.1}
            >
              {filterMonth === 'all'
                ? '全部月份'
                : (parseInt(filterMonth, 10) === currentYearNum ? `今年 (${filterMonth} 全年)` : `${filterMonth} 全年`)}
            </Text>
            <Text
              style={[
                styles.filterChipArrow,
                filterMonth !== currentMonthYm && styles.filterChipArrowActive,
              ]}
            >
              ▾
            </Text>
          </TouchableOpacity>
        )}

        {/* 成員篩選 */}
        <TouchableOpacity
          activeOpacity={0.7}
          style={[
            styles.filterChip,
            filterMemberId !== defaultMemberId && styles.filterChipActive,
          ]}
          onPress={() => onOpenFilterModal('member')}
        >
          <Text style={styles.filterChipIcon}>
            {filterMemberId === 'all'
              ? '👨‍👩‍👧'
              : (selectedMember?.avatar_url || currentUser?.avatar_url || '👤')}
          </Text>
          <Text
            style={[
              styles.filterChipText,
              filterMemberId !== defaultMemberId && styles.filterChipTextActive,
            ]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.1}
          >
            {filterMemberId === 'all'
              ? '全部成員'
              : filterMemberId === currentUser?.id
              ? (() => {
                  const name = currentUser?.display_name || '我';
                  return /\(我\)|\(本人\)/.test(name) ? name : `${name} (我)`;
                })()
              : (selectedMember?.display_name || '指定成員')}
          </Text>
          <Text style={[styles.filterChipArrow, filterMemberId !== defaultMemberId && styles.filterChipArrowActive]}>▾</Text>
        </TouchableOpacity>

        {/* 一鍵快切：看全家 / 只看我 */}
        {members.length > 1 && !!currentUser?.id && (
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.filterQuickToggleChip}
            onPress={() => setFilterMemberId(filterMemberId === 'all' ? currentUser.id : 'all')}
          >
            <Text
              style={styles.filterQuickToggleText}
              numberOfLines={1}
              maxFontSizeMultiplier={1.08}
            >
              {filterMemberId === 'all' ? '👤 只看我' : '👨‍👩‍👧 看全家'}
            </Text>
          </TouchableOpacity>
        )}

        {/* 一鍵快切：全部雲端發票模式（有雲端同步紀錄時才顯示，保留目前月份與成員並僅於 all 模式高亮） */}
        {(allCloudTotalCount > 0 || cloudSyncViewMode === 'all') && (
          <TouchableOpacity
            activeOpacity={0.7}
            style={[
              styles.filterQuickToggleChip,
              cloudSyncViewMode === 'all' && styles.filterCloudToggleChipActive,
            ]}
            onPress={() => {
              if (cloudSyncViewMode === 'all') {
                setCloudSyncViewMode('off');
                setCloudSyncTypeFilter('all');
              } else {
                setIsDuplicateFilterActive(false);
                setDuplicateSubFilter('all');
                setCloudSyncTypeFilter('all');
                setCloudSyncViewMode('all');
              }
            }}
          >
            <Text
              style={[
                styles.filterQuickToggleText,
                cloudSyncViewMode === 'all' && styles.filterCloudToggleTextActive,
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.08}
            >
              {`☁️ 雲端發票 (${scopedAllCloudCount})`}
            </Text>
          </TouchableOpacity>
        )}

        {/* 並存快切：近 14 天待核對雲端發票（統一雲端發票天藍家族，未選中中性低調、選中柔和天藍與右上角結束核對成對） */}
        {(memberScopedUnreviewedStats.total > 0 || cloudSyncViewMode === 'unreviewed') && (
          <TouchableOpacity
            activeOpacity={0.7}
            style={[
              styles.filterQuickToggleChip,
              cloudSyncViewMode === 'unreviewed' && styles.filterCloudToggleChipActive,
            ]}
            onPress={() => {
              if (cloudSyncViewMode === 'unreviewed') {
                setCloudSyncViewMode('off');
                setCloudSyncTypeFilter('all');
              } else {
                setIsDuplicateFilterActive(false);
                setDuplicateSubFilter('all');
                setFilterMonth('all');
                setCloudSyncTypeFilter('all');
                setCloudSyncViewMode('unreviewed');
              }
            }}
          >
            <Text
              style={[
                styles.filterQuickToggleText,
                cloudSyncViewMode === 'unreviewed' && styles.filterCloudToggleTextActive,
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.08}
            >
              {`🔍 待核對 (${memberScopedUnreviewedStats.total})`}
            </Text>
          </TouchableOpacity>
        )}

        {/* 純篩選快切：全帳本歷史疑似重複消費（開啟時同步切換至全部月份並跟隨成員與時間篩選，未選中中性、選中柔和主題色） */}
        {(memberScopedAllDuplicatePairs.length > 0 || effectiveDuplicateFilterActive) && (
          <TouchableOpacity
            activeOpacity={0.7}
            style={[
              styles.filterQuickToggleChip,
              effectiveDuplicateFilterActive && styles.filterDuplicateChipActive,
            ]}
            onPress={() => {
              if (effectiveDuplicateFilterActive) {
                setIsDuplicateFilterActive(false);
                setDuplicateSubFilter('all');
              } else {
                setCloudSyncViewMode('off');
                setCloudSyncTypeFilter('all');
                setFilterMonth('all');
                setDuplicateSubFilter('all');
                setIsDuplicateFilterActive(true);
              }
            }}
          >
            <Text
              style={[
                styles.filterQuickToggleText,
                effectiveDuplicateFilterActive && styles.filterDuplicateTextActive,
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.08}
            >
              {`🔗 疑似重複 (${memberScopedAllDuplicatePairs.length})`}
            </Text>
          </TouchableOpacity>
        )}
      </HorizontalScrollView>

      {/* 滿版三等分切換膠囊（置頂時隱藏防雙影，並維持原高度佔位不跳動） */}
      <View
        onLayout={(e) => {
          tabsOffsetInHeaderRef.current = e.nativeEvent.layout.y;
          tabsHeightRef.current = e.nativeEvent.layout.height;
          tabsOffsetMeasuredRef.current = true;
          recomputeHeaderPinned();
        }}
        pointerEvents={isHeaderPinned ? 'none' : 'auto'}
        style={isHeaderPinned ? { opacity: 0 } : undefined}
      >
        {renderTypeFilterTabs()}
      </View>
      </View>
      </View>

      {/* 子節點 [2]：獨立明細帳本面板內容區 */}
      <View
        ref={ledgerSheetBodyRef}
        onLayout={(e) => {
          ledgerSheetBodyYRef.current = e.nativeEvent.layout.y;
        }}
        style={[styles.ledgerSheetBody, keyboardOffset > 0 && { paddingBottom: keyboardOffset + 90 }]}
      >
      {/* 交易清單 */}
      {transactions.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyIcon}>🧾</Text>
          <Text style={[styles.emptyText, isDark && { color: colors.text.secondary }]}>目前還沒有記帳紀錄</Text>
          <Text style={[styles.emptySubtext, isDark && { color: colors.text.muted }]}>點擊右下角「+」開始記錄家庭第一筆花費</Text>
        </View>
      ) : filteredTransactions.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyIcon}>
            {cloudSyncViewMode !== 'off'
              ? '☁️'
              : effectiveDuplicateFilterActive
              ? '🔗'
              : transactionTypeFilter === 'memo'
              ? '📝'
              : transactionTypeFilter === 'financial'
              ? '💳'
              : '🔍'}
          </Text>
          <Text style={[styles.emptyText, isDark && { color: colors.text.secondary }]}>
            {cloudSyncViewMode === 'unreviewed'
              ? (searchQuery.trim()
                  ? `查無「${searchQuery.trim()}」的待核對發票`
                  : '目前沒有待核對的雲端發票')
              : cloudSyncViewMode !== 'off'
              ? (searchQuery.trim()
                  ? `查無「${searchQuery.trim()}」的雲端發票`
                  : '目前篩選範圍內沒有雲端發票')
              : effectiveDuplicateFilterActive
              ? (searchQuery.trim()
                  ? `查無「${searchQuery.trim()}」的疑似重複明細`
                  : '目前沒有符合條件的疑似重複明細')
              : transactionTypeFilter === 'memo' && !searchQuery.trim()
              ? '目前沒有生活備忘或待辦記事'
              : transactionTypeFilter === 'financial' && !searchQuery.trim()
              ? '目前沒有日常收支消費紀錄'
              : searchQuery.trim()
              ? `查無「${searchQuery.trim()}」的相關紀錄`
              : '沒有符合篩選條件的明細'}
          </Text>
          <Text style={[styles.emptySubtext, isDark && { color: colors.text.muted }]}>
            {cloudSyncViewMode !== 'off'
              ? (cloudSyncTypeFilter !== 'all'
                  ? '可切換上方「全部／補齊／新增」標籤，或改查全部月份'
                  : filterMonth !== 'all' && memberScopedAllCloudCount > 0
                  ? '目前僅篩選指定月份，點擊下方按鈕可改查該成員全部月份發票'
                  : filterMemberId !== 'all' && allCloudTotalCount > 0
                  ? '目前成員無符合之雲端發票，點擊下方按鈕可改看全部成員'
                  : '目前尚無符合條件的雲端發票紀錄')
              : effectiveDuplicateFilterActive
              ? (duplicateSubFilter !== 'all'
                  ? '可切換上方「全部／有發票／無發票」標籤，或改查全部月份'
                  : filterMonth !== 'all' && memberScopedAllDuplicatePairs.length > 0
                  ? '目前僅篩選指定月份，點擊下方按鈕可改查該成員全部歷史月份'
                  : filterMemberId !== 'all' && allHistoryDuplicatePairs.length > 0
                  ? '目前成員無疑似重複紀錄，點擊下方按鈕可改看全部成員'
                  : '目前篩選條件內沒有符合的疑似重複明細')
              : transactionTypeFilter === 'memo' && !searchQuery.trim()
              ? '點擊右下角「+」並切換至「記事」隨手記錄家庭大小事'
              : transactionTypeFilter === 'financial' && !searchQuery.trim()
              ? '點擊右下角「+」記錄第一筆家庭收支開銷'
              : searchQuery.trim() && filterMonth !== 'all'
              ? '目前僅搜尋指定月份，您可以點擊下方按鈕改查「全部月份」'
              : '請嘗試更換店家關鍵字或重設篩選'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
            {effectiveDuplicateFilterActive && filterMonth !== 'all' && memberScopedAllDuplicatePairs.length > 0 && (
              <TouchableOpacity
                style={[
                  styles.filterEmptyResetBtn,
                  {
                    backgroundColor: colors.brand.primarySubtle,
                    borderColor: colors.brand.primary,
                  },
                ]}
                onPress={() => {
                  setFilterMonth('all');
                  setDuplicateSubFilter('all');
                }}
              >
                <Text style={[styles.filterEmptyResetText, { color: colors.brand.primaryText }]}>🗓️ 改查全部月份</Text>
              </TouchableOpacity>
            )}
            {effectiveDuplicateFilterActive && !(filterMonth !== 'all' && memberScopedAllDuplicatePairs.length > 0) && filterMemberId !== 'all' && allHistoryDuplicatePairs.length > 0 && (
              <TouchableOpacity
                style={[
                  styles.filterEmptyResetBtn,
                  {
                    backgroundColor: colors.brand.primarySubtle,
                    borderColor: colors.brand.primary,
                  },
                ]}
                onPress={() => {
                  setFilterMonth('all');
                  setFilterMemberId('all');
                  setDuplicateSubFilter('all');
                }}
              >
                <Text style={[styles.filterEmptyResetText, { color: colors.brand.primaryText }]}>👨‍👩‍👧 改看全部成員</Text>
              </TouchableOpacity>
            )}
            {cloudSyncViewMode !== 'off' && filterMonth !== 'all' && memberScopedAllCloudCount > 0 && (
              <TouchableOpacity
                style={[
                  styles.filterEmptyResetBtn,
                  {
                    backgroundColor: isDark ? 'rgba(14, 165, 233, 0.18)' : '#E0F2FE',
                    borderColor: isDark ? '#38BDF8' : '#0284C7',
                  },
                ]}
                onPress={() => {
                  setFilterMonth('all');
                  setCloudSyncTypeFilter('all');
                }}
              >
                <Text style={[styles.filterEmptyResetText, { color: isDark ? '#7DD3FC' : '#0369A1' }]}>🗓️ 改查全部月份</Text>
              </TouchableOpacity>
            )}
            {cloudSyncViewMode !== 'off' && !(filterMonth !== 'all' && memberScopedAllCloudCount > 0) && filterMemberId !== 'all' && allCloudTotalCount > 0 && (
              <TouchableOpacity
                style={[
                  styles.filterEmptyResetBtn,
                  {
                    backgroundColor: isDark ? 'rgba(14, 165, 233, 0.18)' : '#E0F2FE',
                    borderColor: isDark ? '#38BDF8' : '#0284C7',
                  },
                ]}
                onPress={() => {
                  setFilterMonth('all');
                  setFilterMemberId('all');
                  setCloudSyncTypeFilter('all');
                }}
              >
                <Text style={[styles.filterEmptyResetText, { color: isDark ? '#7DD3FC' : '#0369A1' }]}>👨‍👩‍👧 改看全部成員</Text>
              </TouchableOpacity>
            )}
            {cloudSyncViewMode === 'off' && searchQuery.trim() && filterMonth !== 'all' && (
              <TouchableOpacity
                style={styles.filterEmptyResetBtn}
                onPress={() => setFilterMonth('all')}
              >
                <Text style={styles.filterEmptyResetText}>🗓️ 改查全部月份</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.filterEmptyResetBtn} onPress={resetFilters}>
              <Text style={styles.filterEmptyResetText}>重設所有篩選</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <>
          {/* 全部視圖：頂部整合精簡「置頂與進行中」看板，點任一筆直達生活頁待辦高光執行 */}
          {isCompactAllMemoView ? (
            combinedTopMemos.length > 0 && (
              <View
                ref={topBoardCardRef}
                style={styles.topBoardCard}
                onLayout={(e) => {
                  topBoardCardYRef.current = e.nativeEvent.layout.y;
                  if (pendingCompactMemoScrollRef.current?.memoId === TOP_BOARD_SECTION_ANCHOR_ID) {
                    scheduleCompactMemoScrollSync();
                  }
                }}
              >
                <View style={styles.topBoardHeader}>
                  <Text style={styles.topBoardTitle} maxFontSizeMultiplier={1.1} numberOfLines={1}>
                    📌 置頂與進行中 ({combinedTopMemos.length})
                  </Text>
                  <TouchableOpacity
                    style={styles.topBoardLinkBtn}
                    activeOpacity={0.7}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    onPress={() => onOpenMemoTodoModal()}
                  >
                    <Text style={styles.topBoardLinkText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                      前往待辦 ›
                    </Text>
                  </TouchableOpacity>
                </View>

                {visibleTopBoardMemos.map((item, idx) => {
                  if (expandedCompactMemoId === item.id) {
                    return (
                      <View
                        key={item.id}
                        ref={(node) => setCompactMemoRowRef(item.id, node)}
                        onLayout={(e) =>
                          handleCompactMemoRowLayout(
                            item.id,
                            'pinned_board',
                            e.nativeEvent.layout.y,
                            e.nativeEvent.layout.height
                          )
                        }
                      >
                        <TransactionItem
                          transaction={item}
                          viewingMemberId={filterMemberId}
                          isLastViewed={item.id === lastViewedTxId}
                          isLastInGroup={idx === visibleTopBoardMemos.length - 1}
                          hideDateInCard={false}
                          inlineExpandedVariant="pinned_board"
                          searchQuery={searchQuery}
                          precomputedLinkedTargets={linkedTargetsByMemoId.get(item.id) ?? []}
                          onCollapseExpandedMemo={() => clearExpandedCompactMemo(item.id)}
                          onEditExpandedMemo={(tx) => {
                            setLastViewedTxId(tx.id);
                            onOpenEditTransaction(tx);
                          }}
                          onPress={(tx) => {
                            setLastViewedTxId(tx.id);
                            onOpenEditTransaction(tx);
                          }}
                          onCompleteMemo={(tx) => {
                            setLastViewedTxId(tx.id);
                            onOpenMemoCompletion(tx);
                          }}
                          onTogglePinMemo={handleTogglePinMemo}
                          onViewImage={(url, title) => onViewImage(url, title || '生活記事附件憑證')}
                        />
                      </View>
                    );
                  }
                  const payer = getMemberById(item.paid_by) || item.payer_profile;
                  const completer = item.completed_by ? getMemberById(item.completed_by) : undefined;
                  const compactData = buildCompactMemoDisplayData({
                    item,
                    payer,
                    completer,
                    linkedTargetsCount: (linkedTargetsByMemoId.get(item.id) ?? []).length,
                    knownMemberNames,
                    todayYmd,
                    searchQuery,
                    currentUser,
                    members,
                    context: 'pinned_board',
                  });
                  return (
                    <View
                      key={item.id}
                      ref={(node) => setCompactMemoRowRef(item.id, node)}
                      onLayout={(e) =>
                        handleCompactMemoRowLayout(
                          item.id,
                          'pinned_board',
                          e.nativeEvent.layout.y,
                          e.nativeEvent.layout.height
                        )
                      }
                    >
                      <CompactMemoRow
                        data={compactData}
                        variant="pinned_board"
                        searchQuery={searchQuery}
                        isLastInGroup={idx === visibleTopBoardMemos.length - 1}
                        isLastViewed={item.id === lastViewedTxId}
                        expandable
                        onPress={() => {
                          setLastViewedTxId(item.id);
                          handleToggleExpandCompactMemo(item.id);
                        }}
                        onLongPress={() => handleTogglePinMemo(item)}
                      />
                    </View>
                  );
                })}

                {combinedTopMemos.length > 3 && (
                  <TouchableOpacity
                    style={styles.topBoardFooterBtn}
                    onPress={() => {
                      const willCollapse = isPinnedExpanded;
                      if (willCollapse && expandedCompactMemoId) {
                        const hiddenItems = combinedTopMemos.slice(3);
                        if (hiddenItems.some(m => m.id === expandedCompactMemoId)) {
                          clearExpandedCompactMemo();
                        }
                      }
                      if (willCollapse) {
                        scheduleSectionCollapseScroll(TOP_BOARD_SECTION_ANCHOR_ID);
                      }
                      setIsPinnedExpanded(prev => !prev);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.topBoardFooterText} maxFontSizeMultiplier={1.08}>
                      {isPinnedExpanded
                        ? '▴ 收合'
                        : `展開其餘 ${combinedTopMemos.length - 3} 筆 ▾`}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )
          ) : (
            <>
              {/* ⚡ 進行中之五大協作活動看板 (全家最高優先級，天然常駐首頁最上方，不佔用靜態置頂名額) */}
              {visibleCollabActivities.length > 0 && (
                <>
                  <View
                    ref={collabSectionHeaderRef}
                    style={styles.listSectionHeader}
                    onLayout={(e) => {
                      collabSectionHeaderYRef.current = e.nativeEvent.layout.y;
                      if (pendingCompactMemoScrollRef.current?.memoId === COLLAB_SECTION_ANCHOR_ID) {
                        scheduleCompactMemoScrollSync();
                      }
                    }}
                  >
                    <Text style={[styles.listSectionHeaderText, isDark && { color: '#FCD34D' }]} maxFontSizeMultiplier={1.1}>
                      ⚡ 進行中協作 ({collabActivitiesList.length})
                    </Text>
                  </View>
                  {visibleCollabActivities.map(item => (
                    <TransactionItem
                      key={item.id}
                      transaction={item}
                      viewingMemberId={filterMemberId}
                      isLastViewed={item.id === lastViewedTxId}
                      hideDateInCard={false}
                      searchQuery={searchQuery}
                      precomputedLinkedTargets={linkedTargetsByMemoId.get(item.id) ?? []}
                      onPress={tx => {
                        setLastViewedTxId(tx.id);
                        onOpenEditTransaction(tx);
                      }}
                      onCompleteMemo={tx => {
                        setLastViewedTxId(tx.id);
                        onOpenMemoCompletion(tx);
                      }}
                      onTogglePinMemo={handleTogglePinMemo}
                      onViewImage={(url, title) => onViewImage(url, title || '消費收據 / 保固憑證')}
                    />
                  ))}

                  {/* 進行中協作防霸屏折疊按鈕：超過 2 筆時提供展開 / 收合控制 */}
                  {collabActivitiesList.length > 2 && (
                    <TouchableOpacity
                      style={[styles.pinnedCollapseBtn, isDark && styles.pinnedCollapseBtnDark]}
                      onPress={() => {
                        if (isCollabExpanded) {
                          scheduleSectionCollapseScroll(COLLAB_SECTION_ANCHOR_ID);
                        }
                        setIsCollabExpanded(prev => !prev);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.pinnedCollapseText, isDark && styles.pinnedCollapseTextDark]}
                        maxFontSizeMultiplier={1.1}
                      >
                        {isCollabExpanded
                          ? '▴ 收合其餘進行中協作'
                          : `⚡ 其餘 ${collabActivitiesList.length - 2} 筆進行中協作 (展開 ▾)`}
                      </Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {/* 📌 常態置頂生活記事卡片清單 (慢箋藥單、日常備忘，享有獨立 5 筆全家配額，預設展開最新 2 筆) */}
              {visiblePinnedMemos.length > 0 && (
                <>
                  <View
                    ref={pinnedSectionHeaderRef}
                    style={styles.listSectionHeader}
                    onLayout={(e) => {
                      pinnedSectionHeaderYRef.current = e.nativeEvent.layout.y;
                      if (pendingCompactMemoScrollRef.current?.memoId === PINNED_SECTION_ANCHOR_ID) {
                        scheduleCompactMemoScrollSync();
                      }
                    }}
                  >
                    <Text style={[styles.listSectionHeaderText, isDark && { color: '#FCD34D' }]} maxFontSizeMultiplier={1.1}>
                      📌 置頂記事 ({pinnedMemosList.length})
                    </Text>
                  </View>
                  {visiblePinnedMemos.map(item => (
                    <TransactionItem
                      key={item.id}
                      transaction={item}
                      viewingMemberId={filterMemberId}
                      isLastViewed={item.id === lastViewedTxId}
                      hideDateInCard={false}
                      searchQuery={searchQuery}
                      precomputedLinkedTargets={linkedTargetsByMemoId.get(item.id) ?? []}
                      onPress={tx => {
                        setLastViewedTxId(tx.id);
                        onOpenEditTransaction(tx);
                      }}
                      onCompleteMemo={tx => {
                        setLastViewedTxId(tx.id);
                        onOpenMemoCompletion(tx);
                      }}
                      onTogglePinMemo={handleTogglePinMemo}
                      onViewImage={(url, title) => onViewImage(url, title || '消費收據 / 保固憑證')}
                    />
                  ))}

                  {/* 首頁防霸屏折疊按鈕：超過 2 筆置頂時提供展開 / 收合控制 */}
                  {pinnedMemosList.length > 2 && (
                    <TouchableOpacity
                      style={[styles.pinnedCollapseBtn, isDark && styles.pinnedCollapseBtnDark]}
                      onPress={() => {
                        if (isPinnedExpanded) {
                          scheduleSectionCollapseScroll(PINNED_SECTION_ANCHOR_ID);
                        }
                        setIsPinnedExpanded(prev => !prev);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.pinnedCollapseText, isDark && styles.pinnedCollapseTextDark]}
                        maxFontSizeMultiplier={1.1}
                      >
                        {isPinnedExpanded
                          ? '▴ 收合其餘置頂事項'
                          : `📌 其餘 ${pinnedMemosList.length - 2} 筆置頂事項 (展開 ▾)`}
                      </Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
            </>
          )}

          {/* 按日分組之常規交易與日常生活記事清單（記事分頁改為扁平日期小標＋獨立卡片；其餘分頁維持按日帳頁大卡片） */}
          {groupedNormalTransactions.map((group) =>
            isFlatMemoDayList ? (
              <View key={group.ymd} style={styles.memoDaySection}>
                <View style={styles.memoDaySectionHeader}>
                  <Text
                    style={[styles.memoDaySectionTitle, isDark && styles.memoDaySectionTitleDark]}
                    maxFontSizeMultiplier={1.1}
                    numberOfLines={1}
                  >
                    {group.label}
                  </Text>
                  {group.memoCount > 0 && (
                    <Text
                      style={[styles.dayGroupMemoText, isDark && styles.dayGroupMemoTextDark]}
                      maxFontSizeMultiplier={1.08}
                      numberOfLines={1}
                    >
                      📝 {group.memoCount} 則記事
                    </Text>
                  )}
                </View>

                {group.items.map((item) => (
                  <TransactionItem
                    key={item.id}
                    transaction={item}
                    viewingMemberId={filterMemberId}
                    isLastViewed={item.id === lastViewedTxId}
                    hideDateInCard={false}
                    grouped={false}
                    searchQuery={searchQuery}
                    precomputedLinkedTargets={item.type === 'memo' ? (linkedTargetsByMemoId.get(item.id) ?? []) : undefined}
                    onPress={tx => {
                      setLastViewedTxId(tx.id);
                      onOpenEditTransaction(tx);
                    }}
                    onCompleteMemo={tx => {
                      setLastViewedTxId(tx.id);
                      onOpenMemoCompletion(tx);
                    }}
                    onTogglePinMemo={handleTogglePinMemo}
                    onViewImage={(url, title) => onViewImage(url, title || '消費收據 / 保固憑證')}
                  />
                ))}
              </View>
            ) : (
              <View
                key={group.ymd}
                style={styles.dayGroupCard}
                onLayout={(e) => {
                  dayGroupCardYMapRef.current.set(group.ymd, e.nativeEvent.layout.y);
                }}
              >
                <View style={[styles.dayGroupHeader, isDark && styles.dayGroupHeaderDark]}>
                  <Text
                    style={[styles.dayGroupTitle, isDark && styles.dayGroupTitleDark]}
                    maxFontSizeMultiplier={1.1}
                    numberOfLines={1}
                  >
                    {group.label}
                  </Text>
                  {(group.expense > 0 || group.income > 0 || group.memoCount > 0) && (() => {
                    const hasExpense = group.expense > 0;
                    const hasIncome = group.income > 0;
                    const hasMemo = group.memoCount > 0;
                    const hasFinancialSummary = hasExpense || hasIncome;
                    const summaryItemCount = (hasExpense ? 1 : 0) + (hasIncome ? 1 : 0) + (hasMemo ? 1 : 0);
                    const currencyPrefix = summaryItemCount >= 2 ? '$' : 'NT$ ';
                    return (
                      <View style={styles.dayGroupSummaryWrap}>
                        {hasExpense && (
                          <Text
                            style={[styles.dayGroupExpenseText, isDark && styles.dayGroupExpenseTextDark]}
                            maxFontSizeMultiplier={1.08}
                            numberOfLines={1}
                          >
                            支 -{currencyPrefix}{group.expense.toLocaleString()}
                          </Text>
                        )}
                        {hasIncome && (
                          <Text
                            style={[styles.dayGroupIncomeText, isDark && styles.dayGroupIncomeTextDark]}
                            maxFontSizeMultiplier={1.08}
                            numberOfLines={1}
                          >
                            收 +{currencyPrefix}{group.income.toLocaleString()}
                          </Text>
                        )}
                        {hasMemo && (
                          <Text
                            style={[styles.dayGroupMemoText, isDark && styles.dayGroupMemoTextDark]}
                            maxFontSizeMultiplier={1.08}
                            numberOfLines={1}
                          >
                            {hasFinancialSummary ? `📝 ${group.memoCount}則` : `📝 ${group.memoCount} 則記事`}
                          </Text>
                        )}
                      </View>
                    );
                  })()}
                </View>

                {group.items.map((item, idx) => {
                  if (isCompactAllMemoView && item.type === 'memo') {
                    if (expandedCompactMemoId === item.id) {
                      return (
                        <View
                          key={item.id}
                          ref={(node) => setCompactMemoRowRef(item.id, node)}
                          onLayout={(e) =>
                            handleCompactMemoRowLayout(
                              item.id,
                              group.ymd,
                              e.nativeEvent.layout.y,
                              e.nativeEvent.layout.height
                            )
                          }
                        >
                          <TransactionItem
                            transaction={item}
                            viewingMemberId={filterMemberId}
                            isLastViewed={item.id === lastViewedTxId}
                            isLastInGroup={idx === group.items.length - 1}
                            hideDateInCard
                            inlineExpandedVariant="daily_list"
                            searchQuery={searchQuery}
                            precomputedLinkedTargets={linkedTargetsByMemoId.get(item.id) ?? []}
                            onCollapseExpandedMemo={() => clearExpandedCompactMemo(item.id)}
                            onEditExpandedMemo={(tx) => {
                              setLastViewedTxId(tx.id);
                              onOpenEditTransaction(tx);
                            }}
                            onPress={(tx) => {
                              setLastViewedTxId(tx.id);
                              onOpenEditTransaction(tx);
                            }}
                            onCompleteMemo={(tx) => {
                              setLastViewedTxId(tx.id);
                              onOpenMemoCompletion(tx);
                            }}
                            onTogglePinMemo={handleTogglePinMemo}
                            onViewImage={(url, title) => onViewImage(url, title || '生活記事附件憑證')}
                          />
                        </View>
                      );
                    }
                    const payer = getMemberById(item.paid_by) || item.payer_profile;
                    const completer = item.completed_by ? getMemberById(item.completed_by) : undefined;
                    const compactData = buildCompactMemoDisplayData({
                      item,
                      payer,
                      completer,
                      linkedTargetsCount: (linkedTargetsByMemoId.get(item.id) ?? []).length,
                      knownMemberNames,
                      todayYmd,
                      searchQuery,
                      currentUser,
                      members,
                      context: 'daily_list',
                    });
                    return (
                      <View
                        key={item.id}
                        ref={(node) => setCompactMemoRowRef(item.id, node)}
                        onLayout={(e) =>
                          handleCompactMemoRowLayout(
                            item.id,
                            group.ymd,
                            e.nativeEvent.layout.y,
                            e.nativeEvent.layout.height
                          )
                        }
                      >
                        <CompactMemoRow
                          data={compactData}
                          variant="daily_list"
                          searchQuery={searchQuery}
                          isLastInGroup={idx === group.items.length - 1}
                          isLastViewed={item.id === lastViewedTxId}
                          expandable
                          onPress={() => {
                            setLastViewedTxId(item.id);
                            handleToggleExpandCompactMemo(item.id);
                          }}
                          onLongPress={() => handleTogglePinMemo(item)}
                        />
                      </View>
                    );
                  }
                  return (
                    <TransactionItem
                      key={item.id}
                      transaction={item}
                      viewingMemberId={filterMemberId}
                      isLastViewed={item.id === lastViewedTxId}
                      hideDateInCard={item.type !== 'memo'}
                      grouped
                      isLastInGroup={idx === group.items.length - 1}
                      prevItemIsMemo={!isCompactAllMemoView && idx > 0 && group.items[idx - 1].type === 'memo'}
                      nextItemIsMemo={!isCompactAllMemoView && idx < group.items.length - 1 && group.items[idx + 1].type === 'memo'}
                      searchQuery={searchQuery}
                      precomputedLinkedMemo={item.type !== 'memo' ? (linkedMemoByTxId.get(item.id) ?? null) : undefined}
                      precomputedLinkedTargets={item.type === 'memo' ? (linkedTargetsByMemoId.get(item.id) ?? []) : undefined}
                      onPress={tx => {
                        setLastViewedTxId(tx.id);
                        onOpenEditTransaction(tx);
                      }}
                      onCompleteMemo={tx => {
                        setLastViewedTxId(tx.id);
                        onOpenMemoCompletion(tx);
                      }}
                      onTogglePinMemo={handleTogglePinMemo}
                      onViewImage={(url, title) => onViewImage(url, title || '消費收據 / 保固憑證')}
                    />
                  );
                })}
              </View>
            )
          )}

          {/* 分批動態載入控制列 */}
          {normalTransactionsList.length > displayCount && (
            <View style={styles.loadMoreContainer}>
              <TouchableOpacity
                style={styles.loadMoreBtn}
                onPress={() => updateDisplayCount(prev => Math.min(prev + PAGE_SIZE, normalTransactionsList.length))}
                activeOpacity={0.7}
              >
                <Text style={styles.loadMoreBtnText}>
                  載入更多明細 (+{Math.min(PAGE_SIZE, normalTransactionsList.length - displayCount)} 筆) ▾
                </Text>
                <Text style={styles.loadMoreSubtext}>
                  已顯示 {displayedTransactions.length} / {filteredTransactions.length} 筆
                </Text>
              </TouchableOpacity>

              {normalTransactionsList.length - displayCount > PAGE_SIZE && (
                <TouchableOpacity
                  style={styles.loadAllBtn}
                  onPress={() => updateDisplayCount(normalTransactionsList.length)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.loadAllBtnText}>直接全部展開 ({filteredTransactions.length} 筆)</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {filteredTransactions.length > PAGE_SIZE && displayedTransactions.length >= filteredTransactions.length && (
            <View style={styles.listEndIndicator}>
              <Text style={styles.listEndText}>✨ 已顯示全部 {filteredTransactions.length} 筆明細</Text>
            </View>
          )}
        </>
      )}
      </View>
    </ScrollView>

    {/* 外部固定置頂三態切換浮層（獨立於 ScrollView 外層，確保 Android/iOS/Web 觸控 100% 精準命中） */}
    {isHeaderPinned && (
      <View
        style={styles.stickyPinnedOverlay}
        onLayout={(e) => {
          stickyOverlayHeightRef.current = e.nativeEvent.layout.height;
        }}
      >
        {renderTypeFilterTabs()}
      </View>
    )}

    {/* 浮動捲動進度小藥丸 (滾動時浮現、停留 1.2 秒自動平滑淡出) */}
    {!!scrollPillText && (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.scrollProgressPill,
          { opacity: scrollPillOpacity },
        ]}
      >
        <Text style={styles.scrollProgressPillText} maxFontSizeMultiplier={1.08}>
          📍 {scrollPillText}
        </Text>
      </Animated.View>
    )}

    {/* 📢 首頁智慧提醒底座直達：家庭留言詳情與一鍵簽收彈窗 */}
    {activeNoticeModalData && (
      <GroupOrderCounterModal
        visible={Boolean(activeNoticeModalData)}
        summary={activeNoticeModalData.summary}
        rawTitle={activeNoticeModalData.parsed.title || activeNoticeModalData.tx.category?.name}
        rawNote={activeNoticeModalData.tx.note}
        noticeTxMeta={{
          paid_by: activeNoticeModalData.tx.paid_by,
          creator_id: activeNoticeModalData.tx.creator_id,
          transacted_at: activeNoticeModalData.tx.transacted_at,
          is_settled: activeNoticeModalData.tx.is_settled,
        }}
        isOrganizer={Boolean(
          currentUser?.id &&
            (activeNoticeModalData.tx.creator_id === currentUser.id ||
              activeNoticeModalData.tx.paid_by === currentUser.id)
        )}
        onClose={() => setActiveNoticeModalTxId(null)}
        onToggleItem={() => {}}
        onSettleOrder={async () => {
          await updateTransaction(activeNoticeModalData.tx.id, { is_settled: true });
          setActiveNoticeModalTxId(null);
        }}
        onAppendItem={async (item) => {
          const actorName = item.memberName || currentUser?.display_name || '家人';
          const isAckAction = item.itemName === '確認已收到';
          const updatedNote = isAckAction
            ? toggleNoticeAck(activeNoticeModalData.tx.note || '', actorName, knownMemberNames)
            : setNoticeReply(activeNoticeModalData.tx.note || '', actorName, item.itemName, knownMemberNames);
          await updateTransaction(activeNoticeModalData.tx.id, {
            note: updatedNote,
            orderAppendInfo: {
              memberName: actorName,
              itemName: item.itemName,
              specs: item.specs,
              price: item.price,
            },
          });
        }}
      />
    )}

  </View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors, fontScale: number) => {
  const summaryBottomMinHeight = Math.ceil(30 * fontScale) + 8;
  const compactActionHeight = Math.ceil(24 * fontScale) + 3;
  const summaryHeaderBtnHeight = Math.ceil(18 * fontScale) + 4;

  return StyleSheet.create({
    screenContainer: {
      flex: 1,
    },
    scrollProgressPill: {
      position: 'absolute',
      bottom: 25,
      alignSelf: 'center',
      backgroundColor: colors.background.modal,
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.25,
      shadowRadius: 6,
      elevation: 6,
      zIndex: 999,
    },
    scrollProgressPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.primary,
      letterSpacing: 0.3,
    },
    scrollContent: {
      flexGrow: 1,
    },
    topControlZone: {
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 14,
      backgroundColor: isDark ? colors.background.root : colors.background.cardSubtle,
    },
    ledgerSheetHeaderOuter: {
      backgroundColor: isDark ? colors.background.root : colors.background.cardSubtle,
      zIndex: 10,
    },
    ledgerSheetHeader: {
      backgroundColor: colors.background.card,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderTopWidth: 1.5,
      borderTopColor: isDark ? colors.brand.primaryBorder : colors.border.strong,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
      paddingTop: 8,
      paddingBottom: 10,
      paddingHorizontal: 16,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: isDark ? 0.24 : 0.06,
      shadowRadius: 6,
      elevation: 3,
    },
    ledgerSheetHandle: {
      width: 36,
      height: 3.5,
      borderRadius: 2,
      backgroundColor: colors.border.strong,
      opacity: 0.7,
      alignSelf: 'center',
      marginBottom: 6,
    },
    ledgerSheetBody: {
      flexGrow: 1,
      backgroundColor: colors.background.canvas,
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 96,
    },
    summaryHeroContainer: {
      marginBottom: 0,
    },
    summaryCard: {
      backgroundColor: colors.brand.heroBg,
      borderRadius: 18,
      paddingTop: 14,
      paddingHorizontal: 14,
      paddingBottom: 6,
      shadowColor: colors.brand.heroBg,
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.25,
      shadowRadius: 10,
      elevation: 6,
    },
    summaryCardCollapsed: {
      paddingVertical: 10,
      paddingHorizontal: 14,
    },
    summaryCardWithDock: {
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      borderBottomWidth: 0,
      shadowOpacity: 0.16,
    },
    summaryHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      minHeight: summaryHeaderBtnHeight,
      marginBottom: 8,
    },
    summaryHeaderCollapsed: {
      marginBottom: 4,
    },
    summaryTitleTouchArea: {
      flex: 1,
      marginRight: 8,
    },
    summaryHeaderRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    summaryCollapseBtn: {
      backgroundColor: 'rgba(255, 255, 255, 0.2)',
      width: summaryHeaderBtnHeight + 4,
      height: summaryHeaderBtnHeight,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 0,
      paddingVertical: 0,
      borderRadius: 999,
    },
    summaryCollapseBtnText: {
      fontSize: 13,
      lineHeight: 15,
      color: colors.brand.onPrimary,
      fontWeight: '700',
      includeFontPadding: false,
    },
    summaryCollapsedBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      marginTop: 2,
    },
    summaryCollapsedGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flexShrink: 1,
      minWidth: 0,
    },
    summaryCollapsedGroupRight: {
      justifyContent: 'flex-end',
    },
    summaryCollapsedLabel: {
      fontSize: 12,
      color: colors.brand.heroSubtext,
      fontWeight: '600',
      includeFontPadding: false,
      flexShrink: 0,
    },
    summaryCollapsedVal: {
      fontSize: 14,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
      includeFontPadding: false,
      flexShrink: 1,
    },
    summaryCollapsedNeutralVal: {
      color: colors.brand.onPrimary,
    },
    summaryTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.brand.heroSubtext,
    },
    summaryAllowanceBtn: {
      backgroundColor: 'rgba(255, 255, 255, 0.2)',
      height: summaryHeaderBtnHeight,
      justifyContent: 'center',
      paddingHorizontal: 8,
      paddingVertical: 0,
      borderRadius: 8,
    },
    summaryAllowanceBtnText: {
      fontSize: 11,
      color: colors.brand.onPrimary,
      fontWeight: '700',
      includeFontPadding: false,
    },
    summaryGrid: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    summaryCol: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
    },
    summaryDivider: {
      width: 1,
      backgroundColor: 'rgba(255, 255, 255, 0.2)',
      marginHorizontal: 8,
    },
    summaryLabel: {
      fontSize: 12,
      color: colors.brand.heroSubtext,
      marginBottom: 4,
    },
    summaryLabelLargeFont: {
      fontSize: 10.5,
    },
    summaryVal: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    summaryValLargeFont: {
      fontSize: 14,
    },
    expenseVal: {
      color: '#FCA5A5',
    },
    incomeVal: {
      color: '#6EE7B7',
    },
    summaryBottomInfoRow: {
      marginTop: 6,
      paddingTop: 6,
      minHeight: summaryBottomMinHeight,
      borderTopWidth: 1,
      borderTopColor: 'rgba(255, 255, 255, 0.15)',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    summaryTransferHintCol: {
      flex: 1,
      minWidth: 0,
      gap: 0,
      marginRight: 6,
    },
    summaryTransferHintText: {
      fontSize: 11,
      lineHeight: 15,
      color: colors.brand.heroSubtext,
      fontWeight: '600',
      includeFontPadding: false,
    },
    summaryNetWorthInlineBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: 'rgba(255, 255, 255, 0.16)',
      borderWidth: 1,
      borderColor: 'transparent',
      paddingHorizontal: 7,
      paddingVertical: 5,
      borderRadius: 10,
      gap: 3,
    },
    summaryNetWorthInlineBtnFull: {
      flex: 1,
      justifyContent: 'space-between',
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    summaryNetWorthInlineBtnActive: {
      backgroundColor: 'rgba(255, 255, 255, 0.22)',
      borderColor: 'rgba(255, 255, 255, 0.32)',
    },
    summaryNetWorthLeftGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flex: 1,
      minWidth: 0,
    },
    summaryNetWorthRightGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    summaryNetWorthInlineIcon: {
      fontSize: 12,
    },
    summaryNetWorthInlineText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.onPrimary,
      flexShrink: 1,
      includeFontPadding: false,
    },
    summaryNetWorthStoredBadge: {
      backgroundColor: 'rgba(255, 255, 255, 0.22)',
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 6,
    },
    summaryNetWorthStoredText: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.brand.onPrimary,
      includeFontPadding: false,
    },
    summaryNetWorthInlineArrow: {
      fontSize: 10.5,
      fontWeight: '700',
      color: colors.brand.heroSubtext,
      includeFontPadding: false,
    },
    expandedAssetContentStandalone: {
      marginTop: 10,
      marginBottom: 0,
      gap: 10,
    },
    summaryBudgetSection: {
      marginTop: 9,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: 'rgba(255, 255, 255, 0.15)',
    },
    summaryBudgetUnconfiguredRow: {
      paddingVertical: 6,
      alignItems: 'center',
    },
    summaryBudgetUnconfiguredText: {
      fontSize: 12,
      color: colors.brand.heroSubtext,
      fontWeight: '600',
      includeFontPadding: false,
    },
    summaryBudgetBarWrap: {
      gap: 6,
    },
    summaryBudgetInfoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    summaryBudgetLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.brand.heroSubtext,
      flex: 1,
      marginRight: 8,
      includeFontPadding: false,
    },
    summaryBudgetRightWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
    },
    summaryBudgetPercent: {
      fontSize: 12,
      fontWeight: '700',
      color: '#A7F3D0',
      includeFontPadding: false,
    },
    summaryBudgetPercentOver: {
      color: '#FCA5A5',
    },
    summaryBudgetPercentWarning: {
      color: '#FDE68A',
    },
    summaryBudgetArrow: {
      fontSize: 13,
      color: colors.brand.heroSubtext,
      fontWeight: '700',
      includeFontPadding: false,
    },
    summaryBudgetTrack: {
      height: 6,
      borderRadius: 3,
      backgroundColor: 'rgba(255, 255, 255, 0.22)',
      overflow: 'hidden',
    },
    summaryBudgetFill: {
      height: '100%',
      borderRadius: 3,
    },
    dismissKeyboardText: {
      fontSize: 11,
      color: colors.brand.primaryText,
      fontWeight: '700',
    },
    stickyPinnedOverlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      zIndex: 30,
      elevation: 8,
      backgroundColor: colors.background.card,
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: isDark ? 0.28 : 0.08,
      shadowRadius: 6,
    },
    sectionHeaderTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: compactActionHeight,
      marginBottom: 9,
    },
    sectionInlineTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.primary,
    },
    headerActionBtn: {
      borderWidth: 1,
      borderRadius: 999,
      height: compactActionHeight,
      justifyContent: 'center',
      paddingHorizontal: 9,
      paddingVertical: 0,
      flexShrink: 0,
      marginLeft: 6,
    },
    headerActionBtnText: {
      fontSize: 11.5,
      fontWeight: '700',
      includeFontPadding: false,
    },
    headerActionBlue: {
      backgroundColor: isDark ? '#0C2D48' : '#E0F2FE',
      borderColor: isDark ? '#38BDF8' : '#0284C7',
    },
    headerActionBlueText: {
      color: isDark ? '#7DD3FC' : '#0369A1',
    },
    headerActionPrimary: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    headerActionPrimaryText: {
      color: colors.brand.primaryText,
    },
    headerActionReset: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
    },
    headerActionResetText: {
      color: colors.brand.primaryText,
    },
    typeFilterInlineContainer: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 10,
      padding: 2.5,
      gap: 3,
    },
    typeFilterInlineTab: {
      flex: 1,
      minWidth: 0,
      paddingVertical: 6,
      paddingHorizontal: 4,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    typeFilterInlineTabActiveAll: {
      backgroundColor: colors.background.card,
      borderColor: colors.brand.primaryBorder,
      borderWidth: 1,
      shadowColor: colors.brand.primary,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0 : 0.08,
      shadowRadius: 2,
      elevation: isDark ? 0 : 2,
    },
    typeFilterInlineTabActiveFinancial: {
      backgroundColor: isDark ? '#172554' : '#EFF6FF',
      borderColor: isDark ? '#38BDF8' : '#3B82F6',
      borderWidth: 1,
      shadowColor: '#1D4ED8',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0 : 0.1,
      shadowRadius: 2,
      elevation: isDark ? 0 : 2,
    },
    typeFilterInlineTabActiveMemo: {
      backgroundColor: isDark ? '#3B2608' : '#FEF3C7',
      borderColor: isDark ? '#FBBF24' : '#F59E0B',
      borderWidth: 1,
      shadowColor: '#B45309',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0 : 0.1,
      shadowRadius: 2,
      elevation: isDark ? 0 : 2,
    },
    typeFilterInlineTabText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.muted,
    },
    typeFilterInlineTabTextActiveAll: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    typeFilterInlineTabTextActiveFinancial: {
      color: isDark ? '#93C5FD' : '#1D4ED8',
      fontWeight: '800',
    },
    typeFilterInlineTabTextActiveMemo: {
      color: isDark ? '#FCD34D' : '#B45309',
      fontWeight: '800',
    },
    searchBarContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 8,
    },
    searchBarInner: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.background.canvas,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      paddingHorizontal: 10,
      paddingVertical: Platform.OS === 'ios' ? 8 : 4,
      minHeight: 40,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.03,
      shadowRadius: 2,
      elevation: 1,
    },
    searchDismissBtn: {
      marginLeft: 6,
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 6,
      backgroundColor: colors.brand.primarySubtle,
    },
    invoiceMenuBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? colors.background.cardSubtle : colors.background.canvas,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      paddingHorizontal: 9,
      minHeight: 40,
      gap: 3,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.03,
      shadowRadius: 2,
      elevation: 1,
    },
    invoiceMenuBtnIcon: {
      fontSize: 13.5,
    },
    invoiceMenuBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.primary,
    },
    searchStatsBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 6,
      marginBottom: 8,
      gap: 8,
    },
    searchStatsText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    searchStatsAllMonthBtn: {
      backgroundColor: colors.background.card,
      borderColor: colors.brand.primaryBorder,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
      flexShrink: 0,
    },
    searchStatsAllMonthText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    searchBarIcon: {
      fontSize: 14,
      marginRight: 8,
    },
    searchBarInput: {
      flex: 1,
      fontSize: 13,
      color: colors.text.primary,
      paddingVertical: 4,
    },
    searchClearBtn: {
      padding: 4,
      marginLeft: 4,
    },
    searchClearText: {
      fontSize: 14,
      color: colors.text.muted,
      fontWeight: '600',
    },
    merchantFilterScroll: {
      flexDirection: 'row',
      gap: 8,
      paddingBottom: 8,
      paddingHorizontal: 2,
    },
    merchantFilterChip: {
      backgroundColor: colors.background.cardSubtle,
      paddingVertical: 5,
      paddingHorizontal: 11,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    merchantFilterChipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    merchantFilterChipText: {
      fontSize: 12,
      color: colors.text.secondary,
      fontWeight: '500',
    },
    merchantFilterChipTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '700',
    },
    filterToolbarWrapper: {
      marginBottom: 8,
    },
    filterToolbarScroll: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingRight: 28,
    },
    monthStepperGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? colors.background.cardSubtle : colors.background.canvas,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border.default,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.04,
      shadowRadius: 2,
      elevation: 1,
      overflow: 'hidden',
    },
    monthStepperArrowBtn: {
      paddingVertical: 6,
      paddingHorizontal: 9,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monthStepperArrowDisabled: {
      opacity: 0.3,
    },
    monthStepperArrowText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    monthStepperCenterBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
      paddingHorizontal: 4,
      gap: 4,
    },
    filterQuickToggleChip: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? colors.background.cardSubtle : colors.background.canvas,
      paddingVertical: 6,
      paddingHorizontal: 11,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    filterQuickToggleText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    filterCloudToggleChipActive: {
      backgroundColor: isDark ? '#0C2D48' : '#E0F2FE',
      borderColor: isDark ? '#38BDF8' : '#0284C7',
    },
    filterCloudToggleTextActive: {
      color: isDark ? '#7DD3FC' : '#0369A1',
      fontWeight: '700',
    },
    filterDuplicateChipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    filterDuplicateTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '700',
    },
    listSectionHeader: {
      paddingHorizontal: 2,
      paddingTop: 2,
      paddingBottom: 6,
    },
    listSectionHeaderText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#B45309',
      letterSpacing: 0.3,
    },
    memoDaySection: {
      marginBottom: 4,
    },
    memoDaySectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
      paddingTop: 4,
      paddingBottom: 6,
      gap: 8,
    },
    memoDaySectionTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.secondary,
      flexShrink: 1,
    },
    memoDaySectionTitleDark: {
      color: colors.text.primary,
    },
    dayGroupCard: {
      backgroundColor: colors.background.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border.default,
      marginBottom: 12,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0 : 0.04,
      shadowRadius: 3,
      elevation: isDark ? 0 : 1,
    },
    dayGroupHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.background.cardSubtle,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255, 255, 255, 0.06)' : colors.border.default,
      gap: 8,
    },
    dayGroupHeaderDark: {
      borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    },
    dayGroupTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.secondary,
      flexShrink: 0,
    },
    dayGroupTitleDark: {
      color: colors.text.primary,
    },
    dayGroupSummaryWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      flexWrap: 'wrap',
      rowGap: 2,
      columnGap: 8,
      flex: 1,
      minWidth: 0,
    },
    dayGroupExpenseText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: '#EF4444',
    },
    dayGroupExpenseTextDark: {
      color: '#FCA5A5',
    },
    dayGroupIncomeText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: '#059669',
    },
    dayGroupIncomeTextDark: {
      color: '#6EE7B7',
    },
    dayGroupMemoText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: '#D97706',
    },
    dayGroupMemoTextDark: {
      color: '#FCD34D',
    },
    filterChip: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? colors.background.cardSubtle : colors.background.canvas,
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border.default,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.04,
      shadowRadius: 2,
      elevation: 1,
      gap: 5,
    },
    filterChipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    filterChipIcon: {
      fontSize: 13,
    },
    filterChipText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    filterChipTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '700',
    },
    filterChipArrow: {
      fontSize: 11,
      color: colors.text.muted,
      marginLeft: 2,
    },
    filterChipArrowActive: {
      color: colors.brand.primary,
    },
    filterEmptyResetBtn: {
      marginTop: 12,
      backgroundColor: colors.brand.primarySubtle,
      paddingVertical: 8,
      paddingHorizontal: 16,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    filterEmptyResetText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.brand.primaryText,
    },
    emptyBox: {
      alignItems: 'center',
      paddingVertical: 60,
    },
    emptyIcon: {
      fontSize: 48,
      marginBottom: 12,
    },
    emptyText: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    emptySubtext: {
      fontSize: 13,
      color: colors.text.muted,
      marginTop: 4,
    },
    loadMoreContainer: {
      marginTop: 12,
      marginBottom: 8,
      alignItems: 'center',
      gap: 8,
    },
    loadMoreBtn: {
      width: '100%',
      backgroundColor: colors.background.card,
      borderWidth: 1.5,
      borderColor: colors.border.default,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.04,
      shadowRadius: 2,
      elevation: 1,
    },
    loadMoreBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    loadMoreSubtext: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 3,
      fontWeight: '600',
    },
    loadAllBtn: {
      paddingVertical: 6,
      paddingHorizontal: 12,
    },
    loadAllBtnText: {
      fontSize: 12,
      color: colors.text.muted,
      textDecorationLine: 'underline',
      fontWeight: '600',
    },
    pinnedCollapseBtn: {
      width: '100%',
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFBEB',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
      marginBottom: 10,
    },
    pinnedCollapseBtnDark: {
      backgroundColor: 'rgba(245, 158, 11, 0.15)',
      borderColor: 'rgba(245, 158, 11, 0.45)',
    },
    pinnedCollapseText: {
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? '#FBBF24' : '#D97706',
    },
    pinnedCollapseTextDark: {
      color: '#FBBF24',
    },
    topBoardCard: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.08)' : '#FFFDF5',
      borderRadius: 16,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FCD34D',
      marginBottom: 12,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0 : 0.04,
      shadowRadius: 3,
      elevation: isDark ? 0 : 1,
    },
    topBoardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FEF3C7',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
      gap: 8,
    },
    topBoardTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 13,
      fontWeight: '800',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    topBoardLinkBtn: {
      flexShrink: 0,
      paddingHorizontal: 4,
      paddingVertical: 2,
    },
    topBoardLinkText: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#FBBF24' : '#B45309',
    },
    topBoardFooterBtn: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: isDark ? 'rgba(245, 158, 11, 0.32)' : '#FDE68A',
      paddingVertical: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.06)' : '#FFFBEB',
    },
    topBoardFooterText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: isDark ? '#FBBF24' : '#B45309',
    },
    listEndIndicator: {
      marginTop: 14,
      marginBottom: 8,
      alignItems: 'center',
    },
    listEndText: {
      fontSize: 12,
      color: colors.text.muted,
      fontWeight: '500',
    },
  });
};
