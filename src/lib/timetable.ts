import {
  LedgerTimetable,
  Profile,
  TimetableAfterSchoolEvent,
  TimetableDayKey,
  TimetableDayOverride,
  TimetableExamCountdown,
  TimetableMode,
  TimetablePeriodSlot,
  TimetablePreset,
  TimetableSchoolCell,
  TimetableSubjectRule,
} from '../types/database';
import { generateUUID, isValidUUID } from './uuid';

export const TIMETABLE_DAY_KEYS: TimetableDayKey[] = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
];

export const TIMETABLE_WEEKDAY_KEYS: TimetableDayKey[] = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
];

export const TIMETABLE_DAY_LABELS: Record<TimetableDayKey, string> = {
  mon: '週一',
  tue: '週二',
  wed: '週三',
  thu: '週四',
  fri: '週五',
  sat: '週六',
  sun: '週日',
};

export const TIMETABLE_DAY_SHORT_LABELS: Record<TimetableDayKey, string> = {
  mon: '一',
  tue: '二',
  wed: '三',
  thu: '四',
  fri: '五',
  sat: '六',
  sun: '日',
};

export const TIMETABLE_PRESET_META: Record<
  TimetablePreset,
  { label: string; mode: TimetableMode; description: string }
> = {
  junior_high: {
    label: '🏫 國中課表',
    mode: 'school',
    description: '早自習 ＋ 第 1~7 節 ＋ 第 8 節輔導課 ＋ 放學補習/晚自習',
  },
  high_school: {
    label: '🎓 高中課表',
    mode: 'school',
    description: '早自習 ＋ 第 1~8 節 ＋ 第 9 節選修 ＋ 晚自習/補習',
  },
  elementary: {
    label: '🎒 國小課表',
    mode: 'school',
    description: '第 1~7 節（支援半天/全天）＋ 安親班與才藝課',
  },
  university: {
    label: '🏛️ 大學課表',
    mode: 'school',
    description: '第 1~10 節彈性空堂 ＋ 教室/社團排程',
  },
  adult_schedule: {
    label: '🗓️ 純時段運動／進修',
    mode: 'schedule',
    description: '適合家長健身、羽球、瑜珈、進修課或寒暑假營隊',
  },
};

export const COMMON_SCHOOL_SUBJECTS = [
  '國文',
  '英文',
  '數學',
  '理化',
  '自然',
  '生物',
  '歷史',
  '地理',
  '公民',
  '體育',
  '音樂',
  '美術',
  '資訊',
  '輔導',
  '自習',
  '社團',
  '班會',
  '童軍',
  '家政',
];

export const DEFAULT_SUBJECT_RULES: TimetableSubjectRule[] = [
  { id: 'rule-pe', keyword: '體育|運動', badge: '👕 穿運動服', isOutfit: true },
  { id: 'rule-swim', keyword: '游泳', badge: '🏊 帶泳具', isOutfit: true },
  { id: 'rule-music', keyword: '音樂|直笛', badge: '🪈 帶樂器/直笛' },
  { id: 'rule-art', keyword: '美勞|美術|視覺藝術', badge: '✂️ 帶美勞用具' },
  { id: 'rule-lab', keyword: '實驗|理化|自然', badge: '🧪 帶實驗本' },
  { id: 'rule-scout', keyword: '童軍|家政', badge: '🎒 帶實作材料' },
];

export function buildDefaultSubjectRulesForPreset(preset: TimetablePreset): TimetableSubjectRule[] {
  switch (preset) {
    case 'adult_schedule':
      return [];
    case 'elementary':
      return [
        { id: 'rule-pe', keyword: '體育|運動', badge: '👕 穿運動服', isOutfit: true },
        { id: 'rule-swim', keyword: '游泳', badge: '🏊 帶泳具', isOutfit: true },
        { id: 'rule-music', keyword: '音樂|直笛', badge: '🪈 帶直笛/樂器' },
        { id: 'rule-art', keyword: '美勞|美術|視覺藝術', badge: '✂️ 帶美勞用具' },
        { id: 'rule-lab', keyword: '自然|實驗', badge: '🧪 帶實驗本' },
      ];
    case 'high_school':
      return [
        { id: 'rule-pe', keyword: '體育|運動', badge: '👕 穿運動服', isOutfit: true },
        { id: 'rule-swim', keyword: '游泳', badge: '🏊 帶泳具', isOutfit: true },
        { id: 'rule-music', keyword: '音樂', badge: '🎵 帶樂譜/樂器' },
        { id: 'rule-art', keyword: '美術|視覺藝術', badge: '✂️ 帶美術用具' },
        { id: 'rule-lab', keyword: '實驗|物理|化學|生物', badge: '🧪 帶實驗衣/實驗本' },
      ];
    case 'university':
      return [
        { id: 'rule-pe', keyword: '體育|運動', badge: '👕 穿運動服', isOutfit: true },
        { id: 'rule-swim', keyword: '游泳', badge: '🏊 帶泳具', isOutfit: true },
        { id: 'rule-lab', keyword: '實驗', badge: '🧪 帶實驗衣/紀錄本' },
      ];
    case 'junior_high':
    default:
      return DEFAULT_SUBJECT_RULES.map((r) => ({ ...r }));
  }
}

export function areSubjectRuleListsEqual(
  a: TimetableSubjectRule[] = [],
  b: TimetableSubjectRule[] = []
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (item, idx) =>
      item.keyword.trim() === (b[idx]?.keyword || '').trim() &&
      item.badge.trim() === (b[idx]?.badge || '').trim()
  );
}

export function buildPeriodsForPreset(preset: TimetablePreset): TimetablePeriodSlot[] {
  switch (preset) {
    case 'adult_schedule':
      return [];
    case 'elementary':
      return [
        { key: '1', label: '第1節', startTime: '08:40', endTime: '09:20' },
        { key: '2', label: '第2節', startTime: '09:30', endTime: '10:10' },
        { key: '3', label: '第3節', startTime: '10:30', endTime: '11:10' },
        { key: '4', label: '第4節', startTime: '11:20', endTime: '12:00' },
        { key: '5', label: '第5節', startTime: '13:30', endTime: '14:10' },
        { key: '6', label: '第6節', startTime: '14:20', endTime: '15:00' },
        { key: '7', label: '第7節', startTime: '15:10', endTime: '15:50' },
      ];
    case 'high_school':
      return [
        { key: 'early', label: '早自習', startTime: '07:30', endTime: '08:05' },
        { key: '1', label: '第1節', startTime: '08:10', endTime: '09:00' },
        { key: '2', label: '第2節', startTime: '09:10', endTime: '10:00' },
        { key: '3', label: '第3節', startTime: '10:10', endTime: '11:00' },
        { key: '4', label: '第4節', startTime: '11:10', endTime: '12:00' },
        { key: '5', label: '第5節', startTime: '13:10', endTime: '14:00' },
        { key: '6', label: '第6節', startTime: '14:10', endTime: '15:00' },
        { key: '7', label: '第7節', startTime: '15:10', endTime: '16:00' },
        { key: '8', label: '第8節', startTime: '16:10', endTime: '17:00' },
        { key: '9', label: '第9節', startTime: '17:10', endTime: '17:55' },
      ];
    case 'university':
      return [
        { key: '1', label: '第1節', startTime: '08:10', endTime: '09:00' },
        { key: '2', label: '第2節', startTime: '09:10', endTime: '10:00' },
        { key: '3', label: '第3節', startTime: '10:10', endTime: '11:00' },
        { key: '4', label: '第4節', startTime: '11:10', endTime: '12:00' },
        { key: '5', label: '第5節', startTime: '13:10', endTime: '14:00' },
        { key: '6', label: '第6節', startTime: '14:10', endTime: '15:00' },
        { key: '7', label: '第7節', startTime: '15:10', endTime: '16:00' },
        { key: '8', label: '第8節', startTime: '16:10', endTime: '17:00' },
        { key: '9', label: '第9節', startTime: '17:10', endTime: '18:00' },
        { key: '10', label: '第10節', startTime: '18:20', endTime: '19:10' },
      ];
    case 'junior_high':
    default:
      return [
        { key: 'early', label: '早自習', startTime: '07:30', endTime: '08:15' },
        { key: '1', label: '第1節', startTime: '08:20', endTime: '09:05' },
        { key: '2', label: '第2節', startTime: '09:15', endTime: '10:00' },
        { key: '3', label: '第3節', startTime: '10:15', endTime: '11:00' },
        { key: '4', label: '第4節', startTime: '11:10', endTime: '11:55' },
        { key: '5', label: '第5節', startTime: '13:20', endTime: '14:05' },
        { key: '6', label: '第6節', startTime: '14:15', endTime: '15:00' },
        { key: '7', label: '第7節', startTime: '15:15', endTime: '16:00' },
        { key: '8', label: '第8節', startTime: '16:10', endTime: '16:55' },
      ];
  }
}

export function getTimetableDayKeyForDate(date: Date): TimetableDayKey {
  const map: TimetableDayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  return map[date.getDay()] || 'mon';
}

export function formatLocalYmd(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function parseLocalYmd(ymd?: string | null): Date | null {
  if (!ymd || typeof ymd !== 'string') return null;
  const match = ymd.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);
  const dt = new Date(year, month, day, 0, 0, 0, 0);
  if (dt.getFullYear() !== year || dt.getMonth() !== month || dt.getDate() !== day) {
    return null;
  }
  return dt;
}

export function getTargetDisplayDate(now: Date = new Date(), useTomorrow: boolean = false): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  if (useTomorrow) {
    d.setDate(d.getDate() + 1);
  }
  return d;
}

export const TIMETABLE_EVENING_PREVIEW_MINUTES = 19 * 60 + 30;
export const TIMETABLE_PICKUP_GRACE_MINUTES = 30;

