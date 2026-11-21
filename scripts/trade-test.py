#!/usr/bin/env python3
"""贸易业务链端到端测试(只用标准库)

用法:python3 scripts/trade-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行会新建一组单据(同时作为演示数据)。
覆盖:销售合同 → 采购订单(条件审批:超 50 万经总经理)→ 部分入库 → 发货(库存不足拦截)→ 收款(超额拦截)
      → 付款;执行量回写、库存台账、字段权限(库管看不到价格)、转办、Excel 导出、全局检索;
      出库成本移动加权平均(含外币入库、出清无尾差、发货凭证结转成本);
      报价单(有效期校验、预估毛利率、转销售合同、合同审批后报价标记已成交);
      采购询价比价(每物料一家中标、非最低价须说明理由、只计中标金额、按中标供应商逐个生成采购订单)。
"""
import json
import random
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return (r.status, r.read()) if raw else (r.status, json.load(r))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def ok(res):
    status, body = res
    if status >= 400:
        raise RuntimeError(f"HTTP {status}: {body.get('message')} {body.get('data')}")
    return body["data"]


def login(u):
    return ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def approve_all(doc_type, doc_id, approvers):
    """按顺序让审批人处理各自的待办,返回实际经过的节点数"""
    steps = 0
    for u in approvers:
        d = ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[u]))
        task = d["actions"]["approveTaskId"]
        if not task:
            continue
        ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
        steps += 1
    return steps


def push(src_type, src_id, target, token, patch):
    """下推:取服务端预填的新单据,补全字段后保存(带 _source,服务端自动关联)"""
    draft = ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", token))
    draft.update(patch)
    return draft, ok(call("POST", f"/biz/{target}", token, draft))["id"]


def save(doc_type, doc_id, token, patch):
    d = ok(call("GET", f"/biz/{doc_type}/{doc_id}", token))
    d.update(patch)
    ok(call("PUT", f"/biz/{doc_type}/{doc_id}", token, d))
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", token))


T = {u: login(u) for u in ["sunjiu", "zhaoliu", "wangwu", "zhoushi", "zhengshiyi", "zhangsan"]}
md = lambda p: ok(call("GET", f"/masterdata/{p}", T["sunjiu"]))
partner = {p["code"]: p["id"] for p in md("partners")}
item = {i["code"]: i["id"] for i in md("items")}
wh = {w["code"]: w["id"] for w in md("warehouses")}
REBAR, CEMENT = item["M-STL-001"], item["M-CEM-001"]
projects = {p["code"]: p["id"] for p in md("projects")}
TRADE_PJ = projects["PJ20260003"]  # 所有合同必须归属一个 PJ 项目

print("① 销售合同")
defaults = ok(call("GET", "/biz/sales_contract/defaults", T["sunjiu"]))
sc = ok(call("POST", "/biz/sales_contract", T["sunjiu"], {
    "docDate": "2026-11-19", "deptId": defaults["deptId"], "ownerId": defaults["ownerId"],
    "currency": "USD", "customerId": partner["C-NG-001"], "projectId": TRADE_PJ, "contractNo": "FCDA-2026-118", "incoterm": "CIF",
    "paymentTerm": "30% T/T 预付,70% 见提单副本", "destPort": "Lagos Apapa", "deliveryDate": "2026-12-31",
    "lines": [{"itemId": REBAR, "qty": 100, "price": 650}, {"itemId": CEMENT, "qty": 2000, "price": 9.5}],
}))
sc_id = sc["id"]
d = ok(call("GET", f"/biz/sales_contract/{sc_id}", T["sunjiu"]))
check("合同金额服务端重算 = 84,000.00 USD", d["totalAmount"] == "84000", d["totalAmount"])
ok(call("POST", f"/biz/sales_contract/{sc_id}/submit", T["sunjiu"], {}))
steps = approve_all("sales_contract", sc_id, ["zhaoliu", "zhoushi"])
d = ok(call("GET", f"/biz/sales_contract/{sc_id}", T["sunjiu"]))
check("合同 59.6 万本位币 < 100 万,只经部门负责人 1 个节点", steps == 1 and d["status"] == "approved", f"steps={steps} status={d['status']}")
check("审批通过生成合同编码 CT", str(d.get("contractCode") or "").startswith("CT"), d.get("contractCode"))

