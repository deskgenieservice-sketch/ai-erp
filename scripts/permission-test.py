#!/usr/bin/env python3
"""权限回归测试(只用标准库)

用法:python3 scripts/permission-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。
覆盖:功能权限、三员分立、数据范围(本人/本部门及下级/全部)、单据越权访问、
      检索与分析的数据权限、知识库/帮助中心、登录锁定、改密后旧令牌失效。
"""
import json
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
PWD = "Demo@123"
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def login(username, password=PWD):
    status, res = call("POST", "/auth/login", body={"username": username, "password": password})
    return res["data"]["token"] if status == 201 or status == 200 else None


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  ✓ {name}")
    else:
        failed += 1
        print(f"  ✗ {name}  {detail}")


def claims(token, scope="all"):
    return call("GET", f"/expense/claims?scope={scope}&pageSize=200", token)


T = {u: login(u) for u in ["admin", "sysadmin", "secadmin", "auditor", "zhangsan", "chenba", "lisi", "wangwu", "zhaoliu", "sunjiu", "zhoushi"]}

print("① 功能权限 / 三员分立")
check("系统管理员可管理用户", call("GET", "/iam/users", T["sysadmin"])[0] == 200)
check("系统管理员不能分配角色", call("PUT", "/iam/users/x/roles", T["sysadmin"], {"roleIds": []})[0] == 403)
check("系统管理员看不到审计日志", call("GET", "/iam/audit", T["sysadmin"])[0] == 403)
check("系统管理员看不到业务单据", claims(T["sysadmin"])[0] == 403)
check("安全管理员可定义角色", call("GET", "/iam/roles/meta", T["secadmin"])[0] == 200)
check("安全管理员不能维护用户", call("GET", "/iam/users", T["secadmin"])[0] == 403)
check("审计管理员可看审计日志", call("GET", "/iam/audit", T["auditor"])[0] == 200)
check("审计管理员不能改主题", call("PUT", "/system/theme", T["auditor"], {})[0] == 403)
check("普通员工不能看分析看板", call("GET", "/analytics/expense", T["zhangsan"])[0] == 403)
check("普通员工不能维护主数据", call("POST", "/masterdata/admin/item", T["zhangsan"], {})[0] == 403)

print("② 数据范围")
_, zs = claims(T["zhangsan"])
_, ls = claims(T["lisi"])
_, ww = claims(T["wangwu"])
_, zl = claims(T["zhaoliu"])
zs_ids = {c["id"] for c in zs["data"]["items"]}
users = {u["username"]: u for u in call("GET", "/masterdata/users", T["admin"])[1]["data"]}
orgs = {o["code"]: o["id"] for o in call("GET", "/masterdata/orgs", T["admin"])[1]["data"]}
check("员工只看到本人单据", all(c["claimantId"] == users["zhangsan"]["id"] or c["createdById"] == users["zhangsan"]["id"] for c in zs["data"]["items"]))
check("部门经理看到本部门及下级(含阿布贾项目部)", any(c["deptId"] == orgs["ENG-ABJ"] for c in ls["data"]["items"]))
check("部门经理看不到其他部门", all(c["deptId"] in (orgs["ENG"], orgs["ENG-ABJ"]) for c in ls["data"]["items"]))
check("贸易部经理只看到贸易部", all(c["deptId"] == orgs["TRD"] for c in zl["data"]["items"]))
check("财务看到全部", ww["data"]["total"] > ls["data"]["total"] and ww["data"]["total"] > zl["data"]["total"], f'{ww["data"]["total"]} vs {ls["data"]["total"]}')

print("③ 单据越权访问")
# 挑张三无权查看的下级部门单据(之前被 @ 过的单据张三已有查看权,跳过,保证脚本可重复执行)
candidates = [c for c in ls["data"]["items"] if c["deptId"] == orgs["ENG-ABJ"] and call("GET", f"/expense/claims/{c['id']}", T["zhangsan"])[0] == 403]
# 每次运行都会把一张单据 @ 给张三(授予查看权);演示单据用完时由陈八补建草稿
subject_id = next(a["code"] for a in call("GET", "/masterdata/expense-accounts", T["chenba"])[1]["data"] if a["isLeaf"] and not a["auxProject"])
while len(candidates) < 2:
    dflt = call("GET", "/expense/claims/defaults", T["chenba"])[1]["data"]
    _, res = call("POST", "/expense/claims", T["chenba"], {
        "docDate": dflt.get("docDate"), "deptId": dflt["deptId"], "claimantId": dflt["claimantId"], "attachmentCount": 0, "reason": "权限测试补建",
        "lines": [{"accountCode": subject_id, "currency": "CNY", "amount": 100, "description": "权限测试"}]})
    candidates.append({"id": res["data"]["id"], "deptId": orgs["ENG-ABJ"]})
