const app = getApp()
const { errTitle } = require('../../../utils/err')

Page({
  data: {
    noPermission: false,
    uploading: false,
    importing: false,
    parsed: false,
    errorMsg: '',
    fileID: '',
    list: [],
    errors: [],
    customerOrderNo: '',
    result: null
  },

  onLoad() {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      this.setData({ noPermission: true })
    }
  },

  chooseFile() {
    const self = this
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['xlsx', 'xls'],
      success(res) {
        const file = res.tempFiles[0]
        if (!file) return
        if (file.size > 10 * 1024 * 1024) {
          return wx.showToast({ title: '文件不能超过10MB', icon: 'none' })
        }
        self.setData({ uploading: true, errorMsg: '' })
        // 上传到云存储
        wx.cloud.uploadFile({
          cloudPath: 'imports/order_' + Date.now() + '_' + file.name,
          filePath: file.path
        }).then(uploadRes => {
          // 云函数解析
          wx.cloud.callFunction({
            name: 'import_orders',
            data: { action: 'parse', fileID: uploadRes.fileID }
          }).then(parseRes => {
            const result = parseRes.result || {}
            if (result.success === false) {
              self.setData({ uploading: false })
              wx.showToast({ title: result.error || '解析失败', icon: 'none' })
              return
            }
            self.setData({
              uploading: false,
              fileID: uploadRes.fileID,
              list: result.list || [],
              errors: result.errors || [],
              customerOrderNo: result.customerOrderNo || '',
              parsed: true,
              errorMsg: ''
            })
            if (result.list.length === 0) {
              wx.showToast({ title: '未解析到有效订单数据', icon: 'none' })
            }
          }).catch(err => {
            console.error('解析失败', err)
            self.setData({ uploading: false })
            wx.showToast({ title: errTitle(err, '解析失败，请检查文件格式'), icon: 'none' })
          })
        }).catch(err => {
          console.error('上传失败', err)
          self.setData({ uploading: false })
          wx.showToast({ title: '上传失败', icon: 'error' })
        })
      }
    })
  },

  confirmImport() {
    if (this.data.list.length === 0) {
      return wx.showToast({ title: '没有可导入的数据', icon: 'none' })
    }
    this.setData({ importing: true })
    wx.cloud.callFunction({
      name: 'import_orders',
      data: { action: 'import', orders: this.data.list }
    }).then(res => {
      const result = res.result || {}
      if (result.success === false) {
        this.setData({ importing: false })
        wx.showToast({ title: result.error || '导入失败', icon: 'none' })
        return
      }
      this.setData({ importing: false, result: result })
      wx.showToast({ title: '导入完成', icon: 'success' })
    }).catch(err => {
      console.error('导入失败', err)
      this.setData({ importing: false })
      wx.showToast({ title: errTitle(err, '导入失败'), icon: 'none' })
    })
  },

  reset() {
    this.setData({ parsed: false, list: [], errors: [], fileID: '', errorMsg: '', result: null, customerOrderNo: '' })
  },

  goOrders() {
    wx.switchTab({ url: '/pages/orders/orders' })
  }
})
