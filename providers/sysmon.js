import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {SensorReader} from './sensors.js';
import {isCancelled} from '../core/signals.js';

const INTERVAL_MS = 2000;
const HISTORY = 60;
const TOP_PROCS = 6;
// Linux fixes USER_HZ at 100 and 4 KiB pages on every architecture GNOME Shell runs on;
// hard-coding avoids a synchronous getconf call.
const CLK_TCK = 100;
const PAGE_SIZE = 4096;
// How many /proc/[pid]/stat reads are in flight at once. Between batches the main loop
// gets control back, so a ~300-process table never blocks the compositor.
const BATCH = 32;

const r1 = x => Math.round(x * 10) / 10;
const clampPct = x => Math.min(100, Math.max(0, x));

function pushHistory(list, value) {
    list.push(value);
    if (list.length > HISTORY)
        list.shift();
}

// Pure parsers, exported so tests can feed them canned text.

// -> {total: {busy, all}, cores: [{busy, all}, ...]}. Idle is idle + iowait (a core waiting
// on disk is not working); guest time is already counted inside user, so only 8 fields.
export function parseCpuStat(text) {
    const out = {total: null, cores: []};
    for (const line of text.split('\n')) {
        if (!line.startsWith('cpu'))
            continue;
        const parts = line.trim().split(/\s+/);
        const n = parts.slice(1, 9).map(Number);
        if (n.length < 5 || n.some(Number.isNaN))
            continue;
        const all = n.reduce((a, b) => a + b, 0);
        const sample = {busy: all - n[3] - n[4], all};
        if (parts[0] === 'cpu')
            out.total = sample;
        else
            out.cores.push(sample);
    }
    return out;
}

function cpuPercent(prev, cur) {
    if (!prev || !cur)
        return 0;
    const dAll = cur.all - prev.all;
    return dAll > 0 ? clampPct(r1((cur.busy - prev.busy) / dAll * 100)) : 0;
}

// -> {total, available, swapTotal, swapFree} in bytes.
export function parseMeminfo(text) {
    const kb = key => {
        const m = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
        return m ? Number(m[1]) * 1024 : 0;
    };
    return {
        total: kb('MemTotal'), available: kb('MemAvailable'),
        swapTotal: kb('SwapTotal'), swapFree: kb('SwapFree'),
    };
}

// Sums every interface except loopback: loopback traffic is not "network".
export function parseNetDev(text) {
    let rx = 0, tx = 0;
    for (const line of text.split('\n').slice(2)) {
        const [iface, rest] = line.split(':');
        if (!rest || iface.trim() === 'lo')
            continue;
        const f = rest.trim().split(/\s+/);
        rx += Number(f[0]) || 0;
        tx += Number(f[8]) || 0;
    }
    return {rx, tx};
}

// comm (field 2) may contain spaces and parentheses, so everything is located from the
// *last* ')'. After it: state is field 3, utime/stime fields 14/15, rss field 24.
// Processes the user owns whose death ends or breaks the session (names as /proc/<pid>/stat
// gives them, cut to 15 characters by the kernel). The System tab never offers to kill these.
const PROTECTED_NAMES = new Set([
    'systemd', '(sd-pam)', 'gnome-shell', 'Xwayland', 'Xorg', 'dbus-daemon', 'dbus-broker',
    'dbus-broker-lau', 'pipewire', 'pipewire-pulse', 'wireplumber', 'pulseaudio',
    'at-spi-bus-laun', 'at-spi2-registr', 'gnome-keyring-d', 'ibus-daemon',
    'xdg-desktop-por', 'xdg-permission-', 'xdg-document-po', 'mutter-x11-fram',
]);

export function isProtectedProcess(name) {
    return PROTECTED_NAMES.has(name) || /^(gsd-|gnome-session)/.test(name ?? '');
}

export function parseProcStat(text) {
    const open = text.indexOf('(');
    const close = text.lastIndexOf(')');
    if (open < 0 || close < open)
        return null;
    const f = text.slice(close + 2).split(' ');
    const ticks = Number(f[11]) + Number(f[12]);
    const rss = Number(f[21]);
    if (Number.isNaN(ticks) || Number.isNaN(rss))
        return null;
    return {name: text.slice(open + 1, close), ticks, memBytes: rss * PAGE_SIZE};
}

