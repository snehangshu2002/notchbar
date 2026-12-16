import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {SignalTracker} from './core/signals.js';
import {ActivityQueue, Priority} from './core/activityQueue.js';
import {HardwareNotch} from './core/hardwareNotch.js';
import {Pager} from './core/pager.js';
import {ScrollStepper} from './core/scrollStepper.js';
import {Island} from './ui/island.js';
import {NotchCompactBox} from './ui/notchCompact.js';
import {MediaView} from './ui/views/mediaView.js';
import {OsdView} from './ui/views/osdView.js';
import {TaskView} from './ui/views/taskView.js';
import {VoiceView} from './ui/views/voiceView.js';
import {OtpView} from './ui/views/otpView.js';
import {AlertView} from './ui/views/alertView.js';
import {TimerView} from './ui/views/timerView.js';
import {NotifBannerView} from './ui/views/notifBannerView.js';
import {PromptView} from './ui/views/promptView.js';
import {DashboardView} from './ui/views/dashboard/dashboardView.js';
import {MprisProvider} from './providers/mpris.js';
import {AudioOutputProvider} from './providers/audioOutput.js';
import {OsdProvider} from './providers/osd.js';
import {TasksProvider} from './providers/tasks.js';
import {VoiceProvider} from './providers/voice.js';
import {OtpProvider} from './providers/otp.js';
import {LockKeysProvider} from './providers/lockKeys.js';
import {DndProvider} from './providers/dnd.js';
import {PowerProvider} from './providers/power.js';
import {RemovableProvider} from './providers/removable.js';
import {BluetoothProvider} from './providers/bluetooth.js';
import {TimerProvider} from './providers/timer.js';
import {PrivacyProvider} from './providers/privacy.js';
import {PowerProfileProvider} from './providers/powerProfile.js';
import {CaffeineProvider} from './providers/caffeine.js';
import {TopBarTweaks} from './tweaks/topBar.js';
import {TopBarLookTweaks} from './tweaks/topBarLook.js';
import {QuickSettingsLookTweaks} from './tweaks/quickSettingsLook.js';
import {DesktopTweaks} from './tweaks/desktop.js';
import {TrayTweaks} from './tweaks/tray.js';
import {DashboardProvider} from './providers/dashboard.js';
import {ShelfBridge} from './core/shelfBridge.js';
import {DashboardExtras} from './core/extras.js';
import {PromptBridge} from './core/promptBridge.js';

const HOVER_LEAVE_MS = 250;
const EDGE_HIDE_MS = 350;
const SWAP_COOLDOWN_MS = 400;
const NOTIF_BANNER_MS = 4500;

