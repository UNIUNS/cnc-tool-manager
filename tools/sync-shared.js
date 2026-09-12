/**
 * 公共层与配置的同步分发脚本
 *
 * 为什么需要它：微信云函数**按目录独立打包上传，不能 require 目录外的文件**。
 * 所以公共层不能只放一份被大家引用，只能「母本放一处，脚本分发到各函数目录」。
 *
 * 母本目录：src/shared/            （在 miniprogramRoot / cloudfunctionRoot 之外，绝不参与打包）
 * 分发目标：
 *   1. src/cloud-functions/<函数>/_shared/<模块>.js   —— 只用函数实际 require 到的模块
 *   2. src/miniprogram/config.js                      —— 厂别配置（前端）
 *   3. src/miniprogram/config.wxs                      —— 厂别配置（WXS 版，供 wxml 直接读）
 *
 * 用法：
 *   node tools/sync-shared.js           分发（写文件）
 *   node tools/sync-shared.js --check   只检查是否已同步，不写文件；未同步则退出码 1
 *                                       （用于“上传前统一验证”清单）
 *
 * 安全约束：
 *   - 只写 _shared/ 目录与两个 config 产物；**绝不碰**各函数的 index.js / config.json / package.json
 *   - _shared/ 里已不再被引用的文件会被删除，避免残留旧副本造成行为不一致
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const SHARED = path.join(ROOT, 'src', 'shared')
const CF = path.join(ROOT, 'src', 'cloud-functions')
const MP = path.join(ROOT, 'src', 'miniprogram')

const CHECK_ONLY = process.argv.indexOf('--check') !== -1

const GENERATED_BY = 'tools/sync-shared.js'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------
let problems = []
let written = 0
let unchanged = 0
let removed = 0

function readText(p) {
  return fs.readFileSync(p, 'utf8')
}

// 统一换行，避免 Windows 下 CRLF 造成"看起来变了其实没变"
function normalize(s) {
  return s.replace(/\r\n/g, '\n')
}

function banner(comment, note) {
  const line = '='.repeat(75)
  return '// ' + line + '\n' +
    comment.map(function (l) { return '// ' + l }).join('\n') + '\n' +
    '//\n// 本文件由 ' + GENERATED_BY + ' 生成，请勿手工编辑。\n' +
    '// ' + note + '\n' +
    '// ' + line + '\n\n'
}

function put(targetPath, content) {
  const next = normalize(content)
  const prev = fs.existsSync(targetPath) ? normalize(readText(targetPath)) : null
  if (prev === next) {
    unchanged++
    return false
  }
  if (CHECK_ONLY) {
    problems.push('未同步：' + path.relative(ROOT, targetPath).replace(/\\/g, '/'))
    return false
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  fs.writeFileSync(targetPath, next, 'utf8')
  written++
  return true
}

// 云函数 index.js 里写了哪些 require('./_shared/x')
function sharedRequires(src) {
  return uniqueMatches(src, /require\(\s*['"]\.\/_shared\/([A-Za-z0-9_\-]+)['"]\s*\)/g)
}

// 母本模块之间的相对依赖：require('./x')（例如 orders.js 要用 text.js）
function localRequires(src) {
  return uniqueMatches(src, /require\(\s*['"]\.\/([A-Za-z0-9_\-]+)['"]\s*\)/g)
}

function uniqueMatches(src, re) {
  const out = []
  let m
  while ((m = re.exec(src)) !== null) {
    if (out.indexOf(m[1]) === -1) out.push(m[1])
  }
  return out
}

// ---------------------------------------------------------------------------
// 1. 读取母本
// ---------------------------------------------------------------------------
if (!fs.existsSync(SHARED)) {
  console.error('找不到母本目录：' + SHARED)
  process.exit(1)
}

const master = {}
for (const f of fs.readdirSync(SHARED)) {
  if (path.extname(f) !== '.js') continue
  const name = path.basename(f, '.js')
  master[name] = readText(path.join(SHARED, f))
}
const masterNames = Object.keys(master)
if (masterNames.length === 0) {
  console.error('母本目录为空：' + SHARED)
  process.exit(1)
}

// 厂别配置必须是纯数据（它要被序列化进 WXS）
let plantCfg = null
try {
  plantCfg = require(path.join(SHARED, 'config.js'))
} catch (e) {
  console.error('src/shared/config.js 无法加载：' + (e.message || e))
  process.exit(1)
}
function assertPureData(v, trail, seen) {
  const t = typeof v
  if (v === null || t === 'string' || t === 'number' || t === 'boolean') return
  if (t === 'function' || t === 'undefined') {
    problems.push('配置项 ' + trail + ' 是 ' + t + '，配置只允许纯数据')
    return
  }
  if (Array.isArray(v)) {
    v.forEach(function (x, i) { assertPureData(x, trail + '[' + i + ']', seen) })
    return
  }
  if (t === 'object') {
    if (seen.indexOf(v) !== -1) { problems.push('配置项 ' + trail + ' 存在循环引用'); return }
    seen.push(v)
    Object.keys(v).forEach(function (k) { assertPureData(v[k], trail + '.' + k, seen) })
    seen.pop()
    return
  }
  problems.push('配置项 ' + trail + ' 类型不支持：' + t)
}
assertPureData(plantCfg, 'config', [])

const CONFIG_LITERAL = JSON.stringify(plantCfg, null, 2)

// ---------------------------------------------------------------------------
// 2. 为每个云函数分发它用到的模块
// ---------------------------------------------------------------------------
function resolveModules(indexSrc) {
  // 直接引用的 + 母本之间的传递依赖（例如 orders.js 内部要用 text.js）
  const direct = sharedRequires(indexSrc)
  const wanted = []
  const queue = direct.slice()
  while (queue.length) {
    const name = queue.shift()
    if (wanted.indexOf(name) !== -1) continue
    wanted.push(name)
    const src = master[name]
    if (src === undefined) continue
    localRequires(src).forEach(function (d) { if (wanted.indexOf(d) === -1) queue.push(d) })
  }
  return wanted
}

const funcDirs = fs.readdirSync(CF).filter(function (d) {
  return fs.statSync(path.join(CF, d)).isDirectory() && fs.existsSync(path.join(CF, d, 'index.js'))
})

const plan = []
for (const fn of funcDirs) {
  const indexSrc = readText(path.join(CF, fn, 'index.js'))
  const wanted = resolveModules(indexSrc)
  for (const w of wanted) {
    if (master[w] === undefined) {
      problems.push(fn + '/index.js 引用了不存在的公共模块：_shared/' + w)
    }
  }
  plan.push({ fn: fn, wanted: wanted.filter(function (w) { return master[w] !== undefined }) })
}

// 写目标：<fn>/_shared/<name>.js
let touched = 0
for (const p of plan) {
  if (p.wanted.length === 0) continue
  touched++
  const dir = path.join(CF, p.fn, '_shared')
  for (const name of p.wanted) {
    const header = banner(
      ['公共层 · ' + name + '（分发副本）'],
      '母本：src/shared/' + name + '.js'
    )
    put(path.join(dir, name + '.js'), header + master[name])
  }
  // 清理不再需要的旧副本
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      const name = path.basename(f, '.js')
      if (path.extname(f) !== '.js' || p.wanted.indexOf(name) === -1) {
        if (CHECK_ONLY) {
          problems.push('有多余副本：' + path.relative(ROOT, path.join(dir, f)).replace(/\\/g, '/'))
        } else {
          fs.unlinkSync(path.join(dir, f))
          removed++
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. 生成小程序侧配置
// ---------------------------------------------------------------------------
const reason = '请改 src/shared/config.js 后重新运行 node tools/sync-shared.js'

put(
  path.join(MP, 'config.js'),
  banner(['厂别配置（小程序侧 · 自动生成）'], reason) + 'module.exports = ' + CONFIG_LITERAL + '\n'
)

// WXS：只能放数据 + ES5 函数。这里把常用取值封成函数，wxml 里直接 {{cfg.xxx()}}
const wxs = banner(['厂别配置（WXS 版 · 自动生成，供 wxml 直接读）'], reason) +
  'var CFG = ' + CONFIG_LITERAL + '\n\n' +
  '// 班次：key → 界面文案\n' +
  'function shiftLabel(key) {\n' +
  '  for (var i = 0; i < CFG.shifts.length; i++) {\n' +
  '    if (CFG.shifts[i].key === key) return CFG.shifts[i].label\n' +
  '  }\n' +
  '  return key || \'\'\n' +
  '}\n\n' +
  '// 班次下拉用：{key,label} 数组\n' +
  'function shifts() { return CFG.shifts }\n\n' +
  '// 工序预设\n' +
  'function processes() { return CFG.processes }\n\n' +
  'module.exports = { shifts: shifts, shiftLabel: shiftLabel, processes: processes }\n'

put(path.join(MP, 'config.wxs'), wxs)

// ---------------------------------------------------------------------------
// 4. 汇总
// ---------------------------------------------------------------------------
console.log('='.repeat(72))
console.log(CHECK_ONLY ? '公共层同步检查（未写文件）' : '公共层已分发')
console.log('='.repeat(72))
console.log('母本模块：' + masterNames.join(', '))
console.log('')
function pad(s, n) {
  s = String(s)
  // 中文按 2 个字符宽度估算，避免列对不齐
  let w = 0
  for (let i = 0; i < s.length; i++) w += s.charCodeAt(i) > 255 ? 2 : 1
  return s + ' '.repeat(Math.max(1, n - w))
}
console.log(pad('云函数', 24) + '分发的模块')
console.log('-'.repeat(72))
for (const p of plan) {
  console.log(pad(p.fn, 24) + (p.wanted.length ? p.wanted.join(', ') : '（未使用公共层）'))
}
console.log('-'.repeat(72))
console.log('引用了公共层的云函数：' + touched + ' / ' + funcDirs.length)
if (CHECK_ONLY) {
  console.log('检查结果：' + (problems.length ? '有 ' + problems.length + ' 处未同步' : '全部已同步'))
} else {
  console.log('写入 ' + written + ' 个文件，未变化 ' + unchanged + ' 个，清理多余副本 ' + removed + ' 个')
}

if (problems.length) {
  console.log('\n问题：')
  problems.forEach(function (p) { console.log('  - ' + p) })
  process.exit(1)
}
