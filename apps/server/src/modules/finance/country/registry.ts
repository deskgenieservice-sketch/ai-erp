// 国家包注册表:新增一个国家 = 新建 xx.ts 导出 CountryPack,并在这里登记
import { NG_PACK } from './ng';
import type { CountryPack } from './types';

const PACKS: CountryPack[] = [NG_PACK];
const BY_CODE = new Map(PACKS.map((p) => [p.code, p]));

export function countryPack(code: string | null | undefined): CountryPack | null {
  return code ? BY_CODE.get(code.trim().toUpperCase()) ?? null : null;
}

export function countryPacks(): CountryPack[] {
  return PACKS;
}

export const PACK_CODES = PACKS.map((p) => p.code) as [string, ...string[]];
