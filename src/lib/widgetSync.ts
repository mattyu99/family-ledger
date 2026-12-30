import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { Transaction, Ledger, PaymentAccount, LedgerTimetable } from '../types';
import { getLocalDateYmd, parseMemoNote, isMemoPinned, getEffectiveMemoReminderDate } from './memo';
import { getTransferFeeAmount } from './payment';
import { QUICK_ACTIONS_CONFIG, QuickActionKind } from './quickActions';
import { resolveFamilyMobileBarcodes } from './code39';
import { computeGroupOrderSummary, resolveNoticeAckStatus } from './groupOrder';
import {
  shouldShowTomorrowTimetable,
  getTargetDisplayDate,
  resolveDayScheduleSummary,
  formatLocalYmd,
} from './timetable';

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
  isImportantNotice?: boolean;
  isFamilyNotice?: boolean;
}

export interface WidgetScheduleItem {
  id: string;
  title: string;
  badgeText: string;
  isTomorrow: boolean;
  isHighlight?: boolean;
}

export interface WidgetStudentCard {
  memberId: string;
  memberName: string;
  timetableId?: string;
  timetableMode?: 'school' | 'schedule';
  headerTitle?: string;
  posterBtnLabel?: string;
  dayLabel: '今日' | '明日';
  line1: string;
  line2: string;
  line3: string;
  transitCardName?: string;
  transitCardBalance?: number;
  transitCardLow?: boolean;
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
  scheduleItems?: WidgetScheduleItem[];
  scheduleDayTag?: '今日' | '明日';
  studentCards?: WidgetStudentCard[];
}

/**
 * 精簡桌面小工具頂部帳本標籤名稱：
 * 移除括號補充說明（如 "(SWEETHOME)"）並限制長度，防止 Android RemoteViews 右側標籤過長將左側標題擠成直書多行
 */
