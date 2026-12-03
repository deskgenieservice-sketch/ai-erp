#!/usr/bin/env python3
"""工程资源(劳务班组与机械设备)端到端测试(只用标准库):劳务班组 / 设备主数据、劳务用工结算单、设备使用记录、设备台账。

用法:python3 scripts/eng-resources-test.py [API地址]
前提:已执行 pnpm seed,server 已启动,数据库容器 ai-erp-db 在本机(凭证用 SQL 校验)。
可重复运行:每次新建 2 个项目、2 个出租方、2 个班组、5 台设备与全套单据(同时作为演示数据),结束时(try/finally)作废本次生成的凭证并停用本次新建的班组 / 设备;
            单据本身不删除(与其他回归一致)。
覆盖:
  主数据    班组 / 设备新增(自动编码)、修改、局部修改不重置其他字段、停用启用、引用不存在的项目被拒、无维护权限 403
  劳务用工  工日 / 单价默认值与金额、凭证(有分包单位贷应付账款 / 无分包单位贷应付职工薪酬)、同期重复拦截、日期出期间拦截、
            币种不符且没填单价被拒、审核核对(施工日志人数差异 / 缺日志 / 单价超 20% / 占预算)、付款单关联回写与超额拦截、无分包单位时付款冲应付职工薪酬
  设备使用  自有 / 租赁带出、凭证只含租赁行且按出租方分行、同设备同日跨项目冲突、台时设备同日 ≤ 24 小时、同单重复行、
            租赁设备缺出租方被拒、审批后设备项目与状态更新、审核核对(单价不一致 / 占用日期红 / 占预算 / 出租方风险)、付款单按出租方关联回写
  设备台账  本期使用量 / 费用 / 使用天数 / 闲置天数、其他期间为 0、期间格式校验
  权限      无权限用户访问台账 403、库管员看不到两种单据、元数据字段与引用类型
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
PERIOD = date.today().strftime("%Y-%m")  # 用当月,台账数字按当月核对
D = lambda day: f"{PERIOD}-{day:02d}"
passed, failed = 0, 0
created_docs = []  # 本次生成凭证的单据号,结束时作废凭证
created_masters = []  # (实体, id),结束时停用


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


USERS = ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "chenba", "zhengshiyi", "auditor", "admin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
APPROVERS = ["lisi", "wangwu", "qianqi", "zhoushi"]


def get(doc_type, doc_id, user="zhangsan"):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def run_approvals(doc_type, doc_id, candidates=APPROVERS, max_rounds=6):
    """反复让有待办的人审批,直到流程结束;返回依次审批的人"""
    who = []
    for _ in range(max_rounds):
        progressed = False
        for u in candidates:
            status, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            if status == 403:
                continue
            task = res["data"]["actions"]["approveTaskId"]
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                who.append(u)
                progressed = True
                break
        if not progressed:
            break
    return who


def create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]


def try_create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return call("POST", f"/biz/{doc_type}", T[user], d)


def push_save(src_type, src_id, target, user, patch):
    draft = ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user]))
    draft.update(patch(draft) if callable(patch) else patch)
    return draft, ok(call("POST", f"/biz/{target}", T[user], draft))["id"]


def submit(doc_type, doc_id, user):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []})


def approved(doc_type, doc_id, user, candidates=APPROVERS):
    """提交并走完审批,返回(审批人顺序, 单据)"""
    ok(submit(doc_type, doc_id, user))
    who = run_approvals(doc_type, doc_id, candidates)
    d = get(doc_type, doc_id, user)
    created_docs.append(d["docNo"])
    return who, d


def vlines(doc_no, wait=True):
    """某单据的有效凭证分录:[(科目, 借, 贷, 往来单位, 合同码, 项目, 摘要)];凭证由审批事件异步生成,最多等 5 秒"""
    for _ in range(10 if wait else 1):
        out = sql(f"select l.\"accountCode\", l.debit, l.credit, coalesce(l.\"partnerId\",''), coalesce(l.\"contractCode\",''), coalesce(l.\"projectId\",''), l.summary, v.\"totalDebit\", v.\"totalCredit\" from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where v.\"sourceNo\" = '{doc_no}' and v.status <> 'void' order by l.seq")
        if out:
            rows = [r.split("|") for r in out.splitlines()]
            return [(r[0], float(r[1]), float(r[2]), r[3], r[4], r[5], r[6]) for r in rows], (float(rows[0][7]), float(rows[0][8]))
        time.sleep(0.5)
    return [], (0.0, 0.0)


def amt(lines, account, side, partner=None):
    """某科目(可限定往来单位)某方向合计(side 0 借 1 贷)"""
    return round(sum(l[1 + side] for l in lines if l[0] == account and (partner is None or l[3] == partner)), 2)


def audit_vouchers(doc_no):
    """财务审核该单据的凭证(预算执行取数只认已审核 / 已过账凭证)"""
    vlines(doc_no)
    for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{doc_no}' and status = 'pending'").splitlines():
        ok(call("POST", f"/finance/vouchers/{vid}/approve", T["wangwu"]))


def facts(doc_type, doc_id, user="wangwu"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


def has(fs, level, text):
    return any(x["level"] == level and text in x["zh"] for x in fs)


def master(entity, body, user="admin"):
    # 11-28 权限分层:建劳务班组 / 机械设备需要「工程设置」(eng:settings),此处只是准备动作,默认用 admin
    row = ok(call("POST", f"/masterdata/admin/{entity}", T[user], body))
    created_masters.append((entity, row["id"]))
    return row


def make_project(name):
    ps_id = create("project_setup", "zhangsan", {
        "currency": "CNY", "totalAmount": 500_000, "projectKind": "engineering", "projectNameZh": f"{name}{TAG}", "projectNameEn": f"{name} {TAG}",
        "clientId": CLIENT, "country": "Nigeria", "location": "Abuja", "contractMode": "GC", "targetCost": 400_000,
    })
    ok(submit("project_setup", ps_id, "zhangsan"))
    run_approvals("project_setup", ps_id)
    return get("project_setup", ps_id)["projectId"]


partners = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
CLIENT, SUBC = partners["C-NG-001"], partners["S-NG-001"]

try:
    # ---------------- 准备 ----------------
    print("① 准备:两个项目、两个出租方、预算")
    P1, P2 = make_project("资源测试工程甲"), make_project("资源测试工程乙")
    check("两个项目建好", bool(P1) and bool(P2) and P1 != P2)
    L1 = master("partner", {"nameZh": f"测试机械租赁甲{TAG}", "nameEn": f"Test Plant Hire A {TAG}", "kinds": ["supplier"], "country": "Nigeria"})["id"]
    L2 = master("partner", {"nameZh": f"测试机械租赁乙{TAG}", "nameEn": f"Test Plant Hire B {TAG}", "kinds": ["supplier"], "country": "Nigeria"})["id"]

    # ---------------- 主数据 ----------------
    print("② 主数据:劳务班组 / 机械设备")
    team_a = master("labor-team", {
        "nameZh": f"钢筋班组{TAG}", "nameEn": f"Rebar Gang {TAG}", "leaderName": "老王", "phone": "13800000000", "projectId": P1, "partnerId": SUBC,
        "payMode": "daily", "dailyRate": 100, "currency": "CNY", "headcount": 10,
    })
    check("班组自动编码 LT 开头,默认启用", team_a["code"].startswith("LT") and team_a["isActive"] is True and float(team_a["dailyRate"]) == 100, team_a)
    team_b = master("labor-team", {"nameZh": f"木工班组{TAG}", "nameEn": f"Carpentry Gang {TAG}", "payMode": "piece", "dailyRate": 80, "currency": "CNY", "headcount": 5})
    check("班组没有分包单位 / 项目可空", team_b["partnerId"] is None and team_b["projectId"] is None)
    upd = ok(call("PUT", f"/masterdata/admin/labor-team/{team_a['id']}", T["admin"], {"headcount": 12}))
    check("局部修改在册人数不重置日单价 / 计酬方式", upd["headcount"] == 12 and float(upd["dailyRate"]) == 100 and upd["payMode"] == "daily" and upd["partnerId"] == SUBC, upd)
    ok(call("PUT", f"/masterdata/admin/labor-team/{team_a['id']}", T["admin"], {"dailyRate": 110}))
    ok(call("PUT", f"/masterdata/admin/labor-team/{team_a['id']}", T["admin"], {"dailyRate": 100}))
    s, r = call("POST", "/masterdata/admin/labor-team", T["admin"], {"nameZh": "坏引用", "nameEn": "bad", "projectId": "no-such-project", "payMode": "daily", "currency": "CNY"})
    check("引用不存在的项目被拒", s == 400 and "引用的数据不存在" in str(r.get("message")), (s, r))
    s, r = call("POST", "/masterdata/admin/labor-team", T["zhangsan"], {"nameZh": "无权", "nameEn": "x", "payMode": "daily", "currency": "CNY"})
    check("无维护权限的人新建班组 403", s == 403, s)
    ok(call("PUT", f"/masterdata/admin/labor-team/{team_b['id']}/active", T["admin"], {"active": False}))
    check("停用后不在下拉里", team_b["id"] not in [x["id"] for x in ok(call("GET", "/masterdata/entity/labor-team/options", T["zhangsan"]))])
    ok(call("PUT", f"/masterdata/admin/labor-team/{team_b['id']}/active", T["admin"], {"active": True}))
    check("启用后回到下拉", team_b["id"] in [x["id"] for x in ok(call("GET", "/masterdata/entity/labor-team/options", T["zhangsan"]))])

    eq = lambda name, **kw: master("equipment", {"nameZh": f"{name}{TAG}", "nameEn": f"{name} {TAG}", "currency": "CNY", **kw})
    E1 = eq("自有挖掘机", model="CAT320", ownership="own", rateUnit="shift", rate=500, status="idle")
    E2 = eq("租赁塔吊", model="QTZ63", ownership="rented", ownerPartnerId=L1, rateUnit="day", rate=1000, status="idle")
    E3 = eq("租赁装载机", ownership="rented", ownerPartnerId=L2, rateUnit="shift", rate=2000, status="idle")
    E4 = eq("租赁泵车", ownership="rented", ownerPartnerId=L1, rateUnit="hour", rate=300, status="idle")
    E5 = eq("缺出租方设备", ownership="rented", rateUnit="day", rate=100, status="idle")
    check("设备自动编码 EQ 开头、状态闲置", E1["code"].startswith("EQ") and E1["status"] == "idle" and E2["ownerPartnerId"] == L1, E1)
    upd = ok(call("PUT", f"/masterdata/admin/equipment/{E1['id']}", T["admin"], {"status": "repair"}))
    check("局部修改状态不重置单价 / 计价单位", upd["status"] == "repair" and float(upd["rate"]) == 500 and upd["rateUnit"] == "shift" and upd["ownership"] == "own", upd)
    ok(call("PUT", f"/masterdata/admin/equipment/{E1['id']}", T["admin"], {"status": "idle"}))
    s, r = call("POST", "/masterdata/admin/equipment", T["admin"], {"nameZh": "坏资产", "nameEn": "bad", "ownership": "own", "rateUnit": "day", "currency": "CNY", "status": "idle", "fixedAssetId": "no-such-asset"})
    check("关联不存在的固定资产被拒", s == 400 and "引用的数据不存在" in str(r.get("message")), (s, r))
    lk = {x["id"]: x for x in ok(call("GET", "/masterdata/entity/equipment/options", T["zhangsan"]))}
    check("设备下拉带出自有 / 租赁、出租方、单价与单位", lk[E2["id"]]["ownership"] == "rented" and lk[E2["id"]]["ownerPartnerId"] == L1 and float(lk[E2["id"]]["rate"]) == 1000 and lk[E2["id"]]["rateUnit"] == "day")

    # 成本预算:人工费 / 机械使用费各 10,000(用于「已发生占预算」核对)
    b1 = create("cost_budget", "zhangsan", {"currency": "CNY", "projectId": P1, "version": f"RES-{TAG}", "lines": [{"costItem": "5401.05", "budgetAmount": 10_000}, {"costItem": "5401.04", "budgetAmount": 10_000}]})
    _, b1d = approved("cost_budget", b1, "zhangsan")
    check("成本预算审批通过(人工费 / 机械费各 10,000)", b1d["status"] == "approved" and b1d["isActive"] is True)

    # ---------------- 劳务用工结算单 ----------------
    print("③ 劳务用工结算单:默认值、凭证、核对、重复与日期拦截")
    # 施工日志:11 日人数 8(班组名大小写与空格不同)、12 日人数 8,13 日没有日志
    for day, head in ((D(3), 8), (D(4), 8)):
        cl = create("construction_log", "zhangsan", {"docDate": day, "projectId": P1, "weather": "sunny", "lines": [
            {"team": f" rebar  gang {TAG} ", "headcount": head, "workContent": "绑扎"}, {"team": "其他工种", "headcount": 30, "workContent": "杂工"}]})
        ok(submit("construction_log", cl, "zhangsan"))
        run_approvals("construction_log", cl)
    t1 = create("labor_timesheet", "zhangsan", {"currency": "CNY", "projectId": P1, "teamId": team_a["id"], "period": PERIOD, "lines": [
        {"workDate": D(3), "headcount": 10},
        {"workDate": D(4), "headcount": 8, "qty": 8, "price": 100},
        {"workDate": D(5), "headcount": 6, "qty": 6, "price": 130, "workContent": "加班抢工"},
    ]})
    d1 = get("labor_timesheet", t1)
    l = sorted(d1["lines"], key=lambda x: x["workDate"])
    check("工日默认 = 人数、日单价默认班组单价;金额 1,000 / 800 / 780", [float(x["qty"]) for x in l] == [10, 8, 6] and [float(x["price"]) for x in l] == [100, 100, 130] and [float(x["amount"]) for x in l] == [1000, 800, 780], [(x["qty"], x["price"], x["amount"]) for x in l])
    check("合计 2,580;劳务分包单位取班组档案", float(d1["totalAmount"]) == 2580 and d1["partnerId"] == SUBC, (d1["totalAmount"], d1["partnerId"]))
    f = facts("labor_timesheet", t1)
    check("核对:11-03 用工 10 多于日志 8 → 黄", has(f, "warn", f"{D(3)}(用工 10 / 日志 8)") and not has(f, "warn", f"{D(4)}(用工"), f)
    check("核对:1 个日期没有施工日志 → 黄", has(f, "warn", "1 个日期没有对应的施工日志") and has(f, "warn", D(5)), f)
    check("核对:日单价 130 高于班组单价 100 的 20% → 黄", has(f, "warn", "高于班组默认单价") and has(f, "warn", f"{D(5)}(130"), f)
    check("核对:人工费 2,580 占预算 10,000 的 25.8% → 绿", has(f, "ok", "25.8%"), f)

    out_of_period = create("labor_timesheet", "zhangsan", {"currency": "CNY", "projectId": P1, "teamId": team_b["id"], "period": PERIOD, "lines": [{"workDate": "2025-01-05", "headcount": 3}]})
    rejected("日期不在所属期间被拒", submit("labor_timesheet", out_of_period, "zhangsan"), "不在所属期间")
    ok(call("DELETE", f"/biz/labor_timesheet/{out_of_period}", T["zhangsan"]))
    s, r = try_create("labor_timesheet", "zhangsan", {"currency": "USD", "projectId": P1, "teamId": team_a["id"], "period": PERIOD, "lines": [{"workDate": D(6), "headcount": 3}]})
    check("币种与班组单价不一致且没填单价,保存被拒", s == 400 and "没有填单价" in str(r.get("message")), (s, r))
    s, r = try_create("labor_timesheet", "zhangsan", {"currency": "CNY", "projectId": P1, "teamId": "no-such-team", "period": PERIOD, "lines": [{"workDate": D(6), "headcount": 3}]})
    check("班组不存在,保存被拒", s == 400, (s, r))

    who, d1 = approved("labor_timesheet", t1, "zhangsan")
    check("劳务用工经部门负责人、财务", d1["status"] == "approved" and who[0] == "lisi" and len(who) == 2 and "zhoushi" not in who, who)
    lines, (td, tc) = vlines(d1["docNo"])
    check("凭证借贷平衡 2,580", td == tc == 2580, (td, tc))
    check("借 合同履约成本-人工费 5401.05 2,580(带项目)", amt(lines, "5401.05", 0) == 2580 and all(l[5] == P1 for l in lines if l[0] == "5401.05"), lines)
    check("贷 应付账款 2202.01 2,580(往来 = 劳务分包单位,合同核算码 = 结算单号)", amt(lines, "2202.01", 1, SUBC) == 2580 and all(l[4] == d1["docNo"] for l in lines if l[0] == "2202.01"), lines)
    audit_vouchers(d1["docNo"])

    dup = create("labor_timesheet", "zhangsan", {"currency": "CNY", "projectId": P1, "teamId": team_a["id"], "period": PERIOD, "lines": [{"workDate": D(9), "headcount": 2}]})
    rejected("同项目同班组同期间已有有效单,重复提交被拒", submit("labor_timesheet", dup, "zhangsan"), "不能重复结算")
    ok(call("DELETE", f"/biz/labor_timesheet/{dup}", T["zhangsan"]))
    other_period = create("labor_timesheet", "zhangsan", {"currency": "CNY", "projectId": P1, "teamId": team_a["id"], "period": "2026-01", "lines": [{"workDate": "2026-01-09", "headcount": 2}]})
    _, op_doc = approved("labor_timesheet", other_period, "zhangsan")
    check("不同期间可以再结算(只拦同期)", op_doc["status"] == "approved", op_doc["status"])

    print("  无分包单位的班组(直接雇用的劳务):贷应付职工薪酬(按部门核算);付款冲应付职工薪酬")
    t2 = create("labor_timesheet", "zhangsan", {"currency": "CNY", "projectId": P1, "teamId": team_b["id"], "period": PERIOD, "lines": [{"workDate": D(10), "headcount": 5}]})
    d2 = get("labor_timesheet", t2)
    check("班组没有分包单位:表头劳务分包单位为空,按班组单价 80 × 5 = 400", d2["partnerId"] is None and float(d2["totalAmount"]) == 400, (d2["partnerId"], d2["totalAmount"]))
    who, d2 = approved("labor_timesheet", t2, "zhangsan")
    lines, (td, tc) = vlines(d2["docNo"])
    check("凭证:借 人工费 400 贷 应付职工薪酬 2211 400,摘要注明班组", td == tc == 400 and amt(lines, "5401.05", 0) == 400 and amt(lines, "2211", 1) == 400 and amt(lines, "2202.01", 1) == 0 and any(team_b["nameZh"] in l[6] for l in lines), lines)

    print("  付款单关联劳务用工结算单")
    draft, py1 = push_save("labor_timesheet", t1, "payment", "wangwu", {"totalAmount": 1000, "method": "TT"})
    check("付款单带出分包单位、来源类型", draft["partnerId"] == SUBC and draft["sourceType"] == "labor_timesheet", draft)
    ok(submit("payment", py1, "wangwu"))
    run_approvals("payment", py1)
    check("付款后结算单已付款回写 1,000", float(get("labor_timesheet", t1)["settledAmount"]) == 1000)
    py_doc = get("payment", py1, "wangwu")
    created_docs.append(py_doc["docNo"])
    lines, _ = vlines(py_doc["docNo"])
    check("付款凭证:借 应付账款 1,000(往来 = 分包单位,合同核算码 = 结算单号,冲上面的应付)贷 银行存款,归属本项目", amt(lines, "2202.01", 0, SUBC) == 1000 and all(l[4] == d1["docNo"] for l in lines if l[0] == "2202.01") and all(l[5] == P1 for l in lines), lines)
    _, py_over = push_save("labor_timesheet", t1, "payment", "wangwu", {"totalAmount": 1581, "method": "TT"})
    rejected("再付 1,581 超出未结 1,580 被拒", submit("payment", py_over, "wangwu"), "超出来源单据未结金额")
    ok(call("DELETE", f"/biz/payment/{py_over}", T["wangwu"]))
    _, py_rest = push_save("labor_timesheet", t1, "payment", "wangwu", {"totalAmount": 1580, "method": "TT"})
    ok(submit("payment", py_rest, "wangwu"))
    run_approvals("payment", py_rest)
    created_docs.append(get("payment", py_rest, "wangwu")["docNo"])
    check("付清后已付款 2,580", float(get("labor_timesheet", t1)["settledAmount"]) == 2580)
    _, py_x = push_save("labor_timesheet", t1, "payment", "wangwu", {"totalAmount": 1, "method": "TT"})
    rejected("已付清后再付 1 元被拒", submit("payment", py_x, "wangwu"), "超出来源单据未结金额")
    ok(call("DELETE", f"/biz/payment/{py_x}", T["wangwu"]))
    # 无分包单位的结算单:付款冲其他应付款;收款单不能关联(方向校验,用改库模拟被篡改的来源)
    draft, py2 = push_save("labor_timesheet", t2, "payment", "wangwu", lambda d: {"totalAmount": 400, "method": "TT", "partnerId": SUBC})
    ok(submit("payment", py2, "wangwu"))
    run_approvals("payment", py2)
    py2_doc = get("payment", py2, "wangwu")
    created_docs.append(py2_doc["docNo"])
    lines, _ = vlines(py2_doc["docNo"])
    check("无分包单位的付款:借 应付职工薪酬 400(不是应付账款)", amt(lines, "2211", 0) == 400 and amt(lines, "2202.01", 0) == 0 and all(l[5] == P1 for l in lines), lines)
    check("应付职工薪酬分录带部门核算(凭证审核不卡辅助核算)", sql("select count(*) from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where l.\"accountCode\" = '2211' and v.status <> 'void' and l.summary like '%应付劳务工资%' and l.\"deptId\" is not null") != "0" and sql("select count(*) from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where l.\"accountCode\" = '2211' and v.status <> 'void' and (l.summary like '%应付劳务工资%' or l.summary = '付款 - 冲应付') and l.\"deptId\" is null") == "0")
    rc = create("receipt", "wangwu", {"currency": "CNY", "partnerId": CLIENT, "totalAmount": 10, "method": "TT"})
    sql(f"update \"FundBill\" set \"sourceType\" = 'labor_timesheet', \"sourceId\" = '{t1}' where id = '{rc}'")
    rejected("劳务用工结算单不能做收款(方向校验)", submit("receipt", rc, "wangwu"), "不能做此类收付款")
    ok(call("DELETE", f"/biz/receipt/{rc}", T["wangwu"]))
    t3 = create("labor_timesheet", "zhangsan", {"currency": "CNY", "projectId": P1, "teamId": team_b["id"], "period": "2026-02", "lines": [{"workDate": "2026-02-02", "headcount": 1}]})
    py3 = create("payment", "wangwu", {"currency": "CNY", "partnerId": SUBC, "totalAmount": 10, "method": "TT"})
    sql(f"update \"FundBill\" set \"sourceType\" = 'labor_timesheet', \"sourceId\" = '{t3}' where id = '{py3}'")
    rejected("未审批的结算单不能被付款关联", submit("payment", py3, "wangwu"), "尚未审批通过")
    ok(call("DELETE", f"/biz/payment/{py3}", T["wangwu"]))

    # ---------------- 设备使用记录 ----------------
    print("④ 设备使用记录:带出、凭证分行、冲突拦截、审批后回写")
    L2_watch = ok(call("PUT", f"/masterdata/admin/partner/{L2}", T["wangwu"], {"riskLevel": "watch"}))
    # 单价与档案不一致的草稿(2 月,不影响本月)
    u_mis = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": "2026-02", "lines": [{"useDate": "2026-02-05", "equipmentId": E2["id"], "qty": 1, "price": 1200}]})
    f = facts("equipment_usage", u_mis)
    check("核对:单价 1200 与设备档案 1000 不一致 → 黄", has(f, "warn", "与设备档案单价不一致") and has(f, "warn", "1200"), f)
    ok(call("DELETE", f"/biz/equipment_usage/{u_mis}", T["zhangsan"]))

    u1 = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": PERIOD, "lines": [
        {"useDate": D(3), "equipmentId": E1["id"], "qty": 1},
        {"useDate": D(3), "equipmentId": E2["id"], "qty": 1, "workContent": "吊装"},
        {"useDate": D(4), "equipmentId": E3["id"], "qty": 2},
        {"useDate": D(4), "equipmentId": E4["id"], "qty": 8},
    ]})
    ud = get("equipment_usage", u1)
    ul = {x["equipmentId"]: x for x in ud["lines"]}
    check("单价默认设备档案单价;金额 500 / 1,000 / 4,000 / 2,400", [float(ul[e["id"]]["amount"]) for e in (E1, E2, E3, E4)] == [500, 1000, 4000, 2400], [ul[e["id"]]["amount"] for e in (E1, E2, E3, E4)])
    check("明细带出自有 / 租赁", [ul[e["id"]]["ownership"] for e in (E1, E2, E3, E4)] == ["own", "rented", "rented", "rented"])
    check("合计 7,900;租赁应付 7,400;两个出租方时表头出租方为空", float(ud["totalAmount"]) == 7900 and float(ud["rentAmount"]) == 7400 and ud["partnerId"] is None, (ud["totalAmount"], ud["rentAmount"], ud["partnerId"]))
    f = facts("equipment_usage", u1)
    check("核对:机械使用费 7,400 占预算 10,000 的 74% → 绿", has(f, "ok", "74%"), f)
    check("核对:出租方乙在关注名单 → 黄", has(f, "warn", "关注名单"), f)
    check("核对:无占用冲突 → 绿", has(f, "ok", "没有被其他使用记录占用"), f)
    only_l1 = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": PERIOD, "lines": [{"useDate": D(20), "equipmentId": E2["id"], "qty": 1}, {"useDate": D(21), "equipmentId": E4["id"], "qty": 2}]})
    check("明细全是同一出租方的租赁设备时带出出租方", get("equipment_usage", only_l1)["partnerId"] == L1)
    ok(call("DELETE", f"/biz/equipment_usage/{only_l1}", T["zhangsan"]))

    s, r = try_create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": PERIOD, "lines": [{"useDate": D(6), "equipmentId": E5["id"], "qty": 1}]})
    check("租赁设备缺出租方,保存被拒", s == 400 and "没有出租方" in str(r.get("message")), (s, r))
    out_of_period = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": PERIOD, "lines": [{"useDate": "2025-01-05", "equipmentId": E1["id"], "qty": 1}]})
    rejected("日期不在所属期间被拒", submit("equipment_usage", out_of_period, "zhangsan"), "不在所属期间")
    ok(call("DELETE", f"/biz/equipment_usage/{out_of_period}", T["zhangsan"]))
    dup_line = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": PERIOD, "lines": [{"useDate": D(10), "equipmentId": E3["id"], "qty": 1}, {"useDate": D(10), "equipmentId": E3["id"], "qty": 1}]})
    rejected("同单内同设备同日重复登记被拒", submit("equipment_usage", dup_line, "zhangsan"), "重复登记")
    ok(call("DELETE", f"/biz/equipment_usage/{dup_line}", T["zhangsan"]))

    who, ud = approved("equipment_usage", u1, "zhangsan")
    check("设备使用记录经部门负责人、财务", ud["status"] == "approved" and who[0] == "lisi" and len(who) == 2, who)
    lines, (td, tc) = vlines(ud["docNo"])
    check("凭证借贷平衡 7,400(自有设备 500 不出凭证)", td == tc == 7400, (td, tc))
    check("借 机械使用费 5401.04 共 7,400(带项目),只含租赁行", amt(lines, "5401.04", 0) == 7400 and all(l[5] == P1 for l in lines if l[0] == "5401.04"), lines)
    check("贷 应付账款按出租方分行:甲 3,400、乙 4,000(合同核算码 = 使用记录单号)", amt(lines, "2202.01", 1, L1) == 3400 and amt(lines, "2202.01", 1, L2) == 4000 and len([l for l in lines if l[0] == "2202.01"]) == 2 and all(l[4] == ud["docNo"] for l in lines if l[0] == "2202.01"), lines)
    st = {e["id"]: sql(f"select coalesce(\"projectId\",''), status from \"Equipment\" where id = '{e['id']}'") for e in (E1, E2, E3, E4, E5)}
    check("审批后用到的设备项目 = 本单项目、状态在用;没用到的不变", all(st[e["id"]] == f"{P1}|working" for e in (E1, E2, E3, E4)) and st[E5["id"]] == "|idle", st)
    audit_vouchers(ud["docNo"])

    print("  同设备同日冲突(跨项目)与台时 ≤ 24 小时")
    u2 = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P2, "period": PERIOD, "lines": [{"useDate": D(3), "equipmentId": E2["id"], "qty": 1}]})
    f = facts("equipment_usage", u2)
    check("核对:同日已被他单占用 → 红", has(f, "risk", ud["docNo"]) and has(f, "risk", "占用"), f)
    rejected("同一设备同一天被另一项目占用,提交被拒", submit("equipment_usage", u2, "zhangsan"), "只能登记一次")
    ok(call("DELETE", f"/biz/equipment_usage/{u2}", T["zhangsan"]))
    u3 = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P2, "period": PERIOD, "lines": [
        {"useDate": D(4), "equipmentId": E4["id"], "qty": 10}, {"useDate": D(4), "equipmentId": E4["id"], "qty": 6},
    ]})
    who, u3d = approved("equipment_usage", u3, "zhangsan")
    check("台时设备同日多行,当日合计(含他单 8)= 24 小时,允许", u3d["status"] == "approved", u3d["status"])
    u4 = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": PERIOD, "lines": [{"useDate": D(4), "equipmentId": E4["id"], "qty": 1}]})
    rejected("再加 1 小时合计 25 超过 24 小时,被拒", submit("equipment_usage", u4, "zhangsan"), "超过 24 小时")
    ok(call("DELETE", f"/biz/equipment_usage/{u4}", T["zhangsan"]))
    p4 = sql(f"select coalesce(\"projectId\",''), status from \"Equipment\" where id = '{E4['id']}'")
    check("泵车后一张记录审批后设备当前项目更新为乙项目", p4 == f"{P2}|working", p4)
    # 仅自有设备的记录:没有凭证
    u7 = create("equipment_usage", "zhangsan", {"currency": "CNY", "projectId": P1, "period": PERIOD, "lines": [{"useDate": D(12), "equipmentId": E1["id"], "qty": 2}]})
    who, u7d = approved("equipment_usage", u7, "zhangsan")
    time.sleep(2)
    lines, _ = vlines(u7d["docNo"], wait=False)
    check("只有自有设备的使用记录不生成凭证,租赁应付为 0", not lines and float(u7d["rentAmount"]) == 0 and float(u7d["totalAmount"]) == 1000, (lines, u7d["rentAmount"]))

    print("  付款单按出租方关联设备使用记录")
    draft = ok(call("POST", f"/biz/equipment_usage/{u1}/push/payment", T["wangwu"]))
    check("付款单来源类型 equipment_usage,默认金额 = 租赁应付 7,400(自有设备行不计),出租方多个时留空", draft["sourceType"] == "equipment_usage" and float(draft["totalAmount"]) == 7400 and draft["partnerId"] is None, draft)
    _, pe1 = push_save("equipment_usage", u1, "payment", "wangwu", {"partnerId": L1, "totalAmount": 3400, "method": "TT"})
    ok(submit("payment", pe1, "wangwu"))
    run_approvals("payment", pe1)
    created_docs.append(get("payment", pe1, "wangwu")["docNo"])
    _, pe2 = push_save("equipment_usage", u1, "payment", "wangwu", {"partnerId": L2, "totalAmount": 4000, "method": "TT"})
    ok(submit("payment", pe2, "wangwu"))
    run_approvals("payment", pe2)
    pe2_doc = get("payment", pe2, "wangwu")
    created_docs.append(pe2_doc["docNo"])
    check("两笔付款后使用记录已付款 7,400", float(get("equipment_usage", u1)["settledAmount"]) == 7400)
    lines, _ = vlines(pe2_doc["docNo"])
    check("付款凭证:借 应付账款(出租方乙)4,000,归属甲项目", amt(lines, "2202.01", 0, L2) == 4000 and all(l[5] == P1 for l in lines), lines)
    _, pe3 = push_save("equipment_usage", u1, "payment", "wangwu", {"partnerId": L1, "totalAmount": 1, "method": "TT"})
    rejected("超过租赁应付(含自有设备行的 500 不可付)被拒", submit("payment", pe3, "wangwu"), "超出来源单据未结金额")
    ok(call("DELETE", f"/biz/payment/{pe3}", T["wangwu"]))

    # ---------------- 设备台账 ----------------
    print("⑤ 设备台账")
    led = ok(call("GET", f"/eng/equipment-ledger?period={PERIOD}", T["wangwu"]))
    row = {r["id"]: r for r in led["rows"]}
    days = led["days"]
    chk = lambda e, qty, amount, used: (float(row[e["id"]]["qty"]), float(row[e["id"]]["amount"]), row[e["id"]]["usedDays"], row[e["id"]]["idleDays"]) == (qty, amount, used, days - used)
    check("自有挖掘机:使用 3 台班、内部核算费用 1,500、使用 2 天", chk(E1, 3, 1500, 2), row[E1["id"]])
    check("塔吊:1 天 / 1,000 / 使用 1 天", chk(E2, 1, 1000, 1), row[E2["id"]])
    check("装载机:2 台班 / 4,000", chk(E3, 2, 4000, 1), row[E3["id"]])
    check("泵车:甲乙两项目合计 24 台时 / 7,200,同一天只算 1 个使用日", chk(E4, 24, 7200, 1), row[E4["id"]])
    check("没用过的设备:使用 0 天、闲置整月", chk(E5, 0, 0, 0), row[E5["id"]])
    check("台账带出自有 / 租赁、当前项目、状态、计价单位", row[E1["id"]]["ownership"] == "own" and row[E4["id"]]["ownership"] == "rented" and row[E4["id"]]["projectId"] == P2 and row[E2["id"]]["projectId"] == P1 and row[E2["id"]]["status"] == "working" and row[E4["id"]]["rateUnit"] == "hour", row[E4["id"]])
    check("台账合计费用 ≥ 本次设备费用 14,700", led["totals"]["amount"] >= 1500 + 1000 + 4000 + 7200)
    led0 = ok(call("GET", "/eng/equipment-ledger?period=2020-01", T["wangwu"]))
    r0 = {r["id"]: r for r in led0["rows"]}
    check("没有使用记录的期间:本期使用 0、闲置整月(31 天)", r0[E1["id"]]["qty"] == 0 and r0[E1["id"]]["usedDays"] == 0 and r0[E1["id"]]["idleDays"] == 31 and led0["days"] == 31, r0.get(E1["id"]))
    check("期间格式错误 400", call("GET", "/eng/equipment-ledger?period=2026-13", T["wangwu"])[0] == 400 and call("GET", "/eng/equipment-ledger", T["wangwu"])[0] == 400)
    check("项目成员(张三,有设备使用记录查看权限)与领导可看台账", call("GET", f"/eng/equipment-ledger?period={PERIOD}", T["zhangsan"])[0] == 200 and call("GET", f"/eng/equipment-ledger?period={PERIOD}", T["zhoushi"])[0] == 200)

    # ---------------- 权限与元数据 ----------------
    print("⑥ 权限与元数据")
    check("没有设备 / 基础数据权限的审计管理员访问设备台账 403", call("GET", f"/eng/equipment-ledger?period={PERIOD}", T["auditor"])[0] == 403)
    check("库管员访问设备台账 403", call("GET", f"/eng/equipment-ledger?period={PERIOD}", T["zhengshiyi"])[0] == 403)
    check("库管员看不到劳务用工结算单 / 设备使用记录", all(call("GET", f"/biz/{t}", T["zhengshiyi"])[0] == 403 for t in ("labor_timesheet", "equipment_usage")))
    meta = ok(call("GET", "/biz/labor_timesheet/meta", T["zhangsan"]))
    keys = {f["key"]: f for f in meta["fields"]}
    cols = {c["key"]: c for c in meta["lineColumns"]}
    check("劳务用工 meta:班组引用 laborTeam、分包单位 / 已付款只读、日期 / 人数必填、金额只读",
          keys["teamId"]["ref"] == "laborTeam" and keys["teamId"]["required"] and keys["partnerId"]["readonly"] and keys["settledAmount"]["readonly"] and cols["workDate"]["type"] == "date" and cols["headcount"]["required"] and cols["amount"]["readonly"], (keys.keys(), cols.keys()))
    meta = ok(call("GET", "/biz/equipment_usage/meta", T["zhangsan"]))
    keys = {f["key"]: f for f in meta["fields"]}
    cols = {c["key"]: c for c in meta["lineColumns"]}
    check("设备使用 meta:设备引用 equipment、自有 / 租赁只读、租赁应付只读", cols["equipmentId"]["ref"] == "equipment" and cols["equipmentId"]["required"] and cols["ownership"]["readonly"] and keys["rentAmount"]["readonly"] and keys["partnerId"]["readonly"], (keys.keys(), cols.keys()))
    md_meta = {m["key"]: m for m in ok(call("GET", "/masterdata/admin/meta", T["wangwu"]))}
    check("主数据 meta 含 labor-team / equipment,引用字段类型正确", {f["key"]: f.get("ref") for f in md_meta["labor-team"]["fields"] if f["type"] == "ref"} == {"projectId": "project", "partnerId": "partner", "currency": "currency"}
          and {f["key"]: f.get("ref") for f in md_meta["equipment"]["fields"] if f["type"] == "ref"} == {"fixedAssetId": "fixedAsset", "vehicleId": "vehicle", "ownerPartnerId": "partner", "currency": "currency", "projectId": "project"})
    check("凭证来源类型下拉含两种新单据", {"labor_timesheet", "equipment_usage"} <= {x["code"] for x in ok(call("GET", "/finance/voucher-source-types", T["wangwu"]))})

finally:
    print("清理:作废本次生成的凭证、停用本次新建的班组 / 设备 / 出租方")
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
    for entity, mid in created_masters:
        call("PUT", f"/masterdata/admin/{entity}/{mid}/active", T["wangwu"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
