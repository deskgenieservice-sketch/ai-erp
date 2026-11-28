#!/usr/bin/env python3
"""每个模块一个设置权限(ARCHITECTURE §21 第 2 步)端到端测试(只用标准库,只读)。

- 权限目录里有各模块的设置权限,名称统一为「××设置(…)」;
- 基础资料按所属模块的设置权限维护:车队调度能维护车辆(含模板下载),不能动仓库;店员能维护餐标 / 房型,不能动仓库;
- 第 3 步起财务人员只维护财务设置(仓库等归各模块设置包);币种与汇率归财务设置;
- 工资档案 / 参数归薪酬设置:人事专员可用,普通员工不可用;期初库存导入归供应链设置。

用法:python3 scripts/module-settings-test.py [API地址]
前提:已 pnpm db:seed、迁移 20261128600000_module_settings_perms 已执行、server 已启动(默认 http://127.0.0.1:3100/api)。
"""
import json
import sys
import urllib.error
import urllib.request

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
PWD = "Demo@123"
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw[:1] in (b"{", b"[") else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        return e.code, (json.loads(raw) if raw[:1] == b"{" else {})


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else str(detail)[:300]}")


def login(u):
    st, body = call("POST", "/auth/login", None, {"username": u, "password": PWD})
    if st not in (200, 201):
        raise RuntimeError(f"登录 {u} 失败:{body.get('message')}")
    return body["data"]["token"]


# 车队调度 / 店员 / 财务人员 / 系统管理员 / 人事专员 / 普通员工
T = {u: login(u) for u in ("admin", "shenershier", "yanshiba", "wangwu", "sysadmin", "chenshisan", "zhangsan")}
tpl = lambda who, entity: call("GET", f"/masterdata/admin/{entity}/template", T[who])[0]

print("① 权限目录:各模块一个设置权限")
meta = call("GET", "/iam/roles/meta", T["admin"])[1]["data"]
names = {p["code"]: p["nameZh"] for m in meta["modules"] for p in m.get("permissions", [])}
for code in ("scm:settings", "eng:settings", "store:settings", "retail:settings", "payroll:settings", "finance:settings",
             "catering:master:manage", "hotel:master:manage", "dorm:master:manage", "logistics:master:manage", "legal:template:manage"):
    check(f"{code} 已登记且名为「××设置」", code in names and "设置" in names[code], names.get(code))
check("「基础数据维护」只剩通用资料(往来单位、物料、项目档案)", "往来单位" in names.get("masterdata:manage", ""), names.get("masterdata:manage"))

print("② 基础资料按模块设置权限维护")
check("车队调度能下载车辆导入模板(以前被通用权限挡住)", tpl("shenershier", "vehicle") == 200, tpl("shenershier", "vehicle"))
check("车队调度不能维护仓库", tpl("shenershier", "warehouse") == 403)
check("店员能维护团餐餐标", tpl("yanshiba", "meal-rate") == 200)
check("店员不能维护仓库", tpl("yanshiba", "warehouse") == 403)
check("财务人员不再维护仓库、门店、劳务班组(第 3 步起归各模块设置包)", all(tpl("wangwu", e) == 403 for e in ("warehouse", "store", "labor-team")))
check("财务人员能维护币种与汇率(财务设置)", tpl("wangwu", "currency") == 200)
check("系统管理员能维护仓库(迁移后带供应链设置)", tpl("sysadmin", "warehouse") == 200)
check("系统管理员不能维护币种与汇率(已归财务设置)", tpl("sysadmin", "currency") == 403)
st, _ = call("POST", "/masterdata/admin/warehouse", T["shenershier"], {"code": "WHX-TEST", "nameZh": "测试仓", "nameEn": "Test WH"})
check("车队调度新建仓库被拒", st == 403, st)

print("③ 薪酬设置与期初库存")
check("人事专员能看工资参数(薪酬设置)", call("GET", "/payroll/params", T["chenshisan"])[0] == 200)
check("人事专员能看工资档案", call("GET", "/payroll/profiles", T["chenshisan"])[0] == 200)
check("普通员工不能看工资参数", call("GET", "/payroll/params", T["zhangsan"])[0] == 403)
me = call("GET", "/auth/me", T["chenshisan"])[1]["data"]
check("人事专员同时保留工资办理(生成 / 发放)", {"payroll:manage", "payroll:settings"} <= set(me["permissions"]))
me = call("GET", "/auth/me", T["sysadmin"])[1]["data"]
check("系统管理员带供应链设置(可导入期初库存)", "scm:settings" in me["permissions"])
me = call("GET", "/auth/me", T["zhangsan"])[1]["data"]
check("普通员工没有任何设置权限", not [p for p in me["permissions"] if p.endswith(":settings") or p.endswith(":master:manage") or p == "masterdata:manage"])

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
