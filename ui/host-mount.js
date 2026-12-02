(function () {
  const cfg = window.__AGY_PM_CONFIG__ || {};
  const STYLE_ID = 'agy-pm-host-styles';
  const PIN_ID = 'agy-pm-sidebar-pin';
  const WORKSPACE_ID = 'agy-pm-workspace-pane';
  const SETTINGS_NAV_ID = 'agy-pm-settings-nav';
  const SETTINGS_NAV_WRAP_ATTR = 'data-agy-pm-settings-wrap';
  const SETTINGS_PANE_ID = 'agy-pm-settings-pane';
  const HIDDEN_ATTR = 'data-agy-pm-hidden';

  let pinned = false;
  let currentLang = window.__AgyPluginsI18n?.detectClientLang?.() || 'en';
  let workspaceOpen = false;
  let workspaceUi = null;
  let settingsOpen = false;
  let settingsUi = null;
  let activeSettingsContentPane = null;
  let hiddenWorkspaceSiblings = [];
  let hiddenSettingsSiblings = [];

  let observer = null;
  let syncTimer = null;
  let disposed = false;

  // Circuit breaker: disconnect observer if sync runs abnormally often (> 20 times in 1s)
  let breakerWindowStart = 0;
  let breakerCount = 0;
  let breakerTripped = false;

  function getPinLabel() {
    if (currentLang === 'en') return 'Plugins Manager';
    if (currentLang === 'zh-TW') return '外掛管理';
    return '插件管理';
  }

  function setTextIfChanged(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function setAttrIfChanged(el, name, val) {
    if (el && el.getAttribute?.(name) !== val) el.setAttribute?.(name, val);
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = window.__AGY_PM_STYLES__ || '';
    document.head.appendChild(style);
  }

  function isPluginOwnedNode(node) {
    if (!node) return false;
    if (
      node.id === PIN_ID ||
      node.id === WORKSPACE_ID ||
      node.id === SETTINGS_NAV_ID ||
      node.id === SETTINGS_PANE_ID ||
      node.id === STYLE_ID ||
      node.getAttribute?.(SETTINGS_NAV_WRAP_ATTR) === 'true'
    ) return true;
    return Boolean(
      typeof node.closest === 'function' &&
      node.closest(`#${PIN_ID}, #${WORKSPACE_ID}, #${SETTINGS_NAV_ID}, #${SETTINGS_PANE_ID}, [${SETTINGS_NAV_WRAP_ATTR}="true"]`)
    );
  }

  // ---- Main Sidebar (Left Navigation) ----
  function findSidebarRoot() {
    return (
      document.querySelector('[role="navigation"][aria-label="Sidebar"]') ||
      document.querySelector('aside, nav[aria-label*="Sidebar" i], [data-testid*="sidebar" i]')
    );
  }

  function findSidebarNavList() {
    const sidebar = findSidebarRoot();
    if (!sidebar) return null;
    for (const child of Array.from(sidebar.children || [])) {
      const rect = child.getBoundingClientRect ? child.getBoundingClientRect() : { height: 100, top: 80 };
      if (rect.height < 40 || rect.top > 360) continue;
      const list = child.querySelector?.('.flex.flex-col') || child;
      const btns = list.querySelectorAll ? list.querySelectorAll('button, a') : [];
      if (btns.length >= 2) return list;
    }
    return null;
  }

  function findMainWorkspaceContainer() {
    const main = document.querySelector('main, [role="main"]');
    if (main && (!main.getBoundingClientRect || main.getBoundingClientRect().width > 360)) return main;

    const sidebar = findSidebarRoot();
    if (sidebar) {
      let cur = sidebar;
      for (let i = 0; i < 6 && cur && cur.parentElement; i++) {
        const parent = cur.parentElement;
        for (const sib of Array.from(parent.children || [])) {
          if (sib === cur || sib.tagName === 'STYLE' || sib.tagName === 'SCRIPT') continue;
          const r = sib.getBoundingClientRect ? sib.getBoundingClientRect() : { width: 800, height: 600, left: 300 };
          if (r.width > 360 && r.height > 200 && r.left >= 180) return sib;
        }
        cur = parent;
      }
    }
    return null;
  }

  function closeWorkspace() {
    if (!workspaceOpen) return;
    workspaceOpen = false;
    try { workspaceUi?.destroy?.(); } catch {}
    workspaceUi = null;
    const pane = document.getElementById(WORKSPACE_ID);
    if (pane) pane.remove();
    for (const item of hiddenWorkspaceSiblings) {
      try { item.el.style.display = item.prevDisplay; } catch {}
    }
    hiddenWorkspaceSiblings = [];
    const pinBtn = document.getElementById(PIN_ID);
    if (pinBtn) pinBtn.classList?.remove('active');
  }

  function openWorkspace() {
    const main = findMainWorkspaceContainer();
    if (!main) return;
    if (workspaceOpen && document.getElementById(WORKSPACE_ID)) return;
    closeWorkspace();

    hiddenWorkspaceSiblings = [];
    for (const child of Array.from(main.children || [])) {
      if (child.id === WORKSPACE_ID) continue;
      hiddenWorkspaceSiblings.push({ el: child, prevDisplay: child.style?.display || '' });
      if (child.style) child.style.display = 'none';
    }

    const pane = document.createElement('div');
    pane.id = WORKSPACE_ID;
    pane.className = 'ag-pm-workspace-pane';
    main.appendChild(pane);
    workspaceOpen = true;
    workspaceUi = window.__AgyPluginsUi.mount(pane, {
      mode: 'cdp-host',
      onPinChange: handlePinChange,
      onLangChange: handleLangChange
    });
    const pinBtn = document.getElementById(PIN_ID);
    if (pinBtn) pinBtn.classList?.add('active');
  }

  function buildSidebarButton() {
    const btn = document.createElement('button');
    btn.id = PIN_ID;
    btn.type = 'button';
    btn.className =
      'agy-button agy-button-custom inline-flex items-center font-medium transition-colors select-none outline-none cursor-pointer shrink-0 w-full justify-start font-normal min-w-0 gap-1.5 px-2 rounded-lg py-1.5 bg-transparent text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground ag-pm-sidebar-pin-item' +
      (workspaceOpen ? ' active' : '');
    btn.innerHTML =
      '<span class="shrink-0 flex items-center">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="3" y="3" width="7" height="7" rx="1.5"/>' +
      '<rect x="14" y="3" width="7" height="7" rx="1.5"/>' +
      '<rect x="3" y="14" width="7" height="7" rx="1.5"/>' +
      '<path d="M17.5 14v7M14 17.5h7"/>' +
      '</svg></span>' +
      '<span class="truncate">' + getPinLabel() + '</span>';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openWorkspace();
    });
    return btn;
  }

  function syncSidebarPin() {
    const existing = document.getElementById(PIN_ID);
    if (!pinned) {
      if (existing) existing.remove();
      return;
    }
    const label = getPinLabel();
    if (existing && document.body?.contains?.(existing)) {
      const span = existing.querySelector?.('span.truncate');
      setTextIfChanged(span, label);
      return;
    }
    const navList = findSidebarNavList();
    if (navList) {
      const btn = buildSidebarButton();
      navList.appendChild(btn);
    }
  }

  // ---- Native Settings Menu Integration (Antigravity 2.x [data-testid="settings-sidebar"] + fallback dialog) ----
  function getSettingsNavButtons(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    const explicit = Array.from(
      container.querySelectorAll('button[id^="settings-nav-item-"], button[data-testid^="settings-nav-item-"]') || []
    ).filter((b) => b && !isPluginOwnedNode(b));
    if (explicit.length > 0) return explicit;
    return Array.from(container.querySelectorAll('button, [role="tab"]') || [])
      .filter((b) => b && !isPluginOwnedNode(b));
  }

  function isProtectedContentNode(node) {
    if (!node) return true;
    if (node.id === SETTINGS_PANE_ID || node.tagName === 'STYLE' || isPluginOwnedNode(node)) return true;
    if (node.tagName === 'BUTTON') return true;
    const aria = String(node.getAttribute?.('aria-label') || '');
    const tid = String(node.getAttribute?.('data-testid') || '');
    if (/close|关闭|關閉/i.test(aria) || /close/i.test(tid)) return true;
    return false;
  }

  function findSettingsTargets() {
    // 1. Primary: Antigravity 2.x native settings sidebar
    const sidebar = document.querySelector?.('[data-testid="settings-sidebar"]');
    if (sidebar && !isPluginOwnedNode(sidebar)) {
      const listRoot = sidebar.firstElementChild || sidebar;
      const groups = Array.from(listRoot.children || []).filter((ch) => ch && !isPluginOwnedNode(ch));
      let browserBtn = sidebar.querySelector?.('#settings-nav-item-Browser, [data-testid="settings-nav-item-Browser"]') || null;
      let targetGroup = null;
      if (browserBtn) {
        let cur = browserBtn.parentElement;
        for (let hop = 0; cur && hop < 4; hop++) {
          if (groups.includes(cur)) { targetGroup = cur; break; }
          cur = cur.parentElement;
        }
      }
      if (!targetGroup) {
        targetGroup =
          groups.find((grp) => getSettingsNavButtons(grp).some((b) =>
            /settings-nav-item-(Browser|General)|browser|general|浏览器|通用/i.test(
              String(b.id || '') + ' ' + String(b.getAttribute?.('data-testid') || '') + ' ' + String(b.textContent || '')
            )
          )) ||
          groups.find((grp) => getSettingsNavButtons(grp).length > 0) ||
          null;
      }
      const navList = targetGroup || listRoot || sidebar;
      const navBtns = getSettingsNavButtons(navList);
      const anchorBtn = browserBtn || navBtns[navBtns.length - 1] || null;

      // Locate right-hand settings content pane
      const splitRow = sidebar.closest?.('.relative.flex.w-full.h-full') || sidebar.parentElement || null;
      let contentPane = null;
      if (splitRow) {
        const sibs = Array.from(splitRow.children || []).filter(
          (ch) => ch && ch !== sidebar && !ch.contains?.(sidebar) && !isProtectedContentNode(ch)
        );
        contentPane =
          sibs.find((ch) => ch.getAttribute?.('data-settings-content-pane') === 'true' || Boolean(ch.querySelector?.('[data-settings-content-pane="true"]'))) ||
          sibs.find((ch) => {
            const cls = String(ch.className || '');
            if (/\bw-px\b|\bw-\[1px\]|\bdivider\b/i.test(cls) && !(ch.children && ch.children.length)) return false;
            return /\bflex-1\b|\boverflow-y-auto\b|\boverflow-hidden\b/.test(cls) || (ch.children && ch.children.length > 0);
          }) ||
          sibs[0] ||
          null;
        if (contentPane && contentPane.getAttribute?.('data-settings-content-pane') !== 'true') {
          const inner = contentPane.querySelector?.('[data-settings-content-pane="true"]');
          if (inner && !inner.contains?.(sidebar)) contentPane = inner;
        }
      }
      if (navList && anchorBtn && contentPane) {
        return { sidebar, navList, anchorBtn, contentPane };
      }
    }

    // 2. Fallback: generic [role="dialog"] settings modal
    const dialogs = Array.from(document.querySelectorAll?.('.settings-modal-container, [role="dialog"]') || []);
    for (const dialog of dialogs) {
      if (isPluginOwnedNode(dialog)) continue;
      const navBtns = Array.from(
        dialog.querySelectorAll?.('button[id^="settings-nav-item-"], nav button, [role="navigation"] button, [role="tablist"] button, aside button') || []
      ).filter((b) => b && !isPluginOwnedNode(b));
      if (navBtns.length < 2) continue;
      const anchorBtn = navBtns.find((b) => /browser|浏览器/i.test(String(b.id || b.textContent || ''))) || navBtns[navBtns.length - 1];
      const navList = anchorBtn.parentElement;
      const contentPane =
        dialog.querySelector?.('[data-settings-content-pane="true"], [role="tabpanel"], main') ||
        navList?.parentElement?.nextElementSibling ||
        null;
      if (navList && contentPane) {
        return { sidebar: navList, navList, anchorBtn, contentPane };
      }
    }
    return null;
  }

  function closeSettingsPane() {
    if (!settingsOpen && !document.getElementById(SETTINGS_PANE_ID)) return;
    settingsOpen = false;
    try { settingsUi?.destroy?.(); } catch {}
    settingsUi = null;
    const pane = document.getElementById(SETTINGS_PANE_ID);
    if (pane) pane.remove();
    for (const item of hiddenSettingsSiblings) {
      try {
        item.el.removeAttribute?.(HIDDEN_ATTR);
        if (item.el.style) item.el.style.display = item.prevDisplay;
        item.el.hidden = item.prevHidden;
      } catch {}
    }
    hiddenSettingsSiblings = [];
    activeSettingsContentPane = null;
    const navBtn = document.getElementById(SETTINGS_NAV_ID);
    if (navBtn) {
      setAttrIfChanged(navBtn, 'data-active', 'false');
      setAttrIfChanged(navBtn, 'aria-selected', 'false');
    }
  }

  function hideSettingsChild(child) {
    if (!child || isProtectedContentNode(child)) return;
    if (child.getAttribute?.(HIDDEN_ATTR) === 'true' && child.hidden === true && child.style?.display === 'none') return;
    if (!hiddenSettingsSiblings.some((item) => item.el === child)) {
      hiddenSettingsSiblings.push({
        el: child,
        prevDisplay: child.style?.display || '',
        prevHidden: Boolean(child.hidden)
      });
    }
    child.setAttribute?.(HIDDEN_ATTR, 'true');
    child.hidden = true;
    if (child.style) child.style.display = 'none';
  }

  function openSettingsPane(contentPane) {
    if (!contentPane) return;
    if (settingsOpen && activeSettingsContentPane === contentPane && document.getElementById(SETTINGS_PANE_ID)) return;
    closeSettingsPane();

    activeSettingsContentPane = contentPane;
    hiddenSettingsSiblings = [];
    for (const child of Array.from(contentPane.children || [])) {
      hideSettingsChild(child);
    }

    const pane = document.createElement('div');
    pane.id = SETTINGS_PANE_ID;
    pane.className = 'ag-pm-settings-pane';
    contentPane.appendChild(pane);
    settingsOpen = true;

    const navBtn = document.getElementById(SETTINGS_NAV_ID);
    if (navBtn) {
      setAttrIfChanged(navBtn, 'data-active', 'true');
      setAttrIfChanged(navBtn, 'aria-selected', 'true');
    }

    settingsUi = window.__AgyPluginsUi.mount(pane, {
      mode: 'cdp-host',
      onPinChange: handlePinChange,
      onLangChange: handleLangChange
    });
  }

  function syncSettingsMenu() {
    const targets = findSettingsTargets();
    if (!targets) {
      if (settingsOpen) {
        const pane = document.getElementById(SETTINGS_PANE_ID);
        const stillMounted = Boolean(
          pane && activeSettingsContentPane &&
          document.body?.contains?.(pane) &&
          document.body?.contains?.(activeSettingsContentPane)
        );
        if (!stillMounted) closeSettingsPane();
      }
      return;
    }

    const { navList, anchorBtn, contentPane } = targets;
    const label = getPinLabel();
    const existingBtn = document.getElementById(SETTINGS_NAV_ID);

    if (settingsOpen && activeSettingsContentPane) {
      for (const child of Array.from(activeSettingsContentPane.children || [])) {
        hideSettingsChild(child);
      }
    }

    if (existingBtn && document.body?.contains?.(existingBtn)) {
      const labelEl = existingBtn.querySelector?.('.ag-pm-settings-nav-label');
      setTextIfChanged(labelEl || existingBtn, label);
      setAttrIfChanged(existingBtn, 'data-active', settingsOpen ? 'true' : 'false');
      setAttrIfChanged(existingBtn, 'aria-selected', settingsOpen ? 'true' : 'false');
      return;
    }

    const btn = document.createElement('button');
    btn.id = SETTINGS_NAV_ID;
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', 'false');
    btn.setAttribute('data-active', 'false');

    const baseClass = String(anchorBtn?.className || '')
      .replace(/\bbg-sidebar-secondary\b|\bbg-ide-input-background\b|\bbg-accent\b|\bis-active\b|\bactive\b|\bselected\b|\btext-foreground\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    btn.className = baseClass ? `${baseClass} ag-pm-settings-nav-item` : 'ag-pm-settings-nav-item';
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="pointer-events:none;flex-shrink:0">' +
      '<rect x="3" y="3" width="7" height="7" rx="1.5"/>' +
      '<rect x="14" y="3" width="7" height="7" rx="1.5"/>' +
      '<rect x="3" y="14" width="7" height="7" rx="1.5"/>' +
      '<path d="M17.5 14v7M14 17.5h7"/>' +
      '</svg>' +
      '<span class="ag-pm-settings-nav-label truncate" style="pointer-events:none">' + label + '</span>';

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const fresh = findSettingsTargets();
      openSettingsPane(fresh?.contentPane || contentPane);
    });

    // Insert cleanly right after the anchor button's row
    let insertContainer = navList;
    let nodeToInsert = btn;
    if (anchorBtn && anchorBtn.parentElement && anchorBtn.parentElement !== navList && anchorBtn.parentElement.parentElement === navList) {
      const wrap = document.createElement('div');
      wrap.setAttribute(SETTINGS_NAV_WRAP_ATTR, 'true');
      wrap.className = anchorBtn.parentElement.className || '';
      wrap.appendChild(btn);
      nodeToInsert = wrap;
      insertContainer.insertBefore(nodeToInsert, anchorBtn.parentElement.nextSibling);
    } else if (anchorBtn && anchorBtn.parentElement === navList) {
      insertContainer.insertBefore(nodeToInsert, anchorBtn.nextSibling);
    } else {
      insertContainer.appendChild(nodeToInsert);
    }
  }

  // ---- Shared Callbacks & Safe Sync Loop ----
  function handlePinChange(next) {
    pinned = Boolean(next);
    syncSidebarPin();
  }

  function handleLangChange(lang) {
    if (['zh-CN', 'zh-TW', 'en'].includes(lang)) {
      currentLang = lang;
      syncSidebarPin();
      const navBtn = document.getElementById(SETTINGS_NAV_ID);
      if (navBtn) {
        const labelEl = navBtn.querySelector?.('.ag-pm-settings-nav-label');
        setTextIfChanged(labelEl || navBtn, getPinLabel());
      }
    }
  }

  function runSafeSync() {
    if (disposed || breakerTripped) return;
    const now = Date.now();
    if (now - breakerWindowStart > 1000) {
      breakerWindowStart = now;
      breakerCount = 0;
    }
    breakerCount += 1;
    if (breakerCount > 20) {
      breakerTripped = true;
      try { observer?.disconnect?.(); } catch {}
      return;
    }
    try { syncSidebarPin(); } catch {}
    try { syncSettingsMenu(); } catch {}
  }

  function scheduleSync() {
    if (disposed || breakerTripped || syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      runSafeSync();
    }, 150);
  }

  function onGlobalClick(e) {
    try {
      if (workspaceOpen) {
        const sidebar = findSidebarRoot();
        const navTrigger = e.target?.closest?.('button, a, [role="button"], [role="treeitem"]');
        if (sidebar && sidebar.contains?.(e.target) && navTrigger && !e.target?.closest?.('#' + PIN_ID)) {
          closeWorkspace();
        }
      }
      if (settingsOpen) {
        const settingsSidebar = document.querySelector?.('[data-testid="settings-sidebar"]');
        const tabTrigger = e.target?.closest?.('button, [role="tab"], a');
        if (settingsSidebar && settingsSidebar.contains?.(e.target) && tabTrigger && !e.target?.closest?.('#' + SETTINGS_NAV_ID)) {
          closeSettingsPane();
        }
      }
    } catch {}
  }

  async function init() {
    ensureStyles();
    try {
      const res = await fetch((cfg.apiOrigin || '') + '/api/settings', {
        headers: { 'X-Agy-Pm-Token': cfg.apiToken || '' }
      });
      const data = await res.json();
      if (data?.ok && data.settings) {
        if (typeof data.settings.pinnedToSidebar === 'boolean') {
          pinned = data.settings.pinnedToSidebar;
        }
        if (['zh-CN', 'zh-TW', 'en'].includes(data.settings.language)) {
          currentLang = data.settings.language;
        }
      }
    } catch {}

    runSafeSync();

    if (typeof MutationObserver === 'function' && document.body) {
      observer = new MutationObserver((mutations) => {
        if (Array.isArray(mutations) && mutations.length > 0) {
          const hasExternal = mutations.some((m) => !isPluginOwnedNode(m.target));
          if (!hasExternal) return;
        }
        scheduleSync();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    document.addEventListener('click', onGlobalClick, true);
  }

  function dispose() {
    disposed = true;
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
    try { observer?.disconnect?.(); } catch {}
    observer = null;
    document.removeEventListener('click', onGlobalClick, true);
    closeWorkspace();
    closeSettingsPane();
    document.getElementById(PIN_ID)?.remove();
    const navBtn = document.getElementById(SETTINGS_NAV_ID);
    const navWrap = navBtn?.closest?.(`[${SETTINGS_NAV_WRAP_ATTR}="true"]`);
    if (navWrap) navWrap.remove();
    else navBtn?.remove();
    document.getElementById(STYLE_ID)?.remove();
    delete window.__agyPluginsMgr;
  }

  window.__agyPluginsMgr = {
    buildId: cfg.buildId || '',
    apiToken: cfg.apiToken || '',
    instanceId: cfg.instanceId || '',
    instanceStartedAt: Number(cfg.instanceStartedAt || 0),
    openWorkspace,
    closeWorkspace,
    syncPin: syncSidebarPin,
    syncSettings: syncSettingsMenu,
    isBreakerTripped: () => breakerTripped,
    dispose
  };

  void init();
})();