chenba_claim, mention_claim = candidates[0], candidates[1]
check("员工打开他人单据 → 403", call("GET", f"/expense/claims/{chenba_claim['id']}", T["zhangsan"])[0] == 403)
check("部门经理打开下级部门单据 → 200", call("GET", f"/expense/claims/{chenba_claim['id']}", T["lisi"])[0] == 200)
check("员工看他人单据附件 → 403", call("GET", f"/attachments?docType=expense_claim&docId={chenba_claim['id']}", T["zhangsan"])[0] == 403)
check("员工对他人单据用 AI 审批助手 → 403", call("POST", "/ai/review", T["zhangsan"], {"docType": "expense_claim", "docId": chenba_claim["id"]})[0] == 403)

print("④ @提及授权")
call("POST", f"/docs/expense_claim/{mention_claim['id']}/comments", T["lisi"], {"content": "请张三协助核对票据", "mentionIds": [users["zhangsan"]["id"]]})
check("被 @ 后员工可以打开该单据", call("GET", f"/expense/claims/{mention_claim['id']}", T["zhangsan"])[0] == 200)
_, unread = call("GET", "/notifications/unread-count", T["zhangsan"])
check("被 @ 的人收到消息", unread["data"]["byKind"].get("mention", 0) >= 1)

print("⑤ 检索与分析的数据权限")
_, s_zs = call("GET", "/search?q=%E5%B7%AE%E6%97%85&scope=docs&limit=100", T["zhangsan"])
_, s_ww = call("GET", "/search?q=%E5%B7%AE%E6%97%85&scope=docs&limit=100", T["wangwu"])
check("检索结果按数据权限过滤", len(s_zs["data"]["docs"]) < len(s_ww["data"]["docs"]), f'{len(s_zs["data"]["docs"])} vs {len(s_ww["data"]["docs"])}')
check("部门经理能看分析看板(数据空间,按本部门范围)", call("GET", "/analytics/expense", T["lisi"])[0] == 200)
check("财务不能看分析看板(没有数据权限)", call("GET", "/analytics/expense", T["wangwu"])[0] == 403)
_, a_ad = call("GET", "/analytics/expense", T["admin"])
check("超级管理员可看分析看板", a_ad["data"]["kpi"]["totalAmount"] > 0)

print("⑥ 知识库 / 帮助中心")
_, h = call("POST", "/help/ask", T["zhangsan"], {"question": "怎么提交报销单"})
check("帮助中心检索到使用说明", len(h["data"]["sources"]) > 0)
check("审计管理员无 kb:view 不能查知识库", call("GET", "/kb/docs", T["auditor"])[0] == 403)
check("审计管理员仍可用帮助中心", call("GET", "/help/docs", T["auditor"])[0] == 200)

print("⑦ 账号安全")
for _ in range(5):
    call("POST", "/auth/login", body={"username": "sunjiu", "password": "wrong"})
check("连续 5 次密码错误后锁定", call("POST", "/auth/login", body={"username": "sunjiu", "password": PWD})[0] == 423)
call("POST", f"/iam/users/{users['sunjiu']['id']}/unlock", T["sysadmin"])
check("管理员解锁后可登录", login("sunjiu") is not None)
old = login("chenba")
status, res = call("POST", "/auth/change-password", old, {"oldPassword": PWD, "newPassword": "NewPass123"})
check("修改密码成功", status in (200, 201))
check("改密后旧令牌立即失效", call("GET", "/auth/me", old)[0] == 401)
new = res["data"]["token"]
call("POST", "/auth/change-password", new, {"oldPassword": "NewPass123", "newPassword": PWD})  # 还原
status, res = call("POST", f"/iam/users/{users['sunjiu']['id']}/reset-password", T["sysadmin"])
temp = res["data"]["tempPassword"]
t2 = login("sunjiu", temp)
check("重置密码后必须先改密", call("GET", "/expense/claims", t2)[0] == 403 and call("GET", "/auth/me", t2)[0] == 200)
call("POST", "/auth/change-password", t2, {"oldPassword": temp, "newPassword": PWD})  # 还原

print("⑨ 员工收款账户(敏感信息)")
pb = lambda who, whom: call("GET", f"/expense/claims/payee-bank/{users[whom]['id']}", T[who])[1]["data"]
# 收款卡可多张:本人 / 财务看完整卡号,其他人只看尾号(****1234),选卡不受影响
full_no = lambda r: bool(r["cards"]) and all(not c["accountNo"].startswith("****") for c in r["cards"])
check("员工能带出自己的收款卡(完整卡号)", full_no(pb("zhangsan", "zhangsan")))
check("员工看别人的收款卡只有尾号", all(c["accountNo"].startswith("****") for c in pb("zhangsan", "lisi")["cards"]) and pb("zhangsan", "lisi")["nameZh"] == "李四")
check("财务能带出员工的完整收款卡号", full_no(pb("wangwu", "zhangsan")))
check("公共人员下拉不含银行信息", all("bankAccount" not in u for u in users.values()))
d = call("GET", "/expense/claims/defaults", T["zhangsan"])[1]["data"]
check("新建报销单默认收款人是本人并带出账户", d["payeeName"] == "张三" and d["payeeAccount"])

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
