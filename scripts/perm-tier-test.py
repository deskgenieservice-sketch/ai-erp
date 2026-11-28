#!/usr/bin/env python3
"""权限分层第 3 步(ARCHITECTURE §21)端到端测试(只用标准库)。

① 设置包:六个设置包角色存在;财务人员 / 人事专员 / 门店店员 / 车队调度这些日常业务角色里不再有设置类权限;
② 推荐:负责人 / 主管层级推荐本模块设置包,普通职员不推荐;
③ 跨模块护栏:人事行政部门的岗位不能带财务角色(新建 / 修改岗位、给人手工分配角色都拦);
④ 例外:在财务部门安排临时兼岗后,财务角色随兼岗带出,手工分配也放行。

用法:python3 scripts/perm-tier-test.py [API地址]
前提:已 pnpm db:seed、迁移 20261128700000_settings_packages 已执行、server 已启动(默认 http://127.0.0.1:3100/api)。
会临时把 FIN / OFF 两个部门的职能设为 财务 / 人事行政、新建测试岗位、给陈十三加临时兼岗;结束时全部还原。
"""
import datetime
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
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
        raw = e.read()
        return e.code, (json.loads(raw) if raw[:1] == b"{" else {})


def ok(res):
    st, body = res
    if st >= 400:
        raise RuntimeError(f"HTTP {st}: {body.get('message')} {body.get('data')}")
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


def msg(res):
    return json.dumps(res[1], ensure_ascii=False)


A = ok(call("POST", "/auth/login", None, {"username": "admin", "password": PWD}))["token"]
org = {c: sql(f"""SELECT id || '|' || coalesce(function, '') FROM "Org" WHERE code = '{c}'""")[0].split("|") for c in ("FIN", "OFF", "CTSVC-STORE")}
role_id = {r["code"]: r["id"] for r in ok(call("GET", "/iam/roles", A))}
roles = {r["code"]: r for r in ok(call("GET", "/iam/roles", A))}
chen = sql("""SELECT id FROM "User" WHERE username = 'chenshisan'""")[0]
chen_primary = sql(f"""SELECT "positionId" FROM "UserPosition" WHERE "userId" = '{chen}' AND "isPrimary" LIMIT 1""")
chen_manual = sql(f"""SELECT "roleId" FROM "UserRole" WHERE "userId" = '{chen}' AND source = 'manual'""")
made = []

