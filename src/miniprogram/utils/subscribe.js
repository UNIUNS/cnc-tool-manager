// 订阅消息模板 ID 与授权封装（与云函数 worker_submission/index.js 保持一致）
// 模板一：作业提交提醒 —— 员工提交后提醒管理员审核
const TEMPLATE_SUBMIT_NOTICE = 'xwURcVuaITAHPbsvS9ctOqfwmycXpDVkehEElvOp-Uc'
// 模板二：点评完成提醒 —— 审核结果通知员工
const TEMPLATE_RESULT_NOTICE = 'S8S96Qt5poPN1LYdyqIrkr4b9aeLML4BkmDaA_kA36I'

// wx.requestSubscribeMessage 必须在用户点击回调内调用；失败不影响业务
function requestSubscribe(tmplIds) {
  if (!wx.requestSubscribeMessage) return Promise.resolve(null)
  return new Promise((resolve) => {
    wx.requestSubscribeMessage({
      tmplIds: tmplIds,
      success: (res) => resolve(res),
      fail: (err) => {
        console.warn('订阅授权失败', err)
        resolve(null)
      }
    })
  })
}

module.exports = { TEMPLATE_SUBMIT_NOTICE, TEMPLATE_RESULT_NOTICE, requestSubscribe }
