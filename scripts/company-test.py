#!/usr/bin/env python3
"""多公司、行业开通、上锁功能与权限申请、兼岗期限 端到端测试(只用标准库)

用法:python3 scripts/company-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机。
覆盖:
  ① 公司开通行业:/auth/me 带当前公司与行业;新建公司自动建默认帐套;行业可改
  ② 多公司:管理员默认看全部公司,可用 X-Company 只看某家;个人只属于主部门所属公司、不能切换;
     列表 / 详情 / 帐套 / 科目余额表按公司隔离;不能把单据挂到别家公司的部门
  ③ 授权:全部应用列出上锁功能且不含敏感功能;业务发起只列有权新建的单据;按权限点查可开通岗位;
     权限申请单(期限校验 → 部门负责人 → 安全管理员 → 自动兼岗带出角色);兼岗到期自动卸任;未开始的兼岗不带出角色
可重复运行:测试公司 CTMFG(示例制造公司,开通制造)复用,作为多公司演示数据保留;
测试人员、岗位每次新建,结束时解除任职、停用人员、删除岗位。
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
passed, failed = 0, 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today()


def call(method, path, token=None, body=None, company=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if company:
        headers["X-Company"] = company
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


T = {u: login(u) for u in ["admin", "sysadmin", "secadmin", "chenshisan", "zhoushi"]}
roles = {r["code"]: r for r in ok(call("GET", "/iam/roles", T["secadmin"]))}
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
HQ = orgs["HQ"]["id"]
ENG = orgs["ENG"]["id"]
test_users, test_positions = [], []


def new_user(tag, dept, role_codes=("employee",)):
    r = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": f"公司测试{tag}", "nameEn": f"Company {tag}", "deptId": dept, "password": PWD}))
    uid, name = r["id"], r["username"]  # 账号由系统随机生成
    sql(f"UPDATE \"User\" SET \"mustChangePwd\"=false WHERE id='{uid}'")
    ok(call("PUT", f"/iam/users/{uid}/roles", T["secadmin"], {"roleIds": [roles[c]["id"] for c in role_codes]}))
    test_users.append(uid)
    T[name] = login(name)
    return uid, name


def new_position(tag, dept, role_codes):
    body = {"code": f"CT{TAG}-{tag}", "nameZh": f"公司测试岗{tag}", "nameEn": f"Company test {tag}", "deptId": dept, "reportsToId": None, "headcount": None, "isActive": True, "sort": 0}
    pid = ok(call("POST", "/iam/positions", T["sysadmin"], body))["id"]
    test_positions.append(pid)
    ok(call("PUT", f"/iam/positions/{pid}", T["secadmin"], {**body, "roleCodes": list(role_codes)}))
    return pid


def user_roles(uid):
    return sql(f"SELECT coalesce(string_agg(r.code || ':' || ur.source, ',' ORDER BY r.code), '') FROM \"UserRole\" ur JOIN \"Role\" r ON r.id=ur.\"roleId\" WHERE ur.\"userId\"='{uid}'")


def pending_tasks(doc_type, doc_id):
    h = ok(call("GET", f"/workflow/history/{doc_type}/{doc_id}", T["admin"]))
    return [t for t in h["tasks"] if t["status"] == "pending"]


def approve_all(doc_type, doc_id, max_steps=6):
    approvers = []
    for _ in range(max_steps):
        tasks = pending_tasks(doc_type, doc_id)
        if not tasks:
            return approvers
        for t in tasks:
            uname = sql(f"SELECT username FROM \"User\" WHERE id='{t['assignee']['id']}'")
            tok = T.get(uname) or T.setdefault(uname, login(uname))
            approvers.append(uname)
            ok(call("POST", f"/workflow/tasks/{t['id']}/approve", tok, {"comment": "同意"}))
    return approvers


def create_doc(token, doc_type, fields, company=None):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", token, company=company))
    d.update(fields)
    return call("POST", f"/biz/{doc_type}", token, d, company=company)


def ids(rows):
    return {r["id"] for r in rows}


try:
    # ---------------- ① 公司与行业 ----------------
    print("① 公司开通行业")
    me = ok(call("GET", "/auth/me", T["zhoushi"]))
    check("集团层的人当前公司是集团(行业为空 = 显示全部)", me["company"] and me["company"]["industries"] == [], me.get("company"))
    for u, code, ind in [("zhangsan", "HQ", ["engineering"]), ("zhaoliu", "TRDCO", ["trade"])]:
        T.setdefault(u, login(u))
        m = ok(call("GET", "/auth/me", T[u]))
        check(f"{u} 只属于{m['company']['nameZh']},只有该公司的行业", m["company"]["id"] == orgs[code]["id"] and m["company"]["industries"] == ind and len(m["companies"]) == 1, m["company"])
    check("工程公司、贸易公司各有默认帐套", sql("SELECT count(*) FROM \"AccountBook\" b JOIN \"Org\" o ON o.id=b.\"companyId\" WHERE o.code IN ('HQ','TRDCO') AND b.\"isDefault\" AND b.type='company'") == "2")

    # 负责人保留原值:种子给制造公司配了生产部经理 / 会计(mfg-test 的审批人),这里不能清掉
    body = {"code": "CTMFG", "nameZh": "示例制造有限公司", "nameEn": "Demo Manufacturing Co., Ltd.", "type": "company", "industries": ["manufacturing"], "parentId": None, "leaderId": orgs.get("CTMFG", {}).get("leaderId"), "sort": 50}
    if "CTMFG" in orgs:
        MFG = orgs["CTMFG"]["id"]
        ok(call("PUT", f"/iam/orgs/{MFG}", T["sysadmin"], body))
    else:
        MFG = ok(call("POST", "/iam/orgs", T["sysadmin"], body))["id"]
    check("新建公司自动建默认帐套", sql(f"SELECT count(*) FROM \"AccountBook\" WHERE \"companyId\"='{MFG}' AND \"isDefault\" AND type='company'") == "1")
    check("公司行业已保存", sql(f"SELECT array_to_string(industries, ',') FROM \"Org\" WHERE id='{MFG}'") == "manufacturing")
    dept_body = {"code": "CTMFG-PRD", "nameZh": "生产部", "nameEn": "Production", "type": "dept", "industries": ["trade"], "parentId": MFG, "leaderId": orgs.get("CTMFG-PRD", {}).get("leaderId"), "sort": 1}
    if "CTMFG-PRD" in orgs:
        PRD = orgs["CTMFG-PRD"]["id"]
        ok(call("PUT", f"/iam/orgs/{PRD}", T["sysadmin"], dept_body))
    else:
        PRD = ok(call("POST", "/iam/orgs", T["sysadmin"], dept_body))["id"]
    check("部门不保存行业", sql(f"SELECT cardinality(industries) FROM \"Org\" WHERE id='{PRD}'") == "0")

    # ---------------- ② 多公司隔离 ----------------
    print("② 多公司:管理员看全部,个人只属于一家")
    uid, uname = new_user("a", ENG)
    # 在制造公司兼岗也不能进入制造公司(个人只属于主部门所属公司)
    pos_mfg = new_position("mfg", PRD, ["employee"])
    ok(call("PUT", f"/iam/positions/assign/{uid}", T["sysadmin"], {"primaryId": None, "otherIds": [], "others": [{"id": pos_mfg, "startDate": None, "endDate": None}]}))
    me = ok(call("GET", "/auth/me", T[uname]))
    check("个人只属于主部门所属公司,不能切换", me["company"]["id"] == HQ and [c["id"] for c in me["companies"]] == [HQ] and not me["canSwitchCompany"], (me["company"], me["companies"]))
    check("个人指定别家公司的请求头被忽略", ok(call("GET", "/auth/me", T[uname], company=MFG))["company"]["id"] == HQ)
    mid, mname = new_user("m", PRD)
    me_m = ok(call("GET", "/auth/me", T[mname]))
    check("制造公司员工只看到制造公司及其行业", me_m["company"]["id"] == MFG and me_m["company"]["industries"] == ["manufacturing"] and me_m["dept"]["id"] == PRD, me_m["company"])
    me_admin = ok(call("GET", "/auth/me", T["admin"]))
    check("管理员默认「全部公司」,可切换", me_admin["company"] is None and me_admin["canSwitchCompany"] and {HQ, MFG} <= {c["id"] for c in me_admin["companies"]}, me_admin["company"])

    lv = {"leaveType": "annual", "startDate": str(TODAY + timedelta(days=30)), "endDate": str(TODAY + timedelta(days=30)), "leaveDays": 1, "reason": "多公司测试"}
    doc_b = ok(create_doc(T[mname], "leave_request", lv))["id"]
    check("制造公司员工的单据挂在制造公司部门", sql(f"SELECT \"deptId\" FROM \"LeaveRequest\" WHERE id='{doc_b}'") == PRD)
    doc_a = ok(create_doc(T[uname], "leave_request", lv))["id"]
    st, _ = call("POST", "/biz/leave_request", T[mname], {**ok(call("GET", "/biz/leave_request/defaults", T[mname])), **lv, "deptId": ENG})
    check("个人不能把单据挂到别家公司的部门", st == 403, st)

    q = "/biz/leave_request?scope=all&pageSize=200"
    in_all = ids(ok(call("GET", q, T["admin"]))["items"])
    in_hq = ids(ok(call("GET", q, T["admin"], company=HQ))["items"])
    in_mfg = ids(ok(call("GET", q, T["admin"], company=MFG))["items"])
    check("管理员「全部公司」看到所有公司的单据", doc_a in in_all and doc_b in in_all)
    check("管理员切到某家只看该家", doc_a in in_hq and doc_b not in in_hq and doc_b in in_mfg and doc_a not in in_mfg)
    check("个人跨公司看不到别家单据(全公司范围的领导)", call("GET", f"/biz/leave_request/{doc_b}", T["zhoushi"])[0] in (403, 404) and doc_b not in ids(ok(call("GET", q, T["zhoushi"]))["items"]))

    books_all = ok(call("GET", "/finance/books", T["admin"]))
    books_hq = ok(call("GET", "/finance/books", T["admin"], company=HQ))
    books_mfg = ok(call("GET", "/finance/books", T["admin"], company=MFG))
    mfg_book = next((b for b in books_mfg if b["companyId"] == MFG), None)
    check("帐套:全部公司看全部,某家只看该家", mfg_book and any(b["companyId"] == MFG for b in books_all) and any(b["companyId"] == HQ for b in books_all)
          and all(b["companyId"] == MFG for b in books_mfg) and all(b["companyId"] != MFG for b in books_hq))
    period = TODAY.strftime("%Y-%m")
    st_x = call("GET", f"/finance/trial-balance?bookId={mfg_book['id']}&period={period}", T["admin"], company=HQ)[0]
    st_ok = call("GET", f"/finance/trial-balance?bookId={mfg_book['id']}&period={period}", T["admin"], company=MFG)[0]
    st_all = call("GET", f"/finance/trial-balance?bookId={mfg_book['id']}&period={period}", T["admin"])[0]
    check("切到别家时不能查本家帐套,全部公司可查", st_x == 404 and st_ok == 200 and st_all == 200, (st_x, st_ok, st_all))

    # ---------------- ③ 上锁功能与权限申请 ----------------
    print("③ 上锁功能与权限申请")
    cat = ok(call("GET", "/workbench/catalog", T[uname]))
    apps = [a for c in cat["categories"] for a in c["apps"]]
    locked = [a for a in apps if a.get("locked")]
    sensitive = ("system:", "payroll:", "hr:payroll", "hr:employee", "finance:voucher", "finance:settings", "finance:cashier", "data:center")
    check("全部应用列出未开通的功能", any(a["code"] == "sales_contract" for a in locked))
    check("敏感功能没权限时不显示", not any(a.get("perm", "").startswith(sensitive) for a in locked), [a["code"] for a in locked if a.get("perm", "").startswith(sensitive)])
    check("常用应用不含上锁功能", not set(cat["favorites"]) & {a["code"] for a in locked})
    launch = ok(call("GET", "/workflow/launch", T[uname]))
    names = {i["docType"] for g in launch for i in g["items"]}
    check("业务发起只列有权新建的单据", "perm_request" in names and "leave_request" in names and "sales_contract" not in names and "hr_onboard" not in names, sorted(names))

    pos_sc = new_position("sc", orgs["TRD"]["id"], ["dept_manager"])
    cands = ok(call("GET", "/iam/positions/for-perm?perm=trade:sc:view", T[uname]))
    check("按权限点查到可开通的岗位", pos_sc in {c["id"] for c in cands})

    base = {"appCode": "sales_contract", "appName": "销售合同", "positionId": pos_sc, "reason": "临时协助贸易部核对合同"}
    st, _ = create_doc(T[uname], "perm_request", {**base, "startDate": str(TODAY), "endDate": str(TODAY - timedelta(days=1))})
    pr_bad = sql(f"SELECT id FROM \"PermRequest\" WHERE \"ownerId\"='{uid}' ORDER BY \"createdAt\" DESC LIMIT 1")
    st2 = call("POST", f"/biz/perm_request/{pr_bad}/submit", T[uname], {"ccUserIds": []})[0] if pr_bad else 400
    check("截止日早于开始日不能提交", st >= 400 or st2 >= 400, (st, st2))
    pr = ok(create_doc(T[uname], "perm_request", {**base, "startDate": str(TODAY), "endDate": str(TODAY + timedelta(days=14))}))["id"]
    ok(call("POST", f"/biz/perm_request/{pr}/submit", T[uname], {"ccUserIds": []}))
    check("申请前没有该岗位的角色", "dept_manager" not in user_roles(uid))
    approvers = approve_all("perm_request", pr)
    check("审批经部门负责人与安全管理员", len(approvers) >= 2 and approvers[-1] == "secadmin", approvers)
    check("通过后自动兼岗并带出角色", "dept_manager:position" in user_roles(uid), user_roles(uid))
    check("兼岗截止日 = 申请截止日", sql(f"SELECT \"endDate\" FROM \"UserPosition\" WHERE \"userId\"='{uid}' AND \"positionId\"='{pos_sc}'") == str(TODAY + timedelta(days=14)))
    check("申请单记录授予时间", sql(f"SELECT \"grantedAt\" IS NOT NULL FROM \"PermRequest\" WHERE id='{pr}'") == "t")
    T[uname] = login(uname)
    check("获得权限后可查看销售合同", call("GET", "/biz/sales_contract?pageSize=1", T[uname])[0] == 200)

    # 到期卸任:把截止日改成昨天,触发到期执行
    sql(f"UPDATE \"UserPosition\" SET \"endDate\"='{TODAY - timedelta(days=1)}' WHERE \"userId\"='{uid}' AND \"positionId\"='{pos_sc}'")
    res = ok(call("POST", "/hr/apply-due", T["chenshisan"]))
    check("到期执行卸任过期兼岗", res.get("expiredHolds", 0) >= 1, res)
    check("过期兼岗的角色已收回", "dept_manager" not in user_roles(uid), user_roles(uid))
    check("过期兼岗已解除", sql(f"SELECT count(*) FROM \"UserPosition\" WHERE \"userId\"='{uid}' AND \"positionId\"='{pos_sc}'") == "0")

    # 未开始的兼岗不带出角色;截止日早于开始日拒绝
    ok(call("PUT", f"/iam/positions/assign/{uid}", T["sysadmin"], {"primaryId": None, "otherIds": [], "others": [
        {"id": pos_mfg, "startDate": None, "endDate": None},
        {"id": pos_sc, "startDate": str(TODAY + timedelta(days=3)), "endDate": str(TODAY + timedelta(days=10))},
    ]}))
    check("未到开始日的兼岗不带出角色", "dept_manager" not in user_roles(uid), user_roles(uid))
    st, _ = call("PUT", f"/iam/positions/assign/{uid}", T["sysadmin"], {"primaryId": None, "otherIds": [], "others": [
        {"id": pos_sc, "startDate": str(TODAY + timedelta(days=3)), "endDate": str(TODAY)},
    ]})
    check("兼岗截止日早于开始日被拒绝", st == 400, st)
finally:
    for uid in test_users:
        call("PUT", f"/iam/positions/assign/{uid}", T["sysadmin"], {"primaryId": None, "otherIds": []})
        call("PUT", f"/iam/users/{uid}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})
    for pid in reversed(test_positions):
        call("DELETE", f"/iam/positions/{pid}", T["sysadmin"])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
