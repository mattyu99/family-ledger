import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { Transaction, Ledger, PaymentAccount } from '../types';
import { getLocalDateYmd, decodeMemoMerchantTag, parseMemoNote, isMemoPinned, getEffectiveMemoReminderDate } from './memo';
import { getTransferFeeAmount } from './payment';
import { QUICK_ACTIONS_CONFIG, QuickActionKind } from './quickActions';
import { resolveFamilyMobileBarcodes } from './code39';

export const WIDGET_SNAPSHOT_STORAGE_KEY = '@family_ledger_widget_snapshot';

export interface WidgetPendingMemo {
  id: string;
  title: string;
  rawTitle?: string;
  badgeText?: string;
  content?: string;
  reminderDate?: string;
  isOverdue: boolean;
  assigneeName?: string;
  amount?: number;
}

export interface WidgetQuickActionItem {
  id: string;
  kind: QuickActionKind;
  title: string;
  subtitle: string;
  icon: string;
  deepLink: string;
}

export interface WidgetSnapshotData {
  ledgerName: string;
  ledgerId: string;
  updatedAt: string;
  totalTransactionsCount: number;
  pendingMemos: WidgetPendingMemo[];
  pendingMemoCount: number;
  monthlyExpense: number;
  quickActions: WidgetQuickActionItem[];
  mobileBarcode?: string;
  mobileBarcodeOwnerName?: string;
  mobileBarcodeLabel?: string;
  mobileBarcodeIsShared?: boolean;
  personalMobileBarcode?: string;
  personalMobileBarcodeOwnerName?: string;
  sharedMobileBarcode?: string;
  sharedMobileBarcodeOwnerName?: string;
}

/**
 * 精簡桌面小工具頂部帳本標籤名稱：
 * 移除括號補充說明（如 "(SWEETHOME)"）並限制長度，防止 Android RemoteViews 右側標籤過長將左側標題擠成直書多行
 */
export function formatWidgetLedgerName(rawName?: string | null): string {
  const cleaned = (rawName || '家庭記帳本')
    .replace(/\s*[(\uff08].*?[)\uff09]\s*/g, '')
    .trim() || '家庭記帳本';
  const chars = Array.from(cleaned);
  if (chars.length > 8) {
    return `${chars.slice(0, 8).join('')}…`;
  }
  return cleaned;
}

/**
 * 從當前帳本與明細中萃取小工具專用的輕量快照資料 (Snapshot)
 */
