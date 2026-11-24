#!/usr/bin/env python3
"""工程收尾闭环端到端测试(只用标准库):竣工结算、质保金退还与台账、成本预算与执行对比。

用法:python3 scripts/eng-closeout-test.py [API地址]
前提:已执行 pnpm seed,server 已启动,数据库容器 ai-erp-db 在本机(凭证用 SQL 校验)。
可重复运行:每次新建一个项目、主合同 ×2、分包合同 ×1 与全套单据(同时作为演示数据),结束时(try/finally)作废本次生成的凭证;
            单据本身不删除(与其他回归一致)。
覆盖:
  竣工结算  对上正差额(含业主签认折算质保金)/ 对下负差额 / 差额与质保金调整异号的凭证(借贷平衡、科目与方向、每行为正)、
            重复结算拦截、审批中计量拦截、保存后数据变化拦截、结算后合同不能再计量 / 结算 / 变更、审批流经总经理
  质保金    余额 = 扣留 + 结算调整 − 已退还、超余额拦截、退还凭证、收款单 / 付款单关联并回写、来源类型 / 方向校验、台账数字与状态、到期提醒
  成本预算  审批后目标成本更新与当前版本切换、同成本项重复拦截、预算执行取数(总账已审核凭证)与已承诺未发生、超预算比例
  审核核对  竣工结算偏差黄 / 红、未收计量款、质保期未满提前退还、预算毛利率黄 / 红、对下结算占预算比例黄 / 红
  权限      库管员 / 无权限用户访问台账与预算接口 403,台账只列有权查看的合同
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today()
passed, failed = 0, 0
created_docs = []  # 本次生成凭证的单据号,结束时作废凭证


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


USERS = ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "chenba", "zhengshiyi", "admin"]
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


def push_save(src_type, src_id, target, user, patch):
    draft = ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user]))
    draft.update(patch(draft) if callable(patch) else patch)
    return draft, ok(call("POST", f"/biz/{target}", T[user], draft))["id"]


def submit(doc_type, doc_id, user):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []})


def resave(doc_type, doc_id, user, patch):
    d = get(doc_type, doc_id, user)
    d.update(patch)
    ok(call("PUT", f"/biz/{doc_type}/{doc_id}", T[user], d))
    return get(doc_type, doc_id, user)


def approved(doc_type, doc_id, user, candidates=APPROVERS):
    """提交并走完审批,返回(审批人顺序, 单据)"""
    ok(submit(doc_type, doc_id, user))
    who = run_approvals(doc_type, doc_id, candidates)
    d = get(doc_type, doc_id, user)
    created_docs.append(d["docNo"])
    return who, d


def vlines(doc_no):
    """某单据的有效凭证分录:[(科目, 借, 贷, 往来单位, 合同码, 项目)];凭证由审批事件异步生成,最多等 5 秒"""
    for _ in range(10):
        out = sql(f"select l.\"accountCode\", l.debit, l.credit, coalesce(l.\"partnerId\",''), coalesce(l.\"contractCode\",''), coalesce(l.\"projectId\",''), v.\"totalDebit\", v.\"totalCredit\" from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where v.\"sourceNo\" = '{doc_no}' and v.status <> 'void' order by l.seq")
        if out:
            rows = [r.split("|") for r in out.splitlines()]
            return [(r[0], float(r[1]), float(r[2]), r[3], r[4], r[5]) for r in rows], (float(rows[0][6]), float(rows[0][7]))
        time.sleep(0.5)
    return [], (0.0, 0.0)


def amt(lines, account, side):
    """某科目某方向合计(side 0 借 1 贷)"""
    return round(sum(l[1 + side] for l in lines if l[0] == account), 2)


def audit_vouchers(doc_no):
    """财务审核该单据的凭证(预算执行取数只认已审核 / 已过账凭证)"""
    vlines(doc_no)
    for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{doc_no}' and status = 'pending'").splitlines():
        ok(call("POST", f"/finance/vouchers/{vid}/approve", T["wangwu"]))


def facts(doc_type, doc_id, user="wangwu"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


def has(fs, level, text):
    return any(x["level"] == level and text in x["zh"] for x in fs)


def contract_row(model, cid):
    r = sql(f"select \"finalSettledAt\" is not null, coalesce(\"finalAmount\", 0), coalesce(\"warrantyEndDate\"::text, ''), \"retentionReleased\" from \"{model}\" where id = '{cid}'").split("|")
    return r[0] == "t", float(r[1]), r[2], float(r[3])


partners = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
CLIENT, SUBC = partners["C-NG-001"], partners["S-NG-001"]

try:
    # ---------------- 准备:项目、合同、计量、结算 ----------------
    print("① 准备:新项目 + 主合同 M1(质保金 10%)+ 分包合同 S1(5%)与已审批的计量 / 结算")
    ps_id = create("project_setup", "zhangsan", {
        "currency": "CNY", "totalAmount": 500_000, "projectKind": "engineering", "projectNameZh": f"收尾测试工程{TAG}", "projectNameEn": f"Closeout Test Works {TAG}",
        "clientId": CLIENT, "country": "Nigeria", "location": "Abuja", "contractMode": "GC", "targetCost": 400_000,
    })
    ok(submit("project_setup", ps_id, "zhangsan"))
    run_approvals("project_setup", ps_id)
    ps = get("project_setup", ps_id)
    project_id = ps["projectId"]
    check("立项审批通过并生成项目档案", ps["status"] == "approved" and bool(project_id))

    m1 = create("main_contract", "zhangsan", {
        "currency": "CNY", "projectId": project_id, "clientId": CLIENT, "contractNo": f"CL-M1-{TAG}", "retentionRate": 10,
        "lines": [{"boqCode": "A", "name": "土建", "unit": "m3", "qty": 1000, "price": 100}, {"boqCode": "B", "name": "安装", "unit": "m2", "qty": 500, "price": 200}],
    })
    ok(submit("main_contract", m1, "zhangsan"))
    run_approvals("main_contract", m1)
    m1_doc = get("main_contract", m1)
    check("主合同 M1 审批通过,合同额 200,000", m1_doc["status"] == "approved" and float(m1_doc["totalAmount"]) == 200_000)
    m1_code = m1_doc["contractCode"]

    om_ids = []
    for qtys in ([600, 200], [200, 150]):
        _, om = push_save("main_contract", m1, "owner_measurement", "zhangsan", lambda d, q=qtys: {"period": "2026-11", "lines": [dict(l, qty=x) for l, x in zip(d["lines"], q)]})
        ok(submit("owner_measurement", om, "zhangsan"))
        run_approvals("owner_measurement", om)
        om_ids.append(om)
    om1, om2 = get("owner_measurement", om_ids[0]), get("owner_measurement", om_ids[1])
    check("计量 1:100,000 扣质保金 10,000;计量 2:50,000 扣 5,000", float(om1["totalAmount"]) == 100_000 and float(om1["retentionAmount"]) == 10_000 and float(om2["totalAmount"]) == 50_000 and float(om2["retentionAmount"]) == 5_000)
    # 计量 2 业主签认 40,000(质保金按签认折算为 4,000);签认经办里程碑在演示流程里未配置,直接写库
    sql(f"update \"OwnerMeasurement\" set \"confirmedAmount\" = 40000, \"confirmedDate\" = '{TODAY}' where id = '{om_ids[1]}'")
    created_docs.extend([om1["docNo"], om2["docNo"]])

    s1 = create("sub_contract", "zhangsan", {
        "currency": "CNY", "projectId": project_id, "subcontractorId": SUBC, "scope": f"收尾测试分包{TAG}", "retentionRate": 5,
        "lines": [{"boqCode": "S", "name": "劳务", "unit": "m", "qty": 1000, "price": 100}],
    })
    ok(submit("sub_contract", s1, "zhangsan"))
    run_approvals("sub_contract", s1)
    s1_doc = get("sub_contract", s1)
    s1_code = s1_doc["contractCode"]
    check("分包合同 S1 审批通过,合同额 100,000", s1_doc["status"] == "approved" and float(s1_doc["totalAmount"]) == 100_000)
    _, ss1 = push_save("sub_contract", s1, "sub_settlement", "zhangsan", lambda d: {"period": "2026-11", "lines": [dict(d["lines"][0], qty=800)]})
    ok(submit("sub_settlement", ss1, "zhangsan"))
    run_approvals("sub_settlement", ss1)
    ss1_doc = get("sub_settlement", ss1)
    created_docs.append(ss1_doc["docNo"])
    check("对下结算 80,000 扣质保金 4,000", float(ss1_doc["totalAmount"]) == 80_000 and float(ss1_doc["retentionAmount"]) == 4_000)
    audit_vouchers(ss1_doc["docNo"])

    # ---------------- 成本预算(先编第一版,用于对下结算的预算占比核对)----------------
    print("② 成本预算:审批后目标成本更新、同成本项重复拦截、毛利率核对")
    def budget(lines, version):
        return create("cost_budget", "zhangsan", {"currency": "CNY", "projectId": project_id, "version": version, "lines": lines})

    dup = budget([{"costItem": "5401.01", "budgetAmount": 1000}, {"costItem": "5401.01", "budgetAmount": 2000}], "dup")
    rejected("同一预算里成本项重复,提交被拒", submit("cost_budget", dup, "zhangsan"), "重复")
    ok(call("DELETE", f"/biz/cost_budget/{dup}", T["zhangsan"]))
    warn_b = budget([{"costItem": "5401.01", "budgetAmount": 195_000}], "warn")
    f = facts("cost_budget", warn_b)
    check("预算 195,000 对合同额 200,000:预计毛利率 2.5% → 黄", has(f, "warn", "2.5%"), f)
    risk_b = budget([{"costItem": "5401.01", "budgetAmount": 210_000}], "risk")
    f = facts("cost_budget", risk_b)
    check("预算 210,000 超过合同额 → 红", has(f, "risk", "超过合同额"), f)
    ok_b = budget([{"costItem": "5401.01", "budgetAmount": 100_000}], "ok")
    check("预算 100,000:毛利率 50% → 绿", has(facts("cost_budget", ok_b), "ok", "50%"))
    for b in (warn_b, risk_b, ok_b):
        ok(call("DELETE", f"/biz/cost_budget/{b}", T["zhangsan"]))

    b1 = budget([{"costItem": "5401.01", "budgetAmount": 95_000}, {"costItem": "5401.03", "budgetAmount": 60_000}], f"V1-{TAG}")
    check("预算合计 = 各成本项之和 155,000", float(get("cost_budget", b1)["totalAmount"]) == 155_000)
    who, b1_doc = approved("cost_budget", b1, "zhangsan")
    check("成本预算经部门负责人、财务、总经理", who == ["lisi", "wangwu", "zhoushi"] or who == ["lisi", "qianqi", "zhoushi"], who)
    target = float(sql(f"select \"targetCost\" from \"Project\" where id = '{project_id}'"))
    check("审批后项目目标成本 = 本版预算本位币合计 155,000", b1_doc["isActive"] is True and target == 155_000, (b1_doc["isActive"], target))

    _, ss2 = push_save("sub_contract", s1, "sub_settlement", "zhangsan", lambda d: {"period": "2026-12", "lines": [dict(d["lines"][0], qty=150)]})
    _, ss3 = push_save("sub_contract", s1, "sub_settlement", "zhangsan", lambda d: {"period": "2027-01", "lines": [dict(d["lines"][0], qty=200)]})
    f = facts("sub_settlement", ss2)
    check("对下结算占预算:80,000 + 15,000 = 95,000 / 95,000 = 100% → 黄", has(f, "warn", "已发生(含本单)") and has(f, "warn", "100"), f)
    f = facts("sub_settlement", ss3)
    check("对下结算占预算:100,000 / 95,000 = 105% → 红", has(f, "risk", "已发生(含本单)"), f)
    f = facts("sub_settlement", ss1)
    check("已审批的结算单不重复叠加本单:80,000 / 95,000 = 84.2% → 绿", has(f, "ok", "已发生(含本单)"), f)

    # ---------------- 竣工结算:对上 ----------------
    print("③ 竣工结算(对上):计算、重复 / 审批中拦截、凭证、结算后锁合同")
    fs_draft, fs1 = push_save("main_contract", m1, "final_settlement", "zhangsan", {"totalAmount": 170_000, "warrantyEndDate": (TODAY + timedelta(days=20)).isoformat()})
    fs = get("final_settlement", fs1)
    check("下推带出合同、项目、业主(只读)", fs["contractId"] == m1 and fs["projectId"] == project_id and fs["partnerId"] == CLIENT, fs)
    n = lambda k: float(fs[k])
    check("合同现额 200,000 / 已计量(按签认)140,000 / 审定 170,000 / 差额 +30,000",
          n("contractAmount") == 200_000 and n("measuredAmount") == 140_000 and n("finalAmount") == 170_000 and n("adjustAmount") == 30_000,
          (fs["contractAmount"], fs["measuredAmount"], fs["finalAmount"], fs["adjustAmount"]))
    check("质保金:比例 10%、应扣 17,000、已扣(签认折算)14,000、调整 +3,000", n("retentionRate") == 10 and n("retentionTotal") == 17_000 and n("retentionHeld") == 14_000 and n("retentionAdjust") == 3_000,
          (fs["retentionTotal"], fs["retentionHeld"], fs["retentionAdjust"]))
    f = facts("final_settlement", fs1)
    check("核对:结算价较合同现额 -15% → 黄", has(f, "warn", "偏差 -15%"), f)
    check("核对:与已计量累计的差额 +30,000", has(f, "warn", "多 CNY 30,000.00"), f)
    check("核对:质保金调整 +3,000", has(f, "warn", "调整 CNY 3,000.00"), f)
    check("核对:计量款尚有未收回", has(f, "warn", "未收回"), f)

    fs1b = push_save("main_contract", m1, "final_settlement", "zhangsan", {"totalAmount": 170_000, "warrantyEndDate": (TODAY + timedelta(days=20)).isoformat()})[1]
    ok(submit("final_settlement", fs1, "zhangsan"))
    rejected("同一合同已有审批中的竣工结算,再提交一张被拒", submit("final_settlement", fs1b, "zhangsan"), "已有竣工结算单")
    ok(call("POST", f"/biz/final_settlement/{fs1}/withdraw", T["zhangsan"], {}))
    ok(call("DELETE", f"/biz/final_settlement/{fs1b}", T["zhangsan"]))
    ok(submit("final_settlement", fs1, "zhangsan"))
    who = run_approvals("final_settlement", fs1)
    fs = get("final_settlement", fs1)
    created_docs.append(fs["docNo"])
    check("竣工结算经部门负责人、财务、总经理", fs["status"] == "approved" and who[0] == "lisi" and who[-1] == "zhoushi" and len(who) == 3, who)
    settled, final_amount, w_end, released = contract_row("MainContract", m1)
    check("审批后合同写入竣工结算时间、审定金额、质保期满日", settled and final_amount == 170_000 and w_end == (TODAY + timedelta(days=20)).isoformat(), (settled, final_amount, w_end))

    lines, (td, tc) = vlines(fs["docNo"])
    check("凭证借贷平衡 30,000", td == tc == 30_000, (td, tc))
    check("借 应收账款 27,000(= 差额 − 质保金调整)", amt(lines, "1122", 0) == 27_000 and amt(lines, "1122", 1) == 0, lines)
    check("借 合同资产-质保金 3,000", amt(lines, "1125", 0) == 3_000, lines)
    check("贷 主营业务收入-工程 30,000", amt(lines, "6001.02", 1) == 30_000 and amt(lines, "6001.02", 0) == 0, lines)
    check("辅助核算带项目、合同 CT 码,往来带业主", all(l[5] == project_id for l in lines) and all(l[4] == m1_code for l in lines) and all(l[3] == CLIENT for l in lines if l[0] in ("1122", "1125")), lines)
    check("每行金额均为正", all(l[1] >= 0 and l[2] >= 0 and (l[1] > 0) != (l[2] > 0) for l in lines), lines)

    print("  结算后合同锁定")
    _, om_late = push_save("main_contract", m1, "owner_measurement", "zhangsan", lambda d: {"period": "2027-02", "lines": [dict(d["lines"][0], qty=1)]})
    rejected("结算后不能再提交业主计量", submit("owner_measurement", om_late, "zhangsan"), "已竣工结算")
    _, vo_late = push_save("main_contract", m1, "variation_order", "zhangsan", lambda d: {"voType": "design_change", "reason": "结算后变更", "lines": [dict(d["lines"][0], qty=1)]})
    rejected("结算后不能再提交变更签证", submit("variation_order", vo_late, "zhangsan"), "已竣工结算")
    _, fs_again = push_save("main_contract", m1, "final_settlement", "zhangsan", {"totalAmount": 180_000, "warrantyEndDate": (TODAY + timedelta(days=30)).isoformat()})
    rejected("已结算的合同重复竣工结算被拒", submit("final_settlement", fs_again, "zhangsan"), "已有竣工结算单")

    # ---------------- 质保金退还(对上)----------------
    print("④ 质保金退还(对上):余额、超额拦截、凭证、收款关联回写、台账")
    rr_over = push_save("main_contract", m1, "retention_release", "zhangsan", {"totalAmount": 20_000, "reason": "质保期满收回"})
    rr_d = get("retention_release", rr_over[1])
    check("质保金余额 = 扣留 14,000 + 结算调整 3,000 − 已退还 0 = 17,000;质保期满日取自合同", float(rr_d["retentionBalance"]) == 17_000 and rr_d["warrantyEndDate"] == w_end, (rr_d["retentionBalance"], rr_d["warrantyEndDate"]))
    rejected("退还 20,000 超过余额 17,000 被拒", submit("retention_release", rr_over[1], "zhangsan"), "不超过质保金余额")
    _, rr1 = push_save("main_contract", m1, "retention_release", "zhangsan", {"totalAmount": 6_000, "reason": "质保期满收回"})
    f = facts("retention_release", rr1)
    check("核对:质保期未满 → 黄「提前退还」", has(f, "warn", f"质保期 {w_end} 才到期,提前退还"), f)
    check("核对:本次占余额 35.3%", has(f, "ok", "35.3%"), f)
    who, rr1_doc = approved("retention_release", rr1, "zhangsan")
    check("质保金退还经部门负责人、财务(不经总经理)", rr1_doc["status"] == "approved" and who[0] == "lisi" and "zhoushi" not in who and len(who) == 2, who)
    check("合同已退还质保金累加 6,000", contract_row("MainContract", m1)[3] == 6_000)
    lines, (td, tc) = vlines(rr1_doc["docNo"])
    check("凭证:借 应收账款 6,000 贷 合同资产-质保金 6,000(带项目 / 合同码 / 业主)",
          td == tc == 6_000 and amt(lines, "1122", 0) == 6_000 and amt(lines, "1125", 1) == 6_000 and all(l[5] == project_id and l[4] == m1_code and l[3] == CLIENT for l in lines), lines)
    rr_over2 = push_save("main_contract", m1, "retention_release", "zhangsan", {"totalAmount": 12_000, "reason": "超额"})[1]
    rejected("余额剩 11,000,再退 12,000 被拒", submit("retention_release", rr_over2, "zhangsan"), "不超过质保金余额")

    print("  收款单关联质保金退还单")
    draft, rc1 = push_save("retention_release", rr1, "receipt", "wangwu", {"method": "TT"})
    check("收款单带出业主、来源类型与未收金额 6,000", draft["partnerId"] == CLIENT and draft["sourceType"] == "retention_release" and float(draft["totalAmount"]) == 6_000, draft)
    ok(submit("receipt", rc1, "wangwu"))
    run_approvals("receipt", rc1)
    check("收款后退还单已收款回写 6,000", float(get("retention_release", rr1)["settledAmount"]) == 6_000)
    lines, _ = vlines(get("receipt", rc1, "wangwu")["docNo"])
    created_docs.append(get("receipt", rc1, "wangwu")["docNo"])
    check("收款凭证:借 银行存款 贷 应收账款,归属本项目与合同", amt(lines, "1122", 1) == 6_000 and sum(l[1] for l in lines if l[0].startswith("1002")) == 6_000 and all(l[5] == project_id for l in lines) and any(l[4] == m1_code for l in lines), lines)
    rc_over = push_save("retention_release", rr1, "receipt", "wangwu", {"totalAmount": 1})[1]
    rejected("已收清后再收 1 元被拒(超出未结金额)", submit("receipt", rc_over, "wangwu"), "超出来源单据未结金额")
    # 收付款单的来源由下推带出,界面 / 接口不能直接指定;三条来源校验(方向、已审批、对上对下)用改库模拟被篡改的来源来验证
    draft_rr = push_save("main_contract", m1, "retention_release", "zhangsan", {"totalAmount": 100, "reason": "草稿"})[1]
    tamper = lambda model, doc_id, st, sid: sql(f"update \"FundBill\" set \"sourceType\" = '{st}', \"sourceId\" = '{sid}' where id = '{doc_id}'")
    # 来源校验用到的对下退还单要先有一张已审批的,放到后面做;这里先验证对上的两条
    _, rc_x = push_save("retention_release", rr1, "receipt", "wangwu", {"totalAmount": 100, "method": "TT"})
    tamper("FundBill", rc_x, "retention_release", draft_rr)
    rejected("未审批的退还单不能被收款关联", submit("receipt", rc_x, "wangwu"), "尚未审批通过")

    # ---------------- 竣工结算 + 质保金(对下,负差额)----------------
    print("⑤ 竣工结算(对下负差额)与退还分包质保金")
    s_draft, fs2 = push_save("sub_contract", s1, "sub_final_settlement", "zhangsan", {"totalAmount": 70_000, "warrantyEndDate": (TODAY - timedelta(days=5)).isoformat()})
    f2 = get("sub_final_settlement", fs2)
    check("对下:已结算 80,000 / 审定 70,000 / 差额 -10,000;质保金应扣 3,500、已扣 4,000、调整 -500",
          [float(f2[k]) for k in ("measuredAmount", "finalAmount", "adjustAmount", "retentionTotal", "retentionHeld", "retentionAdjust")] == [80_000, 70_000, -10_000, 3_500, 4_000, -500],
          [f2[k] for k in ("measuredAmount", "finalAmount", "adjustAmount", "retentionTotal", "retentionHeld", "retentionAdjust")])
    f = facts("sub_final_settlement", fs2)
    check("核对:对下审定价较合同现额 -30% → 红", has(f, "risk", "偏差 -30%"), f)
    check("核对:对下结算款尚有未付清", has(f, "warn", "未付清"), f)
    who, f2 = approved("sub_final_settlement", fs2, "zhangsan")
    check("对下竣工结算经总经理", f2["status"] == "approved" and who[-1] == "zhoushi", who)
    lines, (td, tc) = vlines(f2["docNo"])
    check("对下负差额凭证平衡 10,000:贷 合同履约成本-分包 10,000", td == tc == 10_000 and amt(lines, "5401.01", 1) == 10_000 and amt(lines, "5401.01", 0) == 0, lines)
    check("借 应付账款 9,500、借 应付账款-质保金 500(带分包商与合同码)", amt(lines, "2202.01", 0) == 9_500 and amt(lines, "2202.02", 0) == 500 and all(l[3] == SUBC and l[4] == s1_code for l in lines if l[0].startswith("2202")), lines)
    audit_vouchers(f2["docNo"])
    _, ss_late = push_save("sub_contract", s1, "sub_settlement", "zhangsan", lambda d: {"period": "2027-03", "lines": [dict(d["lines"][0], qty=1)]})
    rejected("分包结算后不能再提交对下结算", submit("sub_settlement", ss_late, "zhangsan"), "已竣工结算")
    _, sv_late = push_save("sub_contract", s1, "sub_variation", "zhangsan", lambda d: {"voType": "design_change", "reason": "结算后变更", "lines": [dict(d["lines"][0], qty=1)]})
    rejected("分包结算后不能再提交分包变更", submit("sub_variation", sv_late, "zhangsan"), "已竣工结算")

    _, srr_over = push_save("sub_contract", s1, "sub_retention_release", "zhangsan", {"totalAmount": 4_000, "reason": "超额"})
    check("对下质保金余额 = 4,000 − 500 = 3,500", float(get("sub_retention_release", srr_over)["retentionBalance"]) == 3_500)
    rejected("退还 4,000 超过余额 3,500 被拒", submit("sub_retention_release", srr_over, "zhangsan"), "不超过质保金余额")
    _, srr1 = push_save("sub_contract", s1, "sub_retention_release", "zhangsan", {"totalAmount": 1_500, "reason": "质保期满退还"})
    f = facts("sub_retention_release", srr1)
    check("核对:质保期已满 → 绿", has(f, "ok", "质保期已于"), f)
    who, srr1_doc = approved("sub_retention_release", srr1, "zhangsan")
    lines, (td, tc) = vlines(srr1_doc["docNo"])
    check("凭证:借 应付账款-质保金 1,500 贷 应付账款 1,500(带分包商 / 合同码)",
          td == tc == 1_500 and amt(lines, "2202.02", 0) == 1_500 and amt(lines, "2202.01", 1) == 1_500 and all(l[3] == SUBC and l[4] == s1_code for l in lines), lines)
    draft, py1 = push_save("sub_retention_release", srr1, "payment", "wangwu", {"method": "TT"})
    check("付款单带出分包商与未付金额 1,500", draft["partnerId"] == SUBC and draft["sourceType"] == "sub_retention_release" and float(draft["totalAmount"]) == 1_500, draft)
    ok(submit("payment", py1, "wangwu"))
    run_approvals("payment", py1)
    check("付款后退还单已付款回写 1,500", float(get("sub_retention_release", srr1)["settledAmount"]) == 1_500)
    py_doc = get("payment", py1, "wangwu")
    created_docs.append(py_doc["docNo"])
    lines, _ = vlines(py_doc["docNo"])
    check("付款凭证:借 应付账款 贷 银行存款,归属本项目与分包合同", amt(lines, "2202.01", 0) == 1_500 and any(l[4] == s1_code for l in lines) and all(l[5] == project_id for l in lines), lines)
    _, py_x = push_save("sub_retention_release", srr1, "payment", "wangwu", {"totalAmount": 100, "method": "TT"})
    tamper("FundBill", py_x, "retention_release", rr1)
    rejected("对上质保金退还单不能做付款(方向校验)", submit("payment", py_x, "wangwu"), "不能做此类收付款")
    _, py_y = push_save("sub_retention_release", srr1, "payment", "wangwu", {"totalAmount": 100, "method": "TT"})
    tamper("FundBill", py_y, "sub_retention_release", rr1)
    rejected("分包质保金来源指向对上退还单被拒(对上 / 对下校验)", submit("payment", py_y, "wangwu"), "不能做此类收付款")
    for x in (rc_x, py_x, py_y):
        ok(call("DELETE", f"/biz/{'receipt' if x == rc_x else 'payment'}/{x}", T["wangwu"]))
    _, srr_over2 = push_save("sub_contract", s1, "sub_retention_release", "zhangsan", {"totalAmount": 2_500, "reason": "再退"})
    rejected("余额剩 2,000,再退 2,500 被拒", submit("sub_retention_release", srr_over2, "zhangsan"), "不超过质保金余额")

    # ---------------- 差额与质保金调整异号 / 审批中计量 / 数据过期 ----------------
    print("⑥ 异号凭证、审批中计量拦截、保存后数据变化拦截")
    m2 = create("main_contract", "zhangsan", {
        "currency": "CNY", "projectId": project_id, "clientId": CLIENT, "contractNo": f"CL-M2-{TAG}", "retentionRate": 5,
        "lines": [{"boqCode": "A", "name": "土建", "unit": "m3", "qty": 100, "price": 1000}],
    })
    ok(submit("main_contract", m2, "zhangsan"))
    run_approvals("main_contract", m2)
    m2_code = get("main_contract", m2)["contractCode"]
    _, om3 = push_save("main_contract", m2, "owner_measurement", "zhangsan", lambda d: {"period": "2026-11", "lines": [dict(d["lines"][0], qty=50)]})
    ok(submit("owner_measurement", om3, "zhangsan"))
    run_approvals("owner_measurement", om3)
    created_docs.append(get("owner_measurement", om3)["docNo"])
    # 合同质保金比例改为 0(模拟比例变更):已扣 2,500,审定后应扣 0 → 质保金调整 -2,500,而结算调整为正
    sql(f"update \"MainContract\" set \"retentionRate\" = 0 where id = '{m2}'")
    _, fs3 = push_save("main_contract", m2, "final_settlement", "zhangsan", {"totalAmount": 60_000, "warrantyEndDate": (TODAY + timedelta(days=400)).isoformat()})
    d3 = get("final_settlement", fs3)
    check("M2:审定 60,000 / 已计量 50,000 / 差额 +10,000 / 质保金调整 -2,500", [float(d3[k]) for k in ("adjustAmount", "retentionTotal", "retentionAdjust")] == [10_000, 0, -2_500], [d3[k] for k in ("adjustAmount", "retentionTotal", "retentionAdjust")])
    _, om4 = push_save("main_contract", m2, "owner_measurement", "zhangsan", lambda d: {"period": "2026-12", "lines": [dict(d["lines"][0], qty=10)]})
    ok(submit("owner_measurement", om4, "zhangsan"))
    rejected("合同还有审批中的计量单,竣工结算提交被拒", submit("final_settlement", fs3, "zhangsan"), "审批中的计量")
    run_approvals("owner_measurement", om4)
    created_docs.append(get("owner_measurement", om4)["docNo"])
    rejected("计量单审批通过后数字已变,旧结算单提交被拒(要求重新保存)", submit("final_settlement", fs3, "zhangsan"), "重新保存")
    d3 = resave("final_settlement", fs3, "zhangsan", {"totalAmount": 70_000})
    check("重新保存后:已计量 60,000 / 审定 70,000 / 差额 +10,000 / 质保金调整 -2,500", [float(d3[k]) for k in ("measuredAmount", "adjustAmount", "retentionAdjust")] == [60_000, 10_000, -2_500], [d3[k] for k in ("measuredAmount", "adjustAmount", "retentionAdjust")])
    who, d3 = approved("final_settlement", fs3, "zhangsan")
    lines, (td, tc) = vlines(d3["docNo"])
    check("异号凭证平衡 12,500:借 应收账款 12,500", d3["status"] == "approved" and td == tc == 12_500 and amt(lines, "1122", 0) == 12_500, lines)
    check("质保金行挪到贷方 2,500、收入贷 10,000,每行金额为正", amt(lines, "1125", 1) == 2_500 and amt(lines, "1125", 0) == 0 and amt(lines, "6001.02", 1) == 10_000 and all((l[1] > 0) != (l[2] > 0) for l in lines), lines)
    check("M2 合同码带入凭证", all(l[4] == m2_code for l in lines if l[0] in ("1122", "1125")), lines)

    # ---------------- 台账与到期提醒 ----------------
    print("⑦ 质保金台账与到期提醒")
    led = ok(call("GET", "/eng/retention-ledger", T["zhangsan"]))
    row = lambda cid: next((r for r in led if r["contractId"] == cid), None)
    r1, r2, r3 = row(m1), row(s1), row(m2)
    check("M1 对上:扣留 14,000、调整 +3,000、已退 6,000、余额 11,000、20 天后到期 → 30 天内到期",
          r1 and r1["kind"] == "main" and (r1["held"], r1["adjust"], r1["released"], r1["balance"]) == (14_000, 3_000, 6_000, 11_000) and r1["status"] == "soon" and r1["daysLeft"] in (19, 20, 21) and r1["finalSettled"], r1)
    check("S1 对下:扣留 4,000、调整 -500、已退 1,500、余额 2,000、质保期已过 → 已到期未退",
          r2 and r2["kind"] == "sub" and (r2["held"], r2["adjust"], r2["released"], r2["balance"]) == (4_000, -500, 1_500, 2_000) and r2["status"] == "overdue", r2)
    check("M2:质保期 400 天后 → 未到期;余额 2,500 + (-2,500) = 0 → 已退清",
          r3 and r3["status"] == "cleared" and r3["balance"] == 0 and r3["adjust"] == -2_500, r3)
    check("台账带项目、合同号、往来单位、币种", r1["projectId"] == project_id and r1["partnerId"] == CLIENT and r1["currency"] == "CNY" and r1["contractCode"] == m1_code and r2["partnerId"] == SUBC and r1["retentionRate"] == 10, (r1, r2))
    check("财务(公司范围)与总经理也能看到 M1", all(any(x["contractId"] == m1 for x in ok(call("GET", "/eng/retention-ledger", T[u]))) for u in ("wangwu", "zhoushi")))
    check("非项目成员的工程人员台账里没有本项目合同(数据范围)", not any(x["contractId"] in (m1, s1, m2) for x in ok(call("GET", "/eng/retention-ledger", T["chenba"]))))

    sql(f"delete from \"ReminderLog\" where key like 'retention_due:%:{m1}:%' or key like 'retention_due:%:{s1}:%'")
    res = ok(call("PUT", "/reminders/run", T["admin"], {"rule": "retention_due"}))
    logs = lambda cid: int(sql(f"select count(*) from \"ReminderLog\" where key like 'retention_due:%:{cid}:%'"))
    check("到期提醒:M1(20 天内到期)与 S1(已到期)各提醒一次,已退清的 M2 与无关合同不提醒", logs(m1) == 1 and logs(s1) == 1 and logs(m2) == 0, (logs(m1), logs(s1), logs(m2), res))
    ok(call("PUT", "/reminders/run", T["admin"], {"rule": "retention_due"}))
    check("同一合同同一天不重复提醒", logs(m1) == 1 and logs(s1) == 1, (logs(m1), logs(s1)))
    notified = sql(f"select count(*) from \"Notification\" where \"docId\" = '{m1}' and title like '【质保金到期】%' and \"userId\" in (select id from \"User\" where username = 'zhangsan')")
    check("提醒发给合同经办人(张三)", int(notified or 0) >= 1, notified)

    # ---------------- 预算第二版 + 执行对比 ----------------
    print("⑧ 成本预算第二版:当前版本切换、目标成本更新、预算执行取总账")
    b2 = budget([{"costItem": "5401.01", "budgetAmount": 100_000}, {"costItem": "5401.03", "budgetAmount": 60_000}, {"costItem": "5401.05", "budgetAmount": 20_000}], f"V2-{TAG}")
    _, b2_doc = approved("cost_budget", b2, "zhangsan")
    b1_doc = get("cost_budget", b1)
    target = float(sql(f"select \"targetCost\" from \"Project\" where id = '{project_id}'"))
    check("第二版审批后成为当前预算、第一版失效、目标成本 180,000", b2_doc["isActive"] is True and b1_doc["isActive"] is False and target == 180_000, (b2_doc["isActive"], b1_doc["isActive"], target))
    ex = ok(call("GET", f"/eng/projects/{project_id}/cost-budget", T["zhangsan"]))
    rows = {r["costItem"]: r for r in ex["rows"]}
    check("执行接口指向当前预算", ex["budget"]["id"] == b2, ex["budget"])
    r = rows["5401.01"]
    check("分包成本:预算 100,000 / 实际 = 对下结算 80,000 − 竣工结算冲减 10,000 = 70,000 / 差额 30,000 / 执行率 70%",
          (r["budget"], r["actual"], r["diff"], r["rate"]) == (100_000, 70_000, 30_000, 70) and not r["over"], r)
    check("已承诺未发生 = 分包合同额 100,000 − 已审批对下结算 80,000 = 20,000(仅分包成本)", r["committed"] == 20_000 and rows["5401.03"]["committed"] is None, (r["committed"], rows.get("5401.03")))
    check("未发生的成本项预算保留、实际 0", rows["5401.03"]["budget"] == 60_000 and rows["5401.03"]["actual"] == 0 and rows["5401.05"]["budget"] == 20_000, rows)
    check("合计:预算 180,000 / 实际 70,000", ex["totals"]["budget"] == 180_000 and ex["totals"]["actual"] == 70_000 and ex["totals"]["diff"] == 110_000, ex["totals"])
    # 实际只认已审核凭证:未审核的凭证不计入;反审核后实际下降
    fs2_no = f2["docNo"]
    vid = sql(f"select id from \"Voucher\" where \"sourceNo\" = '{fs2_no}' and status = 'approved'")
    ok(call("POST", f"/finance/vouchers/{vid}/unapprove", T["wangwu"]))
    ex2 = ok(call("GET", f"/eng/projects/{project_id}/cost-budget", T["zhangsan"]))
    check("反审核竣工结算凭证后实际回到 80,000(未审核凭证不计入)", next(x for x in ex2["rows"] if x["costItem"] == "5401.01")["actual"] == 80_000, ex2["rows"])
    ok(call("POST", f"/finance/vouchers/{vid}/approve", T["wangwu"]))
    b3 = budget([{"costItem": "5401.01", "budgetAmount": 50_000}], f"V3-{TAG}")
    _, b3_doc = approved("cost_budget", b3, "zhangsan")
    ex3 = ok(call("GET", f"/eng/projects/{project_id}/cost-budget", T["zhangsan"]))
    r = next(x for x in ex3["rows"] if x["costItem"] == "5401.01")
    check("第三版预算 50,000 < 实际 70,000 → 超预算标记、执行率 140%", r["over"] and r["rate"] == 140 and ex3["budget"]["id"] == b3, r)

    # ---------------- 权限与元数据 ----------------
    print("⑨ 权限与元数据")
    check("库管员访问质保金台账 403", call("GET", "/eng/retention-ledger", T["zhengshiyi"])[0] == 403)
    check("库管员访问预算执行 403", call("GET", f"/eng/projects/{project_id}/cost-budget", T["zhengshiyi"])[0] == 403)
    emp = ok(call("POST", "/auth/login", body={"username": "sunjiu", "password": PWD}))["token"]
    check("无工程权限的员工(孙九)访问台账与预算执行均 403", call("GET", "/eng/retention-ledger", emp)[0] == 403 and call("GET", f"/eng/projects/{project_id}/cost-budget", emp)[0] == 403)
    check("项目成员(张三)与领导(周十)可看预算执行", call("GET", f"/eng/projects/{project_id}/cost-budget", T["zhangsan"])[0] == 200 and call("GET", f"/eng/projects/{project_id}/cost-budget", T["zhoushi"])[0] == 200)
    check("预算执行:项目不存在 404", call("GET", "/eng/projects/not-exist/cost-budget", T["zhoushi"])[0] == 404)
    check("库管员看不到竣工结算单 / 质保金退还单 / 成本预算", all(call("GET", f"/biz/{t}", T["zhengshiyi"])[0] == 403 for t in ("final_settlement", "retention_release", "cost_budget")))
    meta = ok(call("GET", "/biz/final_settlement/meta", T["zhangsan"]))
    keys = {f["key"]: f for f in meta["fields"]}
    check("竣工结算单 meta:合同 / 项目 / 差额只读,质保期满日必填", keys["contractId"]["readonly"] and keys["adjustAmount"]["readonly"] and keys["warrantyEndDate"]["required"] and meta["amountFromHeader"], keys.keys())
    meta = ok(call("GET", "/biz/cost_budget/meta", T["zhangsan"]))
    check("成本预算 meta:成本项为下拉,选项含 5 个 5401 末级科目", len(next(c for c in meta["lineColumns"] if c["key"] == "costItem")["options"]) == 5 and next(f for f in meta["fields"] if f["key"] == "isActive")["readonly"])

finally:
    print("清理:作废本次生成的凭证")
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
