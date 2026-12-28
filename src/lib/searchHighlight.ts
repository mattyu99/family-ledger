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

/**
 * 針對單行長文字（如發票多品項備註或記事內文行）定位關鍵字所在片段：
 * - 命中索引 <= leadingChars：保留原字串
 * - 命中索引 > leadingChars：自關鍵字前 leadingChars 字元截取並加上「…」前綴，
 *   確保單行截斷（numberOfLines=1）下關鍵字保證位於可視範圍內。
 */
export function extractSingleLineMatchSnippet(
  text: string,
  query?: string,
  leadingChars = 8
): string | null {
  if (!text) return null;
  const trimmed = (query || '').trim();
  if (!trimmed) return null;

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const matchIdx = lowerText.indexOf(lowerQuery);
  if (matchIdx === -1) return null;

  if (matchIdx <= leadingChars) {
    return text;
  }

  const safeStart = Math.max(0, matchIdx - leadingChars);
  return `…${text.slice(safeStart)}`;
}

/**
 * 從生活記事原文中尋找首條命中搜尋關鍵字的乾淨片段（供精簡記事列第 2 行顯示）。
 * - 若標題已包含關鍵字則回傳 null，避免與第 1 行重複高亮。
 * - 自動剝除 [memo|...] / [remind:...] / UUID 與清單勾選方框前綴。
 */
export function extractMemoMatchSnippet(
  rawNote?: string,
  query?: string,
  excludeTitle?: string
): string | null {
  if (!rawNote) return null;
  const trimmed = (query || '').trim();
  if (!trimmed) return null;

  const lowerQuery = trimmed.toLowerCase();
  if (excludeTitle && excludeTitle.toLowerCase().includes(lowerQuery)) {
    return null;
  }

  const cleanedNote = stripMemoInternalTag(rawNote)
    .replace(UUID_BRACKET_REGEX, '')
    .replace(UUID_BARE_REGEX, '');

  const lines = cleanedNote.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine
      .replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX✓✔]\]|[☐☑✅])?\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!line) continue;
    const snippet = extractSingleLineMatchSnippet(line, trimmed, 8);
    if (snippet) {
      return `🔍 ${snippet}`;
    }
  }

  return null;
}
