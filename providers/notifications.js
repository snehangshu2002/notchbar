import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Notification, NotificationDestroyedReason, Urgency} from 'resource:///org/gnome/shell/ui/messageTray.js';

const SETTINGS_SCHEMA = 'org.gnome.desktop.notifications';
const GSCONNECT_APP_ID = 'org.gnome.Shell.Extensions.GSConnect';

// Notification properties that change what the list shows. `acknowledged` flips whenever a
// banner is shown or seen and doesn't affect our items, so it is left out on purpose.
const WATCHED_PROPS = new Set(['title', 'body', 'use-body-markup', 'gicon', 'icon-name', 'datetime']);

// A transient notification is destroyed by GNOME once its banner hides; when the island took
// the banner we do the same, after about as long as the island peek stays up.
const TRANSIENT_EXPIRE_MS = 5000;
const MAX_ACTIONS = 3;
const MAX_ACTION_LABEL = 40;

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};

// Notifications with use-body-markup carry <b>/<i>/<u>/<a> and XML entities (freedesktop
// notification spec). The island shows plain text, so drop tags and decode entities.
function stripMarkup(text) {
    return text.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|apos);/g, (_m, e) => ENTITIES[e]);
}

// Mirrors the message tray's notifications as plain data for the dashboard. Source of truth
// is Main.messageTray (checked against GNOME Shell 46 ui/messageTray.js and ui/calendar.js,
// whose NotificationSection builds GNOME's own list the same way). Its one patch skips
// GNOME's banner for a notification the island already peeked (see _patchBanners).
// Notification text is never logged: it can hold OTPs or private messages.
//
// The first onUpdate arrives on the next idle after construction, so the consumer gets the
// initial state without having to call anything.
export class NotificationsProvider {
    // onNewNotification(item) returns true when the island peeked it. canReplaceBanner() says
    // whether the island may take a new notification's banner right now; without it (or if the
    // tray patch didn't apply) the island never peeks, so GNOME's banner is the only one.
    constructor({onUpdate, onNewNotification = null, canReplaceBanner = null}) {
        this._onUpdate = onUpdate;
        this._onNewNotification = onNewNotification;
        this._canReplaceBanner = canReplaceBanner;
        this._peeked = new WeakSet(); // notifications the island showed, banner not yet taken
        this._expireIds = new Set();
        this._origShowNotification = null;
        this._ready = false;
        this._tray = Main.messageTray;
        this._sources = new Map();   // source -> [signal ids]
        this._notifs = new Map();    // notification -> {ids, seq}
        this._byId = new Map();      // id -> notification
        this._ids = new WeakMap();   // notification -> id, stable for its lifetime
        this._nextId = 1;
        this._seq = 0;
        this._idleId = 0;

        this._settings = new Gio.Settings({schema_id: SETTINGS_SCHEMA});
        this._settingsId = this._settings.connect('changed::show-banners', () => this._schedule());

        this._traySignals = [
            this._tray.connect('source-added', (_t, source) => this._watchSource(source)),
            this._tray.connect('source-removed', (_t, source) => this._unwatchSource(source)),
        ];
        for (const source of this._tray.getSources())
            this._watchSource(source);
        if (canReplaceBanner)
            this._patchBanners();
        this._ready = true;
        this._schedule();
    }

    _watchSource(source) {
        if (this._sources.has(source))
            return;
        this._sources.set(source, [
            source.connect('notification-added', (_s, n) => this._watchNotification(n)),
            source.connect('notification-removed', (_s, n) => this._unwatchNotification(n)),
            source.connect('notify::title', () => this._schedule()),
            source.connect('notify::icon', () => this._schedule()),
            source.connect('destroy', () => this._unwatchSource(source)),
        ]);
        for (const n of source.notifications)
            this._watchNotification(n);
    }

    _unwatchSource(source) {
        const ids = this._sources.get(source);
        if (!ids)
            return;
        ids.forEach(id => source.disconnect(id));
        this._sources.delete(source);
        // Source.destroy() destroys its notifications first; this covers a source that is
        // dropped without doing so.
        for (const [n, rec] of [...this._notifs])
            if (rec.source === source)
                this._unwatchNotification(n);
        this._schedule();
    }

