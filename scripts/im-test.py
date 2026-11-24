#!/usr/bin/env python3
"""内部通信端到端测试(只用标准库):单聊去重、群聊与群主管理、部门群自动同步(含调岗后的成员变化)、
文字 / 文件 / 单据卡片(分享即授权查看)、@ 提及通知、未读数与已读、撤回、搜索、消息角标含通信未读

用法:python3 scripts/im-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:测试人员每次新建、结束时停用(部门群随之同步移除)。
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

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]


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


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def upload(token, conv_id):
    boundary = uuid.uuid4().hex
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in [("docType", "chat"), ("docId", conv_id)])
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"photo.png\"\r\nContent-Type: image/png\r\n\r\n".encode() + b"\x89PNG test" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["admin", "sysadmin", "secadmin", "zhangsan", "lisi"]}
roles = {r["code"]: r for r in ok(call("GET", "/iam/roles", T["secadmin"]))}
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
test_users = []
UNAME = {}  # uid -> 系统生成的账号


def new_user(tag, dept):
    r = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": f"通信测试{tag}", "nameEn": f"IM {tag}", "deptId": dept, "password": PWD}))
    uid, name = r["id"], r["username"]  # 账号由系统随机生成
    UNAME[uid] = name
    sql(f"UPDATE \"User\" SET \"mustChangePwd\"=false WHERE id='{uid}'")
    ok(call("PUT", f"/iam/users/{uid}/roles", T["secadmin"], {"roleIds": [roles["employee"]["id"]]}))
    test_users.append(uid)
    T[name] = login = ok(call("POST", "/auth/login", body={"username": name, "password": PWD}))["token"]
    return uid, login


def conv(token, cid):
    return next((c for c in ok(call("GET", "/im/conversations", token)) if c["id"] == cid), None)


try:
    ENG, TRD = orgs["ENG"]["id"], orgs["TRD"]["id"]
    A, TA = new_user("a", ENG)
    B, TB = new_user("b", ENG)
    C, TC = new_user("c", TRD)

    print("== a 单聊")
    d1 = ok(call("POST", "/im/direct", TA, {"userId": B}))["id"]
    d2 = ok(call("POST", "/im/direct", TB, {"userId": A}))["id"]
    check("同两人的单聊只有一个", d1 == d2)
    check("不能和自己单聊", call("POST", "/im/direct", TA, {"userId": A})[0] == 400)
    ok(call("POST", f"/im/conversations/{d1}/messages", TA, {"content": "明天 9 点开会"}))
    cb = conv(TB, d1)
    check("对方会话列表显示对方姓名与未读 1", cb and cb["name"] == "通信测试a" and cb["unread"] == 1, cb)
    check("消息角标含通信未读", ok(call("GET", "/notifications/unread-count", TB)).get("im", 0) >= 1)
    msgs = ok(call("GET", f"/im/conversations/{d1}/messages", TB))
    check("能读取消息与发送人", msgs[-1]["content"] == "明天 9 点开会" and msgs[-1]["sender"]["nameZh"] == "通信测试a")
    ok(call("POST", f"/im/conversations/{d1}/read", TB))
    check("已读后未读清零", conv(TB, d1)["unread"] == 0)
    check("非成员看不到会话消息", call("GET", f"/im/conversations/{d1}/messages", TC)[0] == 404)

    print("== b 群聊、@ 提及、文件、撤回")
    g = ok(call("POST", "/im/groups", TA, {"name": f"测试群{TAG}", "memberIds": [B]}))["id"]
    check("建群后有系统消息", ok(call("GET", f"/im/conversations/{g}/messages", TB))[0]["kind"] == "system")
    check("非群主不能改成员", call("PUT", f"/im/groups/{g}/members", TB, {"add": [C]})[0] == 403)
    ok(call("PUT", f"/im/groups/{g}/members", TA, {"add": [C]}))
    check("群主加人", len(ok(call("GET", f"/im/conversations/{g}/members", TC))) == 3)
    before = int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"userId\"='{C}' AND kind='mention'"))
    ok(call("POST", f"/im/conversations/{g}/messages", TA, {"content": "@通信测试c 请确认报价", "mentions": [C, "not-a-member"]}))
    check("@ 提及给被提及的人发站内消息(非成员忽略)", int(sql(f"SELECT count(*) FROM \"Notification\" WHERE \"userId\"='{C}' AND kind='mention'")) == before + 1)
    st, att = upload(TB, g)
    check("群成员可上传聊天文件", st in (200, 201), att)
    check("非成员不能往会话传文件", upload(T["lisi"], g)[0] == 403)
    ok(call("POST", f"/im/conversations/{g}/messages", TB, {"kind": "file", "attachmentId": att["data"]["id"]}))
    last = ok(call("GET", f"/im/conversations/{g}/messages", TC))[-1]
    check("文件消息带附件信息", last["kind"] == "file" and last["attachment"]["fileName"] == "photo.png")
    check("不能把别的会话的附件当文件发", call("POST", f"/im/conversations/{d1}/messages", TB, {"kind": "file", "attachmentId": att["data"]["id"]})[0] == 400)
    m = ok(call("POST", f"/im/conversations/{g}/messages", TC, {"content": "发错了"}))
    ok(call("POST", f"/im/messages/{m['id']}/recall", TC))
    rec = next(x for x in ok(call("GET", f"/im/conversations/{g}/messages", TA)) if x["id"] == m["id"])
    check("撤回后内容不可见", rec["recalled"] and rec["content"] == "")
    check("不能撤回别人的消息", call("POST", f"/im/messages/{m['id']}/recall", TA)[0] == 404)
    sql(f"UPDATE \"ChatMessage\" SET \"createdAt\" = now() - interval '5 minutes' WHERE id = (SELECT id FROM \"ChatMessage\" WHERE \"conversationId\"='{g}' AND \"senderId\"='{A}' AND kind='text' LIMIT 1)")
    old = next(x for x in ok(call("GET", f"/im/conversations/{g}/messages", TA)) if x["senderId"] == A and x["kind"] == "text")
    check("超过 2 分钟不能撤回", call("POST", f"/im/messages/{old['id']}/recall", TA)[0] == 400)
    hits = ok(call("GET", "/im/search?q=%E6%8A%A5%E4%BB%B7", TC))
    check("搜索我参与的会话消息", any(h["conversationId"] == g for h in hits))
    check("搜不到没参与的会话", all(h["conversationId"] != g for h in ok(call("GET", "/im/search?q=%E6%8A%A5%E4%BB%B7", T["lisi"]))))

    print("== c 单据卡片:分享即授权查看")
    body = ok(call("GET", "/biz/seal_request/defaults", TA))
    body.update({"deptId": ENG, "sealType": "contract", "docName": f"IM分享{TAG}", "copies": 1, "purpose": "测试"})
    doc = ok(call("POST", "/biz/seal_request", TA, body))["id"]
    check("分享前:B 看不到 A 的单据", call("GET", f"/biz/seal_request/{doc}", TB)[0] == 403)
    check("看不到的单据不能分享", call("POST", f"/im/conversations/{d1}/messages", TB, {"kind": "doc", "docType": "seal_request", "docId": doc})[0] == 403)
    ok(call("POST", f"/im/conversations/{d1}/messages", TA, {"kind": "doc", "docType": "seal_request", "docId": doc}))
    card = ok(call("GET", f"/im/conversations/{d1}/messages", TB))[-1]
    check("单据卡片带路由与类型名", card["kind"] == "doc" and card["doc"]["route"] == f"/biz/seal_request/{doc}" and card["doc"]["nameZh"] == "用印申请", card)
    check("分享后:会话成员可查看该单据", call("GET", f"/biz/seal_request/{doc}", TB)[0] == 200)
    check("非会话成员仍看不到", call("GET", f"/biz/seal_request/{doc}", TC)[0] == 403)
    ok(call("DELETE", f"/biz/seal_request/{doc}", TA))

    print("== d 部门群自动同步")
    check("普通员工不能触发同步", call("POST", "/im/sync", TA)[0] == 403)
    ok(call("POST", "/im/sync", T["sysadmin"]))
    eng = next((c for c in ok(call("GET", "/im/conversations", TA)) if c["kind"] == "dept" and "海外工程部" in (c["name"] or "")), None)
    check("A 自动进入本部门群", eng is not None, [c["name"] for c in ok(call("GET", "/im/conversations", TA))])
    check("C 不在工程部群", all(c["kind"] != "dept" or "海外工程部" not in (c["name"] or "") for c in ok(call("GET", "/im/conversations", TC))))
    # A 调到贸易部(直接改部门)后同步
    u = next(x for x in ok(call("GET", f"/iam/users?keyword={UNAME[A]}", T["sysadmin"]))["items"] if x["id"] == A)
    ok(call("PUT", f"/iam/users/{A}", T["sysadmin"], {"nameZh": u["nameZh"], "nameEn": u["nameEn"], "deptId": TRD, "email": None, "phone": None, "position": None, "locale": "zh-CN"}))
    ok(call("POST", "/im/sync", T["sysadmin"]))
    names = [c["name"] or "" for c in ok(call("GET", "/im/conversations", TA)) if c["kind"] == "dept"]
    check("调部门后:离开原部门群、进入新部门群", any("国际贸易部" in n for n in names) and not any("海外工程部" in n for n in names), names)

    print("== e 外部通道接口(只投给明确订阅的 Webhook)")
    saved_hooks = ok(call("GET", "/system/webhooks", T["admin"]))
    try:
        ok(call("PUT", "/system/webhooks", T["admin"], [
            {"url": f"http://127.0.0.1:9/outbound-{TAG}", "events": ["notification.outbound"], "enabled": True},
            {"url": f"http://127.0.0.1:9/all-{TAG}", "events": ["*"], "enabled": True},
        ]))
        ok(call("POST", f"/im/conversations/{g}/messages", TB, {"content": "外发测试", "mentions": [C]}))
        time.sleep(1)
        urls = sql(f"SELECT string_agg(url, ',') FROM \"WebhookDelivery\" WHERE event='notification.outbound' AND url LIKE '%{TAG}'")
        check("提醒类消息产生外发事件,只投给明确订阅的地址", urls == f"http://127.0.0.1:9/outbound-{TAG}", urls)
        body = json.loads(sql(f"SELECT body FROM \"WebhookDelivery\" WHERE event='notification.outbound' AND url LIKE '%{TAG}' LIMIT 1") or "{}")
        check("外发内容带收件人联系方式与链接", body.get("payload", {}).get("recipients", [{}])[0].get("userId") == C and body["payload"].get("kind") == "mention", body)
    finally:
        call("PUT", "/system/webhooks", T["admin"], saved_hooks or [])
        sql(f"DELETE FROM \"WebhookDelivery\" WHERE url LIKE '%{TAG}'")

finally:
    for uid in test_users:
        call("PUT", f"/iam/users/{uid}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})
    call("POST", "/im/sync", T["sysadmin"])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
