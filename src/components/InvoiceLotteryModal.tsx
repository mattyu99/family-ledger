import React, { useState, useMemo, useEffect } from 'react';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import {
  Modal,
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
} from 'react-native';
import { Text } from './common/Text';

import { useLedger } from '../context/LedgerContext';
import {
  LotteryPeriodData,
  getOfficialLotteryDraws,
  syncLotteryDrawsAsync,
  checkInvoiceWinning,
  getInvoiceClaimDeadline,
  isInvoiceClaimExpired,
} from '../lib/lottery';
import { getInvoicePeriodKey, formatInvoiceNumber, buildInvoicePurchaseSummary } from '../lib/invoice';
import { getCategoryIcon } from '../lib/icons';
import { Transaction } from '../types/database';
import { HorizontalScrollView } from './HorizontalScrollView';

export type InvoiceScope = 'all' | 'mine';

interface InvoiceLotteryModalProps {
  visible: boolean;
  onClose: () => void;
  initialPeriodKey?: string;
  initialScope?: InvoiceScope;
  onSelectTransaction?: (transaction: Transaction) => void;
  onOpenCloudInvoiceSync?: () => void;
  onOpenMobileBarcode?: () => void;
}

// 記住使用者上次選看的發票雙月期別與視角，在來回查看記帳明細時無縫維持
let lastViewedPeriodKey: string | undefined = undefined;
let lastViewedScope: InvoiceScope = 'all';

