#!/usr/bin/env python3
"""审批流程:驳回续审 / 多选处理人 / 条件分支 端到端测试(只用标准库)

用法:python3 scripts/wf-branch-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。测试临时改写公章用印(seal_request)的流程定义,结束时恢复原定义并撤回测试单据。
覆盖:
  ① 驳回 → 退回发起人;重新提交后已同意节点沿用(意见带到新流程、标 carried),直接回到驳回节点
  ② 撤回后重新提交仍从头审批
  ③ 节点多选处理人:或签(一人同意即过、其他人待办取消)/ 会签(全部同意才过);会签时某个对象找不到人则不能提交
  ④ 条件分支:按条件走对应分支,都不满足走「其他情况」
  ⑤ 保存校验:「其他情况」不在最后、key 重复、某条分支里审批排在经办之后 → 400;旧格式(单个 value)仍可保存
"""
import json
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
DOC = "seal_request"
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


USERS = ["zhangsan", "lisi", "wangwu", "zhoushi", "admin"]
T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in USERS}
UID = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["zhangsan"]))}
ADMIN = T["admin"]
row = next(d for d in ok(call("GET", "/workflow/definitions", ADMIN)) if d["docType"] == DOC)
original = row["definition"]
created = []


def step(key, name, assignee, **kw):
    return {"key": key, "nameZh": name, "nameEn": name, "assignee": assignee, "kind": "approve", **kw}


def put_def(steps):
    return call("PUT", f"/workflow/definitions/{DOC}", ADMIN, {"nameZh": "测试流程", "nameEn": "Test Flow", "enabled": True, "steps": steps, "signedCopy": "none"})


def new_doc(tag, submit=True):
    d = ok(call("GET", f"/biz/{DOC}/defaults", T["zhangsan"]))
    d.update({"sealType": "company", "docName": f"wf-branch-{tag}-{int(time.time() * 1000)}", "copies": 1, "purpose": "流程测试"})
    doc_id = ok(call("POST", f"/biz/{DOC}", T["zhangsan"], d))["id"]
    created.append(doc_id)
    if submit:
        ok(call("POST", f"/biz/{DOC}/{doc_id}/submit", T["zhangsan"], {}))
    return doc_id


def history(doc_id):
    return ok(call("GET", f"/workflow/history/{DOC}/{doc_id}", T["zhangsan"]))


def pending(doc_id):
    """当前待处理的 {用户名: taskId}"""
    names = {v: k for k, v in UID.items()}
    return {names.get(t["assignee"]["id"] if t.get("assignee") else "", "?"): t["id"] for t in history(doc_id)["tasks"] if t["status"] == "pending"}


def act(task, user, verb="approve", comment="同意"):
    return ok(call("POST", f"/workflow/tasks/{task}/{verb}", T[user], {"comment": comment}))


def status(doc_id):
    return ok(call("GET", f"/biz/{DOC}/{doc_id}", T["zhangsan"]))["status"]


