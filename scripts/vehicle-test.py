#!/usr/bin/env python3
"""车辆管理与用车申请端到端测试(只用标准库;设计见 docs/ARCHITECTURE.md §24)

用法:python3 scripts/vehicle-test.py [API地址]
前提:已执行完整 seed(非 --prod:演示用户 zhangsan / lisi / taoershiliu 等),server 已启动,数据库容器可用 docker exec 访问
     (默认容器 ai-erp-db、库名与用户取自 apps/server/.env;临时库可用环境变量 DB_CONTAINER / DB_USER / DB_NAME 覆盖)。
可重复运行:每次新建带本次编号的车辆;单据不删除;结束时停用本次车辆。
覆盖:
  车辆档案  乘用车可不设经营项目、车辆类别默认运输车、设备台账可关联车辆
  申请校验  乘用车必填乘车人数、运输车必填货物、还车时间须晚于开始
  派车      类别不符被拒(特种车可派给运输申请,不能派给乘用车申请)、要司机须选司机、同车时间重叠被拒(失败后任务仍可重办)
  还车      回场里程小于出车里程被拒、金额 = 三项费用之和、行驶里程、回写车辆里程取大值
  看板统计  派车看板(用车中 + 当前用车)、用车统计(按车辆 / 项目)
  权限      无查看权限 403、无新建权限 403
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0
created_masters = []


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
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else str(detail)[:400]}")


def rejected(name, res, text, code=400):
    status, body = res
    check(name, status == code and text in str(body.get("message")), f"{status} {body.get('message')}")


def sql(statement):
    container = os.environ.get("DB_CONTAINER", "ai-erp-db")
    user, db = os.environ.get("DB_USER"), os.environ.get("DB_NAME")
    if not (user and db):
        env = open(os.path.join(ROOT, "apps/server/.env")).read()
        m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
        user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", container, "psql", "-U", user, "-d", db, "-tA", "-F", "|", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


USERS = ["zhangsan", "lisi", "taoershiliu", "chenba", "auditor", "admin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
APPLICANT, LEADER, DISPATCHER = "zhangsan", "lisi", "taoershiliu"
FMT = "%Y-%m-%dT%H:%M:00"


def get(doc_id, user=APPLICANT):
    return ok(call("GET", f"/biz/vehicle_request/{doc_id}", T[user]))


def req_body(category, start, end, **extra):
    base = {"category": category, "startAt": start.strftime(FMT), "endAt": end.strftime(FMT), "origin": f"厂区{TAG}", "destination": f"机场{TAG}",
            "needDriver": True, "purpose": f"测试用车 {TAG}"}
    if category == "passenger":
        base["passengers"] = 3
    if category == "transport":
        base["cargo"] = "钢筋"
        base["cargoWeight"] = 2.5
    return {**base, **extra}


def save(body, user=APPLICANT):
    d = ok(call("GET", "/biz/vehicle_request/defaults", T[user]))
    d.update(body)
    return call("POST", "/biz/vehicle_request", T[user], d)


def submit(doc_id, user=APPLICANT):
    return call("POST", f"/biz/vehicle_request/{doc_id}/submit", T[user], {})


def task_of(doc_id, user):
    status, res = call("GET", f"/biz/vehicle_request/{doc_id}", T[user])
    return res["data"]["actions"]["approveTaskId"] if status == 200 else None


def act(doc_id, user, data=None):
    """让 user 办理自己在该单上的待办(审批 / 派车 / 还车);返回接口结果"""
    task = task_of(doc_id, user)
    if not task:
        return 404, {"message": f"{user} 没有待办"}
    return call("POST", f"/workflow/tasks/{task}/approve", T[user], {"comment": "办理", "data": data or {}})


def to_dispatch(body, user=APPLICANT):
    """新建 → 提交 → 部门负责人审批,返回单据 id(待派车)"""
    doc_id = ok(save(body, user))["id"]
    ok(submit(doc_id, user))
    ok(act(doc_id, LEADER))
    return doc_id


def new_vehicle(plate, **extra):
    vid = ok(call("POST", "/masterdata/admin/vehicle", T[DISPATCHER], {"plateNo": plate, "vehicleType": "sedan", "ownership": "own", "deptId": ENG, "status": "idle", **extra}))["id"]
    created_masters.append(("vehicle", vid))
    return vid


def odometer(vid):
    return float(sql(f"select odometer from \"Vehicle\" where id = '{vid}'"))


try:
    print("准备:部门、人员、车辆")
    orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["admin"]))}
    ENG = orgs["ENG"]["id"]
    uid = {u: sql(f"select id from \"User\" where username = '{u}'") for u in USERS}
    month1 = date.today().replace(day=1)
    day0 = datetime(month1.year, month1.month, month1.day, 9, 0)  # 本月 1 号 09:00(用车统计按本月)
    h = lambda base, n: base + timedelta(hours=n)

    # ---------------- ① 车辆档案 ----------------
    print("① 车辆档案")
    P1 = new_vehicle(f"V{TAG}P", category="passenger", vehicleType="mpv", odometer=5000)
    P2 = new_vehicle(f"V{TAG}Q", category="passenger", vehicleType="sedan", odometer=100)
    T1 = new_vehicle(f"V{TAG}T", category="transport", vehicleType="truck", capacity=10, odometer=2000)
    S1 = new_vehicle(f"V{TAG}S", category="special", vehicleType="other", odometer=300)
    check("乘用车可不设经营项目", sql(f"select coalesce(\"projectId\", 'NULL') || '|' || category from \"Vehicle\" where id = '{P1}'") == "NULL|passenger")
    DEF = new_vehicle(f"V{TAG}D", vehicleType="truck")
    check("车辆类别默认运输车", sql(f"select category from \"Vehicle\" where id = '{DEF}'") == "transport")
    lk = ok(call("GET", "/masterdata/lookups", T[APPLICANT]))
    check("车辆下拉带类别", any(v["id"] == P1 and v["category"] == "passenger" for v in lk["vehicle"]), [v for v in lk["vehicle"] if v["id"] == P1])
    EQ = ok(call("POST", "/masterdata/admin/equipment", T["admin"], {"nameZh": f"测试挖机{TAG}", "nameEn": f"Test Excavator {TAG}", "ownership": "own", "rateUnit": "shift", "rate": 0,
                                                                  "currency": "CNY", "status": "idle", "vehicleId": T1}))["id"]
    created_masters.append(("equipment", EQ))
    check("设备台账可关联车辆", sql(f"select \"vehicleId\" from \"Equipment\" where id = '{EQ}'") == T1)
    rejected("无车辆设置权限不能建车辆", call("POST", "/masterdata/admin/vehicle", T[APPLICANT], {"plateNo": f"V{TAG}X", "ownership": "own", "deptId": ENG}), "", 403)

    # ---------------- ② 申请校验 ----------------
    print("② 申请校验")
    start, end = h(day0, 1), h(day0, 8)

    def save_and_submit(body):
        res = save(body)
        if res[0] >= 400:
            return res
        return submit(res[1]["data"]["id"])

    rejected("乘用车没填乘车人数被拒", save_and_submit(req_body("passenger", start, end, passengers=None)), "乘车人数")
    rejected("运输车没填货物被拒", save_and_submit(req_body("transport", start, end, cargo=None)), "货物")
    rejected("还车时间早于开始被拒", save_and_submit(req_body("passenger", end, start)), "晚于")
    rejected("无新建权限的人不能申请", call("GET", "/biz/vehicle_request/defaults", T["auditor"]), "", 403)

    # ---------------- ③ 派车 ----------------
    print("③ 派车")
    R1 = to_dispatch(req_body("passenger", start, end))
    check("部门负责人审批后,派车待办在车辆管理员处", bool(task_of(R1, DISPATCHER)) and not task_of(R1, APPLICANT))
    rejected("乘用车申请派运输车被拒", act(R1, DISPATCHER, {"vehicleId": T1, "driverId": uid[DISPATCHER]}), "类别")
    rejected("乘用车申请派特种车被拒", act(R1, DISPATCHER, {"vehicleId": S1, "driverId": uid[DISPATCHER]}), "类别")
    rejected("要司机却没选司机被拒", act(R1, DISPATCHER, {"vehicleId": P1}), "司机")
    rejected("派不存在的车被拒", act(R1, DISPATCHER, {"vehicleId": "no-such-vehicle", "driverId": uid[DISPATCHER]}), "车辆")
    check("派车失败后待办仍在(可重办)", bool(task_of(R1, DISPATCHER)))
    ok(act(R1, DISPATCHER, {"vehicleId": P1, "driverId": uid["chenba"], "dispatchNote": "走东门"}))
    d1 = get(R1)
    check("派车回写车辆、司机、说明", d1["vehicleId"] == P1 and d1["driverId"] == uid["chenba"] and d1["dispatchNote"] == "走东门", d1)
    check("出车里程默认取车辆当前里程", float(d1["startOdometer"]) == 5000, d1.get("startOdometer"))
    check("派车后待办转给申请人(还车登记)", bool(task_of(R1, APPLICANT)))

    R2 = to_dispatch(req_body("passenger", h(start, 2), h(end, 2)))  # 与 R1 重叠
    rejected("同一辆车时间重叠被拒", act(R2, DISPATCHER, {"vehicleId": P1, "driverId": uid["chenba"]}), "占用")
    ok(act(R2, DISPATCHER, {"vehicleId": P2, "driverId": uid["chenba"]}))
    check("换一辆不冲突的车可以派", get(R2)["vehicleId"] == P2)
    R3 = to_dispatch(req_body("passenger", h(end, 1), h(end, 5)))  # 紧接 R1 之后,不重叠
    ok(act(R3, DISPATCHER, {"vehicleId": P1, "driverId": uid["chenba"], "startOdometer": 100}))
    check("紧接着的时间段同一辆车可以派", get(R3)["vehicleId"] == P1)

    R4 = to_dispatch(req_body("transport", h(day0, 24), h(day0, 30)))
    ok(act(R4, DISPATCHER, {"vehicleId": S1, "driverId": uid["chenba"]}))
    check("特种车可派给运输申请", get(R4)["vehicleId"] == S1)
    R5 = to_dispatch(req_body("transport", h(day0, 24), h(day0, 30)))
    rejected("运输申请与特种车时间重叠被拒", act(R5, DISPATCHER, {"vehicleId": S1, "driverId": uid["chenba"]}), "占用")
    ok(act(R5, DISPATCHER, {"vehicleId": T1, "driverId": uid["chenba"]}))
    check("运输申请派运输车", get(R5)["vehicleId"] == T1)
    R6 = to_dispatch(req_body("passenger", h(day0, 40), h(day0, 44), needDriver=False))
    ok(act(R6, DISPATCHER, {"vehicleId": P2}))
    check("不要司机的申请可以不选司机", get(R6)["vehicleId"] == P2 and not get(R6).get("driverId"))

    # ---------------- ④ 还车 ----------------
    print("④ 还车")
    rejected("回场里程小于出车里程被拒", act(R1, APPLICANT, {"endOdometer": 4999, "fuelCost": 10}), "回场里程")
    check("还车失败后待办仍在", bool(task_of(R1, APPLICANT)))
    ok(act(R1, APPLICANT, {"endOdometer": 5120, "fuelCost": 300, "tollCost": 50, "otherCost": 20, "returnNote": "顺利"}))
    d1 = get(R1)
    check("还车后单据已审批", d1["status"] == "approved", d1["status"])
    check("行驶里程 = 回场 − 出车", float(d1["mileage"]) == 120, d1.get("mileage"))
    check("金额 = 油费 + 过路费 + 其他", float(d1["totalAmount"]) == 370, d1.get("totalAmount"))
    check("记录还车时间", bool(d1.get("returnedAt")))
    check("还车回写车辆里程", odometer(P1) == 5120, odometer(P1))
    check("不出凭证", sql(f"select count(*) from \"Voucher\" where \"sourceNo\" = '{d1['docNo']}'") == "0")
    ok(act(R3, APPLICANT, {"endOdometer": 200, "fuelCost": 80}))
    check("车辆里程取大值(回场里程较小不回退)", odometer(P1) == 5120, odometer(P1))
    ok(act(R2, APPLICANT, {"endOdometer": 160, "tollCost": 30}))
    check("另一辆车里程回写", odometer(P2) == 160, odometer(P2))
    check("单据详情含派车与还车信息", get(R2)["vehicleId"] == P2 and float(get(R2)["totalAmount"]) == 30)

    # ---------------- ⑤ 看板与统计 ----------------
    print("⑤ 看板与统计")
    now = datetime.now()
    R7 = to_dispatch(req_body("passenger", now - timedelta(hours=1), now + timedelta(hours=3)))
    ok(act(R7, DISPATCHER, {"vehicleId": P1, "driverId": uid["chenba"]}))
    board = ok(call("GET", "/vehicle/board", T[DISPATCHER]))
    row = next((v for v in board["vehicles"] if v["id"] == P1), None)
    check("看板含车辆与类别", bool(row) and row["category"] == "passenger", board["summary"])
    check("用车中的车标记 inUse 并列出当前用车", bool(row) and row["inUse"] and any(r["id"] == R7 and r["current"] for r in row["requests"]), row)
    check("已还车的用车不在看板里", bool(row) and not any(r["id"] in (R1, R3) for r in row["requests"]))
    check("看板汇总", board["summary"]["total"] >= 4 and board["summary"]["byCategory"]["passenger"] >= 2 and board["summary"]["inUse"] >= 1, board["summary"])
    check("看板证照提醒字段", all("licenses" in v for v in board["vehicles"]))
    usage = ok(call("GET", f"/vehicle/usage?period={month1.strftime('%Y-%m')}", T[DISPATCHER]))
    p1 = next((v for v in usage["byVehicle"] if v["vehicleId"] == P1), None)
    check("用车统计按车辆汇总(次数 / 里程 / 费用)", bool(p1) and p1["count"] == 2 and float(p1["mileage"]) == 220 and float(p1["total"]) == 450 and float(p1["fuelCost"]) == 380, p1)
    p2 = next((v for v in usage["byVehicle"] if v["vehicleId"] == P2), None)
    check("用车统计:另一辆车", bool(p2) and p2["count"] == 1 and float(p2["tollCost"]) == 30, p2)
    check("用车统计合计与项目汇总", usage["summary"]["count"] >= 3 and sum(x["count"] for x in usage["byProject"]) == usage["summary"]["count"], usage["summary"])
    check("未还车的不计入统计", not any(v["vehicleId"] == S1 for v in usage["byVehicle"]))
    rejected("统计期间格式错误被拒", call("GET", "/vehicle/usage?period=2026-13", T[DISPATCHER]), "", 400)

    # ---------------- ⑥ 权限 ----------------
    print("⑥ 权限")
    rejected("普通员工看不了派车看板", call("GET", "/vehicle/board", T[APPLICANT]), "", 403)
    rejected("普通员工看不了用车统计", call("GET", f"/vehicle/usage?period={month1.strftime('%Y-%m')}", T[APPLICANT]), "", 403)
    rejected("审计员不能看用车申请列表", call("GET", "/biz/vehicle_request", T["auditor"]), "", 403)
    check("普通员工能看自己的申请", get(R1)["docNo"].startswith("YC"))
finally:
    for entity, i in created_masters:
        try:
            call("PUT", f"/masterdata/admin/{entity}/{i}/active", T["admin"], {"active": False})
        except Exception:  # noqa: BLE001
            pass

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
