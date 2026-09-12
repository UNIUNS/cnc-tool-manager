// 中转页：解析小程序码 scene（id）并跳转到对应详情页
const { resolveAndJump } = require('../../utils/scan')

Page({
  onLoad(options) {
    const scene = decodeURIComponent(options.scene || '')
    const id = scene.trim()
    if (!/^[0-9a-fA-F]{24,32}$/.test(id)) {
      wx.showToast({ title: '无效的二维码', icon: 'none' })
      setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 1200)
      return
    }
    resolveAndJump(id, true)
  }
})