print("② 下推采购订单(条件审批)")
draft = ok(call("POST", f"/biz/sales_contract/{sc_id}/push/purchase_order", T["sunjiu"]))
check("下推预填明细与来源合同", len(draft["lines"]) == 2 and draft["contractId"] == sc_id and draft["_source"]["id"] == sc_id)
draft["lines"][0]["price"], draft["lines"][1]["price"] = 4500, 28
draft["supplierId"] = partner["S-CN-001"]
po_id = ok(call("POST", "/biz/purchase_order", T["sunjiu"], draft))["id"]
po = ok(call("GET", f"/biz/purchase_order/{po_id}", T["sunjiu"]))
check("采购金额 506,000 CNY", po["totalAmount"] == "506000", po["totalAmount"])
ok(call("POST", f"/biz/purchase_order/{po_id}/submit", T["sunjiu"], {}))
steps = approve_all("purchase_order", po_id, ["zhaoliu", "wangwu", "zhoushi"])
check("超 50 万触发总经理节点:共 3 个节点", steps == 3, f"steps={steps}")
check("采购订单已完成", ok(call("GET", f"/biz/purchase_order/{po_id}", T["sunjiu"]))["status"] == "approved")

print("③ 部分入库 + 库存台账 + 字段权限")
draft = ok(call("POST", f"/biz/purchase_order/{po_id}/push/goods_receipt", T["sunjiu"]))
draft.update({"warehouseId": wh["WH-TJ"], "lines": [dict(draft["lines"][0], qty=60)]})  # 钢筋到货 60 吨,水泥未到
gr_id = ok(call("POST", "/biz/goods_receipt", T["sunjiu"], draft))["id"]
ok(call("POST", f"/biz/goods_receipt/{gr_id}/submit", T["sunjiu"], {}))
approve_all("goods_receipt", gr_id, ["zhaoliu"])
po = ok(call("GET", f"/biz/purchase_order/{po_id}", T["sunjiu"]))
check("采购订单行已入库回写 60", float(po["lines"][0]["receivedQty"]) == 60)
stock = ok(call("GET", f"/trade/stock?itemId={REBAR}&warehouseId={wh['WH-TJ']}", T["sunjiu"]))
base_stock = float(stock[0]["qty"]) if stock else 0
check("库存台账增加(天津仓钢筋 ≥ 60)", base_stock >= 60, base_stock)
keeper_view = ok(call("GET", f"/biz/goods_receipt/{gr_id}", T["zhengshiyi"]))
check("库管员能看入库单,但单价/金额被隐藏", keeper_view["lines"][0]["price"] is None and keeper_view["totalAmount"] is None)
check("库管员看不到采购订单(无功能权限)", call("GET", "/biz/purchase_order", T["zhengshiyi"])[0] == 403)

print("④ 发货(库存不足拦截)")
draft = ok(call("POST", f"/biz/sales_contract/{sc_id}/push/delivery_note", T["sunjiu"]))
# 先从没有该物料库存的仓库发货,验证库存不足拦截(与运行次数、其他测试留下的库存无关):找一个钢筋 < 50 的仓,没有就临时建一个
def rebar_qty(w):
    r = ok(call("GET", f"/trade/stock?itemId={REBAR}&warehouseId={w}", T["sunjiu"]))
    return float(r[0]["qty"]) if r else 0.0
empty_wh = next((w for w in wh.values() if rebar_qty(w) < 50), None)
temp_wh = None
if empty_wh is None:
    temp_wh = ok(call("POST", "/masterdata/admin/warehouse", T["wangwu"], {"code": "", "nameZh": f"空仓测试{random.randint(1000, 9999)}", "nameEn": "Empty WH test"}))["id"]
    empty_wh = temp_wh
