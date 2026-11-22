#!/usr/bin/env python3
"""工程现场与市场运营单据端到端测试(只用标准库):
施工日志(人数合计、同日重复拦截)、质量 / 安全检查(问题数与最高等级、整改必传照片、复查退回重办、无问题直接完结、重大隐患经总经理)、
商机(结单必填、输单须写原因、下推投标 / 报价)、市场活动(预算合计、总结阶段实际费用里程碑)、客服工单(处理结果)、权限与菜单。

用法:python3 scripts/site-market-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:每次新建的单据带时间标签;施工日志用随机的历史日期避免同日冲突。
"""
import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import date, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today().isoformat()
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


def upload(token, doc_type, doc_id, category, task_id=None):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id), ("category", category)] + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"photo.pdf\"\r\nContent-Type: application/pdf\r\n\r\n".encode() + b"%PDF-1.4 test" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["data"]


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
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["zhangsan", "lisi", "zhoushi", "sunjiu", "zhaoliu", "wangwu", "zhengshiyi", "admin"]}


def create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return call("POST", f"/biz/{doc_type}", T[user], d)


def get(doc_type, doc_id, user):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def submit(doc_type, doc_id, user):
    ok(call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []}))


def task(doc_type, doc_id, user):
    return get(doc_type, doc_id, user)["wf"]["myTask"]


def act(doc_type, doc_id, user, data=None, verb="approve", comment="ok"):
    t = task(doc_type, doc_id, user)
    if not t:
        raise RuntimeError(f"{user} 在 {doc_type} 上没有待办")
    return call("POST", f"/workflow/tasks/{t['id']}/{verb}", T[user], {"comment": comment, **({"data": data} if data is not None else {})})


def events(doc_id):
    return sql(f"SELECT string_agg(event, ',' ORDER BY at, id) FROM \"DocEvent\" WHERE \"docId\" = '{doc_id}'")


project_id = sql("SELECT id FROM \"Project\" WHERE code = 'PJ20260001'")
partners = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/partners", T["sunjiu"]))}
customer = partners["C-NG-001"]

print("① 施工日志")
log_day = (date.today() - timedelta(days=random.randint(400, 3000))).isoformat()
lines = [{"team": "钢筋班", "headcount": 12, "workContent": "二层梁板钢筋绑扎"}, {"team": "土方分包", "headcount": 8, "workContent": "基槽回填"}]
s, r = create("construction_log", "zhangsan", {"docDate": log_day, "projectId": project_id, "weather": "sunny", "workArea": "1# 楼二层", "lines": lines})
check("新建施工日志", s in (200, 201), r)
cl = r["data"]["id"]
d = get("construction_log", cl, "zhangsan")
check("出勤人数 = 明细合计 20", int(d["headcount"]) == 20, d.get("headcount"))
submit("construction_log", cl, "zhangsan")
s2, r2 = create("construction_log", "zhangsan", {"docDate": log_day, "projectId": project_id, "weather": "rain", "lines": lines})
dup_id = r2["data"]["id"] if s2 in (200, 201) else None
s3, r3 = call("POST", f"/biz/construction_log/{dup_id}/submit", T["zhangsan"], {"ccUserIds": []}) if dup_id else (0, {})
check("同项目同日第二份日志不能提交", s3 == 400 and "施工日志" in str(r3.get("message")), r3)
if dup_id:
    call("DELETE", f"/biz/construction_log/{dup_id}", T["zhangsan"])
ok(act("construction_log", cl, "lisi"))
check("项目负责人审阅后已审批", get("construction_log", cl, "zhangsan")["status"] == "approved")
check("项目成员(陈八)可查看同项目日志", call("GET", f"/biz/construction_log/{cl}", ok(call("POST", "/auth/login", body={"username": "chenba", "password": PWD}))["token"])[0] == 200)

print("② 质量检查:有问题 → 整改 → 复查退回 → 重办 → 复查合格")
issues = [
    {"item": "二层梁钢筋", "description": "箍筋间距超标", "level": "major", "responsible": "钢筋班", "deadline": TODAY},
    {"item": "模板支撑", "description": "立杆间距偏大", "level": "minor", "responsible": "木工班"},
]
s, r = create("quality_inspection", "zhangsan", {"projectId": project_id, "inspectType": "routine", "location": f"1# 楼二层 {TAG}", "lines": issues})
check("新建质量检查", s in (200, 201), r)
qi = r["data"]["id"]
d = get("quality_inspection", qi, "zhangsan")
check("问题数 2、最高等级 = 严重", int(d["issueCount"]) == 2 and d["maxLevel"] == "major", (d.get("issueCount"), d.get("maxLevel")))
s, r = create("quality_inspection", "zhangsan", {"docDate": TODAY, "projectId": project_id, "inspectType": "routine", "location": "x",
                                                 "lines": [{"item": "a", "description": "b", "level": "minor", "deadline": "2000-01-01"}]})
bad = r["data"]["id"] if s in (200, 201) else None
check("整改期限早于检查日期被拦截", s == 400 or call("POST", f"/biz/quality_inspection/{bad}/submit", T["zhangsan"], {"ccUserIds": []})[0] == 400)
if bad:
    call("DELETE", f"/biz/quality_inspection/{bad}", T["zhangsan"])
