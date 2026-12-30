import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput } from './common/Text';
import { showAlert, showConfirm, showDialog } from '../lib/alert';
import { useTheme } from '../theme/ThemeContext';
import { useLedger } from '../context/LedgerContext';
import { LiveToastBanner } from './LiveToastBanner';
import { GroupOrderSummary, GroupOrderItem, MemberEarningSummary, VoteOptionSummary, getGroupOrderSettlementStats, hasMemberVotedOption, normalizeStoredVoterName, getVoterCanonicalKey, isScholarshipBountyMemo } from '../lib/groupOrder';
import { HorizontalScrollView } from './HorizontalScrollView';
import { GroupOrderAppendModal } from './GroupOrderAppendModal';
import { FamilyNoticeDetailView } from './FamilyNoticeDetailView';

interface GroupOrderCounterModalProps {
  visible: boolean;
  summary: GroupOrderSummary;
  rawTitle?: string;
  rawNote?: string;
  isOrganizer?: boolean;
  onClose: () => void;
  onToggleItem: (itemIndex: number) => void;
  onSettleOrder: (totalAmount: number, storeName: string) => void;
  onUpdateItemMember?: (lineIndex: number, newMemberName?: string) => void;
  onUpdateItem?: (
    lineIndex: number,
    updatedItem: {
      memberName: string;
      itemName: string;
      specs: string;
      price?: number;
    }
  ) => void;
  onDeleteItem?: (lineIndex: number) => void;
  onSettleAllowance?: (earnings: MemberEarningSummary[]) => void;
  onToggleVote?: (lineIndex: number, voterName: string) => void;
  onFinalizeVote?: (winningLineIndex: number) => void;
  onConvertToFoodOrder?: (winningTitle: string) => void;
  onUpdateVoteOption?: (
    lineIndex: number,
    updated: string | { title: string; specs?: string; price?: number }
  ) => void;
  onDeleteVoteOption?: (lineIndex: number) => void;
  onAddQuickItem?: () => void;
  onAppendItem?: (item: {
    memberName: string;
    itemName: string;
    specs: string;
    price?: number;
    isDone?: boolean;
    voters?: string[];
  }) => void | Promise<void>;
  onExtendDeadline?: (addMinutes: number) => void;
  noticeTxMeta?: {
    paid_by?: string;
    creator_id?: string;
    transacted_at?: string;
    is_settled?: boolean;
  };
}

