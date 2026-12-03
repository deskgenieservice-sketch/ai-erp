# AI-ERP 架构与分期方案(v2)

> v1:P0 框架与风格样板(已确认风格)。v2:按 ERP 本质梳理全局设计,确定 P1 范围,权限体系单独成章。

## 0. 设计总纲:ERP 的六个本质

| 本质 | 含义 | 本系统落点 |
|---|---|---|
| ① 功能完善 | 业务链条闭环,不留"线下补一步" | 单据引擎 + 审批流 + 主数据 + 附件 + 打印,逐域铺开(贸易 P2 / 工程 P3 / 财务 P4) |
| ② 部门协调 | 一张单据牵动多个部门 | 审批流(按部门负责人/角色流转)、抄送待阅、单据内沟通(@提及)、消息中心 |
| ③ 数据传递 | 上游单据数据自动带到下游,可上查下查 | 单据关联(DocLink)+「联查」,下推生成(P2 起:采购申请→采购订单→入库→付款) |
| ④ 关系型数据 | 一处维护、处处引用、强约束 | PostgreSQL + 外键/唯一约束;主数据统一维护(往来单位、物料、项目、币种、科目);服务端重算金额 |
| ⑤ 检索·备份·维护 | 找得到、丢不了、可运维 | 全局检索(按数据权限过滤)、定时备份 + 一键备份 + 恢复脚本、审计日志、索引重建、数据维护台 |
| ⑥ AI 辅助 + 知识沉淀 | AI 做"副驾驶",知识可复用 | 知识库(RAG,含系统使用说明/制度/规范)、智能填单、审批助手、分析解读、全局助手带知识库 |

## 1. 权限体系(重点)

### 1.1 四层模型

```
           ┌─────────────── 谁(主体)───────────────┐
 用户 User ─┬─ 主部门 Org(公司→部门树,含负责人)
           └─ 角色 Role(可多个)
                 │
     ┌───────────┼──────────────────────┬────────────────────┐
 ① 功能权限      ② 数据权限                ③ 流程权限            ④ 字段权限(P2)
 能进哪个菜单、   能看到哪些人的数据         审批人/抄送人对        敏感字段可见/可编辑
 点哪个按钮、     (本人/本部门/本部门及下级/  "流经的单据"自动       (如银行账号、成本价)
 调哪个接口       本公司/全部/指定部门)       获得查看权
```

| 层 | 粒度 | 存储 | 后端强制 | 前端呈现 |
|---|---|---|---|---|
| 功能权限 | 权限点 `模块:资源:动作`,支持通配 `expense:*`、`*` | `Role.permissions[]` | `@RequirePerm()` 守卫,每个接口声明 | 菜单/路由/按钮按 `can()` 显隐 |
| 数据权限 | 每角色一个默认范围 + 按资源覆盖 | `Role.dataScope` / `dataScopes{}` / `customDeptIds[]` | `DataScopeService.where()` 拼进所有列表、检索、统计、AI 查询 | 列表只出现有权数据 |
| 流程权限 | 单据级 | 审批任务/抄送记录 | 单据 `canView` 钩子:本人 ∪ 数据范围 ∪ 流程参与人 | 待办/待阅可直接打开 |
| 字段权限 | 字段级 | `Role.fieldPerms{}`(P2) | 序列化时脱敏 | 隐藏/只读 |

**多角色合并规则**:功能权限取并集;数据范围取**最宽**;本人数据永远可见。

### 1.2 数据范围定义

| 范围 | 含义 | 典型角色 |
|---|---|---|
| `self` | 本人创建或作为申请人的数据 | 普通员工 |
| `dept` | 本人主部门的数据 | 部门内勤 |
| `deptTree` | 本部门及所有下级部门 | 部门经理 |
| `company` | 本公司(所属公司节点下全部部门) | 分公司领导、财务 |
| `all` | 全部 | 总部财务、集团领导 |
| `custom` | 指定若干部门(含下级) | 跨部门的项目管理员 |

### 1.3 三员分立(等保要求,国企/海外分公司常见)

| 角色 | 能做 | 不能做 |
|---|---|---|
| 系统管理员 sysadmin | 组织、用户、基础数据、主题、AI、备份维护 | 给人分配角色、看审计日志、看业务数据 |
| 安全管理员 secadmin | 定义角色、给用户分配角色 | 改组织用户、看审计 |
| 审计管理员 auditor | 查看审计日志 | 任何修改 |

演示环境保留一个 `admin` 超级管理员(`*`)便于体验;生产应停用 `admin`,改用三员账号。

### 1.4 账号安全

- 密码 bcrypt;策略:≥8 位,含字母和数字;管理员重置后首次登录强制改密
- 连续 5 次登录失败锁定 15 分钟;管理员可手动解锁
- 改密/停用/重置 → `tokenVersion+1`,旧令牌立即失效
- 所有写操作进审计日志(谁、何时、对什么、改了什么)

### 1.5 权限点清单(由各模块在注册表声明,角色管理界面自动生成树)

| 模块 | 权限点 |
|---|---|
| 财务报账 | `expense:claim:view` 进入报销单、`expense:claim:create` 新建 |
| 基础数据 | `masterdata:view` 查看、`masterdata:manage` 维护 |
| 知识库 | `kb:view` 查阅与问答、`kb:manage` 维护文档 |
| 数据分析 | `analytics:view` 查看分析看板 |
| 系统 | `system:org:manage` 组织、`system:user:manage` 用户、`system:role:manage` 角色定义、`system:role:assign` 分配角色、`system:theme` 主题、`system:ai` AI 配置、`system:integration` Webhook、`system:maintenance` 备份维护、`system:audit` 审计日志 |

工作台、流程中心、消息中心、全局检索、帮助中心:所有登录用户可用(内容按数据权限过滤)。

## 2. 部门协调与数据传递

| 机制 | 说明 |
|---|---|
| 审批流 | 节点按「部门负责人 / 角色 / 指定人」解析;发起时冻结流程快照 |
| 抄送待阅 | 提交时可选抄送人;流程结束知会;流程中心「我的待阅」 |
| 单据沟通 | 每张单据有「沟通记录」,支持 @同事,被 @ 的人收到消息并获得查看权 |
| 消息中心 | 待办到达、审批结果、抄送、@提及、系统通知;顶栏铃铛实时角标 |
| 附件 | 通用附件(单据/知识库共用),权限跟随单据 |
| 单据关联 | `DocLink(from → to, relation)`;单据页「关联单据」上查下查;P2 起下推生成 |

## 3. 检索、备份与维护

| 能力 | 实现 |
|---|---|
| 全局检索 | `SearchIndex` 统一索引(单据号、标题、正文、金额、状态),pg_trgm 模糊匹配,结果按数据权限过滤;同时搜应用、知识库 |
| 定时备份 | 服务内置每日定时(默认 02:00)+ `scripts/backup.sh`(pg_dump 自定义格式 + 附件目录打包),保留 14 天 |
| 一键备份 | 维护台按钮,记审计 |
| 恢复 / 清空到出厂(2026-12-02,用户定:放进网页) | 维护台备份列表「还原」、底部「危险操作 → 清空到出厂」;`RestoreService`(maintenance.module.ts):**仅超级管理员**(`*`)+ 重输本人密码 + 确认词 `RESTORE` / `RESET` → 先跑 backup.sh 备份现状 → 全局闸门 `common/maintenance-gate.ts`(AuthGuard 对所有请求含登录返回 503)→ 执行脚本 → 失败用那份自动备份回滚(回滚也失败报出手动命令)→ 重建 Prisma 连接池、清组织 / 自定义字段缓存、重建检索索引、缺使用说明时后台补导 → 前端清令牌回登录页。清空到出厂的 admin 初始密码 = 执行人刚输入的密码(首次登录须改)。命令行等效 `scripts/restore.sh <db> [files]`、`scripts/factory-reset.sh`(无 `RESTORE_YES` / `RESET_YES` 时交互确认)。还原 = 删 public schema 重建 → `pg_restore --single-transaction` → `prisma migrate deploy`(旧版本备份补到当前表结构);附件包只增不删;出厂 = 删 schema → 迁移 → `seed --prod`,附件文件不删(成孤立附件)。**目标库以 `DATABASE_URL` 为准**(`scripts/lib-db.sh`:容器端口与 URL 一致才走 `docker exec`,库名取 URL 的;原来容器模式固定用容器默认库,同容器另一个库的备份会落到主库)。回归 `scripts/group-restore-test.mjs`(`.tmp/group-restore-run.sh` 起临时库)。ponytail:闸门是单进程内存标志,多实例要换数据库锁;定时任务不受闸门约束,还原那一两分钟跑到会报错一次 |
| 数据维护台 | 库大小、各表行数、附件占用、备份列表、重建检索索引/知识库向量 |
| 基础数据维护 | 通用主数据引擎:币种汇率、会计科目(可报销的即费用科目)、项目、往来单位(客户/供应商/分包商)、物料(含 HS 编码);双语字段可 AI 一键翻译 |

## 4. AI 在系统中的作用

| 场景 | 能力 | 期次 |
|---|---|---|
| 录入 | 智能填单(文字→明细)✅;发票识别(图片走多模态、PDF 抽文字层)✅ | P0 / P4 |
| 审批 | 系统核对(`DocDef.reviewFacts`,代码按数据算红 / 黄 / 绿,审批面板直接显示,不依赖模型)✅;审批助手:系统核对 + 附件 + 前序意见 + 制度 → 摘要 + 风险 + 建议,核对结论以系统为准 ✅ | P0 / 2026-11 |
| 问答 | 全局助手自动检索知识库作答并给出处;帮助中心问答。检索 = bge-m3 向量 + 关键词(Intl.Segmenter 分词 + IDF)混合,每篇最多 2 段、取 6 段,门槛由口语题库 `scripts/fixtures/ai-questions.json` 标定(`kb-retrieval-test.py`);嵌入不可用退回纯关键词;无资料时提示词禁止模型自补制度。站内链接候选 = 提问里的菜单名 / 同义词(nav.tsx `DOC_KEYWORDS`)+ 语义检索段落里写到的菜单(`/ai/related` → `navCandidatesFor`,`pnpm ai:check`) ✅ | **P1** / 2026-11 |
| 分析 | 分析看板「AI 解读」:趋势、异常、建议 | **P1** |
| 维护 | 主数据中英互译;重复报销拦截(按发票号)✅ | P1 / P4 |
| 查数 | 自然语言 → 查询描述 JSON(模型不写 SQL)→ 白名单编译的参数化 SQL,只读事务 + 5 秒超时,套用数据范围与字段权限 ✅ | P2 |
| 合同 | 工程/贸易合同条款审查 | P3 |

**调用记录与备用模型**:每次模型调用写 `AiCallLog`(用途 kind、单据、耗时、成败、primary / fallback,不存内容),用户采纳 AI 结果记 `review.adopt` / `fill.adopt`,AI 配置页显示近 30 天统计;用途由入口 `withAiTag` / `setAiTag` 标注。主模型失败自动切备用(`settings.ai.fallback`),流式只在未输出前切换。

**AI 的权限边界**:AI 只能读到当前用户有权看到的数据(检索、知识库、分析均先过权限再给模型);AI 只做建议与预填,落库必须用户确认 + 服务端校验。

## 5. 知识库

- 文档分类:系统使用说明 / 规章制度 / 技术规范 / 常见问题
- 可见范围:全员 / 指定角色 / 指定部门(与权限体系打通)
- 检索:pgvector 向量检索(bge-m3 等嵌入模型)+ 关键词兜底;未配置嵌入模型也能用
- 系统使用说明本身就是知识库文档 → 帮助中心浏览 + AI 问答"怎么提交报销单"

## 6. 分期路线

| 期 | 范围 |
|---|---|
| **P0 ✅** | 框架与风格:登录、主题定制、中英切换、工作台、流程中心、通用报销单全流程、AI 接入层 |
| **P1 底座 ✅** | 权限体系(组织/用户/角色/数据权限/三员/账号安全/审计);协同(消息中心、抄送待阅、单据沟通、附件、单据关联);全局检索;备份与维护台;基础数据维护;知识库 + 帮助中心 + 使用说明;数据分析看板 + AI 解读 |
| P1+ ✅ | 通用单据引擎、审批流(条件/会签/转办/加签/超时提醒/批量改派/配置页)、打印模板(按单据类型配置版式)✅、字段权限、Excel 导入导出;行政人事法务申请(用印 / 办公用品 / 固定资产 / 请假 / 出国 / 用工 / 合同审批 / 授权委托)✅ |
| P2 贸易 ✅(主链) | 销售报价 → 销售合同 → 询价比价 → 采购 → 入库 → 发货/报关 → 收付款,库存台账;日期汇率表 ✅、出库成本移动加权平均 ✅、销售报价单 ✅、采购询价比价 ✅、采购申请 ✅、自然语言查数 ✅ |
| P3 工程 ✅(主链) | 立项 → 投标 → 主合同(BOQ)→ 业主计量 → 收款;分包合同 → 对下结算 → 付款;项目看板;变更签证(主合同 / 分包)✅、项目成员数据权限 ✅、工程领料 ✅、进度计划与填报 ✅、材料需用计划(限额领料)/ 退料 ✅、进度甘特图 ✅、施工日志 / 质量检查 / 安全检查(整改 → 复查,重大隐患经总经理)✅ |
| P4 财务协同 ✅(主体) | 差旅报销、借款核销、会计科目、帐套(公司 + 项目)、凭证自动生成 / 审核 / 推送、科目余额表与归集、编码体系 PJ/CT/BP;凭证红冲 ✅、业务支付申请 / 保证金 ✅、发票识别与重复报销拦截 ✅、金蝶 / 用友 / SAP 连接器 ✅(按官方接口实现,上线前须用对方测试帐套联调)、期末调汇(外币折算)✅ |
| P5 自建总账 ✅ | 不依赖外部财务软件:期初余额、手工凭证(制单与审核分离)、科目汇总 / 明细账 / 辅助余额表、结转损益(年末转未分配利润)、按序结账与反结账、资产负债表与利润表(企业会计准则)、报送包 JSON(预留向上级 / 集团报送);出纳(资金账户、资金日报、日记账、银行流水导入、自动 / 手工勾兑、流水生成凭证、余额调节表)、往来核销(自动先进先出 / 同合同优先、手工部分核销)与账龄分析、固定资产(卡片审批入账、年限平均法折旧按项目分帐套计提、处置)、现金流量表(直接法,按凭证非现金分录归类,科目对照可自定义)、税务台账(税码、凭证带税码与计税依据、增值税 / 尼日利亚 VAT 申报汇总与月末结转、收付款预提税 WHT 与清单)|
| P6 七期改造 ✅ | ① 组织底座:岗位(编制、汇报上级、默认角色随任职自动带出)、审批代理(请假通过自动生成)、印章台账、员工证件到期、入职 / 调岗 / 离职单(开户、到期生效、待办移交)、通讯录;② 流程通用能力:审批 / 经办 / 备案三类节点(审批节点全部通过 = 批复,之后继续经办与备案,备案可退回重办)、处理人支持岗位 / 直属上级 / 发起人 / 指定部门负责人 / 印章保管人、办理阶段结果字段与必传附件、附件分类、单据里程碑 DocEvent、必填暂存与「未完成填报」、统一提醒规则、修改留痕、意见栏 / 流程图 / 签名打印;③ 各单据挂办理阶段(合同签订、出纳付款、业主 / 分包签认、业主批复、签收、质检、用印、出具委托书、行前 / 销差、销假、发放、开标),合同审批单按 OA 版式重做,记账时点与下推门槛在流程配置了对应节点时生效(付款后按实付日期记账、签认后按签认金额确认收入、签订后才能下推),合同台账、往来单位资信与黑名单;④ 文件对比(doc-diff 服务);⑤ AI 辅助填表(所有单据通用)、经办结果识别、凭证草稿、银行流水匹配建议;⑥ 数据中心(里程碑统计、截至某日回放、审批效率、人事、AI 使用、报表订阅);⑦ 内部通信(单聊 / 群聊 / 部门群 / 项目群、单据卡片)与外部通道接口 |

