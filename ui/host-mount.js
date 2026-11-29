(function () {
  const cfg = window.__AGY_PM_CONFIG__ || {};
  const STYLE_ID = 'agy-pm-host-styles';
  const PIN_ID = 'agy-pm-sidebar-pin';
  const WORKSPACE_ID = 'agy-pm-workspace-pane';
  const SETTINGS_NAV_ID = 'agy-pm-settings-nav';
  const SETTINGS_PANE_ID = 'agy-pm-settings-pane';

  let pinned = true;
  let currentLang = 'zh-CN';
  let workspaceOpen = false;
  let workspaceUi = null;
  let settingsUi = null;
  let observer = null;
  let hiddenWorkspaceSiblings = [];

  function getPinLabel() {
    const lang = currentLang;
    if (lang === 'en') return 'Plugins Manager';
    if (lang === 'zh-TW') return '外掛管理';
    return '插件管理';
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = window.__AGY_PM_STYLES__ || '';
    document.head.appendChild(style);
  }

  function findSidebarRoot() {
    return (
      document.querySelector('[role="navigation"][aria-label="Sidebar"]') ||
      document.querySelector('aside, nav[aria-label*="Sidebar" i], [data-testid*="sidebar" i]')
    );
  }

  function findSidebarNavList() {
    const sidebar = findSidebarRoot();
    if (!sidebar) return null;
    // Antigravity 2.x sidebar: children[1] holds top nav buttons (New conversation, Automations, Customizations, Powertools...)
    for (const child of Array.from(sidebar.children || [])) {
      const rect = child.getBoundingClientRect();
      if (rect.height < 40 || rect.top > 360) continue;
      const list = child.querySelector('.flex.flex-col') || child;
      const btns = list.querySelectorAll('button, a');
      if (btns.length >= 2) {
        return list;
      }
    }
    return null;
  }

  function findSidebarProjectsAnchor() {
    const scope = findSidebarRoot() || document.body;
    const candidates = scope.querySelectorAll('h2, h3, div, span, button');
    for (const el of candidates) {
      if (el.children.length > 2) continue;
      const txt = (el.textContent || '').trim();
      if (/^(Projects|项目|項目|工作区|Workspaces)$/i.test(txt)) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.left < 340 && rect.top > 40) {
          return el.closest('div, section') || el;
        }
      }
    }
    return null;
  }

  function findMainWorkspaceContainer() {
    const main = document.querySelector('main, [role="main"]');
    if (main && main.getBoundingClientRect().width > 360) return main;

    // Antigravity 2.x split layout: walk up from sidebar to find the sibling pane on the right (x >= 200, width > 360)
    const sidebar = findSidebarRoot();
    if (sidebar) {
      let cur = sidebar;
      for (let i = 0; i < 6 && cur && cur.parentElement; i++) {
        const parent = cur.parentElement;
        const siblings = Array.from(parent.children || []);
        for (const sib of siblings) {
          if (sib === cur || sib.tagName === 'STYLE' || sib.tagName === 'SCRIPT') continue;
          const r = sib.getBoundingClientRect();
          if (r.width > 360 && r.height > 200 && r.left >= 180) {
            return sib;
          }
        }
        cur = parent;
      }
    }
    return null;
  }

  function closeWorkspace() {
    if (!workspaceOpen) return;
    workspaceOpen = false;
    workspaceUi?.destroy?.();
    workspaceUi = null;
    const pane = document.getElementById(WORKSPACE_ID);
    if (pane) pane.remove();
    for (const item of hiddenWorkspaceSiblings) {
      try { item.el.style.display = item.prevDisplay; } catch {}
    }
    hiddenWorkspaceSiblings = [];
    const pinBtn = document.getElementById(PIN_ID);
    if (pinBtn) pinBtn.classList.remove('active');
  }

  function openWorkspace() {
    const main = findMainWorkspaceContainer();
    if (!main) return;
    if (workspaceOpen && document.getElementById(WORKSPACE_ID)) return;
    closeWorkspace();

    hiddenWorkspaceSiblings = [];
    for (const child of Array.from(main.children)) {
      if (child.id === WORKSPACE_ID) continue;
      hiddenWorkspaceSiblings.push({ el: child, prevDisplay: child.style.display });
      child.style.display = 'none';
    }

    const pane = document.createElement('div');
    pane.id = WORKSPACE_ID;
    pane.className = 'ag-pm-workspace-pane';
    pane.style.width = '100%';
    pane.style.height = '100%';
    pane.style.overflowY = 'auto';
    main.appendChild(pane);
    workspaceOpen = true;
    workspaceUi = window.__AgyPluginsUi.mount(pane, {
      mode: 'cdp-host',
      onPinChange: (next) => { pinned = Boolean(next); syncSidebarPin(); }
    });
    const pinBtn = document.getElementById(PIN_ID);
    if (pinBtn) pinBtn.classList.add('active');
  }

  function buildSidebarButton() {
    const btn = document.createElement('button');
    btn.id = PIN_ID;
    btn.type = 'button';
    btn.className =
      'agy-button agy-button-custom inline-flex items-center font-medium transition-colors select-none outline-none cursor-pointer flex-grow w-full justify-start font-normal min-w-0 gap-1.5 px-2 rounded-lg py-1.5 bg-transparent text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground ag-pm-sidebar-pin-item' +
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
    if (existing && document.body.contains(existing)) {
      const label = getPinLabel();
      const span = existing.querySelector('span.truncate');
      if (span && span.textContent !== label) span.textContent = label;
      return;
    }

    const navList = findSidebarNavList();
    if (navList) {
      const btn = buildSidebarButton();
      navList.appendChild(btn);
      return;
    }

    const anchor = findSidebarProjectsAnchor();
    if (anchor && anchor.parentElement) {
      const btn = buildSidebarButton();
      anchor.parentElement.insertBefore(btn, anchor);
    }
  }

  function syncSettingsModal() {
    const dialogs = document.querySelectorAll('[role="dialog"]');
    for (const dialog of dialogs) {
      const navButtons = Array.from(
        dialog.querySelectorAll('nav button, [role="navigation"] button, [role="tablist"] button, aside button')
      );
      if (navButtons.length < 2) continue;
      if (dialog.querySelector('#' + SETTINGS_NAV_ID)) continue;

      const sampleBtn = navButtons[0];
      const navParent = sampleBtn.parentElement;
      if (!navParent) continue;

      const tabBtn = document.createElement('button');
      tabBtn.id = SETTINGS_NAV_ID;
      tabBtn.type = 'button';
      tabBtn.className = sampleBtn.className;
      tabBtn.textContent = getPinLabel();
      tabBtn.addEventListener('click', () => {
        const contentHost =
          dialog.querySelector('[role="tabpanel"], main') ||
          navParent.parentElement?.nextElementSibling;
        if (!contentHost) return;
        let pane = dialog.querySelector('#' + SETTINGS_PANE_ID);
        if (!pane) {
          pane = document.createElement('div');
          pane.id = SETTINGS_PANE_ID;
          pane.style.padding = '16px 20px';
          pane.style.overflow = 'auto';
          pane.style.height = '100%';
          contentHost.innerHTML = '';
          contentHost.appendChild(pane);
        }
        settingsUi?.destroy?.();
        settingsUi = window.__AgyPluginsUi.mount(pane, {
          mode: 'cdp-host',
          onPinChange: (next) => { pinned = Boolean(next); syncSidebarPin(); },
          onLangChange: (lang) => {
            if (['zh-CN', 'zh-TW', 'en'].includes(lang)) currentLang = lang;
            syncSidebarPin();
            const nav = document.getElementById(SETTINGS_NAV_ID);
            if (nav) nav.textContent = getPinLabel();
          }
        });
      });
      navParent.appendChild(tabBtn);
    }
  }

  function onGlobalClick(e) {
    if (!workspaceOpen) return;
    const sidebar = findSidebarRoot();
    if (sidebar && sidebar.contains(e.target) && !e.target.closest('#' + PIN_ID)) {
      closeWorkspace();
    }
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

    syncSidebarPin();
    syncSettingsModal();

    let syncTimer = null;
    observer = new MutationObserver(() => {
      if (syncTimer) return;
      syncTimer = setTimeout(() => {
        syncTimer = null;
        syncSidebarPin();
        syncSettingsModal();
      }, 150);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', onGlobalClick, true);
  }

  function dispose() {
    try { observer?.disconnect(); } catch {}
    document.removeEventListener('click', onGlobalClick, true);
    closeWorkspace();
    settingsUi?.destroy?.();
    settingsUi = null;
    document.getElementById(PIN_ID)?.remove();
    document.getElementById(SETTINGS_NAV_ID)?.remove();
    document.getElementById(SETTINGS_PANE_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    delete window.__agyPluginsMgr;
  }

  window.__agyPluginsMgr = {
    buildId: cfg.buildId || '',
    apiToken: cfg.apiToken || '',
    openWorkspace,
    closeWorkspace,
    syncPin: syncSidebarPin,
    dispose
  };

  void init();
})();
