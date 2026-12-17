// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 zickrian.
// Adapted for Notchbar, 2026, snehangshu2002

import {animationsEnabled} from '../core/compat.js';
import {CALM, LIVELY, Spring, SpringDriver} from '../core/spring.js';

// Corner radii; they match the :notch / :pill / :expanded rules in stylesheet.css.
const RADIUS_EXPANDED = 28;
const RADIUS_NOTCH = 12;
const RADIUS_PILL = 18;
// Rubber-band kick (px/s) for a nudge: the pill stretches and springs back.
const NUDGE_VELOCITY = 220;
const SPRING_CLASS = 'di-island-spring';

/**
 * Drives the island's width, height, corner radius and centring from springs while the
 * 'spring' animation style is on. A retarget keeps each spring's velocity, so an interrupted
 * open or close turns around without a jolt. The frame clock runs only while a spring moves.
 *
 * Centring springs too: `reserve` is the room kept right of the island for the split pill,
 * so the pair stays centred as the split pill comes and goes instead of jumping by its width.
 */
export class IslandMorph {
    constructor(island, {splitGap}) {
        this._island = island;
        this._splitGap = splitGap;
        this._active = false;
        this._radiusKey = null;
        // Set by nudge(): a takeover nudges before it reshapes, so the reshape keeps the bounce.
        this._lively = false;
        this._w = new Spring(island.width);
        this._h = new Spring(island.height);
        this._r = new Spring(RADIUS_PILL);
        this._reserve = new Spring(0);
        this._springs = [this._w, this._h, this._r, this._reserve];
        this._driver = new SpringDriver(island, this._springs, () => this.sync());
    }

    get active() {
        return this._active;
    }

    get running() {
        return this._driver?.running ?? false;
    }

    get settled() {
        return this._springs.every(s => s.settled);
    }

    // Read by the tests: where each spring is and where it is heading.
    get state() {
        const pick = s => ({v: Math.round(s.value * 10) / 10, t: s.target, vel: Math.round(s.velocity)});
        return {w: pick(this._w), h: pick(this._h), r: pick(this._r), reserve: pick(this._reserve),
            running: this.running, settled: this.settled};
    }

    setActive(active) {
        if (!this._driver || active === this._active)
            return;
        this._active = active;
        const island = this._island;
        if (!active) {
            this._driver.stop();
            this._radiusKey = null;
            island.set_style(null);
            island.remove_style_class_name(SPRING_CLASS);
            return;
        }
        // The CSS radius transition would restart on every inline radius write.
        island.add_style_class_name(SPRING_CLASS);
        for (const prop of ['x', 'y', 'width', 'height'])
            island.remove_transition(prop);
        this._w.reset(island.width);
        this._h.reset(island.height);
        this._r.reset(this._radiusTarget());
        this._reserve.reset(this._reserveTarget());
        this.sync();
    }

    // Switching style mid-flight would leave the island at an in-between size, which the next
    // _animateTo to the same target skips; so it settles at the goal in the new style.
    switchTo(active, [width, height]) {
        if (!this._driver || active === this._active)
            return;
        this.setActive(active);
        if (active) {
            this.morphTo(width, height);
        } else {
            this._island.set_size(width, height);
            this._island._reposition();
        }
    }

    _radiusTarget() {
        if (this._island.expanded)
            return RADIUS_EXPANDED;
        return this._isNotch() ? RADIUS_NOTCH : RADIUS_PILL;
    }

    _reserveTarget() {
        if (this._island.wrapNotchWidth > 0)
            return 0;
        const splitW = this._island._split.targetWidth;
        return splitW > 0 ? this._splitGap + splitW : 0;
    }

    _isNotch() {
        return this._island.has_style_pseudo_class('notch');
    }

    /** Springs to `width` x `height`; the radius and split reserve follow the island's state. */
    morphTo(width, height) {
        if (!this._active)
            return;
        // At rest, start from what is on screen (another style may have left it mid-ease).
        if (!this.running) {
            this._w.reset(this._island.width);
            this._h.reset(this._island.height);
        }
        this._w.setTarget(width, this._lively ? LIVELY : CALM);
        this._lively = false;
        this._h.setTarget(height, CALM);
        this.retarget();
    }

    /** Re-aims the radius and split reserve (expanded, notch/pill or split pill changed). */
    retarget() {
        if (!this._active)
            return;
        this._r.setTarget(this._radiusTarget(), CALM);
        this._reserve.setTarget(this._reserveTarget(), CALM);
        this._run();
    }

    _run() {
        // Reduced motion, or no frames to animate with (unmapped, e.g. under a fullscreen window).
        if (!animationsEnabled() || !this._island.mapped) {
            this._driver.stop();
            for (const spring of this._springs)
                spring.reset(spring.target);
            this.sync();
        } else if (!this.settled) {
            this._driver.start();
        } else {
            this.sync();
        }
    }

    /** A rubber-band stretch on takeover: a kick of width velocity, sprung back with a bit of bounce. */
    nudge() {
        if (!this._active || !animationsEnabled() || !this._island.mapped)
            return;
        this._w.setTarget(this._w.target, LIVELY);
        this._w.velocity += NUDGE_VELOCITY;
        this._lively = true;
        this._driver.start();
    }

    /** Sizes and places the island (and split pill) from the springs' current values; runs every frame. */
    sync() {
        if (this._active)
            this._island._ears.batch(() => this._place());
    }

    _place() {
        const island = this._island;
        const w = Math.max(1, this._w.value);
        const h = Math.max(1, this._h.value);
        // Something else easing these would fight the per-frame placement.
        for (const prop of ['x', 'y', 'width', 'height'])
            island.remove_transition(prop);
        island.set_size(Math.ceil(w), Math.ceil(h));
        this._writeRadius();
        if (this._lively && this.settled)
            this._lively = false;

        const layout = island._computeLayout(w, h);
        const monitor = island._lastMonitor;
        const reserve = Math.max(0, this._reserve.value);
        const x = Math.round(monitor.x + (monitor.width - (w + reserve)) / 2);
        island.set_position(x, layout.y);
        const split = island._split;
        if (split.visible) {
            split.remove_transition('x');
            split.remove_transition('y');
            split.set_position(x + Math.round(w) + this._splitGap, layout.splitY);
        }
    }

    // Only when the whole-pixel radius (or notch/pill shape) changes: each write restyles the island.
    _writeRadius() {
        const r = Math.max(0, Math.round(this._r.value));
        const notch = this._isNotch();
        const key = `${notch ? 'n' : 'p'}${r}`;
        if (key === this._radiusKey)
            return;
        this._radiusKey = key;
        this._island.set_style(notch ? `border-radius: 0 0 ${r}px ${r}px;` : `border-radius: ${r}px;`);
    }

    destroy() {
        this._active = false;
        this._driver?.destroy();
        this._driver = null;
        this._island = null;
    }
}