## 7. 扩展接口一览

| 扩展点 | 位置 | 用途 |
|---|---|---|
| `Registry.registerModule` | `server/src/core/registry.ts` | 工作台应用、权限点 |
| `Registry.registerDocType` | 同上 | 编号、业务发起、审批回调、`canView`、`indexDoc`(检索)、`brief`(关联)、`describeForAi` |
| `WorkflowService` | `server/src/modules/workflow` | 任意单据挂审批流 |
| `DataScopeService.where()` | `server/src/core/datascope.ts` | 任意资源套数据权限 |
| `DomainEvents` + Webhook | `server/src/core/events.ts` | 模块解耦 + 对外推送(HMAC 签名,发件箱 + 重试) |
| `NotifyService.send()` | `server/src/modules/collab` | 任意模块发消息 |
| `SearchService.index()` | `server/src/modules/search` | 任意数据进全局检索 |
| `KbService.retrieve()` | `server/src/modules/kb` | 任意 AI 能力接知识库 |
| 主数据实体配置 | `server/src/modules/masterdata/entities.ts` | 新主数据只写配置即可得到增删改查界面 |
| `FrontModule` | `web/src/modules/index.tsx` | 路由、单据跳转 |
| 第三方平台接入(预留,未实现) | 参照 `server/src/modules/finance/connectors.ts` 的适配器模式 | 美团、携程、eBay、Jumia、Paystack 等:有需求时先做「平台账单 Excel / CSV 导入 + 字段映射 + 按平台单号去重」生成单据(无需接口授权);再做平台连接器框架(授权凭据放环境变量 / 加密存储、定时拉取、原始数据暂存、映射成单据、失败重试与日志,入口「设置 → 集成」),每个平台一个适配器。对外推送已有 Webhook;机器调用本系统接口需另加服务账号 / API Key(目前只有用户登录令牌) |
| `NAV` | `web/src/modules/nav.tsx` | 导航唯一来源:图标栏空间(消息 / 工作台 / 业务 / 录入 / 数据 / 设置)→ 板块 → 页面;录入 / 设置由业务板块的 settings 声明自动生成(`spaceFromBiz`),改后跑 `pnpm nav:check` |


## 8. P1+ / P2 设计

### 8.1 通用单据引擎(借鉴 ERPNext DocType 思路)

每种业务单据仍是**独立的关系表**(真实列 + 外键,便于报表与约束),但增删改查、编号、审批、检索、权限、协同、下推、打印、导出全部由引擎统一处理。新单据只需:

1. `schema.prisma` 建「表头 + 明细」两张表
2. 写一份 `DocDef` 配置:字段(分组、类型、引用、必填)、明细列、金额计算、审批后过账钩子、下推映射
3. 前端零代码:通用列表页 / 单据页按配置渲染

| 引擎能力 | 说明 |
|---|---|
| 字段类型 | 文本、多行、数字、金额、日期、下拉、引用(往来单位/物料/项目/仓库/部门/人员/币种/上游单据) |
| 金额 | 服务端重算:行金额 = 数量 × 单价,合计、本位币金额 = 合计 × 汇率 |
| 审批后过账 | `onApproved` 在审批事务内执行:库存出入、合同/订单执行量回写 |
| 下推 | 上游审批通过后一键生成下游草稿(带明细、自动关联、可多次部分执行) |
| 执行进度 | 合同:已发货/已收款;订单:已入库/已付款 |
| 字段权限 | 角色可将字段设为隐藏/只读(如采购单价、银行账号),服务端脱敏 |
| 导入导出 | 列表导出 Excel;主数据 Excel 模板导入 |
| 打印 | A4 打印版式:公司抬头、单据头、明细、合计大写、审批记录、签字栏 |

### 8.2 审批流升级

| 能力 | 说明 |
|---|---|
| 条件节点 | 节点可带条件,如「本位币金额 > 500,000 才经总经理」 |
| 会签 / 或签 | 角色节点可设「任一人通过」或「全部通过」 |
| 转办 | 审批人可把待办转给他人(留痕) |
| 加签 | 前加签(征询):自己的待办转「等待中」,被加签人全部通过后恢复,任一人驳回则整单驳回;后加签:自己通过,本节点须被加签人也通过才流转;撤回 / 驳回取消全部在途待办 |
| 超时提醒 | 待办停留超过节点「超时提醒」小时数(未设用全局)提醒处理人,首次同时告知发起人;按间隔重复、限次数;每 10 分钟扫描,设置在流程管理「催办设置」 |
| 批量改派 | 管理员把某人的在途待办(含等待中)批量改派给他人(人员离职 / 调岗),写审计日志 |
| 流程配置页 | 按单据类型配置节点、审批人、条件、会签方式、超时提醒;发起时冻结快照 |

### 8.3 贸易业务链(P2)

```
销售合同 ──下推──▶ 采购订单 ──下推──▶ 入库单 ──(库存 +)
   │                   └──下推──▶ 付款单 ──(订单已付 +)
   ├──下推──▶ 发货单(含报关:提单号/船名/报关单号/目的港)──(库存 −,合同已发 +)
   └──下推──▶ 收款单 ──(合同已收 +)
```

- 库存台账 `StockMove`:每张入库/发货单审批通过后记一笔,余额实时汇总;发货时校验库存不足即拒绝
- 新增主数据:仓库

### 8.4 工程项目链(P3)

```
项目立项 ─审批通过→ 项目档案(Project)
投标报价 ──下推──▶ 主合同(BOQ)──下推──▶ 业主计量单 ──下推──▶ 收款单
分包合同(BOQ)──下推──▶ 对下结算单 ──下推──▶ 付款单
```

过账规则(均在审批事务内完成):

- 业主计量单 / 对下结算单:按合同质保金比例计算扣质保金与应收/应付净额;本期 + 累计超过合同清单工程量则拦截;审批通过后回写合同清单「累计已计量」/ 分包清单「累计已结算」
- 收款单 / 付款单:金额不得超过未收/未付净额,币种与来源一致;审批通过后回写计量单「已收款」/ 结算单「已付款」
- 审批:部门负责人发起时节点上溯到上级部门负责人;财务节点排除发起人;分包合同本位币金额 > 100 万加总经理
- 数据权限:「工程项目人员」角色在工程单据上按「参与项目」共享(ProjectMember:立项人、项目经理自动加入;项目经理或 eng:member:manage 维护)
- 项目看板口径:收入 = 业主计量产值;成本 = 对下结算 + 工程领料 + 报销费用(按明细项目);采购订单只作「已下单」参考(入库进库存、领用才转成本,与凭证一致);进度 = 当前计划的计划 % / 实际 %;本位币汇总

### 8.5 编码体系与财务对接(P4)

**编码表**

| 对象 | 格式 | 生成时机 |
|---|---|---|
| 项目 | PJ + 年 + 4 位流水 | 立项审批通过 |
| 合同 | CT + 年 + 4 位流水 | 主合同 / 分包 / 销售合同 / 采购订单审批通过 |
| 往来单位 / 物料 / 仓库 | BP / MT / WH001 | 主数据新建时编码留空自动生成 |
| 业务单据 | 前缀 + 年月日 + 4 位流水 | 保存时 |
| 凭证 | 记-帐套编码-YYYYMM-流水 | 生成时 |

前缀、日期段(年 / 年月 / 年月日 / 无)、流水位数可在「系统管理 → 编码规则」配置,只影响之后生成的编码。

**PJ 统御 CT**:所有合同必须选择已立项的 PJ;贸易按「贸易项目」立项(立项单有项目类型:工程 / 贸易)。「项目全景」按 PJ → CT → 下推单据展示,全局搜索支持 PJ / CT 码。

**凭证生成规则表**:单据审批通过后按规则表生成「待审核」凭证。

| 单据 | 借 | 贷 |
|---|---|---|
| 通用报销 | 明细所选会计科目(工程项目 → 合同履约成本-其他直接费) | 其他应付款-员工报销 |
| 差旅报销 | 管理费用-差旅费(工程项目 → 合同履约成本) | 其他应收款-员工借款(核销)+ 其他应付款-员工报销(实付) |
| 借款 | 其他应收款-员工借款 | 银行存款 |
| 采购入库 | 库存商品 | 应付账款(供应商、CT) |
| 销售发货 | 应收账款(客户、CT) | 主营业务收入-贸易 |
| 收款 / 付款 | 银行存款 / 应付账款 | 应收账款 / 银行存款 |
| 业主计量 | 应收账款(净额)+ 合同资产-质保金 | 主营业务收入-工程 |
| 对下结算 | 合同履约成本-分包 | 应付账款(净额)+ 应付账款-质保金 |

凭证带辅助核算(部门、项目 PJ、往来单位、员工、合同 CT)。一张单据的明细跨帐套时自动拆成多张凭证,每张平衡。

**帐套与归集**:默认公司帐套 HQ;立项勾选「独立核算」审批后自动开项目帐套(编码 = PJ 码,挂公司帐套下);未独立核算的项目在公司帐套内按「项目」辅助核算。科目余额表按帐套 + 期间出数,只统计已审核 / 已推送凭证;公司帐套「含下级项目帐套」= 公司总账口径,内部往来双方相反方向汇总时抵消。帐套「已关账至」之后,落在已关账期间的新凭证顺延到下一开放期间并在摘要注明。

**推送报文**:Webhook 报文含帐套号、凭证号、日期、期间、分录(外部科目编码、借贷、币种、汇率、原币、辅助核算外部编码);Header `X-Erp-Signature` = HMAC-SHA256 签名;财务系统返回 externalId(外部凭证号)。失败保留原因可重推;已推送凭证不能在本系统作废,在本系统「红冲」生成红字凭证(同科目同辅助核算、金额取负)并推送,之后可按来源单据重新生成蓝字凭证;一张凭证只能红冲一次。项目帐套未配外部帐套号时推到上级公司帐套并带项目辅助核算。另支持 Excel 导出(通用导入格式)+「标记已推送」;金蝶云星空(WebAPI)/ 用友 U8+(OpenAPI)/ SAP S/4HANA(SOAP 凭证接口)连接器已实现,连接参数在财务设置、密钥在环境变量。

**主数据对照**:往来单位、部门、项目、员工、会计科目各存外部系统编码;「导出初始化数据」一次导出帐套、科目、部门、项目、往来单位、员工。

**会计政策可配置**:收入确认时点(计量审批确认工程收入、发货确认贸易收入)、费用是否进合同成本、哪些单据自动生成凭证,均可在财务设置调整或关闭,最终口径由财务确定。原则:数据只录一次,ERP 凭证不在财务系统重复手工记账。

## 9. 已知简化(代码中以 `ponytail:` 标注)

- 鉴权每次请求查库 → 用户量大后加 Redis 缓存
- 已生成的待办不随组织调整自动改派(如部门负责人变更)→ 已有「转办」与管理员「待办改派」(批量,人工触发);自动跟随组织调整未做
- Webhook 已改为发件箱 + 指数退避重试(8 次后转 dead 可手动重试);入队在业务事务提交之后,两者之间进程崩溃会丢事件 → 要严格一致需把入队放进业务事务(事务性发件箱)
- 消息角标已用 SSE 推送(`GET /notifications/stream` + 一次性票据,断线重连,连续失败回落 30 秒轮询);事件总线与票据在进程内存,多实例部署需换 Redis pub/sub 或 PG LISTEN/NOTIFY
- 兼职部门已实现:主部门仍在 `User.deptId`,兼职部门存 `UserPartTimeDept`;`AuthUser.deptIds`(主部门在前)参与数据权限(dept / deptTree / company)与知识库可见;单据部门服务端校验(本人部门含兼职、或数据权限覆盖的部门,部门未变更时不校验)。审批 deptLeader 仍按单据部门上溯,兼职不单独产生审批人
- 知识库向量列不定维、未建 HNSW 索引 → 文档量过万再建
- 主数据下拉一次性加载 → 数据量大后改远程搜索

## 10. 七期改造要点(2026-11)

- **批复 ≠ 办完**:流程节点分审批 / 经办 / 备案。审批节点全部通过的那一刻是「批复」(单据 approved、执行 onApproved、发 workflow.finished),之后的经办、备案节点继续流转;经办节点提交办理结果(DocDef.stages 的字段 + 必传附件),记录里程碑并发 workflow.milestone。
- **申请值与结果值分开**:结果字段(签订日期、实付日期 / 账户 / 流水号、签认金额)写在单据上,记账规则优先用结果值;`DocDef.postOn` 指定凭证在哪个里程碑生成、`DocDef.pushRequires` 指定下推要求的里程碑,两者都只在该单据流程确实配置了对应节点时生效(`flowIncludes`),没配的公司仍按审批通过处理。
- **DocEvent 是数据中心的基础**:所有「某段时间发生了什么」「截至某日是什么状态」都从里程碑回放,历史迁移时用流程实例回填了提交与审批结果。
- **AI 只出草稿**:填表结果逐字段带依据与把握程度,引用字段由服务端在目录中匹配,保存时带 `_ai.filled / confirmed`,未核对的不让保存。
- **外部依赖都可缺省**:doc-diff(DOC_COMPARE_URL)、大模型(AI_BASE_URL)、外部通知通道(Webhook 订阅 notification.outbound)不配置时对应功能显示不可用,不影响流程。

## 11. 多公司、行业开通与临时授权(2026-11)

