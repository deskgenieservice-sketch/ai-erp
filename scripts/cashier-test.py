#!/usr/bin/env python3
"""出纳与银行对账端到端测试(只用标准库)

用法:python3 scripts/cashier-test.py [API地址]    (环境变量 KEEP=1 时不停用测试账户,便于在界面上查看)
前提:已执行 pnpm db:seed,server 已启动。每次运行新建独立的测试科目(1002.9xxx)、资金账户和帐套,结束时停用,不影响其他数据。
覆盖:资金账户(同科目同币种唯一)→ 收款单选收款账户(币种校验、凭证记到该账户科目)
      → 银行流水导入(GBK 编码 CSV、表头不在首行、借贷两列、合计行跳过、启用日前跳过、重复导入去重、坏文件拦截)
      → 自动勾兑(金额相同 + 日期相近)→ 手工多对一勾兑(金额不等被拒)→ 银行手续费流水直接生成凭证
      → 余额调节表(截至日之后才勾兑的仍算未达)→ 凭证反审核后勾兑自动解除 → 日记账 / 资金日报 → 权限。
"""
import json
import os
import random
import sys
import urllib.error
import urllib.request
import uuid

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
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


def upload(path, token, filename, content: bytes):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode("utf-8") + content + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + path, data=body, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi", "liushier", "zhangsan", "lisi", "zhoushi"]}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
n = random.randint(1000, 9999)
GL = f"1002.9{n}"

print("① 资金账户")
GLID = ok(call("POST", "/masterdata/admin/account", T["wangwu"], {"code": GL, "nameZh": f"银行存款-测试{n}", "nameEn": f"Bank test {n}", "parentCode": "1002",
                                                          "category": "asset", "direction": "debit", "isLeaf": True}))["id"]
acc_body = {"code": f"T{n}", "nameZh": f"测试银行户{n}", "nameEn": f"Test Bank {n}", "kind": "bank", "bankName": "测试银行", "accountNo": f"6222 0000 {n}",
            "currency": "cny", "glAccountCode": GL, "recStartDate": "2025-01-01", "stmtOpening": 10000, "sort": 99}
BA = ok(call("POST", "/masterdata/admin/bank-account", T["wangwu"], acc_body))["id"]
dup = dict(acc_body, code=f"T{n}B")
check("同一科目同一币种只能建一个资金账户", call("POST", "/masterdata/admin/bank-account", T["wangwu"], dup)[0] in (400, 409))
check("出纳不能维护资金账户(财务设置权限)", call("POST", "/masterdata/admin/bank-account", T["liushier"], dict(acc_body, code=f"T{n}C"))[0] == 403)
lst = ok(call("GET", "/masterdata/bank-accounts", T["zhangsan"]))
check("资金账户下拉含新账户,币种自动转大写", any(b["id"] == BA and b["currency"] == "CNY" for b in lst))

book = ok(call("POST", "/finance/books", T["wangwu"], {"code": f"CS{n}", "nameZh": "出纳测试帐套", "nameEn": "Cashier Test Ledger", "startPeriod": "2025-01",
                                                      "parentId": None, "externalCode": None, "closedPeriod": None, "isActive": True}))
B = book["id"]
ok(call("PUT", f"/finance/opening/{B}", T["wangwu"], {"lines": [{"accountCode": GL, "amount": 10000}, {"accountCode": "4001", "amount": 10000}]}))


def manual(date, summary, side, amount, counter="4001", **aux):
    """wangwu 制单、qianqi 审核;side 是银行一方的方向"""
    other = "credit" if side == "debit" else "debit"
    v = ok(call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": B, "date": date, "summary": summary, "lines": [
        {"summary": summary, "accountCode": GL, "side": side, "amount": amount},
        {"summary": summary, "accountCode": counter, "side": other, "amount": amount, **aux}]}))
    ok(call("POST", f"/finance/vouchers/{v['id']}/approve", T["qianqi"]))
    return v["id"]


V1 = manual("2025-01-05", "收到投资款 REF-A1", "debit", 5000)
V2 = manual("2025-01-08", "付办公费", "credit", 1200, "6602.03", deptId=orgs["FIN"])
V3 = manual("2025-01-20", "付办公费(支票未兑付)", "credit", 800, "6602.03", deptId=orgs["FIN"])
V4 = manual("2025-01-10", "付快递费", "credit", 300, "6602.03", deptId=orgs["FIN"])
V5 = manual("2025-01-10", "付打印费", "credit", 200, "6602.03", deptId=orgs["FIN"])

