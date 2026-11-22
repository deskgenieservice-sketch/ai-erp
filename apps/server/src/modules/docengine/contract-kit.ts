// ============================================================
// 合同性质与计价方式(主合同、分包合同、销售合同共用)
//   经营合同:有明细(单价合同 = 工程量清单;总价 / 费率合同 = 付款节点或大项,详细清单放「明细附件」),可下推计量、结算、收付款
//   框架协议:无明细,金额填上限(可空),不能下推,不计入合同额统计
//   意向书 / 备忘录、普通协议(保密、合作、授权等):无明细、无金额,只走审批、签订、备案
// ============================================================
import { z } from 'zod';
import type { DocDef, FieldMeta } from './doc-def';

const opts = (pairs: [string, string, string][]) => pairs.map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));

export const CONTRACT_NATURES = opts([
  ['business', '经营合同', 'Commercial Contract'], ['framework', '框架协议', 'Framework Agreement'],
  ['intent', '意向书 / 备忘录', 'LOI / MOU'], ['general', '普通协议(保密 / 合作 / 授权等)', 'General Agreement (NDA, cooperation, etc.)'],
]);
export const PRICING_MODES = opts([
  ['unit', '单价合同(按清单计量)', 'Re-measurement (unit rates)'], ['lump', '总价合同(固定总价)', 'Lump Sum'], ['cost', '费率 / 成本加酬金', 'Cost Plus / Fee'],
]);

/** 表头字段:合同性质 + 计价方式(只有经营合同才选计价方式;贸易合同不需要计价方式) */
export function contractNatureFields(section: string, withPricing: boolean): FieldMeta[] {
  return [
    { key: 'contractNature', labelZh: '合同性质', labelEn: 'Contract Nature', type: 'select', options: CONTRACT_NATURES, required: true, section, list: true },
    ...(withPricing ? [{
      key: 'pricingMode', labelZh: '计价方式', labelEn: 'Pricing', type: 'select', options: PRICING_MODES, required: true, section,
      showWhen: { field: 'contractNature', equals: 'business' }, requiredWhenShown: true,
    } as FieldMeta] : []),
  ];
}

export const contractNatureSchema = {
  contractNature: z.enum(CONTRACT_NATURES.map((x) => x.value) as [string, ...string[]]).default('business'),
  pricingMode: z.enum(PRICING_MODES.map((x) => x.value) as [string, ...string[]]).nullish().transform((v) => v || 'unit'),
};

/** 套到合同单据定义上:经营合同才有明细;总价 / 费率合同的明细标题改为「付款节点 / 大项」;默认经营合同 + 单价 */
export function withContractNature(def: DocDef, opts: { pricing: boolean; section?: string }): DocDef {
  const section = opts.section ?? 'basic';
  const nodesTitle = { titleZh: '付款节点 / 大项(详细清单放明细附件)', titleEn: 'Payment Milestones / Major Items (detail in line attachments)' };
  return {
    ...def,
    fields: [...contractNatureFields(section, opts.pricing), ...def.fields],
    headerSchema: def.headerSchema.extend(opts.pricing ? contractNatureSchema : { contractNature: contractNatureSchema.contractNature }),
    linesWhen: { field: 'contractNature', in: ['business'] },
    linesTitleWhen: opts.pricing
      ? [{ field: 'pricingMode', equals: 'lump', ...nodesTitle }, { field: 'pricingMode', equals: 'cost', ...nodesTitle }]
      : undefined,
    defaults: (u) => ({ contractNature: 'business', ...(opts.pricing ? { pricingMode: 'unit' } : {}), ...(def.defaults?.(u) ?? {}) }),
    conditionFields: [...(def.conditionFields ?? []), { key: 'contractNature', nameZh: '合同性质', nameEn: 'Contract nature' }],
  };
}
