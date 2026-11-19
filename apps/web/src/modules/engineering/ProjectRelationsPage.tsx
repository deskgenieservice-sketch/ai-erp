// 项目全景:PJ → 合同 CT → 后续单据(计量 / 结算 / 发货 / 收付款……)的关系树,点击节点打开单据
import { ApartmentOutlined } from '@ant-design/icons';
import { Card, Empty, Select, Space, Spin, Tag, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { DocStatusTag } from '../../components/StatusTag';
import { money, Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { ProjectMembersButton } from './ProjectMembers';

interface RelNode {
  docType: string; id: string; docNo: string; contractCode: string | null; title: string; status: string; amount: string; currency: string;
  children: RelNode[];
}
interface Relations {
  project: Named & { id: string; code: string; kind: string };
  tree: RelNode[];
  expenseClaims: { id: string; docNo: string; reason: string; status: string; totalAmount: string }[];
}

/** 统计树里的单据数 */
const countNodes = (nodes: RelNode[]): number => nodes.reduce((s, n) => s + 1 + countNodes(n.children), 0);

export default function ProjectRelationsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const md = useMasterdata();
  const [params, setParams] = useSearchParams();
  const [projectId, setProjectId] = useState<string | undefined>(params.get('project') ?? undefined);
  const { data, loading } = useApi(() => (projectId ? api<Relations>(`/eng/projects/${projectId}/relations`) : Promise.resolve(null)), [projectId]);

  const toTree = (nodes: RelNode[]): DataNode[] => nodes.map((n) => ({
    key: `${n.docType}:${n.id}`,
    title: (
      <span className="inline-flex flex-wrap items-center gap-1 py-0.5" onClick={() => navigate(`/biz/${n.docType}/${n.id}`)}>
        <Tag color="blue" style={{ marginInlineEnd: 0 }}>{t(`doctype.${n.docType}`)}</Tag>
        {n.contractCode && <Tag color="purple" style={{ marginInlineEnd: 0 }}>{n.contractCode}</Tag>}
        <Typography.Link>{n.docNo}</Typography.Link>
        <span className="text-gray-600">{n.title}</span>
        <span className="text-gray-400">{money(n.amount)} {n.currency}</span>
        <DocStatusTag status={n.status} />
      </span>
    ),
    children: toTree(n.children),
  }));

  const treeData = useMemo(() => (data ? toTree(data.tree) : []), [data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Card
      size="small"
      title={<span><ApartmentOutlined /> {t('menu.projectRelations')}</span>}
      extra={
        <Select
          showSearch optionFilterProp="label" placeholder={t('eng.pickProject')} style={{ width: 360 }} value={projectId}
          onChange={(v) => { setProjectId(v); setParams({ project: v }); }}
          options={md?.projects.map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))}
        />
      }
    >
      {!projectId ? <Empty description={t('eng.pickProject')} /> : loading ? <Spin /> : !data ? <Empty /> : (
        <>
          <Space className="mb-3" wrap>
            <Tag color="geekblue" style={{ fontSize: 14, padding: '2px 10px' }}>{data.project.code}</Tag>
            <Typography.Text strong>{pickName(data.project)}</Typography.Text>
            <Typography.Text type="secondary">{t('eng.relationCount', { n: countNodes(data.tree) + data.expenseClaims.length })}</Typography.Text>
            <ProjectMembersButton projectId={data.project.id} />
          </Space>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('eng.relationHint')}</Typography.Paragraph>
          {treeData.length ? <Tree treeData={treeData} defaultExpandAll blockNode selectable={false} key={projectId} /> : <Empty />}
          {!!data.expenseClaims.length && (
            <div className="mt-4">
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('doctype.expense_claim')}({data.expenseClaims.length})</span></div>
              {data.expenseClaims.map((c) => (
                <div key={c.id} className="erp-app-tile px-3 py-1 cursor-pointer flex gap-2 items-center" onClick={() => navigate(`/expense/claims/${c.id}`)}>
                  <Typography.Link>{c.docNo}</Typography.Link><span>{c.reason}</span><span className="text-gray-400">{money(c.totalAmount)} CNY</span><DocStatusTag status={c.status} />
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
