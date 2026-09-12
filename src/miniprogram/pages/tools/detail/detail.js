const app = getApp()
const { canModule } = require('../../../utils/permission')

Page({
  data: {
    tool: {},
    loading: true,
    isAdmin: false,
    canClaim: false,
    canBorrow: false,
    canExchange: false,
    claimTypeText: '',
    showQR: false,
    qrUrl: '',
    loaded: false
  },

  onLoad(o) {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
    this.setData({ isAdmin: user ? user.role !== 'worker' : false, canTools: canModule(user, 'tools'), work: user ? !!user.work : false })
    if (o.id) this.loadTool(o.id)
  },

  onShow() {
    // 从编辑/管理页返回时静默刷新，避免库存等字段显示旧值
    if (this.data.loaded && this.data.tool._id) this.loadTool(this.data.tool._id, true)
  },

  loadTool(id, silent) {
    if (!silent) this.setData({ loading: true })
    wx.cloud.database().collection('tools').doc(id).get().then(res => {
      const t = res.data
      const types = t.claim_types || ['claim']
      const map = { claim: '申领', borrow: '借用', exchange: '以旧换新' }
      const active = t.status === 'active'
      this.setData({
        tool: t,
        isActive: active,
        canClaim: active && types.indexOf('claim') > -1,
        canBorrow: active && types.indexOf('borrow') > -1,
        canExchange: active && types.indexOf('exchange') > -1,
        claimTypeText: active ? types.map(x => map[x]).filter(Boolean).join('、') : '已停用',
        loading: false,
        loaded: true
      })
    }).catch(() => {
      if (silent) return
      wx.showToast({ title: '加载失败', icon: 'none' })
      this.setData({ loading: false })
    })
  },

  goClaim(e) {
    const type = e.currentTarget.dataset.type
    wx.navigateTo({ url: '/pages/tools/claim/claim?type=' + type + '&toolId=' + this.data.tool._id })
  },
  goEdit() {
    wx.navigateTo({ url: '/pages/tools/manage/manage?id=' + this.data.tool._id })
  },

  deleteTool() {
    wx.showModal({
      title: '确认删除',
      content: '确定要删除该刀具吗？',
      success: (res) => {
        if (!res.confirm) return
        wx.cloud.callFunction({
          name: 'tool_claim_admin',
          data: { action: 'deleteTool', toolId: this.data.tool._id }
        }).then((resp) => {
          const r = resp.result || {}
          if (r.success === false) {
            wx.showToast({ title: r.error || '删除失败', icon: 'none' })
            return
          }
          wx.showToast({ title: '已删除', icon: 'success' })
          setTimeout(() => wx.navigateBack(), 1000)
        }).catch(err => {
          console.error(err)
          wx.showToast({ title: '删除失败，请确认 tool_claim_admin 已部署', icon: 'none' })
        })
      }
    })
  }
  ,

  genQR() {
    const tool = this.data.tool
    if (!tool || !tool._id) return
    wx.showLoading({ title: '生成中...' })
    wx.cloud.callFunction({
      name: 'qr_code',
      data: { type: 'tool', id: tool._id }
    }).then((resp) => {
      wx.hideLoading()
      const r = resp.result || {}
      if (r.success === false) {
        console.error('生成二维码失败', r.error)
        return this.showQRErr(r.error || '未知错误')
      }
      this.setData({ qrUrl: r.url || '', showQR: true })
    }).catch(() => {
      wx.hideLoading()
      this.showQRErr('云函数调用失败，请确认 qr_code 已部署（详见控制台）')
    })
  },

  closeQR() { this.setData({ showQR: false }) },
  showQRErr(msg) {
    wx.showModal({ title: '生成失败', content: msg, showCancel: false, confirmText: '知道了' })
  },
  saveQR() {
    const url = this.data.qrUrl
    if (!url) { wx.showToast({ title: '二维码未生成', icon: 'none' }); return }
    wx.showLoading({ title: '保存中...', mask: true })
    wx.getImageInfo({
      src: url,
      success: (info) => {
        wx.saveImageToPhotosAlbum({
          filePath: info.path,
          success: () => { wx.hideLoading(); wx.showToast({ title: '已保存到相册', icon: 'success' }) },
          fail: (err) => {
            wx.hideLoading()
            const msg = (err && err.errMsg) || ''
            if (msg.indexOf('auth') > -1 || msg.indexOf('deny') > -1) {
              wx.showModal({ title: '需要相册权限', content: '请允许保存图片到相册后重试', confirmText: '去设置', cancelText: '取消', success: (r) => { if (r.confirm) wx.openSetting() } })
            } else {
              wx.showToast({ title: '保存失败，可长按图片保存', icon: 'none' })
            }
          }
        })
      },
      fail: () => { wx.hideLoading(); wx.showToast({ title: '图片加载失败，可长按图片保存', icon: 'none' }) }
    })
  },
  noop() {}
})
