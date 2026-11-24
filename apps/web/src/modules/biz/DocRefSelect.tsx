// 可编辑的单据引用(如入库单选择材料需用计划):列出有权查看的已审批单据,refFilter 里的 '@字段' 取本单表单值过滤(如同一项目)
import { Select } from 'antd';
import type { FormInstance } from 'antd';
import { Form } from 'antd';
import { api } from '../../api/client';
import { useApi } from '../../utils/useApi';
import type { FieldMeta } from './types';

type Row = Record<string, unknown> & { id: string; docNo: string };

export function DocRefSelect({ f, form, value, onChange, disabled }: { f: FieldMeta; form: FormInstance; value?: string | null; onChange?: (v: string | null) => void; disabled?: boolean }) {
  const type = f.ref!.slice(4);
  const filters = Object.entries((f.refFilter ?? {}) as Record<string, string>);
  // 只支持一个 '@字段' 过滤(够用:按项目)
  const watchKey = filters.find(([, v]) => v.startsWith('@'))?.[1].slice(1) ?? '_none';
  const watched = Form.useWatch(watchKey, { form, preserve: true });
  const { data } = useApi(() => api<{ items: Row[] }>(`/biz/${type}`, { query: { status: 'approved', pageSize: 200 } }).then((r) => r.items), [type]);
  // 固定值按字符串比较(refFilter 里布尔写成 'false' 等)
  const rows = (data ?? []).filter((r) => filters.every(([k, v]) => (v.startsWith('@') ? !watched || r[k] === watched : String(r[k]) === v)));
  const title = (r: Row) => [r.planName, r.version, r.contractNo, r.title].find((x) => typeof x === 'string' && x) as string | undefined;
  return (
    <Select allowClear showSearch optionFilterProp="label" className="w-full" disabled={disabled} value={value ?? undefined}
      onChange={(v) => onChange?.(v ?? null)}
      options={rows.map((r) => ({ value: r.id, label: `${r.docNo}${title(r) ? ` ${title(r)}` : ''}` }))} />
  );
}