print("② 收款单选收款账户")
partner = ok(call("GET", "/masterdata/partners?kind=customer", T["liushier"]))[0]["id"]
draft = ok(call("GET", "/biz/receipt/defaults", T["liushier"]))
draft.update({"partnerId": partner, "totalAmount": 700, "currency": "USD", "rate": 7.1, "method": "TT", "bankAccountId": BA})
usd = ok(call("POST", "/biz/receipt", T["liushier"], draft))["id"]
status, res = call("POST", f"/biz/receipt/{usd}/submit", T["liushier"], {})
check("美元收款单不能选人民币账户(提交时校验)", status == 400 and "币种" in res.get("message", ""), res.get("message"))
ok(call("DELETE", f"/biz/receipt/{usd}", T["liushier"]))
draft.update({"currency": "CNY", "rate": 1})
rc = ok(call("POST", "/biz/receipt", T["liushier"], draft))["id"]
ok(call("POST", f"/biz/receipt/{rc}/submit", T["liushier"], {}))
for _ in range(5):
    moved = False
    for u in ["lisi", "wangwu", "qianqi", "zhoushi"]:
        st, d = call("GET", f"/biz/receipt/{rc}", T[u])
        if st == 200 and d["data"]["actions"]["approveTaskId"]:
            ok(call("POST", f"/workflow/tasks/{d['data']['actions']['approveTaskId']}/approve", T[u], {"comment": "同意"}))
            moved = True
            break
    if not moved:
        break
rcd = ok(call("GET", f"/biz/receipt/{rc}", T["liushier"]))
vs = ok(call("GET", f"/finance/vouchers?keyword={rcd['docNo']}&pageSize=10", T["wangwu"]))["items"]
vd = ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"])) if vs else {"lines": []}
check("收款凭证借方记到所选账户的科目", rcd["status"] == "approved" and any(l["accountCode"] == GL and float(l["debit"]) == 700 for l in vd["lines"]), [l["accountCode"] for l in vd["lines"]])
# 无来源的收款冲应收需补项目 / 合同辅助核算,凭证保持待审核:未过账的分录不进日记账

print("③ 导入银行流水")
csv = "\n".join([
    "中国银行交易流水明细",
    f"账号,6222 0000 {n}",
    "交易日期,摘要,对方户名,借方发生额,贷方发生额,余额,流水号",
    "2024-12-30,启用前的交易,,100.00,,9900.00,B0",
    "2025-01-05,投资款,\"某某投资(天津)有限公司\",,\"5,000.00\",15000.00,REF-A1",
    "2025/01/09,办公费,,1200.00,,13800.00,B2",
    "20250110,合并付款,,500.00,,13300.00,B3",
    "2025-01-25,手续费,,15.00,,13285.00,B4",
    "2025-01-28,利息,,,3.50,13288.50,B5",
    "合计,,,1715.00,5003.50,,",
]).encode("gbk")
res = ok(upload(f"/finance/cashier/{BA}/statements/import", T["liushier"], "中行流水.csv", csv))
check("GBK 编码、表头在第 3 行、合计行跳过:导入 5 行,启用日前 1 行跳过", res["created"] == 5 and res["beforeStart"] == 1 and not res["errors"], res)
res = ok(upload(f"/finance/cashier/{BA}/statements/import", T["liushier"], "中行流水.csv", csv))
check("同一份流水重复导入不会重复入库", res["created"] == 0 and res["duplicated"] == 5, res)
bad = "日期,金额\n2025-13-45,100\n".encode()
res = ok(upload(f"/finance/cashier/{BA}/statements/import", T["liushier"], "bad.csv", bad))
check("日期无法识别时整份不导入并指出行号", res["created"] == 0 and res["errors"] and res["errors"][0]["row"] == 2, res)
status, res = upload(f"/finance/cashier/{BA}/statements/import", T["liushier"], "x.csv", "hello,world\n1,2\n".encode())
check("认不出表头的文件被拒绝", status == 400 and "表头" in res.get("message", ""), res.get("message"))
status, _ = upload(f"/finance/cashier/{BA}/statements/import", T["liushier"], "x.xls", b"\xd0\xcf\x11\xe0")
check("旧版 .xls 提示另存为 .xlsx", status == 400)
stmts = {s["refNo"]: s for s in ok(call("GET", f"/finance/cashier/{BA}/statements", T["liushier"]))}
check("借方发生额为支出(负)、贷方为收入(正),千分位金额正确", stmts["B2"]["amount"] == -1200 and stmts["REF-A1"]["amount"] == 5000 and stmts["REF-A1"]["counterparty"] == "某某投资(天津)有限公司", stmts.get("REF-A1"))

