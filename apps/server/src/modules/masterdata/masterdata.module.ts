// ============================================================
// 基础数据
//  - 下拉选项接口(/masterdata/currencies 等):只返回启用的数据,给单据录入用
//  - 通用维护接口(/masterdata/admin/:entity):按 entities.ts 配置提供增删改查
//  - 同时注册「贸易」「工程」两大业务域的规划应用,让工作台呈现完整蓝图
// ============================================================
import {
  Body, Controller, Delete, Get, Headers, Module, OnModuleInit, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { langFromHeader, t } from '../../common/i18n';
import { FieldPermsService } from '../../core/field-perms';
import { BizException, pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { generateCode } from '../../core/code-rules';
import { AuditService } from '../../core/core.module';
import { ratesOn } from '../../core/fx';
import { Registry } from '../../core/registry';
import { taxDefaults } from '../docengine/doc-tax';
import { taxCodeDateWhere } from '../finance/tax-code';
import { EntityDef, entityByKey, ENTITIES, FieldDef } from './entities';

/** Prisma delegate 的最小公共接口(各主数据表结构不同,统一按这几个方法调用) */
interface Delegate {
  count(args: { where: object }): Promise<number>;
  findMany(args: object): Promise<Record<string, unknown>[]>;
  findUnique(args: object): Promise<Record<string, unknown> | null>;
  findFirst(args: object): Promise<Record<string, unknown> | null>;
  create(args: { data: object }): Promise<Record<string, unknown>>;
  update(args: { where: object; data: object }): Promise<Record<string, unknown>>;
  delete(args: { where: object }): Promise<unknown>;
}

@Controller('masterdata')
class MasterdataLookupController {
  constructor(private readonly prisma: PrismaService, private readonly fieldPerms: FieldPermsService) {}

  @Get('currencies')
  currencies() {
    return this.prisma.currency.findMany({ where: { isActive: true }, orderBy: { sort: 'asc' } });
  }

  /** 某日各币种汇率(单据录入时预览本位币金额;保存时服务端按同一规则重算) */
  @Get('fx-rates')
  async fxRates(@Query(new ZodPipe(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))) q: { date: string }) {
    const rates = await ratesOn(this.prisma, q.date);
    return [...rates].map(([code, r]) => ({ code, rate: r.rate.toString(), source: r.source, effectiveDate: r.effectiveDate?.toISOString().slice(0, 10) ?? null }));
  }

  /** 可报销的会计科目(报销单 / 业务支付的费用科目下拉);在「会计科目」上勾选「可报销」维护 */
  @Get('expense-accounts')
  async expenseAccounts() {
    const leaves = await this.prisma.account.findMany({
      where: { reimbursable: true, isLeaf: true, isActive: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }],
      select: { code: true, nameZh: true, nameEn: true, parentCode: true, isLeaf: true, auxDept: true, auxProject: true },
    });
    // 带上上级科目(只作目录节点,不可选),前端按科目树展示
    const parents = await this.prisma.account.findMany({
      where: { code: { in: [...new Set(leaves.map((a) => a.parentCode).filter((x): x is string => !!x))] } },
      select: { code: true, nameZh: true, nameEn: true, parentCode: true, isLeaf: true, auxDept: true, auxProject: true },
    });
    return [...leaves, ...parents.map((p) => ({ ...p, isLeaf: false }))];
  }

  @Get('projects')
  projects(@Query('kind') kind?: string) {
    return this.prisma.project.findMany({ where: { status: 'active', ...(kind ? { kind } : {}) }, orderBy: { code: 'asc' } });
  }

  @Get('partners')
  async partners(@CurrentUser() u: AuthUser, @Query('kind') kind?: string) {
    const rows = await this.prisma.partner.findMany({ where: { isActive: true, ...(kind ? { kinds: { has: kind } } : {}) }, orderBy: { code: 'asc' } });
    const fp = await this.fieldPerms.forUser(u);
    return rows.map((r) => fp.mask('partner', r));
  }

  @Get('items')
  items() {
    return this.prisma.item.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
  }

  @Get('warehouses')
  warehouses() {
    return this.prisma.warehouse.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
  }

  /** 门店下拉(单据引用 store):带部门、仓库、经营项目、扣库存方式 */
  @Get('stores')
  stores() {
    return this.prisma.store.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
  }

  /** 收款渠道下拉(日结单 / 储值单):带类型与手续费率 */
  @Get('payment-channels')
  paymentChannels() {
    return this.prisma.paymentChannel.findMany({ where: { isActive: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }], select: { id: true, code: true, nameZh: true, nameEn: true, kind: true, feeRate: true } });
  }

  /** 会员下拉(带余额与币种)
   * ponytail: 一次性全量返回,会员上万后改为按手机号 / 会员号搜索 */
  @Get('members')
  members() {
    return this.prisma.member.findMany({ where: { isActive: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, nameZh: true, nameEn: true, phone: true, currency: true, balance: true } });
  }

  /** 车辆下拉(单据引用 vehicle):带车牌、车型、载重、自有 / 外协、默认司机、状态 */
  @Get('vehicles')
  vehicles() {
    return this.prisma.vehicle.findMany({
      where: { isActive: true, status: { not: 'retired' } }, orderBy: { code: 'asc' },
      select: { id: true, code: true, plateNo: true, nameZh: true, nameEn: true, vehicleType: true, capacity: true, ownership: true, ownerPartnerId: true, driverId: true, deptId: true, status: true, odometer: true },
    });
  }

  /** 客房房型下拉(夜审日报引用 roomType):带所属酒店与房间数 */
  @Get('room-types')
  roomTypes() {
    return this.prisma.roomType.findMany({ where: { isActive: true }, orderBy: [{ storeId: 'asc' }, { sort: 'asc' }, { code: 'asc' }], select: { id: true, storeId: true, code: true, nameZh: true, nameEn: true, roomCount: true } });
  }

  /** 宿舍房间下拉(入住登记引用 dormRoom):带床位数与月租 */
  @Get('dorm-rooms')
  dormRooms() {
    return this.prisma.dormRoom.findMany({ where: { isActive: true }, orderBy: [{ building: 'asc' }, { roomNo: 'asc' }], select: { id: true, building: true, roomNo: true, beds: true, gender: true, monthlyRate: true, currency: true } });
  }

  /** 劳务班组下拉(单据引用 laborTeam):带默认单价与币种,前端可预填日单价 */
  @Get('labor-teams')
  laborTeams() {
    return this.prisma.laborTeam.findMany({
      where: { isActive: true }, orderBy: { code: 'asc' },
      select: { id: true, code: true, nameZh: true, nameEn: true, projectId: true, partnerId: true, dailyRate: true, currency: true },
    });
  }

  /** 机械设备下拉(单据引用 equipment):带单价、计价单位与自有 / 租赁 */
  @Get('equipments')
  equipments() {
    return this.prisma.equipment.findMany({
      where: { isActive: true }, orderBy: { code: 'asc' },
      select: { id: true, code: true, nameZh: true, nameEn: true, model: true, ownership: true, ownerPartnerId: true, rateUnit: true, rate: true, currency: true, projectId: true, status: true },
    });
  }

  /** 已审批的固定资产卡片下拉(设备档案关联自有设备用) */
  @Get('fixed-assets')
  async fixedAssets() {
    const rows = await this.prisma.fixedAsset.findMany({ where: { status: 'approved' }, orderBy: { docNo: 'asc' }, select: { id: true, docNo: true, assetName: true } });
    return rows.map((r) => ({ id: r.id, code: r.docNo, nameZh: r.assetName, nameEn: r.assetName }));
  }

  /** 资金账户下拉(不含对账参数) */
  @Get('bank-accounts')
  bankAccounts() {
    return this.prisma.bankAccount.findMany({
      where: { isActive: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }],
      select: { id: true, code: true, nameZh: true, nameEn: true, kind: true, bankName: true, accountNo: true, currency: true },
    });
  }

  @Get('tax-codes')
  taxCodes(@Query(new ZodPipe(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }))) q: { date?: string }) {
    return this.prisma.taxCode.findMany({ where: { isActive: true, ...taxCodeDateWhere(q.date) }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  }

  /** 财务设置里的默认税码(销售 / 采购单据没选税码时用;前端预览税额用) */
  @Get('tax-defaults')
  taxDefaults() {
    return taxDefaults(this.prisma);
  }

  @Get('orgs')
  orgs() {
    return this.prisma.org.findMany({ orderBy: [{ type: 'asc' }, { sort: 'asc' }] });
  }

  @Get('users')
  users() {
    return this.prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, username: true, nameZh: true, nameEn: true, deptId: true, position: true },
      orderBy: { username: 'asc' },
    });
  }
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** 单次导入最多处理的数据行数 */
const IMPORT_MAX_ROWS = 2000;

