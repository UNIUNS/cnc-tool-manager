const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 通知精准化：只通知有该模块权限的普通管理员；老数据（无 modules 字段）视为全模块；模块无人负责时兜底通知超管
async function getModuleAdmins(mod) {
  const res = await db.collection('users').where(_.or([
    { role: 'admin', ['modules.' + mod]: true },
    { role: 'admin', modules: _.exists(false) }
  ])).limit(100).get()
  let admins = res.data
  if (admins.length === 0) {
    const supers = await db.collection('users').where({ role: 'super_admin' }).limit(20).get()
    admins = supers.data
  }
  return admins
}

// 权限判断：super_admin 全模块；admin 按 modules 字段；worker 无权限
function canModule(user, mod) {
  if (!user) return false
  if (user.role === 'super_admin') return true
  if (user.role !== 'admin') return false
  const m = user.modules || {}
  return !!m[mod]
}

// 订阅消息模板 ID（与前端 utils/subscribe.js 保持一致）
const TEMPLATE_ADMIN_NOTICE = 'xwURcVuaITAHPbsvS9ctOqfwmycXpDVkehEElvOp-Uc' // 作业提交提醒：新提交 → 管理员
const TEMPLATE_RESULT_NOTICE = 'S8S96Qt5poPN1LYdyqIrkr4b9aeLML4BkmDaA_kA36I' // 点评完成提醒：审核结果 → 员工
// 关键词 key 按后台“我的模板”校准（thing1/time2/... 是模板定义的内部 key）
const KEY_ADMIN = { name: 'name1', thing: 'thing2', time: 'time15', status: 'phrase17', remark: 'thing5' }
const KEY_RESULT = { thing: 'thing1', content: 'thing2', teacher: 'name3', time: 'time4', status: 'phrase13' }
const MINI_STATE = 'formal' // 体验版测试可临时改为 'trial'

// 北京时间日期（云函数时区不可靠，统一按 UTC+8 计算）
function todayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0')
}

function splitProcess(process) {
  return String(process || '').split('+').map(s => s.trim()).filter(Boolean)
}

// 统计订单各工序「已审核通过」的合格数合计（提交校验与审批校验共用）。
// 注意：不能再用 limit(1000) 一次拉取——报工记录超过 1000 条后会静默少算，
// 使「已做数量」偏小，**超额报工和超额审批都会被放行**（P0-3）。
// 改为分页累加，超出安全上限时**明确报错**而非静默截断。
const SUM_PAGE_SIZE = 100
const SUM_MAX_PAGES = 20   // 单页 100 条 → 最多核对 2000 条

async function sumApprovedByProcess(orderNo) {
  const sums = {}
  for (let page = 0; page < SUM_MAX_PAGES; page++) {
    const res = await db.collection('worker_submissions')
      .where({ order_no: orderNo, status: 'approved' })
      .orderBy('_id', 'asc')      // 固定顺序，避免翻页时漏读/重读
      .skip(page * SUM_PAGE_SIZE)
      .limit(SUM_PAGE_SIZE)
      .get()
    const rows = res.data || []
    for (const r of rows) {
      for (const p of splitProcess(r.process)) sums[p] = (sums[p] || 0) + (r.good_qty || 0)
    }
    if (rows.length < SUM_PAGE_SIZE) return sums
  }
  throw new Error('该订单的报工记录超过 ' + (SUM_PAGE_SIZE * SUM_MAX_PAGES) + ' 条，无法一次核对，请联系管理员')
}

// 读取订单各工序「已审核通过」的累计合格数（批次 2-b 起）。
// 优先读订单上的累计字段 done_by_process（一次读就够，不再全量扫描）；
// 若该订单还没有这个字段（升级前的老订单），回退到分页扫描，并**尽力**补写字段完成一次性懒迁移。
// 补写用条件更新（仅当字段仍不存在时写入），不会覆盖别处刚累加的新值；补写失败也不影响本次校验。
async function readDoneByProcess(order) {
  const dp = order.done_by_process
  if (dp && typeof dp === 'object' && !Array.isArray(dp)) return dp
  const sums = await sumApprovedByProcess(order.order_no)
  try {
    await db.collection('orders')
      .where({ _id: order._id, done_by_process: _.exists(false) })
      .update({ data: { done_by_process: sums } })
  } catch (e) {
    console.warn('补写 done_by_process 失败', order.order_no, e.message || e)
  }
  return sums
}

