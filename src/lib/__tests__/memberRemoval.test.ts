import {
  executeCloudRemoveMember,
  isMissingRemoveMemberRpcError,
  isTransientRemoveMemberError,
} from '../memberRemoval';

describe('memberRemoval 雲端移除成員錯誤分流與重試', () => {
  describe('isMissingRemoveMemberRpcError', () => {
    it('辨識 PGRST202、42883 與函式不存在訊息', () => {
      expect(isMissingRemoveMemberRpcError({ code: 'PGRST202', message: 'not found' })).toBe(true);
      expect(isMissingRemoveMemberRpcError({ code: '42883', message: 'undefined function' })).toBe(true);
      expect(
        isMissingRemoveMemberRpcError({
          message: 'Could not find the function public.secure_remove_member in the schema cache',
        })
      ).toBe(true);
      expect(
        isMissingRemoveMemberRpcError({ message: 'function secure_remove_member does not exist' })
      ).toBe(true);
      expect(
        isMissingRemoveMemberRpcError({ message: 'secure_remove_member returned 404 not found' })
      ).toBe(true);
    });

    it('不誤判一般權限錯誤或網路錯誤', () => {
      expect(isMissingRemoveMemberRpcError({ code: '42501', message: 'permission denied' })).toBe(false);
      expect(isMissingRemoveMemberRpcError({ message: 'Failed to fetch' })).toBe(false);
      expect(isMissingRemoveMemberRpcError(null)).toBe(false);
    });
  });

  describe('isTransientRemoveMemberError', () => {
    it('辨識 408/429/5xx 與常見連線逾時關鍵字', () => {
      expect(isTransientRemoveMemberError({ status: 408 })).toBe(true);
      expect(isTransientRemoveMemberError({ status: 429 })).toBe(true);
      expect(isTransientRemoveMemberError({ statusCode: 503 })).toBe(true);
      expect(isTransientRemoveMemberError({ message: 'Failed to fetch' })).toBe(true);
      expect(isTransientRemoveMemberError({ message: 'Request timed out' })).toBe(true);
      expect(isTransientRemoveMemberError({ message: 'ECONNRESET socket hang up' })).toBe(true);
    });

    it('不誤判明確的用戶端或業務錯誤', () => {
      expect(isTransientRemoveMemberError({ status: 400, message: 'bad request' })).toBe(false);
      expect(isTransientRemoveMemberError({ code: '42501', message: 'permission denied' })).toBe(false);
      expect(isTransientRemoveMemberError(undefined)).toBe(false);
    });
  });

  describe('executeCloudRemoveMember', () => {
    it('主路徑第一次就成功時不重試、不呼叫備援', async () => {
      const callRpc = jest.fn().mockResolvedValue({ data: { success: true, user_id: 'u-1' }, error: null });
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const result = await executeCloudRemoveMember({ callRpc, runFallback, retryDelayMs: 0 });

      expect(result).toEqual({ ok: true, usedFallback: false, attempts: 1 });
      expect(callRpc).toHaveBeenCalledTimes(1);
      expect(runFallback).not.toHaveBeenCalled();
    });

    it('業務／權限拒絕時立即中止，不重試也不降級備援並保留訊息', async () => {
      const callRpc = jest.fn().mockResolvedValue({
        data: { success: false, error: 'cannot_remove_creator', message: '無法移除帳本原始建立者' },
        error: null,
      });
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const result = await executeCloudRemoveMember({ callRpc, runFallback, retryDelayMs: 0 });

      expect(result).toEqual({
        ok: false,
        usedFallback: false,
        attempts: 1,
        reason: 'business_rejected',
        errorCode: 'cannot_remove_creator',
        message: '無法移除帳本原始建立者',
      });
      expect(callRpc).toHaveBeenCalledTimes(1);
      expect(runFallback).not.toHaveBeenCalled();

      const unauthRpc = jest.fn().mockResolvedValue({
        data: { success: false, error: 'unauthorized', message: '只有帳本管理員才能移除家庭成員' },
        error: null,
      });
      const unauthRes = await executeCloudRemoveMember({
        callRpc: unauthRpc,
        runFallback,
        retryDelayMs: 0,
      });
      expect(unauthRes.reason).toBe('business_rejected');
      expect(unauthRes.errorCode).toBe('unauthorized');
      expect(unauthRes.message).toBe('只有帳本管理員才能移除家庭成員');
      expect(unauthRpc).toHaveBeenCalledTimes(1);
      expect(runFallback).not.toHaveBeenCalled();
    });

    it('暫時性網路錯誤會自動重試並於後續成功且不走備援', async () => {
      const callRpc = jest
        .fn()
        .mockRejectedValueOnce(new Error('Failed to fetch'))
        .mockResolvedValueOnce({ data: null, error: { status: 503, message: 'Service unavailable' } })
        .mockResolvedValueOnce({ data: { success: true }, error: null });
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const result = await executeCloudRemoveMember({ callRpc, runFallback, retryDelayMs: 0 });

      expect(result).toEqual({ ok: true, usedFallback: false, attempts: 3 });
      expect(callRpc).toHaveBeenCalledTimes(3);
      expect(runFallback).not.toHaveBeenCalled();
    });

    it('持續暫時性錯誤達上限後回傳 rpc_error 且不降級至備援', async () => {
      const callRpc = jest.fn().mockRejectedValue(new Error('Network request failed'));
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const result = await executeCloudRemoveMember({
        callRpc,
        runFallback,
        maxRpcAttempts: 3,
        retryDelayMs: 0,
      });

      expect(result.ok).toBe(false);
      expect(result.usedFallback).toBe(false);
      expect(result.attempts).toBe(3);
      expect(result.reason).toBe('rpc_error');
      expect(result.message).toBe('Network request failed');
      expect(callRpc).toHaveBeenCalledTimes(3);
      expect(runFallback).not.toHaveBeenCalled();
    });

    it('缺少預存程序時不重試，直接降級備援並回報成功或失敗', async () => {
      const missingRpc = jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function secure_remove_member' },
      });
      const fallbackOk = jest.fn().mockResolvedValue({ ok: true });

      const okResult = await executeCloudRemoveMember({
        callRpc: missingRpc,
        runFallback: fallbackOk,
        retryDelayMs: 0,
      });
      expect(okResult).toEqual({ ok: true, usedFallback: true, attempts: 1 });
      expect(missingRpc).toHaveBeenCalledTimes(1);
      expect(fallbackOk).toHaveBeenCalledTimes(1);

      const missingRpc2 = jest.fn().mockResolvedValue({
        data: null,
        error: { code: '42883', message: 'function does not exist' },
      });
      const fallbackFail = jest.fn().mockResolvedValue({ ok: false, error: 'RLS 阻擋刪除' });

      const failResult = await executeCloudRemoveMember({
        callRpc: missingRpc2,
        runFallback: fallbackFail,
        retryDelayMs: 0,
      });
      expect(failResult).toEqual({
        ok: false,
        usedFallback: true,
        attempts: 1,
        reason: 'fallback_failed',
        message: 'RLS 阻擋刪除',
      });
      expect(missingRpc2).toHaveBeenCalledTimes(1);
      expect(fallbackFail).toHaveBeenCalledTimes(1);
    });

    it('非暫時性且非缺函式的 RPC 錯誤時不重試、不降級備援', async () => {
      const callRpc = jest.fn().mockResolvedValue({
        data: null,
        error: { code: '42501', status: 403, message: 'permission denied for function' },
      });
      const runFallback = jest.fn().mockResolvedValue({ ok: true });

      const result = await executeCloudRemoveMember({ callRpc, runFallback, retryDelayMs: 0 });

      expect(result).toEqual({
        ok: false,
        usedFallback: false,
        attempts: 1,
        reason: 'rpc_error',
        errorCode: '42501',
        message: 'permission denied for function',
      });
      expect(callRpc).toHaveBeenCalledTimes(1);
      expect(runFallback).not.toHaveBeenCalled();
    });
  });
});
