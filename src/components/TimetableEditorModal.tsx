import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from './common/Text';
import { DatePickerModal } from './DatePickerModal';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { showAlert, showConfirm } from '../lib/alert';
import {
  LedgerTimetable,
  Profile,
  TimetableAfterSchoolEvent,
  TimetableDayKey,
  TimetableDayOverride,
  TimetableExamCountdown,
  TimetablePeriodSlot,
  TimetablePickupMode,
  TimetablePreset,
  TimetableSubjectRule,
} from '../types/database';
import {
  areSubjectRuleListsEqual,
  buildDefaultSubjectRulesForPreset,
  buildPeriodsForPreset,
  COMMON_SCHOOL_SUBJECTS,
  createEmptyTimetable,
  formatLocalYmd,
  normalizeTimeHm,
  parseLocalYmd,
  sanitizePeriodSlots,
  TIMETABLE_DAY_KEYS,
  TIMETABLE_DAY_LABELS,
  TIMETABLE_DAY_SHORT_LABELS,
  TIMETABLE_PRESET_META,
} from '../lib/timetable';
import { generateUUID } from '../lib/uuid';

export type TimetableEditorRequest =
  | {
      kind: 'timetable';
      timetable?: LedgerTimetable;
      defaultMemberId?: string;
    }
  | {
      kind: 'periods';
      timetable: LedgerTimetable;
      focusPeriodKey?: string;
    }
  | {
      kind: 'cell';
      timetable: LedgerTimetable;
      day: TimetableDayKey;
      period: TimetablePeriodSlot;
    }
  | {
      kind: 'event';
      timetable: LedgerTimetable;
      event?: TimetableAfterSchoolEvent;
      defaultDay?: TimetableDayKey;
    }
  | {
      kind: 'override';
      timetable: LedgerTimetable;
      dateYmd: string;
      override?: TimetableDayOverride;
    }
  | {
      kind: 'clone';
      timetable: LedgerTimetable;
    };

interface TimetableEditorModalProps {
  visible: boolean;
  request: TimetableEditorRequest | null;
  ledgerId: string;
  members: Profile[];
  timetablesCount: number;
  allTimetables?: LedgerTimetable[];
  canManageOthers?: boolean;
  currentUserId?: string;
  onOpenPeriodsEditor?: (timetable: LedgerTimetable) => void;
  onClose: () => void;
  onSaveTimetable: (tt: LedgerTimetable) => Promise<void>;
  onSaveOverride: (
    timetableId: string,
    override: Omit<TimetableDayOverride, 'id'> & { id?: string }
  ) => Promise<void>;
  onDeleteOverride?: (timetableId: string, overrideId: string) => Promise<void>;
  onCloneTimetable: (
    sourceId: string,
    options: {
      newTitle: string;
      keepAfterSchoolEvents: boolean;
      clearSchoolGrid: boolean;
      keepSubjectRules: boolean;
    }
  ) => Promise<void>;
}

const EVENT_QUICK_TITLES = [
  '數學補習班',
  '英文補習班',
  '理化加強班',
  '學校晚自習',
  '才藝課',
  '健身運動',
  '社團活動',
];

const EVENT_TIME_PRESETS = [
  { label: '17:30-19:30', start: '17:30', end: '19:30' },
  { label: '18:00-20:30', start: '18:00', end: '20:30' },
  { label: '18:30-21:00', start: '18:30', end: '21:00' },
  { label: '19:30-21:00', start: '19:30', end: '21:00' },
  { label: '09:00-12:00', start: '09:00', end: '12:00' },
];

const OVERRIDE_QUICK_NOTES = [
  '第8節停課',
  '段考提早放學',
  '校外教學',
  '模擬考加強',
  '記得帶晚餐費',
];