export const GroupOrderCounterModal: React.FC<GroupOrderCounterModalProps> = ({
  visible,
  summary,
  rawTitle,
  rawNote,
  isOrganizer = false,
  onClose,
  onToggleItem,
  onSettleOrder,
  onUpdateItemMember,
  onUpdateItem,
  onDeleteItem,
  onSettleAllowance,
  onToggleVote,
  onFinalizeVote,
  onConvertToFoodOrder,
  onUpdateVoteOption,
  onDeleteVoteOption,
  onAddQuickItem,
  onAppendItem,
  onExtendDeadline,
  noticeTxMeta,
}) => {
  const { isDark, colors } = useTheme();
  const { currentUser, members, liveToast, dismissLiveToast } = useLedger();
  const [pickingItem, setPickingItem] = useState<GroupOrderItem | null>(null);
  const [isInlineAppendOpen, setIsInlineAppendOpen] = useState(false);

  const isExpired = Boolean(summary.deadlineInfo?.isExpired || summary.deadlineInfo?.badgeColorType === 'expired');

  // 編輯投票方案名稱、備註說明與參考金額狀態
  const [editingVoteOption, setEditingVoteOption] = useState<VoteOptionSummary | null>(null);
  const [editVoteTitle, setEditVoteTitle] = useState<string>('');
  const [editVoteSpecs, setEditVoteSpecs] = useState<string>('');
  const [editVotePriceStr, setEditVotePriceStr] = useState<string>('');

  // 編輯單一餐點品項與金額狀態 (方案 1：全家皆可自由修改任何人的項目)
  const [editingItem, setEditingItem] = useState<GroupOrderItem | null>(null);
  const [editMember, setEditMember] = useState<string>('');
  const [editItemName, setEditItemName] = useState<string>('');
  const [editSpecs, setEditSpecs] = useState<string>('');
  const [editPriceStr, setEditPriceStr] = useState<string>('');

  const handleOpenEdit = (item: GroupOrderItem) => {
    const rawMember = item.memberName || (summary.mode === 'chore' ? '' : (currentUser?.display_name || members[0]?.display_name || '家人'));
    setEditMember(rawMember ? (normalizeStoredVoterName(rawMember) || rawMember) : '');
    setEditItemName(item.itemName || '');
    setEditSpecs(item.specs || '');
    setEditPriceStr(item.price > 0 ? String(item.price) : '');
    setEditingItem(item);
  };

  // 跨平台確認對話框：統一呼叫主題確認對話框
  const showCrossPlatformConfirm = (
    title: string,
    message: string,
    onConfirm: () => void,
    confirmText: string = '確定'
  ) => {
    showConfirm(title, message, onConfirm, undefined, { confirmText });
  };

  const handleFinalizeVotePress = () => {
    if (!summary.leadingOption) return;
    showCrossPlatformConfirm(
      '敲定拍板此方案',
      `確定將「${summary.leadingOption.title}」（獲得 ${summary.leadingOption.voteCount} 票）敲定為最終決策嗎？`,
      () => {
        onClose();
        onFinalizeVote?.(summary.leadingOption!.lineIndex);
      },
      '確定拍板'
    );
  };

  const handleConvertToFoodOrderPress = () => {
    if (!summary.leadingOption) return;
    showCrossPlatformConfirm(
      '發起點餐開團',
      `確定依投票共識「${summary.leadingOption.title}」發起全家點餐開團嗎？原投票記錄將完好保存歸檔，並自動建立雙向連動。`,
      () => {
        onClose();
        onConvertToFoodOrder?.(summary.leadingOption!.title);
      },
      '發起開團'
    );
  };

  // 發起人長按方案卡片進行修改名稱或下架刪除 (支援已有人投票防呆)
  const handleVoteOptionLongPress = (opt: VoteOptionSummary, idx: number) => {
    if (opt.isDecided) {
      showAlert('已敲定方案', '此候選方案已拍板敲定為最終決策，無法再修改或下架刪除囉！');
      return;
    }

    if (!isOrganizer) {
      showAlert('方案管理權限', '只有發起人可以修改或下架刪除此候選方案喔！若需調整，請聯繫發起人。');
      return;
    }

    if (opt.voteCount === 0) {
      // 0 票：尚無人投票，完全自由修改或直接刪除
      showDialog(
        `管理方案 · ${opt.title}`,
        '目前尚無家人投票，您可以直接修改內容或刪除此方案：',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '✏️ 修改方案內容',
            onPress: () => {
              setEditingVoteOption(opt);
              setEditVoteTitle(opt.title);
              setEditVoteSpecs(opt.specs || '');
              setEditVotePriceStr(opt.price && opt.price > 0 ? String(opt.price) : '');
            },
          },
          {
            text: '🗑️ 刪除此方案',
            style: 'destructive',
            onPress: () => {
              (onDeleteVoteOption || onDeleteItem)?.(opt.lineIndex);
            },
          },
        ]
      );
    } else {
      // > 0 票：已有家人投票，嚴格防呆
      showDialog(
        `管理方案 · ${opt.title}`,
        `此方案已有 ${opt.voteCount} 位家人投票（${opt.voters.join('、')}）。`,
        [
          { text: '取消', style: 'cancel' },
          {
            text: '✏️ 修改名稱 (已鎖定)',
            onPress: () => {
              showAlert(
                '無法直接修改名稱',
                '為確保投票公平性，已有家人投過票的方案不可直接更改名稱。\n\n若店家有變動（例如公休），請點選「下架刪除」，方案移除後選票將會退回，家人可重新改投其他方案。'
              );
            },
          },
          {
            text: '🗑️ 下架刪除此方案',
            style: 'destructive',
            onPress: () => {
              showConfirm(
                '確定下架刪除方案？',
                `「${opt.title}」已有 ${opt.voteCount} 位家人投票（${opt.voters.join('、')}）。\n\n刪除後將會移除該方案並退回這些選票，家人可重新改投其他方案，確定要下架嗎？`,
                () => {
                  (onDeleteVoteOption || onDeleteItem)?.(opt.lineIndex);
                },
                undefined,
                { confirmText: '確定下架', destructive: true }
              );
            },
          },
        ]
      );
    }
  };

  const isVote = summary.mode === 'vote';
  const isChore = summary.mode === 'chore';
  const isScholarship = isChore && isScholarshipBountyMemo(
    rawTitle || summary.storeName,
    rawNote || summary.items.map(i => `${i.itemName} ${i.specs || ''}`).join('\n')
  );
  const isGrocery = summary.mode === 'grocery';
  const isParcel = summary.mode === 'parcel';
  const isShoppingLike = isGrocery || isParcel || isChore;
  const progressPercent = summary.totalCount > 0
    ? Math.round((summary.completedCount / summary.totalCount) * 100)
    : 0;

  // 投票代表身份切換 (預設為當前登入者或首位成員)
  const [activeVoter, setActiveVoter] = useState<string>(() => {
    const raw = currentUser?.display_name || members[0]?.display_name || '家人';
    return raw.replace(/\s*[\(（]我[\)）]\s*$/, '').trim() || raw;
  });
  const [isVoterPickerOpen, setIsVoterPickerOpen] = useState(false);

  // 確保彈窗開啟或成員載入時，投票身分即時同步至當前帳本之真實成員，杜絕開機未載入時的「爸爸 (我)」幽靈成員
  useEffect(() => {
    if (visible) {
      const validMembers = (members || [])
        .map(m => (m?.display_name || '').replace(/\s*[\(（]我[\)）]\s*$/, '').trim())
        .filter(Boolean);
      const myName = (currentUser?.display_name || '').replace(/\s*[\(（]我[\)）]\s*$/, '').trim();

      if (myName && validMembers.includes(myName)) {
        setActiveVoter(myName);
      } else if (validMembers.length > 0) {
        if (!activeVoter || !validMembers.includes(activeVoter)) {
          setActiveVoter(validMembers[0]);
        }
      }
    } else {
      setIsInlineAppendOpen(false);
    }
  }, [visible, currentUser?.display_name, members]);

  // 家事懸賞模式中，已有完成工作且有獎勵的成員清單
  const earnedMembers = (summary.memberEarnings || []).filter(e => e.totalAmount > 0 && e.completedCount > 0);
  const totalEarnedAmount = earnedMembers.reduce((sum, e) => sum + e.totalAmount, 0);

  // 五大協作看板共用留言氣泡列（支援單一巢狀文字自然折行）
  const renderSharedReplies = (replies?: { memberName: string; text: string }[]) => {
    if (!replies || replies.length === 0) return null;
    return (
      <View style={styles.sharedRepliesList}>
        {replies.map((reply, rIdx) => (
          <View
            key={rIdx}
            style={[
              styles.sharedReplyBubble,
              {
                backgroundColor: colors.brand.primarySubtle,
                borderColor: colors.brand.primaryBorder,
                borderLeftColor: colors.brand.primary,
              },
            ]}
          >
            <Text style={[styles.sharedReplyText, { color: colors.text.primary }]}>
              💬{' '}
              <Text style={{ fontWeight: '800', color: colors.brand.primaryText }}>
                {reply.memberName.replace(/^[💬🗨️🗯️\s]+/, '')}
              </Text>
              ：{reply.text}
            </Text>
          </View>
        ))}
      </View>
    );
  };

  if (summary.mode === 'notice') {
    return (
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={onClose}
      >
        <FamilyNoticeDetailView
          summary={summary}
          rawTitle={rawTitle}
          isOrganizer={isOrganizer}
          noticeTxMeta={noticeTxMeta}
          onClose={onClose}
          onToggleAck={async (memberName) => {
            await onAppendItem?.({ memberName, itemName: '確認已收到', specs: '' });
          }}
          onSendReply={async (memberName, replyText) => {
            await onAppendItem?.({ memberName, itemName: replyText, specs: '' });
          }}
          onSettleNotice={async () => {
            await onSettleOrder(0, summary.storeName);
          }}
        />
      </Modal>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        if (isInlineAppendOpen) {
          setIsInlineAppendOpen(false);
          return;
        }
        onClose();
      }}
    >
      <SafeAreaProvider>
        <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <LiveToastBanner toast={liveToast} onDismiss={dismissLiveToast} />
        <View style={[styles.container, { backgroundColor: colors.background.canvas }]}>
          {/* 頂部標題與關閉列 */}
          <View style={[styles.header, { borderBottomColor: colors.border.default }]}>
            <View style={styles.headerTopRow}>
              <View style={styles.titleRow}>
                <Text style={styles.storeIcon} maxFontSizeMultiplier={1.15}>
                  {isVote ? '🗳️' : (isChore ? (isScholarship ? '🏆' : '🧹') : (isParcel ? '📦' : (isGrocery ? '🛒' : '🧋')))}
                </Text>
                <Text
                  style={[styles.storeTitle, { color: colors.text.primary }]}
                  numberOfLines={2}
                  maxFontSizeMultiplier={1.15}
                >
                  {summary.storeName &&
                  summary.storeName !== '點餐店家' &&
                  summary.storeName !== '採買賣場' &&
                  summary.storeName !== '網購包裹' &&
                  summary.storeName !== '家庭任務' &&
                  summary.storeName !== '家庭決策'
                    ? summary.storeName
                    : (isVote
                        ? '家庭投票決策'
                        : (isChore
                            ? (isScholarship ? '獎學金懸賞榜' : '家庭家事分工')
                            : (isParcel ? '網購湊單／包裹' : (isGrocery ? '賣場採買' : '點餐開團'))))}
                </Text>
              </View>

              <View style={styles.headerActions}>
                {(onAppendItem || onAddQuickItem) && (
                  <TouchableOpacity
                    onPress={() => {
                      if (isExpired) {
                        if (isOrganizer) {
                          showAlert('已截止收單', '目前已超過截止時間。身為發起人，您可以點選下方的「+15分」順延截止時間，或點選下方進行拍板敲定！');
                        } else {
                          showAlert('已截止收單', '目前已超過截止時間，無法再追加提案囉！如需繼續參與，請聯繫發起人順延截止時間。');
                        }
                        return;
                      }
                      if (onAppendItem) {
                        setIsInlineAppendOpen(true);
                      } else {
                        onAddQuickItem?.();
                      }
                    }}
                    style={[
                      styles.quickAddBtn,
                      isExpired
                        ? { opacity: 0.6, backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default }
                        : { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder },
                    ]}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.quickAddBtnText,
                        { color: isExpired ? colors.text.muted : colors.brand.primaryText },
                      ]}
                      maxFontSizeMultiplier={1.15}
                    >
                      {isExpired
                        ? '🔒 已截止'
                        : (isVote
                            ? '＋ 提案'
                            : (isChore ? (isScholarship ? '＋ 加項' : '＋ 任務') : (isGrocery ? '＋ 我要買' : (isParcel ? '＋ 包裹' : '＋ 追加'))))}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={onClose}
                  style={[
                    styles.headerCloseIconBtn,
                    {
                      backgroundColor: colors.background.cardSubtle,
                      borderWidth: 1,
                      borderColor: colors.border.default,
                    },
                  ]}
                  accessibilityLabel="關閉"
                >
                  <Text style={[styles.headerCloseIconText, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.1}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>

            <Text style={[styles.storeSubtitle, { color: colors.text.muted }]} maxFontSizeMultiplier={1.15}>
              {isVote
                ? (isOrganizer ? '家庭民主投票 · 長按方案可修改或下架' : '家庭民主投票 · 點擊「+1」投票表達意願')
                : (isChore
                    ? (isScholarship
                        ? '獎學金與成績懸賞 · 核對完成後打勾，底部可一鍵核發零用錢'
                        : '家庭家事與懸賞分工 · 做完可直接打勾劃線，點人名隨時換人')
                    : (isParcel
                        ? '網購湊單與包裹代領看板 · 買妥或領完可直接點擊劃線'
                        : (isGrocery
                            ? '賣場推車採買看板 · 放入推車可直接劃線核對'
                            : '櫃檯大字點餐看板 · 點完可直接點擊劃線核對')))}
            </Text>
          </View>

          {/* 統計大看板 */}
          <View style={[styles.summaryBoard, { backgroundColor: colors.background.card, borderColor: colors.border.default }]}>
            <View style={styles.summaryCol}>
              <Text style={[styles.summaryLabel, { color: colors.text.muted }]}>
                {isVote ? '累計總票數' : (isChore ? '任務進度' : (isParcel ? '處理進度' : (isGrocery ? '採買進度' : '累計數量')))}
              </Text>
              <Text
                style={[
                  styles.summaryBigNumber,
                  { color: '#F59E0B' },
                  isVote && { fontSize: 18 },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {isVote ? (
                  `${summary.totalVotes || 0} 票 (${summary.totalCount} 候選)`
                ) : (
                  <>
                    {summary.completedCount}/{summary.totalCount}{' '}
                    <Text style={{ fontSize: 16 }}>
                      {isChore ? '項' : (isParcel ? '件' : (isGrocery ? '項' : '份'))}
                    </Text>
                    {isShoppingLike && <Text style={{ fontSize: 13, color: '#10B981', fontWeight: '700' }}> ({progressPercent}%)</Text>}
                  </>
                )}
              </Text>
            </View>

            <View style={[styles.divider, { backgroundColor: colors.border.default }]} />

            <View style={styles.summaryCol}>
              <Text style={[styles.summaryLabel, { color: colors.text.muted }]}>
                {isVote ? '目前領先方案' : (isChore ? '累計懸賞獎勵' : '預估總金額')}
              </Text>
              <Text
                style={[styles.summaryBigNumber, { color: '#10B981', fontSize: isVote ? 17 : 24 }]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {isVote
                  ? (summary.leadingOption && summary.leadingOption.voteCount > 0
                      ? `🥇 ${summary.leadingOption.title} (${summary.leadingOption.voteCount}票)`
                      : '等待投票中')
                  : (isChore
                      ? `$${summary.totalAmount}`
                      : (summary.hasAmount
                          ? `$${summary.totalAmount}`
                          : (isParcel ? '免付/依結帳' : (isGrocery ? '依發票結算' : '隨喜'))))}
              </Text>
            </View>
          </View>

          {/* 截止時間提示與延長控制條 */}
          {summary.deadlineInfo?.hasDeadline && (
            <View
              style={[
                styles.deadlineBar,
                {
                  backgroundColor: summary.deadlineInfo.badgeColorType === 'expired'
                    ? colors.background.cardSubtle
                    : (summary.deadlineInfo.badgeColorType === 'urgent'
                        ? (isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2')
                        : colors.brand.primarySubtle),
                  borderColor: summary.deadlineInfo.badgeColorType === 'expired'
                    ? colors.border.default
                    : (summary.deadlineInfo.badgeColorType === 'urgent' ? '#EF4444' : colors.brand.primaryBorder),
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                <Text
                  style={[
                    styles.deadlineBarText,
                    {
                      color: summary.deadlineInfo.badgeColorType === 'expired'
                        ? colors.text.muted
                        : (summary.deadlineInfo.badgeColorType === 'urgent'
                            ? (isDark ? '#FCA5A5' : '#DC2626')
                            : colors.brand.primaryText),
                    },
                    summary.deadlineInfo.badgeColorType === 'urgent' && { fontWeight: '900' },
                    summary.deadlineInfo.badgeColorType === 'expired' && { fontWeight: '700' },
                  ]}
                  allowFontScaling={false}
                  maxFontSizeMultiplier={1.08}
                >
                  {summary.deadlineInfo.badgeText}
                </Text>
              </View>

              {isOrganizer && onExtendDeadline && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => onExtendDeadline(15)}
                    style={[
                      styles.extendDeadlineBtn,
                      {
                        backgroundColor: colors.background.card,
                        borderColor: colors.border.default,
                      },
                    ]}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.extendDeadlineBtnText, { color: colors.text.primary }]}>+15分</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => onExtendDeadline(30)}
                    style={[
                      styles.extendDeadlineBtn,
                      {
                        backgroundColor: colors.background.card,
                        borderColor: colors.border.default,
                      },
                    ]}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.extendDeadlineBtnText, { color: colors.text.primary }]}>+30分</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* 投票身分切換條 */}
          {isVote && (
            <View style={[styles.voteIdentityBar, { backgroundColor: colors.background.card, borderColor: colors.border.default }]}>
              <Text style={[styles.voteIdentityText, { color: colors.text.muted }]}>
                目前以身份投票：
              </Text>
              <TouchableOpacity
                onPress={() => setIsVoterPickerOpen(true)}
                style={[styles.voteIdentityBadge, { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder }]}
              >
                <Text style={[styles.voteIdentityBadgeText, { color: colors.brand.primaryText }]}>
                  👤 {activeVoter}
                  {(currentUser?.display_name || '').replace(/\s*[\(（]我[\)）]\s*$/, '').trim() === activeVoter ? ' (我)' : ''} ▾
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* 大字點餐/採買/包裹/投票清單 */}
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
            {isVote ? (
              (!summary.voteOptions || summary.voteOptions.length === 0) ? (
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyIcon}>🗳️</Text>
                  <Text style={[styles.emptyText, { color: colors.text.muted }]}>
                    目前還沒有提案任何候選方案，快點上方「＋ 提案」新增提案！
                  </Text>
                </View>
              ) : (
                <>
                  {isOrganizer && (
                    <View style={styles.organizerHintRow}>
                      <Text style={[styles.organizerHintText, { color: colors.text.muted }]}>
                        💡 發起人可點右上 ✏️ 或長按方案修改／下架
                      </Text>
                    </View>
                  )}
                  {summary.voteOptions.map((opt, idx) => {
                    const isLeading = summary.leadingOption && opt.voteCount > 0 && opt.voteCount === summary.leadingOption.voteCount;
                    const hasVoted = hasMemberVotedOption(opt.voters, activeVoter);
                    return (
                      <TouchableOpacity
                        key={idx}
                        activeOpacity={0.85}
                        delayLongPress={350}
                        onLongPress={() => handleVoteOptionLongPress(opt, idx)}
                        style={[
                          styles.voteCard,
                          opt.isDecided && styles.voteCardDecided,
                          {
                            backgroundColor: opt.isDecided
                              ? (isDark ? 'rgba(16, 185, 129, 0.15)' : '#F0FDF4')
                              : colors.background.card,
                            borderColor: opt.isDecided ? '#10B981' : colors.border.default,
                          },
                        ]}
                      >
                        {/* 平滑進度條底色填充層 (YouTube / Twitter 投票風格，省去獨立一行進度條空間) */}
                        {opt.percentage > 0 && (
                          <View
                            style={[
                              styles.voteProgressFillBg,
                              {
                                width: `${opt.percentage}%`,
                                backgroundColor: opt.isDecided
                                  ? (isDark ? 'rgba(16, 185, 129, 0.25)' : 'rgba(209, 250, 229, 0.8)')
                                  : (isLeading
                                      ? (isDark ? 'rgba(245, 158, 11, 0.25)' : 'rgba(254, 243, 199, 0.85)')
                                      : colors.brand.primarySubtle),
                              },
                            ]}
                          />
                        )}

                        <View style={styles.voteCardContent}>
                          {/* 第 1 層：頂部資訊與操作眉標列（左排名＋票數，右投票鈕＋發起人編輯鈕） */}
                          <View style={styles.cardMetaRow}>
                            <View style={styles.cardMetaLeft}>
                              <View
                                style={[
                                  styles.voteRankTag,
                                  {
                                    backgroundColor: colors.background.cardSubtle,
                                    borderColor: colors.border.default,
                                  },
                                  isLeading && {
                                    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
                                    borderColor: isDark ? 'rgba(251, 191, 36, 0.45)' : '#FDE68A',
                                  },
                                  opt.isDecided && {
                                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.22)' : '#D1FAE5',
                                    borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : '#6EE7B7',
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.voteRankText,
                                    { color: colors.text.secondary },
                                    isLeading && { color: isDark ? '#FCD34D' : '#D97706' },
                                    opt.isDecided && { color: isDark ? '#6EE7B7' : '#059669' },
                                  ]}
                                >
                                  {opt.isDecided ? '🏆 敲定' : (isLeading ? '🥇 領先' : `#${idx + 1}`)}
                                </Text>
                              </View>
                              <Text style={[styles.voteScoreInlineText, { color: colors.text.muted }]}>
                                {opt.voteCount}票 · {opt.percentage}%
                              </Text>
                            </View>

                            <View style={styles.cardMetaRight}>
                              {opt.price && opt.price > 0 ? (
                                <Text
                                  numberOfLines={1}
                                  style={[styles.priceTag, { color: isDark ? '#34D399' : '#059669' }]}
                                >
                                  ${opt.price}
                                </Text>
                              ) : null}
                              <TouchableOpacity
                                activeOpacity={0.7}
                                onPress={(e) => {
                                  e.stopPropagation?.();
                                  if (isExpired) {
                                    if (isOrganizer) {
                                      showAlert('投票已截止', '投票已超過截止時間。身為發起人，您可以點選上方的「+15分」順延截止時間，或點選下方進行拍板敲定！');
                                    } else {
                                      showAlert('投票已截止', `投票已於 ${summary.deadlineInfo?.badgeText || '先前'} 截止，無法再投票囉！如需繼續參與，請聯繫發起人順延截止時間。`);
                                    }
                                    return;
                                  }
                                  onToggleVote?.(opt.lineIndex, activeVoter);
                                }}
                                style={[
                                  styles.voteBtn,
                                  hasVoted
                                    ? { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primary }
                                    : { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                                  isExpired && { opacity: 0.6, borderColor: colors.border.strong },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.voteBtnText,
                                    { color: hasVoted ? colors.brand.primaryText : colors.text.primary },
                                    hasVoted && { fontWeight: '900' },
                                  ]}
                                >
                                  {hasVoted ? '✓ 已投' : (isExpired ? '🔒 +1' : '👍 +1')}
                                </Text>
                              </TouchableOpacity>
                              {isOrganizer && !opt.isDecided && (
                                <TouchableOpacity
                                  activeOpacity={0.7}
                                  onPress={(e) => {
                                    e.stopPropagation?.();
                                    handleVoteOptionLongPress(opt, idx);
                                  }}
                                  style={[
                                    styles.itemEditBtn,
                                    {
                                      backgroundColor: colors.background.cardSubtle,
                                      borderColor: colors.border.default,
                                    },
                                  ]}
                                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                >
                                  <Text style={styles.itemEditBtnText}>✏️</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          </View>

                          {/* 第 2 層：100% 滿寬大字方案名稱 */}
                          <Text style={[styles.voteTitleText, { color: colors.text.primary }]}>
                            {opt.title}
                          </Text>

                          {/* 第 3 層：補充說明／備註 (比照五大看板共用結構) */}
                          {!!opt.specs && (
                            <View style={styles.specsRow}>
                              <Text
                                style={[
                                  styles.specsText,
                                  isDark && { color: '#FBBF24' },
                                ]}
                              >
                                👉 {opt.specs}
                              </Text>
                            </View>
                          )}

                          {/* 第 4 層：投票人名單膠囊 */}
                          {opt.voters.length > 0 && (
                            <View style={styles.compactVotersRow}>
                              {opt.voters.map((v, vIdx) => (
                                <View
                                  key={vIdx}
                                  style={[
                                    styles.compactVoterPill,
                                    {
                                      backgroundColor: colors.background.cardSubtle,
                                      borderColor: colors.border.default,
                                    },
                                  ]}
                                >
                                  <Text style={[styles.compactVoterPillText, { color: colors.text.secondary }]}>👤 {v}</Text>
                                </View>
                              ))}
                            </View>
                          )}

                          {/* 第 4 層：五大看板共用留言氣泡 */}
                          {renderSharedReplies(opt.replies)}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </>
              )
            ) : summary.items.length === 0 ? (
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyIcon}>{isChore ? '🧹' : (isParcel ? '📦' : (isGrocery ? '🛒' : '📝'))}</Text>
                <Text style={[styles.emptyText, { color: colors.text.muted }]}>
                  {isChore
                    ? '目前還沒有家事懸賞項目，快點「＋ 任務」新增任務！'
                    : (isParcel
                        ? '目前還沒有登記湊單或待領包裹，快點「＋加湊/代領」新增！'
                        : (isGrocery
                            ? '目前還沒有登記採買項目，快通知大家在卡片點「＋我要買」！'
                            : '目前還沒有家人登記點單，快通知大家在卡片點「＋我也要」報單！'))}
                </Text>
              </View>
            ) : (
              summary.items.map((item: GroupOrderItem, idx: number) => {
                const isChecked = item.isDone;
                return (
                  <TouchableOpacity
                    key={idx}
                    activeOpacity={0.7}
                    onPress={() => onToggleItem(item.lineIndex)}
                    onLongPress={() => handleOpenEdit(item)}
                    style={[
                      styles.orderCard,
                      isChecked && styles.orderCardChecked,
                      {
                        backgroundColor: isChecked ? colors.background.cardSubtle : colors.background.card,
                        borderColor: colors.border.default,
                      },
                    ]}
                  >
                    {/* 左側勾選盒 */}
                    <View
                      style={[
                        styles.checkbox,
                        { borderColor: colors.border.strong },
                        isChecked && styles.checkboxChecked,
                      ]}
                    >
                      {isChecked && <Text style={styles.checkIcon}>✓</Text>}
                    </View>

                    {/* 右側結構化四層內容 */}
                    <View style={styles.cardContent}>
                      {/* 第 1 層：頂部資訊與操作眉標列（左成員／認領，右金額＋編輯鈕） */}
                      <View style={styles.cardMetaRow}>
                        <View style={styles.cardMetaLeft}>
                          {!!item.memberName ? (
                            <TouchableOpacity
                              activeOpacity={0.7}
                              onPress={(e) => {
                                e.stopPropagation?.();
                                setPickingItem(item);
                              }}
                              style={[
                                styles.memberBadge,
                                !isGrocery && !isParcel && !isChore && {
                                  backgroundColor: colors.brand.primarySubtle,
                                  borderColor: colors.brand.primaryBorder,
                                },
                                isGrocery && {
                                  backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5',
                                  borderColor: isDark ? 'rgba(52, 211, 153, 0.4)' : '#A7F3D0',
                                },
                                isParcel && {
                                  backgroundColor: isDark ? 'rgba(59, 130, 246, 0.2)' : '#EFF6FF',
                                  borderColor: isDark ? 'rgba(96, 165, 250, 0.4)' : '#BFDBFE',
                                },
                                isChore && {
                                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
                                  borderColor: isDark ? 'rgba(251, 191, 36, 0.45)' : '#FDE68A',
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.memberBadgeText,
                                  !isGrocery && !isParcel && !isChore && { color: colors.brand.primaryText },
                                  isGrocery && { color: isDark ? '#6EE7B7' : '#059669' },
                                  isParcel && { color: isDark ? '#93C5FD' : '#2563EB' },
                                  isChore && { color: isDark ? '#FCD34D' : '#B45309' },
                                ]}
                              >
                                {normalizeStoredVoterName(item.memberName) || item.memberName} ▾
                              </Text>
                            </TouchableOpacity>
                          ) : (
                            <TouchableOpacity
                              activeOpacity={0.7}
                              onPress={(e) => {
                                e.stopPropagation?.();
                                const defaultMember = currentUser?.display_name || members[0]?.display_name || '家人';
                                onUpdateItemMember?.(item.lineIndex, normalizeStoredVoterName(defaultMember) || defaultMember);
                              }}
                              style={[
                                styles.claimBtn,
                                isDark && { backgroundColor: 'rgba(245, 158, 11, 0.18)', borderColor: '#F59E0B' },
                              ]}
                            >
                              <Text style={[styles.claimBtnText, isDark && { color: '#FCD34D' }]}>＋ ✋ 我認領</Text>
                            </TouchableOpacity>
                          )}
                        </View>

                        <View style={styles.cardMetaRight}>
                          {item.price > 0 && (
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.priceTag,
                                { color: isDark ? '#34D399' : '#059669' },
                                isChecked && styles.textStrike,
                              ]}
                            >
                              ${item.price}
                            </Text>
                          )}
                          {/* ✏️ 快捷修改品項與金額按鈕 */}
                          <TouchableOpacity
                            activeOpacity={0.7}
                            onPress={(e) => {
                              e.stopPropagation?.();
                              handleOpenEdit(item);
                            }}
                            style={[
                              styles.itemEditBtn,
                              {
                                backgroundColor: colors.background.cardSubtle,
                                borderColor: colors.border.default,
                              },
                            ]}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          >
                            <Text style={styles.itemEditBtnText}>✏️</Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      {/* 第 2 層：100% 滿寬大字品項名稱 */}
                      <Text
                        style={[
                          styles.itemNameText,
                          isChecked && styles.textStrike,
                          { color: isChecked ? colors.text.muted : colors.text.primary },
                        ]}
                      >
                        {item.itemName}
                      </Text>

                      {/* 第 3 層：規格／備註 */}
                      {!!item.specs && (
                        <View style={styles.specsRow}>
                          <Text
                            style={[
                              styles.specsText,
                              isChecked && styles.textStrike,
                              isDark && { color: isChecked ? '#9CA3AF' : (isGrocery ? '#34D399' : '#FBBF24') },
                            ]}
                          >
                            👉 {item.specs}
                          </Text>
                        </View>
                      )}

                      {/* 第 4 層：五大看板共用留言氣泡 */}
                      {renderSharedReplies(item.replies)}
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>

          {/* 底部動作列 */}
          <View style={[styles.footer, { backgroundColor: colors.background.modal, borderTopColor: colors.border.default }]}>
            {isVote ? (
              <View style={styles.voteFooterContent}>
                {summary.leadingOption && summary.leadingOption.voteCount > 0 ? (
                  <>
                    {!summary.leadingOption.isDecided ? (
                      <View style={styles.voteFooterRow}>
                        <TouchableOpacity
                          activeOpacity={0.8}
                          onPress={handleFinalizeVotePress}
                          style={[styles.voteFooterBtn, { backgroundColor: '#10B981' }]}
                        >
                          <Text style={styles.voteFooterBtnIcon} maxFontSizeMultiplier={1.15}>🏆</Text>
                          <Text style={styles.voteFooterBtnText} maxFontSizeMultiplier={1.15}>
                            拍板最高票
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          activeOpacity={0.8}
                          onPress={handleConvertToFoodOrderPress}
                          style={[styles.voteFooterBtn, { backgroundColor: colors.brand.primary }]}
                        >
                          <Text style={styles.voteFooterBtnIcon} maxFontSizeMultiplier={1.15}>🧋</Text>
                          <Text style={[styles.voteFooterBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.15}>
                            轉點餐開團
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.voteFooterRow}>
                        <TouchableOpacity
                          activeOpacity={0.8}
                          onPress={() => {
                            onClose();
                            onSettleOrder(0, summary.storeName);
                          }}
                          style={[styles.voteFooterBtn, { backgroundColor: '#059669' }]}
                        >
                          <Text style={styles.voteFooterBtnIcon} maxFontSizeMultiplier={1.15}>✓</Text>
                          <Text style={styles.voteFooterBtnText} maxFontSizeMultiplier={1.15}>
                            已拍板！一鍵歸檔
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          activeOpacity={0.8}
                          onPress={handleConvertToFoodOrderPress}
                          style={[styles.voteFooterBtn, { backgroundColor: colors.brand.primary }]}
                        >
                          <Text style={styles.voteFooterBtnIcon} maxFontSizeMultiplier={1.15}>🧋</Text>
                          <Text style={[styles.voteFooterBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.15}>
                            轉點餐開團
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </>
                ) : (
                  <View style={[styles.voteWaitingBox, { backgroundColor: colors.background.cardSubtle }]}>
                    <Text style={[styles.voteWaitingText, { color: colors.text.secondary }]}>
                      🗳️ 自由投票進行中 · 請點選上方候選「👍 +1」表達意願
                    </Text>
                  </View>
                )}
              </View>
            ) : isChore ? (
              <View style={styles.choreFooterContent}>
                {earnedMembers.length > 0 ? (
                  <>
                    <View
                      style={[
                        styles.choreEarnedList,
                        { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                      ]}
                    >
                      {earnedMembers.map((em, eIdx) => (
                        <View key={eIdx} style={[styles.choreEarnedRow, { borderBottomColor: colors.border.default }]}>
                          <Text style={[styles.choreEarnedName, { color: colors.text.primary }]}>
                            👦 {em.memberName}：完成 {em.completedCount} 項
                          </Text>
                          <Text style={[styles.choreEarnedAmount, isDark && { color: '#FBBF24' }]}>NT$ {em.totalAmount}</Text>
                        </View>
                      ))}
                    </View>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => {
                        showCrossPlatformConfirm(
                          '核發零用錢獎勵',
                          `確定為 ${earnedMembers.map(e => `${e.memberName} (NT$ ${e.totalAmount})`).join('、')} 建立零用錢記帳嗎？`,
                          () => {
                            onClose();
                            onSettleAllowance?.(earnedMembers);
                          },
                          '確定發放'
                        );
                      }}
                      style={[styles.settleBtn, { backgroundColor: colors.brand.primary }]}
                    >
                      <Text style={styles.settleBtnIcon} maxFontSizeMultiplier={1.15}>💰</Text>
                      <Text style={[styles.settleBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.15}>
                        {earnedMembers.length === 1
                          ? `核發零用錢給 ${earnedMembers[0].memberName} ($${totalEarnedAmount})`
                          : `一鍵全發零用錢 (共 $${totalEarnedAmount} / ${earnedMembers.length}人分流記帳)`}
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      onClose();
                      onSettleOrder(summary.totalAmount, summary.storeName);
                    }}
                    style={[styles.settleBtn, { backgroundColor: colors.brand.primary }]}
                  >
                    <Text style={styles.settleBtnIcon} maxFontSizeMultiplier={1.15}>✓</Text>
                    <Text style={[styles.settleBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.15}>任務全部完成！一鍵歸檔</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              (() => {
                const settleStats = getGroupOrderSettlementStats(summary);
                return (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      onClose();
                      onSettleOrder(settleStats.effectiveAmount, summary.storeName);
                    }}
                    style={[
                      styles.settleBtn,
                      { backgroundColor: colors.brand.primary },
                    ]}
                  >
                    <Text style={styles.settleBtnIcon} maxFontSizeMultiplier={1.15}>{isParcel ? '📦' : (isGrocery ? '🛒' : '💰')}</Text>
                    <Text style={[styles.settleBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.15}>
                      {isParcel
                        ? `結單／領齊了！前往辦妥與核對 ${settleStats.hasEffectiveAmount ? `($${settleStats.effectiveAmount})` : ''}`
                        : (isGrocery
                            ? `結帳買齊了！前往辦妥與結算 ${settleStats.hasEffectiveAmount ? `($${settleStats.effectiveAmount})` : ''}`
                            : `買好了！前往辦妥與結算 ${settleStats.hasEffectiveAmount ? `($${settleStats.effectiveAmount})` : ''}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })()
            )}
          </View>
        </View>
        </SafeAreaView>
      </SafeAreaProvider>

      {/* 指派與換人彈窗選單 */}
      <Modal
        visible={pickingItem !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPickingItem(null)}
      >
        <TouchableOpacity
          style={styles.pickerBackdrop}
          activeOpacity={1}
          onPress={() => setPickingItem(null)}
        >
          <View style={[styles.pickerDialog, { backgroundColor: colors.background.modal, borderColor: colors.border.default }]}>
            <Text style={[styles.pickerTitle, { color: colors.text.primary }]} numberOfLines={1}>
              {isChore
                ? `${isScholarship ? '🏆' : '🧹'} 指派負責人 · ${pickingItem?.itemName}`
                : isGrocery
                ? `🛒 登記採買人 · ${pickingItem?.itemName}`
                : isParcel
                ? `📦 包裹所屬人 · ${pickingItem?.itemName}`
                : `🧋 點餐人 · ${pickingItem?.itemName}`}
            </Text>
            <Text style={[styles.pickerSubtitle, { color: colors.text.muted }]}>
              {isChore
                ? '選擇此項目的認領成員（完成後獎勵將計入該成員）：'
                : isGrocery
                ? '選擇這是誰想買或由誰負責採買：'
                : isParcel
                ? '選擇此包裹是誰的或由誰代領：'
                : '選擇這份餐點是哪位家人的，也可以點下方按鈕直接修改餐點：'}
            </Text>

            <View style={styles.pickerMemberList}>
              {/* 快捷直達修改品項與金額 */}
              <TouchableOpacity
                onPress={() => {
                  const target = pickingItem;
                  setPickingItem(null);
                  if (target) {
                    handleOpenEdit(target);
                  }
                }}
                style={[
                  styles.pickerMemberItem,
                  {
                    backgroundColor: colors.brand.primarySubtle,
                    borderColor: colors.brand.primaryBorder,
                    borderWidth: 1,
                    marginBottom: 10,
                  },
                ]}
              >
                <Text style={[styles.pickerMemberText, { color: colors.brand.primaryText, fontWeight: '700' }]}>
                  {isChore
                    ? '✏️ 修改任務名稱或獎勵金額 ›'
                    : isGrocery
                    ? '✏️ 修改採買品名、規格或金額 ›'
                    : isParcel
                    ? '✏️ 修改包裹名稱、備註或金額 ›'
                    : '✏️ 修改此項餐點品名、規格、金額或刪除 ›'}
                </Text>
              </TouchableOpacity>

              {members.map((member: any) => {
                const isCurrent = Boolean(pickingItem?.memberName) && getVoterCanonicalKey(pickingItem?.memberName) === getVoterCanonicalKey(member.display_name);
                const roleSuffix = isCurrent
                  ? isChore
                    ? '（目前負責人）'
                    : isGrocery
                    ? '（目前登記人）'
                    : isParcel
                    ? '（目前所屬人）'
                    : '（目前點餐人）'
                  : '';
                return (
                  <TouchableOpacity
                    key={member.id}
                    onPress={() => {
                      if (pickingItem) {
                        onUpdateItemMember?.(
                          pickingItem.lineIndex,
                          normalizeStoredVoterName(member.display_name) || member.display_name
                        );
                      }
                      setPickingItem(null);
                    }}
                    style={[
                      styles.pickerMemberItem,
                      isCurrent
                        ? { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primary }
                        : { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pickerMemberText,
                        { color: isCurrent ? colors.brand.primaryText : colors.text.primary },
                        isCurrent && { fontWeight: '800' },
                      ]}
                    >
                      👤 {member.display_name} {roleSuffix}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                onPress={() => {
                  if (pickingItem) {
                    onUpdateItemMember?.(pickingItem.lineIndex, '');
                  }
                  setPickingItem(null);
                }}
                style={[
                  styles.pickerMemberItem,
                  styles.pickerUnclaimItem,
                  isDark && {
                    backgroundColor: 'rgba(239, 68, 68, 0.16)',
                    borderColor: 'rgba(239, 68, 68, 0.4)',
                  },
                ]}
              >
                <Text style={[styles.pickerUnclaimText, isDark && { color: '#FCA5A5' }]}>
                  {isChore
                    ? '❌ 取消認領（退回未分配大家搶）'
                    : isGrocery
                    ? '👥 設為全家採買（公用）'
                    : isParcel
                    ? '👥 設為家庭共用包裹'
                    : '👥 設為全家共享（不綁特定人）'}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={() => setPickingItem(null)}
              style={[
                styles.pickerCloseBtn,
                { backgroundColor: colors.background.cardSubtle, borderWidth: 1, borderColor: colors.border.default },
              ]}
            >
              <Text style={[styles.pickerCloseBtnText, { color: colors.text.secondary }]}>關閉</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* 投票代表身份切換選單 */}
      <Modal
        visible={isVoterPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsVoterPickerOpen(false)}
      >
        <TouchableOpacity
          style={styles.pickerBackdrop}
          activeOpacity={1}
          onPress={() => setIsVoterPickerOpen(false)}
        >
          <View style={[styles.pickerDialog, { backgroundColor: colors.background.modal, borderColor: colors.border.default }]}>
            <Text style={[styles.pickerTitle, { color: colors.text.primary }]}>
              切換投票代表
            </Text>
            <Text style={[styles.pickerSubtitle, { color: colors.text.muted }]}>
              選擇代表哪位家庭成員投下選票（方便替家中孩童代投）：
            </Text>

            <View style={styles.pickerMemberList}>
              {members.map((member: any) => {
                const cleanName = (member?.display_name || '').replace(/\s*[\(（]我[\)）]\s*$/, '').trim();
                const isCurrent = activeVoter === cleanName;
                const isMe = (currentUser?.display_name || '').replace(/\s*[\(（]我[\)）]\s*$/, '').trim() === cleanName;
                return (
                  <TouchableOpacity
                    key={member.id}
                    onPress={() => {
                      setActiveVoter(cleanName);
                      setIsVoterPickerOpen(false);
                    }}
                    style={[
                      styles.pickerMemberItem,
                      isCurrent
                        ? { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primary }
                        : { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pickerMemberText,
                        { color: isCurrent ? colors.brand.primaryText : colors.text.primary },
                        isCurrent && { fontWeight: '800' },
                      ]}
                    >
                      👤 {cleanName} {isMe ? '(我)' : ''} {isCurrent ? '（目前代表）' : ''}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              onPress={() => setIsVoterPickerOpen(false)}
              style={[
                styles.pickerCloseBtn,
                { backgroundColor: colors.background.cardSubtle, borderWidth: 1, borderColor: colors.border.default },
              ]}
            >
              <Text style={[styles.pickerCloseBtnText, { color: colors.text.secondary }]}>關閉</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* 修改看板項目與金額彈窗 (支援點餐／採買／包裹／家事與獎學金懸賞多模式文案) */}
      <Modal
        visible={editingItem !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingItem(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
          style={styles.editOverlay}
        >
          <TouchableOpacity
            style={styles.editBackdrop}
            activeOpacity={1}
            onPress={() => setEditingItem(null)}
          />
          <View style={[styles.editDialog, { backgroundColor: colors.background.modal, borderColor: colors.border.default }]}>
            {/* 標題列 */}
            <View style={[styles.editHeaderRow, { borderBottomColor: colors.border.default }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.editTitle, { color: colors.text.primary }]} numberOfLines={1}>
                  {isChore
                    ? (isScholarship ? `✏️ 修改懸賞項目 · ${editingItem?.itemName}` : `✏️ 修改任務項目 · ${editingItem?.itemName}`)
                    : isGrocery
                    ? `✏️ 修改採買項目 · ${editingItem?.itemName}`
                    : isParcel
                    ? `✏️ 修改包裹項目 · ${editingItem?.itemName}`
                    : `✏️ 修改點單 · ${editingItem?.itemName}`}
                </Text>
                <Text style={[styles.editSubtitle, { color: colors.text.muted }]}>
                  {isChore
                    ? '修改認領人、項目名稱、備註或懸賞金額，儲存後全家即時同步'
                    : isGrocery
                    ? '修改採買人、品項名稱、規格數量或金額，儲存後全家即時同步'
                    : isParcel
                    ? '修改所屬人、包裹名稱、取貨資訊或金額，儲存後全家即時同步'
                    : '修改餐點品名、規格或金額，儲存後全家即時同步'}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setEditingItem(null)} style={[styles.editCloseIconBtn, { backgroundColor: colors.background.cardSubtle }]}>
                <Text style={[styles.editCloseIconText, { color: colors.text.secondary }]}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.editBodyScroll} keyboardShouldPersistTaps="handled">
              {/* 1. 認領人／負責人切換 */}
              <Text style={[styles.editLabel, { color: colors.text.secondary }]}>
                {isChore
                  ? '認領人／負責人：'
                  : isGrocery
                  ? '採買人／許願人：'
                  : isParcel
                  ? '所屬人／代領人：'
                  : '點餐人／負責人：'}
              </Text>
              <HorizontalScrollView
                showScrollHints
                scrollHintBgColor={colors.background.modal}
                showsHorizontalScrollIndicator={false}
                style={styles.memberScrollRow}
              >
                {isChore && (
                  <TouchableOpacity
                    onPress={() => setEditMember('')}
                    style={[
                      styles.memberPill,
                      editMember === ''
                        ? { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primary }
                        : { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                    ]}
                  >
                    <Text
                      style={[
                        styles.memberPillText,
                        { color: editMember === '' ? colors.brand.primaryText : colors.text.secondary },
                        editMember === '' && { fontWeight: '800' },
                      ]}
                    >
                      🙋 待認領
                    </Text>
                  </TouchableOpacity>
                )}
                {members.map((member: any) => {
                  const isSelected = Boolean(editMember) && getVoterCanonicalKey(editMember) === getVoterCanonicalKey(member.display_name);
                  return (
                    <TouchableOpacity
                      key={member.id}
                      onPress={() => setEditMember(normalizeStoredVoterName(member.display_name) || member.display_name)}
                      style={[
                        styles.memberPill,
                        isSelected
                          ? { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primary }
                          : { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                      ]}
                    >
                      <Text
                        style={[
                          styles.memberPillText,
                          { color: isSelected ? colors.brand.primaryText : colors.text.secondary },
                          isSelected && { fontWeight: '800' },
                        ]}
                      >
                        👤 {member.display_name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </HorizontalScrollView>

              {/* 2. 項目名稱 */}
              <Text style={[styles.editLabel, { color: colors.text.secondary }]}>
                {isChore
                  ? (isScholarship ? '獎勵項目／科目名稱：' : '任務名稱：')
                  : isGrocery
                  ? '採買品項名稱：'
                  : isParcel
                  ? '包裹／商品名稱：'
                  : '餐點品項名稱：'}
              </Text>
              <TextInput
                style={[
                  styles.editInput,
                  {
                    backgroundColor: colors.background.input,
                    borderColor: colors.border.default,
                    color: colors.text.primary,
                  },
                ]}
                value={editItemName}
                onChangeText={setEditItemName}
                placeholder={
                  isChore
                    ? (isScholarship ? '例如：地球科學、班排第一、英文' : '例如：洗碗擦餐桌、倒垃圾')
                    : isGrocery
                    ? '例如：全脂鮮奶、衛生紙'
                    : isParcel
                    ? '例如：蝦皮包裹、濕紙巾箱購'
                    : '例如：蛋、波霸紅茶拿鐵、排骨便當'
                }
                placeholderTextColor={colors.text.muted}
              />

              {/* 3. 備註／規格 */}
              <Text style={[styles.editLabel, { color: colors.text.secondary }]}>
                {isChore
                  ? (isScholarship ? '分數／條件／備註：' : '任務條件／備註：')
                  : isGrocery
                  ? '數量／規格／備註：'
                  : isParcel
                  ? '取貨超商／末三碼／備註：'
                  : '規格／甜度冰塊／備註：'}
              </Text>
              <TextInput
                style={[
                  styles.editInput,
                  {
                    backgroundColor: colors.background.input,
                    borderColor: colors.border.default,
                    color: colors.text.primary,
                  },
                ]}
                value={editSpecs}
                onChangeText={setEditSpecs}
                placeholder={
                  isChore
                    ? (isScholarship ? '例如：100分、進步獎、待審核' : '例如：週末前完成、客廳')
                    : isGrocery
                    ? '例如：2瓶、家庭號、特價才買'
                    : isParcel
                    ? '例如：7-11取貨、末三碼123、已付款免付'
                    : '例如：微糖微冰、大杯、加辣'
                }
                placeholderTextColor={colors.text.muted}
              />
              <HorizontalScrollView
                showScrollHints
                scrollHintBgColor={colors.background.modal}
                showsHorizontalScrollIndicator={false}
                style={styles.quickTagsRow}
              >
                {(isChore
                  ? (isScholarship
                      ? ['100分', '95+分', '90+分', '進步獎', '待審核']
                      : ['週末前完成', '加碼獎勵', '客廳', '浴室', '已檢查'])
                  : isGrocery
                  ? ['1份', '2份', '家庭號', '特價才買', '低脂', '無糖']
                  : isParcel
                  ? ['已付款免付', '貨到付款', '7-11取貨', '全家取貨', '蝦皮店到店', '管理室']
                  : ['微糖微冰', '無糖微冰', '無糖少冰', '全糖正常冰', '大杯', '中杯', '熱飲', '加辣', '不要辣', '不要蔥', '加飯']
                ).map((tag) => (
                  <TouchableOpacity
                    key={tag}
                    onPress={() => {
                      if (!editSpecs) setEditSpecs(tag);
                      else if (!editSpecs.includes(tag)) setEditSpecs(`${editSpecs}、${tag}`);
                    }}
                    style={[
                      styles.quickTagBtn,
                      { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                    ]}
                  >
                    <Text style={[styles.quickTagBtnText, { color: colors.text.secondary }]}>+{tag}</Text>
                  </TouchableOpacity>
                ))}
              </HorizontalScrollView>

              {/* 4. 金額 */}
              <Text style={[styles.editLabel, { color: colors.text.secondary }]}>
                {isChore ? '懸賞獎勵金額 (新台幣元)：' : '預估金額 (新台幣元)：'}
              </Text>
              <TextInput
                style={[
                  styles.editInput,
                  {
                    backgroundColor: colors.background.input,
                    borderColor: colors.border.default,
                    color: colors.text.primary,
                  },
                ]}
                value={editPriceStr}
                onChangeText={setEditPriceStr}
                placeholder={isChore ? '例如：50、100、500 (無獎金可填 0)' : '例如：36、60 (未填則預設為 0)'}
                keyboardType="numeric"
                placeholderTextColor={colors.text.muted}
              />
            </ScrollView>

            {/* 底部按鈕：刪除此項 / 儲存修改 */}
            <View style={[styles.editFooterRow, { borderTopColor: colors.border.default }]}>
              <TouchableOpacity
                onPress={() => {
                  showCrossPlatformConfirm(
                    isChore ? '刪除任務項目' : (isGrocery ? '刪除採買項目' : (isParcel ? '刪除包裹項目' : '刪除點單項目')),
                    `確定要刪除「${editingItem?.memberName ? `${editingItem.memberName}：` : ''}${editingItem?.itemName}」嗎？`,
                    () => {
                      if (editingItem) {
                        onDeleteItem?.(editingItem.lineIndex);
                      }
                      setEditingItem(null);
                    },
                    '確定刪除'
                  );
                }}
                style={[
                  styles.editDeleteBtn,
                  isDark && {
                    backgroundColor: 'rgba(239, 68, 68, 0.16)',
                    borderWidth: 1,
                    borderColor: 'rgba(239, 68, 68, 0.4)',
                  },
                ]}
              >
                <Text style={[styles.editDeleteBtnText, isDark && { color: '#FCA5A5' }]}>🗑️ 刪除此項</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  const cleanName = editItemName.trim();
                  if (!cleanName) {
                    showAlert('請輸入項目名稱', '項目名稱不能為空白喔！');
                    return;
                  }
                  const priceVal = parseInt(editPriceStr, 10);
                  const validPrice = !isNaN(priceVal) && priceVal > 0 ? priceVal : 0;

                  if (editingItem) {
                    onUpdateItem?.(editingItem.lineIndex, {
                      memberName: editMember,
                      itemName: cleanName,
                      specs: editSpecs.trim(),
                      price: validPrice,
                    });
                  }
                  setEditingItem(null);
                }}
                style={[styles.editSaveBtn, { backgroundColor: colors.brand.primary }]}
              >
                <Text style={[styles.editSaveBtnText, { color: colors.brand.onPrimary }]}>💾 儲存修改</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* 修改投票方案名稱彈窗 (僅限發起人於無人投票時或防呆確認後修改) */}
      <Modal
        visible={editingVoteOption !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingVoteOption(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
          style={styles.editOverlay}
        >
          <TouchableOpacity
            style={styles.editBackdrop}
            activeOpacity={1}
            onPress={() => setEditingVoteOption(null)}
          />
          <View style={[styles.editDialog, { backgroundColor: colors.background.modal, borderColor: colors.border.default }]}>
            <View style={[styles.editHeaderRow, { borderBottomColor: colors.border.default }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.editTitle, { color: colors.text.primary }]} numberOfLines={1}>
                  ✏️ 修改投票方案
                </Text>
                <Text style={[styles.editSubtitle, { color: colors.text.muted }]}>
                  編輯方案名稱、補充說明或參考金額
                </Text>
              </View>
              <TouchableOpacity onPress={() => setEditingVoteOption(null)} style={[styles.editCloseIconBtn, { backgroundColor: colors.background.cardSubtle }]}>
                <Text style={[styles.editCloseIconText, { color: colors.text.secondary }]}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={{ marginVertical: 14, gap: 12 }}>
              <View>
                <Text style={[styles.editLabel, { color: colors.text.secondary }]}>
                  候選方案名稱 *：
                </Text>
                <TextInput
                  style={[
                    styles.editInput,
                    {
                      backgroundColor: colors.background.input,
                      borderColor: colors.border.default,
                      color: colors.text.primary,
                    },
                  ]}
                  value={editVoteTitle}
                  onChangeText={setEditVoteTitle}
                  placeholder="例如：阿婆壽司、鍋神、宜蘭一日遊"
                  placeholderTextColor={colors.text.muted}
                  autoFocus
                />
              </View>

              <View>
                <Text style={[styles.editLabel, { color: colors.text.secondary }]}>
                  補充說明／備註 (選填)：
                </Text>
                <TextInput
                  style={[
                    styles.editInput,
                    {
                      backgroundColor: colors.background.input,
                      borderColor: colors.border.default,
                      color: colors.text.primary,
                    },
                  ]}
                  value={editVoteSpecs}
                  onChangeText={setEditVoteSpecs}
                  placeholder="例如：要先訂位、評價4.8星、下午場次"
                  placeholderTextColor={colors.text.muted}
                />
              </View>

              <View>
                <Text style={[styles.editLabel, { color: colors.text.secondary }]}>
                  參考金額 (選填，新台幣元)：
                </Text>
                <TextInput
                  style={[
                    styles.editInput,
                    {
                      backgroundColor: colors.background.input,
                      borderColor: colors.border.default,
                      color: colors.text.primary,
                    },
                  ]}
                  value={editVotePriceStr}
                  onChangeText={setEditVotePriceStr}
                  placeholder="例如：500 (選填，無金額可留空)"
                  keyboardType="numeric"
                  placeholderTextColor={colors.text.muted}
                />
              </View>
            </View>

            <View style={[styles.editFooterRow, { borderTopColor: colors.border.default }]}>
              <TouchableOpacity
                onPress={() => setEditingVoteOption(null)}
                style={[
                  styles.editDeleteBtn,
                  {
                    backgroundColor: colors.background.cardSubtle,
                    borderWidth: 1,
                    borderColor: colors.border.default,
                  },
                ]}
              >
                <Text style={[styles.editDeleteBtnText, { color: colors.text.secondary }]}>取消</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  const cleanTitle = editVoteTitle.trim();
                  if (!cleanTitle) {
                    showAlert('請輸入方案名稱', '方案名稱不能為空白喔！');
                    return;
                  }
                  const priceVal = parseInt(editVotePriceStr, 10);
                  const validPrice = !isNaN(priceVal) && priceVal > 0 ? priceVal : 0;
                  if (editingVoteOption) {
                    onUpdateVoteOption?.(editingVoteOption.lineIndex, {
                      title: cleanTitle,
                      specs: editVoteSpecs.trim(),
                      price: validPrice,
                    });
                  }
                  setEditingVoteOption(null);
                }}
                style={[styles.editSaveBtn, { backgroundColor: colors.brand.primary }]}
              >
                <Text style={[styles.editSaveBtnText, { color: colors.brand.onPrimary }]}>💾 儲存修改</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {onAppendItem && (
        <GroupOrderAppendModal
          visible={isInlineAppendOpen}
          useOverlay
          storeName={summary.storeName}
          mode={summary.mode}
          isScholarship={isScholarship}
          onClose={() => setIsInlineAppendOpen(false)}
          onAppend={(item) => onAppendItem(item)}
        />
      )}
    </Modal>
  );
};

const styles = StyleSheet.create({
  organizerHintRow: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  organizerHintText: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '500',
  },
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 8 : 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  storeIcon: {
    fontSize: 24,
    flexShrink: 0,
  },
  storeTitle: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '900',
    color: '#111827',
    flexShrink: 1,
  },
  storeSubtitle: {
    fontSize: 12.5,
    lineHeight: 17.5,
    color: '#6B7280',
    marginTop: 4,
  },
  quickAddBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  quickAddBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#2563EB',
  },
  closeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#E5E7EB',
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  headerCloseIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCloseIconText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#4B5563',
    lineHeight: 18,
  },
  summaryBoard: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginVertical: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  summaryCol: {
    flex: 1,
    alignItems: 'center',
  },
  divider: {
    width: 1,
    backgroundColor: '#E5E7EB',
    marginHorizontal: 8,
  },
  summaryLabel: {
    fontSize: 11.5,
    color: '#6B7280',
    marginBottom: 2,
    fontWeight: '600',
  },
  summaryBigNumber: {
    fontSize: 20,
    fontWeight: '900',
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  emptyText: {
    fontSize: 14,
    color: '#6B7280',
    textAlign: 'center',
    maxWidth: 280,
    lineHeight: 22,
  },
  orderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  orderCardChecked: {
    opacity: 0.65,
    backgroundColor: '#F3F4F6',
  },
  checkbox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  checkboxChecked: {
    backgroundColor: '#10B981',
    borderColor: '#10B981',
  },
  checkIcon: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 16,
  },
  cardContent: {
    flex: 1,
    minWidth: 0,
  },
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  cardMetaLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  cardMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  memberBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  memberBadgeText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#2563EB',
  },
  itemNameText: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '800',
    color: '#111827',
  },
  priceTag: {
    fontSize: 17,
    fontWeight: '800',
    color: '#059669',
  },
  specsRow: {
    marginTop: 5,
  },
  specsText: {
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '700',
    color: '#D97706',
  },
  sharedRepliesList: {
    marginTop: 7,
    gap: 5,
  },
  sharedReplyBubble: {
    borderLeftWidth: 3,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  sharedReplyText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
  },
  textStrike: {
    textDecorationLine: 'line-through',
  },
  footer: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  settleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#10B981',
    paddingVertical: 13,
    paddingHorizontal: 16,
    minWidth: 0,
    borderRadius: 14,
    gap: 8,
  },
  settleBtnIcon: {
    fontSize: 19,
    flexShrink: 0,
  },
  settleBtnText: {
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '800',
    color: '#FFFFFF',
    flexShrink: 1,
    textAlign: 'center',
  },
  claimBtn: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderStyle: 'dashed',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  claimBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#D97706',
  },
  choreFooterContent: {
    gap: 12,
  },
  choreEarnedList: {
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  choreEarnedRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  choreEarnedName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
    flex: 1,
    minWidth: 0,
  },
  choreEarnedAmount: {
    fontSize: 14,
    fontWeight: '900',
    color: '#D97706',
    flexShrink: 0,
  },
  pickerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  pickerDialog: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  pickerTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#111827',
    marginBottom: 4,
  },
  pickerSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    marginBottom: 16,
    lineHeight: 18,
  },
  pickerMemberList: {
    gap: 8,
    marginBottom: 16,
  },
  pickerMemberItem: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  pickerMemberItemActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B82F6',
  },
  pickerMemberText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#374151',
  },
  pickerMemberTextActive: {
    color: '#2563EB',
    fontWeight: '800',
  },
  pickerUnclaimItem: {
    backgroundColor: '#FFF1F2',
    borderColor: '#FECDD3',
  },
  pickerUnclaimText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#E11D48',
    textAlign: 'center',
  },
  pickerCloseBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
  },
  pickerCloseBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#6B7280',
  },
  deadlineBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    gap: 8,
  },
  deadlineBarUrgent: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  deadlineBarExpired: {
    backgroundColor: '#F3F4F6',
    borderColor: '#E5E7EB',
  },
  deadlineBarText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#2563EB',
  },
  deadlineBarTextUrgent: {
    color: '#DC2626',
    fontWeight: '900',
  },
  deadlineBarTextExpired: {
    color: '#6B7280',
    fontWeight: '700',
  },
  extendDeadlineBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
  },
  extendDeadlineBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#374151',
  },
  voteIdentityBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 4.5,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  voteIdentityText: {
    fontSize: 12.5,
    color: '#6B7280',
    fontWeight: '600',
  },
  voteIdentityBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  voteIdentityBadgeText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#2563EB',
  },
  voteCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  voteProgressFillBg: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
  },
  voteCardContent: {
    position: 'relative',
    zIndex: 1,
  },
  voteScoreInlineText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#6B7280',
  },
  compactVotersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
    marginTop: 6,
  },
  compactVoterPill: {
    backgroundColor: 'rgba(243, 244, 246, 0.85)',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 0.5,
    borderColor: 'rgba(209, 213, 219, 0.6)',
  },
  compactVoterPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  voteCardDecided: {
    borderColor: '#10B981',
    backgroundColor: '#F0FDF4',
  },
  voteRankTag: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  voteRankText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#4B5563',
  },
  voteTitleText: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '800',
    color: '#111827',
  },
  voteBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 7,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  voteBtnActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B82F6',
  },
  voteBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#374151',
  },
  voteBtnTextActive: {
    color: '#2563EB',
    fontWeight: '900',
  },
  voteProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  voteProgressBarBg: {
    flex: 1,
    height: 8,
    backgroundColor: '#E5E7EB',
    borderRadius: 4,
    overflow: 'hidden',
  },
  voteProgressBarFill: {
    height: '100%',
    backgroundColor: '#3B82F6',
    borderRadius: 4,
  },
  voteProgressText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
    minWidth: 70,
    textAlign: 'right',
  },
  votersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  voterPill: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  voterPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  votersEmptyText: {
    fontSize: 12,
    color: '#9CA3AF',
    fontStyle: 'italic',
  },
  voteFooterContent: {
    gap: 8,
  },
  voteFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  voteFooterBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 12,
    gap: 6,
  },
  voteFooterBtnIcon: {
    fontSize: 17,
    flexShrink: 0,
  },
  voteFooterBtnText: {
    fontSize: 14.5,
    lineHeight: 19,
    fontWeight: '800',
    color: '#FFFFFF',
    flexShrink: 1,
    textAlign: 'center',
  },
  voteWaitingBox: {
    backgroundColor: '#F3F4F6',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  voteWaitingText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
    textAlign: 'center',
  },
  itemEditBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  itemEditBtnText: {
    fontSize: 13,
  },
  editOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  editBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  editDialog: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '85%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 8,
  },
  editHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  editTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  editSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  editCloseIconBtn: {
    padding: 6,
    marginLeft: 8,
  },
  editCloseIconText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#9CA3AF',
  },
  editBodyScroll: {
    maxHeight: 380,
  },
  editLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
    marginTop: 10,
    marginBottom: 6,
  },
  memberScrollRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  memberPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginRight: 8,
  },
  memberPillActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B82F6',
  },
  memberPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B5563',
  },
  memberPillTextActive: {
    color: '#2563EB',
  },
  editInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111827',
    marginBottom: 4,
  },
  editInputDark: {
    backgroundColor: '#374151',
    borderColor: '#4B5563',
    color: '#F9FAFB',
  },
  quickTagsRow: {
    flexDirection: 'row',
    marginBottom: 8,
    marginTop: 4,
  },
  quickTagBtn: {
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginRight: 6,
  },
  quickTagBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  editFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    gap: 12,
  },
  editDeleteBtn: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    justifyContent: 'center',
    alignItems: 'center',
  },
  editDeleteBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#DC2626',
  },
  editSaveBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  editSaveBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
