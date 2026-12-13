import * as QuickActions from 'expo-quick-actions';
import { Platform } from 'react-native';

export type QuickActionKind = 'expense' | 'income' | 'scan' | 'memo' | 'todo' | 'barcode';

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
    if (lower.includes('mode=todo') || lower.includes('action=todo') || lower.includes('mode=memo_todo') || lower.includes('mode=memo_list')) return 'todo';
    if (lower.includes('mode=scan') || lower.includes('action=scan')) return 'scan';
    if (lower.includes('mode=income') || lower.includes('action=income')) return 'income';
    if (lower.includes('mode=memo') || lower.includes('action=memo')) return 'memo';
    if (lower.includes('mode=expense') || lower.includes('action=expense')) return 'expense';
  } catch {}
  return null;
}

