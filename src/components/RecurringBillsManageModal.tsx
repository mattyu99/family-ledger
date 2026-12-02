import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Modal,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Dimensions,
  Platform,
  Switch,
  KeyboardAvoidingView,
  Linking,
  AppState,
  Image,
  ActivityIndicator,
} from 'react-native';
import { Text, TextInput } from './common/Text';
import { showAlert, showConfirm as showConfirmBase } from '../lib/alert';

import { RecurringRule, RecurringFrequency, RecurringAmountType, PaymentMethod, PaymentAccount, Profile, Category, Transaction } from '../types/database';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { useFontSize } from '../theme/FontSizeContext';
import { ThemeColors } from '../theme/colors';
import { useDateAnchors } from '../hooks/useDateAnchors';
import { TwoRowCategoryGrid } from './TwoRowCategoryGrid';
import {
  isBillDueInMonth,
  getCurrentPeriodKey,
  appendPeriodKey,
  removePeriodKey,
  isBillPaidForCurrentPeriod,
  getBillPeriodLabel,
  getFrequencyBadgeText,
  getBillDueDate,
  DEFAULT_RECURRING_PRESETS,
  getInstallmentInfo,
  getRollingPendingBills,
  getRollingBillDueInfo,
  getBillDueInfoForPeriod,
  findSettledTransactionForPeriod,
  RollingBillDueInfo,
} from '../lib/recurring';
import { getCategoryIcon } from '../lib/icons';
import { DatePickerModal } from './DatePickerModal';
import { HorizontalScrollView } from './HorizontalScrollView';
import {
  DEFAULT_PAYMENT_METHODS,
  KNOWN_PAYMENT_METHOD_UUIDS,
  filterAccountsForUser,
  resolveCardAccentColor,
} from '../lib/payment';
import { isDemoLedgerId } from '../constants/sweethomeDemo';
import {
  StatementFile,
  loadCachedRecurringStatements,
  listAllRecurringStatements,
  pickAndUploadStatementOnWeb,
  deleteCardStatement,
  formatFileSize,
  isImageStatement,
  buildMobileUploadBridgeUrl,
  getRuleTargetId,
} from '../lib/statementStorage';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

const showConfirm = (title: string, message: string, onConfirm: () => void) => {
  showConfirmBase(title, message, onConfirm, undefined, { destructive: true });
};

export interface RecurringBillsManageModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: 'pending' | 'rules';
  scope?: 'my' | 'all';
  targetMemberId?: string;
}

