import React, { useMemo, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Linking, Platform, useWindowDimensions } from 'react-native';
import { Text } from './common/Text';
import { getSearchHighlightTextStyle, renderHighlightedNodes } from './common/HighlightText';
import { showAlert, showConfirm } from '../lib/alert';

import { Transaction } from '../types/database';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { useFontSize } from '../theme/FontSizeContext';
import { getCategoryIcon } from '../lib/icons';
import { formatPaymentLabel, parseExpenseDiscount, parseTransferFee, isTransferToMember, stripTransferMerchantWrapper } from '../lib/payment';
import { parseMemoNote, decodeMemoMerchantTag, parseMemoChecklist, formatMemoCompletedDate, formatMemoCompletedTime, formatMemoFooterAuthorText, isMemoPinned, getItemDueDateBadge, getEffectiveMemoReminderDate, isMemoRelayEnabled, getMemoRelayOffsetDays, getSmartMemoRelaySuggestion, formatLinkedTransactionSummary, updateChecklistItemReply, buildReopenMemoConfirmPrompt, isRecurringMemo, getRecurringMemoScheduleInfo, formatRecurringLastCheckInSummary, MemoChecklistItem } from '../lib/memo';
import { MemoItemReplyModal } from './MemoItemReplyModal';
import { formatMemoReminderBadge } from '../lib/lunar';
import { stripInvoiceTag, getInvoicePeriodKey } from '../lib/invoice';
import { isPendingCloudReviewTransaction } from '../lib/cloudInvoiceSync';
import { isInvoiceClaimExpired } from '../lib/lottery';
import {
  computeGroupOrderSummary,
  getCollaborativeBoardUiMeta,
  hasMemberVotedOption,
  appendGroupOrderItem,
  updateGroupOrderItemMember,
  updateGroupOrderItem,
  deleteGroupOrderItem,
  toggleGroupOrderVote,
  finalizeGroupOrderVote,
  updateGroupOrderVoteOption,
  convertVoteToFoodOrder,
  formatCollaborativeItemDisplayText,
  extendOrderDeadline,
  findMemberByCollaborativeName,
  isScholarshipBountyMemo,
  resolveNoticeAckStatus,
  toggleNoticeAck,
  setNoticeReply,
  MemberEarningSummary,
} from '../lib/groupOrder';
import { GroupOrderAppendModal } from './GroupOrderAppendModal';
import { GroupOrderCounterModal } from './GroupOrderCounterModal';
import {
  allocateTransactionCardBadges,
  CardBadgeInput,
  estimateTextWidth,
  getInvoiceLastThree,
  PlacedCardBadge,
} from '../lib/transactionCardLayout';
import { isPdfReceipt } from '../lib/receiptStorage';
import {
  extractSingleLineMatchSnippet,
  isMatchLikelyVisibleInSingleLine,
} from '../lib/searchHighlight';
import { formatTransactionAmountDisplay } from '../lib/transactionAmount';

interface TransactionItemProps {
  transaction: Transaction;
  viewingMemberId?: string;
  isLastViewed?: boolean;
  hideDateInCard?: boolean;
  grouped?: boolean;
  isLastInGroup?: boolean;
  prevItemIsMemo?: boolean;
  nextItemIsMemo?: boolean;
  precomputedLinkedMemo?: Transaction | null;
  precomputedLinkedTargets?: Transaction[];
  searchQuery?: string;
  onPress?: (transaction: Transaction) => void;
  onCompleteMemo?: (transaction: Transaction) => void;
  onTogglePinMemo?: (transaction: Transaction) => void;
  onViewImage?: (imageUrl: string, title?: string) => void;
  inlineExpandedVariant?: 'pinned_board' | 'daily_list';
  onCollapseExpandedMemo?: () => void;
  onEditExpandedMemo?: (transaction: Transaction) => void;
}

