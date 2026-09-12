const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

function splitProcess(process) {
  return String(process || '').split('+').map(s => s.trim()).filter(Boolean)
}

exports.main = async (event) => {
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

  const [approvedRes, pendingRes] = await Promise.all([
    db.collection('worker_submissions').where({ order_no: order.order_no, status: 'approved' }).limit(1000).get(),
    db.collection('worker_submissions').where({ order_no: order.order_no, status: 'pending' }).count()
  ])

  // 按工序累加已审核通过的合格数（"正面+反面"拆分计入两边）
  const sums = {}
  for (const rec of approvedRes.data) {
    for (const p of splitProcess(rec.process)) {
      sums[p] = (sums[p] || 0) + (rec.good_qty || 0)
    }
  }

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
