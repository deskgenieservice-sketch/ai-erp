# 行业包设计稿

> 2026-11-30 · 进度:**全部完成**——① 框架 ✅、② 运输试点 ✅、③ 推广 ✅(工程、制造〔BOM 回核心 modules/bom〕、门店底座、零售、餐饮、酒店〔员工宿舍回核心 modules/dorm〕、外贸〔trade_intl,决策 E 已实施:销售拆回核心〕共 8 个包)、④ 收尾 ✅(README / ARCHITECTURE §23 / 新增行业开发指南)。核心不再 import 任何行业目录,pack-check 过渡名单已删;核心行业只剩 general。设计状态:**已定稿(用户按 §6 建议全部采用:A 开关式、B 允许关闭在途审完、C 接受核心 schema 反向关系声明、D 启动同步内置角色、E 销售拆回核心、F 加法务职能、G 职能暂不改多选)**。残留耦合汇总表(文末)已全部解决并标 ✅(财务 3 批、单据引擎与基础资料 2 批、最后一批零散项 10 项);仅剩两处有意保留:演示数据仍在 seed(标了 `ponytail:`)、日结单取零售价格的前端自动带价。
> 背景:用户定的程序结构——**基本框架与行业特点分开**;行业在后台勾选添加 / 去掉,对应功能随之开通 / 解除;加进来的行业必须与现有体系**无缝对接**。

## 0. 目标与不做的事

**目标**
1. 新增一个行业 = 新建行业目录 + 写一份「行业包清单」,**核心代码一行不改**。
2. 后台勾选行业 → 带出模块 → 菜单、单据、权限、角色推荐、数据指标自动出现;取消勾选 → 自动隐藏。
3. 关闭行业**不删数据**:历史单据照常查看、审批完、凭证保留。
4. 有自动检查守住边界(核心不准 import 行业;清单前后一致),不靠人记。

**不做**
- 不做 Odoo 式「运行时安装 / 卸载代码包」:所有行业代码随系统一起部署,只做开关(业界对照见 §1)。
- 不做第三方插件市场、不做运行时动态建表。
- 本期不改业务逻辑,只调整「行业信息放在哪、核心怎么读到」。

## 1. 业界做法与本系统选型

| 路线 | 做法 | 代表 | 关掉时的数据 |
|---|---|---|---|
| 开关式 | 代码都在,后台勾选启用 | ERPNext 早期行业领域、NetSuite 启用功能、Dynamics 365 配置开关、SAP 业务功能开关 | SAP 开了不能关;国内财务软件模块启用后有数据一般不让停用 |
| 安装式 | 每个行业一个包,装上才有 | Odoo 应用、ERPNext 后拆出的独立 App、NetSuite SuiteApp | Odoo 卸载连表带数据一起删 |

**选开关式**(现状已是):一套部署、升级不分叉、关闭不丢数据。「安装式」的好处(行业代码彼此独立)用「行业包目录 + 接入约定 + 自动检查」在开关式里得到。

## 2. 概念

| 概念 | 含义 | 例 |
|---|---|---|
| 模块(module) | 最小开关单位,决定一组菜单 / 单据 / 权限是否可用 | `logistics`(运输车队)、`mfg`(生产)、`mfg_cost`(生产成本) |
| 行业(industry) | 一组模块的推荐组合,开通时一键带出,之后可再增减模块 | 运输 = logistics + payroll |
| 行业包(pack) | 一个行业目录:代码 + 一份清单,声明它提供哪些模块、属于哪个行业、带哪些职能 / 角色 / 指标 | `modules/logistics/` + `logistics.pack.ts` |
| 核心(core) | 系统底座 + 通用业务(见 docs/DEPARTMENTS.md、ARCHITECTURE §22) | 单据引擎、财务、人事、供应链、合同 |

依赖方向只允许:**行业 → 核心**、**行业 → 行业(须在清单 requires 声明)**;**核心 → 行业一律禁止**。

## 3. 现状:哪些已经能「行业自己报到」,哪些还写在核心里

| 行业要提供的东西 | 现在在哪 | 状态 |
|---|---|---|
| 单据定义 | 各模块注册到单据引擎 | ✅ |
| 记账规则 | `registerPostingRule`(各模块 `xx.posting.ts`) | ✅ 11-29 |
| 基础资料 | `registerEntity`(运输已用) | ✅ 11-29(其余行业的基础资料仍在 masterdata/entities.ts,未 import 行业代码,可后续搬) |
| 权限点、工作台应用 | 各模块 `registerModule` | ✅ |
| 审批、检索、AI、打印、自定义字段 | 单据注册后自动获得 | ✅ |
| 语言包 | `web/src/i18n/packs/*.ts` 自动合并 | ✅ |
| **模块与行业清单** | `core/biz-modules.ts`:`BIZ_MODULES`、`INDUSTRIES`、`group` 枚举写死行业名 | ⚠️ 加行业改核心 |
| **部门职能 / 岗位职责 / 角色归属** | `iam/perm-recommend.ts`:`DEPT_FUNCTIONS`、`DUTIES`、`ROLE_FUNCTIONS` 含 车队 / 门店 / 生产 / 工程 | ⚠️ 加行业改核心 |
| **内置角色** | `prisma/seed.ts`(eng_staff、mfg_staff、store_staff、fleet_staff、fleet_driver、store_settings…),已有库靠迁移补授权 | ⚠️ 加行业改核心 |
| **菜单** | `web/src/modules/nav.tsx` 集中声明(24 个板块,含行业板块与同义词表 DOC_KEYWORDS) | ⚠️ 加行业改核心 |
| **前端路由** | `web/src/modules/index.tsx` 的 `MODULES` 数组手工列出 | ⚠️ 加行业改核心 |
| **数据中心行业指标** | `analytics.module.ts` 写死工程产值(owner_measurement) | ⚠️ 加行业改核心 |
| **数据库表** | 一个 `schema.prisma`(行业表与核心表同文件) | ⚠️ 见 §6 决策 C |

