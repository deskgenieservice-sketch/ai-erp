// 打印模板:按单据类型配置打印标题、纸张方向、要隐藏的表头字段与明细列、签字栏、页眉 / 页脚说明
import { PrinterOutlined, UndoOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, Empty, Form, Input, Menu, Popconfirm, Radio, Row, Select, Space, Switch, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface DocTypeRow extends Named { docType: string; customized: boolean }
interface Tpl {
  title: string | null; orientation: 'portrait' | 'landscape'; showApprovals: boolean; showAmountInWords: boolean;
  hiddenFields: string[]; hiddenColumns: string[]; signatures: string[]; headerNote: string | null; footerNote: string | null;
}
interface MetaField { key: string; labelZh: string; labelEn: string }
interface Meta extends Named { fields: MetaField[]; lineColumns: MetaField[] }

export default function PrintTemplatesPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [form] = Form.useForm<Tpl>();
  const list = useApi(() => api<DocTypeRow[]>('/system/print-templates'), []);
  const [docType, setDocType] = useState<string>();
  const tpl = useApi(() => (docType ? api<Tpl>(`/print-templates/${docType}`) : Promise.resolve(undefined)), [docType]);
  const meta = useApi(() => (docType ? api<Meta>(`/biz/${docType}/meta`) : Promise.resolve(undefined)), [docType]);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (tpl.data) form.setFieldsValue(tpl.data); }, [tpl.data, form]);
  useEffect(() => { if (!docType && list.data?.length) setDocType(list.data[0].docType); }, [list.data, docType]);

  const opt = (f: MetaField) => ({ value: f.key, label: pickName({ nameZh: f.labelZh, nameEn: f.labelEn }) });

  const save = async () => {
    if (!docType) return;
    setSaving(true);
    try {
      await api(`/system/print-templates/${docType}`, { method: 'PUT', body: await form.validateFields() });
      message.success(t('common.saved'));
      await list.reload();
    } catch (e) { if (e instanceof ApiError) message.error(e.message); } finally { setSaving(false); }
  };

  const reset = async () => {
    if (!docType) return;
    await api(`/system/print-templates/${docType}`, { method: 'DELETE' });
    message.success(t('ptpl.resetDone'));
    await Promise.all([list.reload(), tpl.reload()]);
  };

  return (
    <Row gutter={12}>
      <Col xs={24} md={7}>
        <Card size="small" className="erp-side-list" title={<span><PrinterOutlined /> {t('menu.printTemplates')}</span>} loading={list.loading}>
          <Menu
            mode="inline" style={{ borderInlineEnd: 'none' }} selectedKeys={docType ? [docType] : []} onClick={({ key }) => setDocType(key)}
            items={(list.data ?? []).map((d) => ({
              key: d.docType,
              label: <span className="flex items-center justify-between gap-2"><span>{pickName(d)}</span>{d.customized && <Tag color="blue">{t('ptpl.customized')}</Tag>}</span>,
            }))}
          />
        </Card>
      </Col>
      <Col xs={24} md={17}>
        <Card
          size="small" title={meta.data ? pickName(meta.data) : ''} loading={tpl.loading || meta.loading}
          extra={docType && (
            <Space>
              <Popconfirm title={t('ptpl.resetConfirm')} onConfirm={reset}><Button icon={<UndoOutlined />}>{t('ptpl.reset')}</Button></Popconfirm>
              <Button type="primary" loading={saving} onClick={save}>{t('common.save')}</Button>
            </Space>
          )}
        >
          {!docType ? <Empty /> : (
            <Form form={form} layout="vertical">
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ptpl.hint')}</Typography.Paragraph>
              <Row gutter={16}>
                <Col xs={24} md={12}><Form.Item name="title" label={t('ptpl.title')}><Input maxLength={60} placeholder={meta.data ? pickName(meta.data) : ''} /></Form.Item></Col>
                <Col xs={24} md={12}>
                  <Form.Item name="orientation" label={t('ptpl.orientation')}>
                    <Radio.Group options={[{ value: 'portrait', label: t('ptpl.portrait') }, { value: 'landscape', label: t('ptpl.landscape') }]} />
                  </Form.Item>
                </Col>
                <Col xs={12} md={6}><Form.Item name="showApprovals" label={t('ptpl.showApprovals')} valuePropName="checked"><Switch /></Form.Item></Col>
                <Col xs={12} md={6}><Form.Item name="showAmountInWords" label={t('ptpl.showAmountInWords')} valuePropName="checked"><Switch /></Form.Item></Col>
                <Col span={24}>
                  <Form.Item name="hiddenFields" label={t('ptpl.hiddenFields')}>
                    <Select
                      mode="multiple" allowClear
                      options={[
                        // 内置表头字段(币种、汇率、金额、备注)也可以隐藏
                        ...['currency', 'rate', 'totalAmount', 'baseAmount', 'remark'].map((k) => ({ value: k, label: t(`biz.${k === 'currency' ? 'currency' : k}`) })),
                        ...(meta.data?.fields ?? []).map(opt),
                      ]}
                    />
                  </Form.Item>
                </Col>
                <Col span={24}>
                  <Form.Item name="hiddenColumns" label={t('ptpl.hiddenColumns')}>
                    <Select mode="multiple" allowClear options={(meta.data?.lineColumns ?? []).map(opt)} disabled={!meta.data?.lineColumns.length} />
                  </Form.Item>
                </Col>
                <Col span={24}>
                  <Form.Item name="signatures" label={t('ptpl.signatures')} extra={t('ptpl.signaturesHint')}>
                    <Select mode="tags" maxCount={8} tokenSeparators={[',', ',']} open={false} />
                  </Form.Item>
                </Col>
                <Col span={24}><Form.Item name="headerNote" label={t('ptpl.headerNote')}><Input maxLength={200} /></Form.Item></Col>
                <Col span={24}><Form.Item name="footerNote" label={t('ptpl.footerNote')}><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item></Col>
              </Row>
            </Form>
          )}
        </Card>
      </Col>
    </Row>
  );
}
