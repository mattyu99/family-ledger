import {
  areSubjectRuleListsEqual,
  buildDefaultSubjectRulesForPreset,
  buildPeriodsForPreset,
  buildPosterAfterSchoolGroups,
  buildPosterAfterSchoolRowData,
  buildPosterDailyDismissalData,
  buildPosterDailyMemoRowData,
  buildPosterTimeBandGrid,
  buildSmartNoticeTimetableSummary,
  buildTimetableRuleDaySummaries,
  buildTimetableWeeklyDismissalSummary,
  canDeleteTimetable,
  canEditTimetable,
  canManageOtherMembersTimetables,
  canManageTimetableOverrides,
  classifyPosterTimeBand,
  classifySubjectToneKey,
  cloneTimetableForNewTerm,
  compareEventTimes,
  compareTimeStrings,
  computePosterSubjectFontLayout,
  createEmptyTimetable,
  deserializeTimetableFromCloudRow,
  formatDayRangeShortLabel,
  formatLocalYmd,
  getSubjectPosterTone,
  getTimetableDayKeyForDate,
  getTimetableReadOnlyReason,
  hasSchoolGridWeekend,
  hasTimetableAdminPrivilege,
  hasWeekendSchedule,
  isTimetableAdminRole,
  isTimetableOwner,
  matchMemberIdByHint,
  mergeTimetableSchoolGrid,
  mergeUniqueSubjectRules,
  normalizeAiRecognizedTimetable,
  normalizeAiRecognizedTimetables,
  resolveDayScheduleSummary,
  resolvePosterNowHighlight,
  sanitizePeriodSlots,
  serializeTimetableToCloudRow,
  shouldShowTomorrowTimetable,
  splitPosterTitleTwoLines,
  stripPosterLeadingEmoji,
  TIMETABLE_PICKUP_GRACE_MINUTES,
} from '../timetable';
import { LedgerTimetable, Profile } from '../../types/database';
import { isValidUUID } from '../uuid';
import { buildBackupPayload, executeLedgerRestore } from '../../hooks/useLedgerBackup';

const LEDGER_ID = '11111111-1111-4111-8111-111111111111';
const DAD_ID = '22222222-2222-4222-8222-222222222221';
const MOM_ID = '22222222-2222-4222-8222-222222222222';
const KID_3_ID = '22222222-2222-4222-8222-222222222223';
const KID_1_ID = '22222222-2222-4222-8222-222222222224';

const MEMBERS: Profile[] = [
  { id: DAD_ID, display_name: '智爸 (爸爸)', avatar_url: '👨', role: 'owner' },
  { id: MOM_ID, display_name: '瑩媽 (媽媽)', avatar_url: '👩', role: 'member' },
  { id: KID_3_ID, display_name: '洋洋 (國三)', avatar_url: '👦', role: 'member' },
  { id: KID_1_ID, display_name: '豆豆 (國一)', avatar_url: '👧', role: 'member' },
];

