import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Modal,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  Linking,
  AppState,
  Image,
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Clipboard,
  useWindowDimensions,
} from 'react-native';
import { Text, TextInput } from './common/Text';
import { showAlert, showConfirm as showConfirmBase } from '../lib/alert';

import { PaymentAccount, Transaction } from '../types/database';
import { useLedger } from '../context/LedgerContext';
import { useTheme } from '../theme/ThemeContext';
import { useFontSize } from '../theme/FontSizeContext';
import { ThemeColors } from '../theme/colors';
import {
  getCreditCardBillingCycles,
  getCalendarMonthCycles,
  isDateInBillingCycle,
  sortAccountsByUser,
  parseExpenseDiscount,
  DEFAULT_PAYMENT_METHODS,
  KNOWN_PAYMENT_METHOD_UUIDS,
  resolveReadableDarkHex,
  resolveCardAccentColor,
} from '../lib/payment';
import {
  CreditCardStatementFile,
  loadCachedStatements,
  listLedgerStatements,
  pickAndUploadStatementOnWeb,
  deleteCardStatement,
  formatFileSize,
  isImageStatement,
  buildMobileUploadBridgeUrl,
  getStatementForCardCycle,
  getStatementCycleSetForCard,
} from '../lib/statementStorage';
import { getCategoryIcon } from '../lib/icons';
import { HorizontalScrollView } from './HorizontalScrollView';
import {
  findIssuerGroupForCard,
  CreditCardIssuerGroup,
} from '../lib/bankIssuer';
import { buildPassbookEntries } from '../lib/statementPassbook';
import { stripInvoiceTag } from '../lib/invoice';

const REBATE_PRESET_TAGS = [
  '現金回饋折抵',
  '小樹點折抵',
  '好市多好多金',
  'LINE Points 折抵',
  '刷卡金回饋',
  '商店退貨退刷',
];

const showConfirm = (title: string, message: string, onConfirm: () => void) => {
  showConfirmBase(title, message, onConfirm, undefined, {
    confirmText: '確定刪除',
    destructive: true,
  });
};

export interface CreditCardReconciliationModalProps {
  visible: boolean;
  onClose: () => void;
  onEditTransaction?: (tx: Transaction) => void;
  initialAccountType?: 'credit_card' | 'stored_value';
  initialAccountId?: string;
  scope?: 'my' | 'all';
  targetMemberId?: string;
  onOpenManageAccounts?: (initialTab: 'credit_card' | 'stored_value', scope: 'my' | 'all') => void;
}

// 輔助函式：判斷是否為特定悠遊卡/儲值卡加值存入紀錄
const isTopUpTransaction = (t: Transaction, card: PaymentAccount, allAccounts?: PaymentAccount[]): boolean => {
  if (!card) return false;

  // 1. 若資料庫記錄了明確的關聯帳戶 ID (linked_transaction_id)：
  // 具有最高優先權與排他性：指向當前卡片才為 true，指向別張卡片或別筆交易時絕非當前卡片之加值
  if (t.linked_transaction_id) {
    return t.linked_transaction_id === card.id;
  }

  // 2. 備註明確標註存入特定卡片名稱 (如「存入【富邦J悠遊卡】」)
  const bracketMatch = t.note?.match(/存入【(.*?)】/);
  if (bracketMatch) {
    const targetCardName = bracketMatch[1].trim();
    if (targetCardName === card.name.trim()) return true;
    if (card.last_four_digits && targetCardName.includes(card.last_four_digits)) return true;
    // 既然備註明確指定了存入別張卡片，絕不可匹配此卡
    return false;
  }

  // 3. 備註或店家包含該特定卡片專屬名稱
  if (t.note?.includes(`存入【${card.name}】`)) return true;
  if (t.note?.includes(`${card.name}儲值`) || t.note?.includes(`${card.name}加值`)) return true;
  if (t.merchant === `${card.name}儲值` || t.merchant === `${card.name}加值`) return true;

  // 4. 若店家提及其他儲值卡名稱，絕對排除
  if (allAccounts && allAccounts.length > 0) {
    const otherStoredAccounts = allAccounts.filter(a => a.id !== card.id && a.type === 'stored_value');
    const mentionsOtherCard = otherStoredAccounts.some(
      other =>
        (t.merchant && (t.merchant === `${other.name}儲值` || t.merchant === `${other.name}加值` || t.merchant.includes(other.name))) ||
        (t.note && (t.note.includes(`【${other.name}】`) || t.note.includes(`${other.name}儲值`) || t.note.includes(`${other.name}加值`)))
    );
    if (mentionsOtherCard) return false;
  }

  // 5. 若店家僅為通用「悠遊卡加值」或「一卡通加值」且無卡片備註（多為極早期未綁定卡片之舊資料）：
  const isGenericTopUp = t.merchant === '悠遊卡加值' || t.merchant === '一卡通加值' || t.merchant === '儲值卡加值';
  if (isGenericTopUp) {
    // 若持卡人不一致，絕不可跨人跨卡匹配
    if (card.user_id && t.paid_by && card.user_id !== t.paid_by && card.user_id !== t.completed_by) {
      return false;
    }
    // 檢查卡種是否相符
    const isEasyCard = card.name.includes('悠遊') || card.name.includes('市民');
    const isIPass = card.name.includes('一卡通');
    if (t.merchant === '悠遊卡加值' && !isEasyCard) return false;
    if (t.merchant === '一卡通加值' && !isIPass) return false;

    // 若持卡人一致且無其他卡片指向，才作為最寬鬆的舊資料回退
    return true;
  }

  return false;
};

