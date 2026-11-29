#!/usr/bin/env python3
"""贸易单据自动带税端到端测试(只用标准库)

用法:python3 scripts/trade-tax-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建测试物料 / 仓库 / 单据,可重复跑;
      财务设置里的默认税码会在测试里改动,结束时(try/finally)恢复原值;生成的凭证结束时作废。
覆盖:无默认税码时兼容旧行为(税额 0)→ 物料默认进项税码(价外 / 价内)→ 行上手选税码覆盖、方向校验
      → 采购订单下推入库单(税码与含税标志透传)→ 入库凭证拆税、库存成本不含税
      → 销售合同 → 发货单 → 凭证拆税、合同下推收款单金额 = 价税合计
      → 财务设置默认税码(含校验)与报价毛利率按不含税收入 → 税务台账能看到销项 / 进项。
"""
import json
import random
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0


# 11-28 权限分层后建 / 停用仓库需「供应链设置」(scm:settings),准备数据用 admin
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
    if status not in (200, 201):
        raise RuntimeError(f"HTTP {status}: {body.get('message')} {body.get('data')}")
    return body["data"]


def login(u):
    return ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def approve_all(doc_type, doc_id, approvers):
    """按顺序让审批人处理各自的待办"""
    for u in approvers:
        d = ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[u]))
        task = d["actions"]["approveTaskId"]
        if task:
            ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))


def get_doc(doc_type, doc_id):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T["sunjiu"]))


def make(doc_type, body):
    """新建单据(带服务端默认值),返回详情;失败返回 (状态码, 响应)"""
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T["sunjiu"]))
    d.update({"docDate": "2026-11-19", **body})
    st, res = call("POST", f"/biz/{doc_type}", T["sunjiu"], d)
    if st not in (200, 201):
        return st, res
    return get_doc(doc_type, res["data"]["id"])


def push(src_type, src_id, target, patch):
    draft = ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T["sunjiu"]))
    draft.update(patch)
    return draft, ok(call("POST", f"/biz/{target}", T["sunjiu"], draft))["id"]


def f(v):
    return float(v)


def near(a, b, eps=0.011):
    return abs(f(a) - f(b)) <= eps


def voucher_of(doc_no, approve=True):
    """单据审批后自动生成的凭证(草稿),返回详情;approve=True 时由财务审核入账"""
    vs = []
    for _ in range(20):  # 凭证在审批事务之后异步生成,轮询等一下
        vs = ok(call("GET", f"/finance/vouchers?keyword={doc_no}&pageSize=10", T["wangwu"]))["items"]
        if vs:
            break
        time.sleep(0.5)
    assert vs, f"{doc_no} 没有生成凭证"
    for x in vs:
        vouchers.append(x["id"])
    if approve:
        for x in vs:
            ok(call("POST", f"/finance/vouchers/{x['id']}/approve", T["qianqi"]))
    return ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"]))


def by_acc(v, side):
    """凭证某一方(debit / credit)按科目汇总"""
    out = {}
    for l in v["lines"]:
        out[l["accountCode"]] = out.get(l["accountCode"], 0) + f(l[side])
    return out


def ledger(book_id, code):
    rows = ok(call("GET", f"/finance/tax/ledger?bookId={book_id}&from=2026-11&to=2026-11", T["wangwu"]))["rows"]
    r = next((x for x in rows if x["code"] == code), None)
    return (f(r["tax"]), f(r["base"])) if r else (0.0, 0.0)


T = {u: login(u) for u in ["sunjiu", "zhaoliu", "wangwu", "zhoushi", "qianqi", "admin"]}
md = lambda p: ok(call("GET", f"/masterdata/{p}", T["sunjiu"]))
partner = {p["code"]: p["id"] for p in md("partners")}
TRADE_PJ = {p["code"]: p["id"] for p in md("projects")}["PJ20260003"]
n = random.randint(1000, 9999)
vouchers = []