describe('timetable 純邏輯與雙模式範本測試', () => {
  test('預設範本能產生對應年級節次與成人純時段模式', () => {
    const jh = buildPeriodsForPreset('junior_high');
    expect(jh.map((p) => p.key)).toEqual(['early', '1', '2', '3', '4', '5', '6', '7', '8']);
    expect(jh[jh.length - 1].endTime).toBe('16:55');

    const hs = buildPeriodsForPreset('high_school');
    expect(hs.some((p) => p.key === '9')).toBe(true);

    const adult = buildPeriodsForPreset('adult_schedule');
    expect(adult).toEqual([]);

    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: DAD_ID,
      title: '羽球重訓',
      preset: 'adult_schedule',
    });
    expect(tt.mode).toBe('schedule');
    expect(isValidUUID(tt.id)).toBe(true);
    expect(tt.periods).toEqual([]);
    expect(tt.subject_rules).toEqual([]);
  });

  test('能正確推算星期鍵值、第 8 節放學時間、服裝必帶規則與去重', () => {
    const wed = new Date(2026, 11, 16, 10, 0, 0); // 2026-12-16 週三
    expect(getTimetableDayKeyForDate(wed)).toBe('wed');
    expect(formatLocalYmd(wed)).toBe('2026-12-16');

    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '115上 · 國三課表',
      preset: 'junior_high',
    });
    tt.school_grid.wed = {
      '1': { subject: '國文' },
      '3': { subject: '體育' },
      '5': { subject: '理化實驗' },
      '8': { subject: '數學輔導' },
    };
    tt.after_school_events = [
      {
        id: 'ev-1',
        day: 'wed',
        title: '數學衝刺班',
        startTime: '18:30',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
        bringItems: ['計算紙', '👕 穿運動服'],
      },
    ];

    const summary = resolveDayScheduleSummary(tt, wed, MEMBERS, DAD_ID);
    expect(summary.dismissalInfo.time).toBe('16:55');
    expect(summary.dismissalInfo.label).toBe('含第8節');
    expect(summary.bringReminders).toContain('👕 穿運動服');
    expect(summary.bringReminders).toContain('🧪 帶實驗本');
    expect(summary.bringReminders).toContain('計算紙');
    expect(summary.bringReminders.filter((x) => x === '👕 穿運動服')).toHaveLength(1);
    expect(summary.events[0].isPickupByCurrentUser).toBe(true);
    expect(summary.events[0].pickupDisplayText).toContain('輪到你接');
  });

  test('單日臨時異動可覆寫放學時間、臨時改派接送人與額外攜帶物', () => {
    const thu = new Date(2026, 11, 17, 10, 0, 0); // 2026-12-17 週四
    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_1_ID,
      title: '115上 · 國一課表',
      preset: 'junior_high',
    });
    tt.school_grid.thu = {
      '1': { subject: '英文' },
      '7': { subject: '自習' },
    };
    tt.after_school_events = [
      {
        id: 'ev-eng',
        day: 'thu',
        title: '英文補習班',
        startTime: '18:00',
        endTime: '20:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
      },
    ];
    tt.day_overrides = [
      {
        id: 'ov-1',
        date: '2026-12-17',
        note: '段考提早放學、爸爸加班改媽媽接',
        dismissalTimeOverride: '15:00',
        pickupMemberIdOverride: MOM_ID,
        extraBringItems: ['2B鉛筆'],
      },
    ];

    const summary = resolveDayScheduleSummary(tt, thu, MEMBERS, MOM_ID);
    expect(summary.dismissalInfo.time).toBe('15:00');
    expect(summary.dismissalInfo.source).toBe('override');
    expect(summary.events[0].pickupMemberId).toBe(MOM_ID);
    expect(summary.events[0].isPickupByCurrentUser).toBe(true);
    expect(summary.events[0].isOverriddenPickup).toBe(true);
    expect(summary.bringReminders).toContain('2B鉛筆');
  });

  test('首頁摘要會依 19:30 前後自動切換今日／明日，並區分家長全家視角與孩子個人視角', () => {
    const kid3Tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '115上 · 國三課表',
      preset: 'junior_high',
    });
    kid3Tt.school_grid.thu = { '2': { subject: '體育' }, '7': { subject: '數學' } };
    kid3Tt.school_grid.fri = { '1': { subject: '音樂' }, '8': { subject: '理化輔導' } };
    kid3Tt.after_school_events = [
      {
        id: 'ev-fri',
        day: 'fri',
        title: '理化班',
        startTime: '18:30',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
      },
    ];

    const kid1Tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_1_ID,
      title: '115上 · 國一課表',
      preset: 'junior_high',
    });
    kid1Tt.school_grid.fri = { '4': { subject: '美術' }, '7': { subject: '國文' } };

    // 尚未建立課表或全數封存時回傳 null
    expect(buildSmartNoticeTimetableSummary([], MEMBERS, MEMBERS[0])).toBeNull();
    expect(
      buildSmartNoticeTimetableSummary([{ ...kid3Tt, is_archived: true }], MEMBERS, MEMBERS[0])
    ).toBeNull();

    // 週四晚上 20:00（19:30 後）自動切換為「明日（週五）」預告
    const thuNight = new Date(2026, 11, 17, 20, 0, 0);
    const parentNotice = buildSmartNoticeTimetableSummary(
      [kid3Tt, kid1Tt],
      MEMBERS,
      MEMBERS[0], // 智爸 (owner)
      thuNight
    );
    expect(parentNotice?.isTomorrow).toBe(true);
    expect(parentNotice?.dayLabel).toBe('週五');
    expect(parentNotice?.tickerText).toContain('明日上學(週五)');
    expect(parentNotice?.tickerText).toContain('洋洋');
    expect(parentNotice?.tickerText).toContain('豆豆');
    expect(parentNotice?.trailingBadge).toContain('需接送 1 趟');

    // 同一時間點，國三孩子自己手機只會看到自己的提醒，不被妹妹洗版
    const kidNotice = buildSmartNoticeTimetableSummary(
      [kid3Tt, kid1Tt],
      MEMBERS,
      MEMBERS[2], // 洋洋 (member)
      thuNight
    );
    expect(kidNotice?.isTomorrow).toBe(true);
    expect(kidNotice?.tickerText).toContain('帶樂器/直笛');
    expect(kidNotice?.tickerText).not.toContain('豆豆');
  });

  test('晚間仍有未下課或 30 分鐘接送緩衝內之行程時維持今日課表，結束並無明日行程時隱藏空卡', () => {
    expect(TIMETABLE_PICKUP_GRACE_MINUTES).toBe(30);

    const kid1Tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_1_ID,
      title: '115上 · 國一課表',
      preset: 'junior_high',
    });
    kid1Tt.after_school_events = [
      {
        id: 'ev-kid1-fri',
        day: 'fri',
        title: '國一文科班',
        startTime: '18:00',
        endTime: '20:30',
        pickupMode: 'member',
        pickupMemberId: MOM_ID,
      },
    ];

    const kid3Tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '115上 · 國三915課表',
      preset: 'junior_high',
    });
    kid3Tt.school_grid.fri = {
      '1': { subject: '國文' },
      '5': { subject: '體育' },
      '8': { subject: '輔導' },
    };
    kid3Tt.after_school_events = [
      {
        id: 'ev-kid3-fri',
        day: 'fri',
        title: '國三理化班',
        startTime: '18:00',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
      },
    ];

    const momScheduleTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: MOM_ID,
      title: '家庭運動課表',
      preset: 'adult_schedule',
      mode: 'schedule',
    });
    momScheduleTt.after_school_events = [
      {
        id: 'ev-mom-fri',
        day: 'fri',
        title: '午間瑜珈',
        startTime: '12:00',
        endTime: '13:00',
        pickupMode: 'none',
      },
    ];

    const allTimetables = [kid1Tt, kid3Tt, momScheduleTt];

    // 週五 20:10：超過 19:30 但 20:30 與 21:00 補習班尚未結束，必須維持今日（週五）提醒
    const fri2010 = new Date(2026, 11, 18, 20, 10, 0);
    expect(shouldShowTomorrowTimetable(allTimetables, MEMBERS, MEMBERS[0], fri2010)).toBe(false);
    const notice2010 = buildSmartNoticeTimetableSummary(allTimetables, MEMBERS, MEMBERS[0], fri2010);
    expect(notice2010).not.toBeNull();
    expect(notice2010?.isTomorrow).toBe(false);
    expect(notice2010?.dayLabel).toBe('週五');
    expect(notice2010?.expandedTitle).toBe('今日課表 (週五)');
    expect(notice2010?.expandedSubtext).toContain('20:30 國一文科班(瑩媽接)');
    expect(notice2010?.expandedSubtext).toContain('21:00 國三理化班(你接)');
    expect(notice2010?.expandedSubtext).not.toContain('午間瑜珈');
    expect(notice2010?.trailingBadge).toBe('🚗 需接送 1 趟');

    // 週五 21:15：20:30 已過 30 分鐘緩衝（21:00），21:00 理化班仍在 30 分鐘接送緩衝內（到 21:30）
    const fri2115 = new Date(2026, 11, 18, 21, 15, 0);
    expect(shouldShowTomorrowTimetable(allTimetables, MEMBERS, MEMBERS[0], fri2115)).toBe(false);
    const notice2115 = buildSmartNoticeTimetableSummary(allTimetables, MEMBERS, MEMBERS[0], fri2115);
    expect(notice2115?.isTomorrow).toBe(false);
    expect(notice2115?.expandedSubtext).not.toContain('國一文科班');
    expect(notice2115?.expandedSubtext).toContain('21:00 國三理化班(你接)');
    expect(notice2115?.trailingBadge).toBe('🚗 需接送 1 趟');

    // 週五 21:30：21:00 + 30 分鐘緩衝到期，切為明日週六；週六無任何行程時直接隱藏（回傳 null）
    const fri2130 = new Date(2026, 11, 18, 21, 30, 0);
    expect(shouldShowTomorrowTimetable(allTimetables, MEMBERS, MEMBERS[0], fri2130)).toBe(true);
    expect(buildSmartNoticeTimetableSummary(allTimetables, MEMBERS, MEMBERS[0], fri2130)).toBeNull();

    // 週六白天 10:00 且週六無任何行程時同樣隱藏
    const sat1000 = new Date(2026, 11, 19, 10, 0, 0);
    expect(buildSmartNoticeTimetableSummary(allTimetables, MEMBERS, MEMBERS[0], sat1000)).toBeNull();

    // 若週六有排定行程（例如 09:00 羽球課），週五 21:30 緩衝到期後正常切為明日週六預告
    momScheduleTt.after_school_events.push({
      id: 'ev-mom-sat',
      day: 'sat',
      title: '羽球課',
      startTime: '09:00',
      endTime: '11:00',
      pickupMode: 'none',
    });
    const satPreview = buildSmartNoticeTimetableSummary(allTimetables, MEMBERS, MEMBERS[0], fri2130);
    expect(satPreview?.isTomorrow).toBe(true);
    expect(satPreview?.dayLabel).toBe('週六');
    expect(satPreview?.expandedSubtext).toContain('11:00 羽球課');
  });

  test('複製新學期會保留課後行程與規則並清除單日異動，同時能偵測週末與序列化還原', () => {
    const src = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '115上 · 國三課表',
      preset: 'junior_high',
    });
    src.school_grid.mon = { '1': { subject: '國文' } };
    src.after_school_events = [
      {
        id: 'ev-sat',
        day: 'sat',
        title: '週六模考衝刺',
        startTime: '09:00',
        endTime: '12:00',
        pickupMode: 'self',
      },
    ];
    src.day_overrides = [{ id: 'ov-old', date: '2026-12-18', note: '舊異動' }];
    expect(hasWeekendSchedule(src)).toBe(true);

    const cloned = cloneTimetableForNewTerm(src, {
      newTitle: '116上 · 高一課表',
      keepAfterSchoolEvents: true,
      clearSchoolGrid: true,
    });
    expect(cloned.id).not.toBe(src.id);
    expect(cloned.title).toBe('116上 · 高一課表');
    expect(cloned.school_grid.mon).toBeUndefined();
    expect(cloned.after_school_events).toHaveLength(1);
    expect(cloned.after_school_events[0].id).not.toBe('ev-sat');
    expect(cloned.day_overrides).toEqual([]);

    const cloudRow = serializeTimetableToCloudRow(src);
    const restored = deserializeTimetableFromCloudRow(cloudRow) as LedgerTimetable;
    expect(restored.id).toBe(src.id);
    expect(restored.school_grid.mon?.['1']?.subject).toBe('國文');
    expect(restored.after_school_events).toHaveLength(1);
  });

  test('能正確正規化 Gemini AI 課表辨識 JSON 結果', () => {
    const normalized = normalizeAiRecognizedTimetable({
      title: '115學年度第一學期 九年一班課表',
      preset: 'junior_high',
      school_grid: {
        週一: {
          早自習: { subject: '班會' },
          第1節: '國文',
          第8節: { subject: '數學輔導', teacher: '王老師' },
        },
        tue: {
          '2': { subject: '體育' },
          '3': { subject: '-' },
        },
      },
      after_school_events: [
        { day: '週三', title: '英文補習班', startTime: '18:30', endTime: '20:30' },
        { day: 'bad', title: '', startTime: 'invalid' },
      ],
    });

    expect(normalized).not.toBeNull();
    expect(normalized?.recognizedClassCount).toBe(4);
    expect(normalized?.school_grid.mon?.early?.subject).toBe('班會');
    expect(normalized?.school_grid.mon?.['1']?.subject).toBe('國文');
    expect(normalized?.school_grid.mon?.['8']?.teacher).toBe('王老師');
    expect(normalized?.school_grid.tue?.['2']?.subject).toBe('體育');
    expect(normalized?.school_grid.tue?.['3']).toBeUndefined();
    expect(normalized?.recognizedEventCount).toBe(1);
    expect(normalized?.after_school_events[0].day).toBe('wed');
  });

  test('備份與跨帳本還原應完整保存課表並正確重映射成員與接送人 ID', async () => {
    const srcTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '115上 · 國三衝刺課表',
      preset: 'junior_high',
    });
    srcTt.after_school_events = [
      {
        id: '33333333-3333-4333-8333-333333333331',
        day: 'mon',
        title: '數學補習班',
        startTime: '18:30',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
      },
    ];
    srcTt.day_overrides = [
      {
        id: '44444444-4444-4444-8444-444444444441',
        date: '2026-12-18',
        note: '改媽媽接',
        pickupMemberIdOverride: MOM_ID,
      },
    ];

    const payload = buildBackupPayload({
      currentLedger: {
        id: LEDGER_ID,
        name: '原帳本',
        currency: 'TWD',
        created_by: DAD_ID,
        created_at: '2026-01-01T00:00:00.000Z',
      },
      members: MEMBERS,
      categories: [],
      paymentAccounts: [],
      transactions: [],
      recurringRules: [],
      paymentMethods: [],
      statements: [],
      recurringStatements: [],
      budget: null,
      carrierRules: [],
      timetables: [srcTt],
    });

    expect(payload.timetables).toHaveLength(1);

    const newLedgerId = '99999999-9999-4999-8999-999999999999';
    const newDadId = '88888888-8888-4888-8888-888888888881';
    const newMomId = '88888888-8888-4888-8888-888888888882';
    const newKid3Id = '88888888-8888-4888-8888-888888888883';
    const targetMembers: Profile[] = [
      { id: newDadId, display_name: '智爸 (爸爸)', avatar_url: '👨', role: 'owner' },
      { id: newMomId, display_name: '瑩媽 (媽媽)', avatar_url: '👩', role: 'member' },
      { id: newKid3Id, display_name: '洋洋 (國三)', avatar_url: '👦', role: 'member' },
    ];

    let restoredTimetables: LedgerTimetable[] = [];
    let restoredMembers: Profile[] = [];
    const res = await executeLedgerRestore({
      jsonStr: JSON.stringify(payload),
      options: { mode: 'merge' },
      currentLedger: {
        id: newLedgerId,
        name: '新帳本',
        currency: 'TWD',
        created_by: newDadId,
        created_at: '2026-01-01T00:00:00.000Z',
      },
      setCurrentLedger: jest.fn(),
      currentUser: targetMembers[0],
      memberAliasMap: {},
      deletedTxIdsRef: { current: new Set() },
      setLedgers: jest.fn(),
      members: targetMembers,
      setMembers: (updater: any) => {
        restoredMembers = typeof updater === 'function' ? updater(targetMembers) : updater;
      },
      setMemberAliasMap: jest.fn(),
      categories: [],
      setCategories: jest.fn(),
      paymentAccounts: [],
      setPaymentAccounts: jest.fn(),
      savePaymentAccountsToStorage: jest.fn(async () => {}),
      transactions: [],
      setTransactions: jest.fn(),
      saveTransactionsToStorage: jest.fn(async () => {}),
      recurringRules: [],
      setRecurringRules: jest.fn(),
      saveRecurringRulesToStorage: jest.fn(async () => {}),
      paymentMethods: [],
      setPaymentMethods: jest.fn(),
      savePaymentMethodsToStorage: jest.fn(async () => {}),
      effectiveIsOwner: true,
      isConfigured: false,
      supabase: null,
      cachedStatementsRef: { current: [] },
      cachedRecurringStatementsRef: { current: [] },
      cachedBudgetRef: { current: null },
      cachedCarrierRulesRef: { current: [] },
      timetables: [],
      replaceTimetablesLocally: async (_lid, nextList) => {
        restoredTimetables = nextList;
      },
    });

    expect(res.success).toBe(true);
    expect(res.message).toContain('1 份家庭課表');
    expect(restoredTimetables).toHaveLength(1);
    expect(restoredTimetables[0].ledger_id).toBe(newLedgerId);
    expect(restoredTimetables[0].id).not.toBe(srcTt.id);
    expect(restoredTimetables[0].member_id).toBe(newKid3Id);
    expect(restoredTimetables[0].after_school_events[0].pickupMemberId).toBe(newDadId);
    expect(restoredTimetables[0].day_overrides?.[0].pickupMemberIdOverride).toBe(newMomId);
    expect(restoredMembers.length).toBeGreaterThanOrEqual(3);
  });

  test('normalizeAiRecognizedTimetables 可正確拆解雙人並排合併課表並相容舊單人格式', () => {
    const mergedAiResponse = {
      timetables: [
        {
          member_hint: '子軒',
          title: '115(上) 子軒 7年2班',
          preset: 'junior_high',
          periods: [
            { key: 'early', label: '早自習', startTime: '7:20', endTime: '07:50' },
            { key: '1', label: '第1節', startTime: '8:30', endTime: '9:15' },
          ],
          school_grid: {
            mon: { early: { subject: '晨光序曲' }, '1': { subject: '視覺藝術' }, '8': { subject: '課輔' } },
            tue: { '1': { subject: '生物' } },
          },
          after_school_events: [
            {
              day: 'tue',
              title: '國一數學班',
              startTime: '18:00',
              endTime: '21:00',
              bringItems: ['數學講義'],
            },
          ],
          subject_rules: [{ keyword: '游泳', badge: '🏊 帶泳具' }],
          exam_countdowns: [{ title: '第一次段考', date: '2026-10-14' }],
        },
        {
          member_hint: '子洋',
          title: '115(上) 子洋 9年15班',
          preset: 'junior_high',
          school_grid: {
            mon: { '1': { subject: '綜合活動' }, '8': { subject: '數學' } },
          },
          after_school_events: [
            { day: 'mon', title: '國三英文班', startTime: '18:00', endTime: '21:00' },
          ],
          exam_countdowns: [{ title: '第三次段考', date: '2027-01-19' }],
        },
      ],
    };

    const list = normalizeAiRecognizedTimetables(mergedAiResponse, 'junior_high');
    expect(list).toHaveLength(2);
    expect(list[0].memberHint).toBe('子軒');
    expect(list[0].periods?.[0].startTime).toBe('07:20');
    expect(list[0].recognizedClassCount).toBe(4);
    expect(list[0].after_school_events[0].bringItems).toEqual(['數學講義']);
    expect(list[0].subject_rules?.[0].badge).toBe('🏊 帶泳具');
    expect(list[0].exam_countdowns?.[0].date).toBe('2026-10-14');

    expect(list[1].memberHint).toBe('子洋');
    expect(list[1].recognizedClassCount).toBe(2);
    expect(list[1].after_school_events[0].title).toBe('國三英文班');
    expect(list[1].recognizedExamCount).toBe(1);

    // 相容舊版單一物件格式
    const legacySingle = normalizeAiRecognizedTimetable(
      {
        title: '舊格式單人課表',
        preset: 'junior_high',
        school_grid: { wed: { '2': { subject: '數學' } } },
        after_school_events: [],
      },
      'junior_high'
    );
    expect(legacySingle).not.toBeNull();
    expect(legacySingle?.recognizedClassCount).toBe(1);
  });

  test('matchMemberIdByHint 能依成員名字與尾字自動匹配對應孩子', () => {
    const customMembers: Profile[] = [
      { id: DAD_ID, display_name: '智爸 (爸爸)', role: 'owner' },
      { id: KID_3_ID, display_name: '洋洋 (國三)', role: 'member' },
      { id: KID_1_ID, display_name: '子軒 (國一)', role: 'member' },
    ];
    expect(matchMemberIdByHint('子軒', customMembers, DAD_ID)).toBe(KID_1_ID);
    expect(matchMemberIdByHint('子洋', customMembers, DAD_ID)).toBe(KID_3_ID);
    expect(matchMemberIdByHint('未知學生', customMembers, DAD_ID)).toBe(DAD_ID);
  });

  test('sanitizePeriodSlots 與 mergeTimetableSchoolGrid 能標準化節次時間並逐欄補齊老師教室', () => {
    const sanitized = sanitizePeriodSlots([
      { key: 'early', label: '朝會', startTime: '7:55', endTime: '8:20' },
      { key: '1', label: ' ', startTime: '8:30', endTime: '9:15' },
      { key: '1', label: '第二節', startTime: 'bad', endTime: '10:10' },
    ]);
    expect(sanitized[0]).toEqual({
      key: 'early',
      label: '朝會',
      startTime: '07:55',
      endTime: '08:20',
    });
    expect(sanitized[1].label).toBe('第2節');
    expect(sanitized[1].startTime).toBe('08:30');
    expect(sanitized[2].key).not.toBe('1');
    expect(sanitized[2].startTime).toBe('08:00');

    const existingGrid = {
      thu: {
        '1': { subject: '生活科技', note: '要帶工具箱' },
        '8': { subject: '英語輔導' },
      },
    };
    const incomingGrid = {
      thu: {
        early: { subject: '朝會' },
        '1': { subject: '生活科技', teacher: '孫于傑', room: '生科3' },
        '2': { subject: '天地(雙)/仁人(單)', teacher: '張順隆/林俊吉' },
      },
    };
    const merged = mergeTimetableSchoolGrid(existingGrid, incomingGrid);
    expect(merged.thu?.early?.subject).toBe('朝會');
    expect(merged.thu?.['1']).toEqual({
      subject: '生活科技',
      teacher: '孫于傑',
      room: '生科3',
      note: '要帶工具箱',
    });
    expect(merged.thu?.['2']?.teacher).toBe('張順隆/林俊吉');
    expect(merged.thu?.['8']?.subject).toBe('英語輔導');
  });

  test('normalizeAiRecognizedTimetables 能正確過濾 teacher/room 的無效字串並保留標準單人課表欄位', () => {
    const parsed = normalizeAiRecognizedTimetables({
      timetables: [
        {
          member_hint: '九年15班',
          title: '九年15班課表',
          preset: 'junior_high',
          periods: [{ key: 'early', label: '朝會/英聽', startTime: '7:55', endTime: '8:20' }],
          school_grid: {
            tue: { early: { subject: '朝會', teacher: 'null', room: '-' } },
            thu: {
              '1': { subject: '生活科技', teacher: '孫于傑', room: '生科3' },
              '7': { subject: '音樂', teacher: '楊欣恩', room: '音教2' },
            },
          },
          after_school_events: [],
        },
      ],
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0].periods?.[0].startTime).toBe('07:55');
    expect(parsed[0].school_grid.tue?.early?.teacher).toBeUndefined();
    expect(parsed[0].school_grid.tue?.early?.room).toBeUndefined();
    expect(parsed[0].school_grid.thu?.['1']).toEqual({
      subject: '生活科技',
      teacher: '孫于傑',
      room: '生科3',
    });
    expect(parsed[0].school_grid.thu?.['7']?.room).toBe('音教2');
  });
});