export const InvoiceLotteryModal: React.FC<InvoiceLotteryModalProps> = ({
  visible,
  onClose,
  initialPeriodKey,
  initialScope,
  onSelectTransaction,
  onOpenCloudInvoiceSync,
  onOpenMobileBarcode,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const { transactions, claimInvoicePrize, getMemberById, getCategoryById, currentUser } = useLedger();

  // 本地快取與全自動聯網同步的官方中獎號碼庫
  const [drawsMap, setDrawsMap] = useState<Record<string, LotteryPeriodData>>(() => getOfficialLotteryDraws());
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  // 彈窗開啟時自動背景聯網向財政部/CDN同步最新期號
  useEffect(() => {
    if (visible) {
      if (initialPeriodKey) {
        setSelectedPeriodKey(initialPeriodKey);
      }
      setDrawsMap({ ...getOfficialLotteryDraws() });
      setIsSyncing(true);
      syncLotteryDrawsAsync()
        .then(latest => {
          setDrawsMap({ ...latest });
        })
        .catch(() => {})
        .finally(() => {
          setIsSyncing(false);
        });
    }
  }, [visible]);

  // 取得目前所有可選擇的期別（官方已知開獎期別 + 包含未開獎的本期）
  const availablePeriods = useMemo(() => {
    const now = new Date();
    const currentPeriod = getInvoicePeriodKey(now);
    const set = new Map<string, { periodKey: string; periodLabel: string; draw?: LotteryPeriodData }>();

    // 1. 本期（可能尚未開獎）
    set.set(currentPeriod.periodKey, {
      periodKey: currentPeriod.periodKey,
      periodLabel: currentPeriod.periodLabel,
      draw: drawsMap[currentPeriod.periodKey],
    });

    // 2. 歷史官方已開獎期別
    Object.values(drawsMap).forEach(draw => {
      set.set(draw.periodKey, {
        periodKey: draw.periodKey,
        periodLabel: draw.periodLabel,
        draw,
      });
    });

    // 3. 確保歷史交易中出現的所有發票期別都有對應的切換膠囊
    transactions.forEach(t => {
      if (t.invoice_number && t.transacted_at) {
        const pk = getInvoicePeriodKey(t.transacted_at);
        if (!set.has(pk.periodKey)) {
          set.set(pk.periodKey, {
            periodKey: pk.periodKey,
            periodLabel: pk.periodLabel,
            draw: drawsMap[pk.periodKey],
          });
        }
      }
    });

    // 依期別字串降序排序（最新期別在最前面）
    return Array.from(set.values()).sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  }, [transactions, drawsMap]);

  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string>(() => {
    return initialPeriodKey || lastViewedPeriodKey || availablePeriods[0]?.periodKey || '2026-08';
  });

  const selectedPeriodObj = useMemo(() => {
    return availablePeriods.find(p => p.periodKey === selectedPeriodKey) || availablePeriods[0];
  }, [availablePeriods, selectedPeriodKey]);

  // 視角篩選狀態 (支援「全部家人」與「我的發票」切換)
  const [scopeFilter, setScopeFilter] = useState<InvoiceScope>(() => {
    return initialScope || lastViewedScope || 'all';
  });

  const scrollRef = React.useRef<ScrollView>(null);

  // 判定發票是否屬於當前登入者 (透過付款人 ID 與中央別名映射比對)
  const isMine = React.useCallback(
    (tx: Transaction) => {
      if (!currentUser?.id) return false;
      if (tx.paid_by === currentUser.id) return true;
      if (tx.creator_id && tx.creator_id === currentUser.id) return true;
      const payer = getMemberById(tx.paid_by);
      const me = getMemberById(currentUser.id);
      if (payer && me && payer.id === me.id) return true;
      if (payer && payer.id === currentUser.id) return true;
      return false;
    },
    [currentUser, getMemberById]
  );

  const handleScopeChange = (newScope: InvoiceScope) => {
    lastViewedScope = newScope;
    setScopeFilter(newScope);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const handleClose = () => {
    lastViewedScope = 'all';
    setScopeFilter('all');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    onClose();
  };

  // 篩選屬於當前選定期別的所有交易發票 (支援「全部」與「我的」家人視角切換)
  const periodTransactions = useMemo(() => {
    return transactions.filter(t => {
      if (!t.invoice_number) return false;
      if (scopeFilter === 'mine' && !isMine(t)) return false;
      const pKey = t.transacted_at ? getInvoicePeriodKey(t.transacted_at).periodKey : (t.invoice_period || getInvoicePeriodKey(new Date()).periodKey);
      return pKey === selectedPeriodKey;
    });
  }, [transactions, selectedPeriodKey, scopeFilter, isMine]);

  // 即時計算各發票的中獎判定（整合最新同步之獎號與法定領獎期限）
  const selectedDeadline = useMemo(
    () => getInvoiceClaimDeadline(selectedPeriodKey),
    [selectedPeriodKey]
  );
  const isSelectedPeriodExpired = useMemo(
    () => isInvoiceClaimExpired(selectedPeriodKey),
    [selectedPeriodKey]
  );

  const evaluatedTransactions = useMemo(() => {
    return periodTransactions.map(tx => {
      const check = checkInvoiceWinning(tx.invoice_number, selectedPeriodKey, drawsMap);
      const isClaimed = tx.invoice_status === 'claimed';
      const isWon = isClaimed ? false : (tx.invoice_status === 'won' || check.isWon);
      const isExpired = isWon && isSelectedPeriodExpired;
      const isMissed = isClaimed || isWon ? false : (tx.invoice_status === 'missed' || (check.isDrawn && !check.isWon));
      const isPending = !isClaimed && !isWon && !isMissed;
      const prizeAmount = tx.invoice_prize_amount || (check.isWon ? check.prizeAmount : 0);
      const prizeName = tx.invoice_prize_name || (check.isWon ? check.prizeName : undefined);

      return {
        ...tx,
        isWon,
        isExpired,
        isClaimed,
        isMissed,
        isPending,
        computedPrizeAmount: prizeAmount,
        computedPrizeName: prizeName,
      };
    });
  }, [periodTransactions, selectedPeriodKey, drawsMap, isSelectedPeriodExpired]);

  // 統計數據：總發票數、有效未逾期中獎數、已兌領與未逾期可領獎金
  const stats = useMemo(() => {
    let wonCount = 0;
    let activeWonCount = 0;
    let totalPrize = 0;
    let claimedCount = 0;

    evaluatedTransactions.forEach(t => {
      if (t.isClaimed) {
        wonCount += 1;
        activeWonCount += 1;
        claimedCount += 1;
        totalPrize += (t.computedPrizeAmount || t.invoice_prize_amount || 0);
      } else if (t.isWon && !t.isExpired) {
        wonCount += 1;
        activeWonCount += 1;
        totalPrize += (t.computedPrizeAmount || t.invoice_prize_amount || 0);
      }
    });

    return {
      totalCount: evaluatedTransactions.length,
      wonCount,
      activeWonCount,
      totalPrize,
      claimedCount,
    };
  }, [evaluatedTransactions]);

  const drawData = selectedPeriodObj?.draw;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
      <View style={styles.overlay}>
        <View style={styles.modalBox}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.headerTitle} maxFontSizeMultiplier={1.15}>🧾 統一發票對獎中心</Text>
                {stats.activeWonCount > 0 && (
                  <View style={styles.headerWonBadge}>
                    <Text style={styles.headerWonBadgeText} maxFontSizeMultiplier={1.08}>
                      {scopeFilter === 'mine' ? '我中獎' : '中獎'} {stats.activeWonCount} 張
                    </Text>
                  </View>
                )}
              </View>
              <Text style={styles.headerSub} maxFontSizeMultiplier={1.08}>
                {scopeFilter === 'mine' ? '專屬個人發票對獎 · 一鍵兌領獎金入帳' : '自動核對家庭消費發票 · 一鍵兌領獎金入帳'}
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={handleClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={styles.closeBtnText} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 視角切換開關與同步狀態列 (避免三欄擠壓，採上下分工排布) */}
          <View style={styles.scopeBarRow}>
            <View style={styles.scopeTopRow}>
              <View style={styles.syncRow}>
                <View style={[styles.syncDot, isSyncing && styles.syncDotLoading]} />
                <Text style={styles.syncStatusText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                  {isSyncing ? '正在連線同步財政部最新開獎號碼...' : '官方開獎號碼全自動即時同步'}
                </Text>
              </View>

              <View style={styles.scopeSwitchContainer}>
                <TouchableOpacity
                  style={[styles.scopeTab, scopeFilter === 'all' && styles.scopeTabActive]}
                  onPress={() => handleScopeChange('all')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.scopeTabText, scopeFilter === 'all' && styles.scopeTabTextActive]} maxFontSizeMultiplier={1.08} numberOfLines={1}>全部</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.scopeTab, scopeFilter === 'mine' && styles.scopeTabActive]}
                  onPress={() => handleScopeChange('mine')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.scopeTabText, scopeFilter === 'mine' && styles.scopeTabTextActive]} maxFontSizeMultiplier={1.08} numberOfLines={1}>我的</Text>
                </TouchableOpacity>
              </View>
            </View>

            {(onOpenCloudInvoiceSync || onOpenMobileBarcode) && (
              <View style={styles.cloudActionRow}>
                {onOpenCloudInvoiceSync && (
                  <TouchableOpacity
                    style={styles.cloudSyncBar}
                    onPress={onOpenCloudInvoiceSync}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={styles.cloudSyncChipText}
                      maxFontSizeMultiplier={1.08}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      ☁️ 載具同步 · CSV 匯入
                    </Text>
                  </TouchableOpacity>
                )}
                {onOpenMobileBarcode && (
                  <TouchableOpacity
                    style={styles.cloudSyncBar}
                    onPress={onOpenMobileBarcode}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={styles.cloudSyncChipText}
                      maxFontSizeMultiplier={1.08}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      📱 出示手機條碼
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>

          {/* 期別選擇軌道 (使用跨平台 HorizontalScrollView，完美支援網頁端滑鼠滾輪與按住拖曳) */}
          <View style={styles.periodScrollContainer}>
            <HorizontalScrollView showsHorizontalScrollIndicator={false} contentContainerStyle={styles.periodRow}>
              {availablePeriods.map(p => {
                const isSelected = p.periodKey === selectedPeriodKey;
                const isDrawn = !!p.draw;
                return (
                  <TouchableOpacity
                    key={p.periodKey}
                    style={[styles.periodChip, isSelected && styles.periodChipActive]}
                    onPress={() => {
                      lastViewedPeriodKey = p.periodKey;
                      setSelectedPeriodKey(p.periodKey);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.periodChipText, isSelected && styles.periodChipTextActive]} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                      {p.periodLabel}
                    </Text>
                    {isDrawn ? (
                      <View style={[styles.periodDrawnDot, isSelected && styles.periodDrawnDotActive]} />
                    ) : (
                      <Text style={styles.periodPendingTag} maxFontSizeMultiplier={1.05} numberOfLines={1}>未開獎</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </HorizontalScrollView>
          </View>

          <ScrollView ref={scrollRef} style={styles.scrollBody} showsVerticalScrollIndicator={false}>
            {/* 中獎概況統計橫幅 */}
            <View style={[styles.statsBanner, stats.activeWonCount > 0 && styles.statsBannerWon]}>
              <View style={styles.statsCol}>
                <Text style={styles.statsLabel} maxFontSizeMultiplier={1.08}>
                  {scopeFilter === 'mine' ? '我的發票' : '本期發票'}
                </Text>
                <Text style={styles.statsValue} maxFontSizeMultiplier={1.15}>
                  {stats.totalCount} <Text style={styles.statsUnit}>張</Text>
                </Text>
              </View>
              <View style={styles.statsDivider} />
              <View style={styles.statsCol}>
                <Text style={styles.statsLabel} maxFontSizeMultiplier={1.08}>
                  {scopeFilter === 'mine' ? '我中獎' : '幸運中獎'}
                </Text>
                <Text style={[styles.statsValue, stats.activeWonCount > 0 ? styles.wonValue : null]} maxFontSizeMultiplier={1.15}>
                  {stats.activeWonCount} <Text style={styles.statsUnit}>張</Text>
                </Text>
              </View>
              <View style={styles.statsDivider} />
              <View style={styles.statsCol}>
                <Text style={styles.statsLabel} maxFontSizeMultiplier={1.08}>
                  {scopeFilter === 'mine' ? '我的中獎金額' : '中獎總金額'}
                </Text>
                <Text style={[styles.statsValue, stats.totalPrize > 0 ? styles.wonValue : null]} maxFontSizeMultiplier={1.15}>
                  ${stats.totalPrize.toLocaleString()}
                </Text>
              </View>
            </View>

            {/* 本期開獎獎號速查卡 */}
            {drawData ? (
              <View style={styles.drawCard}>
                <View style={styles.drawCardHeader}>
                  <Text style={styles.drawCardTitle} maxFontSizeMultiplier={1.12}>🎯 本期中獎號碼 ({drawData.periodLabel})</Text>
                  <Text style={styles.drawDateText} maxFontSizeMultiplier={1.08} numberOfLines={1}>開獎日：{drawData.drawDate}</Text>
                </View>

                <View style={styles.prizeGrid}>
                  {/* 特別獎 */}
                  <View style={styles.prizeItem}>
                    <View style={[styles.prizeTag, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEE2E2' }]}>
                      <Text style={[styles.prizeTagText, { color: isDark ? '#FCA5A5' : '#DC2626' }]} maxFontSizeMultiplier={1.08} numberOfLines={1}>特別獎 (1,000萬)</Text>
                    </View>
                    <Text style={[styles.prizeNum, { color: isDark ? '#FCA5A5' : '#B91C1C' }]} maxFontSizeMultiplier={1.12}>{drawData.superPrize}</Text>
                  </View>

                  {/* 特獎 */}
                  <View style={styles.prizeItem}>
                    <View style={[styles.prizeTag, { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7' }]}>
                      <Text style={[styles.prizeTagText, { color: isDark ? '#FCD34D' : '#D97706' }]} maxFontSizeMultiplier={1.08} numberOfLines={1}>特獎 (200萬)</Text>
                    </View>
                    <Text style={[styles.prizeNum, { color: isDark ? '#FCD34D' : '#92400E' }]} maxFontSizeMultiplier={1.12}>{drawData.specialPrize}</Text>
                  </View>

                  {/* 頭獎 */}
                  <View style={styles.prizeItem}>
                    <View style={[styles.prizeTag, { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.2)' : '#DBEAFE' }]}>
                      <Text style={[styles.prizeTagText, { color: isDark ? '#93C5FD' : '#2563EB' }]} maxFontSizeMultiplier={1.08} numberOfLines={1}>頭獎 (20萬)</Text>
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                      {drawData.firstPrizes.map((fp, idx) => (
                        <Text key={idx} style={[styles.prizeNum, { color: isDark ? '#93C5FD' : '#1E40AF', fontSize: 15 }]} maxFontSizeMultiplier={1.12}>{fp}</Text>
                      ))}
                    </View>
                  </View>

                  {/* 二獎至六獎對獎規則提示與法定領獎期限 */}
                  <View style={styles.ruleNotice}>
                    <Text style={styles.ruleNoticeText} maxFontSizeMultiplier={1.08}>
                      💡 二獎 (末7碼) • 三獎 (末6碼) • 四獎 (末5碼) • 五獎 (末4碼 $1,000) • 六獎 (末3碼 $200)
                    </Text>
                    {selectedDeadline && (
                      <Text style={[styles.ruleNoticeText, { marginTop: 3 }]} maxFontSizeMultiplier={1.08}>
                        {isSelectedPeriodExpired
                          ? `⌛ 本期領獎期限已於 ${selectedDeadline.endDate} 截止`
                          : `📅 法定領獎期限：${selectedDeadline.startDate} ~ ${selectedDeadline.endDate}`}
                      </Text>
                    )}
                  </View>
                </View>
              </View>
            ) : (
              <View style={styles.pendingDrawCard}>
                <Text style={styles.pendingDrawIcon}>⏳</Text>
                <Text style={styles.pendingDrawTitle} maxFontSizeMultiplier={1.15}>本期統一發票尚未開獎</Text>
                <Text style={styles.pendingDrawSub} maxFontSizeMultiplier={1.1}>
                  統一發票於單數月（1、3、5、7、9、11 月）25 日下午開獎，開獎後系統將第一時間自動為您進行全量比對！
                </Text>
              </View>
            )}

            {/* 發票明細清單 */}
            <View style={styles.listSectionHeader}>
              <Text style={styles.listSectionTitle} maxFontSizeMultiplier={1.15}>
                {scopeFilter === 'mine' ? '📋 我的發票' : '📋 本期發票'} ({evaluatedTransactions.length})
              </Text>
              <Text style={styles.listSectionHint} maxFontSizeMultiplier={1.08}>點擊發票可查看或編輯</Text>
            </View>

            {evaluatedTransactions.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyIcon}>🧾</Text>
                <Text style={styles.emptyTitle} maxFontSizeMultiplier={1.15}>
                  {scopeFilter === 'mine' ? '您在此期別尚無發票記錄' : '此期別尚無發票記錄'}
                </Text>
                <Text style={styles.emptySub} maxFontSizeMultiplier={1.08}>
                  {scopeFilter === 'mine'
                    ? '切換至「全部」可查看全家人記錄之發票，或在記帳時輸入發票號碼即可全自動對獎！'
                    : '在日常記帳時，輸入發票號碼或直接「掃描發票 QR Code」，開獎後即可享受全自動對獎！'}
                </Text>
              </View>
            ) : (
              evaluatedTransactions.map(tx => {
                const payer = getMemberById(tx.paid_by) || currentUser;
                const isMe = isMine(tx);
                const payerName = payer
                  ? `${payer.display_name}${isMe && !payer.display_name.includes('我') ? ' (我)' : ''}`
                  : '成員';
                const category = getCategoryById(tx.category_id, tx.category);
                const categoryIcon = category ? getCategoryIcon(category.icon) : '';
                const categoryName = category?.name?.trim() || '';
                const categoryLabel = [categoryIcon, categoryName].filter(Boolean).join(' ');
                const hasMerchant = Boolean(tx.merchant?.trim());
                const primaryTitle = hasMerchant ? tx.merchant!.trim() : (categoryLabel || '一般消費');
                const purchaseSummary = buildInvoicePurchaseSummary({
                  note: tx.note,
                  invoice_items: tx.invoice_items,
                  merchant: tx.merchant,
                });
                const isWon = tx.isWon;
                const isExpired = tx.isExpired;
                const isClaimed = tx.isClaimed;
                const isMissed = tx.isMissed;
                const isPending = tx.isPending;
                const prizeAmount = tx.computedPrizeAmount || tx.invoice_prize_amount || 0;
                const prizeName = tx.computedPrizeName || tx.invoice_prize_name || '中獎';

                return (
                  <TouchableOpacity
                    key={tx.id}
                    style={[
                      styles.invoiceCard,
                      ((isWon && !isExpired) || isClaimed) && styles.invoiceCardWon,
                    ]}
                    activeOpacity={0.7}
                    onPress={() => {
                      lastViewedPeriodKey = selectedPeriodKey;
                      onSelectTransaction?.(tx);
                    }}
                  >
                    <View style={styles.invoiceCardHeader}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, flexWrap: 'wrap' }}>
                        <Text style={styles.invoiceNumText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                          🧾 {formatInvoiceNumber(tx.invoice_number || '')}
                        </Text>
                        {isWon && !isExpired && (
                          <View style={styles.wonBadge}>
                            <Text style={styles.wonBadgeText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                              🎉 中獎 ${prizeAmount.toLocaleString()} ({prizeName})
                            </Text>
                          </View>
                        )}
                        {isWon && isExpired && (
                          <View style={styles.missedBadge}>
                            <Text style={styles.missedBadgeText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                              ⌛ 已逾領獎期 (${prizeAmount.toLocaleString()})
                            </Text>
                          </View>
                        )}
                        {isClaimed && (
                          <View style={styles.claimedBadge}>
                            <Text style={styles.claimedBadgeText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                              ✅ 已兌領入帳 (${prizeAmount.toLocaleString()})
                            </Text>
                          </View>
                        )}
                        {isMissed && (
                          <View style={styles.missedBadge}>
                            <Text style={styles.missedBadgeText} maxFontSizeMultiplier={1.08} numberOfLines={1}>未中獎</Text>
                          </View>
                        )}
                        {isPending && (
                          <View style={styles.pendingBadge}>
                            <Text style={styles.pendingBadgeText} maxFontSizeMultiplier={1.08} numberOfLines={1}>待開獎</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.invoiceDateText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                        {tx.transacted_at.split('T')[0]}
                      </Text>
                    </View>

                    <View style={styles.invoiceCardBody}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <View style={styles.invoiceTitleRow}>
                          <Text style={styles.invoiceMerchantText} numberOfLines={1} maxFontSizeMultiplier={1.1}>
                            {primaryTitle}
                          </Text>
                          {hasMerchant && !!categoryLabel && (
                            <View style={styles.invoiceCategoryBadge}>
                              <Text style={styles.invoiceCategoryBadgeText} numberOfLines={1} maxFontSizeMultiplier={1.05}>
                                {categoryLabel}
                              </Text>
                            </View>
                          )}
                        </View>
                        {!!purchaseSummary && (
                          <Text style={styles.invoiceSummaryText} numberOfLines={2} maxFontSizeMultiplier={1.08}>
                            {purchaseSummary}
                          </Text>
                        )}
                        <Text style={styles.invoiceMetaText} maxFontSizeMultiplier={1.08}>
                          {payer?.avatar_url || '👤'} {payerName} • 消費 NT$ {tx.amount.toLocaleString()}
                        </Text>
                      </View>

                      {/* 右側：兌領入帳按鈕與查看箭頭 */}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        {isWon && !isExpired && !isClaimed && (
                          <TouchableOpacity
                            style={styles.claimBtn}
                            onPress={(e) => {
                              e?.stopPropagation?.();
                              claimInvoicePrize(tx.id);
                            }}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.claimBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>💰 兌領入帳</Text>
                          </TouchableOpacity>
                        )}
                        <Text style={styles.cardArrow}>›</Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.75)' : colors.background.overlay,
    justifyContent: 'flex-end',
  },
  modalBox: {
    backgroundColor: colors.background.canvas,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: '90%',
    paddingBottom: 24,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 8,
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text.primary,
  },
  headerWonBadge: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FDE68A',
  },
  headerWonBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#B45309',
  },
  headerSub: {
    fontSize: 12,
    color: colors.text.muted,
    marginTop: 2,
  },
  scopeBarRow: {
    flexDirection: 'column',
    gap: 8,
    paddingHorizontal: 20,
    paddingBottom: 10,
    paddingTop: 2,
    backgroundColor: colors.background.modal,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? colors.border.default : '#F1F5F9',
  },
  scopeTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  scopeSwitchContainer: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 8,
    padding: 2,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  scopeTab: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 6,
  },
  scopeTabActive: {
    backgroundColor: isDark ? colors.brand.primary : '#FFFFFF',
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.15,
          shadowRadius: 2,
        }
      : {
          elevation: 1,
        }),
  },
  scopeTabText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.muted,
  },
  scopeTabTextActive: {
    color: isDark ? colors.brand.onPrimary : colors.brand.primaryText,
    fontWeight: '700',
  },
  syncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  syncDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#10B981',
  },
  syncDotLoading: {
    backgroundColor: '#F59E0B',
  },
  syncStatusText: {
    flexShrink: 1,
    fontSize: 11.5,
    color: isDark ? '#34D399' : '#059669',
    fontWeight: '500',
  },
  cloudActionRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 6,
  },
  cloudSyncBar: {
    flexGrow: 1,
    flexShrink: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  cloudSyncChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
    textAlign: 'center',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeBtnText: {
    fontSize: 16,
    color: colors.text.muted,
    fontWeight: '600',
  },
  periodScrollContainer: {
    backgroundColor: colors.background.modal,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? colors.border.default : '#F1F5F9',
    paddingVertical: 10,
  },
  periodRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
  },
  periodChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    gap: 5,
  },
  periodChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  periodChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  periodChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '800',
  },
  periodDrawnDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  periodDrawnDotActive: {
    backgroundColor: colors.brand.primary,
  },
  periodPendingTag: {
    fontSize: 10,
    color: colors.text.muted,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  scrollBody: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  statsBanner: {
    flexDirection: 'row',
    backgroundColor: colors.background.card,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'space-around',
    marginBottom: 12,
  },
  statsBannerWon: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
  },
  statsCol: {
    alignItems: 'center',
    flex: 1,
  },
  statsLabel: {
    fontSize: 11,
    color: colors.text.muted,
    marginBottom: 2,
  },
  statsValue: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text.primary,
  },
  wonValue: {
    color: isDark ? '#FBBF24' : '#B45309',
  },
  statsUnit: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.text.muted,
  },
  statsDivider: {
    width: 1,
    height: 24,
    backgroundColor: isDark ? colors.border.default : '#E2E8F0',
  },
  drawCard: {
    backgroundColor: colors.background.card,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    marginBottom: 14,
  },
  drawCardHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 4,
    marginBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? colors.border.default : '#F1F5F9',
    paddingBottom: 8,
  },
  drawCardTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.primary,
    flexShrink: 1,
  },
  drawDateText: {
    fontSize: 11,
    color: colors.text.muted,
    flexShrink: 0,
  },
  prizeGrid: {
    gap: 8,
  },
  prizeItem: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 10,
    padding: 8,
  },
  prizeTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: 2,
  },
  prizeTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  prizeNum: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 2,
  },
  ruleNotice: {
    paddingTop: 4,
  },
  ruleNoticeText: {
    fontSize: 11,
    color: colors.text.muted,
    lineHeight: 16,
  },
  pendingDrawCard: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    alignItems: 'center',
    marginBottom: 14,
  },
  pendingDrawIcon: {
    fontSize: 28,
    marginBottom: 6,
  },
  pendingDrawTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.brand.primaryText,
    marginBottom: 4,
  },
  pendingDrawSub: {
    fontSize: 12,
    color: colors.text.secondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  listSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
    marginTop: 4,
  },
  listSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  listSectionHint: {
    fontSize: 11,
    color: colors.text.muted,
  },
  emptyBox: {
    backgroundColor: colors.background.card,
    borderRadius: 16,
    paddingVertical: 32,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  emptyIcon: {
    fontSize: 32,
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.secondary,
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 12,
    color: colors.text.muted,
    textAlign: 'center',
    lineHeight: 18,
  },
  invoiceCard: {
    backgroundColor: colors.background.card,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    marginBottom: 8,
  },
  invoiceCardWon: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFDF5',
    borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FDE68A',
    borderWidth: 1.5,
  },
  invoiceCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? colors.border.default : '#F8FAFC',
    paddingBottom: 6,
    marginBottom: 6,
  },
  invoiceNumText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text.primary,
    letterSpacing: 0.5,
  },
  wonBadge: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  wonBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: isDark ? '#FBBF24' : '#B45309',
  },
  claimedBadge: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#D1FAE5',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  claimedBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: isDark ? '#34D399' : '#065F46',
  },
  missedBadge: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  missedBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.text.muted,
  },
  pendingBadge: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  pendingBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  invoiceDateText: {
    fontSize: 11,
    color: colors.text.muted,
    flexShrink: 0,
  },
  invoiceCardBody: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  invoiceTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  invoiceMerchantText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text.primary,
    flexShrink: 1,
  },
  invoiceCategoryBadge: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
    flexShrink: 0,
  },
  invoiceCategoryBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  invoiceSummaryText: {
    fontSize: 12,
    color: colors.text.secondary,
    lineHeight: 17,
    marginTop: 3,
  },
  invoiceMetaText: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 4,
  },
  claimBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 2,
  },
  claimBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  cardArrow: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text.muted,
    marginLeft: 2,
  },
});
