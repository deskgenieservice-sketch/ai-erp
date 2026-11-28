#!/usr/bin/env python3
"""合同商法(第 1–5 阶段)端到端测试(只用标准库):合同类型清单与维护权限、合同范本库(权限 / 上传 / 下载 / 现行筛选 / 删除规则)、
合同审批单第一栏(合同类型、是否涉及金额、收支方向、选用范本)的保存与校验。

用法:python3 scripts/contract-legal-test.py [API地址]
前提:已 pnpm db:seed(演示用户 Demo@123:admin 有全部权限,zhangsan 是普通员工),server 已启动,迁移 20261128100000_contract_legal 已执行。
可重复运行:每次新建带时间戳的测试类型 / 范本;结束时删除本次草稿、停用测试类型、废止或删除本次范本。
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw[:1] in (b"{", b"[") else {"raw": raw})
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def upload(token, doc_type, doc_id, name="范本.docx", category=None):
    boundary = uuid.uuid4().hex
    parts = [("docType", doc_type), ("docId", doc_id)] + ([("category", category)] if category else [])
    data = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k, v in parts)
    data += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n".encode("utf-8")
             + b"PK template body " + TAG.encode() + f"\r\n--{boundary}--\r\n".encode())
    req = urllib.request.Request(API + "/attachments", data=data, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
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
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else str(detail)[:400]}")


def sql(statement):
    env = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "apps/server/.env")).read()
    m = re.search(r"DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def approve_all(doc_type, doc_id, rounds=8):
    """有审批待办的人依次同意,直到批复(经办 / 备案节点不在这里处理)"""
    for _ in range(rounds):
        moved = False
        for u in APPROVERS:
            st, res = call("GET", f"/biz/{doc_type}/{doc_id}", T[u])
            if st != 200:
                continue
            task = res["data"]["actions"].get("approveTaskId")
            my = (res["data"].get("wf") or {}).get("myTask") or {}
            if task and my.get("kind", "approve") == "approve":
                ok(call("POST", f"/workflow/tasks/{task}/approve", T[u], {"comment": "同意"}))
                moved = True
                break
        if not moved:
            break
    return ok(call("GET", f"/biz/{doc_type}/{doc_id}", T["admin"]))


def login(u):
    return ok(call("POST", "/auth/login", None, {"username": u, "password": PWD}))["token"]


APPROVERS = ["lisi", "zhaoliu", "wangwu", "qianqi", "zhoushi", "admin"]
T = {u: login(u) for u in ("admin", "zhangsan", "lisi", "zhaoliu", "wangwu", "qianqi", "zhoushi")}
drafts, tpl_ids, test_type_id = [], [], None

try:
    print("① 合同类型清单与维护权限")
    types = ok(call("GET", "/contracts/types", T["zhangsan"]))
    codes = {t["code"]: t for t in types}
    check("预置类型齐全(≥18)", len(types) >= 18, len(types))
    check("通用类型不挂模块(房屋租赁)", codes.get("property_lease", {}).get("module") is None, codes.get("property_lease"))
    check("行业类型挂模块(施工分包 → eng_project)", codes.get("subcontract", {}).get("module") == "eng_project", codes.get("subcontract"))
    check("无金额类默认不涉及金额(保密协议)", codes.get("nda", {}).get("hasAmount") is False, codes.get("nda"))
    body = {"code": f"t_{TAG}", "nameZh": f"测试类型{TAG}", "nameEn": f"Test {TAG}", "category": "expense", "hasAmount": True, "profile": "general", "sort": 999}
    st, _ = call("POST", "/masterdata/admin/contract-type", T["zhangsan"], body)
    check("普通员工不能维护合同类型", st == 403, st)
    test_type_id = ok(call("POST", "/masterdata/admin/contract-type", T["admin"], body))["id"]
    check("管理员可新增合同类型", bool(test_type_id))
    check("新类型出现在下拉清单", any(t["code"] == f"t_{TAG}" for t in ok(call("GET", "/contracts/types", T["zhangsan"]))))

    print("② 合同范本库")
    lst = ok(call("GET", "/contracts/templates", T["zhangsan"]))
    check("普通员工可浏览范本库且不可管理", lst["canManage"] is False, lst.get("canManage"))
    tpl_body = {"contractTypeCode": "service_in", "nameZh": f"技术服务合同范本{TAG}", "nameEn": f"Service Template {TAG}", "language": "bilingual", "version": "v1.0", "status": "pending", "note": "测试"}
    st, _ = call("POST", "/contracts/templates", T["zhangsan"], tpl_body)
    check("普通员工不能新建范本", st == 403, st)
    st, res = call("POST", "/contracts/templates", T["admin"], {**tpl_body, "contractTypeCode": "no_such_type"})
    check("类型不存在不能建范本", st == 400, res.get("message"))
    tpl = ok(call("POST", "/contracts/templates", T["admin"], tpl_body))
    tpl_ids.append(tpl["id"])
    check("新建范本默认待律师审核", tpl["status"] == "pending", tpl.get("status"))
    st, res = upload(T["zhangsan"], "contract_template", tpl["id"])
    check("普通员工不能上传范本文件", st == 403, st)
    st, res = upload(T["admin"], "contract_template", tpl["id"])
    check("管理员上传范本文件", st in (200, 201), res.get("message"))
    file_id = (res.get("data") or {}).get("id")
    st, res = call("GET", f"/attachments/{file_id}/download", T["zhangsan"])
    check("普通员工可下载范本文件", st == 200 and b"template body" in (res.get("raw") or b""), st)
    active = ok(call("GET", "/contracts/templates/active?typeCode=service_in", T["zhangsan"]))
    check("待审核范本不在可选清单", all(x["id"] != tpl["id"] for x in active))
    ok(call("PUT", f"/contracts/templates/{tpl['id']}", T["admin"], {**tpl_body, "status": "active", "version": "v1.1"}))
    active = ok(call("GET", "/contracts/templates/active?typeCode=service_in", T["zhangsan"]))
    hit = next((x for x in active if x["id"] == tpl["id"]), None)
    check("改为现行后出现在可选清单,带文件", bool(hit and hit.get("file")), hit)
    other = ok(call("POST", "/contracts/templates", T["admin"], {**tpl_body, "contractTypeCode": "nda", "nameZh": f"保密协议范本{TAG}", "status": "active"}))
    tpl_ids.append(other["id"])

    print("③ 合同审批单第一栏")
    orgs = {o["code"]: o["id"] for o in ok(call("GET", "/masterdata/orgs", T["zhangsan"]))}
    partners = {p["code"]: p for p in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
    base = ok(call("GET", "/biz/contract_approval/defaults", T["zhangsan"]))
    check("新建默认:涉及金额、支出、套用标准范本", base.get("hasAmount") is True and base.get("incomeExpense") == "expense" and base.get("templateUsage") == "standard",
          {k: base.get(k) for k in ("hasAmount", "incomeExpense", "templateUsage")})
    base.update({
        "currency": "NGN", "totalAmount": 1_500_000, "contractName": f"测试技术服务合同{TAG}", "counterpartyId": partners["S-NG-001"]["id"],
        "language": "bilingual", "ourCompanyId": orgs["HQ"], "performancePlace": "Abuja", "disputeMethod": "arbitration",
        "summary": "测试", "keyTerms": "测试条款", "lines": [],
        "contractTypeCode": "service_in", "hasAmount": True, "incomeExpense": "expense", "templateUsage": "standard", "templateId": tpl["id"],
        "workScope": "软件实施服务", "paymentTerms": "验收后 30 天付清",
    })
    d = ok(call("POST", "/biz/contract_approval", T["zhangsan"], base))
    drafts.append(d["id"])
    got = ok(call("GET", f"/biz/contract_approval/{d['id']}", T["zhangsan"]))
    check("保存合同类型与所选范本", got.get("contractTypeCode") == "service_in" and got.get("templateId") == tpl["id"], {k: got.get(k) for k in ("contractTypeCode", "templateId")})
    check("旧列 contractType 同步写类型编码", got.get("contractType") == "service_in", got.get("contractType"))
    # 引擎约定:草稿保存不做业务校验,提交时校验(先传合同正文,排除缺附件的干扰)
    def submit_bad(name, patch, expect):
        bad = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, **patch}))
        drafts.append(bad["id"])
        upload(T["zhangsan"], "contract_approval", bad["id"], "合同正文.pdf", "body")
        st2, res2 = call("POST", f"/biz/contract_approval/{bad['id']}/submit", T["zhangsan"], {})
        msg = json.dumps(res2, ensure_ascii=False)
        check(name, st2 == 400 and expect in msg, msg[:300])
    submit_bad("范本不属于该类型不能提交", {"templateId": other["id"]}, "不属于该合同类型")
    submit_bad("合同类型不存在不能提交", {"contractTypeCode": "no_such_type", "templateId": None}, "合同类型不存在")
    submit_bad("涉及金额却没选收支方向不能提交", {"incomeExpense": None}, "收支方向")
    d2 = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "contractTypeCode": "nda", "hasAmount": False, "incomeExpense": None, "templateId": other["id"], "contractName": f"测试保密协议{TAG}"}))
    drafts.append(d2["id"])
    got2 = ok(call("GET", f"/biz/contract_approval/{d2['id']}", T["zhangsan"]))
    check("不涉及金额:收支方向记为 none", got2.get("hasAmount") is False and got2.get("incomeExpense") == "none", {k: got2.get(k) for k in ("hasAmount", "incomeExpense")})
    check("详情带出合同类型名称", "保密协议" in json.dumps(got2.get("refNames") or {}, ensure_ascii=False), got2.get("refNames"))

    print("⑤ 合同要素(第 2 阶段)")
    check("保存时按类型写入栏目组(技术服务 → service)", got.get("contractProfile") == "service", got.get("contractProfile"))
    check("不涉及金额:合同金额记 0", float(got2.get("totalAmount") or 0) == 0, got2.get("totalAmount"))
    submit_bad("服务合同缺工作内容不能提交", {"workScope": None}, "合同要素")
    st, res = call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "totalAmount": 0})
    check("涉及金额但金额为 0 不能保存", st == 400, res.get("message"))
    nda0 = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "contractTypeCode": "nda", "hasAmount": False, "incomeExpense": None, "templateId": None, "totalAmount": None}))
    drafts.append(nda0["id"])
    check("不涉及金额:金额留空也能保存(记 0)", float(ok(call("GET", f"/biz/contract_approval/{nda0['id']}", T["zhangsan"])).get("totalAmount") or 0) == 0)
    submit_bad("施工合同竣工早于开工不能提交", {"contractTypeCode": "subcontract", "templateId": None, "contractMode": "unit_price",
                                          "startDate": "2027-03-01", "finishDate": "2027-01-01", "workScope": None}, "竣工日期不能早于开工日期")
    sub_ok = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "contractTypeCode": "subcontract", "templateId": None, "contractMode": "unit_price",
                                                                         "startDate": "2027-01-01", "finishDate": "2027-06-30", "workScope": None, "paymentTerms": None}))
    drafts.append(sub_ok["id"])
    got3 = ok(call("GET", f"/biz/contract_approval/{sub_ok['id']}", T["zhangsan"]))
    check("施工类:栏目组 construction,要素已保存", got3.get("contractProfile") == "construction" and got3.get("contractMode") == "unit_price", {k: got3.get(k) for k in ("contractProfile", "contractMode")})

    print("⑥ 我的合同台账(第 3 阶段)")
    def mine(tab, scope="mine", user="zhangsan"):
        return ok(call("GET", f"/contracts/mine?tab={tab}&scope={scope}", T[user]))
    def row(tab, doc_id, **kw):
        return next((x for x in mine(tab, **kw)["items"] if x["id"] == doc_id), None)
    r0 = row("todo", d["id"])
    check("草稿在「待修改」页签,可删除、可编辑", bool(r0 and r0["actions"]["delete"] and r0["actions"]["edit"]), r0)
    upload(T["zhangsan"], "contract_approval", d["id"], "合同正文.pdf", "body")
    ok(call("POST", f"/biz/contract_approval/{d['id']}/submit", T["zhangsan"], {}))
    r1 = row("approving", d["id"])
    check("提交后在「审批中」:有当前节点、处理人、停留天数,可撤回不可删", bool(r1 and r1["currentStep"] and r1["assignees"] and r1["stayDays"] is not None
                                                          and r1["actions"]["withdraw"] and not r1["actions"]["delete"]), r1)
    cnt = mine("todo")["counts"]
    check("返回各页签计数", set(cnt) == {"todo", "approving", "done", "finance", "stopped"} and cnt["approving"] >= 1, cnt)
    st, _ = call("DELETE", f"/biz/contract_approval/{d['id']}", T["zhangsan"])
    check("审批中不能删除", st == 400, st)
    ok(call("POST", f"/biz/contract_approval/{d['id']}/withdraw", T["zhangsan"], {}))
    r2 = row("todo", d["id"])
    check("撤回后回到「待修改」,可删除", bool(r2 and r2["status"] == "withdrawn" and r2["actions"]["delete"]), r2)
    # 再提交 → 部门负责人驳回 → 可删除;删除后审批记录进审计、流程实例清掉
    ok(call("POST", f"/biz/contract_approval/{d['id']}/submit", T["zhangsan"], {}))
    task = ok(call("GET", f"/biz/contract_approval/{d['id']}", T["lisi"]))["actions"].get("approveTaskId")
    check("部门负责人有待办", bool(task), task)
    ok(call("POST", f"/workflow/tasks/{task}/reject", T["lisi"], {"comment": "条款不全,退回修改"}))
    r3 = row("todo", d["id"])
    check("被驳回后在「待修改」,可删除", bool(r3 and r3["status"] == "rejected" and r3["actions"]["delete"]), r3)
    st, res = call("DELETE", f"/biz/contract_approval/{d['id']}", T["lisi"])
    check("非制单人不能删除", st == 403, st)
    ok(call("DELETE", f"/biz/contract_approval/{d['id']}", T["zhangsan"]))
    drafts.remove(d["id"])
    trail = sql(f"SELECT detail::text FROM \"AuditLog\" WHERE target='contract_approval:{d['id']}' AND action='contract_approval.delete'")
    check("删除后审批记录写入审计(含驳回意见)", "wfTrail" in trail and "条款不全" in trail, trail[:200])
    check("删除后流程实例已清除", sql(f"SELECT count(*) FROM \"WfInstance\" WHERE \"docId\"='{d['id']}'") == "0")
    done = mine("done", scope="all", user="admin")["items"]
    appr = next((x for x in done if x["status"] == "approved"), None)
    if appr:
        st, res = call("DELETE", f"/biz/contract_approval/{appr['id']}", T["admin"])
        check("审批通过的合同不能删除(台账也不给删除按钮)", st in (400, 403) and not appr["actions"]["delete"], (st, appr["actions"]))
    check("「已推送财务」只含涉及金额的已完成合同", all(x["hasAmount"] and x["status"] == "approved" for x in mine("finance", scope="all", user="admin")["items"]))

    print("⑦ 推送财务(第 4 阶段)")
    # a) 直进财务的支出合同:审批通过 → 推送财务
    svc = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "templateId": None, "totalAmount": 1_000_000, "contractName": f"测试推送服务合同{TAG}"}))
    upload(T["zhangsan"], "contract_approval", svc["id"], "合同正文.pdf", "body")
    ok(call("POST", f"/biz/contract_approval/{svc['id']}/submit", T["zhangsan"], {}))
    c = approve_all("contract_approval", svc["id"])
    check("服务合同审批通过并推送财务(直进)", c["status"] == "approved" and c.get("financeMode") == "direct" and float(c.get("currentAmount") or 0) == 1_000_000 and c.get("financePushedAt"),
          {k: c.get(k) for k in ("status", "financeMode", "currentAmount", "financePushedAt")})
    fr = row("finance", svc["id"])
    check("台账「已推送财务」:可登记付款", bool(fr and fr["actions"]["pushTarget"] == "payment" and fr["financeMode"] == "direct"), fr)
    plan = ok(call("GET", f"/finance/payment-plans/contract_approval/{svc['id']}", T["zhangsan"]))
    check("合同收付款计划可用(未排期 = 合同额)", float(plan["unplanned"]) == 1_000_000 and plan["contract"]["direction"] == "out", {k: plan.get(k) for k in ("unplanned", "planned")})
    det = ok(call("GET", f"/biz/contract_approval/{svc['id']}", T["zhangsan"]))
    check("单据页收付只给「登记付款」(另有补充 / 停止合同)", det["actions"].get("pushTargets") == ["payment", "contract_supplement", "contract_termination"], det["actions"].get("pushTargets"))
    pd = ok(call("POST", f"/biz/contract_approval/{svc['id']}/push/payment", T["wangwu"]))
    check("登记付款带出来源与未付余额", pd.get("sourceType") == "contract_approval" and pd.get("sourceId") == svc["id"] and float(pd.get("totalAmount") or 0) == 1_000_000, {k: pd.get(k) for k in ("sourceType", "totalAmount")})
    st, _ = call("POST", f"/biz/contract_approval/{svc['id']}/push/receipt", T["wangwu"])
    check("支出合同不能登记收款", st == 400, st)

    def pay(amount, reason=None):
        body = {**pd, "totalAmount": amount, "_source": {"type": "contract_approval", "id": svc["id"]}, **({"overReason": reason} if reason else {})}
        pid = ok(call("POST", "/biz/payment", T["wangwu"], body))["id"]
        st2, res2 = call("POST", f"/biz/payment/{pid}/submit", T["wangwu"], {})
        return pid, st2, json.dumps(res2, ensure_ascii=False)
    p1, st, msg = pay(600_000)
    check("付款 60 万提交", st in (200, 201), msg[:200])
    approve_all("payment", p1)
    check("付款审批通过后回写已收付 60 万", float(ok(call("GET", f"/biz/contract_approval/{svc['id']}", T["zhangsan"])).get("settledAmount") or 0) == 600_000)
    p2, st, msg = pay(405_000)
    check("超出未付余额 5000(容差 1% 内)未填超额说明不能提交", st == 400 and "超额说明" in msg, msg[:200])
    ok(call("PUT", f"/biz/payment/{p2}", T["wangwu"], {**ok(call("GET", f"/biz/payment/{p2}", T["wangwu"])), "overReason": "汇率尾差"}))
    st, res = call("POST", f"/biz/payment/{p2}/submit", T["wangwu"], {})
    check("填了超额说明后可提交", st in (200, 201), res.get("message"))
    approve_all("payment", p2)
    p3, st, msg = pay(20_000)
    check("超出容差不能提交,提示补充合同", st == 400 and "补充合同" in msg, msg[:200])
    call("DELETE", f"/biz/payment/{p3}", T["wangwu"])

    # b) 收入合同超收:照收,记超收预警
    partners_by = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
    cust = partners_by.get("C-NG-001") or base["counterpartyId"]
    inc = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "templateId": None, "contractTypeCode": "service_out", "incomeExpense": "income",
                                                                    "counterpartyId": cust, "totalAmount": 100_000, "contractName": f"测试收入合同{TAG}"}))
    upload(T["zhangsan"], "contract_approval", inc["id"], "合同正文.pdf", "body")
    ok(call("POST", f"/biz/contract_approval/{inc['id']}/submit", T["zhangsan"], {}))
    approve_all("contract_approval", inc["id"])
    rd = ok(call("POST", f"/biz/contract_approval/{inc['id']}/push/receipt", T["wangwu"]))
    rid = ok(call("POST", "/biz/receipt", T["wangwu"], {**rd, "totalAmount": 120_000, "_source": {"type": "contract_approval", "id": inc["id"]}}))["id"]
    st, res = call("POST", f"/biz/receipt/{rid}/submit", T["wangwu"], {})
    check("收款超出合同额照收(可提交)", st in (200, 201), res.get("message"))
    approve_all("receipt", rid)
    ok(call("POST", "/finance/alerts/scan", T["admin"], {}))
    n = sql(f"SELECT count(*) FROM \"FinanceAlert\" WHERE rule='contract_over_receipt' AND \"docId\"='{inc['id']}'")
    check("触发「合同超收」财务预警", n == "1", n)
    fr2 = row("finance", inc["id"])
    check("台账显示超收 2 万", bool(fr2 and abs(fr2["overAmount"] - 20_000) < 0.01), fr2 and fr2.get("overAmount"))

    # c) 经业务单进财务:施工分包只能生成分包合同,不能直接收付
    bz = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "templateId": None, "contractTypeCode": "subcontract", "contractMode": "unit_price",
                                                                   "startDate": "2027-01-01", "finishDate": "2027-06-30", "retentionPct": 5, "contractName": f"测试分包{TAG}"}))
    upload(T["zhangsan"], "contract_approval", bz["id"], "合同正文.pdf", "body")
    ok(call("POST", f"/biz/contract_approval/{bz['id']}/submit", T["zhangsan"], {}))
    b = approve_all("contract_approval", bz["id"])
    check("施工分包:经业务单进财务", b.get("financeMode") == "business" and b.get("businessDocType") == "sub_contract", {k: b.get(k) for k in ("financeMode", "businessDocType")})
    bzp = ok(call("GET", f"/biz/contract_approval/{bz['id']}", T["zhangsan"]))["actions"].get("pushTargets")
    check("业务单只能生成分包合同(另有补充 / 停止合同)", bzp == ["sub_contract", "contract_supplement", "contract_termination"], bzp)
    sd = ok(call("POST", f"/biz/contract_approval/{bz['id']}/push/sub_contract", T["admin"]))
    check("生成分包合同带出分包商与质保金比例", sd.get("subcontractorId") == base["counterpartyId"] and float(sd.get("retentionRate") or 0) == 5, {k: sd.get(k) for k in ("subcontractorId", "retentionRate")})
    st, _ = call("POST", f"/biz/contract_approval/{bz['id']}/push/payment", T["wangwu"])
    check("经业务单进财务的合同不能直接登记付款", st == 400, st)
    fb = row("finance", bz["id"])
    check("台账提示待生成分包合同", bool(fb and fb["actions"]["pushTarget"] == "sub_contract" and fb["businessDoc"] is None), fb)

    print("⑧ 补充合同 / 停止合同(第 5 阶段)")
    def approved_contract(name, **extra):
        """新建 → 上传正文 → 提交 → 全部同意,返回生效的合同审批单"""
        c0 = ok(call("POST", "/biz/contract_approval", T["zhangsan"], {**base, "templateId": None, "contractName": f"{name}{TAG}", **extra}))
        upload(T["zhangsan"], "contract_approval", c0["id"], "合同正文.pdf", "body")
        ok(call("POST", f"/biz/contract_approval/{c0['id']}/submit", T["zhangsan"], {}))
        return approve_all("contract_approval", c0["id"])

    def follow_up(orig_id, target, att_cat, user="zhangsan", **fields):
        """从合同下推补充 / 停止单 → 保存 → 上传必传附件 → 提交;返回 (单据 id, 提交状态码, 提交返回)"""
        draft = ok(call("POST", f"/biz/contract_approval/{orig_id}/push/{target}", T[user]))
        did = ok(call("POST", f"/biz/{target}", T[user], {**draft, **fields, "_source": {"type": "contract_approval", "id": orig_id}}))["id"]
        upload(T[user], target, did, "协议.pdf", att_cat)
        st2, res2 = call("POST", f"/biz/{target}/{did}/submit", T[user], {})
        return did, st2, json.dumps(res2, ensure_ascii=False)

    def fund(kind, orig_id, amount):
        """按合同下推收款 / 付款单并提交;返回 (单据 id, 提交状态码, 提交返回)"""
        dd = ok(call("POST", f"/biz/contract_approval/{orig_id}/push/{kind}", T["wangwu"]))
        fid = ok(call("POST", f"/biz/{kind}", T["wangwu"], {**dd, "totalAmount": amount, "_source": {"type": "contract_approval", "id": orig_id}}))["id"]
        st2, res2 = call("POST", f"/biz/{kind}/{fid}/submit", T["wangwu"], {})
        return fid, st2, json.dumps(res2, ensure_ascii=False)

    c8 = approved_contract("测试补充停止合同", totalAmount=500_000)
    check("生效合同的下推目标含补充合同、停止合同", {"payment", "contract_supplement", "contract_termination"} <= set(c8["actions"].get("pushTargets") or []), c8["actions"].get("pushTargets"))
    r8 = row("done", c8["id"])
    check("台账「已完成」给补充 / 停止按钮", bool(r8 and r8["actions"]["supplement"] and r8["actions"]["stop"]), r8 and r8["actions"])
    f1, st, msg = fund("payment", c8["id"], 200_000)
    approve_all("payment", f1)
    sd8 = ok(call("POST", f"/biz/contract_approval/{c8['id']}/push/contract_supplement", T["zhangsan"]))
    check("下推补充合同带出原合同与币种", sd8.get("originalId") == c8["id"] and sd8.get("currency") == c8["currency"] and sd8.get("changeType") == "none", {k: sd8.get(k) for k in ("originalId", "currency", "changeType")})

    # a) 补充合同:校验
    s_bad, st, msg = follow_up(c8["id"], "contract_supplement", "body", changeType="none", reason="测试", totalAmount=0)
    check("金额不变且不改期限 / 条款不能提交", st == 400 and "期限或条款" in msg, msg[:200])
    call("DELETE", f"/biz/contract_supplement/{s_bad}", T["zhangsan"])
    s_low, st, msg = follow_up(c8["id"], "contract_supplement", "body", changeType="decrease", reason="减量", totalAmount=400_000)
    check("调减后低于已收付不能提交", st == 400 and "已收付" in msg, msg[:200])
    call("DELETE", f"/biz/contract_supplement/{s_low}", T["zhangsan"])
    # b) 调增 10 万 + 延期:审批中不能再发起停止;生效后更新现行合同额与到期日
    s_ok, st, msg = follow_up(c8["id"], "contract_supplement", "body", changeType="increase", reason="增加服务内容", totalAmount=100_000, newEndDate="2028-12-31")
    check("调增 10 万并延期可提交", st in (200, 201), msg[:200])
    check("补充合同审批中:台账不给补充 / 停止按钮", not (row("done", c8["id"]) or {}).get("actions", {}).get("stop", True))
    st, _ = call("POST", f"/biz/contract_approval/{c8['id']}/push/contract_termination", T["zhangsan"])
    check("有审批中的补充合同时不能下推停止合同", st == 400, st)
    s_doc = approve_all("contract_supplement", s_ok)
    c8b = ok(call("GET", f"/biz/contract_approval/{c8['id']}", T["zhangsan"]))
    check("补充合同生效:现行合同额 60 万、到期日延至 2028-12-31", float(c8b.get("currentAmount") or 0) == 600_000 and str(c8b.get("endDate") or "").startswith("2028-12-31"),
          {k: c8b.get(k) for k in ("currentAmount", "endDate")})
    check("补充合同记下变更后合同额", s_doc["status"] == "approved" and float(s_doc.get("newAmount") or 0) == 600_000, {k: s_doc.get(k) for k in ("status", "newAmount")})

    # c) 停止合同:结算 25 万(已付 20 万 → 我方还需补付 5 万);未执行的收付款计划收回
    ok(call("PUT", f"/finance/payment-plans/contract_approval/{c8['id']}", T["admin"], {"lines": [
        {"term": "首期", "dueDate": "2027-01-31", "amount": 300_000}, {"term": "尾款", "dueDate": "2027-06-30", "amount": 300_000}]}))
    t_ok, st, msg = follow_up(c8["id"], "contract_termination", "agreement", stopDate="2027-03-31", reason="项目取消,双方协商终止", totalAmount=250_000)
    check("停止合同可提交", st in (200, 201), msg[:200])
    t_doc = ok(call("GET", f"/biz/contract_termination/{t_ok}", T["zhangsan"]))
    check("停止单算出差额处理:我方还需补付 50000", "我方还需补付 50000" in str(t_doc.get("diffNote")) and float(t_doc.get("origSettled") or 0) == 200_000, {k: t_doc.get(k) for k in ("diffNote", "origSettled")})
    approve_all("contract_termination", t_ok)
    c8c = ok(call("GET", f"/biz/contract_approval/{c8['id']}", T["zhangsan"]))
    check("停止生效:原合同「已停止」,现行合同额 = 结算金额 25 万", c8c["status"] == "terminated" and float(c8c.get("currentAmount") or 0) == 250_000, {k: c8c.get(k) for k in ("status", "currentAmount")})
    lines = ok(call("GET", f"/finance/payment-plans/contract_approval/{c8['id']}", T["zhangsan"]))["lines"]
    check("收付款计划收回:首期截到已付 20 万,尾款删除", len(lines) == 1 and float(lines[0]["amount"]) == 200_000, [(x["term"], x["amount"]) for x in lines])
    check("已停止的合同只能下推补付差额", c8c["actions"].get("pushTargets") == ["payment"], c8c["actions"].get("pushTargets"))
    rs = row("stopped", c8["id"])
    check("台账「已停止」:办理差额(付款),无补充 / 停止按钮", bool(rs and rs["actions"]["pushTarget"] == "payment" and not rs["actions"]["supplement"] and not rs["actions"]["stop"]), rs and rs["actions"])
    check("「已完成」不再包含已停止的合同", row("done", c8["id"]) is None)
    hist = ok(call("GET", f"/contracts/history/{c8['id']}", T["zhangsan"]))
    check("合同历史:补充 + 停止各一条且都已生效", [h["kind"] for h in hist] == ["supplement", "termination"] and all(h["approvedAt"] for h in hist), [(h["kind"], h["status"], h["approvedAt"]) for h in hist])
    st, _ = call("GET", f"/contracts/history/{c8['id']}", T["zhaoliu"])
    check("看不到合同的人不能看历史", st == 403, st)
    pdd = ok(call("POST", f"/biz/contract_approval/{c8['id']}/push/payment", T["wangwu"]))
    check("补付差额带出 5 万", float(pdd.get("totalAmount") or 0) == 50_000, pdd.get("totalAmount"))
    f2, st, msg = fund("payment", c8["id"], 60_000)
    check("已停止的合同付款不能超过差额(不适用容差)", st == 400 and "终止结算差额" in msg, msg[:200])
    call("DELETE", f"/biz/payment/{f2}", T["wangwu"])
    f3, st, msg = fund("payment", c8["id"], 50_000)
    check("补付差额 5 万可提交", st in (200, 201), msg[:200])
    approve_all("payment", f3)
    c8d = ok(call("GET", f"/biz/contract_approval/{c8['id']}", T["zhangsan"]))
    check("结清后已收付 25 万、无可下推", float(c8d.get("settledAmount") or 0) == 250_000 and not c8d["actions"].get("pushTargets"), {k: c8d.get(k) for k in ("settledAmount",)} | {"push": c8d["actions"].get("pushTargets")})
    st, _ = call("POST", f"/biz/contract_approval/{c8['id']}/push/contract_supplement", T["zhangsan"])
    check("已停止的合同不能再补充", st == 400, st)
    st, _ = call("DELETE", f"/biz/contract_approval/{c8['id']}", T["admin"])
    check("已停止的合同不能删除", st in (400, 403), st)

    # d) 多付退回:⑦ 的服务合同已付 100.5 万,结算 90 万 → 对方应退还 10.5 万,登记收款冲减已收付
    t2, st, msg = follow_up(svc["id"], "contract_termination", "agreement", stopDate="2027-03-31", reason="服务提前结束", totalAmount=900_000)
    check("多付的合同可提交停止", st in (200, 201), msg[:200])
    approve_all("contract_termination", t2)
    sv = ok(call("GET", f"/biz/contract_approval/{svc['id']}", T["zhangsan"]))
    check("多付:只能下推收款(对方退回)", sv["status"] == "terminated" and sv["actions"].get("pushTargets") == ["receipt"], (sv["status"], sv["actions"].get("pushTargets")))
    rdd = ok(call("POST", f"/biz/contract_approval/{svc['id']}/push/receipt", T["wangwu"]))
    check("退回金额带出 10.5 万", float(rdd.get("totalAmount") or 0) == 105_000, rdd.get("totalAmount"))
    f4, st, msg = fund("receipt", svc["id"], 105_000)
    check("登记对方退款可提交", st in (200, 201), msg[:200])
    approve_all("receipt", f4)
    check("退款冲减已收付至 90 万", float(ok(call("GET", f"/biz/contract_approval/{svc['id']}", T["zhangsan"])).get("settledAmount") or 0) == 900_000)

    # e) 不涉及金额的合同(保密协议):停止不填结算金额
    nda = approved_contract("测试保密协议", contractTypeCode="nda", hasAmount=False, incomeExpense="none", totalAmount=0)
    check("保密协议生效且不进财务", nda["status"] == "approved" and not nda.get("financeMode"), {k: nda.get(k) for k in ("status", "financeMode")})
    t3, st, msg = follow_up(nda["id"], "contract_termination", "agreement", stopDate="2027-03-31", reason="合作结束", totalAmount=0)
    check("无金额合同停止不需结算金额", st in (200, 201), msg[:200])
    approve_all("contract_termination", t3)
    nd = ok(call("GET", f"/biz/contract_approval/{nda['id']}", T["zhangsan"]))
    check("无金额合同停止后无可下推", nd["status"] == "terminated" and not nd["actions"].get("pushTargets"), (nd["status"], nd["actions"].get("pushTargets")))

    print("④ 范本删除规则")
    st, res = call("DELETE", f"/contracts/templates/{tpl['id']}", T["admin"])
    check("已被合同引用的范本不能删除", st == 400 and "废止" in (res.get("message") or ""), res.get("message"))
    ok(call("PUT", f"/contracts/templates/{tpl['id']}", T["admin"], {**tpl_body, "status": "obsolete", "version": "v1.1"}))
    active = ok(call("GET", "/contracts/templates/active?typeCode=service_in", T["zhangsan"]))
    check("废止后不再可选", all(x["id"] != tpl["id"] for x in active))
    loose = ok(call("POST", "/contracts/templates", T["admin"], {**tpl_body, "nameZh": f"临时范本{TAG}"}))
    st, _ = call("DELETE", f"/contracts/templates/{loose['id']}", T["admin"])
    check("未被引用的范本可以删除", st == 200, st)
finally:
    # 清理:删本次草稿(须先删草稿,范本才不再被引用)、删 / 废止本次范本、停用测试类型
    for i in drafts:
        call("DELETE", f"/biz/contract_approval/{i}", T["zhangsan"])
    for i in tpl_ids:
        st, _ = call("DELETE", f"/contracts/templates/{i}", T["admin"])
    if test_type_id:
        call("PUT", f"/masterdata/admin/contract-type/{test_type_id}/active", T["admin"], {"active": False})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
