#!/usr/bin/env python3
"""考勤模块端到端测试(只用标准库;设计见 docs/ARCHITECTURE.md §25)

用法:python3 scripts/attendance-test.py [API地址]
前提:已执行完整 seed(非 --prod:演示用户 lisi / chenshisan / wangwu / zhoushi / sunjiu 等),server 已启动(BIZ_TZ=Africa/Lagos),
     数据库容器可用 docker exec 访问(默认容器 ai-erp-db、库名与用户取自 apps/server/.env;临时库可用环境变量 DB_CONTAINER / DB_USER / DB_NAME 覆盖)。
可重复运行:每次新建带本次编号的测试员工、考勤组;测试月份取最近一个还没有考勤结账 / 工资表的过去月份(已审批的工资表不可删,所以每次用不同月份);
          结束时停用本次考勤组与员工、删除本次节假日、作废本次凭证。
覆盖:
  ① 考勤组与节假日校验(时间格式、下班晚于上班、要求定位须有坐标、点名人员不能在两个启用的组里、局部修改合并原值、无权限 403)
  ② 导入打卡 CSV / xlsx(工号按档案编号、其次登录账号、日期时间两列;重复行、未知工号、无法识别的行;重复导入全算重复)
  ③ 每日判定:正常 / 迟到 / 早退 / 缺卡 / 旷工 / 半天事假 / 带薪假 / 出差 / 迟到超阈值折旷工半天 / 节假日休息 / 调休上班 / 入职前不计;考勤组按部门含下级部门
  ④ 补卡申请(审批后生成 correction 打卡并改变判定、同一时刻不重复、未来日期被拒)与加班申请(三种日期类型、调休不计、小时校验)
  ⑤ 网页打卡:无坐标 / 超距被拒、范围内成功(mobile)、1 分钟内重复不另记、不允许网页打卡、没有考勤组、无权限
  ⑥ 结账 / 反结账:期间未结束不能结、结账后快照、结账后提交补卡 / 加班被拒、反结账
  ⑦ 接工资:未结账不带出;结账后草稿带出;保存后缺勤扣款与加班费按默认参数公式算;凭证借贷平衡;工资审批后反结账被拒
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
import zipfile
import io
from datetime import date, timedelta

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
RUN = str(int(time.time()))[-6:]
passed, failed = 0, 0
cleanup = {"groups": [], "holidays": [], "users": [], "profiles": [], "vouchers": []}


def call(method, path, token=None, body=None, raw=None, ctype=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(
        API + path, data=data, method=method,
        headers={"Content-Type": ctype or "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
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
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else str(detail)[:500]}")


def rejected(name, res, text, code=400):
    status, body = res
    check(name, status == code and text in str(body.get("message")), f"{status} {body.get('message')}")


def near(a, b, tol=0.011):
    return abs(float(a) - float(b)) <= tol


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


def multipart(filename, content, ctype="application/octet-stream"):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: {ctype}\r\n\r\n").encode() + content + f"\r\n--{boundary}--\r\n".encode()
    return body, f"multipart/form-data; boundary={boundary}"


def xlsx_bytes(rows):
    """最小 xlsx(共享字符串;只用标准库),rows = 二维字符串数组"""
    strings, cells = [], []
    for r, row in enumerate(rows, 1):
        cs = []
        for c, v in enumerate(row):
            if v not in strings:
                strings.append(v)
            cs.append(f'<c r="{chr(65 + c)}{r}" t="s"><v>{strings.index(v)}</v></c>')
        cells.append(f'<row r="{r}">{"".join(cs)}</row>')
    files = {
        "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
        "_rels/.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        "xl/workbook.xml": '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
        "xl/worksheets/sheet1.xml": f'<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{"".join(cells)}</sheetData></worksheet>',
        "xl/sharedStrings.xml": f'<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(strings)}" uniqueCount="{len(strings)}">{"".join(f"<si><t>{s}</t></si>" for s in strings)}</sst>',
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for k, v in files.items():
            z.writestr(k, v)
    return buf.getvalue()


USERS = ["chenshisan", "lisi", "wangwu", "zhoushi", "sysadmin", "sunjiu", "zhengshiyi", "auditor", "zhangsan"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in USERS}
HR, LEADER = "chenshisan", "lisi"
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", T["sysadmin"]))}
ENG, ENG_ABJ, OFF = orgs["ENG"]["id"], orgs["ENG-ABJ"]["id"], orgs["OFF"]["id"]


def company_of(org):
    by_id = {o["id"]: o for o in orgs.values()}
    while org:
        o = by_id[org]
        if o["type"] == "company":
            return o["id"]
        org = o["parentId"]


COMPANY = company_of(OFF)  # 人事(chenshisan)所在的当前公司:考勤组、结账、节假日按它归属
uid_of = lambda username: sql(f"select id from \"User\" where username = '{username}'")


def new_user(tag, dept=ENG, token=False):
    r = ok(call("POST", "/iam/users", T["sysadmin"], {"nameZh": f"考{tag}{RUN}", "nameEn": f"Att {tag}{RUN}", "deptId": dept, "password": "Tmp@2026Test1"}))
    cleanup["users"].append(r["id"])
    # 员工角色:打卡 / 请假 / 补卡 / 加班申请(权限来自种子里的普通员工)
    sql(f"insert into \"UserRole\" (\"userId\", \"roleId\", \"source\") select '{r['id']}', id, 'manual' from \"Role\" where code = 'employee'")
    tok = None
    if token:
        tok = ok(call("POST", "/auth/login", body={"username": r["username"], "password": "Tmp@2026Test1"}))["token"]
        tok = ok(call("POST", "/auth/change-password", tok, {"oldPassword": "Tmp@2026Test1", "newPassword": "Test@2026Att9"}))["token"]
    return r["id"], r["username"], tok


def profile(uid, empno, join):
    body = {"userId": uid, "empNo": empno, "joinDate": join, "taxScheme": "NG_PAYE", "payCurrency": "NGN", "basic": 300000, "housing": 150000, "transport": 50000, "otherAllowance": 0, "annualRent": 0}
    st, b = call("POST", "/payroll/profiles", T[HR], body)
    if st < 400:
        cleanup["profiles"].append((b["data"]["id"], body))
    return st, b


def md(entity, body, user=HR):
    return call("POST", f"/masterdata/admin/{entity}", T[user], body)


def group(code, **kw):
    body = {"code": f"AT{RUN}{code}", "nameZh": f"考勤组{code}{RUN}", "workStart": "09:00", "workEnd": "18:00", "lateGrace": 5, "earlyGrace": 0, "absentAfter": 120, "workDays": [1, 2, 3, 4, 5], **kw}
    st, b = md("attendance-group", body)
    if st < 400:
        cleanup["groups"].append(b["data"]["id"])
    return st, b


def holiday(day, kind, name, org=""):
    st, b = md("attendance-holiday", {"date": day, "kind": kind, "nameZh": f"{name}{RUN}", "orgId": org})
    if st < 400:
        cleanup["holidays"].append(b["data"]["id"])
    return st, b


def doc(doc_type, user_token, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", user_token))
    d.update(body)
    return call("POST", f"/biz/{doc_type}", user_token, d)


def submit_doc(doc_type, user_token, body):
    """新建并提交;保存或提交失败时返回失败的那次结果"""
    st = doc(doc_type, user_token, body)
    if st[0] >= 400:
        return st
    return call("POST", f"/biz/{doc_type}/{st[1]['data']['id']}/submit", user_token, {})


def approve(doc_type, doc_id, user=LEADER):
    st, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[user])
    task = res["data"]["actions"]["approveTaskId"] if st == 200 else None
    if not task:
        raise RuntimeError(f"{user} 没有 {doc_type} 待办")
    return ok(call("POST", f"/workflow/tasks/{task}/approve", T[user], {"comment": "同意"}))


def flow(doc_type, user_token, body):
    """新建 → 提交 → 部门负责人审批通过,返回单据 id"""
    doc_id = ok(doc(doc_type, user_token, body))["id"]
    ok(call("POST", f"/biz/{doc_type}/{doc_id}/submit", user_token, {}))
    approve(doc_type, doc_id)
    return doc_id


def monthly(user=HR):
    return ok(call("GET", f"/attendance/monthly?period={PERIOD}", T[user]))


def row_of(uid, m=None):
    return next((r for r in (m or monthly())["rows"] if r["userId"] == uid), None)


def daily(uid):
    return {d["date"]: d for d in ok(call("GET", f"/attendance/daily?period={PERIOD}&userId={uid}", T[HR]))["days"]}


def imp(name, content, user=HR, ctype="text/csv"):
    body, ct = multipart(name, content, ctype)
    return call("POST", "/attendance/punches/import", T[user], raw=body, ctype=ct)


try:
    # ---------------- 准备:测试月份、员工、考勤组、节假日 ----------------
    print("准备:测试月份、员工、考勤组、节假日")
    PERIOD = None
    y, m = 2026, 10
    for _ in range(24):
        p = f"{y}-{m:02d}"
        if sql(f"select count(*) from \"AttendancePeriod\" where period = '{p}'") == "0" and sql(f"select count(*) from \"Payroll\" where period = '{p}'") == "0":
            PERIOD = p
            break
        y, m = (y, m - 1) if m > 1 else (y - 1, 12)
    assert PERIOD, "找不到可用的测试月份"
    first = date(y, m, 1)
    days = [first + timedelta(d) for d in range((date(y + (m == 12), m % 12 + 1, 1) - first).days)]
    ymd = lambda d: d.isoformat()
    wds = [d for d in days if d.weekday() < 5]
    sats = [d for d in days if d.weekday() == 5]
    H, TIAO, REST = wds[8], sats[0], sats[1]  # 节假日(周中)、调休上班的周六、普通休息的周六
    should_all = len(wds) - 1 + 1
    print(f"  测试月份 {PERIOD};节假日 {ymd(H)};调休上班 {ymd(TIAO)}")

    U1, U1N, T1 = new_user("a", token=True)
    U2, U2N, T2 = new_user("b", token=True)
    U3, U3N, _ = new_user("c")
    U4, U4N, T4 = new_user("d", token=True)
    U5, U5N, T5 = new_user("e", token=True)
    EMP1, EMP3 = f"AT{RUN}A", f"AT{RUN}C"
    JOIN3 = ymd(date(y, m, 15))
    for u, e, j in [(U1, EMP1, "2026-01-01"), (U2, f"AT{RUN}B", "2026-01-01"), (U3, EMP3, JOIN3)]:
        check(f"建工资档案 {e}", profile(u, e, j)[0] < 400)

    # 考勤组:G1 点名 U1-U3 + 部门 ENG(含下级);G2 部门 ENG-ABJ(最近的组优先)
    st, g1 = group("1", userIds=[U1, U2, U3], deptIds=[ENG])
    check("建考勤组 G1(点名 + 部门)", st < 400, g1)
    G1 = g1["data"]["id"] if st < 400 else None
    st, g2 = group("2", deptIds=[ENG_ABJ], workStart="08:30", workEnd="17:30")
    check("建考勤组 G2(下级部门)", st < 400, g2)
    st, g4 = group("4", userIds=[U4], requireLocation=True, lat=9.0765, lng=7.3986, radiusM=300)
    check("建考勤组 G4(要求定位)", st < 400, g4)
    st, g5 = group("5", userIds=[U5], allowWeb=False)
    check("建考勤组 G5(不允许网页打卡)", st < 400, g5)
    sj = uid_of("sunjiu")
    st, g6 = group("6", userIds=[sj])
    check("建考勤组 G6(sunjiu 网页打卡、不要求定位)", st < 400, g6)

    check("建节假日(所有公司)", holiday(ymd(H), "holiday", "测试节日")[0] < 400)
    check("建调休上班日(本公司)", holiday(ymd(TIAO), "workday", "测试调休", COMPANY)[0] < 400)

    # ---------------- ① 校验与权限 ----------------
    print("① 考勤组与节假日校验")
    rejected("上班时间格式错误被拒", group("x1", workStart="9:00"), "")
    rejected("下班不晚于上班被拒", group("x2", workStart="18:00", workEnd="09:00"), "晚于")
    rejected("要求定位但没有坐标被拒", group("x3", requireLocation=True), "经纬度")
    rejected("同一人员被点名在两个启用的组里被拒", group("x4", userIds=[U1]), "一人只能属于一个")
    rejected("工作日为空被拒", group("x5", workDays=[]), "")
    rejected("节假日同公司同日期重复被拒", holiday(ymd(TIAO), "holiday", "重复", COMPANY), "")
    rejected("员工不能建考勤组", md("attendance-group", {"code": f"AT{RUN}no", "nameZh": "x"}, "zhangsan"), "", 403)
    st, _ = call("PUT", f"/masterdata/admin/attendance-group/{G1}", T[HR], {"workEnd": "08:00"})
    check("局部修改合并原值:下班改到上班之前被拒", st == 400, st)
    st, _ = call("PUT", f"/masterdata/admin/attendance-group/{G1}", T[HR], {"userIds": [U1, U2, U3]})
    check("局部修改:人员列表不与自己冲突", st == 200, st)
    st, _ = call("PUT", f"/masterdata/admin/attendance-group/{G1}", T[HR], {"nameZh": f"考勤组1改名{RUN}"})
    check("局部修改不动英文名", sql(f"select \"nameEn\" from \"AttendanceGroup\" where id = '{G1}'") == f"考勤组1{RUN}", sql(f"select \"nameEn\" from \"AttendanceGroup\" where id = '{G1}'"))

    # ---------------- ② 导入打卡 ----------------
    print("② 导入打卡")
    special = {  # U1 的特殊日(wds 下标 → 打卡)
        0: ["08:55:07", "18:05:10"], 1: ["09:20:11", "18:00:05"], 2: ["09:00:12", "17:30:20"], 3: [], 4: ["09:00:15"],
        5: ["13:30:10", "18:00:09"], 6: [], 7: ["11:30:10", "18:00:05"], 8: [], 10: [],
    }
    u2_special = {1: ["09:00:05"], 2: [], 3: [], 4: [], 8: [], 5: ["09:00:05", "18:00:07"]}
    work_days = [d for d in wds if d != H] + [TIAO]

    def lines_for(who, special_map, id_val):
        out = []
        for d in work_days:
            idx = wds.index(d) if d in wds else None
            ts = special_map.get(idx, ["09:00:08", "18:00:03"]) if idx is not None else ["09:00:08", "18:00:03"]
            out += [f"{id_val},测试,{ymd(d)} {t},0" for t in ts]
        return out

    csv_rows = ["AC-No.,Name,Time,State"] + lines_for(U1, special, EMP1) + lines_for(U2, u2_special, U2N)
    n_valid = len(csv_rows) - 1
    dup_line = csv_rows[1]
    csv_rows += [dup_line, f"ZZ{RUN},陌生人,{ymd(wds[0])} 09:00:00,0", f"{EMP1},坏时间,not-a-time,0"]
    r = ok(imp("punch.csv", ("\n".join(csv_rows) + "\n").encode()))
    check("CSV 导入条数 = 有效行数", r["imported"] == n_valid, r)
    check("文件内重复行记为重复", r["duplicates"] == 1, r)
    check("对不上的工号列入 unknown", r["unknown"] == [f"ZZ{RUN}"], r)
    check("无法识别的时间行单独计数", r.get("invalid") == 1, r)
    r2 = ok(imp("punch.csv", ("\n".join(csv_rows) + "\n").encode()))
    check("重复导入同一文件:全部算重复", r2["imported"] == 0 and r2["duplicates"] == n_valid + 1, r2)
    check("导入记录 source=device、同批次号", sql(f"select count(distinct \"importBatch\") || '|' || min(source) from \"AttendancePunch\" where \"userId\" = '{U1}' and \"importBatch\" is not null") == "1|device")

    # U3:xlsx、日期与时间两列、入职日之后才有打卡
    rows3 = [["No.", "Date", "Time"]] + [[EMP3, ymd(d), t] for d in work_days if ymd(d) >= JOIN3 for t in ("09:00:10", "18:00:20")]
    r3 = ok(imp("punch.xlsx", xlsx_bytes(rows3), ctype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
    check("xlsx(日期 + 时间两列)导入成功", r3["imported"] == len(rows3) - 1 and r3["unknown"] == [], r3)
    rejected("无法识别列的文件被拒", imp("bad.csv", b"a,b\n1,2\n"), "")
    rejected("不支持的文件类型被拒", imp("x.pdf", b"%PDF"), "")
    rejected("无办理权限不能导入", imp("punch.csv", b"x", "zhangsan"), "", 403)

    # ---------------- ③ 每日判定 ----------------
    print("③ 请假 / 出差 / 每日判定")
    fmt = lambda d, hm: f"{ymd(d)}T{hm}:00+01:00"
    flow("leave_request", T1, {"leaveType": "personal", "startDate": fmt(wds[5], "09:00"), "endDate": fmt(wds[5], "12:00"), "leaveDays": 0.5, "reason": "半天事假", "currency": "NGN"})
    flow("leave_request", T1, {"leaveType": "annual", "startDate": fmt(wds[10], "09:00"), "endDate": fmt(wds[10], "18:00"), "leaveDays": 1, "reason": "年假", "currency": "NGN"})
    flow("business_trip", T1, {"fromPlace": "Abuja", "toPlace": "Lagos", "startDate": fmt(wds[6], "09:00"), "endDate": fmt(wds[6], "18:00"), "purpose": "出差测试", "currency": "NGN", "totalAmount": 1000})
    flow("leave_request", T2, {"leaveType": "personal", "startDate": fmt(wds[4], "09:00"), "endDate": fmt(wds[4], "18:00"), "leaveDays": 1, "reason": "整天事假", "currency": "NGN"})
    # 草稿 / 审批中的请假不计
    ok(doc("leave_request", T1, {"leaveType": "personal", "startDate": fmt(wds[11], "09:00"), "endDate": fmt(wds[11], "18:00"), "leaveDays": 1, "reason": "只存草稿", "currency": "NGN"}))

    d1 = daily(U1)
    st = lambda i: d1[ymd(wds[i])]
    check("正常:08:55 / 18:05", st(0)["status"] == "normal" and st(0)["firstIn"] == "08:55" and st(0)["lastOut"] == "18:05", st(0))
    check("迟到 20 分钟", st(1)["status"] == "late" and st(1)["lateMinutes"] == 20, st(1))
    check("早退 30 分钟", st(2)["status"] == "early" and st(2)["earlyMinutes"] == 30, st(2))
    check("无打卡 = 旷工 1 天", st(3)["status"] == "absent" and st(3)["absentDays"] == 1, st(3))
    check("只有一次打卡 = 缺卡(不旷工)", st(4)["status"] == "missing" and st(4)["missing"] == 1 and st(4)["absentDays"] == 0, st(4))
    check("半天事假 + 下午打卡:不判迟到,不带薪 0.5 天", st(5)["status"] == "half" and st(5)["unpaidLeaveDays"] == 0.5 and st(5)["lateMinutes"] == 0 and st(5)["absentDays"] == 0, st(5))
    check("出差整天:出差 1 天、不旷工", st(6)["status"] == "trip" and st(6)["tripDays"] == 1 and st(6)["absentDays"] == 0, st(6))
    check("迟到 150 分钟超过阈值:折旷工半天", st(7)["status"] == "halfAbsent" and st(7)["absentDays"] == 0.5 and st(7)["lateMinutes"] == 0, st(7))
    check("节假日休息(不判旷工)", st(8)["kind"] == "holiday" and st(8)["status"] == "holiday" and st(8)["absentDays"] == 0, st(8))
    check("带薪年假整天", st(10)["status"] == "leave" and st(10)["paidLeaveDays"] == 1, st(10))
    check("只存草稿的请假不计,按旷工", d1[ymd(wds[11])]["status"] in ("normal", "absent") and d1[ymd(wds[11])]["paidLeaveDays"] == 0, d1[ymd(wds[11])])
    check("调休上班的周六按工作日判定", d1[ymd(TIAO)]["kind"] == "work" and d1[ymd(TIAO)]["status"] == "normal", d1[ymd(TIAO)])
    check("普通周六休息", d1[ymd(REST)]["kind"] == "rest" and d1[ymd(REST)]["status"] == "rest", d1[ymd(REST)])
    # 草稿那天(wds[11])没有特殊打卡 → CSV 里是正常打卡
    r1 = row_of(U1)
    check("U1 月汇总:应出勤 / 实出勤", r1["shouldDays"] == should_all and near(r1["actualDays"], should_all - 3), r1)
    check("U1 月汇总:迟到 1 次 20 分、早退 1 次 30 分、缺卡 1", r1["lateCount"] == 1 and r1["lateMinutes"] == 20 and r1["earlyCount"] == 1 and r1["earlyMinutes"] == 30 and r1["missingCount"] == 1, r1)
    check("U1 月汇总:旷工 1.5、带薪假 1、不带薪假 0.5、出差 1", near(r1["absentDays"], 1.5) and near(r1["paidLeaveDays"], 1) and near(r1["unpaidLeaveDays"], 0.5) and near(r1["tripDays"], 1), r1)
    r3row = row_of(U3)
    expect3 = len([d for d in work_days if ymd(d) >= JOIN3])
    check("入职前不计:应出勤只算入职日起", r3row["shouldDays"] == expect3 and r3row["absentDays"] == 0, r3row)
    d3 = daily(U3)
    check("入职前的日子 kind = na", d3[ymd(wds[0])]["kind"] == "na" and d3[ymd(wds[0])]["status"] == "na", d3[ymd(wds[0])])
    # 考勤组归属:部门含下级,最近的组优先
    chenba = uid_of("chenba")
    my_chenba = ok(call("GET", f"/attendance/my?period={PERIOD}", ok(call("POST", "/auth/login", body={"username": "chenba", "password": PWD}))["token"]))
    check("下级部门(ENG-ABJ)的人归最近的考勤组 G2", my_chenba["group"] and my_chenba["group"]["code"] == f"AT{RUN}2", my_chenba.get("group"))
    my_zs = ok(call("GET", f"/attendance/my?period={PERIOD}", T["zhangsan"]))
    check("ENG 部门的人归 G1(部门含下级)", my_zs["group"] and my_zs["group"]["code"] == f"AT{RUN}1", my_zs.get("group"))
    check("U1 被点名,不受部门影响", row_of(U1)["groupNameZh"].startswith("考勤组1"), row_of(U1))

    # ---------------- ④ 补卡与加班 ----------------
    print("④ 补卡 / 加班申请")
    u2m = row_of(U2)
    check("补卡前 U2 缺卡 1 次", u2m["missingCount"] == 1 and near(u2m["absentDays"], 2), u2m)
    bk = {"punchDate": ymd(wds[1]), "punchTime": "18:00", "direction": "out", "reason": "忘记下班打卡", "currency": "NGN"}
    rejected("补卡时间格式错误被拒", doc("attendance_correction", T2, {**bk, "punchTime": "25:00"}), "")
    rejected("补卡日期晚于今天被拒", submit_doc("attendance_correction", T2, {**bk, "punchDate": ymd(date.today() + timedelta(days=3))}), "晚于今天")
    BK1 = flow("attendance_correction", T2, bk)
    check("补卡审批后写入 correction 打卡", sql(f"select count(*) from \"AttendancePunch\" where \"userId\" = '{U2}' and source = 'correction' and \"correctionId\" = '{BK1}'") == "1")
    BK2 = flow("attendance_correction", T2, bk)
    check("同一时刻已有打卡:不重复写", sql(f"select count(*) from \"AttendancePunch\" where \"userId\" = '{U2}' and source = 'correction'") == "1")
    u2m = row_of(U2)
    check("补卡后 U2 缺卡清零", u2m["missingCount"] == 0, u2m)
    check("补卡当天按补卡后的上下班时间判定为正常", daily(U2)[ymd(wds[1])]["status"] == "normal", daily(U2)[ymd(wds[1])])

    ot = lambda d, s, e, h, comp="pay": {"otDate": ymd(d), "startAt": fmt(d, s), "endAt": fmt(d, e), "hours": h, "compensation": comp, "reason": "赶工", "currency": "NGN"}
    rejected("加班小时超过实际时长被拒", submit_doc("overtime_request", T2, ot(wds[5], "18:00", "20:00", 2.5)), "不能超过")
    rejected("加班小时不是 0.5 的倍数被拒", doc("overtime_request", T2, ot(wds[5], "18:00", "20:00", 1.3)), "")
    rejected("加班结束不晚于开始被拒", submit_doc("overtime_request", T2, ot(wds[5], "20:00", "18:00", 1)), "晚于")
    rejected("加班日期与开始时间不一致被拒", submit_doc("overtime_request", T2, {**ot(wds[5], "18:00", "20:00", 2), "otDate": ymd(wds[6])}), "一致")
    J = {}
    for k, args in {"wd": (wds[5], "18:00", "20:00", 2), "rd": (REST, "09:00", "13:00", 4), "hd": (H, "09:00", "12:00", 3), "off": (wds[5], "20:00", "23:00", 3, "timeoff"), "tiao": (TIAO, "09:00", "10:00", 1, "timeoff")}.items():
        J[k] = flow("overtime_request", T2, ot(*args))
    ot_type = lambda k: ok(call("GET", f"/biz/overtime_request/{J[k]}", T2))["otType"]
    check("加班日期类型:工作日 / 休息日 / 节假日", (ot_type("wd"), ot_type("rd"), ot_type("hd")) == ("weekday", "restday", "holiday"), [ot_type(k) for k in J])
    check("调休上班的周六按工作日加班", ot_type("tiao") == "weekday")
    u2m = row_of(U2)
    check("月汇总只计付加班费的加班小时(调休不计)", near(u2m["otWeekday"], 2) and near(u2m["otRestday"], 4) and near(u2m["otHoliday"], 3), u2m)

    # ---------------- ⑤ 网页打卡 ----------------
    print("⑤ 网页打卡")
    rejected("要求定位但没带坐标被拒", call("POST", "/attendance/punch", T4, {}), "定位")
    rejected("超出打卡点范围被拒", call("POST", "/attendance/punch", T4, {"lat": 9.1, "lng": 7.4}), "超出范围")
    rejected("只给纬度被拒", call("POST", "/attendance/punch", T4, {"lat": 9.0765}), "")
    p1 = ok(call("POST", "/attendance/punch", T4, {"lat": 9.0766, "lng": 7.3987}))
    check("范围内打卡成功,来源 mobile", not p1["duplicate"] and p1["source"] == "mobile", p1)
    p2 = ok(call("POST", "/attendance/punch", T4, {"lat": 9.0766, "lng": 7.3987}))
    check("1 分钟内重复打卡不另记", p2["duplicate"] and p2["id"] == p1["id"] and sql(f"select count(*) from \"AttendancePunch\" where \"userId\" = '{U4}'") == "1", p2)
    mine = ok(call("GET", f"/attendance/my?period={date.today().strftime('%Y-%m')}", T4))
    check("我的考勤:今天的打卡、所属考勤组、定位要求", len(mine["punches"]) == 1 and mine["group"]["requireLocation"] and mine["group"]["radiusM"] == 300, mine["group"])
    today = next((d for d in mine["days"] if d["date"] == mine["today"]), None)
    check("今天不判定(状态 na),已过去的日子才判", today and today["status"] == "na" and today["absentDays"] == 0, today)
    rejected("不允许网页打卡的考勤组被拒", call("POST", "/attendance/punch", T5, {}), "不允许")
    pj = ok(call("POST", "/attendance/punch", T["sunjiu"], {}))
    check("不要求定位:无坐标来源 web", pj["source"] == "web", pj)
    rejected("没有考勤组的人打卡被拒", call("POST", "/attendance/punch", T["zhengshiyi"], {}), "不在任何考勤组")
    rejected("没有打卡权限 403", call("POST", "/attendance/punch", T["auditor"], {}), "", 403)

    # ---------------- ⑥ 结账 / 反结账 ----------------
    print("⑥ 结账 / 反结账")
    cur = date.today().strftime("%Y-%m")
    rejected("期间未结束不能结账", call("POST", "/attendance/close", T[HR], {"period": cur}), "还没结束")
    rejected("没有办理权限不能结账", call("POST", "/attendance/close", T["zhangsan"], {"period": PERIOD}), "", 403)
    rejected("没有报表权限看不了月度汇总", call("GET", f"/attendance/monthly?period={PERIOD}", T1), "", 403)
    rejected("期间格式错误被拒", call("GET", "/attendance/monthly?period=2026-13", T[HR]), "")
    # 结账前:工资草稿不带考勤
    dr0 = ok(call("GET", f"/payroll/draft?period={PERIOD}&currency=NGN", T[HR]))
    check("未结账:草稿 attendanceClosed = false 且不带出缺勤 / 加班", dr0["attendanceClosed"] is False and all(l["unpaidDays"] == 0 and l["otWeekday"] == 0 for l in dr0["lines"]), dr0["attendanceClosed"])
    live = monthly()
    check("未结账:月度汇总实时算", live["closed"] is False and row_of(U1, live) is not None)
    ok(call("POST", "/attendance/close", T[HR], {"period": PERIOD}))
    snap = monthly()
    check("结账后返回快照,数值与结账前一致", snap["closed"] and snap["closedAt"] and near(row_of(U1, snap)["absentDays"], 1.5) and near(row_of(U2, snap)["otRestday"], 4), snap["closed"])
    check("结账写入快照与期间记录", sql(f"select count(*) from \"AttendancePeriod\" where period = '{PERIOD}'") == "1" and int(sql(f"select count(*) from \"AttendanceMonth\" where period = '{PERIOD}'")) >= 3)
    check("结账后每日明细来自快照", daily(U1)[ymd(wds[1])]["status"] == "late")
    rejected("重复结账被拒", call("POST", "/attendance/close", T[HR], {"period": PERIOD}), "已经结账")
    rejected("结账后提交补卡被拒", submit_doc("attendance_correction", T2, {**bk, "punchDate": ymd(wds[2]), "punchTime": "09:00", "direction": "in"}), "已结账")
    rejected("结账后提交加班被拒", submit_doc("overtime_request", T2, ot(wds[6], "18:00", "19:00", 1)), "已结账")
    ok(call("POST", "/attendance/reopen", T[HR], {"period": PERIOD}))
    check("反结账后快照清除、回到实时计算", monthly()["closed"] is False and sql(f"select count(*) from \"AttendanceMonth\" where period = '{PERIOD}'") == "0")
    rejected("未结账的期间不能反结账", call("POST", "/attendance/reopen", T[HR], {"period": PERIOD}), "尚未结账")
    ok(call("POST", "/attendance/close", T[HR], {"period": PERIOD}))
    check("审计:结账 / 反结账有记录", int(sql("select count(*) from \"AuditLog\" where action in ('attendance.close', 'attendance.reopen') and target like '%" + PERIOD + "'")) >= 3)

    # ---------------- ⑦ 接工资 ----------------
    print("⑦ 接工资")
    dr = ok(call("GET", f"/payroll/draft?period={PERIOD}&currency=NGN", T[HR]))
    check("结账后草稿 attendanceClosed = true", dr["attendanceClosed"] is True)
    dl = {l["userId"]: l for l in dr["lines"]}
    check("草稿带出 U1:应出勤、不带薪天数 = 旷工 + 事假、加班 0", dl[U1]["shouldDays"] == should_all and near(dl[U1]["unpaidDays"], 2.0) and dl[U1]["otWeekday"] == 0, dl.get(U1))
    check("草稿带出 U2:不带薪 = 旷工 2 + 事假 1、三类加班小时", near(dl[U2]["unpaidDays"], 3.0) and near(dl[U2]["otWeekday"], 2) and near(dl[U2]["otRestday"], 4) and near(dl[U2]["otHoliday"], 3), dl.get(U2))
    dr["lines"] = [dl[U1], dl[U2]]
    pid = ok(call("POST", "/biz/payroll", T[HR], dr))["id"]
    pay = ok(call("GET", f"/biz/payroll/{pid}", T[HR]))
    L = {l["userId"]: l for l in pay["lines"]}
    fixed = 500000.0
    abs2, abs1 = round(fixed / should_all * 3, 2), round(fixed / should_all * 2, 2)
    otp2 = round(300000 / should_all / 8 * (2 * 1.5 + 4 * 2 + 3 * 3), 2)
    check("U1 缺勤扣款 = 日薪 × 不带薪天数", near(L[U1]["absenceDeduction"], abs1), (L[U1]["absenceDeduction"], abs1))
    check("U2 缺勤扣款 = 日薪 × 3", near(L[U2]["absenceDeduction"], abs2), (L[U2]["absenceDeduction"], abs2))
    check("U2 加班费 = 基本 ÷ 计薪天数 ÷ 8 × Σ(小时 × 倍率)", near(L[U2]["overtimePay"], otp2, 0.02), (L[U2]["overtimePay"], otp2))
    check("U1 无加班费", near(L[U1]["overtimePay"], 0))
    check("U2 应发 = 固定工资 − 缺勤扣款 + 加班费", near(L[U2]["grossPay"], fixed - abs2 + otp2, 0.02), (L[U2]["grossPay"], fixed - abs2 + otp2))
    ratio = (fixed - abs2) / fixed
    check("U2 养老金按缺勤后的比例减少", near(L[U2]["pensionEE"], 500000 * ratio * 0.08, 0.02), (L[U2]["pensionEE"], 500000 * ratio * 0.08))
    check("U2 实发 = 应发 − 养老金 − NHF − 个税 − 其他扣款", near(L[U2]["netPay"], float(L[U2]["grossPay"]) - float(L[U2]["pensionEE"]) - float(L[U2]["nhf"]) - float(L[U2]["paye"]) - float(L[U2]["otherDeduction"])), L[U2])
    tampered = dict(pay)
    tampered["lines"] = [{**l, "absenceDeduction": 1, "overtimePay": 999999} for l in pay["lines"]]
    st, _ = call("PUT", f"/biz/payroll/{pid}", T[HR], tampered)
    L2 = {l["userId"]: l for l in ok(call("GET", f"/biz/payroll/{pid}", T[HR]))["lines"]}
    check("前端篡改缺勤扣款 / 加班费无效", st < 400 and near(L2[U2]["overtimePay"], otp2, 0.02) and near(L2[U2]["absenceDeduction"], abs2), (st, L2[U2]["overtimePay"]))
    ok(call("POST", f"/biz/payroll/{pid}/submit", T[HR], {}))
    for u in ["wangwu", "zhoushi"]:
        st, d = call("GET", f"/biz/payroll/{pid}", T[u])
        task = d["data"]["actions"]["approveTaskId"] if st == 200 else None
        if task:
            ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
    pay = ok(call("GET", f"/biz/payroll/{pid}", T[HR]))
    check("工资表审批通过", pay["status"] == "approved", pay["status"])
    vl = []
    for _ in range(20):
        items = [v for v in ok(call("GET", f"/finance/vouchers?sourceType=payroll&keyword={pay['docNo']}&pageSize=50", T["wangwu"]))["items"] if v["status"] != "void"]
        if items:
            for v in items:
                cleanup["vouchers"].append(v["id"])
            vl = [l for v in items for l in ok(call("GET", f"/finance/vouchers/{v['id']}", T["wangwu"]))["lines"]]
            break
        time.sleep(0.5)
    check("审批后生成凭证", len(vl) > 0)
    tdr, tcr = sum(float(l["debit"]) for l in vl), sum(float(l["credit"]) for l in vl)
    check("凭证借贷平衡", near(tdr, tcr, 0.001), (tdr, tcr))
    gross_sum = sum(float(l["grossPay"]) for l in pay["lines"])
    dr_exp = sum(float(l["debit"]) for l in vl if l["accountCode"] in ("6602.11", "5401.05"))
    rate = float(pay["rate"])
    check("借方费用 = (应发 + 雇主养老金 + NSITF) × 汇率(应发含加班费、扣缺勤)", near(dr_exp, (gross_sum + sum(float(l["pensionER"]) + float(l["nsitf"]) for l in pay["lines"])) * rate, 0.1), dr_exp)
    rejected("该期间已有审批通过的工资表:不能反结账", call("POST", "/attendance/reopen", T[HR], {"period": PERIOD}), "不能反结账")
    check("反结账被拒后快照仍在", monthly()["closed"] is True)

    # ---------------- 权限 ----------------
    print("权限")
    rejected("普通员工看不了月度汇总", call("GET", f"/attendance/monthly?period={PERIOD}", T2), "", 403)
    rejected("普通员工看不了他人每日明细", call("GET", f"/attendance/daily?period={PERIOD}&userId={U1}", T2), "", 403)
    rejected("普通员工不能反结账", call("POST", "/attendance/reopen", T2, {"period": PERIOD}), "", 403)
    rejected("审计员不能看补卡列表", call("GET", "/biz/attendance_correction", T["auditor"]), "", 403)
    check("普通员工能看自己的补卡单", ok(call("GET", f"/biz/attendance_correction/{BK1}", T2))["docNo"].startswith("BK"))
    check("人事能看全部补卡单", ok(call("GET", f"/biz/attendance_correction/{BK1}", T[HR]))["docNo"].startswith("BK"))
finally:
    for vid in cleanup["vouchers"]:
        call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])
    for gid in cleanup["groups"]:
        call("PUT", f"/masterdata/admin/attendance-group/{gid}/active", T[HR], {"active": False})
    for hid in cleanup["holidays"]:
        call("DELETE", f"/masterdata/admin/attendance-holiday/{hid}", T[HR])
    for pid_, body in cleanup["profiles"]:
        call("PUT", f"/payroll/profiles/{pid_}", T[HR], {k: v for k, v in body.items() if k != "userId"} | {"isActive": False})
    for uid in cleanup["users"]:
        call("PUT", f"/iam/users/{uid}/active", T["sysadmin"], {"isActive": False, "password": PWD})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
