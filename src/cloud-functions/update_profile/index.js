const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


async function handle(event) {
  const { OPENID } = cloud.getWXContext()
  const name = (event.name || '').trim()
  const employeeNo = (event.employeeNo || '').trim()
  if (!name) throw new Error('姓名不能为空')
  if (!employeeNo) throw new Error('工号不能为空')

  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  if (userRes.data.length > 0 && userRes.data[0].status === 'disabled') throw new Error('账号已停用，请联系管理员')
  if (userRes.data.length === 0) {
    // 兜底创建：同样按“是否已有管理员”决定角色
    const adminCount = await db.collection('users').where({ role: _.in(['admin', 'super_admin']) }).count()
    await db.collection('users').add({
      data: {
        openid: OPENID,
        role: adminCount.total > 0 ? 'worker' : 'super_admin',
        name: name,
        employee_no: employeeNo,
        avatar: event.avatar || '',
        createdAt: db.serverDate()
      }
    })
  } else {
    // 只更新资料字段，不改 role（角色晋升必须走 admin_promote）
    await db.collection('users').doc(userRes.data[0]._id).update({
      data: {
        name: name,
        employee_no: employeeNo,
        avatar: event.avatar || ''
      }
    })
  }
  return { success: true }
}
