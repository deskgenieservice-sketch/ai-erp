#!/usr/bin/env python3
"""P3 尼日利亚国家包(第一批底座)端到端测试(只用标准库)

用法:python3 scripts/ng-pack-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api),数据库容器 ai-erp-db 在本机,迁移已应用。
可重复运行:测试开始和结束都会清掉 NG 国家包参数 / HQ 税务档案 / 申报记录 / tax_deadline 预警,财务设置在 finally 里还原。
覆盖:
  ① 权限与输入校验:非财务用户 403;未知国家 / 参数 404;取值越界 / 格式错 400
  ② 参数:懒创建为 pending → 确认 → confirmed → 改值打回 pending;出处与备注;审计
  ③ 公司税务档案:用营业额 / 资产 override 造大小两种情况验证 smallCompany / vatRegistered / einvoiceTier / minEtr;手动覆盖生效;无国家包的公司
  ④ 税务日历:列出 VAT / WHT / PAYE / CIT 等截止日,截止日读参数;申报标记的校验
  ⑤ 预警:逾期 → tax_deadline critical;即将到期 → warn;标记已申报后再扫描自动关闭;撤销仅当月
  ⑥ 税码:新 WHT 税码(2 / 5 / 10,PAY + REC)与生效日期;2.5% 码设失效日但未删除
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import date

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0
TODAY = date.today().isoformat()
CUR = TODAY[:7]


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


def add_month(period, n):
    y, m = map(int, period.split("-"))
    t = y * 12 + m - 1 + n
    return f"{t // 12}-{t % 12 + 1:02d}"


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "wangwu", "sysadmin"]}
FIN = T["wangwu"]
orgs = ok(call("GET", "/masterdata/orgs", FIN))
HQ = next(o["id"] for o in orgs if o["code"] == "HQ" and o["type"] == "company")
TRD = next(o["id"] for o in orgs if o["code"] == "TRDCO" and o["type"] == "company")
orig_settings = ok(call("GET", "/finance/settings", FIN))["settings"]
PREV = add_month(CUR, -1)


def clean():
    sql("delete from \"CountryParam\" where country = 'NG'")
    sql(f"delete from \"CompanyTaxProfile\" where \"companyId\" in ('{HQ}', '{TRD}')")
    sql(f"delete from \"TaxFiling\" where \"companyId\" in ('{HQ}', '{TRD}')")
    sql("delete from \"FinanceAlert\" where rule = 'tax_deadline'")


def put_profile(**kw):
    body = {"country": "NG", **kw}
    return call("PUT", f"/finance/country/profile/{HQ}", FIN, body)


def prof(**kw):
    return ok(put_profile(**kw))


def calendar(company=HQ):
    d = ok(call("GET", f"/finance/country/calendar?companyId={company}", FIN))
    return d["companies"][0]["items"]


def tax_alerts():
    return [a for a in ok(call("GET", "/finance/alerts?rule=tax_deadline", FIN))["list"]]


clean()
try:
    print("① 权限与输入校验")
    for method, path, body in [
        ("GET", "/finance/country/params/NG", None), ("PUT", "/finance/country/params/NG/vatRate", {"value": 7.5}),
        ("POST", "/finance/country/params/NG/vatRate/confirm", {}), ("GET", f"/finance/country/profile/{HQ}", None),
        ("PUT", f"/finance/country/profile/{HQ}", {"country": "NG"}), ("GET", "/finance/country/calendar", None),
        ("POST", "/finance/country/filings", {"companyId": HQ, "item": "vat", "period": PREV}), ("DELETE", "/finance/country/filings/x", None),
    ]:
        s, r = call(method, path, T["zhangsan"], body)
        check(f"非财务用户 {method} {path.split('/finance/country/')[1][:28]} → 403", s == 403, (s, r.get("message")))
    s, r = call("GET", "/finance/country/params/XX", FIN)
    check("未知国家 → 404", s == 404, s)
    s, r = call("PUT", "/finance/country/params/NG/nope", FIN, {"value": 1})
    check("未知参数 → 404", s == 404, s)
    for key, bad in [("vatRate", -1), ("vatRate", 101), ("vatRate", "7.5"), ("vatDueDay", 0), ("vatDueDay", 32), ("vatDueDay", 21.5), ("payeAnnualDue", "13-01"), ("payeAnnualDue", ""), ("einvLargeFrom", "2026/04/01"), ("smallCoTurnover", -5)]:
        s, r = call("PUT", f"/finance/country/params/NG/{key}", FIN, {"value": bad})
        check(f"参数越界 / 格式错被拒:{key} = {bad!r}", s == 400, (s, r.get("message")))
    s, r = call("PUT", f"/finance/settings", FIN, {**orig_settings, "alerts": {**orig_settings["alerts"], "taxDueDays": 61}})
    check("taxDueDays 越界(61)被拒", s == 400, s)
    s, r = call("PUT", f"/finance/settings", FIN, {**orig_settings, "alerts": {**orig_settings["alerts"], "taxDueDays": -1}})
    check("taxDueDays 越界(-1)被拒", s == 400, s)
    check("财务设置带出 taxDueDays 默认 7", orig_settings["alerts"].get("taxDueDays") == 7, orig_settings["alerts"])

    print("② 参数:懒创建 → 确认 → 改值打回")
    check("库里没有 NG 参数(已清)", sql("select count(*) from \"CountryParam\" where country = 'NG'") == "0")
    rows = ok(call("GET", "/finance/country/params/NG", FIN))
    by = {r["key"]: r for r in rows}
    check("按包默认值懒创建,全部 pending", len(rows) >= 23 and all(r["status"] == "pending" for r in rows), len(rows))
    check("库里落了同样条数", int(sql("select count(*) from \"CountryParam\" where country = 'NG'")) == len(rows))
    check("增值税 7.5、申报日 21、个税日 10、年度 01-31", by["vatRate"]["value"] == 7.5 and by["vatDueDay"]["value"] == 21 and by["payeDueDay"]["value"] == 10 and by["payeAnnualDue"]["value"] == "01-31")
    check("小公司门槛 1 亿 / 固定资产 2.5 亿;最低税 500 亿;电子发票门槛", by["smallCoTurnover"]["value"] == 100000000 and by["smallCoFixedAssets"]["value"] == 250000000 and by["minEtrTurnover"]["value"] == 50000000000 and by["einvLargeTurnover"]["value"] == 5000000000 and by["einvMediumTurnover"]["value"] == 1000000000)
    check("每个参数都带出处链接", all(r["source"].startswith("https://") for r in rows), [r["key"] for r in rows if not r["source"].startswith("https://")])
    check("版本差异写进 sourceNote(小公司门槛 / 最低税门槛)", "5000 万" in (by["smallCoTurnover"]["sourceNote"] or "") and "200 亿" in (by["minEtrTurnover"]["sourceNote"] or ""), (by["smallCoTurnover"]["sourceNote"], by["minEtrTurnover"]["sourceNote"]))
    check("分组齐全 vat / wht / paye / cit / einvoice / payroll", {r["group"] for r in rows} >= {"vat", "wht", "paye", "cit", "einvoice", "payroll"})
    rows2 = ok(call("GET", "/finance/country/params/NG", FIN))
    check("重复读取不重复创建", len(rows2) == len(rows) and int(sql("select count(*) from \"CountryParam\" where country = 'NG'")) == len(rows))
    c = ok(call("POST", "/finance/country/params/NG/vatRate/confirm", FIN, {}))
    check("确认 → confirmed,带确认人与时间", c["status"] == "confirmed" and c["confirmedBy"] and c["confirmedAt"], c)
    c = ok(call("PUT", "/finance/country/params/NG/vatRate", FIN, {"value": 7.5}))
    check("值不变保存 → 仍 confirmed", c["status"] == "confirmed", c["status"])
    c = ok(call("PUT", "/finance/country/params/NG/vatRate", FIN, {"value": 8}))
    check("改值 → 打回 pending,确认人清空", c["value"] == 8 and c["status"] == "pending" and c["confirmedBy"] is None and c["confirmedAt"] is None, c)
    c = ok(call("PUT", "/finance/country/params/NG/vatRate", FIN, {"value": 7.5, "note": "按 NTA 2025 复核"}))
    check("改回并写备注", c["value"] == 7.5 and c["note"] == "按 NTA 2025 复核" and c["status"] == "pending", c)
    ok(call("POST", "/finance/country/params/NG/vatRate/confirm", FIN, {}))
    n_audit = sql("select count(*) from \"AuditLog\" where target = 'country:NG:vatRate' and action like 'finance.country.param.%'")
    check("改值 / 确认写审计日志(≥ 4 条)", int(n_audit or 0) >= 4, n_audit)
    packs = ok(call("GET", "/finance/country/packs", FIN))
    ng = next((p for p in packs if p["code"] == "NG"), None)
    check("国家包清单含 NG 与 5 个截止日", bool(ng) and {d["code"] for d in ng["deadlines"]} == {"vat", "wht", "paye", "paye_annual", "cit"}, ng)

    print("③ 公司税务档案:自动判断与手动覆盖")
    g = ok(call("GET", f"/finance/country/profile/{TRD}", FIN))
    check("没有国家的公司:无国家包、不报错", g["packAvailable"] is False and g["profile"]["country"] is None and g["auto"] is None, g["profile"])
    s, r = put_profile(smallCompany="maybe")
    check("非法取值被拒(smallCompany = maybe)", s == 400, s)
    s, r = put_profile(turnoverOverride=-1)
    check("负数营业额被拒", s == 400, s)
    s, r = call("PUT", f"/finance/country/profile/{HQ}", FIN, {"country": "XX"})
    check("无国家包的国家被拒", s == 400, s)
    s, r = call("PUT", "/finance/country/profile/not-exist", FIN, {"country": "NG"})
    check("不存在的公司 → 404", s == 404, s)
    s, r = call("PUT", f"/finance/country/profile/{HQ}", FIN, {"country": "NG", "vatRegistered": "yes"})
    check("保存档案(仅给部分字段,其余取默认)", s == 200 and r["data"]["profile"]["smallCompany"] == "auto", (s, r.get("message")))
    small = prof(turnoverOverride=50000000, fixedAssetsOverride=10000000)
    check("小公司:营业额 5000 万 + 资产 1000 万 → smallCompany", small["auto"]["smallCompany"] is True and small["effective"]["smallCompany"] is True, small["auto"])
    check("小公司:增值税登记自动 = 否;电子发票 emerging;最低税 否", small["auto"]["vatRegistered"] is False and small["effective"]["vatRegistered"] is False and small["effective"]["einvoiceTier"] == "emerging" and small["effective"]["minEtr"] is False, small["effective"])
    check("依据:营业额 / 资产取 override,带上财年区间与参数状态", small["basis"]["turnover"]["used"] == 50000000 and small["basis"]["turnover"]["override"] == 50000000 and small["basis"]["fixedAssets"]["used"] == 10000000 and small["basis"]["periodFrom"] < small["basis"]["periodTo"] and any(p["key"] == "smallCoTurnover" and p["status"] == "pending" for p in small["params"]), small["basis"])
    check("依据里有账上自动取数(auto 为数字)", isinstance(small["basis"]["turnover"]["auto"], (int, float)) and isinstance(small["basis"]["fixedAssets"]["auto"], (int, float)))
    check("电子发票起用日取 emerging 参数", small["effective"]["einvoiceFrom"] == "2028-01-01", small["effective"])
    mid = prof(turnoverOverride=3000000000, fixedAssetsOverride=10000000)
    check("中型:30 亿 → 非小公司、增值税登记、einvoice medium、最低税 否", mid["effective"]["smallCompany"] is False and mid["effective"]["vatRegistered"] is True and mid["effective"]["einvoiceTier"] == "medium" and mid["effective"]["minEtr"] is False and mid["effective"]["einvoiceFrom"] == "2027-01-01", mid["effective"])
    big = prof(turnoverOverride=6000000000, fixedAssetsOverride=10000000)
    check("大型:60 亿 → einvoice large(2026-04-01 起)", big["effective"]["einvoiceTier"] == "large" and big["effective"]["einvoiceFrom"] == "2026-04-01", big["effective"])
    huge = prof(turnoverOverride=60000000000, fixedAssetsOverride=10000000)
    check("特大:600 亿 → 适用最低有效税率", huge["auto"]["minEtr"] is True and huge["effective"]["minEtr"] is True, huge["auto"])
    ast = prof(turnoverOverride=50000000, fixedAssetsOverride=300000000)
    check("营业额小但资产 3 亿 > 2.5 亿 → 非小公司", ast["effective"]["smallCompany"] is False and ast["effective"]["vatRegistered"] is True, ast["effective"])
    pro = prof(turnoverOverride=50000000, fixedAssetsOverride=10000000, professionalServices=True)
    check("专业服务公司即使数小也不算小公司", pro["auto"]["smallCompany"] is False and pro["effective"]["smallCompany"] is False, pro["auto"])
    ov = prof(turnoverOverride=6000000000, fixedAssetsOverride=10000000, smallCompany="yes", vatRegistered="no", einvoiceTier="none", minEtr="yes")
    check("手动覆盖生效:大数也按小公司 / 未登记 VAT / 不开电子发票 / 适用最低税", ov["effective"]["smallCompany"] is True and ov["effective"]["vatRegistered"] is False and ov["effective"]["einvoiceTier"] == "none" and ov["effective"]["minEtr"] is True, ov["effective"])
    check("覆盖时自动判断结果仍照常给出", ov["auto"]["smallCompany"] is False and ov["auto"]["einvoiceTier"] == "large" and ov["auto"]["minEtr"] is False, ov["auto"])
    ov2 = prof(turnoverOverride=50000000, fixedAssetsOverride=10000000, vatRegistered="yes")
    check("小公司也可手动登记增值税", ov2["effective"]["smallCompany"] is True and ov2["effective"]["vatRegistered"] is True, ov2["effective"])
    nr = prof(turnoverOverride=None, fixedAssetsOverride=None)
    check("清空 override 后回到账上自动取数", nr["basis"]["turnover"]["override"] is None and nr["basis"]["turnover"]["used"] == nr["basis"]["turnover"]["auto"], nr["basis"])
    n_audit = sql(f"select count(*) from \"AuditLog\" where action = 'finance.country.profile.save' and target = 'company:{HQ}'")
    check("保存档案写审计日志", int(n_audit or 0) >= 5, n_audit)

    print("④ 税务日历")
    prof(turnoverOverride=6000000000, fixedAssetsOverride=10000000)
    items = calendar()
    codes = {i["item"] for i in items}
    has_staff = ok(call("GET", f"/finance/country/profile/{HQ}", FIN))["effective"]["hasPayeStaff"]
    check("日历含 VAT / WHT / CIT 截止日", {"vat", "wht", "cit"} <= codes, codes)
    check("公司有 NG_PAYE 在职员工 → 含 PAYE 月度与年度", has_staff and {"paye", "paye_annual"} <= codes, (has_staff, codes))
    vat = {i["period"]: i for i in items if i["item"] == "vat"}
    check("VAT 上期(上月)截止日 = 本月 21 日,已过 → overdue", PREV in vat and vat[PREV]["dueDate"] == f"{CUR}-21" and vat[PREV]["status"] == ("overdue" if TODAY > f"{CUR}-21" else vat[PREV]["status"]), vat.get(PREV))
    check("VAT 覆盖上期起 + 未来 3 个月", PREV in vat and add_month(CUR, 2) in vat and add_month(CUR, 4) not in vat, sorted(vat))
    wht = {i["period"]: i for i in items if i["item"] == "wht"}
    check("WHT 同为次月 21 日", wht[PREV]["dueDate"] == f"{CUR}-21", wht[PREV])
    paye = {i["period"]: i for i in items if i["item"] == "paye"}
    check("PAYE 月度为次月 10 日", paye[PREV]["dueDate"] == f"{CUR}-10", paye[PREV])
    y = int(TODAY[:4])
    cit = {i["period"]: i for i in items if i["item"] == "cit"}
    check(f"CIT:FY{y - 1}(自然年财年)截止 = {y}-06-30", f"FY{y - 1}" in cit and cit[f"FY{y - 1}"]["dueDate"] == f"{y}-06-30", cit)
    pa = {i["period"]: i for i in items if i["item"] == "paye_annual"}
    check(f"雇主年度 PAYE:FY{y - 1} 截止 = {y}-01-31", pa[f"FY{y - 1}"]["dueDate"] == f"{y}-01-31", pa)
    check("每项带状态与剩余天数,按截止日排序", all(i["status"] in ("filed", "upcoming", "due_soon", "overdue") and isinstance(i["daysLeft"], int) for i in items) and [i["dueDate"] for i in items] == sorted(i["dueDate"] for i in items))
    ok(call("PUT", "/finance/country/params/NG/vatDueDay", FIN, {"value": 28}))
    vat2 = {i["period"]: i for i in calendar() if i["item"] == "vat"}
    check("截止日读参数:vatDueDay = 28 → 本月 28 日", vat2[PREV]["dueDate"] == f"{CUR}-28", vat2[PREV])
    ok(call("PUT", "/finance/country/params/NG/vatDueDay", FIN, {"value": 21}))
    ok(call("PUT", "/finance/country/params/NG/citFilingMonths", FIN, {"value": 3}))
    cit2 = {i["period"]: i for i in calendar() if i["item"] == "cit"}
    check("CIT 读 citFilingMonths:3 个月 → 3 月 31 日", cit2[f"FY{y - 1}"]["dueDate"] == f"{y}-03-31", cit2)
    ok(call("PUT", "/finance/country/params/NG/citFilingMonths", FIN, {"value": 6}))
    prof(turnoverOverride=50000000, fixedAssetsOverride=10000000)
    check("小公司(未登记 VAT)日历里没有 VAT", "vat" not in {i["item"] for i in calendar()})
    prof(turnoverOverride=6000000000, fixedAssetsOverride=10000000)
    cal_all = ok(call("GET", "/finance/country/calendar", FIN))
    hq_entry = next((c for c in cal_all["companies"] if c["companyId"] == HQ), None)
    trd_entry = next((c for c in cal_all["companies"] if c["companyId"] == TRD), None)
    check("不带公司参数:列出范围内全部公司,无国家包的 items 为空", bool(hq_entry) and hq_entry["packAvailable"] and (not trd_entry or (trd_entry["items"] == [] and not trd_entry["packAvailable"])) and cal_all["taxDueDays"] == 7, cal_all["taxDueDays"])
    for body, label in [({"companyId": HQ, "item": "bogus", "period": PREV}, "未知事项"), ({"companyId": HQ, "item": "vat", "period": "FY2025"}, "月度事项用年度期间"), ({"companyId": HQ, "item": "cit", "period": PREV}, "年度事项用月度期间"), ({"companyId": HQ, "item": "vat", "period": "2026-13"}, "期间格式错"), ({"companyId": "nope", "item": "vat", "period": PREV}, "公司不存在")]:
        s, r = call("POST", "/finance/country/filings", FIN, body)
        check(f"标记申报被拒:{label}", s in (400, 404), (s, r.get("message")))

    print("⑤ 逾期 → 预警 → 标记已申报 → 自动关闭")
    scan = ok(call("POST", "/finance/alerts/scan", FIN, {}))
    check("扫描含 tax_deadline 规则且无规则失败", "tax_deadline" in scan["rules"] and scan["failedRules"] == [], scan)
    key = f"{HQ}:vat:{PREV}"
    al = next((a for a in tax_alerts() if a["key"] == key), None)
    check("上期 VAT 逾期 → tax_deadline critical / open / 带公司", bool(al) and al["level"] == "critical" and al["status"] == "open" and al["companyId"] == HQ, al)
    check("预警标题含公司 / 事项 / 期间", bool(al) and "增值税" in al["title"] and PREV in al["title"] and "逾期" in al["title"], al and al["title"])
    s, r = call("POST", "/finance/country/filings", FIN, {"companyId": HQ, "item": "vat", "period": PREV, "reference": "FIRS-TEST-1", "note": "测试申报"})
    filing = r["data"] if s in (200, 201) else None
    check("标记已申报", s in (200, 201) and filing["filedBy"] and filing["reference"] == "FIRS-TEST-1", (s, r.get("message")))
    s, r = call("POST", "/finance/country/filings", FIN, {"companyId": HQ, "item": "vat", "period": PREV})
    check("重复标记被拒", s == 400, (s, r.get("message")))
    vat3 = {i["period"]: i for i in calendar() if i["item"] == "vat"}
    check("日历状态变为 filed,带申报信息", vat3[PREV]["status"] == "filed" and vat3[PREV]["filing"]["reference"] == "FIRS-TEST-1", vat3[PREV])
    scan2 = ok(call("POST", "/finance/alerts/scan", FIN, {}))
    al2 = next((a for a in tax_alerts() if a["key"] == key), None)
    check("再扫描:预警自动关闭", bool(al2) and al2["status"] == "closed" and al2["note"] == "条件已消失,自动关闭" and scan2["closed"] >= 1, al2)
    n_audit = sql(f"select count(*) from \"AuditLog\" where action = 'finance.tax.file' and target = 'company:{HQ}'")
    check("标记申报写审计日志", int(n_audit or 0) >= 1, n_audit)
    s, r = call("DELETE", f"/finance/country/filings/{filing['id']}", FIN)
    check("当月标记的申报可撤销", s == 200, (s, r.get("message")))
    ok(call("POST", "/finance/alerts/scan", FIN, {}))
    al3 = next((a for a in tax_alerts() if a["key"] == key), None)
    check("撤销后条件再现 → 预警重新 open", bool(al3) and al3["status"] == "open" and al3["level"] == "critical", al3)
    n_audit = sql(f"select count(*) from \"AuditLog\" where action = 'finance.tax.unfile' and target = 'company:{HQ}'")
    check("撤销写审计日志", int(n_audit or 0) >= 1, n_audit)
    filing = ok(call("POST", "/finance/country/filings", FIN, {"companyId": HQ, "item": "vat", "period": PREV}))
    sql(f"update \"TaxFiling\" set \"filedAt\" = now() - interval '45 days' where id = '{filing['id']}'")
    s, r = call("DELETE", f"/finance/country/filings/{filing['id']}", FIN)
    check("跨月后的申报标记不能撤销 → 400", s == 400, (s, r.get("message")))
    s, r = call("DELETE", "/finance/country/filings/not-exist", FIN)
    check("撤销不存在的记录 → 404", s == 404, s)
    # 即将到期 → warn:把提醒窗口放宽到 60 天,下个月的 VAT(截止日在下月 21 日)就进入窗口
    ok(call("PUT", "/finance/settings", FIN, {**orig_settings, "alerts": {**orig_settings["alerts"], "taxDueDays": 60}}))
    nxt = add_month(CUR, 0)
    soon = {i["period"]: i for i in calendar() if i["item"] == "vat"}
    check("提醒窗口 60 天:本期 VAT 为 due_soon", soon[nxt]["status"] == "due_soon", soon[nxt])
    ok(call("POST", "/finance/alerts/scan", FIN, {}))
    al4 = next((a for a in tax_alerts() if a["key"] == f"{HQ}:vat:{nxt}"), None)
    check("即将到期 → tax_deadline warn", bool(al4) and al4["level"] == "warn" and al4["status"] == "open", al4)
    ok(call("PUT", "/finance/settings", FIN, {**orig_settings, "alerts": orig_settings["alerts"]}))
    ok(call("POST", "/finance/alerts/scan", FIN, {}))
    al5 = next((a for a in tax_alerts() if a["key"] == f"{HQ}:vat:{nxt}"), None)
    check("窗口还原后不再即将到期 → 预警自动关闭", bool(al5) and al5["status"] == "closed", al5)
    sql(f"delete from \"CompanyTaxProfile\" where \"companyId\" = '{HQ}'")
    ok(call("POST", "/finance/alerts/scan", FIN, {}))
    check("公司档案删除(不再适用国家包)后全部 tax_deadline 预警自动关闭", all(a["status"] == "closed" for a in tax_alerts()), [(a["key"], a["status"]) for a in tax_alerts() if a["status"] != "closed"])

    print("⑥ 税码校正")
    codes = {c["code"]: c for c in ok(call("GET", "/finance/tax/codes", FIN))}
    day = lambda c, k: (c[k] or "")[:10] or None
    for code, rate, kind, gl in [("NG-WHT2-PAY", 2, "wht_payable", "2221.13"), ("NG-WHT5-PAY", 5, "wht_payable", "2221.13"), ("NG-WHT10-PAY", 10, "wht_payable", "2221.13"),
                                 ("NG-WHT5NR-PAY", 5, "wht_payable", "2221.13"), ("NG-WHT10NR-PAY", 10, "wht_payable", "2221.13"),
                                 ("NG-WHT2-REC", 2, "wht_receivable", "1221.03"), ("NG-WHT5-REC", 5, "wht_receivable", "1221.03"), ("NG-WHT10-REC", 10, "wht_receivable", "1221.03")]:
        c = codes.get(code)
        check(f"{code}:{rate}% / {kind} / {gl} / 2025-01-01 起生效", bool(c) and float(c["rate"]) == rate and c["kind"] == kind and c["glAccountCode"] == gl and day(c, "effectiveFrom") == "2025-01-01" and day(c, "effectiveTo") is None, c)
    check("新码名称写明用途", "货物" in codes["NG-WHT2-PAY"]["nameZh"] and "咨询" in codes["NG-WHT5-PAY"]["nameZh"] and "租金" in codes["NG-WHT10-PAY"]["nameZh"] and "非居民" in codes["NG-WHT5NR-PAY"]["nameZh"] and "非居民" in codes["NG-WHT10NR-PAY"]["nameZh"], [codes[k]["nameZh"] for k in ("NG-WHT2-PAY", "NG-WHT5-PAY", "NG-WHT10-PAY")])
    for code in ("NG-WHT2.5-PAY", "NG-WHT2.5-REC"):
        c = codes.get(code)
        check(f"{code} 保留(未删除),失效日 2024-12-31", bool(c) and day(c, "effectiveTo") == "2024-12-31" and day(c, "effectiveFrom") is None, c)

    def usable(c, d):
        return (not c["effectiveFrom"] or d >= day(c, "effectiveFrom")) and (not c["effectiveTo"] or d <= day(c, "effectiveTo")) and c["isActive"]
    check("按日期:2024-06-01 可选 2.5% 不可选新 2%;2026-06-01 反之", usable(codes["NG-WHT2.5-PAY"], "2024-06-01") and not usable(codes["NG-WHT2-PAY"], "2024-06-01") and not usable(codes["NG-WHT2.5-PAY"], "2026-06-01") and usable(codes["NG-WHT2-PAY"], "2026-06-01"))
    check("原有 NG VAT / 其他税码未受影响", float(codes["NG-VAT-OUT"]["rate"]) == 7.5 and codes["NG-VAT-OUT"]["effectiveFrom"] is None and "CN-VAT13-OUT" in codes)
finally:
    try:
        ok(call("PUT", "/finance/settings", FIN, {**orig_settings, "alerts": orig_settings.get("alerts")}))
    except Exception as e:  # noqa: BLE001
        print(f"  ! 还原财务设置失败:{e}")
    clean()
    print("清理完成:NG 参数 / 税务档案 / 申报记录 / tax_deadline 预警已清,财务设置已还原")

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
