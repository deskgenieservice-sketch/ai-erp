#!/usr/bin/env python3
"""文件对比端到端测试(只用标准库):手动比对两份附件、比对报告存为附件、签订后自动比对签署版与正文并提醒

用法:python3 scripts/compare-test.py [API地址]
前提:server 已启动且配置了 DOC_COMPARE_URL / DOC_COMPARE_TOKEN,doc-diff 服务(docdiff-web)在运行;
      服务不可用时本测试只检查「不可用」状态不影响业务后退出。
可重复运行:临时改动的销售合同流程结束时恢复。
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


def upload_text(token, doc_type, doc_id, category, text, task_id=None, name="doc.txt"):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id), ("category", category)] + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: text/plain\r\n\r\n".encode() + text.encode() + f"\r\n--{boundary}--\r\n".encode()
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
    body = {k: v for k, v in src.items() if k not in ("id", "docNo", "status", "wfInstanceId", "createdAt", "updatedAt", "createdById", "actions", "refDocs", "progress", "wf", "milestones", "signedDate", "contractCode")}
    body["lines"] = [{k: v for k, v in l.items() if k not in ("id", "docId", "seq") and not k.endswith("Qty") or k in ("qty",)} for l in src.get("lines", [])]
    body["docDate"] = TODAY.isoformat()
    body.update(patch or {})
    return ok(call("POST", f"/biz/{doc_type}", T[user], body))["id"]


BODY = "第一条 甲方应当在三十日内支付货款。\n第二条 违约金为合同金额的百分之五。\n第三条 争议提交拉各斯仲裁中心仲裁。\n"
SIGNED = "第一条 甲方可以在九十日内支付货款。\n第二条 违约金为合同金额的百分之五。\n"

try:
    st = ok(call("GET", "/doc-compare/status", T["zhangsan"]))
    if not st["available"]:
        check("对比服务未就绪时报告状态", st["configured"] is not None)
        print("  - doc-diff 服务不可用,跳过其余用例")
        raise SystemExit(0 if failed == 0 else 1)

    print("== a 手动比对两份附件")
    flow("sales_contract", [{"key": "mgr", "nameZh": "审批", "nameEn": "a", "assignee": {"type": "user", "value": UID["zhaoliu"]}},
                            {"key": "sign", "nameZh": "签订", "nameEn": "sign", "kind": "handle", "stage": "sign", "assignee": {"type": "initiator"}}])
    sc = clone("sales_contract", "sunjiu", {"remark": f"比对测试{TAG}", "contractNo": f"CMP{TAG}"})
    a = upload_text(T["sunjiu"], "sales_contract", sc, "body", BODY, name="正文.txt")
    b = upload_text(T["sunjiu"], "sales_contract", sc, "template", BODY.replace("三十日", "三十个工作日"), name="范本.txt")
    r = ok(call("POST", "/doc-compare", T["sunjiu"], {"docType": "sales_contract", "docId": sc, "aId": b["id"], "bId": a["id"], "kind": "body_vs_template"}))
    check("比对完成并返回相似度与统计", r["status"] == "done" and r["similarity"] is not None and r["stats"]["total"] >= 1, r)
    check("差异摘要含所在整句", any("工作日" in (d.get("ctxA", "") + d.get("ctxB", "")) for d in r["diffs"]), r["diffs"][:3])
    check("比对报告存为附件(分类 compare_report)", any(x["id"] == r["reportAttachmentId"] and x["category"] == "compare_report" for x in ok(call("GET", f"/attachments?docType=sales_contract&docId={sc}", T["sunjiu"]))))
    check("无权查看单据的人不能比对", call("POST", "/doc-compare", T["zhangsan"], {"docType": "sales_contract", "docId": sc, "aId": a["id"], "bId": b["id"]})[0] == 403)
    check("同一份文件不能自比", call("POST", "/doc-compare", T["sunjiu"], {"docType": "sales_contract", "docId": sc, "aId": a["id"], "bId": a["id"]})[0] == 400)

    print("== b 签订后自动比对签署版与正文")
    ok(call("POST", f"/biz/sales_contract/{sc}/submit", T["sunjiu"], {}))
    ok(act("sales_contract", sc, "zhaoliu")[0])
    t = my_task("sales_contract", sc, "sunjiu")
    upload_text(T["sunjiu"], "sales_contract", sc, "signed", SIGNED, t["id"], name="签署版.txt")
    ok(act("sales_contract", sc, "sunjiu", {"signedDate": TODAY.isoformat()})[0])
    auto = None
    for _ in range(30):
        rows = ok(call("GET", f"/doc-compare?docType=sales_contract&docId={sc}", T["sunjiu"]))
        auto = next((x for x in rows if x["kind"] == "signed_vs_body"), None)
        if auto:
            break
        time.sleep(1)
    check("签订后自动生成「签署版 vs 正文」比对", auto is not None and auto["status"] == "done", auto)
    check("发现关键差异与缺失条款", auto and auto["stats"]["critical"] >= 1 and auto["stats"]["missing"] >= 1, auto and auto["stats"])
    check("比对记录带两份文件名", auto and auto["a"]["category"] == "body" and auto["b"]["category"] == "signed")
    n = int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"docId\"='{sc}' AND title LIKE '【比对】%'"))
    check("有关键差异时提醒发起人", n >= 1, n)

finally:
    for doc_type, d in saved_flows.items():
        if d:
            call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": d["nameZh"], "nameEn": d["nameEn"], "enabled": d["enabled"], "steps": d["steps"]})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
