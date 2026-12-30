import * as QuickActions from 'expo-quick-actions';
import { Platform } from 'react-native';

export type QuickActionKind =
  | 'expense'
  | 'income'
  | 'scan'
  | 'memo'
  | 'todo'
  | 'barcode'
  | 'calendar'
  | 'timetable'
  | 'transit';

export interface QuickActionItemConfig {
  id: string;
  kind: QuickActionKind;
  title: string;
  subtitle: string;
  iconName?: string;
  iconIos: string;
  iconAndroid: string;
}

export const QUICK_ACTIONS_CONFIG: QuickActionItemConfig[] = [
  {
    id: 'quick_expense',
    kind: 'expense',
    title: '記支出',
    subtitle: '記錄日常花費與消費',
    iconName: 'compose',
    iconIos: 'symbol:cart.badge.minus',
    iconAndroid: 'shortcut_expense',
  },
  {
    id: 'quick_todo',
    kind: 'todo',
    title: '待辦清單',
    subtitle: '生活備忘與打勾辦妥',
    iconName: 'taskCompleted',
    iconIos: 'symbol:checkmark.circle.fill',
    iconAndroid: 'shortcut_todo',
  },
  {
    id: 'quick_memo',
    kind: 'memo',
    title: '隨手記事',
    subtitle: '備忘、開團與賣場採買',
    iconName: 'task',
    iconIos: 'symbol:checklist',
    iconAndroid: 'shortcut_memo',
  },
  {
    id: 'quick_scan',
    kind: 'scan',
    title: '掃描發票',
    subtitle: '相機拍照與 QR 碼辨識',
    iconName: 'capturePhoto',
    iconIos: 'symbol:qrcode.viewfinder',
    iconAndroid: 'shortcut_scan',
  },
];

/**
 * 依據不同作業系統轉換合適之圖示名稱
 */
const QUICK_ACTION_ITEMS: QuickActions.Action[] = QUICK_ACTIONS_CONFIG.map(item => ({
  id: item.id,
  title: item.title,
  subtitle: item.subtitle,
  icon: Platform.select({
    ios: item.iconIos || item.iconName,
    android: item.iconAndroid,
    default: undefined,
  }),
  params: {
    mode: item.kind,
    href: `familyledger://quick-action?mode=${item.kind}`,
  },
}));

/**
 * 初始化並向系統註冊手機桌面長按快捷動作 (3D Touch / Quick Actions)
 */
export async function setupQuickActions(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }

  try {
    if (typeof QuickActions?.isSupported !== 'function') return false;
    const supported = await QuickActions.isSupported();
    if (supported && typeof QuickActions?.setItems === 'function') {
      await QuickActions.setItems(QUICK_ACTION_ITEMS);
      return true;
    }
  } catch (err) {
    console.warn('[QuickActions] 註冊桌面快捷動作失敗:', err);
  }
  return false;
}

/**
 * 檢查目前裝置是否支援桌面快捷動作
 */
export async function isQuickActionSupported(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    if (typeof QuickActions?.isSupported !== 'function') return false;
    return await QuickActions.isSupported();
  } catch {
    return false;
  }
}

/**
 * 解析 QuickActions.Action 物件轉為內部 Action 類型
 */
export function parseQuickAction(action?: QuickActions.Action | null): QuickActionKind | null {
  if (!action) return null;
  const paramMode = action.params?.mode as string | undefined;
  if (paramMode === 'expense' || action.id === 'quick_expense') return 'expense';
  if (paramMode === 'income' || action.id === 'quick_income') return 'income';
  if (paramMode === 'scan' || action.id === 'quick_scan') return 'scan';
  if (paramMode === 'memo' || action.id === 'quick_memo') return 'memo';
  if (paramMode === 'todo' || action.id === 'quick_todo') return 'todo';
  if (paramMode === 'barcode' || action.id === 'quick_barcode') return 'barcode';
  if (paramMode === 'calendar' || action.id === 'quick_calendar') return 'calendar';
  if (paramMode === 'timetable' || paramMode === 'timetable_poster' || action.id === 'quick_timetable') return 'timetable';
  if (paramMode === 'transit' || action.id === 'quick_transit') return 'transit';
  return null;
}

/**
 * 解析外部 Deep Link URL（例如 familyledger://quick-action?mode=scan）
 */
