/**
 * 进度累计字段（done_by_process）离线测试台 —— 批次 2-b
 *
 * 目的：不连云环境，直接加载 src/cloud-functions 下**真实的**云函数代码，
 * 用内存 mock 替换 wx-server-sdk，跑一遍「报工提交 → 审批 → 超额拦截 → 并发回滚 → 进度重建」全链路。
 *
 * 运行：node tools/test-progress-cas.js
 * 说明：mock 是单线程的，无法证明真实数据库的原子性；它验证的是**我们自己的逻辑**
 *      （阈值判断、累加、回滚、重建、错误提示）。原子性由云开发单文档条件更新保证。
 */
const path = require('path')
const Module = require('module')

// ---------------------------------------------------------------------------
// 1. 内存数据库 mock
// ---------------------------------------------------------------------------
const store = {}          // { 集合名: { _id: doc } }
let idSeq = 0
const hooks = { beforeUpdate: null }   // 测试用：在每次 where().update() 前制造"时间差"

function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }
function col(name) { if (!store[name]) store[name] = {}; return store[name] }

function getPath(doc, p) {
  const parts = String(p).split('.')
  let cur = doc
  for (const k of parts) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = cur[k]
  }
  return cur
}
function setPath(doc, p, v) {
  const parts = String(p).split('.')
  let cur = doc
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]
    if (cur[k] === null || typeof cur[k] !== 'object') cur[k] = {}
    cur = cur[k]
  }
  cur[parts[parts.length - 1]] = v
}
function delPath(doc, p) {
  const parts = String(p).split('.')
  let cur = doc
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]
    if (cur[k] === null || typeof cur[k] !== 'object') return
    cur = cur[k]
  }
  delete cur[parts[parts.length - 1]]
}

function cmd(op, value) { return { __cmd: true, op: op, value: value } }
function isCmd(v) { return !!(v && typeof v === 'object' && v.__cmd === true) }

function testValue(actual, expect) {
  if (isCmd(expect)) {
    const v = expect.value
    switch (expect.op) {
      case 'eq': return actual === v
      case 'ne': return actual !== v
      case 'lte': return typeof actual === 'number' && actual <= v
      case 'gte': return typeof actual === 'number' && actual >= v
      case 'lt': return typeof actual === 'number' && actual < v
      case 'gt': return typeof actual === 'number' && actual > v
      case 'exists': return v ? actual !== undefined : actual === undefined
      case 'in': return Array.isArray(v) && v.indexOf(actual) !== -1
      default: throw new Error('mock 不支持的查询操作: ' + expect.op)
    }
  }
  if (expect instanceof RegExp) return typeof actual === 'string' && expect.test(actual)
  return actual === expect
}

// MongoDB 语义：{"a.b": {$exists:false}} 在 a 整体缺失时也匹配
function matchOne(doc, cond) {
  if (isCmd(cond) && cond.op === 'or') {
    return cond.value.some(function (g) { return matchOne(doc, g) })
  }
  for (const k of Object.keys(cond)) {
    if (!testValue(getPath(doc, k), cond[k])) return false
  }
  return true
}

function applyUpdateData(doc, data) {
  for (const k of Object.keys(data)) {
    const v = data[k]
    if (isCmd(v)) {
      if (v.op === 'inc') setPath(doc, k, (Number(getPath(doc, k)) || 0) + v.value)
      else if (v.op === 'remove') delPath(doc, k)
      else setPath(doc, k, v.value)
    } else {
      setPath(doc, k, clone(v))
    }
  }
}

function makeQuery(name, cond) {
  const q = {
    _where: cond || {},
    _orderBy: null,
    _skip: 0,
    _limit: 20,
    where: function (c) { return makeQuery(name, c) },
    orderBy: function (field, dir) {
      const n = makeQuery(name, q._where); n._orderBy = [field, dir]; n._skip = q._skip; n._limit = q._limit
      return n
    },
    skip: function (n) { const r = makeQuery(name, q._where); r._orderBy = q._orderBy; r._skip = n; r._limit = q._limit; return r },
    limit: function (n) { const r = makeQuery(name, q._where); r._orderBy = q._orderBy; r._skip = q._skip; r._limit = n; return r },
    _rows: function () {
      let rows = Object.keys(col(name)).map(function (k) { return col(name)[k] })
      rows = rows.filter(function (d) { return matchOne(d, q._where) })
      if (q._orderBy) {
        const f = q._orderBy[0], dir = q._orderBy[1] === 'desc' ? -1 : 1
        rows.sort(function (a, b) {
          const x = getPath(a, f), y = getPath(b, f)
          if (x === y) return 0
          return (x > y ? 1 : -1) * dir
        })
      }
      return rows
    },
    get: async function () { return { data: clone(q._rows().slice(q._skip, q._skip + q._limit)) } },
    count: async function () { return { total: q._rows().length } },
    update: async function (arg) {
      if (hooks.beforeUpdate) hooks.beforeUpdate()
      const rows = q._rows()
      rows.forEach(function (d) { applyUpdateData(d, arg.data) })
      return { stats: { updated: rows.length } }
    },
    add: async function (arg) {
      const _id = 'id' + (++idSeq).toString().padStart(4, '0')
      const doc = Object.assign({ _id: _id }, clone(arg.data))
      col(name)[_id] = doc
      return { _id: _id }
    }
  }
  return q
}

