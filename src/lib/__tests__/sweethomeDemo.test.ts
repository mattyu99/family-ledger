import {
  SWEETHOME_CATEGORIES,
  SWEETHOME_LEDGER_ID,
  SWEETHOME_MEMBERS,
  SWEETHOME_RELAY_MEMO_ID,
  getSweethomeInitialTransactions,
  isLegacyDemoRelayMemo,
  upgradeLegacyDemoRelayMemo,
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
});
