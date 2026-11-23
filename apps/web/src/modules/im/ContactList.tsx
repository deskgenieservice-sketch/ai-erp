// 通讯录(消息页左栏的「通讯录」页签),两种显示,可切换并记住选择:
//   层级:集团 → 分公司 → 部门 → 人员,逐级展开(兼职人员在兼职部门下也出现,标「兼」)
//   平铺:按部门分组全部铺开,组标题是完整部门路径
// 点某个人由父组件打开与他的对话
// 系统管理账号(超级管理员、三员)后端已过滤,不在通讯录里
import { ApartmentOutlined, BankOutlined, MailOutlined, PhoneOutlined, SearchOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { Empty, Input, Segmented, Spin, Tag, Tooltip, Tree, TreeSelect, theme } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Named, pickName } from '../../utils/format';
import { buildOrgTree, OrgRow } from '../../utils/org';
import { useApi } from '../../utils/useApi';
import { StatusAvatar, StatusText } from '../../components/WorkStatus';
import { UserAvatar } from '../../components/UserAvatar';
import { useUnread } from '../../layout/unreadStore';

export interface DirUser extends Named {
  id: string; username: string; deptId: string | null; phone: string | null; email: string | null; position: string | null;
  /** 工作状态(本人在个人设置 / 头像菜单里设的) */
  workStatus?: string; workStatusNote?: string | null;
  partTimeDeptIds: string[]; positions: (Named & { id: string; deptId: string; isPrimary: boolean })[];
}
interface Directory { orgs: OrgRow[]; users: DirUser[] }

