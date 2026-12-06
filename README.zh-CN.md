# AI-ERP

[English](README.md) | **简体中文**

面向**工程 + 贸易**行业的内部 ERP。分期开发,当前完成 **P0 框架 + P1 底座 + P1+ 通用单据引擎 + P2 贸易业务链**。完整设计见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

- 前端:React 19 + TypeScript + Vite + Ant Design 6 + Tailwind(仅工具类)+ react-i18next
- 后端:NestJS 11 + Prisma 6 + PostgreSQL 16(pgvector 镜像,为 AI 知识库预留)
- 统一返回:`{ code: 0, message, data }`;出错时 `code` = HTTP 状态码,`message` 按请求语言返回中/英文

## 快速开始

```bash
cp .env.example .env          # 已有则跳过;生产务必改 JWT_SECRET
pnpm install
pnpm db:up                    # 启动 PostgreSQL(docker,端口 5433)
pnpm db:migrate               # 建表(执行已有迁移;改表结构时用 pnpm db:migrate:new 生成迁移再执行本命令)
pnpm db:seed                  # 演示数据
pnpm dev                      # 同时启动 server(3100)与 web(5180)
```

打开 http://127.0.0.1:5180 ,演示账号密码统一为 `Demo@123`:

| 账号 | 角色 | 数据范围 | 用来看什么 |
|---|---|---|---|
| `zhangsan` / `chenba` | 员工 + 工程项目人员 | 仅本人;工程单据按本部门及下级共享 | 报销、抄送、附件、沟通;立项、主合同、计量、分包结算录入 |
| `lisi` / `zhaoliu` | 部门经理(lisi 另有「工程项目人员」角色) | 本部门及下级 | 审批、分析看板(只含本部门)、项目看板;赵六兼贸易业务员 |
| `sunjiu` | 员工 + 贸易业务员 | 仅本人 | 销售合同 → 采购 → 入库 → 发货 → 收付款全流程 |
| `zhengshiyi` | 库管员 | 本部门 | 出入库与库存;**看不到价格金额(字段权限示例)** |
| `wangwu` / `qianqi` | 财务人员(两人互审,不自审) | 本公司(报销单:全部) | 财务审核、主数据与知识库维护 |
| `zhoushi` | 公司领导 | 全部 | 全公司分析看板 |
| `sysadmin` | 系统管理员(三员) | — | 组织、用户、主题、AI、备份维护、基础数据 |
| `secadmin` | 安全管理员(三员) | — | 定义角色、分配角色 |
| `auditor` | 审计管理员(三员) | — | 只读审计日志 |
| `admin` | 超级管理员 | 全部 | 演示用,生产环境应停用 |

测试脚本:

