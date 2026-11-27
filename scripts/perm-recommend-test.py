#!/usr/bin/env python3
"""岗位权限推荐 + 职责冲突 + 个人权限明细 测试(只用标准库;docs/ARCHITECTURE.md §18.4)

覆盖:
  ① 枚举与冲突规则目录
  ② 演示岗位的关键词归类与推荐(店长 / 出纳 / 会计冲突提示 / 三员岗位不推荐)
  ③ 英文名与歧义:Cashier 在财务 = 出纳、在门店 = 收银;kitchen 不会命中 IT
  ④ 只推荐已开通模块的角色(MODTEST 无模块 → 店长只推荐部门经理并给说明)
  ⑤ 批量应用:保存归类与默认角色、审计;未知角色 400、非超管给含 * 的角色 403、改自己任职岗位 403
  ⑥ 分配角色:不能给自己;三员互斥拒绝;出纳 + 财务只提示不拦(之后还原)
  ⑦ 个人权限明细:角色来源、权限名称、冲突

用法:python3 scripts/perm-recommend-test.py [API地址]
前提:演示数据 + scripts/module-test.py 跑过(建好 MODTEST / MODTEST-D);本测试会在 MODTEST-D 下建岗位 PRT-POS(复用不删)。
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0


def call(method, path, token, body=None):
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {token}"}
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    return r.stdout.strip()


def login(username):
    s, r = call("POST", "/auth/login", "", {"username": username, "password": "Demo@123"})
    return r["data"]["token"]


admin, sec = login("admin"), login("secadmin")
uid = {u: sql(f"SELECT id FROM \"User\" WHERE username = '{u}'") for u in ["secadmin", "sysadmin", "auditor", "liushier", "zhangsan"]}
role_id = {c: sql(f"SELECT id FROM \"Role\" WHERE code = '{c}'") for c in ["sysadmin", "auditor", "cashier", "finance", "secadmin"]}

print("① 枚举与冲突规则")
s, r = call("GET", "/iam/perm-recommend/meta", sec)
meta = r.get("data") or {}
check("职能 / 职责 / 层级 / 冲突规则齐全", s == 200 and len(meta.get("functions", [])) >= 10 and len(meta.get("levels", [])) == 3 and any(x["key"] == "sys_sec" and x["level"] == "block" for x in meta.get("sodRules", [])), s)
check("普通员工看不到(403)", call("GET", "/iam/perm-recommend", login("zhangsan"))[0] == 403)

print("② 演示岗位的归类与推荐")
s, r = call("GET", "/iam/perm-recommend", sec)
rows = r.get("data") or []
by = lambda dept, name: next((x for x in rows if x["dept"]["nameZh"] == dept and x["nameZh"] == name), None)
store = by("门店运营部", "店长")
check("店长:职责 = 店长、层级 = 负责人,推荐 门店店员 + 部门经理",
      store and store["duty"]["value"] == "store_manager" and store["level"]["value"] == "head" and {"store_staff", "dept_manager"} <= set(store["recommended"]["roles"]), store)
cashier = by("财务部", "出纳")
check("出纳 → 出纳角色,每个角色带理由", cashier and cashier["recommended"]["roles"] == ["cashier"] and cashier["recommended"]["reasons"][0]["reasonZh"], cashier and cashier["recommended"])
acct = next((x for x in rows if x["nameZh"] == "会计"), None)
check("会计 → 财务人员,并提示「出纳 + 凭证审核」冲突(内置财务角色本身含两项)", acct and "finance" in acct["recommended"]["roles"] and any(c["key"] == "cash_voucher" for c in acct["conflicts"]), acct and acct["conflicts"])
admin_post = next((x for x in rows if x["positionId"] == sql(f"SELECT \"positionId\" FROM \"UserPosition\" WHERE \"userId\" = '{uid['secadmin']}' LIMIT 1")), None)
check("三员任职的岗位不做推荐(推荐 = 现状)", admin_post and admin_post["adminPost"] and admin_post["recommended"]["roles"] == admin_post["currentRoles"], admin_post)
check("推荐里从不出现三员 / 超级管理员角色", not any(set(x["recommended"]["roles"]) & {"sysadmin", "secadmin", "auditor", "super_admin"} for x in rows if not x["adminPost"]))

print("③ 英文名与歧义")
fin_dept = sql("SELECT id FROM \"Org\" WHERE code = 'FIN' OR (\"nameZh\" = '财务部' AND type = 'dept') ORDER BY code LIMIT 1")
store_dept = sql("SELECT id FROM \"Org\" WHERE \"nameZh\" = '门店运营部' LIMIT 1")


def preview(dept, name_en, **kw):
    s, r = call("POST", "/iam/perm-recommend/preview", sec, {"deptId": dept, "nameZh": "", "nameEn": name_en, **kw})
    return r.get("data") or {}


p = preview(fin_dept, "Cashier", deptFunction="finance")
check("财务部的 Cashier = 出纳", (p.get("duty") or {}).get("value") == "cashier", p.get("duty"))
p = preview(store_dept, "Cashier", deptFunction="store")
check("门店的 Cashier = 店员 / 收银", (p.get("duty") or {}).get("value") == "store_clerk", p.get("duty"))
p = preview(store_dept, "Kitchen Supervisor", deptFunction="store")
check("Kitchen Supervisor:层级 = 主管,不会被识别成 IT", p.get("level", {}).get("value") == "supervisor" and (p.get("duty") or {}).get("value") != "it_admin", p)
p = preview(fin_dept, "Accounts Officer", deptFunction="finance")
check("Accounts Officer = 会计 → 财务人员", (p.get("duty") or {}).get("value") == "accountant" and "finance" in p["recommended"]["roles"], p.get("duty"))
p = preview(fin_dept, "内审专员", deptFunction="hr_admin")
check("名称有别的信息(内审)时不按部门硬套,留给 AI / 人工", p.get("duty") is None, p.get("duty"))

print("④ 只推荐已开通模块的角色")
mod_co = sql("SELECT id FROM \"Org\" WHERE code = 'MODTEST'")
mod_dept = sql("SELECT id FROM \"Org\" WHERE code = 'MODTEST-D'")
check("MODTEST / MODTEST-D 存在(先跑 module-test.py)", bool(mod_co and mod_dept))
sql(f"UPDATE \"Org\" SET modules = ARRAY[]::text[] WHERE id = '{mod_co}'")
s, r = call("POST", "/iam/perm-recommend/preview", sec, {"deptId": mod_dept, "nameZh": "店长", "deptFunction": "store"})
p = r.get("data") or {}
check("公司没开门店模块:店长只推荐部门经理,并说明原因", s in (200, 201) and "store_staff" not in p["recommended"]["roles"] and "dept_manager" in p["recommended"]["roles"] and p["recommended"]["notes"], p.get("recommended"))
sql(f"UPDATE \"Org\" SET modules = ARRAY['scm','store'] WHERE id = '{mod_co}'")
p = call("POST", "/iam/perm-recommend/preview", sec, {"deptId": mod_dept, "nameZh": "店长", "deptFunction": "store"})[1]["data"]
check("开通门店模块后推荐门店店员", "store_staff" in p["recommended"]["roles"], p["recommended"])

print("⑤ 批量应用")
pos = sql("SELECT id FROM \"Position\" WHERE code = 'PRT-POS'")
if not pos:
    s, r = call("POST", "/iam/positions", admin, {"code": "PRT-POS", "nameZh": "测试店员", "nameEn": "Test Clerk", "deptId": mod_dept, "isActive": True, "sort": 0})
    pos = (r.get("data") or {}).get("id")
check("测试岗位就绪", bool(pos))
item = {"positionId": pos, "deptFunction": "store", "duty": "store_clerk", "level": "staff", "roleCodes": ["employee", "store_staff"]}
s, r = call("POST", "/iam/perm-recommend/apply", sec, {"items": [item]})
check("安全管理员应用推荐成功", s in (200, 201) and r["data"]["updated"] == 1, (s, r.get("message")))
check("归类与默认角色已保存", sql(f"SELECT duty || '|' || level || '|' || array_to_string(\"roleCodes\", ',') FROM \"Position\" WHERE id = '{pos}'") == "store_clerk|staff|employee,store_staff"
      and sql(f"SELECT function FROM \"Org\" WHERE id = '{mod_dept}'") == "store")
check("写了审计", sql("SELECT count(*) FROM \"AuditLog\" WHERE action = 'iam.perm_recommend.apply' AND \"createdAt\" > now() - interval '5 minutes'") != "0")
s, r = call("POST", "/iam/perm-recommend/apply", sec, {"items": [{**item, "roleCodes": ["no_such_role"]}]})
check("未知角色拒绝(400)", s == 400, (s, r.get("message")))
s, r = call("POST", "/iam/perm-recommend/apply", sec, {"items": [{**item, "roleCodes": ["super_admin"]}]})
check("非超级管理员不能给含 * 的角色(403)", s == 403, (s, r.get("message")))
s, r = call("POST", "/iam/perm-recommend/apply", sec, {"items": [{**item, "duty": "astronaut"}]})
check("未知职责拒绝(400)", s == 400, s)
own = sql(f"SELECT \"positionId\" FROM \"UserPosition\" WHERE \"userId\" = '{uid['secadmin']}' LIMIT 1")
s, r = call("POST", "/iam/perm-recommend/apply", sec, {"items": [{"positionId": own, "roleCodes": ["employee"]}]})
check("不能改自己任职岗位的角色(403)", s == 403 and "任职" in str(r.get("message")), (s, r.get("message")))
own_row = call("GET", "/iam/positions", admin)[1]["data"]
own_pos = next(x for x in own_row if x["id"] == own)
s, r = call("PUT", f"/iam/positions/{own}", sec, {**{k: own_pos[k] for k in ["code", "nameZh", "nameEn", "deptId", "isActive", "sort"]}, "roleCodes": ["employee"]})
check("岗位管理里同样不能改自己岗位的角色(403)", s == 403, (s, r.get("message")))

print("⑥ 分配角色的冲突检查")
s, r = call("PUT", f"/iam/users/{uid['secadmin']}/roles", sec, {"roleIds": [role_id["secadmin"], role_id["finance"]]})
check("不能给自己分配角色(403)", s == 403, (s, r.get("message")))
s, r = call("PUT", f"/iam/users/{uid['auditor']}/roles", sec, {"roleIds": [role_id["auditor"], role_id["sysadmin"]]})
check("三员互斥:审计管理员再加系统管理员被拒(400)", s == 400 and "三员" in str(r.get("message")), (s, r.get("message")))
check("被拒后审计管理员角色未变", sql(f"SELECT string_agg(r.code, ',') FROM \"UserRole\" ur JOIN \"Role\" r ON r.id = ur.\"roleId\" WHERE ur.\"userId\" = '{uid['auditor']}'") == "auditor")
orig = sql(f"SELECT string_agg(\"roleId\", ',') FROM \"UserRole\" WHERE \"userId\" = '{uid['liushier']}' AND source = 'manual'").split(",")
s, r = call("PUT", f"/iam/users/{uid['liushier']}/roles", sec, {"roleIds": [role_id["cashier"], role_id["finance"]]})
check("出纳再加财务人员:保存成功但提示冲突", s == 200 and any(w["key"] == "cash_voucher" for w in r["data"]["warnings"]), (s, r))
s, _ = call("PUT", f"/iam/users/{uid['liushier']}/roles", sec, {"roleIds": [x for x in orig if x]})
check("已还原出纳原角色", s == 200 and sql(f"SELECT string_agg(r.code, ',') FROM \"UserRole\" ur JOIN \"Role\" r ON r.id = ur.\"roleId\" WHERE ur.\"userId\" = '{uid['liushier']}' AND source = 'manual'") == "cashier")

print("⑦ 个人权限明细")
# 找一个由岗位带出角色的人(测试岗位刚应用过,任职人的角色 source = position)
via_pos = sql("SELECT ur.\"userId\" || '|' || r.code FROM \"UserRole\" ur JOIN \"Role\" r ON r.id = ur.\"roleId\" WHERE ur.source = 'position' LIMIT 1")
if via_pos:
    vu, vrole = via_pos.split("|")
    s, r = call("GET", f"/iam/users/{vu}/effective", sec)
    hit_role = next((x for x in (r.get("data") or {}).get("roles", []) if x["code"] == vrole), None)
    check("岗位带出的角色:来源显示岗位名", s == 200 and hit_role and any(src["type"] == "position" and src["nameZh"] for src in hit_role["sources"]), hit_role)
else:
    # 演示库里角色都是直接分配的:临时让张三兼任测试岗位(只改库,测完删除),验证来源 = 兼岗
    zs = uid["zhangsan"]
    sql(f"INSERT INTO \"UserPosition\" (\"userId\", \"positionId\", \"isPrimary\", \"startDate\") VALUES ('{zs}', '{pos}', false, now() - interval '1 day') ON CONFLICT DO NOTHING")
    sql(f"INSERT INTO \"UserRole\" (\"userId\", \"roleId\", source) SELECT '{zs}', id, 'position' FROM \"Role\" WHERE code = 'store_staff' ON CONFLICT DO NOTHING")
    try:
        s, r = call("GET", f"/iam/users/{zs}/effective", sec)
        st = next((x for x in (r.get("data") or {}).get("roles", []) if x["code"] == "store_staff"), None)
        check("岗位带出的角色:来源 = 兼任的测试岗位", s == 200 and st and any(src["type"] == "position" and src["positionId"] == pos and src["isPrimary"] is False for src in st["sources"]), st and st["sources"])
    finally:
        sql(f"DELETE FROM \"UserRole\" WHERE \"userId\" = '{zs}' AND source = 'position' AND \"roleId\" = (SELECT id FROM \"Role\" WHERE code = 'store_staff')")
        sql(f"DELETE FROM \"UserPosition\" WHERE \"userId\" = '{zs}' AND \"positionId\" = '{pos}'")
s, r = call("GET", f"/iam/users/{uid['zhangsan']}/effective", sec)
e = r.get("data") or {}
eng = next((x for x in e.get("roles", []) if x["code"] == "eng_staff"), None)
check("直接分配的角色:来源 = 直接分配", s == 200 and eng and eng["sources"] == [{"type": "manual"}], eng and eng["sources"])
check("权限点带中文名与模块", any(p["code"].startswith("eng:") and p["nameZh"] != p["code"] and p["moduleZh"] for p in e.get("permissions", [])))
check("带公司模块(用于预览菜单)", e.get("company") and "eng_project" in e["company"]["modules"], e.get("company"))
check("普通员工不能看别人的权限明细(403)", call("GET", f"/iam/users/{uid['liushier']}/effective", login("zhangsan"))[0] == 403)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
