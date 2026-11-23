#!/usr/bin/env python3
"""请假 / 出差 按半天计算测试(只用标准库)
用法:python3 scripts/leave-halfday-test.py [API地址]
规则(请假与因公出国同一套):按日历天 = 结束日期 − 开始日期 + 1;开始在中午 12:00 及以后减 0.5;
      结束在中午 12:00 及以前减 0.5;最少 0.5。不用固定上下班时间(各地作息不同,起止时间自由选)。
覆盖:
  ① 起止带时间:当天 10:00–11:00 → 最多 0.5 天;下午 14:00 走、两天后中午回 → 最多 2 天;超过 → 400
  ② 只传日期(老接口 / 老数据):开始按 09:00、结束按 18:00 → 按整天算,与原来一致
  ③ 详情返回完整时间(精确到分钟),结束不能早于开始
"""
import json
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers)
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
    if cond:
        passed += 1
        print(f"  ✓ {name}")
    else:
        failed += 1
        print(f"  ✗ {name} {str(detail)[:300]}")


T = ok(call("POST", "/auth/login", body={"username": "zhangsan", "password": "Demo@123"}))["token"]
made = []
trips = []


def create(start, end, days):
    d = ok(call("GET", "/biz/leave_request/defaults", T))
    d.update({"leaveType": "personal", "startDate": start, "endDate": end, "leaveDays": days, "reason": "半天假测试", "currency": "CNY"})
    # 草稿可以不完整,业务校验(天数、起止先后)在提交时做:保存后立即提交,返回提交结果
    st, body = call("POST", "/biz/leave_request", T, d)
    if st >= 400:
        return st, body
    made.append(body["data"]["id"])
    return call("POST", f"/biz/leave_request/{body['data']['id']}/submit", T, {})


try:
    print("① 起止带时间")
    check("当天 10:00–11:00 请 0.5 天 → 可以", create("2027-03-01T10:00:00+01:00", "2027-03-01T11:00:00+01:00", 0.5)[0] < 400)
    check("当天 10:00–11:00 请 1 天 → 400", create("2027-03-01T10:00:00+01:00", "2027-03-01T11:00:00+01:00", 1)[0] == 400)
    check("下午 14:00 走、两天后 12:00 回,请 2 天 → 可以", create("2027-03-02T14:00:00+01:00", "2027-03-04T12:00:00+01:00", 2)[0] < 400)
    st, body = create("2027-03-02T14:00:00+01:00", "2027-03-04T12:00:00+01:00", 2.5)
    check("同上请 2.5 天 → 400(超过覆盖的半天数)", st == 400 and "半天" in body.get("message", ""), body.get("message"))
    check("当天 09:00–18:00 请 1 天 → 可以", create("2027-03-05T09:00:00+01:00", "2027-03-05T18:00:00+01:00", 1)[0] < 400)
    check("请 0.3 天 → 400(按半天为单位)", create("2027-03-05T09:00:00+01:00", "2027-03-05T18:00:00+01:00", 0.3)[0] == 400)

    print("② 只传日期")
    check("2027-03-08 ~ 2027-03-10 请 3 天 → 可以(按整天)", create("2027-03-08", "2027-03-10", 3)[0] < 400)
    check("2027-03-08 ~ 2027-03-10 请 3.5 天 → 400", create("2027-03-08", "2027-03-10", 3.5)[0] == 400)

    print("③ 时间与校验")
    doc = ok(call("GET", f"/biz/leave_request/{made[0]}", T))
    check("详情返回完整时间(拉各斯 10:00 = UTC 09:00)", str(doc["startDate"]).startswith("2027-03-01T09:00"), doc["startDate"])
    check("结束早于开始 → 400", create("2027-03-05T18:00:00+01:00", "2027-03-05T09:00:00+01:00", 0.5)[0] == 400)

    print("④ 因公出国(境):同一套时间逻辑,在外天数自动算")
    def trip(start, end):
        d = ok(call("GET", "/biz/overseas_trip/defaults", T))
        d.update({"countries": "加纳", "startDate": start, "endDate": end, "purpose": "测试", "currency": "CNY", "totalAmount": 1000})
        r = ok(call("POST", "/biz/overseas_trip", T, d))
        trips.append(r["id"])
        return ok(call("GET", f"/biz/overseas_trip/{r['id']}", T))
    t1 = trip("2027-04-05T14:00:00+01:00", "2027-04-07T12:00:00+01:00")
    check("下午 14:00 出发、两天后 12:00 返回 → 在外 2 天", float(t1["tripDays"]) == 2, t1["tripDays"])
    t2 = trip("2027-04-05", "2027-04-09")
    check("只传日期 → 按整天,在外 5 天", float(t2["tripDays"]) == 5, t2["tripDays"])
    check("出差详情返回完整时间", str(t1["startDate"]).startswith("2027-04-05T13:00"), t1["startDate"])
finally:
    for i in made:
        call("POST", f"/biz/leave_request/{i}/withdraw", T, {})
        call("DELETE", f"/biz/leave_request/{i}", T)
    for i in trips:
        call("DELETE", f"/biz/overseas_trip/{i}", T)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
