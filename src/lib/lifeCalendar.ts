import { LedgerTimetable, Profile, TimetableDayKey, TimetableDayOverride, Transaction } from '../types/database';
import {
  getEffectiveMemoReminderDate,
  getRecurringMemoScheduleInfo,
  isMemoPinned,
  parseMemoNote,
  decodeMemoMerchantTag,
} from './memo';
import { getRecurringDatesInRange } from './lunar';
import { isGroupOrderMemo } from './groupOrder';
import {
  formatLocalYmd,
  getTimetableDayKeyForDate,
  parseLocalYmd,
  ResolvedAfterSchoolEvent,
  resolveDayScheduleSummary,
  ResolvedDayScheduleSummary,
  TIMETABLE_DAY_SHORT_LABELS,
} from './timetable';

export type LifeCalendarScope = 'all' | 'mine';
export type LifeCalendarMemberFilter = 'all' | string;

export interface CalendarAllDayExamCountdown {
  key: string;
  timetableId: string;
  memberId: string;
  memberName: string;
  memberAvatar: string;
  title: string;
  daysRemaining: number;
}

export interface CalendarAllDayBringItem {
  key: string;
  memberId: string;
  memberName: string;
  memberAvatar: string;
  label: string;
}

export interface CalendarAllDayOverrideItem {
  key: string;
  timetable: LedgerTimetable;
  override: TimetableDayOverride;
  memberId: string;
  memberName: string;
  memberAvatar: string;
}

export interface CalendarSchoolStripItem {
  key: string;
  timetable: LedgerTimetable;
  summary: ResolvedDayScheduleSummary;
  memberId: string;
  memberName: string;
  memberAvatar: string;
}

export interface CalendarTimelineItem {
  key: string;
  kind: 'dismissal' | 'event';
  sortTime: string; // HH:MM（補零成 5 碼供穩定排序）
  startTime: string;
  endTime?: string;
  title: string;
  subtitle?: string;
  location?: string;
  bringItems?: string[];
  pickupDisplayText?: string;
  isPickupByCurrentUser: boolean;
  isOverriddenPickup: boolean;
  needsDinnerFee: boolean;
  isExternalPickupTask: boolean; // 個人視角下因接送任務從他人課表撈入之項目
  timetable: LedgerTimetable;
  summary: ResolvedDayScheduleSummary;
  event?: ResolvedAfterSchoolEvent;
  memberId: string;
  memberName: string;
  memberAvatar: string;
}

export interface CalendarDayTimelineModel {
  examCountdowns: CalendarAllDayExamCountdown[];
  bringItems: CalendarAllDayBringItem[];
  overrides: CalendarAllDayOverrideItem[];
  schoolStrips: CalendarSchoolStripItem[];
  timelineItems: CalendarTimelineItem[];
}

export interface CalendarTodoItem {
  id: string;
  tx: Transaction;
  effectiveYmd: string;
  title: string;
  tagLabel?: string;
  ownerName: string;
  isPersonal: boolean;
  isPinned: boolean;
  isInteractive: boolean;
  isOverdue: boolean;
  isProjectedRecurring?: boolean;
}

export interface CalendarExamItem {
  timetableId: string;
  title: string;
  memberId: string;
  memberName: string;
  memberAvatar: string;
  dateYmd: string;
}

export interface CalendarDaySection {
  dateYmd: string;
  dayKey: TimetableDayKey;
  dayLabel: string;
  shortDateLabel: string;
  relativeLabel: string;
  diffDays: number;
  todos: CalendarTodoItem[];
  timetableSummaries: ResolvedDayScheduleSummary[];
  examsOnDate: CalendarExamItem[];
  hasAnyOverride: boolean;
}

export interface LifeCalendarOverview {
  todayYmd: string;
  tomorrowYmd: string;
  overdueTodos: CalendarTodoItem[];
  nearDaySections: CalendarDaySection[];
  futureSections: CalendarDaySection[];
  eventDotDateSet: Set<string>;
}

