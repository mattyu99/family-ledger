import { buildCompactMemoDisplayData } from '../compactMemoSummary';
import { Profile, Transaction } from '../../types/database';

const payerDad: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  display_name: '智爸 (我)',
  avatar_url: '🐹',
};

const payerMom: Profile = {
  id: '22222222-2222-4222-8222-222222222222',
  display_name: '瑩媽',
  avatar_url: '🐰',
};

function makeMemo(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    ledger_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    type: 'memo',
    amount: 0,
    category_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    paid_by: payerDad.id,
    note: '',
    transacted_at: '2026-12-28T09:00:00.000Z',
    is_settled: false,
    ...overrides,
  } as Transaction;
}

describe('buildCompactMemoDisplayData', () => {
  const today = '2026-12-28';

  it('正確解析點餐開團協作看板摘要與全家標籤', () => {
    const tx = makeMemo({
      note: '[🧋 點餐開團] 50嵐\n- [ ] 智爸 四季春無糖微冰 $35\n- [ ] 瑩媽 波霸奶茶半糖 $55',
      merchant: 'memo|pin:0',
      reminder_target: 'family',
    });

    const data = buildCompactMemoDisplayData({
      item: tx,
      payer: payerDad,
      knownMemberNames: ['智爸', '瑩媽'],
      todayYmd: today,
      context: 'pinned_board',
    });

    expect(data.isCollab).toBe(true);
    expect(data.icon).toBe('🧋');
    expect(data.title).toContain('50嵐');
    expect(data.statusBadge?.label).toBe('開團中');
    expect(data.statusBadge?.tone).toBe('collab');
    expect(data.subtitle).toContain('2 份');
    expect(data.subtitle).not.toContain('50嵐 ·');
    expect(data.ownerLabel).toBe('🐹 智爸');
  });

  it('正確解析家庭投票看板並避開泛用標題', () => {
    const tx = makeMemo({
      note: '[🗳️ 家庭投票] 週末聚餐去哪吃\n- [ ] 藏壽司（智爸、瑩媽）\n- [ ] 一蘭拉麵（豆豆）',
      merchant: 'memo',
      reminder_target: 'family',
    });

    const data = buildCompactMemoDisplayData({
      item: tx,
      payer: payerMom,
      knownMemberNames: ['智爸', '瑩媽', '豆豆'],
      todayYmd: today,
      context: 'pinned_board',
    });

    expect(data.isCollab).toBe(true);
    expect(data.icon).toBe('🗳️');
    expect(data.title).toContain('週末聚餐去哪吃');
    expect(data.statusBadge?.label).toBe('投票中');
    expect(data.ownerLabel).toBe('🐰 瑩媽');
  });

  it('正確解析賣場採買看板並顯示項目數', () => {
    const tx = makeMemo({
      note: '[🛒 採買清單] 好市多週末補貨\n- [ ] 鮮奶兩瓶 $250\n- [ ] 衛生紙一袋 $380',
      merchant: 'memo',
      reminder_target: 'family',
    });

    const data = buildCompactMemoDisplayData({
      item: tx,
      payer: payerMom,
      knownMemberNames: ['智爸', '瑩媽'],
      todayYmd: today,
      context: 'pinned_board',
    });

    expect(data.isCollab).toBe(true);
    expect(data.icon).toBe('🛒');
    expect(data.title).toContain('好市多');
    expect(data.statusBadge?.label).toBe('採買中');
    expect(data.subtitle).toContain('2 項');
    expect(data.ownerLabel).toBe('🐰 瑩媽');

    const noPayerData = buildCompactMemoDisplayData({
      item: tx,
      knownMemberNames: ['智爸', '瑩媽'],
      todayYmd: today,
      context: 'pinned_board',
    });
    expect(noPayerData.ownerLabel).toBe('🌐 全家');
  });

  it('正確判斷逾期、今天到期、明天到期、未來天數與置頂', () => {
    const overdue = buildCompactMemoDisplayData({
      item: makeMemo({
        note: '[💼 重要備忘] 繳交管理費',
        reminder_date: '2026-12-26',
        is_pinned: true,
      }),
      payer: payerDad,
      todayYmd: today,
      context: 'pinned_board',
    });
    expect(overdue.statusBadge).toEqual({ label: '逾期 2 天', tone: 'overdue' });

    const dueToday = buildCompactMemoDisplayData({
      item: makeMemo({
        note: '[🩺 健康用藥] 媽媽慢箋領藥',
        reminder_date: '2026-12-28',
        reminder_relay: true,
        is_pinned: true,
      }),
      payer: payerMom,
      todayYmd: today,
      context: 'pinned_board',
    });
    expect(dueToday.statusBadge).toEqual({ label: '今天到期', tone: 'today' });
    expect(dueToday.subtitle).toContain('🔁 接力');
    expect(dueToday.ownerLabel).toBe('🐰 瑩媽');

    const dueSoon = buildCompactMemoDisplayData({
      item: makeMemo({
        note: '[🏠 家居修繕] 更換濾心',
        reminder_date: '2026-12-31',
      }),
      payer: payerDad,
      todayYmd: today,
      context: 'daily_list',
    });
    expect(dueSoon.statusBadge).toEqual({ label: '3天後', tone: 'upcoming' });

    const pinnedOnly = buildCompactMemoDisplayData({
      item: makeMemo({
        note: '[💡 靈感筆記] 冷氣濾網型號 RX-280',
        is_pinned: true,
      }),
      payer: payerDad,
      todayYmd: today,
      context: 'pinned_board',
    });
    expect(pinnedOnly.statusBadge).toEqual({ label: '📌 置頂', tone: 'pinned' });
  });

  it('正確顯示子清單進度、連動交易、已辦妥與辦妥人，且絕不外洩系統標籤或 UUID', () => {
    const tx = makeMemo({
      note: '[memo|done:11111111-1111-4111-8111-111111111111][remind:2026-12-28] [🎒 學校親子] 繳交豆豆社團費\n- [x] 準備現金\n- [ ] 簽名回條',
      merchant: 'remind:2026-12-28|done:22222222-2222-4222-8222-222222222222',
      is_settled: true,
      reminder_target: 'family',
    });

    const data = buildCompactMemoDisplayData({
      item: tx,
      payer: payerDad,
      completer: payerMom,
      linkedTargetsCount: 1,
      todayYmd: today,
      context: 'daily_list',
    });

    expect(data.icon).toBe('✓');
    expect(data.title).toBe('繳交豆豆社團費');
    expect(data.title).not.toContain('memo|');
    expect(data.title).not.toContain('11111111');
    expect(data.statusBadge).toEqual({ label: '✓ 已辦妥', tone: 'completed' });
    expect(data.subtitle).toContain('☑️ 1/2 項');
    expect(data.subtitle).toContain('🔗 連動交易');
    expect(data.ownerLabel).toBe('🐰 瑩媽 辦妥');
  });

  it('個人專屬記事於看板與列表皆標示個人', () => {
    const tx = makeMemo({
      note: '[💼 重要備忘] 預約汽車保養',
      reminder_target: 'personal',
      is_pinned: true,
    });

    const boardData = buildCompactMemoDisplayData({
      item: tx,
      payer: payerDad,
      todayYmd: today,
      context: 'pinned_board',
    });
    const listData = buildCompactMemoDisplayData({
      item: tx,
      payer: payerDad,
      todayYmd: today,
      context: 'daily_list',
    });

    expect(boardData.ownerLabel).toBe('🔒 智爸');
    expect(listData.ownerLabel).toBe('🔒 智爸');

    const noPayerBoard = buildCompactMemoDisplayData({
      item: tx,
      todayYmd: today,
      context: 'pinned_board',
    });
    const noPayerList = buildCompactMemoDisplayData({
      item: tx,
      todayYmd: today,
      context: 'daily_list',
    });
    expect(noPayerBoard.ownerLabel).toBe('🔒 個人');
    expect(noPayerList.ownerLabel).toBe('🔒 個人');
  });

  it('搜尋字命中子清單後段時，副標題自動切換為命中片段且標題命中時不重複覆寫', () => {
    const tx = makeMemo({
      note: '[🩺 健康用藥] 媽媽慢箋領藥\n- [ ] 攜帶健保卡與處方箋\n- [ ] 確認降血壓藥數量是否足夠',
      reminder_date: '2026-12-28',
      reminder_relay: true,
      is_pinned: true,
    });

    const hitBody = buildCompactMemoDisplayData({
      item: tx,
      payer: payerMom,
      todayYmd: today,
      searchQuery: '血壓藥',
      context: 'pinned_board',
    });
    expect(hitBody.subtitle).toBe('🔍 確認降血壓藥數量是否足夠');

    const hitTitle = buildCompactMemoDisplayData({
      item: tx,
      payer: payerMom,
      todayYmd: today,
      searchQuery: '慢箋',
      context: 'pinned_board',
    });
    expect(hitTitle.subtitle).toContain('🔁 接力');
  });

  it('搜尋字落在長標題後半段時，第 1 行保留原開頭且第 2 行自動補上定位片段', () => {
    const tx = makeMemo({
      note: '[🐛 問題反映] mo幣折抵顯示膠囊太長會擠壓金額',
      is_settled: true,
    });

    const data = buildCompactMemoDisplayData({
      item: tx,
      payer: payerDad,
      todayYmd: today,
      searchQuery: '長',
      context: 'daily_list',
    });

    expect(data.title).toBe('mo幣折抵顯示膠囊太長會擠壓金額');
    expect(data.subtitle).toBe('🔍 …顯示膠囊太長會擠壓金額');
    expect(data.subtitle).toContain('長');
    expect(data.subtitle).not.toContain('問題反映');
  });
});
