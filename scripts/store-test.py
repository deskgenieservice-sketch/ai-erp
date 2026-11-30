#!/usr/bin/env python3
"""门店运营底座端到端测试(只用标准库):门店 / 收款渠道 / 会员主数据、会员储值单、销售日结单、门店日报、凭证。

用法:python3 scripts/store-test.py [API地址]
前提:已执行 pnpm seed(商业公司 CTSVC、店长 yanshiba、店员 huashijiu、会计 jinershi、收款渠道 CASH / POS / CREDIT / MEMBER),server 已启动,
      数据库容器 ai-erp-db 在本机(期初库存用 SQL 写入,凭证用 SQL 校验)。配方用例借用制造公司的计划员建 BOM。
可重复运行:每次新建仓库、经营项目、两家门店、会员、物料(同时作为演示数据);结束时(try/finally)作废本次凭证、停用本次主数据;单据不删除。
覆盖:
  行业包    工程公司不能建日结单、商业公司可以;无权限 403;收款渠道清算科目须是末级科目
  会员储值  储值只能用现金 / 刷卡 / 转账 / 移动支付;实收 + 赠送进余额并记流水;凭证 借 清算科目(扣手续费)+ 手续费 + 会员赠送 贷 合同负债
  销售日结  收款合计须等于日结金额、挂账须选客户、会员余额不够被拒、库存不够被拒(审核核对标红);
            按商品扣库存(服务项目不扣)、回写销售成本;按配方扣原料(餐饮);会员消费扣余额;同店同日重复提示;
            凭证 借 现金 / 收单待结算(扣手续费)/ 手续费 / 应收(客户)/ 合同负债 贷 门店收入 + 销项税,借 主营业务成本 贷 库存商品
  门店日报  营业额、成本、毛利、各渠道金额、储值实收
  权限      跨公司看不到门店单据;会员流水
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date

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


USERS = ["huashijiu", "yanshiba", "jinershi", "sunjiu", "zhoushi", "admin", "sysadmin", "fengshiwu", "chushiliu"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
C = "huashijiu"  # 店员
APPROVERS = ["yanshiba", "jinershi", "chushiliu"]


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
        f"values ('stt{TAG}{n}', '{item_id}', '{wh}', {qty}, {round(qty * price, 2)}, {price}, 'stock_opening', 'opening', 'OPENING', '{TODAY}')")


def new_master(entity, body, user="admin"):
    i = ok(call("POST", f"/masterdata/admin/{entity}", T[user], body))["id"]
    created_masters.append((entity, i))
    return i


def balance(member_id):
    return float(sql(f"select balance from \"Member\" where id = '{member_id}'"))


try:
    print("准备:仓库、经营项目、门店、物料、会员、期初库存")
    orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
    SVC, HQ, STORE_DEPT = orgs["CTSVC"]["id"], orgs["HQ"]["id"], orgs["CTSVC-STORE"]["id"]
    ch = {c["code"]: c["id"] for c in ok(call("GET", "/masterdata/entity/payment-channel/options", T[C]))}
    CUST = next(p["id"] for p in ok(call("GET", "/masterdata/partners", T["admin"])) if p["code"] == "C-NG-001")
    WH = new_master("warehouse", {"nameZh": f"测试门店仓{TAG}", "nameEn": f"Test Store WH {TAG}"})
    PJ = new_master("project", {"nameZh": f"测试门店经营{TAG}", "nameEn": f"Test Store Ops {TAG}", "kind": "store"})
    S1 = new_master("store", {"nameZh": f"测试零售店{TAG}", "nameEn": f"Test Shop {TAG}", "kind": "retail", "deptId": STORE_DEPT, "warehouseId": WH, "projectId": PJ, "consume": "item"})
    S2 = new_master("store", {"nameZh": f"测试餐厅{TAG}", "nameEn": f"Test Restaurant {TAG}", "kind": "catering", "deptId": STORE_DEPT, "warehouseId": WH, "projectId": PJ, "consume": "recipe"})
    W = new_master("item", {"nameZh": f"测试瓶装水{TAG}", "nameEn": f"Test Water {TAG}", "uom": "btl"})
    R = new_master("item", {"nameZh": f"测试大米{TAG}", "nameEn": f"Test Rice {TAG}", "uom": "bag"})
    SV = new_master("item", {"nameZh": f"测试送货费{TAG}", "nameEn": f"Test Delivery {TAG}", "uom": "time", "isService": True})
    DISH = new_master("item", {"nameZh": f"测试饮品套餐{TAG}", "nameEn": f"Test Drink Set {TAG}", "uom": "set"})
    opening(W, WH, 100, 1.2, 1)
    opening(R, WH, 10, 30, 2)

    # ---------------- ① 行业包与主数据 ----------------
    print("① 行业包与主数据")
    rejected("工程公司不能新建日结单", call("GET", "/biz/daily_settlement/defaults", T["admin"], company=HQ), "", 403)
    check("商业公司可以新建日结单", call("GET", "/biz/daily_settlement/defaults", T["admin"], company=SVC)[0] == 200)
    check("没有门店权限的用户 403", call("GET", "/biz/daily_settlement/defaults", T["sunjiu"])[0] == 403)
    rejected("收款渠道清算科目须是末级科目", call("POST", "/masterdata/admin/payment-channel", T["admin"], {"code": f"X{TAG}", "nameZh": "错误渠道", "nameEn": "Bad", "kind": "card", "accountCode": "6001"}), "不是末级")
    M = new_master("member", {"nameZh": f"测试会员{TAG}", "phone": f"080{TAG}", "storeId": S1, "currency": "CNY"}, user=C)
    mrow = next(m for m in ok(call("GET", "/masterdata/entity/member/options", T[C])) if m["id"] == M)
    check("店员能建会员,自动会员号、英文名取中文名、余额 0", mrow["code"].startswith("VIP") and mrow["nameEn"] == mrow["nameZh"] and float(mrow["balance"]) == 0, mrow)
    check("会员维护权限:贸易业务员不能建会员", call("POST", "/masterdata/admin/member", T["sunjiu"], {"nameZh": "x"})[0] == 403)

    # ---------------- ② 会员储值 ----------------
    print("② 会员储值")
    bad = create("member_topup", {"memberId": M, "storeId": S1, "channelId": ch["MEMBER"], "totalAmount": 100, "bonus": 0})
    rejected("储值不能用会员储值渠道收款", submit("member_topup", bad), "储值只能用")
    tp = create("member_topup", {"memberId": M, "storeId": S1, "channelId": ch["POS"], "totalAmount": 1000, "bonus": 100})
    who, tp_d = approved("member_topup", tp)
    check("储值由店长审批", who == ["yanshiba"] and tp_d["status"] == "approved", who)
    check("会员余额 = 实收 1000 + 赠送 100", balance(M) == 1100, balance(M))
    v = vlines(tp_d["docNo"])
    check("储值凭证:借 收单待结算 995 + 手续费 5 + 会员赠送 100,贷 合同负债 1100", amt(v, "1012", 0) == 995 and amt(v, "6603.02", 0) == 5 and amt(v, "6601.09", 0) == 100 and amt(v, "2205", 1) == 1100, v)

    # ---------------- ③ 销售日结 ----------------
    print("③ 销售日结:按商品扣库存")
    lines = [{"itemId": W, "qty": 40, "price": 2}, {"itemId": R, "qty": 3, "price": 50}, {"itemId": SV, "qty": 1, "price": 20}]
    pays = [{"channelId": ch["CASH"], "amount": 100}, {"channelId": ch["POS"], "amount": 50},
            {"channelId": ch["CREDIT"], "amount": 40, "partnerId": CUST}, {"channelId": ch["MEMBER"], "amount": 60, "memberId": M}]
    base = {"storeId": S1, "shift": "早班", "taxInclusive": True, "lines": lines}
    d1 = create("daily_settlement", {**base, "payments": pays[:3]})
    rejected("收款合计与日结金额不一致被拒", submit("daily_settlement", d1), "不一致")
    d2 = create("daily_settlement", {**base, "payments": [pays[0], pays[1], {"channelId": ch["CREDIT"], "amount": 40}, pays[3]]})
    rejected("挂账没选客户被拒", submit("daily_settlement", d2), "请选择客户")
    d3 = create("daily_settlement", {**base, "lines": [{"itemId": W, "qty": 1000, "price": 2.5}], "payments": [{"channelId": ch["MEMBER"], "amount": 2500, "memberId": M}]})
    rejected("会员余额不够扣被拒", submit("daily_settlement", d3), "不够扣")
    d4 = create("daily_settlement", {**base, "lines": [{"itemId": W, "qty": 200, "price": 2}], "payments": [{"channelId": ch["CASH"], "amount": 400}]})
    f = facts("daily_settlement", d4, C)
    check("审核核对:库存不足标红", any(x["level"] == "risk" and "库存不足" in x["zh"] for x in f), f)
    rejected("库存不够被拒", submit("daily_settlement", d4), "")
    ds = create("daily_settlement", {**base, "payments": pays})
    ds_d = get("daily_settlement", ds)
    check("日结金额(含税)250、仓库与经营项目取门店", float(ds_d["totalAmount"]) == 250 and ds_d["warehouseId"] == WH and ds_d["projectId"] == PJ, (ds_d["totalAmount"], ds_d["warehouseId"]))
    f = facts("daily_settlement", ds, C)
    check("审核核对:收款合计一致", any(x["level"] == "ok" and "一致" in x["zh"] for x in f), f)
    who, ds_d = approved("daily_settlement", ds)
    check("日结两级审批:店长 → 商业公司会计", who == ["yanshiba", "jinershi"], who)
    check("销售成本 = 40×1.2 + 3×30 = 138(服务项目不扣库存)", float(ds_d["costAmount"]) == 138 and float(next(l for l in ds_d["lines"] if l["itemId"] == SV)["costAmount"]) == 0, ds_d["costAmount"])
    check("库存扣减:水剩 60、米剩 7", stock(W, WH) == (60, 72) and stock(R, WH) == (7, 210), (stock(W, WH), stock(R, WH)))
    check("会员消费 60 后余额 1040", balance(M) == 1040, balance(M))
    check("会员流水两条(储值 +1100、消费 −60)", sql(f"select string_agg(amount::text, ',' order by \"createdAt\") from \"MemberTxn\" where \"memberId\" = '{M}'") == "1100.00,-60.00")
    v = vlines(ds_d["docNo"])
    net, tax = float(ds_d["netAmount"]), float(ds_d["taxAmount"])
    check("凭证借方:现金 100、收单待结算 49.75 + 手续费 0.25、应收 40、合同负债 60", (amt(v, "1001", 0), amt(v, "1012", 0), amt(v, "6603.02", 0), amt(v, "1122", 0), amt(v, "2205", 0)) == (100, 49.75, 0.25, 40, 60), v)
    check("凭证贷方:门店收入 = 不含税金额、其余为销项税", amt(v, "6001.03", 1) == net and round(sum(l[2] for l in v if l[0] not in ("6001.03", "1405")), 2) == tax, (net, tax, v))
    check("结转成本:借 主营业务成本 138 贷 库存商品 138", amt(v, "6401", 0) == 138 and amt(v, "1405", 1) == 138)
    check("应收挂客户、合同码 = 日结单号;收入挂经营项目与门店部门", any(l[0] == "1122" and l[5] == CUST and l[6] == ds_d["docNo"] for l in v) and all(l[3] == PJ and l[4] == STORE_DEPT for l in v if l[0] == "6001.03"), v)
    check("凭证借贷平衡", round(sum(l[1] for l in v), 2) == round(sum(l[2] for l in v), 2))
    dup = create("daily_settlement", {**base, "shift": "晚班", "lines": [{"itemId": W, "qty": 1, "price": 2}], "payments": [{"channelId": ch["CASH"], "amount": 2}]})
    f = facts("daily_settlement", dup, C)
    check("同店同日已有日结时提示", any(x["level"] == "warn" and ds_d["docNo"] in x["zh"] for x in f), f)

    # ---------------- ④ 按配方扣原料 ----------------
    print("④ 餐饮:按配方扣原料")
    bom = ok(call("GET", "/biz/bom/defaults", T["fengshiwu"]))
    bom.update({"productId": DISH, "version": "V1", "baseQty": 1, "lines": [{"itemId": W, "qty": 2, "price": 1.2}]})
    bom_id = ok(call("POST", "/biz/bom", T["fengshiwu"], bom))["id"]
    ok(call("POST", f"/biz/bom/{bom_id}/submit", T["fengshiwu"], {"ccUserIds": []}))
    run_approvals("bom", bom_id)
    rc = create("daily_settlement", {"storeId": S2, "taxInclusive": True, "lines": [{"itemId": DISH, "qty": 5, "price": 10}], "payments": [{"channelId": ch["CASH"], "amount": 50}]})
    _, rc_d = approved("daily_settlement", rc)
    check("按配方扣原料:套餐 5 份 × 水 2 = 10 瓶,成本 12", float(rc_d["costAmount"]) == 12 and stock(W, WH) == (50, 60) and stock(DISH, WH) == (0, 0), (rc_d["costAmount"], stock(W, WH)))

    # ---------------- ⑤ 门店日报 ----------------
    print("⑤ 门店日报")
    rep = ok(call("GET", f"/store/daily?from={TODAY}&to={TODAY}&storeId={S1}", T["yanshiba"]))
    row = next((r for r in rep["rows"] if r["storeId"] == S1), None)
    check("日报:1 张日结、营业额 250、成本 138、毛利 = 不含税收入 − 成本、储值实收 1000", row and row["count"] == 1 and float(row["gross"]) == 250 and float(row["cost"]) == 138
          and float(row["margin"]) == round(net - 138, 2) and float(row["topup"]) == 1000, row)
    check("日报各渠道金额", row and float(row["channels"][ch["CASH"]]) == 100 and float(row["channels"][ch["MEMBER"]]) == 60 and float(row["channels"][ch["CREDIT"]]) == 40, row and row["channels"])
    check("没有日报权限的用户 403", call("GET", f"/store/daily?from={TODAY}&to={TODAY}", T["sunjiu"])[0] == 403)
    tx = ok(call("GET", f"/store/members/{M}/txns", T["yanshiba"]))
    check("会员流水接口:余额 1040、2 条", float(tx["member"]["balance"]) == 1040 and len(tx["txns"]) == 2, tx)

    # ---------------- ⑥ 权限 ----------------
    print("⑥ 跨公司隔离")
    check("集团总经理(别家公司)看不到门店单据", call("GET", f"/biz/daily_settlement/{ds}", T["zhoushi"])[0] in (403, 404))
    check("商业公司会计能看日结单", call("GET", f"/biz/daily_settlement/{ds}", T["jinershi"])[0] == 200)
finally:
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["admin"])
    for entity, i in reversed(created_masters):
        call("PUT", f"/masterdata/admin/{entity}/{i}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
