const app = getApp()
const { canModule } = require('../../utils/permission')
const { errTitle } = require('../../utils/err')
Page({
  data: { userName: '未登录', employeeNo: '', avatarUrl: '', roleName: '', isAdmin: false, isSuperAdmin: false, canOrders: false, canTools: false, canInstruments: false, canLeaves: false, previewing: false },

  onShow() {
    if (this.getTabBar) {
      this.getTabBar().updateSelected()
    }
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 const roleMap = { worker: '车间员工', admin: '管理员', super_admin: '超级管理员' }
    const role = user ? (user.role || 'worker') : 'worker'
    this.setData({
      userName: user ? (user.name || user.nickName || '微信用户') : '未登录',
      employeeNo: user ? (user.employeeNo || '') : '',
      avatarUrl: user ? (user.avatarUrl || '') : '',
      roleName: roleMap[role] || '员工',
      isAdmin: role !== 'worker',
      isSuperAdmin: role === 'super_admin',
      canOrders: canModule(user, 'orders'),
      canTools: canModule(user, 'tools'),
      canInstruments: canModule(user, 'instruments'),
      canLeaves: canModule(user, 'leaves'),
      previewing: !!app.globalData.previewRole
    })
  },

  // 员工：仅保留首页没有的功能
  goProfile() { wx.navigateTo({ url: '/pages/profile/profile' }) },
  goMyClaims() { wx.navigateTo({ url: '/pages/tools/my-claims/my-claims' }) },
  goLeaves() { wx.navigateTo({ url: '/pages/leaves/leaves' }) },

  // 管理员：仅保留首页没有的功能
  goUsers() { wx.navigateTo({ url: '/pages/admin/users/users' }) },
  goReviewHistory() { wx.navigateTo({ url: '/pages/orders/review-history/review-history' }) },
  goToolManage() { wx.navigateTo({ url: '/pages/tools/manage/manage' }) },
  goToolApprove() { wx.navigateTo({ url: '/pages/tools/approve/approve' }) },
  goLeaveManage() { wx.navigateTo({ url: '/pages/leaves/leaves' }) },
  goInstrumentManage() { wx.switchTab({ url: '/pages/instruments/instruments' }) },

  // 预览员工视角：仅管理员可见，界面按员工显示，权限仍以数据库为准
  goPreview() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') return wx.showToast({ title: '仅管理员可预览', icon: 'none' })
    const previewUser = Object.assign({}, user, { role: 'worker' })
    app.globalData.userInfo = previewUser
    app.globalData.role = 'worker'
    app.globalData.previewRole = 'worker'
    wx.setStorageSync('userInfo', previewUser)
    wx.setStorageSync('previewRole', 'worker')
    wx.setStorageSync('previewRealRole', user.role || 'admin')
    wx.showToast({ title: '已进入员工视角预览', icon: 'success' })
    this.onShow()
  },

  exitPreview() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    const realRole = wx.getStorageSync('previewRealRole') || 'admin'
    const realUser = Object.assign({}, user, { role: realRole })
    app.globalData.userInfo = realUser
    app.globalData.role = realRole
    app.globalData.previewRole = ''
    wx.setStorageSync('userInfo', realUser)
    wx.removeStorageSync('previewRole')
    wx.removeStorageSync('previewRealRole')
    wx.showToast({ title: '已退出预览', icon: 'success' })
    this.onShow()
  },

  goExport() {
    wx.showLoading({ title: '生成中...' })
    wx.cloud.callFunction({
      name: 'export_report',
      success: (r) => {
        const res = r.result || {}
        if (res.success === false) {
          wx.hideLoading()
          wx.showToast({ title: res.error || '导出失败', icon: 'none' })
          return
        }
        if (!res.fileID) {
          wx.hideLoading()
          wx.showToast({ title: '导出异常', icon: 'error' })
          return
        }
        wx.cloud.downloadFile({
          fileID: res.fileID,
          success: (dl) => {
            wx.hideLoading()
            wx.openDocument({
              filePath: dl.tempFilePath,
              fileType: 'xlsx',
              success: () => wx.showToast({ title: '已打开', icon: 'success' }),
              fail: () => {
                wx.setClipboardData({
                  data: res.fileID,
                  success: () => wx.showToast({ title: 'fileID已复制', icon: 'success' })
                })
              }
            })
          },
          fail: (err) => {
            wx.hideLoading()
            wx.showToast({ title: '下载失败', icon: 'error' })
          }
        })
      },
      fail: (err) => {
        wx.hideLoading()
        wx.showToast({ title: errTitle(err, '导出失败'), icon: 'none' })
      }
    })
  },


  onBackup() {
    wx.showModal({
      title: '开始备份？',
      content: '将把所有数据备份到云存储，可在云开发控制台查看/下载',
      success: (r) => {
        if (!r.confirm) return
        wx.showLoading({ title: '备份中...' })
        wx.cloud.callFunction({
          name: 'backup_data',
          success: (res) => {
            wx.hideLoading()
            const r2 = res.result || {}
            if (r2.success === false) {
              wx.showToast({ title: r2.error || '备份失败', icon: 'none' })
              return
            }
            const BACKUP_NAMES = { orders: '订单', tools: '刀具', instruments: '仪器', instrument_records: '仪器记录', worker_submissions: '工作记录', tool_claims: '刀具申领', leaves: '请假', users: '员工' }
            const counts = (r2.results || []).map(function (x) { return (BACKUP_NAMES[x.collection] || x.collection) + ' ' + x.count + ' 条' }).join('\n')
            const failTxt = (r2.failed || []).length > 0 ? '\n失败集合：' + r2.failed.length + ' 个' : ''
            wx.showModal({
              title: '备份完成',
              content: '日期：' + (r2.date || '') + '\n' + counts + failTxt,
              showCancel: false,
              confirmText: '知道了'
            })
          },
          fail: (err) => {
            wx.hideLoading()
            wx.showToast({ title: errTitle(err, '备份失败'), icon: 'none' })
          }
        })
      }
    })
  },

  logout() {
    wx.showModal({
      title: '确认退出',
      content: '退出后需要重新登录',
      success: (r) => {
        if (r.confirm) {
          wx.removeStorageSync('userInfo')
          app.globalData.userInfo = null
          wx.reLaunch({ url: '/pages/login/login' })
        }
      }
    })
  }
})
