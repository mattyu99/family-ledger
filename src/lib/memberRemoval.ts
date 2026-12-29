export type RemoveMemberRpcResponse = {
  success?: boolean;
  error?: string;
  message?: string;
  user_id?: string;
} | null;

export interface CloudRemoveMemberResult {
  ok: boolean;
  usedFallback: boolean;
  attempts: number;
  reason?: 'business_rejected' | 'rpc_error' | 'fallback_failed';
  errorCode?: string;
  message?: string;
}

export interface ExecuteCloudRemoveMemberOptions {
  callRpc: () => Promise<{ data?: RemoveMemberRpcResponse; error?: any }>;
  runFallback: () => Promise<{ ok: boolean; error?: string }>;
  maxRpcAttempts?: number;
  retryDelayMs?: number;
}

export function isMissingRemoveMemberRpcError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; status?: unknown; statusCode?: unknown };
  const code = String(e.code ?? '').toUpperCase();
  if (code === 'PGRST202' || code === '42883') {
    return true;
  }
  const msg = String(e.message ?? '').toLowerCase();
  if (msg.includes('could not find the function') || msg.includes('does not exist')) {
    return true;
  }
  if (msg.includes('secure_remove_member') && (msg.includes('not found') || msg.includes('404'))) {
    return true;
  }
  return false;
}

export function isTransientRemoveMemberError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; statusCode?: unknown; message?: unknown };
  const rawStatus = Number(e.status ?? e.statusCode);
  if (Number.isFinite(rawStatus) && (rawStatus === 408 || rawStatus === 429 || (rawStatus >= 500 && rawStatus <= 599))) {
    return true;
  }
  const msg = String(e.message ?? '').toLowerCase();
  const transientKeywords = [
    'network',
    'fetch',
    'timeout',
    'timed out',
    'abort',
    'connection',
    'econnreset',
    '502',
    '503',
    '504',
    'temporarily unavailable',
    'socket',
  ];
  return transientKeywords.some((kw) => msg.includes(kw));
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executeCloudRemoveMember(
  options: ExecuteCloudRemoveMemberOptions
): Promise<CloudRemoveMemberResult> {
  const maxAttempts = Math.max(1, options.maxRpcAttempts ?? 3);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 450);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let rpcRes: RemoveMemberRpcResponse = null;
    let rpcErr: any = null;

    try {
      const response = await options.callRpc();
      rpcRes = response?.data ?? null;
      rpcErr = response?.error ?? null;
    } catch (caught) {
      rpcErr = caught;
    }

    if (!rpcErr && rpcRes && rpcRes.success !== false) {
      return {
        ok: true,
        usedFallback: false,
        attempts: attempt,
      };
    }

    if (!rpcErr && rpcRes && rpcRes.success === false) {
      return {
        ok: false,
        usedFallback: false,
        attempts: attempt,
        reason: 'business_rejected',
        errorCode: rpcRes.error,
        message: rpcRes.message || rpcRes.error || '無法移除此家庭成員',
      };
    }

    if (isMissingRemoveMemberRpcError(rpcErr)) {
      const fb = await options.runFallback();
      if (fb.ok) {
        return {
          ok: true,
          usedFallback: true,
          attempts: attempt,
        };
      }
      return {
        ok: false,
        usedFallback: true,
        attempts: attempt,
        reason: 'fallback_failed',
        message: fb.error || '雲端移除成員失敗，請稍後再試',
      };
    }

    if (isTransientRemoveMemberError(rpcErr) && attempt < maxAttempts) {
      if (retryDelayMs > 0) {
        await waitMs(retryDelayMs * attempt);
      }
      continue;
    }

    return {
      ok: false,
      usedFallback: false,
      attempts: attempt,
      reason: 'rpc_error',
      errorCode: rpcErr?.code,
      message: rpcErr?.message || '雲端連線異常，無法移除成員，請稍後再試',
    };
  }

  return {
    ok: false,
    usedFallback: false,
    attempts: maxAttempts,
    reason: 'rpc_error',
    message: '雲端連線異常，無法移除成員，請稍後再試',
  };
}
