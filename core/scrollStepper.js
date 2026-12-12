import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

// Smooth deltas are in wheel-click units; a deliberate two-finger swipe easily passes this,
// a resting finger's jitter doesn't.
const THRESHOLD = 1.2;
// A touchpad sends no explicit start event, so a pause this long starts a new gesture.
const IDLE_MS = 220;

// Turns scroll events into discrete steps. A mouse wheel click is one step; a touchpad
// swipe arrives as dozens of tiny SMOOTH events, so they are summed per gesture, the gesture
// is locked to the axis it moves along most, and it yields one step (or one per THRESHOLD
// when `repeat(axis)` says so, e.g. for volume). Without this a single swipe fired a step per
// event, or swapped and then swapped back once a cooldown ran out.
// feed(event) -> {axis: 'x' | 'y' | null, step: -1 | 0 | 1}; axis is null while undecided.
export class ScrollStepper {
    constructor({repeat = () => false} = {}) {
        this._repeat = repeat;
        this._reset();
        this._last = 0;
    }

    _reset() {
        this._accX = 0;
        this._accY = 0;
        this._axis = null;
        this._fired = false;
    }

    feed(event) {
        // Mutter sends every scroll twice: a wheel click also as a smooth (0, 1), a touchpad
        // swipe also as a discrete click per unit. The copy is flagged; only the original counts.
        if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
            return {axis: null, step: 0};
        switch (event.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP:
            return {axis: 'y', step: -1};
        case Clutter.ScrollDirection.DOWN:
            return {axis: 'y', step: 1};
        case Clutter.ScrollDirection.LEFT:
            return {axis: 'x', step: -1};
        case Clutter.ScrollDirection.RIGHT:
            return {axis: 'x', step: 1};
        case Clutter.ScrollDirection.SMOOTH:
            return this._smooth(event);
        default:
            return {axis: null, step: 0};
        }
    }

    _smooth(event) {
        const [dx, dy] = event.get_scroll_delta();
        return this.feedDelta(dx, dy,
            event.get_scroll_finish_flags() !== Clutter.ScrollFinishFlags.NONE);
    }

    // Smooth deltas in wheel-click units, also from the Shelf's drag helper, which receives
    // the scrolls that land on its window instead of the Shell.
    feedDelta(dx, dy, finished = false) {
        const now = GLib.get_monotonic_time() / 1000;
        if (now - this._last > IDLE_MS)
            this._reset();
        this._last = now;

        this._accX += dx;
        this._accY += dy;
        if (!this._axis && Math.max(Math.abs(this._accX), Math.abs(this._accY)) >= THRESHOLD)
            this._axis = Math.abs(this._accX) >= Math.abs(this._accY) ? 'x' : 'y';

        let step = 0;
        const axis = this._axis;
        if (axis) {
            const acc = axis === 'x' ? this._accX : this._accY;
            const repeat = this._repeat(axis);
            if ((!this._fired || repeat) && Math.abs(acc) >= THRESHOLD) {
                step = Math.sign(acc);
                this._fired = true;
                this._accX = 0;
                this._accY = 0;
            }
        }
        // Finger lifted (Clutter 14 / GNOME 46 marks the last event of a touchpad scroll).
        if (finished) {
            this._reset();
            this._last = 0;
        }
        return {axis, step};
    }
}
