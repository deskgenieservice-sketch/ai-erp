#!/usr/bin/env python3
"""资产变更单端到端测试(只用标准库)

用法:python3 scripts/asset-change-test.py [API地址]
前提:已执行 pnpm db:seed(含 1603 / 6701 科目与 asset_change 审批流),server 已启动。可重复运行。
覆盖:卡片 → 变更单下推 → 审批回写 → 自动凭证 → 分段折旧(Python 里复写一遍算法给期望值,不硬编码)
      变更 1 追加原值 + 延长年限;变更 2 计提减值;变更 3 跨项目调拨;校验;变更后处置。
      ⑦ 另一张卡片:部分处置(按调减额 / 生效前原值比例终止确认累计折旧与减值)、减值转回(财务设置 allowImpairmentReversal)。
说明:不生成折旧凭证,直接看 /finance/assets/register 的各期数;生效期间取库里最晚折旧凭证期间之后,
      卡片入账日期相应放在其前 14 个月。结束时作废本次所有凭证、资产处置,不影响其他数据。
"""
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
passed, failed = 0, 0
created_vouchers = set()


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


# ---------------- 分段折旧算法(与 assets.ts 一一对应,金额单位:分) ----------------
def add_months(p, n):
    t = int(p[:4]) * 12 + int(p[5:7]) - 1 + n
    return f"{t // 12}-{t % 12 + 1:02d}"


def months_between(a, b):
    return (int(b[:4]) - int(a[:4])) * 12 + int(b[5:7]) - int(a[5:7])


def rnd(x):
    # 与 JS Math.round 一致(正数四舍五入)
    return int(x + 0.5)


def make_seg(frm, start, cost, salvage, life, accum0, done0, impair):
    months = max(0, life - done0)
    depreciable = max(0, rnd(cost * (1 - salvage / 100)) - accum0 - impair)
    return dict(frm=frm, start=start, cost=cost, impair=impair, accum0=accum0, done0=done0, months=months,
                depreciable=depreciable, monthly=rnd(depreciable / months) if months else 0)


def done_in(s, p):
    return min(max(months_between(s["start"], p) + 1, 0), s["months"])


def accum_in(s, p):
    n = done_in(s, p)
    return s["accum0"] + (s["depreciable"] if n == s["months"] else s["monthly"] * n)


def off_amounts(cost, accum, impair, reduce):
    if not reduce or not cost:
        return 0, 0
    ratio = reduce / cost
    return rnd(accum * ratio), rnd(impair * ratio)


def segments(card, changes):
    salvage, life = card["salvage"], card["life"]
    s = make_seg("", card["start"], card["cost"], salvage, life, 0, 0, 0)
    out, done = [s], 0
    for c in changes:
        before = add_months(c["eff"], -1)
        accum = accum_in(s, before)
        done += done_in(s, before)
        salvage = c.get("salvage", salvage)
        life = c.get("life", life)
        start = max(c["eff"], s["start"])
        # 部分处置:按 调减额 / 生效前原值 比例分别四舍五入终止确认累计折旧与减值
        reduce = c.get("reduce", 0)
        off_a, off_i = off_amounts(s["cost"], accum, s["impair"], reduce)
        s = make_seg(c["eff"], start, s["cost"] - reduce + c.get("add", 0), salvage, life, accum - off_a, done,
                     s["impair"] - off_i + c.get("impair", 0) - c.get("reversal", 0))
        out.append(s)
    return out


def seg_at(segs, p):
    return [s for s in segs if s["frm"] <= p][-1]


def dep_for(segs, p):
    s = seg_at(segs, p)
    k = months_between(s["start"], p)
    if not s["months"] or k < 0 or k >= s["months"]:
        return 0
    return (s["depreciable"] - s["monthly"] * (s["months"] - 1)) if k == s["months"] - 1 else s["monthly"]


def accum_to(segs, p):
    return accum_in(seg_at(segs, p), p)


def months_done_to(segs, p):
    s = seg_at(segs, p)
    return s["done0"] + done_in(s, p)


