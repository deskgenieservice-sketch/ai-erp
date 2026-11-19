// 项目成员维护:成员可查看本项目全部单据(角色数据范围为「参与项目」时生效)
// 项目经理或有「项目成员管理」权限的人可以增删成员;档案上的项目经理始终保留
import { DeleteOutlined, PlusOutlined, TeamOutlined } from '@ant-design/icons';
import { App, Button, Drawer, Select, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type Role = 'manager' | 'member';
interface MemberRow { key?: string; userId: string; role: Role; user?: Named & { username: string; position: string | null } }
interface MembersResult { canManage: boolean; members: MemberRow[] }

export function ProjectMembersButton({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<MemberRow[]>([]);
  const [busy, setBusy] = useState(false);
  const res = useApi(() => (open ? api<MembersResult>(`/eng/projects/${projectId}/members`) : Promise.resolve(undefined)), [open, projectId]);

  useEffect(() => { if (res.data) setRows(res.data.members.map((m) => ({ ...m, key: m.userId }))); }, [res.data]);

  const canManage = !!res.data?.canManage;
  const userOptions = (md?.users ?? []).map((u) => ({ value: u.id, label: pickName(u), disabled: rows.some((r) => r.userId === u.id) }));
  const patch = (i: number, p: Partial<MemberRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const save = async () => {
    if (rows.some((r) => !r.userId)) { message.warning(t('eng.memberPick')); return; }
    setBusy(true);
    try {
      await api(`/eng/projects/${projectId}/members`, { method: 'PUT', body: { members: rows.map(({ userId, role }) => ({ userId, role })) } });
      message.success(t('common.saved'));
      await res.reload();
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <Button icon={<TeamOutlined />} onClick={() => setOpen(true)}>{t('eng.members')}</Button>
      <Drawer
        open={open} onClose={() => setOpen(false)} size={560} destroyOnHidden title={t('eng.members')} loading={res.loading && !res.data}
        footer={canManage && (
          <Space>
            <Button icon={<PlusOutlined />} onClick={() => setRows([...rows, { key: `new-${Date.now()}`, userId: '', role: 'member' }])}>{t('eng.addMember')}</Button>
            <Button type="primary" loading={busy} onClick={save}>{t('common.save')}</Button>
          </Space>
        )}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('eng.membersHint')}</Typography.Paragraph>
        <Table<MemberRow>
          rowKey="key" size="small" pagination={false} dataSource={rows}
          columns={[
            {
              title: t('eng.memberUser'),
              render: (_, r, i) => (canManage && !r.user
                ? <Select showSearch optionFilterProp="label" size="small" style={{ width: 220 }} value={r.userId || undefined} options={userOptions} onChange={(v) => patch(i, { userId: v })} />
                : <span>{r.user ? pickName(r.user) : pickName(md?.users.find((u) => u.id === r.userId))}<span className="text-gray-400 ml-2">{r.user?.position ?? ''}</span></span>),
            },
            {
              title: t('eng.memberRole'), width: 140,
              render: (_, r, i) => (canManage
                ? <Select size="small" style={{ width: 120 }} value={r.role} onChange={(v) => patch(i, { role: v })} options={(['manager', 'member'] as Role[]).map((x) => ({ value: x, label: t(`eng.role.${x}`) }))} />
                : <Tag color={r.role === 'manager' ? 'gold' : undefined}>{t(`eng.role.${r.role}`)}</Tag>),
            },
            ...(canManage ? [{
              title: '', width: 48,
              render: (_: unknown, __: MemberRow, i: number) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => setRows(rows.filter((_r, j) => j !== i))} />,
            }] : []),
          ]}
        />
      </Drawer>
    </>
  );
}