export default class DynamicIslandExtension extends Extension {
    enable() {
        this._disabling = false;
        this._settings = this.getSettings();
        this._signals = new SignalTracker();
        this._queue = new ActivityQueue();
        this._pager = new Pager(this._queue, a => Boolean(this._views[a.view]));
        this._swapping = false;
        this._lastSwap = 0;
        // Volume follows a swipe continuously; page swaps happen once per swipe.
        this._scrollStepper = new ScrollStepper({repeat: axis => axis === 'y' && this._scrollControlsVolume()});
        this._hardwareNotch = new HardwareNotch(this._settings, () => this._onHardwareNotchChanged());
        this._island = new Island(this._settings, {
            hardwareNotch: this._hardwareNotch,
            onMonitorChanged: () => this._applyState(),
        });
        this._mirrors = [];
        this._activeView = null;
        this._secondaryView = null;
        this._userExpanded = false;
        this._hoverExpanded = false;
        this._hoverLeaveId = 0;
        this._edgeRevealed = false;
        this._edgeHideId = 0;
        this._pinned = false;
        this._grab = null;
        this._privacyState = {mic: false, camera: false, screen: false};

        this._timer = new TimerProvider(this._queue);
        // The extras are created after the views; their actions are looked up on each call.
        const extra = name => (...args) => this._extras?.actions[name](...args);
        this._views = {
            media: new MediaView({
                playPause: bus => this._mpris?.playPause(bus),
                next: bus => this._mpris?.next(bus),
                previous: bus => this._mpris?.previous(bus),
                getPosition: (bus, cb) => this._mpris?.getPosition(bus, cb),
                setPosition: (bus, trackId, posUs) => this._mpris?.setPosition(bus, trackId, posUs),
                nextPlayer: () => this._mpris?.nextPlayer(),
                openDashboard: () => this._openDashboard(),
                relayout: () => this._applyState(),
                focusPlayer: bus => this._mpris?.focusPlayer(bus),
                collapse: () => this._close(),
                setAudioSink: id => this._audioOutput?.setDefaultSink(id),
                toggleMute: () => this._audioOutput?.toggleMute(),
            }),
            osd: new OsdView(),
            alert: new AlertView(),
            timer: new TimerView(this._timer.actions),
            notifBanner: new NotifBannerView({
                activate: id => this._dashboard?.actions.activate(id),
                invokeAction: (id, index) => this._dashboard?.actions.invokeAction(id, index),
                dismiss: () => this._queue.remove('notif-banner'),
            }),
            dashboard: new DashboardView({
                setDetail: on => this._dashboard?.actions.setDetail(on),
                swapPage: step => this._swap(step),
                activate: id => this._dashboard?.actions.activate(id),
                invokeAction: (id, index) => this._dashboard?.actions.invokeAction(id, index),
                dismiss: id => this._dashboard?.actions.dismiss(id),
                clearAll: () => this._dashboard?.actions.clearAll(),
                setDnd: on => this._dashboard?.actions.setDnd(on),
                setProcSort: mode => this._dashboard?.actions.setProcSort(mode),
                killProcess: pid => this._dashboard?.actions.killProcess(pid),
                setPowerProfile: p => this._powerProfile?.setProfile(p),
                toggleCaffeine: () => this._caffeine?.toggle(),
                startTimer: (sec, label) => this._timer?.start(sec, label),
                toggleTimerPause: () => this._timer?.togglePause(),
                addTimerMinutes: m => this._timer?.addMinutes(m),
                resetTimer: () => this._timer?.reset(),
                dismissTimer: () => this._timer?.dismiss(),
                openAi: extra('openAi'),
                askAi: extra('askAi'),
                cancelAi: extra('cancelAi'),
                openAiWeb: extra('openAiWeb'),
                setAiBackend: extra('setAiBackend'),
                copyText: extra('copyText'),
                copyClip: extra('copyClip'),
                removeClip: extra('removeClip'),
                clearClips: extra('clearClips'),
                setNotes: extra('setNotes'),
                addTodo: extra('addTodo'),
                renameTodo: extra('renameTodo'),
                completeTodo: extra('completeTodo'),
                removeTodo: extra('removeTodo'),
            }),
            task: new TaskView({
                focusTask: id => this._tasks?.focusTask(id),
                collapse: () => this._close(),
            }),
            voice: new VoiceView(),
            prompt: new PromptView({
                answer: (id, answered, value) => this._prompts?.actions.answer(id, answered, value),
                focus: () => this._focusPrompt(),
            }),
            otp: new OtpView({
                dismiss: () => this._otp?.dismiss(),
                clearAfterSec: () => this._settings.get_int('otp-clipboard-clear-sec'),
                onCopied: code => this._extras?.noteOtpCopied(code),
            }),
        };

        this._views.dashboard.setShelfEnabled(this._settings.get_boolean('enable-file-shelf'));
        this._island.setOnClick(event => this._onIslandClicked(event));
        this._island.secondaryActor.setOnClick(() => this._onSplitClicked());
        this._island.setPageActions({
            select: index => this._selectPage(this._pager.pages()[index]?.id),
            step: dir => this._swap(dir, true),
        });
        this._wireDragDrop();
        this._setupRevealEdge();

        this._signals.connect(this._island, 'notify::hover', () => this._onHoverChanged());
        this._signals.connect(this._island, 'scroll-event', (_a, event) => this._onScroll(event));
        this._signals.connect(this._queue, 'changed', () => this._onQueueChanged());
        this._signals.connect(this._island, 'captured-event', (_a, event) => this._onGrabbedEvent(event));
        this._signals.connect(this._settings, 'changed::expand-on-hover', () => this._onHoverChanged());
        this._signals.connect(this._settings, 'changed::auto-hide-idle', () => this._applyState());
        this._signals.connect(this._settings, 'changed::island-style', () => {
            this._syncMirrors();
            this._applyState();
        });
        this._signals.connect(this._settings, 'changed::enable-file-shelf', () =>
            this._views.dashboard.setShelfEnabled(this._settings.get_boolean('enable-file-shelf')));
        this._signals.connect(this._settings, 'changed::monitor-mode', () => {
            this._syncMirrors();
            this._applyState();
        });
        // The island hides itself under the screenshot UI; the mascot must stop polling then too.
        this._signals.connect(Main.screenshotUI, 'notify::visible', () => this._applyState());
        this._signals.connect(Main.layoutManager, 'monitors-changed', () => {
            this._positionRevealEdge();
            this._syncMirrors();
            this._applyState();
        });
        this._signals.connect(St.ThemeContext.get_for_stage(global.stage), 'changed', () => {
            if (this._island.wrapNotchWidth > 0)
                this._applyState();
            if (this._mirrors.some(m => m.box))
                this._updateMirrors();
        });

        this._mpris = new MprisProvider(this._queue);
        this._audioOutput = new AudioOutputProvider(state => this._views?.media?.setAudioState(state));
        this._views.media.setAudioState(this._audioOutput.getSnapshot());
        this._osd = new OsdProvider(this._queue, {
            replace: true,
            canShow: () => this._island.canBeSeen &&
                (this._displayed()?.priority ?? 0) <= Priority.OSD,
        });
        this._tasks = new TasksProvider(this._queue, this._settings);
        this._prompts = new PromptBridge({
            queue: this._queue,
            settings: this._settings,
            focusPrompt: () => this._focusPrompt(),
        });
        this._voice = new VoiceProvider(this._queue, this._settings, `${this.path}/tools/voice-agent.js`);
        this._otp = new OtpProvider(this._queue);
        this._dashboard = new DashboardProvider(this._queue, {
            onNewNotification: item => this._onNewNotification(item),
            // Asked once per new notification. The island takes the banner unless peek is off,
            // a real fullscreen window hides it, or something more important is on it. The
            // screenshot UI doesn't count: it is already closing when "Screenshot captured"
            // arrives, and the peek shows once it has faded out.
            canReplaceBanner: () => Boolean(this._settings.get_boolean('notification-peek') &&
                this._island.visible &&
                !this._shelf?.isDragging &&
                !Main.layoutManager.primaryMonitor?.inFullscreen &&
                (this._displayed()?.priority ?? 0) <= Priority.NOTIFICATION),
        });
        this._privacy = new PrivacyProvider(state => this._onPrivacyChanged(state));
        this._powerProfile = new PowerProfileProvider(s => this._views?.dashboard?.setPowerProfile(s));
        this._views.dashboard.setPowerProfile(this._powerProfile.getState());
        this._caffeine = new CaffeineProvider(this._settings, s => this._views?.dashboard?.setCaffeine(s));
        this._views.dashboard.setCaffeine(this._caffeine.getState());
        this._shelf = new ShelfBridge({
            queue: this._queue,
            settings: this._settings,
            path: this.path,
            getShelf: () => this._views.dashboard.shelf,
            getIslandBottom: () => this._islandBottom(),
            getIslandBounds: () => {
                const mon = this._island._lastMonitor ?? Main.layoutManager.primaryMonitor;
                const [x, y] = this._island.get_transformed_position();
                return {x, y, width: this._island.width, height: this._island.height, monitor: mon};
            },
            getNotchOverlayBounds: () => {
                const mon = this._island._lastMonitor ?? Main.layoutManager.primaryMonitor;
                const panelH = Main.panel.visible ? Main.panel.height : 0;
                const frame = this._island.expandedFrame(this._views.dashboard.expandedSize);
                const notch = this._island.activeNotch;
                const isPill = this._settings.get_string('island-style') === 'pill';
                const islandTop = isPill ? notch.height + this._settings.get_int('top-margin') : 0;
                const topOffset = Math.max(panelH, isPill ? islandTop : frame.topInset);
                const bottom = islandTop + frame.height;
                return {
                    visible: true,
                    x: Math.round(mon.x + (mon.width - frame.width) / 2),
                    y: Math.round(mon.y + topOffset),
                    width: frame.width,
                    height: Math.max(1, bottom - topOffset),
                    rows: [],
                };
            },
            isShelfOpen: () => Boolean(this._activeView === this._views.dashboard &&
                this._isExpanded() && this._views.dashboard.tab === 'shelf'),
            openShelf: () => this._settings.get_boolean('enable-file-shelf') && this._openDashboard('shelf'),
            // The drag hold in _onQueueChanged would swallow this open, so it goes through it.
            openShelfForDrag: () => this._settings.get_boolean('enable-file-shelf') &&
                this._openDashboard('shelf', {duringDrag: true}),
            setShelfOverlayPassthrough: (on, opts) => {
                this._island.setPassthrough(on);
                this._views.dashboard.setShelfPassthrough(on, opts);
            },
            closeIsland: () => this._userExpanded && this._close(),
            syncGrab: () => this._syncGrab(),
            onShelfDragEnded: () => this._onQueueChanged(),
        });
        // Deferred: reacting inside the unmap (popping the modal grab, flipping reactive)
        // aborts Clutter on GNOME 46 (clutter_actor_real_unrealize assertion) and takes
        // the Shell down. The callback reads the current state, so repeats are harmless.
        this._signals.connect(this._views.dashboard.shelf.actor, 'notify::mapped', () => {
            this._signals.timeout(0, () => {
                this._shelf.onShelfTabVisibilityChanged(this._views.dashboard.shelf.actor.mapped);
                return false;
            });
        });
        this._signals.connect(global.display, 'notify::focus-window', () => {
            if (!this._userExpanded || !this._shelf.isDropHelperOpen || this._shelf.isDragging)
                return;
            const win = global.display.focus_window;
            if (win && !this._shelf.isHelperWindow(win))
                this._close();
        });
        this._extras = new DashboardExtras({
            settings: this._settings,
            queue: this._queue,
            path: this.path,
            getDashboard: () => this._views.dashboard,
            getIslandBottom: () => this._islandBottom(),
            openDashboard: tab => this._openDashboard(tab),
            closeIsland: () => this._userExpanded && this._close(),
            isDashboardOpenOn: tab => this._activeView === this._views.dashboard &&
                this._isExpanded() && this._views.dashboard.tab === tab,
            relayout: () => this._applyState(),
        });
        this._tweaks = [
            new TopBarTweaks(this._settings),
            new TopBarLookTweaks(this._settings, solid => this._island.setBarSolid(solid)),
            new DesktopTweaks(this._settings),
            new QuickSettingsLookTweaks(this._settings),
            // Must unwind before DashboardView destroys its trayBox.
            new TrayTweaks(this._settings, () => this._views.dashboard.trayBox),
        ];
        this._alertProviders = [
            new LockKeysProvider(this._queue, this._settings),
            new DndProvider(this._queue, this._settings),
            new PowerProvider(this._queue, this._settings),
            new RemovableProvider(this._queue, this._settings),
            new BluetoothProvider(this._queue, this._settings),
        ];
        this._syncMirrors();
        this._applyState();
    }