| 主题 | 做法 |
|---|---|
| 当前公司 | 个人只属于主部门所属的一家公司,不能切换;管理员(`*`)默认「全部公司」(companyId = null,不按公司限定,显示全部行业),请求头 `X-Company` 可只看某家;写入 `AuthUser.companyId/companyIds` 与请求上下文 `core/request-context.ts`(AsyncLocalStorage) |
| 数据隔离 | `DataScopeService`:`resolve` 带 `companyDeptIds`,`where` 对列表加「部门属于当前公司」,`canSee` 按部门范围的可见性限定当前公司,本人经手 / 参与项目不受限;`assertDeptAllowed` 不允许挂到其他公司的部门 |
| 帐套 | `AccountBook.companyId`;新建公司自动建默认帐套;凭证按单据所属公司(注册表 `companyOf`)记入该公司默认帐套;帐套列表、凭证列表、科目余额表、总账、报表、出纳日记账、往来账龄、数据中心按 `companyBookWhere()` / 当前公司过滤 |
| 行业 / 业务模块 | **已改为业务模块开关,见 §18**:`Org.modules` 决定功能,`Org.industries` 只用于推荐与展示;单据 `DocDef.module` + 引擎 `assertModule`(新建默认值 / 新建 / 提交 / 下推时校验,管理员「全部公司」不限制,查看与审批不受影响);前端 `nav.tsx` 菜单标 `module`;回归 `scripts/module-test.py` |
| 制造业行业包 | `server/src/modules/manufacturing/`:物料清单 BOM(审批后生效,同产品取最近审批版)→ 生产工单 MO(必挂项目,保存时按 BOM 展开用料,用料只读)→ 下推生产领料 LL(借 5001.01;超需用量须填超领原因)→ 下推生产退料 TL(按原出库单价冲减在制品)/ 完工入库 WG(材料 = 剩余在制品 × 本次 ÷ 剩余数量,最后一批取剩余全部;人工 5001.02、制造费用 5101→5001.03 在入库单上填本次结转额);缺料分析 `GET /mfg/mrp`(未领需求 − 现存量 − 在途采购 − 已申请未下单 − 在制,按计划开工先后净额分配,只算项目在用的工单;有 BOM 的用料为自制件,`GET /mfg/mrp/order` 生成下级工单草稿,多级 BOM 逐级展开)+ `GET /mfg/mrp/requisition` 返回采购申请草稿(与下推同样走前端新建页)。工资表挂制造项目记 5001.02,制造项目资产折旧记 5101。委外:工单 mode=subcontract + 加工商 / 加工单价,领料记 1408 委托加工物资,完工入库贷 1408 + 应付加工费。成本:报工单 BG 记工时 → 成本分摊单 FT(`mfg-cost.defs.ts`,月 + 车间)按工时把车间 5101 余额(凭证转 5001.03)和项目当月 5001.02 人工(只记工单)分到工单,完工入库三项都按剩余比例结转。回归 `scripts/mfg-test.py` |
| 门店运营底座 | `server/src/modules/store/`:零售 / 餐饮 / 酒店 / 运输共用(DocDef.industry = STORE_INDUSTRIES)。主数据 门店(部门 + 仓库 + 经营项目 + 扣库存方式 item / recipe / none)、收款渠道(cash / card / transfer / mobile 记清算科目并扣手续费,credit 记应收,prepaid 冲合同负债 2205)、会员(余额 + MemberTxn 流水,manageByPermOnly 交给店员维护)。销售日结单 RJ(明细带税 + payments JSON,前端 SettlementPayments 编辑;审批扣库存回写成本、扣会员余额)、会员储值单 CZ;门店日报 `GET /store/daily`。物料 isService 不扣库存;BOM 对餐饮开放作配方。收银台 / 前台以后对接只需生成日结单。回归 `scripts/store-test.py` |
| 零售行业包 | `server/src/modules/retail/`(零售 + 餐饮):价格表 ItemPrice 由调价单 TJ(标价 / 会员价,生效日)与促销单 CX(促销价或折扣率,起止日)审批写入;取价 `priceOf` = 促销优先 → 门店专属优先 → 生效日最近;销售日结单保存时每行记标价(listPrice / promo),单价 0 按价格表补,前端选商品预填(`GET /retail/prices`,零售包 `FrontPack.linePrices` 注册);门店商品上下限 → 门店要货单 YH(留空按「低于下限补到上限」、扣在途)→ 下推调拨单(requisitionId / sourceLine,审批回写已配送);商品毛利 `GET /retail/item-margin`。门店日报 / 商品毛利默认只看在用门店(all=1 含停用)。回归 `scripts/retail-test.py` |
| 酒店行业包 / 员工公寓 | `server/src/modules/hotel/`:酒店 = kind hotel 的门店;房型 RoomType(房间数、房费收入项目);夜审日报 YS(按房型统计,留空带出全部房型,computeHeader 算出租率 / ADR / RevPAR,审核核对与当天日结单房费 `settlementRoomRevenue`,不出凭证;收入收款仍走日结单);`GET /hotel/kpi`。员工公寓不限行业:宿舍房间 DormRoom、入住登记 RZ(床位 / 住满 / 一人一条在住,审批时锁房间)→ 下推退宿 TS(回写 checkoutId / checkoutDate,押金退还);`GET /dorm/board`、`/dorm/charges`(按月在住天数折算)。新 RefType roomType / dormRoom。回归 `scripts/hotel-test.py` |
| 餐饮行业包 | `server/src/modules/catering/`(餐饮 + 酒店):配方沿用 BOM;中央厨房加工单 JG(按行顺序模拟出入库,后行可用前行产出,成本 = 耗用原料移动加权,不出凭证)、厨房领用单 LY(凭证 kitchen_issue:借 6401 贷 1405)、团餐结算单 TC(餐标 MealRate,`mealRateOf` 指定食堂优先;同客户同食堂同日同餐别跨单不重复;凭证 group_meal)。报表 `GET /catering/dish-cost`(份成本递归取半成品配方、Kasavana-Smith 菜单分析)、`/catering/food-cost`(按门店仓库流水:daily_settlement = 理论、kitchen_issue = 领用、stock_count = 盘点差异)。门店类型加 canteen。回归 `scripts/catering-test.py` |
| 运输行业包 | `server/src/modules/logistics/`(运输):主数据车辆 Vehicle(自有 / 外协、默认司机、经营项目、里程与下次保养)、证照 VehicleLicense(车辆或司机)、运价 FreightRate(`rateOf` = 客户专属 → 指定车型 → 生效日最近);运单 YD(单价 0 按运价)→ 下推派车单 PC(sourceLine,审批回写已派车,车辆未回单不能再派)→ 下推回单签收单 HD(按签收量计收入、带税,回写派车单 / 运单 / 车辆);出车费用单 FY(冲司机借支按借款单先后核销 / 垫付 / 公司付)、车辆维修保养单 BY。凭证 trip_pod / trip_expense / vehicle_service(科目键 revenueLogistics、transportCost)。报表 `GET /logistics/trip-profit`、`/logistics/fleet`;提醒规则 vehicle_due。回归 `scripts/logistics-test.py` |
| 上锁功能 | `/workbench/catalog` 对没有权限的应用返回 `locked: true`;敏感前缀(system:、payroll:、hr:payroll、hr:employee、finance:voucher/settings/cashier、data:center)不返回 |
| 权限申请 | 单据 `perm_request`(QX):申请在期限内兼任某岗位;审批 部门负责人 → 安全管理员;通过后建 `UserPosition(isPrimary=false, startDate, endDate)` 并同步岗位角色 |
| 兼岗期限 | `UserPosition.endDate`;`syncPositionRoles` 只算在任岗位;人事到期任务每小时 `applyHoldDates` 卸任过期兼岗、给当天开始的兼岗带出角色 |
| 业务发起 | 只列有权新建的单据(注册表 `createPerm`),不再显示「规划中」占位 |

ponytail:单据编号全集团连续、基础资料与财务设置全集团共用、资金账户未区分公司(日记账已按公司帐套过滤);需要时再按公司拆分。回归:`scripts/company-test.py`(33 项)。

## 12. 消息:删除、音视频通话、发邮件(2026-11)

