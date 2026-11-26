// ============================================================
// 年度申报资料包:一个 Excel 汇总某公司某财年的申报底稿
//   sheet 依次:说明 / 试算平衡表 / 总账明细 / 资产卡片(会计)/ 资本免税额表 / 税务计算表 / VAT 月度汇总 / WHT 清单 / PAYE 员工年度汇总
//   全部复用现有取数(试算平衡表 gl.summary、VAT tax.summary、WHT tax.wht、资产 assets.register、资本免税额与税务计算表);
//   PAYE 只读 payroll 已审批工资表,不改 payroll 代码。资料包只读:不落库、不改账。
// ponytail: 总账明细最多 5000 行(与仓库账簿导出口径一致),超出时在明细末尾与说明页标注「已截断」;全量明细请用总账明细账导出。
// ponytail: PAYE 年度汇总按工资表所在期间归集到财年,币种按工资表本位币(尼日利亚 = NGN),未折算。
// ============================================================
import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../../common/prisma';
import { companyOfOrg } from '../../../core/books';
import { AssetService } from '../asset.service';
import { GlService } from '../gl.service';
import { POSTED } from '../pl-closing';
import { TaxService } from '../tax.service';
import { CapitalAllowanceService } from './capital-allowance.service';
import { addMonths, fiscalRange } from './fiscal';
import { CountryParamService } from './params.service';
import { TaxComputationService } from './tax-computation.service';

const GL_ROW_LIMIT = 5000;
const r2 = (v: number) => Math.round(v * 100) / 100;

@Injectable()
export class AnnualPackService {
  constructor(
    private readonly prisma: PrismaService, private readonly gl: GlService, private readonly tax: TaxService, private readonly assets: AssetService,
    private readonly ca: CapitalAllowanceService, private readonly comp: TaxComputationService, private readonly params: CountryParamService,
  ) {}

