const app = getApp()
const { errTitle } = require('../../../utils/err')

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
    return db.collection('instrument_records')
      .where({ _openid: user.openid })
      .orderBy('createdAt', 'desc')
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .get().then(res => {
        const list = res.data.map(item => {
          const fmt = (d) => {
            if (!d) return ''
            const c = new Date(d)
            return c.getFullYear() + '-' + String(c.getMonth() + 1).padStart(2, '0') + '-' + String(c.getDate()).padStart(2, '0')
          }
          item.createdAtText = fmt(item.createdAt)
          item.borrowDateText = fmt(item.borrowDate)
          item.returnDateText = fmt(item.returnDate)
          if (item.status === 'pending') {
            item.statusText = '待审批'
            item.statusColor = 'tag-orange'
          } else if (item.status === 'rejected') {
            item.statusText = '已拒绝'
            item.statusColor = 'tag-red'
          } else if (item.returnStatus === 'return_requested') {
            item.statusText = '归还待确认'
            item.statusColor = 'tag-blue'
          } else if (item.returnStatus === 'returned') {
            item.statusText = '已归还'
            item.statusColor = 'tag-green'
          } else {
            item.statusText = '已借出'
            item.statusColor = 'tag-blue'
          }
          item.canRequestReturn = item.status === 'approved' && item.returnStatus === 'out'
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
  },

  requestReturn(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '申请归还',
      content: '确认申请归还该仪器？提交后需管理员确认。',
      success: (res) => {
        if (!res.confirm) return
        wx.cloud.callFunction({
          name: 'instrument_submit',
          data: { action: 'requestReturn', recordId: id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '操作失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已提交归还申请', icon: 'success' })
          this.loadData()
        }).catch(err => {
          console.error(err)
          wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
        })
      }
    })
  }
})
