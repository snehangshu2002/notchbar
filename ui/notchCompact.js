// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {computeCompactWingSize} from '../core/notchGeometry.js';

export const COMPACT_OUTER_PAD = 12;
export const COMPACT_INNER_GAP = 10;
const MAX_WING_CONTENT_WIDTH = 220;

// Wraps a compact view's left and right halves so they render normally on rectangular
// monitors and split into symmetric left/right wings flanking a dead-zone gap when a
// hardware notch is present.
export class NotchCompactBox {
    constructor(styleClass, {rightNormalAlign = Clutter.ActorAlign.END} = {}) {
        this._rightNormalAlign = rightNormalAlign;

        this.actor = new St.BoxLayout({
            style_class: styleClass,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.left = new St.BoxLayout({
            style_class: styleClass,
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.right = new St.BoxLayout({
            style_class: styleClass,
            x_expand: true,
            x_align: rightNormalAlign,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._leftSlot = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._leftSlot.add_child(this.left);

        this._gap = new St.Widget({
            style_class: 'di-notch-gap',
            visible: false,
        });

        this._rightSlot = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._rightSlot.add_child(this.right);

        this.actor.add_child(this._leftSlot);
        this.actor.add_child(this._gap);
        this.actor.add_child(this._rightSlot);
    }

    _measureWing(box, floor, visible = true) {
        if (!visible)
            return 0;
        if (!this.actor.get_stage())
            return floor;
        const [, nat] = box.get_preferred_width(-1);
        const measured = Number.isFinite(nat) ? Math.ceil(nat) : 0;
        return Math.min(MAX_WING_CONTENT_WIDTH, Math.max(floor, measured));
    }

    // Configures slots for normal (notchWidth <= 0) or symmetric-wing (notchWidth > 0) mode.
    // Returns [width, height] when notched, or null so callers keep their normal size.
    layout({
        notchWidth = 0,
        leftWidth = 0,
        rightWidth = 0,
        leftVisible = true,
        leftExpandNormal = false,
        rightNormalAlign = this._rightNormalAlign,
        minHeight = 32,
    } = {}) {
        if (notchWidth <= 0) {
            this.actor.remove_style_class_name('di-notch-wrapped');
            this.actor.x_align = Clutter.ActorAlign.FILL;
            this._gap.visible = false;
            this._gap.width = 0;
            this._leftSlot.visible = Boolean(leftVisible);
            this._leftSlot.width = -1;
            this._leftSlot.x_expand = Boolean(leftExpandNormal);
            this.left.x_align = leftExpandNormal ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.START;
            this._rightSlot.width = -1;
            this._rightSlot.x_expand = !leftExpandNormal;
            this.right.x_align = rightNormalAlign;
            return null;
        }

        const measuredLeft = this._measureWing(this.left, leftWidth, leftVisible);
        const measuredRight = this._measureWing(this.right, rightWidth, true);
        const metrics = computeCompactWingSize(
            measuredLeft,
            measuredRight,
            {width: notchWidth, height: minHeight},
            {outerPad: COMPACT_OUTER_PAD, innerGap: COMPACT_INNER_GAP, minHeight}
        );

        this.actor.add_style_class_name('di-notch-wrapped');
        this.actor.x_align = Clutter.ActorAlign.CENTER;
        this._leftSlot.visible = true;
        this._leftSlot.width = metrics.wingContentWidth;
        this._leftSlot.x_expand = false;
        this.left.x_align = Clutter.ActorAlign.START;

        this._gap.visible = true;
        this._gap.width = metrics.gapWidth;

        this._rightSlot.width = metrics.wingContentWidth;
        this._rightSlot.x_expand = false;
        this.right.x_align = Clutter.ActorAlign.END;

        return [metrics.width, metrics.height];
    }
}
