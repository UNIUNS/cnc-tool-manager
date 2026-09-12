const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// ---- 公共层（母本在 src/shared/，由 tools/sync-shared.js 分发到 ./_shared/）----
// 「已通过合格数」按工序的统计口径与提交/审批/进度重建共用同一实现，
// 口径不一致会直接导致进度页显示偏小、工人据此超额提交（P0-3）。
const { sumApprovedByProcess } = require('./_shared/orders')

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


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
