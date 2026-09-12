const app = getApp()
const { canModule } = require('../../utils/permission')
const PAGE_SIZE = 20

// 转义搜索关键字中的正则特殊字符，避免查询报错或注入
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

Page({
  data: {
    toolList: [],
    filteredList: [],
    stats: { total: 0, lowStock: 0, inStock: 0 },
    loading: true,
    loadingMore: false,
    hasMore: false,
    page: 1,
    isAdmin: false,
    searchWord: ''
  },

  _searchTimer: null,

  onShow() {
    if (this.getTabBar) { this.getTabBar().updateSelected() }
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
this.setData({ isAdmin: user ? user.role !== 'worker' : false, canTools: canModule(user, 'tools'), work: user ? !!user.work : false })
    this.loadData(true)
  },

  onPullDownRefresh() {
    this.loadData(true).then(() => wx.stopPullDownRefresh()).catch(() => wx.stopPullDownRefresh())
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loadingMore) this.loadData(false)
  },

  // 预处理领用方式布尔值（WXML 不支持 indexOf 调用）
  decorateTool(t) {
    const types = t.claim_types || ['claim']
    return Object.assign({}, t, {
      canClaim: types.indexOf('claim') > -1,
      canBorrow: types.indexOf('borrow') > -1,
      canExchange: types.indexOf('exchange') > -1
    })
  },


  // 服务端条件：仅启用状态（搜索走 loadSearchData，避免 RegExp 与 command.or/and 组合在小程序端行为异常）
  buildWhere() {
    return { status: 'active' }
  },

  // 关键字搜索：名称、编号两个字段分别查询（隐式 and），合并去重后按 _id 倒序取前 20
  loadSearchData(reset, kw) {
    const db = wx.cloud.database()
    const reg = db.RegExp({ regexp: escapeRegExp(kw), options: 'i' })
    this.setData({ loading: reset && this.data.toolList.length === 0, loadingMore: false })

    return Promise.all([
      db.collection('tools').where({ status: 'active', name: reg }).orderBy('_id', 'desc').limit(PAGE_SIZE).get(),
      db.collection('tools').where({ status: 'active', code: reg }).orderBy('_id', 'desc').limit(PAGE_SIZE).get()
    ]).then(([a, b]) => {
      const map = {}
      a.data.concat(b.data).forEach(t => { if (t && !map[t._id]) map[t._id] = t })
      const merged = []
      Object.keys(map).forEach(k => merged.push(map[k]))
      merged.sort((x, y) => String(y._id || '').localeCompare(String(x._id || '')))
      const items = merged.map(this.decorateTool)
      const stats = {
        total: items.length,
        lowStock: items.filter(t => t.stock <= t.safe_stock).length,
        inStock: items.filter(t => t.stock > t.safe_stock).length
      }
      this.setData({
        toolList: items,
        filteredList: items,
        stats: stats,
        page: 2,
        hasMore: false,
        loading: false,
        loadingMore: false
      })
    }).catch(err => {
      console.error('搜索刀具失败', err)
      this.setData({ loading: false, loadingMore: false })
      wx.showToast({ title: '搜索失败', icon: 'none' })
    })
  },

  loadData(reset) {
    if (reset === undefined) reset = true
    const db = wx.cloud.database()
    const where = this.buildWhere()
    const page = reset ? 1 : this.data.page
    const kw = (this.data.searchWord || '').trim()
    if (kw) {
      return this.loadSearchData(reset, kw)
    }
    this.setData({
      loading: reset && this.data.toolList.length === 0,
      loadingMore: !reset
    })
    return db.collection('tools')
      .where(where)
      .orderBy('_id', 'desc')
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .get()
      .then(res => {
        const items = res.data.map(this.decorateTool)
        const toolList = reset ? items : this.data.toolList.concat(items)
        // 库存统计按已加载数据计算，刀具超过 20 种后上拉加载会持续刷新
        const stats = {
          total: toolList.length,
          lowStock: toolList.filter(t => t.stock <= t.safe_stock).length,
          inStock: toolList.filter(t => t.stock > t.safe_stock).length
        }
        this.setData({
          toolList: toolList,
          filteredList: toolList,
          stats: stats,
          page: page + 1,
          hasMore: items.length === PAGE_SIZE,
          loading: false,
          loadingMore: false
        })
      })
      .catch(err => {
        console.error('加载刀具失败', err)
        this.setData({ loading: false, loadingMore: false })
        wx.showToast({ title: '加载失败', icon: 'none' })
      })
  },

  onSearch(e) {
    if (this._searchTimer) clearTimeout(this._searchTimer)
    const kw = e.detail.value
    this._searchTimer = setTimeout(() => {
      this.setData({ searchWord: kw })
      this.loadData(true)
    }, 300)
  },

  goClaim() { wx.navigateTo({ url: '/pages/tools/claim/claim' }) },
  goMyClaims() { wx.navigateTo({ url: '/pages/tools/my-claims/my-claims' }) },
  goManage() { wx.navigateTo({ url: '/pages/tools/manage/manage' }) },
  goApproveTab(e) { wx.navigateTo({ url: '/pages/tools/approve/approve?tab=' + e.currentTarget.dataset.tab }) },
  goApproveClaims() { wx.navigateTo({ url: '/pages/tools/approve/approve' }) },
  goDetail(e) { wx.navigateTo({ url: '/pages/tools/detail/detail?id=' + e.currentTarget.dataset.id }) }
})
