#!/usr/bin/env python3
"""用户账号编码 / VIP 号段 / 启用停用(管理员密码)/ 限时启用与到期封存 端到端测试(只用标准库)

用法:python3 scripts/user-account-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机(用 docker exec psql 把有效期改到过去)。
可重复运行:只操作本测试新建的账号,结束时全部停用(不删,与正式环境一致:数据保留)。
覆盖:
  ① 不填账号 → 系统生成 7 位编码(1000100–9999999);填 VIP 空号 → 成功;非 VIP 号 / 已占用 → 400;VIP 空号列表随之更新
  ② 启用 / 停用:不带密码 / 密码错 → 400 且状态不变;正确密码 → 生效;停用后旧令牌立即失效
  ③ 限时启用:有效期早于今天 → 400;限时到今天 → 列表显示有效期;已过有效期 → 登录密码对时提示「到期封存」(密码错仍是统一提示)、旧令牌失效、按「到期封存」可筛出
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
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


ADMIN = ok(call("POST", "/auth/login", body={"username": "admin", "password": PWD}))["token"]
dept = ok(call("GET", "/iam/orgs", ADMIN))[0]["id"]
tag = str(int(time.time()))[-5:]
created = []


def new_user(name, username=None):
    body = {"nameZh": name, "nameEn": name, "deptId": dept, "password": PWD}
    if username is not None:
        body["username"] = username
    return call("POST", "/iam/users", ADMIN, body)


def find(uid, status=None):
    q = f"/iam/users?pageSize=100&keyword={urllib.request.quote(users[uid])}" + (f"&status={status}" if status else "")
    return next((x for x in ok(call("GET", q, ADMIN))["items"] if x["id"] == uid), None)


def set_active(uid, **body):
    return call("PUT", f"/iam/users/{uid}/active", ADMIN, body)


users = {}
try:
    print("① 账号编码")
    st, body = new_user(f"账号测试自动{tag}")
    auto = body.get("data") or {}
    check("不填账号 → 系统生成 7 位编码", st < 400 and re.fullmatch(r"\d{7}", auto.get("username", "")) is not None and int(auto["username"]) >= 1000100, (st, auto))
    if st < 400:
        created.append(auto["id"]); users[auto["id"]] = auto["username"]
    vip = ok(call("GET", "/iam/users/vip-codes", ADMIN))
    check("VIP 号段共 100 个", len(vip["free"]) + len(vip["used"]) == 100, vip)
    code = vip["free"][0]
    st, body = new_user(f"账号测试VIP{tag}", code)
    check("填 VIP 空号 → 成功,账号即该号", st < 400 and body["data"]["username"] == code, (st, body.get("message")))
    if st < 400:
        created.append(body["data"]["id"]); users[body["data"]["id"]] = code
    check("VIP 空号列表不再含已用的号", code not in ok(call("GET", "/iam/users/vip-codes", ADMIN))["free"])
    check("已占用的 VIP 号 → 400", new_user(f"账号测试重复{tag}", code)[0] == 400)
    check("非 VIP 号段(1234567)→ 400", new_user(f"账号测试非VIP{tag}", "1234567")[0] == 400)
    check("自定义字母账号 → 400", new_user(f"账号测试字母{tag}", f"abc{tag}")[0] == 400)

    print("② 启用 / 停用须管理员密码")
    uid = auto["id"]
    utoken = ok(call("POST", "/auth/login", body={"username": users[uid], "password": PWD}))["token"]
    check("不带密码 → 400", set_active(uid, isActive=False)[0] == 400)
    check("密码错 → 400", set_active(uid, isActive=False, password="wrong-pass")[0] == 400)
    check("密码错时状态不变(仍启用)", find(uid)["isActive"] is True)
    check("正确密码停用 → 成功", set_active(uid, isActive=False, password=PWD)[0] < 400)
    check("停用后旧令牌立即失效", call("GET", "/auth/me", utoken)[0] == 401)
    check("正确密码启用 → 成功", set_active(uid, isActive=True, password=PWD)[0] < 400 and find(uid)["isActive"] is True)

    print("③ 限时启用与到期封存")
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    today = date.today().isoformat()
    check("有效期早于今天 → 400", set_active(uid, isActive=True, password=PWD, activeUntil=yesterday)[0] == 400)
    check("限时到今天 → 成功", set_active(uid, isActive=True, password=PWD, activeUntil=today)[0] < 400)
    row = find(uid)
    check("列表显示有效期且未到期", row["activeUntilDate"] is not None and row["expired"] is False, row)
    utoken = ok(call("POST", "/auth/login", body={"username": users[uid], "password": PWD}))["token"]
    # 模拟已过有效期(定时任务封存前)
    sql(f"UPDATE \"User\" SET \"activeUntil\" = now() - interval '1 hour' WHERE id = '{uid}'")
    st, body = call("POST", "/auth/login", body={"username": users[uid], "password": PWD})
    check("到期后密码正确登录 → 提示到期封存", st == 403 and "到期" in str(body.get("message")), (st, body.get("message")))
    st, body = call("POST", "/auth/login", body={"username": users[uid], "password": "wrong-pass"})
    check("到期后密码错误 → 仍是统一提示(不暴露账号状态)", st == 401 and "到期" not in str(body.get("message")), (st, body.get("message")))
    check("到期后旧令牌立即失效", call("GET", "/auth/me", utoken)[0] == 401)
    row = find(uid, "expired")
    check("按「到期封存」可筛出", row is not None and row["expired"] is True, row)
    check("重新启用(长期)后可再登录", set_active(uid, isActive=True, password=PWD, activeUntil=None)[0] < 400
          and call("POST", "/auth/login", body={"username": users[uid], "password": PWD})[0] < 400)
finally:
    for uid in created:
        set_active(uid, isActive=False, password=PWD)
    # 测试占用的 VIP 号还回号段(账号改成占位名,用户本身保留),否则每跑一次少一个 VIP 号
    for uid, name in users.items():
        if 1000000 <= int(name) <= 1000099:
            sql(f"UPDATE \"User\" SET username = 'vip-test-{name}-{tag}' WHERE id = '{uid}'")

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
