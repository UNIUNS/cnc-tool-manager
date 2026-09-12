const app = getApp()
const { errTitle } = require('../../../utils/err')

Page({
  data: {
    loading: true,
    noPermission: false,
    keyword: '',
    users: [],
    selfOpenid: '',
    selfIsSuper: false
  },

  onLoad() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    this.setData({ selfOpenid: user ? user.openid : '', selfIsSuper: user ? user.role === 'super_admin' : false })
    this.loadUsers()
  },

  onKeywordInput(e) {
    this.setData({ keyword: e.detail.value })
  },

  onSearch() {
    this.loadUsers()
  },

  loadUsers() {
    this.setData({ loading: true })
    wx.cloud.callFunction({
      name: 'admin_promote',
      data: { action: 'list' },
      success: (r) => {
        const res = r.result || {}
        if (res.success === false) {
          // 非超管调用 list 会被拒绝，这里按“无权限”处理（保持原有语义）
          this.setData({ loading: false, noPermission: true })
          return
        }
        const kw = this.data.keyword.trim().toLowerCase()
        let users = (res.users || []).map((u) => ({
          openid: u.openid,
          name: u.name || '',
          employee_no: u.employee_no || '',
          avatar: u.avatar || '',
          role: u.role || 'worker',
          status: u.status || 'active',
          modules: u.modules || { orders: true, tools: true, instruments: true, leaves: true },
          work: !!u.work,
          avatarText: (u.name || '员').charAt(0)
        }))
        if (kw) {
          users = users.filter((u) =>
            (u.name || '').toLowerCase().indexOf(kw) > -1 ||
            String(u.employee_no || '').indexOf(kw) > -1
          )
        }
        this.setData({ loading: false, users })
      },
      fail: (err) => {
        this.setData({ loading: false })
        wx.showToast({ title: errTitle(err, '加载失败'), icon: 'none' })
      }
    })
  },

  onToggleRole(e) {
    const index = e.currentTarget.dataset.index
    const action = e.currentTarget.dataset.action
    const u = this.data.users[index]
    if (!u) return
    const isPromote = action === 'promote'
    if (u.status === 'disabled') {
      wx.showToast({ title: '该员工已停用，请先启用', icon: 'none' })
      return
    }
    const name = u.name || u.employee_no || '该员工'
    wx.showModal({
      title: isPromote ? '设为管理员' : '取消管理员',
      content: '确认' + (isPromote ? '将「' + name + '」设为管理员' : '取消「' + name + '」的管理员身份') + '？',
      success: (r) => {
        if (!r.confirm) return
        wx.cloud.callFunction({
          name: 'admin_promote',
          data: { action: isPromote ? 'promote' : 'demote', keyword: u.openid },
          success: (resp) => {
            const res = resp.result || {}
            if (res.success === false) {
              wx.showToast({ title: res.error || '操作失败', icon: 'none' })
              return
            }
            wx.showToast({ title: res.message || (isPromote ? '已设为管理员' : '已取消管理员'), icon: 'success' })
            this.loadUsers()
          },
          fail: (err) => wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
        })
      }
    })
  }
 ,

  onToggleModule(e) {
    const index = e.currentTarget.dataset.index
    const mod = e.currentTarget.dataset.mod
    const u = this.data.users[index]
    if (!u || u.role !== 'admin') return
    const next = Object.assign({}, u.modules)
    next[mod] = !u.modules[mod]
    wx.cloud.callFunction({
      name: 'admin_promote',
      data: { action: 'setModules', keyword: u.openid, modules: next },
      success: (resp) => {
        const res = resp.result || {}
        if (res.success === false) { wx.showToast({ title: res.error || '操作失败', icon: 'none' }); return }
        wx.showToast({ title: '已更新权限', icon: 'success' })
        this.loadUsers()
      },
      fail: (err) => wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
    })
  },

  onToggleWork(e) {
    const index = e.currentTarget.dataset.index
    const u = this.data.users[index]
    if (!u || u.role !== 'admin') return
    wx.cloud.callFunction({
      name: 'admin_promote',
      data: { action: 'setWork', keyword: u.openid, work: !u.work },
      success: (resp) => {
        const res = resp.result || {}
        if (res.success === false) { wx.showToast({ title: res.error || '操作失败', icon: 'none' }); return }
        wx.showToast({ title: u.work ? '已取消生产操作' : '已设为班组长（可生产）', icon: 'success' })
        this.loadUsers()
      },
      fail: (err) => wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
    })
  },

  onToggleStatus(e) {
    const index = e.currentTarget.dataset.index
    const u = this.data.users[index]
    if (!u) return
    const toDisable = u.status !== 'disabled'
    const name = u.name || u.employee_no || '该员工'
    wx.showModal({
      title: toDisable ? '停用账号' : '启用账号',
      content: toDisable ? '停用后「' + name + '」将无法登录和提交任何记录，确认停用？' : '确认启用「' + name + '」？',
      success: (r) => {
        if (!r.confirm) return
        wx.cloud.callFunction({
          name: 'admin_promote',
          data: { action: 'setStatus', keyword: u.openid, status: toDisable ? 'disabled' : 'active' },
          success: (resp) => {
            const res = resp.result || {}
            if (res.error) {
              wx.showToast({ title: res.error, icon: 'none' })
              return
            }
            wx.showToast({ title: res.message || (toDisable ? '已停用' : '已启用'), icon: 'success' })
            this.loadUsers()
          },
          fail: (err) => wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' })
        })
      }
    })
  }
})
