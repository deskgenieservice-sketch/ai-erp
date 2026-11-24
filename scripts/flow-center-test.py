#!/usr/bin/env python3
"""流程中心列表与筛选测试(只用标准库,只读,可重复运行)

用法:python3 scripts/flow-center-test.py [API地址]
前提:已执行 pnpm db:seed,并跑过几套业务回归(有待办 / 已办 / 申请数据),server 已启动,数据库容器 ai-erp-db 在本机。
覆盖:我的事务 / 待办 / 已办 / 申请 / 待阅 五个状态的
      - 各单据类型条数之和 = 列表合计;按单据类型过滤 = 该类型条数
      - 节点类型(审批 / 经办 / 备案)、处理结果(同意 / 办理 / 备案 / 驳回 / 退回重办 / 转办)、单据状态、已读未读 各自分区求和 = 合计
      - 关键词(单据编号 / 申请人)、时间范围、条数接口带筛选
      - 我的事务只含本人发起 / 处理过 / 抄送给本人的流程;非法参数报 400
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0

MODES = ["all", "todo", "done", "mine", "cc"]
KINDS = ["approve", "handle", "file"]
RESULTS = ["approved", "handled", "filed", "rejected", "returned", "transferred"]
STATUSES = ["running", "approved", "rejected", "withdrawn"]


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


def login(u):
    return ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"]


def q(params):
    return "?" + urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})


def total(token, mode, **params):
    return ok(call("GET", f"/workflow/{mode}" + q({"pageSize": 1, **params}), token))["total"]


def type_counts(token, mode, **params):
    return ok(call("GET", "/workflow/type-counts" + q({"mode": mode, **params}), token))


for user in ["zhangsan", "wangwu", "lisi"]:
    T = login(user)
    uid = ok(call("GET", "/auth/me", T))["id"]
    print(f"== {user}")

    print("① 各单据类型条数之和 = 列表合计;按类型过滤 = 该类型条数")
    for mode in MODES:
        tc = type_counts(T, mode)
        all_n = total(T, mode)
        check(f"{mode}:类型条数合计 {sum(x['count'] for x in tc)} = 列表合计 {all_n}", sum(x["count"] for x in tc) == all_n)
        if tc:
            top = max(tc, key=lambda x: x["count"])
            check(f"{mode}:只看「{top['nameZh']}」= {top['count']}", total(T, mode, docTypes=top["docType"]) == top["count"])
            if len(tc) >= 2:
                two = sorted(tc, key=lambda x: -x["count"])[:2]
                check(f"{mode}:两种类型一起过滤 = 两者之和", total(T, mode, docTypes=",".join(x["docType"] for x in two)) == sum(x["count"] for x in two))

    print("② 状态专属筛选分区求和 = 合计")
    todo_n = total(T, "todo")
    check("待办:审批 + 经办 + 备案 = 全部待办", sum(total(T, "todo", kind=k) for k in KINDS) == todo_n)
    done_n = total(T, "done")
    by_result = {r: total(T, "done", result=r) for r in RESULTS}
    check(f"已办:六种处理结果之和 = 全部已办 {done_n}", sum(by_result.values()) == done_n, by_result)
    for mode in ["mine", "all"]:
        n = total(T, mode)
        check(f"{mode}:审批中 + 已完成 + 已驳回 + 已撤回 = 合计 {n}", sum(total(T, mode, status=s) for s in STATUSES) == n)
    cc_n = total(T, "cc")
    check("待阅:未读 + 已读 = 全部待阅", total(T, "cc", read="unread") + total(T, "cc", read="read") == cc_n)
    counts = ok(call("GET", "/workflow/counts", T))
    check("左侧角标与列表一致(事务 / 待办 / 已办 / 申请)",
          (counts["all"], counts["todo"], counts["done"], counts["mine"]) == (total(T, "all"), todo_n, done_n, total(T, "mine")), counts)

    print("③ 列表内容与筛选一致")
    if by_result["handled"]:
        rows = ok(call("GET", "/workflow/done" + q({"result": "handled", "pageSize": 50}), T))["items"]
        check("处理结果=办理:全是经办节点、结果标记为办理", all(r["stepKind"] == "handle" and r["action"] == "handled" for r in rows))
    for k in KINDS:
        rows = ok(call("GET", "/workflow/todo" + q({"kind": k, "pageSize": 50}), T))["items"]
        if rows:
            check(f"节点类型={k}:待办全是该类节点", all(r["stepKind"] == k for r in rows))
    tc_handle = type_counts(T, "todo", kind="handle")
    check("条数接口带上筛选(节点类型=经办)", sum(x["count"] for x in tc_handle) == total(T, "todo", kind="handle"))

    mine = ok(call("GET", "/workflow/mine?pageSize=1", T))["items"]
    if mine:
        doc_no = mine[0]["docNo"]
        rows = ok(call("GET", "/workflow/all" + q({"q": doc_no, "pageSize": 20}), T))["items"]
        check("关键词=单据编号:能搜到该单据", any(r["docNo"] == doc_no for r in rows))
        name = ok(call("GET", "/auth/me", T))["nameZh"]
        check("关键词=申请人姓名:我的申请全部命中", total(T, "mine", q=name) == total(T, "mine"))
        mine_n = total(T, "mine")
        check("时间范围覆盖全部 → 与合计相同", total(T, "mine", **{"from": "2000-01-01", "to": "2099-12-31"}) == mine_n)
        check("时间范围在未来 → 0 条", total(T, "mine", **{"from": "2099-01-01"}) == 0)
        split = sorted(r["createdAt"][:10] for r in ok(call("GET", "/workflow/mine?pageSize=200", T))["items"])[0]
        before, after = total(T, "mine", to=split), total(T, "mine", **{"from": split})
        check(f"以 {split} 分界:之前 + 之后 ≥ 合计(当天两边都算)", before + after >= mine_n and before <= mine_n and after <= mine_n)
        check("不存在的关键词 → 0 条", total(T, "all", q="不存在的关键词zzqq") == 0)

    print("④ 我的事务只含与本人有关的流程")
    ids = [r["instanceId"] for r in ok(call("GET", "/workflow/all?pageSize=50", T))["items"]]
    if ids:
        id_list = ",".join(f"'{i}'" for i in ids)
        unrelated = sql(f"""SELECT count(*) FROM "WfInstance" i WHERE i.id IN ({id_list})
            AND i."initiatorId" <> '{uid}'
            AND NOT EXISTS (SELECT 1 FROM "WfTask" t WHERE t."instanceId" = i.id AND t."assigneeId" = '{uid}' AND t.status <> 'cancelled')
            AND NOT EXISTS (SELECT 1 FROM "Notification" n WHERE n."userId" = '{uid}' AND n.kind = 'cc' AND n."docType" = i."docType" AND n."docId" = i."docId")""")
        check("前 50 条都是本人发起 / 处理 / 抄送的", unrelated == "0", unrelated)
    check("我的事务 ≥ 我的申请", total(T, "all") >= total(T, "mine"))

print("⑤ 参数校验")
T = login("zhangsan")
for path in ["/workflow/todo?kind=bogus", "/workflow/done?result=bogus", "/workflow/mine?status=bogus", "/workflow/all?from=2026-13", "/workflow/type-counts?mode=bogus"]:
    s, _ = call("GET", path, T)
    check(f"{path} → 400", s == 400, s)

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
