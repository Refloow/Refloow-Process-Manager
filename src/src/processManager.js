const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let pty = null;
try {
    pty = require('node-pty');
} catch (err) {
    console.warn('node-pty not available, falling back to standard child_process.spawn:', err.message);
}

const MAX_MEMORY_LOGS = 500;
const MAX_LOG_FILE_BYTES = 5 * 1024 * 1024; // 5 MB rotation cap
const HEALTHY_UPTIME_MS = 60 * 1000;
const MAX_PERIODIC_RESTART_HOURS = 500; // Stays safely below 32-bit setTimeout limit (~24.8 days)
const METRIC_PREFIX = '@@REFLOOW_METRIC ';
const ANSI_REGEX = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[A-Za-z])/g;

function stripAnsi(str) {
    return String(str).replace(ANSI_REGEX, '');
}

function splitArgs(input) {
    if (!input || !input.trim()) return [];
    const args = [];
    let current = '';
    let quote = null;

    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
            if (ch === quote) {
                quote = null;
            } else {
                current += ch;
            }
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (/\s/.test(ch)) {
            if (current.length > 0) {
                args.push(current);
                current = '';
            }
        } else {
            current += ch;
        }
    }
    if (current.length > 0) args.push(current);
    return args;
}

function parseEnvText(envText) {
    const out = {};
    if (!envText) return out;
    for (const rawLine of envText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const idx = line.indexOf('=');
        if (idx <= 0) continue;
        const key = line.slice(0, idx).trim();
        const val = line.slice(idx + 1).trim();
        if (key) out[key] = val;
    }
    return out;
}

class ProcessManager extends EventEmitter {
    constructor(dataDir) {
        super();
        this.dataDir = dataDir;
        this.configPath = path.join(dataDir, 'processes.json');
        this.logsDir = path.join(dataDir, 'logs');
        fs.mkdirSync(this.logsDir, { recursive: true });

        this.configs = new Map();
        this.runtimes = new Map();
        this.loadConfigs();
    }

    loadConfigs() {
        try {
            if (!fs.existsSync(this.configPath)) return;
            const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
            if (!Array.isArray(parsed)) return;
            for (const cfg of parsed) {
                if (!cfg || !cfg.id) continue;
                this.configs.set(cfg.id, this.normalizeConfig(cfg));
                this.runtimes.set(cfg.id, this.createRuntimeState());
            }
        } catch (err) {
            console.error('Failed to load processes.json:', err.message);
        }
    }

    persistConfigs() {
        try {
            const arr = Array.from(this.configs.values());
            fs.writeFileSync(this.configPath, JSON.stringify(arr, null, 2), 'utf8');
        } catch (err) {
            console.error('Failed to save processes.json:', err.message);
        }
    }

    normalizeConfig(raw) {
        const periodicHrs = Number(raw.periodicRestartHours ?? 0);
        const startupDelay = Number(raw.startupDelaySec ?? 0);
        return {
            id: raw.id || crypto.randomUUID(),
            name: String(raw.name || 'Untitled Process').trim(),
            mode: raw.mode === 'interval' ? 'interval' : 'daemon',
            command: String(raw.command || '').trim(),
            args: String(raw.args || '').trim(),
            cwd: String(raw.cwd || '').trim(),
            envText: String(raw.envText || ''),
            autoStart: raw.autoStart !== false,
            autoRestart: raw.autoRestart !== false,
            maxRestarts: Math.max(0, Number(raw.maxRestarts ?? 10)),
            restartDelaySec: Math.max(1, Number(raw.restartDelaySec ?? 3)),
            periodicRestartHours: Number.isFinite(periodicHrs)
                ? Math.min(MAX_PERIODIC_RESTART_HOURS, Math.max(0, periodicHrs))
                : 0,
            startupDelaySec: Number.isFinite(startupDelay) ? Math.max(0, Math.round(startupDelay)) : 0,
            intervalMinutes: Math.max(1, Number(raw.intervalMinutes ?? 30)),
            fatalPatterns: String(raw.fatalPatterns ?? 'Press any key to continue'),
            hideMetricLogs: raw.hideMetricLogs !== false,
            pingdoeUrl: String(raw.pingdoeUrl || '').trim(),
            pingIntervalSec: Math.max(30, Number(raw.pingIntervalSec ?? 60))
        };
    }

