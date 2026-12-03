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
} from 'react-native';
import { Text } from './common/Text';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Profile } from '../types/database';
import { SWEETHOME_MEMBERS } from '../constants/sweethomeDemo';
import { showConfirm } from '../lib/alert';
import { HorizontalScrollView } from './HorizontalScrollView';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';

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
  onAddExpense: () => void;
  onOpenLottery: () => void;
  onOpenBills: () => void;
  onOpenReconciliation: () => void;
  onOpenMemos: () => void;
  onOpenRelayMemo?: () => void;
  onOpenPublicMemo?: () => void;
  onCreateLedger: () => void;
  onResetDemo: () => void;
}

export const STORAGE_KEY_QUESTS = '@sweethome_completed_quests';

interface QuestItem {
  id: string;
  tag: string;
  title: string;
  desc: string;
  actionText: string;
  action: () => void;
}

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
  onAddExpense,
  onOpenLottery,
  onOpenBills,
  onOpenReconciliation,
  onOpenMemos,
  onOpenRelayMemo,
  onOpenPublicMemo,
  onCreateLedger,
  onResetDemo,
}) => {
  const { colors, isDark: themeIsDark } = useTheme();
  const effectiveDark = isDark ?? themeIsDark;
  const styles = useMemo(() => getStyles(effectiveDark, colors), [effectiveDark, colors]);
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
            // 若 8 項任務皆已通關，預設自動折疊收合，避免畫面過長遮擋內容
            if (parsed.length >= 8) {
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
      if (updated.length >= 8 && !hasShownCelebration) {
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

  const quests: QuestItem[] = [
    {
      id: 'quest_name',
      tag: '✏️ 任務 1',
      title: '換成我的專屬暱稱',
      desc: '把「智爸」換成您平時的稱呼，3 秒建立代入感',
      actionText: '改名字',
      action: () => handleQuestAction('quest_name', onEditName),
    },
    {
      id: 'quest_expense',
      tag: '⚡ 任務 2',
      title: '試記一筆今日花費',
      desc: '輸入咖啡 85 元，體驗極速分類與滑順大算盤',
      actionText: '記一筆',
      action: () => handleQuestAction('quest_expense', onAddExpense),
    },
    {
      id: 'quest_lottery',
      tag: '🎉 任務 3',
      title: '查看中獎 200 元發票',
      desc: '已為您預備一張命中六獎的發票，體驗一鍵領獎',
      actionText: '去對獎',
      action: () => handleQuestAction('quest_lottery', onOpenLottery),
    },
    {
      id: 'quest_bill',
      tag: '⏰ 任務 4',
      title: '查看 3 天後電費帳單',
      desc: '台電電費即將扣款，點擊「確認記帳」自動入帳',
      actionText: '銷帳單',
      action: () => handleQuestAction('quest_bill', onOpenBills),
    },
    {
      id: 'quest_reconcile',
      tag: '💳 任務 5',
      title: '信用卡打勾對帳',
      desc: '國泰卡點擊未對帳消費，看金額即時扣減',
      actionText: '去對帳',
      action: () => handleQuestAction('quest_reconcile', onOpenReconciliation),
    },
    {
      id: 'quest_memo',
      tag: '📝 任務 6',
      title: '體驗五大記事協作看板',
      desc: '試玩點餐開團、家事懸賞發零用錢、家庭投票與推車採買',
      actionText: '看看板',
      action: () => handleQuestAction('quest_memo', onOpenMemos),
    },
    {
      id: 'quest_relay_memo',
      tag: '💊 任務 7',
      title: '試玩慢箋接力提醒',
      desc: '阿公降血壓藥打勾辦妥，親睹粉紫泡泡自動推算接力',
      actionText: '去打勾',
      action: () => handleQuestAction('quest_relay_memo', () => (onOpenRelayMemo ? onOpenRelayMemo() : onOpenMemos())),
    },
    {
      id: 'quest_public_memo',
      tag: '💌 任務 8',
      title: '發布全台看板留言',
      desc: '在迎賓留言板留下試用心得，或發布生活記事至全台看板',
      actionText: '寫留言',
      action: () => handleQuestAction('quest_public_memo', () => (onOpenPublicMemo ? onOpenPublicMemo() : onAddExpense())),
    },
  ];

  const completedCount = completedQuestIds.length;
  const progressPercent = Math.round((completedCount / 8) * 100);
  const activeMemberObj =
    activeMembersList.find((m) => m.id === currentUser?.id) || activeMembersList[0];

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
            🎮 探索指南 ({completedCount}/8)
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
              onPress={() => setShowPhilosophyModal(true)}
            >
              <Text style={[styles.smallBtnText, isDark && styles.smallBtnTextDark]} maxFontSizeMultiplier={1.1}>
                💡 理念
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.smallBtn, isDark && styles.smallBtnDark]}
            onPress={handleConfirmReset}
          >
            <Text style={[styles.smallBtnText, isDark && styles.smallBtnTextDark]} maxFontSizeMultiplier={1.1}>
              🔄 還原
            </Text>
          </TouchableOpacity>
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

          {/* 🎯 橫向滑動任務卡片列（單排高度 ~64px，支援滑鼠滾輪/按住拖曳/左右導航鈕） */}
          <View style={styles.questsWrapper}>
            {canScrollLeft && (
              <TouchableOpacity
                style={[styles.scrollNavBtn, styles.scrollNavBtnLeft, isDark && styles.scrollNavBtnDark]}
                onPress={() => scrollQuestsBy(-253)}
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
                      isDark && styles.questCardDark,
                      isDone && styles.questCardDone,
                    ]}
                  >
                    <View style={styles.questInfo}>
                      <View style={styles.questTagRow}>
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
                            onPress={() => scrollQuestsBy(253)}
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
                      <Text
                        style={[styles.questTitle, isDark && styles.textDark]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.15}
                      >
                        {q.title}
                      </Text>
                      <Text
                        style={[styles.questDesc, isDark && styles.textMutedDark]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.1}
                      >
                        {q.desc}
                      </Text>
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
                );
              })}
            </HorizontalScrollView>

            {canScrollRight && (
              <TouchableOpacity
                style={[styles.scrollNavBtn, styles.scrollNavBtnRight, isDark && styles.scrollNavBtnDark]}
                onPress={() => scrollQuestsBy(253)}
                activeOpacity={0.8}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[styles.scrollNavBtnText, isDark && styles.scrollNavBtnTextDark]}>›</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* 底部單行理念與官方手冊捷徑 */}
          <View style={[styles.footerNoteRow, isDark && styles.footerNoteRowDark]}>
            <TouchableOpacity
              style={styles.footerPhilosophyBtn}
              activeOpacity={0.7}
              onPress={() => setShowPhilosophyModal(true)}
            >
              <Text
                style={[styles.footerNote, isDark && styles.textMutedDark]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.1}
              >
                💡 公私分明：公帳 0 秒同步・私帳 100% 獨立隱私 (點此詳情)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleOpenManual}>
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
                📖 翻閱官方使用者手冊 (14 大模組規格)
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
              您已經親自體驗了改名、極速記帳、發票對獎、水電銷帳、信用卡對帳、共享生活手帳、慢箋自動接力與全台看板交流。{'\n\n'}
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