const VALID_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function getLocalMidnight(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function addLocalDays(baseDate: Date, offsetDays: number): Date {
  return new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + offsetDays,
    0,
    0,
    0,
    0
  );
}

function diffLocalDays(targetDate: Date, baseDate: Date): number {
  const targetMid = getLocalMidnight(targetDate).getTime();
  const baseMid = getLocalMidnight(baseDate).getTime();
  return Math.round((targetMid - baseMid) / 86400000);
}

function formatShortDateLabel(dateYmd: string): string {
  if (!VALID_YMD_REGEX.test(dateYmd)) return dateYmd;
  return `${dateYmd.slice(5, 7)}/${dateYmd.slice(8, 10)}`;
}

function formatRelativeDayLabel(diffDays: number): string {
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '明天';
  if (diffDays === 2) return '後天';
  if (diffDays === -1) return '昨天';
  if (diffDays > 2) return `${diffDays} 天後`;
  return `逾期 ${Math.abs(diffDays)} 天`;
}

function resolveMemberShortDisplay(
  members: Profile[],
  memberId?: string | null
): { name: string; avatar: string } {
  if (!memberId) return { name: '家庭', avatar: '🏠' };
  const found = members.find((m) => m.id === memberId);
  const rawName = (found?.custom_name || found?.display_name || '家人').trim() || '家人';
  const cleanName = rawName.replace(/\s*\(.*?\)\s*/g, '').trim() || rawName;
  const avatar = (found?.custom_avatar || found?.avatar_url || '👤').trim() || '👤';
  return { name: cleanName, avatar };
}

export function resolveEffectiveMemberFilter(
  scope: LifeCalendarScope,
  memberFilter?: LifeCalendarMemberFilter,
  currentUserId?: string | null
): string | null {
  if (memberFilter === 'all') return null;
  if (memberFilter && memberFilter.trim()) return memberFilter;
  if (scope === 'mine' && currentUserId) return currentUserId;
  return null;
}

function doesTxBelongToMember(
  tx: Pick<Transaction, 'paid_by' | 'creator_id'>,
  memberId: string
): boolean {
  if (tx.paid_by) {
    return tx.paid_by === memberId;
  }
  return Boolean(tx.creator_id && tx.creator_id === memberId);
}

export function doesMemoMatchScope(
  tx: Pick<Transaction, 'reminder_target' | 'paid_by' | 'creator_id'>,
  scope: LifeCalendarScope,
  currentUserId?: string | null,
  memberFilter?: LifeCalendarMemberFilter
): boolean {
  const targetMemberId = resolveEffectiveMemberFilter(scope, memberFilter, currentUserId);
  if (targetMemberId === null) {
    // 全家視角（規則 A）：別人的個人專屬待辦隱藏，保留全家待辦與自己的個人待辦
    if (tx.reminder_target === 'personal' && currentUserId) {
      return doesTxBelongToMember(tx, currentUserId);
    }
    return true;
  }
  // 指定成員視角（規則 A）：顯示歸屬該成員的所有待辦（含全家與個人）
  return doesTxBelongToMember(tx, targetMemberId);
}

function doesTimetableMatchMemberFilter(
  timetable: LedgerTimetable,
  summary: ResolvedDayScheduleSummary,
  targetMemberId: string | null
): boolean {
  if (targetMemberId === null) return true;
  if (timetable.member_id === targetMemberId) return true;
  return summary.events.some((ev) => ev.pickupMemberId === targetMemberId);
}

function normalizeTimeKey(rawTime?: string): string {
  if (!rawTime) return '99:99';
  const match = rawTime.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '99:99';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function normalizeBringItems(items?: string[]): string[] | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const cleaned = items.map((s) => (s || '').trim()).filter(Boolean);
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : undefined;
}

/**
 * 將單日行事曆區塊轉換為路線 B「上全天提醒帶 ＋ 下統一時間軸」顯示模型
 */
