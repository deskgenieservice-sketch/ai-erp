#!/usr/bin/env python3
"""消息:删除(会话 / 单条 / 群主删除 / 解散与退出)、语音视频通话、发邮件 端到端测试(只用标准库)

用法:python3 scripts/im-comm-test.py [API地址]
前提:server 以测试配置启动 —— 邮件只写文件、通话服务用假地址,不连任何外部服务:
  MAIL_TRANSPORT=file MAIL_FROM=erp@example.invalid
  JITSI_URL=https://meet.example.invalid JITSI_APP_ID=erp-test JITSI_APP_SECRET=test-secret-only
测试人员每次新建,结束时停用;测试邮件写在 logs/mail/。
"""
import base64
import glob
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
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


def upload(token, conv_id, name="report.txt"):
    boundary = uuid.uuid4().hex
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in [("docType", "chat"), ("docId", conv_id)])
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: text/plain\r\n\r\n".encode() + b"monthly report" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["data"]


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["admin", "sysadmin", "secadmin", "zhangsan"]}
roles = {r["code"]: r for r in ok(call("GET", "/iam/roles", T["secadmin"]))}
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
test_users = []


def new_user(tag):
    mail = f"ic{TAG}{tag}"
    r = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": f"通信{tag}", "nameEn": f"Comm {tag}", "deptId": orgs["ENG"]["id"], "password": PWD, "email": f"{mail}@example.invalid"}))
    uid, name = r["id"], r["username"]  # 账号由系统随机生成,邮箱仍用 mail 前缀
    sql(f"UPDATE \"User\" SET \"mustChangePwd\"=false WHERE id='{uid}'")
    ok(call("PUT", f"/iam/users/{uid}/roles", T["secadmin"], {"roleIds": [roles["employee"]["id"]]}))
    test_users.append(uid)
    return uid, ok(call("POST", "/auth/login", body={"username": name, "password": PWD}))["token"]


def convs(token):
    return {c["id"]: c for c in ok(call("GET", "/im/conversations", token))}


def msgs(token, cid):
    return ok(call("GET", f"/im/conversations/{cid}/messages", token))


def send(token, cid, text):
    return ok(call("POST", f"/im/conversations/{cid}/messages", token, {"kind": "text", "content": text}))["id"]


def jwt_payload(url):
    tok = re.search(r"jwt=([^#&]+)", url).group(1).split(".")[1]
    return json.loads(base64.urlsafe_b64decode(tok + "=" * (-len(tok) % 4)))


