// 用户权限明细抽屉:角色与来源、功能权限(按模块分组)、字段权限、按他的权限预览菜单
// 只读,数据来自 GET /iam/users/:id/effective
import { Alert, App, Button, Collapse, Drawer, Input, Space, Table, Tag, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import { EffectivePerms, EffectiveRole, permMatcher } from '../../utils/permRecommend';
import { useMobile } from '../../utils/useMobile';
import { NAV, visibleMenus, MenuDef } from '../nav';

interface Props { userId?: string; onClose: () => void }

export default function PermDetailDrawer({ userId, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const mobile = useMobile();
  const [data, setData] = useState<EffectivePerms | null>(null);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [showMenu, setShowMenu] = useState(false);
  const isEn = i18n.language === 'en-US';

  // 打开时加载;关闭或切换用户时重置
  useEffect(() => {
    setData(null);
    setKeyword('');
    setShowMenu(false);
    if (!userId) return;
    let alive = true;
    setLoading(true);
    api<EffectivePerms>(`/iam/users/${userId}/effective`)
      .then((r) => { if (alive) setData(r); })
      .catch((e) => { if (alive) message.error((e as ApiError).message || t('permui.loadFail')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 角色 code -> 角色名
  const roleName = (code: string) => {
    const r = data?.roles.find((x) => x.code === code);
    return r ? pickName(r) : code;
  };

  // 功能权限:按搜索词过滤后按模块分组
  const groups = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const map = new Map<string, { title: string; items: EffectivePerms['permissions'] }>();
    for (const p of data?.permissions ?? []) {
      if (kw && !`${p.nameZh} ${p.nameEn}`.toLowerCase().includes(kw)) continue;
      const title = (isEn ? p.moduleEn || p.moduleZh : p.moduleZh || p.moduleEn) ?? '';
      if (!map.has(title)) map.set(title, { title, items: [] });
      map.get(title)!.items.push(p);
    }
    return [...map.values()];
  }, [data, keyword, isEn]);

  // 字段权限:合并各角色
  const fieldRows = useMemo(() => {
    const map = new Map<string, { key: string; access: string; roles: EffectiveRole[] }>();
    for (const r of data?.roles ?? []) {
      for (const [k, v] of Object.entries(r.fieldPerms ?? {})) {
        const cur = map.get(`${k}|${v}`) ?? { key: k, access: v, roles: [] };
        cur.roles.push(r);
        map.set(`${k}|${v}`, cur);
      }
    }
    return [...map.values()];
  }, [data]);

  // 菜单预览:空间 -> 板块 -> 页面
  const menuTree = useMemo<DataNode[]>(() => {
    if (!data) return [];
    const can = permMatcher(data.permissionCodes);
    const toNode = (m: MenuDef, prefix: string): DataNode => ({
      key: `${prefix}/${m.key}`, title: t(m.labelKey),
      children: m.children?.map((c) => toNode(c, `${prefix}/${m.key}`)),
    });
    return NAV.filter((s) => s.menus).flatMap((s) => {
      const menus = visibleMenus(s.menus!, can, data.company?.modules ?? null);
      return menus.length ? [{ key: `space:${s.key}`, title: <b>{t(s.titleKey)}</b>, children: menus.map((m) => toNode(m, s.key)) }] : [];
    });
  }, [data, t]);

  const sourceTags = (r: EffectiveRole) => r.sources.map((s, i) => (s.type === 'manual'
    ? <Tag key={i} color="blue">{t('permui.manual')}</Tag>
    : (
      <Tag key={i} color="purple">
        {t('permui.position', { name: pickName(s) })}
        {!s.isPrimary && ` · ${t('permui.partTime')}`}
        {s.endDate && ` · ${t('permui.until', { date: dayjs(s.endDate).format('YYYY-MM-DD') })}`}
      </Tag>
    )));

  const hasBlock = data?.conflicts.some((c) => c.level === 'block');

  return (
    <Drawer
      open={!!userId} onClose={onClose} destroyOnHidden size={mobile ? '100%' : 720}
      title={data ? t('permui.detailTitle', { name: `${pickName(data.user)}(${data.user.username})` }) : t('permui.detail')}
      loading={loading}
    >
      {data && (
        <Space direction="vertical" size="middle" className="w-full">
          <div>
            <b>{pickName(data.user)}</b> <Typography.Text type="secondary">({data.user.username})</Typography.Text>
            <div className="text-gray-500 text-sm mt-1">{t('permui.company')}:{data.company ? pickName(data.company) : '-'}</div>
          </div>

          {data.conflicts.length > 0 && (
            <Alert
              showIcon type={hasBlock ? 'error' : 'warning'}
              title={hasBlock ? t('permui.conflictBlock') : t('permui.conflictWarn')}
              description={<ul className="m-0 pl-4">{data.conflicts.map((c) => <li key={c.key}>{pickName(c)}</li>)}</ul>}
            />
          )}

          <section>
            <div className="font-medium mb-2">{t('permui.rolesAndSource')}</div>
            <Table<EffectiveRole>
              size="small" bordered pagination={false} rowKey="id" dataSource={data.roles} scroll={{ x: 'max-content' }}
              columns={[
                { title: t('permui.roleName'), render: (_, r) => <span>{pickName(r)} {r.superAdmin && <Tag color="red">{t('permui.superAll')}</Tag>}</span> },
                { title: t('permui.source'), render: (_, r) => <div className="flex flex-wrap gap-1">{sourceTags(r)}</div> },
                {
                  title: t('permui.dataScope'),
                  render: (_, r) => {
                    const n = Object.keys(r.dataScopes ?? {}).length;
                    return <span>{t(`iam.scope.${r.dataScope}`)}{n > 0 && <Typography.Text type="secondary"> · {t('permui.scopeOverride', { n })}</Typography.Text>}</span>;
                  },
                },
              ]}
            />
          </section>

          <section>
            <div className="flex items-center justify-between mb-2 gap-2">
              <span className="font-medium">{t('permui.funcPerms')}</span>
              <Input.Search allowClear style={{ maxWidth: 240 }} placeholder={t('permui.searchPerm')} value={keyword} onChange={(e) => setKeyword(e.target.value)} />
            </div>
            {groups.length === 0 ? <Typography.Text type="secondary">{t('permui.noPerm')}</Typography.Text> : (
              <Collapse
                size="small" key={keyword ? 'filtered' : 'all'} defaultActiveKey={keyword ? groups.map((g) => g.title) : undefined}
                items={groups.map((g) => ({
                  key: g.title, label: `${g.title} (${g.items.length})`,
                  children: g.items.map((p) => (
                    <div key={p.code} className="py-1 border-b border-gray-100 last:border-0">
                      {/* 权限码只放在悬停提示里 */}
                      <span title={p.code}>{pickName(p)}</span>
                      <div className="text-xs text-gray-400">{t('permui.fromRoles', { roles: p.roles.map(roleName).join('、') })}</div>
                    </div>
                  )),
                }))}
              />
            )}
          </section>

          {fieldRows.length > 0 && (
            <section>
              <div className="font-medium mb-2">{t('permui.fieldPerms')}</div>
              <Table
                size="small" bordered pagination={false} rowKey={(r) => `${r.key}|${r.access}`} dataSource={fieldRows} scroll={{ x: 'max-content' }}
                columns={[
                  { title: t('permui.fieldKey'), dataIndex: 'key' },
                  { title: t('permui.fieldAccess'), render: (_, r) => <Tag color={r.access === 'hidden' ? 'red' : 'orange'}>{r.access === 'hidden' ? t('permui.hidden') : t('permui.readonly')}</Tag> },
                  { title: t('permui.fromRole'), render: (_, r) => r.roles.map((x) => pickName(x)).join('、') },
                ]}
              />
            </section>
          )}

          <section>
            <Button onClick={() => setShowMenu((v) => !v)}>{showMenu ? t('permui.hideMenu') : t('permui.previewMenu')}</Button>
            <div className="text-xs text-gray-400 mt-1">{t('permui.previewHint')}</div>
            {showMenu && (menuTree.length
              ? <Tree className="mt-2" defaultExpandAll selectable={false} treeData={menuTree} />
              : <Typography.Text type="secondary" className="block mt-2">{t('permui.noMenu')}</Typography.Text>)}
          </section>
        </Space>
      )}
    </Drawer>
  );
}
