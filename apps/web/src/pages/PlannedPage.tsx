// 规划中的业务域:展示该域的规划应用清单(来自后端模块注册表)
import { Card, Empty, Spin, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { api } from '../api/client';
import { AppIcon } from '../components/AppIcon';
import { useTabTitle } from '../layout/tabs';
import { pickName } from '../utils/format';
import { useApi } from '../utils/useApi';
import type { Catalog } from '../modules/workbench/WorkbenchPage';

export default function PlannedPage() {
  const { t } = useTranslation();
  const { domain = '' } = useParams();
  const { data, loading } = useApi(() => api<Catalog>('/workbench/catalog'), []);
  const cat = data?.categories.find((c) => c.code === domain);
  useTabTitle(cat ? pickName(cat) : undefined);
  if (loading) return <Spin />;
  if (!cat) return <Empty />;
  return (
    <Card title={pickName(cat)}>
      <Typography.Paragraph type="secondary">{t('common.plannedTip', { phase: cat.apps[0]?.phase ?? '' })}</Typography.Paragraph>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
        {cat.apps.map((a) => (
          <div key={a.code} className="flex items-center gap-3 p-3 border border-gray-200" style={{ borderRadius: 'var(--erp-radius)' }}>
            <AppIcon name={a.icon} color={a.color} />
            <div>
              <div>{pickName(a)}</div>
              <Tag className="mt-1">{a.phase}</Tag>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
