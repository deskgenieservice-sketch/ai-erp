#!/usr/bin/env python3
"""业务单据套用经办 / 备案的端到端测试(只用标准库):
合同审批单全流程(审批 → 用印 → 签订 → 备案)与合同台账、黑名单往来单位拦截、
业务支付「出纳付款后才记账、按实付日期」、销售合同「签订后才能下推」、用工审批下推入职、往来单位履约概况、合同到期提醒

用法:python3 scripts/apply-test.py [API地址]
前提:已执行 pnpm db:seed(含 seed-org 的合同审批示范流程),server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:临时改动的流程(业务支付、销售合同)与往来单位风险等级结束时恢复。
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import date, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today()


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


def upload(token, doc_type, doc_id, category=None, task_id=None):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id)] + ([("category", category)] if category else []) + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"f.pdf\"\r\nContent-Type: application/pdf\r\n\r\n".encode() + b"%PDF-1.4 t" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["data"]


def ok(res):
    status, body = res
    if status >= 400:
        raise RuntimeError(f"HTTP {status}: {body.get('message')} {body.get('data')}")
    return body["data"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


USERS = ["admin", "zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "chenshisan", "liushier", "zhaoliu", "sunjiu"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
UID = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["admin"]))}
saved_flows, risk_restore = {}, []


def flow(doc_type, steps):
    defs = {d["docType"]: d for d in ok(call("GET", "/workflow/definitions", T["admin"]))}
    if doc_type not in saved_flows:
        saved_flows[doc_type] = defs[doc_type]["definition"]
    ok(call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": f"测试-{doc_type}", "nameEn": "t", "enabled": True, "steps": steps}))


def get(doc_type, doc_id, user):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def my_task(doc_type, doc_id, user):
    return get(doc_type, doc_id, user)["wf"]["myTask"]


def act(doc_type, doc_id, user, data=None, comment="同意"):
    t = my_task(doc_type, doc_id, user)
    return call("POST", f"/workflow/tasks/{t['id']}/approve", T[user], {"comment": comment, "data": data or {}}), t


def approve_phase(doc_type, doc_id, users):
    """按给定人员顺序处理审批节点,直到批复"""
    for _ in range(8):
        progressed = False
        for u in users:
            st, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            t = (res.get("data") or {}).get("wf", {}) and res["data"]["wf"].get("myTask") if st == 200 else None
            if t and t["kind"] == "approve":
                ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T[u], {"comment": "同意"}))
                progressed = True
                break
        if not progressed:
            return


def clone(doc_type, user, patch=None):
    """以一张已审批的同类单据为模板新建(去掉系统字段)"""
    items = ok(call("GET", f"/biz/{doc_type}?status=approved&pageSize=50&scope=all", T[user]))["items"]
    src = get(doc_type, items[0]["id"], user)
    body = {k: v for k, v in src.items() if k not in ("id", "docNo", "status", "wfInstanceId", "createdAt", "updatedAt", "createdById", "actions", "refDocs", "progress", "wf", "milestones", "signedDate", "contractCode", "refNames")}
    # 模板合同可能挂着已停用的测试代理商(trade-p2-test 结束时停用):复制时不带代理商与佣金
    if "agentId" in body:
        body.update({"agentId": None, "commissionRate": 0, "commissionSettled": 0})
    body["lines"] = [{k: v for k, v in l.items() if k not in ("id", "docId", "seq") and not k.endswith("Qty") or k in ("qty",)} for l in src.get("lines", [])]
    body["docDate"] = TODAY.isoformat()
    body.update(patch or {})
    return ok(call("POST", f"/biz/{doc_type}", T[user], body))["id"]


try:
    partners = {p["code"]: p for p in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
    orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["zhangsan"]))}
    supplier = partners["S-NG-001"]

    print("== a 合同审批单:审批 → 用印 → 签订 → 备案")
    body = ok(call("GET", "/biz/contract_approval/defaults", T["zhangsan"]))
    body.update({
        "currency": "NGN", "totalAmount": 3_000_000, "contractName": f"测试服务合同{TAG}", "contractTypeCode": "service_in", "counterpartyId": supplier["id"],
        "language": "bilingual", "incomeExpense": "expense", "ourCompanyId": orgs["HQ"], "performancePlace": "Lagos", "disputeMethod": "arbitration",
        "summary": "测试", "keyTerms": "测试条款", "templateUsage": "modified", "workScope": "测试服务", "paymentTerms": "验收后 30 天付清", "termMonths": 12, "endDate": (TODAY + timedelta(days=20)).isoformat(),
        "hasDeposit": True, "lines": [],
    })
    st, res = call("POST", "/biz/contract_approval", T["zhangsan"], body)
    ca = ok((st, res))["id"]
    upload(T["zhangsan"], "contract_approval", ca, "body")
    st, res = call("POST", f"/biz/contract_approval/{ca}/submit", T["zhangsan"], {})
    check("约定担保却未填担保形式不能提交", st == 400, res.get("message"))
    d = get("contract_approval", ca, "zhangsan")
    d.update({"guaranteeType": "deposit", "guaranteeAmount": 300000})
    ok(call("PUT", f"/biz/contract_approval/{ca}", T["zhangsan"], d))
    ok(call("POST", f"/biz/contract_approval/{ca}/submit", T["zhangsan"], {}))
    approve_phase("contract_approval", ca, ["lisi", "wangwu", "qianqi", "zhoushi"])
    d = get("contract_approval", ca, "zhangsan")
    check("批复后进入用印", d["status"] == "approved" and d["wf"]["handling"]["stage"] == "seal", d["wf"])
    t = my_task("contract_approval", ca, "chenshisan")
    check("用印待办给合同章保管岗位的人(印章台账)", t is not None and t["stage"] == "seal", t)
    upload(T["chenshisan"], "contract_approval", ca, "sealed", t["id"])
    (st, res), _ = act("contract_approval", ca, "chenshisan", {"sealDate": TODAY.isoformat(), "sealCopies": 2})
    check("用印办理完成", st in (200, 201), res)
    t = my_task("contract_approval", ca, "zhangsan")
    check("签订待办回到承办人(发起人)", t is not None and t["stage"] == "sign", t)
    (st, res), _ = act("contract_approval", ca, "zhangsan", {"signedDate": TODAY.isoformat()})
    check("未传签署版不能确认签订", st == 400 and "签署版" in res.get("message", ""), res)
    upload(T["zhangsan"], "contract_approval", ca, "signed", t["id"])
    ok(act("contract_approval", ca, "zhangsan", {"signedDate": TODAY.isoformat()})[0])
    d = get("contract_approval", ca, "zhangsan")
    check("签订日期写入单据", d["signedDate"] == TODAY.isoformat())
    t = my_task("contract_approval", ca, "zhoushi")
    check("备案待办给综合办公室负责人", t is not None and t["kind"] == "file", t)
    ok(act("contract_approval", ca, "zhoushi", {"fileNo": f"HTBA-{TAG}"}, "已备案")[0])
    d = get("contract_approval", ca, "zhangsan")
    evs = [m["event"] for m in d["milestones"]]
    check("里程碑:提交→批复→用印→签订→备案→完结", evs == ["submitted", "approved", "sealed", "signed", "filed", "completed"], evs)

    print("== b 合同台账")
    lg = ok(call("GET", f"/contracts/ledger?event=signed&from={TODAY.isoformat()}&to={TODAY.isoformat()}", T["admin"]))
    row = next((r for r in lg["items"] if r["id"] == ca), None)
    check("按签订日期筛选到本合同", row is not None and row["signedDate"] == TODAY.isoformat() and row["filedAt"], row)
    check("台账带相对方、方向、到期日", row and row["partner"]["id"] == supplier["id"] and row["direction"] == "expense" and row["endDate"])
    check("台账汇总", lg["summary"]["count"] == len(lg["items"]) and any(b["docType"] == "contract_approval" for b in lg["summary"]["byType"]))
    lg2 = ok(call("GET", f"/contracts/ledger?event=signed&from=2000-01-01&to=2000-12-31", T["admin"]))
    check("时间段外不列出", all(r["id"] != ca for r in lg2["items"]))
    lg3 = ok(call("GET", "/contracts/ledger?types=contract_approval", T["sunjiu"]))
    check("无权限 / 数据范围外看不到他人合同", all(r["id"] != ca for r in lg3["items"]))
    ps = ok(call("GET", f"/contracts/partner-summary/{supplier['id']}", T["admin"]))
    check("往来单位履约概况", ps["partner"]["id"] == supplier["id"] and any(b["docType"] == "contract_approval" for b in ps["byType"]))
    res = ok(call("PUT", "/reminders/run", T["admin"], {"rule": "contract_expiry"}))
    n = int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"docId\"='{ca}' AND kind='remind'"))
    check("合同到期提醒(20 天后到期,默认提前 30 天)", res.get("contract_expiry", 0) >= 1 and n >= 1, (res, n))

    print("== c 黑名单往来单位")
    risk_restore.append((supplier["id"], supplier.get("riskLevel") or "normal"))
    sql(f"UPDATE \"Partner\" SET \"riskLevel\"='blacklist' WHERE id='{supplier['id']}'")
    body2 = {**body, "contractName": f"黑名单测试{TAG}", "guaranteeType": "deposit"}
    ca2 = ok(call("POST", "/biz/contract_approval", T["zhangsan"], body2))["id"]
    upload(T["zhangsan"], "contract_approval", ca2, "body")
    st, res = call("POST", f"/biz/contract_approval/{ca2}/submit", T["zhangsan"], {})
    check("黑名单往来单位不能发起", st == 400 and "黑名单" in res.get("message", ""), res)
    sql(f"UPDATE \"Partner\" SET \"riskLevel\"='normal' WHERE id='{supplier['id']}'")
    ok(call("DELETE", f"/biz/contract_approval/{ca2}", T["zhangsan"]))

    print("== d 业务支付:出纳付款后才记账")
    flow("payment_request", [{"key": "fin", "nameZh": "财务审核", "nameEn": "fin", "assignee": {"type": "user", "value": UID["wangwu"]}},
                             {"key": "pay", "nameZh": "出纳付款", "nameEn": "pay", "kind": "handle", "stage": "pay", "assignee": {"type": "role", "value": "cashier", "mode": "any"}}])
    pr = clone("payment_request", "zhangsan", {"purpose": f"测试付款{TAG}", "bankAccountId": None})
    ok(call("POST", f"/biz/payment_request/{pr}/submit", T["zhangsan"], {}))
    ok(act("payment_request", pr, "wangwu")[0])
    no = get("payment_request", pr, "zhangsan")["docNo"]
    vs = lambda: ok(call("GET", f"/finance/vouchers?keyword={no}&pageSize=10", T["wangwu"]))["items"]
    time.sleep(0.5)
    check("批复后未付款:不生成凭证", len(vs()) == 0, vs())
    banks = ok(call("GET", "/masterdata/bank-accounts", T["liushier"]))
    bank = next(b for b in banks if b["kind"] == "bank" and b["currency"] == get("payment_request", pr, "zhangsan")["currency"]) if any(b["kind"] == "bank" for b in banks) else banks[0]
    paid = (TODAY - timedelta(days=1)).isoformat()
    (st, res), _ = act("payment_request", pr, "liushier", {"paidDate": paid})
    check("付款须选付款账户", st == 400 and "付款账户" in res.get("message", ""), res)
    ok(act("payment_request", pr, "liushier", {"paidDate": paid, "bankAccountId": bank["id"], "bankRef": f"FT{TAG}"})[0])
    time.sleep(1)
    v = vs()
    check("出纳付款后生成凭证", len(v) == 1, v)
    check("凭证日期 = 实付日期", v and v[0].get("voucherDate", v[0].get("date", ""))[:10] == paid, v[:1])
    d = get("payment_request", pr, "zhangsan")
    check("实付日期与流水号写入单据", d["paidDate"] == paid and d["bankRef"] == f"FT{TAG}")
    check("付款里程碑", "paid" in [m["event"] for m in d["milestones"]])

    print("== e 销售合同:流程含签订节点时,签订后才能下推")
    flow("sales_contract", [{"key": "mgr", "nameZh": "审批", "nameEn": "a", "assignee": {"type": "user", "value": UID["zhaoliu"]}},
                            {"key": "sign", "nameZh": "签订", "nameEn": "sign", "kind": "handle", "stage": "sign", "assignee": {"type": "initiator"}}])
    sc = clone("sales_contract", "sunjiu", {"remark": f"签订门槛测试{TAG}", "contractNo": f"T{TAG}"})
    ok(call("POST", f"/biz/sales_contract/{sc}/submit", T["sunjiu"], {}))
    ok(act("sales_contract", sc, "zhaoliu")[0])
    d = get("sales_contract", sc, "sunjiu")
    check("已审批未签订:不可下推", d["status"] == "approved" and d["actions"]["push"] is False, d["actions"])
    st, res = call("POST", f"/biz/sales_contract/{sc}/push/delivery_note", T["sunjiu"])
    check("下推被拦截并提示未签订", st == 400 and "签订" in res.get("message", ""), res)
    t = my_task("sales_contract", sc, "sunjiu")
    upload(T["sunjiu"], "sales_contract", sc, "signed", t["id"])
    ok(act("sales_contract", sc, "sunjiu", {"signedDate": TODAY.isoformat()})[0])
    check("签订后可下推", get("sales_contract", sc, "sunjiu")["actions"]["push"] is True)
    st, res = call("POST", f"/biz/sales_contract/{sc}/push/delivery_note", T["sunjiu"])
    check("签订后下推成功(返回草稿)", st in (200, 201), res.get("message"))

    print("== f 用工审批 → 办理入职")
    hr = clone("hiring_request", "zhangsan", {"position": f"测试岗位{TAG}"}) if ok(call("GET", "/biz/hiring_request?status=approved&pageSize=1&scope=all", T["zhangsan"]))["items"] else None
    if hr:
        ok(call("POST", f"/biz/hiring_request/{hr}/submit", T["zhangsan"], {}))
        approve_phase("hiring_request", hr, ["lisi", "zhoushi"])
        st, res = call("POST", f"/biz/hiring_request/{hr}/push/hr_onboard", T["chenshisan"])
        check("用工审批可下推入职单,带出属地 / 用工形式 / 部门", st in (200, 201) and res["data"].get("hiringRequestId") == hr and res["data"].get("nationality"), res.get("data"))
    else:
        print("  - 演示库没有已审批的用工审批单,跳过")

finally:
    for doc_type, d in saved_flows.items():
        if d:
            call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": d["nameZh"], "nameEn": d["nameEn"], "enabled": d["enabled"], "steps": d["steps"]})
    for pid, lvl in risk_restore:
        sql(f"UPDATE \"Partner\" SET \"riskLevel\"='{lvl}' WHERE id='{pid}'")

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
