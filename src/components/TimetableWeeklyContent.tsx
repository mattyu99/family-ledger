import React, { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './common/Text';
import { HorizontalScrollView } from './HorizontalScrollView';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import {
  compareEventTimes,
  getDisplayDayKeysForTimetable,
  TIMETABLE_DAY_KEYS,
  TIMETABLE_DAY_LABELS,
} from '../lib/timetable';
import {
  LedgerTimetable,
  TimetableAfterSchoolEvent,
  TimetableDayKey,
  TimetablePeriodSlot,
} from '../types/database';

export interface TimetableWeeklyContentProps {
  timetable: LedgerTimetable;
  todayDayKey: TimetableDayKey;
  editable: boolean;
  getMemberShortLabel: (memberId?: string | null) => string;
  /** 網格左右滑動提示遮罩融合背景色（預設為卡片底色） */
  scrollHintBgColor?: string;
  onPressPeriods?: (focusPeriodKey?: string) => void;
  onPressCell?: (day: TimetableDayKey, period: TimetablePeriodSlot) => void;
  onPressAddEvent?: (defaultDay: TimetableDayKey) => void;
  onPressEvent?: (event: TimetableAfterSchoolEvent) => void;
  emptyScheduleHint?: string;
}

const stripLeadingAvatar = (label: string) => label.replace(/^[^\s]+\s*/, '').trim() || label;

/**
 * 週課表共用主體元件：
 * 統一「生活 → 週課表（唯讀）」與「設定 → 課表與固定日程管理（可編輯）」
 * 的學校週課表網格、放學後行程與大人每週固定時段排程排版。
 */
export const TimetableWeeklyContent: React.FC<TimetableWeeklyContentProps> = ({
  timetable,
  todayDayKey,
  editable,
  getMemberShortLabel,
  scrollHintBgColor,
  onPressPeriods,
  onPressCell,
  onPressAddEvent,
  onPressEvent,
  emptyScheduleHint = '目前尚未排定固定時段。',
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const effectiveGridHintBg = scrollHintBgColor || colors.background.card;
  const displayDayKeys = useMemo(
    () => getDisplayDayKeysForTimetable(timetable),
    [timetable]
  );

  if (timetable.mode === 'school') {
    const endDayLabel = displayDayKeys.length > 5 ? '週日' : '週五';
    const totalEvents = (timetable.after_school_events || []).length;

    return (
      <>
        <Text style={styles.sectionHint} maxFontSizeMultiplier={1.08}>
          {editable
            ? `💡 點左側節次可改上／下課時間、點格子可改科目或老師（左右滑動看週一～${endDayLabel}）`
            : `👁️ 唯讀檢視（左右滑動看週一～${endDayLabel}）`}
        </Text>

        <HorizontalScrollView
          showsHorizontalScrollIndicator
          showScrollHints
          scrollHintBgColor={effectiveGridHintBg}
          containerStyle={styles.gridScrollBox}
        >
          <View>
            {/* 表頭 */}
            <View style={styles.gridRow}>
              {editable ? (
                <TouchableOpacity
                  style={[styles.periodHeaderCell, styles.gridHeaderCell]}
                  activeOpacity={0.7}
                  onPress={() => onPressPeriods?.()}
                >
                  <Text style={styles.gridHeaderText} maxFontSizeMultiplier={1.05}>
                    節次 ✎
                  </Text>
                </TouchableOpacity>
              ) : (
                <View style={[styles.periodHeaderCell, styles.gridHeaderCell]}>
                  <Text style={styles.gridHeaderText} maxFontSizeMultiplier={1.05}>
                    節次
                  </Text>
                </View>
              )}

              {displayDayKeys.map((dayKey) => {
                const isToday = dayKey === todayDayKey;
                return (
                  <View
                    key={dayKey}
                    style={[
                      styles.dayHeaderCell,
                      styles.gridHeaderCell,
                      isToday && styles.gridHeaderCellToday,
                    ]}
                  >
                    <Text
                      style={[
                        styles.gridHeaderText,
                        isToday && styles.gridHeaderTextToday,
                      ]}
                      maxFontSizeMultiplier={1.05}
                    >
                      {TIMETABLE_DAY_LABELS[dayKey]}
                      {isToday ? '·今' : ''}
                    </Text>
                  </View>
                );
              })}
            </View>

            {/* 各節次列 */}
            {(timetable.periods || []).map((period) => (
              <View key={period.key} style={styles.gridRow}>
                {editable ? (
                  <TouchableOpacity
                    style={styles.periodHeaderCell}
                    activeOpacity={0.7}
                    onPress={() => onPressPeriods?.(period.key)}
                  >
                    <Text
                      style={styles.periodLabelText}
                      maxFontSizeMultiplier={1.05}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.78}
                    >
                      {period.label}
                    </Text>
                    <Text style={styles.periodTimeText} maxFontSizeMultiplier={1.0}>
                      {period.startTime}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.periodHeaderCell}>
                    <Text
                      style={styles.periodLabelText}
                      maxFontSizeMultiplier={1.05}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.78}
                    >
                      {period.label}
                    </Text>
                    <Text style={styles.periodTimeText} maxFontSizeMultiplier={1.0}>
                      {period.startTime}
                    </Text>
                  </View>
                )}

                {displayDayKeys.map((dayKey) => {
                  const cell = timetable.school_grid?.[dayKey]?.[period.key];
                  const isToday = dayKey === todayDayKey;
                  const subMeta = [cell?.teacher, cell?.room].filter(Boolean).join(' · ');
                  const cellStyle = [
                    styles.subjectCell,
                    isToday && styles.subjectCellToday,
                    cell?.subject && styles.subjectCellFilled,
                  ];
                  const cellInner = (
                    <>
                      <Text
                        style={[
                          styles.subjectCellText,
                          !cell?.subject && styles.subjectCellEmptyText,
                        ]}
                        maxFontSizeMultiplier={1.08}
                        numberOfLines={2}
                      >
                        {cell?.subject || (editable ? '+' : '—')}
                      </Text>
                      {subMeta ? (
                        <Text
                          style={styles.subjectCellSubText}
                          maxFontSizeMultiplier={1.0}
                          numberOfLines={1}
                        >
                          {subMeta}
                        </Text>
                      ) : null}
                    </>
                  );

                  if (editable) {
                    return (
                      <TouchableOpacity
                        key={`${dayKey}-${period.key}`}
                        style={cellStyle}
                        activeOpacity={0.7}
                        onPress={() => onPressCell?.(dayKey, period)}
                      >
                        {cellInner}
                      </TouchableOpacity>
                    );
                  }

                  return (
                    <View key={`${dayKey}-${period.key}`} style={cellStyle}>
                      {cellInner}
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        </HorizontalScrollView>

        {/* 放學後與週末固定行程 */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text
              style={styles.sectionTitle}
              maxFontSizeMultiplier={1.04}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              🌙 放學後與週末行程 ({totalEvents})
            </Text>
            {editable && (
              <TouchableOpacity
                style={styles.sectionAddBtn}
                activeOpacity={0.75}
                onPress={() => onPressAddEvent?.('mon')}
              >
                <Text style={styles.sectionAddBtnText} maxFontSizeMultiplier={1.02} numberOfLines={1}>
                  ＋ 新增行程
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {totalEvents === 0 ? (
            <Text style={styles.emptyNote} maxFontSizeMultiplier={1.08}>
              {editable
                ? '尚未安排放學後補習班、晚自習或才藝接送，點擊「＋ 新增行程」即可建立。'
                : '目前尚未安排課後補習或週末才藝行程。'}
            </Text>
          ) : (
            TIMETABLE_DAY_KEYS.map((dayKey) => {
              const dayEvs = (timetable.after_school_events || [])
                .filter((ev) => ev.day === dayKey)
                .sort(compareEventTimes);
              if (dayEvs.length === 0) return null;
              return (
                <View key={dayKey} style={styles.weeklyDayGroup}>
                  <Text style={styles.weeklyDayLabel} maxFontSizeMultiplier={1.08}>
                    {TIMETABLE_DAY_LABELS[dayKey]}
                  </Text>
                  {dayEvs.map((ev) => {
                    const pickupText =
                      ev.pickupMode === 'member' && ev.pickupMemberId
                        ? `🚗 ${stripLeadingAvatar(getMemberShortLabel(ev.pickupMemberId))}`
                        : ev.pickupMode === 'self'
                        ? '🚌 自返'
                        : '';
                    const rowInner = (
                      <>
                        <Text
                          style={styles.weeklyEventTime}
                          maxFontSizeMultiplier={1.08}
                          numberOfLines={1}
                        >
                          {ev.startTime}
                          {ev.endTime ? `~${ev.endTime}` : ''}
                        </Text>
                        <View style={styles.weeklyEventBody}>
                          <Text style={styles.weeklyEventTitle} maxFontSizeMultiplier={1.1}>
                            {ev.title}
                            {ev.location ? ` · ${ev.location}` : ''}
                          </Text>
                          {ev.bringItems && ev.bringItems.length > 0 && (
                            <Text style={styles.weeklyEventSub} maxFontSizeMultiplier={1.06}>
                              🎒 {ev.bringItems.join('、')}
                            </Text>
                          )}
                        </View>
                        {pickupText ? (
                          <Text
                            style={styles.weeklyEventPickup}
                            maxFontSizeMultiplier={1.05}
                            numberOfLines={1}
                          >
                            {pickupText}
                          </Text>
                        ) : null}
                      </>
                    );

                    if (editable) {
                      return (
                        <TouchableOpacity
                          key={ev.id}
                          style={styles.weeklyEventRow}
                          activeOpacity={0.75}
                          onPress={() => onPressEvent?.(ev)}
                        >
                          {rowInner}
                        </TouchableOpacity>
                      );
                    }

                    return (
                      <View key={ev.id} style={styles.weeklyEventRow}>
                        {rowInner}
                      </View>
                    );
                  })}
                </View>
              );
            })
          )}
        </View>
      </>
    );
  }

  /* 純時段模式（大人運動／進修或寒暑假） */
  const totalScheduleEvents = (timetable.after_school_events || []).length;

  return (
    <View style={styles.sectionBlock}>
      <View style={styles.sectionHeaderRow}>
        <Text
          style={styles.sectionTitle}
          maxFontSizeMultiplier={1.04}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
        >
          🗓️ 每週固定時段排程 ({totalScheduleEvents})
        </Text>
        {editable && (
          <TouchableOpacity
            style={styles.sectionAddBtn}
            activeOpacity={0.75}
            onPress={() => onPressAddEvent?.('tue')}
          >
            <Text style={styles.sectionAddBtnText} maxFontSizeMultiplier={1.02} numberOfLines={1}>
              ＋ 新增時段
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {TIMETABLE_DAY_KEYS.map((dayKey) => {
        const dayEvs = (timetable.after_school_events || [])
          .filter((ev) => ev.day === dayKey)
          .sort(compareEventTimes);
        if (!editable && dayEvs.length === 0) return null;

        return (
          <View key={dayKey} style={styles.scheduleDayCard}>
            <View style={styles.scheduleDayHeader}>
              <Text
                style={[
                  styles.scheduleDayTitle,
                  dayKey === todayDayKey && { color: colors.brand.primaryText },
                ]}
                maxFontSizeMultiplier={1.08}
              >
                {TIMETABLE_DAY_LABELS[dayKey]}
                {dayKey === todayDayKey ? '（今天）' : ''}
              </Text>
              {editable && (
                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => onPressAddEvent?.(dayKey)}
                >
                  <Text style={styles.scheduleDayAddText} maxFontSizeMultiplier={1.08}>
                    ＋ 加入
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {dayEvs.length === 0 ? (
              <Text style={styles.scheduleDayEmpty} maxFontSizeMultiplier={1.06}>
                無排程
              </Text>
            ) : (
              dayEvs.map((ev) => {
                const rowInner = (
                  <>
                    <Text
                      style={styles.weeklyEventTime}
                      maxFontSizeMultiplier={1.08}
                      numberOfLines={1}
                    >
                      {ev.startTime}
                      {ev.endTime ? `~${ev.endTime}` : ''}
                    </Text>
                    <View style={styles.weeklyEventBody}>
                      <Text style={styles.weeklyEventTitle} maxFontSizeMultiplier={1.1}>
                        {ev.title}
                        {ev.location ? ` · ${ev.location}` : ''}
                      </Text>
                      {ev.bringItems && ev.bringItems.length > 0 && (
                        <Text style={styles.weeklyEventSub} maxFontSizeMultiplier={1.06}>
                          🎒 {ev.bringItems.join('、')}
                        </Text>
                      )}
                    </View>
                  </>
                );

                if (editable) {
                  return (
                    <TouchableOpacity
                      key={ev.id}
                      style={styles.weeklyEventRow}
                      activeOpacity={0.75}
                      onPress={() => onPressEvent?.(ev)}
                    >
                      {rowInner}
                    </TouchableOpacity>
                  );
                }

                return (
                  <View key={ev.id} style={styles.weeklyEventRow}>
                    {rowInner}
                  </View>
                );
              })
            )}
          </View>
        );
      })}

      {!editable && totalScheduleEvents === 0 && (
        <Text style={styles.emptyNote} maxFontSizeMultiplier={1.08}>
          {emptyScheduleHint}
        </Text>
      )}
    </View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    sectionHint: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.text.muted,
      marginBottom: 6,
    },
    gridScrollBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      backgroundColor: colors.background.card,
      overflow: 'hidden',
      marginBottom: 12,
    },
    gridRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    gridHeaderCell: {
      backgroundColor: colors.background.cardSubtle,
      paddingVertical: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    gridHeaderCellToday: {
      backgroundColor: colors.brand.primarySubtle,
    },
    gridHeaderText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.text.secondary,
    },
    gridHeaderTextToday: {
      color: colors.brand.primaryText,
    },
    periodHeaderCell: {
      width: 62,
      minHeight: 54,
      paddingVertical: 6,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.background.cardSubtle,
      borderRightWidth: 1,
      borderRightColor: colors.border.default,
    },
    dayHeaderCell: {
      width: 78,
      borderRightWidth: 1,
      borderRightColor: colors.border.default,
    },
    periodLabelText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: colors.text.primary,
      textAlign: 'center',
    },
    periodTimeText: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 1,
    },
    subjectCell: {
      width: 78,
      minHeight: 54,
      paddingHorizontal: 4,
      paddingVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
      borderRightWidth: 1,
      borderRightColor: colors.border.default,
      backgroundColor: colors.background.card,
    },
    subjectCellToday: {
      backgroundColor: isDark ? 'rgba(99, 102, 241, 0.12)' : '#F5F3FF',
    },
    subjectCellFilled: {
      backgroundColor: isDark ? 'rgba(148, 163, 184, 0.08)' : '#FAFAFA',
    },
    subjectCellText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
      textAlign: 'center',
    },
    subjectCellEmptyText: {
      color: colors.text.muted,
      fontWeight: '400',
    },
    subjectCellSubText: {
      fontSize: 10,
      color: colors.text.secondary,
      marginTop: 2,
      textAlign: 'center',
    },
    sectionBlock: {
      backgroundColor: colors.background.card,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      marginBottom: 16,
      gap: 8,
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    sectionTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    sectionAddBtn: {
      flexShrink: 0,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    sectionAddBtnText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    emptyNote: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.text.muted,
    },
    weeklyDayGroup: {
      gap: 4,
      paddingTop: 4,
    },
    weeklyDayLabel: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    weeklyEventRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 8,
      borderRadius: 10,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    weeklyEventTime: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
      minWidth: 78,
      flexShrink: 0,
    },
    weeklyEventBody: {
      flex: 1,
      minWidth: 0,
    },
    weeklyEventTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.primary,
    },
    weeklyEventSub: {
      fontSize: 11.5,
      color: colors.text.muted,
      marginTop: 2,
    },
    weeklyEventPickup: {
      flexShrink: 0,
      fontSize: 11.5,
      fontWeight: '700',
      color: isDark ? '#5EEAD4' : '#0F766E',
    },
    scheduleDayCard: {
      padding: 10,
      borderRadius: 12,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      gap: 6,
    },
    scheduleDayHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    scheduleDayTitle: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    scheduleDayAddText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    scheduleDayEmpty: {
      fontSize: 12,
      color: colors.text.muted,
    },
  });