```bash
bash scripts/smoke-test.sh            # 端到端:建单 → 提交 → 两级审批
python3 scripts/permission-test.py    # 权限回归:三员分立、数据范围、越权、@授权、锁定、改密、员工收款账户可见范围等 36 项
python3 scripts/trade-test.py         # 贸易全链路:条件审批、下推、库存、超量/超额拦截、字段权限、转办、导出、移动加权平均成本 34 项(每次运行新增一组演示单据)
python3 scripts/eng-test.py          # 工程全链路:立项、BOQ、计量质保金、超量拦截、收付款、上溯审批、项目看板、变更签证 35 项
python3 scripts/finance-test.py      # 财务:借款核销、凭证规则、项目帐套拆分、推送重推、关账顺延、余额表归集、自动编码、日期汇率、报销直接选会计科目 69 项
python3 scripts/cashier-test.py      # 出纳:资金账户、收款账户过账、流水导入(GBK/表头识别/去重)、自动与手工勾兑、流水生成凭证、余额调节表 34 项
python3 scripts/arap-test.py         # 往来:账龄(先进先出虚拟冲抵)、自动核销(同合同优先)、手工部分核销与拦截、反审核解除、导出 24 项
python3 scripts/asset-test.py        # 固定资产:卡片入账、年限平均法(残值 / 期初资产 / 尾差)、计提折旧(合同成本、幂等)、处置、权限 22 项
python3 scripts/cashflow-test.py     # 现金流量表:各项目归类、退款冲减、划转不计入、本期 / 本年累计、现金核对、明细、自定义对照 19 项
python3 scripts/tax-test.py          # 税务:税码、凭证带税码、增值税 / VAT 申报与结转(含留抵)、WHT 代扣 / 缴纳 / 被扣缴、收款单预提税过账、红冲冲减 27 项
python3 scripts/mfg-test.py          # 制造:BOM、工单按 BOM 展开、缺料分析生成采购申请、生产领料限额、超领 / 退料、多级 BOM、委外加工、报工与成本分摊、完工入库按剩余在制品结转、凭证 100 项
python3 scripts/store-test.py        # 门店运营底座:门店 / 渠道 / 会员、储值、销售日结(扣库存 / 按配方 / 会员消费)、门店日报、凭证 35 项
python3 scripts/retail-test.py       # 零售:调价 / 价格表、促销、门店上下限、要货 → 调拨、日结取价与让利、商品毛利 35 项
python3 scripts/hotel-test.py        # 酒店与员工公寓:房型、夜审日报(出租率 / ADR / RevPAR、与日结房费核对)、经营指标;宿舍入住(床位 / 住满 / 重复入住)、退宿押金、床位看板、月度住宿费 36 项
python3 scripts/catering-test.py     # 餐饮:配方、中央厨房加工(同单用前行半成品)、配送、日结按配方扣料、盘点差异、厨房领用、团餐餐标与结算、凭证、菜品成本卡与菜单分析、食材成本率 41 项
python3 scripts/logistics-test.py    # 运输:车辆 / 证照 / 运价、运单 → 派车 → 回单、出车费用(冲借支)、维修保养、凭证、单车单趟利润、车队看板、到期提醒 76 项
python3 scripts/custom-field-test.py # 自定义字段:权限、布局(区块 / 排在其后 / 宽度)、必填与类型校验、详情 / 列表取值、留痕、检索、导出、审批条件、停用 26 项
python3 scripts/kb-retrieval-test.py # AI 助手知识库检索:73 道各板块口语提问 → 喂给模型的手册段落是否对(改检索打分 / 换嵌入模型 / 改手册后跑)
pnpm ai:check --api http://127.0.0.1:3100/api  # AI 助手链接候选:同一题库 → 候选里有没有正确的菜单(改 nav.tsx 同义词后跑;不加 --api 只测字面匹配)
pnpm pack:check [--drill [包名]]   # 行业包边界自检:核心不引用行业目录、前后端清单一致;加 --drill 逐个删行业目录演练核心 tsc(可指定包名,每包约 1 分钟;改行业包 / 核心扩展点后跑)
```

## 备份与恢复

- 自动:服务内置每日 `BACKUP_DAILY_AT`(默认 02:00)备份,保留 `BACKUP_KEEP_DAYS` 天
- 手动:「系统管理 → 数据维护台 → 立即备份」,或命令行 `bash scripts/backup.sh`
- 恢复:「数据维护台」备份列表里点「还原」(仅超级管理员,重输密码 + 输入 RESTORE;执行前自动备份现状、失败自动退回);或命令行 `bash scripts/restore.sh backups/db-xxx.dump [backups/files-xxx.tar.gz]`(建议先停 server)
- 清空到出厂:「数据维护台 → 危险操作」,或 `bash scripts/factory-reset.sh`(删全部业务数据后重新初始化,附件文件不删)
- 忘记密码 / 账号被锁:有其他管理员时在「用户管理 → 重置密码 / 解锁」;谁都登不进去时在服务器执行 `node scripts/reset-password.mjs [用户名,默认 admin] [临时密码,不填随机]`,登录后须改密

## 接入 AI 大模型

在 `.env` 填写后重启 server(任意兼容 OpenAI 的接口):

```bash
AI_BASE_URL=https://api.deepseek.com/v1     # 或 http://<ollama主机>:11434/v1
AI_MODEL=deepseek-chat                      # 或 qwen3.8:27b
AI_API_KEY=sk-xxx                           # Ollama 随便填
AI_EXTRA_BODY={"reasoning_effort":"none"}   # 可选:厂商特有参数,如关思考
```

管理员也可在「系统管理 → AI 配置」覆盖地址与模型(Key 只放环境变量,不入库、不回传前端)。

知识库向量检索另配嵌入模型(可选,不配则用关键词检索):`EMBED_BASE_URL`、`EMBED_MODEL`(如 Ollama 的 `bge-m3`),配置后在数据维护台点「重建知识库索引」。

