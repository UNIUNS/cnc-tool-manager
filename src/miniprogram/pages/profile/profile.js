const app = getApp()
const { errTitle } = require('../../utils/err')

Page({
  data: {
    name: '',
    employeeNo: '',
    avatarTemp: '',
    avatarUrl: '',
    saving: false
  },

  onLoad() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    if (user) {
      this.setData({
        name: user.name || '',
        employeeNo: user.employeeNo || '',
        avatarUrl: user.avatarUrl || ''
      })
    }
  },

  onChooseAvatar(e) {
    this.setData({ avatarTemp: e.detail.avatarUrl })
  },

  onNameInput(e) { this.setData({ name: e.detail.value }) },
  onEmployeeNoInput(e) { this.setData({ employeeNo: e.detail.value }) },

  save() {
    const name = (this.data.name || '').trim()
    const employeeNo = (this.data.employeeNo || '').trim()
    if (!name) return wx.showToast({ title: '请输入姓名', icon: 'none' })
    if (!employeeNo) return wx.showToast({ title: '请输入工号', icon: 'none' })

    this.setData({ saving: true })
    wx.showLoading({ title: '保存中...' })

    const finish = (avatar) => {
      let saveFailed = false
      wx.cloud.callFunction({
        name: 'update_profile',
        data: { name: name, employeeNo: employeeNo, avatar: avatar || '' }
      }).then((saveResp) => {
        const sr = saveResp.result || {}
        if (sr.success === false) {
          // 保存失败：不再往下走，否则会接着提示"保存成功"
          saveFailed = true
          wx.showToast({ title: sr.error || '保存失败', icon: 'none' })
          return null
        }
        // 同步一次 login：把 cloud:// 头像转成可显示的临时链接（首页 image 不能直接用 cloud://）
        // 这里 login 失败**不影响**"资料已保存"这一事实，只记日志——属有意忽略，不是漏判
        return wx.cloud.callFunction({ name: 'login', data: {} }).then((lr) => {
          const lres = (lr && lr.result) || {}
          if (lres.success === false) {
            console.warn('资料已保存，但同步登录信息失败：', lres.error)
            return null
          }
          return lr
        }).catch(() => null)
      }).then((resp) => {
        if (saveFailed) {
          wx.hideLoading()
          this.setData({ saving: false })
          return
        }
        const result = (resp && resp.result) || {}
        const user = app.globalData.userInfo || wx.getStorageSync('userInfo') || {}
        user.name = result.name || name
        user.employeeNo = result.employee_no || employeeNo
        if (result.avatar) user.avatarUrl = result.avatar
        else if (avatar) user.avatarUrl = avatar
        if (result.role) user.role = result.role
        if (result.modules) user.modules = result.modules
        user.work = !!result.work
        app.globalData.userInfo = user
        wx.setStorageSync('userInfo', user)
        wx.hideLoading()
        this.setData({ saving: false })
        wx.showToast({ title: '保存成功', icon: 'success' })
        setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 500)
      }).catch((err) => {
        console.error('保存失败', err)
        wx.hideLoading()
        this.setData({ saving: false })
        wx.showToast({ title: errTitle(err, '保存失败，请重试'), icon: 'none' })
      })
    }

    if (this.data.avatarTemp) {
      // 新头像上传到云存储，得到永久 fileID
      const ext = (this.data.avatarTemp.split('.').pop() || 'jpg').toLowerCase()
      wx.cloud.uploadFile({
        cloudPath: 'avatars/' + Date.now() + '_' + Math.floor(Math.random() * 10000) + '.' + ext,
        filePath: this.data.avatarTemp
      }).then((up) => {
        finish(up.fileID)
      }).catch((err) => {
        console.error('头像上传失败', err)
        wx.hideLoading()
        this.setData({ saving: false })
        wx.showToast({ title: '头像上传失败', icon: 'none' })
      })
    } else {
      finish(this.data.avatarUrl)
    }
  }
})