### 工程残留耦合(下一步)

工程已迁成行业包(目录、清单、角色、基础资料、数据库表文件、前端板块 / 路由 / 面板都在行业目录里,`pnpm pack:check --drill engineering` 通过),但核心里还有下面这些**不 import 工程目录、却直接认工程单据编码 / 工程表**的地方,本次按约定不动,留待后续改成注册制:

| 文件 | 用途 |
|---|---|
| ✅ `finance/fund-plan.ts` | 工程 | 资金计划合同类型含主合同 / 分包合同,直接查业主计量、质保金 | **已解决**:`registerFundPlanSource(type, { load, approvedIds })`(`finance/finance-hooks.ts`),工程在 `eng.posting.ts` 注册 main_contract / sub_contract;核心留 sales_contract / purchase_order / contract_approval,合同类型校验改运行时 |
| ✅ `finance/posting.ts` | 工程 / 制造 / 门店 / 餐饮 / 运输 / 外贸 | 记账规则启用清单、凭证来源分支(`fundRule` 里按来源单据取项目 / 合同)、默认科目 key | **已解决**:`registerPostingRule(docType, rule, { replay?, defaultEnabled? })`(默认启用清单运行时由 `defaultFinanceSettings()` 合成);`registerAccountKeys(keys, after?)`(行业科目键,顺序与原来一致);`registerFundSource`(`fundRule` 按注册表分派)。核心不再出现行业单据编码 / 表 / 科目键 |
| ✅ `finance/voucher.service.ts` | 工程 / 制造 / 门店 / 餐饮 / 外贸 | 补凭证 / 历史单据重放的单据类型表直接查行业表 | **已解决**:`registerPostingRule` 第 3 参数 `replay`(查询条件随单据,如竣工结算按 `contractKind` 过滤),重放表只留核心单据 + 遍历注册表。仅 `LEGACY_DOC_TYPES`(保存设置早于 `knownDocTypes` 时的历史口径,含 owner_measurement / sub_settlement)按历史数据原样保留 |
| ✅ `finance/budget.ts` | 工程 | 预算占用单据类型 → 模型映射 | **已解决**:`registerBudgetDoc(docType, { model, defaultIncluded? })`(`finance/finance-hooks.ts`),核心自带报销 / 差旅 / 业务支付,工程注册对下结算 / 领料 / 劳务 / 设备;默认纳入清单由 `defaultBudgetSettings()` 运行时合成 |
| ✅ `finance/posting.ts`(`isEngProject` / `expenseAccount`)、`finance/reconcile.service.ts`、`docengine/contract-code.ts` | 工程 / 制造 | 工程项目费用转合同履约成本、存货对账含 1408 委托加工物资、合同编码模型联合 | **已解决**:`registerProjectKind` 的 `expenseToContractCost`(工程注册 true,仍与财务设置 `projectExpenseToContractCost` 组合);`registerStockAccount(key, 默认编码)`(制造注册 `subcontractMaterial`);`ContractModel` 放宽为字符串 |
| ✅ `docengine/doc-engine.service.ts`、`docengine/doc-def.ts` | 工程 / 门店 / 酒店 | 明细关联名称解析直接查劳务班组、设备、门店、房型;引用类型联合含行业实体 | **已解决**:`RefType` 放宽为字符串;`registerEntity` 带 `refType` + 可选 `nameOf(db, ids)`(不写按 model 通用查 id / code / nameZh / nameEn,车辆等特殊显示自带),引擎遍历注册表解析引用名称 |
| ✅ `docengine/doc-hints.ts` | 全部行业 | AI 填单提示按单据编码写死 | **已解决**:`registerDocHints(summary, fields?)`,各包 `*.hints.ts` 注册(工程 / 外贸 / 制造 / 门店 / 零售 / 餐饮 / 酒店 / 运输),核心只留核心单据 |
| ✅ `masterdata/masterdata.module.ts` | 工程 / 门店 / 零售 / 酒店 / 运输 | 班组 / 设备 / 门店 / 渠道 / 会员 / 房型 / 车辆下拉接口、引用校验直接查行业表 | **已解决**:`registerEntity` 带 `lookup(db)` / `validate(data)` / `refType`;专用下拉接口删除,改通用 `GET /masterdata/entity/:key/options` 与一次拉齐的 `GET /masterdata/lookups`(引用类型 → 行);引用校验 / 导出文本按注册表 |
| ✅ `masterdata/entities.ts` | 工程 / 制造 / 门店 / 零售 / 餐饮 / 酒店 | `EntityDef.model` 联合含行业表;项目 `kind`、合同类型选项含行业值 | **已解决**:`model` 放宽为字符串;项目类型选项并入 `registerProjectKind(kind, { nameZh, nameEn, sort?, setup?, depreciationAccount?, laborAccount? })`(`PROJECT_KIND_OPTIONS` / `PROJECT_SETUP_OPTIONS` 活数组,立项单选项同源);合同类型「审批后生成的业务单」选项并入 `registerContractKind`(`contracts/contract-hooks.ts`) |
| ✅ `trade/trade.defs.ts` | 工程 / 外贸 | 收付款来源额度 / 回写表(`FUND_SOURCES`)含工程计量、分包结算、佣金、退税 | **已解决**:`registerFundSource(sourceType, def)`(`finance/fund-sources.ts`,字段 model / cap / done / kind / needApproved / fixed / resolve / voucher / reviewFacts);核心注册销售合同 / 采购订单 / 保证金 / 合同审批,工程在 `eng.fund-sources.ts`、外贸在 `trade-intl.fund-sources.ts` 注册;`sourceType` 校验改运行时 |
| ✅ `trade/trade.review.ts` | 工程 | 收付款审核事实按 `sub_settlement` 分支 | **已解决**:`FundSourceDef.reviewFacts`,分包结算的付款占比核对随工程包注册 |
| ✅ `contracts/contracts.module.ts`、`oa/oa.defs.ts`、`contracts/contract-legal.ts` | 工程 | 合同台账登记表、合同审批下推目标含主合同 / 分包合同 | **已解决**:`registerContractKind({ code, partner, executed?, invoiced?, end?, direction, after?, bizDoc? })`(台账顺序用 `after` 锚点保持);合同审批单下推走 `registerExtraPush(docCode, target, { before? })`,工程在 `eng.posting.ts` 注册 |
| ✅ `oa/oa.defs.ts` | 合同审批单的下推目标含 `main_contract`、`sub_contract`:已解决,`registerExtraPush` |
| ✅ `setup/setup-templates.ts` | 组织初始化模板的「工程部」:已解决,`setupTemplates` |
| ✅ `market/market.defs.ts` | 工程 | 商机的行业选项含 `engineering` | **已解决**:选项 = 推荐了 `market` 模块的行业(取自合成后的 `INDUSTRIES`,当前为工程、贸易)+ 通用「其他」,值与顺序不变 |
| `prisma/seed.ts` | 核心角色 `warehouse_keeper` 的 `dataScopes` 写着 `material_issue` / `material_return`(grants 只能追加权限点,带不了数据范围);`perm-recommend.ts` 的「市场 / 客服」规则候选角色含 `eng_staff`(两个行业共用的一条规则);演示数据(项目、客户等)仍在 seed 里 |
| ✅ `web: biz/BizFormPage.tsx` | 入库单「批次去向」接口:已挪到核心 `/trade/goods-receipts/:id/batches` |