export function parseQuickActionUrl(url?: string | null): QuickActionKind | null {
  if (!url || typeof url !== 'string') return null;
  try {
    const lower = url.toLowerCase();
    if (!lower.includes('quick-action') && !lower.includes('mode=') && !lower.includes('action=')) {
      return null;
    }
    if (lower.includes('mode=barcode') || lower.includes('action=barcode') || lower.includes('mode=carrier_barcode')) return 'barcode';
    if (lower.includes('mode=timetable') || lower.includes('action=timetable') || lower.includes('mode=timetable_poster')) return 'timetable';
    if (lower.includes('mode=calendar') || lower.includes('action=calendar')) return 'calendar';
    if (lower.includes('mode=transit') || lower.includes('action=transit') || lower.includes('mode=stored_value')) return 'transit';
    if (lower.includes('mode=todo') || lower.includes('action=todo') || lower.includes('mode=memo_todo') || lower.includes('mode=memo_list')) return 'todo';
    if (lower.includes('mode=scan') || lower.includes('action=scan')) return 'scan';
    if (lower.includes('mode=income') || lower.includes('action=income')) return 'income';
    if (lower.includes('mode=memo') || lower.includes('action=memo')) return 'memo';
    if (lower.includes('mode=expense') || lower.includes('action=expense')) return 'expense';
  } catch {}
  return null;
}

export const WIDGET_ACTION_TIMESTAMP_MAX_AGE_MS = 15000;

export interface ParsedQuickActionUrl {
  kind: QuickActionKind;
  timestampMs: number | null;
  rawUrl: string;
  memberId?: string;
}

export interface QuickActionDedupeState {
  lastHandledTimestampMs: number;
  lastSeenRawUrl: string | null;
  lastHandledKind: QuickActionKind | null;
  lastHandledAtMs: number;
}

export function createQuickActionDedupeState(): QuickActionDedupeState {
  return {
    lastHandledTimestampMs: 0,
    lastSeenRawUrl: null,
    lastHandledKind: null,
    lastHandledAtMs: 0,
  };
}

/**
 * 解析小工具 Deep Link URL 並萃取原生層附掛之唯一時間戳 `_wt`（毫秒）
 */
export function parseQuickActionUrlDetails(url?: string | null): ParsedQuickActionUrl | null {
  if (!url || typeof url !== 'string') return null;
  const kind = parseQuickActionUrl(url);
  if (!kind) return null;

  let timestampMs: number | null = null;
  const match = url.match(/(?:[?&#]|^)_wt=(\d{10,16})(?:[&#]|$)/i);
  if (match && match[1]) {
    const parsedTs = Number(match[1]);
    if (Number.isFinite(parsedTs) && parsedTs > 0) {
      timestampMs = parsedTs;
    }
  }

  let memberId: string | undefined;
  const memberMatch = url.match(/(?:[?&#]|^)memberId=([^&#]+)/i);
  if (memberMatch && memberMatch[1]) {
    try {
      const decodedMember = decodeURIComponent(memberMatch[1]).trim();
      if (decodedMember) memberId = decodedMember;
    } catch {
      const rawMember = memberMatch[1].trim();
      if (rawMember) memberId = rawMember;
    }
  }

  return {
    kind,
    timestampMs,
    rawUrl: url,
    ...(memberId ? { memberId } : {}),
  };
}

/**
 * 判斷該筆小工具 URL 是否應實際執行，避免背景補撿重複誤觸發舊 Intent
 */
export function shouldExecuteQuickActionFromUrl(
  parsed: ParsedQuickActionUrl,
  source: 'event' | 'initial' | 'resume_poll',
  state: QuickActionDedupeState,
  nowMs: number = Date.now(),
  maxAgeMs: number = WIDGET_ACTION_TIMESTAMP_MAX_AGE_MS
): boolean {
  if (parsed.timestampMs !== null) {
    if (parsed.timestampMs <= state.lastHandledTimestampMs) {
      return false;
    }
    if (source === 'resume_poll' && Math.abs(nowMs - parsed.timestampMs) > maxAgeMs) {
      return false;
    }
    return true;
  }

  // 舊版 APK 或 iOS 捷徑（不含 _wt 時間戳）
  if (source === 'resume_poll') {
    return Boolean(parsed.rawUrl && parsed.rawUrl !== state.lastSeenRawUrl);
  }
  if (source === 'initial') {
    if (
      state.lastSeenRawUrl === parsed.rawUrl &&
      state.lastHandledKind === parsed.kind &&
      nowMs - state.lastHandledAtMs < 1200
    ) {
      return false;
    }
  }
  return true;
}

/**
 * 記錄已消費的小工具 URL 狀態供後續去重與補撿判斷
 */
export function recordQuickActionHandled(
  state: QuickActionDedupeState,
  parsed: ParsedQuickActionUrl,
  nowMs: number = Date.now()
): void {
  if (parsed.timestampMs !== null && parsed.timestampMs > state.lastHandledTimestampMs) {
    state.lastHandledTimestampMs = parsed.timestampMs;
  }
  state.lastSeenRawUrl = parsed.rawUrl;
  state.lastHandledKind = parsed.kind;
  state.lastHandledAtMs = nowMs;
}

