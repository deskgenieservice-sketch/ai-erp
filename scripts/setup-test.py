#!/usr/bin/env python3
"""开通引导端到端测试(只用标准库;docs/ARCHITECTURE.md §19)

⚠️ 只能对「全新 seed:prod 初始化」的空库跑(会改公司名称、建部门岗位人员)。
脚本开头检查引导状态必须是 pending,否则直接退出,防止误改演示库。
推荐用 .tmp/setup-test-run.sh:起一个临时 pgvector 容器 → 迁移 → seed:prod → 起后端 → 跑本脚本 → 删容器。

用法:python3 scripts/setup-test.py <API地址> <admin初始密码>
覆盖:
  ① 全新系统:状态 pending、未选方式、业务模块为空(只有常开)、6 步都未完成
  ② 选「以后再设置」后仍是 pending,有提示;改回推荐设置
  ③ 公司信息:改名、国家、本位币、启用月份同步到帐套;币种不存在 400
  ④ 行业与模块:补依赖;空模块也算确认
  ⑤ 推荐模板按模块变化;建部门(重复编码跳过)、建岗位(默认角色按规则推荐)
  ⑥ 人员:一键三员(第二次不重复建)、加人并设负责人;岗位不属于部门 400
  ⑦ 进度按数据判断;完成后不再需要引导;重新打开
  推荐开通(/setup/quick、/setup/people)与编码 / 英文名选填另见 scripts/quick-setup-test.mjs
"""
import json
import sys
import urllib.error
import urllib.request

API = sys.argv[1]
INIT_PWD = sys.argv[2]
NEW_PWD = "Setup-Test-2026"
passed, failed = 0, 0


def call(method, path, token="", body=None):
    headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})}
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def ok(resp):
    s, r = resp
    assert s in (200, 201), (s, r)
    return r["data"]


# 首次登录先改密码(初始化的 admin 必须改)
s, r = call("POST", "/auth/login", body={"username": "admin", "password": INIT_PWD})
tok = r["data"]["token"]
call("POST", "/auth/change-password", tok, {"oldPassword": INIT_PWD, "newPassword": NEW_PWD})
tok = ok(call("POST", "/auth/login", body={"username": "admin", "password": NEW_PWD}))["token"]

st = ok(call("GET", "/setup/status", tok))
if st.get("state") != "pending":
    print("引导状态不是 pending(不是全新初始化的库),为避免改坏数据,退出。")
    sys.exit(2)

print("① 全新系统")
check("需要引导、还没选方式", st["needed"] and st["mode"] is None, st)
check("业务模块为空(只有常开功能)", st["company"]["modules"] == [], st["company"])
check("6 步都未完成", st["total"] == 6 and st["doneCount"] == 0, st["steps"])
me = ok(call("GET", "/auth/me", tok))
check("登录信息里公司模块为空(管理员选全部公司时不限制)", me["company"] is None or me["company"]["modules"] == [], me.get("company"))

print("② 三种方式")
ok(call("POST", "/setup/mode", tok, {"mode": "later"}))
st = ok(call("GET", "/setup/status", tok))
check("以后再设置:仍需要引导(顶部提示),方式 = later", st["needed"] and st["mode"] == "later")
ok(call("POST", "/setup/mode", tok, {"mode": "recommended"}))
check("改回推荐设置", ok(call("GET", "/setup/status", tok))["mode"] == "recommended")
check("非法方式 400", call("POST", "/setup/mode", tok, {"mode": "magic"})[0] == 400)

print("③ 公司信息")
s, r = call("POST", "/setup/company", tok, {"nameZh": "引导测试有限公司", "nameEn": "Setup Test Ltd.", "code": "STC", "country": "NG", "baseCurrency": "XXX", "startPeriod": "2026-12"})
check("币种不存在 400", s == 400, (s, r.get("message")))
ok(call("POST", "/setup/company", tok, {"nameZh": "引导测试有限公司", "nameEn": "Setup Test Ltd.", "code": "STC", "country": "NG", "baseCurrency": "NGN", "startPeriod": "2026-12"}))
st = ok(call("GET", "/setup/status", tok))
check("公司改名、国家已存", st["company"]["nameZh"] == "引导测试有限公司" and st["company"]["code"] == "STC" and st["company"]["country"] == "NG")
check("帐套本位币 / 启用期间同步", st["book"]["baseCurrency"] == "NGN" and st["book"]["startPeriod"] == "2026-12", st["book"])
check("「公司信息」一步已完成", next(x for x in st["steps"] if x["key"] == "company")["done"])

print("④ 行业与模块")
r = ok(call("POST", "/setup/modules", tok, {"industries": ["engineering"], "modules": ["eng_site"]}))
check("只勾现场管理 → 补上工程项目经营与供应链", set(r["modules"]) == {"eng_site", "eng_project", "scm"}, r)
check("未知模块 400", call("POST", "/setup/modules", tok, {"industries": [], "modules": ["nope"]})[0] == 400)
ok(call("POST", "/setup/modules", tok, {"industries": ["engineering", "trade"], "modules": ["eng_project", "eng_site", "sales", "market", "payroll"]}))
st = ok(call("GET", "/setup/status", tok))
check("「行业与模块」一步已完成", next(x for x in st["steps"] if x["key"] == "modules")["done"])
me = ok(call("GET", "/auth/me", tok))
check("管理员「全部公司」视图的菜单模块 = 公司开通的模块(不是全部模块)", set(me["modules"]) == set(st["company"]["modules"]) and "mfg" not in me["modules"], me["modules"])

