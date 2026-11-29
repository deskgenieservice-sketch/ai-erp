// ============================================================
// 工程管理:现场单据(通用单据引擎配置)
//   施工日志:每个项目每天一份,记录天气、施工部位、各工种 / 分包出勤与工作内容、机械材料、质量安全情况
//   质量检查 / 安全检查:检查发现的问题逐条登记(整改期限、责任方),
//     流程:项目负责人确认 →(有问题时)现场整改(上传整改照片)→ 复查备案(不合格可退回重办)
// 这些单据只走流程、不过账;按「参与项目」共享数据权限。
// ============================================================
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, FieldMeta, SectionMeta, StageDef } from '../docengine/doc-def';
import { assertProjectActive } from '../docengine/contract-code';

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = isoDate.nullish().transform((v) => v || null);
const opts = (pairs: [string, string, string][]) => pairs.map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));
const enumOf = (o: { value: string }[]) => z.enum(o.map((x) => x.value) as [string, ...string[]]);

const ENG_GROUP = { code: 'engineering', nameZh: '海外工程部', nameEn: 'Overseas Engineering', color: '#fa8c16' };
const app = (icon: string, color: string, sort: number) => ({ category: 'engineering', icon, color, sort });
const projectField: FieldMeta = { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true };

// ---------------- 施工日志 ----------------

const WEATHER = opts([
  ['sunny', '晴', 'Sunny'], ['cloudy', '多云 / 阴', 'Cloudy'], ['rain', '雨', 'Rain'], ['storm', '暴雨 / 雷暴', 'Storm'],
  ['dust', '沙尘 / 哈麦丹', 'Dust / Harmattan'], ['other', '其他', 'Other'],
]);
const LOG_SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '现场情况', titleEn: 'Site Record' },
];

export const constructionLog: DocDef = {
  code: 'construction_log', nameZh: '施工日志', nameEn: 'Construction Log', prefix: 'SG', perm: 'eng:cl',
  model: 'constructionLog', lineModel: 'constructionLogLine', sections: LOG_SECTIONS, plainLines: true, linesOptional: true,
  linesTitle: { titleZh: '出勤与工作内容', titleEn: 'Workforce & Work Done' },
  fields: [
    projectField,
    { key: 'weather', labelZh: '天气', labelEn: 'Weather', type: 'select', options: WEATHER, required: true, section: 'basic', list: true },
    { key: 'temperature', labelZh: '气温', labelEn: 'Temperature', type: 'text', section: 'basic' },
    { key: 'workArea', labelZh: '施工部位', labelEn: 'Work Area', type: 'text', section: 'basic', span: 12, list: true },
    { key: 'headcount', labelZh: '出勤人数', labelEn: 'Headcount', type: 'number', precision: 0, readonly: true, section: 'basic', list: true },
    { key: 'equipment', labelZh: '机械设备', labelEn: 'Equipment', type: 'textarea', section: 'biz', span: 12 },
    { key: 'materials', labelZh: '材料进场', labelEn: 'Materials Received', type: 'textarea', section: 'biz', span: 12 },
    { key: 'qualitySafety', labelZh: '质量安全情况', labelEn: 'Quality & Safety', type: 'textarea', section: 'biz', span: 12 },
    { key: 'problems', labelZh: '存在问题 / 停工原因', labelEn: 'Issues / Stoppage', type: 'textarea', section: 'biz', span: 12 },
    { key: 'nextPlan', labelZh: '次日计划', labelEn: 'Plan for Tomorrow', type: 'textarea', section: 'biz', span: 24 },
  ],
  lineColumns: [
    { key: 'team', labelZh: '工种 / 分包队伍', labelEn: 'Trade / Subcontractor', type: 'text', required: true, width: 180 },
    { key: 'headcount', labelZh: '人数', labelEn: 'Headcount', type: 'number', required: true, width: 90, precision: 0 },
    { key: 'workContent', labelZh: '工作内容', labelEn: 'Work Done', type: 'text', required: true, width: 320 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    projectId: z.string().min(1).max(40), weather: enumOf(WEATHER), temperature: optStr(40), workArea: optStr(200),
    equipment: optStr(1000), materials: optStr(1000), qualitySafety: optStr(1000), problems: optStr(1000), nextPlan: optStr(1000),
  }),
  lineSchema: z.object({
    team: z.string().trim().min(1).max(100), headcount: z.coerce.number().int().min(0).max(10000),
    workContent: z.string().trim().min(1).max(500), remark: optStr(200),
  }),
  computeHeader: async (_db, _h, _t, lines) => ({ headcount: lines.reduce((s, l) => s + Number(l.headcount ?? 0), 0) }),
  title: (d) => `施工日志 ${d.docDate instanceof Date ? d.docDate.toISOString().slice(0, 10) : String(d.docDate ?? '')}`,
  /** 同一项目同一天只能有一份在审 / 已审的日志 */
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    const dup = await db.constructionLog.findFirst({
      where: { projectId: String(d.projectId), docDate: d.docDate as Date, id: { not: d.id }, status: { in: ['approving', 'approved'] } },
      select: { docNo: true },
    });
    if (dup) throw new BizException('eng.clDuplicate', 400, { docNo: dup.docNo });
  },
  attachmentTypes: [{ key: 'site_photo', labelZh: '现场照片', labelEn: 'Site Photos' }],
  app: app('ReadOutlined', '#13c2c2', 12),
  launchGroup: ENG_GROUP,
};

