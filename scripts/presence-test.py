#!/usr/bin/env python3
"""真实在线状态测试(只用标准库)
用法:python3 scripts/presence-test.py [API地址]
规则:通讯录里只有「此刻真实登录并开着页面」的人才返回工作状态;没返回状态 = 没上线。
覆盖:
  ① 没连推送通道的人:online=false,工作状态不返回(即使库里设过)
  ② 连上推送通道(等于开着系统页面)后:online=true,返回工作状态
  ③ 在线时改工作状态:通讯录立即是新状态,推送里带新的 presence 版本号
  ④ 断开后 8 秒宽限期内仍算在线(刷新页面不闪),超过后下线、状态不再返回
"""
import json
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
PWD = "Demo@123"
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers)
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
    if cond:
        passed += 1
        print(f"  ✓ {name}")
    else:
        failed += 1
        print(f"  ✗ {name} {str(detail)[:300]}")


login = lambda u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"]
T = {u: login(u) for u in ["admin", "zhaoliu"]}
UID = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["admin"]))}
ZL = UID["zhaoliu"]


def entry():
    d = ok(call("GET", "/iam/directory", T["admin"]))
    return next(u for u in d["users"] if u["id"] == ZL)


class Stream:
    """模拟「开着系统页面」:按前端同样的方式换票据,用 curl 连 SSE;关掉 = 结束 curl 进程(等同关页面)"""

    def __init__(self, token):
        ticket = ok(call("POST", "/notifications/stream-ticket", token, {}))["ticket"]
        self.proc = subprocess.Popen(["curl", "-s", "-N", f"{API}/notifications/stream?ticket={ticket}"], stdout=subprocess.PIPE, text=True)
        self.events = []
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.proc.stdout:
            line = line.strip()
            if line.startswith("data: "):
                self.events.append(json.loads(line[6:]))

    def close(self):
        self.proc.terminate()
        self.proc.wait(timeout=5)


tz = T["zhaoliu"]
ok(call("PUT", "/me/status", tz, {"workStatus": "busy", "workStatusNote": "测试"}))
time.sleep(9)  # 确保赵六此前没有残留连接

print("① 不在线")
e = entry()
check("没开页面:online=false", e.get("online") is False, e)
check("没开页面:不返回工作状态(库里虽是忙碌)", e.get("workStatus") is None and e.get("workStatusNote") is None, e)

print("② 上线")
s = Stream(tz)
time.sleep(1.5)
e = entry()
check("开着页面:online=true", e.get("online") is True, e)
check("开着页面:返回工作状态与备注", e.get("workStatus") == "busy" and e.get("workStatusNote") == "测试", e)

print("③ 在线时改状态")
admin_stream = Stream(T["admin"])
time.sleep(1)
before = admin_stream.events[-1]["presence"] if admin_stream.events else -1
ok(call("PUT", "/me/status", tz, {"workStatus": "meeting", "workStatusNote": None}))
time.sleep(1.5)
check("通讯录立即是新状态", entry().get("workStatus") == "meeting")
check("其他在线的人收到新的 presence 版本号(前端据此刷新)", admin_stream.events and admin_stream.events[-1].get("presence", -1) > before, (before, admin_stream.events[-1:] if admin_stream.events else None))

print("④ 下线")
s.close()
time.sleep(3)
check("断开 3 秒内仍算在线(刷新页面不闪)", entry().get("online") is True)
time.sleep(7)
e = entry()
check("断开超过 8 秒:下线,状态不再返回", e.get("online") is False and e.get("workStatus") is None, e)
check("下线时其他在线的人也收到推送", admin_stream.events[-1].get("presence", -1) > before + 1, admin_stream.events[-1:])
admin_stream.close()

ok(call("PUT", "/me/status", tz, {"workStatus": "online", "workStatusNote": None}))
print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
