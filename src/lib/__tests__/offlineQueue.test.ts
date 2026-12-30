/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  cancelOfflineMutationByTxId,
  dequeueOfflineMutation,
  enqueueOfflineMutation,
  getOfflineQueue,
  isTransactionExplicitlyDeleted,
  resetOfflineQueueMemoryCache,
} from '../offlineQueue';
import { resetToOfficialSupabaseEndpoint } from '../supabase';

const fs = require('fs') as any;
const path = require('path') as any;
declare const __dirname: string;

describe('offlineQueue 離線佇列與防誤刪回歸防護測試', () => {
  let memoryStore: Map<string, string>;

  beforeEach(async () => {
    memoryStore = new Map<string, string>();
    (AsyncStorage.getItem as jest.Mock).mockImplementation((key: string) =>
      Promise.resolve(memoryStore.has(key) ? memoryStore.get(key)! : null)
    );
    (AsyncStorage.setItem as jest.Mock).mockImplementation((key: string, value: string) => {
      memoryStore.set(key, value);
      return Promise.resolve();
    });
    (AsyncStorage.removeItem as jest.Mock).mockImplementation((key: string) => {
      memoryStore.delete(key);
      return Promise.resolve();
    });
    await resetToOfficialSupabaseEndpoint();
    await resetOfflineQueueMemoryCache();
  });

  afterEach(async () => {
    await resetToOfficialSupabaseEndpoint();
    await resetOfflineQueueMemoryCache();
    jest.restoreAllMocks();
  });

  describe('1. isTransactionExplicitlyDeleted 明確刪除判定', () => {
    it('交易不在記憶體刪除集合與持久化刪除名單時，即使尚未載入也必須回傳 false', () => {
      expect(isTransactionExplicitlyDeleted('tx-new-offline-1')).toBe(false);
      expect(isTransactionExplicitlyDeleted('tx-new-offline-1', new Set(['other-tx']), ['["tx-old-deleted"]'])).toBe(
        false
      );
      expect(isTransactionExplicitlyDeleted('tx-new-offline-1', new Set(), [['tx-old-1', 'tx-old-2']])).toBe(false);
      expect(isTransactionExplicitlyDeleted('')).toBe(false);
    });

    it('明確在記憶體 Set 中時回傳 true', () => {
      expect(isTransactionExplicitlyDeleted('tx-del-mem', new Set(['tx-del-mem']))).toBe(true);
    });

    it('明確在持久化 JSON 字串或字串陣列中時回傳 true', () => {
      expect(isTransactionExplicitlyDeleted('tx-del-json', new Set(), [null, JSON.stringify(['tx-a', 'tx-del-json'])])).toBe(
        true
      );
      expect(isTransactionExplicitlyDeleted('tx-del-arr', new Set(), [undefined, ['tx-del-arr']])).toBe(true);
    });

    it('遇到非法 JSON、空字串、null 或 undefined 不拋錯且回傳 false', () => {
      expect(() =>
        isTransactionExplicitlyDeleted('tx-safe', null, ['{bad json', '', null, undefined, '123', '{}'])
      ).not.toThrow();
      expect(isTransactionExplicitlyDeleted('tx-safe', null, ['{bad json', '', null, undefined, '123', '{}'])).toBe(false);
    });
  });

  describe('2. offlineQueue 核心佇列操作', () => {
    it('enqueueOfflineMutation 排入 insert_transaction 後可讀出且同交易 ID 會合併不重複', async () => {
      await enqueueOfflineMutation({
        type: 'insert_transaction',
        ledgerId: 'ledger-1',
        payload: { tx: { id: 'tx-100', amount: 180, merchant: '湯包' } },
      });
      await enqueueOfflineMutation({
        type: 'insert_transaction',
        ledgerId: 'ledger-1',
        payload: { tx: { id: 'tx-100', amount: 220, merchant: '御冠園湯包' } },
      });

      const queue = await getOfflineQueue();
      expect(queue).toHaveLength(1);
      expect(queue[0].payload.tx.id).toBe('tx-100');
      expect(queue[0].payload.tx.amount).toBe(220);
      expect(queue[0].payload.tx.merchant).toBe('御冠園湯包');
    });

    it('cancelOfflineMutationByTxId 可在使用者真實刪除時撤回待補傳項目', async () => {
      await enqueueOfflineMutation({
        type: 'insert_transaction',
        ledgerId: 'ledger-1',
        payload: { tx: { id: 'tx-200', amount: 99 } },
      });
      await enqueueOfflineMutation({
        type: 'insert_transaction',
        ledgerId: 'ledger-1',
        payload: { tx: { id: 'tx-201', amount: 120 } },
      });

      const removed = await cancelOfflineMutationByTxId('tx-200');
      expect(removed).toBe(1);

      const remaining = await getOfflineQueue();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].payload.tx.id).toBe('tx-201');
    });

    it('dequeueOfflineMutation 成功補傳後能確實移除該項目', async () => {
      const entry = await enqueueOfflineMutation({
        id: 'mut-sync-ok',
        type: 'insert_transaction',
        ledgerId: 'ledger-1',
        payload: { tx: { id: 'tx-300', amount: 500 } },
      });

      await dequeueOfflineMutation(entry.id);
      const remaining = await getOfflineQueue();
      expect(remaining).toHaveLength(0);
    });
  });

  describe('3. LedgerContext.tsx 離線防自毀回歸防護檢查', () => {
    const source: string = [
      '../../context/LedgerContext.tsx',
      '../../hooks/useLedgerOfflineSync.ts',
    ]
      .map((rel) => fs.readFileSync(path.resolve(__dirname, rel), 'utf-8'))
      .join('\n');

    it('isTransactionDeletedForLedger 不得以畫面清單缺席推測交易已刪除', () => {
      const start = source.indexOf('const isTransactionDeletedForLedger =');
      expect(start).toBeGreaterThan(-1);
      const block = source.slice(start, start + 1200);
      const end = block.indexOf('};');
      const fnBody = end > -1 ? block.slice(0, end + 2) : block;

      expect(fnBody).toContain('isTransactionExplicitlyDeleted');
      expect(fnBody).not.toContain('!transactions.some');
      expect(fnBody).not.toContain('!memList.some');
      expect(fnBody).not.toContain('!parsed.some');
    });

    it('processOfflineQueue 的 insert_transaction 略過區塊不得寫入 deleted_transactions 或刪除雲端交易', () => {
      const start = source.indexOf("if (item.type === 'insert_transaction')");
      expect(start).toBeGreaterThan(-1);
      const nextBranch = source.indexOf("} else if (item.type === 'update_transaction')", start);
      expect(nextBranch).toBeGreaterThan(start);
      const insertBlock = source.slice(start, nextBranch);

      const skippedStart = insertBlock.indexOf('if (isDeletedLocally)');
      expect(skippedStart).toBeGreaterThan(-1);
      const skippedBlock = insertBlock.slice(skippedStart, skippedStart + 500);
      const skippedEnd = skippedBlock.indexOf('continue;');
      const skippedBody = skippedEnd > -1 ? skippedBlock.slice(0, skippedEnd + 9) : skippedBlock;

      expect(skippedBody).toContain('dequeueOfflineMutation(item.id)');
      expect(skippedBody).not.toContain("deleted_transactions').insert");
      expect(skippedBody).not.toContain(".delete(");
    });

    it('AppState 回到前景時應呼叫 refreshLedgerRef.current() 而非過期閉包 refreshLedger()', () => {
      const start = source.indexOf("AppState.addEventListener('change'");
      expect(start).toBeGreaterThan(-1);
      const end = source.indexOf('return () => {', start);
      expect(end).toBeGreaterThan(start);
      const listenerBlock = source.slice(start, end);

      expect(listenerBlock).toContain('refreshLedgerRef.current()');
      expect(listenerBlock).not.toMatch(/\brefreshLedger\s*\(/);
      expect(listenerBlock).toContain('initLedgerRef.current()');
      expect(listenerBlock).not.toMatch(/\binitLedger\s*\(/);
    });
  });
});
