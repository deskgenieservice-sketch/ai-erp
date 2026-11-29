#!/usr/bin/env python3
"""AI 审核「系统核对」+ 采纳统计 + 使用统计 + 备用模型 端到端测试(只用标准库)。

覆盖:
  ① 采购订单比价:单价比最近采购均价高 → 黄色提示;与历史一致 → 绿色
  ② 发货单:库存不足 → 红色;客户在关注名单 → 黄色
  ③ 权限:看不到单据的人取不到核对结果;使用统计只给 AI 配置管理员
  ④ 采纳统计:审核建议填入意见 / 填单确认 → 计入 /ai/usage
  ⑤ 备用模型:主模型地址不可用时自动改走备用(需要 GB10 在线,否则跳过);结束后恢复原设置
  ⑥ AI 审核提示带上系统核对(需要 GB10 在线,否则跳过):调用记录里有该单据的 review

用法:python3 scripts/ai-review-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,数据库容器 ai-erp-db 在本机。可重复运行:测试单据用完即删,改过的设置与往来单位会恢复。
"""
import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PWD = "Demo@123"
passed, failed, skipped = 0, 0, 0


# 11-28 权限分层后建 / 停用仓库需「供应链设置」(scm:settings),准备数据用 admin
def call(method, path, token=None, body=None, timeout=60):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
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


def skip(name, why):
    global skipped
    skipped += 1
    print(f"  - 跳过 {name}({why})")


