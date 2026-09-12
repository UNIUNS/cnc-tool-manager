const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 云函数运行环境时区不固定（可能为 UTC），统一按北京时间（UTC+8）计算日期/月份
function beijingNow() {
  return new Date(Date.now() + 8 * 3600 * 1000)
}
function todayStr() {
  const d = beijingNow()
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0')
}
function monthStr() {
  const d = beijingNow()
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0')
}
function round1(n) { return Math.round(n * 10) / 10 }
function round2(n) { return Math.round(n * 100) / 100 }
// 报废率（%）：报废 / (合格 + 报废)
function scrapRate(good, scrap) {
  const total = good + scrap
  return total === 0 ? 0 : round1((scrap / total) * 100)
}
// 件均工时：总工时 / 合格数（合格数为 0 时返回 0，避免除零）
function perPiece(hours, good) {
  return good === 0 ? 0 : round2(hours / good)
}

async function countAll(collection, where) {
  const res = await db.collection(collection).where(where).count()
  return res.total
}

// 本月（已审核通过）生产概况：员工只看自己，管理员看全厂按工时排序
async function buildMonthly(openid, isAdmin) {
  const month = monthStr()
  const cond = {
    status: 'approved',
    submit_date: db.RegExp({ regexp: '^' + month, options: '' })
  }
  const where = isAdmin ? cond : Object.assign({ _openid: openid }, cond)
  const res = await db.collection('worker_submissions').where(where).limit(1000).get()
  const list = res.data || []

  if (!isAdmin) {
    let good = 0, scrap = 0, hours = 0
    list.forEach(function (r) {
      good += r.good_qty || 0
      scrap += r.scrap_qty || 0
      hours += r.work_hours || 0
    })
    return {
      month: month,
      self: {
        good: good,
        scrap: scrap,
        hours: round1(hours),
        count: list.length,
        scrapRate: scrapRate(good, scrap),
        perPieceHours: perPiece(hours, good)
      }
    }
  }

  // 管理员：按员工聚合（worker_id 优先，缺省用 _openid）
  const map = {}
  list.forEach(function (r) {
    const key = r.worker_id || r._openid || 'unknown'
    if (!map[key]) {
      map[key] = { workerId: key, name: r.worker_name || '未知', good: 0, scrap: 0, hours: 0, count: 0 }
    }
    const m = map[key]
    m.good += r.good_qty || 0
    m.scrap += r.scrap_qty || 0
    m.hours += r.work_hours || 0
    m.count += 1
  })
  const rows = Object.keys(map).map(function (key) {
    const m = map[key]
    return {
      workerId: m.workerId,
      name: m.name,
      good: m.good,
      scrap: m.scrap,
      hours: round1(m.hours),
      count: m.count,
      scrapRate: scrapRate(m.good, m.scrap),
      perPieceHours: perPiece(m.hours, m.good)
    }
  }).sort(function (a, b) { return b.hours - a.hours }).slice(0, 50)

  let good = 0, scrap = 0, hours = 0
  rows.forEach(function (r) { good += r.good; scrap += r.scrap; hours += r.hours })
  return {
    month: month,
    rows: rows,
    total: { good: good, scrap: scrap, hours: round1(hours), scrapRate: scrapRate(good, scrap) }
  }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()

  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!user) throw new Error('用户不存在，请先登录')
  // 管理员预览员工视角时，按员工口径返回数据（event.previewAsWorker）
  const isAdmin = (user.role === 'super_admin' || (user.role === 'admin' && !!(user.modules || {}).orders)) && !event.previewAsWorker
  const today = todayStr()

  let stats, lowStockTools, pendingList

  if (isAdmin) {
    const [tools, orders, pending, done, todaySubmit] = await Promise.all([
      countAll('tools', { status: 'active' }),
      countAll('orders', { status: 'active' }),
      countAll('worker_submissions', { status: 'pending' }),
      countAll('worker_submissions', { status: 'approved' }),
      countAll('worker_submissions', { submit_date: today })
    ])
    const toolRes = await db.collection('tools').where({ status: 'active' }).limit(1000).get()
    const toolsData = toolRes.data || []
    lowStockTools = toolsData.filter(function (t) { return t.stock <= t.safe_stock }).slice(0, 3)
    const pendRes = await db.collection('worker_submissions').where({ status: 'pending' }).orderBy('created_at', 'desc').limit(5).get()
    pendingList = pendRes.data || []
    stats = { tools, orders, pending, done, todaySubmit, lowStockCount: lowStockTools.length }
  } else {
    const [tools, orders, pending, done, todaySubmit] = await Promise.all([
      countAll('tools', { status: 'active' }),
      countAll('orders', { status: 'active' }),
      countAll('worker_submissions', { _openid: OPENID, status: 'pending' }),
      countAll('worker_submissions', { _openid: OPENID, status: 'approved' }),
      countAll('worker_submissions', { _openid: OPENID, submit_date: today })
    ])
    const pendRes = await db.collection('worker_submissions').where({ _openid: OPENID, status: 'pending' }).orderBy('created_at', 'desc').limit(5).get()
    pendingList = pendRes.data || []
    lowStockTools = []
    stats = { tools, orders, pending, done, todaySubmit, lowStockCount: 0 }
  }

  const monthly = await buildMonthly(OPENID, isAdmin)

  return { success: true, isAdmin: isAdmin, stats: stats, lowStockTools: lowStockTools, pendingList: pendingList, monthly: monthly }
}
