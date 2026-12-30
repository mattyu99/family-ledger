import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Modal,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  useWindowDimensions,
  Platform,
  Keyboard,
  KeyboardAvoidingView,
} from 'react-native';
import { Text, TextInput } from './common/Text';
import { showAlert, showConfirm } from '../lib/alert';

import { PaymentAccount, AccountType, CarrierRule } from '../types/database';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { sortAccountsByUser, isAccountBelongingToMember } from '../lib/payment';
import {
  buildPaymentAccountPayloads,
  isShoppingCarrierAccount,
} from '../lib/paymentAccountForm';
import { detectIssuerBank, findSameIssuerBillingPeerCards } from '../lib/bankIssuer';
import { loadCarrierRules, removeCarrierRule } from '../lib/carrierRules';
import {
  isMobileBarcodeCode,
  isValidMobileBarcode,
  MOBILE_BARCODE_ICON_PERSONAL,
  MOBILE_BARCODE_ICON_SHARED,
  normalizeMobileBarcode,
  resolveFamilyMobileBarcodes,
} from '../lib/code39';
import { HorizontalScrollView } from './HorizontalScrollView';

const COLOR_PALETTE = [
  '#1E40AF', // 富邦藍
  '#047857', // 國泰綠
  '#DC2626', // 台新紅
  '#059669', // 中信綠
  '#0284C7', // 悠遊藍
  '#EC4899', // 甜心粉
  '#8B5CF6', // 紫色
  '#D97706', // 琥珀金
];

const POPULAR_ISSUER_BANKS = [
  '台北富邦',
  '國泰世華',
  '中國信託',
  '玉山銀行',
  '台新銀行',
  '聯邦銀行',
  '永豐銀行',
  '星展銀行',
  '渣打銀行',
  '第一銀行',
  '華南銀行',
  '兆豐銀行',
];

interface PaymentAccountsManageModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: 'credit_card' | 'stored_value' | 'bank' | 'cash' | 'carrier';
  scope?: 'my' | 'all';
  targetMemberId?: string;
  onOpenReconcile?: (accountType: 'credit_card' | 'stored_value', scope: 'my' | 'all', targetMemberId?: string) => void;
  onOpenMobileBarcode?: (barcode?: string) => void;
}