AI 的权限边界:AI 只能读到当前用户有权看到的数据——审批助手先校验单据查看权,知识库按可见范围过滤,分析解读只接收按数据权限汇总后的数字。

## 目录结构

```
apps/server/src
  common/        统一返回、异常、i18n 文案、JWT+功能权限守卫、Prisma
  core/          扩展核心:模块/单据注册表、数据权限、单据访问判断、领域事件+Webhook、编号、审计
  modules/
    auth/        登录(锁定)、当前用户、修改密码
    iam/         组织、用户、角色(功能+数据权限)、审计日志
    system/      主题与品牌、Webhook 配置
    maintenance/ 数据维护台、定时备份、重建索引
    collab/      消息中心、单据沟通(@)、附件、单据关联
    search/      全局检索(按数据权限过滤)
    masterdata/  主数据(entities.ts 配置驱动)+ 贸易/工程规划应用
    workflow/    通用审批流引擎 + 流程中心(含抄送待阅)
    workbench/   工作台
    expense/     通用报销单(单据范式样板)
    kb/          知识库(RAG)+ 帮助中心
    analytics/   数据分析看板 + AI 解读
    ai/          大模型调用层(llm.service)+ 智能填单/审批助手/翻译/全局助手
apps/web/src
  theme/         主题系统(antd token + CSS 变量,一处配置全局生效)
  i18n/          中英文语言包:zh-CN/en-US 为公共词条,packs/*.ts 为各模块词条(自动合并)
  layout/        主框架、多页签、AI 助手
  modules/       前端模块注册表 + 各业务页面
docs/ARCHITECTURE.md   设计总纲、权限体系、协同、检索备份、AI、知识库、分期路线
docs/manual/           系统使用说明(中英文),启动时自动导入知识库,帮助中心可浏览与问答
```

## 贸易业务链(通用单据引擎驱动)

```
销售合同 ─下推→ 采购订单 ─下推→ 入库单(库存 +,订单已入库 +)
   │                └─下推→ 付款单(订单已付 +)
   ├─下推→ 发货单 / 报关(校验库存 → 库存 −,合同已发货 +)
   └─下推→ 收款单(合同已收 +)
```

- 下推:上游审批完成后,「下推」打开预填好的新单据,补全后保存,自动建立上下游关联(单据页「关联单据」可联查)
- 审批:条件节点(如采购超 50 万自动加总经理)、或签/会签、转办;「系统管理 → 审批流程配置」可视化调整
- 过账在审批事务内完成,库存不足、超合同数量、超未收金额都会拦截并整单回滚
- 库存按「物料 + 仓库」移动加权平均计价(`modules/trade/stock-cost.ts`),发货凭证同时结转成本;库管员看不到单价金额
- 打印:单据页「打印」生成 A4 版式(抬头、明细、金额大写、审批记录、签字栏)

## 工程项目链

```
项目立项 ─审批通过→ 项目档案
投标报价 ─下推「中标转主合同」→ 主合同(BOQ) ─下推→ 业主计量单(回写累计已计量) ─下推→ 收款单
                                     └下推→ 变更签证单(回写清单量/新增清单项/合同额)
分包合同(BOQ) ─下推→ 对下结算单(回写累计已结算) ─下推→ 付款单
```

- 计量/结算按合同质保金比例自动算扣质保金与净额;本期 + 累计超合同工程量会拦截
- 部门负责人自己发起时,审批节点自动上溯到上级部门负责人;财务节点排除发起人本人
- 「工程项目人员」角色在工程单据上按本部门及下级共享
- 项目看板:每个项目的合同额、产值、收款、对下结算、采购、报销、成本、毛利及月度趋势
- 使用说明见 `docs/manual/zh-CN/13-engineering.md`

## 财务协同与对接