    createRuntimeState() {
        return {
            status: 'stopped', // stopped | starting | running | restarting | scheduled | crashed
            pid: null,
            child: null,
            isPty: false,
            startedAt: null,
            lastExitCode: null,
            lastExitAt: null,
            nextRunAt: null,
            nextRestartAt: null,
            restarts: 0,
            consecutiveCrashes: 0,
            manualStop: false,
            startupDelayTimer: null,
            restartTimer: null,
            periodicRestartTimer: null,
            scheduleTimer: null,
            healthyTimer: null,
            pingTimer: null,
            lastPingAt: null,
            lastPingOk: null,
            metrics: {},
            logs: []
        };
    }

    getSnapshot(id) {
        const cfg = this.configs.get(id);
        const rt = this.runtimes.get(id);
        if (!cfg || !rt) return null;
        return {
            ...cfg,
            runtime: {
                status: rt.status,
                pid: rt.pid,
                startedAt: rt.startedAt,
                lastExitCode: rt.lastExitCode,
                lastExitAt: rt.lastExitAt,
                nextRunAt: rt.nextRunAt,
                nextRestartAt: rt.nextRestartAt,
                restarts: rt.restarts,
                consecutiveCrashes: rt.consecutiveCrashes,
                lastPingAt: rt.lastPingAt,
                lastPingOk: rt.lastPingOk,
                metrics: rt.metrics
            }
        };
    }

    list() {
        return Array.from(this.configs.keys()).map((id) => this.getSnapshot(id));
    }

    getSummary() {
        let running = 0;
        let crashed = 0;
        let totalRestarts = 0;
        for (const rt of this.runtimes.values()) {
            if (rt.status === 'running' || rt.status === 'scheduled' || rt.status === 'starting') running++;
            if (rt.status === 'crashed' || rt.status === 'restarting') crashed++;
            totalRestarts += rt.restarts;
        }
        return {
            total: this.configs.size,
            running,
            crashed,
            totalRestarts
        };
    }

    save(rawConfig) {
        const cfg = this.normalizeConfig(rawConfig);
        const existed = this.configs.has(cfg.id);
        this.configs.set(cfg.id, cfg);
        if (!existed) {
            this.runtimes.set(cfg.id, this.createRuntimeState());
        } else {
            // Re-apply periodic restart timer immediately if process is currently running
            const rt = this.runtimes.get(cfg.id);
            if (rt && rt.child && rt.status === 'running' && cfg.mode === 'daemon') {
                this.schedulePeriodicRestart(cfg.id, rt.child);
            }
        }
        this.persistConfigs();
        const snap = this.getSnapshot(cfg.id);
        this.emit('state', snap);
        return snap;
    }

    clone(id) {
        const existing = this.configs.get(id);
        if (!existing) return null;
        const cloned = this.normalizeConfig({
            ...existing,
            id: crypto.randomUUID(),
            name: `${existing.name} (Copy)`
        });
        this.configs.set(cloned.id, cloned);
        this.runtimes.set(cloned.id, this.createRuntimeState());
        this.persistConfigs();
        const snap = this.getSnapshot(cloned.id);
        this.emit('state', snap);
        return snap;
    }

    exportConfigs() {
        return {
            app: 'Refloow Process Manager',
            version: 1,
            exportedAt: new Date().toISOString(),
            processes: Array.from(this.configs.values())
        };
    }

    async importConfigs(rawPayload, { replace = false } = {}) {
        const list = Array.isArray(rawPayload)
            ? rawPayload
            : (rawPayload && Array.isArray(rawPayload.processes) ? rawPayload.processes : null);

        if (!list) {
            throw new Error('Invalid backup file: expected a Refloow export JSON or array of processes.');
        }

        if (replace) {
            await this.stopAll();
            this.configs.clear();
            this.runtimes.clear();
        }

        const imported = [];
        for (const item of list) {
            if (!item || typeof item !== 'object' || !item.command) continue;
            // Assign fresh IDs on merge so existing processes are never overwritten
            const normalized = this.normalizeConfig({
                ...item,
                id: replace && item.id && !this.configs.has(item.id) ? item.id : crypto.randomUUID()
            });
            this.configs.set(normalized.id, normalized);
            this.runtimes.set(normalized.id, this.createRuntimeState());
            const snap = this.getSnapshot(normalized.id);
            imported.push(snap);
            this.emit('state', snap);
        }

        this.persistConfigs();
        return { count: imported.length, processes: this.list() };
    }