submit("quality_inspection", qi, "zhangsan")
ok(act("quality_inspection", qi, "lisi"))
t = task("quality_inspection", qi, "zhangsan")
check("确认后由发起人现场整改", t and t["kind"] == "handle" and t["stage"] == "rectify", t)
s, r = act("quality_inspection", qi, "zhangsan", {"rectifiedDate": TODAY, "rectifyNote": "已按规范重新绑扎"})
check("未传整改照片不能提交整改", s == 400 and "整改照片" in str(r.get("message")), r)
upload(T["zhangsan"], "quality_inspection", qi, "rectify_photo", t["id"])
ok(act("quality_inspection", qi, "zhangsan", {"rectifiedDate": TODAY, "rectifyNote": "已按规范重新绑扎"}))
d = get("quality_inspection", qi, "zhangsan")
check("整改结果写入单据", d["rectifyNote"] == "已按规范重新绑扎" and str(d["rectifiedDate"])[:10] == TODAY)
t = task("quality_inspection", qi, "lisi")
check("复查为备案节点,由部门负责人办理", t and t["kind"] == "file" and t["stage"] == "recheck", t)
ok(act("quality_inspection", qi, "lisi", verb="reject", comment="箍筋仍有两处超标"))
t = task("quality_inspection", qi, "zhangsan")
check("复查不合格退回整改人重办", t and t["stage"] == "rectify", t)
upload(T["zhangsan"], "quality_inspection", qi, "rectify_photo", t["id"])
ok(act("quality_inspection", qi, "zhangsan", {"rectifiedDate": TODAY, "rectifyNote": "二次整改完成"}))
ok(act("quality_inspection", qi, "lisi", {"recheckDate": TODAY, "recheckNote": "合格"}))
d = get("quality_inspection", qi, "zhangsan")
check("复查合格后流程完结", d["wf"]["instanceStatus"] == "approved" and d["wf"]["handling"] is None, d["wf"])
check("里程碑:提交→批复→整改→退回→整改→复查→完结", events(qi) == "submitted,approved,rectified,returned,rectified,rechecked,completed", events(qi))

print("③ 安全检查:无问题直接完结;重大隐患经总经理")
s, r = create("safety_inspection", "zhangsan", {"projectId": project_id, "inspectType": "weekly", "location": f"生活区 {TAG}", "summary": "未发现隐患", "lines": []})
check("无问题的安全检查可保存(明细可空)", s in (200, 201), r)
si0 = r["data"]["id"]
submit("safety_inspection", si0, "zhangsan")
ok(act("safety_inspection", si0, "lisi"))
d = get("safety_inspection", si0, "zhangsan")
check("无问题:负责人确认后直接完结,不进整改", d["wf"]["instanceStatus"] == "approved" and d["wf"]["handling"] is None and not d["wf"]["myTask"], d["wf"])
s, r = create("safety_inspection", "zhangsan", {"projectId": project_id, "inspectType": "special", "location": f"塔吊 {TAG}",
                                                "lines": [{"item": "塔吊", "description": "限位器失灵", "level": "critical", "responsible": "机械班"}]})
si1 = r["data"]["id"]
submit("safety_inspection", si1, "zhangsan")
ok(act("safety_inspection", si1, "lisi"))
d = get("safety_inspection", si1, "zhoushi")
check("重大隐患:负责人确认后待总经理审批", d["status"] == "approving" and d["wf"]["myTask"] and d["wf"]["myTask"]["kind"] == "approve", (d["status"], d["wf"].get("myTask")))
ok(act("safety_inspection", si1, "zhoushi"))
check("总经理批后进入整改", (task("safety_inspection", si1, "zhangsan") or {}).get("stage") == "rectify")

print("④ 商机")
s, r = create("opportunity", "sunjiu", {"oppName": f"拉各斯钢材年度供货 {TAG}", "customerId": customer, "industry": "trade", "source": "referral",
                                        "oppStage": "proposal", "winRate": 60, "currency": "USD", "totalAmount": 380000, "requirement": "年度螺纹钢供货约 600 吨"})
