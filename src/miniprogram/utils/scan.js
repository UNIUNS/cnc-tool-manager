// 扫码跳转公共逻辑：scene/id 是订单或刀具或仪器的 _id（24 或 32 位 hex）
// 小程序码 scene 上限 32 字符，无法带类型前缀，类型靠查库识别（先订单，再刀具，再仪器）
function resolveAndJump(id, replace) {
  const db = wx.cloud.database()
  const go = (url) => {
    if (replace) wx.redirectTo({ url: url })
    else wx.navigateTo({ url: url })
  }
  const fail = () => {
    wx.showToast({ title: '未找到对应记录', icon: 'none' })
    setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 1200)
  }
  db.collection('orders').doc(id).get().then(() => {
    go('/pages/orders/detail/detail?id=' + id)
  }).catch(() => {
    db.collection('tools').doc(id).get().then(() => {
      go('/pages/tools/detail/detail?id=' + id)
    }).catch(() => {
      db.collection('instruments').doc(id).get().then(() => {
        wx.switchTab({ url: '/pages/instruments/instruments' })
      }).catch(fail)
    })
  })
}

module.exports = { resolveAndJump }
