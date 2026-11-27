// 新建单据(业务最上面):列出本人有权新建的全部单据,按左侧导航的板块分组,一点即开新建页;
// 卡片顶部彩条按分区配色(综合 / 财务 / 通用 / 行业)
import { FileTextOutlined, SearchOutlined } from '@ant-design/icons';
import { App, Card, Input, Spin, Tabs, Tag } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { groupByNav, sectionHeading } from '../nav';
import { Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Group extends Named {
  code: string;
  color: string;
  items: (Named & { route?: string; status: 'ready' | 'planned'; phase?: string })[];
}

/** 各分区的卡片主色 */
const SECTION_COLORS: Record<string, string> = { 'sec-org': '#722ed1', 'sec-fin': '#13c2c2', 'sec-general': '#fa8c16', 'sec-industry': '#52c41a' };

export default function LaunchPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { me } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const { data, loading } = useApi(() => api<Group[]>('/workflow/launch'), []);

  const kw = q.trim().toLowerCase();
  const items = (data ?? []).flatMap((g) => g.items).filter((i) => !kw || i.nameZh.includes(kw) || i.nameEn.toLowerCase().includes(kw));
  const groups = groupByNav(items, (i) => i.route, me?.modules).map(({ section, items: list }) => ({
    code: section.key,
    // 都在「业务」下,标题只写板块名
    title: t(section.titleKeys[section.titleKeys.length - 1]),
    color: SECTION_COLORS[sectionHeading(section.key) ?? ''] ?? '#8c8c8c',
    items: list,
  }));

  return (
    <Card size="small" styles={{ body: { paddingTop: 4 } }}>
      <Tabs
        items={[{ key: 'all', label: t('flow.personalFlows') }]}
        tabBarExtraContent={
          <Input size="small" allowClear prefix={<SearchOutlined />} placeholder={t('flow.searchFlow')} value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
        }
      />
      <div className="mb-3 text-xs text-gray-500">{t('flow.personalHint')}</div>
      {loading ? <Spin /> : (
        <div style={{ columnWidth: 300, columnGap: 16 }}>
          {groups.map((g) => (
            <div key={g.code} className="erp-launch-card mb-4 p-4" style={{ breakInside: 'avoid', ['--card-color' as string]: g.color }}>
              <div className="text-center mb-3" style={{ fontSize: 15 }}>
                <FileTextOutlined style={{ color: g.color, marginRight: 6, fontSize: 18 }} />
                {g.title}({g.items.length})
              </div>
              {g.items.map((it) => (
                <div
                  key={it.nameZh}
                  className="erp-app-tile px-2 py-1.5 cursor-pointer flex items-center justify-between"
                  style={{ fontSize: 13, color: it.status === 'ready' ? '#333' : '#999' }}
                  onClick={() => (it.status === 'ready' && it.route ? navigate(it.route) : message.info(t('common.plannedTip', { phase: it.phase })))}
                >
                  <span>{pickName(it)}</span>
                  {it.status === 'planned' && <Tag style={{ fontSize: 11 }}>{it.phase}</Tag>}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
