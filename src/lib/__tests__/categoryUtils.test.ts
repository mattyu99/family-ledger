import { Category } from '../../types/database';
import { DEFAULT_CATEGORIES } from '../../constants/ledgerDefaults';
import {
  deduplicateCategories,
  normalizeCategoryKey,
  resolveCategoryById,
} from '../categoryUtils';

type CategoryRow = Category & { created_at?: string };

describe('categoryUtils', () => {
  describe('normalizeCategoryKey', () => {
    it('應依收支類型與去空白名稱產生唯一鍵值', () => {
      expect(normalizeCategoryKey('expense', ' 餐飲伙食 ')).toBe('expense::餐飲伙食');
      expect(normalizeCategoryKey('income', '零用錢')).toBe('income::零用錢');
      expect(normalizeCategoryKey(undefined, '雜支')).toBe('expense::雜支');
    });
  });

  describe('deduplicateCategories', () => {
    const ledgerId = 'ab10fe7e-d0d8-4bc9-b338-24620d26d924';

    it('同帳本有兩套同名分類時，應保留較早建立的分類並建立完整的 aliasMap', () => {
      const oldSet: CategoryRow[] = DEFAULT_CATEGORIES.map((c, idx) => ({
        ...c,
        id: `old-uuid-${idx + 1}`,
        ledger_id: ledgerId,
        created_at: '2026-10-02T10:38:14.698304+00:00',
      }));
      const dupSet: CategoryRow[] = DEFAULT_CATEGORIES.map((c, idx) => ({
        ...c,
        id: `dup-uuid-${idx + 1}`,
        ledger_id: ledgerId,
        created_at: '2026-11-29T04:36:51.113851+00:00',
      }));

      // 故意把較晚建立的放在前面測試優先序判斷
      const result = deduplicateCategories([...dupSet, ...oldSet], ledgerId);

      expect(result.categories).toHaveLength(DEFAULT_CATEGORIES.length);
      expect(result.categories.every(c => c.id.startsWith('old-uuid-'))).toBe(true);
      DEFAULT_CATEGORIES.forEach((_, idx) => {
        expect(result.aliasMap[`dup-uuid-${idx + 1}`]).toBe(`old-uuid-${idx + 1}`);
      });
    });

    it('同時存在本帳本專屬分類與 ledger_id=null 全域分類時，應僅保留本帳本專屬分類並映射全域 ID', () => {
      const ledgerCats: CategoryRow[] = [
        {
          id: 'ledger-food-id',
          ledger_id: ledgerId,
          name: '餐飲伙食',
          icon: '🍲',
          color: '#EF4444',
          type: 'expense',
          sort_order: 1,
          created_at: '2026-10-02T10:38:14Z',
        },
        {
          id: 'ledger-salary-id',
          ledger_id: ledgerId,
          name: '薪資收入',
          icon: '💰',
          color: '#059669',
          type: 'income',
          sort_order: 2,
          created_at: '2026-10-02T10:38:14Z',
        },
      ];
      const globalCats: CategoryRow[] = [
        {
          id: 'global-food-id',
          ledger_id: undefined,
          name: '餐飲伙食',
          icon: '🍲',
          color: '#EF4444',
          type: 'expense',
          sort_order: 1,
          created_at: '2026-09-01T00:00:00Z',
        },
        {
          id: 'global-extra-id',
          ledger_id: null as any,
          name: '未使用的全域分類',
          icon: '📌',
          color: '#6B7280',
          type: 'expense',
          sort_order: 99,
          created_at: '2026-09-01T00:00:00Z',
        },
      ];

      const result = deduplicateCategories([...globalCats, ...ledgerCats], ledgerId);

      expect(result.categories.map(c => c.id)).toEqual(['ledger-food-id', 'ledger-salary-id']);
      expect(result.aliasMap['global-food-id']).toBe('ledger-food-id');
      expect(result.aliasMap['global-extra-id']).toBeUndefined();
    });

    it('相同名稱但不同收支類型 (expense vs income) 不可誤合併', () => {
      const rows: CategoryRow[] = [
        {
          id: 'exp-allowance',
          ledger_id: ledgerId,
          name: '零用錢',
          icon: '💸',
          color: '#EF4444',
          type: 'expense',
          sort_order: 1,
          created_at: '2026-10-02T00:00:00Z',
        },
        {
          id: 'inc-allowance',
          ledger_id: ledgerId,
          name: '零用錢',
          icon: '💵',
          color: '#10B981',
          type: 'income',
          sort_order: 2,
          created_at: '2026-10-02T00:00:00Z',
        },
      ];

      const result = deduplicateCategories(rows, ledgerId);

      expect(result.categories).toHaveLength(2);
      expect(result.categories.map(c => c.id)).toEqual(['exp-allowance', 'inc-allowance']);
      expect(result.aliasMap).toEqual({});
    });

    it('帳本尚無專屬分類時，應正常回退顯示全域分類並於同名時去重', () => {
      const rows: CategoryRow[] = [
        {
          id: '30000000-0000-4000-8000-000000000001',
          ledger_id: undefined,
          name: '餐飲伙食',
          icon: '🍲',
          color: '#EF4444',
          type: 'expense',
          sort_order: 1,
        },
        {
          id: 'real-global-food-id',
          ledger_id: undefined,
          name: '餐飲伙食',
          icon: '🍲',
          color: '#EF4444',
          type: 'expense',
          sort_order: 1,
          created_at: '2026-10-01T00:00:00Z',
        },
      ];

      const result = deduplicateCategories(rows, ledgerId);

      expect(result.categories).toHaveLength(1);
      expect(result.categories[0].id).toBe('real-global-food-id');
      expect(result.aliasMap['30000000-0000-4000-8000-000000000001']).toBe('real-global-food-id');
    });
  });

  describe('resolveCategoryById', () => {
    it('查詢已被合併的重複分類 ID 時應透過 aliasMap 回傳主分類', () => {
      const canonical: Category = {
        id: '5e3edd91-e122-499d-a0fb-6715558dc6d1',
        ledger_id: 'ab10fe7e-d0d8-4bc9-b338-24620d26d924',
        name: '衣飾美容',
        icon: '👕',
        color: '#8B5CF6',
        type: 'expense',
        sort_order: 10,
      };
      const dupId = 'd88fa56d-7bd2-4102-a72d-8e9f00f9cc55';
      const aliasMap = { [dupId]: canonical.id };

      const resolved = resolveCategoryById(dupId, [canonical], aliasMap);
      expect(resolved).toEqual(canonical);
    });
  });
});
