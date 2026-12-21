const { contextBridge, ipcRenderer } = require('electron');

const rpmApi = {
    getVersion: () => ipcRenderer.invoke('get-app-version'),
    getProcesses: () => ipcRenderer.invoke('rpm:get-processes'),
    saveProcess: (config) => ipcRenderer.invoke('rpm:save-process', config),
    cloneProcess: (id) => ipcRenderer.invoke('rpm:clone-process', id),
    deleteProcess: (id) => ipcRenderer.invoke('rpm:delete-process', id),
    startProcess: (id) => ipcRenderer.invoke('rpm:start-process', id),
    stopProcess: (id) => ipcRenderer.invoke('rpm:stop-process', id),
    restartProcess: (id) => ipcRenderer.invoke('rpm:restart-process', id),
    startAll: () => ipcRenderer.invoke('rpm:start-all'),
    stopAll: () => ipcRenderer.invoke('rpm:stop-all'),
    exportProcesses: () => ipcRenderer.invoke('rpm:export-processes'),
    importProcesses: () => ipcRenderer.invoke('rpm:import-processes'),

    getLogs: (id) => ipcRenderer.invoke('rpm:get-logs', id),
    clearLogs: (id) => ipcRenderer.invoke('rpm:clear-logs', id),
    openLogFile: (id) => ipcRenderer.invoke('rpm:open-log-file', id),

    browseFile: (title) => ipcRenderer.invoke('rpm:browse-file', title),
    browseFolder: (title) => ipcRenderer.invoke('rpm:browse-folder', title),

    getSettings: () => ipcRenderer.invoke('rpm:get-settings'),
    updateSettings: (patch) => ipcRenderer.invoke('rpm:update-settings', patch),

    testPingdoe: (url) => ipcRenderer.invoke('rpm:test-pingdoe', url),
    openExternal: (url) => ipcRenderer.invoke('rpm:open-external', url),

    getPlugins: () => ipcRenderer.invoke('rpm:get-plugins'),
    reloadPlugins: () => ipcRenderer.invoke('rpm:reload-plugins'),
    openPluginsFolder: () => ipcRenderer.invoke('rpm:open-plugins-folder'),

    // Safe per-process config bridge for dashboard plugins
    listProcessConfigs: (id) => ipcRenderer.invoke('rpm:list-process-configs', id),
    readProcessFile: (id, relPath) => ipcRenderer.invoke('rpm:read-process-file', id, relPath),
    writeProcessFile: (id, relPath, content) => ipcRenderer.invoke('rpm:write-process-file', id, relPath, content),

    onProcessState: (cb) => {
        const handler = (_e, data) => cb(data);
        ipcRenderer.on('rpm:process-state', handler);
        return () => ipcRenderer.removeListener('rpm:process-state', handler);
    },
    onProcessLog: (cb) => {
        const handler = (_e, data) => cb(data);
        ipcRenderer.on('rpm:process-log', handler);
        return () => ipcRenderer.removeListener('rpm:process-log', handler);
    },
    onProcessMetric: (cb) => {
        const handler = (_e, data) => cb(data);
        ipcRenderer.on('rpm:process-metric', handler);
        return () => ipcRenderer.removeListener('rpm:process-metric', handler);
    }
};

if (process.contextIsolated) {
    contextBridge.exposeInMainWorld('rpm', rpmApi);
} else {
    window.rpm = rpmApi;
}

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
