// 总账页面共用:帐套、会计科目、辅助核算选择
import { Input, Select } from 'antd';
import i18n from '../../i18n';
import { useEffect, useMemo } from 'react';
import { api } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { CatalogPicker } from '../../components/CatalogPicker';
import { accountItems, partnerItems, projectItems } from '../../utils/catalog';
import { Masterdata, userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

export interface BookRow extends Named {
  id: string; code: string; type: 'company' | 'project'; isDefault: boolean; startPeriod: string; closedPeriod: string | null; parentId: string | null; isActive?: boolean;
}
export interface GlAccount extends Named {
  code: string; direction: 'debit' | 'credit'; category: string; isLeaf: boolean; isActive: boolean;
  auxDept: boolean; auxProject: boolean; auxPartner: boolean; auxEmployee: boolean; auxContract: boolean;
}
export type AuxKey = 'deptId' | 'projectId' | 'partnerId' | 'employeeId' | 'contractCode';
export const AUX: { key: AuxKey; need: keyof GlAccount; ref: 'dept' | 'project' | 'partner' | 'user' | null }[] = [
  { key: 'deptId', need: 'auxDept', ref: 'dept' },
  { key: 'projectId', need: 'auxProject', ref: 'project' },
  { key: 'partnerId', need: 'auxPartner', ref: 'partner' },
  { key: 'employeeId', need: 'auxEmployee', ref: 'user' },
  { key: 'contractCode', need: 'auxContract', ref: null },
];

export function useBooks(onDefault?: (id: string) => void) {
  const books = useApi(() => api<BookRow[]>('/finance/books'), []);
  useEffect(() => {
    if (books.data?.length && onDefault) onDefault((books.data.find((b) => b.isDefault) ?? books.data[0]).id);
  }, [books.data]); // eslint-disable-line react-hooks/exhaustive-deps
  return books;
}

export function useAccounts() {
  const res = useApi(() => api<{ items: GlAccount[] }>('/masterdata/admin/account', { query: { pageSize: 200 } }), []);
  const list = useMemo(() => res.data?.items ?? [], [res.data]);
  const byCode = useMemo(() => new Map(list.map((a) => [a.code, a])), [list]);
  const leafOptions = useMemo(
    () => list.filter((a) => a.isLeaf && a.isActive).map((a) => ({ value: a.code, label: `${a.code} ${pickName(a)}` })),
    [list],
  );
  const allOptions = useMemo(() => list.map((a) => ({ value: a.code, label: `${a.code} ${pickName(a)}` })), [list]);
  /** 目录弹窗用:可记账的末级科目(上级科目作目录)/ 全部科目都可选(账簿查询) */
  const leafItems = useMemo(() => accountItems(list, (a) => a.isLeaf && a.isActive), [list]);
  const allItems = useMemo(() => accountItems(list, () => true), [list]);
  return { list, byCode, leafOptions, allOptions, leafItems, allItems, loading: res.loading };
}

export function BookSelect({ books, value, onChange, width = 260 }: { books?: BookRow[]; value?: string; onChange: (v: string) => void; width?: number }) {
  return (
    <Select
      style={{ width }} value={value} onChange={onChange} showSearch optionFilterProp="label"
      // 停用的帐套不出现在选择里
      options={(books ?? []).filter((b) => b.isActive !== false).map((b) => ({ value: b.id, label: `${b.code} ${pickName(b)}` }))}
    />
  );
}

export function auxOptions(md: Masterdata | undefined, ref: 'dept' | 'project' | 'partner' | 'user') {
  if (!md) return [];
  switch (ref) {
    case 'dept': return md.orgs.map((o) => ({ value: o.id, label: pickName(o) }));
    case 'project': return md.projects.map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }));
    case 'partner': return md.partners.map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }));
    case 'user': return md.users.map((u) => ({ value: u.id, label: userLabel(u, md) }));
  }
}

/** 一个辅助核算输入:科目要求时标红必填,不要求时也可选填 */
export function AuxInput({ md, k, value, onChange, required }: {
  md?: Masterdata; k: (typeof AUX)[number]; value?: string | null; onChange: (v: string | null) => void; required: boolean;
}) {
  const status = required && !value ? 'error' as const : undefined;
  if (!k.ref) return <Input size="small" style={{ width: 120 }} status={status} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />;
  // 往来单位、项目数量多,用目录弹窗
  if (k.ref === 'partner' || k.ref === 'project') {
    return (
      <CatalogPicker
        size="small" style={{ width: 170 }} status={status} value={value ?? null} onChange={onChange}
        items={k.ref === 'partner' ? partnerItems(md) : projectItems(md)} title={i18n.t(k.ref === 'partner' ? 'catalog.partner' : 'catalog.project')}
      />
    );
  }
  return (
    <Select
      allowClear showSearch optionFilterProp="label" size="small" style={{ width: 150 }} status={status}
      value={value ?? undefined} options={auxOptions(md, k.ref)} onChange={(v) => onChange(v ?? null)}
    />
  );
}