// 订单进度累计（CAS，条件更新）：一条语句同时完成「校验 + 累加」，天然原子。
// 只有「累加后不超过需求」才会真正更新，因此两个管理员并发审批不同记录时，
// 不可能把某个工序的累计数推过需求（P0-1 / P0-3b）。
// 多工序（"正面+反面"）逐工序累加，任一步失败则回滚本次已累加的工序，避免半更新。
async function incOrderProgress(orderId, parts, good, total) {
  if (!good || !parts || parts.length === 0) return
  const limit = total - good          // 累加后不得超过需求
  const applied = []
  for (const p of parts) {
    const key = 'done_by_process.' + p
    // 首次累加该工序时先把字段建出来（幂等：字段已存在则不匹配，不会覆盖已有进度）
    await db.collection('orders')
      .where({ _id: orderId, [key]: _.exists(false) })
      .update({ data: { [key]: 0 } })
    const res = await db.collection('orders')
      .where({ _id: orderId, [key]: _.lte(limit) })
      .update({ data: { [key]: _.inc(good) } })
    // 只在**明确知道** updated === 0 时才判定失败；返回结构异常时退化为旧行为（不保护但不破坏审批）
    const n = (res && res.stats && typeof res.stats.updated === 'number') ? res.stats.updated : null
    if (n === 0) {
      for (const q of applied) {
        await db.collection('orders').doc(orderId).update({ data: { ['done_by_process.' + q]: _.inc(-good) } })
      }
      throw new Error('通过后工序「' + p + '」将超出需求（' + total + '），请先核实是否重复提交')
    }
    applied.push(p)
  }
}

exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '操作失败' }
  }
}

