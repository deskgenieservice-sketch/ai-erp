#!/usr/bin/env python3
"""上线准备功能测试(标准库 + 本仓库 node/exceljs 生成测试用 Excel):
组织与人员批量导入(多级上级、负责人、岗位自动新建、角色只对有分配权限的人生效、重复用户名跳过、出错行、初始密码清单)、
期初库存导入(错误行、重复跳过、库存与金额)、上线体检(结构与关键项)、前端由后台提供(生产模式)。

用法:python3 scripts/golive-test.py [API地址]
前提:server 已启动。可重复运行(编码与用户名带时间标签;测试账号结束时停用)。
"""
import base64
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = os.path.join(ROOT, ".tmp")
os.makedirs(TMP, exist_ok=True)
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, (r.read() if raw else json.load(r))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def upload(token, path, data, name="x.xlsx"):
    b = uuid.uuid4().hex
    body = f"--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n".encode() + data + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(API + path, data=body, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={b}", "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def ok(res):
    s, body = res
    if s >= 400:
        raise RuntimeError(f"HTTP {s}: {body.get('message')} {body.get('data')}")
    return body["data"]


def check(name, cond, detail=""):
    global passed, failed
    passed, failed = (passed + 1, failed) if cond else (passed, failed + 1)
    print(f"  {'✓' if cond else '✗'} {name}  {'' if cond else detail}")


def make_xlsx(sheets):
    out = os.path.join(TMP, f"golive-{uuid.uuid4().hex[:8]}.xlsx")
    js = ("const E=require('exceljs');const s=JSON.parse(process.argv[1]);const wb=new E.Workbook();"
          "for(const [n,rows] of s){const ws=wb.addWorksheet(n);rows.forEach(r=>ws.addRow(r));}wb.xlsx.writeFile(process.argv[2]).then(()=>0);")
    subprocess.run(["node", "-e", js, json.dumps(sheets, ensure_ascii=False), out], check=True, cwd=os.path.join(ROOT, "apps/server"))
    data = open(out, "rb").read()
    os.remove(out)
    return data


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["admin", "sysadmin", "zhangsan"]}

print("① 组织与人员批量导入")
s, tpl = call("GET", "/iam/import/template", T["sysadmin"], raw=True)
check("系统管理员可下载导入模板(含组织、人员两张表)", s == 200 and "组织" in zipfile.ZipFile(io.BytesIO(tpl)).read("xl/workbook.xml").decode())
check("普通员工不能导入", call("GET", "/iam/import/template", T["zhangsan"], raw=True)[0] == 403)
P = f"T{TAG}"
NA, NB, NE = f"测试甲{TAG}", f"测试乙{TAG}", f"带角色{TAG}"   # 账号留空由系统生成,按姓名查人
orgs = [["编码*", "名称*", "英文名称", "类型*(公司/部门)", "上级编码", "负责人用户名"],
        [f"{P}-B", "测试二级部门", "", "部门", f"{P}-A", NA],   # 上级写在后面:多轮处理;负责人可填姓名(全公司唯一时)
        [f"{P}-A", "测试一级部门", "Test Dept A", "部门", "HQ", ""],
        [f"{P}-X", "坏上级", "", "部门", "NOPE-XYZ", ""],
        ["bad code!", "非法编码", "", "部门", "", ""]]
users = [["用户名*", "姓名*", "英文名", "部门编码*", "岗位", "角色编码", "邮箱", "手机"],
         ["", NA, "Test A", f"{P}-B", "测试岗位", "employee", "a@example.com", ""],
         ["", NB, "", f"{P}-A", "", "", "", ""],
         [f"u{TAG}v", "非VIP账号", "", f"{P}-A", "", "", "", ""],
         ["", "部门不存在", "", "NOPE-XYZ", "", "", "", ""],
         ["", "坏角色", "", f"{P}-A", "", "no_such_role", "", ""]]
r = ok(upload(T["sysadmin"], "/iam/import", make_xlsx([["组织", orgs], ["人员", users]])))
check("组织:新增 2(上级在后也能建)", r["orgs"]["created"] == 2, r["orgs"])
check("人员:账号留空新增 2", r["users"]["created"] == 2, r["users"])
msgs = " ".join(e["message"] for e in r["errors"])
check("出错行:上级不存在、非法编码、部门不存在、角色不存在、非 VIP 号段账号被拒", all(k in msgs for k in ["NOPE-XYZ", "bad code!", "部门编码", "no_such_role", "VIP"]), r["errors"])
check("系统管理员导入时角色不生效(三员分立)", r["rolesApplied"] is False)
pw = zipfile.ZipFile(io.BytesIO(base64.b64decode(r["passwordsFile"]))).read("xl/sharedStrings.xml").decode()


