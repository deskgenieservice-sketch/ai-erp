#!/usr/bin/env python3
"""发票登记端到端测试(只用标准库)

用法:python3 scripts/invoice-test.py [API地址]
前提:已执行 pnpm seed(含发票登记权限与审批流),server 已启动。每次运行新建测试物料 / 仓库 / 单据,可重复跑;
      生成的发货 / 入库凭证结束时作废,未提交的测试草稿结束时删除。
覆盖:销售合同下推销项发票(金额 / 税额 / 税码 / 往来单位预填)→ 税额勾稽与税码方向校验
      → 部分开票回写与超额拦截 → 同号重复登记(驳回后可重登)→ 往来单位与来源不一致
      → 采购订单 → 入库单 → 进项发票回写与未开票清单 → 税务台账发票勾稽接口
      → 发票审批不产生凭证 → 无权限员工创建发票 403。
"""
import datetime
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



T = {u: login(u) for u in ["sunjiu", "zhaoliu", "wangwu", "zhoushi", "qianqi", "zhangsan", "admin"]}
md = lambda p: ok(call("GET", f"/masterdata/{p}", T["sunjiu"]))
partner = {p["code"]: p["id"] for p in md("partners")}
TRADE_PJ = {p["code"]: p["id"] for p in md("projects")}["PJ20260003"]
CUST, CUST2, SUPP = partner["C-NG-001"], partner["S-CN-001"], partner["S-CN-001"]
n = random.randint(1000, 9999)
vouchers, drafts = [], []
PERIOD = datetime.date.today().strftime("%Y-%m")

ITEM_T = ok(call("POST", "/masterdata/admin/item", T["wangwu"], {"code": "", "nameZh": f"发票测试{n}", "nameEn": f"Invoice Test {n}", "uom": "PCS", "salesTaxCode": "NG-VAT-OUT", "purchaseTaxCode": "NG-VAT-IN"}))["id"]
WH = ok(call("POST", "/masterdata/admin/warehouse", T["admin"], {"code": "", "nameZh": f"发票测试仓{n}", "nameEn": f"Invoice Test WH {n}"}))["id"]


def submit(doc_type, doc_id, user="sunjiu"):
    """提交审批,返回状态码与响应(校验在提交时执行)"""
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {})


def new_invoice(src_type, src_id, target, patch):
    """来源单据下推发票草稿并保存,返回 (草稿, 发票id);草稿记入清理列表"""
    draft, inv_id = push(src_type, src_id, target, patch)
    drafts.append((target, inv_id))
    return draft, inv_id


def recon():
    return ok(call("GET", f"/finance/tax/invoice-reconcile?bookId={book_id}&from={PERIOD}&to={PERIOD}", T["wangwu"]))


def row_of(r, code):
    return next((x for x in r["rows"] if x["code"] == code), {"bookTax": 0.0, "invoiceTax": 0.0, "diff": 0.0})


