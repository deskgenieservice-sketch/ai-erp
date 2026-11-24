#!/usr/bin/env python3
"""财务协同端到端测试(只用标准库)

用法:python3 scripts/finance-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。测试会临时修改财务设置(对接方式、关账期间),结束时还原。
覆盖:借款 → 差旅报销核销借款;凭证自动生成与分录;独立核算项目单独帐套、一张报销按帐套拆凭证;
      审核校验;Webhook 推送(成功 / 失败重推 / 外部编码与上级帐套号);关账期间顺延;
      科目余额表(含下级帐套归集)平衡;编码规则与主数据自动编码;项目全景;权限;
      凭证红冲(红字取负、不可重复冲销、推送、抵消、红冲后重新生成蓝字、作废红字恢复原凭证);
      期末调汇(按科目 + 币种 + 辅助核算重估、汇兑损益、调后余额与期末汇率一致、不重复调汇);
      金蝶 / 用友 / SAP 连接器(本地模拟各家接口:登录 / 令牌 / 报文格式 / 返回凭证号 / 错误处理)。
      连接器用例需要服务端设置环境变量 KINGDEE_PASSWORD=kd-test YONYOU_APP_SECRET=yy-test SAP_PASSWORD=sap-test,未设置时跳过。
"""
import base64
import json
import re
import sys
import threading
import urllib.error
import urllib.request
from datetime import date
from http.server import BaseHTTPRequestHandler, HTTPServer

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
TODAY = date.today().isoformat()
PERIOD = TODAY[:7]


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return (r.status, r.read()) if raw else (r.status, json.load(r))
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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "sysadmin"]}
APPROVERS = ["lisi", "wangwu", "qianqi", "zhoushi"]


def approve_all(doc_type, doc_id, path_prefix="/biz"):
    for _ in range(6):
        moved = False
        for u in APPROVERS:
            status, res = call("GET", f"{path_prefix}/{doc_type}/{doc_id}" if path_prefix == "/biz" else f"/expense/claims/{doc_id}", T[u])
            if status != 200:
                continue
            task = res["data"]["actions"]["approveTaskId"]
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    doc_id = ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]
    return doc_id


def new_trip(user="zhangsan", frm="阿布贾", to="拉各斯", start="2026-11-10 09:00", end="2026-11-12 18:00", amount=10000, parent=None, approve=True):
    """建一张出差申请(parent = 原申请 id 时为补充申请)并审批通过(差旅报销必须关联已审批的出差申请;返回销差节点留给申请人,不影响「已审批」)"""
    trip = create("business_trip", user, {"currency": "CNY", "totalAmount": amount, "fromPlace": frm, "toPlace": to,
                                          "startDate": start, "endDate": end, "vehicle": "plane", "purpose": f"{to}出差",
                                          **({"isSupplement": True, "parentTripId": parent} if parent else {})})
    ok(call("POST", f"/biz/business_trip/{trip}/submit", T[user], {}))
    if approve:
        approve_trip(trip, user)
    return trip


def approve_trip(trip, user="zhangsan"):
    # 只批到「已审批」为止:之后的返回销差是经办节点(要填实际返回日期),发起人也可能在 APPROVERS 里
    for _ in range(6):
        if ok(call("GET", f"/biz/business_trip/{trip}", T[user]))["status"] == "approved":
            break
        for u in APPROVERS:
            task = ok(call("GET", f"/biz/business_trip/{trip}", T[u]))["actions"]["approveTaskId"] if call("GET", f"/biz/business_trip/{trip}", T[u])[0] == 200 else None
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                break


def vouchers_of(source_no):
    return ok(call("GET", f"/finance/vouchers?keyword={source_no}&pageSize=50", T["wangwu"]))["items"]


def voucher(vid):
    return ok(call("GET", f"/finance/vouchers/{vid}", T["wangwu"]))


def lines_by_account(v):
    out = {}
    for l in v["lines"]:
        out.setdefault(l["accountCode"], [0.0, 0.0])
        out[l["accountCode"]][0] += float(l["debit"])
        out[l["accountCode"]][1] += float(l["credit"])
    return out


# ---------------- Webhook 模拟财务系统 ----------------
received = []


class FakeFinance(BaseHTTPRequestHandler):
    fail_next = False

    def do_POST(self):  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        received.append({"sig": self.headers.get("X-Erp-Signature"), "body": body})
        if FakeFinance.fail_next:
            FakeFinance.fail_next = False
            self.send_response(500)
            self.end_headers()
            self.wfile.write(b'{"error":"ledger locked"}')
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"externalId": f"KD-{len(received)}"}).encode())

    def log_message(self, *_):
        pass


class VendorMock(BaseHTTPRequestHandler):
    """模拟金蝶云星空 / 用友 U8+ OpenAPI / SAP S4 凭证接口"""
    calls = []
    sap_fail = False

    def _send(self, code, body, ctype="application/json", headers=()):
        data = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):  # noqa: N802
        VendorMock.calls.append(("GET", self.path, None, dict(self.headers)))
        if self.path.startswith("/yy/system/token"):
            ok_ = "app_secret=yy-test" in self.path
            return self._send(200, {"errcode": "0", "token": {"id": "TK1", "expiresIn": 7200}} if ok_ else {"errcode": "40001", "errmsg": "bad secret"})
        if self.path.startswith("/yy/system/tradeid"):
            return self._send(200, {"errcode": "0", "trade": {"id": "TR1"}})
        return self._send(404, {})

    def do_POST(self):  # noqa: N802
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        VendorMock.calls.append(("POST", self.path, body, dict(self.headers)))
        if self.path.endswith("AuthService.ValidateUser.common.kdsvc"):
            ok_ = json.loads(body).get("password") == "kd-test"
            return self._send(200, {"LoginResultType": 1 if ok_ else 0, "Message": "" if ok_ else "密码错误"}, headers=[("Set-Cookie", "kdservice-sessionid=S1; Path=/")])
        if self.path.endswith("DynamicFormService.Save.common.kdsvc"):
            if "kdservice-sessionid=S1" not in self.headers.get("Cookie", ""):
                return self._send(200, {"Result": {"ResponseStatus": {"IsSuccess": False, "Errors": [{"Message": "会话失效"}]}}})
            return self._send(200, {"Result": {"ResponseStatus": {"IsSuccess": True, "Errors": []}, "Id": 100231, "Number": "记-KD-0231"}})
        if self.path.startswith("/yy/api/voucher/add"):
            return self._send(200, {"errcode": "0", "errmsg": "", "id": "77", "voucher_no": "记-0077"})
        if self.path.startswith("/sap/journal"):
            if self.headers.get("Authorization") != "Basic " + base64.b64encode(b"COMM_USER:sap-test").decode():
                return self._send(401, "unauthorized", "text/plain")
            if VendorMock.sap_fail:
                return self._send(200, "<Log><MaximumSeverityCode>3</MaximumSeverityCode><Item><Note>Account 1002 requires profit center</Note></Item></Log>", "text/xml")
            return self._send(200, "<JournalEntryCreateConfirmation><AccountingDocument>100000123</AccountingDocument><CompanyCode>HQ</CompanyCode>"
                                   "<FiscalYear>2026</FiscalYear></JournalEntryCreateConfirmation><Log><MaximumSeverityCode>1</MaximumSeverityCode></Log>", "text/xml")
        return self._send(404, {})

    def log_message(self, *_):
        pass


