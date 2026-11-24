#!/usr/bin/env python3
"""通用能力端到端测试(只用标准库):经办 / 备案节点(批复分界、结果字段与必传附件、退回重办)、单据里程碑、
发起即经办、暂存稿(缺项、转正式、附件转挂)、提醒规则(去重)、修改留痕

用法:python3 scripts/stage-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:测试部门 ORGT 复用;测试人员每次新建、结束时停用;临时改动的用印申请流程与提醒规则结束时恢复。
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
passed, failed = 0, 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today().isoformat()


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


def upload(token, doc_type, doc_id, category=None, task_id=None, name="scan.pdf"):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id)] + ([("category", category)] if category else []) + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/pdf\r\n\r\n".encode() + b"%PDF-1.4 test" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST",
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


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def login(u):
    return ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"]


T = {u: login(u) for u in ["admin", "sysadmin", "secadmin"]}
roles = {r["code"]: r for r in ok(call("GET", "/iam/roles", T["secadmin"]))}
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
test_users, saved_flow, saved_rules = [], {}, None


def ensure_org(code):
    body = {"code": code, "nameZh": f"组织测试-{code}", "nameEn": f"Org test {code}", "type": "dept", "parentId": orgs["HQ"]["id"], "leaderId": None, "sort": 99}
    if code in orgs:
        ok(call("PUT", f"/iam/orgs/{orgs[code]['id']}", T["sysadmin"], body))
        return orgs[code]["id"]
    return ok(call("POST", "/iam/orgs", T["sysadmin"], body))["id"]


def new_user(tag, dept):
    r = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": f"阶段测试{tag}", "nameEn": f"Stage {tag}", "deptId": dept, "password": PWD}))
    uid, name = r["id"], r["username"]  # 账号由系统随机生成
    sql(f"UPDATE \"User\" SET \"mustChangePwd\"=false WHERE id='{uid}'")
    ok(call("PUT", f"/iam/users/{uid}/roles", T["secadmin"], {"roleIds": [roles["employee"]["id"]]}))
    test_users.append(uid)
    T[name] = login(name)
    return uid, T[name]


def set_flow(steps):
    defs = {d["docType"]: d for d in ok(call("GET", "/workflow/definitions", T["admin"]))}
    if "seal_request" not in saved_flow:
        saved_flow["seal_request"] = defs["seal_request"]["definition"]
        check("流程配置列出用印申请可用的办理阶段(含通用的用印 / 备案)", {"seal", "file"} <= {s["key"] for s in defs["seal_request"]["stages"]})
    ok(call("PUT", "/workflow/definitions/seal_request", T["admin"], {"nameZh": "测试用印", "nameEn": "test", "enabled": True, "steps": steps}))


def step(key, a_type, value=None, kind="approve", stage=None):
    s = {"key": key, "nameZh": key, "nameEn": key, "kind": kind, "assignee": {"type": a_type, "mode": "any", **({"value": value} if value else {})}}
    if stage:
        s["stage"] = stage
    return s


def seal_body(token, dept, name):
    d = ok(call("GET", "/biz/seal_request/defaults", token))
    d.update({"deptId": dept, "sealType": "contract", "docName": name, "copies": 2, "purpose": "阶段测试"})
    return d


def my_task(token, doc_id):
    return ok(call("GET", f"/biz/seal_request/{doc_id}", token))["wf"]["myTask"]


def events(doc_id):
    return sql(f"SELECT string_agg(event, ',' ORDER BY at, id) FROM \"DocEvent\" WHERE \"docType\"='seal_request' AND \"docId\"='{doc_id}'")


try:
    D = ensure_org("ORGT")
    X, TX = new_user("x", D)   # 发起人
    Y, TY = new_user("y", D)   # 审批人
    Z, TZ = new_user("z", D)   # 经办人(用印)
    W, TW = new_user("w", D)   # 备案人

    print("== a 审批 → 经办(用印)→ 备案")
    set_flow([step("approve", "user", Y), step("seal", "user", Z, "handle", "seal"), step("file", "user", W, "file", "file")])
    doc = ok(call("POST", "/biz/seal_request", TX, seal_body(TX, D, f"stage-{TAG}")))["id"]
    ok(call("POST", f"/biz/seal_request/{doc}/submit", TX, {"ccUserIds": []}))
    t = my_task(TY, doc)
    check("审批节点待办类型为 approve", t and t["kind"] == "approve", t)
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", TY, {"comment": "同意"}))
    d = ok(call("GET", f"/biz/seal_request/{doc}", TX))
    check("审批节点全部通过即批复:单据已审批", d["status"] == "approved")
    check("批复后进入办理中(用印)", d["wf"]["handling"] and d["wf"]["handling"]["kind"] == "handle" and d["wf"]["handling"]["stage"] == "seal", d["wf"])
    check("批复后发起人不能撤回", call("POST", f"/biz/seal_request/{doc}/withdraw", TX)[0] == 400)
    check("里程碑:提交、批复", events(doc) == "submitted,approved", events(doc))
    t = my_task(TZ, doc)
    check("经办待办带阶段信息", t and t["kind"] == "handle" and t["stage"] == "seal", t)
    r = call("POST", f"/workflow/tasks/{t['id']}/approve", TZ, {"comment": "已盖章", "data": {}})
    check("缺必填结果字段被拦截", r[0] == 400 and "用印日期" in r[1].get("message", ""), r)
    r = call("POST", f"/workflow/tasks/{t['id']}/approve", TZ, {"comment": "已盖章", "data": {"sealDate": TODAY, "sealCopies": 2}})
    check("缺必传附件(盖章件)被拦截", r[0] == 400 and "盖章件" in r[1].get("message", ""), r)
    check("附件 taskId 须是本人在该单据上的待办", upload(TX, "seal_request", doc, "sealed", t["id"])[0] == 400)
    att = ok(upload(TZ, "seal_request", doc, "sealed", t["id"]))
    check("附件记录分类与待办", att.get("category") == "sealed" and att.get("taskId") == t["id"], att)
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", TZ, {"comment": "已盖章", "data": {"sealDate": TODAY, "sealCopies": 2}}))
    sealed = json.loads(sql(f"SELECT data FROM \"DocEvent\" WHERE \"docId\"='{doc}' AND event='sealed' ORDER BY at DESC LIMIT 1"))
    check("用印里程碑记录结果字段", sealed.get("sealDate") == TODAY and sealed.get("sealCopies") == 2, sealed)

    print("== b 备案退回重办")
    t = my_task(TW, doc)
    check("备案待办可退回重办", t and t["kind"] == "file" and t["canSendBack"], t)
    ok(call("POST", f"/workflow/tasks/{t['id']}/reject", TW, {"comment": "盖章件不清晰,请重新扫描"}))
    d = ok(call("GET", f"/biz/seal_request/{doc}", TX))
    check("退回后单据仍为已审批(不推翻批复)", d["status"] == "approved")
    t = my_task(TZ, doc)
    check("退回到用印经办人重新办理", t and t["stage"] == "seal", t)
    r = call("POST", f"/workflow/tasks/{t['id']}/approve", TZ, {"data": {"sealDate": TODAY}})
    check("重办须重新上传(旧附件不算)", r[0] == 400 and "盖章件" in r[1].get("message", ""), r)
    ok(upload(TZ, "seal_request", doc, "sealed", t["id"], "scan-v2.pdf"))
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", TZ, {"data": {"sealDate": TODAY}}))
    t = my_task(TW, doc)
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", TW, {"comment": "已备案", "data": {"fileNo": f"GD-{TAG}", "fileDate": TODAY}}))
    d = ok(call("GET", f"/biz/seal_request/{doc}", TX))
    check("全部完成:流程实例结束,不再办理中", d["wf"]["instanceStatus"] == "approved" and d["wf"]["handling"] is None, d["wf"])
    check("里程碑完整:提交→批复→用印→退回→用印→备案→完结", events(doc) == "submitted,approved,sealed,returned,sealed,filed,completed", events(doc))
    check("详情返回里程碑", [m["event"] for m in d["milestones"]][-1] == "completed")
    h = ok(call("GET", f"/workflow/history/seal_request/{doc}", TX))
    check("流程轨迹带节点类型与阶段", [s["kind"] for s in h["steps"]] == ["approve", "handle", "file"] and h["steps"][1]["stage"] == "seal")
    check("轨迹含退回记录", any(x["status"] == "returned" for x in h["tasks"]))
    todo = ok(call("GET", "/workflow/todo?page=1&pageSize=50", TZ))
    check("办理完后经办人无该单待办", all(i["docId"] != doc for i in todo["items"]))

    print("== c 审批驳回仍按原逻辑;第一个节点就是经办时发起即批复")
    doc2 = ok(call("POST", "/biz/seal_request", TX, seal_body(TX, D, f"stage-rj-{TAG}")))["id"]
    ok(call("POST", f"/biz/seal_request/{doc2}/submit", TX, {"ccUserIds": []}))
    t = my_task(TY, doc2)
    ok(call("POST", f"/workflow/tasks/{t['id']}/reject", TY, {"comment": "不同意"}))
    check("审批阶段驳回 = 单据驳回", ok(call("GET", f"/biz/seal_request/{doc2}", TX))["status"] == "rejected" and events(doc2) == "submitted,rejected")
    set_flow([step("confirm", "initiator", None, "handle", "confirm")])
    doc3 = ok(call("POST", "/biz/seal_request", TX, seal_body(TX, D, f"stage-self-{TAG}")))["id"]
    ok(call("POST", f"/biz/seal_request/{doc3}/submit", TX, {"ccUserIds": []}))
    d = ok(call("GET", f"/biz/seal_request/{doc3}", TX))
    check("无审批节点:提交即批复,待发起人办理", d["status"] == "approved" and d["wf"]["myTask"] and d["wf"]["myTask"]["kind"] == "handle")
    check("前面没有经办节点时不能退回", not d["wf"]["myTask"]["canSendBack"])
    ok(call("POST", f"/workflow/tasks/{d['wf']['myTask']['id']}/approve", TX, {"comment": "已办"}))
    check("办理确认后完结", events(doc3) == "submitted,approved,handled,completed", events(doc3))

    print("== d 暂存稿")
    part = seal_body(TX, D, "")
    part.pop("docName")
    part["purpose"] = ""
    r = ok(call("POST", "/drafts", TX, {"docType": "seal_request", "data": part}))
    dr = r["id"]
    check("暂存成功并返回缺少的必填项", "用印文件" in r["missing"] and "用印事由" in r["missing"], r)
    check("没有新建权限不能暂存", call("POST", "/drafts", TX, {"docType": "payroll", "data": {}})[0] == 403)
    check("他人看不到我的暂存稿", call("GET", f"/drafts/{dr}", TY)[0] == 404)
    lst = ok(call("GET", "/drafts", TX))
    check("未完成填报列出暂存稿", any(x["id"] == dr and x["nameZh"] == "用印申请" for x in lst["drafts"]))
    check("未完成填报列出已保存未提交的单据", isinstance(lst["unsubmitted"], list))
    cnt = ok(call("GET", "/drafts/count", TX))
    check("角标计数", cnt["drafts"] >= 1 and cnt["total"] == cnt["drafts"] + cnt["unsubmitted"], cnt)
    part["docName"] = f"draft-{TAG}"
    r = ok(call("PUT", f"/drafts/{dr}", TX, {"data": part}))
    check("补填后缺项减少", "用印文件" not in r["missing"] and "用印事由" in r["missing"], r)
    a = ok(upload(TX, "doc_draft", dr, None, None, "draft.pdf"))
    check("他人不能往我的暂存稿传附件", upload(TY, "doc_draft", dr)[0] == 403)
    full = {**part, "purpose": "补全", "_draftId": dr}
    newdoc = ok(call("POST", "/biz/seal_request", TX, full))["id"]
    check("转正式后暂存稿删除", call("GET", f"/drafts/{dr}", TX)[0] == 404)
    check("暂存期间附件转挂到正式单据", any(x["id"] == a["id"] for x in ok(call("GET", f"/attachments?docType=seal_request&docId={newdoc}", TX))))

    print("== e 修改留痕")
    body = ok(call("GET", f"/biz/seal_request/{newdoc}", TX))
    body.update({"docName": f"改名-{TAG}", "copies": 5})
    ok(call("PUT", f"/biz/seal_request/{newdoc}", TX, body))
    ch = ok(call("GET", f"/biz/seal_request/{newdoc}/changes", TX))
    upd = next((c for c in ch if c["action"] == "update"), None)
    fields = {c["field"]: c for c in (upd or {}).get("detail", {}).get("changes", [])}
    check("修改记录含字段前后值", fields.get("docName", {}).get("to") == f"改名-{TAG}" and str(fields.get("copies", {}).get("to")) == "5", upd)
    check("未改动的字段不记录", "purpose" not in fields)
    check("无权查看的人看不到修改记录", call("GET", f"/biz/seal_request/{newdoc}/changes", TY)[0] == 403)

    print("== f 提醒规则")
    saved_rules = {r["code"]: r["settings"] for r in ok(call("GET", "/reminders/rules", T["admin"]))}
    check("已注册暂存 / 未提交 / 证件到期规则", {"draft_incomplete", "doc_unsubmitted", "employee_doc_expiry"} <= set(saved_rules))
    check("普通员工不能改提醒规则", call("PUT", "/reminders/rules", TX, {})[0] == 403)
    dr2 = ok(call("POST", "/drafts", TX, {"docType": "seal_request", "data": {"deptId": D}}))["id"]
    ok(call("PUT", "/reminders/rules", T["admin"], {**saved_rules, "draft_incomplete": {"enabled": True, "days": 0, "repeatDays": 1, "maxTimes": 3}}))
    before = int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"userId\"='{X}' AND kind='remind'"))
    ok(call("PUT", "/reminders/run", T["admin"], {"rule": "draft_incomplete"}))
    after = int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"userId\"='{X}' AND kind='remind'"))
    check("暂存稿到期提醒本人", after == before + 1, (before, after))
    link = sql(f"SELECT link FROM \"Notification\" WHERE \"userId\"='{X}' AND kind='remind' ORDER BY \"createdAt\" DESC LIMIT 1")
    check("提醒链接指向暂存稿", link == f"/drafts/{dr2}", link)
    ok(call("PUT", "/reminders/run", T["admin"], {"rule": "draft_incomplete"}))
    check("间隔未到不重复提醒", int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"userId\"='{X}' AND kind='remind'")) == after)
    ok(call("PUT", f"/drafts/{dr2}", TX, {"data": {"deptId": D, "docName": "x"}}))
    ok(call("PUT", "/reminders/run", T["admin"], {"rule": "draft_incomplete"}))
    check("暂存稿修改后重新计数", int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"userId\"='{X}' AND kind='remind'")) == after + 1)
    ok(call("DELETE", f"/drafts/{dr2}", TX))
    # 证件到期:扫描本身可执行
    res = ok(call("PUT", "/reminders/run", T["admin"], {"rule": "employee_doc_expiry"}))
    check("证件到期规则可执行", "employee_doc_expiry" in res, res)
    res = ok(call("PUT", "/reminders/run", T["admin"], {"rule": "doc_unsubmitted"}))
    check("未提交规则可遍历全部单据类型", "doc_unsubmitted" in res, res)

finally:
    for doc_type, d in saved_flow.items():
        if d:
            call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": d["nameZh"], "nameEn": d["nameEn"], "enabled": d["enabled"], "steps": d["steps"]})
    if saved_rules:
        call("PUT", "/reminders/rules", T["admin"], saved_rules)
    for uid in test_users:
        call("PUT", f"/iam/users/{uid}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
