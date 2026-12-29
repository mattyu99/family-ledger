import { Profile, Transaction } from '../types/database';
import {
  decodeMemoMerchantTag,
  getEffectiveMemoReminderDate,
  getLocalDateYmd,
  isMemoPinned,
  isMemoRelayEnabled,
  parseMemoChecklist,
  parseMemoNote,
} from './memo';
import {
  computeGroupOrderSummary,
  getCollaborativeBoardUiMeta,
  isScholarshipBountyMemo,
  resolveNoticeAckStatus,
} from './groupOrder';
import { isPdfReceipt } from './receiptStorage';
import { extractMemoMatchSnippet } from './searchHighlight';

export type CompactMemoBadgeTone =
  | 'completed'
  | 'overdue'
  | 'today'
  | 'urgent'
  | 'upcoming'
  | 'pinned'
  | 'collab';

export interface CompactMemoStatusBadge {
  label: string;
  tone: CompactMemoBadgeTone;
}

export interface CompactMemoDisplayData {
  icon: string;
  title: string;
  statusBadge?: CompactMemoStatusBadge;
  subtitle: string;
  ownerLabel: string;
  isCompleted: boolean;
  isPinned: boolean;
  isCollab: boolean;
}

const VALID_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const GENERIC_BOARD_STORE_NAMES = new Set([
  '點餐店家',
  '採買賣場',
  '網購包裹',
  '家庭任務',
  '家庭決策',
  '家庭留言',
]);

const GENERIC_COLLAB_TITLES = new Set([
  '點餐開團',
  '家庭投票',
  '投票看板',
  '採買清單',
  '賣場採買',
  '網購湊單',
  '網購包裹',
  '家事懸賞',
  '任務獎勵',
  '家庭留言',
  '重要留言',
  '家庭公告',
  '生活記事',
]);

const COLLAB_MODE_BADGE_LABELS: Record<string, string> = {
  food: '開團中',
  vote: '投票中',
  grocery: '採買中',
  parcel: '湊單中',
  chore: '懸賞中',
  notice: '留言中',
};

function stripMemberParen(rawName?: string | null): string {
  const safe = (rawName || '成員').trim() || '成員';
  return safe.replace(/\s*\(.*?\)\s*/g, '').trim() || safe;
}

function getProfileShortDisplay(profile?: Profile | null): { avatar: string; name: string } {
  const avatar = (profile?.custom_avatar || profile?.avatar_url || '👤').trim() || '👤';
  const name = stripMemberParen(profile?.custom_name || profile?.display_name || '成員');
  return { avatar, name };
}

function sanitizeDisplayText(text: string): string {
  return text
    .replace(/\[[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\]/gi, '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
    .replace(/[\[［【]\s*(?:memo|remind:)[^\]］】]*[\]］】]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isChecklistOrVoteLine(rawLine: string): boolean {
  const t = rawLine.trim();
  if (!t) return true;
  if (/^(?:[-*•]\s*)?(?:\[[ xX✓✔]\]|[☐☑✅])/.test(t)) return true;
  if (/^(?:【?投票】?|選項\s*\d+)/.test(t)) return true;
  return false;
}

function extractFirstReadableLine(text?: string, skipChecklist = false): string {
  if (!text) return '';
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    if (skipChecklist && isChecklistOrVoteLine(rawLine)) continue;
    const cleaned = sanitizeDisplayText(
      rawLine
        .replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX✓✔]\]|[☐☑✅])?\s*/, '')
        .replace(/^\s*(?:截單|截止)[：:]\s*.+$/, '')
    );
    if (cleaned) return cleaned;
  }
  return '';
}

