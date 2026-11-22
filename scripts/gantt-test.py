#!/usr/bin/env python3
"""进度甘特图端到端测试(只用标准库):
层级(WBS 编码推出汇总任务,汇总任务权重须为 0、末级权重合计 100)、前置任务校验、里程碑、
计划版本列表(任何状态可见)、导出 Excel / MS Project XML(任何状态都可导出)、导入 MS Project XML(往返一致)、
已批复计划下推进度填报只带末级任务。

用法:python3 scripts/gantt-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。可重复运行(每次新建的计划带时间标签)。
"""
import io
import json
import sys
import time
import urllib.error
import urllib.request
import uuid
import zipfile

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, (r.read() if raw else json.load(r))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def upload(token, path, name, data):
    b = uuid.uuid4().hex
    body = f"--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/xml\r\n\r\n".encode() + data + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(API + path, data=body, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={b}", "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def ok(res):
    s, body = res
    if s >= 400:
        raise RuntimeError(f"HTTP {s}: {body.get('message')} {body.get('data')}")
    return body["data"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "lisi", "zhengshiyi"]}
project_id = next(p["id"] for p in ok(call("GET", "/masterdata/projects", T["zhangsan"])) if p["code"] == "PJ20260001")

LINES = [
    {"wbsCode": "1", "name": "基础工程", "planStart": "2026-11-01", "planEnd": "2026-12-15", "weight": 0},
    {"wbsCode": "1.1", "name": "土方开挖", "planStart": "2026-11-01", "planEnd": "2026-11-15", "weight": 20},
    {"wbsCode": "1.2", "name": "基础垫层", "planStart": "2026-11-16", "planEnd": "2026-11-25", "weight": 15, "predecessors": "1.1"},
    {"wbsCode": "1.3", "name": "基础钢筋混凝土", "planStart": "2026-11-28", "planEnd": "2026-12-15", "weight": 25, "predecessors": "1.2FS+2"},
    {"wbsCode": "2", "name": "主体结构", "planStart": "2026-12-16", "planEnd": "2027-01-31", "weight": 0},
    {"wbsCode": "2.1", "name": "一层结构", "planStart": "2026-12-16", "planEnd": "2027-01-31", "weight": 30, "predecessors": "1.3"},
    {"wbsCode": "2.2", "name": "主体封顶", "planStart": "2027-01-31", "planEnd": "2027-01-31", "weight": 0, "milestone": True, "predecessors": "2.1"},
    {"wbsCode": "3", "name": "收尾", "planStart": "2027-02-01", "planEnd": "2027-02-20", "weight": 10, "predecessors": "2SS+5"},
]


def plan(lines, user="zhangsan"):
    d = ok(call("GET", "/biz/schedule_plan/defaults", T[user]))
    d.update({"projectId": project_id, "version": f"G-{TAG}", "lines": lines})
    return call("POST", "/biz/schedule_plan", T[user], d)


print("① 层级与校验")
s, r = plan(LINES)
check("带层级、前置、里程碑的计划可保存", s in (200, 201), r)
pid = r["data"]["id"]
d = ok(call("GET", f"/biz/schedule_plan/{pid}", T["zhangsan"]))
check("前置任务与里程碑已保存", d["lines"][3]["predecessors"] == "1.2FS+2" and d["lines"][6]["milestone"] is True)


def bad(lines, word):
    s, r = plan(lines)
    if s in (200, 201):
        s, r = call("POST", f"/biz/schedule_plan/{r['data']['id']}/submit", T["zhangsan"], {"ccUserIds": []})
    return s == 400 and word in str(r.get("message")), r.get("message")


x = [dict(l) for l in LINES]; x[0]["weight"] = 5; x[1]["weight"] = 15
res = bad(x, "汇总任务"); check("汇总任务权重不为 0 被拦截", res[0], res[1])
x = [dict(l) for l in LINES]; x[2]["predecessors"] = "9.9"
res = bad(x, "前置任务"); check("前置任务引用不存在的 WBS 被拦截", res[0], res[1])
x = [dict(l) for l in LINES]; x[7]["weight"] = 5
res = bad(x, "100"); check("末级权重合计不为 100 被拦截", res[0], res[1])
x = [dict(l) for l in LINES]; x[7]["wbsCode"] = "2.1"
res = bad(x, "重复"); check("WBS 编码重复被拦截", res[0], res[1])

