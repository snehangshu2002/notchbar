import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {Priority} from '../core/activityQueue.js';
import {SysmonProvider} from './sysmon.js';
import {NotificationsProvider} from './notifications.js';

const ACTIVITY_ID = 'dashboard';
const INTERFACE_SCHEMA = 'org.gnome.desktop.interface';

// The idle island: clock, system monitor and notifications in one sticky, lowest-priority
// activity, so anything else (media, alerts, tasks, OTP) takes the island and hands it back.
// The dashboard view renders `data` and calls back through `actions`.
export class DashboardProvider {
    constructor(queue, {onNewNotification = null, canReplaceBanner = null} = {}) {
        this._queue = queue;
        this._clockId = 0;
        this._interface = new Gio.Settings({schema_id: INTERFACE_SCHEMA});
        this._formatId = this._interface.connect('changed::clock-format', () => this._tick());

        this._sysmon = new SysmonProvider({onUpdate: s => this._set('sysmon', s)});
        this._notifications = new NotificationsProvider({
            onUpdate: n => this._set('notifications', n),
            onNewNotification,
            canReplaceBanner,
        });
        this._data = {sysmon: null, notifications: {dnd: false, items: []}};
        this._tick();
    }

    get actions() {
        return {
            setDetail: on => this._sysmon?.setDetail(on),
            setProcSort: mode => this._sysmon?.setSort(mode),
            killProcess: pid => this._sysmon?.killProcess(pid),
            activate: id => this._notifications?.activate(id),
            invokeAction: (id, index) => this._notifications?.invokeAction(id, index),
            dismiss: id => this._notifications?.dismiss(id),
            clearAll: () => this._notifications?.clearAll(),
            setDnd: on => this._notifications?.setDnd(on),
        };
    }

    _set(key, value) {
        this._data[key] = value;
        this._push();
    }

    // Re-arms itself for the start of the next minute, so the clock flips on time without
    // waking up every second.
    _tick() {
        if (this._clockId)
            GLib.source_remove(this._clockId);
        const now = GLib.DateTime.new_now_local();
        const twelveHour = this._interface.get_string('clock-format') === '12h';
        this._data.now = now;
        this._data.time = now.format(twelveHour ? '%l:%M %p' : '%H:%M').trim();
        this._data.date = now.format('%A, %-d %B');
        this._data.shortDate = now.format('%a %-d %b');
        this._data.weekStart = Shell.util_get_week_start();
        const msToNextMinute = (60 - now.get_second()) * 1000 - Math.floor(now.get_microsecond() / 1000) + 50;
        this._clockId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, msToNextMinute, () => {
            this._clockId = 0;
            this._tick();
            return GLib.SOURCE_REMOVE;
        });
        this._push();
    }

    _push() {
        if (!this._queue)
            return;
        this._queue.push({
            id: ACTIVITY_ID,
            source: 'dashboard',
            priority: Priority.IDLE,
            view: 'dashboard',
            data: {...this._data},
            timeoutMs: 0,
            sticky: true,
        });
    }

    destroy() {
        if (this._clockId)
            GLib.source_remove(this._clockId);
        this._clockId = 0;
        this._interface?.disconnect(this._formatId);
        this._interface = null;
        this._sysmon?.destroy();
        this._sysmon = null;
        this._notifications?.destroy();
        this._notifications = null;
        this._queue?.remove(ACTIVITY_ID);
        this._queue = null;
    }
}
