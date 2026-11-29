#!/usr/bin/env python3
"""贸易闭环端到端测试(只用标准库):销售退货、采购退货、盘点、调拨、到岸费用分摊、客户信用额度、库管员字段权限。

用法:python3 scripts/trade-loop-test.py [API地址]
前提:已执行 pnpm seed,server 已启动,数据库容器 ai-erp-db 在本机(凭证用 SQL 校验)。
可重复运行:每次新建带时间标签的测试客户 / 供应商 / 物料 / 仓库,结束时(try/finally)停用主数据并作废本次生成的凭证;
            单据本身不删除(与其他回归一致,留作演示数据)。
覆盖:
  销售退货  只能下推、超量 / 改价 / 无来源拦截、库存按原出库成本加回、发货单已退数与合同已发货减回、凭证科目与借贷平衡、审核核对
  采购退货  下推、超量拦截、库存不足拦截、按原入库成本出库、入库单已退数与订单已入库减回、凭证
  盘点      保存时算差异、审批时点按最新账面重算并写回、盘盈 / 盘亏库存与凭证(1901 待处理财产损溢)、重复物料拦截
  调拨      两仓数量与金额、同仓 / 库存不足拦截、不生成凭证
  到岸费用  按数量分摊含尾差、结存 > 0 抬高移动平均单价、货卖完进销售成本、手工加行按入库单 + 物料定位、非法来源拦截、凭证
  信用额度  超额度发货单被拒、边界(等于额度可过)、退货与收款冲减在途、调高额度后可提交
  权限      库管员看不到金额 / 成本列、无权限拦截、审批流种子、科目 1901
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0
created_docs = []      # 本次生成凭证的单据号,结束时作废凭证
created_master = []    # (entity, id) 结束时停用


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


def rejected(name, res, text):
    """断言请求被业务规则拦截:HTTP 400 且提示里含关键词"""
    status, body = res
    check(name, status == 400 and text in str(body.get("message")), f"{status} {body.get('message')}")


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-F", "|", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["sunjiu", "zhaoliu", "wangwu", "zhoushi", "zhengshiyi", "zhangsan", "admin"]}
md = lambda p: ok(call("GET", f"/masterdata/{p}", T["sunjiu"]))
PROJECT = next(p["id"] for p in md("projects") if p["code"] == "PJ20260003")  # 贸易项目,合同必须归属一个 PJ


def master(entity, body):
    # 11-28 权限分层后建仓库等基础资料需「供应链设置」(scm:settings),准备数据统一用 admin
    row = ok(call("POST", f"/masterdata/admin/{entity}", T["admin"], body))
    created_master.append((entity, row["id"]))
    return row["id"]


def approve_all(doc_type, doc_id, approvers):
    for u in approvers:
        d = ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[u]))
        task = d["actions"]["approveTaskId"]
        if task:
            ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))


def get(doc_type, doc_id, user="sunjiu"):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def new_doc(doc_type, body, user="sunjiu"):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]


def push(src_type, src_id, target, patch=None, user="sunjiu"):
    """下推:取服务端预填草稿,补全后保存(带 _source)"""
    draft = ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user]))
    draft.update(patch or {})
    return draft, ok(call("POST", f"/biz/{target}", T[user], draft))["id"]


def run(doc_type, doc_id, approvers, user="sunjiu"):
    """提交并按顺序审批,返回已审批的单据"""
    ok(call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []}))
    approve_all(doc_type, doc_id, approvers)
    d = get(doc_type, doc_id, user)
    created_docs.append(d["docNo"])
    return d


def stock(item, wh, user="sunjiu"):
    rows = ok(call("GET", f"/trade/stock?itemId={item}&warehouseId={wh}", T[user]))
    return (float(rows[0]["qty"]), float(rows[0]["amount"])) if rows else (0.0, 0.0)


def stock_in(wh, lines, supplier):
    """直接入库(无采购订单):lines = [(item, qty, price)]"""
    gid = new_doc("goods_receipt", {"currency": "CNY", "warehouseId": wh, "supplierId": supplier, "lines": [{"itemId": i, "qty": q, "price": p} for i, q, p in lines]})
    return run("goods_receipt", gid, ["zhaoliu"])


def ship(wh, customer, lines, extra=None):
    """直接发货(无合同):lines = [(item, qty, price)];返回新建的发货单 id(未提交)"""
    return new_doc("delivery_note", {"currency": "CNY", "warehouseId": wh, "customerId": customer, "lines": [{"itemId": i, "qty": q, "price": p} for i, q, p in lines], **(extra or {})})


def vlines(doc_no):
    """某单据的有效凭证分录:[(科目, 借, 贷, 往来单位, 合同码)];凭证由审批事件异步生成,最多等 5 秒"""
    for _ in range(10):
        out = sql(f"select l.\"accountCode\", l.debit, l.credit, coalesce(l.\"partnerId\",''), coalesce(l.\"contractCode\",''), v.\"totalDebit\", v.\"totalCredit\" from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where v.\"sourceNo\" = '{doc_no}' and v.status <> 'void' order by l.seq")
        if out:
            rows = [r.split("|") for r in out.splitlines()]
            return [(r[0], float(r[1]), float(r[2]), r[3], r[4]) for r in rows], (float(rows[0][5]), float(rows[0][6]))
        time.sleep(0.5)
    return [], (0.0, 0.0)


def amt(lines, account, side):
    """某科目某方向合计(side 0 借 1 贷)"""
    return round(sum(l[1 + side] for l in lines if l[0] == account), 2)


def moves(doc_no):
    rows = sql(f"select \"itemId\", qty, amount from \"StockMove\" where \"docNo\" = '{doc_no}' order by \"createdAt\", id")
    return [(r.split("|")[0], float(r.split("|")[1]), float(r.split("|")[2])) for r in rows.splitlines()]


def facts(doc_type, doc_id, user="wangwu"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


try:
    # ---------------- 准备:测试主数据 ----------------
    print("① 准备测试主数据(带时间标签,结束时停用)")
    cust = master("partner", {"code": "", "nameZh": f"闭环测试客户{TAG}", "nameEn": f"Loop Customer {TAG}", "kinds": ["customer"]})
    supp = master("partner", {"code": "", "nameZh": f"闭环测试供应商{TAG}", "nameEn": f"Loop Supplier {TAG}", "kinds": ["supplier"]})
    forwarder = master("partner", {"code": "", "nameZh": f"闭环测试货代{TAG}", "nameEn": f"Loop Forwarder {TAG}", "kinds": ["supplier"]})
    W1 = master("warehouse", {"code": "", "nameZh": f"闭环仓1-{TAG}", "nameEn": f"Loop WH1 {TAG}"})
    W2 = master("warehouse", {"code": "", "nameZh": f"闭环仓2-{TAG}", "nameEn": f"Loop WH2 {TAG}"})
    items = {n: master("item", {"code": "", "nameZh": f"闭环物料{n}{TAG}", "nameEn": f"Loop Item {n} {TAG}", "uom": "t"}) for n in "ABCDEFGHJKL"}
    A, B, P, K, L, TR, X, Y, Z, C, S = (items[n] for n in "ABCDEFGHJKL")  # A 销售退货 B 备用 P 采购退货 K/L 盘点 TR 调拨 X/Y/Z 到岸费用 C 信用 S 售罄
    check("测试主数据创建完成", all([cust, supp, forwarder, W1, W2, A, P, K, L, TR, X, Y, Z, C]))
    check("会计科目 1901 待处理财产损溢已就绪", sql("select count(*) from \"Account\" where code = '1901' and \"isLeaf\" and \"isActive\"") == "1")
    check("5 张单据的审批流种子已就绪", sql("select count(*) from \"WfDefinition\" where \"docType\" in ('sales_return','purchase_return','stock_count','stock_transfer','landed_cost')") == "5")

    # ---------------- 销售退货 ----------------
    print("② 销售退货:发货单下推 → 库存按原出库成本加回 → 合同已发货减回")
    stock_in(W1, [(A, 100, 50)], supp)
    sc_id = new_doc("sales_contract", {"currency": "CNY", "customerId": cust, "projectId": PROJECT, "contractNo": f"LOOP-{TAG}", "paymentTerm": "T/T", "lines": [{"itemId": A, "qty": 100, "price": 80}]})
    run("sales_contract", sc_id, ["zhaoliu"])
    sc = get("sales_contract", sc_id)
    _, dn_id = push("sales_contract", sc_id, "delivery_note", {"warehouseId": W1})
    dn = get("delivery_note", dn_id)
    dn["lines"][0]["qty"] = 40
    ok(call("PUT", f"/biz/delivery_note/{dn_id}", T["sunjiu"], dn))
    dn = run("delivery_note", dn_id, ["zhaoliu"])
    check("发货 40:库存 100 → 60", stock(A, W1)[0] == 60, stock(A, W1))
    out_cost = -sum(m[2] for m in moves(dn["docNo"]))
    check("发货成本 = 40 × 50 = 2000", out_cost == 2000, out_cost)

    draft = ok(call("POST", f"/biz/delivery_note/{dn_id}/push/sales_return", T["sunjiu"]))
    check("下推预填:客户 / 仓库 / 来源发货单 / 剩余数量 40 / 原单价 80",
          draft["customerId"] == cust and draft["warehouseId"] == W1 and draft["deliveryId"] == dn_id and float(draft["lines"][0]["qty"]) == 40 and float(draft["lines"][0]["price"]) == 80, draft)
    rejected("不下推直接新建(无来源行)被拦截", call("POST", "/biz/sales_return", T["sunjiu"], {**ok(call("GET", "/biz/sales_return/defaults", T["sunjiu"])), "customerId": cust, "warehouseId": W1, "deliveryId": dn_id, "reason": "x", "lines": [{"itemId": A, "qty": 1, "price": 80}]}), "")
    # 超量:退 41 > 发货 40
    over = dict(draft, reason="超量测试", lines=[dict(draft["lines"][0], qty=41)])
    over_id = ok(call("POST", "/biz/sales_return", T["sunjiu"], over))["id"]
    rejected("退货数量超过发货数量被拦截", call("POST", f"/biz/sales_return/{over_id}/submit", T["sunjiu"], {"ccUserIds": []}), "剩余数量")
    # 改价
    bad = dict(draft, reason="改价测试", lines=[dict(draft["lines"][0], qty=1, price=70)])
    bad_id = ok(call("POST", "/biz/sales_return", T["sunjiu"], bad))["id"]
    rejected("退货单价与原发货单价不一致被拦截", call("POST", f"/biz/sales_return/{bad_id}/submit", T["sunjiu"], {"ccUserIds": []}), "下推")
    # 正常退 25(>50% 触发审核黄色)
    ret_draft = dict(draft, reason="货物破损", lines=[dict(draft["lines"][0], qty=25)])
    ret_id = ok(call("POST", "/biz/sales_return", T["sunjiu"], ret_draft))["id"]
    r = get("sales_return", ret_id)
    check("退货单金额服务端重算 = 25 × 80 = 2000", float(r["totalAmount"]) == 2000, r["totalAmount"])
    f = facts("sales_return", ret_id)
    check("审核核对:退货占原发货 62.5% 超 50% 给黄色提示", any(x["level"] == "warn" and "62.5" in x["zh"] for x in f), f)
    r = run("sales_return", ret_id, ["zhaoliu", "zhengshiyi"])
    check("退货单审批通过(部门负责人 → 库管员收货确认)", r["status"] == "approved", r["status"])
    sq, sa = stock(A, W1)
    check("库存加回 25:60 → 85,金额按原出库单价 50 加回(85 × 50 = 4250)", sq == 85 and sa == 4250, (sq, sa))
    dn = get("delivery_note", dn_id)
    check("发货单行已退数量回写 25", float(dn["lines"][0]["returnedQty"]) == 25, dn["lines"][0].get("returnedQty"))
    sc = get("sales_contract", sc_id)
    check("销售合同行已发货 40 → 15 减回", float(sc["lines"][0]["shippedQty"]) == 15, sc["lines"][0]["shippedQty"])
    ls, tot = vlines(r["docNo"])
    check("凭证:借 主营业务收入-贸易 2000", amt(ls, "6001.01", 0) == 2000, ls)
    check("凭证:贷 应收账款 2000,带客户与销售合同 CT 码", amt(ls, "1122", 1) == 2000 and any(l[0] == "1122" and l[3] == cust and l[4] == sc["contractCode"] for l in ls), ls)
    check("凭证:借 库存商品 / 贷 主营业务成本 = 1250(25 × 50)", amt(ls, "1405", 0) == 1250 and amt(ls, "6401", 1) == 1250, ls)
    check("凭证借贷平衡", ls and tot[0] == tot[1] and tot[0] == 3250, tot)
    check("退货后原发货单可退数量只剩 15:再下推预填 15", float(ok(call("POST", f"/biz/delivery_note/{dn_id}/push/sales_return", T["sunjiu"]))["lines"][0]["qty"]) == 15)
    again = dict(draft, reason="二次超量", lines=[dict(draft["lines"][0], qty=20)])
    again_id = ok(call("POST", "/biz/sales_return", T["sunjiu"], again))["id"]
    rejected("累计退货(25 + 20)超过发货 40 被拦截", call("POST", f"/biz/sales_return/{again_id}/submit", T["sunjiu"], {"ccUserIds": []}), "剩余数量")

    # ---------------- 采购退货 ----------------
    print("③ 采购退货:入库单下推 → 按原入库成本出库 → 订单已入库减回 → 库存不足拦截")
    po_id = new_doc("purchase_order", {"currency": "CNY", "supplierId": supp, "projectId": PROJECT, "lines": [{"itemId": P, "qty": 100, "price": 20}]})
    run("purchase_order", po_id, ["zhaoliu", "wangwu"])
    _, gr_id = push("purchase_order", po_id, "goods_receipt", {"warehouseId": W1})
    gr = run("goods_receipt", gr_id, ["zhaoliu"])
    check("入库 100 → 库存 100 / 2000", stock(P, W1) == (100, 2000), stock(P, W1))
    pdraft = ok(call("POST", f"/biz/goods_receipt/{gr_id}/push/purchase_return", T["sunjiu"]))
    check("下推预填:供应商 / 入库仓 / 来源入库单 / 剩余 100", pdraft["supplierId"] == supp and pdraft["warehouseId"] == W1 and pdraft["receiptId"] == gr_id and float(pdraft["lines"][0]["qty"]) == 100, pdraft)
    pret = dict(pdraft, reason="质量不合格", lines=[dict(pdraft["lines"][0], qty=30)])
    pret_id = ok(call("POST", "/biz/purchase_return", T["sunjiu"], pret))["id"]
    pr = run("purchase_return", pret_id, ["zhaoliu", "zhengshiyi"])
    check("采购退货单审批通过(部门负责人 → 库管员出库确认)", pr["status"] == "approved", pr["status"])
    check("库存 100 → 70,金额按原入库成本 600 出库 → 1400", stock(P, W1) == (70, 1400), stock(P, W1))
    gr = get("goods_receipt", gr_id)
    check("入库单行已退数量回写 30", float(gr["lines"][0]["returnedQty"]) == 30, gr["lines"][0].get("returnedQty"))
    po = get("purchase_order", po_id)
    check("采购订单行已入库 100 → 70 减回", float(po["lines"][0]["receivedQty"]) == 70, po["lines"][0]["receivedQty"])
    ls, tot = vlines(pr["docNo"])
    check("凭证:借 应付账款 600(带供应商与采购合同 CT),贷 库存商品 600", amt(ls, "2202.01", 0) == 600 and amt(ls, "1405", 1) == 600 and any(l[0] == "2202.01" and l[3] == supp for l in ls), ls)
    check("凭证借贷平衡", ls and tot[0] == tot[1], tot)
    rejected("退货 80 > 入库剩余 70 被拦截", call("POST", f"/biz/purchase_return/{ok(call('POST', '/biz/purchase_return', T['sunjiu'], dict(pdraft, reason='超量', lines=[dict(pdraft['lines'][0], qty=80)])))['id']}/submit", T["sunjiu"], {"ccUserIds": []}), "剩余数量")
    # 库存不足:先把 P 发货 60,库存只剩 10,再退 20(没超过入库剩余 70)
    dn2 = run("delivery_note", ship(W1, cust, [(P, 60, 30)]), ["zhaoliu"])
    check("发货 60 后库存剩 10", stock(P, W1)[0] == 10, stock(P, W1))
    short_id = ok(call("POST", "/biz/purchase_return", T["sunjiu"], dict(pdraft, reason="库存不足", lines=[dict(pdraft["lines"][0], qty=20)])))["id"]
    rejected("仓库库存不足被拦截", call("POST", f"/biz/purchase_return/{short_id}/submit", T["sunjiu"], {"ccUserIds": []}), "库存不足")
    cur = get("purchase_return", short_id)
    ok(call("PUT", f"/biz/purchase_return/{short_id}", T["sunjiu"], {**cur, "lines": [dict(cur["lines"][0], qty=5)]}))
    check("改成 5 后可以提交", call("POST", f"/biz/purchase_return/{short_id}/submit", T["sunjiu"], {"ccUserIds": []})[0] < 300)
    f = facts("purchase_return", short_id)
    check("审核核对可正常返回", isinstance(f, list))

    # ---------------- 盘点 ----------------
    print("④ 盘点:盘盈盘亏、审批时点重算、凭证")
    stock_in(W1, [(K, 50, 10), (L, 20, 8)], supp)
    cnt_id = new_doc("stock_count", {"warehouseId": W1, "lines": [{"itemId": K, "countQty": 45, "remark": "少 5"}, {"itemId": L, "countQty": 23}]})
    cnt = get("stock_count", cnt_id)
    lk = next(x for x in cnt["lines"] if x["itemId"] == K)
    ll = next(x for x in cnt["lines"] if x["itemId"] == L)
    check("保存时按账面算差异:K 账面 50 实盘 45 差 -5 单价 10 差异 -50", float(lk["bookQty"]) == 50 and float(lk["diffQty"]) == -5 and float(lk["unitCost"]) == 10 and float(lk["diffAmount"]) == -50, lk)
    check("L 盘盈 3 × 8 = 24;表头盘盈 24 / 盘亏 50", float(ll["diffAmount"]) == 24 and float(cnt["gainAmount"]) == 24 and float(cnt["lossAmount"]) == 50, (ll, cnt["gainAmount"], cnt["lossAmount"]))
    dup = call("POST", "/biz/stock_count", T["sunjiu"], {**ok(call("GET", "/biz/stock_count/defaults", T["sunjiu"])), "warehouseId": W1, "lines": [{"itemId": K, "countQty": 1}, {"itemId": K, "countQty": 2}]})
    dup_id = dup[1]["data"]["id"]
    rejected("同一张盘点单里物料重复被拦截", call("POST", f"/biz/stock_count/{dup_id}/submit", T["sunjiu"], {"ccUserIds": []}), "重复")
    ok(call("POST", f"/biz/stock_count/{cnt_id}/submit", T["sunjiu"], {"ccUserIds": []}))
    f = facts("stock_count", cnt_id)
    check("审核核对:盘亏金额 50 占账面 500 的 10% 超 5% 给红色", any(x["level"] == "risk" and "盘亏" in x["zh"] for x in f), f)
    # 盘点提交后又入库 10(账面 60):审批时点按 60 重算,盘亏 15
    stock_in(W1, [(K, 10, 10)], supp)
    approve_all("stock_count", cnt_id, ["zhaoliu", "wangwu"])
    cnt = get("stock_count", cnt_id)
    created_docs.append(cnt["docNo"])
    lk = next(x for x in cnt["lines"] if x["itemId"] == K)
    check("盘点单审批通过", cnt["status"] == "approved", cnt["status"])
    check("审批时点重算:K 账面 60 实盘 45 差 -15 差异 -150,已写回明细", float(lk["bookQty"]) == 60 and float(lk["diffQty"]) == -15 and float(lk["diffAmount"]) == -150, lk)
    check("表头盘盈 24 / 盘亏 150 / 单据金额 174", float(cnt["gainAmount"]) == 24 and float(cnt["lossAmount"]) == 150 and float(cnt["totalAmount"]) == 174, cnt)
    check("库存:K 60 → 45(600 - 150 = 450),L 20 → 23(160 + 24 = 184)", stock(K, W1) == (45, 450) and stock(L, W1) == (23, 184), (stock(K, W1), stock(L, W1)))
    ls, tot = vlines(cnt["docNo"])
    check("凭证:盘盈 借 库存商品 24 贷 待处理财产损溢 24", amt(ls, "1405", 0) == 24 and amt(ls, "1901", 1) == 24, ls)
    check("凭证:盘亏 借 待处理财产损溢 150 贷 库存商品 150", amt(ls, "1901", 0) == 150 and amt(ls, "1405", 1) == 150, ls)
    check("凭证借贷平衡", ls and tot[0] == tot[1] and tot[0] == 174, tot)
    kc = ok(call("POST", "/biz/stock_count", T["zhengshiyi"], {**ok(call("GET", "/biz/stock_count/defaults", T["zhengshiyi"])), "warehouseId": W1, "lines": [{"itemId": K, "countQty": 44}]}))["id"]
    kv = get("stock_count", kc, "zhengshiyi")
    check("库管员可新建盘点单,看得到账面数 / 实盘数,看不到结存单价与差异金额", float(kv["lines"][0]["countQty"]) == 44 and kv["lines"][0]["bookQty"] is not None and kv["lines"][0]["unitCost"] is None and kv["lines"][0]["diffAmount"] is None and kv["gainAmount"] is None and kv["lossAmount"] is None, kv)

    # ---------------- 调拨 ----------------
    print("⑤ 调拨:两仓数量与金额、不生成凭证")
    stock_in(W1, [(TR, 40, 12.5)], supp)
    tr_id = new_doc("stock_transfer", {"fromWarehouseId": W1, "toWarehouseId": W2, "lines": [{"itemId": TR, "qty": 16}]})
    t0 = get("stock_transfer", tr_id)
    check("单价取调出仓结存单价 12.5,金额 200", float(t0["lines"][0]["price"]) == 12.5 and float(t0["totalAmount"]) == 200, t0["lines"][0])
    same = call("POST", "/biz/stock_transfer", T["sunjiu"], {**ok(call("GET", "/biz/stock_transfer/defaults", T["sunjiu"])), "fromWarehouseId": W1, "toWarehouseId": W1, "lines": [{"itemId": TR, "qty": 1}]})
    rejected("调出调入仓相同被拦截", call("POST", f"/biz/stock_transfer/{same[1]['data']['id']}/submit", T["sunjiu"], {"ccUserIds": []}), "不能相同")
    big = ok(call("POST", "/biz/stock_transfer", T["sunjiu"], {**ok(call("GET", "/biz/stock_transfer/defaults", T["sunjiu"])), "fromWarehouseId": W1, "toWarehouseId": W2, "lines": [{"itemId": TR, "qty": 99}]}))["id"]
    rejected("调出仓库存不足被拦截", call("POST", f"/biz/stock_transfer/{big}/submit", T["sunjiu"], {"ccUserIds": []}), "库存不足")
    tr = run("stock_transfer", tr_id, ["zhaoliu", "zhengshiyi"])
    check("调拨单审批通过(部门负责人 → 库管员确认)", tr["status"] == "approved", tr["status"])
    check("调出仓 40 → 24,金额 500 → 300", stock(TR, W1) == (24, 300), stock(TR, W1))
    check("调入仓 16 / 200(同金额入库,单价 12.5)", stock(TR, W2) == (16, 200), stock(TR, W2))
    check("两条库存流水 docType = stock_transfer,金额一负一正", moves(tr["docNo"]) == [(TR, -16.0, -200.0), (TR, 16.0, 200.0)] or sorted(moves(tr["docNo"])) == sorted([(TR, -16.0, -200.0), (TR, 16.0, 200.0)]), moves(tr["docNo"]))
    time.sleep(1)
    check("调拨不生成凭证", sql(f"select count(*) from \"Voucher\" where \"sourceNo\" = '{tr['docNo']}'") == "0")
    kv = get("stock_transfer", tr_id, "zhengshiyi")
    check("库管员看得到调拨数量,看不到单价与金额", kv["lines"][0]["qty"] is not None and kv["lines"][0]["price"] is None and kv["lines"][0]["amount"] is None and kv["totalAmount"] is None, kv)

    # ---------------- 到岸费用分摊 ----------------
    print("⑥ 到岸费用分摊:抬高库存单价、货卖完进销售成本、凭证")
    gr_lc = stock_in(W1, [(X, 10, 100), (Y, 5, 200)], supp)
    stock_in(W1, [(Z, 4, 50)], supp)
    dn_y = run("delivery_note", ship(W1, cust, [(Y, 5, 300)]), ["zhaoliu"])
    check("Y 已全部卖完,X 库存 10 / 1000", stock(Y, W1)[0] == 0 and stock(X, W1) == (10, 1000), (stock(Y, W1), stock(X, W1)))
    ldraft = ok(call("POST", f"/biz/goods_receipt/{gr_lc['id']}/push/landed_cost", T["sunjiu"]))
    check("下推带出入库单全部 2 行,货值 1000 / 1000", len(ldraft["lines"]) == 2 and sorted(float(x["goodsValue"]) for x in ldraft["lines"]) == [1000, 1000], ldraft["lines"])
    ldraft.update({"partnerId": forwarder, "costType": "freight", "allocBy": "qty", "totalAmount": 300, "currency": "CNY"})
    lc_id = ok(call("POST", "/biz/landed_cost", T["sunjiu"], ldraft))["id"]
    lc = get("landed_cost", lc_id)
    la = {x["itemId"]: float(x["allocAmount"]) for x in lc["lines"]}
    check("按数量分摊 300:X(10)得 200、Y(5)得 100", la[X] == 200 and la[Y] == 100, la)
    f = facts("landed_cost", lc_id)
    check("审核核对:Y 货已售完给黄色提示;费用 300 占货值 2000 的 15% 不超 30%", any(x["level"] == "warn" and "售完" in x["zh"] for x in f) and not any("偏高" in x["zh"] for x in f), f)
    lc = run("landed_cost", lc_id, ["zhaoliu", "wangwu"])
    check("到岸费用单审批通过(部门负责人 → 财务审核)", lc["status"] == "approved", lc["status"])
    check("X 结存 10 / 1200:移动平均单价由 100 抬高到 120", stock(X, W1) == (10, 1200), stock(X, W1))
    check("Y 货已卖完:库存不变(0),该行标记进销售成本", stock(Y, W1) == (0, 0) and any(x["itemId"] == Y and x["toCogs"] for x in lc["lines"]) and any(x["itemId"] == X and not x["toCogs"] for x in lc["lines"]), lc["lines"])
    mv = moves(lc["docNo"])
    check("只有 X 写了库存流水:数量 0、金额 200", mv == [(X, 0.0, 200.0)], mv)
    ls, tot = vlines(lc["docNo"])
    check("凭证:借 库存商品 200 + 借 主营业务成本 100", amt(ls, "1405", 0) == 200 and amt(ls, "6401", 0) == 100, ls)
    check("凭证:贷 应付账款 300,往来 = 货代", amt(ls, "2202.01", 1) == 300 and any(l[0] == "2202.01" and l[3] == forwarder for l in ls), ls)
    check("凭证借贷平衡", ls and tot[0] == tot[1] and tot[0] == 300, tot)
    # 手工加行:第二张分摊单包含另一张入库单的行(只给入库单 + 物料,不给来源行)
    gr_z = sql(f"select id from \"GoodsReceipt\" where \"warehouseId\" = '{W1}' and status = 'approved' and id in (select \"docId\" from \"GoodsReceiptLine\" where \"itemId\" = '{Z}') limit 1")
    mix = {**ok(call("GET", "/biz/landed_cost/defaults", T["sunjiu"])), "partnerId": forwarder, "costType": "duty", "allocBy": "amount", "totalAmount": 100, "currency": "CNY",
           "lines": [{"receiptId": gr_lc["id"], "itemId": X}, {"receiptId": gr_z, "itemId": Z}]}
    mix_id = ok(call("POST", "/biz/landed_cost", T["sunjiu"], mix))["id"]
    mx = get("landed_cost", mix_id)
    check("手工加行:按入库单 + 物料定位来源行,带出仓库 / 数量 / 货值,按货值 1000:200 分摊 100(83.33 + 16.67)",
          all(x["sourceLine"] and x["warehouseId"] == W1 for x in mx["lines"]) and sorted(float(x["allocAmount"]) for x in mx["lines"]) == [16.67, 83.33], mx["lines"])
    badmix = call("POST", "/biz/landed_cost", T["sunjiu"], {**mix, "lines": [{"receiptId": gr_lc["id"], "itemId": Z}]})
    rejected("入库单里没有该物料的行被拦截", badmix, "入库单")
    draft_gr = new_doc("goods_receipt", {"currency": "CNY", "warehouseId": W1, "supplierId": supp, "lines": [{"itemId": Z, "qty": 1, "price": 1}]})
    unapproved = call("POST", "/biz/landed_cost", T["sunjiu"], {**mix, "lines": [{"receiptId": draft_gr, "itemId": Z}]})
    unapproved_id = unapproved[1].get("data", {}).get("id") if unapproved[0] < 300 else None
    check("来源入库单未审批:保存后提交被拦截", unapproved_id is not None and call("POST", f"/biz/landed_cost/{unapproved_id}/submit", T["sunjiu"], {"ccUserIds": []})[0] == 400, unapproved)
    rejected("费用金额为 0 被拦截", call("POST", "/biz/landed_cost", T["sunjiu"], {**mix, "totalAmount": 0}), "")

    # ---------------- 信用额度 ----------------
    print("⑦ 客户信用额度:超额度发货单被拒、退货与收款冲减在途")
    cr = master("partner", {"code": "", "nameZh": f"信用测试客户{TAG}", "nameEn": f"Credit Customer {TAG}", "kinds": ["customer"]})
    stock_in(W1, [(C, 100, 10)], supp)
    set_limit = lambda v: ok(call("PUT", f"/masterdata/admin/partner/{cr}", T["wangwu"], {"creditLimit": v}))
    submit_dn = lambda i: call("POST", f"/biz/delivery_note/{i}/submit", T["sunjiu"], {"ccUserIds": []})
    d1 = run("delivery_note", ship(W1, cr, [(C, 10, 50)]), ["zhaoliu"])
    check("未设额度的客户不受控制:发货 500 通过", d1["status"] == "approved")
    # 退货 2 × 50 = 100
    _, r1 = push("delivery_note", d1["id"], "sales_return", {"reason": "信用测试退货"})
    r1d = get("sales_return", r1)
    r1d["lines"][0]["qty"] = 2
    ok(call("PUT", f"/biz/sales_return/{r1}", T["sunjiu"], r1d))
    run("sales_return", r1, ["zhaoliu", "zhengshiyi"])
    # 收款 100
    rc = new_doc("receipt", {"currency": "CNY", "partnerId": cr, "totalAmount": 100})
    run("receipt", rc, ["wangwu"])
    # 在途 = 500 − 100(退货)− 100(收款)= 300;再发 100 → 400
    d2 = ship(W1, cr, [(C, 2, 50)])
    set_limit(399.99)
    rejected("在途 300 + 本单 100 > 额度 399.99:发货单提交被拒", submit_dn(d2), "信用额度")
    status, body = submit_dn(d2)
    check("拒绝提示带额度 / 在途 / 本单金额", "399.99" in str(body.get("message")) and "300" in str(body.get("message")) and "100" in str(body.get("message")), body.get("message"))
    set_limit(400)
    check("额度调到 400(等于在途 + 本单)后可以提交", submit_dn(d2)[0] < 300)
    f = facts("delivery_note", d2)
    check("审核核对:发货单带信用额度占用比例", any("信用额度" in x["zh"] for x in f), f)
    approve_all("delivery_note", d2, ["zhaoliu"])
    created_docs.append(get("delivery_note", d2)["docNo"])
    d3 = ship(W1, cr, [(C, 1, 50)])
    rejected("发货单审批通过后在途 400,再发 50 超额度被拒", submit_dn(d3), "信用额度")
    set_limit(5000)
    check("调高额度到 5000 后可提交", submit_dn(d3)[0] < 300)

    # ---------------- 权限 ----------------
    print("⑧ 库管员字段权限与功能权限")
    kv = get("sales_return", ret_id, "zhengshiyi")
    check("库管员可查看销售退货单,金额与单价被隐藏", kv["totalAmount"] is None and kv["lines"][0]["price"] is None and kv["lines"][0]["amount"] is None, kv)
    kv = get("purchase_return", pret_id, "zhengshiyi")
    check("库管员查看采购退货单,金额与单价被隐藏", kv["totalAmount"] is None and kv["lines"][0]["price"] is None, kv)
    check("库管员无到岸费用分摊单权限", call("GET", f"/biz/landed_cost/{lc_id}", T["zhengshiyi"])[0] == 403)
    check("库管员不能新建销售退货单", call("POST", "/biz/sales_return", T["zhengshiyi"], {})[0] == 403)
    check("工程人员(无贸易权限)看不到新单据", all(call("GET", f"/biz/{t}", T["zhangsan"])[0] == 403 for t in ["sales_return", "purchase_return", "stock_count", "stock_transfer", "landed_cost"]))
    meta = ok(call("GET", "/biz/sales_return/meta", T["sunjiu"]))
    check("销售退货单 meta:退货原因必填、客户与来源只读", next(f for f in meta["fields"] if f["key"] == "reason")["required"] and next(f for f in meta["fields"] if f["key"] == "customerId")["readonly"], meta["fields"])

finally:
    print("清理:作废本次凭证、停用测试主数据")
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
    for entity, mid in created_master:
        call("PUT", f"/masterdata/admin/{entity}/{mid}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
