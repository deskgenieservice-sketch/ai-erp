#!/usr/bin/env python3
"""工作流扩展端到端测试(只用标准库):加签 / 批量改派 / 超时提醒 / Webhook 发件箱

用法:python3 scripts/wf-ext-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机(用 docker exec psql 改时间)。可重复运行,结束时撤回测试单据、恢复 webhooks 与催办设置、删除测试投递记录。
覆盖:前加签(征询通过后恢复原待办)、后加签(须被加签人通过才流转)、前加签驳回整单驳回、撤回取消全部在途待办、
      加签参数校验与权限、管理员改派、超时提醒(发起人与处理人、不重复)、发件箱(失败重试到成功、不可达保持 pending、手动重试)。
"""
import http.server
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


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
    """通过 docker exec 在数据库容器里执行 SQL,连接信息取自 apps/server/.env 的 DATABASE_URL"""
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


USERS = ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "sysadmin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in USERS}
UID = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["zhangsan"]))}
created = []  # 测试单据,结束时统一撤回


def new_seal(tag):
    """公章用印:部门负责人(lisi)→ 总经理(zhoushi),两个节点"""
    d = ok(call("GET", "/biz/seal_request/defaults", T["zhangsan"]))
    d.update({"sealType": "company", "docName": f"wf-ext-{tag}-{int(time.time())}", "copies": 1, "purpose": "加签测试"})
    doc_id = ok(call("POST", "/biz/seal_request", T["zhangsan"], d))["id"]
    ok(call("POST", f"/biz/seal_request/{doc_id}/submit", T["zhangsan"], {}))
    created.append(doc_id)
    return doc_id


def task_of(doc_id, user):
    return ok(call("GET", f"/biz/seal_request/{doc_id}", T[user]))["actions"]["approveTaskId"]


def history(doc_id):
    return ok(call("GET", f"/workflow/history/seal_request/{doc_id}", T["zhangsan"]))


def doc_no(doc_id):
    return ok(call("GET", f"/biz/seal_request/{doc_id}", T["zhangsan"]))["docNo"]


def todo_ids(user):
    return [t["taskId"] for t in ok(call("GET", "/workflow/todo?pageSize=200", T[user]))["items"]]


def todo_count(user):
    return ok(call("GET", "/workflow/counts", T[user]))["todo"]


def notes(user, kind, keyword):
    items = ok(call("GET", f"/notifications?kind={kind}&pageSize=50", T[user]))["items"]
    return [n for n in items if keyword in n["title"]]


def add_sign(task, user, mode, users, comment="请帮忙看看"):
    return call("POST", f"/workflow/tasks/{task}/add-sign", T[user], {"mode": mode, "userIds": [UID[u] for u in users], "comment": comment})


def approve(task, user):
    return call("POST", f"/workflow/tasks/{task}/approve", T[user], {"comment": "同意"})


active = lambda h: [t for t in h["tasks"] if t["status"] in ("pending", "waiting")]

print("① 前加签(征询)")
d1 = new_seal("before")
t_lisi = task_of(d1, "lisi")
check("第一节点处理人是 lisi", bool(t_lisi))
ok(add_sign(t_lisi, "lisi", "before", ["wangwu"]))
h = history(d1)
check("原待办变为 waiting", any(t["id"] == t_lisi and t["status"] == "waiting" for t in h["tasks"]), h["tasks"])
check("原待办从 lisi 待办中消失", t_lisi not in todo_ids("lisi") and task_of(d1, "lisi") is None)
t_ww = task_of(d1, "wangwu")
check("wangwu 有征询待办", bool(t_ww) and t_ww in todo_ids("wangwu"))
check("history 带 kind / parentTaskId", any(t["id"] == t_ww and t["kind"] == "addsign_before" and t["parentTaskId"] == t_lisi for t in h["tasks"]), h["tasks"])
ok(approve(t_ww, "wangwu"))
check("征询通过后 lisi 原待办恢复", t_lisi in todo_ids("lisi"))
check("lisi 收到征询返回通知", len(notes("lisi", "todo", doc_no(d1))) >= 2 and any("征询意见已返回" in n["title"] for n in notes("lisi", "todo", doc_no(d1))))
check("此时尚未进入第二节点", task_of(d1, "zhoushi") is None)
ok(approve(t_lisi, "lisi"))
check("lisi 通过后进入总经理节点", bool(task_of(d1, "zhoushi")))

