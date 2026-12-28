import { stripMemoInternalTag } from './memo';

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

const UUID_BRACKET_REGEX =
  /\[[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\]/gi;
const UUID_BARE_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 依搜尋關鍵字將文字切分為高亮與一般片段（不分大小寫、安全跳脫正則字元）。
 */
export function splitTextByHighlight(text: string, query?: string): HighlightSegment[] {
  if (!text) return [];
  const trimmed = (query || '').trim();
  if (!trimmed) {
    return [{ text, matched: false }];
  }

  const pattern = new RegExp(`(${escapeRegExp(trimmed)})`, 'gi');
  const rawParts = text.split(pattern);
  const lowerQuery = trimmed.toLowerCase();

  const segments: HighlightSegment[] = [];
  for (const part of rawParts) {
    if (!part) continue;
    segments.push({
      text: part,
      matched: part.toLowerCase() === lowerQuery,
    });
  }

  return segments.length > 0 ? segments : [{ text, matched: false }];
}

const LEADING_TOPIC_TAG_REGEX = /^[\[［【][^\]］】]{1,20}[\]］】]\s*/;

function getCodeUnitWidth(text: string, index: number, isSurrogatePair: boolean): number {
  if (isSurrogatePair) return 1.1;
  const ch = text[index];
  if (/\s/.test(ch)) return 0.35;
  const code = text.charCodeAt(index);
  return code <= 0x7f ? 0.55 : 1;
}

/**
 * 估算字串從開頭至 endIndex（不含）的視覺字元寬度：
 * 全形／中文 = 1、UTF-16 surrogate pair（如 Emoji）= 1.1、空白／tab = 0.35、ASCII 半形 = 0.55。
 */
function measureVisualUnitsUpTo(text: string, endIndex: number): number {
  const limit = Math.min(Math.max(0, endIndex), text.length);
  let units = 0;
  for (let i = 0; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
    const isSurrogatePair =
      code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
    units += getCodeUnitWidth(text, i, isSurrogatePair);
    if (isSurrogatePair) {
      i += 1;
    }
  }
  return units;
}

/**
 * 判斷搜尋關鍵字首次命中的「完整區段」是否安全落在單行截斷可視範圍內。
 */
export function isMatchLikelyVisibleInSingleLine(
  text?: string,
  query?: string,
  maxVisibleUnits = 6
): boolean {
  if (!text) return false;
  const trimmed = (query || '').trim();
  if (!trimmed) return false;

  const matchIdx = text.toLowerCase().indexOf(trimmed.toLowerCase());
  if (matchIdx === -1) return false;

  const endUnits = measureVisualUnitsUpTo(text, matchIdx + trimmed.length);
  return endUnits <= maxVisibleUnits;
}

/**
 * 針對單行長文字（如發票多品項備註、長標題或記事內文行）定位關鍵字所在片段：
 * - 命中位置前方的視覺寬度 <= leadingUnits：保留原字串
 * - 超過 leadingUnits：依視覺寬度自關鍵字往前截取並加上「…」前綴（保護 Emoji 不被切半），
 *   確保單行截斷（numberOfLines=1）下關鍵字保證位於可視範圍內。
 */
export function extractSingleLineMatchSnippet(
  text: string,
  query?: string,
  leadingUnits = 8
): string | null {
  if (!text) return null;
  const trimmed = (query || '').trim();
  if (!trimmed) return null;

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const matchIdx = lowerText.indexOf(lowerQuery);
  if (matchIdx === -1) return null;

  if (measureVisualUnitsUpTo(text, matchIdx) <= leadingUnits) {
    return text;
  }

  let safeStart = matchIdx;
  let acc = 0;
  while (safeStart > 0 && acc < leadingUnits) {
    let stepStart = safeStart - 1;
    let isPair = false;
    const code = text.charCodeAt(stepStart);
    if (code >= 0xdc00 && code <= 0xdfff && stepStart - 1 >= 0) {
      const prev = text.charCodeAt(stepStart - 1);
      if (prev >= 0xd800 && prev <= 0xdbff) {
        stepStart -= 1;
        isPair = true;
      }
    }
    const unit = getCodeUnitWidth(text, stepStart, isPair);
    if (acc + unit > leadingUnits + 1e-6 && safeStart < matchIdx) {
      break;
    }
    acc += unit;
    safeStart = stepStart;
  }

  return safeStart > 0 ? `…${text.slice(safeStart)}` : text;
}

export interface ExtractMemoMatchSnippetOptions {
  /** 第 1 行標題前段的安全可視視覺寬度（預設 6） */
  titleMaxVisibleUnits?: number;
  /** 第 2 行定位片段於關鍵字前保留的視覺寬度（預設 5） */
  leadingUnits?: number;
  /** 原文未命中時的替代檢查標籤（例如解析標題、分類名） */
  fallbackLabels?: (string | undefined | null)[];
  /** 目前副標題文字，若本身已於可視前段命中關鍵字則不覆寫 */
  currentSubtitle?: string;
}

/**
 * 從生活記事原文中尋找首條命中搜尋關鍵字的乾淨片段（供精簡記事列第 2 行顯示）。
 * - 若關鍵字已安全落在標題前段可視範圍內則回傳 null，避免與第 1 行重複高亮。
 * - 若關鍵字落在長標題後半段（單行截斷風險區），仍會回傳第 2 行「🔍 …命中片段」。
 * - 自動剝除 [memo|...] / [remind:...] / UUID、清單勾選方框與行首單一主題標籤。
 */
export function extractMemoMatchSnippet(
  rawNote?: string,
  query?: string,
  excludeTitle?: string,
  options?: ExtractMemoMatchSnippetOptions
): string | null {
  const trimmed = (query || '').trim();
  if (!trimmed) return null;

  const titleMaxVisibleUnits = options?.titleMaxVisibleUnits ?? 6;
  const leadingUnits = options?.leadingUnits ?? 5;

  if (
    excludeTitle &&
    isMatchLikelyVisibleInSingleLine(excludeTitle, trimmed, titleMaxVisibleUnits)
  ) {
    return null;
  }

  if (rawNote) {
    const cleanedNote = stripMemoInternalTag(rawNote)
      .replace(UUID_BRACKET_REGEX, '')
      .replace(UUID_BARE_REGEX, '');

    const lines = cleanedNote.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine
        .replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX✓✔]\]|[☐☑✅])?\s*/, '')
        .replace(LEADING_TOPIC_TAG_REGEX, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!line) continue;
      const snippet = extractSingleLineMatchSnippet(line, trimmed, leadingUnits);
      if (snippet) {
        return `🔍 ${snippet}`;
      }
    }
  }

  if (excludeTitle) {
    const titleSnippet = extractSingleLineMatchSnippet(
      excludeTitle.replace(/\s+/g, ' ').trim(),
      trimmed,
      leadingUnits
    );
    if (titleSnippet) {
      return `🔍 ${titleSnippet}`;
    }
  }

  const lowerQuery = trimmed.toLowerCase();
  if (
    options?.currentSubtitle &&
    options.currentSubtitle.toLowerCase().includes(lowerQuery) &&
    isMatchLikelyVisibleInSingleLine(options.currentSubtitle, trimmed, 7)
  ) {
    return null;
  }

  if (options?.fallbackLabels?.length) {
    for (const rawLabel of options.fallbackLabels) {
      const label = (rawLabel || '').replace(/\s+/g, ' ').trim();
      if (!label) continue;
      const labelSnippet = extractSingleLineMatchSnippet(label, trimmed, leadingUnits);
      if (labelSnippet) {
        return `🔍 ${labelSnippet}`;
      }
    }
  }

  return null;
}

