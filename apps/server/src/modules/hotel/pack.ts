// 酒店行业包清单(行业包推广,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据(hotel.defs.ts)、基础资料(hotel.entities.ts)、权限点仍由酒店模块自己注册。
// 酒店建在门店运营底座(store 包)之上;员工宿舍(dorm)各行业通用,已回核心 modules/dorm,不在本包里。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { p } from '../setup/setup-templates';
import { leader } from '../../core/wf-steps';

const VIEW = ['hotel:ys:view', 'hotel:report:view'];
const ALL = [...VIEW, 'hotel:ys:create'];

registerPack({
  key: 'hotel',
  sort: 60,
  modules: [
    { key: 'hotel', group: 'store', nameZh: '酒店', nameEn: 'Hotel', requires: ['store'], descZh: '房型、夜审日报、经营指标', descEn: 'Room types, night audit, hotel KPIs', linkZh: '房费收入走门店日结;夜审核对日结房费', linkEn: 'Room revenue flows through store settlements; night audit reconciles them' },
  ],
  industries: [
    // 行业 key 是 hospitality(与已有公司的行业数据一致);推荐模块里的餐饮 / 员工宿舍属别的包 / 核心(推荐列表只是 key,允许引用)
    { key: 'hospitality', nameZh: '酒店', nameEn: 'Hospitality', modules: ['hotel', 'catering', 'vehicle', 'attendance', 'payroll', 'dorm'], sort: 60 },
  ],
  // 部门经理、财务、公司领导看夜审与经营指标;门店店员办夜审;门店设置包维护客房房型
  grants: { dept_manager: VIEW, finance: VIEW, executive: VIEW, store_staff: ALL, store_settings: ['hotel:master:manage'] },
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'night_audit', nameZh: '夜审日报审批', nameEn: 'Night Audit Approval', steps: [leader] },
  ],
  // 开通引导的推荐部门(核心合成,紧跟在 after 指定的部门之后)
  setupTemplates: [
    {
      code: 'HTL', nameZh: '酒店运营部', nameEn: 'Hotel Operations', function: 'store', need: ['hotel'], after: 'STO',
      positions: [p('HTL-MGR', '酒店经理', 'Hotel Manager', 'store_manager', 'head'), p('HTL-FD', '前台接待', 'Front Desk Clerk', 'store_clerk')],
    },
  ],
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nest: () => require(join(__dirname, 'hotel.module')).HotelModule,
});
