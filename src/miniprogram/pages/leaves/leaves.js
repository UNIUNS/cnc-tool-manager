const app = getApp()
const { TEMPLATE_SUBMIT_NOTICE, requestSubscribe } = require('../../utils/subscribe')
const { canModule } = require('../../utils/permission')
const { errTitle } = require('../../utils/err')

Page({
  data: { tab: 'pending', list: [], loading: true, isAdmin: false },

  onShow() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    const isAdmin = user ? user.role !== 'worker' : false
    const canLeaves = canModule(user, 'leaves')
    this.setData({ isAdmin: isAdmin, canLeaves: canLeaves })
    if (canLeaves) wx.setNavigationBarTitle({ title: '请假管理' })
    else wx.setNavigationBarTitle({ title: '请假登记' })
    this.loadData()
  },
  onPullDownRefresh() { this.loadData(); wx.stopPullDownRefresh() },

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab
    if (tab === this.data.tab) return
    this.setData({ tab: tab, list: [], loading: true })
    this.loadData(tab)
  },

  loadData(tab) {
    const t = tab || this.data.tab
    this.setData({ loading: true })

    if (this.data.canLeaves) {
      // 管理员：走云函数（前端直查受集合权限限制，查不到员工数据）
      wx.cloud.callFunction({
        name: 'leave_admin',
        data: { action: 'list', status: t === 'history' ? 'history' : '' }
      }).then(res => {
        const result = res.result || {}
        if (result.success === false) {
          this.setData({ loading: false })
          wx.showToast({ title: result.error || '加载失败', icon: 'none' })
          return
        }
        this.setData({ list: result.list || [], loading: false })
      }).catch(err => {
        console.error('加载请假失败', err)
        wx.showToast({ title: errTitle(err, '加载失败'), icon: 'none' })
        this.setData({ loading: false })
      })
    } else {
      // 员工：走云函数 listMine（取服务端身份，避免直查）
      wx.cloud.callFunction({
        name: 'leave_submit',
        data: { action: 'listMine' }
      }).then(res => {
        const result = res.result || {}
        if (result.success === false) {
          wx.showToast({ title: result.error || '加载失败', icon: 'none' })
          this.setData({ loading: false })
          return
        }
        this.setData({ list: result.list || [], loading: false })
      }).catch(err => {
        console.error('加载请假失败', err)
        wx.showToast({ title: errTitle(err, '加载失败'), icon: 'none' })
        this.setData({ loading: false })
      })
    }
  },

  goCreate() { wx.navigateTo({ url: '/pages/leaves/create/create' }) },

  cancelLeave(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '撤回申请',
      content: '确定撤回这条待审批的请假申请？',
      success: (res) => {
        if (!res.confirm) return
        wx.cloud.callFunction({
          name: 'leave_submit',
          data: { action: 'cancel', leaveId: id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '撤回失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已撤回', icon: 'success' })
          this.loadData()
        }).catch(err => {
          console.error('撤回失败', err)
          wx.showToast({ title: errTitle(err, '撤回失败'), icon: 'none' })
        })
      }
    })
  },

  approveLeave(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '确认审批',
      content: '批准该请假申请？',
      success: (res) => {
        if (!res.confirm) return
        // 同步在用户确认点击回调内请求订阅（放异步回调里会丢失手势上下文）
        requestSubscribe([TEMPLATE_SUBMIT_NOTICE])
        wx.cloud.callFunction({
          name: 'leave_admin',
          data: { action: 'approve', leaveId: id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '审批失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已批准', icon: 'success' })
          this.loadData()
        }).catch(err => {
          console.error('审批失败', err)
          wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
        })
      }
    })
  },

  rejectLeave(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '拒绝申请',
      editable: true,
      placeholderText: '请输入拒绝原因（可选）',
      success: (res) => {
        if (!res.confirm) return
        // 同步在用户确认点击回调内请求订阅（放异步回调里会丢失手势上下文）
        requestSubscribe([TEMPLATE_SUBMIT_NOTICE])
        wx.cloud.callFunction({
          name: 'leave_admin',
          data: { action: 'reject', leaveId: id, rejectReason: res.content || '' }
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
  }
})
