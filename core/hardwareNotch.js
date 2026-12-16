// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    matchAppleNotchModel,
    parseBigEndianU32,
    parseCompatible,
    parseShowNotchParam,
    resolveHardwareNotch,
} from './notchGeometry.js';
import {SignalTracker} from './signals.js';

const SHOW_NOTCH_PATH = '/sys/module/apple_dcp/parameters/show_notch';
const DT_BASE = '/sys/firmware/devicetree/base';
const DT_COMPATIBLE_PATH = `${DT_BASE}/compatible`;
const DT_DCP_ALIAS_PATH = `${DT_BASE}/aliases/dcp`;
const DT_SOC_PATH = `${DT_BASE}/soc`;
const BUILTIN_CONNECTOR_NAMES = ['eDP-1', 'eDP-0', 'eDP1', 'LVDS-1', 'DSI-1', 'eDP-2'];
const ZERO_NOTCH = Object.freeze({width: 0, height: 0});

function loadFileBytes(path, cancellable) {
    return new Promise(resolve => {
        if (cancellable?.is_cancelled()) {
            resolve(null);
            return;
        }
        const file = Gio.File.new_for_path(path);
        file.load_contents_async(cancellable, (src, res) => {
            try {
                const [ok, contents] = src.load_contents_finish(res);
                resolve(ok ? contents : null);
            } catch {
                resolve(null);
            }
        });
    });
}

function listChildNames(dirPath, cancellable) {
    return new Promise(resolve => {
        if (cancellable?.is_cancelled()) {
            resolve([]);
            return;
        }
        const dir = Gio.File.new_for_path(dirPath);
        dir.enumerate_children_async(
            'standard::name',
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (src, res) => {
                let enumerator;
                try {
                    enumerator = src.enumerate_children_finish(res);
                } catch {
                    resolve([]);
                    return;
                }
                const names = [];
                const readNext = () => {
                    enumerator.next_files_async(32, GLib.PRIORITY_DEFAULT, cancellable, (enumObj, filesRes) => {
                        try {
                            const files = enumObj.next_files_finish(filesRes);
                            if (!files || files.length === 0) {
                                enumObj.close_async(GLib.PRIORITY_DEFAULT, null, () => resolve(names));
                                return;
                            }
                            for (const info of files)
                                names.push(info.get_name());
                            readNext();
                        } catch {
                            enumObj.close_async(GLib.PRIORITY_DEFAULT, null, () => resolve(names));
                        }
                    });
                };
                readNext();
            }
        );
    });
}

// Detects physical camera notches (Asahi Linux apple_dcp / device-tree) asynchronously and
// resolves logical notch dimensions per monitor, combined with user settings overrides.
export class HardwareNotch {
    constructor(settings, onChange = null) {
        this._settings = settings;
        this._onChange = onChange;
        this._signals = new SignalTracker();
        this._cancellable = new Gio.Cancellable();
        this._destroyed = false;
        this._cache = new Map();
        this._detected = {
            showNotch: null,
            compatible: [],
            physicalHeight: 0,
        };

        this._readSettings();
        this._rebuildCache();

        for (const key of ['hardware-notch-mode', 'hardware-notch-width', 'hardware-notch-height']) {
            this._signals.connect(settings, `changed::${key}`, () => {
                this._readSettings();
                if (this._rebuildCache())
                    this._onChange?.();
            });
        }
        // HardwareNotch connects before Island and extension.js, so rebuilding here ensures
        // downstream monitors-changed handlers read fresh cached geometry without duplicate work.
        this._signals.connect(Main.layoutManager, 'monitors-changed', () => this._rebuildCache());

        this._probe().catch(e => console.debug(`notchbar: hardware notch probe failed: ${e.message}`));
    }

    _readSettings() {
        this._mode = this._settings.get_string('hardware-notch-mode');
        this._overrideWidth = this._settings.get_int('hardware-notch-width');
        this._overrideHeight = this._settings.get_int('hardware-notch-height');
    }

