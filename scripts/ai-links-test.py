#!/usr/bin/env python3
"""AI 助手受控站内链接 · 服务端端到端测试(只用标准库)

用法:python3 scripts/ai-links-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api),已 pnpm db:seed(演示用户 Demo@123),数据库容器 ai-erp-db 在本机。
可选:.tmp/search-docs-baseline.json(重构前 GET /search?scope=docs 的结果快照,由 .tmp/search-baseline.py 生成),
      有则逐条比对「重构前后一致」,没有则只做自洽检查。
覆盖:
  ① GET /search/resolve-doc:本人能解析出 route;跨公司 / 无关用户 404;不存在 404;参数非法 400
  ② 解析口径与检索一致:各用户在检索里搜得到的单据 = resolve-doc 返回 200 的单据(共享可见性函数)
  ③ POST /ai/chat/stream 请求体校验:候选超量(11 条)/ 非法 key 被 400;正常候选 200
  ④ 单据可见性抽成共享函数后,GET /search?scope=docs 的结果与重构前一致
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
        with urllib.request.urlopen(req, timeout=120) as r:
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


def resolve(token, doc_type, doc_id):
    q = urllib.parse.urlencode({"docType": doc_type, "docId": doc_id})
    return call("GET", f"/search/resolve-doc?{q}", token)


def owned_doc(username, doc_type="expense_claim"):
    """取某用户经手(ownerIds 含他)的一张单据"""
    row = sql(f"SELECT s.\"docType\", s.\"docId\", s.\"docNo\" FROM \"SearchIndex\" s JOIN \"User\" u ON u.username = '{username}' "
              f"WHERE s.\"docType\" = '{doc_type}' AND u.id = ANY(s.\"ownerIds\") ORDER BY s.\"updatedAt\" DESC LIMIT 1")
    t, i, n = row.split("|")
    return t, i, n


# zhangsan 属示例国际工程公司,zhaoliu 属示例国际贸易公司;各取一张自己经手的单据
zs, zl = login("zhangsan"), login("zhaoliu")
zs_type, zs_id, zs_no = owned_doc("zhangsan")
zl_type, zl_id, zl_no = owned_doc("zhaoliu")
print(f"张三单据 {zs_no},赵六单据 {zl_no}")

print("① resolve-doc 解析与鉴权")
r = ok(resolve(zs, zs_type, zs_id))
check("本人能解析自己的单据,返回 route / docNo / title", bool(r.get("route")) and r.get("docNo") == zs_no and bool(r.get("title")), str(r))
check("route 指向该单据", zs_id in r["route"], r["route"])
status, _ = resolve(zl, zs_type, zs_id)
check("无关且无权限的用户(别家公司)404", status == 404, str(status))
status, _ = resolve(zs, zl_type, zl_id)
check("别家公司的单据 404(张三看赵六的)", status == 404, str(status))
check("本人看自己公司的单据仍可解析(赵六)", resolve(zl, zl_type, zl_id)[0] == 200)
check("不存在的单据 404", resolve(zs, "expense_claim", "no-such-doc-id")[0] == 404)
check("不存在的单据类型 404", resolve(zs, "no_such_type", zs_id)[0] == 404)
_, b404 = resolve(zl, zs_type, zs_id)
_, bnone = resolve(zl, "expense_claim", "no-such-doc-id")
check("无权与不存在返回同样的错误体(不可探测)", b404.get("code") == bnone.get("code") and b404.get("message") == bnone.get("message"), f"{b404} / {bnone}")
check("未登录 401", call("GET", f"/search/resolve-doc?docType={zs_type}&docId={zs_id}")[0] == 401)
check("缺参数 400", call("GET", "/search/resolve-doc?docType=expense_claim", zs)[0] == 400)
check("docType 含非法字符 400", resolve(zs, "a b;drop", zs_id)[0] == 400)
check("docId 超长 400", resolve(zs, zs_type, "x" * 65)[0] == 400)
check("注入式 docId 不报错只是 404", resolve(zs, zs_type, "' OR 1=1 --")[0] == 404)

print("② 解析口径与检索一致(共享可见性函数)")
for user, tok in [("zhangsan", zs), ("zhaoliu", zl), ("wangwu", login("wangwu")), ("lisi", login("lisi"))]:
    docs = ok(call("GET", f"/search?q={urllib.parse.quote('BX2026')}&scope=docs&limit=12", tok))["docs"]
    bad = [d["docNo"] for d in docs if resolve(tok, d["docType"], d["docId"])[0] != 200]
    check(f"{user}:检索到的 {len(docs)} 张单据全部可解析", not bad, str(bad))
# 反向:库里随机抽的单据,解析 200 ⇔ 检索能搜到(按单号精确搜)
sample = sql("SELECT \"docType\" || '|' || \"docId\" || '|' || \"docNo\" FROM \"SearchIndex\" WHERE \"docNo\" IS NOT NULL ORDER BY md5(\"docId\") LIMIT 6").split("\n")
for user, tok in [("zhangsan", zs), ("zhaoliu", zl)]:
    mism = []
    for line in sample:
        t, i, n = line.split("|")
        found = any(d["docId"] == i for d in ok(call("GET", f"/search?q={urllib.parse.quote(n)}&scope=docs&limit=20", tok))["docs"])
        if found != (resolve(tok, t, i)[0] == 200):
            mism.append(n)
    check(f"{user}:抽样 {len(sample)} 张单据「能搜到 ⇔ 能解析」", not mism, str(mism))

print("③ /ai/chat/stream 候选校验")
msgs = [{"role": "user", "content": "财务预警在哪里?"}]
nav = lambda n: [{"key": f"n{i:08x}", "label": f"功能{i}", "crumb": "财务 > 预警"} for i in range(n)]
doc = lambda n: [{"docType": "expense_claim", "docId": f"id{i}", "docNo": f"BX{i}", "title": f"单据{i}"} for i in range(n)]


def stream_status(body):
    """只看状态码(POST 成功是 201,SSE 流):成功时读到首批数据即断开,不等模型答完"""
    req = urllib.request.Request(API + "/ai/chat/stream", data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {zs}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            r.read(1)
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


check("11 条功能候选 400", stream_status({"messages": msgs, "navCandidates": nav(11)}) == 400)
check("11 条单据候选 400", stream_status({"messages": msgs, "docCandidates": doc(11)}) == 400)
check("功能候选 key 含路径字符 400", stream_status({"messages": msgs, "navCandidates": [{"key": "/admin/x", "label": "x"}]}) == 400)
check("单据候选 docType 非法 400", stream_status({"messages": msgs, "docCandidates": [{"docType": "a b", "docId": "1", "title": "t"}]}) == 400)
check("单据候选 docId 超长 400", stream_status({"messages": msgs, "docCandidates": [{"docType": "expense_claim", "docId": "x" * 65, "title": "t"}]}) == 400)
check("10 条候选(上限)通过", stream_status({"messages": msgs, "navCandidates": nav(10), "docCandidates": doc(10)}) in (200, 201))
check("超长文本被截断而不是报错", stream_status({"messages": msgs, "navCandidates": [{"key": "a", "label": "长" * 500, "crumb": "长" * 500}]}) in (200, 201))
check("不带候选(旧客户端)通过", stream_status({"messages": msgs}) in (200, 201))

print("④ 单据可见性重构前后 /search?scope=docs 结果一致")
base_path = os.path.join(ROOT, ".tmp/search-docs-baseline.json")
if os.path.exists(base_path):
    base = json.load(open(base_path))
    toks = {}
    for key, expected in base.items():
        user, kw = key.split("|")
        toks.setdefault(user, login(user))
        got = [f"{d['docType']}:{d['docId']}" for d in ok(call("GET", f"/search?q={urllib.parse.quote(kw)}&scope=docs&limit=100", toks[user]))["docs"]]
        check(f"{user}「{kw}」重构前 {len(expected)} 条 = 重构后 {len(got)} 条且内容一致", got == expected, f"{len(expected)} vs {len(got)}")
else:
    print("  (无 .tmp/search-docs-baseline.json,跳过与重构前对比)")

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
