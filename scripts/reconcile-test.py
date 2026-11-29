#!/usr/bin/env python3
"""账实核对「账不丢、对得上」端到端测试(只用标准库)

用法:python3 scripts/reconcile-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动(默认 http://127.0.0.1:3101/api),数据库容器 ai-erp-db 在本机(见下)。
可重复运行:临时改动(科目键、仓库所属公司、手工凭证)都在 finally 里还原;测试报销单留作演示数据(与其他回归一致)。
说明:
  - 财务设置接口不允许把科目键存成空串,所以用例 ① 只能直接改库(docker exec ai-erp-db psql,同 trade-loop-test.py)
    把「其他应付款-员工报销」科目键临时置空来制造凭证生成失败,结束时(finally)还原;启动时若发现该键是空串(上次异常中断)会先还原。
  - 用例 ② 的「补生成」是全局动作,会顺带为演示库里其他已批未出凭证的单据补生成凭证。
  - 不会真的结账:结账用例只验证被拦截,若不慎结账成功会反结账还原。
覆盖:
  ① 凭证生成失败落表(finance.accountMissing、次数累计)+ 重试成功后清单清除、单据出凭证
  ② 作废凭证后单据出现在「缺凭证」清单,补生成后恢复;补生成返回 unsupported
  ③ 结账检查:reconcile / blockers / fxNeeded 字段;有失败时 blockers 增加;不带理由结账被拦截
  ④ 子账核对(存货 / 固定资产 / 累计折旧 / 减值准备)与孤儿凭证接口
  ⑤ 跨公司调拨拦截(调拨单、资产变更)
  ⑥ 预收(应收账款贷方余额)不参与期末调汇;资产负债表把它重分类到预收款项,应收账款不减少
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0
TODAY = date.today().isoformat()
PERIOD = TODAY[:7]
TAG = str(int(time.time()))[-6:]
ACCOUNT_KEY = "employeePayable"  # 通用报销凭证规则用到的「其他应付款-员工报销」科目键(posting.ts expense_claim)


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


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "sunjiu", "sysadmin", "admin"]}
APPROVERS = ["lisi", "wangwu", "qianqi", "zhoushi"]


def approve_claim(claim_id):
    for _ in range(6):
        moved = False
        for u in APPROVERS:
            status, res = call("GET", f"/expense/claims/{claim_id}", T[u])
            if status != 200:
                continue
            task = res["data"]["actions"]["approveTaskId"]
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            return


def new_claim(reason):
    """新建并提交一张通用报销(1 行 6602.04 业务招待费)并审批通过,返回单据"""
    d = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))
    c = ok(call("POST", "/expense/claims", T["zhangsan"], {
        "docDate": TODAY, "deptId": d["deptId"], "claimantId": d["claimantId"], "attachmentCount": 1, "reason": f"{reason}{TAG}",
        "lines": [{"accountCode": "6602.04", "currency": "CNY", "amount": 123.45, "description": "对账测试"}]}))
    ok(call("POST", f"/expense/claims/{c['id']}/submit", T["zhangsan"], {}))
    approve_claim(c["id"])
    return ok(call("GET", f"/expense/claims/{c['id']}", T["zhangsan"]))


def vouchers_of(source_no):
    return ok(call("GET", f"/finance/vouchers?keyword={source_no}&pageSize=50", T["wangwu"]))["items"]


def failures():
    return ok(call("GET", "/finance/vouchers/failures", T["wangwu"]))


def set_account_key(code):
    """直接改库里财务设置的科目键(接口不允许空串)"""
    sql(f"update \"Setting\" set value = jsonb_set(value, '{{accounts,{ACCOUNT_KEY}}}', to_jsonb('{code}'::text)) where key = 'finance'")


def company_of(org_id, orgs):
    """组织节点所属公司(沿上级找到 type = company 的节点)"""
    cur = orgs.get(org_id)
    while cur and cur["type"] != "company":
        cur = orgs.get(cur["parentId"]) if cur["parentId"] else None
    return cur["id"] if cur else None


books = ok(call("GET", "/finance/books", T["wangwu"]))
hq = next(b for b in books if b["code"] == "HQ")  # 工程公司帐套
BOOK = hq["id"]
settings_resp = ok(call("GET", "/finance/settings", T["wangwu"]))
default_code = next(k["defaultCode"] for k in settings_resp["accountKeys"] if k["key"] == ACCOUNT_KEY)
orig_code = settings_resp["settings"]["accounts"].get(ACCOUNT_KEY)
if not orig_code:  # 上次异常中断留下的空串:先还原
    set_account_key(default_code)
    orig_code = default_code
orig_closed = hq["closedPeriod"]
orgs = {o["id"]: o for o in ok(call("GET", "/masterdata/orgs", T["wangwu"]))}

cleanup = []  # 结束时按相反顺序执行的还原动作
try:
    print("① 凭证生成失败落表 + 重试")
    before = ok(call("GET", f"/finance/close/status?bookId={BOOK}&period={PERIOD}", T["wangwu"]))
    s, r = call("PUT", "/finance/settings", T["wangwu"], {**settings_resp["settings"], "accounts": {**settings_resp["settings"]["accounts"], ACCOUNT_KEY: ""}})
    check("财务设置接口拒绝把科目键存成空串", s == 400, (s, r.get("message")))
    cleanup.append(lambda: set_account_key(orig_code))
    set_account_key("")  # 凭证规则取 ctx.account('employeePayable') 时抛 finance.accountMissing
    claim = new_claim("对账测试-失败")
    check("报销单审批通过(生成凭证失败不影响审批)", claim["status"] == "approved", claim["status"])
    check("失败时该单据没有凭证", len(vouchers_of(claim["docNo"])) == 0, [v["voucherNo"] for v in vouchers_of(claim["docNo"])])
    fl = next((f for f in failures() if f["docId"] == claim["id"]), None)
    check("失败清单里出现该单据", fl is not None, failures())
    check("失败信息 = finance.accountMissing,次数 ≥ 1,带单号与跳转路由", bool(fl) and fl["message"] == "finance.accountMissing" and fl["attempts"] >= 1 and fl["docNo"] == claim["docNo"] and bool(fl["route"]), fl)
    if fl:
        r0 = ok(call("POST", "/finance/vouchers/failures/retry", T["wangwu"], {"ids": [fl["id"]]}))
        fl2 = next((f for f in failures() if f["docId"] == claim["id"]), None)
        check("科目键仍为空时重试失败:ok = 0,返回错误,次数累计", r0["ok"] == 0 and len(r0["errors"]) >= 1 and bool(fl2) and fl2["attempts"] == fl["attempts"] + 1, (r0, fl2))

    print("③ 结账检查(失败单据存在时)")
    st = ok(call("GET", f"/finance/close/status?bookId={BOOK}&period={PERIOD}", T["wangwu"]))
    rc = st.get("reconcile") or {}
    check("返回 reconcile(failures / missing / orphans / subledgerDiffs / depreciationPending)、blockers、fxNeeded 字段",
          all(k in rc for k in ("failures", "missing", "orphans", "subledgerDiffs", "depreciationPending")) and "blockers" in st and "fxNeeded" in st, st)
    check("制造一条失败后 failures 与 blockers 增加,blockers = failures + missing 且 ≥ 1",
          rc.get("failures", 0) >= before["reconcile"]["failures"] + 1 and st["blockers"] >= before["blockers"] + 1 and st["blockers"] == rc.get("failures", 0) + rc.get("missing", 0) and st["blockers"] >= 1,
          (before["blockers"], st["blockers"], rc))
    s, r = call("POST", "/finance/close", T["wangwu"], {"bookId": BOOK, "period": PERIOD})
    print(f"    不带理由结账实际返回:HTTP {s} {r.get('message')}")
    check("不带 forceReason 结账 → 400(finance.closeReconcile / closePending / closeOrder 均算拦截)", s == 400 and bool(r.get("message")), (s, r))
    now_closed = next(b for b in ok(call("GET", "/finance/books", T["wangwu"])) if b["id"] == BOOK)["closedPeriod"]
    if now_closed != orig_closed:  # 不应发生:不慎结账了,反结账还原
        ok(call("POST", "/finance/close/reopen", T["wangwu"], {"bookId": BOOK}))
    check("结账期间保持不变(未真的结账)", now_closed == orig_closed, (orig_closed, now_closed))

    print("① 续:还原科目键后重试")
    set_account_key(orig_code)
    if fl:
        r1 = ok(call("POST", "/finance/vouchers/failures/retry", T["wangwu"], {"ids": [fl["id"]]}))
        check("重试返回 ok ≥ 1", r1["ok"] >= 1, r1)
        check("失败清单里不再有该单据", all(f["docId"] != claim["id"] for f in failures()), failures())
        vs = vouchers_of(claim["docNo"])
        check("该单据已有凭证(待审核,借 6602.04 / 贷 2241.01)", len(vs) >= 1 and vs[0]["status"] == "pending", vs)
        lines = {l["accountCode"]: l for l in ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"]))["lines"]} if vs else {}
        check("分录科目正确", "6602.04" in lines and orig_code in lines, list(lines))

    print("② 作废凭证后可补生成")
    vs = vouchers_of(claim["docNo"])
    if not vs:
        check("(前置)用例 ① 未生成凭证,跳过用例 ②", False, "无凭证可作废")
    else:
        vid = vs[0]["id"]
        vbook = ok(call("GET", f"/finance/vouchers/{vid}", T["wangwu"]))["bookId"]
        ok(call("POST", f"/finance/vouchers/{vid}/void", T["wangwu"]))
        mi = ok(call("GET", f"/finance/reconcile/missing?bookId={vbook}&period={PERIOD}", T["wangwu"]))
        check("作废后缺凭证清单里出现该单据", any(m["docId"] == claim["id"] for m in mi["missing"]), [m["docNo"] for m in mi["missing"]][:5])
        check("缺凭证接口返回 failures / missing / unsupported 三个字段", all(k in mi for k in ("failures", "missing", "unsupported")), list(mi))
        bf = ok(call("POST", "/finance/vouchers/backfill", T["wangwu"]))
        print(f"    补生成:created={bf['created']} errors={len(bf['errors'])} unsupported={bf['unsupported']}")
        check("补生成 created ≥ 1,且含 unsupported 数组字段", bf["created"] >= 1 and isinstance(bf.get("unsupported"), list) and isinstance(bf.get("errors"), list), bf)
        mi2 = ok(call("GET", f"/finance/reconcile/missing?bookId={vbook}&period={PERIOD}", T["wangwu"]))
        check("补生成后缺凭证清单不再含该单据", all(m["docId"] != claim["id"] for m in mi2["missing"]), [m["docNo"] for m in mi2["missing"]][:5])
        check("该单据重新有未作废凭证", any(v["status"] != "void" for v in vouchers_of(claim["docNo"])), [(v["voucherNo"], v["status"]) for v in vouchers_of(claim["docNo"])])

    print("④ 子账核对与孤儿凭证")
    sub = ok(call("GET", f"/finance/reconcile/subledgers?bookId={BOOK}&period={PERIOD}", T["wangwu"]))
    rows = {r["key"]: r for r in sub["rows"]}
    check("rows 含 inventory / fixedAsset / accumDep / impairment 四项", {"inventory", "fixedAsset", "accumDep", "impairment"} <= set(rows), list(rows))
    check("每行有 ledger / gl / diff / ok", all(all(k in r for k in ("ledger", "gl", "diff", "ok")) for r in rows.values()), sub["rows"])
    check("diff = ledger − gl(容差 0.011)", all(abs(r["ledger"] - r["gl"] - r["diff"]) < 0.011 for r in rows.values()), sub["rows"])
    check("返回折旧状态与未归属公司的仓库清单", "depreciation" in sub and "unassignedWarehouses" in sub, list(sub))
    orph = ok(call("GET", f"/finance/reconcile/orphans?bookId={BOOK}&period={PERIOD}", T["wangwu"]))
    check("孤儿凭证接口返回数组", isinstance(orph, list), orph)
    check("无权限账号(员工)不能看对账接口", call("GET", f"/finance/reconcile/subledgers?bookId={BOOK}&period={PERIOD}", T["zhangsan"])[0] == 403)

    print("⑤ 跨公司调拨拦截")
    ctmfg = next((o for o in orgs.values() if o["type"] == "company" and o["code"] == "CTMFG"), None)
    hq_org = next((o for o in orgs.values() if o["type"] == "company" and o["code"] == "HQ"), None)
    stock = ok(call("GET", "/trade/stock", T["sunjiu"]))
    whs = {w["id"]: w for w in ok(call("GET", "/masterdata/warehouses", T["wangwu"]))}
    src = next((s_ for s_ in stock if float(s_["qty"]) >= 1 and s_["warehouseId"] in whs and whs[s_["warehouseId"]]["isActive"]), None)
    dst = next((w for w in whs.values() if w["isActive"] and src and w["id"] != src["warehouseId"]), None)
    # 仓库的 companyId 是 ref company(只接受公司节点);部门节点应被拒绝
    dept_hq = hq_org
    dept_mfg = ctmfg
    if not (dept_hq and dept_mfg and src and dst):
        print(f"    跳过调拨用例:找不到合适数据(HQ 公司={bool(dept_hq)} CTMFG 公司={bool(dept_mfg)} 有库存活动仓={bool(src)} 目的仓={bool(dst)})")
    else:
        W1, W2, ITEM = src["warehouseId"], dst["id"], src["itemId"]

        def set_company(wid, company_id):
            w = whs[wid]
            # 11-28 权限分层:改仓库基础资料需要「供应链设置」(scm:settings),这里只是准备动作,用 admin
            ok(call("PUT", f"/masterdata/admin/warehouse/{wid}", T["admin"], {"code": w["code"], "nameZh": w["nameZh"], "nameEn": w["nameEn"], "location": w["location"], "companyId": company_id}))

        def try_transfer():
            """建调拨单并提交,返回 (阶段, 状态码, 响应, 单据id);任何一步 400 即返回"""
            d = ok(call("GET", "/biz/stock_transfer/defaults", T["sunjiu"]))
            d.update({"fromWarehouseId": W1, "toWarehouseId": W2, "lines": [{"itemId": ITEM, "qty": 1}]})
            s, r = call("POST", "/biz/stock_transfer", T["sunjiu"], d)
            if s >= 400:
                return "save", s, r, None
            did = r["data"]["id"]
            s, r = call("POST", f"/biz/stock_transfer/{did}/submit", T["sunjiu"], {"ccUserIds": []})
            return "submit", s, r, did

        def drop(did):
            if did:
                call("POST", f"/biz/stock_transfer/{did}/withdraw", T["sunjiu"], {})
                call("DELETE", f"/biz/stock_transfer/{did}", T["sunjiu"])

        for wid in (W1, W2):
            orig = whs[wid]["companyId"]
            cleanup.append(lambda wid=wid, orig=orig: set_company(wid, orig))
        some_dept = next((o for o in orgs.values() if o["type"] == "dept"), None)
        if some_dept:
            w = whs[W1]
            st_, _ = call("PUT", f"/masterdata/admin/warehouse/{W1}", T["admin"], {"code": w["code"], "nameZh": w["nameZh"], "nameEn": w["nameEn"], "location": w["location"], "companyId": some_dept["id"]})
            check("仓库所属公司只能选公司节点(选部门被拒)", st_ == 400, st_)
        set_company(W1, dept_hq["id"])
        set_company(W2, dept_mfg["id"])
        stage, s, r, did = try_transfer()
        print(f"    跨公司调拨({whs[W1]['code']} → {whs[W2]['code']})在 {stage} 阶段返回:HTTP {s} {r.get('message')}")
        check("两仓分属不同公司:调拨被拦截(400,trade.transferCrossCompany 对应中文)", s == 400 and "不同公司" in str(r.get("message")), (stage, s, r.get("message")))
        drop(did)
        set_company(W2, dept_hq["id"])
        stage, s, r, did = try_transfer()
        check("对照:两仓同属一家公司时不再被跨公司规则拦截", not (s == 400 and "不同公司" in str(r.get("message"))), (stage, s, r.get("message")))
        drop(did)
        set_company(W1, whs[W1]["companyId"])
        set_company(W2, whs[W2]["companyId"])
        back = {w["id"]: w for w in ok(call("GET", "/masterdata/warehouses", T["wangwu"]))}
        check("两仓所属公司已还原", back[W1]["companyId"] == whs[W1]["companyId"] and back[W2]["companyId"] == whs[W2]["companyId"], (back[W1]["companyId"], back[W2]["companyId"]))

    print("⑤b 资产跨公司变更拦截")
    assets = ok(call("GET", "/biz/fixed_asset?pageSize=200&status=approved", T["wangwu"]))["items"]
    card = next((a for a in assets if not a.get("disposalDate") and a.get("deptId") in orgs and company_of(a["deptId"], orgs)), None)
    if not card:
        print(f"    跳过资产变更用例:没有已审批且未处置的固定资产卡片(共 {len(assets)} 张已审批卡片,全部已处置)")
    else:
        mine = company_of(card["deptId"], orgs)
        other_dept = next((o for o in orgs.values() if o["type"] == "dept" and company_of(o["id"], orgs) not in (None, mine)), None)
        if not other_dept:
            print("    跳过资产变更用例:找不到另一家公司下的部门")
        else:
            draft = ok(call("POST", f"/biz/fixed_asset/{card['id']}/push/asset_change", T["wangwu"], {}))
            draft.pop("_source", None)
            draft.update({"toDeptId": other_dept["id"], "reason": f"对账测试{TAG}"})
            s, r = call("POST", "/biz/asset_change", T["wangwu"], {**draft, "_source": {"type": "fixed_asset", "id": card["id"]}})
            cid = r["data"]["id"] if s < 400 else None
            stage = "save"
            if cid:
                stage = "submit"
                s, r = call("POST", f"/biz/asset_change/{cid}/submit", T["wangwu"], {})
            print(f"    资产 {card['docNo']} 调往 {other_dept['nameZh']} 在 {stage} 阶段返回:HTTP {s} {r.get('message')}")
            check("资产变更调入另一家公司的部门被拦截(400,asset.crossCompany)", s == 400 and "另一家公司" in str(r.get("message")), (stage, s, r.get("message")))
            if cid:
                call("POST", f"/biz/asset_change/{cid}/withdraw", T["wangwu"], {})
                call("DELETE", f"/biz/asset_change/{cid}", T["wangwu"])

    print("⑥ 预收不调汇 + 资产负债表往来重分类")
    aux = ok(call("GET", f"/finance/ledger/aux?bookId={BOOK}&from=2000-01&to={PERIOD}&includeChildren=1&accountCode=1122&dim=partnerId", T["wangwu"]))["rows"]
    busy = {r["key"] for r in aux if abs(r["closing"]) > 0.005}
    partners = ok(call("GET", "/masterdata/partners", T["wangwu"]))
    cust = next((p for p in partners if p["isActive"] and p["id"] not in busy and "customer" in p["kinds"]), None) or next((p for p in partners if p["isActive"] and p["id"] not in busy), None)
    if not cust:
        print("    跳过预收用例:每个往来单位都有应收账款余额")
    else:
        def bs():
            d = ok(call("GET", f"/finance/statements/balance-sheet?bookId={BOOK}&period={PERIOD}&includeChildren=1", T["wangwu"]))
            return {x["code"]: x["closing"] for x in d["assets"] + d["liabilities"]}

        def has_group(rows):
            return any(r["accountCode"] == "1122" and r["partnerId"] == cust["id"] for r in rows)

        bs0 = bs()
        fx0 = ok(call("GET", f"/finance/fx-revaluation/preview?bookId={BOOK}&period={PERIOD}", T["wangwu"]))["rows"]
        proj = ok(call("GET", "/masterdata/projects", T["wangwu"]))[0]  # 1122 要求项目 / 合同辅助核算
        line = lambda acct, side, extra: {"summary": f"预收测试{TAG}", "accountCode": acct, "side": side, "amount": 100, "currency": "USD", **extra}
        mv = ok(call("POST", "/finance/vouchers/manual", T["wangwu"], {"bookId": BOOK, "date": TODAY, "summary": f"预收测试{TAG}", "attachments": 0,
                                                                         "lines": [line("1002", "debit", {}), line("1122", "credit", {"partnerId": cust["id"], "projectId": proj["id"], "contractCode": f"CT-REC-{TAG}"})]}))
        mvid = mv["id"]
        cleanup.append(lambda: (call("POST", f"/finance/vouchers/{mvid}/unapprove", T["qianqi"]), call("DELETE", f"/finance/vouchers/manual/{mvid}", T["wangwu"])))
        detail = ok(call("GET", f"/finance/vouchers/{mvid}", T["wangwu"]))
        base = float(detail["totalDebit"])
        check("手工凭证建立成功(待审核),USD 100 折本位币", detail["status"] == "pending" and base > 0, (detail["status"], base))
        s, r = call("POST", f"/finance/vouchers/{mvid}/approve", T["wangwu"])
        check("制单人不能审核自己的凭证", s == 400, (s, r.get("message")))
        ok(call("POST", f"/finance/vouchers/{mvid}/approve", T["qianqi"]))
        fx1 = ok(call("GET", f"/finance/fx-revaluation/preview?bookId={BOOK}&period={PERIOD}", T["wangwu"]))["rows"]
        bs1 = bs()
        print(f"    客户 {cust['nameZh']};凭证本位币 {base};L04 {bs0['L04']} → {bs1['L04']};A03 {bs0['A03']} → {bs1['A03']}")
        check("调汇预览不含该客户的 1122 预收组", not has_group(fx0) and not has_group(fx1), [r for r in fx1 if r["accountCode"] == "1122"][:3])
        check("调汇预览仍含银行存款 USD 的借方组(对照:预览本身有效)", any(r["accountCode"] == "1002" and r["currency"] == "USD" for r in fx1), [r["accountCode"] for r in fx1][:10])
        check("资产负债表 L04 预收款项期末数增加约等于本位币金额(容差 0.02)", abs((bs1["L04"] - bs0["L04"]) - base) <= 0.02, (bs0["L04"], bs1["L04"], base))
        check("A03 应收账款不因此减少", bs1["A03"] >= bs0["A03"] - 0.02, (bs0["A03"], bs1["A03"]))
finally:
    for fn in reversed(cleanup):
        try:
            fn()
        except Exception as e:  # noqa: BLE001
            print(f"  ! 还原动作失败:{e}")
    cur = ok(call("GET", "/finance/settings", T["wangwu"]))["settings"]["accounts"].get(ACCOUNT_KEY)
    if cur != orig_code:
        set_account_key(orig_code)
    print(f"清理完成:科目键 {ACCOUNT_KEY} = {orig_code}")

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
