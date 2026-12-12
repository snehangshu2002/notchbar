import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isCancelled} from '../core/signals.js';

const UPOWER_IFACE = 'org.freedesktop.UPower.PowerProfiles';
const UPOWER_PATH = '/org/freedesktop/UPower/PowerProfiles';
const HADESS_IFACE = 'net.hadess.PowerProfiles';
const HADESS_PATH = '/net/hadess/PowerProfiles';

// Watches power-profiles-daemon on the system bus (preferring the UPower name and
// falling back to net.hadess for older releases) and exposes `{available, activeProfile,
// profiles}`. Hides silently when unavailable or on D-Bus errors.
export class PowerProfileProvider {
    constructor(onChange = null) {
        this._onChange = onChange;
        this._cancellable = new Gio.Cancellable();
        this._destroyed = false;
        this._proxy = null;
        this._iface = null;
        this._path = null;
        this._propId = 0;
        this._ownerId = 0;

        this._init();
    }

    _makeProxy(busName, path, iface) {
        return new Promise(resolve => {
            try {
                Gio.DBusProxy.new_for_bus(
                    Gio.BusType.SYSTEM,
                    Gio.DBusProxyFlags.NONE,
                    null,
                    busName,
                    path,
                    iface,
                    this._cancellable,
                    (_obj, res) => {
                        try {
                            resolve(Gio.DBusProxy.new_for_bus_finish(res));
                        } catch (e) {
                            if (!isCancelled(e))
                                console.debug(`notchbar: PowerProfiles proxy (${busName}) failed: ${e.message}`);
                            resolve(null);
                        }
                    });
            } catch (e) {
                if (!isCancelled(e))
                    console.debug(`notchbar: PowerProfiles proxy (${busName}) failed: ${e.message}`);
                resolve(null);
            }
        });
    }

    async _init() {
        let proxy = await this._makeProxy(UPOWER_IFACE, UPOWER_PATH, UPOWER_IFACE);
        let iface = UPOWER_IFACE;
        let path = UPOWER_PATH;
        if (this._destroyed || this._cancellable.is_cancelled())
            return;

        if (!proxy?.g_name_owner) {
            const fallback = await this._makeProxy(HADESS_IFACE, HADESS_PATH, HADESS_IFACE);
            if (this._destroyed || this._cancellable.is_cancelled())
                return;
            if (fallback?.g_name_owner || !proxy) {
                proxy = fallback;
                iface = HADESS_IFACE;
                path = HADESS_PATH;
            }
        }

        if (!proxy) {
            this._emit();
            return;
        }

        this._proxy = proxy;
        this._iface = iface;
        this._path = path;
        this._propId = proxy.connect('g-properties-changed', (_p, changed, invalidated) => {
            const keys = [...Object.keys(changed.deep_unpack()), ...invalidated];
            if (keys.includes('ActiveProfile') || keys.includes('Profiles'))
                this._emit();
        });
        this._ownerId = proxy.connect('notify::g-name-owner', () => this._emit());
        this._emit();
    }

    getState() {
        if (!this._proxy?.g_name_owner)
            return {available: false, activeProfile: null, profiles: []};

        const activeVar = this._proxy.get_cached_property('ActiveProfile');
        const profilesVar = this._proxy.get_cached_property('Profiles');
        const activeProfile = activeVar ? activeVar.unpack() : null;
        const raw = profilesVar ? profilesVar.recursiveUnpack() : [];
        const profiles = Array.isArray(raw)
            ? raw.map(entry => entry?.Profile).filter(p => typeof p === 'string')
            : [];

        return {
            available: Boolean(this._proxy.g_name_owner),
            activeProfile: typeof activeProfile === 'string' ? activeProfile : null,
            profiles,
        };
    }

    setProfile(profile) {
        if (this._destroyed || !this._proxy?.g_name_owner || typeof profile !== 'string')
            return;
        try {
            this._proxy.get_connection().call(
                this._iface,
                this._path,
                'org.freedesktop.DBus.Properties',
                'Set',
                new GLib.Variant('(ssv)', [
                    this._iface,
                    'ActiveProfile',
                    new GLib.Variant('s', profile),
                ]),
                null,
                Gio.DBusCallFlags.NONE,
                -1,
                this._cancellable,
                (conn, res) => {
                    try {
                        conn.call_finish(res);
                    } catch (e) {
                        if (!isCancelled(e))
                            console.debug(`notchbar: setProfile(${profile}) failed: ${e.message}`);
                    }
                });
        } catch (e) {
            if (!isCancelled(e))
                console.debug(`notchbar: setProfile(${profile}) failed: ${e.message}`);
        }
    }

    _emit() {
        if (this._destroyed || !this._onChange)
            return;
        try {
            this._onChange(this.getState());
        } catch (e) {
            logError(e, 'notchbar: PowerProfileProvider onChange failed');
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._cancellable.cancel();
        if (this._proxy) {
            if (this._propId)
                this._proxy.disconnect(this._propId);
            if (this._ownerId)
                this._proxy.disconnect(this._ownerId);
        }
        this._propId = 0;
        this._ownerId = 0;
        this._proxy = null;
        this._iface = null;
        this._path = null;
        this._onChange = null;
    }
}
