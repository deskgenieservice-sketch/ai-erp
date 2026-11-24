#!/usr/bin/env python3
"""工资模块端到端测试(只用标准库)

用法:python3 scripts/payroll-test.py [API地址]
前提:已执行 pnpm seed(含 chenshisan 人事专员、工资审批流、工资科目),server 已启动。
每次运行新建一批测试员工(账号带随机后缀),期间用 2025 年的过去月份;结束时停用测试员工与档案、作废本次生成的凭证。
已审批的测试工资表保留(审批后不可删),不影响演示数据。
覆盖:NG 个税(期望值在本脚本里用 Python 按参数重算)→ 奖金增量 → CN 累计预扣 → 草稿筛选与重复期间
      → 审批后计提凭证 → 标记发放凭证与重复发放 → 工资条与权限 → 档案校验。
"""
import json
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
RUN = str(int(time.time()) % 1000000)
vouchers_to_void = []
test_users = []
test_profiles = []


def call(method, path, token=None, body=None):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            try:
                return r.status, json.loads(raw)
            except ValueError:
                return r.status, raw  # 二进制(xlsx)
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


def near(a, b, tol=0.011):
    return abs(float(a) - float(b)) <= tol


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"]
     for u in ["chenshisan", "wangwu", "zhoushi", "zhangsan", "sysadmin"]}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
bank_ngn = next(b for b in ok(call("GET", "/masterdata/bank-accounts", T["wangwu"])) if b["currency"] == "NGN" and b.get("isActive", True))["id"]
params = ok(call("GET", "/payroll/params", T["chenshisan"]))


# ---------- 与服务端口径一致的期望值(按参数重算,不硬编码) ----------
def pit(taxable, bands):
    tax, floor = 0.0, 0.0
    for b in bands:
        if taxable <= floor:
            break
        top = taxable if b["upTo"] is None else min(taxable, b["upTo"])
        tax += (top - floor) * b["rate"] / 100
        if b["upTo"] is None:
            break
        floor = b["upTo"]
    return tax


def ng_annual_taxable(basic, housing, transport, other, rent):
    ng = params["ng"]
    base = basic + housing + transport
    pen = base * ng["pensionEERate"] / 100
    nhf = basic * ng["nhfRate"] / 100
    relief = min(rent * ng["rentReliefRate"] / 100, ng["rentReliefCap"])
    return max(0, 12 * (basic + housing + transport + other - pen - nhf) - relief)


def cn_cum_tax(taxable):
    if taxable <= 0:
        return 0.0
    br = params["cn"]["brackets"]
    b = next((x for x in br if x["upTo"] is None or taxable <= x["upTo"]), br[-1])
    return max(0.0, taxable * b["rate"] / 100 - b["quick"])


# ---------- 测试数据:员工与档案 ----------
def new_user(tag):
    r = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": f"测{tag}{RUN}", "nameEn": f"Test {tag}{RUN}", "deptId": orgs["OFF"],
                                                     "password": "Tmp@2026Test1"}))
    username = r["username"]  # 账号由系统随机生成
    test_users.append(r["id"])
    # 收款卡由管理员后台代录(银行代发文件读 NGN 默认卡)
    ok(call("POST", f"/iam/users/{r['id']}/bank-cards", T["sysadmin"], {"currency": "NGN", "bankName": "测试银行", "accountName": f"Test {tag}{RUN}",
                                                                        "accountNo": f"6222{RUN}{ord(tag[0])}", "isDefault": True}))
    tok = ok(call("POST", "/auth/login", body={"username": username, "password": "Tmp@2026Test1"}))["token"]
    tok = ok(call("POST", "/auth/change-password", tok, {"oldPassword": "Tmp@2026Test1", "newPassword": "Test@2026Pay9"}))["token"]
    return r["id"], tok