export function buildDayTimelineModel(
  section: CalendarDaySection,
  options?: {
    targetMemberId?: string | null;
    isFutureCompact?: boolean;
  }
): CalendarDayTimelineModel {
  const targetMemberId = options?.targetMemberId ?? null;
  const isFutureCompact = Boolean(options?.isFutureCompact);

  const examCountdowns: CalendarAllDayExamCountdown[] = [];
  const bringItems: CalendarAllDayBringItem[] = [];
  const overrides: CalendarAllDayOverrideItem[] = [];
  const schoolStrips: CalendarSchoolStripItem[] = [];
  const timelineItems: CalendarTimelineItem[] = [];

  const seenExamTimetables = new Set<string>();
  const seenBringKeys = new Set<string>();

  section.timetableSummaries.forEach((sum) => {
    const cleanMemberName = sum.memberName.replace(/\s*\(.*?\)\s*/g, '').trim() || sum.memberName;
    const isExternalPickupOnly = Boolean(
      targetMemberId && sum.timetable.member_id !== targetMemberId
    );

    if (isExternalPickupOnly) {
      if (!isFutureCompact) {
        sum.events
          .filter((ev) => ev.pickupMemberId === targetMemberId)
          .forEach((ev) => {
            timelineItems.push({
              key: `${section.dateYmd}::ext::${sum.timetable.id}::${ev.id}`,
              kind: 'event',
              sortTime: normalizeTimeKey(ev.startTime),
              startTime: ev.startTime,
              endTime: ev.endTime,
              title: ev.title,
              location: ev.location,
              bringItems: normalizeBringItems(ev.bringItems),
              pickupDisplayText: ev.pickupDisplayText,
              isPickupByCurrentUser: ev.isPickupByCurrentUser,
              isOverriddenPickup: ev.isOverriddenPickup,
              needsDinnerFee: Boolean(ev.needsDinnerFee),
              isExternalPickupTask: true,
              timetable: sum.timetable,
              summary: sum,
              event: ev,
              memberId: sum.timetable.member_id,
              memberName: cleanMemberName,
              memberAvatar: sum.memberAvatar,
            });
          });
      }
      return;
    }

    // 單日臨時異動：近遠期皆顯示
    sum.dayOverrides.forEach((ov) => {
      overrides.push({
        key: `${section.dateYmd}::ov::${sum.timetable.id}::${ov.id}`,
        timetable: sum.timetable,
        override: ov,
        memberId: sum.timetable.member_id,
        memberName: cleanMemberName,
        memberAvatar: sum.memberAvatar,
      });
    });

    if (isFutureCompact) return;

    if (sum.nearestExam && !seenExamTimetables.has(sum.timetable.id)) {
      seenExamTimetables.add(sum.timetable.id);
      examCountdowns.push({
        key: `${section.dateYmd}::examcd::${sum.timetable.id}`,
        timetableId: sum.timetable.id,
        memberId: sum.timetable.member_id,
        memberName: cleanMemberName,
        memberAvatar: sum.memberAvatar,
        title: sum.nearestExam.title,
        daysRemaining: sum.nearestExam.daysRemaining,
      });
    }

    const allDayBringSource = Array.isArray(sum.generalBringReminders)
      ? sum.generalBringReminders
      : sum.bringReminders;
    allDayBringSource.forEach((rawLabel) => {
      const label = rawLabel.trim();
      if (!label) return;
      const dedupeKey = `${sum.timetable.member_id}::${label}`;
      if (seenBringKeys.has(dedupeKey)) return;
      seenBringKeys.add(dedupeKey);
      bringItems.push({
        key: `${section.dateYmd}::bring::${dedupeKey}`,
        memberId: sum.timetable.member_id,
        memberName: cleanMemberName,
        memberAvatar: sum.memberAvatar,
        label,
      });
    });

    if (sum.timetable.mode === 'school' && sum.schoolClasses.length > 0) {
      schoolStrips.push({
        key: `${section.dateYmd}::${sum.timetable.id}`,
        timetable: sum.timetable,
        summary: sum,
        memberId: sum.timetable.member_id,
        memberName: cleanMemberName,
        memberAvatar: sum.memberAvatar,
      });
    }

    if (sum.timetable.mode === 'school' && sum.dismissalInfo.time) {
      timelineItems.push({
        key: `${section.dateYmd}::dismissal::${sum.timetable.id}`,
        kind: 'dismissal',
        sortTime: normalizeTimeKey(sum.dismissalInfo.time),
        startTime: sum.dismissalInfo.time,
        title: sum.dismissalInfo.label
          ? `放學 · ${sum.dismissalInfo.label}`
          : '放學',
        subtitle: sum.dismissalInfo.source === 'override' ? '單日臨調' : undefined,
        isPickupByCurrentUser: false,
        isOverriddenPickup: sum.dismissalInfo.source === 'override',
        needsDinnerFee: false,
        isExternalPickupTask: false,
        timetable: sum.timetable,
        summary: sum,
        memberId: sum.timetable.member_id,
        memberName: cleanMemberName,
        memberAvatar: sum.memberAvatar,
      });
    }

    sum.events.forEach((ev) => {
      timelineItems.push({
        key: `${section.dateYmd}::ev::${sum.timetable.id}::${ev.id}`,
        kind: 'event',
        sortTime: normalizeTimeKey(ev.startTime),
        startTime: ev.startTime,
        endTime: ev.endTime,
        title: ev.title,
        location: ev.location,
        bringItems: normalizeBringItems(ev.bringItems),
        pickupDisplayText: ev.pickupDisplayText,
        isPickupByCurrentUser: ev.isPickupByCurrentUser,
        isOverriddenPickup: ev.isOverriddenPickup,
        needsDinnerFee: Boolean(ev.needsDinnerFee),
        isExternalPickupTask: false,
        timetable: sum.timetable,
        summary: sum,
        event: ev,
        memberId: sum.timetable.member_id,
        memberName: cleanMemberName,
        memberAvatar: sum.memberAvatar,
      });
    });
  });

  timelineItems.sort((a, b) => {
    const timeCmp = a.sortTime.localeCompare(b.sortTime);
    if (timeCmp !== 0) return timeCmp;
    if (a.kind !== b.kind) return a.kind === 'dismissal' ? -1 : 1;
    const nameCmp = a.memberName.localeCompare(b.memberName);
    if (nameCmp !== 0) return nameCmp;
    return a.title.localeCompare(b.title);
  });

  return {
    examCountdowns,
    bringItems,
    overrides,
    schoolStrips,
    timelineItems,
  };
}