### 制造残留耦合

制造已迁成行业包(目录、清单、内置角色 mfg_staff、制造表拆到 `prisma/manufacturing.prisma`、前端板块 / 路由 / 同义词都在行业目录里,`pnpm pack:check --drill manufacturing` 通过)。物料清单 BOM 与它的两张表(`Bom` / `BomLine`)被制造、餐饮、门店日结共用,按「两个行业共用回核心」留在核心(`modules/bom`、`schema.prisma`,权限码仍是 `mfg:bom:*`)。制造的其余表只存 id、不与核心表建 Prisma 关系,所以核心 schema 没有制造的反向关系字段。下面这些**不 import 制造目录、却直接认制造单据编码 / 表**的地方本次按约定不动:

| 文件 | 用途 |
|---|---|
| `finance/posting.ts`、`finance/voucher.service.ts` | 记账规则启用清单 / 补凭证重放的单据类型表含 `production_issue`、`production_return`、`production_receipt` 等,直接查制造表 |
| `docengine/doc-hints.ts` | AI 填单提示按单据编码写死 `production_order` 等 |
| `prisma/seed.ts` | 核心角色 `warehouse_keeper` 的 `dataScopes` 写着 `production_issue` / `production_return` / `production_receipt`,字段权限(`KEEPER_FIELDS`)含生产单据的价格金额字段;核心角色 dept_manager / finance / executive / store_staff 仍直接带 `mfg:bom:view`(BOM 属核心);演示公司「示例制造」与示例人员(`mfg_staff` 角色)仍在 seed 里 |
| `setup/setup-templates.ts` | 组织初始化模板的「生产部」写死职能 `production` 与模块 `mfg` |
| `masterdata/entities.ts`、`engineering/eng.defs.ts` | 项目 `kind` 选项含 `manufacturing` |
| ✅ `finance/assets.ts`、`payroll/payroll.defs.ts` | 制造 | 项目类型为制造时折旧 / 人工记制造费用 / 直接人工科目 | **已解决**:`registerProjectKind(kind, { depreciationAccount?, laborAccount? })`(科目键,`finance/finance-hooks.ts`),制造在 `mfg.posting.ts` 注册;核心经 `ctx.projectKindAccount(projectId, 'depreciation' \| 'labor')` 取科目 |
| `web: utils/bizModules.ts`、`i18n/packs/bizmod.ts` | 模块分组 `manufacturing` 的名称与排序 |

### 门店残留耦合

门店运营底座已迁成行业包 `store`(清单、内置角色 store_staff / store_settings、门店 / 收款渠道 / 会员三个基础资料改由 `store.entities.ts` 注册、门店 7 张表拆到 `prisma/store.prisma`、前端门店板块 / 门店日报路由 / 同义词),`pack:check --drill store` 通过。门店是零售 / 餐饮 / 酒店的底座,这三个行业随后也迁成了包(见下面「零售 / 餐饮 / 酒店残留耦合」),它们 import 门店目录属于「行业 → 行业」,requires 声明依赖,删包演练删门店时连带删除它们。

门店不反向依赖零售:日结取价与价格核对走 `store/price-hooks.ts` 的注册接口(`registerStorePriceResolver` / `registerSettlementFacts`),由零售在 `retail.defs.ts` 末尾注册;餐饮菜品成本卡取价改用 `storePriceOf`(无注册时「价格表里没价」)。门店表只存 id、不与核心表建 Prisma 关系,核心 schema 没有门店的反向关系字段。下面这些**不 import 门店目录、却直接认门店单据编码 / 表**的地方本次按约定不动:

