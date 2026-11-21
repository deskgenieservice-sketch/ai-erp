#!/usr/bin/env python3
"""IFRS 报表格式端到端测试(只用标准库)

用法:python3 scripts/ifrs-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建一个独立的测试帐套(启用期间 2025-01),可重复跑。
覆盖:IFRS 资产负债表平衡 / 与 CAS 合计一致 / 本年利润 = CAS 净利润 / 1221.03 单列到 WHT 行
      → 展示币种(NGN)折算 → 非法 standard 拦截 → IFRS Excel 导出。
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

# 停用本次测试帐套,避免帐套下拉越来越长
ok(call("PUT", f"/finance/books/{B}", T["wangwu"], {"code": code, "nameZh": "IFRS 测试帐套", "nameEn": "IFRS Test Ledger", "startPeriod": "2025-01", "parentId": None,
                                                    "externalCode": None, "closedPeriod": None, "isActive": False}))
print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
