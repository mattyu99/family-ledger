import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Modal,
  Linking,
  ScrollView,
  NativeSyntheticEvent,
  NativeScrollEvent,
  Animated,
  Easing,
  Platform,
  StyleProp,
  TextStyle,
} from 'react-native';
import { Text } from './common/Text';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Profile } from '../types/database';
import { SWEETHOME_MEMBERS } from '../constants/sweethomeDemo';
import { showConfirm } from '../lib/alert';
import { HorizontalScrollView } from './HorizontalScrollView';
import { useTheme } from '../theme/ThemeContext';
import { useFontSize } from '../theme/FontSizeContext';
import { DemoUiColors, getDemoUiColors } from '../theme/colors';

export interface DemoQuestBannerProps {
  isDark: boolean;
  activeTab?: string;
  currentUser?: Profile;
  members?: Profile[];
  isInputModalOpen?: boolean;
  completedQuestIdsOverride?: string[];
  onMarkQuestCompleted?: (questId: string) => void;
  onSwitchMember?: (member: Profile) => void;
  onEditName: () => void;
  onOpenAppearance?: () => void;
  onAddExpense: () => void;
  onOpenLottery: () => void;
  onOpenBills: () => void;
  onOpenReconciliation: () => void;
  onOpenMemos: () => void;
  onOpenRelayMemo?: () => void;
  onOpenPublicMemo?: () => void;
  onOpenTimetable?: () => void;
  onOpenRecurringMemo?: () => void;
  onOpenRecycleBin?: () => void;
  onCreateLedger: () => void;
  onResetDemo: () => void;
}

export const STORAGE_KEY_QUESTS = '@sweethome_completed_quests';

const DEMO_QUEST_IDS = [
  'quest_name',
  'quest_theme',
  'quest_expense',
  'quest_lottery',
  'quest_bill',
  'quest_reconcile',
  'quest_memo',
  'quest_relay_memo',
  'quest_public_memo',
  'quest_timetable',
  'quest_recurring_memo',
  'quest_recycle_bin',
] as const;

const TOTAL_DEMO_QUESTS = DEMO_QUEST_IDS.length;
const VALID_DEMO_QUEST_ID_SET = new Set<string>(DEMO_QUEST_IDS);

interface QuestItem {
  id: string;
  tag: string;
  title: string;
  desc: string;
  actionText: string;
  action: () => void;
}

const PHILOSOPHY_MARQUEE_TEXT = '💡 公私分明：公帳 0 秒同步・私帳 100% 獨立隱私 (點此看詳情)';
const MARQUEE_GAP = 44;
const MARQUEE_SPEED_PX_PER_SEC = 36;

interface FooterPhilosophyMarqueeProps {
  text: string;
  textStyle: StyleProp<TextStyle>;
  onPress: () => void;
}

const FooterPhilosophyMarquee: React.FC<FooterPhilosophyMarqueeProps> = ({
  text,
  textStyle,
  onPress,
}) => {
  const [containerWidth, setContainerWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const translateX = useRef(new Animated.Value(0)).current;

  const shouldScroll = containerWidth > 0 && textWidth > containerWidth + 4;
  const webNowrapStyle = Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as unknown as TextStyle) : null;

  useEffect(() => {
    translateX.stopAnimation();
    translateX.setValue(0);
    if (!shouldScroll) return;

    const distance = textWidth + MARQUEE_GAP;
    const duration = Math.max(4000, Math.round((distance / MARQUEE_SPEED_PX_PER_SEC) * 1000));
    const useNative = Platform.OS !== 'web';

    const anim = Animated.loop(
      Animated.sequence([
        Animated.delay(1200),
        Animated.timing(translateX, {
          toValue: -distance,
          duration,
          easing: Easing.linear,
          useNativeDriver: useNative,
        }),
        Animated.timing(translateX, {
          toValue: 0,
          duration: 0,
          useNativeDriver: useNative,
        }),
      ])
    );
    anim.start();

    return () => {
      anim.stop();
      translateX.setValue(0);
    };
  }, [shouldScroll, textWidth, translateX]);

  return (
    <TouchableOpacity
      style={{ flex: 1, overflow: 'hidden', justifyContent: 'center' }}
      activeOpacity={0.7}
      onPress={onPress}
      onLayout={(e) => {
        const nextW = Math.floor(e.nativeEvent.layout.width);
        if (nextW > 0 && nextW !== containerWidth) {
          setContainerWidth(nextW);
        }
      }}
    >
      {/* 隱藏探針：精準量測單行實際寬度，不影響排版高度 */}
      <ScrollView
        horizontal
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        pointerEvents="none"
        style={{ position: 'absolute', opacity: 0, left: 0, right: 0, top: 0 }}
        onContentSizeChange={(w) => {
          const nextW = Math.ceil(w);
          if (nextW > 0 && Math.abs(nextW - textWidth) > 1) {
            setTextWidth(nextW);
          }
        }}
      >
        <Text
          style={[textStyle, webNowrapStyle]}
          numberOfLines={1}
          maxFontSizeMultiplier={1.1}
        >
          {text}
        </Text>
      </ScrollView>

      {shouldScroll ? (
        <Animated.View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            width: (textWidth + MARQUEE_GAP) * 2,
            transform: [{ translateX }],
          }}
        >
          <Text
            style={[textStyle, { width: textWidth, marginRight: MARQUEE_GAP }, webNowrapStyle]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.1}
          >
            {text}
          </Text>
          <Text
            style={[textStyle, { width: textWidth, marginRight: MARQUEE_GAP }, webNowrapStyle]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.1}
          >
            {text}
          </Text>
        </Animated.View>
      ) : (
        <Text style={textStyle} numberOfLines={1} maxFontSizeMultiplier={1.1}>
          {text}
        </Text>
      )}
    </TouchableOpacity>
  );
};