    _islandBottom() {
        if (!this._island)
            return null;
        const [, y] = this._island.get_transformed_position();
        return y + Math.max(this._island.height, this._island._targetSize[1]);
    }

    _setupRevealEdge() {
        this._revealEdge = new St.Widget({
            style_class: 'di-top-reveal',
            width: 180,
            height: 4,
            reactive: true,
            track_hover: true,
            visible: false,
        });
        Main.layoutManager.addTopChrome(this._revealEdge, {affectsStruts: false, trackFullscreen: true});
        Main.layoutManager.uiGroup.set_child_below_sibling(this._revealEdge, this._island);
        this._positionRevealEdge();
        this._signals.connect(this._revealEdge, 'notify::hover', () => {
            if (this._revealEdge.hover) {
                this._clearEdgeHide();
                this._edgeRevealed = true;
                this._applyState();
            } else {
                this._scheduleEdgeHide();
            }
        });
    }

    _onHardwareNotchChanged() {
        if (this._disabling)
            return;
        this._island?.refreshNotch();
        this._positionRevealEdge();
        this._syncMirrors();
        this._applyState();
    }

    _positionRevealEdge() {
        const mon = Main.layoutManager.primaryMonitor;
        if (!mon)
            return;
        const notch = this._hardwareNotch?.forMonitor(mon) ?? {width: 0, height: 0};
        const w = Math.max(180, notch.width + 80);
        const h = notch.height > 0 ? Math.max(4, notch.height) : 4;
        this._revealEdge.set_size(w, h);
        this._revealEdge.set_position(Math.round(mon.x + (mon.width - w) / 2), mon.y);
    }