    _watchNotification(n) {
        if (this._notifs.has(n))
            return;
        const source = n.source;
        const id = `n${this._nextId++}`;
        this._ids.set(n, id);
        this._byId.set(id, n);
        const rec = {source, seq: ++this._seq, ids: []};
        rec.ids.push(
            // Updates in place (same notification id) only change properties; GNOME re-sorts
            // on notify::datetime, which it sets one idle after any other change.
            n.connect('notify', (_o, pspec) => {
                if (!WATCHED_PROPS.has(pspec.name))
                    return;
                rec.seq = ++this._seq;
                this._schedule();
            }),
            n.connect('destroy', () => this._unwatchNotification(n)));
        if (n instanceof Notification)
            rec.ids.push(n.connect('action-added', () => this._schedule()), n.connect('action-removed', () => this._schedule()));
        this._notifs.set(n, rec);
        this._schedule();
        this._emitNewNotification(n, source);
    }

    _emitNewNotification(n, source) {
        if (!this._ready || !this._onNewNotification)
            return;
        if (!this._settings.get_boolean('show-banners'))
            return;
        if (source?._appId === GSCONNECT_APP_ID || source?.policy?.id === GSCONNECT_APP_ID)
            return;
        // One decision per notification, made here and only here: either the island peeks it
        // and GNOME's banner is skipped, or the island stays out of it and GNOME's banner shows.
        // Deciding again when GNOME dequeues the banner raced with the island's visibility
        // (the screenshot UI closing as "Screenshot captured" arrives) and showed both.
        // CRITICAL notifications always get GNOME's banner, so the island doesn't peek them.
        if (n.urgency === Urgency.CRITICAL || !this._origShowNotification || !this._canReplaceBanner())
            return;
        try {
            if (this._onNewNotification(this._formatItem(n, source)) === true)
                this._peeked.add(n);
        } catch (e) {
            // Message only: never the notification contents.
            console.warn(`notchbar: notification banner consumer failed: ${e.message}`);
        }
    }

    // Checked against GNOME Shell 46 ui/messageTray.js: Source.addNotification() emits
    // 'notification-added' (where the island peeks) and then 'notification-request-banner',
    // which queues it in MessageTray._notificationQueue; _updateState() then calls
    // _showNotification() (no arguments) from State.HIDDEN with that queue non-empty, and
    // _showNotification() shifts the queue head, acknowledges it, plays its sound and builds
    // the banner actor. Dropping the head before GNOME sees it keeps the tray in State.HIDDEN,
    // so nothing can get stuck in SHOWING, and the notification itself stays in its source.
    _patchBanners() {
        const tray = this._tray;
        const show = tray._showNotification;
        if (typeof show !== 'function' || show.length !== 0 || !Array.isArray(tray._notificationQueue)) {
            console.warn('notchbar: MessageTray banner API not as expected; leaving GNOME banners untouched');
            return;
        }
        this._origShowNotification = show;
        const provider = this;
        tray._showNotification = function () {
            let dropped = false;
            try {
                dropped = provider._takeQueuedBanners(this);
            } catch (e) {
                console.warn(`notchbar: banner takeover failed, falling back: ${e.message}`);
            }
            const next = this._notificationQueue[0];
            if (!next)
                return;
            // GNOME only checked "may I show now" for the head we removed; repeat it for the new one.
            if (dropped) {
                const limited = this._busy || Main.layoutManager.primaryMonitor?.inFullscreen;
                if (limited && !next.forFeedback && next.urgency !== Urgency.CRITICAL)
                    return;
            }
            provider._origShowNotification.call(this);
        };
    }

    // Removes queued banners the island already showed; returns whether any were removed.
    _takeQueuedBanners(tray) {
        let dropped = false;
        while (tray._notificationQueue.length > 0) {
            const n = tray._notificationQueue[0];
            if (!this._peeked.has(n) || n.urgency === Urgency.CRITICAL)
                break;
            tray._notificationQueue.shift();
            dropped = true;
            // Only the first banner: an in-place update re-requests one, and since the island
            // doesn't peek updates, GNOME's banner should show that.
            this._peeked.delete(n);
            // What GNOME's _updateShowingNotification() does for a shown banner.
            n.acknowledged = true;
            if (typeof n.playSound === 'function')
                n.playSound();
            if (n.isTransient)
                this._expireLater(n);
        }
        if (dropped)
            tray.emit('queue-changed');
        return dropped;
    }

