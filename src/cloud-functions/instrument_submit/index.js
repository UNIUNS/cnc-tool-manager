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
  const { instrumentId, instrumentCode, instrumentName, instrumentSpec, userName, purpose, expectedReturn } = event
  const action = event.action || 'create'

  // 账号停用拦截（离职员工不能再借用/归还）
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (user && user.status === 'disabled') throw new Error('账号已停用，请联系管理员')

  // 员工申请归还：校验本人记录 + 通知管理员确认（幂等）
  if (action === 'requestReturn') {
    const { recordId } = event
    if (!recordId) throw new Error('缺少记录ID')
    const recRes = await db.collection('instrument_records').doc(recordId).get()
    const rec = recRes.data
    if (!rec) throw new Error('借用记录不存在')
    if (rec._openid !== OPENID) throw new Error('只能归还自己的借用记录')
    if (rec.returnStatus === 'return_requested') return { success: true, already: true }
    if (rec.status !== 'approved' || rec.returnStatus !== 'out') throw new Error('该记录不处于借出状态')

    await db.collection('instrument_records').doc(recordId).update({
      data: { returnStatus: 'return_requested', returnRequestedAt: db.serverDate() }
    })

    // 提醒管理员有归还申请待确认（订阅消息：静默降级）
    try {
      const adminRes = await getModuleAdmins('instruments')
      for (const a of adminRes) {
        await sendSubscribe(a.openid, TEMPLATE_ADMIN_NOTICE, {
          [KEY_ADMIN.name]: { value: cut(rec.userName || '员工', 10) },
          [KEY_ADMIN.thing]: { value: cut('仪器归还待确认：' + rec.instrumentName, 20) },
          [KEY_ADMIN.time]: { value: nowTime() },
          [KEY_ADMIN.status]: { value: '待确认' },
          [KEY_ADMIN.remark]: { value: cut('借用人已申请归还', 20) }
        }, 'pages/instruments/approve/approve')
      }
    } catch (e) {
      console.warn('提醒管理员订阅消息失败', e.message || e)
    }
    return { success: true }
  }

  if (!instrumentId) throw new Error('缺少仪器')
  if (!instrumentName) throw new Error('仪器信息缺失')
  const name = String(userName || '').trim()
  if (!name) throw new Error('借用人不能为空')
  if (!purpose || !String(purpose).trim()) throw new Error('请填写借用用途')

  // 仪器必须存在且在库
  const instRes = await db.collection('instruments').doc(instrumentId).get()
  const inst = instRes.data
  if (!inst) throw new Error('仪器不存在')
  if (inst.status !== 'in') throw new Error('该仪器当前不可借出')

  const res = await db.collection('instrument_records').add({
    data: {
      _openid: OPENID,
      instrumentId: instrumentId,
      instrumentCode: instrumentCode || '',
      instrumentName: instrumentName,
      instrumentSpec: instrumentSpec || '',
      userName: name,
      purpose: String(purpose).trim(),
      expectedReturn: expectedReturn || '',
      status: 'pending',
      returnStatus: '',
      createdAt: db.serverDate()
    }
  })

  // 提醒管理员有新借用待审批（订阅消息：静默降级）
  try {
    const adminRes = await getModuleAdmins('instruments')
    for (const a of adminRes) {
      await sendSubscribe(a.openid, TEMPLATE_ADMIN_NOTICE, {
        [KEY_ADMIN.name]: { value: cut(name, 10) },
        [KEY_ADMIN.thing]: { value: cut('仪器借用待审批：' + instrumentName, 20) },
        [KEY_ADMIN.time]: { value: nowTime() },
        [KEY_ADMIN.status]: { value: '待审核' },
        [KEY_ADMIN.remark]: { value: cut('用途：' + purpose, 20) }
      }, 'pages/instruments/approve/approve')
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