| 文件 | 用途 |
|---|---|
| `masterdata/masterdata.module.ts` | 门店 / 收款渠道 / 会员下拉接口直接查 `store` / `paymentChannel` / `member`;引用校验、引用名称解析含 `store` |
| `masterdata/entities.ts` | `EntityDef.model` 联合类型含 `store` / `paymentChannel` / `member`;`RefKind` 含 `store`;零售 / 餐饮 / 酒店的基础资料(门店商品上下限、团餐餐标、房型,现由各自行业包注册)按 `ref: 'store'` 引用门店 |
| `docengine/doc-def.ts`、`docengine/doc-engine.service.ts` | 单据字段引用类型含 `store` / `paymentChannel` / `member`,明细关联名称直接查门店表 |
| `docengine/doc-hints.ts`、`core/code-rules.ts` | AI 填单提示、编码规则表按单据编码写死 `daily_settlement` / `member_topup` |
| `finance/posting.ts`、`finance/voucher.service.ts` | 记账规则启用清单 / 补凭证重放含 `daily_settlement`、`member_topup`,直接查日结 / 储值表 |
| `setup/setup-templates.ts` | 组织初始化模板的「门店运营部 / 酒店运营部」写死职能 `store` |
| `prisma/seed.ts` | 演示门店 / 收款渠道 / 会员 / 日结单等演示数据与示例人员(`store_staff` 角色)仍在 seed 里;角色 `store_staff` / `store_settings` 的零售 / 餐饮 / 酒店权限点已拆成各行业包的 grants) |

### 零售 / 餐饮 / 酒店残留耦合

零售、餐饮、酒店已各自迁成行业包(`retail` 40 / `catering` 50 / `hotel` 60,sort 与前端一致;清单、行业、模块、基础资料 `store-stock-level` / `meal-rate` / `room-type` 改由各包注册、6 + 6 + 3 张表拆到 `prisma/retail.prisma` / `catering.prisma` / `hotel.prisma`、前端板块 / 路由 / 同义词、`pack:check --drill` 通过;酒店行业 key 仍是 `hospitality`)。核心 `INDUSTRIES` 只剩 `trade` 与 `general`。三个行业在核心角色(部门经理 / 财务 / 公司领导 / 系统管理员)和门店包角色(`store_staff` / `store_settings`)上的权限点改由各自包的 `grants` 追加(`core/pack-roles.ts` 先建全部包角色、再统一应用 grants,所以 grants 可以指向别的包的角色);迁移前后 seed 出来的 Role 表(权限集合、数据范围)逐字一致。**员工宿舍(dorm)各行业通用,不属于酒店,和 BOM 一样回核心**(`modules/dorm`:宿舍单据、床位看板、`dorm-room` 基础资料与 3 张表;前端 `dorm/DormPage.tsx`),酒店包推荐模块里仍带 `dorm`。前端「行业」分区由 `packBoards()` 按 sort 合并排序:工程 10 → 外贸 20 → 制造 30 → 门店 35 → 零售 40 → 餐饮 50 → 酒店 60 → 运输 70;服务端模块目录 / 行业列表同样按包 sort 排。下面这些**不 import 这三个行业目录、却直接认其单据编码 / 表**的地方本次按约定不动:

| 文件 | 用途 |
|---|---|
| `masterdata/masterdata.module.ts` | 客房房型下拉接口直接查 `roomType`;保存时校验 `storeStockLevel` 的下限不大于上限 |
| `masterdata/entities.ts` | `EntityDef.model` 联合类型含 `storeStockLevel` / `mealRate` / `roomType` |
| `docengine/doc-def.ts`、`docengine/doc-engine.service.ts` | 单据字段引用类型含 `roomType`,明细关联名称直接查 `roomType` 表 |
| `docengine/doc-hints.ts` | AI 填单提示按单据编码写死 `price_change`、`promotion`、`store_requisition`、`kitchen_production`、`kitchen_issue`、`group_meal`、`night_audit` |
| ✅ `trade/trade-loop.defs.ts` | 零售 | 调拨单字段引用 `doc:store_requisition` | **已解决**:`registerExtraFields(docCode, fields, schema)`(`trade/trade-hooks.ts`),零售在 `retail.defs.ts` 注册 `requisitionId`;`withExtras(def)` 合并字段与下推目标 |
| `finance/posting.ts`、`finance/voucher.service.ts` | 记账规则启用清单 / 补凭证重放含 `kitchen_issue`、`group_meal` 等,直接查餐饮表 |
| `common/i18n.ts` | 文案 `hotel.roomTypeStore` |
| `setup/setup-templates.ts` | 组织初始化模板的「门店运营部」写死模块 `retail` / `catering`,「酒店运营部」写死模块 `hotel` |
| `prisma/seed.ts` | 演示公司「示例商业」(行业 retail / catering)、示例门店 / 餐厅 / 酒店、房型、价格表等演示数据与示例人员仍在 seed 里 |
| ✅ `web: utils/masterdata.ts`、`biz/BizField.tsx`、`masterdata/MasterDataPage.tsx` | 全部行业 | 前端基础资料缓存与单据字段按行业实体名取数 | **已解决**:`Masterdata.lookups`(引用类型 → 行,`GET /masterdata/lookups`);显示名 / 下拉标签由各包 `pack.tsx` 调 `registerRefKinds({ <引用类型>: { label?, optionLabel? } })` 注册(`utils/refKinds.ts`),核心前端按引用类型字符串取数。`SettlementPayments`(销售日结单收款渠道组件)仍在 biz 目录认收款渠道 / 会员,属门店专用组件,待搬进门店包 |
| `web: i18n/packs/retail.ts` / `catering.ts` / `hotel.ts` | 语言包按文件名自动合并,没有跟着搬进行业目录(与前端其余行业一致) |

