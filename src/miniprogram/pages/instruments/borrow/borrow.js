const app = getApp()
const { TEMPLATE_RESULT_NOTICE, requestSubscribe } = require('../../../utils/subscribe')
const { errTitle } = require('../../../utils/err')

Page({
  data: {
    instrument: {},
    borrowerName: '',
    purpose: '',
    expectedDate: '',
    submitting: false
  },

  onLoad(o) {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    this.setData({ borrowerName: user ? (user.name || user.nickName || '') : '' })
    if (o.id) {
      wx.cloud.database().collection('instruments').doc(o.id).get().then(res => {
        this.setData({ instrument: res.data })
      })
    }
  },

  onBorrowerInput(e) { this.setData({ borrowerName: e.detail.value }) },
  onPurposeInput(e) { this.setData({ purpose: e.detail.value }) },
  onDateInput(e) { this.setData({ expectedDate: e.detail.value }) },

  submitBorrow() {
    if (app.globalData.previewRole) return wx.showToast({ title: '预览模式不能提交，请退出预览', icon: 'none' })
    const { instrument, borrowerName, purpose, expectedDate } = this.data
    if (!borrowerName) return wx.showToast({ title: '借用人不能为空', icon: 'none' })
    if (!purpose) return wx.showToast({ title: '请填写借用用途', icon: 'none' })

    // 同步在点击回调内请求订阅（异步后会丢失手势上下文）
    requestSubscribe([TEMPLATE_RESULT_NOTICE])

    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    if (!user) return wx.redirectTo({ url: '/pages/login/login' })

    this.setData({ submitting: true })

    wx.cloud.callFunction({
      name: 'instrument_submit',
      data: {
        instrumentId: instrument._id,
        instrumentCode: instrument.code || '',
        instrumentName: instrument.name || '',
        instrumentSpec: instrument.spec || '',
        userName: borrowerName.trim(),
        purpose: purpose.trim(),
        expectedReturn: expectedDate
      }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '提交失败', icon: 'none' })
        this.setData({ submitting: false })
        return
      }
      wx.showToast({ title: '已提交申请，等待审批', icon: 'success' })
      this.setData({ submitting: false })
      setTimeout(() => wx.navigateBack(), 1200)
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: errTitle(err, '提交失败'), icon: 'none' })
      this.setData({ submitting: false })
    })
  }
})
