import {
  canFitChipWidthsInRows,
  computeEffectiveFontScale,
  computeTwoRowCategoryLayout,
  estimateCategoryChipWidth,
} from '../categoryLayout';

const EXPENSE_CATEGORIES = [
  { id: 'c1', name: '餐飲伙食' },
  { id: 'c2', name: '生鮮超市' },
  { id: 'c3', name: '居家水電' },
  { id: 'c4', name: '交通出行' },
  { id: 'c5', name: '休閒娛樂' },
  { id: 'c6', name: '醫療保健' },
  { id: 'c7', name: '育兒教育' },
  { id: 'c8', name: '服飾美容' },
  { id: 'c9', name: '其他雜支' },
];

const INCOME_CATEGORIES = [
  { id: 'i1', name: '薪資獎金' },
  { id: 'i2', name: '投資理財' },
  { id: 'i3', name: '零用津貼' },
  { id: 'i4', name: '其他收入' },
];

function countSimulatedRows(widths: number[], containerWidth: number, gap: number): number {
  let rows = 1;
  let current = 0;
  for (const raw of widths) {
    const w = Math.min(raw, containerWidth);
    if (current === 0) {
      current = w;
    } else if (current + gap + w <= containerWidth) {
      current += gap + w;
    } else {
      rows += 1;
      current = w;
    }
  }
  return rows;
}

