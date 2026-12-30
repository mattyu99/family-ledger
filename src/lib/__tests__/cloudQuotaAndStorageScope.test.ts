import { buildCloudDatabaseQuota, CloudLedgerSummary } from '../cloudLedgerService';
import { getCarrierRulesStorageKey } from '../carrierRules';
import { getScopedStorageKey } from '../supabase';

describe('cloudQuotaAndStorageScope 第 3A 批單元測試', () => {
  describe('buildCloudDatabaseQuota', () => {
    const makeSummary = (id: string, txCount: number, memberCount: number, isGhost = false): CloudLedgerSummary => ({
      id,
      name: `帳本 ${id}`,
      createdAt: '2026-12-01',
      memberCount,
      members: [],
      txCount,
      isGhost,
      isTest: false,
    });

    it('優先採用 RPC 真實回傳的用量數字並標記 isEstimated: false', () => {
      const summaries = [makeSummary('l-1', 100, 4)];
      const quota = buildCloudDatabaseQuota(summaries, {
        dbUsedMb: 18.5,
        dbMaxMb: 500,
        storageUsedMb: 12.3,
        storageMaxMb: 1024,
        ghostCount: 0,
        activeCount: 1,
      });

      expect(quota.dbUsedMb).toBe(18.5);
      expect(quota.storageUsedMb).toBe(12.3);
      expect(quota.isEstimated).toBe(false);
      expect(quota.dbUsedPercent).toBe(4);
      expect(quota.totalLedgers).toBe(1);
    });

    it('無 RPC 真實數字時依實際帳本與交易筆數動態估算且標記 isEstimated: true', () => {
      const small = buildCloudDatabaseQuota([makeSummary('l-1', 10, 2)]);
      const large = buildCloudDatabaseQuota([
        makeSummary('l-1', 5000, 4),
        makeSummary('l-2', 2000, 3),
        makeSummary('l-3', 0, 0, true),
      ]);

      expect(small.isEstimated).toBe(true);
      expect(large.isEstimated).toBe(true);
      expect(large.dbUsedMb).toBeGreaterThan(small.dbUsedMb);
      expect(large.storageUsedMb).toBeGreaterThan(small.storageUsedMb);
      expect(large.ghostLedgers).toBe(1);
      expect(large.activeLedgers).toBe(2);
      expect(large.dbUsedPercent).toBeLessThanOrEqual(100);
      expect(large.storageUsedPercent).toBeLessThanOrEqual(100);
    });
  });

  describe('getCarrierRulesStorageKey', () => {
    it('與 getScopedStorageKey 行為一致（官方端點維持原鍵名無前綴）', () => {
      const ledgerId = '11111111-1111-4111-8111-111111111111';
      const key = getCarrierRulesStorageKey(ledgerId);
      expect(key).toBe(getScopedStorageKey(`@family_ledger_carrier_rules_${ledgerId}`));
      expect(key).toContain(ledgerId);
    });
  });
});
