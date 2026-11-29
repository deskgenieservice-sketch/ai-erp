#!/usr/bin/env python3
"""贸易 P2 端到端测试(只用标准库):物流节点跟踪、销售佣金、出口退税。

用法:python3 scripts/trade-p2-test.py [API地址]
前提:已执行 pnpm seed,server 已启动,数据库容器 ai-erp-db 在本机(凭证、提醒用 SQL 校验)。
可重复运行:每次新建带时间标签的测试客户 / 供应商 / 代理商 / 物料 / 仓库,结束时(try/finally)停用主数据并作废本次生成的凭证;
            单据本身不删除(与其他回归一致,留作演示数据)。
覆盖:
  物流节点  未审批不能记、无权限 403、库管员可记采购订单节点、到港 / 开船回写 ata / atd(删节点后重算)、在途列表(方向 / 状态 / 已到港且清关不在途)、
            逾期标记与每日提醒、已审批单据更正物流信息、付款过半且未开船的审核核对
  销售佣金  代理商往来类型、有佣金率必须选代理商、结算单自动带出合同、超可结金额拦截、可改小、回写已结算佣金与凭证(按合同分行)、
            并发结算(第二张超额被拒)、付款单关联与回写、付款凭证按合同拆分、审核核对(佣金率 > 10% 黄、按回款但无回款红)
  出口退税  物料退税率、自动带出、下推带出、金额口径(成本 × 退税率)、重复申报拦截、无报关单号 / 退税率 0 拦截、凭证四行金额、
            收款单关联与回写、收款凭证、审核核对(进项发票未齐黄、退税额占比 > 17% 黄)
  权限      工程人员无权限、财务 / 经理 / 领导只读、业务员全权
"""
import datetime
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
TODAY = datetime.date.today().isoformat()
PERIOD = TODAY[:7]
passed, failed = 0, 0
created_docs = []      # 本次生成凭证的单据号,结束时作废凭证
created_master = []    # (entity, id) 结束时停用


# 11-28 权限分层后建 / 停用仓库需「供应链设置」(scm:settings),准备数据用 admin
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


def rejected(name, res, text, code=400):
    """断言请求被拦截:HTTP 400(或指定码)且提示里含关键词"""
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["sunjiu", "zhaoliu", "wangwu", "zhoushi", "zhengshiyi", "zhangsan", "lisi", "admin"]}
md = lambda p: ok(call("GET", f"/masterdata/{p}", T["sunjiu"]))
PROJECT = next(p["id"] for p in md("projects") if p["code"] == "PJ20260003")  # 贸易项目,合同必须归属一个 PJ


def master(entity, body):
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


def push_draft(src_type, src_id, target, user="sunjiu"):
    return call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user])


def push(src_type, src_id, target, patch=None, user="sunjiu"):
    draft = ok(push_draft(src_type, src_id, target, user))
    draft.update(patch or {})
    return draft, ok(call("POST", f"/biz/{target}", T[user], draft))["id"]


def submit(doc_type, doc_id, user="sunjiu"):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {"ccUserIds": []})


def run(doc_type, doc_id, approvers, user="sunjiu"):
    """提交并按顺序审批,返回已审批的单据"""
    ok(submit(doc_type, doc_id, user))
    approve_all(doc_type, doc_id, approvers)
    d = get(doc_type, doc_id, user)
    created_docs.append(d["docNo"])
    return d


def stock_in(wh, lines, supplier, tax="CN-VAT13-IN"):
    """直接入库(无采购订单):lines = [(item, qty, price)],带进项税码"""
    gid = new_doc("goods_receipt", {"currency": "CNY", "warehouseId": wh, "supplierId": supplier, "lines": [{"itemId": i, "qty": q, "price": p, "taxCode": tax} for i, q, p in lines]})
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
    return round(sum(l[1 + side] for l in lines if l[0] == account), 2)