  async build(companyId: string, fiscalYear: number) {
    const c = await this.ca.context(companyId);
    const bookId = c.bookId;
    const { from, to } = fiscalRange(fiscalYear, c.fiscalStartMonth);
    const caRes = await this.ca.get(companyId, fiscalYear);
    const compRes = await this.comp.get(companyId, fiscalYear);
    const res = compRes.result;
    const pendingParams = (await this.params.list(c.pack.code)).filter((p) => p.status !== 'confirmed');

    const wb = new ExcelJS.Workbook();
    const sheet = (name: string, title: string, head: string[], rows: (string | number | null)[][], money: number[] = []) => {
      const ws = wb.addWorksheet(name);
      ws.addRow([title]).font = { bold: true, size: 13 };
      ws.addRow(head).font = { bold: true };
      rows.forEach((r) => ws.addRow(r));
      ws.columns.forEach((col, i) => { col.width = money.includes(i) ? 16 : i === 1 ? 32 : 18; if (money.includes(i)) col.numFmt = '#,##0.00'; });
      return ws;
    };
    const head = `${c.org.nameZh}  FY${fiscalYear}  ${from} ~ ${to}`;

    // 总账明细(最多 GL_ROW_LIMIT 行)
    let glRows: (string | number | null)[][] = [];
    let truncated = false;
    let tb: Awaited<ReturnType<GlService['summary']>>['rows'] = [];
    let vat: (string | number | null)[][] = [];
    let wht: (string | number | null)[][] = [];
    if (bookId) {
      const ids = await this.gl.bookIds(bookId, true);
      const lines = await this.prisma.voucherLine.findMany({
        where: { voucher: { bookId: { in: ids }, status: { in: POSTED }, period: { gte: from, lte: to } } },
        include: { voucher: { select: { voucherNo: true, voucherDate: true, period: true } } },
        orderBy: [{ voucher: { voucherDate: 'asc' } }, { voucher: { voucherNo: 'asc' } }, { seq: 'asc' }],
        take: GL_ROW_LIMIT + 1,
      });
      truncated = lines.length > GL_ROW_LIMIT;
      glRows = lines.slice(0, GL_ROW_LIMIT).map((l) => [l.voucher.voucherDate.toISOString().slice(0, 10), l.voucher.period, l.voucher.voucherNo, l.accountCode, l.summary, Number(l.debit), Number(l.credit)]);
      tb = (await this.gl.summary({ bookId, from, to, includeChildren: true })).rows;

      // VAT 月度汇总:按公司国家的辖区取 12 个月 summary
      for (let i = 0; i < 12; i++) {
        const p = addMonths(from, i);
        const s = (await this.tax.summary(bookId, p, true)).jurisdictions.find((x) => x.jurisdiction === c.pack.code);
        vat.push(s ? [p, s.vat.output, s.vat.input, s.vat.broughtForward, s.vat.payable, s.vat.carriedForward, s.vat.paid, s.dueDate] : [p, 0, 0, 0, 0, 0, 0, '']);
      }
      const whtRow = (side: string) => (x: Awaited<ReturnType<TaxService['wht']>>) => x.rows.map((r) => {
        const p = r.partner as { code: string; nameZh: string; taxNo: string | null } | null;
        return [side, p ? `${p.code} ${p.nameZh}` : '(未填往来单位)', p?.taxNo ?? '', r.codes.join(', '), r.base, r.tax, r.count];
      });
      wht = [...whtRow('代扣')(await this.tax.wht(bookId, from, to, true, 'payable')), ...whtRow('被扣缴')(await this.tax.wht(bookId, from, to, true, 'receivable'))];
    }

    // 说明
    const ws0 = wb.addWorksheet('说明');
    ws0.addRow([`年度申报资料包  ${head}`]).font = { bold: true, size: 13 };
    ws0.addRow(['公司', c.org.nameZh, c.org.nameEn]);
    ws0.addRow(['国家包', c.pack.code]);
    ws0.addRow(['财年', `FY${fiscalYear}`, `${from} ~ ${to}`]);
    ws0.addRow(['生成时间', new Date().toISOString()]);
    ws0.addRow(['资本免税额状态', caRes.status === 'final' ? '已定稿' : '草稿 / 实时计算']);
    ws0.addRow(['税务计算表状态', compRes.status === 'final' ? '已定稿' : '草稿 / 实时计算']);
    if (truncated) ws0.addRow(['提示', `总账明细超过 ${GL_ROW_LIMIT} 行,已截断`]);
    ws0.addRow([]);
    ws0.addRow([`未确认参数(${pendingParams.length}):以下参数尚待会计师确认,相关数字仅供参考`]).font = { bold: true };
    for (const p of pendingParams) ws0.addRow([p.key, p.nameZh, String(p.value), p.source]);
    ws0.columns.forEach((col, i) => { col.width = i === 0 ? 24 : i === 1 ? 44 : 24; });

    sheet('试算平衡表', `试算平衡表  ${head}`, ['科目编码', '科目名称', '期初', '本期借方', '本期贷方', '期末'], tb.map((r) => [r.code, r.nameZh, r.opening, r.debit, r.credit, r.closing]), [2, 3, 4, 5]);
    const glWs = sheet('总账明细', `总账明细  ${head}`, ['日期', '期间', '凭证号', '科目', '摘要', '借方', '贷方'], glRows, [5, 6]);
    if (truncated) glWs.addRow([`(已截断:仅显示前 ${GL_ROW_LIMIT} 行)`]);

    // 资产卡片(会计):该公司名下资产在财年末的账面
    const reg = await this.assets.register(to);
    const own: typeof reg.rows = [];
    for (const r of reg.rows) if (r.dept && (await companyOfOrg(this.prisma, r.dept.id)) === companyId) own.push(r);
    sheet('资产卡片(会计)', `资产卡片(会计)  ${head}`, ['资产编号', '名称', '类别', '入账日期', '原值', '减值准备', '使用月数', '本期折旧', '累计折旧', '净值', '状态'],
      own.map((r) => [r.docNo, r.assetName, r.category, r.docDate, r.original, r.impairment, r.usefulLifeMonths, r.current, r.accum, r.net, r.state]), [4, 5, 7, 8, 9]);

    const reasonText: Record<string, string> = {
      ok: '正常', legacy: '旧资产过渡', legacy_one_off: '旧资产过渡(已用年数已满,一次给余额)', no_class: '未设税务类别', vat_unverified: '待核实(VAT 缴纳情况未知)',
      vat_not_paid: 'VAT 未缴,不可计提', disposed_in_year: '当年处置(平衡调整待会计师确认)', pre_transition: '过渡前财年', nominal_reached: '已计提至名义值',
    };
    sheet('资本免税额表', `资本免税额表  ${head}`, ['资产编号', '名称', '税务类别', '成本', '年率%', '本年月数', '期初净值', '本年免税额', '期末净值', '状态', '说明'],
      caRes.lines.map((l) => [l.docNo, l.assetName, l.taxClass ?? '', l.cost, l.ratePct, l.months, l.opening, l.allowance, l.closing, l.status, reasonText[l.reason] ?? l.reason]), [3, 6, 7, 8]);

    const kv: (string | number | null)[][] = [
      ['会计利润', res.accountingProfit], ['加回:会计折旧', res.depreciationAddBack],
      ...res.adjustments.map((a) => [`${a.type === 'add' ? '加' : '减'}:${a.desc}`, a.type === 'add' ? a.amount : -a.amount]),
      ['可评税利润', res.assessableProfit], ['亏损弥补:上年结转', res.loss.broughtForward], ['亏损弥补:本年使用', res.loss.used], ['亏损结转下年', res.loss.carriedForward],
      ['亏损弥补后利润', res.profitAfterLoss],
      ['资本免税额:本年', res.ca.current], ['资本免税额:上年结转', res.ca.broughtForward], ['资本免税额:可用额', res.ca.available], [`资本免税额:抵扣上限(${res.ca.capPct}%)`, res.ca.cap],
      ['资本免税额:本年抵扣', res.ca.used], ['资本免税额:结转下年', res.ca.carriedForward], ['应税利润', res.taxableProfit],
      [`企业所得税(${res.citRate}%${res.smallCompany ? ',小公司' : ''})`, res.cit], [`发展税(${res.devLevyRate}%,依据:应税利润)`, res.devLevy], ['应缴合计', res.totalTax],
      ['最低有效税率适用', res.minEtr.applies ? '是' : '否'], ['有效税率 ETR %', res.minEtr.etr], ['补税参考额(参考,待会计师确认)', res.minEtr.topUp],
    ];
    sheet('税务计算表', `税务计算表  ${head}`, ['项目', '金额'], kv, [1]);
    sheet('VAT月度汇总', `VAT 月度汇总  ${head}`, ['期间', '销项税', '进项税', '上期留抵', '应纳税额', '留抵结转', '本期已缴', '申报截止日'], vat, [1, 2, 3, 4, 5, 6]);
    sheet('WHT清单', `WHT 清单  ${head}`, ['方向', '往来单位', '税号(TIN)', '税码', '计税依据', '税额', '笔数'], wht, [4, 5]);

    // PAYE:已审批工资表,按员工汇总全年
    const payrolls = await this.prisma.payroll.findMany({ where: { status: 'approved', period: { gte: from, lte: to } }, select: { id: true, deptId: true } });
    const mine: string[] = [];
    for (const p of payrolls) if ((await companyOfOrg(this.prisma, p.deptId)) === companyId) mine.push(p.id);
    const plines = mine.length ? await this.prisma.payrollLine.findMany({ where: { docId: { in: mine } } }) : [];
    const by = new Map<string, { empNo: string; months: number; gross: number; deduct: number; paye: number }>();
    for (const l of plines) {
      const x = by.get(l.userId) ?? { empNo: l.empNo, months: 0, gross: 0, deduct: 0, paye: 0 };
      x.months += 1; x.gross += Number(l.grossPay); x.deduct += Number(l.pensionEE) + Number(l.nhf) + Number(l.otherDeduction); x.paye += Number(l.paye);
      by.set(l.userId, x);
    }
    const users = await this.prisma.user.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, nameZh: true } });
    const paye = [...by].map(([uid, x]) => [x.empNo, users.find((u) => u.id === uid)?.nameZh ?? '', x.months, r2(x.gross), r2(x.deduct), r2(x.paye)]);
    sheet('PAYE员工年度汇总', `PAYE 员工年度汇总  ${head}`, ['工号', '姓名', '发薪月数', '总薪酬', '扣除(养老金 / 住房基金 / 其他)', '已扣个税'], paye, [3, 4, 5]);

    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
