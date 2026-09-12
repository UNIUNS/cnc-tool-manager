const app = getApp()
const { resolvePhotoUrls } = require('../../../utils/photo')
const { errTitle } = require('../../../utils/err')
const { TEMPLATE_SUBMIT_NOTICE, requestSubscribe } = require('../../../utils/subscribe')

Page({
  data: { list: [], loading: true, noPermission: false },

  onShow() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      this.setData({ noPermission: true, loading: false })
      return
    }
    this.loadPending()
  },

  loadPending() {
    this.setData({ loading: true })
    wx.cloud.callFunction({
      name: 'worker_submission',
      data: { action: 'listForAdmin', status: 'pending' }
    }).then((resp) => {
      const r = resp.result || {}
      // 云函数返回 {success:false} 时必须显式提示，否则会被当成"没有待审核数据"
      if (r.success === false) {
        wx.showToast({ title: r.error || '加载失败', icon: 'none' })
        this.setData({ loading: false })
        return
      }
      const list = r.list || []
      return resolvePhotoUrls(list).then((items) => {
        this.setData({ list: items, loading: false })
      })
    }).catch((err) => {
      console.error(err)
      this.setData({ loading: false })
      wx.showToast({ title: errTitle(err, '加载失败'), icon: 'none' })
    })
  },

  approve(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '确认审核',
      content: '确认该条记录通过审核？',
      success: (res) => {
        if (!res.confirm) return
        // 同步在用户确认点击回调内请求订阅（放异步回调里会丢失手势上下文）
        requestSubscribe([TEMPLATE_SUBMIT_NOTICE])
        wx.cloud.callFunction({
          name: 'worker_submission',
          data: { action: 'approve', submissionId: id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '审核失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已审核', icon: 'success' })
          this.loadPending()
        }).catch(() => wx.showToast({ title: '审核失败，请确认云函数已部署', icon: 'none' }))
      }
    })
  },

  previewImage(e) {
    wx.previewImage({ urls: [e.currentTarget.dataset.url] })
  }
})
