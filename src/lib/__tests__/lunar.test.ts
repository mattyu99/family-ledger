/* eslint-disable @typescript-eslint/no-require-imports */
import {
  parseSolarYmd,
  formatSolarYmd,
  solarToLunar,
  lunarToSolarYmd,
  getNextMemoReminderDate,
  getNearestLunarPairDate,
} from '../lunar';

const fs = require('fs') as any;
const path = require('path') as any;
declare const __dirname: string;

describe('國曆農曆轉換與節氣提醒推算模組 (lunar.ts)', () => {
  describe('國曆日期解析與格式化', () => {
    it('應正確解析 YYYY-MM-DD 字串', () => {
      const res = parseSolarYmd('2026-11-05');
      expect(res).toEqual({ year: 2026, month: 11, day: 5 });
    });

    it('應正確將年月日格式化為兩位數填充字串', () => {
      expect(formatSolarYmd(2026, 3, 8)).toBe('2026-03-08');
    });
  });

  describe('國曆與農曆互轉精確度 (solarToLunar & lunarToSolarYmd)', () => {
    it('2026 年中秋節 (國曆 2026-09-25) 應對應農曆八月十五', () => {
      const lunar = solarToLunar('2026-09-25');
      expect(lunar.lunarYear).toBe(2026);
      expect(lunar.lunarMonth).toBe(8);
      expect(lunar.lunarDay).toBe(15);
      expect(lunar.festival).toBe('中秋');
    });

    it('農曆八月十五逆向轉回國曆應為 2026-09-25', () => {
      const solarYmd = lunarToSolarYmd(2026, 8, 15, false);
      expect(solarYmd).toBe('2026-09-25');
    });

    it('2026 年端午節 (國曆 2026-06-19) 應對應農曆五月初五', () => {
      const lunar = solarToLunar('2026-06-19');
      expect(lunar.lunarMonth).toBe(5);
      expect(lunar.lunarDay).toBe(5);
      expect(lunar.festival).toBe('端午');
    });
  });

  describe('待辦事項下期提醒日推算 (getNextMemoReminderDate)', () => {
    it('每週重複 (weekly) 應精準往後遞延 7 天', () => {
      const nextDate = getNextMemoReminderDate('2026-11-05', 'weekly', 'solar', '2026-11-05');
      expect(nextDate).toBe('2026-11-12');
    });

    it('每兩週重複 (biweekly) 應精準往後遞延 14 天 (如更換濾心週期)', () => {
      const nextDate = getNextMemoReminderDate('2026-11-05', 'biweekly', 'solar', '2026-11-05');
      expect(nextDate).toBe('2026-11-19');
    });

    it('國曆每月重複 (monthly) 應維持相同日期', () => {
      const nextDate = getNextMemoReminderDate('2026-11-05', 'monthly', 'solar', '2026-11-05');
      expect(nextDate).toBe('2026-12-05');
    });

    it('農曆初一與十五拜拜提醒 (lunar_1_15) 在初一時應接力推算至同月十五', () => {
      // 2026-09-11 為農曆八月初一
      const nextDate = getNextMemoReminderDate('2026-09-11', 'lunar_1_15', 'lunar', '2026-09-11');
      // 下一期應為農曆八月十五 (2026-09-25 中秋)
      expect(nextDate).toBe('2026-09-25');
    });

    it('農曆初一與十五連續多期接力 (2026-10-13 起) 應穩定推進不中斷', () => {
      const initial = getNearestLunarPairDate('2026-10-13', 'lunar_1_15');
      expect(initial).toBe('2026-10-24');

      const expectedChain = ['2026-11-09', '2026-11-23', '2026-12-09', '2026-12-23', '2027-01-08'];
      let current = initial;
      for (const expectedNext of expectedChain) {
        const next = getNextMemoReminderDate(current, 'lunar_1_15', 'lunar', current);
        expect(next).toBe(expectedNext);
        current = next!;
      }
    });

    it('一次性待辦 (once) 應回傳 null (不自動續排)', () => {
      const nextDate = getNextMemoReminderDate('2026-11-05', 'once', 'solar', '2026-11-05');
      expect(nextDate).toBeNull();
    });
  });

  describe('LedgerContext 週期記事接力寫入防呆守門', () => {
    it('nextMemoTx 應包含 reminderTarget、_isPendingSync、安全 RPC 與離線補傳保護', () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, '../../context/LedgerContext.tsx'),
        'utf8'
      );

      // 1. 編碼 nextMerchantTag 時必須保留 reminderTarget
      const encodeStart = source.indexOf('const nextMerchantTag = encodeMemoMerchantTag({');
      expect(encodeStart).toBeGreaterThan(-1);
      const encodeBlock = source.slice(encodeStart, encodeStart + 280);
      expect(encodeBlock).toContain('reminderTarget: effectiveReminderTarget');

      // 2. 建立 nextMemoTx 時非示範帳本必須標記 _isPendingSync = true
      const buildStart = source.indexOf('nextMemoTx = {');
      expect(buildStart).toBeGreaterThan(-1);
      const buildBlock = source.slice(buildStart, buildStart + 1200);
      expect(buildBlock).toContain('(nextMemoTx as any)._isPendingSync = true');

      // 3. 接力雲端寫入必須走 secure_batch_add_transactions 安全 RPC 並具備離線隊列保護，不得退回裸 insert
      const syncFnStart = source.indexOf('const syncNextMemoToCloud = async (memo: Transaction)');
      expect(syncFnStart).toBeGreaterThan(-1);
      const syncFnEnd = source.indexOf('// 標記本機剛剛發起變更', syncFnStart);
      expect(syncFnEnd).toBeGreaterThan(syncFnStart);
      const syncFnBlock = source.slice(syncFnStart, syncFnEnd);
      expect(syncFnBlock).toContain("supabase.rpc('secure_batch_add_transactions'");
      expect(syncFnBlock).toContain('enqueueNextMemoOffline(memo)');
      expect(source).not.toContain("await supabase.from('transactions').insert(nextInsertPayload)");

      // 4. 所有早退與離線分支皆需呼叫 enqueueNextMemoOffline(nextMemoTx)
      const enqueueHelperStart = source.indexOf('const enqueueNextMemoOffline = (memo: Transaction)');
      expect(enqueueHelperStart).toBeGreaterThan(-1);
      const enqueueHelperBlock = source.slice(enqueueHelperStart, enqueueHelperStart + 320);
      expect(enqueueHelperBlock).toContain("type: 'insert_transaction'");
      expect(source.match(/enqueueNextMemoOffline\(nextMemoTx\)/g)?.length).toBeGreaterThanOrEqual(3);
    });
  });
});
