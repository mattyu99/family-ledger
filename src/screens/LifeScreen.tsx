import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/common/Text';
import { HorizontalScrollView } from '../components/HorizontalScrollView';
import { MemoTodoModal } from '../components/MemoTodoModal';
import { TimetableEditorModal, TimetableEditorRequest } from '../components/TimetableEditorModal';
import { TimetablePosterModal } from '../components/TimetablePosterModal';
import { TimetableWeeklyContent } from '../components/TimetableWeeklyContent';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { showAlert, showConfirm } from '../lib/alert';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import { sendFamilyPushNotification } from '../lib/pushDispatcher';
import { buildPickupReassignmentPushPayload } from '../lib/timetableNotifications';
import {
  buildDayTimelineModel,
  buildLifeCalendarData,
  buildMiniCalendarMatrix,
  buildSingleDayCalendarSection,
  CalendarDaySection,
  CalendarTimelineItem,
  CalendarTodoItem,
  computeLifeTabBadgeCount,
  LifeCalendarMemberFilter,
} from '../lib/lifeCalendar';
import {
  canManageOtherMembersTimetables,
  formatLocalYmd,
  getTimetableDayKeyForDate,
} from '../lib/timetable';
import { LedgerTimetable, Transaction } from '../types/database';

export type LifeSubTab = 'todo' | 'calendar' | 'weekly';
type CalendarViewMode = 'today' | 'tomorrow' | 'agenda' | 'date';

const SUB_TAB_ORDER: Record<LifeSubTab, number> = {
  todo: 0,
  calendar: 1,
  weekly: 2,
};

const WEEKDAY_HEADERS = ['日', '一', '二', '三', '四', '五', '六'];

// 全家時間軸成員左側色條色票（柔和、深淺雙色調高對比）
const MEMBER_ACCENT_LIGHT = [
  '#3B82F6', // 藍
  '#F97316', // 橘
  '#8B5CF6', // 紫
  '#EC4899', // 粉
  '#D97706', // 琥珀
  '#4F46E5', // 靛青
];
const MEMBER_ACCENT_DARK = [
  '#60A5FA',
  '#FB923C',
  '#A78BFA',
  '#F472B6',
  '#FBBF24',
  '#818CF8',
];

const LEADING_EMOJI_REGEX = /^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function formatBringPillLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return LEADING_EMOJI_REGEX.test(trimmed) ? trimmed : `🎒 ${trimmed}`;
}

function stripMemberParen(rawName?: string | null): string {
  const safe = (rawName || '家人').trim() || '家人';
  return safe.replace(/\s*\(.*?\)\s*/g, '').trim() || safe;
}

export interface LifeScreenProps {
  activeSubTab: LifeSubTab;
  onChangeSubTab: (tab: LifeSubTab) => void;
  focusMemoId?: string | null;
  onClearFocusMemoId?: () => void;
  isCovered?: boolean;
  onEditMemo: (tx: Transaction) => void;
  onAddMemo: (options?: {
    defaultReminderDate?: string;
    defaultNote?: string;
    defaultPayerId?: string;
  }) => void;
  onCompleteMemo: (tx: Transaction) => void;
  onQuickAddExpense: (prefill: {
    payerId?: string;
    note?: string;
    merchant?: string;
  }) => void;
  onOpenTimetableSettings: (initialTimetableId?: string) => void;
  autoOpenPosterRequest?: { tick: number; memberId?: string } | null;
  onConsumeAutoOpenPoster?: () => void;
  autoSelectCalendarMemberRequest?: { tick: number; memberId?: string } | null;
  onConsumeAutoSelectCalendarMember?: () => void;
  onPosterClose?: () => void;
  onPosterHardwareBackClose?: () => void;
}

