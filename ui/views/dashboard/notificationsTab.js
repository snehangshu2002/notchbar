import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {label} from './widgets.js';
import {formatAge} from './format.js';
import {VERTICAL} from '../../../core/compat.js';

const FALLBACK_ICON = 'dialog-information-symbolic';

// Notification list rebuilt inside the island. The list is rebuilt only when its items
// change; the relative times in it are retexted on every update.
export class NotificationsTab {
    constructor(actions) {
        this._actions = actions;
        this._signature = null;
        this._ages = [];

        this.actor = new St.BoxLayout({
            style_class: 'di-dash-notifs',
            ...VERTICAL,
            x_expand: true,
            y_expand: true,
        });
        this.actor.add_child(this._buildHeader());

        this._scroll = new St.ScrollView({
            style_class: 'di-dash-scroll',
            x_expand: true,
            y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
        });
        this._list = new St.BoxLayout({style_class: 'di-dash-notif-list', ...VERTICAL, x_expand: true});
        this._scroll.add_child(this._list);

        this._empty = new St.BoxLayout({style_class: 'di-dash-empty', ...VERTICAL, x_expand: true, y_expand: true});
        this._empty.add_child(new St.Icon({
            icon_name: 'preferences-system-notifications-symbolic',
            icon_size: 28,
            x_align: Clutter.ActorAlign.CENTER,
            style_class: 'di-dash-empty-icon',
        }));
        this._empty.add_child(label('No notifications', 'di-dash-empty-text', {x_align: Clutter.ActorAlign.CENTER}));
        this._empty.visible = false;
        this.actor.add_child(this._scroll);
        this.actor.add_child(this._empty);
    }

