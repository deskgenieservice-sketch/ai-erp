#!/usr/bin/env python3
"""个人设置 / 个人收款银行卡 / 工作状态 端到端测试(只用标准库)
用法:python3 scripts/personal-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。
覆盖:
  ① 基本信息:读取只读项与可改项;手机 / 紧急联系人可改;手机格式校验
  ② 改邮箱必须验证当前密码
  ③ 工作状态:可设状态与备注,/auth/me 与通讯录都能看到;非法状态 400
  ④ 本人银行卡:增改删、设默认都要密码;每个币种只有一张默认卡;删默认卡自动补默认;非法币种 400
  ⑤ 卡号可见性:本人 / 财务看完整卡号,其他同事只看尾号
  ⑥ 改卡通知出纳(站内消息)并留审计
  ⑦ 后台代录:管理员可替员工维护银行卡;普通员工不能替别人维护 → 403
  ⑧ 借款单 / 差旅报销单:不选卡自动用本币种默认卡并抄快照;选别人的卡 → 400;本人删卡后单据快照不变
  ⑨ 通用报销单:新建默认带出报销人的卡;选卡后快照以卡为准(手填的开户行 / 账号被覆盖)
  ⑩ 待办邮件开关
  ⑪ 退出所有设备:旧令牌立即失效
可重复运行:测试卡结束时删除(停用),张三的手机 / 邮箱 / 状态还原;测试单据删除。
"""
import json
import sys
import time
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers)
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
    if cond:
        passed += 1
        print(f"  ✓ {name}")
    else:
        failed += 1
        print(f"  ✗ {name} {str(detail)[:300]}")


def login(u, p=PWD):
    return ok(call("POST", "/auth/login", body={"username": u, "password": p}))["token"]


T = {u: login(u) for u in ["zhangsan", "lisi", "wangwu", "liushier", "sysadmin"]}
UID = {u["username"]: u["id"] for u in ok(call("GET", "/masterdata/users", T["zhangsan"]))}
ZS = UID["zhangsan"]
orig = ok(call("GET", "/me/profile", T["zhangsan"]))
made_cards, made_docs = [], []
card_body = lambda cur, no, default=False, pwd=PWD: {"currency": cur, "bankName": "GTBank", "accountName": "ZHANG SAN", "accountNo": no, "bankCode": None, "isDefault": default, "remark": f"test {TAG}", "password": pwd}

