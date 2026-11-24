#!/usr/bin/env python3
"""组织底座端到端测试(只用标准库):岗位 / 任职与岗位角色 / 审批处理人(岗位、直属上级、发起人)/ 审批代理 /
入职开户 / 调岗(当日生效与到期生效)/ 离职 / 通讯录 / 员工证件 / 印章台账 / 请假自动代理

用法:python3 scripts/org-test.py [API地址]
前提:已执行 pnpm db:seed(含 prisma/seed-org.ts),server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:测试部门 ORGT 复用;测试岗位、人员每次新建,结束时解除任职并停用测试人员、删除测试岗位;
临时改动的流程定义(办公用品申领、入职、调岗、离职、请假)在结束时恢复原样。
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today()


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


def login(u):
    return ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"]


T = {u: login(u) for u in ["admin", "sysadmin", "secadmin", "chenshisan", "zhangsan"]}
roles = {r["code"]: r for r in ok(call("GET", "/iam/roles", T["secadmin"]))}
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
HQ = orgs["HQ"]["id"]
test_users, test_positions, saved_flows = [], [], {}
vip_users = []  # 测试占用的 VIP 号,结束时释放


def ensure_org(code, leader=None):
    body = {"code": code, "nameZh": f"组织测试-{code}", "nameEn": f"Org test {code}", "type": "dept", "parentId": HQ, "leaderId": leader, "sort": 99}
    if code in orgs:
        ok(call("PUT", f"/iam/orgs/{orgs[code]['id']}", T["sysadmin"], body))
        return orgs[code]["id"]
    oid = ok(call("POST", "/iam/orgs", T["sysadmin"], body))["id"]
    orgs[code] = {"id": oid}
    return oid


def new_user(tag, dept, role_codes=("employee",)):
    r = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": f"组织测试{tag}", "nameEn": f"Org {tag}", "deptId": dept, "password": PWD}))
    uid, name = r["id"], r["username"]  # 账号由系统随机生成
    sql(f"UPDATE \"User\" SET \"mustChangePwd\"=false WHERE id='{uid}'")
    ok(call("PUT", f"/iam/users/{uid}/roles", T["secadmin"], {"roleIds": [roles[c]["id"] for c in role_codes]}))
    test_users.append(uid)
    T[name] = login(name)
    return uid, name


def new_position(tag, dept, reports_to=None, headcount=None, role_codes=None):
    body = {"code": f"OGT{TAG}-{tag}", "nameZh": f"测试岗{tag}", "nameEn": f"Test {tag}", "deptId": dept, "reportsToId": reports_to, "headcount": headcount, "isActive": True, "sort": 0}
    pid = ok(call("POST", "/iam/positions", T["sysadmin"], body))["id"]
    test_positions.append(pid)
    if role_codes:
        ok(call("PUT", f"/iam/positions/{pid}", T["secadmin"], {**body, "roleCodes": list(role_codes)}))
    return pid, body["code"]


def user_roles(uid):
    return sql(f"SELECT string_agg(r.code || ':' || ur.source, ',' ORDER BY r.code) FROM \"UserRole\" ur JOIN \"Role\" r ON r.id=ur.\"roleId\" WHERE ur.\"userId\"='{uid}'") or ""


def flow(doc_type, steps):
    """临时替换流程定义(首次替换时保存原定义,结束时恢复)"""
    defs = {d["docType"]: d for d in ok(call("GET", "/workflow/definitions", T["admin"]))}
    if doc_type not in saved_flows:
        saved_flows[doc_type] = defs[doc_type]["definition"]
    ok(call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": f"测试-{doc_type}", "nameEn": f"test {doc_type}", "enabled": True, "steps": steps}))


def step(key, a_type, value=None):
    a = {"type": a_type, "mode": "any"}
    if value:
        a["value"] = value
    return {"key": key, "nameZh": key, "nameEn": key, "assignee": a}


def pending_tasks(doc_type, doc_id):
    h = ok(call("GET", f"/workflow/history/{doc_type}/{doc_id}", T["admin"]))
    return [t for t in h["tasks"] if t["status"] == "pending"]


def approve_all(doc_type, doc_id, max_steps=6):
    """逐个以待办处理人身份通过(测试人员用其令牌,演示账号现登录)"""
    for _ in range(max_steps):
        tasks = pending_tasks(doc_type, doc_id)
        if not tasks:
            return
        for t in tasks:
            uname = sql(f"SELECT username FROM \"User\" WHERE id='{t['assignee']['id']}'")
            tok = T.get(uname) or T.setdefault(uname, login(uname))
            ok(call("POST", f"/workflow/tasks/{t['id']}/approve", tok, {"comment": "同意"}))


def create_doc(token, doc_type, fields):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", token))
    d.update(fields)
    return call("POST", f"/biz/{doc_type}", token, d)


def submit(token, doc_type, doc_id):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", token, {"ccUserIds": []})


try:
    D = ensure_org("ORGT")
    print("== a 岗位维护与权限分离")
    pB, codeB = new_position("B", D, headcount=1)
    pA, codeA = new_position("A", D, reports_to=pB)
    pC, codeC = new_position("C", D, headcount=1)
    body = {"code": f"OGT{TAG}-X", "nameZh": "越权", "nameEn": "x", "deptId": D, "isActive": True, "sort": 0, "roleCodes": ["finance"]}
    check("系统管理员不能给岗位配默认角色(三员分立)", call("POST", "/iam/positions", T["sysadmin"], body)[0] == 403)
    check("普通员工不能建岗位", call("POST", "/iam/positions", T["zhangsan"], {**body, "roleCodes": []})[0] == 403)
    cyc = {"code": codeB, "nameZh": "测试岗B", "nameEn": "Test B", "deptId": D, "reportsToId": pA, "isActive": True, "sort": 0}
    check("汇报关系不能成环", call("PUT", f"/iam/positions/{pB}", T["sysadmin"], cyc)[0] == 400)

    print("== b 任职与岗位角色同步")
    X, xn = new_user("x", D)
    Y, yn = new_user("y", D)
    Z, zn = new_user("z", D)
    W, wn = new_user("w", D)
    ok(call("PUT", f"/iam/positions/{pA}", T["secadmin"], {"code": codeA, "nameZh": "测试岗A", "nameEn": "Test A", "deptId": D, "reportsToId": pB, "isActive": True, "sort": 0, "roleCodes": ["cashier"]}))
    ok(call("PUT", f"/iam/positions/assign/{X}", T["sysadmin"], {"primaryId": pA, "otherIds": []}))
    ok(call("PUT", f"/iam/positions/assign/{Y}", T["sysadmin"], {"primaryId": pB, "otherIds": []}))
    ok(call("PUT", f"/iam/positions/assign/{Z}", T["sysadmin"], {"primaryId": pC, "otherIds": []}))
    check("任职后获得岗位角色(source=position)", "cashier:position" in user_roles(X), user_roles(X))
    check("手工角色保留", "employee:manual" in user_roles(X), user_roles(X))
    check("User.position 回写主岗名称", sql(f"SELECT position FROM \"User\" WHERE id='{X}'") == "测试岗A")
    ok(call("PUT", f"/iam/users/{X}/roles", T["secadmin"], {"roleIds": [roles["employee"]["id"], roles["finance"]["id"]]}))
    check("安全管理员改手工角色不影响岗位角色", "cashier:position" in user_roles(X) and "finance:manual" in user_roles(X), user_roles(X))
    ok(call("PUT", f"/iam/positions/{pA}", T["secadmin"], {"code": codeA, "nameZh": "测试岗A", "nameEn": "Test A", "deptId": D, "reportsToId": pB, "isActive": True, "sort": 0, "roleCodes": ["warehouse_keeper"]}))
    r = user_roles(X)
    check("岗位默认角色变更后任职人同步(旧岗位角色移除、新的加入)", "warehouse_keeper:position" in r and "cashier" not in r, r)
    lst = {p["id"]: p for p in ok(call("GET", f"/iam/positions?deptId={D}", T["zhangsan"]))}
    check("岗位列表含在编 / 空缺", lst[pB]["occupied"] == 1 and lst[pB]["vacancy"] == 0 and lst[pA]["vacancy"] is None)

    print("== c 审批处理人:岗位 / 直属上级 / 发起人本人")
    flow("supplies_request", [step("pos", "position", codeC), step("sup", "superior"), step("self", "initiator")])
    # 办公用品申领字段以 defaults 为准,补齐必填
    meta = ok(call("GET", "/biz/supplies_request/meta", T[xn]))
    fields = {"deptId": D}
    for f in meta["fields"]:
        if f.get("required"):
            fields[f["key"]] = {"number": 1, "money": 1, "date": TODAY.isoformat(), "select": (f.get("options") or [{"value": ""}])[0]["value"]}.get(f["type"], f"测试{TAG}")
    meta_lines = meta.get("lineColumns") or []
    if meta_lines:
        line = {}
        for c in meta_lines:
            if c.get("required") or c["key"] in ("qty", "price"):
                line[c["key"]] = {"number": 1, "money": 1, "date": TODAY.isoformat(), "select": (c.get("options") or [{"value": ""}])[0]["value"]}.get(c["type"], "测试")
        fields["lines"] = [line]
    doc = ok(create_doc(T[xn], "supplies_request", fields))["id"]
    ok(submit(T[xn], "supplies_request", doc))
    t = pending_tasks("supplies_request", doc)
    check("岗位节点 → 岗位任职人", [x["assignee"]["id"] for x in t] == [Z], t)
    ok(call("POST", f"/workflow/tasks/{t[0]['id']}/approve", T[zn], {"comment": "ok"}))
    t = pending_tasks("supplies_request", doc)
    check("直属上级节点 → 主岗汇报岗位任职人", [x["assignee"]["id"] for x in t] == [Y], t)
    ok(call("POST", f"/workflow/tasks/{t[0]['id']}/approve", T[yn], {"comment": "ok"}))
    t = pending_tasks("supplies_request", doc)
    check("发起人节点 → 发起人本人", [x["assignee"]["id"] for x in t] == [X], t)
    ok(call("POST", f"/workflow/tasks/{t[0]['id']}/approve", T[xn], {"comment": "已办"}))
    check("三节点走完单据完成", ok(call("GET", f"/biz/supplies_request/{doc}", T[xn]))["status"] == "approved")

    print("== d 审批代理")
    now = datetime.now(timezone.utc)
    dl = ok(call("POST", "/workflow/delegations", T[zn], {"toUserId": W, "startAt": (now - timedelta(hours=1)).isoformat(), "endAt": (now + timedelta(days=1)).isoformat(), "reason": "出差"}))
    check("不能代理给自己", call("POST", "/workflow/delegations", T[zn], {"toUserId": Z, "startAt": now.isoformat(), "endAt": (now + timedelta(days=1)).isoformat()})[0] == 400)
    check("普通员工不能替别人设代理", call("POST", "/workflow/delegations", T[zn], {"fromUserId": Y, "toUserId": W, "startAt": now.isoformat(), "endAt": (now + timedelta(days=1)).isoformat()})[0] == 403)
    doc2 = ok(create_doc(T[xn], "supplies_request", fields))["id"]
    ok(submit(T[xn], "supplies_request", doc2))
    t = pending_tasks("supplies_request", doc2)
    check("代理生效:待办直接给代理人", [x["assignee"]["id"] for x in t] == [W], t)
    check("待办记录原处理人", sql(f"SELECT \"delegatedFromId\" FROM \"WfTask\" WHERE id='{t[0]['id']}'") == Z)
    mine = ok(call("GET", "/workflow/delegations", T[wn]))
    check("代理人能看到委托给自己的代理", any(x["id"] == dl["id"] and x["effective"] for x in mine))
    ok(call("DELETE", f"/workflow/delegations/{dl['id']}", T[zn]))
    ok(call("POST", f"/biz/supplies_request/{doc2}/withdraw", T[xn]))
    doc3 = ok(create_doc(T[xn], "supplies_request", fields))["id"]
    ok(submit(T[xn], "supplies_request", doc3))
    check("取消代理后恢复给本人", [x["assignee"]["id"] for x in pending_tasks("supplies_request", doc3)] == [Z])
    ok(call("POST", f"/biz/supplies_request/{doc3}/withdraw", T[xn]))
    # 代理给发起人本人不生效(避免自己审自己)
    dl2 = ok(call("POST", "/workflow/delegations", T[zn], {"toUserId": X, "startAt": (now - timedelta(hours=1)).isoformat(), "endAt": (now + timedelta(days=1)).isoformat()}))
    doc4 = ok(create_doc(T[xn], "supplies_request", fields))["id"]
    ok(submit(T[xn], "supplies_request", doc4))
    check("代理人恰是发起人时不代理", [x["assignee"]["id"] for x in pending_tasks("supplies_request", doc4)] == [Z])
    ok(call("POST", f"/biz/supplies_request/{doc4}/withdraw", T[xn]))
    ok(call("DELETE", f"/workflow/delegations/{dl2['id']}", T[zn]))

    print("== e 入职:开户 / 任职 / 员工档案 / 编制校验")
    flow("hr_onboard", [step("hr", "user", sql("SELECT id FROM \"User\" WHERE username='admin'"))])
    pD, codeD = new_position("D", D, role_codes=["trade_staff"])
    hr = T["chenshisan"]
    ob_fields = {"nameZh": f"新员工{TAG}", "nameEn": f"New {TAG}", "nationality": "local", "employmentType": "local",
                 "targetDeptId": D, "positionId": pC, "hireDate": TODAY.isoformat(), "phone": "+234800000000"}
    st, res = create_doc(hr, "hr_onboard", ob_fields)
    ob_full = ok((st, res))["id"]
    r = submit(hr, "hr_onboard", ob_full)
    check("编制已满的岗位提交被拦截", r[0] == 400 and "编制已满" in r[1].get("message", ""), r)
    ok(call("DELETE", f"/biz/hr_onboard/{ob_full}", hr))
    ob = ok(create_doc(hr, "hr_onboard", {**ob_fields, "positionId": pD}))["id"]
    wrong = ok(create_doc(hr, "hr_onboard", {**ob_fields, "username": "zhangsan", "positionId": pD}))["id"]
    r = submit(hr, "hr_onboard", wrong)
    check("非 VIP 号段的自定义账号被拦截", r[0] == 400 and "VIP" in r[1].get("message", ""), r)
    ok(call("DELETE", f"/biz/hr_onboard/{wrong}", hr))
    # 先占用一个 VIP 空闲号,再用它办入职
    vip = ok(call("GET", "/iam/users/vip-codes", T["sysadmin"]))["free"][0]
    vu = ok(call("POST", "/iam/users", T["sysadmin"], {"username": vip, "nameZh": f"组织测试VIP{TAG}", "nameEn": f"Org VIP {TAG}", "deptId": D, "password": PWD}))
    test_users.append(vu["id"])
    vip_users.append((vu["id"], vip))
    wrong = ok(create_doc(hr, "hr_onboard", {**ob_fields, "username": vip, "positionId": pD}))["id"]
    r = submit(hr, "hr_onboard", wrong)
    check("登录账号已被占用时拦截", r[0] == 400 and "已被占用" in r[1].get("message", ""), r)
    ok(call("DELETE", f"/biz/hr_onboard/{wrong}", hr))
    otherdept = ok(create_doc(hr, "hr_onboard", {**ob_fields, "targetDeptId": orgs["FIN"]["id"], "positionId": pD}))["id"]
    r = submit(hr, "hr_onboard", otherdept)
    check("岗位不属于入职部门时拦截", r[0] == 400 and "不属于" in r[1].get("message", ""), r)
    ok(call("DELETE", f"/biz/hr_onboard/{otherdept}", hr))
    ok(submit(hr, "hr_onboard", ob))
    approve_all("hr_onboard", ob)
    obd = ok(call("GET", f"/biz/hr_onboard/{ob}", hr))
    N = obd.get("createdUserId")
    test_users.append(N)
    newname = sql(f"SELECT username FROM \"User\" WHERE id='{N}'") if N else ""
    check("审批通过后开通账号(账号自动生成 7 位数字)", bool(N) and re.fullmatch(r"\d{7}", newname) is not None, newname)
    check("新账号首次登录须改密", sql(f"SELECT \"mustChangePwd\" FROM \"User\" WHERE id='{N}'") == "t")
    check("新账号任职到岗位(主岗)", sql(f"SELECT \"isPrimary\" FROM \"UserPosition\" WHERE \"userId\"='{N}' AND \"positionId\"='{pD}'") == "t")
    check("岗位角色带出", "trade_staff:position" in user_roles(N), user_roles(N))
    check("建员工档案(当地员工按 NG PAYE)", sql(f"SELECT \"taxScheme\" FROM \"EmployeeProfile\" WHERE \"userId\"='{N}'") == "NG_PAYE")
    check("入职单回写已开通账号", obd["createdUserId"] == N)
    check("入职单 username 字段回写生成的账号", obd.get("username") == newname, obd.get("username"))
    sql(f"UPDATE \"User\" SET \"mustChangePwd\"=false, \"passwordHash\"=(SELECT \"passwordHash\" FROM \"User\" WHERE username='zhangsan') WHERE id='{N}'")
    T[newname] = login(newname)

    print("== f 调岗:当日生效 / 到期生效 / 待办移交")
    flow("hr_transfer", [step("hr", "user", sql("SELECT id FROM \"User\" WHERE username='admin'"))])
    pE, codeE = new_position("E", orgs["TRD"]["id"], role_codes=["warehouse_keeper"])
    tr = ok(create_doc(hr, "hr_transfer", {"employeeId": N, "toDeptId": orgs["TRD"]["id"], "toPositionId": pE, "effectiveDate": TODAY.isoformat(), "reason": "业务调整"}))["id"]
    trd = ok(call("GET", f"/biz/hr_transfer/{tr}", hr))
    check("调岗单自动带出原部门 / 原岗位", trd["fromDeptId"] == D and trd["fromPositionId"] == pD, trd)
    ok(submit(hr, "hr_transfer", tr))
    approve_all("hr_transfer", tr)
    check("当日生效:部门已切换", sql(f"SELECT \"deptId\" FROM \"User\" WHERE id='{N}'") == orgs["TRD"]["id"])
    check("当日生效:原岗解除、新岗为主岗", sql(f"SELECT string_agg(\"positionId\" || ':' || \"isPrimary\", ',') FROM \"UserPosition\" WHERE \"userId\"='{N}'") == f"{pE}:true")
    r = user_roles(N)
    check("岗位角色随调岗切换", "warehouse_keeper:position" in r and "trade_staff" not in r, r)
    check("调岗单记录生效时间", ok(call("GET", f"/biz/hr_transfer/{tr}", hr)).get("appliedAt") is not None)
    # 到期生效:明天生效 → 审批后不变;改成今天后手动触发到期执行
    tr2 = ok(create_doc(hr, "hr_transfer", {"employeeId": N, "toDeptId": D, "toPositionId": pD, "effectiveDate": (TODAY + timedelta(days=1)).isoformat(), "handoverId": X, "reason": "回调"}))["id"]
    ok(submit(hr, "hr_transfer", tr2))
    approve_all("hr_transfer", tr2)
    check("未到生效日:审批通过后暂不调动", sql(f"SELECT \"deptId\" FROM \"User\" WHERE id='{N}'") == orgs["TRD"]["id"])
    # 给 N 造一条待办,验证生效时移交
    flow("supplies_request", [step("pos", "position", codeE)])
    doc5 = ok(create_doc(T[xn], "supplies_request", fields))["id"]
    ok(submit(T[xn], "supplies_request", doc5))
    check("造待办:岗位节点给了 N", [x["assignee"]["id"] for x in pending_tasks("supplies_request", doc5)] == [N])
    sql(f"UPDATE \"HrTransfer\" SET \"effectiveDate\"='{TODAY.isoformat()}' WHERE id='{tr2}'")
    res = ok(call("POST", "/hr/apply-due", hr))
    check("到期执行:调动生效", res["transfers"] >= 1 and sql(f"SELECT \"deptId\" FROM \"User\" WHERE id='{N}'") == D, res)
    check("到期执行:原待办移交交接人", [x["assignee"]["id"] for x in pending_tasks("supplies_request", doc5)] == [X])
    ok(call("POST", f"/biz/supplies_request/{doc5}/withdraw", T[xn]))
    check("普通员工不能触发到期执行", call("POST", "/hr/apply-due", T["zhangsan"])[0] == 403)

    print("== g 离职:停用 / 解除任职 / 令牌失效")
    flow("hr_resign", [step("hr", "user", sql("SELECT id FROM \"User\" WHERE username='admin'"))])
    rs = ok(create_doc(hr, "hr_resign", {"employeeId": N, "resignType": "voluntary", "lastDay": (TODAY - timedelta(days=1)).isoformat(), "handoverId": X, "reason": "个人原因"}))["id"]
    check("离职单带出未清借款(无借款为 0)", float(ok(call("GET", f"/biz/hr_resign/{rs}", hr))["outstandingLoan"]) == 0)
    self_ho = ok(create_doc(hr, "hr_resign", {"employeeId": N, "resignType": "voluntary", "lastDay": TODAY.isoformat(), "handoverId": N, "reason": "x"}))["id"]
    check("交接人不能是本人", submit(hr, "hr_resign", self_ho)[0] == 400)
    ok(call("DELETE", f"/biz/hr_resign/{self_ho}", hr))
    ok(submit(hr, "hr_resign", rs))
    approve_all("hr_resign", rs)
    check("最后工作日已过:账号停用", sql(f"SELECT \"isActive\" FROM \"User\" WHERE id='{N}'") == "f")
    check("解除全部任职、岗位角色移除", sql(f"SELECT count(*) FROM \"UserPosition\" WHERE \"userId\"='{N}'") == "0" and "position" not in user_roles(N))
    check("员工档案标记离职", sql(f"SELECT \"isActive\" FROM \"EmployeeProfile\" WHERE \"userId\"='{N}'") == "f")
    check("原令牌立即失效", call("GET", "/auth/me", T[newname])[0] == 401)

    print("== h 通讯录 / 员工证件 / 印章台账")
    dirv = ok(call("GET", f"/iam/directory?keyword={xn}", T["zhangsan"]))
    xu = next((u for u in dirv["users"] if u["id"] == X), None)
    check("通讯录按关键字找到人员并带岗位", xu is not None and xu["positions"][0]["id"] == pA, xu)
    check("通讯录不含银行账户等敏感字段", xu is not None and "bankAccount" not in xu and "passwordHash" not in xu)
    check("通讯录不含停用人员", all(u["id"] != N for u in ok(call("GET", f"/iam/directory?keyword={newname}", T["zhangsan"]))["users"]))
    ed = ok(call("POST", "/hr/employee-documents", hr, {"userId": X, "kind": "work_permit", "docNo": f"WP{TAG}", "country": "Nigeria", "issuedAt": (TODAY - timedelta(days=300)).isoformat(), "expiresAt": (TODAY + timedelta(days=20)).isoformat()}))
    check("证件签发晚于到期被拦截", call("POST", "/hr/employee-documents", hr, {"userId": X, "kind": "visa", "docNo": "V1", "issuedAt": TODAY.isoformat(), "expiresAt": (TODAY - timedelta(days=1)).isoformat()})[0] == 400)
    mine = ok(call("GET", "/hr/employee-documents", T[xn]))
    check("本人只看到自己的证件", len(mine) == 1 and mine[0]["id"] == ed["id"] and mine[0]["daysLeft"] == 20, mine)
    check("他人看不到别人的证件", all(d["userId"] == Y for d in ok(call("GET", f"/hr/employee-documents?userId={X}", T[yn]))))
    check("普通员工不能维护证件", call("POST", "/hr/employee-documents", T[xn], {"userId": X, "kind": "passport", "docNo": "P1"})[0] == 403)
    soon = ok(call("GET", "/hr/employee-documents?expiringDays=30", hr))
    check("人事按 30 天内到期筛选", any(d["id"] == ed["id"] for d in soon))
    check("证件扫描件:本人可挂附件(可见即可上传)", call("GET", f"/attachments?docType=employee_document&docId={ed['id']}", T[xn])[0] == 200)
    check("证件扫描件:他人不可见", call("GET", f"/attachments?docType=employee_document&docId={ed['id']}", T[yn])[0] == 403)
    ok(call("DELETE", f"/hr/employee-documents/{ed['id']}", hr))
    seals = ok(call("GET", "/office/seals", T["zhangsan"]))
    cs = next((s for s in seals if s["code"] == "SEAL-CONTRACT"), None)
    check("印章台账带保管人(按保管岗位)", cs is not None and any(k["nameZh"] == "陈十三" for k in cs["keepers"]), cs)
    check("普通员工不能维护印章", call("POST", "/office/seals", T["zhangsan"], {"code": "S-X", "nameZh": "x", "nameEn": "x", "kind": "company", "isActive": True})[0] == 403)

    print("== i 请假审批通过自动生成代理")
    flow("leave_request", [step("hr", "user", sql("SELECT id FROM \"User\" WHERE username='admin'"))])
    lv = ok(create_doc(T[xn], "leave_request", {"deptId": D, "leaveType": (ok(call("GET", "/biz/leave_request/meta", T[xn]))["fields"][0]["options"][0]["value"]),
                                               "startDate": TODAY.isoformat(), "endDate": (TODAY + timedelta(days=2)).isoformat(), "leaveDays": 3, "handoverId": Y, "reason": "探亲"}))["id"]
    ok(submit(T[xn], "leave_request", lv))
    approve_all("leave_request", lv)
    dls = [x for x in ok(call("GET", "/workflow/delegations", T[xn])) if x.get("sourceId") == lv]
    # 请假起止精确到时间:只填日期时从开始当天 09:00 到结束当天 18:00,代理时段与请假时段一致(不再按整天零点生效)
    lvd = ok(call("GET", f"/biz/leave_request/{lv}", T[xn]))
    check("请假通过后生成 申请人→交接人 的代理,时段与请假起止一致", len(dls) == 1 and dls[0]["toUserId"] == Y
          and dls[0]["startAt"][:16] == str(lvd["startDate"])[:16] and dls[0]["endAt"][:16] == str(lvd["endDate"])[:16], (dls, lvd.get("startDate"), lvd.get("endDate")))
    for x in dls:
        ok(call("DELETE", f"/workflow/delegations/{x['id']}", T[xn]))

finally:
    for doc_type, d in saved_flows.items():
        if d:
            call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": d["nameZh"], "nameEn": d["nameEn"], "enabled": d["enabled"], "steps": d["steps"]})
    for uid in test_users:
        if uid:
            call("PUT", f"/iam/positions/assign/{uid}", T["sysadmin"], {"primaryId": None, "otherIds": []})
            call("PUT", f"/iam/users/{uid}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})
    # 测试占用的 VIP 号还回号段(账号改成占位名,用户本身保留)
    for vid, vcode in vip_users:
        sql(f"UPDATE \"User\" SET username = 'vip-test-{vcode}-{TAG}' WHERE id = '{vid}'")
    # 先删下级岗位(汇报关系引用上级,倒序删)
    for pid in reversed(test_positions):
        call("DELETE", f"/iam/positions/{pid}", T["sysadmin"])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
