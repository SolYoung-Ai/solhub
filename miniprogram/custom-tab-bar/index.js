Component({
  data: {
    selected: 0,
    color: '#8a8a8e',
    selectedColor: '#d96a24',
    list: [
      {
        pagePath: '/pages/discover/discover',
        text: '发现',
        icon: '/assets/icons/tab-discover.png',
        selectedIcon: '/assets/icons/tab-discover-active.png',
      },
      {
        pagePath: '/pages/products/products',
        text: '产品',
        icon: '/assets/icons/tab-products.png',
        selectedIcon: '/assets/icons/tab-products-active.png',
      },
      {
        pagePath: '/pages/creators/creators',
        text: '开发者',
        icon: '/assets/icons/tab-creators.png',
        selectedIcon: '/assets/icons/tab-creators-active.png',
      },
      {
        pagePath: '/pages/mine/mine',
        text: '我',
        icon: '/assets/icons/tab-mine.png',
        selectedIcon: '/assets/icons/tab-mine-active.png',
      },
    ],
  },
  methods: {
    switchTab(e) {
      const index = Number(e.currentTarget.dataset.index);
      const path = e.currentTarget.dataset.path;
      if (!path || index === this.data.selected) return;
      wx.switchTab({ url: path });
    },
  },
});
