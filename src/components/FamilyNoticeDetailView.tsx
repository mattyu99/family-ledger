import React, { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from './common/Text';
import { LiveToastBanner } from './LiveToastBanner';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { useLedger } from '../context/LedgerContext';
import {
  getVoterCanonicalKey,
  GroupOrderSummary,
  hasMemberVotedOption,
  normalizeStoredVoterName,
  resolveNoticeAckStatus,
} from '../lib/groupOrder';

const QUICK_NOTICE_REPLIES = [
  '收到！',
  '好喔沒問題',
  '我晚點處理',
  '謝謝提醒',
];

export interface FamilyNoticeDetailViewProps {
  summary: GroupOrderSummary;
  rawTitle?: string;
  isOrganizer?: boolean;
  noticeTxMeta?: {
    paid_by?: string;
    creator_id?: string;
    transacted_at?: string;
    is_settled?: boolean;
  };
  onClose: () => void;
  onToggleAck: (memberName: string) => void | Promise<void>;
  onSendReply: (memberName: string, replyText: string) => void | Promise<void>;
  onSettleNotice: () => void | Promise<void>;
}

function formatNoticeTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}/${day} ${hh}:${mm}`;
}

export const FamilyNoticeDetailView: React.FC<FamilyNoticeDetailViewProps> = ({
  summary,
  isOrganizer = false,
  noticeTxMeta,
  onClose,
  onToggleAck,
  onSendReply,
  onSettleNotice,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const { currentUser, members, isOwner, isAdminMode, liveToast, dismissLiveToast } = useLedger();

  const [replyInput, setReplyInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const notice = summary.noticeInfo;
  const isImportant = Boolean(notice?.isImportant);

  const myName =
    normalizeStoredVoterName(currentUser?.custom_name || currentUser?.display_name) || '家人';

  const senderProfile = useMemo(() => {
    if (noticeTxMeta?.paid_by) {
      const found = members.find((m) => m.id === noticeTxMeta.paid_by);
      if (found) return found;
    }
    if (noticeTxMeta?.creator_id) {
      const found = members.find((m) => m.id === noticeTxMeta.creator_id);
      if (found) return found;
    }
    return null;
  }, [members, noticeTxMeta?.paid_by, noticeTxMeta?.creator_id]);

  const ackStatus = useMemo(() => {
    if (!notice) return null;
    return resolveNoticeAckStatus({
      tx: {
        paid_by: noticeTxMeta?.paid_by || '',
        creator_id: noticeTxMeta?.creator_id || '',
        is_settled: Boolean(noticeTxMeta?.is_settled),
      },
      notice,
      members,
      currentUser,
    });
  }, [notice, noticeTxMeta, members, currentUser]);

  const senderAvatar = (senderProfile?.custom_avatar || senderProfile?.avatar_url || '👤').trim() || '👤';
  const senderDisplayName = ackStatus?.senderName || normalizeStoredVoterName(senderProfile?.custom_name || senderProfile?.display_name) || '家人';
  const formattedTime = formatNoticeTime(noticeTxMeta?.transacted_at);

  const canSettle = Boolean(
    !noticeTxMeta?.is_settled && (isOrganizer || isOwner || isAdminMode || ackStatus?.isCurrentUserSender)
  );

  const handleToggleMyAck = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onToggleAck(myName);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitReply = async (textOverride?: string) => {
    const clean = (textOverride ?? replyInput).trim();
    if (!clean || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSendReply(myName, clean);
      if (textOverride === undefined) {
        setReplyInput('');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderBodyWithLinks = (content: string) => {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = content.split(urlRegex);
    if (parts.length === 1) return content;
    return parts.map((part, idx) => {
      if (/^https?:\/\//i.test(part)) {
        return (
          <Text
            key={idx}
            style={styles.linkText}
            onPress={() => Linking.openURL(part).catch(() => {})}
          >
            {part}
          </Text>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const progressText = (() => {
    if (!notice || !ackStatus) return '';
    if (ackStatus.requiredMembers.length === 0) {
      return ackStatus.allAckedMembers.length > 0
        ? `👌 ${ackStatus.allAckedMembers.length} 人已收到`
        : '尚未有人按收到';
    }
    if (ackStatus.isAllTargetAcked) {
      return notice.isAllFamily ? '✅ 全體家人皆已收到' : '✅ 指定家人已全員收到';
    }
    return `👌 ${ackStatus.ackedRequiredMembers.length}/${ackStatus.requiredMembers.length} 位${notice.isAllFamily ? '家人' : '指定家人'}已收到`;
  })();

  const extraNonTargetAcked = useMemo(() => {
    if (!ackStatus) return [];
    const reqKeys = new Set(ackStatus.requiredMembers.map((n) => getVoterCanonicalKey(n)));
    return ackStatus.allAckedMembers.filter((n) => !reqKeys.has(getVoterCanonicalKey(n)));
  }, [ackStatus]);

  const insets = useSafeAreaInsets();
  const headerPaddingTop =
    Platform.OS === 'web'
      ? 14
      : Math.max(insets.top, Platform.OS === 'android' ? Math.max(StatusBar.currentHeight || 0, 28) : 0) + 14;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background.canvas }]} edges={['bottom', 'left', 'right']}>
      <LiveToastBanner toast={liveToast} onDismiss={dismissLiveToast} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* 頂部標頭 */}
        <View style={[styles.header, isImportant && styles.headerImportant, { paddingTop: headerPaddingTop }]}>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerIcon} maxFontSizeMultiplier={1.15}>
              {isImportant ? '🚨' : '📢'}
            </Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={[styles.headerTitle, isImportant && styles.headerTitleImportant]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.12}
              >
                {isImportant ? '重要家庭留言' : '家庭留言'}
              </Text>
              <Text style={styles.headerMeta} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                {senderAvatar} {senderDisplayName} 發佈{formattedTime ? ` · ${formattedTime}` : ''}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.closeBtnText} maxFontSizeMultiplier={1.08}>關閉</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* 標籤列：重要度 ＋ 通知對象 */}
          <View style={styles.badgeRow}>
            {isImportant && (
              <View style={styles.importantBadge}>
                <Text style={styles.importantBadgeText} maxFontSizeMultiplier={1.08}>
                  🚨 重要公告
                </Text>
              </View>
            )}
            <View style={styles.targetBadge}>
              <Text style={styles.targetBadgeText} maxFontSizeMultiplier={1.08}>
                {notice && !notice.isAllFamily && notice.targetNames.length > 0
                  ? `🎯 給 ${notice.targetNames.join('、')}`
                  : '🌐 全體家人'}
              </Text>
            </View>
            {noticeTxMeta?.is_settled && (
              <View style={styles.settledBadge}>
                <Text style={styles.settledBadgeText} maxFontSizeMultiplier={1.08}>
                  ✅ 已結案留存
                </Text>
              </View>
            )}
          </View>

          {/* 醒目正文卡 */}
          <View style={[styles.bodyCard, isImportant && styles.bodyCardImportant]}>
            <Text style={styles.bodyText} selectable maxFontSizeMultiplier={1.2}>
              {renderBodyWithLinks(notice?.bodyText || summary.storeName || '（無內容）')}
            </Text>
          </View>

          {/* 簽收確認大按鈕（發佈者且非指定對象改為狀態提示） */}
          {!noticeTxMeta?.is_settled && ackStatus && (
            ackStatus.isCurrentUserSender && !ackStatus.isCurrentUserTarget ? (
              <View style={styles.senderHintBox}>
                <Text style={styles.senderHintText} maxFontSizeMultiplier={1.1}>
                  📣 您是這則留言的發佈者，下方可即時查看家人的簽收狀態與回覆。
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                style={[
                  styles.ackMainBtn,
                  ackStatus.hasCurrentUserAcked
                    ? styles.ackMainBtnDone
                    : isImportant
                    ? styles.ackMainBtnImportant
                    : styles.ackMainBtnPrimary,
                ]}
                activeOpacity={0.8}
                disabled={isSubmitting}
                onPress={handleToggleMyAck}
              >
                <Text
                  style={[
                    styles.ackMainBtnText,
                    ackStatus.hasCurrentUserAcked && styles.ackMainBtnDoneText,
                  ]}
                  maxFontSizeMultiplier={1.12}
                >
                  {ackStatus.hasCurrentUserAcked
                    ? '✅ 我已收到（點此取消）'
                    : '👌 我已收到'}
                </Text>
              </TouchableOpacity>
            )
          )}

          {/* 成員簽收狀態看板 */}
          {ackStatus && (
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle} maxFontSizeMultiplier={1.1}>
                  👌 簽收狀態
                </Text>
                <Text
                  style={[
                    styles.progressText,
                    ackStatus.isAllTargetAcked && styles.progressTextDone,
                  ]}
                  maxFontSizeMultiplier={1.08}
                >
                  {progressText}
                </Text>
              </View>

              <View style={styles.ackChipWrap}>
                {ackStatus.requiredMembers.map((name) => {
                  const isAcked = hasMemberVotedOption(ackStatus.allAckedMembers, name);
                  return (
                    <View
                      key={name}
                      style={[
                        styles.ackMemberChip,
                        isAcked ? styles.ackMemberChipDone : styles.ackMemberChipPending,
                      ]}
                    >
                      <Text
                        style={[
                          styles.ackMemberChipText,
                          isAcked ? styles.ackMemberChipTextDone : styles.ackMemberChipTextPending,
                        ]}
                        maxFontSizeMultiplier={1.08}
                      >
                        {isAcked ? '✅' : '⏳'} {name}
                      </Text>
                    </View>
                  );
                })}
                {extraNonTargetAcked.map((name) => (
                  <View key={`extra-${name}`} style={[styles.ackMemberChip, styles.ackMemberChipDone]}>
                    <Text style={[styles.ackMemberChipText, styles.ackMemberChipTextDone]} maxFontSizeMultiplier={1.08}>
                      ✅ {name}（已閱）
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* 家人補充回覆區 */}
          <View style={styles.sectionCard}>
            <Text style={[styles.sectionTitle, { marginBottom: 8 }]} maxFontSizeMultiplier={1.1}>
              💬 家人回覆{notice && notice.replies.length > 0 ? ` (${notice.replies.length})` : ''}
            </Text>

            {notice && notice.replies.length > 0 ? (
              <View style={styles.repliesList}>
                {notice.replies.map((r, idx) => (
                  <View key={`${r.memberName}-${idx}`} style={styles.replyBubble}>
                    <Text style={styles.replyText} maxFontSizeMultiplier={1.12}>
                      <Text style={styles.replyAuthor}>{r.memberName}</Text>：{r.text}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.emptyReplyHint} maxFontSizeMultiplier={1.08}>
                目前尚無補充回覆，有需要可在下方留言給家人喔。
              </Text>
            )}

            {!noticeTxMeta?.is_settled && (
              <>
                <View style={styles.quickReplyRow}>
                  {QUICK_NOTICE_REPLIES.map((qr) => (
                    <TouchableOpacity
                      key={qr}
                      style={styles.quickReplyChip}
                      activeOpacity={0.75}
                      disabled={isSubmitting}
                      onPress={() => handleSubmitReply(qr)}
                    >
                      <Text style={styles.quickReplyChipText} maxFontSizeMultiplier={1.08}>
                        {qr}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <View style={styles.replyInputRow}>
                  <TextInput
                    style={styles.replyInput}
                    value={replyInput}
                    onChangeText={setReplyInput}
                    placeholder={`以「${myName}」身份補充一句…`}
                    placeholderTextColor={colors.text.muted}
                    returnKeyType="send"
                    onSubmitEditing={() => handleSubmitReply()}
                    maxLength={120}
                  />
                  <TouchableOpacity
                    style={[
                      styles.replySendBtn,
                      !replyInput.trim() && styles.replySendBtnDisabled,
                    ]}
                    activeOpacity={0.8}
                    disabled={!replyInput.trim() || isSubmitting}
                    onPress={() => handleSubmitReply()}
                  >
                    <Text style={styles.replySendBtnText} maxFontSizeMultiplier={1.08}>
                      送出
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>

          {/* 結案封存按鈕 */}
          {canSettle && (
            <TouchableOpacity
              style={styles.settleBtn}
              activeOpacity={0.75}
              onPress={onSettleNotice}
            >
              <Text style={styles.settleBtnText} maxFontSizeMultiplier={1.08}>
                ✅ 事情已過 · 結案封存（保留歷史紀錄）
              </Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.default,
      backgroundColor: isDark ? colors.background.card : '#FFFBEB',
      gap: 10,
    },
    headerImportant: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
      borderBottomColor: isDark ? 'rgba(248, 113, 113, 0.35)' : '#FECACA',
    },
    headerTitleWrap: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minWidth: 0,
    },
    headerIcon: {
      fontSize: 28,
    },
    headerTitle: {
      fontSize: 19,
      fontWeight: '800',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    headerTitleImportant: {
      color: isDark ? '#FCA5A5' : '#DC2626',
    },
    headerMeta: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.text.secondary,
      marginTop: 2,
    },
    closeBtn: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    closeBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.primary,
    },
    scrollContent: {
      padding: 16,
      paddingBottom: 32,
      gap: 14,
    },
    badgeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    importantBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.25)' : '#FEE2E2',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FCA5A5',
    },
    importantBadgeText: {
      fontSize: 12,
      fontWeight: '800',
      color: isDark ? '#FCA5A5' : '#B91C1C',
    },
    targetBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    targetBadgeText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    settledBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#D1FAE5',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : '#6EE7B7',
    },
    settledBadgeText: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#6EE7B7' : '#047857',
    },
    bodyCard: {
      padding: 16,
      borderRadius: 16,
      backgroundColor: isDark ? colors.background.card : '#FFFFFF',
      borderWidth: 1.5,
      borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FCD34D',
    },
    bodyCardImportant: {
      borderColor: isDark ? 'rgba(248, 113, 113, 0.55)' : '#FCA5A5',
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.08)' : '#FFFFFF',
    },
    bodyText: {
      fontSize: 17,
      lineHeight: 26,
      fontWeight: '600',
      color: colors.text.primary,
    },
    linkText: {
      color: colors.brand.primaryText,
      textDecorationLine: 'underline',
    },
    senderHintBox: {
      padding: 12,
      borderRadius: 12,
      backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    senderHintText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text.secondary,
      textAlign: 'center',
    },
    ackMainBtn: {
      paddingVertical: 14,
      paddingHorizontal: 18,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    ackMainBtnPrimary: {
      backgroundColor: colors.brand.primary,
    },
    ackMainBtnImportant: {
      backgroundColor: isDark ? '#DC2626' : '#DC2626',
    },
    ackMainBtnDone: {
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
      borderWidth: 1.5,
      borderColor: isDark ? '#34D399' : '#10B981',
    },
    ackMainBtnText: {
      fontSize: 16.5,
      fontWeight: '800',
      color: '#FFFFFF',
    },
    ackMainBtnDoneText: {
      color: isDark ? '#6EE7B7' : '#047857',
    },
    sectionCard: {
      padding: 14,
      borderRadius: 14,
      backgroundColor: isDark ? colors.background.card : '#FFFFFF',
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
      marginBottom: 10,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    progressText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#B45309',
    },
    progressTextDone: {
      color: isDark ? '#6EE7B7' : '#059669',
    },
    ackChipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    ackMemberChip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
    },
    ackMemberChipDone: {
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5',
      borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : '#A7F3D0',
    },
    ackMemberChipPending: {
      backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
      borderColor: isDark ? colors.border.strong : '#CBD5E1',
    },
    ackMemberChipText: {
      fontSize: 13,
      fontWeight: '700',
    },
    ackMemberChipTextDone: {
      color: isDark ? '#6EE7B7' : '#047857',
    },
    ackMemberChipTextPending: {
      color: colors.text.secondary,
    },
    repliesList: {
      gap: 8,
      marginBottom: 12,
    },
    replyBubble: {
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
      borderLeftWidth: 3,
      borderLeftColor: colors.brand.primary,
      backgroundColor: colors.brand.primarySubtle,
    },
    replyText: {
      fontSize: 14,
      lineHeight: 20,
      color: colors.text.primary,
    },
    replyAuthor: {
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    emptyReplyHint: {
      fontSize: 13,
      color: colors.text.muted,
      marginBottom: 10,
    },
    quickReplyRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      paddingBottom: 10,
    },
    quickReplyChip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      backgroundColor: colors.brand.primarySubtle,
    },
    quickReplyChipText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    replyInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    replyInput: {
      flex: 1,
      minHeight: 42,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border.default,
      backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
      color: colors.text.primary,
      fontSize: 14,
    },
    replySendBtn: {
      minHeight: 42,
      paddingHorizontal: 16,
      borderRadius: 10,
      backgroundColor: colors.brand.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    replySendBtnDisabled: {
      opacity: 0.45,
    },
    replySendBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    settleBtn: {
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(52, 211, 153, 0.4)' : '#A7F3D0',
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
    },
    settleBtnText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: isDark ? '#6EE7B7' : '#047857',
    },
  });
