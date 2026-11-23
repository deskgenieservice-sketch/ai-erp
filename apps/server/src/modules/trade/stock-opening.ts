// ============================================================
// 期初库存导入(上线时把仓库现有结存录进系统):Excel 列 仓库编码 / 物料编码 / 数量 / 本位币单价
//   写入库存流水(docType = stock_opening,单号 OPENING),之后领料 / 发货按移动加权平均正常出库;
//   同一仓库同一物料已有期初时不重复导入(如需更正,先在库存里调整);期初不分批次(批次追溯从上线后的入库单开始)。
//   注意:库存商品科目的期初余额请在「财务 → 期初余额」里录入,与这里的金额合计保持一致。
// ============================================================
import { Controller, Get, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { bizToday } from '../../core/biz-date';
import { lockStock } from './stock-cost';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const cell = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && 'result' in v) return String(v.result ?? '').trim();
  if (typeof v === 'object' && 'richText' in v) return v.richText.map((r) => r.text).join('').trim();
  return String(v).trim();
};

@Controller('trade/stock/opening')
export class StockOpeningController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('template')
  @RequirePerm('masterdata:manage')
  async template(@Res({ passthrough: true }) res: Response) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('期初库存');
    ws.addRow(['仓库编码*', '物料编码*', '数量*', '本位币单价*', '说明']).font = { bold: true };
    ws.addRow(['WH01', 'MT20260001', 120, 4100, '示例行,导入前删除']).font = { color: { argb: 'FF999999' } };
    [14, 16, 12, 14, 30].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('期初库存导入模板.xlsx')}`,
    });
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /** 导入期初库存;date = 期初日期(默认今天,一般取启用日前一天) */
  @Post()
  @RequirePerm('masterdata:manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async import(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Query('date') date?: string) {
    if (!file) throw new BizException('validation.failed');
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : bizToday();
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
    } catch {
      throw new BizException('doc.importFormat');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BizException('doc.importEmpty');
    const rows: { n: number; wh: string; item: string; qty: string; price: string }[] = [];
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const c = (row.values as ExcelJS.CellValue[]).slice(1).map(cell);
      if (c.slice(0, 4).some(Boolean)) rows.push({ n, wh: c[0], item: c[1], qty: c[2], price: c[3] });
    });
    if (!rows.length) throw new BizException('doc.importEmpty');
    if (rows.length > 20000) throw new BizException('doc.importTooMany', 400, { max: 20000 });
    const whs = new Map((await this.prisma.warehouse.findMany({ select: { id: true, code: true } })).map((w) => [w.code, w.id]));
    const items = new Map((await this.prisma.item.findMany({ select: { id: true, code: true } })).map((i) => [i.code, i.id]));
    const errors: { row: number; message: string }[] = [];
    const ok: { n: number; warehouseId: string; itemId: string; qty: Prisma.Decimal; price: Prisma.Decimal }[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      const warehouseId = whs.get(r.wh); const itemId = items.get(r.item);
      const qty = Number(r.qty.replace(/,/g, '')); const price = Number(r.price.replace(/,/g, ''));
      if (!warehouseId) { errors.push({ row: r.n, message: `仓库编码「${r.wh}」不存在` }); continue; }
      if (!itemId) { errors.push({ row: r.n, message: `物料编码「${r.item}」不存在` }); continue; }
      if (!(qty > 0) || !Number.isFinite(qty)) { errors.push({ row: r.n, message: '数量须为正数' }); continue; }
      if (!(price >= 0) || !Number.isFinite(price)) { errors.push({ row: r.n, message: '单价须为不小于 0 的数字' }); continue; }
      const key = `${warehouseId}|${itemId}`;
      if (seen.has(key)) { errors.push({ row: r.n, message: '同一仓库同一物料重复' }); continue; }
      seen.add(key);
      ok.push({ n: r.n, warehouseId, itemId, qty: D(qty).toDecimalPlaces(3), price: D(price).toDecimalPlaces(4) });
    }
    let created = 0; let skipped = 0;
    let total = D(0);
    await this.prisma.$transaction(async (tx) => {
      await lockStock(tx, ok.map((x) => ({ itemId: x.itemId, warehouseId: x.warehouseId })));
      for (const x of ok) {
        const exists = await tx.stockMove.findFirst({ where: { warehouseId: x.warehouseId, itemId: x.itemId, docType: 'stock_opening' }, select: { id: true } });
        if (exists) { skipped++; errors.push({ row: x.n, message: '该仓库该物料已有期初,未重复导入' }); continue; }
        const amount = x.qty.mul(x.price).toDecimalPlaces(2);
        await tx.stockMove.create({
          data: { itemId: x.itemId, warehouseId: x.warehouseId, qty: x.qty, amount, unitCost: x.price, docType: 'stock_opening', docId: 'opening', docNo: 'OPENING', moveDate: new Date(`${day}T00:00:00.000Z`) },
        });
        total = total.add(amount);
        created++;
      }
    }, { timeout: 120_000 });
    await this.audit.log(u.id, 'stock.opening.import', 'stock:opening', { created, skipped, total: total.toString(), date: day });
    return { created, skipped, total: total.toNumber(), date: day, errors: errors.slice(0, 300) };
  }
}
