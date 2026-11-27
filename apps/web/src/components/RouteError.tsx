// 路由出错时的兜底页(替代 react-router 默认的英文报错页)
//   - 新版本上线后旧页面按需加载的代码文件已不存在:自动刷新一次拿新版本
//   - 其他错误:说明出错了,给「重新加载」「返回工作台」,错误详情可展开(便于反馈给管理员)
import { Button, Result, Typography } from 'antd';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useRouteError } from 'react-router';
import { HOME_PATH } from '../modules/nav';

const RELOAD_KEY = 'erp_chunk_reload';
const isChunkError = (msg: string) => /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to fetch/i.test(msg);

export function RouteError() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const err = useRouteError();
  const message = err instanceof Error ? err.message : String((err as { statusText?: string })?.statusText ?? err ?? '');
  const chunk = isChunkError(message);

  // 版本更新导致的加载失败:自动刷新一次(记一笔,避免无限刷新)
  useEffect(() => {
    if (!chunk) return;
    let reloaded = false;
    try { reloaded = sessionStorage.getItem(RELOAD_KEY) === '1'; sessionStorage.setItem(RELOAD_KEY, '1'); } catch { /* 无痕模式等:直接刷新 */ }
    if (!reloaded) window.location.reload();
  }, [chunk]);
  useEffect(() => () => { try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* ignore */ } }, []);

  return (
    <Result
      status="warning"
      title={t(chunk ? 'routeErr.updated' : 'routeErr.title')}
      subTitle={t(chunk ? 'routeErr.updatedTip' : 'routeErr.tip')}
      extra={[
        <Button key="reload" type="primary" onClick={() => window.location.reload()}>{t('routeErr.reload')}</Button>,
        <Button key="home" onClick={() => navigate(HOME_PATH)}>{t('routeErr.home')}</Button>,
      ]}
    >
      {message && (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, maxWidth: 720, margin: '0 auto' }} copyable={{ text: message }}>
          {t('routeErr.detail')}:{message}
        </Typography.Paragraph>
      )}
    </Result>
  );
}
