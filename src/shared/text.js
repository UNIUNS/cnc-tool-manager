// ===========================================================================
// 文本与工序字符串工具（公共层母本）
//
// ⚠️ 改完这里运行：node tools/sync-shared.js
// ===========================================================================

// 截断：订阅消息模板对每个字段有字数上限，超长会整条发送失败
function cut(v, n) {
  return String(v || '').slice(0, n)
}

// 工序字符串 → 工序数组。
// 一条报工可以同时算作多道工序，用 '+' 连接，例如 "正面+反面" → ['正面','反面']。
// 提交校验、超额校验、进度累计、进度重建**必须**共用这一个实现，
// 否则「一句报工算几道工序」的口径会各处不同。
function splitProcess(process) {
  return String(process || '').split('+').map(function (s) { return s.trim() }).filter(Boolean)
}

module.exports = { cut, splitProcess }
