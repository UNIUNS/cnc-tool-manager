const app = getApp()
const { resolvePhotoUrls } = require('../../../utils/photo')
const { canModule } = require('../../../utils/permission')
const { errTitle } = require('../../../utils/err')

Page({
  data: {
    order: {},
    submissions: [],
    loading: true,
    isAdmin: false,
    showQR: false,
    qrUrl: '',
    updatedAtText: '',
    progress: null
  },

  onLoad(o) {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
this.setData({ isAdmin: user ? user.role !== 'worker' : false, canOrders: canModule(user, 'orders'), work: user ? !!user.work : false })
    if (o.id) this.loadOrder(o.id)
  },

  loadOrder(id) {
    this.setData({ loading: true })
    const db = wx.cloud.database()

    db.collection('orders').doc(id).get().then(res => {
      const order = res.data
      const subQuery = wx.cloud.callFunction({ name: 'worker_submission', data: { action: 'listByOrder', orderNo: order.order_no } })
      const progQuery = wx.cloud.callFunction({ name: 'order_progress', data: { orderId: id } })
      return Promise.all([subQuery, progQuery]).then(([subRes, progRes]) => {
        const p = (progRes.result && progRes.result.success !== false) ? progRes.result : null
        if (p && p.processes) {
          p.process_text = p.processes.map(x => x.name).join('、')
          p.over_text = (p.overList || []).map(x => x.name + ' ' + x.done + '/' + (p.totalQty || 0)).join('、')
        }
        this.setData({
          order: order,
          progress: p,
          loading: false,
          updatedAtText: this.fmtTime(order.updated_at)
        })
        const subs = (subRes.result && subRes.result.list) || []
        return resolvePhotoUrls(subs).then((list) => {
          this.setData({ submissions: list, loading: false })
        })
      })
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: '加载失败', icon: 'none' })
      this.setData({ loading: false })
    })
  },
  goEdit() { wx.navigateTo({ url: '/pages/orders/edit/edit?id=' + this.data.order._id }) },

  fmtTime(t) {
    const d = new Date(t)
    if (isNaN(d.getTime())) return ''
    const p = n => String(n).padStart(2, '0')
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  },

  completeOrder() {
    wx.showModal({
      title: '确认完成',
      content: '标记完成后，员工将不能再对该订单提交记录',
      success: (res) => {
        if (!res.confirm) return
        this.updateOrderStatus('complete')
      }
    })
  },

  goSubmit() {
    wx.navigateTo({ url: '/pages/orders/submit/submit?orderNo=' + encodeURIComponent(this.data.order.order_no) })
  },

  closeOrder() {
    wx.showModal({
      title: '确认关闭',
      content: '关闭后员工将不能再提交该订单记录',
      success: (res) => {
        if (!res.confirm) return
        this.updateOrderStatus('close')
      }
    })
  },

  reopenOrder() {
    wx.showModal({
      title: '重新打开',
      content: '将该订单恢复为进行中，员工可继续提交记录',
      success: (res) => {
        if (!res.confirm) return
        this.updateOrderStatus('reopen')
      }
    })
  },

  // 通过云函数更新订单状态：前端直接改库受权限限制，批量导入的订单没有 _openid 会更新失败
  updateOrderStatus(action) {
    wx.removeStorageSync('orders_cache')
    wx.cloud.callFunction({
      name: 'order_admin',
      data: { action: action, id: this.data.order._id }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '操作失败', icon: 'none' })
        return
      }
      const statusMap = { complete: 'completed', close: 'closed', reopen: 'active' }
      wx.showToast({ title: '操作成功', icon: 'success' })
      this.setData({ 'order.status': statusMap[action] })
    }).catch((err) => wx.showToast({ title: errTitle(err, '操作失败'), icon: 'none' }))
  },

  previewImage(e) {
    wx.previewImage({ urls: [e.currentTarget.dataset.url] })
  }
  ,

  genQR() {
    const order = this.data.order
    if (!order || !order._id) return
    wx.showLoading({ title: '生成中...' })
    wx.cloud.callFunction({
      name: 'qr_code',
      data: { type: 'order', id: order._id }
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
