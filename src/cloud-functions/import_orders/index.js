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

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 与 qr_code / worker_submission / tool_claim / order_admin 的写法保持一致。
// 注意：成功路径也必须带 success:true——原来的 parseExcel 只返回 { list, errors }，
// 补 success 判断时若没有 true，前端无法区分"业务失败"与"正常返回"。
exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '操作失败' }
  }
}

async function handle(event) {
  const { OPENID } = cloud.getWXContext()

  // 管理员身份校验
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!canModule(user, 'orders')) {
    throw new Error('无订单管理权限')
  }

  if (event.action === 'parse') {
    return Object.assign({ success: true }, await parseExcel(event.fileID))
  }
  if (event.action === 'import') {
    return Object.assign({ success: true }, await importOrders(event.orders))
  }
  throw new Error('未知操作')
}

// 解析 Excel 采购单
async function parseExcel(fileID) {
  const xlsx = require('node-xlsx')
  const res = await cloud.downloadFile({ fileID })
  const sheets = xlsx.parse(res.fileContent)
  if (!sheets || !sheets.length) throw new Error('文件解析失败')
  const rows = sheets[0].data || []

  // 定位表头行（包含"生产单号"）
  let headerIdx = -1
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || []
    if (row.some(c => String(c || '').indexOf('生产单号') >= 0)) {
      headerIdx = i
      break
    }
  }
  if (headerIdx === -1) throw new Error('未找到表头行（需包含"生产单号"）')

  // 列名 → 列号
  const header = (rows[headerIdx] || []).map(c => String(c || '').replace(/\n/g, '').trim())
  const colOf = (name) => {
    for (let i = 0; i < header.length; i++) {
      if (header[i].indexOf(name) >= 0) return i
    }
    return -1
  }
  const idxOrderNo = colOf('生产单号')
  const idxName = colOf('名称')
  const idxDrawing = colOf('图号')
  const idxQty = colOf('数量')
  const idxUnit = colOf('单位')
  const idxProcess = colOf('加工内容')
  const idxProcessList = colOf('工序')
  const idxDue = colOf('交期')
  const idxRemark = colOf('备注')
  const idxCustCode = colOf('客户代码')

  // 从抬头区域提取客户订单号（如 订单号：JS23260060）
  let customerOrderNo = ''
  for (let i = 0; i < headerIdx; i++) {
    const line = (rows[i] || []).map(c => String(c || '')).join(' ')
    const m = line.match(/订单号[：:]\s*(\S+)/)
    if (m) { customerOrderNo = m[1]; break }
  }

  const list = []
  const errors = []
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || []
    const firstCell = String(row[0] || '').trim()

    // 遇到合计/注/制表 → 数据结束
    if (firstCell.indexOf('合计') >= 0 || firstCell.indexOf('注') >= 0 || firstCell.indexOf('制表') >= 0) break
    // 整行空 → 跳过
    const allEmpty = row.every(c => String(c || '').trim() === '')
    if (allEmpty) continue

    const orderNo = idxOrderNo >= 0 ? String(row[idxOrderNo] || '').trim() : ''
    const partName = idxName >= 0 ? String(row[idxName] || '').trim() : ''
    const qtyRaw = idxQty >= 0 ? String(row[idxQty] || '').trim() : ''
    const qty = parseInt(qtyRaw, 10)

    // 校验
    if (!orderNo) { errors.push({ row: r + 1, reason: '生产单号为空' }); continue }
    if (!partName) { errors.push({ row: r + 1, reason: '名称为空' }); continue }
    if (!qtyRaw || isNaN(qty) || qty < 1) { errors.push({ row: r + 1, reason: '数量无效' }); continue }

    // 工序：优先读"工序"列（可多个，用、/,/，分隔），客户表没有则留空待批量设置
    let processes = []
    if (idxProcessList >= 0) {
      processes = String(row[idxProcessList] || '').split(/[、,，/]/).map(s => s.trim()).filter(Boolean)
    }

    list.push({
      order_no: orderNo,
      part_name: partName,
      drawing_no: idxDrawing >= 0 ? String(row[idxDrawing] || '').trim() : '',
      total_qty: qty,
      unit: idxUnit >= 0 ? String(row[idxUnit] || '').trim() : '',
      process_requirement: idxProcess >= 0 ? String(row[idxProcess] || '').trim() : '',
      processes: processes,
      process_text: processes.join('、'),
      due_date: idxDue >= 0 ? String(row[idxDue] || '').trim() : '',
      remark: idxRemark >= 0 ? String(row[idxRemark] || '').trim() : '',
      customer_code: idxCustCode >= 0 ? String(row[idxCustCode] || '').trim() : '',
      customer_order_no: customerOrderNo,
      source: 'excel_import'
    })
  }

  return { list: list, errors: errors, customerOrderNo: customerOrderNo }
}

// 批量写入订单
async function importOrders(orders) {
  if (!Array.isArray(orders) || orders.length === 0) throw new Error('没有可导入的数据')
  if (orders.length > 500) throw new Error('单次最多导入 500 条')

  const success = []
  const failures = []
  let needProcessesCount = 0
  for (const o of orders) {
    try {
      // 查重
      const dup = await db.collection('orders').where({ order_no: o.order_no }).get()
      if (dup.data.length > 0) {
        failures.push({ order_no: o.order_no, reason: '生产单号已存在' })
        continue
      }
      const processes = Array.isArray(o.processes) ? o.processes : []
      if (processes.length === 0) needProcessesCount++
      await db.collection('orders').add({
        data: {
          order_no: o.order_no,
          part_name: o.part_name,
          drawing_no: o.drawing_no || '',
          total_qty: o.total_qty,
          unit: o.unit || '',
          process_requirement: o.process_requirement || '',
          processes: processes,
          due_date: o.due_date || '',
          remark: o.remark || '',
          customer_code: o.customer_code || '',
          customer_order_no: o.customer_order_no || '',
          status: 'active',
          created_at: db.serverDate()
        }
      })
      success.push(o.order_no)
    } catch (e) {
      failures.push({ order_no: o.order_no, reason: e.message })
    }
  }
  return { successCount: success.length, failCount: failures.length, failures: failures, needProcessesCount: needProcessesCount }
}
