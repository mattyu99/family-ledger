import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
} from 'react-native';
import { Text, TextInput } from './common/Text';
import { HorizontalScrollView } from './HorizontalScrollView';
import { useTheme } from '../theme/ThemeContext';
import { useLedger } from '../context/LedgerContext';
import {
  getMergedOrderTags,
  recordCustomOrderTag,
  getStoreFavoriteItems,
  recordStoreFavoriteItem,
} from '../lib/orderTagsStorage';
import {
  CollaborativeOrderMode,
  extractStoreFamilyFavorites,
  extractPendingRestockItems,
  PendingRestockItem,
  StoreFavoriteItem,
  StoreFamilyFavorites,
  normalizeStoredVoterName,
  getVoterCanonicalKey,
  isScholarshipBountyMemo,
} from '../lib/groupOrder';

interface GroupOrderAppendModalProps {
  visible: boolean;
  storeName: string;
  mode?: CollaborativeOrderMode;
  isScholarship?: boolean;
  initialIsDone?: boolean;
  useOverlay?: boolean;
  onClose: () => void;
  onAppend: (item: {
    memberName: string;
    itemName: string;
    specs: string;
    price?: number;
    isDone?: boolean;
    voters?: string[];
  }) => void;
}

export const GroupOrderAppendModal: React.FC<GroupOrderAppendModalProps> = ({
  visible,
  storeName,
  mode = 'food',
  isScholarship: isScholarshipProp = false,
  initialIsDone = false,
  useOverlay = false,
  onClose,
  onAppend,
}) => {
  const isChore = mode === 'chore';
  const isScholarship = isChore && (isScholarshipProp || isScholarshipBountyMemo(storeName, ''));
  const isGrocery = mode === 'grocery';
  const isParcel = mode === 'parcel';
  const isVote = mode === 'vote';
  const { colors, isDark } = useTheme();
  const { currentUser, members, transactions } = useLedger();

  const [selectedMember, setSelectedMember] = useState<string>('');
  const [itemName, setItemName] = useState<string>('');
  const [specs, setSpecs] = useState<string>('');
  const [priceStr, setPriceStr] = useState<string>('');
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [favoriteItems, setFavoriteItems] = useState<string[]>([]);

  // 當選取成員或店家改變時，自全家歷史開團記事中即時萃取專屬私房招牌與全家熱門排行 (投票與家事模式不套用點餐招牌)
  const familyFavorites: StoreFamilyFavorites = React.useMemo(() => {
    if (!visible || !storeName || isVote || isChore) {
      return { memberFavorites: [], familyTopFavorites: [] };
    }
    return extractStoreFamilyFavorites(storeName, transactions, selectedMember);
  }, [visible, storeName, selectedMember, transactions, isVote, isChore]);

  // 當處於賣場採買或網購湊單模式時，萃取家中尚未結案的「🏠 家中缺貨」待補項目
  const pendingRestockItems: PendingRestockItem[] = React.useMemo(() => {
    if (!visible || (!isGrocery && !isParcel)) return [];
    return extractPendingRestockItems(transactions);
  }, [visible, isGrocery, isParcel, transactions]);

  // 點擊家中缺貨膠囊一鍵帶入品項與規格
  const handleRestockItemPress = (item: PendingRestockItem) => {
    setItemName(item.itemName);
    setSpecs(item.specs || '缺貨補貨');
    setPriceStr(item.price > 0 ? String(item.price) : '');
    if (item.memberName) {
      const matched = members.find((m: any) => getVoterCanonicalKey(m.display_name) === getVoterCanonicalKey(item.memberName));
      if (matched) {
        setSelectedMember(normalizeStoredVoterName(matched.display_name) || matched.display_name);
      }
    }
  };

  // 開啟彈窗時初始化資料
  useEffect(() => {
    if (visible) {
      const rawDefault = currentUser?.display_name || members[0]?.display_name || '家人';
      setSelectedMember(normalizeStoredVoterName(rawDefault) || rawDefault);
      setItemName('');
      setSpecs('');
      setPriceStr('');

      // 載入自學習規格標籤 (依據餐飲或採買模式分流)
      if (mode !== 'notice') {
        getMergedOrderTags(mode).then(tags => setAvailableTags(tags));
      }

      // 載入該店家的本地備援招牌 (投票與家事模式不套用點餐招牌)
      if (storeName && !isVote && !isChore) {
        getStoreFavoriteItems(storeName).then(items => setFavoriteItems(items));
      } else {
        setFavoriteItems([]);
      }
    }
  }, [visible, storeName, currentUser, members, mode, isVote, isChore]);

  // 點擊規格標籤時串接
  const handleTagPress = (tag: string) => {
    if (!specs) {
      setSpecs(tag);
    } else {
      // 若已包含則不重複串接
      if (!specs.includes(tag)) {
        setSpecs(`${specs}、${tag}`);
      }
    }
  };

  // 點擊店家常點招牌時直接秒帶入 (支援一鍵填妥品項、規格與金額)
  const handleFavoriteItemPress = (fav: StoreFavoriteItem | string) => {
    if (typeof fav === 'string') {
      const m = fav.match(/^(.+?)(?:\s*[\$|\$]\s*(\d+))?$/);
      if (m) {
        setItemName(m[1].trim());
        if (m[2]) setPriceStr(m[2]);
      } else {
        setItemName(fav);
      }
      return;
    }

    // 完整招牌物件：品項名、預估金額與專屬規格一次全自動帶入
    setItemName(fav.itemName);
    if (fav.price > 0) {
      setPriceStr(String(fav.price));
    } else {
      setPriceStr('');
    }
    if (fav.specs) {
      setSpecs(fav.specs);
    }
  };

  // 確認送出登記
  const handleConfirm = async () => {
    const cleanItem = itemName.trim();
    if (!cleanItem) return;

    const priceVal = parseInt(priceStr, 10);
    const validPrice = !isNaN(priceVal) && priceVal > 0 ? priceVal : undefined;

    // 儲存新的自訂規格到本地記憶庫
    if (specs.trim()) {
      recordCustomOrderTag(specs.trim());
    }

    // 記憶為該店家的常點招牌 (僅限點餐／採買／網購模式)
    if (!isVote && !isChore && storeName && storeName !== '點餐店家' && storeName !== '採買賣場' && storeName !== '網購包裹' && storeName !== '家庭決策') {
      const favText = validPrice ? `${cleanItem} $${validPrice}` : cleanItem;
      recordStoreFavoriteItem(storeName, favText);
    }

    if (isVote) {
      const rawVoter = selectedMember || currentUser?.display_name || '家人';
      const voter = normalizeStoredVoterName(rawVoter) || rawVoter;
      onAppend({
        memberName: '',
        itemName: cleanItem,
        specs: specs.trim(),
        price: validPrice,
        isDone: initialIsDone,
        voters: voter ? [voter] : [],
      });
    } else {
      const rawMember = isChore && !selectedMember ? '' : (selectedMember || currentUser?.display_name || '家人');
      onAppend({
        memberName: rawMember ? (normalizeStoredVoterName(rawMember) || rawMember) : '',
        itemName: cleanItem,
        specs: specs.trim(),
        price: validPrice,
        isDone: initialIsDone,
      });
    }

    onClose();
  };

  const content = (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
      style={[
        styles.overlay,
        { backgroundColor: isDark ? 'rgba(0,0,0,0.75)' : colors.background.overlay },
      ]}
    >
      <TouchableOpacity
        activeOpacity={1}
        style={styles.backdrop}
        onPress={() => {
          Keyboard.dismiss();
          onClose();
        }}
      />

      <View
        style={[
          styles.dialogCard,
          {
            backgroundColor: colors.background.modal,
            borderTopWidth: 1,
            borderTopColor: colors.border.default,
          },
        ]}
      >
        <View style={styles.sheetHandleBarWrap}>
          <View style={[styles.sheetHandleBar, { backgroundColor: colors.border.strong }]} />
        </View>
        {/* 標題列 */}
        <View style={[styles.headerRow, { borderBottomColor: colors.border.default }]}>
          <View style={styles.headerTitleGroup}>
            <Text style={styles.headerIcon}>
              {isVote ? '🗳️' : (isChore ? '🧹' : (isParcel ? '📦' : (isGrocery ? '🛒' : '🧋')))}
            </Text>
            <Text style={[styles.headerTitle, { color: colors.text.primary }]} maxFontSizeMultiplier={1.15}>
              {storeName &&
              storeName !== '點餐店家' &&
              storeName !== '採買賣場' &&
              storeName !== '網購包裹' &&
              storeName !== '家庭任務' &&
              storeName !== '家庭決策'
                ? `${storeName} · ${isVote ? '提案新候選' : (isChore ? '家事分工登記' : (isParcel ? '湊單/包裹登記' : (isGrocery ? '採買補貨登記' : '登記點單')))}`
                : (isVote
                    ? '家庭投票／提案新候選'
                    : (isChore
                        ? '家事分工／任務懸賞'
                        : (isParcel ? '網購湊單／包裹登記' : (isGrocery ? '採買補貨登記' : '我要點單 / 許願登記'))))}
            </Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={[styles.closeBtnText, { color: colors.text.muted }]} maxFontSizeMultiplier={1.15}>✕</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.bodyScroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {/* 1. 成員選擇列 */}
          <Text style={[styles.sectionLabel, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.12}>
              {isVote
                ? '提案人 (誰提議的，送出後自動投下第 1 票)：'
                : (isChore
                    ? '認領人 (誰來做，或先留空大家搶)：'
                    : (isParcel
                        ? '登記人 (誰要買/誰的包裹)：'
                        : (isGrocery ? '採買人 (誰想買/誰需要)：' : '點餐人 (誰要吃/喝)：')))}
            </Text>
            <HorizontalScrollView
              showScrollHints
              scrollHintBgColor={colors.background.modal}
              showsHorizontalScrollIndicator={false}
              style={styles.memberScrollRow}
            >
              {isChore && (
                <TouchableOpacity
                  onPress={() => setSelectedMember('')}
                  style={[
                    styles.memberPill,
                    {
                      backgroundColor: selectedMember === '' ? colors.brand.primary : colors.background.cardSubtle,
                      borderColor: selectedMember === '' ? colors.brand.primary : colors.border.default,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.memberPillText,
                      { color: selectedMember === '' ? colors.brand.onPrimary : colors.text.secondary },
                    ]}
                    maxFontSizeMultiplier={1.08}
                  >
                    ✋ 待認領 (大家搶)
                  </Text>
                </TouchableOpacity>
              )}
              {members.map((member: any) => {
                const isSelected = Boolean(selectedMember) && getVoterCanonicalKey(selectedMember) === getVoterCanonicalKey(member.display_name);
                return (
                  <TouchableOpacity
                    key={member.id}
                    onPress={() => setSelectedMember(normalizeStoredVoterName(member.display_name) || member.display_name)}
                    style={[
                      styles.memberPill,
                      {
                        backgroundColor: isSelected ? colors.brand.primary : colors.background.cardSubtle,
                        borderColor: isSelected ? colors.brand.primary : colors.border.default,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.memberPillText,
                        { color: isSelected ? colors.brand.onPrimary : colors.text.secondary },
                      ]}
                      maxFontSizeMultiplier={1.08}
                    >
                      {member.display_name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </HorizontalScrollView>

            {/* 1.5 家中缺貨待補快捷帶入 (賣場採買 / 網購湊單專用) */}
            {pendingRestockItems.length > 0 && (
              <View style={styles.favoriteContainer}>
                <Text style={[styles.sectionLabel, { color: isDark ? '#34D399' : '#059669' }]} maxFontSizeMultiplier={1.12}>
                  🏠 家中缺貨待補 (點擊秒帶入)：
                </Text>
                <HorizontalScrollView
                  showScrollHints
                  scrollHintBgColor={colors.background.modal}
                  showsHorizontalScrollIndicator={false}
                  style={styles.tagScrollRow}
                >
                  {pendingRestockItems.map((rItem, idx) => (
                    <TouchableOpacity
                      key={`restock-${idx}`}
                      onPress={() => handleRestockItemPress(rItem)}
                      style={[
                        styles.restockPill,
                        isDark && { backgroundColor: 'rgba(16, 185, 129, 0.16)', borderColor: '#059669' },
                      ]}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.restockPillText, isDark && { color: '#6EE7B7' }]} maxFontSizeMultiplier={1.08}>
                        🏠 {rItem.itemName}
                        {rItem.memberName ? ` (${rItem.memberName})` : ''}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </HorizontalScrollView>
              </View>
            )}

            {/* 2. 成員專屬私房推薦 (全家同步，點擊一鍵填妥品項、規格與金額) */}
            {familyFavorites.memberFavorites.length > 0 && (
              <View style={styles.favoriteContainer}>
                <Text style={[styles.sectionLabel, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.12}>
                  💡 {selectedMember || '家人'}{' '}
                  {isParcel ? '常買的網購 (點擊秒帶入)：' : (isGrocery ? '常買的補貨 (點擊秒帶入)：' : '常點的口味 (點擊秒帶入)：')}
                </Text>
                <HorizontalScrollView
                  showScrollHints
                  scrollHintBgColor={colors.background.modal}
                  showsHorizontalScrollIndicator={false}
                  style={styles.tagScrollRow}
                >
                  {familyFavorites.memberFavorites.map((fav, idx) => (
                    <TouchableOpacity
                      key={`mem-${idx}`}
                      onPress={() => handleFavoriteItemPress(fav)}
                      style={[
                        styles.memberFavoriteCard,
                        { backgroundColor: colors.brand.primarySubtle, borderColor: colors.brand.primaryBorder },
                      ]}
                      activeOpacity={0.7}
                    >
                      <View style={styles.favoriteCardTop}>
                        <Text style={[styles.favoriteCardName, { color: colors.brand.primaryText }]} maxFontSizeMultiplier={1.08}>
                          {fav.itemName}
                        </Text>
                        {fav.price > 0 && (
                          <Text style={[styles.favoriteCardPrice, isDark && { color: '#34D399' }]} maxFontSizeMultiplier={1.08}>
                            ${fav.price}
                          </Text>
                        )}
                      </View>
                      {!!fav.specs && (
                        <Text style={[styles.favoriteCardSpecs, { color: colors.text.muted }]} numberOfLines={1} maxFontSizeMultiplier={1.08}>
                          👉 {fav.specs}
                        </Text>
                      )}
                    </TouchableOpacity>
                  ))}
                </HorizontalScrollView>
              </View>
            )}

            {/* 3. 全家熱銷排行 (全家同步，大家最常點/最常買 Top 6) */}
            {familyFavorites.familyTopFavorites.length > 0 && (
              <View style={styles.favoriteContainer}>
                <Text style={[styles.sectionLabel, { color: '#F59E0B' }]} maxFontSizeMultiplier={1.12}>
                  {isParcel ? '🏆 全家常購/包裹範本：' : (isGrocery ? '🏆 全家常買熱銷榜：' : '🏆 全家常點熱銷榜：')}
                </Text>
                <HorizontalScrollView
                  showScrollHints
                  scrollHintBgColor={colors.background.modal}
                  showsHorizontalScrollIndicator={false}
                  style={styles.tagScrollRow}
                >
                  {familyFavorites.familyTopFavorites.map((fav, idx) => (
                    <TouchableOpacity
                      key={`fam-${idx}`}
                      onPress={() => handleFavoriteItemPress(fav)}
                      style={[
                        styles.favoritePill,
                        isDark && { backgroundColor: 'rgba(245, 158, 11, 0.15)', borderColor: '#B45309' },
                      ]}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.favoritePillText, isDark && { color: '#FCD34D' }]} maxFontSizeMultiplier={1.08}>
                        {fav.itemName}{fav.price > 0 ? ` $${fav.price}` : ''}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </HorizontalScrollView>
              </View>
            )}

            {/* 4. 本地歷史快取 (新店家無全家開團歷史時之備援) */}
            {familyFavorites.memberFavorites.length === 0 &&
              familyFavorites.familyTopFavorites.length === 0 &&
              favoriteItems.length > 0 && (
                <View style={styles.favoriteContainer}>
                  <Text style={[styles.sectionLabel, { color: '#F59E0B' }]} maxFontSizeMultiplier={1.12}>
                    {isGrocery ? '💡 常買的補貨 (點擊秒帶入)：' : '💡 常點的招牌 (點擊秒帶入)：'}
                  </Text>
                  <HorizontalScrollView
                    showScrollHints
                    scrollHintBgColor={colors.background.modal}
                    showsHorizontalScrollIndicator={false}
                    style={styles.tagScrollRow}
                  >
                    {favoriteItems.map((fav, idx) => (
                      <TouchableOpacity
                        key={idx}
                        onPress={() => handleFavoriteItemPress(fav)}
                        style={[styles.favoritePill, isDark && { backgroundColor: 'rgba(245, 158, 11, 0.15)', borderColor: '#B45309' }]}
                        activeOpacity={0.7}
                      >
                        <Text style={[styles.favoritePillText, isDark && { color: '#FCD34D' }]} maxFontSizeMultiplier={1.08}>{fav}</Text>
                      </TouchableOpacity>
                    ))}
                  </HorizontalScrollView>
                </View>
            )}

            {/* 3. 品項名稱與金額 */}
            <View style={styles.inputRow}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.sectionLabel, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.12}>
                  {isVote ? '候選方案名稱 *：' : (isChore ? (isScholarship ? '項目／科目名稱 *：' : '任務名稱 *：') : '品項名稱 *：')}
                </Text>
                <TextInput
                  value={itemName}
                  onChangeText={setItemName}
                  placeholder={
                    isVote
                      ? '例如：鼎泰豐小籠包、藏壽司、宜蘭泡湯'
                      : (isChore
                          ? (isScholarship ? '例如：地球科學、英文、班排第一' : '例如：擦窗戶、刷馬桶、洗紗窗、洗車')
                          : (isParcel
                              ? '例如：全家包裹、濕紙巾箱購、貓砂'
                              : (isGrocery ? '例如：全脂鮮奶、衛生紙、牛小排' : '例如：波霸紅茶拿鐵、雞排')))
                  }
                  placeholderTextColor={colors.text.muted}
                  style={[
                    styles.textInput,
                    {
                      backgroundColor: colors.background.input,
                      color: colors.text.primary,
                      borderColor: colors.border.default,
                    },
                  ]}
                  autoFocus
                />
              </View>

              <View style={{ width: 100 }}>
                <Text style={[styles.sectionLabel, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.12}>
                  {isVote ? '參考金額：' : (isChore ? '懸賞金額：' : '預估金額：')}
                </Text>
                <TextInput
                  value={priceStr}
                  onChangeText={setPriceStr}
                  placeholder={isVote ? '$ 選填' : (isChore ? '$ 50' : '$ 60')}
                  keyboardType="numeric"
                  placeholderTextColor={colors.text.muted}
                  style={[
                    styles.textInput,
                    {
                      backgroundColor: colors.background.input,
                      color: colors.text.primary,
                      borderColor: colors.border.default,
                    },
                  ]}
                />
              </View>
            </View>

            {/* 4. 客製規格 */}
            <Text style={[styles.sectionLabel, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.12}>
              {isVote
                ? '補充說明／備註 (選填，如評價、需訂位、時段等)：'
                : (isChore
                    ? (isScholarship ? '分數／條件／備註 (如 100分、94分、進步獎等)：' : '任務備註 (客廳、浴室、加碼獎勵、週末前完成等)：')
                    : (isParcel
                        ? '包裹／湊單備註 (末三碼、已付款免付、貨到付款、取貨超商等)：'
                        : (isGrocery
                            ? '規格備註 (數量、容量、品牌、特價才買等)：'
                            : '客製規格 (甜度冰塊、辣度加蒜、飯量等)：')))}
            </Text>
            <TextInput
              value={specs}
              onChangeText={setSpecs}
              placeholder={
                isVote
                  ? '例如：評價4.8星、需要先訂位、下午場次...'
                  : (isChore
                      ? (isScholarship ? '例如：100分、94分、進步獎...' : '例如：客廳、加碼獎勵、週末前完成...')
                      : (isParcel
                          ? '例如：末三碼123、已付款免付、7-11取貨、湊免運...'
                          : (isGrocery ? '例如：2瓶、家庭號、特價才買、低脂...' : '微糖微冰、中辣加蒜、醬另外放...')))
              }
              placeholderTextColor={colors.text.muted}
              style={[
                styles.textInput,
                {
                  backgroundColor: colors.background.input,
                  color: colors.text.primary,
                  borderColor: colors.border.default,
                  marginBottom: 8,
                },
              ]}
            />

            {/* 5. 常用動態記憶膠囊 */}
            <Text style={[styles.hintText, { color: colors.text.muted }]} maxFontSizeMultiplier={1.12}>常用快捷標籤 (點選即串接)：</Text>
            <HorizontalScrollView
              showScrollHints
              scrollHintBgColor={colors.background.modal}
              showsHorizontalScrollIndicator={false}
              style={styles.tagScrollRow}
            >
              {availableTags.slice(0, 18).map((t, idx) => (
                <TouchableOpacity
                  key={idx}
                  onPress={() => handleTagPress(t)}
                  style={[
                    styles.specTagPill,
                    {
                      backgroundColor: colors.background.cardSubtle,
                      borderColor: colors.border.default,
                    },
                  ]}
                >
                  <Text style={[styles.specTagPillText, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.08}>{t}</Text>
                </TouchableOpacity>
              ))}
            </HorizontalScrollView>
          </ScrollView>

          {/* 底部操作按鈕 */}
          <View style={[styles.footerRow, { borderTopColor: colors.border.default }]}>
            <TouchableOpacity
              onPress={onClose}
              style={[
                styles.cancelBtn,
                {
                  backgroundColor: colors.background.cardSubtle,
                  borderWidth: 1,
                  borderColor: colors.border.default,
                },
              ]}
            >
              <Text style={[styles.cancelBtnText, { color: colors.text.secondary }]} maxFontSizeMultiplier={1.1}>取消</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleConfirm}
              disabled={!itemName.trim()}
              style={[
                styles.submitBtn,
                { backgroundColor: colors.brand.primary },
                !itemName.trim() && styles.submitBtnDisabled,
              ]}
            >
              <Text style={[styles.submitBtnText, { color: colors.brand.onPrimary }]} maxFontSizeMultiplier={1.1}>
                {isVote
                  ? '確認提議候選 ＋'
                  : (isChore
                      ? '確認加入任務 ＋'
                      : (isParcel ? '確認加入看板 ＋' : (isGrocery ? '確認放入清單 ＋' : '確認登記 ＋')))}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
  );

  if (useOverlay) {
    if (!visible) return null;
    return <View style={styles.inlineOverlayRoot}>{content}</View>;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
};

const styles = StyleSheet.create({
  inlineOverlayRoot: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
    elevation: 20,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  sheetHandleBarWrap: {
    alignItems: 'center',
    paddingBottom: 10,
  },
  sheetHandleBar: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
  },
  dialogCard: {
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    paddingTop: 10,
    paddingHorizontal: 18,
    paddingBottom: Platform.OS === 'ios' ? 30 : 18,
    maxHeight: '90%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  headerIcon: {
    fontSize: 22,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    flexShrink: 1,
  },
  closeBtn: {
    padding: 6,
  },
  closeBtnText: {
    fontSize: 18,
    color: '#9CA3AF',
    fontWeight: '700',
  },
  bodyScroll: {
    width: '100%',
    flexShrink: 1,
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B5563',
    marginBottom: 6,
  },
  memberScrollRow: {
    flexDirection: 'row',
    marginBottom: 14,
  },
  memberPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginRight: 8,
  },
  memberPillActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B82F6',
  },
  memberPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B5563',
  },
  memberPillTextActive: {
    color: '#2563EB',
  },
  favoriteContainer: {
    marginBottom: 12,
  },
  memberFavoriteCard: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
    minWidth: 110,
  },
  favoriteCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  favoriteCardName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1D4ED8',
  },
  favoriteCardPrice: {
    fontSize: 12,
    fontWeight: '800',
    color: '#059669',
  },
  favoriteCardSpecs: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
    maxWidth: 160,
  },
  favoritePill: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 8,
  },
  favoritePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
  restockPill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 8,
  },
  restockPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#047857',
  },
  inputRow: {
    flexDirection: 'row',
    marginBottom: 12,
  },
  textInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#111827',
  },
  hintText: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 6,
  },
  tagScrollRow: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  specTagPill: {
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginRight: 6,
  },
  specTagPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  cancelBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#6B7280',
  },
  submitBtn: {
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F59E0B',
  },
  submitBtnDisabled: {
    opacity: 0.5,
  },
  submitBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
