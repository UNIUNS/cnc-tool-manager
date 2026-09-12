App({
  globalData: { userInfo: null, role: null, openid: '', previewRole: '', pendingScene: '' },
  onLaunch() {
    // 云环境 ID 来自厂别配置（src/shared/config.js → src/miniprogram/config.js），换环境只改配置
    wx.cloud.init({ env: require('./config').cloudEnv, traceUser: true })
    // 小程序码 scene（未发布正式版时 page 无法自定义，扫码默认进首页，这里捕获 scene 交给首页跳转）
    try {
      const launch = wx.getLaunchOptionsSync()
      const qs = launch.query || {}
      const scene = decodeURIComponent(qs.scene || '')
      if (/^[0-9a-fA-F]{24,32}$/.test(scene)) this.globalData.pendingScene = scene
      console.log('[scan] launch query', JSON.stringify(qs), 'scene=', scene)
    } catch (e) {}
    const u = wx.getStorageSync('userInfo')
    const pv = wx.getStorageSync('previewRole') || ''
    this.globalData.previewRole = pv
    if (u) {
      // 预览模式：界面角色按预览角色显示（真实角色在数据库，login 同步会还原）
      const ui = Object.assign({}, u)
      if (pv) ui.role = pv
      this.globalData.userInfo = ui
      this.globalData.role = ui.role
      // 静默同步真实角色（以数据库 users.role 为准，覆盖历史“本地假切换”的残留）
      wx.cloud.callFunction({
        name: 'login',
        data: {},
        success: (r) => {
          const result = r.result || {}
          // 启动时的静默同步，失败不打扰用户；但必须中断，避免把失败结果写进本地缓存
          if (result.success === false || !result.openid) return
          const merged = Object.assign({}, ui, {
            openid: result.openid,
            name: result.name || ui.name || '',
            employeeNo: result.employee_no || ui.employeeNo || '',
            avatarUrl: result.avatar || ui.avatarUrl || '',
            role: result.role || ui.role || 'worker',
            modules: pv ? null : (result.modules || null),
            work: !!result.work
          })
          if (pv) merged.role = pv
          this.globalData.userInfo = merged
          this.globalData.role = merged.role
          wx.setStorageSync('userInfo', merged)
        },
        fail: () => {}
      })
    }
  }
})