- 删除:`ConversationMember.clearedAt`(本人删除会话,此前消息本人不可见,有新消息重新出现)、`ChatMessage.hiddenFor`(单条只对本人隐藏)、`deletedAt/deletedById`(自建群群主删除)、`Conversation.dissolvedAt`(解散,只读);部门群 / 项目群不能解散或退出。
- 通话:接入自建 Jitsi Meet(`modules/im/im-comm.ts`)。环境变量 `JITSI_URL`(必填,如 https://meet.公司域名)、`JITSI_APP_ID` + `JITSI_APP_SECRET`(Jitsi 开启 JWT 认证时填,进房链接按人签发令牌,2 小时有效)、`JITSI_DOMAIN`(令牌 sub,默认 *)。发起 = 会话里发 kind=call 消息 + 提醒;来电 = 最近 90 秒别人发起的通话,前端收到推送后查询弹窗。未配置时按钮置灰。
- 邮件:nodemailer 经 SMTP 发出。环境变量 `SMTP_HOST`、`SMTP_PORT`(默认 465)、`SMTP_SECURE`(默认端口 465 时为 true)、`SMTP_USER`、`SMTP_PASS`、`MAIL_FROM`;企业邮箱或自有邮件中转均可。`MAIL_TRANSPORT=file` 为开发测试模式,只写 .eml 到 `MAIL_FILE_DIR`(默认 logs/mail)。发件人名 = 本人姓名,Reply-To = 本人邮箱;附件只能取自本人所在会话的文件,合计 ≤ 20MB;记录在 `MailLog`。
- 部署未定:目前只在开发机测试,Jitsi 服务与正式 SMTP 等上线时再定。回归:`scripts/im-comm-test.py`(42 项,需以测试配置启动;含引用、批量删除、转发、翻译)。

### 11.1 集团与子公司(2026-11)

- 公司可挂在公司下(集团 → 子公司);`DataScopeService.companiesUnder` 求某公司及下属公司,请求上下文的帐套范围 = 当前公司 + 下属公司(集团看旗下各帐套);数据范围按组织树天然包含下属公司部门。
- 审批 `role` 处理人只取单据所在公司或其上级公司(`core/org.ts` 的 `companyChainOf`)的人,一个都没有时不限(避免流程卡住)。
- 演示数据:GROUP(示例集团,行业空 = 全部;财务部、综合办公室)/ HQ(示例国际工程有限公司,工程)/ TRDCO(示例国际贸易有限公司,贸易)/ CTMFG(示例制造有限公司,制造),各有默认帐套。拆分前生成的历史凭证仍在原 HQ 帐套。

市场运营(modules/market,各行业共用,权限前缀 market:opp / market:act / market:svc):商机(下推投标 / 报价,经办「结单」写结果)、市场活动(预算明细,经办「活动总结」记实际费用里程碑)、客服工单(经办「处理完成」)。只走流程、不过账。回归:`scripts/site-market-test.py`(40 项)。

单据页一页式(11-22):表单(明细下方「明细附件」lines_detail)→ 附件(按分类标上传时机)→ 审批记录(CurrentHandler 显示当前环节与处理人)→ 修改记录 / 沟通 / 关联单据。签字版附件 WfDefinition.signedCopy:none / onSubmit(wf.start 校验 signed_copy 附件)/ afterApproval(wf.start 在最后一个审批节点后追加经办节点 stage=upload_signed,处理人=发起人)。回归:`scripts/signed-copy-test.py`(13 项)。

合同性质(11-22,docengine/contract-kit.ts):主合同 / 分包合同 / 销售合同 contractNature(business / framework / intent / general)+ pricingMode(unit / lump / cost)。引擎通用能力:DocDef.linesWhen(条件不满足时明细清空、金额取表头、不能下推)、linesTitleWhen、customColumns(表头 extraColumns + 明细 extra Json)、FieldMeta.aliases。明细导入 docengine/line-import.ts:GET /biz/:docType/lines-template?style=cn|intl,POST /biz/:docType/lines-import(只返回预览);表头按别名匹配,认不出才调 LLM 认列(只回列对应,不碰数字);章节按编码分级,小计 / 合计行跳过,多工作表按表名作章节。单据明细上限 5000 行。ponytail:章节只存路径文本、界面按列显示未做折叠小计;PDF / 扫描件清单仍走「AI 辅助填表」。回归:`scripts/contract-boq-test.py`(39 项)。

进度甘特图(11-22):前端 @svar-ui/react-gantt(MIT 开源核心;基线、关键路径、自动排程属 PRO 未用)作交互编辑器,数据仍是 schedule_plan 单据(保存走 /biz/schedule_plan 同一套校验);层级由 WBS 编码推出(engineering/gantt-io.ts summaryCodes,汇总任务权重 0),SchedulePlanLine.predecessors 文本(1.2FS+2)+ milestone。接口:GET /eng/projects/:id/plans(全部版本)、GET /eng/schedule-plans/:id/export?format=xlsx|xml(MSPDI)、POST /eng/schedule-plans/import(MSPDI → 明细预览)。PDF 为前端打印页 /print/gantt/:id?size=A3|A4(SVG,分页)。进度填报下推只带末级任务。回归:`scripts/gantt-test.py`(20 项)。

物资追溯与经营计划(11-23):GoodsReceipt.projectId / materialPlanId(PO→GR 下推沿 DocLink 追溯需用计划);批次 = 已审批入库单行,StockBatchAlloc 记录出库(领料 / 发货)到批次的分配(trade/stock-batches.ts:先进先出或领料草稿手工指定 planned,退料按最近批次退回,启用前出库 seedHistory 补「历史出库」),成本仍按移动加权平均。接口:GET /eng/material-plans/:id/overview、/eng/batches、/eng/material-issues/:id/batches(PUT 手工指定)、/trade/goods-receipts/:id/batches、/eng/projects/:id/plan-execution。项目经营计划 business_plan(BP,eng:bp,按月四项)。导航工程项目分子类:合同与计量 / 分包管理 / 经营计划 / 进度管理 / 物资管理 / 质量安全 / 项目分析。回归:`scripts/material-trace-test.py`(28 项)。

上线准备与加固(11-23):生产镜像 Dockerfile + docker-compose.prod.yml(后台直接提供 apps/web/dist,WEB_DIST / HOST);`pnpm db:seed:prod` 正式初始化(无演示数据);组织人员批量导入 iam/bulk-import.ts;期初库存 trade/stock-opening.ts(StockMove docType=stock_opening);上线体检 maintenance/golive-check.ts;待办邮件 collab/notify-mail.ts(监听 notification.outbound)。并发与权限加固:审批 / 撤回先锁 WfInstance 再锁 WfTask;提交 / 修改 / 删除锁单据行(core/row-lock.ts);剩余额度校验锁来源行;里程碑事件改为审批内局部数组、提交后再发;只读单据引用与明细来源行以服务端为准;受限明细列新行不信任前端;数据范围查看需 :view 权限;流程历史、检索按公司与权限过滤;审批节点须在经办之前;附件提交后锁定。**注意**:迁移 20261123020000 建了部分唯一索引 WfInstance_one_running_per_doc(Prisma schema 无法表达),以后用 migrate diff 生成迁移时会出现 DROP INDEX 这一行,必须手动删掉。


## 13. 多国核算底座(2026-11,P-1)

- **两个币种概念分开**:折算基准币(`Currency.isBase`,日期汇率表默认报价币)≠ 记账本位币(每个帐套 `AccountBook.baseCurrency`)。集团报告币种在财务设置 `reportCurrency`(默认 USD)。
- **帐套口径**(`core/books.ts`):本位币 / 会计准则 gaap / 财年起始月 / 税务辖区 / 主体类型(法人、分公司、常设机构、项目)/ 当地科目表 localChart;空值按 项目帐套 → 上级公司帐套 → 系统默认 继承。新建公司按注册国家(`Org.country`)带出本位币与辖区(`core/country.ts`)。已有凭证的帐套不能改本位币和财年。
- **汇率**(`core/fx.ts`):`rateOn(db, 币种, 日期, 目标币种?)`,币对币:直接报价 → 反向报价 → 经折算基准币交叉。汇率表 `quoteCurrency` 空串 = 折算基准币(兼容旧数据)。
- **单据与凭证**:单据 rate / baseAmount 按所属公司(表头部门向上)本位币折算;凭证按帐套本位币记账,单据类凭证若要记入本位币不同的帐套直接拒绝(`finance.bookCurrencyMismatch`)。审批流金额条件统一折成折算基准币比较。
- **财年**:结转未分配利润在财年最后一个月;本年累计从财年起始月算。
- **税码**:`effectiveFrom / effectiveTo` 生效区间;公司有注册国家时只能用同辖区税码。
- **当地科目**:`AccountMap(chart, accountCode → localCode)`,一套集团科目记账,出当地报表 / 导出时转换(报表与导出在国家包阶段接入)。
- **预留**:`User.kind`(human / ai)、`AuditLog.basis`(操作依据),为 AI 员工上岗预留。
- 已知简化:集团视图分析看板跨公司混币。(往来混记预收预付调汇、跨公司调拨已在 P0 处理,见 §14)

## 14. 账不丢、对得上(2026-11,P0)

- **凭证生成失败落表**:`VoucherFailure(docType, docId)` 唯一,`VoucherService.generate` 里单据类规则失败即 upsert(累计 attempts、错误键 + 参数),成功或规则停用即删除;按帐套发起的规则(折旧 / 结转 / 调汇等)当场报错不落表。`GET /finance/vouchers/failures`(带中英文原因)、`POST /finance/vouchers/failures/retry {ids?}`。凭证管理页顶部红条提示。
- **补生成修正**:①「有凭证」改为有任何未作废凭证(作废过的单据会补;红冲过的一对算已处理,由会计决定是否重新生成)②尊重记账时点 `postOn`(流程配了出纳付款节点的付款类单据,未付款不补)③试算规则,规则返回空 / 全零分录的单据(如盘点无差异)不算缺凭证 ④已启用却不在补生成清单里的规则返回 `unsupported`,不再静默跳过。单据清单 `VoucherService.approvedSources()` 与对账共用。
- **账实核对** `reconcile.service.ts`:`GET /finance/reconcile/missing | orphans | subledgers ?bookId&period`。缺凭证(截至期末、按单据所属公司;判断不出公司的归全局默认帐套;单据凭证只记公司默认帐套,所以缺凭证与子账核对只对公司默认帐套做,同公司另建的非默认帐套跳过)、孤儿凭证(有效凭证的来源单据已不是审批通过)、子账 vs 总账(按公司帐套 + 全部下级;总账含待审核凭证):存货 = Σ库存流水金额 vs 1405 + 1408,固定资产卡片原值 / 累计折旧(本期未计提时按上期末)/ 减值准备 vs 1601 / 1602 / 1603。
- **结账检查**:`closeStatus` 增加 `reconcile` 汇总、`blockers`(失败 + 缺凭证)、`fxNeeded`(有外币余额需调汇未调汇,或缺期末汇率)。`close` 有阻断项时报 `finance.closeReconcile`,可带 `forceReason` 强制结账(审计日志记理由与核对快照)。孤儿凭证、子账差异、未计提折旧、仓库未指定公司只提醒。
- **往来按方向重分类**(资产负债表,只影响列报不改账):按往来单位 / 员工明细,应收↔预收(1122↔2203)、预付↔应付(1123↔2202)、其他应收↔其他应付(1221↔2241)反方向余额列到对方项目;CAS 与 IFRS(含展示币种折算)都走 `StatementsService.reclassified`。
- **预收预付不调汇**:除 1123 / 2203 / 2204 按科目排除外,往来科目上「科目+币种+辅助核算」分组余额方向与科目方向相反(应收挂贷方、应付挂借方)的组视为预收预付,不调汇。ponytail:同一往来对象应收与预收混记时按净额判断。
- **跨公司调拨拦截**:`Warehouse.companyId`(主数据可填,选部门时向上找公司;空 = 按使用该仓库的门店推断,再判断不出则不拦截)。`core/books.ts warehouseCompany / differentCompanies`;调拨单、门店要货单、资产变更调入部门跨公司直接拒绝。ponytail:跨公司调拨自动记内部往来(1199)以后再做,做之前一直拦截。

## 15. 资金计划与预算(2026-11,P1)

- **合同收付款计划** `ContractPaymentPlan`(`finance/fund-plan.ts`):挂在销售合同 / 主合同(收)、采购订单 / 分包合同(付)上,节点 + 到期日 + 比例 + 金额(合同币种)。用户定:**不走审批**,财务(`finance:fundplan:edit`)或合同经办人 / 制单人直接改,`finance.fundplan.save` 审计日志记改前改后。已收付不回写计划行:取合同实际已收付(销售合同 receivedAmount / 采购订单 paidAmount / 主合同 = 计量单已收 + 质保金收回 / 分包 = 结算单已付 + 质保金退还;收付款单**审批时**回写,所以含已审批待出纳确认的)按到期先后冲抵,得已结清 / 部分 / 逾期 / 未到期。付款条件模板在财务设置 `paymentTermTemplates`(天数从合同日期起算,尾差落最后一行)。
- **资金预测** `GET /finance/cash-forecast?granularity=month|week&n=`:按币种;期初 = 资金账户对应科目的原币余额;第 0 栏「逾期 / 马上」= 已批待收付(记账时点 postOn=paid 且出纳未确认的单据)+ 应付报销款贷方余额 + 已逾期的计划;各期 = 合同计划未收付;未排计划的合同余额单列「未排期」不进滚动余额;另折成集团报告币种合计(今天汇率,缺汇率的币种列出不计)。只算已审批、未竣工结算的合同。ponytail:没签合同的日常收支(工资、税费、房租)不在预测里。
- **预算**:部门费用预算单 `dept_budget`(YB,`finance/budget.ts`):部门 × 费用科目(可选上级科目,同单内不能上下级并存)× 财年 12 个月(M1 = 财年第 1 个月),按部门所属公司本位币;每行口径 year(年度累计到当月,默认)/ month(当月)。新版本审批通过即替换旧版 = 预算调整。项目成本预算沿用工程的 `cost_budget`(按成本项、项目全周期)。
- **占用 = 凭证规则试算**:提交时把单据的凭证规则跑一遍(不落库),借方净额按 部门 / 项目 × 科目 归到控制对象,所以任何有凭证规则的单据都能控;工程项目费用转入合同履约成本后只占项目预算。已发生 = 未作废凭证(含待审核);在途 = 审批中 + 已审批未生成凭证的单据(只统计 `COMMIT_MODELS` 列出的类型)。
- **控制方式**:财务设置 `budget.deptAction / projectAction` = stop(用户定的默认,拦截 `budget.exceeded`)/ warn(允许提交,提交接口返回 warnings)/ none;只在 `budget.docTypes` 列出的单据提交时检查。实现为通用「提交前检查」`Registry.addSubmitGuard`,引擎单据与报销单的提交事务里都会跑。接口:`/finance/budget/execution`(执行表)、`/finance/budget/check/:docType/:id`(审批时看占用)。
- ponytail:部门预算只按单据部门精确匹配(上级部门预算不汇总下级部门的发生额);在途单据每次检查都重新试算(单据量大时改为缓存占用)。


## 16. 财务预警(2026-11,P2)

- **模型** `FinanceAlert`(`@@unique([rule,key])`,`@@index([status,level])`):rule / key / level(info warn critical)/ status(open ack closed)/ firstAt lastAt closedAt / handledBy handledAt note / 单据指针 docType docId / data(结构化参数)。规则与扫描都在 `finance/alerts.ts`。
- **规则**(每条一个 collect 函数,纯代码计算,单条失败只记日志、不影响其他规则,也不会误关该规则已有预警):`voucher_failure`(VoucherFailure,拖过 `voucherFailureDays` 升 critical)、`reconcile`(`ReconcileService.summary` 上月,每个公司默认帐套;生成失败不重复计)、`cash_gap`(`FundPlanService.forecast` 周粒度,按币种第一个期末余额 < 0 的周,critical)、`budget`(`deptExecution` 当前财年当前期间,rate ≥ `budgetWarnPct` warn、≥ 100 critical)、`plan_overdue`(`ContractPaymentPlan` 用 `FundPlanService.allocate` 判已冲抵,逾期 > `planOverdueDays` warn、> `planCriticalDays` critical)、`fx_pending`(source=auto 且停用的汇率)。阈值在财务设置 `alerts` 对象(`posting.ts AlertSettings`,zod 范围校验)。ponytail:reconcile 只扫上月与公司默认帐套;预算财年按自然年;预警文字按中文落表。
- **扫描** `FinanceAlertService.scan()`:新出现 → open;仍存在 → 刷新 lastAt / level / content / data;ack 的级别升高 → 改回 open;closed 的再次出现 → 重新 open(firstAt 重置、清处理人与备注);本次没出现的 open / ack → closed,备注「条件已消失,自动关闭」。进程内串行;手动扫描时临时取消请求里的公司限定(预警是全公司口径),结束后恢复。
- **调度复用 `ReminderService`**(不另起定时器):`finance_alert`(collect 里先 scan,再把 status=open 且非 info 的预警通知财务,key = `预警id:级别`,收件人 = `financeAdmins()`——从 `fx-fetch.ts` 抽出的共用函数,取有 `finance:settings` 权限的在职用户)与 `finance_digest`(key = 当天日期)。摘要存 Setting `finance:alerts:digest`({date,text,ai});digestAi 打开时把代码算好的清单交 `LlmService.chat`(提示词限定只解读、不编造数字,60 秒超时),失败回退纯模板。ponytail:摘要在每天第一次提醒扫描时生成,不限定几点。
- **接口**(`/finance/alerts`,读 `finance:voucher:view`、改 `finance:voucher:manage`,公司过滤同凭证失败清单:本公司 + 无公司):`GET ?status&level&rule`(返回 list + 各级别 open 计数)、`PUT :id/ack|close|reopen`、`POST scan`、`GET|POST digest`;处理动作写审计日志 `finance.alert.*`。前端 `FinanceAlertsPage`(`/finance/alerts`)与财务设置「预警阈值」一节。

## 17. 国家包 · 尼日利亚第一批底座(2026-11,P3)

- **框架** `finance/country/`:`types.ts`(CountryPack / ParamDef / DeadlineDef / ProfileCtx)、`registry.ts`(注册表,新增国家 = 新建 `xx.ts` 并登记)、`ng.ts`(尼日利亚包:23 个参数 + 5 个截止日规则)。参数默认值与出处(URL + sourceNote)写在代码里;截止日规则只读参数,不写死日期。
- **参数** `CountryParam(country,key)` 唯一:库里没有就按包默认值懒创建,状态 pending;改值打回 pending 并清确认人,确认(`confirmed`)是单独动作,值没变的保存是空操作;取值按 ParamDef 类型 / 范围 / 格式校验(`normalizeParam`);改值与确认写审计 `finance.country.param.update|confirm`。接口:`GET /finance/country/packs`、`GET /finance/country/params/:country`、`PUT .../params/:country/:key {value,note?}`、`POST .../params/:country/:key/confirm`。读 `finance:voucher:view`,改 / 确认 `finance:settings`。参数确认状态不阻断使用:日历 / 档案判断照用当前值,界面提示「有待确认参数」。
- **公司税务档案** `CompanyTaxProfile(companyId)`:vatRegistered / smallCompany / einvoiceTier / minEtr 各为「auto 或手动」,另有 professionalServices、营业额 / 固定资产 override。自动判断依据:上一完整财年(按公司默认帐套 `fiscalStartMonth`)`category=income` 科目的净贷方(公司默认帐套含下级帐套,排除 `pl_closing` 结转凭证)= 营业额,资产清单在该财年末的净值(按资产归属公司归集)= 固定资产;override 有值则用 override。小公司 = 营业额 ≤ 上限 且 资产 ≤ 上限 且非专业服务;增值税登记自动 = 非小公司;电子发票按两个营业额门槛分档(并带出起用日);最低有效税率自动 = 营业额 ≥ 门槛。`GET /finance/country/profile/:companyId` 返回 设置值 + 自动结果 + 生效结果 + 依据(营业额 / 资产的自动值、手填值、采用值,参数及其确认状态);`PUT` 保存(审计 `finance.country.profile.save`)。税务国家 = 档案国家,其次 `Org.country`;没有国家包的公司返回 `packAvailable=false`。**设计原则:缺发票不阻断任何流程,档案与票据只影响税务口径。**
- **税务日历** `calendar.service.ts`:对每家有国家包的公司,列出「上期起 + 未来 3 个月」(年度事项回看 366 天)的截止日,状态 = 已申报(`TaxFiling`)/ 未到期 / 即将到期(≤ `alerts.taxDueDays`,默认 7,0-60)/ 逾期。尼日利亚包:VAT 申报(次月 `vatDueDay`,适用:已登记 VAT)、WHT 汇缴(次月 `whtDueDay`)、PAYE 月度汇缴(次月 `payeDueDay`,适用:公司有 `taxScheme=NG_PAYE` 的在职员工)、雇主年度 PAYE(次年 `payeAnnualDue`)、CIT + 发展税(财年末 + `citFilingMonths` 个月月末)。年度期间标签 `FYyyyy` = 财年结束所在年份。接口:`GET /finance/country/calendar?companyId`(不带 = 当前公司范围内全部公司)、`POST /finance/country/filings`(标记已申报,事项 / 期间格式校验、重复拒绝)、`DELETE /finance/country/filings/:id`(仅标记当月可撤销);读 `finance:voucher:view`,写 `finance:settings`,均写审计。
- **预警第 7 条规则 `tax_deadline`**(`alerts.ts`):每个未申报且即将到期 / 逾期的事项一条,key = `companyId:item:period`,即将到期 warn、逾期 critical;已申报不出候选,于是预警随扫描自动关闭;公司没有国家包 / 档案删除后同样自动关闭。
- **税码校正**(迁移 `20261126200000_country_pack_ng`,幂等 SQL,`seed.ts` 同步):按 2024 年预提税条例补 NG-WHT2-PAY / NG-WHT2-REC(2%)、NG-WHT5NR-PAY(非居民 5%)、NG-WHT10NR-PAY(非居民 10%);NG-WHT5 / 10(PAY、REC)保留并补 `effectiveFrom=2025-01-01`、名称改为 2025 年后的适用范围;旧 NG-WHT2.5-* 设 `effectiveTo=2024-12-31`,**不删除**。
- ponytail:①(第二批已解决:税码生效期统一走 `finance/tax-code.ts`)②营业额按公司默认帐套本位币直接与门槛比较,未做多币种折算 ③截止日遇周末 / 假日不顺延 ④新建公司会看到上一财年已逾期的年度事项,标记已申报即可 ⑤薪资个税(payroll)仍用自己的 NTA 2025 参数,国家包里的养老金 / NHF / NSITF 只是参考值,尚未被薪资读取。

### 17.2 第二批 A:税码生效期 / 资本免税额 / 年度税务计算表 / 申报资料包(迁移 `20261127100000_country_pack_ng2`)

- **税码生效期(共享校验)** `finance/tax-code.ts`:`checkTaxCode / assertTaxCodeUsable(db, code, kinds, day)` = 启用 + 种类 + 日期落在 `[effectiveFrom, effectiveTo]`(day 空则不校验生效期);`taxCodeDateWhere(date)` 给列表接口的 `?date=` 过滤。所有保存 / 提交时的选码校验都调它:`doc-tax.ts`(销售 / 采购行)、`trade.defs.ts`(收付款 whtCode,按 docDate)、`invoice.defs.ts`(按 invoiceDate)、`finance.module.ts`(财务设置默认税码,按今天)。`/finance/tax/codes` 与 `/masterdata/tax-codes` 加可选 `?date=YYYY-MM-DD`(格式错 400);台账内部取数不过滤,历史税码照常参与。前端 `BizField` 的税码下拉按同表单 `invoiceDate` / `docDate`(无则今天)过滤。历史单据只读查看不校验。
- **资产税务字段**:`FixedAsset` 加 `taxClass`(取自国家包 `capitalAllowance` 分组的 `caRate_*` 类别,13 个)、`taxVatPaid`(yes / no / unknown,默认 unknown)、`taxOpeningWdv` / `taxOpeningYearsUsed`(上线前旧资产)。`PUT /finance/assets/:id/tax`(`finance:settings`,审计 `finance.asset.tax`),资产清单行带出并在「税务」列编辑。缺失不阻断任何操作。
- **国家包参数** ng.ts 新增 16 项(共 39):13 个 `caRate_*`(10% 建筑 / 农业开支 / 桅杆 / 无形资产 / 重型运输;20% 厂房设备 / 农业设备 / 家具配件 / 采矿 / 其他设备;25% 机动车 / 软件 / 其他资本支出)、`caRequireVatProof`(默认 true)、`caNominalPct`(1)、`caProfitCapPct`(100,新法未见利润比例限制,待确认);出处 NTA 2025 第一附表(LIRS 公报)。
- **资本免税额** `country/capital-allowance.service.ts`,表 `CapitalAllowanceRun(companyId, fiscalYear)`(draft / final,lines / summary / params 为 JSON 快照)。规则:有类别且 VAT 已缴(或 unknown 且 `caRequireVatProof=false`)才计;税务成本 = `baseAmount`;启用月 = 入账日期所在月,年内按月份比例;逐年从入账财年推算期初净值,本年免税额 = min(成本 × 年率 × 月数/12, 期初 − 成本 × 名义值%);填了 `taxOpeningWdv` 的旧资产走过渡(剩余年限 = 100/年率 − 已用年数,已用年数缺省按入账日期到过渡财年起的整年数;已用 ≥ 年数则过渡首年一次给到名义值);当年处置不计、列处置时净值并标平衡调整待会计师确认;VAT 未知 → 待核实。接口 `GET /finance/country/capital-allowance?companyId&fiscalYear`(定稿 = 保存值,否则实时)、`POST .../save|finalize|unfinalize`,审计 `finance.ca.*`;定稿后保存 / 重复定稿被拒。财年 = 财年结束所在年份(与 FYyyyy 一致)。
- **年度税务计算表** `country/tax-computation.service.ts`,表 `TaxComputation`(adjustments / result JSON,`caBroughtForward` / `lossBroughtForward` 为手填,空 = 取上年已定稿结果)。会计利润 = 财年内损益类科目净贷方(排除 pl_closing),折旧加回 = 折旧凭证在损益类科目上的净借方;可评税利润 → 亏损弥补 → 资本免税额(本年取定稿,无则实时 + 提示;上限 = 亏损弥补后利润 × `caProfitCapPct`%,余额结转)→ 应税利润 → CIT(小公司取 `smallCoCitRate`)+ 发展税(小公司免,依据应税利润)→ 最低有效税率参考补税额(仅参考)。结果列出用到的参数及确认状态,有未确认时 `warnings` 带 `paramsPending`。接口 `GET|PUT /finance/country/tax-computation`、`POST .../finalize|unfinalize`(审计 `finance.taxcomp.*`)。
- **年度申报资料包** `GET /finance/country/annual-pack?companyId&fiscalYear`(`annual-pack.service.ts`):一个 Excel,sheet 依次 说明 / 试算平衡表 / 总账明细 / 资产卡片(会计)/ 资本免税额表 / 税务计算表 / VAT月度汇总 / WHT清单 / PAYE员工年度汇总;复用 gl.summary、tax.summary / wht、assets.register 与上两张表,PAYE 只读 payroll 已审批工资表。
- **权限**:读 `finance:voucher:view`,保存 / 定稿 / 撤销定稿 / 改资产税务字段 `finance:settings`;输入全部 zod 校验,变更写审计。
- **前端**:`CapitalAllowancePage`、`TaxComputationPage`(财务「税务」板块,文案在 `ngpack.ts`)、资产清单「税务」列与编辑弹窗。
- ponytail:①期初税务净值现算(逐年推算),没存逐年结果;资产多或口径常调整时,定稿时落逐年结果并以上年定稿期末作期初 ②旧资产过渡年固定为首个起始月不早于 2026-01 的财年(`NTA_EFFECTIVE`)③资产归属公司取卡片当前部门,不还原变更单调拨前归属 ④折旧加回只含进损益的折旧,进合同履约成本的折旧不加回 ⑤总账明细 5000 行封顶 ⑥手工记账凭证(`gl.service`)上的税码仍只校验启用,不按凭证日期校验生效期(凭证日期常为补记日期,避免阻断补账)。

### 17.3 第二批 B:电子发票数据层(迁移 `20261127200000_einvoice`)

- **数据**:`Invoice` 加 `einvStatus`(none / pending / validated / rejected / reported,默认 none)、`einvIrn`、`einvQr`、`einvSubmittedAt`、`einvValidatedAt`、`einvMessage`、`einvPayload`(最近一次提交的报文快照 Json)、`einvB2c`(默认 false;销项发票登记单表单里可勾「B2C」,状态只读展示);`CompanyTaxProfile` 加 `tin / rcNumber / vatNo / registeredAddress`(Org 上没有税号 / 地址字段,故放档案;`PUT profile` 里这四项未传保持原值、传空串清空)。往来单位已有 `taxNo`(= 购方 TIN)与 `address`,不新增字段。
- **是否需要** `EInvoiceService.einvRequired(companyId, invoiceDate)`(`country/einvoice.service.ts`,纯函数 `einvRequiredBy` 在 `einvoice.ts`):读 `CompanyTaxProfileService.context()` 的生效分档与档位对应的上线日参数(`einvLargeFrom / einvMediumFrom / einvEmergingFrom`),tier=none、参数缺失或开票日早于上线日 → 不需要。预警扫描 / 列表按公司缓存档案结论。
- **报文** `buildEInvoicePayload(invoiceId)`:UBL / BIS Billing 3.0 核心字段 JSON(发票号、日期、币种、供方 TIN / RC / VAT 号 / 名称 / 地址、购方名称 / TIN、行、合计),同时返回 `issues[]`(`{code, level: error|warn, params?}`):NTA s.153 法定必填项缺什么(供方 TIN / RC / 名称 / 地址、发票号、供应日期、购方名称、总金额,error)、B2B 购方无 TIN / 税额为 0 且无税码(warn)、发票号跳号(同公司 + 同前缀 + 尾部数字,号大于最小号而前一号不存在,warn)。**字段名为英文 UBL 术语,NRS 官方字段规范未取得,按 BIS 3.0 核心,待接入商确认(ponytail)。**
- **接入商适配器** `country/einvoice.ts`:`EInvoiceProvider { code; submit(payload) → {status, irn?, qr?, message?}; test?() }`,仿 `connectors.ts`。`manual` 不外发,submit 只置 pending;`webhook` POST 报文到配置地址(`Authorization: Bearer <env[secretEnv]>`,超时 15 秒),响应 `{status, irn, qr, message}`(可包在 `data` 里),没给 status 但有 irn 视为已校验(B2C 为已上报);HTTP 错误 / 网络失败 / 超时记 `einvMessage` 并置 rejected;地址或密钥环境变量未配置属配置错误,抛 400 且不改发票状态。配置存 `Setting einvoice:provider {provider, url, secretEnv}`;`secretEnv` 必须以 `EINVOICE_` 开头(防止配成 DATABASE_URL 之类把其它密钥发给外部地址),密钥内容不入库不回传,只回显是否已配置;地址只允许 http(s)。
- **接口**(`/finance/einvoice`,zod 校验,动作写审计 `finance.einvoice.*`):`GET /:invoiceId/payload`(预览 + issues + required + 分档 / 上线日)、`GET ?status&companyId&from&to`(列表 + 各状态计数,只列需要的或已有状态的)读 `finance:voucher:view`;`POST /:invoiceId/submit`、`PUT /:invoiceId/manual {irn, qr?, status: validated|reported|rejected, message?}`(已校验 / 已上报必须有 irn)用 `finance:voucher:manage`;`GET|PUT /provider`、`POST /provider/test` 用 `finance:settings`。只处理销项发票,公司范围同预警;已完成(validated / reported)不能再提交;完成时若发票登记单 `irn` 为空则同步写入。
- **预警第 8 条规则 `einvoice_missing`**(`alerts.ts`):已审批、`einvRequired` 且 `einvStatus` 不是 validated / reported 的销项发票,key = invoiceId。B2B / B2G:开票日起即 warn,超过 7 天 critical;B2C:开票日次日起 warn(24 小时),超过 7 天 critical;rejected 直接 critical;回填完成或档位 / 日期不再需要后随扫描自动关闭。
- **不阻断**:审批、过账流程里没有任何电子发票校验(`ng-einv-test.py` 断言未完成电子发票的发票照样提交并审批通过)。
- **前端**:`EInvoicePanel`(`BizFormPage` 在 `sales_invoice` 上挂载:状态、IRN、antd `QRCode`,问题清单、预览报文 / 提交 / 手工回填)、`EInvoiceListPage`(`/finance/einvoice`,财务「税务」板块)、`EInvoiceSettings`(财务设置新 tab)、税务档案卡加 TIN / RC / VAT 号 / 地址;文案在 `ngpack.ts`。
- 测试:`scripts/ng-einv-test.py`(本机起 mock 接入商,需 `.tmp/restart-test-server.sh` 带 `EINVOICE_TEST_SECRET`)。
- ponytail:①销项发票登记单只有表头,报文只出一行汇总明细;要逐行时从来源单据行带出 ②跳号检测只查前一号是否存在,不同号段并行 / 年度重置编号要按规则细化 ③B2C 的 24 小时按开票日次日起算(开票日无时刻)④提交不因 issues 而阻止,是否接受由接入商 / NRS 校验决定 ⑤webhook 无自动重试 / 轮询回执,pending 靠手工回填或再次提交。

## 18. 业务模块、开通向导、权限简化(2026-11;一期、二期已完成)

用户定:①新建公司时选行业 → 自动推荐模块 → 可自行加减,以后随时调整 ②单人模式**已取消**(见 18.3)③模块停用后历史单据保留、只读可查 ④权限按部门职能 + 岗位职责预推荐。

### 18.1 现状与问题

- 行业是唯一开关:`Org.industries`(7 个值)→ 后端 `DocDef.industry` + `assertIndustry`、前端 `nav.tsx` 的 `board()/only()` + `visibleMenus/groupByNav`、搜索 `search.module.ts`。开了「餐饮」就是整包,不能只要其中一部分。
- 行业值没有单一来源:`iam.module.ts:55` zod 枚举、`OrgPage.tsx:21`、`nav.tsx` 的 SALES/STORE、各 `*.defs.ts` 的 `*_INDUSTRIES` 各写一份。
- 供应链、市场、工资、员工公寓等「通用」功能没有标记,无法关掉(只做咨询的一人公司也会看到库存)。

### 18.2 模块层(一期)

**单一来源** `apps/server/src/core/biz-modules.ts`:`BizModuleDef { key, nameZh, nameEn, requires: string[], industries: string[] /* 推荐来源 */ }` + `INDUSTRY_PRESETS`。前端通过 `GET /iam/biz-modules` 取名称 / 依赖 / 推荐,nav 只写模块 key。

| 类别 | 模块 key | 内容 | 依赖 |
|---|---|---|---|
| 常开(不可关) | — | 总账与资金、组织人事、流程与 OA、消息、合同台账、知识库与 AI、国家包 | — |
| 通用 | `scm` | 采购、库存、调拨、盘点 | — |
| | `market` | 商机、营销活动、客服工单 | — |
| | `payroll` | 工资 | — |
| | `dorm` | 员工公寓 | — |
| 工程 | `eng_project` | 立项、主合同 / 分包、计量结算、变更签证、经营计划、进度、物资计划与领料 | scm |
| | `eng_site` | 施工日志、质量、安全检查 | eng_project |
| | `eng_closeout` | 竣工结算、质保金、成本预算 | eng_project |
| | `eng_resources` | 劳务班组、机械设备 | eng_project |
| 销售 | `sales` | 报价、销售合同、发货、销售退货 | scm |
| | `trade_intl` | 物流跟踪、佣金、出口退税 | sales |
| 制造 | `bom` | 物料清单 / 配方 | scm |
| | `mfg` | 生产工单、领退料、完工入库、MRP、委外 | bom |
| | `mfg_cost` | 报工、成本分摊 | mfg |
| 门店 | `store` | 门店、收款渠道、会员、日结、储值 | scm |
| | `retail` | 价格表、调价促销、门店要货 | store |
| | `catering` | 中央厨房、厨房领用、团餐 | store, bom |
| | `hotel` | 房型、夜审 | store |
| 运输 | `logistics` | 车辆证照、运价、运单派车回单、出车费用、维修保养 | — |

行业推荐(`INDUSTRY_PRESETS`):工程 = eng_* 四项 + market + payroll + dorm;贸易 = sales + trade_intl + market + payroll;制造 = sales + mfg + mfg_cost + payroll;零售 = retail + payroll;餐饮 = catering + payroll;酒店 = hotel + catering + payroll + dorm;运输 = logistics + payroll;新增「通用 / 服务」= 只有常开部分。依赖自动补齐(scm、bom、store 等不用列)。

- **数据**:`Org.modules String[]`(公司);`Org.industries` 保留,只作「选过的行业」用于推荐和展示。迁移:存量公司 `modules` = 其行业推荐的并集 + scm + market + payroll + dorm(保持现有可见范围不变);行业为空的公司(集团 GROUP、初始公司 CO)= 全部模块。管理员「全部公司」照旧不限。
- **后端**:`DocDef.industry` → `DocDef.module`;`assertIndustry` → `assertModule`(同样只拦新建 / 提交 / 下推,查看与审批不受影响 = 停用后历史只读);搜索目录项 `industry` → `module`;登录返回 `company.modules`。保存公司时校验 key 合法并自动补依赖;`iam.module.ts` 的行业枚举改为取 `biz-modules.ts`。
- **停用**:随时可停;入口隐藏、新建被拦,已有单据可查、在途审批照常走完、凭证不动。停用被别的已启用模块依赖的模块时,连同下游一起停,并在界面列出。
- **不做 per-company 初始化**:角色、审批流、科目本来就是全局种子,启用模块不需要再生成数据。
- **前端**:`nav.tsx` 的 `board()/only()` 参数改成模块 key,`industryOn` → `moduleOn`;`visibleMenus / groupByNav / navIndex` 四处调用自动生效。
- **新建公司向导**(替换 OrgPage 的新建公司表单;`CompanyWizard.tsx` + `ModulePicker.tsx`;「新增下级」只建部门,下属公司走向导选上级):①基本信息(名称、编码、国家、本位币)②选行业(可多选,含「通用 / 服务」)③确认模块(按推荐勾好,可加减,依赖自动带上并注明原因,右侧预览菜单)④完成(引导去「岗位与人员」)。公司详情加「模块」页签,与第 ③ 步是同一个组件。
- 回归:`industry-pack-test.py` 改名为 `module-test.py`(覆盖:目录接口、迁移后存量公司可见范围不变、单据拦截、新建按行业推荐、补依赖、停用后可查不可建、未知 key 400、审计增减明细、部门不存模块、`/auth/me` 带模块;测试公司 MODTEST 复用不删);`search-nav-test.py` 改为按模块设置。
- **一期实现要点**(迁移 `20261127300000_biz_modules`):目录在 `core/biz-modules.ts`(18 个模块、8 个行业推荐,含新增「通用 / 服务」),接口 `GET /iam/orgs/biz-modules`;存量公司按**旧行业口径**换算(供应链 / 市场 / 工资 / 员工公寓全开;运输公司保留门店;餐饮公司保留零售;制造公司保留外贸),所以与新建公司的推荐不完全相同;收款单 / 付款单属财务常开,不标模块;登录 `/auth/me` 的 company 带 `modules`;`PUT /iam/orgs/:id` 不传 modules = 保持不变,审计记 `modulesAdded / modulesRemoved`。
- ponytail:①模块只管单据与菜单 / 搜索,行业报表接口(如 `/mfg/mrp`、`/logistics/fleet`)仍只按权限控制,公司未开通时靠菜单隐藏 ②取消了「首次启动弹向导」:初始公司 CO 种子默认全部模块,管理员到组织架构 → 公司 → 业务模块里调整。

### 18.3 单人模式(已取消)

11-27 用户定:与审批 / 内控体系冲突(出纳经办节点、制单人不能自审、结账前凭证须审核等),**不做**,别再提。系统只有多人协作一种模式。

### 18.4 权限简化(二期,已完成)

现状:权限 = 角色权限码并集(`common/auth.ts:103-120`),来源有岗位默认角色(`Position.roleCodes` → `syncPositionRoles` 写入 `UserRole(source=position)`)、直接分配(manual)、兼岗、临时授权(`UserPosition.endDate`);角色编辑页是按模块分组的权限码树 + 数据范围 + 字段权限。功能全,但管理员要懂权限码。

- **三档**:①选岗位就完事(入职只选部门和岗位)②在岗位基础上加减 ③高级(权限码、字段权限、自定义角色,默认折叠,只给安全管理员)。
- **按部门 + 岗位预推荐权限**(用户 11-27 定方向;规则为主、AI 只做名称归类):
  - 部门加 `Org.function`(职能,固定枚举:管理层 / 财务 / 人事行政 / 采购 / 仓储物流 / 销售 / 市场 / 工程项目 / 生产 / 门店 / 车队 / IT / 其他);岗位加 `Position.duty`(职责,固定枚举,如 会计 / 出纳 / 库管 / 采购员 / 店长 / 店员 / 项目经理 / 调度 / 司机 / 计划员 / 人事专员 …)和 `Position.level`(负责人 / 主管 / 专员)。
  - **归类三步**:①名称关键词表(中英文同义词,代码维护)②匹配不到才调 AI,单次调用,只能从枚举里选,输出由代码校验,不合法丢弃 ③界面显示「建议值 + 来源(关键词 / AI)」,人确认后保存。AI 未配置就只走 ① 和手选。
  - **推荐规则表**(代码,`iam/perm-recommend.ts`):(部门职能, 岗位职责, 层级) → 角色 + 数据范围,只取已启用模块的角色;每条推荐带理由(「部门职能 = 财务、岗位 = 出纳 → 出纳角色」)。人人都有 employee;负责人加 dept_manager(本部门及下级)。
  - **不自动生效**:岗位编辑里显示「推荐角色」一键采用;「岗位权限推荐」批量页列出 当前角色 vs 推荐角色 的差异,勾选后应用,写审计;应用前先跑职责冲突检查。组织人员批量导入可带「部门职能 / 岗位职责」列,不带就自动归类后进批量页确认。
  - 以后数据多了再加「同部门同岗位的人通常有什么权限」的同侪推荐与「权限偏离推荐」报表(并入季度复核)。
- **角色编辑改业务语言**:权限树按「业务模块 → 单据 / 页面」分组,只显示中文名称(权限码放提示里),只列已启用模块。
- **权限明细**:`GET /iam/users/:id/effective`:每个权限点、数据范围、字段权限来自哪个角色,角色又来自哪个岗位 / 兼岗(到期日)/ 直接分配;用户管理加「权限明细」抽屉 + 「按他的权限预览菜单」(前端用他的权限集算菜单,不做身份模拟登录)。
- **职责冲突检查**(分配角色 / 改岗位角色 / 采纳推荐时检查):警告类(出纳 + 凭证审核、采购下单 + 入库验收、制单 + 付款);禁止类(三员互斥、安全管理员不能给自己分配角色——现 `assignRoles` 未禁止,顺带修)。规则表写在代码里,不做配置页。
- 以后再做:季度权限复核(部门负责人确认名下人员权限)。
- **二期实现要点**(迁移 `20261127400000_perm_recommend`:`Org.function`、`Position.duty / level`、新系统角色 `purchaser` 采购员):
  - 规则与关键词表 `iam/perm-recommend.ts`(纯函数):职能 13 种、职责 20 种、层级 3 种;英文按整词匹配(kitchen 不命中 it);「Cashier」在财务 = 出纳、在门店 = 收银(职责带 scope);名称去掉层级词与泛称后为空或只剩部门职能词时才按部门默认职责兜底,否则留给 AI / 人工;其他推荐角色已含普通员工权限时不再单列普通员工;角色所属模块表 `ROLE_MODULE`;三员与超级管理员永不推荐,任职人含三员的岗位整行不推荐(推荐 = 现状)。
  - 接口 `iam/perm-recommend.controller.ts`:`GET /iam/perm-recommend`(列表,`system:role:assign`)、`POST .../preview`(岗位编辑页,含冲突)、`POST .../ai-classify`(一次调用,只收枚举 key,结果只是建议不落库)、`POST .../apply`(保存归类 + 默认角色 + 同步任职人,审计 `iam.perm_recommend.apply`);`GET /iam/users/:id/effective`(角色来源:直接分配 / 岗位(主岗、兼岗、截止日)、权限中文名按模块、数据范围、字段权限、冲突)。
  - 职责冲突 `SodService.simulate`(按改动后的角色算受影响用户的最终权限):接入 分配角色(`PUT /iam/users/:id/roles` 改为返回 `{ warnings }`)、改岗位默认角色(`PUT /iam/positions/:id` 返回 `{ synced, warnings }`)、推荐应用;三员两两互斥 = 拒绝,其余 4 条只提示。**不能给自己分配角色、不能改自己任职岗位的默认角色**(超级管理员除外)。
  - 前端:「岗位权限推荐」页 `/admin/perm-recommend`(待确认 / 未归类 / 全部,改归类即后端重算,AI 归类,勾选应用);岗位编辑加职责 / 层级与「推荐角色」卡片;用户管理「权限明细」抽屉(含按他的权限 + 公司模块预览菜单,不做身份模拟);角色权限树只显示中文名,权限码放提示,可搜索(过滤时保留隐藏的已勾选项)。
  - 回归 `scripts/perm-recommend-test.py`(34 项;测试岗位 PRT-POS 建在 MODTEST-D 下复用不删)。
  - ponytail:①内置「财务人员」角色本身同时含出纳与凭证审核、「贸易业务员」同时含下单与入库,所以推荐会带冲突提示——要真正分离需拆这两个内置角色(影响现有测试与演示账号,未动)②岗位任职变更(调岗 / 兼岗分配)没接冲突检查,只在权限明细里显示 ③组织人员批量导入还不能带「部门职能 / 岗位职责」列,导入后到推荐页归类 ④规则表写在代码里,不做配置页。

### 18.5 实施顺序

一期 模块层 + 开通向导 → 二期 权限简化(含按部门 / 岗位预推荐)。ponytail:模块粒度按现有代码文件划分,真实业务落地后再拆或合;前端模块 key 与后端目录各写一份,靠 `module-test.py` 对照。

## 19. 开通引导(首次使用,2026-11)

用户定:登录后不该所有板块揉在一起,应先按流程一步步设置;提供 推荐设置 / 自定义设置 / 以后再设置;板块分「通用板块」(每个行业都用)与「行业板块」(按需选),行业板块建在通用板块之上、数据衔接。

- **状态** `Setting 'setup'`:`{ state: pending | done, mode, skipped[], modulesConfirmed }`。**没有这条 = 已完成**(存量库、演示库不弹);只有 `seed:prod` 全新初始化写 pending,且初始公司 `modules = []`(只有常开功能)。
- **后端** `modules/setup/setup.module.ts`(`/setup/*`,`system:org:manage`):`status`(六步完成情况**按数据判断**:公司有国家与帐套本位币且已改名 / 模块已确认或非空 / 有部门 / 有岗位且都有角色 / 有业务人员且部门负责人齐 / 帐套本位币 + 有资金账户)、`mode`、`step`(以后再做)、`finish`、`reopen`、`company`(改名、国家、本位币、启用期间同步到默认帐套;帐套有凭证后不能改)、`modules`、`templates`(按开通模块推荐部门与岗位,`setup-templates.ts`,带推荐角色、标已建)、`depts`、`positions`(职责 / 层级没填按名称判断并保存,默认角色按 §18.4 规则;无分配角色权限时不写角色)、`person`(建账号 + 主岗 + 可设负责人,返回临时密码)、`leaders`、`admins`(一键建三员,已有人担任的跳过,仅超级管理员)。引导针对第一家顶级公司;子公司用组织架构的「新增公司」向导。
- **通用 / 行业两层**:`core/biz-modules.ts` 加 `CORE_FEATURES`(常开:财务、组织人事、审批流程与 OA、合同台账、消息协同、知识库与 AI)与每个模块的 `linkZh/linkEn`(和其他板块怎么衔接);`ModulePicker` 分「通用板块(常开 + 可选)」「行业板块(按行业分组)」;左侧「业务」空间板块顺序改为 市场运营 → 供应链 → 员工公寓(通用)→ 工程 → 贸易 → 制造 → 门店 → 零售 → 餐饮 → 酒店 → 运输(行业)。
- **菜单模块口径**:`visibleModules()`:选了公司 = 该公司模块;管理员「全部公司」= **各公司模块的并集**(原来是不限制,导致只开工程的公司管理员也看到全部行业板块);`/auth/me` 返回 `modules`,前端菜单 / 搜索 / 工作台 / 发起 / 流程中心统一用 `me.modules`。单据拦截仍按当前公司(`assertModule`)。
- **前端**:`modules/setup/`(SetupPage 选方式 + 六步 Steps,SetupSteps 各步,SetupBanner 未完成时顶部提示、首次未选方式自动跳到 `/setup`);菜单 设置 → 组织与权限 → 开通引导;公司名称 / 模块改动后 `reloadMe` 刷新菜单。
- **推荐开通(2026-12-01,默认入口)**:用户反馈六步引导要填编码、中英文名、逐个加人,「光设置就要好几天」。改为「推荐的先装好,后台可改」(同编码规则的思路):
  - `POST /setup/quick`(公司名称 + 国家 + 行业):本位币按 `core/country.ts`、启用期间 = 本月、模块 = 行业推荐、推荐部门与岗位(带默认角色)一次建好;重复调用只补没建的。`status` 顺带返回 `countries` 供下拉。
  - `POST /setup/people`(粘贴名单批量建人,≤200):岗位不选 = 部门第一个非负责人岗位;选了负责人级岗位且部门没负责人时自动设负责人。整批先校验再建。
  - 完成判断放宽:「人员」有人即完成(缺负责人只计数),「财务底座」帐套有本位币即完成(资金账户等改为「用到时再设」清单)。
  - 前端 `QuickSetup.tsx`:`QuickStart`(一页表单)→ `QuickDone`(结果 + 后台修改入口 + 粘贴名单 / Excel 导入 + 用到再设清单 + 三员可选);六步引导降为「逐项自定义设置(高级)」。
  - **部门 / 岗位 / 人员录入从简**(`core/auto-naming.ts`,开通引导与组织架构 / 岗位 / 用户 / 新增公司后台共用):英文名选填,空 = 存中文名(原英文名是自动跟随的、这次原样带回,改中文名时继续跟随);部门编码不填按编码规则 `dept`(DP001,后台可改),岗位编码不填 = 部门编码-01 顺延;公司编码仍必填。项目、往来单位、合同仍双语(海外业务给集团汇总,见用户 11-28 口径)。
  - 顺带修:组织架构 / 岗位弹窗打开前 `setFieldsValue` 会丢(弹窗 destroyOnHidden,表单未挂载),新增部门过不了校验、编辑弹窗空白;改走 `initialValues`。
- **一次建好集团(2026-12-02,用户定:下属公司独立记账)**:
  - `POST /setup/quick` 加 `subsidiaries[]`(≤20:名称、国家、行业、编码选填):挂在顶级公司下,`core/company.ts createCompanyWithBook` 建公司 + 默认帐套(本位币按各自国家,与组织架构「新增公司」共用);编码不填 = 国家代码 + 两位序号(GH01);部门岗位按**各自行业**推荐,编码加公司编码前缀(`GH01-FIN`、`GH01-FIN-MGR`,模板编码全局唯一,不加会和母公司撞);顶级公司不加前缀(兼容老数据)。重复提交:同一上级下编码相同(没填编码则中文名相同)的沿用,只补没建的;同批编码重复 400。
  - `POST /setup/company-templates {companyId}`:给某家公司按推荐建部门岗位(下属公司加前缀),组织架构「新增公司」向导第 ④ 步勾「同时按推荐建部门与岗位」(默认勾)后调用。
  - `status` 返回 `subsidiaries`(编码、本位币、部门数);前端 QuickStart 加「下属公司(选填)」行(默认带母公司的国家 / 行业),QuickDone 列出各子公司;粘贴名单加「加到哪家公司」,部门只列该公司自己的(避免同名「财务部」认错公司)。
  - 人员的数据隔离沿用 §11:主部门在哪家公司就属于哪家。
- 测试:`scripts/setup-test.py`(34 项,**只对全新库跑**,开头检查状态必须 pending);`.tmp/setup-test-run.sh` 起临时 pgvector 容器(5499)+ 后端 3102,跑完删容器。推荐开通另有 `scripts/quick-setup-test.mjs`(24 项,同样只对全新库跑)。
- ponytail:①引导只管一家顶级公司及其直属下属公司(推荐开通可一并建;更深层级用组织架构「新增公司」) ②工资档案、各行业专属资料(门店、车辆、宿舍、BOM)不在引导里,财务底座一步只列入口 ③推荐部门是常见通用名称,真实组织请在引导里改名。

## 20. 合同商法(2026-11,用户定稿)

**定位**:合同是公司经营的入口,所有行业都要用。业务菜单分区:综合 → 财务 → **合同商法** → 通用 → 行业。
板块内:合同发起(合同审批单)、我的合同台账、合同范本库、授权委托。

**一张合同表单,类型驱动**
- 第一栏「合同类型与范本」:合同类型(可维护清单 ContractType)→ 是否涉及金额(支付义务)→ 是否套用范本 → 选用范本(只列该类型的现行范本,可下载)。
- 选定类型后才显示该类型的专属栏目(施工:承包方式 / 工期 / 预付款 / 进度款 / 质保金 / 履约保函;销售:交货条款 / 付款方式 / 检验 / 质保;租赁:租赁物 / 租期 / 租金 / 押金……)。
  引擎 showWhen 扩展 `in`(类型属于某几种时显示)。
- 合同类型清单按公司开通模块增删(类型挂 module;通用类型不挂,永远显示,宁全勿缺)。

**推不推财务只看「是否涉及金额」**
- 有金额:必填合同额 / 币种 / 收付方向 / 收付款节点;审批通过后推送财务:收付款计划(进资金计划与预测)、付款 / 收款须关联合同;
  施工 / 分包 / 销售 / 采购类另下推业务执行单(主合同 / 分包合同 / 销售合同 / 采购订单),已填信息带过去,明细在执行单导入。
- 无金额(框架、合作、备忘录、NDA、授权委托):审批 + 签订备案即结束,不进财务。

**现行合同额 = 原合同额 + 生效补充合同(可增可减)+ 变更签证(施工类)**,是财务收付上限
- 少付:允许(义务未完)。
- 付款超额:拦截,提示发起补充合同;公司可配小额容差(汇率尾差 / 手续费),容差内放行须填原因。
- 收款超额:照收,超出部分记「超收待处理」,台账标红 + 财务预警,后续补充合同或退款。
- 补充合同:从台账对原合同发起,整份带入原合同数据(原值只读),只改变化部分,补充原因必填;生效后更新现行合同额 / 到期日与财务计划;原合同下列出全部补充记录(版本历史)。

**我的合同台账**(默认本人发起;法务 / 管理者按数据权限)
页签:草稿 / 待我修改、审批中(当前节点、处理人、停留天数)、已完成、已推送财务(合同额 / 已收付 / 未收付)、已停止。
- 从未审批通过的(草稿 / 撤回 / 退回 / 驳回):发起人可删除(审批意见入审计日志);引擎 remove 放宽到这些状态。
- 审批通过过的:**永不删除**,只能「停止合同」。
- 审批中:发起人随时撤回(引擎已有)。

**停止合同**:简单审批单(发起人 → 部门负责人 → 法务 → 财务);填停止原因、日期、终止协议附件、终止结算金额、差额处理(对方退还 / 我方补付 / 无)。
通过后:合同状态「已停止」永久留存;财务未执行的收付计划收回作废;已发生收付不动;差额生成待退 / 待补付;已下推的业务单关闭。

**合同范本库**:所有人可浏览下载;上传 / 修改 / 停用需「合同范本管理」权限(legal:template:manage)。
范本按合同类型归档,带语言、版本、状态(待律师审核 / 现行 / 已废止);合同发起只能选现行范本。
系统起草的初稿一律「待律师审核」;FIDIC 等有版权的标准条件由公司自行上传正版。

**分阶段**:① 分区 + 合同类型清单 + 范本库 + 合同发起第一栏 ② 类型专属栏目 + 是否涉及金额 ③ 我的合同台账 + 删除规则 ④ 推送财务 + 业务单下推 ⑤ 补充合同 + 停止合同 ⑥ 范本初稿。

## 21. 权限分层与「设置」空间(2026-11,用户定稿)

**三层**:① 通用 —— 全员都有(普通员工基线);② 岗位 —— 按模块各司其职(部门职能决定能拿哪些模块,如人事不能有财务权限),模块内按岗位层级,只有高层级岗位才有该模块的设置权限;③ 系统级 —— 管理员。

**「设置」空间与「业务」同结构**(第 1 步,已完成):左侧图标栏「设置」的二级菜单按业务的分区 / 板块分类(综合 · 财务 · 合同商法 · 市场运营 · 供应链 · 行业),每个板块只放该模块的设置页(基础资料维护、参数配置),最后是「系统」分区(组织、用户、角色、审计、流程、编码、打印、主题、AI、集成、维护)。业务板块里只留办业务的页面;没有任何设置权限的人整个「设置」图标不出现(个人设置在头像菜单,不受影响)。

- **单一来源**:设置页写在业务板块 / 分组的 `settings` 里(`web/src/modules/nav.tsx`),由 `settingsFromBiz` 自动生成设置空间的对应板块。板块名称、图标、模块标记取自业务板块,分组上的模块(宿舍、工程资源)下放到设置页——行业 / 模块开通与业务同口径,不会出现两边不一致。
- **自检**:`pnpm nav:check`(`web/scripts/nav-check.tsx`):设置页与声明位置一一对应、模块 key 都有效、遍历全部模块组合(2^18)验证「设置页可见 ⇔ 所属业务板块 / 分组已开通」、设置页不在业务菜单重复、每页有权限要求、普通员工(种子 EMP)设置空间为空。改 nav.tsx 的板块、模块或 settings 后必跑。
- **设置页的菜单权限 = 维护权限**(与 `masterdata/entities.ts` 的 managePerm 一致,另要求 `masterdata:view`,即页面路由的要求,菜单字段 `alsoPerm`);网址不变,单据里的下拉选择不受影响。
- 留在业务里的资料页:往来单位、物料、项目档案(业务人员日常要查)、会员(店员日常维护)、期初余额(凭证审核权限办理)。

**② 每个模块一个设置权限**(已完成):`finance:settings`(含币种与汇率)、`scm:settings`(仓库、期初库存)、`eng:settings`(班组、设备)、`store:settings`(门店、收款渠道)、`retail:settings`(上下限)、`payroll:settings`(工资参数、档案;生成 / 发放 / 银行文件仍是 `payroll:manage`)、`legal:template:manage`、`catering|hotel|dorm|logistics:master:manage`,名称统一「××设置(…)」;基础资料实体 `managePerm` + `manageByPermOnly`,只看所属模块权限;`masterdata:manage` 只剩往来单位 / 物料 / 项目档案。顺带修复:基础资料模板下载 / 导入 / 删除原写死要求 `masterdata:manage`,模块权限持有人用不了。迁移 20261128600000 让原持有人自动获得新权限(系统管理员不再能改币种与汇率,归财务设置)。测试 `scripts/module-settings-test.py`。

**③ 设置包 + 跨模块护栏**(已完成):各模块设置权限从业务角色里拿出,单独成 6 个设置包角色(`finance_settings` / `hr_settings` / `scm_settings` / `eng_settings` / `store_settings` / `fleet_settings`,数据范围 self);岗位推荐规则(`perm-recommend.ts` RULES)只给该职能部门 `head` / `supervisor` 层级推荐设置包。跨模块护栏 `ROLE_FUNCTIONS` + `crossModuleRoles`:业务角色 / 设置包只能给对应职能部门的岗位,接在 `SodService.simulate`(block 级,覆盖手工分配角色、改岗位默认角色、应用推荐三条路径)与 `assertPositionRolesFit`(新建 / 修改岗位、岗位换部门、应用推荐时按部门直接判断,含无人任职的岗位);本人部门 = 主部门 + 兼职部门 + 在任岗位(兼岗 / 临时授权)所在部门,所以例外走兼岗。部门未归类职能时不拦;通用角色(普通员工、部门经理、公司领导、三员)与自定义角色不限。迁移 20261128700000 让原持有财务人员 / 人事专员 / 门店店员 / 车队调度的人带上对应设置包(不丢能力),收窄到负责人 / 主管由管理员在岗位权限推荐页确认。测试 `scripts/perm-tier-test.py`。盘点数据见 `.tmp/perm-inventory/`(227 个权限码;`legal:template:manage` / `data:center` / `ask:use` 无角色持有;`expense:view_all` 不在权限目录)。

**「录入」空间**(2026-11,用户定):原始数据(基础资料)的增删改从「设置」与「业务」里拿出来,左侧新增「录入」,同样按业务分区 / 板块结构(随开通行业显示)——会计科目、资金账户、币种与汇率、日期汇率、税码、合同类型、工资档案、宿舍房间、往来单位、项目档案(各行业通用,放「市场运营 → 市场与客户」)、物料、仓库、劳务班组、机械设备、门店、收款渠道、上下限、餐标、房型、车辆、证照、运价。菜单只给有对应维护权限的岗位管理人员(设置包),其他人照样能在填单时选用这些资料、只是不能改;会员档案是店员日常登记,留在「业务」。「设置」只剩参数配置(财务设置与对接、国家包参数、工资设置)与系统管理。实现:`settings` 声明里给原始数据页标 `entry: true`(`mdSet` 默认带),`spaceFromBiz(BIZ_MENUS, 'entry' | 'settings')` 分别生成两个空间(板块 key 前缀 `ent-` / `set-`);`pnpm nav:check` 同时校验两个空间的联动、权限与普通员工不可见。

**业务分区调整**(2026-11,用户定):取消「通用」分区,市场运营、供应链各成独立分区,与合同商法平级——分区依次为 综合 / 财务 / 合同商法 / 市场运营(板块「市场与客户」)/ 供应链(板块「采购与库存」)/ 行业;录入、设置两个空间随之同结构。切换左侧图标进入另一个空间时,二级菜单的板块默认全部收起(`layout/navOpen.ts` 清掉该空间记住的展开状态;只有一个板块的空间仍默认展开)。

**「数据」空间**(2026-11):左侧图标栏「业务」与「设置」之间新增「数据」,放数据中心、数据分析、查数、自然语言查数,每页单独授权(`data:center` / `analytics:view` / `ask:use`),一项都没有的人图标不出现。内置「部门经理」「公司领导」默认带这三个权限(迁移 20261128500000_data_space),岗位权限推荐据此推荐给负责人层级 / 公司领导,管理员确认后生效、可改。看数范围取角色数据范围(资源 `data_center`,未单独设置时用角色默认):数据中心 `DataCenterService.viewerDepts` 统一算范围,六个页签与概览积压都按范围统计(流程实例经里程碑部门过滤),非管理员不能指定别的公司;报表订阅推送用 `loadAuthUser`(从登录守卫抽出的共用函数)按订阅人当时的权限与范围统计,无权限不推送。测试 `scripts/data-space-test.py`。

## 22. 核心框架体检(2026-11-29,用户定方向:核心只做核心,行业 / 国家落地以后做)

**判断标准**:行业模块只能通过公开扩展点接入核心;删掉任一行业模块目录,核心仍能编译运行。用 import 统计 + 单据编码 grep 检查(不通读代码),复查命令见下。

| 发现 | 位置 | 结论 / 处理 |
|---|---|---|
| **记账规则集中在财务核心** | `finance/posting.ts` 的 `POSTING_RULES`(16 种行业单据:生产 / 门店 / 运输 / 餐饮 / 工程) | 系统级问题:加行业要改财务核心。改为注册制——核心只按编码找规则、执行、校验借贷平衡,规则搬回各模块自行注册(逻辑不改,只搬家)。✅ 2026-11-29 完成:`registerPostingRule`(重复注册报错),21 条规则搬到 `mfg|store|logistics|catering|eng.posting.ts`,由各模块 `*.module.ts` 顶部 side-effect import 注册;逐条比对函数体一致,财务 / 生产 / 门店 / 运输 / 餐饮 / 工程 / 资金计划 / 零售测试与改前一致。**新行业要记账:在本模块写 `xx.posting.ts` 注册,别再往 finance/posting.ts 加** |
| 核心反向引用行业 3 处 | `masterdata/entities.ts` → logistics 枚举;`trade/trade-loop.defs.ts` → `retail/applyRequisitionTransfer`;`trade/trade.defs.ts` → `engineering/contract-code` | 共用的挪进核心,或改走事件。✅ 2026-11-29 完成:项目-合同编码挪到 `docengine/contract-code.ts`(公共编码体系);基础资料新增 `registerEntity`,车辆 / 证照 / 运价由 `logistics/logistics.entities.ts` 注册;调拨单开放 `registerTransferHook`,零售挂「按调拨回写要货单」。**新行业的基础资料 / 调拨联动照此注册,核心不 import 行业** |
| 行业互相引用 5 处 | catering → retail / manufacturing;store → retail / manufacturing;manufacturing → engineering | 餐饮复用生产配方等属合理依赖,在 `biz-modules.ts` 的 requires 里声明一致即可;manufacturing → engineering 已随 ② 消除(合同编码移到 docengine) |
| 其他写死行业编码的核心文件(各 1–2 处) | finance/voucher.service、analytics、oa.defs、fund-plan、contracts、iam/perm-recommend | 随 ① ② 顺带核对 |
| 缺核心能力:自定义字段 | — | ✅ 2026-11-29 完成,见下「自定义字段」 |
| 测试脚本过期 3 个 | `reconcile-test.py`、`eng-resources-test.py`、`trade-loop-test.py` | 11-28 权限分层后仓库需「供应链设置」、班组 / 设备需「工程设置」,脚本仍用旧账号 → 403 中途退出。✅ 已改为准备数据用 admin(权限断言未动) |

**自定义字段**(迁移 `20261129100000_custom_fields`、`20261129110000_custom_field_layout`):
- 定义表 `CustomField`(docType + key `cf_N`,类型 / key 建好不改,只停用不删;布局 section / afterKey / span);值存各单据表 `custom` JSONB 列(87 张带单号的单据表),停用字段旧值保留。
- 服务 `core/custom-fields.ts`(核心全局模块,进程内缓存,改定义即 reload);启动时按 Prisma 元数据判断哪些单据表有 `custom` 列,没有的不开放。
- 单据引擎只在「按字段展示」处并入(`withCustom`):meta(表单 / 列表 / 打印)、导出、全局检索、AI 描述、修改留痕;取值在 `serialize` / `facts` 展开成 `cf_` 键,审批条件可用数字 / 金额 / 下拉 / 是否。**不要用 withCustom 拼数据库查询**(问数、列表关键词仍用原 def)。保存在 `build` 末尾按定义校验写入 `custom`;所在区块按 showWhen 隐藏时不校验必填(`whenHolds` 与前端 `fieldShown` 同规则)。
- 接口 `/custom-fields`(权限 `system:customfield`,默认 sysadmin):doc-types / layout / 列表 / 新增 / 修改;前端「设置 → 系统管理 → 自定义字段」。测试 `scripts/custom-field-test.py`。
- ponytail:多实例部署时其他实例的定义缓存要重启或 reload;暂不支持自定义字段的字段权限与列表页关键词筛选。

复查(在 `apps/server/src`):
- 核心 → 行业:`grep -rhoE "from '\.\./(catering|hotel|logistics|retail|store|manufacturing|engineering)/" core common modules/<非行业模块>`
- 写死的行业单据编码:`grep -rlE "'(night_audit|daily_settlement|production_order|owner_measurement|…)'" core common modules | grep -v -E "^modules/(行业目录)/"`

## 23. 行业包(2026-11-30,设计见 INDUSTRY-PACKS-DESIGN.md,新增行业步骤见 NEW-INDUSTRY-GUIDE.md)

- **目录约定**:行业 = `apps/server/src/modules/<包名>/`(含 `pack.ts`)+ `apps/web/src/modules/<包名>/`(含 `pack.tsx`)+ `prisma/<包名>.prisma` + 语言包 / 手册 / 测试脚本;包名 = 目录名,前后端 `key`、`sort` 一致。
- **清单**:服务端 `registerPack`(模块、行业、部门职能、岗位职责、内置角色、推荐规则、给核心角色加权限的 `grants`、`nest`),启动时最先加载;前端 `FrontPack`(路由、菜单板块、单据同义词、详情页面板、无布局页面)。
- **注册接口**:单据 `engine.register`、记账 `registerPostingRule`、基础资料 `registerEntity`、提醒 `reminders.register`、调拨钩子 / 门店取价 / 发货追加下推 `registerTransferHook` / `registerStorePriceResolver` / `registerExtraPush`、外币敞口 `registerFxExposureSource`、财务 `registerFundSource`(收付款来源)/ `registerAccountKeys`(科目键)/ `registerBudgetDoc`(预算占用单据)/ `registerFundPlanSource`(资金计划合同类型)/ `registerProjectKind`(项目类型:选项名称与顺序、立项单可选、折旧 / 人工科目)/ `registerContractKind`(合同台账来源与合同类型业务单选项)/ `registerExtraFields`(给核心单据追加表头字段)/ `registerDocHints`(AI 填单提示)/ `registerCodeRule`(编码规则)/ `registerEntity` 的 `refType` / `lookup` / `nameOf` / `validate`(单据引用、下拉、校验)/ 前端 `registerRefKinds`(引用类型显示)/ `registerExtraPush` 的 `before` 锚点 / `registerPostingRule` 的 `replay` / `defaultEnabled` 选项 / `registerProjectKind` 的 `expenseToContractCost` / `registerStockAccount`(存货对账科目)/ `registerMessages`(服务端文案,各包 `*.messages.ts`)/ `IndustryPack` 的 `workflows`(审批流模板)、`grantScopes` / `grantFieldPerms`(核心角色的数据范围与字段权限)、`setupTemplates`(开通引导部门模板)、`rules` 的 `fallbackFor`(并入核心推荐规则)/ 前端 `FrontPack.fieldRenderers`(单据 json 字段专用编辑器)/ `FrontPack.linePrices`(明细单价预填)与 `modules/<包>/i18n.ts`(行业语言包,与 `i18n/packs/*.ts` 同格式、同名命名空间深度合并);行业只写自己目录,核心不写 `if (行业)`。
- **依赖方向**:行业 → 核心(随意用)、行业 → 行业(`modules[].requires` 声明);**核心不准 import 行业目录**。
- **现有 8 个行业包**:engineering 10、trade_intl(外贸)20、manufacturing 30、store 35(门店底座)、retail 40、catering 50、hotel 60、logistics 70;核心行业只剩 `general`。
- **核心通用模块**:scm(供应链)、sales(销售)、market(市场运营)、payroll(工资)、dorm(员工宿舍)、bom(物料清单 / 配方)。多个行业共用的东西回核心(BOM、宿舍),只有一个行业用的留在行业包。
- **自检**:`pnpm pack:check`(核心不引用行业目录、前后端清单一致)、`pnpm pack:check --drill [包名]`(逐个删行业目录,核心 `tsc` 仍须通过;连带删除依赖它的行业)、`pnpm nav:check`(菜单与模块标记)。
- 仍直接认行业单据编码 / 表的核心代码(不 import、不影响演练)汇总在设计文档「残留耦合汇总」,是下一步解耦清单。

## 24. 车辆管理与用车申请(2026-12,核心通用模块 `vehicle`)

**背景**:原来车辆档案 / 证照只在运输行业包里,而且每辆车都必须挂车队和经营项目,公司的行政用车装不进去;OA 没有用车申请;工程的机械设备台账和车辆没有关联。用户定:用车分**乘用车**和**运输车**两类,工程行业的运输车还要和设备管理关联。

- **车辆档案挪进核心**:`Vehicle`、`VehicleLicense` 两张表从 `logistics.prisma` 移到 `schema.prisma`(表名和列不变,不搬数据);实体注册、编码规则 `vehicle`、证照与保养到期提醒、车型 / 证照类型等选项从 `modules/logistics/` 搬到 `modules/vehicle/`。运输包改为引用核心,`biz-modules.ts` 里 `logistics.requires = ['vehicle']`。维修保养单 `vehicle_service` 带记账规则,**仍留在运输包**。
- **新增列**:`Vehicle.category`(passenger 乘用车 / transport 运输车 / special 特种车,存量默认 transport)、`Vehicle.projectId` 改为可空(运输包出车单据仍要求运输车有经营项目,在运输包自己校验)、`Vehicle.fixedAssetId`(自有车关联固定资产卡片);车型补 sedan 轿车 / suv / mpv 商务车。`Equipment.vehicleId`:工程设备台账可关联车辆档案,证照和保养在车辆档案里管,台班成本照旧在设备里算,同一辆车不用填两遍。
- **用车申请 `vehicle_request`**(YC,权限 `vehicle:yc`,模块 vehicle):申请人填类别、起止时间、出发地 / 目的地、是否要司机、事由;乘用车必须填乘车人数,运输车必须填货物(重量、关联项目选填)。流程 = 部门负责人审批 → **派车**(经办节点,默认岗位「车辆管理员」;填车辆、司机;校验车辆在用、类别相符〈特种车可派给运输申请〉、同一辆车时间段不能和别的已派单重叠;记出车里程)→ **还车登记**(经办节点,发起人;填回场里程〈不能小于出车里程〉、油费、过路费、其他费用;回写车辆当前里程取大值)。
- **派车看板** `/vehicle/board`:按类别列车辆、当前和未来 7 天的已派用车、证照 30 天内到期;**用车统计** `/vehicle/usage?period=`:按车辆 / 项目汇总次数、里程、费用。
- **权限**:`vehicle:yc:view/create`(员工都能申请)、`vehicle:report:view`(看板与统计)、`vehicle:master:manage`(车辆档案与证照,原 `logistics:master:manage` 管车辆的部分改为它;运输包的调度角色同时授予)。新内置角色 `vehicle_admin` 车辆管理员 = 看板 + 设置 + 派车。
- **模块**:`vehicle` 归「通用」组,所有行业推荐(通用 / 服务除外);迁移把 `vehicle` 加进所有存量公司。
- ponytail:①油费过路费只登记、做统计,**不出凭证**——实际付钱走报销单,避免重复记账;要做「按里程 / 台班自动分摊到项目」时在还车节点 onDone 里加记账规则 ②派车不改 `Vehicle.status`(运输包的出车状态各管各的),冲突只靠用车申请之间的时间重叠检查;运输包运单不检查行政用车的占用 ③不做车辆预约日历拖拽。

## 25. 考勤(2026-12,核心通用模块 `attendance`)

**背景**:原来只有请假 / 出差单走审批,不扣工资;工资只看入离职日期。借鉴钉钉 / 企业微信的「考勤组」模型,考勤机选尼日利亚常见的 ZKTeco(导出 AC-No. + 时间)。

- **考勤组 `AttendanceGroup`**(基础资料,权限 `attendance:master:manage`):所属公司、上下班时间、午休分钟、迟到 / 早退宽限分钟、超过多少分钟算旷工半天、工作日(ISO 周一 = 1 … 周日 = 7)、适用部门(含下级部门)与人员(点名的人员优先于部门)、是否允许网页打卡、是否要求定位与打卡点(经纬度 + 半径米)。一人只能属于一个考勤组(按人员点名的不能在两个组里)。
- **节假日 `AttendanceHoliday`**:日期 + 类型(holiday 放假 / workday 调休上班)+ 名称 + 所属公司(空 = 所有公司)。尼日利亚的伊斯兰节日每年由政府临时公布,所以手工维护,不内置日历。
- **打卡记录 `AttendancePunch`**:人员 + 时刻 + 来源(device 考勤机 / web 网页 / mobile 手机定位 / correction 补卡)+ 机器号、经纬度;同一人同一时刻唯一,1 分钟内重复打卡不另记。来源:①网页 / 手机打卡 `POST /attendance/punch`(要求定位的考勤组校验距离)②考勤机导出的 CSV / Excel 导入(按员工编号 empNo,其次登录账号匹配;返回导入数、重复数、对不上的号)③补卡单审批通过生成。
- **补卡申请 `attendance_correction`**(BK)、**加班申请 `overtime_request`**(JB):前者审批通过写一条 correction 打卡;后者按日历自动判定工作日 / 休息日 / 节假日加班,选「付加班费 / 调休」,只有付加班费的计入工资。已结账月份不能再提交这两种单。
- **每日判定**(纯函数 `attendance.calc.ts`,按业务时区 BIZ_TZ):工作日 = 考勤组工作日,节假日表覆盖(放假 → 休息,调休上班 → 工作日);入职前 / 离职后不计。请假(已审批)/ 出差(已审批)按 12:00 分上下半天覆盖;没覆盖的部分:无打卡 = 旷工,只有一次打卡 = 缺卡(只计次数,不扣钱,让员工补卡),首次打卡晚于上班 + 宽限 = 迟到,末次早于下班 − 宽限 = 早退,迟到或早退超过阈值改算旷工半天。半天假那天不判迟到早退。假别带薪与否:事假不带薪,其余带薪(常量表,ponytail)。
- **月结**:`GET /attendance/monthly?period=` 按需计算;HR `POST /attendance/close` 把当月结果快照进 `AttendanceMonth`(应出勤、实出勤、迟到次数 / 分钟、早退、缺卡、旷工天数、带薪 / 不带薪假、出差天数、三类加班小时、每日明细),`AttendancePeriod` 记结账状态;反结账在该期间已有审批通过的工资表时拒绝。
- **接工资**:`PayrollParams.attendance`(计薪天数口径:当月应出勤 / 固定 21.75;每天小时数 8;加班倍率工作日 1.5 / 休息日 2 / 节假日 3;是否扣缺勤)。生成工资草稿时若该月已结账,每行带出应出勤、不带薪天数(旷工 + 事假)、三类加班小时;保存时服务端算:日薪 = (基本 + 住房 + 交通 + 其他津贴) ÷ 计薪天数,缺勤扣款 = 日薪 × 不带薪天数(不超过固定工资);时薪 = 基本 ÷ 计薪天数 ÷ 每天小时数,加班费 = 时薪 × Σ(小时 × 倍率)。缺勤扣款按比例减少养老金 / NHF 的计算基数,加班费进应发与计税、不进养老金基数。
- **权限**:`attendance:punch`(全员)、`attendance:bk:*`、`attendance:jb:*`(全员可申请)、`attendance:report:view`(考勤报表)、`attendance:manage`(导入打卡、结账 / 反结账)、`attendance:master:manage`(考勤组、节假日)。
- ponytail:①一个考勤组一个班次,不做排班表 / 轮班 / 跨零点夜班 ②调休加班不记余额 ③缺卡不扣钱 ④考勤机只做文件导入,ZKTeco ADMS 实时推送(`/iclock/cdata`)以后再接 ⑤全公司一个业务时区(同 biz-date.ts)⑥请假 / 出差单要到最后的销假 / 销差节点办完(status = approved)才覆盖考勤,没销假的日子显示旷工——结账前人事在报表里能看到,也倒逼员工销假 ⑦考勤组「启用」不重查人员冲突,一人落在两个启用组时按组编码先到先得。

**实现记录(2026-12-03)**
- **迁移** `20261203200000_attendance`:7 张新表(`AttendanceGroup` / `AttendanceHoliday` / `AttendancePunch` / `AttendancePeriod` / `AttendanceMonth` / `AttendanceCorrection` / `OvertimeRequest`)+ `PayrollLine` 加 `shouldDays`、`unpaidDays`、三类加班小时、`absenceDeduction`、`overtimePay`;数据部分:存量公司开通 `attendance`;有 `hr:leave:create` 的角色补打卡 / 补卡 / 加班权限;有 `hr:leave:view` + `hr:employee:manage` 且请假数据范围不止本人的角色(内置人事专员)补 `attendance:report:view`、`attendance:manage`,并把请假单的数据范围同样给补卡 / 加班单;`hr_settings` 补 `attendance:master:manage`;默认审批流 `attendance_correction`、`overtime_request`(部门负责人)。种子里同步。
- **代码**:`modules/attendance/` = `attendance.calc.ts`(每日判定纯函数)、`attendance.service.ts`(取数与月度计算、打卡、导入、结账 / 反结账)、`attendance.defs.ts`(补卡 BK / 加班 JB 两个 DocDef)、`attendance.entities.ts`(考勤组、节假日基础资料)、`attendance.module.ts`、`attendance.messages.ts`;前端 `modules/attendance/MyAttendancePage.tsx`、`AttendanceReportPage.tsx`,词条 `i18n/packs/attendance.ts`,工资设置页加「考勤接工资」一组。
- **接口**:`POST /attendance/punch`(`attendance:punch`)、`GET /attendance/my?period=`、`GET /attendance/monthly?period=`(`attendance:report:view`)、`GET /attendance/daily?period=&userId=`、`POST /attendance/close`、`POST /attendance/reopen`、`POST /attendance/punches/import`(`attendance:manage`;multipart 字段 `file`,CSV / xlsx)。考勤组与节假日走通用基础资料接口 `/masterdata/admin/attendance-group`、`attendance-holiday`。
- **口径补充**:①考勤、结账、节假日都按**考勤组所属公司**(`AttendanceGroup.orgId`,新建时默认当前公司)归属;补卡 / 加班的「已结账」校验按申请人的考勤组公司 ②结账要求期间已结束;未来 / 今天的日子状态 `na`,应出勤天数仍按日历算全月 ③出差含境内出差与因公出国,取状态 `approved`(审批环节通过即算,不等销差) ④导入时间无法识别的行单独计入返回的 `invalid`;导入不拦已结账月份 ⑤相邻 1 分钟内的刷卡按一次算 ⑥反结账拒绝条件 = 该期间有审批通过的工资表,其制单部门属本公司,或工资行含本月快照里的人员 ⑦基础资料框架的 `validate` 增加第二个参数 `{ db, id }`(局部修改时合并原值做跨字段校验),基础资料多选字段可带 `ref`(考勤组的适用部门 / 人员)。
- **测试**:`scripts/attendance-calc-test.ts`(判定纯函数,`cd apps/server && BIZ_TZ=Africa/Lagos npx tsx ../../scripts/attendance-calc-test.ts`)、`scripts/attendance-test.py`(端到端 114 项,含导入、判定、补卡 / 加班、网页打卡、结账、接工资公式与凭证平衡、权限);`module-test` 的推荐模块断言同步加上 attendance。
