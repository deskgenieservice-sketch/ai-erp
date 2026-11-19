// 主题与品牌定制:改动实时预览整个系统,保存后全员生效
import { CheckOutlined, SaveOutlined, UndoOutlined } from '@ant-design/icons';
import {
  Alert, App, Button, Card, Col, ColorPicker, Form, Input, InputNumber, Row, Segmented, Slider, Space, Switch, Table, Tag,
} from 'antd';
import type { Color } from 'antd/es/color-picker';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { PRESETS, ThemeConfig, useTheme } from '../../theme/ThemeProvider';
import { pickName } from '../../utils/format';

export default function ThemeSettingsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { saved, setSaved, setPreview, theme } = useTheme();
  const [form] = Form.useForm<ThemeConfig>();
  const [busy, setBusy] = useState(false);

  useEffect(() => { form.setFieldsValue(saved); }, [saved, form]);
  // 离开页面时撤销未保存的预览
  useEffect(() => () => setPreview(null), [setPreview]);

  const sync = () => setPreview({ ...saved, ...form.getFieldsValue(true) });

  const applyPreset = (key: string) => {
    const p = PRESETS.find((x) => x.key === key);
    if (!p) return;
    form.setFieldsValue({ preset: key, ...p.colors });
    sync();
  };

  const save = async () => {
    setBusy(true);
    try {
      const v = await form.validateFields();
      const r = await api<ThemeConfig>('/system/theme', { method: 'PUT', body: { ...saved, ...v } });
      setSaved(r);
      setPreview(null);
      message.success(t('admin.themeSaved'));
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { form.setFieldsValue(saved); setPreview(null); };
  // 只保留 #RRGGBB(后端校验 6 位色值)
  const hex = (c: Color | string) => (typeof c === 'string' ? c : c.toHexString()).slice(0, 7);
  const colorItem = (name: keyof ThemeConfig, label: string) => (
    <Form.Item name={name} label={label} getValueFromEvent={hex}>
      <ColorPicker showText format="hex" />
    </Form.Item>
  );

  return (
    <Row gutter={12}>
      <Col xs={24} xl={15}>
        <Card
          size="small"
          title={t('admin.themeTitle')}
          extra={
            <Space>
              <Button icon={<UndoOutlined />} onClick={reset}>{t('admin.resetTheme')}</Button>
              <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>{t('admin.saveTheme')}</Button>
            </Space>
          }
        >
          <Alert type="info" showIcon title={t('admin.themeDesc')} className="mb-4" />
          <Form form={form} layout="vertical" onValuesChange={sync}>
            <div className="font-medium mb-2">{t('admin.presets')}</div>
            <div className="grid gap-3 mb-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
              {PRESETS.map((p) => {
                const active = theme.preset === p.key;
                return (
                  <div
                    key={p.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => applyPreset(p.key)}
                    onKeyDown={(e) => e.key === 'Enter' && applyPreset(p.key)}
                    className="cursor-pointer overflow-hidden"
                    style={{ border: `2px solid ${active ? p.colors.primaryColor : '#eee'}`, borderRadius: 8 }}
                  >
                    {/* 迷你布局预览:顶栏 + 侧栏 + 内容 */}
                    <div style={{ height: 14, background: p.colors.headerBg, borderBottom: '1px solid #eee' }} />
                    <div className="flex" style={{ height: 56 }}>
                      <div style={{ width: 28, background: p.colors.siderBg, borderRight: '1px solid #eee' }} />
                      <div className="flex-1 p-2" style={{ background: p.colors.pageBg }}>
                        <div style={{ height: 8, width: '70%', background: '#fff', borderRadius: 2, marginBottom: 6 }} />
                        <div style={{ height: 10, width: 36, background: p.colors.primaryColor, borderRadius: p.colors.borderRadius / 2 }} />
                      </div>
                    </div>
                    <div className="px-2 py-1 text-xs flex items-center justify-between">
                      {pickName(p)} {active && <CheckOutlined style={{ color: p.colors.primaryColor }} />}
                    </div>
                  </div>
                );
              })}
            </div>
            <Form.Item name="preset" hidden><Input /></Form.Item>

            <div className="font-medium mb-2">{t('admin.brand')}</div>
            <Row gutter={16}>
              <Col xs={24} md={12}><Form.Item name="systemNameZh" label={t('admin.systemNameZh')} rules={[{ required: true }]}><Input maxLength={40} /></Form.Item></Col>
              <Col xs={24} md={12}><Form.Item name="systemNameEn" label={t('admin.systemNameEn')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item></Col>
              <Col xs={24} md={12}><Form.Item name="companyNameZh" label={t('admin.companyNameZh')}><Input maxLength={60} /></Form.Item></Col>
              <Col xs={24} md={12}><Form.Item name="companyNameEn" label={t('admin.companyNameEn')}><Input maxLength={100} /></Form.Item></Col>
              <Col xs={12} md={6}><Form.Item name="logoText" label={t('admin.logoText')}><Input maxLength={4} /></Form.Item></Col>
            </Row>

            <div className="font-medium mb-2">{t('admin.colors')}</div>
            <Row gutter={16}>
              <Col xs={12} md={6}>{colorItem('primaryColor', t('admin.primaryColor'))}</Col>
              <Col xs={12} md={6}>{colorItem('headerBg', t('admin.headerBg'))}</Col>
              <Col xs={12} md={6}>{colorItem('siderBg', t('admin.siderBg'))}</Col>
              <Col xs={12} md={6}>{colorItem('pageBg', t('admin.pageBg'))}</Col>
            </Row>

            <div className="font-medium mb-2">{t('admin.layout')}</div>
            <Row gutter={16}>
              <Col xs={24} md={8}>
                <Form.Item name="siderTheme" label={t('admin.siderTheme')}>
                  <Segmented options={[{ value: 'dark', label: t('admin.dark') }, { value: 'light', label: t('admin.light') }]} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item label={t('admin.borderRadius')}>
                  <div className="flex items-center gap-2">
                    <Form.Item name="borderRadius" noStyle><Slider min={0} max={16} className="flex-1" /></Form.Item>
                    <Form.Item name="borderRadius" noStyle><InputNumber min={0} max={16} style={{ width: 64 }} /></Form.Item>
                  </div>
                </Form.Item>
              </Col>
              <Col xs={12} md={4}><Form.Item name="compact" label={t('admin.compact')} valuePropName="checked"><Switch /></Form.Item></Col>
              <Col xs={12} md={4}><Form.Item name="watermark" label={t('admin.watermark')} valuePropName="checked"><Switch /></Form.Item></Col>
            </Row>
          </Form>
        </Card>
      </Col>

      {/* 组件预览:常用控件在当前主题下的样子 */}
      <Col xs={24} xl={9}>
        <Card size="small" title={t('admin.previewArea')}>
          <Space wrap className="mb-3">
            <Button type="primary">{t('common.submit')}</Button>
            <Button>{t('common.save')}</Button>
            <Button danger>{t('flow.reject')}</Button>
            <Button type="link">{t('flow.viewFlow')}</Button>
          </Space>
          <Space wrap className="mb-3">
            <Tag color="processing">{t('doc.status.approving')}</Tag>
            <Tag color="success">{t('doc.status.approved')}</Tag>
            <Tag color="error">{t('doc.status.rejected')}</Tag>
            <Tag>{t('doc.status.draft')}</Tag>
          </Space>
          <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('doc.basicInfo')}</span></div>
          <Form layout="horizontal" labelCol={{ flex: '96px' }} colon={false} className="erp-doc-form">
            <Form.Item label={t('expense.docNo')}><Input disabled value="BX202611190001" /></Form.Item>
            <Form.Item label={t('expense.reason')} required><Input placeholder={t('expense.reason')} /></Form.Item>
          </Form>
          <Table
            className="erp-lines"
            size="small"
            bordered
            pagination={false}
            rowKey="k"
            dataSource={[{ k: 1, s: pickName({ nameZh: '差旅费', nameEn: 'Travel' }), a: '1,200.00' }, { k: 2, s: pickName({ nameZh: '交通费', nameEn: 'Local Transport' }), a: '86.50' }]}
            columns={[{ title: t('expense.line.subject'), dataIndex: 's' }, { title: t('expense.line.amount'), dataIndex: 'a', align: 'right' }]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0}>{t('common.total')}</Table.Summary.Cell>
                <Table.Summary.Cell index={1} align="right">1,286.50</Table.Summary.Cell>
              </Table.Summary.Row>
            )}
          />
        </Card>
      </Col>
    </Row>
  );
}
