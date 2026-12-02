import { useEffect, useMemo, useState } from 'react';
import { AppState, Platform } from 'react-native';
import {
  buildRelativeDateAnchors,
  formatLocalYmd,
  RelativeDateAnchors,
} from '../lib/dateAnchors';

/**
 * 提供即時跟隨本地日曆日變化的相對日期基準（今天／明天／昨天／前天）
 * - 每次渲染直接讀取當下 YYYY-MM-DD，確保開啟常駐彈窗的第一幀就是正確日期。
 * - 監聽 AppState（原生前景回復）與 document visibilitychange（Web 切回分頁），
 *   即使彈窗正開著跨越午夜，切回畫面也能觸發重繪同步。
 */
export function useDateAnchors(): RelativeDateAnchors {
  const liveTodayYmd = formatLocalYmd(new Date());
  const [syncedYmd, setSyncedYmd] = useState<string>(liveTodayYmd);

  useEffect(() => {
    const syncToday = () => {
      const latest = formatLocalYmd(new Date());
      setSyncedYmd(prev => (prev === latest ? prev : latest));
    };

    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        syncToday();
      }
    });

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncToday();
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      subscription.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, []);

  const activeYmd = liveTodayYmd || syncedYmd;

  return useMemo(() => buildRelativeDateAnchors(activeYmd), [activeYmd]);
}
