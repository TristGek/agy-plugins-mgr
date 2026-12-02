(function () {
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function pinSvg() {
    return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
  }

  function downloadSvg() {
    return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
  }

  function createApiClient() {
    const cfg = window.__AGY_PM_CONFIG__ || {};
    const base = cfg.apiOrigin || '';
    const token = cfg.apiToken || '';
    const headers = (isPost) => ({
      ...(isPost ? { 'Content-Type': 'application/json' } : {}),
      'X-Agy-Pm-Token': token,
      'X-Sidecar-Token': token
    });
    return {
      async get(path) {
        const res = await fetch(base + path, { headers: headers(false) });
        return await res.json();
      },
      async post(path, body) {
        const res = await fetch(base + path, { method: 'POST', headers: headers(true), body: JSON.stringify(body || {}) });
        return await res.json();
      }
    };
  }

  function mount(container, opts = {}) {
    const api = createApiClient();
    const detectedLang = window.__AgyPluginsI18n?.detectClientLang?.() || 'en';
    const state = {
      lang: detectedLang,
      pinnedToSidebar: false,
      registryMode: 'official',
      customRegistryUrl: '',
      loading: true,
      liveAvailable: false,
      plugins: [],
      query: '',
      filter: 'all',
      expanded: new Set(),
      pendingRestartDirs: new Set(),
      confirmDeleteDir: null,
      busyDir: null,
      toast: null,
      noticeModal: null,
      restarting: false,
      reverting: false,
      showModal: false,
      installSource: '',
      installing: false,
      showLangMenu: false,
      showSelfUninstallModal: false,
      selfCountdown: 3,
      selfUninstalling: false
    };

    const t = (key, vars) => window.__AgyPluginsI18n.t(state.lang, key, vars);

    const setToast = (msg, kind = 'info') => {
      state.toast = msg ? { msg, kind } : null;
      render();
      if (msg) {
        clearTimeout(state._toastTimer);
        state._toastTimer = setTimeout(() => { state.toast = null; render(); }, 3200);
      }
    };

    // Hide only Plugins Manager (agy-plugins-mgr) itself; keep all other user/desktop/builtin plugins intact.
    const visiblePlugins = () => state.plugins.filter((p) => !(p.isSelf || p.dir === 'agy-plugins-mgr'));

    const matchesSearch = (p, q) => {
      if (!q) return true;
      const c = p.components || {};
      const hay = [
        p.displayName,
        p.name,
        p.dir,
        p.description,
        p.version,
        ...(Array.isArray(c.skills) ? c.skills : []),
        ...(Array.isArray(c.agents) ? c.agents : []),
        ...(Array.isArray(c.rules) ? c.rules : []),
        ...(Array.isArray(c.mcpServers) ? c.mcpServers : []),
        ...(Array.isArray(c.sidecars) ? c.sidecars : [])
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    };

    const filteredPlugins = () => {
      const q = state.query.trim().toLowerCase();
      return visiblePlugins().filter((p) => {
        if (state.filter === 'enabled' && !p.enabled) return false;
        if (state.filter === 'disabled' && p.enabled) return false;
        return matchesSearch(p, q);
      });
    };

    const stopSelfCountdown = () => {
      if (state._selfTimer) {
        clearInterval(state._selfTimer);
        state._selfTimer = null;
      }
    };

    const openSelfUninstallModal = () => {
      stopSelfCountdown();
      state.showSelfUninstallModal = true;
      state.selfCountdown = 3;
      state.selfUninstalling = false;
      render();
      state._selfTimer = setInterval(() => {
        if (state.selfCountdown > 1) {
          state.selfCountdown -= 1;
          render();
        } else {
          state.selfCountdown = 0;
          stopSelfCountdown();
          render();
        }
      }, 1000);
    };

    const closeSelfUninstallModal = () => {
      stopSelfCountdown();
      state.showSelfUninstallModal = false;
      state.selfCountdown = 3;
      render();
    };

    const handleSelfUninstall = async () => {
      if (state.selfCountdown > 0 || state.selfUninstalling) return;
      state.selfUninstalling = true;
      render();
      try {
        const res = await api.post('/api/plugins/uninstall-self', {});
        if (res?.ok) {
          closeSelfUninstallModal();
          setToast(t('selfUninstalledOk'), 'ok');
          setTimeout(() => {
            try { window.__agyPluginsMgr?.dispose?.(); } catch {}
          }, 1500);
        } else {
          state.selfUninstalling = false;
          setToast(res?.error || 'Uninstall failed', 'err');
        }
      } catch (err) {
        state.selfUninstalling = false;
        setToast(err?.message || String(err), 'err');
      }
    };

    const handleRestartApp = async () => {
      if (state.restarting || state.reverting) return;
      state.restarting = true;
      render();
      try {
        const prepareAction = state.noticeModal?.prepareAction || null;
        const res = await api.post('/api/app/restart', prepareAction ? { prepareAction } : {});
        if (res?.ok) {
          setToast(prepareAction ? t('restartingWithInjectToast') : t('restartingToast'), 'ok');
        } else {
          state.restarting = false;
          const errMsg = String(res?.error || '');
          const friendly = /^not found$/i.test(errMsg.trim())
            ? t('restartBackendOutdatedToast')
            : (errMsg || t('restartFailedToast'));
          setToast(friendly, 'err');
        }
      } catch (err) {
        state.restarting = false;
        setToast(err?.message || t('restartFailedToast'), 'err');
      }
    };

    const closeNoticeModal = async () => {
      if (state.restarting || state.reverting) return;
      const modal = state.noticeModal;
      if (!modal) return;
      if (modal.revertToggle) {
        state.reverting = true;
        render();
        try {
          const { dir, prevEnabled } = modal.revertToggle;
          const res = await api.post('/api/plugins/toggle', { dir, enabled: prevEnabled });
          if (res?.ok && Array.isArray(res.plugins)) {
            state.plugins = res.plugins;
          }
          state.noticeModal = null;
          state.reverting = false;
          setToast(t('revertedToggleToast'), 'info');
          return;
        } catch (err) {
          state.reverting = false;
          setToast(err?.message || 'Revert failed', 'err');
          return;
        }
      }
      state.noticeModal = null;
      render();
    };

    const loadAll = async (isUserRefresh = false) => {
      state.loading = true;
      render();
      try {
        const [settingsRes, pluginsRes] = await Promise.all([
          api.get('/api/settings').catch(() => null),
          api.get('/api/plugins')
        ]);
        if (settingsRes?.ok && settingsRes.settings) {
          const savedLang = settingsRes.settings.language;
          state.lang = ['zh-CN', 'zh-TW', 'en'].includes(savedLang)
            ? savedLang
            : (window.__AgyPluginsI18n?.detectClientLang?.() || 'en');
          state.pinnedToSidebar = Boolean(settingsRes.settings.pinnedToSidebar);
          state.registryMode = settingsRes.settings.registryMode || 'official';
          state.customRegistryUrl = settingsRes.settings.customRegistryUrl || '';
          opts.onPinChange?.(state.pinnedToSidebar);
          opts.onLangChange?.(state.lang);
        }
        if (pluginsRes?.ok) {
          state.plugins = Array.isArray(pluginsRes.plugins) ? pluginsRes.plugins : [];
          state.liveAvailable = Boolean(pluginsRes.liveAvailable);
          if (isUserRefresh) setToast(t('refreshedToast'), 'ok');
        } else {
          setToast(pluginsRes?.error || 'Failed to load plugins', 'err');
        }
      } catch (err) {
        setToast(err?.message || String(err), 'err');
      } finally {
        state.loading = false;
        render();
      }
    };

    const saveSettings = async (patch) => {
      try {
        const res = await api.post('/api/settings', patch);
        if (res?.ok && res.settings) {
          if (['zh-CN', 'zh-TW', 'en'].includes(res.settings.language)) {
            state.lang = res.settings.language;
          }
          state.pinnedToSidebar = Boolean(res.settings.pinnedToSidebar);
          state.registryMode = res.settings.registryMode;
          state.customRegistryUrl = res.settings.customRegistryUrl;
          opts.onPinChange?.(state.pinnedToSidebar);
          opts.onLangChange?.(state.lang);
        }
      } catch {}
    };

    const handleToggle = async (plugin) => {
      state.busyDir = plugin.dir;
      render();
      try {
        const prevEnabled = Boolean(plugin.enabled);
        const nextEnabled = !prevEnabled;
        const res = await api.post('/api/plugins/toggle', { dir: plugin.dir, enabled: nextEnabled });
        if (res?.ok) {
          if (Array.isArray(res.plugins)) state.plugins = res.plugins;
          const displayName = plugin.displayName || plugin.name || plugin.dir;
          if (res.actionRequired === 'reinstall-asar') {
            if (res.canAutoInject !== false && res.prepareAction) {
              state.noticeModal = {
                kind: 'restart',
                title: t('restartModalTitle'),
                desc: t('asarAutoModalDesc', { name: displayName }),
                prepareAction: res.prepareAction,
                revertToggle: null
              };
            } else {
              state.noticeModal = {
                kind: 'asar-reinstall',
                title: t('asarModalTitle'),
                desc: t('asarModalDesc', { name: displayName }),
                command: res.installCmd || ''
              };
            }
          } else if (res.restartRequired || res.restartRecommended) {
            if (!nextEnabled && plugin.dir === 'agy-powertools') {
              try { window.__agyPowertools?.dispose?.(); } catch {}
            }
            state.noticeModal = {
              kind: 'restart',
              title: t('restartModalTitle'),
              desc: t('restartModalToggleDesc', {
                name: displayName,
                state: nextEnabled ? t('stateEnabled') : t('stateDisabled')
              }),
              revertToggle: { dir: plugin.dir, prevEnabled }
            };
          } else {
            if (!nextEnabled && plugin.dir === 'agy-powertools') {
              try { window.__agyPowertools?.dispose?.(); } catch {}
            }
            setToast(t('toggledLive'), 'ok');
          }
        } else {
          setToast(res?.error || 'Toggle failed', 'err');
        }
      } catch (err) {
        setToast(err?.message || String(err), 'err');
      } finally {
        state.busyDir = null;
        render();
      }
    };

    const handleDelete = async (plugin) => {
      if (state.confirmDeleteDir !== plugin.dir) {
        state.confirmDeleteDir = plugin.dir;
        render();
        return;
      }
      state.busyDir = plugin.dir;
      state.confirmDeleteDir = null;
      render();
      try {
        const res = await api.post('/api/plugins/delete', {
          dir: plugin.dir, name: plugin.name, path: plugin.path, fsPath: plugin.fsPath,
          isBuiltin: plugin.isBuiltin, description: plugin.description
        });
        if (res?.ok) {
          if (plugin.dir === 'agy-powertools') {
            try { window.__agyPowertools?.dispose?.(); } catch {}
          }
          if (Array.isArray(res.plugins)) state.plugins = res.plugins;
          if (res.restartRequired) {
            state.noticeModal = {
              kind: 'restart',
              title: t('restartModalTitle'),
              desc: t('restartModalDeleteDesc', { name: plugin.displayName || plugin.name || plugin.dir })
            };
          } else {
            setToast(t('deletedOk'), 'ok');
          }
        } else {
          setToast(res?.error || 'Uninstall failed', 'err');
        }
      } catch (err) {
        setToast(err?.message || String(err), 'err');
      } finally {
        state.busyDir = null;
        render();
      }
    };

    const handleInstall = async () => {
      if (!state.installSource.trim() || state.installing) return;
      state.installing = true;
      render();
      try {
        await saveSettings({ registryMode: state.registryMode, customRegistryUrl: state.customRegistryUrl });
        const res = await api.post('/api/plugins/install', {
          source: state.installSource.trim(),
          registryMode: state.registryMode,
          customRegistryUrl: state.customRegistryUrl
        });
        if (res?.ok) {
          state.showModal = false;
          state.installSource = '';
          if (Array.isArray(res.plugins)) state.plugins = res.plugins;
          if (res.restartRequired) {
            if (res.dir) state.pendingRestartDirs.add(res.dir);
            state.noticeModal = {
              kind: 'restart',
              title: t('restartModalTitle'),
              desc: t('restartModalInstallDesc', { name: res.dir || 'Plugin' })
            };
          } else {
            setToast(t('installOkLive'), 'ok');
          }
        } else {
          setToast(res?.error || 'Install failed', 'err');
        }
      } catch (err) {
        setToast(err?.message || String(err), 'err');
      } finally {
        state.installing = false;
        render();
      }
    };

    const buildChipsHtml = (c) => {
      if (!c) return '';
      const chips = [];
      if (c.skills?.length) chips.push(`${c.skills.length} ${t('compSkills')}`);
      if (c.agents?.length) chips.push(`${c.agents.length} ${t('compAgents')}`);
      if (c.rules?.length) chips.push(`${c.rules.length} ${t('compRules')}`);
      if (c.mcpServers?.length) chips.push(`${c.mcpServers.length} ${t('compMcp')}`);
      if (c.sidecars?.length) chips.push(`${c.sidecars.length} ${t('compSidecars')}`);
      if (c.hasHooks) chips.push(t('compHooks'));
      if (!chips.length) return '';
      return `<div class="ag-pm-item-chips">${chips.map((ch) => `<span class="ag-pm-chip">${esc(ch)}</span>`).join('')}</div>`;
    };

    const buildComponentsSummary = (c) => {
      if (!c) return t('componentsNone');
      const parts = [
        c.skills?.length ? `Skills: ${c.skills.join(', ')}` : '',
        c.agents?.length ? `Agents: ${c.agents.join(', ')}` : '',
        c.rules?.length ? `Rules: ${c.rules.join(', ')}` : '',
        c.mcpServers?.length ? `MCP: ${c.mcpServers.join(', ')}` : '',
        c.sidecars?.length ? `Sidecar: ${c.sidecars.join(', ')}` : '',
        c.hasHooks ? 'Hooks: hooks.json' : ''
      ].filter(Boolean);
      return parts.length ? parts.join(' / ') : t('componentsNone');
    };

    const renderItemHtml = (p) => {
      const isExp = state.expanded.has(p.dir);
      const isBusy = state.busyDir === p.dir;
      const isConfirm = state.confirmDeleteDir === p.dir;
      return `
        <div class="ag-pm-item" data-dir="${esc(p.dir)}">
          <div class="ag-pm-item-main">
            <div class="ag-pm-item-info">
              <div class="ag-pm-item-head">
                <span class="ag-pm-item-name">${esc(p.displayName || p.name || p.dir)}</span>
                ${p.isDesktopExtension ? `<span class="ag-pm-pill is-purple">${esc(t('desktopTag'))}</span>` : ''}
                ${p.isBuiltin ? `<span class="ag-pm-pill is-purple">${esc(t('builtinTag'))}</span>` : ''}
                ${p.version ? `<span class="ag-pm-pill">v${esc(p.version)}</span>` : ''}
                <span class="ag-pm-pill is-dir">${esc(p.dir)}</span>
              </div>
              ${p.description ? `<div class="ag-pm-item-desc">${esc(p.description)}</div>` : ''}
              ${buildChipsHtml(p.components)}
            </div>
            <div class="ag-pm-item-controls">
              <button type="button" class="ag-pm-btn" data-act="expand" data-dir="${esc(p.dir)}" aria-expanded="${isExp ? 'true' : 'false'}">${esc(isExp ? t('collapse') : t('details'))}</button>
              <button type="button" class="ag-pm-switch" role="switch" aria-checked="${p.enabled ? 'true' : 'false'}" aria-label="${esc(p.displayName || p.dir)}" data-act="toggle" data-dir="${esc(p.dir)}" ${isBusy || p.forceDisabled ? 'disabled' : ''}></button>
            </div>
          </div>
          ${isExp ? `
            <div class="ag-pm-details">
              <div class="ag-pm-detail-grid">
                <div class="ag-pm-detail-key">${esc(t('dirIdLabel'))}</div>
                <div class="ag-pm-detail-val">${esc(p.dir)}</div>
                <div class="ag-pm-detail-key">${esc(t('pathLabel'))}</div>
                <div class="ag-pm-detail-val">${esc(p.fsPath || p.path || '--')}</div>
                <div class="ag-pm-detail-key">${esc(t('componentsLabel'))}</div>
                <div class="ag-pm-detail-val is-prose">${esc(buildComponentsSummary(p.components))}</div>
              </div>
              <div class="ag-pm-detail-actions">
                <button type="button" class="ag-pm-btn" data-act="open-dir" data-dir="${esc(p.dir)}" ${isBusy ? 'disabled' : ''}>${esc(t('openDir'))}</button>
                ${p.isBuiltin ? `<span class="ag-pm-pill">${esc(t('builtinCannotDelete'))}</span>` : (
                  p.isDesktopExtension ? `<span class="ag-pm-pill">${esc(t('desktopCannotDelete'))}</span>` : (
                    isConfirm
                      ? `<span class="ag-pm-confirm-row">
                          <span>${esc(t('confirmDeleteText'))}</span>
                          <button type="button" class="ag-pm-btn is-danger" data-act="delete" data-dir="${esc(p.dir)}" ${isBusy ? 'disabled' : ''}>${esc(t('confirmUninstall'))}</button>
                          <button type="button" class="ag-pm-btn" data-act="cancel-delete">${esc(t('cancel'))}</button>
                        </span>`
                      : `<button type="button" class="ag-pm-btn is-danger" data-act="delete" data-dir="${esc(p.dir)}" ${isBusy ? 'disabled' : ''}>${esc(t('uninstall'))}</button>`
                  )
                )}
              </div>
            </div>
          ` : ''}
        </div>`;
    };

    const renderGroupHtml = (title, items) => {
      if (!items.length) return '';
      return `
        <div class="ag-pm-group">
          <div class="ag-pm-group-hdr">
            <h2 class="ag-pm-group-title">${esc(title)} (${items.length})</h2>
          </div>
          <div class="ag-pm-card">
            ${items.map(renderItemHtml).join('')}
          </div>
        </div>`;
    };

    const render = () => {
      const list = filteredPlugins();
      const userPlugins = list.filter((p) => !p.isBuiltin && !p.isDesktopExtension);
      const desktopPlugins = list.filter((p) => p.isDesktopExtension);
      const builtinPlugins = list.filter((p) => p.isBuiltin && !p.isDesktopExtension);
      const showPinBtn = opts.mode === 'cdp-host';

      const listBodyHtml = state.loading
        ? `<div class="ag-pm-card"><div class="ag-pm-empty">${esc(t('loading'))}</div></div>`
        : (list.length === 0
          ? `<div class="ag-pm-card"><div class="ag-pm-empty">${esc(t('empty'))}</div></div>`
          : [
              renderGroupHtml(t('groupUser'), userPlugins),
              renderGroupHtml(t('groupDesktop'), desktopPlugins),
              renderGroupHtml(t('groupBuiltin'), builtinPlugins)
            ].filter(Boolean).join(''));

      container.innerHTML = `
        <section class="ag-pm-page" aria-label="${esc(t('title'))}">
          <header class="ag-pm-header">
            <div class="ag-pm-title-wrap">
              <div class="ag-pm-title-row">
                <h1 class="ag-pm-title">${esc(t('title'))}</h1>
                <span class="ag-pm-source-pill" data-tone="${state.liveAvailable ? 'ok' : 'warn'}">${esc(state.liveAvailable ? t('liveBadge') : t('fallbackBadge'))}</span>
              </div>
              <p class="ag-pm-subtitle">${esc(t('subtitle'))}</p>
            </div>
            <div class="ag-pm-header-actions">
              <div class="ag-pm-lang-dropdown">
                <button type="button" class="ag-pm-lang-trigger" data-act="toggle-lang-menu" aria-haspopup="listbox" aria-expanded="${state.showLangMenu ? 'true' : 'false'}">
                  <span>${state.lang === 'zh-TW' ? '繁體中文' : (state.lang === 'en' ? 'English' : '简体中文')}</span>
                  <span class="ag-pm-lang-trigger-arrow" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
                  </span>
                </button>
                ${state.showLangMenu ? `
                  <div class="ag-pm-lang-menu" role="listbox">
                    ${[
                      { code: 'zh-CN', label: '简体中文' },
                      { code: 'zh-TW', label: '繁體中文' },
                      { code: 'en', label: 'English' }
                    ].map((opt) => `
                      <button type="button" class="ag-pm-lang-opt ${state.lang === opt.code ? 'is-selected' : ''}" data-lang="${opt.code}" role="option" aria-selected="${state.lang === opt.code ? 'true' : 'false'}">
                        <span>${opt.label}</span>
                        ${state.lang === opt.code ? '<span class="ag-pm-lang-opt-check" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>' : ''}
                      </button>
                    `).join('')}
                  </div>
                ` : ''}
              </div>
              ${showPinBtn ? `<button type="button" class="ag-pm-btn ag-pm-pin-icon-btn ${state.pinnedToSidebar ? 'is-pinned' : ''}" data-act="pin" aria-pressed="${state.pinnedToSidebar ? 'true' : 'false'}" title="${esc(state.pinnedToSidebar ? t('unpinTip') : t('pinTip'))}">${pinSvg()}</button>` : ''}
            </div>
          </header>

          <button type="button" class="ag-pm-install-entry" data-act="open-install">
            <span class="ag-pm-install-entry-icon" aria-hidden="true">${downloadSvg()}</span>
            <span class="ag-pm-install-entry-text">
              <span class="ag-pm-install-entry-title">${esc(t('installEntryTitle'))}</span>
              <span class="ag-pm-install-entry-sub">${esc(t('installEntrySub'))}</span>
            </span>
          </button>

          <div class="ag-pm-toolbar">
            <div class="ag-pm-search-wrap">
              <input class="ag-pm-search-input" type="search" value="${esc(state.query)}" placeholder="${esc(t('searchPlaceholder'))}" />
            </div>
            <div class="ag-pm-toolbar-right">
              <div class="ag-pm-filter-seg" role="tablist">
                ${['all', 'enabled', 'disabled'].map((f) => {
                  const key = 'filter' + f[0].toUpperCase() + f.slice(1);
                  return `<button type="button" class="ag-pm-seg-btn ${state.filter === f ? 'is-active' : ''}" data-filter="${f}" role="tab" aria-selected="${state.filter === f ? 'true' : 'false'}">${esc(t(key))}</button>`;
                }).join('')}
              </div>
              <button type="button" class="ag-pm-btn ag-pm-refresh-btn" data-act="refresh">${esc(t('refresh'))}</button>
            </div>
          </div>

          <div class="ag-pm-list-container">${listBodyHtml}</div>

          <div class="ag-pm-danger-zone">
            <div>
              <p class="ag-pm-danger-title">${esc(t('selfFooterTitle'))}</p>
              <p class="ag-pm-danger-desc">${esc(t('selfFooterDesc'))}</p>
            </div>
            <button type="button" class="ag-pm-btn is-danger" data-act="open-self-uninstall">${esc(t('selfUninstallBtn'))}</button>
          </div>

          ${state.toast ? `<div class="ag-pm-toast ${esc(state.toast.kind)}">${esc(state.toast.msg)}</div>` : ''}

          ${state.noticeModal ? `
            <div class="ag-pm-modal-backdrop" data-act="close-notice-modal-bg">
              <div class="ag-pm-modal" role="dialog" aria-modal="true">
                <div class="ag-pm-modal-hdr">
                  <h2 class="ag-pm-modal-title">${esc(state.noticeModal.title)}</h2>
                  <button type="button" class="ag-pm-modal-close" data-act="close-notice-modal" ${state.restarting || state.reverting ? 'disabled' : ''}>×</button>
                </div>
                <p class="ag-pm-modal-desc">${esc(state.noticeModal.desc)}</p>
                ${state.noticeModal.command ? `<div class="ag-pm-code-box">${esc(state.noticeModal.command)}</div>` : ''}
                <div class="ag-pm-modal-footer">
                  ${state.noticeModal.kind === 'restart' ? `
                    <button type="button" class="ag-pm-btn" data-act="close-notice-modal" ${state.restarting || state.reverting ? 'disabled' : ''}>${esc(t('cancel'))}</button>
                    <button type="button" class="ag-pm-btn is-primary" data-act="restart-app" ${state.restarting || state.reverting ? 'disabled' : ''}>${esc(state.restarting ? (state.noticeModal.prepareAction ? t('restartingWithInjectBtn') : t('restartingBtn')) : t('restartNowBtn'))}</button>
                  ` : `
                    ${state.noticeModal.command ? `<button type="button" class="ag-pm-btn" data-act="copy-notice-cmd">${esc(t('copyCmdBtn'))}</button>` : ''}
                    <button type="button" class="ag-pm-btn is-primary" data-act="close-notice-modal">${esc(t('closeBtn'))}</button>
                  `}
                </div>
              </div>
            </div>
          ` : ''}

          ${state.showSelfUninstallModal ? `
            <div class="ag-pm-modal-backdrop" data-act="close-self-modal-bg">
              <div class="ag-pm-modal" role="dialog" aria-modal="true">
                <div class="ag-pm-modal-hdr">
                  <h2 class="ag-pm-modal-title">${esc(t('selfModalTitle'))}</h2>
                  <button type="button" class="ag-pm-modal-close" data-act="close-self-modal" ${state.selfUninstalling ? 'disabled' : ''}>×</button>
                </div>
                <p class="ag-pm-modal-desc">${esc(t('selfModalDesc'))}</p>
                <div class="ag-pm-modal-footer">
                  <button type="button" class="ag-pm-btn" data-act="close-self-modal" ${state.selfUninstalling ? 'disabled' : ''}>${esc(t('cancel'))}</button>
                  <button type="button" class="ag-pm-btn is-danger" data-act="confirm-self-uninstall" ${state.selfCountdown > 0 || state.selfUninstalling ? 'disabled' : ''}>
                    ${esc(state.selfUninstalling ? t('selfUninstalling') : (state.selfCountdown > 0 ? t('selfConfirmCountdown', { s: state.selfCountdown }) : t('selfConfirmNow')))}
                  </button>
                </div>
              </div>
            </div>
          ` : ''}

          ${state.showModal ? `
            <div class="ag-pm-modal-backdrop" data-act="close-modal-bg">
              <div class="ag-pm-modal" role="dialog" aria-modal="true">
                <div class="ag-pm-modal-hdr">
                  <h2 class="ag-pm-modal-title">${esc(t('modalTitle'))}</h2>
                  <button type="button" class="ag-pm-modal-close" data-act="close-modal" ${state.installing ? 'disabled' : ''}>×</button>
                </div>
                <p class="ag-pm-modal-desc">${esc(t('modalDesc'))}</p>
                <div class="ag-pm-field">
                  <label>${esc(t('sourceLabel'))}</label>
                  <div class="ag-pm-input-row">
                    <input class="ag-pm-input" id="ag-pm-src-input" value="${esc(state.installSource)}" placeholder="${esc(t('sourcePlaceholder'))}" />
                    <button type="button" class="ag-pm-btn" style="height:36px" data-act="pick-dir">${esc(t('browseDir'))}</button>
                  </div>
                </div>
                <div class="ag-pm-field">
                  <label>${esc(t('registryLabel'))}</label>
                  <div class="ag-pm-radio-row">
                    <label><input type="radio" name="ag-pm-reg" value="official" ${state.registryMode === 'official' ? 'checked' : ''} /> ${esc(t('regOfficial'))}</label>
                    <label><input type="radio" name="ag-pm-reg" value="cn" ${state.registryMode === 'cn' ? 'checked' : ''} /> ${esc(t('regCn'))}</label>
                    <label><input type="radio" name="ag-pm-reg" value="custom" ${state.registryMode === 'custom' ? 'checked' : ''} /> ${esc(t('regCustom'))}</label>
                  </div>
                </div>
                ${state.registryMode === 'custom' ? `
                  <div class="ag-pm-field">
                    <input class="ag-pm-input" id="ag-pm-custom-reg" value="${esc(state.customRegistryUrl)}" placeholder="${esc(t('customRegPlaceholder'))}" />
                  </div>
                ` : ''}
                <div class="ag-pm-warn-box">${esc(t('installWarn'))}</div>
                <div class="ag-pm-modal-footer">
                  <button type="button" class="ag-pm-btn" data-act="close-modal" ${state.installing ? 'disabled' : ''}>${esc(t('cancel'))}</button>
                  <button type="button" class="ag-pm-btn is-primary" data-act="submit-install" ${state.installing ? 'disabled' : ''}>${esc(state.installing ? t('installing') : t('installSubmit'))}</button>
                </div>
              </div>
            </div>
          ` : ''}
        </section>`;

      // Bind events
      const searchEl = container.querySelector('.ag-pm-search-input');
      if (searchEl) {
        searchEl.addEventListener('input', (e) => {
          state.query = e.target.value;
          const pos = e.target.selectionStart;
          render();
          const nextEl = container.querySelector('.ag-pm-search-input');
          if (nextEl) { nextEl.focus(); try { nextEl.setSelectionRange(pos, pos); } catch {} }
        });
      }

      container.querySelectorAll('[data-lang]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const nextLang = btn.getAttribute('data-lang');
          state.showLangMenu = false;
          if (['zh-CN', 'zh-TW', 'en'].includes(nextLang)) {
            state.lang = nextLang;
            void saveSettings({ language: state.lang });
            render();
          }
        });
      });

      container.querySelectorAll('[data-filter]').forEach((btn) => {
        btn.addEventListener('click', () => { state.filter = btn.getAttribute('data-filter'); render(); });
      });

      const findPlugin = (dir) => state.plugins.find((p) => p.dir === dir);

      container.querySelectorAll('[data-act]').forEach((el) => {
        el.addEventListener('click', async (e) => {
          const act = el.getAttribute('data-act');
          const dir = el.getAttribute('data-dir');
          if (act === 'close-modal-bg' && e.target !== el) return;
          if (act === 'close-self-modal-bg' && e.target !== el) return;
          if (act === 'close-notice-modal-bg' && e.target !== el) return;
          if (act === 'close-notice-modal' || act === 'close-notice-modal-bg') {
            return void closeNoticeModal();
          }
          if (act === 'restart-app') return void handleRestartApp();
          if (act === 'copy-notice-cmd' && state.noticeModal?.command) {
            try { await navigator.clipboard.writeText(state.noticeModal.command); } catch {}
            setToast(t('copiedToast'), 'ok');
            return;
          }
          if (act === 'toggle-lang-menu') {
            e.stopPropagation();
            state.showLangMenu = !state.showLangMenu;
            render();
            return;
          }
          if (act === 'open-self-uninstall') return void openSelfUninstallModal();
          if (act === 'close-self-modal' || act === 'close-self-modal-bg') return void closeSelfUninstallModal();
          if (act === 'confirm-self-uninstall') return void handleSelfUninstall();
          if (act === 'refresh') return void loadAll(true);
          if (act === 'pin') {
            const nextPin = !state.pinnedToSidebar;
            await saveSettings({ pinnedToSidebar: nextPin });
            setToast(nextPin ? t('pinnedToast') : t('unpinnedToast'), 'ok');
            return;
          }
          if (act === 'open-install') { state.showModal = true; render(); return; }
          if (act === 'close-modal' || act === 'close-modal-bg') { state.showModal = false; render(); return; }
          if (act === 'submit-install') return void handleInstall();
          if (act === 'pick-dir') {
            const res = await api.post('/api/plugins/pick-dir');
            if (res?.ok && res.path) { state.installSource = res.path; render(); }
            return;
          }
          if (act === 'expand' && dir) {
            if (state.expanded.has(dir)) state.expanded.delete(dir); else state.expanded.add(dir);
            state.confirmDeleteDir = null;
            render();
            return;
          }
          if (act === 'toggle' && dir) { const p = findPlugin(dir); if (p) void handleToggle(p); return; }
          if (act === 'delete' && dir) { const p = findPlugin(dir); if (p) void handleDelete(p); return; }
          if (act === 'cancel-delete') { state.confirmDeleteDir = null; render(); return; }
          if (act === 'open-dir' && dir) {
            const p = findPlugin(dir);
            if (p) {
              const res = await api.post('/api/plugins/open-dir', { fsPath: p.fsPath, path: p.path });
              if (!res?.ok) setToast(res?.error || 'Cannot open directory', 'err');
            }
          }
        });
      });

      const srcInput = container.querySelector('#ag-pm-src-input');
      if (srcInput) srcInput.addEventListener('input', (e) => { state.installSource = e.target.value; });
      const customInput = container.querySelector('#ag-pm-custom-reg');
      if (customInput) customInput.addEventListener('input', (e) => { state.customRegistryUrl = e.target.value; });
      container.querySelectorAll('input[name="ag-pm-reg"]').forEach((r) => {
        r.addEventListener('change', (e) => { state.registryMode = e.target.value; render(); });
      });
    };

    const onDocClick = (e) => {
      if (state.showLangMenu && !e.target?.closest?.('.ag-pm-lang-dropdown')) {
        state.showLangMenu = false;
        render();
      }
    };
    const onDocKeydown = (e) => {
      if (e.key !== 'Escape') return;
      if (state.showLangMenu) { state.showLangMenu = false; render(); return; }
      if (state.noticeModal && !state.restarting && !state.reverting) { void closeNoticeModal(); return; }
      if (state.showModal && !state.installing) { state.showModal = false; render(); return; }
      if (state.showSelfUninstallModal && !state.selfUninstalling) { closeSelfUninstallModal(); }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onDocKeydown);

    void loadAll(false);
    return {
      reload: () => loadAll(false),
      destroy() {
        document.removeEventListener('click', onDocClick);
        document.removeEventListener('keydown', onDocKeydown);
        clearTimeout(state._toastTimer);
        stopSelfCountdown();
        container.innerHTML = '';
      }
    };
  }

  window.__AgyPluginsUi = { mount };
})();
