import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

// GNOME Shell 46 ui/animation.js: Spinner(size, {animate}) with play()/stop().
import * as Animation from 'resource:///org/gnome/shell/ui/animation.js';
import {VERTICAL} from '../../core/compat.js';

import {NotchCompactBox} from '../notchCompact.js';
import {playMotion} from '../motions.js';
import {formatDuration} from './dashboard/format.js';

const SPINNER_SIZE = 16;

// Developer task: running (compact spinner + elapsed, click for details) or finished
// (auto-expanding success/failure flash). Data only; no D-Bus.
// actions: {focusTask(id), collapse()}
export class TaskView {
    constructor(actions = {}) {
        this._actions = actions;
        this._data = null;
        this._tickId = 0;
        this._active = false;
        this._finishedKey = null;
        this._notchWidth = 0;
        this._notchedSize = null;
        this.badgeSize = [34, 34];
        this._buildCompact();
        this._buildBadge();
        this._buildExpanded();
    }

    get _running() {
        return this._data?.state === 'running';
    }

    // A running task is ambient; a finished one announces itself.
    get autoExpand() {
        return !this._running;
    }

    get expandedSize() {
        return this._running ? [360, 76] : [360, 64];
    }

    get compactSize() {
        if (this._notchedSize)
            return this._notchedSize;
        return this._running && (this._data?.runningCount ?? 0) > 1 ? [168, 32] : [150, 32];
    }

    setNotchWidth(width) {
        const next = Math.max(0, Math.round(width || 0));
        if (next === 0 && this._notchWidth === 0)
            return false;
        const [prevW, prevH] = this.compactSize;
        this._notchWidth = next;
        this._syncCompactBox();
        const [nextW, nextH] = this.compactSize;
        return nextW !== prevW || nextH !== prevH;
    }

    _syncCompactBox() {
        const extra = this._running && (this._data?.runningCount ?? 0) > 1;
        this._notchedSize = this._compactBox.layout({
            notchWidth: this._notchWidth,
            leftWidth: 20,
            rightWidth: extra ? 82 : 64,
        });
    }

    _buildCompact() {
        this._compactBox = new NotchCompactBox('di-task-compact');
        this._compactSpinner = new Animation.Spinner(SPINNER_SIZE, {animate: false});
        this._compactSpinner.y_align = Clutter.ActorAlign.CENTER;
        this._compactElapsed = new St.Label({
            style_class: 'di-task-elapsed',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._compactBadge = new St.Label({
            style_class: 'di-task-count-badge',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._compactBox.left.add_child(this._compactSpinner);
        this._compactBox.right.add_child(this._compactElapsed);
        this._compactBox.right.add_child(this._compactBadge);
        this.compactActor = this._compactBox.actor;
        this._syncCompactBox();
    }

    _buildBadge() {
        this.badgeActor = new St.Bin({
            style_class: 'di-task-badge',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._badgeSpinner = new Animation.Spinner(SPINNER_SIZE, {animate: false});
        this.badgeActor.set_child(this._badgeSpinner);
    }

    _buildExpanded() {
        this.actor = new St.BoxLayout({style_class: 'di-task', x_expand: true, y_align: Clutter.ActorAlign.CENTER});

        this._iconBin = new St.Bin({style_class: 'di-task-icon-bin', y_align: Clutter.ActorAlign.CENTER});
        this._spinner = new Animation.Spinner(SPINNER_SIZE * 1.5, {animate: false});
        this._statusIcon = new St.Icon({style_class: 'di-task-status', icon_size: 24});
        this.actor.add_child(this._iconBin);

        const info = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'di-task-info'});
        this._command = new St.Label({style_class: 'di-task-command'});
        this._command.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._detail = new St.Label({style_class: 'di-task-detail'});
        this._detail.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._bar = new St.Widget({style_class: 'di-task-progress', layout_manager: new Clutter.BinLayout(), x_expand: true});
        this._fill = new St.Widget({style_class: 'di-task-progress-fill', x_expand: true, y_expand: true});
        this._fill.set_pivot_point(0, 0.5);
        this._bar.add_child(this._fill);
        info.add_child(this._command);
        info.add_child(this._detail);
        info.add_child(this._bar);
        this.actor.add_child(info);

        this._focusBtn = new St.Button({
            style_class: 'di-task-focus-btn',
            label: 'Focus',
            can_focus: false,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._focusBtn.connect('clicked', () => {
            if (!this._data)
                return;
            this._actions.focusTask?.(this._data.id);
            this._actions.collapse?.();
        });
        this.actor.add_child(this._focusBtn);
    }

    update(data) {
        this._data = data;
        this._command.text = data.command || data.id;

        const extra = this._running ? Math.max(0, (data.runningCount ?? 0) - 1) : 0;
        this._compactBadge.visible = extra > 0;
        if (extra > 0)
            this._compactBadge.text = `+${extra}`;
        this._syncCompactBox();

        const canFocus = Boolean(data.canFocus);
        this._focusBtn.visible = canFocus;
        if (canFocus)
            this._focusBtn.label = data.terminal || 'Focus';

        const failed = data.state === 'failure';
        this.actor.remove_style_class_name('di-task-success');
        this.actor.remove_style_class_name('di-task-failure');
        if (!this._running)
            this.actor.add_style_class_name(failed ? 'di-task-failure' : 'di-task-success');

        if (this._running) {
            this._iconBin.set_child(this._spinner);
            this._finishedKey = null;
            this._bar.visible = data.progress !== null && data.progress !== undefined;
            this._fill.scale_x = data.progress ?? 0;
        } else {
            this._statusIcon.icon_name = failed ? 'dialog-error-symbolic' : 'object-select-symbolic';
            this._iconBin.set_child(this._statusIcon);
            // Once per finished task; update() runs again on every queue change.
            const key = `${data.id}:${data.state}`;
            if (key !== this._finishedKey) {
                this._finishedKey = key;
                playMotion(this._statusIcon, failed ? 'shake' : 'bounce', {delay: 200});
            }
            this._bar.visible = false;
            const took = formatDuration(data.durationSec);
            this._detail.text = failed
                ? `Failed (exit ${data.exitCode}) after ${took}`
                : `Done in ${took}`;
        }
        this._syncTicking();
    }

    setActive(active) {
        this._active = active;
        this._syncTicking();
    }

    setExpanded(_expanded) {
    }

    _syncTicking() {
        const tick = this._active && this._running;
        if (tick && !this._tickId) {
            this._spinner.play();
            this._compactSpinner.play();
            this._badgeSpinner.play();
            this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._updateElapsed();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!tick && this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
            this._spinner.stop();
            this._compactSpinner.stop();
            this._badgeSpinner.stop();
        }
        if (this._running)
            this._updateElapsed();
    }

    _updateElapsed() {
        const sec = (GLib.get_monotonic_time() - this._data.startedUs) / GLib.USEC_PER_SEC;
        const text = formatDuration(sec);
        this._compactElapsed.text = text;
        this._detail.text = `Running for ${text}`;
    }

    destroy() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
        // The status icon/spinner may be detached from the bin; destroy both explicitly.
        this._spinner.destroy();
        this._badgeSpinner.destroy();
        this._statusIcon.destroy();
        this.actor.destroy();
        this.compactActor.destroy();
        this.badgeActor.destroy();
    }
}
