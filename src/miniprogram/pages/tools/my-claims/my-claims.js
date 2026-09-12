const app = getApp()

Page({
  data: { list: [], loading: true, page: 1, hasMore: false },

  onShow() {
    this.loadData()
  },
  onPullDownRefresh() { this.loadData(true).then(() => wx.stopPullDownRefresh()) },
  onReachBottom() { if (this.data.hasMore && !this.data.loading) this.loadData(false) },

  loadData(reset) {
    const isReset = reset !== false
    if (isReset) this.setData({ page: 1 })
    this.setData({ loading: true })
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    if (!user) {
      this.setData({ loading: false })
      return wx.redirectTo({ url: '/pages/login/login' })
    }
    const db = wx.cloud.database()
    const PAGE = 20
    const page = isReset ? 1 : this.data.page
    return db.collection('tool_claims')
      .where({ _openid: user.openid })
      .orderBy('createdAt', 'desc')
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .get().then(res => {
        const list = res.data.map(item => {
          const c = item.createdAt ? new Date(item.createdAt) : null
          item.createdAtText = c ? (c.getFullYear() + '-' + String(c.getMonth()+1).padStart(2,'0') + '-' + String(c.getDate()).padStart(2,'0')) : ''
          item.typeText = item.type === 'borrow' ? '借用' : item.type === 'exchange' ? '以旧换新' : ''
          item.returnText = item.type === 'borrow' ? (item.returnStatus === 'returned' ? '已归还' : item.returnStatus === 'out' ? '已借出' : '待审批') : ''
          return item
        })
        this.setData({
          list: isReset ? list : this.data.list.concat(list),
          page: page + 1,
          hasMore: list.length === PAGE,
          loading: false
        })
      }).catch(err => {
        console.error(err)
        wx.showToast({ title: '加载失败', icon: 'none' })
        this.setData({ loading: false })
      })
  }
})