# 测试物料:A 无默认税码;T 默认销项 / 进项 7.5%
mk_item = lambda tag, extra: ok(call("POST", "/masterdata/admin/item", T["wangwu"], {"code": "", "nameZh": f"带税测试{tag}{n}", "nameEn": f"Tax Test {tag} {n}", "uom": "PCS", **extra}))["id"]
ITEM_A = mk_item("A", {})
ITEM_T = mk_item("T", {"salesTaxCode": "NG-VAT-OUT", "purchaseTaxCode": "NG-VAT-IN"})
WH = ok(call("POST", "/masterdata/admin/warehouse", T["admin"], {"code": "", "nameZh": f"带税测试仓{n}", "nameEn": f"Tax Test WH {n}"}))["id"]

# 财务设置:记下原值,测试里改默认税码,finally 恢复
settings = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]
orig_defaults = settings.get("taxDefaults") or {"sales": "", "purchase": ""}


def set_defaults(d):
    return call("PUT", "/finance/settings", T["wangwu"], {**settings, "taxDefaults": d})


try:
    ok(set_defaults({"sales": "", "purchase": ""}))

    print("① 无默认税码:兼容旧行为")
    po = make("purchase_order", {"currency": "CNY", "supplierId": partner["S-CN-001"], "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_A, "qty": 10, "price": 100}]})
    check("不选税码、物料和设置都无默认:税额 0,合计 = 金额 1,000", f(po["taxAmount"]) == 0 and f(po["netAmount"]) == 1000 and f(po["totalAmount"]) == 1000, po)
    check("明细税码为空、税额 0、不含税 = 金额", po["lines"][0]["taxCode"] is None and f(po["lines"][0]["taxAmount"]) == 0 and f(po["lines"][0]["netAmount"]) == 1000, po["lines"][0])
    check("默认税码接口返回空", ok(call("GET", "/masterdata/tax-defaults", T["sunjiu"])) == {"sales": "", "purchase": ""})

    print("② 物料默认进项税码:价外 / 价内")
    check("物料默认税码方向校验:销项位填进项码被拒", call("PUT", f"/masterdata/admin/item/{ITEM_A}", T["wangwu"], {"salesTaxCode": "NG-VAT-IN"})[0] == 400)
    check("物料默认税码必须存在", call("PUT", f"/masterdata/admin/item/{ITEM_A}", T["wangwu"], {"purchaseTaxCode": "NOPE"})[0] == 400)
    items = {i["id"]: i for i in md("items")}
    check("物料轻量列表带出两个默认税码", items[ITEM_T]["salesTaxCode"] == "NG-VAT-OUT" and items[ITEM_T]["purchaseTaxCode"] == "NG-VAT-IN", items[ITEM_T])
    po = make("purchase_order", {"currency": "CNY", "supplierId": partner["S-CN-001"], "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_T, "qty": 10, "price": 100}]})
    check("价外 100×10:不含税 1,000、税 75、合计 1,075", f(po["netAmount"]) == 1000 and f(po["taxAmount"]) == 75 and f(po["totalAmount"]) == 1075, po)
    check("明细带出税码 NG-VAT-IN / 税率 7.5", po["lines"][0]["taxCode"] == "NG-VAT-IN" and f(po["lines"][0]["taxRate"]) == 7.5, po["lines"][0])
    po_in = make("purchase_order", {"currency": "CNY", "supplierId": partner["S-CN-001"], "projectId": TRADE_PJ, "taxInclusive": True, "lines": [{"itemId": ITEM_T, "qty": 10, "price": 107.5}]})
    check("价内 107.5×10:合计 1,075、税 75、不含税 1,000", f(po_in["totalAmount"]) == 1075 and f(po_in["taxAmount"]) == 75 and f(po_in["netAmount"]) == 1000 and po_in["taxInclusive"] is True, po_in)

    print("③ 行上手选税码覆盖 / 方向校验")
    sc0 = make("sales_contract", {"currency": "USD", "customerId": partner["C-NG-001"], "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_T, "qty": 10, "price": 200, "taxCode": "NG-VAT0-OUT"}]})
    check("行上选 NG-VAT0-OUT 覆盖物料默认:税 0,合计 2,000", f(sc0["taxAmount"]) == 0 and f(sc0["totalAmount"]) == 2000 and sc0["lines"][0]["taxCode"] == "NG-VAT0-OUT", sc0)
    st, res = make("sales_contract", {"currency": "USD", "customerId": partner["C-NG-001"], "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_T, "qty": 1, "price": 1, "taxCode": "NG-VAT-IN"}]})
    check("销售单选进项税码被拒绝(400)", st == 400, res)
    st, res = make("purchase_order", {"currency": "CNY", "supplierId": partner["S-CN-001"], "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_T, "qty": 1, "price": 1, "taxCode": "NG-VAT-OUT"}]})
    check("采购单选销项税码被拒绝(400)", st == 400, res)

    print("④ 采购订单 → 入库单 → 凭证")
    ok(call("POST", f"/biz/purchase_order/{po_in['id']}/submit", T["sunjiu"], {}))
    approve_all("purchase_order", po_in["id"], ["zhaoliu", "wangwu", "zhoushi"])
    check("采购订单审批通过", get_doc("purchase_order", po_in["id"])["status"] == "approved")
    draft, gr_id = push("purchase_order", po_in["id"], "goods_receipt", {"warehouseId": WH})
    check("下推预填:含税标志与行税码透传", draft["taxInclusive"] is True and draft["lines"][0]["taxCode"] == "NG-VAT-IN", draft)
    gr = get_doc("goods_receipt", gr_id)
    check("入库单税额口径同订单:合计 1,075 / 税 75 / 不含税 1,000", f(gr["totalAmount"]) == 1075 and f(gr["taxAmount"]) == 75 and f(gr["netAmount"]) == 1000 and gr["taxInclusive"] is True, gr)
    ok(call("POST", f"/biz/goods_receipt/{gr_id}/submit", T["sunjiu"], {}))
    approve_all("goods_receipt", gr_id, ["zhaoliu"])
    gr = get_doc("goods_receipt", gr_id)
    v = voucher_of(gr["docNo"])
    book_id = v["bookId"]
    d, c = by_acc(v, "debit"), by_acc(v, "credit")
    check("入库凭证:借 1405 = 不含税 1,000", near(d.get("1405", 0), 1000), d)
    check("入库凭证:借 2221.11 = 税额 75", near(d.get("2221.11", 0), 75), d)
    check("入库凭证:贷 2202.01 = 价税合计 1,075,借贷平衡", near(c.get("2202.01", 0), 1075) and near(sum(d.values()), sum(c.values()), 0.001), (d, c))
    tl = next(l for l in v["lines"] if l["accountCode"] == "2221.11")
    check("进项税分录带税码 NG-VAT-IN、计税依据 = 不含税 1,000", tl["taxCode"] == "NG-VAT-IN" and near(tl["taxBase"], 1000), tl)
    moves = ok(call("GET", f"/trade/stock/moves?warehouseId={WH}&itemId={ITEM_T}", T["sunjiu"]))
    check("库存流水金额 = 不含税 1,000(进项税不进成本)", len(moves) == 1 and near(moves[0]["amount"], 1000), moves)

    print("⑤ 销售合同 → 发货单 → 凭证;合同 → 收款单")
    sc = make("sales_contract", {"currency": "USD", "customerId": partner["C-NG-001"], "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_T, "qty": 10, "price": 200}]})
    check("销售价外 200×10:不含税 2,000、税 150、合计 2,150", f(sc["netAmount"]) == 2000 and f(sc["taxAmount"]) == 150 and f(sc["totalAmount"]) == 2150 and sc["lines"][0]["taxCode"] == "NG-VAT-OUT", sc)
    ok(call("POST", f"/biz/sales_contract/{sc['id']}/submit", T["sunjiu"], {}))
    approve_all("sales_contract", sc["id"], ["zhaoliu", "zhoushi"])
    check("销售合同审批通过", get_doc("sales_contract", sc["id"])["status"] == "approved")
    draft, dn_id = push("sales_contract", sc["id"], "delivery_note", {"warehouseId": WH})
    check("下推发货单:行税码透传", draft["lines"][0]["taxCode"] == "NG-VAT-OUT" and draft["taxInclusive"] is False, draft)
    dn = get_doc("delivery_note", dn_id)
    check("发货单金额同合同", f(dn["netAmount"]) == 2000 and f(dn["taxAmount"]) == 150 and f(dn["totalAmount"]) == 2150, dn)
    ok(call("POST", f"/biz/delivery_note/{dn_id}/submit", T["sunjiu"], {}))
    approve_all("delivery_note", dn_id, ["zhaoliu"])
    dn = get_doc("delivery_note", dn_id)
    check("发货单审批通过", dn["status"] == "approved", dn["status"])
    rate = f(dn["rate"])
    v = voucher_of(dn["docNo"])
    d, c = by_acc(v, "debit"), by_acc(v, "credit")
    check("发货凭证:贷 6001.01 = 不含税本位币", near(c.get("6001.01", 0), 2000 * rate, 0.02), (c, rate))
    check("发货凭证:贷 2221.10 = 税额本位币", near(c.get("2221.10", 0), 150 * rate, 0.02), (c, rate))
    check("发货凭证:借 1122 = 价税合计本位币,借贷平衡", near(d.get("1122", 0), 2150 * rate, 0.02) and near(sum(d.values()), sum(c.values()), 0.001), (d, c))
    tl = next(l for l in v["lines"] if l["accountCode"] == "2221.10")
    check("销项税分录带税码 NG-VAT-OUT、计税依据 = 不含税本位币", tl["taxCode"] == "NG-VAT-OUT" and near(tl["taxBase"], 2000 * rate, 0.02), tl)
    rc = ok(call("POST", f"/biz/sales_contract/{sc['id']}/push/receipt", T["sunjiu"]))
    check("合同下推收款单默认金额 = 价税合计 2,150", f(rc["totalAmount"]) == 2150, rc.get("totalAmount"))

    print("⑥ 财务设置默认税码 / 报价毛利率")
    bad = set_defaults({"sales": "NG-VAT-IN", "purchase": ""})
    check("默认销项税码填进项码被拒绝(400)", bad[0] == 400, bad)
    check("默认税码不存在被拒绝(400)", set_defaults({"sales": "", "purchase": "NOPE"})[0] == 400)
    saved = ok(set_defaults({"sales": "NG-VAT-OUT", "purchase": ""}))["settings"]
    check("保存后设置里的默认销项税码为 NG-VAT-OUT", saved["taxDefaults"]["sales"] == "NG-VAT-OUT", saved.get("taxDefaults"))
    check("默认税码接口返回设置值", ok(call("GET", "/masterdata/tax-defaults", T["sunjiu"]))["sales"] == "NG-VAT-OUT")
    qt = make("quotation", {"currency": "USD", "customerId": partner["C-NG-001"], "projectId": TRADE_PJ, "validUntil": "2026-12-31", "lines": [{"itemId": ITEM_A, "qty": 10, "price": 200, "costPrice": 100}]})
    check("不选税码的销售单自动带设置默认 7.5%:税 150、合计 2,150", f(qt["taxAmount"]) == 150 and f(qt["totalAmount"]) == 2150 and qt["lines"][0]["taxCode"] == "NG-VAT-OUT", qt)
    check("报价毛利率按不含税收入:(2,000 − 1,000)/ 2,000 = 50%", f(qt["marginRate"]) == 50, qt["marginRate"])
    po_a = make("purchase_order", {"currency": "CNY", "supplierId": partner["S-CN-001"], "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_A, "qty": 10, "price": 100}]})
    check("销售侧默认税码不影响采购单(采购默认为空 → 税 0)", f(po_a["taxAmount"]) == 0, po_a)

    print("⑦ 税务台账")
    in_tax, in_base = ledger(book_id, "NG-VAT-IN")
    out_tax, out_base = ledger(book_id, "NG-VAT-OUT")
    check("台账进项 NG-VAT-IN 含入库凭证 75(依据 1,000)", in_tax >= 75 and in_base >= 1000, (in_tax, in_base))
    check("台账销项 NG-VAT-OUT 含发货凭证税额(150 × 汇率)", out_tax >= 150 * rate - 0.02 and out_base >= 2000 * rate - 0.02, (out_tax, out_base))
finally:
    set_defaults(orig_defaults)
    for vid in vouchers:
        call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
    for it in (ITEM_A, ITEM_T):
        call("PUT", f"/masterdata/admin/item/{it}/active", T["wangwu"], {"active": False})
    call("PUT", f"/masterdata/admin/warehouse/{WH}/active", T["admin"], {"active": False})
print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