/**
 * 解析單筆待辦在行事曆上的有效提醒日期 (YYYY-MM-DD)；
 * 僅回傳未完成之 memo 且符合 scope / memberFilter 條件者。
 */
export function resolveTodoEffectiveYmd(
  tx: Transaction,
  options?: {
    scope?: LifeCalendarScope;
    memberFilter?: LifeCalendarMemberFilter;
    currentUserId?: string | null;
    referenceDate?: Date;
  }
): string | null {
  if (!tx || tx.type !== 'memo' || tx.is_settled) return null;
  const scope = options?.scope || 'all';
  if (!doesMemoMatchScope(tx, scope, options?.currentUserId, options?.memberFilter)) return null;
  const eff = getEffectiveMemoReminderDate(tx, options?.referenceDate);
  if (!eff || !VALID_YMD_REGEX.test(eff)) return null;
  return eff;
}

const GENERIC_MEMO_TITLES = new Set(['生活備忘', '生活記事', '日常備忘', '備忘記事']);

function extractFirstReadableMemoLine(text?: string): string {
  if (!text) return '';
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const cleaned = rawLine
      .replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX✓✔]\]|[☐☑✅])?\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) return cleaned;
  }
  return '';
}

function buildCalendarTodoItem(
  tx: Transaction,
  effectiveYmd: string,
  todayYmd: string,
  members: Profile[],
  isProjectedRecurring = false
): CalendarTodoItem {
  const parsed = parseMemoNote(tx.note, tx.category?.name, tx.category?.icon);
  const firstBodyLine = extractFirstReadableMemoLine(parsed.cleanContent);
  const parsedTitle = (parsed.title || '').replace(/\s+/g, ' ').trim();
  const displayTitle = firstBodyLine || parsedTitle || '未命名待辦事項';
  const owner = resolveMemberShortDisplay(members, tx.paid_by || tx.creator_id);
  const isPersonal = tx.reminder_target === 'personal';
  const isInteractive = isGroupOrderMemo(tx.category?.name, tx.note);

  let tagLabel: string | undefined;
  if (parsedTitle && parsedTitle !== displayTitle && !GENERIC_MEMO_TITLES.has(parsedTitle)) {
    tagLabel = parsed.rawTag ? `${parsed.icon ? `${parsed.icon} ` : ''}${parsedTitle}`.trim() : parsedTitle;
  }

  return {
    id: isProjectedRecurring ? `${tx.id}__proj_${effectiveYmd}` : tx.id,
    tx,
    effectiveYmd,
    title: displayTitle,
    tagLabel,
    ownerName: isPersonal ? owner.name : '全家',
    isPersonal,
    isPinned: isMemoPinned(tx),
    isInteractive,
    isOverdue: !isProjectedRecurring && effectiveYmd < todayYmd,
    isProjectedRecurring,
  };
}

