const app = getApp()
const { canModule } = require('../../utils/permission')
const { errTitle } = require('../../utils/err')
const PAGE_SIZE = 20
// 工序预设来自厂别配置（母本 src/shared/config.js → src/miniprogram/config.js）
const PRESET_PROCESSES = require('../../config').processes

// 转义搜索关键字中的正则特殊字符，避免查询报错或注入
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

Page({
  data: {
    orderList: [],
    filteredList: [],
    stats: { processing: 0, completed: 0, closed: 0 },
    loading: true,
    loadingMore: false,
    hasMore: false,
    page: 1,
    isAdmin: false,
    filterStatus: 'active',
    searchWord: '',
    batchMode: false,
    selectedIds: [],
    processOptions: PRESET_PROCESSES.map(name => ({ name: name, active: false })),
    batchSelectedText: '',
    customProcess: ''
  },

  _searchTimer: null,

  onShow() {
    if (this.getTabBar) { this.getTabBar().updateSelected() }
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
this.setData({ isAdmin: user ? user.role !== 'worker' : false, canOrders: canModule(user, 'orders'), work: user ? !!user.work : false })
    this.loadData(true)
  },

  onPullDownRefresh() {
    this.loadData(true).then(() => wx.stopPullDownRefresh()).catch(() => wx.stopPullDownRefresh())
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loadingMore) this.loadData(false)
  },

  decorate(list) {
    return (list || []).map(o => ({
      ...o,
      process_text: (o.processes && o.processes.length) ? '工序：' + o.processes.join('、') : '',
      need_process: !(o.processes && o.processes.length > 0)
    }))
  },


  // 服务端条件：仅状态筛选（搜索走下面的 loadSearchData，避免 RegExp 与 command.or/and 组合在小程序端行为异常）
  buildWhere() {
    const status = this.data.canOrders ? this.data.filterStatus : 'active'
    return status === 'all' ? {} : { status: status }
  },

  // 关键字搜索：订单号、工件名两个字段分别查询（对象内多字段=隐式 and），结果合并去重后按时间倒序取前 20
  loadSearchData(reset, kw) {
    const db = wx.cloud.database()
    const base = this.buildWhere()
    const reg = db.RegExp({ regexp: escapeRegExp(kw), options: 'i' })
    const statsPromise = reset ? this.loadStats() : Promise.resolve(null)
    this.setData({ loading: reset && this.data.orderList.length === 0, loadingMore: false })

    return Promise.all([
      db.collection('orders').where(Object.assign({}, base, { order_no: reg })).orderBy('created_at', 'desc').limit(PAGE_SIZE).get(),
      db.collection('orders').where(Object.assign({}, base, { part_name: reg })).orderBy('created_at', 'desc').limit(PAGE_SIZE).get()
    ]).then(([a, b]) => {
      const map = {}
      a.data.concat(b.data).forEach(o => { if (o && !map[o._id]) map[o._id] = o })
      const merged = []
      Object.keys(map).forEach(k => merged.push(map[k]))
      merged.sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')))
      const items = this.decorate(merged.slice(0, PAGE_SIZE))
      return statsPromise.then(stats => {
        const patch = {
          orderList: items,
          page: 2,
          hasMore: false,
          loading: false,
          loadingMore: false,
          filteredList: this.applyFilter(items)
        }
        if (stats) patch.stats = stats
        this.setData(patch)
      })
    }).catch(err => {
      console.error('搜索订单失败', err)
      this.setData({ loading: false, loadingMore: false })
      wx.showToast({ title: '搜索失败', icon: 'none' })
    })
  },

  // 统计总数：单独 count，不再全量拉取（管理员三个状态各一次）
  loadStats() {
    const db = wx.cloud.database()
    if (!this.data.canOrders) {
      return db.collection('orders').where({ status: 'active' }).count().then(res => ({
        processing: res.total, completed: 0, closed: 0
      }))
    }
    return Promise.all([
      db.collection('orders').where({ status: 'active' }).count(),
      db.collection('orders').where({ status: 'completed' }).count(),
      db.collection('orders').where({ status: 'closed' }).count()
    ]).then(([a, c, d]) => ({
      processing: a.total, completed: c.total, closed: d.total
    }))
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
      loading: reset && this.data.orderList.length === 0,
      loadingMore: !reset
    })

    const statsPromise = reset ? this.loadStats() : Promise.resolve(null)

    return db.collection('orders')
      .where(where)
      .orderBy('created_at', 'desc')
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .get()
      .then(res => {
        const items = this.decorate(res.data)
        const orderList = reset ? items : this.data.orderList.concat(items)
        return statsPromise.then(stats => {
          const patch = {
            orderList: orderList,
            page: page + 1,
            hasMore: items.length === PAGE_SIZE,
            loading: false,
            loadingMore: false,
            filteredList: this.applyFilter(orderList)
          }
          if (stats) patch.stats = stats
          this.setData(patch)
        })
      })
      .catch(err => {
        console.error('加载订单失败', err)
        this.setData({ loading: false, loadingMore: false })
        wx.showToast({ title: '加载失败', icon: 'none' })
      })
  },

  applyFilter(list) {
    // 查询已在服务端按状态/关键字过滤，这里只补批量勾选标记
    const sel = this.data.selectedIds
    return (list || []).map(o => ({ ...o, selected: sel.indexOf(o._id) >= 0 }))
  },

  onSearch(e) {
    if (this._searchTimer) clearTimeout(this._searchTimer)
    const kw = e.detail.value
    this._searchTimer = setTimeout(() => {
      this.setData({ searchWord: kw })
      this.loadData(true)
    }, 300)
  },

  onFilterTap(e) {
    const status = e.currentTarget.dataset.status
    if (status === this.data.filterStatus) return
    this.setData({ filterStatus: status })
    this.loadData(true)
  },

  // ---- 批量设置工序 ----
  toggleBatchMode() {
    this.setData({
      batchMode: !this.data.batchMode,
      selectedIds: [],
      processOptions: PRESET_PROCESSES.map(name => ({ name: name, active: false })),
      batchSelectedText: '',
      customProcess: ''
    })
    this.refreshSelection()
  },

  refreshSelection() {
    const sel = this.data.selectedIds
    this.setData({ filteredList: this.data.filteredList.map(o => ({ ...o, selected: sel.indexOf(o._id) >= 0 })) })
  },

  goDetail(e) {
    const id = e.currentTarget.dataset.id
    if (this.data.batchMode) {
      const sel = this.data.selectedIds
      const idx = sel.indexOf(id)
      if (idx >= 0) this.setData({ selectedIds: sel.filter(x => x !== id) })
      else this.setData({ selectedIds: [...sel, id] })
      this.refreshSelection()
      return
    }
    wx.navigateTo({ url: '/pages/orders/detail/detail?id=' + id })
  },

  toggleBatchProcess(e) {
    const name = e.currentTarget.dataset.name
    const list = this.data.processOptions.map(p => {
      if (p.name !== name) return p
      return { name: p.name, active: !p.active }
    })
    const names = list.filter(p => p.active).map(p => p.name)
    this.setData({ processOptions: list, batchSelectedText: names.join('、') })
  },

  onBatchCustomInput(e) { this.setData({ customProcess: e.detail.value }) },

  addBatchCustomProcess() {
    const name = (this.data.customProcess || '').trim()
    if (!name) return wx.showToast({ title: '请输入工序名称', icon: 'none' })
    if (name.indexOf('+') >= 0) return wx.showToast({ title: '工序名不能包含 +', icon: 'none' })
    let list = this.data.processOptions
    if (list.some(p => p.name === name)) {
      list = list.map(p => p.name === name ? { name: name, active: true } : p)
    } else {
      list = [...list, { name: name, active: true }]
    }
    const names = list.filter(p => p.active).map(p => p.name)
    this.setData({ processOptions: list, customProcess: '', batchSelectedText: names.join('、') })
  },

  applyBatchProcesses() {
    const ids = this.data.selectedIds
    if (ids.length === 0) return wx.showToast({ title: '请先勾选订单', icon: 'none' })
    const processes = this.data.processOptions.filter(p => p.active).map(p => p.name)
    if (processes.length === 0) return wx.showToast({ title: '请选择工序', icon: 'none' })
    wx.showModal({
      title: '确认设置工序',
      content: '将为 ' + ids.length + ' 个订单设置工序：' + processes.join('、'),
      confirmText: '确认应用',
      cancelText: '再想想',
      success: (res) => {
        if (!res.confirm) return
        wx.cloud.callFunction({
          name: 'order_admin',
          data: { action: 'setProcesses', ids: ids, processes: processes }
        }).then(res => {
          const r = res.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '设置失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已设置 ' + ids.length + ' 个订单', icon: 'none' })
          this.setData({ batchMode: false, selectedIds: [] })
          this.loadData(true)
        }).catch(err => {
          console.error(err)
          wx.showToast({ title: errTitle(err, '设置失败'), icon: 'none' })
        })
      }
    })
  },

  goSubmit() { wx.navigateTo({ url: '/pages/orders/submit/submit' }) },
  goHistory() { wx.navigateTo({ url: '/pages/orders/history/history' }) },
  goApprove() { wx.navigateTo({ url: '/pages/orders/approve/approve' }) },
  goReviewHistory() { wx.navigateTo({ url: '/pages/orders/review-history/review-history' }) },
  goCreateOrder() { wx.navigateTo({ url: '/pages/orders/create/create' }) },
  goImport() { wx.navigateTo({ url: '/pages/orders/import/import' }) }
})