draft.update({"warehouseId": empty_wh, "blNo": "COSU6281935", "vessel": "COSCO LAGOS V.118E", "lines": [dict(draft["lines"][0], qty=50)]})
dn_id = ok(call("POST", "/biz/delivery_note", T["sunjiu"], draft))["id"]
dn = ok(call("GET", f"/biz/delivery_note/{dn_id}", T["sunjiu"]))
status, res = call("POST", f"/biz/delivery_note/{dn_id}/submit", T["sunjiu"], {})
check("超出库存提交被拒绝", status == 400 and ("库存不足" in res.get("message", "") or "超出" in res.get("message", "")), res.get("message"))
save("delivery_note", dn_id, T["sunjiu"], {"warehouseId": wh["WH-TJ"], "lines": [dict(dn["lines"][0], qty=50)]})
ok(call("POST", f"/biz/delivery_note/{dn_id}/submit", T["sunjiu"], {}))
approve_all("delivery_note", dn_id, ["zhaoliu"])
stock = ok(call("GET", f"/trade/stock?itemId={REBAR}&warehouseId={wh['WH-TJ']}", T["sunjiu"]))
check("发货后库存减少 50", abs(float(stock[0]["qty"]) - (base_stock - 50)) < 1e-6, stock[0]["qty"])
sc_d = ok(call("GET", f"/biz/sales_contract/{sc_id}", T["sunjiu"]))
check("合同行已发货回写 50", float(sc_d["lines"][0]["shippedQty"]) == 50)

print("⑤ 收款(超额拦截)")
draft = ok(call("POST", f"/biz/sales_contract/{sc_id}/push/receipt", T["sunjiu"]))
check("收款单预填未收金额 84,000", float(draft["totalAmount"]) == 84000, draft["totalAmount"])
draft.update({"totalAmount": 90000, "method": "TT"})
rc_id = ok(call("POST", "/biz/receipt", T["sunjiu"], draft))["id"]
status, res = call("POST", f"/biz/receipt/{rc_id}/submit", T["sunjiu"], {})
check("超出合同未收金额被拒绝", status == 400, res.get("message"))
save("receipt", rc_id, T["sunjiu"], {"totalAmount": 25200})
ok(call("POST", f"/biz/receipt/{rc_id}/submit", T["sunjiu"], {}))
approve_all("receipt", rc_id, ["wangwu"])
sc_d = ok(call("GET", f"/biz/sales_contract/{sc_id}", T["sunjiu"]))
check("合同已收款回写 25,200(30% 预付)", sc_d["receivedAmount"] == "25200", sc_d["receivedAmount"])
check("合同执行进度含发货、收款与开票", len(sc_d["progress"]) == 3)

print("⑥ 付款 + 转办")
_, py_id = push("purchase_order", po_id, "payment", T["sunjiu"], {"totalAmount": 151800, "method": "TT"})
ok(call("POST", f"/biz/payment/{py_id}/submit", T["sunjiu"], {}))
task = ok(call("GET", f"/biz/payment/{py_id}", T["zhaoliu"]))["actions"]["approveTaskId"]
users = {u["username"]: u["id"] for u in md("users")}
ok(call("POST", f"/workflow/tasks/{task}/transfer", T["zhaoliu"], {"toUserId": users["zhoushi"], "comment": "出差中,请周总代审"}))
check("转办后原审批人没有待办", ok(call("GET", f"/biz/payment/{py_id}", T["zhaoliu"]))["actions"]["approveTaskId"] is None)
steps = approve_all("payment", py_id, ["zhoushi", "wangwu"])
check("被转办人审批后流程继续(15.2 万 < 20 万,无总经理节点)", steps == 2 and ok(call("GET", f"/biz/payment/{py_id}", T["sunjiu"]))["status"] == "approved")
check("采购订单已付款回写", ok(call("GET", f"/biz/purchase_order/{po_id}", T["sunjiu"]))["paidAmount"] == "151800")

print("⑦ 导出 / 检索 / 数据权限")
status, data = call("GET", "/biz/sales_contract/export", T["sunjiu"], raw=True)
check("Excel 导出(xlsx 文件头 PK)", status == 200 and data[:2] == b"PK")
found = ok(call("GET", "/search?q=FCDA-2026-118&scope=docs", T["sunjiu"]))["docs"]
check("全局检索能搜到合同号", any(x["docId"] == sc_id for x in found))
check("非贸易人员看不到销售合同", call("GET", "/biz/sales_contract", T["zhangsan"])[0] == 403)
links = ok(call("GET", f"/links/sales_contract/{sc_id}", T["sunjiu"]))
check("合同关联单据:采购、发货、收款共 3 张下游", len([x for x in links if x["direction"] == "down"]) == 3, len(links))

