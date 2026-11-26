#!/usr/bin/env python3
"""P3 尼日利亚国家包(第二批 A:税码生效期 / 资本免税额 / 年度税务计算表 / 申报资料包)端到端测试(依赖 openpyxl 读 Excel)

用法:python3 scripts/ng-pack2-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api),数据库容器 ai-erp-db 在本机,迁移已应用。
可重复运行:测试资产直接 SQL 插入(名称前缀 NGP2-,不走审批流不产生凭证),结束时全部删除;
            资本免税额 / 税务计算表 / 测试税码 / ca* 参数 / HQ 税务档案在 finally 里清理或还原。
覆盖:
  ① 税码生效期:过期税码(NG-WHT2.5-PAY)在 2026 日期的付款单提交被拒、2024 日期通过;发票用临时过期税码同理;
     /finance/tax/codes 与 /masterdata/tax-codes 的 ?date= 过滤
  ② 资产税务字段读写、非财务用户 403、非法类别 / 取值 400
  ③ 资本免税额:20% 类年中启用按月比例 / 25% 类 VAT 未知待核实 / 旧资产已用年数已满一次给余额 / 当年处置不计;
     参数 caRequireVatProof 切换;下一财年;保存草稿 / 定稿 / 锁定 / 撤销定稿;非财务用户 403
  ④ 税务计算表:小公司 0% 与非小公司 30% + 发展税 4%;资本免税额利润上限与结转;手工调整;亏损弥补;未确认参数警示;定稿锁定
  ⑤ 年度申报资料包:下载并核对 sheet 名
"""
import io
import json
import os
import random
import re
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import date

import openpyxl

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0
FY = 2026


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return (r.status, r.read()) if raw else (r.status, json.load(r))
    except urllib.error.HTTPError as e:
        return e.code, (e.read() if raw else json.loads(e.read() or b"{}"))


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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "wangwu"]}
FIN = T["wangwu"]
orgs = ok(call("GET", "/masterdata/orgs", FIN))
HQ = next(o["id"] for o in orgs if o["code"] == "HQ" and o["type"] == "company")
FIN_DEPT = next(o["id"] for o in orgs if o["code"] == "ENG" and o["type"] == "dept" and o["parentId"] == HQ)  # 资产归属公司取部门所在公司
OWNER = next(u["id"] for u in ok(call("GET", "/masterdata/users", FIN)) if u["username"] == "wangwu")
RUN = random.randint(1000, 9999)
orig_profile = ok(call("GET", f"/finance/country/profile/{HQ}", FIN))["profile"]
TMP_CODE = f"TST-OLD-{RUN}"


def clean():
    sql("delete from \"FixedAsset\" where \"assetName\" like 'NGP2-%'")
    sql(f"delete from \"CapitalAllowanceRun\" where \"companyId\" = '{HQ}'")
    sql(f"delete from \"TaxComputation\" where \"companyId\" = '{HQ}'")
    sql("delete from \"CountryParam\" where country = 'NG' and key like 'ca%'")
    sql(f"delete from \"TaxCode\" where code like 'TST-OLD-%'")
    sql("delete from \"CountryParam\" where country = 'NG' and key in ('citRate', 'devLevyRate', 'smallCoCitRate', 'minEtrRate')")


def restore_profile():
    if orig_profile["exists"]:
        p = orig_profile
        ok(call("PUT", f"/finance/country/profile/{HQ}", FIN, {
            "country": p["country"], "vatRegistered": p["vatRegistered"], "smallCompany": p["smallCompany"], "professionalServices": p["professionalServices"],
            "einvoiceTier": p["einvoiceTier"], "minEtr": p["minEtr"], "turnoverOverride": p["turnoverOverride"], "fixedAssetsOverride": p["fixedAssetsOverride"], "note": p["note"],
        }))
    else:
        sql(f"delete from \"CompanyTaxProfile\" where \"companyId\" = '{HQ}'")


def profile(**kw):
    return ok(call("PUT", f"/finance/country/profile/{HQ}", FIN, {"country": "NG", **kw}))