- 借款单、差旅费报销单(借款核销:不超余额、不超报销额,审批通过回写「已核销」)
- 会计科目(仅财务维护)、帐套(公司帐套 HQ;项目立项勾选「独立核算」自动开项目帐套,编码 = PJ 码)
- 凭证自动生成:报销、差旅、借款、采购入库、销售发货、收款、付款、业主计量、对下结算审批通过后生成待审核凭证;明细跨帐套自动拆成多张,每张平衡;规则与收入确认时点可在财务设置调整
- 凭证管理:审核(借贷平衡/末级科目/辅助核算校验)、反审核、作废、重新生成、批量审核与推送、导出 Excel、补生成历史凭证
- 科目余额表(含下级项目帐套 = 公司总账口径,内部往来自动抵消)、关账顺延
- 对接:导出 Excel + 标记已推送 / Webhook(HMAC-SHA256 签名,返回外部凭证号,失败可重推)/ 金蝶·用友·SAP 接口预留;主数据对照与初始化数据导出
- 多币种:单据按**单据日期**取「基础数据 → 日期汇率」(生效日 ≤ 单据日期的最近一条,查不到用币种默认汇率),取数入口 `core/fx.ts`
- 原则:数据只录一次,ERP 生成的凭证不要在财务系统重复手工记账
- 使用说明见 `docs/manual/zh-CN/14-finance.md`

## 编码体系

- 项目 `PJ20260001`(立项审批通过生成)统御合同 `CT20260001`(主合同/分包/销售合同/采购订单审批通过生成);所有合同必须选择已立项的 PJ,贸易按「贸易项目」立项
- 往来单位 `BP`、物料 `MT`、仓库 `WH001`:新建时编码留空自动生成
- 业务单据:前缀 + 年月日 + 4 位流水(BX 报销、CL 差旅、JK 借款、SC、PO、GR、DN、RC、PY 等);凭证号 `记-帐套-YYYYMM-流水`
- 「系统管理 → 编码规则」可改前缀、日期段、流水位数,只影响之后生成的编码
- 「工程项目 → 项目全景」按 PJ → CT → 后续单据树形展示;全局搜索支持 PJ / CT 码

## 新增一种业务单据(通用单据引擎,推荐)

1. `schema.prisma` 建表头 + 明细两张表(表头含 docNo/docDate/status/deptId/ownerId/createdById/wfInstanceId/currency/rate/totalAmount/baseAmount/remark)→ `pnpm db:migrate:new` + `pnpm db:migrate`
2. 写一份 `DocDef`(参考 `apps/server/src/modules/trade/trade.defs.ts`):字段、明细列、校验、过账钩子 `onApproved`、下推 `pushTo`、执行进度 `progress`
3. 在模块 `onModuleInit` 里 `engine.register(def)`,并在 `registerModule` 声明 `xxx:view` / `xxx:create` 权限点
4. 种子或「审批流程配置」页里配好审批流;前端在 `modules/index.tsx` 的菜单里加一行 `/biz/<code>`,**无需写页面**

列表、表单、明细、审批、下推、关联、附件、沟通、检索、导出、打印、字段权限、数据权限自动具备。

## 新增一个手写模块(特殊交互的单据,以报销单为例)

1. **数据**:`apps/server/prisma/schema.prisma` 加表 → `pnpm db:migrate`
2. **后端**:`modules/purchase/purchase.module.ts`,在 `onModuleInit` 里
   - `registry.registerModule({...})` 声明工作台应用、权限点
   - `registry.registerDocType({ code: 'purchase_order', prefix: 'PO', route, canViewByScope, indexDoc, listIds, onWorkflowFinished, describeForAi })`
   - 列表查询套数据权限:`dataScope.where(await dataScope.resolve(user, 'purchase_order'), user, { ownerFields, deptField })`
   - 在模块 `permissions` 里声明权限点(如 `trade:po:view`),接口加 `@RequirePerm()`
   - 在 `app.module.ts` 的 imports 加上该模块
3. **审批流**:`WfDefinition` 插一条 `docType = purchase_order` 的流程
4. **前端**:`apps/web/src/modules/purchase/` 写页面(照 `expense/ExpenseFormPage.tsx` 的结构),在 `modules/index.tsx` 加一个 `FrontModule`
5. **文案**:`i18n/zh-CN.ts` 与 `en-US.ts` 各加一组词条

审批流、待办、抄送待阅、消息、附件、沟通、关联单据、全局检索、角色权限树、工作台、AI 审批助手、Webhook 事件会自动接上。

## 开源协议 / License

本项目以 [GNU AGPL-3.0](LICENSE) 协议开源。

Licensed under the [GNU Affero General Public License v3.0](LICENSE).