def net_at(segs, p):
    s = seg_at(segs, p)
    return s["cost"] - accum_to(segs, p) - s["impair"]


# ---------------- 接口封装 ----------------
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["wangwu", "qianqi"]}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}
eng = [p for p in ok(call("GET", "/masterdata/projects", T["wangwu"])) if p["kind"] == "engineering"]
P1, P2 = eng[0]["id"], eng[1]["id"]


def approve_all(doc_type, doc_id):
    for _ in range(5):
        moved = False
        for u in ["qianqi", "wangwu"]:
            st, d = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            task = d["data"]["actions"]["approveTaskId"] if st == 200 else None
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def get_doc(doc_type, doc_id):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T["wangwu"]))


def new_change(asset_id, body):
    """从卡片下推建变更单(草稿)"""
    d = ok(call("POST", f"/biz/fixed_asset/{asset_id}/push/asset_change", T["wangwu"], {}))
    d.update({"deptId": orgs["FIN"], "rate": 1, "reason": "测试变更", **body})
    d.pop("_source", None)
    st, res = call("POST", "/biz/asset_change", T["wangwu"], {**d, "_source": {"type": "fixed_asset", "id": asset_id}})
    return st, res


def draft(asset_id, body):
    st, res = new_change(asset_id, body)
    if st >= 400:
        raise RuntimeError(f"建变更单失败 {st}: {res.get('message')}")
    return res["data"]["id"]


def submit(doc_id):
    return call("POST", f"/biz/asset_change/{doc_id}/submit", T["wangwu"], {})


def run_change(asset_id, body):
    doc_id = draft(asset_id, body)
    ok(submit(doc_id))
    approve_all("asset_change", doc_id)
    doc = get_doc("asset_change", doc_id)
    return doc_id, doc


def vouchers_of(keyword, wait=True):
    """凭证由审批完成事件异步生成,最多轮询 10 秒"""
    for _ in range(20 if wait else 1):
        items = [v for v in ok(call("GET", f"/finance/vouchers?keyword={urllib.parse.quote(keyword)}&pageSize=50", T["wangwu"]))["items"] if v["status"] != "void"]
        if items or not wait:
            break
        time.sleep(0.5)
    out = []
    for v in items:
        created_vouchers.add(v["id"])
        out += ok(call("GET", f"/finance/vouchers/{v['id']}", T["wangwu"]))["lines"]
    return out


def amt(lines, account, side, project=None, summary=None, **extra):
    """符合条件的分录金额合计"""
    return round(sum(float(l[side]) for l in lines if l["accountCode"].startswith(account) and (project is None or l.get("projectId") == project)
                     and (summary is None or summary in l["summary"]) and all(l.get(k) == v for k, v in extra.items())), 2)


def register(period, asset_id):
    r = ok(call("GET", f"/finance/assets/register?period={period}", T["wangwu"]))
    return r, next((x for x in r["rows"] if x["id"] == asset_id), None)


# ---------------- 生效期间:取库里最晚折旧凭证期间之后 ----------------
deps = [v for v in ok(call("GET", "/finance/vouchers?sourceType=depreciation&pageSize=100", T["wangwu"]))["items"] if v["status"] != "void"]
L0 = max([v.get("sourceId") or "" for v in deps] + ["2026-01"])
doc_date = add_months(L0, -14) + "-15"
card_start = add_months(doc_date[:7], 1)
E1, E2, E3, ED = add_months(L0, 2), add_months(L0, 5), add_months(L0, 8), add_months(L0, 9)
print(f"最晚折旧期间 {L0};卡片入账 {doc_date};生效期间 {E1} / {E2} / {E3};处置 {ED}")

print("① 卡片")
d = ok(call("GET", "/biz/fixed_asset/defaults", T["wangwu"]))
d.update({"currency": "CNY", "rate": 1, "deptId": orgs["FIN"], "docDate": doc_date, "assetName": "测试变更设备", "category": "machinery", "totalAmount": 120000,
          "salvageRate": 5, "usefulLifeMonths": 60, "fundingSource": "bank", "projectId": P1})
