/**
 * 記帳／週期規則分類膠囊兩行排版演算法（純 TypeScript，跨平台且便於單元測試）
 * 依實際容器寬度、當前字型倍率與各分類名稱長度動態計算最多顯示兩行，
 * 確保任何字體檔位下皆不折到第三行，且收合時第二行最後一格固定為「更多分類」。
 */

export interface CategoryChipWidthOptions {
  fontScale: number;
  fontSize?: number;
  iconSize?: number;
  iconGap?: number;
  paddingHorizontal?: number;
  borderWidth?: number;
  safetyBuffer?: number;
}

export interface TwoRowCategoryLayoutOptions {
  containerWidth: number;
  fontScale: number;
  selectedCategoryId?: string;
  maxRows?: number;
  gap?: number;
  fontSize?: number;
  iconSize?: number;
  iconGap?: number;
  chipPaddingHorizontal?: number;
  borderWidth?: number;
  safetyBuffer?: number;
  moreButtonLabel?: string;
  reserveMoreButton?: boolean;
  alwaysExpandAll?: boolean;
  measuredWidths?: Record<string, number>;
  measuredMoreWidth?: number;
}

export interface TwoRowCategoryLayoutResult<T> {
  displayed: T[];
  hasMore: boolean;
}

/**
 * 計算有效字型倍率（對應 common/Text.tsx 的 fontScale 與系統跟隨縮放上限）
 */
export function computeEffectiveFontScale(
  fontScale: number,
  followSystemFont: boolean,
  systemFontScale: number,
  maxFontSizeMultiplier: number = 1.15
): number {
  const safeAppScale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  if (!followSystemFont) {
    return safeAppScale;
  }
  const safeSysScale = Number.isFinite(systemFontScale) && systemFontScale > 1 ? systemFontScale : 1;
  const clampedSysScale = Math.min(safeSysScale, maxFontSizeMultiplier);
  return safeAppScale * clampedSysScale;
}

/**
 * 估算單顆分類膠囊（含 emoji 圖示、內距、邊框與安全餘裕）之實際像素寬度
 */
export function estimateCategoryChipWidth(
  label: string,
  options: CategoryChipWidthOptions
): number {
  const {
    fontScale,
    fontSize = 12,
    iconSize = 13,
    iconGap = 4,
    paddingHorizontal = 8,
    borderWidth = 1,
    safetyBuffer = 4,
  } = options;

  const safeScale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const scaledFont = Math.round(fontSize * safeScale * 10) / 10;
  const scaledIcon = Math.round(iconSize * safeScale * 10) / 10;

  let textWidth = 0;
  for (const ch of label || '') {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === ' ' || ch === '▾' || ch === '▲' || ch === '·' || ch === '/' || ch === '-') {
      textWidth += scaledFont * 0.55;
    } else if (code > 0x2e7f || (code > 127 && code > 0x024f)) {
      textWidth += scaledFont * 1.02;
    } else {
      textWidth += scaledFont * 0.62;
    }
  }

  return Math.ceil(
    paddingHorizontal * 2 +
      borderWidth * 2 +
      scaledIcon * 1.15 +
      iconGap +
      textWidth +
      safetyBuffer
  );
}

/**
 * 模擬 flex-wrap: wrap 檢查給定寬度清單是否能在 maxRows 行內放完
 */
export function canFitChipWidthsInRows(
  widths: number[],
  containerWidth: number,
  gap: number,
  maxRows: number
): boolean {
  if (widths.length === 0) return true;
  if (maxRows <= 0) return false;
  const safeWidth = containerWidth > 0 ? containerWidth : 330;

  let row = 1;
  let currentRowWidth = 0;

  for (const rawWidth of widths) {
    const chipWidth = Math.min(Math.max(1, rawWidth), safeWidth);
    if (currentRowWidth === 0) {
      currentRowWidth = chipWidth;
    } else if (currentRowWidth + gap + chipWidth <= safeWidth) {
      currentRowWidth += gap + chipWidth;
    } else {
      row += 1;
      if (row > maxRows) {
        return false;
      }
      currentRowWidth = chipWidth;
    }
  }

  return row <= maxRows;
}

/**
 * 依容器寬度、字型倍率與分類名稱長度計算兩行分類顯示清單
 */
