import { supabase } from './supabase';
import { isRealAuthEmail } from './ledgerUtils';

export interface CloudLedgerMemberInfo {
  userId: string;
  displayName: string;
  avatarUrl: string;
  role: string;
  email?: string;
  authEmail?: string;
  isLocked?: boolean;
}

export interface CloudLedgerSummary {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  createdBy?: string;
  inviteCode?: string;
  memberCount: number;
  members: CloudLedgerMemberInfo[];
  txCount: number;
  latestTxDate?: string;
  isGhost: boolean; // 0成員 0交易
  isTest: boolean;  // 0交易 且成員 <= 1
}

export interface CloudDatabaseQuota {
  dbMaxMb: number;
  dbUsedMb: number;
  dbUsedPercent: number;
  storageMaxMb: number;
  storageUsedMb: number;
  storageUsedPercent: number;
  totalLedgers: number;
  ghostLedgers: number;
  activeLedgers: number;
  isEstimated?: boolean;
}

export function buildCloudDatabaseQuota(
  summaries: CloudLedgerSummary[],
  rpcQuota?: {
    dbUsedMb?: number;
    dbMaxMb?: number;
    storageUsedMb?: number;
    storageMaxMb?: number;
    ghostCount?: number;
    activeCount?: number;
  }
): CloudDatabaseQuota {
  const dbMaxMb = Number(rpcQuota?.dbMaxMb) > 0 ? Number(rpcQuota?.dbMaxMb) : 500;
  const storageMaxMb = Number(rpcQuota?.storageMaxMb) > 0 ? Number(rpcQuota?.storageMaxMb) : 1024;
  const totalTx = summaries.reduce((sum, s) => sum + (Number(s.txCount) || 0), 0);
  const totalMembers = summaries.reduce((sum, s) => sum + (Number(s.memberCount) || 0), 0);

  const hasRealDb =
    typeof rpcQuota?.dbUsedMb === 'number' && Number.isFinite(rpcQuota.dbUsedMb) && rpcQuota.dbUsedMb >= 0;
  const hasRealStorage =
    typeof rpcQuota?.storageUsedMb === 'number' &&
    Number.isFinite(rpcQuota.storageUsedMb) &&
    rpcQuota.storageUsedMb >= 0;

  const dbUsedMb = hasRealDb
    ? Number(Math.min(dbMaxMb, rpcQuota!.dbUsedMb!).toFixed(2))
    : Number(
        Math.min(dbMaxMb, Math.max(0.5, 4 + summaries.length * 0.15 + totalTx * 0.002 + totalMembers * 0.02)).toFixed(2)
      );
  const storageUsedMb = hasRealStorage
    ? Number(Math.min(storageMaxMb, rpcQuota!.storageUsedMb!).toFixed(2))
    : Number(Math.min(storageMaxMb, Math.max(0.05, summaries.length * 0.05 + totalTx * 0.0005)).toFixed(2));

  const ghostCount = rpcQuota?.ghostCount ?? summaries.filter((s) => s.isGhost).length;
  const activeCount = rpcQuota?.activeCount ?? summaries.filter((s) => s.txCount > 0).length;

  return {
    dbMaxMb,
    dbUsedMb,
    dbUsedPercent: Math.min(100, Math.max(1, Math.round((dbUsedMb / dbMaxMb) * 100))),
    storageMaxMb,
    storageUsedMb,
    storageUsedPercent: Number(Math.min(100, Math.max(0.01, (storageUsedMb / storageMaxMb) * 100)).toFixed(2)),
    totalLedgers: summaries.length,
    ghostLedgers: ghostCount,
    activeLedgers: activeCount,
    isEstimated: !(hasRealDb && hasRealStorage),
  };
}

/**
 * 雲端帳本總管成員去重函式：
 * 1. 依 display_name 或 Google 授權信箱自動整併多台裝置/影子帳號
 * 2. 優先保留加鎖成員與自訂稱謂（如「智爸」優先於「Matt Yu」）
 * 3. 優先保留 Emoji 頭像（避免 Google 圖片網址字串）
 * 4. 排除已刪除之幽靈假人
 */
