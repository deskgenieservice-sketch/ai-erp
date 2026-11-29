#!/usr/bin/env python3
"""合同智能审查 / HS 编码建议 / 汇率风险敞口 / 报关草稿 端到端测试(只用标准库)

用法:python3 scripts/ai-trade-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动(需是包含这批改动的新代码),并已跑过 trade-test(有已审批的外币销售合同)。
覆盖(不依赖大模型):汇率敞口结构与数学(取一笔外币合同手算差额)、报关草稿 xlsx(200 + 类型 + PK 头,缺 HS 时仍可导出且含提示)、
      无权限用户 403、不支持审查的单据类型被拒。
覆盖(依赖服务端 AI 配置):未配置时 contract-review / hs-suggest 返回 503 + 友好提示;已配置时断言返回结构。
"""
import io
import json
import sys
import time
import urllib.error
import urllib.request
import zipfile

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed, skipped = 0, 0, 0
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def call(method, path, token=None, body=None, raw=False, timeout=240):
    """raw=True 时返回 (状态码, 响应头 Content-Type, 原始字节)"""
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return (r.status, r.headers.get("Content-Type", ""), r.read()) if raw else (r.status, json.load(r))
    except urllib.error.HTTPError as e:
        data = e.read()
        return (e.code, e.headers.get("Content-Type", ""), data) if raw else (e.code, json.loads(data or b"{}"))


def ok(res):
    status, body = res
    if status >= 400:
        raise RuntimeError(f"HTTP {status}: {body.get('message')} {body.get('data')}")
    return body["data"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def skip(name):
    global skipped
    skipped += 1
    print(f"  - 跳过:{name}")


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"]
     for u in ["admin", "zhoushi", "sunjiu", "wangwu", "zhangsan", "zhengshiyi"]}
md = lambda p: ok(call("GET", f"/masterdata/{p}", T["sunjiu"]))

print("① 汇率风险敞口")
fx = ok(call("GET", "/analytics/fx-exposure", T["admin"]))
check("返回结构完整", all(k in fx for k in ["baseCurrency", "asOf", "byCurrency", "totalUnrealized", "detailCount", "details"]), list(fx))
check("按币种汇总字段齐全且不含本位币", all({"currency", "receivable", "payable", "net", "latestRate", "unrealized"} <= set(r) and r["currency"] != fx["baseCurrency"] for r in fx["byCurrency"]), fx["byCurrency"][:2])
check("净敞口 = 应收 − 应付", all(abs(r["net"] - (r["receivable"] - r["payable"])) < 0.02 for r in fx["byCurrency"]))
check("币种按净敞口绝对值降序", [abs(r["net"]) for r in fx["byCurrency"]] == sorted((abs(r["net"]) for r in fx["byCurrency"]), reverse=True))
check("明细不超过 200 条且按金额降序", len(fx["details"]) <= 200 and [d["amount"] for d in fx["details"]] == sorted((d["amount"] for d in fx["details"]), reverse=True))
if fx["detailCount"] <= 200:
    check("币种汇总 = 明细合计(应收)", all(abs(r["receivable"] - sum(d["amount"] for d in fx["details"] if d["currency"] == r["currency"] and d["direction"] == "receivable")) < 0.05 for r in fx["byCurrency"]))
check("合计未实现损益 = 各币种之和", abs(fx["totalUnrealized"] - sum(r["unrealized"] for r in fx["byCurrency"])) < 0.05)

# 取一笔外币销售合同手算:敞口 = 合同金额 − 已收款;差额 = 敞口 ×(最新汇率 − 单据汇率)
scs = ok(call("GET", "/biz/sales_contract?scope=all&status=approved&pageSize=200", T["zhoushi"]))["items"]
# 取未收余额最大的一张:明细只返回金额最大的 200 条,测试数据多了以后随便取一张可能落在 200 条之外
open_scs = [s for s in scs if s["currency"] != fx["baseCurrency"] and float(s["totalAmount"]) - float(s.get("receivedAmount") or 0) > 0.005]
cand = max(open_scs, key=lambda s: float(s["totalAmount"]) - float(s.get("receivedAmount") or 0), default=None)
if not cand:
    skip("没有未收完款的外币销售合同(先跑 trade-test.py)")
