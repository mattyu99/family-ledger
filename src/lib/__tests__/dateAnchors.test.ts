import {
  buildRelativeDateAnchors,
  formatLocalYmd,
  parseLocalYmd,
} from '../dateAnchors';

describe('dateAnchors 跨日日期基準工具', () => {
  test('formatLocalYmd 應補零輸出本地 YYYY-MM-DD', () => {
    const d = new Date(2026, 0, 5, 23, 59, 59);
    expect(formatLocalYmd(d)).toBe('2026-01-05');
  });

  test('parseLocalYmd 應正確解析為本地午夜 Date', () => {
    const d = parseLocalYmd('2026-12-02');
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(11);
    expect(d.getDate()).toBe(2);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
  });

  test('buildRelativeDateAnchors(2026-12-01) 應計算昨天 11/30、明天 12/02、前天 11/29', () => {
    const anchors = buildRelativeDateAnchors('2026-12-01');
    expect(anchors.todayYmd).toBe('2026-12-01');
    expect(anchors.tomorrowYmd).toBe('2026-12-02');
    expect(formatLocalYmd(anchors.today)).toBe('2026-12-01');
    expect(formatLocalYmd(anchors.yesterday)).toBe('2026-11-30');
    expect(formatLocalYmd(anchors.tomorrow)).toBe('2026-12-02');
    expect(formatLocalYmd(anchors.dayBeforeYesterday)).toBe('2026-11-29');
  });

  test('buildRelativeDateAnchors(2026-12-02) 應反映跨夜後最新今天 12/2 與昨天 12/1', () => {
    const anchors = buildRelativeDateAnchors('2026-12-02');
    expect(anchors.today.getMonth() + 1).toBe(12);
    expect(anchors.today.getDate()).toBe(2);
    expect(anchors.yesterday.getMonth() + 1).toBe(12);
    expect(anchors.yesterday.getDate()).toBe(1);
    expect(anchors.tomorrow.getMonth() + 1).toBe(12);
    expect(anchors.tomorrow.getDate()).toBe(3);
  });

  test('跨年邊界 2026-01-01 的昨天與前天應正確回到 2025-12-31 與 2025-12-30', () => {
    const anchors = buildRelativeDateAnchors('2026-01-01');
    expect(formatLocalYmd(anchors.yesterday)).toBe('2025-12-31');
    expect(formatLocalYmd(anchors.dayBeforeYesterday)).toBe('2025-12-30');
  });

  test('閏年 2024-03-01 與平年 2026-03-01 的昨天應分別為 02-29 與 02-28', () => {
    const leapAnchors = buildRelativeDateAnchors('2024-03-01');
    expect(formatLocalYmd(leapAnchors.yesterday)).toBe('2024-02-29');

    const nonLeapAnchors = buildRelativeDateAnchors('2026-03-01');
    expect(formatLocalYmd(nonLeapAnchors.yesterday)).toBe('2026-02-28');
  });
});