export const PaymentAccountsManageModal: React.FC<PaymentAccountsManageModalProps> = ({
  visible,
  onClose,
  initialTab,
  scope = 'my',
  targetMemberId,
  onOpenReconcile,
  onOpenMobileBarcode,
}) => {
  const { isDark, colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    currentLedger,
    paymentAccounts,
    addPaymentAccount,
    updatePaymentAccount,
    syncPaymentAccountsBillingDates,
    deletePaymentAccount,
    restoreDefaultAccounts,
    members,
    currentUser,
    isOwner,
    isAdminMode,
    getMemberById,
  } = useLedger();

  const [activeTab, setActiveTab] = useState<'credit_card' | 'stored_value' | 'bank' | 'cash' | 'carrier'>(initialTab || 'credit_card');
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLegacyRuleId, setEditingLegacyRuleId] = useState<string | null>(null);
  const [carrierRules, setCarrierRules] = useState<CarrierRule[]>([]);
  const [editingBarcodeMemberId, setEditingBarcodeMemberId] = useState<string | null>(null);
  const [editingBarcodeInput, setEditingBarcodeInput] = useState<string>('');
  const [editingBarcodeSetShared, setEditingBarcodeSetShared] = useState<boolean>(false);
  const [isSavingMobileBarcode, setIsSavingMobileBarcode] = useState<boolean>(false);
  const [keyboardOffset, setKeyboardOffset] = useState<number>(0);
  const formScrollRef = useRef<ScrollView>(null);
  const fieldYMapRef = useRef<Record<string, number>>({});
  const focusedFieldRef = useRef<string | null>(null);

  // 當彈窗關閉時，自動重設為瀏覽清單狀態；開啟且有傳入 initialTab 時自動切換，並載入舊版載具分流規則
  useEffect(() => {
    if (!visible) {
      Keyboard.dismiss();
      setIsEditing(false);
      setEditingId(null);
      setEditingLegacyRuleId(null);
      setEditingBarcodeMemberId(null);
      setEditingBarcodeInput('');
      setEditingBarcodeSetShared(false);
    } else {
      if (initialTab) {
        setActiveTab(initialTab);
      }
      if (currentLedger?.id) {
        loadCarrierRules(currentLedger.id).then(setCarrierRules).catch(() => {});
      }
    }
  }, [visible, initialTab, currentLedger?.id]);

  // 監聽鍵盤高度 (Android, iOS 與 Mobile Web)
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      const h = e?.endCoordinates?.height || 280;
      setKeyboardOffset(h);
    });

    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardOffset(0);
    });

    let removeViewportListener: (() => void) | undefined;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.visualViewport) {
      const handleViewportResize = () => {
        if (!window.visualViewport) return;
        const windowHeight = window.innerHeight;
        const viewportHeight = window.visualViewport.height;
        const diff = windowHeight - viewportHeight;
        if (diff > 120) {
          setKeyboardOffset(diff);
        } else {
          setKeyboardOffset(0);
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

  const registerFieldY = (field: string, y: number) => {
    fieldYMapRef.current[field] = y;
  };

  const scrollToField = useCallback((field: string, delay = 140) => {
    // Web 版具有自然視窗佈局，點擊輸入框嚴禁強制捲動避免將輸入框頂出視野
    if (Platform.OS === 'web') return;
    setTimeout(() => {
      const targetY = fieldYMapRef.current[field];
      if (typeof targetY === 'number') {
        formScrollRef.current?.scrollTo({
          y: Math.max(0, targetY - 16),
          animated: true,
        });
      }
    }, delay);
  }, []);

  const handleInputFocus = (field: 'name' | 'lastFour' | 'cycleDate' | 'dueDay' | 'balance' | 'cardNumber' | 'issuerBank') => {
    focusedFieldRef.current = field;
    scrollToField(field, 120);
  };

  // 當鍵盤高度改變（例如首次升起導致面板縮小）時，重新將當前焦點欄位捲入可視區
  useEffect(() => {
    if (isEditing && keyboardOffset > 0 && focusedFieldRef.current) {
      scrollToField(focusedFieldRef.current, 80);
    }
    if (!isEditing || keyboardOffset === 0) {
      focusedFieldRef.current = null;
    }
  }, [keyboardOffset, isEditing, scrollToField]);

  const baseSheetHeight = Math.round(windowHeight * 0.9);
  const effectiveSheetHeight =
    Platform.OS === 'web'
      ? ('90vh' as any)
      : keyboardOffset > 0
      ? Math.min(baseSheetHeight, Math.max(260, windowHeight - keyboardOffset - 48))
      : baseSheetHeight;

  const dynamicBottomPadding =
    Platform.OS === 'web'
      ? (keyboardOffset > 0 ? keyboardOffset + 24 : 30)
      : (keyboardOffset > 0 ? 48 : 30);

  // 表單狀態
  const [formType, setFormType] = useState<AccountType>('credit_card');
  const [formName, setFormName] = useState<string>('');
  const [formUserId, setFormUserId] = useState<string>(currentUser.id);
  const [formLastFour, setFormLastFour] = useState<string>('');
  const [formCardNumber, setFormCardNumber] = useState<string>('');
  const [formCycleDate, setFormCycleDate] = useState<string>('15');
  const [formDueDay, setFormDueDay] = useState<string>('');
  const [isEditingSharedBillingDates, setIsEditingSharedBillingDates] = useState<boolean>(false);
  const [formBalance, setFormBalance] = useState<string>('0');
  const [formColor, setFormColor] = useState<string>(COLOR_PALETTE[0]);
  const [formIssuerBank, setFormIssuerBank] = useState<string>('');
  const [isManualIssuer, setIsManualIssuer] = useState<boolean>(false);

  const sameIssuerPeers = useMemo(() => {
    if (!isEditing || formType !== 'credit_card') return [];
    return findSameIssuerBillingPeerCards({
      accounts: paymentAccounts,
      cardName: formName,
      issuerBank: formIssuerBank || undefined,
      userId: formUserId || null,
      excludeCardId: editingId,
      ledgerId: currentLedger?.id,
      getMemberById,
    });
  }, [isEditing, formType, paymentAccounts, formName, formIssuerBank, formUserId, editingId, currentLedger?.id, getMemberById]);

  const sharedPeerSource = useMemo(() => {
    if (sameIssuerPeers.length === 0) return null;
    return sameIssuerPeers.find(p => p.payment_due_day !== undefined && p.payment_due_day !== null) || sameIssuerPeers[0];
  }, [sameIssuerPeers]);

  // 同持卡人同銀行既有設定存在且尚未手動解鎖修改時，自動對齊共用結帳日與繳款截止日
  useEffect(() => {
    if (!isEditing || formType !== 'credit_card') return;
    if (!sharedPeerSource || isEditingSharedBillingDates) return;
    setFormCycleDate(String(sharedPeerSource.billing_cycle_date || 15));
    setFormDueDay(sharedPeerSource.payment_due_day ? String(sharedPeerSource.payment_due_day) : '');
  }, [isEditing, formType, sharedPeerSource, isEditingSharedBillingDates]);

  // 判斷某個綁定成員 ID 是否對應當前本機使用者 (支援 ID 直接比對、名稱別名比對與名冊連動)
  const isMatchedToCurrentUser = useCallback(
    (memberId?: string | null) => {
      if (!memberId || !currentUser) return false;
      if (memberId === currentUser.id) return true;
      const member = getMemberById ? getMemberById(memberId) : members.find(m => m.id === memberId);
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

  const isTargetingSpecificMember = useMemo(
    () =>
      Boolean(
        scope !== 'my' &&
          targetMemberId &&
          targetMemberId !== 'all' &&
          !isMatchedToCurrentUser(targetMemberId)
      ),
    [scope, targetMemberId, isMatchedToCurrentUser]
  );

  const targetMember = useMemo(() => {
    if (!isTargetingSpecificMember || !targetMemberId) return undefined;
    return (getMemberById ? getMemberById(targetMemberId) : undefined) || members.find(m => m.id === targetMemberId);
  }, [isTargetingSpecificMember, targetMemberId, getMemberById, members]);

  const targetMemberName = targetMember?.display_name || '指定成員';

  const filteredPaymentAccounts = useMemo(() => {
    if (scope === 'my') {
      return (paymentAccounts || []).filter(a => isMatchedToCurrentUser(a.user_id));
    }
    if (isTargetingSpecificMember && targetMemberId) {
      return (paymentAccounts || []).filter(a =>
        isAccountBelongingToMember(a, targetMemberId, targetMember, currentUser, members, getMemberById)
      );
    }
    return paymentAccounts || [];
  }, [paymentAccounts, scope, isMatchedToCurrentUser, isTargetingSpecificMember, targetMemberId, targetMember, currentUser, members, getMemberById]);

  const creditCards = useMemo(
    () => sortAccountsByUser(filteredPaymentAccounts.filter(a => a.type === 'credit_card'), currentUser.id),
    [filteredPaymentAccounts, currentUser.id]
  );
  const storedValueCards = useMemo(
    () => sortAccountsByUser(filteredPaymentAccounts.filter(a => a.type === 'stored_value'), currentUser.id),
    [filteredPaymentAccounts, currentUser.id]
  );
  const bankAccounts = useMemo(
    () => sortAccountsByUser(filteredPaymentAccounts.filter(a => a.type === 'bank'), currentUser.id),
    [filteredPaymentAccounts, currentUser.id]
  );
  const cashAccounts = useMemo(
    () => sortAccountsByUser(filteredPaymentAccounts.filter(a => a.type === 'cash'), currentUser.id),
    [filteredPaymentAccounts, currentUser.id]
  );
  const shoppingCarrierAccounts = useMemo(
    () => sortAccountsByUser(filteredPaymentAccounts.filter(a => isShoppingCarrierAccount(a)), currentUser.id),
    [filteredPaymentAccounts, currentUser.id]
  );

  const canManageAllBarcodes = Boolean(isOwner || isAdminMode);

  const mobileBarcodeResolution = useMemo(
    () =>
      resolveFamilyMobileBarcodes(
        paymentAccounts,
        members,
        currentUser?.id,
        currentLedger?.id
      ),
    [paymentAccounts, members, currentUser?.id, currentLedger?.id]
  );

  const currentUserId = currentUser?.id;
  const visibleBarcodeMembers = useMemo(() => {
    if (isTargetingSpecificMember && targetMemberId) {
      if (targetMember) return [targetMember];
      return members.filter(m => m.id === targetMemberId);
    }
    if (scope === 'all') {
      if (!currentUserId) return members;
      return [...members].sort((a, b) => {
        if (isMatchedToCurrentUser(a.id)) return -1;
        if (isMatchedToCurrentUser(b.id)) return 1;
        return 0;
      });
    }
    const me = members.find(m => isMatchedToCurrentUser(m.id));
    if (me) return [me];
    return currentUserId ? members.filter(m => m.id === currentUserId) : [];
  }, [isTargetingSpecificMember, targetMemberId, targetMember, scope, members, currentUserId, isMatchedToCurrentUser]);

  const legacyOnlyCarrierRules = useMemo(() => {
    const existingNos = new Set(
      (paymentAccounts || [])
        .filter(a => a.type === 'carrier' && Boolean(a.card_number))
        .map(a => (a.card_number || '').trim().toLowerCase())
    );
    const filtered = carrierRules.filter(
      r =>
        !isMobileBarcodeCode(r.carrier_no) &&
        !existingNos.has((r.carrier_no || '').trim().toLowerCase())
    );
    if (scope === 'my') {
      return filtered.filter(r => isMatchedToCurrentUser(r.user_id));
    }
    if (isTargetingSpecificMember && targetMemberId) {
      return filtered.filter(r => {
        if (!r.user_id) return false;
        if (r.user_id === targetMemberId) return true;
        const ruleOwner = getMemberById ? getMemberById(r.user_id) : members.find(m => m.id === r.user_id);
        if (ruleOwner && targetMember) {
          if (ruleOwner.id === targetMember.id) return true;
          if (
            ruleOwner.display_name &&
            targetMember.display_name &&
            ruleOwner.display_name.trim().toLowerCase() === targetMember.display_name.trim().toLowerCase()
          ) {
            return true;
          }
        }
        return false;
      });
    }
    return filtered;
  }, [carrierRules, paymentAccounts, scope, isMatchedToCurrentUser, isTargetingSpecificMember, targetMemberId, getMemberById, members, targetMember]);

  const carrierTabCount = useMemo(() => {
    let barcodeCount = 0;
    if (scope === 'my') {
      barcodeCount = mobileBarcodeResolution.currentUserEntry ? 1 : 0;
    } else if (isTargetingSpecificMember) {
      const visibleIds = new Set(visibleBarcodeMembers.map(m => m.id));
      barcodeCount = mobileBarcodeResolution.entries.filter(
        e => e.memberId && visibleIds.has(e.memberId)
      ).length;
    } else {
      barcodeCount = mobileBarcodeResolution.entries.length;
    }
    return barcodeCount + shoppingCarrierAccounts.length + legacyOnlyCarrierRules.length;
  }, [scope, isTargetingSpecificMember, visibleBarcodeMembers, mobileBarcodeResolution, shoppingCarrierAccounts.length, legacyOnlyCarrierRules.length]);

  // 管理權限：在「我的」模式下每位成員均可管理自己的卡片；在「全家」模式下僅管理員可管理
  const canManage = isOwner || scope === 'my';

  const handleOpenAdd = (type: AccountType) => {
    if (!canManage) {
      showAlert('權限不足', '只有帳本管理員才能在全家一覽中新增卡片與帳戶；若要新增個人卡片，請至「我的」新增。');
      return;
    }
    if (type === 'stored_value' || type === 'credit_card' || type === 'bank' || type === 'cash' || type === 'carrier') {
      setActiveTab(type);
    }
    setIsEditing(true);
    setEditingId(null);
    setEditingLegacyRuleId(null);
    setFormType(type);
    const defaultName =
      type === 'credit_card'
        ? '富邦 Costco 卡'
        : type === 'bank'
        ? '玉山銀行 薪轉戶'
        : type === 'cash'
        ? '現金皮夾'
        : type === 'carrier'
        ? '【樂購蝦皮】載具'
        : '悠遊卡';
    setFormName(defaultName);
    if (isTargetingSpecificMember && targetMember) {
      setFormUserId(targetMember.id);
    } else {
      const myMember = members.find(m => isMatchedToCurrentUser(m.id));
      setFormUserId(myMember ? myMember.id : (currentUser?.id || ''));
    }
    setFormLastFour('');
    setFormCardNumber('');
    setFormCycleDate('15');
    setFormDueDay('');
    setIsEditingSharedBillingDates(false);
    setFormBalance('0');
    setFormColor(
      type === 'credit_card'
        ? COLOR_PALETTE[0]
        : type === 'bank'
        ? COLOR_PALETTE[6]
        : type === 'cash'
        ? COLOR_PALETTE[2]
        : type === 'carrier'
        ? COLOR_PALETTE[5]
        : COLOR_PALETTE[4]
    );
    setIsManualIssuer(false);
    const autoDetected = type === 'credit_card' ? detectIssuerBank(defaultName) : null;
    setFormIssuerBank(autoDetected ? autoDetected.shortName : '');
  };

  const handleOpenEdit = (acc: PaymentAccount) => {
    const isMyCard = isMatchedToCurrentUser(acc.user_id);
    if (!isOwner && !isMyCard) {
      showAlert('權限不足', '您僅能編輯屬於自己的卡片與帳戶');
      return;
    }
    if (scope === 'all' && !isOwner) {
      showAlert('純瀏覽模式', '在全家一覽中僅供查看；如需編輯您的卡片，請切換至「我的」視角進行管理。');
      return;
    }
    const matchedMember = acc.user_id && (getMemberById ? getMemberById(acc.user_id) : members.find(m => m.id === acc.user_id));
    const myMember = members.find(m => isMatchedToCurrentUser(m.id));
    if (acc.type === 'stored_value' || acc.type === 'credit_card' || acc.type === 'bank' || acc.type === 'cash' || acc.type === 'carrier') {
      setActiveTab(acc.type);
    }
    setIsEditing(true);
    setEditingId(acc.id);
    setEditingLegacyRuleId(null);
    setFormType(acc.type);
    setFormName(acc.name);
    setFormUserId(matchedMember ? matchedMember.id : (myMember ? myMember.id : (currentUser?.id || '')));
    setFormLastFour(acc.last_four_digits || '');
    setFormCardNumber(acc.card_number || (acc.type === 'stored_value' ? (acc.last_four_digits || '') : ''));
    setFormCycleDate(String(acc.billing_cycle_date || 15));
    setFormDueDay(acc.payment_due_day ? String(acc.payment_due_day) : '');
    const peers = acc.type === 'credit_card'
      ? findSameIssuerBillingPeerCards({
          accounts: paymentAccounts,
          cardName: acc.name,
          issuerBank: acc.issuer_bank,
          userId: acc.user_id || null,
          excludeCardId: acc.id,
          ledgerId: currentLedger?.id,
          getMemberById,
        })
      : [];
    const peerMismatch = peers.some(
      p =>
        (p.billing_cycle_date || 15) !== (acc.billing_cycle_date || 15) ||
        (p.payment_due_day ?? null) !== (acc.payment_due_day ?? null)
    );
    setIsEditingSharedBillingDates(peers.length === 0 || peerMismatch);
    setFormBalance(String(acc.balance ?? 0));
    setFormColor(acc.color || (acc.type === 'bank' ? COLOR_PALETTE[6] : COLOR_PALETTE[0]));
    const detected = acc.type === 'credit_card' ? detectIssuerBank(acc.name, acc.issuer_bank) : null;
    setIsManualIssuer(!!acc.issuer_bank);
    setFormIssuerBank(acc.issuer_bank || (detected ? detected.shortName : ''));
  };

  const handleNameChange = (text: string) => {
    setFormName(text);
    if (formType === 'credit_card' && !isManualIssuer) {
      const detected = detectIssuerBank(text);
      setFormIssuerBank(detected ? detected.shortName : '');
    }
  };

  const handleSaveForm = async () => {
    if (!canManage) {
      showAlert('權限不足', '只有帳本管理員才能儲存全家卡片設定');
      return;
    }
    const cleanName = formName.trim();
    if (!cleanName) {
      showAlert('提示', '請輸入卡片或帳戶名稱');
      return;
    }

    if (formType === 'carrier') {
      const cleanCarrierNo = formCardNumber.trim();
      if (!cleanCarrierNo) {
        showAlert('提示', '請輸入網購或會員載具代碼');
        return;
      }
      if (isMobileBarcodeCode(cleanCarrierNo)) {
        showAlert(
          '請至手機條碼區設定',
          '「/」開頭為財政部手機條碼，請返回「☁️ 發票載具」上方的「📱 手機條碼」區塊設定，以免影響條碼出示與全家共用設定。'
        );
        return;
      }
    }

    const targetUserId = (!isOwner && scope === 'my')
      ? (formUserId && isMatchedToCurrentUser(formUserId) ? formUserId : (currentUser?.id || null))
      : (formUserId ? formUserId : null);

    const { updatePayload, createPayload, validCycle, validDueDay } = buildPaymentAccountPayloads(
      {
        type: formType,
        name: cleanName,
        userId: targetUserId,
        lastFour: formLastFour,
        cardNumber: formCardNumber,
        cycleDate: formCycleDate,
        dueDay: formDueDay,
        issuerBank: formIssuerBank,
        balance: formBalance,
        color: formColor,
      },
      paymentAccounts.length + 1
    );

    if (editingId) {
      await updatePaymentAccount(editingId, updatePayload);
    } else {
      await addPaymentAccount(createPayload);
      if (formType === 'carrier' && editingLegacyRuleId && currentLedger?.id) {
        const remainingRules = await removeCarrierRule(currentLedger.id, editingLegacyRuleId);
        setCarrierRules(remainingRules);
      }
    }

    // 若同持卡人同發卡銀行已有其他卡片且日期不一致或已解鎖編輯，一併對齊共用結帳日與繳款截止日
    if (formType === 'credit_card' && sameIssuerPeers.length > 0) {
      const peersToSync = sameIssuerPeers.filter(
        p =>
          isEditingSharedBillingDates ||
          (p.billing_cycle_date || 15) !== validCycle ||
          (p.payment_due_day ?? null) !== validDueDay
      );
      if (peersToSync.length > 0) {
        await syncPaymentAccountsBillingDates(
          peersToSync.map(p => p.id),
          validCycle,
          validDueDay
        );
      }
    }

    if (formType === 'stored_value' || formType === 'credit_card' || formType === 'bank' || formType === 'cash' || formType === 'carrier') {
      setActiveTab(formType);
    }
    Keyboard.dismiss();
    setIsEditing(false);
    setEditingId(null);
    setEditingLegacyRuleId(null);
  };

  const handleOpenEditLegacyRule = (rule: CarrierRule) => {
    if (!canManage) {
      showAlert('純瀏覽模式', '在全家一覽中僅供查看；如需編輯，請切換至「我的」視角或由管理員操作。');
      return;
    }
    setActiveTab('carrier');
    setIsEditing(true);
    setEditingId(null);
    setEditingLegacyRuleId(rule.id);
    setFormType('carrier');
    setFormName(rule.carrier_name || '網購載具');
    const matchedMember = rule.user_id && (getMemberById ? getMemberById(rule.user_id) : members.find(m => m.id === rule.user_id));
    const myMember = members.find(m => isMatchedToCurrentUser(m.id));
    setFormUserId(matchedMember ? matchedMember.id : (myMember ? myMember.id : (currentUser?.id || '')));
    setFormLastFour('');
    setFormCardNumber(rule.carrier_no || '');
    setFormCycleDate('15');
    setFormDueDay('');
    setIsEditingSharedBillingDates(false);
    setFormBalance('0');
    setFormColor(COLOR_PALETTE[5]);
    setIsManualIssuer(false);
    setFormIssuerBank('');
  };

  const handleDeleteLegacyRule = (rule: CarrierRule) => {
    if (!canManage || !currentLedger?.id) return;
    showConfirm(
      '刪除確認',
      `確定要移除「${rule.carrier_name || rule.carrier_no}」的分流規則嗎？`,
      async () => {
        const updated = await removeCarrierRule(currentLedger.id, rule.id);
        setCarrierRules(updated);
      },
      undefined,
      { confirmText: '刪除', destructive: true }
    );
  };

  // 手機條碼：儲存個人或全家共用設定
  const handleStartEditMemberBarcode = (memberId: string) => {
    const existing = mobileBarcodeResolution.entries.find(e => e.memberId === memberId);
    setEditingBarcodeMemberId(memberId);
    setEditingBarcodeInput(existing?.barcode || '');
    setEditingBarcodeSetShared(Boolean(existing?.isShared));
  };

  const handleCancelEditMemberBarcode = () => {
    setEditingBarcodeMemberId(null);
    setEditingBarcodeInput('');
    setEditingBarcodeSetShared(false);
  };

  const handleSaveMemberBarcode = async () => {
    if (!editingBarcodeMemberId || isSavingMobileBarcode) return;
    const normalized = normalizeMobileBarcode(editingBarcodeInput);
    const targetMember = getMemberById ? getMemberById(editingBarcodeMemberId) : members.find(m => m.id === editingBarcodeMemberId);
    const memberName = targetMember?.custom_name || targetMember?.display_name || '家庭成員';

    if (!isValidMobileBarcode(normalized)) {
      showAlert(
        '手機條碼格式不正確',
        '財政部手機條碼為「/」開頭共 8 碼（僅允許大寫英數與 + - .），例如：/ABC+123。'
      );
      return;
    }

    const conflictEntry = mobileBarcodeResolution.entries.find(
      e => e.barcode === normalized && e.memberId !== editingBarcodeMemberId
    );
    if (conflictEntry) {
      showAlert(
        '手機條碼已被綁定',
        `條碼 ${normalized} 目前已登記給【${conflictEntry.ownerName}】，同一支條碼不可重複綁定給多位成員。`
      );
      return;
    }

    setIsSavingMobileBarcode(true);
    try {
      const allowShared = canManageAllBarcodes && editingBarcodeSetShared;
      if (allowShared) {
        for (const entry of mobileBarcodeResolution.entries) {
          if (entry.isShared && entry.memberId !== editingBarcodeMemberId) {
            await updatePaymentAccount(entry.account.id, {
              icon: MOBILE_BARCODE_ICON_PERSONAL,
            });
          }
        }
      }

      const existingMemberEntry = mobileBarcodeResolution.entries.find(
        e => e.memberId === editingBarcodeMemberId
      );
      const targetIcon = allowShared ? MOBILE_BARCODE_ICON_SHARED : MOBILE_BARCODE_ICON_PERSONAL;
      const accountName = `${memberName}的手機條碼`;

      if (existingMemberEntry) {
        await updatePaymentAccount(existingMemberEntry.account.id, {
          name: accountName,
          card_number: normalized,
          icon: targetIcon,
        });
      } else {
        await addPaymentAccount({
          name: accountName,
          type: 'carrier',
          user_id: editingBarcodeMemberId,
          card_number: normalized,
          balance: 0,
          icon: targetIcon,
          sort_order: paymentAccounts.length + 1,
        });
      }

      handleCancelEditMemberBarcode();
      showAlert(
        '✅ 手機條碼已儲存',
        `已為【${memberName}】儲存手機條碼 ${normalized}${allowShared ? '，並設為⭐全家共用條碼' : ''}！`
      );
    } catch (err: any) {
      showAlert('儲存失敗', err?.message || '儲存手機條碼時發生錯誤');
    } finally {
      setIsSavingMobileBarcode(false);
    }
  };

  const handleToggleSharedMemberBarcode = async (entry: typeof mobileBarcodeResolution.entries[number]) => {
    if (!canManageAllBarcodes || isSavingMobileBarcode) return;
    setIsSavingMobileBarcode(true);
    try {
      if (entry.isShared) {
        await updatePaymentAccount(entry.account.id, {
          icon: MOBILE_BARCODE_ICON_PERSONAL,
        });
      } else {
        for (const other of mobileBarcodeResolution.entries) {
          if (other.isShared && other.account.id !== entry.account.id) {
            await updatePaymentAccount(other.account.id, {
              icon: MOBILE_BARCODE_ICON_PERSONAL,
            });
          }
        }
        await updatePaymentAccount(entry.account.id, {
          icon: MOBILE_BARCODE_ICON_SHARED,
        });
      }
      if (editingBarcodeMemberId === entry.memberId) {
        setEditingBarcodeSetShared(!entry.isShared);
      }
    } catch (err: any) {
      showAlert('切換失敗', err?.message || '更新共用狀態時發生錯誤');
    } finally {
      setIsSavingMobileBarcode(false);
    }
  };

  const handleDeleteMemberBarcode = (entry: typeof mobileBarcodeResolution.entries[number]) => {
    showConfirm(
      '確認移除手機條碼',
      `確定要移除【${entry.ownerName}】的手機條碼 ${entry.barcode} 嗎？移除後匯入該條碼的發票將不再自動歸屬給此成員。`,
      async () => {
        await deletePaymentAccount(entry.account.id);
        if (editingBarcodeMemberId === entry.memberId) {
          handleCancelEditMemberBarcode();
        }
      },
      undefined,
      { confirmText: '移除', destructive: true }
    );
  };

  const handleDelete = (acc: PaymentAccount) => {
    const isMyCard = isMatchedToCurrentUser(acc.user_id);
    if (!isOwner && !isMyCard) {
      showAlert('權限不足', '您僅能刪除屬於自己的卡片與帳戶');
      return;
    }
    if (scope === 'all' && !isOwner) {
      showAlert('純瀏覽模式', '在全家一覽中僅供查看；如需刪除您的卡片，請切換至「我的」視角進行管理。');
      return;
    }
    const confirmMessage = `確定要刪除「${acc.name}」嗎？此操作不會刪除歷史記帳明細。`;
    showConfirm('刪除確認', confirmMessage, () => deletePaymentAccount(acc.id), undefined, {
      confirmText: '刪除',
      destructive: true,
    });
  };

  const handleRestoreDefaults = async () => {
    if (!isOwner) {
      showAlert('權限不足', '只有帳本管理員才能恢復預設支付卡片');
      return;
    }
    const confirmMessage = '確定要補齊預設示範卡片（富邦 Costco、國泰 CUBE、悠遊卡）嗎？您已建立的自訂卡片不會受到影響。';
    const doRestore = async () => {
      await restoreDefaultAccounts();
      showAlert('完成', '已成功恢復預設卡片！');
    };

    showConfirm('恢復預設卡片', confirmMessage, () => { void doRestore(); }, undefined, {
      confirmText: '確定補齊',
    });
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[
          styles.overlay,
          Platform.OS === 'android' && keyboardOffset > 0 ? { paddingBottom: keyboardOffset } : null,
        ]}
      >
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
        />
        <View
          style={[
            styles.sheet,
            {
              height: effectiveSheetHeight,
              maxHeight: Platform.OS === 'web' ? ('90vh' as any) : Math.round(windowHeight * 0.9),
            },
          ]}
        >
          {/* 標頭 */}
          <View style={styles.header}>
            <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
              <Text style={styles.title} maxFontSizeMultiplier={1.15}>
                {isEditing
                  ? (editingId || editingLegacyRuleId ? '✏️ 編輯卡片設定' : '＋ 新增卡片或帳戶')
                  : isTargetingSpecificMember
                    ? activeTab === 'credit_card'
                      ? (canManage ? `💳 管理「${targetMemberName}」的信用卡` : `💳 「${targetMemberName}」的信用卡 (純瀏覽)`)
                      : activeTab === 'bank'
                        ? (canManage ? `🏦 管理「${targetMemberName}」的銀行帳戶` : `🏦 「${targetMemberName}」的銀行帳戶 (純瀏覽)`)
                        : activeTab === 'cash'
                          ? (canManage ? `💵 管理「${targetMemberName}」的現金帳戶` : `💵 「${targetMemberName}」的現金帳戶 (純瀏覽)`)
                          : activeTab === 'carrier'
                            ? (canManage ? `☁️ 「${targetMemberName}」的發票載具` : `☁️ 「${targetMemberName}」的發票載具 (純瀏覽)`)
                            : (canManage ? `🚌 管理「${targetMemberName}」的儲值卡` : `🚌 「${targetMemberName}」的儲值卡 (純瀏覽)`)
                    : activeTab === 'credit_card'
                      ? (canManage ? (scope === 'my' ? '💳 管理我的信用卡' : '💳 管理全家信用卡') : '💳 全家信用卡一覽 (純瀏覽)')
                      : activeTab === 'bank'
                        ? (canManage ? (scope === 'my' ? '🏦 管理我的銀行帳戶' : '🏦 管理全家銀行帳戶') : '🏦 全家銀行帳戶一覽 (純瀏覽)')
                        : activeTab === 'cash'
                          ? (canManage ? (scope === 'my' ? '💵 管理我的現金帳戶' : '💵 管理全家現金帳戶') : '💵 全家現金帳戶一覽 (純瀏覽)')
                          : activeTab === 'carrier'
                            ? (canManage ? (scope === 'my' ? '☁️ 我的發票載具' : '☁️ 全家發票載具') : '☁️ 全家發票載具一覽 (純瀏覽)')
                            : (canManage ? (scope === 'my' ? '🚌 管理我的悠遊卡' : '🚌 管理全家悠遊卡') : '🚌 全家悠遊卡一覽 (純瀏覽)')}
              </Text>
              <Text style={styles.subtitle} maxFontSizeMultiplier={1.15}>
                {isEditing
                  ? '設定卡片或帳戶名稱、歸屬成員與相關資訊'
                  : isTargetingSpecificMember
                    ? activeTab === 'credit_card'
                      ? (canManage ? `管理屬於「${targetMemberName}」之信用卡與結帳日` : '純瀏覽模式（僅帳本管理員可新增、修改或刪除其他成員的卡片與帳戶）')
                      : activeTab === 'bank'
                        ? (canManage ? `管理屬於「${targetMemberName}」之銀行帳戶` : '純瀏覽模式（僅帳本管理員可新增、修改或刪除其他成員的卡片與帳戶）')
                        : activeTab === 'cash'
                          ? (canManage ? `管理屬於「${targetMemberName}」之現金皮包` : '純瀏覽模式（僅帳本管理員可新增、修改或刪除其他成員的卡片與帳戶）')
                          : activeTab === 'carrier'
                            ? (canManage ? `管理「${targetMemberName}」的手機條碼與網購分流載具` : '純瀏覽模式（僅帳本管理員可新增、修改或刪除其他成員的卡片與帳戶）')
                            : (canManage ? `管理屬於「${targetMemberName}」之悠遊卡 / 儲值卡與即時餘額` : '純瀏覽模式（僅帳本管理員可新增、修改或刪除其他成員的卡片與帳戶）')
                    : activeTab === 'credit_card'
                      ? (canManage
                        ? (scope === 'my' ? `管理屬於「${currentUser?.display_name || '我'}」之信用卡與結帳日` : '設定全家的信用卡、持卡人與每月結帳日')
                        : '全家一覽瀏覽模式（僅帳本管理員可新增、修改或刪除全家信用卡）')
                      : activeTab === 'bank'
                        ? (canManage
                          ? (scope === 'my' ? `管理屬於「${currentUser?.display_name || '我'}」之銀行帳戶` : '設定全家的銀行帳戶與持有人，供轉帳與週期扣繳對帳')
                          : '全家一覽瀏覽模式（僅帳本管理員可新增、修改或刪除銀行帳戶）')
                        : activeTab === 'cash'
                          ? (canManage
                            ? (scope === 'my' ? `管理屬於「${currentUser?.display_name || '我'}」之現金皮包` : '設定全家的現金皮包帳戶')
                            : '全家一覽瀏覽模式（僅帳本管理員可管理現金帳戶）')
                          : activeTab === 'carrier'
                            ? (canManage
                              ? '管理手機條碼（含全家共用）與蝦皮、MOMO、跨境電商等網購分流載具'
                              : '全家一覽瀏覽模式（僅帳本管理員可管理全家載具）')
                          : (canManage
                            ? (scope === 'my' ? `管理屬於「${currentUser?.display_name || '我'}」之悠遊卡與即時餘額` : '設定全家的悠遊卡 / 儲值卡與即時餘額')
                            : '全家一覽瀏覽模式（僅帳本管理員可新增、修改或刪除悠遊卡）')}
              </Text>
            </View>
            <View style={styles.headerActions}>
              {!isEditing && onOpenReconcile && (
                <TouchableOpacity
                  style={styles.headerJumpBtn}
                  onPress={() => {
                    Keyboard.dismiss();
                    onOpenReconcile(
                      activeTab === 'stored_value' ? 'stored_value' : 'credit_card',
                      scope,
                      isTargetingSpecificMember ? targetMemberId : undefined
                    );
                  }}
                  activeOpacity={0.75}
                >
                  <Text style={styles.headerJumpBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                    📊 對帳
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => {
                  Keyboard.dismiss();
                  if (isEditing) {
                    setIsEditing(false);
                    setEditingId(null);
                    setEditingLegacyRuleId(null);
                  } else {
                    onClose();
                  }
                }}
                style={styles.closeBtn}
              >
                <Text style={styles.closeText} maxFontSizeMultiplier={1.15}>
                  {isEditing ? '返回' : '✕'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* 模式分頁切換 Tab */}
          {!isEditing && (
            <HorizontalScrollView
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tabBar}
              style={{ flexGrow: 0, width: '100%', marginTop: 10, marginBottom: 4 }}
            >
              <TouchableOpacity
                style={[styles.tabItem, activeTab === 'credit_card' && styles.tabItemActive]}
                onPress={() => setActiveTab('credit_card')}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.tabItemText, activeTab === 'credit_card' && styles.tabItemTextActive]}
                  maxFontSizeMultiplier={1.12}
                >
                  💳 信用卡 ({creditCards.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.tabItem, activeTab === 'stored_value' && styles.tabItemActive]}
                onPress={() => setActiveTab('stored_value')}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.tabItemText, activeTab === 'stored_value' && styles.tabItemTextActive]}
                  maxFontSizeMultiplier={1.12}
                >
                  🚌 悠遊卡 ({storedValueCards.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.tabItem, activeTab === 'bank' && styles.tabItemActive]}
                onPress={() => setActiveTab('bank')}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.tabItemText, activeTab === 'bank' && styles.tabItemTextActive]}
                  maxFontSizeMultiplier={1.12}
                >
                  🏦 銀行 ({bankAccounts.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.tabItem, activeTab === 'cash' && styles.tabItemActive]}
                onPress={() => setActiveTab('cash')}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.tabItemText, activeTab === 'cash' && styles.tabItemTextActive]}
                  maxFontSizeMultiplier={1.12}
                >
                  💵 現金 ({cashAccounts.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.tabItem, activeTab === 'carrier' && styles.tabItemActive]}
                onPress={() => setActiveTab('carrier')}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.tabItemText, activeTab === 'carrier' && styles.tabItemTextActive]}
                  maxFontSizeMultiplier={1.12}
                >
                  ☁️ 發票載具 ({carrierTabCount})
                </Text>
              </TouchableOpacity>
            </HorizontalScrollView>
          )}

          {isEditing ? (
            /* 編輯 / 新增表單 */
            <ScrollView
              ref={formScrollRef}
              style={styles.formScroll}
              contentContainerStyle={[
                styles.formScrollContent,
                { paddingBottom: dynamicBottomPadding },
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              <View style={styles.formHeaderRow}>
                <Text style={styles.formSectionTitle}>
                  {editingId ? '編輯設定' : '新增卡片或帳戶'}
                </Text>
                {keyboardOffset > 0 && (
                  <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Text style={styles.dismissKeyboardText} maxFontSizeMultiplier={1.08}>收起鍵盤 ▾</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* 類型選擇 */}
              <HorizontalScrollView
                showsHorizontalScrollIndicator={false}
                style={styles.typeToggleScroll}
                contentContainerStyle={styles.typeToggle}
              >
                <TouchableOpacity
                  style={[styles.typeBtn, formType === 'credit_card' && styles.typeBtnActive]}
                  onPress={() => {
                    setFormType('credit_card');
                    if (!editingId && formName === '玉山銀行 薪轉戶') setFormName('富邦 Costco 卡');
                  }}
                >
                  <Text numberOfLines={1} style={[styles.typeBtnText, formType === 'credit_card' && styles.typeBtnTextActive]}>
                    💳 信用卡
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.typeBtn, formType === 'stored_value' && styles.typeBtnActive]}
                  onPress={() => {
                    setFormType('stored_value');
                    if (!editingId && (formName === '富邦 Costco 卡' || formName === '玉山銀行 薪轉戶')) setFormName('悠遊卡');
                  }}
                >
                  <Text numberOfLines={1} style={[styles.typeBtnText, formType === 'stored_value' && styles.typeBtnTextActive]}>
                    🚌 儲值卡
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.typeBtn, formType === 'bank' && styles.typeBtnActive]}
                  onPress={() => {
                    setFormType('bank');
                    if (!editingId && (formName === '富邦 Costco 卡' || formName === '悠遊卡' || formName === '現金皮夾')) setFormName('玉山銀行 薪轉戶');
                  }}
                >
                  <Text numberOfLines={1} style={[styles.typeBtnText, formType === 'bank' && styles.typeBtnTextActive]}>
                    🏦 銀行帳戶
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.typeBtn, formType === 'cash' && styles.typeBtnActive]}
                  onPress={() => {
                    setFormType('cash');
                    if (!editingId && (formName === '富邦 Costco 卡' || formName === '悠遊卡' || formName === '玉山銀行 薪轉戶')) setFormName('現金皮夾');
                  }}
                >
                  <Text numberOfLines={1} style={[styles.typeBtnText, formType === 'cash' && styles.typeBtnTextActive]}>
                    💵 現金皮包
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.typeBtn, formType === 'carrier' && styles.typeBtnActive]}
                  onPress={() => {
                    setFormType('carrier');
                    if (!editingId && (formName === '富邦 Costco 卡' || formName === '悠遊卡' || formName === '玉山銀行 薪轉戶' || formName === '現金皮夾')) setFormName('【樂購蝦皮】載具');
                  }}
                >
                  <Text numberOfLines={1} style={[styles.typeBtnText, formType === 'carrier' && styles.typeBtnTextActive]}>
                    🛍️ 網購載具
                  </Text>
                </TouchableOpacity>
              </HorizontalScrollView>

              {/* 卡片/帳戶名稱 */}
              <View onLayout={(e) => registerFieldY('name', e.nativeEvent.layout.y)}>
                <Text style={styles.fieldLabel}>
                  {formType === 'credit_card'
                    ? '卡片名稱'
                    : formType === 'bank'
                    ? '銀行 / 帳戶名稱'
                    : formType === 'cash'
                    ? '現金皮夾名稱'
                    : formType === 'carrier'
                    ? '載具 / 會員自訂名稱'
                    : '卡片名稱'}
                </Text>
                <TextInput
                  style={styles.textInput}
                  value={formName}
                  onChangeText={handleNameChange}
                  placeholder={
                    formType === 'credit_card'
                      ? '例如：富邦 Costco 聯名卡'
                      : formType === 'bank'
                      ? '例如：玉山銀行 薪轉戶、台新 Richart'
                      : formType === 'cash'
                      ? '例如：爸爸皮夾、公用零用金'
                      : formType === 'carrier'
                      ? '例如：【樂購蝦皮】載具、PSN 跨境電商'
                      : '例如：爸爸悠遊卡'
                  }
                  onFocus={() => handleInputFocus('name')}
                  returnKeyType="next"
                />
              </View>

              {/* 持卡人 / 帳戶持有人 */}
              <Text style={styles.fieldLabel}>
                {formType === 'bank'
                  ? '帳戶持有人 / 歸屬家庭成員'
                  : formType === 'cash'
                  ? '皮包持有人 / 歸屬家庭成員'
                  : formType === 'carrier'
                  ? '發票預設分流歸屬家庭成員'
                  : '持卡人 / 歸屬家庭成員'}
              </Text>
              <View style={styles.memberChipsRow}>
                {isOwner && (
                  <TouchableOpacity
                    style={[styles.memberChip, !formUserId && styles.memberChipActive]}
                    onPress={() => setFormUserId('')}
                  >
                    <Text style={styles.memberChipAvatar}>🏠</Text>
                    <Text style={[styles.memberChipName, !formUserId && styles.memberChipNameActive]}>
                      全家通用
                    </Text>
                  </TouchableOpacity>
                )}
                {members.map(m => {
                  if (!isOwner && scope === 'my' && !isMatchedToCurrentUser(m.id)) {
                    return null;
                  }
                  const isSelected = formUserId === m.id;
                  return (
                    <TouchableOpacity
                      key={m.id}
                      style={[styles.memberChip, isSelected && styles.memberChipActive]}
                      onPress={() => setFormUserId(m.id)}
                    >
                      <Text style={styles.memberChipAvatar}>{m.avatar_url || '👤'}</Text>
                      <Text style={[styles.memberChipName, isSelected && styles.memberChipNameActive]}>
                        {m.display_name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {formType === 'credit_card' ? (
                <>
                  {/* 發卡機構 (用於同銀行多卡歸戶對帳) */}
                  <View style={styles.issuerHeaderRow}>
                    <Text style={styles.fieldLabel}>🏛️ 發卡機構 (選填，用於同銀行多卡歸戶對帳)</Text>
                    {!!formIssuerBank && (
                      <TouchableOpacity
                        onPress={() => {
                          setFormIssuerBank('');
                          setIsManualIssuer(true);
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={styles.clearIssuerText}>✕ 清除</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {/* 常用發卡銀行快捷標籤滑軌 */}
                  <HorizontalScrollView
                    showsHorizontalScrollIndicator={false}
                    style={styles.quickBankScroll}
                    contentContainerStyle={styles.quickBankRow}
                  >
                    {POPULAR_ISSUER_BANKS.map(bank => {
                      const isSelected = formIssuerBank === bank;
                      return (
                        <TouchableOpacity
                          key={bank}
                          style={[styles.quickBankChip, isSelected && styles.quickBankChipActive]}
                          onPress={() => {
                            setFormIssuerBank(isSelected ? '' : bank);
                            setIsManualIssuer(true);
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.quickBankText, isSelected && styles.quickBankTextActive]}>
                            {isSelected ? `✓ ${bank}` : bank}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </HorizontalScrollView>

                  {/* 自訂或微調發卡機構名稱 */}
                  <View onLayout={(e) => registerFieldY('issuerBank', e.nativeEvent.layout.y)}>
                    <TextInput
                      style={styles.textInput}
                      value={formIssuerBank}
                      onChangeText={text => {
                        setFormIssuerBank(text);
                        setIsManualIssuer(true);
                      }}
                      placeholder="例如：國泰世華、台北富邦、樂天、新光..."
                      onFocus={() => handleInputFocus('issuerBank')}
                      returnKeyType="next"
                    />
                  </View>
                  <Text style={styles.fieldHint}>
                    💡 設定發卡機構後，同銀行名下多張信用卡在對帳時會自動合併歸戶，上傳一張電子帳單即可全卡自動對齊！
                  </Text>

                  {/* 末四碼 */}
                  <View onLayout={(e) => registerFieldY('lastFour', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>卡片末四碼 (選填，方便對帳辨識)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formLastFour}
                      onChangeText={setFormLastFour}
                      placeholder="例如：8829"
                      keyboardType="numeric"
                      maxLength={4}
                      onFocus={() => handleInputFocus('lastFour')}
                      returnKeyType="next"
                    />
                  </View>

                  {/* ☁️ 信用卡發票載具代碼 */}
                  <View onLayout={(e) => registerFieldY('cardNumber', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>☁️ 發票載具代碼 (選填，多組請以逗號分隔)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formCardNumber}
                      onChangeText={setFormCardNumber}
                      placeholder="例如：3565588901234567（選填）"
                      autoCapitalize="none"
                      onFocus={() => handleInputFocus('cardNumber')}
                      returnKeyType="next"
                    />
                  </View>
                  <Text style={styles.fieldHint}>
                    💡 財政部雲端發票若以此卡號／代號歸戶，填入後匯入發票將自動歸入此卡；多組請以逗號分隔。
                  </Text>

                  {/* 結帳日與繳款截止日（同持卡人同發卡銀行自動共用，免重填防衝突） */}
                  {sameIssuerPeers.length > 0 && !isEditingSharedBillingDates ? (
                    <View style={styles.sharedBillingCard}>
                      <View style={styles.sharedBillingHeader}>
                        <Text style={styles.sharedBillingTitle}>
                          🏛️ 與同銀行卡片共用帳單週期
                        </Text>
                        <TouchableOpacity
                          style={styles.sharedBillingEditBtn}
                          onPress={() => setIsEditingSharedBillingDates(true)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.sharedBillingEditText}>✏️ 調整此銀行日期</Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.sharedBillingDesc}>
                        已自動帶入同發卡銀行（{sameIssuerPeers.map(p => p.name).join('、')}）之設定，同一銀行帳單共期無需重填：
                      </Text>
                      <View style={styles.sharedBillingBadgesRow}>
                        <View style={styles.sharedBillingBadge}>
                          <Text style={styles.sharedBillingBadgeText}>
                            結帳日：每月 {parseInt(formCycleDate, 10) || 15} 號
                          </Text>
                        </View>
                        <View style={styles.sharedBillingBadge}>
                          <Text style={styles.sharedBillingBadgeText}>
                            繳款日：{formDueDay.trim() ? `每月 ${parseInt(formDueDay, 10)} 號` : '結帳後 20 天 (預設)'}
                          </Text>
                        </View>
                      </View>
                    </View>
                  ) : (
                    <>
                      <View onLayout={(e) => registerFieldY('cycleDate', e.nativeEvent.layout.y)}>
                        <Text style={styles.fieldLabel}>每月結帳日 (1 ~ 31 號，依帳單切分週期)</Text>
                        <TextInput
                          style={styles.textInput}
                          value={formCycleDate}
                          onChangeText={setFormCycleDate}
                          placeholder="15"
                          keyboardType="numeric"
                          maxLength={2}
                          onFocus={() => handleInputFocus('cycleDate')}
                          returnKeyType="next"
                        />
                      </View>

                      <View onLayout={(e) => registerFieldY('dueDay', e.nativeEvent.layout.y)}>
                        <Text style={styles.fieldLabel}>每月繳款截止日 (1 ~ 31 號，選填，供繳款提醒)</Text>
                        <TextInput
                          style={styles.textInput}
                          value={formDueDay}
                          onChangeText={(t) => setFormDueDay(t.replace(/\D/g, '').slice(0, 2))}
                          placeholder="留空則預設結帳日 + 20 天"
                          keyboardType="numeric"
                          maxLength={2}
                          onFocus={() => handleInputFocus('dueDay')}
                          returnKeyType="done"
                          onSubmitEditing={Keyboard.dismiss}
                        />
                      </View>

                      <Text style={styles.fieldHint}>
                        {(() => {
                          const cDay = Math.max(1, Math.min(31, parseInt(formCycleDate, 10) || 15));
                          const dDay = parseInt(formDueDay, 10);
                          const dueHint = !isNaN(dDay) && dDay >= 1 && dDay <= 31
                            ? `繳款提醒將依「${dDay > cDay ? '同月' : '次月'} ${dDay} 號」計算；`
                            : '繳款截止日留空將以結帳日後 20 天推算；';
                          const syncHint = sameIssuerPeers.length > 0
                            ? `\n🔄 儲存後將自動同步套用至同一持卡人同銀行共 ${sameIssuerPeers.length + 1} 張卡（${[formName.trim() || '本卡', ...sameIssuerPeers.map(p => p.name)].join('、')}），確保零衝突。`
                            : '';
                          return `💡 對帳時系統會鎖定上月 ${cDay + 1} 日到本月 ${cDay} 日消費；${dueHint}${syncHint}`;
                        })()}
                      </Text>
                    </>
                  )}
                </>
              ) : formType === 'bank' ? (
                <>
                  {/* 目前存款餘額 */}
                  <View onLayout={(e) => registerFieldY('balance', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>目前帳戶存款餘額 (TWD)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formBalance}
                      onChangeText={setFormBalance}
                      placeholder="例如：50000"
                      keyboardType="numeric"
                      onFocus={() => handleInputFocus('balance')}
                      returnKeyType="next"
                    />
                  </View>

                  {/* 銀行帳號末碼 */}
                  <View onLayout={(e) => registerFieldY('lastFour', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>帳號末五碼 / 末四碼 (選填，方便對帳辨識)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formLastFour}
                      onChangeText={setFormLastFour}
                      placeholder="例如：12345"
                      keyboardType="numeric"
                      maxLength={10}
                      onFocus={() => handleInputFocus('lastFour')}
                      returnKeyType="done"
                      onSubmitEditing={Keyboard.dismiss}
                    />
                  </View>
                  <Text style={styles.fieldHint}>
                    💡 建立銀行帳戶後，在轉帳、提款或設定水電週期扣款時，系統將即時連動扣減並計入家庭總淨值。
                  </Text>
                </>
              ) : formType === 'cash' ? (
                <>
                  {/* 現金皮包餘額 */}
                  <View onLayout={(e) => registerFieldY('balance', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>目前現金皮包餘額 (TWD)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formBalance}
                      onChangeText={setFormBalance}
                      placeholder="例如：3000"
                      keyboardType="numeric"
                      onFocus={() => handleInputFocus('balance')}
                      returnKeyType="done"
                      onSubmitEditing={Keyboard.dismiss}
                    />
                  </View>
                  <Text style={styles.fieldHint}>
                    💡 現金皮包餘額將自動計入家庭總資產；提款時可一鍵從銀行轉出並充實此皮夾現金。
                  </Text>
                </>
              ) : formType === 'carrier' ? (
                <>
                  {/* 網購/會員載具代碼 */}
                  <View onLayout={(e) => registerFieldY('cardNumber', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>載具代碼 / 會員代碼 / Email (必填)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formCardNumber}
                      onChangeText={setFormCardNumber}
                      placeholder="例如：蝦皮 12345678、PSN name@example.com、MOMO 200012345678"
                      autoCapitalize="none"
                      onFocus={() => handleInputFocus('cardNumber')}
                      returnKeyType="done"
                      onSubmitEditing={Keyboard.dismiss}
                    />
                  </View>
                  <Text style={styles.fieldHint}>
                    💡 設定後，財政部發票 CSV 匯入只要出現此代碼，系統將自動分流給指定成員，無需建立假卡！
                  </Text>
                </>
              ) : (
                <>
                  {/* 當前餘額 */}
                  <View onLayout={(e) => registerFieldY('balance', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>目前卡片餘額 (TWD)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formBalance}
                      onChangeText={setFormBalance}
                      placeholder="0"
                      keyboardType="numeric"
                      onFocus={() => handleInputFocus('balance')}
                      returnKeyType="next"
                    />
                  </View>

                  {/* 悠遊卡完整卡號 */}
                  <View onLayout={(e) => registerFieldY('cardNumber', e.nativeEvent.layout.y)}>
                    <Text style={styles.fieldLabel}>悠遊卡卡號 (選填，嚴格上限 16 碼，方便官網查餘額與明細)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formCardNumber}
                      onChangeText={text => setFormCardNumber(text.replace(/\D/g, '').slice(0, 16))}
                      placeholder="例如：0123456789 (舊卡10碼 / 新卡16碼)"
                      keyboardType="numeric"
                      maxLength={16}
                      onFocus={() => handleInputFocus('cardNumber')}
                      returnKeyType="done"
                      onSubmitEditing={Keyboard.dismiss}
                    />
                  </View>
                  <Text style={[styles.fieldHint, (formCardNumber.length === 10 || formCardNumber.length === 16) && { color: '#059669', fontWeight: '600' }]}>
                    {formCardNumber.length === 10
                      ? '✓ 已輸入 10 碼（舊版悠遊卡標準長度）'
                      : formCardNumber.length === 16
                      ? '✓ 已輸入 16 碼（新版晶片卡 / 市民卡標準長度）'
                      : formCardNumber.length > 0
                      ? `已輸入 ${formCardNumber.length} 碼（上限 16 碼，悠遊卡標準通常為 10 碼或 16 碼）`
                      : '💡 卡號通常印在悠遊卡背面右下角（嚴格上限 16 碼）。填寫後可在首頁餘額旁一鍵複製，或在「對帳」時跳轉官網快速查詢。'}
                  </Text>
                </>
              )}

              {/* 卡片/帳戶顏色 */}
              <Text style={styles.fieldLabel}>
                {formType === 'bank' ? '帳戶識別顏色' : '卡片識別顏色'}
              </Text>
              <View style={styles.colorPaletteRow}>
                {COLOR_PALETTE.map(c => (
                  <TouchableOpacity
                    key={c}
                    style={[styles.colorCircle, { backgroundColor: c }, formColor === c && styles.colorCircleSelected]}
                    onPress={() => setFormColor(c)}
                  />
                ))}
              </View>

              <View style={styles.formActionRow}>
                <TouchableOpacity
                  style={styles.cancelFormBtn}
                  onPress={() => {
                    Keyboard.dismiss();
                    setIsEditing(false);
                    setEditingId(null);
                    setEditingLegacyRuleId(null);
                  }}
                >
                  <Text style={styles.cancelFormText}>取消</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.saveFormBtn} onPress={handleSaveForm}>
                  <Text style={styles.saveFormText}>儲存設定</Text>
                </TouchableOpacity>
              </View>
              <View style={{ height: 12 }} />
            </ScrollView>
          ) : (
            /* 卡片清單列表 */
            <ScrollView style={styles.listScroll} showsVerticalScrollIndicator={false}>
              {!canManage && (
                <View style={styles.memberNoticeBox}>
                  <Text style={styles.memberNoticeText} maxFontSizeMultiplier={1.15}>
                    {isTargetingSpecificMember
                      ? `🔒 「${targetMemberName}」帳戶瀏覽模式：在此僅供查看該成員的卡片與帳戶。如需修改，請切換為管理員模式。`
                      : '🔒 全家瀏覽模式：在此僅供查看全家卡片與帳戶。如需管理或新增個人卡片，請切換至「我的」視角。'}
                  </Text>
                </View>
              )}

              {activeTab === 'credit_card' ? (
                /* 💳 信用卡分頁 */
                <>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>💳 信用卡清單 ({creditCards.length})</Text>
                    {canManage && (
                      <TouchableOpacity
                        style={styles.addMiniBtn}
                        onPress={() => handleOpenAdd('credit_card')}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.addMiniText}>+ 新增信用卡</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {creditCards.length === 0 ? (
                    <View style={styles.emptyStateContainer}>
                      <Text style={styles.emptyNotice}>尚未設定信用卡</Text>
                      {canManage && (
                        <TouchableOpacity
                          style={styles.emptyAddBtn}
                          onPress={() => handleOpenAdd('credit_card')}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.emptyAddBtnText}>＋ 新增第一張信用卡</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : (
                    creditCards.map(card => {
                      const cardholder = card.user_id ? (getMemberById ? getMemberById(card.user_id) : members.find(m => m.id === card.user_id)) : null;
                      const isMyCard = isMatchedToCurrentUser(card.user_id);
                      const canEditCard = isOwner || (scope === 'my' && isMyCard);
                      const detected = detectIssuerBank(card.name, card.issuer_bank);
                      const issuerDisplay = card.issuer_bank || (detected ? detected.shortName : null);
                      return (
                        <View key={card.id} style={[styles.cardItemRow, { borderLeftColor: card.color || '#3B82F6' }]}>
                          <View style={styles.cardNameRow}>
                            <Text style={styles.cardNameText}>{card.name}</Text>
                            {!!card.last_four_digits && (
                              <View style={styles.tagBadge}>
                                <Text style={styles.tagBadgeText}>*{card.last_four_digits}</Text>
                              </View>
                            )}
                            {!!issuerDisplay && (
                              <View style={styles.issuerBadge}>
                                <Text style={styles.issuerBadgeText}>🏛️ {issuerDisplay}</Text>
                              </View>
                            )}
                          </View>
                          <View style={styles.cardFooterRow}>
                            <Text style={styles.cardSubText}>
                              {cardholder ? `${cardholder.avatar_url || '👤'} ${cardholder.display_name} · ` : '🏠 全家通用 · '}
                              每月 {card.billing_cycle_date || 15} 號結帳
                              {card.payment_due_day ? ` · ${card.payment_due_day} 號繳款` : ''}
                            </Text>
                            {canEditCard && (
                              <View style={styles.cardActionGroup}>
                                <TouchableOpacity style={styles.editBtn} onPress={() => handleOpenEdit(card)}>
                                  <Text style={styles.editText}>編輯</Text>
                                </TouchableOpacity>
                                <TouchableOpacity style={styles.delBtn} onPress={() => handleDelete(card)}>
                                  <Text style={styles.delText}>刪除</Text>
                                </TouchableOpacity>
                              </View>
                            )}
                          </View>
                          {!!card.card_number && (
                            <Text style={styles.carrierCodeMetaText}>
                              ☁️ 發票載具：{card.card_number}
                            </Text>
                          )}
                        </View>
                      );
                    })
                  )}
                </>
              ) : activeTab === 'stored_value' ? (
                /* 🚌 悠遊卡 / 儲值卡分頁 */
                <>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>🚌 悠遊卡 / 儲值卡 ({storedValueCards.length})</Text>
                    {canManage && (
                      <TouchableOpacity
                        style={styles.addMiniBtn}
                        onPress={() => handleOpenAdd('stored_value')}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.addMiniText}>+ 新增儲值卡</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {storedValueCards.length === 0 ? (
                    <View style={styles.emptyStateContainer}>
                      <Text style={styles.emptyNotice}>尚未設定儲值卡</Text>
                      {canManage && (
                        <TouchableOpacity
                          style={styles.emptyAddBtn}
                          onPress={() => handleOpenAdd('stored_value')}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.emptyAddBtnText}>＋ 新增第一張儲值卡</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : (
                    storedValueCards.map(card => {
                      const cardholder = card.user_id ? (getMemberById ? getMemberById(card.user_id) : members.find(m => m.id === card.user_id)) : null;
                      const isMyCard = isMatchedToCurrentUser(card.user_id);
                      const canEditCard = isOwner || (scope === 'my' && isMyCard);
                      return (
                        <View key={card.id} style={[styles.cardItemRow, { borderLeftColor: card.color || '#0284C7' }]}>
                          <View style={styles.cardNameRow}>
                            <Text style={styles.cardNameText}>{card.name}</Text>
                            {(card.last_four_digits || card.card_number) && (
                              <View style={styles.tagBadge}>
                                <Text style={styles.tagBadgeText}>
                                  *{(card.last_four_digits || card.card_number)?.slice(-4)}
                                </Text>
                              </View>
                            )}
                            <Text style={styles.balanceTag}>餘額: NT$ {Number(card.balance).toLocaleString()}</Text>
                          </View>
                          <View style={styles.cardFooterRow}>
                            <Text style={styles.cardSubText}>
                              {cardholder ? `${cardholder.avatar_url || '👤'} ${cardholder.display_name}` : '🏠 全家通用'}
                              {card.card_number ? ` · 卡號: ${card.card_number}` : ''}
                            </Text>
                            {canEditCard && (
                              <View style={styles.cardActionGroup}>
                                <TouchableOpacity style={styles.editBtn} onPress={() => handleOpenEdit(card)}>
                                  <Text style={styles.editText}>編輯</Text>
                                </TouchableOpacity>
                                <TouchableOpacity style={styles.delBtn} onPress={() => handleDelete(card)}>
                                  <Text style={styles.delText}>刪除</Text>
                                </TouchableOpacity>
                              </View>
                            )}
                          </View>
                        </View>
                      );
                    })
                  )}
                </>
              ) : activeTab === 'bank' ? (
                /* 🏦 銀行帳戶分頁 */
                <>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>🏦 銀行帳戶清單 ({bankAccounts.length})</Text>
                    {canManage && (
                      <TouchableOpacity
                        style={styles.addMiniBtn}
                        onPress={() => handleOpenAdd('bank')}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.addMiniText}>+ 新增銀行帳戶</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {bankAccounts.length === 0 ? (
                    <View style={styles.emptyStateContainer}>
                      <Text style={styles.emptyNotice}>尚未設定銀行帳戶</Text>
                      {canManage && (
                        <TouchableOpacity
                          style={styles.emptyAddBtn}
                          onPress={() => handleOpenAdd('bank')}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.emptyAddBtnText}>＋ 新增第一個銀行帳戶</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : (
                    bankAccounts.map(acc => {
                      const holder = acc.user_id ? (getMemberById ? getMemberById(acc.user_id) : members.find(m => m.id === acc.user_id)) : null;
                      const isMyAccount = isMatchedToCurrentUser(acc.user_id);
                      const canEditAccount = isOwner || (scope === 'my' && isMyAccount);
                      return (
                        <View key={acc.id} style={[styles.cardItemRow, { borderLeftColor: acc.color || '#8B5CF6' }]}>
                          <View style={styles.cardNameRow}>
                            <Text style={styles.cardNameText}>{acc.name}</Text>
                            {!!acc.last_four_digits && (
                              <View style={styles.tagBadge}>
                                <Text style={styles.tagBadgeText}>*{acc.last_four_digits}</Text>
                              </View>
                            )}
                          </View>
                          <View style={styles.cardFooterRow}>
                            <Text style={styles.cardSubText}>
                              {holder ? `${holder.avatar_url || '👤'} ${holder.display_name} · ` : '🏠 全家通用 · '}
                              存款餘額：NT$ {(acc.balance || 0).toLocaleString()}
                            </Text>
                            {canEditAccount && (
                              <View style={styles.cardActionGroup}>
                                <TouchableOpacity style={styles.editBtn} onPress={() => handleOpenEdit(acc)}>
                                  <Text style={styles.editText}>編輯</Text>
                                </TouchableOpacity>
                                <TouchableOpacity style={styles.delBtn} onPress={() => handleDelete(acc)}>
                                  <Text style={styles.delText}>刪除</Text>
                                </TouchableOpacity>
                              </View>
                            )}
                          </View>
                        </View>
                      );
                    })
                  )}
                </>
              ) : activeTab === 'cash' ? (
                /* 💵 現金皮包分頁 */
                <>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>💵 現金皮包清單 ({cashAccounts.length})</Text>
                    {canManage && (
                      <TouchableOpacity
                        style={styles.addMiniBtn}
                        onPress={() => handleOpenAdd('cash')}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.addMiniText}>+ 新增現金皮包</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {cashAccounts.length === 0 ? (
                    <View style={styles.emptyStateContainer}>
                      <Text style={styles.emptyNotice}>尚未設定現金帳戶或皮包</Text>
                      {canManage && (
                        <TouchableOpacity
                          style={styles.emptyAddBtn}
                          onPress={() => handleOpenAdd('cash')}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.emptyAddBtnText}>＋ 新增第一個現金皮夾</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : (
                    cashAccounts.map(acc => {
                      const holder = acc.user_id ? (getMemberById ? getMemberById(acc.user_id) : members.find(m => m.id === acc.user_id)) : null;
                      const isMyAccount = isMatchedToCurrentUser(acc.user_id);
                      const canEditAccount = isOwner || (scope === 'my' && isMyAccount);
                      return (
                        <View key={acc.id} style={[styles.cardItemRow, { borderLeftColor: acc.color || '#10B981' }]}>
                          <View style={styles.cardNameRow}>
                            <Text style={styles.cardNameText}>{acc.name}</Text>
                          </View>
                          <View style={styles.cardFooterRow}>
                            <Text style={styles.cardSubText}>
                              {holder ? `${holder.avatar_url || '👤'} ${holder.display_name} · ` : '🏠 全家通用 · '}
                              目前現金：NT$ {(acc.balance || 0).toLocaleString()}
                            </Text>
                            {canEditAccount && (
                              <View style={styles.cardActionGroup}>
                                <TouchableOpacity style={styles.editBtn} onPress={() => handleOpenEdit(acc)}>
                                  <Text style={styles.editText}>編輯</Text>
                                </TouchableOpacity>
                                <TouchableOpacity style={styles.delBtn} onPress={() => handleDelete(acc)}>
                                  <Text style={styles.delText}>刪除</Text>
                                </TouchableOpacity>
                              </View>
                            )}
                          </View>
                        </View>
                      );
                    })
                  )}
                </>
              ) : (
                /* ☁️ 發票載具分頁（上半部：📱 手機條碼；下半部：🛍️ 網購與會員載具） */
                <>
                  {/* 📱 共通性載具（手機條碼） */}
                  <View style={styles.barcodeSectionCard}>
                    <View style={styles.barcodeSectionHeaderRow}>
                      <Text
                        style={[styles.sectionTitle, { flex: 1, minWidth: 0, marginRight: 8 }]}
                        maxFontSizeMultiplier={1.12}
                        numberOfLines={1}
                      >
                        📱 手機條碼
                      </Text>
                      {mobileBarcodeResolution.effectiveEntry && onOpenMobileBarcode && (
                        <TouchableOpacity
                          style={styles.showBarcodeActionBtn}
                          onPress={() =>
                            onOpenMobileBarcode(mobileBarcodeResolution.effectiveEntry?.barcode)
                          }
                          activeOpacity={0.75}
                        >
                          <Text
                            style={styles.showBarcodeActionBtnText}
                            maxFontSizeMultiplier={1.1}
                            numberOfLines={1}
                          >
                            📱 出示條碼
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <Text style={styles.barcodeSectionDesc} maxFontSizeMultiplier={1.12}>
                      {canManageAllBarcodes
                        ? '每位成員可登記自己的手機條碼（匯入發票自動分流）；可指定 1 支為「⭐ 全家共用」，未設定的家人將自動沿用。'
                        : '可設定個人手機條碼（匯入發票自動分流）；管理員解鎖後可管理全家成員並指定 1 支「⭐ 全家共用」。'}
                    </Text>

                    <View style={styles.memberBarcodeList}>
                      {visibleBarcodeMembers.map(member => {
                        const entry = mobileBarcodeResolution.entries.find(
                          e => e.memberId === member.id
                        );
                        const isMe = isMatchedToCurrentUser(member.id);
                        const canEditThisMember = canManage && (canManageAllBarcodes || isMe);
                        const isEditingThis = editingBarcodeMemberId === member.id;
                        const sharedFallback = !entry ? mobileBarcodeResolution.sharedEntry : undefined;
                        const trimmedEditCode = normalizeMobileBarcode(editingBarcodeInput);
                        const editCodeValid =
                          !trimmedEditCode || isValidMobileBarcode(trimmedEditCode);
                        const canClickBarcodeToShow = Boolean(
                          entry && onOpenMobileBarcode && (isMe || entry.isShared)
                        );

                        return (
                          <View
                            key={member.id}
                            style={[
                              styles.memberBarcodeItem,
                              entry?.isShared && { borderColor: colors.brand.primary },
                            ]}
                          >
                            <View style={styles.memberBarcodeTopRow}>
                              <View style={styles.memberBarcodeNameWrap}>
                                <Text
                                  style={styles.memberBarcodeName}
                                  maxFontSizeMultiplier={1.15}
                                >
                                  {member.custom_name || member.display_name}
                                  {isMe ? '（我）' : ''}
                                </Text>
                                {entry ? (
                                  <View
                                    style={[
                                      styles.barcodeRoleBadge,
                                      entry.isShared
                                        ? styles.barcodeRoleBadgeShared
                                        : styles.barcodeRoleBadgePersonal,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.barcodeRoleBadgeText,
                                        entry.isShared
                                          ? styles.barcodeRoleBadgeTextShared
                                          : styles.barcodeRoleBadgeTextPersonal,
                                      ]}
                                      maxFontSizeMultiplier={1.08}
                                    >
                                      {entry.isShared ? '⭐ 全家共用' : '👤 個人'}
                                    </Text>
                                  </View>
                                ) : sharedFallback ? (
                                  <View style={styles.barcodeRoleBadgeInherit}>
                                    <Text
                                      style={styles.barcodeRoleBadgeInheritText}
                                      maxFontSizeMultiplier={1.08}
                                    >
                                      🏠 沿用共用
                                    </Text>
                                  </View>
                                ) : null}
                              </View>

                              {canEditThisMember && !isEditingThis && (
                                <TouchableOpacity
                                  style={styles.memberBarcodeEditBtn}
                                  onPress={() => handleStartEditMemberBarcode(member.id)}
                                  activeOpacity={0.75}
                                >
                                  <Text
                                    style={styles.editBarcodeBtnText}
                                    maxFontSizeMultiplier={1.1}
                                    numberOfLines={1}
                                  >
                                    {entry ? '✏️ 編輯' : '➕ 設定'}
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>

                            {entry ? (
                              <View style={styles.memberBarcodeDetailRow}>
                                <TouchableOpacity
                                  style={styles.memberBarcodeCodeTouch}
                                  onPress={() =>
                                    canClickBarcodeToShow && onOpenMobileBarcode?.(entry.barcode)
                                  }
                                  disabled={!canClickBarcodeToShow}
                                  activeOpacity={0.7}
                                >
                                  <Text
                                    style={styles.barcodeLiteralText}
                                    maxFontSizeMultiplier={1.15}
                                  >
                                    {entry.barcode}
                                  </Text>
                                </TouchableOpacity>

                                <View style={styles.memberBarcodeActionGroup}>
                                  {canManage && canManageAllBarcodes && (
                                    <TouchableOpacity
                                      style={[
                                        styles.toggleSharedChip,
                                        entry.isShared && styles.toggleSharedChipActive,
                                      ]}
                                      onPress={() => handleToggleSharedMemberBarcode(entry)}
                                      disabled={isSavingMobileBarcode}
                                      activeOpacity={0.75}
                                    >
                                      <Text
                                        style={[
                                          styles.toggleSharedChipText,
                                          entry.isShared && styles.toggleSharedChipTextActive,
                                        ]}
                                        maxFontSizeMultiplier={1.08}
                                        numberOfLines={1}
                                      >
                                        {entry.isShared ? '取消共用' : '⭐ 設為共用'}
                                      </Text>
                                    </TouchableOpacity>
                                  )}
                                  {canEditThisMember && (
                                    <TouchableOpacity
                                      style={styles.delBtn}
                                      onPress={() => handleDeleteMemberBarcode(entry)}
                                      disabled={isSavingMobileBarcode}
                                      activeOpacity={0.7}
                                    >
                                      <Text style={styles.delText}>移除</Text>
                                    </TouchableOpacity>
                                  )}
                                </View>
                              </View>
                            ) : (
                              <Text
                                style={styles.memberBarcodeEmptyText}
                                maxFontSizeMultiplier={1.12}
                              >
                                {sharedFallback
                                  ? `自動沿用【${sharedFallback.ownerName}】的 ${sharedFallback.barcode}`
                                  : '尚未設定手機條碼'}
                              </Text>
                            )}

                            {isEditingThis && (
                              <View style={styles.barcodeEditBox}>
                                <TextInput
                                  style={[
                                    styles.barcodeInput,
                                    {
                                      borderColor: editCodeValid
                                        ? colors.brand.primary
                                        : '#EF4444',
                                    },
                                  ]}
                                  value={editingBarcodeInput}
                                  onChangeText={setEditingBarcodeInput}
                                  placeholder="輸入 8 碼手機條碼，例如 /ABC+123"
                                  placeholderTextColor={colors.text.muted}
                                  autoCapitalize="characters"
                                  maxLength={8}
                                />
                                {!editCodeValid && (
                                  <Text style={styles.barcodeValidationError}>
                                    須為「/」開頭共 8 碼（僅限大寫英數與 + - .）
                                  </Text>
                                )}

                                {canManageAllBarcodes && (
                                  <TouchableOpacity
                                    style={[
                                      styles.sharedCheckRow,
                                      editingBarcodeSetShared && {
                                        borderColor: colors.brand.primary,
                                        backgroundColor: colors.brand.primarySubtle,
                                      },
                                    ]}
                                    onPress={() =>
                                      setEditingBarcodeSetShared(prev => !prev)
                                    }
                                    activeOpacity={0.75}
                                  >
                                    <Text
                                      style={[
                                        styles.sharedCheckText,
                                        { color: colors.text.primary },
                                      ]}
                                      maxFontSizeMultiplier={1.12}
                                    >
                                      {editingBarcodeSetShared ? '☑️ ' : '⬜ '}
                                      設為⭐全家共用條碼（未設條碼家人自動沿用）
                                    </Text>
                                  </TouchableOpacity>
                                )}

                                <View style={styles.barcodeEditBtnRow}>
                                  <TouchableOpacity
                                    style={styles.barcodeEditCancelBtn}
                                    onPress={handleCancelEditMemberBarcode}
                                    disabled={isSavingMobileBarcode}
                                    activeOpacity={0.75}
                                  >
                                    <Text
                                      style={styles.barcodeEditCancelBtnText}
                                      maxFontSizeMultiplier={1.1}
                                    >
                                      取消
                                    </Text>
                                  </TouchableOpacity>
                                  <TouchableOpacity
                                    style={[
                                      styles.barcodeEditSaveBtn,
                                      isSavingMobileBarcode && { opacity: 0.6 },
                                    ]}
                                    onPress={handleSaveMemberBarcode}
                                    disabled={isSavingMobileBarcode}
                                    activeOpacity={0.8}
                                  >
                                    <Text
                                      style={styles.barcodeEditSaveBtnText}
                                      maxFontSizeMultiplier={1.1}
                                    >
                                      {isSavingMobileBarcode ? '儲存中...' : '儲存條碼'}
                                    </Text>
                                  </TouchableOpacity>
                                </View>
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </View>

                  {/* 🛍️ 網購與會員載具清單 */}
                  <View style={[styles.sectionHeaderRow, { marginTop: 8 }]}>
                    <Text style={styles.sectionTitle}>
                      🛍️ 網購與會員載具 ({shoppingCarrierAccounts.length + legacyOnlyCarrierRules.length})
                    </Text>
                    {canManage && (
                      <TouchableOpacity
                        style={styles.addMiniBtn}
                        onPress={() => handleOpenAdd('carrier')}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.addMiniText}>+ 新增網購載具</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {shoppingCarrierAccounts.length === 0 && legacyOnlyCarrierRules.length === 0 ? (
                    <View style={styles.emptyStateContainer}>
                      <Text style={styles.emptyNotice}>尚未設定網購或會員載具代碼</Text>
                      <Text style={[styles.fieldHint, { textAlign: 'center', marginTop: 4, marginBottom: 12 }]}>
                        設定蝦皮購物、MOMO 或跨境電商 Email 後，財政部發票匯入將自動分流給指定家庭成員，不混入實體卡片資產！
                      </Text>
                      {canManage && (
                        <TouchableOpacity
                          style={styles.emptyAddBtn}
                          onPress={() => handleOpenAdd('carrier')}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.emptyAddBtnText}>＋ 新增第一個網購載具</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : (
                    <>
                      {shoppingCarrierAccounts.map(acc => {
                        const holder = acc.user_id
                          ? (getMemberById ? getMemberById(acc.user_id) : members.find(m => m.id === acc.user_id))
                          : null;
                        const isMyAccount = isMatchedToCurrentUser(acc.user_id);
                        const canEditAccount = isOwner || (scope === 'my' && isMyAccount);
                        return (
                          <View key={acc.id} style={[styles.cardItemRow, { borderLeftColor: acc.color || '#EC4899' }]}>
                            <View style={styles.cardNameRow}>
                              <Text style={styles.cardNameText}>{acc.name}</Text>
                              {!!acc.card_number && (
                                <View style={styles.carrierTagBadge}>
                                  <Text style={styles.carrierTagBadgeText}>{acc.card_number}</Text>
                                </View>
                              )}
                            </View>
                            <View style={styles.cardFooterRow}>
                              <Text style={styles.cardSubText}>
                                {holder ? `${holder.avatar_url || '👤'} ${holder.display_name} · ` : '🏠 全家通用 · '}
                                自動分流發票
                              </Text>
                              {canEditAccount && (
                                <View style={styles.cardActionGroup}>
                                  <TouchableOpacity style={styles.editBtn} onPress={() => handleOpenEdit(acc)}>
                                    <Text style={styles.editText}>編輯</Text>
                                  </TouchableOpacity>
                                  <TouchableOpacity style={styles.delBtn} onPress={() => handleDelete(acc)}>
                                    <Text style={styles.delText}>刪除</Text>
                                  </TouchableOpacity>
                                </View>
                              )}
                            </View>
                          </View>
                        );
                      })}
                      {legacyOnlyCarrierRules.map(rule => {
                        const holder = rule.user_id
                          ? (getMemberById ? getMemberById(rule.user_id) : members.find(m => m.id === rule.user_id))
                          : null;
                        return (
                          <View key={rule.id} style={[styles.cardItemRow, { borderLeftColor: '#EC4899' }]}>
                            <View style={styles.cardNameRow}>
                              <Text style={styles.cardNameText}>{rule.carrier_name || '網購載具'}</Text>
                              {!!rule.carrier_no && (
                                <View style={styles.carrierTagBadge}>
                                  <Text style={styles.carrierTagBadgeText}>{rule.carrier_no}</Text>
                                </View>
                              )}
                            </View>
                            <View style={styles.cardFooterRow}>
                              <Text style={styles.cardSubText}>
                                {holder ? `${holder.avatar_url || '👤'} ${holder.display_name} · ` : '🏠 全家通用 · '}
                                自動分流發票
                              </Text>
                              {canManage && (
                                <View style={styles.cardActionGroup}>
                                  <TouchableOpacity style={styles.editBtn} onPress={() => handleOpenEditLegacyRule(rule)}>
                                    <Text style={styles.editText}>編輯</Text>
                                  </TouchableOpacity>
                                  <TouchableOpacity style={styles.delBtn} onPress={() => handleDeleteLegacyRule(rule)}>
                                    <Text style={styles.delText}>刪除</Text>
                                  </TouchableOpacity>
                                </View>
                              )}
                            </View>
                          </View>
                        );
                      })}
                    </>
                  )}
                </>
              )}

              {/* 恢復預設示範卡片按鈕 */}
              {isOwner && (
                <TouchableOpacity
                  style={styles.restoreDefaultsBtn}
                  onPress={handleRestoreDefaults}
                  activeOpacity={0.7}
                >
                  <Text style={styles.restoreDefaultsText} maxFontSizeMultiplier={1.15}>
                    ↺ 一鍵補齊 / 恢復預設示範卡片組合
                  </Text>
                </TouchableOpacity>
              )}

              <View style={{ height: 30 }} />
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
    width: '100%',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheet: {
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: Platform.OS === 'ios' ? 24 : 16,
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    borderTopWidth: isDark ? 1 : 0,
    borderTopColor: isDark ? colors.border.default : 'transparent',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? colors.border.default : '#F1F5F9',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text.primary,
  },
  subtitle: {
    fontSize: 11.5,
    color: colors.text.muted,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  headerJumpBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerJumpBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  closeBtn: {
    padding: 6,
  },
  closeText: {
    fontSize: 18,
    color: colors.text.muted,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 12,
    padding: 3,
    marginTop: 10,
    marginBottom: 4,
  },
  tabItem: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderRadius: 9,
  },
  tabItemActive: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  tabItemText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.muted,
  },
  tabItemTextActive: {
    color: colors.text.primary,
    fontWeight: '700',
  },
  listScroll: {
    flex: 1,
    marginTop: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.primary,
  },
  addMiniBtn: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  addMiniText: {
    color: colors.brand.primaryText,
    fontSize: 11.5,
    fontWeight: '700',
  },
  emptyStateContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    paddingHorizontal: 16,
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderStyle: 'dashed',
    marginVertical: 8,
  },
  emptyNotice: {
    fontSize: 13,
    color: colors.text.muted,
    marginBottom: 8,
  },
  emptyAddBtn: {
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 4,
  },
  emptyAddBtnText: {
    color: colors.brand.primaryText,
    fontSize: 12.5,
    fontWeight: '700',
  },
  cardItemRow: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 6,
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderLeftWidth: 4,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardNameRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  cardNameText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  tagBadge: {
    backgroundColor: isDark ? colors.background.card : '#E2E8F0',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  tagBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  balanceTag: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  cardSubText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    color: colors.text.muted,
  },
  cardActionGroup: {
    flexDirection: 'row',
    gap: 6,
    flexShrink: 0,
  },
  editBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderRadius: 6,
  },
  editText: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  delBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.18)' : '#FEE2E2',
    borderRadius: 6,
  },
  delText: {
    fontSize: 11,
    color: isDark ? '#F87171' : '#DC2626',
    fontWeight: '600',
  },
  formScroll: {
    flex: 1,
    marginTop: 12,
  },
  formScrollContent: {
    paddingBottom: 20,
  },
  formHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  dismissKeyboardText: {
    fontSize: 12,
    color: colors.brand.primaryText,
    fontWeight: '600',
    marginLeft: 'auto',
  },
  formSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.primary,
  },
  typeToggleScroll: {
    flexGrow: 0,
    width: '100%',
    marginBottom: 12,
  },
  typeToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  typeBtn: {
    paddingVertical: 7,
    paddingHorizontal: 11,
    alignItems: 'center',
    borderRadius: 8,
    flexShrink: 0,
  },
  typeBtnActive: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  typeBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.muted,
  },
  typeBtnTextActive: {
    color: colors.text.primary,
    fontWeight: '700',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.secondary,
    marginBottom: 6,
    marginTop: 8,
  },
  textInput: {
    backgroundColor: isDark ? colors.background.input : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text.primary,
  },
  fieldHint: {
    fontSize: 10.5,
    color: colors.text.muted,
    lineHeight: 15,
    marginTop: 4,
  },
  memberChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    gap: 4,
  },
  memberChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  memberChipAvatar: {
    fontSize: 12,
  },
  memberChipName: {
    fontSize: 11.5,
    color: colors.text.secondary,
  },
  memberChipNameActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  colorPaletteRow: {
    flexDirection: 'row',
    gap: 10,
    marginVertical: 6,
  },
  colorCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  colorCircleSelected: {
    borderWidth: 3,
    borderColor: colors.text.primary,
  },
  formActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  cancelFormBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    backgroundColor: isDark ? colors.background.cardSubtle : 'transparent',
    alignItems: 'center',
  },
  cancelFormText: {
    color: colors.text.secondary,
    fontSize: 13,
    fontWeight: '600',
  },
  saveFormBtn: {
    flex: 2,
    backgroundColor: colors.brand.primary,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  saveFormText: {
    color: colors.brand.onPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  restoreDefaultsBtn: {
    marginTop: 24,
    marginBottom: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderStyle: 'dashed',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  restoreDefaultsText: {
    fontSize: 13,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  memberNoticeBox: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  memberNoticeText: {
    fontSize: 12,
    color: colors.text.muted,
    fontWeight: '600',
  },
  issuerHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 6,
  },
  clearIssuerText: {
    fontSize: 11,
    color: isDark ? '#F87171' : '#EF4444',
    fontWeight: '600',
  },
  quickBankScroll: {
    flexGrow: 0,
    width: '100%',
    marginBottom: 8,
  },
  quickBankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingRight: 12,
    gap: 6,
  },
  quickBankChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
  },
  quickBankChipActive: {
    borderColor: colors.brand.primary,
    backgroundColor: colors.brand.primarySubtle,
  },
  quickBankText: {
    fontSize: 11.5,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  quickBankTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  issuerBadge: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  issuerBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  sharedBillingCard: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ECFDF5',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
    padding: 12,
    marginTop: 10,
    marginBottom: 8,
  },
  sharedBillingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  sharedBillingTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#6EE7B7' : '#065F46',
    flex: 1,
  },
  sharedBillingEditBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.45)' : '#6EE7B7',
  },
  sharedBillingEditText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: isDark ? '#6EE7B7' : '#047857',
  },
  sharedBillingDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: isDark ? '#A7F3D0' : '#047857',
    marginBottom: 8,
  },
  sharedBillingBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sharedBillingBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: isDark ? 'rgba(15, 23, 42, 0.6)' : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
  },
  sharedBillingBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: isDark ? '#D1FAE5' : '#065F46',
  },
  carrierCodeMetaText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.brand.primaryText,
    marginTop: 2,
  },
  carrierTagBadge: {
    backgroundColor: isDark ? 'rgba(236, 72, 153, 0.2)' : '#FCE7F3',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    maxWidth: '100%',
    flexShrink: 1,
  },
  carrierTagBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: isDark ? '#F9A8D4' : '#BE185D',
    flexShrink: 1,
  },
  barcodeSectionCard: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 12,
    marginBottom: 14,
  },
  barcodeSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  showBarcodeActionBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 0,
  },
  showBarcodeActionBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  barcodeSectionDesc: {
    fontSize: 11.5,
    color: colors.text.muted,
    lineHeight: 16,
  },
  memberBarcodeList: {
    marginTop: 10,
    gap: 8,
  },
  memberBarcodeItem: {
    backgroundColor: colors.background.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border.default,
    padding: 10,
    gap: 6,
  },
  memberBarcodeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  memberBarcodeNameWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  memberBarcodeName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  barcodeRoleBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  barcodeRoleBadgeShared: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7',
  },
  barcodeRoleBadgePersonal: {
    backgroundColor: colors.brand.primarySubtle,
  },
  barcodeRoleBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  barcodeRoleBadgeTextShared: {
    color: isDark ? '#FCD34D' : '#92400E',
  },
  barcodeRoleBadgeTextPersonal: {
    color: colors.brand.primaryText,
  },
  barcodeRoleBadgeInherit: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  barcodeRoleBadgeInheritText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isDark ? '#6EE7B7' : '#065F46',
  },
  memberBarcodeEditBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    flexShrink: 0,
  },
  editBarcodeBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  memberBarcodeDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  memberBarcodeCodeTouch: {
    paddingVertical: 2,
  },
  barcodeLiteralText: {
    fontSize: 16.5,
    fontWeight: '800',
    letterSpacing: 1.5,
    color: colors.brand.primaryText,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  memberBarcodeActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toggleSharedChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    backgroundColor: colors.background.cardSubtle,
  },
  toggleSharedChipActive: {
    borderColor: isDark ? 'rgba(245, 158, 11, 0.45)' : '#F59E0B',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FFFBEB',
  },
  toggleSharedChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  toggleSharedChipTextActive: {
    color: isDark ? '#FCD34D' : '#B45309',
  },
  memberBarcodeEmptyText: {
    fontSize: 12,
    color: colors.text.secondary,
  },
  barcodeEditBox: {
    marginTop: 4,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border.default,
    backgroundColor: colors.background.cardSubtle,
    gap: 8,
  },
  barcodeInput: {
    backgroundColor: colors.background.input,
    color: colors.text.primary,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    fontSize: 16,
    fontWeight: '700',
    marginVertical: 2,
  },
  barcodeValidationError: {
    fontSize: 11,
    fontWeight: '600',
    color: '#EF4444',
  },
  sharedCheckRow: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  sharedCheckText: {
    fontSize: 12,
    fontWeight: '600',
  },
  barcodeEditBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  barcodeEditCancelBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
  },
  barcodeEditCancelBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  barcodeEditSaveBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: colors.brand.primary,
    alignItems: 'center',
  },
  barcodeEditSaveBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: colors.brand.onPrimary,
  },
});
