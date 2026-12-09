import {
  upsertAndSortTransactionsByDate,
  formatCrossDayToastDateTag,
  shouldSuppressMemoUpdateToast,
} from '../ledgerUtils';

describe('Realtime 同步排序與跨日通知標籤測試 (ledgerUtils)', () => {
  describe('upsertAndSortTransactionsByDate', () => {
    it('insert 補記過去日期交易時應依 transacted_at 降冪排入正確順位，且重複 ID 不重複插入', () => {
      const existing = [
        { id: 'tx-1209', transacted_at: '2026-12-09T09:00:00.000Z' },
        { id: 'tx-1205', transacted_at: '2026-12-05T09:00:00.000Z' },
      ];
      const backdated = { id: 'tx-1206', transacted_at: '2026-12-06T11:47:32.332Z' };

      const inserted = upsertAndSortTransactionsByDate(existing, backdated, 'insert');
      expect(inserted.map((t) => t.id)).toEqual(['tx-1209', 'tx-1206', 'tx-1205']);

      const duplicate = upsertAndSortTransactionsByDate(inserted, backdated, 'insert');
      expect(duplicate).toBe(inserted);
      expect(duplicate).toHaveLength(3);
    });

    it('update 變更 transacted_at 後應立即重排順位', () => {
      const existing = [
        { id: 'tx-a', transacted_at: '2026-12-06T11:48:00.000Z' },
        { id: 'tx-b', transacted_at: '2026-12-06T11:47:32.000Z' },
        { id: 'tx-c', transacted_at: '2026-12-06T10:00:00.000Z' },
      ];

      const movedEarlier = { id: 'tx-b', transacted_at: '2026-12-06T00:00:00.000Z' };
      const afterMove = upsertAndSortTransactionsByDate(existing, movedEarlier, 'update');
      expect(afterMove.map((t) => t.id)).toEqual(['tx-a', 'tx-c', 'tx-b']);
    });

    it('update 收到本機尚未存在的紀錄時，應補入並依時間正確排序', () => {
      const existing = [
        { id: 'tx-1209', transacted_at: '2026-12-09T09:00:00.000Z' },
        { id: 'tx-1205', transacted_at: '2026-12-05T09:00:00.000Z' },
      ];
      const missingUpdated = { id: 'tx-1207', transacted_at: '2026-12-07T12:00:00.000Z' };

      const result = upsertAndSortTransactionsByDate(existing, missingUpdated, 'update');
      expect(result.map((t) => t.id)).toEqual(['tx-1209', 'tx-1207', 'tx-1205']);
    });
  });

  describe('formatCrossDayToastDateTag', () => {
    it('同一天應回傳空字串，同年不同天應回傳 M/D，跨年應回傳 YYYY/M/D', () => {
      const now = new Date(2026, 11, 9, 12, 0, 0);
      const sameDay = new Date(2026, 11, 9, 8, 30, 0).toISOString();
      const dec6 = new Date(2026, 11, 6, 19, 47, 32).toISOString();
      const lastYear = new Date(2025, 11, 25, 10, 0, 0).toISOString();

      expect(formatCrossDayToastDateTag(sameDay, now)).toBe('');
      expect(formatCrossDayToastDateTag(dec6, now)).toBe('12/6');
      expect(formatCrossDayToastDateTag(lastYear, now)).toBe('2025/12/25');
      expect(formatCrossDayToastDateTag(undefined, now)).toBe('');
      expect(formatCrossDayToastDateTag('invalid', now)).toBe('');
    });
  });

  describe('shouldSuppressMemoUpdateToast', () => {
    const baseNote = '[🛒 採買清單]\n- [ ] 全脂鮮奶\n- [x] 土司';
    const checkedMilkNote = '[🛒 採買清單]\n- [x] 全脂鮮奶\n- [x] 土司';
    const uncheckedToastNote = '[🛒 採買清單]\n- [ ] 全脂鮮奶\n- [ ] 土司';
    const editedTextNote = '[🛒 採買清單]\n- [ ] 全脂鮮奶兩瓶\n- [x] 土司';

    it('isChecklistToggleFresh 為 true 時無論 prevNote 是否存在皆應靜默', () => {
      expect(
        shouldSuppressMemoUpdateToast({
          prevNote: undefined,
          nextNote: checkedMilkNote,
          isChecklistToggleFresh: true,
        })
      ).toBe(true);
    });

    it('純打勾或取消打勾子項目應回傳 true（靜默不彈泡泡）', () => {
      expect(
        shouldSuppressMemoUpdateToast({
          prevNote: baseNote,
          nextNote: checkedMilkNote,
        })
      ).toBe(true);
      expect(
        shouldSuppressMemoUpdateToast({
          prevNote: baseNote,
          nextNote: uncheckedToastNote,
        })
      ).toBe(true);
    });

    it('Broadcast 搶先套用新 note 導致 prevNote === nextNote 時，應依 preBroadcastSnapshot 準確判斷', () => {
      const now = 1_700_000_010_000;

      // 情境 1：一般文字修改（Broadcast 先更新畫面為 editedTextNote，DB 事件稍後到達）-> 不可靜默，正常顯示新內容泡泡
      expect(
        shouldSuppressMemoUpdateToast({
          prevNote: editedTextNote,
          nextNote: editedTextNote,
          preBroadcastSnapshot: {
            prevNote: baseNote,
            appliedNote: editedTextNote,
            timestamp: now - 500,
          },
          now,
        })
      ).toBe(false);

      // 情境 2：純打勾（Broadcast 先更新畫面為 checkedMilkNote，DB 事件稍後到達）-> 靜默不彈泡泡
      expect(
        shouldSuppressMemoUpdateToast({
          prevNote: checkedMilkNote,
          nextNote: checkedMilkNote,
          preBroadcastSnapshot: {
            prevNote: baseNote,
            appliedNote: checkedMilkNote,
            timestamp: now - 500,
          },
          now,
        })
      ).toBe(true);
    });

    it('preBroadcastSnapshot 超過 15 秒或 appliedNote 不匹配時應忽略快照並回退 prevNote 比對', () => {
      const now = 1_700_000_020_000;

      expect(
        shouldSuppressMemoUpdateToast({
          prevNote: baseNote,
          nextNote: editedTextNote,
          preBroadcastSnapshot: {
            prevNote: checkedMilkNote,
            appliedNote: editedTextNote,
            timestamp: now - 16000,
          },
          now,
        })
      ).toBe(false);

      expect(
        shouldSuppressMemoUpdateToast({
          prevNote: baseNote,
          nextNote: editedTextNote,
          preBroadcastSnapshot: {
            prevNote: baseNote,
            appliedNote: checkedMilkNote,
            timestamp: now - 500,
          },
          now,
        })
      ).toBe(false);
    });
  });
});
