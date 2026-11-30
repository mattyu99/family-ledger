import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Modal,
  StyleSheet,
  TouchableOpacity,
  } from 'react-native';
import { Text } from './common/Text';

import { useTheme } from '../theme/ThemeContext';

export interface MonthPickerModalProps {
  visible: boolean;
  onClose: () => void;
  selectedMonth: string; // 'all' or 'YYYY-MM' or 'YYYY'
  onSelectMonth: (month: string) => void;
  availableMonths?: { ym: string; count: number }[];
  availableYears?: { year: number; count: number }[];
}

export const MonthPickerModal: React.FC<MonthPickerModalProps> = ({
  visible,
  onClose,
  selectedMonth,
  onSelectMonth,
  availableMonths = [],
  availableYears = [],
}) => {
  const { isDark, colors } = useTheme();
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const lastMonthDate = new Date();
  lastMonthDate.setDate(1);
  lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);
  const lastMonthYm = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

  // 年份切換器 (預設選中月份的年份或當前年份)
  const [pickerYear, setPickerYear] = useState<number>(() => {
    if (selectedMonth && selectedMonth !== 'all') {
      if (selectedMonth.includes('-')) {
        const y = parseInt(selectedMonth.split('-')[0], 10);
        if (!isNaN(y)) return y;
      } else if (/^\d{4}$/.test(selectedMonth)) {
        const y = parseInt(selectedMonth, 10);
        if (!isNaN(y)) return y;
      }
    }
    return now.getFullYear();
  });

  // 當彈窗開啟或 selectedMonth 變更時，同步切換至對應年份
  useEffect(() => {
    if (visible && selectedMonth && selectedMonth !== 'all') {
      if (selectedMonth.includes('-')) {
        const y = parseInt(selectedMonth.split('-')[0], 10);
        if (!isNaN(y)) setPickerYear(y);
      } else if (/^\d{4}$/.test(selectedMonth)) {
        const y = parseInt(selectedMonth, 10);
        if (!isNaN(y)) setPickerYear(y);
      }
    }
  }, [visible, selectedMonth]);

  // 月份交易次數 Map
  const txCountMap = useMemo(() => {
    const map = new Map<string, number>();
    availableMonths.forEach(m => {
      map.set(m.ym, m.count);
    });
    return map;
  }, [availableMonths]);

  // 當前 pickerYear 之全年度交易筆數
  const yearCount = useMemo(() => {
    if (availableYears && availableYears.length > 0) {
      const found = availableYears.find(y => y.year === pickerYear);
      if (found) return found.count;
    }
    const prefix = `${pickerYear}-`;
    return availableMonths
      .filter(m => m.ym.startsWith(prefix))
      .reduce((sum, m) => sum + m.count, 0);
  }, [availableMonths, availableYears, pickerYear]);

  if (!visible) return null;

  const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose} />
        <View style={[styles.card, { backgroundColor: colors.background.modal, borderColor: colors.border.default, borderWidth: 1 }]}>
          {/* 頂部標題 */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={[styles.title, { color: colors.text.primary }]} maxFontSizeMultiplier={1.15} numberOfLines={1}>📅 選擇統計期間</Text>
              <Text style={[styles.subtitle, { color: colors.text.muted }]} maxFontSizeMultiplier={1.08}>自由選擇全年度或任意月份查看財務分析</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={[styles.closeBtn, { backgroundColor: colors.background.cardSubtle }]}>
              <Text style={[styles.closeText, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 快捷選項 */}
          <View style={styles.quickRow}>
            <TouchableOpacity
              style={[
                styles.quickChip,
                { backgroundColor: colors.background.cardSubtle },
                selectedMonth === currentYm && {
                  backgroundColor: colors.brand.primarySubtle,
                  borderWidth: 1.5,
                  borderColor: colors.brand.primary,
                },
              ]}
              onPress={() => {
                onSelectMonth(currentYm);
                onClose();
              }}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.quickChipText,
                  { color: colors.text.secondary },
                  selectedMonth === currentYm && { color: colors.brand.primaryText, fontWeight: '700' },
                ]}
                maxFontSizeMultiplier={1.08}
                numberOfLines={1}
              >
                📍 本月
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.quickChip,
                { backgroundColor: colors.background.cardSubtle },
                selectedMonth === lastMonthYm && {
                  backgroundColor: colors.brand.primarySubtle,
                  borderWidth: 1.5,
                  borderColor: colors.brand.primary,
                },
              ]}
              onPress={() => {
                onSelectMonth(lastMonthYm);
                onClose();
              }}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.quickChipText,
                  { color: colors.text.secondary },
                  selectedMonth === lastMonthYm && { color: colors.brand.primaryText, fontWeight: '700' },
                ]}
                maxFontSizeMultiplier={1.08}
                numberOfLines={1}
              >
                📅 上月
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.quickChip,
                { backgroundColor: colors.background.cardSubtle },
                selectedMonth === String(now.getFullYear()) && {
                  backgroundColor: colors.brand.primarySubtle,
                  borderWidth: 1.5,
                  borderColor: colors.brand.primary,
                },
              ]}
              onPress={() => {
                onSelectMonth(String(now.getFullYear()));
                onClose();
              }}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.quickChipText,
                  { color: colors.text.secondary },
                  selectedMonth === String(now.getFullYear()) && { color: colors.brand.primaryText, fontWeight: '700' },
                ]}
                maxFontSizeMultiplier={1.08}
                numberOfLines={1}
              >
                🗓️ 今年
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.quickChip,
                { backgroundColor: colors.background.cardSubtle },
                selectedMonth === 'all' && {
                  backgroundColor: colors.brand.primarySubtle,
                  borderWidth: 1.5,
                  borderColor: colors.brand.primary,
                },
              ]}
              onPress={() => {
                onSelectMonth('all');
                onClose();
              }}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.quickChipText,
                  { color: colors.text.secondary },
                  selectedMonth === 'all' && { color: colors.brand.primaryText, fontWeight: '700' },
                ]}
                maxFontSizeMultiplier={1.08}
                numberOfLines={1}
              >
                🌐 全部
              </Text>
            </TouchableOpacity>
          </View>

          {/* 年份切換控制列 */}
          <View style={[styles.yearRow, { backgroundColor: colors.background.cardSubtle }]}>
            <TouchableOpacity
              style={[styles.yearArrowBtn, { backgroundColor: colors.background.card }]}
              onPress={() => setPickerYear(y => y - 1)}
              activeOpacity={0.7}
            >
              <Text style={[styles.yearArrowText, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.1}>◀</Text>
            </TouchableOpacity>

            <Text style={[styles.yearTitleText, { color: colors.text.primary }]} maxFontSizeMultiplier={1.15} numberOfLines={1}>{pickerYear} 年</Text>

            <TouchableOpacity
              style={[styles.yearArrowBtn, { backgroundColor: colors.background.card }]}
              onPress={() => setPickerYear(y => y + 1)}
              activeOpacity={0.7}
            >
              <Text style={[styles.yearArrowText, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.1}>▶</Text>
            </TouchableOpacity>
          </View>

          {/* 全年度統計選擇按鈕 */}
          <TouchableOpacity
            style={[
              styles.fullYearBtn,
              { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
              selectedMonth === String(pickerYear) && {
                backgroundColor: colors.brand.primary,
                borderColor: colors.brand.primary,
              },
            ]}
            onPress={() => {
              onSelectMonth(String(pickerYear));
              onClose();
            }}
            activeOpacity={0.7}
          >
            <View style={[styles.fullYearBtnLeft, { flexShrink: 1 }]}>
              <Text
                style={[
                  styles.fullYearBtnText,
                  { color: colors.text.primary },
                  selectedMonth === String(pickerYear) && { color: colors.brand.onPrimary },
                ]}
                maxFontSizeMultiplier={1.08}
                numberOfLines={1}
              >
                🗓️ 查看 {pickerYear} 全年度統計
              </Text>
              <Text
                style={[
                  styles.fullYearCountText,
                  { color: colors.text.muted },
                  selectedMonth === String(pickerYear) && { color: colors.brand.onPrimary, opacity: 0.85 },
                ]}
                maxFontSizeMultiplier={1.08}
                numberOfLines={1}
              >
                ({yearCount} 筆記帳)
              </Text>
            </View>
            {selectedMonth === String(pickerYear) ? (
              <View style={[styles.fullYearActiveBadge, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                <Text style={[styles.fullYearActiveBadgeText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.08} numberOfLines={1}>✓ 目前選取</Text>
              </View>
            ) : (
              <Text style={[styles.fullYearArrowHint, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.08} numberOfLines={1}>選擇 ➔</Text>
            )}
          </TouchableOpacity>

          {/* 12 個月份網格 (4 列 x 3 行) */}
          <View style={styles.monthGrid}>
            {MONTHS.map(m => {
              const ym = `${pickerYear}-${String(m).padStart(2, '0')}`;
              const isSelected = selectedMonth === ym;
              const isCurrent = ym === currentYm;
              const txCount = txCountMap.get(ym) || 0;

              return (
                <TouchableOpacity
                  key={ym}
                  style={[
                    styles.monthGridItem,
                    { backgroundColor: colors.background.cardSubtle, borderColor: colors.border.default },
                    isCurrent && !isSelected && {
                      backgroundColor: colors.brand.primarySubtle,
                      borderColor: colors.brand.primaryBorder,
                    },
                    isSelected && {
                      backgroundColor: colors.brand.primary,
                      borderColor: colors.brand.primary,
                    },
                  ]}
                  onPress={() => {
                    onSelectMonth(ym);
                    onClose();
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.monthGridText,
                      { color: colors.text.primary },
                      isCurrent && !isSelected && { color: colors.brand.primaryText },
                      isSelected && { color: colors.brand.onPrimary, fontWeight: '800' },
                    ]}
                    maxFontSizeMultiplier={1.08}
                    numberOfLines={1}
                  >
                    {m} 月
                  </Text>
                  {isCurrent && !isSelected && (
                    <Text style={[styles.currentMonthBadgeText, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.05} numberOfLines={1}>本月</Text>
                  )}
                  {txCount > 0 && !isSelected && (
                    <Text style={[styles.txCountBadgeText, { color: colors.text.muted }]} maxFontSizeMultiplier={1.05} numberOfLines={1}>{txCount}筆</Text>
                  )}
                  {isSelected && (
                    <Text style={[styles.selectedCheckText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.08} numberOfLines={1}>✓</Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>

          {/* 關閉按鈕 */}
          <TouchableOpacity style={[styles.cancelBtn, { backgroundColor: colors.background.cardSubtle }]} onPress={onClose} activeOpacity={0.8}>
            <Text style={[styles.cancelBtnText, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.1} numberOfLines={1}>關閉</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
  },
  closeText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '700',
  },
  quickRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  quickChip: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
  },
  quickChipActive: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1.5,
    borderColor: '#4F46E5',
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  quickChipTextActive: {
    color: '#4F46E5',
    fontWeight: '700',
  },
  yearRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  yearArrowBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  yearArrowText: {
    fontSize: 12,
    color: '#4F46E5',
    fontWeight: '700',
  },
  yearTitleText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E293B',
  },
  fullYearBtn: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 14,
  },
  fullYearBtnActive: {
    backgroundColor: '#4F46E5',
    borderColor: '#4338CA',
  },
  fullYearBtnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  fullYearBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  fullYearBtnTextActive: {
    color: '#FFFFFF',
  },
  fullYearCountText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
  },
  fullYearCountTextActive: {
    color: '#E0E7FF',
  },
  fullYearActiveBadge: {
    backgroundColor: '#4338CA',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  fullYearActiveBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  fullYearArrowHint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6366F1',
  },
  monthGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  monthGridItem: {
    width: '23%',
    height: 52,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  monthGridItemActive: {
    backgroundColor: '#4F46E5',
    borderColor: '#4F46E5',
  },
  monthGridItemCurrent: {
    borderColor: '#6366F1',
    backgroundColor: '#EEF2FF',
  },
  monthGridText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  monthGridTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  monthGridTextCurrent: {
    color: '#4F46E5',
  },
  currentMonthBadgeText: {
    fontSize: 9,
    color: '#6366F1',
    fontWeight: '600',
    marginTop: 1,
  },
  txCountBadgeText: {
    fontSize: 9,
    color: '#94A3B8',
    fontWeight: '500',
    marginTop: 1,
  },
  selectedCheckText: {
    fontSize: 11,
    color: '#FFFFFF',
    fontWeight: '800',
    marginTop: 1,
  },
  cancelBtn: {
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '600',
  },
});
