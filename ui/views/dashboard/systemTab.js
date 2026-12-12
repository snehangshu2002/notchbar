import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Bar, label} from './widgets.js';
import {COLORS, CoreBars, Sparkline} from './graph.js';
import {
    NO_VALUE, formatMem, formatPercent, formatRate, formatTemp, formatUptime, formatUsage, toneFor,
} from './format.js';
import {VERTICAL} from '../../../core/compat.js';

const PROC_ROWS = 6;
const KILL_CONFIRM_SEC = 3;
const POWER_PROFILES = [
    ['power-saver', 'Saver'],
    ['balanced', 'Balanced'],
    ['performance', 'Perf'],
];

function setClass(actor, cls, on) {
    if (on)
        actor.add_style_class_name(cls);
    else
        actor.remove_style_class_name(cls);
}

// btop-inspired System tab. Built once; update() only rewrites text, bar scales and graph data.
// Every field may be null (basic mode before the provider's detail data arrives).
export class SystemTab {
    constructor(actions = {}) {
        this._actions = actions ?? {};
        this._sortBy = 'cpu';
        this._lastProcs = null;
        this._armedPid = null;
        this._armTimerId = 0;

        this.actor = new St.BoxLayout({style_class: 'di-dash-system', x_expand: true, y_expand: true});
        this.actor.add_child(this._buildLeft());
        this.actor.add_child(this._buildRight());
    }

    _column(extraClass) {
        return new St.BoxLayout({
            style_class: `di-dash-column ${extraClass}`,
            ...VERTICAL,
            x_expand: true,
            y_expand: true,
        });
    }

    _meter(name) {
        const row = new St.BoxLayout({style_class: 'di-dash-meter'});
        const bar = new Bar();
        const value = label(NO_VALUE, 'di-dash-meter-value', {x_align: Clutter.ActorAlign.END});
        row.add_child(label(name, 'di-dash-meter-name'));
        row.add_child(bar.actor);
        row.add_child(value);
        return {row, bar, value};
    }

    _buildLeft() {
        const col = this._column('di-dash-column-left');
        col.x_expand = false;

        // Labelled bars with a value, as a meter list; the CPU history and per-core
        // bars sit under the CPU row. The graphs are short so seven rows fit the tab.
        this._cpu = this._meter('CPU');
        this._cpuGraph = new Sparkline([{color: COLORS.normal}], 34);
        this._cores = new CoreBars(24);
        col.add_child(this._cpu.row);
        col.add_child(this._cpuGraph.actor);
        col.add_child(this._cores.actor);

        this._ram = this._meter('RAM');
        this._swap = this._meter('Swap');
        this._disk = this._meter('Disk');
        // GPU and temperature rows are shown only when the machine reports them (AMD or Intel
        // RC6 load; hwmon/thermal temperature).
        this._gpu = this._meter('GPU');
        this._temp = this._meter('Temp');
        this._gpu.row.visible = false;
        this._temp.row.visible = false;
        for (const m of [this._ram, this._swap, this._disk, this._gpu, this._temp])
            col.add_child(m.row);
        return col;
    }

    _buildRight() {
        const col = this._column('di-dash-column-right');

        const netRow = new St.BoxLayout({style_class: 'di-dash-head'});
        this._down = label(`↓ ${NO_VALUE}`, 'di-dash-value di-dash-net-down', {x_expand: true});
        this._up = label(`↑ ${NO_VALUE}`, 'di-dash-value di-dash-net-up');
        netRow.add_child(this._down);
        netRow.add_child(this._up);
        this._netGraph = new Sparkline([{color: COLORS.down}, {color: COLORS.up}], 58);
        col.add_child(netRow);
        col.add_child(this._netGraph.actor);

        const info = new St.BoxLayout({style_class: 'di-dash-info'});
        this._uptime = label(`Up ${NO_VALUE}`, 'di-dash-dim', {x_expand: true});
        this._load = label(`Load ${NO_VALUE}`, 'di-dash-dim');
        info.add_child(this._uptime);
        info.add_child(this._load);
        col.add_child(info);

        col.add_child(this._buildProcs());
        col.add_child(this._buildControls());
        return col;
    }

    _makeSortHead(title, extraClass, active, mode) {
        const btn = new St.Button({
            style_class: `di-dash-proc-head di-dash-proc-head-btn ${extraClass}${active ? ' di-dash-proc-head-active' : ''}`,
            label: title,
            can_focus: true,
            x_align: Clutter.ActorAlign.END,
        });
        if (btn.child)
            btn.child.x_align = Clutter.ActorAlign.END;
        btn.connect('clicked', () => this._setSort(mode));
        return btn;
    }