const getStyles = (isDark: boolean, colors: ThemeColors) => StyleSheet.create({
  container: {
    marginHorizontal: 12,
    marginTop: 6,
    marginBottom: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    shadowColor: colors.brand.primary,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  containerDark: {
    backgroundColor: colors.background.card,
    borderColor: colors.brand.primaryBorder,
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
    color: colors.text.primary,
    flexShrink: 1,
  },
  collapsedMemberPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  collapsedMemberPillDark: {
    backgroundColor: colors.brand.primarySubtle,
    borderColor: colors.brand.primaryBorder,
  },
  collapsedMemberText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  textDark: {
    color: colors.text.primary,
  },
  textMutedDark: {
    color: colors.text.muted,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  smallBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: 7,
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  smallBtnDark: {
    backgroundColor: colors.brand.primarySubtle,
  },
  smallBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  smallBtnTextDark: {
    color: colors.brand.primaryText,
  },
  progressTrack: {
    height: 4,
    backgroundColor: colors.background.cardSubtle,
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 7,
  },
  progressTrackDark: {
    backgroundColor: colors.background.cardSubtle,
  },
  progressBar: {
    height: '100%',
    backgroundColor: colors.brand.primary,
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
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 6,
  },
  switcherRowDark: {
    backgroundColor: colors.background.cardSubtle,
    borderColor: colors.border.default,
  },
  switcherLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.brand.primaryText,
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
    backgroundColor: colors.background.card,
    borderWidth: 1,
    borderColor: colors.border.default,
    gap: 4,
  },
  memberChipDark: {
    backgroundColor: colors.background.card,
    borderColor: colors.border.default,
  },
  memberChipActive: {
    backgroundColor: colors.brand.primary,
    borderColor: colors.brand.primary,
  },
  memberChipAvatar: {
    fontSize: 12,
  },
  memberChipName: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  memberChipNameActive: {
    color: colors.brand.onPrimary,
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
    color: colors.brand.onPrimary,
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
    backgroundColor: colors.background.modal,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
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
    backgroundColor: colors.background.modal,
    borderColor: colors.brand.primaryBorder,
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
    color: colors.brand.primaryText,
    marginTop: -2,
    lineHeight: 22,
  },
  scrollNavBtnTextDark: {
    color: colors.brand.primaryText,
  },
  questsHorizontalList: {
    gap: 8,
    paddingRight: 4,
  },
  questCard: {
    width: 245,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
    paddingHorizontal: 9,
    borderRadius: 11,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  questCardDark: {
    backgroundColor: colors.background.cardSubtle,
    borderColor: colors.border.default,
  },
  questCardDone: {
    opacity: 0.85,
  },
  questInfo: {
    flex: 1,
    paddingRight: 8,
  },
  questTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginBottom: 1,
  },
  questTag: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  swipeHintText: {
    fontSize: 9.5,
    color: colors.text.muted,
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
    color: colors.text.primary,
  },
  questDesc: {
    fontSize: 10.5,
    color: colors.text.muted,
    marginTop: 1,
  },
  actionBtn: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionBtnActive: {
    backgroundColor: colors.brand.primary,
  },
  actionBtnDone: {
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
  },
  actionBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionBtnTextActive: {
    color: colors.brand.onPrimary,
  },
  actionBtnTextDone: {
    color: colors.brand.primaryText,
  },
  footerNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  footerNoteRowDark: {
    borderTopColor: colors.border.subtle,
  },
  footerPhilosophyBtn: {
    flex: 1,
  },
  footerNote: {
    fontSize: 11,
    color: colors.text.muted,
  },
  manualLink: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.brand.primaryText,
    textDecorationLine: 'underline',
  },
  philosophyModalBox: {
    width: '100%',
    padding: 14,
    borderRadius: 12,
    backgroundColor: colors.background.cardSubtle,
    borderWidth: 1,
    borderColor: colors.border.default,
    marginBottom: 16,
  },
  philosophyModalBoxDark: {
    backgroundColor: colors.background.cardSubtle,
    borderColor: colors.border.default,
  },
  philosophyItemText: {
    fontSize: 13,
    color: colors.text.secondary,
    lineHeight: 19,
  },
  philosophyItemTextDark: {
    color: colors.text.secondary,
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
    backgroundColor: colors.background.modal,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 10,
  },
  celebrationCardDark: {
    backgroundColor: colors.background.modal,
  },
  celebrationEmoji: {
    fontSize: 48,
    marginBottom: 12,
  },
  celebrationTitle: {
    fontSize: 19,
    fontWeight: '900',
    color: colors.text.primary,
    textAlign: 'center',
    marginBottom: 10,
  },
  celebrationBody: {
    fontSize: 13.5,
    color: colors.text.secondary,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  primaryModalBtn: {
    width: '100%',
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: colors.brand.primary,
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryModalBtnText: {
    fontSize: 14.5,
    fontWeight: '800',
    color: colors.brand.onPrimary,
  },
  secondaryModalBtn: {
    width: '100%',
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.brand.primarySubtle,
    borderWidth: 1,
    borderColor: colors.brand.primaryBorder,
    alignItems: 'center',
    marginBottom: 12,
  },
  secondaryModalBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.brand.primaryText,
  },
  closeModalBtn: {
    paddingVertical: 8,
  },
  closeModalText: {
    fontSize: 12.5,
    color: colors.text.muted,
  },
});

