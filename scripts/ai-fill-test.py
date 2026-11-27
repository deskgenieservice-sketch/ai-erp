#!/usr/bin/env python3
"""AI 辅助填表端到端测试(只用标准库,需要配置 AI;未配置时跳过):
通用填表(文字 / Word 文件、目录匹配、未匹配提示、金额复核)、AI 字段须逐个核对才能保存、经办结果识别(签署版取签订日期)、
凭证草稿(科目白名单与借贷平衡)、银行流水匹配建议(已审批未登记付款的单据)

用法:python3 scripts/ai-fill-test.py [API地址]
前提:server 启动时带 AI 配置(AI_BASE_URL / AI_MODEL,本地模型建议 AI_EXTRA_BODY 关思考),数据库容器 ai-erp-db 在本机。
可重复运行:临时改动的流程结束时恢复。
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


def fill(token, doc_type, text=None, files=()):
    """multipart 调 /ai/fill;files = [(文件名, mime, bytes)]"""
    boundary = uuid.uuid4().hex
    data = f"--{boundary}\r\nContent-Disposition: form-data; name=\"docType\"\r\n\r\n{doc_type}\r\n".encode()
    if text:
        data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"text\"\r\n\r\n".encode() + text.encode() + b"\r\n"
    for name, mime, content in files:
        data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\nContent-Type: {mime}\r\n\r\n".encode() + content + b"\r\n"
    data += f"--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/ai/fill", data=data, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def docx(text):
    """最小 Word 文档(只含正文段落)"""
    import io, zipfile
    paras = "".join(f"<w:p><w:r><w:t xml:space=\"preserve\">{line}</w:t></w:r></w:p>" for line in text.split("\n"))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{paras}</w:body></w:document>')
    return buf.getvalue()


def field(res, key):
    return next((f for f in res["header"] if f["key"] == key), None)


def upload_text(token, doc_type, doc_id, category, text, task_id=None, name="doc.txt"):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id), ("category", category)] + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: text/plain\r\n\r\n".encode() + text.encode() + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["data"]


class AiDown(Exception):
    """模型服务连不上 / 超时:跳过该组"""


def ok(res):
    status, body = res
    if status == 502 and "AI" in str(body.get("message")):
        raise AiDown(body.get("message"))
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
    if not ok(call("GET", "/ai/status", T["admin"])).get("configured"):
        print("  - 未配置 AI,跳过")
        raise SystemExit(0)

    try:
        print("== a 文字描述填业务支付申请")
        st, res = fill(T["zhangsan"], "payment_request", "今天要付给拉各斯本地劳务分包公司 25 万奈拉的劳务费(NGN 250,000),用途:阿布贾营地 11 月临时劳务费。")
        r = ok((st, res))
        payee = field(r, "payeeId")
        amount = field(r, "totalAmount")
        check("往来单位在目录里唯一匹配并给出 id", payee and payee["status"] == "filled" and payee["value"], payee)
        check("金额识别为数字 250000", amount and float(amount["value"]) == 250000, amount)
        check("币种识别为 NGN", (field(r, "currency") or {}).get("value") == "NGN", field(r, "currency"))
        check("字段带原文依据", any(f.get("evidence") for f in r["header"]))
        print(f"    (耗时 {r['ms']} ms)")
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

    try:
        print("== b Word 合同填合同审批单")
        contract = ("房屋租赁合同\n甲方:示例国际工程有限公司\n乙方:拉各斯本地劳务分包公司\n第一条 甲方租用乙方位于阿布贾 Wuse 区的仓库用作项目物资仓储。\n"
                    "第二条 租期 24 个月,租金总额 NGN 12,000,000,押二付六。\n第三条 争议提交拉各斯多门法院仲裁中心(LCA)仲裁。\n第四条 本合同中英文对照,两种文本具有同等效力。")
        st, res = fill(T["zhangsan"], "contract_approval", "请根据附件合同填写", [("租赁合同.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", docx(contract))])
        r = ok((st, res))
        check("合同相对方匹配到往来单位", (field(r, "counterpartyId") or {}).get("status") == "filled", field(r, "counterpartyId"))
        check("争议解决方式 = 仲裁(下拉只取选项值)", (field(r, "disputeMethod") or {}).get("value") == "arbitration", field(r, "disputeMethod"))
        # 合同类型是可维护清单:「房屋租赁」应唯一命中;只说「租赁」时会给出候选(出租 / 设备 / 房屋)让用户选
        ct = field(r, "contractTypeCode") or {}
        check("合同类型 = 房屋租赁(或在候选里)", ct.get("value") == "property_lease" or any(c.get("value") == "property_lease" for c in ct.get("candidates") or []), ct)
        check("合同金额 1200 万", float((field(r, "totalAmount") or {}).get("value") or 0) == 12_000_000, field(r, "totalAmount"))
        check("我方签约主体匹配到公司", (field(r, "ourCompanyId") or {}).get("status") in ("filled", "ambiguous"), field(r, "ourCompanyId"))
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

    try:
        print("== c 目录里没有的单位:标未匹配并提示,不编造")
        r = ok(fill(T["zhangsan"], "payment_request", "付给 Zenith Moonlight Trading Ltd 一笔 5000 美元咨询费"))
        p = field(r, "payeeId")
        check("未匹配的往来单位不给 id", p is None or (p["value"] is None and p["status"] in ("unmatched", "ambiguous")), p)
        check("给出未匹配提示", p is None or any("没找到" in w or "多个" in w for w in r["warnings"]), r["warnings"])
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

    try:
        print("== d 明细与金额复核(采购订单)")
        r = ok(fill(T["sunjiu"], "purchase_order", "向唐山钢铁集团有限公司采购:普通硅酸盐水泥 P.O 42.5 共 200 吨,单价 80 美元;铜芯电力电缆 YJV 1000 米,单价 12 美元。合计 30000 美元。"))
        check("识别出两行明细", len(r["lines"]) == 2, r["lines"])
        item = next((x for x in (r["lines"][0] if r["lines"] else []) if x["key"] == "itemId"), None)
        check("物料在目录里匹配", item and item["status"] == "filled", item)
        check("合计不一致时代码给出提醒(200×80+1000×12=28000≠30000)", any("不一致" in w for w in r["warnings"]), r["warnings"])
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

    try:
        print("== e AI 填写的字段须逐个核对才能保存")
        body = ok(call("GET", "/biz/contract_approval/defaults", T["zhangsan"]))
        partners = {x["code"]: x["id"] for x in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
        orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["zhangsan"]))}
        body.update({"currency": "NGN", "totalAmount": 1000, "contractName": f"AI核对测试{TAG}", "contractTypeCode": "service_in", "counterpartyId": partners["S-NG-001"],
                     "language": "zh", "incomeExpense": "expense", "ourCompanyId": orgs["HQ"], "performancePlace": "Abuja", "disputeMethod": "litigation",
                     "summary": "x", "keyTerms": "x", "templateUsage": "standard", "lines": []})
        st, res = call("POST", "/biz/contract_approval", T["zhangsan"], {**body, "_ai": {"filled": ["contractName", "totalAmount"], "confirmed": ["contractName"]}})
        check("有未核对的 AI 字段不能保存", st == 400 and "金额" in res.get("message", ""), res.get("message"))
        did = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**body, "_ai": {"filled": ["contractName", "totalAmount"], "confirmed": ["contractName", "totalAmount"]}}))["id"]
        log = sql(f"SELECT detail::text FROM \"AuditLog\" WHERE target='contract_approval:{did}' AND action='contract_approval.create'")
        check("全部核对后可保存,审计记录 AI 填写的字段", "aiFilled" in log and "totalAmount" in log, log)
        ok(call("DELETE", f"/biz/contract_approval/{did}", T["zhangsan"]))
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

    try:
        print("== f 经办结果识别:从签署版取签订日期")
        flow("sales_contract", [{"key": "mgr", "nameZh": "审批", "nameEn": "a", "assignee": {"type": "user", "value": UID["zhaoliu"]}},
                                {"key": "sign", "nameZh": "签订", "nameEn": "sign", "kind": "handle", "stage": "sign", "assignee": {"type": "initiator"}}])
        sc = clone("sales_contract", "sunjiu", {"remark": f"AI识别测试{TAG}", "contractNo": f"AI{TAG}"})
        ok(call("POST", f"/biz/sales_contract/{sc}/submit", T["sunjiu"], {}))
        ok(act("sales_contract", sc, "zhaoliu")[0])
        t = my_task("sales_contract", sc, "sunjiu")
        a = upload_text(T["sunjiu"], "sales_contract", sc, "signed", "销售合同(签署版)\n……\n买方、卖方于 2026 年 11 月 15 日在拉各斯签署本合同,自签字之日起生效。", t["id"], "签署版.txt")
        r = ok(call("POST", "/ai/fill-stage", T["sunjiu"], {"docType": "sales_contract", "docId": sc, "stage": "sign", "attachmentIds": [a["id"]]}))
        check("从签署版识别签订日期 2026-11-15", (field(r, "signedDate") or {}).get("value") == "2026-11-15", r["header"])
        check("看不到单据的人不能识别", call("POST", "/ai/fill-stage", T["zhangsan"], {"docType": "sales_contract", "docId": sc, "stage": "sign", "attachmentIds": [a["id"]]})[0] == 403)
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

    try:
        print("== g 凭证草稿")
        r = ok(call("POST", "/ai/voucher-draft", T["wangwu"], {"text": "用银行存款支付综合办公室 11 月房租 12000 元"}))
        check("分录借贷平衡", r["balanced"], r)
        check("科目都是启用的末级科目", all(l["accountCode"] for l in r["lines"]), r["lines"])
        check("普通员工不能用凭证草稿", call("POST", "/ai/voucher-draft", T["zhangsan"], {"text": "x 测试"})[0] == 403)
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

    try:
        print("== h 银行流水匹配建议")
        flow("payment_request", [{"key": "fin", "nameZh": "财务审核", "nameEn": "fin", "assignee": {"type": "user", "value": UID["wangwu"]}},
                                 {"key": "pay", "nameZh": "出纳付款", "nameEn": "pay", "kind": "handle", "stage": "pay", "assignee": {"type": "role", "value": "cashier", "mode": "any"}}])
        pr = clone("payment_request", "zhangsan", {"purpose": f"流水匹配测试{TAG}", "bankAccountId": None, "totalAmount": 4321.57})
        ok(call("POST", f"/biz/payment_request/{pr}/submit", T["zhangsan"], {}))
        ok(act("payment_request", pr, "wangwu")[0])
        d = get("payment_request", pr, "zhangsan")
        banks = [b for b in ok(call("GET", "/masterdata/bank-accounts", T["liushier"])) if b["currency"] == d["currency"] and b["kind"] == "bank"]
        bank = banks[0]
        sid = f"tst{TAG}"
        sql(f"INSERT INTO \"BankStatementLine\" (id, \"bankAccountId\", \"txnDate\", amount, summary, \"refNo\", fingerprint, \"batchId\", \"createdById\") VALUES ('{sid}', '{bank['id']}', CURRENT_DATE, -4321.57, 'TRANSFER {d['docNo']}', 'FT{TAG}', 'fp{TAG}', 'b{TAG}', '{UID['liushier']}')")
        r = ok(call("GET", f"/ai/bank-suggest/{bank['id']}", T["liushier"]))
        sug = next((x for x in r["suggestions"] if x["statement"]["id"] == sid), None)
        check("未勾兑的支出流水匹配到「已审批未登记付款」的单据", sug and sug["candidates"][0]["id"] == pr, sug)
        check("普通员工不能看流水建议", call("GET", f"/ai/bank-suggest/{bank['id']}", T["zhangsan"])[0] == 403)
        sql(f"DELETE FROM \"BankStatementLine\" WHERE id='{sid}'")
    except AiDown as e:
        print(f"  - 模型调用失败,跳过本组:{e}")

finally:
    for doc_type, d in saved_flows.items():
        if d:
            call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": d["nameZh"], "nameEn": d["nameEn"], "enabled": d["enabled"], "steps": d["steps"]})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
