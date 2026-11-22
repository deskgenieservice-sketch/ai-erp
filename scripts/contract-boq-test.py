#!/usr/bin/env python3
"""合同性质与清单导入端到端测试(标准库 + 本仓库的 node/exceljs 生成测试用 Excel):
合同性质(经营合同有明细;框架协议填上限金额、无明细;意向书 / 普通协议无金额无明细;非经营合同不能下推)、
清单模板(国内 / 国外两种表头)、按模板导入(章节分级、小计跳过、合价核对、缺单位、自定义列)、
国外多工作表 BOQ(表头不在第一行、总价项只有合价、Carried to Summary 跳过)、认不出表头时的处理、导入结果保存到主合同。

用法:python3 scripts/contract-boq-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动。可重复运行(每次新建的合同带时间标签)。
"""
import io
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
import zipfile

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = os.path.join(ROOT, ".tmp")
os.makedirs(TMP, exist_ok=True)
PWD = "Demo@123"
TAG = str(int(time.time()))[-6:]
passed, failed = 0, 0


def call(method, path, token=None, body=None, raw=False):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, (r.read() if raw else json.load(r))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def upload(token, path, name, data):
    boundary = uuid.uuid4().hex
    body = f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n".encode() + data + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + path, data=body, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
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


def make_xlsx(sheets):
    """sheets: [(表名, [[单元格...], ...])] → xlsx 字节(用服务端已装的 exceljs 生成)"""
    out = os.path.join(TMP, f"boq-test-{uuid.uuid4().hex[:8]}.xlsx")
    js = ("const E=require('exceljs');const s=JSON.parse(process.argv[1]);const wb=new E.Workbook();"
          "for(const [n,rows] of s){const ws=wb.addWorksheet(n);rows.forEach(r=>ws.addRow(r));}"
          "wb.xlsx.writeFile(process.argv[2]).then(()=>0);")
    subprocess.run(["node", "-e", js, json.dumps(sheets, ensure_ascii=False), out], check=True, cwd=os.path.join(ROOT, "apps/server"))
    data = open(out, "rb").read()
    os.remove(out)
    return data


