import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {VERTICAL, animationsEnabled} from '../../core/compat.js';
import {icon} from './dashboard/motion.js';
import {PER_ROW, buildChoices, buildConfirm, buildEntry} from './promptControls.js';

const WIDTH = 440;
const BASE_HEIGHT = 66;
const BODY_HEIGHT = 40;
const ROW_HEIGHT = 38;
const ANSWERED_MS = 220;

// Who is asking decides the icon; the source line always names them in words too.
function sourceIcon(source) {
    const s = source.toLowerCase();
    if (s.includes('claude'))
        return icon('di-sparkle-symbolic');
    if (s === 'sudo' || s.includes('polkit'))
        return icon('dialog-password-symbolic');
    if (s === 'ssh' || s === 'git')
        return icon('network-server-symbolic');
    return icon('utilities-terminal-symbolic');
}

// A question from a terminal tool, answered in the island: choices, Deny/Allow, or a typed
// answer (masked for passwords). Pure UI; never logs or keeps what is typed.
// actions: {answer(id, answered, value), focus()}
export class PromptView {
    constructor(actions) {
        this.autoExpand = true;
        this.expandedSize = [WIDTH, BASE_HEIGHT + ROW_HEIGHT];
        this.compactSize = [140, 32];
        this.compactActor = null;

        this._actions = actions;
        this._data = null;
        this._controls = null;
        this._doneId = 0;

        this.actor = new St.BoxLayout({style_class: 'di-prompt', ...VERTICAL, x_expand: true, y_expand: true});

        const head = new St.BoxLayout({style_class: 'di-prompt-head', x_expand: true});
        this._icon = new St.Icon({style_class: 'di-prompt-icon', icon_size: 14, y_align: Clutter.ActorAlign.CENTER});
        this._source = new St.Label({style_class: 'di-prompt-source', y_align: Clutter.ActorAlign.CENTER});
        this._where = new St.Label({style_class: 'di-prompt-where', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._where.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        this._count = new St.Label({style_class: 'di-prompt-count', y_align: Clutter.ActorAlign.CENTER});
        head.add_child(this._icon);
        head.add_child(this._source);
        head.add_child(this._where);
        head.add_child(this._count);

        this._title = new St.Label({style_class: 'di-prompt-title', x_expand: true});
        this._title.clutter_text.line_wrap = true;
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._body = new St.Label({style_class: 'di-prompt-body', x_expand: true});
        this._body.clutter_text.line_wrap = true;
        this._body.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        this._slot = new St.Bin({x_expand: true, x_align: Clutter.ActorAlign.FILL});

        const foot = new St.BoxLayout({style_class: 'di-prompt-foot', x_expand: true});
        // Not a "deny": the tool simply asks again where it normally would.
        this._skip = new St.Button({style_class: 'di-prompt-skip', label: 'Answer in terminal', can_focus: true});
        this._skip.connect('clicked', () => this._send(false, ''));
        this._hint = new St.Label({style_class: 'di-prompt-hint', x_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.CENTER});
        foot.add_child(this._skip);
        foot.add_child(this._hint);

        this.actor.add_child(head);
        this.actor.add_child(this._title);
        this.actor.add_child(this._body);
        this.actor.add_child(this._slot);
        this.actor.add_child(foot);
    }

    update(data) {
        if (!data)
            return;
        const same = this._data?.id === data.id;
        const prevTotal = this._data?.total;
        this._data = data;
        this._count.text = data.total > 1 ? `${data.index} of ${data.total}` : '';
        if (same) {
            // Only the place in line changed; keep the half-typed field as it is.
            if (prevTotal !== data.total)
                this._count.visible = data.total > 1;
            return;
        }
        this._clearDone();
        this.actor.remove_style_pseudo_class('answered');
        this._icon.gicon = sourceIcon(data.source);
        this._source.text = data.source;
        this._where.text = data.where ? ` · ${data.where}` : '';
        this._title.text = data.retry ? 'Wrong password, try again' : data.title;
        this._body.text = data.body;
        this._body.visible = Boolean(data.body);
        this._count.visible = data.total > 1;

        const handlers = {submit: v => this._send(true, v), focus: () => this._actions.focus()};
        this._controls?.actor.destroy();
        if (data.kind === 'secret' || data.kind === 'text')
            this._controls = buildEntry(data, handlers);
        else if (data.kind === 'confirm')
            this._controls = buildConfirm(data, handlers);
        else
            this._controls = buildChoices(data, handlers);
        this._slot.set_child(this._controls.actor);
        this._hint.text = this._controls.focus ? 'Click the field or Super+Enter to type' : '';

        const rows = data.kind === 'choice'
            ? Math.ceil(data.choices.length / PER_ROW) + (data.multi ? 1 : 0) : 1;
        this.expandedSize = [WIDTH, BASE_HEIGHT + (data.body ? BODY_HEIGHT : 0) + rows * ROW_HEIGHT];
        if (data.retry)
            this._shake();
    }

    // Called by the island once it holds the keyboard grab.
    focusInput() {
        if (this._controls?.focus) {
            this._controls.focus();
            this._hint.text = 'Enter sends · Esc stops typing';
        }
    }

    _send(answered, value) {
        const id = this._data?.id;
        if (!id || this._doneId)
            return;
        this._controls?.clear?.();
        if (!answered) {
            this._actions.answer(id, false, '');
            return;
        }
        // A beat of "answered" before the island collapses, so the tap visibly landed.
        this.actor.add_style_pseudo_class('answered');
        this._doneId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ANSWERED_MS, () => {
            this._doneId = 0;
            this._actions.answer(id, true, value);
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearDone() {
        if (this._doneId) {
            GLib.source_remove(this._doneId);
            this._doneId = 0;
        }
    }

    // A small sideways shake: the way a password field says "no". Skipped with reduced motion.
    _shake() {
        if (!animationsEnabled())
            return;
        const steps = [10, -8, 5, 0];
        const next = i => {
            if (i >= steps.length || !this.actor.mapped && i > 0)
                return;
            this.actor.ease({
                translation_x: steps[i],
                duration: 60,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => next(i + 1),
            });
        };
        next(0);
    }

    setExpanded(_expanded) {
    }

    setActive(active) {
        if (!active) {
            this.actor.remove_all_transitions();
            this.actor.translation_x = 0;
        }
    }

    destroy() {
        // disable() has already let every waiting caller fall back to its terminal.
        this._clearDone();
        this._controls?.clear?.();
        this._controls = null;
        this._data = null;
        this.actor.destroy();
    }
}