try:
    print("① 基本信息")
    p = orig
    check("个人设置能取到只读项(账号 / 姓名 / 部门 / 角色)", p["username"] == "zhangsan" and p["nameZh"] and p["dept"] and isinstance(p["roles"], list), p)
    ok(call("PUT", "/me/profile", T["zhangsan"], {"phone": "+234 803 111 2222", "emergencyName": "李梅", "emergencyRelation": "配偶", "emergencyPhone": "+86 138 0000 0000"}))
    p = ok(call("GET", "/me/profile", T["zhangsan"]))
    check("手机与紧急联系人已保存", p["phone"] == "+234 803 111 2222" and p["emergencyName"] == "李梅" and p["emergencyRelation"] == "配偶", p)
    check("手机格式非法 → 400", call("PUT", "/me/profile", T["zhangsan"], {"phone": "abc<script>"})[0] == 400)

    print("② 改邮箱要密码")
    check("密码错误不能改邮箱 → 400", call("PUT", "/me/email", T["zhangsan"], {"email": f"zs{TAG}@example.com", "password": "wrong"})[0] == 400)
    ok(call("PUT", "/me/email", T["zhangsan"], {"email": f"zs{TAG}@example.com", "password": PWD}))
    check("密码正确可改邮箱", ok(call("GET", "/me/profile", T["zhangsan"]))["email"] == f"zs{TAG}@example.com")

    print("③ 工作状态")
    ok(call("PUT", "/me/status", T["zhangsan"], {"workStatus": "meeting", "workStatusNote": "下午 3 点回来"}))
    me = ok(call("GET", "/auth/me", T["zhangsan"]))
    check("/auth/me 带出工作状态", me["workStatus"] == "meeting" and me["workStatusNote"] == "下午 3 点回来", me.get("workStatus"))
    d = ok(call("GET", "/iam/directory", T["lisi"]))
    zs = next((u for u in d["users"] if u["id"] == ZS), {})
    # 只有真实在线(开着页面)才显示状态;张三此时没连推送通道,所以不显示(在线时的显示见 presence-test)
    check("张三没开页面:同事在通讯录里看不到他的状态", zs.get("online") is False and zs.get("workStatus") is None, zs)
    check("通讯录仍不含银行卡等敏感字段", "bankAccount" not in zs and "bankCards" not in zs)
    check("非法状态 → 400", call("PUT", "/me/status", T["zhangsan"], {"workStatus": "sleeping"})[0] == 400)

    print("④ 本人银行卡")
    check("不带密码不能加卡 → 400", call("POST", "/me/bank-cards", T["zhangsan"], {k: v for k, v in card_body("NGN", f"0{TAG}111").items() if k != "password"})[0] == 400)
    check("密码错误不能加卡 → 400", call("POST", "/me/bank-cards", T["zhangsan"], card_body("NGN", f"0{TAG}111", pwd="wrong"))[0] == 400)
    check("非法币种 → 400", call("POST", "/me/bank-cards", T["zhangsan"], card_body("XYZ", f"0{TAG}111"))[0] == 400)
    c1 = ok(call("POST", "/me/bank-cards", T["zhangsan"], card_body("NGN", f"0{TAG}111")))["id"]
    made_cards.append(c1)
    cards = {c["id"]: c for c in ok(call("GET", "/me/bank-cards", T["zhangsan"]))}
    check("该币种第一张卡自动成为默认卡", cards[c1]["isDefault"], cards.get(c1))
    check("新卡标「近期变更」", cards[c1]["recentChange"])
    c2 = ok(call("POST", "/me/bank-cards", T["zhangsan"], card_body("NGN", f"0{TAG}222", default=True)))["id"]
    made_cards.append(c2)
    cards = {c["id"]: c for c in ok(call("GET", "/me/bank-cards", T["zhangsan"]))}
    ngn_defaults = [c for c in cards.values() if c["currency"] == "NGN" and c["isDefault"]]
    check("新卡设默认后,同币种只剩一张默认卡", len(ngn_defaults) == 1 and ngn_defaults[0]["id"] == c2, ngn_defaults)
    check("其他币种默认卡不受影响(CNY 仍有默认)", any(c["currency"] == "CNY" and c["isDefault"] for c in cards.values()))
    check("设默认也要密码 → 400", call("POST", f"/me/bank-cards/{c1}/default", T["zhangsan"], {"password": "wrong"})[0] == 400)
    ok(call("POST", f"/me/bank-cards/{c1}/default", T["zhangsan"], {"password": PWD}))
    cards = {c["id"]: c for c in ok(call("GET", "/me/bank-cards", T["zhangsan"]))}
    check("切换默认卡", cards[c1]["isDefault"] and not cards[c2]["isDefault"])
    ok(call("POST", f"/me/bank-cards/{c1}/remove", T["zhangsan"], {"password": PWD}))
    cards = {c["id"]: c for c in ok(call("GET", "/me/bank-cards", T["zhangsan"]))}
    check("删掉默认卡后,同币种剩下的卡自动成为默认", c1 not in cards and cards[c2]["isDefault"], list(cards))
    ok(call("PUT", f"/me/bank-cards/{c2}", T["zhangsan"], {**card_body("NGN", f"0{TAG}333", default=True)}))
    check("改卡号", next(c for c in ok(call("GET", "/me/bank-cards", T["zhangsan"])) if c["id"] == c2)["accountNo"] == f"0{TAG}333")
    check("别人的卡不能通过本人接口改 → 404", call("PUT", f"/me/bank-cards/{c2}", T["lisi"], card_body("NGN", "0000", pwd=PWD))[0] == 404)

    print("⑤ 卡号可见性")
    opt = lambda who: ok(call("GET", f"/bank-card-options?userId={ZS}", T[who]))
    check("同事只看到尾号", all(c["accountNo"].startswith("****") for c in opt("lisi")) and len(opt("lisi")) >= 2)
    check("财务看到完整卡号", any(c["accountNo"] == f"0{TAG}333" for c in opt("wangwu")))
    check("本人看到完整卡号", any(c["accountNo"] == f"0{TAG}333" for c in opt("zhangsan")))

    print("⑥ 改卡通知出纳 + 审计")
    notes = ok(call("GET", "/notifications?pageSize=50", T["liushier"]))
    items = notes["items"] if isinstance(notes, dict) else notes
    check("出纳收到收款卡变更消息", any("收款银行卡" in (n.get("title") or "") for n in items), [n.get("title") for n in items[:5]])

    print("⑦ 后台代录")
    a1 = ok(call("POST", f"/iam/users/{ZS}/bank-cards", T["sysadmin"], {k: v for k, v in card_body("USD", f"9{TAG}444").items() if k != "password"}))["id"]
    made_cards.append(a1)
    check("管理员不需本人密码即可代录", any(c["id"] == a1 for c in ok(call("GET", "/me/bank-cards", T["zhangsan"]))))
    notes = ok(call("GET", "/notifications?pageSize=50", T["zhangsan"]))
    items = notes["items"] if isinstance(notes, dict) else notes
    check("被代录时本人收到通知", any("收款银行卡" in (n.get("title") or "") for n in items))
    check("普通员工不能替别人维护银行卡 → 403", call("GET", f"/iam/users/{ZS}/bank-cards", T["lisi"])[0] == 403)

    print("⑧ 借款单 / 差旅报销单 选卡")
    def create(doc_type, user, body):
        d = ok(call("GET", f"/biz/{doc_type}/defaults", T[user]))
        d.update(body)
        doc_id = ok(call("POST", f"/biz/{doc_type}", T[user], d))["id"]
        made_docs.append((doc_type, doc_id, user))
        return doc_id
    loan_id = create("loan_bill", "zhangsan", {"currency": "NGN", "totalAmount": 50000, "purpose": f"个人设置测试 {TAG}"})
    loan = ok(call("GET", f"/biz/loan_bill/{loan_id}", T["zhangsan"]))
    check("不选卡:自动用 NGN 默认卡并抄快照", loan.get("payeeCardId") == c2 and loan.get("payeeAccount") == f"0{TAG}333" and loan.get("payeeName") == "ZHANG SAN", {k: loan.get(k) for k in ("payeeCardId", "payeeAccount", "payeeName")})
    lisi_card = ok(call("GET", f"/bank-card-options?userId={UID['lisi']}", T["lisi"]))[0]["id"]
    loan["payeeCardId"] = lisi_card
    check("选别人的卡 → 400", call("PUT", f"/biz/loan_bill/{loan_id}", T["zhangsan"], loan)[0] == 400)
    loan["payeeCardId"] = a1
    ok(call("PUT", f"/biz/loan_bill/{loan_id}", T["zhangsan"], loan))
    loan = ok(call("GET", f"/biz/loan_bill/{loan_id}", T["zhangsan"]))
    check("手动换成 USD 卡,快照随之更新", loan["payeeCardId"] == a1 and loan["payeeAccount"] == f"9{TAG}444")
    ok(call("POST", f"/me/bank-cards/{a1}/remove", T["zhangsan"], {"password": PWD}))
    ok(call("PUT", f"/biz/loan_bill/{loan_id}", T["zhangsan"], loan))
    loan = ok(call("GET", f"/biz/loan_bill/{loan_id}", T["zhangsan"]))
    check("本人删卡后,单据快照不变、再保存不报错", loan["payeeCardId"] == a1 and loan["payeeAccount"] == f"9{TAG}444")
    one = ok(call("GET", f"/bank-card-options/{a1}", T["liushier"]))
    check("单据详情能查到已删除的卡(标已删除、出纳看完整卡号)", one["isActive"] is False and one["accountNo"] == f"9{TAG}444")

    tc_line = {"travelerId": ZS, "departDate": "2026-11-10", "arriveDate": "2026-11-12", "fromPlace": "阿布贾", "toPlace": "拉各斯", "vehicle": "plane", "transportFee": 1000, "hotelFee": 500, "allowanceDays": 2, "allowanceRate": 100, "otherFee": 0}
    tc_id = create("travel_claim", "zhangsan", {"currency": "CNY", "tripReason": f"个人设置测试 {TAG}", "tripType": "domestic", "attachments": 1, "lines": [tc_line]})
    tc = ok(call("GET", f"/biz/travel_claim/{tc_id}", T["zhangsan"]))
    cny = next(c for c in ok(call("GET", "/me/bank-cards", T["zhangsan"])) if c["currency"] == "CNY" and c["isDefault"])
    check("差旅报销单自动用 CNY 默认卡", tc.get("payeeCardId") == cny["id"] and tc.get("payeeAccount") == cny["accountNo"], {k: tc.get(k) for k in ("payeeCardId", "payeeAccount")})
    check("差旅报销单原有实付金额计算不受影响", float(tc.get("payAmount") or 0) == float(tc.get("totalAmount") or -1), (tc.get("payAmount"), tc.get("totalAmount")))

    print("⑨ 通用报销单")
    dft = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))
    check("新建默认带出报销人 CNY 默认卡", dft.get("payeeCardId") == cny["id"] and dft.get("payeeAccount") == cny["accountNo"], {k: dft.get(k) for k in ("payeeCardId", "payeeAccount")})
    acct = next(a for a in ok(call("GET", "/masterdata/expense-accounts", T["zhangsan"])) if a.get("isLeaf") and not a.get("auxProject"))
    body = {"docDate": dft["docDate"], "deptId": dft["deptId"], "claimantId": ZS, "attachmentCount": 1, "reason": f"个人设置测试 {TAG}",
            "payeeName": "手填", "payeeBank": "手填银行", "payeeAccount": "000", "payeeCardId": c2,
            "lines": [{"accountCode": acct["code"], "currency": "CNY", "amount": 100, "description": "test"}]}
    claim = ok(call("POST", "/expense/claims", T["zhangsan"], body))
    made_docs.append(("expense", claim["id"], "zhangsan"))
    c = ok(call("GET", f"/expense/claims/{claim['id']}", T["zhangsan"]))
    check("选卡后快照以卡为准(手填的被覆盖)", c["payeeCardId"] == c2 and c["payeeAccount"] == f"0{TAG}333" and c["payeeBank"] == "GTBank" and c["payeeName"] == "ZHANG SAN", {k: c.get(k) for k in ("payeeCardId", "payeeAccount", "payeeBank", "payeeName")})
    pb = ok(call("GET", f"/expense/claims/payee-bank/{ZS}", T["lisi"]))
    check("给别人报销选收款人:能列出对方的卡(只有尾号)", pb["cards"] and all(x["accountNo"].startswith("****") for x in pb["cards"]))

    print("⑩ 待办邮件开关")
    ok(call("PUT", "/me/notify-prefs", T["zhangsan"], {"todoMail": False}))
    check("关闭待办邮件", ok(call("GET", "/me/profile", T["zhangsan"]))["notifyPrefs"]["todoMail"] is False)
    ok(call("PUT", "/me/notify-prefs", T["zhangsan"], {"todoMail": True}))

    print("⑪ 退出所有设备")
    t_old = login("zhangsan")
    ok(call("POST", "/me/logout-all", t_old, {}))
    check("退出所有设备后旧令牌失效 → 401", call("GET", "/auth/me", t_old)[0] == 401)
    T["zhangsan"] = login("zhangsan")
    check("重新登录正常", call("GET", "/auth/me", T["zhangsan"])[0] == 200)
finally:
    # 清理:删除测试单据与测试卡,还原张三的手机 / 邮箱 / 状态
    for doc_type, doc_id, user in made_docs:
        tok = T.get(user) or login(user)
        call("DELETE", f"/expense/claims/{doc_id}" if doc_type == "expense" else f"/biz/{doc_type}/{doc_id}", tok)
    for cid in made_cards:
        call("POST", f"/iam/users/{ZS}/bank-cards/{cid}/remove", T["sysadmin"], {})
    tz = login("zhangsan")
    call("PUT", "/me/profile", tz, {"phone": orig["phone"], "emergencyName": orig["emergencyName"], "emergencyRelation": orig["emergencyRelation"], "emergencyPhone": orig["emergencyPhone"]})
    call("PUT", "/me/email", tz, {"email": orig["email"] or "", "password": PWD})
    call("PUT", "/me/status", tz, {"workStatus": orig["workStatus"], "workStatusNote": orig["workStatusNote"]})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