function sortCalendarTodoItems(a: CalendarTodoItem, b: CalendarTodoItem): number {
  if (a.effectiveYmd !== b.effectiveYmd) {
    return a.effectiveYmd.localeCompare(b.effectiveYmd);
  }
  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
  if (a.isInteractive !== b.isInteractive) return a.isInteractive ? -1 : 1;
  return (a.tx.transacted_at || '').localeCompare(b.tx.transacted_at || '');
}

function collectExamsByDate(
  activeTimetables: LedgerTimetable[],
  members: Profile[],
  targetMemberId: string | null
): Map<string, CalendarExamItem[]> {
  const map = new Map<string, CalendarExamItem[]>();
  activeTimetables.forEach((tt) => {
    if (targetMemberId !== null && tt.member_id !== targetMemberId) {
      return;
    }
    const memberInfo = resolveMemberShortDisplay(members, tt.member_id);
    (tt.exam_countdowns || []).forEach((ex) => {
      if (!ex?.date || !VALID_YMD_REGEX.test(ex.date) || !ex.title?.trim()) return;
      const list = map.get(ex.date) || [];
      list.push({
        timetableId: tt.id,
        title: ex.title.trim(),
        memberId: tt.member_id,
        memberName: memberInfo.name,
        memberAvatar: memberInfo.avatar,
        dateYmd: ex.date,
      });
      map.set(ex.date, list);
    });
  });
  return map;
}

/**
 * 建構單一指定日期的行事曆區塊（供今天／明天／迷你月曆任意一天使用）
 */
