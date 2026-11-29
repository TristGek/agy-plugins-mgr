(function () {
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function pinSvg() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(45deg)"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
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
    const state = {
      lang: 'zh-CN',
      pinnedToSidebar: false,
      registryMode: 'official',
      customRegistryUrl: '',
      loading: true,
      liveAvailable: false,
      plugins: [],
      summary: { total: 0, enabledCount: 0, builtinCount: 0 },
      query: '',
      filter: 'all',
      expanded: new Set(),
      confirmDeleteDir: null,
      busyDir: null,
      toast: null,
      showModal: false,
      installSource: '',
      installing: false,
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
        state._toastTimer = setTimeout(() => { state.toast = null; render(); }, 4500);
      }
    };

    const visiblePlugins = () => state.plugins.filter((p) => !(p.isSelf || p.dir === 'agy-plugins-mgr'));

    const filteredPlugins = () => {
      const q = state.query.trim().toLowerCase();
      return visiblePlugins().filter((p) => {
        if (state.filter === 'enabled' && !p.enabled) return false;
        if (state.filter === 'disabled' && p.enabled) return false;
        if (state.filter === 'builtin' && !p.isBuiltin) return false;
        if (!q) return true;
        return (
          String(p.displayName || '').toLowerCase().includes(q) ||
          String(p.name || '').toLowerCase().includes(q) ||
          String(p.dir || '').toLowerCase().includes(q) ||
          String(p.description || '').toLowerCase().includes(q)
        );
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

    const loadAll = async () => {
      state.loading = true;
      render();
      try {
        const [settingsRes, pluginsRes] = await Promise.all([
          api.get('/api/settings').catch(() => null),
          api.get('/api/plugins')
        ]);
        if (settingsRes?.ok && settingsRes.settings) {
          state.lang = settingsRes.settings.language || 'zh-CN';
          state.pinnedToSidebar = Boolean(settingsRes.settings.pinnedToSidebar);
          state.registryMode = settingsRes.settings.registryMode || 'official';
          state.customRegistryUrl = settingsRes.settings.customRegistryUrl || '';
          opts.onPinChange?.(state.pinnedToSidebar);
        }
        if (pluginsRes?.ok) {
          state.plugins = Array.isArray(pluginsRes.plugins) ? pluginsRes.plugins : [];
          state.summary = pluginsRes.summary || { total: state.plugins.length, enabledCount: 0, builtinCount: 0 };
          state.liveAvailable = Boolean(pluginsRes.liveAvailable);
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
          state.lang = res.settings.language;
          state.pinnedToSidebar = Boolean(res.settings.pinnedToSidebar);
          state.registryMode = res.settings.registryMode;
          state.customRegistryUrl = res.settings.customRegistryUrl;
          opts.onPinChange?.(state.pinnedToSidebar);
        }
      } catch {}
    };

    const handleToggle = async (plugin) => {
      state.busyDir = plugin.dir;
      render();
      try {
        const nextEnabled = !plugin.enabled;
        const res = await api.post('/api/plugins/toggle', { dir: plugin.dir, enabled: nextEnabled });
        if (res?.ok) {
          if (Array.isArray(res.plugins)) {
            state.plugins = res.plugins;
            state.summary = res.summary || state.summary;
          }
          if (!nextEnabled && plugin.dir === 'agy-powertools') {
            try { window.__agyPowertools?.dispose?.(); } catch {}
          }
          if (res.restartRequired) setToast(t('toggledRestart'), 'info');
          else if (res.restartRecommended) setToast(t('toggledRecommendRestart'), 'info');
          else setToast(t('toggledLive'), 'ok');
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
          if (Array.isArray(res.plugins)) {
            state.plugins = res.plugins;
            state.summary = res.summary || state.summary;
          }
          setToast(t('deletedOk'), 'ok');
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
          if (Array.isArray(res.plugins)) {
            state.plugins = res.plugins;
            state.summary = res.summary || state.summary;
          }
          setToast(res.hotApplied ? t('installOkLive') : t('installOkRestart'), 'ok');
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

    const renderCompPills = (c) => {
      if (!c) return '';
      const pills = [];
      if (c.skills?.length) pills.push(`${t('compSkills')}: ${c.skills.length}`);
      if (c.agents?.length) pills.push(`${t('compAgents')}: ${c.agents.length}`);
      if (c.rules?.length) pills.push(`${t('compRules')}: ${c.rules.length}`);
      if (c.hasHooks) pills.push(t('compHooks'));
      if (c.mcpServers?.length) pills.push(`${t('compMcp')}: ${c.mcpServers.length}`);
      if (c.sidecars?.length) pills.push(`${t('compSidecars')}: ${c.sidecars.length}`);
      return pills.map((label) => `<span class="ag-pm-pill">${esc(label)}</span>`).join('');
    };

    const render = () => {
      const allVisible = visiblePlugins();
      const visibleSummary = {
        total: allVisible.length,
        enabledCount: allVisible.filter((p) => p.enabled).length,
        builtinCount: allVisible.filter((p) => p.isBuiltin).length
      };
      const list = filteredPlugins();
      const showPinBtn = opts.mode === 'cdp-host';

      container.innerHTML = `
        <div class="ag-pm-wrap">
          <div class="ag-pm-header">
            <div>
              <div class="ag-pm-title-row">
                <h2 class="ag-pm-title">${esc(t('title'))}</h2>
                <span class="ag-pm-badge ${state.liveAvailable ? 'live' : 'fallback'}">${esc(state.liveAvailable ? t('liveBadge') : t('fallbackBadge'))}</span>
              </div>
              <p class="ag-pm-subtitle">${esc(t('subtitle'))}</p>
            </div>
            <div class="ag-pm-actions">
              <div class="ag-pm-lang-group">
                <button class="ag-pm-lang-btn ${state.lang === 'zh-CN' ? 'active' : ''}" data-lang="zh-CN">简</button>
                <button class="ag-pm-lang-btn ${state.lang === 'zh-TW' ? 'active' : ''}" data-lang="zh-TW">繁</button>
                <button class="ag-pm-lang-btn ${state.lang === 'en' ? 'active' : ''}" data-lang="en">EN</button>
              </div>
              ${showPinBtn ? `<button class="ag-pm-btn icon-only ${state.pinnedToSidebar ? 'pinned' : ''}" data-act="pin" title="${esc(state.pinnedToSidebar ? t('unpinTip') : t('pinTip'))}">${pinSvg()}</button>` : ''}
              <button class="ag-pm-btn" data-act="refresh">${esc(t('refresh'))}</button>
              <button class="ag-pm-btn primary" data-act="open-install">+ ${esc(t('installBtn'))}</button>
            </div>
          </div>

          ${state.toast ? `<div class="ag-pm-toast ${esc(state.toast.kind)}">${esc(state.toast.msg)}</div>` : ''}

          <div class="ag-pm-toolbar">
            <input class="ag-pm-search" type="search" value="${esc(state.query)}" placeholder="${esc(t('searchPlaceholder'))}" />
            <div class="ag-pm-tabs">
              ${['all', 'enabled', 'disabled', 'builtin'].map((f) => {
                const key = 'filter' + f[0].toUpperCase() + f.slice(1);
                return `<button class="ag-pm-tab ${state.filter === f ? 'active' : ''}" data-filter="${f}">${esc(t(key))}</button>`;
              }).join('')}
            </div>
          </div>

          <div class="ag-pm-stats">
            <span>${esc(t('statsTotal', { n: visibleSummary.total }))}</span>
            <span>${esc(t('statsEnabled', { n: visibleSummary.enabledCount }))}</span>
            <span>${esc(t('statsBuiltin', { n: visibleSummary.builtinCount }))}</span>
          </div>

          <div class="ag-pm-list">
            ${state.loading ? `<div class="ag-pm-card">${esc(t('loading'))}</div>` : (
              list.length === 0 ? `<div class="ag-pm-card">${esc(t('empty'))}</div>` : list.map((p) => {
                const isExp = state.expanded.has(p.dir);
                const isBusy = state.busyDir === p.dir;
                const isConfirm = state.confirmDeleteDir === p.dir;
                return `
                  <div class="ag-pm-card" data-dir="${esc(p.dir)}">
                    <div class="ag-pm-card-top">
                      <div class="ag-pm-card-meta">
                        <div class="ag-pm-card-name-row">
                          <span class="ag-pm-card-name">${esc(p.displayName || p.name || p.dir)}</span>
                          ${p.version ? `<span class="ag-pm-card-ver">v${esc(p.version)}</span>` : ''}
                          <span class="ag-pm-badge">${esc(p.isBuiltin ? t('builtinTag') : t('userTag'))}</span>
                        </div>
                        ${p.description ? `<p class="ag-pm-card-desc" title="${esc(p.description)}">${esc(p.description)}</p>` : ''}
                        <div class="ag-pm-pills">${renderCompPills(p.components)}</div>
                      </div>
                      <div class="ag-pm-card-ctrl">
                        <button class="ag-pm-btn" data-act="expand" data-dir="${esc(p.dir)}">${esc(isExp ? t('collapse') : t('details'))}</button>
                        <button class="ag-pm-switch ${p.enabled ? 'on' : ''}" data-act="toggle" data-dir="${esc(p.dir)}" ${isBusy ? 'disabled' : ''} aria-label="Toggle"></button>
                      </div>
                    </div>
                    ${isExp ? `
                      <div class="ag-pm-details">
                        <div class="ag-pm-detail-row"><span>${esc(t('pathLabel'))}:</span><span class="ag-pm-detail-val">${esc(p.fsPath || p.path || '--')}</span></div>
                        <div class="ag-pm-detail-actions">
                          <button class="ag-pm-btn" data-act="open-dir" data-dir="${esc(p.dir)}">${esc(t('openDir'))}</button>
                          ${!p.isBuiltin ? (
                            isConfirm
                              ? `<button class="ag-pm-btn danger" data-act="delete" data-dir="${esc(p.dir)}" ${isBusy ? 'disabled' : ''}>${esc(t('confirmUninstall'))}</button>
                                 <button class="ag-pm-btn" data-act="cancel-delete">${esc(t('cancel'))}</button>`
                              : `<button class="ag-pm-btn danger" data-act="delete" data-dir="${esc(p.dir)}" ${isBusy ? 'disabled' : ''}>${esc(t('uninstall'))}</button>`
                          ) : ''}
                        </div>
                      </div>
                    ` : ''}
                  </div>`;
              }).join('')
            )}
          </div>

          <div class="ag-pm-danger-zone">
            <div>
              <p class="ag-pm-danger-title">${esc(t('selfFooterTitle'))}</p>
              <p class="ag-pm-danger-desc">${esc(t('selfFooterDesc'))}</p>
            </div>
            <button class="ag-pm-btn danger" data-act="open-self-uninstall">${esc(t('selfUninstallBtn'))}</button>
          </div>

          ${state.showSelfUninstallModal ? `
            <div class="ag-pm-modal-backdrop" data-act="close-self-modal-bg">
              <div class="ag-pm-modal">
                <h3>${esc(t('selfModalTitle'))}</h3>
                <p class="ag-pm-modal-desc">${esc(t('selfModalDesc'))}</p>
                <div class="ag-pm-modal-footer">
                  <button class="ag-pm-btn" data-act="close-self-modal" ${state.selfUninstalling ? 'disabled' : ''}>${esc(t('cancel'))}</button>
                  <button class="ag-pm-btn danger" data-act="confirm-self-uninstall" ${state.selfCountdown > 0 || state.selfUninstalling ? 'disabled' : ''}>
                    ${esc(state.selfUninstalling ? t('selfUninstalling') : (state.selfCountdown > 0 ? t('selfConfirmCountdown', { s: state.selfCountdown }) : t('selfConfirmNow')))}
                  </button>
                </div>
              </div>
            </div>
          ` : ''}

          ${state.showModal ? `
            <div class="ag-pm-modal-backdrop" data-act="close-modal-bg">
              <div class="ag-pm-modal">
                <h3>${esc(t('modalTitle'))}</h3>
                <div class="ag-pm-field">
                  <label>${esc(t('sourceLabel'))}</label>
                  <div class="ag-pm-input-row">
                    <input class="ag-pm-input" id="ag-pm-src-input" value="${esc(state.installSource)}" placeholder="${esc(t('sourcePlaceholder'))}" />
                    <button class="ag-pm-btn" data-act="pick-dir">${esc(t('browseDir'))}</button>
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
                <div class="ag-pm-modal-footer">
                  <button class="ag-pm-btn" data-act="close-modal" ${state.installing ? 'disabled' : ''}>${esc(t('cancel'))}</button>
                  <button class="ag-pm-btn primary" data-act="submit-install" ${state.installing ? 'disabled' : ''}>${esc(state.installing ? t('installing') : t('installSubmit'))}</button>
                </div>
              </div>
            </div>
          ` : ''}
        </div>`;

      // Bind events
      const searchEl = container.querySelector('.ag-pm-search');
      if (searchEl) {
        searchEl.addEventListener('input', (e) => {
          state.query = e.target.value;
          const pos = e.target.selectionStart;
          render();
          const nextEl = container.querySelector('.ag-pm-search');
          if (nextEl) { nextEl.focus(); try { nextEl.setSelectionRange(pos, pos); } catch {} }
        });
      }

      container.querySelectorAll('[data-lang]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.lang = btn.getAttribute('data-lang');
          void saveSettings({ language: state.lang });
          render();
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
          if (act === 'open-self-uninstall') return void openSelfUninstallModal();
          if (act === 'close-self-modal' || act === 'close-self-modal-bg') return void closeSelfUninstallModal();
          if (act === 'confirm-self-uninstall') return void handleSelfUninstall();
          if (act === 'refresh') return void loadAll();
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

    void loadAll();
    return { reload: loadAll, destroy() { clearTimeout(state._toastTimer); stopSelfCountdown(); container.innerHTML = ''; } };
  }

  window.__AgyPluginsUi = { mount };
})();
