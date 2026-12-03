// 工资设置:尼日利亚 PAYE 税档与各项费率、中国个税预扣率表(存 Setting payroll:params)
import { Alert, App, Button, Card, Form, InputNumber, Select, Space, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useApi } from '../../utils/useApi';

interface Params {
  ng: { bands: { upTo: number | null; rate: number }[]; rentReliefRate: number; rentReliefCap: number; pensionEERate: number; pensionERRate: number; nhfRate: number; nsitfRate: number };
  cn: { monthlyThreshold: number; brackets: { upTo: number | null; rate: number; quick: number }[] };
  /** 考勤接工资(ARCHITECTURE §25) */
  attendance: { dayBasis: 'should' | 'fixed'; fixedDays: number; hoursPerDay: number; otRates: { weekday: number; restday: number; holiday: number }; deductAbsence: boolean };
}

const RATE_FIELDS = ['rentReliefRate', 'pensionEERate', 'pensionERRate', 'nhfRate', 'nsitfRate'] as const;

/** 税档编辑表:最后一档上限留空 */
function Bands({ name, withQuick }: { name: string[]; withQuick?: boolean }) {
  const { t } = useTranslation();
  return (
    <Form.List name={name}>
      {(fields, { add, remove }) => (
        <>
          {fields.map((f, i) => (
            <Space key={f.key} align="baseline" style={{ display: 'flex' }}>
              <Form.Item name={[f.name, 'upTo']} label={i === 0 ? t('payroll.upTo') : undefined} tooltip={i === 0 ? t('payroll.upToOpen') : undefined}>
                <InputNumber min={0} precision={2} style={{ width: 200 }} placeholder={t('payroll.upToOpen')} />
              </Form.Item>
              <Form.Item name={[f.name, 'rate']} label={i === 0 ? t('payroll.rate') : undefined} rules={[{ required: true }]}>
                <InputNumber min={0} max={100} precision={2} style={{ width: 120 }} />
              </Form.Item>
              {withQuick && (
                <Form.Item name={[f.name, 'quick']} label={i === 0 ? t('payroll.quick') : undefined} rules={[{ required: true }]}>
                  <InputNumber min={0} precision={2} style={{ width: 140 }} />
                </Form.Item>
              )}
              <Button type="link" danger disabled={fields.length <= 1} onClick={() => remove(f.name)}>{t('payroll.removeBand')}</Button>
            </Space>
          ))}
          <Button onClick={() => add({ upTo: null, rate: 0, ...(withQuick ? { quick: 0 } : {}) })}>{t('payroll.addBand')}</Button>
        </>
      )}
    </Form.List>
  );
}

export default function PayrollSettingsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [form] = Form.useForm<Params>();
  const params = useApi(() => api<Params>('/payroll/params'), []);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (params.data) form.setFieldsValue(params.data); }, [params.data, form]);

  const save = async () => {
    const v = await form.validateFields();
    // 空值统一成 null(最后一档上限留空)
    const norm = <T extends { upTo?: number | null }>(b: T) => ({ ...b, upTo: b.upTo ?? null });
    setSaving(true);
    try {
      await api('/payroll/params', { method: 'PUT', body: { ng: { ...v.ng, bands: v.ng.bands.map(norm) }, cn: { ...v.cn, brackets: v.cn.brackets.map(norm) }, attendance: v.attendance } });
      message.success(t('payroll.saved'));
      void params.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    try {
      form.setFieldsValue(await api<Params>('/payroll/params/defaults'));
      message.info(t('payroll.resetDone'));
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  return (
    <div style={{ maxWidth: 760 }}>
      <Alert type="info" showIcon style={{ marginBottom: 16 }} title={t('payroll.settingsNote')} />
      <Form form={form} layout="vertical" disabled={params.loading}>
        <Card title={t('payroll.ngTitle')} style={{ marginBottom: 16 }}>
          <Form.Item label={t('payroll.bands')} required><Bands name={['ng', 'bands']} /></Form.Item>
          <Space wrap size="large">
            {RATE_FIELDS.map((k) => (
              <Form.Item key={k} name={['ng', k]} label={t(`payroll.${k}`)} rules={[{ required: true }]}><InputNumber min={0} max={100} precision={2} style={{ width: 160 }} /></Form.Item>
            ))}
            <Form.Item name={['ng', 'rentReliefCap']} label={t('payroll.rentReliefCap')} rules={[{ required: true }]}><InputNumber min={0} precision={2} style={{ width: 160 }} /></Form.Item>
          </Space>
        </Card>
        <Card title={t('payroll.cnTitle')} style={{ marginBottom: 16 }}>
          <Form.Item name={['cn', 'monthlyThreshold']} label={t('payroll.monthlyThreshold')} rules={[{ required: true }]}><InputNumber min={0} precision={2} style={{ width: 160 }} /></Form.Item>
          <Form.Item label={t('payroll.cnBrackets')} required><Bands name={['cn', 'brackets']} withQuick /></Form.Item>
        </Card>
        <Card title={t('attendance.pay.attendancePay')} style={{ marginBottom: 16 }}>
          <Space wrap size="large" align="start">
            <Form.Item name={['attendance', 'dayBasis']} label={t('attendance.pay.dayBasis')} rules={[{ required: true }]}>
              <Select style={{ width: 260 }} options={[{ value: 'should', label: t('attendance.pay.dayBasisShould') }, { value: 'fixed', label: t('attendance.pay.dayBasisFixed') }]} />
            </Form.Item>
            <Form.Item name={['attendance', 'fixedDays']} label={t('attendance.pay.fixedDays')} rules={[{ required: true }]}><InputNumber min={1} max={31} precision={2} style={{ width: 140 }} /></Form.Item>
            <Form.Item name={['attendance', 'hoursPerDay']} label={t('attendance.pay.hoursPerDay')} rules={[{ required: true }]}><InputNumber min={1} max={24} precision={1} style={{ width: 140 }} /></Form.Item>
          </Space>
          <Space wrap size="large" align="start">
            {(['weekday', 'restday', 'holiday'] as const).map((k) => (
              <Form.Item key={k} name={['attendance', 'otRates', k]} label={t(`attendance.pay.ot${k[0].toUpperCase()}${k.slice(1)}`)} rules={[{ required: true }]}><InputNumber min={0} max={10} precision={2} style={{ width: 140 }} /></Form.Item>
            ))}
            <Form.Item name={['attendance', 'deductAbsence']} label={t('attendance.pay.deductAbsence')} valuePropName="checked"><Switch /></Form.Item>
          </Space>
        </Card>
        <Space>
          <Button type="primary" loading={saving} onClick={save}>{t('payroll.save')}</Button>
          <Button onClick={reset}>{t('payroll.reset')}</Button>
        </Space>
      </Form>
    </div>
  );
}