print("② 后加签")
d2 = new_seal("after")
t_lisi = task_of(d2, "lisi")
ok(add_sign(t_lisi, "lisi", "after", ["wangwu"]))
check("后加签后自己的待办已完成", t_lisi not in todo_ids("lisi"))
check("节点未流转(总经理无待办)", task_of(d2, "zhoushi") is None and not any(t["stepIndex"] == 1 for t in history(d2)["tasks"]))
t_ww = task_of(d2, "wangwu")
check("wangwu 有会签待办", bool(t_ww) and any(t["id"] == t_ww and t["kind"] == "addsign_after" for t in history(d2)["tasks"]))
ok(approve(t_ww, "wangwu"))
check("被加签人通过后流转到总经理", bool(task_of(d2, "zhoushi")))

print("③ 前加签中被征询人驳回")
d3 = new_seal("reject")
t_lisi = task_of(d3, "lisi")
ok(add_sign(t_lisi, "lisi", "before", ["wangwu"]))
t_ww = task_of(d3, "wangwu")
ok(call("POST", f"/workflow/tasks/{t_ww}/reject", T["wangwu"], {"comment": "不同意"}))
check("整单驳回", ok(call("GET", f"/biz/seal_request/{d3}", T["zhangsan"]))["status"] == "rejected")
check("所有在途待办被取消", not active(history(d3)), history(d3)["tasks"])

print("④ 撤回取消全部在途待办")
d4 = new_seal("wd-before")
t_lisi = task_of(d4, "lisi")
ok(add_sign(t_lisi, "lisi", "before", ["wangwu"]))
tw = task_of(d4, "wangwu")
ok(call("POST", f"/biz/seal_request/{d4}/withdraw", T["zhangsan"], {}))
check("前加签:waiting 与征询待办都被取消", tw not in todo_ids("wangwu") and not active(history(d4)), history(d4)["tasks"])
d4b = new_seal("wd-after")
ok(add_sign(task_of(d4b, "lisi"), "lisi", "after", ["wangwu"]))
tb = [t["id"] for t in history(d4b)["tasks"] if t["kind"] == "addsign_after"][0]
ok(call("POST", f"/biz/seal_request/{d4b}/withdraw", T["zhangsan"], {}))
check("后加签:会签待办被取消", tb not in todo_ids("wangwu") and not active(history(d4b)), history(d4b)["tasks"])

print("⑤ 加签校验与权限")
d5 = new_seal("validate")
t_lisi = task_of(d5, "lisi")
check("加签给自己 → 400", add_sign(t_lisi, "lisi", "before", ["lisi"])[0] == 400)
check("空列表 → 400", add_sign(t_lisi, "lisi", "before", [])[0] == 400)
check("非处理人加签 → 403", add_sign(t_lisi, "wangwu", "before", ["qianqi"])[0] == 403)
check("方式非法 → 400", call("POST", f"/workflow/tasks/{t_lisi}/add-sign", T["lisi"], {"mode": "x", "userIds": [UID["wangwu"]]})[0] == 400)
ok(add_sign(t_lisi, "lisi", "before", ["wangwu"]))
t_ww = task_of(d5, "wangwu")
check("加签给本节点已有待办的人 → 400", add_sign(t_ww, "wangwu", "before", ["lisi"])[0] == 400)
check("等待中的待办不能再次加签 → 400", add_sign(t_lisi, "lisi", "before", ["qianqi"])[0] == 400)

