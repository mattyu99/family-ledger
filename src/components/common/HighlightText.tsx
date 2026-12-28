import React from 'react';
import { TextStyle } from 'react-native';
import { Text } from './Text';
import { splitTextByHighlight } from '../../lib/searchHighlight';

/**
 * 取得深淺色主題皆具高對比度的搜尋關鍵字高亮樣式
 */
export function getSearchHighlightTextStyle(isDark: boolean): TextStyle {
  return isDark
    ? {
        backgroundColor: 'rgba(250, 204, 21, 0.28)',
        color: '#FEF08A',
        fontWeight: '700',
      }
    : {
        backgroundColor: '#FEF08A',
        color: '#854D0E',
        fontWeight: '700',
      };
}

/**
 * 將文字中命中關鍵字的片段以內聯 <Text> 包覆套用高亮樣式，
 * 未命中時直接回傳原字串，保留外層 numberOfLines、截斷與刪除線樣式。
 */
export function renderHighlightedNodes(
  text: string,
  query: string | undefined,
  highlightStyle: TextStyle,
  keyPrefix = 'hl'
): React.ReactNode {
  if (!text) return text;
  const trimmed = (query || '').trim();
  if (!trimmed) return text;

  const segments = splitTextByHighlight(text, trimmed);
  if (segments.length === 1 && !segments[0].matched) {
    return text;
  }

  return segments.map((seg, idx) =>
    seg.matched ? (
      <Text key={`${keyPrefix}-${idx}`} style={highlightStyle}>
        {seg.text}
      </Text>
    ) : (
      seg.text
    )
  );
}
