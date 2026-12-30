import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  shouldExcludeFromDemoAnalytics,
  INTERNAL_EXCLUDE_EMAIL_HASHES,
  INTERNAL_EXCLUDE_LEDGER_HASHES,
  isExcludedInternalEmail,
  isExcludedInternalLedgerId,
} from '../demoAnalytics';

describe('demoAnalytics 試玩過濾與統計模組測試（去識別化雜湊版）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('排除白名單皆採 64 碼 SHA-256 hex 雜湊且非空', () => {
    expect(INTERNAL_EXCLUDE_EMAIL_HASHES.length).toBeGreaterThanOrEqual(2);
    expect(INTERNAL_EXCLUDE_LEDGER_HASHES.length).toBeGreaterThanOrEqual(1);
    INTERNAL_EXCLUDE_EMAIL_HASHES.forEach((h) => expect(h).toMatch(/^[0-9a-f]{64}$/));
    INTERNAL_EXCLUDE_LEDGER_HASHES.forEach((h) => expect(h).toMatch(/^[0-9a-f]{64}$/));
  });

  test('示範虛擬信箱應被自動排除', async () => {
    expect(isExcludedInternalEmail('智爸@family.local')).toBe(true);
    const isExcluded = await shouldExcludeFromDemoAnalytics({
      authEmail: '智爸@family.local',
    });
    expect(isExcluded).toBe(true);
  });

  test('外部陌生信箱與隨機帳本 ID 不被雜湊白名單誤排', () => {
    expect(isExcludedInternalEmail('visitor123@example.com')).toBe(false);
    expect(isExcludedInternalLedgerId('some-random-ledger-id')).toBe(false);
  });

  test('參數傳入 inAdminMode: true 應被自動排除', async () => {
    const isExcluded = await shouldExcludeFromDemoAnalytics({
      inAdminMode: true,
    });
    expect(isExcluded).toBe(true);
  });

  test('AsyncStorage 記錄管理員模式應被自動排除', async () => {
    (AsyncStorage.getItem as jest.Mock).mockImplementation((key: string) => {
      if (key === '@family_ledger_admin_mode') return Promise.resolve('true');
      return Promise.resolve(null);
    });
    const isExcluded = await shouldExcludeFromDemoAnalytics({});
    expect(isExcluded).toBe(true);
  });

  test('全新外部陌生訪客且無任何排除條件時正常判定', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    const isExcluded = await shouldExcludeFromDemoAnalytics({
      authEmail: 'visitor123@example.com',
      currentLedgerId: 'some-random-ledger-id',
      inAdminMode: false,
    });
    expect(isExcluded).toBe(false);
  });
});
