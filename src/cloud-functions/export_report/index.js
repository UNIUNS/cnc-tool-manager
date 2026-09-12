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

// 分页取全量工作记录。
// 注意：原来直接 .get() 不带 limit——服务端 SDK 默认只返回 100 条，
// 也就是**报表只会导出前 100 条**，数据超过 100 条后导出内容静默缺失（P0-3）。
// 按 _id 倒序（ObjectId 前 4 字节是时间戳，等价于创建时间倒序，且是全序）保证翻页不漏读/重读。
const PAGE_SIZE = 100
const MAX_PAGES = 50   // 单页 100 条 → 最多导出 5000 条

async function fetchAllSubmissions() {
  const all = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await db.collection('worker_submissions')
      .orderBy('_id', 'desc')
      .skip(page * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .get()
    const rows = res.data || []
    for (const r of rows) all.push(r)
    if (rows.length < PAGE_SIZE) return all
  }
  throw new Error('工作记录超过 ' + (PAGE_SIZE * MAX_PAGES) + ' 条，无法一次导出，请分批导出')
}

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// （原来返回 { error } 没有 success 字段，属半协议，这里补齐）
exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '导出失败' }
  }
}

async function handle(event) {
  const { OPENID } = cloud.getWXContext()
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!canModule(user, 'orders')) throw new Error('无订单管理权限')

  const xlsx = require('node-xlsx')
  const list = await fetchAllSubmissions()

  const rows = [['订单号', '工序', '机台', '员工', '完成数', '报废数', '合格数', '工时', '日期', '状态']]
  list.forEach(d => {
    rows.push([d.order_no, d.process, d.machine_no, d.worker_name, d.total_qty, d.scrap_qty, d.good_qty, d.work_hours, d.submit_date, d.status === 'approved' ? '已审核' : '待审核'])
  })

  const buffer = xlsx.build([{ name: '报表', data: rows }])
  const fileName = 'exports/report_' + Date.now() + '.xlsx'
  const fileRes = await cloud.uploadFile({ cloudPath: fileName, fileContent: buffer })
  return { success: true, fileID: fileRes.fileID, count: list.length }
}
