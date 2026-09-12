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
  const { action, recordId, rejectReason, status } = event
  const { OPENID } = cloud.getWXContext()

  // 校验管理员身份
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!canModule(user, 'instruments')) {
    throw new Error('无仪器管理权限')
  }

  // 列表：pending=待审批借用 / return=待确认归还 / all=全部记录
  if (action === 'list') {
    let where
    if (status === 'return') {
      where = { status: 'approved', returnStatus: db.command.in(['out', 'return_requested']) }
    } else if (status === 'all') {
      where = {}
    } else {
      where = { status: 'pending' }
    }
    const res = await db.collection('instrument_records')
      .where(where)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get()
    return { success: true, list: res.data }
  }

  // 审批通过：标记仪器已借出（幂等：已通过直接返回，不重复改仪器）
  if (action === 'approve') {
    const recRes = await db.collection('instrument_records').doc(recordId).get()
    const rec = recRes.data
    if (!rec) throw new Error('借用记录不存在')
    if (rec.status === 'approved') return { success: true, already: true }
    if (rec.status === 'rejected') throw new Error('该申请已拒绝，无法通过')
    // 白名单：只有 pending 可被审批，防止异常状态记录被误审批
    if (rec.status !== 'pending') throw new Error('该申请当前状态异常，无法审批')

    // 仪器占用合并成**一次条件更新（CAS）**：只有当前为「在库」才能改成「借出」。
    // 不能「先读判断、再改」——两个管理员同时审批两条**不同**申请会双双通过，
    // 造成**同一台仪器被重复借出**（P0-1）。
    const take = await db.collection('instruments').where({
      _id: rec.instrumentId,
      status: 'in'
    }).update({
      data: { status: 'out' }
    })
    // 只在明确知道没有文档被更新（updated === 0）时才判定失败；
    // 返回值结构异常时退化为旧行为（无保护但不破坏功能）。
    const taken = (take && take.stats && typeof take.stats.updated === 'number') ? take.stats.updated : null
    if (taken === 0) {
      const instRes = await db.collection('instruments').doc(rec.instrumentId).get()
      const inst = instRes.data
      if (!inst) throw new Error('仪器不存在')
      throw new Error('该仪器当前不可借出（可能刚被其他管理员借出，请刷新后重试）')
    }
    await db.collection('instrument_records').doc(recordId).update({
      data: {
        status: 'approved',
        returnStatus: 'out',
        borrowDate: db.serverDate(),
        approvedAt: db.serverDate(),
        approver: user.name || user.nickName || '管理员'
      }
    })

    // 通知员工审批结果（订阅消息：静默降级）
    try {
      await sendSubscribe(rec._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('仪器借用审批', 20) },
        [KEY_RESULT.content]: { value: cut('已通过：' + rec.instrumentName, 20) },
        [KEY_RESULT.teacher]: { value: cut((user.name || user.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已通过' }
      }, 'pages/instruments/my-records/my-records')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  // 拒绝借用申请（幂等：已拒绝直接返回）
  if (action === 'reject') {
    const recRes = await db.collection('instrument_records').doc(recordId).get()
    const rec = recRes.data
    if (!rec) throw new Error('借用记录不存在')
    if (rec.status === 'rejected') return { success: true, already: true }
    if (rec.status === 'approved') throw new Error('该申请已通过，无法拒绝')
    // 白名单：只有 pending 可被拒绝，防止异常状态记录被误处理
    if (rec.status !== 'pending') throw new Error('该申请当前状态异常，无法拒绝')

    await db.collection('instrument_records').doc(recordId).update({
      data: {
        status: 'rejected',
        rejectReason: rejectReason || '',
        rejectedAt: db.serverDate(),
        approver: user.name || user.nickName || '管理员'
      }
    })

    // 通知员工审批结果（订阅消息：静默降级）
    try {
      await sendSubscribe(rec._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('仪器借用审批', 20) },
        [KEY_RESULT.content]: { value: cut('已拒绝：' + (rejectReason || rec.instrumentName), 20) },
        [KEY_RESULT.teacher]: { value: cut((user.name || user.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已拒绝' }
      }, 'pages/instruments/my-records/my-records')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  // 确认归还：仪器回库（幂等：已归还直接返回）
  if (action === 'confirmReturn') {
    const recRes = await db.collection('instrument_records').doc(recordId).get()
    const rec = recRes.data
    if (!rec) throw new Error('借用记录不存在')
    if (rec.returnStatus === 'returned') return { success: true, already: true }
    if (rec.status !== 'approved' || (rec.returnStatus !== 'out' && rec.returnStatus !== 'return_requested')) {
      throw new Error('该记录不处于待归还状态')
    }

    // 用条件更新**抢占**归还状态：只有仍处于 out / return_requested 才能改成 returned。
    // 不能「先读判断、再改」——两次点击会同时通过上面的幂等检查，造成同一台仪器被重复回库（P0-1）。
    const takeReturn = await db.collection('instrument_records').where({
      _id: recordId,
      status: 'approved',
      returnStatus: db.command.in(['out', 'return_requested'])
    }).update({
      data: {
        returnStatus: 'returned',
        returnDate: db.serverDate(),
        returnedAt: db.serverDate(),
        returnedBy: user.name || user.nickName || '管理员'
      }
    })
    const takenReturn = (takeReturn && takeReturn.stats && typeof takeReturn.stats.updated === 'number') ? takeReturn.stats.updated : null
    if (takenReturn === 0) {
      // 已被别人处理（正常幂等）或状态已变
      const again = await db.collection('instrument_records').doc(recordId).get()
      const rc = again.data
      if (rc && rc.returnStatus === 'returned') return { success: true, already: true }
      throw new Error('该记录不处于待归还状态')
    }

    const instRes = await db.collection('instruments').doc(rec.instrumentId).get()
    const inst = instRes.data
    if (!inst) throw new Error('仪器不存在')

    await db.collection('instruments').doc(rec.instrumentId).update({
      data: { status: 'in' }
    })

    // 通知员工归还已确认（订阅消息：静默降级）
    try {
      await sendSubscribe(rec._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('仪器归还确认', 20) },
        [KEY_RESULT.content]: { value: cut('已归还：' + rec.instrumentName, 20) },
        [KEY_RESULT.teacher]: { value: cut((user.name || user.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已归还' }
      }, 'pages/instruments/my-records/my-records')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  // 仪器新增/修改（服务端写库，绕开前端权限限制）
  if (action === 'saveInstrument') {
    const t = event.instrument || {}
    const code = String(t.code || '').trim()
    const name = String(t.name || '').trim()
    if (!code) throw new Error('请输入仪器编号')
    if (!name) throw new Error('请输入仪器名称')
    const status = ['in', 'calibrating', 'scrap'].indexOf(t.status) > -1 ? t.status : 'in'

    const data = {
      code: code,
      name: name,
      spec: String(t.spec || ''),
      status: status,
      updated_at: db.serverDate()
    }

    if (event.instrumentId) {
      await db.collection('instruments').doc(event.instrumentId).update({ data })
      return { success: true, id: event.instrumentId }
    }
    const addRes = await db.collection('instruments').add({
      data: Object.assign({ created_at: db.serverDate() }, data)
    })
    return { success: true, id: addRes._id }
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