describe('課表角色／本人權限控管（方案 B）', () => {
  const kidTimetable = { member_id: KID_3_ID };
  const dadTimetable = { member_id: DAD_ID };
  const adminProfile = MEMBERS[0]; // owner
  const momProfile = MEMBERS[1]; // member
  const kidProfile = MEMBERS[2]; // member

  test('管理員（已開啟管理員模式）擁有完整管理、編輯他人與刪除權限', () => {
    const ctx = { currentUser: adminProfile, isOwner: true, isAdminMode: true };
    expect(isTimetableAdminRole(ctx)).toBe(true);
    expect(hasTimetableAdminPrivilege(ctx)).toBe(true);
    expect(canManageOtherMembersTimetables(ctx)).toBe(true);
    expect(canEditTimetable(kidTimetable, ctx)).toBe(true);
    expect(canEditTimetable(dadTimetable, ctx)).toBe(true);
    expect(canDeleteTimetable(kidTimetable, ctx)).toBe(true);
    expect(canDeleteTimetable(dadTimetable, ctx)).toBe(true);
    expect(canManageTimetableOverrides(kidTimetable, ctx)).toBe(true);
  });

  test('管理員（處於日常檢視模式）僅可編輯自己課表，不可改他人或刪除', () => {
    const ctx = { currentUser: adminProfile, isOwner: false, isAdminMode: false };
    expect(isTimetableAdminRole(ctx)).toBe(true);
    expect(hasTimetableAdminPrivilege(ctx)).toBe(false);
    expect(canManageOtherMembersTimetables(ctx)).toBe(false);
    expect(isTimetableOwner(dadTimetable, ctx)).toBe(true);
    expect(canEditTimetable(dadTimetable, ctx)).toBe(true);
    expect(canEditTimetable(kidTimetable, ctx)).toBe(false);
    expect(canDeleteTimetable(dadTimetable, ctx)).toBe(false);
    expect(canDeleteTimetable(kidTimetable, ctx)).toBe(false);
    expect(canManageTimetableOverrides(kidTimetable, ctx)).toBe(true);
    expect(getTimetableReadOnlyReason(kidTimetable, ctx)).toContain('管理員模式');
  });

  test('一般成員僅可編輯自己課表，不可改他人或刪除，但可登記全員臨時異動與接送換手', () => {
    const kidCtx = { currentUser: kidProfile, isOwner: false, isAdminMode: false };
    expect(isTimetableAdminRole(kidCtx)).toBe(false);
    expect(canManageOtherMembersTimetables(kidCtx)).toBe(false);
    expect(canEditTimetable(kidTimetable, kidCtx)).toBe(true);
    expect(canEditTimetable(dadTimetable, kidCtx)).toBe(false);
    expect(canDeleteTimetable(kidTimetable, kidCtx)).toBe(false);
    expect(canManageTimetableOverrides(dadTimetable, kidCtx)).toBe(true);
    expect(getTimetableReadOnlyReason(dadTimetable, kidCtx)).toContain('僅課表本人或管理員');

    const momCtx = { currentUser: momProfile, isOwner: false, isAdminMode: false };
    expect(canEditTimetable(kidTimetable, momCtx)).toBe(false);
    expect(canDeleteTimetable(kidTimetable, momCtx)).toBe(false);
    expect(canManageTimetableOverrides(kidTimetable, momCtx)).toBe(true);
    expect(getTimetableReadOnlyReason(kidTimetable, momCtx)).toContain('單日臨時異動與接送換手');
  });
});