### 外贸残留耦合

外贸已迁成行业包 `trade_intl`(sort 20,模块 `trade_intl` requires `sales`,行业 key 仍是 `trade`):佣金结算单(YJ)、出口退税申报单(TS)及其取数 / 审核事实 / 记账规则搬到 `modules/trade_intl/`,权限码 `trade:yj` / `trade:ts`、单据编码、表名不变,4 张表拆到 `prisma/trade_intl.prisma`(只存 id,与数据库零差异)。决策 E 已实施:**销售(销售合同 / 发货单 / 销售退货单)是核心模块 `sales`**,菜单在「业务 → 市场运营 → 销售」(报价单仍在「市场与客户」),外贸板块只剩佣金与退税,位于「行业」分区。核心贸易模块新增注册接口 `trade/trade-hooks.ts`:`registerExtraPush`(外贸给发货单追加「出口退税申报」下推)、`registerDeliveryCustomsLock`(报关单号被有效退税申报单引用后不能改);记账规则走 `registerPostingRule`,审核事实走 `DocDef.reviewFacts`。核心角色(部门经理 / 财务 / 公司领导 / 贸易业务员)的 `trade:yj` / `trade:ts` 权限改由本包 `grants` 追加;迁移前后 seed 出来的 Role 表逐字一致。模块分组 `sales` 改为通用(销售是核心模块),外贸模块用新分组 `trade`。下面这些**不 import 外贸目录、却直接认外贸单据编码 / 表**的地方本次按约定不动:

| 文件 | 用途 |
|---|---|
| ✅ `finance/posting.ts` | 工程 / 制造 / 门店 / 餐饮 / 运输 / 外贸 | 记账规则启用清单、凭证来源分支(`fundRule` 里按来源单据取项目 / 合同)、默认科目 key | **已解决**:`registerPostingRule(docType, rule, { replay?, defaultEnabled? })`(默认启用清单运行时由 `defaultFinanceSettings()` 合成);`registerAccountKeys(keys, after?)`(行业科目键,顺序与原来一致);`registerFundSource`(`fundRule` 按注册表分派)。核心不再出现行业单据编码 / 表 / 科目键 |
| ✅ `finance/voucher.service.ts` | 工程 / 制造 / 门店 / 餐饮 / 外贸 | 补凭证 / 历史单据重放的单据类型表直接查行业表 | **已解决**:`registerPostingRule` 第 3 参数 `replay`(查询条件随单据,如竣工结算按 `contractKind` 过滤),重放表只留核心单据 + 遍历注册表。仅 `LEGACY_DOC_TYPES`(保存设置早于 `knownDocTypes` 时的历史口径,含 owner_measurement / sub_settlement)按历史数据原样保留 |
| ✅ `trade/trade.defs.ts` | 工程 / 外贸 | 收付款来源额度 / 回写表(`FUND_SOURCES`)含工程计量、分包结算、佣金、退税 | **已解决**:`registerFundSource(sourceType, def)`(`finance/fund-sources.ts`,字段 model / cap / done / kind / needApproved / fixed / resolve / voucher / reviewFacts);核心注册销售合同 / 采购订单 / 保证金 / 合同审批,工程在 `eng.fund-sources.ts`、外贸在 `trade-intl.fund-sources.ts` 注册;`sourceType` 校验改运行时 |
| `trade/shipments.ts`、`web: trade/ShipmentPanel.tsx` | 发货单报关单号 `customsDeclNo` 是发货单自带字段(出口退税申报要用,被引用后锁定走 `registerDeliveryCustomsLock`) |
| `docengine/doc-hints.ts` | AI 填单提示按单据编码写死 `commission_settlement`、`export_refund` |
| `common/i18n.ts` | 文案 `trade.scAgentNeeded`、`trade.yc*`(佣金结算提示) |
| `prisma/seed.ts` | 两张外贸单据的审批流模板仍在 seed 里;演示贸易公司数据 |
| `web: finance/VoucherPage.tsx`、`i18n/packs/trade.ts` | 凭证来源单据下拉含两张外贸单据;单据名词条在核心语言包 |

### 残留耦合汇总(供下一步解耦)

全部行业迁完后,核心里仍有下面这些**不 import 行业目录、却直接认行业单据编码 / 表 / 选项**的地方(逐包明细见上面各小节)。pack-check 只管 import,不管这些字符串,所以它们不影响删目录演练;改成注册制后核心才算真正与行业无关。

