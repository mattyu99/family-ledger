/**
 * 本地日期基準工具（純 TypeScript，跨平台且便於單元測試）
 * 用於取代常駐元件內的 useMemo(() => new Date(), [])，確保跨過午夜後能依當下本地日期重新衍生基準物件。
 */

export interface RelativeDateAnchors {
  today: Date;
  tomorrow: Date;
  yesterday: Date;
  dayBeforeYesterday: Date;
  todayYmd: string;
  tomorrowYmd: string;
}

/**
 * 將 Date 物件格式化為本地 YYYY-MM-DD 字串
 */
export function formatLocalYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 將本地 YYYY-MM-DD 字串解析為本地午夜 Date 物件
 */
export function parseLocalYmd(ymd: string): Date {
  const parts = ymd.split('-');
  if (parts.length !== 3) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  return new Date(year, month - 1, day);
}

/**
 * 依據傳入的本地 YYYY-MM-DD 基準字串建立相對日期基準物件
 */
export function buildRelativeDateAnchors(ymd: string): RelativeDateAnchors {
  const base = parseLocalYmd(ymd);
  const year = base.getFullYear();
  const month = base.getMonth();
  const day = base.getDate();

  const today = new Date(year, month, day);
  const tomorrow = new Date(year, month, day + 1);
  const yesterday = new Date(year, month, day - 1);
  const dayBeforeYesterday = new Date(year, month, day - 2);

  return {
    today,
    tomorrow,
    yesterday,
    dayBeforeYesterday,
    todayYmd: formatLocalYmd(today),
    tomorrowYmd: formatLocalYmd(tomorrow),
  };
}
