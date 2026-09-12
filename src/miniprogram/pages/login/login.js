const app = getApp()

Page({
  onLogin() {
    wx.showLoading({ title: '登录中...' })

    wx.login({
      success: (res) => {
        if (!res.code) {
          wx.hideLoading()
          return wx.showToast({ title: '登录失败', icon: 'error' })
        }

        wx.cloud.callFunction({
          name: 'login',
          data: { code: res.code },
          success: (resp) => {
            const result = resp.result || {}
            wx.hideLoading()
            // 云函数失败时必须中断：否则 result.role 缺省为 worker，会把失败当成"以员工身份登录成功"
            if (result.success === false || !result.openid) {
              wx.showToast({ title: result.error || '登录失败，请重试', icon: 'none' })
              return
            }
            if (result.disabled) {
              wx.showModal({
                title: '账号已停用',
                content: '你的账号已被停用，如有疑问请联系管理员。',
                showCancel: false
              })
              return
            }
            const user = {
              openid: result.openid,
              nickName: result.nickName || '微信用户',
              name: result.name || '',
              employeeNo: result.employee_no || '',
              avatarUrl: result.avatar || '',
              role: result.role || 'worker',
              modules: result.modules || null,
              work: !!result.work,
              isNew: !!result.isNew
            }
            app.globalData.userInfo = user
            wx.setStorageSync('userInfo', user)

            let msg = result.isNew ? '账号创建成功' : '登录成功'
            if (result.isFirstAdmin) msg = '你是首位用户，已自动设为管理员'
            wx.showToast({ title: msg, icon: 'success' })
            setTimeout(() => {
              // 未填写姓名/工号时，先去完善资料
              if (!user.name || !user.employeeNo) {
                wx.reLaunch({ url: '/pages/profile/profile' })
              } else {
                wx.reLaunch({ url: '/pages/index/index' })
              }
            }, 500)
          },
          fail: (err) => {
            console.error('登录失败', err)
            wx.hideLoading()
            wx.showToast({ title: '登录失败，请重试', icon: 'error' })
          }
        })
      },
      fail: () => {
        wx.hideLoading()
        wx.showToast({ title: '网络异常', icon: 'error' })
      }
    })
  }
})
