#!/usr/bin/env python3
"""业务模块开关测试(只用标准库)。

规则(docs/ARCHITECTURE.md §18):单据标了所属模块(DocDef.module)时,当前公司须开通该模块才能新建、提交、下推;
常开部分(财务、OA 等)不受影响;管理员「全部公司」不限制;已有单据照常可查看。
公司模块存 Org.modules,保存时自动补齐依赖;新建不传模块 = 按行业推荐;修改不传 = 保持不变。

用法:python3 scripts/module-test.py [API地址]
前提:演示数据(HQ 示例国际工程、TRDCO 示例国际贸易、CTMFG 示例制造、GROUP 集团),已执行迁移 20261127300000_biz_modules。
可重复运行:测试公司固定编码 MODTEST(没有就建,有就复用;公司带帐套删不掉,所以不删)。
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0


def call(method, path, token, company=None, body=None):
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {token}", **({"X-Company": company} if company else {})}
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    return r.stdout.strip()


def login(username):
    s, r = call("POST", "/auth/login", "", body={"username": username, "password": "Demo@123"})
    return r["data"]["token"]


def defaults(doc, company=None):
    return call("GET", f"/biz/{doc}/defaults", admin, company)[0]


def modules_of(org_id):
    return set(x for x in sql(f"SELECT array_to_string(modules, ',') FROM \"Org\" WHERE id = '{org_id}'").split(",") if x)


admin = login("admin")
org = {code: sql(f"SELECT id FROM \"Org\" WHERE code = '{code}'") for code in ["HQ", "TRDCO", "GROUP", "CTMFG"]}
check("演示公司齐全(HQ / TRDCO / CTMFG / GROUP)", all(org.values()), org)

print("① 模块目录")
s, r = call("GET", "/iam/orgs/biz-modules", admin)
cat = r.get("data") or {}
keys = [m["key"] for m in cat.get("modules", [])]
check("目录接口返回模块与行业推荐", s == 200 and len(keys) == 20 and len(cat.get("industries", [])) == 8, (s, keys))
check("依赖声明完整(餐饮依赖门店与配方)", next(m for m in cat["modules"] if m["key"] == "catering")["requires"] == ["store", "bom"])

print("② 存量公司迁移后可见范围不变")
check("HQ 含工程四个模块 + 供应链", {"eng_project", "eng_site", "eng_closeout", "eng_resources", "scm"} <= modules_of(org["HQ"]), modules_of(org["HQ"]))
check("TRDCO 没有工程模块,有销售与外贸", "eng_project" not in modules_of(org["TRDCO"]) and {"sales", "trade_intl"} <= modules_of(org["TRDCO"]))
check("集团 GROUP 全部模块", modules_of(org["GROUP"]) == set(keys), modules_of(org["GROUP"]))

print("③ 单据拦截")
s, r = call("GET", "/biz/quotation/defaults", admin, org["HQ"])
check("工程公司不能新建销售报价,提示所缺模块", s == 403 and "未开通" in str(r.get("message")) and "销售" in str(r.get("message")), (s, r.get("message")))
check("工程公司不能新建销售退货", defaults("sales_return", org["HQ"]) == 403)
check("工程公司可新建业主计量 / 施工日志 / 质保金退还", all(defaults(d, org["HQ"]) == 200 for d in ["owner_measurement", "construction_log", "retention_release"]))
check("工程公司可新建采购订单(供应链)与付款单(常开)", defaults("purchase_order", org["HQ"]) == 200 and defaults("payment", org["HQ"]) == 200)
check("贸易公司不能新建主合同、能新建销售合同", defaults("main_contract", org["TRDCO"]) == 403 and defaults("sales_contract", org["TRDCO"]) == 200)
check("制造公司能新建销售合同 / 发货 / 报价 / BOM,不能建主合同",
      all(defaults(d, org["CTMFG"]) == 200 for d in ["sales_contract", "delivery_note", "quotation", "bom"]) and defaults("main_contract", org["CTMFG"]) == 403)
check("管理员「全部公司」不限制", defaults("quotation") == 200 and defaults("main_contract") == 200)
check("已有单据照常可查看(工程公司查报价列表)", call("GET", "/biz/quotation", admin, org["HQ"])[0] == 200)

print("④ 新建公司:按行业推荐 + 补依赖")
test_id = sql("SELECT id FROM \"Org\" WHERE code = 'MODTEST'")
base = {"code": "MODTEST", "nameZh": "模块测试公司", "nameEn": "Module Test Co.", "type": "company", "parentId": None, "leaderId": None, "sort": 99}
if not test_id:
    s, r = call("POST", "/iam/orgs", admin, body={**base, "industries": ["catering"]})
    check("新建公司成功", s in (200, 201), (s, r))
    test_id = r["data"]["id"]
    check("不传模块 = 按行业推荐并补依赖(餐饮 → 餐饮 + 零售 + 门店 + 配方 + 供应链 + 车辆 + 考勤 + 工资)",
          modules_of(test_id) == {"catering", "retail", "store", "bom", "scm", "vehicle", "attendance", "payroll"}, modules_of(test_id))
    check("新公司自动建默认帐套", sql(f"SELECT count(*) FROM \"AccountBook\" WHERE \"companyId\" = '{test_id}'") == "1")
else:
    print("  (MODTEST 已存在,复用)")

print("⑤ 调整模块")
s, r = call("PUT", f"/iam/orgs/{test_id}", admin, body={**base, "industries": ["engineering"], "modules": ["eng_site"]})
check("只勾现场管理 → 自动补上工程项目经营与供应链", s == 200 and modules_of(test_id) == {"eng_site", "eng_project", "scm"}, (s, modules_of(test_id)))
check("开通后可新建施工日志、主合同", defaults("construction_log", test_id) == 200 and defaults("main_contract", test_id) == 200)
check("停用的门店模块不能新建日结单,但列表可查", defaults("daily_settlement", test_id) == 403 and call("GET", "/biz/daily_settlement", admin, test_id)[0] == 200)
check("竣工与质保金没勾 → 不能新建竣工结算", defaults("final_settlement", test_id) == 403)
s, _ = call("PUT", f"/iam/orgs/{test_id}", admin, body={**base, "industries": ["engineering"], "nameZh": "模块测试公司(改名)"})
check("修改不传模块 = 模块保持不变", s == 200 and modules_of(test_id) == {"eng_site", "eng_project", "scm"}, modules_of(test_id))
s, _ = call("PUT", f"/iam/orgs/{test_id}", admin, body={**base, "industries": ["general"], "modules": []})
check("模块全部去掉 → 只剩常开:付款单可建,采购订单不能建",
      s == 200 and modules_of(test_id) == set() and defaults("payment", test_id) == 200 and defaults("purchase_order", test_id) == 403, modules_of(test_id))
s, r = call("PUT", f"/iam/orgs/{test_id}", admin, body={**base, "industries": [], "modules": ["no_such_module"]})
check("未知模块 key 拒绝(400)", s == 400, (s, r.get("message")))
s, r = call("PUT", f"/iam/orgs/{test_id}", admin, body={**base, "industries": ["nope"]})
check("未知行业 key 拒绝(400)", s == 400, (s, r.get("message")))
audit = sql("SELECT detail::text FROM \"AuditLog\" WHERE action = 'iam.org.update' AND target = 'org:" + test_id + "' AND detail::text LIKE '%modulesRemoved%' ORDER BY \"createdAt\" DESC LIMIT 1")
check("模块变化写进审计(增减明细)", "modulesRemoved" in audit, audit[:200])

print("⑥ 部门不保存模块;登录信息带模块")
dept = sql(f"SELECT id FROM \"Org\" WHERE code = 'MODTEST-D'")
dept_body = {"code": "MODTEST-D", "nameZh": "测试部门", "nameEn": "Test Dept", "type": "dept", "parentId": test_id, "leaderId": None, "sort": 0, "modules": ["scm"], "industries": ["trade"]}
s, r = call("PUT", f"/iam/orgs/{dept}", admin, body=dept_body) if dept else call("POST", "/iam/orgs", admin, body=dept_body)
dept = dept or (r.get("data") or {}).get("id")
check("部门的模块、行业都不保存", s in (200, 201) and modules_of(dept) == set() and sql(f"SELECT cardinality(industries) FROM \"Org\" WHERE id = '{dept}'") == "0", (s, r.get("message")))
me = call("GET", "/auth/me", login("zhangsan"))[1]["data"]
check("员工 /auth/me 的当前公司带 modules", isinstance(me["company"].get("modules"), list) and "eng_project" in me["company"]["modules"], me.get("company"))

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
