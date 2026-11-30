(function () {
  const DICT = {
    'zh-CN': {
      title: '插件管理',
      subtitle: '管理 Antigravity 已安装插件与内置插件的启用状态、组件详情及本地目录',
      liveBadge: '实时热切换',
      fallbackBadge: '离线模式（需重启）',
      installEntryTitle: '安装第三方插件',
      installEntrySub: '支持 npm 包、Git 仓库、压缩包和本地目录',
      searchPlaceholder: '搜索插件名称、目录、描述或组件...',
      filterAll: '全部',
      filterEnabled: '已启用',
      filterDisabled: '已停用',
      refresh: '刷新',
      groupUser: '用户与市场插件',
      groupDesktop: '桌面端增强组件',
      groupBuiltin: '内置插件',
      pinTip: '固定到左侧边栏',
      unpinTip: '取消固定到左侧边栏',
      pinnedToast: '已固定到左侧边栏',
      unpinnedToast: '已取消固定到左侧边栏',
      builtinTag: '内置',
      desktopTag: '桌面端',
      builtinCannotDelete: '内置插件不可卸载',
      selfFooterTitle: '卸载 agy-plugins-mgr',
      selfFooterDesc: '移除本插件管理器及其 Sidecar 服务；卸载后管理入口将自动关闭，不会影响其他已安装插件。',
      selfUninstallBtn: '卸载 agy-plugins-mgr',
      selfModalTitle: '确认卸载 agy-plugins-mgr？',
      selfModalDesc: '卸载后将移除本插件管理器并关闭当前管理入口（不会影响你已安装的其他 Antigravity 插件）。请确认是否继续：',
      selfConfirmCountdown: '确认卸载 ({s}s)',
      selfConfirmNow: '确认卸载',
      selfUninstalling: '正在卸载…',
      selfUninstalledOk: '已卸载 agy-plugins-mgr，重启 Antigravity 后完全清理。',
      openDir: '打开目录',
      details: '详情',
      collapse: '收起',
      uninstall: '卸载插件',
      confirmDeleteText: '确认卸载？',
      confirmUninstall: '确认卸载',
      cancel: '取消',
      empty: '没有匹配的插件',
      loading: '正在加载插件列表…',
      dirIdLabel: '目录标识',
      pathLabel: '安装路径',
      componentsLabel: '包含组件',
      componentsNone: '无扩展组件',
      compSkills: '技能',
      compAgents: '代理',
      compRules: '规则',
      compHooks: 'Hooks',
      compMcp: 'MCP',
      compSidecars: 'Sidecar',
      toggledLive: '已实时切换插件状态',
      toggledRestart: '已写入配置，重启 Antigravity 后生效',
      toggledRecommendRestart: '已切换状态（包含 Sidecar/MCP，建议重启客户端确保生效）',
      deletedOk: '已卸载插件',
      refreshedToast: '已刷新插件列表',
      modalTitle: '安装第三方插件',
      modalDesc: '输入插件的 npm 包名、Git 仓库地址、压缩包或本地目录路径。',
      sourceLabel: '插件来源',
      sourcePlaceholder: '例如：owner/my-agy-plugin、@scope/pkg 或本地目录路径',
      browseDir: '选择目录',
      registryLabel: '安装源',
      regOfficial: 'npm 官方源（默认）',
      regCn: '中国大陆镜像源（npmmirror / gh-proxy）',
      regCustom: '自定义地址（自动读取 ~/.npmrc）',
      customRegPlaceholder: 'https://registry.example.com/',
      installWarn: '请确认插件来源可信。安装目录需包含 plugin.json 或 skills / agents / rules / mcp_config.json / hooks.json / sidecars。',
      installSubmit: '安装',
      installing: '正在安装…',
      installOkLive: '安装成功并已热加载',
      installOkRestart: '安装成功，重启 Antigravity 后生效'
    },
    'zh-TW': {
      title: '外掛管理',
      subtitle: '管理 Antigravity 已安裝外掛與內建外掛的啟用狀態、元件詳情及本機目錄',
      liveBadge: '即時熱切換',
      fallbackBadge: '離線模式（需重啟）',
      installEntryTitle: '安裝第三方外掛',
      installEntrySub: '支援 npm 套件、Git 倉庫、壓縮檔與本機目錄',
      searchPlaceholder: '搜尋外掛名稱、目錄、描述或元件...',
      filterAll: '全部',
      filterEnabled: '已啟用',
      filterDisabled: '已停用',
      refresh: '重新整理',
      groupUser: '使用者與市集外掛',
      groupDesktop: '桌面端增強元件',
      groupBuiltin: '內建外掛',
      pinTip: '釘選到左側邊欄',
      unpinTip: '取消釘選到左側邊欄',
      pinnedToast: '已釘選到左側邊欄',
      unpinnedToast: '已取消釘選到左側邊欄',
      builtinTag: '內建',
      desktopTag: '桌面端',
      builtinCannotDelete: '內建外掛不可解除安裝',
      selfFooterTitle: '解除安裝 agy-plugins-mgr',
      selfFooterDesc: '移除本外掛管理器及其 Sidecar 服務；解除安裝後管理入口將自動關閉，不會影響其他已安裝外掛。',
      selfUninstallBtn: '解除安裝 agy-plugins-mgr',
      selfModalTitle: '確認解除安裝 agy-plugins-mgr？',
      selfModalDesc: '解除安裝後將移除本外掛管理器並關閉目前管理入口（不會影響其他已安裝的 Antigravity 外掛）。請確認是否繼續：',
      selfConfirmCountdown: '確認解除安裝 ({s}s)',
      selfConfirmNow: '確認解除安裝',
      selfUninstalling: '正在解除安裝…',
      selfUninstalledOk: '已解除安裝 agy-plugins-mgr，重啟 Antigravity 後完全清理。',
      openDir: '開啟目錄',
      details: '詳情',
      collapse: '收起',
      uninstall: '解除安裝',
      confirmDeleteText: '確認解除安裝？',
      confirmUninstall: '確認解除安裝',
      cancel: '取消',
      empty: '沒有符合的外掛',
      loading: '正在載入外掛列表…',
      dirIdLabel: '目錄標識',
      pathLabel: '安裝路徑',
      componentsLabel: '包含元件',
      componentsNone: '無擴充元件',
      compSkills: '技能',
      compAgents: '代理',
      compRules: '規則',
      compHooks: 'Hooks',
      compMcp: 'MCP',
      compSidecars: 'Sidecar',
      toggledLive: '已即時切換外掛狀態',
      toggledRestart: '已寫入設定，重啟 Antigravity 後生效',
      toggledRecommendRestart: '已切換狀態（含 Sidecar/MCP，建議重啟用戶端確保生效）',
      deletedOk: '已解除安裝外掛',
      refreshedToast: '已重新整理外掛列表',
      modalTitle: '安裝第三方外掛',
      modalDesc: '輸入外掛的 npm 套件名、Git 倉庫位址、壓縮檔或本機目錄路徑。',
      sourceLabel: '外掛來源',
      sourcePlaceholder: '例如：owner/my-agy-plugin、@scope/pkg 或本機目錄路徑',
      browseDir: '選擇目錄',
      registryLabel: '安裝源',
      regOfficial: 'npm 官方源（預設）',
      regCn: '中國大陸鏡像源（npmmirror / gh-proxy）',
      regCustom: '自訂位址（自動讀取 ~/.npmrc）',
      customRegPlaceholder: 'https://registry.example.com/',
      installWarn: '請確認外掛來源可信。安裝目錄需包含 plugin.json 或 skills / agents / rules / mcp_config.json / hooks.json / sidecars。',
      installSubmit: '安裝',
      installing: '正在安裝…',
      installOkLive: '安裝成功並已熱載入',
      installOkRestart: '安裝成功，重啟 Antigravity 後生效'
    },
    en: {
      title: 'Plugins Manager',
      subtitle: 'Manage installed and built-in Antigravity plugins, component details, and local folders',
      liveBadge: 'Live Toggle',
      fallbackBadge: 'Offline (Restart Required)',
      installEntryTitle: 'Install Third-Party Plugin',
      installEntrySub: 'Supports npm packages, Git repositories, archives, and local folders',
      searchPlaceholder: 'Search by name, directory, description, or component...',
      filterAll: 'All',
      filterEnabled: 'Enabled',
      filterDisabled: 'Disabled',
      refresh: 'Refresh',
      groupUser: 'Installed Plugins',
      groupDesktop: 'Desktop Extensions',
      groupBuiltin: 'Built-in Plugins',
      pinTip: 'Pin to left sidebar',
      unpinTip: 'Unpin from left sidebar',
      pinnedToast: 'Pinned to left sidebar',
      unpinnedToast: 'Unpinned from left sidebar',
      builtinTag: 'Built-in',
      desktopTag: 'Desktop',
      builtinCannotDelete: 'Built-in plugins cannot be uninstalled',
      selfFooterTitle: 'Uninstall agy-plugins-mgr',
      selfFooterDesc: 'Remove this Plugins Manager and its Sidecar service. Other installed Antigravity plugins remain untouched.',
      selfUninstallBtn: 'Uninstall agy-plugins-mgr',
      selfModalTitle: 'Uninstall agy-plugins-mgr?',
      selfModalDesc: 'This will remove Plugins Manager and close this view (your other Antigravity plugins will not be affected). Continue?',
      selfConfirmCountdown: 'Confirm Uninstall ({s}s)',
      selfConfirmNow: 'Confirm Uninstall',
      selfUninstalling: 'Uninstalling…',
      selfUninstalledOk: 'agy-plugins-mgr uninstalled. Restart Antigravity to finish cleanup.',
      openDir: 'Open Folder',
      details: 'Details',
      collapse: 'Hide',
      uninstall: 'Uninstall',
      confirmDeleteText: 'Confirm?',
      confirmUninstall: 'Uninstall',
      cancel: 'Cancel',
      empty: 'No matching plugins',
      loading: 'Loading plugins…',
      dirIdLabel: 'Directory ID',
      pathLabel: 'Install Path',
      componentsLabel: 'Components',
      componentsNone: 'No extension components',
      compSkills: 'Skills',
      compAgents: 'Agents',
      compRules: 'Rules',
      compHooks: 'Hooks',
      compMcp: 'MCP',
      compSidecars: 'Sidecar',
      toggledLive: 'Plugin state updated live',
      toggledRestart: 'Saved to config.json; restart Antigravity to apply',
      toggledRecommendRestart: 'State toggled (contains Sidecar/MCP; restart recommended)',
      deletedOk: 'Plugin uninstalled',
      refreshedToast: 'Plugin list refreshed',
      modalTitle: 'Install Third-Party Plugin',
      modalDesc: 'Enter an npm package name, Git repository URL, archive path, or local folder path.',
      sourceLabel: 'Plugin Source',
      sourcePlaceholder: 'e.g. owner/my-agy-plugin, @scope/pkg, or local folder path',
      browseDir: 'Browse',
      registryLabel: 'Registry',
      regOfficial: 'npm Official (Default)',
      regCn: 'China Mirror (npmmirror / gh-proxy)',
      regCustom: 'Custom Registry (uses ~/.npmrc)',
      customRegPlaceholder: 'https://registry.example.com/',
      installWarn: 'Make sure the plugin source is trusted. Directory must contain plugin.json or skills / agents / rules / mcp_config.json / hooks.json / sidecars.',
      installSubmit: 'Install',
      installing: 'Installing…',
      installOkLive: 'Installed and activated live',
      installOkRestart: 'Installed; restart Antigravity to activate'
    }
  };

  function normalizeClientLang(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s) return '';
    if (s === 'zh-tw' || s === 'zh-hk' || s === 'zh-mo' || s.startsWith('zh-hant')) return 'zh-TW';
    if (s === 'zh' || s === 'zh-cn' || s === 'zh-sg' || s.startsWith('zh-hans') || s.startsWith('zh-')) return 'zh-CN';
    if (s === 'en' || s.startsWith('en-')) return 'en';
    return '';
  }

  function detectClientLang() {
    const candidates = [];
    try {
      const docLang = typeof document !== 'undefined' ? document.documentElement?.getAttribute?.('lang') || document.documentElement?.lang : '';
      if (docLang) candidates.push(docLang);
    } catch {}
    try {
      if (typeof navigator !== 'undefined') {
        if (navigator.language) candidates.push(navigator.language);
        if (Array.isArray(navigator.languages)) candidates.push(...navigator.languages);
      }
    } catch {}
    for (const c of candidates) {
      const matched = normalizeClientLang(c);
      if (matched) return matched;
    }
    return 'en';
  }

  window.__AgyPluginsI18n = {
    detectClientLang,
    normalizeClientLang,
    t(lang, key, vars) {
      const pack = DICT[lang] || DICT.en;
      let str = pack[key] || DICT.en[key] || key;
      if (vars && typeof vars === 'object') {
        for (const [k, v] of Object.entries(vars)) {
          str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(v));
        }
      }
      return str;
    }
  };
})();