A = ok(call("POST", "/biz/fixed_asset", T["wangwu"], d))["id"]
ok(call("POST", f"/biz/fixed_asset/{A}/submit", T["wangwu"], {}))
approve_all("fixed_asset", A)
card = get_doc("fixed_asset", A)
check("卡片审批通过", card["status"] == "approved", card["status"])
vouchers_of(card["docNo"])
base = dict(start=card_start, cost=12000000, salvage=5, life=60)
segs0 = segments(base, [])
base_before, row_before = register(add_months(E1, -1), A)
base_cur, row_cur = register(E1, A)
check("变更前:月折旧 = 120,000 × 95% / 60 = 1,900", row_cur["monthly"] == 1900 and row_cur["current"] == dep_for(segs0, E1) / 100, row_cur)
check("变更前各期累计与算法一致", row_before["accum"] == accum_to(segs0, add_months(E1, -1)) / 100, (row_before["accum"], accum_to(segs0, add_months(E1, -1))))

print("② 校验(变更 1 之前)")
done_before = months_done_to(segs0, add_months(E1, -1))
st, res = new_change(A, {"effectivePeriod": E1})
chk0 = res["data"]["id"] if st < 400 else None
st, res = submit(chk0) if chk0 else (0, {})
check("什么都不改 → 400", st == 400, res)
if chk0:
    call("DELETE", f"/biz/asset_change/{chk0}", T["wangwu"])
c = draft(A, {"effectivePeriod": add_months(card_start, -2), "addCost": 1000})
st, res = submit(c)
check("生效期间早于入账期间 → 400", st == 400, res)
call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])
c = draft(A, {"effectivePeriod": E1, "newUsefulLifeMonths": done_before})
st, res = submit(c)
check("新使用月数 ≤ 已提月数 → 400", st == 400, res)
call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])
c = draft(A, {"effectivePeriod": E1, "impairment": 99999999})
st, res = submit(c)
check("减值 > 净值 → 400", st == 400, res)
call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])

print("③ 变更 1:追加原值 30,000(银行)+ 新使用月数 72")
ch1 = dict(eff=E1, add=3000000, life=72)
C1 = draft(A, {"effectivePeriod": E1, "addCost": 30000, "fundingSource": "bank", "newUsefulLifeMonths": 72, "reason": "改扩建并延长年限"})
ok(submit(C1))
pend = draft(A, {"effectivePeriod": add_months(E1, 1), "impairment": 1})
st, res = submit(pend)
check("同资产第二张在途变更提交 → 400", st == 400, res)
call("DELETE", f"/biz/asset_change/{pend}", T["wangwu"])
approve_all("asset_change", C1)
check("变更 1 审批通过", get_doc("asset_change", C1)["status"] == "approved")
doc1 = get_doc("asset_change", C1)
l1 = vouchers_of(doc1["docNo"])
check("变更 1 凭证:借 固定资产 30,000 贷 银行存款 30,000", amt(l1, "1601", "debit") == 30000 and amt(l1, "1002", "credit") == 30000, l1)
segs1 = segments(base, [ch1])
check("快照:变更前累计折旧 / 已提月数与算法一致", abs(float(doc1["accumBefore"]) - accum_to(segs0, add_months(E1, -1)) / 100) < 0.005 and int(doc1["monthsDoneBefore"]) == done_before, (doc1["accumBefore"], doc1["monthsDoneBefore"]))
_, r_prev = register(add_months(E1, -1), A)
check("E1 前一期累计折旧不变", r_prev["accum"] == row_before["accum"] and r_prev["current"] == row_before["current"], (r_prev, row_before))
_, r1 = register(E1, A)
check("E1 当期折旧 = 新段月额", r1["current"] == dep_for(segs1, E1) / 100 and r1["monthly"] == seg_at(segs1, E1)["monthly"] / 100 and r1["current"] != row_cur["current"], (r1["current"], dep_for(segs1, E1)))
check("register 原值 = 150,000(含追加)", r1["original"] == 150000, r1["original"])

