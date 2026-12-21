const { shell } = require('electron');
const { pathToFileURL } = require('url');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const MAX_CONFIG_BYTES = 512 * 1024; // 512 KB safety cap
const MAX_SCAN_DEPTH = 3;
const ALLOWED_CONFIG_EXTS = new Set(['.json', '.js', '.cjs', '.env', '.ini', '.cfg', '.yml', '.yaml', '.toml', '.txt']);
const IGNORED_CONFIG_NAMES = new Set([
    'package.json',
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'tsconfig.json',
    'jsconfig.json',
    'index.js',
    'main.js',
    'app.js',
    'bot.js'
]);
const SKIP_DIRS = new Set([
    'node_modules',
    '.git',
    '.vscode',
    '.idea',
    'logs',
    'log',
    'backups',
    'backup',
    'dist',
    'build',
    'release',
    'coverage'
]);
const SETTINGS_DIR_NAMES = new Set(['settings', 'config', 'configs']);

class PluginManager {
    constructor(dataDir) {
        this.pluginsDir = path.join(dataDir, 'plugins');
        this.plugins = [];
        this.ensurePluginsDir();
        this.scan();
    }

    ensurePluginsDir() {
        fs.mkdirSync(this.pluginsDir, { recursive: true });
        const readmePath = path.join(this.pluginsDir, 'README.txt');
        if (!fs.existsSync(readmePath)) {
            fs.writeFileSync(
                readmePath,
                [
                    'Refloow Process Manager — Plugins Folder',
                    '========================================',
                    'Drop extracted plugin folders here and click "Reload Plugins" inside the app.',
                    '',
                    'Each plugin folder must contain a manifest.json file:',
                    '{',
                    '  "id": "refloow-steam-bot-panel",',
                    '  "name": "Steam Bot Panel",',
                    '  "version": "1.0.0",',
                    '  "description": "Live Steam bot stats & visual settings editor",',
                    '  "entry": "index.html"',
                    '}'
                ].join('\n'),
                'utf8'
            );
        }
    }

    scan() {
        this.ensurePluginsDir();
        const found = [];

        let entries = [];
        try {
            entries = fs.readdirSync(this.pluginsDir, { withFileTypes: true });
        } catch {
            return found;
        }

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const folder = path.join(this.pluginsDir, entry.name);
            const manifestPath = path.join(folder, 'manifest.json');
            if (!fs.existsSync(manifestPath)) continue;

            try {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                if (!manifest.id || !manifest.name || !manifest.entry) continue;

                const resolvedEntry = path.resolve(folder, manifest.entry);
                if (!resolvedEntry.startsWith(folder + path.sep) || !fs.existsSync(resolvedEntry)) {
                    continue;
                }

                found.push({
                    id: String(manifest.id),
                    name: String(manifest.name),
                    version: String(manifest.version || '1.0.0'),
                    description: String(manifest.description || ''),
                    author: String(manifest.author || 'Refloow'),
                    entryUrl: pathToFileURL(resolvedEntry).href
                });
            } catch (err) {
                console.warn(`Skipped invalid plugin in ${entry.name}:`, err.message);
            }
        }

