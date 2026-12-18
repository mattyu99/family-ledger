import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { LedgerTimetable, Profile } from '../types/database';
import {
  getTargetDisplayDate,
  getTimetableDayKeyForDate,
  resolveDayScheduleSummary,
  TIMETABLE_DAY_LABELS,
} from './timetable';
import {
  isNotificationSupported,
  requestNotificationPermission,
} from './billingNotifications';
import { PushNotificationPayload } from './pushDispatcher';

const TIMETABLE_NOTIF_PREFS_KEY = '@family_ledger_timetable_notification_prefs_v1';

export type TimetableReminderTimePreset = '19:30' | '20:00' | '20:30' | '21:00' | '21:30';

export const TIMETABLE_REMINDER_TIME_OPTIONS: TimetableReminderTimePreset[] = [
  '19:30',
  '20:00',
  '20:30',
  '21:00',
  '21:30',
];

export interface TimetableNotificationPreferences {
  enabled: boolean;
  reminderTime: TimetableReminderTimePreset;
  followedMemberIds: string[]; // 空陣列 = 智慧自動（學生只看本人，家長看全家）
}

export const DEFAULT_TIMETABLE_NOTIFICATION_PREFS: TimetableNotificationPreferences = {
  enabled: false,
  reminderTime: '20:30',
  followedMemberIds: [],
};

const VALID_TIMETABLE_TIMES = new Set<string>(TIMETABLE_REMINDER_TIME_OPTIONS);

export function parseTimetableReminderTime(timeStr?: string): { hour: number; minute: number } {
  if (!timeStr || !VALID_TIMETABLE_TIMES.has(timeStr)) {
    return { hour: 20, minute: 30 };
  }
  const [hh, mm] = timeStr.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) {
    return { hour: 20, minute: 30 };
  }
  return { hour: hh, minute: mm };
}

export async function getTimetableNotificationPrefs(): Promise<TimetableNotificationPreferences> {
  try {
    const raw = await AsyncStorage.getItem(TIMETABLE_NOTIF_PREFS_KEY);
    if (!raw) return { ...DEFAULT_TIMETABLE_NOTIFICATION_PREFS };
    const parsed = JSON.parse(raw) as Partial<TimetableNotificationPreferences>;
    return {
      enabled: Boolean(parsed.enabled),
      reminderTime:
        parsed.reminderTime && VALID_TIMETABLE_TIMES.has(parsed.reminderTime)
          ? parsed.reminderTime
          : DEFAULT_TIMETABLE_NOTIFICATION_PREFS.reminderTime,
      followedMemberIds: Array.isArray(parsed.followedMemberIds)
        ? parsed.followedMemberIds.filter((id): id is string => typeof id === 'string' && Boolean(id))
        : [],
    };
  } catch {
    return { ...DEFAULT_TIMETABLE_NOTIFICATION_PREFS };
  }
}

export async function saveTimetableNotificationPrefs(
  partial: Partial<TimetableNotificationPreferences>
): Promise<TimetableNotificationPreferences> {
  const current = await getTimetableNotificationPrefs();
  const next: TimetableNotificationPreferences = {
    ...current,
    ...partial,
  };
  try {
    await AsyncStorage.setItem(TIMETABLE_NOTIF_PREFS_KEY, JSON.stringify(next));
  } catch (err) {
    console.warn('[TimetableNotification] 儲存課表提醒設定失敗:', err);
  }
  return next;
}

export type TimetableAudienceMode = 'student_self' | 'family_all' | 'custom';

export function resolveFollowedTimetables(
  timetables: LedgerTimetable[],
  currentUser?: Profile | null,
  followedMemberIds: string[] = []
): { mode: TimetableAudienceMode; items: LedgerTimetable[] } {
  const active = (timetables || [])
    .filter((t) => !t.is_archived)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  if (Array.isArray(followedMemberIds) && followedMemberIds.length > 0) {
    const allowSet = new Set(followedMemberIds);
    return {
      mode: 'custom',
      items: active.filter((t) => allowSet.has(t.member_id)),
    };
  }

  const isAdmin = currentUser?.role === 'owner' || currentUser?.role === 'admin';
  const mySchoolTimetables =
    !isAdmin && currentUser?.id
      ? active.filter((t) => t.member_id === currentUser.id && t.mode === 'school')
      : [];

  if (mySchoolTimetables.length > 0) {
    return {
      mode: 'student_self',
      items: active.filter((t) => t.member_id === currentUser?.id),
    };
  }

  return {
    mode: 'family_all',
    items: active,
  };
}

export interface TimetableEveNotificationPayload {
  mode: TimetableAudienceMode;
  dayLabel: string;
  title: string;
  body: string;
  pickupCountForMe: number;
}

/**
 * 產生指定隔日之「前一晚課表與接送提醒」文案（自動區分孩子個人整理書包與家長全家接送）
 */