print("④ 变更 2:计提减值 10,000")
st, res = new_change(A, {"effectivePeriod": E1, "impairment": 100})
if st < 400:
    st, res = submit(res["data"]["id"])
check("生效期间 ≤ 上一张变更 → 400", st == 400, res)
ch2 = dict(eff=E2, impair=1000000)
C2, doc2 = run_change(A, {"effectivePeriod": E2, "impairment": 10000, "reason": "市价下跌"})
check("变更 2 审批通过", doc2["status"] == "approved", doc2["status"])
l2 = vouchers_of(doc2["docNo"])
check("变更 2 凭证:借 6701 贷 1603 各 10,000", amt(l2, "6701", "debit") == 10000 and amt(l2, "1603", "credit") == 10000 and len(l2) == 2, l2)
segs2 = segments(base, [ch1, ch2])
s2 = seg_at(segs2, E2)
check("E2 月额 = (成本 × 95% − 累计 − 减值) / 剩余月数", abs(s2["monthly"] - (s2["cost"] * 0.95 - s2["accum0"] - 1000000) / s2["months"]) <= 0.5, s2)
_, r2 = register(E2, A)
check("E2 当期折旧与累计与算法一致", r2["current"] == dep_for(segs2, E2) / 100 and r2["accum"] == accum_to(segs2, E2) / 100, (r2, dep_for(segs2, E2)))
check("register 减值 = 10,000,净值 = 原值 − 累计 − 减值", r2["impairment"] == 10000 and r2["net"] == round(r2["original"] - r2["accum"] - r2["impairment"], 2), r2)
_, r2p = register(add_months(E2, -1), A)
check("E2 前一期减值为 0", r2p["impairment"] == 0, r2p)

print("⑤ 变更 3:调拨到另一个项目")
ch3 = dict(eff=E3)
segs3 = segments(base, [ch1, ch2, ch3])
C3, doc3 = run_change(A, {"effectivePeriod": E3, "toProjectId": P2, "reason": "项目调拨"})
check("变更 3 审批通过", doc3["status"] == "approved", doc3["status"])
l3 = vouchers_of(doc3["docNo"])
before = add_months(E3, -1)
cost3, accum3, impair3 = seg_at(segs3, before)["cost"] / 100, accum_to(segs3, before) / 100, seg_at(segs3, before)["impair"] / 100
net3 = round(cost3 - accum3 - impair3, 2)
check("原项目:贷 1601 原值、借 1602 累计、借 1603 减值、借 1199 净值",
      amt(l3, "1601", "credit", P1) == cost3 and amt(l3, "1602", "debit", P1) == accum3 and amt(l3, "1603", "debit", P1) == impair3 and amt(l3, "1199", "debit") == net3, l3)
check("新项目反向:借 1601、贷 1602 / 1603 / 1199", amt(l3, "1601", "debit", P2) == cost3 and amt(l3, "1602", "credit", P2) == accum3 and amt(l3, "1603", "credit", P2) == impair3 and amt(l3, "1199", "credit") == net3, l3)
_, r3 = register(E3, A)
_, r3p = register(add_months(E3, -1), A)
check("register 在 E3 起显示新项目,E3 之前显示原项目", r3["project"] and r3["project"]["code"] == next(p["code"] for p in eng if p["id"] == P2) and r3p["project"]["code"] == next(p["code"] for p in eng if p["id"] == P1), (r3["project"], r3p["project"]))
check("卡片当前项目已回写", get_doc("fixed_asset", A)["projectId"] == P2)
check("E3 当期折旧不受调拨影响", r3["current"] == dep_for(segs3, E3) / 100, (r3["current"], dep_for(segs3, E3)))

print("⑥ 处置")
dispose_date = f"{ED}-20"
res = ok(call("POST", f"/finance/assets/{A}/dispose", T["wangwu"], {"date": dispose_date, "reason": "测试处置"}))
created_vouchers.update(res["ids"])
ld = []
for vid in res["ids"]:
    ld += ok(call("GET", f"/finance/vouchers/{vid}", T["wangwu"]))["lines"]
