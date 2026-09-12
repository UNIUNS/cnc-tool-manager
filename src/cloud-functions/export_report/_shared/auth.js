// ===========================================================================
// 公共层 · auth（分发副本）
//
// 本文件由 tools/sync-shared.js 生成，请勿手工编辑。
// 母本：src/shared/auth.js
// ===========================================================================

// ===========================================================================
// 模块权限（公共层母本）
//
// ⚠️ 改完这里运行：node tools/sync-shared.js
//
// 前端 src/miniprogram/utils/permission.js 必须与本文件保持**同一套规则**，
// 否则会出现「前端显示菜单、后端拒绝请求」这种最难排查的问题。
// 两边改动请成对进行。
// ===========================================================================
const cloud = require('wx-server-sdk')

// 「老管理员」（users 文档里没有 modules 字段）的可见范围。
//
//   取值含义：
//     true  —— 视为拥有全部模块。前端 utils/permission.js 与云函数 getModuleAdmins
//              的注释都明确写了「老数据（无 modules 字段）视为全模块」，本项取此口径，
//              让前后端一致：能给某个管理员分发通知，就必须允许他打开对应模块。
//     false —— 视为无任何模块（改造前 7 份云函数 canModule 的实际行为）。
//              它会让这类账号「看得见菜单但每个接口都报无权限」。
//
// 现状：本项改造前前后端口径不一致。此处按**文档化的既有约定**统一为 true。
// 若某厂希望更严（老管理员一律不给模块权限），把本行改成 false 后重跑同步脚本，
// 并同步修改前端 utils/permission.js 的同名开关。
const LEGACY_ADMIN_ALL_MODULES = true

// 模块权限判断：super_admin 全模块；admin 按 users.modules 字段；worker 无权限
function canModule(user, mod) {
  if (!user) return false
  if (user.role === 'super_admin') return true
  if (user.role !== 'admin') return false
  if (!user.modules) return LEGACY_ADMIN_ALL_MODULES
  return !!user.modules[mod]
}

// 通知对象：只发给「有该模块权限」的普通管理员；
// 老数据（无 modules 字段）视为全模块；该模块无人负责时兜底通知超管
async function getModuleAdmins(mod) {
  const db = cloud.database()
  const _ = db.command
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

module.exports = { canModule, getModuleAdmins, LEGACY_ADMIN_ALL_MODULES }