try:
    print("① 设置包")
    for code in ("finance_settings", "hr_settings", "scm_settings", "eng_settings", "store_settings", "fleet_settings"):
        check(f"设置包 {code} 存在", code in roles)
    SETTING = re.compile(r":settings$|:master:manage$|^masterdata:manage$|^kb:manage$|^legal:template:manage$")
    for code in ("finance", "hr", "store_staff", "fleet_staff", "cashier", "trade_staff", "eng_staff", "purchaser", "warehouse_keeper"):
        bad = [p for p in roles[code]["permissions"] if SETTING.search(p)]
        check(f"业务角色 {code} 不含设置类权限", not bad, bad)
    check("财务设置包含会计科目等财务设置", "finance:settings" in roles["finance_settings"]["permissions"])

    print("② 推荐:负责人 / 主管才推荐设置包")
    prev = lambda dept, name: ok(call("POST", "/iam/perm-recommend/preview", A, {"deptId": org[dept][0], "nameZh": name, "nameEn": ""}))["recommended"]["roles"]
    check("财务部「财务经理」推荐财务设置", "finance_settings" in prev("FIN", "财务经理"), prev("FIN", "财务经理"))
    check("财务部「财务主管」推荐财务设置", "finance_settings" in prev("FIN", "财务主管"), prev("FIN", "财务主管"))
    check("财务部「会计」不推荐财务设置", "finance_settings" not in prev("FIN", "会计") and "finance" in prev("FIN", "会计"), prev("FIN", "会计"))
    check("门店「店长」推荐门店设置,「店员」不推荐", "store_settings" in prev("CTSVC-STORE", "店长") and "store_settings" not in prev("CTSVC-STORE", "店员"),
          (prev("CTSVC-STORE", "店长"), prev("CTSVC-STORE", "店员")))

    print("③ 跨模块护栏")
    sql(f"""UPDATE "Org" SET function = 'finance' WHERE id = '{org['FIN'][0]}'; UPDATE "Org" SET function = 'hr_admin' WHERE id = '{org['OFF'][0]}'""")
    base = {"nameEn": "Test", "reportsToId": None, "isActive": True, "sort": 0}
    r = call("POST", "/iam/positions", A, {**base, "code": f"XM-A{TAG}", "nameZh": f"测试跨模块{TAG}", "deptId": org["OFF"][0], "roleCodes": ["finance"]})
    check("人事行政部门新建岗位带财务角色被拦", r[0] == 400 and "跨模块" in msg(r), msg(r)[:200])
    hr_pos = ok(call("POST", "/iam/positions", A, {**base, "code": f"XM-B{TAG}", "nameZh": f"测试人事岗{TAG}", "deptId": org["OFF"][0], "roleCodes": ["hr"]}))
    made.append(hr_pos["id"])
    check("人事行政部门岗位带人事角色可以", bool(hr_pos.get("id")))
    r = call("PUT", f"/iam/positions/{hr_pos['id']}", A, {**base, "code": f"XM-B{TAG}", "nameZh": f"测试人事岗{TAG}", "deptId": org["OFF"][0], "roleCodes": ["hr", "finance_settings"]})
    check("人事行政岗位改成带财务设置被拦", r[0] == 400 and "跨模块" in msg(r), msg(r)[:200])
    r = call("PUT", f"/iam/users/{chen}/roles", A, {"roleIds": chen_manual + [role_id["finance"]]})
    check("给人事专员手工分配财务角色被拦", r[0] == 400 and "跨模块" in msg(r), msg(r)[:200])

    print("④ 例外:兼岗 / 临时授权")
    fin_pos = ok(call("POST", "/iam/positions", A, {**base, "code": f"XM-C{TAG}", "nameZh": f"测试临时财务岗{TAG}", "deptId": org["FIN"][0], "roleCodes": ["finance"]}))
    made.append(fin_pos["id"])
    end = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
    ok(call("PUT", f"/iam/positions/assign/{chen}", A, {"primaryId": chen_primary[0] if chen_primary else None, "others": [{"id": fin_pos["id"], "startDate": None, "endDate": end}]}))
    me_roles = sql(f"""SELECT r.code FROM "UserRole" ur JOIN "Role" r ON r.id = ur."roleId" WHERE ur."userId" = '{chen}'""")
    check("临时兼岗后财务角色随岗位带出", "finance" in me_roles, me_roles)
    r = call("PUT", f"/iam/users/{chen}/roles", A, {"roleIds": chen_manual + [role_id["cashier"]]})
    check("有财务部门兼岗时手工加出纳角色放行", r[0] in (200, 201), msg(r)[:200])
finally:
    # 还原:任职、手工角色、测试岗位、部门职能
    if chen_primary:
        call("PUT", f"/iam/positions/assign/{chen}", A, {"primaryId": chen_primary[0], "others": []})
    call("PUT", f"/iam/users/{chen}/roles", A, {"roleIds": chen_manual})
    for pid in made:
        call("DELETE", f"/iam/positions/{pid}", A)
    sql(f"""UPDATE "Org" SET function = {("'" + org['FIN'][1] + "'") if org['FIN'][1] else 'NULL'} WHERE id = '{org['FIN'][0]}';
            UPDATE "Org" SET function = {("'" + org['OFF'][1] + "'") if org['OFF'][1] else 'NULL'} WHERE id = '{org['OFF'][0]}'""")

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