check("新建商机(预计金额取表头)", s in (200, 201), r)
opp = r["data"]["id"]
check("商机金额 = 380000", float(get("opportunity", opp, "sunjiu")["totalAmount"]) == 380000)
check("库管员无商机权限", call("GET", "/biz/opportunity?page=1&pageSize=5", T["zhengshiyi"])[0] == 403)
submit("opportunity", opp, "sunjiu")
ok(act("opportunity", opp, "zhaoliu"))
draft = ok(call("POST", f"/biz/opportunity/{opp}/push/quotation", T["sunjiu"]))
check("商机下推销售报价:带出客户与币种", draft.get("customerId") == customer and draft.get("currency") == "USD", {k: draft.get(k) for k in ("customerId", "currency")})
check("贸易业务员无投标权限,不能转投标", call("POST", f"/biz/opportunity/{opp}/push/bid", T["sunjiu"])[0] == 403)
draft = ok(call("POST", f"/biz/opportunity/{opp}/push/bid", T["admin"]))
check("商机下推投标:带出招标人与名称", draft.get("clientId") == customer and str(draft.get("bidName", "")).startswith("拉各斯钢材"), draft.get("bidName"))
s, r = act("opportunity", opp, "sunjiu", {"result": "lost", "closeDate": TODAY})
check("输单不写原因不能结单", s == 400 and "原因" in str(r.get("message")), r)
ok(act("opportunity", opp, "sunjiu", {"result": "lost", "closeDate": TODAY, "closeReason": "价格高于竞争对手 4%"}))
d = get("opportunity", opp, "sunjiu")
check("结单结果写入商机", d["result"] == "lost" and d["wf"]["instanceStatus"] == "approved", (d.get("result"), d["wf"].get("instanceStatus")))
check("部门经理(赵六)可查看下属商机", call("GET", f"/biz/opportunity/{opp}", T["zhaoliu"])[0] == 200)
check("其他部门员工(张三)看不到", call("GET", f"/biz/opportunity/{opp}", T["zhangsan"])[0] == 403)

print("⑤ 市场活动")
s, r = create("marketing_activity", "sunjiu", {"activityName": f"阿布贾建材展 {TAG}", "activityType": "exhibition", "startDate": TODAY, "leadsTarget": 30,
                                               "currency": "USD", "goal": "展示钢材与建材产品,收集采购商线索",
                                               "lines": [{"name": "展位费", "qty": 1, "price": 8000}, {"name": "宣传册印刷", "unit": "本", "qty": 500, "price": 15}]})
check("新建市场活动", s in (200, 201), r)
ma = r["data"]["id"]
check("预算 = 明细合计 15,500", float(get("marketing_activity", ma, "sunjiu")["totalAmount"]) == 15_500)
submit("marketing_activity", ma, "sunjiu")
ok(act("marketing_activity", ma, "zhaoliu"))
d = get("marketing_activity", ma, "zhoushi")
check("预算超 5 万(本位币)经总经理", d["wf"]["myTask"] is not None, d["wf"])
ok(act("marketing_activity", ma, "zhoushi"))
ok(act("marketing_activity", ma, "sunjiu", {"actualCost": 15_000, "leadsCount": 42, "summaryNote": "收集名片 42 张,意向客户 6 家"}))
d = get("marketing_activity", ma, "sunjiu")
check("总结写入:线索 42、实际费用 15,000", int(d["leadsCount"]) == 42 and float(d["actualCost"]) == 15_000)
amt = sql(f"SELECT amount FROM \"DocEvent\" WHERE \"docId\" = '{ma}' AND event = 'summarized'")
check("总结里程碑记实际费用", amt and float(amt) == 15_000, amt)

print("⑥ 客服工单")
s, r = create("service_ticket", "sunjiu", {"customerId": customer, "channel": "whatsapp", "ticketType": "complaint", "priority": "high",
                                           "subject": f"到货钢材锈蚀 {TAG}", "description": "第二批螺纹钢到港后表面锈蚀,客户要求处理"})
check("新建客服工单", s in (200, 201), r)
tk = r["data"]["id"]
s, r = create("service_ticket", "sunjiu", {"docDate": TODAY, "customerId": customer, "channel": "phone", "ticketType": "inquiry", "priority": "low",
                                           "subject": "x", "description": "y", "dueDate": "2000-01-01"})
bad = r["data"]["id"] if s in (200, 201) else None
check("要求完成日期早于受理日期被拦截", s == 400 or call("POST", f"/biz/service_ticket/{bad}/submit", T["sunjiu"], {"ccUserIds": []})[0] == 400)
if bad:
    call("DELETE", f"/biz/service_ticket/{bad}", T["sunjiu"])
submit("service_ticket", tk, "sunjiu")
ok(act("service_ticket", tk, "zhaoliu"))
s, r = act("service_ticket", tk, "sunjiu", {"resolvedDate": TODAY})
check("处理结果必填", s == 400, r)
ok(act("service_ticket", tk, "sunjiu", {"resolvedDate": TODAY, "solution": "与供应商协商换货 20 吨", "satisfaction": "satisfied"}))
d = get("service_ticket", tk, "sunjiu")
check("处理完成后工单完结", d["solution"].startswith("与供应商") and d["wf"]["instanceStatus"] == "approved")

print("⑦ 权限与应用")
perms = set(ok(call("GET", "/auth/me", T["zhangsan"])).get("permissions", []))
check("工程人员有施工日志 / 质量 / 安全 / 商机权限", {"eng:cl:create", "eng:qi:create", "eng:si:create", "market:opp:create"} <= perms, sorted(p for p in perms if p.startswith(("eng:c", "eng:q", "eng:si", "market"))))
apps = json.dumps(ok(call("GET", "/workbench/catalog", T["sunjiu"])), ensure_ascii=False)
check("工作台应用含商机 / 市场活动 / 客服工单", all(c in apps for c in ["opportunity", "marketing_activity", "service_ticket"]))

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