def make_sc(price=200):
    sc = make("sales_contract", {"currency": "USD", "customerId": CUST, "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_T, "qty": 10, "price": price, "taxCode": "NG-VAT-OUT"}]})
    ok(submit("sales_contract", sc["id"]))
    approve_all("sales_contract", sc["id"], ["zhaoliu", "zhoushi"])
    return get_doc("sales_contract", sc["id"])


# 书本帐套:从财务设置取第一个帐套用于勾稽 / 台账对比
book_id = next(b["id"] for b in ok(call("GET", "/finance/books", T["wangwu"])) if b["type"] == "company")

try:
    base = recon()
    out0 = row_of(base, "NG-VAT-OUT")["invoiceTax"]
    in0 = row_of(base, "NG-VAT-IN")["invoiceTax"]

    print("① 销售合同 → 下推销项发票")
    sc = make_sc()
    check("销售合同 200×10 价外 7.5%:合计 2,150、税 150", f(sc["totalAmount"]) == 2150 and f(sc["taxAmount"]) == 150 and sc["status"] == "approved", sc)
    check("合同已开票初始为 0", f(sc["invoicedAmount"]) == 0)
    draft = ok(call("POST", f"/biz/sales_contract/{sc['id']}/push/sales_invoice", T["sunjiu"]))
    check("草稿金额 = 合同价税合计", f(draft["totalAmount"]) == 2150, draft)
    check("草稿税额 = 合同税额、税码 NG-VAT-OUT", f(draft["taxAmount"]) == 150 and draft["taxCode"] == "NG-VAT-OUT", draft)
    check("草稿往来单位 = 客户、带来源单据", draft["partnerId"] == CUST and draft["sourceType"] == "sales_contract" and draft["sourceId"] == sc["id"], draft)

    print("② 税额勾稽与税码校验")
    d1, i1 = new_invoice("sales_contract", sc["id"], "sales_invoice", {"invoiceNo": f"T{n}-B1", "invoiceDate": "2026-11-20", "taxAmount": 100})
    st, res = submit("sales_invoice", i1)
    check("税额与 net×7.5% 偏差 > 1 → 400", st == 400, (st, res))
    d2, i2 = new_invoice("sales_contract", sc["id"], "sales_invoice", {"invoiceNo": f"T{n}-B2", "invoiceDate": "2026-11-20", "taxAmount": 150.5})
    st, res = submit("sales_invoice", i2)
    check("偏差 ≤ 1(票面 150.50)允许提交", st in (200, 201), (st, res))
    call("POST", f"/biz/sales_invoice/{i2}/withdraw", T["sunjiu"])
    d3, i3 = new_invoice("sales_contract", sc["id"], "sales_invoice", {"invoiceNo": f"T{n}-B3", "invoiceDate": "2026-11-20", "taxCode": None})
    st, res = submit("sales_invoice", i3)
    check("有税额无税码 → 400", st == 400, (st, res))
    d4, i4 = new_invoice("sales_contract", sc["id"], "sales_invoice", {"invoiceNo": f"T{n}-B4", "invoiceDate": "2026-11-20", "taxCode": "NG-VAT-IN"})
    st, res = submit("sales_invoice", i4)
    check("销项发票选进项税码 → 400", st == 400, (st, res))

    print("③ 部分开票与超额")
    d5, i5 = new_invoice("sales_contract", sc["id"], "sales_invoice", {"invoiceNo": f"T{n}-C1", "invoiceDate": "2026-11-20", "totalAmount": 860, "taxAmount": 60})
    ok(submit("sales_invoice", i5))
    approve_all("sales_invoice", i5, ["wangwu"])
    inv5 = get_doc("sales_invoice", i5)
    check("40% 发票审批通过", inv5["status"] == "approved" and f(inv5["netAmount"]) == 800, inv5)
    check("合同已开票回写 860", f(get_doc("sales_contract", sc["id"])["invoicedAmount"]) == 860)
    pg = {p["labelEn"]: p for p in get_doc("sales_contract", sc["id"]).get("progress", [])}
    check("合同开票进度 860 / 2,150", "Invoiced" in pg and f(pg["Invoiced"]["done"]) == 860 and f(pg["Invoiced"]["total"]) == 2150, pg)
    redraft = ok(call("POST", f"/biz/sales_contract/{sc['id']}/push/sales_invoice", T["sunjiu"]))
    check("再次下推默认开剩余 1,290、税 90", f(redraft["totalAmount"]) == 1290 and f(redraft["taxAmount"]) == 90, redraft)
    d6, i6 = new_invoice("sales_contract", sc["id"], "sales_invoice", {"invoiceNo": f"T{n}-C2", "invoiceDate": "2026-11-20", "totalAmount": 1300, "taxAmount": 90.7})
    st, res = submit("sales_invoice", i6)
    check("超过剩余可开票金额 → 400", st == 400, (st, res))
    call("PUT", f"/biz/sales_invoice/{i6}", T["sunjiu"], {**d6, "totalAmount": 1290, "taxAmount": 90})
    ok(submit("sales_invoice", i6))
    approve_all("sales_invoice", i6, ["wangwu"])
    check("剩余部分开完后合同已开票 = 2,150", f(get_doc("sales_contract", sc["id"])["invoicedAmount"]) == 2150)

    print("④ 重复发票号 / 往来单位不一致")
    sc2 = make_sc()
    d7, i7 = new_invoice("sales_contract", sc2["id"], "sales_invoice", {"invoiceNo": f"T{n}-D1", "invoiceDate": "2026-11-20", "totalAmount": 860, "taxAmount": 60})
    ok(submit("sales_invoice", i7))
    d8, i8 = new_invoice("sales_contract", sc2["id"], "sales_invoice", {"invoiceNo": f"T{n}-D1", "invoiceDate": "2026-11-20", "totalAmount": 860, "taxAmount": 60})
    st, res = submit("sales_invoice", i8)
    check("同客户同发票号重复登记 → 400", st == 400, (st, res))
    tid = ok(call("GET", f"/biz/sales_invoice/{i7}", T["wangwu"]))["actions"]["approveTaskId"]
    ok(call("POST", f"/workflow/tasks/{tid}/reject", T["wangwu"], {"comment": "票面有误"}))
    check("第一张被驳回", get_doc("sales_invoice", i7)["status"] == "rejected")
    st, res = submit("sales_invoice", i8)
    check("驳回后同号可以再登记", st in (200, 201), (st, res))
    approve_all("sales_invoice", i8, ["wangwu"])
    check("重登的发票审批通过", get_doc("sales_invoice", i8)["status"] == "approved")
    d9, i9 = new_invoice("sales_contract", sc2["id"], "sales_invoice", {"invoiceNo": f"T{n}-E1", "invoiceDate": "2026-11-20", "totalAmount": 100, "taxAmount": 6.98, "partnerId": SUPP})
    st, res = submit("sales_invoice", i9)
    check("往来单位与来源单据不一致 → 400", st == 400, (st, res))

    print("⑤ 采购订单 → 入库单 → 进项发票")
    po = make("purchase_order", {"currency": "CNY", "supplierId": SUPP, "projectId": TRADE_PJ, "lines": [{"itemId": ITEM_T, "qty": 10, "price": 100}]})
    ok(submit("purchase_order", po["id"]))
    approve_all("purchase_order", po["id"], ["zhaoliu", "wangwu", "zhoushi"])
    # 入库日期取月初,避免被前面测试遗留的大量未开票单据挤出清单的 200 条上限
    _, gr_id = push("purchase_order", po["id"], "goods_receipt", {"warehouseId": WH, "docDate": datetime.date.today().isoformat()})
    ok(submit("goods_receipt", gr_id))
    approve_all("goods_receipt", gr_id, ["zhaoliu"])
    gr = get_doc("goods_receipt", gr_id)
    check("入库单审批通过,合计 1,075、已开票 0", gr["status"] == "approved" and f(gr["totalAmount"]) == 1075 and f(gr["invoicedAmount"]) == 0, gr)
    voucher_of(gr["docNo"])
    r = recon()
    item = next((x for x in r["uninvoiced"] if x["id"] == gr_id), None)
    check("未开票清单含该入库单(未开票 1,075)", item is not None and near(item["uninvoiced"], 1075) and item["docNo"] == gr["docNo"], item)
    dates = [x["docDate"] for x in r["uninvoiced"]]
    check("清单截至期末、最新在前、最多 200 条且带总数", dates == sorted(dates, reverse=True) and len(dates) <= 200 and r["uninvoicedCount"] >= len(dates), (len(dates), r.get("uninvoicedCount")))
    pdraft = ok(call("POST", f"/biz/goods_receipt/{gr_id}/push/purchase_invoice", T["sunjiu"]))
    check("入库单下推进项发票:金额 1,075、税 75、税码 NG-VAT-IN、供应商预填", f(pdraft["totalAmount"]) == 1075 and f(pdraft["taxAmount"]) == 75 and pdraft["taxCode"] == "NG-VAT-IN" and pdraft["partnerId"] == SUPP, pdraft)
    _, p1 = new_invoice("goods_receipt", gr_id, "purchase_invoice", {"invoiceNo": f"T{n}-P1", "invoiceDate": "2026-11-20", "totalAmount": 430, "taxAmount": 30})
    ok(submit("purchase_invoice", p1))
    approve_all("purchase_invoice", p1, ["wangwu"])
    gr = get_doc("goods_receipt", gr_id)
    check("进项发票审批后入库单已开票 = 430", f(gr["invoicedAmount"]) == 430, gr["invoicedAmount"])
    item = next((x for x in recon()["uninvoiced"] if x["id"] == gr_id), None)
    check("部分开票后清单仍有该入库单(未开票 645)", item is not None and near(item["uninvoiced"], 645), item)
    _, p2 = new_invoice("goods_receipt", gr_id, "purchase_invoice", {"invoiceNo": f"T{n}-P2", "invoiceDate": "2026-11-20"})
    ok(submit("purchase_invoice", p2))
    approve_all("purchase_invoice", p2, ["wangwu"])
    check("开完后入库单已开票 = 1,075", f(get_doc("goods_receipt", gr_id)["invoicedAmount"]) == 1075)
    check("开完后未开票清单不再含该入库单", all(x["id"] != gr_id for x in recon()["uninvoiced"]))

    print("⑥ 税务台账发票勾稽")
    r = recon()
    sales_rate = f(get_doc("sales_invoice", i5)["rate"])
    exp_out = sum(f(get_doc("sales_invoice", i)["taxAmount"]) * f(get_doc("sales_invoice", i)["rate"]) for i in (i5, i6, i8))
    exp_in = sum(f(get_doc("purchase_invoice", i)["taxAmount"]) * f(get_doc("purchase_invoice", i)["rate"]) for i in (p1, p2))
    o, ii = row_of(r, "NG-VAT-OUT"), row_of(r, "NG-VAT-IN")
    check("销项发票税额增量 = 本次登记(外币按发票汇率折算)", near(o["invoiceTax"] - out0, exp_out, 0.02), (o["invoiceTax"], out0, exp_out, sales_rate))
    check("进项发票税额增量 = 本次登记(75)", near(ii["invoiceTax"] - in0, exp_in, 0.02) and near(exp_in, 75 * f(get_doc("purchase_invoice", p1)["rate"]), 0.02), (ii["invoiceTax"], in0, exp_in))
    led = {x["code"]: x for x in ok(call("GET", f"/finance/tax/ledger?bookId={book_id}&from={PERIOD}&to={PERIOD}", T["wangwu"]))["rows"]}
    check("账面税额与 /finance/tax/ledger 同口径(销项)", near(o["bookTax"], led.get("NG-VAT-OUT", {"tax": 0})["tax"]), (o, led.get("NG-VAT-OUT")))
    check("账面税额与 /finance/tax/ledger 同口径(进项)", near(ii["bookTax"], led.get("NG-VAT-IN", {"tax": 0})["tax"]), (ii, led.get("NG-VAT-IN")))
    check("差额 = 账面税额 − 发票税额", all(near(x["diff"], x["bookTax"] - x["invoiceTax"]) for x in r["rows"]), r["rows"])
    check("勾稽接口需税务台账权限(普通员工 403)", call("GET", f"/finance/tax/invoice-reconcile?bookId={book_id}&from={PERIOD}&to={PERIOD}", T["zhangsan"])[0] == 403)

    print("⑦ 发票不产生凭证")
    time.sleep(2)  # 凭证在审批事务后异步生成,多等一会再确认确实没有
    for t in ("sales_invoice", "purchase_invoice"):
        vs = ok(call("GET", f"/finance/vouchers?sourceType={t}&pageSize=10", T["wangwu"]))
        check(f"{t} 审批后无凭证", vs["total"] == 0, vs)

    print("⑧ 权限")
    st, res = call("POST", "/biz/sales_invoice", T["zhangsan"], {**d5, "invoiceNo": f"T{n}-X"})
    check("无 finance:invoice 权限的员工创建发票 → 403", st == 403, (st, res))
    check("无权限员工看不到发票列表(403)", call("GET", "/biz/sales_invoice", T["zhangsan"])[0] == 403)
finally:
    for t, i in drafts:
        call("DELETE", f"/biz/{t}/{i}", T["sunjiu"])
    for vid in vouchers:
        call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
    call("PUT", f"/masterdata/admin/item/{ITEM_T}/active", T["wangwu"], {"active": False})
    call("PUT", f"/masterdata/admin/warehouse/{WH}/active", T["admin"], {"active": False})
print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
