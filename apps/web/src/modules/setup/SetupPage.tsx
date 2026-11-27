// 开通引导:首次使用时按 公司信息 → 行业与模块 → 部门 → 岗位与权限 → 人员 → 财务底座 逐步设置
// 三种进入方式:推荐设置(按行业预填)/ 自定义设置(不预填)/ 以后再设置(先进系统,顶部常驻提示)
// 每步可「以后再做」;完成情况由后端按实际数据判断(见 apps/server/src/modules/setup)
import { CheckCircleFilled, EditOutlined, RocketOutlined, StarFilled } from '@ant-design/icons';
import { App, Button, Card, Spin, Steps, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { notifySetupChanged, SetupMode, STEP_KEYS, StepKey, useSetupStatus } from './setupApi';
import { CompanyStep, DeptsStep, FinanceStep, ModulesStep, PeopleStep, PositionsStep, StepProps } from './SetupSteps';
import { HOME_PATH } from '../nav';

export default function SetupPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { status, reload } = useSetupStatus();
  const { reloadMe } = useAuth();
  const [current, setCurrent] = useState<number | null>(null);
  const [choosing, setChoosing] = useState(false);

  // 进来时停在第一个没完成的步骤
  useEffect(() => {
    if (!status?.steps || current !== null) return;
    const i = status.steps.findIndex((s) => !s.done);
    setCurrent(i < 0 ? STEP_KEYS.length - 1 : i);
  }, [status, current]);

  const mode: SetupMode = status?.mode === 'custom' ? 'custom' : 'recommended';
  const showLanding = choosing || (status && !status.mode);

  const chooseMode = async (m: SetupMode) => {
    try {
      await api('/setup/mode', { method: 'POST', body: { mode: m } });
      notifySetupChanged();
      if (m === 'later') { navigate(HOME_PATH); return; }
      setChoosing(false);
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

  if (showLanding) {
    const opt = (m: SetupMode, icon: React.ReactNode, primary = false) => (
      <Card hoverable className={`flex-1 ${primary ? '!border-blue-400' : ''}`} onClick={() => chooseMode(m)}>
        <div className="mb-2 text-lg font-semibold">{icon} {t(`setup.mode_${m}`)}</div>
        <Typography.Paragraph type="secondary" className="!mb-0">{t(`setup.mode_${m}Desc`)}</Typography.Paragraph>
      </Card>
    );
    return (
      <div className="mx-auto max-w-4xl py-6">
        <Typography.Title level={3}>{t('setup.welcome')}</Typography.Title>
        <Typography.Paragraph>{t('setup.welcomeDesc')}</Typography.Paragraph>
        <ol className="mb-5 grid gap-1 pl-5 text-gray-600 sm:grid-cols-2">
          {STEP_KEYS.map((k) => <li key={k}>{t(`setup.step_${k}`)}:{t(`setup.stepHint_${k}`)}</li>)}
        </ol>
        <div className="flex flex-col gap-3 md:flex-row">
          {opt('recommended', <StarFilled className="text-yellow-500" />, true)}
          {opt('custom', <EditOutlined />)}
          {opt('later', <RocketOutlined />)}
        </div>
      </div>
    );
  }

  const key = STEP_KEYS[current ?? 0];
  const props: StepProps = { status, mode, onSaved: () => after(key, false), onLater: () => after(key, true), onBack: current ? () => go((current ?? 0) - 1) : undefined };

  return (
    <Card
      size="small"
      title={<span>{t('setup.title')} <Typography.Text type="secondary" className="!text-xs">({t(`setup.mode_${mode}`)} · {t('setup.progress', { n: status.doneCount, total: status.total })})</Typography.Text></span>}
      extra={(
        <span className="flex gap-2">
          <Button size="small" onClick={() => setChoosing(true)}>{t('setup.switchMode')}</Button>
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
