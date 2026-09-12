// 工序预设来自厂别配置（母本 src/shared/config.js → src/miniprogram/config.js）
const PRESET_PROCESSES = require('../../../config').processes
const { errTitle } = require('../../../utils/err')

Page({
  data: {
    orderId: '', orderNo: '',
    partName: '', drawingNo: '', totalQty: '', unit: '', processRequirement: '',
    dueDate: '', remark: '', customerCode: '',
    processOptions: PRESET_PROCESSES.map(name => ({ name, active: false })),
    customProcess: '', submitting: false, loading: true
  },

  onLoad(options) {
    const id = options && options.id
    if (!id) { wx.showToast({ title: '缺少订单ID', icon: 'none' }); return }
    this.setData({ orderId: id })
    wx.cloud.database().collection('orders').doc(id).get().then(res => {
      const o = res.data || {}
      const exists = Array.isArray(o.processes) ? o.processes : []
      this.setData({
        orderNo: o.order_no || '',
        partName: o.part_name || '',
        drawingNo: o.drawing_no || '',
        totalQty: o.total_qty !== undefined ? String(o.total_qty) : '',
        unit: o.unit || '',
        processRequirement: o.process_requirement || '',
        dueDate: o.due_date || '',
        remark: o.remark || '',
        customerCode: o.customer_code || '',
        processOptions: PRESET_PROCESSES.map(name => ({ name, active: exists.indexOf(name) >= 0 }))
          .concat(exists.filter(n => PRESET_PROCESSES.indexOf(n) === -1).map(name => ({ name, active: true }))),
        loading: false
      })
    }).catch(() => { wx.showToast({ title: '加载失败', icon: 'none' }); this.setData({ loading: false }) })
  },

  onPartNameInput(e) { this.setData({ partName: e.detail.value }) },
  onDrawingNoInput(e) { this.setData({ drawingNo: e.detail.value }) },
  onTotalQtyInput(e) { this.setData({ totalQty: e.detail.value }) },
  onUnitInput(e) { this.setData({ unit: e.detail.value }) },
  onProcessRequirementInput(e) { this.setData({ processRequirement: e.detail.value }) },
  onDueDateInput(e) { this.setData({ dueDate: e.detail.value }) },
  onRemarkInput(e) { this.setData({ remark: e.detail.value }) },
  onCustomerCodeInput(e) { this.setData({ customerCode: e.detail.value }) },
  onCustomProcessInput(e) { this.setData({ customProcess: e.detail.value }) },

  toggleProcess(e) {
    const idx = e.currentTarget.dataset.index
    this.setData({ ['processOptions[' + idx + '].active']: !this.data.processOptions[idx].active })
  },

  addCustomProcess() {
    const name = (this.data.customProcess || '').trim()
    if (!name) return wx.showToast({ title: '请输入工序名', icon: 'none' })
    if (this.data.processOptions.some(p => p.name === name)) return wx.showToast({ title: '工序已存在', icon: 'none' })
    this.setData({ processOptions: [...this.data.processOptions, { name, active: true }], customProcess: '' })
  },

  save() {
    const { orderId, partName, totalQty, processOptions } = this.data
    const qty = parseInt(totalQty, 10)
    const processes = processOptions.filter(p => p.active).map(p => p.name)
    if (!partName.trim()) return wx.showToast({ title: '请填写工件名称', icon: 'none' })
    if (!qty || qty < 1) return wx.showToast({ title: '请输入有效需求数量', icon: 'none' })
    if (processes.length === 0) return wx.showToast({ title: '请至少选择一个工序', icon: 'none' })

    this.setData({ submitting: true })
    wx.cloud.callFunction({
      name: 'order_admin',
      data: {
        action: 'updateOrder',
        id: orderId,
        part_name: partName.trim(),
        drawing_no: this.data.drawingNo.trim(),
        total_qty: qty,
        unit: this.data.unit.trim(),
        process_requirement: this.data.processRequirement.trim(),
        processes: processes,
        due_date: this.data.dueDate.trim(),
        remark: this.data.remark.trim(),
        customer_code: this.data.customerCode.trim()
      }
    }).then(res => {
      const r = res.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '保存失败', icon: 'none' })
        this.setData({ submitting: false })
        return
      }
      wx.showToast({ title: '修改成功', icon: 'success' })
      setTimeout(() => wx.navigateBack(), 600)
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: errTitle(err, '保存失败，请确认云函数已部署'), icon: 'none' })
      this.setData({ submitting: false })
    })
  }
})
