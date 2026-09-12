const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// ---- 公共层（母本在 src/shared/，由 tools/sync-shared.js 分发到 ./_shared/）----
const { getModuleAdmins } = require('./_shared/auth')
const { sendSubscribe, TEMPLATE_ADMIN_NOTICE, KEY_ADMIN } = require('./_shared/notify')
const { nowTime } = require('./_shared/time')
const { cut } = require('./_shared/text')

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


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