print("④ 勾兑")
wb = ok(call("GET", f"/finance/cashier/{BA}/workbench", T["liushier"]))
check("对账工作台:5 条未勾兑流水 + 5 条日记账(期初、待审核凭证不参与)", len(wb["statements"]) == 5 and len(wb["journal"]) == 5, (len(wb["statements"]), len(wb["journal"])))
res = ok(call("POST", f"/finance/cashier/{BA}/auto-match", T["liushier"], {"toleranceDays": 0}))
check("容差 0 天只配上同日的投资款", res["matched"] == 1, res)
res = ok(call("POST", f"/finance/cashier/{BA}/auto-match", T["liushier"], {"toleranceDays": 5}))
check("容差 5 天再配上隔天入账的办公费;合并付款不会一对一误配", res["matched"] == 1, res)
wb = ok(call("GET", f"/finance/cashier/{BA}/workbench", T["liushier"]))
jl = {j["voucherId"]: j for j in wb["journal"]}
status, res = call("POST", f"/finance/cashier/{BA}/match", T["liushier"], {"statementIds": [stmts["B3"]["id"]], "voucherLineIds": [jl[V4]["id"]]})
check("两边金额不等不能勾兑", status == 400 and "不等" in res.get("message", ""), res.get("message"))
ok(call("POST", f"/finance/cashier/{BA}/match", T["liushier"], {"statementIds": [stmts["B3"]["id"]], "voucherLineIds": [jl[V4]["id"], jl[V5]["id"]]}))
status, _ = call("POST", f"/finance/cashier/{BA}/match", T["liushier"], {"statementIds": [stmts["B3"]["id"]], "voucherLineIds": [jl[V3]["id"]]})
check("已勾兑的流水不能再勾兑", status in (400, 409))
v = ok(call("POST", f"/finance/cashier/{BA}/statements/{stmts['B4']['id']}/voucher", T["liushier"], {"accountCode": "6603.02", "summary": "银行手续费", "bookId": B}))
vd = ok(call("GET", f"/finance/vouchers/{v['id']}", T["wangwu"]))
check("手续费流水生成待审核凭证:借 手续费 贷 银行", vd["status"] == "pending" and any(l["accountCode"] == "6603.02" and float(l["debit"]) == 15 for l in vd["lines"])
      and any(l["accountCode"] == GL and float(l["credit"]) == 15 for l in vd["lines"]))
check("出纳不能审核凭证", call("POST", f"/finance/vouchers/{v['id']}/approve", T["liushier"])[0] == 403)
ok(call("POST", f"/finance/vouchers/{v['id']}/approve", T["qianqi"]))
res = ok(call("POST", f"/finance/cashier/{BA}/auto-match", T["liushier"], {}))
check("凭证审核后自动勾兑上手续费", res["matched"] == 1, res)

print("⑤ 余额调节表")
r = ok(call("GET", f"/finance/cashier/{BA}/reconciliation?asOf=2025-01-31", T["liushier"]))
check("1 月末:日记账 12,485 / 对账单 13,288.50", r["bookBalance"] == 12485 and r["bankBalance"] == 13288.5, (r["bookBalance"], r["bankBalance"]))
check("未达账项:银收企未收 3.50(利息)、企付银未付 800(支票)", r["bankInBookNot"] == 3.5 and r["bankOutBookNot"] == 0 and r["bookOutBankNot"] == 800 and r["bookInBankNot"] == 0, r)
check("调节后余额相等 12,488.50", r["balanced"] and r["adjustedBook"] == 12488.5, (r["adjustedBook"], r["adjustedBank"]))
check("最后一条流水余额与对账单余额一致(导入完整)", r["statementBalance"]["balance"] == r["bankBalance"])
r = ok(call("GET", f"/finance/cashier/{BA}/reconciliation?asOf=2025-01-08", T["liushier"]))
check("截至 1/8:办公费 1/9 才到银行,仍算企付银未付", r["bookOutBankNot"] == 1200 and r["balanced"] and r["adjustedBank"] == 13800, r)

