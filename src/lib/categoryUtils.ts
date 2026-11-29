import { Category } from '../types/database';
import { DEFAULT_CATEGORIES, KNOWN_CATEGORY_UUIDS } from '../constants/ledgerDefaults';

type CategoryWithMeta = Category & { created_at?: string };

/**
 * 產生分類去重用的正規化鍵值（以收支類型與去除首尾空白的名稱組成）
 */
export const normalizeCategoryKey = (type?: string | null, name?: string | null): string => {
  const normalizedType = type === 'income' ? 'income' : 'expense';
  const normalizedName = (name || '').trim();
  return `${normalizedType}::${normalizedName}`;
};

const isDefaultPlaceholderId = (id?: string | null): boolean =>
  Boolean(id && id.startsWith('30000000'));

const parseTimestamp = (value?: string | null): number | null => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * 比較兩筆同 key 分類的保留優先權，回傳 < 0 代表 a 優先保留
 */
const compareCategoryPriority = (
  a: { item: CategoryWithMeta; index: number },
  b: { item: CategoryWithMeta; index: number },
  ledgerId?: string | null
): number => {
  if (ledgerId) {
    const aBelongs = a.item.ledger_id === ledgerId ? 0 : 1;
    const bBelongs = b.item.ledger_id === ledgerId ? 0 : 1;
    if (aBelongs !== bBelongs) return aBelongs - bBelongs;
  }

  const aPlaceholder = isDefaultPlaceholderId(a.item.id) ? 1 : 0;
  const bPlaceholder = isDefaultPlaceholderId(b.item.id) ? 1 : 0;
  if (aPlaceholder !== bPlaceholder) return aPlaceholder - bPlaceholder;

  const aTime = parseTimestamp(a.item.created_at);
  const bTime = parseTimestamp(b.item.created_at);
  if (aTime !== null && bTime !== null && aTime !== bTime) {
    return aTime - bTime;
  }
  if (aTime !== null && bTime === null) return -1;
  if (aTime === null && bTime !== null) return 1;

  return a.index - b.index;
};

export interface DeduplicateCategoriesResult {
  categories: Category[];
  aliasMap: Record<string, string>;
}

/**
 * 針對分類清單依 (type, name) 進行去重並建立舊/重複 ID 對應至主分類 ID 的別名映射表。
 * 若帳本已有專屬分類，會自動排除混撈的全域分類 (ledger_id IS NULL) 並映射其 ID。
 */
export const deduplicateCategories = (
  rows: Category[],
  ledgerId?: string | null
): DeduplicateCategoriesResult => {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { categories: [], aliasMap: {} };
  }

  const validRows = rows
    .filter((c): c is CategoryWithMeta => Boolean(c && c.id && c.name && c.name.trim()))
    .map((item, index) => ({ item, index }));

  if (validRows.length === 0) {
    return { categories: [], aliasMap: {} };
  }

  const hasLedgerSpecific = Boolean(
    ledgerId && validRows.some(({ item }) => item.ledger_id === ledgerId)
  );

  // 若已有該帳本專屬分類，將全域預設分類 (ledger_id IS NULL) 歸為次要備援，不直接顯示於主清單
  const primaryEntries = hasLedgerSpecific
    ? validRows.filter(({ item }) => item.ledger_id != null)
    : validRows;
  const secondaryGlobalEntries = hasLedgerSpecific
    ? validRows.filter(({ item }) => item.ledger_id == null)
    : [];

  type CategoryEntry = { item: CategoryWithMeta; index: number };
  const grouped = new Map<string, CategoryEntry[]>();
  for (const entry of primaryEntries) {
    const key = normalizeCategoryKey(entry.item.type, entry.item.name);
    const list = grouped.get(key);
    if (list) {
      list.push(entry);
    } else {
      grouped.set(key, [entry]);
    }
  }

  const aliasMap: Record<string, string> = {};
  const canonicalEntries: CategoryEntry[] = [];
  const keyToCanonicalId = new Map<string, string>();

  for (const [key, entries] of grouped.entries()) {
    const sorted = [...entries].sort((a, b) => compareCategoryPriority(a, b, ledgerId));
    const canonical = sorted[0];
    canonicalEntries.push(canonical);
    keyToCanonicalId.set(key, canonical.item.id);

    for (let i = 1; i < sorted.length; i++) {
      const dupId = sorted[i].item.id;
      if (dupId && dupId !== canonical.item.id) {
        aliasMap[dupId] = canonical.item.id;
      }
    }
  }

  // 將被過濾掉的全域分類 ID 對應到同帳本同名同類型的主分類 ID
  for (const entry of secondaryGlobalEntries) {
    const key = normalizeCategoryKey(entry.item.type, entry.item.name);
    const canonicalId = keyToCanonicalId.get(key);
    if (canonicalId && entry.item.id !== canonicalId) {
      aliasMap[entry.item.id] = canonicalId;
    }
  }

  canonicalEntries.sort((a, b) => {
    const orderDiff = (a.item.sort_order ?? 999) - (b.item.sort_order ?? 999);
    return orderDiff !== 0 ? orderDiff : a.index - b.index;
  });

  return {
    categories: canonicalEntries.map(({ item }) => item),
    aliasMap,
  };
};

/**
 * 依據分類 ID（支援已被合併去重的別名 ID）安全解析對應分類，確保歷史明細與報表不遺失分類資訊
 */
export const resolveCategoryById = (
  categoryId: string | undefined,
  categories: Category[],
  aliasMap: Record<string, string>,
  fallbackCategory?: Category
): Category => {
  if (!categoryId) {
    return fallbackCategory || categories[0] || DEFAULT_CATEGORIES[0];
  }

  const mappedId = aliasMap[categoryId] || categoryId;
  const fromMappedState = categories.find(c => c.id === mappedId);
  if (fromMappedState) return fromMappedState;

  if (mappedId !== categoryId) {
    const fromDirectState = categories.find(c => c.id === categoryId);
    if (fromDirectState) return fromDirectState;
  }

  if (fallbackCategory) return fallbackCategory;

  const fromDefault =
    DEFAULT_CATEGORIES.find(c => c.id === mappedId) ||
    DEFAULT_CATEGORIES.find(c => c.id === categoryId);
  if (fromDefault) return fromDefault;

  const fromKnown = KNOWN_CATEGORY_UUIDS[mappedId] || KNOWN_CATEGORY_UUIDS[categoryId];
  if (fromKnown) {
    return {
      id: categoryId,
      name: fromKnown.name || '生活雜支',
      icon: fromKnown.icon || '📦',
      color: fromKnown.color || '#6B7280',
      type: (fromKnown.type as Category['type']) || 'expense',
      sort_order: 999,
    };
  }

  return {
    id: categoryId,
    name: '生活雜支',
    icon: '📦',
    color: '#6B7280',
    type: 'expense',
    sort_order: 999,
  };
};