export function deduplicateCloudMembers(
  rawMembers: CloudLedgerMemberInfo[],
  profileMap?: Map<string, any>,
  creatorId?: string
): CloudLedgerMemberInfo[] {
  const cleanList = rawMembers
    .filter(m => Boolean(m))
    .map(m => {
      const prof = profileMap?.get(m.userId);
      return {
        ...m,
        displayName: (m.displayName || prof?.display_name || '未命名').trim(),
        avatarUrl: m.avatarUrl || prof?.avatar_url || '👤',
        role: m.role || 'member',
        email: m.email || prof?.email,
        authEmail: m.authEmail || prof?.auth_email,
        isLocked: m.isLocked ?? Boolean(prof?.is_locked),
      };
    });

  // 若已有自訂名稱成員，過濾掉未鎖定且無信箱的預設「家庭成員」假人
  const hasRealMembers = cleanList.some(m => m.displayName !== '家庭成員');
  const filteredList = hasRealMembers ? cleanList.filter(m => m.displayName !== '家庭成員') : cleanList;

  // 排序：創建者優先、鎖定優先、Emoji頭像優先、管理者優先
  const sorted = [...filteredList].sort((a, b) => {
    if (creatorId) {
      const aCreator = a.userId === creatorId;
      const bCreator = b.userId === creatorId;
      if (aCreator && !bCreator) return -1;
      if (!aCreator && bCreator) return 1;
    }

    if (a.isLocked && !b.isLocked) return -1;
    if (!a.isLocked && b.isLocked) return 1;

    const aIsUrl = Boolean(a.avatarUrl && (a.avatarUrl.startsWith('http://') || a.avatarUrl.startsWith('https://')));
    const bIsUrl = Boolean(b.avatarUrl && (b.avatarUrl.startsWith('http://') || b.avatarUrl.startsWith('https://')));
    if (!aIsUrl && bIsUrl) return -1;
    if (aIsUrl && !bIsUrl) return 1;

    if ((a.role === 'owner' || a.role === 'admin') && b.role === 'member') return -1;
    if (a.role === 'member' && (b.role === 'owner' || b.role === 'admin')) return 1;
    return 0;
  });

  const result: CloudLedgerMemberInfo[] = [];
  const seenNames = new Set<string>();
  const seenAuthEmails = new Set<string>();
  const seenFallbackEmails = new Set<string>();

  for (const m of sorted) {
    const nameKey = m.displayName.toLowerCase();
    const authEmailKey = isRealAuthEmail(m.authEmail) ? m.authEmail!.trim().toLowerCase() : '';
    const fallbackEmailKey = !authEmailKey ? (m.email || '').trim().toLowerCase() : '';

    let existing: CloudLedgerMemberInfo | undefined = undefined;
    if (authEmailKey && seenAuthEmails.has(authEmailKey)) {
      existing = result.find(
        r => isRealAuthEmail(r.authEmail) && r.authEmail!.trim().toLowerCase() === authEmailKey
      );
    } else if (nameKey && seenNames.has(nameKey)) {
      existing = result.find(r => {
        if (r.displayName.toLowerCase() !== nameKey) return false;
        const rAuth = isRealAuthEmail(r.authEmail) ? r.authEmail!.trim().toLowerCase() : '';
        if (authEmailKey && rAuth && authEmailKey !== rAuth) return false;
        return true;
      });
    } else if (fallbackEmailKey && seenFallbackEmails.has(fallbackEmailKey)) {
      existing = result.find(r => {
        const rEmail = (r.authEmail || r.email || '').trim().toLowerCase();
        if (rEmail !== fallbackEmailKey) return false;
        const mIsUrl = Boolean(m.avatarUrl && (m.avatarUrl.startsWith('http://') || m.avatarUrl.startsWith('https://')));
        const rIsUrl = Boolean(r.avatarUrl && (r.avatarUrl.startsWith('http://') || r.avatarUrl.startsWith('https://')));
        return (r.displayName.toLowerCase() === nameKey) || mIsUrl || rIsUrl;
      });
    }

    if (!existing) {
      if (nameKey) seenNames.add(nameKey);
      if (authEmailKey) seenAuthEmails.add(authEmailKey);
      if (fallbackEmailKey) seenFallbackEmails.add(fallbackEmailKey);
      result.push({ ...m });
    } else {
      if (m.role === 'owner') existing.role = 'owner';
      else if (m.role === 'admin' && existing.role !== 'owner') existing.role = 'admin';
      if (m.authEmail && !existing.authEmail) existing.authEmail = m.authEmail;
      if (m.isLocked) existing.isLocked = true;
      if (
        existing.avatarUrl &&
        (existing.avatarUrl.startsWith('http://') || existing.avatarUrl.startsWith('https://')) &&
        m.avatarUrl &&
        !m.avatarUrl.startsWith('http')
      ) {
        existing.avatarUrl = m.avatarUrl;
      }
    }
  }

  return result;
}

