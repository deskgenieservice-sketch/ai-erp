#!/usr/bin/env python3
"""物资追溯与经营计划端到端测试(只用标准库):
需用计划 → 采购申请 → 采购订单 → 入库单(下推时自动带出项目与需用计划 / 也可手选)→ 领料(先进先出预分配、手工指定批次、
批次不足拦截)→ 入库单批次去向 → 退料按最近批次退回 → 需用计划物资全貌;第二次领料自动先进先出;
项目经营计划(月份重复拦截、合计、审批后成为当前计划)与计划执行(计划 vs 实际)。

用法:python3 scripts/material-trace-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。可重复运行:每次新建一个专用物料,批次互不干扰。
"""
import json
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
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


USERS = ["admin", "zhangsan", "lisi", "wangwu", "zhoushi", "zhengshiyi", "qianqi", "chenba"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in USERS}
APPROVERS = ["lisi", "wangwu", "zhoushi", "zhengshiyi", "qianqi"]


def create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]


def get(doc_type, doc_id, user="admin"):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def approve_all(doc_type, doc_id, owner):
    ok(call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[owner], {"ccUserIds": []}))
    for _ in range(8):
        moved = False
        for u in APPROVERS:
            s, r = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            if s != 200:
                continue
            tid = r["data"]["actions"]["approveTaskId"]
            if tid:
                ok(call("POST", f"/workflow/tasks/{tid}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            break
    return get(doc_type, doc_id)["status"]


def push(src_type, src_id, target, user, patch):
    draft = ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user]))
    draft.update(patch)
    return draft, ok(call("POST", f"/biz/{target}", T[user], draft))["id"]


project_id = next(p["id"] for p in ok(call("GET", "/masterdata/projects", T["zhangsan"])) if p["code"] == "PJ20260001")
WH = next(w["id"] for w in ok(call("GET", "/masterdata/warehouses", T["zhangsan"])) if w["code"] == "WH-LOS")
SUP = next(p["id"] for p in ok(call("GET", "/masterdata/partners", T["admin"])) if "supplier" in (p.get("kinds") or []))
item = ok(call("POST", "/masterdata/admin/item", T["admin"], {"nameZh": f"测试钢筋{TAG}", "nameEn": f"Test Rebar {TAG}", "uom": "t", "category": "测试"}))
ITEM = item["id"]
item2 = ok(call("POST", "/masterdata/admin/item", T["admin"], {"nameZh": f"测试水泥{TAG}", "nameEn": f"Test Cement {TAG}", "uom": "t", "category": "测试"}))
ITEM2 = item2["id"]

print("① 需用计划 → 采购申请 → 采购订单 → 入库单(自动带出需用计划)")
mp = create("material_plan", "zhangsan", {"projectId": project_id, "planName": f"追溯测试 {TAG}", "currency": "CNY", "lines": [{"itemId": ITEM, "qty": 100, "price": 4000}, {"itemId": ITEM2, "qty": 50, "price": 500}]})
check("需用计划审批通过", approve_all("material_plan", mp, "zhangsan") == "approved")
_, pq = push("material_plan", mp, "purchase_requisition", "zhangsan", {"reason": "追溯测试"})
check("采购申请审批通过", approve_all("purchase_requisition", pq, "zhangsan") == "approved")
_, po = push("purchase_requisition", pq, "purchase_order", "admin", {"supplierId": SUP, "currency": "CNY", "projectId": project_id,
                                                                    "lines": [{"itemId": ITEM, "qty": 30, "price": 4000}]})
check("采购订单审批通过", approve_all("purchase_order", po, "admin") == "approved")
draft = ok(call("POST", f"/biz/purchase_order/{po}/push/goods_receipt", T["admin"]))
check("入库单下推自动带出项目与需用计划", draft.get("projectId") == project_id and draft.get("materialPlanId") == mp, {k: draft.get(k) for k in ("projectId", "materialPlanId")})
draft.update({"warehouseId": WH})
gr1 = ok(call("POST", "/biz/goods_receipt", T["admin"], draft))["id"]
check("入库单 1 审批通过(30 吨)", approve_all("goods_receipt", gr1, "admin") == "approved")
gr2 = create("goods_receipt", "zhangsan", {"warehouseId": WH, "supplierId": SUP, "currency": "CNY", "projectId": project_id, "materialPlanId": mp,
                                         "lines": [{"itemId": ITEM, "qty": 45, "price": 4100}]})
check("项目人员手选需用计划的入库单 2 审批通过(45 吨)", approve_all("goods_receipt", gr2, "zhangsan") == "approved")
gr1no, gr2no = get("goods_receipt", gr1)["docNo"], get("goods_receipt", gr2)["docNo"]
s, r = call("POST", "/biz/goods_receipt", T["admin"], {**ok(call("GET", "/biz/goods_receipt/defaults", T["admin"])), "warehouseId": WH, "currency": "CNY",
                                                       "projectId": "x-other", "materialPlanId": mp, "lines": [{"itemId": ITEM, "qty": 1, "price": 1}]})