export const DemoQuestBanner: React.FC<DemoQuestBannerProps> = ({
  isDark,
  activeTab,
  currentUser,
  members,
  isInputModalOpen = false,
  completedQuestIdsOverride,
  onMarkQuestCompleted,
  onSwitchMember,
  onEditName,
  onOpenAppearance,
  onAddExpense,
  onOpenLottery,
  onOpenBills,
  onOpenReconciliation,
  onOpenMemos,
  onOpenRelayMemo,
  onOpenPublicMemo,
  onOpenTimetable,
  onOpenRecurringMemo,
  onOpenRecycleBin,
  onCreateLedger,
  onResetDemo,
}) => {
  const { themePreset, isDark: themeIsDark } = useTheme();
  const { fontScale } = useFontSize();
  const effectiveDark = isDark ?? themeIsDark;
  const demoColors = useMemo(() => getDemoUiColors(themePreset, effectiveDark), [themePreset, effectiveDark]);
  const styles = useMemo(() => getStyles(effectiveDark, demoColors), [effectiveDark, demoColors]);
  const questCardWidth = fontScale >= 1.1 ? 232 : 204;
  const questScrollStep = questCardWidth + 8;
  const [internalCompletedQuestIds, setInternalCompletedQuestIds] = useState<string[]>([]);
  const completedQuestIds = useMemo(() => {
    const set = new Set([...internalCompletedQuestIds, ...(completedQuestIdsOverride || [])]);
    return Array.from(set);
  }, [internalCompletedQuestIds, completedQuestIdsOverride]);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [prevActiveTab, setPrevActiveTab] = useState(activeTab);
  const [showCelebration, setShowCelebration] = useState(false);
  const [hasShownCelebration, setHasShownCelebration] = useState(false);
  const [pendingCelebration, setPendingCelebration] = useState(false);
  const [showPhilosophyModal, setShowPhilosophyModal] = useState(false);

  // 任務卡片滾動導航與左右切換狀態
  const questScrollRef = useRef<ScrollView | null>(null);
  const scrollPosRef = useRef(0);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const handleQuestScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    scrollPosRef.current = contentOffset.x;
    setCanScrollLeft(contentOffset.x > 8);
    setCanScrollRight(contentOffset.x < contentSize.width - layoutMeasurement.width - 8);
  };

  const scrollQuestsBy = (offset: number) => {
    const nextX = Math.max(0, scrollPosRef.current + offset);
    questScrollRef.current?.scrollTo({ x: nextX, animated: true });
  };

  // 切換至「統計 / 帳單支付 / 家庭設定」分頁時自動收合，避免佔據頁面空間
  if (activeTab !== prevActiveTab) {
    setPrevActiveTab(activeTab);
    if (activeTab && activeTab !== 'transactions') {
      setIsCollapsed(true);
    }
  }

  // 示範家庭成員名單（嚴格鎖定 4 位示範成員，支援改名連動，杜絕第 5 人）
  const activeMembersList = (() => {
    if (members && members.length > 0) {
      const filtered = SWEETHOME_MEMBERS.map(sm => {
        const found = members.find(m => m.id === sm.id);
        return found ? { ...sm, display_name: found.display_name, avatar_url: found.avatar_url || sm.avatar_url } : sm;
      });
      return filtered;
    }
    return SWEETHOME_MEMBERS;
  })();

  // 讀取已完成任務清單
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY_QUESTS).then((val) => {
      if (val) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) {
            setInternalCompletedQuestIds(parsed);
            // 若全套任務皆已通關，預設自動折疊收合，避免畫面過長遮擋內容
            const validCount = parsed.filter((id) => typeof id === 'string' && VALID_DEMO_QUEST_ID_SET.has(id)).length;
            if (validCount >= TOTAL_DEMO_QUESTS) {
              setIsCollapsed(true);
            }
          }
        } catch {
          // ignore
        }
      }
    });
  }, []);

  // 🛡️ 全局防遮擋保護：當主要表單彈窗關閉且存在待跳出的慶祝通知時，在首頁優雅呈現
  useEffect(() => {
    if (!isInputModalOpen && pendingCelebration && !hasShownCelebration) {
      setPendingCelebration(false);
      setShowCelebration(true);
      setHasShownCelebration(true);
    }
  }, [isInputModalOpen, pendingCelebration, hasShownCelebration]);

  const markQuestCompleted = async (questId: string) => {
    if (onMarkQuestCompleted) {
      onMarkQuestCompleted(questId);
    }
    setInternalCompletedQuestIds((prev) => {
      if (prev.includes(questId)) return prev;
      const updated = [...prev, questId];
      AsyncStorage.setItem(STORAGE_KEY_QUESTS, JSON.stringify(updated));
      const validCount = updated.filter((id) => VALID_DEMO_QUEST_ID_SET.has(id)).length;
      if (validCount >= TOTAL_DEMO_QUESTS && !hasShownCelebration) {
        if (isInputModalOpen) {
          // 🛡️ 畫面上仍有主要操作彈窗，暫緩慶祝，待彈窗關閉回首頁才彈出
          setPendingCelebration(true);
        } else {
          setShowCelebration(true);
          setHasShownCelebration(true);
        }
      }
      return updated;
    });
  };

  const handleQuestAction = (questId: string, actionFn: () => void) => {
    actionFn();
    setTimeout(() => {
      markQuestCompleted(questId);
    }, 50);
  };

  const activeMemberObj =
    activeMembersList.find((m) => m.id === currentUser?.id) || activeMembersList[0];
  const activeMemberShortName = (activeMemberObj?.display_name || '智爸').replace(/\s*\(.*?\)/, '');

  const quests: QuestItem[] = [
    {
      id: 'quest_name',
      tag: '✏️ 任務 1',
      title: '換成我的專屬暱稱',
      desc: `把「${activeMemberShortName}」換成您平時的稱呼，3 秒建立代入感`,
      actionText: '改名字',
      action: () => handleQuestAction('quest_name', onEditName),
    },
    {
      id: 'quest_theme',
      tag: '🎨 任務 2',
      title: '換上專屬佈景主題',
      desc: '試試九款質感色調與深淺模式，薰衣草紫還會智慧防撞色',
      actionText: '挑主題',
      action: () => handleQuestAction('quest_theme', () => onOpenAppearance?.()),
    },
    {
      id: 'quest_expense',
      tag: '⚡ 任務 3',
      title: '試記一筆今日花費',
      desc: '輸入咖啡 85 元，體驗極速分類與滑順大算盤',
      actionText: '記一筆',
      action: () => handleQuestAction('quest_expense', onAddExpense),
    },
    {
      id: 'quest_lottery',
      tag: '🎉 任務 4',
      title: '查看中獎 200 元發票',
      desc: '已為您預備一張命中六獎的發票，體驗一鍵領獎',
      actionText: '去對獎',
      action: () => handleQuestAction('quest_lottery', onOpenLottery),
    },
    {
      id: 'quest_bill',
      tag: '⏰ 任務 5',
      title: '查看 3 天後電費帳單',
      desc: '台電電費即將扣款，點擊「確認記帳」自動入帳',
      actionText: '銷帳單',
      action: () => handleQuestAction('quest_bill', onOpenBills),
    },
    {
      id: 'quest_reconcile',
      tag: '💳 任務 6',
      title: '信用卡打勾對帳',
      desc: '國泰卡點擊未對帳消費，看金額即時扣減',
      actionText: '去對帳',
      action: () => handleQuestAction('quest_reconcile', onOpenReconciliation),
    },
    {
      id: 'quest_memo',
      tag: '📝 任務 7',
      title: '體驗六大記事協作看板',
      desc: '試玩點餐開團、任務獎勵、家庭投票、賣場採買與家庭留言',
      actionText: '看看板',
      action: () => handleQuestAction('quest_memo', onOpenMemos),
    },
    {
      id: 'quest_relay_memo',
      tag: '💊 任務 8',
      title: '試玩慢箋接力提醒',
      desc: '阿公降血壓藥第 2 次打勾辦妥，親睹提醒日自動推算下一期',
      actionText: '去打勾',
      action: () => handleQuestAction('quest_relay_memo', () => (onOpenRelayMemo ? onOpenRelayMemo() : onOpenMemos())),
    },
    {
      id: 'quest_public_memo',
      tag: '💌 任務 9',
      title: '發布全台看板留言',
      desc: '在迎賓留言板留下試用心得，或發布生活記事至全台看板',
      actionText: '寫留言',
      action: () => handleQuestAction('quest_public_memo', () => (onOpenPublicMemo ? onOpenPublicMemo() : onAddExpense())),
    },
    {
      id: 'quest_timetable',
      tag: '🎒 任務 10',
      title: '探索生活課表與一頁海報',
      desc: '查看國小、國中與成人排程，體驗必帶提醒與一頁課表海報',
      actionText: '看課表',
      action: () => handleQuestAction('quest_timetable', () => (onOpenTimetable ? onOpenTimetable() : onOpenMemos())),
    },
    {
      id: 'quest_recurring_memo',
      tag: '🔄 任務 11',
      title: '試玩週期記事原地打卡',
      desc: '辦妥後同一張卡原地推進下期不洗版，可查打卡履歷與撤銷',
      actionText: '去打卡',
      action: () => handleQuestAction('quest_recurring_memo', () => (onOpenRecurringMemo ? onOpenRecurringMemo() : onOpenMemos())),
    },
    {
      id: 'quest_recycle_bin',
      tag: '🗑️ 任務 12',
      title: '體驗交易回收桶還原',
      desc: '已預留一筆誤刪悠遊卡消費，試試 30 天內一鍵救回明細',
      actionText: '救明細',
      action: () => handleQuestAction('quest_recycle_bin', () => onOpenRecycleBin?.()),
    },
  ];

  const totalQuests = quests.length;
  const completedCount = completedQuestIds.filter((id) => VALID_DEMO_QUEST_ID_SET.has(id)).length;
  const progressPercent = Math.round((completedCount / totalQuests) * 100);

  const handleOpenManual = () => {
    Linking.openURL('https://mattyu99.github.io/family-ledger/manual.html');
  };

  const handleConfirmReset = () => {
    showConfirm(
      '還原 SWEETHOME 初始狀態',
      '確定要重置示範資料嗎？您剛才在本機測試輸入的紀錄將被清除，並重新還原為乾淨的標準示範帳本。',
      async () => {
        await AsyncStorage.removeItem(STORAGE_KEY_QUESTS);
        setInternalCompletedQuestIds([]);
        setPendingCelebration(false);
        setHasShownCelebration(false);
        setIsCollapsed(false);
        onResetDemo();
      }
    );
  };

  return (
    <View style={[styles.container, isDark && styles.containerDark]}>
      {/* 頂部精簡單行標題列 */}
      <View style={styles.headerRow}>
        <TouchableOpacity
          style={styles.headerLeft}
          activeOpacity={0.7}
          onPress={() => setIsCollapsed(!isCollapsed)}
        >
          <Text
            style={[styles.title, isDark && styles.textDark]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.15}
          >
            🎮 探索指南 ({completedCount}/{totalQuests})
          </Text>
          {isCollapsed && activeMemberObj && (
            <View style={[styles.collapsedMemberPill, isDark && styles.collapsedMemberPillDark]}>
              <Text style={styles.collapsedMemberText} numberOfLines={1} maxFontSizeMultiplier={1.1}>
                {activeMemberObj.avatar_url || '👤'} {activeMemberObj.display_name.replace(/\s*\(.*?\)/, '')}
              </Text>
            </View>
          )}
        </TouchableOpacity>

        <View style={styles.headerRight}>
          {!isCollapsed && (
            <TouchableOpacity
              style={[styles.smallBtn, isDark && styles.smallBtnDark]}
              onPress={handleConfirmReset}
            >
              <Text style={[styles.smallBtnText, isDark && styles.smallBtnTextDark]} maxFontSizeMultiplier={1.1}>
                🔄 還原
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.smallBtn, isDark && styles.smallBtnDark]}
            onPress={() => setIsCollapsed(!isCollapsed)}
          >
            <Text style={[styles.smallBtnText, isDark && styles.smallBtnTextDark]} maxFontSizeMultiplier={1.1}>
              {isCollapsed ? '展開 ▼' : '收合 ▲'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 超薄進度條 */}
      <View
        style={[
          styles.progressTrack,
          isDark && styles.progressTrackDark,
          isCollapsed && { marginBottom: 0 },
        ]}
      >
        <View style={[styles.progressBar, { width: `${progressPercent}%` }]} />
      </View>

      {/* 展開之緊湊雙排佈局：單行成員切換 + 橫向滑動任務卡 */}
      {!isCollapsed && (
        <View style={styles.expandedContent}>
          {/* 👤 單行成員視角切換列（橫向捲動保護，絕不換行佔高度） */}
          <View style={[styles.switcherRow, isDark && styles.switcherRowDark]}>
            <Text
              style={[styles.switcherLabel, isDark && styles.textMutedDark]}
              maxFontSizeMultiplier={1.1}
            >
              👤 視角
            </Text>
            <HorizontalScrollView
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.memberChipsScroll}
            >
              {activeMembersList.map((m) => {
                const isCurrent =
                  currentUser?.id === m.id ||
                  (!currentUser?.id && m.id === activeMembersList[0]?.id);
                return (
                  <TouchableOpacity
                    key={m.id}
                    style={[
                      styles.memberChip,
                      isDark && styles.memberChipDark,
                      isCurrent && styles.memberChipActive,
                    ]}
                    activeOpacity={0.7}
                    onPress={() => {
                      if (isCurrent) return;
                      onSwitchMember?.(m);
                    }}
                  >
                    <Text style={styles.memberChipAvatar} maxFontSizeMultiplier={1.1}>
                      {m.avatar_url || '👤'}
                    </Text>
                    <Text
                      style={[
                        styles.memberChipName,
                        isDark && styles.textDark,
                        isCurrent && styles.memberChipNameActive,
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.1}
                    >
                      {m.display_name}
                    </Text>
                    {isCurrent && (
                      <View style={styles.chipCurrentDot}>
                        <Text style={styles.chipCurrentDotText} maxFontSizeMultiplier={1}>
                          我
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </HorizontalScrollView>
          </View>

          {/* 🎯 橫向滑動任務卡片列（支援滑鼠滾輪/按住拖曳/左右導航鈕） */}
          <View style={styles.questsWrapper}>
            {canScrollLeft && (
              <TouchableOpacity
                style={[styles.scrollNavBtn, styles.scrollNavBtnLeft, isDark && styles.scrollNavBtnDark]}
                onPress={() => scrollQuestsBy(-questScrollStep)}
                activeOpacity={0.8}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[styles.scrollNavBtnText, isDark && styles.scrollNavBtnTextDark]}>‹</Text>
              </TouchableOpacity>
            )}

            <HorizontalScrollView
              ref={questScrollRef}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.questsHorizontalList}
              onScroll={handleQuestScroll}
              scrollEventThrottle={16}
            >
              {quests.map((q, idx) => {
                const isDone = completedQuestIds.includes(q.id);
                return (
                  <View
                    key={q.id}
                    style={[
                      styles.questCard,
                      { width: questCardWidth },
                      isDark && styles.questCardDark,
                      isDone && styles.questCardDone,
                    ]}
                  >
                    <View style={styles.questTopRow}>
                      <View style={styles.questTagMeta}>
                        <Text style={styles.questTag} maxFontSizeMultiplier={1.1}>
                          {q.tag}
                        </Text>
                        {isDone ? (
                          <Text style={styles.doneBadge} maxFontSizeMultiplier={1.1}>
                            ✅ 已完成
                          </Text>
                        ) : idx === 0 ? (
                          <TouchableOpacity
                            activeOpacity={0.7}
                            onPress={() => scrollQuestsBy(questScrollStep)}
                          >
                            <Text
                              style={[styles.swipeHintText, isDark && styles.textMutedDark]}
                              maxFontSizeMultiplier={1}
                            >
                              左右滑動 ➔
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>

                      <TouchableOpacity
                        style={[
                          styles.actionBtn,
                          isDone ? styles.actionBtnDone : styles.actionBtnActive,
                        ]}
                        onPress={q.action}
                      >
                        <Text
                          style={[
                            styles.actionBtnText,
                            isDone ? styles.actionBtnTextDone : styles.actionBtnTextActive,
                          ]}
                          maxFontSizeMultiplier={1.1}
                        >
                          {isDone ? '再試' : `👉 ${q.actionText}`}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <Text
                      style={[styles.questTitle, isDark && styles.textDark]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.15}
                    >
                      {q.title}
                    </Text>
                    <Text
                      style={[styles.questDesc, isDark && styles.textMutedDark]}
                      maxFontSizeMultiplier={1.1}
                    >
                      {q.desc}
                    </Text>
                  </View>
                );
              })}
            </HorizontalScrollView>

            {canScrollRight && (
              <TouchableOpacity
                style={[styles.scrollNavBtn, styles.scrollNavBtnRight, isDark && styles.scrollNavBtnDark]}
                onPress={() => scrollQuestsBy(questScrollStep)}
                activeOpacity={0.8}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[styles.scrollNavBtnText, isDark && styles.scrollNavBtnTextDark]}>›</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* 底部單行理念（智慧平滑跑馬燈）與官方手冊捷徑 */}
          <View style={[styles.footerNoteRow, isDark && styles.footerNoteRowDark]}>
            <FooterPhilosophyMarquee
              text={PHILOSOPHY_MARQUEE_TEXT}
              textStyle={[styles.footerNote, isDark && styles.textMutedDark]}
              onPress={() => setShowPhilosophyModal(true)}
            />
            <TouchableOpacity style={styles.manualLinkBtn} onPress={handleOpenManual}>
              <Text style={styles.manualLink} maxFontSizeMultiplier={1.1}>
                📖 官方手冊
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* 💡 公私分明核心理念與體驗說明彈窗 */}
      <Modal
        visible={showPhilosophyModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPhilosophyModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.celebrationCard, isDark && styles.celebrationCardDark]}>
            <Text style={{ fontSize: 36, marginBottom: 8 }}>💡</Text>
            <Text style={[styles.celebrationTitle, isDark && styles.textDark]}>
              甜心記帳本「公私分明」核心理念
            </Text>
            <View style={[styles.philosophyModalBox, isDark && styles.philosophyModalBoxDark]}>
              <Text style={[styles.philosophyItemText, isDark && styles.philosophyItemTextDark]}>
                • <Text style={{ fontWeight: '700' }}>全家公帳 0 秒即時同步</Text>：全家人在各自手機記錄的每一筆開銷、共享採買清單、水電繳費狀態，全家隨時即時看見、協同管理！
              </Text>
              <Text style={[styles.philosophyItemText, isDark && styles.philosophyItemTextDark, { marginTop: 8 }]}>
                • <Text style={{ fontWeight: '700' }}>個人隱私嚴格保護</Text>：真實環境中每位家人各自用獨立手機，無法跨成員切換身分，個人私房信用卡與帳戶額度 100% 互不干擾、安全獨立！
              </Text>
              <Text style={[styles.philosophyItemText, isDark && styles.philosophyItemTextDark, { marginTop: 8 }]}>
                • <Text style={{ fontWeight: '700' }}>體驗版專屬視角切換</Text>：為了讓您在一支手機體驗全家 4 人互動，本示範沙盒特別開放頂部「👤 視角」一鍵切換智爸、瑩媽、洋洋與豆豆視角。
              </Text>
            </View>

            <TouchableOpacity
              style={styles.secondaryModalBtn}
              onPress={() => {
                setShowPhilosophyModal(false);
                handleOpenManual();
              }}
            >
              <Text style={styles.secondaryModalBtnText}>
                📖 翻閱官方使用者手冊 (10 大章節)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.primaryModalBtn}
              onPress={() => setShowPhilosophyModal(false)}
            >
              <Text style={styles.primaryModalBtnText}>我知道了</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 通關慶祝賀卡彈窗 */}
      <Modal
        visible={showCelebration}
        transparent
        animationType="fade"
        onRequestClose={() => setShowCelebration(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.celebrationCard, isDark && styles.celebrationCardDark]}>
            <Text style={styles.celebrationEmoji}>🎉 🎊 🏆</Text>
            <Text style={[styles.celebrationTitle, isDark && styles.textDark]}>
              太棒了！您已通關全套體驗！
            </Text>
            <Text style={[styles.celebrationBody, isDark && styles.textMutedDark]}>
              您已經親自體驗了改名、九款佈景換色、極速記帳、發票對獎、水電銷帳、信用卡對帳、共享生活手帳、慢箋自動接力、全台看板交流、家庭課表與一頁海報、週期原地打卡與交易回收桶還原。{'\n\n'}
              記帳不再是一個人孤軍奮戰，現在就為您的家人建立一個溫馨專屬的家庭記帳本吧！
            </Text>

            <TouchableOpacity
              style={styles.primaryModalBtn}
              onPress={() => {
                setShowCelebration(false);
                onCreateLedger();
              }}
            >
              <Text style={styles.primaryModalBtnText}>
                🚀 立即建立我的家庭專屬帳本
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryModalBtn}
              onPress={() => {
                setShowCelebration(false);
                handleOpenManual();
              }}
            >
              <Text style={styles.secondaryModalBtnText}>
                📖 閱讀官方完整使用手冊 (10 大章節)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.closeModalBtn}
              onPress={() => setShowCelebration(false)}
            >
              <Text style={[styles.closeModalText, isDark && styles.textMutedDark]}>
                稍後再說，繼續在示範帳本試玩
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const getStyles = (isDark: boolean, demoColors: DemoUiColors) => StyleSheet.create({
  container: {
    marginHorizontal: 12,
    marginTop: 6,
    marginBottom: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: demoColors.bannerBg,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: demoColors.bannerBorder,
    shadowColor: demoColors.bannerShadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  containerDark: {
    backgroundColor: demoColors.bannerBg,
    borderColor: demoColors.bannerBorder,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    gap: 6,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 13.5,
    fontWeight: '800',
    color: demoColors.textPrimary,
    flexShrink: 0,
  },
  collapsedMemberPill: {
    flexShrink: 1,
    maxWidth: 110,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: demoColors.accentSubtle,
    borderWidth: 1,
    borderColor: demoColors.accentBorder,
  },
  collapsedMemberPillDark: {
    backgroundColor: demoColors.accentSubtle,
    borderColor: demoColors.accentBorder,
  },
  collapsedMemberText: {
    fontSize: 11,
    fontWeight: '700',
    color: demoColors.accentText,
  },
  textDark: {
    color: demoColors.textPrimary,
  },
  textMutedDark: {
    color: demoColors.textMuted,
  },
  headerRight: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  smallBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: 7,
    backgroundColor: demoColors.accentSubtle,
    borderWidth: 1,
    borderColor: demoColors.accentBorder,
  },
  smallBtnDark: {
    backgroundColor: demoColors.accentSubtle,
  },
  smallBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: demoColors.accentText,
  },
  smallBtnTextDark: {
    color: demoColors.accentText,
  },
  progressTrack: {
    height: 4,
    backgroundColor: demoColors.trackBg,
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 7,
  },
  progressTrackDark: {
    backgroundColor: demoColors.trackBg,
  },
  progressBar: {
    height: '100%',
    backgroundColor: demoColors.accent,
    borderRadius: 2,
  },
  expandedContent: {
    gap: 6,
  },
  switcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: demoColors.surface,
    borderWidth: 1,
    borderColor: demoColors.surfaceBorder,
    gap: 6,
  },
  switcherRowDark: {
    backgroundColor: demoColors.surface,
    borderColor: demoColors.surfaceBorder,
  },
  switcherLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    color: demoColors.accentText,
  },
  memberChipsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3.5,
    paddingHorizontal: 8,
    borderRadius: 14,
    backgroundColor: demoColors.chipBg,
    borderWidth: 1,
    borderColor: demoColors.chipBorder,
    gap: 4,
  },
  memberChipDark: {
    backgroundColor: demoColors.chipBg,
    borderColor: demoColors.chipBorder,
  },
  memberChipActive: {
    backgroundColor: demoColors.accent,
    borderColor: demoColors.accent,
  },
  memberChipAvatar: {
    fontSize: 12,
  },
  memberChipName: {
    fontSize: 11.5,
    fontWeight: '700',
    color: demoColors.textSecondary,
  },
  memberChipNameActive: {
    color: demoColors.onAccent,
  },
  chipCurrentDot: {
    paddingHorizontal: 4,
    paddingVertical: 0.5,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  chipCurrentDotText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: demoColors.onAccent,
  },
  questsWrapper: {
    position: 'relative',
    justifyContent: 'center',
  },
  scrollNavBtn: {
    position: 'absolute',
    top: '50%',
    marginTop: -14,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: demoColors.modalBg,
    borderWidth: 1,
    borderColor: demoColors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 3,
    elevation: 4,
  },
  scrollNavBtnDark: {
    backgroundColor: demoColors.modalBg,
    borderColor: demoColors.accentBorder,
  },
  scrollNavBtnLeft: {
    left: 2,
  },
  scrollNavBtnRight: {
    right: 2,
  },
  scrollNavBtnText: {
    fontSize: 20,
    fontWeight: '800',
    color: demoColors.accentText,
    marginTop: -2,
    lineHeight: 22,
  },
  scrollNavBtnTextDark: {
    color: demoColors.accentText,
  },
  questsHorizontalList: {
    gap: 8,
    paddingRight: 4,
  },
  questCard: {
    paddingVertical: 7,
    paddingHorizontal: 9,
    borderRadius: 11,
    backgroundColor: demoColors.surface,
    borderWidth: 1,
    borderColor: demoColors.surfaceBorder,
  },
  questCardDark: {
    backgroundColor: demoColors.surface,
    borderColor: demoColors.surfaceBorder,
  },
  questCardDone: {
    opacity: 0.85,
  },
  questTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginBottom: 3,
  },
  questTagMeta: {
    flex: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  questTag: {
    fontSize: 10.5,
    fontWeight: '700',
    color: demoColors.accentText,
  },
  swipeHintText: {
    fontSize: 9.5,
    color: demoColors.textMuted,
    fontWeight: '600',
  },
  doneBadge: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#10B981',
  },
  questTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: demoColors.textPrimary,
  },
  questDesc: {
    fontSize: 11,
    lineHeight: 15.5,
    color: demoColors.textMuted,
    marginTop: 2,
  },
  actionBtn: {
    flexShrink: 0,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionBtnActive: {
    backgroundColor: demoColors.accent,
  },
  actionBtnDone: {
    backgroundColor: demoColors.accentSubtle,
    borderWidth: 1,
    borderColor: demoColors.accentBorder,
  },
  actionBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionBtnTextActive: {
    color: demoColors.onAccent,
  },
  actionBtnTextDone: {
    color: demoColors.accentText,
  },
  footerNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: demoColors.divider,
  },
  footerNoteRowDark: {
    borderTopColor: demoColors.divider,
  },
  footerNote: {
    fontSize: 11,
    lineHeight: 15,
    color: demoColors.textMuted,
  },
  manualLinkBtn: {
    flexShrink: 0,
  },
  manualLink: {
    fontSize: 11,
    fontWeight: '700',
    color: demoColors.accentText,
    textDecorationLine: 'underline',
  },
  philosophyModalBox: {
    width: '100%',
    padding: 14,
    borderRadius: 12,
    backgroundColor: demoColors.surface,
    borderWidth: 1,
    borderColor: demoColors.surfaceBorder,
    marginBottom: 16,
  },
  philosophyModalBoxDark: {
    backgroundColor: demoColors.surface,
    borderColor: demoColors.surfaceBorder,
  },
  philosophyItemText: {
    fontSize: 13,
    color: demoColors.textSecondary,
    lineHeight: 19,
  },
  philosophyItemTextDark: {
    color: demoColors.textSecondary,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  celebrationCard: {
    width: '100%',
    maxWidth: 380,
    padding: 24,
    borderRadius: 20,
    backgroundColor: demoColors.modalBg,
    borderWidth: 1,
    borderColor: demoColors.modalBorder,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 10,
  },
  celebrationCardDark: {
    backgroundColor: demoColors.modalBg,
  },
  celebrationEmoji: {
    fontSize: 48,
    marginBottom: 12,
  },
  celebrationTitle: {
    fontSize: 19,
    fontWeight: '900',
    color: demoColors.textPrimary,
    textAlign: 'center',
    marginBottom: 10,
  },
  celebrationBody: {
    fontSize: 13.5,
    color: demoColors.textSecondary,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  primaryModalBtn: {
    width: '100%',
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: demoColors.accent,
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryModalBtnText: {
    fontSize: 14.5,
    fontWeight: '800',
    color: demoColors.onAccent,
  },
  secondaryModalBtn: {
    width: '100%',
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: demoColors.accentSubtle,
    borderWidth: 1,
    borderColor: demoColors.accentBorder,
    alignItems: 'center',
    marginBottom: 12,
  },
  secondaryModalBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: demoColors.accentText,
  },
  closeModalBtn: {
    paddingVertical: 8,
  },
  closeModalText: {
    fontSize: 12.5,
    color: demoColors.textMuted,
  },
});

