#!/usr/bin/env bash
# 用法:bash scripts/smoke-test.sh [API地址]  —— 端到端冒烟测试:建报销单 → 提交 → 部门审批 → 财务审批
set -euo pipefail
API=${1:-http://127.0.0.1:3100/api}
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print(eval('d'+sys.argv[1]))" "$1"; }
login() { curl -sf "$API/auth/login" -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"Demo@123\"}" | j "['data']['token']"; }
call() { local tok=$1; shift; curl -s -H "Authorization: Bearer $tok" -H 'content-type: application/json' "$@"; }

ZS=$(login zhangsan); LS=$(login lisi); WW=$(login wangwu)
# 可报销科目:取不要求挂项目的末级科目(合同履约成本各明细须选项目,本测试不挂项目)
SUBJ=$(call "$ZS" "$API/masterdata/expense-accounts" | python3 -c "import sys,json;print(next(a['code'] for a in json.load(sys.stdin)['data'] if a['isLeaf'] and not a['auxProject']))")
DEPT=$(call "$ZS" "$API/expense/claims/defaults" | j "['data']['deptId']")
ME=$(call "$ZS" "$API/expense/claims/defaults" | j "['data']['claimantId']")
BODY=$(cat <<JSON
{"docDate":"$(date +%F)","deptId":"$DEPT","claimantId":"$ME","attachmentCount":2,"reason":"冒烟测试-阿布贾项目现场考察","lines":[
 {"accountCode":"$SUBJ","currency":"USD","amount":120.5,"description":"机场接送"},
 {"accountCode":"$SUBJ","currency":"NGN","amount":50000,"description":"当地交通"}]}
JSON
)
ID=$(call "$ZS" "$API/expense/claims" -d "$BODY" | j "['data']['id']")
echo "1. 建单 OK  id=$ID  合计=$(call "$ZS" "$API/expense/claims/$ID" | j "['data']['totalAmount']") CNY (应为 855.55+230.00=1085.55)"
call "$ZS" -X POST "$API/expense/claims/$ID/submit" | grep -q '"code":0' || { echo "❌ 提交失败"; exit 1; }
echo "2. 提交 OK  状态=$(call "$ZS" "$API/expense/claims/$ID" | j "['data']['status']")"
T1=$(call "$LS" "$API/expense/claims/$ID" | j "['data']['actions']['approveTaskId']")
call "$LS" -X POST "$API/workflow/tasks/$T1/approve" -d '{"comment":"同意"}' | grep -q '"code":0' && echo "3. 部门负责人(李四)审批 OK"
T2=$(call "$WW" "$API/expense/claims/$ID" | j "['data']['actions']['approveTaskId']")
call "$WW" -X POST "$API/workflow/tasks/$T2/approve" -d '{"comment":"财务审核通过"}' | grep -q '"code":0' && echo "4. 财务(王五)审批 OK"
S=$(call "$ZS" "$API/expense/claims/$ID" | j "['data']['status']")
echo "5. 最终状态=$S"; [ "$S" = approved ] && echo "✅ 冒烟测试通过" || { echo "❌ 失败"; exit 1; }
