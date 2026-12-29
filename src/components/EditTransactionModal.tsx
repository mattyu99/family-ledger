import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Modal,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  Image,
} from 'react-native';
import { Text, TextInput } from './common/Text';

import { HorizontalScrollView } from './HorizontalScrollView';
import { FamilyNoticeEditorPanel } from './FamilyNoticeEditorPanel';
import { TwoRowCategoryGrid } from './TwoRowCategoryGrid';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { useDateAnchors } from '../hooks/useDateAnchors';
import { Transaction, TransactionType, PaymentMethod } from '../types/database';
import {
  PAYMENT_METHOD_OPTIONS,
  DEFAULT_PAYMENT_METHODS,
  formatPaymentLabel,
  sortAccountsByUser,
  filterAccountsForUser,
  DISCOUNT_PRESET_LABELS,
  getRecommendedDiscountLabel,
  parseExpenseDiscount,
  formatExpenseNoteWithDiscount,
  getSmartDiscountLabels,
  parseTransferFee,
  formatTransferNoteWithFee,
  resolveCardAccentColor,
} from '../lib/payment';
import {
  formatEditableAmountInput,
  validateTransactionAmountInput,
} from '../lib/transactionAmount';
import { getCategoryIcon } from '../lib/icons';
import {
  DEFAULT_MEMO_QUICK_TAGS,
  COLLAB_MEMO_QUICK_TAGS,
  GENERAL_MEMO_QUICK_TAGS,
  COLLAB_KEYWORD_GUIDE_ITEMS,
  GENERAL_FEATURE_GUIDE_ITEMS,
  ORDERED_QUICK_BUILDER_DOMAINS,
  getMemoQuickBuilderConfigByDomain,
  isCollabMemoTag,
  getMergedMemoTags,
  toggleMemoTag,
  isMemoTagActive,
  BUILTIN_MEMO_TEMPLATES,
  MemoChecklistTemplate,
  applyChecklistTemplate,
  insertChecklistCheckbox,
  handleChecklistInput,
  formatMemoCompletedTime,
  decodeMemoMerchantTag,
  parseMemoNote,
  isMemoPinned,
  checkMemoPinQuota,
  extractDateFromText,
  offsetDateYmd,
  analyzeMemoRelaySchedule,
  getSmartMemoRelaySuggestion,
  isMemoRelayEnabled,
  getMemoRelayOffsetDays,
  resolveAnchorDate,
  detectMemoQuickBuilderConfig,
  removeMemoTag,
  getMemoTagDisplayLabel,
  appendSchoolChecklistItem,
  QuickBuilderDomain,
  isRecurringMemo,
  getRecurringMemoScheduleInfo,
  parseRecurringCheckInLog,
  formatCheckInRecordDisplay,
  findMergeableLegacyRecurringMemos,
} from '../lib/memo';
import {
  getNotificationPreferences,
  NotificationPreferences,
  DEFAULT_NOTIFICATION_PREFERENCES,
  formatMemoAdvanceLabel,
} from '../lib/billingNotifications';
import {
  CalendarSystem,
  MemoRepeatFrequency,
  REPEAT_OPTIONS,
  solarToLunar,
  getNearestLunarPairDate,
  getNextMemoReminderDate,
  formatMemoReminderBadge,
} from '../lib/lunar';
import {
  parseTaiwanInvoiceQRCode,
  formatInvoiceNumber,
  getInvoicePeriodKey,
  isValidInvoiceNumber,
  stripInvoiceTag,
  fetchMerchantOnlineByTaxId,
  cleanBusinessName,
  applyInvoiceDatePreservingTime,
  ParsedInvoiceData,
} from '../lib/invoice';
import {
  appendInvoiceItemsToNote,
  areInvoiceMerchantsEquivalent,
  buildMergeDuplicateInvoiceToManualUpdates,
  canModifyTransactionInCurrentMode,
  canReviewCloudInvoiceTransaction,
  extractLocalYmdFromIso,
  findPotentialDuplicatePairForTransaction,
  formatCloudCarrierDisplayLabel,
  inferScannedInvoiceCategoryId,
} from '../lib/cloudInvoiceSync';
import { checkInvoiceWinning } from '../lib/lottery';
import { DatePickerModal } from './DatePickerModal';
import { InvoiceScannerModal } from './InvoiceScannerModal';
import { ImageViewerModal } from './ImageViewerModal';
import { ReceiptSourceModal } from './ReceiptSourceModal';
import {
  uploadReceiptPhoto,
  isPdfReceipt,
  extractReceiptFileName,
  resolveReceiptMimeType,
  MAX_RECEIPT_FILE_BYTES,
} from '../lib/receiptStorage';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import { isGroupOrderMemo, getCollaborativeBoardBadgeInfo } from '../lib/groupOrder';
import { showAlert, showConfirm, showDialog } from '../lib/alert';

const QUICK_COMPLETION_TAGS = ['已在全聯買齊', '已送達家中', '已繳費完成', '發票已留存', '無額外花費'];

let ImagePickerModule: any = null;
try {
  ImagePickerModule = require('expo-image-picker');
} catch {}

let DocumentPickerModule: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const docPkg = require('expo-document-picker');
  if (docPkg?.getDocumentAsync) {
    DocumentPickerModule = docPkg;
  }
} catch {
  DocumentPickerModule = null;
}

const safeAlert = (title: string, message: string) => {
  showAlert(title, message);
};

const CATEGORY_MERCHANT_PRESETS: Record<string, string[]> = {
  food: ['全聯', '麥當勞', '50嵐', '美而美', '八方雲集', '星巴克', '摩斯', '路易莎', '7-11', '全家'],
  supermarket: ['全聯', '好市多', '家樂送', '大潤發', '愛買', '7-11', '全家', '蝦皮', '屈臣氏', '康是美'],
  transport: ['中油', '台塑', '悠遊卡', '高鐵', '台鐵', 'Uber', '捷運', '嘟嘟房'],
  housing: ['台電', '自來水', '瓦斯公司', '中華電信', '特力屋', 'IKEA', '管理費'],
  entertainment: ['威秀影城', 'Netflix', 'Spotify', 'KTV', 'Steam', 'YouTube'],
  medical: ['診所', '大樹藥局', '屈臣氏', '康是美', '醫院', '健保局'],
  education: ['幼兒園', '安親班', '誠品', '金石堂', '補習班'],
  finance: ['國泰人壽', '富邦產險', '綜合所得稅', '房屋地價稅', '汽機車牌照稅', '跨行手續費', '信用卡年費'],
  social: ['紅包禮金', '伴手禮盒', '喜帖禮金', '親友聚餐', '公益捐款', '郵局寄件'],
  income: ['公司薪資', '年終獎金', '股票股利', '銀行利息', '現金回饋折抵', '小樹點折抵', '好市多好多金', '副業兼職'],
};

const getCategoryPresetMerchants = (catName?: string, type?: TransactionType): string[] => {
  const name = (catName || '').toLowerCase();
  if (type === 'income') return CATEGORY_MERCHANT_PRESETS.income;
  if (name.includes('金融') || name.includes('稅') || name.includes('保') || name.includes('手續')) {
    return CATEGORY_MERCHANT_PRESETS.finance;
  }
  if (name.includes('人情') || name.includes('禮') || name.includes('其他')) {
    return CATEGORY_MERCHANT_PRESETS.social;
  }
  if (name.includes('餐') || name.includes('伙') || name.includes('食') || name.includes('吃') || name.includes('喝')) {
    return CATEGORY_MERCHANT_PRESETS.food;
  }
  if (name.includes('超') || name.includes('市') || name.includes('購') || name.includes('買') || name.includes('生鮮')) {
    return CATEGORY_MERCHANT_PRESETS.supermarket;
  }
  if (name.includes('交') || name.includes('油') || name.includes('車') || name.includes('行')) {
    return CATEGORY_MERCHANT_PRESETS.transport;
  }
  if (name.includes('水') || name.includes('電') || name.includes('居') || name.includes('家') || name.includes('住')) {
    return CATEGORY_MERCHANT_PRESETS.housing;
  }
  if (name.includes('娛') || name.includes('玩') || name.includes('樂') || name.includes('休')) {
    return CATEGORY_MERCHANT_PRESETS.entertainment;
  }
  if (name.includes('醫') || name.includes('藥') || name.includes('健')) {
    return CATEGORY_MERCHANT_PRESETS.medical;
  }
  if (name.includes('教') || name.includes('育') || name.includes('學') || name.includes('書')) {
    return CATEGORY_MERCHANT_PRESETS.education;
  }
  return ['全聯', '好市多', '7-11', '全家', '家樂福', '中油', '蝦皮', '麥當勞'];
};

interface EditTransactionModalProps {
  visible: boolean;
  transaction: Transaction | null;
  onClose: () => void;
  onLinkExpense?: (memoTx: Transaction) => void;
  onOpenLinkedExpense?: (tx: Transaction) => void;
}