/** 表头标签 → 字段:忽略星号与空白,如「物料编码 *」 */
const normLabel = (s: string) => s.replace(/[*＊\s]/g, '');

/** 读取单元格文本(兼容富文本、公式、超链接、日期) */
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('').trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text).trim();
    return '';
  }
  return String(v).trim();
}

const adminQuery = pageQuery.extend({
  keyword: z.string().trim().max(60).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

@Controller('masterdata/admin')
class MasterdataAdminController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly fieldPerms: FieldPermsService) {}

  private entity(key: string): EntityDef {
    const e = entityByKey(key);
    if (!e) throw new BizException('common.notFound', 404);
    return e;
  }

  /** 维护权限:通用 masterdata:manage(manageByPermOnly 的实体不要求,只看所属模块的设置权限)+ 实体自己的 managePerm */
  private assertManage(u: AuthUser, e: EntityDef) {
    if (!e.manageByPermOnly && !hasPerm(u, 'masterdata:manage')) throw new BizException('common.forbidden', 403);
    if (e.managePerm && !hasPerm(u, e.managePerm)) throw new BizException('common.forbidden', 403);
  }

  private delegate(e: EntityDef): Delegate {
    return this.prisma[e.model] as unknown as Delegate;
  }

  /** 物料默认税码必须是存在、启用且方向匹配的税码(销项 / 进项) */
  private async assertItemTaxCodes(e: EntityDef, data: Record<string, unknown>) {
    if (e.model !== 'item') return;
    for (const [key, kind] of [['salesTaxCode', 'vat_output'], ['purchaseTaxCode', 'vat_input']] as const) {
      const code = data[key];
      if (!code) continue;
      const tc = await this.prisma.taxCode.findUnique({ where: { code: String(code) } });
      if (!tc || !tc.isActive || tc.kind !== kind) throw new BizException('finance.taxCodeInvalid', 400, { code: String(code) });
    }
  }

  /** 自动编码:生成的编码已被手工建档占用(如种子数据、导入)时顺延到下一个,最多试 50 次 */
  private async freeCode(e: EntityDef) {
    for (let i = 0; i < 50; i++) {
      const code = await generateCode(this.prisma, e.autoCode!);
      if (!(await this.delegate(e).findFirst({ where: { code } }))) return code;
    }
    throw new BizException('masterdata.duplicate');
  }

  /** ref 字段(项目 / 往来单位 / 币种 / 固定资产 / 部门 / 仓库 / 门店)必须指向存在的主数据;科目编码字段须是存在的末级科目 */
  private async assertRefs(e: EntityDef, data: Record<string, unknown>) {
    // 日期汇率:人工新增 / 修改 / 导入一律记为人工(自动抓取不会覆盖人工记录)
    if (e.model === 'exchangeRate') data.source = 'manual';
    // 会员英文名可不填,取中文名
    if (e.model === 'member' && 'nameZh' in data && !data.nameEn) data.nameEn = data.nameZh;
    // 车辆名称可不填,取车牌号;外协车须有车主;证照属于车辆或司机(二选一)
    if (e.model === 'vehicle') {
      if (data.plateNo && !data.nameZh) data.nameZh = data.plateNo;
      if (data.nameZh && !data.nameEn) data.nameEn = data.nameZh;
      if (data.ownership === 'hired' && !data.ownerPartnerId) throw new BizException('masterdata.vehicleOwner');
    }
    if (e.model === 'vehicleLicense' && ('vehicleId' in data || 'driverId' in data) && !data.vehicleId === !data.driverId) throw new BizException('masterdata.licenseOwner');
    if (e.model === 'storeStockLevel' && data.minQty !== undefined && data.maxQty !== undefined && Number(data.minQty) > Number(data.maxQty)) throw new BizException('masterdata.minMax');
    for (const f of e.fields) {
      if (f.account && data[f.key]) {
        const acc = await this.prisma.account.findUnique({ where: { code: String(data[f.key]) }, select: { isLeaf: true, isActive: true } });
        if (!acc || !acc.isLeaf || !acc.isActive) throw new BizException('masterdata.invalidAccount', 400, { code: String(data[f.key]) });
      }
      const v = f.type === 'ref' ? data[f.key] : undefined;
      if (!v) continue;
      const id = String(v);
      const n = f.ref === 'project' ? await this.prisma.project.count({ where: { id } })
        : f.ref === 'partner' ? await this.prisma.partner.count({ where: { id } })
          : f.ref === 'currency' ? await this.prisma.currency.count({ where: { code: id } })
            : f.ref === 'dept' ? await this.prisma.org.count({ where: { id, type: 'dept' } })
            : f.ref === 'company' ? await this.prisma.org.count({ where: { id, type: 'company' } })
              : f.ref === 'warehouse' ? await this.prisma.warehouse.count({ where: { id } })
                : f.ref === 'store' ? await this.prisma.store.count({ where: { id } })
                  : f.ref === 'item' ? await this.prisma.item.count({ where: { id } })
                    : f.ref === 'user' ? await this.prisma.user.count({ where: { id } })
                      : f.ref === 'vehicle' ? await this.prisma.vehicle.count({ where: { id } })
                        : await this.prisma.fixedAsset.count({ where: { id } });
      if (!n) throw new BizException('masterdata.invalidRef');
    }
  }

  /** 导出用:ref 字段的 id 换成「编码 名称」 */
  private async refTexts(fields: FieldDef[], rows: Record<string, unknown>[]) {
    const out = new Map<string, string>();
    for (const kind of ['project', 'partner', 'fixedAsset', 'dept', 'company', 'warehouse', 'store', 'item', 'user', 'vehicle'] as const) {
      const ids = [...new Set(rows.flatMap((r) => fields.filter((f) => f.ref === kind).map((f) => r[f.key]).filter((v): v is string => typeof v === 'string' && !!v)))];
      if (!ids.length) continue;
      const list = kind === 'project' ? await this.prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameZh: true } })
        : kind === 'partner' ? await this.prisma.partner.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameZh: true } })
          : kind === 'dept' || kind === 'company' ? await this.prisma.org.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameZh: true } })
            : kind === 'warehouse' ? await this.prisma.warehouse.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameZh: true } })
              : kind === 'store' ? await this.prisma.store.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameZh: true } })
                : kind === 'item' ? await this.prisma.item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameZh: true } })
                  : kind === 'user' ? (await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, nameZh: true } })).map((x) => ({ id: x.id, code: x.username, nameZh: x.nameZh }))
                    : kind === 'vehicle' ? (await this.prisma.vehicle.findMany({ where: { id: { in: ids } }, select: { id: true, plateNo: true, nameZh: true } })).map((x) => ({ id: x.id, code: x.plateNo, nameZh: x.nameZh }))
                : (await this.prisma.fixedAsset.findMany({ where: { id: { in: ids } }, select: { id: true, docNo: true, assetName: true } })).map((x) => ({ id: x.id, code: x.docNo, nameZh: x.assetName }));
      for (const x of list) out.set(`${kind}:${x.id}`, `${x.code} ${x.nameZh}`);
    }
    return out;
  }

  /** 字段定义,前端据此生成表格与表单 */
  @Get('meta')
  @RequirePerm('masterdata:view')
  meta() {
    return ENTITIES.map(({ schema: _s, model: _m, ...rest }) => rest);
  }

  /** 导出全部数据(受字段权限隐藏的列不导出) */
  @Get(':entity/export')
  @RequirePerm('masterdata:view')
  async exportExcel(@CurrentUser() u: AuthUser, @Param('entity') key: string, @Res({ passthrough: true }) res: Response) {
    const e = this.entity(key);
    const restricted = (await this.fieldPerms.forUser(u)).forResource(e.key);
    const fields = e.fields.filter((f) => restricted[f.key] !== 'hidden');
    const rows = await this.delegate(e).findMany({ where: {}, orderBy: e.orderBy });
    const refText = await this.refTexts(fields, rows);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(e.nameZh);
    ws.columns = [
      ...fields.map((f) => ({ header: f.labelZh, key: f.key, width: Math.max(14, (f.width ?? 100) / 6) })),
      { header: '状态', key: '_status', width: 10 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const optLabel = (f: FieldDef, v: unknown) => f.options?.find((o) => o.value === v)?.labelZh ?? String(v);
    for (const r of rows) {
      const row: Record<string, unknown> = {};
      for (const f of fields) {
        const v = r[f.key];
        if (v === null || v === undefined) row[f.key] = '';
        else if (f.type === 'boolean') row[f.key] = v ? '是' : '否';
        else if (f.type === 'ref') row[f.key] = f.ref === 'currency' ? v : refText.get(`${f.ref}:${v}`) ?? v;
        else if (f.type === 'select') row[f.key] = optLabel(f, v);
        else if (f.type === 'multiselect') row[f.key] = (Array.isArray(v) ? v : []).map((x) => optLabel(f, x)).join(',');
        else if (f.type === 'number') row[f.key] = Number(v);
        else if (f.type === 'date') row[f.key] = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
        else row[f.key] = v;
      }
      row._status = e.alwaysActive || r[e.activeField.key] === e.activeField.activeValue ? '启用' : '停用';
      ws.addRow(row);
    }
    res.set({
      'Content-Type': XLSX_MIME,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${e.nameZh}-${new Date().toISOString().slice(0, 10)}.xlsx`)}`,
    });
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /** 导入模板:表头 + 一行灰色斜体的填写说明(导入时自动跳过) */
  @Get(':entity/template')
  @RequirePerm('masterdata:view')
  async template(@CurrentUser() u: AuthUser, @Param('entity') key: string, @Res({ passthrough: true }) res: Response) {
    const e = this.entity(key);
    this.assertManage(u, e);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(e.nameZh);
    // ref 字段(项目 / 往来单位等)按 id 存库,不能在表格里手填,模板与导入都不含
    const fields = e.fields.filter((f) => f.type !== 'ref' && !f.readOnly);
    ws.columns = fields.map((f) => ({ header: f.required ? `${f.labelZh}*` : f.labelZh, key: f.key, width: Math.max(16, (f.width ?? 100) / 6) }));
    ws.getRow(1).font = { bold: true };
    const hint = (f: FieldDef) => {
      const opts = f.options?.map((o) => o.labelZh).join('/');
      if (f.type === 'boolean') return '是/否';
      if (f.type === 'select') return `选项:${opts}`;
      if (f.type === 'multiselect') return `可多选,逗号分隔:${opts}`;
      return f.type === 'number' ? '数字' : '文本';
    };
    const sample = ws.addRow(fields.map((f, i) => (i === 0 ? `示例:${hint(f)}` : hint(f))));
    sample.font = { italic: true, color: { argb: 'FF999999' } };
    res.set({
      'Content-Type': XLSX_MIME,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${e.nameZh}-导入模板.xlsx`)}`,
    });
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /** 导入:按编码判断存在则更新、否则新增;逐行独立处理,失败行汇总返回 */
  @Post(':entity/import')
  @RequirePerm('masterdata:view') // 维护权限按实体在 assertManage 判断
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async importExcel(
    @CurrentUser() u: AuthUser, @Param('entity') key: string, @UploadedFile() file: Express.Multer.File | undefined,
    @Headers('accept-language') al: string,
  ) {
    const e = this.entity(key);
    this.assertManage(u, e);
    if (!file) throw new BizException('validation.failed');
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
    } catch {
      throw new BizException('validation.failed');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BizException('validation.failed');
    if (ws.rowCount - 1 > IMPORT_MAX_ROWS) throw new BizException('validation.failed');

    // 表头:列号 → 字段(认不出的列,如「状态」,忽略)
    const byLabel = new Map(e.fields.filter((f) => f.type !== 'ref' && !f.readOnly).map((f) => [normLabel(f.labelZh), f]));
    const cols: { col: number; field: FieldDef }[] = [];
    ws.getRow(1).eachCell((cell, col) => {
      const f = byLabel.get(normLabel(cellText(cell.value)));
      if (f) cols.push({ col, field: f });
    });
    if (!cols.length) throw new BizException('validation.failed');

    const lang = langFromHeader(al);
    const restricted = Object.keys((await this.fieldPerms.forUser(u)).forResource(e.key));
    const d = this.delegate(e);
    const errors: { row: number; message: string }[] = [];
    let created = 0;
    let updated = 0;

    for (let r = 2; r <= ws.rowCount; r++) {
      const texts = cols.map((c) => cellText(ws.getRow(r).getCell(c.col).value));
      if (texts.every((x) => !x)) continue;
      // 模板里的说明行(第一格以「示例」或 e.g. 开头)直接跳过
      if (/^(示例|e\.g\.)/i.test(texts[0] ?? '')) continue;
      try {
        // 文本 → 字段类型;空单元格不写入(更新时即保持原值)
        const values: Record<string, unknown> = {};
        cols.forEach(({ field: f }, i) => {
          const text = texts[i];
          if (text) values[f.key] = this.parseCell(f, text);
        });
        // 按匹配字段(默认编码)找已有记录;匹配字段没填全则视为新增
        const keys = e.matchKey ?? ['code'];
        const keyWhere = Object.fromEntries(keys.map((k) => {
          const v = values[k];
          const f = e.fields.find((x) => x.key === k);
          return [k, f?.type === 'date' && typeof v === 'string' ? new Date(`${v}T00:00:00.000Z`) : typeof v === 'string' && k === 'currency' ? v.toUpperCase() : v];
        }));
        const exist = keys.every((k) => keyWhere[k] !== undefined && keyWhere[k] !== '') ? await d.findFirst({ where: keyWhere }) : null;
        // 已存在:只校验并更新有填写的列;不存在:按完整规则校验后新增
        const parsed = (exist ? e.schema.partial() : e.schema).safeParse(values);
        if (!parsed.success) {
          throw new Error(parsed.error.issues.map((i) => `${e.fields.find((f) => f.key === i.path[0])?.labelZh ?? i.path.join('.')}: ${i.message}`).join('; '));
        }
        // 已存在时只更新导入表里有值的列(partial() 会补默认值,不能让它覆盖原值)
        const data = (exist ? Object.fromEntries(Object.entries(parsed.data as Record<string, unknown>).filter(([k]) => k in values)) : parsed.data) as Record<string, unknown>;
        for (const f of restricted) delete data[f];
        await this.assertItemTaxCodes(e, data);
        await this.assertRefs(e, data);
        if (exist) {
          for (const f of e.fields) if (f.immutable) delete data[f.key];
          await d.update({ where: { [e.idField]: exist[e.idField] }, data });
          updated++;
        } else {
          await d.create({ data });
          created++;
        }
      } catch (err) {
        const fr = this.friendly(err);
        errors.push({ row: r, message: fr instanceof BizException ? t(fr.key, lang, fr.params) : err instanceof Error ? err.message : String(err) });
      }
    }
    const result = { created, updated, errors };
    await this.audit.log(u.id, `masterdata.${key}.import`, `${key}`, { created, updated, failed: errors.length });
    return result;
  }

  /** 单元格文本转字段值:number→数字;multiselect→数组;select/multiselect 把中文标签映射回 value */
  private parseCell(f: FieldDef, text: string): unknown {
    const toValue = (s: string) => {
      const o = f.options?.find((x) => x.labelZh === s || x.labelEn.toLowerCase() === s.toLowerCase() || x.value === s);
      if (!o) throw new Error(`${f.labelZh}: 无效选项「${s}」`);
      return o.value;
    };
    switch (f.type) {
      case 'number': {
        const n = Number(text.replace(/,/g, ''));
        if (Number.isNaN(n)) throw new Error(`${f.labelZh}: 应为数字`);
        return n;
      }
      case 'boolean': {
        if (/^(是|true|yes|y|1)$/i.test(text)) return true;
        if (/^(否|false|no|n|0)$/i.test(text)) return false;
        throw new Error(`${f.labelZh}: 应为 是/否`);
      }
      case 'date': {
        // Excel 日期单元格已由 cellText 转成 YYYY-MM-DD;手填的 2026/1/5 也兼容
        const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
        if (!m) throw new Error(`${f.labelZh}: 应为日期 YYYY-MM-DD`);
        return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
      }
      case 'select': return toValue(text);
      case 'multiselect': return text.split(/[,，、]/).map((s) => s.trim()).filter(Boolean).map(toValue);
      default: return text;
    }
  }

  @Get(':entity')
  @RequirePerm('masterdata:view')
  async list(@CurrentUser() u: AuthUser, @Param('entity') key: string, @Query(new ZodPipe(adminQuery)) q: z.infer<typeof adminQuery>) {
    const e = this.entity(key);
    const where: Record<string, unknown> = {
      ...(q.keyword && e.searchFields.length ? { OR: e.searchFields.map((f) => ({ [f]: { contains: q.keyword, mode: 'insensitive' } })) } : {}),
      ...(q.status && !e.alwaysActive ? { [e.activeField.key]: q.status === 'active' ? e.activeField.activeValue : e.activeField.inactiveValue } : {}),
    };
    const d = this.delegate(e);
    const [total, items] = await Promise.all([
      d.count({ where }),
      d.findMany({ where, orderBy: e.orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    const fp = await this.fieldPerms.forUser(u);
    return {
      total,
      items: items.map((r) => ({ ...fp.mask(e.key, r), _id: r[e.idField], _active: !!e.alwaysActive || r[e.activeField.key] === e.activeField.activeValue })),
      fieldPerms: fp.forResource(e.key),
    };
  }

  @Post(':entity')
  @RequirePerm('masterdata:view') // 维护权限按实体在 assertManage 判断
  async create(@CurrentUser() u: AuthUser, @Param('entity') key: string, @Body() body: unknown) {
    const e = this.entity(key);
    this.assertManage(u, e);
    const raw = { ...((body ?? {}) as Record<string, unknown>) };
    // 编码留空:按编码规则自动生成(往来单位 BP… / 物料 MT… / 仓库 WH… / 项目 PJ…)
    if (e.autoCode && !String(raw.code ?? '').trim()) raw.code = await this.freeCode(e);
    const data = new ZodPipe(e.schema).transform(raw) as Record<string, unknown>;
    for (const f of Object.keys((await this.fieldPerms.forUser(u)).forResource(e.key))) delete data[f];
    await this.assertItemTaxCodes(e, data);
    await this.assertRefs(e, data);
    try {
      const row = await this.delegate(e).create({ data });
      await this.audit.log(u.id, `masterdata.${key}.create`, `${key}:${row[e.idField]}`, data);
      return row;
    } catch (err) {
      throw this.friendly(err);
    }
  }

  @Put(':entity/:id')
  @RequirePerm('masterdata:view') // 维护权限按实体在 assertManage 判断
  async update(@CurrentUser() u: AuthUser, @Param('entity') key: string, @Param('id') id: string, @Body() body: unknown) {
    const e = this.entity(key);
    this.assertManage(u, e);
    // 局部修改:zod 的 partial() 仍会把 .default() 补上,没传的字段会被默认值覆盖;只保留请求里实际带了的字段
    const sent = body && typeof body === 'object' ? new Set(Object.keys(body as object)) : new Set<string>();
    const data = Object.fromEntries(Object.entries(new ZodPipe(e.schema.partial()).transform(body) as Record<string, unknown>).filter(([k]) => sent.has(k)));
    // 不可修改的字段(如币种代码)、受字段权限限制的字段直接忽略
    for (const f of e.fields) if (f.immutable) delete data[f.key];
    for (const f of Object.keys((await this.fieldPerms.forUser(u)).forResource(e.key))) delete data[f];
    await this.assertItemTaxCodes(e, data);
    await this.assertRefs(e, data);
    try {
      const row = await this.delegate(e).update({ where: { [e.idField]: id }, data });
      await this.audit.log(u.id, `masterdata.${key}.update`, `${key}:${id}`, data);
      return row;
    } catch (err) {
      throw this.friendly(err);
    }
  }

  /** 启用/停用:被引用的主数据推荐停用而不是删除 */
  @Put(':entity/:id/active')
  @RequirePerm('masterdata:view') // 维护权限按实体在 assertManage 判断
  async setActive(@CurrentUser() u: AuthUser, @Param('entity') key: string, @Param('id') id: string, @Body(new ZodPipe(z.object({ active: z.boolean() }))) dto: { active: boolean }) {
    const e = this.entity(key);
    this.assertManage(u, e);
    if (e.alwaysActive) return true; // 没有启停状态的实体(如科目映射)只能删除
    if (e.model === 'currency' && !dto.active) {
      const c = await this.prisma.currency.findUnique({ where: { code: id } });
      if (c?.isBase) throw new BizException('masterdata.baseCurrency');
      // 有帐套以它为本位币时同样不能停用
      if (await this.prisma.accountBook.count({ where: { baseCurrency: id } })) throw new BizException('masterdata.baseCurrency');
    }
    await this.delegate(e).update({
      where: { [e.idField]: id },
      data: {
        [e.activeField.key]: dto.active ? e.activeField.activeValue : e.activeField.inactiveValue,
        // 财务确认启用自动抓取的待确认汇率:转为人工记录,之后抓取不再覆盖
        ...(e.model === 'exchangeRate' && dto.active ? { source: 'manual' } : {}),
      },
    });
    await this.audit.log(u.id, `masterdata.${key}.${dto.active ? 'enable' : 'disable'}`, `${key}:${id}`);
    return true;
  }

  @Delete(':entity/:id')
  @RequirePerm('masterdata:view') // 维护权限按实体在 assertManage 判断
  async remove(@CurrentUser() u: AuthUser, @Param('entity') key: string, @Param('id') id: string) {
    const e = this.entity(key);
    this.assertManage(u, e);
    try {
      await this.delegate(e).delete({ where: { [e.idField]: id } });
    } catch (err) {
      throw this.friendly(err, 'delete');
    }
    await this.audit.log(u.id, `masterdata.${key}.delete`, `${key}:${id}`);
    return true;
  }

  /** 数据库约束错误转成用户能看懂的提示 */
  private friendly(err: unknown, op: 'write' | 'delete' = 'write') {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return new BizException('masterdata.duplicate');
      // 外键冲突:删除时是「被引用」,新增/修改时是「引用的数据不存在」(如汇率填了未建的币种)
      if (err.code === 'P2003') return new BizException(op === 'delete' ? 'masterdata.inUse' : 'masterdata.invalidRef');
      if (err.code === 'P2025') return new BizException('common.notFound', 404);
    }
    return err;
  }
}

@Module({ controllers: [MasterdataLookupController, MasterdataAdminController] })
export class MasterdataModule implements OnModuleInit {
  constructor(private readonly registry: Registry) {}

  onModuleInit() {
    const ready = (route: string) => ({ status: 'ready' as const, route, perm: 'masterdata:view' });
    this.registry.registerModule({
      code: 'masterdata',
      nameZh: '基础数据',
      nameEn: 'Master Data',
      categories: [
        { code: 'trade', nameZh: '贸易业务', nameEn: 'Trading', sort: 30 },
        { code: 'engineering', nameZh: '工程项目', nameEn: 'Engineering Projects', sort: 40 },
        { code: 'masterdata', nameZh: '基础数据', nameEn: 'Master Data', sort: 80 },
      ],
      permissions: [
        { code: 'masterdata:view', nameZh: '查看基础数据', nameEn: 'View master data' },
        { code: 'masterdata:manage', nameZh: '通用基础资料维护(往来单位、物料、项目档案)', nameEn: 'Shared master data (partners, items, projects)' },
      ],
      apps: [
        // —— 基础数据(P1 已上线)——
        { code: 'partners', category: 'masterdata', nameZh: '往来单位', nameEn: 'Business Partners', icon: 'ShopOutlined', color: '#fa8c16', ...ready('/masterdata/partner'), sort: 1 },
        { code: 'items', category: 'masterdata', nameZh: '物料', nameEn: 'Items', icon: 'AppstoreOutlined', color: '#13c2c2', ...ready('/masterdata/item'), sort: 2 },
        { code: 'projects', category: 'masterdata', nameZh: '项目档案', nameEn: 'Projects', icon: 'ProjectOutlined', color: '#722ed1', ...ready('/masterdata/project'), sort: 3 },
        { code: 'currency', category: 'masterdata', nameZh: '币种与汇率', nameEn: 'Currencies & FX', icon: 'DollarOutlined', color: '#52c41a', ...ready('/masterdata/currency'), sort: 4 },
        { code: 'warehouses', category: 'masterdata', nameZh: '仓库', nameEn: 'Warehouses', icon: 'InboxOutlined', color: '#faad14', ...ready('/masterdata/warehouse'), sort: 6 },
      ],
    });
  }
}