describe('categoryLayout 兩行分類排版演算法', () => {
  test('computeEffectiveFontScale 正確計算系統字級跟隨上限', () => {
    expect(computeEffectiveFontScale(1.25, false, 1.4, 1.15)).toBe(1.25);
    expect(computeEffectiveFontScale(1.0, true, 1.3, 1.15)).toBeCloseTo(1.15);
    expect(computeEffectiveFontScale(1.12, true, 0.9, 1.15)).toBeCloseTo(1.12);
  });

  test('收入等少量分類（可於兩行內顯示）應全部展示且不出現更多分類', () => {
    const res = computeTwoRowCategoryLayout(INCOME_CATEGORIES, {
      containerWidth: 340,
      fontScale: 1.0,
    });
    expect(res.hasMore).toBe(false);
    expect(res.displayed.map(c => c.id)).toEqual(['i1', 'i2', 'i3', 'i4']);
  });

  test('標準字體 (100%) 下 9 個支出分類應收斂為第1行3顆＋第2行2顆＋更多分類（嚴格不超過2行）', () => {
    const containerWidth = 340;
    const fontScale = 1.0;
    const res = computeTwoRowCategoryLayout(EXPENSE_CATEGORIES, {
      containerWidth,
      fontScale,
      gap: 6,
      chipPaddingHorizontal: 8,
    });
    expect(res.hasMore).toBe(true);
    expect(res.displayed.length).toBeLessThanOrEqual(6);
    expect(res.displayed.length).toBeGreaterThanOrEqual(4);

    const widths = [
      ...res.displayed.map(c => estimateCategoryChipWidth(c.name, { fontScale, paddingHorizontal: 8 })),
      estimateCategoryChipWidth('更多分類 ▾', { fontScale, paddingHorizontal: 8 }),
    ];
    expect(canFitChipWidthsInRows(widths, containerWidth, 6, 2)).toBe(true);
    expect(countSimulatedRows(widths, containerWidth, 6)).toBe(2);
  });

  test('特大長輩字體 (125%) 在 358px (390手機) 可擺下 5 顆分類＋更多分類，在 300px 窄螢幕則自動縮減且不超過 2 行', () => {
    const wideRes = computeTwoRowCategoryLayout(EXPENSE_CATEGORIES, {
      containerWidth: 358,
      fontScale: 1.25,
      gap: 6,
      chipPaddingHorizontal: 8,
    });
    expect(wideRes.hasMore).toBe(true);
    expect(wideRes.displayed.length).toBe(5);

    const narrowWidth = 300;
    const narrowRes = computeTwoRowCategoryLayout(EXPENSE_CATEGORIES, {
      containerWidth: narrowWidth,
      fontScale: 1.25,
      gap: 6,
      chipPaddingHorizontal: 8,
    });
    expect(narrowRes.hasMore).toBe(true);
    expect(narrowRes.displayed.length).toBeLessThanOrEqual(4);

    const widths = [
      ...narrowRes.displayed.map(c => estimateCategoryChipWidth(c.name, { fontScale: 1.25, paddingHorizontal: 8 })),
      estimateCategoryChipWidth('更多分類 ▾', { fontScale: 1.25, paddingHorizontal: 8 }),
    ];
    expect(canFitChipWidthsInRows(widths, narrowWidth, 6, 2)).toBe(true);
    expect(countSimulatedRows(widths, narrowWidth, 6)).toBeLessThanOrEqual(2);
  });

  test('選中隱藏區的較長分類名稱時，會置換進顯示清單且整體仍不超過 2 行', () => {
    const categories = [
      ...EXPENSE_CATEGORIES.slice(0, 8),
      { id: 'c9', name: '汽車保養與年度保險' },
    ];
    const containerWidth = 330;
    const fontScale = 1.12;
    const res = computeTwoRowCategoryLayout(categories, {
      containerWidth,
      fontScale,
      selectedCategoryId: 'c9',
      gap: 6,
      chipPaddingHorizontal: 8,
    });
    expect(res.hasMore).toBe(true);
    expect(res.displayed.some(c => c.id === 'c9')).toBe(true);

    const widths = [
      ...res.displayed.map(c => estimateCategoryChipWidth(c.name, { fontScale, paddingHorizontal: 8 })),
      estimateCategoryChipWidth('更多分類 ▾', { fontScale, paddingHorizontal: 8 }),
    ];
    expect(canFitChipWidthsInRows(widths, containerWidth, 6, 2)).toBe(true);
  });

  test('週期扣款規則展開模式 (alwaysExpandAll) 應回傳全部分類且保留 hasMore 顯示收起按鈕', () => {
    const res = computeTwoRowCategoryLayout(EXPENSE_CATEGORIES, {
      containerWidth: 340,
      fontScale: 1.0,
      alwaysExpandAll: true,
    });
    expect(res.hasMore).toBe(true);
    expect(res.displayed).toHaveLength(EXPENSE_CATEGORIES.length);
  });

  test('實測寬度模式（圖 1 中寬螢幕情境）：容器 380px、單顆實測 86px、更多 95px 時，第 1 行 4 顆 + 第 2 行 3 顆 + 更多分類（共 7 顆不留白）', () => {
    const measuredWidths: Record<string, number> = {};
    EXPENSE_CATEGORIES.forEach(c => {
      measuredWidths[c.id] = 86;
    });
    const res = computeTwoRowCategoryLayout(EXPENSE_CATEGORIES, {
      containerWidth: 380,
      fontScale: 1.0,
      gap: 6,
      measuredWidths,
      measuredMoreWidth: 95,
    });
    expect(res.hasMore).toBe(true);
    expect(res.displayed).toHaveLength(7);
    const widths = [...res.displayed.map(c => measuredWidths[c.id]), 95];
    expect(countSimulatedRows(widths, 380, 6)).toBe(2);
  });

  test('實測寬度模式（圖 2 寬螢幕情境）：容器 465px、單顆實測 86px 時，9 顆分類排成 5 + 4 全數顯示且不出現更多分類', () => {
    const measuredWidths: Record<string, number> = {};
    EXPENSE_CATEGORIES.forEach(c => {
      measuredWidths[c.id] = 86;
    });
    const res = computeTwoRowCategoryLayout(EXPENSE_CATEGORIES, {
      containerWidth: 465,
      fontScale: 1.0,
      gap: 6,
      measuredWidths,
      measuredMoreWidth: 95,
    });
    expect(res.hasMore).toBe(false);
    expect(res.displayed).toHaveLength(9);
  });

  test('實測寬度模式選中第 9 個較長分類時，自動替換至第 2 行「更多分類」前且仍嚴格 ≤ 2 行', () => {
    const categories = [
      ...EXPENSE_CATEGORIES.slice(0, 8),
      { id: 'c9', name: '汽車保養與年度保險' },
    ];
    const measuredWidths: Record<string, number> = {};
    categories.slice(0, 8).forEach(c => {
      measuredWidths[c.id] = 86;
    });
    measuredWidths.c9 = 158;
    const res = computeTwoRowCategoryLayout(categories, {
      containerWidth: 380,
      fontScale: 1.0,
      selectedCategoryId: 'c9',
      gap: 6,
      measuredWidths,
      measuredMoreWidth: 95,
    });
    expect(res.hasMore).toBe(true);
    expect(res.displayed.some(c => c.id === 'c9')).toBe(true);
    const widths = [...res.displayed.map(c => measuredWidths[c.id]), 95];
    expect(countSimulatedRows(widths, 380, 6)).toBe(2);
  });
});
