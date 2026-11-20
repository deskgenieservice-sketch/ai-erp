#!/usr/bin/env python3
"""税务台账端到端测试(只用标准库)

用法:python3 scripts/tax-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。手工凭证记在每次新建的测试帐套里,结束时停用;收付款单在默认帐套生成的凭证结束时作废。
覆盖:税码主数据 → 凭证带税码 / 计税依据(未填推算、科目不符拦截、未标税码归默认税码)→ 按税码汇总与明细
      → 增值税申报汇总(销项 − 进项 − 留抵)→ 月末结转(幂等、无销项拦截、留抵结转下期)→ 缴纳
      → 尼日利亚 VAT 与 WHT(代扣 / 缴纳 / 被扣缴)→ 收付款单预提税过账 → 红冲带税码冲减 → 导出 → 权限。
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi", "zhangsan", "liushier", "lisi", "zhoushi"]}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
PJ = ok(call("GET", "/masterdata/projects", T["wangwu"]))[0]["id"]
n = random.randint(1000, 9999)
P = ok(call("POST", "/masterdata/admin/partner", T["wangwu"], {"code": "", "nameZh": f"税务测试单位{n}", "nameEn": f"Tax Partner {n}", "kinds": ["customer", "supplier"], "taxNo": f"TIN-{n}"}))["id"]
P2 = ok(call("POST", "/masterdata/admin/partner", T["wangwu"], {"code": "", "nameZh": f"税务测试房东{n}", "nameEn": f"Tax Landlord {n}", "kinds": ["supplier"]}))["id"]
B = ok(call("POST", "/finance/books", T["wangwu"], {"code": f"TX{n}", "nameZh": "税务测试帐套", "nameEn": "Tax Test Ledger", "startPeriod": "2025-01",
                                                   "parentId": None, "externalCode": None, "closedPeriod": None, "isActive": True}))["id"]
PBC = {"projectId": PJ, "partnerId": P, "contractCode": "CT-TAX"}
vouchers_to_void = []


def L(acc, side, amount, **x):
    return {"summary": x.pop("summary", "测试"), "accountCode": acc, "side": side, "amount": amount, **x}


def v(date, summary, lines, approve=True):
    st, res = call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": B, "date": date, "summary": summary, "lines": lines})
    if st >= 400:
        return st, res
    if approve:
        ok(call("POST", f"/finance/vouchers/{res['data']['id']}/approve", T["qianqi"]))
    return st, res["data"]["id"]


def summary(period, jur):
    s = ok(call("GET", f"/finance/tax/summary?bookId={B}&period={period}", T["wangwu"]))
    return next((j for j in s["jurisdictions"] if j["jurisdiction"] == jur), None)


print("① 税码与凭证带税码")
codes = {c["code"]: c for c in ok(call("GET", "/finance/tax/codes", T["wangwu"]))}
check("预置中国增值税与尼日利亚 VAT / WHT 税码", codes["CN-VAT13-OUT"]["glAccountCode"] == "2221.02" and float(codes["NG-VAT-OUT"]["rate"]) == 7.5 and codes["NG-WHT5-PAY"]["kind"] == "wht_payable")
check("出纳不能维护税码", call("POST", "/masterdata/admin/tax-code", T["liushier"], {})[0] == 403)
st, res = v("2025-03-05", "错误税码", [L("1405", "debit", 1000, projectId=PJ), L("2221.01", "debit", 130, taxCode="CN-VAT13-OUT"), L("2202.01", "credit", 1130, **PBC)])
check("税码与分录科目不符被拒绝", st == 400 and "2221.02" in res.get("message", ""), res.get("message"))
_, S1 = v("2025-03-10", "销售货物 13%", [L("1122", "debit", 11300, **PBC), L("6001.01", "credit", 10000, projectId=PJ, contractCode="CT-TAX"), L("2221.02", "credit", 1300, taxCode="CN-VAT13-OUT")])
_, S2 = v("2025-03-12", "技术服务 6%", [L("1122", "debit", 10600, **PBC), L("6001.01", "credit", 10000, projectId=PJ, contractCode="CT-TAX"), L("2221.02", "credit", 600, taxCode="CN-VAT6-OUT", taxBase=10000)])
v("2025-03-15", "零星销售(未标税码)", [L("1002", "debit", 1130), L("6001.01", "credit", 1000, projectId=PJ, contractCode="CT-TAX"), L("2221.02", "credit", 130)])
v("2025-03-18", "采购材料取得专票", [L("1405", "debit", 5000, projectId=PJ), L("2221.01", "debit", 650, taxCode="CN-VAT13-IN"), L("2202.01", "credit", 5650, **PBC)])

print("② 按税码汇总与明细")
led = {r["code"]: r for r in ok(call("GET", f"/finance/tax/ledger?bookId={B}&from=2025-03&to=2025-03", T["wangwu"]))["rows"]}
check("13% 销项:带税码 1,300 + 未标税码 130 归默认税码,计税依据推算 11,000", led["CN-VAT13-OUT"]["tax"] == 1430 and led["CN-VAT13-OUT"]["base"] == 11000 and led["CN-VAT13-OUT"]["estimated"], led.get("CN-VAT13-OUT"))
check("6% 销项按填写的计税依据 10,000", led["CN-VAT6-OUT"]["tax"] == 600 and led["CN-VAT6-OUT"]["base"] == 10000 and not led["CN-VAT6-OUT"]["estimated"])
check("13% 进项 650", led["CN-VAT13-IN"]["tax"] == 650)
d = ok(call("GET", f"/finance/tax/detail?bookId={B}&from=2025-03&to=2025-03&code=CN-VAT13-OUT", T["wangwu"]))
check("税码明细 2 笔:一笔带税码、一笔未标税码(依据为推算)", len(d) == 2 and sorted(x["tax"] for x in d) == [130, 1300] and all(x["estimated"] for x in d), d)

print("③ 增值税申报与结转")
cn = summary("2025-03", "CN")
check("3 月:销项 2,030 − 进项 650 = 应纳 1,380,申报截止次月 15 日", cn["vat"]["output"] == 2030 and cn["vat"]["input"] == 650 and cn["vat"]["payable"] == 1380 and cn["dueDate"] == "2025-04-15", cn["vat"])
r = ok(call("POST", "/finance/tax/vat-transfer", T["wangwu"], {"bookId": B, "period": "2025-03", "jurisdiction": "CN"}))
vd = ok(call("GET", f"/finance/vouchers/{r['ids'][0]}", T["wangwu"]))
Lx = {l["accountCode"]: l for l in vd["lines"]}
check("结转凭证:借 销项 2,030 贷 进项 650、未交增值税 1,380", float(Lx["2221.02"]["debit"]) == 2030 and float(Lx["2221.01"]["credit"]) == 650 and float(Lx["2221.04"]["credit"]) == 1380, vd["lines"])
r2 = ok(call("POST", "/finance/tax/vat-transfer", T["wangwu"], {"bookId": B, "period": "2025-03", "jurisdiction": "CN"}))
check("同期重复结转不生成新凭证", r2["ids"] == [] and r2["existing"] == vd["voucherNo"])
ok(call("POST", f"/finance/vouchers/{r['ids'][0]}/approve", T["qianqi"]))
cn = summary("2025-03", "CN")
check("结转后应税额不变,未交增值税余额 1,380", cn["vat"]["output"] == 2030 and cn["vat"]["netBalance"] == 1380 and cn["vat"]["transfer"]["status"] == "approved", cn["vat"])
v("2025-04-10", "缴纳 3 月增值税", [L("2221.04", "debit", 1380), L("1002", "credit", 1380)])
v("2025-04-20", "采购取得 9% 专票", [L("1405", "debit", 10000, projectId=PJ), L("2221.01", "debit", 900, taxCode="CN-VAT9-IN"), L("2202.01", "credit", 10900, **PBC)])
cn = summary("2025-04", "CN")
check("4 月:已缴 1,380,未交余额 0;只有进项 900 → 留抵 900", cn["vat"]["paid"] == 1380 and cn["vat"]["netBalance"] == 0 and cn["vat"]["carriedForward"] == 900, cn["vat"])
check("没有销项时不能结转", call("POST", "/finance/tax/vat-transfer", T["wangwu"], {"bookId": B, "period": "2025-04", "jurisdiction": "CN"})[0] == 400)
v("2025-05-08", "销售 13%", [L("1122", "debit", 4520, **PBC), L("6001.01", "credit", 4000, projectId=PJ, contractCode="CT-TAX"), L("2221.02", "credit", 520, taxCode="CN-VAT13-OUT")])
cn = summary("2025-05", "CN")
check("5 月:上期留抵 900,销项 520 → 应纳 0,继续留抵 380", cn["vat"]["broughtForward"] == 900 and cn["vat"]["payable"] == 0 and cn["vat"]["carriedForward"] == 380, cn["vat"])
r = ok(call("POST", "/finance/tax/vat-transfer", T["wangwu"], {"bookId": B, "period": "2025-05", "jurisdiction": "CN"}))
vd = ok(call("GET", f"/finance/vouchers/{r['ids'][0]}", T["wangwu"]))
check("留抵结转:借 销项 520 贷 进项 520,不产生未交增值税", sorted((l["accountCode"], float(l["debit"]), float(l["credit"])) for l in vd["lines"]) == [("2221.01", 0, 520), ("2221.02", 520, 0)], vd["lines"])

print("④ 尼日利亚 VAT 与 WHT")
v("2025-03-20", "Lagos 销售含 VAT", [L("1122", "debit", 10750, **PBC), L("6001.01", "credit", 10000, projectId=PJ, contractCode="CT-TAX"), L("2221.10", "credit", 750, taxCode="NG-VAT-OUT")])
v("2025-03-21", "进货含 VAT", [L("1405", "debit", 4000, projectId=PJ), L("2221.11", "debit", 300, taxCode="NG-VAT-IN"), L("2202.01", "credit", 4300, **PBC)])
v("2025-03-22", "付供应商货款代扣 5% WHT", [L("2202.01", "debit", 20000, **PBC), L("1002", "credit", 19000), L("2221.13", "credit", 1000, partnerId=P, taxCode="NG-WHT5-PAY", taxBase=20000)])
v("2025-03-25", "付房租代扣 10% WHT", [L("6602.03", "debit", 50000, deptId=orgs["FIN"]), L("1002", "credit", 45000), L("2221.13", "credit", 5000, partnerId=P2, taxCode="NG-WHT10-PAY")])
v("2025-03-28", "客户付款扣 5% WHT", [L("1002", "debit", 9500), L("1221.03", "debit", 500, partnerId=P, taxCode="NG-WHT5-REC"), L("1122", "credit", 10000, **PBC)])
ng = summary("2025-03", "NG")
check("NG VAT:销项 750 − 进项 300 = 450,截止次月 21 日", ng["vat"]["output"] == 750 and ng["vat"]["input"] == 300 and ng["vat"]["payable"] == 450 and ng["dueDate"] == "2025-04-21", ng["vat"])
check("WHT:代扣 6,000 待缴 6,000;被扣缴抵税凭证 500", ng["wht"]["withheld"] == 6000 and ng["wht"]["outstanding"] == 6000 and ng["wht"]["credits"] == 500 and ng["wht"]["creditBalance"] == 500, ng["wht"])
w = ok(call("GET", f"/finance/tax/wht?bookId={B}&from=2025-03&to=2025-03&side=payable", T["wangwu"]))
by = {x["partnerId"]: x for x in w["rows"]}
check("WHT 代扣清单按单位:5% 计税依据 20,000;10% 依据推算 50,000", by[P]["tax"] == 1000 and by[P]["base"] == 20000 and by[P2]["tax"] == 5000 and by[P2]["base"] == 50000, w["rows"])
v("2025-04-15", "缴纳 3 月 WHT(部分)", [L("2221.13", "debit", 1000, partnerId=P), L("1002", "credit", 1000)])
ng = summary("2025-04", "NG")
check("4 月缴纳 WHT 1,000 不算新的代扣,待缴余 5,000", ng["wht"]["remitted"] == 1000 and ng["wht"]["withheld"] == 0 and ng["wht"]["outstanding"] == 5000, ng["wht"])
r = ok(call("POST", "/finance/tax/vat-transfer", T["wangwu"], {"bookId": B, "period": "2025-03", "jurisdiction": "NG"}))
vd = ok(call("GET", f"/finance/vouchers/{r['ids'][0]}", T["wangwu"]))
check("NG VAT 结转到 VAT 应缴净额 450", any(l["accountCode"] == "2221.12" and float(l["credit"]) == 450 for l in vd["lines"]), vd["lines"])

print("⑤ 收付款单预提税")
cust = ok(call("GET", "/masterdata/partners?kind=customer", T["wangwu"]))[0]["id"]


def fund(kind, body, submit=True):
    d = ok(call("GET", f"/biz/{kind}/defaults", T["wangwu"]))
    d.update({"partnerId": cust, "currency": "CNY", "rate": 1, "method": "TT", **body})
    doc = ok(call("POST", f"/biz/{kind}", T["wangwu"], d))["id"]
    return doc, ok(call("GET", f"/biz/{kind}/{doc}", T["wangwu"]))


doc, d = fund("receipt", {"totalAmount": 100000, "whtCode": "NG-WHT5-PAY"})
st, res = call("POST", f"/biz/receipt/{doc}/submit", T["wangwu"], {})
check("收款单不能选代扣类税码", st == 400, res.get("message"))
ok(call("DELETE", f"/biz/receipt/{doc}", T["wangwu"]))
doc, d = fund("receipt", {"totalAmount": 100000, "whtCode": "NG-WHT5-REC"})
check("收款单自动算预提税额 5,000", float(d["whtAmount"]) == 5000, d.get("whtAmount"))
ok(call("POST", f"/biz/receipt/{doc}/submit", T["wangwu"], {}))
for _ in range(5):
    moved = False
    for u in ["lisi", "wangwu", "qianqi", "zhoushi"]:
        st, x = call("GET", f"/biz/receipt/{doc}", T[u])
        if st == 200 and x["data"]["actions"]["approveTaskId"]:
            ok(call("POST", f"/workflow/tasks/{x['data']['actions']['approveTaskId']}/approve", T[u], {"comment": "同意"}))
            moved = True
            break
    if not moved:
        break
d = ok(call("GET", f"/biz/receipt/{doc}", T["wangwu"]))
vs = ok(call("GET", f"/finance/vouchers?keyword={d['docNo']}&pageSize=10", T["wangwu"]))["items"]
vouchers_to_void += [x["id"] for x in vs]
lines = ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"]))["lines"] if vs else []
Lx = {l["accountCode"]: l for l in lines}
check("收款凭证:银行实收 95,000 + 被扣缴 WHT 5,000(带税码与依据),冲应收 100,000",
      float(Lx["1002"]["debit"]) == 95000 and float(Lx["1221.03"]["debit"]) == 5000 and Lx["1221.03"]["taxCode"] == "NG-WHT5-REC" and float(Lx["1221.03"]["taxBase"]) == 100000
      and float(Lx["1122"]["credit"]) == 100000, lines)

print("⑥ 红冲冲减 / 导出 / 权限")
red = ok(call("POST", f"/finance/vouchers/{S2}/reverse", T["wangwu"], {"reason": "开票有误", "date": "2025-06-10"}))
ok(call("POST", f"/finance/vouchers/{red['id']}/approve", T["qianqi"]))
led = {r["code"]: r for r in ok(call("GET", f"/finance/tax/ledger?bookId={B}&from=2025-06&to=2025-06", T["wangwu"]))["rows"]}
check("红字凭证带税码冲减:6 月 6% 销项 −600、依据 −10,000", led["CN-VAT6-OUT"]["tax"] == -600 and led["CN-VAT6-OUT"]["base"] == -10000, led.get("CN-VAT6-OUT"))
st, body = call("GET", f"/finance/tax/export?bookId={B}&from=2025-01&to=2025-06", T["wangwu"], raw=True)
check("税务台账导出 Excel", st == 200 and body[:2] == b"PK")
check("普通员工无权查看税务台账", call("GET", f"/finance/tax/summary?bookId={B}&period=2025-03", T["zhangsan"])[0] == 403)
check("出纳可看不能结转", call("GET", f"/finance/tax/summary?bookId={B}&period=2025-03", T["liushier"])[0] == 200
      and call("POST", "/finance/tax/vat-transfer", T["liushier"], {"bookId": B, "period": "2025-06", "jurisdiction": "CN"})[0] == 403)

for vid in vouchers_to_void:
    call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
ok(call("PUT", f"/finance/books/{B}", T["wangwu"], {"code": f"TX{n}", "nameZh": "税务测试帐套", "nameEn": "Tax Test Ledger", "startPeriod": "2025-01", "parentId": None,
                                                    "externalCode": None, "closedPeriod": None, "isActive": False}))
for p in (P, P2):
    ok(call("PUT", f"/masterdata/admin/partner/{p}/active", T["wangwu"], {"active": False}))
print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