try:
    a, ta = new_user("a")
    b, tb = new_user("b")
    c, tc = new_user("c")

    print("① 删除会话与单条消息(只对本人)")
    d = ok(call("POST", "/im/direct", ta, {"userId": b}))["id"]
    m1 = send(ta, d, "第一条")
    m2 = send(ta, d, "第二条")
    ok(call("POST", f"/im/messages/{m1}/hide", ta))
    check("本人删除的消息自己看不到", [x["id"] for x in msgs(ta, d)] == [m2])
    check("对方仍能看到", {m1, m2} <= {x["id"] for x in msgs(tb, d)})
    ok(call("DELETE", f"/im/conversations/{d}", ta))
    check("删除会话后从本人列表消失", d not in convs(ta))
    check("删除会话后本人看不到历史消息", msgs(ta, d) == [])
    check("对方的会话与记录不受影响", d in convs(tb) and len(msgs(tb, d)) >= 2)
    time.sleep(0.05)
    m3 = send(tb, d, "在吗")
    cv = convs(ta).get(d)
    check("对方发新消息后会话重新出现,只显示新消息", cv and cv["unread"] == 1 and [x["id"] for x in msgs(ta, d)] == [m3], cv)
    check("搜索不到已删除会话里的旧消息", not any(r.get("messageId") == m2 or r.get("id") == m2 for r in ok(call("GET", "/im/search?q=" + urllib.parse.quote("第二条"), ta))))

    print("② 群主删除消息、退出与解散")
    g = ok(call("POST", "/im/groups", ta, {"name": f"删除测试{TAG}", "memberIds": [b, c]}))["id"]
    gb = send(tb, g, "b 的消息")
    send(tc, g, "c 的消息")
    check("普通成员不能删除别人的消息", call("DELETE", f"/im/messages/{gb}", tc)[0] == 403)
    ok(call("DELETE", f"/im/messages/{gb}", ta))
    seen = next(x for x in msgs(tc, g) if x["id"] == gb)
    check("群主删除后所有人看到「已删除」且无内容", seen["deleted"] and seen["content"] == "", seen)
    st, body = call("POST", f"/im/conversations/{g}/leave", ta)
    check("群主不能退出群聊", st == 400 and "解散" in body.get("message", ""), (st, body.get("message")))
    ok(call("POST", f"/im/conversations/{g}/leave", tb))
    check("成员退出后不在群里", g not in convs(tb) and call("GET", f"/im/conversations/{g}/messages", tb)[0] == 404)
    check("退出留系统消息", any(x["kind"] == "system" and "退出" in x["content"] for x in msgs(ta, g)))
    zs_dept = next((cid for cid, cv in convs(T["zhangsan"]).items() if cv["kind"] == "dept"), None)
    if zs_dept:
        check("部门群不能退出", call("POST", f"/im/conversations/{zs_dept}/leave", T["zhangsan"])[0] == 400)
    check("非群主不能解散", call("POST", f"/im/conversations/{g}/dissolve", tc)[0] == 403)
    ok(call("POST", f"/im/conversations/{g}/dissolve", ta))
    st, body = call("POST", f"/im/conversations/{g}/messages", tc, {"kind": "text", "content": "还能发吗"})
    check("解散后不能再发消息", st == 400, (st, body.get("message")))
    check("解散后会话标记已解散、记录保留", convs(tc)[g]["dissolved"] and len(msgs(tc, g)) >= 2)
    ok(call("DELETE", f"/im/conversations/{g}", tc))
    check("解散的群可从列表删除", g not in convs(tc))

    print("③ 语音 / 视频通话")
    cap = ok(call("GET", "/im/capabilities", ta))
    check("通话与邮件已启用(测试配置)", cap["call"] and cap["mail"] and cap["mailTest"], cap)
    r = ok(call("POST", f"/im/conversations/{d}/call", ta, {"media": "video"}))
    p = jwt_payload(r["url"])
    check("进房链接指向配置的通话服务", r["url"].startswith("https://meet.example.invalid/erp-"), r["url"][:60])
    check("令牌带房间号与本人姓名", p["room"] in r["url"] and p["context"]["user"]["name"] == "通信a" and p["iss"] == "erp-test", p)
    inc = ok(call("GET", "/im/calls/incoming", tb))
    check("对方收到来电", any(x["messageId"] == r["messageId"] and x["media"] == "video" for x in inc), inc)
    check("发起人自己不弹来电", not any(x["messageId"] == r["messageId"] for x in ok(call("GET", "/im/calls/incoming", ta))))
    j = ok(call("GET", f"/im/calls/{r['messageId']}/join", tb))["url"]
    check("对方加入用自己的令牌与显示名", jwt_payload(j)["context"]["user"]["name"] == "通信b" and jwt_payload(j)["room"] == p["room"])
    check("非会话成员不能加入", call("GET", f"/im/calls/{r['messageId']}/join", tc)[0] == 404)
    callmsg = next(x for x in msgs(tb, d) if x["id"] == r["messageId"])
    check("会话里有通话记录,不暴露房间号", callmsg["kind"] == "call" and callmsg["meta"] == {"media": "video"}, callmsg)
    a2 = ok(call("POST", f"/im/conversations/{d}/call", ta, {"media": "audio"}))["url"]
    check("语音通话默认关闭摄像头", "config.startWithVideoMuted=true" in a2)

    print("④ 发邮件(测试模式:只写文件)")
    att = upload(ta, d)
    before = set(glob.glob(os.path.join(ROOT, "logs/mail/*.eml")))
    to = f"ic{TAG}b@example.invalid"
    res = ok(call("POST", "/im/mail", ta, {"conversationId": d, "to": [to], "cc": [], "subject": f"月报 {TAG}", "body": "请查收附件", "attachmentIds": [att["id"]]}))
    check("邮件发送成功(测试模式)", res["status"] == "sent" and res["test"], res)
    new_files = set(glob.glob(os.path.join(ROOT, "logs/mail/*.eml"))) - before
    eml = open(next(iter(new_files)), encoding="utf-8", errors="ignore").read() if new_files else ""
    check("邮件文件含收件人、回复地址与附件", to in eml and f"ic{TAG}a@example.invalid" in eml and "report.txt" in eml, eml[:300])
    mm = next((x for x in msgs(tb, d) if x["kind"] == "mail"), None)
    check("会话里留发信记录", mm and mm["meta"]["subject"] == f"月报 {TAG}" and mm["meta"]["to"] == [to], mm)
    check("发信记录可查", ok(call("GET", "/im/mail", ta))["total"] >= 1)
    check("不能带不在本人会话里的附件", call("POST", "/im/mail", tc, {"to": [to], "subject": "x", "attachmentIds": [att["id"]]})[0] == 404)
    check("邮箱格式不对被拒绝", call("POST", "/im/mail", ta, {"to": ["not-an-email"], "subject": "x"})[0] == 400)

    print("⑤ 引用、多选删除、转发、翻译")
    q1 = send(ta, d, "周五前交报价")
    r = ok(call("POST", f"/im/conversations/{d}/messages", tb, {"kind": "text", "content": "收到", "quoteId": q1}))
    got = next(x for x in msgs(ta, d) if x["id"] == r["id"])
    check("引用消息带原文摘要与发送人", got["quote"] and got["quote"]["content"] == "周五前交报价" and got["quote"]["sender"]["nameZh"] == "通信a", got.get("quote"))
    g2 = ok(call("POST", "/im/groups", ta, {"name": f"引用测试{TAG}", "memberIds": [b]}))["id"]
    check("不能引用别的会话的消息", call("POST", f"/im/conversations/{g2}/messages", ta, {"kind": "text", "content": "x", "quoteId": q1})[0] == 400)
    ok(call("POST", f"/im/messages/{q1}/recall", ta))
    got = next(x for x in msgs(tb, d) if x["id"] == r["id"])
    check("原消息撤回后引用只显示已撤回", got["quote"]["gone"] and got["quote"]["content"] == "", got["quote"])

    h1, h2 = send(ta, d, "批量1"), send(ta, d, "批量2")
    res = ok(call("POST", "/im/messages/hide-batch", ta, {"ids": [h1, h2]}))
    ids_a = {x["id"] for x in msgs(ta, d)}
    check("批量删除只对本人", res["hidden"] == 2 and h1 not in ids_a and h2 not in ids_a and {h1, h2} <= {x["id"] for x in msgs(tb, d)})
    check("批量删除不能动别人会话的消息", ok(call("POST", "/im/messages/hide-batch", tc, {"ids": [h1]}))["hidden"] == 0)

    f_att = upload(ta, d, "forward.txt")
    fm = ok(call("POST", f"/im/conversations/{d}/messages", ta, {"kind": "file", "attachmentId": f_att["id"]}))["id"]
    res = ok(call("POST", "/im/messages/forward", ta, {"messageIds": [h2, fm], "conversationIds": [g2]}))
    fw = [x for x in msgs(tb, g2) if x.get("forwarded")]
    check("转发文字与文件到目标会话", res["sent"] == 2 and [x["kind"] for x in fw] == ["text", "file"], [x["kind"] for x in fw])
    fwfile = next((x for x in fw if x["kind"] == "file"), None)
    check("转发的文件另存一份,目标成员可打开", fwfile and fwfile["attachment"]["id"] != f_att["id"] and call("POST", f"/im/attachments/{fwfile['attachment']['id']}/link".replace("/im", ""), tb)[0] in (200, 201))
    check("不是源会话成员不能转发", call("POST", "/im/messages/forward", tc, {"messageIds": [h2], "conversationIds": [g2]})[0] == 404)

    st, body = call("POST", f"/im/messages/{r['id']}/translate", tb, {})
    if st in (200, 201):
        tr = body["data"]
        check("中文消息默认译成英文并缓存", tr["target"] == "en" and tr["text"] and next(x for x in msgs(ta, d) if x["id"] == r["id"])["translations"]["en"] == tr["text"], tr)
    else:
        print(f"  - 翻译跳过(AI 不可用:{st} {body.get('message')})")
    check("非文字消息不能翻译", call("POST", f"/im/messages/{fm}/translate", ta, {})[0] == 404)
finally:
    for uid in test_users:
        call("PUT", f"/iam/users/{uid}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
