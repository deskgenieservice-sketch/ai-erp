// ============================================================
// 组织与人员批量导入(上线时一次导入全部部门和员工):
//   模板两张表:「组织」(编码、名称、英文名、类型、上级编码、负责人账号或姓名)与「人员」(账号、姓名、英文名、部门编码、岗位、角色编码、邮箱、手机)
//   组织按编码新增或更新(名称、上级);人员只新增,不改已有账号:
//     账号留空 = 系统生成 7 位编码(同部门已有同名的人视为已导入,跳过);填写只接受 VIP 号段(见 username.ts),已存在的跳过;
//   岗位不存在时在该部门下自动建,并设为主岗;角色编码只有具备「分配角色」权限(安全管理员)时才生效(三员分立)。
//   新账号生成临时密码,首次登录强制修改;导入结果返回一份「初始密码清单」Excel 供发给员工。
// ============================================================
import { Controller, Get, Post, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { randomInt } from 'node:crypto';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { allocateUsername, VIP_MAX, VIP_MIN } from './username';

const ORG_HEAD = ['编码*', '名称*', '英文名称', '类型*(公司/部门)', '上级编码', '负责人(账号或姓名)', '注册国家(公司,两位大写如 CN/NG)'];
const USER_HEAD = ['账号(留空自动生成)', '姓名*', '英文名', '部门编码*', '岗位', '角色编码(逗号分隔)', '邮箱', '手机'];
const MAX_ROWS = 3000;

function tempPassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const pick = (s: string) => s[randomInt(s.length)];
  return Array.from({ length: 6 }, () => pick(letters)).join('') + pick(digits) + pick(digits);
}

const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('').trim();
    if ('text' in v) return String(v.text).trim();
    if ('result' in v) return String(v.result ?? '').trim();
    return '';
  }
  return String(v).trim();
};

interface RowError { sheet: string; row: number; message: string }