    _expireLater(n) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TRANSIENT_EXPIRE_MS, () => {
            this._expireIds.delete(id);
            if (this._notifs.has(n))
                n.destroy(NotificationDestroyedReason.EXPIRED);
            return GLib.SOURCE_REMOVE;
        });
        this._expireIds.add(id);
    }

    _unpatchBanners() {
        if (!this._origShowNotification)
            return;
        const tray = this._tray;
        tray._showNotification = this._origShowNotification;
        // The instance property shadowed the prototype method; removing it restores lookup.
        if (tray._showNotification === Object.getPrototypeOf(tray)._showNotification)
            delete tray._showNotification;
        this._origShowNotification = null;
    }

    _extractActions(n) {
        if (!Array.isArray(n?.actions))
            return [];
        const actions = [];
        for (let i = 0; i < n.actions.length && actions.length < MAX_ACTIONS; i++) {
            const raw = typeof n.actions[i]?.label === 'string' ? n.actions[i].label.trim() : '';
            if (raw)
                actions.push({index: i, label: raw.length > MAX_ACTION_LABEL ? `${raw.slice(0, MAX_ACTION_LABEL - 1)}…` : raw});
        }
        return actions;
    }

    _formatItem(n, source) {
        const body = n.body ?? '';
        return {
            id: this._ids.get(n),
            app: source?.title ?? '',
            title: n.title ?? '',
            body: n.useBodyMarkup ? stripMarkup(body) : body,
            time: n.datetime?.to_unix() ?? 0,
            gicon: n.gicon ?? source?.icon ?? null,
            actions: this._extractActions(n),
        };
    }

    _unwatchNotification(n) {
        const rec = this._notifs.get(n);
        if (!rec)
            return;
        rec.ids.forEach(id => n.disconnect(id));
        this._notifs.delete(n);
        this._byId.delete(this._ids.get(n));
        this._schedule();
    }

    // Coalesce bursts (a source flushing many notifications, one update firing several
    // property notifies) into a single onUpdate per main-loop idle.
    _schedule() {
        if (this._idleId || !this._onUpdate)
            return;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            try {
                this._onUpdate(this.snapshot());
            } catch (e) {
                // Message only: never the notification contents.
                console.warn(`notchbar: notifications consumer failed: ${e.message}`);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    snapshot() {
        const recs = [...this._notifs].map(([n, rec]) => ({n, rec}));
        recs.sort((a, b) => (b.n.datetime?.to_unix() ?? 0) - (a.n.datetime?.to_unix() ?? 0) ||
            b.rec.seq - a.rec.seq);
        return {
            dnd: !this._settings.get_boolean('show-banners'),
            items: recs.map(({n, rec}) => this._formatItem(n, rec.source)),
        };
    }

    // Same as clicking it in GNOME's list: emits 'activated' and, unless resident, destroys it.
    activate(id) {
        this._byId.get(id)?.activate();
    }

    invokeAction(id, index) {
        const n = this._byId.get(id);
        const ok = Array.isArray(n?.actions) && Number.isInteger(index) && index >= 0 && index < n.actions.length;
        const action = ok ? n.actions[index] : null;
        if (!action)
            return;
        try {
            if (typeof action.callback === 'function')
                action.callback();
            else
                action.activate?.();
        } catch (e) {
            console.warn(`notchbar: notification action failed: ${e?.message ?? 'unknown error'}`);
        }
        // GNOME 46 ui/messageTray.js: Action.activate() destroys non-resident n (unwatching it);
        // _byId check avoids double-dispose while still dismissing {label, callback} mocks.
        if (!n.resident && this._byId.get(id) === n)
            n.destroy?.(NotificationDestroyedReason.DISMISSED);
    }

    dismiss(id) {
        this._byId.get(id)?.destroy(NotificationDestroyedReason.DISMISSED);
    }

    // Like GNOME's "Clear": resident notifications (e.g. media or ongoing ones) stay.
    clearAll() {
        for (const n of [...this._notifs.keys()])
            if (!n.resident)
                n.destroy(NotificationDestroyedReason.DISMISSED);
    }

    setDnd(on) {
        this._settings.set_boolean('show-banners', !on);
    }

    destroy() {
        // First, so the unwatch calls below can't re-arm the debounce.
        this._onUpdate = null;
        this._ready = false;
        this._unpatchBanners();
        this._expireIds.forEach(id => GLib.source_remove(id));
        this._expireIds.clear();
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = 0;
        this._settings.disconnect(this._settingsId);
        this._settings = null;
        this._traySignals.forEach(id => this._tray.disconnect(id));
        for (const n of [...this._notifs.keys()])
            this._unwatchNotification(n);
        for (const s of [...this._sources.keys()])
            this._unwatchSource(s);
        this._tray = null;
    }
}
