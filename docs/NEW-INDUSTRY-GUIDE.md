# 新增行业开发指南

> 按本指南加一个行业(例:「医疗」「教育」「农业」),**核心代码一行不改**。原理见 docs/INDUSTRY-PACKS-DESIGN.md;可直接照抄的最小模板是「运输」包(`apps/server/src/modules/logistics/`、`apps/web/src/modules/logistics/`)。
> 做完必须通过:`pnpm pack:check --drill <包名>`、`pnpm nav:check`、本行业的测试脚本。

## 一、目录与文件

```
apps/server/src/modules/<包名>/
  pack.ts                 清单(必需):模块、行业、职能、职责、内置角色、推荐规则、给核心角色加的权限、Nest 模块
  <包名>.module.ts        Nest 模块:注册单据、权限点 / 工作台应用、提醒、接口
  <包名>.defs.ts          单据定义(DocDef)
  <包名>.posting.ts       记账规则(审批后出凭证的单据才需要)
  <包名>.entities.ts      基础资料(有行业专属档案才需要,如车辆、门店)
apps/server/prisma/<包名>.prisma   本行业的数据表
apps/web/src/modules/<包名>/
  pack.tsx                清单(必需):路由、业务菜单板块(含录入 / 设置页)、单据同义词
  XxxPage.tsx             行业专属页面(看板、报表等;普通单据页由单据引擎自动生成,不用写)
apps/web/src/modules/<包名>/i18n.ts  界面词条(菜单名、单据名 doctype.xxx 等;与 i18n/packs/*.ts 同格式,同名命名空间如 nav / doctype / bizmod 逐键合并)
apps/server/src/modules/<包名>/<包名>.messages.ts  服务端提示语(registerMessages,有行业专属报错才需要)
docs/manual/zh-CN|en-US/NN-<包名>.md  使用手册(AI 助手靠它回答本行业问题)
scripts/<包名>-test.py    端到端测试
```

**包名 = 目录名**,前后端 `pack` 里的 `key` 与 `sort` 必须一致(pack:check 会查)。

## 二、接入点清单(全部是「注册」,不改核心)

