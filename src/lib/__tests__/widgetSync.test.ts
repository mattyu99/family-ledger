import { extractWidgetSnapshot } from '../widgetSync';
import { getLocalDateYmd } from '../memo';
import { MOBILE_BARCODE_ICON_PERSONAL, MOBILE_BARCODE_ICON_SHARED } from '../code39';
import { Transaction, Ledger, PaymentAccount } from '../../types';

describe('Android 桌面小工具快照萃取與待辦隱私分流測試 (widgetSync.ts)', () => {
  const futureDate = new Date();
  futureDate.setDate(futureDate.getDate() + 5);
  const futureYmd = getLocalDateYmd(futureDate);

  const mockLedger: Ledger = {
    id: 'ledger-main-id',
    name: '幸福家庭記帳本',
    currency: 'TWD',
    created_by: 'user-dad',
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const mockMembers = [
    { id: 'user-dad', display_name: '智爸', is_admin: true },
    { id: 'user-mom', display_name: '智媽', is_admin: false },
    { id: 'user-kid', display_name: '小寶', is_admin: false },
  ];

  const mockTransactions: Transaction[] = [
    {
      id: 'tx-family-1',
      ledger_id: 'ledger-main-id',
      type: 'memo',
      amount: 0,
      creator_id: 'user-dad',
      paid_by: 'user-dad',
      reminder_target: 'family', // 全家待辦
      reminder_date: futureYmd,
      note: '[🛒 採買清單]\n- [ ] 全脂鮮奶\n- [ ] 雞蛋一盒',
      category_id: 'cat-1',
      transacted_at: '2026-11-01T10:00:00.000Z',
      created_at: '2026-11-01T10:00:00.000Z',
      is_settled: false,
    },
    {
      id: 'tx-mom-personal',
      ledger_id: 'ledger-main-id',
      type: 'memo',
      amount: 0,
      creator_id: 'user-mom',
      paid_by: 'user-mom', // 媽媽專屬個人待辦
      reminder_target: 'personal',
      reminder_date: '2026-11-08',
      note: '[🏥 醫療健康] 媽媽牙醫回診檢查',
      category_id: 'cat-2',
      transacted_at: '2026-11-01T11:00:00.000Z',
      created_at: '2026-11-01T11:00:00.000Z',
      is_settled: false,
    },
    {
      id: 'tx-dad-personal',
      ledger_id: 'ledger-main-id',
      type: 'memo',
      amount: 0,
      creator_id: 'user-dad',
      paid_by: 'user-dad', // 爸爸專屬個人待辦
      reminder_target: 'personal',
      reminder_date: futureYmd,
      note: '[🚗 車輛保養] 汽車定期檢驗',
      category_id: 'cat-3',
      transacted_at: '2026-11-01T12:00:00.000Z',
      created_at: '2026-11-01T12:00:00.000Z',
      is_settled: false,
    },
    {
      id: 'tx-settled-memo',
      ledger_id: 'ledger-main-id',
      type: 'memo',
      amount: 0,
      creator_id: 'user-dad',
      paid_by: 'user-dad',
      reminder_target: 'family',
      note: '已經辦妥的待辦',
      category_id: 'cat-1',
      transacted_at: '2026-11-01T09:00:00.000Z',
      created_at: '2026-11-01T09:00:00.000Z',
      is_settled: true, // 已辦妥
    },
  ];

  it('爸爸登入時，桌面小工具只呈現全家待辦與爸爸個人待辦，媽媽專屬待辦應嚴格隱藏', () => {
    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-dad');
    const titles = snapshot.pendingMemos.map(m => m.title);

    expect(titles.some(t => t.includes('採買清單'))).toBe(true);
    expect(titles.some(t => t.includes('車輛保養'))).toBe(true);
    expect(titles.some(t => t.includes('醫療健康'))).toBe(false); // 媽媽的隱私待辦被排除
  });

  it('媽媽登入時，桌面小工具只呈現全家待辦與媽媽個人待辦，爸爸專屬待辦應嚴格隱藏', () => {
    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-mom');
    const titles = snapshot.pendingMemos.map(m => m.title);

    expect(titles.some(t => t.includes('採買清單'))).toBe(true);
    expect(titles.some(t => t.includes('醫療健康'))).toBe(true);
    expect(titles.some(t => t.includes('車輛保養'))).toBe(false); // 爸爸的隱私待辦被排除
  });

  it('已辦妥 (is_settled = true) 的待辦事項絕不出現在桌面小工具中', () => {
    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-dad');
    const allTitles = snapshot.pendingMemos.map(m => m.title);
    expect(allTitles.some(t => t.includes('已經辦妥的待辦'))).toBe(false);
  });

  it('全家待辦之 badgeText 應為純淨日期標籤，不附加記錄者人名', () => {
    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-dad');
    const familyItem = snapshot.pendingMemos.find(m => m.title.includes('採買清單'));
    expect(familyItem).toBeDefined();
    expect(familyItem?.badgeText).toBe(futureYmd.slice(5));
    expect(familyItem?.badgeText).not.toContain('智爸');
    expect(familyItem?.assigneeName).toBeUndefined();
  });

  it('個人專屬待辦之 badgeText 應附帶成員人名 (例如 11-15 · 智爸)', () => {
    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-dad');
    const personalItem = snapshot.pendingMemos.find(m => m.title.includes('車輛保養'));
    expect(personalItem).toBeDefined();
    expect(personalItem?.badgeText).toBe(`${futureYmd.slice(5)} · 智爸`);
    expect(personalItem?.assigneeName).toBe('智爸');
  });

  it('桌面小工具內文應自動清除 Markdown 核取方塊前綴 (- [ ])', () => {
    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-dad');
    const familyItem = snapshot.pendingMemos.find(m => m.title.includes('採買清單'));
    expect(familyItem?.content).not.toContain('- [ ]');
    expect(familyItem?.content).toContain('全脂鮮奶');
  });

  it('桌面小工具快照最多可支援並萃取前 4 筆待辦事項', () => {
    const fourMemos: Transaction[] = [
      { id: '1', ledger_id: 'l1', type: 'memo', amount: 0, creator_id: 'u1', paid_by: 'u1', reminder_target: 'family', reminder_date: '2026-11-01', note: '待辦1', category_id: 'c', transacted_at: '2026-11-01', created_at: '2026-11-01', is_settled: false },
      { id: '2', ledger_id: 'l1', type: 'memo', amount: 0, creator_id: 'u1', paid_by: 'u1', reminder_target: 'family', reminder_date: '2026-11-02', note: '待辦2', category_id: 'c', transacted_at: '2026-11-01', created_at: '2026-11-01', is_settled: false },
      { id: '3', ledger_id: 'l1', type: 'memo', amount: 0, creator_id: 'u1', paid_by: 'u1', reminder_target: 'family', reminder_date: '2026-11-03', note: '待辦3', category_id: 'c', transacted_at: '2026-11-01', created_at: '2026-11-01', is_settled: false },
      { id: '4', ledger_id: 'l1', type: 'memo', amount: 0, creator_id: 'u1', paid_by: 'u1', reminder_target: 'family', reminder_date: '2026-11-04', note: '待辦4', category_id: 'c', transacted_at: '2026-11-01', created_at: '2026-11-01', is_settled: false },
      { id: '5', ledger_id: 'l1', type: 'memo', amount: 0, creator_id: 'u1', paid_by: 'u1', reminder_target: 'family', reminder_date: '2026-11-05', note: '待辦5', category_id: 'c', transacted_at: '2026-11-01', created_at: '2026-11-01', is_settled: false },
    ];
    const snapshot = extractWidgetSnapshot(mockLedger, fourMemos, mockMembers, 'u1');
    expect(snapshot.pendingMemos.length).toBe(4);
    expect(snapshot.pendingMemos.map(m => m.rawTitle)).toEqual(['待辦1', '待辦2', '待辦3', '待辦4']);
  });

  it('桌面小工具帳本名稱應自動剔除括號後綴 (如 SWEETHOME)，避免擠壓小工具標題列', () => {
    const demoLedger: Ledger = {
      id: 'ee100000-0000-4000-8000-000000000001',
      name: '💖 甜心示範家庭 (SWEETHOME)',
      currency: 'TWD',
      created_by: 'u1',
      created_at: '2026-01-01T00:00:00.000Z',
    };
    const snapshot = extractWidgetSnapshot(demoLedger, mockTransactions, mockMembers, 'user-dad');
    expect(snapshot.ledgerName).toBe('💖 甜心示範家庭');
  });

  it('桌面小工具解除置頂排序綁定：嚴格依照緊急程度（到期日由近至遠）排序，不被不緊急的置頂事項排擠', () => {
    const memosWithPin: Transaction[] = [
      {
        id: 'memo-urgent',
        ledger_id: 'l1',
        type: 'memo',
        amount: 0,
        creator_id: 'u1',
        paid_by: 'u1',
        reminder_target: 'family',
        reminder_date: '2026-11-01', // 緊急事件（日期較早/已到期）
        note: '緊急採買待辦',
        category_id: 'c',
        transacted_at: '2026-11-01',
        created_at: '2026-11-01',
        is_settled: false,
        is_pinned: false,
      },
      {
        id: 'memo-pinned',
        ledger_id: 'l1',
        type: 'memo',
        amount: 0,
        creator_id: 'u1',
        paid_by: 'u1',
        reminder_target: 'family',
        reminder_date: '2026-11-15', // 日期較晚，但有置頂
        note: '重要家庭置頂事項',
        category_id: 'c',
        transacted_at: '2026-11-01',
        created_at: '2026-11-01',
        is_settled: false,
        is_pinned: true,
      },
    ];

    const snapshot = extractWidgetSnapshot(mockLedger, memosWithPin, mockMembers, 'u1');
    expect(snapshot.pendingMemos.length).toBe(2);
    // 第一筆應為最緊急的項目 (2026-11-01)，不被置頂排擠
    expect(snapshot.pendingMemos[0].id).toBe('memo-urgent');
    expect(snapshot.pendingMemos[0].title).toContain('緊急採買待辦');
    // 第二筆為日期較晚的置頂項目 (2026-11-15)，若有置頂標題仍可附帶 📌 識別
    expect(snapshot.pendingMemos[1].id).toBe('memo-pinned');
    expect(snapshot.pendingMemos[1].title).toContain('📌 重要家庭置頂事項');
  });

  it('本月總支出 (monthlyExpense) 應包含一般支出與轉帳內含手續費', () => {
    const nowIso = new Date().toISOString();
    const txsWithFee: Transaction[] = [
      {
        id: 'tx-exp-1',
        ledger_id: 'l1',
        type: 'expense',
        amount: 500,
        creator_id: 'user-dad',
        paid_by: 'user-dad',
        category_id: 'c1',
        transacted_at: nowIso,
        created_at: nowIso,
        is_settled: false,
      },
      {
        id: 'tx-tr-fee',
        ledger_id: 'l1',
        type: 'transfer',
        amount: 10000,
        creator_id: 'user-dad',
        paid_by: 'user-dad',
        category_id: 'c1',
        note: '【🏦 手續費 $15】跨行轉帳',
        transacted_at: nowIso,
        created_at: nowIso,
        is_settled: true,
      },
    ];
    const snapshot = extractWidgetSnapshot(mockLedger, txsWithFee, mockMembers, 'user-dad');
    expect(snapshot.monthlyExpense).toBe(515);
  });

  it('手機條碼快照應同時保留個人條碼與另一支全家共用條碼，供桌面小工具免開 App 秒切', () => {
    const accounts: PaymentAccount[] = [
      {
        id: 'acc-mom-personal',
        ledger_id: 'ledger-main-id',
        name: '智媽的手機條碼',
        type: 'carrier',
        user_id: 'user-mom',
        card_number: '/MOM1234',
        icon: MOBILE_BARCODE_ICON_PERSONAL,
        balance: 0,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'acc-dad-shared',
        ledger_id: 'ledger-main-id',
        name: '智爸的手機條碼',
        type: 'carrier',
        user_id: 'user-dad',
        card_number: '/DAD5678',
        icon: MOBILE_BARCODE_ICON_SHARED,
        balance: 0,
        sort_order: 2,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ];

    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-mom', accounts);
    expect(snapshot.mobileBarcode).toBe('/MOM1234');
    expect(snapshot.mobileBarcodeIsShared).toBe(false);
    expect(snapshot.personalMobileBarcode).toBe('/MOM1234');
    expect(snapshot.personalMobileBarcodeOwnerName).toBe('智媽');
    expect(snapshot.sharedMobileBarcode).toBe('/DAD5678');
    expect(snapshot.sharedMobileBarcodeOwnerName).toBe('智爸');
  });

  it('當登入成員的個人條碼本身即為全家共用條碼時，個人與共用欄位皆應正確標示', () => {
    const accounts: PaymentAccount[] = [
      {
        id: 'acc-dad-shared',
        ledger_id: 'ledger-main-id',
        name: '智爸的手機條碼',
        type: 'carrier',
        user_id: 'user-dad',
        card_number: '/DAD5678',
        icon: MOBILE_BARCODE_ICON_SHARED,
        balance: 0,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ];

    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-dad', accounts);
    expect(snapshot.mobileBarcode).toBe('/DAD5678');
    expect(snapshot.mobileBarcodeIsShared).toBe(true);
    expect(snapshot.personalMobileBarcode).toBe('/DAD5678');
    expect(snapshot.sharedMobileBarcode).toBe('/DAD5678');
    expect(snapshot.sharedMobileBarcodeOwnerName).toBe('智爸');
  });

  it('當成員尚未設定個人條碼而僅有全家共用條碼時，應沿用共用條碼且不誤寫入個人條碼欄位', () => {
    const accounts: PaymentAccount[] = [
      {
        id: 'acc-dad-shared',
        ledger_id: 'ledger-main-id',
        name: '智爸的手機條碼',
        type: 'carrier',
        user_id: 'user-dad',
        card_number: '/DAD5678',
        icon: MOBILE_BARCODE_ICON_SHARED,
        balance: 0,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ];

    const snapshot = extractWidgetSnapshot(mockLedger, mockTransactions, mockMembers, 'user-kid', accounts);
    expect(snapshot.mobileBarcode).toBe('/DAD5678');
    expect(snapshot.mobileBarcodeIsShared).toBe(true);
    expect(snapshot.personalMobileBarcode).toBeUndefined();
    expect(snapshot.sharedMobileBarcode).toBe('/DAD5678');
    expect(snapshot.sharedMobileBarcodeOwnerName).toBe('智爸');
  });

  it('未簽收之重要家庭留言應優先置頂於待辦小工具第 1 列並標示待簽收', () => {
    const txsWithNotice: Transaction[] = [
      ...mockTransactions,
      {
        id: 'tx-important-notice',
        ledger_id: 'ledger-main-id',
        type: 'memo',
        amount: 0,
        creator_id: 'user-mom',
        paid_by: 'user-mom',
        reminder_target: 'family',
        merchant: '重要留言',
        note: '[📢 家庭留言]\n🚨 重要留言\n🎯 對象：智爸\n明天提前接小寶放學',
        category_id: 'cat-1',
        transacted_at: '2026-12-30T08:00:00.000Z',
        created_at: '2026-12-30T08:00:00.000Z',
        is_settled: false,
      },
    ];
    const snapshot = extractWidgetSnapshot(mockLedger, txsWithNotice, mockMembers, 'user-dad');
    expect(snapshot.pendingMemos[0].id).toBe('tx-important-notice');
    expect(snapshot.pendingMemos[0].isImportantNotice).toBe(true);
    expect(snapshot.pendingMemos[0].badgeText).toBe('待簽收');
    expect(snapshot.pendingMemos[0].rawTitle).toContain('🚨');
  });

  it('學生上學小管家卡片與行程分頁應整合課表必帶、接送、留言與悠遊卡餘額，且本人固定排第 1 張', () => {
    const accounts: PaymentAccount[] = [
      {
        id: 'acc-kid-easycard',
        ledger_id: 'ledger-main-id',
        name: '小寶悠遊卡',
        type: 'stored_value',
        user_id: 'user-kid',
        balance: 85,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ];
    const timetables: any[] = [
      {
        id: 'tt-kid',
        ledger_id: 'ledger-main-id',
        member_id: 'user-kid',
        title: '國小三年級',
        mode: 'school',
        preset: 'elementary',
        periods: [{ key: '1', label: '第1節', startTime: '08:40', endTime: '09:20' }],
        school_grid: {
          mon: { '1': { subject: '體育' } },
          tue: { '1': { subject: '體育' } },
          wed: { '1': { subject: '體育' } },
          thu: { '1': { subject: '體育' } },
          fri: { '1': { subject: '體育' } },
          sat: { '1': { subject: '體育' } },
          sun: { '1': { subject: '體育' } },
        },
        subject_rules: [{ id: 'rule-pe', keyword: '體育', badge: '👕 穿體育服', isOutfit: true }],
        daily_dismissal: {},
        after_school_events: [],
        day_overrides: [],
        exam_countdowns: [],
        is_archived: false,
      },
    ];
    const txsWithKidNotice: Transaction[] = [
      {
        id: 'tx-kid-notice',
        ledger_id: 'ledger-main-id',
        type: 'memo',
        amount: 0,
        creator_id: 'user-mom',
        paid_by: 'user-mom',
        reminder_target: 'family',
        merchant: '家庭留言',
        note: '[📢 家庭留言]\n🎯 對象：小寶\n放學直接去阿嬤家',
        category_id: 'cat-1',
        transacted_at: '2026-12-30T08:00:00.000Z',
        created_at: '2026-12-30T08:00:00.000Z',
        is_settled: false,
      },
    ];
    const snapshot = extractWidgetSnapshot(
      mockLedger,
      txsWithKidNotice,
      mockMembers,
      'user-kid',
      accounts,
      timetables
    );
    expect(snapshot.scheduleItems && snapshot.scheduleItems.length).toBeGreaterThan(0);
    expect(snapshot.scheduleItems![0].title).toContain('小寶');
    expect(snapshot.studentCards && snapshot.studentCards.length).toBe(1);
    const card = snapshot.studentCards![0];
    expect(card.memberName).toBe('小寶');
    expect(card.timetableMode).toBe('school');
    expect(card.headerTitle).toContain('🎒 小寶');
    expect(card.headerTitle).toContain('上學');
    expect(card.posterBtnLabel).toBe('📅 一頁課表');
    expect(card.line1).toContain('穿體育服');
    expect(card.line3).toContain('放學直接去阿嬤家');
    expect(card.transitCardBalance).toBe(85);
    expect(card.transitCardLow).toBe(true);
  });

  it('成人純排程模式卡片應顯示「今日排程」與「一頁排程」，不誤用上學文案', () => {
    const dadProfile = { id: 'user-dad', display_name: '智爸', avatar_url: '👨', role: 'owner' };
    const dadMembers = [dadProfile, ...mockMembers];
    const dadSchedule: any[] = [
      {
        id: 'tt-dad',
        ledger_id: 'ledger-main-id',
        member_id: 'user-dad',
        title: '智爸日常排程',
        mode: 'schedule',
        preset: 'adult',
        periods: [],
        school_grid: {},
        subject_rules: [],
        daily_dismissal: {},
        after_school_events: [],
        day_overrides: [],
        exam_countdowns: [],
        is_archived: false,
      },
    ];
    const snapshot = extractWidgetSnapshot(
      mockLedger,
      [],
      dadMembers,
      'user-dad',
      [],
      dadSchedule
    );
    expect(snapshot.studentCards && snapshot.studentCards.length).toBe(1);
    const card = snapshot.studentCards![0];
    expect(card.timetableMode).toBe('schedule');
    expect(card.headerTitle).toContain('🗓️ 智爸');
    expect(card.headerTitle).toContain('排程');
    expect(card.headerTitle).not.toContain('上學');
    expect(card.posterBtnLabel).toBe('📅 一頁排程');
    expect(card.line1).not.toContain('無正課安排');
    expect(card.line2).not.toContain('無課後與接送排程');

    // 若有排程活動，3×2 行程分頁也應顯示 🗓️ 圖示而非 🎒（填入全週確保不受夜間切明日規則影響）
    const allDays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
    const dadScheduleWithEvent: any[] = [
      {
        ...dadSchedule[0],
        after_school_events: allDays.map((day) => ({
          id: `ev-rehab-${day}`,
          day,
          startTime: '18:30',
          endTime: '20:00',
          title: '復健運動',
          pickupMode: 'none',
        })),
      },
    ];
    const snapWithEv = extractWidgetSnapshot(
      mockLedger,
      [],
      dadMembers,
      'user-dad',
      [],
      dadScheduleWithEvent
    );
    expect(snapWithEv.scheduleItems && snapWithEv.scheduleItems[0].title).toContain('🗓️ 智爸');
    expect(snapWithEv.studentCards![0].line1).toContain('復健運動');
  });
});
