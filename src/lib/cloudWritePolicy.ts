export interface CloudWriteResult<T = any> {
  ok: boolean;
  usedFallback: boolean;
  attempts: number;
  data?: T;
  reason?: 'business_rejected' | 'rpc_error' | 'fallback_failed';
  errorCode?: string;
  message?: string;
}

export interface ExecuteCloudWriteOptions<T = any> {
  callRpc: () => PromiseLike<{ data?: any; error?: any }>;
  runFallback?: () => Promise<{ ok: boolean; data?: T; error?: string }>;
  maxRpcAttempts?: number;
  retryDelayMs?: number;
  defaultErrorMessage?: string;
}

export function isMissingCloudRpcError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = String(e.code ?? '').toUpperCase();
  if (code === 'PGRST202' || code === '42883') {
    return true;
  }
  const msg = String(e.message ?? '').toLowerCase();
  if (msg.includes('could not find the function') || msg.includes('does not exist')) {
    return true;
  }
  if (msg.includes('function') && msg.includes('not found')) {
    return true;
  }
  return false;
}

export function isTransientCloudWriteError(err: unknown): boolean {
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

export async function executeCloudWrite<T = any>(
  options: ExecuteCloudWriteOptions<T>
): Promise<CloudWriteResult<T>> {
  const maxAttempts = Math.max(1, options.maxRpcAttempts ?? 2);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 350);
  const defaultMsg = options.defaultErrorMessage || '雲端同步失敗，請稍後再試';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let rpcRes: any = null;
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
        data: rpcRes as T,
      };
    }

    if (!rpcErr && rpcRes && rpcRes.success === false) {
      return {
        ok: false,
        usedFallback: false,
        attempts: attempt,
        reason: 'business_rejected',
        errorCode: rpcRes.error,
        message: rpcRes.message || rpcRes.error || defaultMsg,
      };
    }

    if (isMissingCloudRpcError(rpcErr) && options.runFallback) {
      try {
        const fb = await options.runFallback();
        if (fb.ok) {
          return {
            ok: true,
            usedFallback: true,
            attempts: attempt,
            data: fb.data,
          };
        }
        return {
          ok: false,
          usedFallback: true,
          attempts: attempt,
          reason: 'fallback_failed',
          message: fb.error || defaultMsg,
        };
      } catch (fbErr: any) {
        return {
          ok: false,
          usedFallback: true,
          attempts: attempt,
          reason: 'fallback_failed',
          message: fbErr?.message || defaultMsg,
        };
      }
    }

    if (isTransientCloudWriteError(rpcErr) && attempt < maxAttempts) {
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
      message: rpcErr?.message || defaultMsg,
    };
  }

  return {
    ok: false,
    usedFallback: false,
    attempts: maxAttempts,
    reason: 'rpc_error',
    message: defaultMsg,
  };
}

export function shouldPreserveCloudMembershipOnLeave(params: {
  ledgerCreatedBy?: string | null;
  userIdsToRemove: string[];
  members: Array<{ id: string; role?: string | null }>;
}): { preserveCloudMembership: boolean; reason?: 'creator' | 'last_admin' } {
  const removeSet = new Set((params.userIdsToRemove || []).filter(Boolean));
  if (params.ledgerCreatedBy && removeSet.has(params.ledgerCreatedBy)) {
    return { preserveCloudMembership: true, reason: 'creator' };
  }

  const adminMembers = (params.members || []).filter(
    (m) =>
      m.role === 'owner' ||
      m.role === 'admin' ||
      (Boolean(params.ledgerCreatedBy) && m.id === params.ledgerCreatedBy)
  );
  if (adminMembers.length > 0 && adminMembers.every((m) => removeSet.has(m.id))) {
    return { preserveCloudMembership: true, reason: 'last_admin' };
  }

  return { preserveCloudMembership: false };
}
