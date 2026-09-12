const app = getApp()
const { TEMPLATE_SUBMIT_NOTICE, requestSubscribe } = require('../../../utils/subscribe')
const { errTitle } = require('../../../utils/err')

const TABS = [
  { key: 'pending', label: '待审批' },
  { key: 'return', label: '待归还' },
  { key: 'all', label: '全部记录' }
]

Page({
  data: { tabs: TABS, tab: 'pending', list: [], loading: true, noPermission: false },

  onLoad(options) {
    if (options && options.tab && ['pending', 'return', 'all'].indexOf(options.tab) > -1) {
      this.setData({ tab: options.tab })
    }
  },

  onShow() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      this.setData({ noPermission: true, loading: false })
      return
    }
    this.loadData()
  },

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab
    if (tab === this.data.tab) return
    this.setData({ tab: tab, list: [], loading: true })
    this.loadData(tab)
  },

  loadData(tab) {
    const t = tab || this.data.tab
    this.setData({ loading: true })
    wx.cloud.callFunction({
      name: 'instrument_admin',
      data: { action: 'list', status: t === 'return' ? 'return' : (t === 'all' ? 'all' : '') }
    }).then(res => {
      const result = res.result || {}
      if (result.success === false) {
        this.setData({ loading: false })
        wx.showToast({ title: result.error || '加载失败', icon: 'none' })
        return
      }
      const list = (result.list || []).map(this.decorate)
      this.setData({ list: list, loading: false })
    }).catch(err => {
      console.error('加载借用记录失败', err)
      wx.showToast({ title: errTitle(err, '加载失败'), icon: 'none' })
      this.setData({ loading: false })
    })
  },

  decorate(item) {
    const fmt = (d) => {
      if (!d) return ''
      const c = new Date(d)
      return c.getFullYear() + '-' + String(c.getMonth() + 1).padStart(2, '0') + '-' + String(c.getDate()).padStart(2, '0')
    }
    item.createdAtText = fmt(item.createdAt)
    item.borrowDateText = fmt(item.borrowDate)
    item.returnDateText = fmt(item.returnDate)
    if (item.status === 'pending') item.statusText = '待审批'
    else if (item.status === 'rejected') item.statusText = '已拒绝'
    else if (item.returnStatus === 'return_requested') item.statusText = '待确认归还'
    else if (item.returnStatus === 'returned') item.statusText = '已归还'
    else item.statusText = '已借出'
    return item
  },

  approve(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '确认审批',
      content: '通过该借用申请？通过后将标记仪器已借出。',
      success: (res) => {
        if (!res.confirm) return
        // 同步在用户确认点击回调内请求订阅（放异步回调里会丢失手势上下文）
        requestSubscribe([TEMPLATE_SUBMIT_NOTICE])
        wx.cloud.callFunction({
          name: 'instrument_admin',
          data: { action: 'approve', recordId: id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '审批失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已通过', icon: 'success' })
          this.loadData()
        }).catch(err => {
          console.error('审批失败', err)
          wx.showToast({ title: errTitle(err, '审批失败'), icon: 'none' })
        })
      }
    })
  },

  confirmReturn(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '确认归还',
      content: '确认该仪器已归还？确认后仪器将回到"在库"。',
      success: (res) => {
        if (!res.confirm) return
        // 同步在用户确认点击回调内请求订阅（放异步回调里会丢失手势上下文）
        requestSubscribe([TEMPLATE_SUBMIT_NOTICE])
        wx.cloud.callFunction({
          name: 'instrument_admin',
          data: { action: 'confirmReturn', recordId: id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '确认归还失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已确认归还', icon: 'success' })
          this.loadData()
        }).catch(err => {
          console.error('确认归还失败', err)
          wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
        })
      }
    })
  }
})
