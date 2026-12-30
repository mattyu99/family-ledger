/* eslint-disable @typescript-eslint/no-require-imports */
import {
  parseSolarYmd,
  formatSolarYmd,
  solarToLunar,
  lunarToSolarYmd,
  getNextMemoReminderDate,
  getNearestLunarPairDate,
  resolveRecurringMemoSchedule,
  getUpcomingRecurringDates,
  getRecurringDatesInRange,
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

  describe('做法 3 週期滾動與未來多期展開 (resolveRecurringMemoSchedule / getUpcomingRecurringDates)', () => {
    it('情境 1：準時當天辦妥（2026-11-08 當天）應無逾期並推進至 2026-11-15', () => {
      const state = resolveRecurringMemoSchedule('2026-11-08', 'weekly', 'solar', '2026-11-08');
      expect(state).toEqual({
        rawYmd: '2026-11-08',
        effectiveYmd: '2026-11-08',
        nextYmd: '2026-11-15',
        isOverdue: false,
        isGraceOverdue: false,
        overdueDays: 0,
        rolledOverCount: 0,
      });
    });

    it('情境 2 & 3：寬限期逾期（11/8 忘了領、今天 11/10）應保留逾期提示且補勾推進至 11/15 不誤跳期', () => {
      const state = resolveRecurringMemoSchedule('2026-11-08', 'weekly', 'solar', '2026-11-10');
      expect(state?.effectiveYmd).toBe('2026-11-08');
      expect(state?.nextYmd).toBe('2026-11-15');
      expect(state?.isOverdue).toBe(true);
      expect(state?.isGraceOverdue).toBe(true);
      expect(state?.overdueDays).toBe(2);
    });

    it('情境 4：逾期到了下一期仍未辦妥（11/9 吃素沒勾、到了 11/23）應自動接棒至 11/23 當天', () => {
      const state = resolveRecurringMemoSchedule('2026-11-09', 'lunar_1_15', 'lunar', '2026-11-23');
      expect(state?.effectiveYmd).toBe('2026-11-23');
      expect(state?.nextYmd).toBe('2026-12-09');
      expect(state?.isOverdue).toBe(false);
      expect(state?.rolledOverCount).toBe(1);
    });

    it('情境 5：連續多期未勾（11/9 沒勾、11/23 也沒勾、今天 12/10）應對齊最新一期 12/9 逾期 1 天', () => {
      const state = resolveRecurringMemoSchedule('2026-11-09', 'lunar_1_15', 'lunar', '2026-12-10');
      expect(state?.effectiveYmd).toBe('2026-12-09');
      expect(state?.nextYmd).toBe('2026-12-23');
      expect(state?.isGraceOverdue).toBe(true);
      expect(state?.overdueDays).toBe(1);
      expect(state?.rolledOverCount).toBe(2);
    });

    it('情境 6：提早辦妥（2026-11-22 提前處理 11/23）應直接推進至 2026-12-09', () => {
      const state = resolveRecurringMemoSchedule('2026-11-23', 'lunar_1_15', 'lunar', '2026-11-22');
      expect(state?.effectiveYmd).toBe('2026-11-23');
      expect(state?.nextYmd).toBe('2026-12-09');
      expect(state?.isOverdue).toBe(false);
    });

    it('getUpcomingRecurringDates 應回傳未來 3 期日期且不漏期', () => {
      const upcoming = getUpcomingRecurringDates('2026-11-09', 'lunar_1_15', 'lunar', '2026-11-10', 3);
      expect(upcoming).toEqual(['2026-11-23', '2026-12-09', '2026-12-23']);
    });

    it('getRecurringDatesInRange 應正確回傳區間內的所有週期提醒日', () => {
      const inRange = getRecurringDatesInRange('2026-11-08', 'weekly', 'solar', '2026-11-15', '2026-12-06', '2026-11-10');
      expect(inRange).toEqual(['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06']);
    });
  });

  describe('LedgerContext 方案 A 單筆週期記事原地推進防呆守門', () => {
    it('updateTransaction 應支援 complete_period / skip_period / stop_and_settle / undo_latest_checkin 並保留打卡履歷', () => {
      const source = [
        '../../context/LedgerContext.tsx',
        '../../context/ledgerContextTypes.ts',
        '../../hooks/useLedgerTransactions.ts',
      ]
        .map((rel) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8'))
        .join('\n');

      expect(source).toContain("recurringAction?: 'complete_period' | 'skip_period' | 'stop_and_settle' | 'undo_latest_checkin'");
      expect(source).toContain('appendRecurringCheckInLog(');
      expect(source).toContain('removeLatestRecurringCheckInLog(');
      expect(source).toContain('isRecurringInPlaceAction');
      expect(source).toContain('mergeLegacyRecurringMemos');
      expect(source).not.toContain('let nextMemoTx: Transaction | null = null');
      expect(source).not.toContain("await supabase.from('transactions').insert(nextInsertPayload)");
    });
  });
});
