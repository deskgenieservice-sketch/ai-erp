// ============================================================
// AI 辅助填表与财务辅助接口
//   POST /ai/fill              任意单据:描述 + 文件 → 表头 / 明细建议值(逐字段带依据、把握程度、目录匹配结果)
//   POST /ai/fill-stage        经办结果识别:从已上传的签署版 / 水单 / 签认件里取签订日期、实付日期、签认金额等
//   POST /ai/voucher-draft     一句话描述业务 → 凭证分录草稿(科目只认启用的末级科目,借贷平衡由代码校验)
//   GET  /ai/bank-suggest/:id  银行流水里未勾兑的支出 / 收入 → 疑似「已审批但出纳还没登记付款」的单据
// AI 只出草稿,所有结果都要人核对后保存;AI 填过的字段保存时须逐个确认(见单据引擎 _ai 校验)
// ============================================================
import { Body, Controller, Get, Param, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { AiFillService, FILL_MAX_FILES, FILL_MAX_SIZE } from './ai-fill';
import { LlmService, setAiTag } from './llm.service';

const fillSchema = z.object({
  docType: z.string().min(1).max(64),
  text: z.string().max(8000).optional(),
});
const stageSchema = z.object({
  docType: z.string().min(1).max(64),
  docId: z.string().min(1).max(40),
  stage: z.string().min(1).max(40),
  attachmentIds: z.array(z.string().max(40)).min(1).max(5),
  text: z.string().max(4000).optional(),
});
const voucherSchema = z.object({ text: z.string().trim().min(2).max(2000) });

/** 付款类单据(出纳付款经办)及其收付方向 */
const PAY_DOCS: { model: string; code: string; nameZh: string; fixed?: Record<string, string>; direction: 'out' | 'in' }[] = [
  { model: 'paymentRequest', code: 'payment_request', nameZh: '业务支付申请', direction: 'out' },
  { model: 'depositPayment', code: 'deposit_payment', nameZh: '保证金付款单', direction: 'out' },
  { model: 'loanBill', code: 'loan_bill', nameZh: '借款单', direction: 'out' },
  { model: 'fundBill', code: 'payment', nameZh: '付款单', fixed: { docType: 'payment' }, direction: 'out' },
  { model: 'fundBill', code: 'receipt', nameZh: '收款单', fixed: { docType: 'receipt' }, direction: 'in' },
];

@Controller('ai')
export class AiAssistController {
  constructor(
    private readonly fillSvc: AiFillService,
    private readonly llm: LlmService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Post('fill')
  @UseInterceptors(FilesInterceptor('files', FILL_MAX_FILES, { limits: { fileSize: FILL_MAX_SIZE } }))
  async fill(@CurrentUser() u: AuthUser, @Body() body: Record<string, string>, @UploadedFiles() files: Express.Multer.File[] = []) {
    const dto = fillSchema.parse(body);
    // multer 默认按 latin1 解析文件名,中文名转回 utf8
    const list = files.map((f) => ({ buffer: f.buffer, mimetype: f.mimetype, originalname: Buffer.from(f.originalname, 'latin1').toString('utf8') }));
    setAiTag({ kind: 'fill', docType: dto.docType });
    return this.fillSvc.fill(u, dto.docType, { text: dto.text, files: list });
  }

  @Post('fill-stage')
  async fillStage(@CurrentUser() u: AuthUser, @Body(new ZodPipe(stageSchema)) dto: z.infer<typeof stageSchema>) {
    // 只有该单据上本阶段待办的处理人可以识别(需要能看单据)
    const files = await this.fillSvc.attachmentFiles(u, dto.docType, dto.docId, dto.attachmentIds);
    if (!files.length) throw new BizException('ai.fillEmpty', 400);
    setAiTag({ kind: 'fill', docType: dto.docType, docId: dto.docId });
    return this.fillSvc.fill(u, dto.docType, { text: dto.text, files, stage: dto.stage });
  }

  /** 凭证草稿:科目白名单 + 借贷平衡校验;不保存,前端核对后走手工凭证 */
  @Post('voucher-draft')
  @RequirePerm('finance:voucher:manage')
  async voucherDraft(@CurrentUser() u: AuthUser, @Body(new ZodPipe(voucherSchema)) dto: z.infer<typeof voucherSchema>) {
    const accounts = await this.prisma.account.findMany({ where: { isLeaf: true, isActive: true }, select: { code: true, nameZh: true }, orderBy: { code: 'asc' } });
    const prompt = [
      '你是会计助手,按中国企业会计准则把用户描述的业务编成记账凭证分录,只输出 JSON:',
      '{"summary":"凭证摘要","lines":[{"accountCode":"末级科目编码","summary":"分录摘要","debit":数字或0,"credit":数字或0}],"note":"需要人工确认的地方或空串"}',
      '规则:只用下面列出的末级科目;借贷必须相等;金额不确定就写 0 并在 note 里说明;不要编造科目。',
      `可用科目(编码=名称):${accounts.map((a) => `${a.code}=${a.nameZh}`).join(';')}`,
    ].join('\n');
    setAiTag({ kind: 'voucher' });
    const raw = await this.llm.chatJson<{ summary?: string; lines?: { accountCode?: string; summary?: string; debit?: unknown; credit?: unknown }[]; note?: string }>([
      { role: 'system', content: prompt }, { role: 'user', content: dto.text },
    ]);
    const warnings: string[] = [];
    const D = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? new Prisma.Decimal(n).toDecimalPlaces(2) : new Prisma.Decimal(0);
    };
    const lines = (raw.lines ?? []).slice(0, 30).map((l, i) => {
      const acc = accounts.find((a) => a.code === l.accountCode);
      if (!acc) warnings.push(`第 ${i + 1} 行科目「${l.accountCode ?? ''}」不存在或不是末级科目,请重选`);
      const debit = D(l.debit);
      const credit = D(l.credit);
      if (debit.gt(0) && credit.gt(0)) warnings.push(`第 ${i + 1} 行借贷同时有金额,请拆分`);
      return { accountCode: acc?.code ?? null, accountName: acc?.nameZh ?? null, summary: String(l.summary ?? raw.summary ?? '').slice(0, 200), debit: debit.toString(), credit: credit.toString() };
    });
    const dr = lines.reduce((s, l) => s.add(l.debit), new Prisma.Decimal(0));
    const cr = lines.reduce((s, l) => s.add(l.credit), new Prisma.Decimal(0));
    if (!dr.eq(cr)) warnings.push(`借方合计 ${dr.toFixed(2)} ≠ 贷方合计 ${cr.toFixed(2)},请调整`);
    if (dr.eq(0)) warnings.push('分录金额为 0,请补充金额');
    if (raw.note) warnings.push(String(raw.note).slice(0, 300));
    await this.audit.log(u.id, 'ai.voucher_draft', 'voucher', { lines: lines.length });
    return { summary: String(raw.summary ?? '').slice(0, 200), lines, debitTotal: dr.toString(), creditTotal: cr.toString(), balanced: dr.eq(cr) && dr.gt(0), warnings };
  }

  /**
   * 银行流水智能匹配建议:未勾兑的流水 ↔ 已审批、流程里有出纳付款节点、但还没登记付款的单据
   * 依据:币种一致、金额相等、流水日期不早于单据审批;流水号出现在单据号 / 摘要里优先
   * 纯规则计算,不调用大模型
   */
  @Get('bank-suggest/:bankId')
  @RequirePerm('finance:cashier')
  async bankSuggest(@Param('bankId') bankId: string) {
    const bank = await this.prisma.bankAccount.findUnique({ where: { id: bankId } });
    if (!bank) throw new BizException('common.notFound', 404);
    const lines = await this.prisma.bankStatementLine.findMany({ where: { bankAccountId: bankId, matchId: null }, orderBy: { txnDate: 'desc' }, take: 300 });
    const pending: { docType: string; nameZh: string; id: string; docNo: string; amount: Prisma.Decimal; direction: 'out' | 'in'; approvedAt: Date; title: string }[] = [];
    for (const p of PAY_DOCS) {
      const rows = await (this.prisma as unknown as Record<string, { findMany(a: object): Promise<Record<string, unknown>[]> }>)[p.model].findMany({
        where: { ...p.fixed, status: 'approved', paidDate: null, currency: bank.currency }, take: 500,
        select: { id: true, docNo: true, totalAmount: true, wfInstanceId: true, ...(p.model === 'fundBill' ? {} : { purpose: true }) },
      });
      const ids = rows.map((r) => String(r.wfInstanceId ?? '')).filter(Boolean);
      const insts = await this.prisma.wfInstance.findMany({ where: { id: { in: ids }, status: 'running', approvedAt: { not: null } }, select: { id: true, approvedAt: true, steps: true } });
      for (const r of rows) {
        const inst = insts.find((i) => i.id === r.wfInstanceId);
        // 只要流程还停在付款类经办节点的(已审批未付款)
        const list = (inst?.steps as { list?: { kind?: string; stage?: string }[] } | undefined)?.list ?? [];
        if (!inst || !list.some((st) => st.kind === 'handle' && (st.stage === 'pay' || st.stage === 'receive_fund'))) continue;
        pending.push({ docType: p.code, nameZh: p.nameZh, id: String(r.id), docNo: String(r.docNo), amount: r.totalAmount as Prisma.Decimal, direction: p.direction, approvedAt: inst.approvedAt!, title: String(r.purpose ?? r.docNo) });
      }
    }
    const out = [];
    for (const l of lines) {
      const dir = l.amount.lt(0) ? 'out' : 'in';
      const abs = l.amount.abs();
      const text = `${l.refNo ?? ''} ${l.summary ?? ''} ${l.counterparty ?? ''}`;
      const cands = pending
        .filter((p) => p.direction === dir && p.amount.eq(abs) && l.txnDate >= new Date(p.approvedAt.toISOString().slice(0, 10)))
        .map((p) => ({ ...p, amount: p.amount.toString(), score: (text.includes(p.docNo) ? 100 : 0) + Math.max(0, 30 - Math.round((l.txnDate.getTime() - p.approvedAt.getTime()) / 864e5)) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      if (cands.length) out.push({ statement: { id: l.id, txnDate: l.txnDate.toISOString().slice(0, 10), amount: l.amount.toString(), summary: l.summary, counterparty: l.counterparty, refNo: l.refNo }, candidates: cands });
    }
    return { bank: { id: bank.id, nameZh: bank.nameZh, currency: bank.currency }, suggestions: out };
  }
}
