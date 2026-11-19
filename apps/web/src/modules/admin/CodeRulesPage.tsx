// 编码规则:项目/合同/往来单位/物料/单据等编码的前缀、日期段与流水位数
import { SaveOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Input, InputNumber, Select, Space, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

type DatePart = 'yyyy' | 'yyyyMM' | 'yyyyMMdd' | 'none';
interface RuleRow extends Named { key: string; prefix: string; datePart: DatePart; seqWidth: number }
type RuleValue = Pick<RuleRow, 'prefix' | 'datePart' | 'seqWidth'>;

const DATE_PARTS: DatePart[] = ['yyyy', 'yyyyMM', 'yyyyMMdd', 'none'];

/** 按今天日期拼出示例编码,如 PJ20260001 */
function example(r: RuleValue): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const y = String(d.getFullYear());
  const date = r.datePart === 'yyyy' ? y : r.datePart === 'yyyyMM' ? y + p(d.getMonth() + 1) : r.datePart === 'yyyyMMdd' ? y + p(d.getMonth() + 1) + p(d.getDate()) : '';
  return `${r.prefix}${date}${'1'.padStart(r.seqWidth, '0')}`;
}

export default function CodeRulesPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { data, loading, reload } = useApi(() => api<RuleRow[]>('/system/code-rules'), []);
  const [rules, setRules] = useState<Record<string, RuleValue>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) setRules(Object.fromEntries(data.map((r) => [r.key, { prefix: r.prefix, datePart: r.datePart, seqWidth: r.seqWidth }])));
  }, [data]);

  const patch = (key: string, p: Partial<RuleValue>) => setRules((s) => ({ ...s, [key]: { ...s[key], ...p } }));

  // 只提交改动过的规则
  const changed = (data ?? []).filter((r) => {
    const v = rules[r.key];
    return v && (v.prefix !== r.prefix || v.datePart !== r.datePart || v.seqWidth !== r.seqWidth);
  });
  const invalid = changed.some((r) => !/^[A-Za-z]{1,10}$/.test(rules[r.key].prefix) || !rules[r.key].seqWidth);

  const save = async () => {
    setSaving(true);
    try {
      await api('/system/code-rules', {
        method: 'PUT',
        body: Object.fromEntries(changed.map((r) => [r.key, rules[r.key]])),
      });
      message.success(t('common.saved'));
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<RuleRow> = [
    { title: t('crule.name'), width: 200, render: (_, r) => pickName(r) },
    { title: t('crule.key'), dataIndex: 'key', width: 140 },
    {
      title: t('crule.prefix'), width: 140,
      render: (_, r) => {
        const v = rules[r.key]?.prefix ?? '';
        return <Input value={v} maxLength={10} status={/^[A-Za-z]{1,10}$/.test(v) ? undefined : 'error'} onChange={(e) => patch(r.key, { prefix: e.target.value.trim().toUpperCase() })} />;
      },
    },
    {
      title: t('crule.datePart'), width: 200,
      render: (_, r) => (
        <Select
          style={{ width: 180 }} value={rules[r.key]?.datePart} onChange={(v) => patch(r.key, { datePart: v })}
          options={DATE_PARTS.map((d) => ({ value: d, label: t(`crule.${d}`) }))}
        />
      ),
    },
    {
      title: t('crule.seqWidth'), width: 140,
      render: (_, r) => <InputNumber min={3} max={8} precision={0} value={rules[r.key]?.seqWidth} onChange={(v) => v && patch(r.key, { seqWidth: v })} />,
    },
    { title: t('crule.example'), render: (_, r) => (rules[r.key] ? <code>{example(rules[r.key])}</code> : '') },
  ];

  return (
    <Card size="small" title={t('crule.title')} extra={<Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!changed.length || invalid} onClick={save}>{t('common.save')}</Button>}>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Alert type="info" showIcon title={t('crule.note')} />
        <Table<RuleRow> rowKey="key" size="middle" loading={loading} dataSource={data} columns={columns} pagination={false} scroll={{ x: 'max-content' }} />
      </Space>
    </Card>
  );
}
