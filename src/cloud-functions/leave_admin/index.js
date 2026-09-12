const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// ---- 公共层（母本在 src/shared/，由 tools/sync-shared.js 分发到 ./_shared/）----
const { canModule } = require('./_shared/auth')
const { sendSubscribe, TEMPLATE_RESULT_NOTICE, KEY_RESULT } = require('./_shared/notify')
const { nowTime } = require('./_shared/time')
const { cut } = require('./_shared/text')

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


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
