// ============================================================
// 人事单据:入职 / 调岗 / 离职(通用单据引擎配置)
//   入职审批通过 → 开通账号、建员工档案、任职到岗位(岗位角色自动带出)
//   调岗、离职在生效日执行(生效日已到则审批通过即执行,未到由定时任务到期执行,见 hr.service.ts)
// ============================================================
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import { DocDef, SectionMeta } from '../docengine/doc-def';
import type { HrService } from './hr.service';

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const reqStr = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const reqId = z.string().min(1).max(40);
const opts = (pairs: [string, string, string][]) => pairs.map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));
const enumOf = (o: { value: string }[]) => z.enum(o.map((x) => x.value) as [string, ...string[]]);

const HR = { code: 'hr', nameZh: '人力资源部', nameEn: 'Human Resources', color: '#f5222d' };
const app = (icon: string, color: string, sort: number) => ({ category: 'office', icon, color, sort });

export const NATIONALITY = opts([['cn', '中方', 'Chinese'], ['expat', '外籍', 'Expatriate'], ['local', '当地', 'Local']]);
export const EMPLOYMENT = opts([['regular', '正式', 'Regular'], ['dispatch', '劳务派遣', 'Dispatched'], ['local', '当地雇员', 'Local Hire'], ['intern', '实习', 'Intern']]);
const GENDER = opts([['m', '男', 'Male'], ['f', '女', 'Female']]);
const RESIGN_TYPES = opts([['voluntary', '主动离职', 'Voluntary'], ['dismissal', '辞退', 'Dismissal'], ['contract_end', '合同到期', 'Contract End'], ['retire', '退休', 'Retirement']]);

