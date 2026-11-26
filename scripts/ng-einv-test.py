#!/usr/bin/env python3
"""P3 尼日利亚国家包(第二批 B:电子发票数据层)端到端测试(只用标准库)

用法:python3 scripts/ng-einv-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api,用 .tmp/restart-test-server.sh 起,带 EINVOICE_TEST_SECRET),
      数据库容器 ai-erp-db 在本机,迁移已应用。
可重复运行:测试发票 / 往来单位直接 SQL 插入(前缀 EG-),结束时全部删除;税务档案与接入商配置在 finally 里还原;本机起 mock 接入商。
覆盖:
  ① einvRequired:按档位(large / medium / emerging / none)与开票日 × 上线日参数判断
  ② 报文:字段齐全;缺 TIN / RC 时 issues 列出;发票号跳号检测
  ③ manual 回填流转:submit 只置 pending → 回填 validated / reported / rejected;已完成不能再提交
  ④ webhook:mock 接入商返回 irn / qr(含鉴权头)、B2C 记已上报、HTTP 错误 → rejected、被拒、无 irn 保持 pending;配置校验与测试连接
  ⑤ 预警 einvoice_missing:出现 / 升级(7 天)/ B2C 24 小时 / rejected 直接 critical / 回填后自动关闭
  ⑥ 不阻断:未完成电子发票的销项发票照样提交并审批通过
  ⑦ 列表:状态计数与过滤(只列需要的或已有状态的)
  ⑧ 权限:非财务用户 403
"""
import json
import os
import random
import re
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0
TODAY = date.today()
RUN = random.randint(1000, 9999)
MOCK_PORT = 18700 + RUN % 100
SECRET = "einv-test-secret"  # 与 .tmp/restart-test-server.sh 里的 EINVOICE_TEST_SECRET 一致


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


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-F", "|", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


# ---------------- mock 接入商 ----------------
MOCK_LOG = []


class Mock(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        MOCK_LOG.append({"auth": self.headers.get("Authorization"), "event": self.headers.get("X-Erp-Event"), "body": body})
        no = body.get("invoiceNumber", "")
        code, out = 200, {}
        if body.get("ping"):
            out = {"ok": True}
        elif no.endswith("-ERR"):
            code, out = 500, {"message": "upstream boom"}
        elif no.endswith("-REJ"):
            out = {"status": "rejected", "message": "invalid supplier TIN"}
        elif no.endswith("-NOIRN"):
            out = {"message": "queued"}
        else:
            out = {"data": {"irn": f"IRN-{no}", "qr": f"QR-{no}"}}
        raw = json.dumps(out).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


httpd = ThreadingHTTPServer(("127.0.0.1", MOCK_PORT), Mock)
threading.Thread(target=httpd.serve_forever, daemon=True).start()

T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "wangwu", "sunjiu"]}
FIN = T["wangwu"]
orgs = ok(call("GET", "/masterdata/orgs", FIN))
HQ = next(o["id"] for o in orgs if o["code"] == "HQ" and o["type"] == "company")
FIN_DEPT = next(o["id"] for o in orgs if o["code"] == "ENG" and o["type"] == "dept" and o["parentId"] == HQ)
OWNER = next(u["id"] for u in ok(call("GET", "/masterdata/users", FIN)) if u["username"] == "wangwu")
orig_profile = ok(call("GET", f"/finance/country/profile/{HQ}", FIN))["profile"]
orig_provider_row = sql("select value from \"Setting\" where key = 'einvoice:provider'")
PARTNER = f"egp{RUN}"
PARTNER_NOTIN = f"egq{RUN}"
inv_ids = []


def restore_profile():
    if orig_profile["exists"]:
        p = orig_profile
        ok(call("PUT", f"/finance/country/profile/{HQ}", FIN, {
            "country": p["country"], "vatRegistered": p["vatRegistered"], "smallCompany": p["smallCompany"], "professionalServices": p["professionalServices"],
            "einvoiceTier": p["einvoiceTier"], "minEtr": p["minEtr"], "turnoverOverride": p["turnoverOverride"], "fixedAssetsOverride": p["fixedAssetsOverride"], "note": p["note"],
            "tin": p["tin"], "rcNumber": p["rcNumber"], "vatNo": p["vatNo"], "registeredAddress": p["registeredAddress"],
        }))
    else:
        sql(f"delete from \"CompanyTaxProfile\" where \"companyId\" = '{HQ}'")