    async remove(id) {
        await this.stop(id);
        this.configs.delete(id);
        this.runtimes.delete(id);
        this.persistConfigs();
    }

    getLogFilePath(id) {
        return path.join(this.logsDir, `${id}.log`);
    }

    getLogs(id) {
        const rt = this.runtimes.get(id);
        return rt ? rt.logs : [];
    }

    clearLogs(id) {
        const rt = this.runtimes.get(id);
        if (rt) rt.logs = [];
        const filePath = this.getLogFilePath(id);
        try {
            if (fs.existsSync(filePath)) fs.writeFileSync(filePath, '');
        } catch {}
        return true;
    }

    appendLog(id, stream, text) {
        const rt = this.runtimes.get(id);
        if (!rt) return;

        const entry = {
            id,
            ts: new Date().toISOString(),
            stream, // stdout | stderr | system
            text
        };

        rt.logs.push(entry);
        if (rt.logs.length > MAX_MEMORY_LOGS) {
            rt.logs.splice(0, rt.logs.length - MAX_MEMORY_LOGS);
        }

        try {
            const filePath = this.getLogFilePath(id);
            if (fs.existsSync(filePath) && fs.statSync(filePath).size > MAX_LOG_FILE_BYTES) {
                fs.renameSync(filePath, `${filePath}.old`);
            }
            fs.appendFileSync(filePath, `[${entry.ts}] [${stream.toUpperCase()}] ${stripAnsi(text)}\n`);
        } catch {}

        this.emit('log', entry);
    }

    clearTimers(rt) {
        if (rt.startupDelayTimer) { clearTimeout(rt.startupDelayTimer); rt.startupDelayTimer = null; }
        if (rt.restartTimer) { clearTimeout(rt.restartTimer); rt.restartTimer = null; }
        if (rt.periodicRestartTimer) { clearTimeout(rt.periodicRestartTimer); rt.periodicRestartTimer = null; }
        if (rt.scheduleTimer) { clearTimeout(rt.scheduleTimer); rt.scheduleTimer = null; }
        if (rt.healthyTimer) { clearTimeout(rt.healthyTimer); rt.healthyTimer = null; }
        if (rt.pingTimer) { clearInterval(rt.pingTimer); rt.pingTimer = null; }
        rt.nextRestartAt = null;
    }

    schedulePeriodicRestart(id, expectedChild) {
        const cfg = this.configs.get(id);
        const rt = this.runtimes.get(id);
        if (!cfg || !rt) return;

        if (rt.periodicRestartTimer) {
            clearTimeout(rt.periodicRestartTimer);
            rt.periodicRestartTimer = null;
        }
        rt.nextRestartAt = null;

        if (cfg.mode !== 'daemon' || !cfg.periodicRestartHours || cfg.periodicRestartHours <= 0) {
            return;
        }

        const delayMs = Math.round(cfg.periodicRestartHours * 60 * 60 * 1000);
        rt.nextRestartAt = new Date(Date.now() + delayMs).toISOString();
        this.appendLog(id, 'system', `Scheduled periodic restart every ${cfg.periodicRestartHours}h.`);

        rt.periodicRestartTimer = setTimeout(async () => {
            if (rt.child !== expectedChild || rt.manualStop) return;
            this.appendLog(id, 'system', `Periodic restart timer reached (${cfg.periodicRestartHours}h) — restarting cleanly...`);
            await this.restart(id);
        }, delayMs);
    }

    start(id, { delaySec = 0 } = {}) {
        const cfg = this.configs.get(id);
        const rt = this.runtimes.get(id);
        if (!cfg || !rt) return null;

        if (rt.child || rt.status === 'starting') return this.getSnapshot(id);

        this.clearTimers(rt);
        rt.manualStop = false;
        rt.consecutiveCrashes = 0;

        const waitSec = Math.max(0, Number(delaySec) || 0);
        if (waitSec > 0) {
            rt.status = 'starting';
            rt.nextRunAt = new Date(Date.now() + waitSec * 1000).toISOString();
            this.appendLog(id, 'system', `Delayed startup: launching in ${waitSec}s...`);
            rt.startupDelayTimer = setTimeout(() => {
                rt.startupDelayTimer = null;
                if (!rt.manualStop) this.spawnProcess(id);
            }, waitSec * 1000);
            this.emit('state', this.getSnapshot(id));
            return this.getSnapshot(id);
        }

        this.spawnProcess(id);
        return this.getSnapshot(id);
    }

