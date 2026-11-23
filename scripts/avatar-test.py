#!/usr/bin/env python3
"""头像测试(需要 Pillow 生成测试图片)
用法:python3 scripts/avatar-test.py [API地址]
覆盖:
  ① 没设头像:地址表里没有此人(界面显示姓名首字)
  ② 上传 JPEG:地址表出现带签名的地址;不带登录头也能取到图片(给 <img> 用),类型正确
  ③ 签名错 / 版本号错 → 404(拿不到别人的照片);非图片内容、伪装成图片的文件、过大 → 400
  ④ 恢复默认:地址表里没有此人,旧地址失效
"""
import base64
import io
import json
import sys
import urllib.error
import urllib.request

from PIL import Image

API = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/api"
ROOT = API.rsplit("/api", 1)[0]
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


def raw(url):
    """不带登录头直接取(模拟 <img>)"""
    try:
        with urllib.request.urlopen(ROOT + url) as r:
            return r.status, r.headers.get("Content-Type"), r.read()
    except urllib.error.HTTPError as e:
        return e.code, None, b""


def jpeg(size=128, color=(30, 120, 220)):
    buf = io.BytesIO()
    Image.new("RGB", (size, size), color).save(buf, "JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


tok = ok(call("POST", "/auth/login", body={"username": "qianqi", "password": "Demo@123"}))["token"]
me = ok(call("GET", "/auth/me", tok))
uid = me["id"]
call("DELETE", "/me/avatar", tok)

print("① 默认")
check("没设头像:地址表里没有此人", uid not in ok(call("GET", "/avatars", tok)))

print("② 上传")
r = ok(call("PUT", "/me/avatar", tok, {"dataUrl": jpeg()}))
url = r["url"]
m = ok(call("GET", "/avatars", tok))
check("地址表里出现带签名的地址", m.get(uid) == url and url.startswith(f"/api/avatars/{uid}/"), (m.get(uid), url))
st, ctype, body = raw(url)
check("不带登录头也能取到图片(给 <img> 用)", st == 200 and ctype == "image/jpeg" and body[:3] == b"\xff\xd8\xff", (st, ctype))

print("③ 防护")
parts = url.split("/")
check("签名不对 → 404", raw("/".join(parts[:-1] + ["x" * len(parts[-1])]))[0] == 404)
check("版本号不对 → 404", raw("/".join(parts[:-2] + [str(int(parts[-2]) + 1), parts[-1]]))[0] == 404)
check("伪造签名查别人 → 404", raw(f"/api/avatars/{uid}x/{parts[-2]}/{parts[-1]}")[0] == 404)
fake = "data:image/jpeg;base64," + base64.b64encode(b"<svg onload=alert(1)>").decode()
check("伪装成图片的内容 → 400", call("PUT", "/me/avatar", tok, {"dataUrl": fake})[0] == 400)
check("非图片类型 → 400", call("PUT", "/me/avatar", tok, {"dataUrl": "data:text/html;base64,PGgxPg=="})[0] == 400)
big = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff" + b"0" * 400_000).decode()
check("过大 → 400 / 413", call("PUT", "/me/avatar", tok, {"dataUrl": big})[0] in (400, 413))
check("未登录不能上传 → 401", call("PUT", "/me/avatar", None, {"dataUrl": jpeg()})[0] == 401)

print("④ 恢复默认")
ok(call("DELETE", "/me/avatar", tok))
check("地址表里没有此人", uid not in ok(call("GET", "/avatars", tok)))
check("旧地址失效 → 404", raw(url)[0] == 404)

print(f"\n通过 {passed},失败 {failed}")
sys.exit(1 if failed else 0)
