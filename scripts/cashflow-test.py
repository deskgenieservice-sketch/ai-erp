#!/usr/bin/env python3
"""现金流量表端到端测试(只用标准库)

用法:python3 scripts/cashflow-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建独立的测试帐套,结束时停用,不影响其他数据。
覆盖:按凭证非现金分录归类(销售 / 采购 / 职工 / 税费 / 其他 / 购建资产 / 吸收投资 / 借款 / 利息)→ 退款冲减
      → 账户间划转不计入 → 本期与本年累计 → 期初期末与现金科目核对 → 项目明细 → 自定义对照 → 导出 → 权限 → 逐笔指定现金流量项目(优先于科目对照,非法码 400,明细来源)。
"""
import json
import random
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return (r.status, r.read()) if raw else (r.status, json.load(r))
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi", "zhangsan", "liushier"]}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
PJ = ok(call("GET", "/masterdata/projects", T["wangwu"]))[0]["id"]
PARTNER = ok(call("GET", "/masterdata/partners", T["wangwu"]))[0]["id"]
n = random.randint(1000, 9999)
B = ok(call("POST", "/finance/books", T["wangwu"], {"code": f"CF{n}", "nameZh": "现金流量测试帐套", "nameEn": "Cash Flow Test Ledger", "startPeriod": "2025-01",
                                                   "parentId": None, "externalCode": None, "closedPeriod": None, "isActive": True}))["id"]