print("⑥ 管理员批量改派")
d6 = new_seal("reassign")
t_lisi = task_of(d6, "lisi")
lisi_before, ww_before = todo_count("lisi"), todo_count("wangwu")
check("非管理员查询在途待办 → 403", call("GET", f"/workflow/admin/tasks?assigneeId={UID['lisi']}", T["zhangsan"])[0] == 403)
check("非管理员改派 → 403", call("POST", "/workflow/admin/reassign", T["zhangsan"], {"fromUserId": UID["lisi"], "toUserId": UID["wangwu"]})[0] == 403)
rows = ok(call("GET", f"/workflow/admin/tasks?assigneeId={UID['lisi']}", T["sysadmin"]))
mine = [r for r in rows if r["taskId"] == t_lisi]
check("在途待办列表含单号 / 节点 / 停留小时", len(mine) == 1 and mine[0]["docNo"] == doc_no(d6) and mine[0]["waitedHours"] >= 0 and mine[0]["stepNameZh"], mine)
r = ok(call("POST", "/workflow/admin/reassign", T["sysadmin"], {"fromUserId": UID["lisi"], "toUserId": UID["wangwu"], "taskIds": [t_lisi]}))
check("改派 1 条", r["count"] == 1, r)
check("原用户待办 -1,新用户 +1", todo_count("lisi") == lisi_before - 1 and todo_count("wangwu") == ww_before + 1)
check("新处理人可审批", approve(t_lisi, "wangwu")[0] in (200, 201))
check("改派给自己 → 400", call("POST", "/workflow/admin/reassign", T["sysadmin"], {"fromUserId": UID["lisi"], "toUserId": UID["lisi"]})[0] == 400)
audit_n = sql("SELECT count(*) FROM \"AuditLog\" WHERE action='workflow.reassign'")
check("改派写入审计日志", int(audit_n or 0) >= 1, audit_n)

print("⑦ 超时提醒")
orig_reminder = ok(call("GET", "/workflow/reminder-settings", T["sysadmin"]))
check("催办设置有默认值", orig_reminder["enabled"] is True and orig_reminder["hours"] == 24, orig_reminder)
check("催办设置校验(小时越界 → 400)", call("PUT", "/workflow/reminder-settings", T["sysadmin"], {**orig_reminder, "hours": 0})[0] == 400)
check("非管理员不能改催办设置 → 403", call("PUT", "/workflow/reminder-settings", T["zhangsan"], orig_reminder)[0] == 403)
ok(call("PUT", "/workflow/reminder-settings", T["sysadmin"], {"enabled": True, "hours": 24, "repeatHours": 24, "maxTimes": 3}))
d7 = new_seal("remind")
t_lisi = task_of(d7, "lisi")
no7 = doc_no(d7)
sql(f"UPDATE \"WfTask\" SET \"activatedAt\" = now() - interval '30 hours' WHERE id = '{t_lisi}'")
r = ok(call("POST", "/workflow/admin/remind-now", T["sysadmin"], {}))
check("remind-now 提醒了待办", r["reminded"] >= 1, r)
check("处理人收到催办通知", len(notes("lisi", "remind", no7)) == 1, notes("lisi", "remind", no7))
check("发起人收到进度通知", len(notes("zhangsan", "remind", no7)) == 1, notes("zhangsan", "remind", no7))
ok(call("POST", "/workflow/admin/remind-now", T["sysadmin"], {}))
check("再次执行不重复提醒", len(notes("lisi", "remind", no7)) == 1 and len(notes("zhangsan", "remind", no7)) == 1)
check("非管理员执行 remind-now → 403", call("POST", "/workflow/admin/remind-now", T["zhangsan"], {})[0] == 403)
ok(call("PUT", "/workflow/reminder-settings", T["sysadmin"], orig_reminder))

print("⑧ Webhook 发件箱")
hits = []
plan = {"fail": 2}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        hits.append({"delivery": self.headers.get("X-Erp-Delivery"), "sig": self.headers.get("X-Erp-Signature"), "event": self.headers.get("X-Erp-Event")})
        code = 500 if plan["fail"] > 0 else 200
        plan["fail"] -= 1
        self.send_response(code)
        self.end_headers()

    def log_message(self, *a):
        pass


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
good_url, dead_url = f"http://127.0.0.1:{port}/hook", "http://127.0.0.1:1/unreachable"
orig_hooks = ok(call("GET", "/system/webhooks", T["sysadmin"]))
admin = T["sysadmin"]


