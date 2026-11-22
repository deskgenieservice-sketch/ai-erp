// ============================================================
// 权限申请单(通用单据引擎配置)
//   员工在工作台「全部应用」看到未开通的功能 → 申请在一段时间内兼任某岗位(岗位带出所需角色)
//   审批:部门负责人 → 安全管理员(流程定义见迁移 / seed)
//   通过后按起止日期兼任该岗位;截止日过后由人事定时任务卸任并回收角色(OrgService.applyHoldDates)
// 长期兼岗走「岗位管理 → 任职」或人事单据;这里只做有截止日的临时授权。
// ============================================================
import { z } from 'zod';
import { BizException } from '../../common/http';
import type { OrgService } from '../../core/org';
import { DocDef } from '../docengine/doc-def';

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
/** 单次临时授权最长天数 */
const MAX_DAYS = 366;

export function buildPermRequestDef(org: OrgService): DocDef {
  return {
    code: 'perm_request', nameZh: '权限申请', nameEn: 'Access Request', prefix: 'QX', perm: 'iam:permreq',
    model: 'permRequest',
    sections: [{ key: 'basic', titleZh: '申请内容', titleEn: 'Request' }],
    fields: [
      { key: 'appName', labelZh: '申请开通的功能', labelEn: 'Feature', type: 'text', section: 'basic', list: true, span: 12 },
      { key: 'positionId', labelZh: '临时兼任岗位', labelEn: 'Position to Hold', type: 'ref', ref: 'position', required: true, section: 'basic', list: true, span: 12 },
      { key: 'startDate', labelZh: '开始日期', labelEn: 'Start Date', type: 'date', required: true, section: 'basic', list: true },
      { key: 'endDate', labelZh: '截止日期', labelEn: 'End Date', type: 'date', required: true, section: 'basic', list: true },
      { key: 'reason', labelZh: '申请理由', labelEn: 'Reason', type: 'textarea', required: true, section: 'basic', span: 24 },
    ],
    headerSchema: z.object({
      appCode: optStr(60), appName: optStr(100), positionId: z.string().min(1).max(40),
      startDate: isoDate, endDate: isoDate, reason: z.string().trim().min(1).max(1000),
    }),
    title: (d) => `权限申请 ${d.appName ?? ''}`.trim(),
    validate: async (db, d) => {
      const start = day(d.startDate);
      const end = day(d.endDate);
      if (end < start) throw new BizException('validation.failed', 400, undefined, [{ path: 'endDate', message: 'end before start' }]);
      if ((Date.parse(end) - Date.parse(start)) / 864e5 > MAX_DAYS) {
        throw new BizException('validation.failed', 400, undefined, [{ path: 'endDate', message: `at most ${MAX_DAYS} days` }]);
      }
      const pos = await db.position.findUnique({ where: { id: String(d.positionId) }, select: { isActive: true } });
      if (!pos?.isActive) throw new BizException('validation.failed', 400, undefined, [{ path: 'positionId', message: 'position not found' }]);
    },
    onApproved: async (db, d) => {
      const userId = String(d.ownerId);
      const positionId = String(d.positionId);
      const held = await db.userPosition.findUnique({ where: { userId_positionId: { userId, positionId } } });
      // 已是该岗位的主岗或长期兼岗:无需再授权;已有临时兼岗:取更晚的截止日
      if (!held) {
        await db.userPosition.create({ data: { userId, positionId, isPrimary: false, startDate: new Date(day(d.startDate)), endDate: new Date(day(d.endDate)) } });
      } else if (!held.isPrimary && held.endDate && day(held.endDate) < day(d.endDate)) {
        await db.userPosition.update({ where: { userId_positionId: { userId, positionId } }, data: { endDate: new Date(day(d.endDate)) } });
      }
      await org.syncPositionRoles(db, userId);
      await db.permRequest.update({ where: { id: d.id }, data: { grantedAt: new Date() } });
    },
    app: { category: 'office', icon: 'KeyOutlined', color: '#722ed1', sort: 30 },
    launchGroup: { code: 'access', nameZh: '权限申请', nameEn: 'Access Request', color: '#722ed1' },
  };
}