sd = seg_at(segs3, ED)
acc_d, imp_d, net_d, cost_d = accum_to(segs3, ED) / 100, sd["impair"] / 100, net_at(segs3, ED) / 100, sd["cost"] / 100
check("处置凭证:借 1602 累计 + 借 1603 减值 + 借 1606 净值 = 贷 1601 原值(含追加)",
      amt(ld, "1602", "debit") == acc_d and amt(ld, "1603", "debit") == imp_d and amt(ld, "1606", "debit") == round(net_d, 2) and amt(ld, "1601", "credit") == cost_d == 150000
      and round(acc_d + imp_d + net_d, 2) == cost_d, (ld, acc_d, imp_d, net_d))
c = draft(A, {"effectivePeriod": add_months(ED, 1), "addCost": 100})
st, res = submit(c)
check("已处置资产变更 → 400", st == 400, res)
call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])

print("⑦ 部分处置 / 减值转回(另一张卡片 B:原值 100,000)")
F1, F2, F3, FD = add_months(L0, 2), add_months(L0, 4), add_months(L0, 6), add_months(L0, 9)
d = ok(call("GET", "/biz/fixed_asset/defaults", T["wangwu"]))
d.update({"currency": "CNY", "rate": 1, "deptId": orgs["FIN"], "docDate": doc_date, "assetName": "测试部分处置设备", "category": "machinery", "totalAmount": 100000,
          "salvageRate": 5, "usefulLifeMonths": 60, "fundingSource": "bank", "projectId": P1})
B = ok(call("POST", "/biz/fixed_asset", T["wangwu"], d))["id"]
ok(call("POST", f"/biz/fixed_asset/{B}/submit", T["wangwu"], {}))
approve_all("fixed_asset", B)
cardB = get_doc("fixed_asset", B)
check("卡片 B 审批通过", cardB["status"] == "approved", cardB["status"])
vouchers_of(cardB["docNo"])
baseB = dict(start=card_start, cost=10000000, salvage=5, life=60)

# 变更 B1:先计提减值 10,000,给部分处置 / 转回留出减值准备
B1, docB1 = run_change(B, {"effectivePeriod": F1, "impairment": 10000, "reason": "先计提减值"})
check("B1 计提减值审批通过", docB1["status"] == "approved", docB1["status"])
vouchers_of(docB1["docNo"])
chB1 = dict(eff=F1, impair=1000000)

# 校验:调减额 ≥ 原值;与项目调拨同单
c = draft(B, {"effectivePeriod": F2, "reduceCostBase": 100000})
st, res = submit(c)
check("调减额 ≥ 原值 → 400", st == 400 and "调减额必须小于原值" in str(res.get("message")), res)
call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])
c = draft(B, {"effectivePeriod": F2, "reduceCostBase": 30000, "toProjectId": P2})
st, res = submit(c)
check("部分处置与项目调拨同单 → 400", st == 400 and "不能与项目调拨" in str(res.get("message")), res)
call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])

