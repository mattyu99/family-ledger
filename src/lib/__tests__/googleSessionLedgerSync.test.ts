import {
  isUnverifiedSessionRpcResult,
  mergeLedgerListSafely,
  resolveMemberMatchEmail,
} from '../ledgerUtils';
import { SWEETHOME_LEDGER } from '../../constants/sweethomeDemo';
import { DEFAULT_LEDGER } from '../../constants/ledgerDefaults';
import { Ledger } from '../../types/database';

const makeLedger = (id: string, name: string, extra?: Partial<Ledger>): Ledger => ({
  id,
  name,
  currency: 'TWD',
  created_by: '9a24be3d-5d15-41bf-b672-e8db6d43b651',
  created_at: '2026-10-01T00:00:00.000Z',
  ...extra,
});

describe('isUnverifiedSessionRpcResult', () => {
  test('辨識 unverified_session、unauthorized 與 email_mismatch 為驗證失敗', () => {
    expect(isUnverifiedSessionRpcResult({ success: false, error: 'unverified_session' })).toBe(true);
    expect(isUnverifiedSessionRpcResult({ success: false, error: 'unauthorized' })).toBe(true);
    expect(isUnverifiedSessionRpcResult({ success: false, error: 'email_mismatch' })).toBe(true);
  });

  test('對成功結果、空值或一般錯誤回傳 false', () => {
    expect(isUnverifiedSessionRpcResult({ success: true, ledgers: [] })).toBe(false);
    expect(isUnverifiedSessionRpcResult({ success: false, error: 'network_timeout' })).toBe(false);
    expect(isUnverifiedSessionRpcResult({ success: false, message: '尚未關聯帳本' })).toBe(false);
    expect(isUnverifiedSessionRpcResult(null)).toBe(false);
    expect(isUnverifiedSessionRpcResult(undefined)).toBe(false);
    expect(isUnverifiedSessionRpcResult('invalid')).toBe(false);
  });
});

describe('mergeLedgerListSafely', () => {
  const realLedgers: Ledger[] = [
    makeLedger('40d254a8-3b08-4e53-b467-722cb15c01b9', '喇不測試公帳', { userRole: 'owner', userDisplayName: '智爸' }),
    makeLedger('5cd93f4c-0517-483d-9ace-10dcbc6d8cb1', '幸福家庭公帳', { userRole: 'owner', userDisplayName: '倉鼠' }),
    makeLedger('8f53d9f8-d4ba-4eab-a975-dff3cbafb594', 'Adarian 歷史帳本', { userRole: 'owner', userDisplayName: '智爸' }),
    makeLedger('ab10fe7e-d0d8-4bc9-b338-24620d26d924', '測試記帳本🍟', { userRole: 'owner', userDisplayName: '智爸' }),
    makeLedger('dda0dae8-3da8-42f1-ad0b-265bf231732c', 'Aa家庭公帳', { userRole: 'owner', userDisplayName: '智爸' }),
    makeLedger('e7bbb356-80a3-43c1-8d89-d98e76ebc178', '🙊喇不家庭帳本', { userRole: 'owner', userDisplayName: '智爸' }),
    makeLedger('ed6b29b7-2464-49b5-be5c-56f6239bac05', '終極3', { userRole: 'owner', userDisplayName: '智爸' }),
    makeLedger('f8a14ab8-9cbc-42b3-a03b-0b4f089601d2', 'AGY帳本', { userRole: 'owner', userDisplayName: '智爸' }),
  ];

  test('本機已有真實公帳時，若雲端僅傳回示範帳本，絕不覆蓋掉既有真實公帳', () => {
    const merged = mergeLedgerListSafely(realLedgers, [SWEETHOME_LEDGER]);
    expect(merged.length).toBe(9);
    realLedgers.forEach((rl) => {
      expect(merged.some((m) => m.id === rl.id)).toBe(true);
    });
    expect(merged.some((m) => m.id === SWEETHOME_LEDGER.id)).toBe(true);
  });

  test('本機原本為空或僅有預設帳本時，雲端傳回示範帳本可正常呈現', () => {
    expect(mergeLedgerListSafely([], [SWEETHOME_LEDGER])).toEqual([SWEETHOME_LEDGER]);
    const fromDefault = mergeLedgerListSafely([DEFAULT_LEDGER], [SWEETHOME_LEDGER]);
    expect(fromDefault.some((l) => l.id === SWEETHOME_LEDGER.id)).toBe(true);
  });

  test('雲端傳回完整清單時正確更新欄位、去重並保留未提供的既有顯示資訊', () => {
    const prev = [...realLedgers, SWEETHOME_LEDGER];
    const incoming = [
      makeLedger('ab10fe7e-d0d8-4bc9-b338-24620d26d924', '測試記帳本🍟', {
        is_read_only: true,
        userRole: 'owner',
        userDisplayName: '',
        userAvatar: '',
      }),
      makeLedger('ab10fe7e-d0d8-4bc9-b338-24620d26d924', '測試記帳本🍟', {
        is_read_only: true,
        userRole: 'owner',
      }),
    ];
    const merged = mergeLedgerListSafely(prev, incoming);
    expect(merged.length).toBe(9);
    const updated = merged.find((l) => l.id === 'ab10fe7e-d0d8-4bc9-b338-24620d26d924');
    expect(updated?.is_read_only).toBe(true);
    expect(updated?.userDisplayName).toBe('智爸');
  });

  test('incoming 為空陣列時完整保留既有清單並去重', () => {
    const merged = mergeLedgerListSafely([realLedgers[0], realLedgers[0], realLedgers[1]], []);
    expect(merged.length).toBe(2);
    expect(merged.map((l) => l.id)).toEqual([realLedgers[0].id, realLedgers[1].id]);
  });

  test('單本離線保底合併進已有 9 本清單時，保留全部 9 本不壓縮為 1 本', () => {
    const prev = [...realLedgers, SWEETHOME_LEDGER];
    const cachedSingle = makeLedger('ab10fe7e-d0d8-4bc9-b338-24620d26d924', '測試記帳本🍟', {
      userRole: 'owner',
    });
    const merged = mergeLedgerListSafely(prev, [cachedSingle]);
    expect(merged.length).toBe(9);
    expect(merged.find((l) => l.id === cachedSingle.id)?.userDisplayName).toBe('智爸');
  });
});