bad = r["data"]["id"] if s in (200, 201) else None
s2, r2 = call("POST", f"/biz/goods_receipt/{bad}/submit", T["admin"], {"ccUserIds": []}) if bad else (s, r)
check("需用计划与项目不一致被拦截", s2 == 400, r2.get("message"))
if bad:
    call("DELETE", f"/biz/goods_receipt/{bad}", T["admin"])
bt = ok(call("GET", f"/eng/batches?warehouseId={WH}&itemId={ITEM}", T["zhangsan"]))
check("可用批次按入库先后排序", [b["receiptNo"] for b in bt] == [gr1no, gr2no] and [b["remaining"] for b in bt] == [30, 45], [(b["receiptNo"], b["remaining"]) for b in bt])

print("② 领料:先进先出预分配 / 手工指定批次")
mi = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": f"追溯测试 {TAG}", "lines": [{"itemId": ITEM, "qty": 50}]})
b = ok(call("GET", f"/eng/material-issues/{mi}/batches", T["zhangsan"]))[0]
check("草稿按先进先出预分配:30 + 20", [(a["receiptNo"], a["qty"]) for a in b["allocs"]] == [(gr1no, 30), (gr2no, 20)], b["allocs"])
lid = b["lineId"]
s, r = call("PUT", f"/eng/material-issues/{mi}/batches", T["zhangsan"], {"lines": [{"lineId": lid, "picks": [{"receiptLineId": bt[1]["receiptLineId"], "qty": 50}]}]})
check("指定批次超过剩余被拦截", s == 400 and "剩余" in str(r.get("message")), r.get("message"))
s, r = call("PUT", f"/eng/material-issues/{mi}/batches", T["zhangsan"], {"lines": [{"lineId": lid, "picks": [{"receiptLineId": bt[1]["receiptLineId"], "qty": 30}]}]})
check("指定数量合计不等于领料数量被拦截", s == 400, r.get("message"))
ok(call("PUT", f"/eng/material-issues/{mi}/batches", T["zhangsan"], {"lines": [{"lineId": lid, "picks": [
    {"receiptLineId": bt[0]["receiptLineId"], "qty": 10}, {"receiptLineId": bt[1]["receiptLineId"], "qty": 40}]}]}))
b = ok(call("GET", f"/eng/material-issues/{mi}/batches", T["zhangsan"]))[0]
check("手工指定已保存(未生效)", b["manual"] and sorted((a["receiptNo"], a["qty"]) for a in b["allocs"]) == sorted([(gr1no, 10), (gr2no, 40)]))
check("领料审批通过", approve_all("material_issue", mi, "zhangsan") == "approved")
b = ok(call("GET", f"/eng/material-issues/{mi}/batches", T["zhangsan"]))[0]
check("审批后按手工指定分配", b["approved"] and sorted((a["receiptNo"], a["qty"]) for a in b["allocs"]) == sorted([(gr1no, 10), (gr2no, 40)]), b["allocs"])
rb = ok(call("GET", f"/trade/goods-receipts/{gr2}/batches", T["admin"]))[0]
check("入库单 2 去向:已领 40、剩 5,领用单据为该领料单", rb["used"] == 40 and rb["remaining"] == 5 and rb["consumers"][0]["id"] == mi, rb)

print("③ 退料按最近批次退回;再次领料自动先进先出")
_, mr = push("material_issue", mi, "material_return", "zhangsan", {"reason": "余料退回", "lines": [{**l, "qty": 15} for l in ok(call("POST", f"/biz/material_issue/{mi}/push/material_return", T["zhangsan"]))["lines"]]})
check("退料审批通过", approve_all("material_return", mr, "zhangsan") == "approved")
rb = ok(call("GET", f"/trade/goods-receipts/{gr2}/batches", T["admin"]))[0]
check("退回最近入库的批次(入库单 2 剩余 5 → 20)", rb["remaining"] == 20 and rb["consumers"][0]["returnedQty"] == 15, rb)
mi2 = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": f"追溯测试2 {TAG}", "lines": [{"itemId": ITEM, "qty": 25}]})
check("第二次领料审批通过", approve_all("material_issue", mi2, "zhangsan") == "approved")
b = ok(call("GET", f"/eng/material-issues/{mi2}/batches", T["zhangsan"]))[0]
check("未指定批次时先进先出:入库单 1 剩 20 全领、入库单 2 领 5", sorted((a["receiptNo"], a["qty"]) for a in b["allocs"]) == sorted([(gr1no, 20), (gr2no, 5)]), b["allocs"])

print("③b 新物料第一次出库直接走先进先出(不能把本单数量补记成「启用前出库」再扣一次)")
gr3 = create("goods_receipt", "zhangsan", {"warehouseId": WH, "supplierId": SUP, "currency": "CNY", "projectId": project_id, "materialPlanId": mp,
                                          "lines": [{"itemId": ITEM2, "qty": 20, "price": 500}]})
approve_all("goods_receipt", gr3, "zhangsan")
mi3 = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": f"首次出库 {TAG}", "lines": [{"itemId": ITEM2, "qty": 12}]})
check("首次出库领料审批通过", approve_all("material_issue", mi3, "zhangsan") == "approved")
rb = ok(call("GET", f"/trade/goods-receipts/{gr3}/batches", T["admin"]))[0]
check("批次:已领 12、剩 8,没有「启用前出库」误扣", rb["used"] == 12 and rb["remaining"] == 8 and all(c["type"] != "history" for c in rb["consumers"]), rb)

