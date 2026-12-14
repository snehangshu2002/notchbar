import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {BUS_NAME} from './tasks.js';
import {normalizeUri} from '../core/uris.js';

const SHELF_OBJECT_PATH = '/io/github/snehangshu2002/DynamicIsland/Shelf';
const IFACE_NAME = `${BUS_NAME}.Shelf`;
// The helper's GApplication id; extension.js matches the helper window on it.
export const HELPER_APP_ID = 'io.github.snehangshu2002.DynamicIsland.ShelfHelper';

const IFACE_XML = `<node>
  <interface name="${IFACE_NAME}">
    <method name="AddUris">
      <arg type="as" name="uris" direction="in"/>
      <arg type="u" name="added" direction="out"/>
    </method>
    <method name="GetUris">
      <arg type="as" name="uris" direction="out"/>
    </method>
    <method name="GetOverlayLayout">
      <arg type="s" name="layout" direction="out"/>
    </method>
    <method name="SetDragHover">
      <arg type="b" name="hover" direction="in"/>
    </method>
    <method name="SetDragging">
      <arg type="b" name="dragging" direction="in"/>
    </method>
    <method name="GetClipImage">
      <arg type="s" name="id" direction="in"/>
      <arg type="s" name="mime" direction="out"/>
      <arg type="ay" name="data" direction="out"/>
    </method>
    <method name="ActivateClip">
      <arg type="s" name="id" direction="in"/>
      <arg type="u" name="button" direction="in"/>
    </method>
    <method name="Scroll">
      <arg type="d" name="dx" direction="in"/>
      <arg type="d" name="dy" direction="in"/>
      <arg type="b" name="pixels" direction="in"/>
    </method>
    <signal name="Changed"/>
    <signal name="LayoutChanged"/>
  </interface>
</node>`;

// Any session client can call AddUris, so bound what one call can make us do. Only schemes
// a user would actually drop on a shelf; anything else (javascript:, data:, ...) is refused.
const MAX_URIS_PER_CALL = 64;
// Where the helper (tools/shelf-dnd.js) keeps Recent images it offers as files in a drag:
// the user's runtime directory, a tmpfs in memory. Same names as the helper writes.
const DRAG_FILE_RE = /^clipboard-image-([A-Za-z0-9_-]+)\.[a-z]+$/;

function dragDir() {
    const runtime = GLib.getenv('XDG_RUNTIME_DIR');
    return runtime ? GLib.build_filenamev([runtime, 'notchbar-drag']) : null;
}
const ALLOWED_SCHEMES = ['file', 'http', 'https'];

function acceptableUri(raw) {
    const uri = normalizeUri(raw);
    if (!uri)
        return null;
    const scheme = GLib.uri_parse_scheme(uri)?.toLowerCase();
    return ALLOWED_SCHEMES.includes(scheme) ? uri : null;
}

// Session D-Bus service for the File Drop Shelf, plus the lifecycle of the GTK4 helper
// (tools/shelf-dnd.js) that does real Wayland drag-and-drop: GNOME Shell's ui/dnd.js only
// sees Shell actors, never a text/uri-list drag from Nautilus or a browser.
// The item list lives in the view and is reached through `store` callbacks.
//
// The bus name itself is owned by TasksProvider; we only export an object on the same
// connection, so it is reachable as BUS_NAME or org.gnome.Shell alike.
export class ShelfProvider {
    // store: {addUris(uris) -> number added, getUris() -> string[], onUrisAdded(added, uris),
    //         getOverlayLayout() -> object, onDragHover(hover), onDraggingChanged(dragging),
    //         getClipImage(id) -> {mime, bytes: GLib.Bytes} | null, activateClip(id, button),
    //         scroll(dx, dy, pixels)}
    // onHelperChanged(running): called when the helper starts or exits.
    constructor(extensionPath, store, onHelperChanged) {
        this._toolPath = GLib.build_filenamev([extensionPath, 'tools', 'shelf-dnd.js']);
        this._store = store;
        this._onHelperChanged = onHelperChanged;
        this._helper = null;
        this._helperMode = null;
        this._dragging = false;
        this._pendingClose = false;
        this._helperCancellable = null;
        this._pickers = new Set();

        this._dbusImpl = Gio.DBusExportedObject.wrapJSObject(IFACE_XML, this);
        this._dbusImpl.export(Gio.DBus.session, SHELF_OBJECT_PATH);
    }