print("⑧ 出库成本(移动加权平均)")
# 专用的测试物料 + 仓库:没有就建,有就复用。本段结束时全部出清(结存归零),所以每次都从零开始
it = next((i for i in md("items") if i["nameZh"] == "成本测试物料"), None) \
    or ok(call("POST", "/masterdata/admin/item", T["wangwu"], {"code": "", "nameZh": "成本测试物料", "nameEn": "Costing test item", "uom": "t"}))
wh_c = next((w for w in md("warehouses") if w["nameZh"] == "成本测试仓"), None) \
    or ok(call("POST", "/masterdata/admin/warehouse", T["wangwu"], {"code": "", "nameZh": "成本测试仓", "nameEn": "Costing test WH"}))
usd = float(next(r for r in ok(call("GET", "/masterdata/fx-rates?date=2026-11-19", T["sunjiu"])) if r["code"] == "USD")["rate"])


def stock_in(qty, price, currency="CNY"):
    d = ok(call("GET", "/biz/goods_receipt/defaults", T["sunjiu"]))
    d.update({"docDate": "2026-11-19", "currency": currency, "warehouseId": wh_c["id"], "supplierId": partner["S-CN-001"],
              "lines": [{"itemId": it["id"], "qty": qty, "price": price}]})
    gid = ok(call("POST", "/biz/goods_receipt", T["sunjiu"], d))["id"]
    ok(call("POST", f"/biz/goods_receipt/{gid}/submit", T["sunjiu"], {}))
    approve_all("goods_receipt", gid, ["zhaoliu"])


def stock_out(*qtys):
    d = ok(call("GET", "/biz/delivery_note/defaults", T["sunjiu"]))
    d.update({"docDate": "2026-11-19", "currency": "USD", "warehouseId": wh_c["id"], "customerId": partner["C-NG-001"],
              "lines": [{"itemId": it["id"], "qty": q, "price": 30} for q in qtys]})
    did = ok(call("POST", "/biz/delivery_note", T["sunjiu"], d))["id"]
    ok(call("POST", f"/biz/delivery_note/{did}/submit", T["sunjiu"], {}))
    approve_all("delivery_note", did, ["zhaoliu"])
    return ok(call("GET", f"/biz/delivery_note/{did}", T["sunjiu"]))["docNo"]


def bal(user="sunjiu"):
    rows = ok(call("GET", f"/trade/stock?warehouseId={wh_c['id']}&itemId={it['id']}", T[user]))
    return rows[0] if rows else {}


def out_cost(doc_no):
    rows = ok(call("GET", f"/trade/stock/moves?warehouseId={wh_c['id']}&itemId={it['id']}", T["sunjiu"]))
    return -sum(float(r["amount"]) for r in rows if r["docNo"] == doc_no)


check("测试物料起始结存为零", float(bal().get("qty", 0)) == 0 and float(bal().get("amount", 0) or 0) == 0, bal())
stock_in(10, 100)
stock_in(10, 130)
b = bal()
check("两次入库后结存 20 / 2,300.00,结存单价 115", float(b["qty"]) == 20 and float(b["amount"]) == 2300 and float(b["avgCost"]) == 115, b)
dn1 = stock_out(3, 1)
check("出库 4(分两行)按均价 115 计成本 460.00", out_cost(dn1) == 460, out_cost(dn1))
b = bal()
check("出库后结存单价不变", float(b["qty"]) == 16 and float(b["amount"]) == 1840 and float(b["avgCost"]) == 115, b)
stock_in(4, 20, "USD")
exp = round(1840 + round(80 * usd, 2), 2)
b = bal()
check(f"外币入库按汇率折本位币(USD {usd}),重新计算均价", float(b["qty"]) == 20 and abs(float(b["amount"]) - exp) < 0.005, (b, exp))
dn2 = stock_out(20)
b = bal()
check("全部出清:成本 = 剩余全部金额,结存归零无尾差", abs(out_cost(dn2) - exp) < 0.005 and float(b["qty"]) == 0 and float(b["amount"]) == 0, (out_cost(dn2), b))
vs = [ok(call("GET", f"/finance/vouchers/{v['id']}", T["wangwu"])) for v in ok(call("GET", f"/finance/vouchers?keyword={dn2}&pageSize=10", T["wangwu"]))["items"]]
lines = vs[0]["lines"] if vs else []
cogs = sum(float(l["debit"]) for l in lines if l["accountCode"].startswith("6401"))
inv = sum(float(l["credit"]) for l in lines if l["accountCode"].startswith("1405"))
check("发货凭证结转成本:借 主营业务成本 / 贷 库存商品", vs and abs(cogs - exp) < 0.005 and abs(inv - exp) < 0.005, (cogs, inv))
check("发货凭证整体借贷平衡", vs and vs[0]["totalDebit"] == vs[0]["totalCredit"], vs and (vs[0]["totalDebit"], vs[0]["totalCredit"]))
kb = bal("zhengshiyi")
check("库管员看得到数量、看不到结存单价与金额", kb.get("qty") is not None and kb.get("avgCost") is None and kb.get("amount") is None, kb)

