import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {NotchCompactBox} from '../../notchCompact.js';
import {MascotBot} from '../mascotBot.js';
import {makeGlyph} from './graph.js';
import {formatPercent, NO_VALUE} from './format.js';
import {label} from './widgets.js';

// Widths for the widest text ("Wed 30 Sep" + "12:59 PM", "12:59 PM" + two readouts at 100 %),
// plus the bot; checked against the real font in tests/nested/t_extras.sh.
const WIDTH_STATS = 200;
const WIDTH_CLEAN = 120;
const WIDTH_DATE = 170;
const MASCOT_W = 30;

function moveTo(child, parent, index = -1) {
    if (child.get_parent() === parent)
        return;
    child.get_parent()?.remove_child(child);
    if (index < 0)
        parent.add_child(child);
    else
        parent.insert_child_at_index(child, index);
}

// The idle island: optional mascot, then the layout's readouts:
// 'with-date' date + time, 'with-stats' time + CPU + RAM, 'clean' time only.
const LAYOUTS = ['with-date', 'with-stats', 'clean'];
export class CompactPill {
    constructor({onMascotClick}) {
        this._mascotOn = true;
        this._layout = 'with-date';
        this._notchWidth = 0;
        this._notchedSize = null;
        this._box = new NotchCompactBox('di-dash-compact', {rightNormalAlign: Clutter.ActorAlign.FILL});
        this.actor = this._box.actor;
        this.mascot = new MascotBot({onClick: onMascotClick});
        this._date = label('', 'di-dash-compact-date');
        this._time = label('', 'di-dash-compact-time', {x_expand: true});
        this._caffeineDot = new St.Widget({
            style_class: 'di-dash-caffeine-dot',
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._cpuText = label(NO_VALUE, 'di-dash-compact-value');
        this._ramText = label(NO_VALUE, 'di-dash-compact-value');
        this._cpu = this._stat('cpu', this._cpuText);
        this._ram = this._stat('ram', this._ramText);
        this._box.left.add_child(this.mascot.actor);
        this._box.left.add_child(this._date);
        this._box.right.add_child(this._time);
        this._box.right.add_child(this._caffeineDot);
        this._box.right.add_child(this._cpu);
        this._box.right.add_child(this._ram);
        this._sync();
    }

    _stat(kind, text) {
        const box = new St.BoxLayout({style_class: 'di-dash-compact-stat', y_align: Clutter.ActorAlign.CENTER});
        const glyph = makeGlyph(kind);
        glyph.y_align = Clutter.ActorAlign.CENTER;
        box.add_child(glyph);
        box.add_child(text);
        return box;
    }

    get size() {
        if (this._notchedSize)
            return this._notchedSize;
        const base = {'with-date': WIDTH_DATE, 'with-stats': WIDTH_STATS, 'clean': WIDTH_CLEAN}[this._layout];
        const w = base + (this._mascotOn ? MASCOT_W : 0);
        return [w, 32];
    }

    setNotchWidth(width) {
        const next = Math.max(0, Math.round(width || 0));
        if (next === 0 && this._notchWidth === 0)
            return false;
        const [prevW, prevH] = this.size;
        this._notchWidth = next;
        this._sync();
        const [nextW, nextH] = this.size;
        return nextW !== prevW || nextH !== prevH;
    }

    // {enabled, shape, color, layout}
    configure({enabled, shape, color, layout}) {
        this._mascotOn = Boolean(enabled);
        this._layout = LAYOUTS.includes(layout) ? layout : 'with-date';
        this.mascot.setShape(shape);
        this.mascot.setColor(color);
        this._sync();
    }

    _sync() {
        this.mascot.actor.visible = this._mascotOn;
        const stats = this._layout === 'with-stats';
        this._cpu.visible = stats;
        this._ram.visible = stats;
        this._date.visible = this._layout === 'with-date';
        this._time.x_expand = this._notchWidth <= 0;

        if (stats) {
            moveTo(this._time, this._box.left, -1);
            moveTo(this._caffeineDot, this._box.left, -1);
        } else {
            moveTo(this._time, this._box.right, 0);
            moveTo(this._caffeineDot, this._box.right, 1);
        }

        const mascotW = this._mascotOn ? MASCOT_W : 0;
        let leftWidth = 0;
        let rightWidth = 76;
        if (this._layout === 'with-date')
            leftWidth = mascotW + 84;
        else if (this._layout === 'with-stats') {
            leftWidth = mascotW + 76;
            rightWidth = 104;
        } else {
            leftWidth = this._mascotOn ? 24 : 0;
        }

        this._notchedSize = this._box.layout({
            notchWidth: this._notchWidth,
            leftWidth,
            rightWidth,
            leftVisible: this._mascotOn || this._layout !== 'clean',
            leftExpandNormal: stats,
            rightNormalAlign: stats ? Clutter.ActorAlign.END : Clutter.ActorAlign.FILL,
        });
    }

    setCaffeine(active) {
        this._caffeineDot.visible = Boolean(active);
    }

    update(time, sys, shortDate = '') {
        this._date.text = shortDate ?? '';
        this._time.text = time ?? '';
        this._cpuText.text = formatPercent(sys?.cpu?.percent);
        this._ramText.text = formatPercent(sys?.mem?.percent);
    }

    destroy() {
        this.mascot.destroy();
        this.actor.destroy();
    }
}
