// 开通引导:接口类型与进度(后端 apps/server/src/modules/setup)
import { useEffect, useState } from 'react';
import { api } from '../../api/client';

export type StepKey = 'company' | 'modules' | 'depts' | 'positions' | 'people' | 'finance';
export const STEP_KEYS: StepKey[] = ['company', 'modules', 'depts', 'positions', 'people', 'finance'];
export type SetupMode = 'recommended' | 'custom' | 'later';

export interface SetupStatus {
  needed: boolean;
  state: 'pending' | 'done';
  mode?: SetupMode | null;
  doneCount?: number;
  total?: number;
  steps?: { key: StepKey; done: boolean; skipped: boolean }[];
  company?: { id: string; code: string; nameZh: string; nameEn: string; country: string | null; industries: string[]; modules: string[] };
  book?: { id: string; code: string; baseCurrency: string | null; startPeriod: string } | null;
  countries?: { code: string; currency: string }[];
  /** 下属公司(直属顶级公司),各自独立帐套 */
  subsidiaries?: { id: string; code: string; nameZh: string; nameEn: string; country: string | null; baseCurrency: string | null; depts: number }[];
  counts?: { depts: number; positions: number; positionsWithoutRoles: number; people: number; deptsWithoutLeader: number; threeAdmins: number; bankAccounts: number };
}

export interface TplPosition { code: string; nameZh: string; nameEn: string; duty: string; level: string; exists: boolean; roles: string[] }
export interface TplDept { code: string; nameZh: string; nameEn: string; function: string; exists: boolean; positions: TplPosition[] }

/** 引导进度变化时通知顶部提示条等刷新 */
const listeners = new Set<() => void>();
export function notifySetupChanged() { listeners.forEach((f) => f()); }

/** 读取进度;没有管理组织权限的人后端直接返回 needed = false */
export function useSetupStatus(enabled = true) {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((x) => x + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api<SetupStatus>('/setup/status').then((s) => { if (alive) setStatus(s); }).catch(() => { if (alive) setStatus(null); });
    return () => { alive = false; };
  }, [enabled, tick]);
  return { status, reload: () => setTick((x) => x + 1) };
}
