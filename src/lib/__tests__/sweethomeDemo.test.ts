import {
  SWEETHOME_ACCOUNTS,
  SWEETHOME_CATEGORIES,
  SWEETHOME_CATEGORY_IDS,
  SWEETHOME_DELETED_TX_ID,
  SWEETHOME_KID1_TIMETABLE_ID,
  SWEETHOME_KID3_TIMETABLE_ID,
  SWEETHOME_LEDGER,
  SWEETHOME_LEDGER_ID,
  SWEETHOME_LUNAR_RECURRING_MEMO_ID,
  SWEETHOME_MEMBERS,
  SWEETHOME_PERSONAL_MEMO_ID,
  SWEETHOME_RELAY_MEMO_ID,
  SWEETHOME_SCHOOL_MEETING_MEMO_ID,
  SWEETHOME_VOTE_MEMO_ID,
  SWEETHOME_WEEKLY_RECURRING_MEMO_ID,
  getSweethomeInitialDeletedTransactions,
  getSweethomeInitialTransactions,
  getSweethomeRecurringRules,
  getSweethomeTimetables,
  isDemoLedgerId,
  normalizeDemoLedgerName,
  isDemoPublicVisitorMemo,
  isLegacyDemoRelayMemo,
  isLegacyDemoVoteMemo,
  sanitizeSweethomeMembers,
  upgradeLegacyDemoRelayMemo,
  upgradeLegacyDemoTimetables,
  upgradeLegacyDemoTransactions,
  upgradeLegacyDemoVoteMemo,
} from '../../constants/sweethomeDemo';
import { isRecurringMemo, parseRecurringCheckInLog } from '../memo';
import { computeRestoreBalanceDeltas, isWithinRecycleBinWindow } from '../recycleBin';
import { buildPeriodsForPreset, DEFAULT_SUBJECT_RULES } from '../timetable';
import { LedgerTimetable, Transaction } from '../../types/database';

