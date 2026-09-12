const app = getApp()
const { TEMPLATE_RESULT_NOTICE, requestSubscribe } = require('../../../utils/subscribe')
const { errTitle } = require('../../../utils/err')
// 请假类型来自厂别配置（母本 src/shared/config.js → src/miniprogram/config.js）
const leaveTypes = require('../../../config').leaveTypes

Page({
  data: {
    leaveTypes: leaveTypes,
    selectedType: '',
    startDate: '',
    endDate: '',
    reason: '',
    submitting: false
  },

  onTypeChange(e) { this.setData({ selectedType: this.data.leaveTypes[e.detail.value] }) },
  onStartDate(e) { this.setData({ startDate: e.detail.value }) },
  onEndDate(e) { this.setData({ endDate: e.detail.value }) },
  onReasonInput(e) { this.setData({ reason: e.detail.value }) },

  submitLeave() {
    if (app.globalData.previewRole) return wx.showToast({ title: '预览模式不能提交，请退出预览', icon: 'none' })
    const { selectedType, startDate, endDate, reason } = this.data
    if (!selectedType) return wx.showToast({ title: '请选择请假类型', icon: 'none' })
    if (!startDate) return wx.showToast({ title: '请选择开始日期', icon: 'none' })
    if (!endDate) return wx.showToast({ title: '请选择结束日期', icon: 'none' })
    if (endDate < startDate) return wx.showToast({ title: '结束日期不能早于开始日期', icon: 'none' })

    // 同步在点击回调内请求订阅（异步后会丢失手势上下文）
    requestSubscribe([TEMPLATE_RESULT_NOTICE])

    this.setData({ submitting: true })

    wx.cloud.callFunction({
      name: 'leave_submit',
      data: {
        leaveType: selectedType,
        startDate: startDate,
        endDate: endDate,
        reason: reason
      }
    }).then((resp) => {
      if (resp.result && resp.result.error) {
        wx.showToast({ title: resp.result.error, icon: 'none' })
        this.setData({ submitting: false })
        return
      }
      wx.showToast({ title: '提交成功，等待审批', icon: 'success' })
      this.setData({ submitting: false })
      setTimeout(() => wx.navigateBack(), 1000)
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: errTitle(err, '提交失败，请确认云函数已部署'), icon: 'none' })
      this.setData({ submitting: false })
    })
  }
})
