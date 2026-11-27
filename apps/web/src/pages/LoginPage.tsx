// 登录页:左侧品牌与平台概要(框架级,不绑定行业),右侧登录表单;手机上品牌区收成顶部色带
// 公司名、系统名、Logo 文字、配色都取「系统设置 → 主题」,换客户只改设置不改代码
import { AccountBookOutlined, ApartmentOutlined, GlobalOutlined, LockOutlined, NodeIndexOutlined, RobotOutlined, UserOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Form, Input } from 'antd';
import { CSSProperties, ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { setLang } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { shade } from '../utils/format';
import { HOME_PATH } from '../modules/nav';

const FEATURE_ICONS: ReactNode[] = [<ApartmentOutlined key="org" />, <NodeIndexOutlined key="flow" />, <AccountBookOutlined key="fin" />, <RobotOutlined key="ai" />];

export default function LoginPage() {
  const { t, i18n } = useTranslation();
  const { me, login } = useAuth();
  const { theme, systemName, companyName } = useTheme();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);

  if (me) return <Navigate to={HOME_PATH} replace />;

  const onFinish = async (v: { username: string; password: string }) => {
    setBusy(true);
    try {
      await login(v.username, v.password);
      const redirect = params.get('redirect');
      // 只允许站内跳转,防开放重定向
      navigate(redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : HOME_PATH, { replace: true });
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const features = t('login.features', { returnObjects: true }) as { title: string; desc: string }[];
  const industries = t('login.industryList', { returnObjects: true }) as string[];
  // 品牌色:顶栏色为白色(浅色主题)时改用主色,保证白字可读
  const base = theme.headerBg === '#ffffff' ? theme.primaryColor : theme.headerBg;
  const brandVars = { '--login-a': shade(base, -0.45), '--login-b': base, '--login-c': theme.primaryColor } as CSSProperties;
  const logo = <span className="erp-login-logo">{theme.logoText}</span>;
  const lang = (
    <Dropdown menu={{ items: [{ key: 'zh-CN', label: '简体中文' }, { key: 'en-US', label: 'English' }], onClick: ({ key }) => setLang(key as 'zh-CN' | 'en-US') }}>
      <Button type="text" icon={<GlobalOutlined />} aria-label={t('common.language')}>{i18n.language === 'en-US' ? 'English' : '简体中文'}</Button>
    </Dropdown>
  );

  return (
    <div className="erp-login" style={brandVars}>
      {/* 品牌与平台概要(宽屏左侧整列;手机为顶部色带,只留 Logo、系统名与一句话) */}
      <section className="erp-login-brand" aria-label={systemName}>
        <div className="erp-login-company">{logo}<span>{companyName}</span></div>
        <div className="erp-login-lang-m">{lang}</div>
        <div className="erp-login-intro">
          <div className="erp-login-eyebrow">{t('login.eyebrow')}</div>
          <h1 className="erp-login-title">{systemName}</h1>
          <p className="erp-login-slogan">{t('login.slogan')}</p>
          <ul className="erp-login-features">
            {features.map((f, i) => (
              <li key={f.title}>
                <span className="erp-login-feature-icon" aria-hidden>{FEATURE_ICONS[i % FEATURE_ICONS.length]}</span>
                <span><b>{f.title}</b><small>{f.desc}</small></span>
              </li>
            ))}
          </ul>
        </div>
        <div className="erp-login-foot">
          <div className="erp-login-industries">
            <span>{t('login.industries')}</span>
            {industries.map((x) => <i key={x}>{x}</i>)}
          </div>
          <div className="erp-login-copy">© {new Date().getFullYear()} {companyName}</div>
        </div>
      </section>

      {/* 登录表单 */}
      <main className="erp-login-panel">
        <div className="erp-login-lang">{lang}</div>
        <div className="erp-login-form">
          <h2>{t('login.welcome')}</h2>
          <p className="erp-login-sub">{t('login.signInTo', { name: systemName })}</p>
          <Form layout="vertical" size="large" onFinish={onFinish} requiredMark={false}>
            <Form.Item name="username" label={t('login.username')} rules={[{ required: true, message: t('common.required') }]}>
              <Input prefix={<UserOutlined />} autoComplete="username" autoFocus />
            </Form.Item>
            <Form.Item name="password" label={t('login.password')} rules={[{ required: true, message: t('common.required') }]}>
              <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy} className="erp-login-submit">{t('login.submit')}</Button>
          </Form>
          <p className="erp-login-hint">{t('login.accountHint')}</p>
        </div>
        <div className="erp-login-copy erp-login-copy-panel">© {new Date().getFullYear()} {companyName}</div>
      </main>
    </div>
  );
}
