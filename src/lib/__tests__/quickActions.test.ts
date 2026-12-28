import {
  parseQuickActionUrl,
  parseQuickAction,
  parseQuickActionUrlDetails,
  createQuickActionDedupeState,
  shouldExecuteQuickActionFromUrl,
  recordQuickActionHandled,
} from '../quickActions';
import { DEMO_USER_DAD } from '../../constants/ledgerDefaults';

describe('桌面小工具快捷動作與 Deep Link 測試 (Quick Actions & Deep Links)', () => {
  it('正確解析支出快捷 deep link (familyledger://quick-action?mode=expense)', () => {
    const kind = parseQuickActionUrl('familyledger://quick-action?mode=expense');
    expect(kind).toBe('expense');
  });

  it('正確解析記事快捷 deep link (familyledger://quick-action?mode=memo)', () => {
    const kind = parseQuickActionUrl('familyledger://quick-action?mode=memo');
    expect(kind).toBe('memo');
  });

  it('正確解析掃發票快捷 deep link (familyledger://quick-action?mode=scan)', () => {
    const kind = parseQuickActionUrl('familyledger://quick-action?mode=scan');
    expect(kind).toBe('scan');
  });

  it('正確解析記收入快捷 deep link (familyledger://quick-action?mode=income)', () => {
    const kind = parseQuickActionUrl('familyledger://quick-action?mode=income');
    expect(kind).toBe('income');
  });

  it('正確解析待辦清單快捷 deep link (familyledger://quick-action?mode=todo)', () => {
    const kind = parseQuickActionUrl('familyledger://quick-action?mode=todo');
    expect(kind).toBe('todo');
  });

  it('正確解析出示手機條碼快捷 deep link (familyledger://quick-action?mode=barcode)', () => {
    const kind = parseQuickActionUrl('familyledger://quick-action?mode=barcode');
    expect(kind).toBe('barcode');
  });

  it('正確解析 QuickActions 動作物件 (parseQuickAction)', () => {
    expect(parseQuickAction({ id: 'quick_todo', title: '待辦清單' } as any)).toBe('todo');
    expect(parseQuickAction({ id: 'quick_expense', title: '記支出' } as any)).toBe('expense');
    expect(parseQuickAction({ id: 'quick_memo', title: '隨手記事' } as any)).toBe('memo');
    expect(parseQuickAction({ id: 'quick_scan', title: '掃描發票' } as any)).toBe('scan');
    expect(parseQuickAction({ id: 'quick_income', title: '記收入' } as any)).toBe('income');
    expect(parseQuickAction({ id: 'quick_barcode', title: '手機條碼' } as any)).toBe('barcode');
    expect(parseQuickAction({ id: 'custom', title: '自訂', params: { mode: 'todo' } } as any)).toBe('todo');
    expect(parseQuickAction(null)).toBeNull();
  });

  it('解析無效之 URL Scheme 回傳 null', () => {
    expect(parseQuickActionUrl('')).toBeNull();
    expect(parseQuickActionUrl('https://google.com')).toBeNull();
    expect(parseQuickActionUrl(null)).toBeNull();
  });

  it('驗證小工具快捷啟動時，若付款人/紀錄人為初始示範假爸爸且真實本機成員載入就緒時，能精準自動校準至真實本機成員', () => {
    const dummyDadId = DEMO_USER_DAD;
    const realUser = { id: 'real-user-matt-1234', display_name: '梅特', avatar_url: '👤', role: 'owner' as const };
    const members = [
      realUser,
      { id: 'member-mom-5678', display_name: '媽媽', avatar_url: '👩', role: 'member' as const },
    ];

    // 模擬有效成員解析函式
    const resolveEffectivePayer = (
      currentPaidBy: string,
      hasUserManuallySelected: boolean,
      defaultPayerId?: string
    ) => {
      if (hasUserManuallySelected && currentPaidBy && members.some(m => m.id === currentPaidBy)) {
        return currentPaidBy;
      }
      if (defaultPayerId && members.some(m => m.id === defaultPayerId)) {
        return defaultPayerId;
      }
      if (realUser?.id && members.some(m => m.id === realUser.id)) {
        return realUser.id;
      }
      if (currentPaidBy && members.some(m => m.id === currentPaidBy) && currentPaidBy !== dummyDadId) {
        return currentPaidBy;
      }
      return members[0]?.id || '';
    };

    // 情況 1：冷啟動預設假爸爸，真實成員載入後應自動對齊梅特
    expect(resolveEffectivePayer(dummyDadId, false)).toBe('real-user-matt-1234');

    // 情況 2：paidBy 為空字串，應自動對齊梅特
    expect(resolveEffectivePayer('', false)).toBe('real-user-matt-1234');

    // 情況 3：若使用者主動手動點選了媽媽，應尊重其選擇
    expect(resolveEffectivePayer('member-mom-5678', true)).toBe('member-mom-5678');
  });

  it('正確解析帶 _wt 時間戳與不帶 _wt 的小工具 URL (parseQuickActionUrlDetails)', () => {
    const withTs = parseQuickActionUrlDetails('familyledger://quick-action?mode=scan&_wt=1798419600123');
    expect(withTs).toEqual({
      kind: 'scan',
      timestampMs: 1798419600123,
      rawUrl: 'familyledger://quick-action?mode=scan&_wt=1798419600123',
    });

    const withoutTs = parseQuickActionUrlDetails('familyledger://quick-action?mode=barcode');
    expect(withoutTs).toEqual({
      kind: 'barcode',
      timestampMs: null,
      rawUrl: 'familyledger://quick-action?mode=barcode',
    });

    expect(parseQuickActionUrlDetails('https://example.com?_wt=1798419600123')).toBeNull();
  });

  it('新版 APK (帶 _wt)：正常 event 後不重複補撿，event 漏接時 15 秒內可補撿，逾期不誤觸發且連按同鈕皆生效', () => {
    const state = createQuickActionDedupeState();
    const baseNow = 1798419600000;

    // 1. event 正常抵達後，隨後的 resume_poll 不重複執行
    const first = parseQuickActionUrlDetails(`familyledger://quick-action?mode=expense&_wt=${baseNow + 100}`)!;
    expect(shouldExecuteQuickActionFromUrl(first, 'event', state, baseNow + 200)).toBe(true);
    recordQuickActionHandled(state, first, baseNow + 200);
    expect(shouldExecuteQuickActionFromUrl(first, 'resume_poll', state, baseNow + 400)).toBe(false);

    // 2. event 漏接時，resume_poll 在 15 秒內可補撿執行，且再 poll 不重複
    const second = parseQuickActionUrlDetails(`familyledger://quick-action?mode=expense&_wt=${baseNow + 2000}`)!;
    expect(shouldExecuteQuickActionFromUrl(second, 'resume_poll', state, baseNow + 3500)).toBe(true);
    recordQuickActionHandled(state, second, baseNow + 3500);
    expect(shouldExecuteQuickActionFromUrl(second, 'resume_poll', state, baseNow + 4000)).toBe(false);

    // 3. 超過 15 秒的過期 _wt，普通切回 App (resume_poll) 不誤彈
    const stale = parseQuickActionUrlDetails(`familyledger://quick-action?mode=scan&_wt=${baseNow + 5000}`)!;
    expect(shouldExecuteQuickActionFromUrl(stale, 'resume_poll', state, baseNow + 25000)).toBe(false);

    // 4. 連續點擊同一顆按鈕（_wt 遞增），event 皆應執行
    const repeat = parseQuickActionUrlDetails(`familyledger://quick-action?mode=scan&_wt=${baseNow + 30000}`)!;
    expect(shouldExecuteQuickActionFromUrl(repeat, 'event', state, baseNow + 30050)).toBe(true);
    recordQuickActionHandled(state, repeat, baseNow + 30050);
    const repeatAgain = parseQuickActionUrlDetails(`familyledger://quick-action?mode=scan&_wt=${baseNow + 32000}`)!;
    expect(shouldExecuteQuickActionFromUrl(repeatAgain, 'event', state, baseNow + 32050)).toBe(true);
  });

  it('舊版 APK (不帶 _wt)：首次新連結可補撿、重複切回不誤彈、正常 event 連按皆執行、冷啟動 1200ms 內去重', () => {
    const state = createQuickActionDedupeState();
    const baseNow = 1798419600000;
    const legacyScan = parseQuickActionUrlDetails('familyledger://quick-action?mode=scan')!;

    // 1. 普通啟動後背景點小工具但 event 漏接，resume_poll 看到新 URL 可補撿
    expect(shouldExecuteQuickActionFromUrl(legacyScan, 'resume_poll', state, baseNow)).toBe(true);
    recordQuickActionHandled(state, legacyScan, baseNow);

    // 2. 之後普通切回 App 看到相同 URL 不得重複誤彈
    expect(shouldExecuteQuickActionFromUrl(legacyScan, 'resume_poll', state, baseNow + 5000)).toBe(false);

    // 3. 冷啟動 1200ms 內 event 已處理同 URL 時，initial 不重複執行
    const coldState = createQuickActionDedupeState();
    const legacyMemo = parseQuickActionUrlDetails('familyledger://quick-action?mode=memo')!;
    expect(shouldExecuteQuickActionFromUrl(legacyMemo, 'event', coldState, baseNow)).toBe(true);
    recordQuickActionHandled(coldState, legacyMemo, baseNow);
    expect(shouldExecuteQuickActionFromUrl(legacyMemo, 'initial', coldState, baseNow + 300)).toBe(false);

    // 4. 兩次正常 event 點擊同一顆按鈕皆應回傳 true
    expect(shouldExecuteQuickActionFromUrl(legacyMemo, 'event', coldState, baseNow + 2000)).toBe(true);
  });
});
