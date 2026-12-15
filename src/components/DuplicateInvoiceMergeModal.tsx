import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from './common/Text';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { useLedger } from '../context/LedgerContext';
import { showAlert, showConfirm } from '../lib/alert';
import { Transaction } from '../types/database';
import { cleanBusinessName, stripInvoiceTag } from '../lib/invoice';
import { formatPaymentLabel } from '../lib/payment';
import {
  areInvoiceMerchantsEquivalent,
  buildMergeDuplicateInvoiceToManualUpdates,
  canMergeDuplicatePairInCurrentMode,
  canModifyTransactionInCurrentMode,
  DUPLICATE_SCAN_DEFAULT_DAYS,
  DuplicateInvoiceBatchPair,
  extractLocalYmdFromIso,
  findAllPotentialDuplicateInvoicePairs,
  formatCloudInvoiceItemsToNote,
} from '../lib/cloudInvoiceSync';

interface DuplicateInvoiceMergeModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenEditTransaction?: (tx: Transaction) => void;
}

export const DuplicateInvoiceMergeModal: React.FC<DuplicateInvoiceMergeModalProps> = ({
  visible,
  onClose,
  onOpenEditTransaction,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    transactions,
    currentUser,
    currentLedger,
    isReadOnly,
    isOwner,
    isAdminMode,
    paymentAccounts,
    paymentMethods,
    getMemberById,
    updateTransaction,
    deleteTransaction,
    dismissedDuplicatePairs,
    dismissDuplicatePair,
    restoreDismissedDuplicatePair,
    restoreAllDismissedDuplicatePairs,
  } = useLedger();

  const inAdminMode = Boolean(isAdminMode || isOwner);
  const scrollViewRef = useRef<ScrollView>(null);

  const [scanScope, setScanScope] = useState<'recent' | 'all'>('recent');
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [isBatchMerging, setIsBatchMerging] = useState<boolean>(false);
  const [showDismissedList, setShowDismissedList] = useState<boolean>(false);

  useEffect(() => {
    if (!visible) return;
    setScanScope('recent');
    setMergingKey(null);
    setIsBatchMerging(false);
    setShowDismissedList(false);
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    const t = setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    }, 80);
    return () => clearTimeout(t);
  }, [visible]);

  const txById = useMemo(() => {
    const map = new Map<string, Transaction>();
    if (visible && Array.isArray(transactions)) {
      for (const tx of transactions) {
        if (tx?.id) map.set(tx.id, tx);
      }
    }
    return map;
  }, [visible, transactions]);

  const allScopePairs = useMemo(() => {
    if (!visible || isReadOnly || currentLedger?.is_read_only) return [];
    return findAllPotentialDuplicateInvoicePairs(transactions, {
      withinDays: scanScope === 'recent' ? DUPLICATE_SCAN_DEFAULT_DAYS : undefined,
      ignoredPairKeys: dismissedDuplicatePairs,
    });
  }, [
    visible,
    isReadOnly,
    currentLedger?.is_read_only,
    transactions,
    scanScope,
    dismissedDuplicatePairs,
  ]);

  // 方向 B：日常模式下主清單聚焦顯示自己能直接合併的組數；管理員模式顯示全家所有組別
  const pairs = useMemo(() => {
    if (inAdminMode) return allScopePairs;
    return allScopePairs.filter((pair) =>
      canMergeDuplicatePairInCurrentMode(pair, currentUser, false, getMemberById)
    );
  }, [allScopePairs, inAdminMode, currentUser, getMemberById]);

  const hiddenOtherMemberCount = allScopePairs.length - pairs.length;

  const canMergePair = (pair: DuplicateInvoiceBatchPair): boolean => {
    if (isReadOnly || currentLedger?.is_read_only) return false;
    return canMergeDuplicatePairInCurrentMode(pair, currentUser, inAdminMode, getMemberById);
  };

  const mergeablePairs = useMemo(
    () =>
      isReadOnly || currentLedger?.is_read_only
        ? []
        : pairs.filter((pair) =>
            canMergeDuplicatePairInCurrentMode(pair, currentUser, inAdminMode, getMemberById)
          ),
    [pairs, isReadOnly, currentLedger?.is_read_only, currentUser, inAdminMode, getMemberById]
  );

  // 只呈現帳本中兩筆交易皆仍存在的已略過項目，方便隨時救回
  const activeDismissedItems = useMemo(() => {
    if (!visible || !Array.isArray(dismissedDuplicatePairs) || dismissedDuplicatePairs.length === 0) {
      return [];
    }
    const items: Array<{ key: string; txA: Transaction; txB: Transaction }> = [];
    for (const key of dismissedDuplicatePairs) {
      const parts = key.split('|');
      if (parts.length !== 2) continue;
      const txA = txById.get(parts[0]);
      const txB = txById.get(parts[1]);
      if (txA && txB) {
        items.push({ key, txA, txB });
      }
    }
    return items;
  }, [visible, dismissedDuplicatePairs, txById]);

  const executeMergeSinglePair = async (pair: DuplicateInvoiceBatchPair) => {
    if (mergingKey || isBatchMerging) return;
    if (!canMergePair(pair)) return;

    const { manualTx, invoiceTx, pairKey } = pair;
    const manualMerchant = manualTx.merchant?.trim() || '未填店家';
    const invMerchant = invoiceTx.merchant?.trim() || '未填店家';
    const manualDate = extractLocalYmdFromIso(manualTx.transacted_at);
    const invDate = extractLocalYmdFromIso(invoiceTx.transacted_at);
    const invNo = invoiceTx.invoice_number || '';
    const diffIssuerHint =
      manualTx.merchant?.trim() &&
      invoiceTx.merchant?.trim() &&
      !areInvoiceMerchantsEquivalent(manualTx.merchant, invoiceTx.merchant)
        ? `\n• 備註將自動附記開立抬頭（${cleanBusinessName(invoiceTx.merchant) || invoiceTx.merchant.trim()}）`
        : '';

    showConfirm(
      '🔗 合併為同一筆消費',
      `將保留以下原本記帳（保留分類、付款方式與個人備註）：\n✅ ${manualDate} · ${manualMerchant}（NT$ ${Number(manualTx.amount).toLocaleString()}）\n\n並補入發票（${invNo}）與商品明細後刪除重複紀錄：\n🗑️ ${invDate} · ${invMerchant}（NT$ ${Number(invoiceTx.amount).toLocaleString()}）${diffIssuerHint}`,
      async () => {
        setMergingKey(pairKey);
        try {
          const updates = buildMergeDuplicateInvoiceToManualUpdates(invoiceTx, manualTx);
          const ok = await updateTransaction(manualTx.id, {
            ...updates,
            skipRecordMerchant: true,
          });
          if (!ok) {
            showAlert('合併失敗', '更新保留的記帳紀錄時發生錯誤，尚未刪除任何資料。');
            return;
          }
          await deleteTransaction(invoiceTx.id);
        } catch (err: any) {
          showAlert('合併失敗', err?.message || '合併過程中發生未知錯誤');
        } finally {
          setMergingKey(null);
        }
      }
    );
  };

  const executeBatchMergeAll = () => {
    if (isBatchMerging || mergingKey || mergeablePairs.length < 2) return;
    const targets = [...mergeablePairs];
    showConfirm(
      `⚡ 全部合併（${targets.length} 組）`,
      `確定要將這 ${targets.length} 組疑似重複消費全部合併嗎？\n\n系統會完整保留每組原本的手動店家、分類、付款方式與備註，將發票號碼與商品明細補入後再移除重複紀錄（異抬頭將自動附記）。`,
      async () => {
        setIsBatchMerging(true);
        let successCount = 0;
        let failedCount = 0;
        try {
          for (const pair of targets) {
            try {
              const updates = buildMergeDuplicateInvoiceToManualUpdates(pair.invoiceTx, pair.manualTx);
              const ok = await updateTransaction(pair.manualTx.id, {
                ...updates,
                skipRecordMerchant: true,
              });
              if (ok) {
                await deleteTransaction(pair.invoiceTx.id);
                successCount += 1;
              } else {
                failedCount += 1;
              }
            } catch {
              failedCount += 1;
            }
          }
          if (failedCount > 0) {
            showAlert(
              '批次合併完成',
              `已成功合併 ${successCount} 組，另有 ${failedCount} 組因連線問題未完成，請稍候重試。`
            );
          } else {
            showAlert('🎉 全部合併完成', `已成功整併 ${successCount} 組重複消費！`);
          }
        } finally {
          setIsBatchMerging(false);
        }
      }
    );
  };

  const handlePressTxRow = (tx: Transaction) => {
    if (!onOpenEditTransaction) return;
    onClose();
    setTimeout(() => {
      onOpenEditTransaction(tx);
    }, 120);
  };

  const renderTxMiniSummary = (tx: Transaction) => {
    const payer = getMemberById(tx.paid_by) || currentUser;
    const dateStr = extractLocalYmdFromIso(tx.transacted_at);
    const acc = tx.account_id ? paymentAccounts.find((a) => a.id === tx.account_id) : undefined;
    const payLabel = formatPaymentLabel(tx.payment_method, acc, paymentMethods);
    return { payer, dateStr, payLabel };
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      onShow={() => scrollViewRef.current?.scrollTo({ y: 0, animated: false })}
    >
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          {/* 頂部標題列 */}
          <View style={styles.header}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.title} maxFontSizeMultiplier={1.15}>
                🔗 疑似重複消費整理
              </Text>
              <Text style={styles.subtitle} maxFontSizeMultiplier={1.08}>
                自動比對 ±7 天內同金額「手動記帳」與「發票記帳」
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Text style={styles.closeBtnText} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 掃描範圍切換 + 批次全部合併按鈕 */}
          <View style={styles.toolbarRow}>
            <View style={styles.scopeToggleGroup}>
              <TouchableOpacity
                style={[styles.scopeChip, scanScope === 'recent' && styles.scopeChipActive]}
                onPress={() => setScanScope('recent')}
                activeOpacity={0.75}
              >
                <Text
                  style={[styles.scopeChipText, scanScope === 'recent' && styles.scopeChipTextActive]}
                  maxFontSizeMultiplier={1.08}
                >
                  📅 近 {DUPLICATE_SCAN_DEFAULT_DAYS} 天
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.scopeChip, scanScope === 'all' && styles.scopeChipActive]}
                onPress={() => setScanScope('all')}
                activeOpacity={0.75}
              >
                <Text
                  style={[styles.scopeChipText, scanScope === 'all' && styles.scopeChipTextActive]}
                  maxFontSizeMultiplier={1.08}
                >
                  📚 全部歷史
                </Text>
              </TouchableOpacity>
            </View>

            {mergeablePairs.length >= 2 && (
              <TouchableOpacity
                style={[styles.batchBtn, isBatchMerging && styles.btnDisabled]}
                onPress={executeBatchMergeAll}
                disabled={isBatchMerging || !!mergingKey}
                activeOpacity={0.8}
              >
                {isBatchMerging ? (
                  <ActivityIndicator size="small" color={colors.brand.onPrimary} />
                ) : (
                  <Text style={styles.batchBtnText} maxFontSizeMultiplier={1.08}>
                    ⚡ 全部合併 ({mergeablePairs.length} 組)
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            ref={scrollViewRef}
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {pairs.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyIcon}>✨</Text>
                <Text style={styles.emptyTitle} maxFontSizeMultiplier={1.12}>
                  {scanScope === 'recent'
                    ? `近 ${DUPLICATE_SCAN_DEFAULT_DAYS} 天沒有疑似重複消費`
                    : '全帳本沒有疑似重複消費'}
                </Text>
                <Text style={styles.emptyDesc} maxFontSizeMultiplier={1.08}>
                  {scanScope === 'recent'
                    ? '目前近期帳目非常乾淨！您也可點擊上方「📚 全部歷史」掃描更早之前的紀錄。'
                    : '所有同金額且相近日期的手動與發票記帳都已整理完畢。'}
                </Text>
              </View>
            ) : (
              pairs.map((pair) => {
                const { manualTx, invoiceTx, diffDays, pairKey } = pair;
                const manualInfo = renderTxMiniSummary(manualTx);
                const invInfo = renderTxMiniSummary(invoiceTx);
                const manualMerchant = manualTx.merchant?.trim() || '未填店家';
                const invMerchant = invoiceTx.merchant?.trim() || '未填店家';
                const cleanedIssuer = invoiceTx.merchant?.trim()
                  ? cleanBusinessName(invoiceTx.merchant) || invoiceTx.merchant.trim()
                  : '';
                const showDiffIssuer = !!(
                  manualTx.merchant?.trim() &&
                  cleanedIssuer &&
                  !areInvoiceMerchantsEquivalent(manualTx.merchant, cleanedIssuer)
                );
                const itemSummary =
                  formatCloudInvoiceItemsToNote(invoiceTx.invoice_items) ||
                  stripInvoiceTag(invoiceTx.note).trim();
                const canMerge = canMergePair(pair);
                const isThisMerging = mergingKey === pairKey;

                return (
                  <View key={pairKey} style={styles.pairCard}>
                    {/* 卡片頂列：天數距離 + 金額 + 跨成員提示 */}
                    <View style={styles.pairCardHeader}>
                      <View style={styles.pairHeaderLeft}>
                        <View style={styles.diffBadge}>
                          <Text style={styles.diffBadgeText} maxFontSizeMultiplier={1.05}>
                            {diffDays === 0 ? '同日消費' : `相差 ${diffDays} 天`}
                          </Text>
                        </View>
                        {!canMerge && (
                          <View style={styles.lockBadge}>
                            <Text style={styles.lockBadgeText} maxFontSizeMultiplier={1.05}>
                              🔒 需管理員模式
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.pairAmtText} maxFontSizeMultiplier={1.12}>
                        -NT$ {Number(manualTx.amount).toLocaleString()}
                      </Text>
                    </View>

                    {/* 上方盒：✅ 保留原記帳 */}
                    <TouchableOpacity
                      style={styles.subCard}
                      onPress={() => handlePressTxRow(manualTx)}
                      activeOpacity={0.75}
                    >
                      <View style={styles.subCardTopRow}>
                        <Text style={styles.subCardTagKeep} maxFontSizeMultiplier={1.05}>
                          ✅ 保留原記帳
                        </Text>
                        {onOpenEditTransaction && (
                          <Text style={styles.subCardLinkText} maxFontSizeMultiplier={1.05}>
                            查看 ›
                          </Text>
                        )}
                      </View>
                      <Text style={styles.subCardMerchant} maxFontSizeMultiplier={1.12}>
                        {manualMerchant}
                      </Text>
                      <Text style={styles.subCardMeta} maxFontSizeMultiplier={1.08}>
                        {manualInfo.dateStr} · {manualInfo.payLabel.icon} {manualInfo.payLabel.shortText} ·{' '}
                        {manualInfo.payer?.avatar_url || ''} {manualInfo.payer?.display_name || '成員'}
                      </Text>
                    </TouchableOpacity>

                    {/* 下方盒：🧾 補入發票後移除 */}
                    <TouchableOpacity
                      style={styles.subCard}
                      onPress={() => handlePressTxRow(invoiceTx)}
                      activeOpacity={0.75}
                    >
                      <View style={styles.subCardTopRow}>
                        <Text style={styles.subCardTagMerge} maxFontSizeMultiplier={1.05}>
                          🧾 補入發票後移除
                        </Text>
                        {onOpenEditTransaction && (
                          <Text style={styles.subCardLinkText} maxFontSizeMultiplier={1.05}>
                            查看 ›
                          </Text>
                        )}
                      </View>
                      <Text style={styles.subCardMerchant} maxFontSizeMultiplier={1.12}>
                        {invMerchant}
                      </Text>
                      {!!invoiceTx.invoice_number && (
                        <Text style={styles.subCardInvLine} maxFontSizeMultiplier={1.08}>
                          🧾 發票號碼：{invoiceTx.invoice_number}
                        </Text>
                      )}
                      <Text style={styles.subCardMeta} maxFontSizeMultiplier={1.08}>
                        {invInfo.dateStr} · {invInfo.payLabel.icon} {invInfo.payLabel.shortText} ·{' '}
                        {invInfo.payer?.avatar_url || ''} {invInfo.payer?.display_name || '成員'}
                      </Text>
                      {!!itemSummary && (
                        <Text style={styles.subCardItemSummary} numberOfLines={2} maxFontSizeMultiplier={1.06}>
                          明細：{itemSummary}
                        </Text>
                      )}
                    </TouchableOpacity>

                    {/* 合併預告 */}
                    <Text style={styles.mergePreviewHint} maxFontSizeMultiplier={1.08}>
                      保留「{manualMerchant}」的分類與付款方式，補入發票並移除重複
                      {showDiffIssuer ? `（備註附記 ${cleanedIssuer}）` : ''}
                    </Text>

                    {!canMerge && (
                      <Text style={styles.lockHintText} maxFontSizeMultiplier={1.08}>
                        🔒 涉及其他成員帳目，請切換至管理員模式後再一鍵合併。
                      </Text>
                    )}

                    {/* 操作鈕列 */}
                    <View style={styles.actionsRow}>
                      {canMerge && (
                        <TouchableOpacity
                          style={[styles.primaryBtn, (isThisMerging || isBatchMerging) && styles.btnDisabled]}
                          onPress={() => executeMergeSinglePair(pair)}
                          disabled={isThisMerging || isBatchMerging || !!mergingKey}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.primaryBtnText} maxFontSizeMultiplier={1.08}>
                            {isThisMerging ? '合併中...' : '🔗 合併為同一筆'}
                          </Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.secondaryBtn}
                        onPress={() => dismissDuplicatePair(manualTx.id, invoiceTx.id)}
                        disabled={isThisMerging || isBatchMerging}
                        activeOpacity={0.75}
                      >
                        <Text style={styles.secondaryBtnText} maxFontSizeMultiplier={1.08}>
                          不是同一筆
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}

            {/* 日常模式下若另有跨成員或他人重複組，提示可切換管理員模式處理 */}
            {hiddenOtherMemberCount > 0 && (
              <View style={styles.hiddenOthersBanner}>
                <Text style={styles.hiddenOthersBannerText} maxFontSizeMultiplier={1.08}>
                  🔒 另有 {hiddenOtherMemberCount} 組涉及其他家庭成員的疑似重複，切換至管理員模式即可一併檢視與整併。
                </Text>
              </View>
            )}

            {/* 底部已略過清單（可隨時檢視／還原） */}
            {activeDismissedItems.length > 0 && (
              <View style={styles.dismissedSection}>
                <TouchableOpacity
                  style={styles.dismissedToggleBtn}
                  onPress={() => setShowDismissedList((prev) => !prev)}
                  activeOpacity={0.75}
                >
                  <Text style={styles.dismissedToggleText} maxFontSizeMultiplier={1.08}>
                    🙈 已略過 {activeDismissedItems.length} 組（點擊{showDismissedList ? '收合' : '檢視／還原'}）
                  </Text>
                  <Text style={styles.dismissedChevron}>{showDismissedList ? '▴' : '▾'}</Text>
                </TouchableOpacity>

                {showDismissedList && (
                  <View style={styles.dismissedListBox}>
                    <View style={styles.dismissedListHeader}>
                      <Text style={styles.dismissedListNote} maxFontSizeMultiplier={1.05}>
                        已確認「不是同一筆」之配對（本人／管理員操作已同步給全家；還原後會重新出現）
                      </Text>
                      <TouchableOpacity
                        style={styles.restoreAllBtn}
                        onPress={restoreAllDismissedDuplicatePairs}
                        activeOpacity={0.75}
                      >
                        <Text style={styles.restoreAllBtnText} maxFontSizeMultiplier={1.05}>
                          全部還原
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {activeDismissedItems.map(({ key, txA, txB }) => {
                      const invTx = txA.invoice_number ? txA : txB;
                      const manTx = invTx.id === txA.id ? txB : txA;
                      const canRestoreItem =
                        !isReadOnly &&
                        !currentLedger?.is_read_only &&
                        canModifyTransactionInCurrentMode(
                          invTx,
                          currentUser,
                          inAdminMode,
                          getMemberById(invTx.paid_by)
                        );
                      return (
                        <View key={key} style={styles.dismissedRow}>
                          <View style={{ flex: 1, marginRight: 8 }}>
                            <Text style={styles.dismissedRowTitle} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                              {manTx.merchant || '未填店家'} ⇄ {invTx.merchant || '未填店家'}
                            </Text>
                            <Text style={styles.dismissedRowSub} maxFontSizeMultiplier={1.05}>
                              NT$ {Number(manTx.amount).toLocaleString()} · {extractLocalYmdFromIso(manTx.transacted_at)}
                              {invTx.invoice_number ? ` · ${invTx.invoice_number}` : ''}
                            </Text>
                          </View>
                          {canRestoreItem ? (
                            <TouchableOpacity
                              style={styles.restoreOneBtn}
                              onPress={() => restoreDismissedDuplicatePair(key)}
                              activeOpacity={0.75}
                            >
                              <Text style={styles.restoreOneBtnText} maxFontSizeMultiplier={1.06}>
                                還原
                              </Text>
                            </TouchableOpacity>
                          ) : (
                            <View style={styles.lockBadge}>
                              <Text style={styles.lockBadgeText} maxFontSizeMultiplier={1.05}>
                                🔒 需管理員
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: isDark ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.45)',
      justifyContent: 'flex-end',
      width: '100%',
    },
    sheet: {
      backgroundColor: colors.background.modal,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingTop: 14,
      paddingBottom: Platform.OS === 'ios' ? 30 : 16,
      paddingHorizontal: 16,
      maxHeight: '90%',
      width: '100%',
      maxWidth: 600,
      alignSelf: 'center',
      overflow: 'hidden',
      borderTopWidth: isDark ? 1 : 0,
      borderTopColor: isDark ? colors.border.default : 'transparent',
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
      width: '100%',
    },
    title: {
      fontSize: 17,
      fontWeight: '700',
      color: colors.text.primary,
    },
    subtitle: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 2,
    },
    closeBtn: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    },
    closeBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.muted,
    },
    toolbarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 12,
    },
    scopeToggleGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    scopeChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border.default,
      backgroundColor: colors.background.card,
    },
    scopeChipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    scopeChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    scopeChipTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '700',
    },
    batchBtn: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: colors.brand.primary,
    },
    batchBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand.onPrimary,
    },
    scrollArea: {
      width: '100%',
      flexShrink: 1,
    },
    scrollContent: {
      paddingBottom: 20,
      gap: 12,
    },
    emptyBox: {
      paddingVertical: 32,
      paddingHorizontal: 16,
      borderRadius: 14,
      backgroundColor: colors.background.cardSubtle,
      alignItems: 'center',
    },
    emptyIcon: {
      fontSize: 32,
      marginBottom: 8,
    },
    emptyTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text.primary,
      marginBottom: 6,
      textAlign: 'center',
    },
    emptyDesc: {
      fontSize: 12.5,
      color: colors.text.secondary,
      textAlign: 'center',
      lineHeight: 18,
    },
    pairCard: {
      padding: 12,
      borderRadius: 14,
      borderWidth: 1.5,
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
      gap: 8,
    },
    pairCardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    pairHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    diffBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.background.card,
    },
    diffBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    lockBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(251, 191, 36, 0.4)' : '#FCD34D',
    },
    lockBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#B45309',
    },
    pairAmtText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.status.expense,
    },
    subCard: {
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      backgroundColor: isDark ? colors.background.card : '#FFFFFF',
      borderColor: isDark ? colors.border.default : '#CBD5E1',
    },
    subCardTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 3,
    },
    subCardTagKeep: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#34D399' : '#047857',
    },
    subCardTagMerge: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    subCardLinkText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
    },
    subCardMerchant: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.primary,
      marginBottom: 2,
    },
    subCardInvLine: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.brand.primaryText,
      marginBottom: 2,
    },
    subCardMeta: {
      fontSize: 12,
      color: colors.text.secondary,
      lineHeight: 17,
    },
    subCardItemSummary: {
      fontSize: 11.5,
      color: colors.text.muted,
      marginTop: 3,
      lineHeight: 16,
    },
    mergePreviewHint: {
      fontSize: 12,
      color: colors.brand.primaryText,
      lineHeight: 17,
    },
    lockHintText: {
      fontSize: 12,
      color: isDark ? '#FCD34D' : '#92400E',
      lineHeight: 17,
    },
    actionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      alignItems: 'center',
      marginTop: 2,
    },
    primaryBtn: {
      flexGrow: 1,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
      backgroundColor: colors.brand.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.brand.onPrimary,
    },
    secondaryBtn: {
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? colors.border.default : '#CBD5E1',
      backgroundColor: isDark ? colors.background.card : '#FFFFFF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    btnDisabled: {
      opacity: 0.6,
    },
    hiddenOthersBanner: {
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFFBEB',
      borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FCD34D',
    },
    hiddenOthersBannerText: {
      fontSize: 12,
      lineHeight: 17,
      fontWeight: '600',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    dismissedSection: {
      marginTop: 4,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      backgroundColor: colors.background.cardSubtle,
      overflow: 'hidden',
    },
    dismissedToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    dismissedToggleText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    dismissedChevron: {
      fontSize: 12,
      color: colors.text.muted,
      fontWeight: '700',
    },
    dismissedListBox: {
      borderTopWidth: 1,
      borderTopColor: colors.border.default,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
    },
    dismissedListHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    dismissedListNote: {
      flex: 1,
      fontSize: 11,
      color: colors.text.muted,
    },
    restoreAllBtn: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    restoreAllBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    dismissedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    dismissedRowTitle: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.text.primary,
    },
    dismissedRowSub: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 2,
    },
    restoreOneBtn: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      backgroundColor: colors.brand.primarySubtle,
    },
    restoreOneBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
  });
