#!/usr/bin/env python3
"""兼职部门端到端测试(只用标准库):兼职关联 / 数据权限 / 单据部门校验 / 知识库可见 / 负责人停用上溯 / 报销公司口径

用法:python3 scripts/parttime-dept-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机(用 docker exec psql 取消测试用户的强制改密)。
可重复运行:每次新建测试用户 / 复用测试部门(PTT-*)与测试角色;结束时删除兼职关联、停用测试用户、撤回或删除测试单据、删除测试知识库文档与测试角色。
覆盖:a 兼职后按部门筛选可见且标记 isPartTime;b dept 数据权限看到兼职部门单据,取消后看不到;c 单据部门校验(本人部门放行 / 无关部门 403 / all 权限放行);
      d 调岗后编辑历史单据(部门未变)不受限;e 知识库按部门可见与搜索;f 部门负责人停用后审批上溯;g 报销 defaults 公司口径(深层部门);h 兼职部门参数校验。
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-7:]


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


T = {u: login(u) for u in ["admin", "sysadmin", "secadmin", "lisi"]}
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
HQ, ENG, TRD, FIN, OFF = (orgs[c]["id"] for c in ["HQ", "ENG", "TRD", "FIN", "OFF"])
# 国际贸易部属于贸易公司(TRDCO);没有贸易公司的旧库仍归 HQ
TRDCO = orgs["TRDCO"]["id"] if "TRDCO" in orgs else HQ
LISI = next(u["id"] for u in ok(call("GET", "/masterdata/users", T["admin"])) if u["username"] == "lisi")

ROLE_CODE = "pt-dept-test"
PERMS = ["oa:seal:view", "oa:seal:create", "expense:claim:view", "expense:claim:create", "kb:view"]
test_users, docs, kb_ids, role_id = [], [], [], None


def ensure_org(code, parent, leader=None):
    """复用测试部门(有单据引用不能删,所以不随测试清理);每次重置负责人"""
    body = {"code": code, "nameZh": f"兼职测试-{code}", "nameEn": f"PT test {code}", "type": "dept", "parentId": parent, "leaderId": leader, "sort": 99}
    if code in orgs:
        ok(call("PUT", f"/iam/orgs/{orgs[code]['id']}", T["sysadmin"], body))
        return orgs[code]["id"]
    return ok(call("POST", "/iam/orgs", T["sysadmin"], body))["id"]


def new_user(tag, dept, part=None):
    r = ok(call("POST", "/iam/users", T["sysadmin"], {
        "nameZh": f"兼职测试{tag}", "nameEn": f"PT {tag}", "deptId": dept, "password": PWD, "partTimeDeptIds": part or [],
    }))
    uid, name = r["id"], r["username"]  # 账号由系统随机生成
    sql(f"UPDATE \"User\" SET \"mustChangePwd\"=false WHERE id='{uid}'")
    ok(call("PUT", f"/iam/users/{uid}/roles", T["secadmin"], {"roleIds": [role_id]}))
    test_users.append(uid)
    T[name] = login(name)
    return uid, name


def seal_body(token, dept, tag):
    d = ok(call("GET", "/biz/seal_request/defaults", token))
    d.update({"deptId": dept, "sealType": "company", "docName": f"pt-dept-{tag}-{TAG}", "copies": 1, "purpose": "兼职部门测试"})
    return d


def create_seal(token, dept, tag):
    return call("POST", "/biz/seal_request", token, seal_body(token, dept, tag))


def seal_status(token, doc_id):
    return call("GET", f"/biz/seal_request/{doc_id}", token)[0]


def first_assignee(token, doc_id):
    h = ok(call("GET", f"/workflow/history/seal_request/{doc_id}", token))
    return h["tasks"][0]["assignee"]["id"]


try:
    # 测试角色:dept 数据范围,可建用印单 / 报销单,可看知识库
    roles = {r["code"]: r for r in ok(call("GET", "/iam/roles", T["secadmin"]))}
    rbody = {"code": ROLE_CODE, "nameZh": "兼职测试角色", "nameEn": "PT test role", "permissions": PERMS, "dataScope": "dept", "dataScopes": {}, "customDeptIds": [], "fieldPerms": {}, "sort": 99}
    if ROLE_CODE in roles:
        role_id = roles[ROLE_CODE]["id"]
        ok(call("PUT", f"/iam/roles/{role_id}", T["secadmin"], rbody))
    else:
        role_id = ok(call("POST", "/iam/roles", T["secadmin"], rbody))["id"]

    X, xn = new_user("x", OFF)      # 主部门 OFF,后面加兼职 TRD
    Y, yn = new_user("y", TRD)      # TRD 的人
    TX, TY = T[xn], T[yn]

    print("== a/b/e 基线:X 非兼职时看不到 TRD 的单据与知识库")
    trd_doc = ok(create_seal(TY, TRD, "trd"))["id"]
    docs.append((TY, trd_doc))
    check("基线:X(dept 范围,主部门 OFF)看不到 TRD 单据", seal_status(TX, trd_doc) == 403)
    kb = ok(call("POST", "/kb/docs", T["admin"], {
        "title": f"PT兼职知识库{TAG}", "category": "policy", "content": f"兼职部门测试专用内容 ptkb{TAG}", "visibility": "depts", "visibleDepts": [TRD],
    }))["id"]
    kb_ids.append(kb)
    check("基线:X 看不到仅 TRD 可见的知识库文档", call("GET", f"/kb/docs/{kb}", TX)[0] == 404)
    sr = ok(call("GET", f"/search?q=PT%E5%85%BC%E8%81%8C%E7%9F%A5%E8%AF%86%E5%BA%93{TAG}&scope=kb", TX))
    check("基线:X 搜索不到该知识库文档", not any(k["id"] == kb for k in sr["kb"]))

    print("== a 管理员给 X 加兼职部门 TRD")
    ok(call("PUT", f"/iam/users/{X}", T["sysadmin"], {
        "nameZh": "兼职测试x", "nameEn": "PT x", "deptId": OFF, "locale": "zh-CN", "partTimeDeptIds": [TRD],
    }))
    # 各测试脚本累积了大量测试账号(只停用不删),按账号关键字查,避免被分页挤出第一页
    users_in = lambda dept, name: ok(call("GET", f"/iam/users?deptId={dept}&keyword={name}&pageSize=50", T["sysadmin"]))["items"]
    items = users_in(TRD, xn) + users_in(TRD, yn)
    ix = next((i for i in items if i["id"] == X), None)
    iy = next((i for i in items if i["id"] == Y), None)
    check("TRD 筛选能查到 X 且 isPartTime", bool(ix) and ix["isPartTime"] is True, items)
    check("TRD 筛选里主部门成员 Y 不标兼职", bool(iy) and iy["isPartTime"] is False)
    check("用户列表返回兼职部门名称", bool(ix) and [d["id"] for d in ix["partTimeDepts"]] == [TRD] and ix["partTimeDepts"][0]["nameZh"])
    ok(call("GET", "/iam/users?pageSize=5", T["sysadmin"]))
    items = users_in(OFF, xn)
    check("OFF 筛选能查到 X 且不标兼职", any(i["id"] == X and i["isPartTime"] is False for i in items))

    print("== b X 兼职后可看到 TRD 单据")
    check("兼职后 X 能打开 TRD 单据", seal_status(TX, trd_doc) == 200)

    print("== e 知识库")
    check("兼职后 X 能打开 TRD 知识库文档", call("GET", f"/kb/docs/{kb}", TX)[0] == 200)
    sr = ok(call("GET", f"/search?q=PT%E5%85%BC%E8%81%8C%E7%9F%A5%E8%AF%86%E5%BA%93{TAG}&scope=kb", TX))
    check("兼职后 X 能检索到该文档", any(k["id"] == kb for k in sr["kb"]), sr["kb"])
    lst = ok(call("GET", f"/kb/docs?keyword=PT%E5%85%BC%E8%81%8C%E7%9F%A5%E8%AF%86%E5%BA%93{TAG}&pageSize=50", TX))
    check("兼职后 X 的知识库列表含该文档", any(d["id"] == kb for d in lst["items"]))

    print("== c 单据部门校验")
    check("defaults 默认部门仍是主部门,并带 myDeptIds(主在前)", (lambda d: d["deptId"] == OFF and d["myDeptIds"] == [OFF, TRD])(ok(call("GET", "/biz/seal_request/defaults", TX))))
    r = create_seal(TX, TRD, "x-trd")
    check("X 以兼职部门 TRD 建单成功", r[0] in (200, 201), r)
    if r[0] in (200, 201):
        docs.append((TX, r[1]["data"]["id"]))
    r = create_seal(TX, OFF, "x-off")
    check("X 以主部门 OFF 建单成功", r[0] in (200, 201), r)
    if r[0] in (200, 201):
        docs.append((TX, r[1]["data"]["id"]))
    r = create_seal(TX, FIN, "x-fin")
    check("X 以 FIN 建单 → 403 doc.deptNotAllowed", r[0] == 403 and "兼职部门" in r[1].get("message", ""), r)
    r = create_seal(T["admin"], FIN, "adm-fin")
    check("all 权限的管理员以任意部门(FIN)建单成功", r[0] in (200, 201), r)
    if r[0] in (200, 201):
        docs.append((T["admin"], r[1]["data"]["id"]))
    # 更新时改成无权部门
    xdoc = next(it[1] for it in docs if it[0] == TX and len(it) == 2)
    body = seal_body(TX, FIN, "x-upd")
    check("X 把自己的草稿改成 FIN 部门 → 403", call("PUT", f"/biz/seal_request/{xdoc}", TX, body)[0] == 403)
    check("X 把草稿改成兼职部门 TRD → 成功", call("PUT", f"/biz/seal_request/{xdoc}", TX, seal_body(TX, TRD, "x-upd2"))[0] in (200, 201))
    # 报销单
    d = ok(call("GET", "/expense/claims/defaults", TX))
    acct = next(a["code"] for a in ok(call("GET", "/masterdata/expense-accounts", TX)) if a["isLeaf"] and not a["auxProject"])
    claim = lambda dept: {"docDate": d["docDate"], "deptId": dept, "claimantId": d["claimantId"], "attachmentCount": 0, "reason": "兼职测试", "lines": [{"accountCode": acct, "currency": "CNY", "amount": 10, "description": "pt"}]}
    r = call("POST", "/expense/claims", TX, claim(FIN))
    check("报销:X 以 FIN 建单 → 403", r[0] == 403, r)
    r = call("POST", "/expense/claims", TX, claim(TRD))
    check("报销:X 以兼职部门 TRD 建单成功", r[0] in (200, 201), r)
    if r[0] in (200, 201):
        cid = r[1]["data"]["id"]
        docs.append((TX, cid, "expense"))
        check("报销:更新为无权部门 FIN → 403", call("PUT", f"/expense/claims/{cid}", TX, claim(FIN))[0] == 403)
        check("报销:公司取部门所属公司(TRD → 贸易公司)", ok(call("GET", f"/expense/claims/{cid}", TX))["companyId"] == TRDCO)

    print("== d 调岗后编辑历史单据")
    ok(call("PUT", f"/iam/users/{Y}", T["sysadmin"], {"nameZh": "兼职测试y", "nameEn": "PT y", "deptId": FIN, "locale": "zh-CN"}))
    ydoc_body = seal_body(TY, TRD, "y-edit")
    check("Y 调岗到 FIN 后编辑 TRD 草稿(部门未变)不报错", call("PUT", f"/biz/seal_request/{trd_doc}", TY, ydoc_body)[0] in (200, 201))
    ydoc_body["deptId"] = ENG
    check("Y 把部门改成无权的 ENG → 403", call("PUT", f"/biz/seal_request/{trd_doc}", TY, ydoc_body)[0] == 403)

    print("== b/e 取消兼职后")
    ok(call("PUT", f"/iam/users/{X}", T["sysadmin"], {"nameZh": "兼职测试x", "nameEn": "PT x", "deptId": OFF, "locale": "zh-CN", "partTimeDeptIds": []}))
    check("取消兼职后 X 看不到 TRD 单据", seal_status(TX, trd_doc) == 403)
    check("取消兼职后 X 打不开知识库文档", call("GET", f"/kb/docs/{kb}", TX)[0] == 404)
    sr = ok(call("GET", f"/search?q=PT%E5%85%BC%E8%81%8C%E7%9F%A5%E8%AF%86%E5%BA%93{TAG}&scope=kb", TX))
    check("取消兼职后 X 检索不到", not any(k["id"] == kb for k in sr["kb"]))
    items = ok(call("GET", f"/iam/users?deptId={TRD}&keyword={xn}&pageSize=50", T["sysadmin"]))["items"]
    check("取消兼职后 TRD 筛选不再列出 X", not any(i["id"] == X for i in items))
    r = create_seal(TX, TRD, "x-trd2")
    check("取消兼职后 X 以 TRD 建单 → 403", r[0] == 403, r)

    print("== f 部门负责人停用后审批上溯")
    TP = ensure_org("PTT-P", ENG)           # 上级:无负责人
    L, ln = new_user("l", OFF)
    TC = ensure_org("PTT-C", TP, L)         # 子部门:负责人 L
    TD = ensure_org("PTT-D", TC)            # 更深一层(g 用)
    M, mn = new_user("m", TC)
    r = create_seal(T[mn], TC, "m1")
    check("M 建单成功", r[0] in (200, 201), r)
    d1 = r[1]["data"]["id"]
    docs.append((T[mn], d1))
    ok(call("POST", f"/biz/seal_request/{d1}/submit", T[mn], {}))
    check("负责人在职:审批落到 L", first_assignee(T[mn], d1) == L)
    r = call("PUT", f"/iam/users/{L}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})
    check("停用负责人返回 leaderOf 含该部门名", r[0] in (200, 201) and "兼职测试-PTT-C" in r[1]["data"]["leaderOf"], r)
    r = create_seal(T[mn], TC, "m2")
    d2 = r[1]["data"]["id"]
    docs.append((T[mn], d2))
    ok(call("POST", f"/biz/seal_request/{d2}/submit", T[mn], {}))
    check("负责人停用:审批上溯到上级部门负责人(lisi)", first_assignee(T[mn], d2) == LISI)

    print("== g 报销 defaults 公司口径(深层部门)")
    G, gn = new_user("g", TD)
    dg = ok(call("GET", "/expense/claims/defaults", T[gn]))
    byid = {o["id"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
    cur = byid[TD]
    while cur["type"] != "company":
        cur = byid[cur["parentId"]]
    check("深层部门 defaults.companyId 与 companyOf 一致", dg["companyId"] == cur["id"] == HQ, dg)
    check("defaults 带 myDeptIds", dg["myDeptIds"] == [TD])

    print("== h 兼职部门参数校验")
    base = {"nameZh": "兼职测试h", "nameEn": "PT h", "deptId": OFF, "locale": "zh-CN"}
    r = call("POST", "/iam/users", T["sysadmin"], {**base, "partTimeDeptIds": [OFF]})
    check("创建:兼职部门含主部门 → 400", r[0] == 400, r)
    r = call("POST", "/iam/users", T["sysadmin"], {**base, "partTimeDeptIds": ["no-such-dept"]})
    check("创建:不存在的部门 → 400", r[0] == 400, r)
    r = call("PUT", f"/iam/users/{X}", T["sysadmin"], {**base, "partTimeDeptIds": [OFF]})
    check("编辑:兼职部门含主部门 → 400", r[0] == 400, r)
    r = call("PUT", f"/iam/users/{X}", T["sysadmin"], {**base, "partTimeDeptIds": ["no-such-dept"]})
    check("编辑:不存在的部门 → 400", r[0] == 400, r)
    r = call("PUT", f"/iam/users/{X}", T["sysadmin"], {**base, "partTimeDeptIds": [TRD, FIN, ENG, HQ, TC, TD, TP, "a", "b", "c", "d"]})
    check("编辑:超过 10 个 → 400", r[0] == 400, r)
    check("校验失败不改动现有兼职", ok(call("GET", f"/iam/users?keyword={xn}", T["sysadmin"]))["items"][0]["partTimeDepts"] == [])
    # 部门删除:有兼职人员时提示
    TE = ensure_org("PTT-E", TP)            # 无子部门、无主部门人员,只有兼职人员
    ok(call("PUT", f"/iam/users/{X}", T["sysadmin"], {**base, "partTimeDeptIds": [TE]}))
    r = call("DELETE", f"/iam/orgs/{TE}", T["sysadmin"])
    check("有兼职人员的部门不能删除并提示兼职", r[0] == 400 and "兼职" in r[1].get("message", ""), r)
finally:
    print("== 清理")
    for u in test_users:
        try:
            sql(f"DELETE FROM \"UserPartTimeDept\" WHERE \"userId\"='{u}'")
        except Exception as e:  # noqa: BLE001
            print("  清理兼职关联失败", e)
    for item in docs:
        token, did = item[0], item[1]
        kind = item[2] if len(item) > 2 else "seal"
        base = "/expense/claims" if kind == "expense" else "/biz/seal_request"
        s, _ = call("DELETE", f"{base}/{did}", token)
        if s >= 400:
            call("POST", f"{base}/{did}/withdraw", token, {})
    for k in kb_ids:
        call("DELETE", f"/kb/docs/{k}", T["admin"])
    for u in test_users:
        call("PUT", f"/iam/users/{u}/roles", T["secadmin"], {"roleIds": []})
        call("PUT", f"/iam/users/{u}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})
    if role_id:
        call("DELETE", f"/iam/roles/{role_id}", T["secadmin"])

print(f"\n兼职部门测试:{passed}/{passed + failed} 通过")
sys.exit(1 if failed else 0)
