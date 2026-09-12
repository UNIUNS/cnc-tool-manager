const app = getApp()
const { resolvePhotoUrls } = require('../../../utils/photo')

Page({
  data: { list: [], loading: true, filterStatus: 'all', noPermission: false, page: 1, hasMore: false },

  onShow() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      this.setData({ noPermission: true, loading: false })
      return
    }
    this.loadData()
  },

  onPullDownRefresh() { this.loadData(true).then(() => wx.stopPullDownRefresh()) },
  onReachBottom() { if (this.data.hasMore && !this.data.loading) this.loadData(false) },

  loadData(reset) {
    const isReset = reset !== false
    if (isReset) this.setData({ page: 1 })
    this.setData({ loading: true })
    return wx.cloud.callFunction({
      name: 'worker_submission',
      data: {
        action: 'listForAdmin',
        status: this.data.filterStatus === 'all' ? '' : this.data.filterStatus,
        page: isReset ? 1 : this.data.page,
        pageSize: 20
      }
    }).then((resp) => {
      const r = resp.result || {}
      // 云函数返回 {success:false} 时必须显式提示，否则会被当成"没有记录"
      if (r.success === false) {
        wx.showToast({ title: r.error || '加载失败', icon: 'none' })
        this.setData({ loading: false })
        return
      }
      const list = r.list || []
      return resolvePhotoUrls(list).then((items) => {
        this.setData({
          list: isReset ? items : this.data.list.concat(items),
          page: (isReset ? 1 : this.data.page) + 1,
          hasMore: !!r.hasMore,
          loading: false
        })
      })
    }).catch((err) => {
      console.error(err)
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败，请稍后重试', icon: 'none' })
    })
  },

  setFilter(e) {
    this.setData({ filterStatus: e.currentTarget.dataset.status }, () => this.loadData())
  },

  previewImage(e) {
    wx.previewImage({ urls: [e.currentTarget.dataset.url] })
  }
})