def find_user(name):
    return next((x for x in ok(call("GET", f"/iam/users?keyword={urllib.parse.quote(name)}&pageSize=20", T["sysadmin"]))["items"] if x["nameZh"] == name), None)


ua, ub = find_user(NA), find_user(NB)
check("新账号为系统生成的 7 位数字", bool(ua and ub) and re.fullmatch(r"\d{7}", ua["username"]) is not None and re.fullmatch(r"\d{7}", ub["username"]) is not None, (ua, ub))
check("初始密码清单含新账号", bool(ua and ub) and ua["username"] in pw and ub["username"] in pw)
check("新账号首次登录须改密", ua and ua.get("mustChangePwd") is True, ua and ua.get("mustChangePwd"))
orgs_all = ok(call("GET", "/iam/orgs", T["sysadmin"]))
b = next((o for o in orgs_all if o["code"] == f"{P}-B"), None)
a = next((o for o in orgs_all if o["code"] == f"{P}-A"), None)
check("二级部门挂在一级部门下,负责人(按姓名)已设", b and a and b["parentId"] == a["id"] and b.get("leaderId") == (ua or {}).get("id"), b)
r3 = ok(upload(T["sysadmin"], "/iam/import", make_xlsx([["人员", [users[0], users[2]]]])))
check("账号留空时同部门同名人员跳过", r3["users"]["created"] == 0 and r3["users"]["skipped"] == 1, r3["users"])
r2 = ok(upload(T["admin"], "/iam/import", make_xlsx([["人员", [users[0], ["", NE, "", f"{P}-A", "", "employee,finance", "", ""]]]])))
check("有分配权限(超级管理员)导入时角色生效", r2["rolesApplied"] is True and r2["users"]["created"] == 1, r2["users"])

print("② 期初库存导入")
whs = {w["code"]: w["id"] for w in ok(call("GET", "/masterdata/warehouses", T["admin"]))}
item = ok(call("POST", "/masterdata/admin/item", T["admin"], {"nameZh": f"期初测试{TAG}", "nameEn": f"Opening Test {TAG}", "uom": "t"}))
rows = [["仓库编码*", "物料编码*", "数量*", "本位币单价*"], ["WH-LOS", item["code"], 120, 4100], ["WH-LOS", item["code"], 5, 1],
        ["NOPE", item["code"], 1, 1], ["WH-TJ", "NOPE", 1, 1], ["WH-TJ", item["code"], -3, 1]]
r = ok(upload(T["admin"], "/trade/stock/opening?date=2026-10-31", make_xlsx([["期初库存", rows]])))
check("导入 1 行,金额 492,000", r["created"] == 1 and abs(r["total"] - 492000) < 0.01, r)
check("出错行:重复、仓库不存在、物料不存在、数量非正", len(r["errors"]) == 4, r["errors"])
st = ok(call("GET", f"/trade/stock?itemId={item['id']}&warehouseId={whs['WH-LOS']}", T["admin"]))
check("库存结存 120、单价 4100", st and float(st[0]["qty"]) == 120 and abs(float(st[0]["avgCost"]) - 4100) < 0.01, st)
r = ok(upload(T["admin"], "/trade/stock/opening", make_xlsx([["期初库存", rows[:2]]])))
check("再次导入同仓库同物料:跳过", r["created"] == 0 and r["skipped"] == 1)
check("普通员工不能导入期初", upload(T["zhangsan"], "/trade/stock/opening", make_xlsx([["期初库存", rows[:2]]]))[0] == 403)
call("PUT", f"/masterdata/admin/item/{item['id']}/active", T["admin"], {"active": False})

print("③ 上线体检")
chk = ok(call("GET", "/system/maintenance/golive-check", T["sysadmin"]))
items = {c["item"]: c for c in chk}
check("包含安全、数据、组织、流程、财务、备份、通知、AI、部署各类", {"安全", "数据", "组织", "流程", "财务", "备份", "通知", "AI", "部署"} <= {c["group"] for c in chk}, {c["group"] for c in chk})
check("演示库:演示数据与演示密码判为未通过", items["演示数据"]["level"] == "fail" and items["演示密码"]["level"] == "fail")
check("每个未通过 / 警告项都有处理办法", all(c.get("fix") for c in chk if c["level"] != "ok"))
check("普通员工不能看上线体检", call("GET", "/system/maintenance/golive-check", T["zhangsan"])[0] == 403)

# 清理:停用测试账号
for n in (NA, NB, NE):
    x = find_user(n)
    if x:
        call("PUT", f"/iam/users/{x['id']}/active", T["sysadmin"], {"isActive": False, "password": "Demo@123"})

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
