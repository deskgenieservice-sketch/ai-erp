#!/usr/bin/env python3
"""行政 / 人事 / 法务申请、业务支付、保证金、采购申请端到端测试(只用标准库)

用法:python3 scripts/oa-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。每次运行新建一组单据(同时作为演示数据)。
覆盖:用印(公章经总经理、外带须填归还日)、办公用品、固定资产(调拨须编号与调入部门)、请假(超 3 天经总经理、天数校验)、
      因公出国(在外天数自动计算)、用工、合同审批、授权委托(不超一年);
      业务支付申请(费用须选科目、凭证科目)、保证金付款与退回(收款单回写、凭证冲保证金、不能做付款);
      采购申请(项目成员可见、下推询价 / 采购订单);业务发起与工作台不再有「规划中」占位;打印模板配置。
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


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


USERS = ["zhangsan", "lisi", "wangwu", "qianqi", "zhoushi", "sunjiu", "zhaoliu", "sysadmin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in USERS}
APPROVERS = ["lisi", "zhaoliu", "wangwu", "qianqi", "zhoushi"]


def create(doc_type, user, body):
    d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
    d.update(body)
    return ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]


def get(doc_type, doc_id, user="zhangsan"):
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T[user]))


def update(doc_type, doc_id, user, patch):
    d = get(doc_type, doc_id, user)
    d.update(patch)
    ok(call("PUT", f"/biz/{doc_type}/{doc_id}", T[user], d))


def upload_file(doc_type, doc_id, user, category=None, task_id=None):
    import uuid
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id)] + ([("category", category)] if category else []) + ([("taskId", task_id)] if task_id else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"doc.pdf\"\r\nContent-Type: application/pdf\r\n\r\n".encode() + b"%PDF-1.4 test" + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + "/attachments", data=data, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {T[user]}"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["data"]


def submit(doc_type, doc_id, user):
    return call("POST", f"/biz/{doc_type}/{doc_id}/submit", T[user], {})


def approve(doc_type, doc_id, max_rounds=6):
    """反复让有待办的人审批,直到流程结束;返回依次审批的人"""
    who = []
    for _ in range(max_rounds):
        progressed = False
        for u in APPROVERS:
            status, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            if status != 200:
                continue
            task = res["data"]["actions"]["approveTaskId"]
            # 批复之后的经办 / 备案节点不在这里处理(要填办理结果),只走审批节点
            my = (res["data"].get("wf") or {}).get("myTask") or {}
            if task and my.get("kind", "approve") == "approve":
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                who.append(u)
                progressed = True
                break
        if not progressed:
            break
    return who


def flow(doc_type, user, body):
    """新建 → 提交 → 审批完,返回 (id, 审批人)"""
    doc_id = create(doc_type, user, body)
    ok(submit(doc_type, doc_id, user))
    return doc_id, approve(doc_type, doc_id)


def voucher_lines(doc_no):
    vs = ok(call("GET", f"/finance/vouchers?keyword={doc_no}&pageSize=10", T["wangwu"]))["items"]
    if not vs:
        return {}
    out = {}
    for l in ok(call("GET", f"/finance/vouchers/{vs[0]['id']}", T["wangwu"]))["lines"]:
        d, c = out.get(l["accountCode"], (0.0, 0.0))
        out[l["accountCode"]] = (d + float(l["debit"]), c + float(l["credit"]))
    return out


md = lambda p: ok(call("GET", f"/masterdata/{p}", T["zhangsan"]))
users = {u["username"]: u["id"] for u in md("users")}
partners = {p["code"]: p["id"] for p in md("partners")}
projects = {p["code"]: p for p in md("projects")}
subjects = {s["code"]: s["code"] for s in md("expense-accounts") if s["isLeaf"]}
orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["zhangsan"]))} if call("GET", "/masterdata/orgs", T["zhangsan"])[0] == 200 else {}

print("① 用印 / 办公用品 / 固定资产")
seal = create("seal_request", "zhangsan", {"sealType": "company", "docName": "阿布贾项目投标文件", "copies": 3, "takeOut": True, "purpose": "投标文件盖章"})
status, res = submit("seal_request", seal, "zhangsan")
check("印章外带未填归还日期被拒绝", status == 400 and "归还" in str(res.get("message")), res.get("message"))
update("seal_request", seal, "zhangsan", {"returnDate": "2026-12-05"})
ok(submit("seal_request", seal, "zhangsan"))
who = approve("seal_request", seal)
check("公章经部门负责人 + 总经理", who == ["lisi", "zhoushi"], who)
_, who = flow("seal_request", "zhangsan", {"sealType": "contract", "docName": "分包合同", "copies": 2, "purpose": "合同盖章"})
check("合同专用章只经部门负责人", who == ["lisi"], who)
sup, who = flow("supplies_request", "zhangsan", {"purpose": "项目部开办", "lines": [{"name": "A4 打印纸", "unit": "箱", "qty": 5, "price": 120}, {"name": "签字笔", "unit": "盒", "qty": 10, "price": 18}]})
check("办公用品申领金额 = 780,部门负责人审批", get("supplies_request", sup)["totalAmount"] == "780" and who == ["lisi"], who)
fa = create("asset_request", "zhangsan", {"actionType": "transfer", "assetName": "全站仪", "qty": 1, "reason": "调拨到阿布贾项目部"})
status, res = submit("asset_request", fa, "zhangsan")
check("调拨未填资产编号被拒绝", status == 400 and "资产编号" in str(res.get("message")), res.get("message"))
update("asset_request", fa, "zhangsan", {"assetCode": "FA-2024-0031"})
status, res = submit("asset_request", fa, "zhangsan")
check("调拨未选调入部门被拒绝", status == 400 and "调入部门" in str(res.get("message")), res.get("message"))
_, who = flow("asset_request", "zhangsan", {"actionType": "purchase", "assetName": "越野皮卡", "qty": 1, "estimate": 260000, "reason": "项目通勤"})
check("申购预估超 5 万经总经理", who[-1] == "zhoushi" and "lisi" in who, who)

print("② 请假 / 出国 / 用工")
lv = create("leave_request", "zhangsan", {"leaveType": "annual", "startDate": "2026-12-01", "endDate": "2026-12-02", "leaveDays": 5, "reason": "回国探亲"})
status, res = submit("leave_request", lv, "zhangsan")
check("请假天数超过起止天数被拒绝", status == 400, res.get("message"))
update("leave_request", lv, "zhangsan", {"leaveDays": 1.5})
ok(submit("leave_request", lv, "zhangsan"))
check("请假 1.5 天只经部门负责人", approve("leave_request", lv) == ["lisi"])
_, who = flow("leave_request", "zhangsan", {"leaveType": "home", "startDate": "2027-01-10", "endDate": "2027-01-30", "leaveDays": 15, "handoverId": users["lisi"], "reason": "探亲假"})
check("请假超 3 天经总经理", who == ["lisi", "zhoushi"], who)
status, _ = call("POST", "/biz/leave_request", T["zhangsan"], {**ok(call("GET", "/biz/leave_request/defaults", T["zhangsan"])), "leaveType": "sick", "startDate": "2026-12-01", "endDate": "2026-12-01", "leaveDays": 0.3, "reason": "x"})
check("请假天数须为 0.5 的倍数", status == 400)
ot, who = flow("overseas_trip", "zhangsan", {"currency": "CNY", "totalAmount": 38000, "countries": "加纳、几内亚", "startDate": "2026-12-03", "endDate": "2026-12-16", "purpose": "市场考察"})
check("出国在外天数自动计算 = 14,经负责人 → 财务 → 总经理", float(get("overseas_trip", ot)["tripDays"]) == 14 and who[0] == "lisi" and who[-1] == "zhoushi" and len(who) == 3, (get("overseas_trip", ot)["tripDays"], who))
_, who = flow("hiring_request", "zhangsan", {"position": "测量员", "headcount": 2, "employmentType": "local", "nationality": "local", "projectId": projects["PJ20260001"]["id"], "reason": "现场测量"})
check("用工审批经部门负责人 + 总经理", who == ["lisi", "zhoushi"], who)

print("③ 合同审批 / 授权委托")
ca = create("contract_approval", "zhangsan", {
    "currency": "NGN", "totalAmount": 24_000_000, "contractName": "阿布贾营地租赁合同", "contractTypeCode": "property_lease", "counterpartyId": partners["S-NG-001"],
    "termMonths": 24, "keyTerms": "押二付六;提前退租须提前 90 天通知", "language": "en", "incomeExpense": "expense", "ourCompanyId": orgs.get("HQ"),
    "performancePlace": "Abuja", "disputeMethod": "arbitration", "summary": "阿布贾营地两年租赁", "templateUsage": "standard",
    "leaseObject": "阿布贾营地 A 区仓库", "leaseStart": "2026-12-01", "leaseEnd": "2028-11-30", "rentCycle": "semiannual",
    "lines": [{"partyType": "counterparty", "partnerId": partners["S-NG-001"], "creditNote": "合作两年,履约良好"}],
})
st, res = submit("contract_approval", ca, "zhangsan")
check("合同审批单未传合同正文不能提交", st == 400 and "合同正文" in str(res.get("message")), res.get("message"))
upload_file("contract_approval", ca, "zhangsan", "body")
ok(submit("contract_approval", ca, "zhangsan"))
who = approve("contract_approval", ca)
check("合同审批:负责人 → 财务(本位币 < 50 万不经总经理)", who[0] == "lisi" and "zhoushi" not in who and len(who) == 2, who)
cad = get("contract_approval", ca)
check("合同审批批复后进入用印经办(示范流程)", cad["status"] == "approved" and (cad["wf"]["handling"] or {}).get("stage") == "seal", cad.get("wf"))
check("当事方明细保存", len(cad["lines"]) == 1 and cad["lines"][0]["partyType"] == "counterparty")
poa = create("poa_request", "zhangsan", {"agentId": users["lisi"], "matter": "代表公司参加 FCDA 开标", "startDate": "2026-12-01", "endDate": "2028-01-01", "scope": "递交投标文件、签署开标记录"})
status, res = submit("poa_request", poa, "zhangsan")
check("授权期限超过一年被拒绝", status == 400 and "一年" in str(res.get("message")), res.get("message"))

print("④ 业务支付申请")
pr = create("payment_request", "zhangsan", {"currency": "CNY", "totalAmount": 3500, "payType": "expense", "payeeId": partners["S-CN-001"], "purpose": "营地网络费"})
status, res = submit("payment_request", pr, "zhangsan")
check("费用类未选费用科目被拒绝", status == 400 and "费用科目" in str(res.get("message")), res.get("message"))
update("payment_request", pr, "zhangsan", {"accountCode": subjects["6602.02"]})
ok(submit("payment_request", pr, "zhangsan"))
who = approve("payment_request", pr)
p = get("payment_request", pr)
acc = voucher_lines(p["docNo"])
check("支付审批:负责人 → 财务", who[0] == "lisi" and len(who) == 2, who)
check("凭证:借 费用科目映射科目 3,500 / 贷 银行存款", acc.get("1002", (0, 0))[1] == 3500 and sum(d for d, _ in acc.values()) == 3500, acc)
pp, _ = flow("payment_request", "zhangsan", {"currency": "CNY", "totalAmount": 20000, "payType": "prepay", "payeeId": partners["S-CN-001"], "purpose": "钢材预付款"})
acc = voucher_lines(get("payment_request", pp)["docNo"])
check("预付款凭证:借 预付账款 1123", acc.get("1123", (0, 0))[0] == 20000, acc)

print("⑤ 保证金付款与退回")
dp, who = flow("deposit_payment", "zhangsan", {"currency": "CNY", "totalAmount": 100000, "depositType": "bid", "payeeId": partners["C-NG-001"], "projectId": projects["PJ20260001"]["id"], "refundDue": "2027-03-01", "purpose": "FCDA 宿舍楼投标保证金"})
d = get("deposit_payment", dp)
check("保证金付款审批完成,凭证:借 其他应收款-保证金", d["status"] == "approved" and voucher_lines(d["docNo"]).get("1221.02", (0, 0))[0] == 100000)
draft = ok(call("POST", f"/biz/deposit_payment/{dp}/push/receipt", T["wangwu"]))
check("下推收款单带出退回金额与来源", float(draft["totalAmount"]) == 100000 and draft["sourceType"] == "deposit_payment")
draft.update({"totalAmount": 60000, "method": "TT"})
rc = ok(call("POST", "/biz/receipt", T["wangwu"], draft))["id"]
ok(submit("receipt", rc, "wangwu"))
approve("receipt", rc)
rcd = get("receipt", rc, "wangwu")
check("退回 60,000 后回写已退回", get("deposit_payment", dp)["refundedAmount"] == "60000")
check("退回凭证:借 银行存款 / 贷 其他应收款-保证金", voucher_lines(rcd["docNo"]).get("1221.02", (0, 0))[1] == 60000)
draft = ok(call("POST", f"/biz/deposit_payment/{dp}/push/receipt", T["wangwu"]))
check("再次退回只带剩余 40,000", float(draft["totalAmount"]) == 40000)
bad = ok(call("GET", "/biz/payment/defaults", T["wangwu"]))
bad.update({"partnerId": partners["C-NG-001"], "sourceType": "deposit_payment", "sourceId": dp, "totalAmount": 1000, "currency": "CNY"})
py = ok(call("POST", "/biz/payment", T["wangwu"], bad))["id"]
status, res = submit("payment", py, "wangwu")
pyd = get("payment", py, "wangwu")
# 来源单据只能经下推带入:直接填写的来源被丢弃,付款单挂不到保证金上(或提交被拒)
check("保证金不能下付款单", status == 400 or not pyd.get("sourceId"), (status, res.get("message"), pyd.get("sourceId")))
if status == 400:
    ok(call("DELETE", f"/biz/payment/{py}", T["wangwu"]))
else:
    call("POST", f"/biz/payment/{py}/withdraw", T["wangwu"])
    call("DELETE", f"/biz/payment/{py}", T["wangwu"])

print("⑥ 采购申请")
pj = projects["PJ20260003"]["id"]
items = {i["code"]: i["id"] for i in md("items")}
pq, who = flow("purchase_requisition", "sunjiu", {"currency": "CNY", "projectId": pj, "needDate": "2026-12-20", "reason": "钢材备货", "lines": [{"itemId": items["M-STL-001"], "qty": 30, "price": 4150}]})
check("采购申请经部门负责人审批", who == ["zhaoliu"] and get("purchase_requisition", pq, "sunjiu")["totalAmount"] == "124500", who)
rq = ok(call("POST", f"/biz/purchase_requisition/{pq}/push/purchase_inquiry", T["sunjiu"]))
po = ok(call("POST", f"/biz/purchase_requisition/{pq}/push/purchase_order", T["sunjiu"]))
check("采购申请可下推询价单与采购订单", rq["projectId"] == pj and len(rq["lines"]) == 1 and po["lines"][0]["qty"] == 30)

print("⑦ 规划占位已清空")
launch = ok(call("GET", "/workflow/launch", T["zhoushi"]))
planned = [i["nameZh"] for g in launch for i in g["items"] if i.get("status") == "planned"]
check("业务发起没有「规划中」流程", not planned, planned)
names = {i["nameZh"] for g in launch for i in g["items"]}
check("业务发起含行政 / 人事 / 法务 / 财务新流程", {"用印申请", "请假审批", "授权委托审批", "业务支付申请", "保证金付款单"} <= names, names)
# 业务发起只列本人有权新建的单据:公司领导没有采购申请的新建权限
check("业务发起不列无权新建的单据", "采购申请" not in names, names)

print("⑧ 打印模板")
rows = ok(call("GET", "/system/print-templates", T["sysadmin"]))
check("可配置打印模板的单据含报价单、请假单", {"quotation", "leave_request"} <= {r["docType"] for r in rows})
check("业务人员不能配置打印模板", call("GET", "/system/print-templates", T["sunjiu"])[0] == 403 and call("PUT", "/system/print-templates/quotation", T["sunjiu"], {})[0] == 403)
tpl = {"title": "QUOTATION 报价单", "orientation": "landscape", "showApprovals": False, "showAmountInWords": True,
       "hiddenFields": ["costAmount", "marginRate"], "hiddenColumns": ["costPrice"], "signatures": ["报价人", "审核"], "headerNote": None, "footerNote": "本报价有效期内有效"}
ok(call("PUT", "/system/print-templates/quotation", T["sysadmin"], tpl))
got = ok(call("GET", "/print-templates/quotation", T["sunjiu"]))
check("保存后打印页读到模板(隐藏成本与毛利、横向、自定义签字栏)", got["hiddenColumns"] == ["costPrice"] and got["orientation"] == "landscape" and got["signatures"] == ["报价人", "审核"])
check("未知单据类型不能配置", call("PUT", "/system/print-templates/no_such_doc", T["sysadmin"], tpl)[0] == 404)
check("签字栏超过 8 个被拒绝", call("PUT", "/system/print-templates/quotation", T["sysadmin"], {**tpl, "signatures": [f"S{i}" for i in range(9)]})[0] == 400)
ok(call("DELETE", "/system/print-templates/leave_request", T["sysadmin"]))
check("未配置的单据返回默认版式", ok(call("GET", "/print-templates/leave_request", T["zhangsan"]))["orientation"] == "portrait")

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