// ---------------- 质量检查 / 安全检查(共用结构)----------------

const RECTIFY_STAGE: StageDef = {
  key: 'rectify', nameZh: '现场整改', nameEn: 'Rectify', kind: 'handle', event: 'rectified', attachments: ['rectify_photo'],
  fields: [
    { key: 'rectifiedDate', labelZh: '整改完成日期', labelEn: 'Rectified On', type: 'date', required: true },
    { key: 'rectifyNote', labelZh: '整改情况', labelEn: 'Rectification', type: 'textarea', required: true },
  ],
  schema: z.object({ rectifiedDate: isoDate, rectifyNote: z.string().trim().min(1).max(1000) }),
};

/** 复查:备案类节点,不合格时用「退回」让整改人重办 */
const RECHECK_STAGE: StageDef = {
  key: 'recheck', nameZh: '复查', nameEn: 'Re-inspect', kind: 'file', event: 'rechecked',
  fields: [
    { key: 'recheckDate', labelZh: '复查日期', labelEn: 'Re-inspected On', type: 'date', required: true },
    { key: 'recheckNote', labelZh: '复查意见', labelEn: 'Re-inspection Note', type: 'textarea' },
  ],
  schema: z.object({ recheckDate: isoDate, recheckNote: optStr(1000) }),
};

const INSPECT_SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '检查结论', titleEn: 'Conclusion' },
  { key: 'rectify', titleZh: '整改与复查', titleEn: 'Rectification & Re-inspection' },
];

interface InspectionSpec {
  code: 'quality_inspection' | 'safety_inspection';
  nameZh: string; nameEn: string; prefix: string; perm: string; model: 'qualityInspection' | 'safetyInspection';
  types: { value: string; labelZh: string; labelEn: string }[];
  levels: { value: string; labelZh: string; labelEn: string }[];
  levelLabel: [string, string];
  icon: string; color: string; sort: number;
}