/**
 * 保底解析：透過本機已知帳本與已授權查詢組裝摘要
 */
async function fetchWebFallbackSummaries(
  knownLedgers: any[] = [],
  profileMap?: Map<string, any>
): Promise<{
  ledgers: CloudLedgerSummary[];
  quota: CloudDatabaseQuota;
}> {
  try {
    const ledgerMap = new Map<string, CloudLedgerSummary>();

    // 1. 登記已知的本機/當前連線帳本資訊 (包含已有交易/成員)
    for (const kl of knownLedgers) {
      if (!kl || !kl.id) continue;
      const rawMems: CloudLedgerMemberInfo[] = (kl.members || []).map((m: any) => ({
        userId: m.id || m.userId,
        displayName: m.displayName || m.name || '未命名',
        avatarUrl: m.avatarUrl || m.avatar || '👤',
        role: m.role || 'member',
        email: m.email,
        authEmail: m.auth_email || m.authEmail,
        isLocked: m.is_locked ?? m.isLocked,
      }));
      const mems = deduplicateCloudMembers(rawMems, profileMap, kl.createdBy);
      ledgerMap.set(kl.id, {
        id: kl.id,
        name: kl.name || '未命名帳本',
        description: kl.description,
        createdAt: kl.createdAt || '未知',
        createdBy: kl.createdBy,
        inviteCode: kl.inviteCode,
        memberCount: mems.length,
        members: mems,
        txCount: kl.txCount || 0,
        latestTxDate: kl.latestTxDate,
        isGhost: mems.length === 0,
        isTest: mems.length <= 1,
      });
    }

    // 2. 查詢公開的邀請碼表 ledger_invites
    const { data: invites } = await supabase
      .from('ledger_invites')
      .select('id, ledger_id, invite_code, created_at, created_by')
      .order('created_at', { ascending: false });

    if (Array.isArray(invites) && invites.length > 0) {
      // 依序或並行解析邀請碼對應的帳本名稱與成員名冊
      await Promise.all(
        invites.map(async inv => {
          if (!inv.invite_code) return;
          try {
            const { data: prev } = await supabase.rpc('get_ledger_invite_preview', {
              invite_code_input: inv.invite_code,
            });

            if (prev && prev.success && prev.ledger_id) {
              const rawPrevMembers: CloudLedgerMemberInfo[] = Array.isArray(prev.members)
                ? prev.members.map((pm: any) => ({
                    userId: pm.id,
                    displayName: pm.display_name || '未命名',
                    avatarUrl: pm.avatar_url || '👤',
                    role: pm.role || 'member',
                    email: pm.email,
                    authEmail: pm.auth_email,
                    isLocked: pm.is_locked,
                  }))
                : [];
              const prevMembers = deduplicateCloudMembers(rawPrevMembers, profileMap, prev.created_by || inv.created_by);

              const existing = ledgerMap.get(prev.ledger_id);
              if (existing) {
                if (!existing.inviteCode) existing.inviteCode = inv.invite_code;
                if (!existing.name || existing.name === '未命名帳本') existing.name = prev.ledger_name;
                if (existing.members.length === 0 && prevMembers.length > 0) {
                  existing.members = prevMembers;
                  existing.memberCount = prevMembers.length;
                  existing.isGhost = false;
                  existing.isTest = prevMembers.length <= 1;
                }
              } else {
                ledgerMap.set(prev.ledger_id, {
                  id: prev.ledger_id,
                  name: prev.ledger_name || '未命名帳本',
                  createdAt: inv.created_at ? inv.created_at.slice(0, 10) : '未知',
                  createdBy: inv.created_by,
                  inviteCode: inv.invite_code,
                  memberCount: prevMembers.length,
                  members: prevMembers,
                  txCount: 0,
                  isGhost: prevMembers.length === 0,
                  isTest: prevMembers.length <= 1,
                });
              }
            }
          } catch {}
        })
      );
    }

    // 3. 嘗試讀取裝置表與交易表增補資訊 (具備 anon REST 備援)
    try {
      let devices: any[] | null = null;
      const { data: clientDevs } = await supabase
        .from('member_devices')
        .select('ledger_id, last_active_at')
        .order('last_active_at', { ascending: false });

      if (Array.isArray(clientDevs) && clientDevs.length > 0) {
        devices = clientDevs;
      }

      if (Array.isArray(devices)) {
        for (const dev of devices) {
          if (dev && dev.ledger_id && !ledgerMap.has(dev.ledger_id)) {
            ledgerMap.set(dev.ledger_id, {
              id: dev.ledger_id,
              name: `雲端帳本 (${dev.ledger_id.slice(0, 8)})`,
              createdAt: dev.last_active_at ? dev.last_active_at.slice(0, 10) : '未知',
              memberCount: 1,
              members: [],
              txCount: 0,
              isGhost: false,
              isTest: true,
            });
          }
        }
      }
    } catch {}

    // 4. 嘗試以標準授權連線查詢 ledgers 表
    try {
      let rawLedgers: any[] | null = null;
      const { data: clientLedgers } = await supabase.from('ledgers').select('*');
      if (Array.isArray(clientLedgers) && clientLedgers.length > 0) {
        rawLedgers = clientLedgers;
      }
      if (Array.isArray(rawLedgers) && rawLedgers.length > 0) {
        for (const rl of rawLedgers) {
          const item = ledgerMap.get(rl.id);
          if (item) {
            item.name = rl.name || item.name;
            item.description = rl.description || item.description;
            if (rl.created_at) item.createdAt = rl.created_at.slice(0, 10);
            if (rl.created_by) item.createdBy = rl.created_by;
          } else {
            ledgerMap.set(rl.id, {
              id: rl.id,
              name: rl.name || '未命名帳本',
              description: rl.description,
              createdAt: rl.created_at ? rl.created_at.slice(0, 10) : '未知',
              createdBy: rl.created_by,
              memberCount: 0,
              members: [],
              txCount: 0,
              isGhost: true,
              isTest: false,
            });
          }
        }
      }
    } catch {}

    const summaries = Array.from(ledgerMap.values());
    const quota = buildCloudDatabaseQuota(summaries);

    return { ledgers: summaries, quota };
  } catch (err) {
    console.warn('fetchWebFallbackSummaries error:', err);
    return {
      ledgers: [],
      quota: buildCloudDatabaseQuota([]),
    };
  }
}

