#!/usr/bin/env python3
"""通知 SSE 推送测试(只用标准库)

用法:python3 scripts/sse-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动(含 SSE 版本)。
覆盖:票据换流、首包未读数结构、他人 @ 提及后 5 秒内实时推送且未读 +1、票据一次性、无票据/无效票据 401。
"""
import json
import queue
import sys
import threading
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
PWD = "Demo@123"
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def login(username):
    _, res = call("POST", "/auth/login", body={"username": username, "password": PWD})
    return res["data"]["token"]


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  ✓ {name}")
    else:
        failed += 1
        print(f"  ✗ {name}  {detail}")


def get_ticket(token):
    _, res = call("POST", "/notifications/stream-ticket", token, {})
    return res["data"]["ticket"]


def open_stream(ticket, events):
    """线程里读 SSE,把每个 data 事件解析后放入队列;读到 None 表示连接结束"""
    def run():
        try:
            with urllib.request.urlopen(f"{API}/notifications/stream?ticket={ticket}", timeout=30) as r:
                events.put(("status", r.status))
                for raw in r:
                    line = raw.decode().strip()
                    if line.startswith("data:"):
                        events.put(("data", json.loads(line[5:])))
        except urllib.error.HTTPError as e:
            events.put(("status", e.code))
        except Exception:
            pass
        events.put(None)

    th = threading.Thread(target=run, daemon=True)
    th.start()
    return th


def next_data(events, timeout):
    try:
        while True:
            item = events.get(timeout=timeout)
            if item is None:
                return None
            if item[0] == "data":
                return item[1]
    except queue.Empty:
        return None


zs, ww = login("zhangsan"), login("wangwu")
users = {u["username"]: u for u in call("GET", "/masterdata/users", login("admin"))[1]["data"]}

print("① 连接与首包")
ticket = get_ticket(zs)
events = queue.Queue()
open_stream(ticket, events)
first = next_data(events, 5)
check("首条事件含未读数结构", isinstance(first, dict) and "total" in first and isinstance(first.get("byKind"), dict), str(first))
base = first["total"] if first else 0

print("② 实时推送")
# 财务可看全部单据,挑一张让王五 @ 张三
_, claims = call("GET", "/expense/claims?scope=all&pageSize=1", ww)
claim = claims["data"]["items"][0]
call("POST", f"/docs/expense_claim/{claim['id']}/comments", ww, {"content": "SSE 测试:请张三确认", "mentionIds": [users["zhangsan"]["id"]]})
pushed = next_data(events, 5)
check("5 秒内收到新事件", pushed is not None)
check("未读数 +1", pushed is not None and pushed["total"] == base + 1, f"{base} -> {pushed}")
# 标记全部已读也应推送
call("PUT", "/notifications/read-all", zs, {})
cleared = next_data(events, 5)
check("全部已读后推送 total=0", cleared is not None and cleared["total"] == 0, str(cleared))

print("③ 票据校验")
ev2 = queue.Queue()
open_stream(ticket, ev2)
check("票据第二次使用 → 401", ev2.get(timeout=5) == ("status", 401))
ev3 = queue.Queue()
open_stream("", ev3)
check("无票据 → 401", ev3.get(timeout=5) == ("status", 401))
ev4 = queue.Queue()
open_stream("invalid-ticket", ev4)
check("无效票据 → 401", ev4.get(timeout=5) == ("status", 401))
check("未登录申请票据 → 401", call("POST", "/notifications/stream-ticket", None, {})[0] == 401)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
