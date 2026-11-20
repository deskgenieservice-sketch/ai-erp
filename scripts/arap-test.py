#!/usr/bin/env python3
"""往来核销与账龄端到端测试(只用标准库)

用法:python3 scripts/arap-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建独立的测试帐套和往来单位,结束时停用,不影响其他数据。
覆盖:往来科目清单 → 账龄(不核销时按先进先出虚拟冲抵)→ 自动核销(同合同优先)→ 截至日之后的核销不计入
      → 手工核销(部分核销、超额 / 不平 / 跨单位拦截)→ 凭证反审核自动解除核销 → 导出 → 权限。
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
            return (r.status, r.headers.get("Content-Type", ""), r.read()) if raw else (r.status, json.load(r))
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi", "liushier", "zhangsan"]}
n = random.randint(1000, 9999)
P = ok(call("POST", "/masterdata/admin/partner", T["wangwu"], {"code": "", "nameZh": f"账龄测试客户{n}", "nameEn": f"Aging Customer {n}", "kinds": ["customer"]}))["id"]
P2 = ok(call("POST", "/masterdata/admin/partner", T["wangwu"], {"code": "", "nameZh": f"账龄测试客户{n}B", "nameEn": f"Aging Customer {n}B", "kinds": ["customer"]}))["id"]
PJ = ok(call("GET", "/masterdata/projects", T["wangwu"]))[0]["id"]
book = ok(call("POST", "/finance/books", T["wangwu"], {"code": f"AR{n}", "nameZh": "账龄测试帐套", "nameEn": "Aging Test Ledger", "startPeriod": "2025-01",
                                                      "parentId": None, "externalCode": None, "closedPeriod": None, "isActive": True}))
B = book["id"]
AR = {"projectId": PJ, "partnerId": P}
ok(call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": [{"accountCode": "1122", "amount": 1000, "contractCode": "CT-OPEN", **AR}, {"accountCode": "4001", "amount": 1000}]}))


def voucher(date, summary, lines):
    v = ok(call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": B, "date": date, "summary": summary, "lines": lines}))
    ok(call("POST", f"/finance/vouchers/{v['id']}/approve", T["qianqi"]))
    return v["id"]


def invoice(date, amount, ct, partner=P):
    aux = {"projectId": PJ, "partnerId": partner, "contractCode": ct}
    return voucher(date, f"确认应收 {ct}", [{"summary": "应收", "accountCode": "1122", "side": "debit", "amount": amount, **aux},
                                            {"summary": "收入", "accountCode": "6001.01", "side": "credit", "amount": amount, "projectId": PJ, "contractCode": ct}])


def receipt(date, amount, ct):
    return voucher(date, f"收款 {ct}", [{"summary": "收款", "accountCode": "1002", "side": "debit", "amount": amount},
                                        {"summary": "收款冲应收", "accountCode": "1122", "side": "credit", "amount": amount, "projectId": PJ, "partnerId": P, "contractCode": ct}])


V1 = invoice("2025-01-15", 5000, "CT-A")
V2 = invoice("2025-03-10", 3000, "CT-B")
R1 = receipt("2025-02-01", 2000, "CT-A")
R2 = receipt("2025-05-05", 3000, "CT-B")
invoice("2025-02-20", 700, "CT-X", partner=P2)


def aging(as_of, account="1122"):
    r = ok(call("GET", f"/finance/arap/aging?accountCode={account}&asOf={as_of}", T["wangwu"]))
    return r, next((x for x in r["rows"] if x["dimValue"] == P), None)


print("① 往来科目与账龄(未核销)")
accs = {a["code"]: a for a in ok(call("GET", "/finance/arap/accounts", T["wangwu"]))}
check("往来科目含应收、应付(往来单位)与员工借款(员工)", accs["1122"]["dim"] == "partnerId" and accs["2202.01"]["dim"] == "partnerId" and accs["1221.01"]["dim"] == "employeeId")
check("非往来科目被拒绝", call("GET", "/finance/arap/aging?accountCode=6602.03&asOf=2025-06-30", T["wangwu"])[0] == 400)
r, row = aging("2025-06-30")
check("余额 4,000 = 1,000 + 5,000 + 3,000 − 2,000 − 3,000", row and row["balance"] == 4000, row)
check("未核销时先进先出:期初与 1 月发票先被冲掉,剩 1 月 1,000 + 3 月 3,000 都在 91-180 天", row["buckets"] == [0, 0, 0, 4000, 0, 0], row["buckets"])
check("账龄分段 30/60/90/180/365", r["buckets"] == [30, 60, 90, 180, 365])

print("② 自动核销(同合同优先)")
res = ok(call("POST", "/finance/arap/auto-settle", T["wangwu"], {"accountCode": "1122", "dimValue": P}))
check("生成 2 组核销,共 5,000", res["settlements"] == 2 and res["amount"] == 5000, res)
r, row = aging("2025-06-30")
check("按合同核销后:期初 1,000 落 181-365 天,1 月发票余 3,000 落 91-180 天", row["buckets"] == [0, 0, 0, 3000, 1000, 0] and row["balance"] == 4000, row["buckets"])
r, row = aging("2025-03-31")
check("截至 3/31:5 月的收款及其核销都不计入,余额 7,000", row["balance"] == 7000, row)
check("截至 3/31 账龄:0-30 天 3,000;61-90 天 4,000(期初 + 1 月余额)", row["buckets"] == [3000, 0, 4000, 0, 0, 0], row["buckets"])
op = ok(call("GET", f"/finance/arap/open?accountCode=1122&dimValue={P}", T["wangwu"]))
check("核销工作台:未清增加方 2 条、减少方 0 条", len(op["increases"]) == 2 and not op["decreases"] and op["balance"] == 4000, op)
res = ok(call("POST", "/finance/arap/auto-settle", T["wangwu"], {"accountCode": "1122", "dimValue": P}))
check("重复自动核销不会重复冲", res["settlements"] == 0)

print("③ 手工核销")
hist = ok(call("GET", f"/finance/arap/history?accountCode=1122&dimValue={P}", T["wangwu"]))
ok(call("POST", "/finance/arap/unsettle", T["wangwu"], {"accountCode": "1122", "ids": [h["id"] for h in hist]}))
items = {i["voucherId"]: i for i in ok(call("GET", f"/finance/arap/items?accountCode=1122&dimValue={P}", T["wangwu"]))["items"]}
opening = next(i for i in items.values() if i["voucherNo"].startswith("期初"))
check("取消核销后全部回到未清", all(i["settled"] == 0 for i in items.values()))
S = lambda its: call("POST", "/finance/arap/settle", T["wangwu"], {"accountCode": "1122", "items": its})
st, res = S([{"voucherLineId": items[R2]["id"], "amount": 3000}, {"voucherLineId": items[V1]["id"], "amount": 2500}])
check("两边不等被拒绝", st == 400 and "相等" in res.get("message", ""), res.get("message"))
st, res = S([{"voucherLineId": items[R2]["id"], "amount": 6000}, {"voucherLineId": items[V1]["id"], "amount": 6000}])
check("超过未核销金额被拒绝", st == 400 and "超过" in res.get("message", ""), res.get("message"))
other = ok(call("GET", f"/finance/arap/items?accountCode=1122&dimValue={P2}", T["wangwu"]))["items"][0]
st, res = S([{"voucherLineId": items[R2]["id"], "amount": 700}, {"voucherLineId": other["id"], "amount": 700}])
check("不能跨往来单位核销", st == 400, res.get("message"))
ok(S([{"voucherLineId": items[R2]["id"], "amount": 3000}, {"voucherLineId": opening["id"], "amount": 1000}, {"voucherLineId": items[V1]["id"], "amount": 2000}]))
ok(S([{"voucherLineId": items[R1]["id"], "amount": 1500}, {"voucherLineId": items[V2]["id"], "amount": 1500}]))
items = {i["voucherId"]: i for i in ok(call("GET", f"/finance/arap/items?accountCode=1122&dimValue={P}", T["wangwu"]))["items"]}
check("部分核销:1 月发票已核 2,000 余 3,000;2 月收款余 500", items[V1]["settled"] == 2000 and items[V1]["open"] == 3000 and items[R1]["open"] == 500, (items[V1], items[R1]))
r, row = aging("2025-06-30")
check("手工核销后账龄:剩余收款 500 先进先出冲 1 月发票,91-180 天 4,000", row["buckets"] == [0, 0, 0, 4000, 0, 0] and row["balance"] == 4000, row["buckets"])

print("④ 凭证反审核自动解除核销 / 导出 / 权限")
ok(call("POST", f"/finance/vouchers/{R2}/unapprove", T["qianqi"]))
hist = ok(call("GET", f"/finance/arap/history?accountCode=1122&dimValue={P}", T["wangwu"]))
check("收款凭证反审核 → 含它的核销自动解除,只剩 1 组", len(hist) == 1 and hist[0]["amount"] == 1500, hist)
ok(call("POST", f"/finance/vouchers/{R2}/approve", T["qianqi"]))
st, ctype, body = call("GET", "/finance/arap/aging/export?accountCode=1122&asOf=2025-06-30", T["wangwu"], raw=True)
check("账龄分析导出 Excel", st == 200 and "spreadsheet" in ctype and body[:2] == b"PK")
r = ok(call("GET", "/finance/arap/aging?accountCode=1122&asOf=2025-06-30&buckets=90,365", T["wangwu"]))
row = next(x for x in r["rows"] if x["dimValue"] == P)
check("自定义分段 90/365", r["buckets"] == [90, 365] and len(row["buckets"]) == 3 and row["buckets"][1] == 4000, row)
check("分段须递增", call("GET", "/finance/arap/aging?accountCode=1122&asOf=2025-06-30&buckets=90,30", T["wangwu"])[0] == 400)
check("出纳可看账龄但不能核销", call("GET", "/finance/arap/aging?accountCode=1122&asOf=2025-06-30", T["liushier"])[0] == 200
      and call("POST", "/finance/arap/auto-settle", T["liushier"], {"accountCode": "1122"})[0] == 403)
check("普通员工无权查看", call("GET", "/finance/arap/aging?accountCode=1122&asOf=2025-06-30", T["zhangsan"])[0] == 403)

# 清理:停用测试帐套(停用帐套的分录不再参与往来与账龄)与测试往来单位
ok(call("PUT", f"/finance/books/{B}", T["wangwu"], {"code": f"AR{n}", "nameZh": "账龄测试帐套", "nameEn": "Aging Test Ledger", "startPeriod": "2025-01", "parentId": None,
                                                    "externalCode": None, "closedPeriod": None, "isActive": False}))
r, row = aging("2025-06-30")
check("帐套停用后不再出现在账龄里", row is None)
for p in (P, P2):
    ok(call("PUT", f"/masterdata/admin/partner/{p}/active", T["wangwu"], {"active": False}))

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
