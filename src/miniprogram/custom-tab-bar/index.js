Component({
  data: {
    selected: 0,
    list: [
      { pagePath: '/pages/index/index', text: '首页' },
      { pagePath: '/pages/tools/tools', text: '刀具' },
      { pagePath: '/pages/orders/orders', text: '订单' },
      { pagePath: '/pages/instruments/instruments', text: '仪器' },
      { pagePath: '/pages/mine/mine', text: '我的' }
    ]
  },

  lifetimes: {
    attached() { this.updateSelected() }
  },

  pageLifetimes: {
    show() { this.updateSelected() }
  },

  methods: {
    updateSelected() {
      const pages = getCurrentPages()
      const page = pages[pages.length - 1]
      if (!page || !page.route) return
      const url = '/' + page.route
      for (let i = 0; i < this.data.list.length; i++) {
        if (this.data.list[i].pagePath === url) {
          if (this.data.selected !== i) {
            this.setData({ selected: i })
          }
          break
        }
      }
    },

    switchTab(e) {
      const i = e.currentTarget.dataset.index
      this.setData({ selected: i })
      wx.switchTab({ url: this.data.list[i].pagePath })
    }
  }
})
