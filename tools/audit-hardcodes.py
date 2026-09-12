# -*- coding: utf-8 -*-
"""
硬编码普查（只读，无副作用）。

用途有两个：
  1. 抽「云函数公共层」与「配置层」前，先看清每一类硬编码分布在哪、有多少处；
  2. 抽完之后复跑，用来证明「没有漏搬」——目标是把 src/ 下的硬编码计数降到配置文件里。

用法：
    python tools/audit-hardcodes.py            # 摘要（默认）
    python tools/audit-hardcodes.py -v         # 附每处的文件:行号
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')
CF = os.path.join(SRC, 'cloud-functions')
MP = os.path.join(SRC, 'miniprogram')

# ---- 云函数里被复制了多份的公共工具（P1-1 的目标） ----
SHARED_HELPERS = [
    'canModule',
    'sendSubscribe',
    'MINI_STATE',
    'getModuleAdmins',
    'nowTime',
    'pad2',
    'cut',
    'todayStr',
    'splitProcess',
    'sumApprovedByProcess',
    'readAllOrders',
    'handle(event)',          # 统一错误协议包装层
]

# ---- 每厂必变的配置（§9.6 的 6 类） ----
CONFIG_PATTERNS = {
    '工序名': r'正面|反面|侧面|车削|铣削|钻孔|攻牙',
    '机台号': r'\bM\d{2}\b',
    '班次': r'白班|夜班|中班|早班|晚班',
    '模板ID': r'TEMPLATE_ID|templateId|模板',
    'MINI_STATE': r'MINI_STATE',
}

# 角色（前端散落最广的一类）
ROLE_PATTERN = r"'(?:super_admin|admin|worker)'"


def read(path):
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        return f.read()


def iter_files(base, exts):
    for dirpath, dirnames, filenames in os.walk(base):
        # _shared 是要新建的公共层本体，不参与统计
        dirnames[:] = [d for d in dirnames if d not in ('node_modules', '_shared')]
        for fn in filenames:
            if os.path.splitext(fn)[1].lower() in exts:
                yield os.path.join(dirpath, fn)


def count_pattern(text, pattern):
    """返回 (命中次数, [(行号, 行内容)])"""
    hits = []
    for i, line in enumerate(text.split('\n'), 1):
        n = len(re.findall(pattern, line))
        if n:
            hits.append((i, n, line.strip()))
    return sum(h[1] for h in hits), hits


def survey_cloud_functions(verbose):
    print('=' * 66)
    print('一、云函数公共层：同一批工具函数被复制了几份')
    print('=' * 66)
    funcs = []
    for name in sorted(os.listdir(CF)):
        idx = os.path.join(CF, name, 'index.js')
        if os.path.isfile(idx):
            funcs.append((name, read(idx)))
    print('云函数总数：%d\n' % len(funcs))

    rows = []
    for helper in SHARED_HELPERS:
        pat = re.escape(helper) if '(' in helper else r'\b' + re.escape(helper) + r'\b'
        files = [(n, t) for n, t in funcs if re.search(pat, t)]
        if files:
            rows.append((helper, len(files), [n for n, _ in files]))
    rows.sort(key=lambda r: -r[1])

    print('%-24s %5s  %s' % ('工具函数', '份数', '所在云函数'))
    print('-' * 66)
    for helper, n, names in rows:
        print('%-24s %5d  %s' % (helper, n, ', '.join(names) if n <= 8 else ', '.join(names[:8]) + ' …'))

    if verbose:
        print('\n[详细] 各函数内 helper 的重复定义行：')
        for helper, _n, names in rows:
            pat = re.escape(helper) if '(' in helper else r'\b' + re.escape(helper) + r'\b'
            for n2, t in funcs:
                if n2 in names:
                    for i, _c, line in count_pattern(t, pat)[1]:
                        if line.startswith('function ') or line.startswith('const ') or line.startswith('async function'):
                            print('  %-22s %s:%d  %s' % (helper, n2, i, line[:70]))
    return funcs


def survey_hardcodes(verbose):
    print()
    print('=' * 66)
    print('二、每厂必变的配置：硬编码散落在哪里（§9.6 的 6 类）')
    print('=' * 66)

    # 云函数侧
    print('\n[云函数侧] src/cloud-functions/**/index.js')
    cf_files = list(iter_files(CF, {'.js'}))
    agg = {}
    for key, pat in CONFIG_PATTERNS.items():
        total, touched = 0, []
        for path in cf_files:
            c, _ = count_pattern(read(path), pat)
            if c:
                total += c
                touched.append(os.path.relpath(path, CF).replace('\\', '/').split('/')[0])
        agg[key] = (total, len(touched), touched)
    print('%-12s %6s %8s  %s' % ('类别', '命中', '文件数', '涉及函数'))
    print('-' * 66)
    for key, (total, n, names) in agg.items():
        print('%-12s %6d %8d  %s' % (key, total, n, ', '.join(sorted(set(names))) if n <= 10 else '%d 个' % n))

    # 小程序侧
    print('\n[小程序侧] src/miniprogram/**/*.{js,wxml,wxss}')
    mp_files = list(iter_files(MP, {'.js', '.wxml', '.wxss'}))
    print('（待统计文件 %d 个）' % len(mp_files))
    agg2 = {}
    for key, pat in list(CONFIG_PATTERNS.items()):
        total, touched = 0, []
        for path in mp_files:
            c, _ = count_pattern(read(path), pat)
            if c:
                total += c
                touched.append(os.path.relpath(path, MP).replace('\\', '/'))
        agg2[key] = (total, touched)
    total, touched = 0, []
    for path in mp_files:
        c, _ = count_pattern(read(path), ROLE_PATTERN)
        if c:
            total += c
            touched.append(os.path.relpath(path, MP).replace('\\', '/'))
    agg2['角色字面量'] = (total, touched)

    print('%-12s %6s %8s' % ('类别', '命中', '文件数'))
    print('-' * 66)
    for key, (total, touched) in agg2.items():
        print('%-12s %6d %8d' % (key, total, len(touched)))

    if verbose:
        print('\n[详细] 小程序侧按文件展开：')
        for key, (total, touched) in agg2.items():
            print('\n  %s（%d 处 / %d 文件）' % (key, total, len(touched)))
            for f in sorted(touched, key=lambda p: -count_pattern(read(os.path.join(MP, p)), CONFIG_PATTERNS.get(key, ROLE_PATTERN))[0])[:12]:
                print('    %s' % f)
    return agg, agg2


def main():
    verbose = '-v' in sys.argv
    survey_cloud_functions(verbose)
    survey_hardcodes(verbose)
    print('\n提示：抽完公共层/配置层后复跑本脚本，云函数侧计数应显著下降，')
    print('      小程序侧应只剩 config.js 一处（角色字面量可保留，它属代码语义而非配置）。')


if __name__ == '__main__':
    main()
