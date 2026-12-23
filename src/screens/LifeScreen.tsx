import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppState,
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
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { showAlert, showConfirm } from '../lib/alert';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import { sendFamilyPushNotification } from '../lib/pushDispatcher';
import { buildPickupReassignmentPushPayload } from '../lib/timetableNotifications';
import {
  buildLifeCalendarData,
  buildMiniCalendarMatrix,
  buildSingleDayCalendarSection,
  CalendarDaySection,
  CalendarTodoItem,
  computeLifeTabBadgeCount,
  filterWeeklyTimetablesByScope,
  LifeCalendarScope,
} from '../lib/lifeCalendar';
import {
  canManageOtherMembersTimetables,
  formatLocalYmd,
  getDisplayDayKeysForTimetable,
  getTimetableDayKeyForDate,
  shouldShowTomorrowTimetable,
  TIMETABLE_DAY_KEYS,
  TIMETABLE_DAY_LABELS,
} from '../lib/timetable';
import { LedgerTimetable, Transaction } from '../types/database';

export type LifeSubTab = 'todo' | 'calendar' | 'weekly';
type CalendarViewMode = 'today' | 'tomorrow' | 'agenda' | 'date';

const WEEKDAY_HEADERS = ['日', '一', '二', '三', '四', '五', '六'];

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
  onOpenTimetableSettings: () => void;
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

  // 行事曆檢視狀態
  const [calendarMode, setCalendarMode] = useState<CalendarViewMode>(() =>
    shouldShowTomorrowTimetable(timetables, members, currentUser, nowDate) ? 'tomorrow' : 'today'
  );
  const [scope, setScope] = useState<LifeCalendarScope>('mine');
  const [isMiniCalOpen, setIsMiniCalOpen] = useState(false);
  const [selectedDateYmd, setSelectedDateYmd] = useState<string>(todayYmd);
  const [calYear, setCalYear] = useState<number>(() => nowDate.getFullYear());
  const [calMonth0, setCalMonth0] = useState<number>(() => nowDate.getMonth());
  const [expandedSchoolKeys, setExpandedSchoolKeys] = useState<Record<string, boolean>>({});

  // 週課表唯讀檢視狀態（預設「我的」）
  const [weeklyScope, setWeeklyScope] = useState<LifeCalendarScope>('mine');
  const activeTimetables = useMemo(
    () => timetables.filter((t) => !t.is_archived),
    [timetables]
  );
  const filteredWeeklyTimetables = useMemo(
    () => filterWeeklyTimetablesByScope(timetables, weeklyScope, currentUser?.id),
    [timetables, weeklyScope, currentUser?.id]
  );
  const [selectedWeeklyId, setSelectedWeeklyId] = useState<string>('');
  const selectedWeeklyTimetable = useMemo(
    () =>
      filteredWeeklyTimetables.find((t) => t.id === selectedWeeklyId) ||
      filteredWeeklyTimetables[0] ||
      null,
    [filteredWeeklyTimetables, selectedWeeklyId]
  );

  // 日常動作所需之輕量子彈窗（僅支援單日臨時異動與一頁海報）
  const [overrideEditorReq, setOverrideEditorReq] = useState<TimetableEditorRequest | null>(null);
  const [posterTimetable, setPosterTimetable] = useState<LedgerTimetable | null>(null);

  // 行事曆點擊待辦文字 → 切至「待辦」分頁並聚焦該筆
  const [internalFocusMemoId, setInternalFocusMemoId] = useState<string | null>(null);
  const effectiveFocusMemoId = focusMemoId || internalFocusMemoId;

  const handleClearFocus = useCallback(() => {
    setInternalFocusMemoId(null);
    onClearFocusMemoId?.();
  }, [onClearFocusMemoId]);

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
      const name = (m.custom_name || m.display_name || '成員')
        .replace(/\s*\(.*?\)\s*/g, '')
        .trim();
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
        scope,
        now: nowDate,
        nearDays: 7,
      }),
    [transactions, timetables, members, currentUser, scope, nowDate]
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
        scope,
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
    scope,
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

  const handleBackToToday = () => {
    setCalYear(nowDate.getFullYear());
    setCalMonth0(nowDate.getMonth());
    setSelectedDateYmd(todayYmd);
    setCalendarMode('today');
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

  const renderDaySection = (section: CalendarDaySection, options?: { isFutureCompact?: boolean }) => {
    const isFutureCompact = Boolean(options?.isFutureCompact);
    const hasTodos = section.todos.length > 0;
    const hasExams = section.examsOnDate.length > 0;
    const hasTimetables = section.timetableSummaries.length > 0;
    const hasAnything = hasTodos || hasExams || hasTimetables;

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
            onPress={() => onAddMemo({ defaultReminderDate: section.dateYmd })}
          >
            <Text style={styles.addDayMemoBtnText} maxFontSizeMultiplier={1.06} numberOfLines={1}>
              ＋ 記這天
            </Text>
          </TouchableOpacity>
        </View>

        {/* 當日考試與待辦提醒 */}
        {(hasExams || hasTodos) && (
          <View style={styles.dayTodoCard}>
            {hasExams && (
              <View style={styles.examDayList}>
                {section.examsOnDate.map((ex) => (
                  <View key={`${ex.timetableId}-${ex.title}`} style={styles.examDayBanner}>
                    <Text style={styles.examDayBannerText} maxFontSizeMultiplier={1.08}>
                      🎯 {ex.title}（{ex.memberAvatar} {ex.memberName}）
                    </Text>
                  </View>
                ))}
              </View>
            )}
            {section.todos.map((item) => renderTodoCompactRow(item, false))}
          </View>
        )}

        {/* 當日課表／固定排程／臨時異動卡片 */}
        {section.timetableSummaries.map((sum) => {
          const expandKey = `${section.dateYmd}::${sum.timetable.id}`;
          const isSchoolExpanded = Boolean(expandedSchoolKeys[expandKey]);
          const hasDinnerEvent = sum.events.some((e) => e.needsDinnerFee);
          const cleanMemberName = sum.memberName.replace(/\s*\(.*?\)\s*/g, '').trim();

          return (
            <View key={expandKey} style={styles.memberCard}>
              {/* 卡片頭部 */}
              <View style={styles.memberCardHeader}>
                <View style={styles.memberTitleLeft}>
                  <Text style={styles.memberAvatar}>{sum.memberAvatar}</Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.memberName} maxFontSizeMultiplier={1.12} numberOfLines={1}>
                      {cleanMemberName}
                    </Text>
                    <Text style={styles.timetableSubTitle} maxFontSizeMultiplier={1.06} numberOfLines={1}>
                      {sum.timetable.title}
                    </Text>
                  </View>
                </View>

                {sum.nearestExam && !isFutureCompact && (
                  <View style={styles.examBadge}>
                    <Text style={styles.examBadgeText} maxFontSizeMultiplier={1.04} numberOfLines={1}>
                      🎯 {sum.nearestExam.title}{' '}
                      {sum.nearestExam.daysRemaining === 0
                        ? '今天'
                        : `${sum.nearestExam.daysRemaining}天`}
                    </Text>
                  </View>
                )}
              </View>

              {/* 放學時間與必帶膠囊（遠期純異動預告模式可精簡隱藏正課膠囊） */}
              {!isFutureCompact && (
                <View style={styles.statusPillRow}>
                  {sum.timetable.mode === 'school' ? (
                    sum.dismissalInfo.time ? (
                      <View style={styles.dismissalPill}>
                        <Text style={styles.dismissalPillText} maxFontSizeMultiplier={1.06}>
                          🕔 {sum.dismissalInfo.time} 放學
                          {sum.dismissalInfo.label ? ` · ${sum.dismissalInfo.label}` : ''}
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.neutralPill}>
                        <Text style={styles.neutralPillText} maxFontSizeMultiplier={1.06}>
                          🌿 {sum.dayLabel}無學校正課
                        </Text>
                      </View>
                    )
                  ) : (
                    <View style={styles.neutralPill}>
                      <Text style={styles.neutralPillText} maxFontSizeMultiplier={1.06}>
                        🗓️ {sum.events.length} 項排程
                      </Text>
                    </View>
                  )}

                  {sum.bringReminders.map((badge) => (
                    <View key={badge} style={styles.bringPill}>
                      <Text style={styles.bringPillText} maxFontSizeMultiplier={1.06}>
                        {badge}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              {/* 學校當日節次摘錄 */}
              {!isFutureCompact && sum.timetable.mode === 'school' && sum.schoolClasses.length > 0 && (
                <TouchableOpacity
                  style={styles.schoolStripBox}
                  activeOpacity={0.75}
                  onPress={() =>
                    setExpandedSchoolKeys((prev) => ({
                      ...prev,
                      [expandKey]: !prev[expandKey],
                    }))
                  }
                >
                  <View style={styles.schoolStripHeader}>
                    <Text style={styles.schoolStripTitle} maxFontSizeMultiplier={1.06}>
                      📚 當日課程 ({sum.schoolClasses.length} 節)
                    </Text>
                    <Text style={styles.schoolStripToggle} maxFontSizeMultiplier={1.04}>
                      {isSchoolExpanded ? '收合 ▲' : '展開明細 ▼'}
                    </Text>
                  </View>
                  {isSchoolExpanded ? (
                    <View style={styles.schoolDetailGrid}>
                      {sum.schoolClasses.map((sc) => {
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
                    >
                      {sum.schoolClasses
                        .map((sc) => `${sc.periodKey === 'early' ? '早' : sc.periodKey}:${sc.cell.subject}`)
                        .join(' · ')}
                    </Text>
                  )}
                </TouchableOpacity>
              )}

              {/* 放學後／大人固定時段排程（純瀏覽防誤觸，單日調課請用下方「記異動」） */}
              {!isFutureCompact && sum.events.length > 0 && (
                <View style={styles.timelineSection}>
                  {sum.events.map((ev) => (
                    <View
                      key={ev.id}
                      style={[
                        styles.eventRow,
                        ev.isPickupByCurrentUser && styles.eventRowMyPickup,
                      ]}
                    >
                      <View style={styles.eventTimeCol}>
                        <Text style={styles.eventTimeText} maxFontSizeMultiplier={1.06}>
                          {ev.startTime}
                        </Text>
                        {ev.endTime ? (
                          <Text style={styles.eventEndTimeText} maxFontSizeMultiplier={1.02}>
                            ~{ev.endTime}
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.eventBodyCol}>
                        <Text style={styles.eventTitleText} maxFontSizeMultiplier={1.1}>
                          {ev.title}
                        </Text>
                        {(ev.location || ev.pickupDisplayText) ? (
                          <View style={styles.eventMetaWrap}>
                            {ev.location ? (
                              <Text style={styles.eventLocText} maxFontSizeMultiplier={1.06}>
                                📍 {ev.location}
                              </Text>
                            ) : null}
                            {ev.pickupDisplayText ? (
                              <View
                                style={[
                                  styles.pickupBadge,
                                  ev.isPickupByCurrentUser && styles.pickupBadgeHighlight,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.pickupBadgeText,
                                    ev.isPickupByCurrentUser && styles.pickupBadgeTextHighlight,
                                  ]}
                                  maxFontSizeMultiplier={1.06}
                                >
                                  {ev.pickupDisplayText}
                                  {ev.isOverriddenPickup ? ' (臨調)' : ''}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                        ) : null}
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {/* 單日臨時異動列表 */}
              {sum.dayOverrides.length > 0 && (
                <View style={styles.overrideList}>
                  {sum.dayOverrides.map((ov) => (
                    <View key={ov.id} style={styles.overrideBanner}>
                      <TouchableOpacity
                        style={{ flex: 1, minWidth: 0 }}
                        activeOpacity={0.75}
                        onPress={() =>
                          setOverrideEditorReq({
                            kind: 'override',
                            timetable: sum.timetable,
                            dateYmd: section.dateYmd,
                            override: ov,
                          })
                        }
                      >
                        <Text style={styles.overrideText} maxFontSizeMultiplier={1.08}>
                          📌 臨時異動：{ov.note}
                          {ov.dismissalTimeOverride ? `（放學改 ${ov.dismissalTimeOverride}）` : ''}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        onPress={() => handleDeleteOverride(sum.timetable.id, ov.id, ov.note)}
                      >
                        <Text style={styles.overrideDeleteText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              {/* 日常高頻動作列（完成後皆停留在原地） */}
              <View style={styles.cardActionRow}>
                <TouchableOpacity
                  style={styles.cardActionChip}
                  activeOpacity={0.75}
                  onPress={() =>
                    setOverrideEditorReq({
                      kind: 'override',
                      timetable: sum.timetable,
                      dateYmd: section.dateYmd,
                    })
                  }
                >
                  <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.04}>
                    📌 記異動
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.cardActionChip}
                  activeOpacity={0.75}
                  onPress={() => setPosterTimetable(sum.timetable)}
                >
                  <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.04}>
                    🗓️ 課表
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.cardActionChip}
                  activeOpacity={0.75}
                  onPress={() => {
                    onQuickAddExpense({
                      payerId: sum.timetable.member_id,
                      note: hasDinnerEvent
                        ? `${cleanMemberName} 課後晚餐／便當`
                        : `${cleanMemberName} 學校／課程支出`,
                      merchant: sum.events[0]?.location || '學校／補習班',
                    });
                  }}
                >
                  <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.04}>
                    {hasDinnerEvent ? '🍱 記餐費' : '💸 記支出'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.cardActionChip}
                  activeOpacity={0.75}
                  onPress={() => {
                    const itemsHint =
                      sum.bringReminders.length > 0
                        ? sum.bringReminders.join('、')
                        : '文具／教材';
                    onAddMemo({
                      defaultReminderDate: section.dateYmd,
                      defaultPayerId: sum.timetable.member_id,
                      defaultNote: `[🎒 學校親子] ${cleanMemberName} 準備：${itemsHint}`,
                    });
                  }}
                >
                  <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.04}>
                    📋 轉待辦
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })}

        {/* 當天無任何行程與待辦 */}
        {!hasAnything && (
          <View style={styles.emptyDayCard}>
            <Text style={styles.emptyDayText} maxFontSizeMultiplier={1.08}>
              🌿 這一天沒有安排固定課表或待辦提醒
            </Text>
            {activeTimetables.length === 0 && (
              <View style={styles.emptyDayActions}>
                <TouchableOpacity
                  style={styles.emptySecondaryBtn}
                  activeOpacity={0.75}
                  onPress={onOpenTimetableSettings}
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

  // 日程表模式下：若某天 (第 2~6 天) 完全空白且非今天/明天，精簡折疊不洗版
  const visibleAgendaNearDays = useMemo(() => {
    return calendarData.nearDaySections.filter(
      (sec) =>
        sec.diffDays <= 1 ||
        sec.todos.length > 0 ||
        sec.examsOnDate.length > 0 ||
        sec.timetableSummaries.length > 0
    );
  }, [calendarData.nearDaySections]);

  return (
    <View style={styles.root}>
      {/* ==================== 頂部 3 平級子分頁（待辦 → 行事曆 → 週課表） ==================== */}
      <View style={styles.subTabBarWrap}>
        <View style={styles.subTabBar}>
          <TouchableOpacity
            style={[styles.subTabBtn, activeSubTab === 'todo' && styles.subTabBtnActive]}
            activeOpacity={0.75}
            onPress={() => onChangeSubTab('todo')}
          >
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
            <Text
              style={[styles.subTabText, activeSubTab === 'weekly' && styles.subTabTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.08}
            >
              🗓️ 週課表
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ==================== 子頁 2：📅 行事曆 ==================== */}
      {activeSubTab === 'calendar' && (
        <View style={{ flex: 1 }}>
          {/* 控制列：緊湊雙排確保 360px + 125% 長輩大字不爆版 */}
          <View style={styles.calControlBox}>
            <View style={styles.calModeRow}>
              <TouchableOpacity
                style={[styles.calModeBtn, calendarMode === 'today' && styles.calModeBtnActive]}
                activeOpacity={0.75}
                onPress={() => {
                  setCalendarMode('today');
                  setSelectedDateYmd(calendarData.todayYmd);
                }}
              >
                <Text
                  style={[styles.calModeText, calendarMode === 'today' && styles.calModeTextActive]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  今天
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.calModeBtn, calendarMode === 'tomorrow' && styles.calModeBtnActive]}
                activeOpacity={0.75}
                onPress={() => {
                  setCalendarMode('tomorrow');
                  setSelectedDateYmd(calendarData.tomorrowYmd);
                }}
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
                onPress={() => setCalendarMode('agenda')}
              >
                <Text
                  style={[styles.calModeText, calendarMode === 'agenda' && styles.calModeTextActive]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  日程表
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.calFilterRow}>
              <TouchableOpacity
                style={[
                  styles.datePickerToggleBtn,
                  (isMiniCalOpen || calendarMode === 'date') && styles.datePickerToggleBtnActive,
                ]}
                activeOpacity={0.75}
                onPress={() => setIsMiniCalOpen((prev) => !prev)}
              >
                <Text
                  style={[
                    styles.datePickerToggleText,
                    (isMiniCalOpen || calendarMode === 'date') && styles.datePickerToggleTextActive,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.06}
                >
                  📆 {calendarMode === 'date' ? selectedDateYmd.slice(5) : '選日'}{' '}
                  {isMiniCalOpen ? '▴' : '▾'}
                </Text>
              </TouchableOpacity>

              <View style={styles.scopeSwitch}>
                <TouchableOpacity
                  style={[styles.scopeBtn, scope === 'all' && styles.scopeBtnActive]}
                  activeOpacity={0.75}
                  onPress={() => setScope('all')}
                >
                  <Text
                    style={[styles.scopeText, scope === 'all' && styles.scopeTextActive]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.06}
                  >
                    全家
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.scopeBtn, scope === 'mine' && styles.scopeBtnActive]}
                  activeOpacity={0.75}
                  onPress={() => setScope('mine')}
                >
                  <Text
                    style={[styles.scopeText, scope === 'mine' && styles.scopeTextActive]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.06}
                  >
                    我的
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* 可收合迷你月曆（每週嚴格固定 7 欄 flex:1） */}
            {isMiniCalOpen && (
              <View style={styles.miniCalCard}>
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

                  <View style={styles.miniCalRightControls}>
                    <TouchableOpacity
                      style={styles.miniCalTodayChip}
                      onPress={handleBackToToday}
                    >
                      <Text style={styles.miniCalTodayChipText} maxFontSizeMultiplier={1.04}>
                        回今天
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.miniCalNavBtn}
                      onPress={() => handleShiftCalendarMonth(1)}
                      hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
                    >
                      <Text style={styles.miniCalNavText}>▶</Text>
                    </TouchableOpacity>
                  </View>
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
                      目前 7 天後尚無預定的待辦、段考或異動；點「＋ 記這天」或「📆 選日」可隨時預約未來事項。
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
                onPress={onOpenTimetableSettings}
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

      {/* ==================== 子頁 3：🗓️ 週課表（純日常唯讀檢視） ==================== */}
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
                  onPress={onOpenTimetableSettings}
                >
                  <Text style={styles.emptyWeeklyBtnText} maxFontSizeMultiplier={1.1}>
                    ⚙️ 前往設定建立課表
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <>
              {/* 固定控制區：工具列（一頁海報 ＋ 全家／我的開關）與啟用中課表切換列 */}
              <View style={styles.weeklyControlBar}>
                <View style={styles.weeklyToolsRow}>
                  {selectedWeeklyTimetable ? (
                    <TouchableOpacity
                      style={styles.posterToolBtn}
                      activeOpacity={0.75}
                      onPress={() => setPosterTimetable(selectedWeeklyTimetable)}
                    >
                      <Text style={styles.posterToolBtnText} maxFontSizeMultiplier={1.06}>
                        🗓️ 一頁課表
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <Text
                      style={styles.weeklyEmptyHintLabel}
                      maxFontSizeMultiplier={1.06}
                      numberOfLines={1}
                    >
                      🗓️ 我的課表
                    </Text>
                  )}

                  <View style={styles.scopeSwitch}>
                    <TouchableOpacity
                      style={[styles.scopeBtn, weeklyScope === 'all' && styles.scopeBtnActive]}
                      activeOpacity={0.75}
                      onPress={() => setWeeklyScope('all')}
                    >
                      <Text
                        style={[styles.scopeText, weeklyScope === 'all' && styles.scopeTextActive]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.06}
                      >
                        全家
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.scopeBtn, weeklyScope === 'mine' && styles.scopeBtnActive]}
                      activeOpacity={0.75}
                      onPress={() => setWeeklyScope('mine')}
                    >
                      <Text
                        style={[styles.scopeText, weeklyScope === 'mine' && styles.scopeTextActive]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.06}
                      >
                        我的
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {filteredWeeklyTimetables.length > 0 && (
                  <HorizontalScrollView
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.weeklySwitcherContent}
                  >
                    {filteredWeeklyTimetables.map((tt) => {
                      const active = selectedWeeklyTimetable?.id === tt.id;
                      return (
                        <TouchableOpacity
                          key={tt.id}
                          style={[styles.ttPill, active && styles.ttPillActive]}
                          activeOpacity={0.75}
                          onPress={() => setSelectedWeeklyId(tt.id)}
                        >
                          <Text
                            style={[styles.ttPillText, active && styles.ttPillTextActive]}
                            maxFontSizeMultiplier={1.06}
                            numberOfLines={1}
                          >
                            {getMemberShortLabel(tt.member_id)} · {tt.title}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                )}
              </View>

              {filteredWeeklyTimetables.length === 0 ? (
                <View style={styles.emptyWeeklyWrap}>
                  <View style={styles.emptyWeeklyCard}>
                    <Text style={styles.emptyWeeklyIcon}>🗓️</Text>
                    <Text style={styles.emptyWeeklyTitle} maxFontSizeMultiplier={1.15}>
                      目前尚未建立您的個人課表
                    </Text>
                    <Text style={styles.emptyWeeklyDesc} maxFontSizeMultiplier={1.1}>
                      您目前還沒有專屬課表，可切換「全家」檢視其他家人的課表，或前往家庭設定建立自己的固定行程。
                    </Text>
                    <View style={styles.emptyWeeklyBtnRow}>
                      <TouchableOpacity
                        style={styles.emptyWeeklyBtn}
                        activeOpacity={0.78}
                        onPress={() => setWeeklyScope('all')}
                      >
                        <Text style={styles.emptyWeeklyBtnText} maxFontSizeMultiplier={1.08}>
                          👨‍👩‍👧 切換檢視全家課表
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.emptySecondaryBtn}
                        activeOpacity={0.78}
                        onPress={onOpenTimetableSettings}
                      >
                        <Text style={styles.emptySecondaryBtnText} maxFontSizeMultiplier={1.08}>
                          ⚙️ 前往設定建立課表
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              ) : (
                selectedWeeklyTimetable && (
                  <ScrollView
                    style={styles.scrollArea}
                    contentContainerStyle={styles.scrollContent}
                    showsVerticalScrollIndicator={false}
                  >

                  {selectedWeeklyTimetable.mode === 'school' ? (
                    <>
                      <Text style={styles.weeklyHint} maxFontSizeMultiplier={1.06}>
                        👁️ 唯讀檢視（左右滑動看週一～
                        {getDisplayDayKeysForTimetable(selectedWeeklyTimetable).length > 5
                          ? '週日'
                          : '週五'}
                        ）
                      </Text>

                      <HorizontalScrollView showsHorizontalScrollIndicator style={styles.gridScrollBox}>
                        <View>
                          {/* 表頭 */}
                          <View style={styles.gridRow}>
                            <View style={[styles.periodHeaderCell, styles.gridHeaderCell]}>
                              <Text style={styles.gridHeaderText} maxFontSizeMultiplier={1.04}>
                                節次
                              </Text>
                            </View>
                            {getDisplayDayKeysForTimetable(selectedWeeklyTimetable).map((dayKey) => {
                              const isToday = dayKey === todayDayKey;
                              return (
                                <View
                                  key={dayKey}
                                  style={[
                                    styles.dayHeaderCell,
                                    styles.gridHeaderCell,
                                    isToday && styles.gridHeaderCellToday,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.gridHeaderText,
                                      isToday && styles.gridHeaderTextToday,
                                    ]}
                                    maxFontSizeMultiplier={1.04}
                                  >
                                    {TIMETABLE_DAY_LABELS[dayKey]}
                                    {isToday ? '·今' : ''}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>

                          {/* 各節次列（純瀏覽） */}
                          {(selectedWeeklyTimetable.periods || []).map((period) => (
                            <View key={period.key} style={styles.gridRow}>
                              <View style={styles.periodHeaderCell}>
                                <Text
                                  style={styles.periodLabelText}
                                  maxFontSizeMultiplier={1.04}
                                  numberOfLines={1}
                                  adjustsFontSizeToFit
                                  minimumFontScale={0.78}
                                >
                                  {period.label}
                                </Text>
                                <Text style={styles.periodTimeText} maxFontSizeMultiplier={1.0}>
                                  {period.startTime}
                                </Text>
                              </View>
                              {getDisplayDayKeysForTimetable(selectedWeeklyTimetable).map(
                                (dayKey) => {
                                  const cell = selectedWeeklyTimetable.school_grid?.[dayKey]?.[period.key];
                                  const isToday = dayKey === todayDayKey;
                                  const subMeta = [cell?.teacher, cell?.room]
                                    .filter(Boolean)
                                    .join(' · ');
                                  return (
                                    <View
                                      key={`${dayKey}-${period.key}`}
                                      style={[
                                        styles.subjectCell,
                                        isToday && styles.subjectCellToday,
                                        cell?.subject && styles.subjectCellFilled,
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          styles.subjectCellText,
                                          !cell?.subject && styles.subjectCellEmptyText,
                                        ]}
                                        maxFontSizeMultiplier={1.06}
                                        numberOfLines={2}
                                      >
                                        {cell?.subject || '—'}
                                      </Text>
                                      {subMeta ? (
                                        <Text
                                          style={styles.subjectCellSubText}
                                          maxFontSizeMultiplier={1.0}
                                          numberOfLines={1}
                                        >
                                          {subMeta}
                                        </Text>
                                      ) : null}
                                    </View>
                                  );
                                }
                              )}
                            </View>
                          ))}
                        </View>
                      </HorizontalScrollView>

                      {/* 放學後與週末固定行程 */}
                      <View style={styles.weeklySectionBlock}>
                        <Text style={styles.weeklySectionTitle} maxFontSizeMultiplier={1.1}>
                          🌙 放學後與週末行程 ({selectedWeeklyTimetable.after_school_events.length})
                        </Text>
                        {selectedWeeklyTimetable.after_school_events.length === 0 ? (
                          <Text style={styles.weeklyEmptyNote} maxFontSizeMultiplier={1.06}>
                            目前尚未安排課後補習或週末才藝行程。
                          </Text>
                        ) : (
                          TIMETABLE_DAY_KEYS.map((dayKey) => {
                            const dayEvs = (selectedWeeklyTimetable.after_school_events || [])
                              .filter((ev) => ev.day === dayKey)
                              .sort((a, b) => a.startTime.localeCompare(b.startTime));
                            if (dayEvs.length === 0) return null;
                            return (
                              <View key={dayKey} style={styles.weeklyDayGroup}>
                                <Text style={styles.weeklyDayLabel} maxFontSizeMultiplier={1.06}>
                                  {TIMETABLE_DAY_LABELS[dayKey]}
                                </Text>
                                {dayEvs.map((ev) => (
                                  <View key={ev.id} style={styles.weeklyEventRow}>
                                    <Text
                                      style={styles.weeklyEventTime}
                                      maxFontSizeMultiplier={1.06}
                                      numberOfLines={1}
                                    >
                                      {ev.startTime}
                                      {ev.endTime ? `~${ev.endTime}` : ''}
                                    </Text>
                                    <Text
                                      style={styles.weeklyEventTitle}
                                      maxFontSizeMultiplier={1.08}
                                      numberOfLines={1}
                                    >
                                      {ev.title}
                                      {ev.location ? ` · ${ev.location}` : ''}
                                    </Text>
                                    <Text style={styles.weeklyEventPickup} maxFontSizeMultiplier={1.04}>
                                      {ev.pickupMode === 'member' && ev.pickupMemberId
                                        ? `🚗 ${getMemberShortLabel(ev.pickupMemberId).replace(/^[^\s]+\s*/, '')}`
                                        : ev.pickupMode === 'self'
                                        ? '🚌 自返'
                                        : ''}
                                    </Text>
                                  </View>
                                ))}
                              </View>
                            );
                          })
                        )}
                      </View>
                    </>
                  ) : (
                    /* 純時段模式（大人固定排程唯讀） */
                    <View style={styles.weeklySectionBlock}>
                      <Text style={styles.weeklySectionTitle} maxFontSizeMultiplier={1.1}>
                        🗓️ 每週固定時段排程 ({selectedWeeklyTimetable.after_school_events.length})
                      </Text>
                      {TIMETABLE_DAY_KEYS.map((dayKey) => {
                        const dayEvs = (selectedWeeklyTimetable.after_school_events || [])
                          .filter((ev) => ev.day === dayKey)
                          .sort((a, b) => a.startTime.localeCompare(b.startTime));
                        if (dayEvs.length === 0) return null;
                        return (
                          <View key={dayKey} style={styles.scheduleDayCard}>
                            <Text
                              style={[
                                styles.scheduleDayTitle,
                                dayKey === todayDayKey && { color: colors.brand.primaryText },
                              ]}
                              maxFontSizeMultiplier={1.08}
                            >
                              {TIMETABLE_DAY_LABELS[dayKey]}
                              {dayKey === todayDayKey ? '（今天）' : ''}
                            </Text>
                            {dayEvs.map((ev) => (
                              <View key={ev.id} style={styles.weeklyEventRow}>
                                <Text
                                  style={styles.weeklyEventTime}
                                  maxFontSizeMultiplier={1.06}
                                  numberOfLines={1}
                                >
                                  {ev.startTime}
                                  {ev.endTime ? `~${ev.endTime}` : ''}
                                </Text>
                                <Text style={styles.weeklyEventTitle} maxFontSizeMultiplier={1.08}>
                                  {ev.title}
                                  {ev.location ? ` · ${ev.location}` : ''}
                                </Text>
                              </View>
                            ))}
                          </View>
                        );
                      })}
                      {selectedWeeklyTimetable.after_school_events.length === 0 && (
                        <Text style={styles.weeklyEmptyNote} maxFontSizeMultiplier={1.06}>
                          目前尚未排定固定時段，可至「家庭設定 → 課表與固定日程管理」新增。
                        </Text>
                      )}
                    </View>
                  )}
                </ScrollView>
                )
              )}
            </>
          )}
        </View>
      )}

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
        onClose={() => setPosterTimetable(null)}
      />
    </View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.background.canvas,
    },
    subTabBarWrap: {
      backgroundColor: colors.background.card,
      paddingHorizontal: 12,
      paddingTop: 10,
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
    },
    subTabBar: {
      flexDirection: 'row',
      backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
      borderRadius: 12,
      padding: 3,
      gap: 4,
    },
    subTabBtn: {
      flex: 1,
      paddingVertical: 8,
      paddingHorizontal: 6,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
    },
    subTabBtnActive: {
      backgroundColor: colors.background.card,
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? colors.brand.primaryBorder : 'transparent',
      shadowColor: '#000',
      shadowOpacity: isDark ? 0.25 : 0.08,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    subTabInnerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
    },
    subTabText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    subTabTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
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
      backgroundColor: colors.background.card,
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
      gap: 8,
    },
    calModeRow: {
      flexDirection: 'row',
      backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
      borderRadius: 10,
      padding: 2,
      gap: 2,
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
    calFilterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    datePickerToggleBtn: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    datePickerToggleBtnActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
    },
    datePickerToggleText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    datePickerToggleTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    scopeSwitch: {
      flexDirection: 'row',
      backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
      borderRadius: 9,
      padding: 2,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    scopeBtn: {
      paddingHorizontal: 11,
      paddingVertical: 4,
      borderRadius: 7,
    },
    scopeBtnActive: {
      backgroundColor: colors.background.card,
    },
    scopeText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    scopeTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },

    // 迷你月曆（嚴格 7 欄）
    miniCalCard: {
      marginTop: 2,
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
    miniCalRightControls: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    miniCalTodayChip: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    miniCalTodayChipText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.primaryText,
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

    // 成員課表卡片
    memberCard: {
      borderRadius: 14,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      padding: 12,
      gap: 8,
    },
    memberCardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    memberTitleLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
      minWidth: 0,
    },
    memberAvatar: {
      fontSize: 24,
    },
    memberName: {
      fontSize: 14.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    timetableSubTitle: {
      fontSize: 11.5,
      color: colors.text.secondary,
    },
    examBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(251, 191, 36, 0.45)' : '#FCD34D',
      flexShrink: 0,
    },
    examBadgeText: {
      fontSize: 11,
      fontWeight: '800',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    statusPillRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    dismissalPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(20, 184, 166, 0.18)' : '#CCFBF1',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(45, 212, 191, 0.4)' : '#5EEAD4',
    },
    dismissalPillText: {
      fontSize: 12,
      fontWeight: '800',
      color: isDark ? '#5EEAD4' : '#0F766E',
    },
    neutralPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    neutralPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    bringPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    bringPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    schoolStripBox: {
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      padding: 9,
      gap: 6,
    },
    schoolStripHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    schoolStripTitle: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.text.primary,
    },
    schoolStripToggle: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    schoolCompactText: {
      fontSize: 12.5,
      color: colors.text.secondary,
      lineHeight: 18,
    },
    schoolDetailGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    schoolDetailChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: colors.background.card,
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
    timelineSection: {
      gap: 6,
    },
    eventRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingVertical: 7,
      paddingHorizontal: 9,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderLeftWidth: 3,
      borderLeftColor: colors.brand.primary,
    },
    eventRowMyPickup: {
      borderLeftColor: '#14B8A6',
      backgroundColor: isDark ? 'rgba(20, 184, 166, 0.14)' : '#F0FDFA',
    },
    eventTimeCol: {
      width: 52,
      flexShrink: 0,
    },
    eventTimeText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    eventEndTimeText: {
      fontSize: 11,
      color: colors.text.muted,
    },
    eventBodyCol: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    eventTitleText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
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
    },
    pickupBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 7,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    pickupBadgeHighlight: {
      backgroundColor: isDark ? 'rgba(20, 184, 166, 0.25)' : '#CCFBF1',
      borderColor: isDark ? 'rgba(45, 212, 191, 0.5)' : '#5EEAD4',
    },
    pickupBadgeText: {
      fontSize: 11.5,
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
    cardActionRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingTop: 2,
    },
    cardActionChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    cardActionChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.primary,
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
    emptyWeeklyBtnRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 8,
      marginTop: 6,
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
    weeklyControlBar: {
      backgroundColor: colors.background.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
      paddingTop: 8,
      paddingBottom: 8,
      gap: 8,
    },
    weeklySwitcherContent: {
      paddingHorizontal: 12,
      gap: 8,
    },
    weeklyEmptyHintLabel: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    ttPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 16,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    ttPillActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
    },
    ttPillText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    ttPillTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    weeklyToolsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      gap: 8,
    },
    posterToolBtn: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    posterToolBtnText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    weeklyHint: {
      fontSize: 11.5,
      color: colors.text.muted,
    },
    gridScrollBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      backgroundColor: colors.background.card,
    },
    gridRow: {
      flexDirection: 'row',
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
    },
    gridHeaderCell: {
      backgroundColor: colors.background.cardSubtle,
      paddingVertical: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    gridHeaderCellToday: {
      backgroundColor: colors.brand.primarySubtle,
    },
    gridHeaderText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.text.primary,
    },
    gridHeaderTextToday: {
      color: colors.brand.primaryText,
    },
    periodHeaderCell: {
      width: 62,
      paddingVertical: 7,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.background.cardSubtle,
      borderRightWidth: 1,
      borderRightColor: colors.border.default,
    },
    periodLabelText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    periodTimeText: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 1,
    },
    dayHeaderCell: {
      width: 78,
      borderRightWidth: 1,
      borderRightColor: colors.border.default,
    },
    subjectCell: {
      width: 78,
      minHeight: 54,
      paddingHorizontal: 4,
      paddingVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
      borderRightWidth: 1,
      borderRightColor: colors.border.default,
    },
    subjectCellToday: {
      backgroundColor: isDark ? 'rgba(99, 102, 241, 0.12)' : '#F5F3FF',
    },
    subjectCellFilled: {
      backgroundColor: isDark ? 'rgba(148, 163, 184, 0.08)' : '#FAFAFA',
    },
    subjectCellText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
      textAlign: 'center',
    },
    subjectCellEmptyText: {
      color: colors.text.muted,
      fontWeight: '400',
    },
    subjectCellSubText: {
      fontSize: 10,
      color: colors.text.secondary,
      marginTop: 2,
      textAlign: 'center',
    },
    weeklySectionBlock: {
      borderRadius: 14,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      padding: 12,
      gap: 8,
    },
    weeklySectionTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    weeklyEmptyNote: {
      fontSize: 12.5,
      color: colors.text.muted,
    },
    weeklyDayGroup: {
      gap: 4,
      marginTop: 2,
    },
    weeklyDayLabel: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    weeklyEventRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 6,
      paddingHorizontal: 8,
      borderRadius: 8,
      backgroundColor: colors.background.cardSubtle,
    },
    weeklyEventTime: {
      flexShrink: 0,
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    weeklyEventTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    weeklyEventPickup: {
      fontSize: 11.5,
      fontWeight: '700',
      color: isDark ? '#5EEAD4' : '#0F766E',
    },
    scheduleDayCard: {
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      padding: 9,
      gap: 5,
    },
    scheduleDayTitle: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
  });
