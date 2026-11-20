#!/usr/bin/env python3
"""固定资产与折旧端到端测试(只用标准库)

用法:python3 scripts/asset-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。资产日期在 2026 年;结束时把本次生成的凭证作废、资产处置,不影响其他数据。
覆盖:资产卡片审批入账(银行 / 期初资产不生成凭证)→ 年限平均法(残值、期初累计折旧与已提月数、尾差)
      → 资产清单 → 计提折旧(管理费用 / 工程项目进合同履约成本、幂等)→ 处置(当月照提、处置凭证)→ 校验 → 权限。
"""
import json
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
created_vouchers = []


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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi", "zhangsan", "liushier"]}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
eng_project = next(p for p in ok(call("GET", "/masterdata/projects", T["wangwu"])) if p["kind"] == "engineering")["id"]


def approve_all(doc_id):
    for _ in range(5):
        moved = False
        for u in ["qianqi", "wangwu"]:
            st, d = call("GET", f"/biz/fixed_asset/{doc_id}", T[u])
            task = d["data"]["actions"]["approveTaskId"] if st == 200 else None
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def asset(body, submit=True):
    d = ok(call("GET", "/biz/fixed_asset/defaults", T["wangwu"]))
    d.update({"currency": "CNY", "rate": 1, "deptId": orgs["FIN"], **body})
    doc_id = ok(call("POST", "/biz/fixed_asset", T["wangwu"], d))["id"]
    if submit:
        ok(call("POST", f"/biz/fixed_asset/{doc_id}/submit", T["wangwu"], {}))
        approve_all(doc_id)
    return doc_id, ok(call("GET", f"/biz/fixed_asset/{doc_id}", T["wangwu"]))


def vouchers_of(keyword):
    return ok(call("GET", f"/finance/vouchers?keyword={urllib.request.quote(keyword)}&pageSize=50", T["wangwu"]))["items"]


def lines_for(period, doc_no):
    out = []
    for v in ok(call("GET", f"/finance/vouchers?keyword={urllib.request.quote('折旧 ' + period)}&pageSize=50", T["wangwu"]))["items"]:
        if v["status"] == "void":
            continue
        for l in ok(call("GET", f"/finance/vouchers/{v['id']}", T["wangwu"]))["lines"]:
            if doc_no in l["summary"]:
                out.append(l)
    return out


def reg(period, ids):
    r = ok(call("GET", f"/finance/assets/register?period={period}", T["wangwu"]))
    return r, {x["id"]: x for x in r["rows"] if x["id"] in ids}


print("① 资产卡片入账")
A1, a1 = asset({"docDate": "2026-01-15", "assetName": "测试笔记本电脑", "category": "electronic", "totalAmount": 12000, "salvageRate": 5, "usefulLifeMonths": 12, "fundingSource": "bank"})
check("资产卡片审批通过", a1["status"] == "approved", a1["status"])
vs = vouchers_of(a1["docNo"])
created_vouchers += [v["id"] for v in vs]
vd = ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"])) if vs else {"lines": []}
check("入账凭证:借 固定资产 12,000 贷 银行存款", any(l["accountCode"] == "1601" and float(l["debit"]) == 12000 for l in vd["lines"]) and any(l["accountCode"] == "1002" and float(l["credit"]) == 12000 for l in vd["lines"]), vd["lines"])
A2, a2 = asset({"docDate": "2023-05-10", "assetName": "测试旧设备(期初)", "category": "machinery", "totalAmount": 100000, "salvageRate": 0, "usefulLifeMonths": 60,
                "fundingSource": "opening", "openingAccumDep": 50000, "openingMonths": 30, "depStartPeriod": "2026-01"})
check("期初资产不生成入账凭证", a2["status"] == "approved" and not vouchers_of(a2["docNo"]))
A3, a3 = asset({"docDate": "2026-02-01", "assetName": "测试打印机", "category": "office", "totalAmount": 1000, "salvageRate": 0, "usefulLifeMonths": 7, "fundingSource": "bank"})
A5, a5 = asset({"docDate": "2026-01-20", "assetName": "测试挖掘机", "category": "machinery", "totalAmount": 240000, "salvageRate": 0, "usefulLifeMonths": 120, "fundingSource": "bank", "projectId": eng_project})
for d in (a3, a5):
    created_vouchers += [v["id"] for v in vouchers_of(d["docNo"])]
bad, _ = asset({"docDate": "2026-01-15", "assetName": "测试赊购", "category": "office", "totalAmount": 500, "usefulLifeMonths": 12, "fundingSource": "payable"}, submit=False)
st, res = call("POST", f"/biz/fixed_asset/{bad}/submit", T["wangwu"], {})
check("应付方式未填供应商不能提交", st == 400 and "供应商" in res.get("message", ""), res.get("message"))
ok(call("DELETE", f"/biz/fixed_asset/{bad}", T["wangwu"]))
bad, _ = asset({"docDate": "2026-01-15", "assetName": "测试超额", "category": "office", "totalAmount": 500, "usefulLifeMonths": 12, "fundingSource": "opening", "openingAccumDep": 600, "openingMonths": 3}, submit=False)
st, res = call("POST", f"/biz/fixed_asset/{bad}/submit", T["wangwu"], {})
check("期初累计折旧超过可提总额不能提交", st == 400, res.get("message"))
ok(call("DELETE", f"/biz/fixed_asset/{bad}", T["wangwu"]))

