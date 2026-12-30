import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
  } from 'react-native';
import { Text } from './common/Text';
import { showAlert } from '../lib/alert';

import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { MemberAvatar } from './MemberAvatar';
import {
  fetchCloudLedgersSummary,
  CloudLedgerSummary,
  CloudDatabaseQuota,
} from '../lib/cloudLedgerService';
import { fetchDemoTryoutsStats, DemoTryoutsStats } from '../lib/demoAnalytics';
import { SWEETHOME_LEDGER_ID } from '../constants/sweethomeDemo';

const EMPTY_KNOWN_LEDGERS: any[] = [];

interface CloudLedgerManagerModalProps {
  visible: boolean;
  currentLedgerId: string;
  knownLedgers?: any[];
  onClose: () => void;
  onLedgerDeleted?: (deletedId: string) => void;
}

export const CloudLedgerManagerModal: React.FC<CloudLedgerManagerModalProps> = ({
  visible,
  currentLedgerId,
  knownLedgers = EMPTY_KNOWN_LEDGERS,
  onClose,
  onLedgerDeleted,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const [loading, setLoading] = useState<boolean>(false);
  const [quotaExpanded, setQuotaExpanded] = useState<boolean>(true);
  const [ledgers, setLedgers] = useState<CloudLedgerSummary[]>([]);
  const [quota, setQuota] = useState<CloudDatabaseQuota | null>(null);
  const [demoStats, setDemoStats] = useState<DemoTryoutsStats | null>(null);
  const [filterType, setFilterType] = useState<'all' | 'active' | 'test' | 'ghost'>('all');

  const knownLedgersRef = React.useRef(knownLedgers);
  useEffect(() => {
    knownLedgersRef.current = knownLedgers;
  }, [knownLedgers]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [data, stats] = await Promise.all([
        fetchCloudLedgersSummary(knownLedgersRef.current),
        fetchDemoTryoutsStats(),
      ]);
      setLedgers(data.ledgers);
      setQuota(data.quota);
      setDemoStats(stats);
    } catch (e) {
      console.warn('載入雲端帳本總管失敗:', e);
      showAlert('載入失敗', '無法讀取雲端資料庫帳本清單，請檢查網路連線。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      loadData();
    }
  }, [visible, loadData]);

  const filteredLedgers = useMemo(() => {
    if (filterType === 'active') return ledgers.filter(l => l.txCount > 0);
    if (filterType === 'test') return ledgers.filter(l => l.isTest);
    if (filterType === 'ghost') return ledgers.filter(l => l.isGhost);
    return ledgers;
  }, [ledgers, filterType]);

  const ghostLedgers = useMemo(() => ledgers.filter(l => l.isGhost), [ledgers]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <View style={styles.headerBadge}>
                <Text style={styles.headerBadgeText}>👑 安全唯讀 · 雲端空間總管</Text>
              </View>
              <Text style={styles.title} maxFontSizeMultiplier={1.2}>☁️ 雲端帳本總管</Text>
              <Text style={styles.subtitle} maxFontSizeMultiplier={1.1}>
                全資料庫帳本現況盤點與 500 MB 容量監控
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 篩選切換列 (置頂固定，切換分類最便捷) */}
          <View style={styles.filterBar}>
            <TouchableOpacity
              style={[styles.filterChip, filterType === 'all' && styles.filterChipActive]}
              onPress={() => setFilterType('all')}
            >
              <Text style={[styles.filterChipText, filterType === 'all' && styles.filterChipTextActive]}>
                全部 ({ledgers.length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.filterChip, filterType === 'active' && styles.filterChipActive]}
              onPress={() => setFilterType('active')}
            >
              <Text style={[styles.filterChipText, filterType === 'active' && styles.filterChipTextActive]}>
                🟢 活躍 ({ledgers.filter(l => l.txCount > 0).length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.filterChip, filterType === 'test' && styles.filterChipActive]}
              onPress={() => setFilterType('test')}
            >
              <Text style={[styles.filterChipText, filterType === 'test' && styles.filterChipTextActive]}>
                🟡 測試 ({ledgers.filter(l => l.isTest).length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.filterChip, filterType === 'ghost' && styles.filterChipActive]}
              onPress={() => setFilterType('ghost')}
            >
              <Text style={[styles.filterChipText, filterType === 'ghost' && styles.filterChipTextActive]}>
                🔴 空帳本 ({ghostLedgers.length})
              </Text>
            </TouchableOpacity>
          </View>

          {/* 帳本清單與捲動區域 */}
          {loading && ledgers.length === 0 ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color={colors.brand.primary} />
              <Text style={styles.loadingText}>正在從雲端盤點全體帳本...</Text>
            </View>
          ) : (
            <ScrollView
              style={styles.listScroll}
              contentContainerStyle={styles.listScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {/* 容量指標看板 (移入捲動區，隨滑動自然上推，支援一鍵收合) */}
              {quota && (
                <View style={styles.quotaCard}>
                  <TouchableOpacity
                    style={styles.quotaRow}
                    onPress={() => setQuotaExpanded(prev => !prev)}
                    activeOpacity={0.7}
                  >
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={styles.quotaTitle}>🗄️ PostgreSQL 資料庫用量</Text>
                      <View style={styles.quotaMiniPercentBadge}>
                        <Text style={styles.quotaMiniPercentBadgeText}>{quota.dbUsedPercent}%</Text>
                      </View>
                    </View>
                    <View style={styles.quotaToggleBtn}>
                      <Text style={styles.quotaToggleBtnText}>
                        {quotaExpanded ? '收合 ▲' : '展開詳情 ▼'}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  <Text style={styles.quotaSub}>
                    {quota.isEstimated ? '估算 ' : '約 '}
                    {quota.dbUsedMb} MB / {quota.dbMaxMb} MB (剩餘約 {Math.max(0, Number((quota.dbMaxMb - quota.dbUsedMb).toFixed(1)))} MB · {Math.max(0, 100 - quota.dbUsedPercent)}% 可用)
                  </Text>
                  <View style={styles.quotaBarTrack}>
                    <View style={[styles.quotaBarFill, { width: `${Math.max(1.5, Math.min(100, quota.dbUsedPercent))}%` }]} />
                  </View>

                  {quotaExpanded && (
                    <>
                      <View style={[styles.quotaRow, { marginTop: 10 }]}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.quotaTitle}>📦 雲端電子帳單 Storage</Text>
                          <Text style={styles.quotaSub}>
                            {quota.isEstimated ? '估算 ' : '約 '}
                            {quota.storageUsedMb} MB / {quota.storageMaxMb} MB (剩餘約 {Math.max(0, Number((quota.storageMaxMb - quota.storageUsedMb).toFixed(1)))} MB)
                          </Text>
                        </View>
                        <Text style={styles.quotaPercentText}>
                          {quota.storageUsedPercent < 0.1 ? '< 0.1%' : `${quota.storageUsedPercent}%`}
                        </Text>
                      </View>
                      <View style={styles.quotaBarTrack}>
                        <View style={[styles.quotaBarFill, { width: `${Math.max(1.5, Math.min(100, quota.storageUsedPercent))}%`, backgroundColor: '#10B981' }]} />
                      </View>

                      {/* 統計膠囊列 */}
                      <View style={styles.statsPillRow}>
                        <View style={styles.statsPill}>
                          <Text style={styles.statsPillNum}>{quota.totalLedgers}</Text>
                          <Text style={styles.statsPillLabel}>總帳本數</Text>
                        </View>
                        <View style={[styles.statsPill, { borderColor: '#86EFAC' }]}>
                          <Text style={[styles.statsPillNum, { color: '#16A34A' }]}>{quota.activeLedgers}</Text>
                          <Text style={styles.statsPillLabel}>🟢 活躍帳本</Text>
                        </View>
                        <View style={[styles.statsPill, { borderColor: '#FCA5A5' }]}>
                          <Text style={[styles.statsPillNum, { color: '#DC2626' }]}>{quota.ghostLedgers}</Text>
                          <Text style={styles.statsPillLabel}>🔴 空帳本</Text>
                        </View>
                      </View>
                    </>
                  )}
                </View>
              )}

              {/* 重新整理按鈕 */}
              <View style={styles.actionBar}>
                <TouchableOpacity
                  style={styles.refreshBtn}
                  onPress={loadData}
                  disabled={loading}
                  activeOpacity={0.7}
                >
                  <Text style={styles.refreshBtnText}>
                    {loading ? '載入中...' : '🔄 重新整理雲端現況'}
                  </Text>
                </TouchableOpacity>
              </View>
              {filteredLedgers.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyIcon}>✨</Text>
                  <Text style={styles.emptyText}>此分類下沒有帳本</Text>
                </View>
              ) : (
                filteredLedgers.map((l, index) => {
                  const isCurrent = l.id === currentLedgerId;
                  return (
                    <View key={l.id} style={[styles.ledgerCard, isCurrent && styles.ledgerCardCurrent]}>
                      <View style={styles.ledgerHeader}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                            <Text style={styles.ledgerName} numberOfLines={1}>
                              {index + 1}. 【{l.name}】
                            </Text>
                            {isCurrent && (
                              <View style={styles.badgeCurrent}>
                                <Text style={styles.badgeCurrentText}>使用中 ✓</Text>
                              </View>
                            )}
                            {l.txCount > 0 ? (
                              <View style={styles.badgeActive}>
                                <Text style={styles.badgeActiveText}>🟢 {l.txCount} 筆交易</Text>
                              </View>
                            ) : l.isGhost ? (
                              <View style={styles.badgeGhost}>
                                <Text style={styles.badgeGhostText}>🔴 無成員空帳本</Text>
                              </View>
                            ) : (
                              <View style={styles.badgeTest}>
                                <Text style={styles.badgeTestText}>🟡 測試帳本</Text>
                              </View>
                            )}
                          </View>

                          <Text style={styles.ledgerMeta}>
                            建立：{l.createdAt} · 邀請碼：{l.inviteCode || '無'} · ID: {l.id.slice(0, 8)}...
                          </Text>
                        </View>
                      </View>

                      {/* 成員列表 */}
                      <View style={styles.memberBox}>
                        <Text style={styles.memberLabel}>
                          👥 成員 ({l.memberCount} 人)：
                        </Text>
                        {l.members.length === 0 ? (
                          <Text style={styles.memberEmpty}>無成員</Text>
                        ) : (
                          <View style={styles.memberChipsRow}>
                            {l.members.map((m, mIdx) => (
                              <View key={`${m.userId}_${mIdx}`} style={styles.memberChip}>
                                <MemberAvatar avatar={m.avatarUrl} size={15} style={styles.memberAvatar} />
                                <Text style={styles.memberChipText}>
                                  {m.displayName}
                                  {m.role === 'owner' ? ' (👑)' : ''}
                                </Text>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>

                      {/* 最新交易摘要 */}
                      {l.txCount > 0 && l.latestTxDate && (
                        <Text style={styles.txSummaryText}>
                          🕒 最新記帳活動：{l.latestTxDate}
                        </Text>
                      )}

                      {/* 示範帳本專屬：訪客試玩體驗統計 */}
                      {(l.id === SWEETHOME_LEDGER_ID || l.name.includes('SWEETHOME')) && demoStats && (
                        <View style={styles.demoStatsBox}>
                          <View style={styles.demoStatsHeader}>
                            <Text style={styles.demoStatsTitle}>
                              🎮 官方體驗試玩累積：
                              <Text style={styles.demoStatsHighlight}> {demoStats.totalVisitors} 位獨立訪客</Text>
                            </Text>
                          </View>
                          <Text style={styles.demoStatsDetail}>
                            📱 Android: {demoStats.androidCount} 人 · 🌐 Web 網頁: {demoStats.webCount} 人{demoStats.iosCount > 0 ? ` · 🍎 iOS: ${demoStats.iosCount} 人` : ''}
                            {demoStats.latestActiveAt ? ` · 最近試玩: ${demoStats.latestActiveAt}` : ''}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
              <View style={{ height: 40 }} />
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.75)' : 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 16,
    paddingHorizontal: 16,
    height: '90%',
    maxHeight: '90%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 20,
    borderTopWidth: isDark ? 1 : 0,
    borderTopColor: isDark ? colors.border.default : 'transparent',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? colors.border.default : '#F1F5F9',
  },
  headerBadge: {
    alignSelf: 'flex-start',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    marginBottom: 4,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
  },
  headerBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: isDark ? '#FCD34D' : '#B45309',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text.primary,
    marginBottom: 1,
  },
  subtitle: {
    fontSize: 11.5,
    color: colors.text.muted,
    lineHeight: 15,
  },
  closeBtn: {
    padding: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 999,
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.muted,
  },
  quotaCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 14,
    padding: 10,
    marginTop: 8,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  quotaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  quotaTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  quotaSub: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  quotaPercentText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  quotaMiniPercentBadge: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  quotaMiniPercentBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  quotaToggleBtn: {
    backgroundColor: isDark ? colors.background.card : '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  quotaToggleBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  quotaBarTrack: {
    height: 6,
    backgroundColor: isDark ? colors.background.card : '#E2E8F0',
    borderRadius: 999,
    overflow: 'hidden',
    marginTop: 6,
  },
  quotaBarFill: {
    height: '100%',
    backgroundColor: colors.brand.primary,
    borderRadius: 999,
  },
  statsPillRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: isDark ? colors.border.default : '#EEF2F6',
  },
  statsPill: {
    flex: 1,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderRadius: 10,
    paddingVertical: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  statsPillNum: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text.primary,
  },
  statsPillLabel: {
    fontSize: 10.5,
    color: colors.text.muted,
    fontWeight: '600',
    marginTop: 1,
  },
  actionBar: {
    flexDirection: 'row',
    marginTop: 8,
    marginBottom: 10,
  },
  refreshBtn: {
    flex: 1,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  refreshBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  filterBar: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? colors.border.default : '#F8FAFC',
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
  },
  filterChipActive: {
    backgroundColor: colors.brand.primary,
  },
  filterChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.muted,
  },
  filterChipTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: '700',
  },
  listScroll: {
    flex: 1,
  },
  listScrollContent: {
    paddingTop: 2,
    paddingBottom: 40,
  },
  loadingBox: {
    paddingVertical: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    fontSize: 13,
    color: colors.text.muted,
    marginTop: 12,
  },
  emptyBox: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  emptyIcon: {
    fontSize: 32,
    marginBottom: 6,
  },
  emptyText: {
    fontSize: 13,
    color: colors.text.muted,
  },
  ledgerCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    padding: 12,
    marginBottom: 10,
  },
  ledgerCardCurrent: {
    borderColor: isDark ? '#22C55E' : '#86EFAC',
    backgroundColor: isDark ? 'rgba(34, 197, 94, 0.15)' : '#F0FDF4',
  },
  ledgerHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  ledgerName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: colors.text.primary,
  },
  ledgerMeta: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 4,
  },
  badgeCurrent: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(52, 211, 153, 0.4)' : '#BBF7D0',
  },
  badgeCurrentText: {
    fontSize: 10,
    fontWeight: '800',
    color: isDark ? '#6EE7B7' : '#15803D',
  },
  badgeActive: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  badgeActiveText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  badgeTest: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  badgeTestText: {
    fontSize: 10,
    fontWeight: '700',
    color: isDark ? '#FCD34D' : '#B45309',
  },
  badgeGhost: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  badgeGhostText: {
    fontSize: 10,
    fontWeight: '700',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  memberBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: isDark ? colors.border.default : '#F1F5F9',
  },
  memberLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
    marginBottom: 4,
  },
  memberEmpty: {
    fontSize: 11,
    color: colors.text.muted,
    fontStyle: 'italic',
  },
  memberChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  memberChip: {
    backgroundColor: isDark ? colors.background.card : '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  memberAvatar: {
    fontSize: 13,
  },
  memberChipText: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  txSummaryText: {
    fontSize: 10.5,
    color: colors.text.muted,
    marginTop: 6,
  },
  demoStatsBox: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 8,
  },
  demoStatsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  demoStatsTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  demoStatsHighlight: {
    color: colors.brand.primaryText,
    fontWeight: '800',
  },
  demoStatsDetail: {
    fontSize: 10.5,
    color: isDark ? '#94A3B8' : '#64748B',
  },
});