def profile(uid, tag, **kw):
    body = {"userId": uid, "empNo": f"PT{RUN}{tag}", "joinDate": "2025-01-01", "taxScheme": "NG_PAYE", "payCurrency": "NGN",
            "basic": 300000, "housing": 150000, "transport": 50000, "otherAllowance": 0, "annualRent": 1200000, **kw}
    st, b = call("POST", "/payroll/profiles", T["chenshisan"], body)
    if st < 400:
        test_profiles.append((b["data"]["id"], body))
    return st, b


A, tokA = new_user("a")
B, tokB = new_user("b")
C, tokC = new_user("c")
Dd, _ = new_user("d")
E, _ = new_user("e")
profile(A, "A")
profile(B, "B")
profile(C, "C", taxScheme="CN_IIT", payCurrency="CNY", basic=40000, housing=0, transport=0, annualRent=0, cnSocialEE=2000, cnSpecialDeduction=3000, pensionEnabled=False, nhfEnabled=False)
profile(Dd, "D", isActive=False)
profile(E, "E", leaveDate="2025-02-28")


def approve_all(doc_id):
    for _ in range(4):
        moved = False
        for u in ["wangwu", "zhoushi"]:
            st, d = call("GET", f"/biz/payroll/{doc_id}", T[u])
            task = d["data"]["actions"]["approveTaskId"] if st == 200 else None
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def make_payroll(period, currency, lines, submit=True):
    d = ok(call("GET", f"/payroll/draft?period={period}&currency={currency}", T["chenshisan"]))
    d["lines"] = lines
    doc_id = ok(call("POST", "/biz/payroll", T["chenshisan"], d))["id"]
    if submit:
        ok(call("POST", f"/biz/payroll/{doc_id}/submit", T["chenshisan"], {}))
        approve_all(doc_id)
    return doc_id


def detail(doc_id):
    return ok(call("GET", f"/biz/payroll/{doc_id}", T["chenshisan"]))


def line_of(doc, uid):
    return next(l for l in doc["lines"] if l["userId"] == uid)


def voucher_lines(source_type, doc_no, wait=10):
    for _ in range(wait * 2):
        items = ok(call("GET", f"/finance/vouchers?sourceType={source_type}&keyword={doc_no}&pageSize=50", T["wangwu"]))["items"]
        items = [v for v in items if v["status"] != "void"]
        if items:
            for v in items:
                vouchers_to_void.append(v["id"])
            return [l for v in items for l in ok(call("GET", f"/finance/vouchers/{v['id']}", T["wangwu"]))["lines"]]
        time.sleep(0.5)
    return []


