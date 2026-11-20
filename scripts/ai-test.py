#!/usr/bin/env python3
"""自然语言查数 + 发票识别端到端测试(只用标准库)

用法:python3 scripts/ai-test.py [API地址]
前提:已执行 pnpm db:seed,server 已启动,并已跑过 trade / eng 测试(有演示单据)。
覆盖(不依赖大模型):查询描述编译与执行、数据权限(参与项目 / 全部)、字段权限(库管员不能查金额)、
      无权数据集、字段白名单与参数化(防注入)、条件类型校验、重复报销拦截。
覆盖(需要服务端已配置 AI,未配置时跳过):自然语言提问 → 查询描述;图片 / PDF 发票识别与重复报销提示。
"""
import json
import random
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
FIXTURES = Path(__file__).parent / "fixtures"
passed, failed, skipped = 0, 0, 0


def call(method, path, token=None, body=None, timeout=240):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def upload(path, token, file_path, mime):
    boundary = uuid.uuid4().hex
    data = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{file_path.name}\"\r\nContent-Type: {mime}\r\n\r\n").encode() \
        + file_path.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(API + path, data=data, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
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


def skip(name):
    global skipped
    skipped += 1
    print(f"  - 跳过:{name}")


T = {u: ok(call("POST", "/auth/login", body={"username": u, "password": "Demo@123"}))["token"] for u in ["zhoushi", "zhangsan", "zhengshiyi", "sunjiu"]}
run = lambda user, spec: call("POST", "/ask/run", T[user], {"spec": spec})
total_of = lambda user, doc: ok(call("GET", f"/biz/{doc}?scope=all&status=approved&pageSize=1", T[user]))["total"]

print("① 查询描述编译与执行")
r = ok(run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "*", "agg": "count"}, {"field": "baseAmount", "agg": "sum"}]}))
check("已审批销售合同数量与列表一致", r["rows"][0]["m0"] == total_of("zhoushi", "sales_contract"), (r["rows"][0], total_of("zhoushi", "sales_contract")))
check("默认只统计已审批单据,并说明给用户", "只统计已审批单据" in r["interpretation"]["filters"])
r = ok(run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "baseAmount", "agg": "sum"}], "groupBy": [{"field": "customerId"}], "limit": 5}))
check("按客户分组:分组列显示编码 + 名称", r["rows"] and all(isinstance(x["g0"], str) for x in r["rows"]) and r["columns"][0]["labelZh"] == "客户", r["rows"][:2])
r = ok(run("zhoushi", {"dataset": "owner_measurement", "metrics": [{"field": "baseAmount", "agg": "sum"}], "groupBy": [{"field": "docDate", "granularity": "month"}],
                       "filters": [{"field": "docDate", "op": "between", "value": ["2026-01-01", "2026-12-31"]}]}))
check("按月分组且按月份升序", r["rows"] and [x["g0"] for x in r["rows"]] == sorted(x["g0"] for x in r["rows"]) and len(r["rows"][0]["g0"]) == 7, r["rows"][:3])
r = ok(run("zhoushi", {"dataset": "expense_claim_line", "metrics": [{"field": "baseAmount", "agg": "sum"}], "groupBy": [{"field": "accountCode"}], "includeAllStatus": True}))
check("报销明细按费用科目汇总", r["rows"] and r["dataset"]["code"] == "expense_claim_line")
r = ok(run("zhoushi", {"dataset": "main_contract", "metrics": [{"field": "*", "agg": "count"}], "groupBy": [{"field": "status"}], "includeAllStatus": True}))
check("状态分组显示中文名称", all(x["g0"] in ("草稿", "审批中", "已审批", "已驳回", "已撤回") for x in r["rows"]), r["rows"])

