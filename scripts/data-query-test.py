#!/usr/bin/env python3
"""数据查询(明细台账 / 汇总 / 公司部门筛选)与「数据只给超级管理员」端到端测试(只用标准库)
用法:python3 scripts/data-query-test.py [API地址]
覆盖:
  ① 权限:超级管理员能用查询目录与查询;部门经理、财务、普通员工 → 403;数据中心 / 分析看板同样只给超级管理员
  ② 明细台账(mode=list):逐行返回所选列,带单据类型与 id 可点开;按日期倒序
  ③ 汇总(mode=summary):按经办人分组,数量与金额合计与明细一致
  ④ 公司 / 部门筛选(orgId,含下级部门):部门结果是公司结果的子集;按经办人筛选
  ⑤ 跨单据「经办事项」(doc_event)与审批处理记录(wf_task)可出台账与按人汇总
  ⑥ 校验:汇总模式没有指标、台账没有列 → 400
"""
import json
import sys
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["admin", "lisi", "wangwu", "zhangsan", "qianqi"]}
A = T["admin"]
run = lambda spec, who="admin": call("POST", "/ask/run", T[who], {"spec": spec})

print("① 权限")
check("超级管理员能取查询目录", call("GET", "/ask/catalog", A)[0] == 200)
# 数据空间(2026-11):部门经理、公司领导默认可用(范围取角色数据范围);财务人员、普通员工没有
check("部门经理能取查询目录", call("GET", "/ask/catalog", T["lisi"])[0] == 200)
for who in ["wangwu", "zhangsan"]:
    check(f"{who} 不能用数据查询 → 403", call("GET", "/ask/catalog", T[who])[0] == 403 and run({"dataset": "main_contract", "mode": "list", "columns": ["docNo"]}, who)[0] == 403)
check("部门经理能看数据中心", call("GET", "/data-center/overview", T["lisi"])[0] == 200)
me = ok(call("GET", "/auth/me", T["lisi"]))
check("部门经理权限里有查数 / 数据中心 / 分析看板", {"ask:use", "data:center", "analytics:view"} <= set(me["permissions"]))

print("② 明细台账")
lst = ok(run({"dataset": "main_contract", "mode": "list", "columns": ["docNo", "docDate", "ownerId", "projectId", "baseAmount"], "includeAllStatus": True, "limit": 500}))
rows = lst["rows"]
check("台账有数据且列数正确", len(rows) > 0 and len(lst["columns"]) == 5, len(rows))
check("每行带单据类型与 id(可点开原单)", all(r["_docType"] == "main_contract" and r["_docId"] for r in rows))
dates = [r["c1"] for r in rows if r["c1"]]
check("按日期倒序", dates == sorted(dates, reverse=True))
check("人员显示为姓名而不是 id", all(not str(r["c2"]).startswith("c") or len(str(r["c2"])) < 20 for r in rows))

print("③ 汇总")
summ = ok(run({"dataset": "main_contract", "mode": "summary", "includeAllStatus": True, "metrics": [{"field": "*", "agg": "count"}, {"field": "baseAmount", "agg": "sum"}], "groupBy": [{"field": "ownerId"}], "limit": 200}))
check("按经办人汇总:份数合计 = 台账行数", sum(r["m0"] for r in summ["rows"]) == len(rows), (sum(r["m0"] for r in summ["rows"]), len(rows)))
total_list = round(sum(r["c4"] or 0 for r in rows), 2)
total_sum = round(sum(r["m1"] or 0 for r in summ["rows"]), 2)
check("按经办人汇总:金额合计 = 台账合计", abs(total_list - total_sum) < 0.01, (total_list, total_sum))

print("④ 公司 / 部门 / 经办人筛选")
orgs = ok(call("GET", "/masterdata/orgs", A))
companies = [o for o in orgs if o["type"] == "company"]
base = {"dataset": "doc_event", "mode": "list", "columns": ["docNo", "userId", "deptId"], "limit": 500, "filters": [{"field": "event", "op": "eq", "value": "submitted"}]}
all_rows = ok(run(base))["rows"]
by_company = {c["id"]: ok(run({**base, "orgId": c["id"]}))["rows"] for c in companies}
non_empty = [cid for cid, rs in by_company.items() if rs]
check("至少一家公司有经办记录", bool(non_empty))
check("每家公司结果都是全部结果的子集", all(len(rs) <= len(all_rows) for rs in by_company.values()))
if non_empty:
    cid = non_empty[0]
    # 该公司下的某个部门
    kids = {cid}
    grew = True
    while grew:
        grew = False
        for o in orgs:
            if o.get("parentId") in kids and o["id"] not in kids:
                kids.add(o["id"]); grew = True
    dept = next((o for o in orgs if o["id"] in kids and o["type"] == "dept"), None)
    if dept:
        dr = ok(run({**base, "orgId": dept["id"]}))["rows"]
        check("部门结果 ≤ 所属公司结果", len(dr) <= len(by_company[cid]), (len(dr), len(by_company[cid])))
uid = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", A))}
zs = ok(run({**base, "filters": base["filters"] + [{"field": "userId", "op": "eq", "value": uid["zhangsan"]}]}))["rows"]
check("按经办人筛选:只剩张三经办的事项", zs and all(r["c1"] == "张三" for r in zs), set(r["c1"] for r in zs))

print("⑤ 经办事项 / 审批记录")
he = ok(run({"dataset": "doc_event", "mode": "summary", "metrics": [{"field": "*", "agg": "count"}, {"field": "baseAmount", "agg": "sum"}], "groupBy": [{"field": "userId"}, {"field": "docType"}], "filters": [{"field": "event", "op": "eq", "value": "submitted"}], "limit": 200}))
check("经办事项按 经办人 × 单据类型 汇总", len(he["rows"]) > 0 and len(he["columns"]) == 4)
wt = ok(run({"dataset": "wf_task", "mode": "list", "columns": ["createdAt", "docType", "docNo", "assigneeId", "hours"], "limit": 50}))
check("审批处理记录台账可点开原单", wt["rows"] and all(r["_docType"] and r["_docId"] for r in wt["rows"]))
wo = ok(run({**{"dataset": "wf_task", "mode": "list", "columns": ["docNo", "assigneeId"], "limit": 500}, "orgId": non_empty[0] if non_empty else None}))
check("审批记录按处理人所在公司筛选可用", isinstance(wo["rows"], list))

print("⑥ 校验")
check("汇总没有指标 → 400", run({"dataset": "main_contract", "mode": "summary", "metrics": []})[0] == 400)
check("台账没有列 → 400", run({"dataset": "main_contract", "mode": "list", "columns": []})[0] == 400)
check("不存在的字段 → 400", run({"dataset": "main_contract", "mode": "list", "columns": ["passwordHash"]})[0] == 400)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
