import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

// GNOME Shell 46 ui/animation.js: Spinner(size, {animate}) with play()/stop().
import * as Animation from 'resource:///org/gnome/shell/ui/animation.js';

import {formatDuration} from './dashboard/format.js';
import {VERTICAL} from '../../core/compat.js';
import {NotchCompactBox} from '../notchCompact.js';

const SPINNER_SIZE = 16;
const MAX_REPLY_CHARS = 180;
const LABELS = {
    listening: 'Listening…',
    transcribing: 'Transcribing…',
    thinking: 'Thinking',
    speaking: 'Speaking',
};

// Voice agent: a pulsing mic while listening, spinner + elapsed while it works, then the
// reply (auto-expands). Data only; the agent process lives in providers/voice.js.
export class VoiceView {
    constructor() {
        this._data = null;
        this._active = false;
        this._pulsing = false;
        this._tickId = 0;
        this._notchWidth = 0;
        this._notchedSize = null;
        this.badgeSize = [34, 34];
        this._build();
    }

    get _state() {
        return this._data?.state ?? 'listening';
    }

    get _busy() {
        return ['transcribing', 'thinking'].includes(this._state);
    }

    // Listening and working stay compact; what it has to say opens the island.
    get autoExpand() {
        return ['speaking', 'done', 'error'].includes(this._state);
    }

    get compactSize() {
        return this._notchedSize ?? [170, 32];
    }

    get expandedSize() {
        return this.autoExpand ? [380, 96] : [360, 64];
    }

    setNotchWidth(width) {
        const next = Math.max(0, Math.round(width || 0));
        if (next === 0 && this._notchWidth === 0)
            return false;
        const [prevW, prevH] = this.compactSize;
        this._notchWidth = next;
        this._notchedSize = this._compactBox.layout({notchWidth: next, leftWidth: 20, rightWidth: 104});
        const [nextW, nextH] = this.compactSize;
        return nextW !== prevW || nextH !== prevH;
    }

    _build() {
        this._compactBox = new NotchCompactBox('di-voice-compact');
        this._compactMic = new St.Icon({icon_name: 'audio-input-microphone-symbolic', icon_size: 16, style_class: 'di-voice-mic'});
        this._compactSpinner = new Animation.Spinner(SPINNER_SIZE, {animate: false});
        this._compactSpinner.y_align = Clutter.ActorAlign.CENTER;
        this._compactLabel = new St.Label({
            style_class: 'di-voice-state',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._compactBox.left.add_child(this._compactMic);
        this._compactBox.left.add_child(this._compactSpinner);
        this._compactBox.right.add_child(this._compactLabel);
        this.compactActor = this._compactBox.actor;
        this._compactBox.layout({notchWidth: 0});

        this.badgeActor = new St.Bin({style_class: 'di-voice-badge', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        this._badgeMic = new St.Icon({icon_name: 'audio-input-microphone-symbolic', icon_size: 16, style_class: 'di-voice-mic'});
        this.badgeActor.set_child(this._badgeMic);

        this.actor = new St.BoxLayout({style_class: 'di-voice', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._iconBin = new St.Bin({style_class: 'di-voice-icon-bin', y_align: Clutter.ActorAlign.CENTER});
        this._icon = new St.Icon({style_class: 'di-voice-status', icon_size: 24});
        this._spinner = new Animation.Spinner(SPINNER_SIZE * 1.5, {animate: false});
        this.actor.add_child(this._iconBin);
        const info = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'di-voice-info'});
        this._title = new St.Label({style_class: 'di-voice-title'});
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._detail = new St.Label({style_class: 'di-voice-detail'});
        this._detail.clutter_text.line_wrap = true;
        this._detail.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        info.add_child(this._title);
        info.add_child(this._detail);
        this.actor.add_child(info);
    }

    update(data) {
        this._data = data;
        const state = this._state;
        const heard = data.heard ? `“${data.heard}”` : null;

        this.actor.remove_style_class_name('di-voice-error');
        if (state === 'error')
            this.actor.add_style_class_name('di-voice-error');

        this._compactMic.visible = !this._busy;
        this._compactSpinner.visible = this._busy;
        this._compactLabel.text = LABELS[state] ?? (state === 'error' ? 'Error' : 'Done');

        if (this._busy) {
            this._iconBin.set_child(this._spinner);
        } else {
            this._icon.icon_name = {
                listening: 'audio-input-microphone-symbolic',
                speaking: 'audio-speakers-symbolic',
                error: 'dialog-error-symbolic',
            }[state] ?? 'object-select-symbolic';
            this._iconBin.set_child(this._icon);
        }

        let text = data.text ?? '';
        if (text.length > MAX_REPLY_CHARS)
            text = `${text.slice(0, MAX_REPLY_CHARS).replace(/\s\S*$/, '')}…`;
        if (data.denied?.length)
            text += `${text ? '\n' : ''}Needed permission: ${data.denied.join(', ')}`;
        if (state === 'listening') {
            this._title.text = 'Listening…';
            this._detail.text = 'Press the shortcut again when you’re done';
        } else if (this._busy) {
            this._title.text = heard ?? LABELS[state];
            this._detail.text = '';
        } else {
            this._title.text = heard ?? (state === 'error' ? 'Voice agent' : 'Claude');
            this._detail.text = text;
        }
        this._syncAnimation();
    }

    setActive(active) {
        this._active = active;
        this._syncAnimation();
    }

    setExpanded(_expanded) {
    }

    _syncAnimation() {
        const pulse = this._active && this._state === 'listening';
        if (pulse !== this._pulsing) {
            this._pulsing = pulse;
            for (const mic of [this._compactMic, this._badgeMic, this._icon]) {
                mic.remove_all_transitions();
                mic.opacity = 255;
                if (pulse) {
                    mic.ease({opacity: 90, duration: 700, mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                        repeatCount: -1, autoReverse: true});
                }
            }
        }
        const tick = this._active && this._busy;
        if (tick && !this._tickId) {
            this._spinner.play();
            this._compactSpinner.play();
            this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._updateElapsed();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!tick && this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
            this._spinner.stop();
            this._compactSpinner.stop();
        }
        if (this._busy)
            this._updateElapsed();
    }

    _updateElapsed() {
        const started = this._data?.startedUs;
        if (!started)
            return;
        const took = formatDuration((GLib.get_monotonic_time() - started) / GLib.USEC_PER_SEC);
        const label = this._state === 'thinking' ? 'Thinking' : LABELS[this._state];
        this._compactLabel.text = `${label} ${took}`;
        const tool = this._state === 'thinking' && this._data.tool ? ` · ${this._data.tool}` : '';
        this._detail.text = `${label} ${took}${tool}`;
    }

    destroy() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
        for (const a of [this._compactMic, this._badgeMic, this._icon])
            a.remove_all_transitions();
        // The status icon/spinner may be detached from the bin; destroy both explicitly.
        this._spinner.destroy();
        this._icon.destroy();
        this.actor.destroy();
        this.compactActor.destroy();
        this.badgeActor.destroy();
    }
}
