(() => {
    const api = window.rpm;
    let processes = [];
    let plugins = [];
    let selectedId = null;
    let activePlugin = null;
    let toastTimer = null;

    const $ = (id) => document.getElementById(id);

    function showToast(msg, isError = false) {
        const el = $('toast');
        el.textContent = msg;
        el.classList.toggle('error', isError);
        el.classList.remove('hidden');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
    }

    // --- Navigation ---
    function switchView(viewName) {
        document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
        document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));

        const target = $(`view-${viewName}`);
        if (target) target.classList.add('active');

        const btn = document.querySelector(`.nav-btn[data-view="${viewName}"]`);
        if (btn) btn.classList.add('active');
    }

    document.querySelectorAll('.nav-btn[data-view]').forEach((btn) => {
        btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // --- HTML Escaping & Stateful ANSI Color Renderer ---
    function escapeHtml(str) {
        return String(str).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    const ANSI_STANDARD = [
        '#52525b', '#f87171', '#4ade80', '#facc15',
        '#60a5fa', '#e879f9', '#22d3ee', '#e2e8f0'
    ];
    const ANSI_BRIGHT = [
        '#71717a', '#fca5a5', '#86efac', '#fde047',
        '#93c5fd', '#f0abfc', '#67e8f9', '#ffffff'
    ];

    function ansi256ToHex(n) {
        if (n < 8) return ANSI_STANDARD[n];
        if (n < 16) return ANSI_BRIGHT[n - 8];
        if (n >= 232) {
            const v = 8 + (n - 232) * 10;
            return `rgb(${v},${v},${v})`;
        }
        const idx = n - 16;
        const r = Math.floor(idx / 36);
        const g = Math.floor((idx % 36) / 6);
        const b = idx % 6;
        const steps = [0, 95, 135, 175, 215, 255];
        return `rgb(${steps[r]},${steps[g]},${steps[b]})`;
    }

    class AnsiParser {
        constructor() { this.reset(); }

        reset() {
            this.fg = null;
            this.bg = null;
            this.bold = false;
            this.dim = false;
            this.italic = false;
            this.underline = false;
            this.strike = false;
        }

        applyCodes(codes) {
            for (let i = 0; i < codes.length; i++) {
                const c = codes[i];
                if (c === 0) this.reset();
                else if (c === 1) this.bold = true;
                else if (c === 2) this.dim = true;
                else if (c === 3) this.italic = true;
                else if (c === 4) this.underline = true;
                else if (c === 9) this.strike = true;
                else if (c === 22) { this.bold = false; this.dim = false; }
                else if (c === 23) this.italic = false;
                else if (c === 24) this.underline = false;
                else if (c === 29) this.strike = false;
                else if (c >= 30 && c <= 37) this.fg = ANSI_STANDARD[c - 30];
                else if (c === 39) this.fg = null;
                else if (c >= 90 && c <= 97) this.fg = ANSI_BRIGHT[c - 90];
                else if (c >= 40 && c <= 47) this.bg = ANSI_STANDARD[c - 40];
                else if (c === 49) this.bg = null;
                else if (c >= 100 && c <= 107) this.bg = ANSI_BRIGHT[c - 100];
                else if (c === 38 || c === 48) {
                    const isFg = c === 38;
                    if (codes[i + 1] === 5 && codes[i + 2] !== undefined) {
                        const col = ansi256ToHex(codes[i + 2]);
                        if (isFg) this.fg = col; else this.bg = col;
                        i += 2;
                    } else if (codes[i + 1] === 2 && codes[i + 4] !== undefined) {
                        const col = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
                        if (isFg) this.fg = col; else this.bg = col;
                        i += 4;
                    }
                }
            }
        }

        currentStyle() {
            const parts = [];
            if (this.fg) parts.push(`color:${this.fg}`);
            if (this.bg) parts.push(`background:${this.bg}`);
            if (this.bold) parts.push('font-weight:700');
            if (this.dim) parts.push('opacity:0.65');
            if (this.italic) parts.push('font-style:italic');
            const deco = [];
            if (this.underline) deco.push('underline');
            if (this.strike) deco.push('line-through');
            if (deco.length) parts.push(`text-decoration:${deco.join(' ')}`);
            return parts.join(';');
        }

        renderLine(rawText) {
            const cleaned = String(rawText)
                .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
                .replace(/\x1b\[[0-9;?]*[A-LN-Za-ln-z]/g, '');

            const sgrRegex = /\x1b\[([0-9;]*)m/g;
            let out = '';
            let lastIndex = 0;
            let match;

            const pushSegment = (text) => {
                if (!text) return;
                const safe = escapeHtml(text);
                const style = this.currentStyle();
                out += style ? `<span style="${style}">${safe}</span>` : safe;
            };

            while ((match = sgrRegex.exec(cleaned)) !== null) {
                pushSegment(cleaned.slice(lastIndex, match.index));
                const codes = match[1] === '' ? [0] : match[1].split(';').map((n) => parseInt(n, 10) || 0);
                this.applyCodes(codes);
                lastIndex = sgrRegex.lastIndex;
            }

            pushSegment(cleaned.slice(lastIndex));
            return out;
        }
    }

    const ansiParsers = {
        stdout: new AnsiParser(),
        stderr: new AnsiParser()
    };

    function resetAnsiParsers() {
        ansiParsers.stdout.reset();
        ansiParsers.stderr.reset();
    }

    // --- Rendering ---
    function updateStats() {
        let running = 0, crashed = 0, restarts = 0;
        for (const p of processes) {
            const st = p.runtime.status;
            if (st === 'running' || st === 'scheduled' || st === 'starting') running++;
            if (st === 'crashed' || st === 'restarting') crashed++;
            restarts += p.runtime.restarts || 0;
        }
        $('stat-total').textContent = processes.length;
        $('stat-running').textContent = running;
        $('stat-crashed').textContent = crashed;
        $('stat-restarts').textContent = restarts;
    }

    function renderProcessList() {
        const filter = $('search-input').value.trim().toLowerCase();
        const container = $('process-list');
        const filtered = processes.filter((p) =>
            !filter || p.name.toLowerCase().includes(filter) || p.command.toLowerCase().includes(filter)
        );

        if (filtered.length === 0) {
            container.innerHTML = `<div class="empty-hint">${processes.length ? 'No matching processes.' : 'No processes yet. Click "+ Add Process" to add a script or bot.'}</div>`;
            return;
        }

        container.innerHTML = filtered.map((p) => {
            const rt = p.runtime;
            const isSelected = p.id === selectedId;
            const isActive = rt.status === 'running' || rt.status === 'starting' || rt.status === 'restarting' || rt.status === 'scheduled';
            let modeLabel = p.mode === 'interval' ? `Every ${p.intervalMinutes}m` : 'Always-On';
            if (p.mode === 'daemon' && p.periodicRestartHours > 0) {
                modeLabel = `↻ ${p.periodicRestartHours}h`;
            }

            return `
                <div class="proc-card ${isSelected ? 'selected' : ''}" data-id="${p.id}">
                    <div class="proc-top">
                        <div class="proc-name">
                            <span class="status-dot dot-${rt.status}"></span>
                            <span>${escapeHtml(p.name)}</span>
                        </div>
                        <span class="badge-mode">${escapeHtml(modeLabel)}</span>
                    </div>
                    <div class="proc-sub">${escapeHtml(p.command)} ${escapeHtml(p.args || '')}</div>
                    <div class="proc-actions">
                        ${isActive
                            ? `<button class="btn-secondary small" data-action="stop" data-id="${p.id}">Stop</button>
                               <button class="btn-secondary small" data-action="restart" data-id="${p.id}">Restart</button>`
                            : `<button class="btn-primary small" data-action="start" data-id="${p.id}">Start</button>`
                        }
                        <button class="btn-ghost small" data-action="edit" data-id="${p.id}">Edit</button>
                        <button class="btn-ghost small" data-action="clone" data-id="${p.id}" title="Duplicate process">Clone</button>
                        <button class="btn-danger small" data-action="delete" data-id="${p.id}">Del</button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function formatShortTime(iso) {
        if (!iso) return '';
        try {
            return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch {
            return '';
        }
    }

    function renderInspectorHeader() {
        const p = processes.find((x) => x.id === selectedId);
        if (!p) {
            $('inspector-name').textContent = 'Select a process';
            $('inspector-meta').textContent = '';
            $('btn-clear-logs').disabled = true;
            $('btn-open-logfile').disabled = true;
            $('metrics-bar').classList.add('hidden');
            return;
        }

        const rt = p.runtime;
        $('inspector-name').textContent = p.name;
        const parts = [`Status: ${rt.status.toUpperCase()}`];
        if (rt.pid) parts.push(`PID ${rt.pid}`);
        if (rt.status === 'starting' && rt.nextRunAt) {
            parts.push(`Starts at ${formatShortTime(rt.nextRunAt)}`);
        }
        if (rt.nextRestartAt) {
            parts.push(`Next restart: ${formatShortTime(rt.nextRestartAt)}`);
        }
        if (rt.restarts > 0) parts.push(`Restarts: ${rt.restarts}`);
        if (p.pingdoeUrl) {
            parts.push(rt.lastPingOk === true ? 'Pingdoe: OK' : rt.lastPingOk === false ? 'Pingdoe: ERR' : 'Pingdoe: Ready');
        }
        $('inspector-meta').textContent = parts.join(' • ');
        $('btn-clear-logs').disabled = false;
        $('btn-open-logfile').disabled = false;

        const metricEntries = Object.entries(rt.metrics || {}).filter(([k]) => !k.startsWith('_'));
        const bar = $('metrics-bar');
        if (metricEntries.length > 0) {
            bar.classList.remove('hidden');
            bar.innerHTML = metricEntries.map(([k, v]) =>
                `<span class="metric-pill"><strong>${escapeHtml(k)}:</strong>${escapeHtml(typeof v === 'object' ? JSON.stringify(v) : v)}</span>`
            ).join('');
        } else {
            bar.classList.add('hidden');
        }
    }

    function appendLogLine(entry) {
        const term = $('log-terminal');
        const wasAtBottom = term.scrollHeight - term.scrollTop - term.clientHeight < 40;
        const line = document.createElement('div');
        line.className = `log-line log-${entry.stream}`;
        const time = entry.ts.slice(11, 19);

        const bodyHtml = entry.stream === 'system'
            ? escapeHtml(entry.text)
            : ansiParsers[entry.stream].renderLine(entry.text);

        line.innerHTML = `<span class="log-ts">${time}</span>${bodyHtml}`;
        term.appendChild(line);
        if (term.children.length > 500) term.removeChild(term.firstChild);
        if (wasAtBottom) term.scrollTop = term.scrollHeight;
    }

    async function selectProcess(id) {
        selectedId = id;
        resetAnsiParsers();
        renderProcessList();
        renderInspectorHeader();

        const term = $('log-terminal');
        term.innerHTML = '';
        if (!id) return;

        const logs = await api.getLogs(id);
        if (logs.length === 0) {
            term.innerHTML = '<div class="empty-hint">No output yet. Start this process to see live logs.</div>';
        } else {
            logs.forEach(appendLogLine);
            term.scrollTop = term.scrollHeight;
        }
    }

    // --- Process List Click Delegation ---
    $('process-list').addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (btn) {
            e.stopPropagation();
            const { action, id } = btn.dataset;
            if (action === 'start') await api.startProcess(id);
            else if (action === 'stop') await api.stopProcess(id);
            else if (action === 'restart') await api.restartProcess(id);
            else if (action === 'edit') openModal(processes.find((p) => p.id === id));
            else if (action === 'clone') {
                const cloned = await api.cloneProcess(id);
                if (cloned) {
                    upsertProcess(cloned);
                    selectProcess(cloned.id);
                    showToast(`Cloned "${cloned.name}"`);
                }
            } else if (action === 'delete') {
                const target = processes.find((p) => p.id === id);
                if (confirm(`Delete "${target?.name}"?`)) {
                    await api.deleteProcess(id);
                    processes = processes.filter((p) => p.id !== id);
                    if (selectedId === id) selectedId = null;
                    updateStats();
                    renderProcessList();
                    renderInspectorHeader();
                }
            }
            return;
        }
        const card = e.target.closest('.proc-card');
        if (card) selectProcess(card.dataset.id);
    });

    $('search-input').addEventListener('input', renderProcessList);
    $('btn-start-all').addEventListener('click', () => api.startAll());
    $('btn-stop-all').addEventListener('click', () => api.stopAll());

    $('btn-export').addEventListener('click', async () => {
        const res = await api.exportProcesses();
        if (!res.canceled) {
            showToast(`Exported ${res.count} process${res.count === 1 ? '' : 'es'}.`);
        }
    });

    $('btn-import').addEventListener('click', async () => {
        const res = await api.importProcesses();
        if (res.canceled) return;
        if (res.error) {
            showToast(res.error, true);
            return;
        }
        processes = res.processes || await api.getProcesses();
        updateStats();
        renderProcessList();
        if (!processes.some((p) => p.id === selectedId)) {
            selectProcess(processes[0]?.id || null);
        }
        showToast(`Imported ${res.count} process${res.count === 1 ? '' : 'es'}.`);
    });

    $('btn-clear-logs').addEventListener('click', async () => {
        if (!selectedId) return;
        await api.clearLogs(selectedId);
        resetAnsiParsers();
        $('log-terminal').innerHTML = '<div class="empty-hint">Logs cleared.</div>';
    });
    $('btn-open-logfile').addEventListener('click', () => selectedId && api.openLogFile(selectedId));

    // --- Add / Edit Modal ---
    function syncModeFields() {
        const isInterval = $('f-mode').value === 'interval';
        $('daemon-fields').classList.toggle('hidden', isInterval);
        $('interval-fields').classList.toggle('hidden', !isInterval);
    }
    $('f-mode').addEventListener('change', syncModeFields);

    function openModal(existing = null) {
        $('modal-title').textContent = existing ? `Edit: ${existing.name}` : 'Add Process';
        $('f-id').value = existing?.id || '';
        $('f-name').value = existing?.name || '';
        $('f-mode').value = existing?.mode || 'daemon';
        $('f-command').value = existing?.command || '';
        $('f-args').value = existing?.args || '';
        $('f-cwd').value = existing?.cwd || '';
        $('f-delay').value = existing?.restartDelaySec ?? 3;
        $('f-max-restarts').value = existing?.maxRestarts ?? 10;
        $('f-periodic-hours').value = existing?.periodicRestartHours ?? 0;
        $('f-startup-delay').value = existing?.startupDelaySec ?? 0;
        $('f-startup-delay-interval').value = existing?.startupDelaySec ?? 0;
        $('f-autorestart').checked = existing ? existing.autoRestart : true;
        $('f-autostart').checked = existing ? existing.autoStart : true;
        $('f-autostart-interval').checked = existing ? existing.autoStart : true;
        $('f-interval').value = existing?.intervalMinutes ?? 30;
        $('f-fatal').value = existing ? existing.fatalPatterns : 'Press any key to continue';
        $('f-env').value = existing?.envText || '';
        $('f-pingdoe-url').value = existing?.pingdoeUrl || '';
        $('f-ping-interval').value = existing?.pingIntervalSec ?? 60;
        $('ping-test-status').textContent = '';

        syncModeFields();
        $('process-modal').classList.remove('hidden');
        $('f-name').focus();
    }

    function closeModal() {
        $('process-modal').classList.add('hidden');
    }

    $('btn-add-process').addEventListener('click', () => openModal(null));
    $('btn-modal-close').addEventListener('click', closeModal);
    $('btn-modal-cancel').addEventListener('click', closeModal);

    document.querySelectorAll('.chip[data-cmd]').forEach((chip) => {
        chip.addEventListener('click', () => {
            $('f-command').value = chip.dataset.cmd;
        });
    });

    $('btn-browse-cmd').addEventListener('click', async () => {
        const p = await api.browseFile('Select Executable');
        if (p) $('f-command').value = p;
    });

    $('btn-browse-script').addEventListener('click', async () => {
        const p = await api.browseFile('Select Script File');
        if (!p) return;

        const sep = p.includes('\\') ? '\\' : '/';
        const dir = p.slice(0, p.lastIndexOf(sep));
        const fileName = p.slice(p.lastIndexOf(sep) + 1);
        const lower = fileName.toLowerCase();

        if (!$('f-cwd').value) $('f-cwd').value = dir;

        if (lower.endsWith('.bat') || lower.endsWith('.cmd')) {
            $('f-command').value = 'cmd.exe';
            $('f-args').value = fileName.includes(' ') ? `/c "${fileName}"` : `/c ${fileName}`;
            $('f-cwd').value = dir;
        } else {
            $('f-args').value = p.includes(' ') ? `"${p}"` : p;
            if (!$('f-command').value) {
                if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) $('f-command').value = 'node';
                else if (lower.endsWith('.py')) $('f-command').value = 'python';
                else if (lower.endsWith('.ps1')) {
                    $('f-command').value = 'powershell';
                    $('f-args').value = `-ExecutionPolicy Bypass -File "${p}"`;
                } else if (lower.endsWith('.sh')) $('f-command').value = 'bash';
            }
        }
    });

    $('btn-browse-cwd').addEventListener('click', async () => {
        const p = await api.browseFolder('Select Working Directory');
        if (p) $('f-cwd').value = p;
    });

    $('btn-test-ping').addEventListener('click', async () => {
        const url = $('f-pingdoe-url').value.trim();
        const statusEl = $('ping-test-status');
        statusEl.textContent = 'Sending test ping...';
        statusEl.style.color = '#94a3b8';
        const res = await api.testPingdoe(url);
        if (res.ok) {
            statusEl.textContent = `Ping succeeded (HTTP ${res.status}).`;
            statusEl.style.color = '#22c55e';
        } else {
            statusEl.textContent = `Ping failed: ${res.error || 'HTTP ' + res.status}`;
            statusEl.style.color = '#ef4444';
        }
    });

    $('process-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const isInterval = $('f-mode').value === 'interval';
        const payload = {
            id: $('f-id').value || undefined,
            name: $('f-name').value.trim(),
            mode: $('f-mode').value,
            command: $('f-command').value.trim(),
            args: $('f-args').value.trim(),
            cwd: $('f-cwd').value.trim(),
            restartDelaySec: Number($('f-delay').value) || 3,
            maxRestarts: Number($('f-max-restarts').value) || 0,
            periodicRestartHours: isInterval ? 0 : (Number($('f-periodic-hours').value) || 0),
            startupDelaySec: Number(isInterval ? $('f-startup-delay-interval').value : $('f-startup-delay').value) || 0,
            autoRestart: $('f-autorestart').checked,
            autoStart: isInterval ? $('f-autostart-interval').checked : $('f-autostart').checked,
            intervalMinutes: Number($('f-interval').value) || 30,
            fatalPatterns: $('f-fatal').value,
            envText: $('f-env').value,
            pingdoeUrl: $('f-pingdoe-url').value.trim(),
            pingIntervalSec: Number($('f-ping-interval').value) || 60
        };

        const saved = await api.saveProcess(payload);
        upsertProcess(saved);
        closeModal();
        selectProcess(saved.id);
    });

    // --- Settings ---
    async function loadSettingsUI() {
        const s = await api.getSettings();
        $('set-autostart').checked = s.autoStart !== false;
        $('set-tray').checked = s.minimizeToTray !== false;
        $('set-autoupdate').checked = s.autoUpdate !== false;
        $('set-stagger').value = s.staggerDelaySec ?? 3;
    }

    $('set-autostart').addEventListener('change', (e) => api.updateSettings({ autoStart: e.target.checked }));
    $('set-tray').addEventListener('change', (e) => api.updateSettings({ minimizeToTray: e.target.checked }));
    $('set-autoupdate').addEventListener('change', (e) => api.updateSettings({ autoUpdate: e.target.checked }));
    $('set-stagger').addEventListener('change', async (e) => {
        const val = Math.max(0, Math.round(Number(e.target.value) || 0));
        e.target.value = val;
        await api.updateSettings({ staggerDelaySec: val });
        showToast(`Staggered startup delay set to ${val}s.`);
    });

    $('btn-pingdoe-site').addEventListener('click', () => api.openExternal('https://pingdoe.com'));

    // --- Plugins Host + postMessage Telemetry Bridge ---
    function broadcastToPlugin(type, data) {
        const frame = $('plugin-frame');
        if (activePlugin && frame.contentWindow) {
            frame.contentWindow.postMessage({ source: 'refloow-process-manager', type, data }, '*');
        }
    }

window.addEventListener('message', async (e) => {
        if (!activePlugin || e.source !== $('plugin-frame').contentWindow) return;
        const msg = e.data;
        if (!msg || typeof msg !== 'object') return;

        const reply = (payload, error = null) => {
            if (!msg.reqId) return;
            broadcastToPlugin('response', { reqId: msg.reqId, ok: !error, data: payload, error });
        };

        try {
            if (msg.type === 'rpm:request-snapshot') {
                broadcastToPlugin('snapshot', processes);
                reply(processes);
            } else if (msg.type === 'rpm:start' && msg.id) {
                reply(await api.startProcess(msg.id));
            } else if (msg.type === 'rpm:stop' && msg.id) {
                reply(await api.stopProcess(msg.id));
            } else if (msg.type === 'rpm:restart' && msg.id) {
                reply(await api.restartProcess(msg.id));
            } else if (msg.type === 'rpm:get-logs' && msg.id) {
                reply(await api.getLogs(msg.id));
            } else if (msg.type === 'rpm:list-configs' && msg.id) {
                reply(await api.listProcessConfigs(msg.id));
            } else if (msg.type === 'rpm:read-file' && msg.id && msg.path) {
                reply(await api.readProcessFile(msg.id, msg.path));
            } else if (msg.type === 'rpm:write-file' && msg.id && msg.path) {
                reply(await api.writeProcessFile(msg.id, msg.path, msg.content));
            }
        } catch (err) {
            reply(null, err.message || String(err));
        }
    });

    function openPlugin(plugin) {
        activePlugin = plugin;
        $('plugin-view-title').textContent = `${plugin.name} v${plugin.version}`;
        $('plugin-view-desc').textContent = plugin.description || `by ${plugin.author}`;
        const frame = $('plugin-frame');
        frame.src = plugin.entryUrl;
        frame.onload = () => broadcastToPlugin('snapshot', processes);

        document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
        document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
        $('view-plugin').classList.add('active');
        const activeBtn = document.querySelector(`.nav-btn[data-plugin-id="${plugin.id}"]`);
        if (activeBtn) activeBtn.classList.add('active');
    }

    function renderPluginsNav() {
        const list = $('plugin-nav-list');
        if (plugins.length === 0) {
            list.innerHTML = '<div class="sidebar-empty">No plugins installed</div>';
            return;
        }
        list.innerHTML = plugins.map((pl) =>
            `<button class="nav-btn" data-plugin-id="${escapeHtml(pl.id)}">${escapeHtml(pl.name)}</button>`
        ).join('');

        list.querySelectorAll('.nav-btn[data-plugin-id]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const found = plugins.find((x) => x.id === btn.dataset.pluginId);
                if (found) openPlugin(found);
            });
        });
    }

    async function reloadPlugins() {
        plugins = await api.reloadPlugins();
        renderPluginsNav();
        showToast(`Loaded ${plugins.length} plugin${plugins.length === 1 ? '' : 's'}.`);
    }

    $('btn-open-plugins').addEventListener('click', () => api.openPluginsFolder());
    $('btn-settings-plugins').addEventListener('click', () => api.openPluginsFolder());
    $('btn-reload-plugins').addEventListener('click', reloadPlugins);
    $('btn-settings-reload').addEventListener('click', reloadPlugins);
    $('btn-plugin-reload').addEventListener('click', () => activePlugin && openPlugin(activePlugin));

    // --- Real-Time Events from Main Process ---
    function upsertProcess(snapshot) {
        const idx = processes.findIndex((p) => p.id === snapshot.id);
        if (idx >= 0) processes[idx] = snapshot;
        else processes.push(snapshot);
        updateStats();
        renderProcessList();
        if (selectedId === snapshot.id) renderInspectorHeader();
        broadcastToPlugin('process-state', snapshot);
    }

    api.onProcessState(upsertProcess);

    api.onProcessLog((entry) => {
        if (entry.id === selectedId) {
            const term = $('log-terminal');
            if (term.querySelector('.empty-hint')) term.innerHTML = '';
            appendLogLine(entry);
        }
        broadcastToPlugin('process-log', entry);
    });

    api.onProcessMetric((payload) => {
        broadcastToPlugin('process-metric', payload);
    });

    // --- Bootstrap ---
    async function init() {
        processes = await api.getProcesses();
        plugins = await api.getPlugins();
        await loadSettingsUI();
        updateStats();
        renderProcessList();
        renderPluginsNav();
        if (processes.length > 0) selectProcess(processes[0].id);
    }

    init();
})();