    spawnProcess(id) {
        const cfg = this.configs.get(id);
        const rt = this.runtimes.get(id);
        if (!cfg || !rt || rt.manualStop) return;

        if (!cfg.command) {
            rt.status = 'crashed';
            this.appendLog(id, 'system', 'Cannot start: no command or executable configured.');
            this.emit('state', this.getSnapshot(id));
            return;
        }

        const args = splitArgs(cfg.args);
        const cwd = cfg.cwd && fs.existsSync(cfg.cwd)
            ? cfg.cwd
            : (fs.existsSync(cfg.command) ? path.dirname(cfg.command) : process.cwd());

        const env = {
            ...process.env,
            FORCE_COLOR: '3',
            CLICOLOR_FORCE: '1',
            COLORTERM: 'truecolor',
            ...parseEnvText(cfg.envText)
        };

        this.appendLog(id, 'system', `Launching: ${cfg.command} ${args.join(' ')} (cwd: ${cwd})`);

        const fatalMatchers = cfg.fatalPatterns
            .split(/[\r\n,]+/)
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);

        const buffers = { stdout: '', stderr: '' };
        const flushTimers = { stdout: null, stderr: null };
        let suppressingCountdown = false;

        let child = null;
        let usingPty = false;

        const processLine = (streamName, rawLine) => {
            const segments = rawLine.split('\r').filter((s) => s.length > 0);
            const line = segments.length > 0 ? segments[segments.length - 1] : '';
            const plain = stripAnsi(line);

            if (usingPty && plain.trim().length === 0) return;

            if (/^Waiting for \d+ seconds/i.test(plain.trim())) {
                if (suppressingCountdown) return;
                suppressingCountdown = true;
            } else if (plain.trim().length > 0) {
                suppressingCountdown = false;
            }

            if (plain.startsWith(METRIC_PREFIX)) {
                try {
                    const data = JSON.parse(plain.slice(METRIC_PREFIX.length));
                    rt.metrics = { ...rt.metrics, ...data, _updatedAt: new Date().toISOString() };
                    this.emit('metric', { id, metrics: rt.metrics });
                    this.emit('state', this.getSnapshot(id));
                    if (cfg.hideMetricLogs) return;
                } catch {}
            }

            this.appendLog(id, streamName, line);

            if (fatalMatchers.length > 0 && rt.child === child) {
                const lower = plain.toLowerCase();
                const hit = fatalMatchers.find((m) => lower.includes(m));
                if (hit) {
                    this.appendLog(id, 'system', `Watchdog matched fatal pattern "${hit}" — terminating hung process...`);
                    this.killChild(child, rt.pid, usingPty);
                }
            }
        };

        const handleOutput = (streamName, chunk) => {
            if (flushTimers[streamName]) {
                clearTimeout(flushTimers[streamName]);
                flushTimers[streamName] = null;
            }

            buffers[streamName] += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
            const parts = buffers[streamName].split(/\r?\n/);
            buffers[streamName] = parts.pop();

            for (const line of parts) {
                processLine(streamName, line);
            }

            if (buffers[streamName].length > 0) {
                flushTimers[streamName] = setTimeout(() => {
                    if (buffers[streamName].length > 0) {
                        const leftover = buffers[streamName];
                        buffers[streamName] = '';
                        processLine(streamName, leftover);
                    }
                }, 150);
            }
        };