print("⑥ 凭证反审核后勾兑自动解除")
ok(call("POST", f"/finance/vouchers/{V1}/unapprove", T["qianqi"]))
st = {s["refNo"]: s for s in ok(call("GET", f"/finance/cashier/{BA}/statements?status=unmatched", T["liushier"]))}
check("投资款凭证反审核 → 对应流水回到未勾兑", "REF-A1" in st)
ok(call("POST", f"/finance/vouchers/{V1}/approve", T["qianqi"]))
ok(call("POST", f"/finance/cashier/{BA}/auto-match", T["liushier"], {}))
ms = ok(call("GET", f"/finance/cashier/{BA}/matches", T["liushier"]))
check("重新审核后再次自动勾兑;勾兑记录 4 组", len(ms) == 4, len(ms))
target = next(m for m in ms if len(m["journal"]) == 2)
check("删除已勾兑流水被拒绝", call("POST", f"/finance/cashier/{BA}/statements/delete", T["liushier"], {"ids": [target["statements"][0]["id"]]})[0] == 400)
ok(call("POST", f"/finance/cashier/{BA}/unmatch", T["liushier"], {"ids": [target["id"]]}))
check("取消勾兑后流水可删除", ok(call("POST", f"/finance/cashier/{BA}/statements/delete", T["liushier"], {"ids": [target["statements"][0]["id"]]}))["deleted"] == 1)

print("⑦ 日记账 / 资金日报 / 权限")
j = ok(call("GET", f"/finance/cashier/{BA}/journal?from=2025-01-01&to=2025-01-31", T["liushier"]))
check("日记账:期初 10,000,收 5,000 支 2,515,期末 12,485", j["opening"] == 10000 and j["income"] == 5000 and j["expense"] == 2515 and j["closing"] == 12485, (j["opening"], j["income"], j["expense"], j["closing"]))
check("日记账显示对方科目与勾兑状态", any(r["oppAccounts"] == "6602.03" for r in j["rows"]) and sum(1 for r in j["rows"] if r["matched"]) == 3, [(r["oppAccounts"], r["matched"]) for r in j["rows"]])
fr = ok(call("GET", "/finance/cashier/fund-report?from=2025-01-01&to=2026-12-31", T["liushier"]))
row = next(x for x in fr["rows"] if x["id"] == BA)
check("资金日报:期初 10,000,期末 12,485,本位币一致;待审核的收款凭证不计入", row["opening"] == 10000 and row["closing"] == 12485 and row["closingBase"] == 12485 and row["income"] == 5000, row)
check("资金日报含现金账户", any(x["kind"] == "cash" for x in fr["rows"]))
check("普通员工无权访问出纳", call("GET", "/finance/cashier/fund-report?from=2025-01-01&to=2025-01-31", T["zhangsan"])[0] == 403)
check("财务主管有出纳权限", call("GET", f"/finance/cashier/{BA}/workbench", T["wangwu"])[0] == 200)

# 清理:停用测试资金账户、科目、帐套
if os.environ.get("KEEP") == "1":
    print(f"\n结果:{passed} 通过,{failed} 失败(KEEP=1:测试账户 T{n} 未停用)")
    sys.exit(1 if failed else 0)
ok(call("PUT", f"/masterdata/admin/bank-account/{BA}/active", T["wangwu"], {"active": False}))
ok(call("PUT", f"/masterdata/admin/account/{GLID}/active", T["wangwu"], {"active": False}))
ok(call("PUT", f"/finance/books/{B}", T["wangwu"], {"code": f"CS{n}", "nameZh": "出纳测试帐套", "nameEn": "Cashier Test Ledger", "startPeriod": "2025-01", "parentId": None,
                                                    "externalCode": None, "closedPeriod": None, "isActive": False}))

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
