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

// 订阅消息模板与 key（与 worker_submission 保持一致）
const TEMPLATE_RESULT_NOTICE = 'S8S96Qt5poPN1LYdyqIrkr4b9aeLML4BkmDaA_kA36I'
const KEY_RESULT = { thing: 'thing1', content: 'thing2', teacher: 'name3', time: 'time4', status: 'phrase13' }
const MINI_STATE = 'formal'

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 与 qr_code / worker_submission / order_admin 的写法保持一致。
exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '操作失败' }
  }
}

async function handle(event) {
  const { action, claimId, rejectReason, status } = event
  const { OPENID } = cloud.getWXContext()

  // 校验管理员身份
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!canModule(user, 'tools')) {
    throw new Error('无刀具管理权限')
  }

  // 列表：待审批（默认）或 待归还的借用记录
  if (action === 'list') {
    let where
    if (status === 'return') {
      where = { status: 'approved', type: 'borrow', returnStatus: db.command.in(['out', 'return_requested']) }
    } else if (status === 'history') {
      where = { status: db.command.in(['approved', 'rejected']) }
    } else {
      where = { status: 'pending' }
    }
    const res = await db.collection('tool_claims')
      .where(where)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get()
    return { success: true, list: res.data }
  }

  // 审批通过 + 扣库存（幂等：已通过直接返回，不重复扣库存）
  if (action === 'approve') {
    const claimRes = await db.collection('tool_claims').doc(claimId).get()
    const claim = claimRes.data
    if (!claim) throw new Error('申领记录不存在')
    if (claim.status === 'approved') return { success: true, already: true }
    if (claim.status === 'rejected') throw new Error('该申领已拒绝，无法通过')
    // 白名单：只有 pending 可被审批，防止异常状态记录被误审批
    if (claim.status !== 'pending') throw new Error('该申领当前状态异常，无法审批')

    // 库存校验与扣减合并成**一次条件更新（CAS）**，不能拆成「先读判断、再扣减」：
    // 两个管理员同时审批两条**不同**申请时，会双双通过库存检查，把库存扣成负数（P0-1）。
    // 条件同时约束「刀具在用」与「库存足够」，两者任一不满足则匹配不到文档，updated = 0。
    const deduct = await db.collection('tools').where({
      _id: claim.toolId,
      status: 'active',
      stock: db.command.gte(claim.quantity)
    }).update({
      data: { stock: db.command.inc(-claim.quantity) }
    })
    // 只在**明确知道**没有文档被更新（updated === 0）时才判定失败。
    // 不做 `!deduct.stats` 这种防御——万一返回值结构与预期不同，会把所有审批都误判为失败，
    // 那比偶发的并发问题更糟。结构异常时退化为旧行为（无保护但不破坏功能）。
    const deducted = (deduct && deduct.stats && typeof deduct.stats.updated === 'number') ? deduct.stats.updated : null
    if (deducted === 0) {
      // 再读一次区分原因，避免把「库存不足」和「刀具已停用」混成一句话
      const toolRes = await db.collection('tools').doc(claim.toolId).get()
      const tool = toolRes.data
      if (!tool) throw new Error('刀具不存在')
      if (tool.status !== 'active') throw new Error('刀具已停用')
      throw new Error('库存不足，无法通过（当前 ' + (tool.stock || 0) + '，需 ' + claim.quantity + '，可能刚被其他管理员领走，请刷新后重试）')
    }
    // 更新状态（借用记录标记已借出）
    const updateData = { status: 'approved', approvedAt: db.serverDate(), approver: user.name || user.nickName || '管理员' }
    if (claim.type === 'borrow') {
      updateData.returnStatus = 'out'
    }
    await db.collection('tool_claims').doc(claimId).update({ data: updateData })

    // 通知员工审批结果（订阅消息：静默降级）
    try {
      await sendSubscribe(claim._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('刀具申领审批', 20) },
        [KEY_RESULT.content]: { value: cut('已通过：' + claim.toolName + ' x' + claim.quantity, 20) },
        [KEY_RESULT.teacher]: { value: cut((user.name || user.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已通过' }
      }, 'pages/tools/my-claims/my-claims')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  // 确认归还：回补库存（幂等：已归还直接返回，不重复回补）
  if (action === 'confirmReturn') {
    const claimRes = await db.collection('tool_claims').doc(claimId).get()
    const claim = claimRes.data
    if (!claim) throw new Error('借用记录不存在')
    if (claim.type !== 'borrow') throw new Error('该记录不是借用记录')
    if (claim.returnStatus === 'returned') return { success: true, already: true }
    if (claim.status !== 'approved' || (claim.returnStatus !== 'out' && claim.returnStatus !== 'return_requested')) {
      throw new Error('该记录不处于借出状态')
    }

    // 用条件更新**抢占**归还状态：只有仍处于 out / return_requested 才能改成 returned。
    // 不能「先读判断、再改」——两次点击会同时通过上面的幂等检查，造成**库存双倍回补**（P0-1）。
    // 顺序上先抢占再回补：宁可少回补（库存偏低，盘点可纠正），也不要多回补（库存虚高会直接导致超发）。
    const takeReturn = await db.collection('tool_claims').where({
      _id: claimId,
      status: 'approved',
      returnStatus: db.command.in(['out', 'return_requested'])
    }).update({
      data: { returnStatus: 'returned', returnedAt: db.serverDate(), returnedBy: user.name || user.nickName || '管理员' }
    })
    const taken = (takeReturn && takeReturn.stats && typeof takeReturn.stats.updated === 'number') ? takeReturn.stats.updated : null
    if (taken === 0) {
      // 已被别人处理（正常幂等）或状态已变
      const again = await db.collection('tool_claims').doc(claimId).get()
      const rc = again.data
      if (rc && rc.returnStatus === 'returned') return { success: true, already: true }
      throw new Error('该记录不处于借出状态')
    }
    // 回补库存（只有抢占成功的这一次会执行）
    await db.collection('tools').doc(claim.toolId).update({
      data: { stock: db.command.inc(claim.quantity) }
    })
    return { success: true }
  }

  // 拒绝申领（幂等：已拒绝直接返回）
  if (action === 'reject') {
    const claimRes = await db.collection('tool_claims').doc(claimId).get()
    const claim = claimRes.data
    if (!claim) throw new Error('申领记录不存在')
    if (claim.status === 'rejected') return { success: true, already: true }
    if (claim.status === 'approved') throw new Error('该申领已通过，无法拒绝')
    // 白名单：只有 pending 可被拒绝，防止异常状态记录被误处理
    if (claim.status !== 'pending') throw new Error('该申领当前状态异常，无法拒绝')

    await db.collection('tool_claims').doc(claimId).update({
      data: {
        status: 'rejected',
        rejectReason: rejectReason || '',
        rejectedAt: db.serverDate(),
        approver: user.name || user.nickName || '管理员'
      }
    })

    // 通知员工审批结果（订阅消息：静默降级）
    try {
      await sendSubscribe(claim._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('刀具申领审批', 20) },
        [KEY_RESULT.content]: { value: cut('已拒绝：' + (rejectReason || claim.toolName), 20) },
        [KEY_RESULT.teacher]: { value: cut((user.name || user.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已拒绝' }
      }, 'pages/tools/my-claims/my-claims')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  // 刀具增/改（服务端写库，绕开前端权限限制）
  if (action === 'saveTool') {
    const t = event.tool || {}
    const code = String(t.code || '').trim()
    const name = String(t.name || '').trim()
    if (!code) throw new Error('请输入刀具编号')
    if (!name) throw new Error('请输入刀具名称')
    const claimTypes = Array.isArray(t.claim_types) ? t.claim_types : []
    if (claimTypes.length === 0) throw new Error('请至少选择一种领用方式')
    const stockNum = parseInt(t.stock, 10)
    const safeStockNum = parseInt(t.safe_stock, 10)
    if (isNaN(stockNum) || stockNum < 0) throw new Error('库存数量无效')
    if (isNaN(safeStockNum) || safeStockNum < 0) throw new Error('安全库存无效')

    const data = {
      code: code,
      name: name,
      spec: String(t.spec || ''),
      stock: stockNum,
      safe_stock: safeStockNum,
      unit: String(t.unit || '把'),
      location: String(t.location || ''),
      status: 'active',
      claim_types: claimTypes
    }

    if (event.toolId) {
      await db.collection('tools').doc(event.toolId).update({ data })
      return { success: true, id: event.toolId }
    }
    const addRes = await db.collection('tools').add({ data })
    return { success: true, id: addRes._id }
  }

  // 删除刀具（停用）
  if (action === 'deleteTool') {
    if (!event.toolId) throw new Error('缺少刀具 ID')
    await db.collection('tools').doc(event.toolId).update({ data: { status: 'disabled' } })
    return { success: true }
  }

  // 库存调整（盘点）
  if (action === 'adjustStock') {
    if (!event.toolId) throw new Error('缺少刀具 ID')
    const qty = parseInt(event.qty, 10)
    if (isNaN(qty) || qty === 0) throw new Error('调整数量无效')
    await db.collection('tools').doc(event.toolId).update({ data: { stock: db.command.inc(qty) } })
    return { success: true }
  }

  throw new Error('未知操作')
}

function pad2(n) { return String(n).padStart(2, '0') }

function nowTime() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}

function cut(v, n) { return String(v || '').slice(0, n) }

// 发送订阅消息：未授权/额度用完/格式问题都静默降级，不影响业务；formal 失败自动降级 trial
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
