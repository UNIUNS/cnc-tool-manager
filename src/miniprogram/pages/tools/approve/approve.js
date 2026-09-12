const app = getApp()
const { TEMPLATE_SUBMIT_NOTICE, requestSubscribe } = require('../../../utils/subscribe')
const { errTitle } = require('../../../utils/err')

function fmtTime(v) {
  if (!v) return ''
  const d = new Date(v)
  if (isNaN(d.getTime())) return String(v)
  const pad = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

Page({
  data: { tab: 'pending', list: [], loading: true, noPermission: false },

  onLoad(options) {
    if (options && options.tab && ['pending', 'return', 'history'].indexOf(options.tab) > -1) {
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
      name: 'tool_claim_admin',
      data: { action: 'list', status: t === 'return' ? 'return' : (t === 'history' ? 'history' : '') }
    }).then(res => {
      const result = res.result || {}
      if (result.success === false) {
        this.setData({ loading: false })
        wx.showToast({ title: result.error || '加载失败', icon: 'none' })
        return
      }
      const list = (result.list || []).map((item) => {
        const i = Object.assign({}, item)
        i.timeText = fmtTime(i.createdAt)
        i.approvedAtText = fmtTime(i.approvedAt)
        i.rejectedAtText = fmtTime(i.rejectedAt)
        return i
      })
      this.setData({ list: list, loading: false })
    }).catch(err => {
      console.error('加载申领失败', err)
      wx.showToast({ title: errTitle(err, '加载失败'), icon: 'none' })
      this.setData({ loading: false })
    })
  },

  approve(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '确认审批',
      content: '通过该刀具申请？（通过后将自动扣减库存）',
      success: (res) => {
        if (!res.confirm) return
        // 同步在用户确认点击回调内请求订阅（放异步回调里会丢失手势上下文）
        requestSubscribe([TEMPLATE_SUBMIT_NOTICE])
        wx.cloud.callFunction({
          name: 'tool_claim_admin',
          data: { action: 'approve', claimId: id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '审批失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已审批', icon: 'success' })
          this.loadData()
        }).catch(err => {
          console.error('审批失败', err)
          wx.showToast({ title: errTitle(err, '审批失败'), icon: 'none' })
        })
      }
    })
  },

  reject(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '不通过',
      editable: true,
      placeholderText: '请输入拒绝原因（可选）',
      success: (res) => {
        if (!res.confirm) return
        // 同步在用户确认点击回调内请求订阅（放异步回调里会丢失手势上下文）
        requestSubscribe([TEMPLATE_SUBMIT_NOTICE])
        wx.cloud.callFunction({
          name: 'tool_claim_admin',
          data: { action: 'reject', claimId: id, rejectReason: res.content || '' }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '拒绝失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已拒绝', icon: 'none' })
          this.loadData()
        }).catch(err => {
          console.error('拒绝失败', err)
          wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
        })
      }
    })
  },

  confirmReturn(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '确认归还',
      content: '确认该刀具已归还？确认后库存将自动回补。',
      success: (res) => {
        if (!res.confirm) return
        wx.cloud.callFunction({
          name: 'tool_claim_admin',
          data: { action: 'confirmReturn', claimId: id }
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
