import React, { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './common/Text';
import { HorizontalScrollView } from './HorizontalScrollView';
import { useTheme } from '../theme/ThemeContext';
import { ThemeColors } from '../theme/colors';
import { Profile } from '../types/database';
import {
  getVoterCanonicalKey,
  normalizeStoredVoterName,
  parseNoticeBoardSummary,
  updateNoticeMetaInNote,
} from '../lib/groupOrder';

export const FAMILY_NOTICE_QUICK_SNIPPETS = [
  '🍽️ 今晚不開伙，外食自理',
  '🚗 今晚會晚點回家',
  '📦 請幫忙收一下包裹',
  '🧒 今天接送時間有異動',
  '🔑 備用鑰匙放在玄關',
  '🩺 記得吃藥／準時回診',
];

export interface FamilyNoticeEditorPanelProps {
  note: string;
  onChangeNote: (updater: (prev: string) => string) => void;
  members: Profile[];
  senderProfile?: Profile | null;
  senderId?: string | null;
}

/**
 * 新增與編輯「📢 家庭留言」時共用的精巧設定面板：
 * - 重要程度切換（一般留言／重要留言）
 * - 通知對象多選（全體家人／指定成員）
 * - 常用情境一鍵填入快選
 */
export const FamilyNoticeEditorPanel: React.FC<FamilyNoticeEditorPanelProps> = ({
  note,
  onChangeNote,
  members,
  senderProfile,
  senderId,
}) => {
  const { isDark, colors } = useTheme();
  const styles = useMemo(() => getStyles(isDark, colors), [isDark, colors]);

  const noticeSummary = useMemo(() => parseNoticeBoardSummary(note), [note]);
  const hintBgColor = noticeSummary.isImportant
    ? (isDark ? colors.background.modal : '#FEF2F2')
    : (isDark ? colors.background.modal : '#FFFBEB');

  const selectableMembers = useMemo(() => {
    const senderKey = getVoterCanonicalKey(
      senderProfile?.custom_name || senderProfile?.display_name
    );
    const seen = new Set<string>();
    return members
      .filter((m) => {
        if (senderId && m.id === senderId) return false;
        const clean = normalizeStoredVoterName(m.custom_name || m.display_name);
        const key = getVoterCanonicalKey(clean);
        if (!clean || !key || seen.has(key)) return false;
        if (senderKey && key === senderKey) return false;
        seen.add(key);
        return true;
      })
      .map((m) => ({
        id: m.id,
        avatar: (m.custom_avatar || m.avatar_url || '👤').trim() || '👤',
        name: normalizeStoredVoterName(m.custom_name || m.display_name),
      }));
  }, [members, senderId, senderProfile?.custom_name, senderProfile?.display_name]);

  const handleSetImportant = (important: boolean) => {
    onChangeNote((prev) => updateNoticeMetaInNote(prev, { isImportant: important }));
  };

  const handleSelectAllFamily = () => {
    onChangeNote((prev) => updateNoticeMetaInNote(prev, { targetNames: [] }));
  };

  const handleToggleTargetMember = (memberName: string) => {
    const key = getVoterCanonicalKey(memberName);
    onChangeNote((prev) => {
      const current = parseNoticeBoardSummary(prev).targetNames;
      const exists = current.some((n) => getVoterCanonicalKey(n) === key);
      const next = exists
        ? current.filter((n) => getVoterCanonicalKey(n) !== key)
        : [...current, memberName];
      return updateNoticeMetaInNote(prev, { targetNames: next });
    });
  };

  const handleApplyQuickSnippet = (snippet: string) => {
    const cleanText = snippet.replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F\s]+/u, '').trim();
    if (!cleanText) return;
    onChangeNote((prev) => {
      const currentSummary = parseNoticeBoardSummary(prev);
      const body = currentSummary.bodyText.trim();
      if (body.includes(cleanText)) return prev;
      const metaLines: string[] = ['[📢 家庭留言]'];
      if (currentSummary.isImportant) metaLines.push('🚨 重要留言');
      if (currentSummary.targetNames.length > 0) {
        metaLines.push(`🎯 對象：${currentSummary.targetNames.join('、')}`);
      }
      const nextBody = body ? `${body}\n${cleanText}` : cleanText;
      const ackMatch = prev.split('\n').find((l) => /^[-*]?\s*\[([ xX✓])\]\s*(?:確認已收到|我已收到|已讀確認)/.test(l.trim()));
      return ackMatch
        ? `${metaLines.join('\n')}\n${nextBody}\n${ackMatch.trim()}`
        : `${metaLines.join('\n')}\n${nextBody}`;
    });
  };

  return (
    <View style={[styles.container, noticeSummary.isImportant && styles.containerImportant]}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, noticeSummary.isImportant && styles.titleImportant]} maxFontSizeMultiplier={1.08}>
          {noticeSummary.isImportant ? '🚨 重要家庭留言設定' : '📢 家庭留言設定'}
        </Text>
        <Text style={styles.headerHint} maxFontSizeMultiplier={1.05}>
          {noticeSummary.isImportant ? '首頁紅標優先＋發送手機推播' : '開啟 App 時提醒（不發手機推播）'}
        </Text>
      </View>

      {/* 重要程度切換 */}
      <View style={styles.segmentRow}>
        <TouchableOpacity
          style={[
            styles.segmentBtn,
            !noticeSummary.isImportant && styles.segmentBtnNormalActive,
          ]}
          activeOpacity={0.75}
          onPress={() => handleSetImportant(false)}
        >
          <Text
            style={[
              styles.segmentBtnText,
              !noticeSummary.isImportant && styles.segmentBtnNormalActiveText,
            ]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.08}
          >
            💬 一般留言
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.segmentBtn,
            noticeSummary.isImportant && styles.segmentBtnImportantActive,
          ]}
          activeOpacity={0.75}
          onPress={() => handleSetImportant(true)}
        >
          <Text
            style={[
              styles.segmentBtnText,
              noticeSummary.isImportant && styles.segmentBtnImportantActiveText,
            ]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.08}
          >
            🚨 重要留言
          </Text>
        </TouchableOpacity>
      </View>

      {/* 通知對象多選列 */}
      <Text style={styles.subLabel} maxFontSizeMultiplier={1.08}>
        🎯 需要確認收到的人：
        <Text style={styles.subLabelValue}>
          {noticeSummary.isAllFamily
            ? ' 🌐 全體家人'
            : ` ${noticeSummary.targetNames.join('、')}（僅提醒指定對象）`}
        </Text>
      </Text>
      <HorizontalScrollView
        showScrollHints
        scrollHintBgColor={hintBgColor}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.chipScrollContent}
        showsHorizontalScrollIndicator={false}
      >
        <TouchableOpacity
          style={[
            styles.chip,
            noticeSummary.isAllFamily && styles.chipActive,
          ]}
          activeOpacity={0.75}
          onPress={handleSelectAllFamily}
        >
          <Text
            style={[
              styles.chipText,
              noticeSummary.isAllFamily && styles.chipTextActive,
            ]}
            maxFontSizeMultiplier={1.08}
          >
            🌐 全體家人
          </Text>
        </TouchableOpacity>

        {selectableMembers.map((m) => {
          const isSelected = noticeSummary.targetNames.some(
            (name) => getVoterCanonicalKey(name) === getVoterCanonicalKey(m.name)
          );
          return (
            <TouchableOpacity
              key={m.id}
              style={[
                styles.chip,
                isSelected && styles.chipActive,
              ]}
              activeOpacity={0.75}
              onPress={() => handleToggleTargetMember(m.name)}
            >
              <Text
                style={[
                  styles.chipText,
                  isSelected && styles.chipTextActive,
                ]}
                maxFontSizeMultiplier={1.08}
              >
                {m.avatar} {m.name}{isSelected ? ' ✓' : ''}
              </Text>
            </TouchableOpacity>
          );
        })}
      </HorizontalScrollView>

      {/* 常用情境快選 */}
      <Text style={[styles.subLabel, { marginTop: 8 }]} maxFontSizeMultiplier={1.08}>
        ⚡ 常用留言快選（點一下直接填入）：
      </Text>
      <HorizontalScrollView
        showScrollHints
        scrollHintBgColor={hintBgColor}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.chipScrollContent}
        showsHorizontalScrollIndicator={false}
      >
        {FAMILY_NOTICE_QUICK_SNIPPETS.map((snippet) => (
          <TouchableOpacity
            key={snippet}
            style={styles.quickSnippetChip}
            activeOpacity={0.75}
            onPress={() => handleApplyQuickSnippet(snippet)}
          >
            <Text style={styles.quickSnippetChipText} maxFontSizeMultiplier={1.08}>
              {snippet}
            </Text>
          </TouchableOpacity>
        ))}
      </HorizontalScrollView>
    </View>
  );
};

