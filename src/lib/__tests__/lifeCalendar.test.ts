import { LedgerTimetable, Profile, Transaction } from '../../types/database';
import {
  buildDayTimelineModel,
  buildLifeCalendarData,
  buildMiniCalendarMatrix,
  buildSingleDayCalendarSection,
  computeLifeTabBadgeCount,
  filterWeeklyTimetablesByScope,
} from '../lifeCalendar';

const members: Profile[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    display_name: '爸爸',
    avatar_url: '👨',
    role: 'owner',
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    display_name: '小寶',
    avatar_url: '👦',
    role: 'member',
  },
];

const makeMemo = (overrides: Partial<Transaction>): Transaction => ({
  id: overrides.id || '10000000-0000-4000-8000-000000000001',
  ledger_id: '20000000-0000-4000-8000-000000000001',
  type: 'memo',
  amount: 0,
  paid_by: members[0].id,
  creator_id: members[0].id,
  category_id: '30000000-0000-4000-8000-000000000001',
  transacted_at: '2026-12-21T08:00:00.000Z',
  created_at: '2026-12-21T08:00:00.000Z',
  is_settled: false,
  reminder_target: 'family',
  ...overrides,
});

const makeTimetable = (): LedgerTimetable => ({
  id: '40000000-0000-4000-8000-000000000001',
  ledger_id: '20000000-0000-4000-8000-000000000001',
  member_id: members[1].id,
  title: '115上 · 國小課表',
  mode: 'school',
  is_archived: false,
  sort_order: 1,
  periods: [
    { key: '1', label: '第一節', startTime: '08:40', endTime: '09:20' },
  ],
  school_grid: {
    mon: {
      '1': { subject: '數學' },
    },
    tue: {
      '1': { subject: '國語' },
    },
  },
  after_school_events: [
    {
      id: 'ev-1',
      day: 'mon',
      startTime: '17:00',
      endTime: '18:30',
      title: '英語補習班',
      pickupMode: 'member',
      pickupMemberId: members[0].id,
    },
  ],
  subject_rules: [],
  exam_countdowns: [
    { id: 'ex-1', title: '期末考', date: '2027-01-12' },
  ],
  day_overrides: [
    {
      id: 'ov-1',
      date: '2027-01-05',
      note: '校外教學提早放學',
      dismissalTimeOverride: '15:00',
    },
  ],
  created_at: '2026-12-01T00:00:00.000Z',
});