print("② 权限")
r = ok(run("zhangsan", {"dataset": "main_contract", "metrics": [{"field": "*", "agg": "count"}]}))
check("工程人员只统计参与项目的主合同(与本人列表一致)", r["rows"][0]["m0"] == total_of("zhangsan", "main_contract"), (r["rows"][0]["m0"], total_of("zhangsan", "main_contract")))
all_mc = ok(run("zhoushi", {"dataset": "main_contract", "metrics": [{"field": "*", "agg": "count"}]}))["rows"][0]["m0"]
check("总经理统计全部主合同(≥ 工程人员)", all_mc >= r["rows"][0]["m0"])
status, res = run("zhangsan", {"dataset": "sales_contract", "metrics": [{"field": "*", "agg": "count"}]})
check("没有查看权限的数据集被拒绝", status == 400 and "sales_contract" in res.get("message", ""), res.get("message"))
check("目录里也没有无权数据集", all(d["code"] != "sales_contract" for d in ok(call("GET", "/ask/catalog", T["zhangsan"]))))
status, res = run("zhengshiyi", {"dataset": "material_issue", "metrics": [{"field": "baseAmount", "agg": "sum"}]})
check("库管员不能查被隐藏的金额字段", status == 403, res.get("message"))
check("库管员可以按数量统计领料单", run("zhengshiyi", {"dataset": "material_issue", "metrics": [{"field": "*", "agg": "count"}]})[0] in (200, 201))

print("③ 校验与防注入")
status, _ = run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": 'baseAmount") FROM "User"; --', "agg": "sum"}]})
check("非白名单字段被拒绝", status == 400)
status, _ = run("zhoushi", {"dataset": "SalesContract\" t; DROP TABLE \"User\"; --", "metrics": [{"field": "*", "agg": "count"}]})
check("非白名单数据集被拒绝", status == 400)
r = ok(run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "*", "agg": "count"}], "filters": [{"field": "contractNo", "op": "eq", "value": "x'; DELETE FROM \"Partner\"; --"}]}))
check("条件值作为参数绑定,恶意字符串只是查不到", r["rows"][0]["m0"] == 0 and call("GET", "/masterdata/partners", T["zhoushi"])[1]["data"])
check("文本字段不能求和", run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "contractNo", "agg": "sum"}]})[0] == 400)
check("引用字段不支持大小比较", run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "*", "agg": "count"}], "filters": [{"field": "customerId", "op": "gt", "value": 1}]})[0] == 400)
check("日期条件格式校验", run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "*", "agg": "count"}], "filters": [{"field": "docDate", "op": "gte", "value": "yesterday"}]})[0] == 400)
check("最多返回 200 行", run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "*", "agg": "count"}], "limit": 500})[0] == 400)
r = ok(run("zhoushi", {"dataset": "sales_contract", "metrics": [{"field": "*", "agg": "count"}], "filters": [{"field": "customerId", "op": "contains", "value": "FCT"}]}))
check("引用字段按名称筛选(客户名含 FCT)", r["rows"][0]["m0"] > 0, r["rows"])

print("④ 重复报销拦截")
md = lambda p: ok(call("GET", f"/masterdata/{p}", T["zhangsan"]))
subject = next(a["code"] for a in md("expense-accounts") if a["isLeaf"])
dflt = ok(call("GET", "/expense/claims/defaults", T["zhangsan"]))


def claim(invoice_nos):
    body = {"docDate": dflt["docDate"], "deptId": dflt["deptId"], "claimantId": dflt["claimantId"], "attachmentCount": 1, "reason": "发票查重测试",
            "lines": [{"accountCode": subject, "currency": "CNY", "amount": 100, "invoiceNo": n} for n in invoice_nos]}
    return ok(call("POST", "/expense/claims", T["zhangsan"], body))["id"]


