const app = getApp()

Page({
  data: {
    list: [], loading: true, filterStatus: 'all', showAdjust: '', adjustQty: '',
    lowStockCount: 0, totalCount: 0, lowStockColor: '#188038'
  },

  onShow() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      wx.showToast({ title: '无权限', icon: 'error' })
      return wx.navigateBack()
    }
    this.loadData()
  },

  loadData() {
    this.setData({ loading: true })
    const db = wx.cloud.database()
    db.collection('tools').where({ status: 'active' }).get().then(res => {
      const list = res.data
      const lowCount = list.filter(t => t.stock <= t.safe_stock).length
      this.setData({
        list: list, loading: false,
        totalCount: list.length,
        lowStockCount: lowCount,
        lowStockColor: lowCount > 0 ? '#d32f2f' : '#188038'
      })
    }).catch(() => this.setData({ loading: false }))
  },

  setFilter(e) {
    this.setData({ filterStatus: e.currentTarget.dataset.status })
  },

  showAdjustInput(e) {
    this.setData({ showAdjust: e.currentTarget.dataset.id, adjustQty: '' })
  },

  onAdjustInput(e) {
    this.setData({ adjustQty: e.detail.value })
  },

  confirmAdjust(e) {
    const id = e.currentTarget.dataset.id
    const qty = parseInt(this.data.adjustQty)
    if (isNaN(qty)) return wx.showToast({ title: '请输入有效数字', icon: 'none' })

    wx.cloud.callFunction({
      name: 'tool_claim_admin',
      data: { action: 'adjustStock', toolId: id, qty: qty }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '调整失败', icon: 'none' })
        return
      }
      wx.showToast({ title: (qty > 0 ? '+' : '') + qty + ' 调整成功', icon: 'success' })
      this.setData({ showAdjust: '', adjustQty: '' })
      this.loadData()
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: '调整失败，请确认 tool_claim_admin 已部署', icon: 'none' })
    })
  },

  cancelAdjust() { this.setData({ showAdjust: '', adjustQty: '' }) },

  goDetail(e) { wx.navigateTo({ url: '/pages/tools/detail/detail?id=' + e.currentTarget.dataset.id }) }
})