export function buildHrDefs(hr: HrService): DocDef[] {
  // ---------------- 入职 ----------------
  const onboard: DocDef = {
    code: 'hr_onboard', nameZh: '入职审批', nameEn: 'Onboarding', prefix: 'RZ', perm: 'hr:onboard',
    model: 'hrOnboard',
    sections: [
      { key: 'basic', titleZh: '人员信息', titleEn: 'Personal Information' },
      { key: 'job', titleZh: '任职安排', titleEn: 'Assignment' },
    ] as SectionMeta[],
    fields: [
      { key: 'nameZh', labelZh: '中文姓名', labelEn: 'Name (ZH)', type: 'text', required: true, section: 'basic', list: true },
      { key: 'nameEn', labelZh: '英文姓名', labelEn: 'Name (EN)', type: 'text', required: true, section: 'basic', list: true },
      // 留空 = 开通账号时系统生成 7 位编码;VIP 员工可填 VIP 号段(见 iam/username.ts)
      { key: 'username', labelZh: '登录账号', labelEn: 'Account', type: 'text', section: 'basic', hintZh: '留空由系统生成 7 位编码;VIP 员工可填 1000000–1000099 内未用的号', hintEn: 'Leave blank to generate a 7-digit code; VIP staff may use 1000000–1000099' },
      { key: 'gender', labelZh: '性别', labelEn: 'Gender', type: 'select', options: GENDER, section: 'basic' },
      { key: 'nationality', labelZh: '人员属地', labelEn: 'Nationality', type: 'select', options: NATIONALITY, required: true, section: 'basic', list: true },
      { key: 'phone', labelZh: '电话', labelEn: 'Phone', type: 'text', section: 'basic' },
      { key: 'email', labelZh: '邮箱', labelEn: 'Email', type: 'text', section: 'basic' },
      { key: 'targetDeptId', labelZh: '入职部门', labelEn: 'Department', type: 'ref', ref: 'dept', required: true, section: 'job', list: true },
      { key: 'positionId', labelZh: '岗位', labelEn: 'Position', type: 'ref', ref: 'position', refFilter: { deptField: 'targetDeptId' }, required: true, section: 'job', list: true },
      { key: 'employmentType', labelZh: '用工形式', labelEn: 'Employment', type: 'select', options: EMPLOYMENT, required: true, section: 'job' },
      { key: 'hireDate', labelZh: '入职日期', labelEn: 'Hire Date', type: 'date', required: true, section: 'job', list: true },
      { key: 'probationMonths', labelZh: '试用期(月)', labelEn: 'Probation (months)', type: 'number', precision: 0, section: 'job' },
      { key: 'hiringRequestId', labelZh: '用工审批单', labelEn: 'Hiring Request', type: 'ref', ref: 'doc:hiring_request', section: 'job' },
      { key: 'createdUserId', labelZh: '已开通账号', labelEn: 'Account Created', type: 'ref', ref: 'user', readonly: true, section: 'job' },
    ],
    headerSchema: z.object({
      nameZh: reqStr(60), nameEn: reqStr(100),
      username: z.string().trim().max(40).regex(/^[A-Za-z0-9_.-]*$/).nullish().transform((v) => v || ''),
      gender: z.enum(['m', 'f']).nullish().transform((v) => v || null),
      nationality: enumOf(NATIONALITY), employmentType: enumOf(EMPLOYMENT),
      phone: optStr(30), email: z.union([z.email(), z.literal('')]).nullish().transform((v) => v || null),
      targetDeptId: reqId, positionId: reqId, hireDate: isoDate,
      probationMonths: z.coerce.number().int().min(0).max(24).nullish().transform((v) => (v === null || v === undefined ? null : v)),
      hiringRequestId: optId,
    }),
    title: (d) => `入职 ${d.nameZh}`,
    validate: (db, d) => hr.validateOnboard(db, d),
    onApproved: (db, d) => hr.applyOnboard(db, d),
    app: app('UserAddOutlined', '#f5222d', 8),
    launchGroup: HR,
  };

  // ---------------- 调岗 ----------------
  const transfer: DocDef = {
    code: 'hr_transfer', nameZh: '调岗审批', nameEn: 'Transfer', prefix: 'DG', perm: 'hr:transfer',
    model: 'hrTransfer',
    sections: [
      { key: 'basic', titleZh: '调动人员', titleEn: 'Employee' },
      { key: 'job', titleZh: '调动安排', titleEn: 'New Assignment' },
    ],
    fields: [
      { key: 'employeeId', labelZh: '调动人员', labelEn: 'Employee', type: 'ref', ref: 'user', required: true, section: 'basic', list: true },
      { key: 'fromDeptId', labelZh: '原部门', labelEn: 'From Dept', type: 'ref', ref: 'dept', readonly: true, section: 'basic', list: true },
      { key: 'fromPositionId', labelZh: '原岗位', labelEn: 'From Position', type: 'ref', ref: 'position', readonly: true, section: 'basic' },
      { key: 'toDeptId', labelZh: '新部门', labelEn: 'To Dept', type: 'ref', ref: 'dept', required: true, section: 'job', list: true },
      { key: 'toPositionId', labelZh: '新岗位', labelEn: 'To Position', type: 'ref', ref: 'position', refFilter: { deptField: 'toDeptId' }, required: true, section: 'job', list: true },
      { key: 'effectiveDate', labelZh: '生效日期', labelEn: 'Effective Date', type: 'date', required: true, section: 'job', list: true },
      { key: 'handoverId', labelZh: '待办移交给', labelEn: 'Hand Over Tasks To', type: 'ref', ref: 'user', section: 'job' },
      { key: 'reason', labelZh: '调动原因', labelEn: 'Reason', type: 'textarea', required: true, section: 'job', span: 24 },
    ],
    headerSchema: z.object({ employeeId: reqId, toDeptId: reqId, toPositionId: reqId, effectiveDate: isoDate, handoverId: optId, reason: reqStr(1000) }),
    computeHeader: (db, h) => hr.transferFrom(db, String(h.employeeId)),
    title: (d) => `调岗 ${hr.userName(d.employeeId)}`,
    validate: (db, d) => hr.validateTransfer(db, d),
    onApproved: (db, d) => hr.applyTransferIfDue(db, d),
    app: app('SwapOutlined', '#fa541c', 9),
    launchGroup: HR,
  };

  // ---------------- 离职 ----------------
  const resign: DocDef = {
    code: 'hr_resign', nameZh: '离职审批', nameEn: 'Resignation', prefix: 'LZ', perm: 'hr:resign',
    model: 'hrResign',
    sections: [
      { key: 'basic', titleZh: '离职人员', titleEn: 'Employee' },
      { key: 'job', titleZh: '离职交接', titleEn: 'Handover' },
    ],
    fields: [
      { key: 'employeeId', labelZh: '离职人员', labelEn: 'Employee', type: 'ref', ref: 'user', required: true, section: 'basic', list: true },
      { key: 'resignType', labelZh: '离职类型', labelEn: 'Type', type: 'select', options: RESIGN_TYPES, required: true, section: 'basic', list: true },
      { key: 'lastDay', labelZh: '最后工作日', labelEn: 'Last Working Day', type: 'date', required: true, section: 'basic', list: true },
      { key: 'handoverId', labelZh: '工作交接人', labelEn: 'Handover To', type: 'ref', ref: 'user', required: true, section: 'job' },
      { key: 'outstandingLoan', labelZh: '未清借款(本位币)', labelEn: 'Outstanding Loans (base)', type: 'money', readonly: true, section: 'job' },
      { key: 'reason', labelZh: '离职原因', labelEn: 'Reason', type: 'textarea', required: true, section: 'job', span: 24 },
    ],
    headerSchema: z.object({ employeeId: reqId, resignType: enumOf(RESIGN_TYPES), lastDay: isoDate, handoverId: reqId, reason: reqStr(1000) }),
    computeHeader: async (db, h) => ({ outstandingLoan: await hr.outstandingLoan(db, String(h.employeeId)) }),
    title: (d) => `离职 ${hr.userName(d.employeeId)}`,
    validate: async (db, d) => {
      if (d.handoverId === d.employeeId) throw new BizException('validation.failed', 400, undefined, [{ path: 'handoverId', message: 'cannot hand over to self' }]);
      await hr.assertActiveUser(db, String(d.employeeId));
    },
    onApproved: (db, d) => hr.applyResignIfDue(db, d),
    app: app('UserDeleteOutlined', '#8c8c8c', 10),
    launchGroup: HR,
  };

  return [onboard, transfer, resign];
}

export const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