export const EditTransactionModal: React.FC<EditTransactionModalProps> = ({
  visible,
  transaction,
  onClose,
  onLinkExpense,
  onOpenLinkedExpense,
}) => {
  const {
    categories,
    members,
    transactions,
    currentUser,
    currentLedger,
    isReadOnly,
    isOwner,
    updateTransaction,
    deleteTransaction,
    mergeLegacyRecurringMemos,
    updatePaymentAccount,
    getMemberById,
    getCategoryById,
    getAccountById,
    recentMerchants,
    paymentAccounts,
    paymentMethods,
    recentMemoTags,
    dismissedMemoTags,
    recordMemoTag,
    removeRecentMemoTag,
    taxIdMerchantMap,
    recordTaxIdMerchant,
    isAdminMode,
    dismissedDuplicatePairs,
    dismissDuplicatePair,
  } = useLedger();
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  const inAdminMode = Boolean(isAdminMode || isOwner);

  const smartDiscountLabels = React.useMemo(
    () => getSmartDiscountLabels(transactions),
    [transactions]
  );

  const displayedMemoTags = React.useMemo(() => {
    return getMergedMemoTags(recentMemoTags, dismissedMemoTags);
  }, [recentMemoTags, dismissedMemoTags]);

  const handleLongPressMemoTag = React.useCallback((tag: string) => {
    if (DEFAULT_MEMO_QUICK_TAGS.includes(tag)) {
      return; // 內建核心標籤常駐保留在最前面
    }
    showConfirm(
      '移除自訂快捷標籤',
      `確定要將「${tag}」從常用標籤中移除嗎？`,
      () => removeRecentMemoTag(tag),
      undefined,
      { confirmText: '確定移除', destructive: true }
    );
  }, [removeRecentMemoTag]);

  const [type, setType] = useState<TransactionType>(() => transaction?.type || 'expense');
  const [amount, setAmount] = useState<string>(() => formatEditableAmountInput(transaction));
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() => {
    if (!transaction) return '';
    const cat = getCategoryById(transaction.category_id, transaction.category);
    const match = categories.find(c => c.id === transaction.category_id || (cat && (c.id === cat.id || c.name === cat.name)));
    return match?.id || transaction.category_id || cat?.id || '';
  });
  const [paidBy, setPaidBy] = useState<string>(() => {
    if (!transaction) return '';
    const canonicalPayer = getMemberById(transaction.paid_by);
    return canonicalPayer ? canonicalPayer.id : (transaction.paid_by || '');
  });
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(() => transaction?.payment_method || 'cash');
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => transaction?.account_id || '');
  const [merchant, setMerchant] = useState<string>(() => transaction?.merchant || '');
  const [note, setNote] = useState<string>(() => {
    if (!transaction) return '';
    if (transaction.type === 'transfer') {
      return parseTransferFee(transaction.note).cleanNote;
    }
    return transaction.note || '';
  });
  const [transferFee, setTransferFee] = useState<string>(() => {
    if (transaction?.type === 'transfer') {
      const fee = parseTransferFee(transaction.note).feeAmount;
      return fee > 0 ? String(fee) : '0';
    }
    return '0';
  });
  const [showTransferFeePanel, setShowTransferFeePanel] = useState<boolean>(() => {
    if (transaction?.type === 'transfer') {
      return parseTransferFee(transaction.note).feeAmount > 0;
    }
    return false;
  });

  const handleSelectTemplate = React.useCallback((template: MemoChecklistTemplate) => {
    if (!note || !note.trim()) {
      setNote(applyChecklistTemplate(template));
      return;
    }

    showDialog(
      `帶入「${template.title}」範本`,
      '請問您希望替換當前已輸入的內容，還是接續在目前內容下方？',
      [
        {
          text: '接在下方',
          onPress: () => setNote(applyChecklistTemplate(template, note, true)),
        },
        {
          text: '替換內容',
          style: 'destructive',
          onPress: () => setNote(applyChecklistTemplate(template, undefined, false)),
        },
        { text: '取消', style: 'cancel' },
      ]
    );
  }, [note]);
  const [memoReminderDate, setMemoReminderDate] = useState<string>(() => {
    if (transaction?.reminder_date) return transaction.reminder_date;
    const decoded = decodeMemoMerchantTag(transaction?.merchant);
    return decoded.reminderDate || '';
  });
  const [memoReminderCalendar, setMemoReminderCalendar] = useState<CalendarSystem>(() => {
    if (transaction?.reminder_calendar) return transaction.reminder_calendar;
    const decoded = decodeMemoMerchantTag(transaction?.merchant);
    return decoded.reminderCalendar || 'solar';
  });
  const [memoReminderRepeat, setMemoReminderRepeat] = useState<MemoRepeatFrequency>(() => {
    if (transaction?.reminder_repeat) return transaction.reminder_repeat;
    const decoded = decodeMemoMerchantTag(transaction?.merchant);
    return decoded.reminderRepeat || 'once';
  });
  const [memoReminderTarget, setMemoReminderTarget] = useState<'family' | 'personal'>(
    () => transaction?.reminder_target || 'family'
  );
  const [memoReminderRelay, setMemoReminderRelay] = useState<boolean>(() => isMemoRelayEnabled(transaction));
  const [memoReminderRelayOffset, setMemoReminderRelayOffset] = useState<number | undefined>(() => getMemoRelayOffsetDays(transaction));
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  useEffect(() => {
    if (visible) {
      getNotificationPreferences().then(setNotifPrefs).catch(() => {});
    }
  }, [visible]);
  const [reminderPickerInitialMode, setReminderPickerInitialMode] = useState<CalendarSystem>(() => {
    if (transaction?.reminder_calendar) return transaction.reminder_calendar;
    const decoded = decodeMemoMerchantTag(transaction?.merchant);
    return decoded.reminderCalendar || 'solar';
  });
  const [isSettled, setIsSettled] = useState<boolean>(() => !!transaction?.is_settled);
  const [isPinned, setIsPinned] = useState<boolean>(() => (transaction ? isMemoPinned(transaction) : false));
  const [completionNote, setCompletionNote] = useState<string>(() => {
    const isInitRecurring = Boolean(transaction && transaction.type === 'memo' && isRecurringMemo(transaction));
    return isInitRecurring ? '' : (transaction?.completion_note || '');
  });
  const [recurringCheckInLog, setRecurringCheckInLog] = useState<string | null>(() => (
    transaction?.type === 'memo' ? (transaction.completion_note || '') : null
  ));
  const [linkedTxId, setLinkedTxId] = useState<string>(() => transaction?.linked_transaction_id || '');
  const [showAllCheckIns, setShowAllCheckIns] = useState<boolean>(false);
  const [showAllLinkedExpenses, setShowAllLinkedExpenses] = useState<boolean>(false);
  const [isMergingLegacy, setIsMergingLegacy] = useState<boolean>(false);
  const [transactedAt, setTransactedAt] = useState<string>(() => transaction?.transacted_at || new Date().toISOString());
  const transactedAtRef = useRef<string>(transactedAt);
  useEffect(() => {
    transactedAtRef.current = transactedAt;
  }, [transactedAt]);
  const [hourStr, setHourStr] = useState<string>(() => {
    const d = transaction?.transacted_at ? new Date(transaction.transacted_at) : new Date();
    return isNaN(d.getTime()) ? '00' : String(d.getHours()).padStart(2, '0');
  });
  const [minuteStr, setMinuteStr] = useState<string>(() => {
    const d = transaction?.transacted_at ? new Date(transaction.transacted_at) : new Date();
    return isNaN(d.getTime()) ? '00' : String(d.getMinutes()).padStart(2, '0');
  });
  const [datePickerVisible, setDatePickerVisible] = useState<boolean>(false);
  const [reminderDatePickerVisible, setReminderDatePickerVisible] = useState<boolean>(false);
  const [selectedSchoolSubject, setSelectedSchoolSubject] = useState<string>('國文');
  const [isMemoTagDrawerOpen, setIsMemoTagDrawerOpen] = useState<boolean>(false);
  const [isCollabGuideExpanded, setIsCollabGuideExpanded] = useState<boolean>(false);
  const [isGeneralGuideExpanded, setIsGeneralGuideExpanded] = useState<boolean>(false);
  const [isMemoTemplateDrawerOpen, setIsMemoTemplateDrawerOpen] = useState<boolean>(false);
  const [memoDrawerTab, setMemoDrawerTab] = useState<'templates' | 'quickBuilder'>('templates');
  const [selectedBuilderDomain, setSelectedBuilderDomain] = useState<QuickBuilderDomain>('school');
  const [hasManualBuilderDomainOverride, setHasManualBuilderDomainOverride] = useState<boolean>(false);

  const closeMemoTagDrawer = React.useCallback(() => {
    setIsMemoTagDrawerOpen(false);
    setIsCollabGuideExpanded(false);
    setIsGeneralGuideExpanded(false);
  }, []);

  const closeMemoTemplateDrawer = React.useCallback(() => {
    setIsMemoTemplateDrawerOpen(false);
    setHasManualBuilderDomainOverride(false);
  }, []);

  const customMemoTags = React.useMemo(() => {
    return displayedMemoTags.filter(tag => !DEFAULT_MEMO_QUICK_TAGS.includes(tag));
  }, [displayedMemoTags]);

  const activeCollabBadge = React.useMemo(() => {
    const parsed = parseMemoNote(note);
    return getCollaborativeBoardBadgeInfo(parsed.title, note);
  }, [note]);

  const activeMemoTag = React.useMemo(() => {
    return displayedMemoTags.find(tag => isMemoTagActive(note, tag));
  }, [displayedMemoTags, note]);

  const activeQuickBuilder = React.useMemo(
    () => detectMemoQuickBuilderConfig(note, (members || []).map(m => m.display_name), selectedSchoolSubject),
    [note, members, selectedSchoolSubject]
  );

  const currentBuilderConfig = React.useMemo(() => {
    const memberNameList = (members || []).map(m => m.display_name);
    if (!hasManualBuilderDomainOverride && activeQuickBuilder) {
      return activeQuickBuilder;
    }
    return getMemoQuickBuilderConfigByDomain(selectedBuilderDomain, memberNameList, selectedSchoolSubject);
  }, [hasManualBuilderDomainOverride, activeQuickBuilder, selectedBuilderDomain, members, selectedSchoolSubject]);

  const effectiveQuickSubject = React.useMemo(() => {
    const cfg = currentBuilderConfig;
    if (!cfg) return '';
    if (cfg.subjects.includes(selectedSchoolSubject)) {
      return selectedSchoolSubject;
    }
    if (cfg.domain === 'schedule') {
      return '09:00';
    }
    return cfg.subjects[0] || '';
  }, [currentBuilderConfig, selectedSchoolSubject]);

  const orderedBuilderDomains = ORDERED_QUICK_BUILDER_DOMAINS;

  const activeBuilderDomainKey = currentBuilderConfig?.domain || selectedBuilderDomain || 'school';
  const domainScrollRef = useRef<ScrollView>(null);
  const domainScrollViewportWidthRef = useRef<number>(0);
  const domainChipLayoutsRef = useRef<Record<string, { x: number; width: number }>>({});

  const scrollActiveDomainIntoView = React.useCallback((targetKey: string, animated: boolean = true) => {
    const layout = domainChipLayoutsRef.current[targetKey];
    const viewportW = domainScrollViewportWidthRef.current;
    if (!layout || !viewportW || !domainScrollRef.current) return;
    const targetX = Math.max(0, layout.x - (viewportW - layout.width) / 2);
    domainScrollRef.current.scrollTo({ x: targetX, y: 0, animated });
  }, []);

  useEffect(() => {
    if (!isMemoTemplateDrawerOpen || memoDrawerTab !== 'quickBuilder') return;
    const timer = setTimeout(() => {
      scrollActiveDomainIntoView(activeBuilderDomainKey, true);
    }, 60);
    return () => clearTimeout(timer);
  }, [isMemoTemplateDrawerOpen, memoDrawerTab, activeBuilderDomainKey, scrollActiveDomainIntoView]);

  const previewScrollRef = useRef<ScrollView>(null);

  const checklistItemsCount = React.useMemo(() => {
    if (!note) return 0;
    const matches = note.match(/[-*]\s*\[\s*[xX]?\s*\]/g);
    return matches ? matches.length : 0;
  }, [note]);

  const handleUndoLastChecklistItem = React.useCallback(() => {
    if (!note) return;
    const lines = note.split('\n');
    let lastIndex = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/^[-*]\s*\[\s*[xX]?\s*\]/.test(lines[i].trim())) {
        lastIndex = i;
        break;
      }
    }
    if (lastIndex !== -1) {
      lines.splice(lastIndex, 1);
      setNote(lines.join('\n').replace(/\n{3,}/g, '\n\n').trim());
    }
  }, [note]);
  const [keyboardOffset, setKeyboardOffset] = useState<number>(0);
  const scrollViewRef = useRef<ScrollView>(null);
  const lastAutoDetectedDateRef = useRef<string>('');
  const userManuallySetReminderRef = useRef<boolean>(!!(transaction?.reminder_date));
  const hasAutoFilledOnceRef = useRef<boolean>(false);
  // 🎯 記憶非農曆初一十五週期時之基準日期與曆法（切換頻率時智慧還原用）
  const baseReminderDateRef = useRef<string>('');
  const baseReminderCalendarRef = useRef<CalendarSystem>('solar');
  // 📂 分類抽屜與發票收折狀態 (支出分頁極致瘦身)
  const [isCategoryDrawerOpen, setIsCategoryDrawerOpen] = useState<boolean>(false);
  const [categorySearchQuery, setCategorySearchQuery] = useState<string>('');
  const [isInvoiceExpanded, setIsInvoiceExpanded] = useState<boolean>(false);

  // 🔁 解析子項目接力路線（僅於有帶日期子項目時顯示接力開關與預覽）
  const relaySchedule = React.useMemo(() => {
    if (transaction?.type !== 'memo' || !note) return null;
    const anchor = transactedAt ? resolveAnchorDate(transactedAt) : (transaction ? resolveAnchorDate(transaction.transacted_at || transaction.created_at) : new Date());
    return analyzeMemoRelaySchedule(note, new Date(), anchor);
  }, [transaction, note, transactedAt]);

  // 💡 智慧即時接力偵測（輸入多站日期或子項目比主提醒更早到期時於輸入框下溫和提醒）
  const smartRelaySuggestion = React.useMemo(() => {
    if (transaction?.type !== 'memo' || memoReminderRelay || !note) return null;
    const parsed = parseMemoNote(note);
    const isOrder = isGroupOrderMemo(parsed.title, note);
    const anchor = transactedAt
      ? resolveAnchorDate(transactedAt)
      : (transaction ? resolveAnchorDate(transaction.transacted_at || transaction.created_at) : new Date());
    return getSmartMemoRelaySuggestion({
      note,
      reminderDate: memoReminderDate,
      isRelayEnabled: memoReminderRelay,
      isCompleted: Boolean(isSettled || transaction?.is_settled),
      isGroupOrder: isOrder,
      anchorDate: anchor,
      context: 'editor',
    });
  }, [transaction, memoReminderRelay, note, memoReminderDate, transactedAt, isSettled]);

  // 💡 智慧日期即時解析：僅解析記事中最具代表性的日期提示（不強制用子項目覆蓋固定提醒）
  const detectedMemoDate = React.useMemo(() => {
    if (transaction?.type !== 'memo' || !note) return null;
    const anchor = transactedAt ? resolveAnchorDate(transactedAt) : (transaction ? resolveAnchorDate(transaction.transacted_at || transaction.created_at) : new Date());
    return extractDateFromText(note, anchor);
  }, [transaction, note, transactedAt]);

  // 即時打字感知自動預填：編輯既有記事時維持使用者設定；家庭留言停用自動預填，刪字時自動收回系統預填日
  useEffect(() => {
    const isNoticeMode = activeCollabBadge?.mode === 'notice';
    if (!detectedMemoDate) {
      if (
        hasAutoFilledOnceRef.current &&
        !userManuallySetReminderRef.current &&
        lastAutoDetectedDateRef.current &&
        memoReminderDate === lastAutoDetectedDateRef.current
      ) {
        hasAutoFilledOnceRef.current = false;
        lastAutoDetectedDateRef.current = '';
        setMemoReminderDate('');
        setMemoReminderRepeat('once');
        setMemoReminderCalendar('solar');
      }
      return;
    }
    if (isNoticeMode) return;
    const targetYmd = detectedMemoDate.formattedYmd;
    if (targetYmd !== lastAutoDetectedDateRef.current) {
      lastAutoDetectedDateRef.current = targetYmd;
      if (!memoReminderRelay && !memoReminderDate && !userManuallySetReminderRef.current && !hasAutoFilledOnceRef.current) {
        hasAutoFilledOnceRef.current = true;
        setMemoReminderDate(targetYmd);
        setMemoReminderRepeat('once');
        setMemoReminderCalendar('solar');
      }
    }
  }, [detectedMemoDate, memoReminderDate, memoReminderRelay, activeCollabBadge?.mode]);

  // 🔁 接力模式即時計算：開啟接力時自動鎖定下一站真實到期日（提前預告由推播於前幾天與當天發送）
  useEffect(() => {
    if (transaction?.type !== 'memo' || !memoReminderRelay) return;
    if (relaySchedule?.nextDateYmd) {
      const nextYmd = relaySchedule.nextDateYmd;
      if (nextYmd !== memoReminderDate) {
        setMemoReminderDate(nextYmd);
        setMemoReminderCalendar('solar');
        setMemoReminderRepeat('once');
      }
    }
  }, [transaction?.type, memoReminderRelay, relaySchedule, memoReminderDate]);

  // 🎁 點數 / 回饋折抵專用狀態（算在原先支出交易的一環）
  const [showDiscountPanel, setShowDiscountPanel] = useState<boolean>(false);
  const [discountAmount, setDiscountAmount] = useState<string>('');
  const [discountLabel, setDiscountLabel] = useState<string>('LINE Points');
  const [discountLabelTouched, setDiscountLabelTouched] = useState<boolean>(false);
  const [discountCalcMode, setDiscountCalcMode] = useState<'subtract' | 'already_net'>('already_net');
  const activeInputScrollYRef = useRef<number | null>(null);

  // 統一發票資訊狀態
  const [invoiceNumber, setInvoiceNumber] = useState<string>(() => transaction?.invoice_number || '');
  const [invoiceRandomCode, setInvoiceRandomCode] = useState<string>(() => transaction?.invoice_random_code || '');
  const [invoiceCleared, setInvoiceCleared] = useState<boolean>(false);
  const [localCloudReviewedAt, setLocalCloudReviewedAt] = useState<string | undefined>(() => transaction?.cloud_reviewed_at);
  const [isMarkingReviewed, setIsMarkingReviewed] = useState<boolean>(false);
  const [invoiceSellerTaxId, setInvoiceSellerTaxId] = useState<string>('');
  const [scannedInvoiceItems, setScannedInvoiceItems] = useState<Transaction['invoice_items']>(undefined);
  const [isMergingDuplicate, setIsMergingDuplicate] = useState<boolean>(false);
  const [dismissedDuplicatePartnerId, setDismissedDuplicatePartnerId] = useState<string>('');
  const [invoiceSectionY, setInvoiceSectionY] = useState<number>(0);
  const [scannerModalVisible, setScannerModalVisible] = useState<boolean>(false);
  const lastScannedItemsNoteRef = useRef<string>('');
  const merchantRef = useRef<string>(merchant);
  const amountRef = useRef<string>(amount);
  const selectedCategoryIdRef = useRef<string>(selectedCategoryId);
  useEffect(() => {
    merchantRef.current = merchant;
  }, [merchant]);
  useEffect(() => {
    amountRef.current = amount;
  }, [amount]);
  useEffect(() => {
    selectedCategoryIdRef.current = selectedCategoryId;
  }, [selectedCategoryId]);

  // 📎 收據 / 保固 / PDF 憑證 (階段 B)
  const [receiptPhotoUri, setReceiptPhotoUri] = useState<string>(() => transaction?.image_url || '');
  const [receiptPhotoBase64, setReceiptPhotoBase64] = useState<string>('');
  const [receiptPhotoMimeType, setReceiptPhotoMimeType] = useState<string>('');
  const [receiptPhotoName, setReceiptPhotoName] = useState<string>('');
  const [receiptPhotoFile, setReceiptPhotoFile] = useState<Blob | File | null>(null);
  const [receiptSourceModalVisible, setReceiptSourceModalVisible] = useState<boolean>(false);
  const [receiptSourceModalMode, setReceiptSourceModalMode] = useState<'receipt' | 'memo'>('receipt');
  const [viewingPhotoModal, setViewingPhotoModal] = useState<boolean>(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const clearReceiptAttachment = () => {
    setReceiptPhotoUri('');
    setReceiptPhotoBase64('');
    setReceiptPhotoMimeType('');
    setReceiptPhotoName('');
    setReceiptPhotoFile(null);
  };

  const isPdfAttachment = isPdfReceipt(receiptPhotoUri, receiptPhotoMimeType, receiptPhotoName);
  const attachmentDisplayName = receiptPhotoUri
    ? extractReceiptFileName(receiptPhotoUri, receiptPhotoName)
    : '';

  // 相機拍攝收據/保固照片 (階段 B)
  const handlePickReceiptFromCamera = async () => {
    if (!ImagePickerModule?.launchCameraAsync) {
      safeAlert('不支援相機', '目前環境暫不支援原生相機拍攝');
      return;
    }
    try {
      const result = await ImagePickerModule.launchCameraAsync({
        quality: 0.7,
        allowsEditing: true,
        base64: true,
      });
      if (!result.canceled && result.assets?.[0]?.uri) {
        const asset = result.assets[0];
        setReceiptPhotoUri(asset.uri);
        setReceiptPhotoBase64(asset.base64 || '');
        setReceiptPhotoMimeType(asset.mimeType || 'image/jpeg');
        setReceiptPhotoName(asset.fileName || 'receipt.jpg');
        setReceiptPhotoFile(null);
      }
    } catch (e: any) {
      safeAlert('相機錯誤', e?.message || '無法開啟相機');
    }
  };

  // 相簿挑選收據/保固照片 (階段 B)
  const handlePickReceiptFromLibrary = async () => {
    if (!ImagePickerModule?.launchImageLibraryAsync) {
      safeAlert('不支援相簿', '目前環境暫不支援開啟相簿');
      return;
    }
    try {
      const result = await ImagePickerModule.launchImageLibraryAsync({
        quality: 0.7,
        allowsEditing: true,
        base64: true,
      });
      if (!result.canceled && result.assets?.[0]?.uri) {
        const asset = result.assets[0];
        setReceiptPhotoUri(asset.uri);
        setReceiptPhotoBase64(asset.base64 || '');
        setReceiptPhotoMimeType(asset.mimeType || 'image/jpeg');
        setReceiptPhotoName(asset.fileName || 'receipt.jpg');
        setReceiptPhotoFile(null);
      }
    } catch (e: any) {
      safeAlert('相簿錯誤', e?.message || '無法讀取相簿');
    }
  };

  // 從檔案總管挑選 PDF 或圖片憑證
  const handlePickReceiptFromDocument = async () => {
    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp';
      input.style.display = 'none';
      document.body.appendChild(input);

      const cleanup = () => {
        try {
          if (input.parentNode) input.parentNode.removeChild(input);
        } catch {}
      };

      input.onchange = () => {
        const file = input.files?.[0];
        cleanup();
        if (!file) return;
        if (file.size > MAX_RECEIPT_FILE_BYTES) {
          safeAlert('檔案過大', '檔案大小超過 20 MB 上限，請選擇較小的 PDF 或圖片檔');
          return;
        }
        const objectUrl = URL.createObjectURL(file);
        setReceiptPhotoUri(objectUrl);
        setReceiptPhotoBase64('');
        setReceiptPhotoMimeType(resolveReceiptMimeType(file.type, file.name));
        setReceiptPhotoName(file.name || 'receipt.pdf');
        setReceiptPhotoFile(file);
      };

      input.oncancel = () => {
        cleanup();
      };

      input.click();
      return;
    }

    if (!DocumentPickerModule?.getDocumentAsync) {
      safeAlert('不支援檔案選取', '目前環境暫不支援開啟檔案總管選取 PDF');
      return;
    }

    try {
      const result = await DocumentPickerModule.getDocumentAsync({
        type: ['application/pdf', 'image/*'],
        copyToCacheDirectory: true,
      });
      if (!result.canceled && result.assets?.[0]?.uri) {
        const asset = result.assets[0];
        if (asset.size && asset.size > MAX_RECEIPT_FILE_BYTES) {
          safeAlert('檔案過大', '檔案大小超過 20 MB 上限，請選擇較小的 PDF 或圖片檔');
          return;
        }
        setReceiptPhotoUri(asset.uri);
        setReceiptPhotoBase64('');
        setReceiptPhotoMimeType(resolveReceiptMimeType(asset.mimeType, asset.name, asset.uri));
        setReceiptPhotoName(asset.name || '');
        setReceiptPhotoFile(null);
      }
    } catch (e: any) {
      safeAlert('檔案選取錯誤', e?.message || '無法讀取選取的檔案');
    }
  };

  // 📷 生活記事拍照或選取照片／PDF 提示 (菜單、聯絡簿、規格備忘)
  const handlePromptMemoPhotoSource = () => {
    Keyboard.dismiss();
    setReceiptSourceModalMode('memo');
    setReceiptSourceModalVisible(true);
  };

  // 📷 消費收據 / 保固憑證 / PDF 來源選擇 (支出分頁極致瘦身)
  const handlePromptReceiptPhotoSource = () => {
    Keyboard.dismiss();
    setReceiptSourceModalMode('receipt');
    setReceiptSourceModalVisible(true);
  };

  const applyParsedInvoice = React.useCallback((parsed: ParsedInvoiceData) => {
    setIsInvoiceExpanded(true);
    setInvoiceCleared(false);
    if (parsed.invoiceNumber) {
      setInvoiceNumber(parsed.invoiceNumber);
    }
    if (parsed.randomCode) {
      setInvoiceRandomCode(parsed.randomCode);
    }
    if (parsed.sellerTaxId) {
      setInvoiceSellerTaxId(parsed.sellerTaxId);
    }
    // 編輯既有帳目時：僅在原金額為空白或 0 時才自動帶入發票金額，避免無聲覆蓋已記過的金額
    if (parsed.totalAmount && parsed.totalAmount > 0 && (!amountRef.current || Number(amountRef.current) <= 0)) {
      setAmount(String(parsed.totalAmount));
    }
    // 編輯既有帳目時：僅在原交易缺乏日期時才補入發票日期，保留原本的消費日
    if (parsed.invoiceDate && !transaction?.transacted_at) {
      const nextDate = applyInvoiceDatePreservingTime(
        parsed.invoiceDate,
        transactedAtRef.current || transaction?.transacted_at
      );
      if (nextDate) {
        const nextIso = nextDate.toISOString();
        transactedAtRef.current = nextIso;
        setTransactedAt(nextIso);
        setHourStr(String(nextDate.getHours()).padStart(2, '0'));
        setMinuteStr(String(nextDate.getMinutes()).padStart(2, '0'));
      }
    }

    if (parsed.items && parsed.items.length > 0) {
      setScannedInvoiceItems(
        parsed.items.map(i => ({
          name: i.name,
          quantity: i.quantity ?? 1,
          unit_price: i.unitPrice ?? i.amount ?? 0,
          amount: i.amount ?? 0,
        }))
      );
    }

    const existingMerchantTrimmed = (merchantRef.current || '').trim();
    if (parsed.merchantName) {
      const cleanName = cleanBusinessName(parsed.merchantName, parsed.sellerTaxId);
      // 保留既有店家名稱（例如「繼光香香雞」），僅在原本空白時才補入發票營業人
      if (!existingMerchantTrimmed) {
        setMerchant(cleanName);
      }
      if (parsed.sellerTaxId) {
        recordTaxIdMerchant(parsed.sellerTaxId, cleanName);
      }
    } else if (parsed.sellerTaxId) {
      // 若發票包含賣方統編但靜態庫未收錄，非同步背景即時查詢財政部稅籍並僅於空白時補正店家與分類
      const targetTaxId = parsed.sellerTaxId;
      fetchMerchantOnlineByTaxId(targetTaxId, 2500)
        .then(onlineInfo => {
          if (onlineInfo && onlineInfo.name) {
            const cleanName = cleanBusinessName(onlineInfo.name, targetTaxId);
            setMerchant(prev => (prev && prev.trim() ? prev : cleanName));
            recordTaxIdMerchant(targetTaxId, cleanName);
            if (type === 'expense' && !selectedCategoryIdRef.current) {
              const inferredOnlineCatId = inferScannedInvoiceCategoryId(
                {
                  merchantName: cleanName,
                  sellerTaxId: targetTaxId,
                  defaultCategoryName: onlineInfo.defaultCategoryName,
                  items: parsed.items,
                  itemsNote: parsed.itemsNote,
                },
                transactions,
                categories
              );
              if (inferredOnlineCatId) {
                setSelectedCategoryId(inferredOnlineCatId);
              }
            }
          }
        })
        .catch(() => {});
    }

    // 編輯既有帳目時：僅在尚未選擇分類時推斷分類，絕不覆蓋使用者原有分類
    if (type === 'expense' && !selectedCategoryIdRef.current) {
      const inferredCatId = inferScannedInvoiceCategoryId(parsed, transactions, categories);
      if (inferredCatId) {
        setSelectedCategoryId(inferredCatId);
      }
    }

    const rawItemsNote = (parsed.itemsNote || '').trim();
    const noteAppendOptions = {
      existingMerchant: existingMerchantTrimmed,
      invoiceSellerName: parsed.merchantName,
      sellerTaxId: parsed.sellerTaxId,
    };

    if (rawItemsNote || (existingMerchantTrimmed && parsed.merchantName)) {
      setNote(prev => {
        const rawPrev = (prev || '').trim();
        const lastScanned = (lastScannedItemsNoteRef.current || '').trim();

        // 容錯防護：清除先前可能殘留的 "0 $1" 幽靈字串
        const cleanPrev = rawPrev
          .replace(/^0\s*\$1[、\n\s]*/g, '')
          .replace(/[、\n\s]*0\s*\$1/g, '')
          .trim();

        const formattedPreview =
          appendInvoiceItemsToNote(undefined, rawItemsNote, noteAppendOptions).nextNote || '';
        if (!formattedPreview) {
          return cleanPrev;
        }

        // 若本輪編輯已先掃描過（如先掃左碼再掃右碼），直接以最新明細＋抬頭替換上次掃描段落
        if (lastScanned && cleanPrev === lastScanned) {
          lastScannedItemsNoteRef.current = formattedPreview;
          return formattedPreview;
        }
        if (lastScanned && cleanPrev.includes(lastScanned)) {
          lastScannedItemsNoteRef.current = formattedPreview;
          return cleanPrev.replace(lastScanned, formattedPreview);
        }

        const appended = appendInvoiceItemsToNote(cleanPrev, rawItemsNote, noteAppendOptions);
        if (appended.changed && appended.nextNote !== undefined) {
          lastScannedItemsNoteRef.current = formattedPreview;
          return appended.nextNote;
        }
        return cleanPrev;
      });
    }
  }, [type, categories, transactions, recordTaxIdMerchant, transaction?.transacted_at]);

  const handleInvoiceInput = (text: string) => {
    const parsed = parseTaiwanInvoiceQRCode(text, taxIdMerchantMap);
    if (parsed && parsed.isQRCode) {
      applyParsedInvoice(parsed);
      return;
    }
    if (text.trim()) {
      setInvoiceCleared(false);
    }
    setInvoiceNumber(formatInvoiceNumber(text));
  };

  const handleScanSuccess = async (data: ParsedInvoiceData) => {
    let resolvedData = data;
    // 若靜態庫未能比對出店家，且發票具備賣方統編，立即觸發即時線上稅籍登記查詢 (限時 1.8 秒快速超時，絕不卡頓)
    if (!resolvedData.merchantName && resolvedData.sellerTaxId) {
      try {
        const onlineInfo = await fetchMerchantOnlineByTaxId(resolvedData.sellerTaxId, 1800);
        if (onlineInfo?.name) {
          resolvedData = {
            ...resolvedData,
            merchantName: onlineInfo.name,
            defaultCategoryName: resolvedData.defaultCategoryName || onlineInfo.defaultCategoryName,
          };
        }
      } catch {}
    }

    applyParsedInvoice(resolvedData);
    const cleaned = data.invoiceNumber ? formatInvoiceNumber(data.invoiceNumber) : '';
    const dup = cleaned ? transactions.find(t => t.id !== transaction?.id && t.invoice_number && formatInvoiceNumber(t.invoice_number) === cleaned) : null;

    const amountMismatchHint =
      resolvedData.totalAmount &&
      resolvedData.totalAmount > 0 &&
      amountRef.current &&
      Number(amountRef.current) > 0 &&
      Math.round(Number(amountRef.current)) !== Math.round(resolvedData.totalAmount)
        ? `\n\n💡 原記帳金額為 NT$ ${Number(amountRef.current).toLocaleString()}，發票總額為 NT$ ${resolvedData.totalAmount.toLocaleString()}（已保留原金額，如需調整請手動修改）。`
        : '';

    if (dup) {
      const payer = getMemberById(dup.paid_by) || currentUser;
      const dateStr = dup.transacted_at ? dup.transacted_at.split('T')[0] : '';
      safeAlert(
        '⚠️ 偵測到發票重複',
        `發票號碼：${cleaned}\n⚠️ 注意：此張發票已由「${payer.display_name}」於 ${dateStr} 記錄過（${dup.merchant || '消費'} NT$ ${dup.amount.toLocaleString()}）！\n\n系統已為您填入，儲存前請確認是否重複記帳。${amountMismatchHint}`
      );
    } else if (resolvedData.is1DBarcode) {
      safeAlert(
        '長條發票辨識成功',
        `發票號碼：${resolvedData.invoiceNumber}\n對獎期別：${resolvedData.periodLabel || '當期'}\n\n已為您填入發票號碼與對獎期別！\n（傳統收銀機發票條碼無記載金額，請隨手補填消費金額即可完成記帳對獎）`
      );
    } else {
      safeAlert(
        '發票辨識成功',
        `發票號碼：${resolvedData.invoiceNumber || '未包含號碼'}${resolvedData.merchantName ? `\n發票抬頭：${cleanBusinessName(resolvedData.merchantName, resolvedData.sellerTaxId)}` : ''}${resolvedData.totalAmount ? `\n金額：NT$ ${resolvedData.totalAmount.toLocaleString()}` : ''}${resolvedData.items && resolvedData.items.length > 0 ? `\n商品明細：共 ${resolvedData.items.length} 項 (已帶入備註)` : ''}${amountMismatchHint}`
      );
    }
  };

  const handlePasteInvoice = async () => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          let parsed = parseTaiwanInvoiceQRCode(text.trim(), taxIdMerchantMap);
          if (parsed && (parsed.invoiceNumber || parsed.items)) {
            if (!parsed.merchantName && parsed.sellerTaxId) {
              try {
                const onlineInfo = await fetchMerchantOnlineByTaxId(parsed.sellerTaxId, 1800);
                if (onlineInfo?.name) {
                  parsed = {
                    ...parsed,
                    merchantName: onlineInfo.name,
                    defaultCategoryName: parsed.defaultCategoryName || onlineInfo.defaultCategoryName,
                  };
                }
              } catch {}
            }
            applyParsedInvoice(parsed);
            const cleaned = parsed.invoiceNumber ? formatInvoiceNumber(parsed.invoiceNumber) : '';
            const dup = cleaned ? transactions.find(t => t.id !== transaction?.id && t.invoice_number && formatInvoiceNumber(t.invoice_number) === cleaned) : null;
            if (dup) {
              const payer = getMemberById(dup.paid_by) || currentUser;
              const dateStr = dup.transacted_at ? dup.transacted_at.split('T')[0] : '';
              safeAlert(
                '⚠️ 偵測到發票重複',
                `已辨識發票號碼：${cleaned}\n⚠️ 注意：此張發票已由「${payer.display_name}」於 ${dateStr} 記錄過（${dup.merchant || '消費'} NT$ ${dup.amount.toLocaleString()}）！\n\n請確認是否重複記帳。`
              );
            } else if (parsed.is1DBarcode) {
              safeAlert(
                '長條發票解析成功',
                `已成功辨識發票號碼：${parsed.invoiceNumber}\n對獎期別：${parsed.periodLabel || '當期'}\n\n已填入發票號碼，請補填消費金額即可完成記帳！`
              );
            } else {
              safeAlert(
                '發票解析成功',
                `已辨識並帶入發票資訊！\n號碼：${parsed.invoiceNumber || '未包含號碼'}${parsed.merchantName ? `\n店家：${cleanBusinessName(parsed.merchantName)}` : ''}${parsed.totalAmount ? `\n金額：NT$ ${parsed.totalAmount.toLocaleString()}` : ''}`
              );
            }
            return;
          }
          handleInvoiceInput(text.trim());
          const cleaned = formatInvoiceNumber(text.slice(0, 10));
          const dup = cleaned ? transactions.find(t => t.id !== transaction?.id && t.invoice_number && formatInvoiceNumber(t.invoice_number) === cleaned) : null;
          if (dup) {
            const payer = getMemberById(dup.paid_by) || currentUser;
            const dateStr = dup.transacted_at ? dup.transacted_at.split('T')[0] : '';
            safeAlert(
              '⚠️ 偵測到發票重複',
              `已辨識發票號碼：${cleaned}\n⚠️ 注意：此張發票已由「${payer.display_name}」於 ${dateStr} 記錄過（${dup.merchant || '消費'} NT$ ${dup.amount.toLocaleString()}）！`
            );
          } else {
            safeAlert('發票快速帶入', `已辨識發票號碼：${cleaned}`);
          }
          return;
        }
      }
    } catch {}
    safeAlert('發票快速帶入', '請直接於發票號碼輸入框貼上「AB-12345678」或電子發票 QR Code 77 碼文字，系統將自動解析號碼、金額與日期！');
  };

  const invoicePreview = React.useMemo(() => {
    if (!invoiceNumber || !isValidInvoiceNumber(invoiceNumber)) return null;
    const { periodKey, periodLabel } = getInvoicePeriodKey(transactedAt);
    const winning = checkInvoiceWinning(invoiceNumber, periodKey);
    return {
      periodKey,
      periodLabel,
      winning,
    };
  }, [invoiceNumber, transactedAt]);

  // 發票防重複記帳即時偵測（比對全帳本發票號碼，排除自身當前交易）
  const duplicateInvoiceTx = React.useMemo(() => {
    if (!invoiceNumber || !isValidInvoiceNumber(invoiceNumber)) return null;
    const cleaned = formatInvoiceNumber(invoiceNumber);
    return transactions.find(t => {
      if (t.id === transaction?.id || !t.invoice_number) return false;
      return formatInvoiceNumber(t.invoice_number) === cleaned;
    });
  }, [invoiceNumber, transactions, transaction?.id]);

  // 監聽鍵盤高度 (Android, iOS 與 Mobile Web)
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      const h = e?.endCoordinates?.height || 280;
      setKeyboardOffset(h);
      if (activeInputScrollYRef.current !== null) {
        const target = activeInputScrollYRef.current;
        setTimeout(() => {
          scrollViewRef.current?.scrollTo({ y: target, animated: true });
        }, 60);
        setTimeout(() => {
          scrollViewRef.current?.scrollTo({ y: target, animated: true });
        }, 180);
      }
    });

    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardOffset(0);
      activeInputScrollYRef.current = null;
    });

    let removeViewportListener: (() => void | undefined) | undefined;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.visualViewport) {
      const handleViewportResize = () => {
        if (!window.visualViewport) return;
        const windowHeight = window.innerHeight;
        const viewportHeight = window.visualViewport.height;
        const diff = windowHeight - viewportHeight;
        if (diff > 120) {
          setKeyboardOffset(diff);
          if (activeInputScrollYRef.current !== null) {
            const target = activeInputScrollYRef.current;
            setTimeout(() => {
              scrollViewRef.current?.scrollTo({ y: target, animated: true });
            }, 60);
            setTimeout(() => {
              scrollViewRef.current?.scrollTo({ y: target, animated: true });
            }, 180);
          }
        } else {
          setKeyboardOffset(0);
          activeInputScrollYRef.current = null;
        }
      };
      window.visualViewport.addEventListener('resize', handleViewportResize);
      removeViewportListener = () => {
        window.visualViewport?.removeEventListener('resize', handleViewportResize);
      };
    }

    return () => {
      showSub.remove();
      hideSub.remove();
      if (removeViewportListener) removeViewportListener();
    };
  }, []);

  // 各輸入框於 ScrollView 內之 Y 座標（精準平滑滾動，避免強行 scrollToEnd）
  const [discountSectionY, setDiscountSectionY] = useState<number>(0);
  const [transferFeeSectionY, setTransferFeeSectionY] = useState<number>(0);
  const [completionNoteSectionY, setCompletionNoteSectionY] = useState<number>(0);
  const [memoSectionY, setMemoSectionY] = useState<number>(0);
  const [merchantSectionY, setMerchantSectionY] = useState<number>(0);
  const [noteSectionY, setNoteSectionY] = useState<number>(0);

  // 點選輸入框時，平滑滑動至該輸入框所在位置，避免強行 scrollToEnd 導致上方輸入框被頂出可見範圍
  const scrollToInput = (targetY: number, defaultY = 0, delay = 80) => {
    const scrollY = Math.max(0, (targetY > 0 ? targetY : defaultY) - 15);
    activeInputScrollYRef.current = scrollY;
    if (Platform.OS === 'web') return;
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: scrollY, animated: true });
    }, delay);
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: scrollY, animated: true });
    }, 260);
  };

  const dynamicBottomPadding = keyboardOffset > 0
    ? (keyboardOffset + 60)
    : 30;

  // Web 版多行備註保底行數估算，避免 textarea 停在預設高度導致多行文字被裁切
  const webNoteLines = React.useMemo(() => {
    const lines = (note || '').split('\n');
    let total = 0;
    for (const line of lines) {
      let units = 0;
      for (const ch of line) {
        units += ch.charCodeAt(0) > 127 ? 1 : 0.55;
      }
      total += Math.max(1, Math.ceil(units / 18));
    }
    return Math.max(1, total);
  }, [note]);

  const availableCategories = categories.filter(c => c.type === (type === 'transfer' ? 'expense' : type));

  // 分類抽屜內關鍵字搜尋
  const filteredDrawerCategories = React.useMemo(() => {
    if (!categorySearchQuery.trim()) return availableCategories;
    const q = categorySearchQuery.trim().toLowerCase();
    return availableCategories.filter(c => c.name.toLowerCase().includes(q));
  }, [availableCategories, categorySearchQuery]);
  const targetPayerId = paidBy || currentUser?.id;
  // 記錄開啟此明細時原本關聯的卡片或帳戶 ID，確保若該卡在較後方，開窗時自動置頂於首位；若手動切換選取其他卡片，順序保持平穩不跳動
  const initialAccountId = React.useMemo(() => transaction?.account_id || '', [transaction?.id]);

  const creditCards = React.useMemo(
    () => filterAccountsForUser(paymentAccounts, {
      type: 'credit_card',
      currentUser,
      inAdminMode,
      selectedAccountId,
      priorityAccountId: initialAccountId,
      getMemberById,
      targetPayerId,
    }),
    [paymentAccounts, currentUser, inAdminMode, selectedAccountId, initialAccountId, getMemberById, targetPayerId]
  );
  const storedValueCards = React.useMemo(
    () => filterAccountsForUser(paymentAccounts, {
      type: 'stored_value',
      currentUser,
      inAdminMode,
      selectedAccountId,
      priorityAccountId: initialAccountId,
      getMemberById,
      targetPayerId,
    }),
    [paymentAccounts, currentUser, inAdminMode, selectedAccountId, initialAccountId, getMemberById, targetPayerId]
  );
  const bankAccounts = React.useMemo(
    () => filterAccountsForUser(paymentAccounts, {
      type: 'bank',
      currentUser,
      inAdminMode,
      selectedAccountId,
      priorityAccountId: initialAccountId,
      getMemberById,
      targetPayerId,
    }),
    [paymentAccounts, currentUser, inAdminMode, selectedAccountId, initialAccountId, getMemberById, targetPayerId]
  );

  // 取得有效啟用的付款方式清單（現金永遠保留，若當前交易的付款方式被停用，仍保留顯示）
  const activePaymentMethods = React.useMemo(() => {
    const list = paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS;
    const enabled = list.filter(m => m.is_enabled !== false);
    if (!enabled.some(m => m.id === 'cash')) {
      const cashObj = list.find(m => m.id === 'cash') || DEFAULT_PAYMENT_METHODS[0];
      enabled.unshift(cashObj);
    }
    if (paymentMethod && !enabled.some(m => m.id === paymentMethod)) {
      const target = list.find(m => m.id === paymentMethod);
      if (target) enabled.push(target);
    }
    return enabled;
  }, [paymentMethods, paymentMethod]);

  const currentMethodObj = React.useMemo(() => {
    const list = paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS;
    return list.find(m => m.id === paymentMethod);
  }, [paymentMethods, paymentMethod]);

  const supportsCreditCard = currentMethodObj
    ? !!currentMethodObj.supports_credit_card
    : (paymentMethod === 'credit_card' || paymentMethod === 'line_pay' || paymentMethod === 'px_pay' || paymentMethod === 'easycard_pay' || paymentMethod === 'jkopay');

  const isStoredValue = currentMethodObj
    ? (currentMethodObj.type === 'stored_value' || currentMethodObj.id === 'stored_value')
    : paymentMethod === 'stored_value';

  const isBankTransfer = currentMethodObj
    ? (currentMethodObj.type === 'bank' || currentMethodObj.id === 'transfer')
    : paymentMethod === 'transfer';

  // 該筆交易的付款人資料與權限判定（僅付款人為本機使用成員才有權限修改或刪除）
  const txPayerProfile = React.useMemo(() => {
    return transaction?.paid_by ? getMemberById(transaction.paid_by) : undefined;
  }, [transaction?.paid_by, getMemberById]);

  const txPayerName = txPayerProfile?.display_name || transaction?.payer_profile?.display_name || '付款成員';

  const canEdit = React.useMemo(() => {
    if (isReadOnly || currentLedger?.is_read_only) return false;
    if (!transaction || !currentUser?.id) return false;
    // 帳本管理者（在管理員模式下）擁有全域編輯與刪除權限
    if (isOwner) return true;
    const payerId = txPayerProfile ? txPayerProfile.id : transaction.paid_by;
    const isPayerIdMatch = payerId === currentUser.id;
    const isPayerNameMatch = !!txPayerProfile?.display_name && !!currentUser.display_name && txPayerProfile.display_name === currentUser.display_name;
    const isCreatorMatch = !!transaction.creator_id && transaction.creator_id === currentUser.id;
    return Boolean(isPayerIdMatch || isPayerNameMatch || isCreatorMatch);
  }, [transaction, currentUser, txPayerProfile, isOwner, isReadOnly, currentLedger?.is_read_only]);

  // 生活記事允許任何已登入家庭成員回報辦妥說明與操作連動
  const canEditCompletion = React.useMemo(() => {
    if (isReadOnly || currentLedger?.is_read_only) return false;
    if (!transaction || !currentUser?.id) return false;
    if (canEdit) return true;
    if (transaction.type === 'memo') return true;
    return false;
  }, [transaction, currentUser, canEdit, isReadOnly, currentLedger?.is_read_only]);

  const isActiveRecurringTx = React.useMemo(
    () => Boolean(transaction && transaction.type === 'memo' && isRecurringMemo(transaction)),
    [transaction]
  );

  // 他人生活備忘回報模式：僅在進度狀態或回報文字實際發生變動時才顯示「儲存回報」按鈕
  const hasCompletionChanges = React.useMemo(() => {
    if (!transaction || transaction.type !== 'memo' || !canEditCompletion) return false;
    const initialSettled = Boolean(transaction.is_settled);
    const initialNote = isActiveRecurringTx ? '' : (transaction.completion_note || '').trim();
    return isSettled !== initialSettled || completionNote.trim() !== initialNote;
  }, [transaction, canEditCompletion, isSettled, completionNote, isActiveRecurringTx]);

  // 取得生活記事關聯之所有明細項目 (支援多筆支出、收入、轉帳與接力待辦，涵蓋正反向連動)
  const linkedExpenses = React.useMemo<Transaction[]>(() => {
    if (!transaction || transaction.type !== 'memo') return [];
    const list: Transaction[] = [];
    if (linkedTxId) {
      const direct = transactions.find(t => t.id === linkedTxId && t.id !== transaction.id);
      if (direct) list.push(direct);
    }
    transactions.forEach(t => {
      if (
        t.id !== transaction.id &&
        t.linked_transaction_id === transaction.id &&
        !list.some(existing => existing.id === t.id)
      ) {
        list.push(t);
      }
    });
    return list.sort((a, b) => new Date(b.transacted_at || 0).getTime() - new Date(a.transacted_at || 0).getTime());
  }, [transaction, linkedTxId, transactions]);

  const recurringScheduleInfo = React.useMemo(
    () => (transaction && isActiveRecurringTx ? getRecurringMemoScheduleInfo(transaction) : null),
    [transaction, isActiveRecurringTx]
  );

  const checkInRecords = React.useMemo(
    () => (
      transaction?.type === 'memo'
        ? parseRecurringCheckInLog(recurringCheckInLog !== null ? recurringCheckInLog : transaction.completion_note)
        : []
    ),
    [transaction?.type, transaction?.completion_note, recurringCheckInLog]
  );

  const mergeableLegacyMemos = React.useMemo(
    () => (transaction && isActiveRecurringTx ? findMergeableLegacyRecurringMemos(transaction, transactions) : []),
    [transaction, isActiveRecurringTx, transactions]
  );

  // 取得支出/收入/轉帳項目關聯之生活記事項目（支援雙向正反向查找）
  const linkedMemoTx = React.useMemo(() => {
    if (!transaction) return undefined;
    if (transaction.linked_transaction_id) {
      const directMemo = transactions.find(t => t.id === transaction.linked_transaction_id && t.type === 'memo');
      if (directMemo) return directMemo;
    }
    return transactions.find(t => t.type === 'memo' && t.linked_transaction_id === transaction.id);
  }, [transaction, transactions]);

  // 內部轉帳專屬：取得轉入存入目標卡片 (若為加值/轉帳至儲值卡)
  const targetLinkedAccount = React.useMemo(() => {
    if (type !== 'transfer') return undefined;
    const targetId = linkedTxId || transaction?.linked_transaction_id;
    if (targetId) {
      const acc = getAccountById?.(targetId) || paymentAccounts.find(a => a.id === targetId);
      if (acc) return acc;
    }
    // Fallback: 如果加值明細未記 ID，從 note 或 merchant 自動比對儲值卡
    return paymentAccounts.find(a =>
      a.type === 'stored_value' && (
        (note && note.includes(`【${a.name}】`)) ||
        (merchant && merchant.includes(a.name))
      )
    );
  }, [type, linkedTxId, transaction?.linked_transaction_id, getAccountById, paymentAccounts, note, merchant]);

  // 內部轉帳專屬：目標卡片持卡人
  const targetLinkedCardholder = React.useMemo(() => {
    if (!targetLinkedAccount?.user_id) return undefined;
    return getMemberById(targetLinkedAccount.user_id);
  }, [targetLinkedAccount, getMemberById]);

  // 內部轉帳專屬：取得轉入受款成員 (若為發放零用錢等成員間調撥)
  const targetRecipientMember = React.useMemo(() => {
    if (type !== 'transfer') return undefined;
    const recipientId = transaction?.completed_by;
    if (recipientId) {
      return members.find(m => m.id === recipientId) || getMemberById(recipientId);
    }
    return undefined;
  }, [type, transaction?.completed_by, members, getMemberById]);

  // 智慧店家快捷建議標籤列表 (結合自學習 recentMerchants + 分類推薦 + 關鍵字即時比對)
  const suggestedMerchants = React.useMemo(() => {
    const currentCats = categories.filter(c => c.type === (type === 'transfer' ? 'expense' : type));
    const targetCategory = currentCats.find(c => c.id === selectedCategoryId) || currentCats[0];
    const categoryPresets = getCategoryPresetMerchants(targetCategory?.name, type);
    const extraPresets: string[] = [];
    if (note && /茶葉蛋|茶|蛋|咖啡|拿鐵|美式|便當|麵包|飯糰|熱狗|關東煮/i.test(note)) {
      extraPresets.push('7-ELEVEN', '全家便利商店');
    }
    const pool = Array.from(new Set([...extraPresets, ...(recentMerchants || []), ...categoryPresets]));
    const query = (merchant || '').trim().toLowerCase();
    if (!query) {
      return pool.slice(0, 12);
    }
    return pool.filter(m => m.toLowerCase().includes(query)).slice(0, 10);
  }, [categories, type, selectedCategoryId, recentMerchants, merchant, note]);

  const prevVisibleRef = useRef(false);
  const prevTxIdRef = useRef<string | undefined>(undefined);

  // 當 transaction 或 visible 改變時同步資料
  useEffect(() => {
    const justOpened = visible && !prevVisibleRef.current;
    const txChanged = visible && transaction?.id !== prevTxIdRef.current;

    if ((justOpened || txChanged) && transaction) {
      setType(transaction.type);
      setAmount(formatEditableAmountInput(transaction));
      const cat = getCategoryById(transaction.category_id, transaction.category);
      const match = categories.find(c => c.id === transaction.category_id || (cat && (c.id === cat.id || c.name === cat.name)));
      const targetCatId = match?.id || transaction.category_id || cat?.id || '';
      setSelectedCategoryId(targetCatId);
      const canonicalPayer = getMemberById(transaction.paid_by);
      setPaidBy(canonicalPayer ? canonicalPayer.id : (transaction.paid_by || ''));
      setPaymentMethod(transaction.payment_method || 'cash');
      setSelectedAccountId(transaction.account_id || '');
      setMerchant(transaction.merchant || '');
      setInvoiceNumber(transaction.invoice_number || '');
      setInvoiceRandomCode(transaction.invoice_random_code || '');
      setInvoiceSellerTaxId('');
      setScannedInvoiceItems(undefined);
      setIsMergingDuplicate(false);
      setDismissedDuplicatePartnerId('');
      lastScannedItemsNoteRef.current = '';
      setInvoiceCleared(false);
      setLocalCloudReviewedAt(transaction.cloud_reviewed_at);
      setIsMarkingReviewed(false);
      setIsInvoiceExpanded(!!transaction.invoice_number);
      if (transaction.type === 'memo') {
        setAmount('');
        setNote(stripInvoiceTag(transaction.note || ''));
        setIsPinned(isMemoPinned(transaction));
        setShowDiscountPanel(false);
        setDiscountAmount('');
        setTransferFee('0');
        setShowTransferFeePanel(false);
      } else if (transaction.type === 'transfer') {
        const parsedFee = parseTransferFee(transaction.note);
        setAmount(transaction.amount ? String(transaction.amount) : '');
        setNote(stripInvoiceTag(parsedFee.cleanNote));
        setTransferFee(parsedFee.feeAmount > 0 ? String(parsedFee.feeAmount) : '0');
        setShowTransferFeePanel(parsedFee.feeAmount > 0);
        setShowDiscountPanel(false);
        setDiscountAmount('');
      } else {
        setTransferFee('0');
        setShowTransferFeePanel(false);
        const parsedDisc = parseExpenseDiscount(transaction.note);
        setAmount(formatEditableAmountInput(transaction));
        setNote(stripInvoiceTag(parsedDisc.cleanNote));
        if (parsedDisc.hasDiscount) {
          setShowDiscountPanel(true);
          setDiscountAmount(String(parsedDisc.discountAmount));
          setDiscountLabel(parsedDisc.discountLabel);
          setDiscountLabelTouched(true);
          setDiscountCalcMode('already_net');
        } else {
          setShowDiscountPanel(false);
          setDiscountAmount('');
          setDiscountLabel(getRecommendedDiscountLabel(transaction.payment_method));
          setDiscountLabelTouched(false);
          setDiscountCalcMode('subtract');
        }
      }
      const decodedMemo = decodeMemoMerchantTag(transaction.merchant);
      const initialReminder = transaction.reminder_date || decodedMemo.reminderDate || '';
      const initialCal = transaction.reminder_calendar || decodedMemo.reminderCalendar || 'solar';
      const initialRep = transaction.reminder_repeat || decodedMemo.reminderRepeat || 'once';
      const initialRelay = isMemoRelayEnabled(transaction);
      const initialRelayOffset = getMemoRelayOffsetDays(transaction);
      setMemoReminderDate(initialReminder);
      setMemoReminderCalendar(initialCal);
      setMemoReminderRepeat(initialRep);
      setMemoReminderRelay(initialRelay);
      setMemoReminderRelayOffset(initialRelayOffset);
      userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
      baseReminderDateRef.current = (initialRep === 'lunar_1_15' || initialRep === 'lunar_2_16') ? todayYmd : (initialReminder || todayYmd);
      baseReminderCalendarRef.current = (initialRep === 'lunar_1_15' || initialRep === 'lunar_2_16') ? 'solar' : initialCal;
      setMemoReminderTarget(transaction.reminder_target || 'family');
      setReminderPickerInitialMode(initialCal);
      const initialIsActiveRecurring = Boolean(transaction.type === 'memo' && isRecurringMemo(transaction));
      setIsSettled(!!transaction.is_settled);
      setCompletionNote(initialIsActiveRecurring ? '' : (transaction.completion_note || ''));
      setRecurringCheckInLog(transaction.type === 'memo' ? (transaction.completion_note || '') : null);
      setLinkedTxId(transaction.linked_transaction_id || '');
      setShowAllCheckIns(false);
      setShowAllLinkedExpenses(false);
      setIsMergingLegacy(false);
      setReceiptPhotoUri(transaction.image_url || '');
      setReceiptPhotoBase64('');
      setReceiptPhotoMimeType('');
      setReceiptPhotoName('');
      setReceiptPhotoFile(null);
      setReceiptSourceModalVisible(false);
      setViewingPhotoModal(false);
      setReminderDatePickerVisible(false);
      const resetIso = transaction.transacted_at || new Date().toISOString();
      transactedAtRef.current = resetIso;
      setTransactedAt(resetIso);
      const resetDate = new Date(resetIso);
      if (!isNaN(resetDate.getTime())) {
        setHourStr(String(resetDate.getHours()).padStart(2, '0'));
        setMinuteStr(String(resetDate.getMinutes()).padStart(2, '0'));
      }
      setDatePickerVisible(false);
      activeInputScrollYRef.current = null;
      // 開啟或切換明細時強制將捲動視窗歸零至最頂端，避免 Android 原生焦點跳到底部造成上方訊息被切掉
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      const t1 = setTimeout(() => {
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      }, 60);
      const t2 = setTimeout(() => {
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      }, 180);
      prevVisibleRef.current = visible;
      prevTxIdRef.current = transaction?.id;
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
    prevVisibleRef.current = visible;
    prevTxIdRef.current = transaction?.id;
  }, [visible, transaction?.id, getMemberById, categories, getCategoryById]);

  // 切換支出/收入時，若當前分類不屬於新類型，才調整為新類型的第一個分類
  const handleTypeChange = (newType: TransactionType) => {
    setType(newType);
    const activeCats = categories.filter(c => c.type === newType);
    if (!activeCats.some(c => c.id === selectedCategoryId)) {
      if (activeCats[0]) setSelectedCategoryId(activeCats[0].id);
    }
  };

  // 切換付款方式
  const handleMethodChange = (method: PaymentMethod) => {
    setPaymentMethod(method);
    const mObj = (paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS).find(m => m.id === method);
    if (!discountLabelTouched) {
      setDiscountLabel(getRecommendedDiscountLabel(method, mObj?.name));
    }
    const isCc = mObj ? !!mObj.supports_credit_card : (method === 'credit_card' || method === 'line_pay' || method === 'px_pay');
    const isSv = mObj ? (mObj.type === 'stored_value' || mObj.id === 'stored_value') : method === 'stored_value';
    const isBank = mObj ? (mObj.type === 'bank' || mObj.id === 'transfer') : method === 'transfer';

    const isUserAccount = (accUserId?: string | null) => {
      if (!accUserId || !paidBy) return false;
      if (accUserId === paidBy) return true;
      if (getMemberById && getMemberById(accUserId)?.display_name === getMemberById(paidBy)?.display_name) return true;
      return false;
    };

    if (isCc) {
      const userCard = creditCards.find(c => isUserAccount(c.user_id)) || creditCards.find(c => !c.user_id);
      setSelectedAccountId(userCard ? userCard.id : '');
    } else if (isSv) {
      const userCard = storedValueCards.find(c => isUserAccount(c.user_id)) || storedValueCards.find(c => !c.user_id);
      setSelectedAccountId(userCard ? userCard.id : '');
    } else if (isBank) {
      const userBank = bankAccounts.find(a => isUserAccount(a.user_id)) || bankAccounts.find(a => !a.user_id);
      setSelectedAccountId(userBank ? userBank.id : '');
    } else {
      setSelectedAccountId('');
    }
  };

  // 切換付款成員 (智慧同步卡片與付款方式，絕不殘留他人卡片)
  const handleSelectPayer = (newPayerId: string) => {
    setPaidBy(newPayerId);

    const mObj = (paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS).find(m => m.id === paymentMethod);
    const isCc = mObj ? !!mObj.supports_credit_card : (paymentMethod === 'credit_card' || paymentMethod === 'line_pay' || paymentMethod === 'px_pay');
    const isSv = mObj ? (mObj.type === 'stored_value' || mObj.id === 'stored_value') : paymentMethod === 'stored_value';
    const isBank = mObj ? (mObj.type === 'bank' || mObj.id === 'transfer') : paymentMethod === 'transfer';

    if (!isCc && !isSv && !isBank) {
      setSelectedAccountId('');
      return;
    }

    const accType = isCc ? 'credit_card' : (isSv ? 'stored_value' : 'bank');
    const newMemberAccounts = filterAccountsForUser(paymentAccounts, {
      type: accType,
      currentUser,
      inAdminMode,
      selectedAccountId: undefined,
      getMemberById,
      targetPayerId: newPayerId,
    });

    const ownCard = newMemberAccounts.find(a => {
      if (!a.user_id) return false;
      if (a.user_id === newPayerId) return true;
      if (getMemberById && getMemberById(a.user_id)?.display_name === getMemberById(newPayerId)?.display_name) return true;
      return false;
    });

    const publicCard = newMemberAccounts.find(a => !a.user_id);

    if (ownCard) {
      setSelectedAccountId(ownCard.id);
    } else if (publicCard) {
      setSelectedAccountId(publicCard.id);
    } else {
      setSelectedAccountId('');
      if (paymentMethod === 'credit_card' || paymentMethod === 'stored_value') {
        setPaymentMethod('cash');
      }
    }
  };

  const {
    today,
    tomorrow,
    yesterday,
    dayBeforeYesterday,
    todayYmd,
    tomorrowYmd,
  } = useDateAnchors();

  const isSameDay = (d1: Date, d2: Date) =>
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate();

  const origDate = transaction?.transacted_at ? new Date(transaction.transacted_at) : new Date();
  const origDateFormatted = `${origDate.getMonth() + 1}/${origDate.getDate()}`;

  const curDate = transactedAt ? new Date(transactedAt) : origDate;
  const isOriginal = isSameDay(curDate, origDate);
  const isToday = isSameDay(curDate, today);
  const isYesterday = isSameDay(curDate, yesterday);
  const isDayBeforeYesterday = isSameDay(curDate, dayBeforeYesterday);
  const isCustomDate = !isOriginal && !isToday && !isYesterday && !isDayBeforeYesterday;
  const isCustomReminder = !!memoReminderDate && memoReminderDate !== todayYmd && memoReminderDate !== tomorrowYmd;

  const curDateFormattedWithTime = React.useMemo(() => {
    if (isNaN(curDate.getTime())) return '';
    const yyyy = curDate.getFullYear();
    const mm = String(curDate.getMonth() + 1).padStart(2, '0');
    const dd = String(curDate.getDate()).padStart(2, '0');
    const hh = String(curDate.getHours()).padStart(2, '0');
    const min = String(curDate.getMinutes()).padStart(2, '0');
    return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
  }, [curDate]);

  // 當使用者輸入小時
  const handleHourChange = (text: string) => {
    const clean = text.replace(/[^0-9]/g, '').slice(0, 2);
    setHourStr(clean);
    if (clean.length > 0) {
      const h = Math.min(23, Math.max(0, parseInt(clean, 10)));
      const cur = new Date(transactedAt || transaction?.transacted_at || new Date());
      cur.setHours(h);
      setTransactedAt(cur.toISOString());
    }
  };

  const handleHourBlur = () => {
    let h = parseInt(hourStr, 10);
    if (isNaN(h) || h < 0) h = 0;
    if (h > 23) h = 23;
    const formatted = String(h).padStart(2, '0');
    setHourStr(formatted);
    const cur = new Date(transactedAt || transaction?.transacted_at || new Date());
    cur.setHours(h);
    setTransactedAt(cur.toISOString());
  };

  // 當使用者輸入分鐘
  const handleMinuteChange = (text: string) => {
    const clean = text.replace(/[^0-9]/g, '').slice(0, 2);
    setMinuteStr(clean);
    if (clean.length > 0) {
      const m = Math.min(59, Math.max(0, parseInt(clean, 10)));
      const cur = new Date(transactedAt || transaction?.transacted_at || new Date());
      cur.setMinutes(m);
      setTransactedAt(cur.toISOString());
    }
  };

  const handleMinuteBlur = () => {
    let m = parseInt(minuteStr, 10);
    if (isNaN(m) || m < 0) m = 0;
    if (m > 59) m = 59;
    const formatted = String(m).padStart(2, '0');
    setMinuteStr(formatted);
    const cur = new Date(transactedAt || transaction?.transacted_at || new Date());
    cur.setMinutes(m);
    setTransactedAt(cur.toISOString());
  };

  // 設為現在時間
  const handleSetCurrentTime = () => {
    const now = new Date();
    const cur = new Date(transactedAt || transaction?.transacted_at || new Date());
    cur.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    setTransactedAt(cur.toISOString());
    setHourStr(String(now.getHours()).padStart(2, '0'));
    setMinuteStr(String(now.getMinutes()).padStart(2, '0'));
  };

  const setQuickDate = (targetDate: Date) => {
    const cur = new Date(transactedAt || transaction?.transacted_at || new Date());
    const d = new Date(targetDate);
    let h = parseInt(hourStr, 10);
    let m = parseInt(minuteStr, 10);
    if (isNaN(h)) h = cur.getHours();
    if (isNaN(m)) m = cur.getMinutes();
    d.setHours(h, m, 0, 0);
    setTransactedAt(d.toISOString());
  };

  const handleSelectDate = (newDate: Date) => {
    const cur = new Date(transactedAt || transaction?.transacted_at || new Date());
    const d = new Date(newDate);
    let h = parseInt(hourStr, 10);
    let m = parseInt(minuteStr, 10);
    if (isNaN(h)) h = cur.getHours();
    if (isNaN(m)) m = cur.getMinutes();
    d.setHours(h, m, 0, 0);
    setTransactedAt(d.toISOString());
  };

  const renderTimeInputRow = () => (
    <View style={styles.timeInputRow}>
      <View style={styles.timeLabelContainer}>
        <Text style={styles.timeLabelIcon}>🕒</Text>
        <Text style={styles.timeLabelText} maxFontSizeMultiplier={1.12}>發生時間：</Text>
      </View>
      <View style={styles.timeInputsWrapper}>
        <TextInput
          editable={canEdit}
          style={[styles.timeDigitInput, !canEdit && styles.readOnlyTextInput]}
          value={hourStr}
          onChangeText={handleHourChange}
          onBlur={handleHourBlur}
          keyboardType="number-pad"
          maxLength={2}
          placeholder="HH"
          placeholderTextColor="#9CA3AF"
          selectTextOnFocus
        />
        <Text style={styles.timeColonText}>:</Text>
        <TextInput
          editable={canEdit}
          style={[styles.timeDigitInput, !canEdit && styles.readOnlyTextInput]}
          value={minuteStr}
          onChangeText={handleMinuteChange}
          onBlur={handleMinuteBlur}
          keyboardType="number-pad"
          maxLength={2}
          placeholder="mm"
          placeholderTextColor="#9CA3AF"
          selectTextOnFocus
        />
        {canEdit && (
          <TouchableOpacity
            style={styles.timeNowBtn}
            onPress={handleSetCurrentTime}
            activeOpacity={0.7}
          >
            <Text style={styles.timeNowBtnText} maxFontSizeMultiplier={1.08}>設為現在</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  const handleAddCompletionTag = (tag: string) => {
    setCompletionNote((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return tag;
      if (trimmed.includes(tag)) return trimmed;
      return `${trimmed} · ${tag}`;
    });
  };

  const handleLinkExpensePress = async () => {
    if (!transaction) return;
    const noteToSave = completionNote.trim();
    const effectiveCompleter = isActiveRecurringTx
      ? currentUser?.id
      : (isSettled
        ? (transaction.completed_by || currentUser?.id)
        : currentUser?.id);
    const effectiveCompletedAt = isActiveRecurringTx ? new Date().toISOString() : undefined;

    // 立即自動保存使用者剛剛輸入的辦妥說明與狀態，絕不丟失任何輸入內容！
    try {
      if (canEdit) {
        await updateTransaction(transaction.id, {
          note: note.trim() || transaction.note,
          reminder_date: memoReminderDate ? memoReminderDate.trim() : null,
          reminder_calendar: memoReminderDate ? memoReminderCalendar : null,
          reminder_repeat: memoReminderDate ? memoReminderRepeat : null,
          reminder_target: memoReminderTarget || 'family',
          reminder_relay: memoReminderRelay,
          reminder_relay_offset: memoReminderRelay ? (memoReminderRelayOffset === undefined ? null : memoReminderRelayOffset) : null,
          is_settled: true,
          completed_by: effectiveCompleter,
          ...(effectiveCompletedAt ? { completed_at: effectiveCompletedAt } : {}),
          ...(isActiveRecurringTx ? { recurringAction: 'complete_period' as const } : {}),
          completion_note: noteToSave,
        });
      } else if (canEditCompletion) {
        await updateTransaction(transaction.id, {
          is_settled: true,
          completed_by: effectiveCompleter,
          ...(effectiveCompletedAt ? { completed_at: effectiveCompletedAt } : {}),
          ...(isActiveRecurringTx ? { recurringAction: 'complete_period' as const } : {}),
          completion_note: noteToSave,
        });
      }
    } catch (err) {
      console.warn('Auto-save memo before linking expense failed:', err);
    }

    onLinkExpense?.({
      ...transaction,
      note: note.trim() || transaction.note,
      is_settled: true,
      completed_by: effectiveCompleter,
      completion_note: noteToSave || undefined,
    });
  };

  const handleSubmit = async () => {
    if (!transaction || isSubmitting || isUploadingPhoto) return;

    if (!canEdit) {
      if (transaction.type === 'memo' && canEditCompletion) {
        setIsSubmitting(true);
        try {
          const effectiveCompleter = isSettled
            ? (isActiveRecurringTx ? currentUser?.id : (transaction.completed_by || currentUser?.id))
            : undefined;
          const effectiveCompletedAt = isSettled
            ? (isActiveRecurringTx ? new Date().toISOString() : (transaction.completed_at || new Date().toISOString()))
            : undefined;
          const success = await updateTransaction(transaction.id, {
            is_settled: isSettled,
            completed_by: effectiveCompleter,
            completed_at: effectiveCompletedAt,
            ...(isActiveRecurringTx && !isSettled ? {} : { completion_note: completionNote.trim() }),
            ...(isActiveRecurringTx && isSettled ? { recurringAction: 'complete_period' as const } : {}),
            linked_transaction_id: linkedTxId || undefined,
            is_pinned: isSettled ? false : undefined,
          });

          if (success) {
            onClose();
          } else {
            safeAlert('更新失敗', '更新失敗，請檢查網路連線');
          }
        } catch (err: any) {
          safeAlert('更新失敗', err.message || '更新回報時發生錯誤');
        } finally {
          setIsSubmitting(false);
        }
        return;
      }

      const msg = `權限不足：此筆紀錄由「${txPayerName}」記錄，僅本人或帳本管理者有權修改。`;
      safeAlert('權限不足', msg);
      return;
    }

    if (transaction.type === 'memo') {
      if (!note.trim()) {
        safeAlert('請輸入內容', '請輸入記事內容');
        return;
      }
      const canonicalPayer = getMemberById(transaction.paid_by);
      const targetPayer = (memoReminderTarget === 'personal' && transaction.reminder_target !== 'personal' && currentUser?.id)
        ? currentUser.id
        : (paidBy || canonicalPayer?.id || currentUser.id || members[0]?.id);
      setIsSubmitting(true);
      try {
        const existingImageUrl = transaction.image_url || '';
        const hasImageChanged = receiptPhotoUri !== existingImageUrl;
        let finalImageUrl: string | null | undefined = undefined;
        if (hasImageChanged) {
          if (!receiptPhotoUri) {
            finalImageUrl = null;
          } else if (receiptPhotoUri.startsWith('http://') || receiptPhotoUri.startsWith('https://')) {
            finalImageUrl = receiptPhotoUri;
          } else {
            try {
              setIsUploadingPhoto(true);
              finalImageUrl = await uploadReceiptPhoto({
                ledgerId: currentLedger.id,
                uri: receiptPhotoUri,
                base64: receiptPhotoBase64 || undefined,
                mimeType: receiptPhotoMimeType || undefined,
                originalName: receiptPhotoName || undefined,
                file: receiptPhotoFile || undefined,
              });
            } catch (uploadErr: any) {
              if (typeof uploadErr?.message === 'string' && uploadErr.message.includes('20 MB')) {
                safeAlert('檔案過大', uploadErr.message);
                return;
              }
              finalImageUrl = receiptPhotoUri;
            } finally {
              setIsUploadingPhoto(false);
            }
          }
        }

        const uploadedFallbackPdf =
          hasImageChanged &&
          isPdfAttachment &&
          typeof finalImageUrl === 'string' &&
          finalImageUrl.length > 0 &&
          !finalImageUrl.startsWith('http://') &&
          !finalImageUrl.startsWith('https://') &&
          !isDemoLedgerId(currentLedger?.id);

        const isCompletingRecurringPeriod = Boolean(
          isActiveRecurringTx &&
          isSettled &&
          memoReminderDate &&
          memoReminderRepeat !== 'once' &&
          !memoReminderRelay
        );
        const existingLogText = recurringCheckInLog !== null ? recurringCheckInLog : (transaction.completion_note || '');
        const trimmedInputNote = completionNote.trim();
        const manualStopCompletionNote = [existingLogText.trim(), trimmedInputNote].filter(Boolean).join('\n');

        const success = await updateTransaction(transaction.id, {
          amount: 0,
          type: 'memo',
          category_id: transaction.category_id || categories[0]?.id,
          paid_by: targetPayer,
          note: note.trim(),
          ...(hasImageChanged ? { image_url: finalImageUrl } : {}),
          reminder_date: memoReminderDate ? memoReminderDate.trim() : null,
          reminder_calendar: memoReminderDate ? memoReminderCalendar : null,
          reminder_repeat: memoReminderDate ? memoReminderRepeat : null,
          reminder_target: memoReminderTarget || 'family',
          reminder_relay: memoReminderRelay,
          reminder_relay_offset: memoReminderRelay ? (memoReminderRelayOffset === undefined ? null : memoReminderRelayOffset) : null,
          transacted_at: transactedAt || transaction.transacted_at,
          is_settled: isSettled,
          completed_by: isSettled
            ? (isCompletingRecurringPeriod ? currentUser?.id : (transaction.completed_by || currentUser?.id))
            : undefined,
          completed_at: isSettled
            ? (isCompletingRecurringPeriod ? new Date().toISOString() : (transaction.completed_at || new Date().toISOString()))
            : undefined,
          ...(isCompletingRecurringPeriod
            ? {
                recurringAction: 'complete_period' as const,
                completion_note: trimmedInputNote,
              }
            : isActiveRecurringTx && !isSettled
              ? {}
              : isActiveRecurringTx && isSettled
                ? { completion_note: manualStopCompletionNote }
                : { completion_note: trimmedInputNote }),
          linked_transaction_id: linkedTxId || undefined,
          is_pinned: isSettled ? false : isPinned,
        });

        if (success) {
          onClose();
          if (uploadedFallbackPdf) {
            safeAlert('PDF 已暫存本機', 'PDF 憑證雲端上傳逾時，已暫存本機，建議於網路穩定時重新附加。');
          }
        } else {
          safeAlert('更新失敗', '更新失敗，請檢查網路連線');
        }
      } catch (err: any) {
        safeAlert('更新失敗', err.message || '更新記事時發生錯誤');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    const parsedDiscount =
      type === 'expense' && showDiscountPanel ? parseFloat(discountAmount) || 0 : 0;
    const validation = validateTransactionAmountInput({
      rawAmount: amount,
      type: type === 'income' ? 'income' : type === 'transfer' ? 'transfer' : 'expense',
      discountAmount: parsedDiscount,
      discountCalcMode,
    });

    if (!validation.ok) {
      safeAlert(validation.errorTitle, validation.errorMessage);
      return;
    }

    const { finalAmount, finalOriginalAmount } = validation;

    const parsedTransferFeeNum =
      type === 'transfer'
        ? Math.max(0, Math.round((parseFloat(transferFee) || 0) * 100) / 100)
        : 0;
    const oldTransferFeeNum =
      transaction.type === 'transfer' ? parseTransferFee(transaction.note).feeAmount : 0;

    const finalNote =
      type === 'expense' && parsedDiscount > 0
        ? formatExpenseNoteWithDiscount(
            note,
            parsedDiscount,
            discountLabel.trim() || '點數/回饋',
            finalOriginalAmount
          )
        : type === 'transfer'
        ? formatTransferNoteWithFee(note.trim(), parsedTransferFeeNum)
        : note.trim();

    const currentCats = categories.filter(c => c.type === (type === 'transfer' ? 'expense' : type));
    const targetCategory = currentCats.find(c => c.id === selectedCategoryId) || currentCats[0] || categories[0];
    const canonicalPayer = getMemberById(transaction.paid_by);
    const targetPayer = paidBy || canonicalPayer?.id || currentUser.id || members[0]?.id;

    if (!targetCategory) {
      safeAlert('尚未選擇分類', '請先選擇記帳分類');
      return;
    }

    const executeUpdateTransaction = async () => {
      if (isSubmitting || isUploadingPhoto) return;
      setIsSubmitting(true);
      try {
        const existingImageUrl = transaction.image_url || '';
        const hasImageChanged = receiptPhotoUri !== existingImageUrl;
        let finalImageUrl: string | null | undefined = undefined;
        if (hasImageChanged) {
          if (!receiptPhotoUri) {
            finalImageUrl = null;
          } else if (receiptPhotoUri.startsWith('http://') || receiptPhotoUri.startsWith('https://')) {
            finalImageUrl = receiptPhotoUri;
          } else {
            try {
              setIsUploadingPhoto(true);
              finalImageUrl = await uploadReceiptPhoto({
                ledgerId: currentLedger.id,
                uri: receiptPhotoUri,
                base64: receiptPhotoBase64 || undefined,
                mimeType: receiptPhotoMimeType || undefined,
                originalName: receiptPhotoName || undefined,
                file: receiptPhotoFile || undefined,
              });
            } catch (uploadErr: any) {
              if (typeof uploadErr?.message === 'string' && uploadErr.message.includes('20 MB')) {
                safeAlert('檔案過大', uploadErr.message);
                return;
              }
              finalImageUrl = receiptPhotoUri;
            } finally {
              setIsUploadingPhoto(false);
            }
          }
        }

        const uploadedFallbackPdf =
          hasImageChanged &&
          isPdfAttachment &&
          typeof finalImageUrl === 'string' &&
          finalImageUrl.length > 0 &&
          !finalImageUrl.startsWith('http://') &&
          !finalImageUrl.startsWith('https://') &&
          !isDemoLedgerId(currentLedger?.id);

        const hasKeptCloudInvoice =
          !invoiceCleared &&
          !!invoiceNumber.trim() &&
          (transaction.invoice_sync_status === 'matched_cloud' ||
            transaction.invoice_sync_status === 'cloud_imported');

        const success = await updateTransaction(transaction.id, {
          amount: finalAmount,
          type,
          category_id: targetCategory.id,
          paid_by: targetPayer,
          merchant: merchant.trim(),
          payment_method: paymentMethod,
          account_id: selectedAccountId || undefined,
          note: finalNote,
          invoice_number: invoiceNumber.trim(),
          invoice_random_code: invoiceRandomCode.trim(),
          ...(scannedInvoiceItems && scannedInvoiceItems.length > 0
            ? { invoice_items: scannedInvoiceItems }
            : {}),
          ...(hasKeptCloudInvoice
            ? { cloud_reviewed_at: localCloudReviewedAt || new Date().toISOString() }
            : {}),
          ...(hasImageChanged ? { image_url: finalImageUrl } : {}),
          transacted_at: transactedAt || transaction.transacted_at,
        });

        // 自學習記憶：若發票含有賣方統編，記憶此店家名稱至本機資料庫
        if (invoiceSellerTaxId && merchant.trim()) {
          recordTaxIdMerchant(invoiceSellerTaxId, merchant.trim());
        }

        if (success) {
          if (type === 'transfer' && parsedTransferFeeNum !== oldTransferFeeNum) {
            const accId = selectedAccountId || transaction.account_id;
            const fromAcc = accId ? paymentAccounts.find(a => a.id === accId) : undefined;
            if (fromAcc && fromAcc.type !== 'credit_card') {
              const feeDiff = parsedTransferFeeNum - oldTransferFeeNum;
              await updatePaymentAccount(fromAcc.id, {
                balance: Number((fromAcc.balance - feeDiff).toFixed(2)),
              });
            }
          }
          onClose();
          if (uploadedFallbackPdf) {
            safeAlert('PDF 已暫存本機', 'PDF 憑證雲端上傳逾時，已暫存本機，建議於網路穩定時重新附加。');
          }
        } else {
          safeAlert('更新失敗', '更新失敗，請檢查網路連線');
        }
      } catch (err: any) {
        safeAlert('更新失敗', err.message || '更新記帳時發生錯誤');
      } finally {
        setIsSubmitting(false);
      }
    };

    // 發票重複防呆確認彈窗
    if (duplicateInvoiceTx) {
      const payer = getMemberById(duplicateInvoiceTx.paid_by) || currentUser;
      const dateStr = duplicateInvoiceTx.transacted_at ? duplicateInvoiceTx.transacted_at.split('T')[0] : '';
      const promptTitle = '⚠️ 偵測到重複發票';
      const promptMsg = `發票號碼「${formatInvoiceNumber(duplicateInvoiceTx.invoice_number || '')}」已於 ${dateStr} 由「${payer.display_name}」記錄過（${duplicateInvoiceTx.merchant || '消費'} NT$ ${duplicateInvoiceTx.amount.toLocaleString()}）。\n\n確定仍要將此筆紀錄更新為這筆重複發票嗎？`;

      showDialog(promptTitle, promptMsg, [
        { text: '取消返回檢查', style: 'cancel' },
        { text: '確定仍要儲存', style: 'destructive', onPress: executeUpdateTransaction },
      ]);
      return;
    }

    executeUpdateTransaction();
  };

  const handleDelete = () => {
    if (!transaction) return;

    if (!canEdit) {
      const msg = `權限不足：此筆紀錄由「${txPayerName}」記錄，僅本人或帳本管理者有權刪除。`;
      safeAlert('權限不足', msg);
      return;
    }

    const title = transaction.type === 'memo' ? '刪除生活備忘' : '刪除記帳';
    const message = transaction.type === 'memo' ? '確定要刪除這筆生活記事備忘嗎？' : '確定要刪除這筆記帳紀錄嗎？';

    showDialog(title, message, [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: () => {
          deleteTransaction(transaction.id);
          onClose();
        },
      },
    ]);
  };

  const potentialDuplicatePair = React.useMemo(() => {
    if (
      !visible ||
      !transaction ||
      type !== 'expense' ||
      isReadOnly ||
      currentLedger?.is_read_only
    ) {
      return undefined;
    }
    const pair = findPotentialDuplicatePairForTransaction(transaction, transactions, {
      ignoredPairKeys: dismissedDuplicatePairs,
    });
    if (!pair) return undefined;
    if (dismissedDuplicatePartnerId && pair.partner.id === dismissedDuplicatePartnerId) {
      return undefined;
    }
    return pair;
  }, [
    visible,
    transaction,
    type,
    isReadOnly,
    currentLedger?.is_read_only,
    transactions,
    dismissedDuplicatePairs,
    dismissedDuplicatePartnerId,
  ]);

  const canMergeDuplicate = React.useMemo(() => {
    if (!potentialDuplicatePair || isReadOnly || currentLedger?.is_read_only) return false;
    return (
      canModifyTransactionInCurrentMode(
        potentialDuplicatePair.manualTx,
        currentUser,
        inAdminMode,
        getMemberById(potentialDuplicatePair.manualTx.paid_by)
      ) &&
      canModifyTransactionInCurrentMode(
        potentialDuplicatePair.invoiceTx,
        currentUser,
        inAdminMode,
        getMemberById(potentialDuplicatePair.invoiceTx.paid_by)
      )
    );
  }, [potentialDuplicatePair, isReadOnly, currentLedger?.is_read_only, currentUser, inAdminMode, getMemberById]);

  const handleConfirmMergeDuplicate = () => {
    if (!potentialDuplicatePair || !canMergeDuplicate || isMergingDuplicate) return;
    const { manualTx, invoiceTx } = potentialDuplicatePair;
    const manualDate = extractLocalYmdFromIso(manualTx.transacted_at);
    const invDate = extractLocalYmdFromIso(invoiceTx.transacted_at);
    const manualMerchant = manualTx.merchant?.trim() || '未填店家';
    const invMerchant = invoiceTx.merchant?.trim() || '未填店家';
    const invNo = invoiceTx.invoice_number || '';
    const diffIssuerHint =
      manualTx.merchant?.trim() &&
      invoiceTx.merchant?.trim() &&
      !areInvoiceMerchantsEquivalent(manualTx.merchant, invoiceTx.merchant)
        ? `\n• 備註將自動附記開立抬頭（${cleanBusinessName(invoiceTx.merchant) || invoiceTx.merchant.trim()}）`
        : '';
    const backfillMerchantName =
      !manualTx.merchant?.trim() && invoiceTx.merchant?.trim()
        ? invoiceTx.merchant.trim()
        : '';
    const backfillMerchantHint = backfillMerchantName
      ? `\n• 原記帳未填店家，合併後將自動補填店家「${backfillMerchantName}」`
      : '';
    const mergedMerchant = manualTx.merchant?.trim() || invoiceTx.merchant?.trim() || '未填店家';

    showConfirm(
      '🔗 合併重複消費為同一筆',
      `將保留以下原本記帳（完整保留分類、付款方式與個人備註）：\n✅ ${manualDate} · ${manualMerchant}（NT$ ${Number(manualTx.amount).toLocaleString()}）\n\n並補入這筆的發票（${invNo}）與商品明細，之後刪除重複紀錄：\n🗑️ ${invDate} · ${invMerchant}（NT$ ${Number(invoiceTx.amount).toLocaleString()}）${diffIssuerHint}${backfillMerchantHint}\n\n確定要合併為同一筆嗎？`,
      async () => {
        setIsMergingDuplicate(true);
        try {
          const updates = buildMergeDuplicateInvoiceToManualUpdates(invoiceTx, manualTx);
          const ok = await updateTransaction(manualTx.id, {
            ...updates,
            skipRecordMerchant: true,
          });
          if (!ok) {
            safeAlert('合併失敗', '更新保留的記帳紀錄時發生錯誤，尚未刪除任何資料。');
            return;
          }
          await deleteTransaction(invoiceTx.id, { source: 'duplicate_merge' });
          onClose();
          safeAlert(
            '🔗 已合併為同一筆消費',
            `已將發票（${invNo}）與商品明細補入「${mergedMerchant}（NT$ ${Number(manualTx.amount).toLocaleString()}）」，並移除重複紀錄！`
          );
        } catch (err: any) {
          safeAlert('合併失敗', err?.message || '合併過程中發生未知錯誤');
        } finally {
          setIsMergingDuplicate(false);
        }
      }
    );
  };

  if (!transaction) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      onShow={() => scrollViewRef.current?.scrollTo({ y: 0, animated: false })}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <View style={styles.sheet}>
          {/* 頂部把手與標題 */}
          <View style={styles.header}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.title} maxFontSizeMultiplier={1.15}>
                  {canEdit
                    ? (transaction.type === 'memo' ? '📝 編輯生活備忘' : transaction.type === 'transfer' ? '⇄ 編輯內部轉帳' : '✏️ 編輯記帳明細')
                    : (transaction.type === 'memo' ? '👀 生活備忘' : transaction.type === 'transfer' ? '👀 內部轉帳' : '👀 記帳明細')}
                </Text>
                {!canEdit && (
                  <View style={styles.readOnlyBadge}>
                    <Text style={styles.readOnlyBadgeText} maxFontSizeMultiplier={1.08}>
                      {transaction.type === 'memo' && canEditCompletion ? '🔒 僅限回報' : '🔒 唯讀模式'}
                    </Text>
                  </View>
                )}
              </View>
              <Text style={styles.headerDateBadge} maxFontSizeMultiplier={1.15}>
                發生時間：{curDateFormattedWithTime}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            ref={scrollViewRef}
            showsVerticalScrollIndicator={false}
            style={styles.scrollArea}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: dynamicBottomPadding },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {!canEdit && (
              <View style={styles.readOnlyTopBanner}>
                <View style={styles.readOnlyTopBannerHeader}>
                  <Text style={styles.readOnlyTopBannerIcon}>🔒</Text>
                  <Text style={styles.readOnlyTopBannerTitle} maxFontSizeMultiplier={1.15}>
                    {(isReadOnly || currentLedger?.is_read_only)
                      ? '唯讀封存保護中'
                      : transaction.type === 'memo' && canEditCompletion
                        ? '備忘內容唯讀（可協助回報進度）'
                        : '此明細處於唯讀狀態 (純瀏覽)'}
                  </Text>
                </View>
                <Text style={styles.readOnlyTopBannerDesc} maxFontSizeMultiplier={1.08}>
                  {(isReadOnly || currentLedger?.is_read_only)
                    ? '此帳本已開啟唯讀模式，所有歷史明細僅供查詢與統計，無法修改或刪除。'
                    : transaction.type === 'memo'
                      ? canEditCompletion
                        ? `此生活記事記錄人為「${txPayerName}」，內容僅本人、代記帳人或管理員可修改；您可切換下方進度協助辦妥與填寫回報。`
                        : `此生活記事記錄人為「${txPayerName}」，僅本人、代記帳人或帳本管理員具有編輯權限。`
                      : `此紀錄出資付款人為「${txPayerName}」，僅付款人本人、代記帳人或帳本管理員具有編輯權限。`}
                </Text>
              </View>
            )}
            {transaction.type === 'memo' ? (
              <>
                {/* 待辦事項進度狀態切換 */}
                <View style={styles.memoStatusContainer}>
                  <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>待辦進度狀態</Text>
                  <View style={styles.memoStatusRow}>
                    <TouchableOpacity
                      disabled={!canEdit && !canEditCompletion}
                      style={[styles.memoStatusChip, !isSettled && styles.memoStatusChipActivePending]}
                      onPress={() => setIsSettled(false)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.memoStatusChipText, !isSettled && styles.memoStatusChipTextActivePending]}>
                        ⚪ 待辦進行中
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      disabled={!canEdit && !canEditCompletion}
                      style={[styles.memoStatusChip, isSettled && styles.memoStatusChipActiveCompleted]}
                      onPress={() => setIsSettled(true)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.memoStatusChipText, isSettled && styles.memoStatusChipTextActiveCompleted]}>
                        ✓ 已完成辦妥
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {isSettled && (
                    <Text style={styles.memoCompleterHint} maxFontSizeMultiplier={1.08}>
                      {isActiveRecurringTx
                        ? `✓ 儲存後將登記由 ${currentUser?.display_name || '本人'} 完成本期打卡並推進下期`
                        : transaction.completed_by
                          ? `✓ 由 ${getMemberById(transaction.completed_by)?.display_name || '家庭成員'}${formatMemoCompletedTime(transaction.completed_at, transaction.updated_at) ? ` 於 ${formatMemoCompletedTime(transaction.completed_at, transaction.updated_at)}` : ''} 打勾辦妥`
                          : `✓ 儲存後將標記由 ${currentUser?.display_name || '本人'} 辦妥`}
                    </Text>
                  )}
                </View>

                {/* 🔄 近期打卡紀錄 & 週期快捷操作（方案 A 單筆原地推進） */}
                {(isActiveRecurringTx || checkInRecords.length > 0) && (
                  <View style={styles.recurringCheckInContainer}>
                    <View style={styles.sectionLabelRow}>
                      <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.12}>
                        🕒 近期打卡紀錄{checkInRecords.length > 0 ? `（共 ${checkInRecords.length} 次）` : ''}
                      </Text>
                      {recurringScheduleInfo?.isGraceOverdue && (
                        <Text style={styles.recurringGraceWarnText} maxFontSizeMultiplier={1.05}>
                          ⚠️ 逾期 {recurringScheduleInfo.overdueDays} 天
                        </Text>
                      )}
                    </View>

                    {checkInRecords.length === 0 ? (
                      <Text style={styles.recurringEmptyCheckInText} maxFontSizeMultiplier={1.08}>
                        尚無打卡紀錄；每次辦妥後會自動留在此處（最多保留最近 20 次），不新增重複卡片。
                      </Text>
                    ) : (
                      <>
                        {(showAllCheckIns ? checkInRecords : checkInRecords.slice(0, 3)).map((rec, idx) => {
                          const disp = formatCheckInRecordDisplay(rec);
                          const isLatest = idx === 0;
                          return (
                            <View key={`${rec.dateYmd}-${rec.memberName}-${idx}`} style={styles.recurringCheckInRow}>
                              <View style={styles.recurringCheckInInfo}>
                                <Text style={styles.recurringCheckInTitle} maxFontSizeMultiplier={1.08}>
                                  ✓ {disp.dateText} · {disp.memberName}辦妥{disp.periodLabel ? `（${disp.periodLabel}）` : ''}
                                </Text>
                                {!!disp.note && (
                                  <Text style={styles.recurringCheckInNote} maxFontSizeMultiplier={1.06}>
                                    {disp.note}
                                  </Text>
                                )}
                              </View>
                              {isLatest && isActiveRecurringTx && (canEdit || canEditCompletion) && (
                                <TouchableOpacity
                                  style={styles.recurringUndoBtn}
                                  activeOpacity={0.75}
                                  onPress={() => {
                                    showConfirm(
                                      '撤銷最近一次打卡？',
                                      `將移除「${disp.dateText} ${disp.memberName}辦妥」並退回原期提醒日，更早的歷史紀錄都會完整保留。`,
                                      async () => {
                                        const ok = await updateTransaction(transaction.id, {
                                          recurringAction: 'undo_latest_checkin',
                                        });
                                        if (ok) {
                                          const remaining = checkInRecords.slice(1).map(r => r.rawLine).join('\n');
                                          setRecurringCheckInLog(remaining);
                                          if (rec.periodYmd) {
                                            setMemoReminderDate(rec.periodYmd);
                                          }
                                        }
                                      },
                                      undefined,
                                      { confirmText: '撤銷此次打卡', cancelText: '保留' }
                                    );
                                  }}
                                >
                                  <Text style={styles.recurringUndoBtnText} maxFontSizeMultiplier={1.06}>↩️ 撤銷</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          );
                        })}
                        {checkInRecords.length > 3 && (
                          <TouchableOpacity
                            style={styles.recurringExpandBtn}
                            onPress={() => setShowAllCheckIns(prev => !prev)}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.recurringExpandBtnText} maxFontSizeMultiplier={1.06}>
                              {showAllCheckIns ? '收起 ▴' : `展開全部 ${checkInRecords.length} 筆 ▾`}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </>
                    )}

                    {isActiveRecurringTx && (canEdit || canEditCompletion) && (
                      <View style={styles.recurringQuickActionRow}>
                        <TouchableOpacity
                          style={styles.recurringQuickActionBtn}
                          activeOpacity={0.75}
                          onPress={async () => {
                            const nextYmd = recurringScheduleInfo?.nextYmd;
                            const ok = await updateTransaction(transaction.id, {
                              recurringAction: 'skip_period',
                            });
                            if (ok && nextYmd) {
                              setMemoReminderDate(nextYmd);
                            }
                          }}
                        >
                          <Text style={styles.recurringQuickActionBtnText} maxFontSizeMultiplier={1.06}>
                            ⏭️ 略過本期
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.recurringQuickStopBtn}
                          activeOpacity={0.75}
                          onPress={() => {
                            showConfirm(
                              '停止週期並結案？',
                              '確定要結束這項週期提醒嗎？結案後將移至已辦妥歸檔，不再自動提醒（既有打卡紀錄仍會保留）。',
                              async () => {
                                const ok = await updateTransaction(transaction.id, {
                                  recurringAction: 'stop_and_settle',
                                  completed_by: currentUser?.id,
                                });
                                if (ok) {
                                  setMemoReminderRepeat('once');
                                  setIsSettled(true);
                                  onClose();
                                }
                              },
                              undefined,
                              { confirmText: '停止並結案', cancelText: '再想想' }
                            );
                          }}
                        >
                          <Text style={styles.recurringQuickStopBtnText} maxFontSizeMultiplier={1.06}>
                            🛑 停止週期並結案
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {isActiveRecurringTx && canEdit && mergeableLegacyMemos.length > 0 && (
                      <View style={styles.recurringLegacyMergeBox}>
                        <Text style={styles.recurringLegacyMergeHint} maxFontSizeMultiplier={1.06}>
                          🧹 偵測到 {mergeableLegacyMemos.length} 筆同主題的舊重複已辦妥卡（不含照片與連動收支）。
                        </Text>
                        <TouchableOpacity
                          style={[styles.recurringLegacyMergeBtn, isMergingLegacy && { opacity: 0.6 }]}
                          disabled={isMergingLegacy}
                          activeOpacity={0.8}
                          onPress={() => {
                            showConfirm(
                              `整併 ${mergeableLegacyMemos.length} 筆舊歷史卡？`,
                              '將把這些舊卡的辦妥日期、成員與備註收進上方「近期打卡紀錄」（最多 20 筆），並將舊卡安全移至「交易回收桶」（30 天內可還原）。有連動記帳或收據照片的卡片完全不會動到。',
                              async () => {
                                setIsMergingLegacy(true);
                                try {
                                  const res = await mergeLegacyRecurringMemos(transaction.id);
                                  if (res.mergedCount > 0) {
                                    onClose();
                                  }
                                } finally {
                                  setIsMergingLegacy(false);
                                }
                              },
                              undefined,
                              { confirmText: '確認整併', cancelText: '先不用' }
                            );
                          }}
                        >
                          <Text style={styles.recurringLegacyMergeBtnText} maxFontSizeMultiplier={1.08}>
                            {isMergingLegacy ? '整併中...' : `🧹 整併 ${mergeableLegacyMemos.length} 筆舊歷史卡`}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                )}

                {/* 辦妥補充說明 / 回報備註 (辦妥時顯示) */}
                {isSettled && (
                  <View
                    style={styles.completionNoteContainer}
                    onLayout={(e) => setCompletionNoteSectionY(e.nativeEvent.layout.y)}
                  >
                    <View style={styles.sectionLabelRow}>
                      <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>💬 辦妥補充說明 / 回報 (選填)</Text>
                      {keyboardOffset > 0 && (
                        <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Text style={styles.dismissKeyboardText} maxFontSizeMultiplier={1.08}>收起鍵盤 ▾</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    {(canEdit || canEditCompletion) ? (
                      <>
                        <TextInput
                          style={styles.completionNoteInput}
                          multiline
                          numberOfLines={3}
                          placeholder="例如：已在全聯買齊、發票放客廳鞋櫃..."
                          placeholderTextColor={colors.text.muted}
                          value={completionNote}
                          onChangeText={setCompletionNote}
                          onFocus={() => scrollToInput(completionNoteSectionY, 70)}
                          textAlignVertical="top"
                          maxFontSizeMultiplier={1.12}
                        />
                        <View style={styles.completionQuickTagsRow}>
                          {QUICK_COMPLETION_TAGS.map((tag) => (
                            <TouchableOpacity
                              key={tag}
                              style={styles.completionQuickTagChip}
                              onPress={() => handleAddCompletionTag(tag)}
                              activeOpacity={0.7}
                            >
                              <Text style={styles.completionQuickTagChipText} maxFontSizeMultiplier={1.06}>+ {tag}</Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </>
                    ) : (
                      <View style={styles.memoContentReadOnlyCardCompact}>
                        <Text
                          style={styles.memoContentReadOnlyText}
                          selectable={Platform.OS === 'web'}
                          maxFontSizeMultiplier={1.12}
                        >
                          {completionNote.trim() || '無補充說明'}
                        </Text>
                      </View>
                    )}
                  </View>
                )}

                {/* 💳 連動紀錄區塊 (辦妥時，或進行中週期記事有連動紀錄時顯示；超過 3 筆可展開/收起) */}
                {(isSettled || linkedExpenses.length > 0 || ((canEdit || canEditCompletion) && !isActiveRecurringTx)) && (
                  <View style={styles.linkedExpenseContainer}>
                    {linkedExpenses.length > 0 ? (
                      <>
                        <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>
                          {(() => {
                            const getSingleLabel = (tx: Transaction) =>
                              tx.type === 'income'
                                ? '💵 連動收入紀錄'
                                : tx.type === 'transfer'
                                ? '⇄ 連動轉帳紀錄'
                                : tx.type === 'memo'
                                ? '📝 連動接力待辦'
                                : '💳 連動支出紀錄';
                            if (linkedExpenses.length === 1) {
                              return getSingleLabel(linkedExpenses[0]);
                            }
                            const firstType = linkedExpenses[0].type;
                            const sameType = linkedExpenses.every(tx => tx.type === firstType);
                            const baseTitle = sameType ? getSingleLabel(linkedExpenses[0]) : '🔗 連動紀錄';
                            const hasFinancialTx = linkedExpenses.some(tx => tx.type !== 'memo');
                            if (hasFinancialTx) {
                              const totalLinkedAmount = linkedExpenses.reduce(
                                (sum, tx) => sum + (tx.type === 'memo' ? 0 : Number(tx.amount) || 0),
                                0
                              );
                              return `${baseTitle}（共 ${linkedExpenses.length} 筆 · 合計 NT$ ${totalLinkedAmount.toLocaleString('zh-TW')}）`;
                            }
                            return `${baseTitle}（共 ${linkedExpenses.length} 筆）`;
                          })()}
                        </Text>
                        {(showAllLinkedExpenses ? linkedExpenses : linkedExpenses.slice(0, 3)).map((linkedItem, idx) => (
                          <View
                            key={linkedItem.id}
                            style={[styles.linkedExpenseCard, idx > 0 && styles.linkedExpenseCardSpaced]}
                          >
                            <View style={styles.linkedExpenseHeader}>
                              <View style={styles.linkedExpenseInfo}>
                                <Text style={styles.linkedExpenseTitle} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                                  {linkedItem.type === 'memo'
                                    ? (parseMemoNote(linkedItem.note).title || linkedItem.note)
                                    : (linkedItem.merchant || linkedItem.category?.name || (linkedItem.type === 'income' ? '收入記帳' : linkedItem.type === 'transfer' ? '轉帳記錄' : '支出記帳'))}
                                </Text>
                                <Text style={styles.linkedExpenseSubtitle} numberOfLines={1}>
                                  {(() => {
                                    if (linkedItem.type === 'memo') {
                                      return `生活待辦 · ${getMemberById(linkedItem.paid_by)?.display_name || '成員'} 記錄`;
                                    }
                                    const payLabel = formatPaymentLabel(
                                      linkedItem.payment_method,
                                      linkedItem.payment_account || (linkedItem.account_id ? getAccountById?.(linkedItem.account_id) : undefined),
                                      paymentMethods
                                    ).text;
                                    const memberName = getMemberById(linkedItem.paid_by)?.display_name || '成員';
                                    if (linkedItem.type === 'transfer') {
                                      return `${payLabel} · ${memberName} 轉帳`;
                                    }
                                    if (linkedItem.type === 'income') {
                                      return `${payLabel} · ${memberName} 收款`;
                                    }
                                    return `${payLabel} · ${memberName} 付款`;
                                  })()}
                                </Text>
                              </View>
                              <Text
                                style={[
                                  styles.linkedExpenseAmount,
                                  linkedItem.type === 'income' && { color: isDark ? '#34D399' : '#059669' },
                                  linkedItem.type === 'transfer' && { color: isDark ? '#818CF8' : '#4F46E5' },
                                  linkedItem.type === 'memo' && { color: isDark ? '#A78BFA' : '#7C3AED', fontSize: 13 },
                                ]}
                                maxFontSizeMultiplier={1.12}
                              >
                                {linkedItem.type === 'income'
                                  ? `+ NT$ ${Number(linkedItem.amount).toLocaleString('zh-TW')}`
                                  : linkedItem.type === 'transfer'
                                  ? `⇄ NT$ ${Number(linkedItem.amount).toLocaleString('zh-TW')}`
                                  : linkedItem.type === 'memo'
                                  ? '接力待辦'
                                  : `- NT$ ${Number(linkedItem.amount).toLocaleString('zh-TW')}`}
                              </Text>
                            </View>
                            <View style={styles.linkedExpenseActions}>
                              <TouchableOpacity
                                style={styles.linkedExpenseActionBtn}
                                onPress={() => onOpenLinkedExpense?.(linkedItem)}
                                activeOpacity={0.7}
                              >
                                <Text style={styles.linkedExpenseActionBtnText} maxFontSizeMultiplier={1.08}>
                                  {linkedItem.type === 'memo' ? '查看接力待辦明細 ›' : '查看 / 編輯記帳明細 ›'}
                                </Text>
                              </TouchableOpacity>
                              {(canEdit || canEditCompletion) && (
                                <TouchableOpacity
                                  style={styles.linkedExpenseUnlinkBtn}
                                  onPress={() => {
                                    showConfirm(
                                      '解除連動確認',
                                      '解除連動後，這筆生活待辦與該筆記帳將不再相互關聯，但記帳紀錄仍會保留。確定解除嗎？',
                                      async () => {
                                        const remaining = linkedExpenses.filter(item => item.id !== linkedItem.id);
                                        const isPrimaryTarget = linkedTxId === linkedItem.id || transaction.linked_transaction_id === linkedItem.id;
                                        const nextPrimaryId = isPrimaryTarget ? (remaining[0]?.id || '') : linkedTxId;
                                        if (isPrimaryTarget) {
                                          setLinkedTxId(nextPrimaryId);
                                          await updateTransaction(transaction.id, { linked_transaction_id: nextPrimaryId });
                                        }
                                        if (linkedItem.linked_transaction_id === transaction.id) {
                                          await updateTransaction(linkedItem.id, { linked_transaction_id: '' });
                                        }
                                      }
                                    );
                                  }}
                                  activeOpacity={0.7}
                                >
                                  <Text style={styles.linkedExpenseUnlinkBtnText} maxFontSizeMultiplier={1.08}>解除連動 ✕</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          </View>
                        ))}
                        {linkedExpenses.length > 3 && (
                          <TouchableOpacity
                            style={styles.recurringExpandBtn}
                            onPress={() => setShowAllLinkedExpenses(prev => !prev)}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.recurringExpandBtnText} maxFontSizeMultiplier={1.06}>
                              {showAllLinkedExpenses ? '收起 ▴' : `展開全部 ${linkedExpenses.length} 筆 ▾`}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </>
                    ) : (
                      (canEdit || canEditCompletion) && (
                        <TouchableOpacity
                          style={styles.linkExpenseBtn}
                          onPress={handleLinkExpensePress}
                          activeOpacity={0.8}
                        >
                          <View style={styles.linkExpenseBtnCol}>
                            <Text style={styles.linkExpenseBtnText} maxFontSizeMultiplier={1.15}>
                              💰 連動記帳 / 轉帳 / 接力待辦
                            </Text>
                            <Text style={styles.linkExpenseBtnDesc} maxFontSizeMultiplier={1.06}>
                              支援支出、收入、轉帳發零用錢或接續下一則待辦，雙向綁定紀錄
                            </Text>
                          </View>
                          <Text style={styles.linkExpenseBtnArrow}>›</Text>
                        </TouchableOpacity>
                      )
                    )}
                  </View>
                )}

                {/* 記事內容多行輸入框 */}
                <View onLayout={(e) => setMemoSectionY(e.nativeEvent.layout.y)}>
                  <View style={styles.sectionLabelRow}>
                    <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>記事內容與備忘</Text>
                    <View style={styles.memoHeaderActionRow}>
                      {/* 📌 置頂重要記事切換 */}
                      {canEdit && !isSettled && (
                        activeCollabBadge ? (
                          <TouchableOpacity
                            style={styles.memoHeaderPinBadgeAuto}
                            onPress={() => safeAlert(activeCollabBadge.boardName, activeCollabBadge.description)}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            activeOpacity={0.75}
                          >
                            <Text style={styles.memoHeaderPinTextAuto} numberOfLines={1} maxFontSizeMultiplier={1.05}>
                              {activeCollabBadge.shortLabel}
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <TouchableOpacity
                            style={[styles.memoHeaderPinBtn, isPinned && styles.memoHeaderPinBtnActive]}
                            onPress={() => {
                              if (!isPinned) {
                                const quota = checkMemoPinQuota(transactions, {
                                  targetScope: memoReminderTarget,
                                  memberId: memoReminderTarget === 'personal' ? (currentUser?.id || paidBy || transaction.paid_by) : ((paidBy || transaction.paid_by) || currentUser?.id),
                                  excludeTxId: transaction.id,
                                });
                                if (!quota.canPin) {
                                  safeAlert(
                                    memoReminderTarget === 'personal' ? '個人置頂已達上限' : '全家置頂已達上限',
                                    quota.errorMessage || '置頂已達 5 筆上限，請先辦妥或取消現有置頂事項。'
                                  );
                                  return;
                                }
                              }
                              setIsPinned(!isPinned);
                            }}
                            activeOpacity={0.7}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          >
                            <Text style={[styles.memoHeaderPinText, isPinned && styles.memoHeaderPinTextActive]} maxFontSizeMultiplier={1.08}>
                              📌 {isPinned ? '已置頂' : '置頂'}
                            </Text>
                          </TouchableOpacity>
                        )
                      )}
                      {keyboardOffset > 0 && (
                        <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Text style={styles.dismissKeyboardText} maxFontSizeMultiplier={1.08}>收起鍵盤 ▾</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                  {canEdit ? (
                    <TextInput
                      style={styles.memoContentInput}
                      multiline
                      numberOfLines={7}
                      placeholder="記錄今天的事情、靈感、採買備忘或家庭待辦..."
                      placeholderTextColor="#9CA3AF"
                      value={note}
                      onChangeText={(text) => setNote(handleChecklistInput(note, text))}
                      onFocus={() => scrollToInput(memoSectionY, isSettled ? 220 : 70)}
                      textAlignVertical="top"
                      maxFontSizeMultiplier={1.15}
                    />
                  ) : (
                    <View style={styles.memoContentReadOnlyCard}>
                      <Text
                        style={styles.memoContentReadOnlyText}
                        selectable={Platform.OS === 'web'}
                        maxFontSizeMultiplier={1.15}
                      >
                        {note.trim() || '無記事內容'}
                      </Text>
                    </View>
                  )}

                  {/* 🛠️ 輸入框常駐編輯操作列 (待辦 / 標籤 / 範本快選 / 📷 純圖示拍照選圖) */}
                  {canEdit && (
                    <View style={styles.memoEditorToolbar}>
                      <TouchableOpacity
                        style={styles.memoToolbarBtnChecklist}
                        onPress={() => setNote(prev => insertChecklistCheckbox(prev))}
                        activeOpacity={0.7}
                      >
                        <View style={styles.memoToolbarCheckBox}>
                          <Text style={styles.memoToolbarCheckMark}>✓</Text>
                        </View>
                        <Text style={styles.memoToolbarBtnText} maxFontSizeMultiplier={1.08}>+待辦</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.memoToolbarBtn, !!activeMemoTag && styles.memoToolbarBtnActive]}
                        onPress={() => setIsMemoTagDrawerOpen(true)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.memoToolbarBtnIcon}>🏷️</Text>
                        <Text
                          style={[styles.memoToolbarBtnText, !!activeMemoTag && styles.memoToolbarBtnTextActive]}
                          numberOfLines={1}
                          ellipsizeMode="tail"
                          maxFontSizeMultiplier={1.08}
                        >
                          {getMemoTagDisplayLabel(activeMemoTag)}▾
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.memoToolbarBtn, !!activeQuickBuilder && styles.memoToolbarBtnHighlight]}
                        onPress={() => {
                          setHasManualBuilderDomainOverride(false);
                          if (activeQuickBuilder) {
                            setMemoDrawerTab('quickBuilder');
                            setSelectedBuilderDomain(activeQuickBuilder.domain);
                          } else {
                            setMemoDrawerTab('templates');
                          }
                          setIsMemoTemplateDrawerOpen(true);
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.memoToolbarBtnIcon}>{activeQuickBuilder ? '🪄' : '📋'}</Text>
                        <Text
                          style={[styles.memoToolbarBtnText, !!activeQuickBuilder && styles.memoToolbarBtnTextHighlight]}
                          numberOfLines={1}
                          ellipsizeMode="tail"
                          maxFontSizeMultiplier={1.08}
                        >
                          {activeQuickBuilder ? activeQuickBuilder.shortToggleLabel.replace('⚡ ', '') : '範本快選'}▾
                        </Text>
                      </TouchableOpacity>

                      {/* 📷 純圖示拍照/相簿/PDF 按鈕 (菜單/聯絡簿/型號速記) */}
                      <TouchableOpacity
                        style={[styles.memoToolbarBtnCamera, !!receiptPhotoUri && styles.memoToolbarBtnCameraActive]}
                        onPress={handlePromptMemoPhotoSource}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.memoToolbarBtnCameraIcon}>{isPdfAttachment ? '📄' : '📷'}</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {/* 💡 空白記事時顯示輕量協作看板引導列（輸入內容或選擇標籤後自動隱藏） */}
                  {canEdit && note.trim().length === 0 && (
                    <TouchableOpacity
                      style={styles.memoCollabHintBar}
                      onPress={() => setIsMemoTagDrawerOpen(true)}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.memoCollabHintText} maxFontSizeMultiplier={1.08}>
                        💡 點「🏷️ 分類標籤」啟用六大協作看板
                      </Text>
                    </TouchableOpacity>
                  )}

                  {/* 📢 家庭留言專屬設定面板（重要程度／指定通知對象／常用快選） */}
                  {activeCollabBadge?.mode === 'notice' && canEdit && (
                    <FamilyNoticeEditorPanel
                      note={note}
                      onChangeNote={(updater) => setNote((prev) => updater(prev))}
                      members={members || []}
                      senderId={paidBy || transaction?.paid_by || currentUser?.id}
                      senderProfile={
                        (members || []).find((m) => m.id === (paidBy || transaction?.paid_by || currentUser?.id)) ||
                        currentUser
                      }
                    />
                  )}

                  {/* 📷 記事即時照片 / PDF 憑證縮圖列 (有附件才顯示，支援點擊檢視與一鍵移除) */}
                  {!!receiptPhotoUri && (
                    <View style={styles.memoPhotoPreviewBar}>
                      <TouchableOpacity
                        onPress={() => setViewingPhotoModal(true)}
                        activeOpacity={0.8}
                        style={styles.memoPhotoThumbnailTouchable}
                      >
                        {isPdfAttachment ? (
                          <View style={styles.memoPdfBadgeBox}>
                            <Text style={styles.memoPdfBadgeIcon}>📄</Text>
                          </View>
                        ) : (
                          <Image source={{ uri: receiptPhotoUri }} style={styles.memoPhotoThumbnailImg} />
                        )}
                        <View style={styles.memoPhotoTextCol}>
                          <Text style={styles.memoPhotoHintText} numberOfLines={1} maxFontSizeMultiplier={1.05}>
                            {isPdfAttachment ? `📄 ${attachmentDisplayName}` : '📷 照片已附加 (點擊放大檢視)'}
                          </Text>
                          {isPdfAttachment && (
                            <Text style={styles.memoPhotoSubHintText} numberOfLines={1} maxFontSizeMultiplier={1.05}>
                              點擊檢視 / 開啟 PDF 憑證
                            </Text>
                          )}
                        </View>
                      </TouchableOpacity>
                      {canEdit && (
                        <TouchableOpacity
                          style={styles.memoPhotoDeleteBtn}
                          onPress={clearReceiptAttachment}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.memoPhotoDeleteBtnText}>✕ 移除</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>

                {/* 🔁 單一接力提醒卡（整合智慧提示與每站設定，上移至輸入框下方原地切換不跳動） */}
                {(relaySchedule?.canRelay || memoReminderRelay || Boolean(smartRelaySuggestion)) && (() => {
                  const isSmartSuggested = Boolean(canEdit && !isSettled && !transaction?.is_settled && !memoReminderRelay && smartRelaySuggestion);
                  const routeStops = [
                    ...(relaySchedule?.pendingStops || []),
                    ...(relaySchedule?.headerStop ? [relaySchedule.headerStop] : []),
                  ];
                  const routePreview = routeStops.slice(0, 3).map(s => s.shortDate).join(' → ')
                    + (routeStops.length > 3 ? ' → …' : '');
                  const ruleHint = memoReminderRelayOffset === undefined
                    ? `跟隨預設：${formatMemoAdvanceLabel(notifPrefs.memoAdvanceMode)}`
                    : memoReminderRelayOffset === 0
                    ? `僅當天 ${notifPrefs.dailyReminderTime} 提醒`
                    : `前 ${Math.abs(memoReminderRelayOffset)} 天 ${notifPrefs.dailyReminderTime} 預告＋當天提醒`;
                  const titleText = isSmartSuggested && smartRelaySuggestion?.reason === 'earlier_subitem'
                    ? `🔁 子項目 ${smartRelaySuggestion.earliestPendingShortDate} 更早到期`
                    : '🔁 隨子項目日期自動接力';
                  const subText = memoReminderRelay
                    ? (relaySchedule?.nextStop
                        ? `下一站到期：${routePreview}（${ruleHint}）`
                        : '目前所有帶日期子項目皆已完成，將保留原提醒日')
                    : isSmartSuggested
                    ? `建議開啟接力 · 路線：${smartRelaySuggestion!.routePreview}`
                    : '打勾子項目後自動推進至下一站到期日';
                  const highlightActive = memoReminderRelay || isSmartSuggested;

                  return (
                    <View
                      style={[
                        styles.relayToggleCard,
                        memoReminderRelay
                          ? styles.relayToggleCardActive
                          : (isSmartSuggested && styles.relayToggleCardSuggested),
                      ]}
                    >
                      <View style={styles.relayHeaderRow}>
                        <View style={styles.relayTitleBlock}>
                          <Text style={[styles.relayTitle, highlightActive && styles.relayTitleActive]} maxFontSizeMultiplier={1.08}>
                            {titleText}
                          </Text>
                          <Text style={[styles.relaySubtitle, highlightActive && styles.relaySubtitleActive]} maxFontSizeMultiplier={1.08}>
                            {subText}
                          </Text>
                        </View>
                        <TouchableOpacity
                          disabled={!canEdit}
                          style={[styles.relaySwitchBtn, highlightActive && styles.relaySwitchBtnActive]}
                          onPress={() => {
                            userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                            if (!memoReminderRelay) {
                              setMemoReminderRelay(true);
                              setMemoReminderCalendar('solar');
                              setMemoReminderRepeat('once');
                              const nextYmd = relaySchedule?.nextDateYmd || smartRelaySuggestion?.earliestPendingYmd;
                              if (nextYmd) {
                                setMemoReminderDate(nextYmd);
                              }
                            } else {
                              setMemoReminderRelay(false);
                              setMemoReminderRelayOffset(undefined);
                            }
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.relaySwitchBtnText, highlightActive && styles.relaySwitchBtnTextActive]} maxFontSizeMultiplier={1.08}>
                            {memoReminderRelay ? '已開啟' : (isSmartSuggested ? '開啟接力' : '未開啟')}
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {memoReminderRelay && (
                        <View style={styles.relayOffsetRow}>
                          <Text style={styles.relayOffsetLabel} maxFontSizeMultiplier={1.08}>每站提醒時機：</Text>
                          {[
                            { label: '跟隨預設', offset: undefined as number | undefined },
                            { label: '僅當天', offset: 0 as number | undefined },
                            { label: '提前 1 天', offset: -1 as number | undefined },
                            { label: '提前 3 天', offset: -3 as number | undefined },
                          ].map(opt => {
                            const selected = memoReminderRelayOffset === opt.offset;
                            return (
                              <TouchableOpacity
                                key={opt.label}
                                disabled={!canEdit}
                                style={[styles.relayOffsetChip, selected && styles.relayOffsetChipActive]}
                                onPress={() => {
                                  userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                                  setMemoReminderRelayOffset(opt.offset);
                                }}
                                activeOpacity={0.7}
                              >
                                <Text style={[styles.relayOffsetChipText, selected && styles.relayOffsetChipTextActive]} maxFontSizeMultiplier={1.08}>
                                  {opt.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                })()}

                {/* 💡 智慧即時日期辨識膠囊 (僅在固定提醒模式下顯示，供一鍵套用或提前) */}
                {canEdit && !memoReminderRelay && detectedMemoDate && (() => {
                  const sameDayYmd = detectedMemoDate.formattedYmd;
                  const minus1Ymd = offsetDateYmd(sameDayYmd, -1);
                  const minus3Ymd = offsetDateYmd(sameDayYmd, -3);
                  const isSameDaySelected = memoReminderDate === sameDayYmd;
                  const isMinus1Selected = memoReminderDate === minus1Ymd;
                  const isMinus3Selected = memoReminderDate === minus3Ymd;
                  const isDetectedApplied = isSameDaySelected || isMinus1Selected || isMinus3Selected;

                  return (
                    <View
                      style={[
                        styles.autoDetectedDateCard,
                        !isDetectedApplied && styles.autoDetectedDateCardMuted,
                      ]}
                    >
                      <View style={styles.autoDetectedDateHeader}>
                        <Text
                          style={[
                            styles.autoDetectedDateTitle,
                            !isDetectedApplied && styles.autoDetectedDateTitleMuted,
                          ]}
                          maxFontSizeMultiplier={1.08}
                        >
                          💡 辨識到日期：
                          <Text
                            style={{
                              fontWeight: 'bold',
                              color: isDetectedApplied
                                ? (isDark ? '#FDE68A' : '#B45309')
                                : colors.text.primary,
                            }}
                          >
                            {sameDayYmd}
                          </Text>
                          {detectedMemoDate.isRocYear ? ` (${detectedMemoDate.rawMatch})` : ''}
                        </Text>
                        {isDetectedApplied ? (
                          <View style={styles.autoDetectedAppliedBadge}>
                            <Text style={styles.autoDetectedAppliedBadgeText} maxFontSizeMultiplier={1.08}>
                              ✓ 已套用
                            </Text>
                          </View>
                        ) : (
                          <View style={styles.autoDetectedDismissedBadge}>
                            <Text style={styles.autoDetectedDismissedBadgeText} maxFontSizeMultiplier={1.08}>
                              {memoReminderDate ? '可一鍵改用' : '可一鍵套用'}
                            </Text>
                          </View>
                        )}
                      </View>
                      <View style={styles.autoDetectedDateBtnsRow}>
                        <TouchableOpacity
                          style={[
                            styles.autoDetectedDateActionBtn,
                            !isDetectedApplied && styles.autoDetectedDateActionBtnMuted,
                            isSameDaySelected && styles.autoDetectedDateActionBtnActive,
                          ]}
                          onPress={() => {
                            setMemoReminderDate(sameDayYmd);
                            setMemoReminderRepeat('once');
                            setMemoReminderCalendar('solar');
                            setMemoReminderRelay(false);
                            setMemoReminderRelayOffset(undefined);
                            userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                          }}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[
                              styles.autoDetectedDateActionBtnText,
                              !isDetectedApplied && styles.autoDetectedDateActionBtnTextMuted,
                              isSameDaySelected && styles.autoDetectedDateActionBtnTextActive,
                            ]}
                            maxFontSizeMultiplier={1.08}
                          >
                            當天 ({detectedMemoDate.month}/{detectedMemoDate.day})
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.autoDetectedDateActionBtn,
                            !isDetectedApplied && styles.autoDetectedDateActionBtnMuted,
                            isMinus1Selected && styles.autoDetectedDateActionBtnActive,
                          ]}
                          onPress={() => {
                            setMemoReminderDate(minus1Ymd);
                            setMemoReminderRepeat('once');
                            setMemoReminderCalendar('solar');
                            setMemoReminderRelay(false);
                            setMemoReminderRelayOffset(undefined);
                            userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                          }}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[
                              styles.autoDetectedDateActionBtnText,
                              !isDetectedApplied && styles.autoDetectedDateActionBtnTextMuted,
                              isMinus1Selected && styles.autoDetectedDateActionBtnTextActive,
                            ]}
                            maxFontSizeMultiplier={1.08}
                          >
                            提前 1 天
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.autoDetectedDateActionBtn,
                            !isDetectedApplied && styles.autoDetectedDateActionBtnMuted,
                            isMinus3Selected && styles.autoDetectedDateActionBtnActive,
                          ]}
                          onPress={() => {
                            setMemoReminderDate(minus3Ymd);
                            setMemoReminderRepeat('once');
                            setMemoReminderCalendar('solar');
                            setMemoReminderRelay(false);
                            setMemoReminderRelayOffset(undefined);
                            userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                          }}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[
                              styles.autoDetectedDateActionBtnText,
                              !isDetectedApplied && styles.autoDetectedDateActionBtnTextMuted,
                              isMinus3Selected && styles.autoDetectedDateActionBtnTextActive,
                            ]}
                            maxFontSizeMultiplier={1.08}
                          >
                            提前 3 天
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })()}

                {/* ⏰ 待辦提醒日期 (選填，精簡 4 顆晶片) */}
                <View style={[styles.sectionLabelRow, styles.reminderSectionLabelRow]}>
                  <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>⏰ 待辦提醒日期 (選填)</Text>
                  {canEdit && !!memoReminderDate && (
                    <TouchableOpacity
                      onPress={() => {
                        setMemoReminderDate('');
                        setMemoReminderRepeat('once');
                        setMemoReminderRelay(false);
                        setMemoReminderRelayOffset(undefined);
                        userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={styles.clearMerchantText} maxFontSizeMultiplier={1.08}>清除提醒 ✕</Text>
                    </TouchableOpacity>
                  )}
                </View>
                <HorizontalScrollView
                  showScrollHints
                  scrollHintBgColor={colors.background.modal}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.memoReminderDateScroll}
                  keyboardShouldPersistTaps="handled"
                >
                  <TouchableOpacity
                    disabled={!canEdit}
                    style={[styles.dateChip, !memoReminderDate && !memoReminderRelay && styles.dateChipActive]}
                    onPress={() => {
                      setMemoReminderDate('');
                      setMemoReminderRepeat('once');
                      setMemoReminderRelay(false);
                      setMemoReminderRelayOffset(undefined);
                      userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.dateChipText, !memoReminderDate && !memoReminderRelay && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                      不設提醒
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    disabled={!canEdit}
                    style={[styles.dateChip, !memoReminderRelay && memoReminderDate === todayYmd && styles.dateChipActive]}
                    onPress={() => {
                      setMemoReminderDate(todayYmd);
                      setMemoReminderCalendar('solar');
                      setMemoReminderRelay(false);
                      setMemoReminderRelayOffset(undefined);
                      baseReminderDateRef.current = todayYmd;
                      baseReminderCalendarRef.current = 'solar';
                      if (memoReminderRepeat === 'lunar_1_15' || memoReminderRepeat === 'lunar_2_16') {
                        setMemoReminderRepeat('once');
                      }
                      userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.dateChipText, !memoReminderRelay && memoReminderDate === todayYmd && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                      今天 ({today.getMonth() + 1}/{today.getDate()})
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    disabled={!canEdit}
                    style={[styles.dateChip, !memoReminderRelay && memoReminderDate === tomorrowYmd && styles.dateChipActive]}
                    onPress={() => {
                      setMemoReminderDate(tomorrowYmd);
                      setMemoReminderCalendar('solar');
                      setMemoReminderRelay(false);
                      setMemoReminderRelayOffset(undefined);
                      baseReminderDateRef.current = tomorrowYmd;
                      baseReminderCalendarRef.current = 'solar';
                      if (memoReminderRepeat === 'lunar_1_15' || memoReminderRepeat === 'lunar_2_16') {
                        setMemoReminderRepeat('once');
                      }
                      userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.dateChipText, !memoReminderRelay && memoReminderDate === tomorrowYmd && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                      明天 ({tomorrow.getMonth() + 1}/{tomorrow.getDate()})
                    </Text>
                  </TouchableOpacity>

                  {isCustomReminder && !memoReminderRelay && (
                    <TouchableOpacity
                      disabled={!canEdit}
                      style={[
                        styles.dateChip,
                        styles.dateChipActive,
                        memoReminderCalendar === 'lunar' ? styles.lunarMoreBtnSelected : styles.dateChipCustom,
                      ]}
                      onPress={() => {
                        userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                        setReminderPickerInitialMode(memoReminderCalendar || 'solar');
                        setReminderDatePickerVisible(true);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[
                          styles.dateChipText,
                          styles.dateChipTextActive,
                          memoReminderCalendar === 'lunar' && styles.lunarMoreBtnTextSelected,
                        ]}
                        maxFontSizeMultiplier={1.15}
                      >
                        {memoReminderCalendar === 'lunar'
                          ? `🏮 ${formatMemoReminderBadge(memoReminderDate, 'lunar', 'once')?.dateText || memoReminderDate}`
                          : `🗓️ ${memoReminderDate.slice(5).replace('-', '/')} (自訂)`}
                      </Text>
                    </TouchableOpacity>
                  )}

                  {canEdit && (
                    <TouchableOpacity
                      style={[
                        styles.dateMoreBtn,
                        !memoReminderRelay && isCustomReminder && (memoReminderCalendar === 'lunar' ? styles.lunarMoreBtnSelected : styles.dateMoreBtnSelected),
                      ]}
                      onPress={() => {
                        userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
                        setReminderPickerInitialMode(memoReminderCalendar || 'solar');
                        setReminderDatePickerVisible(true);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[
                          styles.dateMoreBtnText,
                          !memoReminderRelay && isCustomReminder && (memoReminderCalendar === 'lunar' ? styles.lunarMoreBtnTextSelected : styles.dateMoreBtnTextSelected),
                        ]}
                        maxFontSizeMultiplier={1.15}
                      >
                        {!memoReminderRelay && isCustomReminder ? '✏️ 改選' : '🗓️ 更多...'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </HorizontalScrollView>

                {/* 🔄 提醒頻率與週期 (僅在設定固定提醒日期時展開，未設提醒或接力模式高度為 0) */}
                {!!memoReminderDate && !memoReminderRelay && (
                  <View style={styles.memoRepeatCard}>
                    <View style={styles.memoRepeatHeaderRow}>
                      <Text style={styles.memoRepeatTitle} maxFontSizeMultiplier={1.08}>
                        🔄 提醒頻率與週期
                      </Text>
                      {canEdit &&
                        memoReminderRepeat !== 'lunar_1_15' &&
                        memoReminderRepeat !== 'lunar_2_16' && (
                          <View style={styles.calendarBasisSwitch}>
                            <TouchableOpacity
                              style={[
                                styles.calendarBasisBtn,
                                memoReminderCalendar === 'solar' && styles.calendarBasisBtnActive,
                              ]}
                              onPress={() => {
                                setMemoReminderCalendar('solar');
                                baseReminderCalendarRef.current = 'solar';
                              }}
                              activeOpacity={0.7}
                            >
                              <Text
                                style={[
                                  styles.calendarBasisBtnText,
                                  memoReminderCalendar === 'solar' && styles.calendarBasisBtnTextActive,
                                ]}
                                maxFontSizeMultiplier={1.05}
                              >
                                🗓️ 國曆基準
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[
                                styles.calendarBasisBtn,
                                memoReminderCalendar === 'lunar' && styles.calendarBasisBtnLunarActive,
                              ]}
                              onPress={() => {
                                setMemoReminderCalendar('lunar');
                                baseReminderCalendarRef.current = 'lunar';
                              }}
                              activeOpacity={0.7}
                            >
                              <Text
                                style={[
                                  styles.calendarBasisBtnText,
                                  memoReminderCalendar === 'lunar' && styles.calendarBasisBtnTextLunarActive,
                                ]}
                                maxFontSizeMultiplier={1.05}
                              >
                                🏮 農曆基準
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                    </View>

                    <View style={styles.memoRepeatChipsRow}>
                      {REPEAT_OPTIONS.map(opt => {
                        const isRepSelected = memoReminderRepeat === opt.value;
                        return (
                          <TouchableOpacity
                            key={opt.value}
                            disabled={!canEdit}
                            style={[
                              styles.memoRepeatChip,
                              opt.lunarOnly && styles.memoRepeatChipLunar,
                              isRepSelected && (opt.lunarOnly ? styles.memoRepeatChipLunarActive : styles.memoRepeatChipActive),
                            ]}
                            onPress={() => {
                              if (opt.value === 'lunar_1_15' || opt.value === 'lunar_2_16') {
                                if (memoReminderRepeat !== 'lunar_1_15' && memoReminderRepeat !== 'lunar_2_16') {
                                  baseReminderDateRef.current = memoReminderDate || todayYmd;
                                  baseReminderCalendarRef.current = memoReminderCalendar || 'solar';
                                }
                                setMemoReminderRepeat(opt.value);
                                setMemoReminderCalendar('lunar');
                                const alignedYmd = getNearestLunarPairDate(memoReminderDate || todayYmd, opt.value);
                                setMemoReminderDate(alignedYmd);
                              } else {
                                const wasLunarPair = memoReminderRepeat === 'lunar_1_15' || memoReminderRepeat === 'lunar_2_16';
                                setMemoReminderRepeat(opt.value);
                                if (wasLunarPair) {
                                  const restoredDate = baseReminderDateRef.current || todayYmd;
                                  const restoredCal = baseReminderCalendarRef.current || 'solar';
                                  setMemoReminderDate(restoredDate);
                                  setMemoReminderCalendar(restoredCal);
                                } else if (!memoReminderDate) {
                                  setMemoReminderDate(todayYmd);
                                  baseReminderDateRef.current = todayYmd;
                                }
                              }
                            }}
                            activeOpacity={0.7}
                          >
                            <Text
                              style={[
                                styles.memoRepeatChipText,
                                opt.lunarOnly && styles.memoRepeatChipTextLunar,
                                isRepSelected && (opt.lunarOnly ? styles.memoRepeatChipTextLunarActive : styles.memoRepeatChipTextActive),
                              ]}
                              maxFontSizeMultiplier={1.08}
                            >
                              {opt.shortLabel}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {(() => {
                      const badge = formatMemoReminderBadge(
                        memoReminderDate,
                        memoReminderCalendar,
                        memoReminderRepeat
                      );
                      const nextYmd =
                        memoReminderRepeat !== 'once'
                          ? getNextMemoReminderDate(memoReminderDate, memoReminderRepeat, memoReminderCalendar)
                          : null;
                      const nextBadge = nextYmd
                        ? formatMemoReminderBadge(nextYmd, memoReminderCalendar, 'once')
                        : null;
                      return (
                        <View style={styles.memoReminderPreviewBox}>
                          <Text style={styles.memoReminderPreviewPrimary} maxFontSizeMultiplier={1.08}>
                            📌 已排定：{badge?.fullText || memoReminderDate}
                          </Text>
                          {memoReminderRepeat !== 'once' && nextBadge && (
                            <Text style={styles.memoReminderPreviewNext} maxFontSizeMultiplier={1.08}>
                              ✨ 辦妥打勾後，將自動接力產生下一期：{nextBadge.fullText}
                            </Text>
                          )}
                        </View>
                      );
                    })()}
                  </View>
                )}

                {/* 🎯 適用對象範圍切換 (標題與兩按鈕同列 + 下方親切說明) */}
                <View style={styles.memoTargetCard}>
                  <View style={styles.memoTargetHeaderRow}>
                    <Text style={styles.memoTargetTitle} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                      🎯 適用對象
                    </Text>
                    <View style={styles.memoTargetButtonsRow}>
                      <TouchableOpacity
                        disabled={!canEdit}
                        style={[
                          styles.memoTargetBtn,
                          memoReminderTarget === 'family' && styles.memoTargetBtnActiveFamily,
                        ]}
                        onPress={() => {
                          if (isPinned && memoReminderTarget !== 'family') {
                            const quota = checkMemoPinQuota(transactions, {
                              targetScope: 'family',
                              memberId: (paidBy || transaction.paid_by) || currentUser?.id,
                              excludeTxId: transaction.id,
                            });
                            if (!quota.canPin) {
                              safeAlert('全家置頂已達上限', `${quota.errorMessage}\n切換為全家共享後已自動取消置頂。`);
                              setIsPinned(false);
                            }
                          }
                          setMemoReminderTarget('family');
                        }}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[
                            styles.memoTargetBtnText,
                            memoReminderTarget === 'family' && styles.memoTargetBtnTextActive,
                          ]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.05}
                        >
                          🌐 全家共享
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        disabled={!canEdit}
                        style={[
                          styles.memoTargetBtn,
                          memoReminderTarget === 'personal' && styles.memoTargetBtnActivePersonal,
                        ]}
                        onPress={() => {
                          if (isPinned && memoReminderTarget !== 'personal') {
                            const quota = checkMemoPinQuota(transactions, {
                              targetScope: 'personal',
                              memberId: currentUser?.id || paidBy || transaction.paid_by,
                              excludeTxId: transaction.id,
                            });
                            if (!quota.canPin) {
                              safeAlert('個人置頂已達上限', `${quota.errorMessage}\n切換為個人專屬後已自動取消置頂。`);
                              setIsPinned(false);
                            }
                          }
                          if (currentUser?.id) {
                            setPaidBy(currentUser.id);
                          }
                          setMemoReminderTarget('personal');
                        }}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[
                            styles.memoTargetBtnText,
                            memoReminderTarget === 'personal' && styles.memoTargetBtnTextActive,
                          ]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.05}
                        >
                          👤 個人專屬
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                  <Text style={styles.memoTargetDescText} maxFontSizeMultiplier={1.08}>
                    {memoReminderTarget === 'family'
                      ? (memoReminderDate ? '💡 記帳本所有家庭成員皆可瀏覽與接收待辦提醒' : '💡 記帳本所有家庭成員皆可瀏覽此生活記事')
                      : (memoReminderDate ? '🔒 僅自己可見與接收提醒，不干擾其他家庭成員' : '🔒 僅自己可見，不會出現在其他人的記事列表')}
                  </Text>
                </View>

                {/* 記錄成員 (個人專屬自動鎖定本人，不另顯示切換列) */}
                {memoReminderTarget !== 'personal' && (
                  <View style={styles.memoPayerCard}>
                    <View style={styles.payerMethodRow}>
                      <Text style={styles.payerMethodLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                        記錄成員
                      </Text>
                      <HorizontalScrollView
                        style={styles.payerMethodScroll}
                        showScrollHints
                        scrollHintBgColor={colors.background.cardSubtle}
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.payerMethodChipsScroll}
                        keyboardShouldPersistTaps="handled"
                      >
                        {members.map(member => {
                          const isSelected = (paidBy || transaction.paid_by) === member.id;
                          const isMe = member.id === currentUser.id || (!!currentUser.display_name && currentUser.display_name === member.display_name);
                          return (
                            <TouchableOpacity
                              key={member.id}
                              disabled={!canEdit}
                              style={[
                                styles.payerChipCompact,
                                isSelected && styles.payerChipCompactActive,
                                !canEdit && !isSelected && styles.readOnlyUnselectedChip,
                              ]}
                              onPress={() => setPaidBy(member.id)}
                              activeOpacity={0.7}
                            >
                              <Text style={styles.payerAvatarCompact}>{member.avatar_url}</Text>
                              <Text
                                style={[styles.payerNameCompact, isSelected && styles.payerNameCompactActive]}
                                maxFontSizeMultiplier={1.12}
                              >
                                {member.display_name}{isMe ? ' (我)' : ''}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </HorizontalScrollView>
                    </View>
                  </View>
                )}
              </>
            ) : (
              <>
                {/* 若此筆交易連動自生活待辦事項，顯示提示卡片 */}
                {!!linkedMemoTx && (
                  <View style={styles.linkedMemoCard}>
                    <View style={styles.linkedMemoCardHeader}>
                      <Text style={styles.linkedMemoCardBadge} maxFontSizeMultiplier={1.08}>📌 源自生活待辦事項</Text>
                      <TouchableOpacity
                        onPress={() => onOpenLinkedExpense?.(linkedMemoTx)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.linkedMemoCardLink} maxFontSizeMultiplier={1.08}>查看生活待辦 ›</Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={styles.linkedMemoCardContent} numberOfLines={2} maxFontSizeMultiplier={1.08}>
                      {linkedMemoTx.note || '生活待辦事項'}
                    </Text>
                  </View>
                )}

                {/* 💡 雙向疑似重複消費提示卡：發現 ±7 天內同金額「一筆有發票、一筆無發票」紀錄，支援一鍵合併 */}
                {potentialDuplicatePair && (() => {
                  const { partner, manualTx, invoiceTx, direction, diffDays } = potentialDuplicatePair;
                  const partnerDate = extractLocalYmdFromIso(partner.transacted_at);
                  const partnerPayer = (getMemberById(partner.paid_by) || currentUser).display_name;
                  const partnerMerchant = partner.merchant?.trim() || '未填店家';
                  const partnerAcc = partner.account_id
                    ? getAccountById?.(partner.account_id) || paymentAccounts.find(a => a.id === partner.account_id)
                    : undefined;
                  const partnerPay = formatPaymentLabel(partner.payment_method, partnerAcc, paymentMethods);
                  const manualMerchant = manualTx.merchant?.trim() || '未填店家';
                  const backfillMerchantName =
                    !manualTx.merchant?.trim() && invoiceTx.merchant?.trim()
                      ? invoiceTx.merchant.trim()
                      : '';
                  const cleanedIssuer = invoiceTx.merchant?.trim()
                    ? cleanBusinessName(invoiceTx.merchant) || invoiceTx.merchant.trim()
                    : '';
                  const showDiffIssuerHint = !!(
                    manualTx.merchant?.trim() &&
                    cleanedIssuer &&
                    !areInvoiceMerchantsEquivalent(manualTx.merchant, cleanedIssuer)
                  );

                  return (
                    <View style={styles.duplicatePairCard}>
                      <View style={styles.duplicatePairHeader}>
                        <Text style={styles.duplicatePairTitle} maxFontSizeMultiplier={1.12}>
                          {direction === 'current_has_invoice'
                            ? '💡 發現同金額無發票舊帳（疑似重複）'
                            : '💡 發現同金額發票記帳（疑似重複）'}
                        </Text>
                        <View style={styles.duplicatePairBadge}>
                          <Text style={styles.duplicatePairBadgeText} maxFontSizeMultiplier={1.05}>
                            {diffDays === 0 ? '同日消費' : `相差 ${diffDays} 天`}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.duplicatePairBox}>
                        <View style={styles.duplicatePairTopRow}>
                          <Text style={styles.duplicatePairMerchant} maxFontSizeMultiplier={1.12}>
                            {partnerMerchant}
                          </Text>
                          <Text style={styles.duplicatePairAmt} maxFontSizeMultiplier={1.12}>
                            -NT$ {Number(partner.amount).toLocaleString()}
                          </Text>
                        </View>
                        <Text style={styles.duplicatePairMeta} maxFontSizeMultiplier={1.08}>
                          {partnerDate} · {partnerPay.icon} {partnerPay.shortText} · {partnerPayer}
                          {!partner.invoice_number ? ' · 無發票' : ''}
                        </Text>
                        {!!partner.invoice_number && (
                          <Text style={styles.duplicatePairMetaInv} maxFontSizeMultiplier={1.08}>
                            🧾 發票號碼：{partner.invoice_number}
                          </Text>
                        )}
                      </View>

                      <Text style={styles.duplicatePairHint} maxFontSizeMultiplier={1.08}>
                        合併後將保留「{manualMerchant}」的分類與付款方式，
                        {backfillMerchantName
                          ? `補入發票（${invoiceTx.invoice_number}）與店家「${backfillMerchantName}」並移除重複紀錄`
                          : `補入發票（${invoiceTx.invoice_number}）並移除重複紀錄`}
                        {showDiffIssuerHint ? `；備註附記（${cleanedIssuer}）` : ''}。
                      </Text>

                      {!canMergeDuplicate && (
                        <Text style={styles.duplicatePairLockHint} maxFontSizeMultiplier={1.08}>
                          🔒 涉及其他成員之帳目，日常模式下不可代為合併；請切換至管理員模式後再一鍵合併。
                        </Text>
                      )}

                      <View style={styles.duplicatePairActionsRow}>
                        {canMergeDuplicate && (
                          <TouchableOpacity
                            style={[
                              styles.duplicatePairPrimaryBtn,
                              isMergingDuplicate && styles.duplicatePairBtnDisabled,
                            ]}
                            onPress={handleConfirmMergeDuplicate}
                            disabled={isMergingDuplicate}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.duplicatePairPrimaryBtnText} maxFontSizeMultiplier={1.08}>
                              {isMergingDuplicate ? '合併中...' : '🔗 合併為同一筆'}
                            </Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.duplicatePairSecondaryBtn}
                          onPress={() => {
                            if (canMergeDuplicate) {
                              dismissDuplicatePair(transaction.id, partner.id);
                            }
                            setDismissedDuplicatePartnerId(partner.id);
                          }}
                          activeOpacity={0.75}
                        >
                          <Text style={styles.duplicatePairSecondaryBtnText} maxFontSizeMultiplier={1.08}>
                            {canMergeDuplicate ? '不是同一筆' : '知道了，先收起'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })()}

                {/* 類型切換 (支出 / 收入) */}
                {/* 類型切換 (支出 / 收入 / 內部轉帳) */}
                {type === 'transfer' ? (
                  <View style={styles.transferBanner}>
                    <Text style={styles.transferBannerIcon}>⇄</Text>
                    <View style={styles.transferBannerContent}>
                      <Text style={styles.transferBannerTitle} maxFontSizeMultiplier={1.15}>內部轉帳紀錄</Text>
                      <Text style={styles.transferBannerDesc} maxFontSizeMultiplier={1.08}>
                        此筆為內部資金調撥（如悠遊卡加值、零用錢轉移），不計入家庭總支出。
                      </Text>
                    </View>
                  </View>
                ) : (
                  <View style={[styles.typeToggle, !canEdit && styles.disabledContainer]}>
                    <TouchableOpacity
                      disabled={!canEdit}
                      style={[styles.typeBtn, type === 'expense' && styles.typeBtnActiveExpense]}
                      onPress={() => handleTypeChange('expense')}
                    >
                      <Text
                        style={[styles.typeText, type === 'expense' && styles.typeTextActive]}
                        maxFontSizeMultiplier={1.15}
                      >
                        支出
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={!canEdit}
                      style={[styles.typeBtn, type === 'income' && styles.typeBtnActiveIncome]}
                      onPress={() => handleTypeChange('income')}
                    >
                      <Text
                        style={[styles.typeText, type === 'income' && styles.typeTextActive]}
                        maxFontSizeMultiplier={1.15}
                      >
                        收入
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

            {/* 金額輸入框 + 點數折抵整合 (極致瘦身卡片) */}
            <View style={[styles.amountCardIntegrated, !canEdit && styles.readOnlyAmountContainer]}>
              <View style={styles.amountInputGroup}>
                <Text style={[styles.currencyPrefixIntegrated, !canEdit && styles.readOnlyTextMuted]} maxFontSizeMultiplier={1.15}>NT$</Text>
                <TextInput
                  style={[styles.amountInputIntegrated, !canEdit && styles.readOnlyAmountInput]}
                  placeholder="0"
                  placeholderTextColor="#9CA3AF"
                  keyboardType="numeric"
                  value={amount}
                  onChangeText={setAmount}
                  editable={canEdit}
                  autoFocus={false}
                  maxFontSizeMultiplier={1.15}
                  underlineColorAndroid="transparent"
                />
              </View>

              {type === 'expense' && canEdit && (
                <TouchableOpacity
                  style={[styles.discountToggleChip, showDiscountPanel && styles.discountToggleChipActive]}
                  onPress={() => {
                    if (!showDiscountPanel) {
                      if (!discountLabel) {
                        setDiscountLabel(getRecommendedDiscountLabel(paymentMethod));
                      }
                      setShowDiscountPanel(true);
                    } else {
                      setShowDiscountPanel(false);
                      setDiscountAmount('');
                    }
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[styles.discountToggleChipText, showDiscountPanel && styles.discountToggleChipTextActive]}
                    maxFontSizeMultiplier={1.08}
                  >
                    {showDiscountPanel ? '🎁 收起折抵 ▴' : '🎁 點數折抵'}
                  </Text>
                </TouchableOpacity>
              )}

              {type === 'transfer' && canEdit && (() => {
                const feeNum = Math.max(0, parseFloat(transferFee) || 0);
                const isHighlighted = showTransferFeePanel || feeNum > 0;
                return (
                  <TouchableOpacity
                    style={[styles.feeToggleChip, isHighlighted && styles.feeToggleChipActive]}
                    onPress={() => setShowTransferFeePanel(prev => !prev)}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[styles.feeToggleChipText, isHighlighted && styles.feeToggleChipTextActive]}
                      maxFontSizeMultiplier={1.08}
                    >
                      {showTransferFeePanel
                        ? feeNum > 0
                          ? `🏦 手續費 $${feeNum.toLocaleString()} ▴`
                          : '🏦 收起手續費 ▴'
                        : feeNum > 0
                        ? `🏦 手續費 $${feeNum.toLocaleString()} ▾`
                        : '🏦 手續費'}
                    </Text>
                  </TouchableOpacity>
                );
              })()}
            </View>

            {/* 點數／行動支付回饋折抵面板 */}
            {type === 'expense' && showDiscountPanel && (
              <View
                style={styles.discountPanelBox}
                onLayout={(e) => setDiscountSectionY(e.nativeEvent.layout.y)}
              >
                <View style={styles.discountModeRow}>
                  <TouchableOpacity
                    disabled={!canEdit}
                    style={[
                      styles.discountModeBtn,
                      discountCalcMode === 'subtract' && styles.discountModeBtnActive,
                    ]}
                    onPress={() => setDiscountCalcMode('subtract')}
                  >
                    <Text
                      style={[
                        styles.discountModeBtnText,
                        discountCalcMode === 'subtract' && styles.discountModeBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.15}
                    >
                      🧮 上方填原價 (自動扣減算實付)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={!canEdit}
                    style={[
                      styles.discountModeBtn,
                      discountCalcMode === 'already_net' && styles.discountModeBtnActive,
                    ]}
                    onPress={() => setDiscountCalcMode('already_net')}
                  >
                    <Text
                      style={[
                        styles.discountModeBtnText,
                        discountCalcMode === 'already_net' && styles.discountModeBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.15}
                    >
                      ✅ 上方已填實付 (僅標記折抵)
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.discountInputRow}>
                  <View style={styles.discountAmountBox}>
                    <Text style={styles.discountInputLabel} maxFontSizeMultiplier={1.15}>折抵金額</Text>
                    <View style={styles.discountAmountInputInner}>
                      <Text style={styles.discountCurrencyPrefix}>-$</Text>
                      <TextInput
                        style={styles.discountAmountInput}
                        placeholder="0"
                        placeholderTextColor="#9CA3AF"
                        keyboardType="numeric"
                        value={discountAmount}
                        onChangeText={setDiscountAmount}
                        onFocus={() => scrollToInput(discountSectionY + 35, 190)}
                        editable={canEdit}
                        maxFontSizeMultiplier={1.15}
                        underlineColorAndroid="transparent"
                      />
                    </View>
                  </View>
                  <View style={styles.discountLabelBox}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                      <Text style={[styles.discountInputLabel, { marginBottom: 0 }]} maxFontSizeMultiplier={1.15}>折抵項目名稱</Text>
                      {keyboardOffset > 0 && (
                        <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Text style={styles.dismissKeyboardText} maxFontSizeMultiplier={1.08}>收起鍵盤 ▾</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <TextInput
                      style={styles.discountLabelInput}
                      placeholder="例如：LINE Points、mo幣"
                      placeholderTextColor="#9CA3AF"
                      value={discountLabel}
                      onChangeText={setDiscountLabel}
                      onFocus={() => scrollToInput(discountSectionY + 35, 190)}
                      editable={canEdit}
                      maxFontSizeMultiplier={1.15}
                    />
                  </View>
                </View>

                <View style={styles.discountPresetChipsRow}>
                  {smartDiscountLabels.map(preset => {
                    const isSelected = discountLabel === preset;
                    return (
                      <TouchableOpacity
                        key={preset}
                        disabled={!canEdit}
                        style={[styles.discountPresetChip, isSelected && styles.discountPresetChipActive]}
                        onPress={() => setDiscountLabel(preset)}
                      >
                        <Text
                          style={[styles.discountPresetChipText, isSelected && styles.discountPresetChipTextActive]}
                          maxFontSizeMultiplier={1.15}
                        >
                          {preset}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {(() => {
                  const baseAmt = parseFloat(amount) || 0;
                  const discAmt = parseFloat(discountAmount) || 0;
                  if (discAmt <= 0) return null;
                  const netPaid =
                    discountCalcMode === 'subtract'
                      ? baseAmt > 0
                        ? Math.max(0, Math.round((baseAmt - discAmt) * 100) / 100)
                        : 0
                      : baseAmt;
                  const origAmt =
                    discountCalcMode === 'subtract'
                      ? baseAmt > 0
                        ? baseAmt
                        : discAmt
                      : Math.round((baseAmt + discAmt) * 100) / 100;
                  const isInvalid = discountCalcMode === 'subtract' && baseAmt > 0 && discAmt > baseAmt;
                  return (
                    <View style={[styles.discountSummaryBanner, isInvalid && styles.discountSummaryBannerError]}>
                      <Text
                        style={[styles.discountSummaryText, isInvalid && styles.discountSummaryTextError]}
                        maxFontSizeMultiplier={1.15}
                      >
                        {isInvalid
                          ? '⚠️ 折抵金額不可大於商品原價'
                          : netPaid === 0
                          ? `🎉 全額點數折抵！原價 $${origAmt.toLocaleString()} － ${discountLabel || '折抵'} $${discAmt.toLocaleString()} ＝ 實付入帳 $0`
                          : `💡 原價 $${origAmt.toLocaleString()} － ${discountLabel || '折抵'} $${discAmt.toLocaleString()} ＝ 實付入帳 $${netPaid.toLocaleString()} (對帳完全相符)`}
                      </Text>
                    </View>
                  );
                })()}
              </View>
            )}

            {/* 🏦 內部轉帳手續費展開面板（比照點數折抵，無手續費預設收合、有手續費自動展開單行輸入＋快捷膠囊） */}
            {type === 'transfer' && (canEdit ? showTransferFeePanel : (parseFloat(transferFee) || 0) > 0) && (
              <View
                style={canEdit ? styles.transferFeePanelBox : styles.transferFeeCard}
                onLayout={(e) => setTransferFeeSectionY(e.nativeEvent.layout.y)}
              >
                {canEdit ? (
                  <View style={styles.transferFeeSingleRow}>
                    <View style={styles.customFeeInputBox}>
                      <Text style={styles.customFeePrefix} maxFontSizeMultiplier={1.08}>NT$</Text>
                      <TextInput
                        style={styles.customFeeInput}
                        placeholder="0"
                        placeholderTextColor="#9CA3AF"
                        keyboardType="decimal-pad"
                        value={transferFee === '0' ? '' : transferFee}
                        onChangeText={(txt) => setTransferFee(txt.replace(/[^0-9.]/g, ''))}
                        onFocus={() => scrollToInput(transferFeeSectionY + 20, 180)}
                        maxFontSizeMultiplier={1.12}
                        underlineColorAndroid="transparent"
                      />
                      {(parseFloat(transferFee) || 0) > 0 && (
                        <TouchableOpacity
                          style={styles.storeClearBtn}
                          onPress={() => setTransferFee('0')}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        >
                          <Text style={styles.storeClearBtnText}>✕</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <HorizontalScrollView
                      style={{ flex: 1, minWidth: 0 }}
                      showScrollHints
                      scrollHintBgColor={colors.brand.primarySubtle}
                      contentContainerStyle={styles.feeInlineScroll}
                      showsHorizontalScrollIndicator={false}
                    >
                      {[
                        { label: '提款 $5', fee: '5' },
                        { label: '郵局 $10', fee: '10' },
                        { label: '跨行 $15', fee: '15' },
                        { label: '免 $0', fee: '0' },
                      ].map(opt => {
                        const feeNum = Math.max(0, parseFloat(transferFee) || 0);
                        const isFeeActive = feeNum === Number(opt.fee);
                        return (
                          <TouchableOpacity
                            key={opt.fee}
                            style={[styles.feeChipCompact, isFeeActive && styles.feeChipCompactActive]}
                            onPress={() => setTransferFee(opt.fee)}
                            activeOpacity={0.7}
                          >
                            <Text
                              style={[styles.feeChipTextCompact, isFeeActive && styles.feeChipTextCompactActive]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.08}
                            >
                              {opt.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </HorizontalScrollView>
                  </View>
                ) : (
                  <Text style={styles.readOnlyFeeText} maxFontSizeMultiplier={1.15}>
                    🏦 轉帳手續費：NT$ {(parseFloat(transferFee) || 0).toLocaleString()}
                  </Text>
                )}
              </View>
            )}

            {/* 分類選擇 (實測膠囊寬度動態控制在 2 行以內 ＋ 更多抽屜) */}
            <TwoRowCategoryGrid
              categories={availableCategories}
              selectedCategoryId={selectedCategoryId}
              onSelectCategory={setSelectedCategoryId}
              onPressMore={() => setIsCategoryDrawerOpen(true)}
              reserveMoreButton={canEdit}
              showMoreButton={canEdit}
              disabled={!canEdit}
              gap={6}
              chipPaddingHorizontal={8}
              maxFontSizeMultiplier={1.15}
              gridStyle={styles.categoryGrid}
              chipStyle={styles.categoryChip}
              getSelectedChipStyle={cat => ({
                backgroundColor: `${cat.color}25`,
                borderColor: cat.color,
              })}
              readOnlyUnselectedChipStyle={styles.readOnlyUnselectedChip}
              chipIconStyle={styles.categoryChipIcon}
              chipTextStyle={styles.categoryChipText}
              getSelectedChipTextStyle={cat => ({
                color: cat.color,
                fontWeight: '700',
              })}
              moreChipStyle={styles.categoryMoreChip}
              moreTextStyle={styles.categoryMoreChipText}
              renderHeader={({ hasMore, totalCount }) => (
                <View style={styles.sectionLabelRow}>
                  <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>選擇分類</Text>
                  {hasMore && canEdit && (
                    <TouchableOpacity
                      onPress={() => setIsCategoryDrawerOpen(true)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.categoryMoreHeaderLink} maxFontSizeMultiplier={1.08}>
                        全部 {totalCount} 個 ▾
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            />

            {/* 💳 付款成員與方式 (緊湊雙行左右對齊卡片) */}
            <View style={styles.payerMethodCard}>
              {/* 第一行：付款成員 */}
              <View style={styles.payerMethodRow}>
                <Text style={styles.payerMethodLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>付款成員</Text>
                <HorizontalScrollView
                  style={styles.payerMethodScroll}
                  showScrollHints
                  scrollHintBgColor={colors.background.cardSubtle}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.payerMethodChipsScroll}
                  keyboardShouldPersistTaps="handled"
                >
                  {members.map(member => {
                    const isSelected = paidBy === member.id;
                    const isMe =
                      member.id === currentUser.id ||
                      (!!currentUser.display_name && currentUser.display_name === member.display_name);
                    return (
                      <TouchableOpacity
                        key={member.id}
                        disabled={!canEdit}
                        style={[
                          styles.payerChipCompact,
                          isSelected && styles.payerChipCompactActive,
                          !canEdit && !isSelected && styles.readOnlyUnselectedChip,
                        ]}
                        onPress={() => handleSelectPayer(member.id)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.payerAvatarCompact}>{member.avatar_url}</Text>
                        <Text
                          style={[styles.payerNameCompact, isSelected && styles.payerNameCompactActive]}
                          maxFontSizeMultiplier={1.12}
                        >
                          {member.display_name}
                          {isMe ? ' (我)' : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </HorizontalScrollView>
              </View>

              <View style={styles.payerMethodDivider} />

              {/* 第二行：付款方式 */}
              <View style={styles.payerMethodRow}>
                <Text style={styles.payerMethodLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>付款方式</Text>
                <HorizontalScrollView
                  style={styles.payerMethodScroll}
                  showScrollHints
                  scrollHintBgColor={colors.background.cardSubtle}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.payerMethodChipsScroll}
                  keyboardShouldPersistTaps="handled"
                >
                  {activePaymentMethods.map((opt) => {
                    const isSelected = paymentMethod === opt.id;
                    const accentColor = resolveCardAccentColor(
                      opt.color,
                      isDark,
                      colors.brand.primary,
                      colors.brand.primary
                    );
                    return (
                      <TouchableOpacity
                        key={opt.id}
                        disabled={!canEdit}
                        style={[
                          styles.methodChipCompact,
                          { borderLeftWidth: 3.5, borderLeftColor: accentColor },
                          isSelected && {
                            borderColor: accentColor,
                            borderLeftColor: accentColor,
                            backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                          },
                          !canEdit && !isSelected && styles.readOnlyUnselectedChip,
                        ]}
                        onPress={() => handleMethodChange(opt.id as any)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.methodChipIconCompact}>{opt.icon}</Text>
                        <Text
                          style={[
                            styles.methodChipTextCompact,
                            isSelected && { color: accentColor, fontWeight: '700' },
                          ]}
                          maxFontSizeMultiplier={1.12}
                        >
                          {opt.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </HorizontalScrollView>
              </View>

              {/* 子層：當選擇信用卡或支援信用卡的行動支付時，展開關聯信用卡列表 */}
              {supportsCreditCard && creditCards.length > 0 && (
                <View style={styles.subCardContainer}>
                  <Text style={styles.subCardLabel} maxFontSizeMultiplier={1.15}>
                    💳 選擇卡片 (對帳核算使用){inAdminMode ? ' · 👑 管理員模式(全體卡片)' : ''}：
                  </Text>
                  <HorizontalScrollView showScrollHints scrollHintBgColor={colors.background.cardSubtle} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardScroll}>
                    {creditCards.map(card => {
                      const isCardSelected = selectedAccountId === card.id;
                      const cardholder = getMemberById(card.user_id);
                      const accentColor = resolveCardAccentColor(card.color, isDark, '#1E40AF', '#60A5FA');
                      return (
                        <TouchableOpacity
                          key={card.id}
                          disabled={!canEdit}
                          style={[
                            styles.cardChip,
                            { borderLeftWidth: 4, borderLeftColor: accentColor },
                            isCardSelected && {
                              borderWidth: 1.5,
                              borderLeftWidth: 4,
                              borderColor: accentColor,
                              borderLeftColor: accentColor,
                              backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                            },
                            !canEdit && !isCardSelected && styles.readOnlyUnselectedChip,
                          ]}
                          onPress={() => setSelectedAccountId(isCardSelected ? '' : card.id)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.cardChipIcon}>💳</Text>
                          <View>
                            <Text
                              style={[
                                styles.cardChipName,
                                isCardSelected && {
                                  color: accentColor,
                                  fontWeight: '700',
                                },
                              ]}
                              maxFontSizeMultiplier={1.15}
                            >
                              {isCardSelected ? '✓ ' : ''}{card.name}{card.last_four_digits ? ` (*${card.last_four_digits})` : ''}
                            </Text>
                            <Text style={styles.cardChipSub} maxFontSizeMultiplier={1.15}>
                              {cardholder ? cardholder.display_name : '全家通用'} · 每月{card.billing_cycle_date || 15}日結帳
                            </Text>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>
              )}
              {supportsCreditCard && creditCards.length === 0 && paymentMethod === 'credit_card' && (
                <View style={styles.emptySubCardBox}>
                  <Text style={styles.emptySubCardText} maxFontSizeMultiplier={1.15}>
                    💳 目前尚未綁定屬於您的信用卡。{!inAdminMode && '（如需選用其他成員卡片，可至「家庭設定」啟用管理員模式）'}
                  </Text>
                </View>
              )}

              {/* 子層：當選擇悠遊卡/儲值卡時，展開儲值卡列表 */}
              {isStoredValue && storedValueCards.length > 0 && (
                <View style={styles.subCardContainer}>
                  <Text style={styles.subCardLabel} maxFontSizeMultiplier={1.15}>
                    🚌 選擇儲值卡 (將自動扣減餘額){inAdminMode ? ' · 👑 管理員模式(全體卡片)' : ''}：
                  </Text>
                  <HorizontalScrollView showScrollHints scrollHintBgColor={colors.background.cardSubtle} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardScroll}>
                    {storedValueCards.map(card => {
                      const isCardSelected = selectedAccountId === card.id;
                      const cardholder = getMemberById(card.user_id);
                      const accentColor = resolveCardAccentColor(card.color, isDark, '#0284C7', '#38BDF8');
                      return (
                        <TouchableOpacity
                          key={card.id}
                          disabled={!canEdit}
                          style={[
                            styles.cardChip,
                            { borderLeftWidth: 4, borderLeftColor: accentColor },
                            isCardSelected && {
                              borderWidth: 1.5,
                              borderLeftWidth: 4,
                              borderColor: accentColor,
                              borderLeftColor: accentColor,
                              backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                            },
                            !canEdit && !isCardSelected && styles.readOnlyUnselectedChip,
                          ]}
                          onPress={() => setSelectedAccountId(card.id)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.cardChipIcon}>{card.icon || '🚌'}</Text>
                          <View>
                            <Text
                              style={[
                                styles.cardChipName,
                                isCardSelected && {
                                  color: accentColor,
                                  fontWeight: '700',
                                },
                              ]}
                              maxFontSizeMultiplier={1.15}
                            >
                              {isCardSelected ? '✓ ' : ''}{card.name} (餘額: ${card.balance.toLocaleString()})
                            </Text>
                            <Text style={styles.cardChipSub} maxFontSizeMultiplier={1.15}>
                              持卡人：{cardholder ? cardholder.display_name : '全家通用'}
                            </Text>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>
              )}
              {isStoredValue && storedValueCards.length === 0 && (
                <View style={styles.emptySubCardBox}>
                  <Text style={styles.emptySubCardText} maxFontSizeMultiplier={1.15}>
                    🚌 目前尚未綁定屬於您的儲值卡/悠遊卡。{!inAdminMode && '（如需選用其他成員卡片，可至「家庭設定」啟用管理員模式）'}
                  </Text>
                </View>
              )}

              {/* 子層：當選擇銀行轉帳時，展開銀行帳戶列表 */}
              {isBankTransfer && bankAccounts.length > 0 && (
                <View style={styles.subCardContainer}>
                  <Text style={styles.subCardLabel} maxFontSizeMultiplier={1.15}>
                    🏦 選擇扣款銀行帳戶 (選填){inAdminMode ? ' · 👑 管理員模式(全體帳戶)' : ''}：
                  </Text>
                  <HorizontalScrollView showScrollHints scrollHintBgColor={colors.background.cardSubtle} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardScroll}>
                    {bankAccounts.map(account => {
                      const isAccountSelected = selectedAccountId === account.id;
                      const cardholder = getMemberById(account.user_id);
                      const accentColor = resolveCardAccentColor(account.color, isDark, '#8B5CF6', '#C4B5FD');
                      return (
                        <TouchableOpacity
                          key={account.id}
                          disabled={!canEdit}
                          style={[
                            styles.cardChip,
                            { borderLeftWidth: 4, borderLeftColor: accentColor },
                            isAccountSelected && {
                              borderWidth: 1.5,
                              borderLeftWidth: 4,
                              borderColor: accentColor,
                              borderLeftColor: accentColor,
                              backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                            },
                            !canEdit && !isAccountSelected && styles.readOnlyUnselectedChip,
                          ]}
                          onPress={() => setSelectedAccountId(isAccountSelected ? '' : account.id)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.cardChipIcon}>🏦</Text>
                          <View>
                            <Text
                              style={[
                                styles.cardChipName,
                                isAccountSelected && {
                                  color: accentColor,
                                  fontWeight: '700',
                                },
                              ]}
                              maxFontSizeMultiplier={1.15}
                            >
                              {isAccountSelected ? '✓ ' : ''}{account.name}{account.last_four_digits ? ` (*${account.last_four_digits})` : ''}
                            </Text>
                            <Text style={styles.cardChipSub} maxFontSizeMultiplier={1.15}>
                              持卡人：{cardholder ? cardholder.display_name : '全家通用'}
                            </Text>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>
              )}
              {isBankTransfer && bankAccounts.length === 0 && (
                <View style={styles.emptySubCardBox}>
                  <Text style={styles.emptySubCardText} maxFontSizeMultiplier={1.15}>
                    🏦 目前尚未綁定屬於您的銀行帳戶。{!inAdminMode && '（如需選用其他成員帳戶，可至「家庭設定」啟用管理員模式）'}
                  </Text>
                </View>
              )}
            </View>

            {/* 內部轉帳專屬：轉入終點（卡片或受款成員） */}
            {type === 'transfer' && (targetLinkedAccount || targetRecipientMember) && (
              <View style={styles.destinationSection}>
                <View style={styles.sectionLabelRow}>
                  <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>
                    {targetLinkedAccount ? '📥 轉入目標卡片 (終點)' : '📥 轉入受款成員 (終點)'}
                  </Text>
                </View>
                {targetLinkedAccount && (
                  <View style={[styles.destinationCardBox, { borderColor: `${targetLinkedAccount.color || '#0284C7'}50` }]}>
                    <View style={[styles.destinationCardIconBox, { backgroundColor: `${targetLinkedAccount.color || '#0284C7'}15` }]}>
                      <Text style={styles.destinationCardIcon}>{targetLinkedAccount.icon || '🚌'}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[styles.destinationCardName, { color: targetLinkedAccount.color || '#0284C7' }]}
                        maxFontSizeMultiplier={1.15}
                      >
                        {targetLinkedAccount.name}{targetLinkedAccount.last_four_digits ? ` (*${targetLinkedAccount.last_four_digits})` : ''}
                      </Text>
                      <Text style={styles.destinationCardSub} maxFontSizeMultiplier={1.15}>
                        持卡人：{targetLinkedCardholder ? targetLinkedCardholder.display_name : '全家通用'} · 卡片即時餘額：NT$ {targetLinkedAccount.balance.toLocaleString()}
                      </Text>
                    </View>
                    <View style={styles.destinationBadge}>
                      <Text style={styles.destinationBadgeText} maxFontSizeMultiplier={1.08}>入帳卡片</Text>
                    </View>
                  </View>
                )}
                {targetRecipientMember && (
                  <View style={styles.destinationMemberBox}>
                    <View style={styles.destinationMemberAvatarBox}>
                      <Text style={styles.destinationMemberAvatar}>{targetRecipientMember.avatar_url || '👤'}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.destinationMemberName} maxFontSizeMultiplier={1.15}>
                        {targetRecipientMember.display_name}
                      </Text>
                      <Text style={styles.destinationMemberSub} maxFontSizeMultiplier={1.15}>
                        家庭零用錢錢包入帳
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.destinationBadge,
                        {
                          backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5',
                          borderColor: isDark ? 'rgba(52, 211, 153, 0.4)' : '#A7F3D0',
                        },
                      ]}
                    >
                      <Text style={[styles.destinationBadgeText, { color: isDark ? '#6EE7B7' : '#059669' }]} maxFontSizeMultiplier={1.08}>受款入帳</Text>
                    </View>
                  </View>
                )}
              </View>
            )}

            {/* 發生日期與時間調整 (緊湊單行) */}
            {!canEdit ? (
              <View style={styles.readOnlyDateCard}>
                <Text style={styles.readOnlyDateCardText} maxFontSizeMultiplier={1.15}>
                  📅 發生時間：{curDateFormattedWithTime}
                </Text>
              </View>
            ) : (
              <View style={{ marginBottom: 8 }}>
                <View style={styles.dateInlineContainer}>
                  <Text style={styles.dateInlineLabel} maxFontSizeMultiplier={1.12} numberOfLines={1}>日期</Text>
                  <HorizontalScrollView
                    style={{ flex: 1, minWidth: 0 }}
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.dateInlineScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    <TouchableOpacity
                      style={[styles.dateChip, isOriginal && styles.dateChipActive]}
                      onPress={() => {
                        if (transaction?.transacted_at) {
                          setTransactedAt(transaction.transacted_at);
                          const orig = new Date(transaction.transacted_at);
                          setHourStr(String(orig.getHours()).padStart(2, '0'));
                          setMinuteStr(String(orig.getMinutes()).padStart(2, '0'));
                        }
                      }}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.dateChipText, isOriginal && styles.dateChipTextActive]}
                        maxFontSizeMultiplier={1.12}
                      >
                        原日期 ({origDateFormatted})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.dateChip, isToday && !isOriginal && styles.dateChipActive]}
                      onPress={() => setQuickDate(today)}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.dateChipText, isToday && !isOriginal && styles.dateChipTextActive]}
                        maxFontSizeMultiplier={1.12}
                      >
                        今天 ({today.getMonth() + 1}/{today.getDate()})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.dateChip, isYesterday && !isOriginal && styles.dateChipActive]}
                      onPress={() => setQuickDate(yesterday)}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.dateChipText, isYesterday && !isOriginal && styles.dateChipTextActive]}
                        maxFontSizeMultiplier={1.12}
                      >
                        昨天 ({yesterday.getMonth() + 1}/{yesterday.getDate()})
                      </Text>
                    </TouchableOpacity>

                    {/* 若選擇了其他自訂日期 */}
                    {isCustomDate && (
                      <TouchableOpacity
                        style={[styles.dateChip, styles.dateChipActive, styles.dateChipCustom]}
                        onPress={() => setDatePickerVisible(true)}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[styles.dateChipText, styles.dateChipTextActive]}
                          maxFontSizeMultiplier={1.12}
                        >
                          🗓️ {curDate.getMonth() + 1}/{curDate.getDate()}
                        </Text>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={[styles.dateMoreBtn, isCustomDate && styles.dateMoreBtnSelected]}
                      onPress={() => setDatePickerVisible(true)}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.dateMoreBtnText, isCustomDate && styles.dateMoreBtnTextSelected]}
                        maxFontSizeMultiplier={1.12}
                      >
                        {isCustomDate ? '✏️ 改選...' : '🗓️ 改選...'}
                      </Text>
                    </TouchableOpacity>
                  </HorizontalScrollView>
                </View>
                {renderTimeInputRow()}
              </View>
            )}

            {/* 🏪 店家與備註 (整合常駐操作列 · 極致瘦身) */}
            <View
              onLayout={(e) => setMerchantSectionY(e.nativeEvent.layout.y)}
              style={styles.storeNoteCard}
            >
              <View style={styles.storeNoteCardHeader}>
                <Text style={styles.storeNoteCardTitle} maxFontSizeMultiplier={1.12}>
                  🏪 店家與備註
                </Text>
                {/* 📷 拍照附收據/PDF 移至標題列右上角 */}
                {canEdit && (
                  <TouchableOpacity
                    style={[
                      styles.headerReceiptBtn,
                      !!receiptPhotoUri && styles.headerReceiptBtnActive,
                    ]}
                    onPress={handlePromptReceiptPhotoSource}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.headerReceiptBtnIcon}>{isPdfAttachment ? '📄' : '📸'}</Text>
                    <Text
                      style={[
                        styles.headerReceiptBtnText,
                        !!receiptPhotoUri && styles.headerReceiptBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      {receiptPhotoUri ? (isPdfAttachment ? 'PDF 已附 ▾' : '收據已附 ▾') : '收據/PDF'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* 第 1 行：店家輸入框（滿版） */}
              <View style={[styles.storeInputInner, !canEdit && styles.readOnlyInputWrapper]}>
                <Text style={styles.storeInputIcon}>🏪</Text>
                <TextInput
                  style={[styles.storeTextInput, !canEdit && styles.readOnlyTextInput]}
                  placeholder={canEdit ? "例如：麥當勞" : "未填店家"}
                  placeholderTextColor="#9CA3AF"
                  value={merchant}
                  onChangeText={setMerchant}
                  editable={canEdit}
                  onFocus={() => scrollToInput(merchantSectionY, 350)}
                  returnKeyType="next"
                  maxFontSizeMultiplier={1.12}
                />
                {canEdit && !!merchant && (
                  <TouchableOpacity
                    onPress={() => setMerchant('')}
                    style={styles.storeClearBtn}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <Text style={styles.storeClearBtnText}>✕</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* 常用店家快選滑動列 (緊貼店家下方，一戳秒選秒帶入) */}
              {canEdit && suggestedMerchants.length > 0 && (
                <View style={styles.quickMerchantsRowContainer}>
                  <HorizontalScrollView
                    showScrollHints
                    scrollHintBgColor={colors.background.cardSubtle}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.storeQuickChipsScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    {suggestedMerchants.map((item) => {
                      const isSelected = merchant.trim().toLowerCase() === item.toLowerCase();
                      return (
                        <TouchableOpacity
                          key={item}
                          style={[styles.merchantChip, isSelected && styles.merchantChipActive]}
                          onPress={() => setMerchant(isSelected ? '' : item)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.merchantChipText, isSelected && styles.merchantChipTextActive]}
                            maxFontSizeMultiplier={1.08}
                          >
                            {isSelected ? `✓ ${item}` : item}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>
              )}

              {/* 第 2 行：備註輸入框（滿版＋多行自動展開） */}
              <View onLayout={(e) => setNoteSectionY(e.nativeEvent.layout.y)}>
                <View style={[styles.noteInputInner, !canEdit && styles.readOnlyInputWrapper]}>
                  <Text style={styles.noteInputIcon}>📝</Text>
                  {canEdit ? (
                    <TextInput
                      style={[
                        styles.noteTextInput,
                        Platform.OS === 'web' && { height: Math.max(20, webNoteLines * 20) },
                      ]}
                      placeholder="備註（例如：好市多牛肉、多筆發票品項明細...）"
                      placeholderTextColor="#9CA3AF"
                      value={note}
                      onChangeText={setNote}
                      multiline
                      scrollEnabled={false}
                      textAlignVertical="top"
                      numberOfLines={Platform.OS === 'web' ? webNoteLines : undefined}
                      onFocus={() => scrollToInput(merchantSectionY > 0 ? merchantSectionY + noteSectionY : 0, 400)}
                      maxFontSizeMultiplier={1.12}
                    />
                  ) : (
                    <Text
                      selectable={Platform.OS === 'web' && Boolean(note)}
                      style={[styles.noteReadOnlyText, !note && styles.noteReadOnlyPlaceholder]}
                      maxFontSizeMultiplier={1.12}
                    >
                      {note || '無備註'}
                    </Text>
                  )}
                  {canEdit && !!note && (
                    <TouchableOpacity
                      onPress={() => setNote('')}
                      style={styles.noteClearBtn}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    >
                      <Text style={styles.storeClearBtnText}>✕</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              {/* 緊湊發票操作列 (對稱滿版高顯色排版) */}
              {canEdit && type === 'expense' && (
                <View style={styles.storeNoteToolbarRow}>
                  <TouchableOpacity
                    style={[
                      styles.invoiceToolbarBtn,
                      styles.invoiceToolbarBtnLeft,
                      !!invoiceNumber && { flex: 1.35 },
                      (isInvoiceExpanded || !!invoiceNumber) && styles.invoiceToolbarBtnLeftActive,
                    ]}
                    onPress={() => setIsInvoiceExpanded(prev => !prev)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.invoiceToolbarBtnIcon}>🧾</Text>
                    <Text
                      style={[
                        styles.invoiceToolbarBtnTextLeft,
                        (isInvoiceExpanded || !!invoiceNumber) && styles.invoiceToolbarBtnTextLeftActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {invoiceNumber ? `發票 ${invoiceNumber}` : '＋發票字軌'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.invoiceToolbarBtn, styles.invoiceToolbarBtnRight]}
                    onPress={() => setScannerModalVisible(true)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.invoiceToolbarBtnIcon}>📷</Text>
                    <Text style={styles.invoiceToolbarBtnTextRight} maxFontSizeMultiplier={1.08}>掃描發票</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* 📷 支出照片 / PDF 憑證縮圖預覽列 (有附件才顯示，支援點擊放大/開啟與移除) */}
            {!!receiptPhotoUri && (
              <View style={styles.memoPhotoPreviewBar}>
                <TouchableOpacity
                  onPress={() => setViewingPhotoModal(true)}
                  activeOpacity={0.8}
                  style={styles.memoPhotoThumbnailTouchable}
                >
                  {isPdfAttachment ? (
                    <View style={styles.memoPdfBadgeBox}>
                      <Text style={styles.memoPdfBadgeIcon}>📄</Text>
                    </View>
                  ) : (
                    <Image source={{ uri: receiptPhotoUri }} style={styles.memoPhotoThumbnailImg} />
                  )}
                  <View style={styles.memoPhotoTextCol}>
                    <Text style={styles.memoPhotoHintText} numberOfLines={1} maxFontSizeMultiplier={1.05}>
                      {isPdfAttachment ? `📄 ${attachmentDisplayName}` : '📷 收據已附加 (點擊放大檢視)'}
                    </Text>
                    {isPdfAttachment && (
                      <Text style={styles.memoPhotoSubHintText} numberOfLines={1} maxFontSizeMultiplier={1.05}>
                        點擊檢視 / 開啟 PDF 憑證
                      </Text>
                    )}
                  </View>
                </TouchableOpacity>
                {canEdit && (
                  <TouchableOpacity
                    style={styles.memoPhotoDeleteBtn}
                    onPress={clearReceiptAttachment}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.memoPhotoDeleteBtnText} maxFontSizeMultiplier={1.05}>✕ 移除</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* 🧾 展開之統一發票輸入與即時對獎區 (展開、有號碼或有未清除之雲端發票時顯示) */}
            {type === 'expense' && (isInvoiceExpanded || !!invoiceNumber || (!invoiceCleared && (!!transaction?.invoice_number || !!transaction?.cloud_synced_at))) && (
              <View onLayout={(e) => setInvoiceSectionY(e.nativeEvent.layout.y)} style={styles.invoiceInputContainer}>
                <View style={styles.sectionLabelRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>🧾 統一發票字軌與對獎</Text>
                    <Text style={styles.optionalBadgeText} maxFontSizeMultiplier={1.08}>(選填 · 自動對獎)</Text>
                  </View>
                  {canEdit && (
                    <TouchableOpacity
                      onPress={() => {
                        const hasInvoiceToClear = !!(
                          invoiceNumber ||
                          (!invoiceCleared && (transaction?.invoice_number || transaction?.cloud_synced_at))
                        );
                        if (hasInvoiceToClear) {
                          setInvoiceNumber('');
                          setInvoiceRandomCode('');
                          setInvoiceSellerTaxId('');
                          setScannedInvoiceItems(undefined);
                          lastScannedItemsNoteRef.current = '';
                          setInvoiceCleared(true);
                          setLocalCloudReviewedAt(undefined);
                        }
                        setIsInvoiceExpanded(false);
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.invoiceCloseText} maxFontSizeMultiplier={1.08}>
                        {(invoiceNumber || (!invoiceCleared && (transaction?.invoice_number || transaction?.cloud_synced_at))) ? '✕ 清除發票' : '收起 ▴'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                <View style={styles.invoiceInputRow}>
                  <TextInput
                    style={[
                      styles.invoiceNumberInput,
                      !canEdit && styles.readOnlyNoteInput,
                      !!invoicePreview?.winning.isWon && styles.invoiceInputWon,
                    ]}
                    placeholder={canEdit ? "例如：AB-12345678 (貼上QR碼自動解析)" : "無發票紀錄"}
                    placeholderTextColor="#9CA3AF"
                    value={invoiceNumber}
                    onChangeText={handleInvoiceInput}
                    editable={canEdit}
                    autoCapitalize="characters"
                    maxLength={11}
                    onFocus={() => scrollToInput(invoiceSectionY, 450)}
                    returnKeyType="next"
                    maxFontSizeMultiplier={1.15}
                  />
                  <TextInput
                    style={[styles.invoiceRandomCodeInput, !canEdit && styles.readOnlyNoteInput]}
                    placeholder="隨機碼"
                    placeholderTextColor="#9CA3AF"
                    value={invoiceRandomCode}
                    onChangeText={setInvoiceRandomCode}
                    editable={canEdit}
                    keyboardType="number-pad"
                    maxLength={4}
                    onFocus={() => scrollToInput(invoiceSectionY, 450)}
                    maxFontSizeMultiplier={1.15}
                  />
                </View>

                {/* 即時對獎與期別指示徽章 */}
                {invoicePreview && (
                  <View style={[
                    styles.invoiceStatusRow,
                    invoicePreview.winning.isWon && styles.invoiceStatusRowWon,
                    transaction?.invoice_status === 'claimed' && styles.invoiceStatusRowClaimed,
                  ]}>
                    <Text style={[
                      styles.invoiceStatusText,
                      invoicePreview.winning.isWon && styles.invoiceStatusTextWon,
                      transaction?.invoice_status === 'claimed' && styles.invoiceStatusTextClaimed,
                    ]} maxFontSizeMultiplier={1.08}>
                      {transaction?.invoice_status === 'claimed'
                        ? `✅ 已兌領獎金 NT$ ${(transaction.invoice_prize_amount || invoicePreview.winning.prizeAmount).toLocaleString()}`
                        : invoicePreview.winning.isDrawn
                        ? invoicePreview.winning.isWon
                          ? `🎉 中獎 NT$ ${invoicePreview.winning.prizeAmount.toLocaleString()} (${invoicePreview.winning.prizeName})`
                          : `未中獎 (${invoicePreview.periodLabel})`
                        : `🎯 歸屬 ${invoicePreview.periodLabel} (待開獎)`}
                    </Text>
                  </View>
                )}

                {/* 雲端發票自動校正與明細資訊卡 */}
                {!invoiceCleared && (transaction?.invoice_sync_status === 'matched_cloud' || transaction?.invoice_sync_status === 'cloud_imported') && (
                  <View style={styles.cloudInvoiceCard}>
                    <View style={styles.cloudInvoiceCardHeader}>
                      <Text style={styles.cloudInvoiceCardTitle}>☁️ 財政部雲端發票已自動校正</Text>
                      {!!transaction.cloud_synced_at && (
                        <Text style={styles.cloudInvoiceCardTime}>
                          {new Date(transaction.cloud_synced_at).toLocaleDateString()} 同步
                        </Text>
                      )}
                    </View>
                    <Text style={styles.cloudInvoiceCardSubtext}>
                      來源載具：{formatCloudCarrierDisplayLabel(transaction.cloud_carrier_name) || '雲端載具'} · {transaction.invoice_sync_status === 'matched_cloud' ? '已自動補齊官方號碼與明細' : '由雲端發票自動匯入'}
                    </Text>
                    {/* 若有商品細項，展示商品清單 */}
                    {Array.isArray(transaction.invoice_items) && transaction.invoice_items.length > 0 && (
                      <View style={styles.cloudInvoiceItemsBox}>
                        <Text style={styles.cloudInvoiceItemsTitle}>📦 官方明細清單：</Text>
                        {transaction.invoice_items.map((item, idx) => (
                          <View key={idx} style={styles.cloudInvoiceItemRow}>
                            <Text style={styles.cloudInvoiceItemName} numberOfLines={1}>• {item.name}</Text>
                            <Text style={styles.cloudInvoiceItemQty}>x{item.quantity}</Text>
                            <Text style={styles.cloudInvoiceItemPrice}>NT$ {item.amount.toLocaleString()}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                    <View style={styles.cloudInvoicePreserveNotice}>
                      <Text style={styles.cloudInvoicePreserveNoticeText}>
                        🛡️ 系統已自動保留您手動設定之自訂分類、付款人與個人記事備註。
                      </Text>
                    </View>
                    {!isReadOnly && canReviewCloudInvoiceTransaction(transaction, currentUser, currentLedger, inAdminMode) && (
                      <View style={styles.cloudReviewStatusRow}>
                        {localCloudReviewedAt ? (
                          <View
                            style={[
                              styles.cloudReviewedBadge,
                              {
                                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#DCFCE7',
                                borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : '#86EFAC',
                              },
                            ]}
                          >
                            <Text style={[styles.cloudReviewedBadgeText, { color: isDark ? '#6EE7B7' : '#15803D' }]}>
                              {`✅ 已核對（${extractLocalYmdFromIso(localCloudReviewedAt) || '完成'}）`}
                            </Text>
                          </View>
                        ) : (
                          <TouchableOpacity
                            style={[
                              styles.cloudReviewConfirmBtn,
                              {
                                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.24)' : '#16A34A',
                                borderColor: isDark ? 'rgba(52, 211, 153, 0.5)' : '#15803D',
                              },
                              isMarkingReviewed && { opacity: 0.65 },
                            ]}
                            disabled={isMarkingReviewed}
                            activeOpacity={0.8}
                            onPress={async () => {
                              if (!transaction || isMarkingReviewed) return;
                              setIsMarkingReviewed(true);
                              try {
                                const nowIso = new Date().toISOString();
                                const ok = await updateTransaction(transaction.id, {
                                  cloud_reviewed_at: nowIso,
                                  silentSync: true,
                                });
                                if (ok) {
                                  setLocalCloudReviewedAt(nowIso);
                                }
                              } finally {
                                setIsMarkingReviewed(false);
                              }
                            }}
                          >
                            <Text style={styles.cloudReviewConfirmBtnText} maxFontSizeMultiplier={1.08}>
                              {isMarkingReviewed ? '同步標記中...' : '✓ 確認無誤（標記已核對）'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}
                  </View>
                )}

                {/* 發票防重複記帳即時警示橫幅 */}
                {duplicateInvoiceTx && (
                  <View style={styles.duplicateWarningBox}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 3 }}>
                      <Text style={styles.duplicateWarningIcon}>⚠️</Text>
                      <Text style={styles.duplicateWarningTitle} maxFontSizeMultiplier={1.12}>
                        偵測到此發票號碼已在帳本中記錄過！
                      </Text>
                    </View>
                    <Text style={styles.duplicateWarningDesc} maxFontSizeMultiplier={1.08}>
                      已由【{(getMemberById(duplicateInvoiceTx.paid_by) || currentUser).display_name}】於 {duplicateInvoiceTx.transacted_at ? duplicateInvoiceTx.transacted_at.split('T')[0] : '歷史記錄'} 登記（{duplicateInvoiceTx.merchant || '消費'} NT$ ${duplicateInvoiceTx.amount.toLocaleString()}），請確認避免重複記帳。
                    </Text>
                  </View>
                )}
              </View>
            )}
          </>
        )}

        {/* 操作按鈕群 */}
        {canEdit ? (
          <View style={styles.btnRow}>
            <TouchableOpacity style={styles.deleteBtn} onPress={handleDelete}>
              <Text style={styles.deleteBtnText} maxFontSizeMultiplier={1.15}>
                {transaction.type === 'memo' ? '🗑️ 刪除備忘' : '🗑️ 刪除紀錄'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.submitBtn,
                (type === 'expense' || transaction.type === 'expense') && styles.submitBtnExpense,
                (type === 'income' || transaction.type === 'income') && styles.submitBtnIncome,
                (type === 'transfer' || transaction.type === 'transfer') && (targetRecipientMember ? styles.submitBtnAllowance : styles.submitBtnTransfer),
                (type === 'memo' || transaction.type === 'memo') && styles.submitBtnMemo,
                (isSubmitting || isUploadingPhoto) && { opacity: 0.6 },
              ]}
              disabled={isSubmitting || isUploadingPhoto}
              onPress={handleSubmit}
            >
              <Text style={styles.submitBtnText} maxFontSizeMultiplier={1.15}>
                {isSubmitting || isUploadingPhoto
                  ? (isUploadingPhoto ? '⏳ 上傳收據中...' : '⏳ 儲存中...')
                  : '儲存修改'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (transaction.type === 'memo' && canEditCompletion && hasCompletionChanges) ? (
          <View style={styles.btnRow}>
            <TouchableOpacity style={styles.readOnlyInlineCloseBtn} onPress={onClose} activeOpacity={0.8}>
              <Text style={styles.readOnlyCloseBtnText} maxFontSizeMultiplier={1.15}>關閉</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.submitBtn,
                styles.submitBtnMemo,
                (isSubmitting || isUploadingPhoto) && { opacity: 0.6 },
              ]}
              disabled={isSubmitting || isUploadingPhoto}
              onPress={handleSubmit}
            >
              <Text style={styles.submitBtnText} maxFontSizeMultiplier={1.15}>
                {isSubmitting ? '⏳ 儲存中...' : '儲存回報'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.readOnlyBtnRow}>
            <TouchableOpacity style={styles.readOnlyCloseBtn} onPress={onClose} activeOpacity={0.8}>
              <Text style={styles.readOnlyCloseBtnText} maxFontSizeMultiplier={1.15}>
                {transaction.type === 'memo' ? '關閉' : '關閉明細'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* 🏷️ 選擇記事標籤抽屜 (Bottom Sheet 內置浮層) */}
      {isMemoTagDrawerOpen && (
        <View style={styles.memoDrawerOverlay}>
          <TouchableOpacity
            style={styles.memoDrawerBackdrop}
            activeOpacity={1}
            onPress={closeMemoTagDrawer}
          />
          <View style={styles.memoDrawerCard}>
            <View style={styles.memoDrawerHandle} />
            <View style={styles.memoDrawerHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.memoDrawerTitle} maxFontSizeMultiplier={1.12}>🏷️ 選擇生活記事標籤</Text>
                <Text style={styles.memoDrawerSubtitle} maxFontSizeMultiplier={1.05}>點選加入標籤，長按可移除自訂標籤</Text>
              </View>
              {!!activeMemoTag && (
                <TouchableOpacity
                  style={styles.memoDrawerClearBtn}
                  onPress={() => {
                    setNote(prev => removeMemoTag(prev));
                    closeMemoTagDrawer();
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={styles.memoDrawerClearBtnText}>✕ 清除當前標籤</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.memoDrawerCloseBtn}
                onPress={closeMemoTagDrawer}
                activeOpacity={0.7}
              >
                <Text style={styles.memoDrawerCloseBtnText}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView
              style={styles.memoDrawerScrollBody}
              contentContainerStyle={styles.memoDrawerScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {/* 第一區：六大協作看板（預設收合關鍵字小抄） */}
              <View style={styles.memoDrawerSectionHeaderRow}>
                <Text style={styles.memoDrawerSectionTitle} maxFontSizeMultiplier={1.08}>
                  ⚡ 六大協作看板
                </Text>
                <TouchableOpacity
                  style={[
                    styles.memoDrawerGuideToggleBtn,
                    isCollabGuideExpanded && styles.memoDrawerGuideToggleBtnActive,
                  ]}
                  onPress={() => setIsCollabGuideExpanded(prev => !prev)}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.memoDrawerGuideToggleText,
                      isCollabGuideExpanded && styles.memoDrawerGuideToggleTextActive,
                    ]}
                    maxFontSizeMultiplier={1.05}
                  >
                    {isCollabGuideExpanded ? 'ℹ️ 收起說明 ▴' : 'ℹ️ 觸發關鍵字 ▾'}
                  </Text>
                </TouchableOpacity>
              </View>
              <View style={styles.memoDrawerTagGrid}>
                {COLLAB_MEMO_QUICK_TAGS.map((tag) => {
                  const active = isMemoTagActive(note, tag);
                  return (
                    <TouchableOpacity
                      key={tag}
                      style={[
                        styles.memoDrawerTagChip,
                        styles.memoDrawerTagChipCollab,
                        active && styles.memoDrawerTagChipActive,
                      ]}
                      onPress={() => {
                        if (active) {
                          setNote(prev => removeMemoTag(prev));
                        } else {
                          setNote(prev => toggleMemoTag(prev, tag));
                          recordMemoTag(tag, true);
                        }
                        closeMemoTagDrawer();
                      }}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.memoDrawerTagChipText,
                          styles.memoDrawerTagChipCollabText,
                          active && styles.memoDrawerTagChipTextActive,
                        ]}
                        maxFontSizeMultiplier={1.08}
                      >
                        {tag}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {isCollabGuideExpanded && (
                <View style={styles.memoDrawerGuideCard}>
                  <Text style={styles.memoDrawerGuideCardTitle} maxFontSizeMultiplier={1.1}>
                    ✏️ 直接輸入以下關鍵字也會自動啟動看板：
                  </Text>
                  {COLLAB_KEYWORD_GUIDE_ITEMS.map((item) => (
                    <Text
                      key={item.tag}
                      style={styles.memoDrawerGuideCardItem}
                      maxFontSizeMultiplier={1.12}
                    >
                      • <Text style={styles.memoDrawerGuideCardTag}>{item.tag}</Text>
                      {item.scopeHint ? `（${item.scopeHint}）` : ''}：{item.keywords}
                    </Text>
                  ))}
                </View>
              )}

              <View style={styles.memoDrawerSectionDivider} />

              {/* 第二區：一般生活記事（預設收合隱藏功能說明） */}
              <View style={styles.memoDrawerSectionHeaderRow}>
                <Text style={styles.memoDrawerSectionTitle} maxFontSizeMultiplier={1.08}>
                  📝 一般生活記事
                </Text>
                <TouchableOpacity
                  style={[
                    styles.memoDrawerGuideToggleBtn,
                    isGeneralGuideExpanded && styles.memoDrawerGuideToggleBtnActive,
                  ]}
                  onPress={() => setIsGeneralGuideExpanded(prev => !prev)}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.memoDrawerGuideToggleText,
                      isGeneralGuideExpanded && styles.memoDrawerGuideToggleTextActive,
                    ]}
                    maxFontSizeMultiplier={1.05}
                  >
                    {isGeneralGuideExpanded ? 'ℹ️ 收起說明 ▴' : 'ℹ️ 隱藏功能 ▾'}
                  </Text>
                </TouchableOpacity>
              </View>
              {isGeneralGuideExpanded && (
                <View style={[styles.memoDrawerGuideCard, { marginTop: 0, marginBottom: 8 }]}>
                  <Text style={styles.memoDrawerGuideCardTitle} maxFontSizeMultiplier={1.1}>
                    ✨ 這些一般標籤內建自動連動與快選功能：
                  </Text>
                  {GENERAL_FEATURE_GUIDE_ITEMS.map((item) => (
                    <Text
                      key={item.tag}
                      style={styles.memoDrawerGuideCardItem}
                      maxFontSizeMultiplier={1.12}
                    >
                      • <Text style={styles.memoDrawerGuideCardTag}>{item.tag}</Text>：{item.description}
                    </Text>
                  ))}
                </View>
              )}
              <View style={styles.memoDrawerTagGrid}>
                {GENERAL_MEMO_QUICK_TAGS.map((tag) => {
                  const active = isMemoTagActive(note, tag);
                  return (
                    <TouchableOpacity
                      key={tag}
                      style={[styles.memoDrawerTagChip, active && styles.memoDrawerTagChipActive]}
                      onPress={() => {
                        if (active) {
                          setNote(prev => removeMemoTag(prev));
                        } else {
                          setNote(prev => toggleMemoTag(prev, tag));
                          recordMemoTag(tag, true);
                        }
                        closeMemoTagDrawer();
                      }}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[styles.memoDrawerTagChipText, active && styles.memoDrawerTagChipTextActive]}
                        maxFontSizeMultiplier={1.08}
                      >
                        {tag}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* 第三區：我的自訂標籤（長按移除，命中協作關鍵字者自動標記 ⚡） */}
              {customMemoTags.length > 0 && (
                <>
                  <View style={styles.memoDrawerSectionDivider} />
                  <View style={styles.memoDrawerSectionHeaderRow}>
                    <Text style={styles.memoDrawerSectionTitle} maxFontSizeMultiplier={1.08}>
                      🏷️ 我的自訂標籤（長按移除）
                    </Text>
                  </View>
                  <View style={styles.memoDrawerTagGrid}>
                    {customMemoTags.map((tag) => {
                      const active = isMemoTagActive(note, tag);
                      const isCollab = isCollabMemoTag(tag);
                      return (
                        <TouchableOpacity
                          key={tag}
                          style={[
                            styles.memoDrawerTagChip,
                            isCollab && styles.memoDrawerTagChipCollab,
                            active && styles.memoDrawerTagChipActive,
                          ]}
                          onPress={() => {
                            if (active) {
                              setNote(prev => removeMemoTag(prev));
                            } else {
                              setNote(prev => toggleMemoTag(prev, tag));
                              recordMemoTag(tag, true);
                            }
                            closeMemoTagDrawer();
                          }}
                          onLongPress={() => handleLongPressMemoTag(tag)}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[
                              styles.memoDrawerTagChipText,
                              isCollab && styles.memoDrawerTagChipCollabText,
                              active && styles.memoDrawerTagChipTextActive,
                            ]}
                            maxFontSizeMultiplier={1.08}
                          >
                            {isCollab ? `${tag} ⚡` : tag}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      )}

      {/* 📋 常用生活範本與智慧快選組裝抽屜 (Bottom Sheet 內置浮層) */}
      {isMemoTemplateDrawerOpen && (
        <View style={styles.memoDrawerOverlay}>
          <TouchableOpacity
            style={styles.memoDrawerBackdrop}
            activeOpacity={1}
            onPress={closeMemoTemplateDrawer}
          />
          <View style={[styles.memoDrawerCard, { maxHeight: '96%' }]}>
            <View style={styles.memoDrawerHandle} />
            
            {/* 頁籤切換 Header */}
            <View style={styles.memoDrawerTabHeader}>
              <View style={styles.memoDrawerTabRow}>
                <TouchableOpacity
                  style={[styles.memoDrawerTabBtn, memoDrawerTab === 'templates' && styles.memoDrawerTabBtnActive]}
                  onPress={() => setMemoDrawerTab('templates')}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.memoDrawerTabBtnText, memoDrawerTab === 'templates' && styles.memoDrawerTabBtnTextActive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                    maxFontSizeMultiplier={1.08}
                  >
                    📋 常用範本
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.memoDrawerTabBtn, memoDrawerTab === 'quickBuilder' && styles.memoDrawerTabBtnActive]}
                  onPress={() => setMemoDrawerTab('quickBuilder')}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.memoDrawerTabBtnText, memoDrawerTab === 'quickBuilder' && styles.memoDrawerTabBtnTextActive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                    maxFontSizeMultiplier={1.08}
                  >
                    🪄 快選組裝
                  </Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.memoDrawerDoneBtn}
                onPress={closeMemoTemplateDrawer}
                activeOpacity={0.7}
              >
                <Text
                  style={styles.memoDrawerDoneBtnText}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.08}
                >
                  完成 ✓{checklistItemsCount > 0 ? ` (${checklistItemsCount})` : ''}
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.memoDrawerScrollBody}
              contentContainerStyle={{ paddingBottom: 20 }}
              showsVerticalScrollIndicator={false}
            >
              {memoDrawerTab === 'templates' ? (
                <View style={styles.memoTemplateListContainer}>
                  <Text style={styles.memoDrawerSectionDesc} maxFontSizeMultiplier={1.05}>
                    點選即可一鍵整套帶入生活清單範本：
                  </Text>
                  {BUILTIN_MEMO_TEMPLATES.map((tmpl) => (
                    <TouchableOpacity
                      key={tmpl.id}
                      style={styles.memoTemplateCardItem}
                      onPress={() => {
                        handleSelectTemplate(tmpl);
                        closeMemoTemplateDrawer();
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.memoTemplateCardIcon}>{tmpl.icon}</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.memoTemplateCardTitle} maxFontSizeMultiplier={1.08}>{tmpl.title}</Text>
                        <Text style={styles.memoTemplateCardDesc} maxFontSizeMultiplier={1.05} numberOfLines={1}>
                          {tmpl.description || '點選自動帶入清單範本'}
                        </Text>
                      </View>
                      <View style={styles.memoTemplateCardArrowBadge}>
                        <Text style={styles.memoTemplateCardArrowText}>＋帶入</Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : (
                <View style={styles.memoQuickBuilderContainer}>
                  {/* 7 大情境領域切換膠囊 */}
                  <Text style={styles.memoDrawerSectionDesc} maxFontSizeMultiplier={1.05}>
                    切換情境領域，點擊作業或項目立即追加至待辦中：
                  </Text>
                  <HorizontalScrollView
                    ref={domainScrollRef}
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.builderDomainChipsRow}
                    onLayout={(e) => {
                      domainScrollViewportWidthRef.current = e.nativeEvent.layout.width;
                      if (isMemoTemplateDrawerOpen && memoDrawerTab === 'quickBuilder') {
                        scrollActiveDomainIntoView(activeBuilderDomainKey, false);
                      }
                    }}
                  >
                    {orderedBuilderDomains.map(d => {
                      const isCur = currentBuilderConfig?.domain === d.key;
                      return (
                        <TouchableOpacity
                          key={d.key}
                          style={[styles.builderDomainChip, isCur && styles.builderDomainChipActive]}
                          onLayout={(e) => {
                            domainChipLayoutsRef.current[d.key] = {
                              x: e.nativeEvent.layout.x,
                              width: e.nativeEvent.layout.width,
                            };
                            if (d.key === activeBuilderDomainKey && isMemoTemplateDrawerOpen && memoDrawerTab === 'quickBuilder') {
                              scrollActiveDomainIntoView(d.key, false);
                            }
                          }}
                          onPress={() => {
                            setHasManualBuilderDomainOverride(true);
                            setSelectedBuilderDomain(d.key);
                            scrollActiveDomainIntoView(d.key, true);
                          }}
                          activeOpacity={0.75}
                        >
                          <Text style={[styles.builderDomainChipText, isCur && styles.builderDomainChipTextActive]} maxFontSizeMultiplier={1.08}>
                            {d.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>

                  {/* 📝 當前待辦即時鏡像預覽盒 (解決抽屜擋住背後輸入框盲點，支援滾動與撤銷) */}
                  <View style={styles.memoDrawerLivePreviewCard}>
                    <View style={styles.memoDrawerLivePreviewHeader}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                        <Text
                          style={styles.memoDrawerLivePreviewTitle}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                          maxFontSizeMultiplier={1.08}
                        >
                          📝 當前待辦{checklistItemsCount > 0 ? ` (${checklistItemsCount}項)` : ''}
                        </Text>
                      </View>
                      {checklistItemsCount > 0 && (
                        <TouchableOpacity
                          style={styles.memoDrawerUndoBtn}
                          onPress={handleUndoLastChecklistItem}
                          activeOpacity={0.7}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        >
                          <Text
                            style={styles.memoDrawerUndoBtnText}
                            numberOfLines={1}
                            maxFontSizeMultiplier={1.08}
                          >
                            ⎌ 撤回最後一項
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <ScrollView
                      ref={previewScrollRef}
                      style={styles.memoDrawerLivePreviewScroll}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator={true}
                      onContentSizeChange={() => previewScrollRef.current?.scrollToEnd({ animated: true })}
                    >
                      <Text style={styles.memoDrawerLivePreviewText} maxFontSizeMultiplier={1.05}>
                        {note.trim() || '尚未加入項目，請點選下方時段/科目與作業立即追加待辦'}
                      </Text>
                    </ScrollView>
                  </View>

                  {currentBuilderConfig && (
                    <View style={styles.drawerQuickBuilderInner}>
                      <Text style={styles.schoolQuickRowLabel} maxFontSizeMultiplier={1.05}>
                        {currentBuilderConfig.step1Label}（目前：{effectiveQuickSubject}）：
                      </Text>
                      <View style={styles.schoolQuickChipsRow}>
                        {currentBuilderConfig.subjects.map((subj) => {
                          const isSelected = effectiveQuickSubject === subj;
                          return (
                            <TouchableOpacity
                              key={subj}
                              style={[
                                styles.schoolSubjectChip,
                                isSelected && styles.schoolSubjectChipActive,
                              ]}
                              activeOpacity={0.75}
                              onPress={() => setSelectedSchoolSubject(subj)}
                            >
                              <Text
                                style={[
                                  styles.schoolSubjectChipText,
                                  isSelected && styles.schoolSubjectChipTextActive,
                                ]}
                                maxFontSizeMultiplier={1.08}
                              >
                                {subj}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <Text style={[styles.schoolQuickRowLabel, { marginTop: 10 }]} maxFontSizeMultiplier={1.05}>
                        {currentBuilderConfig.step2LabelPrefix}「{effectiveQuickSubject}」項目 (可連續快點加入)：
                      </Text>
                      <View style={styles.schoolQuickChipsRow}>
                        {currentBuilderConfig.tasks.map((task) => {
                          const chipLabel = currentBuilderConfig.omitSubjectPrefix
                            ? `＋${task}`
                            : `＋${effectiveQuickSubject}${
                                currentBuilderConfig.subjectSeparator ??
                                (/^\d{1,2}:\d{2}/.test(effectiveQuickSubject) ? ' ' : '')
                              }${task}`;
                          return (
                            <TouchableOpacity
                              key={task}
                              style={styles.schoolActionChip}
                              activeOpacity={0.75}
                              onPress={() =>
                                setNote((prev) =>
                                  appendSchoolChecklistItem(
                                    prev,
                                    effectiveQuickSubject,
                                    task,
                                    currentBuilderConfig.defaultTag,
                                    {
                                      subjectSeparator: currentBuilderConfig.subjectSeparator,
                                      omitSubjectPrefix: currentBuilderConfig.omitSubjectPrefix,
                                    }
                                  )
                                )
                              }
                            >
                              <Text style={styles.schoolActionChipText} maxFontSizeMultiplier={1.08}>
                                {chipLabel}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <Text style={[styles.schoolQuickRowLabel, { marginTop: 10 }]} maxFontSizeMultiplier={1.05}>
                        {currentBuilderConfig.step3Label}
                      </Text>
                      <View style={styles.schoolQuickChipsRow}>
                        {currentBuilderConfig.routines.map((item) => (
                          <TouchableOpacity
                            key={item}
                            style={styles.schoolRoutineChip}
                            activeOpacity={0.75}
                            onPress={() =>
                              setNote((prev) =>
                                appendSchoolChecklistItem(
                                  prev,
                                  null,
                                  item,
                                  currentBuilderConfig.defaultTag
                                )
                              )
                            }
                          >
                            <Text style={styles.schoolRoutineChipText} maxFontSizeMultiplier={1.08}>
                              ＋{item}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  )}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      )}

      {/* 📂 支出全部分類抽屜 Modal (支出分頁極致瘦身) */}
      {isCategoryDrawerOpen && (
        <View style={styles.memoDrawerOverlay}>
          <TouchableOpacity
            style={styles.memoDrawerBackdrop}
            activeOpacity={1}
            onPress={() => {
              setIsCategoryDrawerOpen(false);
              setCategorySearchQuery('');
            }}
          />
          <View style={styles.memoDrawerCard}>
            <View style={styles.memoDrawerHandle} />
            <View style={styles.memoDrawerHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.memoDrawerTitle} maxFontSizeMultiplier={1.12}>📂 選擇記帳分類</Text>
                <Text style={styles.memoDrawerSubtitle} maxFontSizeMultiplier={1.05}>
                  共 {availableCategories.length} 個分類，點選即可選定
                </Text>
              </View>
              <TouchableOpacity
                style={styles.memoDrawerCloseBtn}
                onPress={() => {
                  setIsCategoryDrawerOpen(false);
                  setCategorySearchQuery('');
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.memoDrawerCloseBtnText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* 快速搜尋框 (大於 10 個分類時顯示) */}
            {availableCategories.length > 10 && (
              <View style={styles.categorySearchContainer}>
                <TextInput
                  style={styles.categorySearchInput}
                  placeholder="🔍 搜尋分類名稱..."
                  placeholderTextColor="#94A3B8"
                  value={categorySearchQuery}
                  onChangeText={setCategorySearchQuery}
                  maxFontSizeMultiplier={1.08}
                />
              </View>
            )}

            <ScrollView
              style={styles.memoDrawerScrollBody}
              contentContainerStyle={styles.categoryDrawerGrid}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {filteredDrawerCategories.map((cat) => {
                const isSelected = selectedCategoryId === cat.id;
                return (
                  <TouchableOpacity
                    key={cat.id}
                    disabled={!canEdit}
                    style={[
                      styles.categoryDrawerCardItem,
                      isSelected && { borderColor: cat.color, backgroundColor: `${cat.color}20` },
                    ]}
                    onPress={() => {
                      setSelectedCategoryId(cat.id);
                      setIsCategoryDrawerOpen(false);
                      setCategorySearchQuery('');
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.categoryDrawerItemIcon}>{getCategoryIcon(cat.icon)}</Text>
                    <Text
                      style={[
                        styles.categoryDrawerItemText,
                        isSelected && { color: cat.color, fontWeight: '700' },
                      ]}
                      maxFontSizeMultiplier={1.1}
                    >
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      )}
    </View>
  </KeyboardAvoidingView>

  <DatePickerModal
    visible={datePickerVisible}
    onClose={() => setDatePickerVisible(false)}
    selectedDate={curDate}
    onSelectDate={handleSelectDate}
  />

  <DatePickerModal
    visible={reminderDatePickerVisible}
    onClose={() => setReminderDatePickerVisible(false)}
    selectedDate={memoReminderDate ? new Date(`${memoReminderDate}T00:00:00`) : new Date()}
    initialMode={reminderPickerInitialMode}
    title="⏰ 選擇提醒日期 (支援國曆＆農曆)"
    onSelectDate={(newDate: Date, pickedMode?: CalendarSystem) => {
      const ymd = `${newDate.getFullYear()}-${String(newDate.getMonth() + 1).padStart(2, '0')}-${String(newDate.getDate()).padStart(2, '0')}`;
      setMemoReminderRelay(false);
      setMemoReminderRelayOffset(undefined);
      userManuallySetReminderRef.current = true;
      hasAutoFilledOnceRef.current = false;
      lastAutoDetectedDateRef.current = '';
      setMemoReminderDate(ymd);
      if (pickedMode) {
        setMemoReminderCalendar(pickedMode);
      }
      if (memoReminderRepeat === 'lunar_1_15' || memoReminderRepeat === 'lunar_2_16') {
        const l = solarToLunar(newDate);
        if (memoReminderRepeat === 'lunar_1_15' && l.lunarDay !== 1 && l.lunarDay !== 15) {
          setMemoReminderRepeat('monthly');
          baseReminderDateRef.current = ymd;
          baseReminderCalendarRef.current = pickedMode || 'solar';
        } else if (memoReminderRepeat === 'lunar_2_16' && l.lunarDay !== 2 && l.lunarDay !== 16) {
          setMemoReminderRepeat('monthly');
          baseReminderDateRef.current = ymd;
          baseReminderCalendarRef.current = pickedMode || 'solar';
        }
      } else {
        baseReminderDateRef.current = ymd;
        baseReminderCalendarRef.current = pickedMode || 'solar';
      }
      setReminderDatePickerVisible(false);
    }}
  />

  <InvoiceScannerModal
    visible={scannerModalVisible}
    onClose={() => setScannerModalVisible(false)}
    onScanSuccess={handleScanSuccess}
  />

  <ImageViewerModal
    visible={viewingPhotoModal}
    onClose={() => setViewingPhotoModal(false)}
    imageUrl={receiptPhotoUri}
    mimeType={receiptPhotoMimeType}
    fileName={receiptPhotoName}
    title={transaction?.type === 'memo' ? '生活記事附件憑證' : '消費收據 / 保固憑證'}
    onDelete={canEdit ? () => {
      clearReceiptAttachment();
      setViewingPhotoModal(false);
    } : undefined}
  />

  <ReceiptSourceModal
    visible={receiptSourceModalVisible}
    mode={receiptSourceModalMode}
    hasExisting={!!receiptPhotoUri}
    existingIsPdf={isPdfAttachment}
    existingFileName={attachmentDisplayName}
    onPickCamera={handlePickReceiptFromCamera}
    onPickImageLibrary={handlePickReceiptFromLibrary}
    onPickDocument={handlePickReceiptFromDocument}
    onRemove={clearReceiptAttachment}
    onClose={() => setReceiptSourceModalVisible(false)}
  />
</Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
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
    paddingBottom: Platform.OS === 'ios' ? 32 : 16,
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
    fontSize: 16,
    fontWeight: '700',
    color: colors.text.primary,
  },
  headerDateBadge: {
    fontSize: 12,
    color: colors.text.muted,
    marginTop: 2,
    fontWeight: '500',
  },
  readOnlyBadge: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FDE68A',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  readOnlyBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
  },
  readOnlyTopBanner: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FCD34D',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  readOnlyTopBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  readOnlyTopBannerIcon: {
    fontSize: 14,
    lineHeight: 18,
  },
  readOnlyTopBannerTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
  },
  readOnlyTopBannerDesc: {
    fontSize: 11.5,
    color: isDark ? '#FCD34D' : '#B45309',
    marginTop: 4,
    lineHeight: 16,
  },
  readOnlyDateCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  readOnlyDateCardText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.primary,
  },
  closeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
  },
  closeText: {
    fontSize: 14,
    color: colors.text.muted,
    fontWeight: '700',
  },
  scrollArea: {
    width: '100%',
    flexShrink: 1,
  },
  scrollContent: {
    width: '100%',
    paddingBottom: 20,
  },
  transferBanner: {
    flexDirection: 'row',
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    alignItems: 'center',
    gap: 10,
  },
  transferBannerIcon: {
    fontSize: 22,
    color: colors.brand.primaryText,
  },
  transferBannerContent: {
    flex: 1,
  },
  transferBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand.primaryText,
    marginBottom: 2,
  },
  transferBannerDesc: {
    fontSize: 12,
    color: colors.brand.primaryText,
    lineHeight: 16,
  },
  typeToggle: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
  },
  typeBtn: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 8,
  },
  typeBtnActiveExpense: {
    backgroundColor: '#EF4444',
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 1,
  },
  typeBtnActiveIncome: {
    backgroundColor: '#10B981',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 1,
  },
  typeText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.muted,
  },
  typeTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    marginBottom: 6,
    marginTop: 2,
  },
  amountContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.input : '#F9FAFB',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 12,
    minHeight: 48,
  },
  currencySymbol: {
    fontSize: 20,
    fontWeight: '700',
    color: '#4F46E5',
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    fontSize: 24,
    fontWeight: '700',
    color: colors.text.primary,
    minWidth: 0,
    height: 42,
    padding: 0,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 14,
  },
  categoryChipIcon: {
    fontSize: 13,
    marginRight: 4,
  },
  categoryChipText: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  payerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  payerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 14,
  },
  payerChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
    borderWidth: 1.5,
  },
  payerAvatar: {
    fontSize: 14,
    marginRight: 4,
  },
  payerName: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  payerNameActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  sectionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  reminderSectionLabelRow: {
    justifyContent: 'space-between',
    gap: 8,
  },
  dateHintText: {
    fontSize: 12,
    color: isDark ? '#FB923C' : '#EA580C',
    fontWeight: '700',
    marginLeft: 6,
  },
  dateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  timeInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: isDark ? colors.background.input : '#F9FAFB',
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginTop: 0,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  timeLabelContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  timeLabelIcon: {
    fontSize: 14,
  },
  timeLabelText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  timeInputsWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timeDigitInput: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#D1D5DB',
    borderRadius: 8,
    width: 44,
    height: 36,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.primary,
    paddingVertical: 0,
  },
  timeColonText: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text.muted,
  },
  timeNowBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 10,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
  },
  timeNowBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  dateChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  dateChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  dateChipCustom: {
    backgroundColor: isDark ? 'rgba(249, 115, 22, 0.15)' : '#FFF7ED',
    borderColor: '#F97316',
  },
  dateChipText: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  dateChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  dateMoreBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateMoreBtnSelected: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  dateMoreBtnText: {
    fontSize: 12,
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  dateMoreBtnTextSelected: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  clearMerchantText: {
    fontSize: 12,
    color: colors.brand.primaryText,
    fontWeight: '500',
  },
  dismissKeyboardText: {
    fontSize: 12,
    color: colors.brand.primaryText,
    fontWeight: '600',
    marginLeft: 'auto',
  },
  merchantInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    borderRadius: 10,
    backgroundColor: isDark ? colors.background.input : '#F9FAFB',
    paddingHorizontal: 10,
    marginBottom: 8,
    minHeight: 38,
  },
  merchantInputIcon: {
    fontSize: 15,
    marginRight: 6,
  },
  merchantInput: {
    flex: 1,
    fontSize: 13,
    color: colors.text.primary,
    paddingVertical: 7,
  },
  merchantClearBtn: {
    padding: 4,
  },
  merchantClearBtnText: {
    fontSize: 14,
    color: colors.text.muted,
  },
  merchantChipsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 10,
    paddingHorizontal: 1,
  },
  merchantChip: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  merchantChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  merchantChipText: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  merchantChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  noteInput: {
    backgroundColor: isDark ? colors.background.input : '#F9FAFB',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    paddingHorizontal: 10,
    paddingTop: Platform.OS === 'ios' ? 9 : 8,
    paddingBottom: Platform.OS === 'ios' ? 9 : 8,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text.primary,
    marginBottom: 14,
    width: '100%',
    minHeight: 38,
    maxHeight: 120,
  },
  btnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  deleteBtn: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.18)' : '#FEE2E2',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
  },
  deleteBtnText: {
    color: isDark ? '#F87171' : '#DC2626',
    fontSize: 13,
    fontWeight: '700',
  },
  submitBtn: {
    flex: 1,
    backgroundColor: colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.brand.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3,
  },
  submitBtnExpense: {
    backgroundColor: '#EF4444',
    shadowColor: '#EF4444',
  },
  submitBtnIncome: {
    backgroundColor: '#10B981',
    shadowColor: '#10B981',
  },
  submitBtnTransfer: {
    backgroundColor: isDark ? '#1D5B8A' : '#0284C7',
    shadowColor: isDark ? '#0C4A6E' : '#0284C7',
  },
  submitBtnAllowance: {
    backgroundColor: '#8B5CF6',
    shadowColor: '#8B5CF6',
  },
  submitBtnMemo: {
    backgroundColor: isDark ? '#B45309' : '#D97706',
    shadowColor: isDark ? '#78350F' : '#D97706',
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  manageMethodsSmallBtn: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderRadius: 8,
    borderWidth: 0.5,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  manageMethodsSmallBtnText: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  methodRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  methodChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.cardSubtle,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 4,
  },
  methodChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  methodChipIcon: {
    fontSize: 13,
  },
  methodChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.secondary,
  },
  methodChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  subCardContainer: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  subCardLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.secondary,
    marginBottom: 8,
  },
  cardScroll: {
    flexDirection: 'row',
    gap: 8,
  },
  cardChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.card,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 6,
  },
  cardChipIcon: {
    fontSize: 16,
  },
  cardChipName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.primary,
  },
  cardChipSub: {
    fontSize: 10,
    color: colors.text.muted,
    marginTop: 1,
  },
  emptySubCardBox: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
    borderRadius: 10,
    marginVertical: 6,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  emptySubCardText: {
    fontSize: 12,
    color: colors.text.secondary,
    lineHeight: 18,
  },
  disabledContainer: {
    opacity: 0.85,
  },
  readOnlyUnselectedChip: {
    opacity: 0.45,
  },
  readOnlyAmountContainer: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  readOnlyAmountInput: {
    color: colors.text.primary,
  },
  readOnlyTextMuted: {
    color: colors.text.muted,
  },
  readOnlyInputWrapper: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  readOnlyTextInput: {
    color: colors.text.primary,
  },
  readOnlyNoteInput: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    color: colors.text.primary,
    lineHeight: 19,
  },
  readOnlyBtnRow: {
    marginTop: 10,
    alignItems: 'center',
  },
  readOnlyCloseBtn: {
    width: '100%',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  readOnlyInlineCloseBtn: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  readOnlyCloseBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.primary,
  },
  memoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  memoBannerIcon: {
    fontSize: 22,
    marginRight: 8,
  },
  memoBannerContent: {
    flex: 1,
  },
  memoBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
    marginBottom: 2,
  },
  memoBannerDesc: {
    fontSize: 11,
    color: isDark ? '#FCD34D' : '#B45309',
    lineHeight: 15,
  },
  insertCheckboxBtn: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FDE68A',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  insertCheckboxBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#D97706',
  },
  templateSection: {
    marginBottom: 10,
  },
  templateSectionLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
    marginBottom: 5,
  },
  templateChipsRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 2,
  },
  templateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5.5,
    gap: 5,
  },
  templateChipIcon: {
    fontSize: 13,
  },
  templateChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? '#FDE68A' : '#B45309',
  },
  memoContentInput: {
    backgroundColor: isDark ? colors.background.input : '#FAFAFA',
    borderWidth: 1.5,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    borderRadius: 12,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
    padding: 12,
    fontSize: 15,
    color: colors.text.primary,
    minHeight: 166,
    marginBottom: 0,
  },
  memoContentReadOnlyCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    minHeight: 110,
    marginBottom: 12,
  },
  memoContentReadOnlyCardCompact: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    minHeight: 56,
    marginBottom: 0,
  },
  memoContentReadOnlyText: {
    fontSize: 15,
    lineHeight: 22,
    color: colors.text.primary,
  },
  readOnlyInput: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    color: colors.text.primary,
  },
  quickNoteRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 2,
    marginBottom: 8,
    flexWrap: 'wrap',
  },
  quickNoteChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  quickNoteChipActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    borderColor: '#F59E0B',
  },
  quickNoteChipText: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  quickNoteChipTextActive: {
    color: isDark ? '#FBBF24' : '#92400E',
    fontWeight: '700',
  },
  memoStatusContainer: {
    marginBottom: 12,
  },
  memoPinContainer: {
    marginBottom: 12,
  },
  memoPinToggleBtn: {
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
    borderWidth: 1.5,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memoPinToggleBtnActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    borderColor: '#F59E0B',
  },
  memoPinToggleText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  memoPinToggleTextActive: {
    color: isDark ? '#FDE68A' : '#B45309',
    fontWeight: '700',
  },
  memoStatusRow: {
    flexDirection: 'row',
    gap: 8,
  },
  memoStatusChip: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderWidth: 1.5,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memoStatusChipActivePending: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FFFBEB',
    borderColor: '#F59E0B',
  },
  memoStatusChipActiveCompleted: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
    borderColor: '#10B981',
  },
  memoStatusChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  memoStatusChipTextActivePending: {
    color: isDark ? '#FBBF24' : '#B45309',
    fontWeight: '700',
  },
  memoStatusChipTextActiveCompleted: {
    color: isDark ? '#34D399' : '#059669',
    fontWeight: '700',
  },
  memoCompleterHint: {
    marginTop: 6,
    fontSize: 12,
    color: isDark ? '#34D399' : '#059669',
    fontWeight: '600',
  },
  completionNoteContainer: {
    marginBottom: 14,
  },
  completionNoteInput: {
    backgroundColor: isDark ? colors.background.input : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: colors.text.primary,
    minHeight: 68,
  },
  completionQuickTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  completionQuickTagChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  completionQuickTagChipText: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  linkedExpenseContainer: {
    marginBottom: 16,
  },
  linkedExpenseCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1.5,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderRadius: 12,
    padding: 12,
  },
  linkedExpenseCardSpaced: {
    marginTop: 10,
  },
  linkedExpenseHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  linkedExpenseInfo: {
    flex: 1,
    marginRight: 8,
  },
  linkedExpenseTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 2,
  },
  linkedExpenseSubtitle: {
    fontSize: 12,
    color: colors.text.muted,
  },
  linkedExpenseAmount: {
    fontSize: 16,
    fontWeight: '800',
    color: isDark ? '#F87171' : '#DC2626',
  },
  linkedExpenseActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: isDark ? colors.border.default : '#E2E8F0',
    paddingTop: 8,
    marginTop: 2,
  },
  linkedExpenseActionBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 8,
  },
  linkedExpenseActionBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  linkedExpenseUnlinkBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  linkedExpenseUnlinkBtnText: {
    fontSize: 12,
    color: colors.text.muted,
  },
  recurringCheckInContainer: {
    marginTop: 10,
    marginBottom: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.08)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
  },
  recurringGraceWarnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  recurringEmptyCheckInText: {
    fontSize: 12,
    color: colors.text.muted,
    lineHeight: 17,
    marginTop: 4,
  },
  recurringCheckInRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(217,119,6,0.18)',
  },
  recurringCheckInInfo: {
    flex: 1,
  },
  recurringCheckInTitle: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.text.primary,
  },
  recurringCheckInNote: {
    fontSize: 11.5,
    color: colors.text.secondary,
    marginTop: 2,
  },
  recurringUndoBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(248, 113, 113, 0.4)' : '#FECACA',
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
  },
  recurringUndoBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  recurringExpandBtn: {
    alignSelf: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginTop: 4,
  },
  recurringExpandBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  recurringQuickActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  recurringQuickActionBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    alignItems: 'center',
  },
  recurringQuickActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  recurringQuickStopBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239, 68, 68, 0.4)' : '#FECACA',
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2',
    alignItems: 'center',
  },
  recurringQuickStopBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  recurringLegacyMergeBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FCD34D',
    gap: 6,
  },
  recurringLegacyMergeHint: {
    fontSize: 11.5,
    color: colors.text.secondary,
    lineHeight: 16,
  },
  recurringLegacyMergeBtn: {
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: isDark ? 'rgba(59, 130, 246, 0.2)' : '#EFF6FF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(96, 165, 250, 0.45)' : '#BFDBFE',
    alignItems: 'center',
  },
  recurringLegacyMergeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#93C5FD' : '#2563EB',
  },
  linkExpenseBtn: {
    backgroundColor: isDark ? '#B45309' : '#D97706',
    borderWidth: isDark ? 1 : 0,
    borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : 'transparent',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: isDark ? '#78350F' : '#D97706',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 3,
  },
  linkExpenseBtnCol: {
    flex: 1,
  },
  linkExpenseBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  linkExpenseBtnDesc: {
    fontSize: 11,
    color: isDark ? '#FEF3C7' : '#FFFBEB',
  },
  linkExpenseBtnArrow: {
    fontSize: 20,
    color: '#FFFFFF',
    fontWeight: '700',
    marginLeft: 8,
  },
  linkedMemoCard: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  linkedMemoCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  linkedMemoCardBadge: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#B45309',
  },
  linkedMemoCardLink: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? '#60A5FA' : '#2563EB',
  },
  linkedMemoCardContent: {
    fontSize: 13,
    color: isDark ? '#FEF3C7' : '#78350F',
    lineHeight: 18,
  },
  lunarMoreBtn: {
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
  },
  lunarMoreBtnSelected: {
    borderColor: '#D97706',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
  },
  lunarMoreBtnText: {
    color: isDark ? '#FBBF24' : '#B45309',
  },
  lunarMoreBtnTextSelected: {
    color: isDark ? '#FDE68A' : '#92400E',
    fontWeight: '800',
  },
  autoDetectedDateCard: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  autoDetectedDateCardMuted: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  autoDetectedDateHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  autoDetectedDateTitle: {
    fontSize: 12,
    color: isDark ? '#FDE68A' : '#92400E',
    fontWeight: '600',
    flex: 1,
  },
  autoDetectedDateTitleMuted: {
    color: colors.text.secondary,
  },
  autoDetectedAppliedBadge: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#DCFCE7',
    borderColor: isDark ? '#059669' : '#86EFAC',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    flexShrink: 0,
  },
  autoDetectedAppliedBadgeText: {
    fontSize: 11,
    color: isDark ? '#34D399' : '#15803D',
    fontWeight: '700',
  },
  autoDetectedDismissedBadge: {
    backgroundColor: isDark ? 'rgba(156, 163, 175, 0.16)' : '#F1F5F9',
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    flexShrink: 0,
  },
  autoDetectedDismissedBadgeText: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  autoDetectedDateBtnsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  autoDetectedDateActionBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.4)' : '#FCD34D',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoDetectedDateActionBtnMuted: {
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
  },
  autoDetectedDateActionBtnActive: {
    borderColor: '#F59E0B',
    backgroundColor: '#F59E0B',
  },
  autoDetectedDateActionBtnText: {
    fontSize: 12,
    color: isDark ? '#FDE68A' : '#B45309',
    fontWeight: '700',
  },
  autoDetectedDateActionBtnTextMuted: {
    color: colors.text.primary,
    fontWeight: '600',
  },
  autoDetectedDateActionBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  relayToggleCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  relayToggleCardSuggested: {
    backgroundColor: isDark ? 'rgba(13, 148, 136, 0.14)' : '#F0FDFA',
    borderColor: isDark ? 'rgba(20, 184, 166, 0.55)' : '#5EEAD4',
  },
  relayToggleCardActive: {
    backgroundColor: isDark ? 'rgba(13, 148, 136, 0.14)' : '#F0FDFA',
    borderColor: isDark ? 'rgba(20, 184, 166, 0.45)' : '#5EEAD4',
  },
  relayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  relayTitleBlock: {
    flex: 1,
  },
  relayTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  relayTitleActive: {
    color: isDark ? '#5EEAD4' : '#0F766E',
  },
  relaySubtitle: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
    lineHeight: 15,
  },
  relaySubtitleActive: {
    color: isDark ? '#99F6E4' : '#0D9488',
    fontWeight: '600',
  },
  relaySwitchBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
  },
  relaySwitchBtnActive: {
    borderColor: '#0D9488',
    backgroundColor: '#0D9488',
  },
  relaySwitchBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  relaySwitchBtnTextActive: {
    color: '#FFFFFF',
  },
  relayOffsetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 9,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(20, 184, 166, 0.25)' : '#CCFBF1',
  },
  relayOffsetLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#99F6E4' : '#0F766E',
  },
  relayOffsetChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(20, 184, 166, 0.35)' : '#99F6E4',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
  },
  relayOffsetChipActive: {
    borderColor: '#0D9488',
    backgroundColor: '#0D9488',
  },
  relayOffsetChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#99F6E4' : '#0F766E',
  },
  relayOffsetChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  memoRepeatCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 14,
  },
  memoRepeatHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    flexWrap: 'wrap',
    gap: 6,
  },
  memoRepeatTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  calendarBasisSwitch: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.card : '#E2E8F0',
    borderRadius: 8,
    padding: 2,
  },
  calendarBasisBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  calendarBasisBtnActive: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
  },
  calendarBasisBtnLunarActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
  },
  calendarBasisBtnText: {
    fontSize: 11,
    color: colors.text.muted,
    fontWeight: '600',
  },
  calendarBasisBtnTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  calendarBasisBtnTextLunarActive: {
    color: isDark ? '#FBBF24' : '#B45309',
    fontWeight: '700',
  },
  memoRepeatChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  memoRepeatChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  memoRepeatChipLunar: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFBEB',
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
  },
  memoRepeatChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  memoRepeatChipLunarActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
    borderColor: '#D97706',
  },
  memoRepeatChipText: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  memoRepeatChipTextLunar: {
    color: isDark ? '#FBBF24' : '#B45309',
  },
  memoRepeatChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  memoRepeatChipTextLunarActive: {
    color: isDark ? '#FEF3C7' : '#92400E',
    fontWeight: '800',
  },
  memoReminderPreviewBox: {
    marginTop: 8,
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.3)' : '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  memoReminderPreviewPrimary: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
  },
  memoReminderPreviewNext: {
    fontSize: 11,
    color: isDark ? '#FDE68A' : '#B45309',
    marginTop: 3,
    fontWeight: '600',
  },
  memoTargetCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 14,
  },
  memoTargetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  memoTargetTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: isDark ? colors.text.primary : '#334155',
    flexShrink: 0,
  },
  memoTargetButtonsRow: {
    flex: 1,
    minWidth: 184,
    flexDirection: 'row',
    gap: 6,
    marginTop: 0,
    marginBottom: 0,
  },
  memoTargetBtn: {
    flex: 1,
    height: 32,
    paddingHorizontal: 6,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: isDark ? colors.background.card : '#EDF2F7',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  memoTargetBtnActiveFamily: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  memoTargetBtnActivePersonal: {
    backgroundColor: isDark ? '#581C87' : '#FAF5FF',
    borderColor: '#A855F7',
  },
  memoTargetBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: isDark ? colors.text.secondary : '#64748B',
  },
  memoTargetBtnTextActive: {
    color: colors.text.primary,
    fontWeight: '700',
  },
  memoTargetDescText: {
    fontSize: 11,
    color: isDark ? colors.text.muted : '#64748B',
    lineHeight: 16,
    marginTop: 2,
    paddingHorizontal: 2,
  },
  discountToggleChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.3)' : '#A7F3D0',
  },
  discountToggleChipActive: {
    backgroundColor: '#059669',
    borderColor: '#047857',
  },
  discountToggleChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#047857',
  },
  discountToggleChipTextActive: {
    color: '#FFFFFF',
  },
  discountPanelBox: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#F0FDF4',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.25)' : '#BBF7D0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  discountModeRow: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.cardSubtle : '#DCFCE7',
    borderRadius: 8,
    padding: 3,
    marginBottom: 8,
    gap: 4,
  },
  discountModeBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignItems: 'center',
  },
  discountModeBtnActive: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  discountModeBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: isDark ? '#34D399' : '#166534',
  },
  discountModeBtnTextActive: {
    fontWeight: '800',
    color: isDark ? '#6EE7B7' : '#065F46',
  },
  discountInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  discountAmountBox: {
    flex: 0.42,
  },
  discountLabelBox: {
    flex: 0.58,
  },
  discountInputLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#065F46',
    marginBottom: 4,
  },
  discountAmountInputInner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.input : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#86EFAC',
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 36,
  },
  discountCurrencyPrefix: {
    fontSize: 14,
    fontWeight: '800',
    color: isDark ? '#34D399' : '#059669',
    marginRight: 4,
  },
  discountAmountInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: isDark ? '#ECFDF5' : '#065F46',
    minWidth: 0,
    padding: 0,
  },
  discountLabelInput: {
    backgroundColor: isDark ? colors.background.input : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#86EFAC',
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 36,
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.primary,
  },
  discountPresetChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  discountPresetChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.3)' : '#A7F3D0',
  },
  discountPresetChipActive: {
    backgroundColor: '#059669',
    borderColor: '#047857',
  },
  discountPresetChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: isDark ? '#34D399' : '#047857',
  },
  discountPresetChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  discountSummaryBanner: {
    marginTop: 8,
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#DCFCE7',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#86EFAC',
  },
  discountSummaryBannerError: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2',
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
  },
  discountSummaryText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#065F46',
  },
  discountSummaryTextError: {
    color: isDark ? '#F87171' : '#DC2626',
  },
  destinationSection: {
    marginVertical: 10,
  },
  destinationCardBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: isDark ? 'rgba(2, 132, 199, 0.15)' : '#F0F9FF',
    borderRadius: 12,
    borderWidth: 1.5,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  destinationCardIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  destinationCardIcon: {
    fontSize: 18,
  },
  destinationCardName: {
    fontSize: 13.5,
    fontWeight: '700',
    marginBottom: 2,
  },
  destinationCardSub: {
    fontSize: 11,
    color: colors.text.muted,
  },
  destinationBadge: {
    backgroundColor: isDark ? 'rgba(2, 132, 199, 0.25)' : '#E0F2FE',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(2, 132, 199, 0.45)' : '#BAE6FD',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  destinationBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isDark ? '#38BDF8' : '#0284C7',
  },
  destinationMemberBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  destinationMemberAvatarBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: isDark ? 'rgba(99, 102, 241, 0.2)' : '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  destinationMemberAvatar: {
    fontSize: 18,
  },
  destinationMemberName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 2,
  },
  destinationMemberSub: {
    fontSize: 11,
    color: colors.text.muted,
  },
  invoiceInputContainer: {
    marginTop: 14,
  },
  optionalBadgeText: {
    fontSize: 12,
    color: colors.text.muted,
    fontWeight: '500',
  },
  invoiceScanBtn: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
  },
  invoiceScanBtnText: {
    fontSize: 11.5,
    color: isDark ? '#34D399' : '#059669',
    fontWeight: '700',
  },
  invoicePasteBtn: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  invoicePasteBtnText: {
    fontSize: 11.5,
    color: colors.brand.primaryText,
    fontWeight: '600',
  },
  invoiceInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  invoiceNumberInput: {
    flex: 1,
    backgroundColor: isDark ? colors.background.input : '#F9FAFB',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: colors.text.primary,
    fontWeight: '600',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  invoiceInputWon: {
    borderColor: '#F59E0B',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
  },
  invoiceRandomCodeInput: {
    width: 76,
    backgroundColor: isDark ? colors.background.input : '#F9FAFB',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    paddingHorizontal: 8,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text.primary,
    textAlign: 'center',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  invoiceStatusRow: {
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    alignSelf: 'flex-start',
  },
  invoiceStatusRowWon: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  invoiceStatusRowClaimed: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
  },
  invoiceStatusText: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  cloudInvoiceCard: {
    marginTop: 10,
    backgroundColor: isDark ? 'rgba(14, 165, 233, 0.12)' : '#F0F9FF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(56, 189, 248, 0.4)' : '#BAE6FD',
    borderRadius: 10,
    padding: 10,
  },
  cloudInvoiceCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  cloudInvoiceCardTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#38BDF8' : '#0369A1',
  },
  cloudInvoiceCardTime: {
    fontSize: 11,
    color: isDark ? '#7DD3FC' : '#0284C7',
    fontWeight: '500',
  },
  cloudInvoiceCardSubtext: {
    fontSize: 11.5,
    color: isDark ? '#BAE6FD' : '#0C4A6E',
    marginBottom: 6,
  },
  cloudInvoiceItemsBox: {
    backgroundColor: isDark ? 'rgba(15, 23, 42, 0.6)' : '#FFFFFF',
    borderRadius: 8,
    padding: 8,
    marginVertical: 5,
    borderWidth: 0.5,
    borderColor: isDark ? 'rgba(56, 189, 248, 0.3)' : '#E0F2FE',
  },
  cloudInvoiceItemsTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#E2E8F0' : '#334155',
    marginBottom: 4,
  },
  cloudInvoiceItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2.5,
  },
  cloudInvoiceItemName: {
    flex: 1,
    fontSize: 11.5,
    color: isDark ? '#CBD5E1' : '#475569',
    marginRight: 6,
  },
  cloudInvoiceItemQty: {
    fontSize: 11,
    color: isDark ? '#94A3B8' : '#64748B',
    marginRight: 10,
  },
  cloudInvoiceItemPrice: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#38BDF8' : '#0284C7',
  },
  cloudInvoicePreserveNotice: {
    marginTop: 4,
  },
  cloudInvoicePreserveNoticeText: {
    fontSize: 11,
    color: isDark ? '#93C5FD' : '#0284C7',
    lineHeight: 15,
  },
  cloudReviewStatusRow: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 0.5,
    borderTopColor: isDark ? 'rgba(56, 189, 248, 0.25)' : '#BAE6FD',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  cloudReviewedBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  cloudReviewedBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  cloudReviewConfirmBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  cloudReviewConfirmBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  invoiceStatusTextWon: {
    color: isDark ? '#FBBF24' : '#B45309',
    fontWeight: '700',
  },
  invoiceStatusTextClaimed: {
    color: isDark ? '#34D399' : '#047857',
    fontWeight: '700',
  },
  duplicateWarningBox: {
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FCD34D',
  },
  duplicateWarningIcon: {
    fontSize: 14,
  },
  duplicateWarningTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#B45309',
  },
  duplicateWarningDesc: {
    fontSize: 11,
    color: isDark ? '#FCD34D' : '#92400E',
    lineHeight: 16,
  },
  duplicatePairCard: {
    marginBottom: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  duplicatePairHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  duplicatePairTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand.primaryText,
    flexShrink: 1,
  },
  duplicatePairBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.background.card,
  },
  duplicatePairBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  duplicatePairBox: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    marginBottom: 8,
  },
  duplicatePairTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 2,
  },
  duplicatePairMerchant: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.primary,
    flex: 1,
  },
  duplicatePairAmt: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.status.expense,
  },
  duplicatePairMeta: {
    fontSize: 12,
    color: colors.text.secondary,
    lineHeight: 17,
  },
  duplicatePairMetaInv: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.brand.primaryText,
    marginTop: 2,
    lineHeight: 17,
  },
  duplicatePairHint: {
    fontSize: 12,
    color: colors.brand.primaryText,
    lineHeight: 17,
    marginBottom: 8,
  },
  duplicatePairLockHint: {
    fontSize: 12,
    color: isDark ? '#FCD34D' : '#92400E',
    lineHeight: 17,
    marginBottom: 8,
  },
  duplicatePairActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  duplicatePairPrimaryBtn: {
    flexGrow: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  duplicatePairBtnDisabled: {
    opacity: 0.6,
  },
  duplicatePairPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand.onPrimary,
  },
  duplicatePairSecondaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  duplicatePairSecondaryBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  receiptSection: {
    marginTop: 12,
    marginBottom: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  receiptUploadingText: {
    fontSize: 11,
    color: '#0284C7',
    fontWeight: '600',
    marginLeft: 'auto',
  },
  receiptPreviewContainer: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  receiptThumbnailTouchable: {
    position: 'relative',
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  receiptThumbnailImage: {
    width: 90,
    height: 90,
    borderRadius: 9,
    backgroundColor: isDark ? colors.background.cardSubtle : '#E2E8F0',
  },
  receiptEnlargeOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingVertical: 2,
    alignItems: 'center',
  },
  receiptEnlargeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '600',
  },
  receiptActionsCol: {
    flex: 1,
    gap: 6,
  },
  receiptActionBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    alignItems: 'center',
  },
  receiptActionBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? colors.text.primary : '#334155',
  },
  receiptDeleteBtn: {
    borderColor: isDark ? 'rgba(239, 68, 68, 0.4)' : '#FCA5A5',
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2',
  },
  receiptDeleteBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  receiptUploadBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  receiptPickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    gap: 6,
  },
  receiptPickBtnIcon: {
    fontSize: 16,
  },
  receiptPickBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? colors.text.secondary : '#475569',
  },
  memoHeaderActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 'auto',
  },
  memoHeaderPinBtn: {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.15)' : '#CBD5E1',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  memoHeaderPinBtnActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
    borderColor: isDark ? '#F59E0B' : '#D97706',
  },
  memoHeaderPinText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#CBD5E1' : '#475569',
  },
  memoHeaderPinTextActive: {
    color: isDark ? '#FBBF24' : '#B45309',
    fontWeight: '700',
  },
  memoHeaderPinBadgeAuto: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  memoHeaderPinTextAuto: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  memoEditorToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1.5,
    borderColor: colors.border.default,
    borderTopWidth: 1,
    borderTopColor: colors.border.default,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 6,
    gap: 5,
    marginBottom: 12,
  },
  memoToolbarBtn: {
    flex: 1,
    minWidth: 0,
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 6,
    borderRadius: 8,
    gap: 3,
  },
  memoToolbarBtnChecklist: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 7,
    borderRadius: 8,
    gap: 4,
  },
  memoToolbarCheckBox: {
    width: 14,
    height: 14,
    borderRadius: 3.5,
    borderWidth: 1.5,
    borderColor: isDark ? '#34D399' : '#059669',
    backgroundColor: isDark ? 'rgba(52, 211, 153, 0.18)' : 'rgba(5, 150, 105, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memoToolbarCheckMark: {
    fontSize: 9.5,
    fontWeight: '800',
    color: isDark ? '#6EE7B7' : '#059669',
    lineHeight: 11,
    includeFontPadding: false,
  },
  memoToolbarBtnActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  memoToolbarBtnHighlight: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  memoToolbarBtnIcon: {
    fontSize: 13,
  },
  memoToolbarBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.primary,
    flexShrink: 1,
  },
  memoToolbarBtnTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  memoToolbarBtnTextHighlight: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  memoToolbarBtnCamera: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
  },
  memoToolbarBtnCameraActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  memoToolbarBtnCameraIcon: {
    fontSize: 14,
    lineHeight: 16,
  },
  memoPhotoPreviewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 10,
    padding: 6,
    paddingHorizontal: 8,
    marginTop: -4,
    marginBottom: 12,
    gap: 8,
  },
  memoPhotoThumbnailTouchable: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  memoPhotoThumbnailImg: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: isDark ? colors.background.cardSubtle : '#E2E8F0',
  },
  memoPdfBadgeBox: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.45)' : '#FCD34D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memoPdfBadgeIcon: {
    fontSize: 18,
  },
  memoPhotoTextCol: {
    flex: 1,
    minWidth: 0,
  },
  memoPhotoHintText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#CBD5E1' : '#475569',
  },
  memoPhotoSubHintText: {
    fontSize: 10.5,
    color: isDark ? '#94A3B8' : '#64748B',
    marginTop: 1,
  },
  memoPhotoDeleteBtn: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  memoPhotoDeleteBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  memoDrawerOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
    zIndex: 999,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
  },
  memoDrawerBackdrop: {
    flex: 1,
  },
  memoDrawerCard: {
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderTopColor: colors.border.default,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 32 : 16,
    maxHeight: '92%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 12,
  },
  memoDrawerHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border.strong,
    alignSelf: 'center',
    marginBottom: 10,
  },
  memoDrawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    marginBottom: 12,
    gap: 8,
  },
  memoDrawerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.primary,
  },
  memoDrawerSubtitle: {
    fontSize: 11.5,
    color: colors.text.muted,
    marginTop: 2,
  },
  memoDrawerClearBtn: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  memoDrawerClearBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  memoDrawerCloseBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: colors.background.cardSubtle,
  },
  memoDrawerCloseBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  memoDrawerDoneBtn: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brand.primary,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  memoDrawerDoneBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.onPrimary,
  },
  memoDrawerScrollBody: {
    flexShrink: 1,
    minHeight: 0,
  },
  memoDrawerScrollContent: {
    paddingBottom: 24,
  },
  memoDrawerSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
    marginBottom: 8,
  },
  memoDrawerSectionTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.secondary,
    flexShrink: 1,
  },
  memoDrawerSectionDivider: {
    height: 1,
    backgroundColor: colors.border.subtle,
    marginVertical: 10,
  },
  memoDrawerGuideToggleBtn: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  memoDrawerGuideToggleBtnActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  memoDrawerGuideToggleText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  memoDrawerGuideToggleTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  memoDrawerGuideCard: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 6,
    marginBottom: 4,
    gap: 5,
  },
  memoDrawerGuideCardTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 2,
  },
  memoDrawerGuideCardItem: {
    fontSize: 11.5,
    lineHeight: 17,
    color: colors.text.secondary,
  },
  memoDrawerGuideCardTag: {
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  memoDrawerTagGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 2,
    paddingBottom: 4,
  },
  memoDrawerTagChip: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  memoDrawerTagChipCollab: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  memoDrawerTagChipActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
    borderColor: isDark ? '#F59E0B' : '#D97706',
  },
  memoDrawerTagChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.primary,
  },
  memoDrawerTagChipCollabText: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  memoDrawerTagChipTextActive: {
    color: isDark ? '#FBBF24' : '#B45309',
    fontWeight: '700',
  },
  memoCollabHintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 6,
    marginBottom: 8,
  },
  memoCollabHintText: {
    fontSize: 11.5,
    lineHeight: 16,
    color: colors.brand.primaryText,
    fontWeight: '600',
    flex: 1,
  },
  memoDrawerTabHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    marginBottom: 10,
    gap: 6,
  },
  memoDrawerTabRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderRadius: 10,
    padding: 2,
    gap: 2,
  },
  memoDrawerTabBtn: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRadius: 8,
  },
  memoDrawerTabBtnActive: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 2,
  },
  memoDrawerTabBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.muted,
  },
  memoDrawerTabBtnTextActive: {
    color: colors.text.primary,
    fontWeight: '700',
  },
  memoDrawerSectionDesc: {
    fontSize: 11.5,
    color: colors.text.muted,
    marginBottom: 8,
  },
  memoTemplateListContainer: {
    paddingVertical: 4,
    gap: 8,
    paddingBottom: 24,
  },
  memoTemplateCardItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 10,
    gap: 10,
  },
  memoTemplateCardIcon: {
    fontSize: 22,
  },
  memoTemplateCardTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  memoTemplateCardDesc: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  memoTemplateCardArrowBadge: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  memoTemplateCardArrowText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  memoQuickBuilderContainer: {
    paddingVertical: 4,
    paddingBottom: 24,
  },
  builderDomainChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: 8,
    marginBottom: 6,
  },
  builderDomainChip: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  builderDomainChipActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  builderDomainChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  builderDomainChipTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: '700',
  },
  drawerQuickBuilderInner: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 10,
  },
  memoDrawerLivePreviewCard: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
  },
  memoDrawerLivePreviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  memoDrawerLivePreviewTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  memoDrawerUndoBtn: {
    flexShrink: 0,
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.18)' : '#FEE2E2',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239, 68, 68, 0.45)' : '#FCA5A5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  memoDrawerUndoBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  memoDrawerLivePreviewScroll: {
    maxHeight: 72,
  },
  memoDrawerLivePreviewText: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.text.primary,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  schoolQuickRowLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.brand.primaryText,
    marginBottom: 6,
  },
  schoolQuickChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  schoolSubjectChip: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  schoolSubjectChipActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  schoolSubjectChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.primary,
  },
  schoolSubjectChipTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: '700',
  },
  schoolActionChip: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  schoolActionChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
  },
  schoolRoutineChip: {
    backgroundColor: isDark ? 'rgba(59, 130, 246, 0.15)' : '#EFF6FF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(59, 130, 246, 0.4)' : '#BFDBFE',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  schoolRoutineChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: isDark ? '#93C5FD' : '#2563EB',
  },
  categoryMoreHeaderLink: {
    fontSize: 11,
    color: colors.brand.primaryText,
    fontWeight: '600',
  },
  categoryMoreChip: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  categoryMoreChipText: {
    fontSize: 12,
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  attachmentToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    marginBottom: 8,
    flexWrap: 'wrap',
  },
  attachmentToolbarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  attachmentToolbarBtnActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  attachmentToolbarBtnCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  attachmentToolbarBtnIcon: {
    fontSize: 13,
  },
  attachmentToolbarBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  attachmentToolbarBtnTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  attachmentToolbarBtnCamera: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : '#A7F3D0',
  },
  attachmentToolbarBtnCameraActive: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.25)' : '#D1FAE5',
    borderColor: isDark ? '#10B981' : '#059669',
  },
  attachmentToolbarBtnCameraIcon: {
    fontSize: 13,
  },
  attachmentToolbarBtnTextCameraActive: {
    color: isDark ? '#6EE7B7' : '#047857',
    fontWeight: '700',
  },
  invoiceCloseText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? '#94A3B8' : '#64748B',
  },
  categorySearchContainer: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  categorySearchInput: {
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text.primary,
  },
  categoryDrawerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  categoryDrawerCardItem: {
    width: '31%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  categoryDrawerItemIcon: {
    fontSize: 16,
  },
  categoryDrawerItemText: {
    fontSize: 13,
    color: colors.text.primary,
    fontWeight: '500',
    flexShrink: 1,
  },
  payerMethodCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 8,
    marginTop: 4,
    marginBottom: 8,
  },
  memoPayerCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 8,
    marginBottom: 12,
  },
  payerMethodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  payerMethodLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    width: 68,
    flexShrink: 0,
    includeFontPadding: false,
  },
  payerMethodScroll: {
    flex: 1,
    minWidth: 0,
  },
  payerMethodChipsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    paddingRight: 12,
  },
  payerChipCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  payerChipCompactActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
    borderWidth: 1.5,
  },
  payerAvatarCompact: {
    fontSize: 13,
  },
  payerNameCompact: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.primary,
  },
  payerNameCompactActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  payerMethodDivider: {
    height: 1,
    backgroundColor: colors.border.default,
    marginVertical: 6,
  },
  methodChipCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  methodChipIconCompact: {
    fontSize: 13,
  },
  methodChipTextCompact: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.primary,
  },
  dateInlineContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  dateInlineLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    flexShrink: 0,
  },
  dateInlineScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    paddingRight: 12,
  },
  memoReminderDateScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    marginBottom: 10,
  },
  storeNoteCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 10,
    marginBottom: 8,
    gap: 8,
  },
  storeNoteCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  storeNoteCardTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.primary,
  },
  storeNoteCardSubtitle: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.muted,
  },
  headerReceiptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  headerReceiptBtnActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  headerReceiptBtnIcon: {
    fontSize: 12,
  },
  headerReceiptBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  headerReceiptBtnTextActive: {
    color: colors.brand.primaryText,
  },
  quickMerchantsRowContainer: {
    paddingTop: 2,
    paddingBottom: 4,
  },
  storeInputInner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 38,
  },
  storeInputIcon: {
    fontSize: 13,
    marginRight: 4,
    color: colors.text.secondary,
  },
  storeTextInput: {
    flex: 1,
    fontSize: 12.5,
    color: colors.text.primary,
    paddingVertical: 0,
  },
  noteInputInner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
    minHeight: 38,
  },
  noteInputIcon: {
    fontSize: 13,
    marginRight: 4,
    lineHeight: 20,
  },
  noteTextInput: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 20,
    color: colors.text.primary,
    paddingTop: 0,
    paddingBottom: 0,
    paddingVertical: 0,
    minHeight: 20,
    includeFontPadding: false,
  },
  noteReadOnlyText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 20,
    color: colors.text.primary,
  },
  noteReadOnlyPlaceholder: {
    color: '#9CA3AF',
  },
  noteClearBtn: {
    padding: 2,
    paddingTop: 3,
  },
  storeClearBtn: {
    padding: 2,
  },
  storeClearBtnText: {
    fontSize: 11,
    color: '#94A3B8',
  },
  storeNoteToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border.default,
  },
  invoiceToolbarBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 38,
    paddingHorizontal: 6,
    borderRadius: 9,
    borderWidth: 1.2,
    gap: 4,
  },
  invoiceToolbarBtnLeft: {
    backgroundColor: colors.background.card,
    borderColor: colors.border.default,
  },
  invoiceToolbarBtnLeftActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  invoiceToolbarBtnRight: {
    backgroundColor: colors.background.card,
    borderColor: colors.border.default,
  },
  invoiceToolbarBtnIcon: {
    fontSize: 14,
  },
  invoiceToolbarBtnTextLeft: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  invoiceToolbarBtnTextLeftActive: {
    color: colors.brand.primaryText,
  },
  invoiceToolbarBtnTextRight: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.text.primary,
  },
  storeQuickChipsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 2,
  },
  amountCardIntegrated: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 8,
    minHeight: 48,
  },
  amountInputGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  currencyPrefixIntegrated: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text.muted,
    marginRight: 6,
  },
  amountInputIntegrated: {
    flex: 1,
    fontSize: 24,
    fontWeight: '800',
    color: colors.text.primary,
    padding: 0,
    paddingVertical: 0,
    height: 38,
    textAlign: 'left',
  },
  feeToggleChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  feeToggleChipActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  feeToggleChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  feeToggleChipTextActive: {
    color: colors.brand.onPrimary,
  },
  transferFeePanelBox: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  transferFeeSingleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  transferFeeCard: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 8,
    marginBottom: 8,
    gap: 6,
  },
  feeInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  feeInlineLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    width: 58,
    flexShrink: 0,
    includeFontPadding: false,
  },
  feeInlineScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 1,
    paddingRight: 4,
  },
  feeChipCompact: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    flexShrink: 0,
  },
  feeChipCompactActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  feeChipTextCompact: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  feeChipTextCompactActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  customFeeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  customFeeLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.secondary,
    flexShrink: 0,
    includeFontPadding: false,
  },
  customFeeInputBox: {
    width: 106,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 34,
  },
  customFeePrefix: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.muted,
    marginRight: 4,
  },
  customFeeInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.primary,
    paddingVertical: 0,
    paddingHorizontal: 0,
  },
  readOnlyFeeText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.secondary,
  },
});