    // D-Bus methods (names must match the XML).
    AddUris(uris) {
        if (!Array.isArray(uris))
            return 0;
        const clean = uris.slice(0, MAX_URIS_PER_CALL).map(acceptableUri).filter(Boolean);
        if (!clean.length)
            return 0;
        const added = this._store.addUris(clean);
        if (added > 0)
            this._store.onUrisAdded(added, clean);
        return added;
    }

    GetUris() {
        return this._store.getUris();
    }

    GetOverlayLayout() {
        return JSON.stringify(this._store.getOverlayLayout());
    }

    SetDragHover(hover) {
        this._store.onDragHover(Boolean(hover));
    }

    // The helper's window sits under the Shelf and gets the scrolls meant for it. Only moves
    // the list or the tab, so any caller may; the deltas are bounded all the same.
    Scroll(dx, dy, pixels) {
        const clamp = v => (Number.isFinite(v) ? Math.max(-500, Math.min(500, v)) : 0);
        this._store.scroll?.(clamp(dx), clamp(dy), Boolean(pixels));
    }

    SetDragging(dragging) {
        const next = Boolean(dragging);
        if (this._dragging === next)
            return;
        this._dragging = next;
        this._store.onDraggingChanged(next);
        if (!next && this._pendingClose) {
            this._pendingClose = false;
            this.closeDropHelper();
        }
    }

