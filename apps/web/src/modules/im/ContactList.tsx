// 通讯录列表(消息页左栏的「通讯录」页签):按部门分组,一行一人;点某个人由父组件打开与他的对话
// 系统管理账号(超级管理员、三员)后端已过滤,不在通讯录里
import { MailOutlined, PhoneOutlined, SearchOutlined } from '@ant-design/icons';
import { Avatar, Empty, Input, Spin, Tag, TreeSelect, theme } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Named, pickName } from '../../utils/format';
import { buildOrgTree, OrgRow } from '../../utils/org';
import { useApi } from '../../utils/useApi';
import { firstChar } from './types';

export interface DirUser extends Named {
  id: string; username: string; deptId: string | null; phone: string | null; email: string | null; position: string | null;
  partTimeDeptIds: string[]; positions: (Named & { id: string; deptId: string; isPrimary: boolean })[];
}
interface Directory { orgs: OrgRow[]; users: DirUser[] }

export function ContactList({ activePeerId, opening, onPick }: { activePeerId?: string | null; opening?: string | null; onPick: (u: DirUser) => void }) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { me } = useAuth();
  const [kw, setKw] = useState('');
  const [deptId, setDeptId] = useState<string | undefined>();
  const dir = useApi(() => api<Directory>('/iam/directory'), []);
  const orgs = useMemo(() => dir.data?.orgs ?? [], [dir.data]);
  const tree = useMemo(() => buildOrgTree(orgs), [orgs]);

  // 部门筛选含下级;关键字在本地过滤(姓名 / 账号 / 电话 / 邮箱 / 岗位)
  const scope = useMemo(() => {
    if (!deptId) return null;
    const ids = new Set<string>();
    const walk = (id: string) => { ids.add(id); orgs.filter((o) => o.parentId === id).forEach((o) => walk(o.id)); };
    walk(deptId);
    return ids;
  }, [deptId, orgs]);
  const posText = (u: DirUser) => {
    const primary = u.positions.find((p) => p.isPrimary);
    const others = u.positions.filter((p) => !p.isPrimary).map((p) => pickName(p));
    return [primary ? pickName(primary) : u.position, ...others].filter(Boolean).join(' · ');
  };
  const k = kw.trim().toLowerCase();
  const users = (dir.data?.users ?? [])
    .filter((u) => !scope || (u.deptId && scope.has(u.deptId)) || u.partTimeDeptIds.some((d) => scope.has(d)))
    .filter((u) => !k || [u.nameZh, u.nameEn, u.username, u.phone, u.email, posText(u)].some((x) => x?.toLowerCase().includes(k)));

  // 部门完整路径(不含最顶层公司),如「海外工程部 / 阿布贾项目部」,看得出上下级
  const deptPath = (id: string) => {
    const names: string[] = [];
    let o = orgs.find((x) => x.id === id);
    for (let i = 0; o && i < 10; i++) {
      if (o.parentId) names.unshift(pickName(o));
      o = o.parentId ? orgs.find((x) => x.id === o!.parentId) : undefined;
    }
    return names.join(' / ');
  };

  // 按主部门分组,组顺序跟组织架构一致
  const groups = useMemo(() => {
    const order = orgs.map((o) => o.id);
    const m = new Map<string, DirUser[]>();
    for (const u of users) m.set(u.deptId ?? '', [...(m.get(u.deptId ?? '') ?? []), u]);
    return [...m.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  }, [users, orgs]);

  return (
    <div className="flex flex-col h-full">
      <div className="px-2 pb-2 flex gap-2">
        <Input allowClear size="small" prefix={<SearchOutlined />} placeholder={t('org2.dirSearchPh')} value={kw} onChange={(e) => setKw(e.target.value)} />
        <TreeSelect
          allowClear treeDefaultExpandAll size="small" placeholder={t('org2.dirAll')} style={{ width: 120, flexShrink: 0 }}
          popupMatchSelectWidth={false} value={deptId} onChange={(v) => setDeptId(v ?? undefined)} treeData={tree}
        />
      </div>
      <div className="flex-1 overflow-auto">
        <Spin spinning={dir.loading}>
          {users.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> : groups.map(([gid, list]) => (
            <div key={gid}>
              <div className="px-3 py-1 text-xs" style={{ background: token.colorFillQuaternary, color: token.colorTextSecondary }}>
                {deptPath(gid) || '-'} · {list.length}
              </div>
              {list.map((u) => {
                const self = u.id === me?.id;
                return (
                  <div
                    key={u.id} role={self ? undefined : 'button'} tabIndex={self ? -1 : 0}
                    className={`px-3 py-2 flex items-center gap-2 ${self ? '' : 'cursor-pointer erp-app-tile'}`}
                    style={{ background: u.id === activePeerId ? token.colorPrimaryBg : undefined }}
                    onClick={() => !self && onPick(u)} onKeyDown={(e) => !self && e.key === 'Enter' && onPick(u)}
                  >
                    <Avatar style={{ background: self ? token.colorTextQuaternary : token.colorPrimary, flexShrink: 0 }}>{firstChar(pickName(u))}</Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="truncate">
                        <b>{pickName(u)}</b>
                        {self && <Tag className="!ml-2">{t('org2.dirMe')}</Tag>}
                        {opening === u.id && <Spin size="small" className="!ml-2" />}
                      </div>
                      <div className="truncate text-xs" style={{ color: token.colorTextSecondary }}>{posText(u) || '-'}</div>
                    </div>
                    {/* 有电话 / 邮箱才显示;点图标拨号 / 写邮件,不触发聊天 */}
                    <div className="flex gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {u.phone && <a href={`tel:${u.phone}`} title={u.phone} aria-label={u.phone}><PhoneOutlined /></a>}
                      {u.email && <a href={`mailto:${u.email}`} title={u.email} aria-label={u.email}><MailOutlined /></a>}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </Spin>
      </div>
    </div>
  );
}