try:
    # 人员:zhangsan 发起,lisi 是其部门负责人,zhoushi 总经理,wangwu 普通员工
    three = [
        step("t_a", "部门审批", {"type": "deptLeader"}),
        step("t_b", "总经理审批", {"type": "user", "values": [UID["zhoushi"]]}),
        step("t_c", "复核", {"type": "user", "values": [UID["wangwu"]]}),
    ]
    ok(put_def(three))

    print("① 驳回后重新提交:直接回到驳回节点")
    d1 = new_doc("resume")
    act(pending(d1)["lisi"], "lisi")
    act(pending(d1)["zhoushi"], "zhoushi")
    act(pending(d1)["wangwu"], "wangwu", "reject", "附件不全,请补充")
    check("驳回后单据退回发起人(rejected)", status(d1) == "rejected", status(d1))
    ok(call("POST", f"/biz/{DOC}/{d1}/submit", T["zhangsan"], {}))
    h = history(d1)
    p = pending(d1)
    check("重新提交后只有驳回节点(wangwu)待办", list(p) == ["wangwu"], p)
    check("当前节点 = 第 3 个", h["currentStep"] == 2, h["currentStep"])
    check("前两个节点标为沿用", h.get("carried") == [0, 1], h.get("carried"))
    carried_ok = [t for t in h["tasks"] if t["stepIndex"] in (0, 1) and t["status"] == "approved"]
    check("上一轮两条同意意见带到新流程", len(carried_ok) == 2 and {t["assignee"]["id"] for t in carried_ok} == {UID["lisi"], UID["zhoushi"]}, carried_ok)
    act(p["wangwu"], "wangwu")
    check("驳回节点同意后整单通过", status(d1) == "approved", status(d1))

    print("② 撤回后重新提交:从头审批")
    d2 = new_doc("withdraw")
    act(pending(d2)["lisi"], "lisi")
    ok(call("POST", f"/biz/{DOC}/{d2}/withdraw", T["zhangsan"], {}))
    ok(call("POST", f"/biz/{DOC}/{d2}/submit", T["zhangsan"], {}))
    check("撤回后重提回到第一个节点(lisi)", list(pending(d2)) == ["lisi"], pending(d2))
    check("撤回重提不沿用", history(d2).get("carried") == [], history(d2).get("carried"))

    print("③ 多选处理人:或签 / 会签")
    ok(put_def([step("m_any", "或签", {"type": "user", "values": [UID["lisi"], UID["zhoushi"]], "mode": "any"}),
                step("m_all", "会签", {"type": "user", "values": [UID["lisi"], UID["zhoushi"]], "mode": "all"})]))
    d3 = new_doc("multi")
    p = pending(d3)
    check("或签:两人同时收到待办", set(p) == {"lisi", "zhoushi"}, p)
    act(p["lisi"], "lisi")
    h = history(d3)
    check("或签:一人同意后另一人待办取消", any(t["status"] == "cancelled" and t["stepIndex"] == 0 for t in h["tasks"]) and h["currentStep"] == 1, h["tasks"])
    p = pending(d3)
    check("会签:两人都有待办", set(p) == {"lisi", "zhoushi"}, p)
    act(p["lisi"], "lisi")
    check("会签:一人同意后仍在审批中", status(d3) == "approving" and list(pending(d3)) == ["zhoushi"], pending(d3))
    act(pending(d3)["zhoushi"], "zhoushi")
    check("会签:全部同意后通过", status(d3) == "approved", status(d3))

    # 会签 + 某个部门没设负责人:不能提交,报出是哪一个
    orgs = ok(call("GET", "/masterdata/orgs", T["zhangsan"]))
    with_leader = next((o["code"] for o in orgs if o.get("leaderId")), None)
    without = next((o["code"] for o in orgs if not o.get("leaderId")), None)
    if with_leader and without:
        ok(put_def([step("m_dept", "办事处会签", {"type": "deptLeaderOf", "values": [with_leader, without], "mode": "all"})]))
        d4 = new_doc("noleader", submit=False)
        st, body = call("POST", f"/biz/{DOC}/{d4}/submit", T["zhangsan"], {})
        check("会签对象找不到负责人 → 400 且指出部门", st == 400 and without in str(body.get("message")), (st, body.get("message")))
        ok(put_def([step("m_dept", "办事处或签", {"type": "deptLeaderOf", "values": [with_leader, without], "mode": "any"})]))
        st, _ = call("POST", f"/biz/{DOC}/{d4}/submit", T["zhangsan"], {})
        check("或签时跳过找不到人的部门,仍可提交", st < 400, st)
    else:
        print("  - 跳过:没有同时找到有 / 无负责人的部门")

    print("④ 条件分支")
    field = "baseAmount"  # 发起时总会带上的数值事实

    def branch_def(cond):
        return [{
            "kind": "branch", "key": "g1", "nameZh": "金额分流", "nameEn": "By amount",
            "branches": [
                {"key": "b1", "nameZh": "大额", "nameEn": "Large", "conditions": [cond], "steps": [step("bs1", "总经理", {"type": "user", "values": [UID["zhoushi"]]})]},
                {"key": "b2", "nameZh": "其他情况", "nameEn": "Otherwise", "conditions": [], "steps": [step("bs2", "复核", {"type": "user", "values": [UID["wangwu"]]})]},
            ],
        }]

    ok(put_def(branch_def({"field": field, "op": ">=", "value": 0})))
    d5 = new_doc("branch1")
    check("条件满足走第一条分支(zhoushi)", list(pending(d5)) == ["zhoushi"], pending(d5))
    ok(put_def(branch_def({"field": field, "op": ">", "value": 10 ** 12})))
    d6 = new_doc("branch2")
    check("条件都不满足走「其他情况」(wangwu)", list(pending(d6)) == ["wangwu"], pending(d6))
    ok(put_def(branch_def({"field": "sealType", "op": "==", "value": "company"})))
    d7 = new_doc("branch3")
    check("文字条件(印章类型 == company)命中第一条分支", list(pending(d7)) == ["zhoushi"], pending(d7))

    print("⑤ 保存校验")
    bad = branch_def({"field": field, "op": ">", "value": 1})
    bad[0]["branches"].reverse()
    check("「其他情况」不在最后 → 400", put_def(bad)[0] == 400)
    dup = branch_def({"field": field, "op": ">", "value": 1})
    dup[0]["branches"][1]["steps"][0]["key"] = "bs1"
    check("key 重复 → 400", put_def(dup)[0] == 400)
    order = branch_def({"field": field, "op": ">", "value": 1})
    order[0]["branches"][0]["steps"].insert(0, {**step("h1", "经办", {"type": "initiator"}), "kind": "handle"})
    check("分支里经办之后还有审批 → 400", put_def(order)[0] == 400)
    legacy = [{"key": "old1", "nameZh": "旧格式", "nameEn": "Legacy", "assignee": {"type": "user", "value": UID["lisi"]}}]
    st, _ = put_def(legacy)
    saved = next(d for d in ok(call("GET", "/workflow/definitions", ADMIN)) if d["docType"] == DOC)["definition"]["steps"][0]["assignee"]
    check("旧格式单个 value 仍可保存,并转成 values", st < 400 and saved.get("values") == [UID["lisi"]], saved)
finally:
    # 恢复原定义;在途测试单据撤回
    if original:
        ok(call("PUT", f"/workflow/definitions/{DOC}", ADMIN, {k: original[k] for k in ("nameZh", "nameEn", "enabled", "steps", "signedCopy")}))
    for doc_id in created:
        call("POST", f"/biz/{DOC}/{doc_id}/withdraw", T["zhangsan"], {})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
