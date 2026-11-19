import { CheckCircleFilled, GlobalOutlined, LockOutlined, UserOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { setLang } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { shade } from '../utils/format';

export default function LoginPage() {
  const { t, i18n } = useTranslation();
  const { me, login } = useAuth();
  const { theme, systemName, companyName } = useTheme();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);

  if (me) return <Navigate to="/workbench" replace />;

  const onFinish = async (v: { username: string; password: string }) => {
    setBusy(true);
    try {
      await login(v.username, v.password);
      const redirect = params.get('redirect');
      // 只允许站内跳转,防开放重定向
      navigate(redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/workbench', { replace: true });
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const features = t('login.features', { returnObjects: true }) as string[];

  return (
    <div className="min-h-full flex" style={{ background: theme.pageBg }}>
      {/* 左侧品牌区 */}
      <div
        className="hidden md:flex flex-col justify-between p-12"
        style={{ width: '46%', color: '#fff', background: `linear-gradient(135deg, ${shade(theme.headerBg === '#ffffff' ? theme.primaryColor : theme.headerBg, -0.25)}, ${theme.primaryColor})` }}
      >
        <div className="flex items-center gap-3">
          <span style={{ width: 40, height: 40, borderRadius: 8, border: '1px solid #fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}>{theme.logoText}</span>
          <span style={{ fontSize: 16, opacity: 0.9 }}>{companyName}</span>
        </div>
        <div>
          <div style={{ fontSize: 34, fontWeight: 700, lineHeight: 1.3 }}>{systemName}</div>
          <div style={{ fontSize: 16, opacity: 0.85, margin: '12px 0 32px' }}>{t('login.slogan')}</div>
          {features.map((f) => (
            <div key={f} className="flex items-center gap-2 mb-3" style={{ fontSize: 15 }}>
              <CheckCircleFilled /> {f}
            </div>
          ))}
        </div>
        <div style={{ opacity: 0.6, fontSize: 12 }}>© {new Date().getFullYear()} {companyName}</div>
      </div>

      {/* 右侧登录表单 */}
      <div className="flex-1 flex flex-col items-center justify-center p-6 relative">
        <Dropdown
          menu={{ items: [{ key: 'zh-CN', label: '简体中文' }, { key: 'en-US', label: 'English' }], onClick: ({ key }) => setLang(key as 'zh-CN' | 'en-US') }}
        >
          <Button type="text" icon={<GlobalOutlined />} style={{ position: 'absolute', top: 16, right: 16 }}>
            {i18n.language === 'en-US' ? 'English' : '简体中文'}
          </Button>
        </Dropdown>
        <div style={{ width: '100%', maxWidth: 360 }}>
          <Typography.Title level={3} style={{ marginBottom: 4 }}>{t('login.welcome')}</Typography.Title>
          <Typography.Paragraph type="secondary" className="md:hidden">{systemName}</Typography.Paragraph>
          <Form layout="vertical" size="large" onFinish={onFinish} className="mt-6" requiredMark={false}>
            <Form.Item name="username" label={t('login.username')} rules={[{ required: true, message: t('common.required') }]}>
              <Input prefix={<UserOutlined />} autoComplete="username" autoFocus />
            </Form.Item>
            <Form.Item name="password" label={t('login.password')} rules={[{ required: true, message: t('common.required') }]}>
              <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy}>{t('login.submit')}</Button>
          </Form>
          {import.meta.env.DEV && (
            <div className="mt-6 text-xs text-gray-500 leading-6" style={{ background: '#fff', padding: 12, borderRadius: 6 }}>
              <div className="font-medium">{t('login.demoAccounts')}</div>
              admin(管理员)· zhangsan(员工)· lisi(部门经理)· wangwu(财务)
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
