// 通讯录:左侧组织树(点部门含下级筛选),顶部关键字搜索,右侧人员卡片(手机宽度下单列)
import { MailOutlined, MessageOutlined, PhoneOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons';
import { App, Avatar, Button, Card, Col, Empty, Input, Row, Spin, Tag, Tree } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Named, pickName } from '../../utils/format';
import { buildOrgTree, OrgRow } from '../../utils/org';
import { useApi } from '../../utils/useApi';

interface DirUser extends Named {
  id: string; username: string; deptId: string | null; phone: string | null; email: string | null; position: string | null;
  partTimeDeptIds: string[]; positions: (Named & { id: string; deptId: string; isPrimary: boolean })[];
}
interface Directory { orgs: OrgRow[]; users: DirUser[] }

export default function DirectoryPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { me } = useAuth();
  const [keyword, setKeyword] = useState('');
  const [deptId, setDeptId] = useState('');
  const dir = useApi(() => api<Directory>('/iam/directory', { query: { keyword } }), [keyword]);
  const orgs = dir.data?.orgs ?? [];
  const tree = useMemo(() => buildOrgTree(orgs), [orgs]);
  // 发起单聊后跳到消息页对应会话
  const chat = async (userId: string) => {
    try {
      const r = await api<{ id: string }>('/im/direct', { body: { userId } });
      navigate(`/im?c=${r.id}`);
    } catch (e) {
      message.error((e as Error).message);
    }
  };
  const nameOf = (id: string | null) => pickName(orgs.find((o) => o.id === id));

  // 选中部门及其全部下级
  const scope = useMemo(() => {
    if (!deptId) return null;
    const ids = new Set<string>();
    const walk = (id: string) => { ids.add(id); orgs.filter((o) => o.parentId === id).forEach((o) => walk(o.id)); };
    walk(deptId);
    return ids;
  }, [deptId, orgs]);
  const users = (dir.data?.users ?? []).filter((u) => !scope || (u.deptId && scope.has(u.deptId)) || u.partTimeDeptIds.some((d) => scope.has(d)));

  return (
    <Row gutter={[12, 12]}>
      <Col xs={24} lg={6} xl={5}>
        <Card size="small" title={t('org2.dirOrgs')} styles={{ body: { padding: 8, maxHeight: 360, overflow: 'auto' } }}>
          <Tree
            blockNode defaultExpandAll key={tree.length}
            treeData={[{ title: t('org2.dirAll'), key: '', children: tree }]}
            selectedKeys={[deptId]}
            onSelect={(keys) => setDeptId(String(keys[0] ?? ''))}
          />
        </Card>
      </Col>
      <Col xs={24} lg={18} xl={19}>
        <Card size="small" title={`${t('org2.dirTitle')} (${t('org2.dirCount', { n: users.length })})`}>
          <Input
            allowClear size="large" prefix={<SearchOutlined />} placeholder={t('org2.dirSearchPh')} className="mb-3"
            onChange={(e) => { if (!e.target.value) setKeyword(''); }} onPressEnter={(e) => setKeyword(e.currentTarget.value.trim())}
          />
          <Spin spinning={dir.loading}>
            {users.length === 0 ? <Empty /> : (
              <Row gutter={[12, 12]}>
                {users.map((u) => {
                  const primary = u.positions.find((p) => p.isPrimary);
                  const others = u.positions.filter((p) => !p.isPrimary);
                  return (
                    <Col key={u.id} xs={24} md={12} xl={8}>
                      <div className="erp-app-tile p-3 h-full">
                        <div className="flex items-center gap-3 mb-2">
                          <Avatar icon={<UserOutlined />} />
                          <div className="min-w-0">
                            <b>{pickName(u)}</b>
                            <div className="text-xs text-gray-500 truncate">{nameOf(u.deptId)}</div>
                          </div>
                        </div>
                        <div className="mb-2">
                          {primary && <Tag color="processing">{t('org2.dirPrimary')}:{pickName(primary)}</Tag>}
                          {!primary && u.position && <Tag>{u.position}</Tag>}
                          {others.map((p) => <Tag key={p.id}>{t('org2.dirPartTime')}:{pickName(p)}</Tag>)}
                        </div>
                        <div className="text-sm">
                          <PhoneOutlined /> {u.phone ? <a href={`tel:${u.phone}`}>{u.phone}</a> : '-'}
                        </div>
                        <div className="text-sm break-all">
                          <MailOutlined /> {u.email ? <a href={`mailto:${u.email}`}>{u.email}</a> : '-'}
                        </div>
                        {u.id !== me?.id && (
                          <Button size="small" className="mt-2" icon={<MessageOutlined />} onClick={() => chat(u.id)}>{t('im.sendMsg')}</Button>
                        )}
                      </div>
                    </Col>
                  );
                })}
              </Row>
            )}
          </Spin>
        </Card>
      </Col>
    </Row>
  );
}