function makeDoc(name, id) {
  return {
    get: async function () {
      const d = col(name)[id]
      if (!d) throw new Error('document.get:fail document does not exist')
      return { data: clone(d) }
    },
    update: async function (arg) {
      const d = col(name)[id]
      if (!d) throw new Error('document.update:fail document does not exist')
      applyUpdateData(d, arg.data)
      return { stats: { updated: 1 } }
    },
    remove: async function () {
      delete col(name)[id]
      return { stats: { removed: 1 } }
    }
  }
}

let currentOpenid = ''
const mockDb = {
  command: {
    eq: function (v) { return cmd('eq', v) },
    ne: function (v) { return cmd('ne', v) },
    in: function (v) { return cmd('in', v) },
    lt: function (v) { return cmd('lt', v) },
    gt: function (v) { return cmd('gt', v) },
    lte: function (v) { return cmd('lte', v) },
    gte: function (v) { return cmd('gte', v) },
    exists: function (v) { return cmd('exists', v) },
    inc: function (v) { return cmd('inc', v) },
    remove: function () { return cmd('remove') },
    or: function (list) { return cmd('or', list) }
  },
  collection: function (name) { return makeQuery(name, {}) },
  doc: function (name) { return null },   // 占位，下面补
  serverDate: function () { return new Date().toISOString() },
  RegExp: function (a) { return new RegExp(a.regexp, a.options || '') }
}
mockDb.collection = function (name) {
  const q = makeQuery(name, {})
  q.doc = function (id) { return makeDoc(name, id) }
  return q
}
mockDb.doc = function (id) { return makeDoc(null, id) }

const mockSdk = {
  DYNAMIC_CURRENT_ENV: 'mock-env',
  init: function () {},
  database: function () { return mockDb },
  getWXContext: function () { return { OPENID: currentOpenid } },
  openapi: { subscribeMessage: { send: async function () { return { errCode: 0 } } } },
  getTempFileURL: async function () { return { fileList: [] } }
}

// 拦截 require('wx-server-sdk')
const origLoad = Module._load
Module._load = function (request) {
  if (request === 'wx-server-sdk') return mockSdk
  return origLoad.apply(this, arguments)
}

// ---------------------------------------------------------------------------
// 2. 加载真实的云函数代码
// ---------------------------------------------------------------------------
const CF = path.join(__dirname, '..', 'src', 'cloud-functions')
const workerFn = require(path.join(CF, 'worker_submission', 'index.js'))
const orderAdminFn = require(path.join(CF, 'order_admin', 'index.js'))
const orderProgressFn = require(path.join(CF, 'order_progress', 'index.js'))
const toolClaimAdminFn = require(path.join(CF, 'tool_claim_admin', 'index.js'))
const toolClaimFn = require(path.join(CF, 'tool_claim', 'index.js'))

// ---------------------------------------------------------------------------
// 3. 测试脚手架
// ---------------------------------------------------------------------------
let pass = 0
const failures = []
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  PASS  ' + name) }
  else { failures.push(name + (extra ? '  <' + extra + '>' : '')); console.log('  FAIL  ' + name + (extra ? '  <' + extra + '>' : '')) }
}

const ADMIN = 'openid-admin'
const WORKER = 'openid-worker'

function seed() {
  Object.keys(store).forEach(function (k) { delete store[k] })
  idSeq = 0
  machineSeq = 0
  currentOpenid = ''
  hooks.beforeUpdate = null
  col('users')['u1'] = { _id: 'u1', openid: ADMIN, name: '厂长', role: 'super_admin', status: 'active' }
  col('users')['u2'] = { _id: 'u2', openid: WORKER, name: '小李', role: 'worker', status: 'active' }
  col('orders')['o1'] = {
    _id: 'o1', order_no: 'ORD-1', part_name: '法兰', total_qty: 100,
    processes: ['正面'], status: 'active', created_at: '2026-09-01T00:00:00.000Z'
  }
}

function order() { return col('orders')['o1'] }
function prog(p) { return (order().done_by_process || {})[p] || 0 }
function subs() { return Object.keys(col('worker_submissions')).map(function (k) { return col('worker_submissions')[k] }) }