describe('SWEETHOME 示範慢箋舊版快取升級 (sweethomeDemo)', () => {
  it('舊版無子項目純文字慢箋 (2026-11-18) 應判定為舊版並自動升級為可打勾接力版本', () => {
    const legacyRelayTx: Transaction = {
      id: SWEETHOME_RELAY_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'memo',
      amount: 0,
      merchant: '💊 慢箋接力',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORIES[12].id,
      note: '[💊 慢箋接力] 阿公降血壓藥領藥提醒 (第 2 次領藥)\n醫療院所：台大醫院心臟內科\n領藥號碼：慢性病連續處方箋第 2 次 (共 3 次)\n領藥效期：即日起至下週五前\n💡 貼心試玩：智爸下班順路至大樹藥局領藥。點擊左側打勾辦妥後，系統將自動智慧接力排入第 3 次領藥提醒！',
      transacted_at: '2026-11-18T08:00:00.000Z',
      reminder_date: '2026-11-18',
      is_settled: false,
      is_reconciled: false,
      created_at: '2026-11-18T08:00:00.000Z',
    };

    const otherTx: Transaction = {
      id: 'ee400000-0000-4000-8000-000000000001',
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[0].id,
      paid_by: SWEETHOME_MEMBERS[0].id,
      type: 'expense',
      amount: 85,
      merchant: '7-11 統一超商',
      category_id: SWEETHOME_CATEGORIES[0].id,
      payment_method: 'cash',
      note: '☕ 咖啡',
      transacted_at: '2026-12-03T01:00:00.000Z',
      is_settled: true,
      is_reconciled: false,
      created_at: '2026-12-03T01:00:00.000Z',
    };

    expect(isLegacyDemoRelayMemo(legacyRelayTx)).toBe(true);
    expect(isLegacyDemoRelayMemo(otherTx)).toBe(false);

    const freshDemoTxs = getSweethomeInitialTransactions();
    const upgraded = upgradeLegacyDemoRelayMemo([otherTx, legacyRelayTx], freshDemoTxs);

    expect(upgraded[0]).toBe(otherTx);
    const upgradedRelay = upgraded[1];
    expect(upgradedRelay.id).toBe(SWEETHOME_RELAY_MEMO_ID);
    expect(upgradedRelay.reminder_relay).toBe(true);
    expect(upgradedRelay.note).toContain('- [ ]');
    expect(upgradedRelay.note).toContain('第2次慢箋');
    expect(upgradedRelay.note).toContain('第3次慢箋');
    expect(isLegacyDemoRelayMemo(upgradedRelay)).toBe(false);
  });

  it('已具備子項目或試玩進度 (- [x]) 之新版慢箋應嚴格保留，不可覆蓋', () => {
    const freshDemoTxs = getSweethomeInitialTransactions();
    const freshRelay = freshDemoTxs.find((t) => t.id === SWEETHOME_RELAY_MEMO_ID)!;
    const progressedRelay: Transaction = {
      ...freshRelay,
      note: freshRelay.note?.replace('- [ ]', '- [x]'),
      reminder_date: '2099-01-01',
    };

    expect(isLegacyDemoRelayMemo(progressedRelay)).toBe(false);

    const result = upgradeLegacyDemoRelayMemo([progressedRelay], freshDemoTxs);
    expect(result[0]).toBe(progressedRelay);
    expect(result[0].note).toContain('- [x]');
    expect(result[0].reminder_date).toBe('2099-01-01');
  });

  it('舊版無 +N 計票標記之家庭投票應自動升級為標準計票格式，新版或已投票紀錄則嚴格保留', () => {
    const legacyVoteTx: Transaction = {
      id: SWEETHOME_VOTE_MEMO_ID,
      ledger_id: SWEETHOME_LEDGER_ID,
      creator_id: SWEETHOME_MEMBERS[1].id,
      paid_by: SWEETHOME_MEMBERS[1].id,
      type: 'memo',
      amount: 0,
      merchant: '🗳️ 家庭投票',
      reminder_target: 'family',
      category_id: SWEETHOME_CATEGORIES[12].id,
      note: '[🗳️ 家庭投票] 週日家庭聚餐吃哪間？\n議題：週日家庭聚餐吃哪間？\n大家點擊下方選項【👍 +1 投票】，拍板後可一鍵轉點餐開團！\n- [ ] 鼎泰豐小籠包 (智爸、瑩媽) (💬 瑩媽：想吃排骨蛋炒飯！)\n- [ ] 藏壽司抽扭蛋 (洋洋、豆豆) (💬 洋洋：我想抽扭蛋～)\n- [ ] 海底撈火鍋 (瑩媽)',
      transacted_at: '2026-11-18T08:00:00.000Z',
      is_settled: false,
      is_reconciled: false,
      created_at: '2026-11-18T08:00:00.000Z',
    };

    expect(isLegacyDemoVoteMemo(legacyVoteTx)).toBe(true);
    const freshDemoTxs = getSweethomeInitialTransactions();
    const upgraded = upgradeLegacyDemoVoteMemo([legacyVoteTx], freshDemoTxs);
    expect(upgraded[0].note).toContain('（智爸、瑩媽 +2）');
    expect(upgraded[0].note).toContain('（洋洋、豆豆 +2）');
    expect(upgraded[0].note).toContain('（瑩媽 +1）');
    expect(isLegacyDemoVoteMemo(upgraded[0])).toBe(false);

    // 已含 +N 投票進度的新版不覆蓋
    const progressedVote: Transaction = {
      ...upgraded[0],
      note: upgraded[0].note!.replace('（瑩媽 +1）', '（瑩媽、智爸 +2）'),
    };
    const preserved = upgradeLegacyDemoVoteMemo([progressedVote], freshDemoTxs);
    expect(preserved[0]).toBe(progressedVote);
    expect(preserved[0].note).toContain('（瑩媽、智爸 +2）');
  });

  it('sanitizeSweethomeMembers 應嚴格剔除外部洩漏成員，僅保留官方 4 位成員並保留本機自訂暱稱與頭像', () => {
    const pollutedMembers = [
      { id: 'external-1', display_name: '智爸', avatar_url: '👨', role: 'owner' as const },
      { ...SWEETHOME_MEMBERS[0], display_name: '阿爸自訂名', avatar_url: '🧔' },
      SWEETHOME_MEMBERS[1],
      { id: 'external-2', display_name: 'sftlyy', avatar_url: '🧑', role: 'member' as const },
      SWEETHOME_MEMBERS[2],
      SWEETHOME_MEMBERS[3],
    ];

    const sanitized = sanitizeSweethomeMembers(pollutedMembers);
    expect(sanitized).toHaveLength(4);
    expect(sanitized.map((m) => m.id)).toEqual(SWEETHOME_MEMBERS.map((m) => m.id));
    expect(sanitized.map((m) => m.display_name)).toEqual(['阿爸自訂名', '瑩媽 (媽媽)', '洋洋 (哥哥)', '豆豆 (妹妹)']);
    expect(sanitized[0].avatar_url).toBe('🧔');

    expect(sanitizeSweethomeMembers(null)).toEqual(SWEETHOME_MEMBERS);
  });

  it('isDemoPublicVisitorMemo 應僅對公開訪客留言板放行，嚴格隔離示範家庭之投票、點餐、家事與一般記帳', () => {
    expect(isDemoLedgerId(SWEETHOME_LEDGER_ID)).toBe(true);
    expect(isDemoPublicVisitorMemo({ note: '[💌 訪客留言] 迎賓板 #訪客留言', merchant: '💌 迎賓留言板' })).toBe(true);
    expect(isDemoPublicVisitorMemo({ note: '大家好！', merchant: '💌 訪客許願' })).toBe(true);
    expect(isDemoPublicVisitorMemo({ note: '純測試', is_demo_public: true })).toBe(true);

    expect(isDemoPublicVisitorMemo({ id: SWEETHOME_VOTE_MEMO_ID, merchant: '🗳️ 家庭投票', note: '[🗳️ 家庭投票] 吃哪間？' } as any)).toBe(false);
    expect(isDemoPublicVisitorMemo({ merchant: '🧋 宵夜點餐', note: '[🧋 點餐開團] 香雞排' })).toBe(false);
    expect(isDemoPublicVisitorMemo({ merchant: '全聯', note: '買牛奶' })).toBe(false);
    expect(isDemoPublicVisitorMemo(null)).toBe(false);
  });

  it('所有示範交易與週期規則的分類 ID 皆正確對應 SWEETHOME_CATEGORIES 且修正薪資／配息／獎勵金／記事錯位', () => {
    const txs = getSweethomeInitialTransactions();
    const rules = getSweethomeRecurringRules();
    const categoryMap = new Map(SWEETHOME_CATEGORIES.map((c) => [c.id, c]));

    txs.forEach((tx) => {
      const cat = categoryMap.get(tx.category_id);
      expect(cat).toBeDefined();
      if (tx.type === 'income') {
        expect(cat!.type).toBe('income');
      } else if (tx.type === 'expense') {
        expect(cat!.type).toBe('expense');
      } else if (tx.type === 'memo') {
        expect(tx.category_id).toBe(SWEETHOME_CATEGORY_IDS.memo);
      }
    });

    rules.forEach((r) => {
      expect(categoryMap.get(r.category_id)).toBeDefined();
    });

    expect(txs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000006')?.category_id).toBe(SWEETHOME_CATEGORY_IDS.salary);
    expect(txs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000007')?.category_id).toBe(SWEETHOME_CATEGORY_IDS.salary);
    expect(txs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000022')?.category_id).toBe(SWEETHOME_CATEGORY_IDS.investment);
    expect(txs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000029')?.category_id).toBe(SWEETHOME_CATEGORY_IDS.allowance);
  });

  it('農曆土地公拜拜 (0038) 與每週藥盒整理 (0039) 應為進行中週期記事且預載至少 2 筆打卡履歷', () => {
    const txs = getSweethomeInitialTransactions();
    const lunarMemo = txs.find((t) => t.id === SWEETHOME_LUNAR_RECURRING_MEMO_ID)!;
    const weeklyMemo = txs.find((t) => t.id === SWEETHOME_WEEKLY_RECURRING_MEMO_ID)!;

    expect(lunarMemo).toBeDefined();
    expect(lunarMemo.is_settled).toBe(false);
    expect(isRecurringMemo(lunarMemo)).toBe(true);
    expect(parseRecurringCheckInLog(lunarMemo.completion_note).length).toBeGreaterThanOrEqual(2);

    expect(weeklyMemo).toBeDefined();
    expect(weeklyMemo.is_settled).toBe(false);
    expect(weeklyMemo.reminder_calendar).toBe('solar');
    expect(weeklyMemo.reminder_repeat).toBe('weekly');
    expect(isRecurringMemo(weeklyMemo)).toBe(true);
    expect(parseRecurringCheckInLog(weeklyMemo.completion_note).length).toBeGreaterThanOrEqual(2);
  });

  it('智爸個人專屬提醒 (0040) 應標記為 personal 且歸屬智爸本人', () => {
    const txs = getSweethomeInitialTransactions();
    const personalMemo = txs.find((t) => t.id === SWEETHOME_PERSONAL_MEMO_ID)!;

    expect(personalMemo).toBeDefined();
    expect(personalMemo.reminder_target).toBe('personal');
    expect(personalMemo.paid_by).toBe(SWEETHOME_MEMBERS[0].id);
    expect(personalMemo.creator_id).toBe(SWEETHOME_MEMBERS[0].id);
  });

  it('示範課表應涵蓋國小 (7 節)、國中 (8 節含教室/老師)、成人純時段三種模式', () => {
    const timetables = getSweethomeTimetables();
    expect(timetables).toHaveLength(3);

    const kid3 = timetables.find((t) => t.id === SWEETHOME_KID3_TIMETABLE_ID)!;
    const kid1 = timetables.find((t) => t.id === SWEETHOME_KID1_TIMETABLE_ID)!;
    const dad = timetables.find((t) => t.preset === 'adult_schedule')!;

    expect(kid3.preset).toBe('junior_high');
    expect(kid3.periods).toHaveLength(9); // 早自習 + 第 1~8 節
    expect(kid3.periods.some((p) => p.key === '8')).toBe(true);
    expect(kid3.school_grid.mon?.['4']?.room).toBe('理化實驗室');
    expect(kid3.school_grid.mon?.['4']?.teacher).toBe('林老師');

    expect(kid1.preset).toBe('elementary');
    expect(kid1.periods).toHaveLength(7);
    expect(kid1.title).toContain('國小四年級');
    expect(kid1.subject_rules.some((r) => r.badge.includes('直笛'))).toBe(true);

    expect(dad.mode).toBe('schedule');
    expect(dad.periods).toHaveLength(0);
  });

  it('回收桶示範快照應有效且位於 30 天內，還原差額應扣除洋洋悠遊卡 65 元', () => {
    const deletedList = getSweethomeInitialDeletedTransactions();
    expect(deletedList).toHaveLength(1);

    const record = deletedList[0];
    expect(record.id).toBe(SWEETHOME_DELETED_TX_ID);
    expect(isWithinRecycleBinWindow(record.deleted_at)).toBe(true);

    const deltas = computeRestoreBalanceDeltas(record.snapshot!, SWEETHOME_ACCOUNTS);
    const easyCardId = SWEETHOME_ACCOUNTS[4].id;
    expect(deltas.get(easyCardId)).toBe(-65);
  });

  it('upgradeLegacyDemoTransactions 與 upgradeLegacyDemoTimetables 應非破壞式升級舊快取並保留自訂進度', () => {
    const freshTxs = getSweethomeInitialTransactions();
    const legacyTxs: Transaction[] = [
      {
        ...freshTxs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000006')!,
        category_id: SWEETHOME_CATEGORY_IDS.finance,
      },
      {
        ...freshTxs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000022')!,
        category_id: SWEETHOME_CATEGORY_IDS.gift,
      },
      {
        ...freshTxs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000029')!,
        category_id: SWEETHOME_CATEGORY_IDS.salary,
      },
      {
        ...freshTxs.find((t) => t.id === SWEETHOME_LUNAR_RECURRING_MEMO_ID)!,
        category_id: SWEETHOME_CATEGORY_IDS.investment,
        completion_note: undefined,
        completed_by: undefined,
        completed_at: undefined,
      },
      {
        ...freshTxs.find((t) => t.id === SWEETHOME_SCHOOL_MEETING_MEMO_ID)!,
        merchant: '🏫 幼兒園座談會',
        note: '[🎒 學校親子] 下週四豆豆幼稚園家長座談會',
      },
    ];

    const upgradedTxs = upgradeLegacyDemoTransactions(legacyTxs, freshTxs);
    expect(upgradedTxs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000006')?.category_id).toBe(SWEETHOME_CATEGORY_IDS.salary);
    expect(upgradedTxs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000022')?.category_id).toBe(SWEETHOME_CATEGORY_IDS.investment);
    expect(upgradedTxs.find((t) => t.id === 'ee400000-0000-4000-8000-000000000029')?.category_id).toBe(SWEETHOME_CATEGORY_IDS.allowance);
    const upgradedLunar = upgradedTxs.find((t) => t.id === SWEETHOME_LUNAR_RECURRING_MEMO_ID)!;
    expect(upgradedLunar.category_id).toBe(SWEETHOME_CATEGORY_IDS.memo);
    expect(parseRecurringCheckInLog(upgradedLunar.completion_note).length).toBe(2);
    expect(upgradedTxs.find((t) => t.id === SWEETHOME_SCHOOL_MEETING_MEMO_ID)?.merchant).toBe('🏫 國小親師座談會');

    // 已有使用者自訂履歷時絕不覆蓋
    const customLunar: Transaction = {
      ...upgradedLunar,
      completion_note: '✓ 2026/12/20 瑩媽辦妥 · 使用者自訂紀錄',
    };
    const preserved = upgradeLegacyDemoTransactions([customLunar], freshTxs);
    expect(preserved[0]).toBe(customLunar);

    // 舊版示範課表升級測試
    const freshTimetables = getSweethomeTimetables();
    const customOverride = { id: 'override-1', date: '2026-12-26', note: '自訂備註' };
    const legacyTimetables: LedgerTimetable[] = [
      {
        ...freshTimetables.find((t) => t.id === SWEETHOME_KID3_TIMETABLE_ID)!,
        school_grid: {
          mon: { '4': { subject: '理化實驗' }, '6': { subject: '體育' } },
        },
        day_overrides: [customOverride],
      },
      {
        ...freshTimetables.find((t) => t.id === SWEETHOME_KID1_TIMETABLE_ID)!,
        title: '115上 · 國一課表',
        preset: 'junior_high',
        periods: buildPeriodsForPreset('junior_high'),
        subject_rules: DEFAULT_SUBJECT_RULES.map((r) => ({ ...r })),
        day_overrides: [customOverride],
      },
    ];

    const { list: upgradedTT, changed } = upgradeLegacyDemoTimetables(legacyTimetables, freshTimetables);
    expect(changed).toBe(true);
    const upKid3 = upgradedTT.find((t) => t.id === SWEETHOME_KID3_TIMETABLE_ID)!;
    expect(upKid3.school_grid.mon?.['4']?.room).toBe('理化實驗室');
    expect(upKid3.day_overrides).toEqual([customOverride]);
    const upKid1 = upgradedTT.find((t) => t.id === SWEETHOME_KID1_TIMETABLE_ID)!;
    expect(upKid1.preset).toBe('elementary');
    expect(upKid1.day_overrides).toEqual([customOverride]);
  });

  it('SWEETHOME_LEDGER 名稱不含 (SWEETHOME) 且 normalizeDemoLedgerName 可清理舊快取名稱不影響一般帳本', () => {
    expect(SWEETHOME_LEDGER.name).toBe('💖 甜心示範家庭');
    expect(normalizeDemoLedgerName(SWEETHOME_LEDGER_ID, '💖 甜心示範家庭 (SWEETHOME)')).toBe('💖 甜心示範家庭');
    expect(normalizeDemoLedgerName(SWEETHOME_LEDGER_ID, '  (SWEETHOME)  ')).toBe('💖 甜心示範家庭');
    expect(normalizeDemoLedgerName('11111111-1111-4111-8111-111111111111', '幸福家庭公帳 (SWEETHOME)')).toBe('幸福家庭公帳 (SWEETHOME)');
  });
});