export function extractWidgetSnapshot(
  currentLedger?: Ledger | null,
  transactions: Transaction[] = [],
  members: any[] = [],
  currentUserId?: string,
  paymentAccounts: PaymentAccount[] = []
): WidgetSnapshotData {
  const ledgerName = formatWidgetLedgerName(currentLedger?.name);
  const ledgerId = currentLedger?.id || '';
  const todayYmd = getLocalDateYmd();

  // 1. 取得當月生活備忘與待辦（僅限未結算/未辦妥）
  const memberMap = new Map<string, string>();
  members.forEach((m: any) => {
    const id = m?.id || m?.user_id;
    const name = m?.display_name || m?.profile?.display_name;
    if (id && name) {
      memberMap.set(id, name);
    }
  });

  // 待辦分流與隱私純化：
  // 1. 全家待辦 (reminder_target !== 'personal')：全體家庭成員桌面皆可檢視
  // 2. 個人專屬待辦 (reminder_target === 'personal')：僅當前登入者本人之項目才顯示於本機小工具，其他家人的個人待辦予以隱藏，嚴格對齊訊息推播提醒
  const activeMemos = transactions.filter(t => {
    if (t.type !== 'memo' || t.is_settled) return false;
    if (t.reminder_target === 'personal' && currentUserId && t.paid_by && t.paid_by !== currentUserId) {
      return false;
    }
    return true;
  });

  // 篩選與排序：桌面小工具與置頂解除綁定，嚴格依照緊急程度排序（提醒到期日由近至遠、逾期與今日最優先，無設定日期之日常備忘排後方）
  const sortedMemos = [...activeMemos].sort((a, b) => {
    const rA = getEffectiveMemoReminderDate(a) || '';
    const rB = getEffectiveMemoReminderDate(b) || '';
    if (!rA && !rB) return (b.transacted_at || '').localeCompare(a.transacted_at || '');
    if (!rA) return 1;
    if (!rB) return -1;
    return rA.localeCompare(rB);
  });

  // 取前 4 筆待辦放入小工具快照
  const pendingMemos: WidgetPendingMemo[] = sortedMemos.slice(0, 4).map(item => {
    const isPinned = isMemoPinned(item);
    const decoded = decodeMemoMerchantTag(item.merchant);
    const parsed = parseMemoNote(item.note);
    const reminderDate = getEffectiveMemoReminderDate(item) || undefined;
    const isOverdue = Boolean(reminderDate && reminderDate < todayYmd);
    // 只有當備忘明確設定為「個人專屬待辦」(reminder_target === 'personal') 時，才標註責任人姓名；
    // 若為「全家待辦」(reminder_target !== 'personal') 則為全家人共同事項，不附掛建立人/記錄者姓名
    const isPersonal = item.reminder_target === 'personal';
    const assigneeName = isPersonal && item.paid_by ? memberMap.get(item.paid_by) : undefined;

    // 清理內文：剔除 Markdown 待辦清單方框符號（如 - [ ] / - [x] / * [ ]）並整理換行
    let cleanContent = (parsed.cleanContent || '')
      .replace(/^[-*]\s*\[[ xX✓✔]?\]\s*/gm, '')
      .trim();
    cleanContent = cleanContent
      .split('\n')
      .map(l => l.trim().replace(/^[-*]\s*\[[ xX✓✔]?\]\s*/, ''))
      .filter(Boolean)
      .join('、');

    let displayTitle = '';
    const hasExplicitTag = Boolean(parsed.rawTag);
    if (hasExplicitTag) {
      if (cleanContent && cleanContent !== parsed.title) {
        displayTitle = `【${parsed.title}】${cleanContent}`;
      } else {
        displayTitle = `【${parsed.title}】`;
      }
    } else if (cleanContent && cleanContent !== '(無內容)') {
      displayTitle = cleanContent;
    } else {
      displayTitle = parsed.title || item.note || '生活備忘';
    }

    if (isPinned && !displayTitle.startsWith('📌')) {
      displayTitle = `📌 ${displayTitle}`;
    }

    // 構造狀態與日期提示（如 "已逾期" 或 "11-09 · 智爸"）
    let badgeText = '';
    if (isOverdue) {
      badgeText = '已逾期';
    } else if (reminderDate) {
      badgeText = reminderDate.slice(5);
      if (assigneeName) badgeText += ` · ${assigneeName}`;
    } else {
      badgeText = '日常';
      if (assigneeName) badgeText += ` · ${assigneeName}`;
    }

    // 複合標題：若小工具為單行渲染 (如既有 APK)，將狀態無縫融入標題尾部
    const combinedTitle = badgeText ? `${displayTitle}  (${badgeText})` : displayTitle;

    return {
      id: item.id,
      title: combinedTitle,
      rawTitle: displayTitle,
      badgeText,
      content: cleanContent || undefined,
      reminderDate: reminderDate || undefined,
      isOverdue,
      assigneeName,
      amount: item.amount > 0 ? item.amount : undefined,
    };
  });

  // 2. 計算本月總支出 (當前月份)
  const currentMonthPrefix = todayYmd.slice(0, 7); // e.g. "2026-10"
  let monthlyExpense = 0;
  for (const t of transactions) {
    if ((t.transacted_at || '').startsWith(currentMonthPrefix)) {
      if (t.type === 'expense') {
        monthlyExpense += Number(t.amount) || 0;
      } else if (t.type === 'transfer') {
        const fee = getTransferFeeAmount(t);
        if (fee > 0) monthlyExpense += fee;
      }
    }
  }

  // 3. 快捷按鈕配置
  const quickActions: WidgetQuickActionItem[] = QUICK_ACTIONS_CONFIG.map(q => ({
    id: q.id,
    kind: q.kind,
    title: q.title,
    subtitle: q.subtitle,
    icon: q.kind === 'expense' ? '💸' : q.kind === 'income' ? '💰' : q.kind === 'scan' ? '📷' : q.kind === 'todo' ? '📋' : '📝',
    deepLink: `familyledger://quick-action?mode=${q.kind}`,
  }));

  // 4. 萃取目前成員優先出示之手機條碼載具（個人優先，未設則沿用全家共用）
  const barcodeRes = resolveFamilyMobileBarcodes(
    paymentAccounts,
    members,
    currentUserId,
    currentLedger?.id
  );
  const effBarcode = barcodeRes.effectiveEntry;
  const mobileBarcodeLabel = effBarcode
    ? barcodeRes.isUsingInheritedShared
      ? `🏠 共用${effBarcode.ownerName}載具`
      : effBarcode.isShared
      ? `⭐ ${effBarcode.ownerName}（全家共用）`
      : `👤 ${effBarcode.ownerName}的載具`
    : undefined;

  return {
    ledgerName,
    ledgerId,
    updatedAt: new Date().toISOString(),
    totalTransactionsCount: transactions.length,
    pendingMemos,
    pendingMemoCount: activeMemos.length,
    monthlyExpense,
    quickActions,
    ...(effBarcode
      ? {
          mobileBarcode: effBarcode.barcode,
          mobileBarcodeOwnerName: effBarcode.ownerName,
          mobileBarcodeLabel,
          mobileBarcodeIsShared: effBarcode.isShared,
        }
      : {}),
    ...(barcodeRes.currentUserEntry
      ? {
          personalMobileBarcode: barcodeRes.currentUserEntry.barcode,
          personalMobileBarcodeOwnerName: barcodeRes.currentUserEntry.ownerName,
        }
      : {}),
    ...(barcodeRes.sharedEntry
      ? {
          sharedMobileBarcode: barcodeRes.sharedEntry.barcode,
          sharedMobileBarcodeOwnerName: barcodeRes.sharedEntry.ownerName,
        }
      : {}),
  };
}