print("② 折旧计算与资产清单")
ids = {A1, A2, A3, A5}
r, rows = reg("2026-03", ids)
check("新资产:入账次月起提,月折旧 = 12,000 × 95% / 12 = 950;3 月末累计 1,900", rows[A1]["start"] == "2026-02" and rows[A1]["current"] == 950 and rows[A1]["accum"] == 1900 and rows[A1]["net"] == 10100, rows[A1])
check("期初资产:剩余 50,000 / 30 个月 = 1,666.67;累计 = 50,000 + 3 期", rows[A2]["current"] == 1666.67 and rows[A2]["accum"] == 55000.01, rows[A2])
check("期初资产最后一个月补齐尾差 1,666.57,提满 100,000", reg("2028-06", ids)[1][A2]["current"] == 1666.57 and reg("2028-06", ids)[1][A2]["accum"] == 100000)
r7, rows7 = reg("2026-09", ids)
check("7 个月的打印机:最后一月 142.84,净值 0,之后状态为提足", rows7[A3]["current"] == 142.84 and rows7[A3]["net"] == 0 and reg("2026-10", ids)[1][A3]["state"] == "done", rows7[A3])
check("入账当月不提折旧", reg("2026-01", ids)[1][A1]["current"] == 0 and reg("2026-01", ids)[1][A1]["state"] == "pending")

print("③ 计提折旧")
res = ok(call("POST", "/finance/assets/depreciation", T["wangwu"], {"period": "2026-03"}))
created_vouchers += res["ids"]
l1 = lines_for("2026-03", a1["docNo"])
check("管理用资产:借 管理费用-折旧费 950(部门)贷 累计折旧 950", any(l["accountCode"] == "6602.10" and float(l["debit"]) == 950 and l["deptId"] == orgs["FIN"] for l in l1)
      and any(l["accountCode"] == "1602" and float(l["credit"]) == 950 for l in l1), l1)
l5 = lines_for("2026-03", a5["docNo"])
check("工程项目上的设备:折旧进 合同履约成本-折旧(带项目)", any(l["accountCode"] == "5401.04" and float(l["debit"]) == 2000 and l["projectId"] == eng_project for l in l5), l5)
res2 = ok(call("POST", "/finance/assets/depreciation", T["wangwu"], {"period": "2026-03"}))
check("同一期间重复计提不会重复生成", res2["ids"] == [])
r, _ = reg("2026-03", ids)
check("资产清单显示本期折旧凭证", len(r["vouchers"]) >= 1)
check("没有可提折旧的期间给出提示", call("POST", "/finance/assets/depreciation", T["wangwu"], {"period": "1990-01"})[0] == 400)

print("④ 处置")
st, res = call("POST", f"/finance/assets/{A1}/dispose", T["wangwu"], {"date": "2025-12-31", "reason": "x"})
check("处置日期早于入账日期被拒绝", st == 400)
res = ok(call("POST", f"/finance/assets/{A1}/dispose", T["wangwu"], {"date": "2026-06-20", "reason": "屏幕损坏报废"}))
created_vouchers += res["ids"]
vd = ok(call("GET", f"/finance/vouchers/{res['ids'][0]}", T["wangwu"]))
L = {l["accountCode"]: l for l in vd["lines"]}
check("处置凭证:借 累计折旧 4,750(2-6 月)、固定资产清理 7,250 贷 固定资产 12,000",
      float(L["1602"]["debit"]) == 4750 and float(L["1606"]["debit"]) == 7250 and float(L["1601"]["credit"]) == 12000, vd["lines"])
check("处置当月照提且显示已处置,次月起不再出现在清单", reg("2026-06", ids)[1][A1]["current"] == 950 and reg("2026-06", ids)[1][A1]["state"] == "disposed" and A1 not in reg("2026-07", ids)[1])
check("已处置的不能再处置", call("POST", f"/finance/assets/{A1}/dispose", T["wangwu"], {"date": "2026-07-01", "reason": "x"})[0] == 400)
check("已入账的资产卡片不能修改", call("PUT", f"/biz/fixed_asset/{A2}", T["wangwu"], {**a2, "usefulLifeMonths": 99})[0] >= 400)

print("⑤ 权限")
check("普通员工看不到资产清单", call("GET", "/finance/assets/register?period=2026-03", T["zhangsan"])[0] == 403)
check("出纳不能计提折旧", call("POST", "/finance/assets/depreciation", T["liushier"], {"period": "2026-04"})[0] == 403)

# 清理:其余资产处置,本次生成的凭证全部作废
for aid in (A2, A3, A5):
    created_vouchers += ok(call("POST", f"/finance/assets/{aid}/dispose", T["wangwu"], {"date": "2026-04-30", "reason": "测试结束"}))["ids"]
for vid in created_vouchers:
    call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
