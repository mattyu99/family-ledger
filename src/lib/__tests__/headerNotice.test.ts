import { buildHeaderNoticeInfo, extractMemoPreviewText } from '../headerNotice';
import { Profile, RecurringRule, Transaction } from '../../types/database';
import { getBillDueInfoForPeriod } from '../recurring';

const NOW = new Date(2026, 10, 29, 10, 0, 0); // 2026-11-29
const TODAY_YMD = '2026-11-29';

const USER_DAD: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  display_name: '智爸',
};

function makeRule(overrides: Partial<RecurringRule> = {}): RecurringRule {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    ledger_id: '33333333-3333-4333-8333-333333333333',
    name: '中華電信月租',
    amount_type: 'fixed',
    default_amount: 599,
    category_id: '44444444-4444-4444-8444-444444444444',
    merchant: '中華電信',
    paid_by: USER_DAD.id,
    payment_method: 'credit_card',
    frequency: 'monthly',
    due_day: 30,
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

function makeMemo(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    ledger_id: '33333333-3333-4333-8333-333333333333',
    creator_id: USER_DAD.id,
    amount: 0,
    type: 'memo',
    category_id: '44444444-4444-4444-8444-444444444444',
    paid_by: USER_DAD.id,
    payment_method: 'cash',
    transacted_at: '2026-11-29T08:00:00+08:00',
    created_at: '2026-11-29T08:00:00+08:00',
    reminder_date: TODAY_YMD,
    note: '帶小孩打預防針',
    is_settled: false,
    ...overrides,
  };
}

