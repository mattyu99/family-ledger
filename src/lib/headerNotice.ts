import { Profile, Transaction } from '../types/database';
import { RollingBillDueInfo } from './recurring';
import {
  getEffectiveMemoReminderDate,
  getLocalDateYmd,
  getRollingMemoDueInfo,
  isValidMerchantName,
  parseMemoNote,
} from './memo';
import { computeGroupOrderSummary, isGroupOrderMemo } from './groupOrder';

export interface HeaderNoticeInput {
  transactions: Transaction[];
  pendingMemos: Transaction[];
  pendingBills: RollingBillDueInfo[];
  filterMemberId: string;
  currentUser?: Profile | null;
  members: Profile[];
  isPrivacyMaskActive?: boolean;
  now?: Date;
}

export interface HeaderNoticeInfo {
  hasPendingBills: boolean;
  billTitle: string;
  isMe: boolean;
  hasMemoNotice: boolean;
  hasInteractiveOrder: boolean;
  urgentTodoCount: number;
  memoTitle: string;
  chipIcon: string;
  isUrgentMemo: boolean;
  isSingleBillRow: boolean;
  isSingleMemoRow: boolean;
  billSingleTitle: string;
  billTrailingBadge: string | null;
  memoSingleTitle: string;
  memoTrailingBadge: string | null;
  billFullTitle: string;
  billFullSubtext: string | null;
  billFullBadge: string | null;
  memoFullTitle: string;
  memoFullSubtext: string | null;
  memoFullBadge: string | null;
}

const GENERIC_MEMO_TITLES = new Set(['生活記事', '一般記事', '備忘', '記事']);

/**
 * 從生活記事萃取出乾淨、適合單行展示的標題或首行摘要
 */
export function extractMemoPreviewText(tx: Transaction): string {
  const parsed = parseMemoNote(tx.note, tx.category?.name, tx.category?.icon);
  const parsedTitle = (parsed.title || '').trim();

  if (parsedTitle && !GENERIC_MEMO_TITLES.has(parsedTitle)) {
    return parsedTitle;
  }

  const lines = (parsed.cleanContent || '')
    .split('\n')
    .map((line) =>
      line
        .replace(/[\[［【]\s*(?:memo|remind:|done:|merchant:|id:|linked:)[^\]］】]*[\]］】]/gi, '')
        .replace(/[\[［【]\s*辦妥\s*[\]］】]/g, '')
        .replace(/^[-*•·]?\s*\[(?:[ xX✓✔vV]?)\]\s*/, '')
        .replace(/^[-*•·]\s+/, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((line) => line.length > 0 && line !== '(無內容)');

  if (lines.length > 0) {
    return lines[0];
  }

  if (isValidMerchantName(tx.merchant)) {
    return tx.merchant!.trim();
  }

  return '生活記事';
}

function getLocalYmdWithOffset(baseDate: Date, offsetDays: number): string {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offsetDays);
  return getLocalDateYmd(d);
}

/**
 * 計算首頁「智慧雙提醒列」的顯示狀態與文案：
 * - 雙邊同時有事：保持極簡文案與 null 尾標，避免半寬空間擠壓截字
 * - 單邊獨佔整行：展開最急帳單／待辦／協作摘要，並提供右側尾標膠囊
 */