async function handle(event) {
  const { OPENID } = cloud.getWXContext()
  const action = event.action || 'create'

  // 账号停用拦截（离职员工不能再操作；管理员不会被停用，不影响审批）
  const meRes = await db.collection('users').where({ openid: OPENID }).get()
  const me = meRes.data[0]
  if (me && me.status === 'disabled') throw new Error('账号已停用，请联系管理员')

  // 我的工作记录列表
  if (action === 'listMine') {
    const where = { _openid: OPENID }
    if (event.status) where.status = event.status
    const { page, pageSize } = pageArgs(event, 20)
    const countRes = await db.collection('worker_submissions').where(where).count()
    const res = await db.collection('worker_submissions').where(where).orderBy('created_at', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
    return { success: true, list: await resolvePhotoUrls(res.data), hasMore: page * pageSize < countRes.total }
  }

  // 撤回本人待审核记录
  if (action === 'cancel') {
    const { submissionId } = event
    if (!submissionId) throw new Error('缺少记录ID')
    const res = await db.collection('worker_submissions').doc(submissionId).get()
    const rec = res.data
    if (!rec) throw new Error('记录不存在')
    if (rec._openid !== OPENID) throw new Error('只能撤回自己的记录')
    if (rec.status !== 'pending') throw new Error('仅待审核记录可撤回')
    await db.collection('worker_submissions').doc(submissionId).remove()
    return { success: true }
  }

  // 管理员审核通过：服务端防超额 + 审批留痕（不再前端直写）
  // 管理员：查询员工提交记录（前端直查只能看到自己的记录，必须走云函数）
  // 订单详情：按订单号查提交记录（管理员看全部，员工看自己的）
  if (action === 'listByOrder') {
    if (!event.orderNo) throw new Error('缺少订单号')
    const adminRes = await db.collection('users').where({ openid: OPENID }).get()
    const admin = adminRes.data[0]
    const where = { order_no: event.orderNo }
    if (!canModule(admin, 'orders')) where._openid = OPENID
    const { page, pageSize } = pageArgs(event, 20)
    const countRes = await db.collection('worker_submissions').where(where).count()
    const res = await db.collection('worker_submissions').where(where).orderBy('created_at', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
    return { success: true, list: await resolvePhotoUrls(res.data), hasMore: page * pageSize < countRes.total }
  }

  if (action === 'listForAdmin') {
    const adminRes = await db.collection('users').where({ openid: OPENID }).get()
    const admin = adminRes.data[0]
    if (!canModule(admin, 'orders')) throw new Error('无订单管理权限')
    const where = {}
    if (event.status) where.status = event.status
    const { page, pageSize } = pageArgs(event, 20)
    const countRes = await db.collection('worker_submissions').where(where).count()
    const res = await db.collection('worker_submissions').where(where).orderBy('created_at', 'desc').skip((page - 1) * pageSize).limit(pageSize).get()
    return { success: true, list: await resolvePhotoUrls(res.data), hasMore: page * pageSize < countRes.total }
  }

  if (action === 'approve') {
    const { submissionId } = event
    if (!submissionId) throw new Error('缺少记录ID')
    const adminRes = await db.collection('users').where({ openid: OPENID }).get()
    const admin = adminRes.data[0]
    if (!canModule(admin, 'orders')) throw new Error('无订单管理权限')

    const recRes = await db.collection('worker_submissions').doc(submissionId).get()
    const rec = recRes.data
    if (!rec) throw new Error('记录不存在')
    if (rec.status === 'approved') return { success: true, already: true }
    if (rec.status !== 'pending') throw new Error('该记录不是待审核状态')

    // 订单定位：优先用报工记录创建时绑定的 order_id —— 即使库里存在同号重复订单，
    // 进度也会落在「这条报工当初对应的那一份」上，不会跑到别的副本去（两个副本各记一半进度）。
    let order = null
    if (rec.order_id) {
      try {
        const byId = await db.collection('orders').doc(rec.order_id).get()
        if (byId && byId.data && byId.data._id) order = byId.data
      } catch (e) {
        // 该订单文档可能已被删除（例如清理重复订单），回退按订单号查
      }
    }
    if (!order) {
      // 回退：按订单号取一份。固定 orderBy，避免同号多份时每次取到不同副本
      const orderRes = await db.collection('orders')
        .where({ order_no: rec.order_no }).orderBy('_id', 'asc').limit(1).get()
      order = orderRes.data[0]
    }
    if (!order) throw new Error('订单不存在')
    const total = order.total_qty || 0
    const parts = splitProcess(rec.process)
    const good = rec.good_qty || 0

    // 已通过合格数（不含本记录：本记录此时仍是 pending）
    const sums = await readDoneByProcess(order)

    // 预检：先给出精确的超额提示（真正的不变量由后面的条件更新保证）
    for (const p of parts) {
      const done = (sums[p] || 0) + good
      if (done > total) throw new Error('通过后工序「' + p + '」将超出需求（' + done + '/' + total + '），请先核实是否重复提交')
    }

    // 抢占式审批：只有记录仍是 pending 才能改成 approved。
    // 防同一记录被重复审批（并发点两次 / 两个管理员同时点），也防重复计入订单进度。
    const approver = (admin.name || admin.nickName) || '管理员'
    const claim = await db.collection('worker_submissions')
      .where({ _id: submissionId, status: 'pending' })
      .update({ data: { status: 'approved', approver: approver, approved_at: db.serverDate() } })
    // 只在**明确知道** updated === 0 时才判定"没抢到"；返回结构异常时按旧行为继续，避免把所有审批都判成失败
    const claimN = (claim && claim.stats && typeof claim.stats.updated === 'number') ? claim.stats.updated : null
    if (claimN === 0) {
      const again = await db.collection('worker_submissions').doc(submissionId).get()
      if (again.data && again.data.status === 'approved') return { success: true, already: true }
      throw new Error('该记录不是待审核状态（可能已被撤回或删除）')
    }
    // 订单进度累计：条件更新，保证累加后不超需求；失败则把记录退回 pending，避免"已通过但没计入进度"
    try {
      await incOrderProgress(order._id, parts, good, total)
    } catch (e) {
      await db.collection('worker_submissions').doc(submissionId)
        .update({ data: { status: 'pending', approver: _.remove(), approved_at: _.remove() } })
      throw e
    }

    // 通知员工审核结果（订阅消息：静默降级）
    try {
      await sendSubscribe(rec._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('工作记录审核', 20) },
        [KEY_RESULT.content]: { value: cut('已通过：' + order.order_no + ' ' + rec.process, 20) },
        [KEY_RESULT.teacher]: { value: cut((admin.name || admin.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已通过' }
      }, 'pages/index/index')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  // 提交工作记录（默认 action）
  const { orderNo, process, machineNo, totalQty, scrapQty, workHours, shift, photos, remark } = event

  if (!orderNo) throw new Error('缺少订单号')
  if (!process) throw new Error('请选择工序')
  if (!machineNo) throw new Error('请选择机台')

  const total = parseInt(totalQty, 10)
  const scrap = parseInt(scrapQty, 10) || 0
  const hours = parseFloat(workHours)
  if (!total || total < 1) throw new Error('完成数量无效')
  if (isNaN(hours) || hours < 0.1) throw new Error('工时无效')
  if (scrap < 0 || scrap > total) throw new Error('报废数量无效')
  if (shift && shift !== 'day' && shift !== 'night') throw new Error('班次无效')
  const remarkText = String(remark || '').trim().slice(0, 200)

  // 订单校验：必须存在且进行中
  // 同号多份（历史脏数据）时只按 _id 顺序取会取错：可能定位到一份已关闭的副本，
  // 把一个明明还能报工的订单变成报不了。所以优先取「进行中」的那份，再固定 _id 顺序保证稳定。
  const activeRes = await db.collection('orders')
    .where({ order_no: orderNo, status: 'active' }).orderBy('_id', 'asc').limit(1).get()
  let order = activeRes.data[0]
  if (!order) {
    // 没有进行中的副本：退一步取任意一份，为的是给出准确的错误提示（不存在 / 非进行中）
    const anyRes = await db.collection('orders')
      .where({ order_no: orderNo }).orderBy('_id', 'asc').limit(1).get()
    order = anyRes.data[0]
  }
  if (!order) throw new Error('订单不存在')
  if (order.status !== 'active') throw new Error('该订单非进行中，无法提交')

  // 工序校验：必须是该订单要求的工序（"全部工序一起做"用 + 连接）
  const orderProcesses = (order.processes && order.processes.length) ? order.processes : []
  if (orderProcesses.length === 0) throw new Error('该订单未设置工序，请联系管理员')
  const parts = splitProcess(process)
  if (parts.length === 0) throw new Error('工序无效')
  for (const part of parts) {
    if (orderProcesses.indexOf(part) === -1) throw new Error('工序「' + part + '」不属于该订单')
  }

  // 查重：同一员工 + 同一订单 + 同一工序（组合原样比对）+ 同一机台 + 同一天（北京时间）只允许一条待审核/已通过记录
  const dupRes = await db.collection('worker_submissions').where({
    _openid: OPENID,
    order_no: order.order_no,
    process: process,
    machine_no: machineNo,
    submit_date: todayStr(),
    status: _.in(['pending', 'approved'])
  }).limit(1).get()
  if (dupRes.data.length > 0) {
    throw new Error('今天已在机台 ' + machineNo + ' 提交过该订单的「' + process + '」记录（待审核或已通过），请勿重复提交；如需修改请先撤回原记录')
  }

  // 进度校验：已审核通过数量 + 本次 <= 需求；该工序已完成则拦截
  // 已通过数量优先读订单累计字段（批次 2-b），老订单自动回退到分页扫描
  const sums = await readDoneByProcess(order)
  for (const part of parts) {
    const done = sums[part] || 0
    if (done >= order.total_qty) throw new Error('工序「' + part + '」已完成（' + done + '/' + order.total_qty + '），无需再提交')
    if (done + total > order.total_qty) throw new Error('工序「' + part + '」将超出需求（已完成 ' + done + '/' + order.total_qty + '，本次 ' + total + '）')
  }

  // 用户信息以服务端为准（防伪造）
  const user = me

  const res = await db.collection('worker_submissions').add({
    data: {
      _openid: OPENID,
      order_id: order._id,
      order_no: order.order_no,
      part_name: order.part_name || '',
      process: process,
      machine_no: machineNo,
      total_qty: total,
      scrap_qty: scrap,
      good_qty: total - scrap,
      work_hours: Math.round(hours * 100) / 100,
      shift: shift === 'night' ? 'night' : 'day',
      photos: Array.isArray(photos) ? photos : [],
      remark: remarkText,
      worker_id: OPENID,
      worker_name: (user && (user.name || user.nickName)) || '员工',
      submit_date: todayStr(),
      status: 'pending',
      created_at: db.serverDate()
    }
  })

  // 提醒管理员有新记录待审核（订阅消息：静默降级）
  try {
    const adminRes = await getModuleAdmins('orders')
    const workerName = (user && (user.name || user.nickName)) || '员工'
    for (const a of adminRes) {
      await sendSubscribe(a.openid, TEMPLATE_ADMIN_NOTICE, {
        [KEY_ADMIN.name]: { value: cut(workerName, 10) },
        [KEY_ADMIN.thing]: { value: cut('工作记录待审核：' + order.order_no, 20) },
        [KEY_ADMIN.time]: { value: nowTime() },
        [KEY_ADMIN.status]: { value: '待审核' },
        [KEY_ADMIN.remark]: { value: cut('工序 ' + process + ' 合格 ' + (total - scrap) + ' 件', 20) }
      }, 'pages/orders/approve/approve')
    }
  } catch (e) {
    console.warn('提醒管理员订阅消息失败', e.message || e)
  }
  return { success: true, id: res._id }
}

function pad2(n) { return String(n).padStart(2, '0') }

// 分页参数：page 从 1 开始，pageSize 默认 20 上限 100
function pageArgs(event, defSize) {
  const page = Math.max(parseInt(event.page, 10) || 1, 1)
  const pageSize = Math.min(Math.max(parseInt(event.pageSize, 10) || defSize, 1), 100)
  return { page: page, pageSize: pageSize }
}

function nowStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}

// 微信 time 类型字段只接受 HH:mm 格式（如 15:01），完整日期会被拒收
function nowTime() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}

function cut(v, n) { return String(v || '').slice(0, n) }


// 发送订阅消息：未授权/额度用完/格式问题都静默降级，不影响业务；formal 失败自动降级 trial（适配体验版测试）
async function sendSubscribe(openid, templateId, data, page) {
  if (!openid || !templateId) return
  const states = MINI_STATE === 'formal' ? ['formal', 'trial'] : [MINI_STATE]
  let lastErr = null
  for (const state of states) {
    try {
      await cloud.openapi.subscribeMessage.send({
        touser: openid,
        templateId: templateId,
        page: page || 'pages/index/index',
        miniprogramState: state,
        data: data
      })
      return
    } catch (e) {
      lastErr = e
      console.warn('订阅消息发送失败', state, openid, templateId, e.errMsg || e.message || e)
    }
  }
  if (lastErr) throw lastErr
}

// 云存储权限同数据库权限：跨用户读取 cloud:// 文件必须走云函数转临时链接（前端转会报 STORAGE_EXCEED_AUTHORITY）
function chunk(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

async function resolvePhotoUrls(list) {
  if (!Array.isArray(list) || list.length === 0) return list
  const fileIDs = []
  list.forEach((item) => {
    ;(item.photos || []).forEach((p) => {
      if (typeof p === 'string' && p.indexOf('cloud://') === 0) fileIDs.push(p)
    })
  })
  if (fileIDs.length === 0) return list

  const results = []
  for (const batch of chunk(fileIDs, 50)) {
    try {
      const res = await cloud.getTempFileURL({ fileList: batch })
      ;(res.fileList || []).forEach((f) => {
        if (f.status === 0 && f.tempFileURL) results.push({ fileID: f.fileID, url: f.tempFileURL })
        else console.warn('图片转临时链接失败', f.fileID, f.errMsg || '')
      })
    } catch (e) {
      console.warn('getTempFileURL 批量失败', e.message || e)
    }
  }
  const map = {}
  results.forEach((r) => { map[r.fileID] = r.url })
  return list.map((item) => {
    if (item.photos && item.photos.length) {
      item.photos = item.photos.map((p) => (map[p] ? map[p] : p))
    }
    return item
  })
}
