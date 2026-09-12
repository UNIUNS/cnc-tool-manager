const app = getApp()

const STATUS_OPTIONS = [
  { value: 'in', label: '在库' },
  { value: 'calibrating', label: '校准中' },
  { value: 'scrap', label: '报废' }
]

Page({
  data: {
    noPermission: false,
    isEditing: false,
    editingId: '',
    code: '',
    name: '',
    spec: '',
    status: 'in',
    statusOptions: STATUS_OPTIONS,
    statusText: '在库',
    statusIndex: 0
  },

  onLoad(options) {
    const user = app.globalData.userInfo || wx.getStorageSync('userInfo')
 if (!user || user.role === 'worker') {
      this.setData({ noPermission: true })
      return
    }
    if (options.id) {
      this.loadInstrument(options.id)
    }
  },

  loadInstrument(id) {
    wx.cloud.database().collection('instruments').doc(id).get().then(res => {
      const t = res.data
      const idx = STATUS_OPTIONS.findIndex(o => o.value === (t.status || 'in'))
      const i = idx > -1 ? idx : 0
      this.setData({
        isEditing: true,
        editingId: id,
        code: t.code || '',
        name: t.name || '',
        spec: t.spec || '',
        status: STATUS_OPTIONS[i].value,
        statusIndex: i,
        statusText: STATUS_OPTIONS[i].label
      })
    })
  },

  onCodeInput(e) { this.setData({ code: e.detail.value }) },
  onNameInput(e) { this.setData({ name: e.detail.value }) },
  onSpecInput(e) { this.setData({ spec: e.detail.value }) },

  onStatusChange(e) {
    const idx = Number(e.detail.value)
    this.setData({
      status: STATUS_OPTIONS[idx].value,
      statusIndex: idx,
      statusText: STATUS_OPTIONS[idx].label
    })
  },

  submitInstrument() {
    const { code, name, spec, status, isEditing, editingId } = this.data
    if (!code) return wx.showToast({ title: '请输入仪器编号', icon: 'none' })
    if (!name) return wx.showToast({ title: '请输入仪器名称', icon: 'none' })

    const data = {
      code: code.trim(),
      name: name.trim(),
      spec: spec.trim()
    }
    // 仅新增时带初始状态（编辑时后端不覆盖 status）
    if (!isEditing) data.status = status

    wx.cloud.callFunction({
      name: 'instrument_admin',
      data: {
        action: 'saveInstrument',
        instrumentId: isEditing ? editingId : '',
        instrument: data
      }
    }).then((resp) => {
      const r = resp.result || {}
      if (r.success === false) {
        wx.showToast({ title: r.error || '保存失败', icon: 'none' })
        return
      }
      wx.showToast({ title: isEditing ? '已保存' : '已添加', icon: 'success' })
      setTimeout(() => wx.navigateBack(), 800)
    }).catch(err => {
      console.error(err)
      wx.showToast({ title: '操作失败，请确认 instrument_admin 已部署', icon: 'none' })
    })
  },

  goBack() { wx.navigateBack() }
})