| 要做的事 | 怎么接 | 参考 |
|---|---|---|
| 业务模块(开关单位)、行业(推荐模块组合) | `pack.ts` 的 `modules` / `industries` | logistics/pack.ts |
| 部门职能、岗位职责(岗位权限推荐用) | `deptFunctions` / `duties` | 同上 |
| 内置角色(启动时自动建 / 补权限) | `roles`,带 `module`(没开通不推荐)与 `functions`(跨模块护栏) | 同上 |
| 推荐规则(职责 / 职能 / 层级 → 角色) | `rules` | 同上 |
| 让部门经理、财务、公司领导看本行业单据 | `grants: { dept_manager: [...], finance: [...], executive: [...] }` | 同上 |
| 核心角色(采购员、库管员)也能用在本行业部门 | `roleFunctions: { purchaser: ['<职能>'] }` | — |
| Nest 模块随清单挂载 | `nest: () => require(join(__dirname, 'xxx.module')).XxxModule` | 同上 |
| 单据(表单、审批、下推、打印、导出、检索、AI、自定义字段) | 在 module 里 `engine.register(def)`,DocDef 标 `module` | logistics.module.ts |
| 权限点、工作台应用 | `registry.registerModule({...})`,应用标 `module` | 同上 |
| 审批后记账 | `registerPostingRule('单据编码', async (ctx, id) => …, { replay, defaultEnabled })`:`replay` 返回该单据「审批通过」的 id(补凭证 / 对账用,查询条件随单据),`defaultEnabled` 让它进默认启用清单 | logistics.posting.ts |
| 行业专属科目键(财务设置页的科目设置) | `registerAccountKeys({ key: { code, nameZh, nameEn } }, after?)`;`after: { 键: 锚点键 }` 让该键紧跟在核心某键之后显示 | logistics.posting.ts、engineering/eng.posting.ts |
| 单据可作为收款单 / 付款单的来源 | `registerFundSource('单据编码', { model, cap, done, kind?, needApproved?, fixed?, resolve?, voucher?, reviewFacts? })`:`cap` / `done` = 金额上限 / 已收付回写字段,`resolve` 返回凭证归属(项目、合同核算码、应付科目覆盖),`voucher` 整张凭证自定义,`reviewFacts` 付款审核事实 | engineering/eng.fund-sources.ts、trade_intl/trade-intl.fund-sources.ts |
| 单据的费用 / 成本计入预算控制 | `registerBudgetDoc('单据编码', { model, defaultIncluded })`(模型 = 在途单据所在 prisma delegate) | engineering/eng.posting.ts |
| 资金计划里的合同类型 | `registerFundPlanSource('合同单据编码', { load, approvedIds })`:`load` 返回合同头、方向、往来方、实际已收付,`approvedIds` 给资金预测已审批合同 | engineering/eng.posting.ts |
| 行业专属基础资料 | `registerEntity({...})`;被单据 / 字段引用的加 `refType`(引用类型名),可选 `lookup(db)`(下拉数据,前端经 `GET /masterdata/lookups` 取)、`nameOf(db, ids)`(单据里的显示名,不写按 model 取 id / code / nameZh / nameEn)、`validate(data)`(保存前校验 / 补全) | logistics.entities.ts(车辆) |
| 基础资料编码规则(自动编码) | `registerCodeRule({ key, nameZh, nameEn, prefix, datePart, seqWidth }, sort)` | logistics.entities.ts |
| 项目类型(项目档案下拉、立项单、折旧 / 人工科目) | `registerProjectKind('类型', { nameZh, nameEn, sort, setup?, depreciationAccount?, laborAccount? })` | logistics/logistics.posting.ts、manufacturing/mfg.posting.ts |
| 合同类单据进合同台账 / 合同类型的「审批后生成的业务单」 | `registerContractKind({ code, partner, executed?, invoiced?, end?, direction, after?, bizDoc? })`;合同审批单下推到它用 `registerExtraPush('contract_approval', target, { before? })` | engineering/eng.posting.ts |
| 给核心单据追加表头字段 | `registerExtraFields('单据编码', fields, { 字段: zod })`(表头列须已在核心表里) | retail/retail.defs.ts(调拨单) |
| AI 填单提示语(内容简介 / 重要字段灰色提示) | `registerDocHints({ 单据编码: h('中文', 'English') }, { 单据编码: { 字段: h(...) } })` | logistics/logistics.hints.ts |
| 本行业单据的审批流模板 | `pack.ts` 的 `workflows: [{ docType, nameZh, nameEn, steps }]`,节点用 `core/wf-steps` 的 `leader` / `fin` / `ceo(额度)` / `handle(...)` / `keeper(...)`;seed 读清单生成,已有不覆盖 | logistics/pack.ts |
| 核心角色(库管员等)对本行业单据的数据范围 / 字段权限 | `pack.ts` 的 `grantScopes: { 角色: { 单据: 'all' } }` / `grantFieldPerms: { 角色: { '单据.字段': 'hidden' } }`;启动同步只补不覆盖 | engineering/pack.ts、manufacturing/pack.ts |
| 开通引导(组织初始化)的推荐部门 | `pack.ts` 的 `setupTemplates: [{ code, nameZh, nameEn, function, need: [模块], after: '紧跟的部门编码', positions }]`(岗位用 `p(...)`,来自 setup/setup-templates) | logistics/pack.ts |
| 权限推荐规则里并入核心规则的候选角色 | `rules` 里写 `{ fallbackFor: '核心规则 key', duty: [...], roles: ['xx'], whyZh, whyEn }`:把角色接在核心规则候选末尾(仍取第一个已开通的) | engineering/pack.ts(fallbackFor 'marketing') |
| 项目类型的会计政策 | `registerProjectKind` 的 `expenseToContractCost: true`(该类型项目上的费用转合同履约成本) | engineering/eng.posting.ts |
| 存货对账时并入库存商品的科目 | `registerStockAccount('科目键', '默认编码')` | manufacturing/mfg.posting.ts |
| 服务端提示语(报错文案) | `registerMessages({ 'xx.key': { zh, en } })`,放 `<包名>.messages.ts`,由 module 引入 | logistics/logistics.messages.ts |
| 前端引用类型的显示名 / 下拉标签 | `pack.tsx` 顶层 `registerRefKinds({ 引用类型: { label?, optionLabel? } })`(不能 import 国际化 / format,取名函数由参数传入) | web logistics/pack.tsx |
| 定时提醒 | `reminders.register({ module, collect })`,事项带 `deptId`(未开通模块的公司收不到) | logistics.module.ts vehicle_due |
| 调拨单审批时联动 | `registerTransferHook(fn)` | retail.defs.ts |
| 外币敞口看板来源 | `registerFxExposureSource({...})` | engineering/eng.analytics.ts |
| 数据表 | `prisma/<包名>.prisma`;引用核心表(Org、User、Project、Partner、Item…)正常建关系。Prisma 要求核心表写反向关系字段,统一加在 schema.prisma 对应模型里(设计决策 C) | prisma/logistics.prisma |
| 业务菜单板块、录入 / 设置页 | `pack.tsx` 的 `boards`(navKit 的 board / doc / page / mdSet),板块和页面标 `module` | web logistics/pack.tsx |
| 路由 | `pack.tsx` 的 `frontModule.routes` | 同上 |
| 单据结构化(json)字段的专用编辑器 | `pack.tsx` 的 `fieldRenderers: { '单据类型.字段键': Component }`(组件用 lazy,props 为 `FieldRendererProps`,值由表单注入) | web store/pack.tsx(销售日结收款渠道) |
| 明细选物料后预填单价 | `pack.tsx` 的 `linePrices: { 单据类型: async ({ itemId, header }) => 单价 \| null }`(只在该行单价未填时采用;接口层用动态 import) | web retail/pack.tsx(销售日结按门店 / 营业日取价格表) |
| 业务模块分组(新建公司 / 调整模块弹窗里的行业分组) | 服务端 `modules[].group` 写分组 key,分组显示名词条 `bizmod.group_<key>` 放本包 `i18n.ts` | engineering/i18n.ts |
| 单据口语同义词(顶栏搜索、AI 助手链接) | `doc('编码', '权限前缀', undefined, ['同义词', …])` | 同上 |
| 单据详情页附加面板(挂在核心单据明细下方) | `pack.tsx` 的 `docPanels: { <单据类型>: [Panel] }`;面板入参 `{ id, doc, editable, refreshKey }`,显示条件由面板自己判断;面板组件用 `lazy` 加载 | web engineering/pack.tsx、DocPanels.tsx |
| 不带主布局的页面(如打印页) | `pack.tsx` 的 `bareRoutes: [{ path, element }]`,App.tsx 统一包登录校验后渲染,不进菜单 / 页签 | web engineering/pack.tsx(甘特图打印) |