export function buildSingleDayCalendarSection(params: {
  dateYmd: string;
  transactions: Transaction[];
  timetables: LedgerTimetable[];
  members: Profile[];
  currentUser?: Profile | null;
  scope?: LifeCalendarScope;
  memberFilter?: LifeCalendarMemberFilter;
  now?: Date;
}): CalendarDaySection {
  const { dateYmd, transactions, timetables, members, currentUser, memberFilter } = params;
  const scope: LifeCalendarScope = params.scope || 'all';
  const targetMemberId = resolveEffectiveMemberFilter(scope, memberFilter, currentUser?.id);
  const now = params.now || new Date();
  const todayMid = getLocalMidnight(now);
  const todayYmd = formatLocalYmd(todayMid);
  const targetDate = parseLocalYmd(dateYmd) || todayMid;
  const safeYmd = formatLocalYmd(targetDate);
  const dayKey = getTimetableDayKeyForDate(targetDate);
  const diffDays = diffLocalDays(targetDate, todayMid);

  const activeTimetables = timetables.filter((t) => !t.is_archived);
  const examsByDate = collectExamsByDate(activeTimetables, members, targetMemberId);

  const todos: CalendarTodoItem[] = [];
  transactions.forEach((tx) => {
    const effYmd = resolveTodoEffectiveYmd(tx, {
      scope,
      memberFilter,
      currentUserId: currentUser?.id,
      referenceDate: now,
    });
    if (!effYmd) return;
    if (effYmd === safeYmd) {
      todos.push(buildCalendarTodoItem(tx, effYmd, todayYmd, members));
      return;
    }
    if (safeYmd > todayYmd) {
      const recInfo = getRecurringMemoScheduleInfo(tx, now);
      if (recInfo) {
        const decoded = decodeMemoMerchantTag(tx.merchant);
        const rawDate = tx.reminder_date || decoded.reminderDate;
        const rep = tx.reminder_repeat || decoded.reminderRepeat;
        const cal = tx.reminder_calendar || decoded.reminderCalendar || 'solar';
        if (rawDate && rep && rep !== 'once') {
          const matches = getRecurringDatesInRange(rawDate, rep, cal, safeYmd, safeYmd, todayYmd);
          if (matches.includes(safeYmd)) {
            todos.push(buildCalendarTodoItem(tx, safeYmd, todayYmd, members, true));
          }
        }
      }
    }
  });
  todos.sort(sortCalendarTodoItems);

  const timetableSummaries: ResolvedDayScheduleSummary[] = [];
  activeTimetables.forEach((tt) => {
    const sum = resolveDayScheduleSummary(tt, targetDate, members, currentUser?.id);
    if (!doesTimetableMatchMemberFilter(tt, sum, targetMemberId)) return;
    const hasContent =
      sum.schoolClasses.length > 0 ||
      sum.events.length > 0 ||
      sum.dayOverrides.length > 0;
    if (hasContent) {
      timetableSummaries.push(sum);
    }
  });

  const hasAnyOverride = timetableSummaries.some((s) => s.dayOverrides.length > 0);

  return {
    dateYmd: safeYmd,
    dayKey,
    dayLabel: TIMETABLE_DAY_SHORT_LABELS[dayKey],
    shortDateLabel: formatShortDateLabel(safeYmd),
    relativeLabel: formatRelativeDayLabel(diffDays),
    diffDays,
    todos,
    timetableSummaries,
    examsOnDate: examsByDate.get(safeYmd) || [],
    hasAnyOverride,
  };
}

/**
 * 聚合「生活 → 行事曆」完整資料：
 * - overdueTodos：所有逾期未完成待辦
 * - nearDaySections：今天起近 N 天（預設 7 天）完整課表＋待辦
 * - futureSections：近 N 天之後的所有有日期未來待辦／段考／單日異動（無天數上限）
 * - eventDotDateSet：給迷你月曆打色點之日期集合
 */