export function ContactList({ activePeerId, opening, onPick }: { activePeerId?: string | null; opening?: string | null; onPick: (u: DirUser) => void }) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { me } = useAuth();
  const [kw, setKw] = useState('');
  const [deptId, setDeptId] = useState<string | undefined>();
  const [mode, setMode] = useState<'tree' | 'flat'>(() => {
    try { return localStorage.getItem('erp_contacts_mode') === 'flat' ? 'flat' : 'tree'; } catch { return 'tree'; }
  });
  const changeMode = (m: 'tree' | 'flat') => {
    setMode(m);
    try { localStorage.setItem('erp_contacts_mode', m); } catch { /* 浏览器禁用存储时只在本次生效 */ }
  };
  const [expanded, setExpanded] = useState<string[] | null>(null);
  // 有人上线 / 下线 / 改状态时服务端推 presence,重新取一次(只显示真实在线的人的状态)
  const { presence } = useUnread();
  const dir = useApi(() => api<Directory>('/iam/directory'), [presence]);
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

  // ---------------- 层级模式 ----------------
  const filtering = !!k || !!deptId;
  const person = (u: DirUser, partTime: boolean) => {
    const self = u.id === me?.id;
    return (
      <span className="flex items-center gap-2 py-0.5 min-w-0">
        <StatusAvatar status={self ? me?.workStatus : u.workStatus} note={self ? me?.workStatusNote : u.workStatusNote} size={24}>
          <UserAvatar userId={u.id} name={pickName(u)} size="small" style={{ background: self ? token.colorTextQuaternary : token.colorPrimary }} />
        </StatusAvatar>
        <span className="truncate"><b>{pickName(u)}</b></span>
        <StatusText status={self ? me?.workStatus : u.workStatus} note={null} size={11} />
        {partTime && <Tag className="!m-0 !text-[10px] !leading-4 !px-1">{t('org2.dirPartTimeShort')}</Tag>}
        {self && <Tag className="!m-0 !text-[10px] !leading-4 !px-1">{t('org2.dirMe')}</Tag>}
        <span className="truncate text-xs" style={{ color: token.colorTextSecondary }}>{posText(u)}</span>
        {opening === u.id && <Spin size="small" />}
      </span>
    );
  };
  const orgTree = useMemo(() => {
    // 子树里的人数(按人去重,主部门 + 兼职部门都算)
    const countOf = (id: string): Set<string> => {
      const set = new Set<string>();
      for (const u of users) if (u.deptId === id || u.partTimeDeptIds.includes(id)) set.add(u.id);
      for (const c of orgs.filter((o) => o.parentId === id)) countOf(c.id).forEach((x) => set.add(x));
      return set;
    };
    const build = (o: OrgRow): DataNode | null => {
      const kids = orgs.filter((x) => x.parentId === o.id).map(build).filter(Boolean) as DataNode[];
      const members = users
        .filter((u) => u.deptId === o.id || u.partTimeDeptIds.includes(o.id))
        .sort((a, b) => Number(a.deptId !== o.id) - Number(b.deptId !== o.id))
        .map((u): DataNode => ({ key: `u:${u.id}:${o.id}`, isLeaf: true, selectable: u.id !== me?.id, title: person(u, u.deptId !== o.id) }));
      const n = countOf(o.id).size;
      // 通讯录只列有人员的部门(完整部门架构在「组织架构」页维护)
      if (!n) return null;
      const icon = o.type === 'company' ? <BankOutlined /> : <ApartmentOutlined />;
      return {
        key: `o:${o.id}`,
        title: <span className="flex items-center gap-1">{icon}<b>{pickName(o)}</b><span className="text-xs" style={{ color: token.colorTextTertiary }}>({n})</span></span>,
        children: [...members, ...kids],
      };
    };
    return orgs.filter((o) => !o.parentId || !orgs.some((x) => x.id === o.parentId)).map(build).filter(Boolean) as DataNode[];
  }, [users, orgs, filtering, opening, me?.id, token]); // eslint-disable-line react-hooks/exhaustive-deps
  // 默认展开集团与分公司(看得到各部门),部门收起;搜索 / 筛选时全部展开
  const defaultExpanded = useMemo(() => orgs.filter((o) => o.type === 'company').map((o) => `o:${o.id}`), [orgs]);
  const allOrgKeys = useMemo(() => orgs.map((o) => `o:${o.id}`), [orgs]);
  useEffect(() => { if (filtering) setExpanded(null); }, [filtering]);
  const expandedKeys = filtering ? allOrgKeys : expanded ?? defaultExpanded;
  const pickByKey = (key: string) => {
    const id = key.split(':')[1];
    const u = (dir.data?.users ?? []).find((x) => x.id === id);
    if (u && u.id !== me?.id) onPick(u);
  };
  const activeKeys = activePeerId ? orgs.map((o) => `u:${activePeerId}:${o.id}`) : [];

  return (
    <div className="flex flex-col h-full">
      <div className="px-2 pb-2 flex gap-2 items-center">
        <Segmented
          size="small" value={mode} onChange={(v) => changeMode(v as 'tree' | 'flat')}
          options={[
            { value: 'tree', icon: <Tooltip title={t('org2.dirModeTree')}><ApartmentOutlined /></Tooltip> },
            { value: 'flat', icon: <Tooltip title={t('org2.dirModeFlat')}><UnorderedListOutlined /></Tooltip> },
          ]}
        />
        <Input allowClear size="small" prefix={<SearchOutlined />} placeholder={t('org2.dirSearchPh')} value={kw} onChange={(e) => setKw(e.target.value)} />
        <TreeSelect
          allowClear treeDefaultExpandAll size="small" placeholder={t('org2.dirAll')} style={{ width: 120, flexShrink: 0 }}
          popupMatchSelectWidth={false} value={deptId} onChange={(v) => setDeptId(v ?? undefined)} treeData={tree}
        />
      </div>
      <div className="flex-1 overflow-auto">
        <Spin spinning={dir.loading}>
          {users.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> : mode === 'tree' ? (
            <Tree
              blockNode showLine={{ showLeafIcon: false }} className="px-1"
              treeData={orgTree} expandedKeys={expandedKeys} selectedKeys={activeKeys}
              onExpand={(keys) => setExpanded(keys.map(String))}
              onSelect={(_keys, info) => {
                const key = String(info.node.key);
                if (key.startsWith('u:')) pickByKey(key);
                // 点部门名称 = 展开 / 收起
                else if (!filtering) setExpanded(expandedKeys.includes(key) ? expandedKeys.filter((x) => x !== key) : [...expandedKeys, key]);
              }}
            />
          ) : groups.map(([gid, list]) => (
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
                    <StatusAvatar status={self ? me?.workStatus : u.workStatus} note={self ? me?.workStatusNote : u.workStatusNote}>
                      <UserAvatar userId={u.id} name={pickName(u)} style={{ background: self ? token.colorTextQuaternary : token.colorPrimary }} />
                    </StatusAvatar>
                    <div className="min-w-0 flex-1">
                      <div className="truncate flex items-center gap-2">
                        <b>{pickName(u)}</b>
                        <StatusText status={self ? me?.workStatus : u.workStatus} note={self ? me?.workStatusNote : u.workStatusNote} size={11} />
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
