import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {computeExpandedNotchFrame, computeIslandPosition} from '../core/notchGeometry.js';
import {SignalTracker} from '../core/signals.js';

import {ContentFade} from './contentFade.js';
import {IslandFx} from './islandFx.js';
import {IslandMorph} from './islandMorph.js';
import {NotchEars} from './notchEars.js';
import {SplitPill} from './splitPill.js';

const IDLE_SIZE = [120, 32];
const EXPANDED_SIZE = [360, 84];
const SPLIT_GAP = 8;
const NUDGE_PX = 6;
const NO_MONITOR = {x: 0, y: 0, width: 0, height: 0};
const ZERO_NOTCH = Object.freeze({width: 0, height: 0});
const HIDE_MS = 250;

const A = Clutter.AnimationMode;
export const ANIMATION_STYLES = Object.freeze({
    // Size, radius and centring come from springs (islandMorph.js); only the content fade is timed.
    spring: {spring: true, content: [320, A.EASE_OUT_QUAD], shine: true},
    macos: {grow: [380, A.EASE_OUT_BACK], shrink: [300, A.EASE_OUT_CUBIC], content: [200, A.EASE_OUT_QUAD], shine: true},
    fluid: {grow: [850, A.EASE_OUT_EXPO], shrink: [850, A.EASE_OUT_EXPO], content: [500, A.EASE_IN_OUT_SINE], shine: true},
    smooth: {grow: [300, A.EASE_OUT_CUBIC], shrink: [340, A.EASE_OUT_QUAD], content: [220, A.EASE_OUT_QUAD]},
    default: {grow: [250, A.EASE_OUT_BACK], shrink: [320, A.EASE_OUT_QUAD], content: [200, A.EASE_OUT_QUAD]},
    bouncy: {grow: [350, A.EASE_OUT_BACK], shrink: [320, A.EASE_OUT_BACK], content: [200, A.EASE_OUT_QUAD]},
    snappy: {grow: [200, A.EASE_OUT_EXPO], shrink: [220, A.EASE_OUT_EXPO], content: [150, A.EASE_OUT_QUAD]},
});

// True when `actor` (or an ancestor below `root`) is a child control that owns its own
// press/click handling. On GNOME 49–51 St.Button and PanelMenu.Button use Clutter.ClickGesture,
// so presses bubble past them; ignoring them here keeps the island from bouncing or stealing
// an aborted button press if the pointer drags off the button.
function isChildControl(root, actor) {
    for (let a = actor; a && a !== root; a = a.get_parent()) {
        if (a instanceof St.Button || a instanceof St.Entry || a instanceof St.ScrollBar)
            return true;
        if (typeof Clutter.ClickGesture === 'function' &&
            a.get_actions?.().some(act => act instanceof Clutter.ClickGesture))
            return true;
    }
    return false;
}