| 文件 | 涉及行业 | 用途 | 建议的注册接口 |
|---|---|---|---|
| ✅ `finance/posting.ts` | 工程 / 制造 / 门店 / 餐饮 / 运输 / 外贸 | 记账规则启用清单、凭证来源分支(`fundRule` 里按来源单据取项目 / 合同)、默认科目 key | **已解决**:`registerPostingRule(docType, rule, { replay?, defaultEnabled? })`(默认启用清单运行时由 `defaultFinanceSettings()` 合成);`registerAccountKeys(keys, after?)`(行业科目键,顺序与原来一致);`registerFundSource`(`fundRule` 按注册表分派)。核心不再出现行业单据编码 / 表 / 科目键 |
| ✅ `finance/voucher.service.ts` | 工程 / 制造 / 门店 / 餐饮 / 外贸 | 补凭证 / 历史单据重放的单据类型表直接查行业表 | **已解决**:`registerPostingRule` 第 3 参数 `replay`(查询条件随单据,如竣工结算按 `contractKind` 过滤),重放表只留核心单据 + 遍历注册表。仅 `LEGACY_DOC_TYPES`(保存设置早于 `knownDocTypes` 时的历史口径,含 owner_measurement / sub_settlement)按历史数据原样保留 |
| ✅ `finance/fund-plan.ts` | 工程 | 资金计划合同类型含主合同 / 分包合同,直接查业主计量、质保金 | **已解决**:`registerFundPlanSource(type, { load, approvedIds })`(`finance/finance-hooks.ts`),工程在 `eng.posting.ts` 注册 main_contract / sub_contract;核心留 sales_contract / purchase_order / contract_approval,合同类型校验改运行时 |
| ✅ `finance/budget.ts` | 工程 | 预算占用单据类型 → 模型映射 | **已解决**:`registerBudgetDoc(docType, { model, defaultIncluded? })`(`finance/finance-hooks.ts`),核心自带报销 / 差旅 / 业务支付,工程注册对下结算 / 领料 / 劳务 / 设备;默认纳入清单由 `defaultBudgetSettings()` 运行时合成 |
| ✅ `finance/assets.ts`、`payroll/payroll.defs.ts` | 制造 | 项目类型为制造时折旧 / 人工记制造费用 / 直接人工科目 | **已解决**:`registerProjectKind(kind, { depreciationAccount?, laborAccount? })`(科目键,`finance/finance-hooks.ts`),制造在 `mfg.posting.ts` 注册;核心经 `ctx.projectKindAccount(projectId, 'depreciation' \| 'labor')` 取科目 |
| ✅ `docengine/doc-engine.service.ts`、`docengine/doc-def.ts` | 工程 / 门店 / 酒店 | 明细关联名称解析直接查劳务班组、设备、门店、房型;引用类型联合含行业实体 | **已解决**(第 1 批):`RefType` 放宽为字符串;`registerEntity` 带 `refType` / `nameOf(db, ids)`,引用名称解析遍历注册表 |
| ✅ `docengine/doc-hints.ts` | 全部行业 | AI 填单提示按单据编码写死 | **已解决**:`registerDocHints(summary, fields?)`,各包 `*.hints.ts` 注册 |
| ✅ `core/code-rules.ts` | 工程 / 门店 / 运输 | 编码规则表含劳务班组 / 设备 / 门店 / 会员 / 车辆 | **已解决**:`registerCodeRule(rule, sort)`,各包 entities 文件注册,`sort` 保持原有排位(核心规则 0、10、20…,行业 45–49) |
| ✅ `masterdata/masterdata.module.ts` | 工程 / 门店 / 零售 / 酒店 | 班组 / 设备 / 门店 / 渠道 / 会员 / 房型下拉接口、引用校验直接查行业表 | **已解决**:`registerEntity` 带 `lookup(db)` / `validate(data)`,通用 `GET /masterdata/entity/:key/options` 与 `GET /masterdata/lookups`;「工程项目」工作台应用分组(`categories`)已挪到工程包 `eng.module`(最后一批第 10 项) |
| ✅ `masterdata/entities.ts` | 工程 / 制造 / 门店 / 零售 / 餐饮 / 酒店 | `EntityDef.model` 联合含行业表;项目 `kind`、合同类型选项含行业值 | **已解决**:`model` 放宽为字符串;项目类型选项并入 `registerProjectKind`,合同类型选项并入 `registerContractKind` |
| ✅ `trade/trade.defs.ts` | 工程 / 外贸 | 收付款来源额度 / 回写表(`FUND_SOURCES`)含工程计量、分包结算、佣金、退税 | **已解决**:`registerFundSource(sourceType, def)`(`finance/fund-sources.ts`,字段 model / cap / done / kind / needApproved / fixed / resolve / voucher / reviewFacts);核心注册销售合同 / 采购订单 / 保证金 / 合同审批,工程在 `eng.fund-sources.ts`、外贸在 `trade-intl.fund-sources.ts` 注册;`sourceType` 校验改运行时 |
| ✅ `trade/trade.review.ts` | 工程 | 收付款审核事实按 `sub_settlement` 分支 | **已解决**:`FundSourceDef.reviewFacts`,分包结算的付款占比核对随工程包注册 |
| ✅ `trade/trade-loop.defs.ts` | 零售 | 调拨单字段引用 `doc:store_requisition` | **已解决**:调拨单「来源门店要货单」字段走 `registerExtraFields`,零售包注册 |
| ➖ `trade/shipments.ts`、`web: trade/ShipmentPanel.tsx` | 外贸 | 发货单报关单号字段(发货报关属销售通用,仅被退税引用) | 可保留(核心字段);锁定已走 `registerDeliveryCustomsLock` |
| ✅ `contracts/contracts.module.ts`、`oa/oa.defs.ts` | 工程 | 合同台账登记表、合同审批下推目标含主合同 / 分包合同 | **已解决**:`registerContractKind`;下推走 `registerExtraPush`(`before` 锚点) |
| ✅ `market/market.defs.ts` | 工程 | 商机的行业选项含 `engineering` | **已解决**:商机选项按行业清单生成 |
| ✅ `setup/setup-templates.ts` | 工程 / 制造 / 门店 / 零售 / 餐饮 / 酒店 | 组织初始化模板里的行业部门写死职能与模块 | **已解决**:`IndustryPack.setupTemplates`(`need` + `after` 锚点保持推荐顺序),`deptTemplates()` 在核心模板上合成;工程 / 制造 / 门店 / 酒店 / 运输各自声明,选项内容与顺序不变 |
| ✅ `common/i18n.ts` | 酒店 / 外贸 | 行业文案(`hotel.roomTypeStore`、`trade.yc*`) | **已解决**:各包 `*.messages.ts` 用 `registerMessages` 注册(124 + 2 条);核心仍在用的 `eng.projectRequired` / `eng.grPlan*` / `eng.batch*` / `mfg.bom*`(BOM 属核心)/ `trade.shipCustomsLocked` 等键留核心字典,`eng.miCurrency` 工程与制造共用也留核心 |
| ✅ `prisma/seed.ts` | 全部行业 | 演示数据与示例人员、行业单据审批流模板、`warehouse_keeper` 的 dataScopes / 字段权限(grants 只能追加权限点) | **已解决(审批流与数据范围)**:`IndustryPack.workflows`(46 条行业单据审批流模板,节点构造器 `core/wf-steps.ts`)、`grantScopes` / `grantFieldPerms`(库管员的领料 / 生产单据数据范围与字段权限,`pack-roles` 启动同步只补不覆盖);**演示数据(公司 / 人员 / 门店 / 项目等)暂留**,seed.ts 集中处标 `ponytail:`,升级路径 = pack `seed` 钩子 |
| ✅ `iam/perm-recommend.ts` | 工程 | 「市场 / 客服」规则候选角色含 `eng_staff`(两行业共用一条规则) | **已解决**:`PackRule.key` + `fallbackFor`,核心「市场 / 客服」规则只留 `trade_staff`,工程包规则 `fallbackFor: 'marketing'` 把 `eng_staff` 接在候选末尾,推荐结果与提示不变 |
| ✅ `web: utils/bizModules.ts`、`i18n/packs/bizmod.ts` | 工程 / 外贸 / 制造 / 门店 / 运输 | 模块分组的类型联合、名称与排序 | **已解决**:`BizModule.group` 为字符串,行业分组由目录生成(`industryGroups`),分组名词条 `bizmod.group_<key>` 随行业包 `i18n.ts`(未用 `moduleGroups` 字段:服务端目录已带 group) |
| ✅ `web: utils/masterdata.ts`、`biz/BizField.tsx` | 酒店 | 前端基础资料缓存与单据字段按 `roomType` 取数 | **已解决**:`registerRefKinds` + 通用实体注册表(第 1 批) |
| ✅ `web: biz/BizFormPage.tsx` | 工程 | 入库单批次去向接口 `/eng/goods-receipts/:id/batches` 仍由工程提供 | **已解决**:批次去向接口挪到核心 `GET /trade/goods-receipts/:id/batches`;销售日结收款编辑器走 `FrontPack.fieldRenderers`(`daily_settlement.payments`,门店包)。日结单选商品预填零售价改走 `FrontPack.linePrices`(`daily_settlement`,零售包注册),BizFormPage 不再认任何单据类型 |
| ✅ `web: finance/VoucherPage.tsx`、`i18n/packs/trade.ts` | 全部行业 | 凭证来源单据下拉、单据名词条写死各行业单据 | **已解决**:来源单据下拉取服务端 `voucher-source-types`(随记账规则注册),写死兜底列表只留核心单据;单据名词条 `doctype.*` 按行业拆进各包 `i18n.ts` |
| ✅ `web: i18n/packs/*.ts` | 全部行业 | 行业语言包在统一目录自动合并,没有跟着搬进行业目录 | **已解决**:行业语言包放 `modules/<包>/i18n.ts`,`i18n/index.ts` 同时 glob 两处并按命名空间深度合并(`i18n/merge.ts`,ai:check 同步);混合文件 nav / doctype / bizmod 按键拆分,界面词条字典前后逐字相等 |