    _buildHeader() {
        const header = new St.BoxLayout({style_class: 'di-dash-notif-head'});

        this._dnd = new St.Button({style_class: 'di-dash-dnd', x_align: Clutter.ActorAlign.START});
        const box = new St.BoxLayout({style_class: 'di-dash-dnd-box'});
        // A BoxLayout, not a BinLayout: BinLayout centred the knob despite x_align START, so
        // the "off" knob sat mid-track and the "on" slide overran the right edge.
        this._dndTrack = new St.BoxLayout({
            style_class: 'di-dash-switch',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dndKnob = new St.Widget({
            style_class: 'di-dash-switch-knob',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dndTrack.add_child(this._dndKnob);
        const dndLabel = label('Do Not Disturb', 'di-dash-dnd-label');
        dndLabel.y_align = Clutter.ActorAlign.CENTER;
        box.add_child(dndLabel);
        box.add_child(this._dndTrack);
        this._dnd.child = box;
        this._dndOn = false;
        this._dnd.connect('clicked', () => this._actions.setDnd(!this._dndOn));

        this._clear = new St.Button({style_class: 'di-dash-button', label: 'Clear all'});
        this._clear.connect('clicked', () => this._actions.clearAll());

        header.add_child(this._dnd);
        header.add_child(new St.Widget({x_expand: true}));
        header.add_child(this._clear);
        return header;
    }

    // How far the knob slides: the track's content width minus the knob, read from the
    // laid-out actors so it stays right under any CSS size or HiDPI scale. Before the first
    // layout, fall back to the stylesheet's numbers (30px content - 16px knob).
    _knobTravel() {
        const track = this._dndTrack;
        if (track.has_allocation() && this._dndKnob.has_allocation()) {
            const content = track.get_theme_node().get_content_box(track.get_allocation_box());
            return Math.max(0, content.get_width() - this._dndKnob.width);
        }
        return 14 * St.ThemeContext.get_for_stage(global.stage).scale_factor;
    }

    _setDnd(on, animate) {
        this._dndOn = on;
        if (on)
            this._dndTrack.add_style_pseudo_class('checked');
        else
            this._dndTrack.remove_style_pseudo_class('checked');
        this._dndButtonA11y();
        const x = on ? this._knobTravel() : 0;
        this._dndKnob.remove_all_transitions();
        if (animate)
            this._dndKnob.ease({translation_x: x, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        else
            this._dndKnob.translation_x = x;
    }

    _dndButtonA11y() {
        this._dnd.accessible_name = `Do Not Disturb ${this._dndOn ? 'on' : 'off'}`;
        this._dnd.checked = this._dndOn;
    }

    update(snapshot, nowSec) {
        const dnd = Boolean(snapshot?.dnd);
        if (dnd !== this._dndOn || this._signature === null)
            this._setDnd(dnd, this._signature !== null);

        const items = snapshot?.items ?? [];
        const signature = items.map(i => {
            const acts = Array.isArray(i.actions)
                ? i.actions.map(a => `${a.index}\u0003${a.label}`).join('\u0002')
                : '';
            return `${i.id}\u0000${i.app}\u0000${i.title}\u0000${i.body}\u0000${acts}`;
        }).join('\u0001');
        if (signature !== this._signature) {
            this._signature = signature;
            this._rebuild(items);
        }
        for (const {actor, app, time} of this._ages) {
            const text = `${app} · ${formatAge(nowSec, time)}`;
            if (actor.text !== text)
                actor.text = text;
        }
    }

    get count() {
        return this._ages.length;
    }

    _rebuild(items) {
        this._list.destroy_all_children();
        this._ages = [];
        for (const item of items)
            this._list.add_child(this._buildItem(item));
        const any = items.length > 0;
        this._scroll.visible = any;
        this._empty.visible = !any;
        this._clear.reactive = any;
        this._clear.opacity = any ? 255 : 90;
    }

    _buildItem(item) {
        const card = new St.BoxLayout({style_class: 'di-dash-notif', ...VERTICAL, x_expand: true});
        const row = new St.BoxLayout({style_class: 'di-dash-notif-row', x_expand: true});

        const main = new St.Button({style_class: 'di-dash-notif-main', x_expand: true});
        const content = new St.BoxLayout({style_class: 'di-dash-notif-content', x_expand: true});
        const icon = new St.Icon({
            style_class: 'di-dash-notif-icon',
            icon_size: 28,
            y_align: Clutter.ActorAlign.START,
        });
        if (item.gicon)
            icon.gicon = item.gicon;
        else
            icon.icon_name = FALLBACK_ICON;

        const text = new St.BoxLayout({style_class: 'di-dash-notif-text', ...VERTICAL, x_expand: true});
        const age = label('', 'di-dash-notif-app');
        age.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const title = label(item.title, 'di-dash-notif-title');
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        text.add_child(age);
        text.add_child(title);
        if (item.body) {
            const body = label(item.body, 'di-dash-notif-body');
            // Wrapping plus a height cap in CSS clamps the body to two lines.
            body.clutter_text.line_wrap = true;
            body.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            body.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            text.add_child(body);
        }
        content.add_child(icon);
        content.add_child(text);
        main.child = content;
        main.connect('clicked', () => this._actions.activate(item.id));

        const close = new St.Button({
            style_class: 'di-dash-notif-close',
            y_align: Clutter.ActorAlign.START,
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 12}),
        });
        close.connect('clicked', () => this._actions.dismiss(item.id));

        row.add_child(main);
        row.add_child(close);
        card.add_child(row);

        const actions = Array.isArray(item.actions)
            ? item.actions.filter(a => typeof a?.label === 'string' && a.label.length > 0).slice(0, 3)
            : [];
        if (actions.length > 0) {
            const actionsRow = new St.BoxLayout({
                style_class: 'di-notif-actions di-dash-notif-actions',
                x_expand: true,
            });
            for (const action of actions) {
                const btn = new St.Button({
                    style_class: 'di-notif-action-btn',
                    label: action.label,
                });
                if (btn.child?.clutter_text)
                    btn.child.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                btn.connect('clicked', () => this._actions.invokeAction?.(item.id, action.index));
                actionsRow.add_child(btn);
            }
            card.add_child(actionsRow);
        }

        this._ages.push({actor: age, app: item.app, time: item.time});
        return card;
    }
}