    _clearEdgeHide() {
        if (this._edgeHideId) {
            this._signals.removeTimeout(this._edgeHideId);
            this._edgeHideId = 0;
        }
    }

    _scheduleEdgeHide() {
        this._clearEdgeHide();
        if (!this._edgeRevealed)
            return;
        this._edgeHideId = this._signals.timeout(EDGE_HIDE_MS, () => {
            this._edgeHideId = 0;
            if (!this._island.hover && !this._revealEdge.hover) {
                this._edgeRevealed = false;
                this._applyState();
            }
            return false;
        });
    }

    _wireDragDrop() {
        this._island._delegate = {
            handleDragOver: (source, actor, x, y, time) => {
                if (!this._settings.get_boolean('enable-file-shelf'))
                    return DND.DragMotionResult.CONTINUE;
                const shelf = this._views.dashboard.shelf;
                const res = shelf.handleDragOver(source, actor, x, y, time);
                if (res === DND.DragMotionResult.COPY_DROP)
                    this._openDashboard('shelf');
                return res;
            },
            acceptDrop: (source, actor, x, y, time) => {
                if (!this._settings.get_boolean('enable-file-shelf'))
                    return false;
                const shelf = this._views.dashboard.shelf;
                this._openDashboard('shelf');
                return shelf.acceptDrop(source, actor, x, y, time);
            },
        };
    }

