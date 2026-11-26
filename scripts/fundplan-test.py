#!/usr/bin/env python3
"""资金计划 / 预算控制端到端测试(只用标准库)

用法:python3 scripts/fundplan-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动(默认 http://127.0.0.1:3101/api),数据库容器 ai-erp-db 在本机(见 sql())。
可重复运行:每次新建带时间标签的销售合同(留作演示数据,与其他回归一致);
  结束时(finally)还原:合同收付款计划清空、财务设置 budget 改回原值、本次建的部门预算设为失效(isActive=false)、
  测试报销单撤回并删除、本脚本临时补的 dept_budget 审批流删除。
说明:
  - 种子数据没有给 dept_budget 配审批流(提交报「未配置审批流程」),脚本发现缺流程时直接写库临时补一条(财务审核),结束时删除。
  - 项目成本预算用例(④)每次新建一个工程项目 + 已批成本预算(留作演示数据,与 eng-closeout-test.py 一致)。
覆盖:
  ① 合同收付款计划:结构 / 模板生成 / 保存 / 超额拦截 / 收款后按到期先后冲抵 / 权限 / 审计日志
  ② 资金预测:栏数 / 每币种五类 × 栏 / 期末余额滚动 / 合同计划未收部分落栏 / 权限
  ③ 部门费用预算 + 超支拦截(stop / warn / none)、预算执行表、单据预算占用、预算调整换版、预算单校验
  ④ 项目成本预算控制:超成本项预算的报销单提交被拒
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TODAY = date.today().isoformat()
YEAR = date.today().year
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def ok(res):
    status, body = res
    if status >= 400:
        raise RuntimeError(f"HTTP {status}: {body.get('message')} {body.get('data')}")
    return body["data"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def rejected(name, res, text):
    """断言请求被业务规则拦截:HTTP 400 且提示里含关键词"""
    status, body = res
    check(name, status == 400 and text in str(body.get("message")), f"{status} {body.get('message')}")


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-F", "|", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "sunjiu", "zhaoliu"]}
APPROVERS = ["lisi", "zhaoliu", "wangwu", "qianqi", "zhoushi"]


def approve_all(path, candidates=APPROVERS, max_rounds=6):
    """反复让有待办的人审批,直到流程结束;path 为单据详情路径(/biz/<类型>/<id> 或 /expense/claims/<id>)"""
    for _ in range(max_rounds):
        moved = False
        for u in candidates:
            status, res = call("GET", path, T[u])
            if status != 200:
                continue
            task = res["data"]["actions"]["approveTaskId"]
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def get(doc_type, doc_id, user):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def new_doc(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]


def run_biz(doc_type, doc_id, user):
    """提交并走完审批,返回已审批的单据"""
    ok(call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []}))
    approve_all(f"/biz/{doc_type}/{doc_id}")
    return get(doc_type, doc_id, user)


def r2(v):
    return round(v + 1e-9, 2)


# ---------------- 报销单 ----------------

CLAIM_DEFAULTS = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))
DEPT = CLAIM_DEFAULTS["deptId"]
COMPANY = CLAIM_DEFAULTS["companyId"]
claims = []  # 测试报销单 id,结束时撤回并删除


def new_claim(account, amount, reason, project_id=None):
    line = {"accountCode": account, "currency": "CNY", "amount": amount, "description": "预算测试", **({"projectId": project_id} if project_id else {})}
    c = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": DEPT, "claimantId": CLAIM_DEFAULTS["claimantId"], "attachmentCount": 1, "reason": f"{reason}{TAG}", "lines": [line]}))
    claims.append(c["id"])
    return c["id"]


def drop_claim(claim_id):
    """撤回(审批中的)并删除"""
    call("POST", f"/expense/claims/{claim_id}/withdraw", T["zhangsan"], {})
    call("DELETE", f"/expense/claims/{claim_id}", T["zhangsan"])


def execution_row(account):
    rows = ok(call("GET", f"/finance/budget/execution?fiscalYear={YEAR}", T["wangwu"]))["rows"]
    return next((r for r in rows if r["deptId"] == DEPT and r["accountCode"] == account), None)


# ---------------- 财务设置 ----------------

settings_resp = ok(call("GET", "/finance/settings", T["wangwu"]))
ORIG_SETTINGS = settings_resp["settings"]
ORIG_BUDGET = ORIG_SETTINGS["budget"]


def set_budget(**kw):
    """改财务设置 budget(其余字段原样回写)"""
    cur = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]
    ok(call("PUT", "/finance/settings", T["wangwu"], {**cur, "budget": {**cur["budget"], **kw}}))


# ---------------- 部门费用预算 ----------------

budgets = []  # 测试建的 dept_budget id,结束时置为失效
flow_added = False


def budget_body(lines, currency=None, version="回归"):
    b = ok(call("GET", "/biz/dept_budget/defaults", T["wangwu"]))
    b.update({"deptId": DEPT, "fiscalYear": YEAR, "version": f"{version}{TAG}", "lines": lines, **({"currency": currency} if currency else {})})
    return b


def budget_line(account, monthly, control="year"):
    return {"accountCode": account, "control": control, **{f"m{i}": monthly for i in range(1, 13)}}


def approved_budget(lines, version):
    bid = ok(call("POST", "/biz/dept_budget", T["wangwu"], budget_body(lines, version=version)))["id"]
    budgets.append(bid)
    return run_biz("dept_budget", bid, "wangwu")


def budget_validation(lines, currency=None):
    """保存 + 提交预算单,返回第一个失败的响应(都成功则返回提交的响应);草稿用完即删"""
    s, r = call("POST", "/biz/dept_budget", T["wangwu"], budget_body(lines, currency, version="校验"))
    if s >= 300:
        return s, r
    bid = r["data"]["id"]
    res = call("POST", f"/biz/dept_budget/{bid}/submit", T["wangwu"], {"ccUserIds": []})
    if res[0] < 300:
        call("POST", f"/biz/dept_budget/{bid}/withdraw", T["wangwu"], {})
    call("DELETE", f"/biz/dept_budget/{bid}", T["wangwu"])
    return res


def month_keys(n):
    now = date.today()
    return [f"{now.year + (now.month - 1 + i) // 12}-{(now.month - 1 + i) % 12 + 1:02d}" for i in range(n)]


contract_id = None
cleanup_done = False
try:
    # ================= ① 合同收付款计划 =================
    print("① 合同收付款计划")
    md = lambda p: ok(call("GET", f"/masterdata/{p}", T["sunjiu"]))
    customer = next(p["id"] for p in md("partners") if p["code"] == "C-NG-001")
    item = next(i["id"] for i in md("items") if i["code"] == "M-STL-001")
    project = next(p["id"] for p in md("projects") if p["code"] == "PJ20260003")  # 贸易合同必须归属一个 PJ
    contract_id = new_doc("sales_contract", "sunjiu", {"currency": "CNY", "customerId": customer, "projectId": project, "contractNo": f"FP-{TAG}", "paymentTerm": "T/T", "lines": [{"itemId": item, "qty": 100, "price": 80}]})
    sc = run_biz("sales_contract", contract_id, "sunjiu")
    check("销售合同审批通过,合同额 8,000", sc["status"] == "approved" and float(sc["totalAmount"]) == 8000, (sc["status"], sc["totalAmount"]))
    PLAN = f"/finance/payment-plans/sales_contract/{contract_id}"

    p0 = ok(call("GET", PLAN, T["sunjiu"]))
    check("计划结构:合同信息 + 空行 + canEdit,未排期 = 合同额", p0["contract"]["id"] == contract_id and p0["contract"]["direction"] == "in" and p0["contract"]["totalAmount"] == 8000
          and p0["lines"] == [] and p0["planned"] == 0 and p0["unplanned"] == 8000 and p0["canEdit"] is True, p0)
    doc_date = p0["contract"]["docDate"]

    tpls = ok(call("GET", "/finance/payment-term-templates", T["sunjiu"]))
    check("付款条件模板含 P30-60-10", any(t["code"] == "P30-60-10" for t in tpls), [t["code"] for t in tpls])

    lines = ok(call("POST", f"{PLAN}/from-template", T["sunjiu"], {"code": "P30-60-10"}))
    due = lambda days: (datetime.strptime(doc_date, "%Y-%m-%d") + timedelta(days=days)).strftime("%Y-%m-%d")
    check("模板生成 3 行,金额合计 = 合同额(2400 / 4800 / 800)", len(lines) == 3 and abs(sum(l["amount"] for l in lines) - 8000) < 0.005 and [l["amount"] for l in lines] == [2400, 4800, 800], lines)
    check("到期日 = 合同日期 + 0 / 60 / 425 天", [l["dueDate"] for l in lines] == [due(0), due(60), due(425)], [l["dueDate"] for l in lines])
    check("模板不存在 → 404", call("POST", f"{PLAN}/from-template", T["sunjiu"], {"code": "NO-SUCH"})[0] == 404)

    saved = ok(call("PUT", PLAN, T["sunjiu"], {"lines": lines}))
    p1 = ok(call("GET", PLAN, T["sunjiu"]))
    check("保存后再查:行数 3,planned = 合同额,unplanned = 0", len(p1["lines"]) == 3 and p1["planned"] == 8000 and p1["unplanned"] == 0 and len(saved["lines"]) == 3, p1)
    check("未收款时各行都是 open,settled = 0", all(l["status"] == "open" and l["settled"] == 0 for l in p1["lines"]), [(l["status"], l["settled"]) for l in p1["lines"]])
    rejected("合计超合同额的计划保存被拒(400,计划合计超过合同金额)", call("PUT", PLAN, T["sunjiu"], {"lines": [{**lines[0], "amount": 8000}, {**lines[1], "amount": 1}]}), "超过合同金额")
    check("被拒后原计划不变", len(ok(call("GET", PLAN, T["sunjiu"]))["lines"]) == 3)
    check("无权人(zhangsan)不能改计划 → 403", call("PUT", PLAN, T["zhangsan"], {"lines": []})[0] == 403)
    n_audit = sql(f"select count(*) from \"AuditLog\" where action = 'finance.fundplan.save' and target = 'sales_contract:{contract_id}'")
    after_len = sql(f"select jsonb_array_length(detail->'after') from \"AuditLog\" where action = 'finance.fundplan.save' and target = 'sales_contract:{contract_id}' order by \"createdAt\" desc limit 1")
    check("审计日志有 finance.fundplan.save(after 3 行)", n_audit == "1" and after_len == "3", (n_audit, after_len))

    # 收款 1000(小于第一行 2400)
    draft = ok(call("POST", f"/biz/sales_contract/{contract_id}/push/receipt", T["sunjiu"]))
    draft.update({"totalAmount": 1000, "method": "TT"})
    rc_id = ok(call("POST", "/biz/receipt", T["sunjiu"], draft))["id"]
    rc = run_biz("receipt", rc_id, "sunjiu")
    check("收款单审批通过", rc["status"] == "approved", rc["status"])
    p2 = ok(call("GET", PLAN, T["sunjiu"]))
    l1 = p2["lines"][0]
    check("收款 1000 < 第一行 2400:第一行 partial(已过期则 overdue),settled = 1000,remaining = 1400", l1["status"] in ("partial", "overdue") and l1["settled"] == 1000 and l1["remaining"] == 1400, l1)
    check("其余行 open、settled = 0", all(l["status"] == "open" and l["settled"] == 0 for l in p2["lines"][1:]), p2["lines"][1:])

    s, r = call("GET", PLAN, T["zhangsan"])
    if s == 200:
        print("    跳过「无权查看 403」:zhangsan 能看到该合同(按数据范围可见)")
    else:
        check("无权查看合同的员工(zhangsan)查计划 → 403", s == 403, (s, r.get("message")))

    # ================= ② 资金预测 =================
    print("② 资金预测")
    fc = ok(call("GET", "/finance/cash-forecast?granularity=month&n=4", T["wangwu"]))
    check("month n=4:5 栏(含 overdue)", len(fc["buckets"]) == 5 and fc["buckets"][0]["key"] == "overdue" and fc["granularity"] == "month", [b["key"] for b in fc["buckets"]])
    check("币种汇总非空,每币种五类数组长度 5", len(fc["currencies"]) >= 1 and all(len(c["rows"][k]) == 5 for c in fc["currencies"] for k in ("pendingIn", "pendingOut", "payable", "planIn", "planOut")), [c["currency"] for c in fc["currencies"]])
    bad = []
    for c in fc["currencies"]:
        run_sum = c["opening"]
        for j in range(5):
            run_sum += c["net"][j]
            if abs(c["closing"][j] - run_sum) > 0.02:
                bad.append((c["currency"], j, c["closing"][j], run_sum))
    check("期末余额 closing[j] = 期初 + Σnet[0..j](容差 0.02)", not bad, bad)
    bad = [(c["currency"], j) for c in fc["currencies"] for j in range(5)
           if abs(c["net"][j] - (c["rows"]["pendingIn"][j] + c["rows"]["planIn"][j] - c["rows"]["pendingOut"][j] - c["rows"]["payable"][j] - c["rows"]["planOut"][j])) > 0.02]
    check("net = 已批待收 + 计划收 − 已批待付 − 应付报销 − 计划付", not bad, bad)

    keys = month_keys(4)
    expect_bucket = lambda d: "overdue" if d < TODAY else (d[:7] if d[:7] in keys else "later")
    mine = sorted((i for i in fc["items"] if i["docId"] == contract_id), key=lambda i: i["dueDate"])
    check("合同计划未收部分出现在 items:3 条 planIn(1400 / 4800 / 800)", [(i["kind"], i["amount"], i["docType"]) for i in mine] == [("planIn", 1400, "sales_contract"), ("planIn", 4800, "sales_contract"), ("planIn", 800, "sales_contract")], mine)
    check("各条落在正确的栏(+0 天当月、+60 天对应月、+425 天超出 4 个月 = later)", [i["bucket"] for i in mine] == [expect_bucket(due(0)), expect_bucket(due(60)), expect_bucket(due(425))], ([i["bucket"] for i in mine], keys))
    cny = next((c for c in fc["currencies"] if c["currency"] == "CNY"), None)
    idx = ["overdue", *keys].index(mine[0]["bucket"]) if mine and mine[0]["bucket"] in keys else 0
    check("CNY 行 planIn 对应栏 ≥ 该未收额", bool(cny) and cny["rows"]["planIn"][idx] >= 1400 - 0.005, cny and cny["rows"]["planIn"])
    check("合同已全部排期 → 不在「未排期」里", all(u["docId"] != contract_id for u in fc["unscheduled"]))

    fw = ok(call("GET", "/finance/cash-forecast?granularity=week&n=8", T["wangwu"]))
    check("week n=8:9 栏(含 overdue)", len(fw["buckets"]) == 9 and fw["granularity"] == "week", len(fw["buckets"]))
    check("无 finance:fundplan:view 的员工(zhangsan)查资金预测 → 403", call("GET", "/finance/cash-forecast?granularity=month&n=4", T["zhangsan"])[0] == 403)

    # 用例 1 收尾:清空计划(清空本身也走一遍保存与审计)
    ok(call("PUT", PLAN, T["sunjiu"], {"lines": []}))
    pe = ok(call("GET", PLAN, T["sunjiu"]))
    check("清空计划后行数 0、未排期 = 合同额", pe["lines"] == [] and pe["unplanned"] == 8000, pe)
    n_audit = sql(f"select count(*) from \"AuditLog\" where action = 'finance.fundplan.save' and target = 'sales_contract:{contract_id}'")
    check("清空也记审计日志(共 2 条)", n_audit == "2", n_audit)
    fc2 = ok(call("GET", "/finance/cash-forecast?granularity=month&n=4", T["wangwu"]))
    check("清空后预测里没有该合同的计划条目,改列「未排期」", all(i["docId"] != contract_id for i in fc2["items"]) and any(u["docId"] == contract_id for u in fc2["unscheduled"]))

    # ================= ③ 部门费用预算 + 超支拦截 =================
    print("③ 部门费用预算 + 超支拦截")
    ACC = "6602"  # 上级科目,覆盖 6602.xx 全部明细
    # 控制方式先统一成 stop / stop(原值在 ORIG_BUDGET,finally 还原);docTypes 保证含报销单
    set_budget(deptAction="stop", projectAction="stop", docTypes=sorted(set(ORIG_BUDGET["docTypes"]) | {"expense_claim"}))

    if sql("select count(*) from \"WfDefinition\" where \"docType\" = 'dept_budget'") == "0":
        sql("insert into \"WfDefinition\" (id, \"docType\", \"nameZh\", \"nameEn\", steps) values (md5(random()::text), 'dept_budget', '部门费用预算审批', 'Department Budget Approval', "
            "'[{\"key\":\"finance\",\"nameZh\":\"财务审核\",\"nameEn\":\"Finance Review\",\"assignee\":{\"type\":\"role\",\"value\":\"finance\",\"mode\":\"any\"}}]'::jsonb)")
        flow_added = True
        print("    注意:种子缺 dept_budget 审批流,已临时补一条(结束时删除)")

    # 校验(先做,不留下生效预算)
    rejected("同一预算里重复科目 → 400(重复)", budget_validation([budget_line("6602.04", 10), budget_line("6602.04", 20)]), "重复")
    rejected("上级与下级科目同时出现 → 400(上级科目)", budget_validation([budget_line("6602", 10), budget_line("6602.04", 10)]), "上级科目")
    rejected("币种不是本位币 → 400(本位币)", budget_validation([budget_line("6602.04", 10)], currency="USD"), "本位币")
    rejected("非费用 / 成本类科目 → 400", budget_validation([budget_line("1002", 10)]), "不是费用")
    rejected("预算合计为 0 → 400", budget_validation([budget_line("6602.04", 0)]), "不能为 0")

    b1 = approved_budget([budget_line(ACC, 10)], "V1")
    b1_doc = get("dept_budget", b1["id"], "wangwu")
    check("预算单审批通过 → isActive = true", b1_doc["status"] == "approved" and b1_doc["isActive"] is True, (b1_doc["status"], b1_doc["isActive"]))
    check("明细全年合计 = 120", float(b1_doc["lines"][0]["amount"]) == 120 and float(b1_doc["totalAmount"]) == 120, b1_doc["totalAmount"])

    # 执行表:budgetToDate = 本月为止各月之和
    fy_start = int(sql(f"select \"fiscalStartMonth\" from \"AccountBook\" where \"companyId\" = '{COMPANY}' and type = 'company' and \"isDefault\" limit 1") or 1)
    k = (date.today().month - fy_start) % 12 + 1  # 本财年第几个月
    row0 = execution_row(ACC)
    check("预算执行表含该部门该科目行,budgetToDate = 10 × 本财年已过月数,yearBudget = 120",
          bool(row0) and row0["budgetToDate"] == 10 * k and row0["yearBudget"] == 120 and row0["docNo"] == b1_doc["docNo"], (row0, k))

    # stop:超支拦截
    big = new_claim("6602.04", 5000, "预算拦截")
    s, r = call("POST", f"/expense/claims/{big}/submit", T["zhangsan"], {})
    check("deptAction = stop:远超预算的报销单提交 → 400,信息含「超出预算」", s == 400 and "超出预算" in str(r.get("message")), (s, r.get("message")))
    check("被拒后单据仍是草稿", ok(call("GET", f"/expense/claims/{big}", T["zhangsan"]))["status"] == "draft")

    # warn:提交成功 + warnings
    set_budget(deptAction="warn")
    base_committed = execution_row(ACC)["committed"]
    s, r = call("POST", f"/expense/claims/{big}/submit", T["zhangsan"], {})
    data = r.get("data") or {}
    check("deptAction = warn:同一张单提交成功且返回 warnings(含「预算超支」)", s < 300 and bool(data.get("warnings")) and "预算超支" in data["warnings"][0], (s, r))
    st = ok(call("GET", f"/expense/claims/{big}", T["zhangsan"]))["status"]
    check("提交后单据审批中", st == "approving", st)

    row1 = execution_row(ACC)
    check("执行表 committed 反映审批中的报销单(增加 5000)", abs(row1["committed"] - base_committed - 5000) < 0.01, (base_committed, row1["committed"]))
    check("可用 available = budgetToDate − actual − committed,使用率 rate 有值", abs(row1["available"] - r2(row1["budgetToDate"] - row1["actual"] - row1["committed"])) < 0.02 and row1["rate"] is not None, row1)

    chk = ok(call("GET", f"/finance/budget/check/expense_claim/{big}", T["wangwu"]))
    dept_rows = [x for x in chk if x["kind"] == "dept"]
    check("budget/check 对审批中的单据返回 dept 行:current = 5000,over > 0,action = warn,预算 = 10 × 本财年已过月数",
          len(dept_rows) == 1 and dept_rows[0]["current"] == 5000 and dept_rows[0]["over"] > 0 and dept_rows[0]["action"] == "warn" and dept_rows[0]["budget"] == 10 * k, chk)
    check("无权查看该单据的人(sunjiu)查 budget/check → 403", call("GET", f"/finance/budget/check/expense_claim/{big}", T["sunjiu"])[0] == 403)
    drop_claim(big)
    check("撤回删除后,执行表在途恢复", abs(execution_row(ACC)["committed"] - base_committed) < 0.01, (base_committed, execution_row(ACC)["committed"]))

    # none:不拦截不提醒
    set_budget(deptAction="none")
    free = new_claim("6602.04", 5000, "预算不控")
    s, r = call("POST", f"/expense/claims/{free}/submit", T["zhangsan"], {})
    check("deptAction = none:提交成功,无 warnings", s < 300 and not (r.get("data") or {}).get("warnings"), (s, r))
    drop_claim(free)

    # 预算调整:再建一版 → 旧版失效、新版生效
    b2 = approved_budget([budget_line(ACC, 20)], "V2")
    b1_after, b2_after = get("dept_budget", b1["id"], "wangwu"), get("dept_budget", b2["id"], "wangwu")
    check("预算调整:新版审批通过后旧版 isActive = false、新版 = true", b1_after["isActive"] is False and b2_after["isActive"] is True and b2_after["status"] == "approved", (b1_after["isActive"], b2_after["isActive"], b2_after["status"]))
    row2 = execution_row(ACC)
    check("执行表改用新版预算(budgetToDate = 20 × 本财年已过月数)", bool(row2) and row2["docNo"] == b2_after["docNo"] and row2["budgetToDate"] == 20 * k, row2)

    # 还原:预算失效、设置还原(再确认一遍,finally 里会再做兜底)
    sql("update \"DeptBudget\" set \"isActive\" = false where id in (" + ",".join(f"'{b}'" for b in budgets) + ")")
    set_budget(**ORIG_BUDGET)
    check("预算失效后执行表不再含该行", execution_row(ACC) is None, execution_row(ACC))
    cur_budget = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]["budget"]
    check("财务设置 budget 已还原为原值", cur_budget == ORIG_BUDGET, (cur_budget, ORIG_BUDGET))

    # ================= ④ 项目成本预算控制 =================
    print("④ 项目成本预算控制")
    set_budget(deptAction="none", projectAction="stop", docTypes=sorted(set(ORIG_BUDGET["docTypes"]) | {"expense_claim"}))
    # 新建工程项目 + 已批成本预算(5401.02 预算 100),与 eng-closeout-test.py 同一套路
    client = next(p["id"] for p in ok(call("GET", "/masterdata/partners", T["zhangsan"])) if p["code"] == "C-NG-001")
    ps_id = new_doc("project_setup", "zhangsan", {
        "currency": "CNY", "totalAmount": 500_000, "projectKind": "engineering", "projectNameZh": f"预算控制测试工程{TAG}", "projectNameEn": f"Budget Control Test Works {TAG}",
        "clientId": client, "country": "Nigeria", "location": "Abuja", "contractMode": "GC", "targetCost": 400_000})
    ps = run_biz("project_setup", ps_id, "zhangsan")
    project_id = ps.get("projectId")
    check("立项审批通过并生成项目档案", ps["status"] == "approved" and bool(project_id), ps["status"])
    if project_id:
        cb_id = new_doc("cost_budget", "zhangsan", {"currency": "CNY", "projectId": project_id, "version": f"回归{TAG}", "lines": [{"costItem": "5401.02", "budgetAmount": 100}]})
        cb = run_biz("cost_budget", cb_id, "zhangsan")
        check("成本预算审批通过并成为当前预算", cb["status"] == "approved" and cb["isActive"] is True, (cb["status"], cb["isActive"]))
        code = sql(f"select code from \"Project\" where id = '{project_id}'")
        over = new_claim("5401.02", 5000, "项目预算拦截", project_id)
        s, r = call("POST", f"/expense/claims/{over}/submit", T["zhangsan"], {})
        check("项目成本预算(5401.02 = 100):挂项目的 5000 报销单提交 → 400,信息含「超出预算」与项目号", s == 400 and "超出预算" in str(r.get("message")) and code in str(r.get("message")), (s, r.get("message")))
        ok_claim = new_claim("5401.02", 50, "项目预算内", project_id)
        s, r = call("POST", f"/expense/claims/{ok_claim}/submit", T["zhangsan"], {})
        check("预算内(50 ≤ 100)的报销单可以提交", s < 300, (s, r.get("message")))
        chk = ok(call("GET", f"/finance/budget/check/expense_claim/{over}", T["wangwu"]))
        check("budget/check 返回 project 行:预算 100,本单 5000,action = stop", any(x["kind"] == "project" and x["budget"] == 100 and x["current"] == 5000 and x["action"] == "stop" for x in chk), chk)
finally:
    # 还原:无论中途是否失败都执行
    for bid in budgets:
        sql(f"update \"DeptBudget\" set \"isActive\" = false where id = '{bid}'")
    try:
        cur = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]
        if cur["budget"] != ORIG_BUDGET:
            ok(call("PUT", "/finance/settings", T["wangwu"], {**cur, "budget": ORIG_BUDGET}))
    except Exception as e:  # noqa: BLE001
        print(f"  ! 还原财务设置失败:{e}")
    for cid in claims:
        try:
            drop_claim(cid)
        except Exception:  # noqa: BLE001
            pass
    if contract_id:
        call("PUT", f"/finance/payment-plans/sales_contract/{contract_id}", T["sunjiu"], {"lines": []})
    if flow_added:
        sql("delete from \"WfDefinition\" where \"docType\" = 'dept_budget'")

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
