import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SESSION_NAME = 'org.gnome.SessionManager';
const SESSION_PATH = '/org/gnome/SessionManager';
const SESSION_IFACE = 'org.gnome.SessionManager';
const APP_ID = 'notchbar@snehangshu2002.github.io';
const REASON = 'Notchbar Caffeine';
// Checked against GNOME 46 org.gnome.SessionManager: 4 = suspend, 8 = idle.
const INHIBIT_SUSPEND = 4;
const INHIBIT_FLAGS = 8 | INHIBIT_SUSPEND;

// GNOME disables extensions while the screen is locked, and locking is how people walk away
// from a long build. A suspend-only inhibitor is carried over the lock here (the screen may
// still blank) and released by the provider created on unlock. Plain data, no objects or
// signals: {manual, cookie, adopted}.
let carried = null;

function sendUninhibit(cookie) {
    try {
        Gio.DBus.session.call(
            SESSION_NAME,
            SESSION_PATH,
            SESSION_IFACE,
            'Uninhibit',
            new GLib.Variant('(u)', [cookie]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (bus, res) => {
                try {
                    bus.call_finish(res);
                } catch (e) {
                    console.debug(`notchbar: SessionManager.Uninhibit(${cookie}) failed: ${e.message}`);
                }
            });
    } catch (e) {
        console.debug(`notchbar: SessionManager.Uninhibit(${cookie}) failed: ${e.message}`);
    }
}

function carryOverLock(manual) {
    if (carried) {
        carried.manual ||= manual;
        return;
    }
    const c = {manual, cookie: null, adopted: false};
    carried = c;
    try {
        Gio.DBus.session.call(
            SESSION_NAME, SESSION_PATH, SESSION_IFACE, 'Inhibit',
            new GLib.Variant('(susu)', [APP_ID, 0, REASON, INHIBIT_SUSPEND]),
            new GLib.VariantType('(u)'), Gio.DBusCallFlags.NONE, -1, null,
            (bus, res) => {
                let cookie;
                try {
                    [cookie] = bus.call_finish(res).deep_unpack();
                } catch (e) {
                    console.debug(`notchbar: SessionManager.Inhibit (lock) failed: ${e.message}`);
                    return;
                }
                // Unlocked before the reply: the new provider already inhibits on its own.
                if (c.adopted)
                    sendUninhibit(cookie);
                else
                    c.cookie = cookie;
            });
    } catch (e) {
        console.debug(`notchbar: SessionManager.Inhibit (lock) failed: ${e.message}`);
    }
}

// Inhibits GNOME session idle and suspend while toggled on manually or while a
// developer task is running and `caffeine-during-tasks` is enabled.
export class CaffeineProvider {
    constructor(settings, onChange = null) {
        this._settings = settings ?? null;
        this._onChange = onChange;
        this._manual = false;
        this._taskRunning = false;
        this._cookie = null;
        this._inhibitPending = false;
        this._destroyed = false;
        this._lastState = null;

        this._settingId = this._settings?.connect(
            'changed::caffeine-during-tasks', () => this._sync()) ?? 0;

        if (carried) {
            const c = carried;
            carried = null;
            c.adopted = true;
            this._manual = c.manual;
            // Re-inhibit (if still wanted) before the carried cookie goes; gnome-session handles
            // both calls in order, so there is no moment without an inhibitor.
            this._sync();
            if (c.cookie !== null)
                sendUninhibit(c.cookie);
        }
    }

    _autoSetting() {
        try {
            return Boolean(this._settings?.get_boolean('caffeine-during-tasks'));
        } catch {
            return false;
        }
    }

    getState() {
        const autoTask = Boolean(this._taskRunning && this._autoSetting());
        const active = this._manual || autoTask;
        return {active, manual: this._manual, autoTask};
    }

    toggle() {
        this.setManual(!this._manual);
    }

    setManual(on) {
        if (this._destroyed)
            return;
        on = Boolean(on);
        if (on === this._manual)
            return;
        this._manual = on;
        this._sync();
    }

    setTaskRunning(running) {
        if (this._destroyed)
            return;
        running = Boolean(running);
        if (running === this._taskRunning)
            return;
        this._taskRunning = running;
        this._sync();
    }

    _sync() {
        if (this._destroyed)
            return;
        const state = this.getState();
        if (state.active)
            this._inhibit();
        else
            this._uninhibit();

        const prev = this._lastState;
        if (prev && prev.active === state.active &&
            prev.manual === state.manual && prev.autoTask === state.autoTask)
            return;
        this._lastState = state;
        if (this._onChange) {
            try {
                this._onChange(state);
            } catch (e) {
                logError(e, 'notchbar: CaffeineProvider onChange failed');
            }
        }
    }

    _inhibit() {
        if (this._destroyed || this._cookie !== null || this._inhibitPending)
            return;
        this._inhibitPending = true;
        // Pass null cancellable so an in-flight Inhibit still returns its cookie if
        // state turns off or destroy() runs before the reply arrives, allowing immediate
        // Uninhibit without leaking an active sleep inhibition.
        try {
            Gio.DBus.session.call(
                SESSION_NAME,
                SESSION_PATH,
                SESSION_IFACE,
                'Inhibit',
                new GLib.Variant('(susu)', [APP_ID, 0, REASON, INHIBIT_FLAGS]),
                new GLib.VariantType('(u)'),
                Gio.DBusCallFlags.NONE,
                -1,
                null,
                (bus, res) => {
                    this._inhibitPending = false;
                    let cookie;
                    try {
                        [cookie] = bus.call_finish(res).deep_unpack();
                    } catch (e) {
                        console.debug(`notchbar: SessionManager.Inhibit failed: ${e.message}`);
                        return;
                    }
                    if (this._destroyed || !this.getState().active) {
                        sendUninhibit(cookie);
                        return;
                    }
                    this._cookie = cookie;
                });
        } catch (e) {
            this._inhibitPending = false;
            console.debug(`notchbar: SessionManager.Inhibit failed: ${e.message}`);
        }
    }

    _uninhibit() {
        if (this._cookie === null)
            return;
        const cookie = this._cookie;
        this._cookie = null;
        sendUninhibit(cookie);
    }

    // keepSuspend: the screen is being locked; hand a suspend-only inhibitor to the next
    // provider instead of letting the machine sleep while the island is disabled.
    destroy({keepSuspend = false} = {}) {
        if (this._destroyed)
            return;
        if (keepSuspend && this.getState().active)
            carryOverLock(this._manual);
        this._destroyed = true;
        if (this._settings && this._settingId)
            this._settings.disconnect(this._settingId);
        this._settingId = 0;
        this._settings = null;
        this._onChange = null;
        this._uninhibit();
    }
}