print("⑤ 部门与岗位")
tpl = ok(call("GET", "/setup/templates", tok))
codes = [d["code"] for d in tpl]
check("推荐部门随模块:有工程部、销售部、采购部,没有车队 / 生产部", {"ENG", "SAL", "PUR", "FIN", "ADM"} <= set(codes) and "FLT" not in codes and "PRD" not in codes, codes)
fin = next(d for d in tpl if d["code"] == "FIN")
check("推荐岗位带推荐角色(出纳 → 出纳)", next(x for x in fin["positions"] if x["code"] == "FIN-CSH")["roles"] == ["cashier"], fin["positions"])
r = ok(call("POST", "/setup/depts", tok, {"depts": [{k: d[k] for k in ["code", "nameZh", "nameEn", "function"]} for d in tpl if d["code"] in ("FIN", "ENG", "ADM")]}))
check("建了 3 个部门", r["created"] == 3, r)
r = ok(call("POST", "/setup/depts", tok, {"depts": [{"code": "FIN", "nameZh": "财务部", "nameEn": "Finance", "function": "finance"}]}))
check("重复编码跳过", r["created"] == 0 and r["skipped"] == 1, r)
orgs = ok(call("GET", "/iam/orgs", tok))
dept = {o["code"]: o["id"] for o in orgs if o["type"] == "dept"}
tpl = ok(call("GET", "/setup/templates", tok))
check("模板里已建的部门标「已建」", next(d for d in tpl if d["code"] == "FIN")["exists"])
pos = [{"deptId": dept["FIN"], "code": x["code"], "nameZh": x["nameZh"], "nameEn": x["nameEn"], "duty": x["duty"], "level": x["level"]} for x in fin["positions"]]
pos.append({"deptId": dept["ENG"], "code": "ENG-PM", "nameZh": "项目经理", "nameEn": "Project Manager", "duty": None, "level": None})
r = ok(call("POST", "/setup/positions", tok, {"positions": pos}))
check("建了 4 个岗位并写入默认角色", r["created"] == 4 and r["rolesApplied"], r)
plist = {p["code"]: p for p in ok(call("GET", "/iam/positions", tok))}
check("出纳岗位默认角色 = 出纳;财务经理含部门经理", plist["FIN-CSH"]["roleCodes"] == ["cashier"] and "dept_manager" in plist["FIN-MGR"]["roleCodes"], {k: v["roleCodes"] for k, v in plist.items()})
check("职责没填的按名称判断:项目经理 → 工程项目人员", "eng_staff" in plist["ENG-PM"]["roleCodes"], plist["ENG-PM"])

print("⑥ 人员")
admins = ok(call("POST", "/setup/admins", tok))
check("一键建三员:3 个账号、7 位编号、带临时密码", len(admins) == 3 and all(len(a["username"]) == 7 and a["tempPassword"] for a in admins), admins)
check("再点一次不重复建", ok(call("POST", "/setup/admins", tok)) == [])
s, r = call("POST", "/setup/person", tok, {"nameZh": "错岗", "nameEn": "Wrong", "deptId": dept["ENG"], "positionId": plist["FIN-CSH"]["id"]})
check("岗位不属于所选部门 400", s == 400, (s, r.get("message")))
p = ok(call("POST", "/setup/person", tok, {"nameZh": "钱会计", "nameEn": "Qian", "deptId": dept["FIN"], "positionId": plist["FIN-MGR"]["id"], "asLeader": True}))
check("加人返回账号和临时密码", len(p["username"]) == 7 and p["tempPassword"], p)
s, r = call("POST", "/auth/login", body={"username": p["username"], "password": p["tempPassword"]})
check("新人能用临时密码登录(须改密码)", s in (200, 201) and r["data"].get("mustChangePwd") is not False, (s, r))
orgs = {o["code"]: o for o in ok(call("GET", "/iam/orgs", tok))}
check("同时设为财务部负责人", orgs["FIN"]["leaderId"] == p["id"])
st = ok(call("GET", "/setup/status", tok))
# 12-01 起负责人不再卡「人员」完成(有人即完成),缺负责人只在计数里提示
check("有人即「人员」完成;其他部门缺负责人只计数", next(x for x in st["steps"] if x["key"] == "people")["done"] and st["counts"]["deptsWithoutLeader"] == 2, st["counts"])
ok(call("POST", "/setup/leaders", tok, {"items": [{"deptId": dept["ENG"], "leaderId": p["id"]}, {"deptId": dept["ADM"], "leaderId": p["id"]}]}))
st = ok(call("GET", "/setup/status", tok))
check("负责人填齐;三员齐", st["counts"]["deptsWithoutLeader"] == 0 and st["counts"]["threeAdmins"] == 3, st["counts"])

print("⑦ 跳过、完成、重新打开")
ok(call("POST", "/setup/step", tok, {"key": "finance", "skipped": True}))
st = ok(call("GET", "/setup/status", tok))
# 12-01 起资金账户改为「用到时再设」:帐套有本位币即算完成,标了以后再做也不显示为跳过
fin_step = next(x for x in st["steps"] if x["key"] == "finance")
check("财务底座按帐套本位币判完成(没有资金账户也算)", fin_step["done"] and not fin_step["skipped"] and st["counts"]["bankAccounts"] == 0, fin_step)
ok(call("POST", "/setup/finish", tok))
st = ok(call("GET", "/setup/status", tok))
check("完成后不再需要引导", not st["needed"] and st["state"] == "done")
ok(call("POST", "/setup/reopen", tok))
check("可以重新打开引导", ok(call("GET", "/setup/status", tok))["needed"])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