print("⑨ 报价 → 销售合同")
qd = ok(call("GET", "/biz/quotation/defaults", T["sunjiu"]))
check("报价默认有效期 30 天、FOB、USD", qd.get("validUntil") and qd.get("incoterm") == "FOB" and qd.get("currency") == "USD", qd)
qd.update({
    "docDate": "2026-11-19", "customerId": partner["C-NG-001"], "inquiryRef": "RFQ-NG-0921", "validUntil": "2026-11-01", "incoterm": "CIF",
    "destPort": "Lagos Apapa", "leadTime": "收到预付款后 45 天", "paymentTerm": "30% T/T 预付,70% 见提单副本",
    "lines": [{"itemId": REBAR, "qty": 50, "price": 660, "costPrice": 560}, {"itemId": CEMENT, "qty": 1000, "price": 9.8, "costPrice": 7.6}],
})
qt_id = ok(call("POST", "/biz/quotation", T["sunjiu"], qd))["id"]
q = ok(call("GET", f"/biz/quotation/{qt_id}", T["sunjiu"]))
check("报价 42,800 / 预估成本 35,600 / 毛利率 16.82%", q["totalAmount"] == "42800" and q["costAmount"] == "35600" and float(q["marginRate"]) == 16.82,
      (q["totalAmount"], q["costAmount"], q["marginRate"]))
status, res = call("POST", f"/biz/quotation/{qt_id}/submit", T["sunjiu"], {})
check("有效期早于报价日期被拒绝", status == 400 and "有效期" in str(res.get("message")), res.get("message"))
save("quotation", qt_id, T["sunjiu"], {"validUntil": "2026-12-19"})
ok(call("POST", f"/biz/quotation/{qt_id}/submit", T["sunjiu"], {}))
approve_all("quotation", qt_id, ["zhaoliu"])
q = ok(call("GET", f"/biz/quotation/{qt_id}", T["sunjiu"]))
check("报价经部门负责人审批,结果待客户确认", q["status"] == "approved" and q["quoteResult"] == "pending", (q["status"], q["quoteResult"]))
check("库管员、工程人员看不到报价单", call("GET", "/biz/quotation", T["zhengshiyi"])[0] == 403 and call("GET", "/biz/quotation", T["zhangsan"])[0] == 403)
draft, sc2_id = push("quotation", qt_id, "sales_contract", T["sunjiu"], {"projectId": TRADE_PJ, "deliveryDate": "2027-01-15"})
check("转合同带出客户、术语、目的港、询价单号与报价明细", draft["customerId"] == partner["C-NG-001"] and draft["incoterm"] == "CIF"
      and draft["contractNo"] == "RFQ-NG-0921" and len(draft["lines"]) == 2 and float(draft["lines"][0]["price"]) == 660)
sc2 = ok(call("GET", f"/biz/sales_contract/{sc2_id}", T["sunjiu"]))
check("销售合同金额与报价一致 42,800", sc2["totalAmount"] == "42800", sc2["totalAmount"])
check("报价单与销售合同互相关联", any(x["docType"] == "sales_contract" and x["docId"] == sc2_id for x in ok(call("GET", f"/links/quotation/{qt_id}", T["sunjiu"]))))
check("合同审批前报价仍为待确认", ok(call("GET", f"/biz/quotation/{qt_id}", T["sunjiu"]))["quoteResult"] == "pending")
ok(call("POST", f"/biz/sales_contract/{sc2_id}/submit", T["sunjiu"], {}))
approve_all("sales_contract", sc2_id, ["zhaoliu", "zhoushi"])
check("销售合同审批通过后报价标记已成交", ok(call("GET", f"/biz/quotation/{qt_id}", T["sunjiu"]))["quoteResult"] == "won")