def insert_asset(name, docno, doc_date, cost, tax_class, vat, wdv=None, years=None, disposal=None):
    sql(
        "insert into \"FixedAsset\" (id, \"docNo\", \"docDate\", status, \"deptId\", \"ownerId\", \"createdById\", \"assetName\", category, \"usefulLifeMonths\", currency, rate, \"totalAmount\", \"baseAmount\", "
        "\"taxClass\", \"taxVatPaid\", \"taxOpeningWdv\", \"taxOpeningYearsUsed\", \"disposalDate\", \"fundingSource\", \"updatedAt\") values "
        f"('ngp2{RUN}{docno}', 'NGP2-{RUN}-{docno}', '{doc_date}', 'approved', '{FIN_DEPT}', '{OWNER}', '{OWNER}', '{name}', 'machinery', 60, 'NGN', 1, {cost}, {cost}, "
        f"{'null' if not tax_class else repr(tax_class)}, '{vat}', {'null' if wdv is None else wdv}, {'null' if years is None else years}, {'null' if not disposal else repr(disposal)}, 'opening', now())"
    )
    return f"ngp2{RUN}{docno}"


def ca(fy=FY):
    return ok(call("GET", f"/finance/country/capital-allowance?companyId={HQ}&fiscalYear={fy}", FIN))


def comp(fy=FY):
    return ok(call("GET", f"/finance/country/tax-computation?companyId={HQ}&fiscalYear={fy}", FIN))


def put_comp(adjs, ca_bf=None, loss_bf=None, fy=FY):
    return call("PUT", "/finance/country/tax-computation", FIN, {"companyId": HQ, "fiscalYear": fy, "adjustments": adjs, "caBroughtForward": ca_bf, "lossBroughtForward": loss_bf})


def approx(a, b):
    return abs(float(a) - float(b)) < 0.006