    // Returns true when the island peeks the notification.
    _onNewNotification(item) {
        if (!this._settings.get_boolean('notification-peek'))
            return false;
        this._queue.push({
            id: 'notif-banner',
            source: 'notifications',
            priority: Priority.NOTIFICATION,
            view: 'notifBanner',
            data: item,
            timeoutMs: NOTIF_BANNER_MS,
            sticky: false,
        });
        return true;
    }

    _onPrivacyChanged(state) {
        this._privacyState = state;
        this._island.setPrivacyDots(state);
        for (const m of this._mirrors)
            m.island.setPrivacyDots(state);
    }

    _syncMirrors() {
        this._clearMirrors();
        if (this._settings.get_string('monitor-mode') !== 'all')
            return;
        const primaryIdx = Main.layoutManager.primaryMonitor?.index ?? 0;
        Main.layoutManager.monitors.forEach((mon, idx) => {
            if (idx === primaryIdx)
                return;
            const island = new Island(this._settings, {
                monitorIndex: idx,
                hardwareNotch: this._hardwareNotch,
            });
            island.setInteractive(false);
            island.setPrivacyDots(this._privacyState);
            const label = new St.Label({style_class: 'di-dash-compact-time', y_align: Clutter.ActorAlign.CENTER});
            const wrapW = island.wrapNotchWidth;
            let box = null;
            if (wrapW > 0) {
                box = new NotchCompactBox('di-dash-compact');
                box.right.add_child(label);
                const size = box.layout({notchWidth: wrapW, leftWidth: 0, rightWidth: 72, leftVisible: false});
                island.setContent(box.actor);
                island.collapse(size);
            } else {
                island.setContent(label);
            }
            this._mirrors.push({island, label, box});
        });
        this._updateMirrors();
    }

    _clearMirrors() {
        for (const m of this._mirrors ?? []) {
            m.island.clearContent();
            if (m.box)
                m.box.actor.destroy();
            else
                m.label.destroy();
            m.island.destroy();
        }
        this._mirrors = [];
    }

    _updateMirrors() {
        if (this._mirrors.length === 0)
            return;
        const dash = this._queue.get('dashboard');
        const text = dash?.data?.time ?? '';
        for (const m of this._mirrors) {
            m.label.text = text;
            if (m.box) {
                const size = m.box.layout({
                    notchWidth: m.island.wrapNotchWidth,
                    leftWidth: 0,
                    rightWidth: 72,
                    leftVisible: false,
                });
                if (size)
                    m.island.collapse(size);
            }
        }
    }

    _displayed() {
        return this._pager.displayed();
    }

    _secondary(primary, expanded) {
        if (!primary || expanded)
            return null;
        // Notch mode is always one unified surface; SplitPill only appears in Pill mode.
        if (this._settings.get_string('island-style') !== 'pill')
            return null;
        // SplitPill only pairs two collapsed live activities (never beside idle Dashboard).
        if (primary.priority <= Priority.IDLE)
            return null;
        const swappedAway = this._pager.picking
            ? new Set(this._pager.pages().map(a => a.id))
            : null;
        return this._queue.all.find(a => {
            const v = this._views[a.view];
            return a.view !== primary.view &&
                a.priority > Priority.IDLE &&
                (v?.badgeActor || v?.compactActor) &&
                !swappedAway?.has(a.id);
        }) ?? null;
    }

    // While a page swap runs, the view change must not collapse the island the user has open.
    _withSwap(fn) {
        this._swapping = true;
        try {
            fn();
        } finally {
            this._swapping = false;
        }
    }

    _openDashboard(tabId = null, {duringDrag = false} = {}) {
        if (!this._pager?.select('dashboard'))
            return;
        this._withSwap(() => {
            this._userExpanded = true;
            if (tabId)
                this._views.dashboard.openTab(tabId);
            this._onQueueChanged({duringDrag});
        });
    }

