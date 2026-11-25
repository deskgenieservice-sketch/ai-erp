#!/usr/bin/env python3
"""工程项目链端到端测试(只用标准库)

用法:python3 scripts/eng-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建一个项目及全套单据(同时作为演示数据)。
覆盖:立项 → 生成项目档案;投标 → 下推主合同(BOQ);业主计量(只保留有量行、质保金、超量拦截)
      → 收款(按净额);分包合同 → 对下结算 → 付款;部门负责人自己发起时逐级上溯审批;项目看板汇总;
      变更签证(核减不低于已计量、改价须新增项、币种一致、回写清单与合同额、计量按新清单量控制);
      分包变更签证(核减不低于已结算、回写分包清单与合同额、结算按新清单量控制、与主合同变更分开列示);
      项目成员数据权限(非成员看不到、加入后可见、只有项目经理/管理权限可维护);
      工程领料(库存校验、库管发料确认、移动加权平均出库成本、领料凭证、看板材料成本);
      进度计划与填报(权重合计 100、计划/实际 %、累计不倒退、新计划继承完成情况);
      材料需用计划(限额领料、计划外物料拦截、下推采购申请)、退料(按原出库单价冲减成本、不超未退数量)、甘特图数据。
      领料限额细分到施工部位(按部位编制的计划:领料须填部位、按部位限额、计划外部位拦截)。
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


T = {u: login(u) for u in ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "chenba", "zhengshiyi", "zhaoliu"]}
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
# 本位币金额按各单据自己的汇率(单据日期的日期汇率;汇率每日自动抓取,不能写死种子默认汇率)
rate = lambda dt, i, u="zhangsan": float(get(dt, i, u)["rate"])
check("合同额(本位币)= 873,600 × 合同汇率", abs(p["contract"] - 873_600 * rate("main_contract", mc_id, "lisi")) < 1, p["contract"])
check("产值 = 计量 113,500 × 计量单汇率", abs(p["measured"] - 113_500 * rate("owner_measurement", om_id)) < 1, p["measured"])
check("成本含对下结算 14,200,000 NGN × 结算单汇率", abs(p["subSettled"] - 14_200_000 * rate("sub_settlement", ss_id)) < 1, p["subSettled"])
check("已收/已付按来源单据归集到项目", abs(p["received"] - 107_825 * rate("receipt", rc_id, "wangwu")) < 1 and abs(p["subPaid"] - 10_000_000 * rate("payment", py_id, "wangwu")) < 1, (p["received"], p["subPaid"]))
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

print("⑨ 项目成员数据权限")
check("非项目成员(陈八,阿布贾项目部)看不到本项目主合同", call("GET", f"/biz/main_contract/{mc_id}", T["chenba"])[0] == 403)
check("非成员的列表里也没有", all(x["id"] != mc_id for x in ok(call("GET", "/biz/main_contract?scope=all&pageSize=200", T["chenba"]))["items"]))
users = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["zhangsan"]))}
mem = ok(call("GET", f"/eng/projects/{project_id}/members", T["zhangsan"]))
check("立项人自动成为项目成员,普通成员不能维护名单", any(m["userId"] == users["zhangsan"] for m in mem["members"]) and not mem["canManage"], mem)
status, _ = call("PUT", f"/eng/projects/{project_id}/members", T["zhangsan"], {"members": []})
check("普通成员修改成员名单被拒绝", status == 403)
ok(call("PUT", f"/eng/projects/{project_id}/members", T["lisi"], {"members": [{"userId": users["zhangsan"], "role": "member"}, {"userId": users["chenba"], "role": "member"}]}))
check("加入项目后陈八可以打开主合同、分包合同", call("GET", f"/biz/main_contract/{mc_id}", T["chenba"])[0] == 200 and call("GET", f"/biz/sub_contract/{sb_id}", T["chenba"])[0] == 200)
check("加入项目后列表可见", any(x["id"] == mc_id for x in ok(call("GET", "/biz/main_contract?scope=all&pageSize=200", T["chenba"]))["items"]))
ok(call("PUT", f"/eng/projects/{project_id}/members", T["lisi"], {"members": [{"userId": users["zhangsan"], "role": "member"}]}))
check("移出项目后又看不到", call("GET", f"/biz/main_contract/{mc_id}", T["chenba"])[0] == 403)

print("⑩ 工程领料")
md_items = {i["code"]: i["id"] for i in ok(call("GET", "/masterdata/items", T["zhangsan"]))}
whs = {w["code"]: w["id"] for w in ok(call("GET", "/masterdata/warehouses", T["zhangsan"]))}
CEMENT, WH = md_items["M-CEM-001"], whs["WH-LOS"]
# 先由库管员做一张入库,保证有库存
gr = ok(call("GET", "/biz/goods_receipt/defaults", T["zhengshiyi"]))
gr.update({"currency": "CNY", "warehouseId": WH, "lines": [{"itemId": CEMENT, "qty": 500, "price": 52}]})
gr_id = ok(call("POST", "/biz/goods_receipt", T["zhengshiyi"], gr))["id"]
ok(call("POST", f"/biz/goods_receipt/{gr_id}/submit", T["zhengshiyi"], {}))
run_approvals("goods_receipt", gr_id, ["zhaoliu"])
stock = lambda: ok(call("GET", f"/trade/stock?itemId={CEMENT}&warehouseId={WH}", T["wangwu"]))[0]
before = stock()
mi_id = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": "1# 楼基础垫层", "lines": [{"itemId": CEMENT, "qty": 1e7}]})
status, res = submit("material_issue", mi_id, "zhangsan")
check("领用量超过库存被拒绝", status == 400 and "库存" in str(res.get("message")), res.get("message"))
d = get("material_issue", mi_id)
d["lines"] = [{"itemId": CEMENT, "qty": 120}]
ok(call("PUT", f"/biz/material_issue/{mi_id}", T["zhangsan"], d))
ok(submit("material_issue", mi_id, "zhangsan"))
who = run_approvals("material_issue", mi_id, ["lisi", "zhengshiyi", "wangwu"])
check("领料经部门负责人 → 库管员发料确认", who == ["lisi", "zhengshiyi"], who)
mi = get("material_issue", mi_id)
after = stock()
expect = round(float(before["amount"]) * 120 / float(before["qty"]), 2)
check("出库成本按移动加权平均", abs(float(mi["totalAmount"]) - expect) < 0.02 and float(mi["lines"][0]["price"]) > 0, (mi["totalAmount"], expect))
check("库存数量减少 120", abs(float(before["qty"]) - float(after["qty"]) - 120) < 1e-6, (before["qty"], after["qty"]))
km = ok(call("GET", f"/biz/material_issue/{mi_id}", T["zhengshiyi"]))
check("库管员看得到领料单但看不到成本", km.get("totalAmount") is None and km["lines"][0].get("price") is None, km.get("totalAmount"))
vs = ok(call("GET", f"/finance/vouchers?keyword={mi['docNo']}&pageSize=10", T["wangwu"]))["items"]
vd = ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"])) if vs else {"lines": []}
check("生成领料凭证:借 合同履约成本-材料费 / 贷 库存商品", any(l["accountCode"] == "5401.03" and l["debit"] == mi["totalAmount"] for l in vd["lines"]) and any(l["accountCode"] == "1405" and l["credit"] == mi["totalAmount"] for l in vd["lines"]), [(l["accountCode"], l["debit"], l["credit"]) for l in vd["lines"]])
p = next(r for r in ok(call("GET", "/eng/projects", T["zhoushi"])) if r["id"] == project_id)
check("项目看板材料成本 = 领料成本,计入成本合计", abs(p["material"] - float(mi["totalAmount"])) < 0.01 and abs(p["cost"] - (p["subSettled"] + p["material"] + p["expense"])) < 0.01, (p["material"], p["cost"]))
mi2 = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": "币种测试", "currency": "USD", "lines": [{"itemId": CEMENT, "qty": 1}]})
status, res = submit("material_issue", mi2, "zhangsan")
check("领料单只能用本位币", status == 400, res.get("message"))
ok(call("DELETE", f"/biz/material_issue/{mi2}", T["zhangsan"]))

print("⑪ 进度计划与填报")
TASKS = [
    {"wbsCode": "1", "name": "基础工程", "planStart": "2026-09-01", "planEnd": "2026-10-31", "weight": 30},
    {"wbsCode": "2", "name": "主体结构", "planStart": "2026-11-01", "planEnd": "2027-02-28", "weight": 50},
    {"wbsCode": "3", "name": "装饰装修", "planStart": "2027-03-01", "planEnd": "2027-05-31", "weight": 30},
]
sp_id = create("schedule_plan", "zhangsan", {"projectId": project_id, "version": "实施计划 v1", "lines": TASKS})
status, res = submit("schedule_plan", sp_id, "zhangsan")
check("任务权重合计不是 100 被拒绝", status == 400 and "100" in str(res.get("message")), res.get("message"))
d = get("schedule_plan", sp_id)
d["lines"] = [*TASKS[:2], dict(TASKS[2], weight=20)]
ok(call("PUT", f"/biz/schedule_plan/{sp_id}", T["zhangsan"], d))
ok(submit("schedule_plan", sp_id, "zhangsan"))
run_approvals("schedule_plan", sp_id, APPROVERS)
sp = get("schedule_plan", sp_id)
check("计划审批后成为当前计划,起止日期由任务汇总", sp["isActive"] and sp["planStart"] == "2026-09-01" and sp["planEnd"] == "2027-05-31", (sp["isActive"], sp["planStart"], sp["planEnd"]))
_, pr_id = push_save("schedule_plan", sp_id, "progress_report", "zhangsan",
                     lambda d: {"docDate": "2026-11-30", "summary": "主体结构按计划推进", "lines": [dict(l, pct=q) for l, q in zip(d["lines"], [100, 20, 0])]})
pr = get("progress_report", pr_id)
check("实际完成 = 30×100% + 50×20% = 40%", float(pr["actualPct"]) == 40, pr["actualPct"])
check("计划完成(截至 11-30)= 30 + 50×29/120 ≈ 42.08%", abs(float(pr["planPct"]) - 42.08) < 0.02, pr["planPct"])
ok(submit("progress_report", pr_id, "zhangsan"))
run_approvals("progress_report", pr_id, APPROVERS)
sp = get("schedule_plan", sp_id)
t1 = sp["lines"][0]
check("填报审批后回写任务完成 % 与实际起止", float(t1["actualPct"]) == 100 and t1["actualEnd"] == "2026-11-30" and float(sp["actualPct"]) == 40, (t1["actualPct"], t1["actualEnd"], sp["actualPct"]))
_, pr2 = push_save("schedule_plan", sp_id, "progress_report", "zhangsan", lambda d: {"lines": [dict(l, pct=q) for l, q in zip(d["lines"], [100, 10, 0])]})
status, res = submit("progress_report", pr2, "zhangsan")
check("累计完成低于已确认值被拒绝", status == 400 and "20" in str(res.get("message")), res.get("message"))
ok(call("DELETE", f"/biz/progress_report/{pr2}", T["zhangsan"]))
p = next(r for r in ok(call("GET", "/eng/projects", T["zhoushi"])) if r["id"] == project_id)
check("项目看板显示进度(计划 / 实际)", p["schedule"] and p["schedule"]["actual"] == 40 and p["schedule"]["planned"] > 0, p["schedule"])
sp2_id = create("schedule_plan", "zhangsan", {"projectId": project_id, "version": "调整计划 v2", "lines": [
    dict(TASKS[0]), dict(TASKS[1], planEnd="2027-03-31"), dict(TASKS[2], planStart="2027-04-01", planEnd="2027-06-30", weight=20)]})
ok(submit("schedule_plan", sp2_id, "zhangsan"))
run_approvals("schedule_plan", sp2_id, APPROVERS)
sp2, sp1 = get("schedule_plan", sp2_id), get("schedule_plan", sp_id)
check("新计划生效、旧计划失效,完成情况按任务带入新计划", sp2["isActive"] and not sp1["isActive"] and float(sp2["actualPct"]) == 40, (sp2["isActive"], sp1["isActive"], sp2["actualPct"]))
status, _ = call("POST", f"/biz/schedule_plan/{sp_id}/push/progress_report", T["zhangsan"])
check("失效的旧计划不能再填报", status == 400)

print("⑫ 材料需用计划 / 退料 / 甘特图")
REBAR = md_items["M-STL-001"]
mp_id = create("material_plan", "zhangsan", {"projectId": project_id, "planName": "主体结构阶段水泥", "lines": [{"itemId": CEMENT, "qty": 200, "price": 50}]})
ok(submit("material_plan", mp_id, "zhangsan"))
run_approvals("material_plan", mp_id, APPROVERS)
check("材料计划审批完成,预算 10,000", get("material_plan", mp_id)["status"] == "approved" and get("material_plan", mp_id)["totalAmount"] == "10000")
mi3 = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": "2# 楼", "lines": [{"itemId": CEMENT, "qty": 100}]})
status, res = submit("material_issue", mi3, "zhangsan")
check("超计划领料被拒绝(已领 120,剩 80)", status == 400 and "80" in str(res.get("message")), res.get("message"))
d = get("material_issue", mi3)
d["lines"] = [{"itemId": REBAR, "qty": 1}]
ok(call("PUT", f"/biz/material_issue/{mi3}", T["zhangsan"], d))
status, res = submit("material_issue", mi3, "zhangsan")
check("计划外物料不能领", status == 400 and "计划" in str(res.get("message")), res.get("message"))
d = get("material_issue", mi3)
d["lines"] = [{"itemId": CEMENT, "qty": 50}]
ok(call("PUT", f"/biz/material_issue/{mi3}", T["zhangsan"], d))
ok(submit("material_issue", mi3, "zhangsan"))
run_approvals("material_issue", mi3, ["lisi", "zhengshiyi"])
check("计划内领料 50 通过", get("material_issue", mi3)["status"] == "approved")
p0 = next(r for r in ok(call("GET", "/eng/projects", T["zhoushi"])) if r["id"] == project_id)["material"]
stock0 = stock()
draft = ok(call("POST", f"/biz/material_issue/{mi_id}/push/material_return", T["zhangsan"]))
check("退料单带出未退数量与原出库单价", float(draft["lines"][0]["qty"]) == 120 and float(draft["lines"][0]["price"]) == float(mi["lines"][0]["price"]), draft["lines"])
draft.update({"reason": "垫层完工剩余退库", "lines": [dict(draft["lines"][0], qty=121)]})
mr_id = ok(call("POST", "/biz/material_return", T["zhangsan"], draft))["id"]
status, res = submit("material_return", mr_id, "zhangsan")
check("退料超过未退数量被拒绝", status == 400, res.get("message"))
d = get("material_return", mr_id)
d["lines"] = [dict(d["lines"][0], qty=30)]
ok(call("PUT", f"/biz/material_return/{mr_id}", T["zhangsan"], d))
ok(submit("material_return", mr_id, "zhangsan"))
who = run_approvals("material_return", mr_id, ["lisi", "zhengshiyi"])
mr = get("material_return", mr_id)
check("退料经负责人 → 库管员收料确认", who == ["lisi", "zhengshiyi"], who)
check("回写领料单已退 30、库存 +30", float(get("material_issue", mi_id)["lines"][0]["returnedQty"]) == 30 and abs(float(stock()["qty"]) - float(stock0["qty"]) - 30) < 1e-6)
p1 = next(r for r in ok(call("GET", "/eng/projects", T["zhoushi"])) if r["id"] == project_id)["material"]
check("项目材料成本冲减退料金额", abs((p0 - p1) - float(mr["totalAmount"])) < 0.01, (p0, p1, mr["totalAmount"]))
vs = ok(call("GET", f"/finance/vouchers?keyword={mr['docNo']}&pageSize=10", T["wangwu"]))["items"]
vl = ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"]))["lines"] if vs else []
check("退料凭证:借 库存商品 / 贷 合同履约成本-材料费", any(l["accountCode"] == "1405" and float(l["debit"]) > 0 for l in vl) and any(l["accountCode"] == "5401.03" and float(l["credit"]) > 0 for l in vl))
mi4 = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": "3# 楼", "lines": [{"itemId": CEMENT, "qty": 61}]})
status, res = submit("material_issue", mi4, "zhangsan")
check("退料后计划余量恢复:200 − 170 + 30 = 60", status == 400 and "60" in str(res.get("message")), res.get("message"))
ok(call("DELETE", f"/biz/material_issue/{mi4}", T["zhangsan"]))
pq = ok(call("POST", f"/biz/material_plan/{mp_id}/push/purchase_requisition", T["zhangsan"]))
check("材料计划下推采购申请(带来源计划与物料)", pq["sourceId"] == mp_id and pq["lines"][0]["itemId"] == CEMENT and float(pq["lines"][0]["qty"]) == 200)
g = ok(call("GET", f"/eng/projects/{project_id}/schedule", T["zhangsan"]))
check("甘特图数据:当前计划 3 个任务,含每项计划 / 实际 %", g and len(g["tasks"]) == 3 and g["tasks"][0]["actualPct"] == 100 and "plannedPct" in g["tasks"][1], g and g["tasks"][0])
check("非项目成员看不到甘特图", call("GET", f"/eng/projects/{project_id}/schedule", T["chenba"])[0] == 403)

print("⑪ 领料限额细分到施工部位")
# 钢筋入库 300,保证库存充足
gr = ok(call("GET", "/biz/goods_receipt/defaults", T["zhengshiyi"]))
gr.update({"currency": "CNY", "warehouseId": WH, "lines": [{"itemId": REBAR, "qty": 300, "price": 4200}]})
gr_id = ok(call("POST", "/biz/goods_receipt", T["zhengshiyi"], gr))["id"]
ok(call("POST", f"/biz/goods_receipt/{gr_id}/submit", T["zhengshiyi"], {}))
run_approvals("goods_receipt", gr_id, ["zhaoliu"])
mp2 = create("material_plan", "zhangsan", {"projectId": project_id, "planName": "钢筋按部位编制", "lines": [
    {"itemId": REBAR, "qty": 100, "price": 4200, "part": "1#楼基础"}, {"itemId": REBAR, "qty": 50, "price": 4200, "part": "2#楼基础"}]})
ok(submit("material_plan", mp2, "zhangsan"))
run_approvals("material_plan", mp2, APPROVERS)
check("按部位编制的材料计划审批完成,明细带出施工部位", get("material_plan", mp2)["status"] == "approved" and sorted(l["part"] for l in get("material_plan", mp2)["lines"]) == ["1#楼基础", "2#楼基础"])


def issue_part(qty, part, usage):
    """建领料单(钢筋)并提交;返回 (单据 id, 提交状态码, 响应)"""
    line = {"itemId": REBAR, "qty": qty, **({"part": part} if part else {})}
    mid = create("material_issue", "zhangsan", {"projectId": project_id, "warehouseId": WH, "usage": usage, "lines": [line]})
    st, res = submit("material_issue", mid, "zhangsan")
    return mid, st, res


def issue_approve(mid):
    run_approvals("material_issue", mid, ["lisi", "zhengshiyi"])
    return get("material_issue", mid)["status"] == "approved"


mid, st, res = issue_part(80, "1#楼基础", "部位限额-A1")
check("部位 A(计划 100)领 80 通过提交", st < 400, res)
check("领料单明细保存施工部位", get("material_issue", mid)["lines"][0]["part"] == "1#楼基础")
check("部位 A 领 80 审批通过", issue_approve(mid))
mid, st, res = issue_part(30, "1#楼基础", "部位限额-A2")
check("部位 A 再领 30 超限(剩 20)→ 400", st == 400 and "20" in str(res.get("message")) and "1#楼基础" in str(res.get("message")), res)
ok(call("DELETE", f"/biz/material_issue/{mid}", T["zhangsan"]))
mid, st, res = issue_part(50, "2#楼基础", "部位限额-B")
check("部位 B(计划 50)领 50 通过提交", st < 400, res)
check("部位 B 领 50 审批通过", issue_approve(mid))
mid, st, res = issue_part(10, None, "部位限额-缺部位")
check("计划按部位编制而领料不填部位 → 400", st == 400 and "施工部位" in str(res.get("message")), res)
ok(call("DELETE", f"/biz/material_issue/{mid}", T["zhangsan"]))
mid, st, res = issue_part(1, "3#楼基础", "部位限额-计划外部位")
check("计划里没有的部位 → 400(剩余 0)", st == 400 and "3#楼基础" in str(res.get("message")), res)
ok(call("DELETE", f"/biz/material_issue/{mid}", T["zhangsan"]))

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
