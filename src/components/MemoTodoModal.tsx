import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  Linking,
  Animated,
  BackHandler,
} from 'react-native';
import { Text } from './common/Text';
import { showAlert, showConfirm } from '../lib/alert';

import { Transaction } from '../types/database';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { parseMemoNote, getLocalDateYmd, decodeMemoMerchantTag, parseMemoChecklist, formatMemoCompletedDate, formatMemoCompletedTime, formatMemoFooterAuthorText, isMemoPinned, checkMemoPinQuota, getItemDueDateBadge, getEffectiveMemoReminderDate, isMemoRelayEnabled, getMemoRelayOffsetDays, getSmartMemoRelaySuggestion, formatLinkedTransactionSummary, updateChecklistItemReply, buildReopenMemoConfirmPrompt, isRecurringMemo, getRecurringMemoScheduleInfo, formatRecurringLastCheckInSummary, MemoChecklistItem } from '../lib/memo';
import { doesMemoMatchScope } from '../lib/lifeCalendar';
import { formatMemoReminderBadge } from '../lib/lunar';
import { HorizontalScrollView } from './HorizontalScrollView';
import {
  isGroupOrderMemo,
  computeGroupOrderSummary,
  getCollaborativeBoardUiMeta,
  hasMemberVotedOption,
  appendGroupOrderItem,
  updateGroupOrderItem,
  deleteGroupOrderItem,
  updateGroupOrderItemMember,
  extendOrderDeadline,
  toggleGroupOrderVote,
  finalizeGroupOrderVote,
  convertVoteToFoodOrder,
  updateGroupOrderVoteOption,
  formatCollaborativeItemDisplayText,
  findMemberByCollaborativeName,
  isScholarshipBountyMemo,
  resolveNoticeAckStatus,
  toggleNoticeAck,
  setNoticeReply,
  MemberEarningSummary,
} from '../lib/groupOrder';
import { GroupOrderAppendModal } from './GroupOrderAppendModal';
import { GroupOrderCounterModal } from './GroupOrderCounterModal';
import { MemoItemReplyModal } from './MemoItemReplyModal';

type TodoTab = 'all' | 'today' | 'upcoming' | 'undated' | 'completed';
type TodoScope = 'all' | 'mine';

const MEMO_PAGE_SIZE = 25;

interface MemoTodoModalProps {
  visible: boolean;
  isCovered?: boolean;
  embedded?: boolean;
  onClose: () => void;
  onEditMemo: (tx: Transaction) => void;
  onAddMemo: () => void;
  onCompleteMemo?: (tx: Transaction) => void;
  focusMemoId?: string | null;
  onClearFocusMemoId?: () => void;
}

