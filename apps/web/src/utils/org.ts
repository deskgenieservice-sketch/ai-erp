// 组织树工具:后端返回平铺列表,前端按 parentId 组装
import type { Named } from './format';
import { pickName } from './format';

export interface OrgRow extends Named {
  id: string;
  code: string;
  type: string;
  parentId: string | null;
  leaderId?: string | null;
  userCount?: number;
  sort?: number;
}

export interface OrgTreeNode {
  title: string;
  value: string;
  key: string;
  children: OrgTreeNode[];
  raw: OrgRow;
}

export function buildOrgTree(rows: OrgRow[], label: (o: OrgRow) => string = (o) => pickName(o)): OrgTreeNode[] {
  const nodes = new Map(rows.map((o) => [o.id, { title: label(o), value: o.id, key: o.id, children: [] as OrgTreeNode[], raw: o }]));
  const roots: OrgTreeNode[] = [];
  for (const o of rows) {
    const node = nodes.get(o.id)!;
    const parent = o.parentId ? nodes.get(o.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}