def restore_provider():
    sql("delete from \"Setting\" where key = 'einvoice:provider'")
    if orig_provider_row:
        sql(f"insert into \"Setting\" (key, value, \"updatedAt\") values ('einvoice:provider', '{orig_provider_row}'::jsonb, now())")


def profile(**kw):
    return ok(call("PUT", f"/finance/country/profile/{HQ}", FIN, {"country": "NG", **kw}))


def mk_invoice(no, inv_date, total=1075, tax=75, partner=PARTNER, status="approved", b2c=False, tax_code="NG-VAT-OUT", einv="none"):
    iid = f"eg{RUN}{len(inv_ids):03d}"
    inv_ids.append(iid)
    sql(
        "insert into \"Invoice\" (id, \"docNo\", \"docDate\", status, \"deptId\", \"ownerId\", \"createdById\", direction, \"partnerId\", \"invoiceNo\", \"invoiceDate\", \"taxCode\", \"taxAmount\", \"netAmount\", "
        f"currency, rate, \"totalAmount\", \"baseAmount\", \"einvB2c\", \"einvStatus\", \"updatedAt\") values ('{iid}', 'EG-{RUN}-{len(inv_ids):03d}', '{inv_date}', '{status}', '{FIN_DEPT}', '{OWNER}', '{OWNER}', 'out', '{partner}', "
        f"'{no}', '{inv_date}', {'null' if not tax_code else repr(tax_code)}, {tax}, {total - tax}, 'NGN', 1, {total}, {total}, {'true' if b2c else 'false'}, '{einv}', now())"
    )
    return iid


def payload(iid, token=FIN):
    return call("GET", f"/finance/einvoice/{iid}/payload", token)


def codes(res):
    return {i["code"] for i in res["issues"]}


def scan():
    return ok(call("POST", "/finance/alerts/scan", FIN))


def alert_of(iid):
    return next((a for a in ok(call("GET", "/finance/alerts?rule=einvoice_missing", FIN))["list"] if a["key"] == iid), None)


def provider(**kw):
    return call("PUT", "/finance/einvoice/provider", FIN, kw)


def clean():
    sql("delete from \"Invoice\" where \"docNo\" like 'EG-%'")
    sql("delete from \"FinanceAlert\" where rule = 'einvoice_missing' and key not in (select id from \"Invoice\")")
    sql("delete from \"Partner\" where code like 'EG-P%'")