    _rebuildCache() {
        const next = new Map();
        const populate = () => {
            if (this._mode === 'off')
                return;
            if (this._mode === 'auto') {
                if (this._detected.showNotch === false)
                    return;
                const hasEvidence = this._detected.showNotch === true ||
                    this._detected.physicalHeight > 0 ||
                    Boolean(matchAppleNotchModel(this._detected.compatible));
                if (!hasEvidence)
                    return;
            }

            const monitors = Main.layoutManager.monitors ?? [];
            if (monitors.length === 0)
                return;

            const builtinOff = this._isBuiltinDisplayOff();
            const builtinIdx = builtinOff ? -1 : this.builtinMonitorIndex();
            const primaryIdx = Main.layoutManager.primaryMonitor?.index ?? 0;

            for (const monitor of monitors) {
                if (!monitor || monitor.width <= 0)
                    continue;

                let scale = monitor.geometry_scale || 1;
                try {
                    const displayScale = global.display?.get_monitor_scale?.(monitor.index);
                    if (displayScale > 0)
                        scale = displayScale;
                } catch {
                    // Fall back to LayoutManager's geometry_scale.
                }

                let isBuiltinMonitor = false;
                if (this._mode === 'on')
                    isBuiltinMonitor = builtinIdx >= 0 ? monitor.index === builtinIdx : monitor.index === primaryIdx;
                else if (this._mode === 'auto' && !builtinOff)
                    isBuiltinMonitor = builtinIdx >= 0 ? monitor.index === builtinIdx : monitor.index === primaryIdx;

                const resolved = resolveHardwareNotch({
                    mode: this._mode,
                    overrideWidth: this._overrideWidth,
                    overrideHeight: this._overrideHeight,
                    detected: this._detected,
                    isBuiltinMonitor,
                    monitorWidth: monitor.width,
                    monitorHeight: monitor.height,
                    scale,
                });
                if (resolved.width > 0 && resolved.height > 0)
                    next.set(monitor.index, Object.freeze(resolved));
            }
        };
        populate();

        let changed = next.size !== this._cache.size;
        if (!changed) {
            for (const [idx, val] of next) {
                const prev = this._cache.get(idx);
                if (!prev || prev.width !== val.width || prev.height !== val.height) {
                    changed = true;
                    break;
                }
            }
        }
        this._cache = next;
        return changed;
    }

    async _probe() {
        const cancellable = this._cancellable;
        const [showBytes, compatBytes, dcpAliasBytes] = await Promise.all([
            loadFileBytes(SHOW_NOTCH_PATH, cancellable),
            loadFileBytes(DT_COMPATIBLE_PATH, cancellable),
            loadFileBytes(DT_DCP_ALIAS_PATH, cancellable),
        ]);
        if (this._destroyed || cancellable.is_cancelled())
            return;

        const decoder = new TextDecoder();
        const showNotch = showBytes ? parseShowNotchParam(decoder.decode(showBytes)) : null;
        const compatible = compatBytes ? parseCompatible(compatBytes) : [];

        let physicalHeight = 0;
        if (dcpAliasBytes) {
            const aliasPath = decoder.decode(dcpAliasBytes).replace(/\0+$/, '').trim();
            if (aliasPath.startsWith('/')) {
                const heightBytes = await loadFileBytes(`${DT_BASE}${aliasPath}/apple,notch-height`, cancellable);
                physicalHeight = parseBigEndianU32(heightBytes);
            }
        }
        if (physicalHeight === 0 && !this._destroyed && !cancellable.is_cancelled()) {
            const socChildren = await listChildNames(DT_SOC_PATH, cancellable);
            for (const name of socChildren) {
                if (this._destroyed || cancellable.is_cancelled())
                    return;
                if (!name.startsWith('dcp@'))
                    continue;
                const heightBytes = await loadFileBytes(`${DT_SOC_PATH}/${name}/apple,notch-height`, cancellable);
                const h = parseBigEndianU32(heightBytes);
                if (h > 0) {
                    physicalHeight = h;
                    break;
                }
            }
        }

        if (this._destroyed || cancellable.is_cancelled())
            return;

        const prev = this._detected;
        const compatChanged = prev.compatible.join('\0') !== compatible.join('\0');
        const changed = prev.showNotch !== showNotch || prev.physicalHeight !== physicalHeight || compatChanged;
        this._detected = {showNotch, compatible, physicalHeight};
        if (changed && this._rebuildCache())
            this._onChange?.();
    }

    _monitorManager() {
        try {
            return global.backend?.get_monitor_manager?.() ?? null;
        } catch {
            return null;
        }
    }

    _isBuiltinDisplayOff() {
        const mm = this._monitorManager();
        return Boolean(mm && typeof mm.get_is_builtin_display_on === 'function' && !mm.get_is_builtin_display_on());
    }

    builtinMonitorIndex() {
        const mm = this._monitorManager();
        if (!mm)
            return -1;
        if (typeof mm.get_is_builtin_display_on === 'function' && !mm.get_is_builtin_display_on())
            return -1;
        if (typeof mm.get_logical_monitors === 'function') {
            try {
                const logical = mm.get_logical_monitors() ?? [];
                for (const lm of logical) {
                    const mons = lm.get_monitors?.() ?? [];
                    if (mons.some(m => m.is_builtin?.()))
                        return lm.get_number();
                }
            } catch {
                // Fall back to connector probing below.
            }
        }
        if (typeof mm.get_monitor_for_connector === 'function') {
            for (const name of BUILTIN_CONNECTOR_NAMES) {
                const idx = mm.get_monitor_for_connector(name);
                if (idx >= 0)
                    return idx;
            }
        }
        return -1;
    }

    forMonitor(monitor) {
        if (!monitor || monitor.width <= 0)
            return ZERO_NOTCH;
        return this._cache.get(monitor.index) ?? ZERO_NOTCH;
    }

    get detected() {
        return {
            showNotch: this._detected.showNotch,
            compatible: [...this._detected.compatible],
            physicalHeight: this._detected.physicalHeight,
        };
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._cancellable?.cancel();
        this._cancellable = null;
        this._cache.clear();
        this._signals.destroy();
        this._onChange = null;
        this._settings = null;
    }
}
