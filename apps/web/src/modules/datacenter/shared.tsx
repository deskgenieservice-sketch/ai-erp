// 数据中心公共件:类型、区间筛选、保存为报表、导出 CSV 按钮、图表配色
import { DownloadOutlined, SaveOutlined } from '@ant-design/icons';
import { App, Button, DatePicker, Form, Input, Modal, Select, Switch, theme } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { exportCsv } from '../../utils/csv';
import { useMasterdata } from '../../utils/masterdata';
import { DOC_ROUTES } from '..';

export interface Stat { key: string; label: string; count: number; baseAmount: string | number }
export type Range = [Dayjs, Dayjs];
export type ReportKind = 'events' | 'asof' | 'efficiency' | 'hr' | 'ai' | 'ledger' | 'ask';

export const fmt = (d: Dayjs) => d.format('YYYY-MM-DD');
/** 默认区间:本年初到今天 */
export const yearRange = (): Range => [dayjs().startOf('year'), dayjs()];
/** 把已保存配置里的 from/to 还原成区间,缺省回落本年 */
export const rangeOf = (cfg?: { from?: string; to?: string }): Range => (cfg?.from && cfg?.to ? [dayjs(cfg.from), dayjs(cfg.to)] : yearRange());

/** 同一页统一配色:主色打头,其余用于饼图等多类别 */
export function usePalette() {
  const { token } = theme.useToken();
  return [token.colorPrimary, '#36cfc9', '#faad14', '#9254de', '#ff7a45', '#73d13d', '#597ef7', '#f759ab'];
}

/** 本位币代码(金额口径) */
export function useBaseCode() {
  const md = useMasterdata();
  return md?.currencies.find((c) => c.isBase)?.code ?? '';
}

/** 单据类型多选项:取已注册的单据详情路由里的类型 */
export function useDocTypeOptions() {
  const { t } = useTranslation();
  return Object.keys(DOC_ROUTES).map((k) => ({ value: k, label: t(`doctype.${k}`, { defaultValue: k }) }));
}

export function RangeFilter({ value, onChange }: { value: Range; onChange: (v: Range) => void }) {
  return (
    <DatePicker.RangePicker
      allowClear={false} value={value} style={{ maxWidth: '100%' }}
      onChange={(v) => { if (v?.[0] && v?.[1]) onChange([v[0], v[1]]); }}
    />
  );
}

export function ExportButton({ file, head, rows, disabled }: { file: string; head: string[]; rows: unknown[][]; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <Button icon={<DownloadOutlined />} disabled={disabled || !rows.length} onClick={() => exportCsv(`${file}-${dayjs().format('YYYYMMDD')}.csv`, head, rows)}>
      {t('p6.exportCsv')}
    </Button>
  );
}

/** 保存为报表:名称、是否共享、订阅频率 */
export function SaveReportButton({ kind, config }: { kind: ReportKind; config: Record<string, unknown> }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ name: string; shared: boolean; schedule: string }>();

  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await api('/data-center/reports', { body: { name: v.name.trim(), kind, config, shared: !!v.shared, schedule: v.schedule } });
      message.success(t('p6.saved'));
      setOpen(false);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button icon={<SaveOutlined />} onClick={() => { form.resetFields(); setOpen(true); }}>{t('p6.saveReport')}</Button>
      <Modal title={t('p6.saveReport')} open={open} onCancel={() => setOpen(false)} onOk={submit} confirmLoading={busy} destroyOnHidden>
        <Form form={form} layout="vertical" initialValues={{ shared: false, schedule: 'none' }}>
          <Form.Item name="name" label={t('p6.rptName')} rules={[{ required: true, whitespace: true }, { max: 60 }]}><Input maxLength={60} /></Form.Item>
          <Form.Item name="shared" label={t('p6.rptShared')} valuePropName="checked" extra={t('p6.rptSharedTip')}><Switch /></Form.Item>
          <Form.Item name="schedule" label={t('p6.rptSchedule')} extra={t('p6.rptScheduleTip')}>
            <Select options={[{ value: 'none', label: t('p6.sched.none') }, { value: 'weekly', label: t('p6.sched.weekly') }, { value: 'monthly', label: t('p6.sched.monthly') }]} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
