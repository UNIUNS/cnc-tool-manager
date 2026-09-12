# -*- coding: utf-8 -*-
"""
检查「云函数错误返回协议」的实现与使用是否配套。

背景（P1-2）：
  项目约定云函数统一返回 { success:false, error:'可读信息' }，前端只读 error 字段
  （utils/err.js 的 errTitle() 就是按这个约定写的）。
  但现状是：只有少数云函数实现了该协议，其余直接 throw → 前端走 .catch，
  并且很多调用点没有 success === false 判断。

  这个检查做的正是「配套性」核对，因为只改一边会静默吞掉错误：
    · 云函数改成返回 success:false，而调用点没有判断 → 失败被当成成功（危险）
    · 调用点判断了 success:false，而云函数仍 throw → 判断形同虚设（白写）

用法：
    python tools/check_error_protocol.py

输出：
    ① 19 个云函数的协议实现情况
    ② 前端所有 cloud.callFunction 调用点的 success 判断情况
    ③ 需要成对修改的清单（改云函数前必须先补这些调用点）

维护提示：云函数新增/删除、页面有新的云函数调用后重跑一次即可。
本脚本只读不写。
"""
import os
import re
import sys

# Windows 控制台默认用 GBK 编码，print 含 emoji/中文时会触发 UnicodeEncodeError
# 导致校验命令返回失败（看似脚本崩了，实际逻辑早已通过）。这里统一转 UTF-8。
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')

# 项目根目录（本脚本位于 <root>/tools/ 下）
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CF_DIR = os.path.join(ROOT, 'src', 'cloud-functions')
MP_DIR = os.path.join(ROOT, 'src', 'miniprogram')

# 判断调用点是否做了「成功/失败区分」。项目里实际出现过三种写法，都要认：
#   ① if (r.success === false) { ... }             —— 主流写法
#   ② if (result.error) { ... }                     —— 部分页面用
#   ③ if (progRes.result.success !== false) {...}   —— 显式放行写法
# 注意不能把 console.error 误判进来，所以必须带上变量前缀。
GUARD_REGEX = re.compile(
    r"\.success\b"                                          # 任何对 success 字段的读取
    r"|\b(?:r|res|resp|result|response|data|p)\.error\b"    # r.error / result.error
)


def read(path):
    with open(path, encoding='utf-8', errors='ignore') as f:
        return f.read()


def scan_cloud_functions():
    """返回 [(函数名, 是否实现协议, 是否有裸 throw, 行数)]"""
    rows = []
    if not os.path.isdir(CF_DIR):
        return rows
    for name in sorted(os.listdir(CF_DIR)):
        idx = os.path.join(CF_DIR, name, 'index.js')
        if not os.path.isfile(idx):
            continue
        src = read(idx)
        # 协议实现：出现 { success: false, ... }（即把异常转成返回值而不是抛出去）
        # 2026-09-12 起包装层已抽到公共层：文件里只 require('./_shared/protocol') 也算已实现，
        # 因为 wraps 后的返回值形状由那一处统一保证。两种写法都要认，否则会误报"未实现"。
        implements = bool(re.search(r'success:\s*false', src)) or bool(
            re.search(r"require\(\s*['\"]\./_shared/protocol['\"]\s*\)", src)
        )
        # 裸 throw：函数体内直接 throw new Error
        has_throw = bool(re.search(r'throw new Error', src))
        rows.append((name, implements, has_throw, src.count('\n') + 1))
    return rows


def statement_window(lines, start):
    """
    取「一次调用」的语句范围：从 callFunction 所在行起，
    到该链上的 .catch( 回调结束为止（最多 45 行）。
    这样能避免把相邻另一个调用点的判断误算进来（首版用固定 34 行窗口时踩过这个坑）。
    """
    end = min(start + 45, len(lines))
    seen_catch = False
    for i in range(start, end):
        line = lines[i]
        if i > start and 'callFunction' in line:
            end = i
            break
        if '.catch(' in line:
            seen_catch = True
            # catch 回调通常 1~4 行（含箭头函数体或单行表达式）
            end = min(i + 4, len(lines))
            break
    if not seen_catch:
        end = min(start + 20, len(lines))
    return '\n'.join(lines[start:end])


def scan_call_sites():
    """返回 [(相对路径, 行号, 目标云函数, 是否有 success 判断, 是否有 catch)]"""
    rows = []
    for d, _, fs in os.walk(MP_DIR):
        for f in fs:
            if not f.endswith('.js'):
                continue
            path = os.path.join(d, f)
            lines = read(path).split('\n')
            for i, line in enumerate(lines):
                if 'callFunction' not in line:
                    continue
                win = statement_window(lines, i)
                m = re.search(r"name:\s*'([^']+)'", win) or re.search(r'name\s*=\s*[\'"]([^\'"]+)[\'"]', win)
                target = m.group(1) if m else '(动态)'
                guard = bool(GUARD_REGEX.search(win))
                rows.append((os.path.relpath(path, MP_DIR), i + 1, target, guard, '.catch(' in win))
    rows.sort()
    return rows


def main():
    cf_rows = scan_cloud_functions()
    sites = scan_call_sites()

    implemented = [r for r in cf_rows if r[1]]
    not_implemented = [r for r in cf_rows if not r[1]]

    print('=' * 78)
    print('① 云函数错误协议实现情况（%d 个）' % len(cf_rows))
    print('=' * 78)
    print('%-28s %-10s %-8s %s' % ('云函数', '实现协议', '裸 throw', '行数'))
    for name, impl, thr, n in cf_rows:
        print('%-28s %-10s %-8s %d' % (name, '是' if impl else '否', '有' if thr else '-', n))
    print()
    print('  已实现: %s' % ('、'.join(r[0] for r in implemented) or '(无)'))
    print('  未实现: %s' % ('、'.join(r[0] for r in not_implemented) or '(无)'))

    risky = [s for s in sites if not s[3]]
    print()
    print('=' * 78)
    print('② 前端调用点（共 %d 处，缺 success 判断 %d 处）' % (len(sites), len(risky)))
    print('=' * 78)
    if risky:
        print('%-44s %-6s %-20s %s' % ('文件', '行', '目标云函数', '改后端后会吞掉错误'))
        for path, ln, target, _, catch in risky:
            will_change = target in [r[0] for r in not_implemented]
            print('%-44s L%-5d %-20s %s' % (path, ln, target, '★需要一起改' if will_change else '(目标已是协议函数)'))
    else:
        print('  （无）')

    print()
    print('=' * 78)
    print('③ 结论')
    print('=' * 78)
    print('  要把「统一错误协议」做完整，需要：')
    print('    · 改造 %d 个云函数（加 try/catch 包装）' % len(not_implemented))
    print('    · 同步补 %d 个调用点的 success 判断' % len([s for s in risky if s[2] in [r[0] for r in not_implemented]]))
    print('  ⚠️ 只改云函数不补调用点，会让失败被当成成功；只补调用点不改云函数，判断不会生效。')
    print('  ⚠️ 标注「目标已是协议函数」的调用点，是**当前就存在的**静默吞错隐患，需单独修。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