const getStyles = (isDark: boolean, colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      marginTop: 10,
      marginBottom: 4,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.08)' : '#FFFBEB',
      borderColor: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
    },
    containerImportant: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2',
      borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FECACA',
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
      marginBottom: 8,
    },
    title: {
      fontSize: 13,
      fontWeight: '800',
      color: isDark ? '#FCD34D' : '#B45309',
    },
    titleImportant: {
      color: isDark ? '#FCA5A5' : '#DC2626',
    },
    headerHint: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.text.muted,
    },
    segmentRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: 10,
    },
    segmentBtn: {
      flex: 1,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? colors.border.strong : '#E2E8F0',
      backgroundColor: isDark ? colors.background.card : '#FFFFFF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    segmentBtnNormalActive: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.24)' : '#FEF3C7',
      borderColor: '#F59E0B',
    },
    segmentBtnImportantActive: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.28)' : '#DC2626',
      borderColor: isDark ? '#F87171' : '#DC2626',
    },
    segmentBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    segmentBtnNormalActiveText: {
      color: isDark ? '#FDE68A' : '#92400E',
    },
    segmentBtnImportantActiveText: {
      color: '#FFFFFF',
    },
    subLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text.secondary,
      marginBottom: 6,
    },
    subLabelValue: {
      fontWeight: '800',
      color: colors.text.primary,
    },
    chipScrollContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 2,
      paddingRight: 24,
    },
    chip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: isDark ? colors.border.strong : '#CBD5E1',
      backgroundColor: isDark ? colors.background.card : '#FFFFFF',
    },
    chipActive: {
      backgroundColor: colors.brand.primary,
      borderColor: colors.brand.primary,
    },
    chipText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text.secondary,
    },
    chipTextActive: {
      color: colors.brand.onPrimary,
    },
    quickSnippetChip: {
      paddingHorizontal: 10,
      paddingVertical: 5.5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: isDark ? colors.brand.primaryBorder : '#E2E8F0',
      backgroundColor: isDark ? colors.background.cardSubtle : '#FFFFFF',
    },
    quickSnippetChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.primary,
    },
  });