    _selectPage(id) {
        if (id && this._pager.select(id))
            this._withSwap(() => this._onQueueChanged());
    }

    _onSplitClicked() {
        const sec = this._secondary(this._displayed(), this._isExpanded());
        if (sec && this._pager.select(sec.id))
            this._withSwap(() => this._onQueueChanged());
    }

    _pushTimerState() {
        this._views.dashboard.setTimerState(this._queue.get('timer')?.data ?? null);
    }

    _onQueueChanged({duringDrag = false} = {}) {
        this._pager.sync();
        if (this._shelf?.isDragging && !duringDrag) {
            this._pushTimerState();
            this._updateMirrors();
            return;
        }
        const primary = this._displayed();
        const view = primary ? this._views[primary.view] : null;

        if (view !== this._activeView) {
            const old = this._activeView;
            old?.setExpanded(false);
            if (old !== this._secondaryView)
                old?.setActive?.(false);
            this._activeView = view;
            if (!this._swapping)
                this._userExpanded = false;
            if (view && primary.priority !== Priority.IDLE) {
                this._island.nudge();
            } else {
                if (view)
                    this._island.nudge();
                this._setPinned(false);
                this._hoverExpanded = false;
            }
        }

        view?.update(primary.data);
        view?.setActive?.(true);
        this._pushTimerState();
        this._caffeine?.setTaskRunning(this._queue.all.some(a => a.source === 'tasks' && a.data?.state === 'running'));
        this._updateMirrors();
        this._applyState();
    }

    _onIslandClicked(event) {
        if (event?.get_button() === Clutter.BUTTON_SECONDARY) {
            if (!this._activeView)
                return Clutter.EVENT_PROPAGATE;
            this._setPinned(!this._pinned);
            this._applyState();
            return Clutter.EVENT_STOP;
        }
        const view = this._activeView;
        if (!view || view.autoExpand)
            return Clutter.EVENT_PROPAGATE;
        if (view.stayOpenOnClick && this._userExpanded)
            return Clutter.EVENT_STOP;
        if (this._userExpanded)
            this._close();
        else {
            this._userExpanded = true;
            this._applyState();
        }
        return Clutter.EVENT_STOP;
    }

    // A prompt on the island gets the keyboard only when asked (click on its field, or the
    // shortcut): keys already being typed into a terminal must never land in a password field.
    _focusPrompt() {
        if (this._activeView !== this._views.prompt)
            return false;
        this._userExpanded = true;
        this._applyState();
        return true;
    }

    _close() {
        this._userExpanded = false;
        if (this._pager.picking) {
            this._pager.reset();
            this._onQueueChanged();
        } else {
            this._applyState();
        }
    }

    _isExpanded() {
        const view = this._activeView;
        return Boolean(view) &&
            (view.autoExpand || this._userExpanded || this._hoverExpanded || this._pinned);
    }

    _syncGrab() {
        const want = this._userExpanded && !this._pinned && Boolean(this._activeView) &&
            !this._shelf?.isDragging && !this._shelf?.isDropHelperOpen;
        if (want && !this._grab) {
            this._grab = Main.pushModal(this._island, {actionMode: Shell.ActionMode.POPUP});
            // pushModal moved key focus to the island; a tab with a text entry takes it back.
            this._activeView?.focusInput?.();
        } else if (!want && this._grab) {
            const grab = this._grab;
            this._grab = null;
            Main.popModal(grab);
        }
    }

    _onScroll(event) {
        let {axis, step} = this._scrollStepper.feed(event);
        if (!step)
            return Clutter.EVENT_STOP;
        // Shift turns a wheel into a sideways scroll, and sideways always swaps pages, so
        // swapping works even when the wheel controls the volume.
        if (axis === 'y' && (event.get_state() & Clutter.ModifierType.SHIFT_MASK))
            axis = 'x';
        if (axis === 'y' && this._scrollControlsVolume()) {
            this._adjustVolume(-step);
            return Clutter.EVENT_STOP;
        }
        this._swap(step);
        return Clutter.EVENT_STOP;
    }

    _scrollControlsVolume() {
        return this._settings.get_boolean('scroll-volume') &&
            (!this._isExpanded() || this._activeView === this._views.media);
    }

