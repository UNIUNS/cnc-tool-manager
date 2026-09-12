const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

function splitProcess(process) {
  return String(process || '').split('+').map(s => s.trim()).filter(Boolean)
}

// 统计订单各工序「已审核通过」的合格数合计。
// 注意：不能再用 limit(1000) 一次拉取——报工记录超过 1000 条后会静默少算，
// 进度偏小（remaining 虚高），工人据此会超额提交（P0-3）。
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
    // 按工序累加已审核通过的合格数（"正面+反面"拆分计入两边）
    for (const rec of rows) {
      for (const p of splitProcess(rec.process)) {
        sums[p] = (sums[p] || 0) + (rec.good_qty || 0)
      }
    }
    if (rows.length < SUM_PAGE_SIZE) return sums
  }
  throw new Error('该订单的报工记录超过 ' + (SUM_PAGE_SIZE * SUM_MAX_PAGES) + ' 条，无法一次核对，请联系管理员')
}

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 与 qr_code / worker_submission / tool_claim / order_admin 的写法保持一致。
exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '操作失败' }
  }
}

async function handle(event) {
  const { orderId } = event
  if (!orderId) throw new Error('缺少订单ID')

  const orderRes = await db.collection('orders').doc(orderId).get()
  const order = orderRes.data
  if (!order) throw new Error('订单不存在')

  // 未设置工序：要求管理员先补全再算进度
  const processes = (order.processes && order.processes.length) ? order.processes : []
  if (processes.length === 0) {
    return { success: true, needProcesses: true, totalQty: order.total_qty || 0 }
  }

  // 批次 2-b：优先读订单上的累计字段（一次读够），老订单回退到分页扫描
  const dp = order.done_by_process
  const sums = (dp && typeof dp === 'object' && !Array.isArray(dp))
    ? dp
    : await sumApprovedByProcess(order.order_no)
  const pendingRes = await db.collection('worker_submissions')
    .where({ order_no: order.order_no, status: 'pending' }).count()

  const total = order.total_qty || 0
  const processList = processes.map(name => {
    const done = sums[name] || 0
    return { name: name, done: done, remaining: Math.max(0, total - done), over: done > total }
  })
  const pendingCount = pendingRes.total || 0

  return {
    success: true,
    needProcesses: false,
    totalQty: total,
    processes: processList,
    pendingCount: pendingCount,
    allDone: processList.every(p => p.remaining === 0),
    overList: processList.filter(p => p.over)
  }
}