else:
    row = next((d for d in fx["details"] if d["docType"] == "sales_contract" and d["docId"] == cand["id"]), None)
    check("该合同出现在明细里(应收)", row is not None and row["direction"] == "receivable", cand["docNo"])
    if row:
        exposure = float(cand["totalAmount"]) - float(cand.get("receivedAmount") or 0)
        check("敞口金额 = 合同金额 − 已收款", abs(row["amount"] - exposure) < 0.02, (row["amount"], exposure))
        check("单据汇率与合同一致", abs(row["docRate"] - float(cand["rate"])) < 1e-6, (row["docRate"], cand["rate"]))
        expect = exposure * (row["latestRate"] - row["docRate"])
        check("本位币差额 = 敞口 ×(最新汇率 − 单据汇率)", abs(row["baseDiff"] - expect) < 0.02, (row["baseDiff"], expect))
        check("应收的未实现损益与差额同号同值", abs(row["unrealized"] - row["baseDiff"]) < 0.02)
check("非超级管理员(库管员)看板 403", call("GET", "/analytics/fx-exposure", T["zhengshiyi"])[0] == 403)
# 11-28「数据」空间:公司领导角色默认带看数权限,无数据权限的普通员工才 403
check("普通员工看汇率敞口看板 403", call("GET", "/analytics/fx-exposure", T["zhangsan"])[0] == 403)

print("② 报关单草稿")
wh = {w["code"]: w["id"] for w in md("warehouses")}
partner = {p["code"]: p["id"] for p in md("partners")}
tag = str(int(time.time()))
created_items, dn_id = [], None
try:
    # 造两个物料:一个有 HS,一个缺 HS,再建发货单草稿(不提交、不动库存)
    for suffix, hs in (("A", "7213.91"), ("B", None)):
        it = ok(call("POST", "/masterdata/admin/item", T["wangwu"], {
            "code": "", "nameZh": f"报关测试物料{tag}{suffix}", "nameEn": f"Customs Test {tag}{suffix}", "uom": "吨", "hsCode": hs,
        }))
        created_items.append(it["id"])
    d = ok(call("GET", "/biz/delivery_note/defaults", T["sunjiu"]))
    d.update({"docDate": "2026-11-19", "currency": "USD", "warehouseId": wh["WH-TJ"], "customerId": partner["C-NG-001"],
              "destPort": "Lagos Apapa", "blNo": f"TEST{tag}", "vessel": "TEST VESSEL V.1",
              "lines": [{"itemId": created_items[0], "qty": 10, "price": 650}, {"itemId": created_items[1], "qty": 5, "price": 30}]})
    dn_id = ok(call("POST", "/biz/delivery_note", T["sunjiu"], d))["id"]

    status, ctype, data = call("GET", f"/trade/delivery-notes/{dn_id}/customs-draft", T["sunjiu"], raw=True)
    check("缺 HS 时仍可导出:200 + spreadsheet + PK 头", status == 200 and "spreadsheetml" in ctype and data[:2] == b"PK", (status, ctype))
    if status == 200:
        zf = zipfile.ZipFile(io.BytesIO(data))
        strings = zf.read("xl/sharedStrings.xml").decode("utf8")
        check("含「1 行缺 HS 编码」顶部提示", "1 行缺 HS 编码" in strings)
        check("含明细与汇总两张表", "xl/worksheets/sheet1.xml" in zf.namelist() and "xl/worksheets/sheet2.xml" in zf.namelist())
        check("表头含目的港 / 提单号 / 币种", all(x in strings for x in ["Lagos Apapa", f"TEST{tag}", "USD"]))
        check("HS 编码与原产国出现在表里", "7213.91" in strings and "中国" in strings)
    status, ctype, data = call("GET", f"/trade/delivery-notes/{dn_id}/customs-draft?origin=Vietnam", T["sunjiu"], raw=True)
    check("可通过参数改原产国", status == 200 and b"Vietnam" in zipfile.ZipFile(io.BytesIO(data)).read("xl/sharedStrings.xml"))
    check("不存在的发货单 404", call("GET", "/trade/delivery-notes/not-exist/customs-draft", T["sunjiu"], raw=True)[0] in (403, 404))
    check("无发货单权限的用户 403", call("GET", f"/trade/delivery-notes/{dn_id}/customs-draft", T["zhangsan"], raw=True)[0] == 403)
finally:
    # 清理造出的草稿与物料
    if dn_id:
        call("DELETE", f"/biz/delivery_note/{dn_id}", T["sunjiu"])
    for i in created_items:
        call("DELETE", f"/masterdata/admin/item/{i}", T["wangwu"])

