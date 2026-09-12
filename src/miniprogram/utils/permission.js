// 模块权限判断（前端统一入口）
// super_admin：全模块；admin：按 modules 字段；老管理员（无 modules 字段）视为全模块；worker：无权限
function canModule(user, mod) {
  if (!user) return false
  if (user.role === 'super_admin') return true
  if (user.role !== 'admin') return false
  if (!user.modules) return true
  return !!user.modules[mod]
}

module.exports = { canModule }
