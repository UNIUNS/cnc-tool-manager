// 云函数：登录
const cloud = require('wx-server-sdk')
cloud.init()
const db = cloud.database()
const _ = db.command

// 管理员可分配的模块（普通管理员按 modules 字段控制；超管全开）
const ALL_MODULES = { orders: true, tools: true, instruments: true, leaves: true }

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


async function handle(event) {
  const { OPENID } = cloud.getWXContext()

  // 查询或创建用户
  const user = await db.collection('users').where({ openid: OPENID }).get()
  let isNew = false
  let info = { name: '', employee_no: '', avatar: '', role: 'worker', status: 'active', modules: null, work: false }
  if (user.data.length === 0) {
    // 首个管理员引导：库里还没有任何管理员时，首位登录者自动成为超级管理员（老板）
    const adminCount = await db.collection('users').where({ role: _.in(['admin', 'super_admin']) }).count()
    const role = adminCount.total > 0 ? 'worker' : 'super_admin'
    const newModules = role === 'super_admin' ? Object.assign({}, ALL_MODULES) : null
    await db.collection('users').add({
      data: { openid: OPENID, role: role, modules: newModules, work: false, status: 'active', createdAt: db.serverDate() }
    })
    isNew = true
    info.role = role
    info.modules = newModules
  } else {
    // 老管理员懒迁移：补全模块权限；库里没有超管时，最早注册的管理员自动成为超管（老板）
    const u = user.data[0]
    let role = u.role || 'worker'
    let modules = u.modules
    let changed = false
    if (role === 'admin' || role === 'super_admin') {
      if (!modules) {
        modules = Object.assign({}, ALL_MODULES)
        changed = true
      }
      if (role === 'admin') {
        const superCount = await db.collection('users').where({ role: 'super_admin' }).count()
        if (superCount.total === 0) {
          const earliestRes = await db.collection('users').where({ role: 'admin' }).orderBy('createdAt', 'asc').limit(1).get()
          if (earliestRes.data[0] && earliestRes.data[0].openid === OPENID) {
            role = 'super_admin'
            changed = true
          }
        }
      }
      if (changed) {
        // 懒迁移写库失败不阻断登录：modules 已在内存补全，本次返回完整即可；
        // 失败通常是数据库权限/字段类型问题，抛错会让用户卡在登录页（-502001）。
        try {
          await db.collection('users').doc(u._id).update({ data: { role: role, modules: modules } })
        } catch (e) {
          console.warn('懒迁移写库失败（不阻断登录）', u._id, e && e.message)
        }
      }
    }
    info = {
      name: u.name || '',
      employee_no: u.employee_no || '',
      avatar: u.avatar || '',
      role: role,
      status: u.status || 'active',
      modules: modules,
      work: !!u.work
    }
  }
  const disabled = info.status === 'disabled'

  // 自己上传的头像（cloud:// fileID）在服务端转临时链接后再返回，前端直接可显示（cloud:// 不能当 image src）
  if (info.avatar && info.avatar.indexOf('cloud://') === 0) {
    try {
      const t = await cloud.getTempFileURL({ fileList: [info.avatar] })
      const f = (t.fileList || [])[0]
      if (f && f.status === 0 && f.tempFileURL) info.avatar = f.tempFileURL
      else console.warn('头像转临时链接失败', info.avatar, (f && f.errMsg) || '')
    } catch (e) {
      console.warn('getTempFileURL 失败', e.message || e)
    }
  }

  return {
    success: true,
    openid: OPENID,
    isNew: isNew,
    name: info.name,
    employee_no: info.employee_no,
    avatar: info.avatar,
    role: info.role,
    status: info.status,
    disabled: disabled,
    modules: info.modules,
    work: !!info.work,
    isAdmin: info.role !== 'worker',
    isSuperAdmin: info.role === 'super_admin',
    isFirstAdmin: isNew && info.role === 'super_admin'
  }
}