let machineSeq = 0
function submit(totalQty, process, machine) {
  currentOpenid = WORKER
  // 注意：业务规则「同一员工+订单+工序+机台+同一天」只能有一条记录，
  // 因此这里默认每提交一次就换一个机台号，避免测试被查重规则挡住。
  return workerFn.main({
    action: 'create', orderNo: 'ORD-1', process: process || '正面',
    machineNo: machine || ('CNC-' + String(++machineSeq).padStart(2, '0')),
    totalQty: totalQty, scrapQty: 0, workHours: 2, shift: 'day'
  })
}
function approve(submissionId) {
  currentOpenid = ADMIN
  return workerFn.main({ action: 'approve', submissionId: submissionId })
}
function lastPending() {
  const list = subs().filter(function (s) { return s.status === 'pending' })
  return list[list.length - 1]
}

// ---------------------------------------------------------------------------
// 4. 场景
// ---------------------------------------------------------------------------
async function main() {
  // --- 场景 1：提交不写进度，审批才写 ---
  console.log('\n[场景 1] 报工提交 → 审批通过 → 进度累计')
  seed()
  let r = await submit(30)
  check('提交 30 件成功', r.success === true, JSON.stringify(r))
  check('提交后进度仍为 0（未审批不计入）', prog('正面') === 0, 'done=' + prog('正面'))
  r = await approve(lastPending()._id)
  check('审批通过成功', r.success === true, JSON.stringify(r))
  check('审批后进度 = 30', prog('正面') === 30, 'done=' + prog('正面'))
  check('记录状态为 approved', lastPending() === undefined)

  // --- 场景 2：同一记录重复审批不重复计入进度 ---
  console.log('\n[场景 2] 同一记录重复审批（幂等，不重复累加）')
  const approvedId = subs()[0]._id
  r = await approve(approvedId)
  check('重复审批返回 already', r.success === true && r.already === true, JSON.stringify(r))
  check('进度没有被重复累加（仍为 30）', prog('正面') === 30, 'done=' + prog('正面'))

  // --- 场景 3：提交时超额拦截 ---
  console.log('\n[场景 3] 提交阶段的超额拦截')
  r = await submit(80)
  check('已通过 30 后再提交 80 被拦截', r.success === false && /超出需求/.test(r.error || ''), JSON.stringify(r))
  r = await submit(70)
  check('已通过 30 后再提交 70 允许（合计 100）', r.success === true, JSON.stringify(r))
  r = await approve(lastPending()._id)
  check('审批后进度 = 100', r.success === true && prog('正面') === 100, JSON.stringify(r))

  // --- 场景 4：工序已完成 ---
  console.log('\n[场景 4] 工序已完成后的提交')
  r = await submit(1)
  check('工序已完成时提交被拦截（提示已完成）', r.success === false && /已完成/.test(r.error || ''), JSON.stringify(r))

  // --- 场景 5：审批阶段的超额拦截（预检路径） ---
  console.log('\n[场景 5] 两条 pending 记录，先通过一条后另一条超额')
  seed()
  await submit(60, '正面', 'CNC-01')
  const idA = lastPending()._id
  await submit(60, '正面', 'CNC-02')   // 提交时进度还是 0，允许
  const idB = lastPending()._id
  check('两条 60 件记录都提交成功', idA !== idB)
  r = await approve(idA)
  check('第一条审批通过，进度 60', r.success === true && prog('正面') === 60, JSON.stringify(r))
  r = await approve(idB)
  check('第二条被拦截（60+60 > 100）', r.success === false && /超出需求/.test(r.error || ''), JSON.stringify(r))
  check('第二条被回滚为 pending（没有卡在"已通过"）', col('worker_submissions')[idB].status === 'pending', col('worker_submissions')[idB].status)
  check('进度未被污染（仍为 60）', prog('正面') === 60, 'done=' + prog('正面'))

  // --- 场景 6：并发窗口 —— 预检通过但条件更新失败，必须回滚 ---
  console.log('\n[场景 6] 并发窗口：预检读到旧值、条件更新时发现超额 → 必须回滚')
  seed()
  order().done_by_process = {}       // 字段存在但为空 → 走累计字段分支，不扫描
  await submit(60)
  const idC = lastPending()._id
  await submit(40, '正面', 'CNC-02')
  const idD = lastPending()._id
  // 在 where().update() 之前把进度"塞成 60"，模拟另一个管理员刚审批完（读取与写入之间被别人抢跑）
  let fired = false
  hooks.beforeUpdate = function () {
    if (fired) return
    fired = true
    order().done_by_process = { '正面': 60 }
  }
  r = await approve(idC)
  hooks.beforeUpdate = null
  check('并发下审批 idC 被拦截（CAS 失败）', r.success === false && /超出需求/.test(r.error || ''), JSON.stringify(r))
  check('idC 被回滚为 pending', col('worker_submissions')[idC].status === 'pending', col('worker_submissions')[idC].status)
  check('进度保持别人写入的 60，未被写成 120', prog('正面') === 60, 'done=' + prog('正面'))
  check('idD 仍是 pending（未被误改）', col('worker_submissions')[idD].status === 'pending')

  // --- 场景 7：进度重建（存量迁移 / 修复） ---
  console.log('\n[场景 7] 进度重建 rebuildProgress')
  seed()
  await submit(30)
  await approve(lastPending()._id)
  await submit(40, '正面', 'CNC-02')
  await approve(lastPending()._id)
  check('重建前进度 = 70', prog('正面') === 70, 'done=' + prog('正面'))
  order().done_by_process = { '正面': 999 }      // 人为写坏（模拟控制台误改）
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'rebuildProgress', id: 'o1', dryRun: true })
  check('dryRun 能识别出不一致', r.success === true && r.changed === 1, JSON.stringify(r))
  check('dryRun 不写入（仍是坏的 999）', prog('正面') === 999, 'done=' + prog('正面'))
  r = await orderAdminFn.main({ action: 'rebuildProgress', id: 'o1' })
  check('重建后进度 = 70', r.success === true && prog('正面') === 70, JSON.stringify(r))
  r = await orderAdminFn.main({ action: 'rebuildProgress', id: 'o1' })
  check('再重建一次 changed=0（幂等）', r.changed === 0, JSON.stringify(r))

  // --- 场景 8：老订单（没有累计字段）自动回退扫描 + 懒迁移 ---
  console.log('\n[场景 8] 老订单没有 done_by_process 字段时的回退')
  seed()
  // 直接塞一条历史已通过记录（绕过云函数，模拟升级前就存在的数据）
  col('worker_submissions')['old1'] = {
    _id: 'old1', _openid: WORKER, order_no: 'ORD-1', process: '正面',
    total_qty: 30, scrap_qty: 0, good_qty: 30, status: 'approved', submit_date: '2026-08-01'
  }
  r = await submit(80)
  check('没有累计字段时回退扫描，能正确拦截 30+80', r.success === false && /超出需求/.test(r.error || ''), JSON.stringify(r))
  check('回退扫描后自动补写了累计字段', prog('正面') === 30, 'done=' + prog('正面'))

  // --- 场景 9：进度页读数 ---
  console.log('\n[场景 9] 订单进度页 order_progress')
  r = await orderProgressFn.main({ orderId: 'o1' })
  check('进度页返回正确', r.success === true && r.processes[0].done === 30 && r.processes[0].remaining === 70, JSON.stringify(r))

  // --- 场景 10：多工序（+ 连接）分别累加 ---
  console.log('\n[场景 10] 一条记录多个工序（正面+反面）分别累加')
  seed()
  order().processes = ['正面', '反面']
  await submit(30, '正面+反面')
  r = await approve(lastPending()._id)
  check('审批成功', r.success === true, JSON.stringify(r))
  check('正面 +30', prog('正面') === 30, 'done=' + prog('正面'))
  check('反面 +30', prog('反面') === 30, 'done=' + prog('反面'))
  r = await submit(60, '正面+反面')
  check('再提交「正面+反面」60 件允许（30+60=90 ≤ 100）', r.success === true, JSON.stringify(r))
  r = await approve(lastPending()._id)
  check('审批成功', r.success === true, JSON.stringify(r))
  check('正面 +60 = 90', prog('正面') === 90, 'done=' + prog('正面'))
  check('反面 +60 = 90', prog('反面') === 90, 'done=' + prog('反面'))
  r = await submit(20, '正面+反面')
  check('任一分量会超额时整条被拦（90+20 > 100）', r.success === false && /超出需求/.test(r.error || ''), JSON.stringify(r))

  // --- 场景 11：同号重复订单 —— 进度必须落在报工绑定的那一份 ---
  console.log('\n[场景 11] orders 存在同号重复文档时的行为')
  seed()
  col('orders')['o2'] = {
    _id: 'o2', order_no: 'ORD-1', part_name: '法兰(重复)', total_qty: 100,
    processes: ['正面'], status: 'active', created_at: '2026-09-05T00:00:00.000Z'
  }
  await submit(30)
  check('报工记录绑定到最早创建的 o1', lastPending().order_id === 'o1', String(lastPending().order_id))
  r = await approve(lastPending()._id)
  check('审批通过', r.success === true, JSON.stringify(r))
  check('进度写在 o1 上', prog('正面') === 30, 'done=' + prog('正面'))
  check('重复副本 o2 未被写入进度', (col('orders')['o2'].done_by_process || {})['正面'] === undefined, JSON.stringify(col('orders')['o2'].done_by_process))
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'findDuplicateOrders' })
  check('排查发现 1 组重复（2 份）', r.success === true && r.duplicateGroups === 1 && r.groups[0].copies === 2, JSON.stringify(r).slice(0, 160))
  check('建议保留被报工引用的 o1', r.groups[0].recommendKeep === 'o1', r.groups[0].recommendKeep)
  // 副本被清理后，引用了「已删除文档」的历史报工必须能回退，而不是报"订单不存在"
  await submit(10)
  const pendingOld = lastPending()._id
  delete col('orders')['o1']
  r = await approve(pendingOld)
  check('引用的订单文档被删后，回退按订单号定位成功', r.success === true, JSON.stringify(r))
  check('进度落到存活的 o2（30+10=40）', (col('orders')['o2'].done_by_process || {})['正面'] === 40, JSON.stringify(col('orders')['o2'].done_by_process))

  // --- 场景 12：清理重复订单 —— 默认干跑，必须显式确认才删 ---
  console.log('\n[场景 12] mergeDuplicateOrders 默认干跑 + 显式确认才删除')
  seed()
  col('orders')['o2'] = { _id: 'o2', order_no: 'ORD-1', part_name: '法兰(重复)', total_qty: 100, processes: ['正面'], status: 'active' }
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders' })
  check('默认干跑，不删除任何文档', r.success === true && r.dryRun === true && r.removed.length === 0, JSON.stringify(r).slice(0, 160))
  check('干跑后两份都还在', Object.keys(col('orders')).length === 2, String(Object.keys(col('orders')).length))
  check('计划：保留 o1、删除 o2', r.planned[0].keep === 'o1' && r.planned[0].remove.join(',') === 'o2', JSON.stringify(r.planned))
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders', confirm: 'DELETE_DUPLICATE_ORDERS' })
  check('带确认令牌后真正删除', r.success === true && r.dryRun === false && r.removed.join(',') === 'o2', JSON.stringify(r).slice(0, 160))
  check('只剩 o1', Object.keys(col('orders')).join(',') === 'o1', Object.keys(col('orders')).join(','))

  // --- 场景 13：未知动作的报错不能被"缺少订单ID"掩盖 ---
  console.log('\n[场景 13] 未知动作 vs 缺少 id 的报错必须区分')
  seed()
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'findDuplicateOrder' })   // 少一个 s：模拟云函数未重新部署/拼错
  check('未知动作给出明确提示（含"未知操作"）', r.success === false && /未知操作/.test(r.error || ''), JSON.stringify(r))
  check('不会被误报成"缺少订单ID"', !/缺少订单ID/.test(r.error || ''), String(r.error))
  r = await orderAdminFn.main({ action: 'updateOrder' })
  check('动作合法但缺 id → 仍报"缺少订单ID"', r.success === false && /缺少订单ID/.test(r.error || ''), JSON.stringify(r))
  r = await orderAdminFn.main({ action: 'complete' })
  check('RULES 里的动作缺 id → 报"缺少订单ID"（未被误判为未知）', r.success === false && /缺少订单ID/.test(r.error || ''), JSON.stringify(r))

  // --- 场景 14：清理重复订单时，指向待删副本的报工必须改指到保留份 ---
  console.log('\n[场景 14] 清理重复订单时 order_id 必须改指到保留份（不留悬空引用）')
  seed()
  col('orders')['o2'] = { _id: 'o2', order_no: 'ORD-1', part_name: '法兰(重复2)', total_qty: 100, processes: ['正面'], status: 'active' }
  col('orders')['o3'] = { _id: 'o3', order_no: 'ORD-1', part_name: '法兰(重复3)', total_qty: 100, processes: ['正面'], status: 'active' }
  // 两份副本各被一条报工引用（引用数并列）→ 保留规则取 _id 升序第一个，即 o2
  col('worker_submissions')['s2'] = { _id: 's2', order_no: 'ORD-1', order_id: 'o2', process: '正面', good_qty: 10, status: 'pending', submit_date: '2026-09-12' }
  col('worker_submissions')['s3'] = { _id: 's3', order_no: 'ORD-1', order_id: 'o3', process: '正面', good_qty: 10, status: 'pending', submit_date: '2026-09-12' }
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'findDuplicateOrders' })
  check('3 份副本；引用并列时保留 _id 最小者 o2', r.groups[0].recommendKeep === 'o2', String(r.groups[0].recommendKeep))
  check('待删清单为 o1 / o3', r.groups[0].recommendDelete.join(',') === 'o1,o3', r.groups[0].recommendDelete.join(','))
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders' })
  check('干跑列出字段差异（o1 独有 created_at）', r.hasFieldDiff === true && r.planned[0].fieldDiff.length === 1 && r.planned[0].fieldDiff[0].onlyInRemoved.join(',') === 'created_at', JSON.stringify(r.planned[0].fieldDiff))
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders', confirm: 'DELETE_DUPLICATE_ORDERS' })
  check('实际删除 o1 / o3', r.removed.join(',') === 'o1,o3', JSON.stringify(r.removed))
  check('引用 o3 的报工被改指到 o2', col('worker_submissions')['s3'].order_id === 'o2', String(col('worker_submissions')['s3'].order_id))
  check('repointed 汇报改指 1 条', r.repointed.length === 1 && r.repointed[0].count === 1, JSON.stringify(r.repointed))
  const dangling = subs().filter(function (s) { return s.order_id && !col('orders')[s.order_id] })
  check('清理后不存在指向已删订单的报工', dangling.length === 0, JSON.stringify(dangling.map(function (s) { return s._id + '→' + s.order_id })))
  r = await approve('s2')
  check('清理后原 pending 报工仍可正常审批', r.success === true, JSON.stringify(r))
  // 字段集合一致时不应虚报差异（避免每次都弹出误报警告）
  seed()
  col('orders')['o2'] = { _id: 'o2', order_no: 'ORD-1', part_name: '法兰', total_qty: 100, processes: ['正面'], status: 'active', created_at: '2026-09-02T00:00:00.000Z' }
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders' })
  check('字段集合一致时不报差异', r.hasFieldDiff === false && r.planned[0].fieldDiff.length === 0, JSON.stringify(r.planned[0].fieldDiff))

  // --- 场景 15：取值冲突（valueDiff）与人工指定保留份（keep） ---
  console.log('\n[场景 15] 取值冲突识别 + keep 覆盖保留份')
  seed()
  // o1（seed）与 o3：active、无 closed_at；o2：closed 且带 closed_at
  col('orders')['o2'] = { _id: 'o2', order_no: 'ORD-1', part_name: '法兰', total_qty: 100, processes: ['正面'], status: 'closed', created_at: '2026-09-01T00:00:00.000Z', closed_at: '2026-09-06T00:00:00.000Z' }
  col('orders')['o3'] = { _id: 'o3', order_no: 'ORD-1', part_name: '法兰', total_qty: 100, processes: ['正面'], status: 'active', created_at: '2026-09-01T00:00:00.000Z' }
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders' })
  const g1 = r.planned[0]
  const sf = function (vdList, id) {
    const hit = vdList.filter(function (x) { return x.id === id })[0] || { fields: [] }
    return hit.fields.filter(function (f) { return f.field === 'status' })[0] || {}
  }
  const st2 = sf(g1.valueDiff, 'o2')
  check('valueDiff 报出 status 取值冲突（保留 active / 待删 closed）', st2.keep === 'active' && st2.removed === 'closed', JSON.stringify(st2))
  check('字段集合差异同时报出 closed_at', g1.fieldDiff[0].onlyInRemoved.join(',') === 'closed_at', JSON.stringify(g1.fieldDiff))
  check('默认仍自动保留 _id 最小者 o1', g1.keep === 'o1', String(g1.keep))
  check('有取值冲突时 hasValueDiff 为真', r.hasValueDiff === true, String(r.hasValueDiff))
  // 人工指定保留「已关闭」的那一份
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders', keep: { 'ORD-1': 'o2' } })
  check('keep 覆盖后保留 o2、待删 o1/o3', r.planned[0].keep === 'o2' && r.planned[0].remove.join(',') === 'o1,o3', JSON.stringify(r.planned[0].remove))
  check('覆盖后 closed_at 变为 onlyInKeep', r.planned[0].fieldDiff[0].onlyInKeep.join(',') === 'closed_at', JSON.stringify(r.planned[0].fieldDiff))
  const st1 = sf(r.planned[0].valueDiff, 'o1')
  check('覆盖后 status 冲突方向反转（保留 closed）', st1.keep === 'closed' && st1.removed === 'active', JSON.stringify(st1))
  // 参数校验：拼错单号 / 指定了别组的文档，都必须明确报错
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders', keep: { 'ORD-NOPE': 'o1' } })
  check('keep 里单号不在重复清单 → 明确报错', r.success === false && /不在重复清单中/.test(r.error || ''), String(r.error))
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders', keep: { 'ORD-1': 'o9' } })
  check('keep 指定别组文档 → 明确报错', r.success === false && /不属于订单/.test(r.error || ''), String(r.error))
  check('报错时没有删任何文档', Object.keys(col('orders')).length === 3, String(Object.keys(col('orders')).length))
  // 按 keep 真删，验证留下的正是人工选的那一份
  r = await orderAdminFn.main({ action: 'mergeDuplicateOrders', keep: { 'ORD-1': 'o2' }, confirm: 'DELETE_DUPLICATE_ORDERS' })
  check('按 keep 真删后只剩 o2，且状态保持 closed', Object.keys(col('orders')).join(',') === 'o2' && col('orders')['o2'].status === 'closed', Object.keys(col('orders')).join(',') + '/' + (col('orders')['o2'] || {}).status)

  // --- 场景 16：同号多份且「_id 最小的那份已关闭」→ 必须优先取进行中的副本 ---
  console.log('\n[场景 16] 同号多份时优先定位「进行中」的副本（不让脏数据把可报工的订单判死）')
  seed()
  // o1 仍是 _id 最小的一份，但已被单独关闭、且没有工序定义 —— 线上 ORD-20260714-001 正是这个形态
  col('orders')['o1'].status = 'closed'
  col('orders')['o1'].closed_at = '2026-08-10T13:44:05.846Z'
  col('orders')['o1'].closed_by = '孙琦坤'
  delete col('orders')['o1'].processes
  col('orders')['o2'] = {
    _id: 'o2', order_no: 'ORD-1', part_name: '法兰', total_qty: 100,
    processes: ['正面'], status: 'active'
  }
  r = await submit(30)
  check('不会被已关闭的副本拦死，提交成功', r.success === true, JSON.stringify(r))
  check('绑定到进行中的 o2，而不是已关闭的 o1', lastPending().order_id === 'o2', String(lastPending().order_id))
  r = await approve(lastPending()._id)
  check('进度落到 o2（30）', r.success === true && (col('orders')['o2'].done_by_process || {})['正面'] === 30, JSON.stringify(r))
  col('orders')['o2'].status = 'closed'
  r = await submit(10)
  check('所有副本都已关闭时，提示「非进行中」而不是「订单不存在」',
    r.success === false && /非进行中/.test(r.error || ''), JSON.stringify(r))

  // --- 场景 17：saveTool 编辑不覆盖库存、新增校验库存 ---
  console.log('\n[场景 17] saveTool：编辑不覆盖库存 / 新增校验库存（回归固定）')
  seed()
  currentOpenid = ADMIN
  const toolDoc = {
    _id: 't1', code: 'T001', name: '硬质合金铣刀', spec: 'D10', stock: 7,
    safe_stock: 2, unit: '把', location: 'A1-01', status: 'active', claim_types: ['claim']
  }
  col('tools')['t1'] = toolDoc
  // 1) 编辑：不传 stock，应成功且原库存 7 不变
  r = await toolClaimAdminFn.main({
    action: 'saveTool', toolId: 't1',
    tool: { code: 'T001', name: '硬质合金铣刀', spec: 'D10x75', safe_stock: 3, unit: '把', location: 'A1-02', claim_types: ['claim'] }
  })
  check('编辑不传 stock 保存成功', r.success === true, JSON.stringify(r))
  check('编辑后原库存不变（仍为 7）', col('tools')['t1'].stock === 7, 'stock=' + col('tools')['t1'].stock)
  check('编辑后安全库存已更新（3）', col('tools')['t1'].safe_stock === 3, 'safe_stock=' + col('tools')['t1'].safe_stock)
  check('编辑后状态仍为 active（不覆盖 status）', col('tools')['t1'].status === 'active', 'status=' + col('tools')['t1'].status)
  // 2) 新增：不传 stock → 明确报「库存数量无效」
  r = await toolClaimAdminFn.main({
    action: 'saveTool',
    tool: { code: 'T002', name: '钻头', spec: 'D5', safe_stock: 1, unit: '支', location: 'B1', claim_types: ['claim'] }
  })
  check('新增不传 stock → 报「库存数量无效」', r.success === false && /库存数量无效/.test(r.error || ''), JSON.stringify(r))
  // 3) 新增：传非法 stock（负数）→ 同样报「库存数量无效」
  r = await toolClaimAdminFn.main({
    action: 'saveTool',
    tool: { code: 'T002', name: '钻头', spec: 'D5', stock: -3, safe_stock: 1, unit: '支', location: 'B1', claim_types: ['claim'] }
  })
  check('新增传非法 stock（负数）→ 报「库存数量无效」', r.success === false && /库存数量无效/.test(r.error || ''), JSON.stringify(r))
  // 4) 新增：传合法 stock → 成功并写入初始库存/状态
  r = await toolClaimAdminFn.main({
    action: 'saveTool',
    tool: { code: 'T002', name: '钻头', spec: 'D5', stock: 10, safe_stock: 1, unit: '支', location: 'B1', claim_types: ['claim'] }
  })
  const newTool = Object.keys(col('tools')).map(function (k) { return col('tools')[k] }).filter(function (x) { return x.code === 'T002' })[0]
  check('新增传合法 stock → 成功', r.success === true, JSON.stringify(r))
  check('新增后初始库存 = 10', newTool && newTool.stock === 10, 'stock=' + (newTool && newTool.stock))
  check('新增后初始状态 = active', newTool && newTool.status === 'active', 'status=' + (newTool && newTool.status))

  // --- 场景 18：权限边界（订单创建走云函数 / work 标记 / 申领字段可信度）---
  console.log('\n[场景 18] 权限边界：订单创建服务端校验 + work 标记 + 申领字段可信度')
  seed()
  // 1) 订单创建：worker 无权限
  currentOpenid = WORKER
  r = await orderAdminFn.main({ action: 'createOrder', orderNo: 'ORD-NEW', partName: '新工件', totalQty: 50, processes: ['正面'] })
  check('worker 创建订单被拒（无订单管理权限）', r.success === false && /无订单管理权限/.test(r.error || ''), JSON.stringify(r))
  // 2) 管理员创建订单成功
  currentOpenid = ADMIN
  r = await orderAdminFn.main({ action: 'createOrder', orderNo: 'ORD-NEW', partName: '新工件', totalQty: 50, processes: ['正面'] })
  check('管理员创建订单成功', r.success === true, JSON.stringify(r))
  // 3) 重复订单号被拒
  r = await orderAdminFn.main({ action: 'createOrder', orderNo: 'ORD-NEW', partName: '新工件2', totalQty: 50, processes: ['正面'] })
  check('重复订单号被拒（订单号已存在）', r.success === false && /订单号已存在/.test(r.error || ''), JSON.stringify(r))
  // 4) work 标记：admin 且 work=false 不能提交报工
  col('users')['u3'] = { _id: 'u3', openid: 'openid-admin2', name: '班组长甲', role: 'admin', status: 'active', modules: null, work: false }
  col('users')['u4'] = { _id: 'u4', openid: 'openid-admin3', name: '班组长乙', role: 'admin', status: 'active', modules: null, work: true }
  currentOpenid = 'openid-admin2'
  r = await workerFn.main({ action: 'create', orderNo: 'ORD-1', process: '正面', machineNo: 'CNC-99', totalQty: 10, scrapQty: 0, workHours: 2, shift: 'day' })
  check('admin 且 work=false 提交报工被拒', r.success === false && /生产操作权限/.test(r.error || ''), JSON.stringify(r))
  // 5) work=true 的管理员可提交
  currentOpenid = 'openid-admin3'
  r = await workerFn.main({ action: 'create', orderNo: 'ORD-1', process: '正面', machineNo: 'CNC-98', totalQty: 10, scrapQty: 0, workHours: 2, shift: 'day' })
  check('admin 且 work=true 提交报工成功', r.success === true, JSON.stringify(r))
  // 6) 申领字段可信度：伪造 workerName/toolName 应被忽略，落库用服务端真值
  seed()
  currentOpenid = WORKER
  col('tools')['tk1'] = { _id: 'tk1', code: 'T100', name: '真刀名', stock: 20, safe_stock: 1, unit: '把', status: 'active', claim_types: ['claim'] }
  r = await toolClaimFn.main({ action: 'claim', toolId: 'tk1', quantity: 2, type: 'claim', purpose: '用', remark: '' })
  check('申领提交成功', r.success === true, JSON.stringify(r))
  const claimRec = Object.keys(col('tool_claims')).map(function (k) { return col('tool_claims')[k] })[0]
  check('落库 userId = 服务端 OPENID（非伪造）', claimRec && claimRec.userId === WORKER, 'userId=' + (claimRec && claimRec.userId))
  check('落库 userName = 服务端姓名（小李）', claimRec && claimRec.userName === '小李', 'userName=' + (claimRec && claimRec.userName))
  check('落库 toolName = 服务端刀名（真刀名）', claimRec && claimRec.toolName === '真刀名', 'toolName=' + (claimRec && claimRec.toolName))
  check('落库 toolCode = 服务端编号（T100）', claimRec && claimRec.toolCode === 'T100', 'toolCode=' + (claimRec && claimRec.toolCode))
  // 7) quantity 校验：小数 / 非正整数被拒
  r = await toolClaimFn.main({ action: 'claim', toolId: 'tk1', quantity: 1.5, type: 'claim', purpose: '用', remark: '' })
  check('quantity 小数被拒（请输入正整数）', r.success === false && /正整数/.test(r.error || ''), JSON.stringify(r))
  r = await toolClaimFn.main({ action: 'claim', toolId: 'tk1', quantity: 'abc', type: 'claim', purpose: '用', remark: '' })
  check('quantity 非数字被拒（请输入正整数）', r.success === false && /正整数/.test(r.error || ''), JSON.stringify(r))

  console.log('\n=======================================')
  console.log('通过 ' + pass + ' 项，失败 ' + failures.length + ' 项')
  if (failures.length) {
    failures.forEach(function (f) { console.log('  - ' + f) })
    process.exitCode = 1
  } else {
    console.log('全部通过')
  }
}

main().catch(function (e) {
  console.error('测试台异常：', e)
  process.exitCode = 1
})