export const TransactionItem: React.FC<TransactionItemProps> = React.memo(({
  transaction,
  viewingMemberId,
  isLastViewed,
  hideDateInCard = false,
  grouped = false,
  isLastInGroup = false,
  prevItemIsMemo = false,
  nextItemIsMemo = false,
  precomputedLinkedMemo,
  precomputedLinkedTargets,
  searchQuery,
  onPress,
  onCompleteMemo,
  onTogglePinMemo,
  onViewImage,
  inlineExpandedVariant,
  onCollapseExpandedMemo,
  onEditExpandedMemo,
}) => {
  const {
    getMemberById,
    getCategoryById,
    getAccountById,
    paymentMethods,
    toggleMemoSettled,
    toggleMemoChecklistItem,
    updateTransaction,
    addTransaction,
    transferAllowance,
    categories,
    transactions,
    members,
    currentUser,
    isOwner,
    isReadOnly,
    currentLedger,
    dismissedRelayPromptIds,
    dismissRelayPrompt,
  } = useLedger();
  const { isDark, colors } = useTheme();
  const { fontScale } = useFontSize();
  const { width: windowWidth } = useWindowDimensions();
  const normalizedSearchQuery = (searchQuery || '').trim();
  const highlightStyle = useMemo(() => getSearchHighlightTextStyle(isDark), [isDark]);

  const [isGroupOrderAppendOpen, setIsGroupOrderAppendOpen] = useState(false);
  const [isGroupOrderCounterOpen, setIsGroupOrderCounterOpen] = useState(false);
  const [replyingItem, setReplyingItem] = useState<MemoChecklistItem | null>(null);

  const category = getCategoryById(transaction.category_id, transaction.category);
  const payer = getMemberById(transaction.paid_by) || transaction.payer_profile;
  const isExpense = transaction.type === 'expense';
  const isTransfer = transaction.type === 'transfer';
  const recipient = transaction.completed_by ? getMemberById(transaction.completed_by) : undefined;

  // 視角感知：判定在當前檢視成員下的轉帳方向
  const isMemberPerspective = !!viewingMemberId && viewingMemberId !== 'all';
  const targetViewingMember = isMemberPerspective
    ? (members.find(m => m.id === viewingMemberId) || (currentUser?.id === viewingMemberId ? currentUser : undefined))
    : undefined;

  const isTransferIn = isTransfer && isMemberPerspective && isTransferToMember(
    transaction,
    viewingMemberId,
    targetViewingMember?.display_name,
    transaction.linked_transaction_id ? [getAccountById(transaction.linked_transaction_id)].filter(Boolean) as any : undefined
  );

  const isTransferOut = isTransfer && isMemberPerspective && !isTransferIn && (
    transaction.paid_by === viewingMemberId
  );

  const isSelfTransfer = isTransfer && isMemberPerspective && isTransferIn && (
    transaction.paid_by === viewingMemberId
  );

  const date = new Date(transaction.transacted_at);
  const formattedDate = `${date.getMonth() + 1}/${date.getDate()}`;

  const account = transaction.payment_account || (transaction.account_id ? getAccountById(transaction.account_id) : undefined);
  const linkedCard = transaction.linked_transaction_id ? getAccountById(transaction.linked_transaction_id) : undefined;
  const rawPaymentLabel = formatPaymentLabel(transaction.payment_method, account, paymentMethods);
  const paymentLabel = (() => {
    if (!isTransfer) return rawPaymentLabel;
    if (account) {
      const icon =
        account.icon ||
        (account.type === 'bank'
          ? '🏦'
          : account.type === 'cash'
          ? '💵'
          : account.type === 'stored_value'
          ? '🚌'
          : '💳');
      return {
        icon,
        text: account.name,
        shortText: account.name,
        color: account.color || rawPaymentLabel.color,
      };
    }
    if (rawPaymentLabel.text === '轉帳' || rawPaymentLabel.text === '銀行轉帳') {
      return null;
    }
    return rawPaymentLabel;
  })();

  if (transaction.type === 'memo') {
    const isCompleted = !!transaction.is_settled;
    const isPinned = isMemoPinned(transaction);
    const isVisitorGuestbook = Boolean(
      transaction.note?.includes('#訪客留言') || (transaction.merchant && transaction.merchant.startsWith('💌'))
    );
    const hasSubBadges = (isPinned && !isCompleted) || isVisitorGuestbook;
    const decodedMerchant = decodeMemoMerchantTag(transaction.merchant);
    const reminderDate = getEffectiveMemoReminderDate(transaction);
    const isRelay = isMemoRelayEnabled(transaction);
    const isRecurring = isRecurringMemo(transaction);
    const recurringSchedule = isRecurring ? getRecurringMemoScheduleInfo(transaction) : null;
    const relayOffset = getMemoRelayOffsetDays(transaction);
    const reminderCal = transaction.reminder_calendar || decodedMerchant.reminderCalendar;
    const reminderRep = transaction.reminder_repeat || decodedMerchant.reminderRepeat;
    const reminderBadge = formatMemoReminderBadge(reminderDate, reminderCal, reminderRep);
    const nextPeriodShortLabel = recurringSchedule?.nextYmd
      ? `${Number(recurringSchedule.nextYmd.slice(5, 7))}/${Number(recurringSchedule.nextYmd.slice(8, 10))}`
      : '';
    const graceOverdueLabel = recurringSchedule?.isGraceOverdue && reminderDate
      ? `⚠️ ${Number(reminderDate.slice(5, 7))}/${Number(reminderDate.slice(8, 10))} 逾期${nextPeriodShortLabel ? ` · 下期 ${nextPeriodShortLabel}` : ''}`
      : null;
    const memoData = parseMemoNote(transaction.note, category?.name, getCategoryIcon(category?.icon));
    const checklistData = parseMemoChecklist(memoData.cleanContent);
    const knownMemberNames = members.map((m) => m.display_name).filter(Boolean);
    const groupOrderSummary = computeGroupOrderSummary(
      transaction.note || '',
      memoData.title,
      reminderDate || transaction.transacted_at || transaction.created_at,
      knownMemberNames
    );
    const isScholarshipBounty = groupOrderSummary.mode === 'chore' && isScholarshipBountyMemo(memoData.title, transaction.note || '');
    const boardUi = getCollaborativeBoardUiMeta(groupOrderSummary, { isScholarship: isScholarshipBounty });
    const isVoteMode = Boolean(
      groupOrderSummary.isGroupOrder &&
      groupOrderSummary.mode === 'vote' &&
      !isCompleted &&
      groupOrderSummary.voteOptions &&
      groupOrderSummary.voteOptions.length > 0
    );
    const isNoticeMode = Boolean(
      groupOrderSummary.isGroupOrder &&
      groupOrderSummary.mode === 'notice' &&
      !isCompleted &&
      groupOrderSummary.noticeInfo
    );
    const noticeAckStatus = isNoticeMode && groupOrderSummary.noticeInfo
      ? resolveNoticeAckStatus({
          tx: transaction,
          notice: groupOrderSummary.noticeInfo,
          members,
          currentUser,
        })
      : null;
    const activeVoterName = currentUser?.display_name || members[0]?.display_name || '家人';
    const checklistProgressPercent = checklistData.totalCount > 0
      ? (checklistData.completedCount / checklistData.totalCount) * 100
      : 0;
    const canEditThisMemo = Boolean(
      !isReadOnly &&
      !currentLedger?.is_read_only &&
      currentUser?.id &&
      (isOwner ||
        transaction.creator_id === currentUser.id ||
        transaction.paid_by === currentUser.id ||
        (!!payer?.display_name && !!currentUser.display_name && payer.display_name === currentUser.display_name))
    );
    const cardRelaySuggestion =
      canEditThisMemo &&
      !isCompleted &&
      !isRelay &&
      !groupOrderSummary.isGroupOrder &&
      !dismissedRelayPromptIds.includes(transaction.id)
        ? getSmartMemoRelaySuggestion({
            note: transaction.note,
            reminderDate,
            isRelayEnabled: isRelay,
            isCompleted,
            isGroupOrder: groupOrderSummary.isGroupOrder,
            anchorDate: transaction.transacted_at || transaction.created_at,
            context: 'card',
          })
        : null;
    const completer = transaction.completed_by ? getMemberById(transaction.completed_by) : undefined;
    const recurringLastCheckIn = isRecurring
      ? formatRecurringLastCheckInSummary(transaction, completer, transaction.updated_at)
      : null;
    const linkedTargets: Transaction[] = (() => {
      if (precomputedLinkedTargets !== undefined) {
        return precomputedLinkedTargets;
      }
      const res: Transaction[] = [];
      if (transaction.linked_transaction_id) {
        const direct = transactions.find(t => t.id === transaction.linked_transaction_id);
        if (direct) res.push(direct);
      }
      transactions.forEach(t => {
        if (t.id !== transaction.id && t.linked_transaction_id === transaction.id && !res.some(existing => existing.id === t.id)) {
          res.push(t);
        }
      });
      return res;
    })();

    // 正文超連結自動識別與點擊開啟支援（兼顧搜尋關鍵字高亮）
    const renderContentWithLinks = (content: string, isCompleted: boolean) => {
      const urlRegex = /(https?:\/\/[^\s]+)/g;
      const parts = content.split(urlRegex);
      if (parts.length === 1) {
        return renderHighlightedNodes(content, normalizedSearchQuery, highlightStyle, 'memo-body');
      }
      return parts.map((part, index) => {
        if (part.match(urlRegex)) {
          return (
            <Text
              key={index}
              style={[styles.linkText, isCompleted && styles.linkTextCompleted]}
              onPress={(e: any) => {
                e?.stopPropagation?.();
                Linking.openURL(part).catch(() => {});
              }}
            >
              {renderHighlightedNodes(part, normalizedSearchQuery, highlightStyle, `memo-url-${index}`)}
            </Text>
          );
        }
        return (
          <React.Fragment key={index}>
            {renderHighlightedNodes(part, normalizedSearchQuery, highlightStyle, `memo-txt-${index}`)}
          </React.Fragment>
        );
      });
    };

    const isInlineExpanded = Boolean(inlineExpandedVariant);
    const inlineExpandedAccentColor = isCompleted
      ? (isDark ? '#34D399' : '#10B981')
      : (isDark ? '#FBBF24' : '#F59E0B');
    const inlineExpandedBg =
      inlineExpandedVariant === 'pinned_board'
        ? (isCompleted
            ? (isDark ? colors.background.cardSubtle : '#F8FAFC')
            : (isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFFFFF'))
        : (isCompleted
            ? (isDark ? colors.background.cardSubtle : '#F8FAFC')
            : (isDark ? 'rgba(245, 158, 11, 0.11)' : '#FFFDF4'));
    const inlineExpandedDividerColor =
      inlineExpandedVariant === 'pinned_board'
        ? (isDark ? colors.border.strong : '#E2E8F0')
        : (isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(148, 163, 184, 0.24)');

    const handleToggleMemoComplete = () => {
      if (isCompleted) {
        const hasLinkedFinancialTx = linkedTargets.some(t => t.type !== 'memo');
        const prompt = buildReopenMemoConfirmPrompt(hasLinkedFinancialTx);
        showConfirm(
          prompt.title,
          prompt.message,
          () => {
            toggleMemoSettled?.(transaction.id);
          },
          undefined,
          {
            confirmText: prompt.confirmText,
            cancelText: prompt.cancelText,
          }
        );
      } else if (onCompleteMemo) {
        onCompleteMemo(transaction);
      } else {
        toggleMemoSettled?.(transaction.id);
      }
    };

    const memoContainerStyle = [
      styles.memoCard,
      !isCompleted && !isPinned && !isDark && !isInlineExpanded && {
        borderColor: '#FCD34D',
      },
      isCompleted && !isInlineExpanded && {
        backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
        borderColor: isDark ? colors.border.strong : '#CBD5E1',
        borderLeftColor: colors.status.income,
      },
      isPinned && !isCompleted && !isInlineExpanded && styles.memoCardPinned,
      isDark && !isCompleted && !isInlineExpanded && {
        backgroundColor: isPinned ? 'rgba(245, 158, 11, 0.14)' : '#2B2316',
        borderColor: isPinned ? '#F59E0B' : 'rgba(245, 158, 11, 0.45)',
        borderLeftColor: '#F59E0B',
      },
      !grouped && !isInlineExpanded && isLastViewed && [
        styles.memoCardLastViewed,
        {
          backgroundColor: colors.brand.primarySubtle,
          borderColor: colors.brand.primary,
          shadowColor: colors.brand.primary,
        },
      ],
      grouped && !isInlineExpanded && {
        borderRadius: 12,
        marginHorizontal: 8,
        marginTop: prevItemIsMemo ? 0 : 8,
        marginBottom: 8,
        borderWidth: 1,
        borderLeftWidth: 4,
        shadowOpacity: 0,
        elevation: 0,
      },
      grouped && !isInlineExpanded && isLastViewed && {
        backgroundColor: colors.brand.primarySubtle,
        borderColor: colors.brand.primary,
        borderWidth: 1.5,
        borderLeftWidth: 4,
        borderLeftColor: colors.brand.primary,
      },
      isInlineExpanded && {
        backgroundColor: inlineExpandedBg,
        borderRadius: 0,
        marginHorizontal: 0,
        marginTop: 0,
        marginBottom: 0,
        paddingHorizontal: 12,
        paddingVertical: 11,
        borderTopWidth: 0,
        borderRightWidth: 0,
        borderLeftWidth: 3,
        borderLeftColor: inlineExpandedAccentColor,
        borderBottomWidth: isLastInGroup
          ? 0
          : inlineExpandedVariant === 'pinned_board'
          ? StyleSheet.hairlineWidth
          : 1,
        borderBottomColor: inlineExpandedDividerColor,
        shadowOpacity: 0,
        elevation: 0,
      },
    ];

    const memoHeaderMainContent = (
      <>
        <View style={styles.memoHeaderTitleWrap}>
          <View style={[styles.memoIconBadge, isCompleted && styles.memoIconBadgeCompleted, isDark && { backgroundColor: isCompleted ? colors.background.cardSubtle : 'rgba(245, 158, 11, 0.2)' }]}>
            <Text style={styles.memoIconText}>{memoData.icon}</Text>
          </View>
          <Text
            style={[
              styles.memoTitleText,
              { color: isCompleted ? colors.text.muted : colors.text.primary },
              isCompleted && styles.memoTitleTextCompleted,
            ]}
            numberOfLines={2}
            ellipsizeMode="tail"
            allowFontScaling={false}
            maxFontSizeMultiplier={1.08}
          >
            {renderHighlightedNodes(memoData.title, normalizedSearchQuery, highlightStyle, 'memo-title')}
          </Text>
        </View>

        {/* 右側：辦妥徽章 或 全家/個人標籤 */}
        <View style={styles.memoHeaderRight}>
          {isCompleted ? (
            <View
              style={[
                styles.memoCompletedBadge,
                isDark && {
                  backgroundColor: 'rgba(16, 185, 129, 0.2)',
                  borderColor: 'rgba(16, 185, 129, 0.4)',
                },
              ]}
            >
              <Text
                style={[styles.memoCompletedBadgeText, isDark && { color: '#34D399' }]}
                allowFontScaling={false}
                maxFontSizeMultiplier={1.08}
              >
                ✓ {completer?.display_name ? `${completer.display_name} 辦妥` : '已辦妥'}
              </Text>
            </View>
          ) : (
            <View
              style={[
                styles.memoScopeBadge,
                transaction.reminder_target === 'personal'
                  ? {
                      backgroundColor: isDark ? 'rgba(168, 85, 247, 0.2)' : '#FAF5FF',
                      borderColor: isDark ? '#A855F7' : '#E9D5FF',
                    }
                  : {
                      backgroundColor: colors.brand.primarySubtle,
                      borderColor: colors.brand.primaryBorder,
                    },
              ]}
            >
              <Text
                style={[
                  styles.memoScopeBadgeText,
                  {
                    color:
                      transaction.reminder_target === 'personal'
                        ? (isDark ? '#D8B4FE' : '#9333EA')
                        : colors.brand.primaryText,
                  },
                ]}
                allowFontScaling={false}
                maxFontSizeMultiplier={1.08}
              >
                {transaction.reminder_target === 'personal' ? `👤 個人${payer?.display_name ? `·${payer.display_name}` : ''}` : '🌐 全家'}
              </Text>
            </View>
          )}
        </View>
      </>
    );

    const MemoOuterWrapper: React.ComponentType<any> = isInlineExpanded ? View : TouchableOpacity;
    const memoOuterProps = isInlineExpanded
      ? { style: memoContainerStyle }
      : {
          activeOpacity: 0.7,
          style: memoContainerStyle,
          onPress: () => onPress?.(transaction),
          onLongPress: () => onTogglePinMemo?.(transaction),
        };

    return (
      <>
        <MemoOuterWrapper {...memoOuterProps}>
        <View style={styles.memoHeaderRow}>
          {/* 一鍵待辦完成 / 取消核取按鈕 */}
          <TouchableOpacity
            style={[
              styles.memoCheckbox,
              isDark && { backgroundColor: colors.background.input, borderColor: '#B45309' },
              isCompleted && styles.memoCheckboxChecked,
              { marginRight: 6 },
            ]}
            onPress={(e) => {
              e.stopPropagation?.();
              handleToggleMemoComplete();
            }}
            activeOpacity={0.6}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.memoCheckboxIcon, isCompleted && styles.memoCheckboxIconChecked]}>
              {isCompleted ? '✓' : ''}
            </Text>
          </TouchableOpacity>

          {isInlineExpanded ? (
            <TouchableOpacity
              style={styles.memoInlineHeaderTap}
              activeOpacity={0.7}
              onPress={() => onCollapseExpandedMemo?.()}
              accessibilityRole="button"
              accessibilityHint="點擊收合記事"
            >
              {memoHeaderMainContent}
            </TouchableOpacity>
          ) : (
            <View style={styles.memoInlineHeaderTap}>
              {memoHeaderMainContent}
            </View>
          )}
        </View>

        {hasSubBadges && (
          <View style={styles.memoSubBadgesRow}>
            {isPinned && !isCompleted && (
              <View style={[styles.memoPinnedBadge, isDark && styles.memoPinnedBadgeDark]}>
                <Text style={[styles.memoPinnedBadgeText, isDark && styles.memoPinnedBadgeTextDark]} maxFontSizeMultiplier={1.08}>
                  📌 置頂
                </Text>
              </View>
            )}
            {isVisitorGuestbook && (
              <View style={[styles.memoPinnedBadge, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }, isDark && { backgroundColor: 'rgba(59, 130, 246, 0.2)', borderColor: 'rgba(59, 130, 246, 0.4)' }]}>
                <Text style={[styles.memoPinnedBadgeText, { color: '#2563EB', fontWeight: '600' }, isDark && { color: '#93C5FD' }]} maxFontSizeMultiplier={1.08}>
                  🌐 全台看板
                </Text>
              </View>
            )}
          </View>
        )}

        {groupOrderSummary.isGroupOrder && !isCompleted && (
          <View style={[styles.groupOrderBar, isDark && { backgroundColor: 'rgba(245, 158, 11, 0.12)', borderColor: '#B45309' }]}>
            <View style={styles.groupOrderInfo}>
              <Text style={styles.groupOrderIcon}>{boardUi.icon}</Text>
              <View style={{ flex: 1 }}>
                <Text style={[styles.groupOrderText, isDark && { color: '#FCD34D' }]} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                  {renderHighlightedNodes(boardUi.summaryText, normalizedSearchQuery, highlightStyle, 'memo-board')}
                </Text>
                {groupOrderSummary.deadlineInfo?.hasDeadline && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
                    <View
                      style={[
                        styles.groupOrderDeadlineBadge,
                        groupOrderSummary.deadlineInfo.badgeColorType === 'expired'
                          ? {
                              backgroundColor: colors.background.cardSubtle,
                              borderColor: colors.border.default,
                            }
                          : groupOrderSummary.deadlineInfo.badgeColorType === 'urgent'
                          ? [
                              styles.groupOrderDeadlineBadgeUrgent,
                              isDark && { backgroundColor: 'rgba(239, 68, 68, 0.2)' },
                            ]
                          : {
                              backgroundColor: colors.brand.primarySubtle,
                              borderColor: colors.brand.primaryBorder,
                            },
                      ]}
                    >
                      <Text
                        style={[
                          styles.groupOrderDeadlineText,
                          groupOrderSummary.deadlineInfo.badgeColorType === 'expired'
                            ? { color: colors.text.muted, fontWeight: '700' }
                            : groupOrderSummary.deadlineInfo.badgeColorType === 'urgent'
                            ? [styles.groupOrderDeadlineTextUrgent, isDark && { color: '#F87171' }]
                            : { color: colors.brand.primaryText },
                        ]}
                        allowFontScaling={false}
                        maxFontSizeMultiplier={1.08}
                      >
                        {groupOrderSummary.deadlineInfo.badgeText}
                      </Text>
                    </View>
                  </View>
                )}
              </View>
            </View>
            <View style={styles.groupOrderActions}>
              {isNoticeMode ? (
                <>
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      if (noticeAckStatus?.needsCurrentUserAck) {
                        const updatedNote = toggleNoticeAck(transaction.note || '', activeVoterName, knownMemberNames);
                        updateTransaction(transaction.id, {
                          note: updatedNote,
                          orderAppendInfo: {
                            memberName: activeVoterName,
                            itemName: '確認已收到',
                            specs: '',
                          },
                        });
                      } else {
                        setIsGroupOrderCounterOpen(true);
                      }
                    }}
                    style={[
                      styles.groupOrderAppendBtn,
                      noticeAckStatus?.needsCurrentUserAck
                        ? { backgroundColor: groupOrderSummary.noticeInfo?.isImportant ? '#DC2626' : colors.brand.primary }
                        : {
                            backgroundColor: colors.background.cardSubtle,
                            borderWidth: 1,
                            borderColor: colors.border.default,
                          },
                    ]}
                  >
                    <Text
                      style={[
                        styles.groupOrderAppendBtnText,
                        {
                          color: noticeAckStatus?.needsCurrentUserAck
                            ? '#FFFFFF'
                            : colors.text.primary,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {noticeAckStatus?.needsCurrentUserAck ? '👌 收到' : '📢 詳情'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      setIsGroupOrderCounterOpen(true);
                    }}
                    style={[
                      styles.groupOrderCounterBtn,
                      {
                        backgroundColor: colors.background.cardSubtle,
                        borderWidth: 1,
                        borderColor: colors.border.default,
                      },
                    ]}
                  >
                    <Text style={[styles.groupOrderCounterBtnText, { color: colors.text.primary }]} numberOfLines={1}>
                      💬 回覆
                    </Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      setIsGroupOrderCounterOpen(true);
                    }}
                    style={[
                      styles.groupOrderCounterBtn,
                      {
                        backgroundColor: colors.background.cardSubtle,
                        borderWidth: 1,
                        borderColor: colors.border.default,
                      },
                    ]}
                  >
                    <Text style={[styles.groupOrderCounterBtnText, { color: colors.text.primary }]} numberOfLines={1}>
                      {boardUi.counterBtnText}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      const isCreator = transaction.creator_id === currentUser?.id || transaction.paid_by === currentUser?.id;
                      if (groupOrderSummary.deadlineInfo?.isExpired && !isCreator) {
                        const msg = `開團時間已過截止時限 (${groupOrderSummary.deadlineInfo.rawText} 截止) 囉！\n若仍有加點需求，請直接跟發起人確認。`;
                        showAlert('開團已截止收單', msg);
                        return;
                      }
                      setIsGroupOrderAppendOpen(true);
                    }}
                    style={[
                      styles.groupOrderAppendBtn,
                      groupOrderSummary.deadlineInfo?.isExpired && (transaction.creator_id !== currentUser?.id && transaction.paid_by !== currentUser?.id)
                        ? {
                            backgroundColor: colors.background.cardSubtle,
                            borderWidth: 1,
                            borderColor: colors.border.default,
                          }
                        : { backgroundColor: colors.brand.primary },
                    ]}
                  >
                    <Text
                      style={[
                        styles.groupOrderAppendBtnText,
                        {
                          color:
                            groupOrderSummary.deadlineInfo?.isExpired && (transaction.creator_id !== currentUser?.id && transaction.paid_by !== currentUser?.id)
                              ? colors.text.muted
                              : colors.brand.onPrimary,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {groupOrderSummary.deadlineInfo?.isExpired && (transaction.creator_id !== currentUser?.id && transaction.paid_by !== currentUser?.id)
                        ? '🔒 已截止'
                        : boardUi.appendBtnText}
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </View>
        )}

        {isNoticeMode && groupOrderSummary.noticeInfo ? (
          <View style={{ marginBottom: 8, gap: 6 }}>
            <Text
              style={[
                styles.memoContentText,
                isDark && { color: colors.text.primary },
                { fontSize: 15, lineHeight: 22, fontWeight: '600' },
              ]}
              maxFontSizeMultiplier={1.15}
            >
              {renderContentWithLinks(groupOrderSummary.noticeInfo.bodyText || '（無內容）', isCompleted)}
            </Text>
            {groupOrderSummary.noticeInfo.replies.length > 0 && (
              <View style={styles.itemRepliesRow}>
                {groupOrderSummary.noticeInfo.replies.map((r, rIdx) => (
                  <View
                    key={`notice-rep-${rIdx}`}
                    style={[
                      styles.itemReplyPill,
                      {
                        backgroundColor: colors.brand.primarySubtle,
                        borderColor: colors.brand.primaryBorder,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.itemReplyPillText, { color: colors.brand.primaryText }]}
                      numberOfLines={2}
                    >
                      💬 {r.memberName}：{r.text}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : checklistData.isChecklist ? (
          <View style={{ marginBottom: 8 }}>
            {/* 檢核進度條（家庭投票模式以票數統計為主，隱藏待辦完成度進度條） */}
            {!isVoteMode && (
              <View style={styles.checklistProgressRow}>
                <View style={[styles.checklistProgressBarBg, { backgroundColor: colors.background.cardSubtle }]}>
                  <View
                    style={[
                      styles.checklistProgressBarFill,
                      {
                        width: `${checklistProgressPercent}%`,
                        backgroundColor: checklistProgressPercent === 100 ? colors.status.income : colors.brand.primary,
                      },
                    ]}
                  />
                </View>
                <Text
                  style={[
                    styles.checklistProgressText,
                    { color: checklistProgressPercent === 100 ? colors.status.income : colors.brand.primaryText },
                  ]}
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1.08}
                >
                  {checklistData.completedCount}/{checklistData.totalCount} ({Math.round(checklistProgressPercent)}%)
                </Text>
              </View>
            )}

            {/* 前綴說明文字 (若有) */}
            {!!checklistData.prefixText && (
              <Text
                style={[
                  styles.memoContentText,
                  isCompleted && styles.memoContentTextCompleted,
                  isDark && { color: isCompleted ? colors.text.muted : colors.text.primary },
                  { marginBottom: 6 },
                ]}
                allowFontScaling={false}
                maxFontSizeMultiplier={1.1}
              >
                {renderContentWithLinks(checklistData.prefixText, isCompleted)}
              </Text>
            )}

            {/* 互動式清單項目列表（投票模式與投票看板共用計票引擎，100% 雙向同步） */}
            <View style={styles.checklistContainer}>
              {isVoteMode ? (
                groupOrderSummary.voteOptions!.map((voteOpt) => {
                  const hasVoted = hasMemberVotedOption(voteOpt.voters, activeVoterName);
                  const matchingChecklistItem = checklistData.items.find(it => it.index === voteOpt.lineIndex);
                  return (
                    <TouchableOpacity
                      key={voteOpt.lineIndex}
                      style={[
                        styles.checklistItemRow,
                        isDark && {
                          backgroundColor: 'rgba(255, 255, 255, 0.04)',
                          borderColor: colors.border.default,
                        },
                        hasVoted && {
                          backgroundColor: colors.brand.primarySubtle,
                          borderColor: colors.brand.primaryBorder,
                        },
                      ]}
                      activeOpacity={0.7}
                      onPress={(e) => {
                        e.stopPropagation?.();
                        const isCreator = transaction.creator_id === currentUser?.id || transaction.paid_by === currentUser?.id;
                        if (groupOrderSummary.deadlineInfo?.isExpired && !isCreator) {
                          showAlert('投票已截止', `投票時間已過截止時限 (${groupOrderSummary.deadlineInfo.rawText} 截止) 囉！`);
                          return;
                        }
                        const updatedNote = toggleGroupOrderVote(transaction.note || '', voteOpt.lineIndex, activeVoterName, knownMemberNames);
                        updateTransaction(transaction.id, { note: updatedNote });
                      }}
                    >
                      <View
                        style={[
                          styles.votePill,
                          voteOpt.isDecided
                            ? {
                                backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
                                borderColor: '#F59E0B',
                              }
                            : hasVoted
                            ? {
                                backgroundColor: colors.brand.primary,
                                borderColor: colors.brand.primary,
                              }
                            : {
                                backgroundColor: isDark ? colors.background.card : '#FFFFFF',
                                borderColor: isDark ? colors.border.default : '#CBD5E1',
                              },
                        ]}
                      >
                        <Text
                          style={[
                            styles.votePillText,
                            voteOpt.isDecided
                              ? { color: isDark ? '#FCD34D' : '#B45309' }
                              : hasVoted
                              ? { color: colors.brand.onPrimary }
                              : { color: colors.text.secondary },
                          ]}
                          allowFontScaling={false}
                          maxFontSizeMultiplier={1.08}
                        >
                          {voteOpt.isDecided ? '🏆 定案' : hasVoted ? '👍 已投' : '👍 +1'}
                        </Text>
                      </View>

                      <View style={styles.checklistItemBody}>
                        <Text
                          style={[
                            styles.checklistItemText,
                            isDark && { color: colors.text.primary },
                          ]}
                          allowFontScaling={false}
                          maxFontSizeMultiplier={1.1}
                        >
                          {renderHighlightedNodes(
                            formatCollaborativeItemDisplayText({
                              title: voteOpt.title,
                              specs: voteOpt.specs,
                              price: voteOpt.price,
                            }),
                            normalizedSearchQuery,
                            highlightStyle,
                            `vote-title-${voteOpt.lineIndex}`
                          )}
                        </Text>
                        <Text
                          style={[
                            styles.voteSubText,
                            { color: hasVoted ? colors.brand.primaryText : colors.text.muted },
                          ]}
                          allowFontScaling={false}
                          maxFontSizeMultiplier={1.08}
                        >
                          {renderHighlightedNodes(
                            voteOpt.voteCount > 0 ? `${voteOpt.voteCount} 票 · ${voteOpt.voters.join('、')}` : '尚無人投票',
                            normalizedSearchQuery,
                            highlightStyle,
                            `vote-sub-${voteOpt.lineIndex}`
                          )}
                        </Text>
                        {voteOpt.replies && voteOpt.replies.length > 0 && (
                          <View style={styles.itemRepliesRow}>
                            {voteOpt.replies.map((r, rIdx) => (
                              <View
                                key={rIdx}
                                style={[
                                  styles.itemReplyPill,
                                  {
                                    backgroundColor: colors.brand.primarySubtle,
                                    borderColor: colors.brand.primaryBorder,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.itemReplyPillText,
                                    { color: colors.brand.primaryText },
                                  ]}
                                  numberOfLines={1}
                                >
                                  💬 {renderHighlightedNodes(
                                    `${r.memberName.replace(/^[💬🗨️🗯️\s]+/, '')}：${r.text}`,
                                    normalizedSearchQuery,
                                    highlightStyle,
                                    `vote-rep-${voteOpt.lineIndex}-${rIdx}`
                                  )}
                                </Text>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>

                      {matchingChecklistItem && (
                        <TouchableOpacity
                          activeOpacity={0.7}
                          onPress={(e) => {
                            e.stopPropagation?.();
                            setReplyingItem(matchingChecklistItem);
                          }}
                          style={[
                            styles.itemReplyBtn,
                            (voteOpt.replies?.length || 0) > 0
                              ? {
                                  backgroundColor: colors.brand.primarySubtle,
                                  borderColor: colors.brand.primaryBorder,
                                }
                              : {
                                  backgroundColor: colors.background.cardSubtle,
                                  borderColor: colors.border.default,
                                },
                          ]}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Text
                            style={[
                              styles.itemReplyBtnText,
                              {
                                color: (voteOpt.replies?.length || 0) > 0 ? colors.brand.primaryText : colors.text.muted,
                                fontWeight: (voteOpt.replies?.length || 0) > 0 ? '700' : '600',
                              },
                            ]}
                          >
                            💬{(voteOpt.replies?.length || 0) > 0 ? ` ${voteOpt.replies!.length}` : ''}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </TouchableOpacity>
                  );
                })
              ) : (
                checklistData.items.map((item) => {
                const itemDone = item.completed;
                const dateBadge = getItemDueDateBadge(item.text, itemDone, new Date(), isDark, transaction.transacted_at || transaction.created_at);
                return (
                  <TouchableOpacity
                    key={item.index}
                    style={[
                      styles.checklistItemRow,
                      styles.checklistItemRowTodo,
                      itemDone && styles.checklistItemRowCompleted,
                      isDark && {
                        backgroundColor: itemDone ? colors.background.cardSubtle : 'rgba(255, 255, 255, 0.04)',
                        borderColor: isDark ? colors.border.default : '#FDE68A',
                      },
                    ]}
                    activeOpacity={isCompleted ? 1 : 0.7}
                    disabled={isCompleted}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      if (isCompleted) return;
                      toggleMemoChecklistItem(transaction.id, item.index);
                    }}
                  >
                    <View
                      style={[
                        styles.checklistItemBox,
                        isDark && {
                          backgroundColor: colors.background.input,
                          borderColor: '#B45309',
                        },
                        itemDone && styles.checklistItemBoxChecked,
                        isCompleted && (itemDone
                          ? styles.checklistItemBoxLockedChecked
                          : [
                              styles.checklistItemBoxLocked,
                              isDark && {
                                backgroundColor: colors.background.canvas,
                                borderColor: colors.border.default,
                              },
                            ]),
                      ]}
                    >
                      {itemDone && <Text style={styles.checklistItemCheckIcon}>✓</Text>}
                    </View>
                    <View style={styles.checklistItemBody}>
                      <Text
                        style={[
                          styles.checklistItemText,
                          itemDone && styles.checklistItemTextCompleted,
                          isDark && { color: itemDone ? colors.text.muted : colors.text.primary },
                        ]}
                        allowFontScaling={false}
                        maxFontSizeMultiplier={1.1}
                      >
                        {renderHighlightedNodes(item.text, normalizedSearchQuery, highlightStyle, `chk-${item.index}`)}
                      </Text>
                      {(dateBadge || (item.replies && item.replies.length > 0)) && (
                        <View style={styles.checklistItemMetaRow}>
                          {dateBadge && (
                            <View
                              style={[
                                styles.checklistItemDateBadge,
                                {
                                  backgroundColor: itemDone ? colors.background.cardSubtle : dateBadge.bgColor,
                                  borderColor: itemDone ? colors.border.default : dateBadge.borderColor,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.checklistItemDateBadgeText,
                                  { color: itemDone ? colors.text.muted : dateBadge.color },
                                ]}
                                numberOfLines={1}
                                allowFontScaling={false}
                                maxFontSizeMultiplier={1.08}
                              >
                                {dateBadge.text}
                              </Text>
                            </View>
                          )}
                          {item.replies && item.replies.map((r, rIdx) => (
                            <View
                              key={rIdx}
                              style={[
                                styles.itemReplyPill,
                                {
                                  backgroundColor: colors.brand.primarySubtle,
                                  borderColor: colors.brand.primaryBorder,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.itemReplyPillText,
                                  { color: colors.brand.primaryText },
                                ]}
                                numberOfLines={1}
                              >
                                💬 {renderHighlightedNodes(
                                  `${r.memberName.replace(/^[💬🗨️🗯️\s]+/, '')}：${r.text}`,
                                  normalizedSearchQuery,
                                  highlightStyle,
                                  `chk-rep-${item.index}-${rIdx}`
                                )}
                              </Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>

                    {/* 右側 💬 回覆按鈕 */}
                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={(e) => {
                        e.stopPropagation?.();
                        setReplyingItem(item);
                      }}
                      style={[
                        styles.itemReplyBtn,
                        item.replies?.length > 0
                          ? {
                              backgroundColor: colors.brand.primarySubtle,
                              borderColor: colors.brand.primaryBorder,
                            }
                          : {
                              backgroundColor: colors.background.cardSubtle,
                              borderColor: colors.border.default,
                            },
                      ]}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text
                        style={[
                          styles.itemReplyBtnText,
                          {
                            color: item.replies?.length > 0 ? colors.brand.primaryText : colors.text.muted,
                            fontWeight: item.replies?.length > 0 ? '700' : '600',
                          },
                        ]}
                      >
                        💬{item.replies?.length > 0 ? ` ${item.replies.length}` : ''}
                      </Text>
                    </TouchableOpacity>
                  </TouchableOpacity>
                );
              })
              )}
            </View>

            {/* 後綴備註文字 (若有) */}
            {!!checklistData.suffixText && (
              <Text
                style={[
                  styles.memoContentText,
                  isCompleted && styles.memoContentTextCompleted,
                  isDark && { color: isCompleted ? colors.text.muted : colors.text.primary },
                  { marginTop: 6 },
                ]}
                allowFontScaling={false}
                maxFontSizeMultiplier={1.1}
              >
                {renderContentWithLinks(checklistData.suffixText, isCompleted)}
              </Text>
            )}

            {/* 全部打勾完成時的引導提示 */}
            {!isVoteMode && checklistProgressPercent === 100 && !isCompleted && (
              <View style={[styles.checklistAllDoneHint, isDark && { backgroundColor: 'rgba(16, 185, 129, 0.15)', borderColor: 'rgba(16, 185, 129, 0.3)' }]}>
                <Text style={[styles.checklistAllDoneHintText, isDark && { color: '#6EE7B7' }]} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                  🎉 項目已全數核對！點擊左側「✓」即可將整單歸檔為已辦妥
                </Text>
              </View>
            )}

            {/* 💡 智慧補開接力提示條（僅高風險漏看：子項目比主提醒更早到期時出現） */}
            {cardRelaySuggestion && (
              <View
                style={[
                  styles.cardRelayHintRow,
                  isDark && {
                    backgroundColor: 'rgba(13, 148, 136, 0.16)',
                    borderColor: 'rgba(20, 184, 166, 0.45)',
                  },
                ]}
              >
                <Text
                  style={[styles.cardRelayHintText, isDark && { color: '#5EEAD4' }]}
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1.08}
                >
                  💡 {cardRelaySuggestion.earliestPendingShortDate} 子項目更早到期，要改自動接力嗎？
                </Text>
                <View style={styles.cardRelayHintActions}>
                  <TouchableOpacity
                    style={styles.cardRelayHintEnableBtn}
                    activeOpacity={0.75}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      updateTransaction(transaction.id, {
                        reminder_relay: true,
                        reminder_date: cardRelaySuggestion.earliestPendingYmd,
                        reminder_calendar: 'solar',
                        reminder_repeat: 'once',
                      });
                    }}
                  >
                    <Text style={styles.cardRelayHintEnableBtnText} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
                      🔁 開啟
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.cardRelayHintDismissBtn}
                    activeOpacity={0.7}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      dismissRelayPrompt(transaction.id);
                    }}
                  >
                    <Text style={[styles.cardRelayHintDismissBtnText, isDark && { color: '#94A3B8' }]}>✕</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        ) : (
          <Text
            style={[
              styles.memoContentText,
              isCompleted && styles.memoContentTextCompleted,
              isDark && { color: isCompleted ? colors.text.muted : colors.text.primary },
            ]}
            allowFontScaling={false}
            maxFontSizeMultiplier={1.1}
          >
            {renderContentWithLinks(memoData.cleanContent, isCompleted)}
          </Text>
        )}

        {isCompleted && !!transaction.completion_note && (
          <View style={[styles.memoReportBubble, isDark && { backgroundColor: 'rgba(59, 130, 246, 0.15)', borderColor: 'rgba(59, 130, 246, 0.3)' }]}>
            <Text style={[styles.memoReportText, isDark && { color: '#93C5FD' }]} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
              💬 {completer?.display_name ? `${completer.display_name} 回報` : '辦妥回報'}{formatMemoCompletedTime(transaction.completed_at, transaction.updated_at) ? ` (${formatMemoCompletedTime(transaction.completed_at, transaction.updated_at)})` : ''}：{transaction.completion_note}
            </Text>
          </View>
        )}

        {(() => {
          if (linkedTargets.length === 0) return null;
          const memoTargets = linkedTargets.filter(lt => lt.type === 'memo');
          const financialTargets = linkedTargets.filter(lt => lt.type !== 'memo');
          const nodes: React.ReactNode[] = [];

          // 進行中週期記事：多筆連動財務紀錄僅顯示 1 條防爆版彙總膠囊
          if (!isCompleted && isRecurring && financialTargets.length > 0) {
            if (financialTargets.length === 1) {
              const single = financialTargets[0];
              nodes.push(
                <TouchableOpacity
                  key={`rec-fin-${single.id}`}
                  style={[
                    styles.memoLinkedExpenseBadge,
                    isDark && { backgroundColor: 'rgba(239, 68, 68, 0.16)', borderColor: 'rgba(248, 113, 113, 0.38)' },
                    single.type === 'income' && { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5', borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0' },
                    single.type === 'transfer' && { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder },
                  ]}
                  activeOpacity={0.7}
                  onPress={(e) => {
                    e.stopPropagation?.();
                    onPress?.(single);
                  }}
                >
                  <Text
                    style={[
                      styles.memoLinkedExpenseBadgeText,
                      isDark && { color: '#FCA5A5' },
                      single.type === 'income' && { color: isDark ? '#6EE7B7' : '#059669' },
                      single.type === 'transfer' && { color: colors.brand.primaryText },
                    ]}
                    allowFontScaling={false}
                    maxFontSizeMultiplier={1.08}
                  >
                    {formatLinkedTransactionSummary(single)}
                  </Text>
                </TouchableOpacity>
              );
            } else {
              const sortedFin = [...financialTargets].sort(
                (a, b) => new Date(b.transacted_at || 0).getTime() - new Date(a.transacted_at || 0).getTime()
              );
              const totalAmt = sortedFin.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
              const latestDt = new Date(sortedFin[0].transacted_at || 0);
              const latestStr = !isNaN(latestDt.getTime()) ? `${latestDt.getMonth() + 1}/${latestDt.getDate()}` : '';
              nodes.push(
                <TouchableOpacity
                  key="rec-fin-summary"
                  style={[
                    styles.memoLinkedExpenseBadge,
                    isDark && { backgroundColor: 'rgba(239, 68, 68, 0.16)', borderColor: 'rgba(248, 113, 113, 0.38)' },
                  ]}
                  activeOpacity={0.7}
                  onPress={(e) => {
                    e.stopPropagation?.();
                    onPress?.(transaction);
                  }}
                >
                  <Text
                    style={[
                      styles.memoLinkedExpenseBadgeText,
                      isDark && { color: '#FCA5A5' },
                    ]}
                    allowFontScaling={false}
                    maxFontSizeMultiplier={1.08}
                  >
                    {`🔗 已連動 ${financialTargets.length} 筆收支 · 共 NT$ ${totalAmt.toLocaleString('zh-TW')}${latestStr ? `（最新 ${latestStr}）` : ''} ›`}
                  </Text>
                </TouchableOpacity>
              );
            }
          }

          const targetsToRender = isCompleted ? linkedTargets : memoTargets;
          targetsToRender.forEach((linkedTarget) => {
            nodes.push(
              <TouchableOpacity
                key={linkedTarget.id}
                style={[
                  styles.memoLinkedExpenseBadge,
                  isDark && { backgroundColor: 'rgba(239, 68, 68, 0.16)', borderColor: 'rgba(248, 113, 113, 0.38)' },
                  linkedTarget.type === 'income' && { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5', borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0' },
                  linkedTarget.type === 'transfer' && { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder },
                  linkedTarget.type === 'memo' && { backgroundColor: isDark ? 'rgba(168, 85, 247, 0.15)' : '#F5F3FF', borderColor: isDark ? 'rgba(168, 85, 247, 0.35)' : '#DDD6FE' },
                ]}
                activeOpacity={0.7}
                onPress={(e) => {
                  e.stopPropagation?.();
                  onPress?.(linkedTarget);
                }}
              >
                <Text
                  style={[
                    styles.memoLinkedExpenseBadgeText,
                    isDark && { color: '#FCA5A5' },
                    linkedTarget.type === 'income' && { color: isDark ? '#6EE7B7' : '#059669' },
                    linkedTarget.type === 'transfer' && { color: colors.brand.primaryText },
                    linkedTarget.type === 'memo' && { color: isDark ? '#C4B5FD' : '#7C3AED' },
                  ]}
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1.08}
                >
                  {formatLinkedTransactionSummary(linkedTarget)}
                </Text>
              </TouchableOpacity>
            );
          });

          return nodes;
        })()}

        <View
          style={[
            styles.memoFooterRow,
            {
              borderTopColor: isDark
                ? 'rgba(255, 255, 255, 0.08)'
                : isCompleted
                ? 'rgba(148, 163, 184, 0.22)'
                : 'rgba(217, 119, 6, 0.16)',
            },
          ]}
        >
          <View style={styles.memoFooterLeft}>
            <Text style={[styles.memoAuthorText, isCompleted && styles.memoAuthorTextCompleted, isDark && { color: colors.text.muted }]} maxFontSizeMultiplier={1.08}>
              {formatMemoFooterAuthorText({
                payerAvatar: payer?.avatar_url,
                payerName: payer?.display_name,
                payerId: transaction.paid_by || payer?.id,
                recordDate: !hideDateInCard ? formattedDate : undefined,
                isCompleted,
                completerAvatar: completer?.avatar_url,
                completerName: completer?.display_name,
                completerId: transaction.completed_by || completer?.id,
                completedDate: formatMemoCompletedDate(transaction.completed_at, transaction.updated_at),
              })}
              {!isCompleted && recurringLastCheckIn ? ` · ${recurringLastCheckIn}` : ''}
            </Text>
            {/* 提醒日期標籤 (移至智爸記錄右方，享有充裕空間) */}
            {!isCompleted && !!reminderDate && (
              <View
                style={[
                  styles.memoReminderBadge,
                  isRelay && styles.memoRelayReminderBadge,
                  graceOverdueLabel && {
                    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEF2F2',
                    borderColor: isDark ? 'rgba(248, 113, 113, 0.5)' : '#FECACA',
                  },
                  isDark && !graceOverdueLabel && {
                    backgroundColor: isRelay
                      ? 'rgba(13, 148, 136, 0.2)'
                      : (reminderBadge?.isLunar ? 'rgba(239, 68, 68, 0.15)' : 'rgba(59, 130, 246, 0.15)'),
                    borderColor: isRelay
                      ? 'rgba(20, 184, 166, 0.5)'
                      : (reminderBadge?.isLunar ? 'rgba(239, 68, 68, 0.4)' : 'rgba(59, 130, 246, 0.4)'),
                  },
                ]}
              >
                <Text
                  style={[
                    styles.memoReminderBadgeText,
                    isRelay && styles.memoRelayReminderBadgeText,
                    graceOverdueLabel && {
                      color: isDark ? '#FCA5A5' : '#DC2626',
                    },
                    isDark && !graceOverdueLabel && {
                      color: isRelay
                        ? '#5EEAD4'
                        : (reminderBadge?.isLunar ? '#FCA5A5' : '#93C5FD'),
                    },
                  ]}
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1.08}
                >
                  {graceOverdueLabel
                    ? graceOverdueLabel
                    : (
                      <>
                        {isRelay ? '🔁 ' : (reminderBadge?.isLunar ? '🏮 ' : '⏰ ')}
                        {reminderBadge?.fullText || `提醒：${reminderDate}`}
                        {isRelay && relayOffset !== undefined
                          ? (relayOffset < 0 ? ` (提前${Math.abs(relayOffset)}天預告)` : ' (僅當天)')
                          : ''}
                      </>
                    )}
                </Text>
              </View>
            )}
          </View>
          {!isInlineExpanded && (
            <Text style={[styles.memoActionHint, isCompleted && styles.memoActionHintCompleted, isDark && { color: isCompleted ? colors.text.muted : '#FBBF24' }]} allowFontScaling={false} maxFontSizeMultiplier={1.08}>
              ›
            </Text>
          )}
        </View>

        {isInlineExpanded && (
          <View style={styles.inlineExpandedActionBar}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={handleToggleMemoComplete}
              style={[
                styles.inlineActionBtn,
                isCompleted
                  ? {
                      backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
                      borderColor: isDark ? colors.border.strong : '#CBD5E1',
                    }
                  : {
                      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.22)' : '#ECFDF5',
                      borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : '#6EE7B7',
                    },
              ]}
            >
              <Text
                style={[
                  styles.inlineActionBtnText,
                  {
                    color: isCompleted
                      ? colors.text.secondary
                      : (isDark ? '#6EE7B7' : '#047857'),
                  },
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                {isCompleted ? '↩️ 重開' : '✓ 辦妥'}
              </Text>
            </TouchableOpacity>

            {!isCompleted && !groupOrderSummary.isGroupOrder && onTogglePinMemo && (
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => onTogglePinMemo(transaction)}
                style={[
                  styles.inlineActionBtn,
                  isPinned
                    ? {
                        backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
                        borderColor: isDark ? 'rgba(251, 191, 36, 0.48)' : '#FCD34D',
                      }
                    : {
                        backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
                        borderColor: isDark ? colors.border.default : '#E2E8F0',
                      },
                ]}
              >
                <Text
                  style={[
                    styles.inlineActionBtnText,
                    {
                      color: isPinned
                        ? (isDark ? '#FCD34D' : '#B45309')
                        : colors.text.secondary,
                    },
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  {isPinned ? '📌 取消置頂' : '📌 置頂'}
                </Text>
              </TouchableOpacity>
            )}

            {Boolean(transaction.image_url && onViewImage) && (
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() =>
                  onViewImage?.(
                    transaction.image_url!,
                    memoData.title || '生活記事附件憑證'
                  )
                }
                style={[
                  styles.inlineActionBtn,
                  {
                    backgroundColor: colors.brand.primarySubtle,
                    borderColor: colors.brand.primaryBorder,
                  },
                ]}
              >
                <Text
                  style={[styles.inlineActionBtnText, { color: colors.brand.primaryText }]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  {isPdfReceipt(transaction.image_url) ? '📄 看PDF' : '📷 看憑證'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => (onEditExpandedMemo || onPress)?.(transaction)}
              style={[
                styles.inlineActionBtn,
                {
                  backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
                  borderColor: isDark ? colors.border.strong : '#CBD5E1',
                },
              ]}
            >
              <Text
                style={[styles.inlineActionBtnText, { color: colors.text.primary }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                ✏️ 編輯
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => onCollapseExpandedMemo?.()}
              style={[
                styles.inlineActionBtn,
                styles.inlineActionCollapseBtn,
                {
                  backgroundColor: isDark ? 'rgba(148, 163, 184, 0.14)' : '#F1F5F9',
                  borderColor: isDark ? 'rgba(148, 163, 184, 0.28)' : '#CBD5E1',
                },
              ]}
            >
              <Text
                style={[styles.inlineActionBtnText, { color: colors.text.secondary }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.08}
              >
                ▴ 收合
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </MemoOuterWrapper>

      <GroupOrderCounterModal
        visible={isGroupOrderCounterOpen}
        summary={groupOrderSummary}
        rawTitle={memoData.title}
        rawNote={transaction.note || ''}
        noticeTxMeta={{
          paid_by: transaction.paid_by,
          creator_id: transaction.creator_id,
          transacted_at: transaction.transacted_at,
          is_settled: transaction.is_settled,
        }}
        isOrganizer={Boolean(currentUser?.id && (transaction.creator_id === currentUser.id || transaction.paid_by === currentUser.id))}
        onClose={() => setIsGroupOrderCounterOpen(false)}
        onToggleItem={(lineIndex) => {
          toggleMemoChecklistItem(transaction.id, lineIndex);
        }}
        onUpdateItemMember={(lineIndex, newMemberName) => {
          const updatedNote = updateGroupOrderItemMember(transaction.note || '', lineIndex, newMemberName);
          updateTransaction(transaction.id, { note: updatedNote });
        }}
        onUpdateItem={(lineIndex, updatedItem) => {
          const updatedNote = updateGroupOrderItem(transaction.note || '', lineIndex, updatedItem);
          updateTransaction(transaction.id, {
            note: updatedNote,
            orderMutationInfo: {
              action: 'update',
              memberName: updatedItem.memberName,
              itemName: updatedItem.itemName,
              specs: updatedItem.specs,
              price: updatedItem.price,
            },
          });
        }}
        onDeleteItem={(lineIndex) => {
          const targetItem = groupOrderSummary.items.find((i) => i.lineIndex === lineIndex);
          const updatedNote = deleteGroupOrderItem(transaction.note || '', lineIndex);
          updateTransaction(transaction.id, {
            note: updatedNote,
            orderMutationInfo: {
              action: 'delete',
              memberName: targetItem?.memberName || currentUser?.display_name || '家人',
              itemName: targetItem?.itemName || '餐點',
              specs: targetItem?.specs,
              price: targetItem?.price,
            },
          });
        }}
        onToggleVote={(lineIndex, voterName) => {
          const updatedNote = toggleGroupOrderVote(transaction.note || '', lineIndex, voterName, knownMemberNames);
          updateTransaction(transaction.id, { note: updatedNote });
        }}
        onFinalizeVote={(winningLineIndex) => {
          const updatedNote = finalizeGroupOrderVote(transaction.note || '', winningLineIndex);
          updateTransaction(transaction.id, {
            note: updatedNote,
            is_settled: true,
            completed_by: currentUser?.id,
            completion_note: '投票決策已敲定拍板',
          });
        }}
        onConvertToFoodOrder={async (winningTitle) => {
          const cleanStore = winningTitle.replace(/^(?:🍲|🍣|🥩|🍕|🍔|🍟|🍱|☕|🥤|🧋|🍜|\s)+/u, '').trim() || '聚餐店家';
          const newOrderNote = convertVoteToFoodOrder(cleanStore, transaction.note || '');

          // 1. 若原投票記事尚未打勾勝出選項，順便將勝出選項標記為 [x] 打勾
          let finalizedNote = transaction.note || '';
          const summary = computeGroupOrderSummary(finalizedNote, transaction.merchant, undefined, knownMemberNames);
          if (summary.leadingOption) {
            finalizedNote = finalizeGroupOrderVote(finalizedNote, summary.leadingOption.lineIndex);
          }

          // 2. 另開全新點餐開團記事，並反向關聯原投票記事 (保留完整投票歷程)
          const newOrderId = await addTransaction({
            amount: 0,
            type: 'memo',
            merchant: `🧋 點餐開團 · ${cleanStore}`,
            category_id: transaction.category_id,
            paid_by: currentUser?.id || transaction.paid_by,
            note: newOrderNote,
            reminder_target: transaction.reminder_target || 'family',
            is_pinned: true,
            transacted_at: new Date().toISOString(),
            linked_transaction_id: transaction.id,
          });

          // 3. 原投票記事確保拍板定案歸檔 (is_settled: true)，雙向關聯新開團，並解除置頂由新開團接棒
          await updateTransaction(transaction.id, {
            note: finalizedNote,
            is_settled: true,
            completed_by: currentUser?.id || transaction.completed_by,
            completion_note: transaction.completion_note || `投票共識拍板：${cleanStore}，已轉為點餐開團`,
            is_pinned: false,
            linked_transaction_id: newOrderId || undefined,
          });
        }}
        onUpdateVoteOption={(lineIndex, newTitle) => {
          const updatedNote = updateGroupOrderVoteOption(transaction.note || '', lineIndex, newTitle);
          updateTransaction(transaction.id, { note: updatedNote });
        }}
        onDeleteVoteOption={(lineIndex) => {
          const updatedNote = deleteGroupOrderItem(transaction.note || '', lineIndex);
          updateTransaction(transaction.id, { note: updatedNote });
        }}
        onAddQuickItem={() => {
          setIsGroupOrderAppendOpen(true);
        }}
        onAppendItem={async (item) => {
          if (groupOrderSummary.mode === 'notice') {
            const actorName = item.memberName || activeVoterName;
            const newNote = item.itemName === '確認已收到'
              ? toggleNoticeAck(transaction.note || '', actorName, knownMemberNames)
              : setNoticeReply(transaction.note || '', actorName, item.itemName, knownMemberNames);
            await updateTransaction(transaction.id, {
              note: newNote,
              orderAppendInfo: { ...item, memberName: actorName },
            });
            return;
          }
          const newNote = appendGroupOrderItem(transaction.note || '', item);
          await updateTransaction(transaction.id, {
            note: newNote,
            orderAppendInfo: item,
          });
        }}
        onExtendDeadline={(addMinutes) => {
          const updatedNote = extendOrderDeadline(
            transaction.note || '',
            addMinutes,
            reminderDate || transaction.transacted_at || transaction.created_at
          );
          updateTransaction(transaction.id, { note: updatedNote });
        }}
        onSettleOrder={() => {
          onCompleteMemo?.(transaction);
        }}
        onSettleAllowance={async (earnings: MemberEarningSummary[]) => {
          const basePayerId = currentUser?.id || transaction.paid_by || transaction.creator_id || members[0]?.id;
          const allowanceCat = categories.find((c: any) => c.type === 'expense' && (c.name.includes('零用') || c.name.includes('教育') || c.name.includes('其他'))) || categories[0];
          const rewardPrefix =
            groupOrderSummary.storeName &&
            groupOrderSummary.storeName !== '家庭任務' &&
            groupOrderSummary.storeName !== '家庭家事分工'
              ? groupOrderSummary.storeName
              : '家事獎勵';
          let firstCreatedTxId: string | undefined;

          for (const earning of earnings) {
            if (earning.totalAmount > 0) {
              const recipient = findMemberByCollaborativeName(members, earning.memberName);
              if (recipient) {
                const effectivePayerId = (recipient.id === basePayerId && members.length > 1)
                  ? (members.find(m => m.id !== recipient.id)?.id || basePayerId)
                  : basePayerId;
                const itemDesc = earning.completedItems.join('、') || rewardPrefix;

                if (effectivePayerId && effectivePayerId !== recipient.id) {
                  const res = await transferAllowance({
                    amount: earning.totalAmount,
                    fromMemberId: effectivePayerId,
                    toMemberId: recipient.id,
                    mode: 'transfer',
                    expenseCategoryId: allowanceCat?.id,
                    note: `${rewardPrefix}（${itemDesc}）`,
                    linked_transaction_id: transaction.id,
                  });
                  const createdId = res.transferTxId || res.parentTxId;
                  if (createdId && !firstCreatedTxId) {
                    firstCreatedTxId = createdId;
                  }
                } else {
                  const createdId = await addTransaction({
                    amount: earning.totalAmount,
                    type: 'transfer',
                    paid_by: effectivePayerId,
                    completed_by: recipient.id,
                    merchant: recipient.display_name,
                    note: `給${recipient.display_name}零用錢: ${rewardPrefix}（${itemDesc}）`,
                    category_id: allowanceCat?.id || categories[0]?.id,
                    linked_transaction_id: transaction.id,
                    transacted_at: new Date().toISOString(),
                  });
                  if (createdId && !firstCreatedTxId) {
                    firstCreatedTxId = createdId;
                  }
                }
              }
            }
          }
          await updateTransaction(transaction.id, {
            is_settled: true,
            completed_by: basePayerId,
            completed_at: new Date().toISOString(),
            linked_transaction_id: firstCreatedTxId,
            completion_note: `已核發${rewardPrefix}零用錢 (共 NT$ ${earnings.reduce((s, e) => s + e.totalAmount, 0)})`,
          });
        }}
      />

      <GroupOrderAppendModal
        visible={isGroupOrderAppendOpen}
        storeName={groupOrderSummary.storeName}
        mode={groupOrderSummary.mode}
        isScholarship={isScholarshipBounty}
        onClose={() => setIsGroupOrderAppendOpen(false)}
        onAppend={async (item) => {
          const newNote = appendGroupOrderItem(transaction.note || '', item);
          await updateTransaction(transaction.id, {
            note: newNote,
            orderAppendInfo: item,
          });
        }}
      />

      <MemoItemReplyModal
        visible={replyingItem !== null}
        itemText={replyingItem?.text || ''}
        replies={replyingItem?.replies || []}
        onClose={() => setReplyingItem(null)}
        onSaveReply={(memberName, replyText) => {
          if (!replyingItem) return;
          const updatedNote = updateChecklistItemReply(
            transaction.note || '',
            replyingItem.index,
            memberName,
            replyText
          );
          updateTransaction(transaction.id, { note: updatedNote });
        }}
      />
    </>
  );
}

  const linkedMemo = precomputedLinkedMemo !== undefined
    ? (precomputedLinkedMemo ?? undefined)
    : (transaction.linked_transaction_id
      ? (transactions.find(t => t.id === transaction.linked_transaction_id && t.type === 'memo')
         || transactions.find(t => t.type === 'memo' && t.linked_transaction_id === transaction.id))
      : transactions.find(t => t.type === 'memo' && t.linked_transaction_id === transaction.id));
  const parsedDiscount = isExpense ? parseExpenseDiscount(transaction.note) : null;
  const parsedTransferFee = isTransfer ? parseTransferFee(transaction.note) : null;
  const rawUserNote = parsedDiscount?.hasDiscount
    ? parsedDiscount.cleanNote
    : parsedTransferFee?.hasFee
    ? parsedTransferFee.cleanNote
    : transaction.note || '';
  const displayNote = stripInvoiceTag(rawUserNote).trim();
  const singleLineNote = displayNote.replace(/\s*\r?\n\s*/g, ' ').trim();
  const noteContent = singleLineNote;
  const hasNote = !!noteContent;
  const matchedNoteSnippet =
    hasNote && normalizedSearchQuery
      ? extractSingleLineMatchSnippet(noteContent, normalizedSearchQuery, 6)
      : null;
  const hasRecentlySynced = isPendingCloudReviewTransaction(transaction);

  // 估算卡片內部可用橫向寬度（螢幕寬度扣除清單邊距、卡片內距與左側圓形圖示區）
  const contentWidth = Math.max(200, windowWidth - 28 - 24 - 50);

  // 第 2 行右側：成員／轉帳流向與付款方式寬度自適應降級
  const cleanTransferTarget = linkedCard?.name || stripTransferMerchantWrapper(transaction.merchant);
  const payerDisplayText = isSelfTransfer
    ? `➔ ${cleanTransferTarget || '儲值卡'}`
    : isTransferIn
    ? `由 ${payer?.avatar_url || '👤'}${payer?.display_name || '出資人'}`
    : isTransferOut
    ? recipient
      ? `➔ ${recipient.avatar_url || '👤'}${recipient.display_name}`
      : `➔ ${cleanTransferTarget || '帳戶'}`
    : isTransfer && recipient
    ? `${payer?.avatar_url || '👤'}${payer?.display_name || '出資'}➔${recipient?.avatar_url || '👤'}${recipient?.display_name || transaction.merchant}`
    : isTransfer && cleanTransferTarget
    ? `➔ ${cleanTransferTarget}`
    : `${payer?.avatar_url || '👤'} ${payer?.display_name || '成員'}`;

  const payerWidth = estimateTextWidth(payerDisplayText, 11, fontScale) + 14;
  const fullPayWidth = paymentLabel
    ? estimateTextWidth(`${paymentLabel.icon}${paymentLabel.text}`, 10.5, fontScale) + 18
    : 0;
  const dateWidth = !hideDateInCard
    ? estimateTextWidth(formattedDate, 12, fontScale) + 6
    : 0;
  const syncedWidth = hasRecentlySynced ? 23 : 0;
  const metaGap = (paymentLabel ? 5 : 0) + (!hideDateInCard ? 5 : 0);
  const reservedNoteWidth = hasNote
    ? Math.min(estimateTextWidth(noteContent, 13, fontScale) + 6, Math.max(72, contentWidth * 0.34))
    : 0;
  const useFullPayment = !paymentLabel || (payerWidth + fullPayWidth + dateWidth + syncedWidth + metaGap + reservedNoteWidth <= contentWidth);
  const paymentDisplayText = paymentLabel
    ? (useFullPayment ? paymentLabel.text : paymentLabel.shortText)
    : '';

  // 第 1 行金額前精簡徽章（折抵或轉帳類型，兩者互斥）
  const isStoredValueTransfer = linkedCard
    ? linkedCard.type === 'stored_value'
    : Boolean(transaction.merchant?.includes('儲值') || transaction.merchant?.includes('加值'));
  const isAllowanceTransfer =
    transaction.merchant?.includes('零用') ||
    transaction.note?.includes('零用') ||
    category?.name?.includes('零用');
  const transferBadgeLabel = isSelfTransfer
    ? (isStoredValueTransfer ? '🚌 儲值' : '⇄ 轉帳')
    : isTransferIn
    ? (isStoredValueTransfer ? '🚌 加值' : (isAllowanceTransfer ? '🎁 零用' : '📥 轉入'))
    : isTransferOut
    ? '📤 轉出'
    : isStoredValueTransfer
    ? '🚌 儲值'
    : isAllowanceTransfer
    ? '🎁 零用'
    : '⇄ 轉帳';

  const discountBadgeLabel = parsedDiscount?.hasDiscount
    ? (parsedDiscount.badgeText.includes('全額折') || parsedDiscount.shortBadgeText.includes('全折')
        ? '🎁 全折'
        : `🎁 折$${parsedDiscount.discountAmount.toLocaleString()}`)
    : '';

  const titleText = isTransfer
    ? (stripTransferMerchantWrapper(transaction.merchant) || linkedCard?.name || recipient?.display_name || category?.name || '內部轉帳')
    : (transaction.merchant || category?.name || '其他');

  const amountDisplayText = formatTransactionAmountDisplay({
    amount: transaction.amount,
    isExpense,
    isTransfer,
    isTransferIn,
    isTransferOut,
    isSelfTransfer,
  });
  const existingTopRightBadgeText = isTransfer ? transferBadgeLabel : discountBadgeLabel;

  // 狀態與發票提醒標籤清單（發票、待辦、憑證固定於第 1 行金額左側；✓ 與 ✨ 固定於右側）
  const txInvoicePeriodKey = transaction.transacted_at
    ? getInvoicePeriodKey(transaction.transacted_at).periodKey
    : (transaction.invoice_period || '');
  const isWonClaimExpired =
    transaction.invoice_status === 'won' && isInvoiceClaimExpired(txInvoicePeriodKey);

  const rawBadges: CardBadgeInput[] = [];
  if (transaction.invoice_number) {
    if (transaction.invoice_status === 'won' && !isWonClaimExpired) {
      rawBadges.push({
        key: 'invoice',
        fullText: `🎉 中獎 $${transaction.invoice_prize_amount?.toLocaleString()} (${transaction.invoice_prize_name || '中獎'})`,
        compactText: `🎉 中獎 $${transaction.invoice_prize_amount?.toLocaleString()}`,
        iconText: '🎉',
        forceThirdRow: true,
        shrinkPriority: 99,
      });
    } else if (transaction.invoice_status === 'claimed') {
      rawBadges.push({
        key: 'invoice',
        fullText: `✅ 已兌領 $${transaction.invoice_prize_amount?.toLocaleString()}`,
        compactText: '✅ 已兌領',
        iconText: '✅',
        forceThirdRow: true,
        shrinkPriority: 99,
      });
    } else {
      const isCloudInvoice =
        transaction.invoice_sync_status === 'matched_cloud' ||
        transaction.invoice_sync_status === 'cloud_imported';
      const invIcon = isCloudInvoice ? '☁️' : '🧾';
      const invLastThree = getInvoiceLastThree(transaction.invoice_number);
      rawBadges.push({
        key: 'invoice',
        fullText: `${invIcon} ${transaction.invoice_number}`,
        compactText: invLastThree ? `${invIcon} ${invLastThree}` : invIcon,
        iconText: invIcon,
        shrinkPriority: 5,
      });
    }
  }
  if (linkedMemo) {
    rawBadges.push({
      key: 'memo',
      fullText: '📋 連動待辦',
      compactText: '📋 待辦',
      iconText: '📋',
      shrinkPriority: 4,
    });
  }
  if (transaction.image_url) {
    const isPdf = isPdfReceipt(transaction.image_url);
    rawBadges.push({
      key: 'image',
      fullText: isPdf ? '📄 PDF憑證' : '📷 憑證',
      compactText: isPdf ? '📄 憑證' : '📷 憑證',
      iconText: isPdf ? '📄' : '📷',
      shrinkPriority: 3,
    });
  }
  if (isTransfer && parsedTransferFee?.hasFee && !(isTransferIn && !isSelfTransfer)) {
    const feeTxt = parsedTransferFee.feeAmount.toLocaleString();
    rawBadges.push({
      key: 'fee',
      fullText: `🏦 手續費 $${feeTxt}`,
      compactText: `🏦 費$${feeTxt}`,
      iconText: `🏦$${feeTxt}`,
      shrinkPriority: 2,
    });
  }

  const { row1Badges, row3Badges } = allocateTransactionCardBadges({
    contentWidth,
    fontScale,
    titleText,
    amountText: amountDisplayText,
    existingTopRightBadgeText,
    hasReconciledCheck: !!transaction.is_reconciled,
    badges: rawBadges,
  });

  const hasRow1ExtraBadge =
    row1Badges.length > 0 || isTransfer || Boolean(discountBadgeLabel);
  const titleSafeUnits = hasRow1ExtraBadge ? 4.5 : 6;
  const normalizedSearchLower = normalizedSearchQuery.toLowerCase();
  const matchedTitleSnippet =
    !matchedNoteSnippet &&
    normalizedSearchQuery &&
    titleText.toLowerCase().includes(normalizedSearchLower) &&
    !isMatchLikelyVisibleInSingleLine(titleText, normalizedSearchQuery, titleSafeUnits)
      ? extractSingleLineMatchSnippet(titleText, normalizedSearchQuery, 5)
      : null;
  const matchedCategorySnippet =
    !matchedNoteSnippet &&
    !matchedTitleSnippet &&
    normalizedSearchQuery &&
    category?.name &&
    titleText !== category.name &&
    category.name.toLowerCase().includes(normalizedSearchLower)
      ? `分類：${category.name}`
      : null;
  const matchedSearchSnippet =
    matchedNoteSnippet || matchedTitleSnippet || matchedCategorySnippet;

  const hasExtraBadges = row3Badges.length > 0;

  // 共用狀態／發票徽章渲染器，供第 1 行與第 3 行（中獎）一致複用
  const renderStatusBadge = (badge: PlacedCardBadge, keyPrefix: string) => {
    const isIconOnly = badge.level === 'icon';

    if (badge.key === 'invoice') {
      const showWonStyle = transaction.invoice_status === 'won' && !isWonClaimExpired;
      return (
        <View
          key={`${keyPrefix}-invoice`}
          style={[
            styles.invoiceBadge,
            isIconOnly && styles.badgeIconOnly,
            (transaction.invoice_sync_status === 'matched_cloud' || transaction.invoice_sync_status === 'cloud_imported') && styles.invoiceBadgeCloud,
            showWonStyle && styles.invoiceBadgeWon,
            transaction.invoice_status === 'claimed' && styles.invoiceBadgeClaimed,
            isDark && { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
            isDark && (transaction.invoice_sync_status === 'matched_cloud' || transaction.invoice_sync_status === 'cloud_imported') && { backgroundColor: 'rgba(14, 165, 233, 0.18)', borderColor: '#38BDF8' },
            isDark && showWonStyle && { backgroundColor: 'rgba(236, 72, 153, 0.2)', borderColor: 'rgba(236, 72, 153, 0.5)' },
            isDark && transaction.invoice_status === 'claimed' && { backgroundColor: 'rgba(16, 185, 129, 0.2)', borderColor: 'rgba(16, 185, 129, 0.5)' },
          ]}
        >
          <Text
            style={[
              styles.invoiceBadgeText,
              (transaction.invoice_sync_status === 'matched_cloud' || transaction.invoice_sync_status === 'cloud_imported') && styles.invoiceBadgeTextCloud,
              showWonStyle && styles.invoiceBadgeTextWon,
              transaction.invoice_status === 'claimed' && styles.invoiceBadgeTextClaimed,
              isDark && { color: colors.text.secondary },
              isDark && (transaction.invoice_sync_status === 'matched_cloud' || transaction.invoice_sync_status === 'cloud_imported') && { color: '#38BDF8' },
              isDark && showWonStyle && { color: '#F472B6' },
              isDark && transaction.invoice_status === 'claimed' && { color: '#34D399' },
            ]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.08}
          >
            {badge.text}
          </Text>
        </View>
      );
    }

    if (badge.key === 'memo') {
      return (
        <View
          key={`${keyPrefix}-memo`}
          style={[
            styles.expenseLinkedMemoTag,
            isIconOnly && styles.badgeIconOnly,
            isDark && { backgroundColor: 'rgba(245, 158, 11, 0.18)', borderColor: 'rgba(245, 158, 11, 0.4)' },
          ]}
        >
          <Text style={[styles.expenseLinkedMemoTagText, isDark && { color: '#FCD34D' }]} numberOfLines={1} maxFontSizeMultiplier={1.08}>
            {badge.text}
          </Text>
        </View>
      );
    }

    if (badge.key === 'fee') {
      return (
        <View
          key={`${keyPrefix}-fee`}
          style={[
            styles.transferFeeBadge,
            isIconOnly && styles.badgeIconOnly,
            isDark && { backgroundColor: 'rgba(100, 116, 139, 0.25)', borderColor: 'rgba(148, 163, 184, 0.45)' },
          ]}
        >
          <Text style={[styles.transferFeeBadgeText, isDark && { color: '#CBD5E1' }]} numberOfLines={1} maxFontSizeMultiplier={1.08}>
            {badge.text}
          </Text>
        </View>
      );
    }

    return (
      <TouchableOpacity
        key={`${keyPrefix}-image`}
        style={[
          styles.imageReceiptBadge,
          isIconOnly && styles.badgeIconOnly,
          isDark && { backgroundColor: 'rgba(59, 130, 246, 0.18)', borderColor: 'rgba(59, 130, 246, 0.4)' },
        ]}
        onPress={(e) => {
          e?.stopPropagation?.();
          if (onViewImage && transaction.image_url) {
            const isPdf = isPdfReceipt(transaction.image_url);
            onViewImage(
              transaction.image_url,
              `${transaction.merchant || category?.name || '消費'} ${isPdf ? 'PDF 憑證' : '憑證照片'}`
            );
          } else if (onPress) {
            onPress(transaction);
          }
        }}
        activeOpacity={0.7}
      >
        <Text
          style={[styles.imageReceiptBadgeText, isDark && { color: '#93C5FD' }]}
          numberOfLines={1}
          maxFontSizeMultiplier={1.08}
        >
          {badge.text}
        </Text>
      </TouchableOpacity>
    );
  };

  const metaRowElement = (
    <View style={styles.metaRow}>
      {!!paymentLabel && (
        <View
          style={[
            styles.paymentBadge,
            isTransfer && styles.transferSourceBadge,
            { borderColor: `${paymentLabel.color}35`, backgroundColor: `${paymentLabel.color}12` },
          ]}
        >
          <Text style={styles.paymentBadgeIcon}>{paymentLabel.icon}</Text>
          <Text
            style={[styles.paymentBadgeText, { color: paymentLabel.color }]}
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.08}
          >
            {paymentDisplayText}
          </Text>
        </View>
      )}
      <Text
        style={[
          styles.payerTag,
          {
            backgroundColor: colors.background.cardSubtle,
            color: colors.text.secondary,
          },
        ]}
        numberOfLines={1}
        ellipsizeMode="tail"
        maxFontSizeMultiplier={1.15}
      >
        {payerDisplayText}
      </Text>
      {!hideDateInCard && (
        <Text
          style={[styles.dateText, { color: colors.text.muted }]}
          maxFontSizeMultiplier={1.2}
        >
          {formattedDate}
        </Text>
      )}
      {hasRecentlySynced && (
        <View style={[styles.syncedInlineBadge, isDark && styles.syncedInlineBadgeDark]}>
          <Text style={styles.syncedInlineText} disableScaling>
            ✨
          </Text>
        </View>
      )}
    </View>
  );

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      style={[
        styles.card,
        !grouped && {
          backgroundColor: colors.background.card,
          borderColor: colors.border.default,
          borderWidth: 1,
        },
        !grouped && isDark && {
          shadowOpacity: 0.15,
        },
        !grouped && isLastViewed && [styles.cardLastViewed, { borderColor: colors.brand.primary, shadowColor: colors.brand.primary }],
        grouped && {
          backgroundColor: 'transparent',
          borderRadius: 0,
          marginBottom: 0,
          borderWidth: 0,
          shadowOpacity: 0,
          elevation: 0,
          borderBottomWidth: (isLastInGroup || nextItemIsMemo) ? 0 : 1,
          borderBottomColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(148, 163, 184, 0.24)',
        },
        grouped && isLastViewed && {
          backgroundColor: colors.brand.primarySubtle,
          borderLeftWidth: 3.5,
          borderLeftColor: colors.brand.primary,
        },
      ]}
      onPress={() => onPress?.(transaction)}
    >
      {/* 類別圖示（剛才查看改為右上角小角標，不佔文字行空間） */}
      <View style={styles.iconBoxWrap}>
        <View
          style={[
            styles.iconBox,
            {
              backgroundColor: isTransferIn && !isSelfTransfer
                ? (isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5')
                : isTransfer
                ? colors.brand.primarySubtle
                : category
                ? `${category.color}25`
                : colors.background.cardSubtle,
            },
          ]}
        >
          <Text style={styles.iconText}>
            {isTransferIn && !isSelfTransfer
              ? (isStoredValueTransfer ? (linkedCard?.icon || '🚌') : isAllowanceTransfer ? '🎁' : '📥')
              : isTransferOut
              ? '📤'
              : isTransfer
              ? '⇄'
              : getCategoryIcon(category?.icon)}
          </Text>
        </View>
        {isLastViewed && (
          <View style={[styles.lastViewedCornerBadge, { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder }]}>
            <Text style={styles.lastViewedCornerText} disableScaling>👁️</Text>
          </View>
        )}
      </View>

      {/* 項目與細節 */}
      <View style={styles.infoBox}>
        {/* 第 1 行（主角列）：左側店名／類別名稱，右側 [狀態/發票徽章] + [折抵或轉帳徽章] + 金額 */}
        <View style={styles.topRow}>
          <Text
            style={[styles.categoryName, { color: colors.text.primary }]}
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.2}
          >
            {renderHighlightedNodes(titleText, normalizedSearchQuery, highlightStyle, 'tx-title')}
          </Text>
          <View style={styles.topRightGroup}>
            {row1Badges.map((b) => renderStatusBadge(b, 'r1'))}
            {isTransfer && (
              <View
                style={[
                  styles.transferBadge,
                  {
                    backgroundColor: colors.brand.primarySubtle,
                    borderColor: colors.brand.primaryBorder,
                  },
                  isTransferIn && !isSelfTransfer && styles.transferInBadge,
                  isTransferOut && styles.transferOutBadge,
                  isSelfTransfer && styles.transferSelfBadge,
                  isDark && isTransferIn && !isSelfTransfer && {
                    backgroundColor: 'rgba(16, 185, 129, 0.18)',
                    borderColor: 'rgba(16, 185, 129, 0.4)',
                  },
                  isDark && isTransferOut && {
                    backgroundColor: 'rgba(139, 92, 246, 0.18)',
                    borderColor: 'rgba(139, 92, 246, 0.4)',
                  },
                  isDark && isSelfTransfer && {
                    backgroundColor: 'rgba(14, 165, 233, 0.18)',
                    borderColor: 'rgba(14, 165, 233, 0.4)',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.transferBadgeText,
                    { color: colors.brand.primaryText },
                    isTransferIn && !isSelfTransfer && styles.transferInBadgeText,
                    isTransferOut && styles.transferOutBadgeText,
                    isSelfTransfer && styles.transferSelfBadgeText,
                    isDark && isTransferIn && !isSelfTransfer && { color: '#6EE7B7' },
                    isDark && isTransferOut && { color: '#C4B5FD' },
                    isDark && isSelfTransfer && { color: '#7DD3FC' },
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  {transferBadgeLabel}
                </Text>
              </View>
            )}
            {!isTransfer && !!discountBadgeLabel && (
              <View style={[styles.expenseDiscountBadge, isDark && { backgroundColor: 'rgba(239, 68, 68, 0.18)', borderColor: 'rgba(239, 68, 68, 0.4)' }]}>
                <Text style={[styles.expenseDiscountBadgeText, isDark && { color: '#FCA5A5' }]} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                  {discountBadgeLabel}
                </Text>
              </View>
            )}
            <Text
              style={[
                styles.amountText,
                isExpense
                  ? [styles.expenseColor, { color: colors.status.expense }]
                  : isTransferIn && !isSelfTransfer
                  ? [styles.incomeColor, { color: colors.status.income }]
                  : isTransferOut
                  ? [styles.transferColor, { color: colors.brand.primaryText }]
                  : isTransfer
                  ? [styles.transferColor, { color: colors.brand.primaryText }]
                  : [styles.incomeColor, { color: colors.status.income }],
              ]}
              maxFontSizeMultiplier={1.2}
            >
              {amountDisplayText}
            </Text>
            {transaction.is_reconciled && (
              <View style={[styles.reconciledInlineBadge, isDark && styles.reconciledInlineBadgeDark]}>
                <Text style={[styles.reconciledInlineText, isDark && styles.reconciledInlineTextDark]} disableScaling>
                  ✓
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* 第 2 行（純淨說明與基本元資料列）：一般顯示單行備註；若搜尋命中長備註、長店名後段或分類名則改獨立滿版列確保關鍵字完整可見 */}
        {matchedSearchSnippet ? (
          <>
            <View style={{ marginTop: 2 }}>
              <Text
                style={[styles.noteText, { color: colors.text.secondary, marginRight: 0 }]}
                numberOfLines={1}
                ellipsizeMode="tail"
                maxFontSizeMultiplier={1.15}
              >
                🔍 {renderHighlightedNodes(
                  matchedSearchSnippet,
                  normalizedSearchQuery,
                  highlightStyle,
                  'tx-note-hit'
                )}
              </Text>
            </View>
            <View style={[styles.bottomRow, styles.bottomRowAlignEnd, { marginTop: 2 }]}>
              {metaRowElement}
            </View>
          </>
        ) : (
          <View style={[styles.bottomRow, !hasNote && styles.bottomRowAlignEnd]}>
            {hasNote && (
              <Text
                style={[styles.noteText, { color: colors.text.secondary }]}
                numberOfLines={1}
                ellipsizeMode="tail"
                maxFontSizeMultiplier={1.2}
              >
                {renderHighlightedNodes(
                  noteContent,
                  normalizedSearchQuery,
                  highlightStyle,
                  'tx-note'
                )}
              </Text>
            )}
            {metaRowElement}
          </View>
        )}

        {/* 第 3 行（中獎／已兌領醒目專區）：僅於發票中獎或已兌領時渲染 */}
        {hasExtraBadges && (
          <View style={styles.badgeRow}>
            {row3Badges.map((badge) => renderStatusBadge(badge, 'r3'))}
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
});

TransactionItem.displayName = 'TransactionItem';

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  iconBoxWrap: {
    width: 40,
    height: 40,
    marginRight: 10,
    position: 'relative',
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lastViewedCornerBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#38BDF8',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  lastViewedCornerBadgeDark: {
    backgroundColor: '#0F172A',
    borderColor: '#38BDF8',
  },
  lastViewedCornerText: {
    fontSize: 10,
    lineHeight: 12,
  },
  iconText: {
    fontSize: 20,
  },
  infoBox: {
    flex: 1,
    minWidth: 0,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  topRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  categoryName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#1F2937',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 5,
    marginTop: 5,
    overflow: 'hidden',
  },
  badgeIconOnly: {
    paddingHorizontal: 5,
  },
  amountText: {
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 0,
  },
  expenseColor: {
    color: '#EF4444',
  },
  incomeColor: {
    color: '#10B981',
  },
  transferColor: {
    color: '#4F46E5',
  },
  transferBadge: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  transferBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#4F46E5',
  },
  transferInBadge: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  transferInBadgeText: {
    color: '#059669',
  },
  transferOutBadge: {
    backgroundColor: '#F5F3FF',
    borderColor: '#DDD6FE',
  },
  transferOutBadgeText: {
    color: '#7C3AED',
  },
  transferSelfBadge: {
    backgroundColor: '#F0F9FF',
    borderColor: '#BAE6FD',
  },
  transferSelfBadgeText: {
    color: '#0284C7',
  },
  bottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  bottomRowAlignEnd: {
    justifyContent: 'flex-end',
  },
  noteText: {
    fontSize: 13,
    color: '#6B7280',
    flex: 1,
    flexShrink: 1,
    minWidth: 44,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  payerTag: {
    fontSize: 11,
    color: '#4B5563',
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    maxWidth: 165,
    flexShrink: 1,
  },
  dateText: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  paymentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 0.5,
    gap: 3,
    flexShrink: 1,
  },
  transferSourceBadge: {
    maxWidth: 105,
  },
  paymentBadgeIcon: {
    fontSize: 10,
  },
  paymentBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    flexShrink: 1,
  },
  reconciledInlineBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reconciledInlineBadgeDark: {
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
    borderColor: 'rgba(16, 185, 129, 0.45)',
  },
  reconciledInlineText: {
    fontSize: 11,
    fontWeight: '800',
    lineHeight: 13,
    color: '#059669',
  },
  reconciledInlineTextDark: {
    color: '#34D399',
  },
  syncedInlineBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncedInlineBadgeDark: {
    backgroundColor: 'rgba(234, 179, 8, 0.2)',
    borderColor: '#EAB308',
  },
  syncedInlineText: {
    fontSize: 10,
    lineHeight: 12,
  },
  memoCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderLeftWidth: 4,
    borderLeftColor: '#F59E0B',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  memoCardCompleted: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    borderLeftColor: '#10B981',
    opacity: 0.88,
  },
  memoCardPinned: {
    backgroundColor: '#FFFDF5',
    borderColor: '#F59E0B',
    borderWidth: 1.5,
    borderLeftWidth: 5,
    borderLeftColor: '#F59E0B',
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 5,
    elevation: 3,
  },
  memoPinnedBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  memoPinnedBadgeDark: {
    backgroundColor: 'rgba(245, 158, 11, 0.25)',
    borderColor: 'rgba(245, 158, 11, 0.5)',
  },
  memoPinnedBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B45309',
  },
  memoPinnedBadgeTextDark: {
    color: '#FDE68A',
  },
  memoHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  memoHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    marginRight: 6,
  },
  memoInlineHeaderTap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  memoHeaderTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  memoHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  memoSubBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: -2,
    marginBottom: 8,
  },
  memoCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.8,
    borderColor: '#D97706',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 2,
  },
  memoCheckboxChecked: {
    backgroundColor: '#10B981',
    borderColor: '#10B981',
  },
  memoCheckboxIcon: {
    fontSize: 11,
    color: 'transparent',
    fontWeight: '800',
  },
  memoCheckboxIconChecked: {
    color: '#FFFFFF',
  },
  memoIconBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memoIconBadgeCompleted: {
    backgroundColor: '#E2E8F0',
  },
  memoIconText: {
    fontSize: 12,
  },
  memoTitleText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
    flex: 1,
    minWidth: 0,
  },
  memoTitleTextCompleted: {
    color: '#64748B',
    textDecorationLine: 'line-through',
  },
  memoCompletedBadge: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  memoCompletedBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#059669',
  },
  memoReminderBadge: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  memoReminderBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  memoRelayReminderBadge: {
    backgroundColor: '#F0FDFA',
    borderColor: '#99F6E4',
  },
  memoRelayReminderBadgeText: {
    color: '#0F766E',
  },
  memoScopeBadge: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
  },
  memoScopeBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  memoContentText: {
    fontSize: 14,
    color: '#1E293B',
    lineHeight: 20,
    marginBottom: 8,
  },
  memoContentTextCompleted: {
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  memoFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: 'rgba(217, 119, 6, 0.16)',
  },
  memoFooterLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    marginRight: 4,
    flexWrap: 'wrap',
  },
  memoAuthorText: {
    fontSize: 10.5,
    color: '#78350F',
    fontWeight: '500',
    flexShrink: 1,
  },
  memoAuthorTextCompleted: {
    color: '#94A3B8',
  },
  memoActionHint: {
    fontSize: 16,
    lineHeight: 18,
    color: '#D97706',
    fontWeight: '600',
    flexShrink: 0,
    paddingLeft: 2,
  },
  memoActionHintCompleted: {
    color: '#64748B',
  },
  linkText: {
    color: '#2563EB',
    textDecorationLine: 'underline',
  },
  linkTextCompleted: {
    color: '#93C5FD',
  },
  memoReportBubble: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginBottom: 8,
  },
  memoReportText: {
    fontSize: 12,
    color: '#166534',
    lineHeight: 17,
  },
  memoLinkedExpenseBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginBottom: 8,
  },
  memoLinkedExpenseBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#DC2626',
  },
  expenseLinkedMemoTag: {
    backgroundColor: '#FEF3C7',
    borderWidth: 0.5,
    borderColor: '#FDE68A',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  expenseLinkedMemoTagText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#B45309',
  },
  expenseDiscountBadge: {
    backgroundColor: '#ECFDF5',
    borderWidth: 0.5,
    borderColor: '#A7F3D0',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    maxWidth: 140,
    flexShrink: 1,
  },
  expenseDiscountBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#059669',
  },
  transferFeeBadge: {
    backgroundColor: '#F1F5F9',
    borderWidth: 0.5,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    flexShrink: 0,
  },
  transferFeeBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#475569',
  },
  checklistProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    marginBottom: 6,
  },
  checklistProgressBarBg: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  checklistProgressBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  checklistProgressText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  checklistContainer: {
    marginVertical: 4,
    gap: 5,
  },
  checklistItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 0.5,
    borderColor: '#E2E8F0',
  },
  checklistItemRowTodo: {
    alignItems: 'flex-start',
    paddingVertical: 6,
  },
  checklistItemRowCompleted: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    opacity: 0.8,
  },
  checklistItemBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
    marginTop: 1,
    flexShrink: 0,
  },
  checklistItemBoxChecked: {
    borderColor: '#10B981',
    backgroundColor: '#10B981',
  },
  checklistItemBoxLocked: {
    opacity: 0.45,
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  checklistItemBoxLockedChecked: {
    opacity: 0.72,
  },
  checklistItemDateBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: 0.8,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    flexShrink: 0,
  },
  checklistItemDateBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  checklistItemCheckIcon: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    lineHeight: 13,
  },
  checklistItemText: {
    fontSize: 13.5,
    color: '#1E293B',
    lineHeight: 18,
  },
  checklistItemTextCompleted: {
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  checklistItemBody: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  checklistItemMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  votePill: {
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: 7,
    borderWidth: 1,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  votePillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  voteSubText: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
  },
  itemRepliesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 3,
  },
  itemReplyPill: {
    backgroundColor: '#EFF6FF',
    borderWidth: 0.5,
    borderColor: '#BFDBFE',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    maxWidth: '100%',
  },
  itemReplyPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563EB',
  },
  itemReplyBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 0.8,
    borderColor: '#CBD5E1',
    marginLeft: 6,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    flexShrink: 0,
  },
  itemReplyBtnActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#93C5FD',
  },
  itemReplyBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  itemReplyBtnTextActive: {
    color: '#2563EB',
    fontWeight: '800',
  },
  checklistAllDoneHint: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    marginTop: 4,
    marginBottom: 6,
  },
  checklistAllDoneHintText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#059669',
  },
  cardRelayHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    marginTop: 6,
  },
  cardRelayHintText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0F766E',
    lineHeight: 16,
  },
  cardRelayHintActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  cardRelayHintEnableBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#0D9488',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardRelayHintEnableBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  cardRelayHintDismissBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardRelayHintDismissBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#64748B',
  },
  invoiceBadge: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    flexShrink: 1,
  },
  imageReceiptBadge: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderWidth: 1,
    borderColor: '#93C5FD',
  },
  imageReceiptBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#2563EB',
  },
  invoiceBadgeWon: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
  },
  invoiceBadgeClaimed: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
  },
  invoiceBadgeCloud: {
    backgroundColor: '#F0F9FF',
    borderColor: '#38BDF8',
  },
  invoiceBadgeTextCloud: {
    color: '#0284C7',
    fontWeight: '700',
  },
  invoiceBadgeText: {
    fontSize: 10.5,
    color: '#2563EB',
    fontWeight: '600',
  },
  invoiceBadgeTextWon: {
    color: '#B45309',
    fontWeight: '700',
  },
  invoiceBadgeTextClaimed: {
    color: '#047857',
    fontWeight: '700',
  },
  cardLastViewed: {
    borderColor: '#0284C7',
    borderWidth: 2,
    shadowColor: '#0284C7',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  memoCardLastViewed: {
    borderColor: '#0284C7',
    borderWidth: 2,
    shadowColor: '#0284C7',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  groupOrderBar: {
    flexDirection: 'column',
    alignItems: 'stretch',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
    gap: 8,
  },
  groupOrderInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  groupOrderIcon: {
    fontSize: 16,
  },
  groupOrderText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#B45309',
  },
  groupOrderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 6,
  },
  groupOrderAppendBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  groupOrderAppendBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  groupOrderCounterBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
  },
  groupOrderCounterBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#B45309',
  },
  groupOrderDeadlineBadge: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  groupOrderDeadlineBadgeUrgent: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  groupOrderDeadlineBadgeExpired: {
    backgroundColor: '#F3F4F6',
    borderColor: '#E5E7EB',
  },
  groupOrderDeadlineText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#2563EB',
  },
  groupOrderDeadlineTextUrgent: {
    color: '#DC2626',
    fontWeight: '900',
  },
  groupOrderDeadlineTextExpired: {
    color: '#6B7280',
    fontWeight: '700',
  },
  inlineExpandedActionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  inlineActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 32,
    flexShrink: 0,
  },
  inlineActionCollapseBtn: {
    marginLeft: 'auto',
  },
  inlineActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    includeFontPadding: false,
  },
});
