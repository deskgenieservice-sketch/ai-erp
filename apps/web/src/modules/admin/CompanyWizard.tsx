// 新建公司向导:①基本信息 → ②选行业 → ③确认业务模块(按行业推荐,可加减)→ ④确认创建(可同时按推荐建部门与岗位)
// 行业只用来推荐模块,开关以模块为准;建好后可在公司详情「业务模块」随时调整
import { App, Button, Checkbox, Descriptions, Form, Input, Modal, Steps, Tag, TreeSelect, Typography } from 'antd';
import type { TreeSelectProps } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import { BizCatalog, modulesForIndustries } from '../../utils/bizModules';
import ModulePicker from './ModulePicker';

interface Info { code: string; nameZh: string; nameEn: string; country?: string; parentId?: string | null }

interface Props {
  open: boolean;
  catalog: BizCatalog | undefined;
  /** 上级组织下拉(与组织页同一棵树) */
  parentOptions: NonNullable<TreeSelectProps['treeData']>;
  defaultParentId?: string | null;
  onClose: () => void;
  onCreated: (id: string) => void;
}

export default function CompanyWizard({ open, catalog, parentOptions, defaultParentId, onClose, onCreated }: Props) {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const en = i18n.language === 'en-US';
  const [form] = Form.useForm<Info>();
  const [step, setStep] = useState(0);
  const [info, setInfo] = useState<Info>();
  const [industries, setIndustries] = useState<string[]>([]);
  const [modules, setModules] = useState<string[]>([]);
  // 模块是按哪组行业推荐出来的:行业变了再进第 ③ 步时重新推荐,没变则保留用户的加减
  const [recommendedFor, setRecommendedFor] = useState<string>();
  const [saving, setSaving] = useState(false);
  // 建好后顺带按推荐建部门与岗位(POST /setup/company-templates;下属公司编码加公司编码前缀)
  const [withTemplates, setWithTemplates] = useState(true);

  const reset = () => {
    form.resetFields();
    setStep(0); setInfo(undefined); setIndustries([]); setModules([]); setRecommendedFor(undefined); setWithTemplates(true);
  };
  const close = () => { reset(); onClose(); };

  const recommended = catalog ? modulesForIndustries(catalog, industries) : [];
  const moduleNames = (keys: string[]) => keys.map((k) => pickName(catalog?.modules.find((m) => m.key === k)));

  const next = async () => {
    if (step === 0) {
      const v = await form.validateFields();
      setInfo({ ...v, country: v.country?.trim().toUpperCase() || undefined });
    }
    if (step === 1) {
      const sig = [...industries].sort().join(',');
      if (sig !== recommendedFor) { setModules(recommended); setRecommendedFor(sig); }
    }
    setStep(step + 1);
  };

  const create = async () => {
    if (!info) return;
    setSaving(true);
    try {
      const row = await api<{ id: string }>('/iam/orgs', {
        method: 'POST',
        body: { ...info, type: 'company', parentId: info.parentId ?? null, leaderId: null, sort: 0, country: info.country ?? null, industries, modules },
      });
      message.success(t('bizmod.created'));
      if (withTemplates) {
        // 公司已建好:部门岗位失败只提示,可在组织架构里手工补
        try {
          const r = await api<{ depts: number; positions: number }>('/setup/company-templates', { method: 'POST', body: { companyId: row.id } });
          message.success(t('bizmod.templatesDone', r));
        } catch (e) { if (e instanceof ApiError) message.error(e.message); }
      }
      reset();
      onCreated(row.id);
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const steps = [t('bizmod.stepInfo'), t('bizmod.stepIndustry'), t('bizmod.stepModules'), t('bizmod.stepConfirm')];

  return (
    <Modal
      open={open}
      title={t('org.addCompany')}
      width={900}
      destroyOnHidden
      onCancel={close}
      footer={[
        <Button key="cancel" onClick={close}>{t('common.cancel')}</Button>,
        step > 0 && <Button key="prev" onClick={() => setStep(step - 1)}>{t('bizmod.prev')}</Button>,
        step < 3
          ? <Button key="next" type="primary" disabled={!catalog} onClick={next}>{t('bizmod.next')}</Button>
          : <Button key="ok" type="primary" loading={saving} onClick={create}>{t('bizmod.create')}</Button>,
      ]}
    >
      <Steps size="small" current={step} items={steps.map((title) => ({ title }))} className="!mb-4" />

      {/* 第 ① 步表单一直挂着(隐藏),返回时保留已填内容 */}
      <div hidden={step !== 0}>
        <Form form={form} layout="vertical" initialValues={{ parentId: defaultParentId ?? undefined }}>
          <Form.Item name="code" label={t('org.code')} rules={[{ required: true }, { max: 40 }]}><Input /></Form.Item>
          <Form.Item name="nameZh" label={t('org.nameZh')} rules={[{ required: true }, { max: 100 }]}><Input /></Form.Item>
          <Form.Item name="nameEn" label={t('org.nameEn')} rules={[{ max: 200 }]}><Input placeholder={t('setup.enOptional')} /></Form.Item>
          <Form.Item
            name="country" label={t('org3.country')} extra={<span className="text-gray-400">{t('org3.countryHint')}</span>}
            normalize={(v) => (typeof v === 'string' ? v.toUpperCase() : v)} rules={[{ pattern: /^[A-Z]{2}$/, message: t('org3.countryFmt') }]}
          >
            <Input allowClear maxLength={2} placeholder="CN" style={{ width: 120 }} />
          </Form.Item>
          <Form.Item name="parentId" label={t('org.parent')} extra={<span className="text-gray-400">{t('bizmod.parentHint')}</span>}>
            <TreeSelect allowClear showSearch treeDefaultExpandAll treeNodeFilterProp="title" placeholder={t('org.noParent')} treeData={parentOptions} />
          </Form.Item>
        </Form>
      </div>

      {step === 1 && catalog && (
        <div>
          <Typography.Paragraph type="secondary">{t('bizmod.industryHint')}</Typography.Paragraph>
          <Checkbox.Group className="!grid w-full gap-2 sm:grid-cols-2" value={industries} onChange={(v) => setIndustries(v as string[])}>
            {catalog.industries.map((ind) => (
              <Checkbox key={ind.key} value={ind.key} className="rounded border border-gray-200 p-2">
                <div className="font-medium">{pickName(ind)}</div>
                <div className="text-xs text-gray-500">{moduleNames(modulesForIndustries(catalog, [ind.key])).join(en ? ', ' : '、') || t('bizmod.coreOnly')}</div>
              </Checkbox>
            ))}
          </Checkbox.Group>
        </div>
      )}

      {step === 2 && catalog && (
        <ModulePicker catalog={catalog} value={modules} onChange={setModules} recommended={recommended} />
      )}

      {step === 3 && info && (
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label={t('org.code')}>{info.code}</Descriptions.Item>
          <Descriptions.Item label={t('org.nameZh')}>{info.nameZh}</Descriptions.Item>
          <Descriptions.Item label={t('org.nameEn')}>{info.nameEn}</Descriptions.Item>
          <Descriptions.Item label={t('org3.country')}>{info.country ?? '-'}</Descriptions.Item>
          <Descriptions.Item label={t('org3.industries')}>
            {industries.length ? industries.map((k) => <Tag key={k}>{pickName(catalog?.industries.find((x) => x.key === k))}</Tag>) : '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('bizmod.modules')}>
            {modules.length ? moduleNames(modules).map((n) => <Tag key={n} color="blue">{n}</Tag>) : t('bizmod.coreOnly')}
          </Descriptions.Item>
          {!withTemplates && <Descriptions.Item label={t('bizmod.nextSteps')}>{t('bizmod.afterCreate')}</Descriptions.Item>}
        </Descriptions>
      )}
      {step === 3 && info && (
        <div className="mt-3">
          <Checkbox checked={withTemplates} onChange={(e) => setWithTemplates(e.target.checked)}>{t('bizmod.withTemplates')}</Checkbox>
          <div className="ml-6 text-xs text-gray-500">{t('bizmod.withTemplatesHint', { code: info.code })}</div>
        </div>
      )}
    </Modal>
  );
}
