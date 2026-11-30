#!/usr/bin/env python3
"""零售端到端测试(只用标准库):调价单 / 价格表、促销单、门店商品上下限、门店要货单 → 调拨单、日结单取价与让利、商品毛利。

用法:python3 scripts/retail-test.py [API地址]
前提:已执行 pnpm seed(商业公司 CTSVC:店长 yanshiba、店员 huashijiu、会计 jinershi、库管 wuershiyi),server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:每次新建配送仓、门店仓、经营项目、门店、两个商品(同时作为演示数据);结束时作废本次凭证、停用本次主数据;单据不删除。
覆盖:
  调价      全部门店 / 门店专属标价与会员价、原价与调幅带出、重复商品被拒、调幅超 30% 提示、取价接口
  促销      按折扣率算促销价、促销价高于标价被拒、日期倒挂被拒、促销期内优先于标价、重叠提示
  要货      上下限主数据(下限大于上限被拒)、按「低于下限补到上限」自动生成、在途抵减、下推调拨(部分配送、回写、超量被拒)
  日结      单价 0 按价格表 / 促销价带出、记标价、低于标价提示让利、扣库存成本
  毛利      按门店 × 商品:销量、收入、成本、毛利、让利、促销销量
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
TODAY = date.today()
passed, failed = 0, 0
created_docs = []
created_masters = []


def call(method, path, token=None, body=None, company=None):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {}), **({"X-Company": company} if company else {})},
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
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else str(detail)[:400]}")


def rejected(name, res, text, code=400):
    status, body = res
    check(name, status == code and text in str(body.get("message")), f"{status} {body.get('message')}")


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-F", "|", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


USERS = ["huashijiu", "yanshiba", "jinershi", "wuershiyi", "sunjiu", "admin", "sysadmin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
C = "huashijiu"  # 店员
APPROVERS = ["yanshiba", "jinershi", "wuershiyi"]


def get(doc_type, doc_id, user=C):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def run_approvals(doc_type, doc_id, max_rounds=6):
    who = []
    for _ in range(max_rounds):
        progressed = False
        for u in APPROVERS:
            status, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            if status != 200:
                continue
            task = res["data"]["actions"]["approveTaskId"]
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                who.append(u)
                progressed = True
                break
        if not progressed:
            break
    return who


def save(doc_type, body, user=C):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return call("POST", f"/biz/{doc_type}", T[user], d)


def create(doc_type, body, user=C):
    return ok(save(doc_type, body, user))["id"]


def submit(doc_type, doc_id, user=C):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []})


def approved(doc_type, doc_id, user=C):
    ok(submit(doc_type, doc_id, user))
    who = run_approvals(doc_type, doc_id)
    d = get(doc_type, doc_id, user)
    created_docs.append(d["docNo"])
    return who, d


def vlines(doc_no):
    """[(科目, 借, 贷, 项目, 部门, 往来单位, 合同码)]"""
    for _ in range(10):
        out = sql(f"select l.\"accountCode\", l.debit, l.credit, coalesce(l.\"projectId\",''), coalesce(l.\"deptId\",''), coalesce(l.\"partnerId\",''), coalesce(l.\"contractCode\",'') from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where v.\"sourceNo\" = '{doc_no}' and v.status <> 'void' order by l.seq")
        if out:
            return [(r[0], float(r[1]), float(r[2]), r[3], r[4], r[5], r[6]) for r in (x.split("|") for x in out.splitlines())]
        time.sleep(0.5)
    return []


def amt(lines, account, side):
    return round(sum(l[1 + side] for l in lines if l[0] == account), 2)


def facts(doc_type, doc_id, user="yanshiba"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


def stock(item_id, wh):
    r = sql(f"select coalesce(sum(qty),0), coalesce(sum(amount),0) from \"StockMove\" where \"itemId\"='{item_id}' and \"warehouseId\"='{wh}'").split("|")
    return float(r[0]), float(r[1])


def opening(item_id, wh, qty, price, n):
    sql(f"insert into \"StockMove\" (id, \"itemId\", \"warehouseId\", qty, amount, \"unitCost\", \"docType\", \"docId\", \"docNo\", \"moveDate\") "
        f"values ('rtt{TAG}{n}', '{item_id}', '{wh}', {qty}, {round(qty * price, 2)}, {price}, 'stock_opening', 'opening', 'OPENING', '{TODAY}')")


def new_master(entity, body, user="admin"):
    i = ok(call("POST", f"/masterdata/admin/{entity}", T[user], body))["id"]
    created_masters.append((entity, i))
    return i


def balance(member_id):
    return float(sql(f"select balance from \"Member\" where id = '{member_id}'"))



try:
    print("准备:配送仓、门店仓、经营项目、门店、商品、期初库存")
    orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
    SVC, HQ, STORE_DEPT = orgs["CTSVC"]["id"], orgs["HQ"]["id"], orgs["CTSVC-STORE"]["id"]
    ch = {c["code"]: c["id"] for c in ok(call("GET", "/masterdata/entity/payment-channel/options", T[C]))}
    DC = new_master("warehouse", {"nameZh": f"测试配送仓{TAG}", "nameEn": f"Test DC {TAG}"})
    WH = new_master("warehouse", {"nameZh": f"测试门店仓R{TAG}", "nameEn": f"Test Store WH R{TAG}"})
    PJ = new_master("project", {"nameZh": f"测试零售经营{TAG}", "nameEn": f"Test Retail Ops {TAG}", "kind": "store"})
    S = new_master("store", {"nameZh": f"测试超市{TAG}", "nameEn": f"Test Mart {TAG}", "kind": "retail", "deptId": STORE_DEPT, "warehouseId": WH, "projectId": PJ, "consume": "item"})
    A = new_master("item", {"nameZh": f"测试矿泉水{TAG}", "nameEn": f"Test Water R{TAG}", "uom": "btl"})
    B = new_master("item", {"nameZh": f"测试面粉{TAG}", "nameEn": f"Test Flour {TAG}", "uom": "bag"})
    opening(A, DC, 500, 1, 1)
    opening(B, DC, 100, 20, 2)
    opening(A, WH, 5, 1, 3)
    today = str(TODAY)

    def prices(store=None):
        q = f"/retail/prices?date={today}&itemIds={A},{B}" + (f"&storeId={store}" if store else "")
        return ok(call("GET", q, T[C]))

    # ---------------- ① 行业包 ----------------
    print("① 行业包")
    rejected("工程公司不能新建调价单", call("GET", "/biz/price_change/defaults", T["admin"], company=HQ), "", 403)
    check("商业公司可以新建调价单", call("GET", "/biz/price_change/defaults", T["admin"], company=SVC)[0] == 200)
    check("贸易业务员没有零售权限", call("GET", "/biz/price_change/defaults", T["sunjiu"])[0] == 403)

    # ---------------- ② 调价 ----------------
    print("② 调价与价格表")
    rejected("同一商品重复被拒", save("price_change", {"effectiveDate": today, "reason": "重复", "lines": [{"itemId": A, "newPrice": 2}, {"itemId": A, "newPrice": 3}]}), "重复")
    p1 = create("price_change", {"effectiveDate": today, "reason": f"首次定价{TAG}", "lines": [{"itemId": A, "newPrice": 2, "memberPrice": 1.8}, {"itemId": B, "newPrice": 50}]})
    check("首次定价没有原价", all(l["oldPrice"] is None for l in get("price_change", p1)["lines"]))
    who, _ = approved("price_change", p1)
    check("调价审批:店长 → 会计", who == ["yanshiba", "jinershi"], who)
    pr = prices(S)
    check("取价:水 2、会员价 1.8、面粉 50", float(pr[A]["price"]) == 2 and float(pr[A]["memberPrice"]) == 1.8 and float(pr[B]["price"]) == 50 and not pr[A]["promo"], pr)
    p2 = create("price_change", {"storeId": S, "effectiveDate": today, "reason": "门店专属", "lines": [{"itemId": A, "newPrice": 2.2}]})
    l2 = get("price_change", p2)["lines"][0]
    check("门店调价带出原价 2、调幅 10%", float(l2["oldPrice"]) == 2 and float(l2["changePct"]) == 10, l2)
    approved("price_change", p2)
    check("门店专属标价优先:本店 2.2,其他门店仍 2", float(prices(S)[A]["price"]) == 2.2 and float(prices()[A]["price"]) == 2)
    p3 = create("price_change", {"storeId": S, "effectiveDate": today, "reason": "大幅调价", "lines": [{"itemId": B, "newPrice": 80}]})
    f = facts("price_change", p3, C)
    check("审核核对:调幅超过 30% 提示", any(x["level"] == "warn" and "+60" in x["zh"] for x in f), f)

    # ---------------- ③ 促销 ----------------
    print("③ 促销")
    end = str(TODAY + timedelta(days=3))
    rejected("促销价高于标价被拒", save("promotion", {"promoName": "x", "storeId": S, "startDate": today, "endDate": end, "lines": [{"itemId": A, "promoPrice": 3}]}), "高于标价")
    rejected("没有促销价也没有折扣率被拒", save("promotion", {"promoName": "x", "storeId": S, "startDate": today, "endDate": end, "lines": [{"itemId": A}]}), "请填促销价")
    bad = create("promotion", {"promoName": "x", "storeId": S, "startDate": end, "endDate": today, "lines": [{"itemId": A, "promoPrice": 1}]})
    rejected("结束日早于开始日被拒", submit("promotion", bad), "不能早于")
    pm = create("promotion", {"promoName": f"开业七五折{TAG}", "storeId": S, "startDate": today, "endDate": end, "lines": [{"itemId": A, "discountPct": 25}]})
    lm = get("promotion", pm)["lines"][0]
    check("按折扣率算促销价 2.2 × 75% = 1.65", float(lm["listPrice"]) == 2.2 and float(lm["promoPrice"]) == 1.65, lm)
    who, _ = approved("promotion", pm)
    pr = prices(S)
    check("促销期内取促销价 1.65(标价仍 2.2)", float(pr[A]["price"]) == 1.65 and pr[A]["promo"] and float(pr[A]["listPrice"]) == 2.2, pr)
    pm2 = create("promotion", {"promoName": "重叠", "storeId": S, "startDate": today, "endDate": today, "lines": [{"itemId": A, "promoPrice": 1.5}]})
    f = facts("promotion", pm2, C)
    check("审核核对:与已有促销重叠提示", any(x["level"] == "warn" and "重叠" in x["zh"] for x in f), f)

    # ---------------- ④ 要货与调拨 ----------------
    print("④ 门店要货 → 调拨")
    rejected("库存下限大于上限被拒", call("POST", "/masterdata/admin/store-stock-level", T["admin"], {"storeId": S, "itemId": A, "minQty": 50, "maxQty": 10}), "不能大于上限")
    new_master("store-stock-level", {"storeId": S, "itemId": A, "minQty": 20, "maxQty": 100})
    new_master("store-stock-level", {"storeId": S, "itemId": B, "minQty": 5, "maxQty": 30})
    rq = create("store_requisition", {"storeId": S, "fromWarehouseId": DC, "lines": []})
    rq_d = get("store_requisition", rq)
    check("按上下限自动生成:水 现存 5 → 补到 100 要 95,面粉 0 → 30", {l["itemId"]: (float(l["stockQty"]), float(l["qty"])) for l in rq_d["lines"]} == {A: (5, 95), B: (0, 30)} and rq_d["toWarehouseId"] == WH, rq_d["lines"])
    who, rq_d = approved("store_requisition", rq)
    check("要货由店长审批", who == ["yanshiba"], who)
    rq2 = create("store_requisition", {"storeId": S, "fromWarehouseId": DC, "lines": []})
    rejected("在途已够(现存 + 在途 ≥ 下限)不再要货", submit("store_requisition", rq2), "没有要货明细")
    tr = ok(call("POST", f"/biz/store_requisition/{rq}/push/stock_transfer", T[C]))
    check("下推调拨:配送仓 → 门店仓,带出要货量", tr["fromWarehouseId"] == DC and tr["toWarehouseId"] == WH and {l["itemId"]: float(l["qty"]) for l in tr["lines"]} == {A: 95, B: 30}, tr)
    t1 = ok(call("POST", "/biz/stock_transfer", T[C], {**tr, "lines": [{**l, "qty": 50 if l["itemId"] == A else l["qty"]} for l in tr["lines"]]}))["id"]
    who, _ = approved("stock_transfer", t1)
    check("调拨:店长 → 库管确认", who == ["yanshiba", "wuershiyi"], who)
    rq_d = get("store_requisition", rq)
    check("回写已配送:水 50、面粉 30", {l["itemId"]: float(l["transferredQty"]) for l in rq_d["lines"]} == {A: 50, B: 30}, rq_d["lines"])
    tr2 = ok(call("POST", f"/biz/store_requisition/{rq}/push/stock_transfer", T[C]))
    check("再次下推只剩水 45", {l["itemId"]: float(l["qty"]) for l in tr2["lines"]} == {A: 45}, tr2["lines"])
    t2bad = ok(call("POST", "/biz/stock_transfer", T[C], {**tr2, "lines": [{**tr2["lines"][0], "qty": 60}]}))["id"]
    rejected("调拨超过未配送量被拒", submit("stock_transfer", t2bad), "剩余")
    t2 = ok(call("POST", "/biz/stock_transfer", T[C], tr2))["id"]
    approved("stock_transfer", t2)
    check("门店库存:水 100、面粉 30", stock(A, WH) == (100, 100) and stock(B, WH) == (30, 600), (stock(A, WH), stock(B, WH)))
    check("要货单进度:全部配送", any(p["done"] == p["total"] == 125 for p in get("store_requisition", rq)["progress"]))

    # ---------------- ⑤ 日结取价 ----------------
    print("⑤ 日结单取价与让利")
    ds = create("daily_settlement", {"storeId": S, "taxInclusive": True, "lines": [{"itemId": A, "qty": 10, "price": 0}, {"itemId": B, "qty": 2, "price": 45}],
                                     "payments": [{"channelId": ch["CASH"], "amount": 106.5}]})
    d = get("daily_settlement", ds)
    la = next(l for l in d["lines"] if l["itemId"] == A)
    lb = next(l for l in d["lines"] if l["itemId"] == B)
    check("单价 0 按促销价带出 1.65,记标价并标促销", float(la["price"]) == 1.65 and float(la["listPrice"]) == 1.65 and la["promo"], la)
    check("手填单价保留 45,记标价 50", float(lb["price"]) == 45 and float(lb["listPrice"]) == 50 and not lb["promo"], lb)
    check("日结金额 106.5", float(d["totalAmount"]) == 106.5, d["totalAmount"])
    f = facts("daily_settlement", ds, C)
    check("审核核对:低于价格表售卖,让利 10", any(x["level"] == "warn" and "低于价格表" in x["zh"] and "10.00" in x["zh"] for x in f), f)
    _, d = approved("daily_settlement", ds)
    check("销售成本 10×1 + 2×20 = 50", float(d["costAmount"]) == 50, d["costAmount"])

    # ---------------- ⑥ 商品毛利 ----------------
    print("⑥ 商品毛利")
    rep = ok(call("GET", f"/retail/item-margin?from={today}&to={today}&storeId={S}", T["yanshiba"]))
    ra = next((r for r in rep["rows"] if r["itemId"] == A), None)
    rb = next((r for r in rep["rows"] if r["itemId"] == B), None)
    check("水:销量 10、成本 10、促销销量 10、无让利、毛利 = 收入 − 成本", ra and float(ra["qty"]) == 10 and float(ra["cost"]) == 10 and float(ra["promoQty"]) == 10 and float(ra["discount"]) == 0
          and float(ra["margin"]) == round(float(ra["net"]) - 10, 2), ra)
    check("面粉:销量 2、成本 40、让利 10", rb and float(rb["qty"]) == 2 and float(rb["cost"]) == 40 and float(rb["discount"]) == 10, rb)
    check("没有毛利报表权限 403", call("GET", f"/retail/item-margin?from={today}&to={today}", T["sunjiu"])[0] == 403)
finally:
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["admin"])
    for entity, i in reversed(created_masters):
        call("PUT", f"/masterdata/admin/{entity}/{i}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
