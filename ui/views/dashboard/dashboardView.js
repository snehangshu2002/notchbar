import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {SignalTracker} from '../../../core/signals.js';
import {ScrollStepper} from '../../../core/scrollStepper.js';
import {CompactPill} from './compactPill.js';
import {VERTICAL} from '../../../core/compat.js';
import {TabStrip} from './tabStrip.js';
import {PageSlider} from './pageSlider.js';
import {TabKeys} from './tabKeys.js';
import {TrayRow} from './trayRow.js';
import {TAB_REGISTRY} from './tabRegistry.js';
import {TAB_FACTORIES} from './tabFactories.js';

// Idle pill (mascot, time, CPU, RAM) and the tabbed dashboard it opens into. Talks only to
// the `actions` callbacks, never to D-Bus or the filesystem.
// actions: {setDetail(on), activate(id), dismiss(id), clearAll(), setDnd(on), openAi(),
//   askAi(prompt, backend), openAiWeb(service), setAiBackend(id), copyText(text),
//   copyClip(id), removeClip(id), clearClips() (Shelf's Recent list), setNotes(text), timer actions...}
export class DashboardView {
    constructor(actions) {
        this.autoExpand = false;
        // Opened dashboards close by clicking outside the island, not on their background.
        this.stayOpenOnClick = true;
        this.expandedSize = [560, 330];

        this._actions = actions;
        this._signals = new SignalTracker();
        this._tab = 'calendar';
        this._expanded = false;
        this._active = true;
        this._detail = false;
        this._destroyed = false;

        this._buildCompact();
        this._buildExpanded();
        this._showTab('calendar');
    }

    _buildCompact() {
        this._compact = new CompactPill({onMascotClick: () => this._actions.openAi()});
        this.compactActor = this._compact.actor;
        this.compactSize = this._compact.size;
    }

    get mascot() {
        return this._compact.mascot;
    }

    // Returns true when the compact size changed, so the owner can relayout the island.
    configureMascot(cfg) {
        this._compact.configure(cfg);
        const [w, h] = this._compact.size;
        const changed = w !== this.compactSize[0] || h !== this.compactSize[1];
        this.compactSize = [w, h];
        return changed;
    }

    setNotchWidth(width) {
        const changed = this._compact.setNotchWidth(width);
        this.compactSize = this._compact.size;
        return changed;
    }

    _buildExpanded() {
        // Reactive so scrolls over the dashboard's background target it (and reach the
        // captured handler below) instead of the island; clicks still bubble to the island.
        this.actor = new St.BoxLayout({style_class: 'di-dash', ...VERTICAL, x_expand: true, y_expand: true, reactive: true});

        this._order = TAB_REGISTRY.map(def => def.id);
        this._strip = new TabStrip(TAB_REGISTRY, id => this._showTab(id));
        this._tabBar = this._strip.actor;
        this._tabButtons = this._strip.buttons;
        this._badge = this._strip.badges.notifications;
        for (const def of TAB_REGISTRY) {
            if (def.optional)
                this._strip.setVisible(def.id, false);
        }
        this.actor.add_child(this._tabBar);
        // Captured, so a sideways swipe over a scrolling list (which would eat it) still
        // switches tabs; vertical swipes there keep scrolling the list.
        this._scrollStepper = new ScrollStepper();
        this._signals.connect(this.actor, 'captured-event', (_a, event) =>
            event.type() === Clutter.EventType.SCROLL
                ? this._onScroll(event, global.stage.get_event_actor(event)) : Clutter.EVENT_PROPAGATE);

        // Also reachable as this._calendar, this._ai, ... (tests and the setters below).
        this._tabs = {};
        for (const def of TAB_REGISTRY) {
            this._tabs[def.id] = TAB_FACTORIES[def.id](this._actions, this);
            this[`_${def.id}`] = this._tabs[def.id];
        }
        // Clipped, so a sliding page never draws outside the dashboard.
        this._body = new St.Widget({
            style_class: 'di-dash-body',
            layout_manager: new Clutter.BinLayout(),
            clip_to_allocation: true,
            x_expand: true,
            y_expand: true,
        });
        for (const id of this._order)
            this._body.add_child(this._tabs[id].actor);
        this._keys = new TabKeys({
            actor: this.actor,
            shown: () => this._strip.visibleIds(),
            current: () => this._tab,
            select: id => this._showTab(id),
            enabled: () => this._active,
        });
        this._pages = new PageSlider(this._order.map(id => this._tabs[id].actor),
            TAB_REGISTRY.filter(def => def.instant).map(def => this._tabs[def.id].actor));
        this.actor.add_child(this._body);

        this._tray = new TrayRow();
        this.trayBox = this._tray.box;
        this._trayRow = this._tray.row;
        this.actor.add_child(this._trayRow);
    }

    // A count on the tab's icon; 0 hides it.
    setBadge(id, count) {
        this._strip.setBadge(id, count);
    }

    get shelf() {
        return this._shelf;
    }

    setShelfPassthrough(on, {allReactiveOff = false} = {}) {
        this.actor.reactive = !on;
        this._tabBar.reactive = !(on && allReactiveOff);
        for (const btn of Object.values(this._tabButtons))
            btn.reactive = !(on && allReactiveOff);
        this._shelf.setPassthrough(on);
    }

    get tab() {
        return this._tab;
    }

    openTab(id) {
        if (this._tabs[id] && this._tabButtons[id].visible)
            this._showTab(id);
    }

    // Returns true when the size changed, so the owner can relayout the island.
    setExpandedSize(width, height) {
        const changed = width !== this.expandedSize[0] || height !== this.expandedSize[1];
        this.expandedSize = [width, height];
        this._strip.setTight(width < 560);
        return changed;
    }

