// 公共错误处理：统一从云函数返回/异常中提取可读错误信息
// 云函数统一返回 { success:false, error: '...' }；网络/未部署异常在 errMsg 里带 "Error: 内容"
//
// 展示上限：云函数返回的业务错误通常是短句，但"调用失败"（未部署/网络）走 .catch 时
// errMsg 里是整段技术串，直接弹 toast 会又长又难读。这里统一截断，并去掉尾部 errCode。
const MAX_LEN = 40

function clip(s) {
  const t = String(s || '').trim()
  return t.length > MAX_LEN ? t.slice(0, MAX_LEN) + '…' : t
}

function errTitle(err, fallback) {
  if (err && err.error) {
    const s = clip(err.error)
    if (s) return s
  }
  const m = /Error:\s*([\s\S]+)$/.exec((err && err.errMsg) || '')
  // 去掉尾部的 "(errCode: -501000)" 之类，保留人可读的部分
  const t = clip((m && m[1] ? m[1] : '').replace(/\s*\(errCode:[^)]*\)\s*$/, ''))
  return t || fallback || '操作失败'
}

module.exports = { errTitle }
