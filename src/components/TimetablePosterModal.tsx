import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  BackHandler,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Text } from './common/Text';
import { useTheme } from '../theme/ThemeContext';
import { useFontSize } from '../theme/FontSizeContext';
import { THEME_PALETTES, ThemeColors } from '../theme/colors';
import {
  buildPosterAfterSchoolGroups,
  buildPosterAfterSchoolRowData,
  buildPosterDailyDismissalData,
  buildPosterDailyMemoRowData,
  buildPosterTimeBandGrid,
  computePosterSubjectFontLayout,
  estimatePosterTextWidthUnits,
  formatLocalYmd,
  getSubjectPosterTone,
  getTimetableDayKeyForDate,
  hasSchoolGridWeekend,
  PosterGridEventItem,
  PosterSharedTime,
  PosterTimeBandKey,
  PosterTimeBandRow,
  resolveNearestExam,
  resolvePosterNowHighlight,
  TIMETABLE_DAY_KEYS,
  TIMETABLE_DAY_LABELS,
  TIMETABLE_DAY_SHORT_LABELS,
  TIMETABLE_PRESET_META,
  TIMETABLE_WEEKDAY_KEYS,
} from '../lib/timetable';
import { LedgerTimetable, Profile, TimetableDayKey } from '../types/database';

interface TimetablePosterModalProps {
  visible: boolean;
  timetable: LedgerTimetable | null;
  members: Profile[];
  onClose: () => void;
  onHardwareBackClose?: () => void;
}