# 部分处置 30%:调减 30,000
chB2 = dict(eff=F2, reduce=3000000)
segsB = segments(baseB, [chB1, chB2])
CB2, docB2 = run_change(B, {"effectivePeriod": F2, "reduceCostBase": 30000, "reason": "部分处置 30%"})
check("部分处置审批通过", docB2["status"] == "approved", docB2["status"])
lb2 = vouchers_of(docB2["docNo"])
segsB1 = segments(baseB, [chB1])
beforeB = add_months(F2, -1)
sb = seg_at(segsB1, beforeB)
off_a, off_i = off_amounts(sb["cost"], accum_to(segsB1, beforeB), sb["impair"], 3000000)
net_off = 3000000 - off_a - off_i
check("部分处置凭证:借 1602 = 累计 × 30%", amt(lb2, "1602", "debit") == off_a / 100 and off_a > 0, (lb2, off_a))
check("部分处置凭证:借 1603 = 减值 × 30% = 3,000", amt(lb2, "1603", "debit") == off_i / 100 == 3000, (lb2, off_i))
check("部分处置凭证:借 1606 = 净值,贷 1601 = 调减额 30,000", amt(lb2, "1606", "debit") == net_off / 100 and amt(lb2, "1601", "credit") == 30000, (lb2, net_off))
check("部分处置凭证借贷平衡", round(sum(float(l["debit"]) for l in lb2), 2) == round(sum(float(l["credit"]) for l in lb2), 2) and len(lb2) == 4, lb2)
_, rb2 = register(F2, B)
check("部分处置后原值 70,000,减值 7,000", rb2["original"] == 70000 and rb2["impairment"] == 7000, rb2)
check("部分处置后 F2 起月折旧 / 累计按新段计算", rb2["current"] == dep_for(segsB, F2) / 100 and rb2["accum"] == accum_to(segsB, F2) / 100 and rb2["monthly"] == seg_at(segsB, F2)["monthly"] / 100, (rb2, dep_for(segsB, F2)))
_, rb2p = register(add_months(F2, -1), B)
check("F2 前一期原值仍为 100,000", rb2p["original"] == 100000, rb2p)

# 减值转回:先验证未允许
c = draft(B, {"effectivePeriod": F3, "impairmentReversal": 1000})
st, res = submit(c)
check("未开 allowImpairmentReversal 时转回 → 400", st == 400 and "未允许减值转回" in str(res.get("message")), res)
call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])

orig_settings = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]
ok(call("PUT", "/finance/settings", T["wangwu"], {**orig_settings, "allowImpairmentReversal": True}))
try:
    c = draft(B, {"effectivePeriod": F3, "impairmentReversal": 8000})
    st, res = submit(c)
    check("转回超过减值余额(7,000)→ 400", st == 400 and "不能超过减值准备余额" in str(res.get("message")), res)
    call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])
    c = draft(B, {"effectivePeriod": F3, "impairmentReversal": 1000, "impairment": 500})
    st, res = submit(c)
    check("同单既计提又转回 → 400", st == 400 and "既计提又转回" in str(res.get("message")), res)
    call("DELETE", f"/biz/asset_change/{c}", T["wangwu"])

    chB3 = dict(eff=F3, reversal=500000)
    segsB3 = segments(baseB, [chB1, chB2, chB3])
    CB3, docB3 = run_change(B, {"effectivePeriod": F3, "impairmentReversal": 5000, "reason": "减值转回"})
    check("减值转回审批通过", docB3["status"] == "approved", docB3["status"])
    lb3 = vouchers_of(docB3["docNo"])
    check("转回凭证:借 1603 贷 6701 各 5,000", amt(lb3, "1603", "debit") == 5000 and amt(lb3, "6701", "credit") == 5000 and len(lb3) == 2, lb3)
    _, rb3 = register(F3, B)
    _, rb3p = register(add_months(F3, -1), B)
    check("转回后减值 2,000,F3 前一期仍为 7,000", rb3["impairment"] == 2000 and rb3p["impairment"] == 7000, (rb3, rb3p))
    check("转回后 F3 月折旧 / 累计按新段计算", rb3["current"] == dep_for(segsB3, F3) / 100 and rb3["accum"] == accum_to(segsB3, F3) / 100 and rb3["monthly"] == seg_at(segsB3, F3)["monthly"] / 100, (rb3, dep_for(segsB3, F3)))
    check("减值减少 → 月折旧额增加", rb3["monthly"] > rb3p["monthly"], (rb3["monthly"], rb3p["monthly"]))
finally:
    ok(call("PUT", "/finance/settings", T["wangwu"], orig_settings))

# 收尾:处置卡片 B,不留在用资产
resB = ok(call("POST", f"/finance/assets/{B}/dispose", T["wangwu"], {"date": f"{FD}-20", "reason": "测试处置"}))
created_vouchers.update(resB["ids"])

# 清理:作废本次生成的全部凭证(资产已处置,变更单保留作记录)
for vid in created_vouchers:
    call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"])

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
