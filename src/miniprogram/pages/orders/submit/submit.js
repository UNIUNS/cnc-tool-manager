const app = getApp()
// 机台表 / 班次表来自厂别配置（母本 src/shared/config.js，同步生成 src/miniprogram/config.js）
const config = require('../../../config')
const MACHINES = config.machines
const { TEMPLATE_RESULT_NOTICE, requestSubscribe } = require('../../../utils/subscribe')
const { errTitle } = require('../../../utils/err')

Page({
  data: {
    orderList: [], selectedOrder: {},
    processOptions: [], selectedProcess: '', selectedProcessText: '', needProcess: false,
    machineList: MACHINES, selectedMachine: '',
    // 班次选项同样来自配置：加一个中班只需改 src/shared/config.js
    shifts: config.shifts,
    totalQty: '', scrapQty: '', workHours: '', shift: 'day',
    photos: [], remark: '', submitting: false
  },

  onLoad(options) {
    const orderNo = options && options.orderNo ? decodeURIComponent(options.orderNo) : ''
    this.loadActiveOrders(orderNo)
  },

  // 小程序端单次查询最多 20 条，自动分批拉取所有活跃订单（最多 200 条）
  loadActiveOrders(orderNo) {
    wx.showLoading({ title: '加载订单...', mask: true })
    const db = wx.cloud.database()
    const PAGE = 20
    const MAX_PAGES = 10
    let page = 0
    const all = []
    const fetchPage = () => {
      db.collection('orders').where({ status: 'active' }).orderBy('created_at', 'desc')
        .skip(page * PAGE).limit(PAGE).get().then(res => {
          const items = res.data || []
          all.push(...items)
          page += 1
          if (items.length === PAGE && page < MAX_PAGES) {
            fetchPage()
            return
          }
          wx.hideLoading()
          this.setData({ orderList: all })
          if (orderNo) {
            const match = all.filter(o => o.order_no === orderNo)
            if (match.length > 0) this.applyOrder(match[0])
          }
        }).catch(() => {
          wx.hideLoading()
          wx.showToast({ title: '订单加载失败', icon: 'none' })
        })
    }
    fetchPage()
  },

  // 按订单工序动态生成工序选项：单项 + "全部工序一起做"（用 + 连接）
  applyOrder(order) {
    const ps = (order.processes && order.processes.length) ? order.processes : []
    const opts = ps.map(name => ({ name: name, value: name }))
    if (ps.length > 1) opts.push({ name: '全部工序一起做', value: ps.join('+') })
    this.setData({
      selectedOrder: order,
      processOptions: opts,
      selectedProcess: '',
      selectedProcessText: '',
      needProcess: ps.length === 0
    })
  },

  onOrderChange(e) { this.applyOrder(this.data.orderList[e.detail.value]) },
  onProcessChange(e) {
    const opt = this.data.processOptions[e.detail.value]
    if (opt) this.setData({ selectedProcess: opt.value, selectedProcessText: opt.name })
  },
  onMachineChange(e) { this.setData({ selectedMachine: this.data.machineList[e.detail.value] }) },
  onTotalQtyInput(e) { this.setData({ totalQty: e.detail.value }) },
  onScrapQtyInput(e) { this.setData({ scrapQty: e.detail.value }) },
  onWorkHoursInput(e) { this.setData({ workHours: e.detail.value }) },
  onShiftChange(e) { this.setData({ shift: e.currentTarget.dataset.shift }) },
  onRemarkInput(e) { this.setData({ remark: e.detail.value }) },

  chooseImage() {
    wx.chooseImage({ count: 4 - this.data.photos.length, sizeType: ['compressed'], sourceType: ['camera', 'album'],
      success: (res) => {
        wx.showLoading({ title: '上传中...' })
        const tasks = res.tempFilePaths.map((p, i) => {
          return wx.cloud.uploadFile({ cloudPath: 'submissions/' + Date.now() + '_' + i + '.jpg', filePath: p })
        })
        Promise.all(tasks).then(results => {
          this.setData({ photos: [...this.data.photos, ...results.map(r => r.fileID)] })
          wx.hideLoading()
        }).catch(() => { wx.hideLoading(); wx.showToast({ title: '上传失败', icon: 'none' }) })
      }
    })
  },

  delPhoto(e) {
    const idx = e.currentTarget.dataset.index
    this.setData({ photos: this.data.photos.filter((_, i) => i !== idx) })
  },

  submitForm() {
    if (app.globalData.previewRole) return wx.showToast({ title: '预览模式不能提交，请退出预览', icon: 'none' })
    const { selectedOrder, selectedProcess, selectedMachine, totalQty, scrapQty, workHours, shift, photos, remark, needProcess } = this.data
    if (!selectedOrder._id) return wx.showToast({ title: '请选择订单', icon: 'none' })
    if (needProcess) return wx.showToast({ title: '该订单未设置工序，请联系管理员', icon: 'none' })
    if (!selectedProcess) return wx.showToast({ title: '请选择工序', icon: 'none' })
    if (!selectedMachine) return wx.showToast({ title: '请选择机台', icon: 'none' })

    const total = parseInt(totalQty)
    const scrap = parseInt(scrapQty) || 0
    const hours = parseFloat(workHours)

    if (!total || total < 1) return wx.showToast({ title: '请输入有效完成数量', icon: 'none' })
    if (!hours || hours < 0.1) return wx.showToast({ title: '请输入有效工时', icon: 'none' })

    // 同步在点击回调内请求订阅（放异步回调里会丢失手势上下文，弹不出授权框）
    requestSubscribe([TEMPLATE_RESULT_NOTICE])

    this.setData({ submitting: true })
    wx.cloud.callFunction({
      name: 'worker_submission',
      data: {
        orderNo: selectedOrder.order_no,
        process: selectedProcess,
        machineNo: selectedMachine,
        totalQty: total,
        scrapQty: scrap,
        workHours: hours,
        shift: shift,
        photos: photos,
        remark: remark
      }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '提交失败', icon: 'none' })
        this.setData({ submitting: false })
        return
      }
      wx.showToast({ title: '提交成功', icon: 'success' })
      this.setData({ totalQty: '', scrapQty: '', workHours: '', shift: 'day', selectedOrder: {}, selectedProcess: '', selectedProcessText: '', selectedMachine: '', photos: [], remark: '', submitting: false })
    }).catch((err) => {
      console.error(err)
      wx.showToast({ title: errTitle(err, '提交失败，请确认云函数已部署'), icon: 'none' })
      this.setData({ submitting: false })
    })
  }
})
