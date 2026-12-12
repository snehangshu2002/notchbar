// Checked against GNOME Shell 46 (`Gvc-1.0.gir` / `ui/status/volume.js`):
// Volume.getMixerControl() returns a Gvc.MixerControl singleton with get_sinks(),
// get_default_sink(), set_default_sink(), lookup_device_from_stream(), lookup_output_id(),
// change_output(), and signals default-sink-changed / stream-added / stream-removed / stream-changed.
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

const TRACKED_SIGNALS = [
    'default-sink-changed',
    'stream-added',
    'stream-removed',
    'stream-changed',
];
const DEFAULT_ICON = 'audio-speakers-symbolic';

// Watches GNOME's mixer control for audio output sinks, default sink changes, and mute state.
export class AudioOutputProvider {
    constructor(onChange = null) {
        this._onChange = typeof onChange === 'function' ? onChange : null;
        this._destroyed = false;
        this._signalIds = [];
        this._mixer = null;

        try {
            this._mixer = Volume.getMixerControl?.() ?? null;
        } catch (e) {
            console.warn(`notchbar: Volume.getMixerControl failed: ${e?.message}`);
            this._mixer = null;
        }

        if (this._mixer && typeof this._mixer.connect === 'function') {
            for (const signal of TRACKED_SIGNALS) {
                try {
                    const id = this._mixer.connect(signal, () => this._notify());
                    this._signalIds.push(id);
                } catch (e) {
                    console.debug(`notchbar: mixer signal ${signal} connect failed: ${e?.message}`);
                }
            }
        }

        this._notify();
    }

    _notify() {
        if (this._destroyed || !this._onChange)
            return;
        this._onChange(this.getSnapshot());
    }

    _getSinksRaw() {
        if (!this._mixer || typeof this._mixer.get_sinks !== 'function')
            return [];
        try {
            const raw = this._mixer.get_sinks();
            return Array.isArray(raw) ? raw : [];
        } catch {
            return [];
        }
    }

    _getDefaultSink() {
        if (!this._mixer || typeof this._mixer.get_default_sink !== 'function')
            return null;
        try {
            return this._mixer.get_default_sink() ?? null;
        } catch {
            return null;
        }
    }

    getSnapshot() {
        if (this._destroyed || !this._mixer)
            return {sinks: [], defaultSinkId: null, muted: false};

        const defaultSink = this._getDefaultSink();
        const defaultSinkId = defaultSink?.id ?? null;
        const sinks = [];

        for (const sink of this._getSinksRaw()) {
            if (!sink || sink.id === undefined || sink.id === null)
                continue;
            sinks.push({
                id: sink.id,
                name: sink.name || '',
                description: sink.description || sink.name || 'Output',
                iconName: sink.icon_name || DEFAULT_ICON,
                isDefault: defaultSink ? sink.id === defaultSink.id : false,
                isMuted: Boolean(sink.is_muted),
            });
        }

        return {
            sinks,
            defaultSinkId,
            muted: Boolean(defaultSink?.is_muted),
        };
    }

    setDefaultSink(id) {
        if (this._destroyed || !this._mixer || id === undefined || id === null)
            return false;

        const sink = this._getSinksRaw().find(s => s && s.id === id);
        if (!sink)
            return false;

        try {
            if (typeof this._mixer.change_output === 'function') {
                let uiDev = null;
                if (typeof this._mixer.lookup_device_from_stream === 'function')
                    uiDev = this._mixer.lookup_device_from_stream(sink);
                const devStreamId = uiDev ? (uiDev.stream_id ?? uiDev.get_stream_id?.()) : undefined;
                if (devStreamId !== id && typeof this._mixer.lookup_output_id === 'function') {
                    const candidate = this._mixer.lookup_output_id(id);
                    const candStreamId = candidate ? (candidate.stream_id ?? candidate.get_stream_id?.()) : undefined;
                    if (candStreamId === id)
                        uiDev = candidate;
                }
                if (uiDev && (uiDev.stream_id ?? uiDev.get_stream_id?.()) === id) {
                    this._mixer.change_output(uiDev);
                    return true;
                }
            }
        } catch {
            // Fall back to set_default_sink below if UI-device switching throws.
        }

        if (typeof this._mixer.set_default_sink !== 'function')
            return false;
        try {
            const ok = this._mixer.set_default_sink(sink);
            return ok === undefined ? true : Boolean(ok);
        } catch (e) {
            console.debug(`notchbar: setDefaultSink failed: ${e?.message}`);
            return false;
        }
    }

    toggleMute() {
        if (this._destroyed || !this._mixer)
            return false;

        const defaultSink = this._getDefaultSink();
        if (!defaultSink)
            return false;

        const nextMuted = !defaultSink.is_muted;
        try {
            if (typeof defaultSink.change_is_muted === 'function') {
                const ok = defaultSink.change_is_muted(nextMuted);
                return ok === undefined ? true : Boolean(ok);
            }
            if (typeof defaultSink.set_is_muted === 'function') {
                const ok = defaultSink.set_is_muted(nextMuted);
                return ok === undefined ? true : Boolean(ok);
            }
        } catch (e) {
            console.debug(`notchbar: toggleMute failed: ${e?.message}`);
        }
        return false;
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._mixer && typeof this._mixer.disconnect === 'function') {
            for (const id of this._signalIds) {
                try {
                    this._mixer.disconnect(id);
                } catch {
                    // Mixer control may already be finalized during shell teardown.
                }
            }
        }
        this._signalIds = [];
        this._mixer = null;
        this._onChange = null;
    }
}