vendor = HTTPServer(("127.0.0.1", 0), VendorMock)
threading.Thread(target=vendor.serve_forever, daemon=True).start()
VENDOR = f"http://127.0.0.1:{vendor.server_address[1]}"

server = HTTPServer(("127.0.0.1", 0), FakeFinance)
threading.Thread(target=server.serve_forever, daemon=True).start()
WEBHOOK = f"http://127.0.0.1:{server.server_address[1]}/voucher"

orig_settings = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]
books = ok(call("GET", "/finance/books", T["wangwu"]))
hq = next(b for b in books if b["code"] == "HQ")  # 工程公司帐套(多公司后有多个默认帐套)

fx_ids = []
try:
    print("① 借款 → 差旅报销核销借款")
    loan_id = create("loan_bill", "zhangsan", {"currency": "CNY", "totalAmount": 5000, "purpose": "拉各斯出差备用金"})
    ok(call("POST", f"/biz/loan_bill/{loan_id}/submit", T["zhangsan"], {}))
    approve_all("loan_bill", loan_id)
    loan = ok(call("GET", f"/biz/loan_bill/{loan_id}", T["zhangsan"]))
    check("借款审批完成", loan["status"] == "approved")
    v = vouchers_of(loan["docNo"])
    acc = lines_by_account(voucher(v[0]["id"])) if v else {}
    check("借款自动生成凭证:借 员工借款 / 贷 银行存款", acc.get("1221.01", [0])[0] == 5000 and acc.get("1002", [0, 0])[1] == 5000, acc)

    users = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["zhangsan"]))}
    line = lambda frm, to, d1, d2, tf, hf, days, rate: {"travelerId": users["zhangsan"], "departDate": d1, "arriveDate": d2, "fromPlace": frm, "toPlace": to, "vehicle": "plane", "transportFee": tf, "hotelFee": hf, "allowanceDays": days, "allowanceRate": rate, "otherFee": 0}
    tc_body = {"currency": "CNY", "tripReason": "拉各斯客户拜访", "tripType": "domestic", "businessTripId": new_trip(), "attachments": 4, "loanId": loan_id, "loanOffset": 9000,
               "lines": [line("阿布贾", "拉各斯", "2026-11-10", "2026-11-12", 1800, 1200, 3, 150), line("拉各斯", "阿布贾", "2026-11-12", "2026-11-12", 1700, 0, 0, 0)]}
    tc_id = create("travel_claim", "zhangsan", tc_body)
    tc = ok(call("GET", f"/biz/travel_claim/{tc_id}", T["zhangsan"]))
    check("差旅行合计 = 交通 + 住宿 + 补助(3 天 × 150)", float(tc["lines"][0]["amount"]) == 3450 and float(tc["lines"][0]["allowance"]) == 450, tc["lines"][0])
    status, res = call("POST", f"/biz/travel_claim/{tc_id}/submit", T["zhangsan"], {})
    check("核销金额超过借款余额被拒绝", status == 400, res.get("message"))
    tc.update({"loanOffset": 3000})
    ok(call("PUT", f"/biz/travel_claim/{tc_id}", T["zhangsan"], tc))
    tc = ok(call("GET", f"/biz/travel_claim/{tc_id}", T["zhangsan"]))
    check("实付 = 报销 5,150 − 核销 3,000", tc["payAmount"] == "2150", tc["payAmount"])
    ok(call("POST", f"/biz/travel_claim/{tc_id}/submit", T["zhangsan"], {}))
    approve_all("travel_claim", tc_id)
    check("借款单已核销回写 3,000", ok(call("GET", f"/biz/loan_bill/{loan_id}", T["zhangsan"]))["offsetAmount"] == "3000")
    acc = lines_by_account(voucher(vouchers_of(tc["docNo"])[0]["id"]))
    check("差旅凭证:借 差旅费 5,150 / 贷 员工借款 3,000 + 应付报销 2,150",
          acc.get("6602.01", [0])[0] == 5150 and acc.get("1221.01", [0, 0])[1] == 3000 and acc.get("2241.01", [0, 0])[1] == 2150, acc)

    print("①b 差旅报销的费用科目 = 会计科目")
    check("新建差旅单默认摊销行科目 = 科目设置的差旅费(6602.01)", (ok(call("GET", "/biz/travel_claim/defaults", T["zhangsan"])).get("allocations") or [{}])[0].get("accountCode") == "6602.01")
    one = {"currency": "CNY", "tripReason": "费用科目测试", "lines": [line("阿布贾", "卡诺", "2026-11-15", "2026-11-16", 800, 0, 0, 0)]}
    bad = create("travel_claim", "zhangsan", {**one, "allocations": [{"accountCode": "1002", "amount": 0}]})  # 草稿可暂存,提交时校验
    s, r = call("POST", f"/biz/travel_claim/{bad}/submit", T["zhangsan"], {})
    check("选非报销科目(银行存款)提交被拦截", s == 400 and "费用科目" in str(r.get("message")), r.get("message"))
    call("DELETE", f"/biz/travel_claim/{bad}", T["zhangsan"])
    tc2 = create("travel_claim", "zhangsan", {**one, "allocations": [{"accountCode": "6602.02", "amount": 0}], "tripType": "domestic", "businessTripId": new_trip(to="卡诺")})
    ok(call("POST", f"/biz/travel_claim/{tc2}/submit", T["zhangsan"], {}))
    approve_all("travel_claim", tc2)
    acc = lines_by_account(voucher(vouchers_of(ok(call("GET", f"/biz/travel_claim/{tc2}", T["zhangsan"]))["docNo"])[0]["id"]))
    check("凭证借方取单据上选的科目(6602.02 交通费 800)", acc.get("6602.02", [0])[0] == 800 and "6602.01" not in acc, acc)

    print("①c 差旅报销的出差依据")
    trip = new_trip(to="卡杜纳", start="2026-11-20 09:00", end="2026-11-21 12:00")
    check("出差申请审批通过", ok(call("GET", f"/biz/business_trip/{trip}", T["zhangsan"]))["status"] == "approved")
    nolink = create("travel_claim", "zhangsan", {**one, "tripType": "domestic"})
    s, r = call("POST", f"/biz/travel_claim/{nolink}/submit", T["zhangsan"], {})
    check("境内差旅不关联出差申请 → 提交被拦截", s == 400 and "出差申请" in str(r.get("message")), r.get("message"))
    others = new_trip(user="lisi", to="伊巴丹")
    d = ok(call("GET", f"/biz/travel_claim/{nolink}", T["zhangsan"]))
    d.update({"businessTripId": others})
    ok(call("PUT", f"/biz/travel_claim/{nolink}", T["zhangsan"], d))
    s, r = call("POST", f"/biz/travel_claim/{nolink}/submit", T["zhangsan"], {})
    check("关联别人的出差申请 → 提交被拦截", s == 400 and "本人" in str(r.get("message")), r.get("message"))
    call("DELETE", f"/biz/travel_claim/{nolink}", T["zhangsan"])
    pushed = ok(call("POST", f"/biz/business_trip/{trip}/push/travel_claim", T["zhangsan"]))
    ln = (pushed.get("lines") or [{}])[0]
    check("出差申请下推报销:带出关联、类型与行程", pushed.get("businessTripId") == trip and pushed.get("tripType") == "domestic"
          and ln.get("toPlace") == "卡杜纳" and ln.get("departDate") == "2026-11-20" and ln.get("arriveDate") == "2026-11-21", {k: pushed.get(k) for k in ("businessTripId", "tripType")} | {"line": ln})
    check("下推带出补助天数 = 出差天数(1.5)", float(ln.get("allowanceDays") or 0) == 1.5, ln.get("allowanceDays"))
    pushed["lines"][0].update({"transportFee": 600, "hotelFee": 0, "allowanceRate": 0, "otherFee": 0})
    first = ok(call("POST", "/biz/travel_claim", T["zhangsan"], {k: v for k, v in pushed.items() if k != "_source"}))["id"]
    ok(call("POST", f"/biz/travel_claim/{first}/submit", T["zhangsan"], {}))
    dup = create("travel_claim", "zhangsan", {**one, "tripType": "domestic", "businessTripId": trip})
    s, r = call("POST", f"/biz/travel_claim/{dup}/submit", T["zhangsan"], {})
    check("同一次出差重复报销 → 提交被拦截(一事一报)", s == 400 and "只能报销一次" in str(r.get("message")), r.get("message"))
    call("DELETE", f"/biz/travel_claim/{dup}", T["zhangsan"])
    over = create("travel_claim", "zhangsan", {**one, "tripType": "overseas"})
    s, r = call("POST", f"/biz/travel_claim/{over}/submit", T["zhangsan"], {})
    check("境外差旅不关联出国(境)审批 → 提交被拦截", s == 400 and "出国" in str(r.get("message")), r.get("message"))
    call("DELETE", f"/biz/travel_claim/{over}", T["zhangsan"])
    call("POST", f"/biz/travel_claim/{first}/withdraw", T["zhangsan"], {})

    print("①d 补充申请:预算合计、一事一报、报销后闭合")
    root = new_trip(to="哈科特港", amount=1000)
    # 明细 1,500 超过原申请 1,000
    body = {**one, "tripReason": "哈科特港出差", "tripType": "domestic", "businessTripId": root, "lines": [line("阿布贾", "哈科特港", "2026-11-25", "2026-11-26", 1500, 0, 0, 0)]}
    claim = create("travel_claim", "zhangsan", body)
    s, r = call("POST", f"/biz/travel_claim/{claim}/submit", T["zhangsan"], {})
    check("报销 1,500 超原申请预算 1,000 → 提交被拦截", s == 400 and "超过" in str(r.get("message")) and "补充申请" in str(r.get("message")), r.get("message"))
    sup = new_trip(to="哈科特港", amount=800, parent=root, approve=False)
    check("补充申请指向原申请", ok(call("GET", f"/biz/business_trip/{sup}", T["zhangsan"])).get("parentTripId") == root)
    s, r = call("POST", f"/biz/travel_claim/{claim}/submit", T["zhangsan"], {})
    check("补充申请未批 → 仍被拦截,并提示待批", s == 400 and "待批" in str(r.get("message")), r.get("message"))
    approve_trip(sup)
    sup2 = new_trip(to="哈科特港", amount=100, parent=sup)  # 选了补充申请 → 自动换成原申请
    check("补充的补充自动指向原申请", ok(call("GET", f"/biz/business_trip/{sup2}", T["zhangsan"])).get("parentTripId") == root)
    matter = ok(call("GET", f"/finance/trip-matter?kind=domestic&id={sup}", T["zhangsan"]))
    check("预算合计 = 原申请 + 已批补充(1,000 + 800 + 100)", matter["rootId"] == root and float(matter["budget"]) == 1900 and len(matter["trips"]) == 3, matter)
    ok(call("POST", f"/biz/travel_claim/{claim}/submit", T["zhangsan"], {}))
    check("补充申请批复后报销可提交", ok(call("GET", f"/biz/travel_claim/{claim}", T["zhangsan"]))["status"] == "approving")
    pushed = ok(call("POST", f"/biz/business_trip/{sup}/push/travel_claim", T["zhangsan"]))
    check("从补充申请下推报销 → 关联到原申请", pushed.get("businessTripId") == root, pushed.get("businessTripId"))
    approve_all("travel_claim", claim)
    check("报销审批通过", ok(call("GET", f"/biz/travel_claim/{claim}", T["zhangsan"]))["status"] == "approved")
    late = create("business_trip", "zhangsan", {"currency": "CNY", "totalAmount": 200, "fromPlace": "阿布贾", "toPlace": "哈科特港", "startDate": "2026-11-26 09:00",
                                                "endDate": "2026-11-26 18:00", "purpose": "补报", "isSupplement": True, "parentTripId": root})
    s, r = call("POST", f"/biz/business_trip/{late}/submit", T["zhangsan"], {})
    check("报销已审批(出差闭合)后不能再补充申请", s == 400 and "闭合" in str(r.get("message")), r.get("message"))
    call("DELETE", f"/biz/business_trip/{late}", T["zhangsan"])
    nop = create("business_trip", "zhangsan", {"currency": "CNY", "totalAmount": 100, "fromPlace": "a", "toPlace": "b", "startDate": "2026-11-27 09:00", "endDate": "2026-11-27 18:00", "purpose": "x", "isSupplement": True})
    s, r = call("POST", f"/biz/business_trip/{nop}/submit", T["zhangsan"], {})
    check("补充申请不选原申请 → 提交被拦截", s == 400 and "原申请" in str(r.get("message")), r.get("message"))
    d = ok(call("GET", f"/biz/business_trip/{nop}", T["zhangsan"]))
    d.update({"parentTripId": new_trip(user="lisi", to="乔斯")})
    ok(call("PUT", f"/biz/business_trip/{nop}", T["zhangsan"], d))
    s, r = call("POST", f"/biz/business_trip/{nop}/submit", T["zhangsan"], {})
    check("补充别人的出差申请 → 提交被拦截", s == 400 and "本人" in str(r.get("message")), r.get("message"))
    call("DELETE", f"/biz/business_trip/{nop}", T["zhangsan"])

    print("①e 费用摊销:按项目 / 科目归集,合计须等于报销合计,凭证按行记账")
    pjs = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/projects", T["zhangsan"]))}
    body = {**one, "tripReason": "摊销测试", "tripType": "domestic", "businessTripId": new_trip(to="埃努古"),
            "lines": [line("阿布贾", "埃努古", "2026-11-28", "2026-11-29", 1000, 0, 0, 0)],
            "allocations": [{"projectId": pjs["PJ20260003"], "accountCode": "6602.01", "amount": 600}, {"projectId": None, "accountCode": "6602.02", "amount": 300}]}
    ac = create("travel_claim", "zhangsan", body)
    s, r = call("POST", f"/biz/travel_claim/{ac}/submit", T["zhangsan"], {})
    check("摊销合计 900 ≠ 报销合计 1,000 → 提交被拦截", s == 400 and "不一致" in str(r.get("message")), r.get("message"))
    d = ok(call("GET", f"/biz/travel_claim/{ac}", T["zhangsan"]))
    d["allocations"][1]["amount"] = 400
    ok(call("PUT", f"/biz/travel_claim/{ac}", T["zhangsan"], d))
    d = ok(call("GET", f"/biz/travel_claim/{ac}", T["zhangsan"]))
    check("表头项目 / 科目取摊销第一行", d.get("projectId") == pjs["PJ20260003"] and d.get("accountCode") == "6602.01", {k: d.get(k) for k in ("projectId", "accountCode")})
    ok(call("POST", f"/biz/travel_claim/{ac}/submit", T["zhangsan"], {}))
    approve_all("travel_claim", ac)
    acc = {}
    for v in vouchers_of(d["docNo"]):
        for k, (dr, cr) in lines_by_account(voucher(v["id"])).items():
            acc.setdefault(k, [0.0, 0.0]); acc[k][0] += dr; acc[k][1] += cr
    check("凭证借方按摊销行:6602.01 600 + 6602.02 400,贷 应付报销 1,000", acc.get("6602.01", [0])[0] == 600 and acc.get("6602.02", [0])[0] == 400 and acc.get("2241.01", [0, 0])[1] == 1000, acc)

    print("② 独立核算项目:单独帐套,一张报销按帐套拆凭证")
    ps_id = create("project_setup", "zhangsan", {"currency": "USD", "totalAmount": 3_000_000, "projectKind": "engineering", "projectNameZh": "卡诺供水项目",
                                                 "projectNameEn": "Kano Water Supply Project", "clientId": ok(call("GET", "/masterdata/partners?kind=customer", T["zhangsan"]))[0]["id"],
                                                 "country": "Nigeria", "independentBook": True})
    ok(call("POST", f"/biz/project_setup/{ps_id}/submit", T["zhangsan"], {}))
    approve_all("project_setup", ps_id)
    ps = ok(call("GET", f"/biz/project_setup/{ps_id}", T["zhangsan"]))
    books = ok(call("GET", "/finance/books", T["wangwu"]))
    pbook = next((b for b in books if b["projectId"] == ps["projectId"]), None)
    check("立项生成 PJ 编码并开设项目帐套(挂在公司帐套下)", pbook is not None and pbook["code"] == ps["projectCode"] and pbook["parentId"] == hq["id"], pbook)

    subjects = {s["code"]: s["code"] for s in ok(call("GET", "/masterdata/expense-accounts", T["zhangsan"])) if s["isLeaf"]}
    projects = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/projects", T["zhangsan"]))}
    defaults = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))
    claim = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": defaults["deptId"], "claimantId": defaults["claimantId"], "attachmentCount": 2, "reason": "两个项目现场费用",
        "lines": [{"accountCode": subjects["5401.02"], "projectId": ps["projectId"], "currency": "CNY", "amount": 800},
                  {"accountCode": subjects["6602.02"], "projectId": projects["PJ20260002"], "currency": "CNY", "amount": 300}],
    }))
    ok(call("POST", f"/expense/claims/{claim['id']}/submit", T["zhangsan"], {}))
    approve_all("expense_claim", claim["id"], path_prefix="/expense")
    vs = vouchers_of(claim["docNo"])
    by_book = {x["book"]["code"]: x for x in vs}
    check("一张报销拆成 2 张凭证(项目帐套 + 公司帐套)", len(vs) == 2 and ps["projectCode"] in by_book and "HQ" in by_book, [x["voucherNo"] for x in vs])
    pv = voucher(by_book[ps["projectCode"]]["id"])
    check("项目帐套凭证借贷平衡且记合同履约成本", pv["totalDebit"] == pv["totalCredit"] == "800" and any(l["accountCode"].startswith("5401") for l in pv["lines"]), (pv["totalDebit"], pv["totalCredit"]))
    check("凭证号按帐套编号", pv["voucherNo"].startswith(f"记-{ps['projectCode']}-"), pv["voucherNo"])

    # 报销费用科目直接就是会计科目:下拉只列可报销的末级科目,凭证直接用所选科目,具体内容进摘要
    check("费用科目下拉只列可报销的会计科目", "6602.04" in subjects and "1002" not in subjects and "6602" not in subjects, sorted(subjects))
    bad = call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": defaults["deptId"], "claimantId": defaults["claimantId"], "attachmentCount": 1, "reason": "非报销科目",
        "lines": [{"accountCode": "1002", "currency": "CNY", "amount": 10}]})
    check("选不可报销的科目被拒绝", bad[0] == 400)
    ent = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": defaults["deptId"], "claimantId": defaults["claimantId"], "attachmentCount": 1, "reason": "客户来访",
        "lines": [{"accountCode": "6602.04", "currency": "CNY", "amount": 260, "description": "阿布贾工作午餐"}]}))
    ok(call("POST", f"/expense/claims/{ent['id']}/submit", T["zhangsan"], {}))
    approve_all("expense_claim", ent["id"], path_prefix="/expense")
    ev = voucher(vouchers_of(ent["docNo"])[0]["id"])
    dl = next(l for l in ev["lines"] if float(l["debit"]) > 0)
    check("凭证借方直接用报销所选科目,摘要带具体内容", dl["accountCode"] == "6602.04" and "阿布贾工作午餐" in dl["summary"], dl)

    print("②c 合同履约成本可直接报销:须挂项目,按所选明细记账(不再一律转其他直接费)")
    eng = next(p["id"] for p in ok(call("GET", "/masterdata/projects", T["zhangsan"])) if p["code"] == "PJ20260001")
    noproj = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": defaults["deptId"], "claimantId": defaults["claimantId"], "attachmentCount": 1, "reason": "工地材料零星采购",
        "lines": [{"accountCode": "5401.03", "currency": "CNY", "amount": 500, "description": "水泥"}]}))
    s_, r_ = call("POST", f"/expense/claims/{noproj['id']}/submit", T["zhangsan"], {})
    check("选合同履约成本-材料费不挂项目 → 提交被拦截", s_ == 400 and "须选择项目" in str(r_.get("message")), r_.get("message"))
    call("DELETE", f"/expense/claims/{noproj['id']}", T["zhangsan"])
    mat = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": defaults["deptId"], "claimantId": defaults["claimantId"], "attachmentCount": 1, "reason": "工地材料零星采购",
        "lines": [{"accountCode": "5401.03", "projectId": eng, "currency": "CNY", "amount": 500, "description": "水泥"}]}))
    ok(call("POST", f"/expense/claims/{mat['id']}/submit", T["zhangsan"], {}))
    approve_all("expense_claim", mat["id"], path_prefix="/expense")
    acc = {}
    for v in vouchers_of(mat["docNo"]):
        for k, (dr, cr) in lines_by_account(voucher(v["id"])).items():
            acc.setdefault(k, [0.0, 0.0]); acc[k][0] += dr; acc[k][1] += cr
    check("工程项目上选材料费:凭证借 5401.03(不转 5401.02)", acc.get("5401.03", [0])[0] == 500 and "5401.02" not in acc, acc)
    tc_np = create("travel_claim", "zhangsan", {"currency": "CNY", "tripReason": "人工费摊销测试", "tripType": "domestic", "businessTripId": new_trip(to="约拉"),
                                                "lines": [line("阿布贾", "约拉", "2026-11-30", "2026-11-30", 300, 0, 0, 0)],
                                                "allocations": [{"accountCode": "5401.05", "amount": 0}]})
    s_, r_ = call("POST", f"/biz/travel_claim/{tc_np}/submit", T["zhangsan"], {})
    check("差旅摊销选合同履约成本-人工费不挂项目 → 提交被拦截", s_ == 400 and "须选择项目" in str(r_.get("message")), r_.get("message"))
    call("DELETE", f"/biz/travel_claim/{tc_np}", T["zhangsan"])

    print("③ 审核与推送(Webhook 模拟财务系统)")
    ok(call("PUT", "/finance/books/" + hq["id"], T["wangwu"], {**{k: hq[k] for k in ["code", "nameZh", "nameEn", "startPeriod"]}, "parentId": None, "externalCode": "KD-HQ", "closedPeriod": None, "isActive": True}))
    ok(call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "connector": "webhook", "webhookUrl": WEBHOOK}))
    ids = [x["id"] for x in vs]
    ok(call("POST", "/finance/vouchers/approve-batch", T["wangwu"], {"ids": ids}))
    FakeFinance.fail_next = True
    res = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": ids}))
    check("财务系统返回错误:一张推送失败,一张成功", sorted(r["ok"] for r in res) == [False, True], res)
    failed_id = next(r["id"] for r in res if not r["ok"])
    check("失败凭证状态为 failed 并记录原因", voucher(failed_id)["status"] == "failed" and voucher(failed_id)["pushError"])
    res = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": [failed_id]}))
    check("重推成功并记录外部凭证号", res[0]["ok"] and str(res[0]["externalId"]).startswith("KD-"), res)
    project_payload = next(r["body"] for r in received if r["body"]["voucherNo"] == pv["voucherNo"])
    check("项目帐套未配外部帐套号 → 推到上级公司帐套 KD-HQ,带项目编码辅助核算",
          project_payload["book"] == "KD-HQ" and all(l["aux"].get("project") == ps["projectCode"] for l in project_payload["lines"]), project_payload["book"])
    check("推送报文带签名", all(r["sig"] for r in received))

    print("④ 关账期间顺延")
    hq = next(b for b in ok(call("GET", "/finance/books", T["wangwu"])) if b["code"] == "HQ")
    ok(call("PUT", "/finance/books/" + hq["id"], T["wangwu"], {**{k: hq[k] for k in ["code", "nameZh", "nameEn", "startPeriod", "externalCode"]}, "parentId": None, "closedPeriod": PERIOD, "isActive": True}))
    loan2 = create("loan_bill", "zhangsan", {"currency": "CNY", "totalAmount": 1000, "purpose": "关账期间测试"})
    ok(call("POST", f"/biz/loan_bill/{loan2}/submit", T["zhangsan"], {}))
    approve_all("loan_bill", loan2)
    v2 = vouchers_of(ok(call("GET", f"/biz/loan_bill/{loan2}", T["zhangsan"]))["docNo"])[0]
    check(f"本期 {PERIOD} 已关账 → 凭证顺延到下一期间", v2["period"] > PERIOD and "顺延" in v2["summary"], (v2["period"], v2["summary"]))
    ok(call("PUT", "/finance/books/" + hq["id"], T["wangwu"], {**{k: hq[k] for k in ["code", "nameZh", "nameEn", "startPeriod", "externalCode"]}, "parentId": None, "closedPeriod": None, "isActive": True}))

    print("⑤ 科目余额表与归集")
    tb_all = ok(call("GET", f"/finance/trial-balance?bookId={hq['id']}&period={PERIOD}&includeChildren=1", T["wangwu"]))
    tb_hq = ok(call("GET", f"/finance/trial-balance?bookId={hq['id']}&period={PERIOD}&includeChildren=0", T["wangwu"]))
    tb_pj = ok(call("GET", f"/finance/trial-balance?bookId={pbook['id']}&period={PERIOD}&includeChildren=0", T["wangwu"]))
    check("公司总账(含项目帐套)本期借贷平衡", abs(tb_all["total"]["debit"] - tb_all["total"]["credit"]) < 0.01, tb_all["total"])
    check("项目帐套单独出数且平衡", tb_pj["total"]["debit"] == tb_pj["total"]["credit"] == 800, tb_pj["total"])
    # 测试每次运行都会新开项目帐套,归集口径要和全部下级帐套比,不能只减本次这一个
    child_debit = sum(
        ok(call("GET", f"/finance/trial-balance?bookId={b['id']}&period={PERIOD}&includeChildren=0", T["wangwu"]))["total"]["debit"]
        for b in ok(call("GET", "/finance/books", T["wangwu"])) if b.get("parentId") == hq["id"])
    check("归集口径 = 公司本部 + 全部项目帐套", abs(tb_all["total"]["debit"] - tb_hq["total"]["debit"] - child_debit) < 0.01, (tb_all["total"]["debit"], tb_hq["total"]["debit"], child_debit))
    tb_proj = ok(call("GET", f"/finance/trial-balance?bookId={hq['id']}&period={PERIOD}&includeChildren=1&projectId={ps['projectId']}", T["wangwu"]))
    check("按项目编码单独核算(辅助核算过滤)", tb_proj["total"]["debit"] == 800, tb_proj["total"])

    print("⑥ 编码规则 / 主数据自动编码 / 项目全景 / 权限")
    rules = {r["key"]: r for r in ok(call("GET", "/system/code-rules", T["sysadmin"]))}
    check("编码规则含 PJ / CT / BP 及各单据", rules["project"]["prefix"] == "PJ" and rules["contract"]["prefix"] == "CT" and "doc:CL" in rules)
    bp = ok(call("POST", "/masterdata/admin/partner", T["wangwu"], {"code": "", "nameZh": "测试往来单位", "nameEn": "Test Partner", "kinds": ["supplier"]}))
    check("往来单位编码留空自动生成 BP 编码", str(bp["code"]).startswith("BP2026"), bp["code"])
    ok(call("DELETE", f"/masterdata/admin/partner/{bp['id']}", T["wangwu"]))
    tree = ok(call("GET", f"/eng/projects/{projects['PJ20260003']}/relations", T["zhoushi"]))
    contracts = [n for n in tree["tree"] if n.get("contractCode")]
    check("项目全景:PJ 下列出合同 CT,合同下挂后续单据", contracts and any(n["children"] for n in contracts), len(contracts))
    check("员工看不到凭证", call("GET", "/finance/vouchers", T["zhangsan"])[0] == 403)
    check("员工不能维护会计科目", call("POST", "/masterdata/admin/account", T["zhangsan"], {})[0] == 403)
    status, data = call("GET", "/finance/export/masterdata", T["wangwu"], raw=True)
    check("导出财务系统初始化数据(xlsx)", status == 200 and data[:2] == b"PK")

    print("⑦ 日期汇率表")
    # 用 2001 年的日期,不影响其他用例;结束后在 finally 里删除
    for day, rate in [("2001-01-01", 6.5), ("2001-06-01", 6.9)]:
        st, res = call("POST", "/masterdata/admin/exchange-rate", T["wangwu"], {"currency": "usd", "effectiveDate": day, "rate": rate, "remark": "测试"})
        if st in (200, 201):
            fx_ids.append(res["data"]["id"])
    check("新增两条 USD 日期汇率(币种代码自动转大写)", len(fx_ids) == 2, fx_ids)
    check("同币种同日期重复录入被拦截", call("POST", "/masterdata/admin/exchange-rate", T["wangwu"], {"currency": "USD", "effectiveDate": "2001-01-01", "rate": 1})[0] == 400)
    check("未建立的币种被拦截", call("POST", "/masterdata/admin/exchange-rate", T["wangwu"], {"currency": "XXX", "effectiveDate": "2001-01-01", "rate": 1})[0] == 400)
    check("员工不能维护日期汇率", call("POST", "/masterdata/admin/exchange-rate", T["zhangsan"], {"currency": "USD", "effectiveDate": "2001-02-01", "rate": 1})[0] == 403)

    def fx(day):
        return {r["code"]: r for r in ok(call("GET", f"/masterdata/fx-rates?date={day}", T["zhangsan"]))}
    usd_default = float(next(c for c in ok(call("GET", "/masterdata/currencies", T["zhangsan"])) if c["code"] == "USD")["rateToBase"])
    f1, f2, f0 = fx("2001-03-15")["USD"], fx("2001-06-01")["USD"], fx("2000-12-31")["USD"]
    check("取生效日 ≤ 单据日期的最近一条", float(f1["rate"]) == 6.5 and f1["source"] == "daily" and f1["effectiveDate"] == "2001-01-01", f1)
    check("生效日当天即用新汇率", float(f2["rate"]) == 6.9, f2)
    check("早于所有日期汇率 → 用币种默认汇率", float(f0["rate"]) == usd_default and f0["source"] == "default", f0)
    check("本位币汇率恒为 1", float(fx("2001-03-15")["CNY"]["rate"]) == 1)

    fx_loan = create("loan_bill", "zhangsan", {"docDate": "2001-03-15", "currency": "USD", "totalAmount": 100, "purpose": "日期汇率测试"})
    lb = ok(call("GET", f"/biz/loan_bill/{fx_loan}", T["zhangsan"]))
    check("业务单据按单据日期取汇率,本位币金额 = 原币 × 当日汇率", float(lb["rate"]) == 6.5 and float(lb["baseAmount"]) == 650, (lb["rate"], lb["baseAmount"]))
    ok(call("DELETE", f"/biz/loan_bill/{fx_loan}", T["zhangsan"]))

    dflt = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))
    claim = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": "2001-06-02", "deptId": dflt["deptId"], "claimantId": dflt["claimantId"], "attachmentCount": 0, "reason": "日期汇率测试",
        "lines": [{"accountCode": next(iter(subjects.values())), "currency": "USD", "amount": 100, "description": "测试"}]}))
    cd = ok(call("GET", f"/expense/claims/{claim['id']}", T["zhangsan"]))
    check("报销单按报销日期取汇率", float(cd["lines"][0]["rate"]) == 6.9 and float(cd["totalAmount"]) == 690, (cd["lines"][0]["rate"], cd["totalAmount"]))
    ok(call("DELETE", f"/expense/claims/{claim['id']}", T["zhangsan"]))

    print("⑧ 凭证红冲")
    status, res = call("POST", f"/finance/vouchers/{pv['id']}/regenerate", T["wangwu"])
    check("已推送凭证不能直接重新生成", status == 400, res.get("message"))
    status, res = call("POST", f"/finance/vouchers/{pv['id']}/reverse", T["wangwu"], {"reason": ""})
    check("红冲必须填写原因", status == 400)
    red = ok(call("POST", f"/finance/vouchers/{pv['id']}/reverse", T["wangwu"], {"reason": "费用科目映射错误"}))
    rv = voucher(red["id"])
    check("生成红字凭证:同帐套、待审核、金额取负、摘要注明原凭证",
          rv["status"] == "pending" and rv["book"]["code"] == ps["projectCode"] and rv["totalDebit"] == "-800" and rv["totalCredit"] == "-800"
          and pv["voucherNo"] in rv["summary"] and rv["reversalOf"]["id"] == pv["id"], (rv["status"], rv["totalDebit"], rv["summary"]))
    check("红字分录与原凭证科目、辅助核算一致", [(l["accountCode"], l["projectId"], -float(l["debit"]), -float(l["credit"])) for l in rv["lines"]]
          == [(l["accountCode"], l["projectId"], float(l["debit"]), float(l["credit"])) for l in pv["lines"]])
    check("原凭证标记已被红冲", voucher(pv["id"])["reversal"]["id"] == red["id"])
    status, res = call("POST", f"/finance/vouchers/{pv['id']}/reverse", T["wangwu"], {"reason": "重复红冲"})
    check("同一凭证不能重复红冲", status == 400 and "红冲" in str(res.get("message")), res.get("message"))
    status, res = call("POST", f"/finance/vouchers/{red['id']}/reverse", T["wangwu"], {"reason": "冲红字"})
    check("红字凭证不能再红冲", status == 400, res.get("message"))
    status, res = call("POST", f"/finance/vouchers/{pv['id']}/regenerate", T["wangwu"])
    check("红字凭证未审核时不能重新生成蓝字", status == 400 and "审核" in str(res.get("message")), res.get("message"))
    ok(call("POST", f"/finance/vouchers/{red['id']}/approve", T["wangwu"]))
    before = len(received)
    res = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": [red["id"]]}))
    red_payload = received[before]["body"] if len(received) > before else {}
    check("红字凭证推送到财务系统(负数金额)", res[0]["ok"] and any(l["debit"] < 0 for l in red_payload.get("lines", [])), res)
    tb_pj2 = ok(call("GET", f"/finance/trial-balance?bookId={pbook['id']}&period={PERIOD}&includeChildren=0", T["wangwu"]))
    check("红冲后项目帐套本期发生额抵消为 0", tb_pj2["total"]["debit"] == 0 and tb_pj2["total"]["credit"] == 0, tb_pj2["total"])
    new_ids = ok(call("POST", f"/finance/vouchers/{pv['id']}/regenerate", T["wangwu"]))
    check("红冲后重新生成:只为项目帐套补一张新的蓝字凭证(公司帐套凭证仍有效不重复)", len(new_ids) == 1 and voucher(new_ids[0])["book"]["code"] == ps["projectCode"], new_ids)
    check("原凭证、红字、新蓝字都保留(共 4 张)", len(vouchers_of(pv["sourceNo"])) == 4, len(vouchers_of(pv["sourceNo"])))
    hv = by_book["HQ"]
    red2 = ok(call("POST", f"/finance/vouchers/{hv['id']}/reverse", T["wangwu"], {"reason": "作废测试"}))
    ok(call("POST", f"/finance/vouchers/{red2['id']}/void", T["wangwu"]))
    check("待审核红字凭证作废后,原凭证恢复为未红冲", voucher(hv["id"])["reversal"] is None and voucher(red2["id"])["status"] == "void")
    print("⑨ 期末调汇")
    # 用 2001-03 期间和本次新开的项目帐套,不受其他数据影响
    subj = {x["code"]: x["code"] for x in ok(call("GET", "/masterdata/expense-accounts", T["zhangsan"])) if x["isLeaf"]}
    dp = create("deposit_payment", "zhangsan", {"docDate": "2001-03-10", "currency": "NGN", "totalAmount": 1_000_000, "depositType": "bid",
                                                "payeeId": ok(call("GET", "/masterdata/partners?kind=customer", T["zhangsan"]))[0]["id"], "projectId": ps["projectId"], "purpose": "调汇测试保证金"})
    pr = create("payment_request", "zhangsan", {"docDate": "2001-03-12", "currency": "NGN", "totalAmount": 200_000, "payType": "expense", "accountCode": subj["6602.03"],
                                                "payeeId": ok(call("GET", "/masterdata/partners?kind=supplier", T["zhangsan"]))[0]["id"], "projectId": ps["projectId"], "purpose": "调汇测试费用"})
    for dt, did in [("deposit_payment", dp), ("payment_request", pr)]:
        ok(call("POST", f"/biz/{dt}/{did}/submit", T["zhangsan"], {}))
        approve_all(dt, did)
    vids = [x["id"] for dt, did in [("deposit_payment", dp), ("payment_request", pr)] for x in vouchers_of(ok(call("GET", f"/biz/{dt}/{did}", T["zhangsan"]))["docNo"])]
    ok(call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "connector": "manual"}))
    ok(call("POST", "/finance/vouchers/approve-batch", T["wangwu"], {"ids": vids}))
    st, res = call("POST", "/masterdata/admin/exchange-rate", T["wangwu"], {"currency": "NGN", "effectiveDate": "2001-03-31", "rate": 0.005, "remark": "调汇测试"})
    if st in (200, 201):
        fx_ids.append(res["data"]["id"])
    pv1 = ok(call("GET", f"/finance/fx-revaluation/preview?bookId={pbook['id']}&period=2001-03", T["wangwu"]))
    rows = {r["accountCode"]: r for r in pv1["rows"]}
    check("预览:保证金原币 +1,000,000、银行 −1,200,000 NGN", rows.get("1221.02", {}).get("orig") == 1_000_000 and rows.get("1002", {}).get("orig") == -1_200_000, rows)
    check("期末汇率取该月最后一天的日期汇率 0.005", all(r["rate"] == 0.005 for r in pv1["rows"]))
    check("调整额 = 原币 × 期末汇率 − 账面本位币", all(abs(r["diff"] - (round(r["orig"] * 0.005, 2) - r["base"])) < 0.01 for r in pv1["rows"]))
    check("员工不能生成调汇凭证", call("POST", "/finance/fx-revaluation", T["zhangsan"], {"bookId": pbook["id"], "period": "2001-03"})[0] == 403)
    gen = ok(call("POST", "/finance/fx-revaluation", T["wangwu"], {"bookId": pbook["id"], "period": "2001-03"}))
    fv = voucher(gen["ids"][0]) if gen["ids"] else {"lines": [], "totalDebit": "0", "totalCredit": "1"}
    gl = sum(float(l["debit"]) - float(l["credit"]) for l in fv["lines"] if l["accountCode"] == "6603.01")
    check("生成调汇凭证:借贷平衡、差额记汇兑损益", fv["totalDebit"] == fv["totalCredit"] and abs(gl + pv1["totalDiff"]) < 0.01, (fv["totalDebit"], fv["totalCredit"], gl, pv1["totalDiff"]))
    check("同期重复调汇被拒绝", call("POST", "/finance/fx-revaluation", T["wangwu"], {"bookId": pbook["id"], "period": "2001-03"})[0] == 400)
    ok(call("POST", f"/finance/vouchers/{gen['ids'][0]}/approve", T["wangwu"]))
    pv2 = ok(call("GET", f"/finance/fx-revaluation/preview?bookId={pbook['id']}&period=2001-03", T["wangwu"]))
    check("调汇凭证审核后再预览:各行调整额为 0(本位币余额 = 原币 × 期末汇率)", all(abs(r["diff"]) < 0.01 for r in pv2["rows"]) and pv2["existing"], [r["diff"] for r in pv2["rows"]])

    print("⑩ 金蝶 / 用友 / SAP 连接器")
    secrets = ok(call("GET", "/finance/settings", T["wangwu"]))["secrets"]
    if not all(secrets[k]["set"] for k in ("kingdee", "yonyou", "sap")):
        print("  - 跳过:服务端未设置 KINGDEE_PASSWORD / YONYOU_APP_SECRET / SAP_PASSWORD")
    else:
        def loan_voucher(amount):
            lid = create("loan_bill", "zhangsan", {"currency": "CNY", "totalAmount": amount, "purpose": "连接器测试"})
            ok(call("POST", f"/biz/loan_bill/{lid}/submit", T["zhangsan"], {}))
            approve_all("loan_bill", lid)
            vid = vouchers_of(ok(call("GET", f"/biz/loan_bill/{lid}", T["zhangsan"]))["docNo"])[0]["id"]
            ok(call("POST", f"/finance/vouchers/{vid}/approve", T["wangwu"]))
            return vid

        def use(connector, cfg):
            ok(call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "connector": connector, "connectorConfig": cfg}))

        use("kingdee", {"serverUrl": f"{VENDOR}/k3cloud", "acctId": "62a1", "username": "erp", "voucherGroup": "PRE001", "flexEmployee": "FFLEX7"})
        t = ok(call("POST", "/finance/connector/test", T["wangwu"]))
        check("金蝶:测试连接(ValidateUser 登录)成功", t["ok"], t)
        VendorMock.calls.clear()
        r = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": [loan_voucher(800)]}))[0]
        save = next((c for c in VendorMock.calls if c[1].endswith("DynamicFormService.Save.common.kdsvc")), None)
        model = json.loads(json.loads(save[2])["data"])["Model"] if save else {}
        check("金蝶:带会话 Cookie 调 Save(GL_VOUCHER),返回凭证号", r["ok"] and r["externalId"] == "记-KD-0231" and json.loads(save[2])["formid"] == "GL_VOUCHER", r)
        check("金蝶:报文含帐套、凭证字、分录借贷与员工维度", model.get("FVOUCHERGROUPID", {}).get("FNumber") == "PRE001" and len(model.get("FEntity", [])) == 2
              and sum(e["FDEBIT"] for e in model["FEntity"]) == 800 and any("FDETAILID__FFLEX7" in e["FDetailID"] for e in model["FEntity"]), model)
        use("kingdee", {"serverUrl": f"{VENDOR}/k3cloud", "username": "erp"})
        r = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": [loan_voucher(100)]}))[0]
        check("金蝶:缺少必填参数时推送失败并记录原因", not r["ok"] and "acctId" in r["message"], r)

        use("yonyou", {"baseUrl": f"{VENDOR}/yy", "fromAccount": "dev01", "toAccount": "ent01", "appKey": "ak", "enter": "王五"})
        VendorMock.calls.clear()
        r = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": [loan_voucher(500)]}))[0]
        add = next((c for c in VendorMock.calls if c[1].startswith("/yy/api/voucher/add")), None)
        vch = json.loads(add[2])["voucher"] if add else {}
        check("用友:取令牌 → 交易号 → 新增凭证,返回凭证号", r["ok"] and r["externalId"] == "记-0077" and "token=TK1" in add[1] and "tradeid=TR1" in add[1], r)
        check("用友:报文含会计期间、本币借贷、制单人", vch.get("accounting_period") == str(int(PERIOD[5:])) and vch.get("enter") == "王五"
              and sum(e["natural_debit_currency"] for e in vch.get("entry", [])) == 500, vch)

        use("sap", {"endpointUrl": f"{VENDOR}/sap/journal", "username": "COMM_USER", "baseCurrency": "CNY"})
        VendorMock.calls.clear()
        r = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": [loan_voucher(300)]}))[0]
        soap = next((c for c in VendorMock.calls if c[1].startswith("/sap/journal")), (None, None, "", {}))[2]
        amounts = [float(x) for x in re.findall(r'<AmountInCompanyCodeCurrency currencyCode="CNY">([-0-9.]+)<', soap)]
        check("SAP:Basic 认证 SOAP 过账,返回会计凭证号/年度", r["ok"] and r["externalId"] == "100000123/2026", r)
        check("SAP:借方为正、贷方为负,合计为 0,借贷标识 S/H", sorted(amounts) == [-300.0, 300.0] and "<DebitCreditCode>S</DebitCreditCode>" in soap and "<DebitCreditCode>H</DebitCreditCode>" in soap, amounts)
        VendorMock.sap_fail = True
        r = ok(call("POST", "/finance/vouchers/push", T["wangwu"], {"ids": [loan_voucher(50)]}))[0]
        check("SAP:返回错误日志时推送失败并带出原因", not r["ok"] and "profit center" in r["message"], r)
        VendorMock.sap_fail = False
finally:
    for i in fx_ids:
        call("DELETE", f"/masterdata/admin/exchange-rate/{i}", T["wangwu"])
    ok(call("PUT", "/finance/settings", T["wangwu"], orig_settings))
    server.shutdown()
    vendor.shutdown()

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