        const handleExit = (code, signal) => {
            for (const s of ['stdout', 'stderr']) {
                if (flushTimers[s]) {
                    clearTimeout(flushTimers[s]);
                    flushTimers[s] = null;
                }
            }

            if (rt.child !== child) return;

            for (const s of ['stdout', 'stderr']) {
                if (buffers[s]) {
                    processLine(s, buffers[s]);
                    buffers[s] = '';
                }
            }

            this.clearTimers(rt);
            rt.child = null;
            rt.isPty = false;
            rt.pid = null;
            rt.lastExitCode = code;
            rt.lastExitAt = new Date().toISOString();

            const reason = signal ? `signal ${signal}` : `exit code ${code}`;
            this.appendLog(id, 'system', `Process exited (${reason}).`);

            if (rt.manualStop) {
                rt.status = 'stopped';
                this.emit('state', this.getSnapshot(id));
                return;
            }

            if (cfg.mode === 'interval') {
                if (code === 0 && cfg.pingdoeUrl) {
                    this.triggerHeartbeat(id);
                }
                const delayMs = cfg.intervalMinutes * 60 * 1000;
                rt.status = 'scheduled';
                rt.nextRunAt = new Date(Date.now() + delayMs).toISOString();
                this.appendLog(id, 'system', `Next scheduled run in ${cfg.intervalMinutes} min.`);
                rt.scheduleTimer = setTimeout(() => this.spawnProcess(id), delayMs);
                this.emit('state', this.getSnapshot(id));
                return;
            }

            if (cfg.autoRestart) {
                rt.consecutiveCrashes++;
                if (cfg.maxRestarts > 0 && rt.consecutiveCrashes > cfg.maxRestarts) {
                    rt.status = 'crashed';
                    this.appendLog(id, 'system', `Stopped auto-restarting after ${cfg.maxRestarts} consecutive failures.`);
                    this.emit('state', this.getSnapshot(id));
                    return;
                }

                const backoffSec = Math.min(300, cfg.restartDelaySec * Math.pow(2, Math.min(rt.consecutiveCrashes - 1, 5)));
                rt.status = 'restarting';
                rt.restarts++;
                rt.nextRunAt = new Date(Date.now() + backoffSec * 1000).toISOString();
                this.appendLog(id, 'system', `Auto-restarting in ${backoffSec}s (attempt ${rt.consecutiveCrashes}${cfg.maxRestarts ? '/' + cfg.maxRestarts : ''})...`);

                rt.restartTimer = setTimeout(() => this.spawnProcess(id), backoffSec * 1000);
                this.emit('state', this.getSnapshot(id));
            } else {
                rt.status = code === 0 ? 'stopped' : 'crashed';
                this.emit('state', this.getSnapshot(id));
            }
        };

        if (pty) {
            try {
                child = pty.spawn(cfg.command, args, {
                    name: 'xterm-256color',
                    cols: 140,
                    rows: 36,
                    cwd,
                    env
                });
                usingPty = true;
            } catch (err) {
                this.appendLog(id, 'system', `PTY spawn failed (${err.message}), retrying with standard spawn...`);
                child = null;
            }
        }

        if (!child) {
            try {
                const isUnix = process.platform !== 'win32';
                child = spawn(cfg.command, args, {
                    cwd,
                    env,
                    stdio: ['ignore', 'pipe', 'pipe'],
                    windowsHide: true,
                    detached: isUnix
                });
            } catch (err) {
                rt.status = 'crashed';
                this.appendLog(id, 'system', `Spawn error: ${err.message}`);
                this.emit('state', this.getSnapshot(id));
                return;
            }
        }

        rt.child = child;
        rt.isPty = usingPty;
        rt.pid = child.pid || null;
        rt.status = 'running';
        rt.startedAt = new Date().toISOString();
        rt.nextRunAt = null;

        if (usingPty) {
            child.onData((data) => handleOutput('stdout', data));
            child.onExit(({ exitCode, signal }) => handleExit(exitCode, signal));
        } else {
            child.stdout.on('data', (chunk) => handleOutput('stdout', chunk));
            child.stderr.on('data', (chunk) => handleOutput('stderr', chunk));
            child.on('error', (err) => this.appendLog(id, 'system', `Process error: ${err.message}`));
            child.on('close', (code, signal) => handleExit(code, signal));
        }

        if (cfg.mode === 'daemon') {
            rt.healthyTimer = setTimeout(() => {
                if (rt.child === child) {
                    rt.consecutiveCrashes = 0;
                    this.emit('state', this.getSnapshot(id));
                }
            }, HEALTHY_UPTIME_MS);

            // Scheduled periodic restart
            this.schedulePeriodicRestart(id, child);

            if (cfg.pingdoeUrl) {
                this.triggerHeartbeat(id);
                rt.pingTimer = setInterval(() => {
                    if (rt.child === child && rt.status === 'running') {
                        this.triggerHeartbeat(id);
                    }
                }, cfg.pingIntervalSec * 1000);
            }
        }

