import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../common/Text';
import { SettingsSheetModal } from './SettingsSheetModal';
import { useTheme } from '../../theme/ThemeContext';
import { ThemeColors } from '../../theme/colors';
import {
  Category,
  CustomPaymentMethod,
  DeletedTransactionRecord,
  PaymentAccount,
  Profile,
  TransactionType,
} from '../../types/database';
import {
  RECYCLE_BIN_RETENTION_DAYS,
  computeRemainingRetentionDays,
  computeRestoreBalanceDeltas,
  formatDeletedSnapshotSummary,
  getDeleteSourceLabel,
} from '../../lib/recycleBin';
import { showAlert, showConfirm } from '../../lib/alert';

type FilterKind = 'all' | TransactionType;

const FILTER_OPTIONS: { key: FilterKind; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
  { key: 'transfer', label: '轉帳' },
  { key: 'memo', label: '記事' },
];

const pad2 = (n: number): string => String(n).padStart(2, '0');

const formatFullDateTime = (iso?: string | null): string => {
  if (!iso) return '未知時間';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '未知時間';
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

const formatShortDateTime = (iso?: string | null): string => {
  if (!iso) return '未知時間';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '未知時間';
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

export interface DeletedTransactionsModalProps {
  visible: boolean;
  onClose: () => void;
  ledgerName: string;
  isReadOnly?: boolean;
  isAdminMode: boolean;
  categories: Category[];
  paymentMethods: CustomPaymentMethod[];
  paymentAccounts: PaymentAccount[];
  getMemberById: (id?: string) => Profile | undefined;
  fetchDeletedTransactions: () => Promise<{
    items: DeletedTransactionRecord[];
    schemaUpgraded: boolean;
    error?: string;
  }>;
  restoreDeletedTransaction: (
    record: DeletedTransactionRecord
  ) => Promise<{ success: boolean; error?: string }>;
  purgeDeletedSnapshot: (
    txId?: string
  ) => Promise<{ success: boolean; purgedCount?: number; error?: string }>;
  onCountChange?: (restorableCount: number) => void;
}

export const DeletedTransactionsModal: React.FC<DeletedTransactionsModalProps> = ({
  visible,
  onClose,
  ledgerName,
  isReadOnly = false,
  isAdminMode,
  categories,
  paymentMethods,
  paymentAccounts,
  getMemberById,
  fetchDeletedTransactions,
  restoreDeletedTransaction,
  purgeDeletedSnapshot,
  onCountChange,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  const [items, setItems] = useState<DeletedTransactionRecord[]>([]);
  const [schemaUpgraded, setSchemaUpgraded] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isClearingAll, setIsClearingAll] = useState(false);
  const [showLegacySection, setShowLegacySection] = useState(false);

  const loadItems = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetchDeletedTransactions();
      const nextItems = Array.isArray(res.items) ? res.items : [];
      setItems(nextItems);
      setSchemaUpgraded(res.schemaUpgraded !== false);
      if (res.error) setLoadError(res.error);
      onCountChange?.(nextItems.filter((it) => Boolean(it.snapshot)).length);
    } catch (err: any) {
      setLoadError(err?.message || '讀取回收桶失敗，請稍後再試');
    } finally {
      setIsLoading(false);
    }
  }, [fetchDeletedTransactions, onCountChange]);

  useEffect(() => {
    if (visible) {
      setFilterKind('all');
      setShowLegacySection(false);
      loadItems();
    }
  }, [visible, loadItems]);

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    (categories || []).forEach((c) => {
      if (c?.id) map.set(c.id, `${c.icon ? `${c.icon} ` : ''}${c.name}`);
    });
    return map;
  }, [categories]);

  const methodNameMap = useMemo(() => {
    const map = new Map<string, string>([
      ['cash', '💵 現金'],
      ['credit_card', '💳 信用卡'],
      ['line_pay', '💚 LINE Pay'],
      ['px_pay', '🔵 全支付'],
      ['easycard_pay', '🩵 悠遊付'],
      ['jkopay', '🟣 街口支付'],
      ['stored_value', '🎟️ 儲值卡'],
      ['transfer', '⇄ 轉帳'],
      ['google_pay', '📱 Google Pay'],
      ['medical_pay', '🏥 醫指付'],
      ['dali_pay', '💳 行動支付'],
      ['other', '🔖 其他'],
    ]);
    (paymentMethods || []).forEach((pm) => {
      if (pm?.id) map.set(pm.id, `${pm.icon ? `${pm.icon} ` : ''}${pm.name}`);
    });
    return map;
  }, [paymentMethods]);

  const accountNameMap = useMemo(() => {
    const map = new Map<string, string>();
    (paymentAccounts || []).forEach((acc) => {
      if (acc?.id) map.set(acc.id, acc.name);
    });
    return map;
  }, [paymentAccounts]);

  const restorableItems = useMemo(
    () => items.filter((item) => Boolean(item.snapshot)),
    [items]
  );

  const legacyItems = useMemo(
    () => items.filter((item) => !item.snapshot),
    [items]
  );

  const enrichedRestorable = useMemo(() => {
    return restorableItems.map((record) => {
      const catId = record.snapshot?.category_id;
      const categoryLabel = catId ? categoryNameMap.get(catId) : undefined;
      const summary = formatDeletedSnapshotSummary(record, {
        categoryName: categoryLabel,
      });
      return { record, categoryLabel, summary };
    });
  }, [restorableItems, categoryNameMap]);

  const countsByKind = useMemo(() => {
    const counts: Record<FilterKind, number> = {
      all: enrichedRestorable.length,
      expense: 0,
      income: 0,
      transfer: 0,
      memo: 0,
    };
    enrichedRestorable.forEach(({ summary }) => {
      if (summary.txType in counts) {
        counts[summary.txType] += 1;
      }
    });
    return counts;
  }, [enrichedRestorable]);

  const filteredItems = useMemo(() => {
    if (filterKind === 'all') return enrichedRestorable;
    return enrichedRestorable.filter((it) => it.summary.txType === filterKind);
  }, [enrichedRestorable, filterKind]);

  const promptAdminModeRequired = () => {
    showAlert(
      '🔒 管理員專屬功能',
      '「永久清除」與「清空回收桶」僅限管理員模式執行，避免誤點導致資料無法救回。\n請先關閉此視窗，點擊首頁頂部的【🛡️ 日常模式】切換為管理員模式。'
    );
  };

  const handleConfirmRestore = (
    record: DeletedTransactionRecord,
    title: string,
    amount: number,
    txType: TransactionType
  ) => {
    if (isReadOnly) {
      showAlert('🔒 唯讀帳本保護中', `「${ledgerName}」為唯讀封存帳本，無法還原交易。`);
      return;
    }
    const deltaMap = record.snapshot
      ? computeRestoreBalanceDeltas(record.snapshot, paymentAccounts)
      : new Map<string, number>();

    let balanceHint = '';
    if (deltaMap.size > 0) {
      const lines: string[] = [];
      deltaMap.forEach((delta, accId) => {
        const accName = accountNameMap.get(accId) || '帳戶';
        const sign = delta > 0 ? '補回' : '扣回';
        lines.push(`• ${accName}：自動${sign} NT$ ${Math.abs(delta).toLocaleString()}`);
      });
      balanceHint = `\n\n帳戶餘額將同步調整：\n${lines.join('\n')}`;
    }

    const amountLine = txType === 'memo' ? '' : `（NT$ ${amount.toLocaleString()}）`;
    showConfirm(
      '♻️ 還原已刪除明細',
      `確定要將「${title}」${amountLine}還原回原日期與分類嗎？${balanceHint}`,
      async () => {
        setBusyId(record.id);
        try {
          const res = await restoreDeletedTransaction(record);
          if (!res.success) {
            showAlert('還原失敗', res.error || '無法還原此筆交易，請稍後再試');
            return;
          }
          const nextItems = items.filter((it) => it.id !== record.id);
          setItems(nextItems);
          onCountChange?.(nextItems.filter((it) => Boolean(it.snapshot)).length);
          showAlert('✅ 已成功還原', `「${title}」${amountLine}已還原回帳本，並同步更新至家人裝置。`);
        } finally {
          setBusyId(null);
        }
      }
    );
  };

  const handleConfirmPurgeOne = (record: DeletedTransactionRecord, title: string) => {
    if (!isAdminMode) {
      promptAdminModeRequired();
      return;
    }
    if (isReadOnly) {
      showAlert('🔒 唯讀帳本保護中', `「${ledgerName}」為唯讀封存帳本，無法清除快照。`);
      return;
    }
    showConfirm(
      '⚠️ 永久清除此筆快照',
      `確定要永久清除「${title}」的備份快照嗎？\n清除後將無法再透過回收桶還原。`,
      async () => {
        setBusyId(record.id);
        try {
          const res = await purgeDeletedSnapshot(record.id);
          if (!res.success) {
            showAlert('清除失敗', res.error || '無法清除此筆快照');
            return;
          }
          const nextItems = items.filter((it) => it.id !== record.id);
          setItems(nextItems);
          onCountChange?.(nextItems.filter((it) => Boolean(it.snapshot)).length);
        } finally {
          setBusyId(null);
        }
      }
    );
  };

  const handleConfirmPurgeAll = () => {
    if (!isAdminMode) {
      promptAdminModeRequired();
      return;
    }
    if (isReadOnly) {
      showAlert('🔒 唯讀帳本保護中', `「${ledgerName}」為唯讀封存帳本，無法清空回收桶。`);
      return;
    }
    if (restorableItems.length === 0) return;
    showConfirm(
      '⚠️ 清空全部可還原快照',
      `確定要永久清除本帳本全部 ${restorableItems.length} 筆可還原快照嗎？\n清除後所有紀錄將無法再透過回收桶還原。`,
      async () => {
        setIsClearingAll(true);
        try {
          const res = await purgeDeletedSnapshot();
          if (!res.success) {
            showAlert('清空失敗', res.error || '無法清空回收桶');
            return;
          }
          const nextItems = items.filter((it) => !it.snapshot);
          setItems(nextItems);
          onCountChange?.(0);
          showAlert('已清空回收桶', '已永久清除所有可還原的刪除快照。');
        } finally {
          setIsClearingAll(false);
        }
      }
    );
  };

  const getTypeVisual = (txType: TransactionType) => {
    switch (txType) {
      case 'income':
        return {
          icon: '💰',
          label: '收入',
          amountPrefix: '+',
          amountColor: isDark ? '#34D399' : '#059669',
          pillBg: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
          pillText: isDark ? '#6EE7B7' : '#047857',
        };
      case 'transfer':
        return {
          icon: '⇄',
          label: '轉帳',
          amountPrefix: '',
          amountColor: isDark ? '#93C5FD' : '#2563EB',
          pillBg: isDark ? 'rgba(59, 130, 246, 0.2)' : '#EFF6FF',
          pillText: isDark ? '#BFDBFE' : '#1D4ED8',
        };
      case 'memo':
        return {
          icon: '📌',
          label: '記事',
          amountPrefix: '',
          amountColor: colors.text.secondary,
          pillBg: isDark ? 'rgba(168, 85, 247, 0.22)' : '#F5F3FF',
          pillText: isDark ? '#D8B4FE' : '#6D28D9',
        };
      default:
        return {
          icon: '🧾',
          label: '支出',
          amountPrefix: '-',
          amountColor: isDark ? '#FCA5A5' : '#DC2626',
          pillBg: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEF2F2',
          pillText: isDark ? '#FECACA' : '#B91C1C',
        };
    }
  };

  return (
    <SettingsSheetModal
      visible={visible}
      onClose={onClose}
      title="🗑️ 交易回收桶"
      subtitle={`保留近 ${RECYCLE_BIN_RETENTION_DAYS} 天刪除紀錄 · ${ledgerName}`}
      headerRight={
        <TouchableOpacity
          onPress={loadItems}
          disabled={isLoading}
          style={styles.refreshBtn}
          activeOpacity={0.75}
        >
          <Text style={styles.refreshBtnText} maxFontSizeMultiplier={1.1}>
            {isLoading ? '載入中…' : '↻ 重新整理'}
          </Text>
        </TouchableOpacity>
      }
    >
      {/* 說明提示卡 */}
      <View style={styles.infoCard}>
        <Text style={styles.infoText}>
          所有刪除的收支、轉帳與生活記事皆會保留 {RECYCLE_BIN_RETENTION_DAYS} 天供一鍵還原；期滿後系統自動清理快照內容以節省空間。個人專屬記事僅本人可見。
        </Text>
      </View>

      {/* 尚未套用遷移 SQL 溫和提示 */}
      {!schemaUpgraded && (
        <View style={styles.warningCard}>
          <Text style={styles.warningTitle}>⏳ 雲端資料庫尚未開啟快照功能</Text>
          <Text style={styles.warningBody}>
            請先至 Supabase SQL Editor 執行最新遷移檔（20261220_transaction_recycle_bin.sql），完成後即可跨裝置檢視操作人、刪除原因並一鍵還原。
          </Text>
        </View>
      )}

      {!!loadError && (
        <View style={styles.warningCard}>
          <Text style={styles.warningBody}>{loadError}</Text>
        </View>
      )}

      {/* 頂部統計與清空按鈕列 */}
      <View style={styles.summaryBar}>
        <Text style={styles.summaryText}>
          共 {restorableItems.length} 筆可還原 · 保留 {RECYCLE_BIN_RETENTION_DAYS} 天
        </Text>
        {restorableItems.length > 0 && (
          <TouchableOpacity
            onPress={handleConfirmPurgeAll}
            disabled={isClearingAll}
            style={[
              styles.clearAllBtn,
              !isAdminMode || isReadOnly ? styles.clearAllBtnLocked : styles.clearAllBtnDanger,
            ]}
            activeOpacity={0.75}
          >
            <Text
              style={[
                styles.clearAllBtnText,
                !isAdminMode || isReadOnly ? styles.clearAllTextLocked : styles.clearAllTextDanger,
              ]}
              maxFontSizeMultiplier={1.1}
            >
              {isClearingAll ? '清空中…' : !isAdminMode ? '🔒 清空回收桶' : '清空回收桶'}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* 類型篩選列（單排平順橫向捲動，125% 大字不落單、不裁切） */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroll}
        contentContainerStyle={styles.filterRow}
      >
        {FILTER_OPTIONS.map((opt) => {
          const active = filterKind === opt.key;
          const cnt = countsByKind[opt.key];
          return (
            <TouchableOpacity
              key={opt.key}
              onPress={() => setFilterKind(opt.key)}
              style={[styles.filterChip, active && styles.filterChipActive]}
              activeOpacity={0.75}
            >
              <Text
                style={[styles.filterChipText, active && styles.filterChipTextActive]}
                maxFontSizeMultiplier={1.1}
                numberOfLines={1}
              >
                {opt.label} {cnt}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* 載入中 */}
      {isLoading && items.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="small" color={colors.brand.primary} />
          <Text style={styles.emptySubText}>正在讀取近 30 天刪除紀錄…</Text>
        </View>
      ) : filteredItems.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyEmoji}>✨</Text>
          <Text style={styles.emptyTitle}>
            {restorableItems.length === 0
              ? `近 ${RECYCLE_BIN_RETENTION_DAYS} 天內沒有可還原的刪除明細`
              : '此分類目前沒有刪除明細'}
          </Text>
          <Text style={styles.emptySubText}>
            未來若有誤刪的消費或記事，都會暫存在這裡讓您安心救回。
          </Text>
        </View>
      ) : (
        <View style={styles.listGap}>
          {filteredItems.map(({ record, categoryLabel, summary }) => {
            const visual = getTypeVisual(summary.txType);
            const snap = record.snapshot || {};
            const sourceInfo = getDeleteSourceLabel(record.delete_source);
            const remainDays = computeRemainingRetentionDays(record.deleted_at, RECYCLE_BIN_RETENTION_DAYS);
            const actorName =
              record.deleted_by_name?.trim() ||
              (record.deleted_by ? getMemberById(record.deleted_by)?.display_name : '') ||
              '家庭成員';
            const payerName = snap.paid_by ? getMemberById(snap.paid_by)?.display_name : undefined;
            const methodLabel = snap.payment_method ? methodNameMap.get(snap.payment_method) : undefined;
            const accountName = snap.account_id ? accountNameMap.get(snap.account_id) : undefined;
            const isBusy = busyId === record.id;

            const paymentDetailParts: string[] = [];
            if (summary.txType !== 'memo') {
              if (methodLabel) paymentDetailParts.push(methodLabel);
              if (accountName) paymentDetailParts.push(accountName);
            }
            if (payerName) {
              paymentDetailParts.push(summary.txType === 'memo' ? `負責人：${payerName}` : `付款：${payerName}`);
            }

            const sourceBadgeStyle =
              sourceInfo.tone === 'merge'
                ? styles.sourceBadgeMerge
                : sourceInfo.tone === 'sync'
                ? styles.sourceBadgeSync
                : styles.sourceBadgeManual;
            const sourceTextStyle =
              sourceInfo.tone === 'merge'
                ? styles.sourceTextMerge
                : sourceInfo.tone === 'sync'
                ? styles.sourceTextSync
                : styles.sourceTextManual;

            return (
              <View key={record.id} style={styles.itemCard}>
                {/* 上排：類型標籤靠左、金額靠右；下排：全寬標題不擠壓 */}
                <View style={styles.cardHeaderCol}>
                  <View style={styles.cardBadgeAmountRow}>
                    <View style={[styles.typePill, { backgroundColor: visual.pillBg }]}>
                      <Text
                        style={[styles.typePillText, { color: visual.pillText }]}
                        maxFontSizeMultiplier={1.08}
                        numberOfLines={1}
                      >
                        {visual.icon} {visual.label}
                      </Text>
                    </View>
                    {summary.txType !== 'memo' && (
                      <Text style={[styles.itemAmount, { color: visual.amountColor }]}>
                        {visual.amountPrefix}NT$ {summary.amount.toLocaleString()}
                      </Text>
                    )}
                  </View>
                  <Text style={styles.itemTitle}>{summary.title}</Text>
                </View>

                {/* 交易內容細節（短片語 flexWrap，避免人名與分類在窄螢幕被拆字） */}
                <View style={styles.detailBlock}>
                  <View style={styles.metaWrapRow}>
                    <Text style={styles.detailText}>
                      📅 原交易：{formatFullDateTime(snap.transacted_at)}
                    </Text>
                    {categoryLabel && summary.txType !== 'memo' && (
                      <Text style={styles.detailText}>· {categoryLabel}</Text>
                    )}
                  </View>
                  {paymentDetailParts.length > 0 && (
                    <View style={styles.metaWrapRow}>
                      {paymentDetailParts.map((part, idx) => (
                        <Text key={idx} style={styles.detailText}>
                          {idx > 0 ? `· ${part}` : part}
                        </Text>
                      ))}
                    </View>
                  )}
                  {!!summary.invoiceNumber && (
                    <Text style={styles.detailText}>🧾 發票號碼：{summary.invoiceNumber}</Text>
                  )}
                  {!!summary.subtitleNote && (
                    <Text style={styles.noteText}>備註：{summary.subtitleNote}</Text>
                  )}
                </View>

                {/* 刪除稽核資訊列（獨立欄位避免操作人姓名折成孤字） */}
                <View style={styles.auditBox}>
                  <View style={styles.auditTopRow}>
                    <View style={[styles.sourceBadge, sourceBadgeStyle]}>
                      <Text
                        style={[styles.sourceBadgeText, sourceTextStyle]}
                        maxFontSizeMultiplier={1.08}
                        numberOfLines={1}
                      >
                        {sourceInfo.icon} {sourceInfo.label}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.remainText,
                        remainDays <= 5 && styles.remainTextUrgent,
                      ]}
                      maxFontSizeMultiplier={1.08}
                      numberOfLines={1}
                    >
                      剩 {remainDays} 天
                    </Text>
                  </View>
                  <View style={styles.metaWrapRow}>
                    <Text style={styles.auditMetaText}>
                      🗑️ 刪除：{formatShortDateTime(record.deleted_at)}
                    </Text>
                    <Text style={styles.auditMetaText}>· 操作人：{actorName}</Text>
                  </View>
                </View>

                {/* 操作按鈕列 */}
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    onPress={() =>
                      handleConfirmRestore(record, summary.title, summary.amount, summary.txType)
                    }
                    disabled={isBusy || isReadOnly || isClearingAll}
                    style={[
                      styles.restoreBtn,
                      (isReadOnly || isBusy || isClearingAll) && styles.btnDisabled,
                    ]}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.restoreBtnText} maxFontSizeMultiplier={1.12}>
                      {isBusy ? '處理中…' : '♻️ 還原此筆'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleConfirmPurgeOne(record, summary.title)}
                    disabled={isBusy || isClearingAll}
                    style={[
                      styles.purgeBtn,
                      !isAdminMode || isReadOnly ? styles.purgeBtnLocked : styles.purgeBtnDanger,
                    ]}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.purgeBtnText,
                        !isAdminMode || isReadOnly ? styles.purgeTextLocked : styles.purgeTextDanger,
                      ]}
                      maxFontSizeMultiplier={1.12}
                    >
                      {!isAdminMode ? '🔒 永久清除' : '永久清除'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* 系統升級前無快照舊紀錄（預設收合） */}
      {legacyItems.length > 0 && (
        <View style={styles.legacyWrap}>
          <TouchableOpacity
            onPress={() => setShowLegacySection((v) => !v)}
            style={styles.legacyToggle}
            activeOpacity={0.75}
          >
            <Text style={styles.legacyToggleText}>
              {showLegacySection ? '▾' : '▸'} 無內容快照的舊刪除紀錄（{legacyItems.length} 筆）
            </Text>
          </TouchableOpacity>
          {showLegacySection && (
            <View style={styles.legacyList}>
              {legacyItems.map((rec) => (
                <View key={rec.id} style={styles.legacyRow}>
                  <Text style={styles.legacyRowText}>
                    刪除時間：{formatFullDateTime(rec.deleted_at)}
                  </Text>
                  <Text style={styles.legacyRowSub}>
                    系統升級前刪除，無內容快照可還原
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}
    </SettingsSheetModal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    refreshBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border.default,
    },
    refreshBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    infoCard: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 12,
      padding: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border.default,
      marginBottom: 12,
    },
    infoText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.text.secondary,
    },
    warningCard: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FFFBEB',
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FCD34D',
      marginBottom: 12,
    },
    warningTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
      marginBottom: 4,
    },
    warningBody: {
      fontSize: 12,
      lineHeight: 18,
      color: isDark ? '#FDE68A' : '#B45309',
    },
    summaryBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 10,
    },
    summaryText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.primary,
    },
    clearAllBtn: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
    },
    clearAllBtnDanger: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.18)' : '#FEF2F2',
      borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FECACA',
    },
    clearAllBtnLocked: {
      backgroundColor: colors.background.cardSubtle,
      borderColor: colors.border.default,
    },
    clearAllBtnText: {
      fontSize: 12,
      fontWeight: '700',
    },
    clearAllTextDanger: {
      color: isDark ? '#FCA5A5' : '#B91C1C',
    },
    clearAllTextLocked: {
      color: colors.text.muted,
    },
    filterScroll: {
      marginBottom: 14,
      flexGrow: 0,
    },
    filterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingRight: 4,
    },
    filterChip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      flexShrink: 0,
    },
    filterChipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    filterChipText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    filterChipTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '700',
    },
    centerBox: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 36,
      gap: 10,
    },
    emptyBox: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 36,
      paddingHorizontal: 16,
      borderRadius: 14,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border.default,
      gap: 8,
    },
    emptyEmoji: {
      fontSize: 28,
    },
    emptyTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text.primary,
      textAlign: 'center',
    },
    emptySubText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.text.secondary,
      textAlign: 'center',
    },
    listGap: {
      gap: 12,
    },
    itemCard: {
      backgroundColor: colors.background.card,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border.default,
      gap: 10,
    },
    cardHeaderCol: {
      gap: 6,
    },
    cardBadgeAmountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    metaWrapRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 6,
      rowGap: 2,
    },
    typePill: {
      alignSelf: 'flex-start',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    typePillText: {
      fontSize: 12,
      fontWeight: '700',
    },
    itemTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text.primary,
      lineHeight: 22,
    },
    itemAmount: {
      fontSize: 16,
      fontWeight: '800',
      flexShrink: 0,
    },
    detailBlock: {
      gap: 4,
    },
    detailText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.text.secondary,
    },
    noteText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.text.primary,
    },
    auditBox: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 10,
      padding: 10,
      gap: 6,
    },
    auditTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    sourceBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    sourceBadgeManual: {
      backgroundColor: isDark ? 'rgba(148, 163, 184, 0.22)' : '#E2E8F0',
    },
    sourceBadgeMerge: {
      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.22)' : '#DBEAFE',
    },
    sourceBadgeSync: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
    },
    sourceBadgeText: {
      fontSize: 12,
      fontWeight: '700',
    },
    sourceTextManual: {
      color: isDark ? '#E2E8F0' : '#334155',
    },
    sourceTextMerge: {
      color: isDark ? '#93C5FD' : '#1D4ED8',
    },
    sourceTextSync: {
      color: isDark ? '#FCD34D' : '#92400E',
    },
    remainText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    remainTextUrgent: {
      color: isDark ? '#FCA5A5' : '#DC2626',
    },
    auditMetaText: {
      fontSize: 12,
      lineHeight: 18,
      color: colors.text.secondary,
    },
    actionRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginTop: 2,
    },
    restoreBtn: {
      flex: 1,
      minWidth: 132,
      backgroundColor: colors.brand.primary,
      borderRadius: 10,
      paddingVertical: 10,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    restoreBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.inverse,
    },
    purgeBtn: {
      minWidth: 112,
      borderRadius: 10,
      paddingVertical: 10,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
    },
    purgeBtnDanger: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
      borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FECACA',
    },
    purgeBtnLocked: {
      backgroundColor: colors.background.cardSubtle,
      borderColor: colors.border.default,
    },
    purgeBtnText: {
      fontSize: 13,
      fontWeight: '700',
    },
    purgeTextDanger: {
      color: isDark ? '#FCA5A5' : '#B91C1C',
    },
    purgeTextLocked: {
      color: colors.text.muted,
    },
    btnDisabled: {
      opacity: 0.55,
    },
    legacyWrap: {
      marginTop: 18,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border.default,
      paddingTop: 12,
    },
    legacyToggle: {
      paddingVertical: 8,
    },
    legacyToggleText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    legacyList: {
      gap: 8,
      marginTop: 6,
    },
    legacyRow: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 10,
      padding: 10,
      gap: 2,
    },
    legacyRowText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    legacyRowSub: {
      fontSize: 12,
      color: colors.text.muted,
    },
  });