export function buildLifeCalendarData(params: {
  transactions: Transaction[];
  timetables: LedgerTimetable[];
  members: Profile[];
  currentUser?: Profile | null;
  scope?: LifeCalendarScope;
  memberFilter?: LifeCalendarMemberFilter;
  now?: Date;
  nearDays?: number;
}): LifeCalendarOverview {
  const { transactions, timetables, members, currentUser, memberFilter } = params;
  const scope: LifeCalendarScope = params.scope || 'all';
  const targetMemberId = resolveEffectiveMemberFilter(scope, memberFilter, currentUser?.id);
  const now = params.now || new Date();
  const nearDays = Math.max(1, params.nearDays ?? 7);
  const todayMid = getLocalMidnight(now);
  const todayYmd = formatLocalYmd(todayMid);
  const tomorrowYmd = formatLocalYmd(addLocalDays(todayMid, 1));
  const nearEndYmd = formatLocalYmd(addLocalDays(todayMid, nearDays - 1));

  const activeTimetables = timetables.filter((t) => !t.is_archived);
  const eventDotDateSet = new Set<string>();

  const overdueTodos: CalendarTodoItem[] = [];
  const todosByDate = new Map<string, CalendarTodoItem[]>();

  const projectionEndYmd = formatLocalYmd(addLocalDays(todayMid, 90));
  transactions.forEach((tx) => {
    const effYmd = resolveTodoEffectiveYmd(tx, {
      scope,
      memberFilter,
      currentUserId: currentUser?.id,
      referenceDate: now,
    });
    if (!effYmd) return;
    eventDotDateSet.add(effYmd);
    const item = buildCalendarTodoItem(tx, effYmd, todayYmd, members);
    if (effYmd < todayYmd) {
      overdueTodos.push(item);
    } else {
      const list = todosByDate.get(effYmd) || [];
      list.push(item);
      todosByDate.set(effYmd, list);
    }

    // 進行中週期記事：於月曆預標未來 90 天內（最多 6 期）的週期提醒日
    const recInfo = getRecurringMemoScheduleInfo(tx, now);
    if (recInfo) {
      const decoded = decodeMemoMerchantTag(tx.merchant);
      const rawDate = tx.reminder_date || decoded.reminderDate;
      const rep = tx.reminder_repeat || decoded.reminderRepeat;
      const cal = tx.reminder_calendar || decoded.reminderCalendar || 'solar';
      if (rawDate && rep && rep !== 'once') {
        const rangeDates = getRecurringDatesInRange(
          rawDate,
          rep,
          cal,
          todayYmd,
          projectionEndYmd,
          todayYmd
        ).filter((ymd) => ymd !== effYmd && ymd >= todayYmd).slice(0, 6);
        rangeDates.forEach((ymd) => {
          eventDotDateSet.add(ymd);
          const list = todosByDate.get(ymd) || [];
          list.push(buildCalendarTodoItem(tx, ymd, todayYmd, members, true));
          todosByDate.set(ymd, list);
        });
      }
    }
  });
  overdueTodos.sort(sortCalendarTodoItems);
  todosByDate.forEach((list) => list.sort(sortCalendarTodoItems));

  const examsByDate = collectExamsByDate(activeTimetables, members, targetMemberId);
  examsByDate.forEach((_list, ymd) => {
    eventDotDateSet.add(ymd);
  });

  const overrideDates = new Set<string>();
  activeTimetables.forEach((tt) => {
    if (targetMemberId !== null && tt.member_id !== targetMemberId) {
      return;
    }
    (tt.day_overrides || []).forEach((ov) => {
      if (ov?.date && VALID_YMD_REGEX.test(ov.date)) {
        eventDotDateSet.add(ov.date);
        overrideDates.add(ov.date);
      }
    });
  });

  // 近 N 天完整日程
  const nearDaySections: CalendarDaySection[] = [];
  for (let i = 0; i < nearDays; i += 1) {
    const dt = addLocalDays(todayMid, i);
    const ymd = formatLocalYmd(dt);
    const dayKey = getTimetableDayKeyForDate(dt);
    const summaries: ResolvedDayScheduleSummary[] = [];

    activeTimetables.forEach((tt) => {
      const sum = resolveDayScheduleSummary(tt, dt, members, currentUser?.id);
      if (!doesTimetableMatchMemberFilter(tt, sum, targetMemberId)) return;
      const hasContent =
        sum.schoolClasses.length > 0 ||
        sum.events.length > 0 ||
        sum.dayOverrides.length > 0;
      if (hasContent) {
        summaries.push(sum);
      }
    });

    nearDaySections.push({
      dateYmd: ymd,
      dayKey,
      dayLabel: TIMETABLE_DAY_SHORT_LABELS[dayKey],
      shortDateLabel: formatShortDateLabel(ymd),
      relativeLabel: formatRelativeDayLabel(i),
      diffDays: i,
      todos: todosByDate.get(ymd) || [],
      timetableSummaries: summaries,
      examsOnDate: examsByDate.get(ymd) || [],
      hasAnyOverride: summaries.some((s) => s.dayOverrides.length > 0),
    });
  }

  // 第 N 天之後的所有有日期未來事項（無天數上限，不重複展開固定週課表）
  const futureDateSet = new Set<string>();
  todosByDate.forEach((_list, ymd) => {
    if (ymd > nearEndYmd) futureDateSet.add(ymd);
  });
  examsByDate.forEach((_list, ymd) => {
    if (ymd > nearEndYmd) futureDateSet.add(ymd);
  });
  overrideDates.forEach((ymd) => {
    if (ymd > nearEndYmd) futureDateSet.add(ymd);
  });

  const sortedFutureDates = Array.from(futureDateSet).sort((a, b) => a.localeCompare(b));
  const futureSections: CalendarDaySection[] = sortedFutureDates.map((ymd) => {
    const dt = parseLocalYmd(ymd) || todayMid;
    const dayKey = getTimetableDayKeyForDate(dt);
    const diffDays = diffLocalDays(dt, todayMid);

    // 未來遠期區塊僅保留含「當日臨時異動」的課表摘要，避免固定課表無限洗版
    const overrideSummaries: ResolvedDayScheduleSummary[] = [];
    if (overrideDates.has(ymd)) {
      activeTimetables.forEach((tt) => {
        if (targetMemberId !== null && tt.member_id !== targetMemberId) return;
        const hasOv = (tt.day_overrides || []).some((ov) => ov.date === ymd);
        if (!hasOv) return;
        const sum = resolveDayScheduleSummary(tt, dt, members, currentUser?.id);
        overrideSummaries.push(sum);
      });
    }

    return {
      dateYmd: ymd,
      dayKey,
      dayLabel: TIMETABLE_DAY_SHORT_LABELS[dayKey],
      shortDateLabel: formatShortDateLabel(ymd),
      relativeLabel: formatRelativeDayLabel(diffDays),
      diffDays,
      todos: todosByDate.get(ymd) || [],
      timetableSummaries: overrideSummaries,
      examsOnDate: examsByDate.get(ymd) || [],
      hasAnyOverride: overrideSummaries.length > 0,
    };
  });

  return {
    todayYmd,
    tomorrowYmd,
    overdueTodos,
    nearDaySections,
    futureSections,
    eventDotDateSet,
  };
}

