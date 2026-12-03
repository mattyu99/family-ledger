import {
  SWEETHOME_CATEGORIES,
  SWEETHOME_LEDGER_ID,
  SWEETHOME_MEMBERS,
  SWEETHOME_VOTE_MEMO_ID,
  SWEETHOME_RELAY_MEMO_ID,
  getSweethomeInitialTransactions,
  isDemoLedgerId,
  isDemoPublicVisitorMemo,
  isLegacyDemoRelayMemo,
  upgradeLegacyDemoRelayMemo,
  isLegacyDemoVoteMemo,
  upgradeLegacyDemoVoteMemo,
  sanitizeSweethomeMembers,
} from '../../constants/sweethomeDemo';
import { Transaction } from '../../types/database';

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
});
