import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {ArtTint} from './artTint.js';
import {AudioVisualizer} from './visualizer.js';
import {NotchCompactBox} from '../notchCompact.js';
import {VERTICAL} from '../../core/compat.js';

const EXPANDED_ART_SIZE = 48;
const COMPACT_ART_SIZE = 20;
const BADGE_ART_SIZE = 22;
const FALLBACK_ICON = 'audio-x-generic-symbolic';
const PEEK_MS = 5000;
// Feeds of short videos change "track" every few seconds; peeking on each would never stop.
const MIN_TRACK_GAP_MS = 3000;

function formatTime(us) {
    const totalSec = Math.max(0, Math.floor(us / 1_000_000));
    return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}`;
}

function escapeCssUrl(url) {
    return url.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '');
}

// Now-playing view. Talks only to the `actions` callbacks it is given, never to D-Bus.
// actions: {playPause(bus), next(bus), previous(bus), getPosition(bus, cb),
//           setPosition(bus, trackId, posUs), nextPlayer(), openDashboard(), relayout(),
//           focusPlayer(bus), collapse(), setAudioSink(id), toggleMute()}
export class MediaView {
    constructor(actions) {
        this.compactSize = [132, 32];
        this.badgeSize = [34, 34];

        this._actions = actions;
        this._data = null;
        this._audioState = null;
        this._pickerOpen = false;
        this._sinkButtons = [];
        this._sinkSig = null;
        this._artUrl = null;
        this._pollId = 0;
        this._active = false;
        this._expanded = false;
        this._seeking = false;
        this._peekId = 0;
        this._lastTrackChange = 0;
        this._notchWidth = 0;
        this._tint = new ArtTint();
        this._tintColor = null;

        this._buildCompact();
        this._buildBadge();
        this._buildExpanded();
    }

    get expandedSize() {
        const sinks = this._audioState?.sinks ?? [];
        if (this._pickerOpen && sinks.length > 1)
            return [340, 136 + 34 + Math.min(4, sinks.length) * 28];
        return [340, 136];
    }

    // Media is ambient: it sits compact in the pill and opens on click, except for a short
    // peek when a new track starts.
    get autoExpand() {
        return this._peekId !== 0;
    }

    _makeArtBox(styleClass, size, iconSize) {
        const box = new St.Widget({
            style_class: styleClass,
            width: size,
            height: size,
            clip_to_allocation: true,
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        const fallback = new St.Icon({
            style_class: 'di-media-art-fallback',
            icon_name: FALLBACK_ICON,
            icon_size: iconSize,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(fallback);
        return [box, fallback];
    }

    _setArtImage(box, fallback, artUrl) {
        if (artUrl) {
            const safe = escapeCssUrl(artUrl);
            box.style = `background-image: url("${safe}"); background-size: cover; background-position: center;`;
            fallback.visible = false;
        } else {
            box.style = null;
            fallback.visible = true;
        }
    }

    _buildCompact() {
        this._compactBox = new NotchCompactBox('di-media-compact');
        [this._compactArt, this._compactFallback] = this._makeArtBox('di-media-compact-art', COMPACT_ART_SIZE, 12);
        this._compactViz = new AudioVisualizer({x_expand: true, x_align: Clutter.ActorAlign.END});
        this._compactBox.left.add_child(this._compactArt);
        this._compactBox.right.add_child(this._compactViz);
        this.compactActor = this._compactBox.actor;
        this._compactBox.layout({notchWidth: 0});
    }

    setNotchWidth(width) {
        const next = Math.max(0, Math.round(width || 0));
        if (next === 0 && this._notchWidth === 0)
            return false;
        const [prevW, prevH] = this.compactSize;
        this._notchWidth = next;
        const notched = this._compactBox.layout({notchWidth: next, leftWidth: 24, rightWidth: 28});
        this.compactSize = notched ?? [132, 32];
        return this.compactSize[0] !== prevW || this.compactSize[1] !== prevH;
    }

    _buildBadge() {
        this.badgeActor = new St.Bin({
            style_class: 'di-media-badge',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        [this._badgeArt, this._badgeFallback] = this._makeArtBox('di-media-badge-art', BADGE_ART_SIZE, 14);
        this.badgeActor.set_child(this._badgeArt);
    }

    _buildExpanded() {
        this.actor = new St.BoxLayout({style_class: 'di-media', ...VERTICAL, x_expand: true, y_expand: true});

        const header = new St.BoxLayout({style_class: 'di-media-header', y_align: Clutter.ActorAlign.CENTER});
        const focusContent = new St.BoxLayout({
            style_class: 'di-media-focus-inner',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        [this._art, this._artFallback] = this._makeArtBox('di-media-art', EXPANDED_ART_SIZE, 24);
        focusContent.add_child(this._art);

        const info = new St.BoxLayout({
            style_class: 'di-media-info',
            ...VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._title = new St.Label({style_class: 'di-media-title', x_expand: true});
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._artist = new St.Label({style_class: 'di-media-artist', x_expand: true});
        this._artist.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        info.add_child(this._title);
        info.add_child(this._artist);
        focusContent.add_child(info);

        this._focusButton = new St.Button({
            style_class: 'di-media-focus-btn',
            child: focusContent,
            can_focus: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._focusButton.connect('clicked', () => {
            this._actions.focusPlayer?.(this._data?.busName);
            this._actions.collapse?.();
        });
        header.add_child(this._focusButton);

        const corner = new St.BoxLayout({style_class: 'di-media-corner', y_align: Clutter.ActorAlign.START});
        this._expandedViz = new AudioVisualizer();
        this._playerButton = new St.Button({style_class: 'di-media-player', visible: false, y_align: Clutter.ActorAlign.CENTER});
        this._playerButton.connect('clicked', () => this._actions.nextPlayer());
        this._muteHeaderBtn = new St.Button({
            style_class: 'di-media-mute-icon-btn',
            child: new St.Icon({icon_name: 'audio-volume-high-symbolic', icon_size: 14}),
            can_focus: false,
            visible: false,
            accessible_name: 'Toggle mute',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._muteHeaderBtn.connect('clicked', () => this._actions.toggleMute?.());
        this._outputButton = new St.Button({
            style_class: 'di-media-output-btn',
            child: new St.Icon({icon_name: 'audio-speakers-symbolic', icon_size: 14}),
            can_focus: false,
            visible: false,
            accessible_name: 'Audio output',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._outputButton.connect('clicked', () => {
            this._pickerOpen = !this._pickerOpen;
            this._syncSinkPickerVisibility();
            this._actions.relayout?.();
        });
        this._dashButton = new St.Button({
            style_class: 'di-media-dash-btn',
            child: new St.Icon({icon_name: 'view-grid-symbolic', icon_size: 14}),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dashButton.connect('clicked', () => this._actions.openDashboard());
        corner.add_child(this._expandedViz);
        corner.add_child(this._playerButton);
        corner.add_child(this._muteHeaderBtn);
        corner.add_child(this._outputButton);
        corner.add_child(this._dashButton);
        header.add_child(corner);
        this.actor.add_child(header);

        this._progressRow = new St.BoxLayout({style_class: 'di-media-progress-row', y_align: Clutter.ActorAlign.CENTER});
        this._elapsed = new St.Label({style_class: 'di-media-time', text: '0:00', y_align: Clutter.ActorAlign.CENTER});
        this._bar = new St.Widget({
            style_class: 'di-media-progress',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            track_hover: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        // Scaling a full-width fill avoids recomputing pixel widths on every allocation.
        this._fill = new St.Widget({style_class: 'di-media-progress-fill', x_expand: true, y_expand: true});
        this._fill.set_pivot_point(0, 0.5);
        this._fill.scale_x = 0;
        this._bar.add_child(this._fill);
        this._wireSeekBar();

        this._remaining = new St.Label({
            style_class: 'di-media-time di-media-time-rem',
            text: '-0:00',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._progressRow.add_child(this._elapsed);
        this._progressRow.add_child(this._bar);
        this._progressRow.add_child(this._remaining);
        this.actor.add_child(this._progressRow);

        const controls = new St.BoxLayout({
            style_class: 'di-media-controls',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._prevButton = this._makeButton('media-skip-backward-symbolic', bus => this._actions.previous(bus));
        this._playButton = this._makeButton('media-playback-start-symbolic', bus => this._actions.playPause(bus));
        this._nextButton = this._makeButton('media-skip-forward-symbolic', bus => this._actions.next(bus));
        [this._prevButton, this._playButton, this._nextButton].forEach(b => controls.add_child(b));
        this.actor.add_child(controls);

        this._sinkPicker = new St.BoxLayout({
            style_class: 'di-media-sinks',
            ...VERTICAL,
            visible: false,
            x_expand: true,
        });
        const sinkHeader = new St.BoxLayout({
            style_class: 'di-media-sinks-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const sinkTitle = new St.Label({
            style_class: 'di-media-sinks-title',
            text: 'Audio Output',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const muteBox = new St.BoxLayout({
            style_class: 'di-media-mute-inner',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._muteIcon = new St.Icon({
            icon_name: 'audio-volume-high-symbolic',
            icon_size: 13,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._muteLabel = new St.Label({
            text: 'Mute',
            y_align: Clutter.ActorAlign.CENTER,
        });
        muteBox.add_child(this._muteIcon);
        muteBox.add_child(this._muteLabel);
        this._muteButton = new St.Button({
            style_class: 'di-media-mute-btn',
            child: muteBox,
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._muteButton.connect('clicked', () => this._actions.toggleMute?.());
        sinkHeader.add_child(sinkTitle);
        sinkHeader.add_child(this._muteButton);
        this._sinkPicker.add_child(sinkHeader);
        this.actor.add_child(this._sinkPicker);
    }

    _wireSeekBar() {
        const applyEvent = (event, commit) => {
            if (!this._canSeek())
                return;
            const [stageX] = event.get_coords();
            const [barX] = this._bar.get_transformed_position();
            const frac = this._bar.width > 0 ? Math.min(1, Math.max(0, (stageX - barX) / this._bar.width)) : 0;
            this._updateTimeDisplay(frac * this._data.lengthUs, this._data.lengthUs);
            if (commit)
                this._actions.setPosition(this._data.busName, this._data.trackId, frac * this._data.lengthUs);
        };
        this._bar.connect('button-press-event', (_a, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            if (this._canSeek()) {
                this._seeking = true;
                applyEvent(event, true);
            }
            return Clutter.EVENT_STOP;
        });
        this._bar.connect('motion-event', (_a, event) => {
            if (!this._seeking)
                return Clutter.EVENT_PROPAGATE;
            if ((event.get_state() & Clutter.ModifierType.BUTTON1_MASK) === 0) {
                this._seeking = false;
                return Clutter.EVENT_PROPAGATE;
            }
            applyEvent(event, false);
            return Clutter.EVENT_STOP;
        });
        this._bar.connect('button-release-event', (_a, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            if (this._seeking) {
                this._seeking = false;
                applyEvent(event, true);
            }
            return Clutter.EVENT_STOP;
        });
    }

    _canSeek() {
        const d = this._data;
        return Boolean(d && d.canSeek && d.lengthUs > 0 && d.trackId);
    }

    _makeButton(iconName, action) {
        const button = new St.Button({
            style_class: 'di-media-button',
            child: new St.Icon({icon_name: iconName, icon_size: 24}),
        });
        button.set_pivot_point(0.5, 0.5);
        button.connect('button-press-event', (_a, event) => {
            if (button.reactive && event.get_button() === Clutter.BUTTON_PRIMARY)
                button.ease({scale_x: 0.9, scale_y: 0.9, duration: 80, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            return Clutter.EVENT_PROPAGATE;
        });
        const release = () => {
            button.ease({scale_x: 1.0, scale_y: 1.0, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            return Clutter.EVENT_PROPAGATE;
        };
        button.connect('button-release-event', release);
        button.connect('leave-event', release);
        button.connect('clicked', () => {
            if (this._data)
                action(this._data.busName);
        });
        return button;
    }

    update(data) {
        const firstUpdate = this._data === null;
        const trackChanged = this._data?.title !== data.title || this._data?.busName !== data.busName;
        this._data = data;
        const playing = data.status === 'Playing';

        this._title.text = data.title || data.identity;
        this._artist.text = data.artist;
        this._playerButton.label = data.identity;
        this._playerButton.visible = data.playerCount > 1;

        this._playButton.child.icon_name = playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._playButton.reactive = playing ? data.canPause : data.canPlay;
        this._prevButton.reactive = data.canGoPrevious;
        this._nextButton.reactive = data.canGoNext;

        const hasLength = data.lengthUs > 0;
        this._progressRow.visible = hasLength;
        this._bar.visible = hasLength;
        if (trackChanged) {
            this._seeking = false;
            this._updateTimeDisplay(0, data.lengthUs);
        }

        if (data.artUrl !== this._artUrl) {
            this._artUrl = data.artUrl;
            this._setArtImage(this._art, this._artFallback, data.artUrl);
            this._setArtImage(this._compactArt, this._compactFallback, data.artUrl);
            this._setArtImage(this._badgeArt, this._badgeFallback, data.artUrl);
            // Clear first so a slow load never leaves the previous cover's colour behind.
            this._applyTint(null);
            this._tint.load(data.artUrl, color => this._applyTint(color));
        }

        this._syncVisualizers();
        if (this._pollId)
            this._refreshPosition();

        // The first update is the player already playing when the extension starts (login,
        // unlock), not a new track, so it doesn't peek. It also starts the rapid-change window,
        // because the provider may hop to another running player while it settles.
        if (firstUpdate)
            this._lastTrackChange = GLib.get_monotonic_time() / 1000;
        else if (trackChanged)
            this._onTrackChanged(playing && data.title !== '');
    }

    _updateTimeDisplay(posUs, lengthUs) {
        const len = Math.max(0, lengthUs || 0);
        const pos = Math.min(len, Math.max(0, posUs || 0));
        this._fill.scale_x = len > 0 ? pos / len : 0;
        this._elapsed.text = formatTime(pos);
        this._remaining.text = len > 0 ? `-${formatTime(len - pos)}` : '-0:00';
    }

    _syncVisualizers() {
        const playing = this._data?.status === 'Playing';
        this._compactViz.setPlaying(playing);
        this._expandedViz.setPlaying(playing);
        this._compactViz.setActive(this._active);
        this._expandedViz.setActive(this._active && this._expanded);
    }

    _onTrackChanged(canPeek) {
        const now = GLib.get_monotonic_time() / 1000;
        const rapid = now - this._lastTrackChange < MIN_TRACK_GAP_MS;
        this._lastTrackChange = now;
        if (rapid || !canPeek) {
            this._stopPeek();
            return;
        }
        if (this._peekId)
            GLib.source_remove(this._peekId);
        this._peekId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PEEK_MS, () => {
            this._peekId = 0;
            this._actions.relayout();
            return GLib.SOURCE_REMOVE;
        });
        this._actions.relayout();
    }

    _stopPeek() {
        if (!this._peekId)
            return;
        GLib.source_remove(this._peekId);
        this._peekId = 0;
        this._actions.relayout();
    }

    _applyTint(color) {
        this._tintColor = color;
        this._compactViz.setColor(color);
        this._expandedViz.setColor(color);
        this._actions.relayout();
    }

    // Album colour for the island's glow while something plays; the default glow colour
    // when the cover can't be read (remote art is never fetched).
    get glow() {
        if (this._data?.status !== 'Playing')
            return null;
        return this._tintColor ?? true;
    }

    setActive(active) {
        this._active = Boolean(active);
        this._syncVisualizers();
    }

    setAudioState(state) {
        const prevHeight = this.expandedSize[1];
        this._audioState = state ?? null;
        const sinks = this._audioState?.sinks ?? [];
        const hasSinks = sinks.length >= 1;
        const hasMultiple = sinks.length > 1;

        this._outputButton.visible = hasMultiple;
        const defaultSink = sinks.find(s => s.isDefault)
            ?? sinks.find(s => s.id === this._audioState?.defaultSinkId)
            ?? null;
        const sinkHint = `${defaultSink?.iconName ?? ''} ${defaultSink?.name ?? ''} ${defaultSink?.description ?? ''}`;
        this._outputButton.child.icon_name = /headphone|headset/i.test(sinkHint)
            ? 'audio-headphones-symbolic'
            : 'audio-speakers-symbolic';

        const muted = Boolean(this._audioState?.muted ?? defaultSink?.isMuted);
        const muteIcon = muted ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic';
        this._muteIcon.icon_name = muteIcon;
        this._muteLabel.text = muted ? 'Muted' : 'Mute';
        this._muteHeaderBtn.child.icon_name = muteIcon;
        this._muteHeaderBtn.visible = hasSinks;
        for (const btn of [this._muteButton, this._muteHeaderBtn]) {
            if (muted)
                btn.add_style_class_name('di-media-mute-active');
            else
                btn.remove_style_class_name('di-media-mute-active');
        }

        // The mixer reports every stream change (volume, app streams), so only rebuild the
        // buttons when what they show changed; a click must not land on a destroyed button.
        const sig = sinks.map(k => `${k.id}\u0000${k.description}\u0000${k.name}\u0000${k.iconName}\u0000${k.isDefault}`).join('\u0001');
        if (sig !== this._sinkSig) {
            this._sinkSig = sig;
            this._rebuildSinks(sinks);
        }

        this._syncSinkPickerVisibility();
        if (this._expanded && this.expandedSize[1] !== prevHeight)
            this._actions.relayout?.();
    }

    _rebuildSinks(sinks) {
        for (const btn of this._sinkButtons)
            btn.destroy();
        this._sinkButtons = [];

        for (const sink of sinks) {
            const row = new St.BoxLayout({
                style_class: 'di-media-sink-row',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(new St.Icon({
                style_class: 'di-media-sink-icon',
                icon_name: sink.iconName || 'audio-speakers-symbolic',
                icon_size: 13,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            const label = new St.Label({
                style_class: 'di-media-sink-label',
                text: sink.description || sink.name || 'Output',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            row.add_child(label);
            if (sink.isDefault) {
                row.add_child(new St.Icon({
                    style_class: 'di-media-sink-check',
                    icon_name: 'object-select-symbolic',
                    icon_size: 12,
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            const btn = new St.Button({
                style_class: sink.isDefault ? 'di-media-sink-btn di-media-sink-active' : 'di-media-sink-btn',
                child: row,
                can_focus: false,
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
            });
            if (sink.isDefault)
                btn.add_style_pseudo_class('active');
            btn.connect('clicked', () => this._actions.setAudioSink?.(sink.id));
            this._sinkPicker.add_child(btn);
            this._sinkButtons.push(btn);
        }
    }

    _syncSinkPickerVisibility() {
        const canPick = (this._audioState?.sinks?.length ?? 0) > 1;
        if (!canPick)
            this._pickerOpen = false;
        const show = this._pickerOpen && canPick;
        this._sinkPicker.visible = show;
        if (show)
            this._outputButton.add_style_class_name('di-media-output-active');
        else
            this._outputButton.remove_style_class_name('di-media-output-active');
    }

    // Position is only polled while the details are on screen.
    setExpanded(expanded) {
        this._expanded = Boolean(expanded);
        if (!expanded) {
            this._seeking = false;
            this._pickerOpen = false;
            this._syncSinkPickerVisibility();
        }
        if (expanded && !this._pollId) {
            this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._refreshPosition();
                return GLib.SOURCE_CONTINUE;
            });
            this._refreshPosition();
        } else if (!expanded && this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = 0;
        }
        this._syncVisualizers();
    }

    _refreshPosition() {
        const data = this._data;
        if (!data || data.lengthUs <= 0 || this._seeking)
            return;
        this._actions.getPosition(data.busName, us => {
            if (us === null || this._data?.busName !== data.busName || this._seeking)
                return;
            this._updateTimeDisplay(us, data.lengthUs);
        });
    }

    destroy() {
        this._active = false;
        this._tint.cancel();
        if (this._peekId) {
            GLib.source_remove(this._peekId);
            this._peekId = 0;
        }
        this.setExpanded(false);
        this.actor.destroy();
        this.compactActor.destroy();
        this.badgeActor.destroy();
    }
}
