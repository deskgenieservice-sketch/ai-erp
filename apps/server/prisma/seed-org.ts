// ============================================================
// 组织底座种子(可重复执行):
//   1. 按现有人员的「部门 + 职务」补建岗位并任职(已有岗位不重复建)
//   2. 演示数据:汇报关系、岗位默认角色、印章台账、人事单据审批流
// 单独执行:npx tsx prisma/seed-org.ts
// 生产库首次升级也可执行:岗位默认角色只在演示账号存在时才配置,真实数据只建岗位与任职,权限不变
// ============================================================
import { Prisma, PrismaClient } from '@prisma/client';

export async function seedOrg(prisma: PrismaClient) {
  // —— 1. 现有人员 → 岗位与任职 ——
  const users = await prisma.user.findMany({
    where: { isActive: true, deptId: { not: null }, position: { not: null } },
    include: { dept: true, positions: true },
    orderBy: { username: 'asc' },
  });
  for (const u of users) {
    if (u.positions.length || !u.dept || !u.position?.trim()) continue;
    let pos = await prisma.position.findFirst({ where: { deptId: u.dept.id, nameZh: u.position.trim() } });
    if (!pos) {
      const n = await prisma.position.count({ where: { deptId: u.dept.id } });
      pos = await prisma.position.create({
        data: { code: `${u.dept.code}-P${String(n + 1).padStart(2, '0')}`, nameZh: u.position.trim(), nameEn: u.position.trim(), deptId: u.dept.id, sort: n + 1 },
      });
    }
    await prisma.userPosition.create({ data: { userId: u.id, positionId: pos.id, isPrimary: true } });
  }

  // —— 2. 演示数据(只在演示组织存在时)——
  const demo = await prisma.user.findUnique({ where: { username: 'zhoushi' } });
  if (!demo) return;
  const posOf = async (username: string) => (await prisma.userPosition.findFirst({ where: { user: { username }, isPrimary: true }, include: { position: true } }))?.position;
  const set = async (username: string, data: Prisma.PositionUpdateInput) => {
    const p = await posOf(username);
    if (p) await prisma.position.update({ where: { id: p.id }, data });
    return p;
  };
  const gm = await set('zhoushi', { nameEn: 'General Manager', code: 'GM', roleCodes: ['executive'], headcount: 1 });
  const engMgr = await set('lisi', { nameEn: 'Engineering Manager', code: 'ENG-MGR', reportsToId: gm?.id, roleCodes: ['dept_manager', 'eng_staff'], headcount: 1 });
  const trdMgr = await set('zhaoliu', { nameEn: 'Trade Manager', code: 'TRD-MGR', reportsToId: gm?.id, roleCodes: ['dept_manager', 'trade_staff'], headcount: 1 });
  const finMgr = await set('wangwu', { nameEn: 'Finance Supervisor', code: 'FIN-MGR', reportsToId: gm?.id, roleCodes: ['finance', 'finance_settings'], headcount: 1 });
  await set('zhangsan', { nameEn: 'Project Engineer', code: 'ENG-PE', reportsToId: engMgr?.id, roleCodes: ['employee', 'eng_staff'] });
  await set('chenba', { nameEn: 'Site Engineer', code: 'ENG-ABJ-SE', reportsToId: engMgr?.id, roleCodes: ['employee', 'eng_staff'] });
  await set('qianqi', { nameEn: 'Accountant', code: 'FIN-ACC', reportsToId: finMgr?.id, roleCodes: ['finance'] });
  await set('liushier', { nameEn: 'Cashier', code: 'FIN-CASHIER', reportsToId: finMgr?.id, roleCodes: ['cashier'], headcount: 1 });
  await set('sunjiu', { nameEn: 'Trade Sales', code: 'TRD-SALES', reportsToId: trdMgr?.id, roleCodes: ['employee', 'trade_staff'] });
  await set('zhengshiyi', { nameEn: 'Warehouse Keeper', code: 'TRD-WH', reportsToId: trdMgr?.id, roleCodes: ['employee', 'warehouse_keeper'] });
  const hrPos = await set('chenshisan', { nameEn: 'HR Officer', code: 'OFF-HR', reportsToId: gm?.id, roleCodes: ['employee', 'hr', 'hr_settings'], headcount: 2 });
  // 三员与超级管理员的角色只手工分配,岗位不带角色
  for (const u of ['admin', 'sysadmin', 'secadmin', 'auditor']) await set(u, { roleCodes: [] });

  // 岗位带出的角色与手工角色重合时保持手工(不改动现有权限)
  const hq = await prisma.org.findUnique({ where: { code: 'HQ' } });
  const seals: [string, string, string, string, string | undefined][] = [
    ['SEAL-COMPANY', '公司公章', 'Company Seal', 'company', hrPos?.id],
    ['SEAL-CONTRACT', '合同专用章', 'Contract Seal', 'contract', hrPos?.id],
    ['SEAL-FINANCE', '财务专用章', 'Finance Seal', 'finance', finMgr?.id],
    ['SEAL-LEGAL', '法人章', 'Legal Representative Seal', 'legal', gm?.id],
  ];
  for (const [code, nameZh, nameEn, kind, keeper] of seals) {
    await prisma.seal.upsert({ where: { code }, update: {}, create: { code, nameZh, nameEn, kind, companyId: hq?.id ?? null, keeperPositionId: keeper ?? null } });
  }

  // —— 演示员工证件:中方外派人员的护照、尼日利亚工作许可、CERPAC(部分临近到期,演示到期提醒)——
  const day = (n: number) => new Date(new Date().setUTCHours(0, 0, 0, 0) + n * 864e5);
  const docs: [string, string, string, string, number, number][] = [
    ['lisi', 'passport', 'E88231456', 'China', -1500, 2100],
    ['lisi', 'work_permit', 'NG-WP-2026-0412', 'Nigeria', -340, 25],
    ['lisi', 'cerpac', 'CERPAC-ABJ-77120', 'Nigeria', -340, 25],
    ['zhangsan', 'passport', 'E77310291', 'China', -900, 2700],
    ['zhangsan', 'work_permit', 'NG-WP-2026-0533', 'Nigeria', -200, 55],
    ['chenba', 'passport', 'EA1290033', 'China', -2000, 1600],
    ['chenba', 'visa', 'STR-2025-88210', 'Nigeria', -360, -6],
    ['wangwu', 'passport', 'E66120874', 'China', -400, 3200],
    ['wangwu', 'cerpac', 'CERPAC-LOS-31008', 'Nigeria', -100, 260],
  ];
  const admin = await prisma.user.findUnique({ where: { username: 'admin' } });
  for (const [username, kind, docNo, country, issued, expires] of docs) {
    const u = await prisma.user.findUnique({ where: { username } });
    if (!u || !admin) continue;
    if (await prisma.employeeDocument.findFirst({ where: { userId: u.id, docNo } })) continue;
    await prisma.employeeDocument.create({ data: { userId: u.id, kind, docNo, country, issuedAt: day(issued), expiresAt: day(expires), createdById: admin.id } });
  }

  // —— 人事单据审批流:部门负责人 → 人事 → 总经理 ——
  const leader = { key: 'leader', nameZh: '部门负责人审批', nameEn: 'Department Head', assignee: { type: 'deptLeader' } };
  const hr = { key: 'hr', nameZh: '人事审核', nameEn: 'HR Review', assignee: { type: 'role', value: 'hr', mode: 'any' } };
  const ceo = { key: 'ceo', nameZh: '总经理审批', nameEn: 'General Manager', assignee: { type: 'role', value: 'executive', mode: 'any' } };
  const flows: [string, string, string, object[]][] = [
    ['hr_onboard', '入职审批', 'Onboarding Approval', [leader, hr, ceo]],
    ['hr_transfer', '调岗审批', 'Transfer Approval', [leader, hr, ceo]],
    ['hr_resign', '离职审批', 'Resignation Approval', [leader, hr, ceo]],
  ];
  for (const [docType, nameZh, nameEn, steps] of flows) {
    await prisma.wfDefinition.upsert({ where: { docType }, update: {}, create: { docType, nameZh, nameEn, steps: steps as Prisma.InputJsonValue } });
  }

  // —— 合同审批单示范流程:审批 → 用印(合同章保管人)→ 承办人签订(上传签署版 + 签订日期)→ 综合办公室负责人备案 ——
  // 只在仍是旧版纯审批流程时升级,已按新版配置或用户自己改过的不覆盖
  const ca = await prisma.wfDefinition.findUnique({ where: { docType: 'contract_approval' } });
  const caSteps = (ca?.steps ?? []) as { kind?: string }[];
  if (!ca || !caSteps.some((st) => st.kind && st.kind !== 'approve')) {
    const fin = { key: 'finance', nameZh: '财务审核', nameEn: 'Finance Review', assignee: { type: 'role', value: 'finance', mode: 'any' } };
    const steps = [
      leader, fin,
      { ...ceo, condition: { field: 'baseAmount', op: '>', value: 500000 } },
      { key: 'seal', nameZh: '合同用印', nameEn: 'Apply Contract Seal', kind: 'handle', stage: 'seal', actionZh: '确认已用印', actionEn: 'Sealed', assignee: { type: 'sealKeeper', value: 'contract', mode: 'any' } },
      { key: 'sign', nameZh: '承办人签订', nameEn: 'Sign', kind: 'handle', stage: 'sign', actionZh: '确认签订', actionEn: 'Confirm Signing', assignee: { type: 'initiator' } },
      { key: 'file', nameZh: '合同备案', nameEn: 'File', kind: 'file', stage: 'file', actionZh: '确认备案', actionEn: 'Confirm Filing', assignee: { type: 'deptLeaderOf', value: 'OFF' } },
    ];
    await prisma.wfDefinition.upsert({
      where: { docType: 'contract_approval' },
      update: { steps: steps as Prisma.InputJsonValue },
      create: { docType: 'contract_approval', nameZh: '合同审批', nameEn: 'Contract Approval', steps: steps as Prisma.InputJsonValue },
    });
  }
}

// 直接执行
if (require.main === module) {
  const prisma = new PrismaClient();
  seedOrg(prisma)
    .then(() => console.log('seed-org done'))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