export const TimetablePosterModal: React.FC<TimetablePosterModalProps> = ({
  visible,
  timetable,
  members,
  onClose,
  onHardwareBackClose,
}) => {
  const { isDark, themePreset } = useTheme();
  const { fontScale } = useFontSize();
  const { width: windowWidth } = useWindowDimensions();
  const isNarrowScreen = windowWidth <= 375;
  const posterUiScale = Math.max(0.9, Math.min(1.18, fontScale));
  const headerScale = Math.max(0.9, Math.min(1.22, fontScale));
  const metaScale = Math.max(0.9, Math.min(1.15, fontScale));

  const [invertAppearance, setInvertAppearance] = useState(false);
  const [highlightNow, setHighlightNow] = useState(true);
  const [showTimes, setShowTimes] = useState(true);
  const [showMeta, setShowMeta] = useState(true);
  const [includeWeekend, setIncludeWeekend] = useState(false);
  const [scheduleLayout, setScheduleLayout] = useState<'grid' | 'list'>('grid');
  const [pureMode, setPureMode] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const [hintOpacity] = useState(() => new Animated.Value(0));
  const [nowDate, setNowDate] = useState<Date>(() => new Date());
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [lastOpenedKey, setLastOpenedKey] = useState<string>('');
  const currentOpenKey = visible && timetable ? timetable.id : '';
  if (currentOpenKey && currentOpenKey !== lastOpenedKey && timetable) {
    setLastOpenedKey(currentOpenKey);
    setPureMode(false);
    setHintVisible(false);
    setInvertAppearance(false);
    setHighlightNow(true);
    setNowDate(new Date());
    setShowTimes(true);
    setScheduleLayout('grid');
    const hasSchoolMeta = Object.values(timetable.school_grid || {}).some((dayCol) =>
      Object.values(dayCol || {}).some((c) => Boolean(c?.teacher?.trim() || c?.room?.trim()))
    );
    const hasEventMeta = (timetable.after_school_events || []).some(
      (ev) =>
        Boolean(ev.location?.trim()) ||
        (Array.isArray(ev.bringItems) && ev.bringItems.some((b) => b.trim()))
    );
    setShowMeta(hasSchoolMeta || hasEventMeta);
    setIncludeWeekend(
      timetable.mode === 'school'
        ? hasSchoolGridWeekend(timetable)
        : (timetable.after_school_events || []).some((ev) => ev.day === 'sat' || ev.day === 'sun')
    );
  } else if (!currentOpenKey && lastOpenedKey) {
    setLastOpenedKey('');
  }

  const hasSchoolWeekend = useMemo(() => {
    if (!timetable) return false;
    return (
      hasSchoolGridWeekend(timetable) ||
      (timetable.after_school_events || []).some((ev) => ev.day === 'sat' || ev.day === 'sun')
    );
  }, [timetable]);

  // 關閉或切換時清理計時器與動畫透明度
  useEffect(() => {
    if (!visible) {
      hintOpacity.setValue(0);
    }
    return () => {
      if (hintTimerRef.current) {
        clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
    };
  }, [visible, hintOpacity]);

  // Android 返回鍵：先退出純淨截圖模式，再關閉海報
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (pureMode) {
        setPureMode(false);
        return true;
      }
      (onHardwareBackClose ?? onClose)();
      return true;
    });
    return () => sub.remove();
  }, [visible, pureMode, onClose, onHardwareBackClose]);

  // 開啟期間每 30 秒自動同步目前時間，並於切回前景時立即更新
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => {
      setNowDate(new Date());
    }, 30000);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setNowDate(new Date());
      }
    });
    return () => {
      clearInterval(timer);
      appStateSub.remove();
    };
  }, [visible]);

  const enterPureMode = () => {
    setPureMode(true);
    setHintVisible(true);
    hintOpacity.setValue(1);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => {
      Animated.timing(hintOpacity, {
        toValue: 0,
        duration: 380,
        useNativeDriver: Platform.OS !== 'web',
      }).start(() => setHintVisible(false));
    }, 1800);
  };

  const exitPureMode = () => {
    if (!pureMode) return;
    if (hintTimerRef.current) {
      clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    setHintVisible(false);
    setPureMode(false);
  };

  // 配色：支援海報內雙向切換淺色／深色預覽（預設跟隨目前 App 外觀）
  const effectiveIsDark = invertAppearance ? !isDark : isDark;
  const posterColors: ThemeColors = useMemo(() => {
    const palette = THEME_PALETTES[themePreset] || THEME_PALETTES.indigo;
    return effectiveIsDark ? palette.dark : palette.light;
  }, [themePreset, effectiveIsDark]);

  const styles = useMemo(
    () => getStyles(effectiveIsDark, posterColors, posterUiScale),
    [effectiveIsDark, posterColors, posterUiScale]
  );

  const member = useMemo(
    () => (timetable ? members.find((m) => m.id === timetable.member_id) : undefined),
    [members, timetable]
  );
  const memberName =
    (member?.custom_name || member?.display_name || '家庭成員')
      .replace(/\s*\(.*?\)\s*/g, '')
      .trim() || '家庭成員';
  const memberAvatar = (member?.custom_avatar || member?.avatar_url || '👤').trim() || '👤';

  const todayDayKey = useMemo(() => getTimetableDayKeyForDate(nowDate), [nowDate]);
  const todayYmd = useMemo(() => formatLocalYmd(nowDate), [nowDate]);
  const nowHmLabel = useMemo(
    () =>
      `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(
        2,
        '0'
      )}`,
    [nowDate]
  );

  const effectiveHighlightNow = highlightNow && !pureMode;
  const nowHighlight = useMemo(
    () => (timetable && effectiveHighlightNow ? resolvePosterNowHighlight(timetable, nowDate) : null),
    [timetable, effectiveHighlightNow, nowDate]
  );
  const activeEventIdSet = useMemo(
    () => new Set<string>(nowHighlight?.activeEventIds || []),
    [nowHighlight]
  );
  const nextEventIdSet = useMemo(
    () => new Set<string>(nowHighlight?.nextEventIds || []),
    [nowHighlight]
  );
  const activeBandSet = useMemo(
    () => new Set<PosterTimeBandKey>(nowHighlight?.activeTimeBandKeys || []),
    [nowHighlight]
  );
  const nextBandSet = useMemo(
    () => new Set<PosterTimeBandKey>(nowHighlight?.nextTimeBandKeys || []),
    [nowHighlight]
  );

  const isScheduleGrid = Boolean(timetable && timetable.mode === 'schedule' && scheduleLayout === 'grid');
  const isGridView = Boolean(timetable && (timetable.mode === 'school' || isScheduleGrid));

  const displayDayKeys: TimetableDayKey[] = useMemo(() => {
    if (!timetable) return TIMETABLE_WEEKDAY_KEYS;
    if (timetable.mode === 'schedule' && scheduleLayout === 'list') return TIMETABLE_DAY_KEYS;
    return includeWeekend ? TIMETABLE_DAY_KEYS : TIMETABLE_WEEKDAY_KEYS;
  }, [timetable, scheduleLayout, includeWeekend]);

  const periods = useMemo(() => timetable?.periods || [], [timetable]);

  const dismissalRowData = useMemo(
    () =>
      timetable && timetable.mode === 'school'
        ? buildPosterDailyDismissalData(timetable, displayDayKeys)
        : {
            hasAny: false,
            sharedTime: null,
            timeByDay: {},
            groups: [],
          },
    [timetable, displayDayKeys]
  );

  const memoRowData = useMemo(
    () =>
      timetable && timetable.mode === 'school'
        ? buildPosterDailyMemoRowData(timetable, displayDayKeys)
        : {
            hasAny: false,
            maxItemsPerDay: 0,
            itemsByDay: {},
          },
    [timetable, displayDayKeys]
  );

  const afterSchoolGroups = useMemo(
    () =>
      timetable
        ? buildPosterAfterSchoolGroups(
            timetable,
            members,
            timetable.mode === 'schedule' ? TIMETABLE_DAY_KEYS : displayDayKeys
          )
        : [],
    [timetable, members, displayDayKeys]
  );

  const afterSchoolRowData = useMemo(
    () =>
      timetable && timetable.mode === 'school'
        ? buildPosterAfterSchoolRowData(timetable, members, displayDayKeys)
        : {
            hasAnyInDisplayedDays: false,
            maxEventsPerDay: 0,
            eventsByDay: {},
            sharedTime: null,
          },
    [timetable, members, displayDayKeys]
  );

  const timeBandRows = useMemo(
    () =>
      timetable && isScheduleGrid
        ? buildPosterTimeBandGrid(timetable, members, displayDayKeys)
        : [],
    [timetable, isScheduleGrid, members, displayDayKeys]
  );

  // 表格檢視為五日模式時，若仍有週六／週日行程，在表底顯示精簡週末提醒
  const weekendOnlyGroups = useMemo(() => {
    if (!timetable || !isGridView || includeWeekend) return [];
    return buildPosterAfterSchoolGroups(timetable, members, ['sat', 'sun']);
  }, [timetable, isGridView, includeWeekend, members]);

  const totalAfterSchoolEvents = useMemo(
    () => (timetable?.after_school_events || []).length,
    [timetable]
  );

  const hasActiveAfterRow = useMemo(() => {
    if (!nowHighlight || activeEventIdSet.size === 0) return false;
    return Object.values(afterSchoolRowData.eventsByDay).some((list) =>
      (list || []).some((ev) => activeEventIdSet.has(ev.id))
    );
  }, [nowHighlight, activeEventIdSet, afterSchoolRowData.eventsByDay]);

  const hasNextAfterRow = useMemo(() => {
    if (!nowHighlight || nextEventIdSet.size === 0) return false;
    return Object.values(afterSchoolRowData.eventsByDay).some((list) =>
      (list || []).some((ev) => nextEventIdSet.has(ev.id))
    );
  }, [nowHighlight, nextEventIdSet, afterSchoolRowData.eventsByDay]);

  const nearestExam = useMemo(() => {
    if (!timetable) return null;
    const [y, m, d] = todayYmd.split('-').map(Number);
    return resolveNearestExam(timetable.exam_countdowns, new Date(y, m - 1, d, 0, 0, 0, 0));
  }, [timetable, todayYmd]);

  const totalClassCount = useMemo(() => {
    if (!timetable || timetable.mode !== 'school') return 0;
    let count = 0;
    displayDayKeys.forEach((d) => {
      const col = timetable.school_grid?.[d] || {};
      periods.forEach((p) => {
        if (col[p.key]?.subject?.trim()) count += 1;
      });
    });
    return count;
  }, [timetable, displayDayKeys, periods]);

  const hasAnyMetaInGrid = useMemo(() => {
    if (!timetable || timetable.mode !== 'school') return false;
    return displayDayKeys.some((d) =>
      periods.some((p) => {
        const cell = timetable.school_grid?.[d]?.[p.key];
        return Boolean(cell?.teacher?.trim() || cell?.room?.trim());
      })
    );
  }, [timetable, displayDayKeys, periods]);

  const visibleEventDays = isGridView ? TIMETABLE_DAY_KEYS : displayDayKeys;

  const hasAnyLocationInEvents = useMemo(() => {
    if (!timetable) return false;
    const daySet = new Set(visibleEventDays);
    return (timetable.after_school_events || []).some(
      (ev) => daySet.has(ev.day) && Boolean(ev.location?.trim())
    );
  }, [timetable, visibleEventDays]);

  const hasAnyBringInEvents = useMemo(() => {
    if (!timetable) return false;
    const daySet = new Set(visibleEventDays);
    return (timetable.after_school_events || []).some((ev) => {
      if (!daySet.has(ev.day)) return false;
      const isWeekendFooterEvent =
        timetable.mode === 'school' && !includeWeekend && (ev.day === 'sat' || ev.day === 'sun');
      if (timetable.mode !== 'schedule' && !isWeekendFooterEvent) return false;
      return Array.isArray(ev.bringItems) && ev.bringItems.some((b) => b.trim());
    });
  }, [timetable, visibleEventDays, includeWeekend]);

  const hasAnyLocationInAfterSchool = hasAnyLocationInEvents || hasAnyBringInEvents;

  const detailTypeCount =
    (hasAnyMetaInGrid ? 1 : 0) +
    (hasAnyLocationInEvents ? 1 : 0) +
    (hasAnyBringInEvents ? 1 : 0);
  const hasAnyDetailToggle = detailTypeCount > 0;
  const detailToggleLabel =
    detailTypeCount >= 2
      ? '🏷️ 細項'
      : hasAnyMetaInGrid
      ? '🏷️ 師室'
      : hasAnyLocationInEvents
      ? '🏷️ 地點'
      : '🎒 必帶';

  if (!visible || !timetable) return null;

  const isSevenDays = displayDayKeys.length > 5;
  const dayCount = displayDayKeys.length;
  const periodCount = periods.length;
  const hasSchoolAfterRow = timetable.mode === 'school' && afterSchoolRowData.hasAnyInDisplayedDays;
  const compactDensity =
    periodCount >= 10 ||
    (periodCount >= 9 && afterSchoolRowData.maxEventsPerDay >= 2) ||
    isSevenDays;
  const baseCellHeight = hasSchoolAfterRow
    ? periodCount >= 10
      ? 31
      : periodCount >= 9
      ? 34
      : periodCount >= 8
      ? 38
      : 42
    : periodCount >= 10
    ? 34
    : periodCount >= 9
    ? 38
    : periodCount >= 8
    ? 42
    : 46;
  const cellMinHeight = Math.round(
    baseCellHeight * (1 + Math.max(0, fontScale - 1) * 0.22)
  );
  const hasCardTimeLine = showTimes && !afterSchoolRowData.sharedTime;
  const hasCardDetailLine = showMeta && hasAnyLocationInAfterSchool;
  const hasAnyTwoLineAfterEvent = Object.values(afterSchoolRowData.eventsByDay).some((list) =>
    (list || []).some((ev) => estimatePosterTextWidthUnits(ev.title) > 4.3)
  );
  const hasAnyPickupAfterEvent = Object.values(afterSchoolRowData.eventsByDay).some((list) =>
    (list || []).some((ev) => Boolean(ev.pickupShort))
  );
  const afterSchoolBaseHeight =
    afterSchoolRowData.maxEventsPerDay >= 2
      ? hasCardTimeLine
        ? 50
        : 40
      : hasCardTimeLine
      ? hasCardDetailLine
        ? 54
        : 50
      : showTimes && afterSchoolRowData.sharedTime
      ? 42
      : hasCardDetailLine
      ? 42
      : hasAnyTwoLineAfterEvent && hasAnyPickupAfterEvent
      ? 42
      : hasAnyTwoLineAfterEvent || hasAnyPickupAfterEvent
      ? 38
      : 34;
  const afterSchoolRowMinHeight = Math.round(
    afterSchoolBaseHeight * (1 + Math.max(0, fontScale - 1) * 0.2)
  );
  const dismissalRowMinHeight = Math.round(
    24 * (1 + Math.max(0, fontScale - 1) * 0.18)
  );
  const memoRowMinHeight = Math.round(
    (memoRowData.maxItemsPerDay >= 2 ? 38 : 30) * (1 + Math.max(0, fontScale - 1) * 0.2)
  );
  const getTimeBandRowMinHeight = (band: PosterTimeBandRow) => {
    const allBandEvents = Object.values(band.eventsByDay)
      .flat()
      .filter(Boolean) as PosterGridEventItem[];
    const hasPerCardTime = showTimes && !band.sharedTime;
    const hasSharedLeftTime = showTimes && Boolean(band.sharedTime);
    const hasPerCardMeta =
      showMeta &&
      allBandEvents.some(
        (ev) =>
          Boolean(ev.location?.trim()) ||
          (Array.isArray(ev.bringItems) && ev.bringItems.some((b) => b.trim()))
      );
    const hasPerCardPickup = allBandEvents.some((ev) => Boolean(ev.pickupShort));
    const hasTwoLineTitle = allBandEvents.some(
      (ev) => estimatePosterTextWidthUnits(ev.title) > (isSevenDays ? 3.2 : 3.8)
    );
    const hasMultiEvents = band.maxEventsPerDay >= 2;

    let baseH: number;
    if (hasMultiEvents) {
      baseH = hasPerCardTime ? 72 : 62;
    } else if (hasPerCardTime) {
      baseH = hasPerCardMeta || hasPerCardPickup ? 64 : 56;
    } else {
      baseH = 44;
      if (hasTwoLineTitle) baseH += 8;
      if (hasPerCardMeta || hasPerCardPickup) baseH += 6;
      if (hasSharedLeftTime) baseH = Math.max(baseH, 52);
    }

    return Math.round(baseH * (1 + Math.max(0, fontScale - 1) * 0.2));
  };
  const metaFontSize =
    Math.round((isSevenDays ? 7.8 : isNarrowScreen ? 8.4 : 9.0) * metaScale * 10) / 10;
  const cardWidth = Math.min(460, Math.max(300, windowWidth - 16));
  const periodWidthScale = 1 + Math.max(0, fontScale - 1) * 0.35;
  const hasWideNoTimeLabel =
    !showTimes &&
    timetable.mode === 'school' &&
    periods.some((p) => {
      const lbl = p.key === 'early' ? '早' : p.label.replace(/^第/, '').replace(/節$/, '');
      return lbl.length >= 3;
    });
  const periodColWidth = showTimes
    ? isSevenDays
      ? Math.round(35 * (1 + Math.max(0, fontScale - 1) * 0.25))
      : Math.round((isNarrowScreen ? 42 : 46) * periodWidthScale)
    : isSevenDays
    ? 22
    : Math.round((hasWideNoTimeLabel ? 32 : 27) * periodWidthScale);
  const dayHeaderFontSize =
    Math.round((isSevenDays ? 11.5 : 12.5) * headerScale * 10) / 10;
  const periodHeaderFontSize =
    Math.round((isSevenDays || isNarrowScreen ? 11.2 : 12.0) * headerScale * 10) / 10;
  const periodTimeFontSize =
    Math.round((isSevenDays ? 8.0 : isNarrowScreen ? 8.8 : 9.2) * headerScale * 10) / 10;
  const periodTimeLineHeight = Math.round((periodTimeFontSize + 1.2) * 10) / 10;
  const gridInnerWidth = cardWidth - 2 - 10;
  const cellWidth = (gridInnerWidth - periodColWidth - dayCount * 3) / dayCount;
  const presetShortLabel =
    timetable.preset === 'adult_schedule'
      ? '🗓️ 排程'
      : ((timetable.preset ? TIMETABLE_PRESET_META[timetable.preset]?.label : '') || '')
          .replace(/課表$/, '')
          .trim();

  const renderVerticalTwoCharLabel = (label: string) => {
    const vBase = isSevenDays ? 10.5 : 11.8;
    const vFontSize = Math.round(vBase * headerScale * 10) / 10;
    const vLineHeight = Math.round((vFontSize + 1.0) * 10) / 10;
    return [label[0], label[1]].map((ch, cIdx) => (
      <Text
        key={`vch-${label}-${cIdx}`}
        style={[
          styles.periodNumText,
          {
            fontSize: vFontSize,
            lineHeight: vLineHeight,
          },
        ]}
        disableScaling
        allowFontScaling={false}
        numberOfLines={1}
      >
        {ch}
      </Text>
    ));
  };

  const renderLeftSharedTime = (
    sharedTime: PosterSharedTime,
    showEndInSevenDays = false
  ) => (
    <>
      <Text
        style={[
          styles.periodTimeText,
          {
            fontSize: periodTimeFontSize,
            lineHeight: periodTimeLineHeight,
          },
        ]}
        disableScaling
        allowFontScaling={false}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
      >
        {sharedTime.startTime}
      </Text>
      {sharedTime.endTime && (!isSevenDays || showEndInSevenDays) && (
        <Text
          style={[
            styles.periodTimeText,
            styles.periodTimeEndText,
            {
              fontSize: Math.max(7.2, Math.round((periodTimeFontSize - 0.5) * 10) / 10),
              lineHeight: Math.round((periodTimeFontSize + 0.5) * 10) / 10,
            },
          ]}
          disableScaling
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.78}
        >
          ~{sharedTime.endTime}
        </Text>
      )}
    </>
  );

  const renderEventGridCell = (
    keyPrefix: string,
    dayEvents: PosterGridEventItem[],
    sharedTime: PosterSharedTime | null,
    minHeight: number,
    isBandMode: boolean
  ) => {
    if (dayEvents.length === 0) {
      return (
        <View
          key={keyPrefix}
          style={[styles.subjectCell, { minHeight }]}
        />
      );
    }
    const isStacked = dayEvents.length > 1;
    return (
      <View
        key={keyPrefix}
        style={[styles.eventStackCell, { minHeight }]}
      >
        {dayEvents.map((ev) => {
          const tone = getSubjectPosterTone(ev.title, effectiveIsDark);
          const locationText = showMeta ? ev.location?.trim() || '' : '';
          const bringText =
            showMeta && isBandMode && ev.bringItems.length > 0
              ? ev.bringItems.join('、')
              : '';
          const preferWrapFourChar = Boolean(isBandMode && (isSevenDays || fontScale > 1.05));
          const baseLayout = computePosterSubjectFontLayout({
            subject: ev.title,
            cellWidth,
            fontScale,
            hasSubMeta: Boolean(
              (showTimes && !sharedTime) || locationText || bringText || ev.pickupShort
            ),
            isSevenDays,
            compactDensity: isStacked || compactDensity,
            preferWrapFourChar,
          });
          const maxTitleSize = isBandMode
            ? isSevenDays
              ? isStacked
                ? 11.4
                : 12.8
              : isStacked
              ? 11.6
              : 14.2
            : isStacked
            ? 10.6
            : 12.2;
          const titleInnerWidth = Math.max(20, cellWidth - (isBandMode ? 6.5 : 6));
          const maxLineUnits = baseLayout.splitLines
            ? Math.max(
                estimatePosterTextWidthUnits(baseLayout.splitLines[0]),
                estimatePosterTextWidthUnits(baseLayout.splitLines[1])
              )
            : estimatePosterTextWidthUnits(ev.title);
          const hardFitCap =
            Math.floor((titleInnerWidth / Math.max(1, maxLineUnits * 1.06)) * 10) / 10;
          const titleFontSize = Math.round(
            Math.max(
              isSevenDays ? 7.8 : 8.6,
              Math.min(maxTitleSize, baseLayout.fontSize, hardFitCap)
            ) * 10
          ) / 10;
          const titleLineHeight = Math.round((titleFontSize + 1.5) * 10) / 10;
          const isBandSplitTime = Boolean(isBandMode && isSevenDays && ev.endTime);
          const evTimeText = isSevenDays ? ev.startTime : ev.timeLabel;
          const evTimeFontSize = Math.round(
            Math.max(
              6.6,
              Math.min(
                isBandMode
                  ? isSevenDays
                    ? 8.6
                    : 9.2
                  : isSevenDays
                  ? 7.8
                  : isNarrowScreen
                  ? 7.6
                  : 8.1,
                (isBandMode ? (isSevenDays ? 8.0 : 8.6) : isSevenDays ? 7.2 : 7.6) * metaScale
              )
            ) * 10
          ) / 10;
          const evMetaFontSize = Math.round(
            Math.max(
              6.6,
              Math.min(
                isBandMode
                  ? isSevenDays
                    ? isNarrowScreen
                      ? 7.4
                      : 8.0
                    : 9.2
                  : isSevenDays
                  ? 7.6
                  : 8.8,
                metaFontSize * (isBandMode ? (isSevenDays && isNarrowScreen ? 0.88 : 0.96) : 0.94)
              )
            ) * 10
          ) / 10;

          const isActiveEv = Boolean(nowHighlight && activeEventIdSet.has(ev.id));
          const isNextEv = Boolean(!isActiveEv && nowHighlight && nextEventIdSet.has(ev.id));

          return (
            <View
              key={ev.id}
              style={[
                styles.eventCard,
                isBandMode && styles.eventCardBand,
                {
                  backgroundColor: tone.bg,
                  borderColor: tone.border,
                },
                !isStacked && styles.eventCardSingle,
                isActiveEv && styles.cellActive,
                isActiveEv && isBandMode && styles.eventCardBandActive,
                isNextEv && styles.cellNext,
              ]}
            >
              {isActiveEv && (
                <>
                  <View pointerEvents="none" style={styles.cellActiveTopBar} />
                  <View pointerEvents="none" style={styles.cellActiveDot} />
                </>
              )}
              {baseLayout.splitLines ? (
                baseLayout.splitLines.map((seg, sIdx) => (
                  <Text
                    key={`evseg-${ev.id}-${sIdx}`}
                    style={[
                      styles.eventCardTitle,
                      {
                        color: tone.text,
                        fontSize: titleFontSize,
                        lineHeight: titleLineHeight,
                      },
                    ]}
                    disableScaling
                    allowFontScaling={false}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.72}
                  >
                    {seg}
                  </Text>
                ))
              ) : (
                <Text
                  style={[
                    styles.eventCardTitle,
                    {
                      color: tone.text,
                      fontSize: titleFontSize,
                      lineHeight: titleLineHeight,
                    },
                  ]}
                  disableScaling
                  allowFontScaling={false}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.74}
                >
                  {ev.title}
                </Text>
              )}
              {showTimes && !sharedTime && (
                isBandSplitTime ? (
                  <View style={styles.eventCardTimeStack}>
                    <Text
                      style={[
                        styles.eventCardTime,
                        styles.eventCardTimeFirst,
                        {
                          color: tone.subText,
                          fontSize: evTimeFontSize,
                          lineHeight: evTimeFontSize + 1.1,
                        },
                      ]}
                      disableScaling
                      allowFontScaling={false}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.76}
                    >
                      {ev.startTime}
                    </Text>
                    <Text
                      style={[
                        styles.eventCardTime,
                        styles.eventCardTimeEnd,
                        {
                          color: tone.subText,
                          fontSize: Math.max(7.0, Math.round((evTimeFontSize - 0.5) * 10) / 10),
                          lineHeight: evTimeFontSize + 0.6,
                        },
                      ]}
                      disableScaling
                      allowFontScaling={false}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.74}
                    >
                      ~{ev.endTime}
                    </Text>
                  </View>
                ) : (
                  <Text
                    style={[
                      styles.eventCardTime,
                      {
                        color: tone.subText,
                        fontSize: evTimeFontSize,
                        lineHeight: evTimeFontSize + 1.2,
                      },
                    ]}
                    disableScaling
                    allowFontScaling={false}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.72}
                  >
                    {evTimeText}
                  </Text>
                )
              )}
              {locationText ? (
                <Text
                  style={[
                    styles.eventCardMeta,
                    {
                      color: tone.subText,
                      fontSize: evMetaFontSize,
                      lineHeight: evMetaFontSize + 1.3,
                    },
                  ]}
                  disableScaling
                  allowFontScaling={false}
                  numberOfLines={isBandMode ? 3 : 1}
                  ellipsizeMode="tail"
                >
                  {locationText}
                </Text>
              ) : null}
              {bringText ? (
                <Text
                  style={[
                    styles.eventCardBring,
                    {
                      color: tone.text,
                      fontSize: evMetaFontSize,
                      lineHeight: evMetaFontSize + 1.4,
                    },
                  ]}
                  disableScaling
                  allowFontScaling={false}
                  numberOfLines={3}
                  ellipsizeMode="tail"
                >
                  🎒 {bringText}
                </Text>
              ) : null}
              {ev.pickupShort ? (
                <Text
                  style={[
                    styles.eventCardPickup,
                    {
                      color: tone.subText,
                      fontSize: evMetaFontSize,
                      lineHeight: evMetaFontSize + 1.2,
                    },
                  ]}
                  disableScaling
                  allowFontScaling={false}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {ev.pickupShort}
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>
    );
  };

  const renderGridDayHeaderRow = (cornerLabel: string) => (
    <View style={styles.gridHeaderRow}>
      <View style={[styles.periodHeaderCell, { width: periodColWidth }]}>
        <Text
          style={[styles.gridHeaderLabel, { fontSize: periodHeaderFontSize }]}
          disableScaling
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.78}
        >
          {showTimes ? cornerLabel : '#'}
        </Text>
      </View>
      {displayDayKeys.map((dayKey) => {
        const isToday = dayKey === todayDayKey;
        return (
          <View
            key={dayKey}
            style={[
              styles.dayHeaderCell,
              isToday && styles.dayHeaderCellToday,
            ]}
          >
            <Text
              style={[
                styles.gridHeaderLabel,
                { fontSize: dayHeaderFontSize },
                isToday && styles.gridHeaderLabelToday,
              ]}
              disableScaling
              allowFontScaling={false}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
            >
              {isSevenDays
                ? TIMETABLE_DAY_SHORT_LABELS[dayKey]
                : TIMETABLE_DAY_LABELS[dayKey]}
            </Text>
          </View>
        );
      })}
    </View>
  );

  const showWeekendFooter = isGridView && weekendOnlyGroups.length > 0;
  const shouldRenderFooterMemo = showWeekendFooter;

  const renderPosterBody = () => (
    <View style={styles.posterCard}>
      {/* ==================== 頂部海報抬頭 ==================== */}
      <View style={styles.heroBar}>
        <View style={styles.heroLeft}>
          <View style={styles.heroAvatarCircle}>
            <Text style={styles.heroAvatarText} disableScaling>
              {memberAvatar}
            </Text>
          </View>
          <View style={styles.heroTextCol}>
            <Text
              style={styles.heroTitle}
              disableScaling
              allowFontScaling={false}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {timetable.title}
            </Text>
            <Text style={styles.heroSubtitle} disableScaling allowFontScaling={false} numberOfLines={1}>
              {memberName}
              {presetShortLabel ? ` · ${presetShortLabel}` : ''}
              {timetable.mode === 'school'
                ? ` · 每週 ${totalClassCount} 堂`
                : ` · 每週 ${totalAfterSchoolEvents} 項排程`}
            </Text>
          </View>
        </View>

        {nearestExam ? (
          <View style={styles.heroBadge}>
            <Text style={styles.heroBadgeTop} disableScaling allowFontScaling={false} numberOfLines={1}>
              🎯 {nearestExam.title}
            </Text>
            <Text style={styles.heroBadgeBottom} disableScaling allowFontScaling={false}>
              {nearestExam.daysRemaining === 0
                ? '就是今天'
                : `倒數 ${nearestExam.daysRemaining} 天`}
            </Text>
          </View>
        ) : (
          <View style={styles.heroTagPill}>
            <Text style={styles.heroTagText} disableScaling allowFontScaling={false}>
              {timetable.mode === 'schedule' && scheduleLayout === 'list'
                ? '週一~日'
                : isSevenDays
                ? '週一~日'
                : '週一~五'}
            </Text>
          </View>
        )}
      </View>

      {/* ==================== 頂部精簡即時狀態條（純淨截圖模式或關閉時自動隱藏） ==================== */}
      {nowHighlight &&
        nowHighlight.mode !== 'none' &&
        nowHighlight.bannerBadgeText &&
        nowHighlight.bannerMainText && (
          <View
            style={[
              styles.nowStatusBanner,
              nowHighlight.mode === 'next' && styles.nowStatusBannerNext,
            ]}
          >
            <View
              style={[
                styles.nowStatusBadge,
                nowHighlight.mode === 'next' && styles.nowStatusBadgeNext,
              ]}
            >
              {nowHighlight.mode !== 'next' && <View style={styles.nowStatusLiveDot} />}
              <Text
                style={[
                  styles.nowStatusBadgeText,
                  nowHighlight.mode === 'next' && styles.nowStatusBadgeTextNext,
                ]}
                disableScaling
                allowFontScaling={false}
                numberOfLines={1}
              >
                {nowHighlight.bannerBadgeText}
              </Text>
            </View>
            <Text
              style={styles.nowStatusMainText}
              disableScaling
              allowFontScaling={false}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {nowHighlight.bannerMainText}
            </Text>
            <Text
              style={styles.nowStatusTimeText}
              disableScaling
              allowFontScaling={false}
              numberOfLines={1}
            >
              {nowHmLabel}
            </Text>
          </View>
        )}

      {/* ==================== 主體：學校課表一頁式等寬網格（含表底課後列） ==================== */}
      {timetable.mode === 'school' ? (
        <View style={styles.gridWrap}>
          {renderGridDayHeaderRow('節次')}

          {/* 節次內容列 */}
          {periods.length === 0 ? (
            <View style={styles.emptyGridBox}>
              <Text style={styles.emptyGridText} disableScaling>
                尚未設定節次與課程
              </Text>
            </View>
          ) : (
            periods.map((period, idx) => {
              const shortPeriodLabel =
                period.key === 'early'
                  ? '早'
                  : period.label.replace(/^第/, '').replace(/節$/, '');
              const isAfternoonStart =
                period.key === '5' &&
                idx > 0 &&
                periods[idx - 1]?.key !== 'early' &&
                parseInt(periods[idx - 1]?.startTime || '0', 10) < 12 &&
                parseInt(period.startTime || '0', 10) >= 12;
              const isNoonActive = Boolean(isAfternoonStart && nowHighlight?.isNoonBreakActive);
              const isActivePeriodRow = Boolean(
                nowHighlight && nowHighlight.activePeriodKey === period.key
              );
              const isNextPeriodRow = Boolean(
                !isActivePeriodRow && nowHighlight && nowHighlight.nextPeriodKey === period.key
              );

              return (
                <React.Fragment key={period.key}>
                  {isAfternoonStart && (
                    <View style={styles.noonDividerRow}>
                      <View
                        style={[
                          styles.noonDividerLine,
                          isNoonActive && styles.noonDividerLineActive,
                        ]}
                      />
                      {isNoonActive ? (
                        <View style={styles.noonActivePill}>
                          <View style={styles.noonActiveDot} />
                          <Text
                            style={styles.noonActivePillText}
                            disableScaling
                            allowFontScaling={false}
                          >
                            午休中
                          </Text>
                        </View>
                      ) : (
                        <Text style={styles.noonDividerText} disableScaling allowFontScaling={false}>
                          午休
                        </Text>
                      )}
                      <View
                        style={[
                          styles.noonDividerLine,
                          isNoonActive && styles.noonDividerLineActive,
                        ]}
                      />
                    </View>
                  )}
                  <View style={styles.gridDataRow}>
                    <View
                      style={[
                        styles.periodCell,
                        { width: periodColWidth, minHeight: cellMinHeight },
                        isActivePeriodRow && styles.periodCellActive,
                        isNextPeriodRow && styles.periodCellNext,
                      ]}
                    >
                      {(() => {
                        const periodDisplayLabel = showTimes
                          ? period.key === 'early'
                            ? '早自習'
                            : shortPeriodLabel
                          : shortPeriodLabel;
                        const isVerticalTwoChar =
                          !showTimes && /^[^\x00-\x7f]{2}$/.test(periodDisplayLabel);
                        if (isVerticalTwoChar) {
                          return renderVerticalTwoCharLabel(periodDisplayLabel);
                        }
                        let periodLabelBase =
                          periodDisplayLabel.length <= 1
                            ? showTimes
                              ? 12.8
                              : 13.5
                            : periodDisplayLabel.length === 2
                            ? 11.5
                            : 10.5;
                        if (isSevenDays) {
                          periodLabelBase *= 0.9;
                        }
                        const periodLabelFontSize =
                          Math.round(periodLabelBase * headerScale * 10) / 10;
                        const periodLabelLineHeight =
                          Math.round((periodLabelFontSize + 1.5) * 10) / 10;
                        return (
                          <Text
                            style={[
                              styles.periodNumText,
                              period.key === 'early' && styles.periodEarlyText,
                              (isActivePeriodRow || isNextPeriodRow) && styles.periodNumTextHighlight,
                              {
                                fontSize: periodLabelFontSize,
                                lineHeight: periodLabelLineHeight,
                              },
                            ]}
                            disableScaling
                            allowFontScaling={false}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.7}
                          >
                            {periodDisplayLabel}
                          </Text>
                        );
                      })()}
                      {showTimes && (
                        <Text
                          style={[
                            styles.periodTimeText,
                            (isActivePeriodRow || isNextPeriodRow) && styles.periodTimeTextHighlight,
                            {
                              fontSize: periodTimeFontSize,
                              lineHeight: periodTimeLineHeight,
                            },
                          ]}
                          disableScaling
                          allowFontScaling={false}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.82}
                        >
                          {period.startTime}
                        </Text>
                      )}
                    </View>

                    {displayDayKeys.map((dayKey) => {
                      const cell = timetable.school_grid?.[dayKey]?.[period.key];
                      const subject = cell?.subject?.trim() || '';
                      const tone = subject
                        ? getSubjectPosterTone(subject, effectiveIsDark)
                        : null;
                      const teacherText = showMeta ? cell?.teacher?.trim() || '' : '';
                      const roomText = showMeta ? cell?.room?.trim() || '' : '';
                      const subLines: string[] = [];
                      if (isSevenDays) {
                        if (roomText || teacherText) subLines.push(roomText || teacherText);
                      } else if (teacherText && roomText) {
                        if (isNarrowScreen || fontScale >= 1.1) {
                          subLines.push(teacherText, roomText);
                        } else {
                          subLines.push(`${teacherText}·${roomText}`);
                        }
                      } else if (teacherText || roomText) {
                        subLines.push(teacherText || roomText);
                      }
                      const subjectLayout = computePosterSubjectFontLayout({
                        subject,
                        cellWidth,
                        fontScale,
                        hasSubMeta: subLines.length > 0,
                        isSevenDays,
                        compactDensity,
                      });
                      const isActiveCell = Boolean(
                        subject &&
                          dayKey === todayDayKey &&
                          nowHighlight?.activePeriodKey === period.key
                      );
                      const isNextCell = Boolean(
                        !isActiveCell &&
                          subject &&
                          dayKey === todayDayKey &&
                          nowHighlight?.nextPeriodKey === period.key
                      );

                      return (
                        <View
                          key={`${dayKey}-${period.key}`}
                          style={[
                            styles.subjectCell,
                            { minHeight: cellMinHeight },
                            tone
                              ? {
                                  backgroundColor: tone.bg,
                                  borderColor: tone.border,
                                }
                              : undefined,
                            isActiveCell && styles.cellActive,
                            isNextCell && styles.cellNext,
                          ]}
                        >
                          {isActiveCell && (
                            <>
                              <View pointerEvents="none" style={styles.cellActiveTopBar} />
                              <View pointerEvents="none" style={styles.cellActiveDot} />
                            </>
                          )}
                          {subject && tone ? (
                            <>
                              {subjectLayout.splitLines ? (
                                subjectLayout.splitLines.map((seg, sIdx) => (
                                  <Text
                                    key={`seg-${sIdx}`}
                                    style={[
                                      styles.subjectText,
                                      {
                                        color: tone.text,
                                        fontSize: subjectLayout.fontSize,
                                        lineHeight: subjectLayout.lineHeight,
                                      },
                                    ]}
                                    disableScaling
                                    allowFontScaling={false}
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                    minimumFontScale={0.68}
                                  >
                                    {seg}
                                  </Text>
                                ))
                              ) : (
                                <Text
                                  style={[
                                    styles.subjectText,
                                    {
                                      color: tone.text,
                                      fontSize: subjectLayout.fontSize,
                                      lineHeight: subjectLayout.lineHeight,
                                    },
                                  ]}
                                  disableScaling
                                  allowFontScaling={false}
                                  numberOfLines={subjectLayout.numberOfLines}
                                  adjustsFontSizeToFit
                                  minimumFontScale={0.74}
                                >
                                  {subject}
                                </Text>
                              )}
                              {subLines.map((line, lIdx) => (
                                <Text
                                  key={`${lIdx}-${line}`}
                                  style={[
                                    styles.subjectSubText,
                                    {
                                      color: tone.subText,
                                      fontSize: metaFontSize,
                                      lineHeight: metaFontSize + 1.0,
                                    },
                                  ]}
                                  disableScaling
                                  allowFontScaling={false}
                                  numberOfLines={1}
                                  ellipsizeMode="tail"
                                >
                                  {line}
                                </Text>
                              ))}
                            </>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </React.Fragment>
              );
            })
          )}

          {/* 放學時間（全週一致用分隔橫條；各天不同則展開精簡放學列） */}
          {dismissalRowData.sharedTime ? (
            <View style={styles.noonDividerRow}>
              <View style={styles.noonDividerLine} />
              <Text style={styles.dismissalDividerText} disableScaling allowFontScaling={false}>
                🕔 {dismissalRowData.sharedTime} 放學
              </Text>
              <View style={styles.noonDividerLine} />
            </View>
          ) : dismissalRowData.hasAny ? (
            <View style={styles.gridDataRow}>
              <View
                style={[
                  styles.periodCell,
                  styles.dismissalPeriodCell,
                  { width: periodColWidth, minHeight: dismissalRowMinHeight },
                ]}
              >
                <Text
                  style={[
                    styles.periodNumText,
                    styles.dismissalPeriodText,
                    {
                      fontSize:
                        Math.round(
                          (showTimes ? (isSevenDays ? 9.6 : 10.6) : isSevenDays ? 8.6 : 9.4) *
                            headerScale *
                            10
                        ) / 10,
                    },
                  ]}
                  disableScaling
                  allowFontScaling={false}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  放學
                </Text>
              </View>
              {displayDayKeys.map((dayKey) => {
                const dTime = dismissalRowData.timeByDay[dayKey];
                return (
                  <View
                    key={`dis-${dayKey}`}
                    style={[
                      styles.subjectCell,
                      { minHeight: dismissalRowMinHeight },
                      dTime ? styles.dismissalValueCell : undefined,
                    ]}
                  >
                    {dTime ? (
                      <Text
                        style={[
                          styles.dismissalValueText,
                          {
                            fontSize:
                              Math.round(
                                (isSevenDays ? 8.6 : isNarrowScreen ? 9.4 : 10.0) *
                                  headerScale *
                                  10
                              ) / 10,
                          },
                        ]}
                        disableScaling
                        allowFontScaling={false}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                      >
                        {dTime}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : hasSchoolAfterRow ? (
            <View style={styles.noonDividerRow}>
              <View style={styles.noonDividerLine} />
              <Text style={styles.noonDividerText} disableScaling allowFontScaling={false}>
                課後
              </Text>
              <View style={styles.noonDividerLine} />
            </View>
          ) : null}

          {/* 課後補習整合列（對齊上方星期直欄） */}
          {hasSchoolAfterRow && (
            <View style={styles.gridDataRow}>
              <View
                style={[
                  styles.periodCell,
                  styles.afterSchoolPeriodCell,
                  { width: periodColWidth, minHeight: afterSchoolRowMinHeight },
                  hasActiveAfterRow && styles.periodCellActive,
                  !hasActiveAfterRow && hasNextAfterRow && styles.periodCellNext,
                ]}
              >
                {!showTimes ? (
                  renderVerticalTwoCharLabel('課後')
                ) : (
                  <>
                    <Text
                      style={[
                        styles.periodNumText,
                        styles.periodEarlyText,
                        (hasActiveAfterRow || hasNextAfterRow) && styles.periodNumTextHighlight,
                        {
                          fontSize: Math.round((isSevenDays ? 10.2 : 11.2) * headerScale * 10) / 10,
                          lineHeight: Math.round(((isSevenDays ? 10.2 : 11.2) * headerScale + 1.5) * 10) / 10,
                        },
                      ]}
                      disableScaling
                      allowFontScaling={false}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                    >
                      課後
                    </Text>
                    {afterSchoolRowData.sharedTime ? (
                      renderLeftSharedTime(afterSchoolRowData.sharedTime)
                    ) : (
                      <Text style={styles.periodBandIcon} disableScaling allowFontScaling={false}>
                        🌙
                      </Text>
                    )}
                  </>
                )}
              </View>

              {displayDayKeys.map((dayKey) =>
                renderEventGridCell(
                  `as-${dayKey}`,
                  afterSchoolRowData.eventsByDay[dayKey] || [],
                  afterSchoolRowData.sharedTime,
                  afterSchoolRowMinHeight,
                  false
                )
              )}
            </View>
          )}

          {/* 每日備忘列（服裝與必帶提醒直接填入各星期直欄） */}
          {memoRowData.hasAny && (
            <View style={styles.gridDataRow}>
              <View
                style={[
                  styles.periodCell,
                  styles.memoPeriodCell,
                  { width: periodColWidth, minHeight: memoRowMinHeight },
                ]}
              >
                {!showTimes ? (
                  renderVerticalTwoCharLabel('備忘')
                ) : (
                  <Text
                    style={[
                      styles.periodNumText,
                      styles.memoPeriodText,
                      {
                        fontSize: Math.round((isSevenDays ? 10.2 : 11.2) * headerScale * 10) / 10,
                        lineHeight: Math.round(((isSevenDays ? 10.2 : 11.2) * headerScale + 1.5) * 10) / 10,
                      },
                    ]}
                    disableScaling
                    allowFontScaling={false}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    備忘
                  </Text>
                )}
              </View>

              {displayDayKeys.map((dayKey) => {
                const items = memoRowData.itemsByDay[dayKey] || [];
                if (items.length === 0) {
                  return (
                    <View
                      key={`memo-${dayKey}`}
                      style={[styles.subjectCell, { minHeight: memoRowMinHeight }]}
                    />
                  );
                }
                const memoInnerWidth = Math.max(24, cellWidth - 5);
                const memoBaseFontSize =
                  (isSevenDays ? 9.4 : isNarrowScreen ? 10.6 : 11.4) * headerScale;

                return (
                  <View
                    key={`memo-${dayKey}`}
                    style={[
                      styles.subjectCell,
                      styles.memoValueCell,
                      { minHeight: memoRowMinHeight },
                    ]}
                  >
                    {items.map((item, iIdx) => {
                      const itemUnits = estimatePosterTextWidthUnits(item);
                      const memoMaxByWidth =
                        memoInnerWidth / Math.max(2.6, itemUnits * 1.06 + 0.15);
                      const memoItemFontSize =
                        Math.round(
                          Math.max(8.0, Math.min(memoBaseFontSize, memoMaxByWidth)) * 10
                        ) / 10;
                      const memoItemLineHeight = Math.round((memoItemFontSize + 1.8) * 10) / 10;
                      return (
                        <Text
                          key={`memo-${dayKey}-${iIdx}`}
                          style={[
                            styles.memoValueText,
                            {
                              fontSize: memoItemFontSize,
                              lineHeight: memoItemLineHeight,
                            },
                          ]}
                          disableScaling
                          allowFontScaling={false}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.72}
                        >
                          {item}
                        </Text>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ) : isScheduleGrid ? (
        /* ==================== 主體：純時段／寒暑假早午晚三段式直欄表格 ==================== */
        <View style={styles.gridWrap}>
          {renderGridDayHeaderRow('時段')}

          {timeBandRows.length === 0 ? (
            <View style={styles.emptyGridBox}>
              <Text style={styles.emptyGridText} disableScaling>
                {!includeWeekend && weekendOnlyGroups.length > 0
                  ? '平日無排程，週末行程詳見下方'
                  : '尚未安排每週固定行程'}
              </Text>
            </View>
          ) : (
            timeBandRows.map((band) => {
              const rowMinHeight = getTimeBandRowMinHeight(band);
              const isActiveBandRow = Boolean(nowHighlight && activeBandSet.has(band.key));
              const isNextBandRow = Boolean(
                !isActiveBandRow && nowHighlight && nextBandSet.has(band.key)
              );
              return (
              <View key={band.key} style={styles.gridDataRow}>
                <View
                  style={[
                    styles.periodCell,
                    styles.afterSchoolPeriodCell,
                    { width: periodColWidth, minHeight: rowMinHeight },
                    isActiveBandRow && styles.periodCellActive,
                    isNextBandRow && styles.periodCellNext,
                  ]}
                >
                  {!showTimes ? (
                    renderVerticalTwoCharLabel(band.label)
                  ) : (
                    <>
                      <Text
                        style={[
                          styles.periodNumText,
                          (isActiveBandRow || isNextBandRow) && styles.periodNumTextHighlight,
                          {
                            fontSize: Math.round((isSevenDays ? 10.2 : 11.4) * headerScale * 10) / 10,
                            lineHeight: Math.round(((isSevenDays ? 10.2 : 11.4) * headerScale + 1.5) * 10) / 10,
                          },
                        ]}
                        disableScaling
                        allowFontScaling={false}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                      >
                        {band.label}
                      </Text>
                      {band.sharedTime ? (
                        renderLeftSharedTime(band.sharedTime, true)
                      ) : (
                        <Text style={styles.periodBandIcon} disableScaling allowFontScaling={false}>
                          {band.icon}
                        </Text>
                      )}
                    </>
                  )}
                </View>

                {displayDayKeys.map((dayKey) =>
                  renderEventGridCell(
                    `band-${band.key}-${dayKey}`,
                    band.eventsByDay[dayKey] || [],
                    band.sharedTime,
                    rowMinHeight,
                    true
                  )
                )}
              </View>
              );
            })
          )}
        </View>
      ) : (
        /* ==================== 主體：純時段每週行程清單卡片 ==================== */
        <View style={styles.scheduleWrap}>
          {TIMETABLE_DAY_KEYS.map((dayKey) => {
            const isToday = dayKey === todayDayKey;
            const dayGroup = afterSchoolGroups.find((g) => g.day === dayKey);

            return (
              <View
                key={dayKey}
                style={[
                  styles.scheduleRow,
                  isToday && styles.scheduleRowToday,
                ]}
              >
                <View
                  style={[
                    styles.scheduleDayBadge,
                    isToday && styles.scheduleDayBadgeToday,
                  ]}
                >
                  <Text
                    style={[
                      styles.scheduleDayBadgeText,
                      isToday && styles.scheduleDayBadgeTextToday,
                    ]}
                    disableScaling
                    allowFontScaling={false}
                  >
                    {TIMETABLE_DAY_SHORT_LABELS[dayKey]}
                  </Text>
                </View>

                <View style={styles.scheduleEventsCol}>
                  {!dayGroup || dayGroup.events.length === 0 ? (
                    <Text style={styles.scheduleEmptyText} disableScaling allowFontScaling={false}>
                      休息日
                    </Text>
                  ) : (
                    dayGroup.events.map((ev) => {
                      const tone = getSubjectPosterTone(ev.title, effectiveIsDark);
                      const bring = ev.bringItems || [];
                      const isActiveEv = Boolean(nowHighlight && activeEventIdSet.has(ev.id));
                      const isNextEv = Boolean(
                        !isActiveEv && nowHighlight && nextEventIdSet.has(ev.id)
                      );
                      return (
                        <View
                          key={ev.id}
                          style={[
                            styles.scheduleEventPill,
                            {
                              backgroundColor: tone.bg,
                              borderColor: tone.border,
                            },
                            isActiveEv && styles.scheduleEventPillActive,
                            isNextEv && styles.scheduleEventPillNext,
                          ]}
                        >
                          <Text
                            style={[styles.scheduleEventTime, { color: tone.subText }]}
                            disableScaling
                            allowFontScaling={false}
                          >
                            {ev.timeLabel}
                          </Text>
                          <Text
                            style={[styles.scheduleEventTitle, { color: tone.text }]}
                            disableScaling
                            allowFontScaling={false}
                          >
                            {ev.title}
                            {ev.location ? ` · ${ev.location}` : ''}
                            {bring.length > 0 ? ` · 🎒 ${bring.join('、')}` : ''}
                          </Text>
                          {isActiveEv && (
                            <View style={styles.inlineActivePill}>
                              <View style={styles.inlineActiveDot} />
                              <Text
                                style={styles.inlineActivePillText}
                                disableScaling
                                allowFontScaling={false}
                                numberOfLines={1}
                              >
                                現在
                              </Text>
                            </View>
                          )}
                          {isNextEv && (
                            <View style={styles.inlineNextPill}>
                              <Text
                                style={styles.inlineNextPillText}
                                disableScaling
                                allowFontScaling={false}
                                numberOfLines={1}
                              >
                                下一項
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* ==================== 底部重點備忘（僅於五日檢視有週末行程時顯示） ==================== */}
      {shouldRenderFooterMemo && (
        <View style={styles.footerMemoBox}>
          <View style={styles.afterSchoolBox}>
            <Text style={styles.afterSchoolHeader} disableScaling allowFontScaling={false}>
              📅 週末行程
            </Text>
            <View style={styles.afterSchoolList}>
              {weekendOnlyGroups.map((grp) => (
                <View key={grp.day} style={styles.afterSchoolRow}>
                  <View style={styles.afterSchoolDayPill}>
                    <Text style={styles.afterSchoolDayText} disableScaling allowFontScaling={false}>
                      {grp.dayShortLabel}
                    </Text>
                  </View>
                  <View style={styles.afterSchoolEventsWrap}>
                    {grp.events.map((ev) => {
                      const isActiveEv = Boolean(nowHighlight && activeEventIdSet.has(ev.id));
                      const isNextEv = Boolean(
                        !isActiveEv && nowHighlight && nextEventIdSet.has(ev.id)
                      );
                      const lineContent = (
                        <Text
                          key={isActiveEv || isNextEv ? undefined : ev.id}
                          style={styles.afterSchoolEventLine}
                          disableScaling
                          allowFontScaling={false}
                        >
                          {isActiveEv && (
                            <Text
                              style={styles.footerInlineActiveTag}
                              disableScaling
                              allowFontScaling={false}
                            >
                              {'● 現在  '}
                            </Text>
                          )}
                          {isNextEv && (
                            <Text
                              style={styles.footerInlineNextTag}
                              disableScaling
                              allowFontScaling={false}
                            >
                              {'下一項  '}
                            </Text>
                          )}
                          <Text style={styles.afterSchoolTimeStrong} disableScaling allowFontScaling={false}>
                            {ev.timeLabel}
                          </Text>{' '}
                          {ev.title}
                          {showMeta && ev.location ? ` (${ev.location})` : ''}
                          {showMeta && ev.bringItems && ev.bringItems.length > 0 ? (
                            <Text style={styles.afterSchoolBringTag} disableScaling allowFontScaling={false}>
                              {` · 🎒 ${ev.bringItems.join('、')}`}
                            </Text>
                          ) : null}
                          {ev.pickupShort ? (
                            <Text style={styles.afterSchoolPickupTag} disableScaling allowFontScaling={false}>
                              {` · ${ev.pickupShort}`}
                            </Text>
                          ) : null}
                        </Text>
                      );

                      if (isActiveEv || isNextEv) {
                        return (
                          <View
                            key={ev.id}
                            style={[
                              styles.footerEventHighlightRow,
                              isActiveEv
                                ? styles.footerEventHighlightActive
                                : styles.footerEventHighlightNext,
                            ]}
                          >
                            {lineContent}
                          </View>
                        );
                      }

                      return lineContent;
                    })}
                  </View>
                </View>
              ))}
            </View>
          </View>
        </View>
      )}

      {/* 海報右下角低調品牌浮水印 */}
      <View style={styles.watermarkRow}>
        <Text style={styles.watermarkText} disableScaling>
          甜心小管家 · 家庭課表備忘
        </Text>
      </View>
    </View>
  );

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => (pureMode ? exitPureMode() : (onHardwareBackClose ?? onClose)())}
    >
      <SafeAreaProvider>
        <SafeAreaView style={styles.safeRoot} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar
          barStyle={effectiveIsDark ? 'light-content' : 'dark-content'}
          backgroundColor={styles.safeRoot.backgroundColor}
        />
        <Pressable
          style={[styles.mainContainer, pureMode && styles.mainContainerPure]}
          onPress={pureMode ? exitPureMode : undefined}
          disabled={!pureMode}
        >
          <ScrollView
            style={{ flex: 1, width: '100%' }}
            contentContainerStyle={[
              styles.scrollContent,
              pureMode && styles.scrollContentPure,
            ]}
            showsVerticalScrollIndicator={false}
          >
            {renderPosterBody()}
          </ScrollView>

          {/* 純淨截圖模式短暫提示（1.8 秒自動淡出，不留在截圖上） */}
          {pureMode && hintVisible && (
            <Animated.View
              pointerEvents="none"
              style={[styles.pureHintToast, { opacity: hintOpacity }]}
            >
              <Text style={styles.pureHintText} disableScaling>
                截圖完成後，輕點畫面即可恢復按鈕
              </Text>
            </Animated.View>
          )}

          {/* 底部浮動控制列（純淨截圖模式會完全隱藏） */}
          {!pureMode && (
            <View style={styles.controlBar}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.controlChipsScroll}
              >
                <TouchableOpacity
                  style={[styles.ctrlChip, invertAppearance && styles.ctrlChipActive]}
                  onPress={() => setInvertAppearance((prev) => !prev)}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.ctrlChipText,
                      invertAppearance && styles.ctrlChipTextActive,
                    ]}
                    disableScaling
                    numberOfLines={1}
                  >
                    {effectiveIsDark ? '🌙 深色' : '☀️ 淺色'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.ctrlChip, highlightNow && styles.ctrlChipActive]}
                  onPress={() => setHighlightNow((prev) => !prev)}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.ctrlChipText,
                      highlightNow && styles.ctrlChipTextActive,
                    ]}
                    disableScaling
                    numberOfLines={1}
                  >
                    ⏱️ 現在
                  </Text>
                </TouchableOpacity>

                {timetable.mode === 'schedule' && (
                  <TouchableOpacity
                    style={[
                      styles.ctrlChip,
                      scheduleLayout === 'grid' && styles.ctrlChipActive,
                    ]}
                    onPress={() =>
                      setScheduleLayout((prev) => (prev === 'grid' ? 'list' : 'grid'))
                    }
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.ctrlChipText,
                        scheduleLayout === 'grid' && styles.ctrlChipTextActive,
                      ]}
                      disableScaling
                      numberOfLines={1}
                    >
                      {scheduleLayout === 'grid' ? '🗓️ 表格' : '📋 清單'}
                    </Text>
                  </TouchableOpacity>
                )}

                {isGridView && (
                  <>
                    <TouchableOpacity
                      style={[styles.ctrlChip, showTimes && styles.ctrlChipActive]}
                      onPress={() => setShowTimes((prev) => !prev)}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.ctrlChipText,
                          showTimes && styles.ctrlChipTextActive,
                        ]}
                        disableScaling
                        numberOfLines={1}
                      >
                        ⏰ 時間
                      </Text>
                    </TouchableOpacity>

                    {hasAnyDetailToggle && (
                      <TouchableOpacity
                        style={[styles.ctrlChip, showMeta && styles.ctrlChipActive]}
                        onPress={() => setShowMeta((prev) => !prev)}
                        activeOpacity={0.75}
                      >
                        <Text
                          style={[
                            styles.ctrlChipText,
                            showMeta && styles.ctrlChipTextActive,
                          ]}
                          disableScaling
                          numberOfLines={1}
                        >
                          {detailToggleLabel}
                        </Text>
                      </TouchableOpacity>
                    )}

                    {(timetable.mode === 'schedule' || hasSchoolWeekend || includeWeekend) && (
                      <TouchableOpacity
                        style={[styles.ctrlChip, includeWeekend && styles.ctrlChipActive]}
                        onPress={() => setIncludeWeekend((prev) => !prev)}
                        activeOpacity={0.75}
                      >
                        <Text
                          style={[
                            styles.ctrlChipText,
                            includeWeekend && styles.ctrlChipTextActive,
                          ]}
                          disableScaling
                          numberOfLines={1}
                        >
                          {includeWeekend ? '七日' : '五日'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </ScrollView>

              <View style={styles.controlRightBtns}>
                <TouchableOpacity
                  style={styles.pureBtn}
                  onPress={enterPureMode}
                  activeOpacity={0.8}
                >
                  <Text style={styles.pureBtnText} disableScaling numberOfLines={1}>
                    👁️ 隱藏
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.closeBtn}
                  onPress={onClose}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  activeOpacity={0.75}
                >
                  <Text style={styles.closeBtnText} disableScaling>
                    ✕
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </Pressable>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

const getStyles = (
  isDark: boolean,
  colors: ThemeColors,
  posterUiScale: number = 1
) => {
  const sf = (base: number) => Math.round(base * posterUiScale * 10) / 10;
  const activeAccent = isDark ? colors.brand.primaryText : colors.brand.primary;
  const activeBadgeBg = isDark ? colors.brand.heroBg : colors.brand.primary;
  const liveDotColor = colors.status.income;
  return StyleSheet.create({
    safeRoot: {
      flex: 1,
      backgroundColor: colors.background.canvas,
    },
    mainContainer: {
      flex: 1,
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    mainContainerPure: {
      justifyContent: 'center',
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: 'center',
      paddingHorizontal: 8,
      paddingTop: 5,
      paddingBottom: 5,
    },
    scrollContentPure: {
      paddingHorizontal: 8,
      paddingVertical: 12,
      justifyContent: 'center',
    },
    posterCard: {
      width: '100%',
      maxWidth: 460,
      alignSelf: 'center',
      borderRadius: 18,
      overflow: 'hidden',
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: isDark ? 0.35 : 0.08,
      shadowRadius: 16,
      elevation: 6,
    },
    heroBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: colors.brand.heroBg,
    },
    heroLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
      minWidth: 0,
    },
    heroAvatarCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: 'rgba(255, 255, 255, 0.22)',
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.36)',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    heroAvatarText: {
      fontSize: 20,
    },
    heroTextCol: {
      flex: 1,
      minWidth: 0,
    },
    heroTitle: {
      fontSize: sf(15.5),
      fontWeight: '800',
      color: '#FFFFFF',
      letterSpacing: 0.2,
    },
    heroSubtitle: {
      fontSize: sf(11),
      fontWeight: '600',
      color: colors.brand.heroSubtext,
      marginTop: 1,
    },
    heroBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: 'rgba(255, 255, 255, 0.18)',
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.3)',
      alignItems: 'flex-end',
      flexShrink: 0,
      maxWidth: 118,
    },
    heroBadgeTop: {
      fontSize: sf(9.5),
      fontWeight: '700',
      color: colors.brand.heroSubtext,
    },
    heroBadgeBottom: {
      fontSize: sf(11.5),
      fontWeight: '800',
      color: '#FFFFFF',
    },
    heroTagPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 12,
      backgroundColor: 'rgba(255, 255, 255, 0.2)',
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.32)',
      flexShrink: 0,
    },
    heroTagText: {
      fontSize: sf(10.5),
      fontWeight: '800',
      color: '#FFFFFF',
    },
    gridWrap: {
      paddingHorizontal: 5,
      paddingTop: 5,
      paddingBottom: 4,
      gap: 2.5,
    },
    gridHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      marginBottom: 0,
    },
    periodHeaderCell: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 3.5,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : colors.background.cardSubtle,
      flexShrink: 0,
    },
    dayHeaderCell: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 3.5,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : colors.background.cardSubtle,
    },
    dayHeaderCellToday: {
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    gridHeaderLabel: {
      fontSize: sf(10.5),
      fontWeight: '800',
      color: colors.text.secondary,
    },
    gridHeaderLabelToday: {
      color: colors.brand.primaryText,
    },
    emptyGridBox: {
      paddingVertical: 28,
      alignItems: 'center',
    },
    emptyGridText: {
      fontSize: 12.5,
      color: colors.text.muted,
    },
    noonDividerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 1,
      paddingHorizontal: 4,
    },
    noonDividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: isDark ? 'rgba(148,163,184,0.2)' : '#E2E8F0',
    },
    noonDividerText: {
      fontSize: sf(9.8),
      fontWeight: '700',
      color: colors.text.muted,
      letterSpacing: 1.5,
    },
    dismissalDividerText: {
      fontSize: sf(9.8),
      fontWeight: '800',
      color: isDark ? '#6EE7B7' : '#047857',
      letterSpacing: 0.4,
    },
    dismissalPeriodCell: {
      backgroundColor: isDark ? 'rgba(16,185,129,0.12)' : '#ECFDF5',
      borderColor: isDark ? 'rgba(52,211,153,0.28)' : '#A7F3D0',
    },
    dismissalPeriodText: {
      color: isDark ? '#6EE7B7' : '#047857',
    },
    dismissalValueCell: {
      backgroundColor: isDark ? 'rgba(16,185,129,0.12)' : '#ECFDF5',
      borderColor: isDark ? 'rgba(52,211,153,0.28)' : '#A7F3D0',
      paddingVertical: 1.5,
    },
    dismissalValueText: {
      fontWeight: '800',
      color: isDark ? '#6EE7B7' : '#047857',
      textAlign: 'center',
    },
    memoPeriodCell: {
      backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FFFBEB',
      borderColor: isDark ? 'rgba(251,191,36,0.28)' : '#FDE68A',
    },
    memoPeriodText: {
      color: isDark ? '#FCD34D' : '#92400E',
    },
    memoValueCell: {
      backgroundColor: isDark ? 'rgba(245,158,11,0.14)' : '#FFFBEB',
      borderColor: isDark ? 'rgba(251,191,36,0.3)' : '#FDE68A',
      paddingHorizontal: 1.5,
      paddingVertical: 2,
      gap: 1.5,
    },
    memoValueText: {
      width: '100%',
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
      textAlign: 'center',
    },
    gridDataRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 3,
    },
    periodCell: {
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 7,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
      borderWidth: 0.75,
      borderColor: isDark ? 'rgba(148,163,184,0.16)' : '#E2E8F0',
      paddingHorizontal: 2,
      paddingVertical: 2,
      flexShrink: 0,
    },
    periodNumText: {
      fontSize: sf(10.8),
      fontWeight: '800',
      color: colors.text.primary,
      textAlign: 'center',
    },
    periodEarlyText: {
      fontSize: sf(9),
      color: colors.text.secondary,
    },
    periodTimeText: {
      fontSize: sf(9.2),
      fontWeight: '600',
      color: colors.text.secondary,
      opacity: 0.85,
      marginTop: 1,
    },
    subjectCell: {
      flex: 1,
      minWidth: 0,
      borderRadius: 7,
      borderWidth: 0.75,
      borderColor: isDark ? 'rgba(148,163,184,0.12)' : '#EEF2F6',
      backgroundColor: isDark ? 'rgba(255,255,255,0.015)' : '#FAFCFF',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 1.5,
      paddingVertical: 2,
    },
    subjectText: {
      fontWeight: '800',
      textAlign: 'center',
    },
    subjectSubText: {
      fontWeight: '600',
      textAlign: 'center',
      marginTop: 0.5,
      opacity: 0.9,
    },
    periodTimeEndText: {
      marginTop: 0,
      opacity: 0.78,
    },
    afterSchoolPeriodCell: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9',
    },
    periodBandIcon: {
      fontSize: 10.5,
      marginTop: 1.5,
    },
    eventStackCell: {
      flex: 1,
      minWidth: 0,
      gap: 2.5,
      justifyContent: 'center',
    },
    eventCard: {
      flexGrow: 1,
      alignSelf: 'stretch',
      borderRadius: 7,
      borderWidth: 0.75,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 1.5,
      paddingVertical: 2.5,
    },
    eventCardBand: {
      paddingHorizontal: 1.5,
      paddingVertical: 4,
    },
    eventCardSingle: {
      flex: 1,
    },
    eventCardTitle: {
      width: '100%',
      fontWeight: '800',
      textAlign: 'center',
    },
    eventCardTimeStack: {
      alignItems: 'center',
      marginTop: 1.5,
    },
    eventCardTime: {
      fontWeight: '700',
      textAlign: 'center',
      marginTop: 1,
    },
    eventCardTimeFirst: {
      marginTop: 0,
    },
    eventCardTimeEnd: {
      marginTop: 0,
      opacity: 0.85,
    },
    eventCardMeta: {
      fontWeight: '600',
      textAlign: 'center',
      marginTop: 1.5,
      opacity: 0.9,
    },
    eventCardBring: {
      fontWeight: '700',
      textAlign: 'center',
      marginTop: 1.5,
      opacity: 0.92,
    },
    eventCardPickup: {
      fontWeight: '800',
      textAlign: 'center',
      marginTop: 0.5,
    },
    scheduleWrap: {
      paddingHorizontal: 10,
      paddingTop: 10,
      paddingBottom: 6,
      gap: 6,
    },
    scheduleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 5,
      paddingHorizontal: 7,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#F8FAFC',
      borderWidth: 0.75,
      borderColor: isDark ? 'rgba(148,163,184,0.16)' : '#E2E8F0',
    },
    scheduleRowToday: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
    },
    scheduleDayBadge: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    scheduleDayBadgeToday: {
      backgroundColor: colors.brand.primary,
    },
    scheduleDayBadgeText: {
      fontSize: sf(12),
      fontWeight: '800',
      color: colors.text.secondary,
    },
    scheduleDayBadgeTextToday: {
      color: colors.brand.onPrimary,
    },
    scheduleEventsCol: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    scheduleEmptyText: {
      fontSize: sf(11.5),
      color: colors.text.muted,
    },
    scheduleEventPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      borderWidth: 0.75,
    },
    scheduleEventTime: {
      fontSize: sf(10),
      fontWeight: '800',
      flexShrink: 0,
    },
    scheduleEventTitle: {
      fontSize: sf(11.5),
      fontWeight: '700',
      flex: 1,
      minWidth: 0,
    },
    footerMemoBox: {
      marginHorizontal: 5,
      marginTop: 2,
      marginBottom: 4,
      paddingVertical: 6,
      paddingHorizontal: 8,
      borderRadius: 11,
      backgroundColor: isDark ? 'rgba(255,255,255,0.035)' : '#F8FAFC',
      borderWidth: 0.75,
      borderColor: isDark ? 'rgba(148,163,184,0.18)' : '#E2E8F0',
      gap: 4.5,
    },
    afterSchoolBox: {
      gap: 3,
    },
    afterSchoolHeader: {
      fontSize: sf(10),
      fontWeight: '800',
      color: colors.text.secondary,
      marginBottom: 1,
    },
    afterSchoolList: {
      gap: 3,
    },
    afterSchoolRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 5,
    },
    afterSchoolDayPill: {
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 0.75,
      borderColor: colors.brand.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      marginTop: 1,
    },
    afterSchoolDayText: {
      fontSize: sf(9.5),
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    afterSchoolEventsWrap: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    afterSchoolEventLine: {
      fontSize: sf(10.2),
      fontWeight: '600',
      color: colors.text.primary,
    },
    afterSchoolTimeStrong: {
      fontSize: sf(9.8),
      fontWeight: '800',
      color: colors.text.secondary,
    },
    afterSchoolBringTag: {
      fontSize: sf(9.8),
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    afterSchoolPickupTag: {
      fontSize: sf(9.8),
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    watermarkRow: {
      alignItems: 'flex-end',
      paddingHorizontal: 10,
      paddingTop: 1,
      paddingBottom: 5,
    },
    watermarkText: {
      fontSize: 8.8,
      fontWeight: '600',
      color: colors.text.muted,
      letterSpacing: 0.3,
    },
    pureHintToast: {
      position: 'absolute',
      bottom: 24,
      alignSelf: 'center',
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: 'rgba(15, 23, 42, 0.86)',
    },
    pureHintText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    controlBar: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 4,
      paddingHorizontal: 8,
      paddingTop: 7,
      paddingBottom: Platform.OS === 'ios' ? 7 : 9,
      backgroundColor: colors.background.card,
      borderTopWidth: 1,
      borderTopColor: colors.border.default,
    },
    controlChipsScroll: {
      gap: 3.5,
      alignItems: 'center',
      paddingRight: 2,
    },
    ctrlChip: {
      paddingHorizontal: 6.5,
      paddingVertical: 5.5,
      borderRadius: 9,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    ctrlChipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    ctrlChipText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    ctrlChipTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    controlRightBtns: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4.5,
      flexShrink: 0,
    },
    pureBtn: {
      paddingHorizontal: 8.5,
      paddingVertical: 5.5,
      borderRadius: 9,
      backgroundColor: colors.brand.primary,
    },
    pureBtnText: {
      fontSize: 10.8,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    closeBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.secondary,
    },
    nowStatusBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      backgroundColor: colors.brand.primarySubtle,
      borderBottomWidth: 1,
      borderBottomColor: colors.brand.primaryBorder,
    },
    nowStatusBannerNext: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : colors.background.cardSubtle,
      borderBottomColor: colors.border.default,
    },
    nowStatusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: activeBadgeBg,
      flexShrink: 0,
    },
    nowStatusBadgeNext: {
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: activeAccent,
      paddingVertical: 1.5,
    },
    nowStatusLiveDot: {
      width: 5.5,
      height: 5.5,
      borderRadius: 2.75,
      backgroundColor: liveDotColor,
    },
    nowStatusBadgeText: {
      fontSize: sf(9.8),
      fontWeight: '800',
      color: '#FFFFFF',
    },
    nowStatusBadgeTextNext: {
      color: activeAccent,
    },
    nowStatusMainText: {
      flex: 1,
      minWidth: 0,
      fontSize: sf(11.2),
      fontWeight: '800',
      color: colors.text.primary,
    },
    nowStatusTimeText: {
      fontSize: sf(10.5),
      fontWeight: '700',
      color: colors.text.secondary,
      flexShrink: 0,
    },
    noonDividerLineActive: {
      height: 1.5,
      backgroundColor: activeAccent,
    },
    noonActivePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 7,
      paddingVertical: 1.5,
      borderRadius: 999,
      backgroundColor: activeBadgeBg,
    },
    noonActiveDot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: liveDotColor,
    },
    noonActivePillText: {
      fontSize: sf(9.2),
      fontWeight: '800',
      color: '#FFFFFF',
      letterSpacing: 0.6,
    },
    periodCellActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1.5,
      borderColor: activeAccent,
      paddingHorizontal: 1.25,
      paddingVertical: 1.25,
    },
    periodCellNext: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.05)' : colors.brand.primarySubtle,
      borderWidth: 1.25,
      borderStyle: 'dashed',
      borderColor: activeAccent,
      paddingHorizontal: 1.5,
      paddingVertical: 1.5,
    },
    periodNumTextHighlight: {
      color: activeAccent,
    },
    periodTimeTextHighlight: {
      color: activeAccent,
      opacity: 1,
    },
    cellActive: {
      position: 'relative',
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: activeAccent,
      paddingHorizontal: 0.25,
      paddingVertical: 0.75,
    },
    eventCardBandActive: {
      paddingHorizontal: 0.25,
      paddingTop: 7,
      paddingBottom: 2,
    },
    cellNext: {
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: activeAccent,
      paddingHorizontal: 0.75,
      paddingVertical: 1.25,
    },
    cellActiveTopBar: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      height: 2.5,
      backgroundColor: activeAccent,
    },
    cellActiveDot: {
      position: 'absolute',
      top: 3.5,
      right: 2,
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: liveDotColor,
      borderWidth: 0.75,
      borderColor: colors.background.card,
    },
    scheduleEventPillActive: {
      borderWidth: 2,
      borderColor: activeAccent,
      paddingHorizontal: 6.75,
      paddingVertical: 2.75,
    },
    scheduleEventPillNext: {
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: activeAccent,
      paddingHorizontal: 7.25,
      paddingVertical: 3.25,
    },
    inlineActivePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 5.5,
      paddingVertical: 1.5,
      borderRadius: 999,
      backgroundColor: activeBadgeBg,
      flexShrink: 0,
    },
    inlineActiveDot: {
      width: 4.5,
      height: 4.5,
      borderRadius: 2.25,
      backgroundColor: liveDotColor,
    },
    inlineActivePillText: {
      fontSize: sf(9),
      fontWeight: '800',
      color: '#FFFFFF',
    },
    inlineNextPill: {
      paddingHorizontal: 5,
      paddingVertical: 1.5,
      borderRadius: 999,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: activeAccent,
      flexShrink: 0,
    },
    inlineNextPillText: {
      fontSize: sf(8.8),
      fontWeight: '800',
      color: activeAccent,
    },
    footerEventHighlightRow: {
      borderRadius: 7,
      paddingHorizontal: 5,
      paddingVertical: 2,
    },
    footerEventHighlightActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1.5,
      borderColor: activeAccent,
    },
    footerEventHighlightNext: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : colors.background.cardSubtle,
      borderWidth: 1.25,
      borderStyle: 'dashed',
      borderColor: activeAccent,
    },
    footerInlineActiveTag: {
      fontSize: sf(9.2),
      fontWeight: '800',
      color: activeAccent,
    },
    footerInlineNextTag: {
      fontSize: sf(9.2),
      fontWeight: '800',
      color: activeAccent,
    },
  });
};