def facts(doc_type, doc_id, user="wangwu"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


def events(doc_type, doc_id, user="sunjiu"):
    return ok(call("GET", f"/trade/shipments/{doc_type}/{doc_id}/events", T[user]))


def record(doc_type, doc_id, node, at=TODAY, user="sunjiu", **kw):
    return call("POST", f"/trade/shipments/{doc_type}/{doc_id}/events", T[user], {"node": node, "at": at, **kw})


def transit(direction=None, status="transit", user="sunjiu"):
    q = f"?status={status}" + (f"&direction={direction}" if direction else "")
    return ok(call("GET", f"/trade/shipments{q}", T[user]))


def row_of(rows, doc_id):
    return next((r for r in rows if r["id"] == doc_id), None)


try:
    # ---------------- 准备 ----------------
    print("① 准备测试主数据(带时间标签,结束时停用)")
    cust = master("partner", {"code": "", "nameZh": f"P2测试客户{TAG}", "nameEn": f"P2 Customer {TAG}", "kinds": ["customer"]})
    supp = master("partner", {"code": "", "nameZh": f"P2测试供应商{TAG}", "nameEn": f"P2 Supplier {TAG}", "kinds": ["supplier"]})
    agent = master("partner", {"code": "", "nameZh": f"P2测试代理商{TAG}", "nameEn": f"P2 Agent {TAG}", "kinds": ["agent"]})
    agent2 = master("partner", {"code": "", "nameZh": f"P2另一代理商{TAG}", "nameEn": f"P2 Agent B {TAG}", "kinds": ["agent"]})
    agent3 = master("partner", {"code": "", "nameZh": f"P2无合同代理商{TAG}", "nameEn": f"P2 Agent C {TAG}", "kinds": ["agent"]})
    W1 = master("warehouse", {"code": "", "nameZh": f"P2仓-{TAG}", "nameEn": f"P2 WH {TAG}"})
    items = {n: master("item", {"code": "", "nameZh": f"P2物料{n}{TAG}", "nameEn": f"P2 Item {n} {TAG}", "uom": "t"}) for n in "IJKM"}
    I, J, K, M = (items[n] for n in "IJKM")  # I 退税 9% J 退税 0 K 退税 20 M 采购订单物料
    check("测试主数据创建完成(代理商是合法往来类型)", all([cust, supp, agent, agent2, agent3, W1, I, J, K, M]))
    kinds = next(p for p in md("partners") if p["id"] == agent)["kinds"]
    check("代理商往来单位 kinds = ['agent']", kinds == ["agent"], kinds)
    # 物料退税率:可在主数据维护;局部修改不影响其他字段
    ok(call("PUT", f"/masterdata/admin/item/{I}", T["wangwu"], {"refundRate": 9}))
    ok(call("PUT", f"/masterdata/admin/item/{K}", T["wangwu"], {"refundRate": 20}))
    rates = {x["id"]: float(x["refundRate"]) for x in md("items") if x["id"] in (I, J, K)}
    check("物料退税率:I = 9、K = 20、J 默认 0", rates == {I: 9.0, J: 0.0, K: 20.0}, rates)
    check("退税率超过 100 被拒", call("PUT", f"/masterdata/admin/item/{I}", T["wangwu"], {"refundRate": 120})[0] == 400)
    check("退税科目 1221.04 / 2221.03 / 2221.05、佣金科目 6601.07 已就绪", sql("select count(*) from \"Account\" where code in ('1221.04','2221.03','2221.05','6601.07') and \"isLeaf\" and \"isActive\"") == "4")
    check("审批流种子:佣金结算 / 出口退税申报", sql("select count(*) from \"WfDefinition\" where \"docType\" in ('commission_settlement','export_refund')") == "2")
    tax_partner = sql("select id from \"Partner\" where code = 'TAX-REFUND' and \"isActive\"")
    check("种子有往来单位「国家税务局(出口退税)」", bool(tax_partner))

    # ---------------- 物流节点:进口(采购订单) ----------------
    print("② 物流节点:采购订单(进口)")
    po_id = new_doc("purchase_order", {"currency": "CNY", "supplierId": supp, "projectId": PROJECT, "blNo": f"BL-{TAG}", "vessel": "EVER TEST 001E", "destPort": "Lagos", "etd": "2026-01-01", "eta": "2026-01-20", "lines": [{"itemId": M, "qty": 100, "price": 10}]})
    po = get("purchase_order", po_id)
    check("采购订单有 ship 分区字段:提单号 / 船名 / 目的港 / ETD / ETA", po["blNo"] == f"BL-{TAG}" and po["etd"] == "2026-01-01" and po["eta"] == "2026-01-20" and po["destPort"] == "Lagos", po)
    rejected("单据未审批:不能记节点", record("purchase_order", po_id, "booked"), "审批通过")
    po = run("purchase_order", po_id, ["zhaoliu", "wangwu"])
    check("采购订单审批通过", po["status"] == "approved", po["status"])
    rejected("无权限(只读的公司领导)记节点 403", record("purchase_order", po_id, "booked", user="zhoushi"), "", 403)
    check("无权限(工程人员)看不到节点列表 403", call("GET", f"/trade/shipments/purchase_order/{po_id}/events", T["zhangsan"])[0] == 403)
    check("单据类型不对 404", call("GET", f"/trade/shipments/quotation/{po_id}/events", T["sunjiu"])[0] == 404)
    rejected("节点名不合法被拦截", record("purchase_order", po_id, "teleported"), "", 400)
    ok(record("purchase_order", po_id, "booked", "2026-01-03", location="Shanghai", note="订舱确认"))
    keeper = record("purchase_order", po_id, "loaded", "2026-01-05", user="zhengshiyi", location="Shanghai")
    check("库管员(入库单创建权限)可以记采购订单节点", keeper[0] < 300, keeper)
    ev = events("purchase_order", po_id)
    check("时间线按日期排序,带记录人,业务员可记", [e["node"] for e in ev["events"]] == ["booked", "loaded"] and ev["canRecord"] and ev["events"][0]["location"] == "Shanghai", ev)
    check("自己记的可删,库管员记的业务员不可删", ev["events"][0]["canDelete"] and not ev["events"][1]["canDelete"], ev["events"])
    rejected("只能删自己记的:业务员删库管员记的 403", call("DELETE", f"/trade/shipments/events/{ev['events'][1]['id']}", T["sunjiu"]), "", 403)
    check("有基础数据维护权限(财务)可删他人节点", call("DELETE", f"/trade/shipments/events/{ev['events'][1]['id']}", T["wangwu"])[0] == 200)
    ok(record("purchase_order", po_id, "departed", "2026-01-08", location="Shanghai"))
    po = get("purchase_order", po_id)
    check("记「开船」回写实际开船日 atd", po["atd"] == "2026-01-08" and po["ata"] is None, (po["atd"], po["ata"]))
    rows = transit("in")
    r = row_of(rows, po_id)
    check("在途列表(进口)有该订单,当前节点 = 开船,带提单号 / 船名 / 目的港", r and r["node"] == "departed" and r["blNo"] == f"BL-{TAG}" and r["vessel"] == "EVER TEST 001E" and r["destPort"] == "Lagos" and r["direction"] == "in", r)
    check("预计到港 2026-01-20 已过且没到港:标逾期", r["overdue"] is True and r["eta"] == "2026-01-20", r)
    check("方向筛选:出口列表里没有进口订单", row_of(transit("out"), po_id) is None)

    # 逾期提醒
    sql(f"delete from \"ReminderLog\" where key like 'shipment_overdue:%:{po_id}:%'")
    res = ok(call("PUT", "/reminders/run", T["admin"], {"rule": "shipment_overdue"}))
    logs = lambda i: int(sql(f"select count(*) from \"ReminderLog\" where key like 'shipment_overdue:%:{i}:%'"))
    check("逾期提醒:已过 ETA 未到港的采购订单生成一条", logs(po_id) == 1, (logs(po_id), res))
    notified = sql(f"select count(*) from \"Notification\" where \"docId\" = '{po_id}' and title like '【物流逾期】%' and \"userId\" in (select id from \"User\" where username = 'sunjiu')")
    check("提醒发给单据经办人(孙九)", int(notified or 0) >= 1, notified)
    ok(call("PUT", "/reminders/run", T["admin"], {"rule": "shipment_overdue"}))
    check("同一单据同一天不重复提醒", logs(po_id) == 1, logs(po_id))

    # 付款过半 + 未开船的审核核对(先在新订单上验证,再回到本订单)
    po2_id = new_doc("purchase_order", {"currency": "CNY", "supplierId": supp, "projectId": PROJECT, "lines": [{"itemId": M, "qty": 100, "price": 10}]})
    run("purchase_order", po2_id, ["zhaoliu", "wangwu"])
    pay_id = push("purchase_order", po2_id, "payment", {"totalAmount": 600})[1]
    f = facts("payment", pay_id)
    check("审核核对:订单付款过半(600/1000)且未开船 → 黄「货未发运已付过半」", any(x["level"] == "warn" and "货未发运已付过半" in x["zh"] for x in f), f)
    pay_small = push("purchase_order", po2_id, "payment", {"totalAmount": 400})[1]
    check("付款不到一半(400/1000)不提示", not any("货未发运" in x["zh"] for x in facts("payment", pay_small)))
    ok(record("purchase_order", po2_id, "departed"))
    check("订单开船后不再提示", not any("货未发运" in x["zh"] for x in facts("payment", pay_id)))

    # 到港与清关
    ok(record("purchase_order", po_id, "arrived", "2026-01-21", location="Lagos Apapa"))
    ok(record("purchase_order", po_id, "arrived", "2026-01-25", note="第二批到港"))
    po = get("purchase_order", po_id)
    check("记「到港」回写实际到港日 ata(分批到港取最早一次)", po["ata"] == "2026-01-21", po["ata"])
    r = row_of(transit("in"), po_id)
    check("到港但未清关:仍在途,不再逾期", r and r["node"] == "arrived" and r["overdue"] is False, r)
    ok(record("purchase_order", po_id, "cleared", "2026-01-26"))
    check("已到港且已清关:在途列表不含,全部列表仍含", row_of(transit("in"), po_id) is None and row_of(transit("in", "all"), po_id) is not None)
    evs = events("purchase_order", po_id)["events"]
    ok(call("DELETE", f"/trade/shipments/events/{[e for e in evs if e['node'] == 'arrived' and e['at'] == '2026-01-21'][0]['id']}", T["sunjiu"]))
    check("删掉最早的到港节点后 ata 重算为 2026-01-25", get("purchase_order", po_id)["ata"] == "2026-01-25")
    # 更正物流信息(已审批后)
    ok(call("PUT", f"/trade/shipments/purchase_order/{po_id}/info", T["sunjiu"], {"blNo": f"BL2-{TAG}", "vessel": "NEW VESSEL", "destPort": "Tema", "etd": "2026-01-02", "eta": "2026-01-22"}))
    po = get("purchase_order", po_id)
    check("已审批采购订单可更正物流信息", po["blNo"] == f"BL2-{TAG}" and po["destPort"] == "Tema" and po["eta"] == "2026-01-22", po)
    rejected("无权限更正物流信息 403", call("PUT", f"/trade/shipments/purchase_order/{po_id}/info", T["zhoushi"], {"blNo": "x"}), "", 403)
    # 未审批
    draft_po = new_doc("purchase_order", {"currency": "CNY", "supplierId": supp, "projectId": PROJECT, "lines": [{"itemId": M, "qty": 1, "price": 1}]})
    rejected("未审批的订单不能更正物流信息", call("PUT", f"/trade/shipments/purchase_order/{draft_po}/info", T["sunjiu"], {"blNo": "x"}), "审批通过")
    check("没有提单号也没有节点的订单不出现在在途列表", row_of(transit("in", "all"), draft_po) is None and row_of(transit("in", "all"), po2_id) is not None)

    # ---------------- 物流节点:出口(发货单) ----------------
    print("③ 物流节点:发货单(出口)")
    stock_in(W1, [(I, 100, 50), (J, 100, 50), (K, 100, 50)], supp)
    dn1 = ship(W1, cust, [(I, 40, 80)], {"blNo": f"BLX-{TAG}", "vessel": "EXPORT 7", "destPort": "Tema", "customsDeclNo": f"CD{TAG}01", "etd": "2026-01-02", "eta": "2026-01-18"})
    check("发货单有 ETA 字段并保存", get("delivery_note", dn1)["eta"] == "2026-01-18")
    d1 = run("delivery_note", dn1, ["zhaoliu"])
    ok(record("delivery_note", dn1, "departed", "2026-01-03"))
    r = row_of(transit("out"), dn1)
    check("在途列表(出口):有该发货单,逾期", r and r["direction"] == "out" and r["overdue"] is True and r["node"] == "departed", r)
    check("在途列表(全部方向)同时含进口与出口", row_of(transit(), dn1) and row_of(transit(), po_id) is None and row_of(transit(), po2_id))
    check("出口记「到港」回写 ata,不再逾期", record("delivery_note", dn1, "arrived", "2026-01-17")[0] < 300 and get("delivery_note", dn1)["ata"] == "2026-01-17" and row_of(transit("out"), dn1)["overdue"] is False)
    ok(record("delivery_note", dn1, "delivered", "2026-01-19"))
    check("已送达的发货单不在途,全部里仍有", row_of(transit("out"), dn1) is None and row_of(transit("out", "all"), dn1) is not None)
    check("库管员(发货单权限)可记发货单节点", record("delivery_note", dn1, "delivered", "2026-01-20", user="zhengshiyi")[0] < 300)

    # ---------------- 销售佣金 ----------------
    print("④ 销售佣金:合同挂代理商 → 结算单自动带出 → 回写 → 凭证 → 付款")
    sc_a = new_doc("sales_contract", {"currency": "CNY", "customerId": cust, "projectId": PROJECT, "contractNo": f"YJ-A-{TAG}", "paymentTerm": "T/T", "agentId": agent, "commissionRate": 5, "commissionBasis": "received", "lines": [{"itemId": M, "qty": 100, "price": 80}]})
    sc_b = new_doc("sales_contract", {"currency": "CNY", "customerId": cust, "projectId": PROJECT, "contractNo": f"YJ-B-{TAG}", "paymentTerm": "T/T", "agentId": agent, "commissionRate": 12, "commissionBasis": "contract", "lines": [{"itemId": M, "qty": 50, "price": 40}]})
    sc_noagent = new_doc("sales_contract", {"currency": "CNY", "customerId": cust, "projectId": PROJECT, "contractNo": f"YJ-N-{TAG}", "paymentTerm": "T/T", "commissionRate": 3, "lines": [{"itemId": M, "qty": 1, "price": 10}]})
    rejected("有佣金率没选代理商:提交被拦截", submit("sales_contract", sc_noagent), "代理商")
    sc_cust_agent = new_doc("sales_contract", {"currency": "CNY", "customerId": cust, "projectId": PROJECT, "contractNo": f"YJ-X-{TAG}", "paymentTerm": "T/T", "agentId": supp, "commissionRate": 3, "lines": [{"itemId": M, "qty": 1, "price": 10}]})
    rejected("代理商不是「代理商」类往来单位:提交被拦截", submit("sales_contract", sc_cust_agent), "代理商")
    check("佣金率超过 100 保存被拒", call("PUT", f"/biz/sales_contract/{sc_noagent}", T["sunjiu"], {**get("sales_contract", sc_noagent), "commissionRate": 101})[0] == 400)
    a = run("sales_contract", sc_a, ["zhaoliu"])
    b = run("sales_contract", sc_b, ["zhaoliu"])
    check("两份销售合同审批通过,佣金字段保存", a["status"] == b["status"] == "approved" and float(a["commissionRate"]) == 5 and b["commissionBasis"] == "contract" and float(a["commissionSettled"]) == 0, (a["commissionRate"], b["commissionBasis"]))

    # 其他代理商的合同(带出时不能混进来)
    sc_other = new_doc("sales_contract", {"currency": "CNY", "customerId": cust, "projectId": PROJECT, "contractNo": f"YJ-O-{TAG}", "paymentTerm": "T/T", "agentId": agent2, "commissionRate": 5, "commissionBasis": "contract", "lines": [{"itemId": M, "qty": 10, "price": 10}]})
    run("sales_contract", sc_other, ["zhaoliu"])

    # 合同 A 按回款计提,先收款 4000
    rc = push("sales_contract", sc_a, "receipt", {"totalAmount": 4000})[1]
    run("receipt", rc, ["wangwu"])
    check("合同 A 已收款 4000", float(get("sales_contract", sc_a)["receivedAmount"]) == 4000)

    yj1 = new_doc("commission_settlement", {"currency": "CNY", "agentId": agent, "period": PERIOD, "lines": []})
    y = get("commission_settlement", yj1)
    by_no = {l["contractNo"]: l for l in y["lines"]}
    a_no, b_no = a["docNo"], b["docNo"]
    check("明细为空保存:自动带出该代理商所有有未结佣金的合同(A、B),不含其他代理商的合同", set(by_no) == {a_no, b_no}, list(by_no))
    la, lb = by_no[a_no], by_no[b_no]
    check("合同 A:按回款 4000 × 5% = 应计 200,此前已结 0,本次默认 200", float(la["basisAmount"]) == 4000 and float(la["commissionRate"]) == 5 and float(la["commissionDue"]) == 200 and float(la["settledBefore"]) == 0 and float(la["price"]) == 200, la)
    check("合同 B:按合同额 2000 × 12% = 应计 240,本次默认 240", float(lb["basisAmount"]) == 2000 and float(lb["commissionDue"]) == 240 and float(lb["price"]) == 240, lb)
    check("结算单金额 = 440,金额 / 数量由服务端按本次结算重算", float(y["totalAmount"]) == 440 and float(la["qty"]) == 1 and float(la["amount"]) == 200, (y["totalAmount"], la))
    # 超可结
    over = dict(y, lines=[dict(la, price=250), lb])
    rejected("本次结算 250 超过可结 200:保存被拦截", call("PUT", f"/biz/commission_settlement/{yj1}", T["sunjiu"], over), "超过可结佣金")
    # 其他代理商的合同
    other_line = {**lb, "salesContractId": sc_other}
    rejected("明细混入其他代理商的合同被拦截", call("PUT", f"/biz/commission_settlement/{yj1}", T["sunjiu"], dict(y, lines=[other_line])), "不能结算")
    rejected("同一合同重复出现被拦截", call("PUT", f"/biz/commission_settlement/{yj1}", T["sunjiu"], dict(y, lines=[la, la])), "重复")
    # 可改小
    ok(call("PUT", f"/biz/commission_settlement/{yj1}", T["sunjiu"], dict(y, lines=[dict(la, price=100), lb])))
    y = get("commission_settlement", yj1)
    check("本次结算可改小:A 改为 100,合计 340,应计 / 已结算列仍由服务端算", float(y["totalAmount"]) == 340 and float(next(l for l in y["lines"] if l["contractNo"] == a_no)["commissionDue"]) == 200, y["totalAmount"])
    # 审核核对
    f = facts("commission_settlement", yj1)
    check("审核核对:合同 B 佣金率 12% 高于 10% → 黄", any(x["level"] == "warn" and "12" in x["zh"] and "10%" in x["zh"] for x in f), f)
    check("无「按回款但回款为 0」红色提示(合同 A 有回款)", not any(x["level"] == "risk" for x in f), f)
    sql(f"update \"SalesContract\" set \"receivedAmount\" = 0 where id = '{sc_a}'")
    f = facts("commission_settlement", yj1)
    sql(f"update \"SalesContract\" set \"receivedAmount\" = 4000 where id = '{sc_a}'")
    check("审核核对:按回款计提但合同回款为 0 却结算 → 红", any(x["level"] == "risk" and a_no in x["zh"] for x in f), f)
    # 提交 + 审批
    yj1_doc = run("commission_settlement", yj1, ["zhaoliu", "wangwu"])
    check("佣金结算单审批通过(部门负责人 → 财务审核)", yj1_doc["status"] == "approved", yj1_doc["status"])
    check("回写:合同 A 已结算 100、合同 B 已结算 240", float(get("sales_contract", sc_a)["commissionSettled"]) == 100 and float(get("sales_contract", sc_b)["commissionSettled"]) == 240)
    ls, tot = vlines(yj1_doc["docNo"])
    check("凭证:借 销售费用-佣金及代理费 6601.07 共 340", amt(ls, "6601.07", 0) == 340, ls)
    check("凭证:贷 应付账款 2202.01 共 340,按合同分行(A 100 / B 240),带代理商与 CT 码",
          amt(ls, "2202.01", 1) == 340 and sorted(l[2] for l in ls if l[0] == "2202.01") == [100, 240] and all(l[3] == agent for l in ls if l[0] == "2202.01")
          and {l[4] for l in ls if l[0] == "2202.01"} == {a["contractCode"], b["contractCode"]}, ls)
    check("凭证借贷平衡", ls and tot[0] == tot[1] == 340, tot)

    # 再带出:只剩合同 A 的 100
    yj2 = new_doc("commission_settlement", {"currency": "CNY", "agentId": agent, "period": PERIOD, "lines": []})
    y2 = get("commission_settlement", yj2)
    check("已结算后再带出:只剩合同 A 的可结 100(B 已结清)", [l["contractNo"] for l in y2["lines"]] == [a_no] and float(y2["lines"][0]["price"]) == 100 and float(y2["lines"][0]["settledBefore"]) == 100, y2["lines"])
    yj3 = new_doc("commission_settlement", {"currency": "CNY", "agentId": agent, "period": PERIOD, "lines": []})
    run("commission_settlement", yj2, ["zhaoliu", "wangwu"])
    check("第二张结算单审批后合同 A 累计已结算 200(= 应计,结清)", float(get("sales_contract", sc_a)["commissionSettled"]) == 200)
    rejected("并发结算:第三张同样 100 的结算单提交被拒(可结已为 0)", submit("commission_settlement", yj3), "超过可结佣金")
    empty = new_doc("commission_settlement", {"currency": "CNY", "agentId": agent3, "period": PERIOD, "lines": []})
    rejected("没有可结算合同的结算单提交被拦截", submit("commission_settlement", empty), "没有可结算")

    # 付款关联
    draft, pay_y = push("commission_settlement", yj1, "payment")
    check("下推付款单:收款方 = 代理商,来源 = 结算单,金额 = 340", draft["partnerId"] == agent and draft["sourceType"] == "commission_settlement" and float(draft["totalAmount"]) == 340, draft)
    py = get("payment", pay_y)
    over_pay = ok(call("POST", "/biz/payment", T["sunjiu"], {**draft, "totalAmount": 400}))["id"]
    rejected("付款超过结算单金额被拦截", submit("payment", over_pay), "超")
    pay_doc = run("payment", pay_y, ["zhaoliu", "wangwu"])
    check("付款单审批通过,结算单已付款回写 340", pay_doc["status"] == "approved" and float(get("commission_settlement", yj1)["settledAmount"]) == 340, get("commission_settlement", yj1)["settledAmount"])
    ls, tot = vlines(pay_doc["docNo"])
    check("付款凭证:借 应付账款 340,按合同拆为 100 / 240 并带 CT 码", amt(ls, "2202.01", 0) == 340 and sorted(l[1] for l in ls if l[0] == "2202.01") == [100, 240] and {l[4] for l in ls if l[0] == "2202.01"} == {a["contractCode"], b["contractCode"]}, ls)
    check("付款凭证借贷平衡 340", ls and tot[0] == tot[1] == 340, tot)
    ys = get("commission_settlement", yj1, "wangwu")
    check("财务可看结算单,结算单展示已付款进度", float(ys["settledAmount"]) == 340 and ys["progress"][0]["done"] == 340, ys["progress"])

    # ---------------- 出口退税 ----------------
    print("⑤ 出口退税:发货单 → 申报单(自动带出 / 下推) → 拦截 → 凭证 → 收款")
    dn2 = ship(W1, cust, [(I, 10, 80)])     # 没有报关单号
    d2 = run("delivery_note", dn2, ["zhaoliu"])
    dn3 = ship(W1, cust, [(J, 10, 80)], {"customsDeclNo": f"CD{TAG}03"})   # 退税率 0
    d3 = run("delivery_note", dn3, ["zhaoliu"])
    dn4 = ship(W1, cust, [(K, 10, 80)], {"customsDeclNo": f"CD{TAG}04"})   # 退税率 20(超 17%)
    d4 = run("delivery_note", dn4, ["zhaoliu"])
    d1 = get("delivery_note", dn1)
    rejected("发货单没有报关单号:下推出口退税被拒", push_draft("delivery_note", dn2, "export_refund"), "报关单号")
    ts_pull = new_doc("export_refund", {"currency": "CNY", "period": PERIOD, "lines": []})
    tp = get("export_refund", ts_pull)
    nos = {l["deliveryNo"] for l in tp["lines"]}
    check("明细为空保存:自动带出本期间已报关未申报、有退税率的发货单行(含 DN1 / DN4,不含无报关单号的 DN2、退税率为 0 的 DN3)", {d1["docNo"], d4["docNo"]} <= nos and d2["docNo"] not in nos and d3["docNo"] not in nos, sorted(nos))
    ln = next(l for l in tp["lines"] if l["deliveryNo"] == d1["docNo"])
    check("DN1 物料 I 一行:出口 40、成本 2000、进项 13%、退税 9%", float(ln["shipQty"]) == 40 and float(ln["costBase"]) == 2000 and float(ln["vatRate"]) == 13 and float(ln["refundRate"]) == 9 and ln["customsDeclNo"] == f"CD{TAG}01", ln)
    check("应退税额 = 2000 × 9% = 180,进项税额转出 = 2000 × (13% − 9%) = 80", float(ln["refundAmount"]) == 180 and float(ln["transferOut"]) == 80 and float(ln["amount"]) == 180, ln)

    # 下推 DN1(只带本发货单)
    draft, ts1 = push("delivery_note", dn1, "export_refund")
    check("下推预填:所属期 = 发货单月份,明细只带该发货单的物料", draft["period"] == d1["docDate"][:7] and len(draft["lines"]) == 1 and draft["lines"][0]["deliveryId"] == dn1 and draft["lines"][0]["itemId"] == I, draft)
    t1 = get("export_refund", ts1)
    check("申报单:应退税额合计 180、转出合计 80、单据金额 180、本位币", float(t1["refundTotal"]) == 180 and float(t1["transferOutTotal"]) == 80 and float(t1["totalAmount"]) == 180 and t1["currency"] == "CNY", (t1["refundTotal"], t1["transferOutTotal"], t1["totalAmount"], t1["currency"]))
    f = facts("export_refund", ts1)
    check("审核核对:对应入库单进项发票未收齐 → 黄「税务局不予退税」", any(x["level"] == "warn" and "进项发票未齐" in x["zh"] for x in f), f)
    check("审核核对:9% 退税占比正常,无 17% 提示", not any("17%" in x["zh"] for x in f), f)

    # 重复申报拦截
    dup = new_doc("export_refund", {"currency": "CNY", "period": PERIOD, "lines": [{"deliveryId": dn1, "itemId": I}]})
    ts1_doc = run("export_refund", ts1, ["zhaoliu", "wangwu"])
    check("申报单审批通过(部门负责人 → 财务审核)", ts1_doc["status"] == "approved", ts1_doc["status"])
    rejected("同一发货单同一物料已在有效申报单中:另一张申报单提交被拒", submit("export_refund", dup), "已在申报单")
    rejected("再次下推同一发货单:已全部申报,无可下推", push_draft("delivery_note", dn1, "export_refund"), "", 400)
    reuse = new_doc("export_refund", {"currency": "CNY", "period": PERIOD, "lines": []})
    check("再次自动带出不再含已申报的 DN1", d1["docNo"] not in {l["deliveryNo"] for l in get("export_refund", reuse)["lines"]})
    # 无报关单号 / 退税率 0
    no_cd = new_doc("export_refund", {"currency": "CNY", "period": PERIOD, "lines": [{"deliveryId": dn2, "itemId": I}]})
    rejected("发货单无报关单号:申报单提交被拒", submit("export_refund", no_cd), "报关单号")
    zero = new_doc("export_refund", {"currency": "CNY", "period": PERIOD, "lines": [{"deliveryId": dn3, "itemId": J}]})
    rejected("物料退税率为 0:申报单提交被拒,提示到物料维护", submit("export_refund", zero), "退税率为 0")
    f = facts("export_refund", zero)
    check("审核核对:退税率 0 的行 → 红", any(x["level"] == "risk" and "退税率为 0" in x["zh"] for x in f), f)
    bad_cur = new_doc("export_refund", {"currency": "USD", "period": PERIOD, "lines": [{"deliveryId": dn4, "itemId": K}]})
    rejected("非本位币的申报单提交被拒", submit("export_refund", bad_cur), "本位币")
    # 补报关单号后可申报
    ok(call("PUT", f"/trade/shipments/delivery_note/{dn2}/info", T["sunjiu"], {"customsDeclNo": f"CD{TAG}02"}))
    check("已审批发货单可补报关单号,补后可下推申报", get("delivery_note", dn2)["customsDeclNo"] == f"CD{TAG}02" and len(ok(push_draft("delivery_note", dn2, "export_refund"))["lines"]) == 1)
    rejected("报关单号被有效申报单引用后不能改", call("PUT", f"/trade/shipments/delivery_note/{dn1}/info", T["sunjiu"], {"customsDeclNo": "CHANGED"}), "不能修改")
    # 17%
    ts4 = new_doc("export_refund", {"currency": "CNY", "period": PERIOD, "lines": [{"deliveryId": dn4, "itemId": K}]})
    t4 = get("export_refund", ts4)
    f = facts("export_refund", ts4)
    check("物料 K 退税 20%:应退 = 500 × 20% = 100", float(t4["totalAmount"]) == 100, t4["totalAmount"])
    check("审核核对:退税额 / 出口成本 20% 超过 17% → 黄(疑似退税率填错)", any(x["level"] == "warn" and "17%" in x["zh"] for x in f), f)
    # 凭证四行
    ls, tot = vlines(ts1_doc["docNo"])
    check("凭证:借 其他应收款-应收出口退税 1221.04 = 180,贷 应交增值税(出口退税)2221.05 = 180", amt(ls, "1221.04", 0) == 180 and amt(ls, "2221.05", 1) == 180, ls)
    check("凭证:借 主营业务成本 6401 = 80,贷 进项税额转出 2221.03 = 80", amt(ls, "6401", 0) == 80 and amt(ls, "2221.03", 1) == 80, ls)
    check("凭证共四行,借贷平衡 260", len(ls) == 4 and tot[0] == tot[1] == 260, (len(ls), tot))

    # 收款关联
    draft, rc_t = push("export_refund", ts1, "receipt")
    check("下推收款单:付款方 = 税务局往来单位,来源 = 申报单,金额 = 180", draft["partnerId"] == tax_partner and draft["sourceType"] == "export_refund" and float(draft["totalAmount"]) == 180, draft)
    over_rc = ok(call("POST", "/biz/receipt", T["sunjiu"], {**draft, "totalAmount": 200}))["id"]
    rejected("收款超过应退税额被拦截", submit("receipt", over_rc), "超")
    rc_doc = run("receipt", rc_t, ["wangwu"])
    check("收款单审批通过,申报单已收退税款回写 180", rc_doc["status"] == "approved" and float(get("export_refund", ts1)["receivedAmount"]) == 180, get("export_refund", ts1)["receivedAmount"])
    ls, tot = vlines(rc_doc["docNo"])
    check("收款凭证:借 银行存款 180,贷 其他应收款-应收出口退税 1221.04(往来 = 税务局)", amt(ls, "1221.04", 1) == 180 and any(l[0] != "1221.04" and l[1] == 180 for l in ls) and any(l[0] == "1221.04" and l[3] == tax_partner for l in ls), ls)
    check("收款凭证借贷平衡", ls and tot[0] == tot[1] == 180, tot)

    # ---------------- 权限 ----------------
    print("⑥ 权限")
    check("工程人员无佣金结算 / 出口退税单据权限", all(call("GET", f"/biz/{t}", T["zhangsan"])[0] == 403 for t in ["commission_settlement", "export_refund"]))
    check("财务、部门经理、领导可以查看新单据", all(call("GET", f"/biz/{t}", T[u])[0] == 200 for t in ["commission_settlement", "export_refund"] for u in ["wangwu", "zhaoliu", "zhoushi"]))
    check("经理、领导不能新建", all(call("POST", f"/biz/{t}", T[u], {})[0] == 403 for t in ["commission_settlement", "export_refund"] for u in ["lisi", "zhoushi"]))
    check("财务可以新建(只看与建)", all(call("POST", f"/biz/{t}", T["wangwu"], {})[0] != 403 for t in ["commission_settlement", "export_refund"]))
    check("库管员无佣金结算 / 出口退税权限", all(call("GET", f"/biz/{t}", T["zhengshiyi"])[0] == 403 for t in ["commission_settlement", "export_refund"]))
    meta = ok(call("GET", "/biz/commission_settlement/meta", T["sunjiu"]))
    check("佣金结算单 meta:代理商必填且只选代理商类往来单位", next(f for f in meta["fields"] if f["key"] == "agentId")["required"] and next(f for f in meta["fields"] if f["key"] == "agentId")["refFilter"] == {"kind": "agent"}, meta["fields"])
    meta = ok(call("GET", "/biz/purchase_order/meta", T["sunjiu"]))
    check("采购订单 meta:有物流分区字段,实际开船 / 到港只读", {"blNo", "vessel", "etd", "eta", "atd", "ata", "destPort"} <= {f["key"] for f in meta["fields"]} and next(f for f in meta["fields"] if f["key"] == "ata")["readonly"], meta["fields"])

finally:
    print("清理:作废本次凭证、停用测试主数据")
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
    for entity, mid in created_master:
        call("PUT", f"/masterdata/admin/{entity}/{mid}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
