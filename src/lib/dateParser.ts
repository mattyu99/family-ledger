/**
 * 生活記事與待辦備忘之智慧日期解析引擎
 * 支援民國年、西元年、月/日簡寫、跨年自動推導、相對日期詞，並具備就醫號碼牌等防呆過濾
 */

export interface ExtractedDateResult {
  /** 匹配到的原始文字，例如 "116/1/9"、"12/9"、"明天" */
  rawMatch: string;
  /** 換算後的西元標準日期字串 "YYYY-MM-DD" */
  formattedYmd: string;
  /** 友善顯示字串，例如 "2027-01-09 (民國116/1/9)" */
  displayLabel: string;
  year: number;
  month: number;
  day: number;
  /** 是否為民國年換算 */
  isRocYear?: boolean;
}

/**
 * 補零輔助工具
 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 驗證年月日是否為合法日曆日期
 */
function isValidDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return (
    d.getFullYear() === year &&
    d.getMonth() === month - 1 &&
    d.getDate() === day
  );
}

/**
 * 針對無年份的月/日簡寫（例如 "11/11"、"1/9"、"12月9號"），推導最合理之年份：
 * 1. 若該月日在今年為今天或未來日期，直接採用今年 (refYear)；
 * 2. 若該月日在今年已過去：
 *    - 若過去天數 <= 90 天（如昨天 11/11、三天前 11/9、上個月 10/17），視為今年已發生或逾期待辦，嚴格維持今年 (refYear)；
 *    - 若過去天數 > 90 天（例如在年底 11/12 寫 1/9、2/15），且距離明年天數比過去天數更近，則自動跨至隔年 (refYear + 1)！
 */
export function inferYearForMonthDay(
  m: number,
  d: number,
  referenceDate: Date = new Date()
): number {
  const refYear = referenceDate.getFullYear();
  const refDayOnly = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate()).getTime();

  // 今年的候選日期
  const thisYearDate = new Date(refYear, m - 1, d);
  const diffDays = Math.round((thisYearDate.getTime() - refDayOnly) / (1000 * 60 * 60 * 24));

  // 1. 今天或未來日期：直接採用今年
  if (diffDays >= 0) {
    return refYear;
  }

  // 2. 過去日期：計算過去了多少天
  const daysPast = Math.abs(diffDays);

  // 若在 90 天內（約三個月），屬於近期待辦/生活記事，保留為今年（呈現逾期狀態）
  if (daysPast <= 90) {
    return refYear;
  }

  // 若過去超過 90 天，檢查明年的這一天
  const nextYearDate = new Date(refYear + 1, m - 1, d);
  const daysFuture = Math.round((nextYearDate.getTime() - refDayOnly) / (1000 * 60 * 60 * 24));

  if (daysFuture < daysPast) {
    return refYear + 1;
  }

  return refYear;
}

/**
 * 將各種格式的日期 (Date, "YYYY-MM-DD", "YYYY-MM-DDTHH:mm:ssZ") 統一轉為安全之 Date 物件 (中午 12:00 避免時區跳日)
 */