export function computeTwoRowCategoryLayout<T extends { id: string; name: string }>(
  categories: T[],
  options: TwoRowCategoryLayoutOptions
): TwoRowCategoryLayoutResult<T> {
  if (!categories || categories.length === 0) {
    return { displayed: [], hasMore: false };
  }

  const {
    containerWidth,
    fontScale,
    selectedCategoryId,
    maxRows = 2,
    gap = 6,
    fontSize = 12,
    iconSize = 13,
    iconGap = 4,
    chipPaddingHorizontal = 8,
    borderWidth = 1,
    safetyBuffer = 4,
    moreButtonLabel = '更多分類 ▾',
    reserveMoreButton = true,
    alwaysExpandAll = false,
    measuredWidths,
    measuredMoreWidth,
  } = options;

  const safeWidth = containerWidth > 0 ? containerWidth : 330;
  const widthOpts: CategoryChipWidthOptions = {
    fontScale,
    fontSize,
    iconSize,
    iconGap,
    paddingHorizontal: chipPaddingHorizontal,
    borderWidth,
    safetyBuffer,
  };

  const allWidths = categories.map(cat => {
    const measured = measuredWidths?.[cat.id];
    if (typeof measured === 'number' && Number.isFinite(measured) && measured > 0) {
      return measured;
    }
    return estimateCategoryChipWidth(cat.name, widthOpts);
  });

  // 全部分類原本就能完整放進兩行以內：直接全數顯示，不佔一格「更多分類」
  if (canFitChipWidthsInRows(allWidths, safeWidth, gap, maxRows)) {
    return {
      displayed: categories,
      hasMore: false,
    };
  }

  // 週期規則表單若使用者已展開全部，保留全部顯示並維持 hasMore: true 以顯示「收起 ▲」
  if (alwaysExpandAll) {
    return {
      displayed: categories,
      hasMore: true,
    };
  }

  // 唯讀模式（不顯示「更多分類」按鈕）：盡量塞滿 maxRows 行，並確保已選中項目可見
  if (!reserveMoreButton) {
    let maxFit = 1;
    for (let k = categories.length - 1; k >= 1; k -= 1) {
      if (canFitChipWidthsInRows(allWidths.slice(0, k), safeWidth, gap, maxRows)) {
        maxFit = k;
        break;
      }
    }
    const base = categories.slice(0, maxFit);
    if (selectedCategoryId && !base.some(c => c.id === selectedCategoryId)) {
      const selectedIdx = categories.findIndex(c => c.id === selectedCategoryId);
      if (selectedIdx !== -1) {
        const selectedCat = categories[selectedIdx];
        const selectedWidth = allWidths[selectedIdx];
        for (let m = maxFit - 1; m >= 0; m -= 1) {
          if (canFitChipWidthsInRows([...allWidths.slice(0, m), selectedWidth], safeWidth, gap, maxRows)) {
            return {
              displayed: [...categories.slice(0, m), selectedCat],
              hasMore: true,
            };
          }
        }
        return { displayed: [selectedCat], hasMore: true };
      }
    }
    return { displayed: base, hasMore: true };
  }

  const moreWidth =
    typeof measuredMoreWidth === 'number' &&
    Number.isFinite(measuredMoreWidth) &&
    measuredMoreWidth > 0
      ? measuredMoreWidth
      : estimateCategoryChipWidth(moreButtonLabel, widthOpts);

  // 找最大 k，使前 k 顆分類 ＋ 末格「更多分類」總共不超過 maxRows 行
  let maxFitCount = 1;
  for (let k = categories.length - 1; k >= 1; k -= 1) {
    if (canFitChipWidthsInRows([...allWidths.slice(0, k), moreWidth], safeWidth, gap, maxRows)) {
      maxFitCount = k;
      break;
    }
  }

  const topDisplayed = categories.slice(0, maxFitCount);

  // 若使用者已選中的分類在隱藏區（例如透過抽屜選了第 9 個），置換到末位並確保加上「更多分類」仍不超過 maxRows 行
  if (selectedCategoryId && !topDisplayed.some(c => c.id === selectedCategoryId)) {
    const selectedIdx = categories.findIndex(c => c.id === selectedCategoryId);
    if (selectedIdx !== -1) {
      const selectedCat = categories[selectedIdx];
      const selectedWidth = allWidths[selectedIdx];
      for (let m = maxFitCount - 1; m >= 0; m -= 1) {
        if (
          canFitChipWidthsInRows(
            [...allWidths.slice(0, m), selectedWidth, moreWidth],
            safeWidth,
            gap,
            maxRows
          )
        ) {
          return {
            displayed: [...categories.slice(0, m), selectedCat],
            hasMore: true,
          };
        }
      }
      return {
        displayed: [selectedCat],
        hasMore: true,
      };
    }
  }

  return {
    displayed: topDisplayed,
    hasMore: true,
  };
}
