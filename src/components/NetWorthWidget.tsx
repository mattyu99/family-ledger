import React, { useState, useMemo } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { Text } from './common/Text';

import { useLedger } from '../context/LedgerContext';
import { usePrivacy } from '../context/PrivacyContext';
import { useTheme } from '../theme/ThemeContext';
import { useFontSize } from '../theme/FontSizeContext';
import { ThemeColors } from '../theme/colors';

export type NetWorthAssetCategory = 'banks' | 'cash' | 'storedValues' | 'creditCards';
export type AccountsManageTab = 'credit_card' | 'stored_value' | 'bank' | 'cash' | 'carrier';

type AssetCategoryKey = NetWorthAssetCategory;

export interface NetWorthWidgetProps {
  onOpenTransferModal: (options?: { preferredCategory?: 'banks' | 'cash'; targetMemberId?: string }) => void;
  onOpenAccountsManageModal: (initialTab?: AccountsManageTab) => void;
  onOpenReconcileModal?: (type: 'credit_card' | 'stored_value', accountId?: string) => void;
  filterMemberId?: string;
}

export const NetWorthWidget: React.FC<NetWorthWidgetProps> = ({
  onOpenTransferModal,
  onOpenAccountsManageModal,
  onOpenReconcileModal,
  filterMemberId,
}) => {
  const { getNetWorthSummary, members, currentUser, getMemberById, isOwner } = useLedger();
  const { isPrivacyMaskActive, togglePrivacyMask } = usePrivacy();
  const { isDark, colors } = useTheme();
  const { fontScale } = useFontSize();
  const isLargeFont = fontScale >= 1.12;
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [selectedCategory, setSelectedCategory] = useState<AssetCategoryKey | null>(null);
  const [prevFilterMemberId, setPrevFilterMemberId] = useState<string | undefined>(filterMemberId);

  if (prevFilterMemberId !== filterMemberId) {
    setPrevFilterMemberId(filterMemberId);
    if (selectedCategory !== null) {
      setSelectedCategory(null);
    }
  }

  // 主淨值隱私遮罩（6 碼點）
  const maskAmount = (num: number, prefix: string = 'NT$ '): string => {
    if (isPrivacyMaskActive) {
      return `${prefix}••••••`;
    }
    return `${prefix}${num.toLocaleString()}`;
  };

  // 分類卡片與帳戶明細隱私遮罩（統一 4 碼點）
  const maskCompactAmount = (num: number, prefix: string = 'NT$ '): string => {
    if (isPrivacyMaskActive) {
      return `${prefix}••••`;
    }
    return `${prefix}${num.toLocaleString()}`;
  };

  const isAll = !filterMemberId || filterMemberId === 'all';
  const targetMember = useMemo(() => {
    if (isAll) return undefined;
    return (
      (getMemberById ? getMemberById(filterMemberId) : members.find(m => m.id === filterMemberId)) ||
      (currentUser?.id === filterMemberId ? currentUser : undefined)
    );
  }, [isAll, members, currentUser, filterMemberId, getMemberById]);

  const isMe = useMemo(() => {
    if (isAll) return false;
    return (
      filterMemberId === currentUser?.id ||
      (!!currentUser?.display_name &&
        targetMember?.display_name?.trim().toLowerCase() === currentUser.display_name.trim().toLowerCase())
    );
  }, [isAll, filterMemberId, currentUser, targetMember]);

  const canManageCurrentScope = isOwner || isMe;

  const mappedAccountsManageTab: AccountsManageTab =
    selectedCategory === 'banks'
      ? 'bank'
      : selectedCategory === 'cash'
      ? 'cash'
      : selectedCategory === 'storedValues'
      ? 'stored_value'
      : 'credit_card';

  const manageBtnLabel = useMemo(() => {
    const prefix = canManageCurrentScope ? '⚙️ 管理' : '👁️ 查看';
    if (selectedCategory === 'banks') return `${prefix}銀行帳戶`;
    if (selectedCategory === 'cash') return `${prefix}現金皮夾`;
    if (selectedCategory === 'storedValues') return `${prefix}儲值卡`;
    if (selectedCategory === 'creditCards') return `${prefix}信用卡`;
    return `${prefix}帳戶`;
  }, [canManageCurrentScope, selectedCategory]);

  const leftActionConfig = useMemo(() => {
    if (selectedCategory === 'creditCards') {
      if (!onOpenReconcileModal) return null;
      return {
        label: '📊 信用卡對帳',
        onPress: () => onOpenReconcileModal('credit_card'),
      };
    }
    if (selectedCategory === 'storedValues') {
      if (!onOpenReconcileModal) return null;
      return {
        label: '📊 儲值卡對帳',
        onPress: () => onOpenReconcileModal('stored_value'),
      };
    }
    if (!canManageCurrentScope) {
      return null;
    }
    if (selectedCategory === 'banks' || selectedCategory === 'cash') {
      const preferredCategory = selectedCategory;
      return {
        label: '⇄ 帳戶互轉',
        onPress: () =>
          onOpenTransferModal({
            preferredCategory,
            targetMemberId: isAll ? undefined : filterMemberId,
          }),
      };
    }
    return {
      label: '⇄ 互轉 / 繳卡費',
      onPress: () =>
        onOpenTransferModal({
          targetMemberId: isAll ? undefined : filterMemberId,
        }),
    };
  }, [selectedCategory, onOpenReconcileModal, canManageCurrentScope, onOpenTransferModal, isAll, filterMemberId]);

  const summary = getNetWorthSummary(filterMemberId);
  const hasAccounts =
    summary.accounts.banks.length > 0 ||
    summary.accounts.cash.length > 0 ||
    summary.accounts.storedValues.length > 0 ||
    summary.accounts.creditCards.length > 0;

  const titleText = isAll
    ? '家庭財務淨值'
    : isMe
    ? '個人財務淨值'
    : `個人財務淨值 (${targetMember?.display_name || '指定成員'})`;

  const handleToggleExpand = () => {
    setIsExpanded(prev => {
      const next = !prev;
      if (!next) setSelectedCategory(null);
      return next;
    });
  };

  const handleToggleCategory = (key: AssetCategoryKey) => {
    setSelectedCategory(prev => (prev === key ? null : key));
  };

  const categoryDefs: Array<{
    key: AssetCategoryKey;
    icon: string;
    title: string;
    amountText: string;
    count: number;
    isLiability?: boolean;
  }> = [
    {
      key: 'banks',
      icon: '🏦',
      title: '銀行存款',
      amountText: maskCompactAmount(summary.bankTotal),
      count: summary.accounts.banks.length,
    },
    {
      key: 'cash',
      icon: '💵',
      title: '現金皮夾',
      amountText: maskCompactAmount(summary.cashTotal),
      count: summary.accounts.cash.length,
    },
    {
      key: 'storedValues',
      icon: '🚌',
      title: '儲值卡',
      amountText: maskCompactAmount(summary.storedValueTotal),
      count: summary.accounts.storedValues.length,
    },
    {
      key: 'creditCards',
      icon: '💳',
      title: '信用卡待繳',
      amountText: isPrivacyMaskActive
        ? summary.creditCardTotal > 0
          ? '-NT$ ••••'
          : 'NT$ ••••'
        : summary.creditCardTotal > 0
        ? `-NT$ ${summary.creditCardTotal.toLocaleString()}`
        : 'NT$ 0',
      count: summary.accounts.creditCards.length,
      isLiability: summary.creditCardTotal > 0,
    },
  ];

  const activeCategoryDef = categoryDefs.find(c => c.key === selectedCategory) || null;

  const activeAccountRows = useMemo(() => {
    if (!selectedCategory) return [];
    if (selectedCategory === 'banks') {
      return summary.accounts.banks.map(b => ({
        id: b.id,
        icon: '🏦',
        name: b.name,
        balanceText: maskCompactAmount(b.balance || 0),
        isDebt: false,
      }));
    }
    if (selectedCategory === 'cash') {
      return summary.accounts.cash.map(c => ({
        id: c.id,
        icon: '💵',
        name: c.name,
        balanceText: maskCompactAmount(c.balance || 0),
        isDebt: false,
      }));
    }
    if (selectedCategory === 'storedValues') {
      return summary.accounts.storedValues.map(sv => ({
        id: sv.id,
        icon: '🚌',
        name: sv.name,
        balanceText: maskCompactAmount(sv.balance || 0),
        isDebt: false,
      }));
    }
    return summary.accounts.creditCards.map(cc => ({
      id: cc.id,
      icon: '💳',
      name: cc.name,
      balanceText: isPrivacyMaskActive
        ? cc.outstandingDebt > 0
          ? '-NT$ ••••'
          : 'NT$ ••••'
        : cc.outstandingDebt > 0
        ? `-NT$ ${cc.outstandingDebt.toLocaleString()}`
        : '已結清 $0',
      isDebt: cc.outstandingDebt > 0,
    }));
  }, [selectedCategory, summary.accounts, isPrivacyMaskActive]);

  const renderCategoryCard = (cat: (typeof categoryDefs)[number]) => {
    const isSelected = selectedCategory === cat.key;
    const isLiabilityCard = !!cat.isLiability;
    return (
      <TouchableOpacity
        key={cat.key}
        style={[
          styles.gridCard,
          isLiabilityCard && styles.gridCardLiability,
          isSelected && (cat.key === 'creditCards' ? styles.gridCardLiabilityActive : styles.gridCardActive),
        ]}
        onPress={() => handleToggleCategory(cat.key)}
        activeOpacity={0.75}
      >
        <View style={styles.gridCardHeader}>
          <View style={styles.gridCardTitleGroup}>
            <Text style={styles.gridCardIcon}>{cat.icon}</Text>
            <Text
              style={[
                styles.gridCardTitle,
                isLargeFont && styles.gridCardTitleLargeFont,
                isSelected && { color: cat.key === 'creditCards' ? (isDark ? '#FCA5A5' : '#DC2626') : colors.brand.primaryText },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.08}
            >
              {isLargeFont ? `${cat.title}(${cat.count})` : `${cat.title} (${cat.count})`}
            </Text>
          </View>
          {(isSelected || cat.count > 0) && (
            <Text
              style={[
                styles.gridCardChevron,
                isSelected && { color: cat.key === 'creditCards' ? (isDark ? '#FCA5A5' : '#DC2626') : colors.brand.primaryText },
              ]}
              maxFontSizeMultiplier={1.08}
            >
              {isSelected ? '▴' : '▾'}
            </Text>
          )}
        </View>
        <Text
          style={[
            styles.gridCardAmount,
            isLiabilityCard && styles.gridCardAmountLiability,
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          maxFontSizeMultiplier={1.12}
        >
          {cat.amountText}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      {/* 兩列式標頭：第一列為滿版標題與控制鈕，第二列為淨值主金額與資產負債摘要 */}
      <TouchableOpacity
        style={styles.heroRow}
        onPress={handleToggleExpand}
        activeOpacity={0.85}
      >
        <View style={styles.heroHeaderRow}>
          <View style={styles.titleWrap}>
            <Text style={styles.titleIcon}>💎</Text>
            <Text
              style={styles.titleText}
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={1.12}
            >
              {titleText}
            </Text>
          </View>

          <View style={styles.heroHeaderActions}>
            <TouchableOpacity
              style={styles.eyeBtn}
              onPress={(e) => {
                e?.stopPropagation?.();
                togglePrivacyMask();
              }}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.eyeBtnText} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                {isPrivacyMaskActive ? '🔒 遮蔽' : '👁️ 顯示'}
              </Text>
            </TouchableOpacity>
            <View style={styles.expandTag}>
              <Text style={styles.expandTagText} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                {isExpanded ? '收起 ▲' : '詳情 ▼'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.heroBodyRow}>
          <Text
            style={styles.netWorthAmount}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            maxFontSizeMultiplier={1.15}
          >
            {maskAmount(summary.netWorth)}
          </Text>

          <View style={styles.heroRight}>
            <View style={styles.metricBadgeAsset}>
              <Text style={styles.metricLabelAsset} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                總資產
              </Text>
              <Text style={styles.metricValAsset} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                {isPrivacyMaskActive ? '+$••••' : `+$${summary.totalAssets.toLocaleString()}`}
              </Text>
            </View>

            <View style={styles.metricBadgeLiability}>
              <Text style={styles.metricLabelLiability} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                待繳負債
              </Text>
              <Text style={styles.metricValLiability} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                {isPrivacyMaskActive
                  ? summary.totalLiabilities > 0
                    ? '-$••••'
                    : '$••••'
                  : summary.totalLiabilities > 0
                  ? `-$${summary.totalLiabilities.toLocaleString()}`
                  : '$0'}
              </Text>
            </View>
          </View>
        </View>
      </TouchableOpacity>

      {/* 展開之四大資產負債分類明細（方案 A：點選分類卡才展開該類清單） */}
      {isExpanded && (
        <View style={styles.detailSection}>
          <View style={styles.gridRow}>
            {renderCategoryCard(categoryDefs[0])}
            {renderCategoryCard(categoryDefs[1])}
          </View>

          <View style={[styles.gridRow, { marginTop: 8 }]}>
            {renderCategoryCard(categoryDefs[2])}
            {renderCategoryCard(categoryDefs[3])}
          </View>

          {/* 依選取分類展開單類帳戶明細 */}
          {!hasAccounts ? (
            <View style={styles.emptyAccountBox}>
              <Text style={styles.emptyAccountText} maxFontSizeMultiplier={1.1}>
                {isAll
                  ? '目前尚未建立任何支付卡片或帳戶'
                  : `目前尚未為「${targetMember?.display_name || '此成員'}」設定專屬帳戶或卡片`}
              </Text>
            </View>
          ) : !activeCategoryDef ? (
            <View style={styles.categoryHintBox}>
              <Text
                style={styles.categoryHintText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={1.08}
              >
                👆 點選上方分類卡片查看帳戶明細
              </Text>
            </View>
          ) : (
            <View style={styles.accountListMini}>
              <View style={styles.miniListHeader}>
                <Text
                  style={styles.miniListHeaderTitle}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.1}
                >
                  {activeCategoryDef.icon} {activeCategoryDef.title} ({activeAccountRows.length})
                </Text>
                <TouchableOpacity
                  style={styles.miniListCollapseBtn}
                  onPress={() => setSelectedCategory(null)}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Text style={styles.miniListCollapseText} maxFontSizeMultiplier={1.08}>
                    收起 ▴
                  </Text>
                </TouchableOpacity>
              </View>

              {activeAccountRows.length === 0 ? (
                <Text style={styles.miniListEmptyText} maxFontSizeMultiplier={1.1}>
                  此分類尚無帳戶
                </Text>
              ) : (
                activeAccountRows.map((row, index) => {
                  const canDirectReconcile =
                    (selectedCategory === 'creditCards' || selectedCategory === 'storedValues') &&
                    !!onOpenReconcileModal;
                  const rowStyles = [
                    styles.miniAccountRow,
                    index % 2 === 1 && styles.miniAccountRowAlt,
                    index < activeAccountRows.length - 1 && styles.miniAccountRowDivider,
                  ];
                  const rowContent = (
                    <>
                      <View style={styles.miniAccLeft}>
                        <Text style={styles.miniAccIcon}>{row.icon}</Text>
                        <Text
                          style={styles.miniAccName}
                          numberOfLines={1}
                          ellipsizeMode="tail"
                          maxFontSizeMultiplier={1.1}
                        >
                          {row.name}
                        </Text>
                      </View>
                      <View style={styles.miniAccRight}>
                        <Text
                          style={[
                            styles.miniAccBalance,
                            row.isDebt && { color: isDark ? '#F87171' : '#EF4444' },
                          ]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.1}
                        >
                          {row.balanceText}
                        </Text>
                        {canDirectReconcile && (
                          <Text style={styles.miniAccChevron} maxFontSizeMultiplier={1.08}>
                            ›
                          </Text>
                        )}
                      </View>
                    </>
                  );

                  if (canDirectReconcile) {
                    return (
                      <TouchableOpacity
                        key={row.id}
                        style={rowStyles}
                        onPress={() =>
                          onOpenReconcileModal(
                            selectedCategory === 'storedValues' ? 'stored_value' : 'credit_card',
                            row.id
                          )
                        }
                        activeOpacity={0.7}
                      >
                        {rowContent}
                      </TouchableOpacity>
                    );
                  }

                  return (
                    <View key={row.id} style={rowStyles}>
                      {rowContent}
                    </View>
                  );
                })
              )}
            </View>
          )}

          {/* 快捷操作按鈕列 */}
          <View style={styles.actionButtonsRow}>
            {leftActionConfig && (
              <TouchableOpacity
                style={styles.transferBtn}
                onPress={leftActionConfig.onPress}
                activeOpacity={0.8}
              >
                <Text
                  style={styles.transferBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                  maxFontSizeMultiplier={1.08}
                >
                  {leftActionConfig.label}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.manageBtn}
              onPress={() => onOpenAccountsManageModal(mappedAccountsManageTab)}
              activeOpacity={0.8}
            >
              <Text
                style={styles.manageBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                maxFontSizeMultiplier={1.08}
              >
                {manageBtnLabel}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      backgroundColor: colors.background.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border.default,
      marginBottom: 0,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 3,
      elevation: 2,
    },
    heroRow: {
      padding: 14,
      gap: 10,
    },
    heroHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    titleWrap: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    titleIcon: {
      fontSize: 16,
    },
    titleText: {
      flex: 1,
      minWidth: 0,
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.muted,
    },
    heroHeaderActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    eyeBtn: {
      backgroundColor: colors.background.cardSubtle,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    eyeBtnText: {
      fontSize: 10.5,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    expandTag: {
      backgroundColor: colors.background.cardSubtle,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    expandTagText: {
      fontSize: 10.5,
      fontWeight: '600',
      color: colors.text.muted,
    },
    heroBodyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    netWorthAmount: {
      flex: 1,
      minWidth: 0,
      fontSize: 20,
      fontWeight: '800',
      color: colors.text.primary,
    },
    heroRight: {
      alignItems: 'flex-end',
      gap: 4,
      flexShrink: 0,
    },
    metricBadgeAsset: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#DCFCE7',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
    },
    metricLabelAsset: {
      fontSize: 10,
      fontWeight: '600',
      color: isDark ? '#4ADE80' : '#15803D',
    },
    metricValAsset: {
      fontSize: 11,
      fontWeight: '800',
      color: isDark ? '#4ADE80' : '#15803D',
    },
    metricBadgeLiability: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEE2E2',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
    },
    metricLabelLiability: {
      fontSize: 10,
      fontWeight: '600',
      color: isDark ? '#F87171' : '#DC2626',
    },
    metricValLiability: {
      fontSize: 11,
      fontWeight: '800',
      color: isDark ? '#F87171' : '#DC2626',
    },
    detailSection: {
      paddingHorizontal: 14,
      paddingBottom: 14,
      borderTopWidth: 1,
      borderTopColor: colors.border.default,
      paddingTop: 12,
    },
    gridRow: {
      flexDirection: 'row',
      gap: 8,
    },
    gridCard: {
      flex: 1,
      minWidth: 0,
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 10,
      paddingVertical: 9,
      paddingHorizontal: 9,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    gridCardActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    gridCardLiability: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.05)' : '#FFF5F5',
      borderColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FED7D7',
    },
    gridCardLiabilityActive: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEE2E2',
      borderColor: isDark ? '#F87171' : '#EF4444',
    },
    gridCardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 2,
      marginBottom: 4,
    },
    gridCardTitleGroup: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
    },
    gridCardIcon: {
      fontSize: 13,
    },
    gridCardTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
    },
    gridCardTitleLargeFont: {
      fontSize: 10,
    },
    gridCardChevron: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.text.muted,
      flexShrink: 0,
    },
    gridCardAmount: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    gridCardAmountLiability: {
      color: isDark ? '#F87171' : '#DC2626',
    },
    categoryHintBox: {
      marginTop: 10,
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderRadius: 8,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      alignItems: 'center',
    },
    categoryHintText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
    },
    accountListMini: {
      marginTop: 10,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border.default,
    },
    miniListHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
      gap: 8,
    },
    miniListHeaderTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    miniListCollapseBtn: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      flexShrink: 0,
    },
    miniListCollapseText: {
      fontSize: 10.5,
      fontWeight: '600',
      color: colors.text.muted,
    },
    miniListEmptyText: {
      fontSize: 11.5,
      color: colors.text.muted,
      textAlign: 'center',
      paddingVertical: 10,
    },
    emptyAccountBox: {
      marginTop: 10,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    emptyAccountText: {
      fontSize: 12,
      color: colors.text.muted,
      textAlign: 'center',
    },
    miniAccountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 8,
      paddingHorizontal: 8,
      gap: 8,
    },
    miniAccountRowAlt: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.03)',
    },
    miniAccountRowDivider: {
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255, 255, 255, 0.10)' : colors.border.default,
    },
    miniAccLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flex: 1,
      minWidth: 0,
    },
    miniAccIcon: {
      fontSize: 12,
    },
    miniAccName: {
      fontSize: 12,
      color: colors.text.secondary,
      fontWeight: '500',
      flex: 1,
      minWidth: 0,
    },
    miniAccRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      flexShrink: 0,
    },
    miniAccBalance: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.primary,
      flexShrink: 0,
    },
    miniAccChevron: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.muted,
      lineHeight: 16,
    },
    actionButtonsRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border.default,
    },
    transferBtn: {
      flex: 1.35,
      backgroundColor: colors.brand.primary,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    transferBtnText: {
      color: colors.brand.onPrimary,
      fontSize: 12,
      fontWeight: '700',
    },
    manageBtn: {
      flex: 1,
      backgroundColor: colors.background.cardSubtle,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    manageBtnText: {
      color: colors.text.secondary,
      fontSize: 12,
      fontWeight: '600',
    },
  });