    // Clipboard history is private: only our own helper process (matched by pid) may read a
    // Recent image or act on a Recent item, never any other client on the session bus.
    _fromHelper(invocation, cb) {
        const deny = () => invocation.return_dbus_error('org.freedesktop.DBus.Error.AccessDenied',
            'Only the Shelf helper may ask');
        const sender = invocation.get_sender();
        if (!sender || this.helperPid <= 0) {
            deny();
            return;
        }
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'GetConnectionUnixProcessID', new GLib.Variant('(s)', [sender]), new GLib.VariantType('(u)'),
            Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                let pid = 0;
                try {
                    [pid] = conn.call_finish(res).deepUnpack();
                } catch {
                    pid = 0;
                }
                if (!this._dbusImpl || pid <= 0 || pid !== this.helperPid)
                    deny();
                else
                    cb();
            });
    }

    GetClipImageAsync([id], invocation) {
        this._fromHelper(invocation, () => {
            const img = this._store.getClipImage?.(String(id));
            if (!img?.bytes) {
                invocation.return_dbus_error('org.freedesktop.DBus.Error.InvalidArgs', 'No such image');
                return;
            }
            const bytes = img.bytes instanceof GLib.Bytes ? img.bytes : new GLib.Bytes(img.bytes);
            invocation.return_value(GLib.Variant.new_tuple([
                GLib.Variant.new_string(img.mime || 'image/png'),
                GLib.Variant.new_from_bytes(new GLib.VariantType('ay'), bytes, true),
            ]));
        });
    }

    // Clicks on Recent tiles and the preview: the helper's window sits under them, and on
    // Wayland Mutter hands clicks on a window to that window, mostly bypassing the Shell.
    ActivateClipAsync([id, button], invocation) {
        this._fromHelper(invocation, () => {
            this._store.activateClip?.(String(id), Number(button));
            invocation.return_value(null);
        });
    }

    // Deletes the helper's drag files for images no longer in Recent (all of them when keepIds
    // is empty). A file dropped into an app may be read later (an upload), so they stay
    // until the image itself is forgotten.
    pruneDragFiles(keepIds = []) {
        const path = dragDir();
        if (!path)
            return;
        const keep = new Set(keepIds);
        const dir = Gio.File.new_for_path(path);
        dir.enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_LOW, null, (d, res) => {
                let en;
                try {
                    en = d.enumerate_children_finish(res);
                } catch {
                    return; // No directory: nothing was ever dragged.
                }
                en.next_files_async(64, GLib.PRIORITY_LOW, null, (e, r) => {
                    let infos = [];
                    try {
                        infos = e.next_files_finish(r);
                    } catch {
                        infos = [];
                    }
                    for (const info of infos) {
                        const m = DRAG_FILE_RE.exec(info.get_name());
                        if (m && !keep.has(m[1])) {
                            dir.get_child(info.get_name()).delete_async(GLib.PRIORITY_LOW, null, (f, rr) => {
                                try {
                                    f.delete_finish(rr);
                                } catch {
                                    // Already gone.
                                }
                            });
                        }
                    }
                    e.close_async(GLib.PRIORITY_LOW, null, null);
                });
            });
    }

    // The view calls this (through extension.js) whenever its list changes, so the helper's
    // drag-out chips stay current without polling.
    notifyChanged() {
        this._dbusImpl?.emit_signal('Changed', null);
    }

    notifyLayoutChanged() {
        this._dbusImpl?.emit_signal('LayoutChanged', null);
    }

    get helperRunning() {
        return Boolean(this._helper);
    }

    get helperMode() {
        return this._helperMode;
    }

    get dragging() {
        return this._dragging;
    }

    get helperPid() {
        const id = this._helper?.get_identifier();
        return id ? Number(id) : 0;
    }

    isDropHelperOpen() {
        return Boolean(this._helper);
    }

    openDropHelper({mode = 'drop'} = {}) {
        if (!this._dbusImpl)
            return false;
        if (this._helper) {
            if (this._helperMode === mode)
                return true;
            this.stopHelper();
        }
        const extraArgs = mode === 'notch' ? ['--notch-drop'] : ['--drag-overlay'];
        const proc = this._spawn(extraArgs);
        if (!proc)
            return false;
        this._helper = proc;
        this._helperMode = mode;
        this._helperCancellable = new Gio.Cancellable();
        proc.wait_async(this._helperCancellable, (p, res) => {
            try {
                p.wait_finish(res);
            } catch {
                // Cancelled on disable; nothing to report.
                return;
            }
            if (this._helper !== p)
                return;
            const wasDragging = this._dragging;
            this._helper = null;
            this._helperMode = null;
            this._dragging = false;
            this._pendingClose = false;
            this._helperCancellable = null;
            if (wasDragging)
                this._store.onDraggingChanged(false);
            this._onHelperChanged?.(false);
        });
        this._onHelperChanged?.(true);
        return true;
    }

    closeDropHelper() {
        this.stopHelper();
    }

    stopHelper({force = false} = {}) {
        const proc = this._helper;
        if (!proc)
            return;
        if (!force && this._dragging) {
            this._pendingClose = true;
            return;
        }
        this._helper = null;
        this._helperMode = null;
        this._dragging = false;
        this._pendingClose = false;
        this._helperCancellable?.cancel();
        this._helperCancellable = null;
        proc.force_exit();
        this._onHelperChanged?.(false);
    }

    // One-shot native file chooser; the helper sends the chosen files back over AddUris.
    pickFiles() {
        if (!this._dbusImpl || this._pickers.size > 0)
            return;
        const proc = this._spawn(['--pick']);
        if (!proc)
            return;
        this._pickers.add(proc);
        proc.wait_async(null, () => this._pickers.delete(proc));
    }

    _spawn(extraArgs) {
        // Run through gjs rather than the file's exec bit: packed zips may drop it.
        const gjs = GLib.find_program_in_path('gjs');
        if (!gjs) {
            console.warn('notchbar: gjs not found; shelf drop mode unavailable');
            return null;
        }
        try {
            return Gio.Subprocess.new([gjs, '-m', this._toolPath, ...extraArgs], Gio.SubprocessFlags.NONE);
        } catch (e) {
            console.warn(`notchbar: could not start shelf helper: ${e.message}`);
            return null;
        }
    }

    destroy() {
        this.pruneDragFiles();
        this._onHelperChanged = null;
        this.stopHelper({force: true});
        for (const p of this._pickers)
            p.force_exit();
        this._pickers.clear();
        this._dbusImpl?.unexport();
        this._dbusImpl = null;
    }
}
