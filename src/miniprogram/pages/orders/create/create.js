const app = getApp()
// 工序预设来自厂别配置（母本 src/shared/config.js → src/miniprogram/config.js）
const PRESET_PROCESSES = require('../../../config').processes

Page({
  data: {
    noPermission: false,
    orderNo: '',
    partName: '',
    totalQty: '',
    processOptions: PRESET_PROCESSES.map(name => ({ name: name, active: false })),
    selectedText: '',
    customProcess: '',
    submitting: false
  },

  onLoad() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      this.setData({ noPermission: true })
    }
  },

  onOrderNoInput(e) { this.setData({ orderNo: e.detail.value }) },
  onPartNameInput(e) { this.setData({ partName: e.detail.value }) },
  onTotalQtyInput(e) { this.setData({ totalQty: e.detail.value }) },
  onCustomProcessInput(e) { this.setData({ customProcess: e.detail.value }) },

  refreshSelectedText() {
    const names = this.data.processOptions.filter(p => p.active).map(p => p.name)
    this.setData({ selectedText: names.join('、') })
  },

  toggleProcess(e) {
    const name = e.currentTarget.dataset.name
    const list = this.data.processOptions.map(p => {
      if (p.name !== name) return p
      return { name: p.name, active: !p.active }
    })
    this.setData({ processOptions: list })
    this.refreshSelectedText()
  },

  addCustomProcess() {
    const name = (this.data.customProcess || '').trim()
    if (!name) return wx.showToast({ title: '请输入工序名称', icon: 'none' })
    if (name.indexOf('+') >= 0) return wx.showToast({ title: '工序名不能包含 +', icon: 'none' })
    const list = this.data.processOptions
    if (list.some(p => p.name === name)) {
      this.setData({
        processOptions: list.map(p => p.name === name ? { name: name, active: true } : p),
        customProcess: ''
      })
      this.refreshSelectedText()
      return
    }
    this.setData({ processOptions: [...list, { name: name, active: true }], customProcess: '' })
    this.refreshSelectedText()
  },

  submitOrder() {
    const { orderNo, partName, totalQty } = this.data
    if (!orderNo) return wx.showToast({ title: '请输入订单号', icon: 'none' })
    if (!partName) return wx.showToast({ title: '请输入工件名称', icon: 'none' })

    const qty = parseInt(totalQty)
    if (!qty || qty < 1) return wx.showToast({ title: '请输入有效数量', icon: 'none' })

    const processes = this.data.processOptions.filter(p => p.active).map(p => p.name)
    if (processes.length === 0) return wx.showToast({ title: '请至少选择一个工序', icon: 'none' })

    this.setData({ submitting: true })

    // 订单创建走 order_admin 云函数，由服务端校验权限 + 查重（前端只做提示，不做安全边界）
    wx.cloud.callFunction({
      name: 'order_admin',
      data: {
        action: 'createOrder',
        orderNo: orderNo,
        partName: partName,
        totalQty: qty,
        processes: processes
      }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '创建失败', icon: 'none' })
        this.setData({ submitting: false })
        return
      }
      wx.showToast({ title: '订单创建成功', icon: 'success' })
      this.setData({ orderNo: '', partName: '', totalQty: '', processOptions: PRESET_PROCESSES.map(name => ({ name: name, active: false })), selectedText: '', customProcess: '', submitting: false })
      setTimeout(() => wx.navigateBack(), 1000)
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: '创建失败，请确认 order_admin 已部署', icon: 'none' })
      this.setData({ submitting: false })
    })
  }
})