export function resolveAnchorDate(anchor?: Date | string | null): Date {
  if (!anchor) return new Date();
  if (anchor instanceof Date) return anchor;
  if (typeof anchor === 'string') {
    const cleanYmd = anchor.slice(0, 10);
    const parts = cleanYmd.split('-').map(Number);
    if (parts.length === 3 && !parts.some(isNaN)) {
      return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
    }
    const parsed = new Date(anchor);
    if (!isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

/**
 * 將指定 YYYY-MM-DD 加上或減去指定天數
 */
export function offsetDateYmd(ymd: string, offsetDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + offsetDays);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

/**
 * 從生活記事文字中自動擷取最佳之提醒日期
 *
 * @param text 記事內容或標題
 * @param referenceDate 基準參考時間 (預設為當前系統時間)
 */
export function extractDateFromText(
  text: string,
  referenceDate: Date = new Date()
): ExtractedDateResult | null {
  if (!text || typeof text !== 'string') return null;

  const trimmed = text.trim();
  if (!trimmed) return null;

  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth() + 1;
  const refDay = referenceDate.getDate();

  // -------------------------------------------------------------
  // 1. 相對日期詞 (大後天、後天、明天、今天)
  // 中文詞彙無需 word boundary，由長到短優先匹配
  // -------------------------------------------------------------
  const relPatterns = [
    { regex: /大後天/, offset: 3, label: '大後天' },
    { regex: /後天/, offset: 2, label: '後天' },
    { regex: /(?:明天|明日)/, offset: 1, label: '明天' },
    { regex: /(?:今天|今日)/, offset: 0, label: '今天' },
  ];

  for (const { regex, offset, label } of relPatterns) {
    const match = trimmed.match(regex);
    if (match) {
      const dt = new Date(referenceDate);
      dt.setDate(dt.getDate() + offset);
      const y = dt.getFullYear();
      const m = dt.getMonth() + 1;
      const d = dt.getDate();
      const ymd = `${y}-${pad2(m)}-${pad2(d)}`;
      return {
        rawMatch: match[0],
        formattedYmd: ymd,
        displayLabel: `${ymd} (${label})`,
        year: y,
        month: m,
        day: d,
      };
    }
  }

  // -------------------------------------------------------------
  // 2. 民國年格式：例如 "116/1/9"、"116.1.29"、"115-11-8"、"民國116年1月9日"
  // 民國年合理範圍設定為 100 ~ 199 (即西元 2011 ~ 2110)
  // 日期兩位數優先匹配 ([12]\d|3[01]|0?[1-9])
  // -------------------------------------------------------------
  const rocRegex = /(?:民國\s*)?(1[0-2]\d)[年\/\.\-\_](1[0-2]|0?[1-9])[月\/\.\-\_]([12]\d|3[01]|0?[1-9])日?/g;
  let rocMatch: RegExpExecArray | null;
  while ((rocMatch = rocRegex.exec(trimmed)) !== null) {
    const rocYear = parseInt(rocMatch[1], 10);
    const m = parseInt(rocMatch[2], 10);
    const d = parseInt(rocMatch[3], 10);
    const westernYear = rocYear + 1911;

    if (isValidDate(westernYear, m, d)) {
      const ymd = `${westernYear}-${pad2(m)}-${pad2(d)}`;
      return {
        rawMatch: rocMatch[0],
        formattedYmd: ymd,
        displayLabel: `${ymd} (民國${rocYear}/${m}/${d})`,
        year: westernYear,
        month: m,
        day: d,
        isRocYear: true,
      };
    }
  }

  // -------------------------------------------------------------
  // 3. 西元完整年月日格式：例如 "2026/12/9"、"2027-01-09"、"2026年12月9日"
  // -------------------------------------------------------------
  const westernRegex = /(20\d{2})[年\/\.\-\_](1[0-2]|0?[1-9])[月\/\.\-\_]([12]\d|3[01]|0?[1-9])日?/g;
  let westernMatch: RegExpExecArray | null;
  while ((westernMatch = westernRegex.exec(trimmed)) !== null) {
    const y = parseInt(westernMatch[1], 10);
    const m = parseInt(westernMatch[2], 10);
    const d = parseInt(westernMatch[3], 10);

    if (isValidDate(y, m, d)) {
      const ymd = `${y}-${pad2(m)}-${pad2(d)}`;
      return {
        rawMatch: westernMatch[0],
        formattedYmd: ymd,
        displayLabel: ymd,
        year: y,
        month: m,
        day: d,
        isRocYear: false,
      };
    }
  }

  // -------------------------------------------------------------
  // 4. 簡易月／日格式：例如 "12/9"、"12.9"、"12月9日"、"12月9號"
  // -------------------------------------------------------------
  // 4-A. 中文格式 "M月D日" 或 "M月D號"
  const cnMonthDayRegex = /(1[0-2]|0?[1-9])\s*月\s*([12]\d|3[01]|0?[1-9])\s*[日號号]/g;
  let cnMdMatch: RegExpExecArray | null;
  while ((cnMdMatch = cnMonthDayRegex.exec(trimmed)) !== null) {
    const m = parseInt(cnMdMatch[1], 10);
    const d = parseInt(cnMdMatch[2], 10);
    const targetYear = inferYearForMonthDay(m, d, referenceDate);

    if (isValidDate(targetYear, m, d)) {
      const ymd = `${targetYear}-${pad2(m)}-${pad2(d)}`;
      return {
        rawMatch: cnMdMatch[0],
        formattedYmd: ymd,
        displayLabel: ymd,
        year: targetYear,
        month: m,
        day: d,
      };
    }
  }

  // 4-B. 符號分隔格式 "M/D" 或 "M.D" (例如 "12/9"、"1/9"、"11/11")
  // 嚴格限制僅接受斜線 / 或點號 . 作為月日分隔符，絕不接受單純的連字號 - (避免與課業、範圍如 "2-3生"、"1-2題" 混淆)
  // 前面不能緊接數字 (避免成為時間如 10/12/9 或金額 100/2)
  // 後面不能緊接金額、度量衡或課業章節量詞
  const symMonthDayRegex = /(?:^|[^\d\$\￥])(1[0-2]|0?[1-9])[\/\.]([12]\d|3[01]|0?[1-9])(?!\d)/g;
  let symMdMatch: RegExpExecArray | null;
  while ((symMdMatch = symMonthDayRegex.exec(trimmed)) !== null) {
    const m = parseInt(symMdMatch[1], 10);
    const d = parseInt(symMdMatch[2], 10);

    // 檢查匹配位置後方是否為金額、度量衡或課業章節量詞 (如 "元", "塊", "折", "km", "生", "課", "頁", "題", "章", "節", "段", "次", "包", "碗", "個", "條", "張", "台", "斤", "人")
    const matchFullStr = symMdMatch[0];
    const matchStart = symMdMatch.index;
    const matchEndIdx = matchStart + matchFullStr.length;
    const postSnippet = trimmed.slice(matchEndIdx, matchEndIdx + 3);
    if (/^[元塊度折kmKM生課頁題章節段次包碗個條張台斤人份隻組]/.test(postSnippet)) {
      continue;
    }

    // 檢查匹配前方的文字是否為章節頁次前綴 (如 "第", "p", "page")
    const preSnippet = trimmed.slice(Math.max(0, matchStart - 4), matchStart);
    if (/(?:第|p\.?|page)$/i.test(preSnippet.trim())) {
      continue;
    }

    const targetYear = inferYearForMonthDay(m, d, referenceDate);

    if (isValidDate(targetYear, m, d)) {
      const ymd = `${targetYear}-${pad2(m)}-${pad2(d)}`;
      return {
        rawMatch: `${m}/${d}`,
        formattedYmd: ymd,
        displayLabel: ymd,
        year: targetYear,
        month: m,
        day: d,
      };
    }
  }

  return null;
}

export interface ItemDueDateBadge {
  hasDate: boolean;
  formattedYmd: string;
  diffDays: number;
  text: string;
  color: string;
  bgColor: string;
  borderColor: string;
  isOverdue: boolean;
}

/**
 * 依據清單子項目文字與完成狀態，計算其專屬之動態彩色日期倒數標籤
 *
 * @param itemText 子項目內文
 * @param isItemDone 是否已打勾辦妥
 * @param referenceDate 當前檢視/對比基準時間 (預設為當前系統時間 Today)
 * @param isDark 是否為深色模式
 * @param anchorDate 記事記錄/建立日期 (若文字包含相對詞如「明天/後天」，以該日為語意錨點；預設同 referenceDate)
 */
export function getItemDueDateBadge(
  itemText: string,
  isItemDone: boolean,
  referenceDate: Date = new Date(),
  isDark: boolean = true,
  anchorDate?: Date | string | null
): ItemDueDateBadge | null {
  const resolvedAnchor = anchorDate ? resolveAnchorDate(anchorDate) : referenceDate;
  const extracted = extractDateFromText(itemText, resolvedAnchor);
  if (!extracted) return null;

  const targetDate = new Date(extracted.year, extracted.month - 1, extracted.day);
  const refDayOnly = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const diffTime = targetDate.getTime() - refDayOnly.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
  const isOverdue = diffDays < 0;

  if (isItemDone) {
    return {
      hasDate: true,
      formattedYmd: extracted.formattedYmd,
      diffDays,
      text: `${extracted.month}/${extracted.day} ✓`,
      color: isDark ? '#9CA3AF' : '#6B7280',
      bgColor: isDark ? 'rgba(107, 114, 128, 0.2)' : '#F3F4F6',
      borderColor: isDark ? '#4B5563' : '#E5E7EB',
      isOverdue: false,
    };
  }

  if (isOverdue) {
    return {
      hasDate: true,
      formattedYmd: extracted.formattedYmd,
      diffDays,
      text: `${extracted.month}/${extracted.day} 逾期${Math.abs(diffDays)}天`,
      color: isDark ? '#FCA5A5' : '#B91C1C',
      bgColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEE2E2',
      borderColor: isDark ? '#DC2626' : '#FCA5A5',
      isOverdue: true,
    };
  }

  if (diffDays === 0) {
    return {
      hasDate: true,
      formattedYmd: extracted.formattedYmd,
      diffDays,
      text: `${extracted.month}/${extracted.day} 今天到期`,
      color: isDark ? '#FDE68A' : '#B45309',
      bgColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
      borderColor: isDark ? '#F59E0B' : '#FCD34D',
      isOverdue: false,
    };
  }

  if (diffDays === 1) {
    return {
      hasDate: true,
      formattedYmd: extracted.formattedYmd,
      diffDays,
      text: `${extracted.month}/${extracted.day} 明天到期`,
      color: isDark ? '#FDE68A' : '#B45309',
      bgColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
      borderColor: isDark ? '#D97706' : '#FCD34D',
      isOverdue: false,
    };
  }

  // 未來天數
  return {
    hasDate: true,
    formattedYmd: extracted.formattedYmd,
    diffDays,
    text: `${extracted.month}/${extracted.day} 還有${diffDays}天`,
    color: isDark ? '#7DD3FC' : '#0369A1',
    bgColor: isDark ? 'rgba(14, 165, 233, 0.15)' : '#E0F2FE',
    borderColor: isDark ? 'rgba(14, 165, 233, 0.4)' : '#BAE6FD',
    isOverdue: false,
  };
}

export interface MemoRelayStop {
  ymd: string;
  shortDate: string; // 例如 "11/8"
  label: string;     // 精簡站點描述（最多 16 字元）
  completed: boolean;
  isHeader?: boolean;
}

export interface MemoRelaySchedule {
  hasDatedChecklistItems: boolean;
  canRelay: boolean;
  pendingStops: MemoRelayStop[];
  completedStops: MemoRelayStop[];
  headerStop: MemoRelayStop | null;
  nextStop: MemoRelayStop | null;
  nextDateYmd: string | null;
}

function truncateRelayLabel(rawText: string, fallback: string = '待辦項目'): string {
  const clean = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length > 16 ? `${clean.slice(0, 15)}…` : clean;
}

/**
 * 解析生活記事內之「子項目接力路線圖」：
 * 分別擷取待辦清單內未完成與已完成之帶日期子項目（依日期由早到晚排序），
 * 並解析主標題日期作為最後一站，供顯示接力預覽與計算下一站提醒日使用。
 */
export function analyzeMemoRelaySchedule(
  noteText: string,
  referenceDate: Date = new Date(),
  anchorDate?: Date | string | null
): MemoRelaySchedule {
  if (!noteText || typeof noteText !== 'string') {
    return {
      hasDatedChecklistItems: false,
      canRelay: false,
      pendingStops: [],
      completedStops: [],
      headerStop: null,
      nextStop: null,
      nextDateYmd: null,
    };
  }

  const resolvedAnchor = anchorDate ? resolveAnchorDate(anchorDate) : referenceDate;
  const lines = noteText.split('\n');
  const checklistLineRegex = /^\s*(?:[-*•]\s+)?(?:\[([ x✓✔])\]|([☐☑✅]))\s*(.*)$/i;

  const pendingEntries: { stop: MemoRelayStop; ts: number }[] = [];
  const completedEntries: { stop: MemoRelayStop; ts: number }[] = [];
  const headerLines: string[] = [];
  let foundFirstChecklist = false;

  for (const line of lines) {
    const match = line.match(checklistLineRegex);
    if (match) {
      foundFirstChecklist = true;
      const bracketSymbol = match[1];
      const unicodeSymbol = match[2];
      const restText = match[3].trim();

      const isCompleted = bracketSymbol !== undefined
        ? ['x', '✓', '✔'].includes(bracketSymbol.toLowerCase())
        : (unicodeSymbol === '☑' || unicodeSymbol === '✅');

      const extracted = extractDateFromText(restText, resolvedAnchor);
      if (extracted) {
        const itemDt = new Date(extracted.year, extracted.month - 1, extracted.day);
        const stop: MemoRelayStop = {
          ymd: extracted.formattedYmd,
          shortDate: `${extracted.month}/${extracted.day}`,
          label: truncateRelayLabel(restText),
          completed: isCompleted,
        };
        if (isCompleted) {
          completedEntries.push({ stop, ts: itemDt.getTime() });
        } else {
          pendingEntries.push({ stop, ts: itemDt.getTime() });
        }
      }
    } else if (!foundFirstChecklist && line.trim()) {
      headerLines.push(line.trim());
    }
  }

  pendingEntries.sort((a, b) => a.ts - b.ts);
  completedEntries.sort((a, b) => a.ts - b.ts);

  const pendingStops = pendingEntries.map(e => e.stop);
  const completedStops = completedEntries.map(e => e.stop);

  let headerStop: MemoRelayStop | null = null;
  if (headerLines.length > 0) {
    const headerText = headerLines.join('\n');
    const headerExtracted = extractDateFromText(headerText, resolvedAnchor);
    if (headerExtracted) {
      const strippedHeader = headerLines[0].replace(/^[\[［【][^\]］】]+[\]］】]\s*/, '').trim();
      headerStop = {
        ymd: headerExtracted.formattedYmd,
        shortDate: `${headerExtracted.month}/${headerExtracted.day}`,
        label: truncateRelayLabel(strippedHeader, '主事件'),
        completed: false,
        isHeader: true,
      };
    }
  }

  const hasDatedChecklistItems = pendingStops.length > 0 || completedStops.length > 0;
  const uniqueStopDates = new Set<string>();
  for (const stop of pendingStops) uniqueStopDates.add(stop.ymd);
  for (const stop of completedStops) uniqueStopDates.add(stop.ymd);
  if (headerStop) uniqueStopDates.add(headerStop.ymd);
  const canRelay = hasDatedChecklistItems && uniqueStopDates.size >= 2;
  const nextStop = pendingStops[0] || headerStop || null;

  return {
    hasDatedChecklistItems,
    canRelay,
    pendingStops,
    completedStops,
    headerStop,
    nextStop,
    nextDateYmd: nextStop?.ymd ?? null,
  };
}

/**
 * 接力式推進提醒日計算：
 * 檢查記事中的子任務項目，找出未打勾項目中「最早要到期」的日期；
 * 若所有子項目皆已完成，則推進回主事件/標題日期；支援套用每站提前天數偏移量。
 *
 * @param noteText 記事內文
 * @param referenceDate 當前對比基準時間 (預設為當前系統時間)
 * @param anchorDate 記事記錄/建立日期 (相對詞推算錨點)
 * @param offsetDays 每站提前天數偏移量 (預設 0；例如 -1 表示提前 1 天)
 */
export function computeNextRelayReminderDate(
  noteText: string,
  referenceDate: Date = new Date(),
  anchorDate?: Date | string | null,
  offsetDays: number = 0
): string | null {
  const schedule = analyzeMemoRelaySchedule(noteText, referenceDate, anchorDate);
  if (!schedule.nextDateYmd) return null;

  const cleanOffset = offsetDays && Number.isFinite(offsetDays) ? Math.trunc(offsetDays) : 0;
  if (cleanOffset !== 0) {
    return offsetDateYmd(schedule.nextDateYmd, cleanOffset);
  }
  return schedule.nextDateYmd;
}

export interface SmartMemoRelaySuggestion {
  reason: 'earlier_subitem' | 'multi_stop';
  earliestPendingYmd: string;
  earliestPendingShortDate: string; // 如 "12/15"
  routePreview: string;             // 如 "12/15 → 5/28 → 6/7"（最多 3 站 + " → …"）
  stopCount: number;
}

/**
 * 智慧判斷生活記事是否應溫和引導使用者開啟「隨子項目日期自動接力」：
 * - 不打擾已開啟接力、已辦妥、協作看板、無待辦日期子項目或超過 30 天前的歷史紀錄
 * - card 場景：僅於未完成子項目早於目前固定提醒日時提示（高漏看風險）
 * - editor 場景：於上述早到期情境，或偵測到 2 站以上不同日期行程時即時提示
 */
export function getSmartMemoRelaySuggestion(params: {
  note?: string | null;
  reminderDate?: string | null;
  isRelayEnabled?: boolean;
  isCompleted?: boolean;
  isGroupOrder?: boolean;
  referenceDate?: Date;
  anchorDate?: Date | string | null;
  context: 'editor' | 'card';
}): SmartMemoRelaySuggestion | null {
  const {
    note,
    reminderDate,
    isRelayEnabled,
    isCompleted,
    isGroupOrder,
    referenceDate,
    anchorDate,
    context,
  } = params;

  if (!note || isRelayEnabled || isCompleted || isGroupOrder) {
    return null;
  }

  const refDate = referenceDate || new Date();
  const schedule = analyzeMemoRelaySchedule(note, refDate, anchorDate);
  if (!schedule.canRelay || schedule.pendingStops.length === 0) {
    return null;
  }

  const earliest = schedule.pendingStops[0];
  const ymdParts = earliest.ymd.split('-').map(Number);
  if (ymdParts.length === 3 && ymdParts.every(n => Number.isFinite(n))) {
    const [ey, em, ed] = ymdParts;
    const earliestLocal = new Date(ey, em - 1, ed);
    const refDayOnly = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
    const diffDays = Math.round((earliestLocal.getTime() - refDayOnly.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays < -30) {
      return null;
    }
  }

  const stopMap = new Map<string, MemoRelayStop>();
  for (const stop of schedule.pendingStops) {
    if (!stopMap.has(stop.ymd)) {
      stopMap.set(stop.ymd, stop);
    }
  }
  if (schedule.headerStop && !stopMap.has(schedule.headerStop.ymd)) {
    stopMap.set(schedule.headerStop.ymd, schedule.headerStop);
  }

  const uniqueStops = Array.from(stopMap.values()).sort((a, b) => a.ymd.localeCompare(b.ymd));
  const routePreview =
    uniqueStops.slice(0, 3).map(s => s.shortDate).join(' → ') +
    (uniqueStops.length > 3 ? ' → …' : '');

  const normalizedReminder = (reminderDate || '').trim();
  const hasValidReminder = /^\d{4}-\d{2}-\d{2}$/.test(normalizedReminder);
  const hasEarlierSubitem = Boolean(hasValidReminder && earliest.ymd < normalizedReminder);
  const isMultiStop = uniqueStops.length >= 2;

  if (context === 'card') {
    if (!hasEarlierSubitem) return null;
    return {
      reason: 'earlier_subitem',
      earliestPendingYmd: earliest.ymd,
      earliestPendingShortDate: earliest.shortDate,
      routePreview,
      stopCount: uniqueStops.length,
    };
  }

  if (hasEarlierSubitem) {
    return {
      reason: 'earlier_subitem',
      earliestPendingYmd: earliest.ymd,
      earliestPendingShortDate: earliest.shortDate,
      routePreview,
      stopCount: uniqueStops.length,
    };
  }

  if (isMultiStop) {
    return {
      reason: 'multi_stop',
      earliestPendingYmd: earliest.ymd,
      earliestPendingShortDate: earliest.shortDate,
      routePreview,
      stopCount: uniqueStops.length,
    };
  }

  return null;
}