describe('首頁待辦與待繳橫條文案計算 (headerNotice.ts)', () => {
  describe('雙邊同時有事', () => {
    it('應維持精簡標題並關閉單行尾標', () => {
      const bill = getBillDueInfoForPeriod(makeRule(), NOW, NOW);
      const memo = makeMemo();
      const info = buildHeaderNoticeInfo({
        transactions: [memo],
        pendingMemos: [memo],
        pendingBills: [bill],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.hasPendingBills).toBe(true);
      expect(info.hasMemoNotice).toBe(true);
      expect(info.isSingleBillRow).toBe(false);
      expect(info.isSingleMemoRow).toBe(false);
      expect(info.billTitle).toBe('待繳帳單 (1)');
      expect(info.memoTitle).toBe('今日待辦 (1)');
      expect(info.billTrailingBadge).toBeNull();
      expect(info.memoTrailingBadge).toBeNull();
    });
  });

  describe('單獨待繳帳單橫條', () => {
    it('1 筆固定金額帳單應顯示帳單名與到期狀態，且不顯示金額或逾期尾標', () => {
      const bill = getBillDueInfoForPeriod(makeRule({ name: '中華電信月租', due_day: 30, default_amount: 599 }), NOW, NOW);
      const info = buildHeaderNoticeInfo({
        transactions: [],
        pendingMemos: [],
        pendingBills: [bill],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.isSingleBillRow).toBe(true);
      expect(info.billSingleTitle).toBe('待繳 · 中華電信月租（明日扣款）');
      expect(info.billTrailingBadge).toBeNull();
      expect(info.billFullBadge).toBeNull();
      expect(info.billOverdueCount).toBe(0);

      const overdueSingle = getBillDueInfoForPeriod(
        makeRule({ id: 'b-overdue-1', name: '筆電', due_day: 26, default_amount: 2500 }),
        NOW,
        NOW
      );
      const overdueInfo = buildHeaderNoticeInfo({
        transactions: [],
        pendingMemos: [],
        pendingBills: [overdueSingle],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });
      expect(overdueInfo.billSingleTitle).toBe('待繳 · 筆電（逾期 3 天）');
      expect(overdueInfo.billTrailingBadge).toBeNull();
      expect(overdueInfo.billFullBadge).toBeNull();
      expect(overdueInfo.billOverdueCount).toBe(1);
    });

    it('1 筆浮動金額帳單同樣不顯示金額尾標', () => {
      const bill = getBillDueInfoForPeriod(
        makeRule({ name: '電費', amount_type: 'variable', default_amount: 1800, due_day: 29 }),
        NOW,
        NOW
      );
      const info = buildHeaderNoticeInfo({
        transactions: [],
        pendingMemos: [],
        pendingBills: [bill],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.billSingleTitle).toBe('待繳 · 電費（今日扣款）');
      expect(info.billTrailingBadge).toBeNull();
      expect(info.billFullBadge).toBeNull();
      expect(info.billOverdueCount).toBe(0);
    });

    it('無預估金額或開啟隱私遮罩時，顯示一致且不顯示尾標', () => {
      const zeroBill = getBillDueInfoForPeriod(
        makeRule({ name: '天然瓦斯費', amount_type: 'variable', default_amount: 0, due_day: 29 }),
        NOW,
        NOW
      );
      const infoZero = buildHeaderNoticeInfo({
        transactions: [],
        pendingMemos: [],
        pendingBills: [zeroBill],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });
      expect(infoZero.billSingleTitle).toBe('待繳 · 天然瓦斯費（今日扣款）');
      expect(infoZero.billTrailingBadge).toBeNull();
      expect(infoZero.billFullBadge).toBeNull();

      const pricedBill = getBillDueInfoForPeriod(makeRule({ default_amount: 1200, due_day: 29 }), NOW, NOW);
      const infoMasked = buildHeaderNoticeInfo({
        transactions: [],
        pendingMemos: [],
        pendingBills: [pricedBill],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        isPrivacyMaskActive: true,
        now: NOW,
      });
      expect(infoMasked.billSingleTitle).toBe('待繳 · 中華電信月租（今日扣款）');
      expect(infoMasked.billTrailingBadge).toBeNull();
      expect(infoMasked.billFullBadge).toBeNull();
    });

    it('多筆待繳含逾期與浮動金額時應計算逾期筆數並省略右下金額與狀態膠囊（遮罩內外一致）', () => {
      const overdueBill = getBillDueInfoForPeriod(
        makeRule({ id: 'b1', name: '水費', amount_type: 'variable', default_amount: 650, due_day: 27 }),
        NOW,
        NOW
      );
      const todayBill = getBillDueInfoForPeriod(
        makeRule({ id: 'b2', name: '電費', amount_type: 'variable', default_amount: 1800, due_day: 29 }),
        NOW,
        NOW
      );
      const info = buildHeaderNoticeInfo({
        transactions: [],
        pendingMemos: [],
        pendingBills: [overdueBill, todayBill],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.billSingleTitle).toBe('待繳(2) · 水費（逾期 2 天）等');
      expect(info.billTrailingBadge).toBeNull();
      expect(info.billFullBadge).toBeNull();
      expect(info.billOverdueCount).toBe(1);

      const masked = buildHeaderNoticeInfo({
        transactions: [],
        pendingMemos: [],
        pendingBills: [overdueBill, todayBill],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        isPrivacyMaskActive: true,
        now: NOW,
      });
      expect(masked.billSingleTitle).toBe(info.billSingleTitle);
      expect(masked.billTrailingBadge).toBeNull();
      expect(masked.billFullBadge).toBeNull();
      expect(masked.billOverdueCount).toBe(1);
    });
  });

  describe('單獨待辦與協作橫條', () => {
    it('採買協作搭配額外待辦時應顯示進度與最急待辦名稱及待辦尾標', () => {
      const groceryOrder = makeMemo({
        id: 'm-grocery',
        note: '[🛒 採買清單] 【＋我要買】\n- [x] 洗手精\n- [ ] 浴帽',
        reminder_date: undefined,
      });
      const urgentTodo = makeMemo({
        id: 'm-todo-1',
        reminder_date: TODAY_YMD,
        note: '- [ ] 繳電話費',
      });
      const todo2 = makeMemo({
        id: 'm-todo-2',
        reminder_date: TODAY_YMD,
        note: '拿乾洗衣物',
      });
      const todo3 = makeMemo({
        id: 'm-todo-3',
        reminder_date: TODAY_YMD,
        note: '買牛奶',
      });

      const info = buildHeaderNoticeInfo({
        transactions: [groceryOrder, urgentTodo, todo2, todo3],
        pendingMemos: [urgentTodo, todo2, todo3],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.isSingleMemoRow).toBe(true);
      expect(info.chipIcon).toBe('🛒');
      expect(info.memoSingleTitle).toBe('賣場採買中 (1/2) · 待辦：繳電話費');
      expect(info.memoTrailingBadge).toBe('待辦 3');
    });

    it('僅有採買協作無其他待辦時應顯示剩餘未買項目與完成項數', () => {
      const groceryOrder = makeMemo({
        id: 'm-grocery',
        reminder_date: undefined,
        note: '[🛒 好市多採買] 【＋我要買】\n- [x] 鮮奶\n- [ ] 藍莓',
      });
      const info = buildHeaderNoticeInfo({
        transactions: [groceryOrder],
        pendingMemos: [],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.memoSingleTitle).toBe('好市多採買中 · 剩 藍莓');
      expect(info.memoTrailingBadge).toBe('1/2項');
    });

    it('點餐開團應支援顯示份數與金額，並在隱私模式下隱藏金額', () => {
      const foodOrder = makeMemo({
        id: 'm-food',
        reminder_date: undefined,
        note: '[🧋 【開團】50嵐] 【＋我要喝】\n- [ ] 智爸：四季春 $45\n- [ ] 瑩媽：波霸奶茶 $60',
      });
      const info = buildHeaderNoticeInfo({
        transactions: [foodOrder],
        pendingMemos: [],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.chipIcon).toBe('🧋');
      expect(info.memoSingleTitle).toContain('50嵐開團中');
      expect(info.memoTrailingBadge).toBe('2份 $105');

      const masked = buildHeaderNoticeInfo({
        transactions: [foodOrder],
        pendingMemos: [],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        isPrivacyMaskActive: true,
        now: NOW,
      });
      expect(masked.memoTrailingBadge).toBe('2份');
    });

    it('家庭投票應顯示領先方案與總票數尾標', () => {
      const voteMemo = makeMemo({
        id: 'm-vote',
        reminder_date: undefined,
        note: '[🗳️ 週末聚餐投票] 【＋提案/投票】\n- [ ] 義大利麵（智爸、瑩媽 +2）\n- [ ] 壽司（洋洋 +1）',
      });
      const info = buildHeaderNoticeInfo({
        transactions: [voteMemo],
        pendingMemos: [],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });

      expect(info.chipIcon).toBe('🗳️');
      expect(info.memoSingleTitle).toContain('領先：義大利麵');
      expect(info.memoTrailingBadge).toBe('3票');
    });

    it('無協作時：今日單筆、逾期＋今日多筆與未來 7 天近期待辦皆應展開標題並省略重複尾標', () => {
      const todayMemo = makeMemo({ id: 't1', reminder_date: TODAY_YMD, note: '帶小孩打預防針' });
      const singleToday = buildHeaderNoticeInfo({
        transactions: [todayMemo],
        pendingMemos: [todayMemo],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });
      expect(singleToday.memoSingleTitle).toBe('今日待辦 · 帶小孩打預防針');
      expect(singleToday.memoTrailingBadge).toBeNull();
      expect(singleToday.memoFullBadge).toBeNull();

      const overdueMemo = makeMemo({
        id: 'o1',
        reminder_date: '2026-11-27',
        note: '[🏫 繳幼稚園費用] 請記得交費',
      });
      const multiUrgent = buildHeaderNoticeInfo({
        transactions: [overdueMemo, todayMemo],
        pendingMemos: [overdueMemo, todayMemo],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });
      expect(multiUrgent.memoSingleTitle).toBe('待辦/逾期 · 繳幼稚園費用、帶小孩打預防針');
      expect(multiUrgent.memoTrailingBadge).toBeNull();
      expect(multiUrgent.memoFullBadge).toBeNull();

      const tomorrowMemo = makeMemo({
        id: 'u1',
        reminder_date: '2026-11-30',
        note: '領包裹',
      });
      const singleUpcoming = buildHeaderNoticeInfo({
        transactions: [tomorrowMemo],
        pendingMemos: [],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });
      expect(singleUpcoming.isUrgentMemo).toBe(true);
      expect(singleUpcoming.memoSingleTitle).toBe('近期待辦 · 領包裹');
      expect(singleUpcoming.memoTrailingBadge).toBeNull();
      expect(singleUpcoming.memoFullBadge).toBeNull();

      const laterMemo = makeMemo({
        id: 'u2',
        reminder_date: '2026-12-02',
        note: '汽車保養',
      });
      const multiUpcoming = buildHeaderNoticeInfo({
        transactions: [tomorrowMemo, laterMemo],
        pendingMemos: [],
        pendingBills: [],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        now: NOW,
      });
      expect(multiUpcoming.memoSingleTitle).toBe('近期待辦 · 領包裹（明日待辦）等');
      expect(multiUpcoming.memoTrailingBadge).toBeNull();
      expect(multiUpcoming.memoFullBadge).toBeNull();
    });

    it('extractMemoPreviewText 不應外洩內部中繼標籤或編碼 merchant', () => {
      const encodedMemo = makeMemo({
        merchant: 'memo|pin:1|tgt:family',
        note: '[memo|done:0|cal:1] [remind:2026-11-29] - [ ] 買電池',
      });
      const preview = extractMemoPreviewText(encodedMemo);
      expect(preview).toBe('買電池');
      expect(preview).not.toContain('memo|');
      expect(preview).not.toContain('remind:');
      expect(preview).not.toContain('pin:');
    });
  });

  describe('智慧底座整行摘要欄位 (Full 欄位)', () => {
    it('同時有待繳帳單與待辦時，單筆逾期待辦應將逾期天數併入副文字並省略尾標', () => {
      const upcomingBill = getBillDueInfoForPeriod(
        makeRule({ id: 'b1', name: '筆電分期', amount_type: 'fixed', default_amount: 0, due_day: 30 }),
        NOW,
        NOW
      );
      const upcomingBill2 = getBillDueInfoForPeriod(
        makeRule({ id: 'b2', name: '電話費', amount_type: 'fixed', default_amount: 0, due_day: 30 }),
        NOW,
        NOW
      );
      const overdueMemo = makeMemo({
        id: 'm1',
        reminder_date: '2026-11-28',
        note: '醫院回診拿藥',
      });

      const info = buildHeaderNoticeInfo({
        transactions: [overdueMemo],
        pendingMemos: [overdueMemo],
        pendingBills: [upcomingBill, upcomingBill2],
        filterMemberId: USER_DAD.id,
        currentUser: USER_DAD,
        members: [USER_DAD],
        isPrivacyMaskActive: true,
        now: NOW,
      });

      expect(info.billFullTitle).toBe('待繳(2) · 筆電分期（明日扣款）等');
      expect(info.billFullSubtext).toBe('最近：筆電分期（明日扣款）、電話費 等');
      expect(info.billFullBadge).toBeNull();
      expect(info.billOverdueCount).toBe(0);

      expect(info.memoFullTitle).toBe('逾期待辦 · 醫院回診拿藥');
      expect(info.memoFullSubtext).toBe('醫院回診拿藥（逾期 1 天）');
      expect(info.memoFullBadge).toBeNull();
    });
  });
});
