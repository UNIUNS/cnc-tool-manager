// ===========================================================================
// 公共层 · time（分发副本）
//
// 本文件由 tools/sync-shared.js 生成，请勿手工编辑。
// 母本：src/shared/time.js
// ===========================================================================

// ===========================================================================
// 时间工具（公共层母本）
//
// ⚠️ 本文件是**母本**，不要直接改各云函数目录下的 _shared/time.js 副本。
//    改完这里运行：node tools/sync-shared.js
//
// 云函数运行环境时区不固定（可能为 UTC），全项目统一按北京时间（UTC+8）计算。
// ===========================================================================

// 北京时间「现在」：加 8 小时后用 getUTC* 系列取值，等价于北京时间
function beijingNow() {
  return new Date(Date.now() + 8 * 3600 * 1000)
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

// HH:mm（订阅消息的 time 字段用）
function nowTime() {
  const d = beijingNow()
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}

// YYYY-MM-DD（按天去重、按天统计用）
function todayStr() {
  const d = beijingNow()
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
}

// YYYY-MM（月度统计用）
function monthStr() {
  const d = beijingNow()
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1)
}

module.exports = { beijingNow, pad2, nowTime, todayStr, monthStr }
