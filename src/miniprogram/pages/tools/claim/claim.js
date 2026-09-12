const app = getApp()
const { TEMPLATE_RESULT_NOTICE, requestSubscribe } = require('../../../utils/subscribe')
const { errTitle } = require('../../../utils/err')

Page({
  data: {
    type: 'claim',
    toolList: [],
    toolOptions: [],
    selectedIndex: -1,
    selectedTool: {},
    lockedTool: false,
    quantity: 1,
    purpose: '',
    remark: '',
    oldToolModel: '',
    expectReturnDate: '',
    submitting: false
  },

  onLoad(options) {
    const type = options.type || 'claim'
    this.setData({ type })
    if (options.toolId) {
      this.presetToolId = options.toolId
      this.loadPresetTool(type)
    } else {
      this.loadTools(type)
    }
  },

  // 从刀具详情进入：直接按 ID 加载该刀具并锁定（不依赖列表 where 查询，避免字段不全导致查不到）
  loadPresetTool(type) {
    wx.cloud.database().collection('tools').doc(this.presetToolId).get().then(res => {
      const t = res.data
      const types = t.claim_types || ['claim']
      if (!t || t.status !== 'active' || types.indexOf(type) === -1) {
        // 该刀具不可用或不支持当前领用方式：回退到列表选择
        this.loadTools(type)
        return
      }
      this.setData({
        toolList: [t],
        toolOptions: [t.name + ' (' + t.code + ') 库存:' + t.stock + t.unit],
        selectedIndex: 0,
        selectedTool: t,
        lockedTool: true,
        quantity: 1
      })
    }).catch(() => {
      this.loadTools(type)
    })
  },
  // 加载支持当前领用方式的刀具
  loadTools(type) {
    wx.cloud.database().collection('tools')
      .where({ status: 'active' }).get().then(res => {
        const list = res.data.filter(t => {
          const types = t.claim_types || ['claim']
          return types.indexOf(type) > -1
        })
        if (!list.length) {
          wx.showToast({ title: '没有支持该方式的刀具', icon: 'none' })
        }
        let selectedIndex = -1
        if (this.presetToolId) {
          selectedIndex = list.findIndex(t => t._id === this.presetToolId)
        }
        // 从刀具详情进入：自动锁定该刀具，无需再选择
        const locked = this.presetToolId && selectedIndex > -1
        this.setData({
          toolList: list,
          toolOptions: list.map(t => t.name + ' (' + t.code + ') 库存:' + t.stock + t.unit),
          selectedIndex: selectedIndex,
          selectedTool: selectedIndex > -1 ? list[selectedIndex] : {},
          lockedTool: locked,
          quantity: 1
        })
      }).catch(() => {
        wx.showToast({ title: '加载刀具列表失败', icon: 'none' })
      })
  },

  onTypeChange(e) {
    const type = e.currentTarget.dataset.type
    if (type === this.data.type) return
    this.setData({ type, selectedIndex: -1, selectedTool: {}, oldToolModel: '', expectReturnDate: '' })
    this.loadTools(type)
  },

  onToolChange(e) {
    const idx = e.detail.value
    this.setData({
      selectedIndex: idx,
      selectedTool: this.data.toolList[idx],
      quantity: 1
    })
  },

  onQuantityInput(e) { this.setData({ quantity: parseInt(e.detail.value) || 1 }) },
  onPurposeInput(e) { this.setData({ purpose: e.detail.value }) },
  onRemarkInput(e) { this.setData({ remark: e.detail.value }) },
  onOldToolModelInput(e) { this.setData({ oldToolModel: e.detail.value }) },
  onExpectReturnDateChange(e) { this.setData({ expectReturnDate: e.detail.value }) },

  submitClaim() {
    if (app.globalData.previewRole) return wx.showToast({ title: '预览模式不能提交，请退出预览', icon: 'none' })
    const { type, selectedIndex, selectedTool, quantity, purpose, remark, oldToolModel, expectReturnDate } = this.data
    if (selectedIndex < 0) return wx.showToast({ title: '请选择刀具', icon: 'none' })
    if (!quantity || quantity < 1) return wx.showToast({ title: '请输入有效数量', icon: 'none' })
    if (quantity > selectedTool.stock) return wx.showToast({ title: '库存不足', icon: 'error' })
    if (type === 'exchange' && !oldToolModel) return wx.showToast({ title: '请填写旧刀型号', icon: 'none' })

    // 同步在点击回调内请求订阅（异步后会丢失手势上下文）
    requestSubscribe([TEMPLATE_RESULT_NOTICE])

    this.setData({ submitting: true })

    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')

    wx.cloud.callFunction({
      name: 'tool_claim',
      data: {
        type: type,
        toolId: selectedTool._id,
        toolName: selectedTool.name,
        toolCode: selectedTool.code,
        quantity: quantity,
        purpose: purpose,
        remark: remark,
        oldToolModel: oldToolModel,
        expectReturnDate: expectReturnDate,
        workerId: (user && user.openid) || '',
        workerName: (user && (user.name || user.nickName)) || '员工'
      }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '提交失败', icon: 'none' })
        this.setData({ submitting: false })
        return
      }
      wx.showToast({ title: '提交成功，等待审核', icon: 'success' })
      this.setData({ submitting: false })
      setTimeout(() => wx.navigateBack(), 1000)
    }).catch((err) => {
      console.error(err)
      wx.showToast({ title: errTitle(err, '提交失败'), icon: 'none' })
      this.setData({ submitting: false })
    })
  }
})