inv = f"T{random.randint(10**9, 10**10 - 1)}"
a = claim([inv])
check("首次报销该发票可以提交", call("POST", f"/expense/claims/{a}/submit", T["zhangsan"], {})[0] in (200, 201))
b = claim([inv])
status, res = call("POST", f"/expense/claims/{b}/submit", T["zhangsan"], {})
check("同一发票再次报销被拦截并指出原单", status == 400 and inv in res.get("message", ""), res.get("message"))
c = claim([inv + "X", inv + "X"])
check("同一张单据里重复的发票号被拦截", call("POST", f"/expense/claims/{c}/submit", T["zhangsan"], {})[0] == 400)
for x in (b, c):
    call("DELETE", f"/expense/claims/{x}", T["zhangsan"])

print("⑤ 大模型:自然语言提问 / 发票识别")
ai = ok(call("GET", "/ai/status", T["zhoushi"]))
if not ai.get("configured"):
    for n in ["自然语言提问", "图片发票识别", "PDF 发票识别", "识别结果重复报销提示"]:
        skip(f"{n}(服务端未配置 AI)")
else:
    r = ok(call("POST", "/ask/query", T["zhoushi"], {"question": "各个客户的已审批销售合同金额(本位币)合计分别是多少?"}))
    check("提问被翻译成:销售合同 / 本位币金额合计 / 按客户分组", r["spec"]["dataset"] == "sales_contract" and any(m["field"] == "baseAmount" and m["agg"] == "sum" for m in r["spec"]["metrics"])
          and any(g["field"] == "customerId" for g in r["spec"]["groupBy"]) and r["rows"], r["spec"])
    status, res = call("POST", "/ask/query", T["zhangsan"], {"question": "统计一下销售合同金额"})
    # 目录里没有销售合同:要么拒绝,要么只能落到本人有权的数据集上
    check("工程人员问无权数据时不会越权", status >= 400 or res["data"]["spec"]["dataset"] != "sales_contract", (status, res.get("message")))
    expect = {"invoiceNo": "26118899", "totalAmount": 848.0, "date": "2026-11-12"}
    for label, fname, mime in [("图片", "invoice-sample.png", "image/png"), ("PDF", "invoice-sample.pdf", "application/pdf")]:
        status, res = upload("/ai/invoice/recognize", T["zhangsan"], FIXTURES / fname, mime)
        d = res.get("data") or {}
        got = d.get("invoice") or {}
        check(f"{label}发票识别:号码 / 价税合计 / 日期 / 币种", status in (200, 201) and got.get("invoiceNo") == expect["invoiceNo"] and got.get("totalAmount") == expect["totalAmount"]
              and got.get("date") == expect["date"] and got.get("currency") == "CNY", (status, got or res.get("message")))
        check(f"{label}发票识别:不含税金额 800 / 税额 48(与价税合计勾稽)", got.get("amount") == 800.0 and got.get("taxAmount") == 48.0, (got.get("amount"), got.get("taxAmount")))
        check(f"{label}发票识别:生成可追加的报销明细行(含发票号与价税合计)", d.get("line") and d["line"]["amount"] == 848.0 and d["line"]["invoiceNo"] == "26118899", d.get("line"))
    status, res = upload("/ai/invoice/recognize", T["zhangsan"], FIXTURES / "invoice-sample.png", "image/png")
    if not (res.get("data") or {}).get("duplicate"):
        x = claim(["26118899"])
        ok(call("POST", f"/expense/claims/{x}/submit", T["zhangsan"], {}))
        status, res = upload("/ai/invoice/recognize", T["zhangsan"], FIXTURES / "invoice-sample.png", "image/png")
    check("该发票已报销后再识别,提示重复报销及原单号", ((res.get("data") or {}).get("duplicate") or {}).get("docNo"), res.get("data"))
    status, res = upload("/ai/invoice/recognize", T["zhangsan"], Path(__file__), "text/x-python")
    check("不支持的文件类型被拒绝", status == 400)

print(f"\n结果:{passed} 通过,{failed} 失败{f',{skipped} 跳过' if skipped else ''}")
sys.exit(1 if failed else 0)
