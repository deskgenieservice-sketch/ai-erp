#!/usr/bin/env python3
"""自定义字段 · 端到端测试(只用标准库)

用法:python3 scripts/custom-field-test.py [API地址]
前提:server 已启动(默认 http://127.0.0.1:3101/api),已 pnpm db:seed(演示用户 Demo@123),数据库容器 ai-erp-db 在本机。
可重复运行:本次建的字段在 finally 里停用并从数据库删除(建的演示单据保留,和其他测试一样)。
覆盖:
  ① 权限:普通员工不能管理自定义字段,系统管理员可以;不支持的单据类型 / 不存在的区块 / 跨区块的「排在其后」/ 无选项的下拉 被拒
  ② 布局:字段插在指定字段之后、指定宽度;放进「自定义字段」区块时表单多出该区块
  ③ 填单:必填校验、下拉范围、数字格式;保存后详情、列表(列表显示的字段)取得到值
  ④ 修改留痕、全局检索、Excel 导出、审批条件可选字段(数字 / 下拉进、文本不进)
  ⑤ 停用:表单不再显示,已填的旧值保留
"""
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
import zipfile

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3101/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0
DT = "seal_request"  # 用印申请:表头简单、无明细,适合做载体


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", "Accept-Language": "zh-CN", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, (r.read() if raw else json.load(r))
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
    env = open(os.path.join(ROOT, ".env")).read()
    m = re.search(r"DATABASE_URL=\"?postgres(?:ql)?://([^:]+):([^@]+)@[^/]+/([^?\s\"']+)", env)
    user, _, db = m.groups()
    r = subprocess.run(["docker", "exec", "-i", "ai-erp-db", "psql", "-U", user, "-d", db, "-tA", "-c", statement], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhangsan", "sysadmin"]}
ADMIN, EMP = T["sysadmin"], T["zhangsan"]
created = []


def add_field(body):
    row = ok(call("POST", "/custom-fields", ADMIN, {"docType": DT, **body}))
    created.append(row["id"])
    return row


def new_doc(extra):
    d = ok(call("GET", f"/biz/{DT}/defaults", EMP))
    d.update({"sealType": "company", "docName": "自定义字段测试文件", "copies": 1, "takeOut": False, "purpose": "自定义字段测试", **extra})
    return call("POST", f"/biz/{DT}", EMP, d)


try:
    print("① 权限与校验")
    check("普通员工取单据类型被拒(403)", call("GET", "/custom-fields/doc-types", EMP)[0] == 403)
    types = ok(call("GET", "/custom-fields/doc-types", ADMIN))
    check("系统管理员可取单据类型,含用印申请", any(t["code"] == DT for t in types), [t["code"] for t in types][:5])
    check("不支持的单据类型被拒", call("GET", "/custom-fields?docType=no_such_doc", ADMIN)[0] == 400)
    layout = ok(call("GET", f"/custom-fields/layout?docType={DT}", ADMIN))
    basic = [f for f in layout["fields"] if f["section"] == "basic"]
    anchor = basic[0]["key"]
    other_sec = next((f for f in layout["fields"] if f["section"] != "basic"), None)
    check("布局含自带区块与「自定义字段」区块", any(s["key"] == "custom" for s in layout["sections"]) and len(layout["sections"]) >= 2)
    check("下拉无选项被拒", call("POST", "/custom-fields", ADMIN, {"docType": DT, "labelZh": "坏下拉", "labelEn": "Bad", "type": "select"})[0] == 400)
    check("区块不存在被拒", call("POST", "/custom-fields", ADMIN, {"docType": DT, "labelZh": "坏区块", "labelEn": "Bad", "type": "text", "section": "nope"})[0] == 400)
    if other_sec:
        check("「排在其后」的字段不在该区块被拒", call("POST", "/custom-fields", ADMIN, {"docType": DT, "labelZh": "跨区块", "labelEn": "Bad", "type": "text", "section": "basic", "afterKey": other_sec["key"]})[0] == 400)

    print("② 建字段与布局")
    stamp = str(int(time.time()))
    f_text = add_field({"labelZh": "对方单位", "labelEn": "Counterparty", "type": "text", "required": True, "section": "basic", "afterKey": anchor, "span": 12, "sort": 1})
    f_sel = add_field({"labelZh": "紧急程度", "labelEn": "Urgency", "type": "select", "options": ["普通", "加急", "加急"], "showInList": True, "sort": 2})
    f_num = add_field({"labelZh": "预估页数", "labelEn": "Pages", "type": "number", "sort": 3})
    check("key 自动生成 cf_N", all(re.fullmatch(r"cf_\d+", f["key"]) for f in (f_text, f_sel, f_num)), [f["key"] for f in (f_text, f_sel, f_num)])
    check("下拉选项去重", f_sel["options"] == ["普通", "加急"], f_sel["options"])
    meta = ok(call("GET", f"/biz/{DT}/meta", EMP))
    keys = [f["key"] for f in meta["fields"]]
    check("文本字段插在指定字段之后", keys.index(f_text["key"]) == keys.index(anchor) + 1, keys[:8])
    ft = next(f for f in meta["fields"] if f["key"] == f_text["key"])
    check("宽度为半行、区块为 basic、必填", ft["span"] == 12 and ft["section"] == "basic" and ft["required"], ft)
    fs = next(f for f in meta["fields"] if f["key"] == f_sel["key"])
    check("下拉字段在「自定义字段」区块、列表显示、带选项", fs["section"] == "custom" and fs["list"] and [o["value"] for o in fs["options"]] == ["普通", "加急"], fs)
    check("表单多出「自定义字段」区块", any(s["key"] == "custom" for s in meta["sections"]))

    print("③ 填单校验与取值")
    check("必填未填被拒", new_doc({f_sel["key"]: "普通"})[0] == 400)
    check("下拉值不在范围被拒", new_doc({f_text["key"]: "X", f_sel["key"]: "特急"})[0] == 400)
    check("数字格式不对被拒", new_doc({f_text["key"]: "X", f_num["key"]: "abc"})[0] == 400)
    uniq = f"测试单位{stamp}"
    doc_id = ok(new_doc({f_text["key"]: uniq, f_sel["key"]: "加急", f_num["key"]: "12"}))["id"]
    d = ok(call("GET", f"/biz/{DT}/{doc_id}", EMP))
    doc = d.get("doc", d)
    check("详情取得到自定义字段值(数字已转成数字)", doc.get(f_text["key"]) == uniq and doc.get(f_sel["key"]) == "加急" and doc.get(f_num["key"]) == 12, {k: doc.get(k) for k in (f_text["key"], f_sel["key"], f_num["key"])})
    lst = ok(call("GET", f"/biz/{DT}?page=1&pageSize=20", EMP))
    row = next((r for r in lst["items"] if r["id"] == doc_id), {})
    check("列表行带自定义字段值", row.get(f_sel["key"]) == "加急", row.get(f_sel["key"]))
    stored = json.loads(sql(f"SELECT custom FROM \"SealRequest\" WHERE id = '{doc_id}'") or "{}")
    check("值存在单据表的 custom 列", stored.get(f_text["key"]) == uniq, stored)

    print("④ 留痕、检索、导出、审批条件")
    doc[f_sel["key"]] = "普通"
    ok(call("PUT", f"/biz/{DT}/{doc_id}", EMP, doc))
    changes = ok(call("GET", f"/biz/{DT}/{doc_id}/changes", EMP))
    check("修改留痕含自定义字段", "紧急程度" in json.dumps(changes, ensure_ascii=False), json.dumps(changes, ensure_ascii=False)[:300])
    found = False
    for _ in range(10):  # 检索索引异步更新
        res = ok(call("GET", "/search?" + urllib.parse.urlencode({"q": uniq, "scope": "docs"}), EMP))
        if any(x.get("docId") == doc_id or x.get("id") == doc_id for x in res.get("docs", [])):
            found = True
            break
        time.sleep(1)
    check("全局检索能按自定义文本搜到", found)
    status, xlsx = call("GET", f"/biz/{DT}/export", EMP, raw=True)
    strings = ""
    if status == 200:
        with zipfile.ZipFile(io.BytesIO(xlsx)) as z:
            strings = z.read("xl/sharedStrings.xml").decode("utf-8") if "xl/sharedStrings.xml" in z.namelist() else ""
    check("导出含自定义字段列与值", "预估页数" in strings and uniq in strings, status)
    wdefs = ok(call("GET", "/workflow/definitions", ADMIN))
    cond = next((x["conditionFields"] for x in wdefs if x["docType"] == DT), [])
    ck = [c["key"] for c in cond]
    check("审批条件可选:数字、下拉在,文本不在", f_num["key"] in ck and f_sel["key"] in ck and f_text["key"] not in ck, ck)

    print("⑤ 停用")
    ok(call("PUT", f"/custom-fields/{f_text['id']}", ADMIN, {"active": False}))
    meta2 = ok(call("GET", f"/biz/{DT}/meta", EMP))
    check("停用后表单不再显示", f_text["key"] not in [f["key"] for f in meta2["fields"]])
    d2 = ok(call("GET", f"/biz/{DT}/{doc_id}", EMP))
    doc2 = d2.get("doc", d2)
    doc2.pop(f_text["key"], None)
    ok(call("PUT", f"/biz/{DT}/{doc_id}", EMP, doc2))
    stored2 = json.loads(sql(f"SELECT custom FROM \"SealRequest\" WHERE id = '{doc_id}'") or "{}")
    check("停用字段的旧值保留,其他字段照常保存", stored2.get(f_text["key"]) == uniq and stored2.get(f_sel["key"]) == "普通", stored2)
    check("改位置:换区块后「排在其后」自动清空", ok(call("PUT", f"/custom-fields/{f_num['id']}", ADMIN, {"section": "basic"}))["afterKey"] is None)
finally:
    # 清理:先停用(刷新服务端缓存),再删定义
    for fid in created:
        call("PUT", f"/custom-fields/{fid}", ADMIN, {"active": False})
    if created:
        sql("DELETE FROM \"CustomField\" WHERE id IN (" + ",".join(f"'{i}'" for i in created) + ")")

print(f"\n结果:{passed} 通过,{failed} 失败")
sys.exit(1 if failed else 0)
