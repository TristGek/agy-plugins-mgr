(function () {
  const cfg = window.__AGY_PM_CONFIG__ || {};
  const STYLE_ID = 'agy-pm-host-styles';
  const PIN_ID = 'agy-pm-sidebar-pin';
  const WORKSPACE_ID = 'agy-pm-workspace-pane';
  const SETTINGS_NAV_ID = 'agy-pm-settings-nav';
  const SETTINGS_PANE_ID = 'agy-pm-settings-pane';

  let pinned = false;
  let workspaceOpen = false;
  let workspaceUi = null;
  let settingsUi = null;
  let observer = null;
  let hiddenWorkspaceSiblings = [];

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = window.__AGY_PM_STYLES__ || '';
    document.head.appendChild(style);
  }

  function findSidebarProjectsAnchor() {
    const aside = document.querySelector('aside, nav[aria-label*="Sidebar" i], [data-testid*="sidebar" i]');
    const scope = aside || document.body;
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
    const aside = document.querySelector('aside');
    if (aside && aside.nextElementSibling && aside.nextElementSibling.getBoundingClientRect().width > 360) {
      return aside.nextElementSibling;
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
    main.appendChild(pane);
    workspaceOpen = true;
    workspaceUi = window.__AgyPluginsUi.mount(pane, {
      mode: 'cdp-host',
      onPinChange: (next) => { pinned = Boolean(next); syncSidebarPin(); }
    });
    const pinBtn = document.getElementById(PIN_ID);
    if (pinBtn) pinBtn.classList.add('active');
  }

  function syncSidebarPin() {
    const existing = document.getElementById(PIN_ID);
    if (!pinned) {
      if (existing) existing.remove();
      return;
    }
    if (existing && document.body.contains(existing)) return;
    const anchor = findSidebarProjectsAnchor();
    if (!anchor || !anchor.parentElement) return;

    const btn = document.createElement('button');
    btn.id = PIN_ID;
    btn.type = 'button';
    btn.className = 'ag-pm-sidebar-pin-item' + (workspaceOpen ? ' active' : '');
    btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/></svg><span>Plugins Manager</span>';
    btn.addEventListener('click', () => { openWorkspace(); });
    anchor.parentElement.insertBefore(btn, anchor);
  }

  function syncSettingsModal() {
    const dialogs = document.querySelectorAll('[role="dialog"]');
    for (const dialog of dialogs) {
      const navButtons = Array.from(dialog.querySelectorAll('nav button, [role="tablist"] button, aside button'));
      if (navButtons.length < 2) continue;
      if (dialog.querySelector('#' + SETTINGS_NAV_ID)) continue;

      const sampleBtn = navButtons[0];
      const navParent = sampleBtn.parentElement;
      if (!navParent) continue;

      const tabBtn = document.createElement('button');
      tabBtn.id = SETTINGS_NAV_ID;
      tabBtn.type = 'button';
      tabBtn.className = sampleBtn.className;
      tabBtn.textContent = 'Plugins Manager';
      tabBtn.addEventListener('click', () => {
        const contentHost = dialog.querySelector('[role="tabpanel"], main') || navParent.parentElement?.nextElementSibling;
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
          onPinChange: (next) => { pinned = Boolean(next); syncSidebarPin(); }
        });
      });
      navParent.appendChild(tabBtn);
    }
  }

  function onGlobalClick(e) {
    if (!workspaceOpen) return;
    const aside = document.querySelector('aside');
    if (aside && aside.contains(e.target) && !e.target.closest('#' + PIN_ID)) {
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
      if (data?.ok && data.settings) pinned = Boolean(data.settings.pinnedToSidebar);
    } catch {}

    syncSidebarPin();
    syncSettingsModal();

    observer = new MutationObserver(() => {
      syncSidebarPin();
      syncSettingsModal();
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