        this.plugins = found;
        return found;
    }

    list() {
        return this.plugins;
    }

    openPluginsFolder() {
        this.ensurePluginsDir();
        return shell.openPath(this.pluginsDir);
    }

    // --- Safe Per-Process Config Access (Scoped Strictly to Process Working Directory) ---
    resolveSafePath(cwd, relativePath) {
        if (!cwd || !fs.existsSync(cwd)) {
            throw new Error('Process has no valid Working Directory configured.');
        }
        const root = path.resolve(cwd);
        const target = path.resolve(root, String(relativePath || ''));

        const rootNorm = process.platform === 'win32' ? root.toLowerCase() : root;
        const targetNorm = process.platform === 'win32' ? target.toLowerCase() : target;

        if (!targetNorm.startsWith(rootNorm + path.sep)) {
            throw new Error('Blocked path outside process working directory.');
        }

        const base = path.basename(target).toLowerCase();
        const ext = base === '.env' || base.startsWith('.env.') ? '.env' : path.extname(base);
        if (!ALLOWED_CONFIG_EXTS.has(ext)) {
            throw new Error(`File type "${ext || base}" is not editable through plugins.`);
        }

        return target;
    }

    listProcessConfigs(cwd) {
        if (!cwd || !fs.existsSync(cwd)) return [];
        const root = path.resolve(cwd);
        const results = [];
        const seen = new Set();

        const walk = (dir, relPrefix, depth, insideSettingsDir) => {
            if (depth > MAX_SCAN_DEPTH) return;
            let items = [];
            try {
                items = fs.readdirSync(dir, { withFileTypes: true });
            } catch {
                return;
            }

            for (const item of items) {
                const lower = item.name.toLowerCase();
                if (item.isDirectory()) {
                    if (SKIP_DIRS.has(lower) || lower.startsWith('.')) continue;
                    const nextRel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
                    walk(
                        path.join(dir, item.name),
                        nextRel,
                        depth + 1,
                        insideSettingsDir || SETTINGS_DIR_NAMES.has(lower)
                    );
                    continue;
                }

                if (!item.isFile()) continue;
                if (IGNORED_CONFIG_NAMES.has(lower) || lower.endsWith('.bak')) continue;

                const isEnv = lower === '.env' || lower.startsWith('.env.');
                const isJson = lower.endsWith('.json');
                const isJs = lower.endsWith('.js') || lower.endsWith('.cjs');
                const isConfigJs = isJs && (
                    insideSettingsDir ||
                    lower.includes('config') ||
                    lower.includes('setting')
                );

                if (!isEnv && !isJson && !isConfigJs) continue;

                const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
                const key = rel.toLowerCase();
                if (seen.has(key)) continue;
                seen.add(key);

                results.push({
                    path: rel,
                    name: item.name,
                    type: isJson ? 'json' : isEnv ? 'env' : 'js'
                });
            }
        };

        walk(root, '', 0, false);

        // Prioritize app/SETTINGS/config.js and root config.js / config.json first
        results.sort((a, b) => {
            const score = (f) => {
                const p = f.path.toLowerCase();
                const n = f.name.toLowerCase();
                if (p === 'app/settings/config.js') return 0;
                if (p === 'settings/config.js') return 1;
                if (p === 'config.js') return 2;
                if (p === 'app/settings/config.json') return 3;
                if (p === 'config.json') return 4;
                if (n === 'config.js' || n === 'config.json') return 5;
                if (p.includes('settings/')) return 6;
                if (n === '.env') return 7;
                return 10;
            };
            return score(a) - score(b) || a.path.localeCompare(b.path);
        });

        return results;
    }

    readProcessFile(cwd, relativePath) {
        const fullPath = this.resolveSafePath(cwd, relativePath);
        if (!fs.existsSync(fullPath)) {
            throw new Error(`File not found: ${relativePath}`);
        }
        const stat = fs.statSync(fullPath);
        if (stat.size > MAX_CONFIG_BYTES) {
            throw new Error('Config file exceeds 512 KB limit.');
        }
        return {
            path: relativePath,
            content: fs.readFileSync(fullPath, 'utf8')
        };
    }

    writeProcessFile(cwd, relativePath, content) {
        const fullPath = this.resolveSafePath(cwd, relativePath);
        const text = String(content ?? '');
        if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) {
            throw new Error('Config content exceeds 512 KB limit.');
        }

        const ext = path.extname(fullPath).toLowerCase();

        // Validate syntax before overwriting so a broken edit never nukes a bot config
        if (ext === '.json') {
            JSON.parse(text);
        } else if (ext === '.js' || ext === '.cjs') {
            new vm.Script(text, { filename: path.basename(fullPath) });
        }

        // Create automatic .bak backup before saving
        if (fs.existsSync(fullPath)) {
            try {
                fs.copyFileSync(fullPath, `${fullPath}.bak`);
            } catch {}
        }

        fs.writeFileSync(fullPath, text, 'utf8');
        return { ok: true, path: relativePath };
    }
}

module.exports = PluginManager;
