#!/usr/bin/env python3
"""自建总账端到端测试(只用标准库)

用法:python3 scripts/gl-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建一个独立的测试帐套(启用期间 2025-01),不影响其他数据。
覆盖:期初余额(平衡校验、损益科目拦截、辅助核算)→ 手工凭证(外币、借贷平衡、启用前拦截、制单人不能自审)
      → 科目汇总(含上级汇总)/ 明细账(逐笔余额、本月合计、本年累计)/ 辅助余额表
      → 资产负债表平衡(未结转损益计入未分配利润)/ 利润表 → 结转损益 → 结账顺序与拦截 / 反结账
      → 年末利润转未分配利润 → 报表导出 / 报送包。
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi", "zhangsan"]}
users = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["wangwu"]))}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
code = f"GL{random.randint(1000, 9999)}"
book = ok(call("POST", "/finance/books", T["wangwu"], {"code": code, "nameZh": "总账测试帐套", "nameEn": "GL Test Ledger", "startPeriod": "2025-01", "parentId": None, "externalCode": None, "closedPeriod": None, "isActive": True}))
B = book["id"]


def line(summary, acc, side, amount, **kw):
    return {"summary": summary, "accountCode": acc, "side": side, "amount": amount, **kw}


def manual(user, date, summary, lines):
    return call("POST", "/finance/vouchers/manual", T[user], {"bookId": B, "date": date, "summary": summary, "attachments": 1, "lines": lines})


print("① 期初余额")
status, res = call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": [{"accountCode": "1002", "amount": 100000}, {"accountCode": "4001", "amount": 90000}]})
check("期初不平衡被拒绝并给出差额", status == 400 and "10000" in res.get("message", ""), res.get("message"))
status, res = call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": [{"accountCode": "6602.03", "amount": 1}, {"accountCode": "4001", "amount": 1}]})
check("损益类科目不能录期初", status == 400, res.get("message"))
status, res = call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": [{"accountCode": "1221.01", "amount": 5000}, {"accountCode": "4001", "amount": 5000}]})
check("期初也校验辅助核算(员工借款须填员工)", status == 400 and "员工" in res.get("message", ""), res.get("message"))
OPEN = [{"accountCode": "1002", "amount": 100000}, {"accountCode": "1221.01", "amount": 5000, "employeeId": users["zhangsan"]}, {"accountCode": "4001", "amount": 105000}]
ok(call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": OPEN}))
op = ok(call("GET", f"/finance/opening/{B}", T["wangwu"]))
check("期初保存为启用前一个月的期初凭证(已审核)", op["openingPeriod"] == "2024-12" and op["voucherNo"].startswith("期初-") and len(op["lines"]) == 3
      and next(l for l in op["lines"] if l["accountCode"] == "4001")["amount"] == 105000, op)

print("② 手工凭证")
status, res = manual("wangwu", "2025-01-10", "不平衡", [line("办公费", "6602.03", "debit", 2000, deptId=orgs["FIN"]), line("付款", "1002", "credit", 1999)])
check("借贷不平衡被拒绝", status == 400, res.get("message"))
status, res = manual("wangwu", "2024-12-20", "启用前", [line("x", "1002", "debit", 1), line("x", "4001", "credit", 1)])
check("早于启用期间被拒绝", status == 400 and "启用" in res.get("message", ""), res.get("message"))
check("员工不能录凭证", manual("zhangsan", "2025-01-10", "x", [line("x", "1002", "debit", 1), line("x", "4001", "credit", 1)])[0] == 403)
v1 = ok(manual("wangwu", "2025-01-10", "支付办公费", [line("办公费", "6602.03", "debit", 2000, deptId=orgs["FIN"]), line("付办公费", "1002", "credit", 2000)]))
v2 = ok(manual("wangwu", "2025-01-15", "收到补贴", [line("收补贴", "1002", "debit", 10000), line("政府补贴", "6301", "credit", 10000)]))
v3 = ok(manual("wangwu", "2025-01-20", "收到美元赔款", [line("收美元", "1002", "debit", 100, currency="USD", rate=7.2), line("赔款收入", "6301", "credit", 720)]))
check("手工凭证按帐套编号", v1["voucherNo"].startswith(f"记-{code}-202501-"), v1)
status, res = call("POST", f"/finance/vouchers/{v1['id']}/approve", T["wangwu"])
check("制单人不能审核自己的凭证", status == 400 and "制单人" in res.get("message", ""), res.get("message"))
vd = ok(call("GET", f"/finance/vouchers/{v3['id']}", T["wangwu"]))
check("外币分录:原币 100 USD × 7.2 = 720 本位币", vd["lines"][0]["currency"] == "USD" and float(vd["lines"][0]["debit"]) == 720 and float(vd["lines"][0]["origAmount"]) == 100)
ok(call("PUT", f"/finance/vouchers/manual/{v2['id']}", T["wangwu"], {"bookId": B, "date": "2025-01-16", "summary": "收到补贴(改)", "attachments": 2,
                                                                    "lines": [line("收补贴", "1002", "debit", 10000), line("政府补贴", "6301", "credit", 10000)]}))
check("待审核手工凭证可修改", ok(call("GET", f"/finance/vouchers/{v2['id']}", T["wangwu"]))["summary"] == "收到补贴(改)")
check("手工凭证不能「重新生成」", call("POST", f"/finance/vouchers/{v1['id']}/regenerate", T["wangwu"])[0] == 400)
st = ok(call("GET", f"/finance/close/status?bookId={B}&period=2025-01", T["wangwu"]))
check("结账检查:有 3 张待审核凭证", st["pendingVouchers"] == 3, st)
status, res = call("POST", "/finance/close/pl", T["wangwu"], {"bookId": B, "period": "2025-01"})
check("有待审核凭证时不能结转损益", status == 400, res.get("message"))
for v in (v1, v2, v3):
    ok(call("POST", f"/finance/vouchers/{v['id']}/approve", T["qianqi"]))

print("③ 账簿")
sm = ok(call("GET", f"/finance/ledger/summary?bookId={B}&from=2025-01&to=2025-01", T["wangwu"]))
rows = {r["code"]: r for r in sm["rows"]}
check("科目汇总:银行 期初 100,000 / 借 10,720 / 贷 2,000 / 期末 108,720", (rows["1002"]["opening"], rows["1002"]["debit"], rows["1002"]["credit"], rows["1002"]["closing"]) == (100000, 10720, 2000, 108720), rows.get("1002"))
check("上级科目汇总行(6602 管理费用 = 下级之和)", rows.get("6602", {}).get("debit") == 2000 and not rows["6602"]["isLeaf"])
check("本期借贷合计相等", sm["total"]["debit"] == sm["total"]["credit"], sm["total"])
dt = ok(call("GET", f"/finance/ledger/detail?bookId={B}&accountCode=1002&from=2025-01&to=2025-01", T["wangwu"]))
kinds = [r["kind"] for r in dt["rows"]]
bals = [r["balance"] for r in dt["rows"] if r["kind"] == "line"]
check("明细账:期初 → 3 笔 → 本月合计 → 本年累计", kinds == ["opening", "line", "line", "line", "month", "ytd"], kinds)
check("明细账逐笔余额 98,000 → 108,000 → 108,720", bals == [98000, 108000, 108720], bals)
ax = ok(call("GET", f"/finance/ledger/aux?bookId={B}&accountCode=1221&dim=employeeId&from=2025-01&to=2025-01", T["wangwu"]))
check("辅助余额表:员工借款按员工(张三 5,000)", len(ax["rows"]) == 1 and ax["rows"][0]["key"] == users["zhangsan"] and ax["rows"][0]["closing"] == 5000, ax["rows"])

print("④ 财务报表")
bs = ok(call("GET", f"/finance/statements/balance-sheet?bookId={B}&period=2025-01", T["wangwu"]))
item = lambda rows, c: next(r for r in rows if r["code"] == c)
check("资产负债表平衡:资产 113,720 = 负债和权益 113,720", bs["balanced"] and item(bs["assets"], "A99")["closing"] == 113720 and item(bs["liabilities"], "E99")["closing"] == 113720, bs["diff"])
check("未结转损益计入未分配利润 8,720", item(bs["liabilities"], "E04")["closing"] == 8720)
check("年初余额 = 期初(资产 105,000)", item(bs["assets"], "A99")["yearStart"] == 105000)
check("没有未归类科目", not bs["unmapped"], bs["unmapped"])
inc = ok(call("GET", f"/finance/statements/income?bookId={B}&period=2025-01", T["wangwu"]))
check("利润表:营业外收入 10,720 / 管理费用 2,000 / 净利润 8,720", (item(inc["rows"], "P11")["current"], item(inc["rows"], "P05")["current"], item(inc["rows"], "P30")["current"]) == (10720, 2000, 8720), inc["rows"])

print("⑤ 结转损益与结账")
status, res = call("POST", "/finance/close", T["wangwu"], {"bookId": B, "period": "2025-01"})
check("损益未结转不能结账", status == 400 and "损益" in res.get("message", ""), res.get("message"))
pl = ok(call("POST", "/finance/close/pl", T["wangwu"], {"bookId": B, "period": "2025-01"}))
pv = ok(call("GET", f"/finance/vouchers/{pl['ids'][0]}", T["wangwu"]))
by = {}
for l in pv["lines"]:
    by[l["accountCode"]] = by.get(l["accountCode"], 0) + float(l["credit"]) - float(l["debit"])
check("结转凭证:收入、费用转本年利润(贷 8,720)", abs(by.get("4103", 0) - 8720) < 0.01 and abs(by.get("6301", 0) + 10720) < 0.01 and abs(by.get("6602.03", 0) - 2000) < 0.01, by)
check("重复结转被拒绝", call("POST", "/finance/close/pl", T["wangwu"], {"bookId": B, "period": "2025-01"})[0] == 400)
ok(call("POST", f"/finance/vouchers/{pl['ids'][0]}/approve", T["qianqi"]))
inc = ok(call("GET", f"/finance/statements/income?bookId={B}&period=2025-01", T["wangwu"]))
bs = ok(call("GET", f"/finance/statements/balance-sheet?bookId={B}&period=2025-01", T["wangwu"]))
check("结转后利润表不受影响(剔除结转凭证),资产负债表仍平衡", item(inc["rows"], "P30")["current"] == 8720 and bs["balanced"] and item(bs["liabilities"], "E04")["closing"] == 8720)
check("跳期结账被拒绝", call("POST", "/finance/close", T["wangwu"], {"bookId": B, "period": "2025-03"})[0] == 400)
ok(call("POST", "/finance/close", T["wangwu"], {"bookId": B, "period": "2025-01"}))
status, res = manual("wangwu", "2025-01-28", "已结账期间", [line("x", "1002", "debit", 1), line("x", "6301", "credit", 1)])
check("已结账期间不能再录凭证", status == 400 and "结账" in res.get("message", ""), res.get("message"))
check("启用期间结账后期初锁定", call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": OPEN})[0] == 400)
check("反结账回到未结账", ok(call("POST", "/finance/close/reopen", T["wangwu"], {"bookId": B}))["closedPeriod"] is None)
ok(call("POST", "/finance/close", T["wangwu"], {"bookId": B, "period": "2025-01"}))

print("⑥ 年末利润分配")
v4 = ok(manual("wangwu", "2025-12-10", "年末收入", [line("收款", "1002", "debit", 5000), line("其他收入", "6301", "credit", 5000)]))
ok(call("POST", f"/finance/vouchers/{v4['id']}/approve", T["qianqi"]))
pl12 = ok(call("POST", "/finance/close/pl", T["wangwu"], {"bookId": B, "period": "2025-12"}))
ok(call("POST", f"/finance/vouchers/{pl12['ids'][0]}/approve", T["qianqi"]))
sm = {r["code"]: r for r in ok(call("GET", f"/finance/ledger/summary?bookId={B}&from=2025-12&to=2025-12", T["wangwu"]))["rows"]}
check("12 月结转后本年利润清零、未分配利润 = 全年 13,720", sm.get("4103", {}).get("closing", 0) == 0 and sm.get("4104.01", {}).get("closing") == 13720, (sm.get("4103"), sm.get("4104.01")))
bs = ok(call("GET", f"/finance/statements/balance-sheet?bookId={B}&period=2025-12", T["wangwu"]))
check("年末资产负债表平衡,未分配利润 13,720", bs["balanced"] and item(bs["liabilities"], "E04")["closing"] == 13720)

print("⑦ 导出与报送包")
status, data = call("GET", f"/finance/statements/export?bookId={B}&period=2025-12", T["wangwu"], raw=True)
check("报表导出 Excel", status == 200 and data[:2] == b"PK")
pkg = ok(call("GET", f"/finance/report-package?bookId={B}&period=2025-12", T["wangwu"]))
check("报送包:标准结构、平衡、含科目余额与两张报表", pkg["schema"] == "ai-erp.report-package/v1" and pkg["checks"]["balanced"]
      and any(r["account"] == "1002" for r in pkg["trialBalance"]) and pkg["balanceSheet"] and pkg["incomeStatement"], pkg["checks"])
status, res = call("POST", "/finance/report-package/push", T["wangwu"], {"bookId": B, "period": "2025-12"})
check("未配置报送地址时推送给出明确提示", status == 400 and "report webhook" in res.get("message", ""), res.get("message"))
check("员工不能看报表", call("GET", f"/finance/statements/balance-sheet?bookId={B}&period=2025-12", T["zhangsan"])[0] == 403)

# 停用本次测试帐套,避免帐套下拉越来越长(数据保留,可在财务设置里查看)
ok(call("PUT", f"/finance/books/{B}", T["wangwu"], {"code": code, "nameZh": "总账测试帐套", "nameEn": "GL Test Ledger", "startPeriod": "2025-01", "parentId": None,
                                                    "externalCode": None, "closedPeriod": "2025-01", "isActive": False}))

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
