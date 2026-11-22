#!/usr/bin/env python3
"""签字版附件两种模式端到端测试(只用标准库):
流程配置「签字版附件」= 提交时上传(不传不能提交)/ 批复后退回申请人上传(自动追加经办节点,必须上传才能确认);
单据信息带出签字版方式与「明细附件」分类。

用法:python3 scripts/signed-copy-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:临时修改用印申请的流程配置,结束时恢复原样。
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
from datetime import date

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today().isoformat()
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


def upload(token, doc_type, doc_id, category, task_id=None):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id), ("category", category)] + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"signed.pdf\"\r\nContent-Type: application/pdf\r\n\r\n".encode() + b"%PDF-1.4 test" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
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
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["admin", "zhangsan", "lisi"]}
orig = next(d for d in ok(call("GET", "/workflow/definitions", T["admin"])) if d["docType"] == "seal_request")["definition"]
FLOW = [{"key": "leader", "nameZh": "部门负责人审批", "nameEn": "Department Head", "assignee": {"type": "deptLeader"}}]


def set_mode(mode):
    ok(call("PUT", "/workflow/definitions/seal_request", T["admin"], {"nameZh": "测试用印", "nameEn": "test", "enabled": True, "steps": FLOW, "signedCopy": mode}))


def new_seal(name):
    d = ok(call("GET", "/biz/seal_request/defaults", T["zhangsan"]))
    d.update({"sealType": "contract", "docName": f"{name}-{TAG}", "copies": 1, "purpose": "签字版测试"})
    return ok(call("POST", "/biz/seal_request", T["zhangsan"], d))["id"]


def detail(doc_id, user="zhangsan"):
    return ok(call("GET", f"/biz/seal_request/{doc_id}", T[user]))


def events(doc_id):
    return sql(f"SELECT string_agg(event, ',' ORDER BY at, id) FROM \"DocEvent\" WHERE \"docId\" = '{doc_id}'")


try:
    print("① 单据信息")
    meta = ok(call("GET", "/biz/seal_request/meta", T["zhangsan"]))
    keys = {a["key"] for a in meta["attachmentTypes"]}
    check("附件分类含「签字版」「明细附件」", {"signed_copy", "lines_detail"} <= keys, sorted(keys))
    check("通用阶段含「上传签字版」", any(s["key"] == "upload_signed" for s in meta["stages"]))

    print("② 已签字,提交时上传")
    set_mode("onSubmit")
    check("单据信息带出签字版方式 onSubmit", ok(call("GET", "/biz/seal_request/meta", T["zhangsan"]))["signedCopy"] == "onSubmit")
    d1 = new_seal("onsubmit")
    s, r = call("POST", f"/biz/seal_request/{d1}/submit", T["zhangsan"], {"ccUserIds": []})
    check("未传签字版不能提交", s == 400 and "签字版" in str(r.get("message")), r)
    upload(T["zhangsan"], "seal_request", d1, "signed_copy")
    s, r = call("POST", f"/biz/seal_request/{d1}/submit", T["zhangsan"], {"ccUserIds": []})
    check("上传签字版后可提交", s in (200, 201), r)
    h = ok(call("GET", f"/workflow/history/seal_request/{d1}", T["zhangsan"]))
    check("提交时上传模式不追加上传节点", [x.get("stage") for x in h["steps"]] == [None], [x.get("stage") for x in h["steps"]])
    t = detail(d1, "lisi")["wf"]["myTask"]
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T["lisi"], {"comment": "同意"}))
    check("审批通过即完结", detail(d1)["wf"]["instanceStatus"] == "approved")

    print("③ 批复后退回申请人上传签字版")
    set_mode("afterApproval")
    d2 = new_seal("after")
    ok(call("POST", f"/biz/seal_request/{d2}/submit", T["zhangsan"], {"ccUserIds": []}))
    h = ok(call("GET", f"/workflow/history/seal_request/{d2}", T["zhangsan"]))
    steps = [(x["kind"], x.get("stage")) for x in h["steps"]]
    check("自动在审批节点之后追加「申请人上传签字版」", steps == [("approve", None), ("handle", "upload_signed")], steps)
    t = detail(d2, "lisi")["wf"]["myTask"]
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T["lisi"], {"comment": "同意,请签字后上传"}))
    d = detail(d2)
    t = d["wf"]["myTask"]
    check("批复后单据已审批,轮到申请人上传", d["status"] == "approved" and t and t["kind"] == "handle" and t["stage"] == "upload_signed", t)
    s, r = call("POST", f"/workflow/tasks/{t['id']}/approve", T["zhangsan"], {"comment": "已上传"})
    check("未上传签字版不能确认", s == 400 and "签字版" in str(r.get("message")), r)
    upload(T["zhangsan"], "seal_request", d2, "signed_copy", t["id"])
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T["zhangsan"], {"comment": "已上传"}))
    d = detail(d2)
    check("上传后流程完结", d["wf"]["instanceStatus"] == "approved" and d["wf"]["handling"] is None, d["wf"])
    check("里程碑:提交→批复→上传签字版→完结", events(d2) == "submitted,approved,signed_uploaded,completed", events(d2))

    print("④ 不需要")
    set_mode("none")
    d3 = new_seal("none")
    ok(call("POST", f"/biz/seal_request/{d3}/submit", T["zhangsan"], {"ccUserIds": []}))
    h = ok(call("GET", f"/workflow/history/seal_request/{d3}", T["zhangsan"]))
    check("不需要签字版:按原流程,不追加节点", len(h["steps"]) == 1)
    t = detail(d3, "lisi")["wf"]["myTask"]
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T["lisi"], {"comment": "同意"}))
finally:
    if orig:
        call("PUT", "/workflow/definitions/seal_request", T["admin"], {k: orig[k] for k in ("nameZh", "nameEn", "enabled", "steps")} | {"signedCopy": orig.get("signedCopy", "none")})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