export const MemoTodoModal: React.FC<MemoTodoModalProps> = ({
  visible,
  isCovered = false,
  embedded = false,
  onClose,
  onEditMemo,
  onAddMemo,
  onCompleteMemo,
  focusMemoId,
  onClearFocusMemoId,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const { transactions, getMemberById, toggleMemoSettled, toggleMemoChecklistItem, updateTransaction, addTransaction, transferAllowance, categories, members, currentUser, isOwner, isReadOnly, currentLedger, dismissedRelayPromptIds, dismissRelayPrompt } = useLedger();
  const transactionsRef = useRef(transactions);
  transactionsRef.current = transactions;
  const knownMemberNames = useMemo(() => members.map((m) => m.display_name).filter(Boolean), [members]);
  const [activeTab, setActiveTab] = useState<TodoTab>('all');
  const [scopeFilter, setScopeFilter] = useState<TodoScope>('all');
  const [visibleCount, setVisibleCount] = useState<number>(MEMO_PAGE_SIZE);
  const activeTabRef = useRef<TodoTab>(activeTab);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  const tabScrollRef = useRef<ScrollView>(null);
  const tabScrollViewportWidthRef = useRef<number>(0);
  const tabScrollContentWidthRef = useRef<number>(0);
  const tabChipLayoutsRef = useRef<Partial<Record<TodoTab, { x: number; width: number }>>>({});

  const scrollActiveTabIntoView = useCallback((targetTab: TodoTab, animated: boolean = true) => {
    const scrollNode = tabScrollRef.current;
    if (!scrollNode) return;
    if (targetTab === 'all') {
      scrollNode.scrollTo({ x: 0, y: 0, animated });
      return;
    }
    const viewportW = tabScrollViewportWidthRef.current;
    const contentW = tabScrollContentWidthRef.current;
    const maxScrollX = Math.max(0, contentW - viewportW);
    if (targetTab === 'completed') {
      if (maxScrollX > 0) {
        scrollNode.scrollTo({ x: maxScrollX, y: 0, animated });
      } else {
        scrollNode.scrollToEnd({ animated });
      }
      return;
    }
    const layout = tabChipLayoutsRef.current[targetTab];
    if (!layout || !viewportW) return;
    const centeredX = layout.x - (viewportW - layout.width) / 2;
    const clampedX = maxScrollX > 0 ? Math.min(maxScrollX, Math.max(0, centeredX)) : Math.max(0, centeredX);
    scrollNode.scrollTo({ x: clampedX, y: 0, animated });
  }, []);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      scrollActiveTabIntoView(activeTabRef.current, false);
    }, 40);
    return () => clearTimeout(timer);
  }, [visible, scopeFilter, scrollActiveTabIntoView]);

  const [activeGroupOrderTx, setActiveGroupOrderTx] = useState<Transaction | null>(null);
  const liveActiveGroupOrderTx = useMemo(
    () => (activeGroupOrderTx ? (transactions.find(t => t.id === activeGroupOrderTx.id) || activeGroupOrderTx) : null),
    [transactions, activeGroupOrderTx]
  );
  const [isGroupOrderAppendOpen, setIsGroupOrderAppendOpen] = useState(false);
  const [isGroupOrderCounterOpen, setIsGroupOrderCounterOpen] = useState(false);
  const [replyingTarget, setReplyingTarget] = useState<{ tx: Transaction; item: MemoChecklistItem } | null>(null);

  // 剛才查看高光聚焦錨點（記住最後點開編輯的記事項目，回到總覽後保留 6 秒溫和高光藍框與標籤）
  const [lastViewedMemoId, setLastViewedMemoId] = useState<string | null>(null);
  const lastViewedMemoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 浮動捲動進度小藥丸（滾動時浮現、靜止 1.2 秒自動平滑淡出）
  const [scrollPillText, setScrollPillText] = useState<string>('');
  const [scrollPillOpacity] = useState(() => new Animated.Value(0));
  const scrollPillTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 覆蓋層登場滑入與淡入動畫
  const [entryAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (visible) {
      entryAnim.setValue(0);
      Animated.timing(entryAnim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
    } else {
      setActiveTab('all');
      setScopeFilter('all');
      setVisibleCount(MEMO_PAGE_SIZE);
      setLastViewedMemoId(null);
      setScrollPillText('');
    }
  }, [visible, entryAnim]);

  useEffect(() => {
    if (visible && focusMemoId) {
      const targetMemo = transactionsRef.current.find((t) => t.id === focusMemoId);
      const targetTab: TodoTab = targetMemo?.is_settled ? 'completed' : 'all';
      setActiveTab(targetTab);
      setScopeFilter('all');
      setLastViewedMemoId(focusMemoId);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      scrollActiveTabIntoView(targetTab, false);
    }
  }, [visible, focusMemoId, scrollActiveTabIntoView]);

  useEffect(() => {
    if (lastViewedMemoTimer.current) {
      clearTimeout(lastViewedMemoTimer.current);
      lastViewedMemoTimer.current = null;
    }
    if (!lastViewedMemoId || !visible || isCovered) {
      return;
    }
    lastViewedMemoTimer.current = setTimeout(() => {
      setLastViewedMemoId(null);
    }, 6000);
  }, [lastViewedMemoId, visible, isCovered]);

  useEffect(() => {
    return () => {
      if (lastViewedMemoTimer.current) clearTimeout(lastViewedMemoTimer.current);
      if (scrollPillTimer.current) clearTimeout(scrollPillTimer.current);
    };
  }, []);

  // 切換分頁時立即捲動橫向標籤條對準、解除聚焦置頂並歸零清單位置
  const handleTabChange = (newTab: TodoTab) => {
    onClearFocusMemoId?.();
    scrollActiveTabIntoView(newTab, true);
    setVisibleCount(MEMO_PAGE_SIZE);
    setActiveTab(newTab);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  // 切換視角時解除聚焦置頂、重置分批載入數量並歸零置頂
  const handleScopeChange = (newScope: TodoScope) => {
    onClearFocusMemoId?.();
    setScopeFilter(newScope);
    setVisibleCount(MEMO_PAGE_SIZE);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  // 顯式關閉彈窗時歸零分頁、視角、高光錨點與捲動位置
  const handleExplicitClose = useCallback(() => {
    onClearFocusMemoId?.();
    setActiveTab('all');
    setScopeFilter('all');
    setVisibleCount(MEMO_PAGE_SIZE);
    setLastViewedMemoId(null);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    tabScrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
    onClose();
  }, [onClose, onClearFocusMemoId]);

  // Android 硬體返回鍵攔截：僅當待辦總覽以彈窗模式位於最上層且無子彈窗開啟時關閉總覽
  useEffect(() => {
    if (!visible || embedded) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isCovered && !isGroupOrderAppendOpen && !isGroupOrderCounterOpen && !replyingTarget) {
        handleExplicitClose();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [visible, embedded, isCovered, isGroupOrderAppendOpen, isGroupOrderCounterOpen, replyingTarget, handleExplicitClose]);

  // 每次開啟彈窗或交易更新時，精準取得本地最新日期 (避免空依賴緩存或 UTC 時區差)
  const todayYmd = useMemo(() => getLocalDateYmd(), [visible, transactions]);

  // 依當前視角篩選生活記事母體 (連動指標看板與各分類統計數字)
  const allMemos = useMemo(() => {
    return transactions.filter(t => {
      if (t.type !== 'memo') return false;
      return doesMemoMatchScope(t, scopeFilter, currentUser?.id);
    });
  }, [transactions, scopeFilter, currentUser?.id]);

  // 今日或已逾期待辦 (未完成，置頂項目最先，進行中開團/投票次之)
  const todayAndOverdueMemos = useMemo(() => {
    const list = allMemos
      .filter(t => {
        if (t.is_settled) return false;
        const effDate = getEffectiveMemoReminderDate(t);
        return !!effDate && effDate <= todayYmd;
      })
      .sort((a, b) => (getEffectiveMemoReminderDate(a) || '').localeCompare(getEffectiveMemoReminderDate(b) || ''));
    const pinned = list.filter(m => isMemoPinned(m));
    const unpinned = list.filter(m => !isMemoPinned(m));
    const unpinnedInteractive = unpinned.filter(m => isGroupOrderMemo(m.category?.name, m.note));
    const normalUnpinned = unpinned.filter(m => !isGroupOrderMemo(m.category?.name, m.note));
    return [...pinned, ...unpinnedInteractive, ...normalUnpinned];
  }, [allMemos, todayYmd]);

  // 未來到期預告 (未完成，置頂項目最先，進行中開團/投票次之)
  const upcomingMemos = useMemo(() => {
    const list = allMemos
      .filter(t => {
        if (t.is_settled) return false;
        const effDate = getEffectiveMemoReminderDate(t);
        return !!effDate && effDate > todayYmd;
      })
      .sort((a, b) => (getEffectiveMemoReminderDate(a) || '').localeCompare(getEffectiveMemoReminderDate(b) || ''));
    const pinned = list.filter(m => isMemoPinned(m));
    const unpinned = list.filter(m => !isMemoPinned(m));
    const unpinnedInteractive = unpinned.filter(m => isGroupOrderMemo(m.category?.name, m.note));
    const normalUnpinned = unpinned.filter(m => !isGroupOrderMemo(m.category?.name, m.note));
    return [...pinned, ...unpinnedInteractive, ...normalUnpinned];
  }, [allMemos, todayYmd]);

  // 日常備忘 (未設提醒日期且未完成，置頂項目最先，進行中開團/投票/採買時效活動次之，一般雜記在後)
  const undatedMemos = useMemo(() => {
    const list = allMemos.filter(t => !t.is_settled && !getEffectiveMemoReminderDate(t));
    const pinned = list.filter(m => isMemoPinned(m));
    const unpinned = list.filter(m => !isMemoPinned(m));
    const unpinnedInteractive = unpinned.filter(m => isGroupOrderMemo(m.category?.name, m.note));
    const normalUnpinned = unpinned.filter(m => !isGroupOrderMemo(m.category?.name, m.note));
    return [...pinned, ...unpinnedInteractive, ...normalUnpinned];
  }, [allMemos]);

  // 已完成辦妥記事 (依辦妥時間 completed_at 降序排序，最新辦妥排在最上方；辦妥事項完全不置頂)
  const completedMemos = useMemo(() => {
    const getCompletionTimestamp = (item: Transaction): number => {
      const raw = item.completed_at || decodeMemoMerchantTag(item.merchant).completedAt || item.updated_at || item.transacted_at;
      if (!raw) return 0;
      const t = new Date(raw).getTime();
      return isNaN(t) ? 0 : t;
    };

    return allMemos
      .filter(t => !!t.is_settled)
      .sort((a, b) => {
        const timeA = getCompletionTimestamp(a);
        const timeB = getCompletionTimestamp(b);
        if (timeB !== timeA) return timeB - timeA;
        return (b.transacted_at || '').localeCompare(a.transacted_at || '');
      });
  }, [allMemos]);

  // 全部未完成待辦 (進行中開團/投票/採買等五大協作活動天然常駐榜首，其餘置頂事項次之，一般待辦在後)
  const activeMemos = useMemo(() => {
    const raw = [...todayAndOverdueMemos, ...upcomingMemos, ...undatedMemos];
    // 依 id 去重並將協作活動與置頂項目統一拉至最頂部
    const seen = new Set<string>();
    const deduplicated = raw.filter(m => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
    const activeCollab = deduplicated.filter(m => isGroupOrderMemo(m.category?.name, m.note));
    const otherMemos = deduplicated.filter(m => !isGroupOrderMemo(m.category?.name, m.note));
    const pinned = otherMemos.filter(m => isMemoPinned(m));
    const normal = otherMemos.filter(m => !isMemoPinned(m));
    return [...activeCollab, ...pinned, ...normal];
  }, [todayAndOverdueMemos, upcomingMemos, undatedMemos]);

  // 當前分頁顯示之項目清單
  const displayList = useMemo(() => {
    let list: Transaction[] = [];
    switch (activeTab) {
      case 'today':
        list = todayAndOverdueMemos;
        break;
      case 'upcoming':
        list = upcomingMemos;
        break;
      case 'undated':
        list = undatedMemos;
        break;
      case 'completed':
        list = completedMemos;
        break;
      case 'all':
      default:
        list = activeMemos;
        break;
    }
    // 🎯 任務導引焦點置頂：若指定了目標記事 ID，直接將該記事排在清單最第 1 位（含已辦妥分頁）
    if (focusMemoId) {
      const focusItem = list.find(m => m.id === focusMemoId);
      if (focusItem) {
        return [focusItem, ...list.filter(m => m.id !== focusMemoId)];
      }
    }
    return list;
  }, [activeTab, todayAndOverdueMemos, upcomingMemos, undatedMemos, completedMemos, activeMemos, focusMemoId]);

  // 預先建立記事與連動交易之索引表，避免每張卡片重複全表掃描
  const linkedTxsByMemoId = useMemo(() => {
    const byId = new Map<string, Transaction>();
    transactions.forEach((t) => byId.set(t.id, t));
    const map = new Map<string, Transaction[]>();
    const addLink = (memoId: string, target: Transaction) => {
      let arr = map.get(memoId);
      if (!arr) {
        arr = [];
        map.set(memoId, arr);
      }
      if (!arr.some((e) => e.id === target.id)) {
        arr.push(target);
      }
    };
    transactions.forEach((t) => {
      if (t.type === 'memo' && t.linked_transaction_id) {
        const direct = byId.get(t.linked_transaction_id);
        if (direct) addLink(t.id, direct);
      }
      if (t.linked_transaction_id && t.linked_transaction_id !== t.id) {
        const parent = byId.get(t.linked_transaction_id);
        if (parent && parent.type === 'memo') {
          addLink(parent.id, t);
        }
      }
    });
    return map;
  }, [transactions]);

  const effectiveVisibleCount = useMemo(() => {
    let limit = visibleCount;
    if (focusMemoId) {
      const idx = displayList.findIndex((m) => m.id === focusMemoId);
      if (idx >= limit) {
        limit = idx + 10;
      }
    }
    return Math.min(displayList.length, limit);
  }, [visibleCount, displayList, focusMemoId]);

  const renderedList = useMemo(
    () => displayList.slice(0, effectiveVisibleCount),
    [displayList, effectiveVisibleCount]
  );
  const hasMoreItems = renderedList.length < displayList.length;

  // 計算距今天數狀態
  const getDueStatus = (item: Transaction) => {
    const decoded = decodeMemoMerchantTag(item.merchant);
    const reminderDateStr = getEffectiveMemoReminderDate(item);
    if (!reminderDateStr) return null;
    const isRelay = isMemoRelayEnabled(item);
    const relayOffset = getMemoRelayOffsetDays(item);
    const relayPrefix = isRelay ? '🔁 ' : '';
    const relayOffsetSuffix = isRelay && relayOffset !== undefined
      ? (relayOffset < 0 ? `·提前${Math.abs(relayOffset)}天預告` : '·僅當天提醒')
      : '';
    const cal = item.reminder_calendar || decoded.reminderCalendar;
    const rep = item.reminder_repeat || decoded.reminderRepeat;
    const badge = formatMemoReminderBadge(reminderDateStr, cal, rep);
    const detailSuffix = `${badge ? ` · ${badge.fullText}` : ` (${reminderDateStr.slice(5)})`}${relayOffsetSuffix}`;

    if (reminderDateStr === todayYmd) {
      return {
        label: `${relayPrefix}今天到期${badge?.isLunar || (rep && rep !== 'once') || isRelay ? detailSuffix : ''}`,
        type: 'today',
        color: isDark ? '#FDBA74' : '#EA580C',
        bg: isDark ? 'rgba(234, 88, 12, 0.2)' : '#FFF7ED',
        border: isDark ? 'rgba(251, 146, 60, 0.45)' : '#FDBA74',
      };
    }
    const rDate = new Date(reminderDateStr + 'T00:00:00');
    const tDate = new Date(todayYmd + 'T00:00:00');
    const diffDays = Math.round((rDate.getTime() - tDate.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) {
      const recInfo = isRecurringMemo(item) ? getRecurringMemoScheduleInfo(item) : null;
      const nextHint = recInfo?.isGraceOverdue && recInfo.nextYmd
        ? ` · 下期 ${Number(recInfo.nextYmd.slice(5, 7))}/${Number(recInfo.nextYmd.slice(8, 10))}`
        : '';
      return {
        label: `${relayPrefix}逾期 ${Math.abs(diffDays)} 天${detailSuffix}${nextHint}`,
        type: 'overdue',
        color: isDark ? '#FCA5A5' : '#DC2626',
        bg: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEF2F2',
        border: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FECACA',
      };
    }
    if (diffDays === 1) {
      return {
        label: `${relayPrefix}明天到期${detailSuffix}`,
        type: 'tomorrow',
        color: colors.brand.primaryText,
        bg: colors.brand.primarySubtle,
        border: colors.brand.primaryBorder,
      };
    }
    if (diffDays <= 7) {
      return {
        label: `${relayPrefix}${diffDays}天後到期${detailSuffix}`,
        type: 'upcoming7Days',
        color: isDark ? '#67E8F9' : '#0891B2',
        bg: isDark ? 'rgba(6, 182, 212, 0.18)' : '#ECFEFF',
        border: isDark ? 'rgba(34, 211, 238, 0.4)' : '#A5F3FC',
      };
    }
    return {
      label: `${relayPrefix}還有 ${diffDays} 天${detailSuffix}`,
      type: 'upcoming',
      color: isDark ? '#94A3B8' : '#64748B',
      bg: isDark ? 'rgba(148, 163, 184, 0.16)' : '#F8FAFC',
      border: isDark ? 'rgba(148, 163, 184, 0.32)' : '#E2E8F0',
    };
  };

  // 正文超連結自動識別與點擊開啟支援
  const renderContentWithLinks = (content: string, isCompleted: boolean) => {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = content.split(urlRegex);
    if (parts.length === 1) {
      return content;
    }
    return parts.map((part, index) => {
      if (part.match(urlRegex)) {
        return (
          <Text
            key={index}
            style={[styles.linkText, isCompleted && styles.linkTextCompleted]}
            onPress={(e: any) => {
              e?.stopPropagation?.();
              Linking.openURL(part).catch(() => {});
            }}
          >
            {part}
          </Text>
        );
      }
      return part;
    });
  };

  if (!visible) return null;

  const contentInner = (
    <>
          {/* 頂部標題列（內嵌於「生活」主頁時隱藏，節省空間） */}
          {!embedded && (
            <View style={styles.header}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.title} maxFontSizeMultiplier={1.12}>📋 生活備忘與待辦總覽</Text>
              </View>
              <View style={styles.headerRightActions}>
                <TouchableOpacity onPress={handleExplicitClose} style={styles.closeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.closeText} maxFontSizeMultiplier={1.15}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* 單排整合控制列：左側固定「全家／我的」視角開關 ＋ 右側可滑動分類篩選膠囊（附左右滑動提示） */}
          <View style={styles.controlBarRow}>
            <View style={styles.scopeSwitchContainer}>
              <TouchableOpacity
                style={[styles.scopeTab, scopeFilter === 'all' && styles.scopeTabActive]}
                onPress={() => handleScopeChange('all')}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.scopeTabText, scopeFilter === 'all' && styles.scopeTabTextActive]}
                  maxFontSizeMultiplier={1.06}
                  numberOfLines={1}
                >
                  全家
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.scopeTab, scopeFilter === 'mine' && styles.scopeTabActive]}
                onPress={() => handleScopeChange('mine')}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.scopeTabText, scopeFilter === 'mine' && styles.scopeTabTextActive]}
                  maxFontSizeMultiplier={1.06}
                  numberOfLines={1}
                >
                  我的
                </Text>
              </TouchableOpacity>
            </View>

            <HorizontalScrollView
              ref={tabScrollRef}
              showsHorizontalScrollIndicator={false}
              showScrollHints
              scrollHintBgColor={embedded ? colors.background.canvas : colors.background.modal}
              containerStyle={styles.tabScrollContainer}
              contentContainerStyle={styles.tabScrollContent}
              onLayout={(e) => {
                tabScrollViewportWidthRef.current = e.nativeEvent.layout.width;
              }}
              onContentSizeChange={(w) => {
                tabScrollContentWidthRef.current = w;
              }}
            >
              {[
                { key: 'all' as TodoTab, label: `全部待辦 (${activeMemos.length})`, urgent: false },
                {
                  key: 'today' as TodoTab,
                  label: `${todayAndOverdueMemos.length > 0 ? '🚨 ' : ''}今日與逾期 (${todayAndOverdueMemos.length})`,
                  urgent: todayAndOverdueMemos.length > 0,
                },
                { key: 'upcoming' as TodoTab, label: `🗓️ 未到期預告 (${upcomingMemos.length})`, urgent: false },
                { key: 'undated' as TodoTab, label: `📝 日常雜記 (${undatedMemos.length})`, urgent: false },
                { key: 'completed' as TodoTab, label: `✓ 已辦妥 (${completedMemos.length})`, urgent: false },
              ].map((t) => {
                const isSelected = activeTab === t.key;
                return (
                  <TouchableOpacity
                    key={t.key}
                    style={[
                      styles.tabChip,
                      t.urgent && !isSelected && styles.tabChipUrgent,
                      isSelected && styles.tabChipActive,
                    ]}
                    onPress={() => handleTabChange(t.key)}
                    onLayout={(e) => {
                      const { x, width } = e.nativeEvent.layout;
                      tabChipLayoutsRef.current[t.key] = { x, width };
                    }}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.tabChipText,
                        t.urgent && !isSelected && styles.tabChipTextUrgent,
                        isSelected && styles.tabChipTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                      numberOfLines={1}
                    >
                      {t.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </HorizontalScrollView>
          </View>

          {/* 待辦事項列表（切換分頁與視角自動歸零置頂） */}
          <ScrollView
            ref={scrollRef}
            key={`${activeTab}_${scopeFilter}`}
            style={[styles.listArea, embedded && styles.listAreaEmbedded]}
            contentContainerStyle={[styles.listContent, embedded && styles.listContentEmbedded]}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={100}
            onScroll={({ nativeEvent }) => {
              const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
              if (hasMoreItems && contentSize.height - (contentOffset.y + layoutMeasurement.height) < 320) {
                setVisibleCount((prev) => Math.min(displayList.length, Math.max(prev, effectiveVisibleCount) + MEMO_PAGE_SIZE));
              }
              const total = displayList.length;
              const renderedTotal = renderedList.length;
              if (total > 3 && renderedTotal > 0) {
                const scrollable = contentSize.height - layoutMeasurement.height;
                if (scrollable > 0) {
                  const ratio = Math.max(0, Math.min(1, contentOffset.y / scrollable));
                  const currentIndex = Math.min(renderedTotal, Math.max(1, Math.round(ratio * (renderedTotal - 1)) + 1));
                  const currentItem = renderedList[currentIndex - 1];
                  const dateStr = currentItem?.transacted_at ? currentItem.transacted_at.split('T')[0].slice(5) : '';

                  const pillText = dateStr
                    ? `第 ${currentIndex} / ${total} 則 · ${dateStr}`
                    : `第 ${currentIndex} / ${total} 則 (${Math.round(ratio * 100)}%)`;

                  setScrollPillText(pillText);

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
          >
            {/* 統計摘要指標列（置於捲動區最上方，往下瀏覽待辦時自動隨清單收走以釋放閱讀空間） */}
            <View style={styles.metricsRow}>
              <TouchableOpacity
                style={[styles.metricCard, activeTab === 'today' && styles.metricCardActive]}
                onPress={() => handleTabChange('today')}
                activeOpacity={0.7}
              >
                <Text
                  style={styles.metricLabel}
                  maxFontSizeMultiplier={1.06}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  今日/逾期 🚨
                </Text>
                <Text
                  style={[styles.metricValue, { color: colors.status.expense }]}
                  maxFontSizeMultiplier={1.12}
                >
                  {todayAndOverdueMemos.length}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.metricCard, activeTab === 'upcoming' && styles.metricCardActive]}
                onPress={() => handleTabChange('upcoming')}
                activeOpacity={0.7}
              >
                <Text
                  style={styles.metricLabel}
                  maxFontSizeMultiplier={1.06}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  未到期預告 🗓️
                </Text>
                <Text
                  style={[styles.metricValue, { color: colors.brand.primaryText }]}
                  maxFontSizeMultiplier={1.12}
                >
                  {upcomingMemos.length}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.metricCard, activeTab === 'completed' && styles.metricCardActive]}
                onPress={() => handleTabChange('completed')}
                activeOpacity={0.7}
              >
                <Text
                  style={styles.metricLabel}
                  maxFontSizeMultiplier={1.06}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  已辦妥 ✓
                </Text>
                <Text
                  style={[styles.metricValue, { color: colors.status.income }]}
                  maxFontSizeMultiplier={1.12}
                >
                  {completedMemos.length}
                </Text>
              </TouchableOpacity>
            </View>

            {displayList.length === 0 ? (
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyIcon}>
                  {activeTab === 'completed' ? '📝' : activeTab === 'upcoming' ? '🗓️' : '🎉'}
                </Text>
                <Text style={styles.emptyTitle} maxFontSizeMultiplier={1.12}>
                  {activeTab === 'completed'
                    ? '尚無已完成的記事'
                    : activeTab === 'upcoming'
                    ? '目前沒有未到期的排程提醒'
                    : activeTab === 'today'
                    ? '今天沒有待辦事項，輕鬆一下！'
                    : '目前沒有待辦事項'}
                </Text>
                <Text style={styles.emptyDesc} maxFontSizeMultiplier={1.08}>
                  {activeTab === 'completed'
                    ? '待辦完成後點擊打勾，即會自動歸檔於此處'
                    : embedded
                    ? '可前往「明細」頁點擊右下角 ＋ 新增生活記事與待辦'
                    : '隨時點選下方「新增生活記事」記錄家庭大小事'}
                </Text>
              </View>
            ) : (
              <>
                {renderedList.map((item) => {
                  const isCompleted = !!item.is_settled;
                  const isLastViewed = item.id === lastViewedMemoId;
                  const memoData = parseMemoNote(item.note);
                  const checklistData = parseMemoChecklist(memoData.cleanContent);
                  const effectiveReminderDate = getEffectiveMemoReminderDate(item);
                  const groupOrderSummary = computeGroupOrderSummary(
                    item.note || '',
                    memoData.title,
                    effectiveReminderDate || item.transacted_at || item.created_at,
                    knownMemberNames
                  );
                  const isScholarshipBounty = groupOrderSummary.mode === 'chore' && isScholarshipBountyMemo(memoData.title, item.note || '');
                  const boardUi = getCollaborativeBoardUiMeta(groupOrderSummary, { isScholarship: isScholarshipBounty });
                  const isVoteMode = Boolean(
                    groupOrderSummary.isGroupOrder &&
                    groupOrderSummary.mode === 'vote' &&
                    !isCompleted &&
                    groupOrderSummary.voteOptions &&
                    groupOrderSummary.voteOptions.length > 0
                  );
                  const isNoticeMode = Boolean(
                    groupOrderSummary.isGroupOrder &&
                    groupOrderSummary.mode === 'notice' &&
                    !isCompleted &&
                    groupOrderSummary.noticeInfo
                  );
                  const noticeAckStatus = isNoticeMode && groupOrderSummary.noticeInfo
                    ? resolveNoticeAckStatus({
                        tx: item,
                        notice: groupOrderSummary.noticeInfo,
                        members,
                        currentUser,
                      })
                    : null;
                  const activeVoterName = currentUser?.display_name || members[0]?.display_name || '家人';
                  const checklistProgressPercent = checklistData.totalCount > 0
                    ? (checklistData.completedCount / checklistData.totalCount) * 100
                    : 0;
                  const dueStatus = getDueStatus(item);
                  const payer = getMemberById(item.paid_by) || item.payer_profile;
                  const completer = item.completed_by ? getMemberById(item.completed_by) : undefined;
                  const date = new Date(item.transacted_at);
                  const dateFormatted = `${date.getMonth() + 1}/${date.getDate()}`;

                  const linkedTxs = linkedTxsByMemoId.get(item.id) || [];
                  const isPinned = isMemoPinned(item);
                const isVisitorGuestbook = Boolean(
                  item.note?.includes('#訪客留言') || (item.merchant && item.merchant.startsWith('💌'))
                );
                const hasSubBadges = (isPinned && !isCompleted) || isVisitorGuestbook;
                const isRelay = isMemoRelayEnabled(item);
                const canEditThisMemo = Boolean(
                  !isReadOnly &&
                  !currentLedger?.is_read_only &&
                  currentUser?.id &&
                  (isOwner ||
                    item.creator_id === currentUser.id ||
                    item.paid_by === currentUser.id ||
                    (!!payer?.display_name && !!currentUser.display_name && payer.display_name === currentUser.display_name))
                );
                const cardRelaySuggestion =
                  canEditThisMemo &&
                  !isCompleted &&
                  !isRelay &&
                  !groupOrderSummary.isGroupOrder &&
                  !dismissedRelayPromptIds.includes(item.id)
                    ? getSmartMemoRelaySuggestion({
                        note: item.note,
                        reminderDate: effectiveReminderDate,
                        isRelayEnabled: isRelay,
                        isCompleted,
                        isGroupOrder: groupOrderSummary.isGroupOrder,
                        anchorDate: item.transacted_at || item.created_at,
                        context: 'card',
                      })
                    : null;

                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[
                      styles.itemCard,
                      isCompleted && styles.itemCardCompleted,
                      isPinned && !isCompleted && styles.itemCardPinned,
                      isDark && isPinned && !isCompleted && {
                        backgroundColor: 'rgba(245, 158, 11, 0.08)',
                        borderColor: 'rgba(245, 158, 11, 0.45)',
                        borderLeftColor: '#F59E0B',
                      },
                      isLastViewed && styles.itemCardLastViewed,
                    ]}
                    activeOpacity={0.7}
                    onPress={() => {
                      setLastViewedMemoId(item.id);
                      onEditMemo(item);
                    }}
                    onLongPress={async () => {
                      if (!isCompleted) {
                        if (isGroupOrderMemo(item.category?.name, item.note)) {
                          showAlert(
                            '協作活動進行中',
                            '此為進行中之家庭協作活動看板，系統已自動常駐於首頁最上方，拍板結案後將自動歸檔，不需也不佔用置頂名額。'
                          );
                          return;
                        }
                        const newPinned = !isPinned;
                        if (newPinned) {
                          const targetScope = item.reminder_target === 'personal' ? 'personal' : 'family';
                          const quota = checkMemoPinQuota(transactions, {
                            targetScope,
                            memberId: item.paid_by || currentUser?.id,
                            excludeTxId: item.id,
                          });
                          if (!quota.canPin) {
                            showAlert(
                              targetScope === 'personal' ? '個人置頂已達上限' : '全家置頂已達上限',
                              quota.errorMessage || '置頂已達 5 筆上限，請先辦妥或取消現有置頂事項。'
                            );
                            return;
                          }
                        }
                        await updateTransaction(item.id, { is_pinned: newPinned });
                      }
                    }}
                  >
                    <View style={styles.itemHeaderRow}>
                      <View style={styles.itemHeaderLeft}>
                        {/* 一鍵打勾完成按鈕 */}
                        <TouchableOpacity
                          style={[styles.checkbox, isCompleted && styles.checkboxChecked]}
                          onPress={(e) => {
                            e.stopPropagation?.();
                            if (isCompleted) {
                              const hasLinkedFinancialTx = linkedTxs.some(t => t.type !== 'memo');
                              const prompt = buildReopenMemoConfirmPrompt(hasLinkedFinancialTx);
                              showConfirm(
                                prompt.title,
                                prompt.message,
                                () => {
                                  toggleMemoSettled?.(item.id);
                                },
                                undefined,
                                {
                                  confirmText: prompt.confirmText,
                                  cancelText: prompt.cancelText,
                                }
                              );
                            } else if (onCompleteMemo) {
                              onCompleteMemo(item);
                            } else {
                              toggleMemoSettled?.(item.id);
                            }
                          }}
                          activeOpacity={0.6}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Text style={[styles.checkboxIcon, isCompleted && styles.checkboxIconChecked]}>
                            {isCompleted ? '✓' : ''}
                          </Text>
                        </TouchableOpacity>

                        <View style={[styles.itemIconBadge, isCompleted && styles.itemIconBadgeCompleted]}>
                          <Text style={styles.itemIconText}>{memoData.icon}</Text>
                        </View>
                        <Text
                          style={[styles.itemTitle, isCompleted && styles.itemTitleCompleted]}
                          numberOfLines={2}
                          ellipsizeMode="tail"
                          maxFontSizeMultiplier={1.08}
                        >
                          {memoData.title}
                        </Text>
                      </View>

                      {/* 右側：已辦妥徽章 或 提醒對象膠囊 (全家 / 個人·某某) */}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {isCompleted ? (
                          <View style={styles.completedBadge}>
                            <Text style={styles.completedBadgeText} maxFontSizeMultiplier={1.08}>
                              ✓ {completer?.display_name ? `${completer.display_name} 辦妥` : '已辦妥'}
                            </Text>
                          </View>
                        ) : (
                          <View style={[styles.scopeBadge, item.reminder_target === 'personal' ? styles.scopeBadgePersonal : styles.scopeBadgeFamily]}>
                            <Text style={[styles.scopeBadgeText, item.reminder_target === 'personal' ? styles.scopeBadgeTextPersonal : styles.scopeBadgeTextFamily]} maxFontSizeMultiplier={1.08}>
                              {item.reminder_target === 'personal' ? `👤 個人${payer?.display_name ? `·${payer.display_name}` : ''}` : '🌐 全家'}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>

                    {hasSubBadges && (
                      <View style={styles.itemSubBadgesRow}>
                        {isPinned && !isCompleted && (
                          <View style={styles.pinnedBadge}>
                            <Text style={styles.pinnedBadgeText} maxFontSizeMultiplier={1.08}>
                              📌 置頂
                            </Text>
                          </View>
                        )}
                        {isVisitorGuestbook && (
                          <View style={[styles.pinnedBadge, { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.2)' : '#EFF6FF', borderColor: isDark ? 'rgba(59, 130, 246, 0.4)' : '#BFDBFE' }]}>
                            <Text style={[styles.pinnedBadgeText, { color: isDark ? '#93C5FD' : '#2563EB', fontWeight: '600' }]} maxFontSizeMultiplier={1.08}>
                              🌐 全台看板
                            </Text>
                          </View>
                        )}
                      </View>
                    )}

                    {groupOrderSummary.isGroupOrder && !isCompleted && (
                      <View style={[styles.groupOrderBar, isDark && { backgroundColor: 'rgba(245, 158, 11, 0.12)', borderColor: '#B45309' }]}>
                        <View style={styles.groupOrderInfo}>
                          <Text style={styles.groupOrderIcon}>{boardUi.icon}</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.groupOrderText, isDark && { color: '#FCD34D' }]} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                              {boardUi.summaryText}
                            </Text>
                            {groupOrderSummary.deadlineInfo?.hasDeadline && (
                              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
                                <View
                                  style={[
                                    styles.groupOrderDeadlineBadge,
                                    groupOrderSummary.deadlineInfo.badgeColorType === 'expired'
                                      ? {
                                          backgroundColor: colors.background.cardSubtle,
                                          borderColor: colors.border.default,
                                        }
                                      : groupOrderSummary.deadlineInfo.badgeColorType === 'urgent'
                                      ? [
                                          styles.groupOrderDeadlineBadgeUrgent,
                                          isDark && { backgroundColor: 'rgba(239, 68, 68, 0.2)' },
                                        ]
                                      : {
                                          backgroundColor: colors.brand.primarySubtle,
                                          borderColor: colors.brand.primaryBorder,
                                        },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.groupOrderDeadlineText,
                                      groupOrderSummary.deadlineInfo.badgeColorType === 'expired'
                                        ? { color: colors.text.muted, fontWeight: '700' }
                                        : groupOrderSummary.deadlineInfo.badgeColorType === 'urgent'
                                        ? [styles.groupOrderDeadlineTextUrgent, isDark && { color: '#F87171' }]
                                        : { color: colors.brand.primaryText },
                                    ]}
                                    allowFontScaling={false}
                                    maxFontSizeMultiplier={1.08}
                                  >
                                    {groupOrderSummary.deadlineInfo.badgeText}
                                  </Text>
                                </View>
                              </View>
                            )}
                          </View>
                        </View>
                        <View style={styles.groupOrderActions}>
                          {isNoticeMode ? (
                            <>
                              <TouchableOpacity
                                activeOpacity={0.75}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  if (noticeAckStatus?.needsCurrentUserAck) {
                                    const updatedNote = toggleNoticeAck(item.note || '', activeVoterName, knownMemberNames);
                                    updateTransaction(item.id, {
                                      note: updatedNote,
                                      orderAppendInfo: {
                                        memberName: activeVoterName,
                                        itemName: '確認已收到',
                                        specs: '',
                                      },
                                    });
                                  } else {
                                    setActiveGroupOrderTx(item);
                                    setIsGroupOrderCounterOpen(true);
                                  }
                                }}
                                style={[
                                  styles.groupOrderAppendBtn,
                                  noticeAckStatus?.needsCurrentUserAck
                                    ? { backgroundColor: groupOrderSummary.noticeInfo?.isImportant ? '#DC2626' : colors.brand.primary }
                                    : {
                                        backgroundColor: colors.background.cardSubtle,
                                        borderWidth: 1,
                                        borderColor: colors.border.default,
                                      },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.groupOrderAppendBtnText,
                                    {
                                      color: noticeAckStatus?.needsCurrentUserAck
                                        ? '#FFFFFF'
                                        : colors.text.primary,
                                    },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {noticeAckStatus?.needsCurrentUserAck ? '👌 收到' : '📢 詳情'}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                activeOpacity={0.75}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  setActiveGroupOrderTx(item);
                                  setIsGroupOrderCounterOpen(true);
                                }}
                                style={[
                                  styles.groupOrderCounterBtn,
                                  {
                                    backgroundColor: colors.background.cardSubtle,
                                    borderWidth: 1,
                                    borderColor: colors.border.default,
                                  },
                                ]}
                              >
                                <Text style={[styles.groupOrderCounterBtnText, { color: colors.text.primary }]} numberOfLines={1}>
                                  💬 回覆
                                </Text>
                              </TouchableOpacity>
                            </>
                          ) : (
                            <>
                              <TouchableOpacity
                                activeOpacity={0.7}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  setActiveGroupOrderTx(item);
                                  setIsGroupOrderCounterOpen(true);
                                }}
                                style={[
                                  styles.groupOrderCounterBtn,
                                  {
                                    backgroundColor: colors.background.cardSubtle,
                                    borderWidth: 1,
                                    borderColor: colors.border.default,
                                  },
                                ]}
                              >
                                <Text style={[styles.groupOrderCounterBtnText, { color: colors.text.primary }]} numberOfLines={1}>
                                  {boardUi.counterBtnText}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                activeOpacity={0.7}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  const isCreator = item.creator_id === currentUser?.id || item.paid_by === currentUser?.id;
                                  if (groupOrderSummary.deadlineInfo?.isExpired && !isCreator) {
                                    const msg = `開團時間已過截止時限 (${groupOrderSummary.deadlineInfo.rawText} 截止) 囉！\n若仍有加點需求，請直接跟發起人確認。`;
                                    showAlert('開團已截止收單', msg);
                                    return;
                                  }
                                  setActiveGroupOrderTx(item);
                                  setIsGroupOrderAppendOpen(true);
                                }}
                                style={[
                                  styles.groupOrderAppendBtn,
                                  groupOrderSummary.deadlineInfo?.isExpired && (item.creator_id !== currentUser?.id && item.paid_by !== currentUser?.id)
                                    ? {
                                        backgroundColor: colors.background.cardSubtle,
                                        borderWidth: 1,
                                        borderColor: colors.border.default,
                                      }
                                    : { backgroundColor: colors.brand.primary },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.groupOrderAppendBtnText,
                                    {
                                      color:
                                        groupOrderSummary.deadlineInfo?.isExpired && (item.creator_id !== currentUser?.id && item.paid_by !== currentUser?.id)
                                          ? colors.text.muted
                                          : colors.brand.onPrimary,
                                    },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {groupOrderSummary.deadlineInfo?.isExpired && (item.creator_id !== currentUser?.id && item.paid_by !== currentUser?.id)
                                    ? '🔒 已截止'
                                    : boardUi.appendBtnText}
                                </Text>
                              </TouchableOpacity>
                            </>
                          )}
                        </View>
                      </View>
                    )}

                    {isNoticeMode && groupOrderSummary.noticeInfo ? (
                      <View style={{ marginBottom: 8, gap: 6 }}>
                        <Text
                          style={[
                            styles.itemContent,
                            { fontSize: 15, lineHeight: 22, fontWeight: '600', color: colors.text.primary },
                          ]}
                          maxFontSizeMultiplier={1.15}
                        >
                          {renderContentWithLinks(groupOrderSummary.noticeInfo.bodyText || '（無內容）', isCompleted)}
                        </Text>
                        {groupOrderSummary.noticeInfo.replies.length > 0 && (
                          <View style={styles.itemRepliesRow}>
                            {groupOrderSummary.noticeInfo.replies.map((r, rIdx) => (
                              <View
                                key={`notice-rep-${rIdx}`}
                                style={[
                                  styles.itemReplyPill,
                                  {
                                    backgroundColor: colors.brand.primarySubtle,
                                    borderColor: colors.brand.primaryBorder,
                                  },
                                ]}
                              >
                                <Text
                                  style={[styles.itemReplyPillText, { color: colors.brand.primaryText }]}
                                  numberOfLines={2}
                                >
                                  💬 {r.memberName}：{r.text}
                                </Text>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>
                    ) : checklistData.isChecklist ? (
                      <View style={{ marginBottom: 8 }}>
                        {/* 檢核進度條（家庭投票模式以票數統計為主，隱藏待辦完成度進度條） */}
                        {!isVoteMode && (
                          <View style={styles.checklistProgressRow}>
                            <View style={styles.checklistProgressBarBg}>
                              <View
                                style={[
                                  styles.checklistProgressBarFill,
                                  {
                                    width: `${checklistProgressPercent}%`,
                                    backgroundColor: checklistProgressPercent === 100 ? '#10B981' : colors.brand.primary,
                                  },
                                ]}
                              />
                            </View>
                            <Text
                              style={[
                                styles.checklistProgressText,
                                { color: checklistProgressPercent === 100 ? '#059669' : colors.brand.primaryText },
                              ]}
                              allowFontScaling={false}
                              maxFontSizeMultiplier={1.08}
                            >
                              {checklistData.completedCount}/{checklistData.totalCount} ({Math.round(checklistProgressPercent)}%)
                            </Text>
                          </View>
                        )}

                        {/* 前綴說明文字 (若有) */}
                        {!!checklistData.prefixText && (
                          <Text
                            style={[styles.itemContent, isCompleted && styles.itemContentCompleted, { marginBottom: 6 }]}
                            maxFontSizeMultiplier={1.1}
                          >
                            {renderContentWithLinks(checklistData.prefixText, isCompleted)}
                          </Text>
                        )}

                        {/* 互動式清單項目列表（投票模式與投票看板共用計票引擎，100% 雙向同步） */}
                        <View style={styles.checklistContainer}>
                          {isVoteMode ? (
                            groupOrderSummary.voteOptions!.map((voteOpt) => {
                              const hasVoted = hasMemberVotedOption(voteOpt.voters, activeVoterName);
                              const matchingChecklistItem = checklistData.items.find(it => it.index === voteOpt.lineIndex);
                              return (
                                <TouchableOpacity
                                  key={voteOpt.lineIndex}
                                  style={[
                                    styles.checklistItemRow,
                                    hasVoted && {
                                      backgroundColor: colors.brand.primarySubtle,
                                      borderColor: colors.brand.primaryBorder,
                                    },
                                  ]}
                                  activeOpacity={0.7}
                                  onPress={(e) => {
                                    e.stopPropagation?.();
                                    const isCreator = item.creator_id === currentUser?.id || item.paid_by === currentUser?.id;
                                    if (groupOrderSummary.deadlineInfo?.isExpired && !isCreator) {
                                      showAlert('投票已截止', `投票時間已過截止時限 (${groupOrderSummary.deadlineInfo.rawText} 截止) 囉！`);
                                      return;
                                    }
                                    const updatedNote = toggleGroupOrderVote(item.note || '', voteOpt.lineIndex, activeVoterName, knownMemberNames);
                                    updateTransaction(item.id, { note: updatedNote });
                                  }}
                                >
                                  <View
                                    style={[
                                      styles.votePill,
                                      voteOpt.isDecided
                                        ? {
                                            backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
                                            borderColor: '#F59E0B',
                                          }
                                        : hasVoted
                                        ? {
                                            backgroundColor: colors.brand.primary,
                                            borderColor: colors.brand.primary,
                                          }
                                        : {
                                            backgroundColor: colors.background.card,
                                            borderColor: colors.border.default,
                                          },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.votePillText,
                                        voteOpt.isDecided
                                          ? { color: isDark ? '#FCD34D' : '#B45309' }
                                          : hasVoted
                                          ? { color: colors.brand.onPrimary }
                                          : { color: colors.text.secondary },
                                      ]}
                                      maxFontSizeMultiplier={1.08}
                                    >
                                      {voteOpt.isDecided ? '🏆 定案' : hasVoted ? '👍 已投' : '👍 +1'}
                                    </Text>
                                  </View>

                                  <View style={styles.checklistItemBody}>
                                    <Text style={styles.checklistItemText} maxFontSizeMultiplier={1.1}>
                                      {formatCollaborativeItemDisplayText({
                                        title: voteOpt.title,
                                        specs: voteOpt.specs,
                                        price: voteOpt.price,
                                      })}
                                    </Text>
                                    <Text
                                      style={[
                                        styles.voteSubText,
                                        { color: hasVoted ? colors.brand.primaryText : colors.text.muted },
                                      ]}
                                      maxFontSizeMultiplier={1.08}
                                    >
                                      {voteOpt.voteCount > 0 ? `${voteOpt.voteCount} 票 · ${voteOpt.voters.join('、')}` : '尚無人投票'}
                                    </Text>
                                    {voteOpt.replies && voteOpt.replies.length > 0 && (
                                      <View style={styles.itemRepliesRow}>
                                        {voteOpt.replies.map((r, rIdx) => (
                                          <View key={rIdx} style={styles.itemReplyPill}>
                                            <Text style={styles.itemReplyPillText} numberOfLines={1}>
                                              💬 {r.memberName}：{r.text}
                                            </Text>
                                          </View>
                                        ))}
                                      </View>
                                    )}
                                  </View>

                                  {matchingChecklistItem && (
                                    <TouchableOpacity
                                      activeOpacity={0.7}
                                      onPress={(e) => {
                                        e.stopPropagation?.();
                                        setReplyingTarget({ tx: item, item: matchingChecklistItem });
                                      }}
                                      style={[
                                        styles.itemReplyBtn,
                                        (voteOpt.replies?.length || 0) > 0 && styles.itemReplyBtnActive,
                                      ]}
                                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    >
                                      <Text
                                        style={[
                                          styles.itemReplyBtnText,
                                          (voteOpt.replies?.length || 0) > 0 && styles.itemReplyBtnTextActive,
                                        ]}
                                      >
                                        💬{(voteOpt.replies?.length || 0) > 0 ? ` ${voteOpt.replies!.length}` : ''}
                                      </Text>
                                    </TouchableOpacity>
                                  )}
                                </TouchableOpacity>
                              );
                            })
                          ) : (
                            checklistData.items.map((checkItem) => {
                            const itemDone = checkItem.completed;
                            const dateBadge = getItemDueDateBadge(checkItem.text, itemDone, new Date(), isDark, item.transacted_at || item.created_at);
                            return (
                              <TouchableOpacity
                                key={checkItem.index}
                                style={[styles.checklistItemRow, styles.checklistItemRowTodo, itemDone && styles.checklistItemRowCompleted]}
                                activeOpacity={isCompleted ? 1 : 0.7}
                                disabled={isCompleted}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  if (isCompleted) return;
                                  toggleMemoChecklistItem(item.id, checkItem.index);
                                }}
                              >
                                <View
                                  style={[
                                    styles.checklistItemBox,
                                    itemDone && styles.checklistItemBoxChecked,
                                    isCompleted && (itemDone ? styles.checklistItemBoxLockedChecked : styles.checklistItemBoxLocked),
                                  ]}
                                >
                                  {itemDone && <Text style={styles.checklistItemCheckIcon}>✓</Text>}
                                </View>
                                <View style={styles.checklistItemBody}>
                                  <Text
                                    style={[styles.checklistItemText, itemDone && styles.checklistItemTextCompleted]}
                                    maxFontSizeMultiplier={1.1}
                                  >
                                    {checkItem.text}
                                  </Text>
                                  {(dateBadge || (checkItem.replies && checkItem.replies.length > 0)) && (
                                    <View style={styles.checklistItemMetaRow}>
                                      {dateBadge && (
                                        <View
                                          style={[
                                            styles.checklistItemDateBadge,
                                            {
                                              backgroundColor: dateBadge.bgColor,
                                              borderColor: dateBadge.borderColor,
                                            },
                                          ]}
                                        >
                                          <Text
                                            style={[styles.checklistItemDateBadgeText, { color: dateBadge.color }]}
                                            numberOfLines={1}
                                            maxFontSizeMultiplier={1.08}
                                          >
                                            {dateBadge.text}
                                          </Text>
                                        </View>
                                      )}
                                      {checkItem.replies && checkItem.replies.map((r, rIdx) => (
                                        <View
                                          key={rIdx}
                                          style={[
                                            styles.itemReplyPill,
                                          ]}
                                        >
                                          <Text
                                            style={[
                                              styles.itemReplyPillText,
                                            ]}
                                            numberOfLines={1}
                                          >
                                            💬 {r.memberName}：{r.text}
                                          </Text>
                                        </View>
                                      ))}
                                    </View>
                                  )}
                                </View>

                                {/* 右側 💬 回覆按鈕 */}
                                <TouchableOpacity
                                  activeOpacity={0.7}
                                  onPress={(e) => {
                                    e.stopPropagation?.();
                                    setReplyingTarget({ tx: item, item: checkItem });
                                  }}
                                  style={[
                                    styles.itemReplyBtn,
                                    checkItem.replies?.length > 0 && styles.itemReplyBtnActive,
                                  ]}
                                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                >
                                  <Text
                                    style={[
                                      styles.itemReplyBtnText,
                                      checkItem.replies?.length > 0 && styles.itemReplyBtnTextActive,
                                    ]}
                                  >
                                    💬{checkItem.replies?.length > 0 ? ` ${checkItem.replies.length}` : ''}
                                  </Text>
                                </TouchableOpacity>
                              </TouchableOpacity>
                            );
                          })
                          )}
                        </View>

                        {/* 後綴備註文字 (若有) */}
                        {!!checklistData.suffixText && (
                          <Text
                            style={[styles.itemContent, isCompleted && styles.itemContentCompleted, { marginTop: 6 }]}
                            maxFontSizeMultiplier={1.1}
                          >
                            {renderContentWithLinks(checklistData.suffixText, isCompleted)}
                          </Text>
                        )}

                        {/* 全部打勾完成時的引導提示 */}
                        {!isVoteMode && checklistProgressPercent === 100 && !isCompleted && (
                          <View style={styles.checklistAllDoneHint}>
                            <Text style={styles.checklistAllDoneHintText} maxFontSizeMultiplier={1.08}>
                              🎉 項目已全數核對！點擊左側「✓」即可將整單歸檔為已辦妥
                            </Text>
                          </View>
                        )}

                        {/* 💡 智慧補開接力提示條（僅高風險漏看：子項目比主提醒更早到期時出現） */}
                        {cardRelaySuggestion && (
                          <View style={styles.cardRelayHintRow}>
                            <Text style={styles.cardRelayHintText} maxFontSizeMultiplier={1.08}>
                              💡 {cardRelaySuggestion.earliestPendingShortDate} 子項目更早到期，要改自動接力嗎？
                            </Text>
                            <View style={styles.cardRelayHintActions}>
                              <TouchableOpacity
                                style={styles.cardRelayHintEnableBtn}
                                activeOpacity={0.75}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  updateTransaction(item.id, {
                                    reminder_relay: true,
                                    reminder_date: cardRelaySuggestion.earliestPendingYmd,
                                    reminder_calendar: 'solar',
                                    reminder_repeat: 'once',
                                  });
                                }}
                              >
                                <Text style={styles.cardRelayHintEnableBtnText} maxFontSizeMultiplier={1.08}>
                                  🔁 開啟
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.cardRelayHintDismissBtn}
                                activeOpacity={0.7}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  dismissRelayPrompt(item.id);
                                }}
                              >
                                <Text style={styles.cardRelayHintDismissBtnText}>✕</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        )}
                      </View>
                    ) : (
                      <Text
                        style={[styles.itemContent, isCompleted && styles.itemContentCompleted]}
                        maxFontSizeMultiplier={1.1}
                      >
                        {renderContentWithLinks(memoData.cleanContent, isCompleted)}
                      </Text>
                    )}

                    {/* 提醒時程獨立展示列 (未完成時享有整行寬度，告別擠壓遮蓋) */}
                    {!isCompleted && dueStatus && (
                      <View style={styles.dueRowContainer}>
                        <View style={[styles.dueBadgeStandalone, { backgroundColor: dueStatus.bg, borderColor: dueStatus.border }]}>
                          <Text style={[styles.dueBadgeTextStandalone, { color: dueStatus.color }]} maxFontSizeMultiplier={1.08}>
                            {dueStatus.label}
                          </Text>
                        </View>
                      </View>
                    )}

                    {/* 辦妥回報說明 */}
                    {isCompleted && !!item.completion_note && (
                      <View style={styles.itemReportBubble}>
                        <Text style={styles.itemReportText} maxFontSizeMultiplier={1.08}>
                          💬 {completer?.display_name ? `${completer.display_name} 回報` : '辦妥回報'}{formatMemoCompletedTime(item.completed_at, item.updated_at) ? ` (${formatMemoCompletedTime(item.completed_at, item.updated_at)})` : ''}：{item.completion_note}
                        </Text>
                      </View>
                    )}

                    {/* 連動明細卡片 (支援支出、收入、轉帳與接力待辦；進行中週期記事顯示防爆版單條彙總) */}
                    {(() => {
                      if (linkedTxs.length === 0) return null;
                      const isRec = !isCompleted && isRecurringMemo(item);
                      const memoLinked = linkedTxs.filter(lt => lt.type === 'memo');
                      const finLinked = linkedTxs.filter(lt => lt.type !== 'memo');
                      const nodes: React.ReactNode[] = [];

                      if (isRec && finLinked.length > 0) {
                        if (finLinked.length === 1) {
                          const single = finLinked[0];
                          nodes.push(
                            <TouchableOpacity
                              key={`todo-rec-fin-${single.id}`}
                              style={[
                                styles.itemLinkedExpenseBadge,
                                single.type === 'income' && { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5', borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0' },
                                single.type === 'transfer' && { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder },
                              ]}
                              activeOpacity={0.7}
                              onPress={(e) => {
                                e.stopPropagation?.();
                                setLastViewedMemoId(single.id);
                                onEditMemo(single);
                              }}
                            >
                              <Text
                                style={[
                                  styles.itemLinkedExpenseBadgeText,
                                  single.type === 'income' && { color: isDark ? '#6EE7B7' : '#059669' },
                                  single.type === 'transfer' && { color: colors.brand.primaryText },
                                ]}
                                maxFontSizeMultiplier={1.08}
                              >
                                {formatLinkedTransactionSummary(single)}
                              </Text>
                            </TouchableOpacity>
                          );
                        } else {
                          const sortedFin = [...finLinked].sort(
                            (a, b) => new Date(b.transacted_at || 0).getTime() - new Date(a.transacted_at || 0).getTime()
                          );
                          const totalAmt = sortedFin.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
                          const latestDt = new Date(sortedFin[0].transacted_at || 0);
                          const latestStr = !isNaN(latestDt.getTime()) ? `${latestDt.getMonth() + 1}/${latestDt.getDate()}` : '';
                          nodes.push(
                            <TouchableOpacity
                              key="todo-rec-fin-summary"
                              style={styles.itemLinkedExpenseBadge}
                              activeOpacity={0.7}
                              onPress={(e) => {
                                e.stopPropagation?.();
                                setLastViewedMemoId(item.id);
                                onEditMemo(item);
                              }}
                            >
                              <Text style={styles.itemLinkedExpenseBadgeText} maxFontSizeMultiplier={1.08}>
                                {`🔗 已連動 ${finLinked.length} 筆收支 · 共 NT$ ${totalAmt.toLocaleString('zh-TW')}${latestStr ? `（最新 ${latestStr}）` : ''} ›`}
                              </Text>
                            </TouchableOpacity>
                          );
                        }
                      }

                      const targets = isCompleted ? linkedTxs : memoLinked;
                      targets.forEach((linkedTx) => {
                        nodes.push(
                          <TouchableOpacity
                            key={linkedTx.id}
                            style={[
                              styles.itemLinkedExpenseBadge,
                              linkedTx.type === 'income' && { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5', borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0' },
                              linkedTx.type === 'transfer' && { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder },
                              linkedTx.type === 'memo' && { backgroundColor: isDark ? 'rgba(168, 85, 247, 0.15)' : '#F5F3FF', borderColor: isDark ? 'rgba(168, 85, 247, 0.35)' : '#DDD6FE' },
                            ]}
                            activeOpacity={0.7}
                            onPress={(e) => {
                              e.stopPropagation?.();
                              setLastViewedMemoId(linkedTx.id);
                              onEditMemo(linkedTx);
                            }}
                          >
                            <Text
                              style={[
                                styles.itemLinkedExpenseBadgeText,
                                linkedTx.type === 'income' && { color: isDark ? '#6EE7B7' : '#059669' },
                                linkedTx.type === 'transfer' && { color: colors.brand.primaryText },
                                linkedTx.type === 'memo' && { color: isDark ? '#C4B5FD' : '#7C3AED' },
                              ]}
                              maxFontSizeMultiplier={1.08}
                            >
                              {formatLinkedTransactionSummary(linkedTx)}
                            </Text>
                          </TouchableOpacity>
                        );
                      });
                      return nodes;
                    })()}

                    {/* 底部資訊 */}
                    <View style={styles.itemFooterRow}>
                      <Text style={[styles.itemAuthor, isCompleted && styles.itemAuthorCompleted]} maxFontSizeMultiplier={1.08}>
                        {formatMemoFooterAuthorText({
                          payerAvatar: payer?.avatar_url,
                          payerName: payer?.display_name,
                          payerId: item.paid_by || payer?.id,
                          recordDate: dateFormatted,
                          isCompleted,
                          completerAvatar: completer?.avatar_url,
                          completerName: completer?.display_name,
                          completerId: item.completed_by || completer?.id,
                          completedDate: formatMemoCompletedDate(item.completed_at, item.updated_at),
                        })}
                        {!isCompleted && isRecurringMemo(item) ? (() => {
                          const lastTxt = formatRecurringLastCheckInSummary(item, completer, item.updated_at);
                          return lastTxt ? ` · ${lastTxt}` : '';
                        })() : ''}
                      </Text>
                      <Text style={[styles.itemHint, isCompleted && styles.itemHintCompleted]} maxFontSizeMultiplier={1.08}>
                        ›
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
                })}
                {hasMoreItems && (
                  <TouchableOpacity
                    style={styles.loadMoreBtn}
                    activeOpacity={0.7}
                    onPress={() =>
                      setVisibleCount((prev) =>
                        Math.min(displayList.length, Math.max(prev, effectiveVisibleCount) + MEMO_PAGE_SIZE)
                      )
                    }
                  >
                    <Text style={styles.loadMoreBtnText} maxFontSizeMultiplier={1.08}>
                      載入更多紀錄（尚有 {displayList.length - renderedList.length} 則）
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </ScrollView>

          {/* 浮動捲動進度小藥丸 (滾動時浮現、停留 1.2 秒自動平滑淡出) */}
          {!!scrollPillText && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.scrollProgressPill,
                embedded && styles.scrollProgressPillEmbedded,
                { opacity: scrollPillOpacity },
              ]}
            >
              <Text style={styles.scrollProgressPillText} maxFontSizeMultiplier={1.08}>
                📍 {scrollPillText}
              </Text>
            </Animated.View>
          )}

          {/* 底部按鈕區（內嵌於「生活」主頁時隱藏，統一由「明細」頁 ＋ 新增輸入） */}
          {!embedded && (
            <View style={styles.footerRow}>
              <TouchableOpacity
                style={styles.addMemoBtn}
                onPress={() => {
                  onAddMemo();
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.addMemoBtnText} maxFontSizeMultiplier={1.12}>
                  ✏️ 新增生活記事 / 待辦
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.closeFooterBtn}
                onPress={handleExplicitClose}
                activeOpacity={0.8}
              >
                <Text style={styles.closeFooterBtnText} maxFontSizeMultiplier={1.12}>
                  關閉
                </Text>
              </TouchableOpacity>
            </View>
          )}
    </>
  );

  const subModals = (
    <>

      {liveActiveGroupOrderTx && (
        <>
          <GroupOrderCounterModal
            visible={isGroupOrderCounterOpen}
            summary={computeGroupOrderSummary(
              liveActiveGroupOrderTx.note || '',
              parseMemoNote(liveActiveGroupOrderTx.note).title,
              getEffectiveMemoReminderDate(liveActiveGroupOrderTx) || liveActiveGroupOrderTx.transacted_at || liveActiveGroupOrderTx.created_at,
              knownMemberNames
            )}
            rawTitle={parseMemoNote(liveActiveGroupOrderTx.note).title}
            noticeTxMeta={{
              paid_by: liveActiveGroupOrderTx.paid_by,
              creator_id: liveActiveGroupOrderTx.creator_id,
              transacted_at: liveActiveGroupOrderTx.transacted_at,
              is_settled: liveActiveGroupOrderTx.is_settled,
            }}
            rawNote={liveActiveGroupOrderTx.note || ''}
            isOrganizer={Boolean(currentUser?.id && (liveActiveGroupOrderTx.creator_id === currentUser.id || liveActiveGroupOrderTx.paid_by === currentUser.id))}
            onClose={() => {
              setIsGroupOrderCounterOpen(false);
              if (!isGroupOrderAppendOpen) {
                setActiveGroupOrderTx(null);
              }
            }}
            onToggleItem={(lineIndex) => {
              if (liveActiveGroupOrderTx) {
                toggleMemoChecklistItem(liveActiveGroupOrderTx.id, lineIndex);
              }
            }}
            onUpdateItemMember={(lineIndex, newMemberName) => {
              if (liveActiveGroupOrderTx) {
                const updatedNote = updateGroupOrderItemMember(liveActiveGroupOrderTx.note || '', lineIndex, newMemberName);
                updateTransaction(liveActiveGroupOrderTx.id, { note: updatedNote });
              }
            }}
            onUpdateItem={(lineIndex, updatedItem) => {
              if (liveActiveGroupOrderTx) {
                const updatedNote = updateGroupOrderItem(liveActiveGroupOrderTx.note || '', lineIndex, updatedItem);
                updateTransaction(liveActiveGroupOrderTx.id, {
                  note: updatedNote,
                  orderMutationInfo: {
                    action: 'update',
                    memberName: updatedItem.memberName,
                    itemName: updatedItem.itemName,
                    specs: updatedItem.specs,
                    price: updatedItem.price,
                  },
                });
              }
            }}
            onDeleteItem={(lineIndex) => {
              if (liveActiveGroupOrderTx) {
                const summary = computeGroupOrderSummary(liveActiveGroupOrderTx.note || '', parseMemoNote(liveActiveGroupOrderTx.note).title);
                const targetItem = summary.items.find((i) => i.lineIndex === lineIndex);
                const updatedNote = deleteGroupOrderItem(liveActiveGroupOrderTx.note || '', lineIndex);
                updateTransaction(liveActiveGroupOrderTx.id, {
                  note: updatedNote,
                  orderMutationInfo: {
                    action: 'delete',
                    memberName: targetItem?.memberName || currentUser?.display_name || '家人',
                    itemName: targetItem?.itemName || '餐點',
                    specs: targetItem?.specs,
                    price: targetItem?.price,
                  },
                });
              }
            }}
            onAddQuickItem={() => {
              setIsGroupOrderAppendOpen(true);
            }}
            onAppendItem={async (appendItem) => {
              if (!liveActiveGroupOrderTx) return;
              const liveParsed = parseMemoNote(liveActiveGroupOrderTx.note);
              const liveSummary = computeGroupOrderSummary(
                liveActiveGroupOrderTx.note || '',
                liveParsed.title,
                getEffectiveMemoReminderDate(liveActiveGroupOrderTx) || liveActiveGroupOrderTx.transacted_at || liveActiveGroupOrderTx.created_at,
                knownMemberNames
              );
              if (liveSummary.mode === 'notice') {
                const actorName = appendItem.memberName || currentUser?.display_name || '家人';
                const newNote = appendItem.itemName === '確認已收到'
                  ? toggleNoticeAck(liveActiveGroupOrderTx.note || '', actorName, knownMemberNames)
                  : setNoticeReply(liveActiveGroupOrderTx.note || '', actorName, appendItem.itemName, knownMemberNames);
                await updateTransaction(liveActiveGroupOrderTx.id, {
                  note: newNote,
                  orderAppendInfo: { ...appendItem, memberName: actorName },
                });
                return;
              }
              const newNote = appendGroupOrderItem(liveActiveGroupOrderTx.note || '', appendItem);
              await updateTransaction(liveActiveGroupOrderTx.id, {
                note: newNote,
                orderAppendInfo: appendItem,
              });
            }}
            onToggleVote={(lineIndex, voterName) => {
              if (liveActiveGroupOrderTx) {
                const updatedNote = toggleGroupOrderVote(liveActiveGroupOrderTx.note || '', lineIndex, voterName, knownMemberNames);
                updateTransaction(liveActiveGroupOrderTx.id, { note: updatedNote });
              }
            }}
            onFinalizeVote={(winningLineIndex) => {
              if (liveActiveGroupOrderTx) {
                const updatedNote = finalizeGroupOrderVote(liveActiveGroupOrderTx.note || '', winningLineIndex);
                updateTransaction(liveActiveGroupOrderTx.id, {
                  note: updatedNote,
                  is_settled: true,
                  completed_by: currentUser?.id,
                  completion_note: '投票決策已敲定拍板',
                });
              }
            }}
            onConvertToFoodOrder={async (winningTitle) => {
              if (liveActiveGroupOrderTx) {
                const targetTx = liveActiveGroupOrderTx;
                const cleanStore = winningTitle.replace(/^(?:🍲|🍣|🥩|🍕|🍔|🍟|🍱|☕|🥤|🧋|🍜|\s)+/u, '').trim() || '聚餐店家';
                const newOrderNote = convertVoteToFoodOrder(cleanStore, targetTx.note || '');

                // 1. 若原投票記事尚未打勾勝出項目，順便將勝出項目標記為 [x] 打勾
                let finalizedNote = targetTx.note || '';
                const summary = computeGroupOrderSummary(finalizedNote, targetTx.merchant, undefined, knownMemberNames);
                if (summary.leadingOption) {
                  finalizedNote = finalizeGroupOrderVote(finalizedNote, summary.leadingOption.lineIndex);
                }

                // 2. 另開全新點餐開團記事，並反向關聯原投票記事 (保留完整投票歷程)
                const newOrderId = await addTransaction({
                  amount: 0,
                  type: 'memo',
                  merchant: `🧋 點餐開團 · ${cleanStore}`,
                  category_id: targetTx.category_id,
                  paid_by: currentUser?.id || targetTx.paid_by,
                  note: newOrderNote,
                  reminder_target: targetTx.reminder_target || 'family',
                  is_pinned: true,
                  transacted_at: new Date().toISOString(),
                  linked_transaction_id: targetTx.id,
                });

                // 3. 原投票記事確保拍板定案歸檔 (is_settled: true)，雙向關聯新開團，並解除置頂由新開團接棒
                await updateTransaction(targetTx.id, {
                  note: finalizedNote,
                  is_settled: true,
                  completed_by: currentUser?.id || targetTx.completed_by,
                  completion_note: targetTx.completion_note || `投票共識拍板：${cleanStore}，已轉為點餐開團`,
                  is_pinned: false,
                  linked_transaction_id: newOrderId || undefined,
                });
              }
            }}
            onUpdateVoteOption={(lineIndex, newTitle) => {
              if (liveActiveGroupOrderTx) {
                const updatedNote = updateGroupOrderVoteOption(liveActiveGroupOrderTx.note || '', lineIndex, newTitle);
                updateTransaction(liveActiveGroupOrderTx.id, { note: updatedNote });
              }
            }}
            onDeleteVoteOption={(lineIndex) => {
              if (liveActiveGroupOrderTx) {
                const updatedNote = deleteGroupOrderItem(liveActiveGroupOrderTx.note || '', lineIndex);
                updateTransaction(liveActiveGroupOrderTx.id, { note: updatedNote });
              }
            }}
            onExtendDeadline={(addMinutes) => {
              if (liveActiveGroupOrderTx) {
                const updatedNote = extendOrderDeadline(
                  liveActiveGroupOrderTx.note || '',
                  addMinutes,
                  getEffectiveMemoReminderDate(liveActiveGroupOrderTx) || liveActiveGroupOrderTx.transacted_at || liveActiveGroupOrderTx.created_at
                );
                updateTransaction(liveActiveGroupOrderTx.id, { note: updatedNote });
              }
            }}
            onSettleOrder={() => {
              if (liveActiveGroupOrderTx) {
                const target = liveActiveGroupOrderTx;
                setIsGroupOrderCounterOpen(false);
                setActiveGroupOrderTx(null);
                onCompleteMemo?.(target);
              }
            }}
            onSettleAllowance={async (earnings: MemberEarningSummary[]) => {
              if (!liveActiveGroupOrderTx) return;
              const targetTx = liveActiveGroupOrderTx;
              const basePayerId = currentUser?.id || targetTx.paid_by || targetTx.creator_id || members[0]?.id;
              const allowanceCat = categories.find((c: any) => c.type === 'expense' && (c.name.includes('零用') || c.name.includes('教育') || c.name.includes('其他'))) || categories[0];
              const targetSummary = computeGroupOrderSummary(targetTx.note || '', parseMemoNote(targetTx.note).title);
              const rewardPrefix =
                targetSummary.storeName &&
                targetSummary.storeName !== '家庭任務' &&
                targetSummary.storeName !== '家庭家事分工'
                  ? targetSummary.storeName
                  : '家事獎勵';
              let firstCreatedTxId: string | undefined;

              for (const earning of earnings) {
                if (earning.totalAmount > 0) {
                  const recipient = findMemberByCollaborativeName(members, earning.memberName);
                  if (recipient) {
                    const effectivePayerId = (recipient.id === basePayerId && members.length > 1)
                      ? (members.find(m => m.id !== recipient.id)?.id || basePayerId)
                      : basePayerId;
                    const itemDesc = earning.completedItems.join('、') || rewardPrefix;

                    if (effectivePayerId && effectivePayerId !== recipient.id) {
                      const res = await transferAllowance({
                        amount: earning.totalAmount,
                        fromMemberId: effectivePayerId,
                        toMemberId: recipient.id,
                        mode: 'transfer',
                        expenseCategoryId: allowanceCat?.id,
                        note: `${rewardPrefix}（${itemDesc}）`,
                        linked_transaction_id: targetTx.id,
                      });
                      const createdId = res.transferTxId || res.parentTxId;
                      if (createdId && !firstCreatedTxId) {
                        firstCreatedTxId = createdId;
                      }
                    } else {
                      const createdId = await addTransaction({
                        amount: earning.totalAmount,
                        type: 'transfer',
                        paid_by: effectivePayerId,
                        completed_by: recipient.id,
                        merchant: recipient.display_name,
                        note: `給${recipient.display_name}零用錢: ${rewardPrefix}（${itemDesc}）`,
                        category_id: allowanceCat?.id || categories[0]?.id,
                        linked_transaction_id: targetTx.id,
                        transacted_at: new Date().toISOString(),
                      });
                      if (createdId && !firstCreatedTxId) {
                        firstCreatedTxId = createdId;
                      }
                    }
                  }
                }
              }
              await updateTransaction(targetTx.id, {
                is_settled: true,
                completed_by: basePayerId,
                completed_at: new Date().toISOString(),
                linked_transaction_id: firstCreatedTxId,
                completion_note: `已核發${rewardPrefix}零用錢 (共 NT$ ${earnings.reduce((s, e) => s + e.totalAmount, 0)})`,
              });
            }}
          />

          <GroupOrderAppendModal
            visible={isGroupOrderAppendOpen}
            storeName={computeGroupOrderSummary(liveActiveGroupOrderTx.note || '', parseMemoNote(liveActiveGroupOrderTx.note).title).storeName}
            mode={computeGroupOrderSummary(liveActiveGroupOrderTx.note || '', parseMemoNote(liveActiveGroupOrderTx.note).title).mode}
            isScholarship={isScholarshipBountyMemo(parseMemoNote(liveActiveGroupOrderTx.note).title, liveActiveGroupOrderTx.note || '')}
            onClose={() => {
              setIsGroupOrderAppendOpen(false);
              if (!isGroupOrderCounterOpen) {
                setActiveGroupOrderTx(null);
              }
            }}
            onAppend={async (appendItem) => {
              if (!liveActiveGroupOrderTx) return;
              const newNote = appendGroupOrderItem(liveActiveGroupOrderTx.note || '', appendItem);
              await updateTransaction(liveActiveGroupOrderTx.id, {
                note: newNote,
                orderAppendInfo: appendItem,
              });
            }}
          />
        </>
      )}

      {replyingTarget && (
        <MemoItemReplyModal
          visible={replyingTarget !== null}
          itemText={replyingTarget.item.text || ''}
          replies={replyingTarget.item.replies || []}
          onClose={() => setReplyingTarget(null)}
          onSaveReply={(memberName, replyText) => {
            const latestTx = transactions.find(t => t.id === replyingTarget.tx.id) || replyingTarget.tx;
            const updatedNote = updateChecklistItemReply(
              latestTx.note || '',
              replyingTarget.item.index,
              memberName,
              replyText
            );
            updateTransaction(latestTx.id, { note: updatedNote });
          }}
        />
      )}
    </>
  );

  if (embedded) {
    return (
      <View style={[styles.embeddedRoot, { backgroundColor: colors.background.canvas }]}>
        {contentInner}
        {subModals}
      </View>
    );
  }

  return (
    <Animated.View style={[styles.fullscreenOverlayRoot, { opacity: entryAnim }]}>
      <View style={styles.overlay}>
        <Animated.View
          style={[
            styles.modalCard,
            {
              transform: [
                {
                  translateY: entryAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [32, 0],
                  }),
                },
              ],
            },
          ]}
        >
          {contentInner}
        </Animated.View>
      </View>
      {subModals}
    </Animated.View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  embeddedRoot: {
    flex: 1,
    paddingTop: 8,
    paddingHorizontal: 12,
    paddingBottom: 0,
  },
  footerRowEmbedded: {
    paddingTop: 10,
    marginTop: 4,
  },
  addMemoBtnEmbedded: {
    flex: 1,
  },
  fullscreenOverlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1000,
    elevation: 15,
  },
  overlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: '90%',
    maxHeight: '90%',
    paddingTop: 16,
    paddingBottom: Platform.OS === 'ios' ? 32 : 16,
    paddingHorizontal: 16,
    borderTopWidth: isDark ? 1 : 0,
    borderTopColor: isDark ? colors.border.default : 'transparent',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text.primary,
  },
  controlBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  tabScrollContainer: {
    flex: 1,
    minWidth: 0,
  },
  scopeSwitchContainer: {
    flexDirection: 'row',
    flexShrink: 0,
    backgroundColor: colors.background.card,
    borderRadius: 10,
    padding: 2,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  scopeTab: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  scopeTabActive: {
    backgroundColor: isDark ? '#D97706' : '#FEF3C7',
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.12,
          shadowRadius: 2,
        }
      : {
          elevation: 1,
        }),
  },
  scopeTabText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  scopeTabTextActive: {
    color: isDark ? '#FFFFFF' : '#92400E',
    fontWeight: '800',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  closeText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text.muted,
  },
  tabScrollContent: {
    gap: 6,
    paddingVertical: 1,
    paddingRight: 6,
  },
  tabChip: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 18,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  tabChipUrgent: {
    borderColor: isDark ? 'rgba(248, 113, 113, 0.55)' : '#FCA5A5',
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
  },
  tabChipActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
    borderColor: '#F59E0B',
  },
  tabChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  tabChipTextUrgent: {
    color: isDark ? '#FCA5A5' : '#DC2626',
    fontWeight: '700',
  },
  tabChipTextActive: {
    color: isDark ? '#FBBF24' : '#92400E',
    fontWeight: '700',
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  metricCard: {
    flex: 1,
    backgroundColor: colors.background.card,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
  },
  metricCardActive: {
    borderColor: '#D97706',
    backgroundColor: isDark ? 'rgba(217, 119, 6, 0.2)' : '#FFFBEB',
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.muted,
    marginBottom: 2,
  },
  metricValue: {
    fontSize: 17,
    fontWeight: '800',
  },
  listArea: {
    flex: 1,
    marginBottom: 12,
  },
  listAreaEmbedded: {
    marginBottom: 0,
  },
  listContent: {
    paddingVertical: 2,
  },
  listContentEmbedded: {
    paddingTop: 2,
    paddingBottom: 14,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 45,
    paddingHorizontal: 20,
  },
  emptyIcon: {
    fontSize: 40,
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.secondary,
    marginBottom: 4,
  },
  emptyDesc: {
    fontSize: 12,
    color: colors.text.muted,
    textAlign: 'center',
  },
  itemCard: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFBEB',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
    borderLeftWidth: 4,
    borderLeftColor: '#F59E0B',
  },
  itemCardCompleted: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderLeftColor: '#10B981',
    opacity: 0.88,
  },
  itemCardPinned: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FFFDF5',
    borderColor: isDark ? '#F59E0B' : '#FBBF24',
    borderWidth: 1.5,
    borderLeftWidth: 5,
    borderLeftColor: '#F59E0B',
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3,
  },
  pinnedBadge: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.5)' : '#FDE68A',
  },
  pinnedBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: isDark ? '#FDE68A' : '#B45309',
  },
  itemCardLastViewed: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
    borderWidth: 2,
    shadowColor: colors.brand.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 5,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  itemHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    marginRight: 6,
  },
  itemSubBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: -2,
    marginBottom: 6,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.8,
    borderColor: '#D97706',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#10B981',
    borderColor: '#10B981',
  },
  checkboxIcon: {
    fontSize: 11,
    color: 'transparent',
    fontWeight: '800',
  },
  checkboxIconChecked: {
    color: '#FFFFFF',
  },
  itemIconBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemIconBadgeCompleted: {
    backgroundColor: isDark ? colors.background.card : '#E2E8F0',
  },
  itemIconText: {
    fontSize: 12,
  },
  itemTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
    flex: 1,
    minWidth: 0,
  },
  itemTitleCompleted: {
    color: colors.text.muted,
    textDecorationLine: 'line-through',
  },
  dueBadge: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  dueBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  dueRowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    marginBottom: 4,
  },
  dueBadgeStandalone: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  dueBadgeTextStandalone: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  scopeBadge: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
  },
  scopeBadgeFamily: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  scopeBadgePersonal: {
    backgroundColor: isDark ? 'rgba(168, 85, 247, 0.2)' : '#FAF5FF',
    borderColor: isDark ? '#A855F7' : '#E9D5FF',
  },
  scopeBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  scopeBadgeTextFamily: {
    color: colors.brand.primaryText,
  },
  scopeBadgeTextPersonal: {
    color: isDark ? '#D8B4FE' : '#9333EA',
  },
  completedBadge: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  completedBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
  },
  itemContent: {
    fontSize: 13.5,
    color: colors.text.primary,
    lineHeight: 19,
    marginBottom: 6,
  },
  itemContentCompleted: {
    color: colors.text.muted,
    textDecorationLine: 'line-through',
  },
  linkText: {
    color: colors.brand.primaryText,
    textDecorationLine: 'underline',
  },
  linkTextCompleted: {
    color: colors.text.muted,
    textDecorationLine: 'line-through',
  },
  itemReportBubble: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#F0FDF4',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#BBF7D0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginBottom: 6,
  },
  itemReportText: {
    fontSize: 11.5,
    color: isDark ? '#34D399' : '#166534',
    lineHeight: 16,
  },
  itemLinkedExpenseBadge: {
    alignSelf: 'flex-start',
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginBottom: 6,
  },
  itemLinkedExpenseBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: isDark ? '#F87171' : '#DC2626',
  },
  itemFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
  },
  itemAuthor: {
    fontSize: 10.5,
    color: isDark ? '#FCD34D' : '#78350F',
    fontWeight: '500',
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  itemAuthorCompleted: {
    color: colors.text.muted,
  },
  itemHint: {
    fontSize: 16,
    lineHeight: 18,
    color: isDark ? '#FBBF24' : '#D97706',
    fontWeight: '600',
    flexShrink: 0,
    paddingLeft: 2,
  },
  itemHintCompleted: {
    color: colors.text.muted,
  },
  footerRow: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 6,
  },
  addMemoBtn: {
    flex: 1,
    backgroundColor: '#D97706',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addMemoBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  closeFooterBtn: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeFooterBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  checklistProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    marginBottom: 6,
  },
  checklistProgressBarBg: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: isDark ? colors.border.default : '#E2E8F0',
    overflow: 'hidden',
  },
  checklistProgressBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  checklistProgressText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  checklistContainer: {
    marginVertical: 4,
    gap: 5,
  },
  checklistItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 0.5,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  checklistItemRowTodo: {
    alignItems: 'flex-start',
    paddingVertical: 6,
  },
  checklistItemRowCompleted: {
    backgroundColor: isDark ? colors.background.canvas : '#F1F5F9',
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    opacity: 0.8,
  },
  checklistItemBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.text.muted,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
    marginTop: 1,
    flexShrink: 0,
  },
  checklistItemBoxChecked: {
    borderColor: '#10B981',
    backgroundColor: '#10B981',
  },
  checklistItemBoxLocked: {
    opacity: 0.45,
    backgroundColor: isDark ? colors.background.canvas : '#F1F5F9',
    borderColor: colors.border.default,
  },
  checklistItemBoxLockedChecked: {
    opacity: 0.72,
  },
  checklistItemDateBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: 0.8,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    flexShrink: 0,
  },
  checklistItemDateBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  checklistItemCheckIcon: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    lineHeight: 13,
  },
  checklistItemText: {
    fontSize: 13.5,
    color: colors.text.primary,
    lineHeight: 18,
  },
  checklistItemTextCompleted: {
    color: colors.text.muted,
    textDecorationLine: 'line-through',
  },
  checklistItemBody: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  checklistItemMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  votePill: {
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: 7,
    borderWidth: 1,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  votePillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  voteSubText: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
  },
  itemRepliesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 3,
  },
  itemReplyPill: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 0.5,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    maxWidth: '100%',
  },
  itemReplyPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  itemReplyBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 0.8,
    borderColor: colors.border.default,
    marginLeft: 6,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    flexShrink: 0,
  },
  itemReplyBtnActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  itemReplyBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.muted,
  },
  itemReplyBtnTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '800',
  },
  checklistAllDoneHint: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    marginTop: 4,
    marginBottom: 6,
  },
  checklistAllDoneHintText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
  },
  cardRelayHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: isDark ? 'rgba(13, 148, 136, 0.16)' : '#F0FDFA',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(20, 184, 166, 0.45)' : '#99F6E4',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    marginTop: 6,
  },
  cardRelayHintText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#5EEAD4' : '#0F766E',
    lineHeight: 16,
  },
  cardRelayHintActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  cardRelayHintEnableBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#0D9488',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardRelayHintEnableBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  cardRelayHintDismissBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardRelayHintDismissBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: isDark ? '#94A3B8' : '#64748B',
  },
  scrollProgressPill: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 95 : 75,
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
  scrollProgressPillEmbedded: {
    bottom: 25,
  },
  scrollProgressPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.primary,
    letterSpacing: 0.3,
  },
  groupOrderBar: {
    flexDirection: 'column',
    alignItems: 'stretch',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
    gap: 8,
  },
  groupOrderInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  groupOrderIcon: {
    fontSize: 16,
  },
  groupOrderText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#B45309',
  },
  groupOrderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 6,
  },
  groupOrderAppendBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  groupOrderAppendBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  groupOrderCounterBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
  },
  groupOrderCounterBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#B45309',
  },
  groupOrderDeadlineBadge: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  groupOrderDeadlineBadgeUrgent: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  groupOrderDeadlineBadgeExpired: {
    backgroundColor: '#F3F4F6',
    borderColor: '#E5E7EB',
  },
  groupOrderDeadlineText: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  groupOrderDeadlineTextUrgent: {
    color: '#DC2626',
    fontWeight: '900',
  },
  groupOrderDeadlineTextExpired: {
    color: '#6B7280',
    fontWeight: '700',
  },
  loadMoreBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    marginTop: 2,
    marginBottom: 8,
  },
  loadMoreBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
});