// Samples CPU, memory and (in detail mode) cores, network, disk, load, uptime and the top
// processes every 2 s, all with async I/O.
export class SysmonProvider {
    constructor({onUpdate}) {
        this._onUpdate = onUpdate;
        this._detail = false;
        this._busy = false;
        this._kick = false;
        this._cancellable = new Gio.Cancellable();
        this._decoder = new TextDecoder();
        this._sensors = new SensorReader(path => this._read(path, true));
        const creds = new Gio.Credentials();
        this._uid = creds.get_unix_user();
        try {
            this._selfPid = creds.get_unix_pid();
        } catch {
            this._selfPid = 0;
        }
        this._sortBy = 'cpu';
        this._timerId = 0;
        this._idleId = 0;

        this._prevCpu = null;
        this._cpuHistory = [];
        this._lastCpuPercent = 0;
        this._resetDetail();

        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, INTERVAL_MS, () => {
            this._run();
            return GLib.SOURCE_CONTINUE;
        });
        this._run();
    }

    setDetail(on) {
        on = Boolean(on);
        if (on === this._detail || this._cancellable.is_cancelled())
            return;
        this._detail = on;
        if (!on) {
            this._resetDetail();
            return;
        }
        this._sensors.rearm();
        // The System tab should not sit empty for 2 s. If a sample is running right now it
        // was started in basic mode, so remember to run another one when it finishes.
        if (this._busy)
            this._kick = true;
        else
            this._scheduleNow();
    }

    setSort(mode) {
        const next = mode === 'mem' ? 'mem' : 'cpu';
        if (next === this._sortBy || this._cancellable.is_cancelled())
            return;
        this._sortBy = next;
        if (!this._detail)
            return;
        if (this._busy)
            this._kick = true;
        else
            this._scheduleNow();
    }

    // Counters from before a pause would produce one huge bogus rate/CPU spike afterwards.
    _resetDetail() {
        this._prevNet = null;
        this._prevNetAt = 0;
        this._rxHistory = [];
        this._txHistory = [];
        this._prevProcs = null;
        this._prevProcsAt = 0;
    }

    _scheduleNow() {
        if (this._idleId)
            return;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            this._run();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Never throws; a tick that finds the previous sample still running is skipped.
    async _run() {
        if (this._busy || this._cancellable.is_cancelled())
            return;
        this._busy = true;
        try {
            const snapshot = await this._sample();
            if (snapshot && !this._cancellable.is_cancelled())
                this._onUpdate(snapshot);
        } catch (e) {
            if (!this._cancellable.is_cancelled())
                logError(e, 'notchbar: sysmon sample failed');
        } finally {
            this._busy = false;
            if (this._kick && !this._cancellable.is_cancelled()) {
                this._kick = false;
                this._scheduleNow();
            }
        }
    }

    // Resolves to the file's text, or null on any error (cancelled, vanished, unreadable).
    _read(path, quiet = false) {
        return new Promise(resolve => {
            Gio.File.new_for_path(path).load_contents_async(this._cancellable, (file, res) => {
                try {
                    const [ok, bytes] = file.load_contents_finish(res);
                    resolve(ok ? this._decoder.decode(bytes) : null);
                } catch (e) {
                    if (!quiet && !isCancelled(e))
                        console.debug(`notchbar: cannot read ${path}: ${e.message}`);
                    resolve(null);
                }
            });
        });
    }

    _readDisk() {
        return new Promise(resolve => {
            Gio.File.new_for_path('/').query_filesystem_info_async(
                'filesystem::size,filesystem::free,filesystem::used', GLib.PRIORITY_DEFAULT,
                this._cancellable, (file, res) => {
                    try {
                        const info = file.query_filesystem_info_finish(res);
                        const total = info.get_attribute_uint64('filesystem::size');
                        const free = info.get_attribute_uint64('filesystem::free');
                        // 'used' matches df (counts root-reserved blocks); size - free would not.
                        const used = info.has_attribute('filesystem::used')
                            ? info.get_attribute_uint64('filesystem::used') : total - free;
                        resolve({mount: '/', percent: total ? r1(used / total * 100) : 0,
                            usedBytes: used, totalBytes: total});
                    } catch {
                        resolve(null);
                    }
                });
        });
    }

    _listPids() {
        return new Promise(resolve => {
            const c = this._cancellable;
            Gio.File.new_for_path('/proc').enumerate_children_async('standard::name,unix::uid',
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, c, (dir, res) => {
                    let en;
                    try {
                        en = dir.enumerate_children_finish(res);
                    } catch {
                        resolve(null);
                        return;
                    }
                    const pids = [];
                    const next = () => en.next_files_async(256, GLib.PRIORITY_DEFAULT, c, (_e, r) => {
                        let infos = [];
                        try {
                            infos = en.next_files_finish(r);
                        } catch {
                            // fall through with what we have: a partial table beats none
                        }
                        for (const info of infos) {
                            const name = info.get_name();
                            if (/^\d+$/.test(name)) {
                                const uid = info.has_attribute('unix::uid')
                                    ? info.get_attribute_uint32('unix::uid') : null;
                                pids.push({pid: name, uid});
                            }
                        }
                        if (infos.length) {
                            next();
                            return;
                        }
                        en.close_async(GLib.PRIORITY_DEFAULT, null, (_o, cr) => {
                            try { en.close_finish(cr); } catch { /* nothing to undo */ }
                        });
                        resolve(pids);
                    });
                    next();
                });
        });
    }

    _readProcUid(pid) {
        return new Promise(resolve => {
            Gio.File.new_for_path(`/proc/${pid}`).query_info_async(
                'unix::uid', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT,
                this._cancellable, (file, res) => {
                    try {
                        const info = file.query_info_finish(res);
                        resolve(info.has_attribute('unix::uid')
                            ? info.get_attribute_uint32('unix::uid') : null);
                    } catch {
                        resolve(null);
                    }
                });
        });
    }

    async killProcess(pid) {
        if (!Number.isInteger(pid) || pid <= 1 || pid === this._selfPid ||
            this._cancellable.is_cancelled())
            return false;

        // Re-verify ownership and process name asynchronously to guard against PID reuse
        // and ensure we never signal PID 1, a session-critical process, or another user's process.
        const [uid, comm] = await Promise.all([
            this._readProcUid(pid),
            this._read(`/proc/${pid}/comm`, true),
        ]);
        if (this._cancellable.is_cancelled() || uid !== this._uid ||
            comm === null || isProtectedProcess(comm.trim()))
            return false;

        return await new Promise(resolve => {
            try {
                const proc = Gio.Subprocess.new(
                    ['kill', '-TERM', String(pid)], Gio.SubprocessFlags.NONE);
                proc.wait_async(null, (p, res) => {
                    try {
                        p.wait_finish(res);
                        resolve(p.get_successful());
                    } catch {
                        resolve(false);
                    }
                });
            } catch {
                resolve(false);
            }
        });
    }

    async _readProcs(now) {
        const pids = await this._listPids();
        if (!pids)
            return null;
        const cur = new Map();
        for (let i = 0; i < pids.length; i += BATCH) {
            if (this._cancellable.is_cancelled())
                return null;
            const batch = pids.slice(i, i + BATCH);
            const texts = await Promise.all(batch.map(e => this._read(`/proc/${e.pid}/stat`, true)));
            texts.forEach((text, j) => {
                // Processes that exit mid-read give null here and are skipped silently.
                const parsed = text && parseProcStat(text);
                if (parsed)
                    cur.set(batch[j].pid, {...parsed, uid: batch[j].uid});
            });
        }
        const dt = this._prevProcs ? (now - this._prevProcsAt) / 1e6 : 0;
        const list = [];
        for (const [pid, p] of cur) {
            let cpu = 0;
            if (dt > 0) {
                // A pid we did not see last time started since then: all its ticks are new.
                const before = this._prevProcs.get(pid) ?? 0;
                cpu = Math.max(0, (p.ticks - before) / (CLK_TCK * dt) * 100);
            }
            const numPid = Number(pid);
            const own = p.uid === this._uid && numPid > 1 &&
                numPid !== this._selfPid && !isProtectedProcess(p.name);
            list.push({pid: numPid, name: p.name, cpuPercent: r1(cpu), memBytes: p.memBytes,
                uid: p.uid, own});
        }
        this._prevProcs = new Map([...cur].map(([pid, p]) => [pid, p.ticks]));
        this._prevProcsAt = now;
        list.sort(this._sortBy === 'mem'
            ? (a, b) => b.memBytes - a.memBytes || b.cpuPercent - a.cpuPercent
            : (a, b) => b.cpuPercent - a.cpuPercent || b.memBytes - a.memBytes);
        return list.slice(0, TOP_PROCS);
    }

    _netSnapshot(text, now) {
        if (text === null) {
            this._prevNet = null;
            return null;
        }
        const cur = parseNetDev(text);
        const dt = this._prevNet ? (now - this._prevNetAt) / 1e6 : 0;
        // Counters can shrink when an interface disappears; that is not negative traffic.
        const rate = (a, b) => dt > 0 ? Math.max(0, Math.round((a - b) / dt)) : 0;
        const rx = this._prevNet ? rate(cur.rx, this._prevNet.rx) : 0;
        const tx = this._prevNet ? rate(cur.tx, this._prevNet.tx) : 0;
        this._prevNet = cur;
        this._prevNetAt = now;
        pushHistory(this._rxHistory, rx);
        pushHistory(this._txHistory, tx);
        return {rxBytesPerSec: rx, txBytesPerSec: tx,
            rxHistory: this._rxHistory.slice(), txHistory: this._txHistory.slice()};
    }

    async _sample() {
        const detail = this._detail;
        const now = GLib.get_monotonic_time();
        const [stat, meminfo, netText, loadText, upText, disk, procs, gpu, tempC] = await Promise.all([
            this._read('/proc/stat'),
            this._read('/proc/meminfo'),
            detail ? this._read('/proc/net/dev') : null,
            detail ? this._read('/proc/loadavg') : null,
            detail ? this._read('/proc/uptime') : null,
            detail ? this._readDisk() : null,
            detail ? this._readProcs(now) : null,
            detail ? this._sensors.readGpu() : null,
            detail ? this._sensors.readTemp() : null,
        ]);
        if (this._cancellable.is_cancelled())
            return null;
        // setDetail(false) may have arrived while the reads were in flight.
        const showDetail = detail && this._detail;
        if (!showDetail)
            this._resetDetail();

        const cpu = this._cpuSnapshot(stat ? parseCpuStat(stat) : null, showDetail);

        const m = meminfo ? parseMeminfo(meminfo) : {total: 0, available: 0, swapTotal: 0, swapFree: 0};
        const memUsed = Math.max(0, m.total - m.available);
        const swapUsed = Math.max(0, m.swapTotal - m.swapFree);
        const load = loadText?.trim().split(/\s+/).slice(0, 3).map(Number);
        const uptime = upText ? Number(upText.split(' ')[0]) : NaN;

        return {
            cpu,
            mem: {percent: m.total ? r1(memUsed / m.total * 100) : 0, usedBytes: memUsed,
                totalBytes: m.total},
            swap: {percent: m.swapTotal ? r1(swapUsed / m.swapTotal * 100) : 0,
                usedBytes: swapUsed, totalBytes: m.swapTotal},
            net: showDetail ? this._netSnapshot(netText, now) : null,
            disk: showDetail ? disk : null,
            load: showDetail && load?.length === 3 && !load.some(Number.isNaN) ? load : null,
            uptimeSec: showDetail && !Number.isNaN(uptime) ? uptime : null,
            procs: showDetail ? procs : null,
            // null when this machine has no readable sensor; the tab hides those rows.
            gpuPercent: showDetail ? gpu : null,
            tempC: showDetail ? tempC : null,
        };
    }

    _cpuSnapshot(parsed, showDetail) {
        let cores = null;
        if (parsed?.total) {
            // The first sample has nothing to diff against: report 0 rather than the
            // since-boot average, which would look like a real reading.
            this._lastCpuPercent = cpuPercent(this._prevCpu?.total, parsed.total);
            pushHistory(this._cpuHistory, this._lastCpuPercent);
            const prevCores = this._prevCpu?.cores ?? [];
            cores = parsed.cores.map((c, i) => cpuPercent(prevCores[i], c));
            this._prevCpu = parsed;
        }
        return {percent: this._lastCpuPercent, cores: showDetail ? cores ?? [] : null,
            history: this._cpuHistory.slice()};
    }

    destroy() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._timerId = this._idleId = 0;
        this._cancellable.cancel();
    }
}