/** 问题等级按 levels 顺序由轻到重,表头 maxLevel = 最严重的一条 */
function inspectionDef(s: InspectionSpec): DocDef {
  const rank = (v: unknown) => s.levels.findIndex((l) => l.value === v);
  return {
    code: s.code, nameZh: s.nameZh, nameEn: s.nameEn, prefix: s.prefix, perm: s.perm,
    model: s.model, lineModel: `${s.model}Line`, sections: INSPECT_SECTIONS, plainLines: true, linesOptional: true,
    linesTitle: { titleZh: '发现问题', titleEn: 'Findings' },
    fields: [
      projectField,
      { key: 'inspectType', labelZh: '检查类型', labelEn: 'Inspection Type', type: 'select', options: s.types, required: true, section: 'basic', list: true },
      { key: 'location', labelZh: '检查部位 / 区域', labelEn: 'Location', type: 'text', required: true, section: 'basic', span: 12, list: true },
      { key: 'inspectors', labelZh: '检查人员', labelEn: 'Inspectors', type: 'text', section: 'basic', span: 12 },
      { key: 'issueCount', labelZh: '问题数', labelEn: 'Findings', type: 'number', precision: 0, readonly: true, section: 'biz', list: true },
      { key: 'maxLevel', labelZh: `最高${s.levelLabel[0]}`, labelEn: `Highest ${s.levelLabel[1]}`, type: 'select', options: s.levels, readonly: true, section: 'biz', list: true },
      { key: 'summary', labelZh: '检查结论', labelEn: 'Conclusion', type: 'textarea', section: 'biz', span: 24 },
      ...RECTIFY_STAGE.fields!.map((f) => ({ ...f, required: false, readonly: true, section: 'rectify', span: f.type === 'textarea' ? 24 : 6 })),
      ...RECHECK_STAGE.fields!.map((f) => ({ ...f, required: false, readonly: true, section: 'rectify', span: f.type === 'textarea' ? 24 : 6 })),
    ],
    lineColumns: [
      { key: 'item', labelZh: '检查项 / 部位', labelEn: 'Item / Location', type: 'text', required: true, width: 160 },
      { key: 'description', labelZh: '问题描述', labelEn: 'Description', type: 'text', required: true, width: 280 },
      { key: 'level', labelZh: s.levelLabel[0], labelEn: s.levelLabel[1], type: 'select', options: s.levels, required: true, width: 110 },
      { key: 'responsible', labelZh: '责任方', labelEn: 'Responsible', type: 'text', width: 140 },
      { key: 'deadline', labelZh: '整改期限', labelEn: 'Deadline', type: 'date', width: 120 },
      { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 140 },
    ],
    headerSchema: z.object({
      projectId: z.string().min(1).max(40), inspectType: enumOf(s.types), location: z.string().trim().min(1).max(200),
      inspectors: optStr(200), summary: optStr(1000),
    }),
    lineSchema: z.object({
      item: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(1000), level: enumOf(s.levels),
      responsible: optStr(100), deadline: optDate.transform((v) => (v ? new Date(v) : null)), remark: optStr(200),
    }),
    computeHeader: async (_db, _h, _t, lines) => {
      const top = lines.reduce<string | null>((m, l) => (rank(l.level) > rank(m) ? String(l.level) : m), null);
      return { issueCount: lines.length, maxLevel: top };
    },
    title: (d) => `${s.nameZh} ${d.location ?? ''}${Number(d.issueCount ?? 0) ? ` 问题 ${d.issueCount} 项` : ' 未发现问题'}`.trim(),
    validate: async (db, d) => {
      await assertProjectActive(db, d.projectId);
      const day = d.docDate as Date;
      for (const l of d.lines ?? []) {
        if (l.deadline && (l.deadline as Date) < day) throw new BizException('eng.inspectDeadline', 400, { item: String(l.item) });
      }
    },
    // 流程配置可用:有问题才走整改 / 复查节点(issueCount > 0),重大问题加领导(maxLevel == ...)
    conditionFields: [
      { key: 'issueCount', nameZh: '问题数', nameEn: 'Findings' },
      { key: 'maxLevel', nameZh: `最高${s.levelLabel[0]}`, nameEn: `Highest ${s.levelLabel[1]}` },
    ],
    stages: [RECTIFY_STAGE, RECHECK_STAGE],
    attachmentTypes: [
      { key: 'inspect_photo', labelZh: '检查照片', labelEn: 'Inspection Photos' },
      { key: 'rectify_photo', labelZh: '整改照片', labelEn: 'Rectification Photos', stage: 'rectify' },
    ],
    progress: (d) => [{ labelZh: '整改', labelEn: 'Rectified', done: d.rectifiedDate ? Number(d.issueCount ?? 0) : 0, total: Number(d.issueCount ?? 0) }],
    app: app(s.icon, s.color, s.sort),
    launchGroup: ENG_GROUP,
  };
}

export const QUALITY_LEVELS = opts([['minor', '一般', 'Minor'], ['major', '严重', 'Major'], ['critical', '重大', 'Critical']]);
export const SAFETY_LEVELS = opts([['general', '一般隐患', 'General'], ['major', '较大隐患', 'Significant'], ['critical', '重大隐患', 'Critical']]);

export const qualityInspection = inspectionDef({
  code: 'quality_inspection', nameZh: '质量检查', nameEn: 'Quality Inspection', prefix: 'ZJ', perm: 'eng:qi', model: 'qualityInspection',
  types: opts([['routine', '日常巡检', 'Routine'], ['special', '专项检查', 'Special'], ['concealed', '隐蔽工程验收', 'Concealed Works'], ['acceptance', '分部分项验收', 'Acceptance'], ['material', '材料进场检验', 'Material Inspection']]),
  levels: QUALITY_LEVELS, levelLabel: ['严重程度', 'Severity'],
  icon: 'FileSearchOutlined', color: '#2f54eb', sort: 13,
});

export const safetyInspection = inspectionDef({
  code: 'safety_inspection', nameZh: '安全检查', nameEn: 'Safety Inspection', prefix: 'AQ', perm: 'eng:si', model: 'safetyInspection',
  types: opts([['routine', '日常巡检', 'Routine'], ['weekly', '周检', 'Weekly'], ['special', '专项检查', 'Special'], ['holiday', '节前 / 季节性检查', 'Seasonal'], ['security', '治安保卫检查', 'Security']]),
  levels: SAFETY_LEVELS, levelLabel: ['隐患等级', 'Hazard Level'],
  icon: 'SafetyCertificateOutlined', color: '#f5222d', sort: 14,
});

export const SITE_DEFS = [constructionLog, qualityInspection, safetyInspection];
