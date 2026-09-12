const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 权限判断：super_admin 全模块；admin 按 modules 字段；worker 无权限
function canModule(user, mod) {
  if (!user) return false
  if (user.role === 'super_admin') return true
  if (user.role !== 'admin') return false
  const m = user.modules || {}
  return !!m[mod]
}

exports.main = async (event) => {
  try {
    const { OPENID } = cloud.getWXContext()
    const userRes = await db.collection('users').where({ openid: OPENID }).get()
    const user = userRes.data[0]
    if (!canModule(user, 'orders')) throw new Error('无订单管理权限')

    const xlsx = require('node-xlsx')
    const res = await db.collection('worker_submissions').orderBy('created_at', 'desc').get()

    const rows = [['订单号', '工序', '机台', '员工', '完成数', '报废数', '合格数', '工时', '日期', '状态']]
    res.data.forEach(d => {
      rows.push([d.order_no, d.process, d.machine_no, d.worker_name, d.total_qty, d.scrap_qty, d.good_qty, d.work_hours, d.submit_date, d.status === 'approved' ? '已审核' : '待审核'])
    })

    const buffer = xlsx.build([{ name: '报表', data: rows }])
    const fileName = 'exports/report_' + Date.now() + '.xlsx'
    const fileRes = await cloud.uploadFile({ cloudPath: fileName, fileContent: buffer })
    return { fileID: fileRes.fileID, count: res.data.length }
  } catch (err) {
    return { error: err.message }
  }
}
