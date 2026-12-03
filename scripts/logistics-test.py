#!/usr/bin/env python3
"""运输行业包端到端测试(只用标准库):车辆 / 证照 / 运价主数据、运单、派车单、出车费用单、回单签收单、车辆维修保养单、凭证、
单车单趟利润、车队看板、证照到期提醒。

用法:python3 scripts/logistics-test.py [API地址]
前提:已执行 pnpm seed(运输公司 CTLOG:车队长 shenershier、调度 hanershisan、司机 yangershisi、会计 zhuershiwu),server 已启动,
     数据库容器 ai-erp-db 在本机。
可重复运行:每次新建经营项目、客户、车主、修理厂、三台车、运价(线路名带本次编号);结束时作废本次凭证、停用本次主数据;单据不删除。
覆盖:
  主数据   车辆名称默认车牌、外协车须有车主、证照车辆 / 司机二选一、无权限 403
  运价     客户专属 → 指定车型 → 标准;起运地不区分大小写
  运单     单价 0 按运价带出、低于运价提示少收、查不到运价被拒、日期倒挂被拒、下推派车
  派车     货物单价取运单(改不了)、默认司机与里程、自有车不填 / 外协车必填外协运费、车辆未回单不能再派、超未派量被拒、
           超载与证照到期核对、派完后不能再下推、空驶趟次
  出车费用 下推带出模板行(空行剔除)、无票提示、冲司机借支(先后核销、不够被拒)、司机垫付、公司已付
  回单     里程倒退 / 超装车量被拒、货损提示与本趟利润预估、按签收量计收入含税、回写派车单 / 运单 / 车辆、重复回单被拒
  维修保养 挂修理厂应付须选修理厂、回写里程与下次保养
  凭证     回单(应收 / 运输收入 / 销项税、外协运费挂车主)、出车费用(冲借支 / 应付司机 / 银行)、维修保养(应付修理厂)
  报表     单车单趟利润(收入、成本、公里、油耗)、按车辆汇总、车队看板、证照到期提醒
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


USERS = ["hanershisan", "shenershier", "zhuershiwu", "yangershisi", "sunjiu", "admin", "sysadmin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
C = "hanershisan"  # 调度
APPROVERS = ["shenershier", "zhuershiwu"]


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


def facts(doc_type, doc_id, user="shenershier"):
    return ok(call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id}))


def new_master(entity, body, user="admin"):
    # 11-28 权限分层后调度(fleet_staff)没有设置权限:车辆 / 证照 / 运价由车队长(fleet_settings)建档
    if user == C and entity in ("vehicle", "vehicle-license", "freight-rate"):
        user = "shenershier"
    i = ok(call("POST", f"/masterdata/admin/{entity}", T[user], body))["id"]
    created_masters.append((entity, i))
    return i


def vehicle(vid):
    r = sql(f"select status, odometer, coalesce(\"nextServiceKm\", 0), coalesce(\"nextServiceDate\"::text, '') from \"Vehicle\" where id = '{vid}'").split("|")
    return r[0], float(r[1]), float(r[2]), r[3]


def outstanding(user_id):
    return float(sql(f"select coalesce(sum(\"totalAmount\" - \"offsetAmount\"), 0) from \"LoanBill\" where \"ownerId\" = '{user_id}' and status = 'approved' and currency = 'NGN'"))


try:
    print("准备:经营项目、客户、车主、修理厂、车辆、证照、运价")
    orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
    LOG, HQ, FLEET = orgs["CTLOG"]["id"], orgs["HQ"]["id"], orgs["CTLOG-FLEET"]["id"]
    uid = {u: sql(f"select id from \"User\" where username = '{u}'") for u in USERS}
    DRV = uid["yangershisi"]
    rate_ngn = float(sql("select coalesce((select rate from \"ExchangeRate\" where currency = 'NGN' and \"effectiveDate\" <= current_date order by \"effectiveDate\" desc limit 1), (select \"rateToBase\" from \"Currency\" where code = 'NGN'))"))
    PJ = new_master("project", {"nameZh": f"测试车队经营{TAG}", "nameEn": f"Test Fleet Ops {TAG}", "kind": "logistics"})
    CU = new_master("partner", {"nameZh": f"测试托运客户{TAG}", "nameEn": f"Test Shipper {TAG}", "kinds": ["customer"]})
    OWN = new_master("partner", {"nameZh": f"测试外协车主{TAG}", "nameEn": f"Test Truck Owner {TAG}", "kinds": ["supplier"]})
    WS = new_master("partner", {"nameZh": f"测试修理厂{TAG}", "nameEn": f"Test Workshop {TAG}", "kinds": ["supplier"]})
    ORI, DST = f"Ori{TAG}", f"Dst{TAG}"
    tax = next(t["code"] for t in ok(call("GET", "/masterdata/tax-codes", T[C])) if t["code"] == "NG-VAT-OUT")

    # ---------------- ① 主数据与行业包 ----------------
    print("① 主数据与行业包")
    V1 = new_master("vehicle", {"plateNo": f"t{TAG}a", "vehicleType": "truck", "capacity": 30, "ownership": "own", "driverId": DRV, "deptId": FLEET, "projectId": PJ,
                                "odometer": 1000, "nextServiceKm": 1500, "status": "idle"}, C)
    check("车牌转大写,名称默认车牌", sql(f"select \"plateNo\" || '|' || \"nameZh\" || '|' || \"nameEn\" from \"Vehicle\" where id = '{V1}'") == f"T{TAG}A|T{TAG}A|T{TAG}A")
    V2 = new_master("vehicle", {"plateNo": f"T{TAG}B", "nameZh": f"外协车{TAG}", "vehicleType": "flatbed", "capacity": 20, "ownership": "hired", "ownerPartnerId": OWN,
                                "deptId": FLEET, "projectId": PJ, "odometer": 0, "status": "idle"}, C)
    rejected("外协车没填车主被拒", call("POST", "/masterdata/admin/vehicle", T[C], {"plateNo": f"T{TAG}C", "vehicleType": "truck", "ownership": "hired", "deptId": FLEET, "projectId": PJ, "status": "idle"}), "车主")
    check("贸易业务员不能维护车辆", call("POST", "/masterdata/admin/vehicle", T["sunjiu"], {"plateNo": f"T{TAG}D", "vehicleType": "truck", "ownership": "own", "deptId": FLEET, "projectId": PJ})[0] == 403)
    new_master("vehicle-license", {"vehicleId": V1, "kind": "insurance", "number": f"INS{TAG}", "expiryDate": str(TODAY + timedelta(days=10))}, C)
    rejected("证照车辆 / 司机都没填被拒", call("POST", "/masterdata/admin/vehicle-license", T[C], {"kind": "permit", "expiryDate": str(TODAY)}), "二选一")
    rejected("证照车辆 / 司机都填被拒", call("POST", "/masterdata/admin/vehicle-license", T[C], {"vehicleId": V1, "driverId": DRV, "kind": "permit", "expiryDate": str(TODAY)}), "二选一")
    for body in [{"chargeUnit": "ton", "price": 1000}, {"customerId": CU, "chargeUnit": "ton", "price": 900}, {"vehicleType": "flatbed", "chargeUnit": "ton", "price": 950},
                 {"chargeUnit": "ton", "price": 1100, "startDate": str(TODAY + timedelta(days=5))}]:
        new_master("freight-rate", {"origin": ORI, "destination": DST, "currency": "NGN", "startDate": "2026-01-01", **body}, C)
    rejected("工程公司不能新建运单", call("GET", "/biz/waybill/defaults", T["admin"], company=HQ), "", 403)
    check("运输公司可以新建运单", call("GET", "/biz/waybill/defaults", T["admin"], company=LOG)[0] == 200)
    check("贸易业务员没有运输权限", call("GET", "/biz/waybill/defaults", T["sunjiu"])[0] == 403)

    # ---------------- ② 运价与运单 ----------------
    print("② 运价与运单")

    def rate(**q):
        qs = "&".join(f"{k}={v}" for k, v in {"origin": ORI, "destination": DST, "chargeUnit": "ton", "currency": "NGN", "date": str(TODAY), **q}.items())
        r = ok(call("GET", f"/logistics/rate?{qs}", T[C]))
        return float(r["price"]) if r else None

    check("客户专属运价 900", rate(customerId=CU) == 900)
    check("标准运价 1000(未来生效的 1100 不取)", rate() == 1000)
    check("指定车型运价 950", rate(vehicleType="flatbed") == 950)
    check("起运地不区分大小写", rate(origin=ORI.lower()) == 1000)
    w0 = create("waybill", {"customerId": CU, "chargeUnit": "ton", "origin": f"NoRoute{TAG}", "destination": DST, "lines": [{"cargo": "水泥", "qty": 10, "price": 0}]})
    rejected("查不到运价且单价为 0 被拒", submit("waybill", w0), "运价表里也查不到")
    wd = create("waybill", {"customerId": CU, "chargeUnit": "ton", "origin": ORI, "destination": DST, "pickupDate": str(TODAY), "deliverBy": str(TODAY - timedelta(days=1)),
                            "lines": [{"cargo": "水泥", "qty": 10, "price": 0}]})
    rejected("要求到达早于装货被拒", submit("waybill", wd), "日期先后")
    W1 = create("waybill", {"customerId": CU, "chargeUnit": "ton", "origin": ORI, "destination": DST, "consignee": "Aisha", "taxInclusive": True,
                            "lines": [{"cargo": "水泥", "qty": 50, "price": 0}, {"cargo": "钢筋", "qty": 10, "price": 850}]})
    w = get("waybill", W1)
    lc, lr = w["lines"]
    check("单价 0 按客户运价带出 900,记运价表单价", float(lc["price"]) == 900 and float(lc["ratePrice"]) == 900, lc)
    check("手填单价保留 850", float(lr["price"]) == 850 and float(lr["ratePrice"]) == 900, lr)
    check("预计运费 53500", float(w["totalAmount"]) == 53500, w["totalAmount"])
    f = facts("waybill", W1)
    check("审核核对:低于运价表,少收 500", any(x["level"] == "warn" and "500.00" in x["zh"] for x in f), f)
    who, w = approved("waybill", W1)
    check("运单审批:车队长", who == ["shenershier"], who)

    # ---------------- ③ 派车 ----------------
    print("③ 派车")
    dr = push("waybill", W1, "trip")
    check("下推带出运单、客户、线路与未派量", dr["waybillId"] == W1 and dr["customerId"] == CU and dr["destination"] == DST and [l["qty"] for l in dr["lines"]] == [50, 10], dr)
    dr.update({"vehicleId": V1, "hireFee": 100})
    dr["lines"][0]["qty"], dr["lines"][1]["qty"] = 25, 5
    dr["lines"][0]["price"] = 1  # 前端改单价无效
    T1 = ok(call("POST", "/biz/trip", T[C], dr))["id"]
    t = get("trip", T1)
    check("单价取运单(改不了)、金额 26750", [float(l["price"]) for l in t["lines"]] == [900, 850] and float(t["totalAmount"]) == 26750, t["lines"])
    check("默认司机、出车里程、经营项目带出", t["driverId"] == DRV and float(t["odometerStart"]) == 1000 and t["projectId"] == PJ, t)
    rejected("自有车填外协运费被拒", submit("trip", T1), "自有车辆")
    ok(update("trip", T1, {"hireFee": 0}))
    f = facts("trip", T1)
    check("核对:未超载(30 / 30 吨)", any(x["level"] == "ok" and "未超核定载重" in x["zh"] for x in f), f)
    check("核对:车辆保险 30 天内到期(黄)", any(x["level"] == "warn" and "保险" in x["zh"] for x in f), f)
    who, t = approved("trip", T1)
    check("派车审批:车队长", who == ["shenershier"], who)
    check("车辆改为出车中", vehicle(V1)[0] == "onTrip", vehicle(V1))
    w = get("waybill", W1)
    check("运单回写已派车 25 / 5", [float(l["dispatchedQty"]) for l in w["lines"]] == [25, 5], w["lines"])
    dr2 = push("waybill", W1, "trip")
    check("再次下推只带未派量 25 / 5", [l["qty"] for l in dr2["lines"]] == [25, 5], dr2["lines"])
    busy = ok(call("POST", "/biz/trip", T[C], {**dr2, "vehicleId": V1}))["id"]
    rejected("车辆未回单不能再派", submit("trip", busy), "还在趟次")
    over = dict(dr2, vehicleId=V2, hireFee=20000)
    over["lines"] = [dict(over["lines"][0], qty=26)]
    over_id = ok(call("POST", "/biz/trip", T[C], over))["id"]
    rejected("超过运单未派量被拒", submit("trip", over_id), "未派量")
    T2 = ok(call("POST", "/biz/trip", T[C], {**dr2, "vehicleId": V2}))["id"]
    rejected("外协车没填外协运费被拒", submit("trip", T2), "外协运费")
    ok(update("trip", T2, {"hireFee": 20000}))
    f = facts("trip", T2)
    check("核对:装车 30 吨超过外协车载重 20 吨(红)", any(x["level"] == "risk" and "超过" in x["zh"] for x in f), f)
    _, t2 = approved("trip", T2)
    check("外协车主带出", t2["hirePartnerId"] == OWN, t2.get("hirePartnerId"))
    check("运单派完:进度 60 / 60", any(p["labelZh"] == "已派车" and p["done"] == p["total"] == 60 for p in get("waybill", W1)["progress"]))
    rejected("派完后不能再下推", call("POST", f"/biz/waybill/{W1}/push/trip", T[C]), "")
    rejected("没有运单的趟次不能带明细", save("trip", {"vehicleId": V2, "origin": ORI, "destination": DST, "lines": [{"qty": 5}]}), "下推带出")

    # ---------------- ④ 出车费用 ----------------
    print("④ 出车费用")
    loan_id = f"lgt{TAG}"
    sql(f"insert into \"LoanBill\" (id, \"docNo\", \"docDate\", status, \"deptId\", \"ownerId\", \"createdById\", purpose, currency, rate, \"totalAmount\", \"baseAmount\", \"updatedAt\") "
        f"values ('{loan_id}', 'JKLGT{TAG}', current_date, 'approved', '{FLEET}', '{DRV}', '{DRV}', '测试出车借支', 'NGN', {rate_ngn}, 200000, {round(200000 * rate_ngn, 2)}, now())")
    left0 = outstanding(DRV)
    fd = push("trip", T1, "trip_expense")
    check("下推带出趟次、车辆、司机与模板行", fd["tripId"] == T1 and fd["vehicleId"] == V1 and fd["driverId"] == DRV and len(fd["lines"]) == 4, fd)
    fd["lines"] = [{"kind": "fuel", "qty": 200, "price": 650, "hasInvoice": True}, {"kind": "toll", "qty": 1, "price": 5000, "hasInvoice": True},
                   {"kind": "levy", "qty": 1, "price": 8000, "hasInvoice": False, "remark": "Lokoja 路检"}, {"kind": "allowance", "qty": 1, "price": 0}]
    FY1 = ok(call("POST", "/biz/trip_expense", T[C], fd))["id"]
    e = get("trip_expense", FY1)
    check("单价 0 的行剔除,合计 143000,经营项目带出", len(e["lines"]) == 3 and float(e["totalAmount"]) == 143000 and e["projectId"] == PJ, e)
    f = facts("trip_expense", FY1)
    check("核对:无票费用 8000", any(x["level"] == "warn" and "8000.00" in x["zh"] for x in f), f)
    big = create("trip_expense", {"vehicleId": V1, "payMode": "advance", "lines": [{"kind": "toll", "qty": 1, "price": round(left0 + 1, 2)}]})
    rejected("司机借支不够冲被拒", submit("trip_expense", big), "不够冲")
    who, e = approved("trip_expense", FY1)
    check("出车费用审批:车队长 → 会计", who == ["shenershier", "zhuershiwu"], who)
    check("司机未清借支减少 143000", round(left0 - outstanding(DRV), 2) == 143000, (left0, outstanding(DRV)))
    vl = vlines(e["docNo"])
    check("凭证:借 运输成本 143000(本位币)贷 员工借款", balanced(vl) and abs(amt(vl, "6401", 0) - round(143000 * rate_ngn, 2)) < 0.03 and amt(vl, "1221.01", 1) > 0 and all(l[3] == PJ for l in vl), vl)
    FY2 = create("trip_expense", {"vehicleId": V1, "payMode": "reimburse", "lines": [{"kind": "parking", "qty": 1, "price": 3000}]}, "yangershisi")
    _, e2 = approved("trip_expense", FY2, "yangershisi")
    vl = vlines(e2["docNo"])
    check("司机自己记的垫付费用:贷 应付报销款", balanced(vl) and amt(vl, "2241.01", 1) > 0, vl)
    FY3 = create("trip_expense", {"vehicleId": V2, "payMode": "company", "lines": [{"kind": "loading", "qty": 1, "price": 2000}]})
    _, e3 = approved("trip_expense", FY3)
    vl = vlines(e3["docNo"])
    check("公司已付:贷 银行存款", balanced(vl) and amt(vl, "1002", 1) > 0, vl)

    # ---------------- ⑤ 回单签收 ----------------
    print("⑤ 回单签收")
    pd = push("trip", T1, "trip_pod")
    check("下推带出派车单、运单、装车量", pd["tripId"] == T1 and pd["waybillId"] == W1 and [l["loadedQty"] for l in pd["lines"]] == [25, 5] and pd["taxInclusive"] is True, pd)
    pd["lines"][0].update({"qty": 24, "lossQty": 1, "taxCode": tax})
    pd["lines"][1].update({"taxCode": tax})
    pd.update({"odometerEnd": 900, "signedBy": "Aisha"})
    P1 = ok(call("POST", "/biz/trip_pod", T[C], pd))["id"]
    rejected("回车里程小于出车里程被拒", submit("trip_pod", P1), "回车里程")
    p = get("trip_pod", P1)
    p["lines"][0]["qty"] = 25
    p["odometerEnd"] = 1450
    ok(call("PUT", f"/biz/trip_pod/{P1}", T[C], p))
    rejected("签收 + 货损超过装车量被拒", submit("trip_pod", P1), "超过装车量")
    p = get("trip_pod", P1)
    p["lines"][0]["qty"] = 24
    ok(call("PUT", f"/biz/trip_pod/{P1}", T[C], p))
    p = get("trip_pod", P1)
    check("运费收入 24×900 + 5×850 = 25850(含税),客户 / 车辆带出", float(p["totalAmount"]) == 25850 and p["customerId"] == CU and p["vehicleId"] == V1, p)
    check("含税拆分:不含税 + 税额 = 合计,税率 7.5%", abs(float(p["netAmount"]) + float(p["taxAmount"]) - 25850) < 0.005 and abs(float(p["taxAmount"]) - 25850 * 0.075 / 1.075) < 0.02, (p["netAmount"], p["taxAmount"]))
    f = facts("trip_pod", P1)
    check("核对:货损提示", any(x["level"] == "warn" and "货损" in x["zh"] for x in f), f)
    check("核对:本趟预估利润(收入不够费用,标黄)", any(x["level"] == "warn" and "本趟预估利润" in x["zh"] for x in f), f)
    P1b = ok(call("POST", "/biz/trip_pod", T[C], push("trip", T1, "trip_pod")))["id"]
    who, p = approved("trip_pod", P1)
    check("回单审批:车队长 → 会计", who == ["shenershier", "zhuershiwu"], who)
    rejected("同一趟重复回单被拒", submit("trip_pod", P1b), "已有回单")
    t = get("trip", T1)
    check("派车单回写:回车日期、里程、签收量", t["returnDate"] == str(TODAY) and float(t["odometerEnd"]) == 1450 and [float(l["signedQty"]) for l in t["lines"]] == [24, 5], t)
    w = get("waybill", W1)
    check("运单回写已签收 24 / 5", [float(l["deliveredQty"]) for l in w["lines"]] == [24, 5], w["lines"])
    vs = vehicle(V1)
    check("车辆:里程 1450、恢复空闲", vs[0] == "idle" and vs[1] == 1450, vs)
    vl = vlines(p["docNo"])
    gross = round(25850 * rate_ngn, 2)
    check("凭证:借 应收(客户、运单号)贷 运输收入 + 销项税", balanced(vl) and abs(amt(vl, "1122", 0) - gross) < 0.02
          and any(l[0] == "1122" and l[5] == CU and l[6] == w["docNo"] for l in vl) and amt(vl, "6001.04", 1) > 0 and amt(vl, "2221.10", 1) > 0, vl)
    pd2 = push("trip", T2, "trip_pod")
    for l in pd2["lines"]:
        l["taxCode"] = tax
    _, p2 = approved("trip_pod", ok(call("POST", "/biz/trip_pod", T[C], pd2))["id"])
    vl = vlines(p2["docNo"])
    check("外协车回单:外协运费 借 运输成本 贷 应付(车主)", balanced(vl) and any(l[0] == "2202.01" and l[5] == OWN and abs(l[2] - round(20000 * rate_ngn, 2)) < 0.02 for l in vl), vl)
    vs = vehicle(V2)
    check("外协车恢复空闲", vs[0] == "idle", vs)
    T3 = create("trip", {"vehicleId": V1, "origin": DST, "destination": ORI, "remark": "空车返回"})
    _, t3 = approved("trip", T3)
    check("回单后车辆可再派(空驶趟次,没有运费)", t3["status"] == "approved" and float(t3["totalAmount"]) == 0, t3["status"])

    # ---------------- ⑥ 维修保养 ----------------
    print("⑥ 维修保养")
    bad = create("vehicle_service", {"vehicleId": V2, "serviceKind": "repair", "payMode": "payable", "lines": [{"content": "补胎", "qty": 1, "price": 1000}]})
    rejected("挂修理厂应付没选修理厂被拒", submit("vehicle_service", bad), "修理厂")
    BY = create("vehicle_service", {"vehicleId": V1, "serviceKind": "maintenance", "vendorId": WS, "payMode": "payable", "odometer": 1500, "nextServiceKm": 6500,
                                    "nextServiceDate": str(TODAY + timedelta(days=90)), "lines": [{"content": "换机油", "qty": 1, "price": 15000}, {"content": "机滤", "qty": 2, "price": 2500}]})
    who, b = approved("vehicle_service", BY)
    check("维修保养审批:车队长 → 会计,金额 20000", who == ["shenershier", "zhuershiwu"] and float(b["totalAmount"]) == 20000, (who, b["totalAmount"]))
    vs = vehicle(V1)
    check("回写车辆:里程 1500、下次保养 6500 km / 90 天后", vs[1] == 1500 and vs[2] == 6500 and vs[3] == str(TODAY + timedelta(days=90)), vs)
    vl = vlines(b["docNo"])
    check("凭证:借 运输成本 贷 应付(修理厂)", balanced(vl) and any(l[0] == "2202.01" and l[5] == WS for l in vl) and amt(vl, "6401", 0) > 0, vl)

    # ---------------- ⑦ 报表与提醒 ----------------
    print("⑦ 单车单趟利润、车队看板、到期提醒")
    rep = ok(call("GET", f"/logistics/trip-profit?from={TODAY}&to={TODAY}&vehicleId={V1}", T["shenershier"]))
    r1 = next((r for r in rep["trips"] if r["id"] == T1), None)
    check("趟次:收入 = 回单不含税(本位币)", r1 and abs(float(r1["revenue"]) - round(float(p["netAmount"]) * rate_ngn, 2)) < 0.02, r1)
    check("趟次:成本 = 挂该趟的出车费用,油费单列", r1 and abs(float(r1["cost"]) - round(143000 * rate_ngn, 2)) < 0.05 and "fuel" in r1["costs"], r1)
    check("趟次:450 km、200 升、44.4 升 / 百公里、无票 8000", r1 and float(r1["km"]) == 450 and float(r1["litres"]) == 200 and r1["per100"] == "44.4"
          and abs(float(r1["noInvoice"]) - round(8000 * rate_ngn, 2)) < 0.02, r1)
    rv = next((v for v in rep["vehicles"] if v["vehicleId"] == V1), None)
    check("按车辆:2 趟、其他费用(司机垫付停车)、维修保养", rv and rv["trips"] == 2 and abs(float(rv["otherCost"]) - round(3000 * rate_ngn, 2)) < 0.02 and abs(float(rv["service"]) - round(20000 * rate_ngn, 2)) < 0.02, rv)
    check("按车辆:利润 = 收入 − 成本", rv and abs(float(rv["profit"]) - (float(rv["revenue"]) - float(rv["cost"]))) < 0.02, rv)
    fl = ok(call("GET", "/logistics/fleet?days=30", T["shenershier"]))
    fv = next((v for v in fl["vehicles"] if v["id"] == V1), None)
    check("车队看板:在途趟次(空驶返回)", fv and fv["trip"] and fv["trip"]["id"] == T3, fv)
    check("车队看板:保险 10 天后到期", any(l["vehicleId"] == V1 and l["kind"] == "insurance" and l["daysLeft"] == 10 for l in fl["licenses"]), fl["licenses"][:5])
    check("没有看板权限 403", call("GET", "/logistics/fleet", T["sunjiu"])[0] == 403)
    before = int(sql(f"select count(*) from \"Notification\" where \"userId\" = '{DRV}' and kind = 'remind' and title like '%T{TAG}A%'"))
    ok(call("PUT", "/reminders/run", T["admin"], {"rule": "vehicle_due"}))
    after = int(sql(f"select count(*) from \"Notification\" where \"userId\" = '{DRV}' and kind = 'remind' and title like '%T{TAG}A%'"))
    check("证照 / 保养到期提醒发给司机", after > before, (before, after))
    leader = int(sql(f"select count(*) from \"Notification\" where \"userId\" = '{uid['shenershier']}' and kind = 'remind' and title like '%T{TAG}A%保险%'"))
    check("同时提醒车队负责人", leader >= 1, leader)
finally:
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["admin"])
    for entity, i in reversed(created_masters):
        call("PUT", f"/masterdata/admin/{entity}/{i}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
