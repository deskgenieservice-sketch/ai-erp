#!/usr/bin/env python3
"""数据中心端到端测试(只用标准库):权限(管理层有、系统管理员与普通员工没有)、里程碑统计(时间段 / 分组)、
截至某日快照(批了没签:之后签订不影响当日快照)、审批效率、人事、AI 使用、保存报表与订阅推送、自然语言查数新数据集

用法:python3 scripts/datacenter-test.py [API地址]
前提:已执行 pnpm db:seed(公司领导角色带 data:center),server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:临时改动的销售合同流程结束时恢复;测试报表结束时删除。
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import date, timedelta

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


def upload(token, doc_type, doc_id, category, task_id=None):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id), ("category", category)] + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"s.pdf\"\r\nContent-Type: application/pdf\r\n\r\n".encode() + b"%PDF-1.4 t" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["data"]


USERS = ["admin", "zhoushi", "sysadmin", "zhangsan", "zhaoliu", "sunjiu"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
UID = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["admin"]))}
saved_flows, reports = {}, []
q = lambda **kw: urllib.parse.urlencode({k: v for k, v in kw.items() if v is not None})

try:
    print("== a 权限:数据中心给管理人员(公司领导、部门经理默认有),普通员工与三员没有")
    check("公司领导可用", call("GET", "/data-center/overview", T["zhoushi"])[0] == 200)
    check("超级管理员可用", call("GET", "/data-center/overview", T["admin"])[0] == 200)
    check("系统管理员不可用(三员分立)", call("GET", "/data-center/overview", T["sysadmin"])[0] == 403)
    check("普通员工不可用", call("GET", "/data-center/overview", T["zhangsan"])[0] == 403)

    print("== b 里程碑统计")
    ov = ok(call("GET", f"/data-center/overview?{q(**{'from': '2026-01-01', 'to': TODAY.isoformat()})}", T["admin"]))
    ev = {x["key"]: x for x in ov["byEvent"]}
    check("总览含提交 / 批复数量与金额", ev.get("submitted", {}).get("count", 0) > 0 and ev.get("approved", {}).get("count", 0) > 0, ov["byEvent"])
    check("总览含待办积压", set(ov["backlog"]) >= {"approving", "handling", "pendingTasks", "overdueTasks48h", "drafts"})
    db_cnt = int(sql(f"SELECT count(DISTINCT (\"docType\", \"docId\")) FROM \"DocEvent\" WHERE event='approved' AND \"docType\"='expense_claim' AND at BETWEEN '2026-01-01' AND '{TODAY.isoformat()} 23:59:59'"))
    rows = ok(call("GET", f"/data-center/events?{q(events='approved', docTypes='expense_claim', groupBy='docType', **{'from': '2026-01-01', 'to': TODAY.isoformat()})}", T["admin"]))
    check("按类型统计与数据库一致(报销单批复数)", rows and rows[0]["key"] == "expense_claim" and rows[0]["count"] == db_cnt, (rows, db_cnt))
    months = ok(call("GET", f"/data-center/events?{q(events='approved', groupBy='month', **{'from': '2026-01-01', 'to': TODAY.isoformat()})}", T["admin"]))
    check("按月分组且按月份排序", len(months) >= 1 and [m["key"] for m in months] == sorted(m["key"] for m in months))
    depts = ok(call("GET", f"/data-center/events?{q(events='approved', groupBy='dept')}", T["admin"]))
    check("按部门分组带部门名称", all(d["label"] for d in depts) and any(d["label"] != d["key"] for d in depts))
    empty = ok(call("GET", f"/data-center/events?{q(events='approved', **{'from': '2000-01-01', 'to': '2000-12-31'})}", T["admin"]))
    check("时间段外为空", empty == [])

    print("== c 截至某日:批了没签")
    defs = {d["docType"]: d for d in ok(call("GET", "/workflow/definitions", T["admin"]))}
    saved_flows["sales_contract"] = defs["sales_contract"]["definition"]
    ok(call("PUT", "/workflow/definitions/sales_contract", T["admin"], {"nameZh": "测试", "nameEn": "t", "enabled": True, "steps": [
        {"key": "mgr", "nameZh": "审批", "nameEn": "a", "assignee": {"type": "user", "value": UID["zhaoliu"]}},
        {"key": "sign", "nameZh": "签订", "nameEn": "s", "kind": "handle", "stage": "sign", "assignee": {"type": "initiator"}}]}))
    items = ok(call("GET", "/biz/sales_contract?status=approved&pageSize=1&scope=all", T["sunjiu"]))["items"]
    src = ok(call("GET", f"/biz/sales_contract/{items[0]['id']}", T["sunjiu"]))
    body = {k: v for k, v in src.items() if k not in ("id", "docNo", "status", "wfInstanceId", "createdAt", "updatedAt", "createdById", "actions", "refDocs", "progress", "wf", "milestones", "signedDate", "contractCode", "refNames")}
    # 模板合同可能挂着已停用的测试代理商(trade-p2-test 结束时停用):复制时不带代理商与佣金
    if "agentId" in body:
        body.update({"agentId": None, "commissionRate": 0, "commissionSettled": 0})
    body["lines"] = [{k: v for k, v in l.items() if k not in ("id", "docId", "seq")} for l in src.get("lines", [])]
    body.update({"docDate": TODAY.isoformat(), "contractNo": f"DC{TAG}", "remark": f"数据中心测试{TAG}"})
    sc = ok(call("POST", "/biz/sales_contract", T["sunjiu"], body))["id"]
    ok(call("POST", f"/biz/sales_contract/{sc}/submit", T["sunjiu"], {}))
    a1 = ok(call("GET", f"/data-center/as-of?date={TODAY.isoformat()}&docTypes=sales_contract", T["admin"]))
    check("提交后:截至今日在「审批中」", any(x["docId"] == sc for x in a1["approving"]["items"]))
    t = ok(call("GET", f"/biz/sales_contract/{sc}", T["zhaoliu"]))["wf"]["myTask"]
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T["zhaoliu"], {"comment": "同意"}))
    a2 = ok(call("GET", f"/data-center/as-of?date={TODAY.isoformat()}&docTypes=sales_contract", T["admin"]))
    check("批复后:截至今日在「批了没签」", any(x["docId"] == sc for x in a2["unsigned"]["items"]) and all(x["docId"] != sc for x in a2["approving"]["items"]))
    t = ok(call("GET", f"/biz/sales_contract/{sc}", T["sunjiu"]))["wf"]["myTask"]
    upload(T["sunjiu"], "sales_contract", sc, "signed", t["id"])
    ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T["sunjiu"], {"data": {"signedDate": TODAY.isoformat()}}))
    a3 = ok(call("GET", f"/data-center/as-of?date={TODAY.isoformat()}&docTypes=sales_contract", T["admin"]))
    check("签订后:今日快照不再是「批了没签」", all(x["docId"] != sc for x in a3["unsigned"]["items"]))
    # 把里程碑时间挪到「昨天批复、今天签订」,看昨天的快照
    y = (TODAY - timedelta(days=1)).isoformat()
    sql(f"UPDATE \"DocEvent\" SET at = at - interval '1 day' WHERE \"docType\"='sales_contract' AND \"docId\"='{sc}' AND event IN ('submitted','approved')")
    a4 = ok(call("GET", f"/data-center/as-of?date={y}&docTypes=sales_contract", T["admin"]))
    check("回放:昨天的快照里它仍是「批了没签」(之后签订不影响历史)", any(x["docId"] == sc for x in a4["unsigned"]["items"]))
    sig = ok(call("GET", f"/data-center/events?{q(events='signed', docTypes='sales_contract', **{'from': TODAY.isoformat(), 'to': TODAY.isoformat()})}", T["admin"]))
    check("今日签订统计含该合同", sig and sig[0]["count"] >= 1)

    print("== d 审批效率 / 人事 / AI 使用")
    ef = ok(call("GET", f"/data-center/efficiency?{q(**{'from': '2026-01-01'})}", T["admin"]))
    ec = next((x for x in ef["docTypes"] if x["docType"] == "expense_claim"), None)
    check("按单据类型的平均审批时长", ec and ec["avgHours"] is not None and ec["approved"] > 0, ec)
    check("按节点与处理人的耗时", len(ef["steps"]) > 0 and len(ef["assignees"]) > 0 and "pending" in ef["assignees"][0])
    hr = ok(call("GET", "/data-center/hr", T["admin"]))
    check("人事:在岗人数与部门分布", hr["headcount"] > 0 and sum(x["count"] for x in hr["byDept"]) == hr["headcount"])
    check("人事:证件到期统计", [x["days"] for x in hr["documents"]["expiring"]] == [30, 60, 90])
    ai = ok(call("GET", "/data-center/ai", T["admin"]))
    check("AI 使用统计结构", {"fills", "savedWithAi", "byDocType"} <= set(ai))

    print("== e 保存报表与订阅推送")
    r = ok(call("POST", "/data-center/reports", T["admin"], {"name": f"每周批复{TAG}", "kind": "events", "config": {"events": ["approved", "signed"]}, "schedule": "weekly"}))
    reports.append(r["id"])
    check("报表保存", any(x["id"] == r["id"] for x in ok(call("GET", "/data-center/reports", T["admin"]))))
    check("别人不能删我的报表", call("DELETE", f"/data-center/reports/{r['id']}", T["zhoushi"])[0] in (403, 404))
    # 订阅推送只在周一 / 每月 1 日发;这里直接校验规则已注册且可执行
    rules = {x["code"] for x in ok(call("GET", "/reminders/rules", T["admin"]))}
    check("订阅推送规则已注册", "report_subscription" in rules)
    check("订阅推送可执行", "report_subscription" in ok(call("PUT", "/reminders/run", T["admin"], {"rule": "report_subscription"})))

    print("== f 自然语言查数的新数据集(结构化查询)")
    cat = {d["code"] for d in ok(call("GET", "/ask/catalog", T["admin"]))}
    check("超级管理员可查「单据里程碑」「审批记录」", {"doc_event", "wf_task"} <= cat)
    check("普通员工查数目录 403", call("GET", "/ask/catalog", T["zhangsan"])[0] == 403)
    spec = {"dataset": "doc_event", "metrics": [{"field": "*", "agg": "count"}, {"field": "baseAmount", "agg": "sum"}], "groupBy": [{"field": "event"}],
            "filters": [{"field": "at", "op": "between", "value": ["2026-01-01", TODAY.isoformat()]}], "limit": 20, "chart": "table"}
    res = ok(call("POST", "/ask/run", T["admin"], {"spec": spec}))
    check("按里程碑分组查询可执行", len(res.get("rows", res.get("data", []))) > 0, list(res.keys()))
    spec2 = {"dataset": "wf_task", "metrics": [{"field": "hours", "agg": "avg"}], "groupBy": [{"field": "assigneeId"}], "filters": [{"field": "status", "op": "eq", "value": "approved"}], "limit": 10, "chart": "bar"}
    res2 = ok(call("POST", "/ask/run", T["admin"], {"spec": spec2}))
    check("按处理人平均处理时长可执行", len(res2.get("rows", res2.get("data", []))) > 0)

finally:
    for doc_type, d in saved_flows.items():
        if d:
            call("PUT", f"/workflow/definitions/{doc_type}", T["admin"], {"nameZh": d["nameZh"], "nameEn": d["nameEn"], "enabled": d["enabled"], "steps": d["steps"]})
    for rid in reports:
        call("DELETE", f"/data-center/reports/{rid}", T["admin"])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