export const CreditCardReconciliationModal: React.FC<CreditCardReconciliationModalProps> = ({
  visible,
  onClose,
  onEditTransaction,
  initialAccountType,
  initialAccountId,
  scope = 'my',
  targetMemberId,
  onOpenManageAccounts,
}) => {
  const { isDark, colors } = useTheme();
  const { fontScale } = useFontSize();
  const { width: windowWidth } = useWindowDimensions();
  const isNarrowLargeFont = windowWidth < 380 && fontScale >= 1.12;
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);
  const {
    currentLedger,
    paymentAccounts,
    transactions,
    toggleReconcileTransaction,
    addTransaction,
    updateTransaction,
    categories,
    getCategoryById,
    getMemberById,
    currentUser,
    members,
    paymentMethods,
    isOwner,
  } = useLedger();

  const [accountType, setAccountType] = useState<'credit_card' | 'stored_value'>('credit_card');
  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>('');
  // 🏛️ 發卡機構多卡歸戶對帳檢視模式：'single' (單卡明細) ⇄ 'combined' (全行多卡合併)
  const [reconcileViewMode, setReconcileViewMode] = useState<'single' | 'combined'>('single');
  const [cycleCount, setCycleCount] = useState<number>(6);

  // 📎 電子帳單雲端庫狀態
  const [statements, setStatements] = useState<CreditCardStatementFile[]>([]);
  const [loadingStatements, setLoadingStatements] = useState<boolean>(false);
  const [uploadingStatement, setUploadingStatement] = useState<boolean>(false);
  const [showStatementVault, setShowStatementVault] = useState<boolean>(false);
  const [vaultFilterCardId, setVaultFilterCardId] = useState<string>('');
  const [previewImageStatement, setPreviewImageStatement] = useState<CreditCardStatementFile | null>(null);

  // 📜 歷史帳單存摺狀態
  const [showPassbook, setShowPassbook] = useState<boolean>(false);
  const [passbookBankFilter, setPassbookBankFilter] = useState<string>('');
  const [expandedPassbookKeys, setExpandedPassbookKeys] = useState<Set<string>>(new Set());

  // 🎁 本期刷卡回饋折抵 / 退刷快速記帳表單狀態
  const [showRebateForm, setShowRebateForm] = useState<boolean>(false);
  const [rebateAmount, setRebateAmount] = useState<string>('');
  const [rebateTitle, setRebateTitle] = useState<string>('現金回饋折抵');
  const [selectedRebateCategoryId, setSelectedRebateCategoryId] = useState<string>('');
  const [savingRebate, setSavingRebate] = useState<boolean>(false);
  const [keyboardOffset, setKeyboardOffset] = useState<number>(0);
  const scrollViewRef = useRef<ScrollView>(null);
  const activeRebateFocusRef = useRef<boolean>(false);

  // 所有可用的收入分類清單
  const incomeCategories = useMemo(() => {
    return categories.filter(c => c.type === 'income');
  }, [categories]);

  // 預設折抵收入分類（優先鎖定「獎金回饋」，其次含「回饋」、「折抵」、「獎金」的分類）
  const defaultRebateCategory = useMemo(() => {
    return (
      incomeCategories.find(c => c.name === '獎金回饋' || (c.name.includes('獎') && c.name.includes('回饋'))) ||
      incomeCategories.find(c => c.name.includes('回饋') || c.name.includes('折抵')) ||
      incomeCategories.find(c => c.name.includes('其他') || c.name.includes('零用') || c.name.includes('獎')) ||
      incomeCategories.find(c => c.name.includes('理財')) ||
      incomeCategories[0] ||
      categories[0]
    );
  }, [incomeCategories, categories]);

  // 當開啟折抵表單時，如果 selectedRebateCategoryId 為空或無效，自動設定為預設分類
  useEffect(() => {
    if (showRebateForm) {
      if (!selectedRebateCategoryId || !categories.some(c => c.id === selectedRebateCategoryId)) {
        if (defaultRebateCategory) {
          setSelectedRebateCategoryId(defaultRebateCategory.id);
        }
      }
    }
  }, [showRebateForm, defaultRebateCategory, selectedRebateCategoryId, categories]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, e => {
      const h = e?.endCoordinates?.height || 280;
      setKeyboardOffset(h);
      if (activeRebateFocusRef.current) {
        setTimeout(() => {
          scrollViewRef.current?.scrollTo({ y: 310, animated: true });
        }, 60);
      }
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardOffset(0);
      activeRebateFocusRef.current = false;
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const scrollToRebateInput = () => {
    // Web 版具有自然視窗佈局，點擊輸入框嚴禁強制捲動避免將輸入框頂出視野
    if (Platform.OS === 'web') return;
    activeRebateFocusRef.current = true;
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: 310, animated: true });
    }, 80);
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: 310, animated: true });
    }, 260);
  };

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

  // 判斷某個付款人/持卡人 ID 是否對應指定目標成員 (支援 ID 或別名比對)
  const isAccountBoundToTargetMember = useCallback(
    (userId?: string | null, targetId?: string) => {
      if (!userId || !targetId) return false;
      if (userId === targetId) return true;
      const targetM = getMemberById ? getMemberById(targetId) : members.find(m => m.id === targetId);
      const payerM = getMemberById ? getMemberById(userId) : members.find(m => m.id === userId);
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

  const filteredPaymentAccounts = useMemo(() => {
    let list = paymentAccounts || [];
    if (targetMemberId && targetMemberId !== 'all') {
      if (isTargetingOtherMember) {
        list = list.filter(a => isAccountBoundToTargetMember(a.user_id, targetMemberId));
      } else {
        list = list.filter(a => isMatchedToCurrentUser(a.user_id));
      }
    } else if (scope === 'my') {
      list = list.filter(a => isMatchedToCurrentUser(a.user_id));
    }
    // 特例防呆：如果傳入了 initialAccountId，確保該卡片能被選中（若不在篩選清單內則補充進來）
    if (initialAccountId) {
      const initCard = (paymentAccounts || []).find(a => a.id === initialAccountId);
      if (initCard && !list.some(a => a.id === initCard.id)) {
        list = [initCard, ...list];
      }
    }
    return list;
  }, [paymentAccounts, scope, targetMemberId, isTargetingOtherMember, isMatchedToCurrentUser, isAccountBoundToTargetMember, initialAccountId]);

  const creditCards = useMemo(
    () => sortAccountsByUser(filteredPaymentAccounts.filter(a => a.type === 'credit_card'), currentUser?.id),
    [filteredPaymentAccounts, currentUser]
  );

  const storedValueCards = useMemo(
    () => sortAccountsByUser(filteredPaymentAccounts.filter(a => a.type === 'stored_value'), currentUser?.id),
    [filteredPaymentAccounts, currentUser]
  );

  const ledgerId = currentLedger?.id || '';

  // 同步載入快取與雲端電子帳單清單
  const refreshStatements = useCallback(async () => {
    if (!ledgerId || creditCards.length === 0) {
      setStatements([]);
      return;
    }
    try {
      const cached = await loadCachedStatements(ledgerId);
      if (cached.length > 0) {
        setStatements(cached);
      }
      setLoadingStatements(true);
      const cardIds = creditCards.map(c => c.id);
      const fresh = await listLedgerStatements(ledgerId, cardIds);
      setStatements(fresh);
    } catch {
      // 保留快取
    } finally {
      setLoadingStatements(false);
    }
  }, [ledgerId, creditCards]);

  // 當彈窗開關或傳入初始參數時同步狀態
  useEffect(() => {
    if (visible) {
      refreshStatements();
      setShowStatementVault(false);
      setShowRebateForm(false);
      if (initialAccountId) {
        const target = paymentAccounts.find(a => a.id === initialAccountId);
        if (target) {
          setAccountType(target.type === 'stored_value' ? 'stored_value' : 'credit_card');
          setSelectedCardId(target.id);
          setSelectedCycleKey('');
          return;
        }
      }
      if (initialAccountType) {
        setAccountType(initialAccountType);
        setSelectedCardId('');
        setSelectedCycleKey('');
      }
    } else {
      setCycleCount(6);
      setShowStatementVault(false);
      setShowRebateForm(false);
      setPreviewImageStatement(null);
    }
  }, [visible, initialAccountType, initialAccountId, paymentAccounts, refreshStatements]);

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

    const linkSub = Linking.addEventListener('url', event => {
      if (event?.url?.includes('statement')) {
        refreshStatements();
      }
    });

    return () => {
      appStateSub.remove();
      linkSub.remove();
    };
  }, [visible, refreshStatements]);

  const activeCards = accountType === 'credit_card' ? creditCards : storedValueCards;

  // 預設選中當前分類中的卡片
  const currentCard = useMemo(() => {
    return activeCards.find(c => c.id === selectedCardId) || activeCards[0];
  }, [activeCards, selectedCardId]);

  const cardSelectorScrollRef = useRef<ScrollView>(null);
  const cardSelectorViewportWidthRef = useRef<number>(0);
  const cardChipLayoutsRef = useRef<Record<string, { x: number; width: number }>>({});
  const pendingCardScrollRef = useRef<{ cardId: string; animated: boolean } | null>(null);
  const prevCardScrollScopeRef = useRef<{ visible: boolean; accountType: 'credit_card' | 'stored_value' }>({
    visible: false,
    accountType,
  });

  const scrollCardIntoView = useCallback((cardId: string, animated: boolean = true): boolean => {
    const layout = cardChipLayoutsRef.current[cardId];
    const viewportW = cardSelectorViewportWidthRef.current;
    if (!layout || viewportW <= 0 || !cardSelectorScrollRef.current) {
      return false;
    }
    const targetX = Math.max(0, layout.x - (viewportW - layout.width) / 2);
    cardSelectorScrollRef.current.scrollTo({ x: targetX, y: 0, animated });
    return true;
  }, []);

  // 當彈窗關閉或切換信用卡/儲值卡類別時清空舊量測資料，避免沿用舊卡片座標
  useEffect(() => {
    if (!visible) {
      cardChipLayoutsRef.current = {};
      pendingCardScrollRef.current = null;
      prevCardScrollScopeRef.current = { visible: false, accountType };
      return;
    }
    if (prevCardScrollScopeRef.current.accountType !== accountType) {
      cardChipLayoutsRef.current = {};
      pendingCardScrollRef.current = null;
    }
  }, [visible, accountType]);

  // 彈窗開啟或切換選中卡片時，自動將「選擇核對的信用卡 / 儲值卡」捲進可視區中央
  useEffect(() => {
    if (!visible || !currentCard?.id) return;
    const prev = prevCardScrollScopeRef.current;
    const isInitialOrTypeSwitch = !prev.visible || prev.accountType !== accountType;
    prevCardScrollScopeRef.current = { visible: true, accountType };

    const animated = !isInitialOrTypeSwitch;
    const targetCardId = currentCard.id;
    pendingCardScrollRef.current = { cardId: targetCardId, animated };

    if (scrollCardIntoView(targetCardId, animated)) {
      pendingCardScrollRef.current = null;
      return;
    }

    const t1 = setTimeout(() => {
      const pending = pendingCardScrollRef.current;
      if (pending && pending.cardId === targetCardId && scrollCardIntoView(targetCardId, pending.animated)) {
        pendingCardScrollRef.current = null;
      }
    }, 80);
    const t2 = setTimeout(() => {
      const pending = pendingCardScrollRef.current;
      if (pending && pending.cardId === targetCardId && scrollCardIntoView(targetCardId, pending.animated)) {
        pendingCardScrollRef.current = null;
      }
    }, 180);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [visible, accountType, currentCard?.id, scrollCardIntoView]);

  // 判斷當前選中之卡片是否屬於當前使用者，或使用者為帳本管理員
  const isMySelectedCard = isMatchedToCurrentUser(currentCard?.user_id);
  const canManageCurrentCard = isOwner || (!isTargetingOtherMember && isMySelectedCard);

  // 當前信用卡所屬之發卡機構歸戶群組（例如「國泰世華 15 號結帳」）
  const currentIssuerGroup: CreditCardIssuerGroup | null = useMemo(() => {
    if (!currentCard || accountType !== 'credit_card') return null;
    return findIssuerGroupForCard(currentCard.id, paymentAccounts);
  }, [currentCard, accountType, paymentAccounts]);

  // 判斷此持卡人於同銀行同結帳日是否擁有 2 張（含）以上之信用卡
  const hasSiblingCards = useMemo(() => {
    return (currentIssuerGroup?.cards.length || 0) > 1;
  }, [currentIssuerGroup]);

  // 有效檢視模式（無姊妹卡時強制為 single）
  const effectiveViewMode = hasSiblingCards ? reconcileViewMode : 'single';

  // 計算該卡片的帳單週期清單 (信用卡依結帳日動態計算，悠遊卡依自然月份計算)
  const billingCycles = useMemo(() => {
    if (!currentCard) return [];
    if (accountType === 'credit_card') {
      return getCreditCardBillingCycles(currentCard.billing_cycle_date || 15, new Date(), cycleCount);
    } else {
      return getCalendarMonthCycles(new Date(), cycleCount);
    }
  }, [currentCard, accountType, cycleCount]);

  // 當前選中的帳單週期
  const currentCycle = useMemo(() => {
    if (billingCycles.length === 0) return null;
    return billingCycles.find(c => c.key === selectedCycleKey) || billingCycles[0];
  }, [billingCycles, selectedCycleKey]);

  // 當前卡片已上傳電子帳單之週期集合（支援同發卡機構多卡自動鏡射，供月份標籤顯示 📎 圖示）
  const cardStatementCycleSet = useMemo(() => {
    if (!currentCard) return new Set<string>();
    return getStatementCycleSetForCard(statements, currentCard.id, paymentAccounts);
  }, [statements, currentCard, paymentAccounts]);

  // 當前卡片 + 當前週期的電子帳單檔案（支援同發卡機構多卡自動鏡射共享）
  const currentStatement = useMemo(() => {
    if (!currentCard || !currentCycle) return null;
    return getStatementForCardCycle(statements, currentCard.id, currentCycle.key, paymentAccounts);
  }, [statements, currentCard, currentCycle, paymentAccounts]);

  // 計算全部電子帳單已使用的 Supabase Storage 總容量
  const totalStorageBytes = useMemo(() => {
    return statements.reduce((sum, s) => sum + Number(s.size || 0), 0);
  }, [statements]);

  const filteredVaultStatements = useMemo(() => {
    if (!vaultFilterCardId) return statements;
    return statements.filter(s => s.cardId === vaultFilterCardId);
  }, [statements, vaultFilterCardId]);

  // 篩選出落入此卡片（或同銀行全卡合併）與此週期區間內的所有消費、回饋折抵與加值
  const cycleTransactions = useMemo(() => {
    if (!currentCard || !currentCycle) return [];
    return transactions.filter(t => {
      if (t.type === 'memo') return false;
      if (accountType === 'credit_card') {
        if (effectiveViewMode === 'combined' && currentIssuerGroup) {
          // 合併模式：同持卡人、同銀行歸戶群組內所有姊妹卡之消費與折抵
          const siblingIds = currentIssuerGroup.cards.map(c => c.id);
          const isCardMatch =
            (t.account_id && siblingIds.includes(t.account_id)) ||
            (t.payment_method === 'credit_card' &&
              !t.account_id &&
              (t.paid_by === currentIssuerGroup.userId ||
                (getMemberById &&
                  currentIssuerGroup.userId &&
                  getMemberById(t.paid_by)?.display_name === getMemberById(currentIssuerGroup.userId)?.display_name)));
          if (!isCardMatch) return false;
        } else {
          // 單卡模式：僅包含當前選定之信用卡
          const isCardMatch =
            t.account_id === currentCard.id ||
            (t.payment_method === 'credit_card' &&
              !t.account_id &&
              (t.paid_by === currentCard.user_id ||
                (getMemberById &&
                  currentCard.user_id &&
                  getMemberById(t.paid_by)?.display_name &&
                  getMemberById(t.paid_by)?.display_name === getMemberById(currentCard.user_id)?.display_name)));
          if (!isCardMatch) return false;
        }
      } else {
        // 悠遊卡模式：
        // 1. 刷卡消費扣款
        const isPayerMatch =
          t.paid_by === currentCard.user_id ||
          (getMemberById &&
            currentCard.user_id &&
            getMemberById(t.paid_by)?.display_name &&
            getMemberById(t.paid_by)?.display_name === getMemberById(currentCard.user_id)?.display_name);

        const isCardSpend =
          t.account_id === currentCard.id ||
          (t.payment_method === 'stored_value' &&
            !t.account_id &&
            isPayerMatch &&
            (!t.note || !paymentAccounts.some(a => a.id !== currentCard.id && a.type === 'stored_value' && t.note?.includes(a.name))));
        // 2. 加值存入
        const isCardTopUp = isTopUpTransaction(t, currentCard, paymentAccounts);

        if (!isCardSpend && !isCardTopUp) return false;
      }
      return isDateInBillingCycle(t.transacted_at, currentCycle.startDate, currentCycle.endDate);
    }).sort((a, b) => new Date(b.transacted_at).getTime() - new Date(a.transacted_at).getTime());
  }, [transactions, currentCard, currentCycle, accountType, paymentAccounts, effectiveViewMode, currentIssuerGroup, getMemberById]);

  // 合併模式下各張卡片的小計（消費總計 - 回饋折抵 = 應繳金額，及核對進度）
  const cardSubtotals = useMemo(() => {
    if (effectiveViewMode !== 'combined' || !currentIssuerGroup) return [];
    return currentIssuerGroup.cards.map(card => {
      const cardTxs = cycleTransactions.filter(t => {
        if (t.account_id) return t.account_id === card.id;
        return card.id === currentCard?.id;
      });
      const spendTxs = cardTxs.filter(t => t.type === 'expense' || t.type === 'transfer');
      const rebateTxs = cardTxs.filter(t => t.type === 'income');
      const totalSpend = spendTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const totalRebate = rebateTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const totalAmount = totalSpend - totalRebate;
      const reconciledCount = cardTxs.filter(t => t.is_reconciled).length;
      return {
        card,
        totalSpend,
        totalRebate,
        totalAmount,
        totalCount: cardTxs.length,
        reconciledCount,
        isAllReconciled: cardTxs.length > 0 && reconciledCount === cardTxs.length,
      };
    });
  }, [effectiveViewMode, currentIssuerGroup, cycleTransactions, currentCard]);

  // 本期統計：支出總額、回饋折抵總額、實際應繳、加值總額、已核對筆數
  const stats = useMemo(() => {
    if (accountType === 'credit_card') {
      const spendTxs = cycleTransactions.filter(t => t.type === 'expense' || t.type === 'transfer');
      const rebateTxs = cycleTransactions.filter(t => t.type === 'income');

      const totalSpend = spendTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const totalRebate = rebateTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const totalAmount = totalSpend - totalRebate;

      const reconciledCount = cycleTransactions.filter(t => t.is_reconciled).length;
      const totalCount = cycleTransactions.length;
      const progressPercent = totalCount > 0 ? Math.round((reconciledCount / totalCount) * 100) : 100;
      const isAllReconciled = totalCount > 0 && reconciledCount === totalCount;

      return {
        totalAmount,
        reconciledCount,
        totalCount,
        progressPercent,
        isAllReconciled,
        totalSpend,
        spendCount: spendTxs.length,
        totalRebate,
        rebateCount: rebateTxs.length,
        totalTopUp: 0,
        topUpCount: 0,
      };
    } else {
      let totalSpend = 0;
      let spendCount = 0;
      let totalTopUp = 0;
      let topUpCount = 0;

      cycleTransactions.forEach(t => {
        if (currentCard && isTopUpTransaction(t, currentCard, paymentAccounts)) {
          totalTopUp += Number(t.amount || 0);
          topUpCount += 1;
        } else {
          totalSpend += Number(t.amount || 0);
          spendCount += 1;
        }
      });

      const reconciledCount = cycleTransactions.filter(t => t.is_reconciled).length;
      const totalCount = cycleTransactions.length;
      const progressPercent = totalCount > 0 ? Math.round((reconciledCount / totalCount) * 100) : 100;
      const isAllReconciled = totalCount > 0 && reconciledCount === totalCount;

      return {
        totalAmount: totalSpend,
        reconciledCount,
        totalCount,
        progressPercent,
        isAllReconciled,
        totalSpend,
        spendCount,
        totalRebate: 0,
        rebateCount: 0,
        totalTopUp,
        topUpCount,
      };
    }
  }, [cycleTransactions, accountType, currentCard, paymentAccounts]);

  // 📜 信用卡歷期帳單存摺數據計算
  const passbookEntries = useMemo(() => {
    if (accountType !== 'credit_card' || creditCards.length === 0) return [];
    return buildPassbookEntries({
      creditCards,
      transactions,
      statements,
      allAccounts: paymentAccounts,
      members,
      getMemberById,
      cycleCount: 12,
    });
  }, [accountType, creditCards, transactions, statements, paymentAccounts, members, getMemberById]);

  // 存摺篩選
  const filteredPassbookEntries = useMemo(() => {
    if (!passbookBankFilter) return passbookEntries;
    return passbookEntries.filter(
      entry => entry.issuerName === passbookBankFilter || entry.issuerCode === passbookBankFilter
    );
  }, [passbookEntries, passbookBankFilter]);

  // 存摺中出現的銀行清單（供篩選列）
  const passbookBanks = useMemo(() => {
    const map = new Map<string, { name: string; count: number }>();
    passbookEntries.forEach(entry => {
      const existing = map.get(entry.issuerName);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(entry.issuerName, { name: entry.issuerName, count: 1 });
      }
    });
    return Array.from(map.values());
  }, [passbookEntries]);

  // 存摺總計看板
  const passbookStats = useMemo(() => {
    const totalAmount = filteredPassbookEntries.reduce((sum, e) => sum + e.totalAmount, 0);
    const totalStatements = filteredPassbookEntries.filter(e => e.statement !== null).length;
    const fullyReconciledCycles = filteredPassbookEntries.filter(e => e.isAllReconciled).length;
    return {
      totalAmount,
      totalStatements,
      fullyReconciledCycles,
      totalCycles: filteredPassbookEntries.length,
    };
  }, [filteredPassbookEntries]);

  // 展開 / 收合特定存摺卡片之子層
  const togglePassbookExpanded = (key: string) => {
    setExpandedPassbookKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  // 從存摺直接跳轉至特定卡片特定週期的對帳畫面
  const handleNavigateToReconcile = (
    cardId: string,
    cycleKey: string,
    mode: 'single' | 'combined' = 'combined'
  ) => {
    setSelectedCardId(cardId);
    setSelectedCycleKey(cycleKey);
    setReconcileViewMode(mode);
    setShowPassbook(false);
    setShowStatementVault(false);
  };

  // 處理上傳電子帳單
  const handleUploadStatement = async () => {
    if (!currentCard || !currentCycle || !ledgerId) return;
    if (!canManageCurrentCard) {
      showAlert('權限不足', '此卡片屬於其他家庭成員，僅持卡人或帳本管理員可上傳帳單');
      return;
    }

    if (Platform.OS === 'web') {
      try {
        const uploaded = await pickAndUploadStatementOnWeb({
          ledgerId,
          cardId: currentCard.id,
          cycleKey: currentCycle.key,
          onUploadingChange: setUploadingStatement,
        });
        if (uploaded) {
          await refreshStatements();
          showAlert(
            '📎 電子帳單已歸檔',
            `已成功上傳「${uploaded.originalName}」（${formatFileSize(uploaded.size)}）至 ${currentCard.name} 的 ${currentCycle.cycleName}！`
          );
        }
      } catch (err: any) {
        showAlert('上傳失敗', err?.message || '電子帳單上傳失敗，請稍後再試');
      }
    } else {
      const bridgeUrl = buildMobileUploadBridgeUrl({
        ledgerId,
        cardId: currentCard.id,
        cardName: currentCard.name,
        cycleKey: currentCycle.key,
        cycleName: currentCycle.cycleName,
      });
      Linking.openURL(bridgeUrl).catch(() => {
        showAlert('無法開啟上傳頁面', '請確認網路連線正常');
      });
    }
  };

  // 開啟或預覽電子帳單
  const handleOpenStatement = (stmt: CreditCardStatementFile) => {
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

  // 刪除電子帳單
  const handleDeleteStatement = (stmt: CreditCardStatementFile) => {
    if (!canManageCurrentCard) {
      showAlert('權限不足', '此卡片屬於其他家庭成員，僅持卡人或帳本管理員可刪除帳單');
      return;
    }
    const isShared = stmt.isShared;
    const cardObj = creditCards.find(c => c.id === stmt.cardId);
    const cardLabel = cardObj ? cardObj.name : '信用卡';
    const deletePrompt = isShared
      ? `此帳單是由同銀行的【${stmt.sharedFromCardName || cardLabel}】共享之聯合帳單。\n\n若刪除「${stmt.originalName}」，同銀行的所有關聯卡片皆將不再顯示此帳單，並立即釋放雲端空間。確定要徹底刪除嗎？`
      : `確定要刪除【${cardLabel} · ${stmt.cycleKey}】的電子帳單「${stmt.originalName}」（${formatFileSize(stmt.size)}）嗎？\n\n刪除後將立即釋放雲端 Storage 空間。`;

    showConfirm(
      '刪除電子帳單',
      deletePrompt,
      async () => {
        try {
          setUploadingStatement(true);
          const ok = await deleteCardStatement(stmt.path);
          if (ok) {
            await refreshStatements();
          } else {
            showAlert('刪除失敗', '無法從雲端刪除該帳單檔案，請稍後再試');
          }
        } finally {
          setUploadingStatement(false);
        }
      }
    );
  };

  // 快速新增本期刷卡回饋折抵 / 退刷
  const handleSaveRebate = async () => {
    if (!currentCard || !currentCycle) return;
    if (!canManageCurrentCard) {
      showAlert('權限不足', '此卡片屬於其他家庭成員，僅持卡人或帳本管理員可登記折抵');
      return;
    }
    const num = parseFloat(rebateAmount);
    if (isNaN(num) || num <= 0) {
      showAlert('金額無效', '請輸入大於 0 的回饋折抵或退刷金額');
      return;
    }

    // 優先使用使用者手動點選的分類，其次使用預設獎金回饋分類
    const targetCat =
      categories.find(c => c.id === selectedRebateCategoryId && c.type === 'income') ||
      defaultRebateCategory ||
      incomeCategories[0] ||
      categories[0];

    if (!targetCat) {
      showAlert('缺少分類', '請先確認帳本內有收入分類');
      return;
    }

    // 自動計算落入本期帳單區間的入帳時間：
    // 若今天在本期帳單區間內則用今天，否則使用本期帳單結帳日中午 12:00，確保 100% 歸入本期對帳單！
    const now = new Date();
    let txDate = new Date();
    if (now < currentCycle.startDate || now > currentCycle.endDate) {
      txDate = new Date(currentCycle.endDate);
      txDate.setHours(12, 0, 0, 0);
    }

    const titleText = rebateTitle.trim() || '現金回饋折抵';
    const targetPayer = currentCard.user_id || currentUser?.id || members[0]?.id || '';

    try {
      setSavingRebate(true);
      await addTransaction({
        amount: num,
        type: 'income',
        category_id: targetCat.id,
        paid_by: targetPayer,
        merchant: titleText,
        payment_method: 'credit_card',
        account_id: currentCard.id,
        is_reconciled: true,
        note: `【${currentCard.name}】${currentCycle.cycleName} · ${titleText}`,
        transacted_at: txDate.toISOString(),
      });

      setRebateAmount('');
      setShowRebateForm(false);
    } catch (err: any) {
      showAlert('儲存失敗', err?.message || '無法新增回饋折抵紀錄');
    } finally {
      setSavingRebate(false);
    }
  };

  const handleToggleReconcile = (tx: Transaction) => {
    if (!canManageCurrentCard) {
      showAlert('權限不足', '此卡片屬於其他家庭成員，僅持卡人或帳本管理員可執行對帳核對');
      return;
    }
    toggleReconcileTransaction(tx.id);
  };

  const handleCopyEasyCardNumber = async (num: string) => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(num);
      } else if (Clipboard && typeof Clipboard.setString === 'function') {
        Clipboard.setString(num);
      }
      showAlert('已複製卡號 📋', `悠遊卡號「${num}」已複製至剪貼簿！可直接至官網貼上查詢。`);
    } catch {
      showAlert('悠遊卡號', num);
    }
  };

  const handleOpenOfficialEasyCardQuery = async (cardNum?: string) => {
    if (cardNum) {
      try {
        if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
          await navigator.clipboard.writeText(cardNum);
        } else if (Clipboard && typeof Clipboard.setString === 'function') {
          Clipboard.setString(cardNum);
        }
      } catch {}
      showAlert(
        '已複製卡號並前往官網 🔗',
        `卡號「${cardNum}」已自動複製至剪貼簿！\n\n即將開啟悠遊卡官方歷史交易查詢系統，請於網頁中長按貼上卡號即可查詢。`
      );
    } else {
      showAlert(
        '提示',
        '此悠遊卡尚未填寫完整卡號，可至「支付卡片與帳戶管理」補填。\n\n即將為您開啟悠遊卡官方歷史交易查詢系統...'
      );
    }
    Linking.openURL('https://ezweb.easycard.com.tw/search/CardSearch.php').catch(() => {
      showAlert('無法開啟網頁', '請於瀏覽器開啟網址：https://ezweb.easycard.com.tw/search/CardSearch.php');
    });
  };

  if (!visible) return null;

  const isCredit = accountType === 'credit_card';
  const quotaMaxBytes = 1024 * 1024 * 1024; // 1 GB
  const quotaPercent = Math.min(100, (totalStorageBytes / quotaMaxBytes) * 100);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
        style={styles.overlay}
      >
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose} />
        <View style={styles.sheet}>
          {/* 標頭 */}
          <View style={styles.header}>
            <View style={{ flex: 1, minWidth: 0, marginRight: 6 }}>
              <Text style={[styles.title, isNarrowLargeFont && { fontSize: 14.5 }]} maxFontSizeMultiplier={1.08}>
                {targetMemberObj && isTargetingOtherMember
                  ? (isCredit ? `💳 ${targetMemberObj.display_name} 的信用卡對帳` : `🚌 ${targetMemberObj.display_name} 的悠遊卡對帳`)
                  : (isCredit ? '💳 信用卡帳單精確對帳' : '🚌 悠遊卡自然月對帳')}
              </Text>
              <Text style={styles.subtitle} maxFontSizeMultiplier={1.15}>
                {targetMemberObj && isTargetingOtherMember
                  ? (isCredit
                      ? `檢視 ${targetMemberObj.display_name} 的信用卡消費、折抵與電子帳單（純瀏覽模式）`
                      : `檢視 ${targetMemberObj.display_name} 的悠遊卡扣款與加值（純瀏覽模式）`)
                  : scope === 'my'
                  ? (isCredit
                      ? `依結帳日比對「${currentUser?.display_name || '我'}」的消費、登記回饋折抵與存放電子帳單`
                      : `依自然月檢視「${currentUser?.display_name || '我'}」的悠遊卡扣款與加值`)
                  : (canManageCurrentCard
                      ? (isCredit
                          ? '依結帳日比對每筆消費、登記回饋折抵與存放電子帳單'
                          : '依自然月檢視悠遊卡每筆扣款與加值，精確掌握卡片餘額')
                      : '全家一覽瀏覽模式（您正在查看其他成員卡片，僅供瀏覽明細）')}
              </Text>
            </View>

            <View style={styles.headerActions}>
              {onOpenManageAccounts && !isTargetingOtherMember && (
                <TouchableOpacity
                  style={styles.headerJumpBtn}
                  onPress={() => onOpenManageAccounts(accountType, scope)}
                  activeOpacity={0.75}
                >
                  <Text style={styles.headerJumpBtnText} maxFontSizeMultiplier={1.08} numberOfLines={1}>
                    ⚙️ 管理
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <Text style={styles.closeText} maxFontSizeMultiplier={1.15}>✕</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* 模式分頁切換 Tab */}
          <View style={styles.tabBar}>
            <TouchableOpacity
              style={[styles.tabItem, isCredit && styles.tabItemActive]}
              onPress={() => {
                setAccountType('credit_card');
                setSelectedCardId('');
                setSelectedCycleKey('');
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.tabItemText, isCredit && styles.tabItemTextActive]} maxFontSizeMultiplier={1.15}>
                💳 信用卡 ({creditCards.length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabItem, !isCredit && styles.tabItemActive]}
              onPress={() => {
                setAccountType('stored_value');
                setSelectedCardId('');
                setSelectedCycleKey('');
                setShowStatementVault(false);
                setShowPassbook(false);
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.tabItemText, !isCredit && styles.tabItemTextActive]} maxFontSizeMultiplier={1.15}>
                🚌 悠遊卡 ({storedValueCards.length})
              </Text>
            </TouchableOpacity>
          </View>

          {isCredit && creditCards.length > 0 && (
            <View style={styles.creditActionRow}>
              <TouchableOpacity
                style={[styles.vaultToggleBtn, showPassbook && styles.vaultToggleBtnActive]}
                onPress={() => {
                  setShowPassbook(prev => !prev);
                  setShowStatementVault(false);
                }}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.vaultToggleBtnText, showPassbook && styles.vaultToggleBtnTextActive]}
                  maxFontSizeMultiplier={1.08}
                  numberOfLines={1}
                >
                  {showPassbook ? '← 返回對帳' : '📜 帳單存摺'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.vaultToggleBtn, showStatementVault && styles.vaultToggleBtnActive]}
                onPress={() => {
                  setShowStatementVault(prev => {
                    const next = !prev;
                    if (next) {
                      refreshStatements();
                      setShowPassbook(false);
                    }
                    return next;
                  });
                }}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.vaultToggleBtnText, showStatementVault && styles.vaultToggleBtnTextActive]}
                  maxFontSizeMultiplier={1.08}
                  numberOfLines={1}
                >
                  {showStatementVault ? '← 返回對帳' : `🗂️ 帳單庫 (${statements.length})`}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {activeCards.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyIcon}>{isCredit ? '💳' : '🚌'}</Text>
              <Text style={styles.emptyText}>
                {targetMemberObj && isTargetingOtherMember
                  ? (isCredit ? `「${targetMemberObj.display_name}」尚未綁定任何信用卡` : `「${targetMemberObj.display_name}」尚未綁定任何悠遊卡或儲值卡`)
                  : scope === 'my'
                  ? (isCredit ? '您目前尚未綁定任何信用卡' : '您目前尚未綁定任何悠遊卡或儲值卡')
                  : (isCredit ? '目前全家尚未設定任何信用卡' : '目前全家尚未設定任何悠遊卡或儲值卡')}
              </Text>
              <Text style={styles.emptySubtext}>
                {targetMemberObj && isTargetingOtherMember
                  ? '該成員目前尚無相關支付卡片或帳戶紀錄'
                  : scope === 'my'
                  ? (isCredit ? '可至「帳單支付」新增您的信用卡與結帳日，即可開始智慧對帳！' : '可至「帳單支付」新增您的悠遊卡或儲值卡，即可開始智慧對帳！')
                  : (isCredit ? '請至「帳單支付」設定家裡的信用卡與結帳日，即可開始智慧對帳！' : '請至「帳單支付」新增家裡的悠遊卡或儲值卡，即可開始智慧對帳！')}
              </Text>
            </View>
          ) : isCredit && showStatementVault ? (
            /* 🗂️ 歷年已存電子帳單庫總覽視圖 */
            <ScrollView style={styles.scrollArea} showsVerticalScrollIndicator={false}>
              <View style={styles.vaultBannerCard}>
                <View style={styles.vaultBannerHeader}>
                  <Text style={[styles.vaultBannerTitle, { flex: 1, marginRight: 8 }]}>🗂️ 雲端信用卡電子帳單庫</Text>
                  <TouchableOpacity
                    style={styles.vaultRefreshBtn}
                    onPress={refreshStatements}
                    disabled={loadingStatements}
                  >
                    <Text style={styles.vaultRefreshBtnText}>
                      {loadingStatements ? '同步中...' : '🔄 重新整理'}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.vaultBannerSub}>
                  獨立存放於 Supabase Storage，完全不佔用記帳資料庫空間
                </Text>

                <View style={styles.quotaRow}>
                  <Text style={styles.quotaLabel}>
                    📦 已存 {statements.length} 份帳單 · 雲端空間用量：{formatFileSize(totalStorageBytes)} / 1,024 MB ({quotaPercent < 0.01 && totalStorageBytes > 0 ? '<0.01' : quotaPercent.toFixed(2)}%)
                  </Text>
                </View>
                <View style={styles.quotaBarTrack}>
                  <View
                    style={[
                      styles.quotaBarFill,
                      { width: `${Math.max(totalStorageBytes > 0 ? 1.5 : 0, quotaPercent)}%` },
                    ]}
                  />
                </View>
              </View>

              {/* 帳單庫卡片篩選列 */}
              <HorizontalScrollView showsHorizontalScrollIndicator={false} contentContainerStyle={styles.vaultFilterScroll}>
                <TouchableOpacity
                  style={[styles.vaultFilterChip, !vaultFilterCardId && styles.vaultFilterChipActive]}
                  onPress={() => setVaultFilterCardId('')}
                >
                  <Text style={[styles.vaultFilterChipText, !vaultFilterCardId && styles.vaultFilterChipTextActive]}>
                    全部卡片 ({statements.length})
                  </Text>
                </TouchableOpacity>
                {creditCards.map(card => {
                  const count = statements.filter(s => s.cardId === card.id).length;
                  const active = vaultFilterCardId === card.id;
                  return (
                    <TouchableOpacity
                      key={card.id}
                      style={[styles.vaultFilterChip, active && styles.vaultFilterChipActive]}
                      onPress={() => setVaultFilterCardId(active ? '' : card.id)}
                    >
                      <Text style={[styles.vaultFilterChipText, active && styles.vaultFilterChipTextActive]}>
                        💳 {card.name} ({count})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </HorizontalScrollView>

              {filteredVaultStatements.length === 0 ? (
                <View style={styles.emptyTxBox}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>📭</Text>
                  <Text style={styles.emptyTxText}>
                    目前尚無已歸檔的信用卡電子帳單
                  </Text>
                  <Text style={[styles.emptyTxText, { marginTop: 4, fontSize: 11 }]}>
                    返回對帳頁面後，選擇月份並點擊「📤 上傳本期電子帳單」即可歸檔！
                  </Text>
                </View>
              ) : (
                filteredVaultStatements.map(stmt => {
                  const card = creditCards.find(c => c.id === stmt.cardId);
                  const isImg = isImageStatement(stmt);
                  const d = new Date(stmt.createdAt);
                  const uploadDateStr = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
                  return (
                    <View key={stmt.path} style={styles.vaultItemCard}>
                      <View style={styles.vaultItemTop}>
                        <View style={styles.vaultFileIconBox}>
                          <Text style={{ fontSize: 20 }}>{isImg ? '🖼️' : '📄'}</Text>
                        </View>
                        <View style={{ flex: 1, marginRight: 8 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                            <View style={styles.vaultCycleBadge}>
                              <Text style={styles.vaultCycleBadgeText}>{stmt.cycleKey} 期帳單</Text>
                            </View>
                            <Text style={styles.vaultCardName}>
                              💳 {card?.name || '信用卡'}{card?.last_four_digits ? ` (*${card.last_four_digits})` : ''}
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
                          style={styles.vaultActionSecondary}
                          onPress={() => {
                            setSelectedCardId(stmt.cardId);
                            setSelectedCycleKey(stmt.cycleKey);
                            setShowStatementVault(false);
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.vaultActionSecondaryText}>🔍 對帳明細</Text>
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
              <View style={{ height: 30 }} />
            </ScrollView>
          ) : isCredit && showPassbook ? (
            /* 📜 歷史帳單存摺總覽視圖 */
            <ScrollView style={styles.scrollArea} showsVerticalScrollIndicator={false}>
              <View style={styles.passbookBannerCard}>
                <Text style={styles.passbookBannerTitle}>📜 信用卡歷期帳單存摺</Text>
                <Text style={styles.passbookBannerSub}>
                  依發卡機構自動歸戶彙總，完美對齊網銀與存摺扣款金額
                </Text>

                {/* 存摺總計四大指標看板 */}
                <View style={styles.passbookStatsRow}>
                  <View style={styles.passbookStatBox}>
                    <Text style={styles.passbookStatLabel}>累計扣繳總額</Text>
                    <Text style={styles.passbookStatVal} numberOfLines={1}>
                      ${passbookStats.totalAmount.toLocaleString()}
                    </Text>
                  </View>
                  <View style={styles.passbookStatBox}>
                    <Text style={styles.passbookStatLabel}>帳單期數</Text>
                    <Text style={styles.passbookStatVal}>{passbookStats.totalCycles} 期</Text>
                  </View>
                  <View style={styles.passbookStatBox}>
                    <Text style={styles.passbookStatLabel}>全數核對</Text>
                    <Text style={[styles.passbookStatVal, { color: '#10B981' }]}>
                      {passbookStats.fullyReconciledCycles} 期
                    </Text>
                  </View>
                  <View style={styles.passbookStatBox}>
                    <Text style={styles.passbookStatLabel}>已存帳單</Text>
                    <Text style={[styles.passbookStatVal, { color: colors.brand.primaryText }]}>
                      {passbookStats.totalStatements} 份
                    </Text>
                  </View>
                </View>
              </View>

              {/* 存摺發卡銀行篩選列 */}
              <HorizontalScrollView showsHorizontalScrollIndicator={false} contentContainerStyle={styles.passbookFilterScroll}>
                <TouchableOpacity
                  style={[styles.passbookFilterChip, !passbookBankFilter && styles.passbookFilterChipActive]}
                  onPress={() => setPassbookBankFilter('')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.passbookFilterChipText, !passbookBankFilter && styles.passbookFilterChipTextActive]}>
                    全部銀行 ({passbookEntries.length})
                  </Text>
                </TouchableOpacity>
                {passbookBanks.map(b => {
                  const active = passbookBankFilter === b.name;
                  return (
                    <TouchableOpacity
                      key={b.name}
                      style={[styles.passbookFilterChip, active && styles.passbookFilterChipActive]}
                      onPress={() => setPassbookBankFilter(active ? '' : b.name)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.passbookFilterChipText, active && styles.passbookFilterChipTextActive]}>
                        🏛️ {b.name} ({b.count})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </HorizontalScrollView>

              {/* 存摺項目母子階層列表 */}
              {filteredPassbookEntries.length === 0 ? (
                <View style={styles.emptyTxBox}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>📜</Text>
                  <Text style={styles.emptyTxText}>尚無此篩選條件下的歷史帳單紀錄</Text>
                  <Text style={[styles.emptyTxText, { marginTop: 4, fontSize: 11 }]}>
                    當信用卡有刷卡消費或上傳電子帳單時，將自動在此彙總為銀行扣款存摺！
                  </Text>
                </View>
              ) : (
                filteredPassbookEntries.map(entry => {
                  const isExpanded = expandedPassbookKeys.has(entry.id);
                  return (
                    <View key={entry.id} style={styles.passbookCard}>
                      {/* 母層卡片：銀行總額與核對狀態 */}
                      <TouchableOpacity
                        style={styles.passbookCardHeader}
                        onPress={() => togglePassbookExpanded(entry.id)}
                        activeOpacity={0.7}
                      >
                        <View style={styles.passbookHeaderLeft}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <Text style={styles.passbookBankName}>🏛️ {entry.issuerName}</Text>
                            {!!entry.cardholderName && (
                              <View style={styles.passbookUserBadge}>
                                <Text style={styles.passbookUserBadgeText}>{entry.cardholderName}</Text>
                              </View>
                            )}
                            {entry.isMultiCard && (
                              <View style={styles.passbookMultiBadge}>
                                <Text style={styles.passbookMultiBadgeText}>{entry.cards.length}張卡</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.passbookCycleName}>
                            {entry.cycleName} · {entry.rangeText} (每月{entry.billingCycleDate}號結帳)
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 }}>
                            <View
                              style={[
                                styles.passbookStatusBadge,
                                entry.isAllReconciled ? styles.passbookStatusBadgeDone : styles.passbookStatusBadgePending,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.passbookStatusBadgeText,
                                  entry.isAllReconciled ? styles.passbookStatusTextDone : styles.passbookStatusTextPending,
                                ]}
                              >
                                {entry.isAllReconciled ? '✓ 全數核對完成' : `○ 待核對 ${entry.reconciledCount}/${entry.totalCount} 筆`}
                              </Text>
                            </View>
                            {entry.statement && (
                              <TouchableOpacity
                                style={styles.passbookStmtMiniBtn}
                                onPress={() => handleOpenStatement(entry.statement!)}
                                activeOpacity={0.7}
                              >
                                <Text style={styles.passbookStmtMiniText}>📎 電子帳單</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        </View>

                        <View style={styles.passbookHeaderRight}>
                          <Text style={styles.passbookAmountLabel}>銀行應繳總額</Text>
                          <Text style={styles.passbookAmountValue}>
                            NT$ {entry.totalAmount.toLocaleString()}
                          </Text>
                          {entry.totalRebate > 0 && (
                            <Text style={styles.passbookRebateText}>
                              已折抵 ${entry.totalRebate.toLocaleString()}
                            </Text>
                          )}
                          <Text style={styles.passbookExpandHint}>
                            {isExpanded ? '收起各卡 ▲' : '展開小計 ▼'}
                          </Text>
                        </View>
                      </TouchableOpacity>

                      {/* 子層明細（點擊母層展開） */}
                      {isExpanded && (
                        <View style={styles.passbookChildrenBox}>
                          <Text style={styles.passbookChildrenTitle}>各卡扣繳明細：</Text>
                          {entry.cardSubtotals.map(sub => (
                            <View key={sub.card.id} style={styles.passbookChildRow}>
                              <View style={{ flex: 1, marginRight: 8 }}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                  <Text style={styles.passbookChildCardName} numberOfLines={1}>
                                    {sub.card.name}
                                  </Text>
                                  {sub.card.last_four_digits ? (
                                    <Text style={styles.passbookChildCardDigits}>
                                      (*{sub.card.last_four_digits})
                                    </Text>
                                  ) : null}
                                </View>
                                <Text style={styles.passbookChildMeta}>
                                  {sub.totalCount} 筆消費 · {sub.totalCount > 0 && sub.isAllReconciled ? '✓ 全數已核對' : `已核對 ${sub.reconciledCount}/${sub.totalCount}`}
                                </Text>
                              </View>
                              <View style={{ alignItems: 'flex-end', marginRight: 10 }}>
                                <Text style={styles.passbookChildAmount}>
                                  NT$ {sub.totalAmount.toLocaleString()}
                                </Text>
                              </View>
                              <TouchableOpacity
                                style={styles.passbookGoSingleBtn}
                                onPress={() => handleNavigateToReconcile(sub.card.id, entry.cycleKey, 'single')}
                                activeOpacity={0.7}
                              >
                                <Text style={styles.passbookGoSingleText}>單卡對帳</Text>
                              </TouchableOpacity>
                            </View>
                          ))}

                          {entry.isMultiCard && (
                            <TouchableOpacity
                              style={styles.passbookGoCombinedBtn}
                              onPress={() => handleNavigateToReconcile(entry.cards[0].id, entry.cycleKey, 'combined')}
                              activeOpacity={0.7}
                            >
                              <Text style={styles.passbookGoCombinedText}>
                                🏛️ 前往此期【{entry.issuerName}】全卡合併對帳 →
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })
              )}
              <View style={{ height: 30 }} />
            </ScrollView>
          ) : (
            <ScrollView
              ref={scrollViewRef}
              style={styles.scrollArea}
              contentContainerStyle={{ paddingBottom: keyboardOffset > 0 ? keyboardOffset + 60 : 30 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {/* 卡片選擇標籤橫向滑軌 */}
              <Text style={styles.sectionHeader} maxFontSizeMultiplier={1.15}>
                {isCredit ? '選擇核對的信用卡' : '選擇核對的悠遊卡 / 儲值卡'}
              </Text>
              <HorizontalScrollView
                ref={cardSelectorScrollRef}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.cardSelectorScroll}
                onLayout={(e) => {
                  cardSelectorViewportWidthRef.current = e.nativeEvent.layout.width;
                  const pending = pendingCardScrollRef.current;
                  if (pending && scrollCardIntoView(pending.cardId, pending.animated)) {
                    pendingCardScrollRef.current = null;
                  }
                }}
              >
                {activeCards.map(card => {
                  const isSelected = (currentCard?.id || activeCards[0]?.id) === card.id;
                  const cardholder = getMemberById(card.user_id);
                  const cardStmtCount = isCredit ? statements.filter(s => s.cardId === card.id).length : 0;
                  const accentColor = resolveCardAccentColor(
                    card.color,
                    isDark,
                    isCredit ? '#1E40AF' : '#0284C7',
                    isCredit ? '#60A5FA' : '#38BDF8'
                  );
                  return (
                    <TouchableOpacity
                      key={card.id}
                      onLayout={(e) => {
                        const { x, width } = e.nativeEvent.layout;
                        cardChipLayoutsRef.current[card.id] = { x, width };
                        const pending = pendingCardScrollRef.current;
                        if (pending && pending.cardId === card.id && scrollCardIntoView(card.id, pending.animated)) {
                          pendingCardScrollRef.current = null;
                        }
                      }}
                      style={[
                        styles.cardSelectChip,
                        { borderLeftWidth: 4, borderLeftColor: accentColor },
                        isSelected && {
                          borderColor: accentColor,
                          borderLeftColor: accentColor,
                          backgroundColor: isDark ? `${accentColor}26` : `${accentColor}16`,
                        },
                      ]}
                      onPress={() => {
                        setSelectedCardId(card.id);
                        setSelectedCycleKey('');
                        setShowRebateForm(false);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.cardSelectIcon}>{card.icon || (isCredit ? '💳' : '🚌')}</Text>
                      <View>
                        <Text
                          style={[
                            styles.cardSelectName,
                            isSelected && {
                              color: accentColor,
                              fontWeight: '700',
                            },
                          ]}
                          maxFontSizeMultiplier={1.15}
                        >
                          {isSelected ? '✓ ' : ''}{card.name}{isCredit && card.last_four_digits ? ` (*${card.last_four_digits})` : ''}
                          {cardStmtCount > 0 ? ` 📎${cardStmtCount}` : ''}
                        </Text>
                        <Text style={styles.cardSelectCycle} maxFontSizeMultiplier={1.15}>
                          {cardholder ? `${cardholder.display_name} · ` : '全家通用 · '}
                          {isCredit
                            ? `每月 ${card.billing_cycle_date || 15} 號結帳`
                            : `餘額 NT$ ${card.balance.toLocaleString()}`}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </HorizontalScrollView>

              {/* 週期 / 自然月份選擇器 */}
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionHeader} maxFontSizeMultiplier={1.15}>
                  {isCredit ? '選擇帳單期 (有 📎 代表已存電子帳單)' : '選擇對帳月份 (自然月 1 號至月底)'}
                </Text>
                {cycleCount > 6 && (
                  <Text style={styles.cycleCountBadge} maxFontSizeMultiplier={1.15}>
                    已展開至最近 {cycleCount} {isCredit ? '期' : '個月'}
                  </Text>
                )}
              </View>
              <HorizontalScrollView showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cycleSelectorScroll}>
                {billingCycles.map(cycle => {
                  const isSelected = (currentCycle?.key || billingCycles[0]?.key) === cycle.key;
                  const hasStmt = isCredit && cardStatementCycleSet.has(cycle.key);
                  return (
                    <TouchableOpacity
                      key={cycle.key}
                      style={[
                        styles.cycleChip,
                        hasStmt && styles.cycleChipWithStmt,
                        isSelected && styles.cycleChipActive,
                      ]}
                      onPress={() => {
                        setSelectedCycleKey(cycle.key);
                        setShowRebateForm(false);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[styles.cycleChipText, isSelected && styles.cycleChipTextActive]}
                        maxFontSizeMultiplier={1.15}
                      >
                        {hasStmt ? '📎 ' : ''}{cycle.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}

                {/* 動態載入更多期數按鈕 */}
                {cycleCount < 36 ? (
                  <TouchableOpacity
                    style={styles.loadMoreCycleChip}
                    onPress={() => setCycleCount(prev => Math.min(prev + 6, 36))}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.loadMoreCycleText} maxFontSizeMultiplier={1.15}>
                      {isCredit ? '+ 查看更早帳單' : '+ 查看更早月份'}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.maxCycleChip}>
                    <Text style={styles.maxCycleText} maxFontSizeMultiplier={1.15}>
                      已顯示上限 36 期
                    </Text>
                  </View>
                )}

                {/* 展開超過 6 期時提供收起按鈕 */}
                {cycleCount > 6 && (
                  <TouchableOpacity
                    style={styles.collapseCycleChip}
                    onPress={() => {
                      setCycleCount(6);
                      const recent6 = billingCycles.slice(0, 6);
                      if (!recent6.some(c => c.key === selectedCycleKey)) {
                        setSelectedCycleKey('');
                      }
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.collapseCycleText} maxFontSizeMultiplier={1.15}>
                      {isCredit ? '收回至最近 6 期 ▴' : '收回至最近 6 個月 ▴'}
                    </Text>
                  </TouchableOpacity>
                )}
              </HorizontalScrollView>

              {/* 同發卡機構多卡歸戶：單卡 ⇄ 全行多卡合併切換膠囊 */}
              {isCredit && hasSiblingCards && currentIssuerGroup && (
                <View style={styles.modeToggleWrapper}>
                  <View style={styles.modeToggleContainer}>
                    <TouchableOpacity
                      style={[styles.modeToggleBtn, effectiveViewMode === 'single' && styles.modeToggleBtnActive]}
                      onPress={() => setReconcileViewMode('single')}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[styles.modeToggleText, effectiveViewMode === 'single' && styles.modeToggleTextActive]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.15}
                      >
                        💳 單卡 ({currentCard.name})
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.modeToggleBtn, effectiveViewMode === 'combined' && styles.modeToggleBtnActive]}
                      onPress={() => setReconcileViewMode('combined')}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[styles.modeToggleText, effectiveViewMode === 'combined' && styles.modeToggleTextActive]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.15}
                      >
                        🏛️ {currentIssuerGroup.issuer.shortName}合併 ({currentIssuerGroup.cards.length}張)
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* 本期 / 本月對帳看板卡片 */}
              {currentCycle && currentCard && (
                <View style={styles.summaryCard}>
                  <View style={styles.summaryTopRow}>
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={styles.summaryCycleName}>
                        {isCredit && effectiveViewMode === 'combined' && currentIssuerGroup
                          ? `🏛️ ${currentIssuerGroup.issuer.shortName} · ${currentCycle.cycleName} (全行合併)`
                          : currentCycle.cycleName}
                      </Text>
                      <Text style={styles.summaryDateRange}>
                        {isCredit ? '帳單週期：' : '自然月份：'}{currentCycle.rangeText}
                        {isCredit && effectiveViewMode === 'combined' && currentIssuerGroup && (
                          ` · 包含 ${currentIssuerGroup.cards.length} 張卡片`
                        )}
                      </Text>
                      {!isCredit && (
                        <View style={styles.currentBalancePill}>
                          <Text style={styles.currentBalanceLabel}>卡片即時餘額</Text>
                          <Text style={styles.currentBalanceValue}>NT$ {currentCard.balance.toLocaleString()}</Text>
                        </View>
                      )}
                    </View>

                    {isCredit ? (
                      <View style={styles.summaryAmountBox}>
                        <Text style={styles.summaryAmountLabel}>
                          {effectiveViewMode === 'combined' && currentIssuerGroup
                            ? `${currentIssuerGroup.issuer.shortName} 合併應繳總額`
                            : stats.totalRebate > 0
                            ? '折抵後實際應繳'
                            : '本期累積應繳'}
                        </Text>
                        <Text style={styles.summaryAmountValue}>
                          NT$ {stats.totalAmount.toLocaleString()}
                        </Text>
                        {stats.totalRebate > 0 && (
                          <Text style={styles.summaryRebateBreakdownText}>
                            刷卡 ${stats.totalSpend.toLocaleString()} - 折抵 ${stats.totalRebate.toLocaleString()}
                          </Text>
                        )}
                      </View>
                    ) : (
                      <View style={styles.storedValueStatsBox}>
                        <View style={styles.storedValueStatRow}>
                          <Text style={styles.storedValueStatLabel}>本月刷卡扣款</Text>
                          <Text style={styles.storedValueSpendValue}>
                            -NT$ {stats.totalSpend.toLocaleString()}
                          </Text>
                        </View>
                        <Text style={styles.storedValueStatSub}>共 {stats.spendCount} 筆消費</Text>

                        <View style={[styles.storedValueStatRow, { marginTop: 5 }]}>
                          <Text style={styles.storedValueStatLabel}>本月加值存入</Text>
                          <Text style={styles.storedValueTopUpValue}>
                            +NT$ {stats.totalTopUp.toLocaleString()}
                          </Text>
                        </View>
                        <Text style={styles.storedValueStatSub}>共 {stats.topUpCount} 次加值</Text>
                      </View>
                    )}
                  </View>

                  {/* 進度條 */}
                  <View style={styles.progressSection}>
                    <View style={styles.progressInfoRow}>
                      <Text style={styles.progressText}>
                        對帳進度：已核對 {stats.reconciledCount} / {stats.totalCount} 筆 ({stats.progressPercent}%)
                      </Text>
                      {stats.isAllReconciled && (
                        <Text style={styles.allReconciledBadge}>🎉 全數核對完成</Text>
                      )}
                    </View>
                    <View style={styles.progressBarTrack}>
                      <View
                        style={[
                          styles.progressBarFill,
                          {
                            width: `${stats.progressPercent}%`,
                            backgroundColor: stats.isAllReconciled
                              ? '#10B981'
                              : (isCredit ? '#3B82F6' : '#0284C7'),
                          },
                        ]}
                      />
                    </View>
                  </View>

                  {/* 🏛️ 合併模式下各卡應繳小計清單 */}
                  {isCredit && effectiveViewMode === 'combined' && cardSubtotals.length > 0 && (
                    <View style={styles.subtotalsContainer}>
                      <Text style={styles.subtotalsTitle}>
                        各卡應繳小計 ({cardSubtotals.length} 張)：
                      </Text>
                      <View style={styles.subtotalsRow}>
                        {cardSubtotals.map(item => (
                          <View key={item.card.id} style={styles.subtotalPill}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <Text style={styles.subtotalCardName} numberOfLines={1}>
                                {item.card.name}
                              </Text>
                              {item.card.last_four_digits ? (
                                <Text style={styles.subtotalCardDigits}>
                                  (*{item.card.last_four_digits})
                                </Text>
                              ) : null}
                            </View>
                            <Text style={styles.subtotalAmount}>
                              NT$ {item.totalAmount.toLocaleString()}
                            </Text>
                            <Text style={styles.subtotalMeta}>
                              {item.totalCount} 筆 · {item.totalCount > 0 && item.isAllReconciled ? '✓ 全數核對' : `${item.reconciledCount}/${item.totalCount} 核對`}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}

                  {/* 🎉 全數核對完成溫馨提示橫幅 */}
                  {isCredit && stats.isAllReconciled && stats.totalAmount > 0 && canManageCurrentCard && (
                    <View style={styles.reconciledSuccessBanner}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                        <Text style={{ fontSize: 16 }}>🎉</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.reconciledSuccessTitle}>
                            {effectiveViewMode === 'combined' && currentIssuerGroup
                              ? `${currentIssuerGroup.issuer.shortName} 全行帳單已全數核對完成！`
                              : `${currentCard.name} 本期消費已全數核對完成！`}
                          </Text>
                          <Text style={styles.reconciledSuccessSubtitle}>
                            本期實際應繳 NT$ {stats.totalAmount.toLocaleString()} · 帳目完全相符
                          </Text>
                        </View>
                      </View>
                    </View>
                  )}

                  {/* 💳 信用卡專屬：電子帳單存取區 ＆ 刷卡回饋折抵工具列 */}
                  {isCredit && (
                    <View style={styles.creditToolsContainer}>
                      {currentStatement ? (
                        <View style={styles.attachedStmtBar}>
                          <TouchableOpacity
                            style={styles.attachedStmtMain}
                            onPress={() => handleOpenStatement(currentStatement)}
                            activeOpacity={0.7}
                          >
                            <Text style={{ fontSize: 18, marginRight: 8 }}>
                              {isImageStatement(currentStatement) ? '🖼️' : '📄'}
                            </Text>
                            <View style={{ flex: 1 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <Text style={styles.attachedStmtTitle} numberOfLines={1}>
                                  {currentStatement.originalName}
                                </Text>
                                {currentStatement.isShared && (
                                  <View style={{ backgroundColor: colors.brand.primarySubtle, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: colors.brand.primaryBorder }}>
                                    <Text style={{ fontSize: 10, fontWeight: '700', color: colors.brand.primaryText }}>
                                      🏛️ {currentStatement.issuerName || '同銀行'}共享
                                    </Text>
                                  </View>
                                )}
                              </View>
                              <Text style={styles.attachedStmtMeta}>
                                {currentStatement.isShared
                                  ? `同戶共用帳單 (由 ${currentStatement.sharedFromCardName || '姊妹卡'} 提供) · ${formatFileSize(currentStatement.size)}`
                                  : `點擊查看電子帳單 · ${formatFileSize(currentStatement.size)}`}
                              </Text>
                            </View>
                          </TouchableOpacity>

                          <View style={styles.attachedStmtActions}>
                            <TouchableOpacity
                              style={styles.stmtMiniBtn}
                              onPress={() => handleOpenStatement(currentStatement)}
                            >
                              <Text style={styles.stmtMiniBtnPrimaryText}>查看</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.stmtMiniBtn}
                              onPress={handleUploadStatement}
                              disabled={uploadingStatement}
                            >
                              <Text style={styles.stmtMiniBtnText}>重傳</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.stmtMiniBtn, styles.stmtMiniBtnDanger]}
                              onPress={() => handleDeleteStatement(currentStatement)}
                              disabled={uploadingStatement}
                            >
                              <Text style={styles.stmtMiniBtnDangerText}>🗑️</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : null}

                      {canManageCurrentCard ? (
                        <View style={styles.creditActionBtnRow}>
                          {!currentStatement && (
                            <TouchableOpacity
                              style={styles.creditActionBtnStmt}
                              onPress={handleUploadStatement}
                              disabled={uploadingStatement}
                              activeOpacity={0.7}
                            >
                              {uploadingStatement ? (
                                <ActivityIndicator size="small" color={colors.brand.primary} />
                              ) : (
                                <Text style={styles.creditActionBtnStmtText} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                                  📤 上傳電子帳單
                                </Text>
                              )}
                            </TouchableOpacity>
                          )}

                          <TouchableOpacity
                            style={[
                              styles.creditActionBtnRebate,
                              showRebateForm && styles.creditActionBtnRebateActive,
                            ]}
                            onPress={() => setShowRebateForm(prev => !prev)}
                            activeOpacity={0.7}
                          >
                            <Text
                              style={[
                                styles.creditActionBtnRebateText,
                                showRebateForm && styles.creditActionBtnRebateTextActive,
                              ]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.08}
                            >
                              {showRebateForm ? '✕ 收起回饋折抵' : '🎁 ＋記回饋 / 退刷'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <View
                          style={{
                            backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7',
                            borderWidth: isDark ? 1 : 0,
                            borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : 'transparent',
                            paddingHorizontal: 12,
                            paddingVertical: 8,
                            borderRadius: 8,
                            marginHorizontal: 16,
                            marginTop: 10,
                            marginBottom: 4,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Text style={{ fontSize: 13 }}>🔒</Text>
                          <Text style={{ fontSize: 12, color: isDark ? '#FCD34D' : '#92400E', flex: 1 }}>
                            全家瀏覽模式：此卡片屬於其他成員，僅供瀏覽消費明細。若需進行對帳或折抵，請切換至「我的」視角。
                          </Text>
                        </View>
                      )}

                      {/* 🎁 快速新增本期回饋折抵面板 */}
                      {showRebateForm && (
                        <View style={styles.rebateFormBox}>
                          <Text style={styles.rebateFormHeader}>
                            🎁 登記本期帳單回饋折抵 / 退刷（將自動從本期應繳金額扣除）
                          </Text>

                          <View style={styles.rebatePresetRow}>
                            {REBATE_PRESET_TAGS.map(tag => {
                              const active = rebateTitle === tag;
                              return (
                                <TouchableOpacity
                                  key={tag}
                                  style={[styles.rebatePresetChip, active && styles.rebatePresetChipActive]}
                                  onPress={() => setRebateTitle(tag)}
                                >
                                  <Text
                                    style={[
                                      styles.rebatePresetChipText,
                                      active && styles.rebatePresetChipTextActive,
                                    ]}
                                  >
                                    {tag}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>

                          <View style={styles.rebateInputRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.rebateInputLabel}>折抵項目名稱</Text>
                              <TextInput
                                style={styles.rebateTextInput}
                                value={rebateTitle}
                                onChangeText={setRebateTitle}
                                onFocus={scrollToRebateInput}
                                placeholder="例如：現金回饋折抵"
                                placeholderTextColor="#94A3B8"
                              />
                            </View>
                            <View style={{ width: 120 }}>
                              <Text style={styles.rebateInputLabel}>折抵金額 (NT$)</Text>
                              <TextInput
                                style={[styles.rebateTextInput, styles.rebateAmountInput]}
                                value={rebateAmount}
                                onChangeText={setRebateAmount}
                                onFocus={scrollToRebateInput}
                                keyboardType="numeric"
                                placeholder="例如 200"
                                placeholderTextColor="#94A3B8"
                              />
                            </View>
                          </View>

                          {/* 🎁 入帳分類切換按鈕 (Item 3) */}
                          <View style={styles.rebateCategorySection}>
                            <View style={styles.rebateCategoryHeaderRow}>
                              <Text style={styles.rebateInputLabel}>入帳分類 (點擊切換)</Text>
                              <Text style={styles.rebateCategoryHint}>
                                預設為獎金回饋，不灌水薪資收入
                              </Text>
                            </View>
                            <HorizontalScrollView
                              showsHorizontalScrollIndicator={false}
                              contentContainerStyle={styles.rebateCategoryList}
                            >
                              {incomeCategories.map(cat => {
                                const isSelected =
                                  (selectedRebateCategoryId || defaultRebateCategory?.id) === cat.id;
                                return (
                                  <TouchableOpacity
                                    key={cat.id}
                                    style={[
                                      styles.rebateCategoryChip,
                                      isSelected && styles.rebateCategoryChipActive,
                                    ]}
                                    onPress={() => setSelectedRebateCategoryId(cat.id)}
                                    activeOpacity={0.7}
                                  >
                                    <Text style={styles.rebateCategoryChipIcon}>
                                      {getCategoryIcon(cat.icon)}
                                    </Text>
                                    <Text
                                      style={[
                                        styles.rebateCategoryChipText,
                                        isSelected && styles.rebateCategoryChipTextActive,
                                      ]}
                                    >
                                      {cat.name}
                                    </Text>
                                    {isSelected && (
                                      <Text style={styles.rebateCategoryChipCheck}>✓</Text>
                                    )}
                                  </TouchableOpacity>
                                );
                              })}
                            </HorizontalScrollView>
                          </View>

                          <TouchableOpacity
                            style={styles.rebateSubmitBtn}
                            onPress={handleSaveRebate}
                            disabled={savingRebate}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.rebateSubmitBtnText}>
                              {savingRebate ? '儲存中...' : '✓ 確認折抵並扣減本期應繳'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  )}

                  {/* 🚌 悠遊卡專屬：卡號展示、一鍵複製與官網查詢工具列 */}
                  {!isCredit && currentCard && (
                    <View style={styles.easyCardToolsContainer}>
                      <View style={styles.easyCardBar}>
                        <View style={styles.easyCardMainInfo}>
                          <Text style={{ fontSize: 20, marginRight: 8 }}>🚌</Text>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <Text style={styles.easyCardTitle}>悠遊卡卡號：</Text>
                              {currentCard.card_number || currentCard.last_four_digits ? (
                                <Text style={styles.easyCardNumberCode} selectable>
                                  {currentCard.card_number || currentCard.last_four_digits}
                                </Text>
                              ) : (
                                <Text style={styles.easyCardNumberUnset}>尚未設定（可至卡片管理補填）</Text>
                              )}
                            </View>
                            <Text style={styles.easyCardMeta}>
                              官網查詢悠遊卡歷史搭乘明細與即時餘額需輸入完整卡號
                            </Text>
                          </View>
                        </View>

                        <View style={styles.easyCardActions}>
                          {(currentCard.card_number || currentCard.last_four_digits) && (
                            <TouchableOpacity
                              style={styles.easyCardCopyBtn}
                              onPress={() => {
                                const num = currentCard.card_number || currentCard.last_four_digits || '';
                                handleCopyEasyCardNumber(num);
                              }}
                              activeOpacity={0.7}
                            >
                              <Text style={styles.easyCardCopyBtnText}>📋 複製卡號</Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity
                            style={styles.easyCardQueryBtn}
                            onPress={() => handleOpenOfficialEasyCardQuery(currentCard.card_number || currentCard.last_four_digits)}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.easyCardQueryBtnText}>🔗 悠遊卡官網查詢</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  )}
                </View>
              )}

              {/* 明細清單 */}
              <View style={styles.txListHeader}>
                <Text style={styles.txListTitle}>
                  {isCredit
                    ? effectiveViewMode === 'combined' && currentIssuerGroup
                      ? `🏛️ ${currentIssuerGroup.issuer.shortName}全卡合併消費與折抵 (${cycleTransactions.length} 筆)`
                      : `本期消費與折抵明細 (${cycleTransactions.length} 筆)`
                    : `當月收支與加值明細 (${cycleTransactions.length} 筆)`}
                </Text>
                <Text style={styles.txListHint}>核對無誤請點擊右側按鈕打勾 ✍️</Text>
              </View>

              {cycleTransactions.length === 0 ? (
                <View style={styles.emptyTxBox}>
                  <Text style={styles.emptyTxText}>
                    {isCredit
                      ? effectiveViewMode === 'combined' && currentIssuerGroup
                        ? `本期帳單週期內尚無【${currentIssuerGroup.issuer.shortName}】任何信用卡的刷卡或折抵紀錄`
                        : '本期帳單週期內尚無此信用卡的刷卡或折抵紀錄'
                      : '本月份內尚無此悠遊卡的扣款或加值紀錄'}
                  </Text>
                </View>
              ) : (
                cycleTransactions.map(tx => {
                  const isTopUp = !isCredit && currentCard && isTopUpTransaction(tx, currentCard, paymentAccounts);
                  const isRebate = isCredit && tx.type === 'income';
                  const isCreditTransfer = isCredit && tx.type === 'transfer';
                  const parsedDiscount = tx.type === 'expense' ? parseExpenseDiscount(tx.note) : null;
                  const cat = getCategoryById(tx.category_id, tx.category);
                  const d = new Date(tx.transacted_at);
                  const dateStr = `${d.getMonth() + 1}/${d.getDate()}`;
                  const merchantTitle = isTopUp
                    ? (tx.merchant || `${currentCard.name}儲值`)
                    : isRebate
                    ? (tx.merchant || cat?.name || '刷卡回饋折抵')
                    : isCreditTransfer
                    ? (tx.merchant || '加值轉出扣款')
                    : (tx.merchant || cat?.name || (isCredit ? '消費' : '悠遊卡扣款'));

                  const hasCardOriginBadge = isCredit && effectiveViewMode === 'combined';
                  const payMethodBadgeInfo = (() => {
                    if (!isCredit || isRebate || isCreditTransfer || !tx.payment_method || tx.payment_method === 'credit_card') {
                      return null;
                    }
                    const normalizedId = (tx.payment_method && KNOWN_PAYMENT_METHOD_UUIDS[tx.payment_method]) || tx.payment_method;
                    const allMethods = paymentMethods && paymentMethods.length > 0 ? paymentMethods : DEFAULT_PAYMENT_METHODS;
                    const pm = allMethods.find(m => m.id === tx.payment_method || m.id === normalizedId)
                      || DEFAULT_PAYMENT_METHODS.find(m => m.id === tx.payment_method || m.id === normalizedId);

                    if (pm) {
                      return {
                        icon: pm.icon || '📱',
                        name: pm.name,
                        color: pm.color || '#3B82F6',
                      };
                    }

                    // 若為 UUID 格式且查無對應定義，安全隱藏以防亂碼外洩
                    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tx.payment_method);
                    if (isUUID) {
                      return null;
                    }

                    return {
                      icon: '📱',
                      name: tx.payment_method,
                      color: '#3B82F6',
                    };
                  })();

                  const hasAnyBadge =
                    hasCardOriginBadge ||
                    !!isTopUp ||
                    !!isRebate ||
                    !!isCreditTransfer ||
                    !!payMethodBadgeInfo ||
                    !!parsedDiscount?.hasDiscount;

                  return (
                    <View key={tx.id} style={[styles.txRow, tx.is_reconciled && styles.txRowReconciled]}>
                      {/* 類別圖示 */}
                      <View
                        style={[
                          styles.catIconBox,
                          {
                            backgroundColor:
                              isTopUp || isRebate ? '#ECFDF5' : isCreditTransfer ? '#EEF2FF' : `${cat?.color || '#3B82F6'}20`,
                          },
                        ]}
                      >
                        <Text style={styles.catIcon}>
                          {isTopUp ? '💰' : isRebate ? '🎁' : isCreditTransfer ? '⇄' : getCategoryIcon(cat?.icon)}
                        </Text>
                      </View>

                      {/* 左欄：商家名稱 -> 標籤列 -> 日期與備註 */}
                      <TouchableOpacity
                        style={styles.txInfoCol}
                        onPress={() => onEditTransaction?.(tx)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.txMerchantName} numberOfLines={1}>
                          {merchantTitle}
                        </Text>

                        {hasAnyBadge && (
                          <View style={styles.txBadgeRow}>
                            {hasCardOriginBadge && (() => {
                              const sourceCard = paymentAccounts.find(a => a.id === tx.account_id);
                              const cardName = sourceCard ? sourceCard.name : currentCard?.name || '信用卡';
                              return (
                                <View style={styles.cardOriginBadge}>
                                  <Text style={styles.cardOriginBadgeText} numberOfLines={1}>
                                    💳 {cardName}
                                  </Text>
                                </View>
                              );
                            })()}
                            {isTopUp && (
                              <View style={styles.topUpBadge}>
                                <Text style={styles.topUpBadgeText}>加值</Text>
                              </View>
                            )}
                            {isRebate && (
                              <View style={styles.topUpBadge}>
                                <Text style={styles.topUpBadgeText}>🎁 折抵/退刷</Text>
                              </View>
                            )}
                            {isCreditTransfer && (
                              <View
                                style={[
                                  styles.topUpBadge,
                                  {
                                    backgroundColor: isDark ? 'rgba(99, 102, 241, 0.18)' : '#EEF2FF',
                                    borderColor: isDark ? 'rgba(129, 140, 248, 0.4)' : '#C7D2FE',
                                  },
                                ]}
                              >
                                <Text style={[styles.topUpBadgeText, { color: isDark ? '#A5B4FC' : '#4F46E5' }]}>加值轉出</Text>
                              </View>
                            )}
                            {payMethodBadgeInfo && (() => {
                              const badgeColor = isDark
                                ? resolveReadableDarkHex(payMethodBadgeInfo.color, '#93C5FD')
                                : payMethodBadgeInfo.color;
                              return (
                                <View
                                  style={[
                                    styles.payMethodTag,
                                    {
                                      borderColor: isDark ? `${badgeColor}55` : `${payMethodBadgeInfo.color}35`,
                                      backgroundColor: isDark ? `${badgeColor}20` : `${payMethodBadgeInfo.color}15`,
                                    },
                                  ]}
                                >
                                  <Text style={[styles.payMethodTagText, { color: badgeColor }]}>
                                    {payMethodBadgeInfo.icon} {payMethodBadgeInfo.name}
                                  </Text>
                                </View>
                              );
                            })()}
                            {!!parsedDiscount?.hasDiscount && (
                              <View style={styles.topUpBadge}>
                                <Text style={styles.topUpBadgeText}>{parsedDiscount.shortBadgeText || parsedDiscount.badgeText}</Text>
                              </View>
                            )}
                          </View>
                        )}

                        <View style={styles.txSubRow}>
                          <Text style={styles.txDate}>{dateStr}</Text>
                          <Text style={styles.txNote} numberOfLines={1}>
                            {(() => {
                              const cleanDisplayNote = stripInvoiceTag(
                                parsedDiscount?.hasDiscount ? parsedDiscount.cleanNote : (tx.note || '')
                              );
                              return cleanDisplayNote ? `· ${cleanDisplayNote}` : '';
                            })()}
                          </Text>
                        </View>
                      </TouchableOpacity>

                      {/* 右欄：金額（上）與核對勾選按鈕（下） */}
                      <View style={styles.txRightCol}>
                        <TouchableOpacity
                          onPress={() => onEditTransaction?.(tx)}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.txAmountText, (isTopUp || isRebate) && styles.txAmountTopUp]} numberOfLines={1}>
                            {isTopUp
                              ? `+NT$ ${Number(tx.amount).toLocaleString()}`
                              : isRebate
                              ? `-NT$ ${Number(tx.amount).toLocaleString()} (折抵)`
                              : `-NT$ ${Number(tx.amount).toLocaleString()}`}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.reconcileBtn,
                            tx.is_reconciled && styles.reconcileBtnActive,
                            !canManageCurrentCard && { opacity: 0.5 },
                          ]}
                          onPress={() => handleToggleReconcile(tx)}
                          activeOpacity={canManageCurrentCard ? 0.7 : 1}
                        >
                          <Text style={[styles.reconcileBtnText, tx.is_reconciled && styles.reconcileBtnTextActive]}>
                            {tx.is_reconciled ? '✓ 已核對' : '○ 待核對'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
              <View style={{ height: 30 }} />
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>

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
                {previewImageStatement?.originalName || '電子帳單預覽'}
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
                style={styles.imgPreviewImage as any}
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

export const CardReconciliationModal = CreditCardReconciliationModal;

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  backdrop: {
    flex: 1,
  },
  sheet: {
    backgroundColor: colors.background.modal,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: '90%',
    maxHeight: '90%',
    paddingTop: 16,
    paddingHorizontal: 16,
    borderTopWidth: isDark ? 1 : 0,
    borderTopColor: isDark ? colors.border.default : 'transparent',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingBottom: 10,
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
  creditActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
    marginBottom: 8,
  },
  vaultToggleBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 10,
    paddingHorizontal: 10,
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  headerJumpBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 9,
    paddingHorizontal: 8,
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
    padding: 4,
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
    marginBottom: 6,
  },
  tabItem: {
    flex: 1,
    paddingVertical: 7,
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
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.muted,
  },
  tabItemTextActive: {
    color: colors.text.primary,
    fontWeight: '700',
  },
  scrollArea: {
    flex: 1,
    marginTop: 6,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 8,
  },
  cycleCountBadge: {
    fontSize: 10.5,
    color: colors.brand.primaryText,
    fontWeight: '600',
    backgroundColor: colors.brand.primarySubtle,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  cardSelectorScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 6,
    paddingBottom: 4,
  },
  cardSelectChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1.5,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    gap: 8,
  },
  cardSelectIcon: {
    fontSize: 18,
  },
  cardSelectName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text.primary,
  },
  cardSelectCycle: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 1,
  },
  cycleSelectorScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 6,
  },
  cycleChip: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  cycleChipWithStmt: {
    borderColor: colors.brand.primaryBorder,
    backgroundColor: colors.background.card,
  },
  cycleChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  cycleChipText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: colors.text.secondary,
  },
  cycleChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  loadMoreCycleChip: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1.5,
    borderColor: colors.brand.primaryBorder,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadMoreCycleText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  collapseCycleChip: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    justifyContent: 'center',
    alignItems: 'center',
  },
  collapseCycleText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.muted,
  },
  maxCycleChip: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  maxCycleText: {
    fontSize: 11,
    color: colors.text.muted,
  },
  summaryCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 16,
    padding: 14,
    marginTop: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  summaryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  summaryCycleName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text.primary,
  },
  summaryDateRange: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  currentBalancePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.brand.primarySubtle,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginTop: 6,
    gap: 6,
  },
  currentBalanceLabel: {
    fontSize: 10.5,
    color: colors.brand.primaryText,
    fontWeight: '600',
  },
  currentBalanceValue: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  summaryAmountBox: {
    alignItems: 'flex-end',
  },
  summaryAmountLabel: {
    fontSize: 10.5,
    color: colors.text.muted,
  },
  summaryAmountValue: {
    fontSize: 18,
    fontWeight: '800',
    color: isDark ? '#F87171' : '#EF4444',
  },
  summaryRebateBreakdownText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
    marginTop: 2,
  },
  storedValueStatsBox: {
    alignItems: 'flex-end',
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  storedValueStatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  storedValueStatLabel: {
    fontSize: 10.5,
    color: colors.text.muted,
  },
  storedValueSpendValue: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#F87171' : '#EF4444',
  },
  storedValueTopUpValue: {
    fontSize: 13,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#10B981',
  },
  storedValueStatSub: {
    fontSize: 9.5,
    color: colors.text.muted,
    marginTop: 1,
  },
  progressSection: {
    marginTop: 4,
  },
  progressInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  progressText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  allReconciledBadge: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
  },
  progressBarTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: isDark ? colors.border.default : '#E2E8F0',
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 4,
  },
  creditToolsContainer: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: isDark ? colors.border.default : '#E2E8F0',
    gap: 8,
  },
  attachedStmtBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  attachedStmtMain: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  attachedStmtTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  attachedStmtMeta: {
    fontSize: 10.5,
    color: colors.brand.primaryText,
    opacity: 0.85,
    marginTop: 1,
  },
  attachedStmtActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  stmtMiniBtn: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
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
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2',
  },
  stmtMiniBtnDangerText: {
    fontSize: 11,
  },
  creditActionBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  creditActionBtnStmt: {
    flex: 1,
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  creditActionBtnStmtText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
    textAlign: 'center',
    lineHeight: 16,
  },
  creditActionBtnRebate: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#6EE7B7',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  creditActionBtnRebateActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  creditActionBtnRebateText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#047857',
    textAlign: 'center',
    lineHeight: 16,
  },
  creditActionBtnRebateTextActive: {
    color: '#FFFFFF',
  },
  rebateFormBox: {
    backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
    borderRadius: 12,
    padding: 12,
    marginTop: 2,
  },
  rebateFormHeader: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#065F46',
    marginBottom: 8,
  },
  rebatePresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  rebatePresetChip: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  rebatePresetChipActive: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
    borderColor: '#10B981',
  },
  rebatePresetChipText: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  rebatePresetChipTextActive: {
    color: isDark ? '#34D399' : '#047857',
    fontWeight: '700',
  },
  rebateInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  rebateInputLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.text.muted,
    marginBottom: 4,
  },
  rebateTextInput: {
    backgroundColor: isDark ? colors.background.input : '#F8FAFC',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    color: colors.text.primary,
  },
  rebateAmountInput: {
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
  },
  rebateCategorySection: {
    marginBottom: 10,
  },
  rebateCategoryHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  rebateCategoryHint: {
    fontSize: 10,
    color: isDark ? '#34D399' : '#059669',
    fontWeight: '600',
  },
  rebateCategoryList: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 2,
  },
  rebateCategoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
  },
  rebateCategoryChipActive: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
    borderColor: '#059669',
  },
  rebateCategoryChipIcon: {
    fontSize: 12,
  },
  rebateCategoryChipText: {
    fontSize: 11,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  rebateCategoryChipTextActive: {
    color: isDark ? '#34D399' : '#065F46',
    fontWeight: '700',
  },
  rebateCategoryChipCheck: {
    fontSize: 10,
    color: isDark ? '#34D399' : '#059669',
    fontWeight: '800',
    marginLeft: 2,
  },
  rebateSubmitBtn: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  rebateSubmitBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  easyCardToolsContainer: {
    marginTop: 10,
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    padding: 10,
  },
  easyCardBar: {
    gap: 8,
  },
  easyCardMainInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  easyCardTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  easyCardNumberCode: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.brand.primaryText,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    letterSpacing: 0.5,
  },
  easyCardNumberUnset: {
    fontSize: 11.5,
    color: colors.text.muted,
    fontStyle: 'italic',
  },
  easyCardMeta: {
    fontSize: 10.5,
    color: colors.text.muted,
    marginTop: 2,
  },
  easyCardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  easyCardCopyBtn: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.brand.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  easyCardCopyBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  easyCardQueryBtn: {
    backgroundColor: colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 6,
  },
  easyCardQueryBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.onPrimary,
  },
  vaultBannerCard: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 14,
    padding: 12,
    marginTop: 6,
    marginBottom: 10,
  },
  vaultBannerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  vaultBannerTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  vaultBannerSub: {
    fontSize: 11,
    color: colors.brand.primaryText,
    opacity: 0.85,
    marginBottom: 8,
  },
  vaultRefreshBtn: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  vaultRefreshBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  quotaRow: {
    marginBottom: 4,
  },
  quotaLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  quotaBarTrack: {
    height: 6,
    backgroundColor: colors.background.card,
    borderRadius: 3,
    overflow: 'hidden',
  },
  quotaBarFill: {
    height: '100%',
    backgroundColor: colors.brand.primary,
    borderRadius: 3,
  },
  vaultFilterScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 10,
  },
  vaultFilterChip: {
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  vaultFilterChipActive: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primary,
  },
  vaultFilterChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.secondary,
  },
  vaultFilterChipTextActive: {
    color: colors.brand.primaryText,
    fontWeight: '700',
  },
  vaultItemCard: {
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  vaultItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  vaultFileIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.brand.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  vaultCycleBadge: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  vaultCycleBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: colors.brand.primaryText,
  },
  vaultCardName: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  vaultFileName: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.primary,
    marginTop: 3,
  },
  vaultFileMeta: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
  },
  vaultItemActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: isDark ? colors.border.default : '#F1F5F9',
  },
  vaultActionPrimary: {
    flex: 1,
    backgroundColor: colors.brand.primary,
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
  },
  vaultActionPrimaryText: {
    color: colors.brand.onPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  vaultActionSecondary: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    alignItems: 'center',
  },
  vaultActionSecondaryText: {
    color: colors.text.secondary,
    fontSize: 12,
    fontWeight: '700',
  },
  vaultActionDanger: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    alignItems: 'center',
  },
  vaultActionDangerText: {
    fontSize: 12,
  },
  txListHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    rowGap: 3,
    columnGap: 8,
    marginTop: 16,
    marginBottom: 8,
  },
  txListTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.primary,
  },
  txListHint: {
    fontSize: 10.5,
    color: colors.text.muted,
    flexShrink: 1,
  },
  emptyTxBox: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
  },
  emptyTxText: {
    fontSize: 12,
    color: colors.text.muted,
    textAlign: 'center',
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.card,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#F1F5F9',
    gap: 10,
  },
  txRowReconciled: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#F0FDF4',
    borderColor: isDark ? 'rgba(16, 185, 129, 0.3)' : '#BBF7D0',
  },
  catIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catIcon: {
    fontSize: 18,
  },
  txInfoCol: {
    flex: 1,
    minWidth: 0,
  },
  txBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  txRightCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 6,
    flexShrink: 0,
  },
  topUpBadge: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#DCFCE7',
    borderWidth: isDark ? 1 : 0,
    borderColor: isDark ? 'rgba(52, 211, 153, 0.35)' : 'transparent',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  topUpBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: isDark ? '#6EE7B7' : '#15803D',
  },
  payMethodTag: {
    paddingHorizontal: 4.5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 0.5,
  },
  payMethodTagText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  txMerchantName: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text.primary,
    lineHeight: 19,
  },
  txAmountText: {
    fontSize: 14,
    fontWeight: '700',
    color: isDark ? '#F87171' : '#EF4444',
    textAlign: 'right',
  },
  txAmountTopUp: {
    color: isDark ? '#34D399' : '#10B981',
  },
  txSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 4,
  },
  txDate: {
    fontSize: 11,
    color: colors.text.muted,
  },
  txNote: {
    fontSize: 11,
    color: colors.text.muted,
    flex: 1,
  },
  reconcileBtn: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  reconcileBtnActive: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#DCFCE7',
    borderColor: '#86EFAC',
  },
  reconcileBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.muted,
  },
  reconcileBtnTextActive: {
    color: isDark ? '#34D399' : '#15803D',
    fontWeight: '700',
  },
  emptyContainer: {
    padding: 30,
    alignItems: 'center',
  },
  emptyIcon: {
    fontSize: 40,
    marginBottom: 10,
  },
  emptyText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.secondary,
    marginBottom: 6,
  },
  emptySubtext: {
    fontSize: 12,
    color: colors.text.muted,
    textAlign: 'center',
    lineHeight: 18,
  },
  imgPreviewOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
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
    color: '#94A3B8',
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
    backgroundColor: colors.brand.primary,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  imgPreviewExternalText: {
    color: colors.brand.onPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  // 單卡 ⇄ 全卡合併切換器
  modeToggleWrapper: {
    marginTop: 6,
    marginBottom: 6,
  },
  modeToggleContainer: {
    flexDirection: 'row',
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 12,
    padding: 3,
    gap: 3,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  modeToggleBtn: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  modeToggleBtnActive: {
    backgroundColor: colors.background.card,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  modeToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text.muted,
    textAlign: 'center',
  },
  modeToggleTextActive: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },

  // 合併模式各卡小計清單
  subtotalsContainer: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
  },
  subtotalsTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
    marginBottom: 6,
  },
  subtotalsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  subtotalPill: {
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
  },
  subtotalCardName: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.text.primary,
    maxWidth: 130,
  },
  subtotalCardDigits: {
    fontSize: 10,
    color: colors.text.muted,
  },
  subtotalAmount: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.primary,
    marginTop: 2,
  },
  subtotalMeta: {
    fontSize: 9.5,
    color: colors.text.muted,
    marginTop: 1,
  },

  // 交易明細清單中來源卡片標籤
  cardOriginBadge: {
    backgroundColor: isDark ? 'rgba(147, 51, 234, 0.15)' : '#F3E8FF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(147, 51, 234, 0.35)' : '#E9D5FF',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    maxWidth: '100%',
  },
  cardOriginBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: isDark ? '#D8B4FE' : '#7E22CE',
  },

  // 全數核對完成溫馨提示橫幅
  reconciledSuccessBanner: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#A7F3D0',
    borderRadius: 12,
    padding: 10,
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  reconciledSuccessTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: isDark ? '#6EE7B7' : '#065F46',
  },
  reconciledSuccessSubtitle: {
    fontSize: 11,
    color: isDark ? '#A7F3D0' : '#047857',
    marginTop: 2,
  },

  // 📜 歷史帳單存摺樣式
  passbookBannerCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F8FAFC',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  passbookBannerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.primary,
  },
  passbookBannerSub: {
    fontSize: 11,
    color: colors.text.muted,
    marginTop: 2,
    lineHeight: 16,
  },
  passbookStatsRow: {
    flexDirection: 'row',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
    gap: 8,
  },
  passbookStatBox: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#FFFFFF',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
  },
  passbookStatLabel: {
    fontSize: 10,
    color: colors.text.muted,
  },
  passbookStatVal: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text.primary,
    marginTop: 2,
  },
  passbookFilterScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 10,
  },
  passbookFilterChip: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  passbookFilterChipActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  passbookFilterChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.muted,
  },
  passbookFilterChipTextActive: {
    color: colors.brand.onPrimary,
    fontWeight: '700',
  },
  passbookCard: {
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
    overflow: 'hidden',
  },
  passbookCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 12,
  },
  passbookHeaderLeft: {
    flex: 1,
    marginRight: 10,
  },
  passbookBankName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text.primary,
  },
  passbookUserBadge: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  passbookUserBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.brand.primaryText,
  },
  passbookMultiBadge: {
    backgroundColor: isDark ? 'rgba(147, 51, 234, 0.15)' : '#F3E8FF',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  passbookMultiBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: isDark ? '#D8B4FE' : '#7E22CE',
  },
  passbookCycleName: {
    fontSize: 11,
    color: colors.text.secondary,
    marginTop: 4,
  },
  passbookStatusBadge: {
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  passbookStatusBadgeDone: {
    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ECFDF5',
  },
  passbookStatusBadgePending: {
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
  },
  passbookStatusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  passbookStatusTextDone: {
    color: isDark ? '#34D399' : '#059669',
  },
  passbookStatusTextPending: {
    color: isDark ? '#FBBF24' : '#D97706',
  },
  passbookStmtMiniBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  passbookStmtMiniText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  passbookHeaderRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  passbookAmountLabel: {
    fontSize: 10,
    color: colors.text.muted,
  },
  passbookAmountValue: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text.primary,
    marginTop: 2,
  },
  passbookRebateText: {
    fontSize: 9.5,
    color: isDark ? '#34D399' : '#059669',
    marginTop: 1,
  },
  passbookExpandHint: {
    fontSize: 10,
    color: colors.brand.primaryText,
    fontWeight: '600',
    marginTop: 4,
  },
  passbookChildrenBox: {
    backgroundColor: isDark ? 'rgba(0,0,0,0.2)' : '#F8FAFC',
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
    padding: 10,
  },
  passbookChildrenTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
    marginBottom: 6,
  },
  passbookChildRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    borderRadius: 8,
    padding: 8,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: isDark ? colors.border.default : '#E2E8F0',
  },
  passbookChildCardName: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.text.primary,
  },
  passbookChildCardDigits: {
    fontSize: 10,
    color: colors.text.muted,
  },
  passbookChildMeta: {
    fontSize: 9.5,
    color: colors.text.muted,
    marginTop: 1,
  },
  passbookChildAmount: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text.primary,
  },
  passbookGoSingleBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  passbookGoSingleText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  passbookGoCombinedBtn: {
    backgroundColor: colors.brand.primarySubtle,
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
    marginTop: 4,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  passbookGoCombinedText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
});
