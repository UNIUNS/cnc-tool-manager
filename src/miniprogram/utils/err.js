// 公共错误处理：统一从云函数返回/异常中提取可读错误信息
// 云函数统一返回 { success:false, error: '...' }；网络/未部署异常在 errMsg 里带 "Error: 内容"
function errTitle(err, fallback) {
  if (err && err.error) return String(err.error).trim()
  const m = /Error:\s*([\s\S]+)$/.exec((err && err.errMsg) || '')
  const t = m && m[1] ? m[1].trim() : ''
  return t || fallback || '操作失败'
}

module.exports = { errTitle }
