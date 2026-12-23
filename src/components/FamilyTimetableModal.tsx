import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from './common/Text';
import { HorizontalScrollView } from './HorizontalScrollView';
import { TimetableEditorModal, TimetableEditorRequest } from './TimetableEditorModal';
import { TimetablePosterModal } from './TimetablePosterModal';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { showAlert, showConfirm } from '../lib/alert';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import {
  isGeminiAIAvailable,
  recognizeTimetablesWithGemini,
} from '../lib/geminiTimetable';
import { GeminiVisionErrorCode } from '../lib/geminiInvoice';
import { sendFamilyPushNotification } from '../lib/pushDispatcher';
import { buildPickupReassignmentPushPayload } from '../lib/timetableNotifications';
import {
  buildPeriodsForPreset,
  canDeleteTimetable,
  canEditTimetable,
  canManageOtherMembersTimetables,
  createEmptyTimetable,
  formatLocalYmd,
  getDisplayDayKeysForTimetable,
  getTargetDisplayDate,
  getTimetableDayKeyForDate,
  getTimetableReadOnlyReason,
  matchMemberIdByHint,
  mergeTimetableSchoolGrid,
  mergeUniqueSubjectRules,
  NormalizedAiTimetableResult,
  resolveDayScheduleSummary,
  shouldShowTomorrowTimetable,
  TIMETABLE_DAY_KEYS,
  TIMETABLE_DAY_LABELS,
} from '../lib/timetable';
import { LedgerTimetable } from '../types/database';

interface AiImportDraft {
  id: string;
  selected: boolean;
  result: NormalizedAiTimetableResult;
  memberId: string;
  title: string;
  targetMode: 'create' | 'merge';
  targetTimetableId?: string;
}

const getAiErrorAlertContent = (
  errorCode?: GeminiVisionErrorCode
): { title: string; message: string } => {
  switch (errorCode) {
    case 'auth_invalid':
      return {
        title: 'AI 金鑰未設定或已失效',
        message:
          '雲端辨識服務使用的 Gemini 金鑰無效或綁定專案已停用，請於雲端後台更新有效的 API 金鑰後再試。',
      };
    case 'edge_outdated':
      return {
        title: '雲端課表辨識尚未更新',
        message:
          '目前雲端代理服務仍是舊版（僅支援發票格式），請重新部署最新的雲端課表辨識服務後再試。',
      };
    case 'quota_exceeded':
      return {
        title: 'AI 辨識額度暫時用盡',
        message: '目前免費額度已達上限，請稍候幾分鐘再試，或先手動點擊格子填寫。',
      };
    case 'timeout':
      return {
        title: '課表辨識逾時',
        message:
          '這張課表資訊較豐富導致分析時間過長，建議將圖片裁切至主要課表範圍後再試一次。',
      };
    case 'network':
      return {
        title: '無法連線至 AI 服務',
        message: '請確認目前網路連線穩定後再試一次，或改用手動點擊格子填寫。',
      };
    default:
      return {
        title: '未能辨識課表',
        message:
          'AI 暫時無法從這張圖片解析出星期與科目，建議改用光線充足、正面清晰的課表圖片，或直接手動點擊格子填寫。',
      };
  }
};

let ImagePickerModule: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pickerPkg = require('expo-image-picker');
  if (pickerPkg?.launchImageLibraryAsync) {
    ImagePickerModule = pickerPkg;
  }
} catch {
  ImagePickerModule = null;
}

async function extractBase64FromAsset(asset: any): Promise<{ base64: string; mimeType: string } | null> {
  if (!asset) return null;
  const mimeType = asset.mimeType || 'image/jpeg';
  if (typeof asset.base64 === 'string' && asset.base64.trim().length > 0) {
    return { base64: asset.base64, mimeType };
  }
  const uri = asset.uri;
  if (typeof uri !== 'string' || !uri) return null;
  if (uri.startsWith('data:')) {
    return { base64: uri, mimeType };
  }
  try {
    const res = await fetch(uri);
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    if (dataUrl) {
      return { base64: dataUrl, mimeType: blob.type || mimeType };
    }
  } catch {
    return null;
  }
  return null;
}

interface FamilyTimetableModalProps {
  visible: boolean;
  isCovered?: boolean;
  onClose: () => void;
  onQuickAddExpense?: (prefill: { payerId?: string; note?: string; merchant?: string }) => void;
  onQuickAddMemo?: (prefill: { note?: string; payerId?: string }) => void;
}