export const RecurringBillsManageModal: React.FC<RecurringBillsManageModalProps> = ({
  visible,
  onClose,
  initialTab = 'pending',
  scope = 'my',
  targetMemberId,
}) => {
  const { isDark, colors } = useTheme();
  const { fontScale } = useFontSize();
  const isLargeFont = fontScale >= 1.12;
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    recurringRules,
    currentLedger,
    addRecurringRule,
    updateRecurringRule,
    deleteRecurringRule,
    recordRecurringBill,
    skipRecurringBill,
    restoreDefaultRecurringRules,
    transactions,
    updateTransaction,
    categories,
    members,
    currentUser,
    paymentAccounts,
    paymentMethods,
    getAccountById,
    getMemberById,
    getCategoryById,
    getPaymentMethodById,
    isOwner,
  } = useLedger();

  const [activeTab, setActiveTab] = useState<'pending' | 'rules'>(initialTab);
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());

  // 當彈窗開啟或外部傳入 initialTab 時，自動同步為指定的分頁（待核對 vs 規則管理）
  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
    }
  }, [visible, initialTab]);

  // 判斷某個成員 ID 是否對應當前本機使用者 (支援 ID 直接比對、名稱別名比對與名冊連動)
  const isRuleBoundToCurrentUser = useCallback(
    (paidById?: string | null) => {
      if (!paidById || !currentUser) return false;
      if (paidById === currentUser.id) return true;
      const member = getMemberById ? getMemberById(paidById) : members.find(m => m.id === paidById);
      if (member) {
        if (member.id === currentUser.id) return true;
        if (
          member.display_name &&
          currentUser.display_name &&
          member.display_name.trim().toLowerCase() === currentUser.display_name.trim().toLowerCase()
        ) {
          return true;
        }
      }
      return false;
    },
    [currentUser, members, getMemberById]
  );

  // 判斷某個付款人 ID 是否對應指定目標成員 (支援 ID 或別名比對)
  const isRuleBoundToTargetMember = useCallback(
    (paidById?: string | null, targetId?: string) => {
      if (!paidById || !targetId) return false;
      if (paidById === targetId) return true;
      const targetM = getMemberById ? getMemberById(targetId) : members.find(m => m.id === targetId);
      const payerM = getMemberById ? getMemberById(paidById) : members.find(m => m.id === paidById);
      if (targetM && payerM) {
        if (targetM.id === payerM.id) return true;
        if (
          targetM.display_name &&
          payerM.display_name &&
          targetM.display_name.trim().toLowerCase() === payerM.display_name.trim().toLowerCase()
        ) {
          return true;
        }
      }
      return false;
    },
    [members, getMemberById]
  );

  // 目標成員物件與是否鎖定為非本人視角
  const targetMemberObj = useMemo(() => {
    if (!targetMemberId || targetMemberId === 'all') return undefined;
    return members.find(m => m.id === targetMemberId);
  }, [targetMemberId, members]);

  const isTargetingOtherMember = useMemo(() => {
    if (!targetMemberObj) return false;
    if (currentUser?.id && targetMemberObj.id === currentUser.id) return false;
    if (
      currentUser?.display_name &&
      targetMemberObj.display_name &&
      targetMemberObj.display_name.trim().toLowerCase() === currentUser.display_name.trim().toLowerCase()
    ) {
      return false;
    }
    return true;
  }, [targetMemberObj, currentUser]);

  // 權限判定：示範帳本全視角開放試玩；帳本管理員隨時可管理；一般家庭成員在「我的」視角下可自主管理個人規則與帳單；查閱其他成員時唯讀防呆
  const isDemo = isDemoLedgerId(currentLedger?.id);
  const canManage = isDemo || isOwner || (scope === 'my' && !isTargetingOtherMember);

  // 依當前帳本嚴格過濾週期規則，且在指定視角下嚴格過濾扣繳項目
  const scopedRules = useMemo(() => {
    let list = recurringRules || [];
    if (currentLedger?.id) {
      list = list.filter(r => !r.ledger_id || r.ledger_id === currentLedger.id);
    }
    if (targetMemberId && targetMemberId !== 'all') {
      if (isTargetingOtherMember) {
        list = list.filter(r => isRuleBoundToTargetMember(r.paid_by, targetMemberId));
      } else {
        list = list.filter(r => isRuleBoundToCurrentUser(r.paid_by));
      }
    } else if (scope === 'my') {
      list = list.filter(r => isRuleBoundToCurrentUser(r.paid_by));
    }
    return list;
  }, [recurringRules, currentLedger?.id, scope, targetMemberId, isTargetingOtherMember, isRuleBoundToCurrentUser, isRuleBoundToTargetMember]);

  // 入帳彈窗狀態 (用於浮動金額、固定金額、分期付款入帳確認)
  const [amountModalVisible, setAmountModalVisible] = useState<boolean>(false);
  const [targetRuleForAmount, setTargetRuleForAmount] = useState<RecurringRule | null>(null);
  const [editingSettledTx, setEditingSettledTx] = useState<Transaction | null>(null);
  const [targetPeriodDate, setTargetPeriodDate] = useState<Date>(new Date());
  const [inputAmount, setInputAmount] = useState<string>('');
  const [inputNote, setInputNote] = useState<string>('');
  const [inputPaidBy, setInputPaidBy] = useState<string>('');
  const [inputPaymentMethod, setInputPaymentMethod] = useState<PaymentMethod>('credit_card');
  const [inputAccountId, setInputAccountId] = useState<string | undefined>(undefined);

  // 📅 入帳日期狀態（預設「今天」為優先，可切換預定扣款日或自訂某天）
  const [inputDate, setInputDate] = useState<Date>(new Date());
  const [dateMode, setDateMode] = useState<'today' | 'scheduled' | 'custom'>('today');
  const [datePickerVisible, setDatePickerVisible] = useState<boolean>(false);

  // 規則編輯/新增彈窗狀態
  const [ruleModalVisible, setRuleModalVisible] = useState<boolean>(false);
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null);
  const [formName, setFormName] = useState<string>('');
  const [formMerchant, setFormMerchant] = useState<string>('');
  const [formCategoryId, setFormCategoryId] = useState<string>('');
  const [formAmountType, setFormAmountType] = useState<RecurringAmountType>('variable');
  const [formDefaultAmount, setFormDefaultAmount] = useState<string>('');
  const [formFrequency, setFormFrequency] = useState<RecurringFrequency>('bimonthly');
  const [formBimonthlyStartMonth, setFormBimonthlyStartMonth] = useState<1 | 2>(2);
  const [formDueDay, setFormDueDay] = useState<number>(15);
  const [formPaidBy, setFormPaidBy] = useState<string>('');
  const [formPaymentMethod, setFormPaymentMethod] = useState<PaymentMethod>('credit_card');
  const [formAccountId, setFormAccountId] = useState<string | undefined>(undefined);
  const [formIsActive, setFormIsActive] = useState<boolean>(true);
  const [formNote, setFormNote] = useState<string>('');

  // 分期付款表單狀態
  const [formIsInstallment, setFormIsInstallment] = useState<boolean>(false);
  const [formTotalInstallments, setFormTotalInstallments] = useState<string>('12');
  const [formCurrentInstallment, setFormCurrentInstallment] = useState<string>('1');
  const [formInstallmentStartPeriod, setFormInstallmentStartPeriod] = useState<string>('');
  const [formTotalPurchaseAmount, setFormTotalPurchaseAmount] = useState<string>('');
  const [showAllRuleCategories, setShowAllRuleCategories] = useState<boolean>(false);

  // 常用範本選擇彈窗
  const [presetModalVisible, setPresetModalVisible] = useState<boolean>(false);

  // 📎 水電瓦斯與固定帳單雲端附件庫狀態
  const [statements, setStatements] = useState<StatementFile[]>([]);
  const [loadingStatements, setLoadingStatements] = useState<boolean>(false);
  const [uploadingStatement, setUploadingStatement] = useState<boolean>(false);
  const [previewImageStatement, setPreviewImageStatement] = useState<StatementFile | null>(null);
  const [showStatementVault, setShowStatementVault] = useState<boolean>(false);
  const [vaultFilterRuleId, setVaultFilterRuleId] = useState<string>('');
  const [showVaultUploadPanel, setShowVaultUploadPanel] = useState<boolean>(false);
  const [vaultUploadRuleId, setVaultUploadRuleId] = useState<string>('');
  const [vaultUploadDate, setVaultUploadDate] = useState<Date>(() => new Date());

  // 同步載入快取與雲端水電帳單清單
  const refreshStatements = useCallback(async () => {
    if (!currentLedger?.id || scopedRules.length === 0) {
      setStatements([]);
      return;
    }
    try {
      const cached = await loadCachedRecurringStatements(currentLedger.id);
      if (cached.length > 0) {
        setStatements(cached);
      }
      setLoadingStatements(true);
      const ruleIds = scopedRules.map(r => r.id);
      const fresh = await listAllRecurringStatements(currentLedger.id, ruleIds);
      setStatements(fresh);
    } catch {
      // 保留快取
    } finally {
      setLoadingStatements(false);
    }
  }, [currentLedger?.id, scopedRules]);

  // 當彈窗開關時同步載入帳單
  useEffect(() => {
    if (visible) {
      refreshStatements();
      setShowStatementVault(false);
    } else {
      setShowStatementVault(false);
      setPreviewImageStatement(null);
    }
  }, [visible, refreshStatements]);

  // 手機版從外部瀏覽器上傳電子帳單返回 App 時，自動重新整理帳單清單
  useEffect(() => {
    if (!visible || Platform.OS === 'web') return;

    const appStateSub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        refreshStatements();
        setTimeout(() => {
          refreshStatements();
        }, 700);
      }
    });

    return () => {
      appStateSub.remove();
    };
  }, [visible, refreshStatements]);

  // 取得特定週期規則在特定週期的帳單附件
  const getRuleStatementForPeriod = useCallback(
    (ruleId: string, periodKey: string): StatementFile | null => {
      const target = getRuleTargetId(ruleId);
      return (
        statements.find(
          s =>
            (s.ruleId === ruleId || s.targetId === target || s.cardId === target) &&
            s.cycleKey === periodKey
        ) || null
      );
    },
    [statements]
  );

  // 開啟或預覽帳單
  const handleOpenStatement = (stmt: StatementFile) => {
    if (!stmt?.publicUrl) return;
    if (isImageStatement(stmt)) {
      setPreviewImageStatement(stmt);
      return;
    }
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(stmt.publicUrl, '_blank', 'noopener,noreferrer');
    } else {
      Linking.openURL(stmt.publicUrl).catch(() => {
        showAlert('無法開啟檔案', '請確認裝置是否支援開啟 PDF 檔案');
      });
    }
  };

  // 刪除帳單附件
  const handleDeleteStatement = (stmt: StatementFile) => {
    const ruleObj = scopedRules.find(r => r.id === stmt.ruleId || getRuleTargetId(r.id) === stmt.targetId);
    const ruleLabel = ruleObj ? ruleObj.name : '週期帳單';
    showConfirm(
      '刪除帳單附件',
      `確定要刪除【${ruleLabel} · ${stmt.cycleKey}】的帳單「${stmt.originalName}」（${formatFileSize(stmt.size)}）嗎？\n\n刪除後將立即釋放雲端 Storage 空間。`,
      async () => {
        try {
          setUploadingStatement(true);
          const ok = await deleteCardStatement(stmt.path);
          if (ok) {
            await refreshStatements();
            showAlert('已刪除', '已成功刪除該期帳單附件');
          } else {
            showAlert('刪除失敗', '無法從雲端刪除該帳單檔案，請稍後再試');
          }
        } finally {
          setUploadingStatement(false);
        }
      }
    );
  };

  // 處理上傳帳單附件
  const handleUploadRuleStatement = async (rule: RecurringRule, periodKey: string, periodLabel: string) => {
    if (!currentLedger?.id) return;
    const targetId = getRuleTargetId(rule.id);

    if (Platform.OS === 'web') {
      try {
        const uploaded = await pickAndUploadStatementOnWeb({
          ledgerId: currentLedger.id,
          cardId: targetId,
          cycleKey: periodKey,
          onUploadingChange: setUploadingStatement,
        });
        if (uploaded) {
          await refreshStatements();
          showAlert(
            '📎 帳單已歸檔',
            `已成功上傳「${uploaded.originalName}」（${formatFileSize(uploaded.size)}）至 ${rule.name} 的 ${periodLabel}！`
          );
        }
      } catch (err: any) {
        showAlert('上傳失敗', err?.message || '帳單附件上傳失敗，請稍後再試');
      }
    } else {
      const bridgeUrl = buildMobileUploadBridgeUrl({
        ledgerId: currentLedger.id,
        cardId: targetId,
        cardName: rule.name,
        cycleKey: periodKey,
        cycleName: periodLabel,
        badge: '📎 水電瓦斯／固定帳單電子帳單歸檔',
        title: `上傳「${rule.name}」本期帳單`,
        sub: '支援電力公司、自來水、天然瓦斯、電信帳單 PDF 或手機繳費單截圖',
        targetLabel: '🏷️ 週期項目',
        uploadSub: '從「檔案」選取水電/瓦斯電子帳單 PDF<br/>或從「相簿」選取繳費收據截圖（單檔上限 20MB）',
      });
      Linking.openURL(bridgeUrl).catch(() => {
        showAlert('無法開啟上傳頁面', '請確認網路連線正常');
      });
    }
  };

  const filteredVaultStatements = useMemo(() => {
    if (!vaultFilterRuleId) return statements;
    const target = getRuleTargetId(vaultFilterRuleId);
    return statements.filter(
      s => s.ruleId === vaultFilterRuleId || s.targetId === target || s.cardId === target
    );
  }, [statements, vaultFilterRuleId]);

  const totalVaultBytes = useMemo(() => {
    return statements.reduce((sum, s) => sum + Number(s.size || 0), 0);
  }, [statements]);

  // 啟用之付款方式清單
  const activePaymentMethods = useMemo(() => {
    const list = paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS;
    return list.filter(m => m.is_enabled !== false).sort((a, b) => a.sort_order - b.sort_order);
  }, [paymentMethods]);

  const expenseCategories = useMemo(
    () => categories.filter(c => c.type === 'expense'),
    [categories]
  );

  const getMethodFlags = useCallback((methodId: PaymentMethod) => {
    const list = paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS;
    const methodObj = list.find(m => m.id === methodId);
    const supportsCreditCard = methodObj
      ? !!methodObj.supports_credit_card
      : (methodId === 'credit_card' || methodId === 'line_pay' || methodId === 'px_pay' || methodId === 'easycard_pay' || methodId === 'jkopay');
    const isStoredValue = methodObj
      ? (methodObj.type === 'stored_value' || methodObj.id === 'stored_value')
      : methodId === 'stored_value';
    const isBankTransfer = methodObj
      ? (methodObj.type === 'bank' || methodObj.id === 'transfer' || methodObj.id === 'bank_transfer')
      : (methodId === 'transfer' || methodId === 'bank_transfer');
    return { supportsCreditCard, isStoredValue, isBankTransfer };
  }, [paymentMethods]);

  // 依選定出資人篩選可用卡片與帳戶（含公用卡，關閉跳動重排）
  const getScopedAccountsForPayer = useCallback(
    (accType: 'credit_card' | 'stored_value' | 'bank', paidById?: string, selectedAccountId?: string) => {
      return filterAccountsForUser(paymentAccounts || [], {
        type: accType,
        currentUser,
        inAdminMode: false,
        selectedAccountId,
        priorityAccountId: '',
        getMemberById,
        targetPayerId: paidById || currentUser?.id,
      });
    },
    [paymentAccounts, currentUser, getMemberById]
  );

  // 切換付款方式或出資人時，解析對應預設或保留之卡片/帳戶 ID
  const resolveAccountForMethodAndPayer = useCallback(
    (methodId: PaymentMethod, paidById?: string, currentAccountId?: string): string | undefined => {
      const { supportsCreditCard, isStoredValue, isBankTransfer } = getMethodFlags(methodId);
      if (!supportsCreditCard && !isStoredValue && !isBankTransfer) return undefined;
      const accType = supportsCreditCard ? 'credit_card' : (isStoredValue ? 'stored_value' : 'bank');
      const scopedList = getScopedAccountsForPayer(accType, paidById, currentAccountId);
      if (currentAccountId && scopedList.some(a => a.id === currentAccountId)) {
        return currentAccountId;
      }
      const targetUser = paidById || currentUser?.id;
      const targetName = targetUser ? getMemberById(targetUser)?.display_name : undefined;
      const ownCard = scopedList.find(a => {
        if (!a.user_id) return false;
        if (targetUser && a.user_id === targetUser) return true;
        if (targetName && getMemberById(a.user_id)?.display_name === targetName) return true;
        return false;
      });
      const publicCard = scopedList.find(a => !a.user_id);
      return (ownCard || publicCard || scopedList[0])?.id;
    },
    [getMethodFlags, getScopedAccountsForPayer, currentUser?.id, getMemberById]
  );

  const renderPaymentMethodSelector = ({
    label,
    selectedMethod,
    selectedAccountId,
    paidById,
    onSelectMethod,
    onSelectAccount,
    accountPrefix,
  }: {
    label: string;
    selectedMethod: PaymentMethod;
    selectedAccountId?: string;
    paidById: string;
    onSelectMethod: (methodId: PaymentMethod) => void;
    onSelectAccount: (accountId?: string) => void;
    accountPrefix: string;
  }) => {
    const { supportsCreditCard, isStoredValue, isBankTransfer } = getMethodFlags(selectedMethod);
    const scopedCreditCards = getScopedAccountsForPayer('credit_card', paidById, selectedAccountId);
    const scopedStoredValueCards = getScopedAccountsForPayer('stored_value', paidById, selectedAccountId);
    const scopedBankAccounts = getScopedAccountsForPayer('bank', paidById, selectedAccountId);
    const payerName = getMemberById(paidById)?.display_name;

    const renderHorizontalCardPicker = (
      accType: 'credit_card' | 'stored_value' | 'bank',
      cards: PaymentAccount[],
      defaultLight: string,
      defaultDark: string
    ) => {
      const typeMeta = accType === 'credit_card'
        ? { icon: '💳', title: `選擇${accountPrefix}信用卡 (選填)`, emptyHint: '此出資人名下尚無可用信用卡，入帳時將以一般信用卡記錄。' }
        : accType === 'stored_value'
        ? { icon: '🚌', title: `選擇${accountPrefix}儲值卡 (選填)`, emptyHint: '此出資人名下尚無可用儲值卡，入帳時將以一般儲值卡記錄。' }
        : { icon: '🏦', title: `選擇${accountPrefix}銀行帳戶 (選填)`, emptyHint: '此出資人名下尚無可用銀行帳戶，可直接以一般轉帳記錄。' };

      return (
        <View style={styles.subCardBox}>
          <Text style={styles.subCardLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
            {typeMeta.icon} {typeMeta.title}{payerName ? ` · ${payerName}及共用` : ''}：
          </Text>
          {cards.length === 0 ? (
            <Text style={styles.noCardHint} maxFontSizeMultiplier={1.12}>
              {typeMeta.emptyHint}
            </Text>
          ) : (
            <HorizontalScrollView
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.horizontalCardsScroll}
              keyboardShouldPersistTaps="handled"
            >
              <TouchableOpacity
                style={[styles.accountCardChip, !selectedAccountId && styles.accountCardChipUnsetActive]}
                onPress={() => onSelectAccount(undefined)}
                activeOpacity={0.7}
              >
                <View>
                  <Text
                    style={[styles.accountCardName, !selectedAccountId && styles.accountCardUnsetTextActive]}
                    maxFontSizeMultiplier={1.12}
                  >
                    {!selectedAccountId ? '✓ ' : ''}不指定
                  </Text>
                  <Text style={styles.accountCardSub} maxFontSizeMultiplier={1.12}>
                    {accType === 'bank' ? '不指定帳戶' : '不指定卡片'}
                  </Text>
                </View>
              </TouchableOpacity>
              {cards.map(acc => {
                const isSelected = selectedAccountId === acc.id;
                const holder = acc.user_id ? getMemberById(acc.user_id) : undefined;
                const accentColor = resolveCardAccentColor(acc.color, isDark, defaultLight, defaultDark);
                const icon = accType === 'credit_card' ? '💳' : accType === 'stored_value' ? (acc.icon || '🚌') : '🏦';
                const digits = acc.last_four_digits ? ` (*${acc.last_four_digits})` : '';
                const subText = accType === 'credit_card'
                  ? `${holder ? holder.display_name : '全家通用'} · 每月${acc.billing_cycle_date || 15}日結`
                  : accType === 'stored_value'
                  ? `${holder ? holder.display_name : '全家通用'} · 餘額 $${(acc.balance || 0).toLocaleString()}`
                  : `${holder ? holder.display_name : '全家通用'} · 銀行帳戶`;
                return (
                  <TouchableOpacity
                    key={acc.id}
                    style={[
                      styles.accountCardChip,
                      { borderLeftWidth: 4, borderLeftColor: accentColor },
                      isSelected && {
                        borderWidth: 1.5,
                        borderLeftWidth: 4,
                        borderColor: accentColor,
                        borderLeftColor: accentColor,
                        backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                      },
                    ]}
                    onPress={() => onSelectAccount(isSelected ? undefined : acc.id)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.accountCardIcon}>{icon}</Text>
                    <View>
                      <Text
                        style={[
                          styles.accountCardName,
                          isSelected && { color: accentColor, fontWeight: '700' },
                        ]}
                        maxFontSizeMultiplier={1.15}
                      >
                        {isSelected ? '✓ ' : ''}{acc.name}{digits}
                      </Text>
                      <Text style={styles.accountCardSub} maxFontSizeMultiplier={1.12}>
                        {subText}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </HorizontalScrollView>
          )}
        </View>
      );
    };

    return (
      <>
        <View style={styles.inlineSelectorRow}>
          <Text style={styles.inlineSelectorLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>
            {label}
          </Text>
          <HorizontalScrollView
            style={styles.inlineSelectorScroll}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.inlineSelectorChips}
            keyboardShouldPersistTaps="handled"
          >
            {activePaymentMethods.map(m => {
              const isSelected = selectedMethod === m.id;
              const accentColor = resolveCardAccentColor(
                m.color,
                isDark,
                colors.brand.primary,
                colors.brand.primary
              );
              return (
                <TouchableOpacity
                  key={m.id}
                  style={[
                    styles.methodChipCompact,
                    { borderLeftWidth: 3.5, borderLeftColor: accentColor },
                    isSelected && {
                      backgroundColor: isDark ? `${accentColor}28` : `${accentColor}16`,
                      borderColor: accentColor,
                      borderLeftColor: accentColor,
                    },
                  ]}
                  onPress={() => {
                    onSelectMethod(m.id);
                    onSelectAccount(resolveAccountForMethodAndPayer(m.id, paidById, selectedAccountId));
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={styles.methodChipEmoji}>{m.icon}</Text>
                  <Text
                    style={[
                      styles.methodChipText,
                      isSelected && { color: accentColor, fontWeight: '700' },
                    ]}
                    maxFontSizeMultiplier={1.12}
                  >
                    {m.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </HorizontalScrollView>
        </View>

        {supportsCreditCard && renderHorizontalCardPicker('credit_card', scopedCreditCards, '#1E40AF', '#60A5FA')}
        {isStoredValue && renderHorizontalCardPicker('stored_value', scopedStoredValueCards, '#0284C7', '#38BDF8')}
        {isBankTransfer && renderHorizontalCardPicker('bank', scopedBankAccounts, '#8B5CF6', '#C4B5FD')}
      </>
    );
  };

  // 歸檔庫補傳選中的規則與期別衍生狀態
  const vaultUploadRule = useMemo(() => {
    if (scopedRules.length === 0) return undefined;
    return scopedRules.find(r => r.id === vaultUploadRuleId) || scopedRules[0];
  }, [scopedRules, vaultUploadRuleId]);

  const vaultUploadPeriodKey = useMemo(() => {
    if (!vaultUploadRule) return '';
    return getCurrentPeriodKey(vaultUploadRule, vaultUploadDate);
  }, [vaultUploadRule, vaultUploadDate]);

  const vaultUploadPeriodLabel = useMemo(() => {
    if (!vaultUploadRule) return '';
    return getBillPeriodLabel(vaultUploadRule, vaultUploadDate);
  }, [vaultUploadRule, vaultUploadDate]);

  const vaultUploadExistingStmt = useMemo(() => {
    if (!vaultUploadRule || !vaultUploadPeriodKey) return undefined;
    return getRuleStatementForPeriod(vaultUploadRule.id, vaultUploadPeriodKey);
  }, [vaultUploadRule, vaultUploadPeriodKey, getRuleStatementForPeriod]);

  const getRulePaymentBadge = (methodId: PaymentMethod, accountId?: string) => {
    const list = paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS;
    const isTransfer = methodId === 'transfer' || methodId === 'bank_transfer';
    const isCreditCard = methodId === 'credit_card';
    const isCash = methodId === 'cash';
    const isStoredValue = methodId === 'stored_value';
    const normalizedId = (methodId && KNOWN_PAYMENT_METHOD_UUIDS[methodId]) || methodId;
    const methodObj = list.find(m => m.id === methodId || m.id === normalizedId || (isTransfer && (m.id === 'transfer' || m.id === 'bank_transfer')));
    const acc = accountId ? getAccountById(accountId) : undefined;
    const methodName = methodObj?.name || (isCreditCard ? '信用卡' : isTransfer ? '銀行轉帳' : isCash ? '現金' : isStoredValue ? '悠遊卡/儲值卡' : methodId);
    const methodIcon = methodObj?.icon || (isTransfer ? '🏦' : isCash ? '💵' : isStoredValue ? '🚌' : '💳');

    if (acc) {
      const lastDigits = acc.last_four_digits ? ` (*${acc.last_four_digits})` : '';
      if (isCreditCard || acc.type === 'credit_card') {
        return `💳 ${acc.name}${lastDigits}`;
      }
      if (isTransfer || acc.type === 'bank') {
        return `🏦 ${acc.name}${lastDigits}`;
      }
      if (isStoredValue || acc.type === 'stored_value') {
        return `🚌 ${acc.name}${lastDigits}`;
      }
      return `${methodIcon} ${methodName} (${acc.name})`;
    }

    return `${methodIcon} ${methodName}`;
  };

  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth() + 1; // 1 ~ 12

  // 限制最早只能切換至「上個月」（當前真實時間的上一月份）
  const { today: now } = useDateAnchors();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0 ~ 11

  // 最早允許切換到上個月
  const minAllowedYear = currentMonth === 0 ? currentYear - 1 : currentYear;
  const minAllowedMonth = currentMonth === 0 ? 11 : currentMonth - 1; // 0 ~ 11

  const isAtMinMonth = (year < minAllowedYear) || (year === minAllowedYear && (month - 1) <= minAllowedMonth);
  const isPastMonth = (year < currentYear) || (year === currentYear && (month - 1) < currentMonth);
  const isCurrentMonth = (year === currentYear) && (month - 1 === currentMonth);

  // 當前月份的應繳週期項目分析 (包含未來 7 天滾動預告之平鋪時間軸)
  const { pendingBills, settledBills, periodDateMap, dueInfoMap } = useMemo(() => {
    const pending: RecurringRule[] = [];
    const settled: RecurringRule[] = [];
    const pDateMap = new Map<string, Date>();
    const dInfoMap = new Map<string, RollingBillDueInfo>();
    const pendingRuleIds = new Set<string>();

    const now = new Date();

    scopedRules.forEach(rule => {
      if (!rule.is_active) return;
      // 判定當前選定月份是否為出帳繳納月份
      if (!isBillDueInMonth(rule, year, month)) return;

      const isPaid = isBillPaidForCurrentPeriod(rule, selectedDate);
      if (isPaid) {
        settled.push(rule);
      } else {
        pending.push(rule);
        pendingRuleIds.add(rule.id);
        pDateMap.set(rule.id, selectedDate);
        if (isCurrentMonth) {
          // 精準計算當前選定月份 (selectedDate) 的到期狀態，絕不跨期錯置為歷史期別
          dInfoMap.set(rule.id, getBillDueInfoForPeriod(rule, selectedDate, now));
        }
      }
    });

    // 當處於當前月份時，若有即將在未來 7 天內扣款的下一期帳單（如跨月 11/1 ~ 11/7），提前納入平鋪時間軸預告
    if (isCurrentMonth) {
      const rollingBills = getRollingPendingBills(scopedRules, now, 7);
      rollingBills.forEach(item => {
        if (!pendingRuleIds.has(item.rule.id)) {
          pending.push(item.rule);
          pendingRuleIds.add(item.rule.id);
          pDateMap.set(item.rule.id, item.dueDate);
          dInfoMap.set(item.rule.id, item);
        }
      });
    }

    // 依實際到期時間升冪平鋪排序 (最急迫者排最上方)
    const getSortTimestamp = (rule: RecurringRule): number => {
      const dInfo = dInfoMap.get(rule.id);
      if (dInfo) return dInfo.dueDate.getTime();
      const pDate = pDateMap.get(rule.id) || selectedDate;
      return getBillDueDate(rule, pDate).getTime();
    };

    pending.sort((a, b) => getSortTimestamp(a) - getSortTimestamp(b));
    settled.sort((a, b) => (a.due_day || 1) - (b.due_day || 1));

    return { pendingBills: pending, settledBills: settled, periodDateMap: pDateMap, dueInfoMap: dInfoMap };
  }, [scopedRules, year, month, selectedDate, isCurrentMonth]);

  // 切換月份（不可早於上個月）
  const handlePrevMonth = () => {
    if (isAtMinMonth) return;
    setSelectedDate(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setSelectedDate(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const handleResetToCurrentMonth = () => {
    setSelectedDate(new Date());
  };

  // 目標規則之預定扣款日（落在當前選定月份或滾動預告期別）
  const scheduledDueDate = useMemo(() => {
    if (!targetRuleForAmount) return new Date();
    const pDate = targetPeriodDate || selectedDate;
    const targetDay = Math.min(targetRuleForAmount.due_day || 1, 28);
    return new Date(pDate.getFullYear(), pDate.getMonth(), targetDay, 12, 0, 0);
  }, [targetRuleForAmount, targetPeriodDate, selectedDate]);

  // 開啟入帳確認視窗（浮動金額、固定金額、分期付款統一由此彈窗確認，並支援切換入帳日期與期別）
  const handleOpenRecordModal = (rule: RecurringRule, billPeriodDate?: Date) => {
    if (!canManage) {
      showAlert('純瀏覽模式', '全家一覽僅供查看待繳狀態；若需核對或記帳，請切換至「我的」視角。');
      return;
    }
    setEditingSettledTx(null);
    const dInfo = dueInfoMap.get(rule.id);
    const pDate = billPeriodDate || dInfo?.dueDate || selectedDate;
    setTargetPeriodDate(pDate);
    setTargetRuleForAmount(rule);
    const defaultVal = rule.default_amount > 0 ? String(rule.default_amount) : '';
    setInputAmount(defaultVal);
    setInputPaidBy(rule.paid_by || currentUser.id);
    setInputPaymentMethod(rule.payment_method);
    setInputAccountId(rule.account_id);
    const periodLabel = dInfo?.periodLabel || getBillPeriodLabel(rule, pDate);
    setInputNote(`[${rule.name}] ${periodLabel}`);

    // 使用者指定：預設以「今天」為優先！
    setInputDate(new Date());
    setDateMode('today');

    setAmountModalVisible(true);
  };

  // 開啟編輯已完成帳單視窗（修改金額、日期、出資人、扣繳管道、備註與補附電子帳單）
  const handleOpenEditSettledModal = (rule: RecurringRule, tx: Transaction, billPeriodDate?: Date) => {
    if (!canManage) {
      showAlert('純瀏覽模式', '全家一覽僅供查看；若需修改帳單紀錄，請切換至「我的」視角。');
      return;
    }
    setEditingSettledTx(tx);
    setTargetRuleForAmount(rule);
    setTargetPeriodDate(billPeriodDate || selectedDate);
    setInputAmount(String(tx.amount));
    setInputNote(tx.note || '');
    setInputPaidBy(tx.paid_by || currentUser.id);
    setInputPaymentMethod(tx.payment_method || rule.payment_method);
    setInputAccountId(tx.account_id);
    const parsedTxDate = new Date(tx.transacted_at);
    setInputDate(isNaN(parsedTxDate.getTime()) ? new Date() : parsedTxDate);
    setDateMode('custom');
    setAmountModalVisible(true);
  };

  // 相容舊函式名稱
  const handleOpenAmountModal = handleOpenRecordModal;
  const handleQuickRecordFixed = handleOpenRecordModal;

  // 自訂日期選取完成
  const handleSelectCustomDate = (pickedDate: Date) => {
    setInputDate(pickedDate);
    setDateMode('custom');
    setDatePickerVisible(false);
  };

  // 送出金額並入帳／更新已完成帳單
  const handleConfirmAmountAndRecord = async () => {
    if (!targetRuleForAmount) return;
    const amountNum = parseFloat(inputAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      showAlert('請輸入金額', '請填寫正確且大於 0 的帳單金額');
      return;
    }

    try {
      if (editingSettledTx) {
        const updatedOk = await updateTransaction(editingSettledTx.id, {
          amount: amountNum,
          transacted_at: inputDate.toISOString(),
          note: inputNote.trim(),
          paid_by: inputPaidBy,
          payment_method: inputPaymentMethod,
          account_id: inputAccountId,
        });
        if (updatedOk) {
          const editedRuleName = targetRuleForAmount.name;
          setAmountModalVisible(false);
          setEditingSettledTx(null);
          setTargetRuleForAmount(null);
          showAlert('更新成功', `已更新「${editedRuleName}」實付金額 NT$ ${amountNum.toLocaleString()} 與明細內容！`);
        }
        return;
      }

      // 傳入 inputDate（使用者選擇的入帳日期）與 targetPeriodDate（對應帳單期別月份）
      const success = await recordRecurringBill(
        targetRuleForAmount.id,
        amountNum,
        inputDate.toISOString(),
        inputNote,
        targetPeriodDate || selectedDate
      );

      if (success) {
        setAmountModalVisible(false);
        const recordedRuleName = targetRuleForAmount.name;
        setTargetRuleForAmount(null);
        showAlert('記帳成功', `已成功將「${recordedRuleName}」NT$ ${amountNum.toLocaleString()} 寫入收支明細！`);
      }
    } catch (e: any) {
      showAlert('操作失敗', e?.message || '發生未知錯誤');
    }
  };

  // 將已略過帳單還原回待繳清單
  const handleUndoSettledBill = (rule: RecurringRule, periodKey: string, periodLabel: string) => {
    if (!canManage) {
      showAlert('純瀏覽模式', '全家一覽僅供查看；若需還原待繳，請切換至「我的」視角。');
      return;
    }
    showConfirm(
      '還原為待繳帳單',
      `確定將「${rule.name}」在 ${periodLabel} 還原回待繳清單嗎？\n(還原後即可重新輸入金額並入帳)`,
      async () => {
        const nextPeriodStr = removePeriodKey(rule.last_recorded_period, periodKey);
        const payload: Partial<RecurringRule> = {
          last_recorded_period: nextPeriodStr,
        };
        if (rule.is_installment && rule.total_installments && rule.total_installments > 0) {
          payload.current_installment = Math.max(1, (rule.current_installment || 1) - 1);
          payload.is_active = true;
        }
        await updateRecurringRule(rule.id, payload);
        showAlert('已還原', `已將「${rule.name}」(${periodLabel}) 還原至待繳清單。`);
      }
    );
  };

  // 略過本期
  const handleSkipBill = (rule: RecurringRule, billPeriodDate?: Date) => {
    if (!canManage) {
      showAlert('純瀏覽模式', '全家一覽僅供查看待繳狀態；若需核對或略過，請切換至「我的」視角。');
      return;
    }
    const dInfo = dueInfoMap.get(rule.id);
    const pDate = billPeriodDate || dInfo?.dueDate || selectedDate;
    const periodLabel = dInfo?.periodLabel || getBillPeriodLabel(rule, pDate);
    showConfirm(
      '略過本期帳單',
      `確定略過「${rule.name}」在 ${periodLabel} 的帳單？\n(略過後本期將不再提示，亦不會寫入收支紀錄)`,
      async () => {
        const periodKey = dInfo?.periodKey || getCurrentPeriodKey(rule, pDate);
        await skipRecurringBill(rule.id, periodKey);
        showAlert('已略過', `已標記「${rule.name}」本期略過。`);
      }
    );
  };

  // 開啟新增/編輯規則
  const handleOpenRuleModal = (rule?: RecurringRule) => {
    if (!canManage) {
      showAlert('純瀏覽模式', '全家一覽僅供查看規則；若需新增或管理個人規則，請切換至「我的」視角。');
      return;
    }
    if (rule) {
      const isMyRule = isRuleBoundToCurrentUser(rule.paid_by);
      if (!isOwner && !isMyRule) {
        showAlert('權限不足', '您僅能編輯屬於自己的週期扣款規則');
        return;
      }
    }
    const now = new Date();
    const currPeriodStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    if (rule) {
      setEditingRule(rule);
      setFormName(rule.name);
      setFormMerchant(rule.merchant || '');
      setFormCategoryId(rule.category_id);
      setFormAmountType(rule.amount_type);
      setFormDefaultAmount(rule.default_amount > 0 ? String(rule.default_amount) : '');
      setFormFrequency(rule.frequency);
      setFormBimonthlyStartMonth(rule.bimonthly_start_month || 2);
      setFormDueDay(rule.due_day || 15);
      setFormPaidBy(rule.paid_by || currentUser.id);
      setFormPaymentMethod(rule.payment_method);
      setFormAccountId(rule.account_id);
      setFormIsActive(rule.is_active);
      setFormNote(rule.note || '');

      setFormIsInstallment(!!rule.is_installment);
      setFormTotalInstallments(rule.total_installments ? String(rule.total_installments) : '12');
      setFormCurrentInstallment(rule.current_installment ? String(rule.current_installment) : '1');
      setFormInstallmentStartPeriod(rule.installment_start_period || currPeriodStr);
      if (rule.total_installments && rule.default_amount > 0) {
        setFormTotalPurchaseAmount(String(rule.total_installments * rule.default_amount));
      } else {
        setFormTotalPurchaseAmount('');
      }
    } else {
      setEditingRule(null);
      setFormName('');
      setFormMerchant('');
      const utilityCat = categories.find(c => c.name.includes('水電') || c.name.includes('居家')) || categories[0];
      setFormCategoryId(utilityCat?.id || '');
      setFormAmountType('variable');
      setFormDefaultAmount('');
      setFormFrequency('bimonthly');
      setFormBimonthlyStartMonth(2);
      setFormDueDay(15);
      setFormPaidBy(currentUser.id);
      setFormPaymentMethod('credit_card');
      const firstCard = paymentAccounts.find(a => a.type === 'credit_card');
      setFormAccountId(firstCard?.id);
      setFormIsActive(true);
      setFormNote('');

      setFormIsInstallment(false);
      setFormTotalInstallments('12');
      setFormCurrentInstallment('1');
      setFormInstallmentStartPeriod(currPeriodStr);
      setFormTotalPurchaseAmount('');
      const defaultPayerId = currentUser.id;
      setFormPaidBy(defaultPayerId);
      setFormAccountId(resolveAccountForMethodAndPayer('credit_card', defaultPayerId));
    }
    setShowAllRuleCategories(false);
    setRuleModalVisible(true);
  };

  // 分期總金額變動試算
  const handleTotalPurchaseAmountChange = (val: string) => {
    setFormTotalPurchaseAmount(val);
    const parsedTotalAmt = parseFloat(val);
    const parsedPeriods = parseInt(formTotalInstallments, 10);
    if (!isNaN(parsedTotalAmt) && parsedTotalAmt > 0 && !isNaN(parsedPeriods) && parsedPeriods > 0) {
      setFormDefaultAmount(String(Math.round(parsedTotalAmt / parsedPeriods)));
    }
  };

  // 分期期數變動試算
  const handleTotalInstallmentsChange = (val: string) => {
    setFormTotalInstallments(val);
    const parsedPeriods = parseInt(val, 10);
    const parsedTotalAmt = parseFloat(formTotalPurchaseAmount);
    if (!isNaN(parsedTotalAmt) && parsedTotalAmt > 0 && !isNaN(parsedPeriods) && parsedPeriods > 0) {
      setFormDefaultAmount(String(Math.round(parsedTotalAmt / parsedPeriods)));
    }
  };

  // 儲存規則
  const handleSaveRule = async () => {
    if (!canManage) {
      showAlert('權限不足', '只有帳本管理員才能在全家一覽中儲存規則');
      return;
    }

    if (!formName.trim()) {
      showAlert('請輸入名稱', '請為週期項目設定名稱（例如：台電電費、iPhone 16 分期）');
      return;
    }

    const defaultAmt = parseFloat(formDefaultAmount) || 0;
    if ((formAmountType === 'fixed' || formIsInstallment) && defaultAmt <= 0) {
      showAlert('請輸入金額', '固定金額或分期項目請輸入大於 0 的每期金額數值');
      return;
    }

    const categoryId = formCategoryId || categories[0]?.id || '';
    const targetPaidBy = (!isOwner && scope === 'my') ? currentUser.id : (formPaidBy || currentUser.id);

    let totalInst: number | undefined = undefined;
    let currInst: number | undefined = undefined;
    let startPeriod: string | undefined = undefined;

    if (formIsInstallment) {
      const parsedTotal = parseInt(formTotalInstallments, 10);
      if (isNaN(parsedTotal) || parsedTotal <= 0) {
        showAlert('請輸入總期數', '分期付款請設定大於 0 的總期數（例如：12 期）');
        return;
      }
      totalInst = parsedTotal;
      currInst = parseInt(formCurrentInstallment, 10) || 1;
      const now = new Date();
      startPeriod = formInstallmentStartPeriod.trim() || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }

    const effectiveAmountType: RecurringAmountType = formIsInstallment ? 'fixed' : formAmountType;
    const effectiveFrequency: RecurringFrequency = formIsInstallment ? 'monthly' : formFrequency;
    const { supportsCreditCard, isStoredValue, isBankTransfer } = getMethodFlags(formPaymentMethod);
    const resolvedAccountId = (supportsCreditCard || isStoredValue || isBankTransfer) ? (formAccountId || undefined) : undefined;

    if (editingRule) {
      await updateRecurringRule(editingRule.id, {
        name: formName.trim(),
        merchant: formMerchant.trim() || undefined,
        category_id: categoryId,
        amount_type: effectiveAmountType,
        default_amount: defaultAmt,
        frequency: effectiveFrequency,
        bimonthly_start_month: !formIsInstallment && effectiveFrequency === 'bimonthly' ? formBimonthlyStartMonth : undefined,
        due_day: Math.min(Math.max(1, formDueDay), 31),
        paid_by: targetPaidBy,
        payment_method: formPaymentMethod,
        account_id: resolvedAccountId,
        is_active: formIsActive,
        note: formNote.trim() || undefined,
        is_installment: formIsInstallment,
        total_installments: totalInst,
        current_installment: currInst,
        installment_start_period: startPeriod,
      });
      showAlert('更新成功', `已更新「${formName.trim()}」設定。`);
    } else {
      await addRecurringRule({
        name: formName.trim(),
        merchant: formMerchant.trim() || undefined,
        category_id: categoryId,
        amount_type: effectiveAmountType,
        default_amount: defaultAmt,
        frequency: effectiveFrequency,
        bimonthly_start_month: !formIsInstallment && effectiveFrequency === 'bimonthly' ? formBimonthlyStartMonth : undefined,
        due_day: Math.min(Math.max(1, formDueDay), 31),
        paid_by: targetPaidBy,
        payment_method: formPaymentMethod,
        account_id: resolvedAccountId,
        is_active: formIsActive,
        note: formNote.trim() || undefined,
        is_installment: formIsInstallment,
        total_installments: totalInst,
        current_installment: currInst,
        installment_start_period: startPeriod,
      });
      showAlert('新增成功', `已建立「${formName.trim()}」${formIsInstallment ? '分期付款追蹤' : '週期扣款規則'}！`);
    }

    setRuleModalVisible(false);
  };

  // 刪除規則
  const handleDeleteRule = (rule: RecurringRule) => {
    const isMyRule = isRuleBoundToCurrentUser(rule.paid_by);
    if (!isOwner && !isMyRule) {
      showAlert('權限不足', '您僅能刪除屬於自己的週期扣款規則');
      return;
    }
    if (scope === 'all' && !isOwner) {
      showAlert('純瀏覽模式', '在全家一覽中僅供查看；如需刪除您的規則，請切換至「我的」視角進行管理。');
      return;
    }
    showConfirm(
      '刪除規則',
      `確定刪除週期規則「${rule.name}」？\n(過去已入帳的明細不會被刪除)`,
      async () => {
        await deleteRecurringRule(rule.id);
        showAlert('已刪除', `已刪除「${rule.name}」規則。`);
      }
    );
  };

  // 從預設範本快速導入規則
  const handleApplyPreset = (preset: typeof DEFAULT_RECURRING_PRESETS[0]) => {
    if (!canManage) {
      showAlert('純瀏覽模式', '全家一覽僅供查看規則；若需導入常用範本，請切換至「我的」視角。');
      return;
    }
    const utilityCat = categories.find(c => c.name.includes('水電') || c.name.includes('居家')) || categories[0];

    setEditingRule(null);
    setFormName(preset.name);
    setFormMerchant(preset.merchant || '');
    setFormCategoryId(utilityCat?.id || '');
    setFormAmountType(preset.amount_type);
    setFormDefaultAmount(preset.default_amount > 0 ? String(preset.default_amount) : '');
    setFormFrequency(preset.frequency);
    setFormBimonthlyStartMonth((preset as any).bimonthly_start_month || 2);
    setFormDueDay(preset.due_day);
    setFormPaidBy(currentUser.id);
    setFormPaymentMethod(preset.payment_method);
    setFormAccountId(resolveAccountForMethodAndPayer(preset.payment_method, currentUser.id));
    setFormIsActive(true);
    setFormNote('');
    setFormIsInstallment(false);
    setShowAllRuleCategories(false);
    setPresetModalVisible(false);
    setRuleModalVisible(true);
  };

  // 計算到期天數狀態標籤 (支援滾動到期資訊與跨月 7 天平鋪預告)
  const getDueStatusBadge = (rule: RecurringRule, billPeriodDate?: Date, dueInfo?: RollingBillDueInfo) => {
    if (dueInfo) {
      return {
        text: dueInfo.badgeText,
        bg: dueInfo.badgeBg,
        color: dueInfo.badgeColor,
      };
    }

    const today = new Date();
    const pDate = billPeriodDate || selectedDate;
    const dueDate = getBillDueDate(rule, pDate);
    const isThisMonth = today.getFullYear() === pDate.getFullYear() && today.getMonth() === pDate.getMonth();

    if (!isThisMonth) {
      return {
        text: `預計 ${rule.due_day} 號扣款`,
        bg: '#F3F4F6',
        color: '#4B5563',
      };
    }

    const todayDateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const dueDateOnly = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate()).getTime();
    const diffDays = Math.round((dueDateOnly - todayDateOnly) / (1000 * 3600 * 24));

    if (diffDays < 0) {
      return {
        text: `已逾扣款日 (${Math.abs(diffDays)} 天前)`,
        bg: '#FEE2E2',
        color: '#DC2626',
      };
    } else if (diffDays === 0) {
      return {
        text: '⚠️ 今天扣繳',
        bg: '#FEF3C7',
        color: '#D97706',
      };
    } else if (diffDays === 1) {
      return {
        text: '明日扣款預告',
        bg: colors.brand.primarySubtle,
        color: colors.brand.primaryText,
      };
    } else if (diffDays <= 7) {
      return {
        text: `即將扣款 (剩 ${diffDays} 天)`,
        bg: 'rgba(6, 182, 212, 0.15)',
        color: '#0891B2',
      };
    } else {
      return {
        text: `本月 ${rule.due_day} 號扣款 (剩 ${diffDays} 天)`,
        bg: colors.brand.primarySubtle,
        color: colors.brand.primaryText,
      };
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          {/* Header */}
          <View style={styles.header}>
            <View style={[styles.headerTitleContainer, { marginRight: 8 }]}>
              <Text style={styles.headerTitle} maxFontSizeMultiplier={1.15}>
                {showStatementVault
                  ? '📂 固定帳單歸檔庫'
                  : activeTab === 'rules'
                  ? (targetMemberObj && isTargetingOtherMember
                      ? `⚙️ ${targetMemberObj.display_name} 的週期規則`
                      : scope === 'my'
                      ? '⚙️ 我的週期規則設定'
                      : '⚙️ 全家週期規則設定')
                  : (targetMemberObj && isTargetingOtherMember
                      ? `🗓️ ${targetMemberObj.display_name} 的固定帳單`
                      : scope === 'my'
                      ? '🗓️ 我的週期固定帳單'
                      : '🗓️ 全家週期固定帳單')}
              </Text>
              <Text style={styles.headerSubtitle} maxFontSizeMultiplier={1.08} numberOfLines={2}>
                {showStatementVault
                  ? `水電瓦斯與固定帳單雲端附件（已歸檔 ${statements.length} 份）`
                  : activeTab === 'rules'
                  ? (targetMemberObj && isTargetingOtherMember
                      ? `檢視 ${targetMemberObj.display_name} 負責扣繳之定期項目與分期`
                      : scope === 'my'
                      ? '新增、編輯或停用個人固定扣款與分期規則'
                      : (isOwner
                          ? '管理全家固定扣款週期、扣款帳戶與分期進度'
                          : '全家固定扣款規則一覽（純瀏覽模式）'))
                  : (targetMemberObj && isTargetingOtherMember
                      ? `檢視 ${targetMemberObj.display_name} 本期應繳與已繳固定帳單`
                      : scope === 'my'
                      ? '核對本期水電、電信與分期帳單，點選確認即入帳'
                      : (isOwner
                          ? '核對與管理全家每期應繳固定帳單'
                          : '全家每期固定帳單一覽（純瀏覽模式）'))}
              </Text>
            </View>
            <TouchableOpacity style={styles.closeButton} onPress={onClose}>
              <Text style={styles.closeButtonText} maxFontSizeMultiplier={1.15}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 精巧快捷切換列（取代原歸檔橫條＋雙分頁列） */}
          <View style={styles.quickSwitchRow}>
            {showStatementVault ? (
              <TouchableOpacity
                style={[styles.vaultToggleBtn, styles.vaultToggleBtnActive]}
                onPress={() => {
                  setShowStatementVault(false);
                  setVaultFilterRuleId('');
                }}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.vaultToggleBtnText, styles.vaultToggleBtnTextActive]}
                  maxFontSizeMultiplier={1.08}
                  numberOfLines={1}
                >
                  {activeTab === 'rules' ? '← 返回週期規則設定' : '← 返回當期固定帳單'}
                </Text>
              </TouchableOpacity>
            ) : activeTab === 'pending' ? (
              <>
                <TouchableOpacity
                  style={[styles.vaultToggleBtn, styles.quickSwitchHalfBtn]}
                  onPress={() => setActiveTab('rules')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.vaultToggleBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                    ⚙️ 規則設定 ({scopedRules.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.vaultToggleBtn, styles.quickSwitchHalfBtn]}
                  onPress={() => {
                    setVaultFilterRuleId('');
                    setShowStatementVault(true);
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={styles.vaultToggleBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                    📂 帳單歸檔{statements.length > 0 ? ` (${statements.length})` : ''}
                  </Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={[
                    styles.vaultToggleBtn,
                    styles.quickSwitchHalfBtn,
                    pendingBills.length > 0 && styles.quickSwitchPendingAlertBtn,
                  ]}
                  onPress={() => setActiveTab('pending')}
                  activeOpacity={0.7}
                >
                  <View style={styles.quickSwitchBtnInner}>
                    <Text
                      style={[
                        styles.vaultToggleBtnText,
                        pendingBills.length > 0 && styles.quickSwitchPendingAlertText,
                      ]}
                      maxFontSizeMultiplier={1.08}
                      numberOfLines={1}
                    >
                      📋 當期帳單
                    </Text>
                    {pendingBills.length > 0 && (
                      <View style={styles.quickSwitchBadge}>
                        <Text style={styles.quickSwitchBadgeText} maxFontSizeMultiplier={1.05} numberOfLines={1}>
                          {pendingBills.length}
                        </Text>
                      </View>
                    )}
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.vaultToggleBtn, styles.quickSwitchHalfBtn]}
                  onPress={() => {
                    setVaultFilterRuleId('');
                    setShowStatementVault(true);
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={styles.vaultToggleBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                    📂 帳單歸檔{statements.length > 0 ? ` (${statements.length})` : ''}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {/* 若處於水電瓦斯與固定帳單歸檔庫模式 */}
          {showStatementVault ? (
            <View style={styles.tabContent}>
              {/* 歸檔庫統計橫幅 */}
              <View style={styles.vaultBanner}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[styles.vaultBannerTitle, { flexShrink: 1 }]}>📂 水電瓦斯與固定帳單雲端歸檔庫</Text>
                  {loadingStatements && <ActivityIndicator size="small" color={colors.brand.primary} />}
                </View>
                <Text style={styles.vaultBannerSub}>
                  已歸檔 {filteredVaultStatements.length} 份帳單附件 · 佔用容量 {formatFileSize(totalVaultBytes)}
                </Text>
              </View>

              {/* 補傳／上傳歷史帳單面板 */}
              {canManage && scopedRules.length > 0 && (
                <View style={styles.vaultUploadSection}>
                  <TouchableOpacity
                    style={[styles.vaultUploadToggleBtn, showVaultUploadPanel && styles.vaultUploadToggleBtnActive]}
                    onPress={() => {
                      setShowVaultUploadPanel(prev => {
                        const next = !prev;
                        if (next && (!vaultUploadRuleId || !scopedRules.some(r => r.id === vaultUploadRuleId))) {
                          setVaultUploadRuleId(vaultFilterRuleId || scopedRules[0].id);
                        }
                        return next;
                      });
                    }}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.vaultUploadToggleBtnText,
                        showVaultUploadPanel && styles.vaultUploadToggleBtnTextActive,
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      {showVaultUploadPanel ? '▲ 收起補傳歷史帳單' : '📤 補傳／上傳歷史帳單'}
                    </Text>
                  </TouchableOpacity>

                  {showVaultUploadPanel && vaultUploadRule && (
                    <View style={styles.vaultUploadPanel}>
                      <Text style={styles.vaultUploadLabel}>1. 選擇帳單項目</Text>
                      <HorizontalScrollView showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                        {scopedRules.map(r => {
                          const selected = vaultUploadRule.id === r.id;
                          return (
                            <TouchableOpacity
                              key={r.id}
                              style={[styles.vaultFilterChip, selected && styles.vaultFilterChipActive]}
                              onPress={() => setVaultUploadRuleId(r.id)}
                            >
                              <Text style={[styles.vaultFilterChipText, selected && styles.vaultFilterChipTextActive]}>
                                {r.name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </HorizontalScrollView>

                      <Text style={styles.vaultUploadLabel}>2. 選擇帳單月份期別</Text>
                      <View style={styles.vaultUploadMonthRow}>
                        <TouchableOpacity
                          style={styles.vaultUploadMonthNavBtn}
                          onPress={() =>
                            setVaultUploadDate(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))
                          }
                        >
                          <Text style={styles.vaultUploadMonthNavText}>‹ 上月</Text>
                        </TouchableOpacity>

                        <View style={styles.vaultUploadMonthCenter}>
                          <Text style={styles.vaultUploadMonthText}>
                            {vaultUploadDate.getFullYear()} 年 {vaultUploadDate.getMonth() + 1} 月
                          </Text>
                          <Text style={styles.vaultUploadPeriodHint} numberOfLines={1}>
                            對應期別：{vaultUploadPeriodLabel}
                            {vaultUploadExistingStmt ? ' · 📎 已有附件（重傳將覆蓋或新增）' : ''}
                          </Text>
                        </View>

                        <TouchableOpacity
                          style={styles.vaultUploadMonthNavBtn}
                          onPress={() =>
                            setVaultUploadDate(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))
                          }
                        >
                          <Text style={styles.vaultUploadMonthNavText}>下月 ›</Text>
                        </TouchableOpacity>
                      </View>

                      <TouchableOpacity
                        style={styles.vaultUploadSubmitBtn}
                        onPress={() =>
                          handleUploadRuleStatement(vaultUploadRule, vaultUploadPeriodKey, vaultUploadPeriodLabel)
                        }
                        disabled={uploadingStatement}
                        activeOpacity={0.75}
                      >
                        {uploadingStatement ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={styles.vaultUploadSubmitBtnText}>
                            📤 選擇 PDF / 圖片並上傳歸檔
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}

              {/* 規則分類篩選滑軌 */}
              <HorizontalScrollView showsHorizontalScrollIndicator={false} style={styles.vaultFilterScroll}>
                <TouchableOpacity
                  style={[styles.vaultFilterChip, !vaultFilterRuleId && styles.vaultFilterChipActive]}
                  onPress={() => setVaultFilterRuleId('')}
                >
                  <Text style={[styles.vaultFilterChipText, !vaultFilterRuleId && styles.vaultFilterChipTextActive]}>
                    全部項目 ({statements.length})
                  </Text>
                </TouchableOpacity>

                {scopedRules.map(rule => {
                  const target = getRuleTargetId(rule.id);
                  const count = statements.filter(s => s.ruleId === rule.id || s.targetId === target || s.cardId === target).length;
                  const isSelected = vaultFilterRuleId === rule.id;
                  return (
                    <TouchableOpacity
                      key={rule.id}
                      style={[styles.vaultFilterChip, isSelected && styles.vaultFilterChipActive]}
                      onPress={() => setVaultFilterRuleId(rule.id)}
                    >
                      <Text style={[styles.vaultFilterChipText, isSelected && styles.vaultFilterChipTextActive]}>
                        {rule.name} ({count})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </HorizontalScrollView>

              {/* 帳單清單 */}
              <ScrollView style={styles.scrollView} showsVerticalScrollIndicator={false}>
                {filteredVaultStatements.length === 0 ? (
                  <View style={styles.emptyStateBox}>
                    <Text style={styles.emptyStateIcon}>📄</Text>
                    <Text style={styles.emptyStateTitle}>尚未歸檔任何帳單附件</Text>
                    <Text style={styles.emptyStateSubtitle}>
                      在「待繳核對清單」點選確認記帳時，即可一鍵拍照上傳水電瓦斯收據或選取電子帳單 PDF，系統將自動依期別永久歸檔在此！
                    </Text>
                  </View>
                ) : (
                  filteredVaultStatements.map(stmt => {
                    const rule = scopedRules.find(r => r.id === stmt.ruleId || getRuleTargetId(r.id) === stmt.targetId || getRuleTargetId(r.id) === stmt.cardId);
                    const isImg = isImageStatement(stmt);
                    const uploadDateStr = stmt.createdAt ? new Date(stmt.createdAt).toLocaleDateString('zh-TW') : '';
                    return (
                      <View key={stmt.path} style={styles.vaultItemCard}>
                        <View style={styles.vaultItemHeader}>
                          <View style={styles.vaultItemIconBox}>
                            <Text style={{ fontSize: 22 }}>{isImg ? '🖼️' : '📄'}</Text>
                          </View>
                          <View style={{ flex: 1, marginRight: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <View style={styles.vaultCycleBadge}>
                                <Text style={styles.vaultCycleBadgeText}>{stmt.cycleKey} 期</Text>
                              </View>
                              <Text style={styles.vaultRuleName}>
                                🏷️ {rule?.name || '固定帳單'}
                              </Text>
                            </View>
                            <Text style={styles.vaultFileName} numberOfLines={1}>
                              {stmt.originalName}
                            </Text>
                            <Text style={styles.vaultFileMeta}>
                              {isImg ? '圖片帳單' : 'PDF 電子帳單'} · {formatFileSize(stmt.size)} · 歸檔於 {uploadDateStr}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.vaultItemActions}>
                          <TouchableOpacity
                            style={styles.vaultActionPrimary}
                            onPress={() => handleOpenStatement(stmt)}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.vaultActionPrimaryText}>
                              {isImg ? '🖼️ 預覽帳單圖片' : '📄 開啟電子帳單'}
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={styles.vaultActionDanger}
                            onPress={() => handleDeleteStatement(stmt)}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.vaultActionDangerText}>🗑️</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })
                )}
                <View style={{ height: 32 }} />
              </ScrollView>
            </View>
          ) : (
            <>
              {/* Tab 1: 待繳清單 */}
          {activeTab === 'pending' && (
            <View style={styles.tabContent}>
              {/* 月份切換列（限制最多到上個月） */}
              <View style={[styles.monthSelectorRow, isLargeFont && { paddingHorizontal: 8, gap: 4 }]}>
                <TouchableOpacity
                  style={[styles.monthNavButton, isLargeFont && { paddingHorizontal: 4, flexShrink: 0 }, isAtMinMonth && styles.monthNavButtonDisabled]}
                  onPress={handlePrevMonth}
                  disabled={isAtMinMonth}
                  activeOpacity={isAtMinMonth ? 1 : 0.7}
                >
                  <Text style={[styles.monthNavText, isAtMinMonth && styles.monthNavTextDisabled]} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                    {isLargeFont ? '‹ 上月' : '‹ 上個月'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.currentMonthBadge, isLargeFont && { paddingHorizontal: 8, flexShrink: 1, minWidth: 0 }]}
                  onPress={handleResetToCurrentMonth}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Text style={styles.currentMonthText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                      📅 {year} 年 {month} 月
                    </Text>
                    {isCurrentMonth ? (
                      <View style={styles.monthStatusPillCurrent}>
                        <Text style={styles.monthStatusPillTextCurrent} maxFontSizeMultiplier={1.05} numberOfLines={1}>本月</Text>
                      </View>
                    ) : isPastMonth ? (
                      <View style={styles.monthStatusPillPast}>
                        <Text style={styles.monthStatusPillTextPast} maxFontSizeMultiplier={1.05} numberOfLines={1}>補記上期</Text>
                      </View>
                    ) : (
                      <View style={styles.monthStatusPillFuture}>
                        <Text style={styles.monthStatusPillTextFuture} maxFontSizeMultiplier={1.05} numberOfLines={1}>預估未來</Text>
                      </View>
                    )}
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.monthNavButton, isLargeFont && { paddingHorizontal: 4, flexShrink: 0 }]}
                  onPress={handleNextMonth}
                >
                  <Text style={styles.monthNavText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                    {isLargeFont ? '下月 ›' : '下個月 ›'}
                  </Text>
                </TouchableOpacity>
              </View>

              <ScrollView style={styles.scrollView} showsVerticalScrollIndicator={false}>
                {/* 全家模式唯讀提示橫幅 */}
                {!canManage && (
                  <View
                    style={[
                      styles.pastMonthBanner,
                      {
                        backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7',
                        borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
                        marginBottom: 10,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 18 }}>👀</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.pastMonthBannerTitle, { color: isDark ? '#FCD34D' : '#92400E' }]}>全家待繳帳單一覽（純瀏覽模式）</Text>
                        <Text style={[styles.pastMonthBannerSub, { color: isDark ? '#FBBF24' : '#B45309' }]}>在此僅供查看全家固定帳單待繳狀況。如需確認入帳，請切換至「我的」視角。</Text>
                      </View>
                    </View>
                  </View>
                )}

                {/* 補記上期提示橫幅 */}
                {isPastMonth && (
                  <View style={styles.pastMonthBanner}>
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 18 }}>⚠️</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.pastMonthBannerTitle}>正在查看上月（補記歷史帳單模式）</Text>
                        <Text style={styles.pastMonthBannerSub}>若上個月有遺漏的水電或卡費，點選確認即可補記入帳</Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      style={styles.pastMonthBackBtn}
                      onPress={handleResetToCurrentMonth}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.pastMonthBackBtnText}>回到本月 ❯</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* 待確認清單區塊 */}
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionTitle}>
                    {isPastMonth
                      ? `🔔 上期待補記 (${pendingBills.length})`
                      : `🔔 本期待核對 (${pendingBills.length})`}
                  </Text>
                  <Text style={styles.sectionHint}>
                    {isPastMonth ? '補繳上期帳單' : '點選確認即入帳'}
                  </Text>
                </View>

                {pendingBills.length === 0 ? (
                  <View style={styles.emptyStateBox}>
                    <Text style={styles.emptyStateIcon}>🎉</Text>
                    <Text style={styles.emptyStateTitle}>
                      {isPastMonth ? '太棒了！上期無待補記帳單' : '太棒了！本期無待繳帳單'}
                    </Text>
                    <Text style={styles.emptyStateSubtitle}>
                      {year} 年 {month} 月所有週期項目皆已入帳，或當月無雙月繳帳單。
                    </Text>
                    {scopedRules.length === 0 && (
                      <TouchableOpacity
                        style={styles.addRuleQuickButton}
                        onPress={() => setPresetModalVisible(true)}
                      >
                        <Text style={styles.addRuleQuickButtonText}>+ 快速導入常用週期範本</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  pendingBills.map(rule => {
                    const billPeriodDate = periodDateMap.get(rule.id) || selectedDate;
                    const billDueInfo = dueInfoMap.get(rule.id);
                    const dueBadge = getDueStatusBadge(rule, billPeriodDate, billDueInfo);
                    const cat = getCategoryById(rule.category_id);
                    const payer = getMemberById(rule.paid_by);
                    const isFixed = rule.amount_type === 'fixed';
                    const periodLabel = billDueInfo?.periodLabel || getBillPeriodLabel(rule, billPeriodDate);
                    const displayPeriodLabel = rule.is_installment
                      ? periodLabel.replace(/\s*\(第\s*\d+\/\d+\s*期\)\s*$/, '').trim()
                      : periodLabel;
                    const periodKey = billDueInfo?.periodKey || getCurrentPeriodKey(rule, billPeriodDate);
                    const billStmt = getRuleStatementForPeriod(rule.id, periodKey);
                    const instInfo = rule.is_installment ? getInstallmentInfo(rule, billPeriodDate) : null;

                    return (
                      <View key={rule.id} style={styles.billCard}>
                        {/* 狀態與週期徽章列 */}
                        <View style={styles.cardHeaderRow}>
                          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <View style={[styles.dueBadge, { backgroundColor: dueBadge.bg }]}>
                              <Text style={[styles.dueBadgeText, { color: dueBadge.color }]} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                                {dueBadge.text}
                              </Text>
                            </View>
                            {billStmt ? (
                              <TouchableOpacity
                                style={styles.cardAttachedStmtPill}
                                onPress={() => handleOpenStatement(billStmt)}
                                activeOpacity={0.7}
                              >
                                <Text style={styles.cardAttachedStmtPillText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                                  📎 {isImageStatement(billStmt) ? '圖片帳單' : 'PDF 帳單'}
                                </Text>
                              </TouchableOpacity>
                            ) : (
                              <TouchableOpacity
                                style={styles.cardAddStmtPill}
                                onPress={() => handleUploadRuleStatement(rule, periodKey, periodLabel)}
                                activeOpacity={0.7}
                              >
                                <Text style={styles.cardAddStmtPillText} maxFontSizeMultiplier={1.08} numberOfLines={1}>+ 附帳單</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          <Text style={styles.periodLabelText} maxFontSizeMultiplier={1.08} numberOfLines={1}>{displayPeriodLabel}</Text>
                        </View>

                        {/* 主資訊 */}
                        <View style={styles.cardMainRow}>
                          <View style={styles.catIconContainer}>
                            <Text style={styles.catIconEmoji}>{getCategoryIcon(cat?.icon)}</Text>
                          </View>
                          <View style={styles.cardInfoContainer}>
                            <Text style={styles.billNameText} maxFontSizeMultiplier={1.12} numberOfLines={1}>{rule.name}</Text>
                            <View style={styles.tagsRow}>
                              <Text style={styles.tagFreqText}>{getFrequencyBadgeText(rule)}</Text>
                              {payer && (
                                <Text style={styles.tagMemberText}>
                                  {payer.avatar_url || '👤'} {payer.display_name}
                                </Text>
                              )}
                              <Text style={styles.tagCardText}>
                                {getRulePaymentBadge(rule.payment_method, rule.account_id)}
                              </Text>
                            </View>
                          </View>

                          {/* 金額顯示 */}
                          <View style={styles.cardAmountContainer}>
                            {rule.is_installment ? (
                              <>
                                <Text style={styles.fixedAmountText}>
                                  ${rule.default_amount.toLocaleString()}
                                </Text>
                                <View style={[styles.installmentPendingBadge, { marginTop: 3, marginBottom: 1 }]}>
                                  <Text style={styles.installmentPendingBadgeText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                                    📦 分期 {instInfo ? instInfo.labelText : '每期固定'}
                                  </Text>
                                </View>
                                {instInfo && instInfo.remainingInstallments > 0 && (
                                  <Text style={styles.installmentRemainingHint}>
                                    尚欠 {instInfo.remainingInstallments} 期 (${instInfo.remainingAmount.toLocaleString()})
                                  </Text>
                                )}
                              </>
                            ) : isFixed ? (
                              <>
                                <Text style={styles.fixedAmountText}>
                                  ${rule.default_amount.toLocaleString()}
                                </Text>
                                <Text style={styles.amountSubText}>固定金額</Text>
                              </>
                            ) : (
                              <>
                                <Text style={styles.variableAmountTag}>浮動金額</Text>
                                {rule.default_amount > 0 && (
                                  <Text style={styles.variableEstimateText}>
                                    預估 ${rule.default_amount.toLocaleString()}
                                  </Text>
                                )}
                              </>
                            )}
                          </View>
                        </View>

                        {/* 動作按鈕列 */}
                        {canManage ? (
                          <View style={styles.cardActionRow}>
                            <TouchableOpacity
                              style={styles.skipButton}
                              onPress={() => handleSkipBill(rule, billPeriodDate)}
                            >
                              <Text style={styles.skipButtonText}>略過本期</Text>
                            </TouchableOpacity>

                            {rule.is_installment ? (
                              <TouchableOpacity
                                style={styles.recordPrimaryButton}
                                onPress={() => handleQuickRecordFixed(rule, billPeriodDate)}
                              >
                                <Text style={styles.recordPrimaryButtonText}>
                                  ✅ 確認記帳 ({instInfo?.labelText || ''} ${rule.default_amount.toLocaleString()})
                                </Text>
                              </TouchableOpacity>
                            ) : isFixed ? (
                              <TouchableOpacity
                                style={styles.recordPrimaryButton}
                                onPress={() => handleQuickRecordFixed(rule, billPeriodDate)}
                              >
                                <Text style={styles.recordPrimaryButtonText}>
                                  ✅ 確認記帳 (NT${'\u00A0'}{rule.default_amount.toLocaleString()})
                                </Text>
                              </TouchableOpacity>
                            ) : (
                              <TouchableOpacity
                                style={styles.recordVariableButton}
                                onPress={() => handleOpenAmountModal(rule, billPeriodDate)}
                              >
                                <Text style={styles.recordVariableButtonText}>
                                  ⚡ 輸入金額並入帳
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        ) : (
                          <View
                            style={{
                              paddingVertical: 8,
                              paddingHorizontal: 12,
                              backgroundColor: isDark ? colors.background.cardSubtle : '#F3F4F6',
                              borderRadius: 8,
                              marginTop: 8,
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            <Text style={{ fontSize: 13 }}>🔒</Text>
                            <Text style={{ fontSize: 12, color: isDark ? colors.text.muted : '#6B7280', flex: 1 }}>
                              {targetMemberObj && isTargetingOtherMember
                                ? `此為「${targetMemberObj.display_name}」負責之扣繳項目（純瀏覽查看模式；若需代為核對入帳，可至家庭設定啟用管理員模式）`
                                : '全家瀏覽模式僅供查看待繳狀態；若需核對或記帳，請切換至「我的」視角'}
                            </Text>
                          </View>
                        )}
                      </View>
                    );
                  })
                )}

                {/* 本期已入帳/略過清單 */}
                {settledBills.length > 0 && (
                  <View style={styles.settledSection}>
                    <View style={styles.sectionHeaderRow}>
                      <Text style={styles.settledSectionTitle}>
                        {isPastMonth
                          ? `✅ 上期已完成記帳 / 已略過 (${settledBills.length})`
                          : `✅ 本期已完成記帳 / 已略過 (${settledBills.length})`}
                      </Text>
                    </View>

                    {settledBills.map(rule => {
                      const cat = getCategoryById(rule.category_id);
                      const settledKey = getCurrentPeriodKey(rule, selectedDate);
                      const settledPeriodLabel = getBillPeriodLabel(rule, selectedDate);
                      const settledStmt = getRuleStatementForPeriod(rule.id, settledKey);
                      const settledTx = findSettledTransactionForPeriod(transactions, rule, selectedDate);
                      const txDateObj = settledTx ? new Date(settledTx.transacted_at) : null;
                      const txDateValid = txDateObj && !isNaN(txDateObj.getTime());
                      return (
                        <View key={rule.id} style={styles.settledCard}>
                          <View style={styles.settledTopRow}>
                            <Text style={styles.settledIcon}>{getCategoryIcon(cat?.icon)}</Text>
                            <View style={styles.settledInfo}>
                              <Text style={styles.settledName} numberOfLines={1}>{rule.name}</Text>
                              <Text style={styles.settledFreq} numberOfLines={1}>
                                {settledTx
                                  ? `NT$ ${settledTx.amount.toLocaleString()} · ${txDateValid ? `${txDateObj!.getMonth() + 1}/${txDateObj!.getDate()} 入帳` : '已入帳'}`
                                  : `${getFrequencyBadgeText(rule)} · 本期未寫入收支明細`}
                              </Text>
                            </View>
                            <View style={[styles.settledBadge, !settledTx && styles.settledBadgeSkipped]}>
                              <Text style={[styles.settledBadgeText, !settledTx && styles.settledBadgeSkippedText]}>
                                {settledTx ? '已完成' : '已略過'}
                              </Text>
                            </View>
                          </View>

                          {(settledStmt || canManage) && (
                            <View style={styles.settledActionsRow}>
                              {settledStmt ? (
                                <TouchableOpacity
                                  style={styles.settledStmtBtn}
                                  onPress={() => handleOpenStatement(settledStmt)}
                                  activeOpacity={0.7}
                                >
                                  <Text style={styles.settledStmtBtnText} maxFontSizeMultiplier={1.08}>📎 查看帳單</Text>
                                </TouchableOpacity>
                              ) : canManage ? (
                                <TouchableOpacity
                                  style={styles.settledActionBtn}
                                  onPress={() => handleUploadRuleStatement(rule, settledKey, settledPeriodLabel)}
                                  activeOpacity={0.7}
                                >
                                  <Text style={styles.settledActionBtnText} maxFontSizeMultiplier={1.08}>+ 補附帳單</Text>
                                </TouchableOpacity>
                              ) : null}

                              {canManage && settledTx && (
                                <TouchableOpacity
                                  style={styles.settledActionBtnPrimary}
                                  onPress={() => handleOpenEditSettledModal(rule, settledTx, selectedDate)}
                                  activeOpacity={0.7}
                                >
                                  <Text style={styles.settledActionBtnPrimaryText} maxFontSizeMultiplier={1.08}>✏️ 編輯紀錄</Text>
                                </TouchableOpacity>
                              )}

                              {canManage && !settledTx && (
                                <TouchableOpacity
                                  style={styles.settledActionBtnWarn}
                                  onPress={() => handleUndoSettledBill(rule, settledKey, settledPeriodLabel)}
                                  activeOpacity={0.7}
                                >
                                  <Text style={styles.settledActionBtnWarnText} maxFontSizeMultiplier={1.08}>↩️ 還原待繳</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}

                <View style={{ height: 32 }} />
              </ScrollView>
            </View>
          )}

          {/* Tab 2: 規則設定 */}
          {activeTab === 'rules' && (
            <View style={styles.tabContent}>
              {!canManage && (
                <View
                  style={[
                    styles.pastMonthBanner,
                    {
                      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7',
                      borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
                      marginHorizontal: 16,
                      marginTop: 12,
                      marginBottom: 4,
                    },
                  ]}
                >
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ fontSize: 18 }}>👀</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.pastMonthBannerTitle, { color: isDark ? '#FCD34D' : '#92400E' }]}>全家週期規則一覽（純瀏覽模式）</Text>
                      <Text style={[styles.pastMonthBannerSub, { color: isDark ? '#FBBF24' : '#B45309' }]}>在此僅供查看全家扣繳規則。如需新增或管理個人規則，請切換至「我的」視角。</Text>
                    </View>
                  </View>
                </View>
              )}

              {/* 工具列 */}
              {canManage && (
                <View style={styles.rulesActionToolbar}>
                  <TouchableOpacity
                    style={styles.addCustomRuleButton}
                    onPress={() => handleOpenRuleModal()}
                  >
                    <Text style={styles.addCustomRuleButtonText}>+ 新增規則</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.importPresetButton}
                    onPress={() => setPresetModalVisible(true)}
                  >
                    <Text style={styles.importPresetButtonText}>📋 常用範本</Text>
                  </TouchableOpacity>
                </View>
              )}

              <ScrollView style={styles.scrollView} showsVerticalScrollIndicator={false}>
                {scopedRules.length === 0 ? (
                  <View style={styles.emptyStateBox}>
                    <Text style={styles.emptyStateIcon}>💡</Text>
                    <Text style={styles.emptyStateTitle}>尚未設定週期扣款規則</Text>
                    <Text style={styles.emptyStateSubtitle}>
                      設定水費、電費、手機費或房租管理費，每月到期自動產生待繳核對清單！
                    </Text>
                    {canManage && (
                      <TouchableOpacity
                        style={styles.addRuleQuickButton}
                        onPress={() => setPresetModalVisible(true)}
                      >
                        <Text style={styles.addRuleQuickButtonText}>📋 一鍵導入常用範本</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  scopedRules.map(rule => {
                    const cat = getCategoryById(rule.category_id);
                    const payer = getMemberById(rule.paid_by);
                    const isFixed = rule.amount_type === 'fixed';
                    const instInfo = rule.is_installment ? getInstallmentInfo(rule, new Date()) : null;
                    const canEditRule = isDemo || isOwner || (scope === 'my' && isRuleBoundToCurrentUser(rule.paid_by));

                    return (
                      <View
                        key={rule.id}
                        style={[styles.ruleCard, !rule.is_active && styles.ruleCardInactive]}
                      >
                        <View style={styles.ruleCardTopRow}>
                          <View style={styles.ruleCardHeaderLeft}>
                            <Text style={styles.ruleIcon}>{getCategoryIcon(cat?.icon)}</Text>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={styles.ruleNameText}>{rule.name}</Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                                <Text style={styles.ruleFrequencyText}>
                                  {getFrequencyBadgeText(rule)}
                                </Text>
                                {rule.is_installment && (
                                  <View style={styles.installmentRuleTag}>
                                    <Text style={styles.installmentRuleTagText}>
                                      {instInfo?.isCompleted ? '🎉 已結清' : `📦 分期 ${instInfo ? instInfo.labelText : ''}`}
                                    </Text>
                                  </View>
                                )}
                              </View>
                            </View>
                          </View>

                          {/* 啟用開關 */}
                          <View style={styles.ruleSwitchContainer}>
                            <Text style={styles.ruleSwitchLabel}>
                              {rule.is_active ? '啟用中' : (instInfo?.isCompleted ? '已結清' : '已停用')}
                            </Text>
                            <Switch
                              value={rule.is_active}
                              disabled={!canEditRule}
                              onValueChange={val => {
                                updateRecurringRule(rule.id, { is_active: val });
                              }}
                              trackColor={{ false: colors.border.default, true: colors.brand.primaryBorder }}
                              thumbColor={rule.is_active ? colors.brand.primary : colors.text.muted}
                            />
                          </View>
                        </View>

                        {/* 分期付款專屬進度卡 */}
                        {rule.is_installment && instInfo && (
                          <View style={styles.installmentProgressCard}>
                            <View style={styles.installmentProgressHeader}>
                              <Text style={styles.installmentProgressTitle}>
                                {instInfo.isCompleted
                                  ? '🎉 分期已全數結清'
                                  : `分期進度：已繳 ${Math.max(0, instInfo.currentInstallmentNumber - 1)} / ${instInfo.totalInstallments} 期`}
                              </Text>
                              <Text style={styles.installmentProgressPercent}>{instInfo.progressPercent}%</Text>
                            </View>
                            <View style={styles.progressBarTrack}>
                              <View style={[styles.progressBarFill, { width: `${instInfo.progressPercent}%` }]} />
                            </View>
                            <View style={styles.installmentProgressFooter}>
                              <Text style={styles.installmentFooterText}>
                                {instInfo.isCompleted
                                  ? '本分期項目已全額入帳結清，已自動完結除役'
                                  : `尚欠 ${instInfo.remainingInstallments} 期 · 未繳待付 NT$ ${instInfo.remainingAmount.toLocaleString()}`}
                              </Text>
                            </View>
                          </View>
                        )}

                        {/* 規則屬性細節 */}
                        <View style={styles.ruleDetailsGrid}>
                          <View style={styles.ruleDetailItem}>
                            <Text style={styles.ruleDetailLabel}>金額模式：</Text>
                            <Text style={styles.ruleDetailValue}>
                              {rule.is_installment
                                ? `每期固定 NT$ ${rule.default_amount.toLocaleString()} (總額約 NT$ ${(rule.default_amount * (rule.total_installments || 1)).toLocaleString()})`
                                : isFixed
                                ? `固定 NT$ ${rule.default_amount.toLocaleString()}`
                                : `浮動 (參考 $${rule.default_amount.toLocaleString()})`}
                            </Text>
                          </View>

                          {rule.is_installment && rule.installment_start_period && (
                            <View style={styles.ruleDetailItem}>
                              <Text style={styles.ruleDetailLabel}>首期月份：</Text>
                              <Text style={styles.ruleDetailValue}>
                                {rule.installment_start_period} (共 {rule.total_installments} 期)
                              </Text>
                            </View>
                          )}

                          <View style={styles.ruleDetailItem}>
                            <Text style={styles.ruleDetailLabel}>扣繳出資人：</Text>
                            <Text style={styles.ruleDetailValue}>
                              {payer ? `${payer.avatar_url || '👤'} ${payer.display_name}` : '未指定'}
                            </Text>
                          </View>

                          <View style={styles.ruleDetailItem}>
                            <Text style={styles.ruleDetailLabel}>扣繳方式：</Text>
                            <Text style={styles.ruleDetailValue}>
                              {getRulePaymentBadge(rule.payment_method, rule.account_id)}
                            </Text>
                          </View>

                          {!rule.is_installment && rule.frequency === 'bimonthly' && (
                            <View style={styles.ruleDetailItem}>
                              <Text style={styles.ruleDetailLabel}>出帳月份：</Text>
                              <Text style={styles.ruleDetailValue}>
                                {rule.bimonthly_start_month === 1 ? '單數月 (1, 3, 5, 7, 9, 11月)' : '雙數月 (2, 4, 6, 8, 10, 12月)'}
                              </Text>
                            </View>
                          )}
                        </View>

                        {/* 底部按鈕 */}
                        {(() => {
                          const target = getRuleTargetId(rule.id);
                          const ruleStmtCount = statements.filter(s => s.ruleId === rule.id || s.targetId === target || s.cardId === target).length;
                          return (
                            <View style={styles.ruleCardButtonsRow}>
                              <TouchableOpacity
                                style={styles.ruleVaultBtn}
                                onPress={() => {
                                  setVaultFilterRuleId(rule.id);
                                  setShowStatementVault(true);
                                }}
                              >
                                <Text style={styles.ruleVaultBtnText}>
                                  📂 歷年帳單{ruleStmtCount > 0 ? ` (${ruleStmtCount})` : ''}
                                </Text>
                              </TouchableOpacity>

                              {canEditRule && (
                                <TouchableOpacity
                                  style={styles.ruleEditBtn}
                                  onPress={() => handleOpenRuleModal(rule)}
                                >
                                  <Text style={styles.ruleEditBtnText}>✏️ 編輯</Text>
                                </TouchableOpacity>
                              )}

                              {canEditRule && (
                                <TouchableOpacity
                                  style={styles.ruleDeleteBtn}
                                  onPress={() => handleDeleteRule(rule)}
                                >
                                  <Text style={styles.ruleDeleteBtnText}>🗑️ 刪除</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          );
                        })()}
                      </View>
                    );
                  })
                )}

                <View style={{ height: 32 }} />
              </ScrollView>
            </View>
          )}
        </>
      )}

          {/* 週期帳單確認入帳 Modal（支援浮動金額、固定金額、分期付款，預設「今天」為入帳日期優先） */}
          <Modal
            visible={amountModalVisible}
            transparent
            animationType="fade"
            onRequestClose={() => {
              setAmountModalVisible(false);
              setEditingSettledTx(null);
            }}
          >
            <View style={styles.subModalOverlay}>
              <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                style={styles.subModalContainer}
              >
                <View style={styles.subModalHeader}>
                  <Text style={styles.subModalTitle}>
                    {editingSettledTx
                      ? '✏️ 編輯已完成帳單'
                      : targetRuleForAmount?.amount_type === 'variable'
                      ? '⚡ 填寫金額並入帳'
                      : targetRuleForAmount?.is_installment
                      ? '📦 確認分期付款入帳'
                      : '✅ 確認週期帳單入帳'}
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setAmountModalVisible(false);
                      setEditingSettledTx(null);
                    }}
                  >
                    <Text style={styles.subModalClose}>✕</Text>
                  </TouchableOpacity>
                </View>

                {targetRuleForAmount && (() => {
                  const activePeriodDate = targetPeriodDate || selectedDate;
                  const targetPeriodKey = getCurrentPeriodKey(targetRuleForAmount, activePeriodDate);
                  const targetPeriodLabel = getBillPeriodLabel(targetRuleForAmount, activePeriodDate);
                  const currentPeriodStatement = getRuleStatementForPeriod(targetRuleForAmount.id, targetPeriodKey);
                  return (
                  <ScrollView style={{ maxHeight: SCREEN_HEIGHT * 0.7 }} showsVerticalScrollIndicator={false}>
                    <View style={styles.targetRuleCardBox}>
                      <Text style={styles.targetRuleName}>{targetRuleForAmount.name}</Text>
                      <View style={styles.targetRuleMetaRow}>
                        <Text style={styles.targetRulePeriod}>
                          🗓️ 帳單期別：{targetPeriodLabel}
                        </Text>
                        {isPastMonth && !editingSettledTx && (
                          <View style={styles.pastMonthMiniBadge}>
                            <Text style={styles.pastMonthMiniBadgeText}>補記上期</Text>
                          </View>
                        )}
                      </View>
                      <View style={styles.paymentInfoRow}>
                        <Text style={styles.paymentInfoLabel}>扣繳管道：</Text>
                        <Text style={styles.paymentInfoValue}>
                          {editingSettledTx
                            ? getRulePaymentBadge(inputPaymentMethod, inputAccountId)
                            : getRulePaymentBadge(targetRuleForAmount.payment_method, targetRuleForAmount.account_id)}
                        </Text>
                      </View>
                    </View>

                    {/* 金額輸入 / 確認 */}
                    <Text style={styles.formFieldLabel}>
                      {editingSettledTx
                        ? '實付入帳金額 (NT$)'
                        : targetRuleForAmount.amount_type === 'variable'
                        ? '當期應繳金額 (NT$)'
                        : '應繳入帳金額 (NT$)'}{' '}
                      <Text style={{ color: '#EF4444' }}>*</Text>
                    </Text>
                    <View style={styles.amountInputRow}>
                      <Text style={styles.amountPrefix}>NT$</Text>
                      <TextInput
                        style={styles.amountTextInput}
                        keyboardType="numeric"
                        placeholder="請輸入本次帳單金額"
                        placeholderTextColor={colors.text.muted}
                        value={inputAmount}
                        onChangeText={setInputAmount}
                        autoFocus={!editingSettledTx && targetRuleForAmount.amount_type === 'variable'}
                      />
                    </View>

                    {/* 📅 入帳日期選擇（核心新功能：預設今天為優先，可切換預定扣款日或自訂某天） */}
                    <View style={styles.dateSectionHeaderRow}>
                      <Text style={styles.formFieldLabel}>📅 入帳日期（寫入收支明細）</Text>
                      <Text style={styles.selectedDateBadgeText}>
                        {inputDate.getFullYear()} 年 {inputDate.getMonth() + 1} 月 {inputDate.getDate()} 日
                      </Text>
                    </View>
                    <View style={styles.dateChipsRow}>
                      {/* 今天 (預設優先) */}
                      <TouchableOpacity
                        style={[styles.dateChip, dateMode === 'today' && styles.dateChipActive]}
                        onPress={() => {
                          setInputDate(new Date());
                          setDateMode('today');
                        }}
                      >
                        <Text style={[styles.dateChipText, dateMode === 'today' && styles.dateChipTextActive]}>
                          ⚡ 今天 ({now.getMonth() + 1}/{now.getDate()})
                        </Text>
                      </TouchableOpacity>

                      {/* 預定扣款日 */}
                      <TouchableOpacity
                        style={[styles.dateChip, dateMode === 'scheduled' && styles.dateChipActive]}
                        onPress={() => {
                          setInputDate(scheduledDueDate);
                          setDateMode('scheduled');
                        }}
                      >
                        <Text style={[styles.dateChipText, dateMode === 'scheduled' && styles.dateChipTextActive]}>
                          🗓 預定扣款日 ({activePeriodDate.getMonth() + 1}/{Math.min(targetRuleForAmount.due_day || 1, 28)})
                        </Text>
                      </TouchableOpacity>

                      {/* 自訂某天 */}
                      <TouchableOpacity
                        style={[styles.dateChip, dateMode === 'custom' && styles.dateChipActive]}
                        onPress={() => setDatePickerVisible(true)}
                      >
                        <Text style={[styles.dateChipText, dateMode === 'custom' && styles.dateChipTextActive]}>
                          📅 自訂某天{dateMode === 'custom' ? ` (${inputDate.getMonth() + 1}/${inputDate.getDate()})` : '...'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {/* 📎 本期帳單附件（水電瓦斯/固定扣款電子帳單） */}
                        <View style={styles.stmtSectionBox}>
                          <View style={styles.stmtSectionHeaderRow}>
                            <Text style={styles.formFieldLabel}>📎 本期帳單附件 (PDF / 繳費單截圖)</Text>
                            {currentPeriodStatement && (
                              <View style={styles.stmtAttachedBadgeMini}>
                                <Text style={styles.stmtAttachedBadgeMiniText}>已附加</Text>
                              </View>
                            )}
                          </View>

                          {currentPeriodStatement ? (
                            <View style={styles.attachedStmtBar}>
                              <TouchableOpacity
                                style={styles.attachedStmtMain}
                                onPress={() => handleOpenStatement(currentPeriodStatement)}
                                activeOpacity={0.7}
                              >
                                <Text style={{ fontSize: 20, marginRight: 8 }}>
                                  {isImageStatement(currentPeriodStatement) ? '🖼️' : '📄'}
                                </Text>
                                <View style={{ flex: 1 }}>
                                  <Text style={styles.attachedStmtTitle} numberOfLines={1}>
                                    {currentPeriodStatement.originalName}
                                  </Text>
                                  <Text style={styles.attachedStmtMeta}>
                                    {isImageStatement(currentPeriodStatement) ? '圖片帳單' : 'PDF 電子帳單'} · {formatFileSize(currentPeriodStatement.size)} · 點擊查看
                                  </Text>
                                </View>
                              </TouchableOpacity>

                              <View style={styles.attachedStmtActions}>
                                <TouchableOpacity
                                  style={styles.stmtMiniBtn}
                                  onPress={() => handleOpenStatement(currentPeriodStatement)}
                                >
                                  <Text style={styles.stmtMiniBtnPrimaryText}>查看</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={styles.stmtMiniBtn}
                                  onPress={() => handleUploadRuleStatement(targetRuleForAmount, targetPeriodKey, targetPeriodLabel)}
                                  disabled={uploadingStatement}
                                >
                                  <Text style={styles.stmtMiniBtnText}>重傳</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={[styles.stmtMiniBtn, styles.stmtMiniBtnDanger]}
                                  onPress={() => handleDeleteStatement(currentPeriodStatement)}
                                  disabled={uploadingStatement}
                                >
                                  <Text style={styles.stmtMiniBtnDangerText}>🗑️</Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                          ) : (
                            <TouchableOpacity
                              style={styles.uploadStmtBtn}
                              onPress={() => handleUploadRuleStatement(targetRuleForAmount, targetPeriodKey, targetPeriodLabel)}
                              disabled={uploadingStatement}
                              activeOpacity={0.7}
                            >
                              {uploadingStatement ? (
                                <ActivityIndicator size="small" color={colors.brand.primary} />
                              ) : (
                                <>
                                  <Text style={styles.uploadStmtBtnIcon}>📤</Text>
                                  <View style={{ flex: 1 }}>
                                    <Text style={styles.uploadStmtBtnText}>上傳／拍照本期帳單 (PDF 或收據截圖)</Text>
                                    <Text style={styles.uploadStmtBtnSub}>選填 · 自動歸檔至雲端，日後對帳隨時一鍵調閱原單</Text>
                                  </View>
                                </>
                              )}
                            </TouchableOpacity>
                          )}
                        </View>

                    {/* 備註說明 */}
                    <Text style={styles.formFieldLabel}>記帳備註說明</Text>
                    <TextInput
                      style={styles.noteTextInput}
                      placeholder="例如：[台電] 2026年 9~10月期"
                      placeholderTextColor={colors.text.muted}
                      value={inputNote}
                      onChangeText={setInputNote}
                    />

                    {/* 出資人選擇 */}
                    <Text style={styles.formFieldLabel}>出資付款人</Text>
                    <View style={styles.memberChipsRow}>
                      {members.map(m => {
                        const isSelected = inputPaidBy === m.id;
                        return (
                          <TouchableOpacity
                            key={m.id}
                            style={[styles.memberChip, isSelected && styles.memberChipActive]}
                            onPress={() => {
                              setInputPaidBy(m.id);
                              if (editingSettledTx) {
                                setInputAccountId(resolveAccountForMethodAndPayer(inputPaymentMethod, m.id, inputAccountId));
                              }
                            }}
                          >
                            <Text style={styles.memberChipEmoji}>{m.avatar_url || '👤'}</Text>
                            <Text style={[styles.memberChipText, isSelected && styles.memberChipTextActive]}>
                              {m.display_name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {/* 編輯已完成帳單時支援變更該筆明細之扣繳管道與卡片/帳戶 */}
                    {editingSettledTx && (
                      <View style={{ marginTop: 12 }}>
                        {renderPaymentMethodSelector({
                          label: '付款方式',
                          selectedMethod: inputPaymentMethod,
                          selectedAccountId: inputAccountId,
                          paidById: inputPaidBy,
                          onSelectMethod: setInputPaymentMethod,
                          onSelectAccount: setInputAccountId,
                          accountPrefix: '實際扣繳',
                        })}
                      </View>
                    )}

                    {/* 按鈕列 */}
                    <View style={styles.subModalButtonsRow}>
                      <TouchableOpacity
                        style={styles.subModalCancelBtn}
                        onPress={() => {
                          setAmountModalVisible(false);
                          setEditingSettledTx(null);
                        }}
                      >
                        <Text style={styles.subModalCancelText}>取消</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.subModalConfirmBtn}
                        onPress={handleConfirmAmountAndRecord}
                      >
                        <Text style={styles.subModalConfirmText}>
                          {editingSettledTx
                            ? '💾 儲存修改'
                            : targetRuleForAmount.amount_type === 'variable'
                            ? '✅ 確認填寫並入帳'
                            : '✅ 確認記帳入帳'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </ScrollView>
                  );
                })()}
              </KeyboardAvoidingView>
            </View>
          </Modal>

          {/* 📅 自訂入帳日期選取器 */}
          <DatePickerModal
            visible={datePickerVisible}
            onClose={() => setDatePickerVisible(false)}
            selectedDate={inputDate}
            onSelectDate={handleSelectCustomDate}
            title="📅 選擇帳單入帳日期"
            subtitle="可選擇實際扣款日期或自訂記帳日"
          />

          {/* 新增/編輯規則 Modal（緊湊底部抽屜＋頂部雙分頁＋固定操作欄） */}
          <Modal
            visible={ruleModalVisible}
            transparent
            animationType="slide"
            onRequestClose={() => setRuleModalVisible(false)}
          >
            <View style={styles.ruleModalOverlay}>
              <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                style={styles.ruleModalContainer}
              >
                {/* 頂部固定標題列 */}
                <View style={styles.ruleModalHeader}>
                  <Text style={styles.ruleModalTitle} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                    {editingRule ? '✏️ 編輯週期規則' : '➕ 新增週期扣款規則'}
                  </Text>
                  <TouchableOpacity
                    style={styles.ruleModalCloseBtn}
                    onPress={() => setRuleModalVisible(false)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.ruleModalCloseText}>✕</Text>
                  </TouchableOpacity>
                </View>

                {/* 頂部雙分頁膠囊切換（仿五大記帳分頁頭尾識別色） */}
                <View style={styles.ruleModeSelector}>
                  <TouchableOpacity
                    style={[
                      styles.ruleModeTab,
                      !formIsInstallment && { backgroundColor: colors.brand.primary },
                    ]}
                    onPress={() => setFormIsInstallment(false)}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.ruleModeTabText,
                        !formIsInstallment && { color: colors.brand.onPrimary, fontWeight: '700' },
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.12}
                    >
                      🔄 常規週期
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.ruleModeTab,
                      formIsInstallment && { backgroundColor: '#8B5CF6' },
                    ]}
                    onPress={() => {
                      setFormIsInstallment(true);
                      setFormAmountType('fixed');
                      setFormFrequency('monthly');
                    }}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.ruleModeTabText,
                        formIsInstallment && { color: '#FFFFFF', fontWeight: '700' },
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.12}
                    >
                      📦 分期付款
                    </Text>
                  </TouchableOpacity>
                </View>

                <ScrollView
                  style={{ flexShrink: 1 }}
                  contentContainerStyle={styles.ruleScrollContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {/* 卡片 A：醒目金額輸入卡 */}
                  <View style={styles.ruleAmountCard}>
                    {formIsInstallment ? (
                      <>
                        <View style={styles.ruleAmountMainRow}>
                          <Text style={styles.ruleCurrencyPrefix}>NT$</Text>
                          <TextInput
                            style={styles.ruleAmountInput}
                            keyboardType="numeric"
                            value={formDefaultAmount}
                            onChangeText={val => {
                              setFormDefaultAmount(val);
                              const parsedAmt = parseFloat(val);
                              const parsedPeriods = parseInt(formTotalInstallments, 10);
                              if (!isNaN(parsedAmt) && parsedAmt > 0 && !isNaN(parsedPeriods) && parsedPeriods > 0) {
                                setFormTotalPurchaseAmount(String(Math.round(parsedAmt * parsedPeriods)));
                              }
                            }}
                            placeholder="每期金額 (如 3000)"
                            placeholderTextColor={colors.text.muted}
                          />
                          <View
                            style={[
                              styles.ruleInstallmentBadge,
                              {
                                backgroundColor: isDark ? 'rgba(139, 92, 246, 0.22)' : '#F3E8FF',
                                borderColor: isDark ? 'rgba(196, 181, 253, 0.4)' : '#D8B4FE',
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.ruleInstallmentBadgeText,
                                { color: isDark ? '#C4B5FD' : '#7C3AED' },
                              ]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.12}
                            >
                              每期應繳 *
                            </Text>
                          </View>
                        </View>
                        <View style={styles.ruleCardDivider} />
                        <View style={styles.ruleTotalCalcRow}>
                          <Text style={styles.ruleCompactLabelWide} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                            商品總額 (試算)
                          </Text>
                          <View style={styles.ruleTotalInputWrap}>
                            <Text style={styles.ruleTotalCurrency}>NT$</Text>
                            <TextInput
                              style={styles.ruleTotalInput}
                              keyboardType="numeric"
                              value={formTotalPurchaseAmount}
                              onChangeText={handleTotalPurchaseAmountChange}
                              placeholder="選填，例如 36000 自動除期數"
                              placeholderTextColor={colors.text.muted}
                            />
                          </View>
                        </View>
                      </>
                    ) : (
                      <View style={styles.ruleAmountMainRow}>
                        <Text style={styles.ruleCurrencyPrefix}>NT$</Text>
                        <TextInput
                          style={styles.ruleAmountInput}
                          keyboardType="numeric"
                          placeholder={formAmountType === 'fixed' ? '固定金額 (如 599)' : '預估金額 (選填)'}
                          placeholderTextColor={colors.text.muted}
                          value={formDefaultAmount}
                          onChangeText={setFormDefaultAmount}
                          maxFontSizeMultiplier={1.12}
                        />
                        <View style={styles.ruleAmountTypeToggle}>
                          <TouchableOpacity
                            style={[
                              styles.ruleAmountTypePill,
                              formAmountType === 'variable' && styles.ruleAmountTypePillActive,
                            ]}
                            onPress={() => setFormAmountType('variable')}
                            activeOpacity={0.7}
                          >
                            <Text
                              style={[
                                styles.ruleAmountTypeText,
                                formAmountType === 'variable' && styles.ruleAmountTypeTextActive,
                              ]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.1}
                            >
                              ⚡浮動
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.ruleAmountTypePill,
                              formAmountType === 'fixed' && styles.ruleAmountTypePillActive,
                            ]}
                            onPress={() => setFormAmountType('fixed')}
                            activeOpacity={0.7}
                          >
                            <Text
                              style={[
                                styles.ruleAmountTypeText,
                                formAmountType === 'fixed' && styles.ruleAmountTypeTextActive,
                              ]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.1}
                            >
                              📌固定
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    )}
                  </View>

                  {/* 卡片 B：項目名稱與付款機構/店家合併卡 */}
                  <View style={styles.ruleStoreNoteCard}>
                    <View style={styles.ruleInputInner}>
                      <Text style={styles.ruleInputIcon}>🏷️</Text>
                      <TextInput
                        style={styles.ruleInputField}
                        placeholder={
                          formIsInstallment
                            ? '分期商品/項目名稱 *（如 iPhone 16 分期）'
                            : '項目名稱 *（如台電電費、自來水、月租）'
                        }
                        placeholderTextColor={colors.text.muted}
                        value={formName}
                        onChangeText={setFormName}
                      />
                    </View>
                    <View style={styles.ruleInputInner}>
                      <Text style={styles.ruleInputIcon}>🏪</Text>
                      <TextInput
                        style={styles.ruleInputField}
                        placeholder={
                          formIsInstallment
                            ? '發卡銀行 / 商家（選填，如富邦、Apple）'
                            : '付款機構 / 店家（選填，如台電、中華電信）'
                        }
                        placeholderTextColor={colors.text.muted}
                        value={formMerchant}
                        onChangeText={setFormMerchant}
                      />
                    </View>
                  </View>

                  {/* 區塊 C：記帳支出分類（實測寬度動態控制在兩行內＋更多展開） */}
                  <TwoRowCategoryGrid
                    categories={expenseCategories}
                    selectedCategoryId={formCategoryId}
                    onSelectCategory={setFormCategoryId}
                    onPressMore={() => setShowAllRuleCategories(prev => !prev)}
                    alwaysExpandAll={showAllRuleCategories}
                    moreLabel={showAllRuleCategories ? '收起 ▲' : '更多分類 ▾'}
                    measureMoreLabel="更多分類 ▾"
                    gap={6}
                    chipPaddingHorizontal={9}
                    maxFontSizeMultiplier={1.12}
                    containerStyle={styles.ruleCategorySection}
                    gridStyle={styles.ruleCategoryGrid}
                    chipStyle={styles.ruleCategoryChip}
                    getSelectedChipStyle={() => ({
                      backgroundColor: colors.brand.primarySubtle,
                      borderColor: colors.brand.primary,
                    })}
                    chipIconStyle={styles.ruleCategoryChipIcon}
                    chipTextStyle={styles.ruleCategoryChipText}
                    getSelectedChipTextStyle={() => ({
                      color: colors.brand.primaryText,
                      fontWeight: '700',
                    })}
                    moreChipStyle={styles.ruleCategoryMoreChip}
                    moreTextStyle={styles.ruleCategoryMoreText}
                    renderHeader={() => (
                      <Text style={styles.ruleSectionLabel} maxFontSizeMultiplier={1.12}>
                        記帳支出分類
                      </Text>
                    )}
                  />

                  {/* 卡片 D：排程設定合併卡（完全跟隨佈景主題） */}
                  <View style={styles.ruleGroupCard}>
                    {formIsInstallment ? (
                      <>
                        {/* 期數快捷 + 自訂 */}
                        <View style={styles.inlineSelectorRow}>
                          <Text style={styles.inlineSelectorLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                            總期數
                          </Text>
                          <HorizontalScrollView
                            style={styles.inlineSelectorScroll}
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={styles.inlineSelectorChips}
                            keyboardShouldPersistTaps="handled"
                          >
                            {[3, 6, 12, 24, 30, 36].map(periods => {
                              const isSelected = formTotalInstallments === String(periods);
                              return (
                                <TouchableOpacity
                                  key={periods}
                                  style={[
                                    styles.compactOptionChip,
                                    isSelected && styles.compactOptionChipActive,
                                  ]}
                                  onPress={() => handleTotalInstallmentsChange(String(periods))}
                                  activeOpacity={0.7}
                                >
                                  <Text
                                    style={[
                                      styles.compactOptionText,
                                      isSelected && styles.compactOptionTextActive,
                                    ]}
                                    maxFontSizeMultiplier={1.12}
                                  >
                                    {periods}期
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </HorizontalScrollView>
                          <View style={styles.ruleCustomPeriodBox}>
                            <TextInput
                              style={styles.ruleCustomPeriodInput}
                              keyboardType="numeric"
                              value={formTotalInstallments}
                              onChangeText={handleTotalInstallmentsChange}
                              placeholder="12"
                              placeholderTextColor={colors.text.muted}
                            />
                            <Text style={styles.ruleCustomPeriodUnit} maxFontSizeMultiplier={1.1}>期</Text>
                          </View>
                        </View>

                        <View style={styles.ruleCardDivider} />

                        {/* 首期月份 與 起始期數 */}
                        <View style={styles.ruleTwoColRow}>
                          <View style={styles.ruleColLeft}>
                            <Text style={styles.ruleInlineSubLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                              首期 (YYYY-MM)
                            </Text>
                            <TextInput
                              style={styles.ruleCompactTextInput}
                              value={formInstallmentStartPeriod}
                              onChangeText={setFormInstallmentStartPeriod}
                              placeholder="2026-10"
                              placeholderTextColor={colors.text.muted}
                            />
                          </View>
                          <View style={styles.ruleColRight}>
                            <Text style={styles.ruleInlineSubLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                              起始期數
                            </Text>
                            <TextInput
                              style={[styles.ruleCompactTextInput, { textAlign: 'center', fontWeight: '700' }]}
                              keyboardType="numeric"
                              value={formCurrentInstallment}
                              onChangeText={setFormCurrentInstallment}
                              placeholder="1"
                              placeholderTextColor={colors.text.muted}
                            />
                          </View>
                        </View>
                      </>
                    ) : (
                      <>
                        {/* 扣繳週期頻率 */}
                        <View style={styles.inlineSelectorRow}>
                          <Text style={styles.inlineSelectorLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                            扣款週期
                          </Text>
                          <View style={styles.ruleFreqGrid}>
                            {(
                              [
                                { id: 'monthly', label: '每月' },
                                { id: 'bimonthly', label: '雙月' },
                                { id: 'quarterly', label: '每季' },
                                { id: 'yearly', label: '每年' },
                              ] as const
                            ).map(opt => {
                              const isSelected = formFrequency === opt.id;
                              return (
                                <TouchableOpacity
                                  key={opt.id}
                                  style={[styles.ruleFreqBtn, isSelected && styles.compactOptionChipActive]}
                                  onPress={() => setFormFrequency(opt.id)}
                                  activeOpacity={0.7}
                                >
                                  <Text
                                    style={[
                                      styles.compactOptionText,
                                      isSelected && styles.compactOptionTextActive,
                                    ]}
                                    numberOfLines={1}
                                    maxFontSizeMultiplier={1.12}
                                  >
                                    {opt.label}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>

                        {/* 雙月出帳月份單行二選一（移除舊版鮮綠大框，全面跟隨佈景主題） */}
                        {formFrequency === 'bimonthly' && (
                          <>
                            <View style={styles.ruleCardDivider} />
                            <View style={styles.inlineSelectorRow}>
                              <Text style={styles.inlineSelectorLabel} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                                出帳月份
                              </Text>
                              <View style={styles.ruleBimonthlyRow}>
                                <TouchableOpacity
                                  style={[
                                    styles.ruleBimonthlyBtn,
                                    formBimonthlyStartMonth === 1 && styles.compactOptionChipActive,
                                  ]}
                                  onPress={() => setFormBimonthlyStartMonth(1)}
                                  activeOpacity={0.7}
                                >
                                  <Text
                                    style={[
                                      styles.ruleBimonthlyText,
                                      formBimonthlyStartMonth === 1 && styles.compactOptionTextActive,
                                    ]}
                                    numberOfLines={1}
                                    maxFontSizeMultiplier={1.08}
                                  >
                                    單數月 (1,3,5...)
                                  </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={[
                                    styles.ruleBimonthlyBtn,
                                    formBimonthlyStartMonth === 2 && styles.compactOptionChipActive,
                                  ]}
                                  onPress={() => setFormBimonthlyStartMonth(2)}
                                  activeOpacity={0.7}
                                >
                                  <Text
                                    style={[
                                      styles.ruleBimonthlyText,
                                      formBimonthlyStartMonth === 2 && styles.compactOptionTextActive,
                                    ]}
                                    numberOfLines={1}
                                    maxFontSizeMultiplier={1.08}
                                  >
                                    雙數月 (2,4,6...)
                                  </Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                          </>
                        )}
                      </>
                    )}

                    <View style={styles.ruleCardDivider} />

                    {/* 每月扣款 / 帳單截止日 */}
                    <View style={styles.inlineSelectorRow}>
                      <Text style={styles.inlineSelectorLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                        扣款日
                      </Text>
                      <View style={styles.ruleDayStepper}>
                        <TouchableOpacity
                          style={styles.ruleDayAdjustBtn}
                          onPress={() => setFormDueDay(prev => Math.max(1, prev - 1))}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.ruleDayAdjustText}>-</Text>
                        </TouchableOpacity>
                        <View style={styles.ruleDayDisplayBox}>
                          <Text style={styles.ruleDayDisplayText} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                            {formDueDay}號
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.ruleDayAdjustBtn}
                          onPress={() => setFormDueDay(prev => Math.min(31, prev + 1))}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.ruleDayAdjustText}>+</Text>
                        </TouchableOpacity>
                      </View>
                      <HorizontalScrollView
                        style={styles.inlineSelectorScroll}
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.inlineSelectorChips}
                        keyboardShouldPersistTaps="handled"
                      >
                        {[5, 10, 15, 20, 25].map(day => {
                          const isSelected = formDueDay === day;
                          return (
                            <TouchableOpacity
                              key={day}
                              style={[
                                styles.compactOptionChip,
                                isSelected && styles.compactOptionChipActive,
                              ]}
                              onPress={() => setFormDueDay(day)}
                              activeOpacity={0.7}
                            >
                              <Text
                                style={[
                                  styles.compactOptionText,
                                  isSelected && styles.compactOptionTextActive,
                                ]}
                                maxFontSizeMultiplier={1.12}
                              >
                                {day}號
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </HorizontalScrollView>
                    </View>

                    {formIsInstallment && (
                      <Text style={styles.ruleInstallmentFootHint} maxFontSizeMultiplier={1.12}>
                        💡 繳滿最後一期將祝賀並自動完結除役，免手動刪除
                      </Text>
                    )}
                  </View>

                  {/* 卡片 E：出資人 ＋ 付款方式 ＋ 扣繳卡片合併卡（100% 仿五大分頁 payerMethodCard） */}
                  <View style={styles.ruleGroupCard}>
                    <View style={styles.inlineSelectorRow}>
                      <Text style={styles.inlineSelectorLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                        出資人
                      </Text>
                      <HorizontalScrollView
                        style={styles.inlineSelectorScroll}
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.inlineSelectorChips}
                        keyboardShouldPersistTaps="handled"
                      >
                        {members.map(m => {
                          if (!isOwner && scope === 'my' && !isRuleBoundToCurrentUser(m.id)) {
                            return null;
                          }
                          const isSelected = formPaidBy === m.id;
                          return (
                            <TouchableOpacity
                              key={m.id}
                              style={[styles.payerChipCompact, isSelected && styles.payerChipCompactActive]}
                              onPress={() => {
                                setFormPaidBy(m.id);
                                setFormAccountId(resolveAccountForMethodAndPayer(formPaymentMethod, m.id, formAccountId));
                              }}
                              activeOpacity={0.7}
                            >
                              <Text style={styles.payerChipCompactEmoji}>{m.avatar_url || '👤'}</Text>
                              <Text
                                style={[styles.payerChipCompactText, isSelected && styles.payerChipCompactTextActive]}
                                maxFontSizeMultiplier={1.12}
                              >
                                {m.display_name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </HorizontalScrollView>
                    </View>

                    <View style={styles.ruleCardDivider} />

                    {renderPaymentMethodSelector({
                      label: '付款方式',
                      selectedMethod: formPaymentMethod,
                      selectedAccountId: formAccountId,
                      paidById: formPaidBy,
                      onSelectMethod: setFormPaymentMethod,
                      onSelectAccount: setFormAccountId,
                      accountPrefix: '自動扣繳',
                    })}
                  </View>
                </ScrollView>

                {/* 底部固定操作欄（Sticky Footer） */}
                <View style={styles.ruleStickyFooter}>
                  <View style={styles.ruleFooterSwitchWrap}>
                    <Text style={styles.ruleFooterSwitchLabel} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                      🔔 提醒
                    </Text>
                    <Switch
                      value={formIsActive}
                      onValueChange={setFormIsActive}
                      trackColor={{ false: colors.border.default, true: colors.brand.primaryBorder }}
                      thumbColor={formIsActive ? colors.brand.primary : colors.text.muted}
                    />
                  </View>

                  <TouchableOpacity
                    style={styles.ruleFooterCancelBtn}
                    onPress={() => setRuleModalVisible(false)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.ruleFooterCancelText} numberOfLines={1} maxFontSizeMultiplier={1.12}>
                      取消
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.ruleFooterSaveBtn,
                      { backgroundColor: formIsInstallment ? '#8B5CF6' : colors.brand.primary },
                    ]}
                    onPress={handleSaveRule}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.ruleFooterSaveText,
                        { color: formIsInstallment ? '#FFFFFF' : colors.brand.onPrimary },
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.12}
                    >
                      💾 儲存規則
                    </Text>
                  </TouchableOpacity>
                </View>
              </KeyboardAvoidingView>
            </View>
          </Modal>

          {/* 常用範本快速導入 Modal */}
          <Modal
            visible={presetModalVisible}
            transparent
            animationType="fade"
            onRequestClose={() => setPresetModalVisible(false)}
          >
            <View style={styles.subModalOverlay}>
              <View style={[styles.subModalContainer, { maxHeight: SCREEN_HEIGHT * 0.75 }]}>
                <View style={styles.subModalHeader}>
                  <Text style={styles.subModalTitle}>📋 常用週期扣款範本</Text>
                  <TouchableOpacity onPress={() => setPresetModalVisible(false)}>
                    <Text style={styles.subModalClose}>✕</Text>
                  </TouchableOpacity>
                </View>

                <ScrollView showsVerticalScrollIndicator={false}>
                  <Text style={styles.presetIntroText}>
                    點選範本即可快速代入設定，並支援自訂金額、出資人與卡片：
                  </Text>

                  {DEFAULT_RECURRING_PRESETS.map((preset, index) => {
                    const isBimonthly = preset.frequency === 'bimonthly';
                    const freqText = isBimonthly
                      ? (preset as any).bimonthly_start_month === 1
                        ? '雙月繳 (單數月出帳)'
                        : '雙月繳 (雙數月出帳)'
                      : '每月繳';

                    return (
                      <TouchableOpacity
                        key={index}
                        style={styles.presetItemCard}
                        onPress={() => handleApplyPreset(preset)}
                      >
                        <View style={styles.presetItemLeft}>
                          <Text style={styles.presetItemName}>{preset.name}</Text>
                          <Text style={styles.presetItemSub}>
                            {freqText} • {preset.due_day} 號扣款 • {preset.amount_type === 'fixed' ? `固定 $${preset.default_amount}` : `浮動 (預估 $${preset.default_amount})`}
                          </Text>
                        </View>
                        <View style={styles.presetApplyBtn}>
                          <Text style={styles.presetApplyBtnText}>+ 代入</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            </View>
          </Modal>
        </View>
      </View>

      {/* 🖼️ 圖片格式電子帳單全螢幕預覽彈窗 */}
      <Modal
        visible={!!previewImageStatement}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageStatement(null)}
      >
        <View style={styles.imgPreviewOverlay}>
          <View style={styles.imgPreviewHeader}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.imgPreviewTitle} numberOfLines={1}>
                {previewImageStatement?.originalName || '帳單附件預覽'}
              </Text>
              <Text style={styles.imgPreviewSub}>
                {previewImageStatement?.cycleKey} 期帳單 · {formatFileSize(previewImageStatement?.size)}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.imgPreviewCloseBtn}
              onPress={() => setPreviewImageStatement(null)}
            >
              <Text style={styles.imgPreviewCloseText}>✕ 關閉</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.imgPreviewBody}>
            {!!previewImageStatement?.publicUrl && (
              <Image
                source={{ uri: previewImageStatement.publicUrl }}
                style={styles.imgPreviewImage}
                resizeMode="contain"
              />
            )}
          </View>

          <View style={styles.imgPreviewFooter}>
            <TouchableOpacity
              style={styles.imgPreviewExternalBtn}
              onPress={() => {
                if (!previewImageStatement?.publicUrl) return;
                if (Platform.OS === 'web' && typeof window !== 'undefined') {
                  window.open(previewImageStatement.publicUrl, '_blank', 'noopener,noreferrer');
                } else {
                  Linking.openURL(previewImageStatement.publicUrl).catch(() => {});
                }
              }}
            >
              <Text style={styles.imgPreviewExternalText}>🌐 於瀏覽器開啟原圖 / 下載檔案</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'flex-end',
  },
  modalContainer: {
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    minHeight: SCREEN_HEIGHT * 0.6,
    flex: 1,
    paddingTop: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    paddingBottom: 10,
  },
  headerTitleContainer: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text.primary,
  },
  headerSubtitle: {
    fontSize: 13,
    color: colors.text.muted,
    marginTop: 2,
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: isDark ? colors.border.default : '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },
  closeButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  tabBar: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    marginBottom: 12,
    gap: 12,
  },
  tabItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  tabItemActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  tabText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  tabTextActive: {
    color: colors.brand.onPrimary,
  },
  tabBadge: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    marginLeft: 6,
  },
  tabBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  tabContent: {
    flex: 1,
    paddingHorizontal: 16,
  },
  monthSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  monthNavButton: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  monthNavText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  currentMonthBadge: {
    paddingVertical: 4,
    paddingHorizontal: 12,
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 8,
  },
  currentMonthText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  scrollView: {
    flex: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.primary,
  },
  sectionHint: {
    fontSize: 12,
    color: colors.text.muted,
  },
  emptyStateBox: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    marginTop: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  emptyStateIcon: {
    fontSize: 40,
    marginBottom: 8,
  },
  emptyStateTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 4,
  },
  emptyStateSubtitle: {
    fontSize: 13,
    color: colors.text.muted,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  addRuleQuickButton: {
    backgroundColor: colors.brand.primary,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
  },
  addRuleQuickButtonText: {
    color: colors.brand.onPrimary,
    fontWeight: '600',
    fontSize: 14,
  },
  billCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    elevation: 1,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  dueBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  dueBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  periodLabelText: {
    fontSize: 12,
    color: colors.text.muted,
    fontWeight: '500',
    flexShrink: 0,
  },
  cardMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  catIconContainer: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  catIconEmoji: {
    fontSize: 22,
  },
  cardInfoContainer: {
    flex: 1,
  },
  billNameText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 4,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagFreqText: {
    fontSize: 11,
    color: colors.text.secondary,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tagMemberText: {
    fontSize: 11,
    color: colors.text.secondary,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tagCardText: {
    fontSize: 11,
    color: isDark ? '#60A5FA' : '#1D4ED8',
    backgroundColor: isDark ? 'rgba(37, 99, 235, 0.15)' : '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  cardAmountContainer: {
    alignItems: 'flex-end',
    marginLeft: 8,
  },
  fixedAmountText: {
    fontSize: 17,
    fontWeight: '800',
    color: isDark ? '#F87171' : '#DC2626',
  },
  amountSubText: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  variableAmountTag: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#D97706',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  variableEstimateText: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  cardActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border.default,
    paddingTop: 10,
  },
  skipButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
  },
  skipButtonText: {
    fontSize: 13,
    color: colors.text.muted,
    fontWeight: '600',
  },
  recordPrimaryButton: {
    flex: 1,
    backgroundColor: '#10B981',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordPrimaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
    textAlign: 'center',
  },
  recordVariableButton: {
    flex: 1,
    backgroundColor: colors.brand.primary,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordVariableButtonText: {
    color: colors.brand.onPrimary,
    fontWeight: '700',
    fontSize: 13,
    textAlign: 'center',
  },
  settledSection: {
    marginTop: 16,
  },
  settledSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.muted,
  },
  settledCard: {
    flexDirection: 'column',
    backgroundColor: colors.background.modal,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 8,
  },
  settledTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  settledIcon: {
    fontSize: 18,
    marginRight: 10,
  },
  settledInfo: {
    flex: 1,
    marginRight: 8,
  },
  settledName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  settledFreq: {
    fontSize: 11.5,
    color: colors.text.muted,
    marginTop: 2,
  },
  settledBadge: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  settledBadgeText: {
    fontSize: 11,
    color: isDark ? '#4ADE80' : '#15803D',
    fontWeight: '600',
  },
  settledBadgeSkipped: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7',
  },
  settledBadgeSkippedText: {
    color: isDark ? '#FBBF24' : '#B45309',
  },
  settledActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
  },
  settledActionBtn: {
    backgroundColor: isDark ? 'rgba(148, 163, 184, 0.12)' : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(148, 163, 184, 0.3)' : '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  settledActionBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  settledActionBtnPrimary: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  settledActionBtnPrimaryText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  settledActionBtnWarn: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  settledActionBtnWarnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#B45309',
  },
  // 規則管理樣式
  rulesActionToolbar: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  addCustomRuleButton: {
    flex: 1,
    backgroundColor: colors.brand.primary,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  addCustomRuleButtonText: {
    color: colors.brand.onPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  importPresetButton: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
  },
  importPresetButtonText: {
    color: colors.text.secondary,
    fontSize: 14,
    fontWeight: '600',
  },
  ruleCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  ruleCardInactive: {
    opacity: 0.6,
    backgroundColor: colors.background.modal,
  },
  ruleCardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  ruleCardHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  ruleIcon: {
    fontSize: 24,
    flexShrink: 0,
  },
  ruleNameText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text.primary,
  },
  ruleFrequencyText: {
    fontSize: 12,
    color: colors.text.muted,
    marginTop: 2,
  },
  ruleSwitchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  ruleSwitchLabel: {
    fontSize: 11,
    color: colors.text.muted,
  },
  ruleDetailsGrid: {
    backgroundColor: colors.background.modal,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
    gap: 6,
  },
  ruleDetailItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  ruleDetailLabel: {
    fontSize: 12,
    color: colors.text.muted,
    minWidth: 80,
    flexShrink: 0,
    marginRight: 6,
  },
  ruleDetailValue: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.primary,
    flex: 1,
  },
  ruleCardButtonsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  ruleEditBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: isDark ? 'rgba(37, 99, 235, 0.15)' : '#EFF6FF',
  },
  ruleEditBtnText: {
    fontSize: 12,
    color: isDark ? '#60A5FA' : '#2563EB',
    fontWeight: '600',
  },
  ruleDeleteBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEE2E2',
  },
  ruleDeleteBtnText: {
    fontSize: 12,
    color: isDark ? '#F87171' : '#DC2626',
    fontWeight: '600',
  },
  // Sub Modal
  subModalOverlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 16,
  },
  subModalContainer: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    maxHeight: SCREEN_HEIGHT * 0.8,
  },
  subModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  subModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text.primary,
  },
  subModalClose: {
    fontSize: 18,
    color: colors.text.muted,
    fontWeight: '700',
    padding: 4,
  },
  targetRuleName: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 4,
  },
  targetRulePeriod: {
    fontSize: 13,
    color: colors.brand.primaryText,
    fontWeight: '600',
    marginBottom: 14,
  },
  formFieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.secondary,
    marginBottom: 6,
    marginTop: 10,
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.brand.primary,
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: colors.brand.primarySubtle,
  },
  amountPrefix: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.brand.primaryText,
    marginRight: 8,
  },
  amountTextInput: {
    flex: 1,
    fontSize: 20,
    fontWeight: '700',
    color: colors.text.primary,
    paddingVertical: 10,
  },
  noteTextInput: {
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    color: colors.text.primary,
  },
  formTextInput: {
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    color: colors.text.primary,
  },
  memberChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  memberChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  memberChipEmoji: {
    fontSize: 14,
    marginRight: 6,
  },
  memberChipText: {
    fontSize: 13,
    color: colors.text.secondary,
  },
  memberChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  subModalButtonsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  subModalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    alignItems: 'center',
  },
  subModalCancelText: {
    fontSize: 14,
    color: colors.text.muted,
    fontWeight: '600',
  },
  subModalConfirmBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: colors.brand.primary,
    alignItems: 'center',
  },
  subModalConfirmText: {
    fontSize: 14,
    color: colors.brand.onPrimary,
    fontWeight: '700',
  },
  // 新增/編輯規則緊湊底部抽屜與五大分頁同款樣式
  ruleModalOverlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  ruleModalContainer: {
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '92%',
    paddingTop: 14,
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderTopWidth: isDark ? 1 : 0,
    borderColor: colors.border.default,
  },
  ruleModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  ruleModalTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    color: colors.text.primary,
    marginRight: 8,
  },
  ruleModalCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: isDark ? colors.border.default : '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleModalCloseText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  ruleModeSelector: {
    flexDirection: 'row',
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
    width: '100%',
  },
  ruleModeTab: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  ruleModeTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  ruleScrollContent: {
    paddingBottom: 8,
  },
  ruleAmountCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
  },
  ruleAmountMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    minHeight: 40,
  },
  ruleCurrencyPrefix: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  ruleAmountInput: {
    flex: 1,
    minWidth: 115,
    fontSize: 20,
    fontWeight: '700',
    color: colors.text.primary,
    paddingVertical: 2,
    paddingHorizontal: 0,
  },
  ruleAmountTypeToggle: {
    flexDirection: 'row',
    backgroundColor: colors.background.card,
    borderRadius: 8,
    padding: 2,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 2,
    flexShrink: 0,
  },
  ruleAmountTypePill: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  ruleAmountTypePillActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  ruleAmountTypeText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  ruleAmountTypeTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  ruleInstallmentBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    flexShrink: 0,
  },
  ruleInstallmentBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  ruleTotalCalcRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ruleCompactLabelWide: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    flexShrink: 0,
  },
  ruleTotalInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 34,
  },
  ruleTotalCurrency: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.muted,
    marginRight: 4,
  },
  ruleTotalInput: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.primary,
    paddingVertical: 0,
  },
  ruleCardDivider: {
    height: 1,
    backgroundColor: colors.border.default,
    marginVertical: 7,
  },
  ruleStoreNoteCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 8,
    marginBottom: 8,
    gap: 6,
  },
  ruleInputInner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 38,
  },
  ruleInputIcon: {
    fontSize: 14,
    marginRight: 6,
    color: colors.text.secondary,
  },
  ruleInputField: {
    flex: 1,
    fontSize: 13.5,
    color: colors.text.primary,
    paddingVertical: 0,
  },
  ruleCategorySection: {
    marginBottom: 8,
  },
  ruleSectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    marginBottom: 6,
  },
  ruleCategoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  ruleCategoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  ruleCategoryChipIcon: {
    fontSize: 13,
    marginRight: 4,
  },
  ruleCategoryChipText: {
    fontSize: 12,
    color: colors.text.primary,
    fontWeight: '500',
  },
  ruleCategoryMoreChip: {
    borderStyle: 'dashed',
  },
  ruleCategoryMoreText: {
    fontSize: 12,
    color: colors.brand.primaryText,
    fontWeight: '600',
  },
  ruleGroupCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 8,
    marginBottom: 8,
  },
  inlineSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineSelectorLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    width: 66,
    flexShrink: 0,
    includeFontPadding: false,
  },
  inlineSelectorScroll: {
    flex: 1,
    minWidth: 0,
  },
  inlineSelectorChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 1,
  },
  compactOptionChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  compactOptionChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  compactOptionText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  compactOptionTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  ruleFreqGrid: {
    flex: 1,
    flexDirection: 'row',
    gap: 5,
  },
  ruleFreqBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleBimonthlyRow: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
  },
  ruleBimonthlyBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleBimonthlyText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  ruleDayStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  ruleDayAdjustBtn: {
    width: 28,
    height: 30,
    borderRadius: 7,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleDayAdjustText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  ruleDayDisplayBox: {
    paddingHorizontal: 8,
    height: 30,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 7,
    marginHorizontal: 3,
  },
  ruleDayDisplayText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  ruleCustomPeriodBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 6,
    height: 30,
    flexShrink: 0,
  },
  ruleCustomPeriodInput: {
    width: 32,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
    textAlign: 'center',
    paddingVertical: 0,
  },
  ruleCustomPeriodUnit: {
    fontSize: 11.5,
    color: colors.text.muted,
    marginLeft: 2,
  },
  ruleTwoColRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  ruleColLeft: {
    flex: 1.35,
  },
  ruleColRight: {
    flex: 0.75,
  },
  ruleInlineSubLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.secondary,
    marginBottom: 4,
  },
  ruleCompactTextInput: {
    backgroundColor: colors.background.input,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 34,
    fontSize: 13,
    color: colors.text.primary,
  },
  ruleInstallmentFootHint: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 7,
    textAlign: 'center',
  },
  payerChipCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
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
  payerChipCompactEmoji: {
    fontSize: 13,
  },
  payerChipCompactText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.primary,
  },
  payerChipCompactTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  methodChipCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 4,
  },
  methodChipEmoji: {
    fontSize: 13,
  },
  methodChipText: {
    fontSize: 12,
    color: colors.text.primary,
    fontWeight: '500',
  },
  subCardBox: {
    backgroundColor: colors.background.modal,
    borderRadius: 10,
    padding: 8,
    marginTop: 8,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  subCardLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.muted,
    marginBottom: 6,
  },
  noCardHint: {
    fontSize: 12,
    color: colors.text.muted,
    lineHeight: 17,
  },
  horizontalCardsScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 1,
  },
  accountCardChip: {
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
  accountCardChipUnsetActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  accountCardIcon: {
    fontSize: 15,
  },
  accountCardName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.primary,
  },
  accountCardUnsetTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  accountCardSub: {
    fontSize: 10,
    color: colors.text.muted,
    marginTop: 1,
  },
  ruleStickyFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border.default,
  },
  ruleFooterSwitchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginRight: 'auto',
  },
  ruleFooterSwitchLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.primary,
  },
  ruleFooterCancelBtn: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleFooterCancelText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  ruleFooterSaveBtn: {
    flex: 1,
    maxWidth: 190,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleFooterSaveText: {
    fontSize: 14,
    fontWeight: '700',
  },
  presetIntroText: {
    fontSize: 13,
    color: colors.text.muted,
    marginBottom: 12,
    lineHeight: 18,
  },
  presetItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.background.modal,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  presetItemLeft: {
    flex: 1,
  },
  presetItemName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 2,
  },
  presetItemSub: {
    fontSize: 11,
    color: colors.text.muted,
  },
  presetApplyBtn: {
    backgroundColor: colors.brand.primary,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginLeft: 10,
  },
  presetApplyBtnText: {
    color: colors.brand.onPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  // 待繳清單分期專屬樣式
  installmentPendingBadge: {
    backgroundColor: isDark ? 'rgba(147, 51, 234, 0.15)' : '#F3E8FF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  installmentPendingBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#C084FC' : '#7E22CE',
  },
  installmentRemainingHint: {
    fontSize: 10,
    color: isDark ? '#C084FC' : '#7E22CE',
    fontWeight: '600',
    marginTop: 2,
  },
  // 規則清單分期進度卡
  installmentRuleTag: {
    backgroundColor: isDark ? 'rgba(147, 51, 234, 0.15)' : '#F3E8FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  installmentRuleTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#C084FC' : '#7E22CE',
  },
  installmentProgressCard: {
    backgroundColor: isDark ? 'rgba(147, 51, 234, 0.15)' : '#FAF5FF',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(147, 51, 234, 0.35)' : '#E9D5FF',
  },
  installmentProgressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  installmentProgressTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#C084FC' : '#6B21A8',
  },
  installmentProgressPercent: {
    fontSize: 12,
    fontWeight: '800',
    color: '#9333EA',
  },
  progressBarTrack: {
    height: 7,
    backgroundColor: isDark ? 'rgba(147, 51, 234, 0.15)' : '#E9D5FF',
    borderRadius: 4,
    overflow: 'hidden',
    marginBottom: 6,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#9333EA',
    borderRadius: 4,
  },
  installmentProgressFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  installmentFooterText: {
    fontSize: 11,
    color: isDark ? '#C084FC' : '#7E22CE',
    fontWeight: '500',
  },
  // 月份導航禁用與狀態標籤
  monthNavButtonDisabled: {
    opacity: 0.35,
  },
  monthNavTextDisabled: {
    color: colors.text.muted,
  },
  monthStatusPillCurrent: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#DCFCE7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  monthStatusPillTextCurrent: {
    fontSize: 11,
    color: isDark ? '#4ADE80' : '#166534',
    fontWeight: '700',
  },
  monthStatusPillPast: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  monthStatusPillTextPast: {
    fontSize: 11,
    color: isDark ? '#FBBF24' : '#92400E',
    fontWeight: '700',
  },
  monthStatusPillFuture: {
    backgroundColor: isDark ? 'rgba(79, 70, 229, 0.15)' : '#E0E7FF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  monthStatusPillTextFuture: {
    fontSize: 11,
    color: isDark ? '#818CF8' : '#3730A3',
    fontWeight: '700',
  },
  // 補記上期警示橫幅
  pastMonthBanner: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pastMonthBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
  },
  pastMonthBannerSub: {
    fontSize: 11,
    color: isDark ? '#FBBF24' : '#B45309',
    marginTop: 2,
  },
  pastMonthBackBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginLeft: 8,
  },
  pastMonthBackBtnText: {
    fontSize: 12,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  // 入帳彈窗卡片與日期區塊
  targetRuleCardBox: {
    backgroundColor: colors.background.modal,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  targetRuleMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    flexWrap: 'wrap',
  },
  pastMonthMiniBadge: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
  },
  pastMonthMiniBadgeText: {
    fontSize: 10,
    color: isDark ? '#FBBF24' : '#B45309',
    fontWeight: '700',
  },
  dateSectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 6,
  },
  selectedDateBadgeText: {
    fontSize: 12,
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  dateChipsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  dateChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  dateChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  dateChipText: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  dateChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  paymentInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  paymentInfoLabel: {
    fontSize: 12,
    color: colors.text.muted,
    fontWeight: '500',
  },
  paymentInfoValue: {
    fontSize: 12,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  quickSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  quickSwitchHalfBtn: {
    flex: 1,
    width: undefined,
    paddingHorizontal: 10,
  },
  quickSwitchBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  quickSwitchPendingAlertBtn: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
    borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FECACA',
  },
  quickSwitchPendingAlertText: {
    color: isDark ? '#FCA5A5' : '#DC2626',
  },
  quickSwitchBadge: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 9,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickSwitchBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '700',
  },
  vaultToggleBtn: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  vaultToggleBtnActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  vaultToggleBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  vaultToggleBtnTextActive: {
    color: colors.brand.onPrimary,
  },
  cardAttachedStmtPill: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  cardAttachedStmtPillText: {
    fontSize: 11,
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  cardAddStmtPill: {
    backgroundColor: colors.background.modal,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderStyle: 'dashed',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  cardAddStmtPillText: {
    fontSize: 11,
    color: colors.text.muted,
    fontWeight: '600',
  },
  settledStmtBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  settledStmtBtnText: {
    fontSize: 11.5,
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  vaultUploadSection: {
    marginBottom: 10,
  },
  vaultUploadToggleBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  vaultUploadToggleBtnActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  vaultUploadToggleBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  vaultUploadToggleBtnTextActive: {
    color: colors.brand.primaryText,
  },
  vaultUploadPanel: {
    marginTop: 8,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 12,
    padding: 12,
  },
  vaultUploadLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.secondary,
    marginBottom: 6,
  },
  vaultUploadMonthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: isDark ? colors.background.modal : '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginBottom: 10,
    gap: 8,
  },
  vaultUploadMonthNavBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
  },
  vaultUploadMonthNavText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  vaultUploadMonthCenter: {
    flex: 1,
    alignItems: 'center',
  },
  vaultUploadMonthText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  vaultUploadPeriodHint: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  vaultUploadSubmitBtn: {
    backgroundColor: colors.brand.primary,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vaultUploadSubmitBtnText: {
    color: colors.brand.onPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  stmtSectionBox: {
    backgroundColor: colors.background.modal,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 14,
    padding: 12,
    marginTop: 10,
    marginBottom: 6,
  },
  stmtSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  stmtAttachedBadgeMini: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#DCFCE7',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#86EFAC',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  stmtAttachedBadgeMiniText: {
    fontSize: 10.5,
    color: isDark ? '#4ADE80' : '#15803D',
    fontWeight: '700',
  },
  attachedStmtBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(37, 99, 235, 0.35)' : '#BFDBFE',
    borderRadius: 12,
    padding: 10,
  },
  attachedStmtMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  attachedStmtTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  attachedStmtMeta: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  attachedStmtActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: 6,
  },
  stmtMiniBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  stmtMiniBtnPrimaryText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  stmtMiniBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  stmtMiniBtnDanger: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2',
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
  },
  stmtMiniBtnDangerText: {
    fontSize: 11,
    color: isDark ? '#F87171' : '#EF4444',
  },
  uploadStmtBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1.5,
    borderColor: colors.brand.primaryBorder,
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  uploadStmtBtnIcon: {
    fontSize: 22,
  },
  uploadStmtBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  uploadStmtBtnSub: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  vaultToolbarButton: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    justifyContent: 'center',
    alignItems: 'center',
  },
  vaultToolbarButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  ruleVaultBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 6,
  },
  ruleVaultBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  vaultBanner: {
    flexDirection: 'column',
    alignItems: 'stretch',
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  vaultBannerTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  vaultBannerSub: {
    fontSize: 11.5,
    color: colors.brand.primaryText,
    opacity: 0.85,
    marginTop: 2,
  },
  vaultFilterScroll: {
    maxHeight: 38,
    marginBottom: 10,
  },
  vaultFilterChip: {
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.border.default,
    marginRight: 8,
  },
  vaultFilterChipActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  vaultFilterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  vaultFilterChipTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: '700',
  },
  vaultItemCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  vaultItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  vaultItemIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.brand.primarySubtle,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  vaultCycleBadge: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#FEF3C7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  vaultCycleBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isDark ? '#FBBF24' : '#92400E',
  },
  vaultRuleName: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  vaultFileName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.secondary,
    marginTop: 4,
  },
  vaultFileMeta: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  vaultItemActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border.default,
  },
  vaultActionPrimary: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  vaultActionPrimaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  vaultActionDanger: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  vaultActionDangerText: {
    fontSize: 12,
    color: isDark ? '#F87171' : '#EF4444',
  },
  imgPreviewOverlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.95)' : 'rgba(15, 23, 42, 0.94)',
    justifyContent: 'space-between',
    paddingVertical: 36,
    paddingHorizontal: 16,
  },
  imgPreviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  imgPreviewTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  imgPreviewSub: {
    fontSize: 11.5,
    color: colors.text.muted,
    marginTop: 2,
  },
  imgPreviewCloseBtn: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  imgPreviewCloseText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  imgPreviewBody: {
    flex: 1,
    marginVertical: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  imgPreviewImage: {
    width: '100%',
    height: '100%',
  },
  imgPreviewFooter: {
    alignItems: 'center',
  },
  imgPreviewExternalBtn: {
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  imgPreviewExternalText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
});
