# -*- coding: utf-8 -*-
"""
语法体检（只读，无副作用）：把 src/ 下所有 JS / JSON 过一遍语法。

用途：改动后、上传前跑一次，避免把语法错误带到云函数（云函数是上传后才报错，
排查成本高）。它同时会区分两种失败：
  - JS 语法错误 → 必须修
  - JSON 解析失败 → 若是 .json 里其实是 JSONL（每行一个对象），属已知的历史问题，
    会在结尾单独列出，不与语法错误混在一起

用法：
    python tools/check-syntax.py
"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')
NODE = sys.executable  # 占位，下面替换
NODE = os.environ.get('WB_NODE') or 'node'

SKIP_DIRS = {'node_modules', '.git', 'miniprogram_npm'}


def find_node():
    """优先用工作区的托管 node，找不到再退回 PATH 里的 node。"""
    cand = [
        r'C:/Users/UNIUN/.workbuddy/binaries/node/versions/22.22.2-3/node.exe',
        r'C:/Users/UNIUN/.workbuddy/binaries/node/versions/24.19.0/node.exe',
    ]
    for c in cand:
        if os.path.isfile(c):
            return c
    return 'node'


NODE = find_node()


def walk(exts):
    for dirpath, dirnames, filenames in os.walk(SRC):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fn in filenames:
            if os.path.splitext(fn)[1].lower() in exts:
                yield os.path.join(dirpath, fn)


def main():
    js_files = sorted(walk({'.js'}))
    wxs_files = sorted(walk({'.wxs'}))
    json_files = sorted(walk({'.json'}))

    print('node: %s' % NODE)
    print('待检查：%d 个 JS、%d 个 WXS、%d 个 JSON' % (len(js_files), len(wxs_files), len(json_files)))

    js_bad = []
    for p in js_files:
        r = subprocess.run([NODE, '--check', p], capture_output=True, text=True)
        if r.returncode != 0:
            js_bad.append((p, (r.stderr or '').strip().split('\n')[0]))

    # WXS 是 JS 的子集，但 node 不认 .wxs 扩展名（会按 ESM 解析而误报），
    # 所以复制成临时 .js 再检查
    wxs_bad = []
    tmp = os.path.join(tempfile.gettempdir(), '_wb_wxs_check.js')
    for p in wxs_files:
        try:
            with open(p, 'r', encoding='utf-8') as f:
                body = f.read()
            with open(tmp, 'w', encoding='utf-8') as f:
                f.write(body)
            r = subprocess.run([NODE, '--check', tmp], capture_output=True, text=True)
            if r.returncode != 0:
                wxs_bad.append((p, (r.stderr or '').strip().split('\n')[0]))
        except Exception as e:
            wxs_bad.append((p, str(e)))
    if os.path.isfile(tmp):
        os.remove(tmp)

    json_bad = []
    jsonl_like = []
    for p in json_files:
        try:
            with open(p, 'r', encoding='utf-8') as f:
                json.load(f)
        except Exception as e:
            try:
                with open(p, 'r', encoding='utf-8') as f:
                    lines = [l for l in f.read().split('\n') if l.strip()]
                looks_jsonl = len(lines) > 1 and all(json.loads(l) for l in lines)
            except Exception:
                looks_jsonl = False
            (jsonl_like if looks_jsonl else json_bad).append((p, str(e).split('\n')[0]))

    def rel(p):
        return os.path.relpath(p, ROOT).replace('\\', '/')

    print('')
    print('JS 语法错误：%d' % len(js_bad))
    for p, msg in js_bad:
        print('  FAIL  %s  %s' % (rel(p), msg))

    print('WXS 语法错误：%d' % len(wxs_bad))
    for p, msg in wxs_bad:
        print('  FAIL  %s  %s' % (rel(p), msg))

    print('JSON 解析失败（非 JSONL）：%d' % len(json_bad))
    for p, msg in json_bad:
        print('  FAIL  %s  %s' % (rel(p), msg))

    if jsonl_like:
        print('')
        print('已知问题：以下 .json 实际是 JSONL（每行一个对象），非语法错误，属历史遗留：')
        for p, _msg in jsonl_like:
            print('  note  %s' % rel(p))
        # 按目录聚合，避免刷屏
        dirs = sorted({os.path.dirname(rel(p)) for p, _ in jsonl_like})
        print('  （共 %d 个文件，分布在：%s）' % (len(jsonl_like), '、'.join(dirs)))

    ok = (not js_bad) and (not wxs_bad) and (not json_bad)
    print('')
    print('结论：%s（JS %d/%d，WXS %d/%d）' % (
        '通过' if ok else '未通过',
        len(js_files) - len(js_bad), len(js_files),
        len(wxs_files) - len(wxs_bad), len(wxs_files)))
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