export const FamilyTimetableModal: React.FC<FamilyTimetableModalProps> = ({
  visible,
  isCovered = false,
  onClose,
  onQuickAddExpense,
  onQuickAddMemo,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    currentLedger,
    members,
    currentUser,
    isOwner,
    isAdminMode,
    timetables,
    upsertTimetable,
    deleteTimetable,
    toggleArchiveTimetable,
    duplicateTimetableToNewTerm,
    upsertDayOverride,
    removeDayOverride,
  } = useLedger();

  const permCtx = useMemo(
    () => ({ currentUser, isOwner, isAdminMode }),
    [currentUser, isOwner, isAdminMode]
  );
  const canManageOthers = canManageOtherMembersTimetables(permCtx);

  const [viewMode, setViewMode] = useState<'overview' | 'weekly'>('weekly');
  const [dayToggle, setDayToggle] = useState<'today' | 'tomorrow'>(() =>
    shouldShowTomorrowTimetable(timetables, members, currentUser) ? 'tomorrow' : 'today'
  );
  const wasVisibleRef = useRef(false);
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedTimetableId, setSelectedTimetableId] = useState<string>('');
  const [expandedSchoolCardIds, setExpandedSchoolCardIds] = useState<Record<string, boolean>>({});
  const [editorRequest, setEditorRequest] = useState<TimetableEditorRequest | null>(null);
  const [posterTimetable, setPosterTimetable] = useState<LedgerTimetable | null>(null);
  const [showAiSourceSheet, setShowAiSourceSheet] = useState(false);
  const [aiTargetTimetable, setAiTargetTimetable] = useState<LedgerTimetable | null>(null);
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [aiImportDrafts, setAiImportDrafts] = useState<AiImportDraft[]>([]);
  const [isApplyingAiImport, setIsApplyingAiImport] = useState(false);

  const entryAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setViewMode('weekly');
      setDayToggle(
        shouldShowTomorrowTimetable(timetables, members, currentUser) ? 'tomorrow' : 'today'
      );
    }
    wasVisibleRef.current = visible;
  }, [visible, timetables, members, currentUser]);

  useEffect(() => {
    if (visible) {
      entryAnim.setValue(0);
      Animated.timing(entryAnim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
  }, [visible, entryAnim]);

  const activeTimetables = useMemo(
    () => timetables.filter((t) => !t.is_archived),
    [timetables]
  );
  const archivedTimetables = useMemo(
    () => timetables.filter((t) => t.is_archived),
    [timetables]
  );

  const visibleWeeklyList = useMemo(
    () => (showArchived ? timetables : activeTimetables),
    [showArchived, timetables, activeTimetables]
  );

  useEffect(() => {
    if (visibleWeeklyList.length === 0) {
      setSelectedTimetableId('');
      return;
    }
    if (!visibleWeeklyList.some((t) => t.id === selectedTimetableId)) {
      setSelectedTimetableId(visibleWeeklyList[0].id);
    }
  }, [visibleWeeklyList, selectedTimetableId]);

  const selectedTimetable = useMemo(
    () => visibleWeeklyList.find((t) => t.id === selectedTimetableId) || visibleWeeklyList[0] || null,
    [visibleWeeklyList, selectedTimetableId]
  );

  const canEditSelected = canEditTimetable(selectedTimetable, permCtx);
  const canDeleteSelected = canDeleteTimetable(selectedTimetable, permCtx);

  const handleExplicitClose = useCallback(() => {
    setEditorRequest(null);
    setPosterTimetable(null);
    setShowAiSourceSheet(false);
    setAiImportDrafts([]);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (
        !isCovered &&
        !editorRequest &&
        !posterTimetable &&
        !showAiSourceSheet &&
        aiImportDrafts.length === 0
      ) {
        handleExplicitClose();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [visible, isCovered, editorRequest, posterTimetable, showAiSourceSheet, aiImportDrafts.length, handleExplicitClose]);

  const targetDate = useMemo(
    () => getTargetDisplayDate(new Date(), dayToggle === 'tomorrow'),
    [dayToggle]
  );
  const targetDateYmd = useMemo(() => formatLocalYmd(targetDate), [targetDate]);
  const targetDayKey = useMemo(() => getTimetableDayKeyForDate(targetDate), [targetDate]);
  const todayDayKey = useMemo(() => getTimetableDayKeyForDate(new Date()), []);

  const overviewSummaries = useMemo(() => {
    const baseList =
      scopeFilter === 'mine' && currentUser?.id
        ? activeTimetables.filter((t) => t.member_id === currentUser.id)
        : activeTimetables;
    return baseList.map((tt) =>
      resolveDayScheduleSummary(tt, targetDate, members, currentUser?.id)
    );
  }, [activeTimetables, scopeFilter, currentUser?.id, targetDate, members]);

  const getMemberShortLabel = (memberId: string) => {
    const m = members.find((x) => x.id === memberId);
    if (!m) return '👤 成員';
    const avatar = (m.custom_avatar || m.avatar_url || '👤').trim();
    const name = (m.custom_name || m.display_name || '成員').replace(/\s*\(.*?\)\s*/g, '').trim();
    return `${avatar} ${name}`;
  };

  const openAiImportChooser = (target: LedgerTimetable | null) => {
    if (target && !canEditTimetable(target, permCtx)) {
      showAlert('僅供檢視', getTimetableReadOnlyReason(target, permCtx));
      return;
    }
    if (!isGeminiAIAvailable()) {
      showAlert('尚未啟用 AI 辨識', '目前環境未設定 Gemini API 金鑰或雲端代理服務。');
      return;
    }
    if (!ImagePickerModule) {
      showAlert('不支援選取圖片', '目前環境尚未啟用圖片選取功能，請改用手動點格子編輯。');
      return;
    }
    setAiTargetTimetable(target);
    setShowAiSourceSheet(true);
  };

  const runAiTimetableImport = async (source: 'camera' | 'library') => {
    setShowAiSourceSheet(false);
    if (!ImagePickerModule) return;

    try {
      if (source === 'camera') {
        if (!ImagePickerModule.launchCameraAsync || Platform.OS === 'web') {
          showAlert('提示', '網頁版或目前裝置不支援直接開啟相機，請改用「🖼️ 相簿選圖」挑選課表照片！');
          return;
        }
        const perm = await ImagePickerModule.requestCameraPermissionsAsync?.();
        if (perm && perm.status !== 'granted') {
          showAlert('需要相機權限', '請於系統設定允許相機存取權限後再試。');
          return;
        }
      }

      const pickerResult =
        source === 'camera'
          ? await ImagePickerModule.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 0.75,
              base64: true,
            })
          : await ImagePickerModule.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.75,
              base64: true,
            });

      if (pickerResult.canceled || !pickerResult.assets?.[0]) {
        return;
      }

      const extracted = await extractBase64FromAsset(pickerResult.assets[0]);
      if (!extracted) {
        showAlert('讀取圖片失敗', '無法讀取課表圖片內容，請改選清晰的圖片再試一次。');
        return;
      }

      setIsAiProcessing(true);
      const presetHint = aiTargetTimetable?.preset || 'junior_high';
      const outcome = await recognizeTimetablesWithGemini(
        extracted.base64,
        extracted.mimeType,
        presetHint,
        25000
      );
      setIsAiProcessing(false);

      if (outcome.timetables.length === 0) {
        const errInfo = getAiErrorAlertContent(outcome.errorCode);
        showAlert(errInfo.title, errInfo.message);
        return;
      }

      const fallbackMemberId = canManageOthers
        ? aiTargetTimetable?.member_id || currentUser?.id || members[0]?.id || ''
        : currentUser?.id || '';
      const drafts: AiImportDraft[] = outcome.timetables.map((res, idx) => {
        const isSingleTargeted = Boolean(aiTargetTimetable && outcome.timetables.length === 1);
        const matchedMemberId = canManageOthers
          ? isSingleTargeted && aiTargetTimetable
            ? aiTargetTimetable.member_id
            : matchMemberIdByHint(res.memberHint, members, fallbackMemberId)
          : fallbackMemberId;
        const existingForMember = canManageOthers
          ? isSingleTargeted
            ? aiTargetTimetable
            : activeTimetables.find((t) => t.member_id === matchedMemberId && t.mode === 'school') || null
          : isSingleTargeted && aiTargetTimetable && aiTargetTimetable.member_id === matchedMemberId
          ? aiTargetTimetable
          : activeTimetables.find((t) => t.member_id === matchedMemberId && t.mode === 'school') || null;
        return {
          id: `ai-draft-${idx}-${Date.now()}`,
          selected: true,
          result: res,
          memberId: matchedMemberId,
          title:
            (isSingleTargeted && aiTargetTimetable?.title) ||
            res.title ||
            (res.memberHint ? `${res.memberHint} 課表` : `AI 匯入課表 ${idx + 1}`),
          targetMode: isSingleTargeted && existingForMember ? 'merge' : 'create',
          targetTimetableId: existingForMember?.id,
        };
      });

      setAiImportDrafts(drafts);
    } catch (err: any) {
      setIsAiProcessing(false);
      showAlert('匯入失敗', err?.message || '課表圖片辨識發生異常');
    }
  };

  const handleConfirmAiImport = async () => {
    const selectedDrafts = aiImportDrafts.filter((d) => d.selected);
    if (selectedDrafts.length === 0) {
      showAlert('請至少勾選一份課表', '請選擇要匯入的課表項目再按確認。');
      return;
    }

    setIsApplyingAiImport(true);
    try {
      let lastSavedId = '';
      let importedCount = 0;
      let blockedCount = 0;
      for (let i = 0; i < selectedDrafts.length; i += 1) {
        const draft = selectedDrafts[i];
        const res = draft.result;
        const mergeTarget =
          draft.targetMode === 'merge' && draft.targetTimetableId
            ? timetables.find((t) => t.id === draft.targetTimetableId)
            : undefined;
        const targetMemberId = canManageOthers
          ? draft.memberId || currentUser?.id || members[0]?.id || ''
          : currentUser?.id || '';

        if (mergeTarget && !canEditTimetable(mergeTarget, permCtx)) {
          blockedCount += 1;
          continue;
        }
        if (!mergeTarget && !canManageOthers && targetMemberId !== currentUser?.id) {
          blockedCount += 1;
          continue;
        }
        if (!targetMemberId && !mergeTarget) {
          blockedCount += 1;
          continue;
        }

        const basePeriods = mergeTarget?.periods?.length
          ? mergeTarget.periods
          : buildPeriodsForPreset(res.preset === 'adult_schedule' ? 'junior_high' : res.preset);
        const mergedPeriods = (() => {
          if (!res.periods || res.periods.length === 0) return basePeriods;
          const aiByKey = new Map(res.periods.map((p) => [p.key, p]));
          const updatedExisting = basePeriods.map((p) => aiByKey.get(p.key) || p);
          const extraAi = res.periods.filter((p) => !basePeriods.some((b) => b.key === p.key));
          return [...updatedExisting, ...extraAi];
        })();

        if (mergeTarget) {
          const mergedGrid = mergeTimetableSchoolGrid(mergeTarget.school_grid, res.school_grid);

          const existingEventKeys = new Set(
            (mergeTarget.after_school_events || []).map(
              (ev) => `${ev.day}|${ev.startTime}|${ev.title}`
            )
          );
          const dedupedNewEvents = res.after_school_events.filter(
            (ev) => !existingEventKeys.has(`${ev.day}|${ev.startTime}|${ev.title}`)
          );

          const existingExamKeys = new Set(
            (mergeTarget.exam_countdowns || []).map((ex) => `${ex.date}|${ex.title}`)
          );
          const dedupedExams = (res.exam_countdowns || []).filter(
            (ex) => !existingExamKeys.has(`${ex.date}|${ex.title}`)
          );

          const mergedSubjectRules = mergeUniqueSubjectRules(
            mergeTarget.subject_rules || [],
            res.subject_rules || []
          );

          const updated = await upsertTimetable({
            ...mergeTarget,
            title: mergeTarget.title,
            mode: 'school',
            periods: mergedPeriods,
            school_grid: mergedGrid,
            after_school_events: [
              ...(mergeTarget.after_school_events || []),
              ...dedupedNewEvents,
            ],
            exam_countdowns: [...(mergeTarget.exam_countdowns || []), ...dedupedExams],
            subject_rules: mergedSubjectRules,
          });
          lastSavedId = updated.id;
          importedCount += 1;
        } else {
          const createdBase = createEmptyTimetable({
            ledgerId: currentLedger.id,
            memberId: targetMemberId,
            title: draft.title.trim() || res.title || 'AI 匯入課表',
            preset: res.preset === 'adult_schedule' ? 'junior_high' : res.preset,
            mode: 'school',
            sortOrder: timetables.length + i + 1,
          });
          const mergedSubjectRules = mergeUniqueSubjectRules(
            createdBase.subject_rules,
            res.subject_rules || []
          );
          const created = await upsertTimetable({
            ...createdBase,
            periods: mergedPeriods,
            school_grid: res.school_grid,
            after_school_events: res.after_school_events,
            subject_rules: mergedSubjectRules,
            exam_countdowns: res.exam_countdowns || [],
          });
          lastSavedId = created.id;
          importedCount += 1;
        }
      }

      setAiImportDrafts([]);
      if (importedCount === 0 && blockedCount > 0) {
        showAlert('權限不足', getTimetableReadOnlyReason(null, permCtx));
        return;
      }
      if (lastSavedId) {
        setSelectedTimetableId(lastSavedId);
      }
      setViewMode('weekly');
      showAlert(
        '📸 課表匯入成功',
        `已成功匯入 ${importedCount} 份課表${blockedCount > 0 ? `（已略過 ${blockedCount} 份無權限項目）` : ''}，您可直接在週課表中點格子微調或補充接送人！`
      );
    } catch (err: any) {
      showAlert('寫入課表失敗', err?.message || '儲存課表資料時發生異常');
    } finally {
      setIsApplyingAiImport(false);
    }
  };

  if (!visible) return null;

  return (
    <Animated.View style={[styles.fullscreenOverlayRoot, { opacity: entryAnim }]}>
      <View style={styles.overlay}>
        <Animated.View style={styles.modalCard}>
          {/* ==================== 頂部標題列 ==================== */}
          <View style={styles.header}>
            <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
              <Text
                style={styles.title}
                maxFontSizeMultiplier={1.1}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                📅 課表與固定日程管理
              </Text>
              <Text style={styles.subtitle} maxFontSizeMultiplier={1.06} numberOfLines={1}>
                建立編輯學校課表、AI 拍照匯入與大人每週排程
              </Text>
            </View>
            <View style={styles.headerActions}>
              <TouchableOpacity
                style={styles.addHeaderBtn}
                onPress={() =>
                  setEditorRequest({
                    kind: 'timetable',
                    defaultMemberId: currentUser?.id || members[0]?.id,
                  })
                }
                activeOpacity={0.75}
              >
                <Text style={styles.addHeaderBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                  ＋ 新增
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleExplicitClose}
                style={styles.closeBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.closeText} maxFontSizeMultiplier={1.15}>
                  ✕
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* ==================== 主視圖切換列 ==================== */}
          <View style={styles.mainSwitchRow}>
            <TouchableOpacity
              style={[styles.mainSwitchBtn, viewMode === 'overview' && styles.mainSwitchBtnActive]}
              onPress={() => setViewMode('overview')}
              activeOpacity={0.75}
            >
              <Text
                style={[
                  styles.mainSwitchText,
                  viewMode === 'overview' && styles.mainSwitchTextActive,
                ]}
                maxFontSizeMultiplier={1.06}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                📅 今日／明日總覽
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.mainSwitchBtn, viewMode === 'weekly' && styles.mainSwitchBtnActive]}
              onPress={() => setViewMode('weekly')}
              activeOpacity={0.75}
            >
              <Text
                style={[
                  styles.mainSwitchText,
                  viewMode === 'weekly' && styles.mainSwitchTextActive,
                ]}
                maxFontSizeMultiplier={1.06}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                🗓️ 週課表網格
              </Text>
            </TouchableOpacity>
          </View>

          {/* ==================== 視圖 1：今日／明日全家總覽 ==================== */}
          {viewMode === 'overview' ? (
            <View style={{ flex: 1 }}>
              <View style={styles.toolbarRow}>
                <View style={styles.segmentGroup}>
                  <TouchableOpacity
                    style={[styles.segmentBtn, dayToggle === 'today' && styles.segmentBtnActive]}
                    onPress={() => setDayToggle('today')}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        dayToggle === 'today' && styles.segmentTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      今天
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.segmentBtn, dayToggle === 'tomorrow' && styles.segmentBtnActive]}
                    onPress={() => setDayToggle('tomorrow')}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        dayToggle === 'tomorrow' && styles.segmentTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      明天
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.dateBadgeText} maxFontSizeMultiplier={1.08}>
                  {targetDateYmd.slice(5)} ({TIMETABLE_DAY_LABELS[targetDayKey]})
                </Text>

                <View style={styles.segmentGroup}>
                  <TouchableOpacity
                    style={[styles.segmentBtn, scopeFilter === 'all' && styles.segmentBtnActive]}
                    onPress={() => setScopeFilter('all')}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        scopeFilter === 'all' && styles.segmentTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      全家
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.segmentBtn, scopeFilter === 'mine' && styles.segmentBtnActive]}
                    onPress={() => setScopeFilter('mine')}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        scopeFilter === 'mine' && styles.segmentTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      我的
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              <ScrollView style={styles.scrollArea} showsVerticalScrollIndicator={false}>
                {overviewSummaries.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyIcon}>🎒</Text>
                    <Text style={styles.emptyTitle} maxFontSizeMultiplier={1.15}>
                      尚未建立家庭課表
                    </Text>
                    <Text style={styles.emptyDesc} maxFontSizeMultiplier={1.12}>
                      拍一張學校課表照片讓 AI 10 秒自動建表，或手動替孩子與自己排入補習、接送與運動課程！
                    </Text>
                    <View style={styles.emptyActionsRow}>
                      <TouchableOpacity
                        style={styles.emptyPrimaryBtn}
                        onPress={() => openAiImportChooser(null)}
                      >
                        <Text style={styles.emptyPrimaryBtnText} maxFontSizeMultiplier={1.1}>
                          📸 拍照 AI 建表
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.emptySecondaryBtn}
                        onPress={() =>
                          setEditorRequest({
                            kind: 'timetable',
                            defaultMemberId: currentUser?.id || members[0]?.id,
                          })
                        }
                      >
                        <Text style={styles.emptySecondaryBtnText} maxFontSizeMultiplier={1.1}>
                          ✏️ 手動新增
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  overviewSummaries.map((sum) => {
                    const isSchoolExpanded = Boolean(expandedSchoolCardIds[sum.timetable.id]);
                    const hasDinnerEvent = sum.events.some((e) => e.needsDinnerFee);
                    return (
                      <View key={sum.timetable.id} style={styles.memberCard}>
                        {/* 卡片頭部 */}
                        <View style={styles.memberCardHeader}>
                          <View style={styles.memberTitleLeft}>
                            <Text style={styles.memberAvatar}>{sum.memberAvatar}</Text>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={styles.memberName} maxFontSizeMultiplier={1.15}>
                                {sum.memberName.replace(/\s*\(.*?\)\s*/g, '')}
                              </Text>
                              <Text
                                style={styles.timetableSubTitle}
                                maxFontSizeMultiplier={1.08}
                              >
                                {sum.timetable.title}
                              </Text>
                            </View>
                          </View>

                          {sum.nearestExam && (
                            <View style={styles.examBadge}>
                              <Text style={styles.examBadgeText} maxFontSizeMultiplier={1.05}>
                                🎯 {sum.nearestExam.title}{' '}
                                {sum.nearestExam.daysRemaining === 0
                                  ? '就是今天'
                                  : `${sum.nearestExam.daysRemaining} 天`}
                              </Text>
                            </View>
                          )}
                        </View>

                        {/* 放學時間 ＋ 服裝必帶膠囊列 */}
                        <View style={styles.statusPillRow}>
                          {sum.timetable.mode === 'school' ? (
                            sum.dismissalInfo.time ? (
                              <View style={styles.dismissalPill}>
                                <Text style={styles.dismissalPillText} maxFontSizeMultiplier={1.08}>
                                  🕔 {sum.dismissalInfo.time} 放學
                                  {sum.dismissalInfo.label ? ` · ${sum.dismissalInfo.label}` : ''}
                                </Text>
                              </View>
                            ) : (
                              <View style={styles.neutralPill}>
                                <Text style={styles.neutralPillText} maxFontSizeMultiplier={1.08}>
                                  🌿 {sum.dayLabel}無學校正課
                                </Text>
                              </View>
                            )
                          ) : (
                            <View style={styles.neutralPill}>
                              <Text style={styles.neutralPillText} maxFontSizeMultiplier={1.08}>
                                🗓️ {sum.dayLabel} {sum.events.length} 項排程
                              </Text>
                            </View>
                          )}

                          {sum.bringReminders.map((badge) => (
                            <View key={badge} style={styles.bringPill}>
                              <Text style={styles.bringPillText} maxFontSizeMultiplier={1.08}>
                                {badge}
                              </Text>
                            </View>
                          ))}
                        </View>

                        {/* 學校當日節次摘錄（學校模式） */}
                        {sum.timetable.mode === 'school' && sum.schoolClasses.length > 0 && (
                          <TouchableOpacity
                            style={styles.schoolStripBox}
                            activeOpacity={0.75}
                            onPress={() =>
                              setExpandedSchoolCardIds((prev) => ({
                                ...prev,
                                [sum.timetable.id]: !prev[sum.timetable.id],
                              }))
                            }
                          >
                            <View style={styles.schoolStripHeader}>
                              <Text style={styles.schoolStripTitle} maxFontSizeMultiplier={1.08}>
                                📚 今日課程 ({sum.schoolClasses.length} 節)
                              </Text>
                              <Text style={styles.schoolStripToggle} maxFontSizeMultiplier={1.05}>
                                {isSchoolExpanded ? '收合 ▲' : '展開明細 ▼'}
                              </Text>
                            </View>
                            {isSchoolExpanded ? (
                              <View style={styles.schoolDetailGrid}>
                                {sum.schoolClasses.map((sc) => {
                                  const metaText = [sc.cell.teacher, sc.cell.room]
                                    .filter(Boolean)
                                    .join(' · ');
                                  return (
                                    <View key={sc.periodKey} style={styles.schoolDetailChip}>
                                      <Text style={styles.schoolDetailPeriod} maxFontSizeMultiplier={1.05}>
                                        {sc.periodLabel}
                                      </Text>
                                      <Text style={styles.schoolDetailSubject} maxFontSizeMultiplier={1.1}>
                                        {sc.cell.subject}
                                      </Text>
                                      {metaText ? (
                                        <Text style={styles.schoolDetailMeta} maxFontSizeMultiplier={1.0}>
                                          ({metaText})
                                        </Text>
                                      ) : null}
                                    </View>
                                  );
                                })}
                              </View>
                            ) : (
                              <Text style={styles.schoolCompactText} maxFontSizeMultiplier={1.1} numberOfLines={2}>
                                {sum.schoolClasses
                                  .map((sc) => `${sc.periodKey === 'early' ? '早' : sc.periodKey}:${sc.cell.subject}`)
                                  .join(' · ')}
                              </Text>
                            )}
                          </TouchableOpacity>
                        )}

                        {/* 放學後／純時段排程時間軸 */}
                        {sum.events.length > 0 ? (
                          <View style={styles.timelineSection}>
                            {sum.events.map((ev) => (
                              <TouchableOpacity
                                key={ev.id}
                                style={[
                                  styles.eventRow,
                                  ev.isPickupByCurrentUser && styles.eventRowMyPickup,
                                ]}
                                activeOpacity={0.75}
                                onPress={() => {
                                  if (!canEditTimetable(sum.timetable, permCtx)) {
                                    showAlert('僅供檢視', getTimetableReadOnlyReason(sum.timetable, permCtx));
                                    return;
                                  }
                                  setEditorRequest({
                                    kind: 'event',
                                    timetable: sum.timetable,
                                    event: ev,
                                  });
                                }}
                              >
                                <View style={styles.eventTimeCol}>
                                  <Text style={styles.eventTimeText} maxFontSizeMultiplier={1.08}>
                                    {ev.startTime}
                                  </Text>
                                  {ev.endTime ? (
                                    <Text style={styles.eventEndTimeText} maxFontSizeMultiplier={1.05}>
                                      ~{ev.endTime}
                                    </Text>
                                  ) : null}
                                </View>

                                <View style={styles.eventBodyCol}>
                                  <Text style={styles.eventTitleText} maxFontSizeMultiplier={1.12}>
                                    {ev.title}
                                  </Text>
                                  {(ev.location || ev.pickupDisplayText) ? (
                                    <View style={styles.eventMetaWrap}>
                                      {ev.location ? (
                                        <Text style={styles.eventLocText} maxFontSizeMultiplier={1.08}>
                                          📍 {ev.location}
                                        </Text>
                                      ) : null}
                                      {ev.pickupDisplayText ? (
                                        <View
                                          style={[
                                            styles.pickupBadge,
                                            ev.isPickupByCurrentUser && styles.pickupBadgeHighlight,
                                          ]}
                                        >
                                          <Text
                                            style={[
                                              styles.pickupBadgeText,
                                              ev.isPickupByCurrentUser && styles.pickupBadgeTextHighlight,
                                            ]}
                                            maxFontSizeMultiplier={1.08}
                                          >
                                            {ev.pickupDisplayText}
                                            {ev.isOverriddenPickup ? ' (臨調)' : ''}
                                          </Text>
                                        </View>
                                      ) : null}
                                    </View>
                                  ) : null}
                                </View>
                              </TouchableOpacity>
                            ))}
                          </View>
                        ) : (
                          sum.timetable.mode === 'schedule' && (
                            <Text style={styles.noEventHint} maxFontSizeMultiplier={1.08}>
                              {sum.dayLabel}暫無排定運動或進修課程
                            </Text>
                          )
                        )}

                        {/* 單日臨時異動列表 */}
                        {sum.dayOverrides.length > 0 && (
                          <View style={styles.overrideList}>
                            {sum.dayOverrides.map((ov) => (
                              <TouchableOpacity
                                key={ov.id}
                                style={styles.overrideBanner}
                                onPress={() =>
                                  setEditorRequest({
                                    kind: 'override',
                                    timetable: sum.timetable,
                                    dateYmd: targetDateYmd,
                                    override: ov,
                                  })
                                }
                              >
                                <Text style={styles.overrideText} maxFontSizeMultiplier={1.1}>
                                  📌 臨時異動：{ov.note}
                                  {ov.dismissalTimeOverride ? `（放學改 ${ov.dismissalTimeOverride}）` : ''}
                                </Text>
                                <TouchableOpacity
                                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                  onPress={() => removeDayOverride(sum.timetable.id, ov.id)}
                                >
                                  <Text style={styles.overrideDeleteText}>✕</Text>
                                </TouchableOpacity>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}

                        {/* 卡片底部快捷動作列 */}
                        <View style={styles.cardActionRow}>
                          <TouchableOpacity
                            style={styles.cardActionChip}
                            onPress={() =>
                              setEditorRequest({
                                kind: 'override',
                                timetable: sum.timetable,
                                dateYmd: targetDateYmd,
                              })
                            }
                          >
                            <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.06}>
                              📌 記異動
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={styles.cardActionChip}
                            onPress={() => {
                              setSelectedTimetableId(sum.timetable.id);
                              setViewMode('weekly');
                            }}
                          >
                            <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.06}>
                              🗓️ 週課表
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={styles.cardActionChip}
                            onPress={() => setPosterTimetable(sum.timetable)}
                          >
                            <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.06}>
                              🖼️ 一頁課表
                            </Text>
                          </TouchableOpacity>

                          {onQuickAddExpense && (
                            <TouchableOpacity
                              style={styles.cardActionChip}
                              onPress={() => {
                                const shortName = sum.memberName.replace(/\s*\(.*?\)\s*/g, '');
                                handleExplicitClose();
                                onQuickAddExpense({
                                  payerId: sum.timetable.member_id,
                                  note: hasDinnerEvent
                                    ? `${shortName} 課後晚餐／便當`
                                    : `${shortName} 學校／課程支出`,
                                  merchant: sum.events[0]?.location || '學校／補習班',
                                });
                              }}
                            >
                              <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.06}>
                                {hasDinnerEvent ? '🍱 記餐費' : '💸 記支出'}
                              </Text>
                            </TouchableOpacity>
                          )}

                          {onQuickAddMemo && (
                            <TouchableOpacity
                              style={styles.cardActionChip}
                              onPress={() => {
                                const shortName = sum.memberName.replace(/\s*\(.*?\)\s*/g, '');
                                const itemsHint =
                                  sum.bringReminders.length > 0
                                    ? sum.bringReminders.join('、')
                                    : '文具／教材';
                                handleExplicitClose();
                                onQuickAddMemo({
                                  payerId: sum.timetable.member_id,
                                  note: `[🎒 學校親子] ${shortName} 準備：${itemsHint}`,
                                });
                              }}
                            >
                              <Text style={styles.cardActionChipText} maxFontSizeMultiplier={1.06}>
                                📋 轉待辦
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          ) : (
            /* ==================== 視圖 2：週課表網格 ==================== */
            <View style={{ flex: 1 }}>
              {/* 課表成員切換膠囊列 */}
              <View style={styles.weeklySwitcherWrap}>
                <HorizontalScrollView
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.weeklySwitcherContent}
                >
                  {visibleWeeklyList.map((tt) => {
                    const active = selectedTimetable?.id === tt.id;
                    return (
                      <TouchableOpacity
                        key={tt.id}
                        style={[styles.ttPill, active && styles.ttPillActive]}
                        onPress={() => setSelectedTimetableId(tt.id)}
                      >
                        <Text
                          style={[styles.ttPillText, active && styles.ttPillTextActive]}
                          maxFontSizeMultiplier={1.08}
                        >
                          {getMemberShortLabel(tt.member_id)} · {tt.title}
                          {tt.is_archived ? ' (已封存)' : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                  {archivedTimetables.length > 0 && (
                    <TouchableOpacity
                      style={[styles.ttPill, showArchived && styles.ttPillActive]}
                      onPress={() => setShowArchived((prev) => !prev)}
                    >
                      <Text
                        style={[styles.ttPillText, showArchived && styles.ttPillTextActive]}
                        maxFontSizeMultiplier={1.08}
                      >
                        📦 已封存 ({archivedTimetables.length})
                      </Text>
                    </TouchableOpacity>
                  )}
                </HorizontalScrollView>
              </View>

              {!selectedTimetable ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyIcon}>🗓️</Text>
                  <Text style={styles.emptyTitle}>尚未建立週課表</Text>
                  <Text style={styles.emptyDesc}>
                    點右上角「＋ 新增」或使用 AI 拍照辨識快速建立。
                  </Text>
                </View>
              ) : (
                <ScrollView style={styles.scrollArea} showsVerticalScrollIndicator={false}>
                  {/* 課表工具列 / 唯讀提示 */}
                  {canEditSelected ? (
                    <View style={styles.weeklyToolsRow}>
                      <TouchableOpacity
                        style={styles.toolPrimaryChip}
                        onPress={() => openAiImportChooser(selectedTimetable)}
                      >
                        <Text style={styles.toolPrimaryChipText} maxFontSizeMultiplier={1.08}>
                          📸 AI 拍照匯入
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.toolAccentChip}
                        onPress={() => setPosterTimetable(selectedTimetable)}
                      >
                        <Text style={styles.toolAccentChipText} maxFontSizeMultiplier={1.08}>
                          🖼️ 一頁課表
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.toolChip}
                        onPress={() =>
                          setEditorRequest({ kind: 'timetable', timetable: selectedTimetable })
                        }
                      >
                        <Text style={styles.toolChipText} maxFontSizeMultiplier={1.08}>
                          ⚙️ 設定
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.toolChip}
                        onPress={() =>
                          setEditorRequest({ kind: 'clone', timetable: selectedTimetable })
                        }
                      >
                        <Text style={styles.toolChipText} maxFontSizeMultiplier={1.08}>
                          📋 複製新學期
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.toolChip}
                        onPress={() =>
                          toggleArchiveTimetable(selectedTimetable.id, !selectedTimetable.is_archived)
                        }
                      >
                        <Text style={styles.toolChipText} maxFontSizeMultiplier={1.08}>
                          {selectedTimetable.is_archived ? '♻️ 恢復啟用' : '📦 封存'}
                        </Text>
                      </TouchableOpacity>
                      {canDeleteSelected && (
                        <TouchableOpacity
                          style={styles.toolDangerChip}
                          onPress={() => {
                            showConfirm(
                              '刪除課表',
                              `確定要永久刪除「${selectedTimetable.title}」嗎？`,
                              async () => {
                                await deleteTimetable(selectedTimetable.id);
                              }
                            );
                          }}
                        >
                          <Text style={styles.toolDangerChipText} maxFontSizeMultiplier={1.08}>
                            🗑️ 刪除
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : (
                    <View style={styles.readOnlyBannerWrap}>
                      <View style={styles.readOnlyBanner}>
                        <Text style={styles.readOnlyBannerText} maxFontSizeMultiplier={1.08}>
                          {getTimetableReadOnlyReason(selectedTimetable, permCtx)}
                        </Text>
                      </View>
                      <View style={styles.weeklyToolsRow}>
                        <TouchableOpacity
                          style={styles.toolAccentChip}
                          onPress={() => setPosterTimetable(selectedTimetable)}
                        >
                          <Text style={styles.toolAccentChipText} maxFontSizeMultiplier={1.08}>
                            🖼️ 一頁課表（可截圖備忘）
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {selectedTimetable.mode === 'school' ? (
                    <>
                      {/* 學校週課表彩色格子 */}
                      <Text style={styles.sectionHint} maxFontSizeMultiplier={1.08}>
                        {canEditSelected
                          ? `💡 點左側節次可改上／下課時間、點格子可改科目或老師（左右滑動看週一～${getDisplayDayKeysForTimetable(selectedTimetable).length > 5 ? '週日' : '週五'}）`
                          : `👁️ 僅供檢視（左右滑動看週一～${getDisplayDayKeysForTimetable(selectedTimetable).length > 5 ? '週日' : '週五'}）`}
                      </Text>
                      <HorizontalScrollView showsHorizontalScrollIndicator style={styles.gridScrollBox}>
                        <View>
                          {/* 表頭 */}
                          <View style={styles.gridRow}>
                            <TouchableOpacity
                              style={[styles.periodHeaderCell, styles.gridHeaderCell]}
                              activeOpacity={0.7}
                              disabled={!canEditSelected}
                              onPress={() =>
                                setEditorRequest({
                                  kind: 'periods',
                                  timetable: selectedTimetable,
                                })
                              }
                            >
                              <Text style={styles.gridHeaderText} maxFontSizeMultiplier={1.05}>
                                {canEditSelected ? '節次 ✎' : '節次'}
                              </Text>
                            </TouchableOpacity>
                            {getDisplayDayKeysForTimetable(selectedTimetable).map((dayKey) => {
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
                          {(selectedTimetable.periods || []).map((period) => (
                            <View key={period.key} style={styles.gridRow}>
                              <TouchableOpacity
                                style={styles.periodHeaderCell}
                                activeOpacity={0.7}
                                disabled={!canEditSelected}
                                onPress={() =>
                                  setEditorRequest({
                                    kind: 'periods',
                                    timetable: selectedTimetable,
                                    focusPeriodKey: period.key,
                                  })
                                }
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
                              {getDisplayDayKeysForTimetable(selectedTimetable).map((dayKey) => {
                                const cell = selectedTimetable.school_grid?.[dayKey]?.[period.key];
                                const isToday = dayKey === todayDayKey;
                                const subMeta = [cell?.teacher, cell?.room].filter(Boolean).join(' · ');
                                return (
                                  <TouchableOpacity
                                    key={`${dayKey}-${period.key}`}
                                    style={[
                                      styles.subjectCell,
                                      isToday && styles.subjectCellToday,
                                      cell?.subject && styles.subjectCellFilled,
                                    ]}
                                    activeOpacity={0.7}
                                    disabled={!canEditSelected}
                                    onPress={() =>
                                      setEditorRequest({
                                        kind: 'cell',
                                        timetable: selectedTimetable,
                                        day: dayKey,
                                        period,
                                      })
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.subjectCellText,
                                        !cell?.subject && styles.subjectCellEmptyText,
                                      ]}
                                      maxFontSizeMultiplier={1.08}
                                      numberOfLines={2}
                                    >
                                      {cell?.subject || (canEditSelected ? '+' : '—')}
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
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          ))}
                        </View>
                      </HorizontalScrollView>

                      {/* 放學後補習與週末行程 */}
                      <View style={styles.sectionBlock}>
                        <View style={styles.sectionHeaderRow}>
                          <Text style={styles.sectionTitle} maxFontSizeMultiplier={1.12}>
                            🌙 放學後與週末行程 ({selectedTimetable.after_school_events.length})
                          </Text>
                          {canEditSelected && (
                            <TouchableOpacity
                              style={styles.sectionAddBtn}
                              onPress={() =>
                                setEditorRequest({
                                  kind: 'event',
                                  timetable: selectedTimetable,
                                  defaultDay: 'mon',
                                })
                              }
                            >
                              <Text style={styles.sectionAddBtnText} maxFontSizeMultiplier={1.08}>
                                ＋ 新增行程
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>

                        {selectedTimetable.after_school_events.length === 0 ? (
                          <Text style={styles.noEventHint}>
                            {canEditSelected
                              ? '尚未安排放學後補習班、晚自習或才藝接送，點擊「＋ 新增行程」即可建立。'
                              : '尚未安排放學後補習班、晚自習或才藝接送。'}
                          </Text>
                        ) : (
                          TIMETABLE_DAY_KEYS.map((dayKey) => {
                            const dayEvs = (selectedTimetable.after_school_events || [])
                              .filter((ev) => ev.day === dayKey)
                              .sort((a, b) => a.startTime.localeCompare(b.startTime));
                            if (dayEvs.length === 0) return null;
                            return (
                              <View key={dayKey} style={styles.weeklyDayGroup}>
                                <Text style={styles.weeklyDayLabel} maxFontSizeMultiplier={1.08}>
                                  {TIMETABLE_DAY_LABELS[dayKey]}
                                </Text>
                                {dayEvs.map((ev) => (
                                  <TouchableOpacity
                                    key={ev.id}
                                    style={styles.weeklyEventRow}
                                    disabled={!canEditSelected}
                                    onPress={() =>
                                      setEditorRequest({
                                        kind: 'event',
                                        timetable: selectedTimetable,
                                        event: ev,
                                      })
                                    }
                                  >
                                    <Text style={styles.weeklyEventTime} maxFontSizeMultiplier={1.08}>
                                      {ev.startTime}
                                      {ev.endTime ? `~${ev.endTime}` : ''}
                                    </Text>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                      <Text style={styles.weeklyEventTitle} maxFontSizeMultiplier={1.1}>
                                        {ev.title}
                                        {ev.location ? ` · ${ev.location}` : ''}
                                      </Text>
                                    </View>
                                    <Text style={styles.weeklyEventPickup} maxFontSizeMultiplier={1.05}>
                                      {ev.pickupMode === 'member' && ev.pickupMemberId
                                        ? `🚗 ${getMemberShortLabel(ev.pickupMemberId)}`
                                        : ev.pickupMode === 'self'
                                        ? '🚌 自返'
                                        : ''}
                                    </Text>
                                  </TouchableOpacity>
                                ))}
                              </View>
                            );
                          })
                        )}
                      </View>
                    </>
                  ) : (
                    /* 純時段模式（爸媽運動／進修或寒暑假） */
                    <View style={styles.sectionBlock}>
                      <View style={styles.sectionHeaderRow}>
                        <Text style={styles.sectionTitle} maxFontSizeMultiplier={1.12}>
                          🗓️ 每週固定時段排程 ({selectedTimetable.after_school_events.length})
                        </Text>
                        {canEditSelected && (
                          <TouchableOpacity
                            style={styles.sectionAddBtn}
                            onPress={() =>
                              setEditorRequest({
                                kind: 'event',
                                timetable: selectedTimetable,
                                defaultDay: 'tue',
                              })
                            }
                          >
                            <Text style={styles.sectionAddBtnText} maxFontSizeMultiplier={1.08}>
                              ＋ 新增時段
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>

                      {TIMETABLE_DAY_KEYS.map((dayKey) => {
                        const dayEvs = (selectedTimetable.after_school_events || [])
                          .filter((ev) => ev.day === dayKey)
                          .sort((a, b) => a.startTime.localeCompare(b.startTime));
                        return (
                          <View key={dayKey} style={styles.scheduleDayCard}>
                            <View style={styles.scheduleDayHeader}>
                              <Text
                                style={[
                                  styles.scheduleDayTitle,
                                  dayKey === todayDayKey && { color: colors.brand.primaryText },
                                ]}
                              >
                                {TIMETABLE_DAY_LABELS[dayKey]}
                                {dayKey === todayDayKey ? ' (今天)' : ''}
                              </Text>
                              {canEditSelected && (
                                <TouchableOpacity
                                  onPress={() =>
                                    setEditorRequest({
                                      kind: 'event',
                                      timetable: selectedTimetable,
                                      defaultDay: dayKey,
                                    })
                                  }
                                >
                                  <Text style={styles.scheduleDayAddText}>＋ 加入</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                            {dayEvs.length === 0 ? (
                              <Text style={styles.scheduleDayEmpty}>無排程</Text>
                            ) : (
                              dayEvs.map((ev) => (
                                <TouchableOpacity
                                  key={ev.id}
                                  style={styles.weeklyEventRow}
                                  disabled={!canEditSelected}
                                  onPress={() =>
                                    setEditorRequest({
                                      kind: 'event',
                                      timetable: selectedTimetable,
                                      event: ev,
                                    })
                                  }
                                >
                                  <Text style={styles.weeklyEventTime}>
                                    {ev.startTime}
                                    {ev.endTime ? `~${ev.endTime}` : ''}
                                  </Text>
                                  <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text style={styles.weeklyEventTitle}>
                                      {ev.title}
                                      {ev.location ? ` · ${ev.location}` : ''}
                                    </Text>
                                    {ev.bringItems && ev.bringItems.length > 0 && (
                                      <Text style={styles.weeklyEventSub}>
                                        🎒 {ev.bringItems.join('、')}
                                      </Text>
                                    )}
                                  </View>
                                </TouchableOpacity>
                              ))
                            )}
                          </View>
                        );
                      })}
                    </View>
                  )}
                </ScrollView>
              )}
            </View>
          )}
        </Animated.View>
      </View>

      {/* AI 圖片來源選擇 Sheet */}
      <Modal
        visible={showAiSourceSheet}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAiSourceSheet(false)}
      >
        <View style={styles.aiSheetOverlay}>
          <View style={styles.aiSheetCard}>
            <Text style={styles.aiSheetTitle}>📸 AI 課表圖片辨識</Text>
            <Text style={styles.aiSheetDesc}>
              拍攝紙本課表或挑選班群／Excel 合併課表圖片，AI 會自動整理星期、科目與補習時段（支援單張多人合併課表一次拆出多份）。
            </Text>
            <TouchableOpacity
              style={styles.aiSheetPrimaryBtn}
              onPress={() => runAiTimetableImport('library')}
            >
              <Text style={styles.aiSheetPrimaryBtnText}>🖼️ 從相簿挑選課表圖片</Text>
            </TouchableOpacity>
            {Platform.OS !== 'web' && (
              <TouchableOpacity
                style={styles.aiSheetSecondaryBtn}
                onPress={() => runAiTimetableImport('camera')}
              >
                <Text style={styles.aiSheetSecondaryBtnText}>📷 立即開啟相機拍照</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.aiSheetCancelBtn}
              onPress={() => setShowAiSourceSheet(false)}
            >
              <Text style={styles.aiSheetCancelBtnText}>取消</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* AI 辨識 Loading 遮罩 */}
      <Modal visible={isAiProcessing} transparent animationType="fade">
        <View style={styles.aiSheetOverlay}>
          <View style={styles.aiLoadingBox}>
            <ActivityIndicator size="large" color={colors.brand.primary} />
            <Text style={styles.aiLoadingTitle}>🤖 AI 正在辨識課表格子...</Text>
            <Text style={styles.aiLoadingDesc}>請稍候 5~18 秒，自動解析星期、科目與課後補習</Text>
          </View>
        </View>
      </Modal>

      {/* AI 課表辨識結果預覽與成員對應彈窗（支援多人合併課表一次匯入） */}
      <Modal
        visible={aiImportDrafts.length > 0}
        transparent
        animationType="fade"
        onRequestClose={() => !isApplyingAiImport && setAiImportDrafts([])}
      >
        <View style={styles.aiSheetOverlay}>
          <View style={styles.aiPreviewCard}>
            <Text style={styles.aiSheetTitle}>📸 AI 課表辨識完成</Text>
            <Text style={styles.aiSheetDesc}>
              {aiImportDrafts.length > 1
                ? `一次偵測到 ${aiImportDrafts.length} 份並排課表！請確認各自歸屬的家庭成員後一鍵匯入。`
                : '請確認課表名稱與歸屬成員後匯入：'}
            </Text>

            <ScrollView
              style={styles.aiPreviewScroll}
              contentContainerStyle={{ gap: 10 }}
              showsVerticalScrollIndicator={false}
            >
              {aiImportDrafts.map((draft) => {
                const memberSchoolList = activeTimetables.filter(
                  (t) => t.member_id === draft.memberId && t.mode === 'school'
                );
                const mergeCandidates = canManageOthers
                  ? memberSchoolList.length > 0
                    ? memberSchoolList
                    : activeTimetables.filter((t) => t.mode === 'school')
                  : activeTimetables.filter(
                      (t) => t.member_id === currentUser?.id && t.mode === 'school'
                    );
                const effectiveMergeTargetId =
                  draft.targetTimetableId && mergeCandidates.some((t) => t.id === draft.targetTimetableId)
                    ? draft.targetTimetableId
                    : mergeCandidates[0]?.id;
                return (
                  <View
                    key={draft.id}
                    style={[
                      styles.aiDraftCard,
                      !draft.selected && styles.aiDraftCardUnselected,
                    ]}
                  >
                    <TouchableOpacity
                      style={styles.aiDraftHeader}
                      activeOpacity={0.75}
                      onPress={() =>
                        setAiImportDrafts((prev) =>
                          prev.map((x) =>
                            x.id === draft.id ? { ...x, selected: !x.selected } : x
                          )
                        )
                      }
                    >
                      <Text style={styles.aiDraftCheckbox}>
                        {draft.selected ? '☑️' : '⬜'}
                      </Text>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.aiDraftTitle} numberOfLines={1}>
                          {draft.title}
                        </Text>
                        <Text style={styles.aiDraftMeta}>
                          {draft.result.recognizedClassCount} 堂正課
                          {draft.result.recognizedEventCount > 0
                            ? ` · ${draft.result.recognizedEventCount} 項補習/課後`
                            : ''}
                          {(draft.result.recognizedExamCount || 0) > 0
                            ? ` · ${draft.result.recognizedExamCount} 筆考試日期`
                            : ''}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {draft.selected && (
                      <>
                        <Text style={styles.aiDraftLabel}>歸屬成員：</Text>
                        <View style={styles.aiMemberChipsRow}>
                          {(canManageOthers
                            ? members
                            : members.filter((m) => m.id === (currentUser?.id || draft.memberId))
                          ).map((m) => {
                            const isActive = m.id === draft.memberId;
                            return (
                              <TouchableOpacity
                                key={m.id}
                                style={[
                                  styles.aiMemberChip,
                                  isActive && styles.aiMemberChipActive,
                                ]}
                                disabled={!canManageOthers}
                                onPress={() =>
                                  setAiImportDrafts((prev) =>
                                    prev.map((x) => {
                                      if (x.id !== draft.id) return x;
                                      const targetMatch = activeTimetables.find(
                                        (t) => t.member_id === m.id && t.mode === 'school'
                                      );
                                      return {
                                        ...x,
                                        memberId: m.id,
                                        targetTimetableId: targetMatch?.id,
                                        targetMode:
                                          x.targetMode === 'merge' && targetMatch ? 'merge' : 'create',
                                      };
                                    })
                                  )
                                }
                              >
                                <Text
                                  style={[
                                    styles.aiMemberChipText,
                                    isActive && styles.aiMemberChipTextActive,
                                  ]}
                                >
                                  {getMemberShortLabel(m.id)}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                        {!canManageOthers && (
                          <Text style={styles.aiDraftMeta}>
                            🔒 僅管理員模式可分配給其他家庭成員
                          </Text>
                        )}

                        {effectiveMergeTargetId && (
                          <>
                            <View style={styles.aiModeSwitchRow}>
                              <TouchableOpacity
                                style={[
                                  styles.aiModeBtn,
                                  draft.targetMode === 'create' && styles.aiModeBtnActive,
                                ]}
                                onPress={() =>
                                  setAiImportDrafts((prev) =>
                                    prev.map((x) =>
                                      x.id === draft.id ? { ...x, targetMode: 'create' } : x
                                    )
                                  )
                                }
                              >
                                <Text
                                  style={[
                                    styles.aiModeBtnText,
                                    draft.targetMode === 'create' && styles.aiModeBtnTextActive,
                                  ]}
                                >
                                  ✨ 建立新課表
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[
                                  styles.aiModeBtn,
                                  draft.targetMode === 'merge' && styles.aiModeBtnActive,
                                ]}
                                onPress={() =>
                                  setAiImportDrafts((prev) =>
                                    prev.map((x) =>
                                      x.id === draft.id
                                        ? {
                                            ...x,
                                            targetMode: 'merge',
                                            targetTimetableId: effectiveMergeTargetId,
                                          }
                                        : x
                                    )
                                  )
                                }
                              >
                                <Text
                                  style={[
                                    styles.aiModeBtnText,
                                    draft.targetMode === 'merge' && styles.aiModeBtnTextActive,
                                  ]}
                                >
                                  🔄 合併補齊既有課表
                                </Text>
                              </TouchableOpacity>
                            </View>

                            {draft.targetMode === 'merge' && mergeCandidates.length > 0 && (
                              <View style={{ gap: 4 }}>
                                <Text style={styles.aiDraftLabel}>合併至目標課表（將自動補齊老師與教室並保留原標題與第8節）：</Text>
                                <View style={styles.aiMemberChipsRow}>
                                  {mergeCandidates.map((cand) => {
                                    const active = effectiveMergeTargetId === cand.id;
                                    return (
                                      <TouchableOpacity
                                        key={cand.id}
                                        style={[
                                          styles.aiMemberChip,
                                          active && styles.aiMemberChipActive,
                                        ]}
                                        onPress={() =>
                                          setAiImportDrafts((prev) =>
                                            prev.map((x) =>
                                              x.id === draft.id
                                                ? { ...x, targetTimetableId: cand.id }
                                                : x
                                            )
                                          )
                                        }
                                      >
                                        <Text
                                          style={[
                                            styles.aiMemberChipText,
                                            active && styles.aiMemberChipTextActive,
                                          ]}
                                        >
                                          {cand.title}
                                        </Text>
                                      </TouchableOpacity>
                                    );
                                  })}
                                </View>
                              </View>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </View>
                );
              })}
            </ScrollView>

            <View style={styles.aiPreviewFooter}>
              <TouchableOpacity
                style={styles.aiSheetCancelBtn}
                disabled={isApplyingAiImport}
                onPress={() => setAiImportDrafts([])}
              >
                <Text style={styles.aiSheetCancelBtnText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.aiSheetPrimaryBtn, { flex: 1 }]}
                disabled={isApplyingAiImport}
                onPress={handleConfirmAiImport}
              >
                <Text style={styles.aiSheetPrimaryBtnText}>
                  {isApplyingAiImport
                    ? '匯入中...'
                    : `確認匯入 (${aiImportDrafts.filter((d) => d.selected).length} 份)`}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 子編輯彈窗 */}
      <TimetableEditorModal
        visible={Boolean(editorRequest)}
        request={editorRequest}
        ledgerId={currentLedger.id}
        members={members}
        timetablesCount={timetables.length}
        allTimetables={timetables}
        canManageOthers={canManageOthers}
        currentUserId={currentUser?.id}
        onOpenPeriodsEditor={(tt) =>
          setEditorRequest({ kind: 'periods', timetable: tt })
        }
        onClose={() => setEditorRequest(null)}
        onSaveTimetable={async (tt) => {
          const prevTimetable = timetables.find((t) => t.id === tt.id);
          const saved = await upsertTimetable(tt);
          setSelectedTimetableId(saved.id);

          if (!isDemoLedgerId(currentLedger.id) && currentUser?.id) {
            const studentName = getMemberShortLabel(saved.member_id).replace(/^[^\s]+\s*/, '');
            const actorName = currentUser.custom_name || currentUser.display_name || '家人';
            const prevEventsMap = new Map(
              (prevTimetable?.after_school_events || []).map((ev) => [ev.id, ev])
            );
            for (const ev of saved.after_school_events || []) {
              const prevEv = prevEventsMap.get(ev.id);
              const nextPickup = ev.pickupMode === 'member' ? ev.pickupMemberId : undefined;
              const prevPickup =
                prevEv && prevEv.pickupMode === 'member' ? prevEv.pickupMemberId : undefined;
              if (nextPickup && nextPickup !== prevPickup) {
                const pushPayload = buildPickupReassignmentPushPayload({
                  ledgerId: currentLedger.id,
                  actorName,
                  actorMemberId: currentUser.id,
                  studentName,
                  dateLabel: `每${TIMETABLE_DAY_LABELS[ev.day]}`,
                  eventTitle: ev.title,
                  eventTime: ev.endTime || ev.startTime,
                  newPickupMemberId: nextPickup,
                  previousPickupMemberId: prevPickup,
                });
                if (pushPayload) {
                  sendFamilyPushNotification(pushPayload).catch(() => {});
                }
              }
            }
          }
        }}
        onSaveOverride={async (ttId, ov) => {
          const prevOv =
            editorRequest?.kind === 'override' ? editorRequest.override : undefined;
          await upsertDayOverride(ttId, ov);

          if (
            !isDemoLedgerId(currentLedger.id) &&
            currentUser?.id &&
            ov.pickupMemberIdOverride &&
            ov.pickupMemberIdOverride !== prevOv?.pickupMemberIdOverride
          ) {
            const targetTt = timetables.find((t) => t.id === ttId);
            const studentName = targetTt
              ? getMemberShortLabel(targetTt.member_id).replace(/^[^\s]+\s*/, '')
              : '孩子';
            const actorName = currentUser.custom_name || currentUser.display_name || '家人';
            const pushPayload = buildPickupReassignmentPushPayload({
              ledgerId: currentLedger.id,
              actorName,
              actorMemberId: currentUser.id,
              studentName,
              dateLabel: ov.date.slice(5),
              eventTitle: ov.note || '當日放學接送',
              eventTime: ov.dismissalTimeOverride,
              newPickupMemberId: ov.pickupMemberIdOverride,
              previousPickupMemberId: prevOv?.pickupMemberIdOverride,
            });
            if (pushPayload) {
              sendFamilyPushNotification(pushPayload).catch(() => {});
            }
          }
        }}
        onDeleteOverride={async (ttId, ovId) => {
          await removeDayOverride(ttId, ovId);
        }}
        onCloneTimetable={async (srcId, opts) => {
          const cloned = await duplicateTimetableToNewTerm(srcId, opts);
          if (cloned) {
            setSelectedTimetableId(cloned.id);
          }
        }}
      />

      {/* 一頁式課表海報瀏覽（純淨截圖備忘） */}
      <TimetablePosterModal
        visible={Boolean(posterTimetable)}
        timetable={posterTimetable}
        members={members}
        onClose={() => setPosterTimetable(null)}
      />
    </Animated.View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    fullscreenOverlayRoot: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 90,
      elevation: 20,
    },
    overlay: {
      flex: 1,
      backgroundColor: colors.background.overlay,
      justifyContent: 'flex-end',
    },
    modalCard: {
      backgroundColor: colors.background.modal,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      height: '92%',
      paddingTop: 16,
      paddingHorizontal: 14,
      paddingBottom: Platform.OS === 'ios' ? 24 : 12,
      borderTopWidth: 1,
      borderColor: colors.border.default,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    title: {
      fontSize: 16.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    subtitle: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 2,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    addHeaderBtn: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: colors.brand.primary,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    addHeaderBtnText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.background.cardSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeText: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text.muted,
    },
    mainSwitchRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: 10,
    },
    mainSwitchBtn: {
      flex: 1,
      paddingVertical: 9,
      paddingHorizontal: 6,
      borderRadius: 12,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
    },
    mainSwitchBtnActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    mainSwitchText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    mainSwitchTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    toolbarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
      gap: 6,
    },
    segmentGroup: {
      flexDirection: 'row',
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 10,
      padding: 2,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    segmentBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    segmentBtnActive: {
      backgroundColor: colors.brand.primary,
    },
    segmentText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    segmentTextActive: {
      color: colors.brand.onPrimary,
      fontWeight: '800',
    },
    dateBadgeText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    scrollArea: {
      flex: 1,
    },
    emptyCard: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 16,
      padding: 22,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border.default,
      marginTop: 12,
    },
    emptyIcon: {
      fontSize: 40,
      marginBottom: 8,
    },
    emptyTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.text.primary,
      marginBottom: 6,
    },
    emptyDesc: {
      fontSize: 13,
      color: colors.text.secondary,
      textAlign: 'center',
      lineHeight: 19,
      marginBottom: 14,
    },
    emptyActionsRow: {
      flexDirection: 'row',
      gap: 10,
    },
    emptyPrimaryBtn: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: colors.brand.primary,
    },
    emptyPrimaryBtnText: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    emptySecondaryBtn: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    emptySecondaryBtnText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    memberCard: {
      backgroundColor: colors.background.card,
      borderRadius: 16,
      padding: 13,
      marginBottom: 12,
      borderWidth: 1,
      borderColor: colors.border.default,
      gap: 9,
    },
    memberCardHeader: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    memberTitleLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 160,
    },
    memberAvatar: {
      fontSize: 24,
    },
    memberName: {
      fontSize: 15.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    timetableSubTitle: {
      fontSize: 11.5,
      color: colors.text.muted,
    },
    examBadge: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(251, 191, 36, 0.4)' : '#FCD34D',
    },
    examBadgeText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: isDark ? '#FCD34D' : '#B45309',
    },
    statusPillRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    dismissalPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: colors.status.infoBg,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(56, 189, 248, 0.35)' : '#BAE6FD',
    },
    dismissalPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#7DD3FC' : '#0369A1',
    },
    neutralPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    neutralPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    bringPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(52, 211, 153, 0.35)' : '#A7F3D0',
    },
    bringPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#6EE7B7' : '#047857',
    },
    schoolStripBox: {
      backgroundColor: colors.background.cardSubtle,
      borderRadius: 10,
      padding: 9,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    schoolStripHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 4,
    },
    schoolStripTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    schoolStripToggle: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    schoolCompactText: {
      fontSize: 12.5,
      color: colors.text.primary,
      lineHeight: 18,
    },
    schoolDetailGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 4,
    },
    schoolDetailChip: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    schoolDetailPeriod: {
      fontSize: 11,
      color: colors.text.muted,
      fontWeight: '600',
    },
    schoolDetailSubject: {
      fontSize: 12.5,
      color: colors.text.primary,
      fontWeight: '700',
    },
    schoolDetailMeta: {
      fontSize: 10.5,
      color: colors.text.muted,
    },
    timelineSection: {
      gap: 6,
    },
    eventRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      padding: 10,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    eventRowMyPickup: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primaryBorder,
    },
    eventTimeCol: {
      minWidth: 50,
      paddingTop: 1,
    },
    eventBodyCol: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    eventMetaWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    eventTimeText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text.primary,
    },
    eventEndTimeText: {
      fontSize: 11,
      color: colors.text.muted,
    },
    eventTitleText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.primary,
    },
    eventLocText: {
      fontSize: 11.5,
      color: colors.text.muted,
      marginTop: 1,
    },
    pickupBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      flexShrink: 0,
    },
    pickupBadgeHighlight: {
      backgroundColor: colors.brand.primary,
      borderColor: colors.brand.primary,
    },
    pickupBadgeText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    pickupBadgeTextHighlight: {
      color: colors.brand.onPrimary,
      fontWeight: '800',
    },
    noEventHint: {
      fontSize: 12.5,
      color: colors.text.muted,
      fontStyle: 'italic',
      paddingVertical: 4,
    },
    overrideList: {
      gap: 4,
    },
    overrideBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 8,
      backgroundColor: colors.status.warningBg,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
    },
    overrideText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    overrideDeleteText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.muted,
    },
    cardActionRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingTop: 4,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
    },
    cardActionChip: {
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    cardActionChipText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    weeklySwitcherWrap: {
      marginBottom: 8,
    },
    weeklySwitcherContent: {
      gap: 6,
      paddingVertical: 2,
    },
    ttPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 18,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    ttPillActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    ttPillText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    ttPillTextActive: {
      color: colors.brand.primaryText,
      fontWeight: '800',
    },
    weeklyToolsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginBottom: 10,
    },
    readOnlyBannerWrap: {
      gap: 6,
      marginBottom: 4,
    },
    readOnlyBanner: {
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
      marginBottom: 6,
    },
    readOnlyBannerText: {
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 18,
      color: colors.text.secondary,
    },
    toolPrimaryChip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.brand.primary,
    },
    toolPrimaryChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    toolAccentChip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    toolAccentChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    toolChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    toolChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    toolDangerChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.status.expenseBg,
      borderWidth: 1,
      borderColor: colors.status.expenseBorder,
    },
    toolDangerChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.status.expense,
    },
    sectionHint: {
      fontSize: 12,
      color: colors.text.muted,
      marginBottom: 6,
    },
    gridScrollBox: {
      marginBottom: 12,
    },
    gridRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
    },
    gridHeaderCell: {
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 0.8,
      borderColor: colors.border.default,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 7,
    },
    gridHeaderCellToday: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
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
      width: 68,
      minHeight: 48,
      paddingHorizontal: 4,
      paddingVertical: 5,
      borderWidth: 0.8,
      borderColor: colors.border.subtle,
      backgroundColor: colors.background.cardSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dayHeaderCell: {
      width: 74,
    },
    periodLabelText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.primary,
      textAlign: 'center',
    },
    periodTimeText: {
      fontSize: 10,
      color: colors.text.muted,
    },
    subjectCell: {
      width: 74,
      minHeight: 48,
      paddingHorizontal: 4,
      paddingVertical: 5,
      borderWidth: 0.8,
      borderColor: colors.border.subtle,
      backgroundColor: colors.background.card,
      alignItems: 'center',
      justifyContent: 'center',
    },
    subjectCellToday: {
      backgroundColor: isDark ? 'rgba(99, 102, 241, 0.08)' : 'rgba(99, 102, 241, 0.04)',
    },
    subjectCellFilled: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : '#F8FAFC',
    },
    subjectCellText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.primary,
      textAlign: 'center',
    },
    subjectCellEmptyText: {
      color: colors.text.muted,
      fontWeight: '500',
    },
    subjectCellSubText: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 1,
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
      gap: 8,
    },
    sectionTitle: {
      fontSize: 14.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    sectionAddBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 10,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
    },
    sectionAddBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    weeklyDayGroup: {
      gap: 4,
      paddingTop: 4,
    },
    weeklyDayLabel: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.brand.primaryText,
    },
    weeklyEventRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 8,
      borderRadius: 10,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    weeklyEventTime: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
      minWidth: 78,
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
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.secondary,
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
    aiSheetOverlay: {
      flex: 1,
      backgroundColor: colors.background.overlay,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },
    aiSheetCard: {
      width: '100%',
      maxWidth: 360,
      backgroundColor: colors.background.modal,
      borderRadius: 18,
      padding: 18,
      borderWidth: 1,
      borderColor: colors.border.default,
      gap: 10,
    },
    aiSheetTitle: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.text.primary,
    },
    aiSheetDesc: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.text.secondary,
    },
    aiSheetPrimaryBtn: {
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: colors.brand.primary,
      alignItems: 'center',
    },
    aiSheetPrimaryBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.brand.onPrimary,
    },
    aiSheetSecondaryBtn: {
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: colors.brand.primarySubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      alignItems: 'center',
    },
    aiSheetSecondaryBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.brand.primaryText,
    },
    aiSheetCancelBtn: {
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: colors.background.cardSubtle,
      alignItems: 'center',
    },
    aiSheetCancelBtnText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    aiLoadingBox: {
      width: '100%',
      maxWidth: 320,
      backgroundColor: colors.background.modal,
      borderRadius: 18,
      padding: 22,
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    aiLoadingTitle: {
      fontSize: 15.5,
      fontWeight: '800',
      color: colors.text.primary,
    },
    aiLoadingDesc: {
      fontSize: 12.5,
      color: colors.text.muted,
      textAlign: 'center',
    },
    aiPreviewCard: {
      width: '100%',
      maxWidth: 400,
      maxHeight: '86%',
      backgroundColor: colors.background.modal,
      borderRadius: 18,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border.default,
      gap: 10,
    },
    aiPreviewScroll: {
      maxHeight: 380,
    },
    aiDraftCard: {
      padding: 12,
      borderRadius: 12,
      backgroundColor: colors.background.cardSubtle,
      borderWidth: 1,
      borderColor: colors.brand.primaryBorder,
      gap: 8,
    },
    aiDraftCardUnselected: {
      opacity: 0.55,
      borderColor: colors.border.default,
    },
    aiDraftHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    aiDraftCheckbox: {
      fontSize: 18,
    },
    aiDraftTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text.primary,
    },
    aiDraftMeta: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 2,
    },
    aiDraftLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    aiMemberChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    aiMemberChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 14,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
    },
    aiMemberChipActive: {
      backgroundColor: colors.brand.primary,
      borderColor: colors.brand.primary,
    },
    aiMemberChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    aiMemberChipTextActive: {
      color: colors.brand.onPrimary,
    },
    aiModeSwitchRow: {
      flexDirection: 'row',
      gap: 6,
      marginTop: 2,
    },
    aiModeBtn: {
      flex: 1,
      paddingVertical: 6,
      paddingHorizontal: 8,
      borderRadius: 8,
      backgroundColor: colors.background.card,
      borderWidth: 1,
      borderColor: colors.border.default,
      alignItems: 'center',
    },
    aiModeBtnActive: {
      backgroundColor: colors.brand.primarySubtle,
      borderColor: colors.brand.primary,
    },
    aiModeBtnText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    aiModeBtnTextActive: {
      color: colors.brand.primaryText,
    },
    aiPreviewFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 4,
    },
  });
