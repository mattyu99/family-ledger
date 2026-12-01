import { sha256Hex, hashPinForOffline, verifyOfflinePinHash, generateRandomPin } from '../pinHash';

describe('pinHash 離線單向雜湊與隨機安全碼工具', () => {
  it('sha256Hex 應符合 NIST 標準向量', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('hashPinForOffline 應產生確定性且跨帳本隔離之雜湊，絕不含明文', () => {
    const hashA = hashPinForOffline('ledger-aaa', '492817');
    const hashB = hashPinForOffline('ledger-bbb', '492817');
    expect(hashA.startsWith('sha256:')).toBe(true);
    expect(hashA).not.toContain('492817');
    expect(hashA).toBe(hashPinForOffline('ledger-aaa', ' 492817 '));
    expect(hashA).not.toBe(hashB);
  });

  it('verifyOfflinePinHash 應正確驗證相符與不相符之安全碼', () => {
    const ledgerId = '11111111-1111-4111-8111-111111111111';
    const stored = hashPinForOffline(ledgerId, '739104');
    expect(verifyOfflinePinHash(ledgerId, '739104', stored)).toBe(true);
    expect(verifyOfflinePinHash(ledgerId, '8888', stored)).toBe(false);
    expect(verifyOfflinePinHash('22222222-2222-4222-8222-222222222222', '739104', stored)).toBe(false);
    expect(verifyOfflinePinHash(ledgerId, '', stored)).toBe(false);
    expect(verifyOfflinePinHash(ledgerId, '739104', null)).toBe(false);
  });

  it('generateRandomPin 應產生 4~8 位純數字且避開明顯弱密碼', () => {
    for (let i = 0; i < 30; i++) {
      const pin = generateRandomPin(6);
      expect(pin).toMatch(/^\d{6}$/);
      expect(/^(\d)\1+$/.test(pin)).toBe(false);
      expect(['123456', '654321', '012345', '888888']).not.toContain(pin);
    }
    expect(generateRandomPin(4)).toMatch(/^\d{4}$/);
  });
});
