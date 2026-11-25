#!/usr/bin/env python3
"""制造业行业包端到端测试(只用标准库):BOM、生产工单、生产领料、完工入库、缺料分析、凭证。

用法:python3 scripts/mfg-test.py [API地址]
前提:已执行 pnpm seed(制造公司 CTMFG、生产部经理 chushiliu、计划员 fengshiwu、会计 weishiqi),server 已启动,
      数据库容器 ai-erp-db 在本机(期初库存用 SQL 写入,凭证用 SQL 校验)。
可重复运行:每次新建 1 个制造项目、4 个物料(产品 + 3 种用料,互不干扰)与全套单据(同时作为演示数据);
            结束时(try/finally)作废本次生成的凭证、停用本次新建的物料与项目;单据本身不删除(与其他回归一致)。
覆盖:
  行业包    工程公司不能建 BOM(industryOff 403)、制造公司可以;无权限用户 403
  BOM       产品不能做自己的用料、同一物料重复、同产品同版本重复、参考成本 = 用量 × 参考单价
  工单      没有 BOM 的产品被拒、计划日期倒挂被拒、按 BOM 展开用料(单位用量含损耗 × 计划产量)、带出 BOM、预计材料成本、审核核对(缺料黄)
  缺料分析  需求 / 库存 / 缺料、按项目生成采购申请草稿、已申请未下单抵减缺料、删掉申请后恢复、无缺料时提示、已审批采购订单在途抵减
  生产领料  超工单需用量被拒、库存不足被拒、移动加权平均出库、回写工单已领用与累计领料成本、凭证 借 5001.01 贷 1405
  完工入库  超未完工数量被拒、材料按剩余在制品比例结转、人工 / 制造费用、产品按完工成本入库、两级审批(经理 → 制造公司会计)、
            凭证 借 5001.03 贷 5101、借 1405 贷 5001.01/02/03;最后一批取剩余全部在制品;全部完工后不能再领料、不能再下推
  权限      跨公司看不到制造单据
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
created_docs = []      # 本次生成凭证的单据号,结束时作废凭证
created_masters = []   # (实体, id),结束时停用
manual_vouchers = []   # 测试造的手工凭证,结束时作废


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
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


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


USERS = ["fengshiwu", "chushiliu", "weishiqi", "sunjiu", "zhoushi", "admin", "sysadmin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
APPROVERS = ["chushiliu", "weishiqi"]
P = "fengshiwu"  # 生产计划员


def get(doc_type, doc_id, user=P):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def run_approvals(doc_type, doc_id, candidates=APPROVERS, max_rounds=6):
    who = []
    for _ in range(max_rounds):
        progressed = False
        for u in candidates:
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


def save(doc_type, body, user=P):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return call("POST", f"/biz/{doc_type}", T[user], d)


def create(doc_type, body, user=P):
    return ok(save(doc_type, body, user))["id"]


def submit(doc_type, doc_id, user=P):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []})


def approved(doc_type, doc_id, user=P):
    ok(submit(doc_type, doc_id, user))
    who = run_approvals(doc_type, doc_id)
    d = get(doc_type, doc_id, user)
    created_docs.append(d["docNo"])
    return who, d


def push(src_type, src_id, target, user=P):
    return call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user])


def vlines(doc_no):
    """某单据的有效凭证分录:[(科目, 借, 贷, 项目, 部门, 摘要)];凭证由审批事件异步生成,最多等 5 秒"""
    for _ in range(10):
        out = sql(f"select l.\"accountCode\", l.debit, l.credit, coalesce(l.\"projectId\",''), coalesce(l.\"deptId\",''), l.summary from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where v.\"sourceNo\" = '{doc_no}' and v.status <> 'void' order by l.seq")
        if out:
            return [(r[0], float(r[1]), float(r[2]), r[3], r[4], r[5]) for r in (x.split("|") for x in out.splitlines())]
        time.sleep(0.5)
    return []


def amt(lines, account, side):
    return round(sum(l[1 + side] for l in lines if l[0] == account), 2)


def facts(doc_type, doc_id, user="chushiliu"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


def mrp_item(item_id):
    return next((x for x in ok(call("GET", "/mfg/mrp", T[P]))["items"] if x["itemId"] == item_id), None)


def stock(item_id, wh):
    r = sql(f"select coalesce(sum(qty),0), coalesce(sum(amount),0) from \"StockMove\" where \"itemId\"='{item_id}' and \"warehouseId\"='{wh}'").split("|")
    return float(r[0]), float(r[1])


def opening(item_id, wh, qty, price, n):
    """期初库存(测试用,直接写库存流水)"""
    sql(f"insert into \"StockMove\" (id, \"itemId\", \"warehouseId\", qty, amount, \"unitCost\", \"docType\", \"docId\", \"docNo\", \"moveDate\") "
        f"values ('mfgt{TAG}{n}', '{item_id}', '{wh}', {qty}, {round(qty * price, 2)}, {price}, 'stock_opening', 'opening', 'OPENING', '{TODAY}')")


def new_master(entity, body):
    i = ok(call("POST", f"/masterdata/admin/{entity}", T["admin"], body))["id"]
    created_masters.append((entity, i))
    return i


try:
    # ---------------- 准备 ----------------
    print("准备:制造公司负责人、项目、物料、期初库存")
    orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
    users = {u["username"]: u for u in ok(call("GET", "/masterdata/users", T["admin"]))}
    for code in ("CTMFG-PRD",):
        o = orgs[code]
        if o.get("leaderId") != users["chushiliu"]["id"]:
            ok(call("PUT", f"/iam/orgs/{o['id']}", T["sysadmin"], {"code": code, "nameZh": o["nameZh"], "nameEn": o["nameEn"], "type": "dept", "industries": [], "parentId": o["parentId"], "leaderId": users["chushiliu"]["id"], "sort": o.get("sort", 1)}))
    MFG, HQ = orgs["CTMFG"]["id"], orgs["HQ"]["id"]
    PJ = new_master("project", {"nameZh": f"测试制造项目{TAG}", "nameEn": f"Mfg Test {TAG}", "kind": "manufacturing"})
    PROD = new_master("item", {"nameZh": f"测试配电箱{TAG}", "nameEn": f"Test Box {TAG}", "uom": "set"})
    A = new_master("item", {"nameZh": f"测试钢板{TAG}", "nameEn": f"Test Sheet {TAG}", "uom": "kg"})
    B = new_master("item", {"nameZh": f"测试断路器{TAG}", "nameEn": f"Test Breaker {TAG}", "uom": "pc"})
    NOBOM = new_master("item", {"nameZh": f"测试无BOM产品{TAG}", "nameEn": f"Test No BOM {TAG}", "uom": "set"})
    WH = next(w["id"] for w in ok(call("GET", "/masterdata/warehouses", T["admin"])) if w["code"] == "WH-TJ")
    opening(A, WH, 100, 10, 1)
    opening(B, WH, 5, 200, 2)

    # ---------------- ① 行业包与权限 ----------------
    print("① 行业包:只有开通制造的公司能建")
    rejected("工程公司不能新建 BOM", call("GET", "/biz/bom/defaults", T["admin"], company=HQ), "", 403)
    check("制造公司可以新建 BOM", call("GET", "/biz/bom/defaults", T["admin"], company=MFG)[0] == 200)
    check("没有制造权限的用户 403", call("GET", "/biz/bom/defaults", T["sunjiu"])[0] == 403)
    check("没有制造权限的用户看不到缺料分析", call("GET", "/mfg/mrp", T["sunjiu"])[0] == 403)
    meta = ok(call("GET", "/biz/production_order/meta", T[P]))
    check("工单元数据:BOM 只读引用、用料列只读", any(f["key"] == "bomId" and f["readonly"] and f["ref"] == "doc:bom" for f in meta["fields"]) and all(c.get("readonly") for c in meta["lineColumns"]))

    # ---------------- ② BOM ----------------
    print("② 物料清单")
    bom_lines = [{"itemId": A, "qty": 3, "lossRate": 10, "price": 10}, {"itemId": B, "qty": 2, "lossRate": 0, "price": 200}]
    bad = create("bom", {"productId": PROD, "version": "V1", "baseQty": 2, "lines": [*bom_lines, {"itemId": PROD, "qty": 1, "price": 0}]})
    rejected("产品不能做自己的用料", submit("bom", bad), "自己的用料")
    bad2 = create("bom", {"productId": PROD, "version": "V1", "baseQty": 2, "lines": [*bom_lines, {"itemId": A, "qty": 1, "price": 0}]})
    rejected("同一物料重复被拒", submit("bom", bad2), "重复")
    bom_id = create("bom", {"productId": PROD, "version": "V1", "baseQty": 2, "lines": bom_lines})
    who, b = approved("bom", bom_id)
    check("BOM 由生产部经理审批", who == ["chushiliu"] and b["status"] == "approved", (who, b["status"]))
    check("参考材料成本 = Σ用量 × 参考单价 = 430", float(b["totalAmount"]) == 430, b["totalAmount"])
    dup = create("bom", {"productId": PROD, "version": "V1", "baseQty": 2, "lines": bom_lines})
    rejected("同产品同版本重复被拒", submit("bom", dup), "已有 BOM")

    # ---------------- ③ 生产工单 ----------------
    print("③ 生产工单")
    rejected("没有 BOM 的产品不能开工单", save("production_order", {"projectId": PJ, "productId": NOBOM, "qty": 1, "warehouseId": WH}), "没有已审批的物料清单")
    mo_body = {"projectId": PJ, "productId": PROD, "qty": 10, "warehouseId": WH, "planStart": str(TODAY), "planEnd": str(TODAY + timedelta(days=10)), "lines": []}
    bad_mo = create("production_order", {**mo_body, "planEnd": str(TODAY - timedelta(days=1))})
    rejected("计划完工早于开工被拒", submit("production_order", bad_mo), "不能早于")
    mo_id = create("production_order", mo_body)
    mo = get("production_order", mo_id)
    la = next(l for l in mo["lines"] if l["itemId"] == A)
    lb = next(l for l in mo["lines"] if l["itemId"] == B)
    check("按 BOM 展开:钢板单位用量 3÷2×1.1 = 1.65,需用 16.5", float(la["unitQty"]) == 1.65 and float(la["qty"]) == 16.5, la)
    check("断路器单位用量 1,需用 10", float(lb["unitQty"]) == 1 and float(lb["qty"]) == 10, lb)
    check("带出当前 BOM、预计材料成本 = 16.5×10 + 10×200 = 2165", mo["bomId"] == bom_id and float(mo["totalAmount"]) == 2165, (mo["bomId"], mo["totalAmount"]))
    f = facts("production_order", mo_id)
    check("审核核对:断路器库存不足(黄)", any(x["level"] == "warn" and "缺 5" in x["zh"] for x in f), f)
    who, mo = approved("production_order", mo_id)
    created_docs.pop()  # 工单不出凭证
    check("工单审批通过", mo["status"] == "approved" and who == ["chushiliu"], (who, mo["status"]))

    # ---------------- ④ 缺料分析 ----------------
    print("④ 缺料分析")
    ia, ib = mrp_item(A), mrp_item(B)
    check("钢板:需求 16.5、库存 100、不缺", ia and float(ia["need"]) == 16.5 and float(ia["stock"]) == 100 and float(ia["short"]) == 0, ia)
    check("断路器:需求 10、库存 5、缺 5", ib and float(ib["need"]) == 10 and float(ib["stock"]) == 5 and float(ib["short"]) == 5, ib)
    proj = next((p for p in ok(call("GET", "/mfg/mrp", T[P]))["projects"] if p["projectId"] == PJ), None)
    check("按项目列出缺料行(只有断路器)", proj and [l["itemId"] for l in proj["lines"]] == [B] and mo["docNo"] in proj["orders"], proj)
    draft = ok(call("GET", f"/mfg/mrp/requisition?projectId={PJ}", T[P]))
    check("采购申请草稿:项目、缺料数量、参考单价、理由带工单号", draft["projectId"] == PJ and len(draft["lines"]) == 1 and draft["lines"][0]["itemId"] == B
          and float(draft["lines"][0]["qty"]) == 5 and float(draft["lines"][0]["price"]) == 200 and mo["docNo"] in draft["reason"], draft)
    pr_id = ok(call("POST", "/biz/purchase_requisition", T[P], draft))["id"]
    ib2 = mrp_item(B)
    check("已申请未下单抵减缺料", float(ib2["requested"]) == 5 and float(ib2["short"]) == 0, ib2)
    rejected("没有缺料时不能再生成", call("GET", f"/mfg/mrp/requisition?projectId={PJ}", T[P]), "没有需要处理")
    ok(call("DELETE", f"/biz/purchase_requisition/{pr_id}", T[P]))
    check("删掉申请后缺料恢复", float(mrp_item(B)["short"]) == 5)

    # ---------------- ⑤ 生产领料 ----------------
    print("⑤ 生产领料")
    d = ok(push("production_order", mo_id, "production_issue"))
    check("下推领料:带出工单未领用料", {l["itemId"]: float(l["qty"]) for l in d["lines"]} == {A: 16.5, B: 10} and d["orderId"] == mo_id and d["projectId"] == PJ, d["lines"])
    src = {l["itemId"]: l["sourceLine"] for l in d["lines"]}

    def issue(qa, qb, submit_it=True):
        body = {**d, "warehouseId": WH, "lines": [x for x in [{"sourceLine": src[A], "itemId": A, "qty": qa}, {"sourceLine": src[B], "itemId": B, "qty": qb}] if x["qty"]]}
        i = ok(call("POST", "/biz/production_issue", T[P], body))["id"]
        return i

    rejected("超工单需用量被拒", submit("production_issue", issue(17, 0)), "超出工单需用量")
    rejected("库存不足被拒", submit("production_issue", issue(10, 6)), "")
    iss = issue(10, 5)
    who, iss_d = approved("production_issue", iss)
    check("领料审批通过,成本 = 10×10 + 5×200 = 1100", iss_d["status"] == "approved" and float(iss_d["totalAmount"]) == 1100, iss_d["totalAmount"])
    mo = get("production_order", mo_id)
    check("回写工单已领用与累计领料成本", {l["itemId"]: float(l["issuedQty"]) for l in mo["lines"]} == {A: 10, B: 5} and float(mo["materialCost"]) == 1100, (mo["lines"], mo["materialCost"]))
    check("库存出库:钢板剩 90、断路器剩 0", stock(A, WH) == (90, 900) and stock(B, WH) == (0, 0), (stock(A, WH), stock(B, WH)))
    v = vlines(iss_d["docNo"])
    check("凭证:借 生产成本-直接材料 1100 贷 库存商品 1100(挂项目)", amt(v, "5001.01", 0) == 1100 and amt(v, "1405", 1) == 1100 and all(l[3] == PJ for l in v), v)
    check("缺料分析:已领部分不再计入需求", float(mrp_item(B)["need"]) == 5 and float(mrp_item(A)["need"]) == 6.5)

    # ---------------- ⑤b 报工与成本分摊 ----------------
    print("⑤b 报工与成本分摊:人工按项目、制造费用按车间,按工时分到工单")
    WS = ok(call("POST", "/iam/orgs", T["sysadmin"], {"code": f"WS{TAG}", "nameZh": f"测试车间{TAG}", "nameEn": f"Test Workshop {TAG}", "type": "dept", "industries": [],
                                                     "parentId": MFG, "leaderId": users["chushiliu"]["id"], "sort": 90}))["id"]
    book = sql("select b.id from \"AccountBook\" b join \"Org\" o on o.id = b.\"companyId\" where o.code = 'CTMFG' and b.\"isDefault\" and b.type = 'company'")
    # 当月人工(工资表挂制造项目即记 5001.02)与车间费用(报销记 5101),这里用手工凭证代替
    mv = ok(call("POST", "/finance/vouchers/manual", T["weishiqi"], {"bookId": book, "date": str(TODAY), "summary": f"测试人工与车间费用{TAG}", "lines": [
        {"summary": "生产工人工资", "accountCode": "5001.02", "side": "debit", "amount": 200, "projectId": PJ},
        {"summary": "车间水电", "accountCode": "5101", "side": "debit", "amount": 100, "deptId": WS},
        {"summary": "应付工资及费用", "accountCode": "2211", "side": "credit", "amount": 300, "deptId": WS}]}))
    manual_vouchers.append(mv["id"])
    wr = ok(push("production_order", mo_id, "work_report"))
    check("下推报工:带一行空白工序", wr["orderId"] == mo_id and len(wr["lines"]) == 1, wr)
    wr_id = ok(call("POST", "/biz/work_report", T[P], {**wr, "lines": [
        {"operation": "下料", "workerId": users["fengshiwu"]["id"], "hours": 6}, {"operation": "装配", "workerId": None, "hours": 4, "doneQty": 4}]}))["id"]
    who, wr_d = approved("work_report", wr_id)
    created_docs.pop()
    check("报工合计工时 10,经理审批", float(wr_d["hours"]) == 10 and who == ["chushiliu"], (wr_d["hours"], who))
    PERIOD = TODAY.strftime("%Y-%m")
    ca = ok(call("POST", "/biz/cost_allocation", T["weishiqi"], {**ok(call("GET", "/biz/cost_allocation/defaults", T["weishiqi"])), "period": PERIOD, "workshopId": WS, "overheadAmount": None, "lines": []}))["id"]
    ca_d = get("cost_allocation", ca, "weishiqi")
    line = next((l for l in ca_d["lines"] if l["orderId"] == mo_id), None)
    check("分摊明细带出本工单 10 工时", line and float(line["hours"]) == 10, ca_d["lines"])
    check("制造费用留空 = 车间余额 100;人工 = 项目当月 5001.02 的 200", float(ca_d["overheadAmount"]) == 100 and line and float(line["overheadAmount"]) == 100 and float(line["labourAmount"]) == 200, (ca_d["overheadAmount"], line))
    check("分摊合计 300", float(ca_d["totalAmount"]) == 300, ca_d["totalAmount"])
    f = facts("cost_allocation", ca, "weishiqi")
    check("审核核对:参与分摊的工单与工时", any("10 工时" in x["zh"] or "工时参与分摊" in x["zh"] for x in f), f)
    who, ca_d = approved("cost_allocation", ca, user="weishiqi")
    check("成本分摊审批(会计发起 → 上溯到制造公司负责人)", ca_d["status"] == "approved" and who == ["chushiliu"], who)
    mo = get("production_order", mo_id)
    check("工单已分摊人工 200、制造费用 100", float(mo["labourCost"]) == 200 and float(mo["overheadCost"]) == 100, (mo["labourCost"], mo["overheadCost"]))
    v = vlines(ca_d["docNo"])
    check("凭证:借 生产成本-制造费用 100(项目)贷 制造费用 100(车间);人工不出凭证", amt(v, "5001.03", 0) == 100 and amt(v, "5101", 1) == 100
          and all(l[4] == WS for l in v if l[0] == "5101") and all(l[3] == PJ for l in v if l[0] == "5001.03") and amt(v, "5001.02", 0) == 0, v)
    ca2 = ok(call("POST", "/biz/cost_allocation", T["weishiqi"], {**ok(call("GET", "/biz/cost_allocation/defaults", T["weishiqi"])), "period": PERIOD, "workshopId": WS, "overheadAmount": 50, "lines": []}))["id"]
    rejected("同期同车间不能重复分摊", submit("cost_allocation", ca2, "weishiqi"), "已有成本分摊单")

    # ---------------- ⑥ 完工入库(部分) ----------------
    print("⑥ 完工入库(部分)")
    r = ok(push("production_order", mo_id, "production_receipt"))
    check("下推完工入库:产品、未完工数量 10、入库仓库", len(r["lines"]) == 1 and r["lines"][0]["itemId"] == PROD and float(r["lines"][0]["qty"]) == 10 and r["warehouseId"] == WH, r["lines"])

    def receipt(qty):
        return ok(call("POST", "/biz/production_receipt", T[P], {**r, "lines": [{"itemId": PROD, "qty": qty}]}))["id"]

    rejected("完工数量超过未完工数量被拒", submit("production_receipt", receipt(11)), "超过生产工单")
    bad_line = ok(call("POST", "/biz/production_receipt", T[P], {**r, "lines": [{"itemId": A, "qty": 1}]}))["id"]
    rejected("完工产品必须是工单产品", submit("production_receipt", bad_line), "工单的产品")
    rc1 = ok(call("POST", "/biz/production_receipt", T[P], {**r, "labourCost": 999, "overheadCost": 999, "lines": [{"itemId": PROD, "qty": 4}]}))["id"]
    f = facts("production_receipt", rc1)
    check("审核核对:预计结转材料 440、人工 80、制造费用 40", any("440" in x["zh"] and "人工 80" in x["zh"] and "制造费用 40" in x["zh"] for x in f), f)
    who, rc1_d = approved("production_receipt", rc1)
    check("两级审批:生产部经理 → 制造公司会计", who == ["chushiliu", "weishiqi"], who)
    check("人工 / 制造费用不能手填(传 999 被忽略),都按剩余在制品 × 4÷10 结转:440 + 80 + 40 = 560",
          (float(rc1_d["materialCost"]), float(rc1_d["labourCost"]), float(rc1_d["overheadCost"]), float(rc1_d["totalAmount"])) == (440, 80, 40, 560), rc1_d)
    check("单位成本 140", float(rc1_d["lines"][0]["price"]) == 140, rc1_d["lines"][0])
    check("产品入库 4 套 560", stock(PROD, WH) == (4, 560), stock(PROD, WH))
    mo = get("production_order", mo_id)
    check("回写工单已完工 4、已结转材料 440 / 人工 80 / 制造费用 40", (float(mo["completedQty"]), float(mo["transferredCost"]), float(mo["transferredLabour"]), float(mo["transferredOverhead"])) == (4, 440, 80, 40), mo)
    v = vlines(rc1_d["docNo"])
    check("凭证:借 库存商品 560 贷 直接材料 440 / 直接人工 80 / 制造费用 40", amt(v, "1405", 0) == 560 and amt(v, "5001.01", 1) == 440 and amt(v, "5001.02", 1) == 80 and amt(v, "5001.03", 1) == 40, v)
    check("凭证借贷平衡、不再动制造费用 5101", round(sum(l[1] for l in v), 2) == round(sum(l[2] for l in v), 2) == 560 and amt(v, "5101", 1) == 0)

    # ---------------- ⑥b 超领 ----------------
    print("⑥b 超领:超出需用量须填原因")
    d = ok(push("production_order", mo_id, "production_issue"))
    check("下推带出全部用料行(断路器库存为 0 仍带出剩余 5)", {l["itemId"]: float(l["qty"]) for l in d["lines"]} == {A: 6.5, B: 5}, d["lines"])
    over_lines = [{"sourceLine": src[A], "itemId": A, "qty": 8}, {"sourceLine": src[B], "itemId": B, "qty": 0}]
    ov = ok(call("POST", "/biz/production_issue", T[P], {**d, "warehouseId": WH, "lines": over_lines}))["id"]
    check("数量为 0 的行保存时剔除", [l["itemId"] for l in get("production_issue", ov)["lines"]] == [A])
    rejected("超领没填原因被拒", submit("production_issue", ov), "超领原因")
    ok(call("PUT", f"/biz/production_issue/{ov}", T[P], {**get("production_issue", ov), "overReason": "钢板下料报废 1.5kg"}))
    f = facts("production_issue", ov)
    check("审核核对:超领标红,带数量与原因", any(x["level"] == "risk" and "超 1.5" in x["zh"] and "下料报废" in x["zh"] for x in f), f)
    _, ov_d = approved("production_issue", ov)
    check("超领审批通过,成本 8×10 = 80", float(ov_d["totalAmount"]) == 80, ov_d["totalAmount"])
    mo = get("production_order", mo_id)
    check("工单钢板已领用 18(超出需用量 16.5)、累计领料成本 1180", float(next(l for l in mo["lines"] if l["itemId"] == A)["issuedQty"]) == 18 and float(mo["materialCost"]) == 1180, mo["materialCost"])
    check("超领后缺料分析钢板需求为 0", float((mrp_item(A) or {"need": 0})["need"]) == 0)

    # ---------------- ⑥c 生产退料 ----------------
    print("⑥c 生产退料:按原出库单价退回,冲减在制品")
    rt = ok(push("production_issue", ov, "production_return"))
    check("下推退料:带出未退数量与原出库单价", len(rt["lines"]) == 1 and float(rt["lines"][0]["qty"]) == 8 and float(rt["lines"][0]["price"]) == 10 and rt["orderId"] == mo_id, rt["lines"])
    bad_rt = ok(call("POST", "/biz/production_return", T[P], {**rt, "reason": "多领退回", "lines": [{**rt["lines"][0], "qty": 9}]}))["id"]
    rejected("退料超过未退数量被拒", submit("production_return", bad_rt), "剩余")
    rt_id = ok(call("POST", "/biz/production_return", T[P], {**rt, "reason": "多领退回", "lines": [{**rt["lines"][0], "qty": 2}]}))["id"]
    who, rt_d = approved("production_return", rt_id)
    check("退料审批通过,冲减成本 2×10 = 20", rt_d["status"] == "approved" and float(rt_d["totalAmount"]) == 20, rt_d["totalAmount"])
    mo = get("production_order", mo_id)
    check("工单钢板已领用 16、累计领料成本 1160", float(next(l for l in mo["lines"] if l["itemId"] == A)["issuedQty"]) == 16 and float(mo["materialCost"]) == 1160, mo["materialCost"])
    check("领料单回写已退料 2", float(get("production_issue", ov)["lines"][0]["returnedQty"]) == 2)
    check("钢板库存 100 − 10 − 8 + 2 = 84", stock(A, WH) == (84, 840), stock(A, WH))
    v = vlines(rt_d["docNo"])
    check("凭证:借 库存商品 20 贷 生产成本-直接材料 20", amt(v, "1405", 0) == 20 and amt(v, "5001.01", 1) == 20, v)

    # ---------------- ⑦ 补料与最后一批完工 ----------------
    print("⑦ 补料后最后一批完工")
    opening(B, WH, 5, 220, 3)
    d = ok(push("production_order", mo_id, "production_issue"))
    check("再次下推带出剩余用料(钢板 0.5、断路器 5)", {l["itemId"]: float(l["qty"]) for l in d["lines"]} == {A: 0.5, B: 5}, d["lines"])
    # 领料单只能由工单下推;先存一张草稿,等工单全部完工后再提交,验证完工后不能再领料
    late = ok(call("POST", "/biz/production_issue", T[P], {**d, "warehouseId": WH, "lines": [{"sourceLine": src[A], "itemId": A, "qty": 0.001}]}))["id"]
    iss2 = ok(call("POST", "/biz/production_issue", T[P], {**d, "warehouseId": WH}))["id"]
    _, iss2_d = approved("production_issue", iss2)
    check("第二次领料成本 0.5×10 + 5×220 = 1105", float(iss2_d["totalAmount"]) == 1105, iss2_d["totalAmount"])
    r = ok(push("production_order", mo_id, "production_receipt"))
    check("下推完工入库带出剩余 6", float(r["lines"][0]["qty"]) == 6, r["lines"])
    rc2 = ok(call("POST", "/biz/production_receipt", T[P], r))["id"]
    _, rc2_d = approved("production_receipt", rc2)
    check("最后一批取剩余全部在制品:材料 1100 + 80 − 20 + 1105 − 440 = 1825、人工 120、制造费用 60",
          (float(rc2_d["materialCost"]), float(rc2_d["labourCost"]), float(rc2_d["overheadCost"]), float(rc2_d["totalAmount"])) == (1825, 120, 60, 2005), rc2_d)
    mo = get("production_order", mo_id)
    check("工单全部完工、在制品结清", float(mo["completedQty"]) == 10 and float(mo["materialCost"]) == float(mo["transferredCost"]) == 2265
          and float(mo["labourCost"]) == float(mo["transferredLabour"]) == 200 and float(mo["overheadCost"]) == float(mo["transferredOverhead"]) == 100, mo)
    check("产品库存 10 套 2565", stock(PROD, WH) == (10, 2565), stock(PROD, WH))
    check("工单进度:完工 10/10", any(p["labelZh"] == "完工入库" and p["done"] == 10 and p["total"] == 10 for p in mo["progress"]), mo["progress"])
    rejected("全部完工后不能再下推完工入库", push("production_order", mo_id, "production_receipt"), "")
    rejected("全部完工后不能再领料", submit("production_issue", late), "已全部完工入库")
    check("缺料分析不再统计已完工工单", mrp_item(A) is None or float(mrp_item(A)["need"]) == 0)
    check("全部完工后下推领料无内容", push("production_order", mo_id, "production_issue")[0] == 400)
    rt2 = ok(push("production_issue", iss2, "production_return"))
    rt2_id = ok(call("POST", "/biz/production_return", T[P], {**rt2, "reason": "完工后退料"}))["id"]
    rejected("全部完工后不能再退料", submit("production_return", rt2_id), "不能再退料")

    # ---------------- ⑨ 多级 BOM ----------------
    print("⑨ 多级 BOM:自制件生成下级工单,在制量抵减缺料")
    Q = new_master("item", {"nameZh": f"测试控制柜{TAG}", "nameEn": f"Test Cabinet {TAG}", "uom": "set"})
    S = new_master("item", {"nameZh": f"测试箱体半成品{TAG}", "nameEn": f"Test Enclosure {TAG}", "uom": "pc"})
    C = new_master("item", {"nameZh": f"测试型材{TAG}", "nameEn": f"Test Profile {TAG}", "uom": "m"})
    approved("bom", create("bom", {"productId": S, "version": "V1", "baseQty": 1, "lines": [{"itemId": C, "qty": 3, "price": 5}]}))
    approved("bom", create("bom", {"productId": Q, "version": "V1", "baseQty": 1, "lines": [{"itemId": S, "qty": 2, "price": 15}]}))
    q_start = TODAY + timedelta(days=15)
    qmo = create("production_order", {"projectId": PJ, "productId": Q, "qty": 5, "warehouseId": WH, "planStart": str(q_start), "lines": []})
    approved("production_order", qmo)
    created_docs.pop()
    iS = mrp_item(S)
    check("半成品是自制件:需求 10、缺 10", iS and iS["make"] and float(iS["need"]) == 10 and float(iS["short"]) == 10, iS)
    rejected("只有自制件缺料时不生成采购申请", call("GET", f"/mfg/mrp/requisition?projectId={PJ}", T[P]), "没有需要处理")
    proj = next(p for p in ok(call("GET", "/mfg/mrp", T[P]))["projects"] if p["projectId"] == PJ)
    check("项目缺料行标记自制", [(l["itemId"], l["make"]) for l in proj["lines"]] == [(S, True)], proj["lines"])
    sub = ok(call("GET", f"/mfg/mrp/order?projectId={PJ}&itemId={S}", T[P]))
    check("下级工单草稿:产品 = 半成品、数量 10、上级仓库、计划完工 = 上级开工前一天", sub["productId"] == S and float(sub["qty"]) == 10 and sub["warehouseId"] == WH
          and sub["planEnd"] == str(q_start - timedelta(days=1)) and sub["projectId"] == PJ, sub)
    sub_id = ok(call("POST", "/biz/production_order", T[P], sub))["id"]
    iS = mrp_item(S)
    check("下级工单(制单)计入在制,半成品不再缺", float(iS["inProduction"]) == 10 and float(iS["short"]) == 0, iS)
    check("下级工单审批前,型材还不是需求", mrp_item(C) is None)
    approved("production_order", sub_id)
    created_docs.pop()
    iC = mrp_item(C)
    check("下级工单审批后:型材需求 30、外购、缺 30", iC and not iC["make"] and float(iC["need"]) == 30 and float(iC["short"]) == 30, iC)
    pr = ok(call("GET", f"/mfg/mrp/requisition?projectId={PJ}", T[P]))
    check("采购申请只含外购的型材 30", [(l["itemId"], float(l["qty"])) for l in pr["lines"]] == [(C, 30)], pr["lines"])
    rejected("外购件不能生成工单", call("GET", f"/mfg/mrp/order?projectId={PJ}&itemId={C}", T[P]), "不是自制件")

    # ---------------- ⑩ 委外加工 ----------------
    print("⑩ 委外加工:发料记委托加工物资,完工入库加加工费")
    SUP = next(p["id"] for p in ok(call("GET", "/masterdata/partners", T["admin"])) if p["code"] == "S-CN-001")
    wmo_body = {"projectId": PJ, "productId": PROD, "qty": 2, "warehouseId": WH, "mode": "subcontract", "planStart": str(TODAY), "lines": []}
    bad_w = create("production_order", {**wmo_body, "supplierId": None, "processPrice": 0})
    rejected("委外没选加工商 / 没填加工单价被拒", submit("production_order", bad_w), "委外加工须")
    wmo = create("production_order", {**wmo_body, "supplierId": SUP, "processPrice": 50})
    _, wmo_d = approved("production_order", wmo)
    created_docs.pop()
    check("委外工单:加工商、加工单价、用料照样按 BOM 展开", wmo_d["mode"] == "subcontract" and wmo_d["supplierId"] == SUP and float(wmo_d["processPrice"]) == 50
          and {l["itemId"]: float(l["qty"]) for l in wmo_d["lines"]} == {A: 3.3, B: 2}, wmo_d)
    wr2 = ok(push("production_order", wmo, "work_report"))
    wr2_id = ok(call("POST", "/biz/work_report", T[P], {**wr2, "lines": [{"operation": "外协", "hours": 1}]}))["id"]
    rejected("委外工单不报工", submit("work_report", wr2_id), "委外工单不报工")
    opening(B, WH, 2, 200, 5)
    d = ok(push("production_order", wmo, "production_issue"))
    wi = ok(call("POST", "/biz/production_issue", T[P], {**d, "warehouseId": WH}))["id"]
    _, wi_d = approved("production_issue", wi)
    check("委外发料成本 3.3×10 + 2×200 = 433", float(wi_d["totalAmount"]) == 433, wi_d["totalAmount"])
    v = vlines(wi_d["docNo"])
    check("委外发料凭证:借 委托加工物资 433(挂加工商)贷 库存商品", amt(v, "1408", 0) == 433 and amt(v, "1405", 1) == 433 and amt(v, "5001.01", 0) == 0, v)
    check("委托加工物资挂加工商", sql(f"select l.\"partnerId\" from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where v.\"sourceNo\" = '{wi_d['docNo']}' and l.\"accountCode\" = '1408' and v.status <> 'void'") == SUP)
    r = ok(push("production_order", wmo, "production_receipt"))
    wr_rc = ok(call("POST", "/biz/production_receipt", T[P], r))["id"]
    f = facts("production_receipt", wr_rc)
    check("审核核对含委外加工费 100", any("委外加工费 100" in x["zh"] for x in f), f)
    _, wrc_d = approved("production_receipt", wr_rc)
    check("委外完工成本 = 材料 433 + 加工费 2×50 = 533,无人工制造费用", (float(wrc_d["materialCost"]), float(wrc_d["processFee"]), float(wrc_d["labourCost"]), float(wrc_d["totalAmount"])) == (433, 100, 0, 533), wrc_d)
    v = vlines(wrc_d["docNo"])
    check("委外入库凭证:借 库存商品 533 贷 委托加工物资 433 / 应付账款 100", amt(v, "1405", 0) == 533 and amt(v, "1408", 1) == 433 and amt(v, "2202.01", 1) == 100, v)
    check("应付加工费挂加工商、合同码 = 委外工单号", sql(f"select l.\"partnerId\" || ',' || l.\"contractCode\" from \"VoucherLine\" l join \"Voucher\" v on v.id = l.\"voucherId\" where v.\"sourceNo\" = '{wrc_d['docNo']}' and l.\"accountCode\" = '2202.01' and v.status <> 'void'") == f"{SUP},{wmo_d['docNo']}")

    # ---------------- ⑧ 权限 ----------------
    print("⑧ 跨公司隔离")
    check("集团总经理(别家公司)看不到制造单据", call("GET", f"/biz/production_order/{mo_id}", T["zhoushi"])[0] in (403, 404))
    check("制造公司会计能看工单(财务全公司范围)", call("GET", f"/biz/production_order/{mo_id}", T["weishiqi"])[0] == 200)
finally:
    for vid in manual_vouchers:
        call("POST", f"/finance/vouchers/{vid}/void", T["admin"])
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["admin"])
    for entity, i in created_masters:
        call("PUT", f"/masterdata/admin/{entity}/{i}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
