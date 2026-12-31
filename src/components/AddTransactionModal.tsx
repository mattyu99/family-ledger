import React, { useState, useRef, useEffect, useMemo } from 'react';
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
import { showAlert, showConfirm, showDialog } from '../lib/alert';

import { HorizontalScrollView } from './HorizontalScrollView';
import { FamilyNoticeEditorPanel } from './FamilyNoticeEditorPanel';
import { TwoRowCategoryGrid } from './TwoRowCategoryGrid';

import { useLedger } from '../context/LedgerContext';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { useDateAnchors } from '../hooks/useDateAnchors';
import { Transaction, TransactionType, PaymentMethod } from '../types/database';
import {
  DEFAULT_PAYMENT_METHODS,
  filterAccountsForUser,
  formatPaymentLabel,
  getRecommendedDiscountLabel,
  formatExpenseNoteWithDiscount,
  getSmartDiscountLabels,
  isAccountBelongingToMember,
  resolveCardAccentColor,
} from '../lib/payment';
import { validateTransactionAmountInput } from '../lib/transactionAmount';
import { getCategoryIcon } from '../lib/icons';
import {
  DEFAULT_MEMO_QUICK_TAGS,
  COLLAB_MEMO_QUICK_TAGS,
  GENERAL_MEMO_QUICK_TAGS,
  COLLAB_KEYWORD_GUIDE_ITEMS,
  GENERAL_FEATURE_GUIDE_ITEMS,
  ORDERED_QUICK_BUILDER_DOMAINS,
  QuickBuilderDomain,
  getMemoQuickBuilderConfigByDomain,
  isCollabMemoTag,
  getMergedMemoTags,
  toggleMemoTag,
  isMemoTagActive,
  parseMemoNote,
  BUILTIN_MEMO_TEMPLATES,
  MemoChecklistTemplate,
  applyChecklistTemplate,
  insertChecklistCheckbox,
  handleChecklistInput,
  checkMemoPinQuota,
  extractDateFromText,
  offsetDateYmd,
  analyzeMemoRelaySchedule,
  getSmartMemoRelaySuggestion,
  resolveAnchorDate,
  detectMemoQuickBuilderConfig,
  appendSchoolChecklistItem,
  removeMemoTag,
  getMemoTagDisplayLabel,
} from '../lib/memo';
import {
  getNotificationPreferences,
  NotificationPreferences,
  DEFAULT_NOTIFICATION_PREFERENCES,
  formatMemoAdvanceLabel,
} from '../lib/billingNotifications';
import {
  isGroupOrderMemo,
  detectCollaborativeOrderMode,
  getCollaborativeBoardBadgeInfo,
  extractPendingRestockItems,
  mergeRestockItemsIntoNote,
  setOrderDeadlineInNote,
  extractOrderDeadline,
  PendingRestockItem,
  applyRestockImportToSourceMemos,
} from '../lib/groupOrder';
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
  fetchMerchantOnlineByTaxId,
  cleanBusinessName,
  applyInvoiceDatePreservingTime,
  ParsedInvoiceData,
} from '../lib/invoice';
import {
  areInvoiceMerchantsEquivalent,
  buildPaperInvoiceBackfillUpdates,
  canModifyTransactionInCurrentMode,
  extractLocalYmdFromIso,
  findManualBackfillCandidatesForPaperInvoice,
  inferScannedInvoiceCategoryId,
} from '../lib/cloudInvoiceSync';
import { checkInvoiceWinning } from '../lib/lottery';
import { DatePickerModal } from './DatePickerModal';
import { InvoiceScannerModal } from './InvoiceScannerModal';
import { ImageViewerModal } from './ImageViewerModal';
import { ReceiptSourceModal } from './ReceiptSourceModal';
import { RestockPickerModal } from './RestockPickerModal';
import {
  uploadReceiptPhoto,
  isPdfReceipt,
  extractReceiptFileName,
  resolveReceiptMimeType,
  MAX_RECEIPT_FILE_BYTES,
} from '../lib/receiptStorage';
import { DEMO_USER_DAD } from '../constants/ledgerDefaults';