print("② 版本列表与导出(草稿也可导出)")
vers = ok(call("GET", f"/eng/projects/{project_id}/plans", T["zhangsan"]))
check("版本列表含草稿", any(v["id"] == pid and v["status"] == "draft" for v in vers))
s, xlsx = call("GET", f"/eng/schedule-plans/{pid}/export?format=xlsx", T["zhangsan"], raw=True)
check("草稿可导出 Excel", s == 200 and zipfile.is_zipfile(io.BytesIO(xlsx)))
s, xml = call("GET", f"/eng/schedule-plans/{pid}/export?format=xml", T["zhangsan"], raw=True)
text = xml.decode("utf8") if s == 200 else ""
check("导出 MS Project XML", s == 200 and "<Project xmlns=\"http://schemas.microsoft.com/project\">" in text)
check("XML 含层级、汇总、里程碑、依赖(FS=1、SS=3、滞后)", "<OutlineLevel>2</OutlineLevel>" in text and "<Summary>1</Summary>" in text
      and "<Milestone>1</Milestone>" in text and "<Type>3</Type>" in text and "<LinkLag>9600</LinkLag>" in text)
check("无权限的人不能导出", call("GET", f"/eng/schedule-plans/{pid}/export?format=xml", T["zhengshiyi"], raw=True)[0] == 403)

print("③ 导入 MS Project(往返)")
imp = ok(upload(T["zhangsan"], "/eng/schedule-plans/import", "plan.xml", xml))
check("导入任务数一致", len(imp) == len(LINES), len(imp))
check("WBS、前置任务往返一致", [i["wbsCode"] for i in imp] == [l["wbsCode"] for l in LINES] and imp[3]["predecessors"] == "1.2FS+2" and imp[7]["predecessors"] == "2SS+5",
      [(i["wbsCode"], i["predecessors"]) for i in imp])
leaf = [i for i in imp if i["wbsCode"] not in ("1", "2") and not i["milestone"]]
check("导入后末级权重按工期分摊,合计 100", abs(sum(i["weight"] for i in leaf) - 100) < 0.001 and all(i["weight"] == 0 for i in imp if i["wbsCode"] in ("1", "2")))
s, r = plan([{k: v for k, v in i.items() if k != "importedPct"} for i in imp])
check("导入结果可直接保存为计划", s in (200, 201), r)
s, r = upload(T["zhangsan"], "/eng/schedule-plans/import", "x.xml", b"<html></html>")
check("非 MS Project 文件给出提示", s == 400 and "MS Project" in str(r.get("message")), r)

print("④ 批复后填报进度")
ok(call("POST", f"/biz/schedule_plan/{pid}/submit", T["zhangsan"], {"ccUserIds": []}))
t = ok(call("GET", f"/biz/schedule_plan/{pid}", T["lisi"]))["wf"]["myTask"]
ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T["lisi"], {"comment": "同意"}))
vers = ok(call("GET", f"/eng/projects/{project_id}/plans", T["zhangsan"]))
check("批复后成为当前执行计划并排在最前", vers[0]["id"] == pid and vers[0]["isActive"])
draft = ok(call("POST", f"/biz/schedule_plan/{pid}/push/progress_report", T["zhangsan"]))
codes = [l["wbsCode"] for l in draft["lines"]]
check("进度填报只带末级任务(不含汇总任务)", "1" not in codes and "2" not in codes and len(codes) == 6, codes)
for l in draft["lines"]:
    if l["wbsCode"] == "1.1":
        l["pct"] = 100
draft["docDate"] = "2026-11-20"
s, r = call("POST", "/biz/progress_report", T["zhangsan"], draft)
check("填报单可保存", s in (200, 201), r)
s, xlsx = call("GET", f"/eng/schedule-plans/{pid}/export?format=xlsx", T["zhangsan"], raw=True)
check("已批复计划仍可导出", s == 200)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