describe('resolveMemberMatchEmail', () => {
  test('剛登入 Google 且 currentUser 尚無 auth_email 時，優先採用 verifiedSessionEmail', () => {
    expect(
      resolveMemberMatchEmail({
        verifiedSessionEmail: '  MattYu09@Gmail.com ',
        googleUserEmail: null,
        currentUserAuthEmail: undefined,
        targetSavedUserAuthEmail: undefined,
      })
    ).toBe('mattyu09@gmail.com');
  });

  test('自動忽略 @family.local 與含 anonymous 的虛擬信箱，降級取下一個有效真實信箱', () => {
    expect(
      resolveMemberMatchEmail({
        verifiedSessionEmail: 'dad@family.local',
        googleUserEmail: 'anonymous-user@example.com',
        currentUserAuthEmail: 'real.member@gmail.com',
        targetSavedUserAuthEmail: 'backup@gmail.com',
      })
    ).toBe('real.member@gmail.com');
  });

  test('嚴格遵守 verifiedSessionEmail > googleUserEmail > currentUserAuthEmail > targetSavedUserAuthEmail 優先序', () => {
    expect(
      resolveMemberMatchEmail({
        verifiedSessionEmail: 'first@gmail.com',
        googleUserEmail: 'second@gmail.com',
        currentUserAuthEmail: 'third@gmail.com',
        targetSavedUserAuthEmail: 'fourth@gmail.com',
      })
    ).toBe('first@gmail.com');

    expect(
      resolveMemberMatchEmail({
        verifiedSessionEmail: null,
        googleUserEmail: 'second@gmail.com',
        currentUserAuthEmail: 'third@gmail.com',
        targetSavedUserAuthEmail: 'fourth@gmail.com',
      })
    ).toBe('second@gmail.com');

    expect(
      resolveMemberMatchEmail({
        verifiedSessionEmail: null,
        googleUserEmail: null,
        currentUserAuthEmail: null,
        targetSavedUserAuthEmail: 'fourth@gmail.com',
      })
    ).toBe('fourth@gmail.com');
  });

  test('全部皆為空或虛擬信箱時回傳 undefined', () => {
    expect(
      resolveMemberMatchEmail({
        verifiedSessionEmail: 'user@family.local',
        googleUserEmail: '',
        currentUserAuthEmail: null,
        targetSavedUserAuthEmail: 'anonymous@demo.local',
      })
    ).toBeUndefined();
  });
});
