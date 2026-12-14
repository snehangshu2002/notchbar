import Clutter from 'gi://Clutter';

// GTK's pixel deltas (touchpad, from the drag helper) are about ten times Clutter's smooth
// wheel-click units.
const PX_PER_WHEEL_UNIT = 10;

// Keeps the Shelf scrollable while the drag helper runs. The lists then pass input through
// to the helper's window underneath (so its hit boxes get drags), which also takes their
// scrolling away. Scrolls come back two ways: those that land on the helper's window arrive
// over D-Bus (scrollBy with pixels), and those that land on a still-reactive Shell widget (a
// Recent row, the filter box) are caught on the stage while active. Sideways goes to
// swipe(dx, dy) -> axis, the dashboard's tab switching, instead.
export class ShelfScroll {
    constructor(shelfActor, scrollView, {swipe}) {
        this._shelf = shelfActor;
        this._scroll = scrollView;
        this._swipe = swipe;
        this._stageId = 0;
    }

    setActive(on) {
        if (on && !this._stageId)
            this._stageId = global.stage.connect('captured-event', (_s, event) => this._onStageEvent(event));
        else if (!on)
            this._disconnect();
    }

    scrollBy(dx, dy, pixels = false) {
        const unit = pixels ? PX_PER_WHEEL_UNIT : 1;
        this._scrollUnits(dx / unit, dy / unit);
    }

    _scrollUnits(dx, dy) {
        const axis = this._swipe(dx, dy);
        if (axis === 'x' || !dy)
            return;
        // The same step St.ScrollView uses for one wheel click.
        const adj = this._scroll.vadjustment;
        const delta = dy * Math.pow(adj.page_size, 2 / 3);
        adj.value = Math.max(adj.lower, Math.min(adj.upper - adj.page_size, adj.value + delta));
    }

    _onStageEvent(event) {
        if (event.type() !== Clutter.EventType.SCROLL)
            return Clutter.EVENT_PROPAGATE;
        const target = global.stage.get_event_actor(event);
        if (!target || !this._shelf.contains(target))
            return Clutter.EVENT_PROPAGATE;
        // Mutter sends each scroll twice (smooth and discrete); the emulated copy is skipped.
        if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
            return Clutter.EVENT_STOP;
        const dir = event.get_scroll_direction();
        if (dir === Clutter.ScrollDirection.SMOOTH)
            this._scrollUnits(...event.get_scroll_delta());
        else if (dir === Clutter.ScrollDirection.UP || dir === Clutter.ScrollDirection.DOWN)
            this._scrollUnits(0, dir === Clutter.ScrollDirection.UP ? -1 : 1);
        else if (dir === Clutter.ScrollDirection.LEFT || dir === Clutter.ScrollDirection.RIGHT)
            this._scrollUnits(dir === Clutter.ScrollDirection.LEFT ? -1 : 1, 0);
        return Clutter.EVENT_STOP;
    }

    _disconnect() {
        if (this._stageId)
            global.stage.disconnect(this._stageId);
        this._stageId = 0;
    }

    destroy() {
        this._disconnect();
    }
}