export const TimetableEditorModal: React.FC<TimetableEditorModalProps> = ({
  visible,
  request,
  ledgerId,
  members,
  timetablesCount,
  allTimetables = [],
  canManageOthers = false,
  currentUserId,
  onOpenPeriodsEditor,
  onClose,
  onSaveTimetable,
  onSaveOverride,
  onDeleteOverride,
  onCloneTimetable,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  // 1. timetable 主設定狀態
  const [memberId, setMemberId] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [preset, setPreset] = useState<TimetablePreset>('junior_high');
  const [showWeekend, setShowWeekend] = useState<boolean>(false);
  const [subjectRules, setSubjectRules] = useState<TimetableSubjectRule[]>([]);
  const [newRuleKeyword, setNewRuleKeyword] = useState('');
  const [newRuleBadge, setNewRuleBadge] = useState('');
  const [examCountdowns, setExamCountdowns] = useState<TimetableExamCountdown[]>([]);
  const [newExamTitle, setNewExamTitle] = useState('');
  const [newExamDate, setNewExamDate] = useState(formatLocalYmd(new Date()));

  // 2. cell 節次編輯狀態
  const [cellSubject, setCellSubject] = useState('');
  const [cellTeacher, setCellTeacher] = useState('');
  const [cellRoom, setCellRoom] = useState('');
  const [cellNote, setCellNote] = useState('');

  // 3. event 課後/運動行程狀態
  const [eventDays, setEventDays] = useState<TimetableDayKey[]>(['mon']);
  const [eventTitle, setEventTitle] = useState('');
  const [eventStartTime, setEventStartTime] = useState('18:30');
  const [eventEndTime, setEventEndTime] = useState('21:00');
  const [eventLocation, setEventLocation] = useState('');
  const [eventPickupMode, setEventPickupMode] = useState<TimetablePickupMode>('member');
  const [eventPickupMemberId, setEventPickupMemberId] = useState('');
  const [eventBringText, setEventBringText] = useState('');
  const [eventNeedsDinner, setEventNeedsDinner] = useState(false);

  // 4. override 單日臨時異動狀態
  const [ovDateYmd, setOvDateYmd] = useState(formatLocalYmd(new Date()));
  const [ovNote, setOvNote] = useState('');
  const [ovDismissalTime, setOvDismissalTime] = useState('');
  const [ovPickupMemberId, setOvPickupMemberId] = useState<string>('');
  const [ovBringText, setOvBringText] = useState('');

  // 5. clone 複製新學期狀態
  const [cloneTitle, setCloneTitle] = useState('');
  const [cloneKeepEvents, setCloneKeepEvents] = useState(true);
  const [cloneKeepRules, setCloneKeepRules] = useState(true);
  const [cloneClearGrid, setCloneClearGrid] = useState(true);

  // 6. periods 節次與上下課時間編輯狀態
  const [periodDrafts, setPeriodDrafts] = useState<TimetablePeriodSlot[]>([]);

  // 共用日期選擇器
  const [datePickerTarget, setDatePickerTarget] = useState<'exam' | 'override' | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || !request) return;
    const fallbackMember = members[0]?.id || '';

    if (request.kind === 'timetable') {
      const existing = request.timetable;
      if (existing) {
        setMemberId(existing.member_id || currentUserId || fallbackMember);
        setTitle(existing.title || '');
        setPreset(existing.preset || (existing.mode === 'schedule' ? 'adult_schedule' : 'junior_high'));
        setShowWeekend(Boolean(existing.show_weekend));
        setSubjectRules((existing.subject_rules || []).map((r) => ({ ...r })));
        setExamCountdowns((existing.exam_countdowns || []).map((e) => ({ ...e })));
      } else {
        setMemberId(
          canManageOthers
            ? request.defaultMemberId || currentUserId || fallbackMember
            : currentUserId || fallbackMember
        );
        setTitle('');
        setPreset('junior_high');
        setShowWeekend(false);
        setSubjectRules(buildDefaultSubjectRulesForPreset('junior_high'));
        setExamCountdowns([]);
      }
      setNewRuleKeyword('');
      setNewRuleBadge('');
      setNewExamTitle('');
      const nextMonth = new Date();
      nextMonth.setDate(nextMonth.getDate() + 30);
      setNewExamDate(formatLocalYmd(nextMonth));
    } else if (request.kind === 'periods') {
      const baseList =
        request.timetable.periods?.length > 0
          ? request.timetable.periods
          : buildPeriodsForPreset(request.timetable.preset || 'junior_high');
      setPeriodDrafts(baseList.map((p) => ({ ...p })));
    } else if (request.kind === 'cell') {
      const existingCell = request.timetable.school_grid?.[request.day]?.[request.period.key];
      setCellSubject(existingCell?.subject || '');
      setCellTeacher(existingCell?.teacher || '');
      setCellRoom(existingCell?.room || '');
      setCellNote(existingCell?.note || '');
    } else if (request.kind === 'event') {
      const ev = request.event;
      if (ev) {
        setEventDays([ev.day]);
        setEventTitle(ev.title || '');
        setEventStartTime(ev.startTime || '18:30');
        setEventEndTime(ev.endTime || '');
        setEventLocation(ev.location || '');
        setEventPickupMode(ev.pickupMode || 'none');
        setEventPickupMemberId(ev.pickupMemberId || fallbackMember);
        setEventBringText((ev.bringItems || []).join('、'));
        setEventNeedsDinner(Boolean(ev.needsDinnerFee));
      } else {
        setEventDays([request.defaultDay || 'mon']);
        setEventTitle('');
        setEventStartTime('18:30');
        setEventEndTime('21:00');
        setEventLocation('');
        setEventPickupMode(request.timetable.mode === 'schedule' ? 'none' : 'member');
        setEventPickupMemberId(fallbackMember);
        setEventBringText('');
        setEventNeedsDinner(false);
      }
    } else if (request.kind === 'override') {
      const ov = request.override;
      setOvDateYmd(ov?.date || request.dateYmd || formatLocalYmd(new Date()));
      setOvNote(ov?.note || '');
      setOvDismissalTime(ov?.dismissalTimeOverride || '');
      setOvPickupMemberId(ov?.pickupMemberIdOverride || '');
      setOvBringText((ov?.extraBringItems || []).join('、'));
    } else if (request.kind === 'clone') {
      setCloneTitle(`${request.timetable.title} (新學期)`);
      setCloneKeepEvents(true);
      setCloneKeepRules(true);
      setCloneClearGrid(request.timetable.mode === 'school');
    }
  }, [visible, request, members, canManageOthers, currentUserId]);

  if (!visible || !request) return null;

  const getMemberLabel = (m: Profile) => {
    const avatar = (m.custom_avatar || m.avatar_url || '👤').trim();
    const name = (m.custom_name || m.display_name || '成員').replace(/\s*\(.*?\)\s*/g, '').trim();
    return `${avatar} ${name}`;
  };

  const handleAddRule = () => {
    const kw = newRuleKeyword.trim();
    const badge = newRuleBadge.trim();
    if (!kw || !badge) {
      showAlert('請填寫完整規則', '請輸入科目關鍵字（如 體育）與提醒文字（如 👕 穿運動服）。');
      return;
    }
    setSubjectRules((prev) => [...prev, { id: generateUUID(), keyword: kw, badge }]);
    setNewRuleKeyword('');
    setNewRuleBadge('');
  };

  const handleAddExam = () => {
    const t = newExamTitle.trim();
    if (!t) {
      showAlert('請輸入考試名稱', '例如：國中教育會考、第三次段考');
      return;
    }
    setExamCountdowns((prev) => [...prev, { id: generateUUID(), title: t, date: newExamDate }]);
    setNewExamTitle('');
  };

  const handleConfirmSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      if (request.kind === 'timetable') {
        const meta = TIMETABLE_PRESET_META[preset];
        const finalTitle =
          title.trim() ||
          (meta.mode === 'schedule' ? '每週運動與進修' : `${meta.label.replace(/^[^\s]+\s*/, '')}`);
        const existing = request.timetable;
        const effectiveMemberId = canManageOthers
          ? memberId
          : existing
          ? existing.member_id
          : currentUserId || memberId;
        if (!effectiveMemberId) {
          showAlert('請選擇成員', '請先選擇這份課表歸屬哪一位家庭成員。');
          setSaving(false);
          return;
        }
        const base =
          existing ||
          createEmptyTimetable({
            ledgerId,
            memberId: effectiveMemberId,
            title: finalTitle,
            preset,
            mode: meta.mode,
            sortOrder: timetablesCount + 1,
          });
        const nextPeriods =
          meta.mode === 'schedule'
            ? []
            : existing && existing.preset === preset && existing.periods?.length > 0
            ? existing.periods
            : buildPeriodsForPreset(preset);

        await onSaveTimetable({
          ...base,
          member_id: effectiveMemberId,
          title: finalTitle,
          mode: meta.mode,
          preset,
          show_weekend: showWeekend,
          periods: nextPeriods,
          subject_rules: meta.mode === 'school' ? subjectRules : [],
          exam_countdowns: examCountdowns,
        });
        onClose();
      } else if (request.kind === 'periods') {
        if (periodDrafts.length === 0) {
          showAlert('至少需保留 1 個節次', '請保留或新增至少一個上課節次。');
          setSaving(false);
          return;
        }
        const invalidIdx = periodDrafts.findIndex(
          (p) => !normalizeTimeHm(p.startTime) || !normalizeTimeHm(p.endTime)
        );
        if (invalidIdx >= 0) {
          const targetLabel = periodDrafts[invalidIdx].label.trim() || `第 ${invalidIdx + 1} 列`;
          showAlert(
            '時間格式有誤',
            `「${targetLabel}」的時間請以 24 小時制 HH:mm 填寫，例如 08:30 與 09:15。`
          );
          setSaving(false);
          return;
        }
        const sanitizedPeriods = sanitizePeriodSlots(periodDrafts);
        await onSaveTimetable({
          ...request.timetable,
          periods: sanitizedPeriods,
        });
        onClose();
      } else if (request.kind === 'cell') {
        const trimmedSubject = cellSubject.trim();
        const nextGrid = { ...(request.timetable.school_grid || {}) };
        const dayCol = { ...(nextGrid[request.day] || {}) };
        if (!trimmedSubject) {
          delete dayCol[request.period.key];
        } else {
          dayCol[request.period.key] = {
            subject: trimmedSubject,
            ...(cellTeacher.trim() ? { teacher: cellTeacher.trim() } : {}),
            ...(cellRoom.trim() ? { room: cellRoom.trim() } : {}),
            ...(cellNote.trim() ? { note: cellNote.trim() } : {}),
          };
        }
        nextGrid[request.day] = dayCol;
        await onSaveTimetable({
          ...request.timetable,
          school_grid: nextGrid,
        });
        onClose();
      } else if (request.kind === 'event') {
        const trimmedTitle = eventTitle.trim();
        if (!trimmedTitle) {
          showAlert('請輸入行程名稱', '例如：數學補習班、學校晚自習、健身房');
          setSaving(false);
          return;
        }
        if (eventDays.length === 0) {
          showAlert('請選擇星期', '至少勾選一個星期幾。');
          setSaving(false);
          return;
        }
        const bringItems = eventBringText
          .split(/[,，、\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const isEditing = Boolean(request.event);
        const existingEvents = request.timetable.after_school_events || [];
        let nextEvents: TimetableAfterSchoolEvent[];

        if (isEditing && request.event) {
          nextEvents = existingEvents.map((ev) =>
            ev.id === request.event!.id
              ? {
                  ...ev,
                  day: eventDays[0],
                  title: trimmedTitle,
                  startTime: eventStartTime.trim() || '18:30',
                  endTime: eventEndTime.trim() || undefined,
                  location: eventLocation.trim() || undefined,
                  pickupMode: eventPickupMode,
                  pickupMemberId: eventPickupMode === 'member' ? eventPickupMemberId : undefined,
                  bringItems: bringItems.length > 0 ? bringItems : undefined,
                  needsDinnerFee: eventNeedsDinner,
                }
              : ev
          );
        } else {
          const added: TimetableAfterSchoolEvent[] = eventDays.map((d) => ({
            id: generateUUID(),
            day: d,
            title: trimmedTitle,
            startTime: eventStartTime.trim() || '18:30',
            endTime: eventEndTime.trim() || undefined,
            location: eventLocation.trim() || undefined,
            pickupMode: eventPickupMode,
            pickupMemberId: eventPickupMode === 'member' ? eventPickupMemberId : undefined,
            bringItems: bringItems.length > 0 ? bringItems : undefined,
            needsDinnerFee: eventNeedsDinner,
          }));
          nextEvents = [...existingEvents, ...added];
        }
        await onSaveTimetable({
          ...request.timetable,
          after_school_events: nextEvents,
        });
        onClose();
      } else if (request.kind === 'override') {
        const trimmedNote = ovNote.trim();
        if (!trimmedNote && !ovDismissalTime.trim() && !ovPickupMemberId && !ovBringText.trim()) {
          showAlert('請填寫異動內容', '請至少輸入異動說明、放學時間或改派接送人。');
          setSaving(false);
          return;
        }
        const extraBring = ovBringText
          .split(/[,，、\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        await onSaveOverride(request.timetable.id, {
          id: request.override?.id,
          date: ovDateYmd,
          note: trimmedNote || '臨時行程調整',
          dismissalTimeOverride: ovDismissalTime.trim() || undefined,
          pickupMemberIdOverride: ovPickupMemberId || undefined,
          extraBringItems: extraBring.length > 0 ? extraBring : undefined,
        });
        onClose();
      } else if (request.kind === 'clone') {
        if (!cloneTitle.trim()) {
          showAlert('請輸入新課表名稱', '例如：116上 · 高一課表');
          setSaving(false);
          return;
        }
        await onCloneTimetable(request.timetable.id, {
          newTitle: cloneTitle.trim(),
          keepAfterSchoolEvents: cloneKeepEvents,
          keepSubjectRules: cloneKeepRules,
          clearSchoolGrid: cloneClearGrid,
        });
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClearCell = async () => {
    if (request.kind !== 'cell') return;
    const nextGrid = { ...(request.timetable.school_grid || {}) };
    const dayCol = { ...(nextGrid[request.day] || {}) };
    delete dayCol[request.period.key];
    nextGrid[request.day] = dayCol;
    await onSaveTimetable({
      ...request.timetable,
      school_grid: nextGrid,
    });
    onClose();
  };

  const handleDeleteEvent = () => {
    if (request.kind !== 'event' || !request.event) return;
    showConfirm('刪除行程', `確定要刪除「${request.event.title}」嗎？`, async () => {
      const nextEvents = (request.timetable.after_school_events || []).filter(
        (ev) => ev.id !== request.event!.id
      );
      await onSaveTimetable({
        ...request.timetable,
        after_school_events: nextEvents,
      });
      onClose();
    });
  };

  const handleAddPeriodRow = () => {
    setPeriodDrafts((prev) => {
      const numericKeys = prev
        .map((p) => parseInt(p.key, 10))
        .filter((n) => !isNaN(n) && n > 0);
      const nextNum = numericKeys.length > 0 ? Math.max(...numericKeys) + 1 : prev.length + 1;
      const last = prev[prev.length - 1];
      let nextStart = '16:10';
      let nextEnd = '16:55';
      const lastEndHm = normalizeTimeHm(last?.endTime);
      if (lastEndHm) {
        const [hh, mm] = lastEndHm.split(':').map(Number);
        const startMins = Math.min(22 * 60 + 30, hh * 60 + mm + 10);
        const endMins = Math.min(23 * 60 + 50, startMins + 45);
        const fmt = (m: number) =>
          `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        nextStart = fmt(startMins);
        nextEnd = fmt(endMins);
      }
      return [
        ...prev,
        {
          key: String(nextNum),
          label: `第${nextNum}節`,
          startTime: nextStart,
          endTime: nextEnd,
        },
      ];
    });
  };

  const handleMovePeriodRow = (idx: number, dir: -1 | 1) => {
    setPeriodDrafts((prev) => {
      const targetIdx = idx + dir;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      return next;
    });
  };

  const handleDeletePeriodRow = (idx: number) => {
    if (periodDrafts.length <= 1) {
      showAlert('不可全刪', '學校課表至少需要保留 1 個節次。');
      return;
    }
    setPeriodDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  const headerTitle =
    request.kind === 'timetable'
      ? request.timetable
        ? '⚙️ 編輯課表設定'
        : '➕ 新增家庭課表'
      : request.kind === 'periods'
      ? '⏰ 編輯節次與上／下課時間'
      : request.kind === 'cell'
      ? `✏️ ${TIMETABLE_DAY_LABELS[request.day]} · ${request.period.label}`
      : request.kind === 'event'
      ? request.event
        ? '✏️ 編輯課後／排程'
        : '➕ 新增課後／運動排程'
      : request.kind === 'override'
      ? '📌 單日臨時異動'
      : '📋 複製為新學期課表';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title} maxFontSizeMultiplier={1.15}>
              {headerTitle}
            </Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* ==================== 1. 課表主設定 ==================== */}
            {request.kind === 'timetable' && (
              <View style={styles.formGroup}>
                <Text style={styles.label}>歸屬家庭成員</Text>
                <View style={styles.chipWrap}>
                  {(canManageOthers
                    ? members
                    : members.filter((m) => m.id === memberId)
                  ).map((m) => {
                    const active = memberId === m.id;
                    return (
                      <TouchableOpacity
                        key={m.id}
                        style={[styles.chip, active && styles.chipActive]}
                        disabled={!canManageOthers}
                        onPress={() => setMemberId(m.id)}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]} maxFontSizeMultiplier={1.12}>
                          {getMemberLabel(m)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {!canManageOthers && (
                  <Text style={styles.helperHint} maxFontSizeMultiplier={1.08}>
                    🔒 僅管理員模式可替其他成員建立或變更歸屬
                  </Text>
                )}

                <Text style={styles.label}>課表模式與學制範本</Text>
                <View style={styles.presetList}>
                  {(Object.keys(TIMETABLE_PRESET_META) as TimetablePreset[]).map((key) => {
                    const meta = TIMETABLE_PRESET_META[key];
                    const active = preset === key;
                    return (
                      <TouchableOpacity
                        key={key}
                        style={[styles.presetCard, active && styles.presetCardActive]}
                        onPress={() => {
                          const prevPreset = preset;
                          setPreset(key);
                          if (key === 'adult_schedule') {
                            setShowWeekend(true);
                          } else {
                            // 若目前規則仍為前一學制的預設內容或為空（例如由純時段切回學校課表），自動跟著切換為新學制預設規則
                            const prevDefaults = buildDefaultSubjectRulesForPreset(prevPreset);
                            if (
                              subjectRules.length === 0 ||
                              areSubjectRuleListsEqual(subjectRules, prevDefaults)
                            ) {
                              setSubjectRules(buildDefaultSubjectRulesForPreset(key));
                            }
                          }
                        }}
                      >
                        <Text style={[styles.presetTitle, active && styles.presetTitleActive]} maxFontSizeMultiplier={1.12}>
                          {meta.label}
                        </Text>
                        <Text style={styles.presetDesc} maxFontSizeMultiplier={1.1}>
                          {meta.description}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>課表名稱</Text>
                <TextInput
                  style={styles.input}
                  value={title}
                  onChangeText={setTitle}
                  placeholder={
                    preset === 'adult_schedule'
                      ? '例如：每週運動健身課表'
                      : '例如：115上 · 國三衝刺課表'
                  }
                  placeholderTextColor={colors.text.muted}
                />

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.switchLabel}>展開週六／週日欄位</Text>
                    <Text style={styles.switchSub}>適合週六加強班、模擬考或週末運動</Text>
                  </View>
                  <Switch
                    value={showWeekend}
                    onValueChange={setShowWeekend}
                    trackColor={{ false: colors.border.strong, true: colors.brand.primary }}
                  />
                </View>

                {request.timetable && preset !== 'adult_schedule' && onOpenPeriodsEditor && (
                  <TouchableOpacity
                    style={styles.periodShortcutBtn}
                    onPress={() => onOpenPeriodsEditor(request.timetable!)}
                  >
                    <Text style={styles.periodShortcutBtnText} maxFontSizeMultiplier={1.1}>
                      ⏰ 修改節次名稱與上／下課時間（目前 {request.timetable.periods?.length || 0} 節）
                    </Text>
                  </TouchableOpacity>
                )}

                {preset !== 'adult_schedule' && (
                  <>
                    <View style={styles.sectionLabelRow}>
                      <Text style={[styles.label, { marginTop: 0, marginBottom: 0 }]}>
                        👕 服裝與必帶物品自動規則
                      </Text>
                      {!areSubjectRuleListsEqual(
                        subjectRules,
                        buildDefaultSubjectRulesForPreset(preset)
                      ) && (
                        <TouchableOpacity
                          onPress={() => setSubjectRules(buildDefaultSubjectRulesForPreset(preset))}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        >
                          <Text style={styles.resetRuleLink} maxFontSizeMultiplier={1.08}>
                            重設為此學制預設
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <View style={styles.subCard}>
                      {subjectRules.map((r) => (
                        <View key={r.id} style={styles.inlineItemRow}>
                          <Text style={styles.inlineItemText} maxFontSizeMultiplier={1.1}>
                            含「{r.keyword}」➔ {r.badge}
                          </Text>
                          <TouchableOpacity
                            onPress={() =>
                              setSubjectRules((prev) => prev.filter((item) => item.id !== r.id))
                            }
                          >
                            <Text style={styles.removeLink}>刪除</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View style={styles.inlineAddRow}>
                        <TextInput
                          style={[styles.input, { flex: 1, marginBottom: 0 }]}
                          value={newRuleKeyword}
                          onChangeText={setNewRuleKeyword}
                          placeholder="科目字詞 (如 游泳)"
                          placeholderTextColor={colors.text.muted}
                        />
                        <TextInput
                          style={[styles.input, { flex: 1.2, marginBottom: 0 }]}
                          value={newRuleBadge}
                          onChangeText={setNewRuleBadge}
                          placeholder="提醒 (如 🏊 帶泳具)"
                          placeholderTextColor={colors.text.muted}
                        />
                        <TouchableOpacity style={styles.miniAddBtn} onPress={handleAddRule}>
                          <Text style={styles.miniAddBtnText}>＋</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </>
                )}

                <Text style={styles.label}>🎯 重要考試／目標倒數</Text>
                <View style={styles.subCard}>
                  {examCountdowns.map((ex) => (
                    <View key={ex.id} style={styles.inlineItemRow}>
                      <Text style={styles.inlineItemText} maxFontSizeMultiplier={1.1}>
                        {ex.title}（{ex.date}）
                      </Text>
                      <TouchableOpacity
                        onPress={() =>
                          setExamCountdowns((prev) => prev.filter((item) => item.id !== ex.id))
                        }
                      >
                        <Text style={styles.removeLink}>刪除</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                  <View style={styles.inlineAddRow}>
                    <TextInput
                      style={[styles.input, { flex: 1.3, marginBottom: 0 }]}
                      value={newExamTitle}
                      onChangeText={setNewExamTitle}
                      placeholder="考試名稱 (如 國中會考)"
                      placeholderTextColor={colors.text.muted}
                    />
                    <TouchableOpacity
                      style={styles.datePillBtn}
                      onPress={() => setDatePickerTarget('exam')}
                    >
                      <Text style={styles.datePillText}>{newExamDate.slice(5)}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.miniAddBtn} onPress={handleAddExam}>
                      <Text style={styles.miniAddBtnText}>＋</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            )}

            {/* ==================== 1.5. 節次與上下課時間編輯 ==================== */}
            {request.kind === 'periods' && (
              <View style={styles.formGroup}>
                <Text style={styles.helperHint} maxFontSizeMultiplier={1.1}>
                  自訂學校真實的節次名稱與鐘點（24 小時制如 07:55、08:30）。修改「最後一節下課時間」後，首頁放學時間也會自動跟著更新！
                </Text>

                {(() => {
                  const otherSchoolTimetables = allTimetables.filter(
                    (t) =>
                      t.id !== request.timetable.id &&
                      t.mode === 'school' &&
                      (t.periods?.length || 0) > 0
                  );
                  if (otherSchoolTimetables.length === 0) return null;
                  return (
                    <>
                      <Text style={styles.label}>🔄 套用其他課表的節次時間（同校免重打）</Text>
                      <View style={styles.chipWrap}>
                        {otherSchoolTimetables.map((other) => {
                          const owner = members.find((m) => m.id === other.member_id);
                          const ownerName = owner
                            ? (owner.custom_name || owner.display_name || '').replace(/\s*\(.*?\)\s*/g, '').trim()
                            : '';
                          return (
                            <TouchableOpacity
                              key={other.id}
                              style={styles.chip}
                              onPress={() => {
                                setPeriodDrafts((other.periods || []).map((p) => ({ ...p })));
                              }}
                            >
                              <Text style={styles.chipText} maxFontSizeMultiplier={1.08}>
                                {ownerName ? `${ownerName} · ` : ''}
                                {other.title} ({other.periods.length}節)
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </>
                  );
                })()}

                <Text style={styles.label}>📋 重設為學制預設範本</Text>
                <View style={styles.chipWrap}>
                  {(['junior_high', 'high_school', 'elementary', 'university'] as TimetablePreset[]).map(
                    (pk) => (
                      <TouchableOpacity
                        key={pk}
                        style={styles.chip}
                        onPress={() => setPeriodDrafts(buildPeriodsForPreset(pk))}
                      >
                        <Text style={styles.chipText} maxFontSizeMultiplier={1.08}>
                          {TIMETABLE_PRESET_META[pk].label}
                        </Text>
                      </TouchableOpacity>
                    )
                  )}
                </View>

                <Text style={styles.label}>節次清單 ({periodDrafts.length} 節)</Text>
                <View style={{ gap: 8 }}>
                  {periodDrafts.map((slot, idx) => {
                    const isFocused = Boolean(
                      request.focusPeriodKey && slot.key === request.focusPeriodKey
                    );
                    return (
                      <View
                        key={`${slot.key}-${idx}`}
                        style={[styles.periodRowCard, isFocused && styles.periodRowCardFocused]}
                      >
                        <View style={styles.periodCardTopRow}>
                          <TextInput
                            style={[styles.input, styles.periodLabelInput]}
                            value={slot.label}
                            onChangeText={(txt) =>
                              setPeriodDrafts((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, label: txt } : item))
                              )
                            }
                            placeholder={`第${idx + 1}節`}
                            placeholderTextColor={colors.text.muted}
                          />
                          <View style={styles.periodRowActions}>
                            <TouchableOpacity
                              style={[styles.miniOrderBtn, idx === 0 && styles.miniOrderBtnDisabled]}
                              disabled={idx === 0}
                              onPress={() => handleMovePeriodRow(idx, -1)}
                            >
                              <Text style={styles.miniOrderBtnText}>↑</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[
                                styles.miniOrderBtn,
                                idx === periodDrafts.length - 1 && styles.miniOrderBtnDisabled,
                              ]}
                              disabled={idx === periodDrafts.length - 1}
                              onPress={() => handleMovePeriodRow(idx, 1)}
                            >
                              <Text style={styles.miniOrderBtnText}>↓</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.miniDeleteBtn}
                              onPress={() => handleDeletePeriodRow(idx)}
                            >
                              <Text style={styles.miniDeleteBtnText}>刪</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                        <View style={styles.periodTimeRow}>
                          <Text style={styles.periodTimeLabel}>上課</Text>
                          <TextInput
                            style={[styles.input, styles.periodTimeInput]}
                            value={slot.startTime}
                            onChangeText={(txt) =>
                              setPeriodDrafts((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, startTime: txt } : item
                                )
                              )
                            }
                            placeholder="08:30"
                            placeholderTextColor={colors.text.muted}
                            keyboardType="numbers-and-punctuation"
                          />
                          <Text style={styles.periodTimeSep}>~</Text>
                          <Text style={styles.periodTimeLabel}>下課</Text>
                          <TextInput
                            style={[styles.input, styles.periodTimeInput]}
                            value={slot.endTime}
                            onChangeText={(txt) =>
                              setPeriodDrafts((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, endTime: txt } : item
                                )
                              )
                            }
                            placeholder="09:15"
                            placeholderTextColor={colors.text.muted}
                            keyboardType="numbers-and-punctuation"
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>

                <TouchableOpacity style={styles.addPeriodRowBtn} onPress={handleAddPeriodRow}>
                  <Text style={styles.addPeriodRowBtnText} maxFontSizeMultiplier={1.1}>
                    ＋ 新增一個節次
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* ==================== 2. 學校節次格子編輯 ==================== */}
            {request.kind === 'cell' && (
              <View style={styles.formGroup}>
                <Text style={styles.helperHint}>
                  時段：{request.period.startTime} ~ {request.period.endTime}
                </Text>
                <Text style={styles.label}>科目名稱</Text>
                <TextInput
                  style={styles.input}
                  value={cellSubject}
                  onChangeText={setCellSubject}
                  placeholder="輸入科目名稱，留空代表空堂"
                  placeholderTextColor={colors.text.muted}
                />

                <Text style={styles.label}>常用科目快選</Text>
                <View style={styles.chipWrap}>
                  {COMMON_SCHOOL_SUBJECTS.map((subj) => {
                    const active = cellSubject.trim() === subj;
                    return (
                      <TouchableOpacity
                        key={subj}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => setCellSubject(subj)}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]} maxFontSizeMultiplier={1.1}>
                          {subj}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={styles.twoColRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>授課老師（選填）</Text>
                    <TextInput
                      style={styles.input}
                      value={cellTeacher}
                      onChangeText={setCellTeacher}
                      placeholder="如：王老師"
                      placeholderTextColor={colors.text.muted}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>教室（選填）</Text>
                    <TextInput
                      style={styles.input}
                      value={cellRoom}
                      onChangeText={setCellRoom}
                      placeholder="如：實驗室"
                      placeholderTextColor={colors.text.muted}
                    />
                  </View>
                </View>

                <Text style={styles.label}>課堂備註（選填）</Text>
                <TextInput
                  style={styles.input}
                  value={cellNote}
                  onChangeText={setCellNote}
                  placeholder="例如：分組實驗、帶圓規"
                  placeholderTextColor={colors.text.muted}
                />

                <TouchableOpacity style={styles.dangerOutlineBtn} onPress={handleClearCell}>
                  <Text style={styles.dangerOutlineBtnText}>🗑️ 清除這節課（設為空堂）</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* ==================== 3. 課後補習 / 運動排程編輯 ==================== */}
            {request.kind === 'event' && (
              <View style={styles.formGroup}>
                <Text style={styles.label}>
                  {request.event ? '星期' : '星期（可複選多天一次建立）'}
                </Text>
                <View style={styles.chipWrap}>
                  {TIMETABLE_DAY_KEYS.map((d) => {
                    const active = eventDays.includes(d);
                    return (
                      <TouchableOpacity
                        key={d}
                        style={[styles.dayChip, active && styles.chipActive]}
                        onPress={() => {
                          if (request.event) {
                            setEventDays([d]);
                          } else {
                            setEventDays((prev) =>
                              prev.includes(d)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== d)
                                  : prev
                                : [...prev, d]
                            );
                          }
                        }}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]} maxFontSizeMultiplier={1.1}>
                          {TIMETABLE_DAY_SHORT_LABELS[d]}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>行程名稱</Text>
                <TextInput
                  style={styles.input}
                  value={eventTitle}
                  onChangeText={setEventTitle}
                  placeholder="例如：數學衝刺班、學校晚自習、羽球社"
                  placeholderTextColor={colors.text.muted}
                />
                <View style={styles.chipWrap}>
                  {EVENT_QUICK_TITLES.map((t) => (
                    <TouchableOpacity
                      key={t}
                      style={[styles.chip, eventTitle.trim() === t && styles.chipActive]}
                      onPress={() => setEventTitle(t)}
                    >
                      <Text
                        style={[styles.chipText, eventTitle.trim() === t && styles.chipTextActive]}
                        maxFontSizeMultiplier={1.1}
                      >
                        {t}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.label}>時間（快捷或自訂 HH:mm）</Text>
                <View style={styles.chipWrap}>
                  {EVENT_TIME_PRESETS.map((tp) => (
                    <TouchableOpacity
                      key={tp.label}
                      style={[
                        styles.chip,
                        eventStartTime === tp.start && eventEndTime === tp.end && styles.chipActive,
                      ]}
                      onPress={() => {
                        setEventStartTime(tp.start);
                        setEventEndTime(tp.end);
                      }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          eventStartTime === tp.start &&
                            eventEndTime === tp.end &&
                            styles.chipTextActive,
                        ]}
                        maxFontSizeMultiplier={1.08}
                      >
                        {tp.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <View style={styles.twoColRow}>
                  <View style={{ flex: 1 }}>
                    <TextInput
                      style={styles.input}
                      value={eventStartTime}
                      onChangeText={setEventStartTime}
                      placeholder="開始 18:30"
                      placeholderTextColor={colors.text.muted}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TextInput
                      style={styles.input}
                      value={eventEndTime}
                      onChangeText={setEventEndTime}
                      placeholder="結束 21:00"
                      placeholderTextColor={colors.text.muted}
                    />
                  </View>
                </View>

                <Text style={styles.label}>地點／教室（選填）</Text>
                <TextInput
                  style={styles.input}
                  value={eventLocation}
                  onChangeText={setEventLocation}
                  placeholder="例如：站前分校、國民運動中心"
                  placeholderTextColor={colors.text.muted}
                />

                <Text style={styles.label}>接送安排</Text>
                <View style={styles.chipWrap}>
                  {(
                    [
                      { key: 'member', label: '🚗 家人接送' },
                      { key: 'self', label: '🚌 自行返家' },
                      { key: 'none', label: '⚪ 不需接送' },
                    ] as const
                  ).map((opt) => (
                    <TouchableOpacity
                      key={opt.key}
                      style={[styles.chip, eventPickupMode === opt.key && styles.chipActive]}
                      onPress={() => setEventPickupMode(opt.key)}
                    >
                      <Text
                        style={[styles.chipText, eventPickupMode === opt.key && styles.chipTextActive]}
                        maxFontSizeMultiplier={1.1}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {eventPickupMode === 'member' && (
                  <View style={[styles.chipWrap, { marginTop: 6 }]}>
                    {members.map((m) => {
                      const active = eventPickupMemberId === m.id;
                      return (
                        <TouchableOpacity
                          key={m.id}
                          style={[styles.chip, active && styles.chipActive]}
                          onPress={() => setEventPickupMemberId(m.id)}
                        >
                          <Text
                            style={[styles.chipText, active && styles.chipTextActive]}
                            maxFontSizeMultiplier={1.1}
                          >
                            {getMemberLabel(m)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}

                <Text style={styles.label}>必帶物品（以頓號或逗號分隔，選填）</Text>
                <TextInput
                  style={styles.input}
                  value={eventBringText}
                  onChangeText={setEventBringText}
                  placeholder="例如：數學講義、2B鉛筆、水壺"
                  placeholderTextColor={colors.text.muted}
                />

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.switchLabel}>🍱 需晚餐費／訂便當</Text>
                    <Text style={styles.switchSub}>總覽卡片會出現快捷記餐費按鈕</Text>
                  </View>
                  <Switch
                    value={eventNeedsDinner}
                    onValueChange={setEventNeedsDinner}
                    trackColor={{ false: colors.border.strong, true: colors.brand.primary }}
                  />
                </View>

                {request.event && (
                  <TouchableOpacity style={styles.dangerOutlineBtn} onPress={handleDeleteEvent}>
                    <Text style={styles.dangerOutlineBtnText}>🗑️ 刪除此項行程</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* ==================== 4. 單日臨時異動 ==================== */}
            {request.kind === 'override' && (
              <View style={styles.formGroup}>
                <Text style={styles.label}>異動日期</Text>
                <TouchableOpacity
                  style={styles.dateRowBtn}
                  onPress={() => setDatePickerTarget('override')}
                >
                  <Text style={styles.dateRowBtnText}>📅 {ovDateYmd}（點擊更換日期）</Text>
                </TouchableOpacity>

                <Text style={styles.label}>臨時備忘說明</Text>
                <TextInput
                  style={styles.input}
                  value={ovNote}
                  onChangeText={setOvNote}
                  placeholder="例如：今天第8節停課、模擬考提早放學"
                  placeholderTextColor={colors.text.muted}
                />
                <View style={styles.chipWrap}>
                  {OVERRIDE_QUICK_NOTES.map((qn) => (
                    <TouchableOpacity
                      key={qn}
                      style={[styles.chip, ovNote === qn && styles.chipActive]}
                      onPress={() => setOvNote(qn)}
                    >
                      <Text
                        style={[styles.chipText, ovNote === qn && styles.chipTextActive]}
                        maxFontSizeMultiplier={1.1}
                      >
                        {qn}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.label}>當日臨時放學時間（選填，覆寫固定時間）</Text>
                <View style={styles.chipWrap}>
                  {['12:00', '15:00', '16:00', '17:00'].map((tm) => (
                    <TouchableOpacity
                      key={tm}
                      style={[styles.chip, ovDismissalTime === tm && styles.chipActive]}
                      onPress={() => setOvDismissalTime(ovDismissalTime === tm ? '' : tm)}
                    >
                      <Text
                        style={[styles.chipText, ovDismissalTime === tm && styles.chipTextActive]}
                      >
                        {tm}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TextInput
                  style={styles.input}
                  value={ovDismissalTime}
                  onChangeText={setOvDismissalTime}
                  placeholder="格式 HH:mm，留空代表維持原定放學時間"
                  placeholderTextColor={colors.text.muted}
                />

                <Text style={styles.label}>當日臨時改派接送人（選填）</Text>
                <View style={styles.chipWrap}>
                  <TouchableOpacity
                    style={[styles.chip, !ovPickupMemberId && styles.chipActive]}
                    onPress={() => setOvPickupMemberId('')}
                  >
                    <Text style={[styles.chipText, !ovPickupMemberId && styles.chipTextActive]}>
                      維持原排程
                    </Text>
                  </TouchableOpacity>
                  {members.map((m) => {
                    const active = ovPickupMemberId === m.id;
                    return (
                      <TouchableOpacity
                        key={m.id}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => setOvPickupMemberId(m.id)}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {getMemberLabel(m)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>當日額外必帶物品（選填）</Text>
                <TextInput
                  style={styles.input}
                  value={ovBringText}
                  onChangeText={setOvBringText}
                  placeholder="例如：訂便當 100 元、回條"
                  placeholderTextColor={colors.text.muted}
                />

                {request.override && onDeleteOverride && (
                  <TouchableOpacity
                    style={styles.dangerOutlineBtn}
                    onPress={() => {
                      showConfirm('刪除臨時異動', '確定要移除這筆單日異動嗎？', async () => {
                        await onDeleteOverride(request.timetable.id, request.override!.id);
                        onClose();
                      });
                    }}
                  >
                    <Text style={styles.dangerOutlineBtnText}>🗑️ 刪除此筆臨時異動</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* ==================== 5. 複製為新學期 ==================== */}
            {request.kind === 'clone' && (
              <View style={styles.formGroup}>
                <Text style={styles.helperHint}>
                  從「{request.timetable.title}」複製建立新學期課表，原課表會保留不動（可隨時封存）。
                </Text>

                <Text style={styles.label}>新學期課表名稱</Text>
                <TextInput
                  style={styles.input}
                  value={cloneTitle}
                  onChangeText={setCloneTitle}
                  placeholder="例如：116上 · 高一課表"
                  placeholderTextColor={colors.text.muted}
                />

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.switchLabel}>保留課後補習與接送排程</Text>
                    <Text style={styles.switchSub}>補習班或運動時段直接沿用至新課表</Text>
                  </View>
                  <Switch
                    value={cloneKeepEvents}
                    onValueChange={setCloneKeepEvents}
                    trackColor={{ false: colors.border.strong, true: colors.brand.primary }}
                  />
                </View>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.switchLabel}>保留服裝與必帶物品規則</Text>
                    <Text style={styles.switchSub}>沿用體育服、實驗本等提醒規則</Text>
                  </View>
                  <Switch
                    value={cloneKeepRules}
                    onValueChange={setCloneKeepRules}
                    trackColor={{ false: colors.border.strong, true: colors.brand.primary }}
                  />
                </View>

                {request.timetable.mode === 'school' && (
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={styles.switchLabel}>清空學校節次格子</Text>
                      <Text style={styles.switchSub}>方便直接拍照 AI 匯入新學期課表</Text>
                    </View>
                    <Switch
                      value={cloneClearGrid}
                      onValueChange={setCloneClearGrid}
                      trackColor={{ false: colors.border.strong, true: colors.brand.primary }}
                    />
                  </View>
                )}
              </View>
            )}
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose} disabled={saving}>
              <Text style={styles.cancelBtnText}>取消</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.saveBtn} onPress={handleConfirmSave} disabled={saving}>
              <Text style={styles.saveBtnText}>
                {saving
                  ? '處理中...'
                  : request.kind === 'clone'
                  ? '建立新學期課表'
                  : '儲存'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <DatePickerModal
        visible={datePickerTarget !== null}
        onClose={() => setDatePickerTarget(null)}
        selectedDate={
          parseLocalYmd(datePickerTarget === 'exam' ? newExamDate : ovDateYmd) || new Date()
        }
        onSelectDate={(dt) => {
          const ymd = formatLocalYmd(dt);
          if (datePickerTarget === 'exam') {
            setNewExamDate(ymd);
          } else {
            setOvDateYmd(ymd);
          }
          setDatePickerTarget(null);
        }}
        title={datePickerTarget === 'exam' ? '🎯 選擇考試日期' : '📌 選擇異動日期'}
      />
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: colors.background.overlay,
      justifyContent: 'flex-end',
    },
    card: {
      backgroundColor: colors.background.modal,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      maxHeight: '90%',
      paddingTop: 14,
      paddingHorizontal: 16,
      paddingBottom: Platform.OS === 'ios' ? 28 : 16,
      borderTopWidth: 1,
      borderColor: colors.border.default,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    title: {
      flex: 1,
      fontSize: 17,
      fontWeight: '800',
      color: colors.text.primary,
      marginRight: 8,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.background.cardSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text.muted,
    },
    body: {
      marginTop: 10,
      marginBottom: 10,
    },
    formGroup: {
      gap: 6,
      paddingBottom: 12,
    },
    label: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.secondary,
      marginTop: 8,
      marginBottom: 4,
    },
    sectionLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 8,
      marginBottom: 4,
      gap: 8,
    },
    resetRuleLink: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    helperHint: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.text.muted,
      backgroundColor: colors.background.cardSubtle,
      padding: 10,
      borderRadius: 10,
    },
    input: {
      backgroundColor: colors.background.input,
      borderWidth: 1,
      borderColor: colors.border.default,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 14,
      color: colors.text.primary,
      marginBottom: 4,
    },
    chipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    chip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      minHeight: 32,
      justifyContent: 'center',
    },
    dayChip: {
      width: 38,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    chipText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    chipTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    presetList: {
      gap: 6,
    },
    presetCard: {
      padding: 10,
      borderRadius: 12,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    presetCardActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    presetTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    presetTitleActive: {
      color: colors.brand.primaryText,
    },
    presetDesc: {
      fontSize: 11.5,
      color: colors.text.muted,
      marginTop: 2,
    },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 12,
      padding: 12,
      marginTop: 6,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    switchLabel: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    switchSub: {
      fontSize: 11.5,
      color: colors.text.muted,
      marginTop: 2,
    },
    subCard: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      gap: 8,
    },
    inlineItemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingVertical: 4,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    inlineItemText: {
      flex: 1,
      fontSize: 12.5,
      color: colors.text.primary,
      fontWeight: '600',
    },
    removeLink: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.status.expense,
    },
    inlineAddRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 2,
    },
    miniAddBtn: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.brand.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    miniAddBtnText: {
      fontSize: 18,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    datePillBtn: {
      paddingHorizontal: 10,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
    },
    datePillText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    dateRowBtn: {
      padding: 11,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    dateRowBtnText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    twoColRow: {
      flexDirection: 'row',
      gap: 10,
    },
    dangerOutlineBtn: {
      marginTop: 10,
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FCA5A5',
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2',
      alignItems: 'center',
    },
    dangerOutlineBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: isDark ? '#FCA5A5' : '#DC2626',
    },
    footer: {
      flexDirection: 'row',
      gap: 10,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
    },
    cancelBtn: {
      flex: 1,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: colors.background.cardSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cancelBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    saveBtn: {
      flex: 1.5,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: colors.brand.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    periodShortcutBtn: {
      marginTop: 8,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      alignItems: 'center',
    },
    periodShortcutBtnText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.brand.primaryText,
      textAlign: 'center',
    },
    periodRowCard: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.border.default,
      gap: 6,
    },
    periodRowCardFocused: {
      borderColor: colors.brand.primary,
      backgroundColor: colors.brand.primarySubtle,
    },
    periodCardTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    periodLabelInput: {
      flex: 1,
      minWidth: 0,
      marginBottom: 0,
      paddingVertical: 7,
      fontWeight: '700',
    },
    periodRowActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flexShrink: 0,
    },
    miniOrderBtn: {
      width: 30,
      height: 32,
      borderRadius: 8,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
    },
    miniOrderBtnDisabled: {
      opacity: 0.35,
    },
    miniOrderBtnText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text.primary,
    },
    miniDeleteBtn: {
      paddingHorizontal: 9,
      height: 32,
      borderRadius: 8,
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(248, 113, 113, 0.4)' : '#FCA5A5',
      alignItems: 'center',
      justifyContent: 'center',
    },
    miniDeleteBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#FCA5A5' : '#DC2626',
    },
    periodTimeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    periodTimeLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    periodTimeInput: {
      flex: 1,
      minWidth: 68,
      marginBottom: 0,
      paddingVertical: 6,
      paddingHorizontal: 8,
      textAlign: 'center',
      fontSize: 13.5,
      fontWeight: '700',
    },
    periodTimeSep: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.muted,
    },
    addPeriodRowBtn: {
      marginTop: 8,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      alignItems: 'center',
    },
    addPeriodRowBtnText: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
  });