    _buildProcs() {
        const table = new St.BoxLayout({style_class: 'di-dash-procs', ...VERTICAL, y_expand: true});
        const head = new St.BoxLayout({style_class: 'di-dash-proc-row'});
        head.add_child(label('Process', 'di-dash-proc-head', {x_expand: true}));
        this._cpuHead = this._makeSortHead('CPU ▾', 'di-dash-proc-cpu', true, 'cpu');
        this._memHead = this._makeSortHead('Memory', 'di-dash-proc-mem', false, 'mem');
        head.add_child(this._cpuHead);
        head.add_child(this._memHead);
        head.add_child(new St.Widget({style_class: 'di-dash-proc-kill-slot'}));
        table.add_child(head);

        this._procs = [];
        for (let i = 0; i < PROC_ROWS; i++) {
            const row = new St.BoxLayout({
                style_class: 'di-dash-proc-row',
                reactive: true,
                track_hover: true,
            });
            const name = label('', 'di-dash-proc-name', {x_expand: true});
            name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            const cpu = label('', 'di-dash-proc-cpu', {x_align: Clutter.ActorAlign.END});
            const mem = label('', 'di-dash-proc-mem', {x_align: Clutter.ActorAlign.END});
            const killSlot = new St.Bin({
                style_class: 'di-dash-proc-kill-slot',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const kill = new St.Button({
                style_class: 'di-dash-proc-kill',
                label: '✕',
                visible: false,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            killSlot.set_child(kill);
            [name, cpu, mem, killSlot].forEach(a => row.add_child(a));
            table.add_child(row);

            const entry = {row, name, cpu, mem, kill, proc: null};
            row.connect('notify::hover', () => this._syncKillRow(entry));
            kill.connect('notify::hover', () => this._syncKillRow(entry));
            kill.connect('clicked', () => this._onKillClicked(entry));
            this._procs.push(entry);
        }
        return table;
    }

    _buildControls() {
        const bar = new St.BoxLayout({
            style_class: 'di-dash-sys-controls',
            x_expand: true,
            y_align: Clutter.ActorAlign.END,
        });
        this._powerBox = new St.BoxLayout({style_class: 'di-dash-power-seg', visible: false});
        this._powerBtns = new Map();
        for (const [id, text] of POWER_PROFILES) {
            const btn = new St.Button({
                style_class: 'di-dash-power-btn',
                label: text,
                can_focus: true,
                visible: false,
            });
            btn.connect('clicked', () => this._actions.setPowerProfile?.(id));
            this._powerBtns.set(id, btn);
            this._powerBox.add_child(btn);
        }

        this._caffeineBtn = new St.Button({
            style_class: 'di-dash-caffeine-btn',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const caffBox = new St.BoxLayout({style_class: 'di-dash-caffeine-inner'});
        caffBox.add_child(new St.Icon({
            icon_name: 'preferences-desktop-screensaver-symbolic',
            icon_size: 12,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        caffBox.add_child(label('Awake', 'di-dash-caffeine-label'));
        this._caffeineBtn.set_child(caffBox);
        this._caffeineBtn.connect('clicked', () => this._actions.toggleCaffeine?.());

        bar.add_child(this._powerBox);
        bar.add_child(new St.Widget({x_expand: true}));
        bar.add_child(this._caffeineBtn);
        return bar;
    }

    setPowerProfile(state) {
        const s = state ?? {};
        const profiles = Array.isArray(s.profiles) ? s.profiles : [];
        const available = Boolean(s.available && profiles.length > 0);
        this._powerBox.visible = available;
        for (const [id, btn] of this._powerBtns) {
            btn.visible = available && profiles.includes(id);
            setClass(btn, 'di-dash-power-active', available && s.activeProfile === id);
        }
    }

    setCaffeine(state) {
        setClass(this._caffeineBtn, 'di-dash-caffeine-active', Boolean(state?.active));
    }

    _setSort(mode) {
        const next = mode === 'mem' ? 'mem' : 'cpu';
        if (next === this._sortBy)
            return;
        this._sortBy = next;
        const isCpu = next === 'cpu';
        this._cpuHead.label = isCpu ? 'CPU ▾' : 'CPU';
        this._memHead.label = isCpu ? 'Memory' : 'Memory ▾';
        setClass(this._cpuHead, 'di-dash-proc-head-active', isCpu);
        setClass(this._memHead, 'di-dash-proc-head-active', !isCpu);
        if (this._lastProcs)
            this._updateProcs(this._lastProcs);
        this._actions.setProcSort?.(this._sortBy);
    }

    _sortProcs(procs) {
        if (!Array.isArray(procs))
            return procs;
        const copy = procs.slice();
        if (this._sortBy === 'mem')
            copy.sort((a, b) => (b.memBytes ?? 0) - (a.memBytes ?? 0) || (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0));
        else
            copy.sort((a, b) => (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0) || (b.memBytes ?? 0) - (a.memBytes ?? 0));
        return copy;
    }

    _canKill(p) {
        return Boolean(p && p.own && Number.isInteger(p.pid) && p.pid > 1 && p.name !== 'gnome-shell');
    }

    _syncKillRow(entry) {
        const p = entry.proc;
        const eligible = this._canKill(p);
        const armed = eligible && this._armedPid === p.pid;
        entry.kill.visible = Boolean(eligible && (entry.row.hover || entry.kill.hover || armed));
        entry.kill.label = armed ? 'Kill?' : '✕';
        setClass(entry.kill, 'di-dash-proc-kill-confirm', armed);
    }

    _syncAllKillRows() {
        for (const entry of this._procs)
            this._syncKillRow(entry);
    }

    _clearArmTimer() {
        if (this._armTimerId) {
            GLib.source_remove(this._armTimerId);
            this._armTimerId = 0;
        }
    }

    _arm(pid) {
        this._clearArmTimer();
        this._armedPid = pid;
        this._armTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, KILL_CONFIRM_SEC, () => {
            this._armTimerId = 0;
            this._disarm();
            return GLib.SOURCE_REMOVE;
        });
        this._syncAllKillRows();
    }

    _disarm() {
        this._clearArmTimer();
        if (this._armedPid === null)
            return;
        this._armedPid = null;
        this._syncAllKillRows();
    }

    _onKillClicked(entry) {
        const p = entry.proc;
        if (!this._canKill(p)) {
            this._disarm();
            return;
        }
        if (this._armedPid === p.pid) {
            const pid = p.pid;
            this._disarm();
            this._actions.killProcess?.(pid);
            return;
        }
        this._arm(p.pid);
    }

    update(snap) {
        const s = snap ?? {};
        this._updateCpu(s.cpu);
        this._updateOptional(this._gpu, s.gpuPercent, formatPercent);
        // Degrees C read straight onto the 0-100 bar; the warn/crit tones (75/90) match
        // where CPUs start to throttle.
        this._updateOptional(this._temp, s.tempC, formatTemp);
        this._updateMeter(this._ram, s.mem);
        this._updateMeter(this._swap, s.swap, 'none');
        this._updateMeter(this._disk, s.disk);
        this._updateNet(s.net);
        this._uptime.text = `Up ${s.uptimeSec == null ? NO_VALUE : formatUptime(s.uptimeSec)}`;
        this._load.text = `Load ${s.load ? s.load.map(v => v.toFixed(2)).join(' ') : NO_VALUE}`;
        this._updateProcs(s.procs);
    }

    _updateCpu(cpu) {
        const percent = cpu?.percent ?? null;
        this._cpu.bar.setPercent(percent);
        this._cpu.value.text = formatPercent(percent);
        const tone = toneFor(percent ?? 0);
        this._cpuGraph.setData([cpu?.history ?? []], 100, [COLORS[tone]]);
        this._cores.setCores(cpu?.cores);
    }

    _updateMeter(meter, data, emptyText = NO_VALUE) {
        if (!data) {
            meter.bar.setPercent(0);
            meter.value.text = emptyText === 'none' ? NO_VALUE : emptyText;
            return;
        }
        meter.bar.setPercent(data.percent);
        // Systems without swap report a total of zero; "0 / 0 GiB" would read as a bug.
        meter.value.text = data.totalBytes > 0 ? formatUsage(data.usedBytes, data.totalBytes) : 'none';
    }

    // A row that exists only while its sensor reports a value.
    _updateOptional(meter, value, format) {
        meter.row.visible = value != null;
        if (value == null)
            return;
        meter.bar.setPercent(value);
        meter.value.text = format(value);
    }

    _updateNet(net) {
        this._down.text = `↓ ${formatRate(net?.rxBytesPerSec)}`;
        this._up.text = `↑ ${formatRate(net?.txBytesPerSec)}`;
        const rx = net?.rxHistory ?? [];
        const tx = net?.txHistory ?? [];
        // Autoscale with a floor so idle line noise doesn't fill the graph.
        const peak = Math.max(10 * 1024, ...rx, ...tx);
        this._netGraph.setData([rx, tx], peak);
    }

    _updateProcs(procs) {
        this._lastProcs = Array.isArray(procs) ? procs.slice() : null;
        const sorted = this._sortProcs(this._lastProcs);
        this._procs.forEach((row, i) => {
            const p = sorted?.[i] ?? null;
            row.proc = p;
            row.name.text = p ? p.name : (i === 0 && !sorted ? NO_VALUE : '');
            row.cpu.text = p ? `${p.cpuPercent.toFixed(1)}%` : '';
            row.mem.text = p ? formatMem(p.memBytes) : '';
        });
        if (this._armedPid !== null &&
            !this._procs.some(e => e.proc?.pid === this._armedPid && this._canKill(e.proc))) {
            this._clearArmTimer();
            this._armedPid = null;
        }
        this._syncAllKillRows();
    }

    destroy() {
        this._clearArmTimer();
        this._armedPid = null;
    }
}
