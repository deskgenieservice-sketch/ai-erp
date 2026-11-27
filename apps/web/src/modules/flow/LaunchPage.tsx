// 发起申请(工作台 = 我的事):只列个人申请——普通员工角色能发起的单据(报销、借款、请假、出差、用印、权限申请等);
// 业务单据(合同、采购、发货…)在「业务」各板块里新建。卡片按左侧导航的 空间 / 板块 分组,顶部彩条
import { FileTextOutlined, SearchOutlined } from '@ant-design/icons';
import { App, Card, Input, Spin, Tabs, Tag } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { groupByNav } from '../nav';
import { Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Group extends Named {
  code: string;
  color: string;
  items: (Named & { route?: string; status: 'ready' | 'planned'; phase?: string })[];
}

/** 各空间的卡片主色 */
const SPACE_COLORS: Record<string, string> = { work: '#1677ff', biz: '#fa8c16', fin: '#13c2c2', org: '#722ed1', data: '#52c41a' };

export default function LaunchPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { me } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const { data, loading } = useApi(() => api<Group[]>('/workflow/launch?scope=personal'), []);

  const kw = q.trim().toLowerCase();
  const items = (data ?? []).flatMap((g) => g.items).filter((i) => !kw || i.nameZh.includes(kw) || i.nameEn.toLowerCase().includes(kw));
  const groups = groupByNav(items, (i) => i.route, me?.modules).map(({ section, items: list }) => ({
    code: section.key,
    title: section.titleKeys.map((k) => t(k)).join(' · '),
    color: SPACE_COLORS[section.key.split('.')[0]] ?? '#8c8c8c',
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
