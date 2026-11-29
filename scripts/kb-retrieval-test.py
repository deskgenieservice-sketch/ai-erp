#!/usr/bin/env python3
"""AI 助手知识库检索 · 口语题库回归(只用标准库,不调大模型)

用法:python3 scripts/kb-retrieval-test.py [API地址] [--scores]
  --scores  额外打印每题的关键词、AI 助手拿到的段落与得分、前 8 名候选,用于标定 kb.service.ts 的 VEC_MIN_SCORE(混合检索)/ KW_MIN_SCORE(GB10 不可用时的纯关键词);
            纯关键词模式的标定:另起一个 EMBED_MODEL= 的实例(如 3101)对它跑
前提:server 已启动(默认 http://127.0.0.1:3101/api),已 pnpm db:seed(admin / Demo@123),手册已导入知识库(POST /kb/import-manual)。
题库:scripts/fixtures/ai-questions.json(与 pnpm ai:check 的链接候选自检共用)
  kb   期望:AI 助手拿到的资料(POST /kb/search 的 relevant,即实际喂给模型的段落)里,任一段的标题或正文含其中任一词
  none 期望:与业务无关的提问一段资料都不给
  known 已知边界题:没过只提示 ⚠ 不算失败,须写明原因
另报:相关题最低分 / 无关题最高分,门槛应落在两者之间
"""
import json
import os
import sys
import urllib.error
import urllib.request

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
API = ARGS[0] if ARGS else "http://127.0.0.1:3101/api"
SHOW = "--scores" in sys.argv
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = 0, 0


def call(method, path, token=None, body=None):
    req = urllib.request.Request(
        API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
        headers={"Content-Type": "application/json", "Accept-Language": "zh-CN", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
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


def main():
    token = ok(call("POST", "/auth/login", body={"username": "admin", "password": "Demo@123"}))["token"]
    questions = json.load(open(os.path.join(ROOT, "scripts/fixtures/ai-questions.json"), encoding="utf-8"))
    hit_scores, none_scores = [], []
    area = None
    for item in questions:
        if item["area"] != area:
            area = item["area"]
            print(f"\n【{area}】")
        r = ok(call("POST", "/kb/search", token, {"question": item["q"]}))
        rel = r["relevant"]
        if item.get("none"):
            none_scores.append(r["top"][0]["score"] if r["top"] else 0)
            check(f"{item['q']} → 不给资料", not rel, f"却给了:{[s['heading'] for s in rel]}")
        elif item.get("kb"):
            hit = [s for s in rel if any(w in s["heading"] or w in s["snippet"] for w in item["kb"])]
            # 记录「对的那段」在全部候选里的分数,用于标定门槛
            right = [s["score"] for s in r["top"] if any(w in s["heading"] or w in s["snippet"] for w in item["kb"])]
            if right:
                hit_scores.append(max(right))
            got = [f"{s['heading']}({s['score']})" for s in rel] or ["(无)"]
            if not hit and item.get("known"):
                # 已知边界题:只提示不算失败(fixture 里写明原因,别用它掩盖新问题)
                print(f"  ⚠ {item['q']}  已知:{item['known']}")
            else:
                check(item["q"], bool(hit), f"期望含 {'/'.join(item['kb'])};实得 {got}")
        if SHOW:
            print(f"      词:{r['terms']}")
            for s in r["top"]:
                mark = "▶" if s in rel else " "
                print(f"      {mark} {s['score']:.3f}  {s['heading'][:60]}")
    print(f"\n相关题「对的那段」最低分:{min(hit_scores) if hit_scores else '-'};无关题最高分:{max(none_scores) if none_scores else '-'}")
    print(f"结果:{passed} 通过,{failed} 失败")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