export function buildTimetableEveNotificationPayload(params: {
  timetables: LedgerTimetable[];
  members: Profile[];
  currentUser?: Profile | null;
  targetDate: Date;
  followedMemberIds?: string[];
}): TimetableEveNotificationPayload | null {
  const { timetables, members, currentUser, targetDate, followedMemberIds = [] } = params;
  const { mode, items } = resolveFollowedTimetables(timetables, currentUser, followedMemberIds);
  if (items.length === 0) return null;

  const dayKey = getTimetableDayKeyForDate(targetDate);
  const dayLabel = TIMETABLE_DAY_LABELS[dayKey];
  const currentUserId = currentUser?.id;

  const summaries = items.map((tt) =>
    resolveDayScheduleSummary(tt, targetDate, members, currentUserId)
  );
  const meaningful = summaries.filter(
    (s) =>
      s.schoolClasses.length > 0 ||
      s.events.length > 0 ||
      s.dayOverrides.length > 0
  );
  if (meaningful.length === 0) return null;

  let pickupCountForMe = 0;
  meaningful.forEach((s) => {
    s.events.forEach((ev) => {
      if (ev.isPickupByCurrentUser) pickupCountForMe += 1;
    });
  });

  if (mode === 'student_self') {
    const primary = meaningful[0];
    const parts: string[] = [];
    if (primary.bringReminders.length > 0) {
      parts.push(`🎒 準備：${primary.bringReminders.join('、')}`);
    }
    if (primary.dismissalInfo.time) {
      const label = primary.dismissalInfo.label ? `(${primary.dismissalInfo.label})` : '';
      parts.push(`🕔 ${primary.dismissalInfo.time} 放學${label}`);
    }
    if (primary.events.length > 0) {
      const evStr = primary.events
        .map((ev) => {
          const timeRange = ev.endTime ? `${ev.startTime}~${ev.endTime}` : ev.startTime;
          const pickupNote = ev.pickupMemberName
            ? `(${ev.pickupMemberName}接)`
            : ev.pickupMode === 'self'
            ? '(自行返家)'
            : '';
          return `${timeRange} ${ev.title}${pickupNote}`;
        })
        .join('；');
      parts.push(`🌙 課後：${evStr}`);
    }
    if (primary.dayOverrides.length > 0) {
      parts.push(`📌 異動：${primary.dayOverrides.map((o) => o.note).join('；')}`);
    }
    if (primary.nearestExam && primary.nearestExam.daysRemaining <= 7) {
      const dayText =
        primary.nearestExam.daysRemaining === 0
          ? '就在明天'
          : `倒數 ${primary.nearestExam.daysRemaining} 天`;
      parts.push(`🎯 ${primary.nearestExam.title}${dayText}`);
    }

    return {
      mode,
      dayLabel,
      title: `🎒 明天（${dayLabel}）上學與書包提醒`,
      body: parts.join('\n') || `${dayLabel}正常上課，祝學習順利！`,
      pickupCountForMe: 0,
    };
  }

  // 家長全家 / 自訂追蹤視角
  const lines = meaningful.map((s) => {
    const shortName = s.memberName.replace(/\s*\(.*?\)\s*/g, '').trim() || s.memberName;
    const segments: string[] = [];

    if (s.bringReminders.length > 0) {
      segments.push(s.bringReminders.slice(0, 2).join('、'));
    }
    if (s.timetable.mode === 'school' && s.dismissalInfo.time) {
      segments.push(`${s.dismissalInfo.time} 放學`);
    }
    if (s.events.length > 0) {
      const evSummary = s.events
        .map((ev) => {
          const timeStr = ev.endTime || ev.startTime;
          const pickupTag = ev.isPickupByCurrentUser
            ? '【🚗 輪到你接】'
            : ev.pickupMemberName
            ? `(${ev.pickupMemberName}接)`
            : ev.pickupMode === 'self'
            ? '(自返)'
            : '';
          return `${timeStr} ${ev.title}${pickupTag}`;
        })
        .join('、');
      segments.push(evSummary);
    }
    if (s.dayOverrides.length > 0) {
      segments.push(`📌 ${s.dayOverrides[0].note}`);
    }

    return `• ${shortName}：${segments.join(' · ')}`;
  });

  const titleSuffix = pickupCountForMe > 0 ? ` · 🚗 需接送 ${pickupCountForMe} 趟` : '';
  return {
    mode,
    dayLabel,
    title: `🎒 明日家庭課表（${dayLabel}）${titleSuffix}`,
    body: lines.join('\n'),
    pickupCountForMe,
  };
}

export async function cancelTimetableScheduledNotifications(): Promise<void> {
  if (!isNotificationSupported()) return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const item of scheduled) {
      if (item.content.data?.type === 'timetable_eve_reminder') {
        await Notifications.cancelScheduledNotificationAsync(item.identifier);
      }
    }
  } catch (err) {
    console.warn('[TimetableNotification] 取消課表排程失敗:', err);
  }
}

/**
 * 排程未來 7 天每日晚上之「明日課表與接送提醒」（僅在開啟且為行動端時執行）
 */
