#!/usr/bin/env python3
"""顶栏搜索 · 应用目录按公司开通行业过滤 端到端测试(只用标准库)

用法:python3 scripts/search-nav-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api),数据库容器 ai-erp-db 在本机。
可重复运行:临时改的公司行业在 finally 里还原。
说明:同 finance-alert-test.py,直接改库设置公司行业。
覆盖:
  ① 公司未设行业 → GET /search?scope=apps 返回各行业的应用(基线)
  ② 公司只开工程 → 不再返回生产制造 / 运输 / 酒店 / 餐饮等其他行业的应用(单据类与报表类都查),工程与通用应用仍在
  ③ 公司只开运输 → 工程应用消失,运输应用出现
  ④ 无权限的用户不因行业过滤而多看到应用(权限口径不变)
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0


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


def login(u):
    return ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"]


def apps(token, q):
    """按应用名搜索,返回名称集合"""
    return {a["nameZh"] for a in ok(call("GET", f"/search?q={urllib.parse.quote(q)}&scope=apps&limit=100", token))["apps"]}


def set_industries(org_id, values):
    arr = "ARRAY[" + ",".join(f"'{v}'" for v in values) + "]::text[]" if values else "ARRAY[]::text[]"
    sql(f"UPDATE \"Org\" SET industries = {arr} WHERE id = '{org_id}'")


# wangwu(财务)属「示例集团」,权限覆盖各行业,用他看目录(sysadmin 没有业务应用权限)
tok = login("wangwu")
company = ok(call("GET", "/auth/me", tok))["company"]["id"]
orig = sql(f"SELECT array_to_string(industries, ',') FROM \"Org\" WHERE id = '{company}'")
original = [x for x in orig.split(",") if x]
print(f"公司 {company} 原行业:{original or '(未设)'}")

# 业务例子:生产工单(制造单据)、缺料分析(制造报表)、车队看板(运输报表)、酒店经营指标(酒店报表)、项目看板(工程报表)、立项(工程单据)、库存查询(通用)
PROBES = {"生产工单": "mfg_doc", "缺料分析": "mfg_report", "车队看板": "logistics_report", "酒店经营指标": "hotel_report", "项目看板": "eng_report", "项目立项": "eng_doc", "库存查询": "common"}

try:
    print("① 公司未设行业:全部返回")
    set_industries(company, [])
    base = {q: apps(tok, q) for q in PROBES}
    for q, kind in PROBES.items():
        check(f"未设行业时能搜到「{q}」({kind})", any(q in n for n in base[q]), str(base[q]))

    print("② 公司只开工程:其他行业应用不再出现")
    set_industries(company, ["engineering"])
    eng = {q: apps(tok, q) for q in PROBES}
    for q, kind in PROBES.items():
        found = any(q in n for n in eng[q])
        if kind.startswith("eng") or kind == "common":
            check(f"只开工程时仍能搜到「{q}」({kind})", found, str(eng[q]))
        else:
            check(f"只开工程时搜不到「{q}」({kind})", not found, str(eng[q]))

    print("③ 公司只开运输:工程应用消失,运输应用出现")
    set_industries(company, ["logistics"])
    lg = {q: apps(tok, q) for q in PROBES}
    check("只开运输时搜到车队看板", any("车队看板" in n for n in lg["车队看板"]), str(lg["车队看板"]))
    check("只开运输时搜不到项目看板", not any("项目看板" in n for n in lg["项目看板"]), str(lg["项目看板"]))
    check("只开运输时搜不到项目立项", not any("项目立项" in n for n in lg["项目立项"]), str(lg["项目立项"]))
    check("只开运输时库存查询仍在(通用)", any("库存查询" in n for n in lg["库存查询"]), str(lg["库存查询"]))

    print("④ 权限口径不变:行业开通也不会让无权限用户多看到应用")
    set_industries(company, [])
    zs = login("zhangsan")  # 属于另一家(工程)公司,无制造 / 运输权限
    zs_apps = apps(zs, "看板") | apps(zs, "生产") | apps(zs, "缺料")
    check("普通员工搜不到无权限的车队看板 / 缺料分析", not any(("车队" in n or "缺料" in n) for n in zs_apps), str(zs_apps))
finally:
    set_industries(company, original)
    now = sql(f"SELECT array_to_string(industries, ',') FROM \"Org\" WHERE id = '{company}'")
    print(f"已还原公司行业:{now or '(未设)'}")

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
