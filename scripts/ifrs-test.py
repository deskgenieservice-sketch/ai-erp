#!/usr/bin/env python3
"""IFRS 报表格式端到端测试(只用标准库)

用法:python3 scripts/ifrs-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建一个独立的测试帐套(启用期间 2025-01),可重复跑。
覆盖:IFRS 资产负债表平衡 / 与 CAS 合计一致 / 本年利润 = CAS 净利润 / 1221.03 单列到 WHT 行
      → 展示币种(NGN)折算 → 非法 standard 拦截 → IFRS Excel 导出
      → IAS 21 折算(⑥⑦):启用前股本按历史汇率 / 损益按月末汇率逐月折算 / 折算储备 F_Q04 / 其他综合收益 F_R14 / 现金流量表汇率影响。
说明:测试会新增三条 NGN 日期汇率(2024-12-31 / 2025-01-31 / 2025-02-28),结束时删除;若这些日期已有汇率则跳过 IAS 21 部分。
"""
import atexit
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
            return (r.status, r.read(), r.headers.get("Content-Type", "")) if raw else (r.status, json.load(r))
    except urllib.error.HTTPError as e:
        return (e.code, e.read(), e.headers.get("Content-Type", "")) if raw else (e.code, json.loads(e.read() or b"{}"))


def ok(res):
    status, body = res[0], res[1]
    if status >= 400:
        raise RuntimeError(f"HTTP {status}: {body.get('message')} {body.get('data')}")
    return body["data"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi"]}
code = f"IF{random.randint(1000, 9999)}"
book = ok(call("POST", "/finance/books", T["wangwu"], {"code": code, "nameZh": "IFRS 测试帐套", "nameEn": "IFRS Test Ledger", "startPeriod": "2025-01", "parentId": None, "externalCode": None, "closedPeriod": None, "isActive": True}))
B = book["id"]
P = "2025-01"
P2 = "2025-02"
# NGN 月末汇率(本位币 / NGN):启用前一月、1 月、2 月各不相同
R = {"2024-12": 0.0050, "2025-01": 0.0048, "2025-02": 0.0045}
RATE_DATES = {"2024-12": "2024-12-31", "2025-01": "2025-01-31", "2025-02": "2025-02-28"}
fx_ids = []
atexit.register(lambda: [call("DELETE", f"/masterdata/admin/exchange-rate/{i}", T["wangwu"]) for i in fx_ids])
for m, day in RATE_DATES.items():
    st, res = call("POST", "/masterdata/admin/exchange-rate", T["wangwu"], {"currency": "NGN", "effectiveDate": day, "rate": R[m], "remark": "IFRS 折算测试"})
    if st in (200, 201):
        fx_ids.append(res["data"]["id"])
HAS_FX = len(fx_ids) == len(RATE_DATES)


def line(summary, acc, side, amount, **kw):
    return {"summary": summary, "accountCode": acc, "side": side, "amount": amount, **kw}


print("① 准备数据")
cust = ok(call("GET", "/masterdata/partners?kind=customer", T["wangwu"]))[0]["id"]
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
# 期初:银行 100,000 + 被扣缴预提税 3,000 = 股本 103,000
ok(call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": [{"accountCode": "1002", "amount": 100000}, {"accountCode": "1221.03", "amount": 3000, "partnerId": cust}, {"accountCode": "4001", "amount": 103000}]}))
for date, summary, lines in [
    # 用无辅助核算要求的科目(营业外收入 → IFRS 其他收益),避免为测试准备项目 / 合同
    ("2025-01-10", "其他收入", [line("收款", "1002", "debit", 20000), line("收入", "6301", "credit", 20000)]),
    ("2025-01-15", "办公费", [line("办公费", "6602.03", "debit", 2000, deptId=orgs["FIN"]), line("付款", "1002", "credit", 2000)]),
    # 2 月:用于 IAS 21 逐月折算(两个月汇率不同)
    ("2025-02-10", "其他收入", [line("收款", "1002", "debit", 30000), line("收入", "6301", "credit", 30000)]),
    ("2025-02-20", "办公费", [line("办公费", "6602.03", "debit", 5000, deptId=orgs["FIN"]), line("付款", "1002", "credit", 5000)]),
]:
    v = ok(call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": B, "date": date, "summary": summary, "attachments": 1, "lines": lines}))
    ok(call("POST", f"/finance/vouchers/{v['id']}/approve", T["qianqi"]))

item = lambda rows, c: next(r for r in rows if r["code"] == c)
q = f"bookId={B}&period={P}"
cas_bs = ok(call("GET", f"/finance/statements/balance-sheet?{q}", T["wangwu"]))
cas_is = ok(call("GET", f"/finance/statements/income?{q}", T["wangwu"]))
bs = ok(call("GET", f"/finance/statements/balance-sheet?{q}&standard=ifrs", T["wangwu"]))
inc = ok(call("GET", f"/finance/statements/income?{q}&standard=ifrs", T["wangwu"]))

print("② IFRS 资产负债表 / 利润表")
check("IFRS 资产负债表平衡", bs["balanced"], bs["diff"])
check("没有未归类科目", not bs["unmapped"], bs["unmapped"])
a_cas, a_ifrs = item(cas_bs["assets"], "A99")["closing"], item(bs["assets"], "F_A99")["closing"]
check(f"IFRS 资产总计 == CAS 资产总计({a_cas})", a_ifrs == a_cas, a_ifrs)
check("IFRS 本年利润 == CAS 净利润", item(inc["rows"], "F_R13")["current"] == item(cas_is["rows"], "P30")["current"], (inc["rows"], cas_is["rows"]))
# CAS 把 1221.03 并在其他应收款里;IFRS 单列为税项资产(exclude 生效)
check("1221.03 余额出现在 F_C06 而不在 F_C04", item(bs["assets"], "F_C06")["closing"] == 3000 and item(bs["assets"], "F_C04")["closing"] == 0
      and item(cas_bs["assets"], "A05")["closing"] == 3000,
      (item(bs["assets"], "F_C06"), item(bs["assets"], "F_C04")))
check("CAS 默认行为不变(不带 standard 时为 CAS 模板)", any(r["code"] == "A99" for r in cas_bs["assets"]))

print("③ 展示币种折算")
bn = ok(call("GET", f"/finance/statements/balance-sheet?{q}&standard=ifrs&presentCurrency=NGN", T["wangwu"]))
rate = (bn.get("translationRates") or {}).get("closing")
check("返回展示币种与汇率", bn.get("presentCurrency") == "NGN" and bool(rate), bn.get("translationRates"))
if rate:
    check("NGN 资产总计 ≈ CAS 资产总计 ÷ 期末汇率(容差 0.01)", abs(item(bn["assets"], "F_A99")["closing"] - a_cas / rate) <= 0.01, (item(bn["assets"], "F_A99")["closing"], a_cas / rate))
check("折算后仍平衡", bn["balanced"], bn["diff"])

print("④ 参数校验")
check("standard 非法值 → 400", call("GET", f"/finance/statements/balance-sheet?{q}&standard=gaap", T["wangwu"])[0] == 400)
check("presentCurrency 非法格式 → 400", call("GET", f"/finance/statements/balance-sheet?{q}&standard=ifrs&presentCurrency=ngn", T["wangwu"])[0] == 400)

print("⑤ 导出")
status, data, ctype = call("GET", f"/finance/statements/export?{q}&standard=ifrs&presentCurrency=NGN", T["wangwu"], raw=True)
check("IFRS 导出 xlsx:200 + spreadsheet 类型", status == 200 and "spreadsheetml" in ctype and data[:2] == b"PK", (status, ctype))
pkg = ok(call("GET", f"/finance/report-package?{q}&standard=ifrs&presentCurrency=NGN", T["wangwu"]))
check("报送包记录 standard 与 presentCurrency", pkg["standard"] == "ifrs" and pkg["presentCurrency"] == "NGN", (pkg.get("standard"), pkg.get("presentCurrency")))

print("⑥ IAS 21 折算(NGN)")
if not HAS_FX:
    print("  - 跳过:测试用 NGN 日期汇率未能新增(日期已有汇率?)")
else:
    q2 = f"bookId={B}&period={P2}"
    g = lambda path, extra="": ok(call("GET", f"/finance/statements/{path}?{q2}&standard=ifrs{extra}", T["wangwu"]))
    nb, ni = g("balance-sheet", "&presentCurrency=NGN"), g("income", "&presentCurrency=NGN")
    lb, li = g("balance-sheet"), g("income")
    c1 = ok(call("GET", f"/finance/statements/income?{q}", T["wangwu"]))
    c2 = ok(call("GET", f"/finance/statements/income?{q2}", T["wangwu"]))
    cas_bs2 = ok(call("GET", f"/finance/statements/balance-sheet?{q2}", T["wangwu"]))
    tol = lambda a, b: abs(a - b) <= 0.02
    check("① 展示币种资产负债表折算后平衡", nb["balanced"], nb["diff"])
    rates = nb.get("translationRates") or {}
    check("translationRates 含 closing / opening / monthly", abs((rates.get("closing") or 0) - R["2025-02"]) < 1e-9 and abs((rates.get("opening") or 0) - R["2024-12"]) < 1e-9
          and abs(((rates.get("monthly") or {}).get("2025-01") or 0) - R["2025-01"]) < 1e-9, rates)
    cap = item(nb["liabilities"], "F_Q01")["closing"]
    check(f"② 股本 == 103000 ÷ 启用前月末汇率({R['2024-12']})", tol(cap, 103000 / R["2024-12"]), (cap, 103000 / R["2024-12"]))
    net_local = [item(c1["rows"], "P30")["current"], item(c2["rows"], "P30")["current"]]
    net_t = net_local[0] / R["2025-01"] + net_local[1] / R["2025-02"]
    ytd = item(ni["rows"], "F_R13")["ytd"]
    check("③ 本年净利润 == Σ各月本位币利润 ÷ 各月月末汇率", tol(ytd, net_t), (ytd, net_t))
    check("   本期净利润 == 当月利润 ÷ 当月月末汇率", tol(item(ni["rows"], "F_R13")["current"], net_local[1] / R["2025-02"]), item(ni["rows"], "F_R13"))
    check("   留存收益 == 各月净利润折算累计(无期初留存)", tol(item(nb["liabilities"], "F_Q03")["closing"], net_t), item(nb["liabilities"], "F_Q03"))
    f = lambda code, key="closing": item(nb["liabilities"], code)[key]
    other_eq = f("F_Q01") + f("F_Q02") + f("F_Q03")
    q04 = f("F_Q04")
    check("④ F_Q04 == 资产 − 负债 − 其他权益", tol(q04, item(nb["assets"], "F_A99")["closing"] - f("F_L30") - other_eq), (q04, other_eq))
    check("   F_Q10 权益合计包含 F_Q04", tol(f("F_Q10"), other_eq + q04), (f("F_Q10"), other_eq, q04))
    check("   年初列折算储备为 0(年初资产 / 权益同按上年末汇率)", abs(f("F_Q04", "yearStart")) <= 0.02, f("F_Q04", "yearStart"))
    r14 = item(ni["rows"], "F_R14")
    check("⑤ F_R14 本年累计 == F_Q04 期末 − 年初", tol(r14["ytd"], q04 - f("F_Q04", "yearStart")), (r14, q04))
    check("   F_R15 综合收益 == 利润 + OCI", tol(item(ni["rows"], "F_R15")["ytd"], ytd + r14["ytd"]), item(ni["rows"], "F_R15"))
    pk = ok(call("GET", f"/finance/report-package?{q2}&standard=ifrs&presentCurrency=NGN", T["wangwu"]))
    check("   报送包 checks.translationReserve 通过", pk["checks"].get("translationReserve") is True, pk["checks"])
    check("⑥ 本位币列报时 F_Q04 == 0 且 F_R14 == 0", (item(lb["liabilities"], "F_Q04")["closing"] == 0 and item(li["rows"], "F_R14")["ytd"] == 0 and item(li["rows"], "F_R14")["current"] == 0),
          (item(lb["liabilities"], "F_Q04"), item(li["rows"], "F_R14")))

    print("⑦ 现金流量表折算(NGN)")
    cf = g("cash-flow", "&presentCurrency=NGN")
    cr = lambda code, key="ytd": item(cf["rows"], code)[key]
    cash_end_local = item(cas_bs2["assets"], "A01")["closing"]
    check("期初现金 == 启用前现金 ÷ 启用前月末汇率", tol(cr("C81"), 100000 / R["2024-12"]), cr("C81"))
    check("折算净增加额 == Σ各月净增加 ÷ 各月月末汇率", tol(cr("C80"), 18000 / R["2025-01"] + 25000 / R["2025-02"]), cr("C80"))
    check("⑦ 期初现金折算 + 折算净增加 + 汇率影响 == 期末现金折算", tol(cr("C81") + cr("C80") + cr("C85"), cr("C90")), (cr("C81"), cr("C80"), cr("C85"), cr("C90")))
    check("   期末现金折算 == 期末现金 ÷ 期末汇率", tol(cr("C90"), cash_end_local / R["2025-02"]), (cr("C90"), cash_end_local))
    cur_sum = cr("C81", "current") + cr("C80", "current") + cr("C85", "current")
    check("   本期列同样成立", tol(cur_sum, cr("C90", "current")), cur_sum)
    cf_base = ok(call("GET", f"/finance/statements/cash-flow?{q2}", T["wangwu"]))
    check("   不带展示币种时现金流量表无汇率折算行", not any(r["code"] == "C85" for r in cf_base["rows"]))

# 停用本次测试帐套,避免帐套下拉越来越长
ok(call("PUT", f"/finance/books/{B}", T["wangwu"], {"code": code, "nameZh": "IFRS 测试帐套", "nameEn": "IFRS Test Ledger", "startPeriod": "2025-01", "parentId": None,
                                                    "externalCode": None, "closedPeriod": None, "isActive": False}))
print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