/**
 * 產出嚴格固定 7 欄（週日～週六）的迷你月曆週矩陣，避免窄螢幕或大字下每列錯位
 */
export function buildMiniCalendarMatrix(
  year: number,
  monthIndex0: number
): (string | null)[][] {
  const firstDay = new Date(year, monthIndex0, 1);
  const startWeekday = firstDay.getDay(); // 0=週日 ~ 6=週六
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();

  const weeks: (string | null)[][] = [];
  let currentWeek: (string | null)[] = new Array(startWeekday).fill(null);

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dt = new Date(year, monthIndex0, day);
    currentWeek.push(formatLocalYmd(dt));
    if (currentWeek.length === 7) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
  }

  if (currentWeek.length > 0) {
    while (currentWeek.length < 7) {
      currentWeek.push(null);
    }
    weeks.push(currentWeek);
  }

  return weeks;
}

/**
 * 計算底部「生活」頁籤紅點數量（未完成之今日/逾期待辦或進行中互動開團/投票）
 */
export function computeLifeTabBadgeCount(
  transactions: Transaction[],
  currentUserId?: string | null,
  referenceDate: Date = new Date()
): number {
  const todayYmd = formatLocalYmd(referenceDate);
  let count = 0;

  transactions.forEach((tx) => {
    if (tx.type !== 'memo' || tx.is_settled) return;
    if (tx.reminder_target === 'personal') {
      const ownerId = tx.paid_by || tx.creator_id;
      if (currentUserId && ownerId && ownerId !== currentUserId) return;
    }
    const isInteractive = isGroupOrderMemo(tx.category?.name, tx.note);
    const effYmd = getEffectiveMemoReminderDate(tx, referenceDate);
    if (isInteractive || (effYmd && effYmd <= todayYmd)) {
      count += 1;
    }
  });

  return count;
}

/**
 * 依視角篩選週課表分頁顯示之啟用課表（排除已封存課表）：
 * - 'all' 或未指定目前使用者：回傳全部啟用課表
 * - 'mine'：僅回傳屬於目前使用者的啟用課表
 */
export function filterWeeklyTimetablesByScope(
  timetables: LedgerTimetable[],
  scope: LifeCalendarScope,
  currentUserId?: string | null
): LedgerTimetable[] {
  const active = timetables.filter((t) => !t.is_archived);
  if (scope === 'all' || !currentUserId) return active;
  return active.filter((t) => t.member_id === currentUserId);
}
