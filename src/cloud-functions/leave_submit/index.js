const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// ---- 公共层（母本在 src/shared/，由 tools/sync-shared.js 分发到 ./_shared/）----
const { getModuleAdmins } = require('./_shared/auth')
const { sendSubscribe, TEMPLATE_ADMIN_NOTICE, KEY_ADMIN } = require('./_shared/notify')
const { nowTime } = require('./_shared/time')
const { cut } = require('./_shared/text')

// 请假类型白名单：取自厂别配置（前端选项用同一份，两边不会出现分歧）
const LEAVE_TYPES = require('./_shared/config').leaveTypes

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


async function handle(event) {
  const { OPENID } = cloud.getWXContext()
  const action = event.action || 'create'

  // 我的请假列表
  if (action === 'listMine') {
    const where = { _openid: OPENID }
    if (event.status) where.status = event.status
    const res = await db.collection('leaves').where(where).orderBy('created_at', 'desc').limit(100).get()
    return { success: true, list: res.data }
  }

  // 撤回本人待审批申请
  if (action === 'cancel') {
    const { leaveId } = event
    if (!leaveId) throw new Error('缺少记录ID')
    const res = await db.collection('leaves').doc(leaveId).get()
    const rec = res.data
    if (!rec) throw new Error('记录不存在')
    if (rec._openid !== OPENID) throw new Error('只能撤回自己的申请')
    if (rec.status !== 'pending') throw new Error('仅待审批记录可撤回')
    await db.collection('leaves').doc(leaveId).remove()
    return { success: true }
  }

  // 提交请假（默认 action）
  const { leaveType, startDate, endDate, reason } = event

  if (!leaveType || LEAVE_TYPES.indexOf(leaveType) === -1) throw new Error('请假类型无效')
  if (!startDate) throw new Error('请选择开始日期')
  if (!endDate) throw new Error('请选择结束日期')
  if (endDate < startDate) throw new Error('结束日期不能早于开始日期')

  // 用户信息以服务端为准
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (user && user.status === 'disabled') throw new Error('账号已停用，请联系管理员')
  const name = (user && (user.name || user.nickName)) || '员工'

  const res = await db.collection('leaves').add({
    data: {
      _openid: OPENID,
      worker_id: OPENID,
      worker_name: name,
      leave_type: leaveType,
      start_date: startDate,
      end_date: endDate,
      reason: (reason || '').trim(),
      status: 'pending',
      created_at: db.serverDate()
    }
  })

  // 提醒管理员有新请假待审批（订阅消息：静默降级）
  try {
    const adminRes = await getModuleAdmins('leaves')
    for (const a of adminRes) {
      if (a.openid === OPENID) continue
      await sendSubscribe(a.openid, TEMPLATE_ADMIN_NOTICE, {
        [KEY_ADMIN.name]: { value: cut(name, 10) },
        [KEY_ADMIN.thing]: { value: cut('请假待审批：' + leaveType, 20) },
        [KEY_ADMIN.time]: { value: nowTime() },
        [KEY_ADMIN.status]: { value: '待审核' },
        [KEY_ADMIN.remark]: { value: cut(startDate + ' ~ ' + endDate, 20) }
      }, 'pages/leaves/leaves')
    }
  } catch (e) {
    console.warn('提醒管理员订阅消息失败', e.message || e)
  }
  return { success: true, id: res._id }
}
