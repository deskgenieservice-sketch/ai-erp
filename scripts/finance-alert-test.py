#!/usr/bin/env python3
"""财务预警(P2)端到端测试(只用标准库)

用法:python3 scripts/finance-alert-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api),数据库容器 ai-erp-db 在本机。
可重复运行:临时改动(科目键)在 finally 里还原;测试报销单留作演示数据。
说明:同 reconcile-test.py,直接改库把「其他应付款-员工报销」科目键置空来制造凭证生成失败。
覆盖:
  ① 权限:非财务用户 403;阈值越界被拒;阈值可读写并还原
  ② 凭证生成失败 → 扫描后出现 voucher_failure 预警(open / 公司 / 单据跳转)
  ③ 流转:ack / close / reopen 与备注、非法流转被拒、计数
  ④ 提醒:PUT /reminders/run {rule: finance_alert} 发出通知,财务收到站内通知
  ⑤ 条件消失:恢复科目并重试 → 再扫描自动关闭
  ⑥ 摘要:生成 / 读取,text 非空
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0
TODAY = date.today().isoformat()
PERIOD = TODAY[:7]
TAG = str(int(time.time()))[-6:]
ACCOUNT_KEY = "employeePayable"  # 通用报销凭证规则用到的「其他应付款-员工报销」科目键(posting.ts expense_claim)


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
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-F", "|", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "sunjiu", "sysadmin"]}
APPROVERS = ["lisi", "wangwu", "qianqi", "zhoushi"]


def approve_claim(claim_id):
    for _ in range(6):
        moved = False
        for u in APPROVERS:
            status, res = call("GET", f"/expense/claims/{claim_id}", T[u])
            if status != 200:
                continue
            task = res["data"]["actions"]["approveTaskId"]
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def new_claim(reason):
    """新建并提交一张通用报销(1 行 6602.04 业务招待费)并审批通过,返回单据"""
    d = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))
    c = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": d["deptId"], "claimantId": d["claimantId"], "attachmentCount": 1, "reason": f"{reason}{TAG}",
        "lines": [{"accountCode": "6602.04", "currency": "CNY", "amount": 123.45, "description": "对账测试"}]}))
    ok(call("POST", f"/expense/claims/{c['id']}/submit", T["zhangsan"], {}))
    approve_claim(c["id"])
    return ok(call("GET", f"/expense/claims/{c['id']}", T["zhangsan"]))


def vouchers_of(source_no):
    return ok(call("GET", f"/finance/vouchers?keyword={source_no}&pageSize=50", T["wangwu"]))["items"]


def failures():
    return ok(call("GET", "/finance/vouchers/failures", T["wangwu"]))


def set_account_key(code):
    """直接改库里财务设置的科目键(接口不允许空串)"""
    sql(f"update \"Setting\" set value = jsonb_set(value, '{{accounts,{ACCOUNT_KEY}}}', to_jsonb('{code}'::text)) where key = 'finance'")


def company_of(org_id, orgs):
    """组织节点所属公司(沿上级找到 type = company 的节点)"""
    cur = orgs.get(org_id)
    while cur and cur["type"] != "company":
        cur = orgs.get(cur["parentId"]) if cur["parentId"] else None
    return cur["id"] if cur else None



settings_resp = ok(call("GET", "/finance/settings", T["wangwu"]))
default_code = next(k["defaultCode"] for k in settings_resp["accountKeys"] if k["key"] == ACCOUNT_KEY)
orig_code = settings_resp["settings"]["accounts"].get(ACCOUNT_KEY)
if not orig_code:  # 上次异常中断留下的空串:先还原
    set_account_key(default_code)
    orig_code = default_code
orig_settings = settings_resp["settings"]


def alerts(**q):
    qs = "&".join(f"{k}={v}" for k, v in q.items())
    return ok(call("GET", f"/finance/alerts?{qs}", T["wangwu"]))


def find_alert(doc_id):
    return next((a for a in alerts(rule="voucher_failure")["list"] if a["docId"] == doc_id), None)


def unread_reminders():
    d = ok(call("GET", "/notifications?kind=remind&pageSize=100", T["wangwu"]))
    return d["items"]


try:
    print("① 权限与阈值设置")
    for method, path in [("GET", "/finance/alerts"), ("POST", "/finance/alerts/scan"), ("GET", "/finance/alerts/digest"), ("POST", "/finance/alerts/digest")]:
        s, r = call(method, path, T["zhangsan"], {} if method == "POST" else None)
        check(f"非财务用户 {method} {path} → 403", s == 403, (s, r.get("message")))
    s, r = call("PUT", "/finance/alerts/x/ack", T["zhangsan"], {})
    check("非财务用户确认预警 → 403", s == 403, s)
    a0 = orig_settings.get("alerts") or {}
    check("财务设置带出 alerts 默认值(8 个字段)", all(k in a0 for k in ("voucherFailureDays", "cashGapWeeks", "budgetWarnPct", "planOverdueDays", "planCriticalDays", "reconcile", "fxPending", "digestAi")), a0)
    for field, bad in [("cashGapWeeks", 99), ("cashGapWeeks", 0), ("budgetWarnPct", 0), ("budgetWarnPct", 101), ("voucherFailureDays", -1), ("planCriticalDays", 99999), ("planOverdueDays", 1.5)]:
        s, r = call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "alerts": {**a0, field: bad}})
        check(f"阈值越界被拒:{field} = {bad}", s == 400, (s, r.get("message")))
    s, r = call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "alerts": {**a0, "budgetWarnPct": 75}})
    now_a = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]["alerts"]
    check("合法阈值可保存并读回", s == 200 and now_a["budgetWarnPct"] == 75, (s, now_a))
    ok(call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "alerts": a0}))

    print("② 制造凭证生成失败 → 扫描出预警")
    set_account_key("")
    claim = new_claim("预警测试")
    check("报销单审批通过", claim["status"] == "approved", claim["status"])
    fl = next((f for f in failures() if f["docId"] == claim["id"]), None)
    check("凭证失败清单里有该单据", fl is not None)
    scan = ok(call("POST", "/finance/alerts/scan", T["wangwu"], {}))
    check("扫描返回各规则条数与 failedRules", set(scan["rules"]) >= {"voucher_failure", "reconcile", "cash_gap", "budget", "plan_overdue", "fx_pending"} and isinstance(scan["failedRules"], list), scan)
    print(f"    扫描结果:{scan}")
    check("没有规则执行失败", scan["failedRules"] == [], scan["failedRules"])
    check("voucher_failure 至少 1 条", scan["rules"]["voucher_failure"] >= 1, scan["rules"])
    al = find_alert(claim["id"])
    check("出现 voucher_failure 预警(open,带单据)", bool(al) and al["status"] == "open" and al["docType"] == "expense_claim" and al["key"] == f"expense_claim:{claim['id']}", al)
    check("新失败级别为 warn(未超过阈值天数)", bool(al) and al["level"] == "warn", al and al["level"])
    check("标题 / 内容有文字", bool(al) and bool(al["title"]) and bool(al["content"]), al)
    check("带单据跳转路由", bool(al) and bool(al["route"]), al and al["route"])
    scan2 = ok(call("POST", "/finance/alerts/scan", T["wangwu"], {}))
    again = [a for a in alerts(rule="voucher_failure")["list"] if a["docId"] == claim["id"]]
    check("重复扫描不重复建预警", len(again) == 1 and scan2["created"] == 0, (len(again), scan2))
    cnt = alerts()["counts"]
    check("计数含各级别 open 数", all(k in cnt for k in ("critical", "warn", "info")) and cnt["warn"] >= 1, cnt)
    check("按 status / level / rule 过滤", all(a["rule"] == "voucher_failure" and a["status"] == "open" and a["level"] == "warn" for a in alerts(rule="voucher_failure", status="open", level="warn")["list"]))
    s, r = call("GET", "/finance/alerts?level=bogus", T["wangwu"])
    check("非法 level 参数 → 400", s == 400, s)

    print("③ 提醒发出通知")
    before_n = {n["id"] for n in unread_reminders()}
    sent = ok(call("PUT", "/reminders/run", T["sysadmin"], {"rule": "finance_alert"}))
    after = [n for n in unread_reminders() if n["id"] not in before_n]
    check("finance_alert 提醒发送条数 ≥ 1", sent.get("finance_alert", 0) >= 1, sent)
    check("财务(wangwu)收到该预警的站内通知", any(claim["docNo"] in (n.get("title") or "") for n in after), [n["title"] for n in after][:5])
    sent2 = ok(call("PUT", "/reminders/run", T["sysadmin"], {"rule": "finance_alert"}))
    check("同一预警一天内不重复提醒(去重)", not any(claim["docNo"] in (n.get("title") or "") for n in [x for x in unread_reminders() if x["id"] not in before_n and x not in after]), sent2)
    rules = {r["code"] for r in ok(call("GET", "/reminders/rules", T["sysadmin"]))}
    check("提醒规则里注册了 finance_alert / finance_digest", {"finance_alert", "finance_digest"} <= rules, rules)

    print("④ 确认 / 关闭 / 重开流转")
    s, r = call("PUT", f"/finance/alerts/{al['id']}/ack", T["wangwu"], {"note": "已知,处理中"})
    check("确认 → ack,带备注与处理人", s == 200 and r["data"]["status"] == "ack" and r["data"]["note"] == "已知,处理中" and bool(r["data"]["handledBy"]), (s, r))
    s, r = call("PUT", f"/finance/alerts/{al['id']}/ack", T["wangwu"], {})
    check("已确认的不能再确认 → 400", s == 400, (s, r.get("message")))
    s, r = call("PUT", f"/finance/alerts/{al['id']}/close", T["wangwu"], {"note": "手工关闭"})
    check("关闭 → closed,有关闭时间与备注", s == 200 and r["data"]["status"] == "closed" and r["data"]["closedAt"] and r["data"]["note"] == "手工关闭", (s, r))
    s, r = call("PUT", f"/finance/alerts/{al['id']}/close", T["wangwu"], {})
    check("已关闭的不能再关闭 → 400", s == 400, s)
    ok(call("POST", "/finance/alerts/scan", T["wangwu"], {}))
    cur = find_alert(claim["id"])
    check("人工关闭后条件仍在,再扫描保持关闭(不反复打扰)", bool(cur) and cur["status"] == "closed" and cur["note"] == "手工关闭", cur)
    s, r = call("PUT", f"/finance/alerts/{al['id']}/reopen", T["wangwu"])
    check("重开 → open,关闭时间清空", s == 200 and r["data"]["status"] == "open" and r["data"]["closedAt"] is None, (s, r))
    s, r = call("PUT", f"/finance/alerts/{al['id']}/reopen", T["wangwu"])
    check("open 状态不能重开 → 400", s == 400, s)
    s, r = call("PUT", "/finance/alerts/not-exist/ack", T["wangwu"], {})
    check("不存在的预警 → 404", s == 404, s)
    s, r = call("PUT", f"/finance/alerts/{al['id']}/ack", T["wangwu"], {"note": "x" * 600})
    check("备注超长被拒 → 400", s == 400, s)
    ok(call("PUT", f"/finance/alerts/{al['id']}/ack", T["wangwu"], {"note": "保持确认"}))
    ok(call("POST", "/finance/alerts/scan", T["wangwu"], {}))
    cur = find_alert(claim["id"])
    check("已确认的预警再扫描仍保持 ack(级别没升高)", bool(cur) and cur["status"] == "ack", cur and cur["status"])
    n_audit = sql(f"select count(*) from \"AuditLog\" where action like 'finance.alert.%' and detail->>'id' = '{al['id']}'")
    check("确认 / 关闭 / 重开写入审计日志(≥ 4 条)", int(n_audit or 0) >= 4, n_audit)

    print("⑤ 条件消失 → 自动关闭")
    set_account_key(orig_code)
    r1 = ok(call("POST", "/finance/vouchers/failures/retry", T["wangwu"], {"ids": [fl["id"]]}))
    check("还原科目后重试成功", r1["ok"] >= 1, r1)
    scan3 = ok(call("POST", "/finance/alerts/scan", T["wangwu"], {}))
    cur = next((a for a in alerts(rule="voucher_failure")["list"] if a["docId"] == claim["id"]), None)
    check("扫描后预警自动关闭,备注「条件已消失,自动关闭」", bool(cur) and cur["status"] == "closed" and cur["note"] == "条件已消失,自动关闭", cur)
    check("扫描结果 closed ≥ 1", scan3["closed"] >= 1, scan3)

    print("⑥ 每日摘要")
    d = ok(call("POST", "/finance/alerts/digest", T["wangwu"], {}))
    check("重新生成摘要:text 非空,date = 今天,ai 为布尔", bool(d["text"]) and d["date"] and isinstance(d["ai"], bool), d)
    print(f"    摘要(ai={d['ai']}):{d['text'][:80]}")
    d2 = ok(call("GET", "/finance/alerts/digest", T["wangwu"]))
    check("读取摘要与刚生成的一致", d2 == d, d2)
    sent3 = ok(call("PUT", "/reminders/run", T["sysadmin"], {"rule": "finance_digest"}))
    check("finance_digest 提醒可运行(当天最多 1 次)", "finance_digest" in sent3, sent3)
finally:
    cur_key = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]["accounts"].get(ACCOUNT_KEY)
    if cur_key != orig_code:
        set_account_key(orig_code)
    try:
        ok(call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "alerts": orig_settings.get("alerts")}))
    except Exception as e:  # noqa: BLE001
        print(f"  ! 还原财务设置失败:{e}")
    print(f"清理完成:科目键 {ACCOUNT_KEY} = {orig_code}")

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