export async function scheduleTimetableReminderNotifications(
  timetables: LedgerTimetable[],
  members: Profile[],
  currentUser?: Profile | null,
  explicitPrefs?: Partial<TimetableNotificationPreferences>,
  now: Date = new Date()
): Promise<number> {
  if (!isNotificationSupported()) return 0;

  try {
    const basePrefs = await getTimetableNotificationPrefs();
    const prefs: TimetableNotificationPreferences = explicitPrefs
      ? { ...basePrefs, ...explicitPrefs }
      : basePrefs;

    if (!prefs.enabled) {
      await cancelTimetableScheduledNotifications();
      return 0;
    }

    const hasPermission = await requestNotificationPermission();
    if (!hasPermission) return 0;

    await cancelTimetableScheduledNotifications();

    const { hour, minute } = parseTimetableReminderTime(prefs.reminderTime);
    let scheduledCount = 0;

    // 排程未來 7 晚（當晚提醒隔天的課表）
    for (let offset = 0; offset < 7; offset++) {
      const fireDate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + offset,
        hour,
        minute,
        0,
        0
      );
      if (fireDate.getTime() <= now.getTime()) continue;

      const targetDate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + offset + 1,
        0,
        0,
        0,
        0
      );

      const payload = buildTimetableEveNotificationPayload({
        timetables,
        members,
        currentUser,
        targetDate,
        followedMemberIds: prefs.followedMemberIds,
      });
      if (!payload) continue;

      await Notifications.scheduleNotificationAsync({
        content: {
          title: payload.title,
          body: payload.body,
          sound: true,
          data: { type: 'timetable_eve_reminder', dayLabel: payload.dayLabel },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: fireDate,
        },
      });
      scheduledCount += 1;
    }

    return scheduledCount;
  } catch (err) {
    console.warn('[TimetableNotification] 排程課表推播失敗:', err);
    return 0;
  }
}

export async function sendTestTimetableNotification(
  timetables: LedgerTimetable[],
  members: Profile[],
  currentUser?: Profile | null,
  explicitPrefs?: Partial<TimetableNotificationPreferences>,
  now: Date = new Date()
): Promise<{ sent: boolean; previewTitle: string; previewBody: string }> {
  const basePrefs = await getTimetableNotificationPrefs();
  const prefs: TimetableNotificationPreferences = explicitPrefs
    ? { ...basePrefs, ...explicitPrefs }
    : basePrefs;

  let preview: TimetableEveNotificationPayload | null = null;
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = getTargetDisplayDate(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset - 1),
      true
    );
    preview = buildTimetableEveNotificationPayload({
      timetables,
      members,
      currentUser,
      targetDate: candidate,
      followedMemberIds: prefs.followedMemberIds,
    });
    if (preview) break;
  }

  const previewTitle = preview?.title || '🎒 明日家庭課表提醒 (預覽)';
  const previewBody =
    preview?.body || '目前 7 天內暫無排定課表，建立課表與接送行程後就會依您的設定自動提醒！';

  if (!isNotificationSupported()) {
    return { sent: false, previewTitle, previewBody };
  }

  try {
    const hasPermission = await requestNotificationPermission();
    if (!hasPermission) {
      return { sent: false, previewTitle, previewBody };
    }
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${previewTitle} (測試)`,
        body: previewBody,
        sound: true,
        data: { test: true, type: 'timetable_eve_reminder' },
      },
      trigger: null,
    });
    return { sent: true, previewTitle, previewBody };
  } catch (err) {
    console.warn('[TimetableNotification] 發送測試課表提醒失敗:', err);
    return { sent: false, previewTitle, previewBody };
  }
}

/**
 * 當某位家人臨時改派接送人時，產生精準發送給「新接送家人」之跨裝置推播負載
 */
export function buildPickupReassignmentPushPayload(params: {
  ledgerId: string;
  actorName: string;
  actorMemberId?: string | null;
  studentName: string;
  dateLabel: string;
  eventTitle: string;
  eventTime?: string;
  newPickupMemberId?: string | null;
  previousPickupMemberId?: string | null;
}): PushNotificationPayload | null {
  const {
    ledgerId,
    actorName,
    actorMemberId,
    studentName,
    dateLabel,
    eventTitle,
    eventTime,
    newPickupMemberId,
    previousPickupMemberId,
  } = params;

  if (!ledgerId || !newPickupMemberId) return null;
  if (actorMemberId && newPickupMemberId === actorMemberId) return null;
  if (previousPickupMemberId && newPickupMemberId === previousPickupMemberId) return null;

  const cleanActor = (actorName || '家人').replace(/\s*\(.*?\)\s*/g, '').trim();
  const cleanStudent = (studentName || '孩子').replace(/\s*\(.*?\)\s*/g, '').trim();
  const timePart = eventTime ? ` (${eventTime})` : '';

  return {
    ledgerId,
    senderName: cleanActor,
    targetMemberId: newPickupMemberId,
    type: 'timetable_pickup_changed',
    title: '🚗 接送排班臨時異動通知',
    body: `${cleanActor} 已將 ${dateLabel} 接「${cleanStudent}」的行程改派給您：${eventTitle}${timePart}`,
    data: {
      studentName: cleanStudent,
      dateLabel,
      eventTitle,
    },
  };
}
