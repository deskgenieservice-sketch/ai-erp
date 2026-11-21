#!/usr/bin/env python3
"""借款 / 业务支付 / 保证金 选付款账户端到端测试(只用标准库)

用法:python3 scripts/bank-select-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。可重复运行:每次新建一个测试用 1002.9xxxx 科目与资金账户,结束时停用账户。
覆盖:同币种第二个资金账户 → 单据选它 → 审批后凭证贷方科目 = 该账户科目;不选 → 按币种默认账户;
      币种不符 → 400;停用账户 → 404。凭证由审批完成事件异步生成,结束时作废本次凭证。
"""
import json
import random
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
created_vouchers = set()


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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi", "zhangsan", "lisi", "zhoushi"]}
APPROVERS = ["lisi", "wangwu", "qianqi", "zhoushi"]
PARTNER = ok(call("GET", "/masterdata/partners", T["wangwu"]))[0]["id"]
n = random.randint(1000, 9999)
GL = f"1002.9{n}"


def approve_all(doc_type, doc_id):
    for _ in range(6):
        moved = False
        for u in APPROVERS:
            st, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            task = res["data"]["actions"]["approveTaskId"] if st == 200 else None
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def build(doc_type, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T["zhangsan"]))
    d.update(body)
    return call("POST", f"/biz/{doc_type}", T["zhangsan"], d)


def credit_accounts(doc_type, doc_id):
    """审批通过后取凭证贷方科目(凭证异步生成,最多轮询 10 秒)"""
    doc = ok(call("GET", f"/biz/{doc_type}/{doc_id}", T["zhangsan"]))
    items = []
    for _ in range(20):
        items = [v for v in ok(call("GET", f"/finance/vouchers?keyword={doc['docNo']}&pageSize=50", T["wangwu"]))["items"] if v["status"] != "void"]
        if items:
            break
        time.sleep(0.5)
    out = []
    for v in items:
        created_vouchers.add(v["id"])
        out += [l["accountCode"] for l in ok(call("GET", f"/finance/vouchers/{v['id']}", T["wangwu"]))["lines"] if float(l["credit"]) > 0]
    return out


print("① 准备:同币种第二个资金账户")
accs = ok(call("GET", "/masterdata/bank-accounts", T["wangwu"]))
default_cny = next(b for b in accs if b["kind"] == "bank" and b["currency"] == "CNY")
full = next(b for b in ok(call("GET", "/masterdata/admin/bank-account?pageSize=200", T["wangwu"]))["items"] if b["id"] == default_cny["id"])
DEFAULT_GL = full["glAccountCode"]
ok(call("POST", "/masterdata/admin/account", T["wangwu"], {"code": GL, "nameZh": f"银行存款-选户测试{n}", "nameEn": f"Bank select test {n}", "parentCode": "1002",
                                                           "category": "asset", "direction": "debit", "isLeaf": True}))
ACC_BODY = {
    "code": f"S{n}", "nameZh": f"选户测试{n}", "nameEn": f"Select test {n}", "kind": "bank", "bankName": "测试银行", "accountNo": f"6222 1111 {n}",
    "currency": "CNY", "glAccountCode": GL, "recStartDate": "2025-01-01", "stmtOpening": 0, "sort": 999}
BA = ok(call("POST", "/masterdata/admin/bank-account", T["wangwu"], ACC_BODY))["id"]
usd = next((b for b in accs if b["kind"] == "bank" and b["currency"] != "CNY"), None)
try:
    print("② 借款单")
    L1 = ok(build("loan_bill", {"currency": "CNY", "totalAmount": 1000, "purpose": f"选户测试 {n}", "bankAccountId": BA}))["id"]
    ok(call("POST", f"/biz/loan_bill/{L1}/submit", T["zhangsan"], {}))
    approve_all("loan_bill", L1)
    check("借款单选指定账户 → 凭证贷方 = 该账户科目", credit_accounts("loan_bill", L1) == [GL], credit_accounts("loan_bill", L1))
    L2 = ok(build("loan_bill", {"currency": "CNY", "totalAmount": 800, "purpose": f"不选户测试 {n}"}))["id"]
    ok(call("POST", f"/biz/loan_bill/{L2}/submit", T["zhangsan"], {}))
    approve_all("loan_bill", L2)
    check("借款单不选 → 贷方 = 币种默认账户科目", credit_accounts("loan_bill", L2) == [DEFAULT_GL], (credit_accounts("loan_bill", L2), DEFAULT_GL))

    print("③ 业务支付申请 / 保证金付款单")
    P1 = ok(build("payment_request", {"payType": "prepay", "payeeId": PARTNER, "currency": "CNY", "totalAmount": 600, "purpose": f"预付测试 {n}", "bankAccountId": BA}))["id"]
    ok(call("POST", f"/biz/payment_request/{P1}/submit", T["zhangsan"], {}))
    approve_all("payment_request", P1)
    check("业务支付选指定账户 → 贷方 = 该账户科目", credit_accounts("payment_request", P1) == [GL], credit_accounts("payment_request", P1))
    D1 = ok(build("deposit_payment", {"depositType": "bid", "payeeId": PARTNER, "currency": "CNY", "totalAmount": 700, "purpose": f"保证金测试 {n}", "bankAccountId": BA}))["id"]
    ok(call("POST", f"/biz/deposit_payment/{D1}/submit", T["zhangsan"], {}))
    approve_all("deposit_payment", D1)
    check("保证金选指定账户 → 贷方 = 该账户科目", credit_accounts("deposit_payment", D1) == [GL], credit_accounts("deposit_payment", D1))
    D2 = ok(build("deposit_payment", {"depositType": "bid", "payeeId": PARTNER, "currency": "CNY", "totalAmount": 300, "purpose": f"保证金不选户 {n}"}))["id"]
    ok(call("POST", f"/biz/deposit_payment/{D2}/submit", T["zhangsan"], {}))
    approve_all("deposit_payment", D2)
    check("保证金不选 → 贷方 = 币种默认账户科目", credit_accounts("deposit_payment", D2) == [DEFAULT_GL], credit_accounts("deposit_payment", D2))

    print("④ 校验")
    if usd:
        for doc_type, extra in [("loan_bill", {"purpose": "币种不符"}), ("payment_request", {"payType": "prepay", "payeeId": PARTNER, "purpose": "币种不符"}),
                                ("deposit_payment", {"depositType": "bid", "payeeId": PARTNER, "purpose": "币种不符"})]:
            # 账户是 CNY,单据是外币
            st, res = build(doc_type, {"currency": usd["currency"], "totalAmount": 100, "bankAccountId": BA, **extra})
            if st < 400:
                st, res = call("POST", f"/biz/{doc_type}/{res['data']['id']}/submit", T["zhangsan"], {})
            check(f"{doc_type} 账户币种与单据币种不符 → 400", st == 400, (st, res))
    else:
        print("  (库里没有外币资金账户,跳过币种不符用例)")
    ok(call("PUT", f"/masterdata/admin/bank-account/{BA}/active", T["wangwu"], {"active": False}))
    st, res = build("loan_bill", {"currency": "CNY", "totalAmount": 100, "purpose": "停用账户", "bankAccountId": BA})
    if st < 400:
        st, res = call("POST", f"/biz/loan_bill/{res['data']['id']}/submit", T["zhangsan"], {})
    check("选已停用账户 → 404", st == 404, (st, res))
finally:
    call("PUT", f"/masterdata/admin/bank-account/{BA}/active", T["wangwu"], {"active": False})
    for vid in created_vouchers:
        call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