print("⑩ 采购询价比价")
S_CN, S_NG = partner["S-CN-001"], partner["S-NG-001"]
draft = ok(call("POST", f"/biz/sales_contract/{sc_id}/push/purchase_inquiry", T["sunjiu"]))
check("从销售合同下推询价单,带出项目与物料", draft["projectId"] == TRADE_PJ and [l["itemId"] for l in draft["lines"]] == [REBAR, CEMENT])
rows = [
    {"itemId": REBAR, "qty": 100, "supplierId": S_CN, "price": 4200, "leadDays": 30, "awarded": True},
    {"itemId": REBAR, "qty": 100, "supplierId": S_NG, "price": 4100, "leadDays": 90, "awarded": False},
    {"itemId": CEMENT, "qty": 2000, "supplierId": S_CN, "price": 60, "leadDays": 30, "awarded": True},
    {"itemId": CEMENT, "qty": 2000, "supplierId": S_NG, "price": 58, "leadDays": 20, "awarded": True},
]
draft.update({"deadline": "2026-11-25", "purpose": "钢筋水泥三家比价(本次两家回复)", "lines": rows})
rq_id = ok(call("POST", "/biz/purchase_inquiry", T["sunjiu"], draft))["id"]
status, res = call("POST", f"/biz/purchase_inquiry/{rq_id}/submit", T["sunjiu"], {})
check("同一物料两家中标被拒绝", status == 400 and "一家" in str(res.get("message")), res.get("message"))
rows[2]["awarded"] = False
rq = save("purchase_inquiry", rq_id, T["sunjiu"], {"lines": rows})
status, res = call("POST", f"/biz/purchase_inquiry/{rq_id}/submit", T["sunjiu"], {})
check("非最低价中标未写理由被拒绝", status == 400 and "理由" in str(res.get("message")), res.get("message"))
rows[0]["remark"] = "S-NG-001 交期 90 天不满足合同交货期"
rq = save("purchase_inquiry", rq_id, T["sunjiu"], {"lines": rows})
check("单据金额只计中标行:100×4200 + 2000×58 = 536,000", rq["totalAmount"] == "536000", rq["totalAmount"])
ok(call("POST", f"/biz/purchase_inquiry/{rq_id}/submit", T["sunjiu"], {}))
steps = approve_all("purchase_inquiry", rq_id, ["zhaoliu", "wangwu"])
check("询价比价经部门负责人 + 财务审批", steps == 2 and ok(call("GET", f"/biz/purchase_inquiry/{rq_id}", T["sunjiu"]))["status"] == "approved")
d1, po1 = push("purchase_inquiry", rq_id, "purchase_order", T["sunjiu"], {})
check("第一次下推:唐山钢铁的中标物料(钢筋 4200)", d1["supplierId"] == S_CN and len(d1["lines"]) == 1 and float(d1["lines"][0]["price"]) == 4200, (d1["supplierId"], d1["lines"]))
d2, po2 = push("purchase_inquiry", rq_id, "purchase_order", T["sunjiu"], {})
check("第二次下推:另一家中标供应商(水泥 58)", d2["supplierId"] == S_NG and float(d2["lines"][0]["price"]) == 58 and float(d2["lines"][0]["qty"]) == 2000)
status, res = call("POST", f"/biz/purchase_inquiry/{rq_id}/push/purchase_order", T["sunjiu"])
check("中标供应商都已下单后不能再下推", status == 400 and "都已" in str(res.get("message")), res.get("message"))
links = ok(call("GET", f"/links/purchase_inquiry/{rq_id}", T["sunjiu"]))
check("询价单关联来源销售合同与 2 张采购订单", len([x for x in links if x["docType"] == "purchase_order"]) == 2 and any(x["docType"] == "sales_contract" for x in links))

# 临时建的空仓用完停用
if temp_wh:
    call("PUT", f"/masterdata/admin/warehouse/{temp_wh}/active", T["wangwu"], {"active": False})

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
