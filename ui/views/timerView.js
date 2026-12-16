import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {VERTICAL} from '../../core/compat.js';
import {NotchCompactBox} from '../notchCompact.js';

const RING_SIZE = 20;
const RING_STROKE = 2.4;

export const TIMER_PRESETS = Object.freeze([
    {label: '5m', sec: 5 * 60},
    {label: '15m', sec: 15 * 60},
    {label: '25m', sec: 25 * 60, name: 'Pomodoro'},
    {label: '45m', sec: 45 * 60},
]);

export function formatCountdown(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

// actions: {start(sec, label), togglePause(), addMinutes(mins), reset(), dismiss()}
export class TimerView {
    constructor(actions) {
        this.compactSize = [115, 32];
        this.badgeSize = [34, 34];
        this._actions = actions;
        this._data = null;
        this._fraction = 0;
        this._notchWidth = 0;

        this._buildCompact();
        this._buildBadge();
        this._buildExpanded();
    }

    get expandedSize() {
        return this._data?.state === 'finished' ? [340, 68] : [340, 96];
    }

    get autoExpand() {
        return this._data?.state === 'finished';
    }

    setNotchWidth(width) {
        const next = Math.max(0, Math.round(width || 0));
        if (next === 0 && this._notchWidth === 0)
            return false;
        const [prevW, prevH] = this.compactSize;
        this._notchWidth = next;
        const notched = this._compactBox.layout({notchWidth: next, leftWidth: 22, rightWidth: 54});
        this.compactSize = notched ?? [115, 32];
        return this.compactSize[0] !== prevW || this.compactSize[1] !== prevH;
    }

    _buildCompact() {
        this._compactBox = new NotchCompactBox('di-timer-compact');

        this._ring = new St.DrawingArea({
            style_class: 'di-timer-ring',
            width: RING_SIZE,
            height: RING_SIZE,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._ring.connect('repaint', () => this._drawRing());

        this._compactTime = new St.Label({
            style_class: 'di-timer-compact-time',
            text: '00:00',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._compactBox.left.add_child(this._ring);
        this._compactBox.right.add_child(this._compactTime);
        this.compactActor = this._compactBox.actor;
        this._compactBox.layout({notchWidth: 0});
    }

    _buildBadge() {
        this.badgeActor = new St.Bin({
            style_class: 'di-timer-badge',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._badgeRing = new St.DrawingArea({
            style_class: 'di-timer-ring',
            width: RING_SIZE,
            height: RING_SIZE,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._badgeRing.connect('repaint', () => this._drawRing(this._badgeRing));
        this.badgeActor.set_child(this._badgeRing);
    }

    _buildExpanded() {
        this.actor = new St.Widget({
            style_class: 'di-timer',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
        });

        this._runningBox = new St.BoxLayout({
            style_class: 'di-timer-running',
            ...VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const header = new St.BoxLayout({style_class: 'di-timer-head', x_expand: true});
        this._timeLabel = new St.Label({
            style_class: 'di-timer-time',
            text: '00:00',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._nameLabel = new St.Label({
            style_class: 'di-timer-label',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._nameLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const closeBtn = new St.Button({
            style_class: 'di-timer-close',
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14}),
        });
        closeBtn.connect('clicked', () => this._actions.dismiss());

        header.add_child(this._timeLabel);
        header.add_child(this._nameLabel);
        header.add_child(closeBtn);
        this._runningBox.add_child(header);

        this._bar = new St.Widget({
            style_class: 'di-timer-bar',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
        });
        this._barFill = new St.Widget({
            style_class: 'di-timer-bar-fill',
            x_expand: true,
            y_expand: true,
        });
        this._barFill.set_pivot_point(0, 0.5);
        this._bar.add_child(this._barFill);
        this._runningBox.add_child(this._bar);

        const controls = new St.BoxLayout({
            style_class: 'di-timer-controls',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._pauseBtn = this._makeBtn('Pause', () => this._actions.togglePause());
        this._addBtn = this._makeBtn('+1m', () => this._actions.addMinutes(1));
        this._resetBtn = this._makeBtn('Reset', () => this._actions.reset());
        controls.add_child(this._pauseBtn);
        controls.add_child(this._addBtn);
        controls.add_child(this._resetBtn);
        this._runningBox.add_child(controls);

        this._finishedBtn = new St.Button({
            style_class: 'di-timer-finished',
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        this._finishedBtn.connect('clicked', () => this._actions.dismiss());
        const doneBox = new St.BoxLayout({
            style_class: 'di-timer-finished-box',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._doneIcon = new St.Icon({
            style_class: 'di-timer-done-icon',
            icon_name: 'alarm-symbolic',
            icon_size: 22,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._doneText = new St.Label({
            style_class: 'di-timer-done-text',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._doneText.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const dismissBtn = this._makeBtn('Dismiss', () => this._actions.dismiss());
        doneBox.add_child(this._doneIcon);
        doneBox.add_child(this._doneText);
        doneBox.add_child(dismissBtn);
        this._finishedBtn.set_child(doneBox);

        this.actor.add_child(this._runningBox);
        this.actor.add_child(this._finishedBtn);
    }

    _makeBtn(label, onClick) {
        const btn = new St.Button({
            style_class: 'di-timer-btn',
            label,
            y_align: Clutter.ActorAlign.CENTER,
        });
        btn.connect('clicked', onClick);
        return btn;
    }

    _drawRing(area = this._ring) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        try {
            const cx = w / 2;
            const cy = h / 2;
            const r = Math.max(2, Math.min(w, h) / 2 - RING_STROKE);

            cr.setLineWidth(RING_STROKE);
            cr.setSourceRGBA(1, 1, 1, 0.2);
            cr.arc(cx, cy, r, 0, 2 * Math.PI);
            cr.stroke();

            if (this._fraction > 0) {
                const paused = this._data?.state === 'paused';
                if (this._data?.state === 'finished')
                    cr.setSourceRGBA(0.19, 0.82, 0.35, 1);
                else if (paused)
                    cr.setSourceRGBA(1, 1, 1, 0.55);
                else
                    cr.setSourceRGBA(1, 0.62, 0.04, 1);

                const start = -Math.PI / 2;
                cr.arc(cx, cy, r, start, start + 2 * Math.PI * this._fraction);
                cr.stroke();
            }
        } finally {
            cr.$dispose();
        }
    }

    update(data) {
        this._data = data;
        const total = Math.max(1, data?.totalSec ?? 1);
        const rem = Math.max(0, data?.remainingSec ?? 0);
        const finished = data?.state === 'finished';
        const paused = data?.state === 'paused';

        this._fraction = finished ? 1 : Math.min(1, Math.max(0, rem / total));
        const formatted = formatCountdown(rem);

        this._compactTime.text = finished ? 'Done' : formatted;
        this._ring.queue_repaint();
        this._badgeRing.queue_repaint();

        this._runningBox.visible = !finished;
        this._finishedBtn.visible = finished;

        if (paused)
            this.actor.add_style_class_name('di-timer-paused');
        else
            this.actor.remove_style_class_name('di-timer-paused');

        if (finished) {
            this._doneText.text = data?.label ? `${data.label} done` : 'Timer complete';
        } else {
            this._timeLabel.text = formatted;
            this._nameLabel.text = data?.label ?? '';
            this._nameLabel.visible = Boolean(data?.label);
            this._pauseBtn.label = paused ? 'Resume' : 'Pause';
            this._barFill.scale_x = this._fraction;
        }
    }

    setExpanded(_expanded) {
    }

    setActive(_active) {
    }

    destroy() {
        this.actor.destroy();
        this.compactActor.destroy();
        this.badgeActor.destroy();
    }
}
