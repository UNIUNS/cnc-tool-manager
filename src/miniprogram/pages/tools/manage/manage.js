const app = getApp()

Page({
  data: {
    noPermission: false,
    isEditing: false,
    editingId: '',
    code: '',
    name: '',
    spec: '',
    stock: '',
    safeStock: '',
    unit: '',
    location: ''
    ,claimTypes: []
    ,canClaim: false
    ,canBorrow: false
    ,canExchange: false
  },

  onLoad(options) {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      this.setData({ noPermission: true })
      return
    }
    if (options.id) {
      this.loadTool(options.id)
    }
  },

  loadTool(id) {
    wx.cloud.database().collection('tools').doc(id).get().then(res => {
      const t = res.data
      this.setData({
        isEditing: true,
        editingId: id,
        code: t.code || '',
        name: t.name || '',
        spec: t.spec || '',
        stock: String(t.stock || ''),
        safeStock: String(t.safe_stock || ''),
        unit: t.unit || '',
        location: t.location || ''
      })
      this.applyClaimTypes(t.claim_types || [])
    })
  },

  onCodeInput(e) { this.setData({ code: e.detail.value }) },
  onNameInput(e) { this.setData({ name: e.detail.value }) },
  onSpecInput(e) { this.setData({ spec: e.detail.value }) },
  onStockInput(e) { this.setData({ stock: e.detail.value }) },
  onSafeStockInput(e) { this.setData({ safeStock: e.detail.value }) },
  onUnitInput(e) { this.setData({ unit: e.detail.value }) },
  onLocationInput(e) { this.setData({ location: e.detail.value }) },

  onToggleClaimType(e) {
    const type = e.currentTarget.dataset.type
    const claimTypes = this.data.claimTypes.slice()
    const idx = claimTypes.indexOf(type)
    if (idx > -1) claimTypes.splice(idx, 1)
    else claimTypes.push(type)
    this.applyClaimTypes(claimTypes)
  },

  applyClaimTypes(claimTypes) {
    this.setData({
      claimTypes: claimTypes,
      canClaim: claimTypes.indexOf('claim') > -1,
      canBorrow: claimTypes.indexOf('borrow') > -1,
      canExchange: claimTypes.indexOf('exchange') > -1
    })
  },

  submitTool() {
    const { code, name, stock, safeStock } = this.data
    if (!code) return wx.showToast({ title: '请输入刀具编号', icon: 'none' })
    if (!name) return wx.showToast({ title: '请输入刀具名称', icon: 'none' })
    if (!this.data.claimTypes.length) return wx.showToast({ title: '请至少选择一种领用方式', icon: 'none' })

    const stockNum = parseInt(stock)
    const safeStockNum = parseInt(safeStock)
    // 编辑模式下库存不参与提交（后端只更新基础资料，库存靠盘点调整）
    if (!this.data.isEditing) {
      if (!stockNum && stockNum !== 0) return wx.showToast({ title: '请输入有效库存数量', icon: 'none' })
    }
    if (!safeStockNum && safeStockNum !== 0) return wx.showToast({ title: '请输入有效安全库存', icon: 'none' })

    const data = {
      code: this.data.code,
      name: this.data.name,
      spec: this.data.spec,
      safe_stock: safeStockNum,
      unit: this.data.unit || '把',
      location: this.data.location
      ,claim_types: this.data.claimTypes
    }
    // 仅新增时带初始库存与初始状态（编辑时后端不覆盖 stock/status）
    if (!this.data.isEditing) {
      data.stock = stockNum
      data.status = 'active'
    }

    wx.cloud.callFunction({
      name: 'tool_claim_admin',
      data: {
        action: 'saveTool',
        toolId: this.data.isEditing ? this.data.editingId : '',
        tool: data
      }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '保存失败', icon: 'none' })
        return
      }
      wx.showToast({ title: this.data.isEditing ? '修改成功' : '添加成功', icon: 'success' })
      setTimeout(() => wx.navigateBack(), 1000)
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: '操作失败，请确认 tool_claim_admin 已部署', icon: 'none' })
    })
  },

  goBack() { wx.navigateBack() }
})