## 三、步骤

1. **清单先行**:复制运输的两个 pack 文件,改 key / sort / 模块 / 行业 / 职能 / 角色。
2. **数据表**:写 `prisma/<包名>.prisma` → `cd apps/server && npx prisma migrate dev --create-only --name <包名>`(或按仓库惯例手写迁移 SQL 到 `prisma/migrations/<时间>_<包名>/migration.sql`)→ `npx prisma migrate deploy && npx prisma generate`。
3. **单据与记账**:写 defs / posting / entities,在 module 里注册。
4. **前端**:pack.tsx 的板块与路由,词条包;普通单据不用写页面。
5. **手册**:写本行业一章,然后在「知识库」重新导入手册;往 `scripts/fixtures/ai-questions.json` 加几道本行业的口语提问(含 nav / kb 期望),跑 `kb-retrieval-test.py` 与 `pnpm ai:check --api …`。
6. **测试**:`scripts/<包名>-test.py`(建档 → 建单 → 审批 → 凭证 → 报表),并在 `README.md` 测试列表加一行。
7. **自检**:`pnpm pack:check --drill <包名>`、`pnpm nav:check`、`cd apps/server && npx tsc --noEmit -p tsconfig.json`、`cd apps/web && npx tsc --noEmit -p tsconfig.json`。

## 四、规矩

- **核心不准 import 行业目录**(pack:check 拦);行业之间要用别的行业的东西,在 `modules[].requires` 声明依赖,能走注册接口就别直接 import。
- 行业的东西只写在行业目录、行业 prisma 文件、行业词条包、行业手册里;需要核心新开一个扩展点时,先在核心加「register」接口(参照上表),再由行业注册——不要在核心里写 `if (行业)`。
- 关闭行业不删数据:不写任何「关闭时清理数据」的逻辑;单据拦截、菜单隐藏由模块开关统一处理。
- 内置角色只补不删:改了 pack 里角色的权限,已上线的库启动时只会**补**缺的权限;要**收回**权限需写迁移并说明原因。