export function parseTimeHmToMinutes(raw?: string | null): number | null {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const min = Number(match[2]);
  if (h === 24 && min === 0) return 24 * 60;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function isEveningPreviewTime(now: Date = new Date()): boolean {
  const minutes = now.getHours() * 60 + now.getMinutes();
  return minutes >= TIMETABLE_EVENING_PREVIEW_MINUTES;
}

function resolveScopedTimetables(
  timetables: LedgerTimetable[],
  currentUser?: Profile | null
): {
  active: LedgerTimetable[];
  targetTimetables: LedgerTimetable[];
  isPersonalSchoolScope: boolean;
} {
  const active = (timetables || [])
    .filter((t) => !t.is_archived)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  if (active.length === 0) {
    return { active: [], targetTimetables: [], isPersonalSchoolScope: false };
  }

  const currentUserId = currentUser?.id;
  const isAdmin = currentUser?.role === 'owner' || currentUser?.role === 'admin';
  const myActiveSchoolTimetables = currentUserId
    ? active.filter((t) => t.member_id === currentUserId && t.mode === 'school')
    : [];
  const isPersonalSchoolScope = !isAdmin && myActiveSchoolTimetables.length > 0;
  return {
    active,
    targetTimetables: isPersonalSchoolScope ? myActiveSchoolTimetables : active,
    isPersonalSchoolScope,
  };
}

function hasPendingScheduleForDate(
  summary: ResolvedDayScheduleSummary,
  nowMinutes: number,
  graceMinutes: number = TIMETABLE_PICKUP_GRACE_MINUTES
): boolean {
  const hasPendingEvent = summary.events.some((ev) => {
    const endMin = parseTimeHmToMinutes(ev.endTime || ev.startTime);
    return endMin !== null && nowMinutes < endMin + graceMinutes;
  });
  if (hasPendingEvent) return true;

  const dismissMin = parseTimeHmToMinutes(summary.dismissalInfo.time);
  return dismissMin !== null && nowMinutes < dismissMin + graceMinutes;
}

/**
 * 判斷目前是否應自動切換為「明日課表」預告：
 * 需同時滿足已達晚間預告門檻（19:30），且今日所有行程與放學時間均已超過接送緩衝（預設 30 分鐘）。
 */
export function shouldShowTomorrowTimetable(
  timetables: LedgerTimetable[],
  members: Profile[],
  currentUser?: Profile | null,
  now: Date = new Date(),
  graceMinutes: number = TIMETABLE_PICKUP_GRACE_MINUTES
): boolean {
  if (!isEveningPreviewTime(now)) return false;

  const { targetTimetables } = resolveScopedTimetables(timetables, currentUser);
  if (targetTimetables.length === 0) return true;

  const todayDate = getTargetDisplayDate(now, false);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  for (const tt of targetTimetables) {
    const summary = resolveDayScheduleSummary(tt, todayDate, members, currentUser?.id);
    if (hasPendingScheduleForDate(summary, nowMinutes, graceMinutes)) {
      return false;
    }
  }
  return true;
}

export function createEmptyTimetable(params: {
  ledgerId: string;
  memberId: string;
  title: string;
  preset?: TimetablePreset;
  mode?: TimetableMode;
  sortOrder?: number;
}): LedgerTimetable {
  const preset: TimetablePreset = params.preset || 'junior_high';
  const mode: TimetableMode =
    params.mode || (preset === 'adult_schedule' ? 'schedule' : 'school');
  const nowIso = new Date().toISOString();

  return {
    id: generateUUID(),
    ledger_id: params.ledgerId,
    member_id: params.memberId,
    title: params.title.trim() || (mode === 'schedule' ? '每週運動與進修' : '我的學校課表'),
    mode,
    preset,
    is_archived: false,
    show_weekend: mode === 'schedule',
    sort_order: params.sortOrder ?? 0,
    periods: mode === 'school' ? buildPeriodsForPreset(preset) : [],
    school_grid: {},
    daily_dismissal: {},
    after_school_events: [],
    subject_rules: mode === 'school' ? buildDefaultSubjectRulesForPreset(preset) : [],
    exam_countdowns: [],
    day_overrides: [],
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function cloneTimetableForNewTerm(
  source: LedgerTimetable,
  options: {
    newTitle: string;
    keepAfterSchoolEvents?: boolean;
    clearSchoolGrid?: boolean;
    keepSubjectRules?: boolean;
    memberId?: string;
    sortOrder?: number;
  }
): LedgerTimetable {
  const nowIso = new Date().toISOString();
  const clonedGrid: LedgerTimetable['school_grid'] = {};
  if (!options.clearSchoolGrid && source.school_grid) {
    TIMETABLE_DAY_KEYS.forEach((day) => {
      const col = source.school_grid[day];
      if (!col) return;
      clonedGrid[day] = {};
      Object.entries(col).forEach(([k, cell]) => {
        if (cell && cell.subject) {
          clonedGrid[day]![k] = { ...cell };
        }
      });
    });
  }

  return {
    ...source,
    id: generateUUID(),
    member_id: options.memberId || source.member_id,
    title: options.newTitle.trim() || `${source.title} (新學期)`,
    is_archived: false,
    sort_order: options.sortOrder ?? source.sort_order,
    periods: (source.periods || []).map((p) => ({ ...p })),
    school_grid: clonedGrid,
    daily_dismissal: source.daily_dismissal ? { ...source.daily_dismissal } : {},
    after_school_events:
      options.keepAfterSchoolEvents !== false
        ? (source.after_school_events || []).map((ev) => ({
            ...ev,
            id: generateUUID(),
            bringItems: ev.bringItems ? [...ev.bringItems] : undefined,
          }))
        : [],
    subject_rules:
      options.keepSubjectRules !== false
        ? (source.subject_rules || []).map((r) => ({ ...r }))
        : [],
    exam_countdowns: [],
    day_overrides: [],
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function hasWeekendSchedule(timetable: LedgerTimetable): boolean {
  if (timetable.show_weekend) return true;
  const satHasSchool = Boolean(
    timetable.school_grid?.sat &&
      Object.values(timetable.school_grid.sat).some((c) => Boolean(c?.subject?.trim()))
  );
  const sunHasSchool = Boolean(
    timetable.school_grid?.sun &&
      Object.values(timetable.school_grid.sun).some((c) => Boolean(c?.subject?.trim()))
  );
  if (satHasSchool || sunHasSchool) return true;
  return (timetable.after_school_events || []).some(
    (ev) => ev.day === 'sat' || ev.day === 'sun'
  );
}

export function getDisplayDayKeysForTimetable(timetable: LedgerTimetable): TimetableDayKey[] {
  if (timetable.mode === 'schedule' || hasWeekendSchedule(timetable)) {
    return TIMETABLE_DAY_KEYS;
  }
  return TIMETABLE_WEEKDAY_KEYS;
}

function getRuleKeywords(keyword: string): string[] {
  return keyword
    .split(/[|｜,，、/]+/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * 合併服裝與必帶物品規則並去除重複：
 * 若新規則的任一關鍵字已被既有規則包含，或提醒文字完全重複，即略過不重複加入。
 */
export function mergeUniqueSubjectRules(
  existing: TimetableSubjectRule[] = [],
  incoming: TimetableSubjectRule[] = []
): TimetableSubjectRule[] {
  const result = existing.map((r) => ({ ...r }));
  const seenKeywords = new Set<string>();
  const seenBadges = new Set<string>();

  result.forEach((rule) => {
    getRuleKeywords(rule.keyword || '').forEach((kw) => seenKeywords.add(kw));
    const badge = (rule.badge || '').trim().toLowerCase();
    if (badge) seenBadges.add(badge);
  });

  incoming.forEach((rule) => {
    const rawKeyword = (rule.keyword || '').trim();
    const rawBadge = (rule.badge || '').trim();
    if (!rawKeyword || !rawBadge) return;
    const kws = getRuleKeywords(rawKeyword);
    if (kws.length === 0) return;
    const normalizedBadge = rawBadge.toLowerCase();
    const hasOverlap =
      seenBadges.has(normalizedBadge) || kws.some((kw) => seenKeywords.has(kw));
    if (hasOverlap) return;

    result.push({ ...rule, keyword: rawKeyword, badge: rawBadge });
    kws.forEach((kw) => seenKeywords.add(kw));
    seenBadges.add(normalizedBadge);
  });

  return result;
}

export function matchSubjectRules(
  subjects: string[],
  rules: TimetableSubjectRule[]
): string[] {
  const badges: string[] = [];
  const seen = new Set<string>();
  const normalizedSubjects = subjects.map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (normalizedSubjects.length === 0 || !Array.isArray(rules)) return badges;

  rules.forEach((rule) => {
    const kws = getRuleKeywords(rule.keyword || '');
    if (kws.length === 0 || !rule.badge?.trim()) return;
    const hit = normalizedSubjects.some((subj) => kws.some((kw) => subj.includes(kw)));
    if (hit && !seen.has(rule.badge.trim())) {
      seen.add(rule.badge.trim());
      badges.push(rule.badge.trim());
    }
  });
  return badges;
}

export function getMemberDisplayNameSafe(
  members: Profile[],
  memberId?: string | null
): string | undefined {
  if (!memberId) return undefined;
  const matched = members.find((m) => m.id === memberId);
  if (!matched) return undefined;
  return (matched.custom_name || matched.display_name || '').trim() || undefined;
}

export interface ResolvedSchoolClass {
  periodKey: string;
  periodLabel: string;
  startTime: string;
  endTime: string;
  cell: TimetableSchoolCell;
}

export interface ResolvedAfterSchoolEvent extends TimetableAfterSchoolEvent {
  pickupMemberName?: string;
  pickupDisplayText: string;
  isPickupByCurrentUser: boolean;
  isOverriddenPickup: boolean;
}

export interface ResolvedExamCountdown extends TimetableExamCountdown {
  daysRemaining: number;
}

export interface ResolvedDayScheduleSummary {
  timetable: LedgerTimetable;
  member?: Profile;
  memberName: string;
  memberAvatar: string;
  dayKey: TimetableDayKey;
  dayLabel: string;
  dateYmd: string;
  schoolClasses: ResolvedSchoolClass[];
  dismissalInfo: {
    time?: string;
    label?: string;
    source: 'override' | 'daily' | 'auto' | 'none';
  };
  bringReminders: string[];
  generalBringReminders: string[];
  events: ResolvedAfterSchoolEvent[];
  dayOverrides: TimetableDayOverride[];
  nearestExam: ResolvedExamCountdown | null;
}

export function compareTimeStrings(a?: string, b?: string): number {
  const minA = parseTimeHmToMinutes(a);
  const minB = parseTimeHmToMinutes(b);
  if (minA !== null && minB !== null) {
    return minA - minB;
  }
  if (minA !== null) return -1;
  if (minB !== null) return 1;
  const ta = (a || '99:99').trim();
  const tb = (b || '99:99').trim();
  return ta.localeCompare(tb);
}

export function compareEventTimes(
  a: { startTime?: string; endTime?: string },
  b: { startTime?: string; endTime?: string }
): number {
  const startDiff = compareTimeStrings(a.startTime, b.startTime);
  if (startDiff !== 0) return startDiff;
  return compareTimeStrings(a.endTime, b.endTime);
}

export function resolveNearestExam(
  exams: TimetableExamCountdown[] | undefined,
  baseDate: Date
): ResolvedExamCountdown | null {
  if (!Array.isArray(exams) || exams.length === 0) return null;
  const baseMid = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    0,
    0,
    0,
    0
  ).getTime();

  let best: ResolvedExamCountdown | null = null;
  exams.forEach((ex) => {
    const dt = parseLocalYmd(ex.date);
    if (!dt || !ex.title?.trim()) return;
    const diffDays = Math.round((dt.getTime() - baseMid) / 86400000);
    if (diffDays < 0) return;
    if (!best || diffDays < best.daysRemaining) {
      best = {
        ...ex,
        daysRemaining: diffDays,
      };
    }
  });
  return best;
}

export function resolveDayScheduleSummary(
  timetable: LedgerTimetable,
  date: Date,
  members: Profile[],
  currentUserId?: string | null
): ResolvedDayScheduleSummary {
  const dayKey = getTimetableDayKeyForDate(date);
  const dateYmd = formatLocalYmd(date);
  const member = members.find((m) => m.id === timetable.member_id);
  const memberName =
    (member?.custom_name || member?.display_name || '家庭成員').trim() || '家庭成員';
  const memberAvatar = (member?.custom_avatar || member?.avatar_url || '👤').trim() || '👤';

  const dayOverrides = (timetable.day_overrides || []).filter((ov) => ov.date === dateYmd);

  // 1. 解析學校課表節次
  const dayCells = timetable.school_grid?.[dayKey] || {};
  const schoolClasses: ResolvedSchoolClass[] = [];
  if (timetable.mode === 'school') {
    (timetable.periods || []).forEach((slot) => {
      const cell = dayCells[slot.key];
      if (cell && cell.subject?.trim()) {
        schoolClasses.push({
          periodKey: slot.key,
          periodLabel: slot.label,
          startTime: slot.startTime,
          endTime: slot.endTime,
          cell: {
            ...cell,
            subject: cell.subject.trim(),
          },
        });
      }
    });
  }

  // 2. 放學時間推算：單日覆寫 > 每日設定 > 最後一節自動推算
  let dismissalInfo: ResolvedDayScheduleSummary['dismissalInfo'] = { source: 'none' };
  const overrideDismissal = dayOverrides.find((ov) => ov.dismissalTimeOverride?.trim());
  const dailySetting = timetable.daily_dismissal?.[dayKey];

  if (overrideDismissal?.dismissalTimeOverride?.trim()) {
    dismissalInfo = {
      time: overrideDismissal.dismissalTimeOverride.trim(),
      label: '今日調整',
      source: 'override',
    };
  } else if (dailySetting && (dailySetting.time?.trim() || dailySetting.label?.trim())) {
    dismissalInfo = {
      time: dailySetting.time?.trim(),
      label: dailySetting.label?.trim(),
      source: 'daily',
    };
  } else if (timetable.mode === 'school' && schoolClasses.length > 0) {
    const lastClass = schoolClasses[schoolClasses.length - 1];
    const hasPeriod8 = schoolClasses.some((c) => c.periodKey === '8');
    const hasPeriod9 = schoolClasses.some((c) => c.periodKey === '9');
    const isHalfDay =
      schoolClasses.every((c) => ['early', '1', '2', '3', '4'].includes(c.periodKey)) &&
      schoolClasses.length >= 3;
    dismissalInfo = {
      time: lastClass.endTime,
      label: hasPeriod9
        ? '含第9節'
        : hasPeriod8
        ? '含第8節'
        : isHalfDay
        ? '半天放學'
        : `${schoolClasses.filter((c) => c.periodKey !== 'early').length} 節`,
      source: 'auto',
    };
  }

  // 3. 服裝與必帶提醒（全天規則＝科目規則 ＋ 單日異動；總彙整額外含各課後活動專屬攜帶物）
  const subjects = schoolClasses.map((c) => c.cell.subject);
  const generalBringSet = new Set<string>(matchSubjectRules(subjects, timetable.subject_rules || []));

  const overridePickup = dayOverrides.find((ov) => ov.pickupMemberIdOverride)?.pickupMemberIdOverride;
  dayOverrides.forEach((ov) => {
    (ov.extraBringItems || []).forEach((item) => {
      if (item.trim()) generalBringSet.add(item.trim());
    });
  });

  const bringSet = new Set<string>(generalBringSet);

  // 4. 當日課後行程 / 純時段排程
  const rawEvents = (timetable.after_school_events || [])
    .filter((ev) => ev.day === dayKey)
    .sort(compareEventTimes);

  const events: ResolvedAfterSchoolEvent[] = rawEvents.map((ev) => {
    (ev.bringItems || []).forEach((item) => {
      if (item.trim()) bringSet.add(item.trim());
    });

    const effectivePickupId =
      overridePickup && ev.pickupMode !== 'none' ? overridePickup : ev.pickupMemberId;
    const effectiveMode =
      overridePickup && ev.pickupMode !== 'none' ? 'member' : ev.pickupMode;

    if (effectiveMode === 'member' && effectivePickupId) {
      const rawPickupName = getMemberDisplayNameSafe(members, effectivePickupId) || '家人';
      const pickupName = rawPickupName.replace(/\s*\(.*?\)\s*/g, '').trim() || rawPickupName;
      const isMe = Boolean(currentUserId && effectivePickupId === currentUserId);
      return {
        ...ev,
        pickupMemberId: effectivePickupId,
        pickupMemberName: pickupName,
        pickupDisplayText: isMe ? '🚗 輪到你接' : `🚗 ${pickupName}接`,
        isPickupByCurrentUser: isMe,
        isOverriddenPickup: Boolean(overridePickup && overridePickup !== ev.pickupMemberId),
      };
    }

    if (effectiveMode === 'self') {
      return {
        ...ev,
        pickupDisplayText: '🚌 自行返家',
        isPickupByCurrentUser: false,
        isOverriddenPickup: false,
      };
    }

    return {
      ...ev,
      pickupDisplayText: '',
      isPickupByCurrentUser: false,
      isOverriddenPickup: false,
    };
  });

  return {
    timetable,
    member,
    memberName,
    memberAvatar,
    dayKey,
    dayLabel: TIMETABLE_DAY_LABELS[dayKey],
    dateYmd,
    schoolClasses,
    dismissalInfo,
    bringReminders: Array.from(bringSet),
    generalBringReminders: Array.from(generalBringSet),
    events,
    dayOverrides,
    nearestExam: resolveNearestExam(timetable.exam_countdowns, date),
  };
}

export interface SmartNoticeTimetableSummary {
  isTomorrow: boolean;
  dayLabel: string;
  tickerText: string;
  expandedTitle: string;
  expandedSubtext: string | null;
  trailingBadge: string | null;
}

export function buildSmartNoticeTimetableSummary(
  timetables: LedgerTimetable[],
  members: Profile[],
  currentUser?: Profile | null,
  now: Date = new Date()
): SmartNoticeTimetableSummary | null {
  const { active, targetTimetables, isPersonalSchoolScope } = resolveScopedTimetables(
    timetables,
    currentUser
  );
  if (active.length === 0) return null;

  const isTomorrow = shouldShowTomorrowTimetable(
    timetables,
    members,
    currentUser,
    now,
    TIMETABLE_PICKUP_GRACE_MINUTES
  );
  const targetDate = getTargetDisplayDate(now, isTomorrow);
  const dayLabel = TIMETABLE_DAY_LABELS[getTimetableDayKeyForDate(targetDate)];
  const prefix = isTomorrow ? '明日' : '今日';
  const currentUserId = currentUser?.id;

  const summaries = targetTimetables.map((tt) =>
    resolveDayScheduleSummary(tt, targetDate, members, currentUserId)
  );

  // 挑出有實質內容的成員摘要
  const meaningful = summaries.filter(
    (s) =>
      s.schoolClasses.length > 0 ||
      s.events.length > 0 ||
      s.bringReminders.length > 0 ||
      s.dayOverrides.length > 0
  );

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const isEveningCarryOver = !isTomorrow && isEveningPreviewTime(now);
  const pendingEveningSummaries = isEveningCarryOver
    ? meaningful.filter((s) =>
        hasPendingScheduleForDate(s, nowMinutes, TIMETABLE_PICKUP_GRACE_MINUTES)
      )
    : [];
  const displaySummaries =
    pendingEveningSummaries.length > 0 ? pendingEveningSummaries : meaningful;

  // 目標日無任何課程、課後行程、攜帶提醒或異動時，首頁隱藏課表提醒卡
  if (displaySummaries.length === 0) return null;

  const isEventActiveForNotice = (ev: ResolvedAfterSchoolEvent): boolean => {
    if (isTomorrow) return true;
    const endMin = parseTimeHmToMinutes(ev.endTime || ev.startTime);
    return endMin === null || nowMinutes < endMin + TIMETABLE_PICKUP_GRACE_MINUTES;
  };

  // 計算當前使用者需要接送的次數
  const myPickups = displaySummaries.flatMap((s) =>
    s.events
      .filter((ev) => ev.isPickupByCurrentUser && isEventActiveForNotice(ev))
      .map((ev) => ({
        memberName: s.memberName.replace(/\s*\(.*?\)\s*/g, ''),
        title: ev.title,
        time: ev.endTime || ev.startTime,
      }))
  );

  const compactSegments = displaySummaries.map((s) => {
    const shortName = s.memberName.replace(/\s*\(.*?\)\s*/g, '');
    const parts: string[] = [];
    const upcomingEvents = s.events.filter(isEventActiveForNotice);
    if (s.events.length > 0) {
      const chosenEv =
        upcomingEvents.length > 0 ? upcomingEvents[0] : s.events[s.events.length - 1];
      const pickupTag = chosenEv.isPickupByCurrentUser
        ? '(你接)'
        : chosenEv.pickupMemberName
        ? `(${chosenEv.pickupMemberName.replace(/\s*\(.*?\)\s*/g, '')}接)`
        : '';
      parts.push(`${chosenEv.endTime || chosenEv.startTime} ${chosenEv.title}${pickupTag}`);
    } else if (s.dismissalInfo.time) {
      parts.push(
        `${s.dismissalInfo.time} 放學${s.dismissalInfo.label ? `(${s.dismissalInfo.label})` : ''}`
      );
    } else if (s.dayOverrides.length > 0) {
      parts.push(s.dayOverrides[0].note);
    }
    if (s.bringReminders.length > 0 && !(isEveningCarryOver && upcomingEvents.length > 0)) {
      parts.push(s.bringReminders[0]);
    }

    const body = parts.join(' · ') || '有排程';
    return isPersonalSchoolScope ? body : `${shortName} ${body}`;
  });

  const tickerText = `${prefix}${isTomorrow ? '上學' : '課表'}(${dayLabel})：${compactSegments
    .slice(0, 2)
    .join(' ｜ ')}`;

  const expandedTitle = isPersonalSchoolScope
    ? `${prefix}上學 (${dayLabel})`
    : `${prefix}課表 (${dayLabel})`;

  const expandedSubtext = compactSegments.join(' · ');
  const trailingBadge =
    myPickups.length > 0
      ? `🚗 需接送 ${myPickups.length} 趟`
      : `${displaySummaries.length} 位有行程`;

  return {
    isTomorrow,
    dayLabel,
    tickerText,
    expandedTitle,
    expandedSubtext,
    trailingBadge,
  };
}

function normalizeDayKey(rawDay: unknown): TimetableDayKey | null {
  if (typeof rawDay !== 'string') return null;
  const s = rawDay.trim().toLowerCase();
  if (s === 'mon' || s.includes('一') || s === 'monday' || s === '1') return 'mon';
  if (s === 'tue' || s.includes('二') || s === 'tuesday' || s === '2') return 'tue';
  if (s === 'wed' || s.includes('三') || s === 'wednesday' || s === '3') return 'wed';
  if (s === 'thu' || s.includes('四') || s === 'thursday' || s === '4') return 'thu';
  if (s === 'fri' || s.includes('五') || s === 'friday' || s === '5') return 'fri';
  if (s === 'sat' || s.includes('六') || s === 'saturday' || s === '6') return 'sat';
  if (s === 'sun' || s.includes('日') || s.includes('天') || s === 'sunday' || s === '7' || s === '0')
    return 'sun';
  return null;
}

function normalizePeriodKey(rawKey: unknown): string {
  const s = String(rawKey ?? '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'early' || s.includes('早')) return 'early';
  const numMatch = s.match(/(\d+)/);
  if (numMatch) return numMatch[1];
  return s;
}

export function normalizeTimeHm(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * 清理並正規化節次與上下課時間設定（自動補齊 HH:mm、補齊空標籤與避免 key 重複）
 */
export function sanitizePeriodSlots(slots: TimetablePeriodSlot[]): TimetablePeriodSlot[] {
  if (!Array.isArray(slots)) return [];
  const usedKeys = new Set<string>();
  return slots.map((slot, idx) => {
    let key = String(slot.key || '').trim();
    if (!key || usedKeys.has(key)) {
      key = `custom_${idx + 1}`;
      while (usedKeys.has(key)) {
        key = `${key}_x`;
      }
    }
    usedKeys.add(key);

    const rawLabel = typeof slot.label === 'string' ? slot.label.trim() : '';
    const label = rawLabel || (key === 'early' ? '早自習' : `第${idx + 1}節`);
    const startTime = normalizeTimeHm(slot.startTime) || '08:00';
    const endTime = normalizeTimeHm(slot.endTime) || '08:45';
    return { key, label, startTime, endTime };
  });
}

/**
 * 逐欄智慧合併新舊課表格子：保留既有手寫備註與新圖未涵蓋的節次（如第8節），同時補齊科目、老師與專科教室
 */
export function mergeTimetableSchoolGrid(
  existingGrid: Partial<Record<TimetableDayKey, Record<string, TimetableSchoolCell>>> = {},
  incomingGrid: Partial<Record<TimetableDayKey, Record<string, TimetableSchoolCell>>> = {}
): Partial<Record<TimetableDayKey, Record<string, TimetableSchoolCell>>> {
  const merged: Partial<Record<TimetableDayKey, Record<string, TimetableSchoolCell>>> = {};

  TIMETABLE_DAY_KEYS.forEach((day) => {
    const prevDay = existingGrid?.[day];
    const nextDay = incomingGrid?.[day];
    if (!prevDay && !nextDay) return;

    const dayMerged: Record<string, TimetableSchoolCell> = {};
    if (prevDay) {
      Object.entries(prevDay).forEach(([pk, cell]) => {
        if (cell) dayMerged[pk] = { ...cell };
      });
    }
    if (nextDay) {
      Object.entries(nextDay).forEach(([pk, inc]) => {
        if (!inc || !inc.subject?.trim()) return;
        const prev = dayMerged[pk];
        if (!prev) {
          dayMerged[pk] = { ...inc };
          return;
        }
        const subject = inc.subject.trim() || prev.subject;
        const teacher = inc.teacher?.trim() || prev.teacher;
        const room = inc.room?.trim() || prev.room;
        const note = inc.note?.trim() || prev.note;
        dayMerged[pk] = {
          subject,
          ...(teacher ? { teacher } : {}),
          ...(room ? { room } : {}),
          ...(note ? { note } : {}),
        };
      });
    }
    if (Object.keys(dayMerged).length > 0) {
      merged[day] = dayMerged;
    }
  });

  return merged;
}

export interface NormalizedAiTimetableResult {
  title?: string;
  memberHint?: string;
  preset: TimetablePreset;
  periods?: TimetablePeriodSlot[];
  school_grid: Partial<Record<TimetableDayKey, Record<string, TimetableSchoolCell>>>;
  after_school_events: TimetableAfterSchoolEvent[];
  subject_rules?: TimetableSubjectRule[];
  exam_countdowns?: TimetableExamCountdown[];
  recognizedClassCount: number;
  recognizedEventCount: number;
  recognizedExamCount?: number;
}

function normalizeSingleAiTimetable(
  raw: any,
  presetHint: TimetablePreset = 'junior_high'
): NormalizedAiTimetableResult | null {
  if (!raw || typeof raw !== 'object') return null;

  const rawPreset = typeof raw.preset === 'string' ? raw.preset : '';
  const validPresets: TimetablePreset[] = [
    'junior_high',
    'high_school',
    'elementary',
    'university',
    'adult_schedule',
  ];
  const preset: TimetablePreset = validPresets.includes(rawPreset as TimetablePreset)
    ? (rawPreset as TimetablePreset)
    : presetHint;

  const school_grid: Partial<Record<TimetableDayKey, Record<string, TimetableSchoolCell>>> = {};
  let recognizedClassCount = 0;

  if (raw.school_grid && typeof raw.school_grid === 'object') {
    Object.entries(raw.school_grid).forEach(([rawDay, dayObj]) => {
      const dayKey = normalizeDayKey(rawDay);
      if (!dayKey || !dayObj || typeof dayObj !== 'object') return;
      const dayResult: Record<string, TimetableSchoolCell> = {};
      Object.entries(dayObj as Record<string, any>).forEach(([rawPeriod, cellVal]) => {
        const periodKey = normalizePeriodKey(rawPeriod);
        if (!periodKey) return;
        let subject = '';
        let teacher: string | undefined;
        let room: string | undefined;
        if (typeof cellVal === 'string') {
          subject = cellVal.trim();
        } else if (cellVal && typeof cellVal === 'object') {
          subject = typeof cellVal.subject === 'string' ? cellVal.subject.trim() : '';
          const rawTeacher = typeof cellVal.teacher === 'string' ? cellVal.teacher.trim() : '';
          const rawRoom = typeof cellVal.room === 'string' ? cellVal.room.trim() : '';
          teacher =
            rawTeacher && rawTeacher !== 'null' && rawTeacher !== '無' && rawTeacher !== '-'
              ? rawTeacher
              : undefined;
          room =
            rawRoom && rawRoom !== 'null' && rawRoom !== '無' && rawRoom !== '-'
              ? rawRoom
              : undefined;
        }
        if (subject && subject !== 'null' && subject !== '-' && subject !== '無') {
          dayResult[periodKey] = {
            subject,
            ...(teacher ? { teacher } : {}),
            ...(room ? { room } : {}),
          };
          recognizedClassCount += 1;
        }
      });
      if (Object.keys(dayResult).length > 0) {
        school_grid[dayKey] = dayResult;
      }
    });
  }

  const after_school_events: TimetableAfterSchoolEvent[] = [];
  if (Array.isArray(raw.after_school_events)) {
    raw.after_school_events.forEach((ev: any) => {
      if (!ev || typeof ev !== 'object') return;
      const dayKey = normalizeDayKey(ev.day);
      const title = typeof ev.title === 'string' ? ev.title.trim() : '';
      const startTime = normalizeTimeHm(ev.startTime);
      if (!dayKey || !title || !startTime) return;
      const endTime = normalizeTimeHm(ev.endTime) || undefined;
      const bringItems = Array.isArray(ev.bringItems)
        ? ev.bringItems
            .map((x: unknown) => (typeof x === 'string' ? x.trim() : ''))
            .filter((x: string) => Boolean(x) && x !== 'null')
        : [];
      after_school_events.push({
        id: generateUUID(),
        day: dayKey,
        title,
        startTime,
        ...(endTime ? { endTime } : {}),
        ...(typeof ev.location === 'string' && ev.location.trim() && ev.location.trim() !== 'null'
          ? { location: ev.location.trim() }
          : {}),
        ...(bringItems.length > 0 ? { bringItems } : {}),
        pickupMode: 'none',
      });
    });
  }

  const periods: TimetablePeriodSlot[] = [];
  if (Array.isArray(raw.periods)) {
    const seenKeys = new Set<string>();
    raw.periods.forEach((p: any) => {
      if (!p || typeof p !== 'object') return;
      const key = normalizePeriodKey(p.key);
      const startTime = normalizeTimeHm(p.startTime);
      const endTime = normalizeTimeHm(p.endTime);
      if (!key || !startTime || !endTime || seenKeys.has(key)) return;
      seenKeys.add(key);
      const label =
        typeof p.label === 'string' && p.label.trim()
          ? p.label.trim()
          : key === 'early'
          ? '早自習'
          : `第${key}節`;
      periods.push({ key, label, startTime, endTime });
    });
  }

  const subject_rules: TimetableSubjectRule[] = [];
  if (Array.isArray(raw.subject_rules)) {
    raw.subject_rules.forEach((r: any) => {
      if (!r || typeof r !== 'object') return;
      const keyword = typeof r.keyword === 'string' ? r.keyword.trim() : '';
      const badge = typeof r.badge === 'string' ? r.badge.trim() : '';
      if (!keyword || !badge) return;
      subject_rules.push({
        id: generateUUID(),
        keyword,
        badge,
      });
    });
  }

  const exam_countdowns: TimetableExamCountdown[] = [];
  if (Array.isArray(raw.exam_countdowns)) {
    raw.exam_countdowns.forEach((ex: any) => {
      if (!ex || typeof ex !== 'object') return;
      const title = typeof ex.title === 'string' ? ex.title.trim() : '';
      const date = typeof ex.date === 'string' ? ex.date.trim() : '';
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      exam_countdowns.push({
        id: generateUUID(),
        title,
        date,
      });
    });
  }

  if (recognizedClassCount === 0 && after_school_events.length === 0) {
    return null;
  }

  const rawHint =
    typeof raw.member_hint === 'string'
      ? raw.member_hint.trim()
      : typeof raw.memberHint === 'string'
      ? raw.memberHint.trim()
      : '';
  const memberHint = rawHint && rawHint !== 'null' ? rawHint : undefined;

  return {
    title:
      typeof raw.title === 'string' && raw.title.trim() && raw.title.trim() !== 'null'
        ? raw.title.trim()
        : memberHint
        ? `${memberHint} 課表`
        : undefined,
    ...(memberHint ? { memberHint } : {}),
    preset,
    ...(periods.length > 0 ? { periods } : {}),
    school_grid,
    after_school_events,
    ...(subject_rules.length > 0 ? { subject_rules } : {}),
    ...(exam_countdowns.length > 0 ? { exam_countdowns } : {}),
    recognizedClassCount,
    recognizedEventCount: after_school_events.length,
    recognizedExamCount: exam_countdowns.length,
  };
}

/**
 * 解析 AI 回傳的單人或多人合併課表 JSON，統一正規化為陣列
 */
export function normalizeAiRecognizedTimetables(
  raw: any,
  presetHint: TimetablePreset = 'junior_high'
): NormalizedAiTimetableResult[] {
  if (!raw || typeof raw !== 'object') return [];

  if (Array.isArray(raw.timetables)) {
    const results: NormalizedAiTimetableResult[] = [];
    raw.timetables.forEach((item: any) => {
      const normalized = normalizeSingleAiTimetable(item, presetHint);
      if (normalized) {
        results.push(normalized);
      }
    });
    if (results.length > 0) {
      return results;
    }
  }

  const single = normalizeSingleAiTimetable(raw, presetHint);
  return single ? [single] : [];
}

export function normalizeAiRecognizedTimetable(
  raw: any,
  presetHint: TimetablePreset = 'junior_high'
): NormalizedAiTimetableResult | null {
  return normalizeAiRecognizedTimetables(raw, presetHint)[0] || null;
}

/**
 * 依據 AI 辨識出的姓名／班級提示自動匹配最相符的家庭成員 ID
 */
export function matchMemberIdByHint(
  hint: string | undefined,
  members: Profile[],
  fallbackMemberId: string
): string {
  if (!hint || !hint.trim() || !Array.isArray(members) || members.length === 0) {
    return fallbackMemberId;
  }
  const cleanHint = hint.replace(/\s*\(.*?\)\s*|\s*（.*?）\s*/g, '').trim().toLowerCase();
  if (!cleanHint) return fallbackMemberId;

  const getCleanName = (m: Profile) =>
    (m.custom_name || m.display_name || '')
      .replace(/\s*\(.*?\)\s*|\s*（.*?）\s*/g, '')
      .trim()
      .toLowerCase();

  // 1. 優先比對完全包含（如「子軒」配到「子軒」或「張子軒」）
  const exactOrContain = members.find((m) => {
    const name = getCleanName(m);
    return Boolean(name) && (name === cleanHint || name.includes(cleanHint) || cleanHint.includes(name));
  });
  if (exactOrContain) return exactOrContain.id;

  // 2. 其次比對名字最後一字相符（例如「子洋」配到「洋洋」）
  const lastChar = cleanHint.slice(-1);
  if (lastChar && lastChar.length === 1) {
    const charMatch = members.find((m) => {
      const name = getCleanName(m);
      return Boolean(name) && name.includes(lastChar);
    });
    if (charMatch) return charMatch.id;
  }

  return fallbackMemberId;
}

export function serializeTimetableToCloudRow(tt: LedgerTimetable): Record<string, any> {
  return {
    id: tt.id,
    ledger_id: tt.ledger_id,
    member_id: tt.member_id,
    title: tt.title,
    mode: tt.mode,
    is_archived: Boolean(tt.is_archived),
    sort_order: Number(tt.sort_order ?? 0),
    payload: {
      preset: tt.preset || (tt.mode === 'schedule' ? 'adult_schedule' : 'junior_high'),
      show_weekend: Boolean(tt.show_weekend),
      periods: tt.periods || [],
      school_grid: tt.school_grid || {},
      daily_dismissal: tt.daily_dismissal || {},
      after_school_events: tt.after_school_events || [],
      subject_rules: tt.subject_rules || [],
      exam_countdowns: tt.exam_countdowns || [],
      day_overrides: tt.day_overrides || [],
    },
    created_at: tt.created_at || new Date().toISOString(),
    updated_at: tt.updated_at || new Date().toISOString(),
  };
}

export function deserializeTimetableFromCloudRow(row: any): LedgerTimetable | null {
  if (!row || !isValidUUID(row.id) || !isValidUUID(row.ledger_id) || !isValidUUID(row.member_id)) {
    return null;
  }
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const mode: TimetableMode = row.mode === 'schedule' ? 'schedule' : 'school';
  const preset: TimetablePreset =
    payload.preset || (mode === 'schedule' ? 'adult_schedule' : 'junior_high');

  return {
    id: row.id,
    ledger_id: row.ledger_id,
    member_id: row.member_id,
    title: typeof row.title === 'string' && row.title.trim() ? row.title.trim() : '我的課表',
    mode,
    preset,
    is_archived: Boolean(row.is_archived),
    show_weekend: Boolean(payload.show_weekend ?? mode === 'schedule'),
    sort_order: Number(row.sort_order ?? 0),
    periods: Array.isArray(payload.periods)
      ? payload.periods
      : mode === 'school'
      ? buildPeriodsForPreset(preset)
      : [],
    school_grid:
      payload.school_grid && typeof payload.school_grid === 'object' ? payload.school_grid : {},
    daily_dismissal:
      payload.daily_dismissal && typeof payload.daily_dismissal === 'object'
        ? payload.daily_dismissal
        : {},
    after_school_events: Array.isArray(payload.after_school_events)
      ? payload.after_school_events
      : [],
    subject_rules: Array.isArray(payload.subject_rules)
      ? payload.subject_rules
      : mode === 'school'
      ? buildDefaultSubjectRulesForPreset(preset)
      : [],
    exam_countdowns: Array.isArray(payload.exam_countdowns) ? payload.exam_countdowns : [],
    day_overrides: Array.isArray(payload.day_overrides) ? payload.day_overrides : [],
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || new Date().toISOString(),
  };
}

// ============================================================================
// 課表角色／本人權限控管（方案 B：管理員須開啟「🛡️ 管理員模式」才享有管理特權）
// ============================================================================

export interface TimetablePermissionContext {
  currentUser?: Profile | null;
  isOwner?: boolean;
  isAdminMode?: boolean;
}

export function isTimetableAdminRole(ctx: TimetablePermissionContext): boolean {
  return Boolean(
    ctx.isOwner || ctx.currentUser?.role === 'owner' || ctx.currentUser?.role === 'admin'
  );
}

export function hasTimetableAdminPrivilege(ctx: TimetablePermissionContext): boolean {
  return Boolean(isTimetableAdminRole(ctx) && ctx.isAdminMode);
}

export function isTimetableOwner(
  timetable: Pick<LedgerTimetable, 'member_id'> | null | undefined,
  ctx: TimetablePermissionContext
): boolean {
  return Boolean(timetable && ctx.currentUser?.id && timetable.member_id === ctx.currentUser.id);
}

export function canManageOtherMembersTimetables(ctx: TimetablePermissionContext): boolean {
  return hasTimetableAdminPrivilege(ctx);
}

export function canEditTimetable(
  timetable: Pick<LedgerTimetable, 'member_id'> | null | undefined,
  ctx: TimetablePermissionContext
): boolean {
  return Boolean(timetable && (hasTimetableAdminPrivilege(ctx) || isTimetableOwner(timetable, ctx)));
}

export function canDeleteTimetable(
  timetable: Pick<LedgerTimetable, 'member_id'> | null | undefined,
  ctx: TimetablePermissionContext
): boolean {
  return Boolean(timetable && hasTimetableAdminPrivilege(ctx));
}

export function canManageTimetableOverrides(
  timetable: Pick<LedgerTimetable, 'member_id'> | null | undefined,
  ctx: TimetablePermissionContext
): boolean {
  return Boolean(timetable && ctx.currentUser?.id);
}

export function getTimetableReadOnlyReason(
  _timetable: Pick<LedgerTimetable, 'member_id'> | null | undefined,
  ctx: TimetablePermissionContext
): string {
  if (isTimetableAdminRole(ctx) && !ctx.isAdminMode) {
    return '🔒 目前為日常檢視模式，如需編輯他人課表或刪除課表，請先至首頁頂部切換為「🛡️ 管理員模式」。';
  }
  return '🔒 僅課表本人或管理員可編輯此課表（您仍可登記單日臨時異動與接送換手）。';
}

// ============================================================================
// 一頁式課表海報（截圖備忘）純邏輯工具：科目柔和分色、放學時間與必帶規則彙整
// ============================================================================

export type SubjectPosterToneKey =
  | 'language'
  | 'english'
  | 'math'
  | 'science'
  | 'social'
  | 'pe'
  | 'art'
  | 'tech'
  | 'activity'
  | 'neutral';

export interface SubjectPosterTone {
  key: SubjectPosterToneKey;
  bg: string;
  border: string;
  text: string;
  subText: string;
}

const SUBJECT_TONE_PALETTES: Record<
  SubjectPosterToneKey,
  { light: Omit<SubjectPosterTone, 'key'>; dark: Omit<SubjectPosterTone, 'key'> }
> = {
  language: {
    light: { bg: '#FFF1F2', border: '#FECDD3', text: '#9F1239', subText: '#BE123C' },
    dark: { bg: 'rgba(244, 63, 94, 0.16)', border: 'rgba(251, 113, 133, 0.34)', text: '#FECDD3', subText: '#FDA4AF' },
  },
  english: {
    light: { bg: '#EFF6FF', border: '#BFDBFE', text: '#1E40AF', subText: '#2563EB' },
    dark: { bg: 'rgba(59, 130, 246, 0.18)', border: 'rgba(96, 165, 250, 0.34)', text: '#BFDBFE', subText: '#93C5FD' },
  },
  math: {
    light: { bg: '#F5F3FF', border: '#DDD6FE', text: '#5B21B6', subText: '#6D28D9' },
    dark: { bg: 'rgba(139, 92, 246, 0.18)', border: 'rgba(167, 139, 250, 0.34)', text: '#DDD6FE', subText: '#C4B5FD' },
  },
  science: {
    light: { bg: '#ECFDF5', border: '#A7F3D0', text: '#065F46', subText: '#047857' },
    dark: { bg: 'rgba(16, 185, 129, 0.16)', border: 'rgba(52, 211, 153, 0.32)', text: '#A7F3D0', subText: '#6EE7B7' },
  },
  social: {
    light: { bg: '#FFFBEB', border: '#FDE68A', text: '#92400E', subText: '#B45309' },
    dark: { bg: 'rgba(245, 158, 11, 0.16)', border: 'rgba(251, 191, 36, 0.32)', text: '#FDE68A', subText: '#FCD34D' },
  },
  pe: {
    light: { bg: '#F0FDF4', border: '#BBF7D0', text: '#166534', subText: '#15803D' },
    dark: { bg: 'rgba(34, 197, 94, 0.16)', border: 'rgba(74, 222, 159, 0.32)', text: '#BBF7D0', subText: '#86EFAC' },
  },
  art: {
    light: { bg: '#FDF2F8', border: '#FBCFE8', text: '#9D174D', subText: '#BE185D' },
    dark: { bg: 'rgba(236, 72, 153, 0.16)', border: 'rgba(244, 114, 182, 0.34)', text: '#FBCFE8', subText: '#F9A8D4' },
  },
  tech: {
    light: { bg: '#ECFEFF', border: '#A5F3FC', text: '#155E75', subText: '#0E7490' },
    dark: { bg: 'rgba(6, 182, 212, 0.16)', border: 'rgba(34, 211, 238, 0.32)', text: '#A5F3FC', subText: '#67E8F9' },
  },
  activity: {
    light: { bg: '#FFF7ED', border: '#FED7AA', text: '#9A3412', subText: '#C2410C' },
    dark: { bg: 'rgba(249, 115, 22, 0.16)', border: 'rgba(251, 146, 60, 0.32)', text: '#FED7AA', subText: '#FDBA74' },
  },
  neutral: {
    light: { bg: '#F8FAFC', border: '#E2E8F0', text: '#334155', subText: '#64748B' },
    dark: { bg: 'rgba(148, 163, 184, 0.12)', border: 'rgba(148, 163, 184, 0.24)', text: '#E2E8F0', subText: '#94A3B8' },
  },
};

export function classifySubjectToneKey(subject?: string | null): SubjectPosterToneKey {
  const s = (subject || '').trim().toLowerCase();
  if (!s) return 'neutral';
  if (/英文|英語|英聽|外語|日文|日語|雙語|english/.test(s)) return 'english';
  if (/國文|國語|作文|閱讀|寫作|本土|台語|閩南|客語|原民|文學/.test(s)) return 'language';
  if (/數學|幾何|代數|微積分|統計|算術|數理|math/.test(s)) return 'math';
  if (/體育|運動|游泳|健體|健康|羽球|籃球|桌球|排球|足球|田徑|舞蹈|瑜珈|瑜伽|重訓|健身|核心|跑步|慢跑|單車|騎車|登山|爬山|健走|伸展|皮拉提斯|有氧|拳擊|體適能/.test(s)) return 'pe';
  if (/資訊|電腦|程式|運算|科技|生科|ai|資科/.test(s)) return 'tech';
  if (/理化|自然|物理|化學|生物|地科|地球科學|實驗|科學|科探/.test(s)) return 'science';
  if (/歷史|地理|公民|社會|人文|文化|經濟|法律|天地|仁人/.test(s)) return 'social';
  if (/音樂|直笛|美術|美勞|視覺|表演|藝術|陶藝|書法|合唱/.test(s)) return 'art';
  if (/社團|班會|童軍|家政|綜合|輔導|生涯|探索|活動|生活/.test(s)) return 'activity';
  return 'neutral';
}

export function getSubjectPosterTone(
  subject: string | null | undefined,
  isDark: boolean = false
): SubjectPosterTone {
  const key = classifySubjectToneKey(subject);
  const palette = SUBJECT_TONE_PALETTES[key][isDark ? 'dark' : 'light'];
  return { key, ...palette };
}

export interface PosterRuleDaySummary {
  badge: string;
  days: TimetableDayKey[];
  daysLabel: string;
}

export function buildTimetableRuleDaySummaries(
  timetable: LedgerTimetable,
  dayKeys?: TimetableDayKey[]
): PosterRuleDaySummary[] {
  const rules = Array.isArray(timetable.subject_rules) ? timetable.subject_rules : [];
  if (rules.length === 0 || timetable.mode !== 'school') return [];
  const targetDays = dayKeys && dayKeys.length > 0 ? dayKeys : getDisplayDayKeysForTimetable(timetable);

  const merged = new Map<string, Set<TimetableDayKey>>();
  const orderedBadges: string[] = [];

  targetDays.forEach((dayKey) => {
    const dayCells = timetable.school_grid?.[dayKey];
    if (!dayCells) return;
    const subjects = Object.values(dayCells)
      .map((cell) => cell?.subject?.trim() || '')
      .filter(Boolean);
    if (subjects.length === 0) return;

    const badges = matchSubjectRules(subjects, rules);
    badges.forEach((badge) => {
      if (!merged.has(badge)) {
        merged.set(badge, new Set());
        orderedBadges.push(badge);
      }
      merged.get(badge)!.add(dayKey);
    });
  });

  return orderedBadges.map((badge) => {
    const daySet = merged.get(badge)!;
    const days = targetDays.filter((d) => daySet.has(d));
    const daysLabel = days.map((d) => TIMETABLE_DAY_SHORT_LABELS[d]).join('·');
    return { badge, days, daysLabel };
  });
}

export interface PosterDismissalGroup {
  time: string;
  days: TimetableDayKey[];
  daysLabel: string;
}

export function formatDayRangeShortLabel(
  days: TimetableDayKey[],
  orderedPool: TimetableDayKey[] = TIMETABLE_DAY_KEYS
): string {
  if (days.length === 0) return '';
  if (days.length === 1) return TIMETABLE_DAY_SHORT_LABELS[days[0]];

  const indexList = days
    .map((d) => orderedPool.indexOf(d))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);

  const ranges: string[] = [];
  const pushRange = (startIdx: number, endIdx: number) => {
    if (endIdx - startIdx >= 2) {
      ranges.push(
        `${TIMETABLE_DAY_SHORT_LABELS[orderedPool[startIdx]]}~${TIMETABLE_DAY_SHORT_LABELS[orderedPool[endIdx]]}`
      );
    } else if (endIdx === startIdx) {
      ranges.push(TIMETABLE_DAY_SHORT_LABELS[orderedPool[startIdx]]);
    } else {
      ranges.push(
        `${TIMETABLE_DAY_SHORT_LABELS[orderedPool[startIdx]]}·${TIMETABLE_DAY_SHORT_LABELS[orderedPool[endIdx]]}`
      );
    }
  };

  let start = indexList[0];
  let end = indexList[0];
  for (let i = 1; i < indexList.length; i += 1) {
    if (indexList[i] === end + 1) {
      end = indexList[i];
    } else {
      pushRange(start, end);
      start = indexList[i];
      end = indexList[i];
    }
  }
  pushRange(start, end);
  return ranges.join('·');
}

export function buildTimetableWeeklyDismissalSummary(
  timetable: LedgerTimetable,
  dayKeys?: TimetableDayKey[]
): PosterDismissalGroup[] {
  if (timetable.mode !== 'school') return [];
  const targetDays = dayKeys && dayKeys.length > 0 ? dayKeys : getDisplayDayKeysForTimetable(timetable);
  const periods = timetable.periods || [];

  const byTime = new Map<string, TimetableDayKey[]>();
  const orderedTimes: string[] = [];

  targetDays.forEach((dayKey) => {
    const manualTime = timetable.daily_dismissal?.[dayKey]?.time?.trim();
    let effectiveTime = manualTime || '';
    if (!effectiveTime) {
      const dayCells = timetable.school_grid?.[dayKey] || {};
      for (let i = periods.length - 1; i >= 0; i -= 1) {
        const slot = periods[i];
        if (dayCells[slot.key]?.subject?.trim()) {
          effectiveTime = slot.endTime?.trim() || '';
          break;
        }
      }
    }
    if (!effectiveTime) return;
    if (!byTime.has(effectiveTime)) {
      byTime.set(effectiveTime, []);
      orderedTimes.push(effectiveTime);
    }
    byTime.get(effectiveTime)!.push(dayKey);
  });

  return orderedTimes.map((time) => {
    const days = byTime.get(time)!;
    return {
      time,
      days,
      daysLabel: formatDayRangeShortLabel(days, targetDays),
    };
  });
}

export interface PosterAfterSchoolDayGroup {
  day: TimetableDayKey;
  dayLabel: string;
  dayShortLabel: string;
  events: Array<{
    id: string;
    timeLabel: string;
    title: string;
    location?: string;
    pickupShort?: string;
    bringItems?: string[];
  }>;
}

export function buildPosterAfterSchoolGroups(
  timetable: LedgerTimetable,
  members: Profile[],
  dayKeys?: TimetableDayKey[]
): PosterAfterSchoolDayGroup[] {
  const targetDays = dayKeys && dayKeys.length > 0 ? dayKeys : TIMETABLE_DAY_KEYS;
  const groups: PosterAfterSchoolDayGroup[] = [];

  targetDays.forEach((dayKey) => {
    const dayEvents = (timetable.after_school_events || [])
      .filter((ev) => ev.day === dayKey)
      .sort(compareEventTimes);
    if (dayEvents.length === 0) return;

    groups.push({
      day: dayKey,
      dayLabel: TIMETABLE_DAY_LABELS[dayKey],
      dayShortLabel: TIMETABLE_DAY_SHORT_LABELS[dayKey],
      events: dayEvents.map((ev) => {
        let pickupShort: string | undefined;
        if (ev.pickupMode === 'member' && ev.pickupMemberId) {
          const rawName = getMemberDisplayNameSafe(members, ev.pickupMemberId) || '家人';
          const shortName = rawName.replace(/\s*\(.*?\)\s*/g, '').trim() || rawName;
          pickupShort = `${shortName}接`;
        } else if (ev.pickupMode === 'self') {
          pickupShort = '自返';
        }
        const bringItems = Array.isArray(ev.bringItems)
          ? ev.bringItems.map((i) => i.trim()).filter(Boolean)
          : [];
        return {
          id: ev.id,
          timeLabel: ev.endTime ? `${ev.startTime}-${ev.endTime}` : ev.startTime,
          title: ev.title,
          ...(ev.location?.trim() ? { location: ev.location.trim() } : {}),
          ...(pickupShort ? { pickupShort } : {}),
          ...(bringItems.length > 0 ? { bringItems } : {}),
        };
      }),
    });
  });

  return groups;
}

export function hasSchoolGridWeekend(timetable: LedgerTimetable): boolean {
  if (timetable.mode !== 'school') return false;
  const satHasSchool = Boolean(
    timetable.school_grid?.sat &&
      Object.values(timetable.school_grid.sat).some((c) => Boolean(c?.subject?.trim()))
  );
  const sunHasSchool = Boolean(
    timetable.school_grid?.sun &&
      Object.values(timetable.school_grid.sun).some((c) => Boolean(c?.subject?.trim()))
  );
  return satHasSchool || sunHasSchool;
}

export interface PosterGridEventItem {
  id: string;
  day: TimetableDayKey;
  title: string;
  startTime: string;
  endTime?: string;
  timeLabel: string;
  location?: string;
  pickupShort?: string;
  bringItems: string[];
}

export interface PosterSharedTime {
  startTime: string;
  endTime?: string;
  timeLabel: string;
}

function mapAfterSchoolEventToPosterItem(
  ev: TimetableAfterSchoolEvent,
  members: Profile[]
): PosterGridEventItem {
  let pickupShort: string | undefined;
  if (ev.pickupMode === 'member' && ev.pickupMemberId) {
    const rawName = getMemberDisplayNameSafe(members, ev.pickupMemberId) || '家人';
    const shortName = rawName.replace(/\s*\(.*?\)\s*/g, '').trim() || rawName;
    pickupShort = `${shortName}接`;
  } else if (ev.pickupMode === 'self') {
    pickupShort = '自返';
  }
  const startTime = (ev.startTime || '').trim();
  const endTime = ev.endTime?.trim() || undefined;
  return {
    id: ev.id,
    day: ev.day,
    title: ev.title,
    startTime,
    ...(endTime ? { endTime } : {}),
    timeLabel: endTime ? `${startTime}-${endTime}` : startTime,
    ...(ev.location?.trim() ? { location: ev.location.trim() } : {}),
    ...(pickupShort ? { pickupShort } : {}),
    bringItems: Array.isArray(ev.bringItems) ? ev.bringItems.map((i) => i.trim()).filter(Boolean) : [],
  };
}

function computeSharedTimeForEvents(events: PosterGridEventItem[]): PosterSharedTime | null {
  if (events.length === 0) return null;
  const firstStart = events[0].startTime;
  const firstEnd = events[0].endTime || '';
  if (!firstStart) return null;
  const allSame = events.every(
    (ev) => ev.startTime === firstStart && (ev.endTime || '') === firstEnd
  );
  if (!allSame) return null;
  return {
    startTime: firstStart,
    ...(firstEnd ? { endTime: firstEnd } : {}),
    timeLabel: firstEnd ? `${firstStart}-${firstEnd}` : firstStart,
  };
}

export interface PosterAfterSchoolRowData {
  hasAnyInDisplayedDays: boolean;
  maxEventsPerDay: number;
  eventsByDay: Partial<Record<TimetableDayKey, PosterGridEventItem[]>>;
  sharedTime: PosterSharedTime | null;
}

export function buildPosterAfterSchoolRowData(
  timetable: LedgerTimetable,
  members: Profile[],
  dayKeys: TimetableDayKey[] = TIMETABLE_WEEKDAY_KEYS
): PosterAfterSchoolRowData {
  const targetDays = dayKeys.length > 0 ? dayKeys : TIMETABLE_WEEKDAY_KEYS;
  const eventsByDay: Partial<Record<TimetableDayKey, PosterGridEventItem[]>> = {};
  const allMatched: PosterGridEventItem[] = [];
  let maxEventsPerDay = 0;

  targetDays.forEach((dayKey) => {
    const dayEvents = (timetable.after_school_events || [])
      .filter((ev) => ev.day === dayKey)
      .sort(compareEventTimes)
      .map((ev) => mapAfterSchoolEventToPosterItem(ev, members));
    if (dayEvents.length > 0) {
      eventsByDay[dayKey] = dayEvents;
      allMatched.push(...dayEvents);
      if (dayEvents.length > maxEventsPerDay) {
        maxEventsPerDay = dayEvents.length;
      }
    }
  });

  return {
    hasAnyInDisplayedDays: allMatched.length > 0,
    maxEventsPerDay,
    eventsByDay,
    sharedTime: computeSharedTimeForEvents(allMatched),
  };
}

export type PosterTimeBandKey = 'morning' | 'afternoon' | 'evening';

export interface PosterTimeBandRow {
  key: PosterTimeBandKey;
  label: string;
  icon: string;
  eventsByDay: Partial<Record<TimetableDayKey, PosterGridEventItem[]>>;
  hasAnyEvent: boolean;
  maxEventsPerDay: number;
  sharedTime: PosterSharedTime | null;
}

const POSTER_TIME_BAND_META: {
  key: PosterTimeBandKey;
  label: string;
  icon: string;
}[] = [
  { key: 'morning', label: '上午', icon: '☀️' },
  { key: 'afternoon', label: '下午', icon: '🌤️' },
  { key: 'evening', label: '晚上', icon: '🌙' },
];

export function classifyPosterTimeBand(startTime?: string | null): PosterTimeBandKey {
  const minutes = parseTimeHmToMinutes(startTime);
  if (minutes === null) return 'evening';
  if (minutes < 720) return 'morning';
  if (minutes < 1050) return 'afternoon';
  return 'evening';
}

export function buildPosterTimeBandGrid(
  timetable: LedgerTimetable,
  members: Profile[],
  dayKeys: TimetableDayKey[] = TIMETABLE_WEEKDAY_KEYS
): PosterTimeBandRow[] {
  const targetDays = dayKeys.length > 0 ? dayKeys : TIMETABLE_WEEKDAY_KEYS;
  const rows: PosterTimeBandRow[] = [];

  POSTER_TIME_BAND_META.forEach((meta) => {
    const eventsByDay: Partial<Record<TimetableDayKey, PosterGridEventItem[]>> = {};
    const bandEvents: PosterGridEventItem[] = [];
    let maxEventsPerDay = 0;

    targetDays.forEach((dayKey) => {
      const dayEvents = (timetable.after_school_events || [])
        .filter((ev) => ev.day === dayKey && classifyPosterTimeBand(ev.startTime) === meta.key)
        .sort(compareEventTimes)
        .map((ev) => mapAfterSchoolEventToPosterItem(ev, members));
      if (dayEvents.length > 0) {
        eventsByDay[dayKey] = dayEvents;
        bandEvents.push(...dayEvents);
        if (dayEvents.length > maxEventsPerDay) {
          maxEventsPerDay = dayEvents.length;
        }
      }
    });

    if (bandEvents.length > 0) {
      rows.push({
        key: meta.key,
        label: meta.label,
        icon: meta.icon,
        eventsByDay,
        hasAnyEvent: true,
        maxEventsPerDay,
        sharedTime: computeSharedTimeForEvents(bandEvents),
      });
    }
  });

  return rows;
}

export function estimatePosterTextWidthUnits(text: string): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    units += text.charCodeAt(i) <= 0x7f ? 0.56 : 1.0;
  }
  return units;
}

export interface PosterSubjectFontLayout {
  fontSize: number;
  lineHeight: number;
  numberOfLines: 1 | 2;
  splitLines?: [string, string];
}

export interface PosterSubjectFontParams {
  subject: string;
  cellWidth: number;
  fontScale: number;
  hasSubMeta: boolean;
  isSevenDays?: boolean;
  compactDensity?: boolean;
  preferWrapFourChar?: boolean;
}

export interface PosterDailyDismissalData {
  hasAny: boolean;
  sharedTime: string | null;
  timeByDay: Partial<Record<TimetableDayKey, string>>;
  groups: PosterDismissalGroup[];
}

export function buildPosterDailyDismissalData(
  timetable: LedgerTimetable,
  dayKeys?: TimetableDayKey[]
): PosterDailyDismissalData {
  if (timetable.mode !== 'school') {
    return { hasAny: false, sharedTime: null, timeByDay: {}, groups: [] };
  }
  const targetDays = dayKeys && dayKeys.length > 0 ? dayKeys : getDisplayDayKeysForTimetable(timetable);
  const periods = timetable.periods || [];
  const timeByDay: Partial<Record<TimetableDayKey, string>> = {};
  const byTime = new Map<string, TimetableDayKey[]>();
  const orderedTimes: string[] = [];

  targetDays.forEach((dayKey) => {
    const manualTime = timetable.daily_dismissal?.[dayKey]?.time?.trim();
    let effectiveTime = manualTime || '';
    if (!effectiveTime) {
      const dayCells = timetable.school_grid?.[dayKey] || {};
      for (let i = periods.length - 1; i >= 0; i -= 1) {
        const slot = periods[i];
        if (dayCells[slot.key]?.subject?.trim()) {
          effectiveTime = slot.endTime?.trim() || '';
          break;
        }
      }
    }
    if (!effectiveTime) return;
    timeByDay[dayKey] = effectiveTime;
    if (!byTime.has(effectiveTime)) {
      byTime.set(effectiveTime, []);
      orderedTimes.push(effectiveTime);
    }
    byTime.get(effectiveTime)!.push(dayKey);
  });

  const groups: PosterDismissalGroup[] = orderedTimes.map((time) => {
    const days = byTime.get(time)!;
    return {
      time,
      days,
      daysLabel: formatDayRangeShortLabel(days, targetDays),
    };
  });

  return {
    hasAny: groups.length > 0,
    sharedTime: groups.length === 1 ? groups[0].time : null,
    timeByDay,
    groups,
  };
}

const POSTER_LEADING_EMOJI_RE =
  /^(?:[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D\u20E3]+\s*)+/u;

export function stripPosterLeadingEmoji(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const stripped = trimmed.replace(POSTER_LEADING_EMOJI_RE, '').trim();
  return stripped || trimmed;
}

export interface PosterDailyMemoRowData {
  hasAny: boolean;
  maxItemsPerDay: number;
  itemsByDay: Partial<Record<TimetableDayKey, string[]>>;
}

export function buildPosterDailyMemoRowData(
  timetable: LedgerTimetable,
  dayKeys?: TimetableDayKey[]
): PosterDailyMemoRowData {
  if (timetable.mode !== 'school') {
    return { hasAny: false, maxItemsPerDay: 0, itemsByDay: {} };
  }
  const targetDays = dayKeys && dayKeys.length > 0 ? dayKeys : getDisplayDayKeysForTimetable(timetable);
  const rules = Array.isArray(timetable.subject_rules) ? timetable.subject_rules : [];
  const itemsByDay: Partial<Record<TimetableDayKey, string[]>> = {};
  let maxItemsPerDay = 0;

  targetDays.forEach((dayKey) => {
    const items: string[] = [];
    const seen = new Set<string>();
    const pushItem = (raw: string) => {
      const clean = stripPosterLeadingEmoji(raw);
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      items.push(clean);
    };

    const dayCells = timetable.school_grid?.[dayKey];
    if (dayCells && rules.length > 0) {
      const subjects = Object.values(dayCells)
        .map((cell) => cell?.subject?.trim() || '')
        .filter(Boolean);
      if (subjects.length > 0) {
        matchSubjectRules(subjects, rules).forEach(pushItem);
      }
    }

    (timetable.after_school_events || [])
      .filter((ev) => ev.day === dayKey)
      .sort(compareEventTimes)
      .forEach((ev) => {
        (ev.bringItems || []).forEach((b) => pushItem(b));
      });

    if (items.length > 0) {
      itemsByDay[dayKey] = items;
      if (items.length > maxItemsPerDay) {
        maxItemsPerDay = items.length;
      }
    }
  });

  return {
    hasAny: maxItemsPerDay > 0,
    maxItemsPerDay,
    itemsByDay,
  };
}

const POSTER_TITLE_PREFIXES = [
  '小一', '小二', '小三', '小四', '小五', '小六',
  '國一', '國二', '國三', '高一', '高二', '高三',
  '幼幼', '小班', '中班', '大班', '幼兒', '兒童',
  '國小', '國中', '高中', '暑期', '寒假', '假日',
  '平日', '晚間', '課後', '先修', '基礎', '進階',
  '全科', '會考', '學測', '分科', '自然', '社會',
  '英語', '英文', '數學', '國文', '理化',
];

const POSTER_TITLE_SUFFIXES = [
  '加強班', '衝刺班', '先修班', '資優班', '複習班', '特訓班',
  '安親班', '才藝班', '作文班', '正音班', '實驗班', '讀書會',
  '自習課', '英文班', '英語班', '數學班', '理化班', '文科班',
  '國文班', '自然班', '社會班', '輔導課', '練習課', '實驗課',
  '加強', '衝刺', '複習', '家教', '補習', '課輔', '訓練', '課程',
];

const POSTER_TITLE_CONJUNCTIONS = ['與', '暨', '及'];

export function splitPosterTitleTwoLines(
  rawTitle: string,
  allowFourCharWrap = false
): [string, string] | undefined {
  const trimmed = (rawTitle || '').trim();
  const minWrapUnits = allowFourCharWrap ? 3.2 : 4.3;
  if (!trimmed || estimatePosterTextWidthUnits(trimmed) <= minWrapUnits) {
    return undefined;
  }

  // 第 1 層：明確符號斷點（斜線 / 間隔號 / 空白 / 括號）
  if (trimmed.includes('/')) {
    const slashIdx = trimmed.indexOf('/');
    const rawBefore = trimmed.slice(0, slashIdx).trim();
    const rawAfter = trimmed.slice(slashIdx + 1).trim();
    if (rawBefore && rawAfter) {
      const maxRawUnits = Math.max(
        estimatePosterTextWidthUnits(rawBefore),
        estimatePosterTextWidthUnits(rawAfter)
      );
      const line1 = maxRawUnits > 3.2 ? rawBefore : `${rawBefore}/`;
      return [line1, rawAfter];
    }
  }

  const sepCandidates: number[] = [];
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '·' || ch === '・' || ch === ' ' || ch === '　') {
      sepCandidates.push(i);
    }
  }
  if (sepCandidates.length > 0) {
    const totalUnits = estimatePosterTextWidthUnits(trimmed);
    let bestSep: [string, string] | undefined;
    let bestDiff = Infinity;
    for (const idx of sepCandidates) {
      const left = trimmed.slice(0, idx).trim();
      const right = trimmed.slice(idx + 1).trim();
      if (!left || !right) continue;
      const diff = Math.abs(estimatePosterTextWidthUnits(left) - totalUnits / 2);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestSep = [left, right];
      }
    }
    if (bestSep) return bestSep;
  }

  for (let i = 2; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '(' || ch === '（') {
      const left = trimmed.slice(0, i).trim();
      const right = trimmed.slice(i).trim();
      if (left && right) {
        return [left, right];
      }
    }
  }

  const pickBestSplit = (indices: number[], requireBalance: boolean): [string, string] | undefined => {
    let best: [string, string] | undefined;
    let bestDiff = Infinity;
    let bestLeftUnits = Infinity;
    for (const idx of indices) {
      if (idx <= 0 || idx >= trimmed.length) continue;
      const left = trimmed.slice(0, idx).trim();
      const right = trimmed.slice(idx).trim();
      if (!left || !right) continue;
      const u1 = estimatePosterTextWidthUnits(left);
      const u2 = estimatePosterTextWidthUnits(right);
      if (requireBalance) {
        if (u1 < 1.8 || u2 < 1.8) continue;
        if (Math.abs(u1 - u2) > 2.2) continue;
      }
      const diff = Math.abs(u1 - u2);
      if (
        diff < bestDiff - 1e-6 ||
        (Math.abs(diff - bestDiff) <= 1e-6 && u1 < bestLeftUnits)
      ) {
        bestDiff = diff;
        bestLeftUnits = u1;
        best = [left, right];
      }
    }
    return best;
  };

  // 第 2 層：常見語意前綴 / 後綴 / 連接詞斷點
  const semanticIndices: number[] = [];
  const seenIdx = new Set<number>();
  const addIdx = (idx: number) => {
    if (idx > 0 && idx < trimmed.length && !seenIdx.has(idx)) {
      seenIdx.add(idx);
      semanticIndices.push(idx);
    }
  };

  for (const prefix of POSTER_TITLE_PREFIXES) {
    if (trimmed.startsWith(prefix)) {
      addIdx(prefix.length);
    }
  }
  for (const suffix of POSTER_TITLE_SUFFIXES) {
    if (trimmed.endsWith(suffix)) {
      addIdx(trimmed.length - suffix.length);
    }
  }
  for (const conj of POSTER_TITLE_CONJUNCTIONS) {
    const pos = trimmed.indexOf(conj);
    if (pos >= 2) {
      addIdx(pos);
    }
  }

  const semanticPick = pickBestSplit(semanticIndices, true);
  if (semanticPick) return semanticPick;

  // 第 3 層：均分兜底（避免孤字，平手偏好上短下長如 2+3）
  const allIndices: number[] = [];
  for (let i = 1; i < trimmed.length; i += 1) {
    allIndices.push(i);
  }
  return pickBestSplit(allIndices, true) || pickBestSplit(allIndices, false);
}

export function computePosterSubjectFontLayout(
  params: PosterSubjectFontParams
): PosterSubjectFontLayout {
  const trimmed = (params.subject || '').trim();
  const units = estimatePosterTextWidthUnits(trimmed);
  const wrapThreshold = params.preferWrapFourChar ? 3.2 : 4.3;
  const numberOfLines: 1 | 2 = units > wrapThreshold ? 2 : 1;
  const clampedScale = Math.max(0.85, Math.min(1.3, params.fontScale || 1));

  const splitLines =
    numberOfLines === 2
      ? splitPosterTitleTwoLines(trimmed, Boolean(params.preferWrapFourChar))
      : undefined;
  const maxSegUnits = splitLines
    ? Math.max(
        estimatePosterTextWidthUnits(splitLines[0]),
        estimatePosterTextWidthUnits(splitLines[1])
      )
    : 0;
  const isTwoByTwoWrap = Boolean(
    params.preferWrapFourChar && splitLines && maxSegUnits <= 2.2
  );
  const isCompactBalancedSplit = Boolean(splitLines && maxSegUnits <= 3.2);

  let base: number;
  if (units <= 2.2) {
    base = params.hasSubMeta ? 15.0 : 16.5;
  } else if (units <= 3.2) {
    base = params.hasSubMeta ? 13.0 : 14.5;
  } else if (isTwoByTwoWrap) {
    base = params.hasSubMeta ? 13.0 : 14.2;
  } else if (units <= 4.3) {
    base = params.hasSubMeta ? 11.8 : 12.8;
  } else if (isCompactBalancedSplit) {
    base = params.hasSubMeta ? 11.6 : 12.8;
  } else {
    base = params.hasSubMeta ? 10.2 : 11.2;
  }

  if (params.compactDensity && !isTwoByTwoWrap) {
    base *= 0.93;
  }

  const scaled = base * clampedScale;

  let maxByWidth: number;
  if (splitLines) {
    const innerWidth = Math.max(22, params.cellWidth - (isTwoByTwoWrap ? 6 : 8));
    maxByWidth = isTwoByTwoWrap
      ? innerWidth / Math.max(2.15, maxSegUnits * 1.12 + 0.15)
      : innerWidth / Math.max(2.6, maxSegUnits * 1.2 + 0.25);
  } else if (numberOfLines === 2) {
    const innerWidth = Math.max(22, params.cellWidth - 8);
    maxByWidth = innerWidth / Math.max(3.6, (units / 2) * 1.2 + 0.45);
  } else {
    const innerWidth = Math.max(24, params.cellWidth - 6);
    maxByWidth = innerWidth / Math.max(2.15, units + 0.18);
  }

  let maxByPreset: number;
  if (params.isSevenDays) {
    maxByPreset =
      units <= 2.2
        ? 14.0
        : units <= 3.2
        ? 12.0
        : isTwoByTwoWrap
        ? 12.6
        : isCompactBalancedSplit
        ? 10.8
        : 10.5;
  } else if (units <= 2.2) {
    maxByPreset = params.hasSubMeta ? 18.5 : 20.0;
  } else if (units <= 3.2) {
    maxByPreset = params.hasSubMeta ? 15.5 : 17.0;
  } else if (isTwoByTwoWrap) {
    maxByPreset = params.hasSubMeta ? 14.2 : 15.6;
  } else if (units <= 4.3) {
    maxByPreset = params.hasSubMeta ? 13.5 : 14.5;
  } else if (isCompactBalancedSplit) {
    maxByPreset = params.hasSubMeta ? 13.0 : 14.2;
  } else {
    maxByPreset = params.hasSubMeta ? 11.8 : 12.8;
  }

  const minFloor = numberOfLines === 2 ? 7.5 : params.isSevenDays ? 8.2 : 9.0;
  const finalSize =
    Math.round(Math.max(minFloor, Math.min(scaled, maxByWidth, maxByPreset)) * 10) / 10;
  const lineHeight = Math.round((finalSize + (numberOfLines === 2 ? 1.5 : 2.2)) * 10) / 10;

  return {
    fontSize: finalSize,
    lineHeight,
    numberOfLines,
    ...(splitLines ? { splitLines } : {}),
  };
}

export const POSTER_DEFAULT_EVENT_DURATION_MINUTES = 60;

export type PosterNowFocusMode = 'active' | 'noon' | 'next' | 'none';

export interface PosterNowHighlight {
  todayDayKey: TimetableDayKey;
  mode: PosterNowFocusMode;
  activePeriodKey: string | null;
  isNoonBreakActive: boolean;
  activeEventIds: string[];
  nextPeriodKey: string | null;
  nextEventIds: string[];
  activeTimeBandKeys: PosterTimeBandKey[];
  nextTimeBandKeys: PosterTimeBandKey[];
  bannerBadgeText: string | null;
  bannerMainText: string | null;
}

export function resolvePosterNowHighlight(
  timetable: LedgerTimetable,
  now: Date = new Date()
): PosterNowHighlight {
  const todayDayKey = getTimetableDayKeyForDate(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const periods = timetable.periods || [];
  const todayClasses: {
    period: TimetablePeriodSlot;
    subject: string;
    startMin: number;
    endMin: number;
    index: number;
  }[] = [];

  if (timetable.mode === 'school') {
    const dayCells = timetable.school_grid?.[todayDayKey] || {};
    periods.forEach((period, index) => {
      const subject = dayCells[period.key]?.subject?.trim() || '';
      if (!subject) return;
      const startMin = parseTimeHmToMinutes(period.startTime);
      const endMin = parseTimeHmToMinutes(period.endTime);
      if (startMin === null || endMin === null || endMin <= startMin) return;
      todayClasses.push({ period, subject, startMin, endMin, index });
    });
  }

  const activeClass =
    todayClasses.find((cls) => nowMinutes >= cls.startMin && nowMinutes < cls.endMin) || null;

  const sortedTodayRawEvents = (timetable.after_school_events || [])
    .filter((ev) => ev.day === todayDayKey)
    .sort(compareEventTimes);

  const eventStartList = sortedTodayRawEvents.map((ev) => parseTimeHmToMinutes(ev.startTime));
  const todayEvents: {
    ev: TimetableAfterSchoolEvent;
    startMin: number;
    effectiveEndMin: number;
  }[] = [];

  sortedTodayRawEvents.forEach((ev, idx) => {
    const startMin = eventStartList[idx];
    if (startMin === null) return;
    const parsedEnd = parseTimeHmToMinutes(ev.endTime);
    let effectiveEndMin: number;
    if (parsedEnd !== null && parsedEnd > startMin) {
      effectiveEndMin = parsedEnd;
    } else {
      let nextStart: number | null = null;
      for (let j = idx + 1; j < eventStartList.length; j += 1) {
        const candidate = eventStartList[j];
        if (candidate !== null && candidate > startMin) {
          nextStart = candidate;
          break;
        }
      }
      const rawEnd =
        nextStart !== null
          ? Math.min(startMin + POSTER_DEFAULT_EVENT_DURATION_MINUTES, nextStart)
          : startMin + POSTER_DEFAULT_EVENT_DURATION_MINUTES;
      effectiveEndMin = Math.min(24 * 60, rawEnd);
    }
    todayEvents.push({ ev, startMin, effectiveEndMin });
  });

  const activeEvents = todayEvents.filter(
    (item) => nowMinutes >= item.startMin && nowMinutes < item.effectiveEndMin
  );

  let isNoonBreakActive = false;
  if (timetable.mode === 'school' && !activeClass && activeEvents.length === 0) {
    const noonIdx = periods.findIndex(
      (period, idx) =>
        idx > 0 &&
        period.key === '5' &&
        periods[idx - 1]?.key !== 'early' &&
        parseInt(periods[idx - 1]?.startTime || '0', 10) < 12 &&
        parseInt(period.startTime || '0', 10) >= 12
    );
    if (noonIdx > 0) {
      const hasMorningClass = todayClasses.some((cls) => cls.index < noonIdx);
      const hasAfternoonClass = todayClasses.some((cls) => cls.index >= noonIdx);
      if (hasMorningClass && hasAfternoonClass) {
        const noonStart = parseTimeHmToMinutes(periods[noonIdx - 1]?.endTime);
        const noonEnd = parseTimeHmToMinutes(periods[noonIdx]?.startTime);
        if (
          noonStart !== null &&
          noonEnd !== null &&
          nowMinutes >= noonStart &&
          nowMinutes < noonEnd
        ) {
          isNoonBreakActive = true;
        }
      }
    }
  }

  let nextClass: (typeof todayClasses)[number] | null = null;
  let nextEvents: typeof todayEvents = [];

  if (!activeClass && activeEvents.length === 0) {
    const futureClasses = todayClasses.filter((cls) => cls.startMin > nowMinutes);
    const futureEvents = todayEvents.filter((item) => item.startMin > nowMinutes);
    let minStart = Infinity;
    futureClasses.forEach((cls) => {
      if (cls.startMin < minStart) minStart = cls.startMin;
    });
    futureEvents.forEach((item) => {
      if (item.startMin < minStart) minStart = item.startMin;
    });
    if (Number.isFinite(minStart)) {
      nextClass = futureClasses.find((cls) => cls.startMin === minStart) || null;
      nextEvents = futureEvents.filter((item) => item.startMin === minStart);
    }
  }

  const activeTimeBandSet = new Set<PosterTimeBandKey>();
  activeEvents.forEach((item) => {
    activeTimeBandSet.add(classifyPosterTimeBand(item.ev.startTime));
  });

  const nextTimeBandSet = new Set<PosterTimeBandKey>();
  nextEvents.forEach((item) => {
    nextTimeBandSet.add(classifyPosterTimeBand(item.ev.startTime));
  });

  let mode: PosterNowFocusMode = 'none';
  let bannerBadgeText: string | null = null;
  let bannerMainText: string | null = null;

  if (activeClass || activeEvents.length > 0) {
    mode = 'active';
    bannerBadgeText = '進行中';
    if (activeClass) {
      bannerMainText = `${activeClass.period.label} ${activeClass.subject} · ${activeClass.period.startTime}-${activeClass.period.endTime}${
        activeEvents.length > 0 ? ` ＋ ${activeEvents[0].ev.title}` : ''
      }`;
    } else {
      const firstEv = activeEvents[0].ev;
      const timeRange = firstEv.endTime ? `${firstEv.startTime}-${firstEv.endTime}` : firstEv.startTime;
      bannerMainText = `${firstEv.title} · ${timeRange}${
        activeEvents.length > 1 ? ` 等${activeEvents.length}項` : ''
      }`;
    }
  } else if (isNoonBreakActive) {
    mode = 'noon';
    bannerBadgeText = '午休中';
    bannerMainText = nextClass
      ? `下節 ${nextClass.period.startTime} ${nextClass.subject}`
      : '午休時間';
  } else if (nextClass) {
    mode = 'next';
    bannerBadgeText = '下一節';
    bannerMainText = `${nextClass.period.startTime} ${nextClass.period.label} ${nextClass.subject}`;
  } else if (nextEvents.length > 0) {
    mode = 'next';
    bannerBadgeText = '下一項';
    bannerMainText = `${nextEvents[0].ev.startTime} ${nextEvents[0].ev.title}${
      nextEvents.length > 1 ? ` 等${nextEvents.length}項` : ''
    }`;
  }

  return {
    todayDayKey,
    mode,
    activePeriodKey: activeClass ? activeClass.period.key : null,
    isNoonBreakActive,
    activeEventIds: activeEvents.map((item) => item.ev.id),
    nextPeriodKey: nextClass ? nextClass.period.key : null,
    nextEventIds: nextEvents.map((item) => item.ev.id),
    activeTimeBandKeys: Array.from(activeTimeBandSet),
    nextTimeBandKeys: Array.from(nextTimeBandSet),
    bannerBadgeText,
    bannerMainText,
  };
}