export const LifeScreen: React.FC<LifeScreenProps> = ({
  activeSubTab,
  onChangeSubTab,
  focusMemoId,
  onClearFocusMemoId,
  isCovered = false,
  onEditMemo,
  onAddMemo,
  onCompleteMemo,
  onQuickAddExpense,
  onOpenTimetableSettings,
  autoOpenPosterRequest,
  onConsumeAutoOpenPoster,
  autoSelectCalendarMemberRequest,
  onConsumeAutoSelectCalendarMember,
  onPosterClose,
  onPosterHardwareBackClose,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    currentLedger,
    transactions,
    members,
    currentUser,
    isOwner,
    isAdminMode,
    timetables,
    upsertDayOverride,
    removeDayOverride,
  } = useLedger();

  const permCtx = useMemo(
    () => ({ currentUser, isOwner, isAdminMode }),
    [currentUser, isOwner, isAdminMode]
  );
  const canManageOthers = canManageOtherMembersTimetables(permCtx);

  // 每分鐘與回到前景更新時鐘，跨夜或晚間切換明日自動對齊
  const [clockMinute, setClockMinute] = useState(() => Math.floor(Date.now() / 60000));
  useEffect(() => {
    const syncClock = () => {
      const next = Math.floor(Date.now() / 60000);
      setClockMinute((prev) => (prev === next ? prev : next));
    };
    const intervalId = setInterval(syncClock, 30000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncClock();
    });
    return () => {
      clearInterval(intervalId);
      sub.remove();
    };
  }, []);

  const nowDate = useMemo(() => new Date(clockMinute * 60000), [clockMinute]);
  const todayYmd = useMemo(() => formatLocalYmd(nowDate), [nowDate]);
  const todayDayKey = useMemo(() => getTimetableDayKeyForDate(nowDate), [nowDate]);

  // 行事曆檢視狀態（預設「日程表」與本人視角，對齊明細頁單排成員下拉＋一鍵快切）
  const [calendarMode, setCalendarMode] = useState<CalendarViewMode>('agenda');
  const [calendarMemberFilter, setCalendarMemberFilter] = useState<LifeCalendarMemberFilter>(
    () => currentUser?.id || 'all'
  );
  const [isMiniCalOpen, setIsMiniCalOpen] = useState(false);
  const [selectedDateYmd, setSelectedDateYmd] = useState<string>(todayYmd);
  const [calYear, setCalYear] = useState<number>(() => nowDate.getFullYear());
  const [calMonth0, setCalMonth0] = useState<number>(() => nowDate.getMonth());
  const [expandedSchoolKeys, setExpandedSchoolKeys] = useState<Record<string, boolean>>({});

  // 輕量底部動作面板狀態
  const [isMemberPickerOpen, setIsMemberPickerOpen] = useState(false);
  const [activeTimelineAction, setActiveTimelineAction] = useState<{
    dateYmd: string;
    item: CalendarTimelineItem;
  } | null>(null);
  const [addDayPickerSection, setAddDayPickerSection] = useState<CalendarDaySection | null>(null);

  // 帳本切換或已選成員不存在時，安全重置回本機登入者（或全家）
  useEffect(() => {
    const fallback = currentUser?.id || 'all';
    setCalendarMemberFilter((prev) => {
      if (prev === 'all') return prev;
      const stillExists =
        members.some((m) => m.id === prev) || currentUser?.id === prev;
      return stillExists ? prev : fallback;
    });
  }, [currentLedger.id, currentUser?.id, members]);

  const isViewingAllMembers = calendarMemberFilter === 'all';
  const targetMemberId = isViewingAllMembers ? null : calendarMemberFilter;
  const defaultMemberFilter = currentUser?.id || 'all';

  const selectedCalendarMember = useMemo(() => {
    if (isViewingAllMembers) return undefined;
    if (currentUser?.id === calendarMemberFilter) return currentUser;
    return members.find((m) => m.id === calendarMemberFilter);
  }, [isViewingAllMembers, calendarMemberFilter, currentUser, members]);

  const orderedMembersForPicker = useMemo(() => {
    if (!currentUser?.id) return members;
    const mine = members.filter((m) => m.id === currentUser.id);
    const others = members.filter((m) => m.id !== currentUser.id);
    return mine.length > 0 ? [...mine, ...others] : [currentUser, ...others];
  }, [members, currentUser]);

  const memberAccentMap = useMemo(() => {
    const palette = isDark ? MEMBER_ACCENT_DARK : MEMBER_ACCENT_LIGHT;
    const map = new Map<string, string>();
    orderedMembersForPicker.forEach((m, idx) => {
      map.set(m.id, palette[idx % palette.length]);
    });
    return map;
  }, [orderedMembersForPicker, isDark]);

  const getMemberAccentColor = useCallback(
    (memberId: string) =>
      memberAccentMap.get(memberId) || (isDark ? MEMBER_ACCENT_DARK[0] : MEMBER_ACCENT_LIGHT[0]),
    [memberAccentMap, isDark]
  );

  const memberPillAvatar = useMemo(() => {
    if (isViewingAllMembers) return '👨‍👩‍👧';
    return (
      selectedCalendarMember?.custom_avatar ||
      selectedCalendarMember?.avatar_url ||
      '👤'
    ).trim();
  }, [isViewingAllMembers, selectedCalendarMember]);

  const memberPillLabel = useMemo(() => {
    if (isViewingAllMembers) return '全部成員';
    const rawName =
      selectedCalendarMember?.custom_name ||
      selectedCalendarMember?.display_name ||
      '指定成員';
    const clean = stripMemberParen(rawName);
    if (calendarMemberFilter === currentUser?.id) {
      return `${clean} (我)`;
    }
    return clean;
  }, [isViewingAllMembers, selectedCalendarMember, calendarMemberFilter, currentUser?.id]);

  // 課表排程唯讀檢視狀態（智慧預設：本人有課表看「我的」，無本人課表則自動切「全家」）
  const prevSubTabRef = useRef<LifeSubTab>(activeSubTab);
  const pageOpacity = useRef(new Animated.Value(1)).current;
  const pageTranslateX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (prevSubTabRef.current === activeSubTab) return;
    const dir = SUB_TAB_ORDER[activeSubTab] > SUB_TAB_ORDER[prevSubTabRef.current] ? 1 : -1;
    prevSubTabRef.current = activeSubTab;
    pageOpacity.setValue(0.35);
    pageTranslateX.setValue(dir * 16);
    Animated.parallel([
      Animated.timing(pageOpacity, {
        toValue: 1,
        duration: 170,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(pageTranslateX, {
        toValue: 0,
        duration: 170,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]).start();
  }, [activeSubTab, pageOpacity, pageTranslateX]);

  const [isWeeklyPickerOpen, setIsWeeklyPickerOpen] = useState(false);
  const [selectedWeeklyId, setSelectedWeeklyId] = useState<string>('');
  const activeTimetables = useMemo(
    () => timetables.filter((t) => !t.is_archived),
    [timetables]
  );
  useEffect(() => {
    setSelectedWeeklyId('');
    setIsWeeklyPickerOpen(false);
  }, [currentLedger.id, currentUser?.id]);
  // 單純本人優先：本人啟用課表排在最前，其餘家人課表依既有順序接續
  const orderedWeeklyTimetables = useMemo(() => {
    if (!currentUser?.id) return activeTimetables;
    const mine = activeTimetables.filter((t) => t.member_id === currentUser.id);
    const others = activeTimetables.filter((t) => t.member_id !== currentUser.id);
    return [...mine, ...others];
  }, [activeTimetables, currentUser?.id]);
  const selectedWeeklyTimetable = useMemo(
    () =>
      orderedWeeklyTimetables.find((t) => t.id === selectedWeeklyId) ||
      orderedWeeklyTimetables[0] ||
      null,
    [orderedWeeklyTimetables, selectedWeeklyId]
  );
  const getWeeklyMemberInfo = useCallback(
    (memberId?: string | null) => {
      if (!memberId) return undefined;
      const found = members.find((m) => m.id === memberId);
      if (found) return found;
      return currentUser?.id === memberId ? currentUser : undefined;
    },
    [members, currentUser]
  );
  const selectedWeeklyMember = useMemo(
    () => getWeeklyMemberInfo(selectedWeeklyTimetable?.member_id),
    [getWeeklyMemberInfo, selectedWeeklyTimetable?.member_id]
  );
  const weeklyPillAvatar = useMemo(() => {
    return (
      selectedWeeklyMember?.custom_avatar ||
      selectedWeeklyMember?.avatar_url ||
      '🗓️'
    ).trim();
  }, [selectedWeeklyMember]);
  const weeklyPillLabel = useMemo(() => {
    if (!selectedWeeklyTimetable) return '';
    const cleanName = stripMemberParen(
      selectedWeeklyMember?.custom_name ||
        selectedWeeklyMember?.display_name ||
        '成員'
    );
    const meSuffix =
      selectedWeeklyTimetable.member_id === currentUser?.id ? ' (我)' : '';
    return `${cleanName}${meSuffix} · ${selectedWeeklyTimetable.title}`;
  }, [selectedWeeklyTimetable, selectedWeeklyMember, currentUser?.id]);
  const isWeeklyNonDefault = Boolean(
    selectedWeeklyTimetable &&
      orderedWeeklyTimetables[0] &&
      selectedWeeklyTimetable.id !== orderedWeeklyTimetables[0].id
  );

  // 日常動作所需之輕量子彈窗（僅支援單日臨時異動與一頁海報）
  const [overrideEditorReq, setOverrideEditorReq] = useState<TimetableEditorRequest | null>(null);
  const [posterTimetable, setPosterTimetable] = useState<LedgerTimetable | null>(null);

  // 來自桌面小工具的一鍵開啟指定成員行事曆請求
  useEffect(() => {
    if (!autoSelectCalendarMemberRequest) return;
    const reqMemberId = autoSelectCalendarMemberRequest.memberId;
    if (
      reqMemberId &&
      (reqMemberId === currentUser?.id || members.some((m) => m.id === reqMemberId))
    ) {
      setCalendarMemberFilter(reqMemberId);
    }
    onConsumeAutoSelectCalendarMember?.();
  }, [autoSelectCalendarMemberRequest, currentUser?.id, members, onConsumeAutoSelectCalendarMember]);

  // 來自桌面「學生上學小管家」小工具的一鍵開啟一頁課表海報請求
  useEffect(() => {
    if (!autoOpenPosterRequest) return;
    const targetTt =
      (autoOpenPosterRequest.memberId
        ? activeTimetables.find((t) => t.member_id === autoOpenPosterRequest.memberId)
        : undefined) ||
      orderedWeeklyTimetables[0] ||
      null;
    if (targetTt) {
      setSelectedWeeklyId(targetTt.id);
      setPosterTimetable(targetTt);
    }
    onConsumeAutoOpenPoster?.();
  }, [autoOpenPosterRequest, activeTimetables, orderedWeeklyTimetables, onConsumeAutoOpenPoster]);

  // 行事曆點擊待辦文字 → 切至「待辦」分頁並聚焦該筆
  const [internalFocusMemoId, setInternalFocusMemoId] = useState<string | null>(null);
  const effectiveFocusMemoId = focusMemoId || internalFocusMemoId;

  const handleClearFocus = useCallback(() => {
    setInternalFocusMemoId(null);
    onClearFocusMemoId?.();
  }, [onClearFocusMemoId]);

  const prevFocusSubTabRef = useRef<LifeSubTab>(activeSubTab);
  useEffect(() => {
    const prev = prevFocusSubTabRef.current;
    prevFocusSubTabRef.current = activeSubTab;
    if (prev === 'todo' && activeSubTab !== 'todo') {
      handleClearFocus();
    }
  }, [activeSubTab, handleClearFocus]);

  const handleJumpToTodoMemo = useCallback(
    (memoId: string) => {
      setInternalFocusMemoId(memoId);
      onChangeSubTab('todo');
    },
    [onChangeSubTab]
  );

  const getMemberShortLabel = useCallback(
    (memberId?: string | null) => {
      const m = members.find((mem) => mem.id === memberId);
      if (!m) return '成員';
      const avatar = (m.custom_avatar || m.avatar_url || '👤').trim();
      const name = stripMemberParen(m.custom_name || m.display_name || '成員');
      return `${avatar} ${name}`;
    },
    [members]
  );

  // 聚合行事曆資料（含逾期、近 7 天完整日程、7 天後所有未來預定事項）
  const calendarData = useMemo(
    () =>
      buildLifeCalendarData({
        transactions,
        timetables,
        members,
        currentUser,
        memberFilter: calendarMemberFilter,
        now: nowDate,
        nearDays: 7,
      }),
    [transactions, timetables, members, currentUser, calendarMemberFilter, nowDate]
  );

  const selectedDaySection = useMemo(() => {
    if (calendarMode === 'today') return calendarData.nearDaySections[0];
    if (calendarMode === 'tomorrow') return calendarData.nearDaySections[1];
    if (calendarMode === 'date') {
      return buildSingleDayCalendarSection({
        dateYmd: selectedDateYmd,
        transactions,
        timetables,
        members,
        currentUser,
        memberFilter: calendarMemberFilter,
        now: nowDate,
      });
    }
    return null;
  }, [
    calendarMode,
    calendarData.nearDaySections,
    selectedDateYmd,
    transactions,
    timetables,
    members,
    currentUser,
    calendarMemberFilter,
    nowDate,
  ]);

  const miniCalWeeks = useMemo(
    () => buildMiniCalendarMatrix(calYear, calMonth0),
    [calYear, calMonth0]
  );

  const todoBadgeCount = useMemo(
    () => computeLifeTabBadgeCount(transactions, currentUser?.id, nowDate),
    [transactions, currentUser?.id, nowDate]
  );

  const handleShiftCalendarMonth = (delta: number) => {
    const dt = new Date(calYear, calMonth0 + delta, 1);
    setCalYear(dt.getFullYear());
    setCalMonth0(dt.getMonth());
  };

  const handleSelectMiniCalDate = (ymd: string) => {
    setSelectedDateYmd(ymd);
    if (ymd === calendarData.todayYmd) {
      setCalendarMode('today');
    } else if (ymd === calendarData.tomorrowYmd) {
      setCalendarMode('tomorrow');
    } else {
      setCalendarMode('date');
    }
    setIsMiniCalOpen(false);
  };

  const calendarModeButtonLabel = useMemo(() => {
    if (calendarMode === 'agenda') return '月曆 · 日程';
    if (calendarMode === 'today') return '月曆 · 今天';
    if (calendarMode === 'tomorrow') return '月曆 · 明天';
    return `月曆 · ${selectedDateYmd.slice(5)}`;
  }, [calendarMode, selectedDateYmd]);

  const handleSelectQuickMode = (nextMode: 'today' | 'tomorrow' | 'agenda') => {
    setCalendarMode(nextMode);
    if (nextMode === 'today') {
      setCalYear(nowDate.getFullYear());
      setCalMonth0(nowDate.getMonth());
      setSelectedDateYmd(calendarData.todayYmd);
    } else if (nextMode === 'tomorrow') {
      const tomorrowDt = new Date(
        nowDate.getFullYear(),
        nowDate.getMonth(),
        nowDate.getDate() + 1
      );
      setCalYear(tomorrowDt.getFullYear());
      setCalMonth0(tomorrowDt.getMonth());
      setSelectedDateYmd(calendarData.tomorrowYmd);
    }
    setIsMiniCalOpen(false);
  };

  const handleDeleteOverride = (timetableId: string, overrideId: string, noteText: string) => {
    showConfirm(
      '刪除臨時異動',
      `確定要移除「${noteText || '此筆異動'}」嗎？`,
      async () => {
        await removeDayOverride(timetableId, overrideId);
      }
    );
  };

  const renderTodoCompactRow = (item: CalendarTodoItem, showDatePrefix = false) => {
    return (
      <View
        key={item.id}
        style={[styles.todoCompactRow, item.isOverdue && styles.todoCompactRowOverdue]}
      >
        <TouchableOpacity
          style={styles.todoCheckTouch}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 6 }}
          onPress={() => onCompleteMemo(item.tx)}
          accessibilityRole="checkbox"
          accessibilityLabel={`完成待辦：${item.title}`}
        >
          <View
            style={[
              styles.todoCheckCircle,
              item.isOverdue && styles.todoCheckCircleOverdue,
              item.isInteractive && styles.todoCheckCircleInteractive,
            ]}
          />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.todoTextTouch}
          activeOpacity={0.7}
          onPress={() => handleJumpToTodoMemo(item.id)}
        >
          <View style={styles.todoMainLine}>
            <Text
              style={styles.todoTitleText}
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={1.12}
            >
              {item.isPinned ? '📌 ' : ''}
              {item.title}
            </Text>
          </View>
          <View style={styles.todoMetaRow}>
            {showDatePrefix && (
              <Text
                style={[styles.todoMetaText, item.isOverdue && styles.todoMetaOverdueText]}
                maxFontSizeMultiplier={1.06}
              >
                {item.effectiveYmd.slice(5)} ·
              </Text>
            )}
            <Text style={styles.todoMetaText} maxFontSizeMultiplier={1.06} numberOfLines={1}>
              {item.tagLabel ? `${item.tagLabel} · ` : ''}
              {item.ownerName}
            </Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.todoArrowTouch}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
          onPress={() => handleJumpToTodoMemo(item.id)}
        >
          <Text style={styles.todoArrowText} maxFontSizeMultiplier={1.1}>
            ›
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  const handlePressAddDay = (section: CalendarDaySection) => {
    if (activeTimetables.length === 0) {
      onAddMemo({
        defaultReminderDate: section.dateYmd,
        defaultPayerId: targetMemberId || undefined,
      });
      return;
    }
    setAddDayPickerSection(section);
  };

  const renderDaySection = (section: CalendarDaySection, options?: { isFutureCompact?: boolean }) => {
    const isFutureCompact = Boolean(options?.isFutureCompact);
    const model = buildDayTimelineModel(section, {
      targetMemberId,
      isFutureCompact,
    });

    const hasExamsOnDate = section.examsOnDate.length > 0;
    const hasCountdowns = model.examCountdowns.length > 0;
    const hasBringItems = model.bringItems.length > 0;
    const hasOverrides = model.overrides.length > 0;
    const hasTodos = section.todos.length > 0;
    const hasSchoolStrips = model.schoolStrips.length > 0;
    const hasAllDay =
      hasExamsOnDate || hasCountdowns || hasBringItems || hasOverrides || hasTodos || hasSchoolStrips;
    const hasTimeline = model.timelineItems.length > 0;
    const hasAnything = hasAllDay || hasTimeline;

    return (
      <View key={section.dateYmd} style={styles.daySectionWrap}>
        {/* 日期區塊標題列 */}
        <View style={styles.daySectionHeader}>
          <View style={styles.daySectionTitleGroup}>
            <Text
              style={[
                styles.daySectionDateTitle,
                section.diffDays === 0 && styles.daySectionDateTitleToday,
              ]}
              maxFontSizeMultiplier={1.12}
              numberOfLines={1}
            >
              {section.shortDateLabel} ({section.dayLabel})
            </Text>
            <View
              style={[
                styles.dayRelativeBadge,
                section.diffDays === 0 && styles.dayRelativeBadgeToday,
                section.diffDays < 0 && styles.dayRelativeBadgePast,
              ]}
            >
              <Text
                style={[
                  styles.dayRelativeBadgeText,
                  section.diffDays === 0 && styles.dayRelativeBadgeTextToday,
                  section.diffDays < 0 && styles.dayRelativeBadgeTextPast,
                ]}
                maxFontSizeMultiplier={1.06}
                numberOfLines={1}
              >
                {section.relativeLabel}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.addDayMemoBtn}
            activeOpacity={0.75}
            onPress={() => handlePressAddDay(section)}
          >
            <Text style={styles.addDayMemoBtnText} maxFontSizeMultiplier={1.06} numberOfLines={1}>
              ＋ 記這天
            </Text>
          </TouchableOpacity>
        </View>

        {/* 路線 B 單日輕量卡片容器：上【全天提醒帶】＋ 下【統一時間軸】 */}
        {hasAnything ? (
          <View style={styles.dayUnifiedCard}>
            {/* A. 上方全天提醒帶 */}
            {hasAllDay && (
              <View style={styles.allDaySection}>
                {/* 當日考試橫幅 */}
                {hasExamsOnDate && (
                  <View style={styles.examDayList}>
                    {section.examsOnDate.map((ex) => (
                      <View key={`${ex.timetableId}-${ex.title}`} style={styles.examDayBanner}>
                        <Text style={styles.examDayBannerText} maxFontSizeMultiplier={1.08}>
                          🎯 {isViewingAllMembers ? `${ex.memberAvatar} ${ex.memberName} · ` : ''}
                          {ex.title}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* 段考倒數與必帶物品輕量膠囊 */}
                {(hasCountdowns || hasBringItems) && (
                  <View style={styles.allDayPillRow}>
                    {model.examCountdowns.map((cd) => (
                      <View key={cd.key} style={styles.examBadge}>
                        <Text style={styles.examBadgeText} maxFontSizeMultiplier={1.05}>
                          🎯 {isViewingAllMembers ? `${cd.memberAvatar} ` : ''}
                          {cd.title} {cd.daysRemaining === 0 ? '今天' : `${cd.daysRemaining}天`}
                        </Text>
                      </View>
                    ))}
                    {model.bringItems.map((br) => (
                      <View key={br.key} style={styles.bringPill}>
                        <Text style={styles.bringPillText} maxFontSizeMultiplier={1.05}>
                          {isViewingAllMembers ? `${br.memberAvatar} ` : ''}
                          {formatBringPillLabel(br.label)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* 單日臨時異動提醒 */}
                {hasOverrides && (
                  <View style={styles.overrideList}>
                    {model.overrides.map((ovItem) => (
                      <View key={ovItem.key} style={styles.overrideBanner}>
                        <TouchableOpacity
                          style={{ flex: 1, minWidth: 0 }}
                          activeOpacity={0.75}
                          onPress={() =>
                            setOverrideEditorReq({
                              kind: 'override',
                              timetable: ovItem.timetable,
                              dateYmd: section.dateYmd,
                              override: ovItem.override,
                            })
                          }
                        >
                          <Text style={styles.overrideText} maxFontSizeMultiplier={1.08}>
                            📌 {isViewingAllMembers ? `${ovItem.memberAvatar} ${ovItem.memberName} · ` : ''}
                            臨時異動：{ovItem.override.note}
                            {ovItem.override.dismissalTimeOverride
                              ? `（放學改 ${ovItem.override.dismissalTimeOverride}）`
                              : ''}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          onPress={() =>
                            handleDeleteOverride(
                              ovItem.timetable.id,
                              ovItem.override.id,
                              ovItem.override.note
                            )
                          }
                        >
                          <Text style={styles.overrideDeleteText}>✕</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}

                {/* 當日待辦提醒 */}
                {hasTodos && (
                  <View style={styles.allDayTodoList}>
                    {section.todos.map((item) => renderTodoCompactRow(item, false))}
                  </View>
                )}

                {/* 學校當日正課極簡折疊條 */}
                {hasSchoolStrips && (
                  <View style={styles.schoolStripList}>
                    {model.schoolStrips.map((strip) => {
                      const isExpanded = Boolean(expandedSchoolKeys[strip.key]);
                      return (
                        <TouchableOpacity
                          key={strip.key}
                          style={styles.schoolStripInline}
                          activeOpacity={0.75}
                          onPress={() =>
                            setExpandedSchoolKeys((prev) => ({
                              ...prev,
                              [strip.key]: !prev[strip.key],
                            }))
                          }
                        >
                          <View style={styles.schoolStripHeader}>
                            <Text
                              style={styles.schoolStripTitle}
                              maxFontSizeMultiplier={1.06}
                              numberOfLines={1}
                            >
                              📚 {isViewingAllMembers ? `${strip.memberAvatar} ${strip.memberName} ` : ''}
                              當日課程 ({strip.summary.schoolClasses.length} 節)
                            </Text>
                            <Text style={styles.schoolStripToggle} maxFontSizeMultiplier={1.04}>
                              {isExpanded ? '收合 ▲' : '明細 ▾'}
                            </Text>
                          </View>
                          {isExpanded ? (
                            <View style={styles.schoolDetailGrid}>
                              {strip.summary.schoolClasses.map((sc) => {
                                const metaText = [sc.cell.teacher, sc.cell.room]
                                  .filter(Boolean)
                                  .join(' · ');
                                return (
                                  <View key={sc.periodKey} style={styles.schoolDetailChip}>
                                    <Text style={styles.schoolDetailPeriod} maxFontSizeMultiplier={1.04}>
                                      {sc.periodLabel}
                                    </Text>
                                    <Text style={styles.schoolDetailSubject} maxFontSizeMultiplier={1.08}>
                                      {sc.cell.subject}
                                    </Text>
                                    {metaText ? (
                                      <Text style={styles.schoolDetailMeta} maxFontSizeMultiplier={1.0}>
                                        ({metaText})
                                      </Text>
                                    ) : null}
                                  </View>
                                );
                              })}
                            </View>
                          ) : (
                            <Text
                              style={styles.schoolCompactText}
                              maxFontSizeMultiplier={1.08}
                              numberOfLines={2}
                              ellipsizeMode="tail"
                            >
                              {strip.summary.schoolClasses
                                .map((sc) => `${sc.periodKey === 'early' ? '早' : sc.periodKey}:${sc.cell.subject}`)
                                .join(' · ')}
                            </Text>
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            )}

            {/* B. 下方統一時間軸（嚴格依時間由早到晚排列） */}
            {hasTimeline && (
              <View
                style={[
                  styles.unifiedTimelineWrap,
                  hasAllDay && styles.unifiedTimelineBorderTop,
                ]}
              >
                {model.timelineItems.map((item, idx) => {
                  const showMemberPrefix = isViewingAllMembers || item.isExternalPickupTask;
                  const accentColor = item.isPickupByCurrentUser
                    ? '#14B8A6'
                    : isViewingAllMembers
                    ? getMemberAccentColor(item.memberId)
                    : item.isExternalPickupTask
                    ? isDark
                      ? '#2DD4BF'
                      : '#0D9488'
                    : item.kind === 'dismissal'
                    ? isDark
                      ? '#2DD4BF'
                      : '#0F766E'
                    : colors.brand.primary;

                  return (
                    <TouchableOpacity
                      key={item.key}
                      style={[
                        styles.timelineRow,
                        idx > 0 && styles.timelineRowDivider,
                        item.isPickupByCurrentUser && styles.timelineRowMyPickup,
                      ]}
                      activeOpacity={0.72}
                      onPress={() =>
                        setActiveTimelineAction({
                          dateYmd: section.dateYmd,
                          item,
                        })
                      }
                    >
                      {/* 左側時間欄 */}
                      <View style={styles.timelineTimeCol}>
                        <Text
                          style={[
                            styles.timelineTimeText,
                            item.isPickupByCurrentUser && styles.timelineTimeTextHighlight,
                          ]}
                          maxFontSizeMultiplier={1.06}
                          numberOfLines={1}
                        >
                          {item.startTime}
                        </Text>
                        {item.endTime ? (
                          <Text
                            style={styles.timelineEndTimeText}
                            maxFontSizeMultiplier={1.02}
                            numberOfLines={1}
                          >
                            ~{item.endTime}
                          </Text>
                        ) : null}
                      </View>

                      {/* 垂直識別色條 */}
                      <View style={[styles.timelineAccentBar, { backgroundColor: accentColor }]} />

                      {/* 右側標題與副資訊 */}
                      <View style={styles.timelineBodyCol}>
                        <Text
                          style={[
                            styles.timelineTitleText,
                            item.kind === 'dismissal' && styles.timelineTitleDismissal,
                          ]}
                          maxFontSizeMultiplier={1.1}
                        >
                          {showMemberPrefix ? `${item.memberAvatar} ${item.memberName} · ` : ''}
                          {item.title}
                        </Text>

                        {(item.location || (item.bringItems && item.bringItems.length > 0) || item.pickupDisplayText || item.subtitle) ? (
                          <View style={styles.eventMetaWrap}>
                            {item.location ? (
                              <Text style={styles.eventLocText} maxFontSizeMultiplier={1.06}>
                                📍 {item.location}
                              </Text>
                            ) : null}
                            {item.bringItems && item.bringItems.length > 0 ? (
                              <Text style={styles.eventBringText} maxFontSizeMultiplier={1.06}>
                                🎒 {item.bringItems.join('、')}
                              </Text>
                            ) : null}
                            {item.subtitle ? (
                              <View style={styles.subtleMetaTag}>
                                <Text style={styles.subtleMetaTagText} maxFontSizeMultiplier={1.02}>
                                  {item.subtitle}
                                </Text>
                              </View>
                            ) : null}
                            {item.pickupDisplayText ? (
                              <View
                                style={[
                                  styles.pickupBadge,
                                  item.isPickupByCurrentUser && styles.pickupBadgeHighlight,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.pickupBadgeText,
                                    item.isPickupByCurrentUser && styles.pickupBadgeTextHighlight,
                                  ]}
                                  maxFontSizeMultiplier={1.05}
                                >
                                  {item.pickupDisplayText}
                                  {item.isOverriddenPickup ? ' (臨調)' : ''}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                        ) : null}
                      </View>

                      {/* 極簡操作暗示箭頭 */}
                      <Text style={styles.timelineChevron} maxFontSizeMultiplier={1.05}>
                        ›
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        ) : (
          <View style={styles.emptyDayCard}>
            <Text style={styles.emptyDayText} maxFontSizeMultiplier={1.08}>
              🌿 這一天沒有安排固定課表或待辦提醒
            </Text>
            {activeTimetables.length === 0 && (
              <View style={styles.emptyDayActions}>
                <TouchableOpacity
                  style={styles.emptySecondaryBtn}
                  activeOpacity={0.75}
                  onPress={() => onOpenTimetableSettings()}
                >
                  <Text style={styles.emptySecondaryBtnText} maxFontSizeMultiplier={1.06}>
                    ⚙️ 前往設定建立課表
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}
      </View>
    );
  };

  // 日程表模式下：若某天 (第 2~6 天) 在目前視角完全空白且非今天/明天，精簡折疊不洗版
  const visibleAgendaNearDays = useMemo(() => {
    return calendarData.nearDaySections.filter((sec) => {
      if (sec.diffDays <= 1) return true;
      if (sec.todos.length > 0 || sec.examsOnDate.length > 0) return true;
      const m = buildDayTimelineModel(sec, { targetMemberId });
      return (
        m.examCountdowns.length > 0 ||
        m.bringItems.length > 0 ||
        m.overrides.length > 0 ||
        m.schoolStrips.length > 0 ||
        m.timelineItems.length > 0
      );
    });
  }, [calendarData.nearDaySections, targetMemberId]);

  return (
    <View style={styles.root}>
      {/* ==================== 頂部 3 平級子分頁（資料夾連通頁籤：待辦 → 行事曆 → 課表排程） ==================== */}
      <View style={styles.subTabBarWrap}>
        <View style={styles.subTabBaseline} pointerEvents="none" />
        <View style={styles.subTabBar}>
          <TouchableOpacity
            style={[styles.subTabBtn, activeSubTab === 'todo' && styles.subTabBtnActive]}
            activeOpacity={0.75}
            onPress={() => onChangeSubTab('todo')}
          >
            {activeSubTab === 'todo' && <View style={styles.subTabActiveTopBar} />}
            <View style={styles.subTabInnerRow}>
              <Text
                style={[styles.subTabText, activeSubTab === 'todo' && styles.subTabTextActive]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                maxFontSizeMultiplier={1.08}
              >
                📋 待辦
              </Text>
              {todoBadgeCount > 0 && (
                <View style={styles.subTabBadge}>
                  <Text style={styles.subTabBadgeText} maxFontSizeMultiplier={1.0}>
                    {todoBadgeCount > 99 ? '99+' : todoBadgeCount}
                  </Text>
                </View>
              )}
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.subTabBtn, activeSubTab === 'calendar' && styles.subTabBtnActive]}
            activeOpacity={0.75}
            onPress={() => onChangeSubTab('calendar')}
          >
            {activeSubTab === 'calendar' && <View style={styles.subTabActiveTopBar} />}
            <Text
              style={[styles.subTabText, activeSubTab === 'calendar' && styles.subTabTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.08}
            >
              📅 行事曆
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.subTabBtn, activeSubTab === 'weekly' && styles.subTabBtnActive]}
            activeOpacity={0.75}
            onPress={() => onChangeSubTab('weekly')}
          >
            {activeSubTab === 'weekly' && <View style={styles.subTabActiveTopBar} />}
            <Text
              style={[styles.subTabText, activeSubTab === 'weekly' && styles.subTabTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.08}
            >
              📚 課表排程
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <Animated.View
        style={[
          styles.subTabContentStage,
          { opacity: pageOpacity, transform: [{ translateX: pageTranslateX }] },
        ]}
      >
      {/* ==================== 子頁 2：📅 行事曆 ==================== */}
      {activeSubTab === 'calendar' && (
        <View style={{ flex: 1 }}>
          {/* 單排控制列（對齊明細頁）：檢視／選日下拉 ＋ 成員下拉 ＋ 一鍵看全家／只看我 */}
          <View style={styles.calControlBox}>
            <HorizontalScrollView
              showsHorizontalScrollIndicator={false}
              showScrollHints
              scrollHintBgColor={colors.background.canvas}
              contentContainerStyle={styles.calFilterScrollContent}
            >
              <TouchableOpacity
                style={[
                  styles.filterChip,
                  (isMiniCalOpen || calendarMode !== 'agenda') && styles.filterChipActive,
                ]}
                activeOpacity={0.72}
                onPress={() => setIsMiniCalOpen((prev) => !prev)}
              >
                <Text style={styles.filterChipIcon}>📆</Text>
                <Text
                  style={[
                    styles.filterChipText,
                    (isMiniCalOpen || calendarMode !== 'agenda') && styles.filterChipTextActive,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  {calendarModeButtonLabel}
                </Text>
                <Text
                  style={[
                    styles.filterChipArrow,
                    (isMiniCalOpen || calendarMode !== 'agenda') && styles.filterChipArrowActive,
                  ]}
                >
                  {isMiniCalOpen ? '▴' : '▾'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.filterChip,
                  calendarMemberFilter !== defaultMemberFilter && styles.filterChipActive,
                ]}
                activeOpacity={0.72}
                onPress={() => setIsMemberPickerOpen(true)}
              >
                <Text style={styles.filterChipIcon}>{memberPillAvatar}</Text>
                <Text
                  style={[
                    styles.filterChipText,
                    calendarMemberFilter !== defaultMemberFilter && styles.filterChipTextActive,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  {memberPillLabel}
                </Text>
                <Text
                  style={[
                    styles.filterChipArrow,
                    calendarMemberFilter !== defaultMemberFilter && styles.filterChipArrowActive,
                  ]}
                >
                  ▾
                </Text>
              </TouchableOpacity>

              {members.length > 1 && !!currentUser?.id && (
                <TouchableOpacity
                  style={styles.filterQuickToggleChip}
                  activeOpacity={0.72}
                  onPress={() =>
                    setCalendarMemberFilter(isViewingAllMembers ? currentUser.id : 'all')
                  }
                >
                  <Text
                    style={styles.filterQuickToggleText}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.06}
                  >
                    {isViewingAllMembers ? '👤 只看我' : '👨‍👩‍👧 看全家'}
                  </Text>
                </TouchableOpacity>
              )}
            </HorizontalScrollView>

            {/* 可收合選日面板（上方整合今天／明天／日程表快捷鍵，下方為固定 7 欄迷你月曆） */}
            {isMiniCalOpen && (
              <View style={styles.miniCalCard}>
                <View style={styles.miniCalQuickRow}>
                  <TouchableOpacity
                    style={[styles.calModeBtn, calendarMode === 'today' && styles.calModeBtnActive]}
                    activeOpacity={0.75}
                    onPress={() => handleSelectQuickMode('today')}
                  >
                    <Text
                      style={[
                        styles.calModeText,
                        calendarMode === 'today' && styles.calModeTextActive,
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.08}
                    >
                      今天
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.calModeBtn,
                      calendarMode === 'tomorrow' && styles.calModeBtnActive,
                    ]}
                    activeOpacity={0.75}
                    onPress={() => handleSelectQuickMode('tomorrow')}
                  >
                    <Text
                      style={[
                        styles.calModeText,
                        calendarMode === 'tomorrow' && styles.calModeTextActive,
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.08}
                    >
                      明天
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.calModeBtn, calendarMode === 'agenda' && styles.calModeBtnActive]}
                    activeOpacity={0.75}
                    onPress={() => handleSelectQuickMode('agenda')}
                  >
                    <Text
                      style={[
                        styles.calModeText,
                        calendarMode === 'agenda' && styles.calModeTextActive,
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.08}
                    >
                      日程表
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.miniCalHeader}>
                  <TouchableOpacity
                    style={styles.miniCalNavBtn}
                    onPress={() => handleShiftCalendarMonth(-1)}
                    hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
                  >
                    <Text style={styles.miniCalNavText}>◀</Text>
                  </TouchableOpacity>

                  <Text style={styles.miniCalMonthTitle} maxFontSizeMultiplier={1.1}>
                    {calYear} 年 {calMonth0 + 1} 月
                  </Text>

                  <TouchableOpacity
                    style={styles.miniCalNavBtn}
                    onPress={() => handleShiftCalendarMonth(1)}
                    hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
                  >
                    <Text style={styles.miniCalNavText}>▶</Text>
                  </TouchableOpacity>
                </View>

                {/* 星期列：嚴格 7 格 */}
                <View style={styles.calWeekRow}>
                  {WEEKDAY_HEADERS.map((label, idx) => (
                    <View key={label} style={styles.calWeekdayCell}>
                      <Text
                        style={[
                          styles.calWeekdayText,
                          (idx === 0 || idx === 6) && styles.calWeekendText,
                        ]}
                        maxFontSizeMultiplier={1.04}
                      >
                        {label}
                      </Text>
                    </View>
                  ))}
                </View>

                {/* 日期列：每列嚴格 7 格 */}
                {miniCalWeeks.map((week, wIdx) => (
                  <View key={`week-${wIdx}`} style={styles.calWeekRow}>
                    {week.map((ymd, dIdx) => {
                      if (!ymd) {
                        return <View key={`empty-${wIdx}-${dIdx}`} style={styles.calDayCell} />;
                      }
                      const dayNum = parseInt(ymd.slice(8, 10), 10);
                      const isToday = ymd === todayYmd;
                      const isSelected =
                        (calendarMode === 'today' && ymd === calendarData.todayYmd) ||
                        (calendarMode === 'tomorrow' && ymd === calendarData.tomorrowYmd) ||
                        (calendarMode === 'date' && ymd === selectedDateYmd);
                      const hasDot = calendarData.eventDotDateSet.has(ymd);

                      return (
                        <TouchableOpacity
                          key={ymd}
                          style={styles.calDayCell}
                          activeOpacity={0.7}
                          onPress={() => handleSelectMiniCalDate(ymd)}
                        >
                          <View
                            style={[
                              styles.calDayCircle,
                              isToday && !isSelected && styles.calDayCircleToday,
                              isSelected && styles.calDayCircleSelected,
                            ]}
                          >
                            <Text
                              style={[
                                styles.calDayNumText,
                                (dIdx === 0 || dIdx === 6) && !isSelected && styles.calWeekendText,
                                isToday && !isSelected && styles.calDayNumTextToday,
                                isSelected && styles.calDayNumTextSelected,
                              ]}
                              maxFontSizeMultiplier={1.05}
                            >
                              {dayNum}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.calEventDot,
                              hasDot
                                ? isSelected
                                  ? styles.calEventDotSelected
                                  : styles.calEventDotActive
                                : styles.calEventDotHidden,
                            ]}
                          />
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ))}
              </View>
            )}
          </View>

          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* 逾期未完成提醒區（今天或日程表模式顯示） */}
            {(calendarMode === 'today' || calendarMode === 'agenda') &&
              calendarData.overdueTodos.length > 0 && (
                <View style={styles.overdueSectionCard}>
                  <View style={styles.overdueHeader}>
                    <Text style={styles.overdueTitle} maxFontSizeMultiplier={1.1}>
                      ⚠️ 逾期未完成 ({calendarData.overdueTodos.length})
                    </Text>
                  </View>
                  {calendarData.overdueTodos.map((item) => renderTodoCompactRow(item, true))}
                </View>
              )}

            {/* 單日視圖（今天／明天／迷你月曆選日） */}
            {calendarMode !== 'agenda' && selectedDaySection && renderDaySection(selectedDaySection)}

            {/* 日程表視圖（近 7 天完整日程 ＋ 7 天後無上限預定事項） */}
            {calendarMode === 'agenda' && (
              <>
                {visibleAgendaNearDays.map((sec) => renderDaySection(sec))}

                {calendarData.futureSections.length > 0 && (
                  <View style={styles.futureDividerWrap}>
                    <View style={styles.futureDividerLine} />
                    <Text style={styles.futureDividerText} maxFontSizeMultiplier={1.06}>
                      📆 之後的預定事項 ({calendarData.futureSections.length} 天)
                    </Text>
                    <View style={styles.futureDividerLine} />
                  </View>
                )}

                {calendarData.futureSections.map((sec) =>
                  renderDaySection(sec, { isFutureCompact: true })
                )}

                {calendarData.futureSections.length === 0 && (
                  <View style={styles.futureHintBox}>
                    <Text style={styles.futureHintText} maxFontSizeMultiplier={1.06}>
                      目前 7 天後尚無預定的待辦、段考或異動；點「＋ 記這天」或上方「📆 月曆」可隨時預約未來事項。
                    </Text>
                  </View>
                )}
              </>
            )}

            {/* 若全家尚未建立任何課表，於行事曆底部提供溫和設定引導 */}
            {activeTimetables.length === 0 && (
              <TouchableOpacity
                style={styles.setupGuideBanner}
                activeOpacity={0.75}
                onPress={() => onOpenTimetableSettings()}
              >
                <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                  <Text style={styles.setupGuideTitle} maxFontSizeMultiplier={1.1}>
                    💡 還沒設定學校課表或每週固定日程？
                  </Text>
                  <Text style={styles.setupGuideDesc} maxFontSizeMultiplier={1.06}>
                    前往「家庭設定」可使用 AI 拍照建表或手動新增大人運動與接送排程。
                  </Text>
                </View>
                <Text style={styles.setupGuideArrow}>›</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      )}

      {/* ==================== 子頁 1：📋 待辦（完整內嵌原待辦總覽） ==================== */}
      {activeSubTab === 'todo' && (
        <View style={{ flex: 1 }}>
          <MemoTodoModal
            visible
            embedded
            isCovered={isCovered}
            focusMemoId={effectiveFocusMemoId}
            onClearFocusMemoId={handleClearFocus}
            onClose={() => {}}
            onEditMemo={onEditMemo}
            onAddMemo={() => onAddMemo()}
            onCompleteMemo={onCompleteMemo}
          />
        </View>
      )}

      {/* ==================== 子頁 3：📚 課表排程（純日常唯讀檢視） ==================== */}
      {activeSubTab === 'weekly' && (
        <View style={{ flex: 1 }}>
          {activeTimetables.length === 0 ? (
            <View style={styles.emptyWeeklyWrap}>
              <View style={styles.emptyWeeklyCard}>
                <Text style={styles.emptyWeeklyIcon}>🗓️</Text>
                <Text style={styles.emptyWeeklyTitle} maxFontSizeMultiplier={1.15}>
                  尚未建立課表或固定日程
                </Text>
                <Text style={styles.emptyWeeklyDesc} maxFontSizeMultiplier={1.1}>
                  為保持日常檢視清爽，新增課表、AI 拍照辨識與修改節次皆統一於「設定」頁面管理。
                </Text>
                <TouchableOpacity
                  style={styles.emptyWeeklyBtn}
                  activeOpacity={0.78}
                  onPress={() => onOpenTimetableSettings()}
                >
                  <Text style={styles.emptyWeeklyBtnText} maxFontSizeMultiplier={1.1}>
                    ⚙️ 前往設定建立課表排程
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            selectedWeeklyTimetable && (
              <>
                {/* 固定單排控制列（對齊行事曆）：課表選擇下拉 ＋ 一頁課表／排程 ＋ 管理 */}
                <View style={styles.calControlBox}>
                  <HorizontalScrollView
                    showsHorizontalScrollIndicator={false}
                    showScrollHints
                    scrollHintBgColor={colors.background.canvas}
                    contentContainerStyle={styles.calFilterScrollContent}
                  >
                    <TouchableOpacity
                      style={[
                        styles.filterChip,
                        styles.weeklyPickerChip,
                        (isWeeklyPickerOpen || isWeeklyNonDefault) && styles.filterChipActive,
                      ]}
                      activeOpacity={0.72}
                      onPress={() => setIsWeeklyPickerOpen(true)}
                    >
                      <Text style={styles.filterChipIcon}>{weeklyPillAvatar}</Text>
                      <Text
                        style={[
                          styles.filterChipText,
                          styles.weeklyPickerChipText,
                          (isWeeklyPickerOpen || isWeeklyNonDefault) && styles.filterChipTextActive,
                        ]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        maxFontSizeMultiplier={1.08}
                      >
                        {weeklyPillLabel}
                      </Text>
                      <Text
                        style={[
                          styles.filterChipArrow,
                          (isWeeklyPickerOpen || isWeeklyNonDefault) && styles.filterChipArrowActive,
                        ]}
                      >
                        {isWeeklyPickerOpen ? '▴' : '▾'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.weeklyPosterChip}
                      activeOpacity={0.72}
                      onPress={() => setPosterTimetable(selectedWeeklyTimetable)}
                    >
                      <Text
                        style={styles.weeklyPosterChipText}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.06}
                      >
                        {selectedWeeklyTimetable.mode === 'schedule' ? '🗓️ 一頁排程' : '🗓️ 一頁課表'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.filterQuickToggleChip, styles.weeklyManageChip]}
                      activeOpacity={0.72}
                      onPress={() => onOpenTimetableSettings(selectedWeeklyTimetable.id)}
                    >
                      <Text
                        style={styles.filterQuickToggleText}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.06}
                      >
                        ⚙️ 管理
                      </Text>
                    </TouchableOpacity>
                  </HorizontalScrollView>
                </View>

                <ScrollView
                  style={styles.scrollArea}
                  contentContainerStyle={styles.scrollContent}
                  showsVerticalScrollIndicator={false}
                >
                  <TimetableWeeklyContent
                    timetable={selectedWeeklyTimetable}
                    todayDayKey={todayDayKey}
                    editable={false}
                    getMemberShortLabel={getMemberShortLabel}
                    scrollHintBgColor={colors.background.card}
                    emptyScheduleHint="目前尚未排定固定時段，可點上方「⚙️ 管理」新增。"
                  />
                </ScrollView>
              </>
            )
          )}
        </View>
      )}
      </Animated.View>

      {/* ==================== 單日臨時異動編輯彈窗（僅 override） ==================== */}
      <TimetableEditorModal
        visible={Boolean(overrideEditorReq)}
        request={overrideEditorReq}
        ledgerId={currentLedger.id}
        members={members}
        timetablesCount={timetables.length}
        allTimetables={timetables}
        canManageOthers={canManageOthers}
        currentUserId={currentUser?.id}
        onClose={() => setOverrideEditorReq(null)}
        onSaveTimetable={async () => {
          showAlert('請至家庭設定管理', '固定課表異動請至「⚙️ 設定 → 課表與固定日程管理」操作。');
        }}
        onSaveOverride={async (ttId, ov) => {
          const prevOv =
            overrideEditorReq?.kind === 'override' ? overrideEditorReq.override : undefined;
          await upsertDayOverride(ttId, ov);

          if (
            !isDemoLedgerId(currentLedger.id) &&
            currentUser?.id &&
            ov.pickupMemberIdOverride &&
            ov.pickupMemberIdOverride !== prevOv?.pickupMemberIdOverride
          ) {
            const targetTt = timetables.find((t) => t.id === ttId);
            const studentName = targetTt
              ? getMemberShortLabel(targetTt.member_id).replace(/^[^\s]+\s*/, '')
              : '孩子';
            const actorName = currentUser.custom_name || currentUser.display_name || '家人';
            const pushPayload = buildPickupReassignmentPushPayload({
              ledgerId: currentLedger.id,
              actorName,
              actorMemberId: currentUser.id,
              studentName,
              dateLabel: ov.date.slice(5),
              eventTitle: ov.note || '當日放學接送',
              eventTime: ov.dismissalTimeOverride,
              newPickupMemberId: ov.pickupMemberIdOverride,
              previousPickupMemberId: prevOv?.pickupMemberIdOverride,
            });
            if (pushPayload) {
              sendFamilyPushNotification(pushPayload).catch(() => {});
            }
          }
        }}
        onDeleteOverride={async (ttId, ovId) => {
          await removeDayOverride(ttId, ovId);
        }}
        onCloneTimetable={async () => {}}
      />

      {/* ==================== 一頁式課表海報 ==================== */}
      <TimetablePosterModal
        visible={Boolean(posterTimetable)}
        timetable={posterTimetable}
        members={members}
        onClose={() => {
          setPosterTimetable(null);
          onPosterClose?.();
        }}
        onHardwareBackClose={() => {
          setPosterTimetable(null);
          onPosterHardwareBackClose?.();
        }}
      />

      {/* ==================== 選擇行事曆成員 Bottom Sheet（風格對齊明細頁） ==================== */}
      <Modal
        visible={isMemberPickerOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setIsMemberPickerOpen(false)}
      >
        <View style={styles.sheetOverlay}>
          <TouchableOpacity
            style={styles.sheetBackdrop}
            activeOpacity={1}
            onPress={() => setIsMemberPickerOpen(false)}
          />
          <View style={styles.sheetCard}>
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                <Text style={styles.sheetTitle} maxFontSizeMultiplier={1.12}>
                  👤 選擇行事曆成員
                </Text>
                <Text style={styles.sheetSubtitle} maxFontSizeMultiplier={1.06}>
                  可檢視全家時間軸，或單獨查看指定家人的日程與課表
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsMemberPickerOpen(false)}
                style={styles.sheetCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.sheetCloseText} maxFontSizeMultiplier={1.1}>
                  ✕
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.sheetScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.sheetOptionList}>
                {/* 全部成員 */}
                <TouchableOpacity
                  style={[
                    styles.sheetOptionItem,
                    isViewingAllMembers && styles.sheetOptionItemActive,
                  ]}
                  activeOpacity={0.75}
                  onPress={() => {
                    setCalendarMemberFilter('all');
                    setIsMemberPickerOpen(false);
                  }}
                >
                  <View style={styles.sheetOptionLeft}>
                    <View
                      style={[
                        styles.sheetOptionIconBox,
                        isViewingAllMembers && styles.sheetOptionIconBoxActive,
                      ]}
                    >
                      <Text style={styles.sheetOptionIcon}>👨‍👩‍👧</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[
                          styles.sheetOptionLabel,
                          isViewingAllMembers && styles.sheetOptionLabelActive,
                        ]}
                        maxFontSizeMultiplier={1.1}
                      >
                        全部成員
                      </Text>
                      <Text style={styles.sheetOptionSub} maxFontSizeMultiplier={1.05}>
                        合併顯示全家行程、課表與提醒
                      </Text>
                    </View>
                  </View>
                  {isViewingAllMembers && <Text style={styles.sheetCheckIcon}>✓</Text>}
                </TouchableOpacity>

                {/* 各家庭成員（本人置頂） */}
                {orderedMembersForPicker.map((mem) => {
                  const isMe = mem.id === currentUser?.id;
                  const isSelected = calendarMemberFilter === mem.id;
                  const memAvatar = (mem.custom_avatar || mem.avatar_url || '👤').trim();
                  const memCleanName = stripMemberParen(mem.custom_name || mem.display_name || '家人');
                  const memTimetables = activeTimetables.filter((t) => t.member_id === mem.id);
                  const subText =
                    memTimetables.length > 0
                      ? memTimetables.map((t) => t.title).join('、')
                      : '個人待辦與接送行程';

                  return (
                    <TouchableOpacity
                      key={mem.id}
                      style={[
                        styles.sheetOptionItem,
                        isSelected && styles.sheetOptionItemActive,
                      ]}
                      activeOpacity={0.75}
                      onPress={() => {
                        setCalendarMemberFilter(mem.id);
                        setIsMemberPickerOpen(false);
                      }}
                    >
                      <View style={styles.sheetOptionLeft}>
                        <View
                          style={[
                            styles.sheetOptionIconBox,
                            isSelected && styles.sheetOptionIconBoxActive,
                          ]}
                        >
                          <Text style={styles.sheetOptionIcon}>{memAvatar}</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            style={[
                              styles.sheetOptionLabel,
                              isSelected && styles.sheetOptionLabelActive,
                            ]}
                            maxFontSizeMultiplier={1.1}
                          >
                            {memCleanName}
                            {isMe ? ' (我)' : ''}
                          </Text>
                          <Text
                            style={styles.sheetOptionSub}
                            maxFontSizeMultiplier={1.05}
                            numberOfLines={1}
                          >
                            {subText}
                          </Text>
                        </View>
                      </View>
                      {isSelected && <Text style={styles.sheetCheckIcon}>✓</Text>}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ==================== 選擇課表與排程 Bottom Sheet（風格對齊行事曆成員選擇） ==================== */}
      <Modal
        visible={isWeeklyPickerOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setIsWeeklyPickerOpen(false)}
      >
        <View style={styles.sheetOverlay}>
          <TouchableOpacity
            style={styles.sheetBackdrop}
            activeOpacity={1}
            onPress={() => setIsWeeklyPickerOpen(false)}
          />
          <View style={styles.sheetCard}>
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                <Text style={styles.sheetTitle} maxFontSizeMultiplier={1.12}>
                  📚 選擇課表與排程
                </Text>
                <Text style={styles.sheetSubtitle} maxFontSizeMultiplier={1.06}>
                  優先顯示您的個人課表，點選即可切換檢視其他家人的課表或固定排程
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsWeeklyPickerOpen(false)}
                style={styles.sheetCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.sheetCloseText} maxFontSizeMultiplier={1.1}>
                  ✕
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.sheetScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.sheetOptionList}>
                {orderedWeeklyTimetables.map((tt) => {
                  const isMe = tt.member_id === currentUser?.id;
                  const isSelected = selectedWeeklyTimetable?.id === tt.id;
                  const mem = getWeeklyMemberInfo(tt.member_id);
                  const memAvatar = (mem?.custom_avatar || mem?.avatar_url || '🗓️').trim();
                  const memCleanName = stripMemberParen(
                    mem?.custom_name || mem?.display_name || '成員'
                  );
                  const eventCount = (tt.after_school_events || []).length;
                  const subText =
                    tt.mode === 'school'
                      ? `🏫 學校課表${eventCount > 0 ? ` · 課後 ${eventCount} 項` : ''}`
                      : `🗓️ 固定排程${eventCount > 0 ? ` · 每週 ${eventCount} 個時段` : ''}`;

                  return (
                    <TouchableOpacity
                      key={tt.id}
                      style={[
                        styles.sheetOptionItem,
                        isSelected && styles.sheetOptionItemActive,
                      ]}
                      activeOpacity={0.75}
                      onPress={() => {
                        setSelectedWeeklyId(tt.id);
                        setIsWeeklyPickerOpen(false);
                      }}
                    >
                      <View style={styles.sheetOptionLeft}>
                        <View
                          style={[
                            styles.sheetOptionIconBox,
                            isSelected && styles.sheetOptionIconBoxActive,
                          ]}
                        >
                          <Text style={styles.sheetOptionIcon}>{memAvatar}</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            style={[
                              styles.sheetOptionLabel,
                              isSelected && styles.sheetOptionLabelActive,
                            ]}
                            maxFontSizeMultiplier={1.1}
                            numberOfLines={2}
                          >
                            {memCleanName}
                            {isMe ? ' (我)' : ''} · {tt.title}
                          </Text>
                          <Text
                            style={styles.sheetOptionSub}
                            maxFontSizeMultiplier={1.05}
                            numberOfLines={1}
                          >
                            {subText}
                          </Text>
                        </View>
                      </View>
                      {isSelected && <Text style={styles.sheetCheckIcon}>✓</Text>}
                    </TouchableOpacity>
                  );
                })}

                <TouchableOpacity
                  style={[styles.sheetActionBtn, { marginTop: 4 }]}
                  activeOpacity={0.75}
                  onPress={() => {
                    const targetId = selectedWeeklyTimetable?.id;
                    setIsWeeklyPickerOpen(false);
                    onOpenTimetableSettings(targetId);
                  }}
                >
                  <Text style={styles.sheetActionIcon}>⚙️</Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.sheetActionLabel} maxFontSizeMultiplier={1.1}>
                      管理或新增課表排程
                    </Text>
                    <Text style={styles.sheetActionSub} maxFontSizeMultiplier={1.04}>
                      前往家庭設定調整節次、課後行程或新增課表
                    </Text>
                  </View>
                  <Text style={styles.sheetActionArrow}>›</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ==================== 時間軸事件快捷動作 Bottom Sheet ==================== */}
      <Modal
        visible={Boolean(activeTimelineAction)}
        animationType="slide"
        transparent
        onRequestClose={() => setActiveTimelineAction(null)}
      >
        <View style={styles.sheetOverlay}>
          <TouchableOpacity
            style={styles.sheetBackdrop}
            activeOpacity={1}
            onPress={() => setActiveTimelineAction(null)}
          />
          {activeTimelineAction && (() => {
            const { dateYmd, item } = activeTimelineAction;
            const isSchoolMode = item.timetable.mode === 'school';
            const cleanName = item.memberName;
            const metaParts: string[] = [];
            metaParts.push(`${dateYmd.slice(5)} ${item.startTime}${item.endTime ? `~${item.endTime}` : ''}`);
            if (item.location) metaParts.push(`📍 ${item.location}`);
            if (item.pickupDisplayText) metaParts.push(item.pickupDisplayText);

            return (
              <View style={styles.sheetCard}>
                <View style={styles.sheetHeader}>
                  <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                    <Text style={styles.sheetTitle} maxFontSizeMultiplier={1.12} numberOfLines={2}>
                      {item.memberAvatar} {cleanName} · {item.title}
                    </Text>
                    <Text style={styles.sheetSubtitle} maxFontSizeMultiplier={1.06}>
                      {metaParts.join(' · ')}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setActiveTimelineAction(null)}
                    style={styles.sheetCloseBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.sheetCloseText} maxFontSizeMultiplier={1.1}>
                      ✕
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.sheetOptionList}>
                  <TouchableOpacity
                    style={styles.sheetActionBtn}
                    activeOpacity={0.75}
                    onPress={() => {
                      const targetTt = item.timetable;
                      setActiveTimelineAction(null);
                      setOverrideEditorReq({
                        kind: 'override',
                        timetable: targetTt,
                        dateYmd,
                      });
                    }}
                  >
                    <Text style={styles.sheetActionIcon}>📌</Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.sheetActionLabel} maxFontSizeMultiplier={1.1}>
                        {isSchoolMode ? '記這天異動／換人接' : '登記這天異動'}
                      </Text>
                      <Text style={styles.sheetActionSub} maxFontSizeMultiplier={1.04}>
                        {isSchoolMode
                          ? '調整放學時間、臨時停課或改派家人接送'
                          : '記錄這一天臨時改時間、請假或停一次'}
                      </Text>
                    </View>
                    <Text style={styles.sheetActionArrow}>›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.sheetActionBtn}
                    activeOpacity={0.75}
                    onPress={() => {
                      setActiveTimelineAction(null);
                      if (item.needsDinnerFee) {
                        onQuickAddExpense({
                          payerId: item.timetable.member_id,
                          note: `${cleanName} ${item.title}晚餐／便當`,
                          merchant: item.location || item.title,
                        });
                      } else if (isSchoolMode) {
                        onQuickAddExpense({
                          payerId: item.timetable.member_id,
                          note: `${cleanName} ${item.title}支出`,
                          merchant: item.location || item.title,
                        });
                      } else {
                        onQuickAddExpense({
                          payerId: item.timetable.member_id,
                          note: `${cleanName} ${item.title}`,
                          merchant: item.location || item.title,
                        });
                      }
                    }}
                  >
                    <Text style={styles.sheetActionIcon}>
                      {item.needsDinnerFee ? '🍱' : '💸'}
                    </Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.sheetActionLabel} maxFontSizeMultiplier={1.1}>
                        {item.needsDinnerFee
                          ? '記這堂餐費'
                          : isSchoolMode
                          ? '記學校／課程支出'
                          : '記這筆行程支出'}
                      </Text>
                      <Text style={styles.sheetActionSub} maxFontSizeMultiplier={1.04}>
                        自動帶入成員與項目名稱，快速新增記帳
                      </Text>
                    </View>
                    <Text style={styles.sheetActionArrow}>›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.sheetActionBtn}
                    activeOpacity={0.75}
                    onPress={() => {
                      const targetTt = item.timetable;
                      setActiveTimelineAction(null);
                      setPosterTimetable(targetTt);
                    }}
                  >
                    <Text style={styles.sheetActionIcon}>🗓️</Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.sheetActionLabel} maxFontSizeMultiplier={1.1}>
                        {isSchoolMode ? '查看完整一頁課表' : '查看完整排程表'}
                      </Text>
                      <Text style={styles.sheetActionSub} maxFontSizeMultiplier={1.04}>
                        開啟「{item.timetable.title}」一頁總覽
                      </Text>
                    </View>
                    <Text style={styles.sheetActionArrow}>›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.sheetActionBtn}
                    activeOpacity={0.75}
                    onPress={() => {
                      setActiveTimelineAction(null);
                      if (isSchoolMode) {
                        const bringHint =
                          item.summary.bringReminders.length > 0
                            ? item.summary.bringReminders.join('、')
                            : item.title;
                        onAddMemo({
                          defaultReminderDate: dateYmd,
                          defaultPayerId: item.timetable.member_id,
                          defaultNote: `[🎒 學校親子] ${cleanName} 準備：${bringHint}`,
                        });
                      } else {
                        onAddMemo({
                          defaultReminderDate: dateYmd,
                          defaultPayerId: item.timetable.member_id,
                          defaultNote: `${cleanName} ${item.title}`,
                        });
                      }
                    }}
                  >
                    <Text style={styles.sheetActionIcon}>📋</Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.sheetActionLabel} maxFontSizeMultiplier={1.1}>
                        轉為待辦提醒
                      </Text>
                      <Text style={styles.sheetActionSub} maxFontSizeMultiplier={1.04}>
                        在 {dateYmd.slice(5)} 建立一筆可勾選的待辦事項
                      </Text>
                    </View>
                    <Text style={styles.sheetActionArrow}>›</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })()}
        </View>
      </Modal>

      {/* ==================== 「＋ 記這天」輕量選擇 Bottom Sheet ==================== */}
      <Modal
        visible={Boolean(addDayPickerSection)}
        animationType="slide"
        transparent
        onRequestClose={() => setAddDayPickerSection(null)}
      >
        <View style={styles.sheetOverlay}>
          <TouchableOpacity
            style={styles.sheetBackdrop}
            activeOpacity={1}
            onPress={() => setAddDayPickerSection(null)}
          />
          {addDayPickerSection && (() => {
            const targetDate = addDayPickerSection.dateYmd;
            const relevantTimetables = targetMemberId
              ? activeTimetables.filter(
                  (tt) =>
                    tt.member_id === targetMemberId ||
                    addDayPickerSection.timetableSummaries.some(
                      (s) => s.timetable.id === tt.id
                    )
                )
              : activeTimetables;
            const overrideCandidates =
              relevantTimetables.length > 0 ? relevantTimetables : activeTimetables;

            return (
              <View style={styles.sheetCard}>
                <View style={styles.sheetHeader}>
                  <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                    <Text style={styles.sheetTitle} maxFontSizeMultiplier={1.12}>
                      ＋ 記 {addDayPickerSection.shortDateLabel} ({addDayPickerSection.dayLabel})
                    </Text>
                    <Text style={styles.sheetSubtitle} maxFontSizeMultiplier={1.06}>
                      選擇要新增這天的待辦提醒或課表臨時異動
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setAddDayPickerSection(null)}
                    style={styles.sheetCloseBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.sheetCloseText} maxFontSizeMultiplier={1.1}>
                      ✕
                    </Text>
                  </TouchableOpacity>
                </View>

                <ScrollView style={styles.sheetScroll} showsVerticalScrollIndicator={false}>
                  <View style={styles.sheetOptionList}>
                    <TouchableOpacity
                      style={styles.sheetActionBtn}
                      activeOpacity={0.75}
                      onPress={() => {
                        setAddDayPickerSection(null);
                        onAddMemo({
                          defaultReminderDate: targetDate,
                          defaultPayerId: targetMemberId || undefined,
                        });
                      }}
                    >
                      <Text style={styles.sheetActionIcon}>📋</Text>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.sheetActionLabel} maxFontSizeMultiplier={1.1}>
                          新增這天待辦提醒
                        </Text>
                        <Text style={styles.sheetActionSub} maxFontSizeMultiplier={1.04}>
                          記錄繳費、購買、回診或家務提醒
                        </Text>
                      </View>
                      <Text style={styles.sheetActionArrow}>›</Text>
                    </TouchableOpacity>

                    {overrideCandidates.map((tt) => {
                      const mem = members.find((m) => m.id === tt.member_id);
                      const av = (mem?.custom_avatar || mem?.avatar_url || '👤').trim();
                      const nm = stripMemberParen(mem?.custom_name || mem?.display_name || '成員');
                      return (
                        <TouchableOpacity
                          key={tt.id}
                          style={styles.sheetActionBtn}
                          activeOpacity={0.75}
                          onPress={() => {
                            setAddDayPickerSection(null);
                            setOverrideEditorReq({
                              kind: 'override',
                              timetable: tt,
                              dateYmd: targetDate,
                            });
                          }}
                        >
                          <Text style={styles.sheetActionIcon}>📌</Text>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.sheetActionLabel} maxFontSizeMultiplier={1.1}>
                              登記異動：{av} {nm}
                            </Text>
                            <Text
                              style={styles.sheetActionSub}
                              maxFontSizeMultiplier={1.04}
                              numberOfLines={1}
                            >
                              {tt.title}
                            </Text>
                          </View>
                          <Text style={styles.sheetActionArrow}>›</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>
            );
          })()}
        </View>
      </Modal>
    </View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => {
  const folderWellBg = isDark
    ? colors.background.root === colors.background.canvas
      ? '#0B0D11'
      : colors.background.root
    : colors.background.cardSubtle;
  const folderBorderColor = isDark ? colors.border.strong : colors.border.default;

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.background.canvas,
    },
    subTabBarWrap: {
      backgroundColor: folderWellBg,
      paddingHorizontal: 10,
      paddingTop: 8,
      paddingBottom: 0,
      position: 'relative',
      zIndex: 4,
    },
    subTabBaseline: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 1,
      backgroundColor: folderBorderColor,
      zIndex: 1,
    },
    subTabBar: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 4,
      zIndex: 2,
    },
    subTabBtn: {
      flex: 1,
      minHeight: 38,
      marginTop: 2,
      marginBottom: 1,
      paddingTop: 8,
      paddingBottom: 8,
      paddingHorizontal: 6,
      borderTopLeftRadius: 11,
      borderTopRightRadius: 11,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: 'transparent',
      position: 'relative',
      overflow: 'hidden',
    },
    subTabBtnActive: {
      backgroundColor: colors.background.canvas,
      borderColor: folderBorderColor,
      borderBottomWidth: 0,
      marginTop: 0,
      marginBottom: -1,
      paddingTop: 10,
      paddingBottom: 11,
      zIndex: 3,
    },
    subTabActiveTopBar: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      height: 3,
      backgroundColor: colors.brand.primary,
    },
    subTabInnerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
    },
    subTabText: {
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.text.secondary,
      opacity: 0.85,
    },
    subTabTextActive: {
      fontSize: 14,
      color: colors.brand.primaryText,
      fontWeight: '800',
      opacity: 1,
    },
    subTabContentStage: {
      flex: 1,
      backgroundColor: colors.background.canvas,
      zIndex: 1,
    },
    subTabBadge: {
      minWidth: 17,
      height: 17,
      borderRadius: 8.5,
      backgroundColor: '#EF4444',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    subTabBadgeText: {
      fontSize: 10,
      fontWeight: '800',
      color: '#FFFFFF',
    },

    // 行事曆控制列
    calControlBox: {
      backgroundColor: colors.background.canvas,
      paddingTop: 10,
      paddingBottom: 6,
      gap: 8,
    },
    calFilterScrollContent: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      gap: 6,
    },
    filterChip: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.background.card,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border.default,
      gap: 4,
      flexShrink: 0,
    },
    filterChipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    filterChipIcon: {
      fontSize: 13.5,
    },
    filterChipText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    filterChipTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    filterChipArrow: {
      fontSize: 11,
      color: colors.text.muted,
    },
    filterChipArrowActive: {
      color: colors.brand.primaryText,
    },
    filterQuickToggleChip: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.background.card,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border.default,
      flexShrink: 0,
    },
    filterQuickToggleText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    miniCalQuickRow: {
      flexDirection: 'row',
      backgroundColor: isDark ? colors.background.card : '#E2E8F0',
      borderRadius: 10,
      padding: 2,
      gap: 2,
      marginBottom: 8,
    },
    calModeBtn: {
      flex: 1,
      paddingVertical: 6,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    calModeBtnActive: {
      backgroundColor: colors.brand.primary,
    },
    calModeText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    calModeTextActive: {
      color: colors.brand.onPrimary,
      fontWeight: '800',
    },

    // 迷你月曆（嚴格 7 欄）
    miniCalCard: {
      marginTop: 2,
      marginHorizontal: 12,
      borderRadius: 14,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      paddingHorizontal: 8,
      paddingVertical: 10,
    },
    miniCalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
      paddingHorizontal: 2,
    },
    miniCalMonthTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    miniCalNavBtn: {
      width: 28,
      height: 28,
      borderRadius: 8,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
    },
    miniCalNavText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.text.primary,
    },
    calWeekRow: {
      flexDirection: 'row',
      width: '100%',
    },
    calWeekdayCell: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 4,
    },
    calWeekdayText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    calWeekendText: {
      color: isDark ? '#FCA5A5' : '#DC2626',
    },
    calDayCell: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 3,
    },
    calDayCircle: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: 'transparent',
    },
    calDayCircleToday: {
      borderColor: colors.brand.primary,
      backgroundColor: colors.brand.primarySubtle,
    },
    calDayCircleSelected: {
      backgroundColor: colors.brand.primary,
      borderColor: colors.brand.primary,
    },
    calDayNumText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    calDayNumTextToday: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    calDayNumTextSelected: {
      color: colors.brand.onPrimary,
      fontWeight: '800',
    },
    calEventDot: {
      width: 4.5,
      height: 4.5,
      borderRadius: 2.25,
      marginTop: 2,
    },
    calEventDotActive: {
      backgroundColor: colors.brand.primary,
    },
    calEventDotSelected: {
      backgroundColor: colors.brand.primaryText,
    },
    calEventDotHidden: {
      backgroundColor: 'transparent',
    },

    // 內容區捲動
    scrollArea: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 12,
      paddingTop: 12,
      paddingBottom: 28,
      gap: 10,
    },

    // 逾期區
    overdueSectionCard: {
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(248, 113, 113, 0.4)' : '#FECACA',
      padding: 10,
      gap: 6,
    },
    overdueHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
    },
    overdueTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: isDark ? '#FCA5A5' : '#B91C1C',
    },

    // 日期區塊
    daySectionWrap: {
      gap: 8,
    },
    daySectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
      marginTop: 2,
    },
    daySectionTitleGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flex: 1,
      minWidth: 0,
    },
    daySectionDateTitle: {
      fontSize: 14.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    daySectionDateTitleToday: {
      color: colors.brand.primaryText,
    },
    dayRelativeBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 8,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    dayRelativeBadgeToday: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
    },
    dayRelativeBadgePast: {
      backgroundColor: isDark ? 'rgba(148, 163, 184, 0.18)' : '#F1F5F9',
    },
    dayRelativeBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    dayRelativeBadgeTextToday: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    dayRelativeBadgeTextPast: {
      color: colors.text.muted,
    },
    addDayMemoBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 10,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      flexShrink: 0,
    },
    addDayMemoBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },

    // 當日待辦與段考精簡卡
    dayTodoCard: {
      borderRadius: 14,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      padding: 8,
      gap: 6,
    },
    examDayList: {
      gap: 4,
    },
    examDayBanner: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(251, 191, 36, 0.4)' : '#FDE68A',
    },
    examDayBannerText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    todoCompactRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 5,
      paddingHorizontal: 4,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(148, 163, 184, 0.08)' : '#F8FAFC',
    },
    todoCompactRowOverdue: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FFFFFF',
    },
    todoCheckTouch: {
      paddingRight: 8,
      paddingVertical: 2,
    },
    todoCheckCircle: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: colors.brand.primary,
      backgroundColor: 'transparent',
    },
    todoCheckCircleOverdue: {
      borderColor: isDark ? '#FCA5A5' : '#DC2626',
    },
    todoCheckCircleInteractive: {
      borderColor: isDark ? '#FCD34D' : '#D97706',
    },
    todoTextTouch: {
      flex: 1,
      minWidth: 0,
    },
    todoMainLine: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    todoTitleText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    todoMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 1,
    },
    todoMetaText: {
      fontSize: 11.5,
      color: colors.text.secondary,
    },
    todoMetaOverdueText: {
      color: isDark ? '#FCA5A5' : '#DC2626',
      fontWeight: '700',
    },
    todoArrowTouch: {
      paddingLeft: 8,
      paddingRight: 4,
    },
    todoArrowText: {
      fontSize: 18,
      fontWeight: '600',
      color: colors.text.muted,
    },

    // 路線 B 單日輕量卡片容器（上全天提醒帶 ＋ 下統一時間軸）
    dayUnifiedCard: {
      borderRadius: 14,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      overflow: 'hidden',
    },
    allDaySection: {
      paddingHorizontal: 10,
      paddingVertical: 9,
      gap: 7,
      backgroundColor: isDark ? colors.background.cardSubtle : '#FAFBFD',
    },
    allDayPillRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    allDayTodoList: {
      gap: 5,
    },
    schoolStripList: {
      gap: 5,
    },
    schoolStripInline: {
      borderRadius: 9,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      paddingHorizontal: 9,
      paddingVertical: 6,
      gap: 4,
    },
    unifiedTimelineWrap: {
      backgroundColor: colors.background.card,
    },
    unifiedTimelineBorderTop: {
      borderTopWidth: 1,
      borderTopColor: colors.border.default,
    },
    timelineRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 9,
      paddingHorizontal: 11,
      gap: 10,
    },
    timelineRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border.default,
    },
    timelineRowMyPickup: {
      backgroundColor: isDark ? 'rgba(20, 184, 166, 0.14)' : '#F0FDFA',
    },
    timelineTimeCol: {
      width: 52,
      flexShrink: 0,
      alignItems: 'flex-end',
    },
    timelineTimeText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text.primary,
    },
    timelineTimeTextHighlight: {
      color: isDark ? '#5EEAD4' : '#0F766E',
    },
    timelineEndTimeText: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 1,
    },
    timelineAccentBar: {
      width: 3.5,
      alignSelf: 'stretch',
      minHeight: 22,
      borderRadius: 2,
      flexShrink: 0,
    },
    timelineBodyCol: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    timelineTitleText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
      lineHeight: 19,
    },
    timelineTitleDismissal: {
      color: isDark ? '#5EEAD4' : '#0F766E',
      fontWeight: '800',
    },
    timelineChevron: {
      fontSize: 18,
      fontWeight: '600',
      color: colors.text.muted,
      flexShrink: 0,
      paddingLeft: 2,
    },
    subtleMetaTag: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
    },
    subtleMetaTagText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
    },

    // 膠囊樣式
    examBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 9,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(251, 191, 36, 0.45)' : '#FCD34D',
      flexShrink: 1,
    },
    examBadgeText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    bringPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 9,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      flexShrink: 1,
    },
    bringPillText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    schoolStripHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    schoolStripTitle: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.text.primary,
      flex: 1,
      minWidth: 0,
    },
    schoolStripToggle: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.brand.primaryText,
      flexShrink: 0,
    },
    schoolCompactText: {
      fontSize: 12,
      color: colors.text.secondary,
      lineHeight: 17,
    },
    schoolDetailGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 4,
    },
    schoolDetailChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    schoolDetailPeriod: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.muted,
    },
    schoolDetailSubject: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    schoolDetailMeta: {
      fontSize: 11,
      color: colors.text.secondary,
    },
    eventMetaWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    eventLocText: {
      fontSize: 11.5,
      color: colors.text.secondary,
      flexShrink: 1,
    },
    eventBringText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.brand.primaryText,
      flexShrink: 1,
    },
    pickupBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 7,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    pickupBadgeHighlight: {
      backgroundColor: isDark ? 'rgba(20, 184, 166, 0.25)' : '#CCFBF1',
      borderColor: isDark ? 'rgba(45, 212, 191, 0.5)' : '#5EEAD4',
    },
    pickupBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    pickupBadgeTextHighlight: {
      color: isDark ? '#5EEAD4' : '#0F766E',
      fontWeight: '800',
    },
    overrideList: {
      gap: 5,
    },
    overrideBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 9,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FFFBEB',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(251, 191, 36, 0.4)' : '#FDE68A',
    },
    overrideText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    overrideDeleteText: {
      fontSize: 13,
      fontWeight: '800',
      color: isDark ? '#FCA5A5' : '#DC2626',
    },

    // 底部輕量 Bottom Sheet 共用樣式
    sheetOverlay: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.55)',
      justifyContent: 'flex-end',
    },
    sheetBackdrop: {
      flex: 1,
    },
    sheetCard: {
      backgroundColor: colors.background.card,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: colors.border.default,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: Platform.OS === 'ios' ? 30 : 20,
      maxHeight: '75%',
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      marginBottom: 12,
    },
    sheetTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.text.primary,
    },
    sheetSubtitle: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 3,
      lineHeight: 17,
    },
    sheetCloseBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    sheetCloseText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text.secondary,
    },
    sheetScroll: {
      maxHeight: 360,
    },
    sheetOptionList: {
      gap: 8,
    },
    sheetOptionItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 11,
      borderRadius: 13,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    sheetOptionItemActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    sheetOptionLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flex: 1,
      minWidth: 0,
    },
    sheetOptionIconBox: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    sheetOptionIconBoxActive: {
      borderColor: colors.brand.primary,
    },
    sheetOptionIcon: {
      fontSize: 19,
    },
    sheetOptionLabel: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    sheetOptionLabelActive: {
      color: colors.brand.primaryText,
    },
    sheetOptionSub: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 1,
    },
    sheetCheckIcon: {
      fontSize: 16,
      fontWeight: '900',
      color: colors.brand.primaryText,
      flexShrink: 0,
    },
    sheetActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 13,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    sheetActionIcon: {
      fontSize: 20,
      flexShrink: 0,
    },
    sheetActionLabel: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    sheetActionSub: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 1,
    },
    sheetActionArrow: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.text.muted,
      flexShrink: 0,
    },

    // 空狀態 & 未來分隔
    emptyDayCard: {
      borderRadius: 12,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      paddingVertical: 14,
      paddingHorizontal: 12,
      alignItems: 'center',
      gap: 8,
    },
    emptyDayText: {
      fontSize: 13,
      color: colors.text.secondary,
    },
    emptyDayActions: {
      flexDirection: 'row',
      gap: 8,
    },
    emptySecondaryBtn: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    emptySecondaryBtnText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    futureDividerWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 8,
      marginBottom: 2,
    },
    futureDividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: colors.border.default,
    },
    futureDividerText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.text.secondary,
    },
    futureHintBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      borderStyle: 'dashed',
      padding: 12,
      marginTop: 4,
    },
    futureHintText: {
      fontSize: 12,
      color: colors.text.muted,
      textAlign: 'center',
      lineHeight: 18,
    },
    setupGuideBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 14,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      padding: 12,
      marginTop: 4,
    },
    setupGuideTitle: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    setupGuideDesc: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 2,
      lineHeight: 17,
    },
    setupGuideArrow: {
      fontSize: 22,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },

    // 週課表純唯讀
    emptyWeeklyWrap: {
      flex: 1,
      padding: 16,
      justifyContent: 'center',
    },
    emptyWeeklyCard: {
      borderRadius: 16,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      padding: 20,
      alignItems: 'center',
      gap: 8,
    },
    emptyWeeklyIcon: {
      fontSize: 36,
    },
    emptyWeeklyTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.text.primary,
    },
    emptyWeeklyDesc: {
      fontSize: 13,
      color: colors.text.secondary,
      textAlign: 'center',
      lineHeight: 19,
    },
    emptyWeeklyBtn: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 12,
      backgroundColor: colors.brand.primary,
    },
    emptyWeeklyBtnText: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    weeklyPickerChip: {
      maxWidth: 192,
      paddingHorizontal: 9,
    },
    weeklyPickerChipText: {
      flexShrink: 1,
      minWidth: 0,
    },
    weeklyPosterChip: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
      paddingHorizontal: 9,
      borderRadius: 18,
      borderWidth: 1,
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
      flexShrink: 0,
    },
    weeklyPosterChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    weeklyManageChip: {
      paddingHorizontal: 9,
    },
  });
};
