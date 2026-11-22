import { Button, Result, Spin } from 'antd';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import MainLayout from './layout/MainLayout';
import { ALL_ROUTES } from './modules';
import LoginPage from './pages/LoginPage';
import { lazy } from 'react';

const PrintPage = lazy(() => import('./pages/PrintPage'));
const GanttPrintPage = lazy(() => import('./pages/GanttPrintPage'));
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
  return <Result status="404" title="404" subTitle={t('common.notFound')} extra={<Button type="primary" onClick={() => navigate('/workbench')}>{t('common.backHome')}</Button>} />;
}

function Forbidden() {
  const { t } = useTranslation();
  return <Result status="403" title="403" subTitle={t('common.forbidden')} />;
}

function Guarded({ perm, children }: { perm?: string; children: React.ReactNode }) {
  const { can } = useAuth();
  return perm && !can(perm) ? <Forbidden /> : <>{children}</>;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<Spin />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              {/* 打印页不套主框架 */}
              <Route path="/print/gantt/:id" element={<RequireAuth><GanttPrintPage /></RequireAuth>} />
              <Route path="/print/:docType/:id" element={<RequireAuth><PrintPage /></RequireAuth>} />
              <Route element={<RequireAuth><MainLayout /></RequireAuth>}>
                <Route index element={<Navigate to="/workbench" replace />} />
                {ALL_ROUTES.map((r) => (
                  <Route key={r.path} path={r.path} element={<Guarded perm={r.perm}>{r.element}</Guarded>} />
                ))}
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
