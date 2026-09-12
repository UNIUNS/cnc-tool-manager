const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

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
  const { action, leaveId, rejectReason, status } = event
  const { OPENID } = cloud.getWXContext()

  // 校验管理员身份
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!canModule(user, 'leaves')) {
    throw new Error('无请假管理权限')
  }

  // 列表：待审批（默认）或 历史记录（已批准/已拒绝）
  if (action === 'list') {
    let where
    if (status === 'history') {
      where = db.command.or([{ status: 'approved' }, { status: 'rejected' }])
    } else {
      where = { status: 'pending', _openid: _.ne(OPENID) }
    }
    const res = await db.collection('leaves')
      .where(where)
      .orderBy('created_at', 'desc')
      .limit(100)
      .get()
    return { success: true, list: res.data }
  }

  // 批准（幂等：已批准则直接返回，已拒绝则报错）
  if (action === 'approve') {
    const recRes = await db.collection('leaves').doc(leaveId).get()
    const rec = recRes.data
    if (!rec) throw new Error('请假记录不存在')
    if (rec._openid === OPENID) throw new Error('不能审批自己的请假申请')
    if (rec.status === 'approved') return { success: true, already: true }
    if (rec.status === 'rejected') throw new Error('该申请已拒绝，无法批准')
    // 白名单：只有 pending 可被批准，防止异常状态记录被误批准
    if (rec.status !== 'pending') throw new Error('该申请当前状态异常，无法批准')

    await db.collection('leaves').doc(leaveId).update({
      data: {
        status: 'approved',
        approved_at: db.serverDate(),
        approver: user.name || user.nickName || '管理员'
      }
    })

    // 通知员工审批结果（订阅消息：静默降级）
    try {
      await sendSubscribe(rec._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('请假审批', 20) },
        [KEY_RESULT.content]: { value: cut('已通过：' + rec.leave_type + ' ' + rec.start_date + '~' + rec.end_date, 20) },
        [KEY_RESULT.teacher]: { value: cut((user.name || user.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已通过' }
      }, 'pages/leaves/leaves')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  // 拒绝（幂等：已拒绝则直接返回，已批准则报错）
  if (action === 'reject') {
    const recRes = await db.collection('leaves').doc(leaveId).get()
    const rec = recRes.data
    if (!rec) throw new Error('请假记录不存在')
    if (rec._openid === OPENID) throw new Error('不能审批自己的请假申请')
    if (rec.status === 'rejected') return { success: true, already: true }
    if (rec.status === 'approved') throw new Error('该申请已批准，无法拒绝')
    // 白名单：只有 pending 可被拒绝，防止异常状态记录被误处理
    if (rec.status !== 'pending') throw new Error('该申请当前状态异常，无法拒绝')

    await db.collection('leaves').doc(leaveId).update({
      data: {
        status: 'rejected',
        reject_reason: rejectReason || '',
        rejected_at: db.serverDate(),
        approver: user.name || user.nickName || '管理员'
      }
    })

    // 通知员工审批结果（订阅消息：静默降级）
    try {
      await sendSubscribe(rec._openid, TEMPLATE_RESULT_NOTICE, {
        [KEY_RESULT.thing]: { value: cut('请假审批', 20) },
        [KEY_RESULT.content]: { value: cut('已拒绝：' + (rejectReason || rec.leave_type), 20) },
        [KEY_RESULT.teacher]: { value: cut((user.name || user.nickName) || '管理员', 10) },
        [KEY_RESULT.time]: { value: nowTime() },
        [KEY_RESULT.status]: { value: '已拒绝' }
      }, 'pages/leaves/leaves')
    } catch (e) {
      console.warn('通知员工订阅消息失败', e.message || e)
    }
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