    _adjustVolume(delta) {
        try {
            const mixer = Volume.getMixerControl();
            const stream = mixer.get_default_sink();
            const max = mixer.get_vol_max_norm();
            if (!stream || !max)
                return;
            const step = Math.max(1, Math.round(max * 0.05));
            const next = Math.max(0, Math.min(max, stream.volume + delta * step));
            stream.volume = next;
            stream.push_volume();
            if (!this._isExpanded()) {
                const pct = next / max;
                const icon = pct <= 0 ? 'audio-volume-muted-symbolic'
                    : pct < 0.34 ? 'audio-volume-low-symbolic'
                    : pct < 0.67 ? 'audio-volume-medium-symbolic'
                    : 'audio-volume-high-symbolic';
                const gicon = new Gio.ThemedIcon({name: icon});
                // GNOME 49–51 replaced show(-1, ...) with showAll(icon, label, level, maxLevel).
                if (typeof Main.osdWindowManager.showAll === 'function')
                    Main.osdWindowManager.showAll(gicon, null, pct, 1);
                else
                    Main.osdWindowManager.show(-1, gicon, null, pct, 1);
            }
        } catch (e) {
            console.debug(`notchbar: scroll volume failed: ${e.message}`);
        }
    }

    // `clicked` skips the cooldown, which only exists to tame scroll bursts.
    _swap(step, clicked = false) {
        const now = GLib.get_monotonic_time() / 1000;
        if (!clicked && now - this._lastSwap < SWAP_COOLDOWN_MS)
            return;
        if (!this._pager.swap(step))
            return;
        this._lastSwap = now;
        this._withSwap(() => this._onQueueChanged());
    }

    _onGrabbedEvent(event) {
        if (!this._grab)
            return Clutter.EVENT_PROPAGATE;
        const type = event.type();
        if (type === Clutter.EventType.KEY_PRESS) {
            const key = event.get_key_symbol();
            const typing = global.stage.get_key_focus() instanceof Clutter.Text;
            if (!typing && (key === Clutter.KEY_Left || key === Clutter.KEY_Right)) {
                this._swap(key === Clutter.KEY_Left ? -1 : 1);
                return Clutter.EVENT_STOP;
            }
        }
        if (type === Clutter.EventType.SCROLL) {
            const target = global.stage.get_event_actor(event);
            if (!this._island.contains(target))
                return Clutter.EVENT_STOP;
        }
        const escape = type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape;
        const press = type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN;
        if (!escape && !press)
            return Clutter.EVENT_PROPAGATE;
        if (press) {
            const target = global.stage.get_event_actor(event);
            if (this._island.contains(target) || this._island.secondaryActor.contains(target))
                return Clutter.EVENT_PROPAGATE;
        }
        this._close();
        return Clutter.EVENT_STOP;
    }

    _setPinned(pinned) {
        this._pinned = pinned;
        this._island.setPinned(pinned);
    }

    _onHoverChanged() {
        if (!this._island.hover && this._edgeRevealed)
            this._scheduleEdgeHide();
        else if (this._island.hover)
            this._clearEdgeHide();

        const want = this._settings.get_boolean('expand-on-hover') && this._island.hover;
        if (this._hoverLeaveId) {
            this._signals.removeTimeout(this._hoverLeaveId);
            this._hoverLeaveId = 0;
        }
        if (!want && this._hoverExpanded) {
            this._hoverLeaveId = this._signals.timeout(HOVER_LEAVE_MS, () => {
                // Over the Shelf's drag-out window the island is non-reactive, so it reports
                // no hover with the pointer still on it. Collapsing there removes the window,
                // the island hovers again and reopens: an endless open/close flicker.
                if (this._pointerOnIsland())
                    return true;
                this._hoverLeaveId = 0;
                this._hoverExpanded = false;
                this._applyState();
                return false;
            });
            return;
        }
        this._hoverExpanded = want;
        this._applyState();
    }

    _pointerOnIsland() {
        const island = this._island;
        if (!island.visible)
            return false;
        const [px, py] = global.get_pointer();
        const [x, y] = island.get_transformed_position();
        const [w, h] = island.get_transformed_size();
        return px >= x && px < x + w && py >= y && py < y + h;
    }

