const app = getApp()
Page({
  data: { list: [], loading: true, keyword: '', page: 1, hasMore: false },

  onShow() { this.loadData() },
  onPullDownRefresh() { this.loadData(true).then(() => wx.stopPullDownRefresh()) },
  onReachBottom() { if (this.data.hasMore && !this.data.loading) this.loadData(false) },

  loadData(reset) {
    const isReset = reset !== false
    if (isReset) this.setData({ page: 1 })
    this.setData({ loading: true })
    return wx.cloud.callFunction({
      name: 'worker_submission',
      data: { action: 'listMine', page: isReset ? 1 : this.data.page, pageSize: 20 }
    }).then(res => {
      const r = res.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '加载失败', icon: 'none' })
        this.setData({ list: [], loading: false, hasMore: false })
        return
      }
      const items = r.list || []
      this.setData({
        list: isReset ? items : this.data.list.concat(items),
        page: (isReset ? 1 : this.data.page) + 1,
        hasMore: !!r.hasMore,
        loading: false
      })
    }).catch(err => {
      console.error('加载记录失败', err)
      wx.showToast({ title: '加载失败，请确认云函数已部署', icon: 'none' })
      this.setData({ loading: false })
    })
  },

  cancelSubmission(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '撤回记录',
      content: '确定撤回这条待审核记录？撤回后需重新提交。',
      success: (res) => {
        if (!res.confirm) return
        wx.cloud.callFunction({
          name: 'worker_submission',
          data: { action: 'cancel', submissionId: id }
        }).then(resp => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '撤回失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已撤回', icon: 'success' })
          this.loadData()
        }).catch(err => {
          console.error('撤回失败', err)
          wx.showToast({ title: '撤回失败', icon: 'none' })
        })
      }
    })
  },

  onSearch(e) {
    const kw = e.detail.value
    const filtered = this.data.list.filter(i => i.order_no.includes(kw))
    this.setData({ list: filtered })
    if (!kw) this.loadData()
  }
})