ok(call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": [{"accountCode": "1002", "amount": 50000}, {"accountCode": "1001", "amount": 1000}, {"accountCode": "4001", "amount": 51000}]}))
PBC = {"projectId": PJ, "partnerId": PARTNER, "contractCode": "CT-CF"}
FIN = {"deptId": orgs["FIN"]}


def v(date, summary, debit, credit):
    """debit / credit: [(科目, 金额, 辅助核算)]"""
    lines = [{"summary": summary, "accountCode": a, "side": "debit", "amount": m, **x} for a, m, x in debit] + \
            [{"summary": summary, "accountCode": a, "side": "credit", "amount": m, **x} for a, m, x in credit]
    vid = ok(call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": B, "date": date, "summary": summary, "lines": lines}))["id"]
    ok(call("POST", f"/finance/vouchers/{vid}/approve", T["qianqi"]))


v("2025-02-10", "股东增资", [("1002", 10000, {})], [("4001", 10000, {})])
v("2025-03-01", "收到投资款", [("1002", 100000, {})], [("4001", 100000, {})])
v("2025-03-02", "取得短期借款", [("1002", 30000, {})], [("2001", 30000, {})])
v("2025-03-05", "收回货款(扣手续费)", [("1002", 9950, {}), ("6603.02", 50, {})], [("1122", 10000, PBC)])
v("2025-03-06", "支付供应商货款", [("2202.01", 8000, PBC)], [("1002", 8000, {})])
v("2025-03-07", "发放工资", [("2211", 5000, FIN)], [("1002", 5000, {})])
v("2025-03-08", "缴纳税款", [("2221.99", 1200, {})], [("1002", 1200, {})])
v("2025-03-09", "购买设备", [("1601", 20000, FIN)], [("1002", 20000, {})])
v("2025-03-10", "支付借款利息", [("6603.03", 300, {})], [("1002", 300, {})])
v("2025-03-11", "提取备用金", [("1001", 500, {})], [("1002", 500, {})])
v("2025-03-12", "退还客户多付款", [("1122", 1000, PBC)], [("1002", 1000, {})])
v("2025-03-13", "收到存款利息", [("1002", 80, {})], [("6603.03", 80, {})])
v("2025-03-14", "计提办公费(非现金)", [("6602.03", 600, FIN)], [("2241.02", 600, {"partnerId": PARTNER})])


def cf(period="2025-03"):
    r = ok(call("GET", f"/finance/statements/cash-flow?bookId={B}&period={period}", T["wangwu"]))
    return r, {x["code"]: x for x in r["rows"]}


print("① 按非现金分录归类")
r, R = cf()
cur = lambda c: R[c]["current"]
check("销售商品收到的现金 9,000(收款 10,000 − 退款 1,000)", cur("C01") == 9000, cur("C01"))
check("收到其他经营现金 80(利息收入)", cur("C03") == 80, cur("C03"))
check("购买商品 8,000 / 职工 5,000 / 税费 1,200 / 其他经营 50(手续费)", (cur("C11"), cur("C12"), cur("C13"), cur("C14")) == (8000, 5000, 1200, 50), (cur("C11"), cur("C12"), cur("C13"), cur("C14")))
check("经营活动净额 −5,170", cur("C20") == -5170, cur("C20"))
check("购建固定资产 20,000,投资活动净额 −20,000", cur("C31") == 20000 and cur("C40") == -20000)
check("吸收投资 100,000、取得借款 30,000、偿付利息 300,筹资净额 129,700", (cur("C41"), cur("C42"), cur("C52"), cur("C60")) == (100000, 30000, 300, 129700))
check("现金间划转与非现金凭证不计入:净增加 104,530", cur("C80") == 104530, cur("C80"))
check("期初现金 61,000(含 2 月增资)、期末 165,530", cur("C81") == 61000 and cur("C90") == 165530, (cur("C81"), cur("C90")))
check("与现金科目变动核对一致", r["check"]["balanced"] and r["check"]["cashChange"] == 104530, r["check"])
check("本年累计:吸收投资 110,000,期初 51,000,期末同为 165,530", R["C41"]["ytd"] == 110000 and R["C81"]["ytd"] == 51000 and R["C90"]["ytd"] == 165530)

print("② 明细与对照")
d = ok(call("GET", f"/finance/statements/cash-flow/detail?bookId={B}&from=2025-03&to=2025-03&item=C01", T["wangwu"]))
check("项目明细:销售收款 10,000 与退款 −1,000", sorted(x["amount"] for x in d) == [-1000, 10000], d)
m = ok(call("GET", "/finance/cash-flow-map", T["wangwu"]))
check("默认对照:短期借款 → 取得借款 / 偿还债务", m["defaults"]["2001"] == ["C42", "C51"])
check("出纳不能改对照", call("PUT", "/finance/cash-flow-map", T["liushier"], {"2001": ["C43", "C53"]})[0] == 403)
check("对照里的项目编码须有效", call("PUT", "/finance/cash-flow-map", T["wangwu"], {"2001": ["C99", "C53"]})[0] == 400)
ok(call("PUT", "/finance/cash-flow-map", T["wangwu"], {"2001": ["C43", "C53"]}))
r, R = cf()
check("自定义对照生效:借款归入「收到其他筹资现金」", R["C42"]["current"] == 0 and R["C43"]["current"] == 30000 and r["check"]["balanced"])
ok(call("PUT", "/finance/cash-flow-map", T["wangwu"], {}))
check("恢复默认对照", cf()[1]["C42"]["current"] == 30000)

print("③ 导出与权限")
st, body = call("GET", f"/finance/statements/export?bookId={B}&period=2025-03", T["wangwu"], raw=True)
check("报表导出(含现金流量表)", st == 200 and body[:2] == b"PK")
pkg = ok(call("GET", f"/finance/report-package?bookId={B}&period=2025-03", T["wangwu"]))
check("报送包含现金流量表与核对结果", any(x["item"] == "C80" and x["current"] == 104530 for x in pkg["cashFlowStatement"]) and pkg["checks"]["cashFlowBalanced"])
check("普通员工无权查看", call("GET", f"/finance/statements/cash-flow?bookId={B}&period=2025-03", T["zhangsan"])[0] == 403)

print("④ 逐笔指定现金流量项目")
items = ok(call("GET", "/finance/cash-flow-items", T["wangwu"]))
check("可归属项目列表含 C32、不含小计 C09 / 标题 OP", any(i["code"] == "C32" for i in items) and not any(i["code"] in ("C09", "OP", "C20") for i in items), items[:3])
v("2025-04-10", "支付长期股权投资款(逐笔指定投资)", [("2241.02", 700, {"partnerId": PARTNER, "cashFlowItem": "C32"})], [("1002", 700, {})])
v("2025-04-11", "支付往来款(不指定,按科目对照)", [("2241.02", 300, {"partnerId": PARTNER})], [("1002", 300, {})])
r, R = cf("2025-04")
check("同一科目两笔:指定的归「投资支付的现金」700,未指定的按对照归「其他经营支付」300", R["C32"]["current"] == 700 and R["C14"]["current"] == 300, (R["C32"]["current"], R["C14"]["current"]))
check("现金流量表仍与现金科目变动核对一致", r["check"]["balanced"], r["check"])
d32 = ok(call("GET", f"/finance/statements/cash-flow/detail?bookId={B}&from=2025-04&to=2025-04&item=C32", T["wangwu"]))
d14 = ok(call("GET", f"/finance/statements/cash-flow/detail?bookId={B}&from=2025-04&to=2025-04&item=C14", T["wangwu"]))
check("明细来源:指定项目 = line,对照项目 = map", [x["source"] for x in d32] == ["line"] and [x["source"] for x in d14] == ["map"], (d32, d14))
bad_lines = lambda code: [{"summary": "非法项目码", "accountCode": "2241.02", "side": "debit", "amount": 10, "partnerId": PARTNER, "cashFlowItem": code},
                          {"summary": "非法项目码", "accountCode": "1002", "side": "credit", "amount": 10}]
for code in ["C99", "C09", "OP"]:
    check(f"非法 / 非归属项目码 {code} → 400", call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": B, "date": "2025-04-12", "summary": "非法项目码", "lines": bad_lines(code)})[0] == 400)
pend = ok(call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": B, "date": "2025-04-12", "summary": "待审核凭证", "lines": [
    {"summary": "待审核", "accountCode": "2241.02", "side": "debit", "amount": 10, "partnerId": PARTNER, "cashFlowItem": "C33"},
    {"summary": "待审核", "accountCode": "1002", "side": "credit", "amount": 10}]}))["id"]
