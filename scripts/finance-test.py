#!/usr/bin/env python3
"""财务协同端到端测试(只用标准库)

用法:python3 scripts/finance-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。测试会临时修改财务设置(对接方式、关账期间),结束时还原。
覆盖:借款 → 差旅报销核销借款;凭证自动生成与分录;独立核算项目单独帐套、一张报销按帐套拆凭证;
      审核校验;Webhook 推送(成功 / 失败重推 / 外部编码与上级帐套号);关账期间顺延;
      科目余额表(含下级帐套归集)平衡;编码规则与主数据自动编码;项目全景;权限;
      凭证红冲(红字取负、不可重复冲销、推送、抵消、红冲后重新生成蓝字、作废红字恢复原凭证)。
"""
import json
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


server = HTTPServer(("127.0.0.1", 0), FakeFinance)
threading.Thread(target=server.serve_forever, daemon=True).start()
WEBHOOK = f"http://127.0.0.1:{server.server_address[1]}/voucher"

orig_settings = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]
books = ok(call("GET", "/finance/books", T["wangwu"]))
hq = next(b for b in books if b["isDefault"])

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
    tc_body = {"currency": "CNY", "tripReason": "拉各斯客户拜访", "tripType": "domestic", "attachments": 4, "loanId": loan_id, "loanOffset": 9000,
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

    subjects = {s["code"]: s["id"] for s in ok(call("GET", "/masterdata/expense-subjects", T["zhangsan"]))}
    projects = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/projects", T["zhangsan"]))}
    defaults = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))
    claim = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": defaults["deptId"], "claimantId": defaults["claimantId"], "attachmentCount": 2, "reason": "两个项目现场费用",
        "lines": [{"subjectId": subjects["6609"], "projectId": ps["projectId"], "currency": "CNY", "amount": 800},
                  {"subjectId": subjects["6602"], "projectId": projects["PJ20260002"], "currency": "CNY", "amount": 300}],
    }))
    ok(call("POST", f"/expense/claims/{claim['id']}/submit", T["zhangsan"], {}))
    approve_all("expense_claim", claim["id"], path_prefix="/expense")
    vs = vouchers_of(claim["docNo"])
    by_book = {x["book"]["code"]: x for x in vs}
    check("一张报销拆成 2 张凭证(项目帐套 + 公司帐套)", len(vs) == 2 and ps["projectCode"] in by_book and "HQ" in by_book, [x["voucherNo"] for x in vs])
    pv = voucher(by_book[ps["projectCode"]]["id"])
    check("项目帐套凭证借贷平衡且记合同履约成本", pv["totalDebit"] == pv["totalCredit"] == "800" and any(l["accountCode"].startswith("5401") for l in pv["lines"]), (pv["totalDebit"], pv["totalCredit"]))
    check("凭证号按帐套编号", pv["voucherNo"].startswith(f"记-{ps['projectCode']}-"), pv["voucherNo"])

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
    hq = next(b for b in ok(call("GET", "/finance/books", T["wangwu"])) if b["isDefault"])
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
        "lines": [{"subjectId": next(iter(subjects.values())), "currency": "USD", "amount": 100, "description": "测试"}]}))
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
finally:
    for i in fx_ids:
        call("DELETE", f"/masterdata/admin/exchange-rate/{i}", T["wangwu"])
    ok(call("PUT", "/finance/settings", T["wangwu"], orig_settings))
    server.shutdown()

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
