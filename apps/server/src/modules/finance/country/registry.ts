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

/** 资本免税额类别(取国家包 capitalAllowance 分组下 caRate_ 参数),所有国家包合并 */
export function capitalClasses(): { key: string; nameZh: string; nameEn: string; rateParam: string }[] {
  return PACKS.flatMap((p) => p.params.filter((d) => d.group === 'capitalAllowance' && d.key.startsWith('caRate_')))
    .map((d) => ({ key: d.key.slice('caRate_'.length), nameZh: d.nameZh.replace(/^.*[::]/, ''), nameEn: d.nameEn.replace(/^.*: /, ''), rateParam: d.key }));
}

export const PACK_CODES = PACKS.map((p) => p.code) as [string, ...string[]];