def sql(statement):
    env = open(os.path.join(ROOT, "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["sunjiu", "zhengshiyi", "zhangsan", "admin", "wangwu"]}


def facts(doc_type, doc_id, user="sunjiu"):
    return call("POST", "/ai/review-facts", T[user], {"docType": doc_type, "docId": doc_id})


def create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]


partners = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/partners", T["sunjiu"]))}
cleanup = []

try:
    print("① 采购订单比价")
    # 取最近一张已审批采购订单里的物料,算它最近 3 次的不含税本位币均价
    row = sql("SELECT l.\"itemId\" FROM \"PurchaseOrderLine\" l JOIN \"PurchaseOrder\" o ON o.id = l.\"docId\" WHERE o.status = 'approved' AND l.qty > 0 ORDER BY o.\"docDate\" DESC LIMIT 1")
    if not row:
        skip("采购比价", "库里没有已审批采购订单,先跑 trade-test.py")
    else:
        item = row
        avg = float(sql(f"SELECT AVG(u) FROM (SELECT l.\"netAmount\" / l.qty * o.rate AS u FROM \"PurchaseOrderLine\" l JOIN \"PurchaseOrder\" o ON o.id = l.\"docId\" WHERE o.status = 'approved' AND l.\"itemId\" = '{item}' AND l.qty > 0 ORDER BY o.\"docDate\" DESC LIMIT 3) t"))
        project = sql("SELECT id FROM \"Project\" WHERE code = 'PJ20260001'")
        po = create("purchase_order", "sunjiu", {"supplierId": partners["S-CN-001"], "projectId": project, "currency": "CNY", "rate": 1, "taxInclusive": False,
                                                 "lines": [{"itemId": item, "qty": 1, "price": round(avg * 3, 2)}]})
        cleanup.append(("purchase_order", po))
        f = ok(facts("purchase_order", po))
        check("单价是历史均价 3 倍 → 黄色提示「高 …%」", any(x["level"] == "warn" and "高" in x["zh"] for x in f), f)
        d = ok(call("GET", f"/biz/purchase_order/{po}", T["sunjiu"]))
        ok(call("PUT", f"/biz/purchase_order/{po}", T["sunjiu"], {**d, "lines": [{**d["lines"][0], "price": round(avg, 4)}]}))
        f = ok(facts("purchase_order", po))
        check("单价与历史一致 → 绿色「未见明显偏高」", any(x["level"] == "ok" and "未见明显偏高" in x["zh"] for x in f) and not any(x["level"] == "warn" and "高" in x["zh"] for x in f), f)
        s, _ = facts("purchase_order", po, "zhengshiyi")
        check("库管员(无采购订单查看权)取不到核对结果", s in (403, 404), s)

    print("② 发货单:库存不足 + 客户关注名单")
    wh = ok(call("POST", "/masterdata/admin/warehouse", T["admin"], {"code": "", "nameZh": f"核对测试空仓{random.randint(1000, 9999)}", "nameEn": "Review test WH"}))["id"]
    any_item = sql("SELECT id FROM \"Item\" WHERE \"isActive\" ORDER BY code LIMIT 1")
    customer = partners["C-NG-001"]
    old_risk = sql(f"SELECT \"riskLevel\" FROM \"Partner\" WHERE id = '{customer}'")
    sql(f"UPDATE \"Partner\" SET \"riskLevel\" = 'watch' WHERE id = '{customer}'")
    try:
        dn = create("delivery_note", "sunjiu", {"customerId": customer, "warehouseId": wh, "currency": "USD", "rate": 7.1,
                                                "lines": [{"itemId": any_item, "qty": 5, "price": 10}]})
        cleanup.append(("delivery_note", dn))
        f = ok(facts("delivery_note", dn))
        check("空仓发货 → 红色「库存不足」且排在最前", f and f[0]["level"] == "risk" and "库存不足" in f[0]["zh"], f)
        check("客户在关注名单 → 黄色提示", any(x["level"] == "warn" and "关注名单" in x["zh"] for x in f), f)
    finally:
        sql(f"UPDATE \"Partner\" SET \"riskLevel\" = '{old_risk}' WHERE id = '{customer}'")
        sql(f"UPDATE \"Warehouse\" SET \"isActive\" = false WHERE id = '{wh}'")

    print("③④ 采纳统计 + 使用统计权限")
    before = ok(call("GET", "/ai/usage", T["admin"]))
    adopted0 = next((k["adopted"] for k in before["kinds"] if k["kind"] == "review"), 0)
    target = cleanup[0] if cleanup else ("delivery_note", dn)
    ok(call("POST", "/ai/adopt", T["sunjiu"], {"kind": "review", "docType": target[0], "docId": target[1]}))
    after = ok(call("GET", "/ai/usage", T["admin"]))
    adopted1 = next((k["adopted"] for k in after["kinds"] if k["kind"] == "review"), 0)
    check("审核建议采纳 +1", adopted1 == adopted0 + 1, f"{adopted0} → {adopted1}")
    check("普通员工看不到使用统计", call("GET", "/ai/usage", T["zhangsan"])[0] == 403)
    s, _ = call("POST", "/ai/adopt", T["zhengshiyi"], {"kind": "review", "docType": target[0], "docId": target[1]})
    check("看不到单据的人不能记采纳", s in (403, 404), s)

    print("⑤⑥ 备用模型 / AI 审核带核对(需要 GB10)")
    saved = sql("SELECT value::text FROM \"Setting\" WHERE key = 'ai'")
    cfg = json.loads(saved) if saved else {}
    gb10 = cfg.get("baseUrl") or ""
    alive = False
    if gb10:
        try:
            urllib.request.urlopen(gb10.rstrip("/") + "/models", timeout=5)
            alive = True
        except Exception:
            alive = False
    if not alive:
        skip("备用模型切换", "主模型(GB10)不在线")
        skip("AI 审核提示带核对", "主模型(GB10)不在线")
    else:
        try:
            ok(call("PUT", "/ai/settings", T["admin"], {
                "provider": "custom", "baseUrl": "http://127.0.0.1:9/v1", "model": cfg.get("model"), "disableThinking": True,
                "fallback": {"enabled": True, "provider": "gb10", "baseUrl": gb10, "model": cfg.get("model"), "disableThinking": True},
            }))
            st = ok(call("GET", "/ai/status", T["admin"]))
            check("状态里能看到备用模型", st.get("fallback", {}).get("enabled") is True, st.get("fallback"))
            t0 = time.time()
            s, r = call("POST", "/ai/test", T["admin"], timeout=200)
            check("主模型不可用 → 连接测试仍成功(走备用)", s in (200, 201), r)
            last = sql("SELECT endpoint || ',' || ok FROM \"AiCallLog\" WHERE kind = 'test' ORDER BY \"createdAt\" DESC LIMIT 2")
            check("调用记录:主模型失败一条 + 备用成功一条", "fallback,t" in last and "primary,f" in last, last)
            print(f"    (备用调用耗时 {time.time() - t0:.1f}s)")
        finally:
            sql("UPDATE \"Setting\" SET value = '" + saved.replace("'", "''") + "'::jsonb WHERE key = 'ai'")
        st = ok(call("GET", "/ai/status", T["admin"]))
        check("设置已恢复为原主模型", st.get("baseUrl") == gb10, st.get("baseUrl"))
        if cleanup:
            dt, did = cleanup[0]
            s, r = call("POST", "/ai/review", T["sunjiu"], {"docType": dt, "docId": did}, timeout=200)
            logged = sql(f"SELECT count(*) FROM \"AiCallLog\" WHERE kind = 'review' AND \"docId\" = '{did}' AND ok")
            check("AI 审核返回结果并记录调用(带单据)", s in (200, 201) and int(logged) >= 1, f"{s} {logged}")
finally:
    for dt, did in cleanup:
        call("DELETE", f"/biz/{dt}/{did}", T["sunjiu"])

print(f"\n通过 {passed},失败 {failed},跳过 {skipped}")
sys.exit(1 if failed else 0)