const safeAlert = (title: string, message: string) => {
  showAlert(title, message);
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

const CATEGORY_MERCHANT_PRESETS: Record<string, string[]> = {
  food: ['全聯', '麥當勞', '50嵐', '美而美', '八方雲集', '星巴克', '摩斯', '路易莎', '7-11', '全家'],
  supermarket: ['全聯', '好市多', '家樂福', '大潤發', '愛買', '7-11', '全家', '蝦皮', '屈臣氏', '康是美'],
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

interface AddTransactionModalProps {
  visible: boolean;
  onClose: () => void;
  onHardwareBackClose?: () => void;
  onSuccess?: (createdTxId?: string) => void;
  initialMode?: 'expense' | 'income' | 'transfer' | 'allowance' | 'memo';
  defaultRecipientId?: string;
  defaultPayerId?: string;
  defaultNote?: string;
  defaultReminderDate?: string;
  defaultAmount?: number | string;
  defaultMerchant?: string;
  linkedMemoId?: string;
  linkedCompletionNote?: string;
  autoOpenScanner?: boolean;
  onClearAutoOpenScanner?: () => void;
  resetKey?: number;
  defaultDemoPublicMemo?: boolean;
  defaultTransferMemberId?: string;
  defaultTransferCategory?: 'banks' | 'cash';
}

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  visible,
  onClose,
  onHardwareBackClose,
  onSuccess,
  initialMode = 'expense',
  defaultRecipientId,
  defaultPayerId,
  defaultNote,
  defaultReminderDate,
  defaultAmount,
  defaultMerchant,
  linkedMemoId,
  linkedCompletionNote,
  autoOpenScanner = false,
  onClearAutoOpenScanner,
  resetKey,
  defaultDemoPublicMemo,
  defaultTransferMemberId,
  defaultTransferCategory,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    currentLedger,
    categories,
    members,
    currentUser,
    transactions,
    addTransaction,
    updateTransaction,
    transferAllowance,
    executeTransfer,
    getMemberById,
    getCategoryById,
    recentMerchants,
    paymentAccounts,
    paymentMethods,
    recentMemoTags,
    dismissedMemoTags,
    recordMemoTag,
    removeRecentMemoTag,
    taxIdMerchantMap,
    recordTaxIdMerchant,
    isOwner,
    isAdminMode,
  } = useLedger();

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

  const [mode, setMode] = useState<'expense' | 'income' | 'transfer' | 'allowance' | 'memo'>(
    initialMode === 'allowance' ? 'transfer' : (initialMode || 'expense')
  );
  const [transferTargetType, setTransferTargetType] = useState<'account' | 'member'>(
    initialMode === 'allowance' || !!defaultRecipientId ? 'member' : 'account'
  );
  const [type, setType] = useState<TransactionType>(
    initialMode === 'income' ? 'income' : (initialMode === 'memo' ? 'memo' : (initialMode === 'transfer' ? 'transfer' : 'expense'))
  );
  const [amount, setAmount] = useState<string>('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [paidBy, setPaidBy] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [merchant, setMerchant] = useState<string>('');
  const [note, setNote] = useState<string>('');

  // ⇄ 轉帳模式專屬狀態 (階段 B)
  const [transferFromAccountId, setTransferFromAccountId] = useState<string>('');
  const [transferToAccountId, setTransferToAccountId] = useState<string>('');
  const [transferFee, setTransferFee] = useState<string>('0');
  const [showTransferFeePanel, setShowTransferFeePanel] = useState<boolean>(false);

  // 📎 收據/保固/PDF 憑證附件狀態 (階段 B)
  const [receiptPhotoUri, setReceiptPhotoUri] = useState<string>('');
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
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [datePickerVisible, setDatePickerVisible] = useState<boolean>(false);
  const [memoReminderDate, setMemoReminderDate] = useState<string>('');
  const [memoReminderCalendar, setMemoReminderCalendar] = useState<CalendarSystem>('solar');
  const [memoReminderRepeat, setMemoReminderRepeat] = useState<MemoRepeatFrequency>('once');
  const [memoReminderTarget, setMemoReminderTarget] = useState<'family' | 'personal'>('family');
  const [memoReminderRelay, setMemoReminderRelay] = useState<boolean>(false);
  const [memoReminderRelayOffset, setMemoReminderRelayOffset] = useState<number | undefined>(undefined);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  useEffect(() => {
    if (visible) {
      getNotificationPreferences().then(setNotifPrefs).catch(() => {});
    }
  }, [visible]);
  const [memoIsPinned, setMemoIsPinned] = useState<boolean>(false);
  const [isDemoPublicMemo, setIsDemoPublicMemo] = useState<boolean>(false);
  const [importedRestockMemoIds, setImportedRestockMemoIds] = useState<string[]>([]);
  const [importedRestockItems, setImportedRestockItems] = useState<PendingRestockItem[]>([]);
  const [isRestockPickerVisible, setIsRestockPickerVisible] = useState<boolean>(false);
  const [reminderPickerInitialMode, setReminderPickerInitialMode] = useState<CalendarSystem>('solar');
  const [reminderDatePickerVisible, setReminderDatePickerVisible] = useState<boolean>(false);
  const [keyboardOffset, setKeyboardOffset] = useState<number>(0);
  const scrollViewRef = useRef<ScrollView>(null);
  const lastAutoDetectedDateRef = useRef<string>('');
  const userManuallySetReminderRef = useRef<boolean>(false);
  const hasAutoFilledOnceRef = useRef<boolean>(false);
  const userManuallyToggledPinRef = useRef<boolean>(false);
  // 🎯 記憶非農曆初一十五週期時之基準日期與曆法（切換頻率時智慧還原用）
  const baseReminderDateRef = useRef<string>('');
  const baseReminderCalendarRef = useRef<CalendarSystem>('solar');
  // 📂 分類抽屜與發票收折狀態 (支出分頁極致瘦身)
  const [isCategoryDrawerOpen, setIsCategoryDrawerOpen] = useState<boolean>(false);
  const [categorySearchQuery, setCategorySearchQuery] = useState<string>('');
  const [isInvoiceExpanded, setIsInvoiceExpanded] = useState<boolean>(false);

  // 🔁 解析子項目接力路線（僅於有帶日期子項目時顯示接力開關與預覽）
  const relaySchedule = React.useMemo(() => {
    if (mode !== 'memo' || !note) return null;
    const anchor = selectedDate ? resolveAnchorDate(selectedDate) : new Date();
    return analyzeMemoRelaySchedule(note, new Date(), anchor);
  }, [mode, note, selectedDate]);

  // 💡 智慧即時接力偵測（輸入多站日期或子項目比主提醒更早到期時於輸入框下溫和提醒）
  const smartRelaySuggestion = React.useMemo(() => {
    if (mode !== 'memo' || memoReminderRelay || !note) return null;
    const parsed = parseMemoNote(note);
    const isOrder = isGroupOrderMemo(parsed.title, note);
    const anchor = selectedDate ? resolveAnchorDate(selectedDate) : new Date();
    return getSmartMemoRelaySuggestion({
      note,
      reminderDate: memoReminderDate,
      isRelayEnabled: memoReminderRelay,
      isCompleted: false,
      isGroupOrder: isOrder,
      anchorDate: anchor,
      context: 'editor',
    });
  }, [mode, memoReminderRelay, note, memoReminderDate, selectedDate]);

  // 💡 智慧日期即時解析：僅解析記事中最具代表性的日期提示（不強制用子項目覆蓋固定提醒）
  const detectedMemoDate = React.useMemo(() => {
    if (mode !== 'memo' || !note) return null;
    const anchor = selectedDate ? resolveAnchorDate(selectedDate) : new Date();
    return extractDateFromText(note, anchor);
  }, [mode, note, selectedDate]);

  // 即時打字感知自動預填：
  // 1. 家庭留言模式停用自動預填（避免打字提及或誤輸入日期就被偷偷掛上提醒日）
  // 2. 若由系統自動預填的日期，使用者事後將內文日期刪除時自動收回清空，杜絕幽靈提醒日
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
    if (mode !== 'memo' || !memoReminderRelay) return;
    if (relaySchedule?.nextDateYmd) {
      const nextYmd = relaySchedule.nextDateYmd;
      if (nextYmd !== memoReminderDate) {
        setMemoReminderDate(nextYmd);
        setMemoReminderCalendar('solar');
        setMemoReminderRepeat('once');
      }
    }
  }, [mode, memoReminderRelay, relaySchedule, memoReminderDate]);

  // 📌 智慧開團/採買感知自動全家共享：
  // 若生活記事命中五大協作活動（點餐/採買/投票/懸賞/包裹），自動啟用「全家共享」；
  // 協作看板在進行中天然常駐首頁最上方，不佔用也不受限於常態置頂 5 筆配額。
  useEffect(() => {
    if (mode !== 'memo' && type !== 'memo') return;
    if (userManuallyToggledPinRef.current) return;

    const parsed = parseMemoNote(note);
    const isOrder = isGroupOrderMemo(parsed.title, note);
    if (isOrder) {
      setMemoIsPinned(false);
      setIsDemoPublicMemo(false);
      setMemoReminderTarget('family');
    }
  }, [note, mode, type]);

  // 🏠 家中缺貨隨手記自動感知：當處於賣場採買或網購湊單模式時，偵測尚未結案的家中缺貨項目
  const pendingRestockForCurrentMemo = useMemo(() => {
    if (mode !== 'memo' && type !== 'memo') return [];
    const parsed = parseMemoNote(note);
    if (!isGroupOrderMemo(parsed.title, note)) return [];
    const orderMode = detectCollaborativeOrderMode(parsed.title, note);
    if (orderMode !== 'grocery' && orderMode !== 'parcel') return [];
    const allRestock = extractPendingRestockItems(transactions);
    const lowerNote = (note || '').toLowerCase();
    return allRestock.filter(item => !lowerNote.includes(item.itemName.toLowerCase()));
  }, [mode, type, note, transactions]);

  // ⏰ 協同開團/投票截止時間感知與快捷操作
  const currentOrderDeadline = useMemo(() => {
    if (mode !== 'memo' && type !== 'memo') return null;
    return extractOrderDeadline(note, memoReminderDate || undefined);
  }, [mode, type, note, memoReminderDate]);

  const isCollabOrderOrVoting = useMemo(() => {
    if (mode !== 'memo' && type !== 'memo') return false;
    const parsed = parseMemoNote(note);
    if (!isGroupOrderMemo(parsed.title, note)) return false;
    const orderMode = detectCollaborativeOrderMode(parsed.title, note);
    return orderMode === 'food' || orderMode === 'vote';
  }, [mode, type, note]);

  const handleSetQuickDeadlineMinutes = (minutes: number) => {
    const target = new Date(Date.now() + minutes * 60000);
    const hh = String(target.getHours()).padStart(2, '0');
    const mm = String(target.getMinutes()).padStart(2, '0');
    setNote(prev => setOrderDeadlineInNote(prev, `${hh}:${mm}`));
  };

  const handleSetFixedDeadline = (timeStr: string) => {
    setNote(prev => setOrderDeadlineInNote(prev, timeStr));
  };

  const handleClearDeadline = () => {
    setNote(prev => setOrderDeadlineInNote(prev, ''));
  };

  // 撥零用錢專用狀態
  const [allowanceMode, setAllowanceMode] = useState<'transfer' | 'expense_income'>('transfer');
  const [allowancePayerId, setAllowancePayerId] = useState<string>('');
  const [allowanceRecipientId, setAllowanceRecipientId] = useState<string>('');
  const [allowanceExpenseCatId, setAllowanceExpenseCatId] = useState<string>('');

  // 🎁 點數 / 回饋折抵專用狀態（算在原先支出交易的一環）
  const [showDiscountPanel, setShowDiscountPanel] = useState<boolean>(false);
  const [discountAmount, setDiscountAmount] = useState<string>('');
  const [discountLabel, setDiscountLabel] = useState<string>('LINE Points');
  const [discountLabelTouched, setDiscountLabelTouched] = useState<boolean>(false);
  const [discountCalcMode, setDiscountCalcMode] = useState<'subtract' | 'already_net'>('subtract');

  // 各輸入框於 ScrollView 內之 Y 座標（精準平滑滾動，避免強行 scrollToEnd）
  const [discountSectionY, setDiscountSectionY] = useState<number>(0);
  const [memoSectionY, setMemoSectionY] = useState<number>(0);
  const [merchantSectionY, setMerchantSectionY] = useState<number>(0);
  const [noteSectionY, setNoteSectionY] = useState<number>(0);
  const [invoiceSectionY, setInvoiceSectionY] = useState<number>(0);
  const [allowanceNoteSectionY, setAllowanceNoteSectionY] = useState<number>(0);
  const [transferNoteSectionY, setTransferNoteSectionY] = useState<number>(0);
  const [transferFeeSectionY, setTransferFeeSectionY] = useState<number>(0);
  const activeInputScrollYRef = useRef<number | null>(null);

  // 統一發票資訊狀態
  const [invoiceNumber, setInvoiceNumber] = useState<string>('');
  const [invoiceRandomCode, setInvoiceRandomCode] = useState<string>('');
  const [invoiceSellerTaxId, setInvoiceSellerTaxId] = useState<string>('');
  const [scannedInvoiceMeta, setScannedInvoiceMeta] = useState<{
    sellerName?: string;
    sellerTaxId?: string;
    items?: ParsedInvoiceData['items'];
    itemsNote?: string;
    periodKey?: string;
    invoiceDate?: string;
  } | null>(null);
  const [dismissedBackfillKey, setDismissedBackfillKey] = useState<string>('');
  const [selectedBackfillTxId, setSelectedBackfillTxId] = useState<string>('');
  const [isBackfillingOldTx, setIsBackfillingOldTx] = useState<boolean>(false);
  const [scannerModalVisible, setScannerModalVisible] = useState<boolean>(false);
  const scannerOpenedFromQuickLaunchRef = React.useRef<boolean>(false);
  const lastScannedItemsNoteRef = useRef<string>('');

  const applyParsedInvoice = React.useCallback((parsed: ParsedInvoiceData) => {
    setIsInvoiceExpanded(true);
    setScannedInvoiceMeta({
      sellerName: parsed.merchantName,
      sellerTaxId: parsed.sellerTaxId,
      items: parsed.items,
      itemsNote: parsed.itemsNote,
      periodKey: parsed.periodKey,
      invoiceDate: parsed.invoiceDate,
    });
    setDismissedBackfillKey('');
    setSelectedBackfillTxId('');
    if (parsed.invoiceNumber) {
      setInvoiceNumber(parsed.invoiceNumber);
    }
    if (parsed.randomCode) {
      setInvoiceRandomCode(parsed.randomCode);
    }
    if (parsed.sellerTaxId) {
      setInvoiceSellerTaxId(parsed.sellerTaxId);
    }
    if (parsed.totalAmount && parsed.totalAmount > 0) {
      setAmount(String(parsed.totalAmount));
    }
    if (parsed.invoiceDate) {
      setSelectedDate(prev => applyInvoiceDatePreservingTime(parsed.invoiceDate, prev) || prev);
    }
    if (parsed.merchantName) {
      const cleanName = cleanBusinessName(parsed.merchantName);
      setMerchant(cleanName);
      if (parsed.sellerTaxId) {
        recordTaxIdMerchant(parsed.sellerTaxId, cleanName);
      }
    } else if (parsed.sellerTaxId) {
      // 若發票包含賣方統編但靜態庫未收錄，非同步背景即時查詢財政部稅籍並補正店家與分類
      const targetTaxId = parsed.sellerTaxId;
      fetchMerchantOnlineByTaxId(targetTaxId, 2500)
        .then(onlineInfo => {
          if (onlineInfo && onlineInfo.name) {
            const cleanName = cleanBusinessName(onlineInfo.name);
            setMerchant(prev => (prev ? prev : cleanName));
            setScannedInvoiceMeta(prev =>
              prev ? { ...prev, sellerName: prev.sellerName || cleanName } : prev
            );
            recordTaxIdMerchant(targetTaxId, cleanName);
            if (type === 'expense') {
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
    if (type === 'expense') {
      const inferredCatId = inferScannedInvoiceCategoryId(parsed, transactions, categories);
      if (inferredCatId) {
        setSelectedCategoryId(inferredCatId);
      }
    }
    if (parsed.itemsNote) {
      const newItemsNote = parsed.itemsNote.trim();
      setNote(prev => {
        const rawPrev = (prev || '').trim();
        const lastScanned = (lastScannedItemsNoteRef.current || '').trim();

        // 容錯防護：清除先前可能殘留的 "0 $1" 幽靈字串
        const cleanPrev = rawPrev
          .replace(/^0\s*\$1[、\n\s]*/g, '')
          .replace(/[、\n\s]*0\s*\$1/g, '')
          .trim();

        // 1. 若當前備註為空，直接帶入發票品項
        if (!cleanPrev) {
          lastScannedItemsNoteRef.current = newItemsNote;
          return newItemsNote;
        }

        // 2. 若當前備註即為上次掃描的品項（或與本次品項相同），直接替換，絕不重複疊加
        if (cleanPrev === lastScanned || cleanPrev === newItemsNote) {
          lastScannedItemsNoteRef.current = newItemsNote;
          return newItemsNote;
        }

        // 3. 若當前備註包含上次掃描的品項（例如：自訂備註\n前次品項），精確替換該段落
        if (lastScanned && cleanPrev.includes(lastScanned)) {
          lastScannedItemsNoteRef.current = newItemsNote;
          return cleanPrev.replace(lastScanned, newItemsNote);
        }

        // 4. 若當前備註已經包含完全相同的新品項（例如重複掃碼），保持原樣不重複串接
        if (cleanPrev.includes(newItemsNote)) {
          lastScannedItemsNoteRef.current = newItemsNote;
          return cleanPrev;
        }

        // 5. 若先前已有使用者手動輸入的備註，以換行接續在後方
        lastScannedItemsNoteRef.current = newItemsNote;
        return `${cleanPrev}\n${newItemsNote}`;
      });
    }
  }, [type, categories, transactions, recordTaxIdMerchant]);

  const handleInvoiceInput = (text: string) => {
    // 檢查是否為 QR Code 掃描/貼上字串 (77碼以上規範或右側品項 QR Code)
    const parsed = parseTaiwanInvoiceQRCode(text, taxIdMerchantMap);
    if (parsed && parsed.isQRCode) {
      applyParsedInvoice(parsed);
      return;
    }
    // 否則自動格式化為 AB-12345678
    setInvoiceNumber(formatInvoiceNumber(text));
  };

  const executeBackfillExistingTransaction = async (
    targetTx: Transaction,
    overrideParsed?: ParsedInvoiceData
  ) => {
    if (isBackfillingOldTx || isSubmitting) return;
    if (currentLedger?.is_read_only) {
      safeAlert('🔒 唯讀帳本保護中', `「${currentLedger.name}」目前為唯讀狀態，無法補齊既有記帳。`);
      return;
    }
    if (!canModifyTransactionInCurrentMode(targetTx, currentUser, inAdminMode, getMemberById(targetTx.paid_by))) {
      const ownerName = (getMemberById(targetTx.paid_by) || currentUser).display_name;
      safeAlert(
        '🔒 需要管理員權限',
        `這筆舊帳屬於「${ownerName}」，目前為日常模式。\n請切換至管理員模式，或請「${ownerName}」自行操作補齊。`
      );
      return;
    }

    setIsBackfillingOldTx(true);
    try {
      const effectiveInvoiceNumber = overrideParsed?.invoiceNumber || invoiceNumber;
      const effectiveRandomCode = overrideParsed?.randomCode || invoiceRandomCode;
      const effectiveSellerName =
        overrideParsed?.merchantName || scannedInvoiceMeta?.sellerName || merchant;
      const effectiveSellerTaxId =
        overrideParsed?.sellerTaxId || scannedInvoiceMeta?.sellerTaxId || invoiceSellerTaxId;
      const effectiveItems = overrideParsed?.items || scannedInvoiceMeta?.items;
      const effectiveItemsNote =
        overrideParsed?.itemsNote || scannedInvoiceMeta?.itemsNote || note.trim();
      const effectivePeriodKey =
        overrideParsed?.periodKey ||
        scannedInvoiceMeta?.periodKey ||
        getInvoicePeriodKey(overrideParsed?.invoiceDate || selectedDate).periodKey;

      const updates = buildPaperInvoiceBackfillUpdates(
        {
          invoiceNumber: effectiveInvoiceNumber,
          randomCode: effectiveRandomCode,
          periodKey: effectivePeriodKey,
          sellerName: effectiveSellerName,
          sellerTaxId: effectiveSellerTaxId,
          items: effectiveItems,
          itemsNote: effectiveItemsNote,
          imageUrl:
            receiptPhotoUri &&
            (receiptPhotoUri.startsWith('http://') || receiptPhotoUri.startsWith('https://'))
              ? receiptPhotoUri
              : undefined,
        },
        targetTx
      );

      const ok = await updateTransaction(targetTx.id, {
        ...updates,
        skipRecordMerchant: true,
      });

      if (!ok) {
        safeAlert('補齊失敗', '更新既有記帳時發生錯誤，請稍候再試。');
        return;
      }

      if (effectiveSellerTaxId && effectiveSellerName?.trim()) {
        const cleanSeller =
          cleanBusinessName(effectiveSellerName.trim(), effectiveSellerTaxId) ||
          effectiveSellerName.trim();
        recordTaxIdMerchant(effectiveSellerTaxId, cleanSeller);
      }

      const keptName = targetTx.merchant?.trim() || updates.merchant || '該筆消費';
      const invLabel = updates.invoice_number || formatInvoiceNumber(effectiveInvoiceNumber || '');

      resetForm();
      onSuccess?.(targetTx.id);
      onClose();
      safeAlert(
        '🔗 已補齊既有記帳',
        `已將發票（${invLabel}）與商品明細補入原有的「${keptName}（NT$ ${Number(targetTx.amount).toLocaleString()}）」，並完整保留原本的店家、分類與付款人設定！`
      );
    } catch (err: any) {
      safeAlert('補齊失敗', err?.message || '補齊既有記帳時發生錯誤');
    } finally {
      setIsBackfillingOldTx(false);
    }
  };

  const promptPaperInvoiceBackfillIfMatched = (resolvedData: ParsedInvoiceData): boolean => {
    if (
      resolvedData.is1DBarcode ||
      !resolvedData.totalAmount ||
      resolvedData.totalAmount <= 0 ||
      !resolvedData.invoiceNumber ||
      !isValidInvoiceNumber(resolvedData.invoiceNumber)
    ) {
      return false;
    }
    const candidates = findManualBackfillCandidatesForPaperInvoice(
      {
        amount: resolvedData.totalAmount,
        invoiceDate: resolvedData.invoiceDate || selectedDate.toISOString(),
        invoiceNumber: resolvedData.invoiceNumber,
        sellerName: resolvedData.merchantName,
        sellerTaxId: resolvedData.sellerTaxId,
        itemsNote: resolvedData.itemsNote,
        payerId: paidBy || currentUser?.id,
      },
      transactions
    );
    if (candidates.length === 0) return false;

    const top = candidates[0];
    const topTx = top.transaction;
    const topDate = extractLocalYmdFromIso(topTx.transacted_at);
    const topPayer = (getMemberById(topTx.paid_by) || currentUser).display_name;
    const topMerchant = topTx.merchant?.trim() || '未填店家';
    const topAcc = topTx.account_id ? paymentAccounts.find(a => a.id === topTx.account_id) : undefined;
    const topPay = formatPaymentLabel(topTx.payment_method, topAcc, paymentMethods);
    const invNum = formatInvoiceNumber(resolvedData.invoiceNumber);
    const cleanedIssuer = resolvedData.merchantName
      ? cleanBusinessName(resolvedData.merchantName, resolvedData.sellerTaxId) ||
        resolvedData.merchantName.trim()
      : '';
    const diffIssuerHint =
      topTx.merchant?.trim() &&
      cleanedIssuer &&
      !areInvoiceMerchantsEquivalent(topTx.merchant, cleanedIssuer, resolvedData.sellerTaxId)
        ? `\n• 保留原店名「${topMerchant}」，備註附記（${cleanedIssuer}）`
        : '';

    const canBackfillTop =
      !currentLedger?.is_read_only &&
      canModifyTransactionInCurrentMode(topTx, currentUser, inAdminMode, getMemberById(topTx.paid_by));

    if (canBackfillTop) {
      showDialog(
        '💡 發現疑似已記過的同金額帳目',
        `發票號碼：${invNum}\n\n帳本中 ${topDate} 已有「${topPayer}」記錄的：\n【${topMerchant}】NT$ ${Number(topTx.amount).toLocaleString()}（${topPay.shortText}）${diffIssuerHint}\n\n是否直接將這張紙本發票補齊至該筆舊帳，避免重複記帳？`,
        [
          { text: '檢視表單 / 照常新增', style: 'cancel' },
          {
            text: '🔗 直接補齊該筆舊帳',
            onPress: () => executeBackfillExistingTransaction(topTx, resolvedData),
          },
        ]
      );
    } else {
      safeAlert(
        '💡 發現疑似他人已記過的同金額帳目',
        `發票號碼：${invNum}\n\n帳本中 ${topDate} 已有「${topPayer}」記錄的【${topMerchant}】NT$ ${Number(topTx.amount).toLocaleString()}。\n\n若為同一筆消費，請切換至管理員模式或請「${topPayer}」協助補齊，避免重複記帳。`
      );
    }
    return true;
  };

  const handleScanSuccess = async (data: ParsedInvoiceData) => {
    scannerOpenedFromQuickLaunchRef.current = false;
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
    const cleaned = resolvedData.invoiceNumber ? formatInvoiceNumber(resolvedData.invoiceNumber) : '';
    const dup = cleaned ? transactions.find(t => t.invoice_number && formatInvoiceNumber(t.invoice_number) === cleaned) : null;

    if (dup) {
      const payer = getMemberById(dup.paid_by) || currentUser;
      const dateStr = dup.transacted_at ? dup.transacted_at.split('T')[0] : '';
      safeAlert(
        '⚠️ 偵測到發票重複',
        `發票號碼：${cleaned}\n⚠️ 注意：此張發票已由「${payer.display_name}」於 ${dateStr} 記錄過（${dup.merchant || '消費'} NT$ ${dup.amount.toLocaleString()}）！\n\n系統已為您填入，儲存前請確認是否重複記帳。`
      );
    } else if (promptPaperInvoiceBackfillIfMatched(resolvedData)) {
      return;
    } else if (resolvedData.is1DBarcode) {
      safeAlert(
        '長條發票辨識成功',
        `發票號碼：${resolvedData.invoiceNumber}\n對獎期別：${resolvedData.periodLabel || '當期'}\n\n已為您填入發票號碼與對獎期別！\n（傳統收銀機發票條碼無記載金額，請隨手補填消費金額即可完成記帳對獎）`
      );
    } else {
      safeAlert(
        '發票辨識成功',
        `發票號碼：${resolvedData.invoiceNumber || '未包含號碼'}${resolvedData.merchantName ? `\n店家：${cleanBusinessName(resolvedData.merchantName)}` : ''}${resolvedData.totalAmount ? `\n金額：NT$ ${resolvedData.totalAmount.toLocaleString()}` : ''}${resolvedData.items && resolvedData.items.length > 0 ? `\n商品明細：共 ${resolvedData.items.length} 項 (已帶入備註)` : ''}`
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
            const dup = cleaned ? transactions.find(t => t.invoice_number && formatInvoiceNumber(t.invoice_number) === cleaned) : null;
            if (dup) {
              const payer = getMemberById(dup.paid_by) || currentUser;
              const dateStr = dup.transacted_at ? dup.transacted_at.split('T')[0] : '';
              safeAlert(
                '⚠️ 偵測到發票重複',
                `已辨識發票號碼：${cleaned}\n⚠️ 注意：此張發票已由「${payer.display_name}」於 ${dateStr} 記錄過（${dup.merchant || '消費'} NT$ ${dup.amount.toLocaleString()}）！\n\n請確認是否重複記帳。`
              );
            } else if (promptPaperInvoiceBackfillIfMatched(parsed)) {
              return;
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
          const dup = cleaned ? transactions.find(t => t.invoice_number && formatInvoiceNumber(t.invoice_number) === cleaned) : null;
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
    safeAlert('發票快速帶入', '請直接於下方發票號碼輸入框貼上「AB-12345678」或電子發票 QR Code 77 碼文字，系統將自動解析號碼、金額與日期！');
  };

  const invoicePreview = React.useMemo(() => {
    if (!invoiceNumber || !isValidInvoiceNumber(invoiceNumber)) return null;
    const { periodKey, periodLabel } = getInvoicePeriodKey(selectedDate);
    const winning = checkInvoiceWinning(invoiceNumber, periodKey);
    return {
      periodKey,
      periodLabel,
      winning,
    };
  }, [invoiceNumber, selectedDate]);

  // 發票防重複記帳即時偵測（比對全帳本發票號碼）
  const duplicateInvoiceTx = React.useMemo(() => {
    if (!invoiceNumber || !isValidInvoiceNumber(invoiceNumber)) return null;
    const cleaned = formatInvoiceNumber(invoiceNumber);
    return transactions.find(t => {
      if (!t.invoice_number) return false;
      return formatInvoiceNumber(t.invoice_number) === cleaned;
    });
  }, [invoiceNumber, transactions]);

  const currentBackfillKey = React.useMemo(() => {
    if (!invoiceNumber || !isValidInvoiceNumber(invoiceNumber)) return '';
    const numAmt = Math.round(Number(amount) || 0);
    if (numAmt <= 0) return '';
    const ymd = extractLocalYmdFromIso(scannedInvoiceMeta?.invoiceDate || selectedDate.toISOString());
    return `${formatInvoiceNumber(invoiceNumber)}|${numAmt}|${ymd}`;
  }, [invoiceNumber, amount, scannedInvoiceMeta?.invoiceDate, selectedDate]);

  // 紙本發票事前偵測：尋找 ±7 天內同金額且尚未綁定發票的既有支出
  const backfillCandidates = React.useMemo(() => {
    if (mode !== 'expense' || duplicateInvoiceTx || !currentBackfillKey) return [];
    if (dismissedBackfillKey && dismissedBackfillKey === currentBackfillKey) return [];
    const numAmt = Number(amount) || 0;
    if (numAmt <= 0) return [];
    return findManualBackfillCandidatesForPaperInvoice(
      {
        amount: numAmt,
        invoiceDate: scannedInvoiceMeta?.invoiceDate || selectedDate.toISOString(),
        invoiceNumber,
        sellerName: scannedInvoiceMeta?.sellerName || merchant,
        sellerTaxId: scannedInvoiceMeta?.sellerTaxId || invoiceSellerTaxId,
        itemsNote: scannedInvoiceMeta?.itemsNote || note,
        payerId: paidBy || currentUser?.id,
      },
      transactions
    );
  }, [
    mode,
    duplicateInvoiceTx,
    currentBackfillKey,
    dismissedBackfillKey,
    amount,
    scannedInvoiceMeta,
    selectedDate,
    invoiceNumber,
    merchant,
    invoiceSellerTaxId,
    note,
    paidBy,
    currentUser?.id,
    transactions,
  ]);

  const activeBackfillCandidate = React.useMemo(() => {
    if (backfillCandidates.length === 0) return null;
    return (
      backfillCandidates.find(c => c.transaction.id === selectedBackfillTxId) ||
      backfillCandidates[0]
    );
  }, [backfillCandidates, selectedBackfillTxId]);

  // 取得有效啟用的付款方式清單（確保現金永遠存在不被全數隱藏）
  const activePaymentMethods = React.useMemo(() => {
    const list = paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS;
    const enabled = list.filter(m => m.is_enabled !== false);
    if (!enabled.some(m => m.id === 'cash')) {
      const cashObj = list.find(m => m.id === 'cash') || DEFAULT_PAYMENT_METHODS[0];
      enabled.unshift(cashObj);
    }
    return enabled;
  }, [paymentMethods]);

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

  // 點選輸入框時，平滑滑動至該輸入框所在位置，避免強行 scrollToEnd 導致上方輸入框被頂出可見範圍
  const scrollToInput = (targetY: number, defaultY = 0, delay = 80) => {
    const scrollY = Math.max(0, (targetY > 0 ? targetY : defaultY) - 15);
    activeInputScrollYRef.current = scrollY;
    // 桌面 Web 具有足夠視窗高度，僅於手機瀏覽器 visualViewport 縮小（虛擬鍵盤彈出）時由監聽器捲動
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

  // 使用者是否在本彈窗開啟期間曾手動點選切換過付款/記錄成員
  const [hasUserManuallySelectedPayer, setHasUserManuallySelectedPayer] = useState<boolean>(false);

  // 計算目前最適之本機成員
  const resolveActiveMember = React.useCallback(
    (targetPayerId?: string) => {
      if (targetPayerId && members.some(m => m.id === targetPayerId)) {
        return members.find(m => m.id === targetPayerId);
      }
      if (defaultPayerId && members.some(m => m.id === defaultPayerId)) {
        return members.find(m => m.id === defaultPayerId);
      }
      return (
        members.find(m => m.id === currentUser?.id) ||
        (currentUser?.id ? getMemberById(currentUser.id) : undefined) ||
        members.find(
          m =>
            (m.display_name || '').trim().toLowerCase() ===
            (currentUser?.display_name || '').trim().toLowerCase()
        ) ||
        members[0]
      );
    },
    [members, defaultPayerId, currentUser, getMemberById]
  );

  // 動態保證付款/記錄成員絕不為空，且優先對齊當前本機成員
  const effectivePaidBy = useMemo(() => {
    // 1. 若使用者已在此次開啟過程中手動選取，且選取的成員在名冊中有效，維持其手動選擇
    if (hasUserManuallySelectedPayer && paidBy && members.some(m => m.id === paidBy)) {
      return paidBy;
    }
    // 2. 若有外部指定之 defaultPayerId 且存在於名冊中，優先採用
    if (defaultPayerId && members.some(m => m.id === defaultPayerId)) {
      return defaultPayerId;
    }
    // 3. 預設優先對齊當前本機成員 (currentUser)
    if (currentUser?.id && members.some(m => m.id === currentUser.id)) {
      return currentUser.id;
    }
    // 4. 若當前 paidBy 在 members 中有效且不是初始示範假爸爸，保留
    if (paidBy && members.some(m => m.id === paidBy) && paidBy !== DEMO_USER_DAD) {
      return paidBy;
    }
    // 5. 透過稱謂比對或名冊首位作為最後防禦
    const fallback = resolveActiveMember();
    return fallback?.id || '';
  }, [hasUserManuallySelectedPayer, paidBy, members, currentUser, defaultPayerId, resolveActiveMember]);

  const effectiveAllowancePayer = useMemo(() => {
    if (allowancePayerId && members.some(m => m.id === allowancePayerId)) {
      return allowancePayerId;
    }
    return effectivePaidBy;
  }, [allowancePayerId, members, effectivePaidBy]);

  const availableCategories = categories.filter(c => c.type === type);

  // 分類抽屜內關鍵字搜尋
  const filteredDrawerCategories = React.useMemo(() => {
    if (!categorySearchQuery.trim()) return availableCategories;
    const q = categorySearchQuery.trim().toLowerCase();
    return availableCategories.filter(c => c.name.toLowerCase().includes(q));
  }, [availableCategories, categorySearchQuery]);
  const targetPayerId = effectivePaidBy || currentUser?.id;
  const creditCards = React.useMemo(
    () => filterAccountsForUser(paymentAccounts, {
      type: 'credit_card',
      currentUser,
      inAdminMode,
      selectedAccountId,
      priorityAccountId: '',
      getMemberById,
      targetPayerId,
    }),
    [paymentAccounts, currentUser, inAdminMode, selectedAccountId, getMemberById, targetPayerId]
  );
  const storedValueCards = React.useMemo(
    () => filterAccountsForUser(paymentAccounts, {
      type: 'stored_value',
      currentUser,
      inAdminMode,
      selectedAccountId,
      priorityAccountId: '',
      getMemberById,
      targetPayerId,
    }),
    [paymentAccounts, currentUser, inAdminMode, selectedAccountId, getMemberById, targetPayerId]
  );
  const bankAccounts = React.useMemo(
    () => filterAccountsForUser(paymentAccounts, {
      type: 'bank',
      currentUser,
      inAdminMode,
      selectedAccountId,
      priorityAccountId: '',
      getMemberById,
      targetPayerId,
    }),
    [paymentAccounts, currentUser, inAdminMode, selectedAccountId, getMemberById, targetPayerId]
  );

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

  const isToday = isSameDay(selectedDate, today);
  const isYesterday = isSameDay(selectedDate, yesterday);
  const isDayBeforeYesterday = isSameDay(selectedDate, dayBeforeYesterday);
  const isCustomDate = !isToday && !isYesterday && !isDayBeforeYesterday;
  const isCustomReminder = !!memoReminderDate && memoReminderDate !== todayYmd && memoReminderDate !== tomorrowYmd;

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
      const activePayer = effectivePaidBy || paidBy;
      if (!accUserId || !activePayer) return false;
      if (accUserId === activePayer) return true;
      if (getMemberById && getMemberById(accUserId)?.display_name === getMemberById(activePayer)?.display_name) return true;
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
    setHasUserManuallySelectedPayer(true);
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

  // 智慧店家快捷建議標籤列表 (結合自學習 recentMerchants + 分類推薦 + 關鍵字即時比對)
  const suggestedMerchants = React.useMemo(() => {
    const currentCats = categories.filter(c => c.type === type);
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

  const preferredTransferMemberId = useMemo(() => {
    if (defaultTransferMemberId && defaultTransferMemberId !== 'all') {
      return defaultTransferMemberId;
    }
    return currentUser?.id;
  }, [defaultTransferMemberId, currentUser?.id]);

  const preferredTransferMember = useMemo(() => {
    if (!preferredTransferMemberId) return undefined;
    return getMemberById(preferredTransferMemberId) || members.find(m => m.id === preferredTransferMemberId);
  }, [preferredTransferMemberId, getMemberById, members]);

  const orderedTransferAccounts = useMemo(() => {
    if (!preferredTransferMemberId) return paymentAccounts;
    const preferred: typeof paymentAccounts = [];
    const others: typeof paymentAccounts = [];
    paymentAccounts.forEach(acc => {
      if (isAccountBelongingToMember(acc, preferredTransferMemberId, preferredTransferMember, currentUser, members, getMemberById)) {
        preferred.push(acc);
      } else {
        others.push(acc);
      }
    });
    return [...preferred, ...others];
  }, [paymentAccounts, preferredTransferMemberId, preferredTransferMember, currentUser, members, getMemberById]);

  // 表單重設函式：全面清空金額、分類、付款方式、卡片與備註，回到初始純淨狀態
  const resetForm = React.useCallback(() => {
    setSelectedDate(new Date());
    setDatePickerVisible(false);
    setAmount(defaultAmount !== undefined && defaultAmount !== null && defaultAmount !== '' ? String(defaultAmount) : '');
    setPaymentMethod('cash');
    setSelectedAccountId('');
    setMerchant(defaultMerchant || '');
    setInvoiceNumber('');
    setInvoiceRandomCode('');
    setInvoiceSellerTaxId('');
    setScannedInvoiceMeta(null);
    setDismissedBackfillKey('');
    setSelectedBackfillTxId('');
    setIsBackfillingOldTx(false);
    setMemoReminderDate('');
    setMemoReminderCalendar('solar');
    setMemoReminderRepeat('once');
    setMemoReminderTarget('family');
    setMemoReminderRelay(false);
    setMemoReminderRelayOffset(undefined);
    baseReminderDateRef.current = '';
    baseReminderCalendarRef.current = 'solar';
    setMemoIsPinned(false);
    setIsDemoPublicMemo(false);
    setImportedRestockMemoIds([]);
    lastAutoDetectedDateRef.current = '';
    userManuallySetReminderRef.current = false;
    hasAutoFilledOnceRef.current = false;
    userManuallyToggledPinRef.current = false;
    setReminderPickerInitialMode('solar');
    setReminderDatePickerVisible(false);
    setShowDiscountPanel(false);
    setDiscountAmount('');
    setDiscountLabel('LINE Points');
    setDiscountLabelTouched(false);
    setDiscountCalcMode('subtract');
    setAllowanceMode('transfer');
    setTransferFee('0');
    setShowTransferFeePanel(false);
    clearReceiptAttachment();
    setReceiptSourceModalVisible(false);
    setViewingPhotoModal(false);
    scannerOpenedFromQuickLaunchRef.current = false;
    setScannerModalVisible(false);

    const preferredAccounts = preferredTransferMemberId
      ? orderedTransferAccounts.filter(a =>
          isAccountBelongingToMember(a, preferredTransferMemberId, preferredTransferMember, currentUser, members, getMemberById)
        )
      : orderedTransferAccounts;
    const preferredSources = preferredAccounts.filter(
      a => a.type === 'bank' || a.type === 'cash' || a.type === 'stored_value'
    );
    const allSources = orderedTransferAccounts.filter(
      a => a.type === 'bank' || a.type === 'cash' || a.type === 'stored_value'
    );
    const sourcePool = preferredSources.length > 0 ? preferredSources : allSources;

    let fromCandidate: (typeof orderedTransferAccounts)[number] | undefined;
    if (defaultTransferCategory === 'banks') {
      fromCandidate = sourcePool.find(a => a.type === 'bank') || sourcePool[0] || orderedTransferAccounts[0];
    } else if (defaultTransferCategory === 'cash') {
      fromCandidate =
        sourcePool.find(a => a.type === 'cash') ||
        sourcePool.find(a => a.type === 'bank') ||
        sourcePool[0] ||
        orderedTransferAccounts[0];
    } else {
      fromCandidate =
        sourcePool.find(a => a.type === 'bank' || a.type === 'cash') ||
        sourcePool[0] ||
        orderedTransferAccounts[0];
    }

    const preferredDestinations = preferredAccounts.filter(a => a.id !== fromCandidate?.id);
    const fallbackDestinations = orderedTransferAccounts.filter(a => a.id !== fromCandidate?.id);
    const destPool = preferredDestinations.length > 0 ? preferredDestinations : fallbackDestinations;

    let toCandidate = destPool[0];
    if (defaultTransferCategory === 'cash' && fromCandidate) {
      if (fromCandidate.type === 'bank') {
        toCandidate = destPool.find(a => a.type === 'cash') || destPool[0];
      } else if (fromCandidate.type === 'cash') {
        toCandidate = destPool.find(a => a.type === 'bank' || a.type === 'stored_value') || destPool[0];
      }
    }

    setTransferFromAccountId(fromCandidate?.id || '');
    setTransferToAccountId(toCandidate?.id || '');

    const targetMode = initialMode === 'allowance' ? 'transfer' : (initialMode || 'expense');
    setMode(targetMode);
    if (targetMode === 'memo' && defaultReminderDate) {
      setMemoReminderDate(defaultReminderDate);
      baseReminderDateRef.current = defaultReminderDate;
      userManuallySetReminderRef.current = true;
    }
    if (targetMode === 'expense' || targetMode === 'income' || targetMode === 'memo') {
      setType(targetMode);
    } else if (targetMode === 'transfer') {
      setType('transfer');
    }

    if (initialMode === 'allowance' || defaultRecipientId) {
      setTransferTargetType('member');
    } else {
      setTransferTargetType('account');
    }

    if (defaultNote) {
      setNote(defaultNote);
    } else {
      setNote('');
    }
    lastScannedItemsNoteRef.current = '';

    setHasUserManuallySelectedPayer(false);

    const activeMember = (defaultPayerId && members.find(m => m.id === defaultPayerId))
      || members.find(m => m.id === currentUser?.id)
      || (currentUser?.id ? getMemberById(currentUser.id) : undefined)
      || members.find(m => (m.display_name || '').trim().toLowerCase() === (currentUser?.display_name || '').trim().toLowerCase())
      || members[0];
    if (activeMember) {
      setPaidBy(activeMember.id);
      setAllowancePayerId(activeMember.id);
    }

    // 零用錢受款者預設值
    if (defaultRecipientId && members.some(m => m.id === defaultRecipientId)) {
      setAllowanceRecipientId(defaultRecipientId);
    } else {
      const others = members.filter(m => m.id !== (activeMember?.id || currentUser?.id));
      const kid = others.find(m => m.display_name.includes('寶') || m.display_name.includes('兒') || m.display_name.includes('小') || m.display_name.includes('弟') || m.display_name.includes('妹')) || others[0];
      if (kid) {
        setAllowanceRecipientId(kid.id);
      } else if (others.length > 0) {
        setAllowanceRecipientId(others[0].id);
      }
    }

    // 零用錢支出預設分類 (育兒教育)
    const parentingCat = categories.find(c => c.type === 'expense' && (c.name.includes('育兒') || c.name.includes('教育') || c.name.includes('零用')))
      || categories.find(c => c.type === 'expense');
    if (parentingCat) {
      setAllowanceExpenseCatId(parentingCat.id);
    }

    // 預設分類：回到該收支類型之第一個預設分類
    const activeCats = categories.filter(c => c.type === (targetMode === 'income' ? 'income' : 'expense'));
    if (activeCats.length > 0) {
      setSelectedCategoryId(activeCats[0].id);
    } else {
      setSelectedCategoryId('');
    }
  }, [initialMode, defaultNote, defaultReminderDate, defaultPayerId, defaultRecipientId, defaultAmount, defaultMerchant, currentUser, members, categories, getMemberById, orderedTransferAccounts, preferredTransferMemberId, preferredTransferMember, defaultTransferCategory]);

  // 當彈窗開啟時，全面執行 resetForm 確保畫面乾淨無前次殘留；若指定 autoOpenScanner 則自動喚起發票相機
  const prevVisibleRef = React.useRef(false);
  const prevInitialModeRef = React.useRef(initialMode);
  const resetFormRef = React.useRef(resetForm);

  React.useEffect(() => {
    resetFormRef.current = resetForm;
  }, [resetForm]);

  React.useEffect(() => {
    const justOpened = visible && !prevVisibleRef.current;
    const initialModeChanged = visible && initialMode !== prevInitialModeRef.current;

    if (justOpened || initialModeChanged) {
      setHasUserManuallySelectedPayer(false);
      resetFormRef.current();
      activeInputScrollYRef.current = null;
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      if (defaultDemoPublicMemo) {
        setIsDemoPublicMemo(true);
      }
    } else if (!visible) {
      // 當彈窗關閉時，確保所有子彈窗 (相機掃描器、照片檢視、日期選擇) 無條件關閉釋放資源
      scannerOpenedFromQuickLaunchRef.current = false;
      setScannerModalVisible(false);
      setViewingPhotoModal(false);
      setDatePickerVisible(false);
      setReminderDatePickerVisible(false);
    }
    prevVisibleRef.current = visible;
    prevInitialModeRef.current = initialMode;
  }, [visible, initialMode]);

  // 監聽外部傳入之 resetKey（例如桌面小工具快捷進入、或重設要求），強制執行全新表單重設
  const prevResetKeyRef = React.useRef(resetKey);
  React.useEffect(() => {
    if (resetKey !== undefined && resetKey !== prevResetKeyRef.current) {
      prevResetKeyRef.current = resetKey;
      setHasUserManuallySelectedPayer(false);
      resetFormRef.current();
    }
  }, [resetKey]);

  // 專門獨立監聽 autoOpenScanner：只要彈窗處於開啟狀態且 autoOpenScanner 為 true，即刻喚起掃描器並清空單次旗標
  React.useEffect(() => {
    if (visible && autoOpenScanner) {
      const timer = setTimeout(() => {
        scannerOpenedFromQuickLaunchRef.current = true;
        setScannerModalVisible(true);
        onClearAutoOpenScanner?.();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [visible, autoOpenScanner, onClearAutoOpenScanner]);

  // 關閉彈窗時同步清空重設表單狀態
  const handleClose = React.useCallback(() => {
    resetForm();
    onClose();
  }, [resetForm, onClose]);

  const handleHardwareBackClose = React.useCallback(() => {
    resetForm();
    (onHardwareBackClose ?? onClose)();
  }, [resetForm, onHardwareBackClose, onClose]);

  // 快捷金額累加
  const handleQuickAddAmount = (addVal: number) => {
    const cur = parseFloat(amount) || 0;
    setAmount(String(cur + addVal));
  };

  // 快捷備註選擇
  const handleQuickNote = (tag: string) => {
    setNote(tag);
  };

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

  // 送出內部轉帳 / 提款 / 繳卡費 (階段 B)
  const handleTransferSubmit = async () => {
    if (isSubmitting) return;
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      safeAlert('請輸入金額', '請輸入大於 0 的轉帳金額');
      return;
    }
    if (!transferFromAccountId || !transferToAccountId) {
      safeAlert('請選擇帳戶', '請選擇轉出帳戶與轉入目標');
      return;
    }
    if (transferFromAccountId === transferToAccountId) {
      safeAlert('帳戶相同', '轉出帳戶與轉入目標不能是同一個帳戶');
      return;
    }

    const feeNum = parseFloat(transferFee) || 0;
    const now = new Date();
    const txDate = new Date(selectedDate);
    txDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());

    setIsSubmitting(true);
    try {
      const res = await executeTransfer({
        fromAccountId: transferFromAccountId,
        toAccountId: transferToAccountId,
        amount: numAmount,
        fee: feeNum,
        payerId: effectivePaidBy || paidBy || currentUser?.id,
        transactedAt: txDate.toISOString(),
        note: note.trim() || undefined,
      });

      if (!res.success) {
        safeAlert('轉帳失敗', res.error || '執行轉帳時發生錯誤');
        return;
      }

      if (linkedMemoId && res.transactionId) {
        await updateTransaction(linkedMemoId, {
          linked_transaction_id: res.transactionId,
          is_settled: true,
          completed_by: effectivePaidBy || paidBy || currentUser?.id,
          ...(linkedCompletionNote ? { completion_note: linkedCompletionNote } : {}),
        });
      }

      safeAlert('🎉 轉帳成功！', '已完成資金調撥與各帳戶餘額更新！此筆內部資金流動不計入公帳總支出。');
      onSuccess?.(res.transactionId);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  // 送出撥零用錢 (一鍵雙向記帳)
  const handleAllowanceSubmit = async () => {
    if (isSubmitting) return;
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      safeAlert('請輸入金額', '請輸入大於 0 的零用錢金額');
      return;
    }

    const payer = members.find(m => m.id === effectiveAllowancePayer) || currentUser;
    const recipient = members.find(m => m.id === allowanceRecipientId);

    if (!recipient) {
      safeAlert('請選擇受款人', '請選擇零用錢要發放給哪位家庭成員');
      return;
    }
    if (payer.id === recipient.id) {
      safeAlert('成員不能相同', '出資家長與受款成員不能是同一個人');
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date();
      const txDate = new Date(selectedDate);
      txDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
      const transacted_at = txDate.toISOString();

      const res = await transferAllowance({
        amount: numAmount,
        fromMemberId: payer.id,
        toMemberId: recipient.id,
        mode: allowanceMode,
        expenseCategoryId: allowanceExpenseCatId || undefined,
        paymentMethod,
        accountId: selectedAccountId || undefined,
        transacted_at,
        note: note.trim() || undefined,
        linked_transaction_id: linkedMemoId || undefined,
      });

      if (!res.success) {
        safeAlert('撥發失敗', res.error || '發放零用錢時發生錯誤');
        return;
      }

      const linkedTxId = res.transferTxId || res.parentTxId;
      if (linkedMemoId && linkedTxId) {
        await updateTransaction(linkedMemoId, {
          linked_transaction_id: linkedTxId,
          is_settled: true,
          completed_by: payer.id,
          ...(linkedCompletionNote ? { completion_note: linkedCompletionNote } : {}),
        });
      }

      if (allowanceMode === 'transfer') {
        safeAlert(
          '🎉 零用錢撥發成功！',
          `已為【${payer.display_name}】建立內部轉帳至【${recipient.display_name}】NT$ ${numAmount.toLocaleString()}！\n\n此筆款項不計入家庭總支出，等孩子日後使用手機記帳花費時才算入家庭支出。`
        );
      } else {
        safeAlert(
          '🎉 零用錢發放成功！',
          `已成功為【${payer.display_name}】記支出 NT$ ${numAmount.toLocaleString()}，並為【${recipient.display_name}】記零用錢收入 NT$ ${numAmount.toLocaleString()}！`
        );
      }

      // 重設表單並關閉
      setAmount('');
      setNote('');
      setPaymentMethod('cash');
      setSelectedAccountId('');
      setSelectedDate(new Date());
      onSuccess?.(linkedTxId);
      onClose();
    } catch (err: any) {
      safeAlert('撥發失敗', err?.message || '發放零用錢時發生錯誤');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 生活記事與待辦備忘提交
  const handleMemoSubmit = async () => {
    if (isSubmitting) return;
    if (!note.trim()) {
      safeAlert('請輸入記事內容', '請填寫您想記錄的生活記事或備忘內容');
      return;
    }

    const defaultMemoCat = categories.find(c => c.name.includes('其他') || c.name.includes('日常')) || categories[0];
    const targetPayer = memoReminderTarget === 'personal'
      ? (currentUser?.id || effectivePaidBy || paidBy || members[0]?.id)
      : (effectivePaidBy || paidBy || currentUser?.id || members[0]?.id);

    setIsSubmitting(true);
    try {
      const now = new Date();
      const txDate = new Date(selectedDate);
      txDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
      const transacted_at = txDate.toISOString();

      // 若有附加備忘/菜單照片或 PDF 憑證，上傳至雲端 Storage
      let finalImageUrl: string | undefined = undefined;
      if (receiptPhotoUri) {
        if (receiptPhotoUri.startsWith('http://') || receiptPhotoUri.startsWith('https://')) {
          finalImageUrl = receiptPhotoUri;
        } else if (currentLedger?.id) {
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
        } else {
          finalImageUrl = receiptPhotoUri;
        }
      }

      const isPublicDemo = isDemoLedgerId(currentLedger?.id) && isDemoPublicMemo;
      const parsedMemo = parseMemoNote(note);
      const demoMerchant = isPublicDemo
        ? (parsedMemo.title ? `💌 ${parsedMemo.title}` : '💌 訪客留言')
        : undefined;
      const finalNote = isPublicDemo && !note.includes('#訪客留言')
        ? `${note.trim()} #訪客留言`
        : note.trim();

      const createdTxId = await addTransaction({
        amount: 0,
        type: 'memo',
        category_id: defaultMemoCat?.id || categories[0]?.id,
        paid_by: targetPayer,
        merchant: demoMerchant,
        note: finalNote,
        image_url: finalImageUrl,
        reminder_date: memoReminderDate || undefined,
        reminder_calendar: memoReminderDate ? memoReminderCalendar : undefined,
        reminder_repeat: memoReminderDate ? memoReminderRepeat : undefined,
        reminder_target: memoReminderTarget || 'family',
        reminder_relay: memoReminderRelay,
        reminder_relay_offset: memoReminderRelay ? memoReminderRelayOffset : undefined,
        linked_transaction_id: linkedMemoId || undefined,
        transacted_at,
        is_pinned: memoIsPinned,
        is_demo_public: isPublicDemo,
      } as any);

      if (linkedMemoId && createdTxId) {
        await updateTransaction(linkedMemoId, {
          linked_transaction_id: createdTxId,
          is_settled: true,
          completed_by: targetPayer,
          ...(linkedCompletionNote ? { completion_note: linkedCompletionNote } : {}),
        });
      }

      if (createdTxId && importedRestockItems.length > 0) {
        const plans = applyRestockImportToSourceMemos(importedRestockItems, transactions);
        for (const plan of plans) {
          if (plan.memoId && plan.memoId !== linkedMemoId) {
            await updateTransaction(plan.memoId, {
              note: plan.updatedNote,
              is_settled: plan.shouldSettle,
              completed_by: plan.shouldSettle ? targetPayer : undefined,
              completion_note: plan.completionNote,
              linked_transaction_id: plan.shouldSettle ? createdTxId : undefined,
            });
          }
        }
      } else if (createdTxId && importedRestockMemoIds.length > 0) {
        for (const restockMemoId of importedRestockMemoIds) {
          if (restockMemoId && restockMemoId !== linkedMemoId) {
            await updateTransaction(restockMemoId, {
              linked_transaction_id: createdTxId,
              is_settled: true,
              completed_by: targetPayer,
              completion_note: '已一鍵匯入採買清單',
            });
          }
        }
      }

      setImportedRestockItems([]);
      setImportedRestockMemoIds([]);

      setAmount('');
      setMerchant('');
      setNote('');
      const uploadedFallbackPdf =
        isPdfAttachment &&
        finalImageUrl &&
        !finalImageUrl.startsWith('http://') &&
        !finalImageUrl.startsWith('https://') &&
        !isDemoLedgerId(currentLedger?.id);
      clearReceiptAttachment();
      setMemoReminderDate('');
      setMemoReminderCalendar('solar');
      setMemoReminderRepeat('once');
      setMemoReminderTarget('family');
      setMemoReminderRelay(false);
      setMemoReminderRelayOffset(undefined);
      lastAutoDetectedDateRef.current = '';
      userManuallySetReminderRef.current = false;
      hasAutoFilledOnceRef.current = false;
      userManuallyToggledPinRef.current = false;
      setMemoIsPinned(false);
      setIsDemoPublicMemo(false);
      setImportedRestockMemoIds([]);
      setSelectedDate(new Date());
      onSuccess?.(createdTxId);
      onClose();
      if (uploadedFallbackPdf) {
        safeAlert('PDF 已暫存本機', 'PDF 憑證雲端上傳逾時，已暫存本機，建議於網路穩定時重新附加。');
      }
    } catch (err: any) {
      safeAlert('儲存失敗', err?.message || '儲存生活記事時發生錯誤');
    } finally {
      setIsSubmitting(false);
    }
  };

  const parsedInputAmount = parseFloat(amount) || 0;
  const parsedTransferFeeAmount = Math.max(0, parseFloat(transferFee) || 0);
  const parsedDiscountAmount =
    mode === 'expense' && showDiscountPanel ? parseFloat(discountAmount) || 0 : 0;
  const previewOriginalAmount =
    parsedDiscountAmount > 0
      ? discountCalcMode === 'subtract'
        ? parsedInputAmount > 0
          ? parsedInputAmount
          : parsedDiscountAmount
        : Number((parsedInputAmount + parsedDiscountAmount).toFixed(2))
      : parsedInputAmount;
  const previewActualAmount =
    parsedDiscountAmount > 0
      ? discountCalcMode === 'subtract'
        ? parsedInputAmount > 0
          ? Math.max(0, Number((parsedInputAmount - parsedDiscountAmount).toFixed(2)))
          : 0
        : parsedInputAmount
      : parsedInputAmount;

  const handleSubmit = async () => {
    if (isSubmitting || isUploadingPhoto) {
      return;
    }

    if (mode === 'transfer') {
      if (transferTargetType === 'member') {
        return handleAllowanceSubmit();
      }
      return handleTransferSubmit();
    }
    if ((mode as string) === 'allowance') {
      return handleAllowanceSubmit();
    }
    if (mode === 'memo') {
      return handleMemoSubmit();
    }

    const discNum = type === 'expense' && showDiscountPanel ? parseFloat(discountAmount) || 0 : 0;
    const validation = validateTransactionAmountInput({
      rawAmount: amount,
      type: type === 'income' ? 'income' : type === 'transfer' ? 'transfer' : 'expense',
      discountAmount: discNum,
      discountCalcMode,
    });

    if (!validation.ok) {
      safeAlert(validation.errorTitle, validation.errorMessage);
      return;
    }

    const { finalAmount, finalOriginalAmount } = validation;

    const finalNote =
      type === 'expense' && discNum > 0
        ? formatExpenseNoteWithDiscount(note, discNum, discountLabel, finalOriginalAmount)
        : note;

    const currentCats = categories.filter(c => c.type === type);
    const targetCategory = currentCats.find(c => c.id === selectedCategoryId) || currentCats[0];
    const targetPayer = effectivePaidBy || paidBy || currentUser?.id || members[0]?.id;

    if (!targetCategory) {
      safeAlert('尚未選擇分類', '請先選擇記帳分類');
      return;
    }

    const executeSaveTransaction = async () => {
      if (isSubmitting || isUploadingPhoto) return;
      setIsSubmitting(true);
      try {
        const now = new Date();
        const txDate = new Date(selectedDate);
        // 保留當下時間的時間戳，以利時間排序
        txDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
        const transacted_at = txDate.toISOString();

        // 若有收據照片或 PDF 憑證附件，上傳至雲端 Storage
        let finalImageUrl: string | undefined = undefined;
        if (receiptPhotoUri) {
          if (receiptPhotoUri.startsWith('http://') || receiptPhotoUri.startsWith('https://')) {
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

        const createdTxId = await addTransaction({
          amount: finalAmount,
          type,
          category_id: targetCategory.id,
          paid_by: targetPayer,
          merchant: merchant.trim() || undefined,
          payment_method: paymentMethod,
          account_id: selectedAccountId || undefined,
          note: finalNote,
          invoice_number: invoiceNumber.trim() || undefined,
          invoice_random_code: invoiceRandomCode.trim() || undefined,
          image_url: finalImageUrl,
          transacted_at,
          linked_transaction_id: linkedMemoId || undefined,
          splitWithIds: type === 'expense' ? members.map(m => m.id) : undefined,
        });

        // 自學習記憶：若發票含有賣方統編，記憶此店家名稱至本機資料庫
        if (invoiceSellerTaxId && merchant.trim()) {
          recordTaxIdMerchant(invoiceSellerTaxId, merchant.trim());
        }

        if (linkedMemoId && createdTxId) {
          // 同步雙向綁定至生活待辦，並標記已由該成員辦妥與儲存辦妥說明
          await updateTransaction(linkedMemoId, {
            linked_transaction_id: createdTxId,
            is_settled: true,
            completed_by: targetPayer,
            ...(linkedCompletionNote ? { completion_note: linkedCompletionNote } : {}),
          });
        }

        // 重設表單並關閉
        setAmount('');
        setMerchant('');
        setNote('');
        setInvoiceNumber('');
        setInvoiceRandomCode('');
        setShowDiscountPanel(false);
        setDiscountAmount('');
        setPaymentMethod('cash');
        setSelectedAccountId('');
        setSelectedDate(new Date());
        const uploadedFallbackPdf =
          isPdfAttachment &&
          finalImageUrl &&
          !finalImageUrl.startsWith('http://') &&
          !finalImageUrl.startsWith('https://') &&
          !isDemoLedgerId(currentLedger?.id);
        clearReceiptAttachment();
        onSuccess?.(createdTxId);
        onClose();
        if (uploadedFallbackPdf) {
          safeAlert('PDF 已暫存本機', 'PDF 憑證雲端上傳逾時，已暫存本機，建議於網路穩定時重新附加。');
        }
      } catch (err: any) {
        safeAlert('儲存失敗', err.message || '儲存記帳時發生錯誤');
      } finally {
        setIsSubmitting(false);
      }
    };

    // 發票重複防呆確認彈窗
    if (duplicateInvoiceTx) {
      const payer = getMemberById(duplicateInvoiceTx.paid_by) || currentUser;
      const dateStr = duplicateInvoiceTx.transacted_at ? duplicateInvoiceTx.transacted_at.split('T')[0] : '';
      const promptTitle = '⚠️ 偵測到重複發票';
      const promptMsg = `發票號碼「${formatInvoiceNumber(duplicateInvoiceTx.invoice_number || '')}」已於 ${dateStr} 由「${payer.display_name}」記錄過（${duplicateInvoiceTx.merchant || '消費'} NT$ ${duplicateInvoiceTx.amount.toLocaleString()}）。\n\n確定仍要重複新增這筆發票紀錄嗎？`;

      showDialog(promptTitle, promptMsg, [
        { text: '取消返回檢查', style: 'cancel' },
        { text: '確定仍要新增', style: 'destructive', onPress: executeSaveTransaction },
      ]);
      return;
    }

    executeSaveTransaction();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleHardwareBackClose}
      onShow={() => scrollViewRef.current?.scrollTo({ y: 0, animated: false })}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <View style={styles.sheet}>
          {/* 頂部把手與標題 */}
          <View style={styles.header}>
            <Text style={styles.title} maxFontSizeMultiplier={1.15}>
              {mode === 'transfer'
                ? (transferTargetType === 'member' ? '🎁 轉給家人 / 撥發零用錢' : '⇄ 帳戶資金互轉 / 提款 / 繳卡費')
                : (mode as string) === 'allowance'
                ? '🎁 轉給家人 / 撥發零用錢'
                : mode === 'income'
                ? '新增一筆收入'
                : mode === 'memo'
                ? '📝 新增生活記事與備忘'
                : '新增一筆支出'}
            </Text>
            <TouchableOpacity onPress={handleClose} style={styles.closeBtn}>
              <Text style={styles.closeText} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            ref={scrollViewRef}
            showsVerticalScrollIndicator={false}
            style={styles.scrollArea}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: dynamicBottomPadding }
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {!!linkedMemoId && (
              <View style={styles.linkedMemoBanner}>
                <Text style={styles.linkedMemoBannerText} maxFontSizeMultiplier={1.08}>
                  🔗 連動生活待辦：儲存時將自動為該待辦打勾辦妥並雙向綁定
                  {linkedCompletionNote ? `（回報：${linkedCompletionNote}）` : ''}
                </Text>
              </View>
            )}

            {/* 支出 / 收入 / 轉帳 / 撥款 / 記事 五大獨立分頁切換鈕 */}
            <View style={styles.typeSelector}>
              <TouchableOpacity
                style={[styles.typeBtn, mode === 'expense' && styles.typeBtnActiveExpense]}
                onPress={() => {
                  setMode('expense');
                  setType('expense');
                  const first = categories.find(c => c.type === 'expense');
                  if (first) setSelectedCategoryId(first.id);
                }}
              >
                <Text
                  style={[styles.typeBtnText, mode === 'expense' && styles.typeBtnTextActive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.12}
                >
                  支出
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.typeBtn, mode === 'income' && styles.typeBtnActiveIncome]}
                onPress={() => {
                  setMode('income');
                  setType('income');
                  const first = categories.find(c => c.type === 'income');
                  if (first) setSelectedCategoryId(first.id);
                }}
              >
                <Text
                  style={[styles.typeBtnText, mode === 'income' && styles.typeBtnTextActive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.12}
                >
                  收入
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.typeBtn,
                  mode === 'transfer' && transferTargetType === 'account' && styles.typeBtnActiveTransfer,
                ]}
                onPress={() => {
                  setMode('transfer');
                  setType('transfer');
                  setTransferTargetType('account');
                }}
              >
                <Text
                  style={[
                    styles.typeBtnText,
                    mode === 'transfer' && transferTargetType === 'account' && styles.typeBtnTextActiveTransfer,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.12}
                >
                  轉帳
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.typeBtn,
                  mode === 'transfer' && transferTargetType === 'member' && styles.typeBtnActiveAllowance,
                ]}
                onPress={() => {
                  setMode('transfer');
                  setType('transfer');
                  setTransferTargetType('member');
                }}
              >
                <Text
                  style={[
                    styles.typeBtnText,
                    mode === 'transfer' && transferTargetType === 'member' && styles.typeBtnTextActiveAllowance,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.12}
                >
                  撥款
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.typeBtn, mode === 'memo' && styles.typeBtnActiveMemo]}
                onPress={() => {
                  setMode('memo');
                  setType('memo');
                }}
              >
                <Text
                  style={[styles.typeBtnText, mode === 'memo' && styles.typeBtnTextActiveMemo]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.12}
                >
                  記事
                </Text>
              </TouchableOpacity>
            </View>

            {mode === 'memo' ? (
              <>
                {/* 記事內容多行輸入框與常駐操作工具列 */}
                <View onLayout={(e) => setMemoSectionY(e.nativeEvent.layout.y)}>
                  <View style={styles.sectionLabelRow}>
                    <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>記事內容與備忘</Text>
                    <View style={styles.memoHeaderActionRow}>
                      {keyboardOffset > 0 && (
                        <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Text style={styles.dismissKeyboardText} maxFontSizeMultiplier={1.08}>收起鍵盤 ▾</Text>
                        </TouchableOpacity>
                      )}
                      {/* 示範帳本專屬：發布至全台示範看板切換膠囊 */}
                      {isDemoLedgerId(currentLedger?.id) && (
                        <TouchableOpacity
                          style={[
                            styles.memoHeaderPinBtn,
                            isDemoPublicMemo && { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.25)' : '#EFF6FF', borderColor: '#3B82F6' },
                          ]}
                          onPress={() => setIsDemoPublicMemo(!isDemoPublicMemo)}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[
                              styles.memoHeaderPinText,
                              isDemoPublicMemo && { color: isDark ? '#93C5FD' : '#1D4ED8', fontWeight: '700' },
                            ]}
                            maxFontSizeMultiplier={1.05}
                          >
                            {isDemoPublicMemo ? '🌐 公開看板 ✓' : '🌐 公開留言'}
                          </Text>
                        </TouchableOpacity>
                      )}
                      {/* 📌 標題列置頂切換膠囊 (0 像素高度消耗) */}
                      {activeCollabBadge ? (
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
                          style={[styles.memoHeaderPinBtn, memoIsPinned && styles.memoHeaderPinBtnActive]}
                          onPress={() => {
                            if (!memoIsPinned) {
                              const quota = checkMemoPinQuota(transactions, {
                                targetScope: memoReminderTarget,
                                memberId: memoReminderTarget === 'personal' ? currentUser?.id : (effectivePaidBy || currentUser?.id),
                              });
                              if (!quota.canPin) {
                                safeAlert(
                                  memoReminderTarget === 'personal' ? '個人置頂已達上限' : '全家置頂已達上限',
                                  quota.errorMessage || '置頂已達 5 筆上限，請先辦妥或取消現有置頂事項。'
                                );
                                return;
                              }
                            }
                            userManuallyToggledPinRef.current = true;
                            setMemoIsPinned(!memoIsPinned);
                          }}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.memoHeaderPinText, memoIsPinned && styles.memoHeaderPinTextActive]} maxFontSizeMultiplier={1.05}>
                            {memoIsPinned ? '📌 已置頂 ✓' : '📌 置頂'}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                  <TextInput
                    style={styles.memoContentInput}
                    multiline
                    numberOfLines={7}
                    placeholder="記錄今天的事情、靈感、採買備忘或家庭待辦..."
                    placeholderTextColor="#9CA3AF"
                    value={note}
                    onChangeText={(text) => setNote(handleChecklistInput(note, text))}
                    onFocus={() => scrollToInput(memoSectionY, 70)}
                    textAlignVertical="top"
                    maxFontSizeMultiplier={1.15}
                  />

                  {isDemoLedgerId(currentLedger?.id) && isDemoPublicMemo && (
                    <View style={[styles.demoPublicMemoNotice, isDark && styles.demoPublicMemoNoticeDark]}>
                      <Text style={[styles.demoPublicMemoNoticeText, isDark && styles.demoPublicMemoNoticeTextDark]} maxFontSizeMultiplier={1.08}>
                        🌐 此生活記事將發布至「全台示範看板」，歡迎分享您的體驗心得與即時互動！
                      </Text>
                    </View>
                  )}

                  {/* 🛠️ 輸入框常駐編輯操作列 (待辦 / 標籤 / 範本快選 / 📷 純圖示拍照選圖) */}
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

                  {/* 💡 空白記事時顯示輕量協作看板引導列（輸入內容或選擇標籤後自動隱藏） */}
                  {note.trim().length === 0 && (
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
                      <TouchableOpacity
                        style={styles.memoPhotoDeleteBtn}
                        onPress={clearReceiptAttachment}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.memoPhotoDeleteBtnText}>✕ 移除</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {/* 📢 家庭留言專屬設定面板（重要程度／指定通知對象／常用快選） */}
                  {activeCollabBadge?.mode === 'notice' && (
                    <FamilyNoticeEditorPanel
                      note={note}
                      onChangeNote={(updater) => setNote((prev) => updater(prev))}
                      members={members || []}
                      senderId={effectivePaidBy || paidBy || currentUser?.id}
                      senderProfile={
                        (members || []).find((m) => m.id === (effectivePaidBy || paidBy || currentUser?.id)) ||
                        currentUser
                      }
                    />
                  )}

                  {/* ⏰ 點餐開團 / 家庭投票 截止時間快捷設定列 */}
                  {(isCollabOrderOrVoting || currentOrderDeadline?.hasDeadline) && (
                    <View style={styles.orderDeadlineSettingBox}>
                      <View style={styles.orderDeadlineSettingHeader}>
                        <Text style={styles.orderDeadlineSettingTitle} maxFontSizeMultiplier={1.08}>
                          ⏰ 截止收單時間
                        </Text>
                        {currentOrderDeadline?.hasDeadline ? (
                          <View style={styles.orderDeadlineCurrentBadge}>
                            <Text style={styles.orderDeadlineCurrentBadgeText} maxFontSizeMultiplier={1.08}>
                              {currentOrderDeadline.badgeText}
                            </Text>
                            <TouchableOpacity
                              style={styles.orderDeadlineClearBtn}
                              activeOpacity={0.7}
                              onPress={handleClearDeadline}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                              <Text style={styles.orderDeadlineClearBtnText}>✕ 移除</Text>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <Text style={styles.orderDeadlineSettingSubtitle} maxFontSizeMultiplier={1.05}>
                            設定後將自動倒數並於逾期時停止加單
                          </Text>
                        )}
                      </View>

                      <View style={styles.orderDeadlineQuickRow}>
                        <TouchableOpacity
                          style={styles.orderDeadlineQuickChip}
                          activeOpacity={0.75}
                          onPress={() => handleSetQuickDeadlineMinutes(30)}
                        >
                          <Text style={styles.orderDeadlineQuickChipText}>+30 分鐘</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.orderDeadlineQuickChip}
                          activeOpacity={0.75}
                          onPress={() => handleSetQuickDeadlineMinutes(60)}
                        >
                          <Text style={styles.orderDeadlineQuickChipText}>+1 小時</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.orderDeadlineQuickChip}
                          activeOpacity={0.75}
                          onPress={() => handleSetFixedDeadline('12:00')}
                        >
                          <Text style={styles.orderDeadlineQuickChipText}>12:00</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.orderDeadlineQuickChip}
                          activeOpacity={0.75}
                          onPress={() => handleSetFixedDeadline('18:00')}
                        >
                          <Text style={styles.orderDeadlineQuickChipText}>18:00</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>

                {/* 🏠 家中缺貨隨手記挑選匯入提示卡 (僅在發起賣場採買或網購湊單時自動感應現身) */}
                {(pendingRestockForCurrentMemo.length > 0 || importedRestockItems.length > 0 || importedRestockMemoIds.length > 0) && (
                  <View style={styles.restockImportCard}>
                    {pendingRestockForCurrentMemo.length > 0 ? (
                      <>
                        <View style={styles.restockImportHeader}>
                          <Text style={styles.restockImportTitle} maxFontSizeMultiplier={1.08}>
                            🏠 發現家中缺貨隨手記共 {pendingRestockForCurrentMemo.length} 項
                          </Text>
                          <TouchableOpacity
                            style={styles.restockImportBtn}
                            activeOpacity={0.75}
                            onPress={() => setIsRestockPickerVisible(true)}
                          >
                            <Text style={styles.restockImportBtnText} maxFontSizeMultiplier={1.08}>
                              📥 挑選匯入推車
                            </Text>
                          </TouchableOpacity>
                        </View>
                        <Text style={styles.restockImportPreview} maxFontSizeMultiplier={1.08} numberOfLines={2}>
                          待補項目：{pendingRestockForCurrentMemo.map(r => r.itemName).join('、')}
                        </Text>
                      </>
                    ) : (
                      <Text style={styles.restockImportDoneText} maxFontSizeMultiplier={1.08}>
                        ✅ 已挑選並匯入缺貨品項（儲存後將自動將匯入項目標記已買）
                      </Text>
                    )}
                  </View>
                )}

                {/* 🔁 單一接力提醒卡（整合智慧提示與每站設定，上移至輸入框下方原地切換不跳動） */}
                {(relaySchedule?.canRelay || memoReminderRelay || Boolean(smartRelaySuggestion)) && (() => {
                  const isSmartSuggested = !memoReminderRelay && Boolean(smartRelaySuggestion);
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
                          style={[styles.relaySwitchBtn, highlightActive && styles.relaySwitchBtnActive]}
                          onPress={() => {
                            userManuallySetReminderRef.current = true;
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
                                style={[styles.relayOffsetChip, selected && styles.relayOffsetChipActive]}
                                onPress={() => {
                                  userManuallySetReminderRef.current = true;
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
                {!memoReminderRelay && detectedMemoDate && (() => {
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

                {/* ⏰ 待辦提醒日期與週期設定 (選填) */}
                <View style={[styles.sectionLabelRow, styles.reminderSectionLabelRow]}>
                  <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>⏰ 待辦提醒日期 (選填)</Text>
                  {!!memoReminderDate && (
                    <TouchableOpacity
                      onPress={() => {
                        setMemoReminderDate('');
                        setMemoReminderRepeat('once');
                        setMemoReminderRelay(false);
                        setMemoReminderRelayOffset(undefined);
                        userManuallySetReminderRef.current = true;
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
                    style={[styles.dateChip, !memoReminderDate && !memoReminderRelay && styles.dateChipActive]}
                    onPress={() => {
                      setMemoReminderDate('');
                      setMemoReminderRepeat('once');
                      setMemoReminderRelay(false);
                      setMemoReminderRelayOffset(undefined);
                      userManuallySetReminderRef.current = true;
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.dateChipText, !memoReminderDate && !memoReminderRelay && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                      不設提醒
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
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
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.dateChipText, !memoReminderRelay && memoReminderDate === todayYmd && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                      今天 ({today.getMonth() + 1}/{today.getDate()})
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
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
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.dateChipText, !memoReminderRelay && memoReminderDate === tomorrowYmd && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                      明天 ({tomorrow.getMonth() + 1}/{tomorrow.getDate()})
                    </Text>
                  </TouchableOpacity>

                  {isCustomReminder && !memoReminderRelay && (
                    <TouchableOpacity
                      style={[
                        styles.dateChip,
                        styles.dateChipActive,
                        memoReminderCalendar === 'lunar' ? styles.lunarMoreBtnSelected : styles.dateChipCustom,
                      ]}
                      onPress={() => {
                        userManuallySetReminderRef.current = true;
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

                  <TouchableOpacity
                    style={[
                      styles.dateMoreBtn,
                      !memoReminderRelay && isCustomReminder && (memoReminderCalendar === 'lunar' ? styles.lunarMoreBtnSelected : styles.dateMoreBtnSelected),
                    ]}
                    onPress={() => {
                      userManuallySetReminderRef.current = true;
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
                </HorizontalScrollView>

                {/* 🔄 提醒頻率與週期 (僅在設定固定提醒日期時展開，未設提醒或接力模式高度為 0) */}
                {!!memoReminderDate && !memoReminderRelay && (
                  <View style={styles.memoRepeatCard}>
                    <View style={styles.memoRepeatHeaderRow}>
                      <Text style={styles.memoRepeatTitle} maxFontSizeMultiplier={1.08}>
                        🔄 提醒頻率與週期
                      </Text>
                      {memoReminderRepeat !== 'lunar_1_15' &&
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
                                🗓️ 國曆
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
                                🏮 農曆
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
                            style={[
                              styles.memoRepeatChip,
                              opt.lunarOnly && styles.memoRepeatChipLunar,
                              isRepSelected && (opt.lunarOnly ? styles.memoRepeatChipLunarActive : styles.memoRepeatChipActive),
                            ]}
                            onPress={() => {
                              if (opt.value === 'lunar_1_15' || opt.value === 'lunar_2_16') {
                                // 🏮 若從一般週期進入初一十五，先記憶當前使用者的基準日期與曆法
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
                                  // 🎯 從初一十五改選常規週期時，智慧還原為先前的基準日期（例如今天）與國曆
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
                        style={[
                          styles.memoTargetBtn,
                          memoReminderTarget === 'family' && styles.memoTargetBtnActiveFamily,
                        ]}
                        onPress={() => {
                          if (memoIsPinned && memoReminderTarget !== 'family') {
                            const quota = checkMemoPinQuota(transactions, {
                              targetScope: 'family',
                              memberId: effectivePaidBy || currentUser?.id,
                            });
                            if (!quota.canPin) {
                              safeAlert('全家置頂已達上限', `${quota.errorMessage}\n切換為全家共享後已自動取消置頂。`);
                              setMemoIsPinned(false);
        setIsDemoPublicMemo(false);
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
                        style={[
                          styles.memoTargetBtn,
                          memoReminderTarget === 'personal' && styles.memoTargetBtnActivePersonal,
                        ]}
                        onPress={() => {
                          if (memoIsPinned && memoReminderTarget !== 'personal') {
                            const quota = checkMemoPinQuota(transactions, {
                              targetScope: 'personal',
                              memberId: currentUser?.id,
                            });
                            if (!quota.canPin) {
                              safeAlert('個人置頂已達上限', `${quota.errorMessage}\n切換為個人專屬後已自動取消置頂。`);
                              setMemoIsPinned(false);
        setIsDemoPublicMemo(false);
                            }
                          }
                          if (currentUser?.id) {
                            handleSelectPayer(currentUser.id);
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
                          const isSelected = effectivePaidBy === member.id;
                          const isMe = member.id === currentUser.id || (!!currentUser.display_name && currentUser.display_name === member.display_name);
                          return (
                            <TouchableOpacity
                              key={member.id}
                              style={[styles.payerChipCompact, isSelected && styles.payerChipCompactActive]}
                              onPress={() => handleSelectPayer(member.id)}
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
            {/* 金額輸入框 + 點數折抵整合 (極致瘦身卡片) */}
            <View style={styles.amountCardIntegrated}>
              <View style={styles.amountInputGroup}>
                <Text style={styles.currencyPrefixIntegrated} maxFontSizeMultiplier={1.15}>NT$</Text>
                <TextInput
                  style={styles.amountInputIntegrated}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor="#9CA3AF"
                  value={amount}
                  onChangeText={setAmount}
                  autoFocus={false}
                  maxFontSizeMultiplier={1.15}
                  underlineColorAndroid="transparent"
                />
              </View>

              {mode === 'expense' && (
                <TouchableOpacity
                  style={[
                    styles.discountToggleChip,
                    showDiscountPanel && styles.discountToggleChipActive,
                  ]}
                  onPress={() => {
                    const next = !showDiscountPanel;
                    setShowDiscountPanel(next);
                    if (next && !discountLabelTouched) {
                      setDiscountLabel(getRecommendedDiscountLabel(paymentMethod, currentMethodObj?.name));
                    }
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.discountToggleChipText,
                      showDiscountPanel && styles.discountToggleChipTextActive,
                    ]}
                    maxFontSizeMultiplier={1.08}
                  >
                    {showDiscountPanel
                      ? parsedDiscountAmount > 0
                        ? `🎁 已折 $${parsedDiscountAmount.toLocaleString()} ▴`
                        : '🎁 收起折抵 ▴'
                      : '🎁 點數折抵'}
                  </Text>
                </TouchableOpacity>
              )}

              {mode === 'transfer' && transferTargetType === 'account' && (
                <TouchableOpacity
                  style={[
                    styles.feeToggleChip,
                    (showTransferFeePanel || parsedTransferFeeAmount > 0) && styles.feeToggleChipActive,
                  ]}
                  onPress={() => setShowTransferFeePanel(prev => !prev)}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.feeToggleChipText,
                      (showTransferFeePanel || parsedTransferFeeAmount > 0) && styles.feeToggleChipTextActive,
                    ]}
                    maxFontSizeMultiplier={1.08}
                  >
                    {showTransferFeePanel
                      ? parsedTransferFeeAmount > 0
                        ? `🏦 手續費 $${parsedTransferFeeAmount.toLocaleString()} ▴`
                        : '🏦 收起手續費 ▴'
                      : parsedTransferFeeAmount > 0
                      ? `🏦 手續費 $${parsedTransferFeeAmount.toLocaleString()} ▾`
                      : '🏦 手續費'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* 快捷金額累加膠囊標籤 (左側 4 大面額、右側常駐清除) */}
            <View style={styles.quickAmountRowIntegrated}>
              <View style={styles.quickAmountGroupLeft}>
                {[100, 200, 500, 1000].map(val => (
                  <TouchableOpacity
                    key={val}
                    style={styles.quickAmountChip}
                    onPress={() => handleQuickAddAmount(val)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.quickAmountChipText} maxFontSizeMultiplier={1.08}>+{val.toLocaleString()}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity
                style={[
                  styles.quickAmountClearBtnRight,
                  (!amount || amount === '0') && styles.quickAmountClearBtnDisabled,
                ]}
                onPress={() => setAmount('')}
                activeOpacity={amount && amount !== '0' ? 0.7 : 1}
              >
                <Text
                  style={[
                    styles.quickAmountClearTextRight,
                    (!amount || amount === '0') && styles.quickAmountClearTextDisabled,
                  ]}
                  maxFontSizeMultiplier={1.08}
                >
                  清除
                </Text>
              </TouchableOpacity>
            </View>

            {/* 🎁 點數 / 回饋折抵面板（算在原先支出的一環，不額外產生第 2 筆交易） */}
            {mode === 'expense' && showDiscountPanel && (
              <View
                style={styles.discountPanelBox}
                onLayout={(e) => setDiscountSectionY(e.nativeEvent.layout.y)}
              >
                <View style={styles.discountModeSwitchRow}>
                  <TouchableOpacity
                    style={[
                      styles.discountModeBtn,
                      discountCalcMode === 'subtract' && styles.discountModeBtnActive,
                    ]}
                    onPress={() => setDiscountCalcMode('subtract')}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.discountModeBtnText,
                        discountCalcMode === 'subtract' && styles.discountModeBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      🧮 上方填原價 (自動扣減算實付)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.discountModeBtn,
                      discountCalcMode === 'already_net' && styles.discountModeBtnActive,
                    ]}
                    onPress={() => setDiscountCalcMode('already_net')}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.discountModeBtnText,
                        discountCalcMode === 'already_net' && styles.discountModeBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      ✅ 上方已填實付 (僅標記折抵)
                    </Text>
                  </TouchableOpacity>
                </View>

                <HorizontalScrollView
                  showScrollHints
                  scrollHintBgColor={isDark ? colors.background.modal : '#F0FDF4'}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.discountLabelScroll}
                >
                  {smartDiscountLabels.map(lbl => {
                    const active = discountLabel === lbl;
                    return (
                      <TouchableOpacity
                        key={lbl}
                        style={[styles.discountLabelChip, active && styles.discountLabelChipActive]}
                        onPress={() => {
                          setDiscountLabel(lbl);
                          setDiscountLabelTouched(true);
                        }}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[
                            styles.discountLabelChipText,
                            active && styles.discountLabelChipTextActive,
                          ]}
                          maxFontSizeMultiplier={1.08}
                        >
                          {active ? `✓ ${lbl}` : lbl}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </HorizontalScrollView>

                <View style={styles.discountInputRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.discountFieldLabel} maxFontSizeMultiplier={1.08}>
                      折抵名稱 (自訂常輸會自動記憶為快捷膠囊)
                    </Text>
                    <TextInput
                      style={styles.discountTextInput}
                      value={discountLabel}
                      onChangeText={val => {
                        setDiscountLabel(val);
                        setDiscountLabelTouched(true);
                      }}
                      onFocus={() => scrollToInput(discountSectionY + 45, 210)}
                      placeholder="例如：LINE Points、mo幣"
                      placeholderTextColor="#94A3B8"
                      maxFontSizeMultiplier={1.08}
                    />
                  </View>

                  <View style={{ width: 120 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                      <Text style={[styles.discountFieldLabel, { marginBottom: 0 }]} maxFontSizeMultiplier={1.08}>
                        折抵金額 (NT$)
                      </Text>
                      {keyboardOffset > 0 && (
                        <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Text style={styles.dismissKeyboardText} maxFontSizeMultiplier={1.08}>收起 ▾</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <TextInput
                      style={[styles.discountTextInput, styles.discountAmountInput]}
                      value={discountAmount}
                      onChangeText={setDiscountAmount}
                      onFocus={() => scrollToInput(discountSectionY + 45, 210)}
                      keyboardType="numeric"
                      placeholder="例如 30"
                      placeholderTextColor="#94A3B8"
                      maxFontSizeMultiplier={1.08}
                    />
                  </View>
                </View>

                {parsedDiscountAmount > 0 && (
                  <View style={styles.discountPreviewBanner}>
                    <Text style={styles.discountPreviewText} maxFontSizeMultiplier={1.08}>
                      {previewActualAmount === 0
                        ? '🎉 全額點數折抵！實際入帳支出：'
                        : '💡 實際入帳支出：'}
                      <Text style={styles.discountPreviewHighlight}>
                        {' '}NT$ {previewActualAmount.toLocaleString()}{' '}
                      </Text>
                      （原價 ${previewOriginalAmount.toLocaleString()} － 🎁 {discountLabel || '點數'} 折抵 ${parsedDiscountAmount.toLocaleString()}）
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* 🏦 轉帳手續費展開面板（比照點數折抵位置，平時收合、點選展開單行輸入＋快捷膠囊） */}
            {mode === 'transfer' && transferTargetType === 'account' && showTransferFeePanel && (
              <View
                style={styles.transferFeePanelBox}
                onLayout={(e) => setTransferFeeSectionY(e.nativeEvent.layout.y)}
              >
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
                    {parsedTransferFeeAmount > 0 && (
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
                      const isFeeActive = parsedTransferFeeAmount === Number(opt.fee);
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
              </View>
            )}

            {/* 模式切換：轉帳模式 (轉給家人 vs 帳戶互轉) VS 一般收支表單 */}
            {(mode === 'transfer' || (mode as string) === 'allowance') ? (
              (transferTargetType === 'member' || (mode as string) === 'allowance') ? (
              <>
                {/* 🌟 核心革新：零用錢模式切換 (精簡按鈕 + 單行超緊湊提示，省下 80px) */}
                <View style={styles.allowanceModeSelectorCompact}>
                  <TouchableOpacity
                    style={[
                      styles.allowanceModeBtnCompact,
                      allowanceMode === 'transfer' && styles.allowanceModeBtnCompactActive,
                    ]}
                    onPress={() => setAllowanceMode('transfer')}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.allowanceModeBtnTextCompact,
                        allowanceMode === 'transfer' && styles.allowanceModeBtnTextCompactActive,
                      ]}
                      maxFontSizeMultiplier={1.12}
                    >
                      ⭐️ 內部調撥 (推薦)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.allowanceModeBtnCompact,
                      allowanceMode === 'expense_income' && styles.allowanceModeBtnCompactActive,
                    ]}
                    onPress={() => setAllowanceMode('expense_income')}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.allowanceModeBtnTextCompact,
                        allowanceMode === 'expense_income' && styles.allowanceModeBtnTextCompactActive,
                      ]}
                      maxFontSizeMultiplier={1.12}
                    >
                      雙向收支記帳
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* 單行柔和提示字 (取代原本 90px 大橫幅) */}
                <View style={styles.allowanceCompactTip}>
                  <Text style={styles.allowanceCompactTipText} maxFontSizeMultiplier={1.08}>
                    {allowanceMode === 'transfer'
                      ? '💡 內部調撥：保留錢包餘額，等孩子日後自己記帳花費時才算入家庭支出。'
                      : '💡 雙向記帳：自動為家長記支出、孩子記零用錢收入，直接認列為本期育兒開銷。'}
                  </Text>
                </View>

                {/* 🌟 核心亮點 1：出資家長與受款成員雙行卡片 */}
                <View style={styles.allowanceMembersCard}>
                  {/* 出資家長列 */}
                  <View style={styles.transferFlowRow}>
                    <Text style={[styles.transferFlowLabel, styles.transferFlowLabelPurple]} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                      出資家長
                    </Text>
                    <HorizontalScrollView
                      style={styles.payerMethodScroll}
                      showScrollHints
                      scrollHintBgColor={colors.background.cardSubtle}
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.transferFlowScroll}
                      keyboardShouldPersistTaps="handled"
                    >
                      {members.map(member => {
                        const isSelected = effectiveAllowancePayer === member.id;
                        const isMe = member.id === currentUser.id || (!!currentUser.display_name && currentUser.display_name === member.display_name);
                        return (
                          <TouchableOpacity
                            key={member.id}
                            style={[
                              styles.payerChipCompact,
                              isSelected && styles.payerChipCompactAllowanceActive,
                            ]}
                            onPress={() => {
                              setHasUserManuallySelectedPayer(true);
                              setAllowancePayerId(member.id);
                              setPaidBy(member.id);
                              if (allowanceRecipientId === member.id) {
                                const other = members.find(m => m.id !== member.id);
                                if (other) setAllowanceRecipientId(other.id);
                              }
                            }}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.payerAvatarCompact}>{member.avatar_url}</Text>
                            <Text
                              style={[styles.payerNameCompact, isSelected && styles.payerNameCompactAllowanceActive]}
                              maxFontSizeMultiplier={1.15}
                            >
                              {member.display_name}{isMe ? ' (我)' : ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </HorizontalScrollView>
                  </View>

                  {/* 撥款指示線 */}
                  <View style={styles.transferFlowDivider}>
                    <View style={styles.transferFlowDividerLine} />
                    <View style={styles.transferFlowDividerArrowBadge}>
                      <Text style={styles.transferFlowDividerArrowText} maxFontSizeMultiplier={1.08}>
                        ⇣ 撥款入帳
                      </Text>
                    </View>
                  </View>

                  {/* 受款成員列 */}
                  <View style={styles.transferFlowRow}>
                    <Text style={[styles.transferFlowLabel, styles.transferFlowLabelGreen]} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                      受款成員
                    </Text>
                    <HorizontalScrollView
                      style={styles.payerMethodScroll}
                      showScrollHints
                      scrollHintBgColor={colors.background.cardSubtle}
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.transferFlowScroll}
                      keyboardShouldPersistTaps="handled"
                    >
                      {members.filter(m => m.id !== effectiveAllowancePayer).map(member => {
                        const isSelected = allowanceRecipientId === member.id;
                        return (
                          <TouchableOpacity
                            key={member.id}
                            style={[
                              styles.payerChipCompact,
                              isSelected && styles.recipientChipCompactActive,
                            ]}
                            onPress={() => setAllowanceRecipientId(member.id)}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.payerAvatarCompact}>{member.avatar_url}</Text>
                            <Text
                              style={[styles.payerNameCompact, isSelected && styles.recipientNameCompactActive]}
                              maxFontSizeMultiplier={1.15}
                            >
                              {member.display_name}
                            </Text>
                            {isSelected && (
                              <View style={styles.recipientBadgeCompact}>
                                <Text style={styles.recipientBadgeCompactText} maxFontSizeMultiplier={1.08}>入帳</Text>
                              </View>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </HorizontalScrollView>
                  </View>
                </View>

                {/* 🌟 核心亮點 2：出資方式單行化 */}
                <View style={styles.payerMethodInlineRow}>
                  <Text style={styles.payerMethodLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>出資方式</Text>
                  <HorizontalScrollView
                    style={styles.payerMethodScroll}
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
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
                          style={[
                            styles.methodChipCompact,
                            { borderLeftWidth: 3.5, borderLeftColor: accentColor },
                            isSelected && {
                              borderColor: accentColor,
                              borderLeftColor: accentColor,
                              backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                            },
                          ]}
                          onPress={() => handleMethodChange(opt.id as any)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.methodChipCompactIcon}>{opt.icon}</Text>
                          <Text
                            style={[
                              styles.methodChipCompactText,
                              isSelected && { color: accentColor, fontWeight: '700' },
                            ]}
                            maxFontSizeMultiplier={1.15}
                          >
                            {opt.name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>

                {/* 子層：信用卡列表 */}
                {supportsCreditCard && creditCards.length > 0 && (
                  <View style={styles.subCardContainer}>
                    <Text style={styles.subCardLabel} maxFontSizeMultiplier={1.15}>
                      💳 選擇扣款卡片 (對帳核算使用){inAdminMode ? ' · 👑 管理員模式(全體卡片)' : ''}：
                    </Text>
                    <HorizontalScrollView showScrollHints scrollHintBgColor={colors.background.cardSubtle} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardScroll}>
                      {creditCards.map(card => {
                        const isCardSelected = selectedAccountId === card.id;
                        const accentColor = resolveCardAccentColor(card.color, isDark, '#1E40AF', '#60A5FA');
                        return (
                          <TouchableOpacity
                            key={card.id}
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
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </HorizontalScrollView>
                  </View>
                )}
                {supportsCreditCard && creditCards.length === 0 && paymentMethod === 'credit_card' && (
                  <View
                    style={[
                      styles.subCardContainer,
                      {
                        paddingVertical: 10,
                        paddingHorizontal: 12,
                        backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
                        borderRadius: 10,
                        marginVertical: 6,
                        borderWidth: 1,
                        borderColor: isDark ? colors.border.default : '#E5E7EB',
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 12, color: isDark ? colors.text.muted : '#6B7280', lineHeight: 18 }} maxFontSizeMultiplier={1.15}>
                      💳 目前尚未綁定屬於您的信用卡。{!inAdminMode && '（如需選用其他成員卡片，可至「家庭設定」啟用管理員模式）'}
                    </Text>
                  </View>
                )}

                {/* 子層：當選擇銀行轉帳時，展開銀行帳戶列表 */}
                {isBankTransfer && bankAccounts.length > 0 && (
                  <View style={styles.subCardContainer}>
                    <Text style={styles.subCardLabel} maxFontSizeMultiplier={1.15}>
                      🏦 選擇入帳銀行帳戶 (選填){inAdminMode ? ' · 👑 管理員模式(全體帳戶)' : ''}：
                    </Text>
                    <HorizontalScrollView showScrollHints scrollHintBgColor={colors.background.cardSubtle} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardScroll}>
                      {bankAccounts.map(account => {
                        const isAccountSelected = selectedAccountId === account.id;
                        const cardholder = getMemberById(account.user_id);
                        const accentColor = resolveCardAccentColor(account.color, isDark, '#8B5CF6', '#C4B5FD');
                        return (
                          <TouchableOpacity
                            key={account.id}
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
                                {cardholder ? cardholder.display_name : '全家通用'}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </HorizontalScrollView>
                  </View>
                )}
                {isBankTransfer && bankAccounts.length === 0 && (
                  <View
                    style={[
                      styles.subCardContainer,
                      {
                        paddingVertical: 10,
                        paddingHorizontal: 12,
                        backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
                        borderRadius: 10,
                        marginVertical: 6,
                        borderWidth: 1,
                        borderColor: isDark ? colors.border.default : '#E5E7EB',
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 12, color: isDark ? colors.text.muted : '#6B7280', lineHeight: 18 }} maxFontSizeMultiplier={1.15}>
                      🏦 目前尚未綁定屬於您的銀行帳戶。{!inAdminMode && '（如需選用其他成員帳戶，可至「家庭設定」啟用管理員模式）'}
                    </Text>
                  </View>
                )}

                {/* 🌟 核心亮點 3：雙向分類配對卡片 (僅在雙向記帳模式時顯示) */}
                {allowanceMode === 'expense_income' && (
                  <View style={styles.allowanceCatSection}>
                    <View style={styles.sectionLabelRow}>
                      <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>雙向記帳分類</Text>
                      <Text style={styles.dateHintText} maxFontSizeMultiplier={1.15}>(系統自動配對)</Text>
                    </View>
                    <View style={styles.allowanceCatFlow}>
                      <View style={styles.allowanceCatBox}>
                        <Text style={styles.allowanceCatBoxTitle} maxFontSizeMultiplier={1.08}>出資支出分類</Text>
                        <Text style={styles.allowanceCatBoxVal} maxFontSizeMultiplier={1.15}>
                          {getCategoryById(allowanceExpenseCatId)?.icon || '👶'} {getCategoryById(allowanceExpenseCatId)?.name || '育兒教育'}
                        </Text>
                      </View>
                      <Text style={styles.allowanceCatArrow}>➔</Text>
                      <View style={[styles.allowanceCatBox, styles.allowanceCatBoxIncome]}>
                        <Text style={[styles.allowanceCatBoxTitle, { color: '#059669' }]} maxFontSizeMultiplier={1.08}>小孩收入分類</Text>
                        <Text style={[styles.allowanceCatBoxVal, { color: '#047857' }]} maxFontSizeMultiplier={1.15}>
                          💵 零用錢
                        </Text>
                      </View>
                    </View>
                  </View>
                )}

                {/* 🌟 核心亮點 4：發放日期單行化 */}
                <View style={styles.dateInlineContainer}>
                  <Text style={styles.dateInlineLabel} maxFontSizeMultiplier={1.12}>發放日期</Text>
                  <HorizontalScrollView
                    style={styles.payerMethodScroll}
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.dateInlineScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    <TouchableOpacity
                      style={[styles.dateChip, isToday && styles.dateChipActiveAllowance]}
                      onPress={() => setSelectedDate(today)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.dateChipText, isToday && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                        今天 ({today.getMonth() + 1}/{today.getDate()})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.dateChip, isYesterday && styles.dateChipActiveAllowance]}
                      onPress={() => setSelectedDate(yesterday)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.dateChipText, isYesterday && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                        昨天 ({yesterday.getMonth() + 1}/{yesterday.getDate()})
                      </Text>
                    </TouchableOpacity>

                    {isCustomDate && (
                      <TouchableOpacity
                        style={[styles.dateChip, styles.dateChipActiveAllowance, styles.dateChipCustom]}
                        onPress={() => setDatePickerVisible(true)}
                        activeOpacity={0.7}
                      >
                        <Text style={[styles.dateChipText, styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                          🗓️ {selectedDate.getMonth() + 1}/{selectedDate.getDate()} (自訂)
                        </Text>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={[styles.dateMoreBtn, isCustomDate && styles.dateMoreBtnSelected]}
                      onPress={() => setDatePickerVisible(true)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.dateMoreBtnText, isCustomDate && styles.dateMoreBtnTextSelected]} maxFontSizeMultiplier={1.15}>
                        {isCustomDate ? '✏️ 改選' : '🗓️ 更多...'}
                      </Text>
                    </TouchableOpacity>
                  </HorizontalScrollView>
                </View>

                {/* 🌟 核心亮點 5：事由備註整合卡片 (輸入框上方、6 個常用快選標籤於下方) */}
                <View style={styles.allowanceNoteCard} onLayout={(e) => setAllowanceNoteSectionY(e.nativeEvent.layout.y)}>
                  <View style={styles.storeInputInner}>
                    <Text style={styles.storeInputIcon}>🎁</Text>
                    <TextInput
                      style={styles.storeTextInput}
                      placeholder="發放事由（例如：每週零用錢、考試進步獎勵）"
                      placeholderTextColor="#9CA3AF"
                      value={note}
                      onChangeText={setNote}
                      onFocus={() => scrollToInput(allowanceNoteSectionY, 300)}
                      maxFontSizeMultiplier={1.15}
                      underlineColorAndroid="transparent"
                    />
                    {!!note && (
                      <TouchableOpacity
                        style={styles.storeClearBtn}
                        onPress={() => setNote('')}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={styles.storeClearBtnText}>✕</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <HorizontalScrollView
                    showScrollHints
                    scrollHintBgColor={colors.background.cardSubtle}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.quickTagsScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    {['每週零用錢', '做家事獎勵', '段考進步', '生日紅包', '好表現獎勵', '伙食津貼'].map(tag => {
                      const isTagActive = note === tag;
                      return (
                        <TouchableOpacity
                          key={tag}
                          style={[styles.quickStoreChip, isTagActive && styles.quickStoreChipActiveAllowance]}
                          onPress={() => setNote(isTagActive ? '' : tag)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.quickStoreChipText, isTagActive && styles.quickStoreChipTextActiveAllowance]}
                            maxFontSizeMultiplier={1.08}
                          >
                            {tag}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>
              </>
            ) : (
              <>
                {/* 🌟 核心亮點 1：資金流向雙行卡片 */}
                <View style={styles.transferFlowCard}>
                  {/* 轉出扣款列 */}
                  <View style={styles.transferFlowRow}>
                    <Text style={[styles.transferFlowLabel, styles.transferFlowLabelBlue]} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                      轉出扣款
                    </Text>
                    <HorizontalScrollView
                      style={styles.payerMethodScroll}
                      showScrollHints
                      scrollHintBgColor={colors.background.cardSubtle}
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.transferFlowScroll}
                      keyboardShouldPersistTaps="handled"
                    >
                      {orderedTransferAccounts.filter(a => a.type === 'bank' || a.type === 'cash' || a.type === 'stored_value').map(account => {
                        const isSelected = transferFromAccountId === account.id;
                        const icon = account.type === 'bank' ? '🏦' : account.type === 'cash' ? '💵' : (account.icon || '🚌');
                        const defaultLight = account.type === 'bank' ? '#8B5CF6' : account.type === 'cash' ? '#10B981' : '#0284C7';
                        const defaultDark = account.type === 'bank' ? '#C4B5FD' : account.type === 'cash' ? '#34D399' : '#38BDF8';
                        const accentColor = resolveCardAccentColor(account.color, isDark, defaultLight, defaultDark);
                        return (
                          <TouchableOpacity
                            key={account.id}
                            style={[
                              styles.transferFlowChip,
                              { borderLeftWidth: 4, borderLeftColor: accentColor },
                              isSelected && {
                                borderWidth: 1.5,
                                borderLeftWidth: 4,
                                borderColor: accentColor,
                                borderLeftColor: accentColor,
                                backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                              },
                            ]}
                            onPress={() => {
                              setTransferFromAccountId(account.id);
                              if (transferToAccountId === account.id) {
                                const other = orderedTransferAccounts.find(a => a.id !== account.id);
                                if (other) setTransferToAccountId(other.id);
                              }
                            }}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.transferFlowChipIcon}>{icon}</Text>
                            <View style={styles.transferFlowChipInfo}>
                              <Text
                                style={[
                                  styles.transferFlowChipTitle,
                                  isSelected && { color: accentColor, fontWeight: '700' },
                                ]}
                                numberOfLines={1}
                                maxFontSizeMultiplier={1.15}
                              >
                                {isSelected ? '✓ ' : ''}{account.name}
                              </Text>
                              <Text style={styles.transferFlowChipSub} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                                餘額: NT$ {Number(account.balance || 0).toLocaleString()}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </HorizontalScrollView>
                  </View>

                  {/* 流向指示線與箭頭 */}
                  <View style={styles.transferFlowDivider}>
                    <View style={styles.transferFlowDividerLine} />
                    <View style={styles.transferFlowDividerArrowBadge}>
                      <Text style={styles.transferFlowDividerArrowText} maxFontSizeMultiplier={1.08}>⇣ 流入目標</Text>
                    </View>
                  </View>

                  {/* 轉入去向列 */}
                  <View style={styles.transferFlowRow}>
                    <Text style={[styles.transferFlowLabel, styles.transferFlowLabelGreen]} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                      轉入去向
                    </Text>
                    <HorizontalScrollView
                      style={styles.payerMethodScroll}
                      showScrollHints
                      scrollHintBgColor={colors.background.cardSubtle}
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.transferFlowScroll}
                      keyboardShouldPersistTaps="handled"
                    >
                      {orderedTransferAccounts.filter(a => a.id !== transferFromAccountId).map(account => {
                        const isSelected = transferToAccountId === account.id;
                        const isCard = account.type === 'credit_card';
                        const icon = account.type === 'bank' ? '🏦' : account.type === 'cash' ? '💵' : isCard ? '💳' : (account.icon || '🚌');
                        const defaultLight = isCard ? '#1E40AF' : account.type === 'bank' ? '#8B5CF6' : account.type === 'cash' ? '#10B981' : '#0284C7';
                        const defaultDark = isCard ? '#60A5FA' : account.type === 'bank' ? '#C4B5FD' : account.type === 'cash' ? '#34D399' : '#38BDF8';
                        const accentColor = resolveCardAccentColor(account.color, isDark, defaultLight, defaultDark);
                        return (
                          <TouchableOpacity
                            key={account.id}
                            style={[
                              styles.transferFlowChip,
                              { borderLeftWidth: 4, borderLeftColor: accentColor },
                              isSelected && {
                                borderWidth: 1.5,
                                borderLeftWidth: 4,
                                borderColor: accentColor,
                                borderLeftColor: accentColor,
                                backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                              },
                            ]}
                            onPress={() => setTransferToAccountId(account.id)}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.transferFlowChipIcon}>{icon}</Text>
                            <View style={styles.transferFlowChipInfo}>
                              <Text
                                style={[
                                  styles.transferFlowChipTitle,
                                  isSelected && { color: accentColor, fontWeight: '700' },
                                ]}
                                numberOfLines={1}
                                maxFontSizeMultiplier={1.15}
                              >
                                {isSelected ? '✓ ' : ''}{account.name}{isCard ? ' (繳卡費)' : ''}
                              </Text>
                              <Text style={styles.transferFlowChipSub} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                                {isCard ? '折抵未核銷卡債' : `餘額: NT$ ${Number(account.balance || 0).toLocaleString()}`}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </HorizontalScrollView>
                  </View>
                </View>

                {/* 🌟 核心亮點 2：轉帳日期單行化 */}
                <View style={styles.dateInlineContainer}>
                  <Text style={styles.dateInlineLabel} maxFontSizeMultiplier={1.12}>轉帳日期</Text>
                  <HorizontalScrollView
                    style={styles.payerMethodScroll}
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.dateInlineScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    <TouchableOpacity
                      style={[styles.dateChip, isToday && styles.dateChipActiveTransfer]}
                      onPress={() => setSelectedDate(today)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.dateChipText, isToday && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                        今天 ({today.getMonth() + 1}/{today.getDate()})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.dateChip, isYesterday && styles.dateChipActiveTransfer]}
                      onPress={() => setSelectedDate(yesterday)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.dateChipText, isYesterday && styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                        昨天 ({yesterday.getMonth() + 1}/{yesterday.getDate()})
                      </Text>
                    </TouchableOpacity>

                    {isCustomDate && (
                      <TouchableOpacity
                        style={[styles.dateChip, styles.dateChipActiveTransfer, styles.dateChipCustom]}
                        onPress={() => setDatePickerVisible(true)}
                        activeOpacity={0.7}
                      >
                        <Text style={[styles.dateChipText, styles.dateChipTextActive]} maxFontSizeMultiplier={1.15}>
                          🗓️ {selectedDate.getMonth() + 1}/{selectedDate.getDate()} (自訂)
                        </Text>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={[styles.dateMoreBtn, isCustomDate && styles.dateMoreBtnSelected]}
                      onPress={() => setDatePickerVisible(true)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.dateMoreBtnText, isCustomDate && styles.dateMoreBtnTextSelected]} maxFontSizeMultiplier={1.15}>
                        {isCustomDate ? '✏️ 改選' : '🗓️ 更多...'}
                      </Text>
                    </TouchableOpacity>
                  </HorizontalScrollView>
                </View>

                {/* 🌟 核心亮點 3：經手成員單行化 */}
                <View style={styles.payerMethodInlineRow}>
                  <Text style={styles.payerMethodLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>經手成員</Text>
                  <HorizontalScrollView
                    style={styles.payerMethodScroll}
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.payerMethodChipsScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    {members.map(member => {
                      const isSelected = effectivePaidBy === member.id;
                      const isMe = member.id === currentUser.id || (!!currentUser.display_name && currentUser.display_name === member.display_name);
                      return (
                        <TouchableOpacity
                          key={member.id}
                          style={[styles.payerChipCompact, isSelected && styles.payerChipCompactTransferActive]}
                          onPress={() => handleSelectPayer(member.id)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.payerAvatarCompact}>{member.avatar_url}</Text>
                          <Text
                            style={[styles.payerNameCompact, isSelected && styles.payerNameCompactActive]}
                            maxFontSizeMultiplier={1.15}
                          >
                            {member.display_name}{isMe ? ' (我)' : ''}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>

                {/* 🌟 核心亮點 4：轉帳事由與備註卡片 (輸入框上方、5 個常用事由快選標籤於下方) */}
                <View style={styles.transferNoteCard} onLayout={(e) => setTransferNoteSectionY(e.nativeEvent.layout.y)}>
                  {/* 備註輸入框 */}
                  <View style={styles.storeInputInner}>
                    <Text style={styles.storeInputIcon}>⇄</Text>
                    <TextInput
                      style={styles.storeTextInput}
                      placeholder="轉帳事由 / 備註（例如：ATM 提款放皮夾、線上繳富邦卡費）"
                      placeholderTextColor="#9CA3AF"
                      value={note}
                      onChangeText={setNote}
                      onFocus={() => scrollToInput(transferNoteSectionY, 320)}
                      maxFontSizeMultiplier={1.15}
                      underlineColorAndroid="transparent"
                    />
                    {!!note && (
                      <TouchableOpacity
                        style={styles.storeClearBtn}
                        onPress={() => setNote('')}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={styles.storeClearBtnText}>✕</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {/* 常用轉帳事由快選標籤列（置於事由輸入框下方） */}
                  <HorizontalScrollView
                    showScrollHints
                    scrollHintBgColor={colors.background.cardSubtle}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.quickTagsScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    {['提款放皮夾', '繳納信用卡費', '銀行定存互轉', '儲值悠遊卡/一卡通', '生活備用金'].map(tag => {
                      const isTagActive = note === tag;
                      return (
                        <TouchableOpacity
                          key={tag}
                          style={[styles.quickStoreChip, isTagActive && styles.quickStoreChipActiveTransfer]}
                          onPress={() => setNote(isTagActive ? '' : tag)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.quickStoreChipText, isTagActive && styles.quickStoreChipTextActiveTransfer]}
                            maxFontSizeMultiplier={1.08}
                          >
                            {tag}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>
                </View>
              </>
            )) : (
              <>
                {/* 💡 掃描／輸入紙本發票後，事前偵測 ±7 天同金額無發票舊帳並支援一鍵補齊 */}
                {mode === 'expense' && activeBackfillCandidate && (() => {
                  const activeTx = activeBackfillCandidate.transaction;
                  const activePayer = getMemberById(activeTx.paid_by) || currentUser;
                  const canBackfillActive =
                    !currentLedger?.is_read_only &&
                    canModifyTransactionInCurrentMode(activeTx, currentUser, inAdminMode, activePayer);
                  const activeSellerName = (scannedInvoiceMeta?.sellerName || merchant || '').trim();
                  const activeSellerTaxId = scannedInvoiceMeta?.sellerTaxId || invoiceSellerTaxId;
                  const cleanedIssuer = activeSellerName
                    ? cleanBusinessName(activeSellerName, activeSellerTaxId) || activeSellerName
                    : '';
                  const showDiffIssuerHint = !!(
                    activeTx.merchant?.trim() &&
                    cleanedIssuer &&
                    !areInvoiceMerchantsEquivalent(activeTx.merchant, cleanedIssuer, activeSellerTaxId)
                  );

                  return (
                    <View style={styles.paperBackfillCard}>
                      <View style={styles.paperBackfillHeader}>
                        <Text style={styles.paperBackfillTitle} maxFontSizeMultiplier={1.12}>
                          💡 發現疑似已記過的同金額舊帳
                        </Text>
                        <View style={styles.paperBackfillBadge}>
                          <Text style={styles.paperBackfillBadgeText} maxFontSizeMultiplier={1.05}>
                            {backfillCandidates.length > 1
                              ? `${backfillCandidates.length} 筆候選`
                              : activeBackfillCandidate.isSameDay
                              ? '同日消費'
                              : `相差 ${activeBackfillCandidate.diffDays} 天`}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.paperBackfillCandidateList}>
                        {backfillCandidates.map(cand => {
                          const cTx = cand.transaction;
                          const isSelected = cTx.id === activeTx.id;
                          const cPayer = getMemberById(cTx.paid_by) || currentUser;
                          const cDate = extractLocalYmdFromIso(cTx.transacted_at);
                          const cAcc = cTx.account_id
                            ? paymentAccounts.find(a => a.id === cTx.account_id)
                            : undefined;
                          const cPay = formatPaymentLabel(cTx.payment_method, cAcc, paymentMethods);
                          return (
                            <TouchableOpacity
                              key={cTx.id}
                              style={[
                                styles.paperBackfillCandidateItem,
                                isSelected && styles.paperBackfillCandidateItemActive,
                              ]}
                              onPress={() => setSelectedBackfillTxId(cTx.id)}
                              activeOpacity={0.75}
                            >
                              <View style={styles.paperBackfillCandidateTopRow}>
                                <Text
                                  style={[
                                    styles.paperBackfillCandidateMerchant,
                                    isSelected && styles.paperBackfillCandidateMerchantActive,
                                  ]}
                                  maxFontSizeMultiplier={1.12}
                                >
                                  {isSelected ? '✓ ' : ''}
                                  {cTx.merchant?.trim() || '未填店家'}
                                </Text>
                                <Text style={styles.paperBackfillCandidateAmt} maxFontSizeMultiplier={1.12}>
                                  -NT$ {Number(cTx.amount).toLocaleString()}
                                </Text>
                              </View>
                              <Text style={styles.paperBackfillCandidateMeta} maxFontSizeMultiplier={1.08}>
                                {cDate} · {cPay.icon} {cPay.shortText} · {cPayer.avatar_url || ''} {cPayer.display_name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      {showDiffIssuerHint && (
                        <Text style={styles.paperBackfillIssuerHint} maxFontSizeMultiplier={1.08}>
                          將保留原店名「{activeTx.merchant?.trim()}」，並於備註附記（{cleanedIssuer}）與商品明細
                        </Text>
                      )}

                      {!canBackfillActive && (
                        <Text style={styles.paperBackfillLockHint} maxFontSizeMultiplier={1.08}>
                          🔒 此筆為「{activePayer.display_name}」的記帳，日常模式下不可代改；請切換管理員模式或請對方操作補齊。
                        </Text>
                      )}

                      <View style={styles.paperBackfillActionsRow}>
                        {canBackfillActive && (
                          <TouchableOpacity
                            style={[
                              styles.paperBackfillPrimaryBtn,
                              isBackfillingOldTx && styles.paperBackfillBtnDisabled,
                            ]}
                            onPress={() => executeBackfillExistingTransaction(activeTx)}
                            disabled={isBackfillingOldTx}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.paperBackfillPrimaryBtnText} maxFontSizeMultiplier={1.08}>
                              {isBackfillingOldTx ? '補齊中...' : '🔗 補齊這筆舊帳'}
                            </Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.paperBackfillSecondaryBtn}
                          onPress={() => setDismissedBackfillKey(currentBackfillKey)}
                          activeOpacity={0.75}
                        >
                          <Text style={styles.paperBackfillSecondaryBtnText} maxFontSizeMultiplier={1.08}>
                            {canBackfillActive ? '忽略，照常新增' : '知道了，照常新增'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })()}

                {/* 分類選擇 (實測膠囊寬度動態控制在 2 行以內 ＋ 更多抽屜) */}
                <TwoRowCategoryGrid
                  categories={availableCategories}
                  selectedCategoryId={selectedCategoryId}
                  onSelectCategory={setSelectedCategoryId}
                  onPressMore={() => setIsCategoryDrawerOpen(true)}
                  gap={6}
                  chipPaddingHorizontal={8}
                  maxFontSizeMultiplier={1.15}
                  gridStyle={styles.categoryGrid}
                  chipStyle={styles.categoryChip}
                  getSelectedChipStyle={cat => ({
                    backgroundColor: `${cat.color}25`,
                    borderColor: cat.color,
                  })}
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
                      {hasMore && (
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
                        const isSelected = effectivePaidBy === member.id;
                        const isMe = member.id === currentUser.id || (!!currentUser.display_name && currentUser.display_name === member.display_name);
                        return (
                          <TouchableOpacity
                            key={member.id}
                            style={[styles.payerChipCompact, isSelected && styles.payerChipCompactActive]}
                            onPress={() => handleSelectPayer(member.id)}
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
                            style={[
                              styles.methodChipCompact,
                              { borderLeftWidth: 3.5, borderLeftColor: accentColor },
                              isSelected && {
                                borderColor: accentColor,
                                borderLeftColor: accentColor,
                                backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                              },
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
                    <View
                      style={[
                        styles.subCardContainer,
                        {
                          paddingVertical: 10,
                          paddingHorizontal: 12,
                          backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
                          borderRadius: 10,
                          marginVertical: 6,
                          borderWidth: 1,
                          borderColor: isDark ? colors.border.default : '#E5E7EB',
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, color: isDark ? colors.text.muted : '#6B7280', lineHeight: 18 }} maxFontSizeMultiplier={1.15}>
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
                    <View
                      style={[
                        styles.subCardContainer,
                        {
                          paddingVertical: 10,
                          paddingHorizontal: 12,
                          backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
                          borderRadius: 10,
                          marginVertical: 6,
                          borderWidth: 1,
                          borderColor: isDark ? colors.border.default : '#E5E7EB',
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, color: isDark ? colors.text.muted : '#6B7280', lineHeight: 18 }} maxFontSizeMultiplier={1.15}>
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
                                  {cardholder ? cardholder.display_name : '全家通用'}
                                </Text>
                              </View>
                            </TouchableOpacity>
                          );
                        })}
                      </HorizontalScrollView>
                    </View>
                  )}
                  {isBankTransfer && bankAccounts.length === 0 && (
                    <View
                      style={[
                        styles.subCardContainer,
                        {
                          paddingVertical: 10,
                          paddingHorizontal: 12,
                          backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
                          borderRadius: 10,
                          marginVertical: 6,
                          borderWidth: 1,
                          borderColor: isDark ? colors.border.default : '#E5E7EB',
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, color: isDark ? colors.text.muted : '#6B7280', lineHeight: 18 }} maxFontSizeMultiplier={1.15}>
                        🏦 目前尚未綁定屬於您的銀行帳戶。{!inAdminMode && '（如需選用其他成員帳戶，可至「家庭設定」啟用管理員模式）'}
                      </Text>
                    </View>
                  )}
                </View>

                {/* 記帳日期快速選擇 (緊湊單行) */}
                <View style={styles.dateInlineContainer}>
                  <Text style={styles.dateInlineLabel} maxFontSizeMultiplier={1.12}>日期</Text>
                  <HorizontalScrollView
                    style={styles.payerMethodScroll}
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.dateInlineScroll}
                    keyboardShouldPersistTaps="handled"
                  >
                    <TouchableOpacity
                      style={[styles.dateChip, isToday && styles.dateChipActive]}
                      onPress={() => setSelectedDate(today)}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.dateChipText, isToday && styles.dateChipTextActive]}
                        maxFontSizeMultiplier={1.12}
                      >
                        今天 ({today.getMonth() + 1}/{today.getDate()})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.dateChip, isYesterday && styles.dateChipActive]}
                      onPress={() => setSelectedDate(yesterday)}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.dateChipText, isYesterday && styles.dateChipTextActive]}
                        maxFontSizeMultiplier={1.12}
                      >
                        昨天 ({yesterday.getMonth() + 1}/{yesterday.getDate()})
                      </Text>
                    </TouchableOpacity>

                    {/* 若選擇了更早的自訂日期，單獨顯示高亮 Chip */}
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
                          🗓️ {selectedDate.getMonth() + 1}/{selectedDate.getDate()}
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
                  </View>

                  {/* 第 1 行：店家輸入框（滿版） */}
                  <View style={styles.storeInputInner}>
                    <Text style={styles.storeInputIcon}>🏪</Text>
                    <TextInput
                      style={styles.storeTextInput}
                      placeholder="例如：麥當勞"
                      placeholderTextColor="#9CA3AF"
                      value={merchant}
                      onChangeText={setMerchant}
                      onFocus={() => scrollToInput(merchantSectionY, 350)}
                      returnKeyType="next"
                      maxFontSizeMultiplier={1.12}
                    />
                    {!!merchant && (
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
                  {suggestedMerchants.length > 0 && (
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
                                {item}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </HorizontalScrollView>
                    </View>
                  )}

                  {/* 第 2 行：備註輸入框（滿版＋多行自動展開） */}
                  <View onLayout={(e) => setNoteSectionY(e.nativeEvent.layout.y)}>
                    <View style={styles.noteInputInner}>
                      <Text style={styles.noteInputIcon}>📝</Text>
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
                      {!!note && (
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
                  {mode === 'expense' && (
                    <View style={styles.storeNoteToolbarRow}>
                      <TouchableOpacity
                        style={[
                          styles.invoiceToolbarBtn,
                          styles.invoiceToolbarBtnLeft,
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
                        >
                          {invoiceNumber ? `發票 ${invoiceNumber}` : '＋發票字軌'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.invoiceToolbarBtn, styles.invoiceToolbarBtnRight]}
                        onPress={() => {
                          scannerOpenedFromQuickLaunchRef.current = false;
                          setScannerModalVisible(true);
                        }}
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
                    <TouchableOpacity
                      style={styles.memoPhotoDeleteBtn}
                      onPress={clearReceiptAttachment}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.memoPhotoDeleteBtnText} maxFontSizeMultiplier={1.05}>✕ 移除</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* 🧾 展開之統一發票輸入與即時對獎區 (僅在支出模式且展開/有號碼時顯示) */}
                {mode === 'expense' && (isInvoiceExpanded || !!invoiceNumber) && (
                  <View onLayout={(e) => setInvoiceSectionY(e.nativeEvent.layout.y)} style={styles.invoiceInputContainer}>
                    <View style={styles.sectionLabelRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.sectionLabel} maxFontSizeMultiplier={1.15}>🧾 統一發票字軌與對獎</Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => {
                          if (invoiceNumber) {
                            setInvoiceNumber('');
                            setInvoiceRandomCode('');
                            setInvoiceSellerTaxId('');
                            setScannedInvoiceMeta(null);
                            setDismissedBackfillKey('');
                            setSelectedBackfillTxId('');
                          }
                          setIsInvoiceExpanded(false);
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.invoiceCloseText} maxFontSizeMultiplier={1.08}>
                          {invoiceNumber ? '✕ 清除發票' : '收起 ▴'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.invoiceInputRow}>
                      <TextInput
                        style={[styles.invoiceNumberInput, !!invoicePreview?.winning.isWon && styles.invoiceInputWon]}
                        placeholder="例如：AB-12345678"
                        placeholderTextColor="#9CA3AF"
                        value={invoiceNumber}
                        onChangeText={handleInvoiceInput}
                        autoCapitalize="characters"
                        maxLength={11}
                        onFocus={() => scrollToInput(invoiceSectionY, 450)}
                        returnKeyType="next"
                        maxFontSizeMultiplier={1.15}
                      />
                      <TextInput
                        style={styles.invoiceRandomCodeInput}
                        placeholder="隨機碼"
                        placeholderTextColor="#9CA3AF"
                        value={invoiceRandomCode}
                        onChangeText={setInvoiceRandomCode}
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
                      ]}>
                        <Text style={[
                          styles.invoiceStatusText,
                          invoicePreview.winning.isWon && styles.invoiceStatusTextWon,
                        ]} maxFontSizeMultiplier={1.08}>
                          {invoicePreview.winning.isDrawn
                            ? invoicePreview.winning.isWon
                              ? `🎉 中獎 NT$ ${invoicePreview.winning.prizeAmount.toLocaleString()} (${invoicePreview.winning.prizeName})`
                              : `未中獎 (${invoicePreview.periodLabel})`
                            : `🎯 歸屬 ${invoicePreview.periodLabel} (待開獎)`}
                        </Text>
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
                          已由【{(getMemberById(duplicateInvoiceTx.paid_by) || currentUser).display_name}】於 {duplicateInvoiceTx.transacted_at ? duplicateInvoiceTx.transacted_at.split('T')[0] : '歷史記錄'} 登記（{duplicateInvoiceTx.merchant || '消費'} NT$ {duplicateInvoiceTx.amount.toLocaleString()}），請確認避免重複記帳。
                        </Text>
                      </View>
                    )}
                  </View>
                )}
              </>
            )}
          </>
        )}

        {/* 儲存 / 一鍵撥款 / 轉帳 / 儲存記事按鈕 */}
        <TouchableOpacity
          style={[
            styles.submitBtn,
            (mode === 'expense' || type === 'expense') && styles.submitBtnExpense,
            (mode === 'income' || type === 'income') && styles.submitBtnIncome,
            mode === 'transfer' && (transferTargetType === 'member' ? styles.submitBtnAllowance : styles.submitBtnTransfer),
            (mode as string) === 'allowance' && styles.submitBtnAllowance,
            mode === 'memo' && styles.submitBtnMemo,
            (isSubmitting || isUploadingPhoto) && { opacity: 0.6 },
          ]}
          disabled={isSubmitting || isUploadingPhoto}
          onPress={handleSubmit}
        >
          <Text style={styles.submitBtnText} maxFontSizeMultiplier={1.15}>
            {isSubmitting || isUploadingPhoto
              ? (isUploadingPhoto ? '⏳ 上傳收據中...' : '⏳ 儲存中...')
              : mode === 'transfer'
              ? (transferTargetType === 'member' ? '🎁 確認轉發零用錢給家人' : '⇄ 確認轉帳 / 調撥 / 繳款')
              : (mode as string) === 'allowance'
              ? '🎁 確認轉發零用錢給家人'
              : mode === 'memo'
              ? '📌 儲存生活記事'
              : mode === 'expense' && parsedDiscountAmount > 0
              ? `儲存記帳 (實付 NT$ ${previewActualAmount.toLocaleString()} · 已折 $${parsedDiscountAmount.toLocaleString()})`
              : '儲存記帳'}
          </Text>
        </TouchableOpacity>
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
    selectedDate={selectedDate}
    onSelectDate={(newDate: Date) => setSelectedDate(newDate)}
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
    onClose={() => {
      scannerOpenedFromQuickLaunchRef.current = false;
      setScannerModalVisible(false);
    }}
    onHardwareBackClose={() => {
      const shouldExitFromQuickLaunch =
        scannerOpenedFromQuickLaunchRef.current && Boolean(onHardwareBackClose);
      scannerOpenedFromQuickLaunchRef.current = false;
      setScannerModalVisible(false);
      if (shouldExitFromQuickLaunch) {
        handleHardwareBackClose();
      }
    }}
    onScanSuccess={handleScanSuccess}
  />

  <ImageViewerModal
    visible={viewingPhotoModal}
    onClose={() => setViewingPhotoModal(false)}
    imageUrl={receiptPhotoUri}
    mimeType={receiptPhotoMimeType}
    fileName={receiptPhotoName}
    title={mode === 'memo' ? '記事附件憑證' : '消費收據 / 保固憑證'}
    onDelete={() => {
      clearReceiptAttachment();
      setViewingPhotoModal(false);
    }}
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

  <RestockPickerModal
    visible={isRestockPickerVisible}
    pendingItems={pendingRestockForCurrentMemo}
    onClose={() => setIsRestockPickerVisible(false)}
    onConfirm={(selected) => {
      const res = mergeRestockItemsIntoNote(note, selected);
      if (res.addedCount > 0) {
        setNote(res.updatedNote);
        setImportedRestockItems(prev => [...prev, ...selected]);
        setImportedRestockMemoIds(prev => Array.from(new Set([...prev, ...res.affectedMemoIds])));
      }
    }}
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
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: Platform.OS === 'ios' ? 32 : 16,
    maxHeight: '90%',
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    overflow: 'hidden',
    borderTopWidth: isDark ? 1 : 0,
    borderTopColor: isDark ? colors.border.default : 'transparent',
  },
  scrollArea: {
    width: '100%',
    flexShrink: 1,
  },
  scrollContent: {
    width: '100%',
    paddingBottom: 20,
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
  closeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  closeText: {
    fontSize: 16,
    color: colors.text.muted,
    fontWeight: 'bold',
  },
  typeSelector: {
    flexDirection: 'row',
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
    width: '100%',
  },
  typeBtn: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 7,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  typeBtnActiveExpense: {
    backgroundColor: '#EF4444',
  },
  typeBtnActiveIncome: {
    backgroundColor: '#10B981',
  },
  typeBtnActiveTransfer: {
    backgroundColor: '#0284C7',
  },
  typeBtnActiveAllowance: {
    backgroundColor: '#8B5CF6',
  },
  typeBtnActiveMemo: {
    backgroundColor: '#F59E0B',
  },
  typeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: isDark ? colors.text.secondary : '#6B7280',
  },
  typeBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  typeBtnTextActiveTransfer: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  typeBtnTextActiveAllowance: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  typeBtnTextActiveMemo: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  amountContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1.5,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    paddingVertical: 4,
    marginBottom: 12,
    width: '100%',
    minWidth: 0,
    minHeight: 48,
  },
  currencyPrefix: {
    fontSize: 18,
    fontWeight: '700',
    color: isDark ? colors.text.secondary : '#374151',
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    fontSize: 24,
    fontWeight: 'bold',
    color: colors.text.primary,
    padding: 0,
    paddingVertical: 0,
    height: 42,
    textAlignVertical: 'center',
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? colors.text.secondary : '#4B5563',
    marginBottom: 6,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
    width: '100%',
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F9FAFB',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
    maxWidth: '100%',
  },
  categoryChipIcon: {
    fontSize: 13,
    marginRight: 4,
  },
  categoryChipText: {
    fontSize: 12,
    color: isDark ? colors.text.primary : '#374151',
    fontWeight: '500',
  },
  payerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
    width: '100%',
  },
  payerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderWidth: 1,
    borderColor: 'transparent',
    maxWidth: '100%',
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
    color: isDark ? colors.text.secondary : '#4B5563',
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
    color: '#EA580C',
    fontWeight: '700',
    marginLeft: 6,
  },
  dateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
    width: '100%',
  },
  dateChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  dateChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  dateChipCustom: {
    backgroundColor: isDark ? 'rgba(249, 115, 22, 0.2)' : '#FFF7ED',
    borderColor: '#F97316',
  },
  dateChipText: {
    fontSize: 12,
    color: isDark ? colors.text.secondary : '#4B5563',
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
    color: isDark ? colors.text.secondary : '#4B5563',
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
  submitBtn: {
    backgroundColor: colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    shadowColor: colors.brand.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3,
  },
  submitBtnText: {
    color: colors.brand.onPrimary,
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
    color: isDark ? colors.text.secondary : '#4B5563',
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
    color: colors.text.muted,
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
  allowanceModeSelector: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 12,
    padding: 3,
    marginBottom: 10,
    gap: 4,
  },
  allowanceModeBtn: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  allowanceModeBtnActive: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  allowanceModeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? colors.text.secondary : '#64748B',
  },
  allowanceModeBtnTextActive: {
    color: isDark ? '#C4B5FD' : '#6D28D9',
    fontWeight: '700',
  },
  allowanceBanner: {
    flexDirection: 'row',
    backgroundColor: isDark ? 'rgba(109, 40, 217, 0.18)' : '#F5F3FF',
    borderColor: isDark ? 'rgba(109, 40, 217, 0.4)' : '#DDD6FE',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
    alignItems: 'center',
    gap: 10,
  },
  allowanceBannerIcon: {
    fontSize: 22,
  },
  allowanceBannerContent: {
    flex: 1,
  },
  allowanceBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#DDD6FE' : '#6D28D9',
    marginBottom: 2,
  },
  allowanceBannerDesc: {
    fontSize: 12,
    color: isDark ? '#C4B5FD' : '#5B21B6',
    lineHeight: 16,
  },
  quickAmountRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  quickAmountChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  quickAmountChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? colors.text.secondary : '#4B5563',
  },
  quickAmountClearChip: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.18)' : '#FEE2E2',
    borderColor: isDark ? 'rgba(248, 113, 113, 0.4)' : '#FCA5A5',
  },
  quickAmountClearText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  recipientChipActive: {
    borderColor: '#10B981',
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.25)' : '#ECFDF5',
  },
  recipientNameActive: {
    color: isDark ? '#6EE7B7' : '#065F46',
    fontWeight: '700',
  },
  recipientBadge: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    backgroundColor: '#10B981',
    borderRadius: 6,
  },
  recipientBadgeText: {
    fontSize: 10,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  allowanceCatSection: {
    marginBottom: 14,
  },
  allowanceCatFlow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: isDark ? colors.background.input : '#F9FAFB',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#F3F4F6',
  },
  allowanceCatBox: {
    flex: 1,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  allowanceCatBoxIncome: {
    borderColor: isDark ? 'rgba(16, 185, 129, 0.5)' : '#A7F3D0',
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#F0FDF4',
  },
  allowanceCatBoxTitle: {
    fontSize: 11,
    color: isDark ? colors.text.muted : '#6B7280',
    fontWeight: '600',
    marginBottom: 3,
  },
  allowanceCatBoxVal: {
    fontSize: 13,
    color: isDark ? colors.text.primary : '#1F2937',
    fontWeight: '700',
  },
  allowanceCatArrow: {
    fontSize: 16,
    color: isDark ? colors.text.muted : '#9CA3AF',
    marginHorizontal: 8,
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
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
    borderColor: '#F59E0B',
  },
  quickNoteChipText: {
    fontSize: 11,
    color: isDark ? colors.text.secondary : '#4B5563',
  },
  quickNoteChipTextActive: {
    color: isDark ? '#FCD34D' : '#92400E',
    fontWeight: '700',
  },
  submitBtnExpense: {
    backgroundColor: '#EF4444',
    shadowColor: '#EF4444',
  },
  submitBtnIncome: {
    backgroundColor: '#10B981',
    shadowColor: '#10B981',
  },
  submitBtnAllowance: {
    backgroundColor: '#8B5CF6',
    shadowColor: '#8B5CF6',
  },
  submitBtnMemo: {
    backgroundColor: isDark ? '#B45309' : '#D97706',
    shadowColor: isDark ? '#78350F' : '#D97706',
  },
  memoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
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
    color: isDark ? '#FCD34D' : '#92400E',
    marginBottom: 2,
  },
  memoBannerDesc: {
    fontSize: 11,
    color: isDark ? '#FDE68A' : '#B45309',
    lineHeight: 15,
  },
  insertCheckboxBtn: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: isDark ? '#B45309' : '#FDE68A',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  insertCheckboxBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FCD34D' : '#D97706',
  },
  templateSection: {
    marginBottom: 10,
  },
  templateSectionLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FCD34D' : '#92400E',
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
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#FDE68A',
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
    color: isDark ? '#FCD34D' : '#B45309',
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
  memoReminderScrollRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: 4,
  },
  linkedMemoBanner: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  linkedMemoBannerText: {
    fontSize: 12.5,
    color: isDark ? '#FCD34D' : '#92400E',
    fontWeight: '600',
  },
  lunarMoreBtn: {
    borderColor: isDark ? '#B45309' : '#FDE68A',
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFBEB',
  },
  lunarMoreBtnSelected: {
    borderColor: '#D97706',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
  },
  lunarMoreBtnText: {
    color: isDark ? '#FCD34D' : '#B45309',
  },
  lunarMoreBtnTextSelected: {
    color: isDark ? '#FBBF24' : '#92400E',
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
    backgroundColor: isDark ? colors.background.input : '#F8FAFC',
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
    color: isDark ? colors.text.primary : '#334155',
  },
  relayTitleActive: {
    color: isDark ? '#5EEAD4' : '#0F766E',
  },
  relaySubtitle: {
    fontSize: 11,
    color: isDark ? colors.text.muted : '#64748B',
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
    color: isDark ? colors.text.secondary : '#475569',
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
    backgroundColor: isDark ? colors.background.input : '#F8FAFC',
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
    color: isDark ? colors.text.primary : '#334155',
  },
  calendarBasisSwitch: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.cardSubtle : '#E2E8F0',
    borderRadius: 8,
    padding: 2,
  },
  calendarBasisBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  calendarBasisBtnActive: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
  },
  calendarBasisBtnLunarActive: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
  },
  calendarBasisBtnText: {
    fontSize: 11,
    color: isDark ? colors.text.muted : '#64748B',
    fontWeight: '600',
  },
  calendarBasisBtnTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  calendarBasisBtnTextLunarActive: {
    color: isDark ? '#FCD34D' : '#B45309',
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
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFBEB',
    borderColor: isDark ? colors.border.default : '#FDE68A',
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
    color: isDark ? colors.text.secondary : '#475569',
    fontWeight: '600',
  },
  memoRepeatChipTextLunar: {
    color: isDark ? '#FCD34D' : '#B45309',
  },
  memoRepeatChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  memoRepeatChipTextLunarActive: {
    color: isDark ? '#FCD34D' : '#92400E',
    fontWeight: '800',
  },
  memoReminderPreviewBox: {
    marginTop: 8,
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  memoReminderPreviewPrimary: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#FCD34D' : '#92400E',
  },
  memoReminderPreviewNext: {
    fontSize: 11,
    color: isDark ? '#FDE68A' : '#B45309',
    marginTop: 3,
    fontWeight: '600',
  },
  memoTargetCard: {
    backgroundColor: isDark ? colors.background.input : '#F8FAFC',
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
    backgroundColor: isDark ? colors.background.cardSubtle : '#EDF2F7',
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
  memoPinContainer: {
    marginTop: 12,
    marginBottom: 6,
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
  discountToggleChip: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
    borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : '#6EE7B7',
  },
  discountToggleChipActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  discountToggleChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#6EE7B7' : '#047857',
  },
  discountToggleChipTextActive: {
    color: '#FFFFFF',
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
    marginBottom: 8,
  },
  transferFeeSingleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  discountPanelBox: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#F0FDF4',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  discountModeSwitchRow: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.cardSubtle : '#E2E8F0',
    borderRadius: 8,
    padding: 2,
    marginBottom: 10,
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
  },
  discountModeBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: isDark ? colors.text.muted : '#64748B',
  },
  discountModeBtnTextActive: {
    color: isDark ? '#34D399' : '#047857',
    fontWeight: '700',
  },
  discountLabelScroll: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 8,
  },
  discountLabelChip: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  discountLabelChipActive: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.25)' : '#DCFCE7',
    borderColor: '#10B981',
  },
  discountLabelChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? colors.text.secondary : '#475569',
  },
  discountLabelChipTextActive: {
    color: isDark ? '#6EE7B7' : '#065F46',
    fontWeight: '700',
  },
  discountInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  discountFieldLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: isDark ? '#6EE7B7' : '#065F46',
    marginBottom: 4,
  },
  discountTextInput: {
    backgroundColor: isDark ? colors.background.input : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#A7F3D0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    color: colors.text.primary,
  },
  discountAmountInput: {
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
  },
  discountPreviewBanner: {
    marginTop: 10,
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#DCFCE7',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  discountPreviewText: {
    fontSize: 11.5,
    color: isDark ? '#A7F3D0' : '#065F46',
    fontWeight: '600',
  },
  discountPreviewHighlight: {
    fontSize: 13,
    fontWeight: '800',
    color: isDark ? '#34D399' : '#047857',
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
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : '#A7F3D0',
  },
  invoiceScanBtnText: {
    fontSize: 11.5,
    color: isDark ? '#6EE7B7' : '#059669',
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
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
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
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  invoiceStatusText: {
    fontSize: 12,
    color: isDark ? colors.text.secondary : '#4B5563',
    fontWeight: '600',
  },
  invoiceStatusTextWon: {
    color: isDark ? '#FCD34D' : '#B45309',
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
    color: isDark ? '#FCD34D' : '#B45309',
  },
  duplicateWarningDesc: {
    fontSize: 11,
    color: isDark ? '#FDE68A' : '#92400E',
    lineHeight: 16,
  },
  paperBackfillCard: {
    marginBottom: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  paperBackfillHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  paperBackfillTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand.primaryText,
    flexShrink: 1,
  },
  paperBackfillBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.background.card,
  },
  paperBackfillBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  paperBackfillCandidateList: {
    gap: 6,
    marginBottom: 8,
  },
  paperBackfillCandidateItem: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  paperBackfillCandidateItemActive: {
    borderWidth: 1.5,
    borderColor: colors.brand.primary,
    backgroundColor: isDark ? colors.background.cardSubtle : colors.brand.primarySubtle,
  },
  paperBackfillCandidateTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 2,
  },
  paperBackfillCandidateMerchant: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.primary,
    flex: 1,
  },
  paperBackfillCandidateMerchantActive: {
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  paperBackfillCandidateAmt: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.status.expense,
  },
  paperBackfillCandidateMeta: {
    fontSize: 12,
    color: colors.text.secondary,
    lineHeight: 17,
  },
  paperBackfillIssuerHint: {
    fontSize: 12,
    color: colors.brand.primaryText,
    lineHeight: 17,
    marginBottom: 8,
  },
  paperBackfillLockHint: {
    fontSize: 12,
    color: isDark ? '#FCD34D' : '#92400E',
    lineHeight: 17,
    marginBottom: 8,
  },
  paperBackfillActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  paperBackfillPrimaryBtn: {
    flexGrow: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paperBackfillBtnDisabled: {
    opacity: 0.6,
  },
  paperBackfillPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand.onPrimary,
  },
  paperBackfillSecondaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  paperBackfillSecondaryBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  submitBtnTransfer: {
    backgroundColor: isDark ? '#1D5B8A' : '#0284C7',
    shadowColor: isDark ? '#0C4A6E' : '#0284C7',
  },
  feeChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  feeChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E5E7EB',
  },
  feeChipActive: {
    backgroundColor: isDark ? 'rgba(2, 132, 199, 0.25)' : '#E0F2FE',
    borderColor: '#0284C7',
  },
  feeChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: isDark ? colors.text.secondary : '#4B5563',
  },
  feeChipTextActive: {
    color: isDark ? '#7DD3FC' : '#0284C7',
    fontWeight: '700',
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
  restockImportCard: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  restockImportHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  restockImportTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#6EE7B7' : '#065F46',
    flex: 1,
  },
  restockImportBtn: {
    backgroundColor: '#059669',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  restockImportBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  restockImportPreview: {
    fontSize: 11.5,
    color: isDark ? '#A7F3D0' : '#047857',
  },
  restockImportDoneText: {
    fontSize: 12,
    fontWeight: '600',
    color: isDark ? '#6EE7B7' : '#065F46',
  },
  orderDeadlineSettingBox: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
    borderRadius: 12,
    padding: 10,
    marginTop: 8,
    marginBottom: 6,
  },
  orderDeadlineSettingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  orderDeadlineSettingTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#FCD34D' : '#92400E',
  },
  orderDeadlineSettingSubtitle: {
    fontSize: 11,
    color: colors.text.muted,
  },
  orderDeadlineCurrentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FDE68A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 6,
  },
  orderDeadlineCurrentBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#FDE68A' : '#78350F',
  },
  orderDeadlineClearBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  orderDeadlineClearBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#EF4444' : '#DC2626',
  },
  orderDeadlineQuickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  orderDeadlineQuickChip: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  orderDeadlineQuickChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.primary,
  },
  schoolQuickBuilderBox: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 12,
    padding: 10,
    marginTop: 8,
    marginBottom: 6,
  },
  schoolQuickBuilderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  schoolQuickBuilderTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  schoolQuickBuilderSubtitle: {
    fontSize: 11,
    color: colors.text.muted,
  },
  schoolQuickRowLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.brand.primaryText,
    marginBottom: 4,
  },
  schoolQuickChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  schoolSubjectChip: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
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
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.45)' : '#FCD34D',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  schoolActionChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FDE68A' : '#92400E',
  },
  schoolRoutineChip: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : '#6EE7B7',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  schoolRoutineChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#6EE7B7' : '#065F46',
  },
  quickBuilderToggleBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  quickBuilderToggleBtnActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  quickBuilderToggleBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  quickBuilderToggleBtnTextActive: {
    color: colors.brand.onPrimary,
  },
  schoolQuickCollapseBtn: {
    backgroundColor: colors.background.cardSubtle,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  schoolQuickCollapseBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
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
    justifyContent: 'center',
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 4,
  },
  attachmentToolbarBtnActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  attachmentToolbarBtnCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 3,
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
    marginLeft: 'auto',
  },
  attachmentToolbarBtnCameraActive: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
    borderColor: isDark ? '#10B981' : '#059669',
  },
  attachmentToolbarBtnCameraIcon: {
    fontSize: 13,
  },
  attachmentToolbarBtnTextCameraActive: {
    color: isDark ? '#6EE7B7' : '#059669',
    fontWeight: '700',
  },
  invoiceCloseText: {
    fontSize: 11,
    color: isDark ? '#94A3B8' : '#64748B',
    fontWeight: '600',
  },
  categorySearchContainer: {
    marginBottom: 8,
  },
  categorySearchInput: {
    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.3)' : '#F1F5F9',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    fontSize: 13,
    color: colors.text.primary,
  },
  categoryDrawerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 24,
  },
  categoryDrawerCardItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : '#E2E8F0',
    gap: 6,
  },
  categoryDrawerItemIcon: {
    fontSize: 16,
  },
  categoryDrawerItemText: {
    fontSize: 13,
    fontWeight: '600',
    color: isDark ? colors.text.primary : '#334155',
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 38,
    borderRadius: 9,
    borderWidth: 1.2,
    gap: 6,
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
    color: isDark ? '#94A3B8' : '#64748B',
    marginRight: 6,
  },
  amountInputIntegrated: {
    flex: 1,
    fontSize: 24,
    fontWeight: '800',
    color: isDark ? '#F8FAFC' : '#0F172A',
    padding: 0,
    paddingVertical: 0,
    height: 38,
    textAlign: 'left',
  },
  quickAmountRowIntegrated: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  quickAmountGroupLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickAmountClearBtnRight: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEE2E2',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
  },
  quickAmountClearBtnDisabled: {
    opacity: 0.35,
    backgroundColor: isDark ? 'rgba(51, 65, 85, 0.4)' : '#F1F5F9',
    borderColor: isDark ? 'rgba(71, 85, 105, 0.5)' : '#E2E8F0',
  },
  quickAmountClearTextRight: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  quickAmountClearTextDisabled: {
    color: isDark ? '#94A3B8' : '#64748B',
  },
  // ── 轉帳與零用錢極致瘦身樣式 ──
  allowanceModeSelectorCompact: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 6,
  },
  allowanceModeBtnCompact: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  allowanceModeBtnCompactActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  allowanceModeBtnTextCompact: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  allowanceModeBtnTextCompactActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  allowanceCompactTip: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginBottom: 8,
  },
  allowanceCompactTipText: {
    fontSize: 11,
    color: colors.brand.primaryText,
    lineHeight: 16,
  },
  allowanceMembersCard: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 8,
    marginBottom: 8,
  },
  transferFlowCard: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 8,
    marginBottom: 8,
  },
  transferFlowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  transferFlowLabel: {
    fontSize: 12,
    fontWeight: '700',
    width: 68,
    flexShrink: 0,
    includeFontPadding: false,
  },
  transferFlowLabelBlue: {
    color: colors.text.secondary,
  },
  transferFlowLabelGreen: {
    color: colors.status.income,
  },
  transferFlowLabelPurple: {
    color: colors.text.secondary,
  },
  transferFlowScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    paddingRight: 12,
  },
  transferFlowChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  transferFlowChipSelectedFrom: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  transferFlowChipSelectedTo: {
    backgroundColor: colors.status.incomeBg,
    borderColor: colors.status.incomeBorder,
  },
  transferFlowChipIcon: {
    fontSize: 13,
  },
  transferFlowChipInfo: {
    flexDirection: 'column',
  },
  transferFlowChipTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.primary,
  },
  transferFlowChipTitleSelectedFrom: {
    color: colors.brand.primaryText,
  },
  transferFlowChipTitleSelectedTo: {
    color: colors.status.income,
  },
  transferFlowChipSub: {
    fontSize: 10,
    color: colors.text.muted,
  },
  transferFlowDivider: {
    height: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: 6,
    position: 'relative',
    zIndex: 3,
  },
  transferFlowDividerLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: colors.border.default,
  },
  transferFlowDividerArrowBadge: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  transferFlowDividerArrowText: {
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '700',
    color: colors.text.muted,
    includeFontPadding: false,
  },
  payerChipCompactAllowanceActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
    borderWidth: 1.5,
  },
  payerNameCompactAllowanceActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  payerChipCompactTransferActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
    borderWidth: 1.5,
  },
  recipientChipCompactActive: {
    backgroundColor: colors.status.incomeBg,
    borderColor: colors.status.incomeBorder,
  },
  recipientNameCompactActive: {
    color: colors.status.income,
    fontWeight: '700',
  },
  recipientBadgeCompact: {
    backgroundColor: '#10B981',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    marginLeft: 3,
  },
  recipientBadgeCompactText: {
    fontSize: 9,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  dateChipActiveTransfer: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  dateChipActiveAllowance: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  feeInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  feeInlineLabel: {
    fontSize: 11.5,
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
  transferNoteCard: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 8,
    marginBottom: 8,
    gap: 6,
  },
  allowanceNoteCard: {
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 8,
    marginBottom: 8,
    gap: 6,
  },
  quickTagsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    paddingRight: 12,
  },
  quickStoreChipActiveAllowance: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  quickStoreChipTextActiveAllowance: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  quickStoreChipActiveTransfer: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  quickStoreChipTextActiveTransfer: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  payerMethodInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  methodChipCompactText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.primary,
  },
  quickStoreChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  quickStoreChipText: {
    fontSize: 11,
    color: colors.text.secondary,
  },
  methodChipCompactIcon: {
    fontSize: 13,
  },
  demoPublicMemoNotice: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 6,
    marginBottom: 4,
  },
  demoPublicMemoNoticeDark: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
    borderColor: 'rgba(59, 130, 246, 0.35)',
  },
  demoPublicMemoNoticeText: {
    fontSize: 12,
    color: '#1D4ED8',
    lineHeight: 16,
  },
  demoPublicMemoNoticeTextDark: {
    color: '#93C5FD',
  },
});
