// 按字段定义渲染输入控件 / 只读文本(表头与明细共用)
import { DatePicker, Input, InputNumber, Select, Switch } from 'antd';
import i18n from '../../i18n';
import dayjs from 'dayjs';
import { money, pickName } from '../../utils/format';
import { Masterdata, refLabel } from '../../utils/masterdata';
import { CatalogPicker, CatalogItem } from '../../components/CatalogPicker';
import { expenseAccountItems, itemItems, partnerItems, projectItems } from '../../utils/catalog';
import type { FieldMeta } from './types';

/** 选项多的引用改用目录弹窗(会计科目、往来单位、物料、项目) */
const CATALOG_REFS: Record<string, { title: string; items: (md: Masterdata | undefined, f: FieldMeta) => CatalogItem[] }> = {
  expenseAccount: { title: 'catalog.expenseAccount', items: (md) => expenseAccountItems(md) },
  partner: { title: 'catalog.partner', items: (md, f) => partnerItems(md, f.refFilter?.kind) },
  item: { title: 'catalog.item', items: (md) => itemItems(md) },
  project: { title: 'catalog.project', items: (md) => projectItems(md) },
};

/** 引用字段的下拉选项(按 refFilter 过滤,如只列客户) */
export function refOptions(md: Masterdata | undefined, f: FieldMeta) {
  if (!md) return [];
  const label = (x: { code?: string } & { nameZh: string; nameEn: string }) => `${x.code ? `${x.code} ` : ''}${pickName(x)}`;
  switch (f.ref) {
    case 'partner': return md.partners.filter((p) => !f.refFilter?.kind || p.kinds.includes(f.refFilter.kind)).map((p) => ({ value: p.id, label: label(p) }));
    case 'item': return md.items.map((i) => ({ value: i.id, label: `${label(i)}${i.spec ? ` / ${i.spec}` : ''}` }));
    case 'project': return md.projects.map((p) => ({ value: p.id, label: label(p) }));
    case 'warehouse': return md.warehouses.map((w) => ({ value: w.id, label: label(w) }));
    case 'taxCode': return md.taxCodes.filter((c) => !f.refFilter?.kind || c.kind === f.refFilter.kind).map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }));
    case 'bankAccount': return md.bankAccounts.filter((b) => b.kind === 'bank').map((b) => ({ value: b.id, label: `${label(b)} · ${b.currency}${b.accountNo ? ` · ${b.accountNo}` : ''}` }));
    case 'dept': return md.orgs.filter((o) => o.type === 'dept').map((o) => ({ value: o.id, label: pickName(o) }));
    case 'user': return md.users.map((u) => ({ value: u.id, label: pickName(u) }));
    case 'currency': return md.currencies.map((c) => ({ value: c.code, label: `${c.code}-${pickName(c)}` }));
    case 'expenseAccount': return md.expenseAccounts.filter((a) => a.isLeaf).map((a) => ({ value: a.code, label: `${a.code} ${pickName(a)}` }));
    default: return [];
  }
}

/** 只读显示 */
export function FieldText({ f, value, md, refDoc }: { f: FieldMeta; value: unknown; md?: Masterdata; refDoc?: { docNo: string } }) {
  if (value === null || value === undefined || value === '') return null;
  if (f.ref?.startsWith('doc:')) return <span>{refDoc?.docNo ?? String(value)}</span>;
  if (f.ref) return <span>{refLabel(md, f.ref, value)}</span>;
  if (f.type === 'boolean') return <span>{value ? i18n.t('common.yes') : i18n.t('common.no')}</span>;
  if (f.type === 'money') return <span>{money(value)}</span>;
  if (f.type === 'number') return <span>{Number(value).toLocaleString('en-US', { maximumFractionDigits: f.precision ?? 4 })}</span>;
  if (f.type === 'select') {
    const opt = f.options?.find((o) => o.value === value);
    return <span>{opt ? pickName({ nameZh: opt.labelZh, nameEn: opt.labelEn }) : String(value)}</span>;
  }
  return <span>{String(value)}</span>;
}

/** 可编辑控件;value/onChange 由 Form.Item 或调用方注入 */
export function FieldInput({ f, md, value, onChange, disabled, size, status, placeholder }: {
  f: FieldMeta; md?: Masterdata; value?: unknown; onChange?: (v: unknown) => void; disabled?: boolean; size?: 'small' | 'middle'; status?: 'error'; placeholder?: string;
}) {
  // 只在需要禁用时传 true;传 false 会覆盖表单整体的只读状态
  const common = { disabled: disabled || f.readonly ? true : undefined, size, status, className: 'w-full' };
  switch (f.type) {
    case 'ref':
      if (f.ref && CATALOG_REFS[f.ref]) {
        const c = CATALOG_REFS[f.ref];
        return (
          <CatalogPicker
            items={c.items(md, f)} title={i18n.t(c.title)} value={(value as string) ?? null} onChange={(v) => onChange?.(v)}
            size={size} status={status} disabled={common.disabled}
          />
        );
      }
      return <Select {...common} showSearch allowClear={!f.required} optionFilterProp="label" placeholder={placeholder} value={value ?? undefined} onChange={(v) => onChange?.(v ?? null)} options={refOptions(md, f)} />;
    case 'select':
      return <Select {...common} allowClear={!f.required} value={value ?? undefined} onChange={(v) => onChange?.(v ?? null)} options={f.options?.map((o) => ({ value: o.value, label: pickName({ nameZh: o.labelZh, nameEn: o.labelEn }) }))} />;
    case 'boolean':
      return <Switch disabled={common.disabled} checked={Boolean(value)} onChange={(v) => onChange?.(v)} />;
    case 'date':
      return <DatePicker {...common} value={value ? dayjs(String(value)) : null} onChange={(d) => onChange?.(d ? d.format('YYYY-MM-DD') : null)} />;
    case 'number':
    case 'money':
      return (
        <InputNumber
          {...common} min={0} precision={f.type === 'money' ? 2 : f.precision}
          // 金额显示千分位
          formatter={f.type === 'money' ? (v) => (v === undefined || v === null ? '' : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')) : undefined}
          parser={f.type === 'money' ? (v) => (v ?? '').replace(/,/g, '') as unknown as number : undefined}
          value={value === null || value === undefined || value === '' ? null : Number(value)} onChange={(v) => onChange?.(v)}
        />
      );
    case 'textarea':
      return <Input.TextArea {...common} autoSize={{ minRows: 1, maxRows: 4 }} maxLength={1000} value={(value as string) ?? ''} onChange={(e) => onChange?.(e.target.value)} />;
    default:
      return <Input {...common} maxLength={200} value={(value as string) ?? ''} onChange={(e) => onChange?.(e.target.value)} />;
  }
}
