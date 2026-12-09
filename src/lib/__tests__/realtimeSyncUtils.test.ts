import {
  upsertAndSortTransactionsByDate,
  formatCrossDayToastDateTag,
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
});
