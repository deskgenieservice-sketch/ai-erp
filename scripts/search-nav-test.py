#!/usr/bin/env python3
"""顶栏搜索 · 应用目录按公司开通的业务模块过滤 端到端测试(只用标准库)

用法:python3 scripts/search-nav-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api),数据库容器 ai-erp-db 在本机。
可重复运行:临时改的公司模块(Org.modules)在 finally 里还原。
说明:同 finance-alert-test.py,直接改库设置公司模块。
覆盖:
  ① 全部模块 → GET /search?scope=apps 返回各模块的应用(基线)
  ② 只开工程模块(+ 供应链)→ 不再返回生产 / 运输 / 酒店等其他模块的应用(单据类与报表类都查),工程与供应链应用仍在
  ③ 只开运输 → 工程与供应链应用消失,运输应用出现
  ④ 无模块 → 只剩常开应用
  ⑤ 无权限的用户不因模块过滤而多看到应用(权限口径不变)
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


ALL_MODULES = ["scm", "market", "payroll", "dorm", "eng_project", "eng_site", "eng_closeout", "eng_resources", "sales", "trade_intl",
               "bom", "mfg", "mfg_cost", "store", "retail", "catering", "hotel", "logistics"]
ENG_MODULES = ["scm", "eng_project", "eng_site", "eng_closeout", "eng_resources"]


def set_modules(org_id, values):
    arr = "ARRAY[" + ",".join(f"'{v}'" for v in values) + "]::text[]" if values else "ARRAY[]::text[]"
    sql(f"UPDATE \"Org\" SET modules = {arr} WHERE id = '{org_id}'")


# wangwu(财务)属「示例集团」,权限覆盖各行业,用他看目录(sysadmin 没有业务应用权限)
tok = login("wangwu")
company = ok(call("GET", "/auth/me", tok))["company"]["id"]
orig = sql(f"SELECT array_to_string(modules, ',') FROM \"Org\" WHERE id = '{company}'")
original = [x for x in orig.split(",") if x]
print(f"公司 {company} 原模块:{original or '(无)'}")

# 业务例子:生产工单(制造单据)、缺料分析(制造报表)、车队看板(运输报表)、酒店经营指标(酒店报表)、项目看板(工程报表)、立项(工程单据)、库存查询(供应链,工程依赖它)
PROBES = {"生产工单": "mfg_doc", "缺料分析": "mfg_report", "车队看板": "logistics_report", "酒店经营指标": "hotel_report", "项目看板": "eng_report", "项目立项": "eng_doc", "库存查询": "common"}

try:
    print("① 公司开通全部模块:全部返回")
    set_modules(company, ALL_MODULES)
    base = {q: apps(tok, q) for q in PROBES}
    for q, kind in PROBES.items():
        check(f"全部模块时能搜到「{q}」({kind})", any(q in n for n in base[q]), str(base[q]))

    print("② 公司只开工程模块(+ 依赖的供应链):其他模块应用不再出现")
    set_modules(company, ENG_MODULES)
    eng = {q: apps(tok, q) for q in PROBES}
    for q, kind in PROBES.items():
        found = any(q in n for n in eng[q])
        if kind.startswith("eng") or kind == "common":
            check(f"只开工程时仍能搜到「{q}」({kind})", found, str(eng[q]))
        else:
            check(f"只开工程时搜不到「{q}」({kind})", not found, str(eng[q]))

    print("③ 公司只开运输:工程应用消失,运输应用出现")
    set_modules(company, ["logistics"])
    lg = {q: apps(tok, q) for q in PROBES}
    check("只开运输时搜到车队看板", any("车队看板" in n for n in lg["车队看板"]), str(lg["车队看板"]))
    check("只开运输时搜不到项目看板", not any("项目看板" in n for n in lg["项目看板"]), str(lg["项目看板"]))
    check("只开运输时搜不到项目立项", not any("项目立项" in n for n in lg["项目立项"]), str(lg["项目立项"]))
    check("只开运输(没开供应链)时搜不到库存查询", not any("库存查询" in n for n in lg["库存查询"]), str(lg["库存查询"]))

    print("④ 只有常开功能:模块应用都不出现,常开应用照常")
    set_modules(company, [])
    core = apps(tok, "看板") | apps(tok, "库存") | apps(tok, "凭证")
    check("无模块时搜不到车队看板 / 库存查询", not any(("车队看板" in n or "库存查询" in n) for n in core), str(core))
    check("无模块时凭证管理仍在(常开)", any("凭证" in n for n in core), str(core))

    print("⑤ 权限口径不变:模块开通也不会让无权限用户多看到应用")
    set_modules(company, ALL_MODULES)
    zs = login("zhangsan")  # 属于另一家(工程)公司,无制造 / 运输权限
    zs_apps = apps(zs, "看板") | apps(zs, "生产") | apps(zs, "缺料")
    check("普通员工搜不到无权限的车队看板 / 缺料分析", not any(("车队" in n or "缺料" in n) for n in zs_apps), str(zs_apps))
finally:
    set_modules(company, original)
    now = sql(f"SELECT array_to_string(modules, ',') FROM \"Org\" WHERE id = '{company}'")
    print(f"已还原公司模块:{now or '(无)'}")

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