function diffYmdDays(targetYmd: string, todayYmd: string): number {
  const target = new Date(`${targetYmd}T00:00:00`);
  const today = new Date(`${todayYmd}T00:00:00`);
  if (isNaN(target.getTime()) || isNaN(today.getTime())) return 0;
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

/**
 * 將生活記事交易資料轉換為明細頁「📌 置頂與進行中看板」與「按日精簡記事列」共用之 1～2 行摘要模型。
 * 保證完全剝除系統中繼標籤（[memo|...]、[remind:...]、UUID）。
 */
export function buildCompactMemoDisplayData(params: {
  item: Transaction;
  payer?: Profile | null;
  completer?: Profile | null;
  linkedTargetsCount?: number;
  knownMemberNames?: string[];
  todayYmd?: string;
  searchQuery?: string;
  currentUser?: Profile | null;
  members?: Profile[];
  context: 'pinned_board' | 'daily_list';
}): CompactMemoDisplayData {
  const {
    item,
    payer,
    completer,
    linkedTargetsCount = 0,
    knownMemberNames = [],
    searchQuery,
    currentUser,
    members = [],
    context,
  } = params;

  const todayYmd = params.todayYmd || getLocalDateYmd();
  const isCompleted = Boolean(item.is_settled);
  const isPinned = isMemoPinned(item);

  const parsed = parseMemoNote(item.note, item.category?.name, item.category?.icon);
  const checklistData = parseMemoChecklist(parsed.cleanContent);
  const effDate = getEffectiveMemoReminderDate(item);
  const groupOrderSummary = computeGroupOrderSummary(
    item.note || '',
    parsed.title,
    effDate || item.transacted_at || item.created_at,
    knownMemberNames
  );
  const isCollab = Boolean(groupOrderSummary.isGroupOrder && !isCompleted);
  const isScholarshipBounty =
    isCollab &&
    groupOrderSummary.mode === 'chore' &&
    isScholarshipBountyMemo(parsed.title, item.note || '');
  const boardUi = getCollaborativeBoardUiMeta(groupOrderSummary, {
    isScholarship: isScholarshipBounty,
  });

  // 圖示
  const icon = isCompleted ? '✓' : isCollab ? boardUi.icon : parsed.icon || '📌';

  // 標題（單行核心摘要）
  const parsedTitleClean = sanitizeDisplayText(parsed.title || '');
  let title = '';
  if (isCollab) {
    const storeName = sanitizeDisplayText(groupOrderSummary.storeName || '');
    const hasSpecificStore = Boolean(storeName && !GENERIC_BOARD_STORE_NAMES.has(storeName));
    if (hasSpecificStore) {
      title = storeName;
    } else if (parsedTitleClean && !GENERIC_COLLAB_TITLES.has(parsedTitleClean)) {
      title = parsedTitleClean;
    } else {
      const firstBodyLine = extractFirstReadableLine(parsed.cleanContent, true);
      title = firstBodyLine || parsedTitleClean || '家庭協作活動';
    }
  } else {
    const firstBodyLine = extractFirstReadableLine(parsed.cleanContent, false);
    title = firstBodyLine || parsedTitleClean || '生活記事';
  }

  // 右側單一狀態膠囊（依急迫度擇一）
  let statusBadge: CompactMemoStatusBadge | undefined;
  const decoded = decodeMemoMerchantTag(item.merchant);
  const hasValidEffDate = Boolean(effDate && VALID_YMD_REGEX.test(effDate));

  if (isCompleted) {
    statusBadge = { label: '✓ 已辦妥', tone: 'completed' };
  } else if (
    isCollab &&
    groupOrderSummary.deadlineInfo?.hasDeadline &&
    groupOrderSummary.deadlineInfo.badgeColorType !== 'expired' &&
    groupOrderSummary.deadlineInfo.badgeText
  ) {
    statusBadge = {
      label: sanitizeDisplayText(groupOrderSummary.deadlineInfo.badgeText),
      tone: groupOrderSummary.deadlineInfo.badgeColorType === 'urgent' ? 'urgent' : 'collab',
    };
  } else if (isCollab && groupOrderSummary.mode === 'notice' && groupOrderSummary.noticeInfo) {
    const noticeInfo = groupOrderSummary.noticeInfo;
    if (members.length > 0) {
      const ackStatus = resolveNoticeAckStatus({
        tx: item,
        notice: noticeInfo,
        members,
        currentUser,
      });
      if (ackStatus.needsCurrentUserAck) {
        statusBadge = {
          label: noticeInfo.isImportant ? '🚨 待確認' : '👌 待確認',
          tone: noticeInfo.isImportant ? 'urgent' : 'today',
        };
      } else if (ackStatus.isAllTargetAcked) {
        statusBadge = { label: '✅ 全員收到', tone: 'completed' };
      } else {
        statusBadge = {
          label: noticeInfo.isImportant ? '🚨 重要' : '留言中',
          tone: noticeInfo.isImportant ? 'urgent' : 'collab',
        };
      }
    } else {
      statusBadge = {
        label: noticeInfo.isImportant ? '🚨 重要' : '留言中',
        tone: noticeInfo.isImportant ? 'urgent' : 'collab',
      };
    }
  } else if (isCollab) {
    statusBadge = {
      label: COLLAB_MODE_BADGE_LABELS[groupOrderSummary.mode] || '進行中',
      tone: 'collab',
    };
  } else if (hasValidEffDate && effDate) {
    const diffDays = diffYmdDays(effDate, todayYmd);
    if (diffDays < 0) {
      statusBadge = { label: `逾期 ${Math.abs(diffDays)} 天`, tone: 'overdue' };
    } else if (diffDays === 0) {
      statusBadge = { label: '今天到期', tone: 'today' };
    } else if (diffDays === 1) {
      statusBadge = { label: '明天到期', tone: 'upcoming' };
    } else if (diffDays <= 7) {
      statusBadge = { label: `${diffDays}天後`, tone: 'upcoming' };
    } else {
      const m = Number(effDate.slice(5, 7));
      const d = Number(effDate.slice(8, 10));
      statusBadge = { label: `${m}/${d}`, tone: 'upcoming' };
    }
  } else if (isPinned) {
    statusBadge = { label: '📌 置頂', tone: 'pinned' };
  }

  // 第 2 行左側副資訊（限精簡 1～2 段）
  const subtitleParts: string[] = [];
  if (isCollab) {
    if (groupOrderSummary.mode === 'notice' && groupOrderSummary.noticeInfo && members.length > 0) {
      const noticeInfo = groupOrderSummary.noticeInfo;
      const ackStatus = resolveNoticeAckStatus({
        tx: item,
        notice: noticeInfo,
        members,
        currentUser,
      });
      const targetPart =
        !noticeInfo.isAllFamily && noticeInfo.targetNames.length > 0
          ? `🎯 給 ${noticeInfo.targetNames.join('、')}`
          : '🌐 全體家人';
      const ackPart =
        ackStatus.requiredMembers.length > 0
          ? `👌 ${ackStatus.ackedRequiredMembers.length}/${ackStatus.requiredMembers.length} 已收到`
          : ackStatus.allAckedMembers.length > 0
          ? `👌 ${ackStatus.allAckedMembers.length} 人已收到`
          : '尚無人確認';
      const replyPart = noticeInfo.replies.length > 0 ? ` · 💬 ${noticeInfo.replies.length}` : '';
      subtitleParts.push(`${targetPart} · ${ackPart}${replyPart}`);
    } else {
      let collabSummary = sanitizeDisplayText(boardUi.summaryText);
      if (title && collabSummary.startsWith(`${title} · `)) {
        collabSummary = collabSummary.slice(`${title} · `.length).trim();
      }
      subtitleParts.push(collabSummary);
    }
  } else {
    if (checklistData.isChecklist && checklistData.totalCount > 0) {
      subtitleParts.push(`☑️ ${checklistData.completedCount}/${checklistData.totalCount} 項`);
    }
    if (linkedTargetsCount > 0) {
      subtitleParts.push('🔗 連動交易');
    }
    if (item.image_url) {
      subtitleParts.push(isPdfReceipt(item.image_url) ? '📄 PDF' : '📷 憑證');
    }
    const cal = item.reminder_calendar || decoded.reminderCalendar;
    const rep = item.reminder_repeat || decoded.reminderRepeat;
    if (isMemoRelayEnabled(item)) {
      subtitleParts.push('🔁 接力');
    } else if (rep && rep !== 'once') {
      subtitleParts.push('🔁 週期');
    } else if (cal === 'lunar' && hasValidEffDate) {
      subtitleParts.push('🌙 農曆');
    }
  }

  let subtitle = subtitleParts.slice(0, 2).join(' · ');
  if (!subtitle) {
    if (parsedTitleClean && parsedTitleClean !== title) {
      subtitle = parsedTitleClean;
    } else {
      subtitle = '生活記事';
    }
  }

  // 若處於搜尋模式且關鍵字位於長標題後半段、內文／子清單或分類中，自動以命中片段覆寫副訊
  const matchSnippet = extractMemoMatchSnippet(item.note, searchQuery, title, {
    titleMaxVisibleUnits: 6,
    leadingUnits: 5,
    currentSubtitle: subtitle,
    fallbackLabels: [parsedTitleClean, item.category?.name],
  });
  if (matchSnippet) {
    subtitle = matchSnippet;
  }

  // 第 2 行右側極簡歸屬標籤
  const isPersonal = item.reminder_target === 'personal' || decoded.reminderTarget === 'personal';
  let ownerLabel = '🌐 全家';
  if (isPersonal) {
    ownerLabel = '👤 個人';
  } else if (context === 'pinned_board') {
    if (groupOrderSummary.mode === 'notice' && payer) {
      const p = getProfileShortDisplay(payer);
      ownerLabel = `${p.avatar} ${p.name}`;
    } else if (isCollab || !payer) {
      ownerLabel = '🌐 全家';
    } else {
      const p = getProfileShortDisplay(payer);
      ownerLabel = `${p.avatar} ${p.name}`;
    }
  } else {
    const p = payer ? getProfileShortDisplay(payer) : null;
    if (isCompleted && completer && (!payer || completer.id !== payer.id)) {
      const c = getProfileShortDisplay(completer);
      ownerLabel = `${c.avatar} ${c.name} 辦妥`;
    } else if (p) {
      ownerLabel = `${p.avatar} ${p.name}`;
    }
  }

  return {
    icon,
    title,
    statusBadge,
    subtitle,
    ownerLabel,
    isCompleted,
    isPinned,
    isCollab,
  };
}