describe('lifeCalendar', () => {
  const now = new Date(2026, 11, 21, 9, 0, 0); // 2026-12-21 (週一)

  it('正確分類逾期、近 7 天、7 天後無上限預定事項與忽略無日期待辦', () => {
    const txs: Transaction[] = [
      makeMemo({
        id: 'm-overdue',
        note: '繳水電費',
        reminder_date: '2026-12-19',
      }),
      makeMemo({
        id: 'm-today',
        note: '買牛奶',
        reminder_date: '2026-12-21',
      }),
      makeMemo({
        id: 'm-day5',
        note: '領包裹',
        reminder_date: '2026-12-26',
      }),
      makeMemo({
        id: 'm-future',
        note: '牙醫回診',
        reminder_date: '2027-01-20',
      }),
      makeMemo({
        id: 'm-undated',
        note: '沒有日期的家務',
      }),
      makeMemo({
        id: 'm-settled',
        note: '已完成的待辦',
        reminder_date: '2026-12-21',
        is_settled: true,
      }),
    ];

    const data = buildLifeCalendarData({
      transactions: txs,
      timetables: [makeTimetable()],
      members,
      currentUser: members[0],
      scope: 'all',
      now,
      nearDays: 7,
    });

    expect(data.todayYmd).toBe('2026-12-21');
    expect(data.tomorrowYmd).toBe('2026-12-22');
    expect(data.overdueTodos.map((t) => t.id)).toEqual(['m-overdue']);
    expect(data.nearDaySections).toHaveLength(7);
    expect(data.nearDaySections[0].todos.map((t) => t.id)).toEqual(['m-today']);
    expect(data.nearDaySections[0].timetableSummaries).toHaveLength(1);
    expect(data.nearDaySections[5].todos.map((t) => t.id)).toEqual(['m-day5']);

    // 7 天後包含 2027-01-05 異動、2027-01-12 段考、2027-01-20 回診（無上限排序）
    expect(data.futureSections.map((s) => s.dateYmd)).toEqual([
      '2027-01-05',
      '2027-01-12',
      '2027-01-20',
    ]);
    expect(data.futureSections[0].hasAnyOverride).toBe(true);
    expect(data.futureSections[1].examsOnDate[0].title).toBe('期末考');
    expect(data.futureSections[2].todos[0].id).toBe('m-future');

    // 色點集合應含待辦、段考與異動，但不含無日期待辦或已完成
    expect(data.eventDotDateSet.has('2026-12-19')).toBe(true);
    expect(data.eventDotDateSet.has('2026-12-21')).toBe(true);
    expect(data.eventDotDateSet.has('2027-01-05')).toBe(true);
    expect(data.eventDotDateSet.has('2027-01-12')).toBe(true);
    expect(data.eventDotDateSet.has('2027-01-20')).toBe(true);
  });

  it('scope === mine 保留本人個人專屬與本人記錄的全家提醒，並保留本人課表或負責接送的課表', () => {
    const txs: Transaction[] = [
      makeMemo({
        id: 'm-family-mine',
        note: '我記的全家牙醫提醒',
        reminder_date: '2026-12-21',
        reminder_target: 'family',
        paid_by: members[0].id,
      }),
      makeMemo({
        id: 'm-family-other',
        note: '別人記的全家採買',
        reminder_date: '2026-12-21',
        reminder_target: 'family',
        paid_by: members[1].id,
      }),
      makeMemo({
        id: 'm-family-creator-fallback',
        note: '無記錄成員但由我建立的全家提醒',
        reminder_date: '2026-12-21',
        reminder_target: 'family',
        paid_by: '',
        creator_id: members[0].id,
      }),
      makeMemo({
        id: 'm-my-personal',
        note: '我的個人提醒',
        reminder_date: '2026-12-21',
        reminder_target: 'personal',
        paid_by: members[0].id,
      }),
      makeMemo({
        id: 'm-other-personal',
        note: '別人的提醒',
        reminder_date: '2026-12-21',
        reminder_target: 'personal',
        paid_by: members[1].id,
      }),
    ];

    const data = buildLifeCalendarData({
      transactions: txs,
      timetables: [makeTimetable()],
      members,
      currentUser: members[0],
      scope: 'mine',
      now,
    });

    expect(data.nearDaySections[0].todos.map((t) => t.id)).toEqual([
      'm-family-mine',
      'm-family-creator-fallback',
      'm-my-personal',
    ]);
    // 週一爸爸有負責接送英語補習班，故應顯示
    expect(data.nearDaySections[0].timetableSummaries).toHaveLength(1);
    // 週二無爸爸接送，故不應顯示
    expect(data.nearDaySections[1].timetableSummaries).toHaveLength(0);
  });

  it('buildSingleDayCalendarSection 正確回傳跨月未來日期之對應星期課表與待辦', () => {
    const section = buildSingleDayCalendarSection({
      dateYmd: '2027-01-12', // 週二
      transactions: [
        makeMemo({
          id: 'm-jan12',
          note: '準備期末考文具',
          reminder_date: '2027-01-12',
        }),
      ],
      timetables: [makeTimetable()],
      members,
      currentUser: members[0],
      scope: 'all',
      now,
    });

    expect(section.dayKey).toBe('tue');
    expect(section.todos.map((t) => t.id)).toEqual(['m-jan12']);
    expect(section.examsOnDate.map((e) => e.title)).toEqual(['期末考']);
    expect(section.timetableSummaries[0].schoolClasses[0].cell.subject).toBe('國語');
  });

  it('buildMiniCalendarMatrix 每一列嚴格維持 7 欄且首尾日期星期對齊', () => {
    const weeks = buildMiniCalendarMatrix(2026, 11); // 2026 年 12 月 (週二開始)
    expect(weeks.length).toBeGreaterThanOrEqual(5);
    weeks.forEach((week) => {
      expect(week).toHaveLength(7);
    });
    expect(weeks[0][0]).toBeNull();
    expect(weeks[0][1]).toBeNull();
    expect(weeks[0][2]).toBe('2026-12-01');
    const lastWeek = weeks[weeks.length - 1];
    expect(lastWeek[4]).toBe('2026-12-31'); // 週四
    expect(lastWeek[5]).toBeNull();
    expect(lastWeek[6]).toBeNull();
  });

  it('computeLifeTabBadgeCount 正確統計急迫待辦與進行中互動看板', () => {
    const txs: Transaction[] = [
      makeMemo({ id: 'b1', note: '逾期', reminder_date: '2026-12-20' }),
      makeMemo({ id: 'b2', note: '今日', reminder_date: '2026-12-21' }),
      makeMemo({ id: 'b3', note: '未來', reminder_date: '2026-12-25' }),
      makeMemo({ id: 'b4', note: '已完成', reminder_date: '2026-12-21', is_settled: true }),
      makeMemo({
        id: 'b5',
        note: '[🧋 點餐開團] 珍奶團\n- [ ] 爸爸 珍奶',
      }),
    ];

    expect(computeLifeTabBadgeCount(txs, members[0].id, now)).toBe(3);
  });

  it('行事曆 1 行待辦標題優先顯示真實內容摘要而非泛用分類名', () => {
    const txs: Transaction[] = [
      makeMemo({
        id: 'm-cat-generic',
        note: '繳社區管理費與水電帳單',
        reminder_date: '2026-12-21',
        category: {
          id: '30000000-0000-4000-8000-000000000001',
          ledger_id: '20000000-0000-4000-8000-000000000001',
          name: '生活備忘',
          type: 'memo',
          icon: '📋',
          color: '#F59E0B',
        } as any,
      }),
      makeMemo({
        id: 'm-group-order',
        note: '[🧋 點餐開團] 週五飲料團\n- [ ] 爸爸 珍奶微糖',
        reminder_date: '2026-12-21',
        category: {
          id: '30000000-0000-4000-8000-000000000001',
          ledger_id: '20000000-0000-4000-8000-000000000001',
          name: '生活備忘',
          type: 'memo',
          icon: '📋',
          color: '#F59E0B',
        } as any,
      }),
    ];

    const data = buildLifeCalendarData({
      transactions: txs,
      timetables: [],
      members,
      currentUser: members[0],
      scope: 'all',
      now,
    });

    const todayTodos = data.nearDaySections[0].todos;
    const genericItem = todayTodos.find((t) => t.id === 'm-cat-generic');
    const orderItem = todayTodos.find((t) => t.id === 'm-group-order');

    expect(genericItem?.title).toBe('繳社區管理費與水電帳單');
    expect(genericItem?.tagLabel).toBeUndefined();
    expect(orderItem?.title).toBe('週五飲料團');
    expect(orderItem?.tagLabel).toContain('點餐開團');
  });

  it('filterWeeklyTimetablesByScope 正確排除封存課表並依 all / mine 篩選', () => {
    const childTimetable = makeTimetable();
    const dadTimetable: LedgerTimetable = {
      ...makeTimetable(),
      id: '40000000-0000-4000-8000-000000000002',
      member_id: members[0].id,
      title: '爸爸運動行程',
      mode: 'schedule',
      is_archived: false,
    };
    const archivedDadTimetable: LedgerTimetable = {
      ...makeTimetable(),
      id: '40000000-0000-4000-8000-000000000003',
      member_id: members[0].id,
      title: '舊學期課表',
      is_archived: true,
    };

    const allList = [childTimetable, dadTimetable, archivedDadTimetable];
    expect(filterWeeklyTimetablesByScope(allList, 'all', members[0].id).map((t) => t.id)).toEqual([
      childTimetable.id,
      dadTimetable.id,
    ]);
    expect(filterWeeklyTimetablesByScope(allList, 'mine', members[0].id).map((t) => t.id)).toEqual([
      dadTimetable.id,
    ]);
    // 若該成員沒有任何個人課表，mine 應回傳空陣列
    expect(filterWeeklyTimetablesByScope([dadTimetable, archivedDadTimetable], 'mine', members[1].id)).toEqual([]);
  });

  it('進行中週期記事應在行事曆預標未來週期提醒日，且紅點計數仍僅算當期 1 筆', () => {
    const recurringMemo = makeMemo({
      id: 'rec-milk',
      note: '洋領鮮奶',
      reminder_date: '2026-12-21',
      reminder_calendar: 'solar',
      reminder_repeat: 'weekly',
    });

    const data = buildLifeCalendarData({
      transactions: [recurringMemo],
      timetables: [],
      members,
      currentUser: members[0],
      scope: 'all',
      now,
    });

    expect(data.eventDotDateSet.has('2026-12-21')).toBe(true);
    expect(data.eventDotDateSet.has('2026-12-28')).toBe(true);
    expect(data.eventDotDateSet.has('2027-01-04')).toBe(true);
    expect(computeLifeTabBadgeCount([recurringMemo], members[0].id, now)).toBe(1);

    const nextWeekDetail = buildSingleDayCalendarSection({
      dateYmd: '2026-12-28',
      transactions: [recurringMemo],
      timetables: [],
      members,
      currentUser: members[0],
      scope: 'all',
      now,
    });
    expect(nextWeekDetail.todos.some((t) => t.tx.id === 'rec-milk' && t.isProjectedRecurring)).toBe(true);
  });

  it('規則 A 跨手機一致性：小孩切看爸爸與爸爸自己看爸爸看到的待辦與行程相同，僅接送稱謂依登入者變化且不混入小孩正課/段考', () => {
    const dadPersonalTodo = makeMemo({
      id: 'm-dad-personal',
      note: '爸爸個人體檢',
      reminder_date: '2026-12-21',
      reminder_target: 'personal',
      paid_by: members[0].id,
    });
    const childPersonalTodo = makeMemo({
      id: 'm-child-personal',
      note: '小寶秘密驚喜',
      reminder_date: '2026-12-21',
      reminder_target: 'personal',
      paid_by: members[1].id,
    });
    const dadSchedule: LedgerTimetable = {
      ...makeTimetable(),
      id: '40000000-0000-4000-8000-000000000010',
      member_id: members[0].id,
      title: '爸爸日常',
      mode: 'schedule',
      school_grid: {},
      exam_countdowns: [],
      day_overrides: [],
      after_school_events: [
        {
          id: 'dad-ev-1',
          day: 'mon',
          startTime: '7:30',
          endTime: '8:30',
          title: '散步',
          pickupMode: 'none',
        },
      ],
    };

    const dadViewsDad = buildLifeCalendarData({
      transactions: [dadPersonalTodo, childPersonalTodo],
      timetables: [makeTimetable(), dadSchedule],
      members,
      currentUser: members[0],
      memberFilter: members[0].id,
      now,
    });
    const childViewsDad = buildLifeCalendarData({
      transactions: [dadPersonalTodo, childPersonalTodo],
      timetables: [makeTimetable(), dadSchedule],
      members,
      currentUser: members[1],
      memberFilter: members[0].id,
      now,
    });

    // 兩者看到的待辦完全相同（皆含爸爸個人待辦，不含小寶個人待辦）
    expect(dadViewsDad.nearDaySections[0].todos.map((t) => t.id)).toEqual(['m-dad-personal']);
    expect(childViewsDad.nearDaySections[0].todos.map((t) => t.id)).toEqual(['m-dad-personal']);

    // 轉成路線 B 時間軸模型後，項目一致且不混入小寶學校正課/放學/段考
    const dadModel = buildDayTimelineModel(dadViewsDad.nearDaySections[0], {
      targetMemberId: members[0].id,
    });
    const childModel = buildDayTimelineModel(childViewsDad.nearDaySections[0], {
      targetMemberId: members[0].id,
    });

    expect(dadModel.schoolStrips).toHaveLength(0);
    expect(childModel.schoolStrips).toHaveLength(0);
    expect(dadModel.examCountdowns).toHaveLength(0);
    expect(childModel.examCountdowns).toHaveLength(0);

    expect(dadModel.timelineItems.map((i) => i.title)).toEqual(['散步', '英語補習班']);
    expect(childModel.timelineItems.map((i) => i.title)).toEqual(['散步', '英語補習班']);

    // 英語補習班皆標記為外部接送任務，但稱謂依拿手機的登入者切換
    const dadPickup = dadModel.timelineItems.find((i) => i.title === '英語補習班');
    const childPickup = childModel.timelineItems.find((i) => i.title === '英語補習班');
    expect(dadPickup?.isExternalPickupTask).toBe(true);
    expect(dadPickup?.isPickupByCurrentUser).toBe(true);
    expect(dadPickup?.pickupDisplayText).toBe('🚗 輪到你接');

    expect(childPickup?.isExternalPickupTask).toBe(true);
    expect(childPickup?.isPickupByCurrentUser).toBe(false);
    expect(childPickup?.pickupDisplayText).toBe('🚗 爸爸接');
  });

  it('規則 A 全家視角隱私：看全家時只顯示全家待辦與拿手機者自己的個人待辦', () => {
    const familyTodo = makeMemo({
      id: 'm-family',
      note: '全家倒垃圾',
      reminder_date: '2026-12-21',
      reminder_target: 'family',
      paid_by: members[0].id,
    });
    const dadPersonal = makeMemo({
      id: 'm-dad-p',
      note: '爸爸私事',
      reminder_date: '2026-12-21',
      reminder_target: 'personal',
      paid_by: members[0].id,
    });
    const childPersonal = makeMemo({
      id: 'm-child-p',
      note: '小寶私事',
      reminder_date: '2026-12-21',
      reminder_target: 'personal',
      paid_by: members[1].id,
    });

    const dadAllView = buildLifeCalendarData({
      transactions: [familyTodo, dadPersonal, childPersonal],
      timetables: [],
      members,
      currentUser: members[0],
      memberFilter: 'all',
      now,
    });
    const childAllView = buildLifeCalendarData({
      transactions: [familyTodo, dadPersonal, childPersonal],
      timetables: [],
      members,
      currentUser: members[1],
      memberFilter: 'all',
      now,
    });

    expect(dadAllView.nearDaySections[0].todos.map((t) => t.id)).toEqual(['m-family', 'm-dad-p']);
    expect(childAllView.nearDaySections[0].todos.map((t) => t.id)).toEqual(['m-family', 'm-child-p']);
  });

  it('buildDayTimelineModel 嚴格依時間由早到晚排序（含單數位小時與放學時間）', () => {
    const childTt: LedgerTimetable = {
      ...makeTimetable(),
      periods: [
        { key: '1', label: '第一節', startTime: '08:40', endTime: '09:20' },
        { key: '8', label: '第八節', startTime: '16:00', endTime: '16:45' },
      ],
      school_grid: {
        mon: {
          '1': { subject: '數學' },
          '8': { subject: '理化' },
        },
      },
      after_school_events: [
        {
          id: 'ev-eng',
          day: 'mon',
          startTime: '18:00',
          endTime: '21:00',
          title: '國三英文班',
          pickupMode: 'member',
          pickupMemberId: members[0].id,
        },
      ],
    };
    const dadTt: LedgerTimetable = {
      ...makeTimetable(),
      id: '40000000-0000-4000-8000-000000000020',
      member_id: members[0].id,
      title: '爸爸排程',
      mode: 'schedule',
      school_grid: {},
      exam_countdowns: [],
      day_overrides: [],
      after_school_events: [
        {
          id: 'ev-night',
          day: 'mon',
          startTime: '22:00',
          endTime: '22:20',
          title: '仰臥起坐',
          pickupMode: 'none',
        },
        {
          id: 'ev-walk',
          day: 'mon',
          startTime: '7:30',
          endTime: '8:30',
          title: '散步',
          pickupMode: 'none',
        },
        {
          id: 'ev-stairs',
          day: 'mon',
          startTime: '08:30',
          endTime: '08:40',
          title: '爬樓梯',
          pickupMode: 'none',
        },
      ],
    };

    const data = buildLifeCalendarData({
      transactions: [],
      timetables: [childTt, dadTt],
      members,
      currentUser: members[0],
      memberFilter: 'all',
      now,
    });

    const model = buildDayTimelineModel(data.nearDaySections[0], { targetMemberId: null });
    expect(model.timelineItems.map((i) => `${i.sortTime} ${i.title}`)).toEqual([
      '07:30 散步',
      '08:30 爬樓梯',
      '16:45 放學 · 含第8節',
      '18:00 國三英文班',
      '22:00 仰臥起坐',
    ]);
  });

  it('純排程活動的攜帶物品歸位到時間軸項目，不再孤立於上方全天提醒帶', () => {
    const scheduleTt: LedgerTimetable = {
      ...makeTimetable(),
      id: '40000000-0000-4000-8000-000000000031',
      member_id: members[0].id,
      title: '爸爸復健排程',
      mode: 'schedule',
      subject_rules: [],
      school_grid: {},
      exam_countdowns: [],
      day_overrides: [],
      after_school_events: [
        {
          id: 'ev-rehab',
          day: 'mon',
          startTime: '18:30',
          endTime: '21:00',
          title: '腰頸復健',
          location: '長榮復健',
          bringItems: ['毛巾', ' 毛巾 '],
          pickupMode: 'none',
        },
      ],
    };

    const data = buildLifeCalendarData({
      transactions: [],
      timetables: [scheduleTt],
      members,
      currentUser: members[0],
      memberFilter: members[0].id,
      now,
    });

    const todaySection = data.nearDaySections[0];
    const model = buildDayTimelineModel(todaySection, { targetMemberId: members[0].id });

    expect(model.bringItems).toEqual([]);
    expect(model.timelineItems).toHaveLength(1);
    expect(model.timelineItems[0].title).toBe('腰頸復健');
    expect(model.timelineItems[0].bringItems).toEqual(['毛巾']);
    expect(todaySection.timetableSummaries[0].bringReminders).toEqual(['毛巾']);
    expect(todaySection.timetableSummaries[0].generalBringReminders).toEqual([]);
  });

  it('學校課表分流：科目規則與單日異動留全天提醒帶，課後活動攜帶物品歸位至該活動', () => {
    const schoolTt: LedgerTimetable = {
      ...makeTimetable(),
      id: '40000000-0000-4000-8000-000000000032',
      member_id: members[1].id,
      title: '小孩課表',
      mode: 'school',
      subject_rules: [
        { id: 'rule-pe', keyword: '體育', badge: '👕 穿運動服' },
      ],
      school_grid: {
        mon: {
          '1': { subject: '體育' },
        },
      },
      exam_countdowns: [],
      day_overrides: [
        {
          id: 'ov-1',
          date: '2026-12-21',
          note: '美勞課加帶',
          extraBringItems: ['水彩筆'],
        },
      ],
      after_school_events: [
        {
          id: 'ev-pingpong',
          day: 'mon',
          startTime: '16:30',
          endTime: '18:00',
          title: '桌球社',
          location: '活動中心',
          bringItems: ['桌球拍', '水壺'],
          pickupMode: 'none',
        },
      ],
    };

    const data = buildLifeCalendarData({
      transactions: [],
      timetables: [schoolTt],
      members,
      currentUser: members[0],
      memberFilter: 'all',
      now,
    });

    const todaySection = data.nearDaySections[0];
    const model = buildDayTimelineModel(todaySection, { targetMemberId: null });

    expect(model.bringItems.map((b) => b.label)).toEqual(['👕 穿運動服', '水彩筆']);
    const clubItem = model.timelineItems.find((i) => i.title === '桌球社');
    expect(clubItem?.bringItems).toEqual(['桌球拍', '水壺']);
    expect(todaySection.timetableSummaries[0].bringReminders).toEqual([
      '👕 穿運動服',
      '水彩筆',
      '桌球拍',
      '水壺',
    ]);
    expect(todaySection.timetableSummaries[0].generalBringReminders).toEqual([
      '👕 穿運動服',
      '水彩筆',
    ]);
  });
});
