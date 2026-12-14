import { countTransactionsForLedger, mergeLedgerTxCounts } from '../ledgerUtils';

describe('切換帳本交易筆數隔離與合併 (ledgerSwitchCounts)', () => {
  const ADARIAN_LEDGER_ID = 'ledger-adarian-history';
  const TEST_LEDGER_ID = 'ledger-test-fries';
  const DEMO_LEDGER_ID = 'demo-sweethome-0001';

  test('countTransactionsForLedger 僅採計屬於指定 ledger_id 的交易，徹底隔絕舊帳本殘留', () => {
    const staleAdarianTxs = Array.from({ length: 25980 }, (_, idx) => ({
      id: `tx-${idx}`,
      ledger_id: ADARIAN_LEDGER_ID,
    }));

    expect(countTransactionsForLedger(staleAdarianTxs, TEST_LEDGER_ID)).toBe(0);
    expect(countTransactionsForLedger(staleAdarianTxs, ADARIAN_LEDGER_ID)).toBe(25980);

    const mixedTxs: Array<{ id: string; ledger_id?: string | null } | null | undefined> = [
      ...staleAdarianTxs.slice(0, 10),
      { id: 'test-1', ledger_id: TEST_LEDGER_ID },
      { id: 'test-2', ledger_id: TEST_LEDGER_ID },
      null,
      undefined,
      { id: 'orphan' },
    ];
    expect(countTransactionsForLedger(mixedTxs, TEST_LEDGER_ID)).toBe(2);
    expect(countTransactionsForLedger(mixedTxs, null)).toBe(0);
    expect(countTransactionsForLedger(null, TEST_LEDGER_ID)).toBe(0);
  });

  test('從 Adarian 歷史帳本切回測試帳本時，雲端精確統計可覆寫先前誤鎖的 25980 筆', () => {
    const prevCounts = {
      [ADARIAN_LEDGER_ID]: 25980,
      [TEST_LEDGER_ID]: 25980,
    };

    const merged = mergeLedgerTxCounts({
      prevCounts,
      nextCounts: {
        [ADARIAN_LEDGER_ID]: 25980,
        [TEST_LEDGER_ID]: 6,
      },
      source: 'cloud',
      currentLedgerId: TEST_LEDGER_ID,
      currentLedgerMemoryCount: 6,
    });

    expect(merged[TEST_LEDGER_ID]).toBe(6);
    expect(merged[ADARIAN_LEDGER_ID]).toBe(25980);
  });

  test('刪除交易後，雲端權威計數可正確向下修正筆數（不再只升不降）', () => {
    const merged = mergeLedgerTxCounts({
      prevCounts: { [TEST_LEDGER_ID]: 6 },
      nextCounts: { [TEST_LEDGER_ID]: 4 },
      source: 'cloud',
      currentLedgerId: TEST_LEDGER_ID,
      currentLedgerMemoryCount: 4,
    });

    expect(merged[TEST_LEDGER_ID]).toBe(4);
  });

  test('剛切入海量帳本且記憶體僅載完首頁 1000 筆時，維持雲端真實總筆數 25980', () => {
    const merged = mergeLedgerTxCounts({
      prevCounts: { [ADARIAN_LEDGER_ID]: 1000 },
      nextCounts: { [ADARIAN_LEDGER_ID]: 25980 },
      source: 'cloud',
      currentLedgerId: ADARIAN_LEDGER_ID,
      currentLedgerMemoryCount: 1000,
    });

    expect(merged[ADARIAN_LEDGER_ID]).toBe(25980);
  });

  test('當前帳本有離線新增尚未上雲之同帳本交易時，保留較大的記憶體筆數', () => {
    const merged = mergeLedgerTxCounts({
      prevCounts: { [TEST_LEDGER_ID]: 6 },
      nextCounts: { [TEST_LEDGER_ID]: 6 },
      source: 'cloud',
      currentLedgerId: TEST_LEDGER_ID,
      currentLedgerMemoryCount: 7,
    });

    expect(merged[TEST_LEDGER_ID]).toBe(7);
  });

  test('雲端結果未涵蓋的示範帳本或查詢缺漏帳本，保留既有快取筆數不歸零', () => {
    const merged = mergeLedgerTxCounts({
      prevCounts: {
        [DEMO_LEDGER_ID]: 38,
        [ADARIAN_LEDGER_ID]: 25980,
      },
      nextCounts: {
        [TEST_LEDGER_ID]: 6,
      },
      source: 'cloud',
      currentLedgerId: TEST_LEDGER_ID,
      currentLedgerMemoryCount: 6,
    });

    expect(merged[DEMO_LEDGER_ID]).toBe(38);
    expect(merged[ADARIAN_LEDGER_ID]).toBe(25980);
    expect(merged[TEST_LEDGER_ID]).toBe(6);
  });

  test('本機 1000 筆快取預覽不會覆寫已知的雲端 25980 筆計數', () => {
    const merged = mergeLedgerTxCounts({
      prevCounts: {
        [ADARIAN_LEDGER_ID]: 25980,
      },
      nextCounts: {
        [ADARIAN_LEDGER_ID]: 1000,
        [TEST_LEDGER_ID]: 6,
      },
      source: 'cache',
    });

    expect(merged[ADARIAN_LEDGER_ID]).toBe(25980);
    expect(merged[TEST_LEDGER_ID]).toBe(6);
  });
});
