const mockScheduleNotificationAsync = jest.fn(() => Promise.resolve('mock-tt-id'));
const mockCancelScheduledNotificationAsync = jest.fn(() => Promise.resolve());
const mockGetAllScheduledNotificationsAsync = jest.fn((): Promise<any[]> => Promise.resolve([]));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
  requestPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
  getAllScheduledNotificationsAsync: mockGetAllScheduledNotificationsAsync,
  cancelScheduledNotificationAsync: mockCancelScheduledNotificationAsync,
  scheduleNotificationAsync: mockScheduleNotificationAsync,
  SchedulableTriggerInputTypes: {
    DATE: 'date',
  },
  IosAuthorizationStatus: {
    PROVISIONAL: 3,
  },
}));

import { createEmptyTimetable } from '../timetable';
import {
  buildPickupReassignmentPushPayload,
  buildTimetableEveNotificationPayload,
  parseTimetableReminderTime,
  resolveFollowedTimetables,
  scheduleTimetableReminderNotifications,
} from '../timetableNotifications';
import { LedgerTimetable, Profile } from '../../types/database';

const LEDGER_ID = '11111111-1111-4111-8111-111111111111';
const DAD_ID = '22222222-2222-4222-8222-222222222221';
const MOM_ID = '22222222-2222-4222-8222-222222222222';
const KID3_ID = '22222222-2222-4222-8222-222222222223';
const KID1_ID = '22222222-2222-4222-8222-222222222224';

const MEMBERS: Profile[] = [
  { id: DAD_ID, display_name: '智爸 (爸爸)', avatar_url: '👨', role: 'owner' },
  { id: MOM_ID, display_name: '瑩媽 (媽媽)', avatar_url: '👩', role: 'member' },
  { id: KID3_ID, display_name: '洋洋 (國三)', avatar_url: '👦', role: 'member' },
  { id: KID1_ID, display_name: '豆豆 (國一)', avatar_url: '👧', role: 'member' },
];

function buildSampleTimetables(): LedgerTimetable[] {
  const kid3 = createEmptyTimetable({
    ledgerId: LEDGER_ID,
    memberId: KID3_ID,
    title: '115上 · 國三衝刺課表',
    preset: 'junior_high',
    sortOrder: 1,
  });
  kid3.school_grid.wed = {
    '2': { subject: '體育' },
    '4': { subject: '理化實驗' },
    '8': { subject: '數學輔導' },
  };
  kid3.after_school_events = [
    {
      id: 'ev-kid3-wed',
      day: 'wed',
      title: '數學衝刺班',
      startTime: '18:30',
      endTime: '21:00',
      pickupMode: 'member',
      pickupMemberId: DAD_ID,
    },
  ];
  kid3.exam_countdowns = [
    { id: 'ex-1', title: '第三次段考', date: '2026-12-20' },
  ];

  const kid1 = createEmptyTimetable({
    ledgerId: LEDGER_ID,
    memberId: KID1_ID,
    title: '115上 · 國一課表',
    preset: 'junior_high',
    sortOrder: 2,
  });
  kid1.school_grid.wed = {
    '1': { subject: '音樂' },
    '7': { subject: '國文' },
  };
  kid1.after_school_events = [
    {
      id: 'ev-kid1-wed',
      day: 'wed',
      title: '鋼琴練習',
      startTime: '18:00',
      endTime: '19:00',
      pickupMode: 'member',
      pickupMemberId: MOM_ID,
    },
  ];

  const dadSchedule = createEmptyTimetable({
    ledgerId: LEDGER_ID,
    memberId: DAD_ID,
    title: '爸爸運動排程',
    preset: 'adult_schedule',
    sortOrder: 3,
  });
  dadSchedule.after_school_events = [
    {
      id: 'ev-dad-thu',
      day: 'thu',
      title: '社區羽球',
      startTime: '20:00',
      endTime: '21:30',
      pickupMode: 'none',
    },
  ];

  return [kid3, kid1, dadSchedule];
}

