// 云函数：管理员 - 员工管理（列表 / 晋升 / 降级 / 模块权限分配），仅超级管理员可调用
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

  // 校验调用者是超级管理员
  const callerRes = await db.collection('users').where({ openid: OPENID }).get()
  const caller = callerRes.data[0]
  if (!caller || caller.role !== 'super_admin') throw new Error('仅超级管理员可操作')

  const action = event.action

  // 列出全部员工
  if (action === 'list') {
    const all = await db.collection('users').limit(1000).get()
    return { success: true, users: await resolveAvatars(all.data.map(toSafeUser)) }
  }

  // 停用/启用员工账号（离职人员不能提交任何记录）
  if (action === 'setStatus') {
    const status = String(event.status || '')
    if (status !== 'active' && status !== 'disabled') throw new Error('状态无效')
    const keyword = String(event.keyword || '').trim()
    if (!keyword) throw new Error('缺少工号或 openid')
    const target = await findUser(keyword)
    if (!target) throw new Error('未找到该员工')
    if (target.openid === OPENID) throw new Error('不能停用自己的账号')
    if (target.role !== 'worker') throw new Error('管理员不能直接停用，请先取消管理员身份')
    if ((target.status || 'active') === status) {
      return { success: true, updated: false, user: toSafeUser(target), message: status === 'disabled' ? '该员工已停用' : '该员工已启用' }
    }
    await db.collection('users').doc(target._id).update({
      data: { status: status, statusBy: OPENID, statusAt: db.serverDate() }
    })
    const after = await db.collection('users').doc(target._id).get()
    return { success: true, updated: true, user: toSafeUser(after.data) }
  }

  // 设置普通管理员的模块权限（仅超管，入口已校验）
  if (action === 'setModules') {
    const keyword = String(event.keyword || '').trim()
    if (!keyword) throw new Error('缺少工号或 openid')
    const target = await findUser(keyword)
    if (!target) throw new Error('未找到该员工')
    if (target.role !== 'admin') throw new Error('只能给普通管理员设置模块权限')
    const raw = event.modules
    if (!raw || typeof raw !== 'object') throw new Error('权限参数无效')
    const clean = {}
    for (const k of ['orders', 'tools', 'instruments', 'leaves']) clean[k] = !!raw[k]
    await db.collection('users').doc(target._id).update({
      data: { modules: clean, modulesBy: OPENID, modulesAt: db.serverDate() }
    })
    const after = await db.collection('users').doc(target._id).get()
    return { success: true, updated: true, user: toSafeUser(after.data) }
  }

  // 设置普通管理员的「生产操作」标记（班组长：既是管理员又能像员工一样提交记录/申领）
  if (action === 'setWork') {
    const keyword = String(event.keyword || '').trim()
    if (!keyword) throw new Error('缺少工号或 openid')
    const target = await findUser(keyword)
    if (!target) throw new Error('未找到该员工')
    if (target.role !== 'admin') throw new Error('仅管理员可设置生产操作标记')
    const work = !!event.work
    await db.collection('users').doc(target._id).update({
      data: { work: work, workBy: OPENID, workAt: db.serverDate() }
    })
    const after = await db.collection('users').doc(target._id).get()
    return { success: true, updated: true, user: toSafeUser(after.data) }
  }

  if (action !== 'promote' && action !== 'demote') throw new Error('无效操作')

  const keyword = String(event.keyword || '').trim()
  if (!keyword) throw new Error('缺少工号或 openid')

  // 按 openid 或工号查找目标用户
  const target = await findUser(keyword)
  if (!target) throw new Error('未找到该员工')
  if (target.openid === OPENID) throw new Error('不能对自己的角色进行操作')

  if (action === 'promote') {
    if (target.role !== 'worker') {
      return { success: true, updated: false, user: toSafeUser(target), message: '该员工已是管理员' }
    }
    // 晋升时一次性写全管理员所需字段：角色 + 模块权限（全开）+ 生产操作标记。
    // 避免只写 role 而留 modules 为空，导致该用户下次登录触发 login 懒迁移去改自己文档而报 -502001。
    await db.collection('users').doc(target._id).update({
      data: {
        role: 'admin',
        modules: { orders: true, tools: true, instruments: true, leaves: true },
        work: false,
        promotedBy: OPENID,
        promotedAt: db.serverDate()
      }
    })
  } else {
    if (target.role === 'worker') {
      return { success: true, updated: false, user: toSafeUser(target), message: '该员工不是管理员' }
    }
    // 防止取消最后一个管理员
    const adminCount = await db.collection('users').where({ role: _.in(['admin', 'super_admin']) }).count()
    if (adminCount.total <= 1) throw new Error('至少保留一名管理员')
    await db.collection('users').doc(target._id).update({
      data: { role: 'worker', demotedBy: OPENID, demotedAt: db.serverDate() }
    })
  }

  const after = await db.collection('users').doc(target._id).get()
  return { success: true, updated: true, user: toSafeUser(after.data) }
}

async function findUser(keyword) {
  const byOpenid = await db.collection('users').where({ openid: keyword }).get()
  if (byOpenid.data.length > 0) return byOpenid.data[0]
  const byNo = await db.collection('users').where({ employee_no: keyword }).get()
  if (byNo.data.length > 0) return byNo.data[0]
  // 兼容工号以数字存储的情况
  if (/^\d+$/.test(keyword)) {
    const byNoNum = await db.collection('users').where({ employee_no: Number(keyword) }).get()
    if (byNoNum.data.length > 0) return byNoNum.data[0]
  }
  return null
}

function toSafeUser(u) {
  return {
    openid: u.openid,
    name: u.name || '',
    employee_no: u.employee_no || '',
    avatar: u.avatar || '',
    role: u.role || 'worker',
    status: u.status || 'active',
    modules: u.modules || null,
    work: !!u.work
  }
}

// 云存储权限同数据库权限：跨用户读头像必须服务端转临时链接，前端 getTempFileURL 会被拒（STORAGE_EXCEED_AUTHORITY）
function chunk(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

async function resolveAvatars(users) {
  const fileIDs = users.map((u) => u.avatar).filter((v) => typeof v === 'string' && v.indexOf('cloud://') === 0)
  if (fileIDs.length === 0) return users
  const map = {}
  for (const batch of chunk(fileIDs, 50)) {
    try {
      const res = await cloud.getTempFileURL({ fileList: batch })
      ;(res.fileList || []).forEach((f) => {
        if (f.status === 0 && f.tempFileURL) map[f.fileID] = f.tempFileURL
        else console.warn('头像转临时链接失败', f.fileID, f.errMsg || '')
      })
    } catch (e) {
      console.warn('getTempFileURL 头像批量失败', e.message || e)
    }
  }
  return users.map((u) => (map[u.avatar] ? Object.assign({}, u, { avatar: map[u.avatar] }) : u))
}
