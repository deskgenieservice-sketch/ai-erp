#!/usr/bin/env python3
"""行业包后端拦截测试(只用标准库)。

规则:单据标了所属行业(工程 / 贸易)时,当前公司须开通该行业才能新建、提交、下推;
公司没设行业 = 全部开通;管理员选「全部公司」不限制;供应链、财务等通用单据不受影响。

用法:python3 scripts/industry-pack-test.py [API地址]
前提:演示数据(HQ 示例国际工程 = 工程、TRDCO 示例国际贸易 = 贸易、GROUP 集团 = 未设行业)。只读,不改数据。
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0


def call(method, path, token, company=None):
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {token}", **({"X-Company": company} if company else {})}
    req = urllib.request.Request(API + path, method=method, headers=headers)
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


req = urllib.request.Request(API + "/auth/login", data=json.dumps({"username": "admin", "password": "Demo@123"}).encode(), method="POST", headers={"Content-Type": "application/json"})
with urllib.request.urlopen(req) as r:
    admin = json.load(r)["data"]["token"]

org = {code: sql(f"SELECT id FROM \"Org\" WHERE code = '{code}'") for code in ["HQ", "TRDCO", "GROUP", "CTMFG"]}
check("演示公司齐全(HQ / TRDCO / GROUP)", all(org.values()), org)
check("HQ 只开通工程、TRDCO 只开通贸易", sql(f"SELECT industries::text FROM \"Org\" WHERE id = '{org['HQ']}'") == "{engineering}"
      and sql(f"SELECT industries::text FROM \"Org\" WHERE id = '{org['TRDCO']}'") == "{trade}")

print("① 工程公司")
s, r = call("GET", "/biz/quotation/defaults", admin, org["HQ"])
check("工程公司不能新建销售报价(贸易专属)", s == 403 and "未开通" in str(r.get("message")), (s, r.get("message")))
check("工程公司不能新建销售退货(贸易专属)", call("GET", "/biz/sales_return/defaults", admin, org["HQ"])[0] == 403)
check("工程公司可新建业主计量", call("GET", "/biz/owner_measurement/defaults", admin, org["HQ"])[0] == 200)
check("工程公司可新建采购订单(供应链通用)", call("GET", "/biz/purchase_order/defaults", admin, org["HQ"])[0] == 200)
check("工程公司可新建付款单(财务通用)", call("GET", "/biz/payment/defaults", admin, org["HQ"])[0] == 200)

print("② 贸易公司")
check("贸易公司不能新建主合同(工程专属)", call("GET", "/biz/main_contract/defaults", admin, org["TRDCO"])[0] == 403)
check("贸易公司可新建销售合同", call("GET", "/biz/sales_contract/defaults", admin, org["TRDCO"])[0] == 200)

print("③ 制造企业(销售侧单据贸易与制造共用)")
check("制造企业可新建销售合同 / 发货单 / 报价", all(call("GET", f"/biz/{d}/defaults", admin, org["CTMFG"])[0] == 200 for d in ["sales_contract", "delivery_note", "quotation"]))
check("制造企业不能新建工程主合同", call("GET", "/biz/main_contract/defaults", admin, org["CTMFG"])[0] == 403)

print("④ 不限制的情况")
check("集团(未设行业 = 全部开通)两类都能建", call("GET", "/biz/quotation/defaults", admin, org["GROUP"])[0] == 200 and call("GET", "/biz/main_contract/defaults", admin, org["GROUP"])[0] == 200)
check("管理员「全部公司」不限制", call("GET", "/biz/quotation/defaults", admin)[0] == 200)
check("已有单据照常可查看(工程公司查报价列表)", call("GET", "/biz/quotation", admin, org["HQ"])[0] == 200)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
