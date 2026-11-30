#!/usr/bin/env python3
"""餐饮端到端测试(只用标准库):菜品配方(BOM)、中央厨房加工单、配送调拨、日结按配方扣原料、盘点差异、厨房领用、
团餐餐标与团餐结算、凭证、菜品成本卡与菜单分析、食材成本率与理论 / 实际用料差异。

用法:python3 scripts/catering-test.py [API地址]
前提:已执行 pnpm seed(商业公司 CTSVC:店长 yanshiba、店员 huashijiu、会计 jinershi、库管 wuershiyi),server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:每次新建仓库、经营项目、餐厅、食堂、客户、食材与菜品;结束时作废本次凭证、停用本次主数据;单据不删除。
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
    d.update({"currency": "NGN", **body})
    return call("POST", f"/biz/{doc_type}", T[user], d)


def create(doc_type, body, user=C):
    return ok(save(doc_type, body, user))["id"]


def update(doc_type, doc_id, changes, user=C):
    d = get(doc_type, doc_id, user)
    d.update(changes)
    return call("PUT", f"/biz/{doc_type}/{doc_id}", T[user], d)


def submit(doc_type, doc_id, user=C):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []})


def approved(doc_type, doc_id, user=C):
    ok(submit(doc_type, doc_id, user))
    who = run_approvals(doc_type, doc_id)
    d = get(doc_type, doc_id, user)
    created_docs.append(d["docNo"])
    return who, d


def push(src_type, src_id, target, user=C):
    return ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user]))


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


def balanced(lines):
    return lines and abs(sum(l[1] for l in lines) - sum(l[2] for l in lines)) < 0.005


def facts(doc_type, doc_id, user="yanshiba"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


def new_master(entity, body, user="admin"):
    i = ok(call("POST", f"/masterdata/admin/{entity}", T[user], body))["id"]
    created_masters.append((entity, i))
    return i



def stock(item_id, wh):
    r = sql(f"select coalesce(sum(qty),0), coalesce(sum(amount),0) from \"StockMove\" where \"itemId\"='{item_id}' and \"warehouseId\"='{wh}'").split("|")
    return round(float(r[0]), 3), round(float(r[1]), 2)


def opening(item_id, wh, qty, price, n):
    sql(f"insert into \"StockMove\" (id, \"itemId\", \"warehouseId\", qty, amount, \"unitCost\", \"docType\", \"docId\", \"docNo\", \"moveDate\") "
        f"values ('cat{TAG}{n}', '{item_id}', '{wh}', {qty}, {round(qty * price, 2)}, {price}, 'stock_opening', 'opening', 'OPENING', '{TODAY}')")


try:
    print("准备:厨房仓、餐厅仓、经营项目、餐厅、食堂、客户、食材 / 半成品 / 菜品、期初库存、配方")
    orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
    SVC, HQ, STORE_DEPT = orgs["CTSVC"]["id"], orgs["HQ"]["id"], orgs["CTSVC-STORE"]["id"]
    ch = {c["code"]: c["id"] for c in ok(call("GET", "/masterdata/entity/payment-channel/options", T[C]))}
    rate_ngn = float(sql("select coalesce((select rate from \"ExchangeRate\" where currency = 'NGN' and \"effectiveDate\" <= current_date order by \"effectiveDate\" desc limit 1), (select \"rateToBase\" from \"Currency\" where code = 'NGN'))"))
    WK = new_master("warehouse", {"nameZh": f"测试中央厨房{TAG}", "nameEn": f"Test Central Kitchen {TAG}"})
    WR = new_master("warehouse", {"nameZh": f"测试餐厅仓{TAG}", "nameEn": f"Test Restaurant WH {TAG}"})
    PJR = new_master("project", {"nameZh": f"测试餐厅经营{TAG}", "nameEn": f"Test Restaurant Ops {TAG}", "kind": "store"})
    PJC = new_master("project", {"nameZh": f"测试食堂经营{TAG}", "nameEn": f"Test Canteen Ops {TAG}", "kind": "store"})
    R = new_master("store", {"nameZh": f"测试中餐厅{TAG}", "nameEn": f"Test Restaurant {TAG}", "kind": "catering", "deptId": STORE_DEPT, "warehouseId": WR, "projectId": PJR, "consume": "recipe"})
    CT = new_master("store", {"nameZh": f"测试食堂{TAG}", "nameEn": f"Test Canteen {TAG}", "kind": "canteen", "deptId": STORE_DEPT, "warehouseId": WK, "projectId": PJC, "consume": "none"})
    CU = new_master("partner", {"nameZh": f"测试营地{TAG}", "nameEn": f"Test Camp {TAG}", "kinds": ["customer"]})
    it = {}
    for k, zh, uom in [("chili", "辣椒", "kg"), ("soy", "酱油", "L"), ("chicken", "鸡肉", "kg"), ("peanut", "花生", "kg"), ("rice", "大米", "kg"),
                       ("sauce", "宫保酱", "kg"), ("kungpao", "宫保鸡丁", "份"), ("bowl", "米饭", "份"), ("noodle", "无配方面条", "份")]:
        it[k] = new_master("item", {"nameZh": f"测试{zh}{TAG}", "nameEn": f"Test {k} {TAG}", "uom": uom})
    for n, (k, qty, price) in enumerate([("chili", 20, 4), ("soy", 10, 2), ("chicken", 50, 10), ("peanut", 10, 6), ("rice", 100, 1)]):
        opening(it[k], WK, qty, price, n)
    for prod, base, parts in [("sauce", 10, [("chili", 4), ("soy", 6)]), ("kungpao", 1, [("chicken", 0.2), ("peanut", 0.03), ("sauce", 0.05)]), ("bowl", 1, [("rice", 0.15)])]:
        b = create("bom", {"productId": it[prod], "version": f"V{TAG}", "baseQty": base, "lines": [{"itemId": it[i], "qty": q} for i, q in parts]})
        approved("bom", b)
    today = str(TODAY)

    # ---------------- ① 行业包与权限 ----------------
    print("① 行业包与权限")
    rejected("工程公司不能新建中央厨房加工单", call("GET", "/biz/kitchen_production/defaults", T["admin"], company=HQ), "", 403)
    check("商业公司可以新建", call("GET", "/biz/kitchen_production/defaults", T["admin"], company=SVC)[0] == 200)
    check("贸易业务员没有餐饮权限", call("GET", "/biz/group_meal/defaults", T["sunjiu"])[0] == 403)
    check("店员可以编配方(物料清单)", call("GET", "/biz/bom/defaults", T[C])[0] == 200)

    # ---------------- ② 中央厨房加工 ----------------
    print("② 中央厨房加工")
    bad = create("kitchen_production", {"warehouseId": WK, "lines": [{"itemId": it["noodle"], "qty": 5}]})
    rejected("没有配方的产出被拒", submit("kitchen_production", bad), "还没有已审批的配方")
    short = create("kitchen_production", {"warehouseId": WK, "lines": [{"itemId": it["sauce"], "qty": 1000}]})
    rejected("原料不够被拒", submit("kitchen_production", short), "库存不足")
    jg = create("kitchen_production", {"warehouseId": WK, "lines": [{"itemId": it["sauce"], "qty": 10}, {"itemId": it["kungpao"], "qty": 5}]})
    d = get("kitchen_production", jg)
    check("保存带出配方号", all(l["bomNo"] for l in d["lines"]), d["lines"])
    who, d = approved("kitchen_production", jg)
    check("加工审批:店长", who == ["yanshiba"], who)
    ls = {l["itemId"]: l for l in d["lines"]}
    check("宫保酱 10 kg 成本 28(单位 2.8)", float(ls[it["sauce"]]["costAmount"]) == 28 and float(ls[it["sauce"]]["unitCost"]) == 2.8, ls[it["sauce"]])
    check("同单后一行用前一行加工的酱:宫保鸡丁 5 份成本 11.6", float(ls[it["kungpao"]]["costAmount"]) == 11.6, ls[it["kungpao"]])
    check("单据加工成本 39.6", float(d["costAmount"]) == 39.6, d["costAmount"])
    check("库存:辣椒 16、宫保酱 9.75 / 27.3、鸡肉 49", stock(it["chili"], WK) == (16, 64) and stock(it["sauce"], WK) == (9.75, 27.3) and stock(it["chicken"], WK)[0] == 49,
          (stock(it["chili"], WK), stock(it["sauce"], WK), stock(it["chicken"], WK)))
    check("加工单是库存内部转换,不出凭证", sql(f"select count(*) from \"Voucher\" where \"sourceNo\" = '{d['docNo']}'") == "0")

    # ---------------- ③ 配送到餐厅、定价、日结按配方扣原料 ----------------
    print("③ 配送、定价、日结按配方扣原料")
    tr = create("stock_transfer", {"fromWarehouseId": WK, "toWarehouseId": WR, "lines": [
        {"itemId": it["sauce"], "qty": 5, "price": 0}, {"itemId": it["chicken"], "qty": 20, "price": 0}, {"itemId": it["peanut"], "qty": 5, "price": 0}, {"itemId": it["rice"], "qty": 50, "price": 0}]})
    approved("stock_transfer", tr)
    check("餐厅仓到货:鸡肉 20 / 200", stock(it["chicken"], WR) == (20, 200), stock(it["chicken"], WR))
    pc = create("price_change", {"storeId": R, "currency": "NGN", "effectiveDate": today, "reason": f"菜单定价{TAG}", "lines": [{"itemId": it["kungpao"], "newPrice": 3500}, {"itemId": it["bowl"], "newPrice": 500}]})
    approved("price_change", pc)
    ds = create("daily_settlement", {"storeId": R, "currency": "NGN", "taxInclusive": True, "lines": [{"itemId": it["kungpao"], "qty": 20, "price": 0}, {"itemId": it["bowl"], "qty": 30, "price": 0}],
                                     "payments": [{"channelId": ch["CASH"], "amount": 85000}]})
    _, d = approved("daily_settlement", ds)
    check("日结按配方扣原料:成本 40 + 3.6 + 2.8 + 4.5 = 50.9", abs(float(d["costAmount"]) - 50.9) < 0.01, d["costAmount"])
    check("餐厅仓:鸡肉剩 16、宫保酱剩 4、大米剩 45.5", stock(it["chicken"], WR)[0] == 16 and stock(it["sauce"], WR)[0] == 4 and stock(it["rice"], WR)[0] == 45.5,
          (stock(it["chicken"], WR), stock(it["sauce"], WR), stock(it["rice"], WR)))
    pd = create("stock_count", {"warehouseId": WR, "lines": [{"itemId": it["chicken"], "countQty": 15.5, "remark": "冻品解冻损耗"}]})
    approved("stock_count", pd)
    check("盘点:鸡肉盘亏 0.5", stock(it["chicken"], WR)[0] == 15.5, stock(it["chicken"], WR))

    # ---------------- ④ 厨房领用 ----------------
    print("④ 厨房领用")
    ly_bad = create("kitchen_issue", {"storeId": CT, "purpose": "group_meal", "lines": [{"itemId": it["rice"], "qty": 9999}]})
    rejected("领用超过库存被拒", submit("kitchen_issue", ly_bad), "库存不足")
    ly = create("kitchen_issue", {"storeId": CT, "purpose": "group_meal", "lines": [{"itemId": it["rice"], "qty": 10}, {"itemId": it["chicken"], "qty": 5}]})
    d = get("kitchen_issue", ly)
    check("仓库与经营项目取食堂设置", d["warehouseId"] == WK and d["projectId"] == PJC, d)
    who, d = approved("kitchen_issue", ly)
    check("领用审批:店长;成本 10 + 50 = 60", who == ["yanshiba"] and float(d["costAmount"]) == 60, (who, d["costAmount"]))
    vl = vlines(d["docNo"])
    check("凭证:借 主营业务成本 60 贷 库存商品,挂食堂项目", balanced(vl) and amt(vl, "6401", 0) == 60 and amt(vl, "1405", 1) == 60 and all(l[3] == PJC for l in vl), vl)
    waste = create("kitchen_issue", {"storeId": CT, "purpose": "waste", "lines": [{"itemId": it["peanut"], "qty": 0.5}]})
    f = facts("kitchen_issue", waste)
    check("报损提示核对原因", any(x["level"] == "warn" and "报损" in x["zh"] for x in f), f)

    # ---------------- ⑤ 团餐结算 ----------------
    print("⑤ 团餐餐标与结算")
    new_master("meal-rate", {"customerId": CU, "storeId": CT, "mealType": "lunch", "price": 3000, "currency": "NGN", "startDate": "2026-01-01"})
    new_master("meal-rate", {"customerId": CU, "mealType": "breakfast", "price": 1200, "currency": "NGN", "startDate": "2026-01-01"})
    new_master("meal-rate", {"customerId": CU, "mealType": "lunch", "price": 2500, "currency": "NGN", "startDate": "2026-01-01"})  # 不限食堂的,应让位于指定食堂
    d1, d2 = str(TODAY - timedelta(days=2)), str(TODAY - timedelta(days=1))
    period = {"storeId": CT, "customerId": CU, "currency": "NGN", "periodFrom": d1, "periodTo": today, "taxInclusive": True}
    tc_out = create("group_meal", {**period, "lines": [{"mealDate": str(TODAY + timedelta(days=1)), "mealType": "lunch", "qty": 10, "price": 0}]})
    rejected("日期不在结算期间被拒", submit("group_meal", tc_out), "不在结算期间")
    tc_dup = create("group_meal", {**period, "lines": [{"mealDate": d1, "mealType": "lunch", "qty": 10, "price": 0}, {"mealDate": d1, "mealType": "lunch", "qty": 5, "price": 0}]})
    rejected("同日同餐别重复行被拒", submit("group_meal", tc_dup), "重复")
    tc_norate = create("group_meal", {**period, "lines": [{"mealDate": d1, "mealType": "dinner", "qty": 10, "price": 0}]})
    rejected("查不到餐标且单价为 0 被拒", submit("group_meal", tc_norate), "团餐餐标")
    tax = "NG-VAT-OUT"
    tc = create("group_meal", {**period, "lines": [
        {"mealDate": d1, "mealType": "lunch", "qty": 100, "price": 0, "taxCode": tax}, {"mealDate": d1, "mealType": "breakfast", "qty": 80, "price": 0, "taxCode": tax},
        {"mealDate": d2, "mealType": "lunch", "qty": 120, "price": 2800, "taxCode": tax}]})
    d = get("group_meal", tc)
    lunch1 = next(l for l in d["lines"] if l["mealType"] == "lunch" and l["mealDate"] == d1)
    check("单价 0 按餐标带出(指定食堂的 3000 优先)", float(lunch1["price"]) == 3000 and float(lunch1["ratePrice"]) == 3000, lunch1)
    check("结算金额 300000 + 96000 + 336000 = 732000,经营项目取食堂", float(d["totalAmount"]) == 732000 and d["projectId"] == PJC, d["totalAmount"])
    f = facts("group_meal", tc)
    check("核对:份数汇总、低于餐标少收 24000", any(x["level"] == "ok" and "午餐 220" in x["zh"] for x in f) and any(x["level"] == "warn" and "24000.00" in x["zh"] for x in f), f)
    who, d = approved("group_meal", tc)
    check("团餐审批:店长 → 会计", who == ["yanshiba", "jinershi"], who)
    vl = vlines(d["docNo"])
    check("凭证:借 应收(客户)贷 门店经营收入 + 销项税", balanced(vl) and any(l[0] == "1122" and l[5] == CU for l in vl) and amt(vl, "6001.03", 1) > 0 and amt(vl, "2221.10", 1) > 0, vl)
    again = create("group_meal", {**period, "lines": [{"mealDate": d1, "mealType": "lunch", "qty": 5, "price": 0}]})
    rejected("同一天同一餐别已结算过被拒", submit("group_meal", again), "已在结算单")

    # ---------------- ⑥ 成本分析 ----------------
    print("⑥ 菜品成本卡、菜单分析、食材成本率")
    rep = ok(call("GET", f"/catering/dish-cost?from={today}&to={today}&storeId={R}", T["yanshiba"]))
    dk = next((x for x in rep["dishes"] if x["itemId"] == it["kungpao"]), None)
    db_ = next((x for x in rep["dishes"] if x["itemId"] == it["bowl"]), None)
    check("宫保鸡丁份成本 0.2×10 + 0.03×6 + 0.05×2.8 = 2.32", dk and dk["cost"] == "2.32", dk)
    check("售价折本位币、食材成本率", dk and abs(float(dk["netPrice"]) - round(3500 * rate_ngn, 2)) < 0.01 and dk["costRate"] == f"{2.32 / round(3500 * rate_ngn, 2) * 100:.1f}", dk)
    check("米饭份成本 0.15、销量 30", db_ and db_["cost"] == "0.15" and db_["soldQty"] == "30", db_)
    check("菜单分析:宫保鸡丁明星(销量够、毛利高)、米饭金牛(销量高、毛利低)", dk and dk["klass"] == "star" and db_ and db_["klass"] == "plowhorse", (dk and dk["klass"], db_ and db_["klass"]))
    check("半成品(没定价没销量)不列入菜品", all(x["itemId"] != it["sauce"] for x in rep["dishes"]))
    fc = ok(call("GET", f"/catering/food-cost?from={today}&to={today}&storeId={R}", T["yanshiba"]))
    srow = fc["stores"][0] if fc["stores"] else None
    check("餐厅:理论耗用 50.9、盘亏 5、实际 55.9", srow and srow["theo"] == "50.90" and srow["variance"] == "5.00" and srow["actual"] == "55.90", srow)
    ck = next((r for r in fc["rows"] if r["itemId"] == it["chicken"]), None)
    check("鸡肉:理论 4 kg、盘亏 0.5 kg、差异率 12.5%", ck and float(ck["theoQty"]) == 4 and float(ck["varQty"]) == 0.5 and ck["varRate"] == "12.5", ck)
    check("收入 = 日结不含税(本位币)", srow and abs(float(srow["revenue"]) - round(85000 * rate_ngn, 2)) < 0.02, srow)
    fc2 = ok(call("GET", f"/catering/food-cost?from={d1}&to={today}&storeId={CT}", T["yanshiba"]))
    c2 = fc2["stores"][0] if fc2["stores"] else None
    check("食堂:领用 60、团餐收入计入", c2 and c2["issue"] == "60.00" and float(c2["groupRevenue"]) > 0, c2)
    check("没有报表权限 403", call("GET", f"/catering/food-cost?from={today}&to={today}", T["sunjiu"])[0] == 403)
finally:
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["admin"])
    for entity, i in reversed(created_masters):
        call("PUT", f"/masterdata/admin/{entity}/{i}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