print("③ 合同智能审查 / HS 建议(权限与结构)")
ai = ok(call("GET", "/ai/status", T["zhoushi"]))
# 取任一份有 aiReview 标记的合同
meta = ok(call("GET", "/biz/sales_contract/meta", T["sunjiu"]))
check("销售合同 meta 带 aiReview = trade_sale", meta.get("aiReview") == "trade_sale", meta.get("aiReview"))
check("采购订单 meta 带 aiReview = trade_purchase", ok(call("GET", "/biz/purchase_order/meta", T["sunjiu"])).get("aiReview") == "trade_purchase")
check("工程主合同 / 分包合同带 aiReview", ok(call("GET", "/biz/main_contract/meta", T["zhoushi"])).get("aiReview") == "construction"
      and ok(call("GET", "/biz/sub_contract/meta", T["zhoushi"])).get("aiReview") == "subcontract")
check("报价单不带 aiReview", ok(call("GET", "/biz/quotation/meta", T["sunjiu"])).get("aiReview") is None)

# 业务员只能看自己的合同,取他自己可见的一份
mine = ok(call("GET", "/biz/sales_contract?scope=all&pageSize=1", T["sunjiu"]))["items"]
sc_id = mine[0]["id"] if mine else None
check("无权限用户审查合同 403", call("POST", "/ai/contract-review", T["zhengshiyi"], {"docType": "sales_contract", "docId": sc_id or "x"})[0] == 403)
check("无权限用户保存审查结果 403", call("POST", "/ai/contract-review/save", T["zhengshiyi"], {"docType": "sales_contract", "docId": sc_id or "x", "result": {"summary": "x", "items": []}})[0] == 403)
check("不支持审查的单据类型被拒", call("POST", "/ai/contract-review", T["sunjiu"], {"docType": "quotation", "docId": sc_id or "x"})[0] in (403, 404))
check("无权限用户请求 HS 建议 403", call("POST", "/ai/hs-suggest", T["zhengshiyi"], {"nameZh": "螺纹钢"})[0] == 403)
check("HS 建议缺品名 400", call("POST", "/ai/hs-suggest", T["sunjiu"], {"nameZh": ""})[0] == 400)
check("审查结果保存的 result 校验(风险等级非法 400)", call("POST", "/ai/contract-review/save", T["sunjiu"], {
    "docType": "sales_contract", "docId": sc_id or "x", "result": {"summary": "x", "items": [{"clause": "c", "risk": "bogus", "finding": "f", "suggestion": "s"}]}})[0] == 400)

if not ai.get("configured"):
    st, body = call("POST", "/ai/hs-suggest", T["sunjiu"], {"nameZh": "螺纹钢", "spec": "HRB400 20mm"})
    check("未配置 AI:HS 建议返回 503 + 友好提示", st == 503 and "AI" in body.get("message", ""), (st, body.get("message")))
    if sc_id:
        st, body = call("POST", "/ai/contract-review", T["sunjiu"], {"docType": "sales_contract", "docId": sc_id})
        check("未配置 AI:合同审查返回 503 + 友好提示", st == 503 and "AI" in body.get("message", ""), (st, body.get("message")))
    else:
        skip("没有销售合同,无法测未配置时的合同审查")
else:
    r = ok(call("POST", "/ai/hs-suggest", T["sunjiu"], {"nameZh": "螺纹钢", "nameEn": "Rebar", "spec": "HRB400 20mm"}))
    check("HS 建议:最多 3 条,编码格式合法", len(r["candidates"]) <= 3 and all(__import__("re").match(r"^\d{4}(\.?\d{2}){1,3}$", c["code"]) for c in r["candidates"]), r)
    check("HS 建议:置信度 0-1 且带免责说明", all(0 <= c["confidence"] <= 1 for c in r["candidates"]) and r["notice"]["zh"] and r["notice"]["en"], r)
    if sc_id:
        r = ok(call("POST", "/ai/contract-review", T["sunjiu"], {"docType": "sales_contract", "docId": sc_id}))
        check("合同审查:有总评,条目 ≤ 40 且字段合法", bool(r["summary"]) and len(r["items"]) <= 40
              and all(i["risk"] in ("high", "medium", "low", "missing") and i["clause"] and i["finding"] is not None for i in r["items"]), r)
        saved = ok(call("POST", "/ai/contract-review/save", T["sunjiu"], {"docType": "sales_contract", "docId": sc_id, "result": {"summary": r["summary"], "items": r["items"]}}))
        check("保存后讨论里出现审查记录", any("合同条款智能审查" in c["content"] for c in ok(call("GET", f"/docs/sales_contract/{sc_id}/comments", T["sunjiu"]))), saved)
    else:
        skip("没有销售合同,无法测合同审查")

print(f"\n通过 {passed},失败 {failed},跳过 {skipped}")
sys.exit(1 if failed else 0)