clean()
try:
    # ---------------------------------------------------------------- ①
    print("① 税码生效期(共享校验)")
    cust = ok(call("GET", "/masterdata/partners?kind=customer", FIN))[0]["id"]
    sql(f"insert into \"TaxCode\" (id, code, \"nameZh\", \"nameEn\", jurisdiction, kind, rate, \"glAccountCode\", \"effectiveFrom\", \"effectiveTo\", \"isActive\", sort, \"updatedAt\") "
        f"values ('tst{RUN}', '{TMP_CODE}', '临时过期销项', 'tmp old', 'NG', 'vat_output', 0, '2221.10', '2020-01-01', '2024-12-31', true, 999, now())")

    def fund(day, code):
        d = ok(call("GET", "/biz/payment/defaults", FIN))
        d.update({"partnerId": cust, "currency": "CNY", "rate": 1, "method": "TT", "totalAmount": 1000, "whtCode": code, "docDate": day})
        return ok(call("POST", "/biz/payment", FIN, d))["id"]

    def invoice(day, code):
        d = ok(call("GET", "/biz/sales_invoice/defaults", FIN))
        d.update({"partnerId": cust, "currency": "CNY", "rate": 1, "totalAmount": 1000, "taxAmount": 0, "taxCode": code, "invoiceDate": day, "invoiceNo": f"NGP2-{RUN}-{day}"})
        return ok(call("POST", "/biz/sales_invoice", FIN, d))["id"]

    doc = fund("2026-06-01", "NG-WHT2.5-PAY")
    st, res = call("POST", f"/biz/payment/{doc}/submit", FIN, {})
    check("付款单 2026 日期选已失效的 2.5% 码 → 提交被拒", st == 400 and "有效期" in res.get("message", ""), (st, res.get("message")))
    ok(call("DELETE", f"/biz/payment/{doc}", FIN))
    doc = fund("2024-06-01", "NG-WHT2.5-PAY")
    st, res = call("POST", f"/biz/payment/{doc}/submit", FIN, {})
    check("付款单 2024 日期同一税码 → 提交通过", st < 300, (st, res.get("message")))
    if st < 300:
        call("POST", f"/biz/payment/{doc}/withdraw", FIN, {})
    call("DELETE", f"/biz/payment/{doc}", FIN)
    doc = fund("2026-06-01", "NG-WHT2-PAY")
    st, res = call("POST", f"/biz/payment/{doc}/submit", FIN, {})
    check("付款单 2026 日期选新 2% 码 → 提交通过", st < 300, (st, res.get("message")))
    if st < 300:
        call("POST", f"/biz/payment/{doc}/withdraw", FIN, {})
    call("DELETE", f"/biz/payment/{doc}", FIN)

    inv = invoice("2026-06-01", TMP_CODE)
    st, res = call("POST", f"/biz/sales_invoice/{inv}/submit", FIN, {})
    check("发票 2026 日期用已失效销项码 → 提交被拒", st == 400 and "有效期" in res.get("message", ""), (st, res.get("message")))
    call("DELETE", f"/biz/sales_invoice/{inv}", FIN)
    inv = invoice("2024-06-01", TMP_CODE)
    st, res = call("POST", f"/biz/sales_invoice/{inv}/submit", FIN, {})
    check("发票 2024 日期同一税码 → 提交通过", st < 300, (st, res.get("message")))
    if st < 300:
        call("POST", f"/biz/sales_invoice/{inv}/withdraw", FIN, {})
    call("DELETE", f"/biz/sales_invoice/{inv}", FIN)

    for path in ("/finance/tax/codes", "/masterdata/tax-codes"):
        allc = {c["code"] for c in ok(call("GET", path, FIN))}
        c24 = {c["code"] for c in ok(call("GET", f"{path}?date=2024-06-01", FIN))}
        c26 = {c["code"] for c in ok(call("GET", f"{path}?date=2026-06-01", FIN))}
        check(f"{path}:不传 date 全列;2024 日期含 2.5% 不含新 2%", {"NG-WHT2.5-PAY", "NG-WHT2-PAY"} <= allc and "NG-WHT2.5-PAY" in c24 and "NG-WHT2-PAY" not in c24)
        check(f"{path}:2026 日期含新 2% 不含 2.5%,无失效日的 VAT 码两边都在", "NG-WHT2-PAY" in c26 and "NG-WHT2.5-PAY" not in c26 and "NG-VAT-OUT" in c24 and "NG-VAT-OUT" in c26)
        check(f"{path}:临时税码 2024 可见 / 2026 不可见", TMP_CODE in c24 and TMP_CODE not in c26)
        s, _ = call("GET", f"{path}?date=2026-13-45x", FIN)
        check(f"{path}:date 格式错 → 400", s == 400, s)

    # ---------------------------------------------------------------- ②
    print("② 资产税务字段")
    a_plant = insert_asset("NGP2-厂房设备", "A", "2026-04-15", 120000, "plant", "yes")
    a_veh = insert_asset("NGP2-车辆", "B", "2026-02-10", 80000, "motorVehicles", "unknown")
    a_old = insert_asset("NGP2-旧设备", "C", "2019-03-01", 50000, "plant", "yes", wdv=8000, years=6)
    a_disp = insert_asset("NGP2-软件", "D", "2026-01-10", 40000, "software", "yes", disposal="2026-08-31")
    a_none = insert_asset("NGP2-无类别", "E", "2026-03-05", 30000, None, "unknown")
    reg = {r["id"]: r for r in ok(call("GET", f"/finance/assets/register?period=2026-12", FIN))["rows"]}
    check("资产清单带出税务字段", reg[a_plant]["taxClass"] == "plant" and reg[a_plant]["taxVatPaid"] == "yes" and reg[a_old]["taxOpeningWdv"] == 8000 and reg[a_old]["taxOpeningYearsUsed"] == 6, reg.get(a_plant))
    body = {"taxClass": "buildings", "taxVatPaid": "no", "taxOpeningWdv": 1234.5, "taxOpeningYearsUsed": 2}
    s, r = call("PUT", f"/finance/assets/{a_none}/tax", T["zhangsan"], body)
    check("非财务用户改资产税务字段 → 403", s == 403, s)
    s, r = call("PUT", f"/finance/assets/{a_none}/tax", FIN, body)
    row = sql(f"select \"taxClass\" || '|' || \"taxVatPaid\" || '|' || \"taxOpeningWdv\" || '|' || \"taxOpeningYearsUsed\" from \"FixedAsset\" where id = '{a_none}'")
    check("财务用户保存成功并落库", s == 200 and row == "buildings|no|1234.50|2", (s, row))
    for bad in [{**body, "taxClass": "nope"}, {**body, "taxVatPaid": "maybe"}, {**body, "taxOpeningWdv": -1}, {**body, "taxOpeningYearsUsed": 1.5}]:
        s, r = call("PUT", f"/finance/assets/{a_none}/tax", FIN, bad)
        check(f"非法取值被拒:{list(bad.items())[-4:]}"[:60], s == 400, (s, r.get("message")))
    s, r = call("PUT", f"/finance/assets/{a_none}/tax", FIN, {"taxClass": None, "taxVatPaid": "unknown", "taxOpeningWdv": None, "taxOpeningYearsUsed": None})
    row = sql(f"select coalesce(\"taxClass\", 'null') || '|' || \"taxVatPaid\" from \"FixedAsset\" where id = '{a_none}'")
    check("清空类别可保存(缺失不阻断)", s == 200 and row == "null|unknown", (s, row))
    check("资产税务修改写了审计", int(sql(f"select count(*) from \"AuditLog\" where action = 'finance.asset.tax' and target = 'fixed_asset:{a_none}'") or 0) >= 2)
    s, r = call("GET", "/finance/country/capital-classes", FIN)
    check("资本免税额类别 13 个", s == 200 and len(r["data"]) == 13 and {"plant", "motorVehicles", "buildings"} <= {c["key"] for c in r["data"]}, s)

    # ---------------------------------------------------------------- ③
    print("③ 资本免税额")
    profile(smallCompany="no", minEtr="no", vatRegistered="auto", einvoiceTier="auto", professionalServices=False, turnoverOverride=None, fixedAssetsOverride=None)
    fsm = int(sql(f"select \"fiscalStartMonth\" from \"AccountBook\" where \"companyId\" = '{HQ}' and type = 'company' and \"isDefault\" = true limit 1") or 1)
    check("HQ 默认帐套财年从 1 月起(测试数值前提)", fsm == 1, fsm)
    for method, path, body in [("GET", f"/finance/country/capital-allowance?companyId={HQ}&fiscalYear={FY}", None), ("POST", "/finance/country/capital-allowance/save", {"companyId": HQ, "fiscalYear": FY}),
                               ("POST", "/finance/country/capital-allowance/finalize", {"companyId": HQ, "fiscalYear": FY}), ("POST", "/finance/country/capital-allowance/unfinalize", {"companyId": HQ, "fiscalYear": FY}),
                               ("GET", f"/finance/country/tax-computation?companyId={HQ}&fiscalYear={FY}", None), ("PUT", "/finance/country/tax-computation", {"companyId": HQ, "fiscalYear": FY, "adjustments": []}),
                               ("GET", f"/finance/country/annual-pack?companyId={HQ}&fiscalYear={FY}", None)]:
        s, _ = call(method, path, T["zhangsan"], body)
        check(f"非财务用户 {method} {path.split('/finance/country/')[1][:34]} → 403", s == 403, s)
    s, r = call("GET", f"/finance/country/capital-allowance?companyId={HQ}&fiscalYear=1999", FIN)
    check("财年越界 → 400", s == 400, s)

    d = ca()
    L = {l["assetId"]: l for l in d["lines"]}
    check("本年共 5 行(含当年处置),期间 2026-01 ~ 2026-12", len(d["lines"]) == 5 and d["periodFrom"] == "2026-01" and d["periodTo"] == "2026-12", (len(d["lines"]), d["periodFrom"]))
    a = L[a_plant]
    check("20% 类 VAT 已缴、4 月启用:9 个月 → 120,000 × 20% × 9/12 = 18,000;期初 120,000 期末 102,000",
          a["status"] == "ok" and a["months"] == 9 and approx(a["allowance"], 18000) and approx(a["opening"], 120000) and approx(a["closing"], 102000) and a["ratePct"] == 20, a)
    b = L[a_veh]
    check("25% 类 VAT 未知 → 待核实、不计", b["status"] == "pending_verify" and b["reason"] == "vat_unverified" and b["allowance"] == 0, b)
    c = L[a_old]
    check("旧资产(20% = 5 年,已用 6 年 ≥ 5):一次给余额 8,000 − 名义值 500 = 7,500,期末 500",
          c["status"] == "ok" and c["reason"] == "legacy_one_off" and approx(c["opening"], 8000) and approx(c["allowance"], 7500) and approx(c["closing"], 500), c)
    dd = L[a_disp]
    check("当年处置:本年不计,列处置时税务净值 40,000,标平衡调整待确认", dd["status"] == "disposed" and dd["allowance"] == 0 and approx(dd["closing"], 40000) and dd["balancing"] is True, dd)
    check("无类别 → 不可计提", L[a_none]["status"] == "ineligible" and L[a_none]["reason"] == "no_class")
    check("合计:免税额 25,500;待核实 1 项成本 80,000", approx(d["total"]["allowance"], 25500) and d["total"]["pendingVerifyCount"] == 1 and approx(d["total"]["pendingVerifyCost"], 80000), d["total"])
    cls = {x["taxClass"]: x for x in d["byClass"]}
    check("按类别小计:plant 2 项,成本 170,000,免税额 25,500", list(cls) == ["plant"] and cls["plant"]["count"] == 2 and approx(cls["plant"]["cost"], 170000) and approx(cls["plant"]["allowance"], 25500), d["byClass"])
    check("未保存 → status draft / saved false;参数全部待确认", d["status"] == "draft" and d["saved"] is False and all(p["status"] == "pending" for p in d["params"]), d["status"])

    ok(call("PUT", "/finance/country/params/NG/caRequireVatProof", FIN, {"value": False}))
    d2 = ca()
    L2 = {l["assetId"]: l for l in d2["lines"]}
    check("caRequireVatProof=false:VAT 未知的车辆按 25% × 11/12 = 18,333.33 计提,合计 43,833.33",
          L2[a_veh]["status"] == "ok" and approx(L2[a_veh]["allowance"], 18333.33) and approx(d2["total"]["allowance"], 43833.33), (L2[a_veh], d2["total"]))
    ok(call("PUT", "/finance/country/params/NG/caRequireVatProof", FIN, {"value": True}))
    ok(call("PUT", "/finance/country/params/NG/caRate_plant", FIN, {"value": 10}))
    check("改年率为 10%:改值打回待确认,按新年率 120,000 × 10% × 9/12 = 9,000", approx(ca()["lines"][[l["assetId"] for l in ca()["lines"]].index(a_plant)]["allowance"], 9000))
    ok(call("PUT", "/finance/country/params/NG/caRate_plant", FIN, {"value": 20}))

    d3 = ca(2027)
    L3 = {l["assetId"]: l for l in d3["lines"]}
    check("2027 财年:20% 类全年 24,000(期初 102,000 期末 78,000);旧资产期初 500 不再计提;已处置资产不再列出",
          approx(L3[a_plant]["opening"], 102000) and approx(L3[a_plant]["allowance"], 24000) and approx(L3[a_plant]["closing"], 78000)
          and approx(L3[a_old]["opening"], 500) and L3[a_old]["allowance"] == 0 and a_disp not in L3, (L3[a_plant], L3[a_old]))

    s, r = call("POST", "/finance/country/capital-allowance/unfinalize", FIN, {"companyId": HQ, "fiscalYear": FY})
    check("未定稿时撤销定稿 → 400", s == 400, s)
    sv = ok(call("POST", "/finance/country/capital-allowance/save", FIN, {"companyId": HQ, "fiscalYear": FY}))
    check("保存草稿:saved=true、status draft、落库一行", sv["saved"] is True and sv["status"] == "draft" and int(sql(f"select count(*) from \"CapitalAllowanceRun\" where \"companyId\" = '{HQ}'")) == 1)
    ok(call("POST", "/finance/country/capital-allowance/save", FIN, {"companyId": HQ, "fiscalYear": FY}))
    check("重复保存草稿仍一行(覆盖)", int(sql(f"select count(*) from \"CapitalAllowanceRun\" where \"companyId\" = '{HQ}' and \"fiscalYear\" = {FY}")) == 1)
    fz = ok(call("POST", "/finance/country/capital-allowance/finalize", FIN, {"companyId": HQ, "fiscalYear": FY}))
    check("定稿:status final、免税额 25,500", fz["status"] == "final" and approx(fz["total"]["allowance"], 25500) and fz["finalizedAt"], fz["status"])
    s, r = call("POST", "/finance/country/capital-allowance/save", FIN, {"companyId": HQ, "fiscalYear": FY})
    check("定稿后保存草稿被拒(锁定)", s == 400 and "定稿" in r.get("message", ""), (s, r.get("message")))
    s, r = call("POST", "/finance/country/capital-allowance/finalize", FIN, {"companyId": HQ, "fiscalYear": FY})
    check("定稿后重复定稿被拒", s == 400, s)
    sql(f"update \"FixedAsset\" set \"baseAmount\" = 999999 where id = '{a_plant}'")
    check("定稿后资产变动不影响已定稿结果(锁定)", approx(ca()["total"]["allowance"], 25500))
    sql(f"update \"FixedAsset\" set \"baseAmount\" = 120000 where id = '{a_plant}'")
    un = ok(call("POST", "/finance/country/capital-allowance/unfinalize", FIN, {"companyId": HQ, "fiscalYear": FY}))
    check("撤销定稿:回到 draft,可再保存", un["status"] == "draft" and ok(call("POST", "/finance/country/capital-allowance/save", FIN, {"companyId": HQ, "fiscalYear": FY}))["status"] == "draft")
    acts = sql("select string_agg(action, ',' order by \"createdAt\") from \"AuditLog\" where action like 'finance.ca.%%' and target = 'company:%s'" % HQ)
    check("保存 / 定稿 / 撤销定稿都写审计", all(k in (acts or "") for k in ("finance.ca.save", "finance.ca.finalize", "finance.ca.unfinalize")), acts)

    # ---------------------------------------------------------------- ④
    print("④ 年度税务计算表")
    profile(smallCompany="no", minEtr="no", vatRegistered="auto", einvoiceTier="auto", professionalServices=False, turnoverOverride=None, fixedAssetsOverride=None)
    base = comp()["result"]
    P, DEP = base["accountingProfit"], base["depreciationAddBack"]
    target = 1000000
    delta = round(target - P - DEP, 2)
    adj = [{"desc": "测试调整", "amount": abs(delta), "type": "add" if delta >= 0 else "deduct"}]
    # 资本免税额本年(实时):25,500;先走实时计算
    s, r = put_comp(adj)
    check("保存草稿成功", s == 200 and r["data"]["status"] == "draft" and r["data"]["saved"] is True, (s, r.get("message")))
    r = r["data"]["result"]
    check("可评税利润 = 1,000,000(会计利润 + 折旧加回 + 手工调整)", approx(r["assessableProfit"], target), r["assessableProfit"])
    check("资本免税额:本年取实时 25,500(未定稿)、带提示;应税利润 = 1,000,000 − 25,500 = 974,500",
          r["ca"]["source"] == "live" and approx(r["ca"]["current"], 25500) and approx(r["ca"]["used"], 25500) and approx(r["taxableProfit"], 974500) and "caNotFinal" in r["warnings"], r["ca"])
    check("非小公司:CIT 30% = 292,350;发展税 4%(依据应税利润)= 38,980;合计 331,330",
          not r["smallCompany"] and r["citRate"] == 30 and approx(r["cit"], 292350) and r["devLevyRate"] == 4 and approx(r["devLevy"], 38980) and approx(r["totalTax"], 331330) and r["devLevyBasis"] == "taxableProfit", r)
    check("参数未确认 → 顶部警示 + 列出参数", "paramsPending" in r["warnings"] and "citRate" in r["pendingParams"] and "devLevyRate" in r["pendingParams"] and any(p["key"] == "caProfitCapPct" for p in r["params"]), r["pendingParams"])

    profile(smallCompany="yes", minEtr="no")
    r = comp()["result"]
    check("小公司:CIT 0%、发展税 0、合计 0(应税利润不变)", r["smallCompany"] and r["citRate"] == 0 and r["cit"] == 0 and r["devLevy"] == 0 and r["totalTax"] == 0 and approx(r["taxableProfit"], 974500), r)
    profile(smallCompany="no", minEtr="no")

    s, r = put_comp(adj, ca_bf=1000000, loss_bf=100000)
    r = r["data"]["result"]
    check("亏损弥补 100,000:弥补后利润 900,000", approx(r["loss"]["used"], 100000) and approx(r["profitAfterLoss"], 900000) and r["loss"]["carriedForward"] == 0, r["loss"])
    check("免税额可用 = 25,500 + 上年结转 1,000,000;上限 100% × 900,000 → 抵扣 900,000,结转 125,500,应税利润 0",
          approx(r["ca"]["available"], 1025500) and approx(r["ca"]["cap"], 900000) and approx(r["ca"]["used"], 900000) and approx(r["ca"]["carriedForward"], 125500) and r["taxableProfit"] == 0 and r["cit"] == 0, r["ca"])
    ok(call("PUT", "/finance/country/params/NG/caProfitCapPct", FIN, {"value": 50}))
    r = comp()["result"]
    check("利润上限参数改 50%:上限 450,000 → 抵扣 450,000,结转 575,500,应税利润 450,000,CIT 135,000,发展税 18,000",
          approx(r["ca"]["cap"], 450000) and approx(r["ca"]["used"], 450000) and approx(r["ca"]["carriedForward"], 575500) and approx(r["taxableProfit"], 450000) and approx(r["cit"], 135000) and approx(r["devLevy"], 18000), r)
    ok(call("PUT", "/finance/country/params/NG/caProfitCapPct", FIN, {"value": 100}))

    # 亏损:可评税利润为负 → 全部结转
    s, r = put_comp([{"desc": "造亏损", "amount": abs(round(-200000 - P - DEP, 2)), "type": "add" if -200000 - P - DEP >= 0 else "deduct"}], loss_bf=50000)
    r = r["data"]["result"]
    check("可评税利润 −200,000:不弥补旧亏损,亏损结转 = 50,000 + 200,000;应税 0", approx(r["assessableProfit"], -200000) and r["loss"]["used"] == 0 and approx(r["loss"]["carriedForward"], 250000) and r["taxableProfit"] == 0, r["loss"])
    s, r = put_comp(adj)
    check("手工调整行生效:换回加回行后可评税利润回到 1,000,000", approx(r["data"]["result"]["assessableProfit"], target))
    s, r = put_comp([{"desc": "", "amount": 1, "type": "add"}])
    check("调整行说明为空 → 400", s == 400, s)
    s, r = put_comp([{"desc": "x", "amount": -5, "type": "add"}])
    check("调整行金额为负 → 400", s == 400, s)
    s, r = put_comp([{"desc": "x", "amount": 5, "type": "other"}])
    check("调整行类型非法 → 400", s == 400, s)

    # 最低有效税率
    profile(smallCompany="no", minEtr="yes")
    ok(call("PUT", "/finance/country/params/NG/minEtrRate", FIN, {"value": 15}))
    put_comp(adj)
    r = comp()["result"]
    if r["accountingProfit"] > 0:
        etr = round((r["cit"] + r["devLevy"]) / r["accountingProfit"] * 100, 2)
        check("minEtr 适用:ETR = (CIT + 发展税) / 会计利润", r["minEtr"]["applies"] and approx(r["minEtr"]["etr"], etr), r["minEtr"])
        if etr < 15:
            check("ETR 低于 15% → 显示补税参考额", r["minEtr"]["belowMin"] and approx(r["minEtr"]["topUp"], r["accountingProfit"] * 0.15 - r["cit"] - r["devLevy"]), r["minEtr"])
    else:
        check("会计利润不为正时不算 ETR(minEtr 适用但 etr 为空)", r["minEtr"]["applies"] and r["minEtr"]["etr"] is None, r["minEtr"])
    profile(smallCompany="no", minEtr="no")
    check("minEtr 不适用时 applies=false", comp()["result"]["minEtr"]["applies"] is False)

    # 定稿资本免税额后取定稿值 + 税务计算表定稿锁定
    ok(call("POST", "/finance/country/capital-allowance/finalize", FIN, {"companyId": HQ, "fiscalYear": FY}))
    put_comp(adj, ca_bf=None, loss_bf=None)
    r = comp()["result"]
    check("资本免税额已定稿:来源 final,无「未定稿」提示", r["ca"]["source"] == "final" and "caNotFinal" not in r["warnings"] and approx(r["ca"]["current"], 25500), r["ca"])
    fz = ok(call("POST", "/finance/country/tax-computation/finalize", FIN, {"companyId": HQ, "fiscalYear": FY}))
    check("税务计算表定稿:status final", fz["status"] == "final" and fz["finalizedAt"])
    s, r = put_comp(adj)
    check("定稿后保存被拒(锁定)", s == 400 and "定稿" in r.get("message", ""), (s, r.get("message")))
    s, r = call("POST", "/finance/country/tax-computation/finalize", FIN, {"companyId": HQ, "fiscalYear": FY})
    check("定稿后重复定稿被拒", s == 400, s)
    un = ok(call("POST", "/finance/country/tax-computation/unfinalize", FIN, {"companyId": HQ, "fiscalYear": FY}))
    check("撤销定稿后回到草稿", un["status"] == "draft")
    s, r = call("POST", "/finance/country/tax-computation/unfinalize", FIN, {"companyId": HQ, "fiscalYear": FY})
    check("未定稿时撤销定稿 → 400", s == 400, s)
    acts = sql("select string_agg(distinct action, ',') from \"AuditLog\" where action like 'finance.taxcomp.%%' and target = 'company:%s'" % HQ)
    check("税务计算表保存 / 定稿 / 撤销定稿写审计", all(k in (acts or "") for k in ("finance.taxcomp.save", "finance.taxcomp.finalize", "finance.taxcomp.unfinalize")), acts)

    # 上年结转自动取上年定稿
    put_comp(adj, fy=2025)
    ok(call("POST", "/finance/country/tax-computation/finalize", FIN, {"companyId": HQ, "fiscalYear": 2025}))
    prev = comp(2025)["result"]
    nxt = comp(2026)["result"]
    check("上年定稿的亏损 / 免税额结转自动带入下年(手填留空时)", approx(nxt["loss"]["broughtForward"], prev["loss"]["carriedForward"]) and approx(nxt["ca"]["broughtForward"], prev["ca"]["carriedForward"]), (prev["ca"], nxt["ca"]))

    # ---------------------------------------------------------------- ⑤
    print("⑤ 年度申报资料包")
    req = urllib.request.Request(API + f"/finance/country/annual-pack?companyId={HQ}&fiscalYear={FY}", headers={"Authorization": f"Bearer {FIN}"})
    with urllib.request.urlopen(req) as resp:
        blob = resp.read()
        ctype = resp.headers.get("Content-Type", "")
    wb = openpyxl.load_workbook(io.BytesIO(blob))
    want = ["说明", "试算平衡表", "总账明细", "资产卡片(会计)", "资本免税额表", "税务计算表", "VAT月度汇总", "WHT清单", "PAYE员工年度汇总"]
    check("下载成功且为 xlsx", "spreadsheetml" in ctype and len(blob) > 2000, (ctype, len(blob)))
    check("sheet 名齐全且顺序一致", wb.sheetnames == want, wb.sheetnames)
    ws = wb["资本免税额表"]
    names = {str(r[1]) for r in ws.iter_rows(min_row=3, values_only=True) if r[1]}
    check("资本免税额表含测试资产", {"NGP2-厂房设备", "NGP2-车辆", "NGP2-旧设备"} <= names, names)
    vws = wb["VAT月度汇总"]
    check("VAT 月度汇总 12 个月", sum(1 for r in vws.iter_rows(min_row=3, values_only=True) if r[0]) == 12)
    iws = wb["说明"]
    txt = "\n".join(str(c) for r in iws.iter_rows(values_only=True) for c in r if c)
    check("说明页列出未确认参数", "citRate" in txt and "未确认参数" in txt)
    s, _ = call("GET", f"/finance/country/annual-pack?companyId={HQ}&fiscalYear=1999", FIN)
    check("财年越界 → 400", s == 400, s)
finally:
    try:
        restore_profile()
    except Exception as e:  # noqa: BLE001
        print(f"  ! 还原税务档案失败:{e}")
    clean()
    print("清理完成:测试资产 / 免税额与税务计算记录 / 临时税码 / ca* 参数已清,税务档案已还原")

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