/**
 * 查詢雲端資料庫全體帳本現況與用量統計 (供管理員總管使用，支援 Web 與 Mobile 雙軌韌性解析)
 */
export async function fetchCloudLedgersSummary(knownLedgers: any[] = []): Promise<{
  ledgers: CloudLedgerSummary[];
  quota: CloudDatabaseQuota;
}> {
  // 先嘗試拉取公開的 profiles 輔助表建立對照 map（供精準去重比對 Google auth_email 與加鎖狀態）
  let profileMap = new Map<string, any>();
  try {
    const { data: profs } = await supabase
      .from('profiles')
      .select('id, display_name, avatar_url, email, auth_email, is_locked');
    if (Array.isArray(profs)) {
      profileMap = new Map(profs.map(p => [p.id, p]));
    }
  } catch (err) {
    console.log('無法預載 profiles 對照表:', err);
  }

  // 1. 優先調用高性能資料庫 RPC (無論在 Web 還是 Mobile 皆可透過 anon key 無阻調用)
  try {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('get_all_cloud_ledgers_summary');
    if (!rpcErr && rpcData && Array.isArray(rpcData.ledgers) && rpcData.ledgers.length > 0) {
      const summaries: CloudLedgerSummary[] = rpcData.ledgers.map((l: any) => {
        const rawMems: CloudLedgerMemberInfo[] = Array.isArray(l.members) ? l.members : [];
        const dedupedMems = deduplicateCloudMembers(rawMems, profileMap, l.created_by);
        const txCount = Number(l.tx_count) || 0;
        const isGhost = dedupedMems.length === 0 && txCount === 0;
        const isTest = !isGhost && txCount === 0 && dedupedMems.length <= 1;

        return {
          id: l.id,
          name: l.name || '未命名帳本',
          description: l.description,
          createdAt: l.created_at ? l.created_at.slice(0, 10) : '未知',
          createdBy: l.created_by,
          inviteCode: l.invite_code || undefined,
          memberCount: dedupedMems.length,
          members: dedupedMems,
          txCount,
          latestTxDate: l.latest_tx_date ? l.latest_tx_date.slice(0, 10) : undefined,
          isGhost,
          isTest,
        };
      });

      const quota = buildCloudDatabaseQuota(summaries, {
        dbUsedMb: typeof rpcData.dbUsedMb === 'number' ? rpcData.dbUsedMb : undefined,
        dbMaxMb: typeof rpcData.dbMaxMb === 'number' ? rpcData.dbMaxMb : undefined,
        storageUsedMb: typeof rpcData.storageUsedMb === 'number' ? rpcData.storageUsedMb : undefined,
        storageMaxMb: typeof rpcData.storageMaxMb === 'number' ? rpcData.storageMaxMb : undefined,
        ghostCount: rpcData.ghostCount,
        activeCount: rpcData.activeCount,
      });

      return { ledgers: summaries, quota };
    }
  } catch {
    console.log('RPC get_all_cloud_ledgers_summary 尚未建立，進入環境備援解析');
  }

  // 2. 保底解析：利用本機已知帳本與已授權查詢組裝摘要（已全面關閉全域 anon 裸查以守護跨家庭隱私）
  return await fetchWebFallbackSummaries(knownLedgers, profileMap);
}

