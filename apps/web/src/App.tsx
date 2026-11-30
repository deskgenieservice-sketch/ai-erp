import { Button, Result, Spin } from 'antd';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, Route, RouterProvider, useLocation, useNavigate } from 'react-router';
import { RouteError } from './components/RouteError';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import MainLayout from './layout/MainLayout';
import { ALL_ROUTES } from './modules';
import { HOME_PATH } from './modules/nav';
import { packBareRoutes } from './modules/packs';
import LoginPage from './pages/LoginPage';
import { lazy } from 'react';

const PrintPage = lazy(() => import('./pages/PrintPage'));
import { ThemeProvider } from './theme/ThemeProvider';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="h-full flex items-center justify-center"><Spin size="large" /></div>;
  if (!me) return <Navigate to={`/login?redirect=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  // 初始密码 / 管理员重置后,必须先改密
  if (me.mustChangePwd && loc.pathname !== '/account/password') return <Navigate to="/account/password" replace />;
  return <>{children}</>;
}

function NotFound() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return <Result status="404" title="404" subTitle={t('common.notFound')} extra={<Button type="primary" onClick={() => navigate(HOME_PATH)}>{t('common.backHome')}</Button>} />;
}

function Forbidden() {
  const { t } = useTranslation();
  return <Result status="403" title="403" subTitle={t('common.forbidden')} />;
}

function Guarded({ perm, children }: { perm?: string; children: React.ReactNode }) {
  const { can } = useAuth();
  return perm && !can(perm) ? <Forbidden /> : <>{children}</>;
}

// 用数据路由(createBrowserRouter):填写页离开拦截要用 useBlocker,只有数据路由支持
const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<Suspense fallback={<Spin />}><Outlet /></Suspense>} errorElement={<RouteError />}>
    <Route path="/login" element={<LoginPage />} />
    {/* 打印页不套主框架;行业包的无布局页面(如工程甘特图打印)由各 pack.tsx 的 bareRoutes 声明 */}
    {packBareRoutes().map((r) => <Route key={r.path} path={r.path} element={<RequireAuth>{r.element}</RequireAuth>} />)}
    <Route path="/print/:docType/:id" element={<RequireAuth><PrintPage /></RequireAuth>} />
    <Route element={<RequireAuth><MainLayout /></RequireAuth>}>
      <Route index element={<Navigate to={HOME_PATH} replace />} />
      {/* 旧首页地址(书签 / 邮件链接)兼容 */}
      <Route path="/workbench" element={<Navigate to={HOME_PATH} replace />} />
      {ALL_ROUTES.map((r) => (
        // 页面出错只替换内容区,顶栏 / 菜单 / 页签保留
        <Route key={r.path} path={r.path} element={<Guarded perm={r.perm}>{r.element}</Guarded>} errorElement={<RouteError />} />
      ))}
      {/* 点左侧图标栏(有二级菜单的空间)时的留白页:不生成页签,等点了菜单项再打开页面 */}
      {/* 财务、综合已并入业务:旧的空间地址转到业务 */}
      <Route path="/space/fin" element={<Navigate to="/space/biz" replace />} />
      <Route path="/space/org" element={<Navigate to="/space/biz" replace />} />
      <Route path="/space/work" element={<Navigate to={HOME_PATH} replace />} />
      <Route path="/space/:key" element={<div style={{ minHeight: '100%' }} />} />
      <Route path="*" element={<NotFound />} />
    </Route>
  </Route>,
));

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ThemeProvider>
  );
}