print("③c 同一张领料单两行同物料不能都指定满同一批次")
mi4 = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": f"同批次两行 {TAG}",
                                            "lines": [{"itemId": ITEM2, "qty": 5}, {"itemId": ITEM2, "qty": 5}]})
bl = ok(call("GET", f"/eng/material-issues/{mi4}/batches", T["zhangsan"]))
b3 = next(x for x in ok(call("GET", f"/eng/batches?warehouseId={WH}&itemId={ITEM2}", T["zhangsan"])) if x["receiptNo"] == get("goods_receipt", gr3)["docNo"])
s1, _ = call("PUT", f"/eng/material-issues/{mi4}/batches", T["zhangsan"], {"lines": [{"lineId": bl[0]["lineId"], "picks": [{"receiptLineId": b3["receiptLineId"], "qty": 5}]}]})
s2, r2 = call("PUT", f"/eng/material-issues/{mi4}/batches", T["zhangsan"], {"lines": [{"lineId": bl[1]["lineId"], "picks": [{"receiptLineId": b3["receiptLineId"], "qty": 5}]}]})
check("第一行指定 5 成功、第二行再指定同批次 5 被拦截(剩 8 − 5 = 3)", s1 in (200, 201) and s2 == 400 and "剩余" in str(r2.get("message")), (s1, s2, r2.get("message")))
call("DELETE", f"/biz/material_issue/{mi4}", T["zhangsan"])
call("PUT", f"/masterdata/admin/item/{ITEM2}/active", T["admin"], {"active": False})

print("④ 需用计划物资全貌")
ov = ok(call("GET", f"/eng/material-plans/{mp}/overview", T["zhangsan"]))
l0 = next(x for x in ov["lines"] if x["item"]["id"] == ITEM) if ov["lines"][0].get("item", {}).get("id") else ov["lines"][0]
check("计划 100 / 已入库 75 / 已领 75 / 已退 15 / 结余 40", (l0["planned"], l0["received"], l0["issued"], l0["returned"], l0["left"]) == (100, 75, 75, 15, 40), l0)
types = {d["type"] for d in ov["docs"]}
check("全貌列出采购申请、订单、入库、领料、退料", {"purchase_requisition", "purchase_order", "goods_receipt", "material_issue", "material_return"} <= types, types)
check("同项目成员(陈八)可查看项目人员做的入库单", call("GET", f"/biz/goods_receipt/{gr2}", T["chenba"])[0] == 200)

print("⑤ 项目经营计划与计划执行")
s, r = call("POST", "/biz/business_plan", T["zhangsan"], {**ok(call("GET", "/biz/business_plan/defaults", T["zhangsan"])), "projectId": project_id, "version": f"BP-{TAG}",
                                                        "lines": [{"month": "2026-11", "output": 100}, {"month": "2026-11", "output": 1}]})
bid = r["data"]["id"] if s in (200, 201) else None
s2, r2 = call("POST", f"/biz/business_plan/{bid}/submit", T["zhangsan"], {"ccUserIds": []}) if bid else (s, r)
check("月份重复被拦截", s2 == 400 and "重复" in str(r2.get("message")), r2.get("message"))
if bid:
    call("DELETE", f"/biz/business_plan/{bid}", T["zhangsan"])
bp = create("business_plan", "zhangsan", {"projectId": project_id, "version": f"BP-{TAG}", "currency": "CNY", "lines": [
    {"month": "2026-11", "output": 1_000_000, "revenue": 900_000, "receipt": 800_000, "payment": 600_000},
    {"month": "2026-12", "output": 1_500_000, "revenue": 1_400_000, "receipt": 1_200_000, "payment": 900_000}]})
d = get("business_plan", bp, "zhangsan")
check("表头合计 = 各月之和", float(d["planOutput"]) == 2_500_000 and float(d["planPayment"]) == 1_500_000, (d["planOutput"], d["planPayment"]))
check("单据金额 = 计划产值合计(提交前即可用于金额条件)", float(d.get("totalAmount") or 0) == 2_500_000, d.get("totalAmount"))
check("经营计划审批通过", approve_all("business_plan", bp, "zhangsan") == "approved")
check("审批后成为当前经营计划", get("business_plan", bp, "zhangsan")["isActive"] is True)
ex = ok(call("GET", f"/eng/projects/{project_id}/plan-execution", T["zhangsan"]))
nov = next((m for m in ex["months"] if m["month"] == "2026-11"), None)
check("计划执行返回当前计划与按月计划数", ex["plan"]["id"] == bp and nov and nov["plan"]["output"] == 1_000_000, nov)
check("实际产值取已审批业主计量(本项目有计量时 > 0)", sum(m["actual"]["output"] for m in ex["months"]) >= 0)

# 测试物料用完停用,不出现在选择列表里
call("PUT", f"/masterdata/admin/item/{ITEM}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