sql(f"insert into \"Partner\" (id, code, \"nameZh\", \"nameEn\", kinds, \"taxNo\", address, country, \"updatedAt\") values ('{PARTNER}', 'EG-P{RUN}', '电子发票测试客户', 'EInv Test Customer', ARRAY['customer'], '12345678-0001', '1 Test Road, Abuja', 'NG', now())")
sql(f"insert into \"Partner\" (id, code, \"nameZh\", \"nameEn\", kinds, \"updatedAt\") values ('{PARTNER_NOTIN}', 'EG-Q{RUN}', '无税号客户', 'No TIN Customer', ARRAY['customer'], now())")
d_ = lambda n: (TODAY - timedelta(days=n)).isoformat()
try:
    # ---------------------------------------------------------------- ①
    print("① einvRequired:档位 × 上线日")
    dates = ["2026-03-31", "2026-04-01", "2026-12-31", "2027-01-01", "2027-12-31", "2028-01-01"]
    ids = {d: mk_invoice(f"EG{RUN}-REQ-{d}", d) for d in dates}
    expect = {
        "large": [False, True, True, True, True, True], "medium": [False, False, False, True, True, True],
        "emerging": [False, False, False, False, False, True], "none": [False] * 6,
    }
    for tier, exp in expect.items():
        profile(einvoiceTier=tier)
        got = [ok(payload(ids[d]))["required"] for d in dates]
        check(f"档位 {tier}:{dates} 需要 = {exp}", got == exp, got)
    profile(einvoiceTier="large")
    r = ok(payload(ids["2026-04-01"]))
    check("返回档位与上线日", r["tier"] == "large" and r["from"] == "2026-04-01", (r["tier"], r["from"]))

    # ---------------------------------------------------------------- ②
    print("② 报文字段 / issues / 跳号")
    profile(einvoiceTier="large", tin="TIN-SUP-001", rcNumber="RC123456", vatNo="VAT-001", registeredAddress="9 Supplier St, Lagos")
    shown = ok(call("GET", f"/finance/country/profile/{HQ}", FIN))["profile"]
    check("档案保存 TIN / RC / VAT 号 / 地址", (shown["tin"], shown["rcNumber"], shown["vatNo"], shown["registeredAddress"]) == ("TIN-SUP-001", "RC123456", "VAT-001", "9 Supplier St, Lagos"), shown)
    full = mk_invoice(f"EG{RUN}-000100", d_(1))
    r = ok(payload(full))
    p = r["payload"]
    check("报文标准与基本字段", p["standard"] == "UBL-BIS-Billing-3.0" and p["invoiceNumber"] == f"EG{RUN}-000100" and p["issueDate"] == d_(1) and p["documentCurrencyCode"] == "NGN" and p["transactionType"] == "B2B", p)
    check("供方 TIN / RC / VAT / 名称 / 地址", p["supplier"]["tin"] == "TIN-SUP-001" and p["supplier"]["registrationNumber"] == "RC123456" and p["supplier"]["vatNumber"] == "VAT-001" and p["supplier"]["name"] and p["supplier"]["address"] == "9 Supplier St, Lagos", p["supplier"])
    check("购方名称 / TIN / 地址", p["customer"]["name"] == "EInv Test Customer" and p["customer"]["tin"] == "12345678-0001" and p["customer"]["address"] == "1 Test Road, Abuja", p["customer"])
    ln = p["invoiceLines"][0]
    t = p["legalMonetaryTotal"]
    check("行:描述 / 数量 / 单价 / 金额 / 税率 7.5 / 税额", ln["description"] and ln["quantity"] == 1 and ln["unitPrice"] == 1000 and ln["lineExtensionAmount"] == 1000 and ln["vatRate"] == 7.5 and ln["vatAmount"] == 75, ln)
    check("合计:不含税 1000 / 税 75 / 含税 1075", (t["taxExclusiveAmount"], t["taxAmount"], t["taxInclusiveAmount"]) == (1000, 75, 1075), t)
    check("资料齐全:无 error 级问题", not [i for i in r["issues"] if i["level"] == "error"], r["issues"])
    profile(einvoiceTier="large", tin=None, rcNumber=None)
    r = ok(payload(full))
    check("缺 TIN / RC 时 issues 列出", {"supplier_tin", "supplier_rc"} <= codes(r), r["issues"])
    nt = ok(payload(mk_invoice(f"EG{RUN}-000101", d_(1), partner=PARTNER_NOTIN)))
    check("B2B 购方无 TIN 提示 buyer_tin(warn)", any(i["code"] == "buyer_tin" and i["level"] == "warn" for i in nt["issues"]), nt["issues"])
    nt2 = ok(payload(mk_invoice(f"EG{RUN}-000102", d_(1), partner=PARTNER_NOTIN, b2c=True)))
    check("B2C 购方无 TIN 不提示", "buyer_tin" not in codes(nt2) and nt2["payload"]["transactionType"] == "B2C", nt2["issues"])
    # 跳号:该前缀下已有 000100 / 000101 / 000102,再加 000104 → 缺 000103
    gap = ok(payload(mk_invoice(f"EG{RUN}-000104", d_(1))))
    g = next((i for i in gap["issues"] if i["code"] == "seq_gap"), None)
    check("跳号检测:000104 缺 000103", g is not None and g["params"]["prev"] == f"EG{RUN}-000103", gap["issues"])
    check("连续的发票没有 seq_gap", "seq_gap" not in codes(ok(payload(ids["2026-04-01"]))) and "seq_gap" not in codes(nt))
    check("前缀不同的号段互不影响", "seq_gap" not in codes(ok(payload(mk_invoice(f"EGZ{RUN}-000900", d_(1))))))

    # ---------------------------------------------------------------- ③
    print("③ manual 回填流转")
    cfg = ok(call("GET", "/finance/einvoice/provider", FIN))
    check("默认(或当前)接入商可读", cfg["config"]["provider"] in ("manual", "webhook"), cfg)
    ok(provider(provider="manual", url="", secretEnv=""))
    m1 = mk_invoice(f"EG{RUN}-M01", d_(1))
    s = ok(call("POST", f"/finance/einvoice/{m1}/submit", FIN))
    check("manual 提交只置 pending 且不外发", s["einvStatus"] == "pending" and s["einvSubmittedAt"], s)
    check("提交快照落库", sql(f"select \"einvPayload\"->>'invoiceNumber' from \"Invoice\" where id = '{m1}'") == f"EG{RUN}-M01")
    st, res = call("PUT", f"/finance/einvoice/{m1}/manual", FIN, {"status": "validated"})
    check("回填已校验必须有 IRN(400)", st == 400, (st, res))
    s = ok(call("PUT", f"/finance/einvoice/{m1}/manual", FIN, {"status": "validated", "irn": "IRN-MANUAL-1", "qr": "QR-MANUAL-1", "message": "ok"}))
    check("回填 validated:IRN / QR / 校验时间", s["einvStatus"] == "validated" and s["einvIrn"] == "IRN-MANUAL-1" and s["einvQr"] == "QR-MANUAL-1" and s["einvValidatedAt"], s)
    check("同步写入发票登记单的 irn 字段", sql(f"select irn from \"Invoice\" where id = '{m1}'") == "IRN-MANUAL-1")
    st, res = call("POST", f"/finance/einvoice/{m1}/submit", FIN)
    check("已完成不能再提交(400)", st == 400, (st, res))
    m2 = mk_invoice(f"EG{RUN}-M02", d_(1), b2c=True)
    s = ok(call("PUT", f"/finance/einvoice/{m2}/manual", FIN, {"status": "reported", "irn": "IRN-MANUAL-2"}))
    check("回填 reported(B2C)", s["einvStatus"] == "reported" and s["einvIrn"] == "IRN-MANUAL-2", s)
    m3 = mk_invoice(f"EG{RUN}-M03", d_(1))
    s = ok(call("PUT", f"/finance/einvoice/{m3}/manual", FIN, {"status": "rejected", "message": "TIN mismatch"}))
    check("回填 rejected 带原因", s["einvStatus"] == "rejected" and s["einvMessage"] == "TIN mismatch" and not s["einvValidatedAt"], s)
    st, _ = call("PUT", f"/finance/einvoice/{m3}/manual", FIN, {"status": "pending"})
    check("回填状态非法(400)", st == 400)
    st, _ = call("GET", "/finance/einvoice/nonexistent/payload", FIN)
    check("发票不存在 404", st == 404, st)

    # ---------------------------------------------------------------- ④
    print("④ webhook(本机 mock 接入商)")
    st, _ = provider(provider="webhook", url="", secretEnv="")
    check("webhook 不填地址被拒", st == 400)
    st, _ = provider(provider="webhook", url=f"http://127.0.0.1:{MOCK_PORT}/e", secretEnv="DATABASE_URL")
    check("密钥变量名必须 EINVOICE_ 开头(拒绝 DATABASE_URL)", st == 400)
    st, _ = provider(provider="webhook", url="ftp://x/y", secretEnv="")
    check("地址只允许 http(s)", st == 400)
    saved = ok(provider(provider="webhook", url=f"http://127.0.0.1:{MOCK_PORT}/e", secretEnv="EINVOICE_TEST_SECRET"))
    check("保存接入商并回显密钥是否已配置(不回传内容)", saved["config"]["secretEnv"] == "EINVOICE_TEST_SECRET" and saved["secretSet"] is True and SECRET not in json.dumps(saved), saved)
    tst = ok(call("POST", "/finance/einvoice/provider/test", FIN))
    check("测试连接成功并带鉴权头", tst["ok"] and MOCK_LOG[-1]["event"] == "einvoice.test" and MOCK_LOG[-1]["auth"] == f"Bearer {SECRET}", (tst, MOCK_LOG[-1:]))
    w1 = mk_invoice(f"EG{RUN}-W01", d_(1))
    s = ok(call("POST", f"/finance/einvoice/{w1}/submit", FIN))
    check("webhook 返回 irn / qr → 已校验", s["einvStatus"] == "validated" and s["einvIrn"] == f"IRN-EG{RUN}-W01" and s["einvQr"] == f"QR-EG{RUN}-W01", s)
    last = MOCK_LOG[-1]
    check("报文 POST 到接入商且带 Bearer 鉴权", last["event"] == "einvoice.submit" and last["auth"] == f"Bearer {SECRET}" and last["body"]["standard"] == "UBL-BIS-Billing-3.0" and last["body"]["supplier"]["name"], last)
    w2 = mk_invoice(f"EG{RUN}-W02", d_(1), b2c=True)
    s = ok(call("POST", f"/finance/einvoice/{w2}/submit", FIN))
    check("B2C 返回 irn → 已上报 reported", s["einvStatus"] == "reported" and s["einvIrn"], s)
    w3 = mk_invoice(f"EG{RUN}-W03-ERR", d_(1))
    s = ok(call("POST", f"/finance/einvoice/{w3}/submit", FIN))
    check("接入商 HTTP 500 → rejected 并记 einvMessage", s["einvStatus"] == "rejected" and "500" in (s["einvMessage"] or "") and "boom" in (s["einvMessage"] or ""), s)
    w3b = mk_invoice(f"EG{RUN}-W04-REJ", d_(1))
    s = ok(call("POST", f"/finance/einvoice/{w3b}/submit", FIN))
    check("接入商明确拒绝 → rejected 带原因", s["einvStatus"] == "rejected" and s["einvMessage"] == "invalid supplier TIN", s)
    w4 = mk_invoice(f"EG{RUN}-W05-NOIRN", d_(1))
    s = ok(call("POST", f"/finance/einvoice/{w4}/submit", FIN))
    check("响应没有 irn → 保持 pending", s["einvStatus"] == "pending" and s["einvMessage"] == "queued", s)
    s = ok(call("POST", f"/finance/einvoice/{w3}/submit", FIN))
    check("被拒后可重新提交(再次 rejected)", s["einvStatus"] == "rejected")
    ok(provider(provider="webhook", url=f"http://127.0.0.1:{MOCK_PORT}/e", secretEnv="EINVOICE_TEST_NOT_SET"))
    w5 = mk_invoice(f"EG{RUN}-W06", d_(1))
    st, res = call("POST", f"/finance/einvoice/{w5}/submit", FIN)
    check("密钥环境变量未配置 → 400 且不置 rejected", st == 400 and sql(f"select \"einvStatus\" from \"Invoice\" where id = '{w5}'") == "none", (st, res))
    ok(provider(provider="webhook", url="http://127.0.0.1:1/unreachable", secretEnv=""))
    st, res = call("POST", "/finance/einvoice/provider/test", FIN)
    check("测试连接失败返回 502", st == 502, (st, res))
    s = ok(call("POST", f"/finance/einvoice/{w5}/submit", FIN))
    check("接入商不可达 → rejected 并记原因", s["einvStatus"] == "rejected" and s["einvMessage"], s)
    ok(provider(provider="manual", url="", secretEnv=""))

    # ---------------------------------------------------------------- ⑤
    print("⑤ 预警 einvoice_missing")
    a_b2b_new = mk_invoice(f"EG{RUN}-A01", d_(0))
    a_b2b_old = mk_invoice(f"EG{RUN}-A02", d_(8))
    a_b2c_new = mk_invoice(f"EG{RUN}-A03", d_(0), b2c=True)
    a_b2c_24h = mk_invoice(f"EG{RUN}-A04", d_(2), b2c=True)
    a_b2c_old = mk_invoice(f"EG{RUN}-A05", d_(8), b2c=True)
    a_rej = mk_invoice(f"EG{RUN}-A06", d_(0), einv="rejected")
    a_draft = mk_invoice(f"EG{RUN}-A07", d_(8), status="draft")
    a_done = mk_invoice(f"EG{RUN}-A08", d_(8), einv="validated")
    scan()
    lv = lambda i: (alert_of(i) or {}).get("level")
    check("B2B 开票当天即 warn", lv(a_b2b_new) == "warn", alert_of(a_b2b_new))
    check("B2B 超过 7 天 critical", lv(a_b2b_old) == "critical", alert_of(a_b2b_old))
    check("B2C 当天不预警", alert_of(a_b2c_new) is None)
    check("B2C 超过 24 小时 warn", lv(a_b2c_24h) == "warn", alert_of(a_b2c_24h))
    check("B2C 超过 7 天 critical", lv(a_b2c_old) == "critical", alert_of(a_b2c_old))
    check("被拒(rejected)直接 critical", lv(a_rej) == "critical", alert_of(a_rej))
    check("未审批(draft)的发票不预警", alert_of(a_draft) is None)
    check("已校验的发票不预警", alert_of(a_done) is None)
    al = alert_of(a_b2b_new)
    check("预警带单据跳转与结构化数据", al["docType"] == "sales_invoice" and al["docId"] == a_b2b_new and al["data"]["invoiceId"] == a_b2b_new, al)
    # 升级:把开票日改到 8 天前 → critical
    sql(f"update \"Invoice\" set \"invoiceDate\" = '{d_(8)}' where id = '{a_b2b_new}'")
    scan()
    check("拖过 7 天升级为 critical", lv(a_b2b_new) == "critical", alert_of(a_b2b_new))
    # 回填后自动关闭
    ok(call("PUT", f"/finance/einvoice/{a_b2b_new}/manual", FIN, {"status": "validated", "irn": "IRN-ALERT-1"}))
    ok(call("PUT", f"/finance/einvoice/{a_rej}/manual", FIN, {"status": "reported", "irn": "IRN-ALERT-2"}))
    scan()
    check("回填已校验后预警自动关闭", (alert_of(a_b2b_new) or {}).get("status") == "closed", alert_of(a_b2b_new))
    check("被拒发票补回填后预警自动关闭", (alert_of(a_rej) or {}).get("status") == "closed", alert_of(a_rej))
    check("其余预警仍打开", (alert_of(a_b2b_old) or {}).get("status") == "open")
    # 档位改为不适用 → 全部不再需要 → 预警关闭
    profile(einvoiceTier="none", tin=None, rcNumber=None)
    scan()
    check("档位不适用后预警自动关闭", (alert_of(a_b2b_old) or {}).get("status") == "closed", alert_of(a_b2b_old))
    profile(einvoiceTier="large")

    # ---------------------------------------------------------------- ⑥
    print("⑥ 不阻断:未完成电子发票照样提交并审批")
    cust = ok(call("GET", "/masterdata/partners?kind=customer", FIN))[0]["id"]
    d = ok(call("GET", "/biz/sales_invoice/defaults", T["sunjiu"]))
    d.update({"docDate": d_(0), "partnerId": cust, "invoiceNo": f"EG{RUN}-API01", "invoiceDate": d_(0), "taxCode": "NG-VAT-OUT", "taxAmount": 75, "totalAmount": 1075, "currency": "NGN"})
    st, res = call("POST", "/biz/sales_invoice", T["sunjiu"], d)
    check("销项发票可新建(B2C 标记可存)", st in (200, 201), (st, res))
    if st in (200, 201):
        api_id = res["data"]["id"]
        sql(f"update \"Invoice\" set \"docNo\" = 'EG-{RUN}-API' where id = '{api_id}'")
        st, res = call("POST", f"/biz/sales_invoice/{api_id}/submit", T["sunjiu"], {})
        check("缺电子发票照样提交审批", st in (200, 201), (st, res))
        det = ok(call("GET", f"/biz/sales_invoice/{api_id}", FIN))
        task = det["actions"]["approveTaskId"]
        if task:
            ok(call("POST", f"/workflow/tasks/{task}/approve", FIN, {"comment": "同意"}))
        done = ok(call("GET", f"/biz/sales_invoice/{api_id}", FIN))
        check("审批通过且电子发票仍是 none", done["status"] == "approved" and done["einvStatus"] == "none", (done["status"], done.get("einvStatus")))
        r = ok(payload(api_id))
        scan()
        a = alert_of(api_id)
        check("审批通过后(需要电子发票时)出预警,而不是被拦", (not r["required"]) or a is not None, (r["required"], a))
        # 单据编辑页的 B2C 标记可保存
        st, res = call("PUT", f"/biz/sales_invoice/{api_id}", T["sunjiu"], {**d, "einvB2c": True})
        inv_ids.append(api_id)
    else:
        inv_ids.append("none")

    # ---------------------------------------------------------------- ⑦
    print("⑦ 列表")
    profile(einvoiceTier="large")
    lst = ok(call("GET", f"/finance/einvoice?companyId={HQ}", FIN))
    mine = [x for x in lst["list"] if x["invoiceId"] in inv_ids]
    check("列表含需要的发票并带状态 / 是否需要", len(mine) >= 10 and all("required" in x and "einvStatus" in x for x in mine), len(mine))
    check("各状态计数", set(lst["counts"]) == {"none", "pending", "validated", "rejected", "reported"} and lst["counts"]["validated"] >= 3, lst["counts"])
    f1 = ok(call("GET", f"/finance/einvoice?companyId={HQ}&status=rejected", FIN))
    check("按状态过滤", f1["list"] and all(x["einvStatus"] == "rejected" for x in f1["list"]))
    f2 = ok(call("GET", f"/finance/einvoice?companyId={HQ}&from={d_(1)}&to={d_(1)}", FIN))
    check("按日期过滤", f2["list"] and all(x["invoiceDate"] == d_(1) for x in f2["list"]))
    profile(einvoiceTier="none")
    lst = ok(call("GET", f"/finance/einvoice?companyId={HQ}", FIN))
    mine = [x for x in lst["list"] if x["invoiceId"] in inv_ids]
    check("档位不适用:只列已有状态的", mine and all(x["einvStatus"] != "none" for x in mine), [x["einvStatus"] for x in mine])
    st, _ = call("GET", "/finance/einvoice?status=bogus", FIN)
    check("非法状态 400", st == 400)

    # ---------------------------------------------------------------- ⑧
    print("⑧ 权限")
    some = inv_ids[0]
    for name, res in [
        ("列表", call("GET", "/finance/einvoice", T["zhangsan"])),
        ("报文", call("GET", f"/finance/einvoice/{some}/payload", T["zhangsan"])),
        ("提交", call("POST", f"/finance/einvoice/{some}/submit", T["zhangsan"])),
        ("回填", call("PUT", f"/finance/einvoice/{some}/manual", T["zhangsan"], {"status": "rejected"})),
        ("读接入商配置", call("GET", "/finance/einvoice/provider", T["zhangsan"])),
        ("改接入商配置", call("PUT", "/finance/einvoice/provider", T["zhangsan"], {"provider": "manual"})),
        ("测试连接", call("POST", "/finance/einvoice/provider/test", T["zhangsan"])),
    ]:
        check(f"非财务用户{name} 403", res[0] == 403, res[0])
finally:
    try:
        restore_provider()
        restore_profile()
        clean()
        scan()
    except Exception as e:  # noqa: BLE001
        print("清理出错:", e)
    httpd.shutdown()

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