/**
 * 刪除單一指定帳本 (利用 Postgres CASCADE 自動刪除成員/交易/邀請等關聯)
 */
export async function deleteCloudLedger(ledgerId: string): Promise<boolean> {
  if (!ledgerId) return false;

  // 1. 優先嘗試 RPC 高權限刪除
  try {
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('delete_cloud_ledger_admin', {
      target_ledger_id: ledgerId,
    });
    if (!rpcErr && rpcRes && rpcRes.success) {
      return true;
    }
  } catch {}

  // 2. 標準刪除通道
  try {
    const { error } = await supabase.from('ledgers').delete().eq('id', ledgerId);
    if (!error) return true;
  } catch {}

  return false;
}

/**
 * 批量清理 0 成員且 0 交易的無用幽靈帳本
 */
export async function batchPurgeGhostLedgers(ghostLedgerIds: string[]): Promise<number> {
  if (!ghostLedgerIds || ghostLedgerIds.length === 0) return 0;

  // 1. 優先嘗試 RPC 一鍵批量清理
  try {
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('batch_purge_ghost_ledgers_admin', {
      ghost_ledger_ids: ghostLedgerIds,
    });
    if (!rpcErr && rpcRes && rpcRes.success) {
      return rpcRes.count ?? ghostLedgerIds.length;
    }
  } catch {}

  // 2. 標準批次刪除
  try {
    const { error } = await supabase.from('ledgers').delete().in('id', ghostLedgerIds);
    if (!error) return ghostLedgerIds.length;
  } catch {}

  return 0;
}