try:
    # ---- h 档案校验 ----
    print("档案校验")
    F = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": "测试f", "nameEn": "Test f", "deptId": orgs["OFF"]}))["id"]
    test_users.append(F)
    st, _ = profile(F, "F", taxScheme="CN_IIT", payCurrency="NGN")
    check("CN_IIT + NGN → 400", st == 400)
    st, _ = profile(F, "F", taxScheme="NG_PAYE", payCurrency="CNY")
    check("NG_PAYE + CNY → 400", st == 400)
    st, _ = call("POST", "/payroll/profiles", T["chenshisan"], {"userId": A, "empNo": f"PT{RUN}X", "taxScheme": "NG_PAYE", "payCurrency": "NGN"})
    check("同一员工重复建档 → 400", st == 400)
    st, _ = call("PUT", "/payroll/params", T["chenshisan"], {**params, "ng": {**params["ng"], "bands": [{"upTo": 100, "rate": 0}, {"upTo": 50, "rate": 10}, {"upTo": None, "rate": 20}]}})
    check("税档上限非递增 → 400", st == 400)

    # ---- d 草稿接口 ----
    print("草稿接口")
    draft = ok(call("GET", "/payroll/draft?period=2025-03&currency=NGN", T["chenshisan"]))
    ids = {l["userId"] for l in draft["lines"]}
    check("草稿带出币种匹配的在职档案(A、B)", A in ids and B in ids)
    check("草稿不含 CNY 档案 / 停用档案 / 已离职档案", C not in ids and Dd not in ids and E not in ids)
    check("草稿期间 / 币种 / 单据日期(期末日)", draft["period"] == "2025-03" and draft["currency"] == "NGN" and draft["docDate"] == "2025-03-31", str(draft.get("docDate")))
    cn_draft = ok(call("GET", "/payroll/draft?period=2025-03&currency=CNY", T["chenshisan"]))
    check("CNY 草稿含 C、不含 A", C in {l["userId"] for l in cn_draft["lines"]} and A not in {l["userId"] for l in cn_draft["lines"]})
    left_draft = ok(call("GET", "/payroll/draft?period=2025-02&currency=NGN", T["chenshisan"]))
    check("离职日在期内的员工当期仍在草稿里", E in {l["userId"] for l in left_draft["lines"]})

    # ---- a / b NG 计算 ----
    print("NG 个税计算")
    NG_LINES = [
        {"userId": A, "basic": 300000, "housing": 150000, "transport": 50000, "otherAllowance": 0, "bonus": 0, "otherDeduction": 0},
        {"userId": B, "basic": 300000, "housing": 150000, "transport": 50000, "otherAllowance": 0, "bonus": 200000, "otherDeduction": 5000},
    ]
    P1 = make_payroll("2025-03", "NGN", NG_LINES)
    d1 = detail(P1)
    check("工资表审批通过", d1["status"] == "approved", d1["status"])
    la, lb = line_of(d1, A), line_of(d1, B)
    taxable = ng_annual_taxable(300000, 150000, 50000, 0, 1200000)
    exp_paye = pit(taxable, params["ng"]["bands"]) / 12
    check("雇员养老金 = 基数 × 8% = 40000", near(la["pensionEE"], 40000), la["pensionEE"])
    check("雇主养老金 = 基数 × 10% = 50000", near(la["pensionER"], 50000), la["pensionER"])
    check("NHF = 基本工资 × 2.5% = 7500", near(la["nhf"], 7500), la["nhf"])
    check("PAYE 与累进算法期望值一致", near(la["paye"], exp_paye), f"{la['paye']} vs {exp_paye}")
    check("实发 = 应发 − 养老金 − NHF − PAYE", near(la["netPay"], float(la["grossPay"]) - float(la["pensionEE"]) - float(la["nhf"]) - float(la["paye"])), la["netPay"])
    check("奖金:PAYE 增量 = PIT(应税+奖金) − PIT(应税)", near(float(lb["paye"]) - float(la["paye"]), pit(taxable + 200000, params["ng"]["bands"]) - pit(taxable, params["ng"]["bands"])), f"{lb['paye']} - {la['paye']}")

    # ---- 累计预测法:年中调薪当月追补 ----
    print("NG 年中调薪(累计预测法)")
    ng = params["ng"]
    def regular(basic, housing, transport, other):
        return basic + housing + transport + other - (basic + housing + transport) * ng["pensionEERate"] / 100 - basic * ng["nhfRate"] / 100
    relief = min(1200000 * ng["rentReliefRate"] / 100, ng["rentReliefCap"])
    P2 = make_payroll("2025-04", "NGN", [{"userId": A, "basic": 400000, "housing": 150000, "transport": 50000, "otherAllowance": 0, "bonus": 0, "otherDeduction": 0}])
    d2 = detail(P2)
    voucher_lines("payroll", d2["docNo"])
    r_mar, r_apr = regular(300000, 150000, 50000, 0), regular(400000, 150000, 50000, 0)
    # 1 月入职、4 月为本年第 2 张工资表:k=2,剩余 8 个月,未发薪(1-2 月)按本月估算 2 个月,N=12
    projected = r_mar + r_apr * (1 + 8 + 2) - relief
    exp_apr = pit(projected, ng["bands"]) * 2 / 12 - float(la["paye"])
    check("调薪当月 PAYE = 截至本月应扣 − 已扣(追补)", d2["status"] == "approved" and near(line_of(d2, A)["paye"], exp_apr), f"{line_of(d2, A)['paye']} vs {exp_apr}")
    check("调薪后 PAYE 高于按新工资单月年化(体现追补)", float(line_of(d2, A)["paye"]) > pit(regular(400000, 150000, 50000, 0) * 12 - relief, ng["bands"]) / 12 - 0.01)

    # ---- d 同期间重复 ----
    st, b = call("POST", "/biz/payroll", T["chenshisan"], {**draft, "lines": [NG_LINES[0]]})
    if st < 400:
        dup_id = b["data"]["id"]
        st, _ = call("POST", f"/biz/payroll/{dup_id}/submit", T["chenshisan"], {})
        call("DELETE", f"/biz/payroll/{dup_id}", T["chenshisan"])
    check("同期间同员工第二张工资表提交 → 400", st == 400, str(st))

    # ---- c CN 累计预扣 ----
    print("CN 累计预扣")
    cn_line = {"userId": C, "basic": 40000, "housing": 0, "transport": 0, "otherAllowance": 0, "bonus": 0, "otherDeduction": 0}
    c1 = detail(make_payroll("2025-01", "CNY", [cn_line]))
    c2 = detail(make_payroll("2025-02", "CNY", [cn_line]))
    per = 40000 - params["cn"]["monthlyThreshold"] - 2000 - 3000
    t1, t2 = cn_cum_tax(per), cn_cum_tax(2 * per)
    p1, p2 = float(line_of(c1, C)["paye"]), float(line_of(c2, C)["paye"])
    check("第一期 paye = 累计税(1 个月)", c1["status"] == "approved" and near(p1, t1), f"{p1} vs {t1}")
    check("第二期 paye = 累计税 − 第一期已扣", c2["status"] == "approved" and near(p2, t2 - p1) and p2 != p1, f"{p2} vs {t2 - p1}")
    check("CN 实发扣除个人社保", near(line_of(c2, C)["netPay"], 40000 - p2 - 2000), line_of(c2, C)["netPay"])

    # ---- e 计提凭证 ----
    print("审批后计提凭证")
    rate = float(d1["rate"])
    L = voucher_lines("payroll", d1["docNo"])
    check("审批通过自动生成凭证", len(L) > 0)
    f = lambda k: sum(float(l[k]) for l in d1["lines"])
    dr = sum(float(l["debit"]) for l in L if l["accountCode"] in ("6602.11", "5401.05"))
    cr2211 = sum(float(l["credit"]) for l in L if l["accountCode"] == "2211")
    paye_cr = sum(float(l["credit"]) for l in L if l["accountCode"] == "2221.14")
    tot_dr = sum(float(l["debit"]) for l in L)
    tot_cr = sum(float(l["credit"]) for l in L)
    check("借方费用 = (应发 + 雇主养老金 + NSITF) × 汇率", near(dr, (f("grossPay") + f("pensionER") + f("nsitf")) * rate, 0.1), f"{dr}")
    check("贷 2211 = 实发合计 × 汇率(允许尾差)", near(cr2211, f("netPay") * rate, 0.1), f"{cr2211} vs {f('netPay') * rate}")
    check("贷 2221.14 = PAYE 合计 × 汇率", near(paye_cr, f("paye") * rate, 0.1), f"{paye_cr}")
    check("凭证借贷平衡", near(tot_dr, tot_cr, 0.001), f"{tot_dr} vs {tot_cr}")
    ded = [l for l in L if l["accountCode"] == "1221.01"]
    check("其他扣款冲员工借款:贷 1221.01 且带员工辅助核算", len(ded) == 1 and near(ded[0]["credit"], 5000 * rate, 0.01) and ded[0].get("employeeId") == B, str(ded))

    # ---- f 发放 ----
    print("标记发放")
    st, _ = call("POST", f"/payroll/{P1}/pay", T["zhangsan"], {"paidAt": "2025-04-05", "bankAccountId": bank_ngn})
    check("普通员工不能标记发放 → 403", st == 403)
    pay = ok(call("POST", f"/payroll/{P1}/pay", T["chenshisan"], {"paidAt": "2025-04-05", "bankAccountId": bank_ngn}))
    check("发放成功并生成凭证", len(pay["vouchers"]) == 1, str(pay))
    PL = voucher_lines("payroll_payment", d1["docNo"])
    d1b = detail(P1)
    check("工资表记录发放日期", str(d1b.get("paidAt", ""))[:10] == "2025-04-05", str(d1b.get("paidAt")))
    dr2211 = sum(float(l["debit"]) for l in PL if l["accountCode"] == "2211")
    cr_bank = sum(float(l["credit"]) for l in PL if l["accountCode"] != "2211")
    check("发放凭证:借 2211 = 实发合计", near(dr2211, f("netPay") * rate, 0.1), f"{dr2211}")
    check("发放凭证:贷银行 = 借方", near(cr_bank, dr2211, 0.001), f"{cr_bank}")
    st, _ = call("POST", f"/payroll/{P1}/pay", T["chenshisan"], {"paidAt": "2025-04-06", "bankAccountId": bank_ngn})
    check("重复发放 → 400", st == 400)
    draft_doc = ok(call("POST", "/biz/payroll", T["chenshisan"], {**draft, "period": "2025-05", "lines": [NG_LINES[0]]}))["id"]
    st, _ = call("POST", f"/payroll/{draft_doc}/pay", T["chenshisan"], {"paidAt": "2025-06-05", "bankAccountId": bank_ngn})
    check("未审批的工资表不能发放 → 400", st == 400)
    ok(call("DELETE", f"/biz/payroll/{draft_doc}", T["chenshisan"]))

    st, xlsx = call("GET", f"/payroll/{P1}/bank-file", T["chenshisan"])
    check("导出银行文件(xlsx)", st == 200 and isinstance(xlsx, bytes) and xlsx[:2] == b"PK", str(st))
    st, _ = call("GET", f"/payroll/{P1}/bank-file", T["zhangsan"])
    check("普通员工不能导出银行文件 → 403", st == 403)

    # ---- g 工资条与权限 ----
    print("工资条与权限")
    mine = ok(call("GET", "/payroll/my", tokA))
    mar = next((r for r in mine if r["period"] == "2025-03"), None)
    check("本人能看到自己的工资条(3 月、4 月两期)", len(mine) == 2 and mar is not None and mar["userId"] == A, str(mine)[:200])
    check("看不到别人的行", all(r["userId"] == A for r in mine) and not any(r["userId"] == B for r in mine))
    check("工资条含实发与币种", mar is not None and near(mar["netPay"], la["netPay"]) and mar["currency"] == "NGN")
    mine_b = ok(call("GET", "/payroll/my", tokB))
    check("另一员工只看到自己", len(mine_b) == 1 and mine_b[0]["userId"] == B)
    st, _ = call("GET", "/payroll/profiles", tokA)
    check("普通员工调 /payroll/profiles → 403", st == 403)
    st, _ = call("GET", "/payroll/profiles", T["zhangsan"])
    check("演示员工调 /payroll/profiles → 403", st == 403)
    st, _ = call("GET", "/payroll/params", T["zhangsan"])
    check("普通员工调 /payroll/params → 403", st == 403)
    st, b = call("GET", "/payroll/profiles", T["chenshisan"])
    check("人事专员能列出档案(含姓名)", st == 200 and any(p["userId"] == A and p["userName"] for p in b["data"]))
finally:
    # 清理:作废本次凭证,停用测试档案与测试员工
    for vid in vouchers_to_void:
        call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
    for pid, body in test_profiles:
        call("PUT", f"/payroll/profiles/{pid}", T["chenshisan"], {k: v for k, v in body.items() if k != "userId"} | {"isActive": False, "password": "Demo@123"})
    for uid in test_users:
        call("PUT", f"/iam/users/{uid}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})

print(f"\n通过 {passed} / {passed + failed}")
sys.exit(1 if failed else 0)