## 4. 设计

### 4.1 服务端行业包清单

每个行业目录一个 `xx.pack.ts`,模块加载时 `registerPack(...)`(与记账规则同一套路)。核心新增 `core/packs.ts`:接口 + 注册表 + 校验。

```ts
// apps/server/src/modules/logistics/logistics.pack.ts(示意)
registerPack({
  key: 'logistics',
  modules: [
    { key: 'logistics', nameZh: '运输车队', nameEn: 'Fleet', requires: [], descZh: '运单、派车、回单、出车费用、维保' },
  ],
  industry: { key: 'logistics', nameZh: '运输', nameEn: 'Logistics', modules: ['logistics', 'payroll'], sort: 70 },
  deptFunctions: [{ key: 'fleet', nameZh: '车队 / 运输', keywords: ['车队', '运输', '调度'] }],
  duties: [{ key: 'dispatcher', nameZh: '调度', scope: ['fleet'] }, { key: 'driver', nameZh: '司机', scope: ['fleet'] }],
  roles: [
    { code: 'fleet_staff', nameZh: '车队调度', permissions: ['logistics:*'], functions: ['fleet'], recommendFor: ['dispatcher'] },
    { code: 'fleet_driver', nameZh: '司机', permissions: ['logistics:trip:view'], functions: ['fleet'], recommendFor: ['driver'] },
    { code: 'fleet_settings', nameZh: '运输设置', permissions: ['logistics:settings'], functions: ['fleet'], settingsPack: true },
  ],
  metrics: [],   // 数据中心指标来源(工程把「产值 = 业主计量」放这里)
});
```

核心改为**读注册表**,自身只保留核心部分:
- `biz-modules.ts`:常开模块 + 通用模块(scm、market、payroll、dorm、sales)写在核心;行业模块、行业预设从 packs 汇总;`group` 改为字符串(取自 pack)。
- `perm-recommend.ts`:核心职能(管理层、财务、人事行政、采购、仓储、销售、市场、信息技术、**商法合规**)+ packs 的职能 / 职责 / 角色归属。
- **内置角色同步**:启动时按 packs 声明 upsert 内置角色——角色不存在就建;已存在只**补**缺的权限,不删管理员加的、也不覆盖管理员改的名称。取代「每加一个行业角色写一条迁移」。
- 数据中心:`registerMetricSource`,工程产值等从 analytics 里搬回工程包。
- 启动校验(失败即启动报错,开发期就暴露):模块 key 不重复;requires 指向存在的模块;角色权限点都已由 registerModule 声明;记账规则 / 单据的 module 标记指向存在的模块。

