// 开通引导没完成时:管理员首次进入(还没选方式)自动跳到引导页;选了「以后再设置」后各页顶部常驻提示条
import { RocketOutlined } from '@ant-design/icons';
import { Alert, Button } from 'antd';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { useSetupStatus } from './setupApi';

export function SetupBanner() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { status } = useSetupStatus(can('system:org:manage'));
  const onSetup = pathname === '/setup';

  useEffect(() => {
    if (status?.needed && !status.mode && !onSetup) navigate('/setup', { replace: true });
  }, [status, onSetup, navigate]);

  if (!status?.needed || onSetup) return null;
  return (
    <Alert
      type="info" showIcon icon={<RocketOutlined />} className="!mb-2" banner
      message={t('setup.bannerMsg', { n: status.doneCount, total: status.total })}
      action={<Button size="small" type="primary" onClick={() => navigate('/setup')}>{t('setup.continue')}</Button>}
    />
  );
}