export function buildHeaderNoticeInfo(input: HeaderNoticeInput): HeaderNoticeInfo {
  const {
    transactions,
    pendingMemos,
    pendingBills,
    filterMemberId,
    currentUser,
    members,
    isPrivacyMaskActive = false,
    now = new Date(),
  } = input;

  const nowYmd = getLocalDateYmd(now);
  const max7DaysYmd = getLocalYmdWithOffset(now, 7);

  const upcoming7DaysMemos = transactions
    .filter((t) => {
      if (t.type !== 'memo' || t.is_settled) return false;
      const effDate = getEffectiveMemoReminderDate(t);
      return !!effDate && effDate > nowYmd && effDate <= max7DaysYmd;
    })
    .sort((a, b) =>
      (getEffectiveMemoReminderDate(a) || '').localeCompare(getEffectiveMemoReminderDate(b) || '')
    );

  const hasPendingBills = pendingBills.length > 0;
  const isMe =
    filterMemberId === currentUser?.id ||
    (!!currentUser?.display_name &&
      members.find((m) => m.id === filterMemberId)?.display_name === currentUser.display_name);

  const billTitle = `待繳帳單 (${pendingBills.length})`;

  const hasOverdueMemo = pendingMemos.some((t) => {
    const effDate = getEffectiveMemoReminderDate(t);
    return !!effDate && effDate < nowYmd;
  });
  const hasTodayMemo = pendingMemos.some((t) => getEffectiveMemoReminderDate(t) === nowYmd);

  const activeInteractiveMemos = transactions.filter((t) => {
    if (t.type !== 'memo' || t.is_settled) return false;
    const parsed = parseMemoNote(t.note, t.category?.name, t.category?.icon);
    return isGroupOrderMemo(parsed.title || t.category?.name, t.note);
  });
  const hasInteractiveOrder = activeInteractiveMemos.length > 0;

  let interactiveIcon = '🧋';
  let interactiveLabel = '點餐開團中';
  let topOrder: Transaction | null = null;
  let topOrderSummary: ReturnType<typeof computeGroupOrderSummary> | null = null;

  if (hasInteractiveOrder) {
    topOrder = activeInteractiveMemos[0];
    const topOrderParsed = parseMemoNote(topOrder.note, topOrder.category?.name, topOrder.category?.icon);
    const summary = computeGroupOrderSummary(
      topOrder.note || '',
      topOrderParsed.title || topOrder.category?.name,
      topOrder.transacted_at || topOrder.created_at
    );
    topOrderSummary = summary;

    if (summary.mode === 'vote') {
      interactiveIcon = '🗳️';
      interactiveLabel = `投票中 (${summary.totalVotes || 0}票)`;
    } else if (summary.mode === 'grocery') {
      interactiveIcon = '🛒';
      interactiveLabel = `${summary.storeName && summary.storeName !== '採買賣場' ? summary.storeName : '賣場'}採買中`;
    } else if (summary.mode === 'chore') {
      interactiveIcon = '🧹';
      interactiveLabel = '家事分工中';
    } else if (summary.mode === 'parcel') {
      interactiveIcon = '📦';
      interactiveLabel = '包裹代領中';
    } else {
      interactiveIcon = '🧋';
      interactiveLabel = `${summary.storeName && summary.storeName !== '點餐店家' ? summary.storeName : '點餐'}開團中`;
    }
  }

  const activeMemoList = pendingMemos.length > 0 ? pendingMemos : upcoming7DaysMemos;
  const hasPendingMemos = pendingMemos.length > 0 || upcoming7DaysMemos.length > 0;
  const hasMemoNotice = hasInteractiveOrder || hasPendingMemos;
  const memoCount = activeMemoList.length;

  let memoPrefix = '今日待辦';
  const chipIcon = hasInteractiveOrder
    ? interactiveIcon
    : pendingMemos.length > 0
      ? '🔔'
      : '🗓️';

  if (hasInteractiveOrder) {
    memoPrefix = interactiveLabel;
  } else if (hasOverdueMemo) {
    memoPrefix = '待辦/逾期';
  } else if (hasTodayMemo) {
    memoPrefix = '今日待辦';
  } else if (upcoming7DaysMemos.length > 0) {
    const firstDue = getRollingMemoDueInfo(
      getEffectiveMemoReminderDate(upcoming7DaysMemos[0]),
      nowYmd
    );
    memoPrefix = `近期待辦 (${firstDue?.badgeText || '7天內'})`;
  }

  let memoTitle = `${memoPrefix} (${memoCount})`;
  if (hasInteractiveOrder) {
    memoTitle = hasPendingMemos ? `${interactiveLabel} · 待辦(${memoCount})` : interactiveLabel;
  }

  const isUrgentMemo =
    hasInteractiveOrder || pendingMemos.length > 0 || upcoming7DaysMemos.length > 0;

  const isSingleBillRow = hasPendingBills && !hasMemoNotice;
  const isSingleMemoRow = hasMemoNotice && !hasPendingBills;

  // 計算完整整行：待繳帳單摘要、副說明與尾標（無論是否與待辦並存皆產出）
  let billSingleTitle = billTitle;
  let billTrailingBadge: string | null = null;
  let billFullTitle = billTitle;
  let billFullSubtext: string | null = null;
  let billFullBadge: string | null = null;

  if (hasPendingBills) {
    const first = pendingBills[0];
    const firstName = (first.rule.name || first.rule.merchant || '固定帳單').trim();
    const secondName = (pendingBills[1]?.rule.name || pendingBills[1]?.rule.merchant || '').trim();
    const totalAmount = pendingBills.reduce(
      (sum, item) => sum + (Number(item.rule.default_amount) || 0),
      0
    );
    const hasVariable = pendingBills.some((item) => item.rule.amount_type === 'variable');
    const canShowAmount = !isPrivacyMaskActive && totalAmount > 0;
    const overdueCount = pendingBills.filter((b) => b.isOverdue).length;

    if (pendingBills.length === 1) {
      billFullTitle = `待繳 · ${firstName}（${first.badgeText}）`;
      billFullSubtext = `${firstName}（${first.badgeText}）`;
      billFullBadge = canShowAmount
        ? `${first.rule.amount_type === 'variable' ? '約 ' : ''}$${Math.round(totalAmount).toLocaleString()}`
        : first.badgeText;

      if (isSingleBillRow) {
        if (canShowAmount) {
          billSingleTitle = `待繳 · ${firstName}（${first.badgeText}）`;
          billTrailingBadge = billFullBadge;
        } else {
          billSingleTitle = `待繳 · ${firstName}`;
          billTrailingBadge = first.badgeText;
        }
      }
    } else {
      billFullTitle = `待繳(${pendingBills.length}) · ${firstName}（${first.badgeText}）等`;
      billFullSubtext =
        secondName && secondName !== firstName
          ? `最近：${firstName}（${first.badgeText}）、${secondName} 等`
          : `最近：${firstName}（${first.badgeText}）等`;

      if (canShowAmount) {
        billFullBadge = `${hasVariable ? '共約 ' : '共 '}$${Math.round(totalAmount).toLocaleString()}`;
      } else if (overdueCount > 0) {
        billFullBadge = `逾期 ${overdueCount} 筆`;
      } else {
        billFullBadge = null;
      }

      if (isSingleBillRow) {
        billSingleTitle = billFullTitle;
        billTrailingBadge = billFullBadge ?? `共 ${pendingBills.length} 筆`;
      }
    }
  }

  // 計算完整整行：待辦／協作摘要、副說明與尾標（無論是否與待繳帳單並存皆產出）
  let memoSingleTitle = memoTitle;
  let memoTrailingBadge: string | null = null;
  let memoFullTitle = memoTitle;
  let memoFullSubtext: string | null = null;
  let memoFullBadge: string | null = null;

  if (hasMemoNotice) {
    let computedTitle = memoTitle;
    let computedSubtext: string | null = null;
    let computedBadge: string | null = null;

    if (hasInteractiveOrder && topOrder && topOrderSummary) {
      const summary = topOrderSummary;
      let progressShort = '';

      if (summary.mode === 'vote') {
        progressShort = `${summary.totalVotes || 0}票`;
      } else if (summary.mode === 'parcel') {
        const pendingCount = Math.max(0, summary.totalCount - summary.completedCount);
        if (summary.totalCount > 0) {
          progressShort = `待領${pendingCount}`;
        }
      } else if (summary.mode === 'food') {
        if (summary.totalCount > 0) {
          progressShort =
            summary.hasAmount && summary.totalAmount > 0 && !isPrivacyMaskActive
              ? `${summary.totalCount}份/$${Math.round(summary.totalAmount).toLocaleString()}`
              : `${summary.totalCount}份`;
        }
      } else if (summary.totalCount > 0) {
        progressShort = `${summary.completedCount}/${summary.totalCount}`;
      }

      const nextPendingItem = summary.items.find((item) => !item.isDone)?.itemName;
      const otherMemos = activeMemoList.filter((m) => m.id !== topOrder!.id);

      if (otherMemos.length > 0) {
        const topOtherTitle = extractMemoPreviewText(otherMemos[0]);
        computedTitle = `${interactiveLabel}${progressShort && summary.mode !== 'vote' ? ` (${progressShort})` : ''} · 待辦：${topOtherTitle}`;
        computedSubtext = `待辦：${topOtherTitle}${otherMemos.length > 1 ? ' 等' : ''}`;
        computedBadge = `待辦 ${memoCount}`;
      } else {
        const extraActivityHint =
          activeInteractiveMemos.length > 1 ? ` 等${activeInteractiveMemos.length}活動` : '';

        if (summary.mode === 'grocery') {
          const detailSuffix = nextPendingItem
            ? ` · 剩 ${nextPendingItem}`
            : summary.totalCount > 0
              ? ' · 已全數買齊'
              : '';
          computedTitle = `${interactiveLabel}${detailSuffix}${extraActivityHint}`;
          computedSubtext = nextPendingItem
            ? `剩 ${nextPendingItem}${extraActivityHint}`
            : summary.totalCount > 0
              ? `已全數買齊${extraActivityHint}`
              : extraActivityHint.trim() || null;
          computedBadge =
            summary.totalCount > 0
              ? `${summary.completedCount}/${summary.totalCount}項`
              : hasPendingMemos
                ? `待辦 ${memoCount}`
                : activeInteractiveMemos.length > 1
                  ? `${activeInteractiveMemos.length} 活動`
                  : null;
        } else if (summary.mode === 'food') {
          const detailSuffix = summary.deadlineInfo?.hasDeadline
            ? ` · ${summary.deadlineInfo.badgeText}`
            : nextPendingItem
              ? ` · ${nextPendingItem}`
              : '';
          computedTitle = `${interactiveLabel}${detailSuffix}${extraActivityHint}`;
          computedSubtext = summary.deadlineInfo?.hasDeadline
            ? `${summary.deadlineInfo.badgeText}${extraActivityHint}`
            : nextPendingItem
              ? `${nextPendingItem}${extraActivityHint}`
              : extraActivityHint.trim() || null;
          computedBadge =
            summary.totalCount > 0
              ? summary.hasAmount && summary.totalAmount > 0 && !isPrivacyMaskActive
                ? `${summary.totalCount}份 $${Math.round(summary.totalAmount).toLocaleString()}`
                : `${summary.totalCount}份`
              : activeInteractiveMemos.length > 1
                ? `${activeInteractiveMemos.length} 活動`
                : null;
        } else if (summary.mode === 'vote') {
          const voteTitle =
            summary.storeName && !['家庭決策', '點餐店家'].includes(summary.storeName)
              ? summary.storeName
              : '家庭投票中';
          const leadSuffix = summary.leadingOption ? ` · 領先：${summary.leadingOption.title}` : '';
          computedTitle = `${voteTitle}${leadSuffix}${extraActivityHint}`;
          computedSubtext = summary.leadingOption
            ? `領先：${summary.leadingOption.title}${extraActivityHint}`
            : extraActivityHint.trim() || null;
          computedBadge = `${summary.totalVotes || 0}票`;
        } else if (summary.mode === 'chore') {
          const detailSuffix = nextPendingItem ? ` · 剩 ${nextPendingItem}` : '';
          computedTitle = `${interactiveLabel}${detailSuffix}${extraActivityHint}`;
          computedSubtext = nextPendingItem
            ? `剩 ${nextPendingItem}${extraActivityHint}`
            : extraActivityHint.trim() || null;
          computedBadge =
            summary.totalCount > 0
              ? `${summary.completedCount}/${summary.totalCount}項`
              : activeInteractiveMemos.length > 1
                ? `${activeInteractiveMemos.length} 活動`
                : null;
        } else {
          // parcel
          const detailSuffix = nextPendingItem ? ` · ${nextPendingItem}` : '';
          computedTitle = `${interactiveLabel}${detailSuffix}${extraActivityHint}`;
          computedSubtext = nextPendingItem
            ? `${nextPendingItem}${extraActivityHint}`
            : extraActivityHint.trim() || null;
          const pendingParcels = Math.max(0, summary.totalCount - summary.completedCount);
          computedBadge =
            summary.totalCount > 0
              ? `待領 ${pendingParcels}件`
              : activeInteractiveMemos.length > 1
                ? `${activeInteractiveMemos.length} 活動`
                : null;
        }
      }
    } else if (pendingMemos.length > 0) {
      const first = pendingMemos[0];
      const firstTitle = extractMemoPreviewText(first);
      const firstDue = getRollingMemoDueInfo(getEffectiveMemoReminderDate(first), nowYmd);

      if (pendingMemos.length === 1) {
        computedTitle = `${firstDue?.isOverdue ? '逾期待辦' : '今日待辦'} · ${firstTitle}`;
        computedSubtext = firstTitle;
        computedBadge = firstDue?.isOverdue ? firstDue.badgeText : '今天';
      } else {
        const secondTitle = extractMemoPreviewText(pendingMemos[1]);
        const secondSuffix =
          secondTitle && secondTitle !== firstTitle ? `、${secondTitle}` : ' 等';
        const moreSuffix = pendingMemos.length > 2 && secondTitle !== firstTitle ? ' 等' : '';
        computedTitle = `${hasOverdueMemo ? '待辦/逾期' : '今日待辦'} · ${firstTitle}${secondSuffix}`;
        computedSubtext = `${firstTitle}${secondSuffix}${moreSuffix}`;
        computedBadge = `共 ${pendingMemos.length} 項`;
      }
    } else if (upcoming7DaysMemos.length > 0) {
      const first = upcoming7DaysMemos[0];
      const firstTitle = extractMemoPreviewText(first);
      const firstDue = getRollingMemoDueInfo(getEffectiveMemoReminderDate(first), nowYmd);
      const dueBadge = firstDue?.badgeText || '7天內';

      if (upcoming7DaysMemos.length === 1) {
        computedTitle = `近期待辦 · ${firstTitle}`;
        computedSubtext = firstTitle;
        computedBadge = dueBadge;
      } else {
        computedTitle = `近期待辦 · ${firstTitle}（${dueBadge}）等`;
        computedSubtext = `${firstTitle}（${dueBadge}）等`;
        computedBadge = `共 ${upcoming7DaysMemos.length} 項`;
      }
    }

    memoFullTitle = computedTitle;
    memoFullSubtext = computedSubtext;
    memoFullBadge = computedBadge;

    if (isSingleMemoRow) {
      memoSingleTitle = computedTitle;
      memoTrailingBadge = computedBadge;
    }
  }

  return {
    hasPendingBills,
    billTitle,
    isMe,
    hasMemoNotice,
    hasInteractiveOrder,
    urgentTodoCount: pendingMemos.length,
    memoTitle,
    chipIcon,
    isUrgentMemo,
    isSingleBillRow,
    isSingleMemoRow,
    billSingleTitle,
    billTrailingBadge,
    memoSingleTitle,
    memoTrailingBadge,
    billFullTitle,
    billFullSubtext,
    billFullBadge,
    memoFullTitle,
    memoFullSubtext,
    memoFullBadge,
  };
}