/**
 * 將小工具快照儲存至本機快取與原生共用空間
 */
export async function saveWidgetSnapshot(snapshot: WidgetSnapshotData): Promise<boolean> {
  try {
    const jsonStr = JSON.stringify(snapshot);
    await AsyncStorage.setItem(WIDGET_SNAPSHOT_STORAGE_KEY, jsonStr);

    // 若未來編譯原生 iOS / Android Widget 擴充套件，此處可透過原生橋接寫入 App Group 或 SharedPreferences
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      // 預留原生 WidgetCenter / AppWidgetManager 觸發勾點
    }
    return true;
  } catch (err) {
    console.warn('[WidgetSync] 儲存小工具快照失敗:', err);
    return false;
  }
}

/**
 * 讀取本機最新小工具快照資料
 */
export async function getWidgetSnapshot(): Promise<WidgetSnapshotData | null> {
  try {
    const raw = await AsyncStorage.getItem(WIDGET_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as WidgetSnapshotData;
  } catch (err) {
    console.warn('[WidgetSync] 讀取小工具快照失敗:', err);
    return null;
  }
}

/**
 * 一鍵同步小工具資料 (非同步背景執行，安全防崩潰)
 */
export async function syncWidgetData(
  currentLedger?: Ledger | null,
  transactions: Transaction[] = [],
  members: any[] = [],
  currentUserId?: string,
  paymentAccounts: PaymentAccount[] = []
): Promise<WidgetSnapshotData> {
  const snapshot = extractWidgetSnapshot(currentLedger, transactions, members, currentUserId, paymentAccounts);
  await saveWidgetSnapshot(snapshot);
  return snapshot;
}
