const app = getApp()
const CACHE_KEY = 'index_cache'
const { resolveAndJump } = require('../../utils/scan')
const { canModule } = require('../../utils/permission')
const { errTitle } = require('../../utils/err')
const CACHE_TTL = 30000
const TAB_PAGES = ['/pages/index/index', '/pages/tools/tools', '/pages/orders/orders', '/pages/mine/mine']

const EMPTY_STATS = { tools: 0, orders: 0, pending: 0, done: 0, todaySubmit: 0, lowStockCount: 0 }

Page({
  data: {
    userName: '', employeeNo: '', avatarUrl: '', roleName: '', isAdmin: false,
    stats: EMPTY_STATS,
    lowStockTools: [], pendingList: [], monthly: null
  },

  onShow() {
    if (this.getTabBar) { this.getTabBar().updateSelected() }
    // 扫码进入：取 app 捕获的 scene / 登录前暂存，跳转对应详情页
    let pendingScene = app.globalData.pendingScene || ''
    app.globalData.pendingScene = ''
    const storedScene = wx.getStorageSync('pendingScene')
    if (storedScene) { wx.removeStorageSync('pendingScene'); pendingScene = pendingScene || storedScene }
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    if (!user) {
      if (pendingScene) wx.setStorageSync('pendingScene', pendingScene)
      return wx.redirectTo({ url: '/pages/login/login' })
    }
    if (pendingScene) setTimeout(() => resolveAndJump(pendingScene, false), 300)
    console.log('[scan] pendingScene=', pendingScene)
 const roleMap = { worker: '车间员工', admin: '管理员', super_admin: '超级管理员' }
    this.setData({
      userName: user.name || user.nickName || '员工',
      employeeNo: user.employeeNo || '',
      avatarUrl: user.avatarUrl || '',
      roleName: roleMap[user.role] || '员工',
      isAdmin: user.role !== 'worker',
      canOrders: canModule(user, 'orders'),
      canTools: canModule(user, 'tools'),
      canInstruments: canModule(user, 'instruments'),
      canLeaves: canModule(user, 'leaves'),
      work: !!user.work
    })
    this.loadStats()
  },

  loadStats() {
    const previewing = app.globalData.previewRole === 'worker'
    const cacheKey = previewing ? CACHE_KEY + '_worker' : CACHE_KEY
    const cached = wx.getStorageSync(cacheKey)
    if (cached) {
      this.setData({ stats: cached.stats, lowStockTools: cached.lowStock, pendingList: cached.pendingList || [], monthly: cached.monthly || null })
      // 始终后台刷新一次，避免编辑后返回显示旧数据
    }
    wx.cloud.callFunction({
      name: 'dashboard',
      data: previewing ? { previewAsWorker: true } : {}
    }).then(res => {
      const r = res.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '首页数据加载失败', icon: 'none' })
        return
      }
      this.setData({
        stats: r.stats || EMPTY_STATS,
        lowStockTools: r.lowStockTools || [],
        pendingList: r.pendingList || [],
        monthly: r.monthly || null
      })
      wx.setStorageSync(cacheKey, {
        stats: this.data.stats,
        lowStock: this.data.lowStockTools,
        pendingList: this.data.pendingList,
        monthly: this.data.monthly,
        time: Date.now()
      })
    }).catch(err => {
      console.error('首页数据加载失败', err)
      wx.showToast({ title: errTitle(err, '首页数据加载失败'), icon: 'none' })
    })
  },

  goTools() { wx.switchTab({ url: '/pages/tools/tools' }) },
  goToolDetail(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return wx.showToast({ title: '找不到刀具', icon: 'none' })
    wx.navigateTo({ url: '/pages/tools/detail/detail?id=' + id })
  },
  goOrders() { wx.switchTab({ url: '/pages/orders/orders' }) },
  scanQR() {
    wx.scanCode({
      onlyFromCamera: false,
      success: (res) => {
        const result = (res.result || '').trim()
        // 1) 裸 id（普通二维码内容，直接查库识别类型）
        if (/^[0-9a-fA-F]{24,32}$/.test(result)) return resolveAndJump(result, false)
        // 2) path 带 scene 参数（如 pages/index/index?scene=xxx）
        const sceneMatch = /scene=([^&\s]+)/.exec(result)
        if (sceneMatch) {
          const scene = decodeURIComponent(sceneMatch[1])
          if (/^[0-9a-fA-F]{24,32}$/.test(scene)) return resolveAndJump(scene, false)
        }
        const m = /^([oti])(.+)$/.exec(result)
        if (m) {
          const id = m[2]
          if (m[1] === 'o') return wx.navigateTo({ url: '/pages/orders/detail/detail?id=' + id })
          if (m[1] === 't') return wx.navigateTo({ url: '/pages/tools/detail/detail?id=' + id })
          return wx.switchTab({ url: '/pages/instruments/instruments' })
        }
        const p = /pages\/[^?\s]+(\?[^\s]*)?/.exec(result)
        if (p) return wx.navigateTo({ url: decodeURIComponent(p[0]) })
        // 3) 小程序码短链：小程序内扫不到 scene，必须用微信扫一扫打开
        if (/weixin:\/\/dl\/business|servicewechat\.com/.test(result)) {
          return wx.showToast({ title: '小程序码请用微信扫一扫打开', icon: 'none' })
        }
        wx.showToast({ title: '请扫描订单/刀具/仪器的专属码', icon: 'none' })
      },
      fail: () => {}
    })
  },
  goPage(e) {
    const url = e.currentTarget.dataset.url
    if (TAB_PAGES.includes(url)) { wx.switchTab({ url: url }) }
    else { wx.navigateTo({ url: url }) }
  }
})