export function formatWidgetLedgerName(rawName?: string | null): string {
  const cleaned = (rawName || '甜心小管家')
    .replace(/\s*[(\uff08].*?[)\uff09]\s*/g, '')
    .trim() || '甜心小管家';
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
  paymentAccounts: PaymentAccount[] = [],
  timetables: LedgerTimetable[] = []
): WidgetSnapshotData {
  const ledgerName = formatWidgetLedgerName(currentLedger?.name);
  const ledgerId = currentLedger?.id || '';
  const now = new Date();
  const todayYmd = getLocalDateYmd(now);

  // 1. 取得當月生活備忘與待辦（僅限未結算/未辦妥）
  const memberMap = new Map<string, string>();
  const normalizedProfiles = members.map((m: any) => {
    const id = m?.id || m?.user_id;
    const displayName = m?.display_name || m?.profile?.display_name || m?.custom_name || '';
    if (id && displayName) {
      memberMap.set(id, displayName);
    }
    return {
      ...m,
      id,
      display_name: displayName,
    };
  });
  const currentUserProfile = currentUserId
    ? normalizedProfiles.find((m: any) => m.id === currentUserId) || null
    : null;
  const knownMemberNames = normalizedProfiles
    .map((m: any) => (m.display_name || '').trim())
    .filter(Boolean);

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

  // 預先解析家庭留言資訊，供待辦清單置頂與學生小管家共用
  const noticeMetaByTxId = new Map<
    string,
    {
      isImportant: boolean;
      needsCurrentUserAck: boolean;
      senderName: string;
      bodySnippet: string;
      noticeInfo: NonNullable<ReturnType<typeof computeGroupOrderSummary>['noticeInfo']>;
    }
  >();
  activeMemos.forEach((item) => {
    const parsedNoticeMeta = parseMemoNote(item.note);
    const summary = computeGroupOrderSummary(
      item.note || '',
      item.merchant || parsedNoticeMeta.title || '',
      item.transacted_at,
      knownMemberNames
    );
    if (summary.mode === 'notice' && summary.noticeInfo) {
      const ackStatus = resolveNoticeAckStatus({
        tx: item,
        notice: summary.noticeInfo,
        members: normalizedProfiles as any,
        currentUser: currentUserProfile as any,
      });
      const firstLine = (summary.noticeInfo.bodyText || summary.storeName || '家庭留言')
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean)[0] || '家庭留言';
      noticeMetaByTxId.set(item.id, {
        isImportant: Boolean(summary.noticeInfo.isImportant),
        needsCurrentUserAck: ackStatus.needsCurrentUserAck,
        senderName: ackStatus.senderName,
        bodySnippet: firstLine.replace(/\s+/g, ' ').slice(0, 26),
        noticeInfo: summary.noticeInfo,
      });
    }
  });

  // 篩選與排序：
  // 1) 未簽收之重要家庭留言優先置頂（🚨 待簽收，守護家庭重要公告不漏看）
  // 2) 其餘項目解除與一般置頂的綁定，嚴格依照提醒到期日由近至遠排序（逾期與今日優先，無日期排後方）
  const sortedMemos = [...activeMemos].sort((a, b) => {
    const nA = noticeMetaByTxId.get(a.id);
    const nB = noticeMetaByTxId.get(b.id);
    const urgentNoticeA = Boolean(nA && nA.isImportant && nA.needsCurrentUserAck);
    const urgentNoticeB = Boolean(nB && nB.isImportant && nB.needsCurrentUserAck);
    if (urgentNoticeA !== urgentNoticeB) return urgentNoticeA ? -1 : 1;

    const rA = getEffectiveMemoReminderDate(a) || '';
    const rB = getEffectiveMemoReminderDate(b) || '';
    if (!rA && !rB) return (b.transacted_at || '').localeCompare(a.transacted_at || '');
    if (!rA) return 1;
    if (!rB) return -1;
    return rA.localeCompare(rB);
  });

  // 取前 4 筆待辦放入小工具快照
  const pendingMemos: WidgetPendingMemo[] = sortedMemos.slice(0, 4).map(item => {
    const noticeMeta = noticeMetaByTxId.get(item.id);
    if (noticeMeta) {
      const prefix = noticeMeta.isImportant ? '🚨 ' : '📢 ';
      const displayTitle = `${prefix}${noticeMeta.senderName}：${noticeMeta.bodySnippet}`;
      const badgeText = noticeMeta.needsCurrentUserAck
        ? '待簽收'
        : noticeMeta.isImportant
        ? '重要留言'
        : '留言';
      return {
        id: item.id,
        title: `${displayTitle}  (${badgeText})`,
        rawTitle: displayTitle,
        badgeText,
        content: noticeMeta.bodySnippet,
        reminderDate: getEffectiveMemoReminderDate(item) || undefined,
        isOverdue: false,
        assigneeName: undefined,
        isImportantNotice: noticeMeta.isImportant && noticeMeta.needsCurrentUserAck,
        isFamilyNotice: true,
      };
    }

    const isPinned = isMemoPinned(item);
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

  // 5. 萃取「📅 行程」分頁（整合今／明日課表必帶、放學接送與行事曆時間軸，最多 4 列）
  const activeTimetables = (timetables || []).filter((t) => t && !t.is_archived);
  const useTomorrow = activeTimetables.length > 0
    ? shouldShowTomorrowTimetable(activeTimetables, normalizedProfiles as any, currentUserProfile as any, now)
    : now.getHours() >= 20;
  const targetDate = getTargetDisplayDate(now, useTomorrow);
  const targetYmd = formatLocalYmd(targetDate);
  const scheduleDayTag: '今日' | '明日' = useTomorrow ? '明日' : '今日';

  const scheduleItems: WidgetScheduleItem[] = [];
  for (const tt of activeTimetables) {
    if (scheduleItems.length >= 4) break;
    const summary = resolveDayScheduleSummary(tt, targetDate, normalizedProfiles as any, currentUserId);
    const hasContent =
      summary.schoolClasses.length > 0 ||
      summary.events.length > 0 ||
      summary.bringReminders.length > 0 ||
      Boolean(summary.dismissalInfo.time);
    if (!hasContent) continue;

    const shortName = summary.memberName.replace(/\s*\(.*?\)\s*/g, '').trim() || summary.memberName;
    const parts: string[] = [];
    if (summary.bringReminders.length > 0) {
      parts.push(summary.bringReminders.slice(0, 2).join('·'));
    } else if (summary.events.length > 0) {
      const firstEv = summary.events[0];
      parts.push(`${firstEv.startTime ? `${firstEv.startTime}` : ''}${firstEv.title}`);
    } else if (summary.schoolClasses.length > 0) {
      parts.push(`${summary.schoolClasses.length}節課`);
    }
    if (summary.events.length > 0 && summary.events[0].pickupDisplayText) {
      const pickupClean = summary.events[0].pickupDisplayText.replace(/^[\u{1F300}-\u{1FAFF}\s]+/u, '').trim();
      if (pickupClean) parts.push(pickupClean);
    }

    const badgeText = summary.dismissalInfo.time
      ? `${scheduleDayTag} ${summary.dismissalInfo.time}`
      : scheduleDayTag;
    const itemIcon = tt.mode === 'schedule' ? '🗓️' : '🎒';
    const fallbackLabel = tt.mode === 'schedule' ? '今日排程' : '上學排程';
    scheduleItems.push({
      id: `tt-${tt.id}`,
      title: `${itemIcon} ${shortName} ${parts.join('｜') || fallbackLabel}`,
      badgeText,
      isTomorrow: useTomorrow,
      isHighlight: summary.events.some((e) => e.isPickupByCurrentUser),
    });
  }

  // 若不滿 4 列，補入目標日（今日或明日）的行事曆待辦提醒（無課表家庭也能看到實用日程）
  if (scheduleItems.length < 4) {
    const calendarCandidates = activeMemos
      .filter((item) => {
        if (noticeMetaByTxId.has(item.id)) return false;
        const rDate = getEffectiveMemoReminderDate(item);
        return Boolean(rDate && (rDate === todayYmd || rDate === targetYmd));
      })
      .sort((a, b) => (getEffectiveMemoReminderDate(a) || '').localeCompare(getEffectiveMemoReminderDate(b) || ''));

    for (const item of calendarCandidates) {
      if (scheduleItems.length >= 4) break;
      const rDate = getEffectiveMemoReminderDate(item) || '';
      const isItemTomorrow = rDate > todayYmd;
      const parsed = parseMemoNote(item.note);
      const rawTitle = (parsed.cleanContent || parsed.title || '行程提醒')
        .replace(/^[-*]\s*\[[ xX✓✔]?\]\s*/gm, '')
        .split('\n')[0]
        .trim();
      const shortTitle = parsed.rawTag ? `【${parsed.title}】${rawTitle === parsed.title ? '' : rawTitle}` : rawTitle;
      scheduleItems.push({
        id: `cal-${item.id}`,
        title: `📌 ${shortTitle || '行程提醒'}`,
        badgeText: isItemTomorrow ? '明日' : '今日',
        isTomorrow: isItemTomorrow,
      });
    }
  }

  // 6. 萃取「🎓 學生上學小管家」卡片（每位具啟用課表之成員一張；本人固定排第一位）
  const studentCards: WidgetStudentCard[] = [];
  const buildStudentCard = (memberId: string, tt?: LedgerTimetable): WidgetStudentCard => {
    const rawName = (memberMap.get(memberId) || '家庭成員').replace(/\s*\(.*?\)\s*/g, '').trim() || '學生';
    const transitCard = (paymentAccounts || []).find(
      (acc) => acc && acc.type === 'stored_value' && acc.user_id === memberId
    );
    const transitBalance = transitCard ? Math.round(Number(transitCard.balance) || 0) : undefined;
    const transitLow = typeof transitBalance === 'number' ? transitBalance < 100 : false;

    const timetableMode: 'school' | 'schedule' = tt?.mode === 'schedule' ? 'schedule' : 'school';
    const isScheduleMode = timetableMode === 'schedule';
    const headerTitle = tt
      ? isScheduleMode
        ? `🗓️ ${rawName} · ${scheduleDayTag}排程`
        : `🎒 ${rawName} · ${scheduleDayTag}上學`
      : `🗓️ ${rawName} · ${scheduleDayTag}日常`;
    const posterBtnLabel = isScheduleMode ? '📅 一頁排程' : '📅 一頁課表';

    let line1 = `☀️ ${scheduleDayTag}尚未建立課表`;
    let line2 = '🏡 點此進入課表排程新增';
    if (tt) {
      const summary = resolveDayScheduleSummary(tt, targetDate, normalizedProfiles as any, currentUserId);
      if (isScheduleMode) {
        if (summary.bringReminders.length > 0) {
          const bringText = summary.bringReminders.slice(0, 3).join(' · ');
          const hasLeadingEmoji = /^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(bringText);
          line1 = hasLeadingEmoji ? bringText : `🎒 ${bringText}`;
          if (summary.events.length > 0) {
            const ev = summary.events[0];
            const pickupClean = ev.pickupDisplayText
              ? ev.pickupDisplayText.replace(/^[\u{1F300}-\u{1FAFF}\s]+/u, '').trim()
              : '';
            line2 = `⏰ ${ev.startTime ? `${ev.startTime} ` : ''}${ev.title}${pickupClean ? `｜${pickupClean}` : ''}`;
          } else {
            line2 = `🏡 ${scheduleDayTag}無固定排程`;
          }
        } else if (summary.events.length > 0) {
          const ev0 = summary.events[0];
          line1 = `⏰ ${ev0.startTime ? `${ev0.startTime} ` : ''}${ev0.title}${ev0.location ? ` · ${ev0.location}` : ''}`;
          if (summary.events.length > 1) {
            const ev1 = summary.events[1];
            line2 = `🗓️ ${ev1.startTime ? `${ev1.startTime} ` : ''}${ev1.title}${ev1.location ? ` · ${ev1.location}` : ''}`;
          } else {
            line2 = `🏡 ${scheduleDayTag}共 1 項排程`;
          }
        } else {
          line1 = `☀️ ${scheduleDayTag}無固定排程`;
          line2 = '🏡 點此查看行事曆或新增排程';
        }
      } else {
        if (summary.bringReminders.length > 0) {
          const bringText = summary.bringReminders.slice(0, 3).join(' · ');
          const hasLeadingEmoji = /^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(bringText);
          line1 = hasLeadingEmoji ? bringText : `👕 ${bringText}`;
        } else if (summary.schoolClasses.length > 0) {
          const firstTwo = summary.schoolClasses.slice(0, 2).map((c) => c.cell.subject).join('、');
          line1 = `📚 ${summary.schoolClasses.length}節課 · ${firstTwo}`;
        } else {
          line1 = `☀️ ${scheduleDayTag}無正課安排`;
        }

        const line2Parts: string[] = [];
        if (summary.dismissalInfo.time) {
          line2Parts.push(`${summary.dismissalInfo.time}放學`);
        }
        if (summary.events.length > 0) {
          const ev = summary.events[0];
          const pickupClean = ev.pickupDisplayText
            ? ev.pickupDisplayText.replace(/^[\u{1F300}-\u{1FAFF}\s]+/u, '').trim()
            : '';
          const evText = `${ev.startTime ? `${ev.startTime} ` : ''}${ev.title}${pickupClean ? `｜${pickupClean}` : ''}`;
          line2Parts.push(evText);
        }
        line2 = line2Parts.length > 0 ? `⏰ ${line2Parts.join(' · ')}` : '🏡 無課後與接送排程';
      }
    }

    // 第 3 列優先：點名給該學生（或全體家人）之未簽收家庭留言 > 個人待辦 > 考試倒數
    let line3 = '';
    const memberNameLower = rawName.toLowerCase();
    for (const item of activeMemos) {
      const nMeta = noticeMetaByTxId.get(item.id);
      if (!nMeta) continue;
      if (item.paid_by === memberId || item.creator_id === memberId) continue;
      const isTargeted =
        nMeta.noticeInfo.isAllFamily ||
        nMeta.noticeInfo.targetNames.some((n) => n.trim().toLowerCase().includes(memberNameLower));
      if (!isTargeted) continue;
      const alreadyAcked = nMeta.noticeInfo.acknowledgedMembers.some((n) =>
        n.trim().toLowerCase().includes(memberNameLower)
      );
      if (!alreadyAcked) {
        line3 = `${nMeta.isImportant ? '🚨' : '📢'} ${nMeta.senderName}：${nMeta.bodySnippet}`;
        break;
      }
    }
    if (!line3) {
      const personalTodo = activeMemos.find(
        (m) => !noticeMetaByTxId.has(m.id) && m.reminder_target === 'personal' && m.paid_by === memberId
      );
      if (personalTodo) {
        const parsed = parseMemoNote(personalTodo.note);
        const snippet = (parsed.cleanContent || parsed.title || '待辦事項')
          .replace(/^[-*]\s*\[[ xX✓✔]?\]\s*/gm, '')
          .split('\n')[0]
          .trim();
        line3 = `📝 ${snippet.slice(0, 22)}`;
      }
    }
    if (!line3 && tt) {
      const summary = resolveDayScheduleSummary(tt, targetDate, normalizedProfiles as any, currentUserId);
      if (summary.nearestExam && summary.nearestExam.daysRemaining >= 0) {
        line3 = `🎯 距離${summary.nearestExam.title} ${summary.nearestExam.daysRemaining} 天`;
      }
    }
    if (!line3) {
      line3 = '✨ 目前無特別交代事項';
    }

    return {
      memberId,
      memberName: rawName,
      timetableId: tt?.id,
      timetableMode,
      headerTitle,
      posterBtnLabel,
      dayLabel: scheduleDayTag,
      line1,
      line2,
      line3,
      ...(transitCard
        ? {
            transitCardName: transitCard.name,
            transitCardBalance: transitBalance,
            transitCardLow: transitLow,
          }
        : {}),
    };
  };

  if (activeTimetables.length > 0) {
    const orderedTimetables = [...activeTimetables].sort((a, b) => {
      const aIsMe = currentUserId && a.member_id === currentUserId ? 0 : 1;
      const bIsMe = currentUserId && b.member_id === currentUserId ? 0 : 1;
      return aIsMe - bIsMe;
    });
    const seenMemberIds = new Set<string>();
    for (const tt of orderedTimetables) {
      if (!tt.member_id || seenMemberIds.has(tt.member_id)) continue;
      seenMemberIds.add(tt.member_id);
      studentCards.push(buildStudentCard(tt.member_id, tt));
    }
  } else if (currentUserId) {
    studentCards.push(buildStudentCard(currentUserId, undefined));
  }

  return {
    ledgerName,
    ledgerId,
    updatedAt: new Date().toISOString(),
    totalTransactionsCount: transactions.length,
    pendingMemos,
    pendingMemoCount: activeMemos.length,
    monthlyExpense,
    quickActions,
    scheduleItems,
    scheduleDayTag,
    studentCards,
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
  paymentAccounts: PaymentAccount[] = [],
  timetables: LedgerTimetable[] = []
): Promise<WidgetSnapshotData> {
  const snapshot = extractWidgetSnapshot(
    currentLedger,
    transactions,
    members,
    currentUserId,
    paymentAccounts,
    timetables
  );
  await saveWidgetSnapshot(snapshot);
  return snapshot;
}