def deliveries(url):
    items = ok(call("GET", "/system/webhook-deliveries?pageSize=100", admin))["items"]
    return [x for x in items if x["url"] == url]


try:
    ok(call("PUT", "/system/webhooks", admin, [{"url": good_url, "events": ["seal_request.submit"], "enabled": True}]))
    d8 = new_seal("outbox")
    rec = []
    for _ in range(50):
        rec = deliveries(good_url)
        if rec and rec[0]["attempts"] >= 1:
            break
        time.sleep(0.2)
    check("提交单据后产生投递记录并已尝试投递", bool(rec) and rec[0]["attempts"] >= 1, rec)
    check("首次 500 → 仍为 pending,记录状态码并安排重试", rec[0]["status"] == "pending" and rec[0]["lastStatus"] == 500 and rec[0]["nextAttemptAt"] > rec[0]["createdAt"], rec)
    rid = rec[0]["id"]
    for _ in range(6):
        if deliveries(good_url)[0]["status"] == "sent":
            break
        ok(call("POST", f"/system/webhook-deliveries/{rid}/retry", admin, {}))
        ok(call("POST", "/system/webhook-deliveries/deliver-now", admin, {}))
        time.sleep(0.5)
    final = deliveries(good_url)[0]
    check("重试后最终 sent,次数 ≥ 3", final["status"] == "sent" and final["attempts"] >= 3 and final["sentAt"], final)
    check("接收方拿到 X-Erp-Delivery / 签名 / 事件头", all(h["delivery"] == rid and h["sig"] and h["event"] == "seal_request.submit" for h in hits), hits)
    check("body 截断不超过 501 字", all(len(x["body"]) <= 501 for x in deliveries(good_url)))

    ok(call("PUT", "/system/webhooks", admin, [{"url": dead_url, "events": ["seal_request.submit"], "enabled": True}]))
    new_seal("outbox-dead")
    rec = []
    for _ in range(50):
        rec = deliveries(dead_url)
        if rec and rec[0]["attempts"] >= 1:
            break
        time.sleep(0.2)
    check("不可达地址:记录保持 pending 且 attempts 增长", bool(rec) and rec[0]["status"] == "pending" and rec[0]["attempts"] >= 1 and rec[0]["lastError"], rec)
    a0 = rec[0]["attempts"]
    ok(call("POST", f"/system/webhook-deliveries/{rec[0]['id']}/retry", admin, {}))
    ok(call("POST", "/system/webhook-deliveries/deliver-now", admin, {}))
    time.sleep(0.5)
    after = deliveries(dead_url)[0]
    check("手动重试后 attempts 继续增长且不清零", after["attempts"] > a0, after)
    check("sent 记录不能重试 → 404", call("POST", f"/system/webhook-deliveries/{rid}/retry", admin, {})[0] == 404)
    check("状态筛选", all(x["status"] == "sent" for x in ok(call("GET", "/system/webhook-deliveries?status=sent", admin))["items"]))
    check("非管理员查询投递记录 → 403", call("GET", "/system/webhook-deliveries", T["zhangsan"])[0] == 403)
    check("purge 只清 30 天前的 sent(刚发出的保留)", ok(call("POST", "/system/webhook-deliveries/purge", admin, {}))["count"] >= 0 and deliveries(good_url))
finally:
    call("PUT", "/system/webhooks", admin, orig_hooks)
    sql(f"DELETE FROM \"WebhookDelivery\" WHERE url IN ('{good_url}', '{dead_url}')")
    srv.shutdown()

# 收尾:撤回仍在审批中的测试单据
for doc_id in created:
    call("POST", f"/biz/seal_request/{doc_id}/withdraw", T["zhangsan"], {})

print(f"\n通过 {passed} / {passed + failed}")
sys.exit(1 if failed else 0)