@Controller('iam/import')
export class BulkImportController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('template')
  @RequirePerm('system:user:manage')
  async template(@Res({ passthrough: true }) res: Response) {
    const wb = new ExcelJS.Workbook();
    const add = (name: string, head: string[], samples: string[][], widths: number[]) => {
      const ws = wb.addWorksheet(name);
      ws.addRow(head).font = { bold: true };
      samples.forEach((r) => ws.addRow(r).font = { color: { argb: 'FF999999' } });
      widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
    };
    add('组织', ORG_HEAD, [
      ['ENG', '工程部', 'Engineering Dept.', '部门', 'CO', '张三'],
      ['ENG-ABJ', '阿布贾项目部', 'Abuja Project Office', '部门', 'ENG', ''],
    ], [14, 24, 28, 16, 14, 16, 24]);
    add('人员', USER_HEAD, [
      ['', '张三', 'Zhang San', 'ENG', '项目经理', 'employee,eng_staff', 'zhangsan@example.com', '+234 800 000 0000'],
    ], [16, 12, 18, 14, 16, 26, 26, 18]);
    const help = wb.addWorksheet('填写说明');
    [
      '1. 灰色行是示例,导入前请删掉。带 * 的列必填。',
      '2. 「组织」:编码唯一,已存在的按编码更新名称与上级;上级编码填公司或上级部门的编码(初始化时公司编码为 CO);可先导组织、再导人员,也可两张表一起导。',
      `3. 「人员」:账号留空由系统生成 7 位数字编码(同部门已有同名人员视为已导入,跳过);VIP 员工可填 VIP 号段 ${VIP_MIN}–${VIP_MAX} 内未用的号,已存在的账号会跳过。岗位不存在时自动在该部门下新建并设为主岗。`,
      '   「组织」的负责人可填账号,或填姓名(全公司唯一时才认)。',
      '4. 角色编码:employee 普通员工、dept_manager 部门经理、finance 财务、cashier 出纳、hr 人事、executive 公司领导、eng_staff 工程项目人员、trade_staff 贸易业务员、warehouse_keeper 库管员;只有安全管理员导入时才会分配角色。',
      '5. 新账号生成临时密码,导入后下载「初始密码清单」发给员工,首次登录须修改密码。',
    ].forEach((t) => help.addRow([t]));
    help.getColumn(1).width = 120;
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('组织与人员导入模板.xlsx')}`,
    });
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  @Post()
  @RequirePerm('system:user:manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async import(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BizException('validation.failed');
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
    } catch {
      throw new BizException('doc.importFormat');
    }
    const rowsOf = (name: string) => {
      const ws = wb.getWorksheet(name);
      if (!ws) return [] as { n: number; c: string[] }[];
      const out: { n: number; c: string[] }[] = [];
      ws.eachRow((row, n) => {
        if (n === 1) return;
        const c = (row.values as ExcelJS.CellValue[]).slice(1).map(text);
        if (c.some(Boolean)) out.push({ n, c });
      });
      return out;
    };
    const orgRows = rowsOf('组织');
    const userRows = rowsOf('人员');
    if (!orgRows.length && !userRows.length) throw new BizException('doc.importEmpty');
    if (orgRows.length + userRows.length > MAX_ROWS) throw new BizException('doc.importTooMany', 400, { max: MAX_ROWS });
    const errors: RowError[] = [];
    const err = (sheet: string, row: number, message: string) => errors.push({ sheet, row, message });
    const canAssign = hasPerm(u, 'system:role:assign');
    const codeRe = /^[A-Za-z0-9_-]{1,40}$/;

    // —— 组织:多轮处理,直到上级都已存在(上级可以写在同一张表的后面)——
    const orgStat = { created: 0, updated: 0 };
    let pending = orgRows.filter(({ n, c }) => {
      const [code, nameZh, , type] = c;
      if (!code || !nameZh || !type) { err('组织', n, '编码、名称、类型必填'); return false; }
      if (!codeRe.test(code)) { err('组织', n, `编码「${code}」只能用字母、数字、_ 或 -`); return false; }
      if (!['公司', '部门', 'company', 'dept'].includes(type)) { err('组织', n, `类型须为「公司」或「部门」`); return false; }
      return true;
    });
    for (let round = 0; round < 20 && pending.length; round++) {
      const next: typeof pending = [];
      for (const r of pending) {
        const [code, nameZh, nameEn, type, parentCode, , country] = r.c;
        const parent = parentCode ? await this.prisma.org.findUnique({ where: { code: parentCode } }) : null;
        if (parentCode && !parent) { next.push(r); continue; }
        const data = { nameZh: nameZh.slice(0, 60), nameEn: (nameEn || nameZh).slice(0, 100), type: type === '公司' || type === 'company' ? 'company' : 'dept', parentId: parent?.id ?? null };
        // 注册国家只对公司生效;留空不改已有值
        if (country) {
          if (data.type !== 'company' || !/^[A-Z]{2}$/.test(country)) { err('组织', r.n, `注册国家「${country}」须为公司的两位大写国家码`); continue; }
          Object.assign(data, { country });
        }
        const old = await this.prisma.org.findUnique({ where: { code } });
        if (old) { await this.prisma.org.update({ where: { id: old.id }, data }); orgStat.updated++; }
        else { await this.prisma.org.create({ data: { code, ...data } }); orgStat.created++; }
      }
      if (next.length === pending.length) { next.forEach((r) => err('组织', r.n, `上级编码「${r.c[4]}」不存在`)); break; }
      pending = next;
    }

    // —— 人员 ——
    const userStat = { created: 0, skipped: 0 };
    const passwords: { username: string; name: string; dept: string; password: string }[] = [];
    const roles = await this.prisma.role.findMany({ select: { id: true, code: true } });
    for (const { n, c } of userRows) {
      const [wanted, nameZh, nameEn, deptCode, position, roleText, email, phone] = c;
      if (!nameZh || !deptCode) { err('人员', n, '姓名、部门编码必填'); continue; }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err('人员', n, `邮箱「${email}」格式不对`); continue; }
      if (wanted && (await this.prisma.user.findUnique({ where: { username: wanted } }))) { userStat.skipped++; continue; }
      const dept = await this.prisma.org.findUnique({ where: { code: deptCode } });
      if (!dept) { err('人员', n, `部门编码「${deptCode}」不存在`); continue; }
      // 账号留空:同部门已有同名的人视为已导入(重复导入同一个文件不会建出两个人)
      if (!wanted && (await this.prisma.user.findFirst({ where: { nameZh, deptId: dept.id }, select: { id: true } }))) { userStat.skipped++; continue; }
      let username: string;
      try {
        username = await allocateUsername(this.prisma, wanted);
      } catch (e) {
        err('人员', n, e instanceof BizException ? `账号「${wanted}」不可用:只能填 VIP 号段 ${VIP_MIN}–${VIP_MAX} 内的号,普通员工请留空` : String(e));
        continue;
      }
      const roleCodes = roleText ? roleText.split(/[,,;;\s]+/).filter(Boolean) : [];
      const unknown = roleCodes.filter((r) => !roles.some((x) => x.code === r));
      if (unknown.length) { err('人员', n, `角色编码不存在:${unknown.join('、')}`); continue; }
      const plain = tempPassword();
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            username, nameZh: nameZh.slice(0, 60), nameEn: (nameEn || username).slice(0, 100), deptId: dept.id, position: position || null,
            email: email || null, phone: phone || null, passwordHash: await bcrypt.hash(plain, 10), mustChangePwd: true,
          },
        });
        if (position) {
          let pos = await tx.position.findFirst({ where: { deptId: dept.id, nameZh: position } });
          if (!pos) {
            const k = await tx.position.count({ where: { deptId: dept.id } });
            pos = await tx.position.create({ data: { code: `${dept.code}-P${String(k + 1).padStart(2, '0')}`, nameZh: position.slice(0, 60), nameEn: position.slice(0, 100), deptId: dept.id, sort: k + 1 } });
          }
          await tx.userPosition.create({ data: { userId: user.id, positionId: pos.id, isPrimary: true } });
        }
        if (canAssign && roleCodes.length) {
          await tx.userRole.createMany({ data: roles.filter((r) => roleCodes.includes(r.code)).map((r) => ({ userId: user.id, roleId: r.id })) });
        }
      });
      userStat.created++;
      passwords.push({ username, name: nameZh, dept: dept.nameZh, password: plain });
    }

    // —— 部门负责人(人员导入后再设)——
    for (const { n, c } of orgRows) {
      const [code, , , , , leader] = c;
      if (!leader) continue;
      // 负责人填账号,或填姓名(全公司唯一才认:新账号是导入时才生成的,填表时还不知道号)
      let user = await this.prisma.user.findUnique({ where: { username: leader }, select: { id: true } });
      if (!user) {
        const byName = await this.prisma.user.findMany({ where: { nameZh: leader, isActive: true }, select: { id: true }, take: 2 });
        if (byName.length === 1) user = byName[0];
        else { err('组织', n, byName.length ? `负责人「${leader}」有重名,请改填账号` : `负责人「${leader}」不存在`); continue; }
      }
      await this.prisma.org.updateMany({ where: { code }, data: { leaderId: user.id } });
    }

    await this.audit.log(u.id, 'iam.bulkImport', 'iam:import', { orgs: orgStat, users: userStat, errors: errors.length });
    // 初始密码清单(只在这次返回,不存库)
    let passwordsFile: string | null = null;
    if (passwords.length) {
      const out = new ExcelJS.Workbook();
      const ws = out.addWorksheet('初始密码');
      ws.addRow(['账号', '姓名', '部门', '初始密码(首次登录须修改)']).font = { bold: true };
      passwords.forEach((p) => ws.addRow([p.username, p.name, p.dept, p.password]));
      [16, 12, 20, 26].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
      passwordsFile = Buffer.from(await out.xlsx.writeBuffer()).toString('base64');
    }
    return { orgs: orgStat, users: userStat, rolesApplied: canAssign, errors: errors.slice(0, 200), passwordsFile };
  }
}