det = ok(call("GET", f"/finance/vouchers/{pend}", T["wangwu"]))
check("凭证详情返回分录的 cashFlowItem", [l["cashFlowItem"] for l in det["lines"]] == ["C33", None], det["lines"])
st, _ = call("PUT", f"/finance/vouchers/manual/{pend}", T["wangwu"], {"bookId": B, "date": "2025-04-12", "summary": "待审核凭证", "lines": bad_lines("C99")})
check("编辑凭证时非法项目码 → 400", st == 400)
ok(call("PUT", f"/finance/vouchers/manual/{pend}", T["wangwu"], {"bookId": B, "date": "2025-04-12", "summary": "待审核凭证", "lines": [
    {"summary": "待审核", "accountCode": "2241.02", "side": "debit", "amount": 10, "partnerId": PARTNER, "cashFlowItem": None},
    {"summary": "待审核", "accountCode": "1002", "side": "credit", "amount": 10}]}))
check("编辑凭证可清空项目码", ok(call("GET", f"/finance/vouchers/{pend}", T["wangwu"]))["lines"][0]["cashFlowItem"] is None)
call("POST", f"/finance/vouchers/{pend}/void", T["wangwu"])

ok(call("PUT", f"/finance/books/{B}", T["wangwu"], {"code": f"CF{n}", "nameZh": "现金流量测试帐套", "nameEn": "Cash Flow Test Ledger", "startPeriod": "2025-01", "parentId": None,
                                                    "externalCode": None, "closedPeriod": None, "isActive": False}))
print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
