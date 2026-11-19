#!/usr/bin/env python3
"""工程项目链端到端测试(只用标准库)

用法:python3 scripts/eng-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建一个项目及全套单据(同时作为演示数据)。
覆盖:立项 → 生成项目档案;投标 → 下推主合同(BOQ);业主计量(只保留有量行、质保金、超量拦截)
      → 收款(按净额);分包合同 → 对下结算 → 付款;部门负责人自己发起时逐级上溯审批;项目看板汇总;
      变更签证(核减不低于已计量、改价须新增项、币种一致、回写清单与合同额、计量按新清单量控制);
      分包变更签证(核减不低于已结算、回写分包清单与合同额、结算按新清单量控制、与主合同变更分开列示)。
"""
import json
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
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


def login(u):
    return ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def get(doc_type, doc_id, user="zhangsan"):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def run_approvals(doc_type, doc_id, candidates, max_rounds=6):
    """反复让有待办的人审批,直到流程结束;返回依次审批的人"""
    who = []
    for _ in range(max_rounds):
        progressed = False
        for u in candidates:
            status, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            if status == 403:  # 不是审批人也不在数据范围内,看不到很正常
                continue
            task = res["data"]["actions"]["approveTaskId"]
            if task:
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                who.append(u)
                progressed = True
                break
        if not progressed:
            break
    return who


def create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]


def push_save(src_type, src_id, target, user, patch):
    draft = ok(call("POST", f"/biz/{src_type}/{src_id}/push/{target}", T[user]))
    draft.update(patch(draft) if callable(patch) else patch)
    return draft, ok(call("POST", f"/biz/{target}", T[user], draft))["id"]


def submit(doc_type, doc_id, user):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {})