def xlsx_strings(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    names = [n for n in z.namelist() if n.startswith("xl/sharedStrings") or n.startswith("xl/worksheets/")]
    return "".join(z.read(n).decode("utf8", "ignore") for n in names)


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": PWD}))["token"] for u in ["zhangsan", "lisi", "wangwu", "zhoushi", "zhengshiyi"]}
partners = {p["code"]: p["id"] for p in ok(call("GET", "/masterdata/partners", T["zhangsan"]))}
projects = ok(call("GET", "/masterdata/projects", T["zhangsan"]))
project_id = next(p["id"] for p in projects if p["code"] == "PJ20260001")
ai_on = ok(call("GET", "/ai/status", T["zhangsan"])).get("configured") if call("GET", "/ai/status", T["zhangsan"])[0] == 200 else False


def new_contract(body):
    d = ok(call("GET", "/biz/main_contract/defaults", T["zhangsan"]))
    d.update({"projectId": project_id, "clientId": partners["C-NG-001"], "currency": "NGN", "contractNo": f"T-{TAG}"})
    d.update(body)
    return call("POST", "/biz/main_contract", T["zhangsan"], d)


def get(doc_id, user="zhangsan"):
    return ok(call("GET", f"/biz/main_contract/{doc_id}", T[user]))


print("① 单据信息与模板")
meta = ok(call("GET", "/biz/main_contract/meta", T["zhangsan"]))
keys = [f["key"] for f in meta["fields"]]
check("主合同有「合同性质」「计价方式」", "contractNature" in keys and "pricingMode" in keys)
check("明细按合同性质启用(只有经营合同)", meta.get("linesWhen") == {"field": "contractNature", "in": ["business"]}, meta.get("linesWhen"))
check("总价 / 费率合同明细标题改为付款节点", any(x["equals"] == "lump" for x in meta.get("linesTitleWhen") or []))
check("主合同开启自定义列", meta.get("customColumns") is True)
check("清单列含章节、项目特征", {"section", "spec"} <= {c["key"] for c in meta["lineColumns"]})
check("销售合同也有合同性质", "contractNature" in [f["key"] for f in ok(call("GET", "/biz/sales_contract/meta", T["zhangsan"]))["fields"]])
s, cn = call("GET", "/biz/main_contract/lines-template?style=cn", T["zhangsan"], raw=True)
check("国内清单模板为中文表头", s == 200 and "综合单价" in xlsx_strings(cn) and "项目特征" in xlsx_strings(cn))
s, intl = call("GET", "/biz/main_contract/lines-template?style=intl", T["zhangsan"], raw=True)
check("国外清单模板为英文 BOQ 表头", s == 200 and "Rate" in xlsx_strings(intl) and "Description" in xlsx_strings(intl))
check("无新建权限不能下载模板", call("GET", "/biz/main_contract/lines-template?style=cn", T["zhengshiyi"], raw=True)[0] == 403)

print("② 按国内模板导入")
hdr = ["章节", "清单编码", "项目名称", "项目特征", "单位", "工程量", "综合单价", "合价", "说明", "图号"]
rows = [hdr,
        ["", "01", "土建工程", "", "", "", "", "", "", ""],
        ["", "01.01", "土方工程", "", "", "", "", "", "", ""],
        ["", "01.01.01", "挖基坑土方", "三类土", "m³", 1250, 8.5, 10625, "", "S-01"],
        ["", "01.01.02", "回填土", "夯填", "m³", 860, 6.2, 5400, "", "S-02"],
        ["", "", "小计", "", "", "", "", 16057, "", ""],
        ["", "01.02", "混凝土工程", "", "", "", "", "", "", ""],
        ["", "01.02.01", "C30 基础", "商品混凝土", "", 320, 95, 30400, "", ""],
        ["", "02", "安装工程", "", "", "", "", "", "", ""],
        ["", "02.01", "给排水管道", "PPR DN25", "m", 500, 12, 6000, "", "P-01"],
        ["", "", "合计", "", "", "", "", 52457, "", ""]]
r = ok(upload(T["zhangsan"], "/biz/main_contract/lines-import?style=cn", "国内清单.xlsx", make_xlsx([["清单", rows]])))
check("识别为标准模板", r["mode"] == "template", r["mode"])
check("读出 4 条子目,跳过小计 / 合计 2 行", len(r["lines"]) == 4 and r["skipped"] == 2, (len(r["lines"]), r["skipped"]))
l0 = r["lines"][0]
check("章节按编码分级", l0.get("section") == "01 土建工程 / 01.01 土方工程", l0.get("section"))
check("项目特征、编码带入", l0.get("spec") == "三类土" and l0.get("boqCode") == "01.01.01")
check("第二章节归属正确", r["lines"][3].get("section") == "02 安装工程", r["lines"][3].get("section"))
kinds = sorted(x["kind"] for x in r["issues"])
check("提示合价不一致与缺单位", kinds == ["amountMismatch", "noUnit"], kinds)
check("缺单位填「项」", r["lines"][2]["unit"] == "项")
check("合计按 工程量 × 单价 计算(不取表里填错的合价)", abs(r["total"] - (10625 + 860 * 6.2 + 320 * 95 + 6000)) < 0.01, r["total"])
check("认不出的「图号」列作为自定义列", [c["label"] for c in r["extraColumns"]] == ["图号"] and l0.get("extra") == {"x1": "S-01"}, (r["extraColumns"], l0.get("extra")))
check("章节小计按一级章节", [s["name"] for s in r["sections"]] == ["01 土建工程", "02 安装工程"], r["sections"])

print("③ 国外多工作表 BOQ")
bill1 = [["PROJECT: ABUJA STAFF QUARTERS"], [], ["Item", "Description", "Unit", "Qty", "Rate", "Amount"],
         ["A", "Mobilisation and demobilisation", "Sum", "", "", 5000],
         ["B", "Site office", "Item", 1, 2500, 2500],
         ["", "Carried to Summary", "", "", "", 7500]]
bill2 = [["BILL No. 2 - SUBSTRUCTURE"], ["Ref", "Description", "Unit", "Quantity", "Rate (NGN)", "Amount (NGN)", "Location"],
         ["2.1", "Excavation to foundation trench", "m3", 120, 4500, 540000, "Block A"],
         ["2.2", "Blinding concrete 1:3:6", "m3", "12.5", "38,000", "475,000.00", "Block A"],
         ["", "Total carried to Summary", "", "", "", "1,015,000"]]
r = ok(upload(T["zhangsan"], "/biz/main_contract/lines-import?style=intl", "BOQ.xlsx", make_xlsx([["Bill 1 Preliminaries", bill1], ["Bill 2 Substructure", bill2]])))
check("自动识别表头(不在第一行)", r["mode"] == "auto" and [s["headerRow"] for s in r["sheets"]] == [3, 2], (r["mode"], r["sheets"]))
check("两张表共 4 条,汇总行跳过", len(r["lines"]) == 4 and r["skipped"] == 2, (len(r["lines"]), r["skipped"]))
m = r["lines"][0]
check("总价项只有合价:数量 1、单价 = 合价", m["qty"] == 1 and m["price"] == 5000, m)
check("表名作为章节前缀", m.get("section") == "Bill 1 Preliminaries" and r["lines"][2].get("section") == "Bill 2 Substructure")
check("千分位与文本数字正确读取", r["lines"][3]["qty"] == 12.5 and r["lines"][3]["price"] == 38000)
check("Location 列作为自定义列", [c["label"] for c in r["extraColumns"]] == ["Location"])
check("合计 1,022,500", abs(r["total"] - 1_022_500) < 0.01, r["total"])

print("④ 认不出的格式")
s, body = upload(T["zhangsan"], "/biz/main_contract/lines-import?style=cn", "x.csv", "甲,乙,丙\n1,2,3\n".encode())
if ai_on:
    check("已配置 AI:交给 AI 认列(此处只要求不报 500)", s in (200, 201, 400), s)
else:
    check("未配置 AI:提示按模板整理", s == 400 and "模板" in str(body.get("message")), body)
s, body = upload(T["zhangsan"], "/biz/main_contract/lines-import?style=cn", "x.xls", b"garbage")
check("不支持的格式给出提示", s == 400 and ".xlsx" in str(body.get("message")), body)

print("⑤ 导入结果保存到主合同")
imp = ok(upload(T["zhangsan"], "/biz/main_contract/lines-import?style=cn", "国内清单.xlsx", make_xlsx([["清单", rows]])))
s, rr = new_contract({"contractNature": "business", "pricingMode": "unit", "lines": imp["lines"], "extraColumns": imp["extraColumns"]})
check("经营合同(单价)保存成功", s in (200, 201), rr)
mc = rr["data"]["id"] if s in (200, 201) else None
if mc:
    d = get(mc)
    check("合同金额 = 清单合计", abs(float(d["totalAmount"]) - imp["total"]) < 0.01, (d["totalAmount"], imp["total"]))
    check("章节、项目特征、自定义列值已保存", d["lines"][0]["section"] == "01 土建工程 / 01.01 土方工程" and d["lines"][0]["spec"] == "三类土" and d["lines"][0]["extra"] == {"x1": "S-01"})
    check("自定义列定义已保存", d["extraColumns"] == [{"key": "x1", "label": "图号"}], d.get("extraColumns"))
s, rr = new_contract({"contractNature": "business", "pricingMode": "lump", "lines": [
    {"name": "预付款", "unit": "项", "qty": 1, "price": 200000}, {"name": "主体完工", "unit": "项", "qty": 1, "price": 500000}]})
check("总价合同以付款节点为明细", s in (200, 201) and float(get(rr["data"]["id"])["totalAmount"]) == 700000, rr)
s, rr = new_contract({"contractNature": "business", "pricingMode": "unit", "lines": []})
check("经营合同没有明细不能保存", s == 400, rr)

print("⑥ 非经营合同")
s, rr = new_contract({"contractNature": "intent", "totalAmount": 0, "lines": [{"name": "x", "unit": "项", "qty": 1, "price": 99}]})
check("意向书:可保存,明细被忽略、金额 0", s in (200, 201) and not get(rr["data"]["id"])["lines"] and float(get(rr["data"]["id"])["totalAmount"]) == 0, rr)
s, rr = new_contract({"contractNature": "framework", "totalAmount": 3_000_000})
fw = rr["data"]["id"]
check("框架协议:金额 = 填写的上限", s in (200, 201) and float(get(fw)["totalAmount"]) == 3_000_000, rr)
ok(call("POST", f"/biz/main_contract/{fw}/submit", T["zhangsan"], {"ccUserIds": []}))
for u in ["lisi", "wangwu", "zhoushi"]:
    t = get(fw, u)["wf"]["myTask"]
    if t:
        ok(call("POST", f"/workflow/tasks/{t['id']}/approve", T[u], {"comment": "同意"}))
d = get(fw)
check("框架协议审批通过", d["status"] == "approved", d["status"])
check("框架协议不显示可下推", not (d.get("actions") or {}).get("push"), d.get("actions"))
s, body = call("POST", f"/biz/main_contract/{fw}/push/owner_measurement", T["zhangsan"])
check("框架协议不能下推业主计量", s == 400 and "框架协议" in str(body.get("message")), body)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