describe('學制預設服裝必帶規則與關鍵字去重', () => {
  test('不同學制範本會回傳各自對應的預設規則', () => {
    const elem = buildDefaultSubjectRulesForPreset('elementary');
    const jh = buildDefaultSubjectRulesForPreset('junior_high');
    const hs = buildDefaultSubjectRulesForPreset('high_school');
    const uni = buildDefaultSubjectRulesForPreset('university');
    const adult = buildDefaultSubjectRulesForPreset('adult_schedule');

    expect(elem.some((r) => r.keyword.includes('直笛'))).toBe(true);
    expect(elem.some((r) => r.keyword.includes('童軍'))).toBe(false);

    expect(jh.some((r) => r.keyword.includes('童軍'))).toBe(true);
    expect(jh.some((r) => r.keyword.includes('直笛'))).toBe(true);

    expect(hs.some((r) => r.keyword.includes('物理'))).toBe(true);
    expect(hs.some((r) => r.keyword.includes('直笛'))).toBe(false);

    expect(uni.map((r) => r.id)).toEqual(['rule-pe', 'rule-swim', 'rule-lab']);
    expect(adult).toEqual([]);

    const uniTable = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '大學課表',
      preset: 'university',
    });
    expect(areSubjectRuleListsEqual(uniTable.subject_rules, uni)).toBe(true);
    expect(areSubjectRuleListsEqual(uni, jh)).toBe(false);
  });

  test('mergeUniqueSubjectRules 能避免關鍵字子集（如 音樂 vs 音樂|直笛）或相同提醒重複新增', () => {
    const existing = buildDefaultSubjectRulesForPreset('junior_high');
    const incoming = [
      { id: 'ai-1', keyword: '音樂', badge: '🪈 帶直笛/笛子' },
      { id: 'ai-2', keyword: '球類', badge: '👕 穿運動服' },
      { id: 'ai-3', keyword: '網球|羽球', badge: '🎾 帶球拍' },
      { id: 'ai-4', keyword: '羽球', badge: '🏸 帶羽球拍' },
    ];
    const merged = mergeUniqueSubjectRules(existing, incoming);
    expect(merged).toHaveLength(existing.length + 1);
    expect(merged[merged.length - 1]).toEqual({
      id: 'ai-3',
      keyword: '網球|羽球',
      badge: '🎾 帶球拍',
    });
  });
});