        this.emit('state', this.getSnapshot(id));
    }

    async killChild(child, pid, isPty) {
        if (pid) await this.killProcessTree(pid);
        if (isPty && child) {
            try { child.kill(); } catch {}
        }
    }

    killProcessTree(pid) {
        return new Promise((resolve) => {
            if (!pid) return resolve();

            if (process.platform === 'win32') {
                const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
                    windowsHide: true,
                    stdio: 'ignore'
                });
                killer.on('close', () => resolve());
                killer.on('error', () => resolve());
            } else {
                try {
                    process.kill(-pid, 'SIGTERM');
                } catch {
                    try { process.kill(pid, 'SIGTERM'); } catch {}
                }
                setTimeout(() => {
                    try { process.kill(-pid, 'SIGKILL'); } catch {}
                    resolve();
                }, 2500);
            }
        });
    }

    async stop(id) {
        const rt = this.runtimes.get(id);
        if (!rt) return null;

        rt.manualStop = true;
        this.clearTimers(rt);
        rt.nextRunAt = null;

        if (rt.child) {
            this.appendLog(id, 'system', 'Stopping process...');
            await this.killChild(rt.child, rt.pid, rt.isPty);
        }

        rt.child = null;
        rt.isPty = false;
        rt.pid = null;
        rt.status = 'stopped';
        this.emit('state', this.getSnapshot(id));
        return this.getSnapshot(id);
    }

    async restart(id) {
        await this.stop(id);
        return this.start(id);
    }

    startBatch(ids, staggerSec = 0) {
        const step = Math.max(0, Number(staggerSec) || 0);
        let slot = 0;
        for (const id of ids) {
            const cfg = this.configs.get(id);
            const rt = this.runtimes.get(id);
            if (!cfg || !rt) continue;
            if (rt.child || rt.status === 'starting') continue;

            const totalDelay = (slot * step) + (cfg.startupDelaySec || 0);
            this.start(id, { delaySec: totalDelay });
            slot++;
        }
        return this.list();
    }

    startAll(staggerSec = 0) {
        return this.startBatch(Array.from(this.configs.keys()), staggerSec);
    }

    startAllAuto(staggerSec = 0) {
        const autoIds = [];
        for (const [id, cfg] of this.configs.entries()) {
            if (cfg.autoStart) autoIds.push(id);
        }
        return this.startBatch(autoIds, staggerSec);
    }

    async stopAll() {
        await Promise.all(Array.from(this.configs.keys()).map((id) => this.stop(id)));
        return this.list();
    }

    // --- Pingdoe Heartbeat Integration ---
    async sendPingdoePing(url) {
        if (!url || !/^https?:\/\//i.test(url)) {
            return { ok: false, error: 'URL must start with http:// or https://' };
        }
        try {
            const res = await fetch(url, {
                method: 'GET',
                signal: AbortSignal.timeout(8000),
                headers: { 'User-Agent': 'Refloow-Process-Manager/1.0' }
            });
            return { ok: res.ok, status: res.status };
        } catch (err) {
            return { ok: false, error: err.message };
        }
    }

    async triggerHeartbeat(id) {
        const cfg = this.configs.get(id);
        const rt = this.runtimes.get(id);
        if (!cfg || !rt || !cfg.pingdoeUrl) return;

        const result = await this.sendPingdoePing(cfg.pingdoeUrl);
        rt.lastPingAt = new Date().toISOString();
        rt.lastPingOk = result.ok;
        if (!result.ok) {
            this.appendLog(id, 'system', `Pingdoe heartbeat failed: ${result.error || 'HTTP ' + result.status}`);
        }
        this.emit('state', this.getSnapshot(id));
    }
}

module.exports = ProcessManager;


// Copyright notice

/* Refloow Process Manager
 * Copyright (C) 2026  Veljko Vuckovic (Refloow) <legal@refloow.com>
 * Code origin: https://github.com/Refloow/Refloow-Process-Manager
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */
