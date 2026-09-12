// ===========================================================================
// 公共层 · protocol（分发副本）
//
// 本文件由 tools/sync-shared.js 生成，请勿手工编辑。
// 母本：src/shared/protocol.js
// ===========================================================================

// ===========================================================================
// 统一错误协议包装层（公共层母本）
//
// ⚠️ 改完这里运行：node tools/sync-shared.js
//
// 为什么要有它：云函数里 throw 出来的异常，前端只能在 .catch 里拿到 ——
// 走的是"网络失败"通道，用户看到一串技术错误，且**与真正的网络故障无法区分**。
// 项目约定所有云函数统一返回 { success:false, error:'可读信息' }，前端只读 error 字段
// （utils/err.js 的 errTitle() 就是按这个约定写的）。
//
// 这个包装层把约定收在**一处**。改造前它是 19 份各写一遍的 try/catch，
// 想加错误码、加日志、改兜底文案，就得改 19 个文件、漏一个就不一致。
//
// 用法：
//   const { wrap } = require('./_shared/protocol')
//   exports.main = wrap(handle)                    // 兜底文案默认「操作失败」
//   exports.main = wrap(handle, '导出失败')         // 需要专属兜底文案时传第二个参数
//
// 说明：handle 里的 throw 仍然是正常写法（可读的中文提示），由这里统一转成返回值。
// ===========================================================================

function wrap(handle, fallbackMessage) {
  return async function (event, context) {
    try {
      return await handle(event, context)
    } catch (e) {
      // e 可能不是 Error（例如 throw 了一个字符串），所以不做 e.message 的直接取值
      return { success: false, error: (e && e.message) || fallbackMessage || '操作失败' }
    }
  }
}

module.exports = { wrap }
