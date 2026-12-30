import { useState, useEffect, useCallback, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LedgerTimetable, TimetableDayOverride } from '../types/database';
import { STORAGE_KEYS, isValidUUID } from '../constants/ledgerDefaults';
import {
  getSweethomeTimetables,
  isDemoLedgerId,
  upgradeLegacyDemoTimetables,
} from '../constants/sweethomeDemo';
import { getScopedStorageKey } from '../lib/supabase';
import { executeCloudWrite } from '../lib/cloudWritePolicy';
import {
  cloneTimetableForNewTerm,
  deserializeTimetableFromCloudRow,
  serializeTimetableToCloudRow,
} from '../lib/timetable';
import { generateUUID } from '../lib/uuid';

export interface UseLedgerTimetablesProps {
  ledgerId?: string;
  isConfigured: boolean;
  supabase: any;
  isLocalHydrated?: boolean;
}

export function useLedgerTimetables({
  ledgerId,
  isConfigured,
  supabase,
  isLocalHydrated = true,
}: UseLedgerTimetablesProps) {
  const [timetables, setTimetables] = useState<LedgerTimetable[]>([]);
  const loadTimetablesRef = useRef<((id: string) => Promise<void>) | null>(null);
  const activeLedgerIdRef = useRef<string | undefined>(ledgerId);
  activeLedgerIdRef.current = ledgerId;

  const getStorageKey = useCallback((targetLedgerId: string) => {
    return getScopedStorageKey(`${STORAGE_KEYS.TIMETABLES}_${targetLedgerId}`);
  }, []);

  const persistTimetablesLocally = useCallback(
    async (targetLedgerId: string, nextList: LedgerTimetable[]) => {
      try {
        const key = getStorageKey(targetLedgerId);
        const scoped = nextList.map((t) => ({ ...t, ledger_id: targetLedgerId }));
        await AsyncStorage.setItem(key, JSON.stringify(scoped));
      } catch (err) {
        console.warn('儲存本機課表快取失敗:', err);
      }
    },
    [getStorageKey]
  );

  const loadTimetables = useCallback(
    async (targetLedgerId: string) => {
      if (!targetLedgerId) return;
      try {
        const key = getStorageKey(targetLedgerId);
        const legacyKey = `${STORAGE_KEYS.TIMETABLES}_${targetLedgerId}`;
        const raw =
          (await AsyncStorage.getItem(key)) ??
          (key !== legacyKey ? await AsyncStorage.getItem(legacyKey) : null);

        let localParsed: LedgerTimetable[] | null = null;
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              localParsed = parsed.filter(
                (t: any) =>
                  t &&
                  isValidUUID(t.id) &&
                  isValidUUID(t.member_id) &&
                  (!t.ledger_id || t.ledger_id === targetLedgerId)
              );
            }
          } catch {
            localParsed = null;
          }
        }

        if (isDemoLedgerId(targetLedgerId)) {
          let demoInitial: LedgerTimetable[];
          let shouldPersist = false;
          if (localParsed && localParsed.length > 0) {
            const upgraded = upgradeLegacyDemoTimetables(localParsed);
            demoInitial = upgraded.list;
            shouldPersist = upgraded.changed;
          } else {
            demoInitial = getSweethomeTimetables();
            shouldPersist = true;
          }
          if (activeLedgerIdRef.current === targetLedgerId) {
            setTimetables(demoInitial);
          }
          if (shouldPersist) {
            await persistTimetablesLocally(targetLedgerId, demoInitial);
          }
          return;
        }

        if (activeLedgerIdRef.current === targetLedgerId) {
          setTimetables(localParsed || []);
        }

        if (isConfigured && supabase) {
          try {
            let cloudRows: any[] | null = null;
            const { data: rpcData, error: rpcErr } = await supabase.rpc(
              'secure_get_ledger_timetables',
              { p_ledger_id: targetLedgerId }
            );
            if (!rpcErr && Array.isArray(rpcData)) {
              cloudRows = rpcData;
            } else {
              const { data: tableData, error: tableErr } = await supabase
                .from('ledger_timetables')
                .select('*')
                .eq('ledger_id', targetLedgerId)
                .order('is_archived', { ascending: true })
                .order('sort_order', { ascending: true });
              if (!tableErr && Array.isArray(tableData)) {
                cloudRows = tableData;
              }
            }

            if (cloudRows && activeLedgerIdRef.current === targetLedgerId) {
              const hydrated = cloudRows
                .map(deserializeTimetableFromCloudRow)
                .filter((x): x is LedgerTimetable => Boolean(x));
              setTimetables(hydrated);
              await persistTimetablesLocally(targetLedgerId, hydrated);
            }
          } catch {
            // 若雲端尚未執行 Migration，靜默降級維持本機儲存正常運作
          }
        }
      } catch (err) {
        console.warn('載入課表快取失敗:', err);
      }
    },
    [getStorageKey, isConfigured, persistTimetablesLocally, supabase]
  );

  loadTimetablesRef.current = loadTimetables;

  useEffect(() => {
    if (ledgerId && isLocalHydrated) {
      loadTimetables(ledgerId);
    }
  }, [ledgerId, isLocalHydrated, loadTimetables]);

  const syncUpsertToCloud = useCallback(
    async (item: LedgerTimetable): Promise<{ ok: boolean; rejected?: boolean; message?: string }> => {
      if (!isConfigured || !supabase || isDemoLedgerId(item.ledger_id)) {
        return { ok: true };
      }
      const cloudRow = serializeTimetableToCloudRow(item);
      const res = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('secure_upsert_ledger_timetable', { p_payload: cloudRow }),
        runFallback: async () => {
          const { error } = await supabase
            .from('ledger_timetables')
            .upsert(cloudRow, { onConflict: 'id' });
          if (error) return { ok: false, error: error.message };
          return { ok: true };
        },
        defaultErrorMessage: '課表雲端儲存失敗',
      });
      if (!res.ok) {
        if (res.reason === 'business_rejected') {
          console.warn('課表雲端儲存遭拒絕:', res.message);
          return { ok: false, rejected: true, message: res.message };
        }
        return { ok: false, message: res.message };
      }
      return { ok: true };
    },
    [isConfigured, supabase]
  );

  const syncDeleteToCloud = useCallback(
    async (timetableId: string, targetLedgerId: string): Promise<{ ok: boolean; rejected?: boolean; message?: string }> => {
      if (!isConfigured || !supabase || isDemoLedgerId(targetLedgerId)) {
        return { ok: true };
      }
      const res = await executeCloudWrite({
        callRpc: () =>
          supabase.rpc('secure_delete_ledger_timetable', { p_timetable_id: timetableId }),
        runFallback: async () => {
          const { error } = await supabase
            .from('ledger_timetables')
            .delete()
            .eq('id', timetableId);
          if (error) return { ok: false, error: error.message };
          return { ok: true };
        },
        defaultErrorMessage: '課表雲端刪除失敗',
      });
      if (!res.ok) {
        if (res.reason === 'business_rejected') {
          console.warn('課表雲端刪除遭拒絕:', res.message);
          return { ok: false, rejected: true, message: res.message };
        }
        return { ok: false, message: res.message };
      }
      return { ok: true };
    },
    [isConfigured, supabase]
  );

  const upsertTimetable = useCallback(
    async (item: LedgerTimetable): Promise<LedgerTimetable> => {
      const targetLedgerId = ledgerId || item.ledger_id;
      const prevTimetables = timetables;
      const nowIso = new Date().toISOString();
      const normalized: LedgerTimetable = {
        ...item,
        id: isValidUUID(item.id) ? item.id : generateUUID(),
        ledger_id: targetLedgerId,
        updated_at: nowIso,
        created_at: item.created_at || nowIso,
      };

      setTimetables((prev) => {
        const idx = prev.findIndex((t) => t.id === normalized.id);
        const next =
          idx >= 0
            ? prev.map((t) => (t.id === normalized.id ? normalized : t))
            : [...prev, normalized];
        const sorted = [...next].sort((a, b) => {
          if (Boolean(a.is_archived) !== Boolean(b.is_archived)) {
            return a.is_archived ? 1 : -1;
          }
          return (a.sort_order ?? 0) - (b.sort_order ?? 0);
        });
        persistTimetablesLocally(targetLedgerId, sorted);
        return sorted;
      });

      const syncRes = await syncUpsertToCloud(normalized);
      if (syncRes.rejected) {
        setTimetables(prevTimetables);
        await persistTimetablesLocally(targetLedgerId, prevTimetables);
      }
      return normalized;
    },
    [ledgerId, timetables, persistTimetablesLocally, syncUpsertToCloud]
  );

  const deleteTimetable = useCallback(
    async (timetableId: string): Promise<boolean> => {
      if (!ledgerId) return false;
      const prevTimetables = timetables;
      setTimetables((prev) => {
        const next = prev.filter((t) => t.id !== timetableId);
        persistTimetablesLocally(ledgerId, next);
        return next;
      });
      const syncRes = await syncDeleteToCloud(timetableId, ledgerId);
      if (syncRes.rejected) {
        setTimetables(prevTimetables);
        await persistTimetablesLocally(ledgerId, prevTimetables);
        return false;
      }
      return true;
    },
    [ledgerId, timetables, persistTimetablesLocally, syncDeleteToCloud]
  );

  const toggleArchiveTimetable = useCallback(
    async (timetableId: string, archived: boolean): Promise<boolean> => {
      const target = timetables.find((t) => t.id === timetableId);
      if (!target) return false;
      await upsertTimetable({ ...target, is_archived: archived });
      return true;
    },
    [timetables, upsertTimetable]
  );

  const duplicateTimetableToNewTerm = useCallback(
    async (
      sourceId: string,
      options: {
        newTitle: string;
        keepAfterSchoolEvents?: boolean;
        clearSchoolGrid?: boolean;
        keepSubjectRules?: boolean;
      }
    ): Promise<LedgerTimetable | null> => {
      const source = timetables.find((t) => t.id === sourceId);
      if (!source) return null;
      const cloned = cloneTimetableForNewTerm(source, {
        ...options,
        sortOrder: timetables.length + 1,
      });
      return upsertTimetable(cloned);
    },
    [timetables, upsertTimetable]
  );

  const upsertDayOverride = useCallback(
    async (
      timetableId: string,
      override: Omit<TimetableDayOverride, 'id'> & { id?: string }
    ): Promise<boolean> => {
      const target = timetables.find((t) => t.id === timetableId);
      if (!target) return false;
      const nextOv: TimetableDayOverride = {
        ...override,
        id: override.id || generateUUID(),
      };
      const existingList = target.day_overrides || [];
      const idx = existingList.findIndex((o) => o.id === nextOv.id);
      const nextOverrides =
        idx >= 0
          ? existingList.map((o) => (o.id === nextOv.id ? nextOv : o))
          : [...existingList, nextOv];
      await upsertTimetable({ ...target, day_overrides: nextOverrides });
      return true;
    },
    [timetables, upsertTimetable]
  );

  const removeDayOverride = useCallback(
    async (timetableId: string, overrideId: string): Promise<boolean> => {
      const target = timetables.find((t) => t.id === timetableId);
      if (!target) return false;
      const nextOverrides = (target.day_overrides || []).filter((o) => o.id !== overrideId);
      await upsertTimetable({ ...target, day_overrides: nextOverrides });
      return true;
    },
    [timetables, upsertTimetable]
  );

  const replaceTimetablesLocally = useCallback(
    async (targetLedgerId: string, nextList: LedgerTimetable[]) => {
      const scoped = nextList.map((t) => ({ ...t, ledger_id: targetLedgerId }));
      if (activeLedgerIdRef.current === targetLedgerId) {
        setTimetables(scoped);
      }
      await persistTimetablesLocally(targetLedgerId, scoped);
    },
    [persistTimetablesLocally]
  );

  return {
    timetables,
    setTimetables,
    loadTimetables,
    loadTimetablesRef,
    upsertTimetable,
    deleteTimetable,
    toggleArchiveTimetable,
    duplicateTimetableToNewTerm,
    upsertDayOverride,
    removeDayOverride,
    replaceTimetablesLocally,
  };
}
