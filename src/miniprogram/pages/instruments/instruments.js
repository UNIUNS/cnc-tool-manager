const app = getApp()
const { canModule } = require('../../utils/permission')
const PAGE_SIZE = 20

const STATUS_MAP = { in: '在库', out: '已借出', calibrating: '校准中', scrap: '报废' }

Page({
  data: {
    list: [],
    loading: true,
    loadingMore: false,
    hasMore: false,
    page: 1,
    isAdmin: false
  },

  onShow() {
    if (this.getTabBar) { this.getTabBar().updateSelected() }
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
this.setData({ isAdmin: user ? user.role !== 'worker' : false, canInstruments: canModule(user, 'instruments'), work: user ? !!user.work : false })
    this.loadData(true)
  },

  onPullDownRefresh() {
    this.loadData(true).then(() => wx.stopPullDownRefresh()).catch(() => wx.stopPullDownRefresh())
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loadingMore) this.loadData(false)
  },

  // 小程序端单次最多返回 20 条，必须分页查询，避免仪器多时静默漏数据
  loadData(reset) {
    if (reset === undefined) reset = true
    const db = wx.cloud.database()
    const page = reset ? 1 : this.data.page
    this.setData({
      loading: reset && this.data.list.length === 0,
      loadingMore: !reset
    })
    return db.collection('instruments')
      .orderBy('_id', 'desc')
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .get()
      .then(res => {
        const items = res.data.map(item => {
          item.statusText = STATUS_MAP[item.status] || item.status || '未知'
          item.borrowerText = item.borrower ? (item.borrower + (item.borrow_date ? ' | ' + item.borrow_date : '')) : ''
          return item
        })
        const list = reset ? items : this.data.list.concat(items)
        this.setData({
          list: list,
          page: page + 1,
          hasMore: items.length === PAGE_SIZE,
          loading: false,
          loadingMore: false
        })
      })
      .catch(err => {
        console.error('加载仪器失败', err)
        this.setData({ loading: false, loadingMore: false })
        wx.showToast({ title: '加载失败', icon: 'none' })
      })
  },

  goBorrow(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/pages/instruments/borrow/borrow?id=' + id })
  },

  goEdit(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/pages/instruments/manage/manage?id=' + id })
  },

  goApprove() {
    wx.navigateTo({ url: '/pages/instruments/approve/approve' })
  },

  goApproveTab(e) {
    wx.navigateTo({ url: '/pages/instruments/approve/approve?tab=' + e.currentTarget.dataset.tab })
  },

  goBorrowList() {
    wx.createSelectorQuery().in(this).select('#instrument-list').boundingClientRect(rect => {
      if (rect && rect.top !== undefined) {
        wx.pageScrollTo({ scrollTop: Math.max(0, rect.top - 8), duration: 200 })
      }
    }).exec()
  },

  goAdd() {
    wx.navigateTo({ url: '/pages/instruments/manage/manage' })
  },

  goMyRecords() {
    wx.navigateTo({ url: '/pages/instruments/my-records/my-records' })
  }
})
