// 项目-合同编码体系:PJ(项目)统御 CT(合同)
// 所有合同(主合同 / 分包合同 / 销售合同 / 采购订单)必须选择已立项的项目,审批通过时生成 CT 编码
// 项目-合同编码是公共编码体系(贸易 / 生产 / 工程共用),放在单据引擎层
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import { generateCode } from '../../core/code-rules';
import type { DocRecord, FieldMeta } from './doc-def';

type ContractModel = 'salesContract' | 'purchaseOrder' | 'mainContract' | 'subContract';

/** 合同编码字段(只读,列表可见) */
export const CONTRACT_CODE_FIELD: FieldMeta = {
  key: 'contractCode', labelZh: '合同编码(CT)', labelEn: 'Contract Code (CT)', type: 'text', readonly: true, section: 'basic', list: true,
};

/** 校验所选项目存在且在用 */
export async function assertProjectActive(db: Prisma.TransactionClient, projectId: unknown) {
  const p = projectId ? await db.project.findUnique({ where: { id: String(projectId) } }) : null;
  if (!p || p.status !== 'active') throw new BizException('eng.projectRequired');
}

/** 审批通过:生成 CT 编码(已生成的不重复生成) */
export async function assignContractCode(db: Prisma.TransactionClient, model: ContractModel, doc: DocRecord) {
  if (doc.contractCode) return;
  const code = await generateCode(db, 'contract', doc.docDate as Date);
  await (db[model] as unknown as { update(a: object): Promise<unknown> }).update({ where: { id: doc.id }, data: { contractCode: code } });
}