export const Island = GObject.registerClass(
class Island extends St.Widget {
    _init(settings, options = {}) {
        super._init({
            style_class: 'di-island',
            reactive: true,
            track_hover: true,
            layout_manager: new Clutter.BinLayout(),
            width: IDLE_SIZE[0],
            height: IDLE_SIZE[1],
        });
        this._settings = settings;
        this._monitorIndex = options.monitorIndex ?? null;
        this._hardwareNotch = options.hardwareNotch ?? null;
        this._onMonitorChanged = options.onMonitorChanged ?? null;
        this._lastMonitor = null;
        this._topInset = 0;
        this._expanded = false;
        this._targetSize = [...IDLE_SIZE];
        this._hoverBreathing = false;
        this._interactive = true;
        this._passthrough = false;
        this._hiddenBy = new Set();
        this._signals = new SignalTracker();
        this._pressRestoreId = 0;
        this._growing = true;

        this._fx = new IslandFx();
        this.add_child(this._fx);

        this._contentBox = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
            clip_to_allocation: true,
        });
        this._outgoing = new St.Bin({style_class: 'di-island-content', x_expand: true, y_expand: true});
        this._content = new St.Bin({style_class: 'di-island-content', x_expand: true, y_expand: true});
        this._contentBox.add_child(this._outgoing);
        this._contentBox.add_child(this._content);
        this.add_child(this._contentBox);
        this._fade = new ContentFade(this._content, this._outgoing);

        this._privacyDots = new St.BoxLayout({
            style_class: 'di-privacy-dots',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        this._privacyDotMap = {};
        for (const kind of ['mic', 'camera', 'screen']) {
            const dot = new St.Widget({style_class: `di-privacy-dot di-privacy-dot-${kind}`, visible: false});
            this._privacyDotMap[kind] = dot;
            this._privacyDots.add_child(dot);
        }
        this.add_child(this._privacyDots);

        // Page switcher: ‹ dots ›. Child buttons handle their own clicks without toggling the island.
        this._pageActions = null;
        this._dots = new St.BoxLayout({
            style_class: 'di-island-dots',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            x_expand: true,
            y_expand: true,
            // Not reactive itself: only its buttons take clicks, so the gaps between them
            // never block the controls of the view underneath.
            visible: false,
        });
        this._prevPage = this._pageArrow('‹', -1);
        this._nextPage = this._pageArrow('›', 1);
        this._dotRow = new St.BoxLayout({style_class: 'di-island-dot-row', y_align: Clutter.ActorAlign.CENTER});
        this._dots.add_child(this._prevPage);
        this._dots.add_child(this._dotRow);
        this._dots.add_child(this._nextPage);
        this.add_child(this._dots);

        this._split = new SplitPill();
        this._morph = new IslandMorph(this, {splitGap: SPLIT_GAP});

        // Read here, not per frame: the layout runs on every frame of a morph.
        this._readSettings();
        this._signals.connect(settings, 'changed::top-margin', () => { this._readSettings(); this._reposition(); });
        this._signals.connect(settings, 'changed::animation-style',
            () => this._morph.switchTo(Boolean(this._style().spring), this._currentGoalSize()));
        this._signals.connect(settings, 'changed::island-style', () => {
            this._readSettings();
            this._syncStyleMode();
            this._reposition();
        });
        this._signals.connect(settings, 'changed::monitor-mode', () => {
            this._readSettings();
            this._lastMonitor = null;
            this._reposition();
        });
        this._signals.connect(Main.layoutManager, 'monitors-changed', () => { this._lastMonitor = null; this._reposition(); });
        this._signals.connect(global.display, 'notify::focus-window', () => this._onMonitorContextChanged());
        this._signals.connect(global.workspace_manager, 'active-workspace-changed', () => this._onMonitorContextChanged());
        this._signals.connect(Main.screenshotUI, 'notify::visible', () => this.setHidden('screenshot', Main.screenshotUI.visible));
        this._signals.connect(this, 'notify::hover', () => this._onHoverChanged());
        this._onClick = null;
        this._clickGesture = null;
        if (typeof Clutter.ClickGesture === 'function') {
            // GNOME 49–51: St.Button, PanelMenu.Button, St.ScrollBar and DND use Clutter.Gesture.
            // Stopping button-press-event on an ancestor cancels every descendant gesture in
            // Mutter's clutter_sprite_propagate_event(), breaking every button inside the island.
            // Using Clutter.ClickGesture on the island participates in gesture negotiation instead.
            this._clickGesture = new Clutter.ClickGesture();
            this._clickGesture.set_cancel_threshold(-1);
            this._signals.connect(this._clickGesture, 'should-handle-sequence', (_g, event) =>
                Boolean(this._onClick && this.reactive &&
                    !isChildControl(this, global.stage.get_event_actor(event))));
            this._signals.connect(this._clickGesture, 'notify::pressed', () => {
                if (this._clickGesture.pressed) {
                    if (this._interactive)
                        this.pressFeedback();
                } else {
                    this._releaseFeedback();
                }
            });
            this._signals.connect(this._clickGesture, 'recognize', () => {
                const button = this._clickGesture.get_button();
                this._onClick?.({get_button: () => button});
            });
            this.add_action(this._clickGesture);
        } else {
            this._signals.connect(this, 'button-press-event', (_a, event) => {
                if (this._interactive)
                    this.pressFeedback();
                return this._onClick ? this._onClick(event) : Clutter.EVENT_PROPAGATE;
            });
            this._signals.connect(this, 'button-release-event', () => {
                this._releaseFeedback();
                return Clutter.EVENT_PROPAGATE;
            });
        }

        Main.layoutManager.addTopChrome(this, {affectsStruts: false, trackFullscreen: true});
        this._ears = new NotchEars(this);
        this._syncStyleMode();
        this._morph.setActive(Boolean(this._style().spring));
        this._reposition();
    }

    _readSettings() {
        this._islandStyle = this._settings.get_string('island-style');
        this._monitorMode = this._settings.get_string('monitor-mode');
        this._topMargin = this._settings.get_int('top-margin');
    }

    _targetMonitor() {
        const monitors = Main.layoutManager.monitors;
        let monitor = null;
        if (this._monitorIndex !== null)
            monitor = monitors[this._monitorIndex];
        else if (this._monitorMode === 'active')
            monitor = monitors[global.display.get_current_monitor()];
        // primaryMonitor is null for a moment while monitors change.
        return monitor ?? Main.layoutManager.primaryMonitor ?? NO_MONITOR;
    }

    _syncStyleMode() {
        const isNotch = this._islandStyle === 'notch';
        if (isNotch) {
            this.add_style_pseudo_class('notch');
            this.remove_style_pseudo_class('pill');
        } else {
            this.add_style_pseudo_class('pill');
            this.remove_style_pseudo_class('notch');
        }
        this._ears.setEnabled(isNotch);
        this._morph.retarget();
    }

    get expanded() {
        return this._expanded;
    }

    get content() {
        return this._content.get_child();
    }

    get secondaryActor() {
        return this._split;
    }

    get secondaryContent() {
        return this._split.content;
    }

    get canBeSeen() {
        return this.visible && !this._hiddenBy.has('screenshot');
    }

    // Empties the island at once, without a fade, for disable(): an animated swap of an open,
    // grabbed dashboard during teardown aborts GNOME Shell 51 (checked 51.1; 46 tolerated it).
    clearContent() {
        this._fade.clear();
    }

    // Called after expand()/collapse(), so the slide follows the way the shape just moved.
    setContent(actor) {
        this._fade.show(actor, this._growing, this._style().content);
    }

    _pageArrow(text, step) {
        const button = new St.Button({
            style_class: 'di-island-page-arrow',
            label: text,
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        button.connect('clicked', () => this._pageActions?.step(step));
        return button;
    }

    // actions: {select(index), step(direction)}; the island only knows page positions.
    setPageActions(actions) {
        this._pageActions = actions;
    }

    setOnClick(cb) {
        this._onClick = cb ?? null;
    }

    _activeNotch(monitor = this._targetMonitor()) {
        return this._hardwareNotch?.forMonitor(monitor) ?? ZERO_NOTCH;
    }

    _wrapNotch() {
        return this._islandStyle === 'notch' ? this._activeNotch() : ZERO_NOTCH;
    }

    get activeNotch() {
        return this._activeNotch();
    }

    get wrapNotchWidth() {
        return this._wrapNotch().width;
    }

    expandedFrame(size) {
        return computeExpandedNotchFrame(size, this._wrapNotch());
    }

    _setTopInset(px) {
        const inset = Math.max(0, Math.round(px || 0));
        if (inset === this._topInset)
            return;
        this._topInset = inset;
        this._contentBox.style = inset > 0 ? `margin-top: ${inset}px;` : null;
    }

    refreshNotch() {
        this._morph.retarget();
        this._reposition();
    }

    setPages(count, index, show) {
        const visible = show && count > 1 && index >= 0;
        this._dots.visible = visible;
        // Leave a strip under the content for the switcher, so it never sits on a view's
        // bottom controls (the AI entry, tray icons).
        for (const bin of [this._content, this._outgoing]) {
            if (visible)
                bin.add_style_class_name('di-island-content-paged');
            else
                bin.remove_style_class_name('di-island-content-paged');
        }
        if (!visible)
            return;
        while (this._dotRow.get_n_children() < count) {
            const i = this._dotRow.get_n_children();
            const hit = new St.Button({
                style_class: 'di-island-dot-hit',
                can_focus: false,
                child: new St.Widget({style_class: 'di-island-dot', y_align: Clutter.ActorAlign.CENTER}),
            });
            hit.connect('clicked', () => this._pageActions?.select(i));
            this._dotRow.add_child(hit);
        }
        this._dotRow.get_children().forEach((hit, i) => {
            hit.visible = i < count;
            if (i === index)
                hit.child.add_style_pseudo_class('active');
            else
                hit.child.remove_style_pseudo_class('active');
        });
    }

    setPrivacyDots({mic = false, camera = false, screen = false} = {}) {
        const state = {mic, camera, screen};
        let any = false;
        for (const [kind, dot] of Object.entries(this._privacyDotMap)) {
            const active = Boolean(state[kind]);
            if (active)
                any = true;
            if (active === dot.visible)
                continue;
            dot.visible = active;
            dot.remove_all_transitions();
            if (active) {
                dot.set_pivot_point(0.5, 0.5);
                dot.set({opacity: 255, scale_x: 1, scale_y: 1});
                dot.ease({
                    opacity: 165,
                    scale_x: 0.85,
                    scale_y: 0.85,
                    duration: 1100,
                    mode: A.EASE_IN_OUT_SINE,
                    repeatCount: -1,
                    autoReverse: true,
                });
            } else {
                dot.set({opacity: 255, scale_x: 1, scale_y: 1});
            }
        }
        this._privacyDots.visible = any;
    }

    setGlow(color) {
        this._fx.setGlow(color);
    }

    setSecondary(actor, size = null) {
        const wasShown = this._split.shown;
        const prevW = this._split.targetWidth;
        const prevH = this._split.targetHeight;
        this._fade.detach(actor);
        if (this._content.get_child() === actor)
            this._content.set_child(null);
        this._split.setContent(actor, size);
        if (!wasShown && !this._split.shown)
            return;
        if (wasShown === this._split.shown && prevW === this._split.targetWidth && prevH === this._split.targetHeight)
            return;
        const [w, h] = this._currentGoalSize();
        const layout = this._computeLayout(w, h);
        if (!wasShown && this._split.shown)
            this._split.set_position(this.x + Math.round(this.width), layout.splitY);
        if (this._morph.active) {
            this._morph.retarget();
            return;
        }
        this.ease({x: layout.x, duration: 220, mode: A.EASE_OUT_QUAD});
        this._easeSplit(layout, 220, A.EASE_OUT_QUAD);
    }

    setInteractive(interactive) {
        this._interactive = interactive;
        if (!interactive)
            this._hoverBreathing = false;
        this._syncReactive();
    }

    setHidden(reason, hidden) {
        const was = this._hiddenBy.size > 0;
        if (hidden)
            this._hiddenBy.add(reason);
        else
            this._hiddenBy.delete(reason);
        const now = this._hiddenBy.size > 0;
        this._syncReactive();
        if (was === now)
            return;
        this.ease({opacity: now ? 0 : 255, duration: HIDE_MS, mode: A.EASE_OUT_QUAD});
        this._split.setHidden(now);
    }

    // Faded out for any reason (idle, screenshot UI); still mapped while it is.
    get hidden() {
        return this._hiddenBy.size > 0;
    }

    isHiddenBy(reason) {
        return this._hiddenBy.has(reason);
    }

    setPassthrough(on) {
        this._passthrough = Boolean(on);
        this._syncReactive();
    }

    _syncReactive() {
        this.reactive = this._interactive && this._hiddenBy.size === 0 && !this._passthrough;
    }

    setPinned(pinned) {
        if (pinned)
            this.add_style_pseudo_class('pinned');
        else
            this.remove_style_pseudo_class('pinned');
    }

    expand(size = EXPANDED_SIZE) {
        const frame = computeExpandedNotchFrame(size, this._wrapNotch());
        this._setTopInset(frame.topInset);
        this._animateTo([frame.width, frame.height], true);
    }

    collapse(size = IDLE_SIZE) {
        let [w, h] = size;
        // Collapsed in notch mode it is part of the top bar, so it takes the bar's exact height
        // (views ask for 32, which is GNOME's default but not every theme's).
        const barH = Main.panel.height;
        if (this._islandStyle === 'notch' && barH > 0 && this._monitorIndex === null)
            h = barH;
        const notch = this._wrapNotch();
        if (notch.width > 0) {
            w = Math.max(w, notch.width);
            h = Math.max(h, notch.height);
        }
        this._setTopInset(0);
        this._animateTo([w, h], false);
    }

    // The top bar is solid black (a maximized window or the overview): the notch is already
    // fused with it, so the ears that blend it into the wallpaper go away.
    setBarSolid(solid) {
        this._ears.setBarSolid(solid);
    }

    // A notch is fixed to the top edge of the screen, so it shrinks toward the top instead
    // of its centre; a floating pill shrinks about its centre.
    _pressPivot() {
        this.set_pivot_point(0.5, this.has_style_pseudo_class('notch') ? 0 : 0.5);
    }

    pressFeedback() {
        this._clearPressTimer();
        this._pressPivot();
        this.remove_transition('scale-x');
        this.remove_transition('scale-y');
        this.ease({scale_x: 0.97, scale_y: 0.97, duration: 80, mode: A.EASE_OUT_QUAD});
        this._pressRestoreId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            this._pressRestoreId = 0;
            this._releaseFeedback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _releaseFeedback() {
        this._clearPressTimer();
        this._pressPivot();
        this.ease({scale_x: 1, scale_y: 1, duration: 100, mode: A.EASE_OUT_QUAD});
    }

    _clearPressTimer() {
        if (this._pressRestoreId) {
            GLib.source_remove(this._pressRestoreId);
            this._pressRestoreId = 0;
        }
    }

    nudge() {
        this._morph.nudge();
        if (this._style().shine) {
            this._fx.shine();
            return;
        }
        this.remove_transition('translation-y');
        this.ease({
            translation_y: -NUDGE_PX,
            duration: 110,
            mode: A.EASE_OUT_QUAD,
            onComplete: () => this.ease({translation_y: 0, duration: 200, mode: A.EASE_OUT_BACK}),
        });
    }

    _style() {
        const name = this._settings.get_string('animation-style');
        return ANIMATION_STYLES[name] ?? ANIMATION_STYLES.spring;
    }

    _currentGoalSize() {
        const [w, h] = this._targetSize;
        return this._hoverBreathing ? [w + 6, h + 2] : [w, h];
    }

    _computeLayout(width, height) {
        const monitor = this._targetMonitor();
        this._lastMonitor = monitor;
        return computeIslandPosition({
            monitor,
            width,
            height,
            style: this._islandStyle,
            topMargin: this._topMargin,
            splitWidth: this._split.targetWidth,
            splitHeight: this._split.targetHeight,
            splitGap: SPLIT_GAP,
            notch: this._activeNotch(monitor),
        });
    }

    _easeSplit(layout, duration, mode) {
        this._split.ease({x: layout.splitX, y: layout.splitY, duration, mode});
    }

    _onHoverChanged() {
        const want = this.hover && !this._expanded && this._interactive &&
            !this._settings.get_boolean('expand-on-hover');
        if (want === this._hoverBreathing)
            return;
        this._hoverBreathing = want;
        const [w, h] = this._currentGoalSize();
        if (this._morph.active) {
            this._morph.morphTo(w, h);
            return;
        }
        const layout = this._computeLayout(w, h);
        this.ease({x: layout.x, width: w, height: h, duration: 180, mode: A.EASE_OUT_QUAD});
        this._easeSplit(layout, 180, A.EASE_OUT_QUAD);
    }

    _onMonitorContextChanged() {
        if (this._monitorIndex !== null || this._monitorMode !== 'active')
            return;
        const monitor = this._targetMonitor();
        if (monitor === this._lastMonitor)
            return;
        if (this._morph.active) {
            this._morph.sync();
        } else {
            const [w, h] = this._currentGoalSize();
            const layout = this._computeLayout(w, h);
            this.ease({x: layout.x, y: layout.y, duration: 280, mode: A.EASE_OUT_CUBIC});
            this._easeSplit(layout, 280, A.EASE_OUT_CUBIC);
        }
        this._onMonitorChanged?.();
    }

    _animateTo([width, height], expanded) {
        this._expanded = expanded;
        if (expanded)
            this.add_style_pseudo_class('expanded');
        else
            this.remove_style_pseudo_class('expanded');

        const [fromW, fromH] = this._targetSize;
        const wasBreathing = this._hoverBreathing;
        this._hoverBreathing = false;
        const growing = width * height >= fromW * fromH;
        this._growing = growing;
        if (this._morph.active) {
            this._targetSize = [width, height];
            this._morph.morphTo(width, height);
            return;
        }
        if (width === fromW && height === fromH && !wasBreathing)
            return;
        this._targetSize = [width, height];
        const layout = this._computeLayout(width, height);
        const [duration, mode] = growing ? this._style().grow : this._style().shrink;
        this.ease({x: layout.x, width, height, duration, mode});
        this._easeSplit(layout, duration, mode);
    }

    _reposition() {
        const [w, h] = this._currentGoalSize();
        if (this._morph.active) {
            this._morph.sync();
            return;
        }
        const layout = this._computeLayout(w, h);
        this.remove_transition('x');
        this.remove_transition('y');
        this.set_position(layout.x, layout.y);
        this._split.remove_transition('x');
        this._split.remove_transition('y');
        this._split.set_position(layout.splitX, layout.splitY);
    }

    destroy() {
        this._pageActions = null;
        this._onClick = null;
        this._onMonitorChanged = null;
        this._hardwareNotch = null;
        this._clearPressTimer();
        this._signals.destroy();
        if (this._clickGesture) {
            this.remove_action(this._clickGesture);
            this._clickGesture = null;
        }
        for (const dot of Object.values(this._privacyDotMap))
            dot.remove_all_transitions();
        this._fade.clear();
        this._morph.destroy();
        this.remove_all_transitions();
        this._ears.destroy();
        this._split.destroy();
        Main.layoutManager.removeChrome(this);
        super.destroy();
    }
});