    _applyState() {
        // Providers torn down in disable() change the queue; reacting would animate the island
        // while it is being destroyed.
        if (this._disabling)
            return;
        const island = this._island;
        const primary = this._displayed();
        const view = this._activeView;
        const expanded = this._isExpanded();
        const secAct = this._secondary(primary, expanded);
        const sec = secAct ? this._views[secAct.view] : null;
        if (sec !== this._secondaryView) {
            if (this._secondaryView && this._secondaryView !== view)
                this._secondaryView.setActive?.(false);
            this._secondaryView = sec;
        }
        if (sec) {
            sec.update(secAct.data);
            sec.setExpanded(false);
            sec.setActive?.(true);
        }

        const isIdle = !primary || primary.priority === Priority.IDLE;
        const autoHide = this._settings.get_boolean('auto-hide-idle');
        const idleHidden = isIdle && !expanded && !this._edgeRevealed && autoHide;

        island.setInteractive(Boolean(view));
        island.setHidden('idle', idleHidden);
        // Only while the idle pill itself is on the island: another activity's view (even
        // during the pill's outgoing fade) means a bounce waits until the pill is back.
        this._views.dashboard.mascot.setRunning(island.visible && !island.hidden &&
            view === this._views.dashboard && !expanded);
        this._revealEdge.visible = isIdle && !expanded && autoHide && !island.isHiddenBy('screenshot');

        view?.setExpanded(expanded);
        const wrapW = island.wrapNotchWidth;
        for (const v of Object.values(this._views))
            v.setNotchWidth?.(wrapW);
        const mainActor = view ? (expanded ? view.actor : view.compactActor) : null;
        const secActor = sec ? (sec.badgeActor ?? sec.compactActor) : null;
        const secSize = sec ? (sec.badgeActor ? sec.badgeSize : sec.compactSize) : null;

        if (secActor && island.content === secActor)
            island.setContent(null);
        if (mainActor && island.secondaryContent === mainActor)
            island.setSecondary(null);

        island.setSecondary(secActor, secActor ? secSize : null);
        island.setGlow(view?.glow ?? null);
        const [count, index] = this._pager.position();
        island.setPages(count, index, expanded);
        if (!view)
            island.collapse();
        else if (expanded)
            island.expand(view.expandedSize);
        else
            island.collapse(view.compactSize);
        // After the shape is retargeted, so the content slides the way it grows or shrinks.
        island.setContent(mainActor);
        if (wrapW > 0 && view && !expanded && view.setNotchWidth?.(wrapW))
            island.collapse(view.compactSize);
        this._syncGrab();
    }

    disable() {
        // Before any provider goes: drop the grab and empty the island at once. Tearing down
        // with the dashboard still open and grabbed swapped it out mid-teardown, which aborts
        // GNOME Shell 51 (checked 51.1: clutter_actor_destroy_all_children assertion).
        this._disabling = true;
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        this._island?.clearContent();
        // First: it kills the drop helper and unexports the Shelf object while the view lives.
        this._shelf?.destroy();
        this._shelf = null;
        // Kills the AI popup and any CLI query, removes Super+I, flushes the scratchpad.
        this._extras?.destroy();
        this._extras = null;
        this._dashboard?.destroy();
        this._dashboard = null;
        this._timer?.destroy();
        this._timer = null;
        this._privacy?.destroy();
        this._privacy = null;
        this._caffeine?.destroy({keepSuspend: Boolean(Main.sessionMode.isLocked)});
        this._caffeine = null;
        this._powerProfile?.destroy();
        this._powerProfile = null;
        this._alertProviders?.forEach(p => p.destroy());
        this._alertProviders = null;
        this._tweaks?.forEach(t => t.destroy());
        this._tweaks = null;
        this._otp?.destroy();
        this._otp = null;
        // Kills the voice agent (and any claude/whisper it runs) and removes its shortcut.
        this._voice?.destroy();
        this._voice = null;
        // Every waiting prompt is answered "use the terminal" before the bus name goes.
        this._prompts?.destroy();
        this._prompts = null;
        this._tasks?.destroy();
        this._tasks = null;
        this._osd?.destroy();
        this._osd = null;
        this._audioOutput?.destroy();
        this._audioOutput = null;
        this._mpris?.destroy();
        this._mpris = null;
        this._signals?.destroy();
        this._signals = null;
        if (this._revealEdge) {
            Main.layoutManager.removeChrome(this._revealEdge);
            this._revealEdge.destroy();
            this._revealEdge = null;
        }
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        this._clearMirrors();
        if (this._island) {
            this._island.setOnClick(null);
            this._island._delegate = null;
            this._island.setSecondary(null);
        }
        for (const view of Object.values(this._views ?? {}))
            view.destroy();
        this._views = null;
        this._activeView = null;
        this._secondaryView = null;
        this._pager = null;
        this._scrollStepper = null;
        this._queue?.destroy();
        this._queue = null;
        this._island?.destroy();
        this._island = null;
        this._hardwareNotch?.destroy();
        this._hardwareNotch = null;
        this._settings = null;
    }
}