describe('一頁式課表海報純邏輯工具', () => {
  test('科目分色能正確辨識主要學科並回傳淺色／深色對應色票', () => {
    expect(classifySubjectToneKey('國文')).toBe('language');
    expect(classifySubjectToneKey('英文會話')).toBe('english');
    expect(classifySubjectToneKey('數學')).toBe('math');
    expect(classifySubjectToneKey('理化實驗')).toBe('science');
    expect(classifySubjectToneKey('歷史')).toBe('social');
    expect(classifySubjectToneKey('體育')).toBe('pe');
    expect(classifySubjectToneKey('音樂')).toBe('art');
    expect(classifySubjectToneKey('資訊科技')).toBe('tech');
    expect(classifySubjectToneKey('社團活動')).toBe('activity');
    expect(classifySubjectToneKey('空白')).toBe('neutral');

    const lightMath = getSubjectPosterTone('數學', false);
    const darkMath = getSubjectPosterTone('數學', true);
    expect(lightMath.key).toBe('math');
    expect(lightMath.bg).not.toBe(darkMath.bg);
    expect(lightMath.text).not.toBe(darkMath.text);
  });

  test('能正確彙整每日服裝必帶規則、合併相同放學時間與精簡課後行程', () => {
    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '115上 · 國三915課表',
      preset: 'junior_high',
    });
    tt.school_grid = {
      mon: { '1': { subject: '國文' }, '8': { subject: '數學輔導' } },
      tue: { '2': { subject: '體育' }, '8': { subject: '英文輔導' } },
      wed: { '3': { subject: '音樂' }, '7': { subject: '自習' } },
      thu: { '2': { subject: '體育' }, '8': { subject: '理化輔導' } },
      fri: { '4': { subject: '理化實驗' }, '7': { subject: '班會' } },
    };
    tt.after_school_events = [
      {
        id: 'ev-mon-1',
        day: 'mon',
        title: '數學班',
        startTime: '18:30',
        endTime: '21:00',
        location: '得勝者',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
      },
      {
        id: 'ev-thu-1',
        day: 'thu',
        title: '英文衝刺',
        startTime: '18:00',
        endTime: '20:00',
        pickupMode: 'self',
      },
    ];

    const rules = buildTimetableRuleDaySummaries(tt, ['mon', 'tue', 'wed', 'thu', 'fri']);
    const peRule = rules.find((r) => r.badge.includes('運動服'));
    expect(peRule?.days).toEqual(['tue', 'thu']);
    expect(peRule?.daysLabel).toBe('二·四');
    expect(rules.some((r) => r.badge.includes('泳具'))).toBe(false);

    expect(formatDayRangeShortLabel(['mon', 'tue', 'thu'])).toBe('一·二·四');
    expect(formatDayRangeShortLabel(['mon', 'tue', 'wed', 'thu'])).toBe('一~四');

    const dismissals = buildTimetableWeeklyDismissalSummary(tt, ['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(dismissals).toEqual([
      { time: '16:55', days: ['mon', 'tue', 'thu'], daysLabel: '一·二·四' },
      { time: '16:00', days: ['wed', 'fri'], daysLabel: '三·五' },
    ]);

    const afterGroups = buildPosterAfterSchoolGroups(tt, MEMBERS, ['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(afterGroups).toHaveLength(2);
    expect(afterGroups[0].events[0]).toEqual({
      id: 'ev-mon-1',
      timeLabel: '18:30-21:00',
      title: '數學班',
      location: '得勝者',
      pickupShort: '智爸接',
    });
    expect(afterGroups[1].events[0].pickupShort).toBe('自返');
  });

  test('computePosterSubjectFontLayout 能依字數、全域字級、師室顯示與可用欄寬動態計算字級', () => {
    const short100 = computePosterSubjectFontLayout({
      subject: '國文',
      cellWidth: 64,
      fontScale: 1.0,
      hasSubMeta: true,
    });
    const four100 = computePosterSubjectFontLayout({
      subject: '生活科技',
      cellWidth: 64,
      fontScale: 1.0,
      hasSubMeta: true,
    });
    const combo100 = computePosterSubjectFontLayout({
      subject: '天地(雙)/仁人(單)',
      cellWidth: 64,
      fontScale: 1.0,
      hasSubMeta: true,
    });
    expect(short100.numberOfLines).toBe(1);
    expect(short100.splitLines).toBeUndefined();
    expect(short100.fontSize).toBeGreaterThan(four100.fontSize);
    expect(combo100.numberOfLines).toBe(2);
    expect(combo100.splitLines).toEqual(['天地(雙)', '仁人(單)']);

    // 短複合課名仍保留斜線（如 理化/地科）
    const shortCombo = computePosterSubjectFontLayout({
      subject: '理化/地科',
      cellWidth: 64,
      fontScale: 1.0,
      hasSubMeta: false,
    });
    expect(shortCombo.splitLines).toEqual(['理化/', '地科']);

    // 最嚴苛情境（360dp 開啟時間＋開啟師室＋125% 大字級，cellWidth: 54）：
    // 最長段落加上 Android 粗體餘裕（4.12 * 1.2 * fontSize）不得超過可用內寬（54 - 8）
    const comboStrictNarrow = computePosterSubjectFontLayout({
      subject: '天地(雙)/仁人(單)',
      cellWidth: 54,
      fontScale: 1.25,
      hasSubMeta: true,
    });
    expect(comboStrictNarrow.splitLines).toEqual(['天地(雙)', '仁人(單)']);
    expect(comboStrictNarrow.fontSize).toBeGreaterThanOrEqual(7.5);
    expect(4.12 * 1.2 * comboStrictNarrow.fontSize).toBeLessThanOrEqual(54 - 8 + 0.5);

    // 125% 長輩字級比 100% 明顯放大
    const short125 = computePosterSubjectFontLayout({
      subject: '國文',
      cellWidth: 64,
      fontScale: 1.25,
      hasSubMeta: true,
    });
    expect(short125.fontSize).toBeGreaterThan(short100.fontSize);

    // 關閉師室（無副標）時字體更大
    const shortNoMeta = computePosterSubjectFontLayout({
      subject: '國文',
      cellWidth: 64,
      fontScale: 1.0,
      hasSubMeta: false,
    });
    expect(shortNoMeta.fontSize).toBeGreaterThan(short100.fontSize);

    // 隱藏時間讓欄寬變寬時，4 字科目能再放大
    const fourWider = computePosterSubjectFontLayout({
      subject: '生活科技',
      cellWidth: 74,
      fontScale: 1.12,
      hasSubMeta: true,
    });
    const fourNarrow = computePosterSubjectFontLayout({
      subject: '生活科技',
      cellWidth: 50,
      fontScale: 1.12,
      hasSubMeta: true,
    });
    expect(fourWider.fontSize).toBeGreaterThan(fourNarrow.fontSize);

    // 窄欄寬（7 日模式）受安全上限保護不爆格
    const sevenDaysShort = computePosterSubjectFontLayout({
      subject: '國文',
      cellWidth: 42,
      fontScale: 1.25,
      hasSubMeta: false,
      isSevenDays: true,
      compactDensity: true,
    });
    expect(sevenDaysShort.fontSize).toBeLessThanOrEqual(14.0);
    expect(sevenDaysShort.fontSize).toBeGreaterThanOrEqual(8.2);
  });

  test('hasSchoolGridWeekend 僅在週末有學校正課時回傳 true', () => {
    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '週末測試',
      preset: 'junior_high',
    });
    tt.after_school_events = [
      {
        id: 'ev-sat',
        day: 'sat',
        title: '週六模擬考',
        startTime: '09:00',
        endTime: '12:00',
        pickupMode: 'self',
      },
    ];
    expect(hasSchoolGridWeekend(tt)).toBe(false);

    tt.school_grid = {
      sat: { '1': { subject: '數學輔導' } },
    };
    expect(hasSchoolGridWeekend(tt)).toBe(true);
  });

  test('buildPosterAfterSchoolRowData 能辨識全週同時段、異時段與同日多堂排序', () => {
    const sameTimeTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '同時段課後',
      preset: 'junior_high',
    });
    sameTimeTt.after_school_events = [
      {
        id: 'ev-1',
        day: 'mon',
        title: '數學班',
        startTime: '18:30',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
      },
      {
        id: 'ev-2',
        day: 'wed',
        title: '英文班',
        startTime: '18:30',
        endTime: '21:00',
        pickupMode: 'self',
      },
    ];
    const sameRes = buildPosterAfterSchoolRowData(sameTimeTt, MEMBERS, [
      'mon',
      'tue',
      'wed',
      'thu',
      'fri',
    ]);
    expect(sameRes.hasAnyInDisplayedDays).toBe(true);
    expect(sameRes.maxEventsPerDay).toBe(1);
    expect(sameRes.sharedTime).toEqual({
      startTime: '18:30',
      endTime: '21:00',
      timeLabel: '18:30-21:00',
    });
    expect(sameRes.eventsByDay.mon?.[0].pickupShort).toBe('智爸接');
    expect(sameRes.eventsByDay.wed?.[0].pickupShort).toBe('自返');

    const mixedTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '異時段與多堂課後',
      preset: 'junior_high',
    });
    mixedTt.after_school_events = [
      {
        id: 'ev-late',
        day: 'mon',
        title: '英文班',
        startTime: '19:30',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: MOM_ID,
      },
      {
        id: 'ev-early',
        day: 'mon',
        title: '數學班',
        startTime: '17:30',
        endTime: '19:00',
        pickupMode: 'self',
      },
      {
        id: 'ev-sat',
        day: 'sat',
        title: '週六模考',
        startTime: '09:00',
        endTime: '12:00',
        pickupMode: 'self',
      },
    ];
    const mixedRes = buildPosterAfterSchoolRowData(mixedTt, MEMBERS, [
      'mon',
      'tue',
      'wed',
      'thu',
      'fri',
    ]);
    expect(mixedRes.hasAnyInDisplayedDays).toBe(true);
    expect(mixedRes.sharedTime).toBeNull();
    expect(mixedRes.maxEventsPerDay).toBe(2);
    expect(mixedRes.eventsByDay.mon?.map((e) => e.id)).toEqual(['ev-early', 'ev-late']);
    expect(mixedRes.eventsByDay.sat).toBeUndefined();
  });

  test('classifyPosterTimeBand 與 buildPosterTimeBandGrid 能自動歸類時段、隱藏空列並支援同格多堂與共用時間', () => {
    expect(classifyPosterTimeBand('08:00')).toBe('morning');
    expect(classifyPosterTimeBand('11:59')).toBe('morning');
    expect(classifyPosterTimeBand('12:00')).toBe('afternoon');
    expect(classifyPosterTimeBand('17:29')).toBe('afternoon');
    expect(classifyPosterTimeBand('17:30')).toBe('evening');
    expect(classifyPosterTimeBand('20:00')).toBe('evening');

    const campTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '暑期衝刺營',
      preset: 'adult_schedule',
      mode: 'schedule',
    });
    campTt.after_school_events = [
      {
        id: 'm1',
        day: 'mon',
        title: '數學營',
        startTime: '09:00',
        endTime: '11:30',
        pickupMode: 'none',
      },
      {
        id: 'm2',
        day: 'wed',
        title: '英文營',
        startTime: '09:00',
        endTime: '11:30',
        pickupMode: 'none',
      },
      {
        id: 'e2',
        day: 'wed',
        title: '物理加強',
        startTime: '19:30',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
      },
      {
        id: 'e1',
        day: 'wed',
        title: '作文班',
        startTime: '18:00',
        endTime: '19:15',
        pickupMode: 'none',
      },
    ];

    const rows = buildPosterTimeBandGrid(campTt, MEMBERS, ['mon', 'tue', 'wed', 'thu', 'fri']);
    // 下午沒有任何課，應自動隱藏，僅回傳上午與晚上 2 列
    expect(rows.map((r) => r.key)).toEqual(['morning', 'evening']);
    expect(rows[0].sharedTime).toEqual({
      startTime: '09:00',
      endTime: '11:30',
      timeLabel: '09:00-11:30',
    });
    expect(rows[1].sharedTime).toBeNull();
    expect(rows[1].maxEventsPerDay).toBe(2);
    expect(rows[1].eventsByDay.wed?.map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  test('splitPosterTitleTwoLines 能對所有 5 字以上標題進行智慧兩行斷點且避免孤字', () => {
    // 4 字以內維持單行
    expect(splitPosterTitleTwoLines('國文')).toBeUndefined();
    expect(splitPosterTitleTwoLines('生活科技')).toBeUndefined();
    expect(splitPosterTitleTwoLines('班級經營')).toBeUndefined();

    // 第 1 層：符號斷點
    expect(splitPosterTitleTwoLines('天地(雙)/仁人(單)')).toEqual(['天地(雙)', '仁人(單)']);
    expect(splitPosterTitleTwoLines('理化/地科')).toEqual(['理化/', '地科']);
    expect(splitPosterTitleTwoLines('羽球 進階')).toEqual(['羽球', '進階']);
    expect(splitPosterTitleTwoLines('英語會話(上)')).toEqual(['英語會話', '(上)']);

    // 第 2 層：語意前綴 / 後綴 / 連接詞
    expect(splitPosterTitleTwoLines('國三英文班')).toEqual(['國三', '英文班']);
    expect(splitPosterTitleTwoLines('國三文科班')).toEqual(['國三', '文科班']);
    expect(splitPosterTitleTwoLines('國三數學班')).toEqual(['國三', '數學班']);
    expect(splitPosterTitleTwoLines('國三理化班')).toEqual(['國三', '理化班']);
    expect(splitPosterTitleTwoLines('自然理化加強班')).toEqual(['自然理化', '加強班']);
    expect(splitPosterTitleTwoLines('健康與體育')).toEqual(['健康', '與體育']);

    // 第 3 層：均分兜底（無孤字，平手偏好 2+3）
    expect(splitPosterTitleTwoLines('甲乙丙丁戊')).toEqual(['甲乙', '丙丁戊']);
    expect(splitPosterTitleTwoLines('甲乙丙丁戊己')).toEqual(['甲乙丙', '丁戊己']);
    expect(splitPosterTitleTwoLines('甲乙丙丁戊己庚')).toEqual(['甲乙丙', '丁戊己庚']);

    // 確認 2+3 平衡斷行後的 5 字課後標題能比舊版 4 字單行計算更寬鬆且放大字級
    const balancedLayout = computePosterSubjectFontLayout({
      subject: '國三英文班',
      cellWidth: 64,
      fontScale: 1.0,
      hasSubMeta: true,
    });
    expect(balancedLayout.splitLines).toEqual(['國三', '英文班']);
    expect(balancedLayout.fontSize).toBeGreaterThanOrEqual(11.0);
  });

  test('buildPosterDailyDismissalData 能辨識全週相同放學時間與異放學時間', () => {
    const sameTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '同放學測試',
      preset: 'junior_high',
    });
    sameTt.daily_dismissal = {
      mon: { time: '16:45' },
      tue: { time: '16:45' },
      wed: { time: '16:45' },
      thu: { time: '16:45' },
      fri: { time: '16:45' },
    };
    const sameRes = buildPosterDailyDismissalData(sameTt, ['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(sameRes.hasAny).toBe(true);
    expect(sameRes.sharedTime).toBe('16:45');
    expect(sameRes.timeByDay.mon).toBe('16:45');

    const mixedTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '異放學測試',
      preset: 'elementary',
    });
    mixedTt.daily_dismissal = {
      mon: { time: '16:00' },
      tue: { time: '12:40' },
      wed: { time: '12:40' },
      thu: { time: '16:00' },
      fri: { time: '12:40' },
    };
    const mixedRes = buildPosterDailyDismissalData(mixedTt, ['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(mixedRes.hasAny).toBe(true);
    expect(mixedRes.sharedTime).toBeNull();
    expect(mixedRes.timeByDay).toEqual({
      mon: '16:00',
      tue: '12:40',
      wed: '12:40',
      thu: '16:00',
      fri: '12:40',
    });
  });

  test('stripPosterLeadingEmoji 能去除開頭圖示且保留純文字與複合 Emoji 安全退回', () => {
    expect(stripPosterLeadingEmoji('🧪 帶實驗本')).toBe('帶實驗本');
    expect(stripPosterLeadingEmoji('🪈 帶樂器/直笛')).toBe('帶樂器/直笛');
    expect(stripPosterLeadingEmoji('👕 穿運動服')).toBe('穿運動服');
    expect(stripPosterLeadingEmoji('單字卡')).toBe('單字卡');
    expect(stripPosterLeadingEmoji('👨‍👩‍👧 帶家長簽名')).toBe('帶家長簽名');
    expect(stripPosterLeadingEmoji('🎒')).toBe('🎒');
    expect(stripPosterLeadingEmoji('   ')).toBe('');
  });

  test('buildPosterDailyMemoRowData 能依星期直欄彙整規則與課後攜帶物、去除開頭圖示並去重', () => {
    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '備忘列測試',
      preset: 'junior_high',
    });
    tt.subject_rules = [
      { id: 'r1', keyword: '實驗,理化', badge: '🧪 帶實驗本' },
      { id: 'r2', keyword: '體育', badge: '👕 穿運動服' },
      { id: 'r3', keyword: '音樂', badge: '🪈 帶樂器/直笛' },
    ];
    tt.school_grid = {
      mon: { '1': { subject: '理化' } },
      tue: { '1': { subject: '理化' }, '2': { subject: '體育' } },
      wed: { '1': { subject: '數學' } },
      thu: { '1': { subject: '理化' }, '2': { subject: '音樂' } },
      fri: { '1': { subject: '體育' } },
    };
    tt.after_school_events = [
      {
        id: 'ev1',
        day: 'mon',
        title: '國三英文班',
        startTime: '18:00',
        endTime: '21:00',
        pickupMode: 'member',
        pickupMemberId: DAD_ID,
        bringItems: ['帶實驗本', '單字卡'],
      },
    ];

    const memoRes = buildPosterDailyMemoRowData(tt, ['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(memoRes.hasAny).toBe(true);
    expect(memoRes.maxItemsPerDay).toBe(2);
    expect(memoRes.itemsByDay.mon).toEqual(['帶實驗本', '單字卡']);
    expect(memoRes.itemsByDay.tue).toEqual(['帶實驗本', '穿運動服']);
    expect(memoRes.itemsByDay.wed).toBeUndefined();
    expect(memoRes.itemsByDay.thu).toEqual(['帶實驗本', '帶樂器/直笛']);
    expect(memoRes.itemsByDay.fri).toEqual(['穿運動服']);
  });

  test('compareTimeStrings / compareEventTimes 支援無補零時間數值排序（9:00 在 15:30 之前）', () => {
    expect(compareTimeStrings('9:00', '15:30')).toBeLessThan(0);
    expect(compareTimeStrings('15:30', '9:00')).toBeGreaterThan(0);
    expect(compareTimeStrings('9:00', '09:00')).toBe(0);
    expect(compareTimeStrings('9:00', undefined)).toBeLessThan(0);
    expect(
      compareEventTimes(
        { startTime: '9:00', endTime: '10:00' },
        { startTime: '09:00', endTime: '11:00' }
      )
    ).toBeLessThan(0);
  });

  test('buildPosterAfterSchoolGroups 依時間先後排序並帶出必帶物品', () => {
    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: MOM_ID,
      title: '養生',
      preset: 'adult_schedule',
    });
    tt.after_school_events = [
      {
        id: 'ev-pm',
        day: 'sat',
        title: '健身',
        startTime: '15:30',
        endTime: '16:30',
        location: '大溪國小運動館',
        pickupMode: 'none',
        bringItems: ['水壺', '毛巾'],
      },
      {
        id: 'ev-am',
        day: 'sat',
        title: '腰頸復健',
        startTime: '9:00',
        endTime: '11:00',
        location: '長榮復健',
        pickupMode: 'none',
        bringItems: ['健保卡', ' 護腰 '],
      },
    ];

    const groups = buildPosterAfterSchoolGroups(tt, MEMBERS, ['sat', 'sun']);
    expect(groups).toHaveLength(1);
    expect(groups[0].day).toBe('sat');
    expect(groups[0].events.map((e) => e.title)).toEqual(['腰頸復健', '健身']);
    expect(groups[0].events[0].timeLabel).toBe('9:00-11:00');
    expect(groups[0].events[0].bringItems).toEqual(['健保卡', '護腰']);
    expect(groups[0].events[1].bringItems).toEqual(['水壺', '毛巾']);
  });

  test('一般排程七日窄欄支援 4 字標題 2+2 斷行且字體大於單行', () => {
    expect(splitPosterTitleTwoLines('腰頸復健')).toBeUndefined();
    expect(splitPosterTitleTwoLines('腰頸復健', true)).toEqual(['腰頸', '復健']);

    const singleLine = computePosterSubjectFontLayout({
      subject: '腰頸復健',
      cellWidth: 48,
      fontScale: 1,
      hasSubMeta: true,
      isSevenDays: true,
    });
    const wrapped = computePosterSubjectFontLayout({
      subject: '腰頸復健',
      cellWidth: 48,
      fontScale: 1,
      hasSubMeta: true,
      isSevenDays: true,
      preferWrapFourChar: true,
    });

    expect(wrapped.numberOfLines).toBe(2);
    expect(wrapped.splitLines).toEqual(['腰頸', '復健']);
    expect(wrapped.fontSize).toBeGreaterThan(singleLine.fontSize);
  });

  test('resolvePosterNowHighlight 能正確判斷上課中、下課空檔與邊界含括規則', () => {
    const tt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '國中課表',
      preset: 'junior_high',
    });
    // 2026-12-30 為週三 (wed)
    tt.school_grid = {
      wed: {
        '1': { subject: '理化' }, // 08:20 ~ 09:05
        '2': { subject: '數學' }, // 09:15 ~ 10:00
        '4': { subject: '國文' }, // 11:10 ~ 11:55
        '5': { subject: '生物複習' }, // 13:20 ~ 14:05
      },
    };
    tt.after_school_events = [
      {
        id: 'ev-wed-1',
        day: 'wed',
        title: '理化加強班',
        startTime: '18:00',
        endTime: '20:00',
        pickupMode: 'none',
      },
    ];

    // startTime 含界：09:15 應命中第 2 節數學
    const atStart = resolvePosterNowHighlight(tt, new Date(2026, 11, 30, 9, 15));
    expect(atStart.todayDayKey).toBe('wed');
    expect(atStart.mode).toBe('active');
    expect(atStart.activePeriodKey).toBe('2');
    expect(atStart.nextPeriodKey).toBeNull();
    expect(atStart.bannerBadgeText).toBe('進行中');
    expect(atStart.bannerMainText).toContain('第2節 數學');

    // endTime 排除邊界：10:00 應視為下課空檔，跳過空堂第 3 節指向第 4 節國文
    const atEnd = resolvePosterNowHighlight(tt, new Date(2026, 11, 30, 10, 0));
    expect(atEnd.mode).toBe('next');
    expect(atEnd.activePeriodKey).toBeNull();
    expect(atEnd.nextPeriodKey).toBe('4');
    expect(atEnd.bannerBadgeText).toBe('下一節');
    expect(atEnd.bannerMainText).toBe('11:10 第4節 國文');

    // 下課 10 分鐘：09:10 指向第 2 節數學
    const recess = resolvePosterNowHighlight(tt, new Date(2026, 11, 30, 9, 10));
    expect(recess.mode).toBe('next');
    expect(recess.nextPeriodKey).toBe('2');

    // 午休時段（全天有上午＋下午課）：12:30 命中 noon 並預告第 5 節
    const noon = resolvePosterNowHighlight(tt, new Date(2026, 11, 30, 12, 30));
    expect(noon.mode).toBe('noon');
    expect(noon.isNoonBreakActive).toBe(true);
    expect(noon.nextPeriodKey).toBe('5');
    expect(noon.bannerBadgeText).toBe('午休中');
    expect(noon.bannerMainText).toBe('下節 13:20 生物複習');

    // 放學後、補習前：17:00 預告課後行程
    const beforeAfter = resolvePosterNowHighlight(tt, new Date(2026, 11, 30, 17, 0));
    expect(beforeAfter.mode).toBe('next');
    expect(beforeAfter.nextPeriodKey).toBeNull();
    expect(beforeAfter.nextEventIds).toEqual(['ev-wed-1']);
    expect(beforeAfter.bannerBadgeText).toBe('下一項');

    // 課後進行中：18:30
    const duringAfter = resolvePosterNowHighlight(tt, new Date(2026, 11, 30, 18, 30));
    expect(duringAfter.mode).toBe('active');
    expect(duringAfter.activeEventIds).toEqual(['ev-wed-1']);
    expect(duringAfter.bannerMainText).toBe('理化加強班 · 18:00-20:00');

    // 晚間全部行程結束後：21:00 回傳 none
    const done = resolvePosterNowHighlight(tt, new Date(2026, 11, 30, 21, 0));
    expect(done.mode).toBe('none');
    expect(done.activePeriodKey).toBeNull();
    expect(done.activeEventIds).toEqual([]);
    expect(done.nextPeriodKey).toBeNull();
    expect(done.nextEventIds).toEqual([]);
    expect(done.bannerBadgeText).toBeNull();
  });

  test('resolvePosterNowHighlight 半天課表不誤判午休且支援無結束時間行程預設推算與截斷', () => {
    const halfDayTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: KID_3_ID,
      title: '國小半天課表',
      preset: 'elementary',
    });
    halfDayTt.school_grid = {
      wed: {
        '1': { subject: '國語' },
        '4': { subject: '數學' }, // 11:20 ~ 12:00，無下午課程
      },
    };
    const noonHalf = resolvePosterNowHighlight(halfDayTt, new Date(2026, 11, 30, 12, 30));
    expect(noonHalf.isNoonBreakActive).toBe(false);
    expect(noonHalf.mode).toBe('none');

    const schedTt = createEmptyTimetable({
      ledgerId: LEDGER_ID,
      memberId: DAD_ID,
      title: '爸爸運動排程',
      preset: 'adult_schedule',
    });
    schedTt.after_school_events = [
      {
        id: 'ev-a',
        day: 'tue',
        title: '暖身伸展',
        startTime: '18:00',
        // 未填 endTime，且下一筆 18:40 開始，應於 18:40 截斷
        pickupMode: 'none',
      },
      {
        id: 'ev-b',
        day: 'tue',
        title: '重量訓練',
        startTime: '18:40',
        // 未填 endTime，且無下一筆，應預設 60 分鐘至 19:40
        pickupMode: 'none',
      },
    ];

    // 2026-12-29 為週二 (tue)
    const beforeA = resolvePosterNowHighlight(schedTt, new Date(2026, 11, 29, 17, 15));
    expect(beforeA.mode).toBe('next');
    expect(beforeA.nextEventIds).toEqual(['ev-a']);
    expect(beforeA.nextTimeBandKeys).toEqual(['evening']);

    const duringA = resolvePosterNowHighlight(schedTt, new Date(2026, 11, 29, 18, 30));
    expect(duringA.mode).toBe('active');
    expect(duringA.activeEventIds).toEqual(['ev-a']);
    expect(duringA.activeTimeBandKeys).toEqual(['evening']);

    // 18:40 應切換至 ev-b（ev-a 被下一筆截斷）
    const atB = resolvePosterNowHighlight(schedTt, new Date(2026, 11, 29, 18, 40));
    expect(atB.mode).toBe('active');
    expect(atB.activeEventIds).toEqual(['ev-b']);

    // 19:39 仍在預設 60 分鐘內
    const endBMinus = resolvePosterNowHighlight(schedTt, new Date(2026, 11, 29, 19, 39));
    expect(endBMinus.mode).toBe('active');
    expect(endBMinus.activeEventIds).toEqual(['ev-b']);

    // 19:40 已超過預設 60 分鐘
    const endB = resolvePosterNowHighlight(schedTt, new Date(2026, 11, 29, 19, 40));
    expect(endB.mode).toBe('none');
  });
});
