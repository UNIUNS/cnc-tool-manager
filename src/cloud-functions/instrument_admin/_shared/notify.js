// ===========================================================================
// 公共层 · notify（分发副本）
//
// 本文件由 tools/sync-shared.js 生成，请勿手工编辑。
// 母本：src/shared/notify.js
// ===========================================================================

// ===========================================================================
// 订阅消息发送（公共层母本）
//
// ⚠️ 改完这里运行：node tools/sync-shared.js
//
// 模板 ID 与关键词 key 一律从厂别配置读取（src/shared/config.js），
// 不要在业务代码里再写死 —— 换厂时漏改一处就是静默失效。
// ===========================================================================
const cloud = require('wx-server-sdk')
const config = require('./config')

const TEMPLATE_ADMIN_NOTICE = config.templates.submit // 作业/申请提交 → 管理员
const TEMPLATE_RESULT_NOTICE = config.templates.result // 审核结果 → 员工
const KEY_ADMIN = config.templateKeys.admin
const KEY_RESULT = config.templateKeys.result

// 发送订阅消息：未授权 / 额度用完 / 字段格式问题都**静默降级**，绝不影响业务。
// 正式版发送失败时会再用体验版状态重试一次（两者模板可分别配置）。
async function sendSubscribe(openid, templateId, data, page) {
  if (!openid || !templateId) return
  const state = config.miniState
  const states = state === 'formal' ? ['formal', 'trial'] : [state]
  let lastErr = null
  for (const s of states) {
    try {
      await cloud.openapi.subscribeMessage.send({
        touser: openid,
        templateId: templateId,
        page: page || 'pages/index/index',
        miniprogramState: s,
        data: data
      })
      return
    } catch (e) {
      lastErr = e
      console.warn('订阅消息发送失败', s, openid, templateId, e.errMsg || e.message || e)
    }
  }
  if (lastErr) throw lastErr
}

// 给一批管理员并行发同一则通知（订阅消息：静默降级）。
// 管理员多时，串行 for+await 会让审批响应按人数线性变慢；这里用 allSettled 并行，
// 任一失败都不影响其它管理员，也不向上抛（调用方通常不希望通知失败拖垮业务）。
async function notifyAdmins(admins, templateId, data, page) {
  if (!admins || admins.length === 0) return
  await Promise.allSettled(admins.map(function (a) {
    return sendSubscribe(a.openid, templateId, data, page)
  }))
}

module.exports = {
  sendSubscribe,
  notifyAdmins,
  TEMPLATE_ADMIN_NOTICE,
  TEMPLATE_RESULT_NOTICE,
  KEY_ADMIN,
  KEY_RESULT
}
