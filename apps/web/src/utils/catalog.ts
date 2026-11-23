// 目录选择器(CatalogPicker)的数据构造:会计科目按上下级成树;往来单位 / 物料 / 项目按列表
import type { CatalogItem } from '../components/CatalogPicker';
import { pickName } from './format';
import type { Masterdata } from './masterdata';

interface AccountLike { code: string; nameZh: string; nameEn: string; parentCode?: string | null; isLeaf?: boolean }

/** 会计科目树:可选的科目由 pick 决定;只保留有可选下级的上级科目作为目录节点 */
export function accountItems<T extends AccountLike>(list: T[], pick: (a: T) => boolean): CatalogItem[] {
  const byCode = new Map(list.map((a) => [a.code, a]));
  const parentOf = (a: AccountLike) => a.parentCode ?? (a.code.includes('.') ? a.code.slice(0, a.code.lastIndexOf('.')) : null);
  const keep = new Set<string>();
  for (const a of list) {
    if (!pick(a)) continue;
    let cur: AccountLike | undefined = a;
    while (cur && !keep.has(cur.code)) { keep.add(cur.code); const p = parentOf(cur); cur = p ? byCode.get(p) : undefined; }
  }
  // 科目表按编码排序(接口可能先给末级、后给上级,或按录入次序)
  return list.filter((a) => keep.has(a.code)).sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true })).map((a) => ({ value: a.code, code: a.code, name: pickName(a), parent: parentOf(a), selectable: pick(a) }));
}

/** 报销 / 业务支付的费用科目(可报销的末级会计科目,上级科目作目录) */
export const expenseAccountItems = (md?: Masterdata) => accountItems(md?.expenseAccounts ?? [], (a) => a.isLeaf !== false);

export function partnerItems(md?: Masterdata, kind?: string): CatalogItem[] {
  return (md?.partners ?? []).filter((p) => !kind || p.kinds.includes(kind))
    .map((p) => ({ value: p.id, code: p.code, name: pickName(p), extra: p.country ?? undefined }));
}

export function itemItems(md?: Masterdata): CatalogItem[] {
  return (md?.items ?? []).map((i) => ({ value: i.id, code: i.code, name: pickName(i), extra: [i.spec, i.uom].filter(Boolean).join(' / ') }));
}

export function projectItems(md?: Masterdata, filter?: (p: Masterdata['projects'][number]) => boolean): CatalogItem[] {
  return (md?.projects ?? []).filter((p) => !filter || filter(p)).map((p) => ({ value: p.id, code: p.code, name: pickName(p) }));
}
