// 物流节点面板(挂在已审批的采购订单 / 发货单页面):时间线 + 「记录节点」小表单 + 更正物流信息
//   节点:订舱 → 装柜 → 开船 → 到港 → 清关放行 → 送达;同一节点可重复记(分批到港)
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, DatePicker, Form, Input, Modal, Popconfirm, Select, Space, Tag, Timeline, Typography } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { DocSection } from '../../components/DocSection';
import { useApi } from '../../utils/useApi';

export const SHIP_NODES = ['booked', 'loaded', 'departed', 'arrived', 'cleared', 'delivered'] as const;
export const NODE_COLOR: Record<string, string> = { booked: 'gray', loaded: 'gray', departed: 'blue', arrived: 'green', cleared: 'green', delivered: 'green' };

interface Ev {
  id: string; node: string; at: string; location: string | null; note: string | null; createdByNameZh: string; createdByNameEn: string; canDelete: boolean;
}

export interface ShipInfo {
  blNo?: string | null; vessel?: string | null; destPort?: string | null; etd?: string | null; eta?: string | null; atd?: string | null; ata?: string | null; customsDeclNo?: string | null;
}

interface Props {
  docType: 'purchase_order' | 'delivery_note';
  id: string;
  info: ShipInfo;
  refreshKey?: number;
  /** 记节点 / 改信息后通知页面重新加载单据(实际开船 / 到港日会回写) */
  onChanged?: () => void;
}

export function ShipmentPanel({ docType, id, info, refreshKey, onChanged }: Props) {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const { data, reload } = useApi(() => api<{ canRecord: boolean; events: Ev[] }>(`/trade/shipments/${docType}/${id}/events`), [docType, id, refreshKey]);
  const [open, setOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ node: string; at: Dayjs; location?: string; note?: string }>();
  const [infoForm] = Form.useForm<{ blNo?: string; vessel?: string; destPort?: string; etd?: Dayjs | null; eta?: Dayjs | null; customsDeclNo?: string }>();
  const en = i18n.language.startsWith('en');

  const done = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await reload();
      onChanged?.();
      return true;
    } catch (e) {
      message.error((e as ApiError).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    const v = await form.validateFields();
    const ok = await done(() => api(`/trade/shipments/${docType}/${id}/events`, { body: { node: v.node, at: v.at.format('YYYY-MM-DD'), location: v.location ?? null, note: v.note ?? null } }));
    if (ok) { setOpen(false); message.success(t('common.saved')); }
  };

  const submitInfo = async () => {
    const v = await infoForm.validateFields();
    const body = {
      blNo: v.blNo ?? null, vessel: v.vessel ?? null, destPort: v.destPort ?? null,
      etd: v.etd ? v.etd.format('YYYY-MM-DD') : null, eta: v.eta ? v.eta.format('YYYY-MM-DD') : null,
      ...(docType === 'delivery_note' ? { customsDeclNo: v.customsDeclNo ?? null } : {}),
    };
    const ok = await done(() => api(`/trade/shipments/${docType}/${id}/info`, { method: 'PUT', body }));
    if (ok) { setInfoOpen(false); message.success(t('common.saved')); }
  };

  const today = dayjs().format('YYYY-MM-DD');
  const late = !!info.eta && info.eta < today && !data?.events.some((e) => e.node === 'arrived');

  return (
    <DocSection
      title={t('ship.title')}
      extra={data?.canRecord ? (
        <Space size={6} onClick={(e) => e.stopPropagation()}>
          <Button size="small" icon={<EditOutlined />} onClick={() => {
            infoForm.setFieldsValue({
              blNo: info.blNo ?? undefined, vessel: info.vessel ?? undefined, destPort: info.destPort ?? undefined,
              etd: info.etd ? dayjs(info.etd) : null, eta: info.eta ? dayjs(info.eta) : null, customsDeclNo: info.customsDeclNo ?? undefined,
            });
            setInfoOpen(true);
          }}>{t('ship.editInfo')}</Button>
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => { form.setFieldsValue({ node: undefined, at: dayjs(), location: undefined, note: undefined }); setOpen(true); }}>{t('ship.record')}</Button>
        </Space>
      ) : null}
    >
      <div className="mb-2">
        <Space size={[16, 4]} wrap>
          {([['blNo', 'ship.blNo'], ['vessel', 'ship.vessel'], ['destPort', 'ship.destPort'], ['etd', 'ship.etd'], ['atd', 'ship.atd'], ['eta', 'ship.eta'], ['ata', 'ship.ata']] as const).map(([k, label]) => (
            <span key={k}><Typography.Text type="secondary">{t(label)}:</Typography.Text> {info[k] || '—'}</span>
          ))}
          {late && <Tag color="red">{t('ship.overdue')}</Tag>}
        </Space>
      </div>
      {data?.events.length ? (
        <Timeline
          items={data.events.map((e) => ({
            color: NODE_COLOR[e.node] ?? 'gray',
            content: (
              <div>
                <Space size={8} wrap>
                  <b>{t(`ship.node.${e.node}`)}</b>
                  <span>{e.at}</span>
                  {e.location && <span>{e.location}</span>}
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{en ? e.createdByNameEn || e.createdByNameZh : e.createdByNameZh}</Typography.Text>
                  {e.canDelete && (
                    <Popconfirm title={t('common.confirmDelete')} onConfirm={() => done(() => api(`/trade/shipments/events/${e.id}`, { method: 'DELETE' }))}>
                      <Button type="link" size="small" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} />
                    </Popconfirm>
                  )}
                </Space>
                {e.note && <div className="text-gray-500" style={{ fontSize: 12 }}>{e.note}</div>}
              </div>
            ),
          }))}
        />
      ) : <Typography.Text type="secondary">{t('ship.empty')}</Typography.Text>}

      <Modal title={t('ship.record')} open={open} onCancel={() => setOpen(false)} onOk={submit} confirmLoading={busy} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="node" label={t('ship.nodeLabel')} rules={[{ required: true, message: t('common.required') }]}>
            <Select options={SHIP_NODES.map((n) => ({ value: n, label: t(`ship.node.${n}`) }))} />
          </Form.Item>
          <Form.Item name="at" label={t('ship.at')} rules={[{ required: true, message: t('common.required') }]}>
            <DatePicker className="w-full" allowClear={false} />
          </Form.Item>
          <Form.Item name="location" label={t('ship.location')}><Input maxLength={100} /></Form.Item>
          <Form.Item name="note" label={t('ship.note')}><Input.TextArea maxLength={300} showCount autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        </Form>
      </Modal>

      <Modal title={t('ship.editInfo')} open={infoOpen} onCancel={() => setInfoOpen(false)} onOk={submitInfo} confirmLoading={busy} destroyOnHidden>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ship.infoTip')}</Typography.Paragraph>
        <Form form={infoForm} layout="vertical" preserve={false}>
          <Form.Item name="blNo" label={t('ship.blNo')}><Input maxLength={60} /></Form.Item>
          <Form.Item name="vessel" label={t('ship.vessel')}><Input maxLength={100} /></Form.Item>
          <Form.Item name="destPort" label={t('ship.destPort')}><Input maxLength={100} /></Form.Item>
          <Form.Item name="etd" label={t('ship.etd')}><DatePicker className="w-full" /></Form.Item>
          <Form.Item name="eta" label={t('ship.eta')}><DatePicker className="w-full" /></Form.Item>
          {docType === 'delivery_note' && <Form.Item name="customsDeclNo" label={t('ship.customsDeclNo')}><Input maxLength={60} /></Form.Item>}
        </Form>
      </Modal>
    </DocSection>
  );
}