describe('timetableNotifications 分角色推播與換手通知測試', () => {
  test('parseTimetableReminderTime 能安全解析有效與預設鐘點', () => {
    expect(parseTimetableReminderTime('19:30')).toEqual({ hour: 19, minute: 30 });
    expect(parseTimetableReminderTime('21:30')).toEqual({ hour: 21, minute: 30 });
    expect(parseTimetableReminderTime('invalid')).toEqual({ hour: 20, minute: 30 });
  });

  test('resolveFollowedTimetables 依成員身分自動區分學生本人、家長全家與自訂名單', () => {
    const list = buildSampleTimetables();

    const kidView = resolveFollowedTimetables(list, MEMBERS[2], []);
    expect(kidView.mode).toBe('student_self');
    expect(kidView.items).toHaveLength(1);
    expect(kidView.items[0].member_id).toBe(KID3_ID);

    const dadView = resolveFollowedTimetables(list, MEMBERS[0], []);
    expect(dadView.mode).toBe('family_all');
    expect(dadView.items).toHaveLength(3);

    const customView = resolveFollowedTimetables(list, MEMBERS[0], [KID1_ID]);
    expect(customView.mode).toBe('custom');
    expect(customView.items).toHaveLength(1);
    expect(customView.items[0].member_id).toBe(KID1_ID);
  });

  test('buildTimetableEveNotificationPayload 能區分孩子整理書包與家長接送高亮文案，空白日回傳 null', () => {
    const list = buildSampleTimetables();
    const wedDate = new Date(2026, 11, 16, 0, 0, 0); // 2026-12-16 週三
    const sunDate = new Date(2026, 11, 20, 0, 0, 0); // 2026-12-20 週日無任何課程

    // 1. 國三孩子手機：只看自己準備書包、含第8節放學、近期段考提醒
    const kidPayload = buildTimetableEveNotificationPayload({
      timetables: list,
      members: MEMBERS,
      currentUser: MEMBERS[2],
      targetDate: wedDate,
    });
    expect(kidPayload).not.toBeNull();
    expect(kidPayload?.mode).toBe('student_self');
    expect(kidPayload?.title).toContain('明天（週三）上學與書包提醒');
    expect(kidPayload?.body).toContain('穿運動服');
    expect(kidPayload?.body).toContain('帶實驗本');
    expect(kidPayload?.body).toContain('16:55 放學(含第8節)');
    expect(kidPayload?.body).toContain('第三次段考倒數 4 天');
    expect(kidPayload?.body).not.toContain('豆豆');

    // 2. 爸爸手機：全家彙整並標亮輪到自己接送的趟數
    const dadPayload = buildTimetableEveNotificationPayload({
      timetables: list,
      members: MEMBERS,
      currentUser: MEMBERS[0],
      targetDate: wedDate,
    });
    expect(dadPayload).not.toBeNull();
    expect(dadPayload?.mode).toBe('family_all');
    expect(dadPayload?.pickupCountForMe).toBe(1);
    expect(dadPayload?.title).toContain('需接送 1 趟');
    expect(dadPayload?.body).toContain('洋洋');
    expect(dadPayload?.body).toContain('🚗 輪到你接');
    expect(dadPayload?.body).toContain('豆豆');
    expect(dadPayload?.body).toContain('瑩媽接');

    // 3. 週日無課日回傳 null
    const emptyPayload = buildTimetableEveNotificationPayload({
      timetables: list,
      members: MEMBERS,
      currentUser: MEMBERS[0],
      targetDate: sunDate,
    });
    expect(emptyPayload).toBeNull();
  });

  test('buildPickupReassignmentPushPayload 僅在改派給其他家人時產生精準推播負載', () => {
    // 自己改派給自己不通知
    expect(
      buildPickupReassignmentPushPayload({
        ledgerId: LEDGER_ID,
        actorName: '智爸',
        actorMemberId: DAD_ID,
        studentName: '洋洋',
        dateLabel: '12/18',
        eventTitle: '數學衝刺班',
        newPickupMemberId: DAD_ID,
      })
    ).toBeNull();

    // 未變更接送人不重複通知
    expect(
      buildPickupReassignmentPushPayload({
        ledgerId: LEDGER_ID,
        actorName: '智爸',
        actorMemberId: DAD_ID,
        studentName: '洋洋',
        dateLabel: '12/18',
        eventTitle: '數學衝刺班',
        newPickupMemberId: MOM_ID,
        previousPickupMemberId: MOM_ID,
      })
    ).toBeNull();

    // 爸爸臨時加班改派給媽媽，應精準投遞給媽媽裝置
    const push = buildPickupReassignmentPushPayload({
      ledgerId: LEDGER_ID,
      actorName: '智爸 (爸爸)',
      actorMemberId: DAD_ID,
      studentName: '洋洋 (國三)',
      dateLabel: '12/18',
      eventTitle: '英文寫作模擬考',
      eventTime: '21:00',
      newPickupMemberId: MOM_ID,
      previousPickupMemberId: DAD_ID,
    });
    expect(push).not.toBeNull();
    expect(push?.targetMemberId).toBe(MOM_ID);
    expect(push?.type).toBe('timetable_pickup_changed');
    expect(push?.body).toContain('智爸 已將 12/18 接「洋洋」的行程改派給您：英文寫作模擬考 (21:00)');
  });

  test('scheduleTimetableReminderNotifications 僅清理與排程課表提醒，絕不誤刪其他通知', async () => {
    jest.clearAllMocks();
    mockGetAllScheduledNotificationsAsync.mockResolvedValueOnce([
      { identifier: 'keep-memo', content: { data: { type: 'memo_reminder' } } } as any,
      { identifier: 'old-tt', content: { data: { type: 'timetable_eve_reminder' } } } as any,
    ]);

    const list = buildSampleTimetables();
    const monMorning = new Date(2026, 11, 14, 10, 0, 0); // 2026-12-14 週一早上
    const scheduledCount = await scheduleTimetableReminderNotifications(
      list,
      MEMBERS,
      MEMBERS[0],
      { enabled: true, reminderTime: '20:30', followedMemberIds: [] },
      monMorning
    );

    expect(mockCancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    expect(mockCancelScheduledNotificationAsync).toHaveBeenCalledWith('old-tt');
    // 未來 7 晚中，週三與週四有課（週二晚推週三、週三晚推週四）共 2 則
    expect(scheduledCount).toBe(2);
    expect(mockScheduleNotificationAsync).toHaveBeenCalledTimes(2);
  });
});
