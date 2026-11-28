#!/usr/bin/env python3
"""数据空间端到端测试(只用标准库):谁能用数据功能、能看多大范围。

- 普通员工(zhangsan)没有数据权限,接口一律 403;
- 部门经理(lisi,海外工程部负责人)只看本部门及下级;不能指定别的公司;
- 公司领导(zhoushi)看的范围比部门经理大;管理员指定公司时只统计该公司。

用法:python3 scripts/data-space-test.py [API地址]
前提:已 pnpm db:seed、迁移 20261128500000_data_space 已执行、server 已启动(默认 http://127.0.0.1:3100/api)。只读,不改数据。
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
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
        raise RuntimeError(f"HTTP {status}: {body.get('message')}")
    return body["data"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else str(detail)[:400]}")


def sql(statement):
    env = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "apps/server/.env")).read()
    user, _, db = re.search(r"DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env).groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return [x for x in r.stdout.strip().split("\n") if x]


def subtree(code):
    """某组织节点及全部下级的 id"""
    return set(sql(f"""WITH RECURSIVE t AS (SELECT id FROM "Org" WHERE code = '{code}' UNION ALL SELECT o.id FROM "Org" o JOIN t ON o."parentId" = t.id) SELECT id FROM t"""))


T = {u: ok(call("POST", "/auth/login", None, {"username": u, "password": PWD}))["token"] for u in ("admin", "zhangsan", "lisi", "zhoushi")}
Q = "from=2026-01-01&to=2026-12-31"
DATA_PERMS = {"data:center", "ask:use", "analytics:view"}
ENG = subtree("ENG")

print("① 普通员工没有数据功能")
me = ok(call("GET", "/auth/me", T["zhangsan"]))
check("普通员工没有任何数据权限", not (DATA_PERMS & set(me.get("permissions", []))), me.get("permissions"))
for path in ("/data-center/overview?" + Q, "/data-center/hr?" + Q, "/data-center/efficiency?" + Q):
    st, _ = call("GET", path, T["zhangsan"])
    check(f"普通员工访问 {path.split('?')[0]} 被拒", st == 403, st)

print("② 部门经理:只看本部门及下级")
me = ok(call("GET", "/auth/me", T["lisi"]))
check("部门经理默认带数据权限(部门经理角色)", DATA_PERMS <= set(me.get("permissions", [])), sorted(DATA_PERMS - set(me.get("permissions", []))))
hr = ok(call("GET", "/data-center/hr?" + Q, T["lisi"]))
outside = [d for d in hr["byDept"] if d["key"] not in ENG]
check("人事统计只含海外工程部及下级", not outside and hr["headcount"] > 0, {"outside": outside, "headcount": hr["headcount"]})
ev = ok(call("GET", "/data-center/events?" + Q + "&groupBy=dept", T["lisi"]))
outside = [x for x in ev if x.get("key") not in ENG and x.get("key") != "-"]
check("单据统计只含海外工程部及下级", not outside, outside[:3])
other = sql("""SELECT id FROM "Org" WHERE code = 'CTLOG'""")[0]
st, _ = call("GET", f"/data-center/overview?{Q}&companyId={other}", T["lisi"])
check("不能指定别的公司看数", st == 403, st)

print("③ 级别越高看得越多")
hr_exec = ok(call("GET", "/data-center/hr?" + Q, T["zhoushi"]))
check("公司领导看到的人数多于部门经理", hr_exec["headcount"] > hr["headcount"], (hr_exec["headcount"], hr["headcount"]))
check("公司领导能看到海外工程部以外的部门", any(d["key"] not in ENG for d in hr_exec["byDept"]), [d["label"] for d in hr_exec["byDept"]])
eff_mgr = ok(call("GET", "/data-center/efficiency?" + Q, T["lisi"]))
eff_exec = ok(call("GET", "/data-center/efficiency?" + Q, T["zhoushi"]))
n = lambda e: sum(d["submitted"] for d in e["docTypes"])
check("审批效率:部门经理只统计本部门单据(少于公司领导)", n(eff_mgr) < n(eff_exec), (n(eff_mgr), n(eff_exec)))

ov_mgr = ok(call("GET", "/data-center/overview?" + Q, T["lisi"]))["backlog"]
ov_exec = ok(call("GET", "/data-center/overview?" + Q, T["zhoushi"]))["backlog"]
check("概览积压:部门经理只算本部门(待办少于公司领导)", ov_mgr["pendingTasks"] < ov_exec["pendingTasks"] and ov_mgr["approving"] <= ov_exec["approving"], (ov_mgr, ov_exec))

print("④ 管理员指定公司时只统计该公司")
hq = sql("""SELECT id FROM "Org" WHERE code = 'HQ'""")[0]
hr_hq = ok(call("GET", f"/data-center/hr?{Q}&companyId={hq}", T["admin"]))
outside = [d for d in hr_hq["byDept"] if d["key"] not in subtree("HQ") and d["key"] != "-"]
check("指定 HQ 时人事统计不出 HQ", not outside, outside[:3])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