T = {u: login(u) for u in ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi"]}
APPROVERS = ["lisi", "wangwu", "qianqi", "zhoushi"]
partners = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
print("① 项目立项")
ps_id = create("project_setup", "zhangsan", {
    "currency": "USD", "totalAmount": 2_000_000, "projectKind": "engineering", "projectNameZh": "阿布贾职工宿舍楼工程",
    "projectNameEn": "Abuja Staff Dormitory Works", "clientId": partners["C-NG-001"], "country": "Nigeria", "location": "Abuja",
    "contractMode": "GC", "targetCost": 11_500_000,
})
ok(submit("project_setup", ps_id, "zhangsan"))
who = run_approvals("project_setup", ps_id, APPROVERS)
ps = get("project_setup", ps_id)
check("立项经部门负责人 + 总经理审批", who == ["lisi", "zhoushi"], who)
check("审批通过后生成项目档案与 PJ 编码", ps["status"] == "approved" and ps["projectId"] and str(ps["projectCode"]).startswith("PJ"), ps.get("projectCode"))
project_id = ps["projectId"]

print("② 投标 → 主合同(工程量清单)")
bid_id = create("bid", "lisi", {"currency": "USD", "totalAmount": 1_950_000, "bidName": "阿布贾职工宿舍楼施工投标", "clientId": partners["C-NG-001"], "projectId": project_id})
ok(submit("bid", bid_id, "lisi"))
first = get("bid", bid_id, "zhoushi")["actions"]["approveTaskId"]
check("部门负责人本人发起:负责人节点上溯到上级(总经理)", bool(first) and not get("bid", bid_id, "lisi")["actions"]["approveTaskId"])
run_approvals("bid", bid_id, APPROVERS)
check("投标审批完成", get("bid", bid_id, "lisi")["status"] == "approved")
BOQ = [
    {"boqCode": "010101", "name": "土方开挖", "unit": "m3", "qty": 12000, "price": 3.5},
    {"boqCode": "010501", "name": "C30 混凝土", "unit": "m3", "qty": 3500, "price": 120},
    {"boqCode": "010515", "name": "钢筋制安", "unit": "t", "qty": 420, "price": 980},
]
_, mc_id = push_save("bid", bid_id, "main_contract", "lisi", {"contractNo": "FCDA/ENG/2026/031", "retentionRate": 5, "lines": BOQ})
mc = ok(call("GET", f"/biz/main_contract/{mc_id}", T["lisi"]))
check("主合同金额 = 清单合价之和 873,600 USD", mc["totalAmount"] == "873600", mc["totalAmount"])
ok(submit("main_contract", mc_id, "lisi"))
run_approvals("main_contract", mc_id, APPROVERS)
mc = get("main_contract", mc_id, "lisi")
check("主合同审批完成并生成 CT 编码", mc["status"] == "approved" and str(mc.get("contractCode") or "").startswith("CT"), mc.get("contractCode"))

print("③ 业主计量")
def measure(d):
    qtys = [5000, 800, 0]  # 钢筋本期无量,保存时应被剔除
    return {"lines": [dict(l, qty=q) for l, q in zip(d["lines"], qtys)], "period": "2026-11"}
draft, om_id = push_save("main_contract", mc_id, "owner_measurement", "zhangsan", measure)
check("下推带出全部 3 行清单及上期累计", len(draft["lines"]) == 3)
om = get("owner_measurement", om_id)
check("本期无量的清单行自动剔除(保存 2 行)", len(om["lines"]) == 2, len(om["lines"]))
check("计量金额 113,500 / 扣质保金 5% = 5,675 / 净额 107,825", om["totalAmount"] == "113500" and om["retentionAmount"] == "5675" and om["netAmount"] == "107825", (om["totalAmount"], om["retentionAmount"], om["netAmount"]))
ok(submit("owner_measurement", om_id, "zhangsan"))
run_approvals("owner_measurement", om_id, APPROVERS)
mc = get("main_contract", mc_id, "lisi")
check("主合同清单累计已计量回写 5000 / 800", float(mc["lines"][0]["measuredQty"]) == 5000 and float(mc["lines"][1]["measuredQty"]) == 800)
_, om2 = push_save("main_contract", mc_id, "owner_measurement", "zhangsan", lambda d: {"period": "2026-12", "lines": [dict(d["lines"][0], qty=8000)]})
status, res = submit("owner_measurement", om2, "zhangsan")
check("累计计量超出合同工程量被拒绝(剩 7000)", status == 400, res.get("message"))

print("④ 业主收款")
draft, rc_id = push_save("owner_measurement", om_id, "receipt", "wangwu", {"method": "TT"})
check("收款单带出业主与应收净额", draft["partnerId"] == partners["C-NG-001"] and float(draft["totalAmount"]) == 107825)
ok(submit("receipt", rc_id, "wangwu"))
who = run_approvals("receipt", rc_id, APPROVERS)
check("财务节点由另一位财务确认(不自审)", who == ["qianqi"], who)
check("计量单已收款回写", get("owner_measurement", om_id)["receivedAmount"] == "107825")

print("⑤ 分包 → 对下结算 → 付款")
sb_id = create("sub_contract", "zhangsan", {
    "currency": "NGN", "projectId": project_id, "subcontractorId": partners["S-NG-001"], "scope": "土方及模板劳务分包", "retentionRate": 5,
    "lines": [{"boqCode": "SB-01", "name": "土方开挖劳务", "unit": "m3", "qty": 12000, "price": 1800}, {"boqCode": "SB-02", "name": "模板制安劳务", "unit": "m2", "qty": 9000, "price": 2600}],
})
ok(submit("sub_contract", sb_id, "zhangsan"))
run_approvals("sub_contract", sb_id, APPROVERS)
_, ss_id = push_save("sub_contract", sb_id, "sub_settlement", "zhangsan", lambda d: {"period": "2026-11", "lines": [dict(d["lines"][0], qty=5000), dict(d["lines"][1], qty=2000)]})
ss = get("sub_settlement", ss_id)
check("结算金额 14,200,000 NGN,应付净额扣 5%", ss["totalAmount"] == "14200000" and ss["netAmount"] == "13490000", (ss["totalAmount"], ss["netAmount"]))
ok(submit("sub_settlement", ss_id, "zhangsan"))
run_approvals("sub_settlement", ss_id, APPROVERS)
check("分包清单累计已结算回写", float(get("sub_contract", sb_id)["lines"][0]["settledQty"]) == 5000)
_, py_id = push_save("sub_settlement", ss_id, "payment", "wangwu", {"totalAmount": 10_000_000, "method": "TT"})
ok(submit("payment", py_id, "wangwu"))
run_approvals("payment", py_id, APPROVERS)
check("结算单已付款回写 10,000,000", get("sub_settlement", ss_id)["paidAmount"] == "10000000")

print("⑥ 项目看板")
rows = ok(call("GET", "/eng/projects", T["zhoushi"]))
p = next(r for r in rows if r["id"] == project_id)
check("合同额(本位币)= 873,600 × 7.1", abs(p["contract"] - 6_202_560) < 1, p["contract"])
check("产值 = 计量 113,500 × 7.1", abs(p["measured"] - 805_850) < 1, p["measured"])
check("成本含对下结算 14,200,000 NGN × 0.0046", abs(p["subSettled"] - 65_320) < 1, p["subSettled"])
check("已收/已付按来源单据归集到项目", abs(p["received"] - 765_557.5) < 1 and abs(p["subPaid"] - 46_000) < 1, (p["received"], p["subPaid"]))
check("毛利 = 产值 − 成本", abs(p["margin"] - (p["measured"] - p["cost"])) < 0.01)
check("员工无项目看板权限", call("GET", "/eng/projects", T["zhangsan"])[0] == 403)

print("⑦ 变更签证")
def vo_lines(d, qtys, extra=()):
    """按下推带出的清单行填变更量(0 = 不变更,保存时剔除),extra 为新增清单项"""
    return [dict(l, qty=q) for l, q in zip(d["lines"], qtys)] + list(extra)
NEW_ITEM = {"boqCode": "010801", "name": "外墙涂料", "unit": "m2", "qty": 6000, "price": 4.2}
draft, vo_id = push_save("main_contract", mc_id, "variation_order", "zhangsan",
                         lambda d: {"voType": "design_change", "clientRef": "FCDA/VO/001", "reason": "业主调整外立面做法并核减土方", "lines": vo_lines(d, [-8000, 0, 0])})
check("从主合同下推,带出全部清单行与变更前合同量", len(draft["lines"]) == 3 and float(draft["lines"][0]["contractQty"]) == 12000)
status, res = submit("variation_order", vo_id, "zhangsan")
check("核减后低于累计已计量(5000)被拒绝", status == 400 and "已计量" in str(res.get("message")), res.get("message"))


def vo_save(lines):
    d = get("variation_order", vo_id)
    d["lines"] = lines
    ok(call("PUT", f"/biz/variation_order/{vo_id}", T["zhangsan"], d))
    return get("variation_order", vo_id)


vo_save([dict(draft["lines"][0], qty=-2000), dict(draft["lines"][1], qty=500, price=125)])
status, res = submit("variation_order", vo_id, "zhangsan")
check("调整原清单量但改了单价被拒绝(新单价须新增清单项)", status == 400 and "单价" in str(res.get("message")), res.get("message"))
vo = vo_save(vo_lines(draft, [-2000, 500, 0], [NEW_ITEM]))
check("变更金额 = −7,000 + 60,000 + 25,200 = 78,200(零变更行已剔除)", vo["totalAmount"] == "78200" and len(vo["lines"]) == 3, (vo["totalAmount"], len(vo["lines"])))
ok(submit("variation_order", vo_id, "zhangsan"))
who = run_approvals("variation_order", vo_id, APPROVERS)
check("变更签证超 20 万本位币经总经理审批", get("variation_order", vo_id)["status"] == "approved" and "zhoushi" in who, who)
mc = get("main_contract", mc_id, "lisi")
ln = {l["boqCode"]: l for l in mc["lines"]}
check("回写原清单量:土方 12000→10000、混凝土 3500→4000", float(ln["010101"]["qty"]) == 10000 and float(ln["010501"]["qty"]) == 4000, (ln["010101"]["qty"], ln["010501"]["qty"]))
check("新增清单项追加到主合同", "010801" in ln and float(ln["010801"]["qty"]) == 6000 and float(ln["010801"]["measuredQty"]) == 0)
check("主合同金额 873,600 + 78,200 = 951,800", mc["totalAmount"] == "951800", mc["totalAmount"])
check("变更签证出现在主合同关联单据中", any(x["docType"] == "variation_order" for x in ok(call("GET", f"/links/main_contract/{mc_id}", T["lisi"]))))
_, om3 = push_save("main_contract", mc_id, "owner_measurement", "zhangsan", lambda d: {"period": "2027-01", "lines": [dict(d["lines"][0], qty=5001)]})
status, res = submit("owner_measurement", om3, "zhangsan")
check("计量按变更后清单量控制(土方剩 5000)", status == 400 and "5000" in str(res.get("message")), res.get("message"))
ok(call("DELETE", f"/biz/owner_measurement/{om3}", T["zhangsan"]))
_, vo2 = push_save("main_contract", mc_id, "variation_order", "zhangsan", lambda d: {"currency": "NGN", "reason": "币种测试", "lines": vo_lines(d, [100])})
status, res = submit("variation_order", vo2, "zhangsan")
check("币种与主合同不一致被拒绝", status == 400 and "币种" in str(res.get("message")), res.get("message"))
ok(call("DELETE", f"/biz/variation_order/{vo2}", T["zhangsan"]))
p = next(r for r in ok(call("GET", "/eng/projects", T["zhoushi"])) if r["id"] == project_id)
check("项目看板合同额随变更更新(951,800 × 合同汇率)", abs(p["contract"] - 951_800 * float(mc["rate"])) < 1, p["contract"])

print("⑧ 分包变更签证")
draft, sv_id = push_save("sub_contract", sb_id, "sub_variation", "zhangsan",
                         lambda d: {"voType": "site_instruction", "clientRef": "SV-001", "reason": "现场增加砌体劳务并核减土方", "lines": vo_lines(d, [-8000, 0])})
check("从分包合同下推,带出分包清单与变更前合同量", len(draft["lines"]) == 2 and float(draft["lines"][0]["contractQty"]) == 12000)
status, res = submit("sub_variation", sv_id, "zhangsan")
check("核减后低于累计已结算(5000)被拒绝", status == 400 and "已结算" in str(res.get("message")), res.get("message"))
d = get("sub_variation", sv_id)
d["lines"] = vo_lines(draft, [-1000, 0], [{"boqCode": "SB-03", "name": "砌体劳务", "unit": "m3", "qty": 1500, "price": 3000}])
ok(call("PUT", f"/biz/sub_variation/{sv_id}", T["zhangsan"], d))
sv = get("sub_variation", sv_id)
check("分包变更金额 = −1,800,000 + 4,500,000 = 2,700,000 NGN", sv["totalAmount"] == "2700000" and len(sv["lines"]) == 2, (sv["totalAmount"], len(sv["lines"])))
ok(submit("sub_variation", sv_id, "zhangsan"))
who = run_approvals("sub_variation", sv_id, APPROVERS)
check("未超 20 万本位币,不经总经理", get("sub_variation", sv_id)["status"] == "approved" and "zhoushi" not in who, who)
sb = get("sub_contract", sb_id)
ln = {l["boqCode"]: l for l in sb["lines"]}
check("回写分包清单:土方 12000→11000,新增砌体 1500", float(ln["SB-01"]["qty"]) == 11000 and "SB-03" in ln and float(ln["SB-03"]["qty"]) == 1500)
check("分包合同金额 45,000,000 + 2,700,000 = 47,700,000", sb["totalAmount"] == "47700000", sb["totalAmount"])
mc_after = get("main_contract", mc_id, "lisi")
check("主合同不受分包变更影响", mc_after["totalAmount"] == "951800", mc_after["totalAmount"])
vo_list = ok(call("GET", "/biz/variation_order?pageSize=200", T["zhangsan"]))
sv_list = ok(call("GET", "/biz/sub_variation?pageSize=200", T["zhangsan"]))
check("主合同变更与分包变更分开列示", all(x["id"] != sv_id for x in vo_list["items"]) and any(x["id"] == sv_id for x in sv_list["items"]))
check("分包变更不能当主合同变更打开", call("GET", f"/biz/variation_order/{sv_id}", T["zhangsan"])[0] == 404)
check("分包变更出现在分包合同关联单据中", any(x["docType"] == "sub_variation" for x in ok(call("GET", f"/links/sub_contract/{sb_id}", T["lisi"]))))
_, ss2 = push_save("sub_contract", sb_id, "sub_settlement", "zhangsan", lambda d: {"period": "2026-12", "lines": [dict(d["lines"][0], qty=6001)]})
status, res = submit("sub_settlement", ss2, "zhangsan")
check("结算按变更后分包清单量控制(土方剩 6000)", status == 400 and "6000" in str(res.get("message")), res.get("message"))
ok(call("DELETE", f"/biz/sub_settlement/{ss2}", T["zhangsan"]))

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