    // Called after the island takes its grab (which moves key focus to the island).
    focusInput() {
        // The grab exists now; Ctrl+Tab and Ctrl+1..9 must be heard on it.
        if (this._expanded)
            this._keys.setHooked(true);
        this._tabs[this._tab].focus?.();
    }

    setTabEnabled(id, enabled) {
        const btn = this._tabButtons?.[id];
        if (!btn)
            return;
        this._strip.setVisible(id, enabled);
        if (!enabled && this._tab === id)
            this._showTab('calendar');
    }

    // The Shelf tab holds both the file drop area and the Recent clipboard list; it shows
    // while either is switched on.
    setShelfEnabled(enabled) {
        this._shelf.setSections({files: enabled});
        this._syncShelfTab();
    }

    setRecentEnabled(enabled) {
        this._shelf.setSections({recent: enabled});
        this._syncShelfTab();
    }

    _syncShelfTab() {
        this.setTabEnabled('shelf', this._shelf.anyEnabled);
    }

    // model: {calendar, worldClocks} from the extras, or null (see CalendarTab.setModel).
    setCalendarModel(model) {
        this._calendar.setModel(model);
    }

    setWeather(data) {
        this._calendar.setWeather(data);
    }

    setClipboard(items) {
        this._shelf.setRecent(items);
    }

    setNotes(text) {
        this._notes.setText(text);
    }

    setTodos(items) { // reminders tab
        this._reminders.setItems(items);
    }

    setAiBackend(id, hint) {
        this._ai.setBackend(id, hint);
    }

    setAiReply(error, text) {
        this._ai.setReply(error, text);
    }

    // call tab: the tab is listed only while a call is active.
    setCallHandlers(handlers) {
        this._call.handlers = handlers;
    }

    setCallState(state) {
        this._call.update(state);
        this.setTabEnabled('call', state.active);
    }

    setTimerState(data) {
        this._timer.update(data);
    }

    setPowerProfile(state) {
        this._system.setPowerProfile(state);
    }

    setCaffeine(state) {
        this._system.setCaffeine(state);
        this._compact.setCaffeine(Boolean(state?.active));
    }

    // Sideways anywhere, or any direction over the tab bar, moves one tab per swipe or
    // wheel click. Vertical elsewhere goes on to the lists and then the island's swap.
    // A sideways swipe past the first or last tab goes to the island's next page (media),
    // since this handler keeps the island from ever seeing it.
    _onScroll(event, target) {
        const {axis, step} = this._scrollStepper.feed(event);
        const overTabs = this._tabBar.contains(target);
        if (axis !== 'x' && !overTabs)
            return Clutter.EVENT_PROPAGATE;
        if (step)
            this._stepTab(step, axis === 'x');
        return Clutter.EVENT_STOP;
    }

    _stepTab(step, sideways) {
        const shown = this._strip.visibleIds();
        const index = shown.indexOf(this._tab) + step;
        if (index >= 0 && index < shown.length)
            this._showTab(shown[index]);
        else if (sideways)
            this._actions.swapPage?.(step);
    }

    // A scroll the Shelf's drag helper caught (its window sits under the Shelf's lists):
    // sideways moves tabs like a swipe on the dashboard. Returns the gesture's axis, so the
    // Shelf scrolls its list only for vertical ones.
    feedSwipe(dx, dy) {
        const {axis, step} = this._scrollStepper.feedDelta(dx, dy);
        if (axis === 'x' && step)
            this._stepTab(step, true);
        return axis;
    }

    _showTab(id) {
        if (!this._tabs[id])
            return;
        const direction = this._order.indexOf(id) >= this._order.indexOf(this._tab) ? 1 : -1;
        this._tab = id;
        // Unmapped (collapsed) dashboards switch instantly: nobody is watching.
        const animate = this.actor.mapped;
        this._strip.setActive(id, animate);
        this._pages.show(this._tabs[id].actor, direction, animate);
        // Typing tabs take the keyboard straight away (only possible while the island holds
        // its grab, i.e. when it was opened by click or shortcut).
        if (this._expanded)
            this._tabs[id].focus?.();
        this._syncDetail();
    }

    // Only the System tab needs the provider's costlier detail sampling.
    _syncDetail() {
        const want = this._expanded && this._active && this._tab === 'system';
        if (want === this._detail)
            return;
        this._detail = want;
        this._actions.setDetail(want);
    }

    update(data) {
        const sys = data.sysmon;
        this._compact.update(data.time, sys, data.shortDate);

        const nowSec = data.now ? data.now.to_unix() : Math.floor(Date.now() / 1000);
        this._calendar.update(data);
        this._system.update(sys);
        this._notifications.update(data.notifications, nowSec);

        this._strip.setBadge('notifications', data.notifications?.items?.length ?? 0);
    }

    setExpanded(expanded) {
        const opening = expanded && !this._expanded;
        this._expanded = expanded;
        this._keys.setHooked(expanded);
        if (!expanded) {
            this._calendar.reset();
            // Nobody sees a slide that is still running when the island closes.
            this._pages.settle();
        }
        if (opening)
            this._tabs[this._tab].focus?.();
        this._syncDetail();
    }

    setActive(active) {
        this._active = active;
        this._syncDetail();
    }

    destroy() {
        // Safe to call twice.
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._expanded = false;
        this._syncDetail();
        this._keys.destroy();
        this._pages.destroy();
        this._strip.destroy();
        this._tray.destroy();
        this._signals.destroy();
        this._system.destroy?.();
        this._shelf.destroy();
        this._call.destroy();
        this.actor.destroy();
        this._compact.destroy();
    }
}
