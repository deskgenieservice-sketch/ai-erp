#!/usr/bin/env python3
"""酒店与员工宿舍端到端测试(只用标准库):客房房型、夜审日报(带出房型、出租率 / ADR / RevPAR、与日结房费核对)、酒店经营指标;
宿舍房间、入住登记(床位占用、住满、重复入住)、退宿(押金退还、释放床位)、床位看板、按月住宿费清单。

用法:python3 scripts/hotel-test.py [API地址]
前提:已执行 pnpm seed(商业公司 CTSVC 已开通酒店:店长 yanshiba、店员 huashijiu;人事 chenshisan 管宿舍,审批人 zhoushi),server 已启动,数据库容器 ai-erp-db 在本机。
可重复运行:每次新建酒店、房型、房费项目、宿舍房间;结束时作废本次凭证、停用本次主数据;单据不删除。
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


USERS = ["huashijiu", "yanshiba", "jinershi", "chenshisan", "zhoushi", "zhangsan", "chenba", "sunjiu", "admin", "sysadmin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
C = "huashijiu"  # 店员(酒店前台)
HR = "chenshisan"  # 人事(宿舍管理)
APPROVERS = ["yanshiba", "jinershi", "zhoushi"]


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




try:
    print("准备:酒店、房费项目、房型、宿舍房间")
    from calendar import monthrange
    orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
    SVC, HQ, STORE_DEPT = orgs["CTSVC"]["id"], orgs["HQ"]["id"], orgs["CTSVC-STORE"]["id"]
    uid = {u: sql(f"select id from \"User\" where username = '{u}'") for u in ["zhangsan", "chenba"]}
    ch = {c["code"]: c["id"] for c in ok(call("GET", "/masterdata/entity/payment-channel/options", T[C]))}
    PJ = new_master("project", {"nameZh": f"测试酒店经营{TAG}", "nameEn": f"Test Hotel Ops {TAG}", "kind": "store"})
    H = new_master("store", {"nameZh": f"测试酒店{TAG}", "nameEn": f"Test Hotel {TAG}", "kind": "hotel", "deptId": STORE_DEPT, "projectId": PJ, "consume": "none"})
    H2 = new_master("store", {"nameZh": f"测试酒店B{TAG}", "nameEn": f"Test Hotel B {TAG}", "kind": "hotel", "deptId": STORE_DEPT, "projectId": PJ, "consume": "none"})
    SHOP = new_master("store", {"nameZh": f"测试小卖部{TAG}", "nameEn": f"Test Shop {TAG}", "kind": "retail", "deptId": STORE_DEPT, "projectId": PJ, "consume": "none"})
    ISTD = new_master("item", {"nameZh": f"测试标间房费{TAG}", "nameEn": f"Test STD {TAG}", "uom": "night", "isService": True})
    IDLX = new_master("item", {"nameZh": f"测试豪华房费{TAG}", "nameEn": f"Test DLX {TAG}", "uom": "night", "isService": True})
    ILAU = new_master("item", {"nameZh": f"测试洗衣{TAG}", "nameEn": f"Test Laundry {TAG}", "uom": "pc", "isService": True})
    STD = new_master("room-type", {"storeId": H, "code": "STD", "nameZh": "标准间", "nameEn": "Standard", "roomCount": 10, "itemId": ISTD, "rackRate": 65000}, C)
    DLX = new_master("room-type", {"storeId": H, "code": "DLX", "nameZh": "豪华间", "nameEn": "Deluxe", "roomCount": 5, "itemId": IDLX}, C)
    OTHER = new_master("room-type", {"storeId": H2, "code": "STD", "nameZh": "标准间", "nameEn": "Standard", "roomCount": 8}, C)
    today, yday = str(TODAY), str(TODAY - timedelta(days=1))

    # ---------------- ① 行业包与权限 ----------------
    print("① 行业包与权限")
    rejected("工程公司不能新建夜审日报", call("GET", "/biz/night_audit/defaults", T["admin"], company=HQ), "", 403)
    check("商业公司可以新建夜审日报", call("GET", "/biz/night_audit/defaults", T["admin"], company=SVC)[0] == 200)
    check("员工宿舍各行业通用:工程公司也能登记入住", call("GET", "/biz/dorm_checkin/defaults", T["admin"], company=HQ)[0] == 200)
    check("普通员工没有酒店 / 宿舍权限", call("GET", "/biz/night_audit/defaults", T["sunjiu"])[0] == 403 and call("GET", "/biz/dorm_checkin/defaults", T["sunjiu"])[0] == 403)

    # ---------------- ② 夜审日报 ----------------
    print("② 夜审日报")
    na0 = create("night_audit", {"storeId": H, "docDate": yday, "lines": []})
    d = get("night_audit", na0)
    check("明细留空带出全部房型,可售 = 房间数", sorted((l["roomTypeId"], l["available"]) for l in d["lines"]) == sorted([(STD, 10), (DLX, 5)]), d["lines"])
    rejected("房型不属于这家酒店被拒", save("night_audit", {"storeId": H, "lines": [{"roomTypeId": OTHER, "sold": 1}]}), "不属于这家酒店")
    shop = create("night_audit", {"storeId": SHOP, "lines": []})
    rejected("不是酒店类型的门店被拒", submit("night_audit", shop), "酒店")
    over = create("night_audit", {"storeId": H, "docDate": yday, "lines": [{"roomTypeId": STD, "sold": 9, "complimentary": 1, "houseUse": 1}]})
    rejected("售出 + 免费 + 自用超过可售被拒", submit("night_audit", over), "超过可售房")
    NA = create("night_audit", {"storeId": H, "docDate": today, "guests": 14, "lines": [
        {"roomTypeId": STD, "outOfOrder": 1, "sold": 7, "complimentary": 1, "roomRevenue": 420000}, {"roomTypeId": DLX, "sold": 3, "roomRevenue": 270000}]})
    d = get("night_audit", NA)
    check("标准间可售 = 10 − 维修 1 = 9", next(l for l in d["lines"] if l["roomTypeId"] == STD)["available"] == 9, d["lines"])
    check("可售 14、售出 10、出租率 71.43%", d["roomsAvailable"] == 14 and d["roomsSold"] == 10 and float(d["occupancy"]) == 71.43, (d["roomsAvailable"], d["roomsSold"], d["occupancy"]))
    check("ADR 69000、RevPAR 49285.71、房费 690000", float(d["adr"]) == 69000 and float(d["revpar"]) == 49285.71 and float(d["totalAmount"]) == 690000, (d["adr"], d["revpar"], d["totalAmount"]))
    f = facts("night_audit", NA)
    check("核对:当天还没有日结单", any(x["level"] == "warn" and "还没有销售日结单" in x["zh"] for x in f), f)
    ds = create("daily_settlement", {"storeId": H, "currency": "NGN", "taxInclusive": True, "lines": [
        {"itemId": ISTD, "qty": 7, "price": 60000}, {"itemId": IDLX, "qty": 3, "price": 90000}, {"itemId": ILAU, "qty": 1, "price": 5000}],
        "payments": [{"channelId": ch["CASH"], "amount": 695000}]})
    approved("daily_settlement", ds)
    f = facts("night_audit", NA)
    check("核对:夜审房费与日结房费一致(洗衣不算房费)", any(x["level"] == "ok" and "一致" in x["zh"] for x in f), f)
    who, d = approved("night_audit", NA)
    check("夜审审批:店长;不出凭证", who == ["yanshiba"] and sql(f"select count(*) from \"Voucher\" where \"sourceNo\" = '{d['docNo']}'") == "0", who)
    dup = create("night_audit", {"storeId": H, "docDate": today, "lines": []})
    rejected("同一酒店同一天重复夜审被拒", submit("night_audit", dup), "已有夜审日报")
    ds2 = create("daily_settlement", {"storeId": H, "currency": "NGN", "taxInclusive": True, "docDate": yday, "lines": [{"itemId": ISTD, "qty": 2, "price": 50000}],
                                      "payments": [{"channelId": ch["CASH"], "amount": 100000}]})
    approved("daily_settlement", ds2)
    NA2 = create("night_audit", {"storeId": H, "docDate": yday, "lines": [{"roomTypeId": STD, "sold": 2, "roomRevenue": 120000}]})
    f = facts("night_audit", NA2)
    check("核对:夜审房费 120000 与日结 100000 不一致,标红", any(x["level"] == "risk" and "不一致" in x["zh"] and "20000.00" in x["zh"] for x in f), f)
    kpi = ok(call("GET", f"/hotel/kpi?from={today}&to={today}&storeId={H}", T["yanshiba"]))
    hk = kpi["hotels"][0] if kpi["hotels"] else None
    row = kpi["rows"][0] if kpi["rows"] else None
    check("经营指标:出租率 71.4、ADR 69000、RevPAR 49285.71", hk and hk["occupancy"] == "71.4" and hk["adr"] == "69000.00" and hk["revpar"] == "49285.71", hk)
    check("经营指标:日结房费 690000、营业总额 695000、免费 1、维修 1", row and row["settledRoom"] == "690000.00" and row["totalRevenue"] == "695000.00" and row["complimentary"] == 1 and row["outOfOrder"] == 1, row)
    check("没有经营指标权限 403", call("GET", f"/hotel/kpi?from={today}&to={today}", T["sunjiu"])[0] == 403)

    # ---------------- ③ 员工宿舍 ----------------
    print("③ 员工宿舍")
    month_start = TODAY.replace(day=1)
    dim = monthrange(TODAY.year, TODAY.month)[1]
    B = f"测试楼{TAG}"
    R1 = new_master("dorm-room", {"building": B, "roomNo": "101", "beds": 2, "gender": "male", "monthlyRate": 30000, "currency": "NGN"}, HR)
    R2 = new_master("dorm-room", {"building": B, "roomNo": "102", "beds": 1, "gender": "any", "monthlyRate": 45000, "currency": "NGN"}, HR)
    check("普通员工不能维护宿舍房间", call("POST", "/masterdata/admin/dorm-room", T["sunjiu"], {"building": B, "roomNo": "103", "beds": 1, "currency": "NGN"})[0] == 403)
    base = {"currency": "NGN", "checkinDate": str(month_start)}
    c1 = create("dorm_checkin", {**base, "occupantId": uid["zhangsan"], "roomId": R1, "bedNo": "1", "deposit": 10000}, HR)
    d = get("dorm_checkin", c1, HR)
    check("员工带出姓名与费用部门,月租取房间", d["occupantName"] == "张三" and d["costDeptId"] and float(d["monthlyRate"]) == 30000, d)
    who, _ = approved("dorm_checkin", c1, HR)
    check("入住审批:综合办公室负责人", who == ["zhoushi"], who)
    c2 = create("dorm_checkin", {**base, "occupantId": uid["chenba"], "roomId": R1, "bedNo": "1"}, HR)
    rejected("床位已有人被拒", submit("dorm_checkin", c2, HR), "已有人入住")
    ok(update("dorm_checkin", c2, {"bedNo": "2"}, HR))
    approved("dorm_checkin", c2, HR)
    c3 = create("dorm_checkin", {**base, "occupantName": "临时工 Musa", "roomId": R1, "bedNo": "3"}, HR)
    rejected("房间住满被拒", submit("dorm_checkin", c3, HR), "已住满")
    c4 = create("dorm_checkin", {**base, "occupantId": uid["zhangsan"], "roomId": R2, "bedNo": "1"}, HR)
    rejected("同一个人重复入住被拒", submit("dorm_checkin", c4, HR), "已有在住记录")
    c5 = create("dorm_checkin", {**base, "roomId": R2, "bedNo": "1"}, HR)
    rejected("没有入住人被拒", submit("dorm_checkin", c5, HR), "外来人员姓名")
    bd = ok(call("GET", "/dorm/board", T[HR]))
    r1 = next((r for r in bd["rooms"] if r["id"] == R1), None)
    check("床位看板:101 两床住满,在住张三、陈八", r1 and r1["vacant"] == 0 and sorted(s["occupantName"] for s in r1["stays"]) == ["张三", "陈八"], r1)
    out_day = str(month_start + timedelta(days=10))
    co = push("dorm_checkin", c1, "dorm_checkout", HR)
    check("下推退宿带出入住单、房间、姓名", co["checkinId"] == c1 and co["roomId"] == R1 and co["occupantName"] == "张三", co)
    co.update({"checkoutDate": out_day, "damage": 4000, "inspection": "门锁损坏"})
    CO = ok(call("POST", "/biz/dorm_checkout", T[HR], co))["id"]
    check("退还押金 = 10000 − 4000 = 6000", float(get("dorm_checkout", CO, HR)["depositRefund"]) == 6000)
    co2 = ok(call("POST", "/biz/dorm_checkout", T[HR], push("dorm_checkin", c1, "dorm_checkout", HR)))["id"]
    approved("dorm_checkout", CO, HR)
    check("退宿后入住单记退宿日期", get("dorm_checkin", c1, HR)["checkoutDate"] == out_day)
    rejected("重复退宿被拒", submit("dorm_checkout", co2, HR), "退宿")
    approved("dorm_checkin", c4, HR)
    check("退宿后可以重新入住其他房间", get("dorm_checkin", c4, HR)["status"] == "approved")
    chg = ok(call("GET", f"/dorm/charges?period={TODAY.strftime('%Y-%m')}", T[HR]))
    mine = {r["id"]: r for r in chg["rows"]}
    exp1 = round(30000 * 10 / dim, 2)
    check(f"住宿费:张三 101 住 10 天 = {exp1}", c1 in mine and mine[c1]["days"] == 10 and float(mine[c1]["amount"]) == exp1, mine.get(c1))
    check("住宿费:陈八未退宿,全月 30000", c2 in mine and mine[c2]["days"] == dim and float(mine[c2]["amount"]) == 30000, mine.get(c2))
    check("住宿费:张三 102 从本月 1 日起按 45000 全月", c4 in mine and float(mine[c4]["amount"]) == 45000, mine.get(c4))
    check("没有床位看板权限 403", call("GET", "/dorm/board", T["sunjiu"])[0] == 403)
finally:
    for no in created_docs:
        for vid in sql(f"select id from \"Voucher\" where \"sourceNo\" = '{no}' and status <> 'void'").splitlines():
            call("POST", f"/finance/vouchers/{vid}/void", T["admin"])
    # 本次还在住的测试入住单办退宿(张三 / 陈八是种子账号,不退的话下次运行会被「已有在住记录」拦住)
    for cid in sql(f"select id from \"DormCheckin\" where \"roomId\" in (select id from \"DormRoom\" where building = '测试楼{TAG}') and status = 'approved' and \"checkoutId\" is null").splitlines():
        try:
            co = push("dorm_checkin", cid, "dorm_checkout", HR)
            approved("dorm_checkout", ok(call("POST", "/biz/dorm_checkout", T[HR], co))["id"], HR)
        except RuntimeError as e:
            print("  清理退宿失败:", e)
    for entity, i in reversed(created_masters):
        call("PUT", f"/masterdata/admin/{entity}/{i}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
