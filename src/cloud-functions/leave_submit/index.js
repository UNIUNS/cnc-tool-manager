const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 通知精准化：只通知有该模块权限的普通管理员；老数据（无 modules 字段）视为全模块；模块无人负责时兜底通知超管
async function getModuleAdmins(mod) {
  const res = await db.collection('users').where(_.or([
    { role: 'admin', ['modules.' + mod]: true },
    { role: 'admin', modules: _.exists(false) }
  ])).limit(100).get()
  let admins = res.data
  if (admins.length === 0) {
    const supers = await db.collection('users').where({ role: 'super_admin' }).limit(20).get()
    admins = supers.data
  }
  return admins
}

const LEAVE_TYPES = ['事假', '病假', '年假', '调休', '其他']

// 订阅消息模板与 key（与 worker_submission 保持一致）
const TEMPLATE_ADMIN_NOTICE = 'xwURcVuaITAHPbsvS9ctOqfwmycXpDVkehEElvOp-Uc'
const KEY_ADMIN = { name: 'name1', thing: 'thing2', time: 'time15', status: 'phrase17', remark: 'thing5' }
const MINI_STATE = 'formal'

exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '操作失败' }
  }
}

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
