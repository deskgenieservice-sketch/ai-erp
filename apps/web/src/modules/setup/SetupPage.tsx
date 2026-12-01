// 开通引导
//   默认 = 推荐开通(QuickSetup):填公司名称 + 国家 + 行业一键装好,再粘贴名单加人,其余用到时再设
//   逐项设置(高级):公司信息 → 行业与模块 → 部门 → 岗位与权限 → 人员 → 财务底座,每步可「以后再做」
//   以后再设置:先进系统,顶部常驻提示。完成情况由后端按实际数据判断(见 apps/server/src/modules/setup)
import { CheckCircleFilled } from '@ant-design/icons';
import { App, Button, Card, Spin, Steps, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { notifySetupChanged, SetupMode, STEP_KEYS, StepKey, useSetupStatus } from './setupApi';
import { CompanyStep, DeptsStep, FinanceStep, ModulesStep, PeopleStep, PositionsStep, StepProps } from './SetupSteps';
import { QuickDone, QuickStart } from './QuickSetup';
import { HOME_PATH } from '../nav';

export default function SetupPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { status, reload } = useSetupStatus();
  const { reloadMe } = useAuth();
  const [current, setCurrent] = useState<number | null>(null);

  // 进来时停在第一个没完成的步骤
  useEffect(() => {
    if (!status?.steps || current !== null) return;
    const i = status.steps.findIndex((s) => !s.done);
    setCurrent(i < 0 ? STEP_KEYS.length - 1 : i);
  }, [status, current]);

  const mode: SetupMode = status?.mode === 'custom' ? 'custom' : 'recommended';
  // 推荐开通装好 = 公司信息已填且有部门;没装好(含「以后再设置」回来的)先显示一页开通表单
  const quickReady = !!status?.steps?.find((s) => s.key === 'company')?.done && (status?.counts?.depts ?? 0) > 0;
  const showLanding = !!(status && (!status.mode || status.mode === 'later' || (status.mode === 'recommended' && !quickReady)));

  const chooseMode = async (m: SetupMode) => {
    try {
      await api('/setup/mode', { method: 'POST', body: { mode: m } });
      notifySetupChanged();
      if (m === 'later') { navigate(HOME_PATH); return; }
      reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    }
  };

  const go = (i: number) => setCurrent(Math.max(0, Math.min(STEP_KEYS.length - 1, i)));
  const after = async (key: StepKey, skipped: boolean) => {
    await api('/setup/step', { method: 'POST', body: { key, skipped } }).catch(() => undefined);
    notifySetupChanged();
    reload();
    // 公司名称、业务模块变了,左侧菜单要跟着变
    if (key === 'company' || key === 'modules') await reloadMe();
    go((current ?? 0) + 1);
  };
  const finish = async () => {
    await api('/setup/finish', { method: 'POST' });
    notifySetupChanged();
    message.success(t('setup.finished'));
    navigate(HOME_PATH);
  };

  const items = useMemo(() => STEP_KEYS.map((k) => {
    const s = status?.steps?.find((x) => x.key === k);
    return { title: t(`setup.step_${k}`), status: s?.done ? 'finish' as const : undefined, description: s?.done ? t('setup.done') : s?.skipped ? t('setup.later') : undefined };
  }), [status, t]);

  if (!status) return <div className="p-10 text-center"><Spin /></div>;

  // 一键开通后:公司名称、模块变了,左侧菜单要跟着变
  const quickDone = async () => {
    notifySetupChanged();
    reload();
    await reloadMe();
    message.success(t('setup.quickOk'));
  };

  if (showLanding) {
    return <QuickStart status={status} onDone={quickDone} onCustom={() => { setCurrent(null); chooseMode('custom'); }} onLater={() => chooseMode('later')} />;
  }

  if (mode === 'recommended') {
    return <QuickDone status={status} onChanged={() => { notifySetupChanged(); reload(); }} onCustom={() => { setCurrent(null); chooseMode('custom'); }} onFinish={finish} />;
  }

  const key = STEP_KEYS[current ?? 0];
  const props: StepProps = { status, mode, onSaved: () => after(key, false), onLater: () => after(key, true), onBack: current ? () => go((current ?? 0) - 1) : undefined };

  return (
    <Card
      size="small"
      title={<span>{t('setup.title')} <Typography.Text type="secondary" className="!text-xs">({t(`setup.mode_${mode}`)} · {t('setup.progress', { n: status.doneCount, total: status.total })})</Typography.Text></span>}
      extra={(
        <span className="flex gap-2">
          <Button size="small" onClick={() => chooseMode('recommended')}>{t('setup.backToQuick')}</Button>
          <Button size="small" type={status.doneCount === status.total ? 'primary' : 'default'} icon={<CheckCircleFilled />} onClick={finish}>{t('setup.finish')}</Button>
        </span>
      )}
    >
      <Steps size="small" current={current ?? 0} onChange={go} items={items} className="!mb-4" />
      {key === 'company' && <CompanyStep {...props} />}
      {key === 'modules' && <ModulesStep {...props} />}
      {key === 'depts' && <DeptsStep {...props} />}
      {key === 'positions' && <PositionsStep {...props} />}
      {key === 'people' && <PeopleStep {...props} />}
      {key === 'finance' && <FinanceStep {...props} onFinish={finish} />}
    </Card>
  );
}
