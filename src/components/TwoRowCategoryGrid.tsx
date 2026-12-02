import React, { useMemo, useState } from 'react';
import {
  StyleProp,
  TextStyle,
  TouchableOpacity,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { Text } from './common/Text';
import { Category } from '../types/database';
import { useFontSize } from '../theme/FontSizeContext';
import { getCategoryIcon } from '../lib/icons';
import {
  computeEffectiveFontScale,
  computeTwoRowCategoryLayout,
} from '../lib/categoryLayout';

export interface TwoRowCategoryGridHeaderInfo {
  hasMore: boolean;
  totalCount: number;
  displayedCount: number;
}

export interface TwoRowCategoryGridProps {
  categories: Category[];
  selectedCategoryId: string;
  onSelectCategory: (categoryId: string) => void;
  onPressMore: () => void;
  moreLabel?: string;
  measureMoreLabel?: string;
  moreIcon?: string;
  reserveMoreButton?: boolean;
  showMoreButton?: boolean;
  alwaysExpandAll?: boolean;
  disabled?: boolean;
  gap?: number;
  chipPaddingHorizontal?: number;
  maxFontSizeMultiplier?: number;
  renderHeader?: (info: TwoRowCategoryGridHeaderInfo) => React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  gridStyle?: StyleProp<ViewStyle>;
  chipStyle?: StyleProp<ViewStyle>;
  getSelectedChipStyle?: (cat: Category) => StyleProp<ViewStyle>;
  readOnlyUnselectedChipStyle?: StyleProp<ViewStyle>;
  chipIconStyle?: StyleProp<TextStyle>;
  chipTextStyle?: StyleProp<TextStyle>;
  getSelectedChipTextStyle?: (cat: Category) => StyleProp<TextStyle>;
  moreChipStyle?: StyleProp<ViewStyle>;
  moreTextStyle?: StyleProp<TextStyle>;
}

/**
 * 共用兩行分類膠囊網格元件
 * 透過不可見量測層實測每顆膠囊（以粗體選中狀態）與「更多分類」的真實像素寬度，
 * 搭配容器實測寬度計算最多兩行的顯示數量：兩行放得下就全數展開，超過則塞滿兩行並將「更多分類」置於第二行末格。
 */
export const TwoRowCategoryGrid: React.FC<TwoRowCategoryGridProps> = ({
  categories,
  selectedCategoryId,
  onSelectCategory,
  onPressMore,
  moreLabel = '更多分類 ▾',
  measureMoreLabel = '更多分類 ▾',
  moreIcon = '📂',
  reserveMoreButton = true,
  showMoreButton = true,
  alwaysExpandAll = false,
  disabled = false,
  gap = 6,
  chipPaddingHorizontal = 8,
  maxFontSizeMultiplier = 1.15,
  renderHeader,
  containerStyle,
  gridStyle,
  chipStyle,
  getSelectedChipStyle,
  readOnlyUnselectedChipStyle,
  chipIconStyle,
  chipTextStyle,
  getSelectedChipTextStyle,
  moreChipStyle,
  moreTextStyle,
}) => {
  const { width: windowWidth } = useWindowDimensions();
  const { fontScale, followSystemFont, systemFontScale } = useFontSize();

  const effectiveFontScale = computeEffectiveFontScale(
    fontScale,
    followSystemFont,
    systemFontScale,
    maxFontSizeMultiplier
  );

  const measureKey = `${effectiveFontScale.toFixed(3)}|${measureMoreLabel}|${chipPaddingHorizontal}|${maxFontSizeMultiplier}`;

  const [gridWidth, setGridWidth] = useState<number>(0);
  const [measurement, setMeasurement] = useState<{
    key: string;
    widths: Record<string, number>;
    moreWidth: number;
  }>({
    key: measureKey,
    widths: {},
    moreWidth: 0,
  });

  const measuredWidths = measurement.key === measureKey ? measurement.widths : undefined;
  const measuredMoreWidth = measurement.key === measureKey ? measurement.moreWidth : 0;

  const resolvedGridWidth =
    gridWidth > 0 ? gridWidth : Math.max(240, Math.min(windowWidth, 560) - 44);

  const { displayed, hasMore } = useMemo(
    () =>
      computeTwoRowCategoryLayout(categories, {
        containerWidth: resolvedGridWidth,
        fontScale: effectiveFontScale,
        selectedCategoryId,
        maxRows: 2,
        gap,
        chipPaddingHorizontal,
        moreButtonLabel: measureMoreLabel,
        reserveMoreButton,
        alwaysExpandAll,
        measuredWidths,
        measuredMoreWidth,
      }),
    [
      categories,
      resolvedGridWidth,
      effectiveFontScale,
      selectedCategoryId,
      gap,
      chipPaddingHorizontal,
      measureMoreLabel,
      reserveMoreButton,
      alwaysExpandAll,
      measuredWidths,
      measuredMoreWidth,
    ]
  );

  return (
    <View style={[{ position: 'relative' }, containerStyle]}>
      {/* 不可見、不佔空間且不攔截點擊之實測寬度量測層 */}
      <View
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          height: 1,
          overflow: 'hidden',
          opacity: 0,
        }}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'nowrap', width: 9999 }}>
          {categories.map(cat => (
            <View
              key={`measure-${measureKey}-${cat.id}-${cat.name}-${cat.icon}`}
              style={[chipStyle, { flexShrink: 0 }]}
              onLayout={e => {
                const w = Math.ceil(e.nativeEvent.layout.width);
                if (w > 0) {
                  setMeasurement(prev => {
                    const baseWidths = prev.key === measureKey ? prev.widths : {};
                    const baseMore = prev.key === measureKey ? prev.moreWidth : 0;
                    if (prev.key === measureKey && baseWidths[cat.id] === w) return prev;
                    return {
                      key: measureKey,
                      widths: { ...baseWidths, [cat.id]: w },
                      moreWidth: baseMore,
                    };
                  });
                }
              }}
            >
              <Text style={chipIconStyle}>{getCategoryIcon(cat.icon)}</Text>
              <Text
                style={[chipTextStyle, { fontWeight: '700' }]}
                numberOfLines={1}
                maxFontSizeMultiplier={maxFontSizeMultiplier}
              >
                {cat.name}
              </Text>
            </View>
          ))}
          <View
            key={`measure-more-${measureKey}`}
            style={[chipStyle, moreChipStyle, { flexShrink: 0 }]}
            onLayout={e => {
              const w = Math.ceil(e.nativeEvent.layout.width);
              if (w > 0) {
                setMeasurement(prev => {
                  const baseWidths = prev.key === measureKey ? prev.widths : {};
                  const baseMore = prev.key === measureKey ? prev.moreWidth : 0;
                  if (prev.key === measureKey && baseMore === w) return prev;
                  return {
                    key: measureKey,
                    widths: baseWidths,
                    moreWidth: w,
                  };
                });
              }
            }}
          >
            <Text style={chipIconStyle}>{moreIcon}</Text>
            <Text
              style={moreTextStyle}
              numberOfLines={1}
              maxFontSizeMultiplier={maxFontSizeMultiplier}
            >
              {measureMoreLabel}
            </Text>
          </View>
        </View>
      </View>

      {renderHeader?.({
        hasMore,
        totalCount: categories.length,
        displayedCount: displayed.length,
      })}

      <View
        style={gridStyle}
        onLayout={e => {
          const w = Math.floor(e.nativeEvent.layout.width);
          if (w > 0) {
            setGridWidth(prev => (Math.abs(prev - w) >= 1 ? w : prev));
          }
        }}
      >
        {displayed.map(cat => {
          const isSelected = selectedCategoryId === cat.id;
          return (
            <TouchableOpacity
              key={cat.id}
              disabled={disabled}
              style={[
                chipStyle,
                isSelected && getSelectedChipStyle?.(cat),
                disabled && !isSelected && readOnlyUnselectedChipStyle,
              ]}
              onPress={() => onSelectCategory(cat.id)}
              activeOpacity={0.7}
            >
              <Text style={chipIconStyle}>{getCategoryIcon(cat.icon)}</Text>
              <Text
                style={[
                  chipTextStyle,
                  isSelected && getSelectedChipTextStyle?.(cat),
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={maxFontSizeMultiplier}
              >
                {cat.name}
              </Text>
            </TouchableOpacity>
          );
        })}
        {hasMore && showMoreButton && (
          <TouchableOpacity
            style={[chipStyle, moreChipStyle]}
            onPress={onPressMore}
            activeOpacity={0.7}
          >
            <Text style={chipIconStyle}>{moreIcon}</Text>
            <Text
              style={moreTextStyle}
              numberOfLines={1}
              maxFontSizeMultiplier={maxFontSizeMultiplier}
            >
              {moreLabel}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};