### 4.2 前端行业包清单

每个行业前端目录一个 `pack.tsx`,用 `import.meta.glob('./*/pack.tsx', { eager: true })` 自动收集(与语言包同一做法),`index.tsx` / `nav.tsx` 不再手工列行业:

```tsx
// apps/web/src/modules/logistics/pack.tsx(示意)
export default {
  key: 'logistics',
  frontModule: { code: 'logistics', routes: [...], docRoutes: {...} },
  boards: [{ area: 'industry', sort: 70, board: board('biz-logistics', 'nav.logistics', <CarOutlined />, [...], 'logistics', [...settings]) }],
  docKeywords: { trip: ['派车', '安排车辆'], trip_expense: ['油费', '过路费'] },
} satisfies FrontPack;
```

- `nav.tsx` 只写核心板块(综合 / 财务 / 合同商法 / 市场运营 / 供应链 / **销售**),在「行业」分区按 sort 拼入各包的 boards;录入 / 设置空间照旧由 settings 声明自动生成。
- `DOC_KEYWORDS` 拆成核心部分 + 各包 `docKeywords`。
- `pnpm nav:check`、`pnpm ai:check` 照常工作(读的是拼好的 NAV)。

### 4.3 数据库

Prisma 6 支持多文件 schema:`prisma/schema/core.prisma` + `prisma/schema/logistics.prisma`…;仍是一个数据库、一条迁移历史(迁移文件照旧放 `prisma/migrations`)。行业表放行业文件,引用核心表(Org、User、Project、Partner、Item…)正常建关系。限制见决策 C。

### 4.4 关闭行业的行为

| 场景 | 行为 | 现状 |
|---|---|---|
| 菜单 / 工作台应用 | 隐藏 | ✅ |
| 新建 / 提交 / 下推 | 拒绝 | ✅(`assertModule`) |
| 历史单据查看、在途审批、凭证 | 照常 | ✅ |
| 定时任务(如运输证照到期提醒) | 只对开通该模块的公司执行 | ⚠️ 待逐个核对,未开通的公司不该收到提醒 |
| 关闭前提示 | 有审批中单据时提示「还有 N 张在途,可继续审完」 | ⚠️ 新增 |

### 4.5 自动检查(守边界)

新增 `pnpm pack:check`,三项:
1. 核心不 import 行业:ARCHITECTURE §22 的 grep 固化成脚本。
2. **删目录演练**:临时把某行业的 `pack` 注册与目录排除出编译,核心 `tsc` 必须通过(证明真的没缠)。
3. 清单一致性:前端 pack 的 boards 引用的模块 key = 服务端 pack 声明的模块;行业间依赖都在 requires 里声明。

## 5. 实施步骤(定稿后)

| 步 | 内容 | 验收 | 估计 |
|---|---|---|---|
| ① 框架 ✅ | `core/packs.ts`(接口、注册表、启动校验、内置角色同步);biz-modules / perm-recommend 改读注册表,7 个行业的数据**原地**暂留一份兼容 | 现有全量测试不变;nav:check 通过 | 半天 |
| ② 运输试点 ✅ | 服务端 pack、前端 pack、`logistics.prisma`、角色从 seed 迁到 pack、证照提醒按模块过滤 | logistics-test、module-settings-test、perm-recommend-test、nav:check、删目录演练通过 | 1 天 |
| ③ 推广 ✅ | 其余 7 个行业照运输模板搬(机械活,交子代理);工程产值指标迁回工程包;「销售」板块从「国际贸易」拆回核心(已完成,外贸成 `trade_intl` 包) | 全量回归 + pack:check | 1–2 天 |
| ④ 收尾 ✅ | pack:check 进 README;ARCHITECTURE 定稿(§23);「新增行业开发指南」(照着做一个新行业的步骤清单) | 文档 | 半天 |

## 6. 需要你定的决策

| # | 问题 | 选项 | 建议 |
|---|---|---|---|
| A | 路线 | 开关式 / 安装式 | **开关式**(§1) |
| B | 关闭行业时还有审批中的单据 | ① 不让关;② 允许关,在途单据可审完 | **②**(现行为),关前提示数量 |
| C | 数据库拆文件后,Prisma 要求核心表里也写上指向行业表的「反向关系字段」(如组织表上的 `vehicles Vehicle[]`),否则校验不过 | ① 接受:核心 schema 留这些声明行(只是声明,不影响代码边界,删目录演练只验 TS 代码);② 行业表不对核心表建 Prisma 关系,只存 id + 数据库外键(核心 schema 干净,但行业代码查关联要手写) | **①**,在核心 schema 里把这些行集中、标注「行业反向关系」 |
| D | 内置行业角色 | ① 继续写迁移;② 启动时按清单同步(只补不删) | **②** |
| E | 「销售」(合同 / 发货 / 退货)归属 | 留在「国际贸易」/ 拆成核心「销售」板块 | **拆回核心**,国际贸易只留佣金、出口退税 |
| F | 法务部门职能 | 加 `legal`(商法合规)到核心职能 | **加**(docs/DEPARTMENTS.md 第四节) |
| G | 部门职能单选 / 多选 | 保持单选 / 改多选(小公司合并部门) | 本期**不改**,单独评估 |
