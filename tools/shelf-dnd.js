#!/usr/bin/env -S gjs -m
// Drop / Drag Mode helper for the Dynamic Island File Drop Shelf.
//
// GNOME Shell's ui/dnd.js only handles drags between Shell actors; a text/uri-list drag from
// Nautilus, a browser or an editor goes to Wayland clients only. This small GTK4 window is such
// a client: files dropped on it are sent to the extension over session D-Bus, and the shelf's
// files are shown as chips that can be dragged out into any app.
//
//   shelf-dnd.js                drop/drag window (closes with Esc or the × button)
//   shelf-dnd.js --notch-drop   invisible Wayland drop overlay over the expanded notch
//   shelf-dnd.js --drag-overlay invisible Wayland drag-out/drop overlay over Shelf rows
//   shelf-dnd.js --pick         native file chooser; chosen files go to the shelf, then exit
//   shelf-dnd.js --version      print the version and exit (used for syntax checks)
//
// It exits on its own when the extension goes away, so it can't outlive disable().

import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import System from 'system';

const VERSION = '5';
const APP_ID = 'io.github.snehangshu2002.DynamicIsland.ShelfHelper';
const BUS_NAME = 'io.github.snehangshu2002.DynamicIsland';
const OBJECT_PATH = '/io/github/snehangshu2002/DynamicIsland/Shelf';
const IFACE = `${BUS_NAME}.Shelf`;

const args = System.programArgs ?? ARGV;
if (args.includes('--version')) {
    print(`shelf-dnd ${VERSION}`);
    System.exit(0);
}
const PICK = args.includes('--pick');
const NOTCH_DROP = args.includes('--notch-drop');
const DRAG_OVERLAY = args.includes('--drag-overlay');
const NOTCH_ENTER_TIMEOUT_MS = 3000;
const NOTCH_LEAVE_GRACE_MS = 350;

const CSS = `
window.di-shelf-helper,
window.di-shelf-helper.background,
window.di-shelf-helper.csd,
window.di-shelf-helper.solid-csd,
window.di-shelf-helper:focus,
window.di-shelf-helper:focus-visible,
window.di-shelf-helper:backdrop {
    background-color: transparent;
    background-image: none;
    border: none;
    box-shadow: none;
    outline: none;
}
.di-overlay-hit {
    background-color: rgba(0, 0, 0, 0.004);
    border: none;
    box-shadow: none;
}
.di-drag-preview {
    background-color: #141416;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 14px;
    padding: 6px 12px;
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.55);
}
.di-helper-card {
    background-color: #000000;
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);
    border-radius: 22px;
    padding: 12px 14px;
    color: #fff;
}
.di-helper-card.di-notch-card {
    border-radius: 0 0 24px 24px;
    border-top-width: 0;
    padding: 14px 20px;
}
.di-helper-card.di-helper-over { background-color: #0b0b0d; border-color: rgba(255, 255, 255, 0.35); }
.di-helper-title { font-size: 13px; font-weight: 600; }
.di-helper-hint { font-size: 11px; color: rgba(255, 255, 255, 0.6); }
.di-helper-close { min-width: 22px; min-height: 22px; padding: 0; border-radius: 11px; background: rgba(255,255,255,0.08); color: #fff; }
.di-helper-chip {
    background-color: #141416;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 12px;
    padding: 4px 10px;
    font-size: 11px;
    color: #fff;
}
.di-helper-chip:hover { background-color: #202024; border-color: rgba(255, 255, 255, 0.24); }
.di-helper-chip-all { background-color: #1c2430; border-color: rgba(120, 180, 255, 0.35); }
.di-helper-chip-all:hover { background-color: #253042; border-color: rgba(120, 180, 255, 0.55); }
`;

function callShelf(method, params, cb = () => {}) {
    Gio.DBus.session.call(BUS_NAME, OBJECT_PATH, IFACE, method, params, null,
        Gio.DBusCallFlags.NO_AUTO_START, 5000, null, (conn, res) => {
            try {
                cb(conn.call_finish(res));
            } catch (e) {
                // Never print URIs; the method name is enough to debug with.
                printerr(`shelf-dnd: ${method} failed: ${e.message}`);
                cb(null);
            }
        });
}

function sendUris(uris, done = () => {}) {
    const clean = uris.filter(u => typeof u === 'string' && u.length > 0);
    if (!clean.length) {
        done();
        return;
    }
    callShelf('AddUris', new GLib.Variant('(as)', [clean]), () => done());
}

function fetchLayout(cb) {
    callShelf('GetOverlayLayout', null, reply => {
        if (!reply) {
            cb(null);
            return;
        }
        try {
            const json = reply.deepUnpack()[0];
            cb(JSON.parse(json));
        } catch (e) {
            printerr(`shelf-dnd: GetOverlayLayout parse failed: ${e.message}`);
            cb(null);
        }
    });
}

function setDragHover(hover) {
    callShelf('SetDragHover', new GLib.Variant('(b)', [Boolean(hover)]));
}

function setDragging(dragging) {
    callShelf('SetDragging', new GLib.Variant('(b)', [Boolean(dragging)]));
}

function giconForUris(uris) {
    if (uris.length > 1)
        return Gio.ThemedIcon.new('folder-documents-symbolic');
    const uri = uris[0] ?? '';
    if (uri.startsWith('http://') || uri.startsWith('https://'))
        return Gio.ThemedIcon.new('web-browser-symbolic');
    const [contentType] = Gio.content_type_guess(uri, null);
    return contentType
        ? Gio.content_type_get_icon(contentType)
        : Gio.ThemedIcon.new('text-x-generic');
}

function urisFromValue(value) {
    if (value instanceof Gdk.FileList)
        return value.get_files().map(f => f.get_uri());
    if (typeof value === 'string') {
        return value.split(/\r?\n/).map(s => s.trim())
            .filter(s => s && !s.startsWith('#'))
            .map(s => (s.startsWith('/') ? Gio.File.new_for_path(s).get_uri() : s));
    }
    return [];
}

function basename(uri) {
    return Gio.File.new_for_uri(uri).get_basename() || uri;
}

function fileListProvider(uris) {
    const providers = [];
    const files = uris
        .filter(u => u.startsWith('file://'))
        .map(u => Gio.File.new_for_uri(u));
    if (files.length > 0)
        providers.push(Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_array(files)));

    const uriListBytes = new GLib.Bytes(new TextEncoder().encode(`${uris.join('\r\n')}\r\n`));
    providers.push(Gdk.ContentProvider.new_for_bytes('text/uri-list', uriListBytes));
    providers.push(Gdk.ContentProvider.new_for_value(uris.join('\n')));
    return Gdk.ContentProvider.new_union(providers);
}

// Chromium-based apps (browsers, Electron chat apps) take only files from a drop, never raw
// image data, so a Recent image is also offered as a file in the user's runtime directory:
// a tmpfs in memory, private to the user, gone at logout. Never a disk directory; without
// XDG_RUNTIME_DIR there is no file. The extension deletes these once the image leaves Recent
// and when it is turned off (ShelfProvider.pruneDragFiles uses the same names).
const RUNTIME_DIR = GLib.getenv('XDG_RUNTIME_DIR');
const DRAG_DIR = RUNTIME_DIR ? GLib.build_filenamev([RUNTIME_DIR, 'notchbar-drag']) : null;
const IMAGE_EXT = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp'};

function writeDragFile(id, clip, done) {
    if (!DRAG_DIR || !/^[A-Za-z0-9_-]+$/.test(id)) {
        done(null);
        return;
    }
    try {
        GLib.mkdir_with_parents(DRAG_DIR, 0o700);
    } catch {
        done(null);
        return;
    }
    const file = Gio.File.new_for_path(GLib.build_filenamev(
        [DRAG_DIR, `clipboard-image-${id}.${IMAGE_EXT[clip.mime] ?? 'png'}`]));
    file.replace_contents_bytes_async(clip.bytes, null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null, (f, res) => {
            try {
                f.replace_contents_finish(res);
                done(f);
            } catch (e) {
                printerr(`shelf-dnd: drag file write failed: ${e.message}`);
                done(null);
            }
        });
}

// A Recent clipboard image: the file (for apps that only take files), the raw bytes in their
// own type, and a texture so apps that want another image format get one converted by GTK.
function imageProvider(clip) {
    const providers = [];
    if (clip.file) {
        providers.push(Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_array([clip.file])));
        providers.push(Gdk.ContentProvider.new_for_bytes('text/uri-list',
            new GLib.Bytes(new TextEncoder().encode(`${clip.file.get_uri()}\r\n`))));
    }
    providers.push(Gdk.ContentProvider.new_for_bytes(clip.mime || 'image/png', clip.bytes));
    if (clip.texture)
        providers.push(Gdk.ContentProvider.new_for_value(clip.texture));
    return Gdk.ContentProvider.new_union(providers);
}

const ShelfHelper = GObject.registerClass(
class ShelfHelper extends Gtk.Application {
    _init() {
        super._init({application_id: PICK ? `${APP_ID}.Pick` : APP_ID,
            flags: Gio.ApplicationFlags.NON_UNIQUE});
        this._uris = [];
        this._signalId = 0;
        this._layoutSignalId = 0;
        this._watchId = 0;
        this._enterTimerId = 0;
        this._leaveTimerId = 0;
        this._dropping = false;
        this._activeDrags = 0;
        this._pendingLayout = false;
        this._clips = new Map(); // Recent image id -> {mime, bytes, texture}, null while fetching
    }

    // Counts drags in flight so the overlay isn't rebuilt under one, and tells the Shell.
    _dragTracker(refresh) {
        let dragging = false;
        let ended = false;
        return {
            get dragging() {
                return dragging;
            },
            begin: () => {
                dragging = true;
                ended = false;
                this._activeDrags++;
                if (this._activeDrags === 1)
                    setDragging(true);
            },
            finish: () => {
                if (ended)
                    return;
                ended = true;
                dragging = false;
                if (this._activeDrags > 0)
                    this._activeDrags--;
                if (this._activeDrags === 0) {
                    setDragging(false);
                    if (this._pendingLayout)
                        refresh();
                }
            },
        };
    }

    _fetchClip(id) {
        if (this._clips.has(id))
            return;
        this._clips.set(id, null);
        callShelf('GetClipImage', new GLib.Variant('(s)', [id]), reply => {
            if (!this._clips.has(id))
                return;
            if (!reply) {
                this._clips.delete(id);
                return;
            }
            try {
                const [mime, data] = reply.deepUnpack();
                const bytes = data instanceof GLib.Bytes ? data : new GLib.Bytes(data);
                let texture = null;
                try {
                    texture = Gdk.Texture.new_from_bytes(bytes);
                } catch {
                    texture = null; // Still draggable as raw bytes.
                }
                const clip = {mime, bytes, texture, file: null};
                this._clips.set(id, clip);
                writeDragFile(id, clip, file => {
                    clip.file = file;
                });
            } catch (e) {
                printerr(`shelf-dnd: GetClipImage unpack failed: ${e.message}`);
                this._clips.delete(id);
            }
        });
    }

    // Hit box over a Recent image tile or the image preview: drag the image out, and pass
    // clicks (copy, right-click preview) back to the Shell: on Wayland a click on our window
    // comes to us, not to the Shell's non-reactive actors above it.
    _clipHitbox(row, refresh) {
        const id = row.clipId;
        this._fetchClip(id);
        const box = new Gtk.Box({
            width_request: Math.max(1, Math.round(row.width)),
            height_request: Math.max(1, Math.round(row.height)),
        });
        box.add_css_class('di-overlay-hit');
        const tracker = this._dragTracker(refresh);

        const source = new Gtk.DragSource({actions: Gdk.DragAction.COPY});
        source.connect('prepare', () => {
            const clip = this._clips.get(id);
            return clip ? imageProvider(clip) : null;
        });
        source.connect('drag-begin', (_src, drag) => {
            tracker.begin();
            const clip = this._clips.get(id);
            const preview = new Gtk.Box();
            preview.add_css_class('di-drag-preview');
            preview.append(clip?.texture
                ? new Gtk.Image({paintable: clip.texture, pixel_size: 96})
                : new Gtk.Image({icon_name: 'image-x-generic-symbolic', pixel_size: 16}));
            Gtk.DragIcon.get_for_drag(drag).set_child(preview);
        });
        source.connect('drag-cancel', () => {
            tracker.finish();
            return false;
        });
        source.connect('drag-end', () => tracker.finish());
        box.add_controller(source);

        const click = new Gtk.GestureClick({button: 0});
        click.connect('released', gesture => {
            if (tracker.dragging)
                return;
            callShelf('ActivateClip', new GLib.Variant('(su)', [id, gesture.get_current_button()]));
        });
        box.add_controller(click);
        return box;
    }

    vfunc_startup() {
        super.vfunc_startup();
        const provider = new Gtk.CssProvider();
        provider.load_from_string(CSS);
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

        // Quit if the extension (and so the shelf) disappears, e.g. on disable or lock.
        this._watchId = Gio.bus_watch_name(Gio.BusType.SESSION, BUS_NAME,
            Gio.BusNameWatcherFlags.NONE, null, () => this.quit());
    }

    vfunc_activate() {
        if (PICK)
            this._pick();
        else if (NOTCH_DROP)
            this._buildNotchWindow();
        else if (DRAG_OVERLAY)
            this._buildDragOverlay();
        else
            this._buildWindow();
    }

    vfunc_shutdown() {
        this._clearNotchTimers();
        if (this._activeDrags > 0) {
            this._activeDrags = 0;
            setDragging(false);
        }
        if (this._signalId)
            Gio.DBus.session.signal_unsubscribe(this._signalId);
        if (this._layoutSignalId)
            Gio.DBus.session.signal_unsubscribe(this._layoutSignalId);
        if (this._watchId)
            Gio.bus_unwatch_name(this._watchId);
        super.vfunc_shutdown();
    }

    _clearNotchTimers() {
        if (this._enterTimerId) {
            GLib.source_remove(this._enterTimerId);
            this._enterTimerId = 0;
        }
        if (this._leaveTimerId) {
            GLib.source_remove(this._leaveTimerId);
            this._leaveTimerId = 0;
        }
    }

    _pick() {
        this.hold();
        const dialog = new Gtk.FileDialog({title: 'Add files to the Shelf', modal: true});
        dialog.open_multiple(null, null, (d, res) => {
            let uris = [];
            try {
                const list = d.open_multiple_finish(res);
                for (let i = 0; i < list.get_n_items(); i++)
                    uris.push(list.get_item(i).get_uri());
            } catch {
                uris = []; // Dismissed.
            }
            sendUris(uris, () => this.release());
        });
    }

    _buildNotchWindow() {
        const win = new Gtk.ApplicationWindow({
            application: this,
            title: 'Shelf Drop',
            decorated: false,
            resizable: true,
            focusable: false,
            can_focus: false,
            default_width: 560,
            default_height: 290,
        });
        win.add_css_class('di-shelf-helper');

        const hit = new Gtk.Box({hexpand: true, vexpand: true});
        hit.add_css_class('di-overlay-hit');
        win.set_child(hit);

        const applySize = () => fetchLayout(layout => {
            if (layout && layout.width > 0 && layout.height > 0) {
                win.set_default_size(
                    Math.max(1, Math.round(layout.width)),
                    Math.max(1, Math.round(layout.height)));
            }
        });
        this._layoutSignalId = Gio.DBus.session.signal_subscribe(null, IFACE, 'LayoutChanged',
            OBJECT_PATH, null, Gio.DBusSignalFlags.NONE, applySize);
        applySize();

        const closeNow = () => {
            this._clearNotchTimers();
            win.close();
        };

        this._enterTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, NOTCH_ENTER_TIMEOUT_MS, () => {
            this._enterTimerId = 0;
            if (!this._dropping) {
                setDragHover(false);
                closeNow();
            }
            return GLib.SOURCE_REMOVE;
        });

        const drop = Gtk.DropTarget.new(GObject.TYPE_NONE, Gdk.DragAction.COPY);
        drop.set_gtypes([Gdk.FileList.$gtype, GObject.TYPE_STRING]);
        drop.connect('enter', () => {
            this._clearNotchTimers();
            setDragHover(true);
            return Gdk.DragAction.COPY;
        });
        drop.connect('leave', () => {
            setDragHover(false);
            if (this._dropping || this._leaveTimerId)
                return;
            this._leaveTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, NOTCH_LEAVE_GRACE_MS, () => {
                this._leaveTimerId = 0;
                if (!this._dropping)
                    closeNow();
                return GLib.SOURCE_REMOVE;
            });
        });
        drop.connect('drop', (_t, value) => {
            this._dropping = true;
            this._clearNotchTimers();
            const uris = urisFromValue(value);
            sendUris(uris, () => {
                setDragHover(false);
                closeNow();
            });
            return uris.length > 0;
        });
        win.add_controller(drop);

        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_c, keyval) => {
            if (keyval === Gdk.KEY_Escape) {
                setDragHover(false);
                closeNow();
                return true;
            }
            return false;
        });
        win.add_controller(keys);

        win.present();
    }

    _buildDragOverlay() {
        const win = new Gtk.ApplicationWindow({
            application: this,
            title: 'Shelf Drag Overlay',
            decorated: false,
            resizable: true,
            focusable: false,
            can_focus: false,
            default_width: 520,
            default_height: 180,
        });
        win.add_css_class('di-shelf-helper');

        const fixed = new Gtk.Fixed({hexpand: true, vexpand: true});
        fixed.add_css_class('di-overlay-hit');
        win.set_child(fixed);

        const drop = Gtk.DropTarget.new(GObject.TYPE_NONE, Gdk.DragAction.COPY);
        drop.set_gtypes([Gdk.FileList.$gtype, GObject.TYPE_STRING]);
        drop.connect('drop', (_t, value) => {
            const uris = urisFromValue(value);
            sendUris(uris);
            return uris.length > 0;
        });
        win.add_controller(drop);

        // This window sits under the Shelf's lists, so their scrolls land here: hand them back.
        const scroll = new Gtk.EventControllerScroll({
            flags: Gtk.EventControllerScrollFlags.BOTH_AXES,
        });
        scroll.connect('scroll', (controller, dx, dy) => {
            const pixels = controller.get_unit?.() === Gdk.ScrollUnit.SURFACE;
            callShelf('Scroll', new GLib.Variant('(ddb)', [dx, dy, pixels]));
            return true;
        });
        win.add_controller(scroll);

        const hitboxes = [];
        const clearHitboxes = () => {
            for (const box of hitboxes)
                fixed.remove(box);
            hitboxes.length = 0;
        };

        const refreshOverlay = () => {
            if (this._activeDrags > 0) {
                this._pendingLayout = true;
                return;
            }
            this._pendingLayout = false;
            fetchLayout(layout => {
                if (this._activeDrags > 0) {
                    this._pendingLayout = true;
                    return;
                }
                clearHitboxes();
                const clipIds = new Set((layout?.rows ?? []).map(r => r?.clipId).filter(Boolean));
                for (const id of [...this._clips.keys()]) {
                    if (!clipIds.has(id))
                        this._clips.delete(id);
                }
                if (!layout || !layout.visible)
                    return;
                if (layout.width > 0 && layout.height > 0) {
                    win.set_default_size(
                        Math.max(1, Math.round(layout.width)),
                        Math.max(1, Math.round(layout.height)));
                }
                for (const row of layout.rows ?? []) {
                    if (typeof row?.clipId === 'string' && row.width > 0 && row.height > 0) {
                        const box = this._clipHitbox(row, refreshOverlay);
                        fixed.put(box, Math.round(row.x ?? 0), Math.round(row.y ?? 0));
                        hitboxes.push(box);
                        continue;
                    }
                    const uris = Array.isArray(row?.uris) ? row.uris.filter(Boolean) : [];
                    if (!uris.length || !(row.width > 0) || !(row.height > 0))
                        continue;
                    const box = new Gtk.Box({
                        width_request: Math.max(1, Math.round(row.width)),
                        height_request: Math.max(1, Math.round(row.height)),
                    });
                    box.add_css_class('di-overlay-hit');

                    let dragging = false;
                    let ended = false;
                    const finishDrag = () => {
                        if (ended)
                            return;
                        ended = true;
                        dragging = false;
                        if (this._activeDrags > 0)
                            this._activeDrags--;
                        if (this._activeDrags === 0) {
                            setDragging(false);
                            if (this._pendingLayout)
                                refreshOverlay();
                        }
                    };

                    const source = new Gtk.DragSource({
                        actions: Gdk.DragAction.COPY | Gdk.DragAction.MOVE | Gdk.DragAction.LINK,
                    });
                    source.connect('prepare', () => fileListProvider(uris));
                    source.connect('drag-begin', (_src, drag) => {
                        dragging = true;
                        ended = false;
                        this._activeDrags++;
                        if (this._activeDrags === 1)
                            setDragging(true);
                        const preview = new Gtk.Box({spacing: 6});
                        preview.add_css_class('di-drag-preview');
                        preview.append(new Gtk.Image({gicon: giconForUris(uris), pixel_size: 16}));
                        const text = row.name || (uris.length > 1 ? `${uris.length} items` : basename(uris[0]));
                        preview.append(new Gtk.Label({
                            label: text,
                            ellipsize: Pango.EllipsizeMode.MIDDLE,
                            max_width_chars: 24,
                        }));
                        Gtk.DragIcon.get_for_drag(drag).set_child(preview);
                    });
                    source.connect('drag-cancel', () => {
                        finishDrag();
                        return false;
                    });
                    source.connect('drag-end', () => {
                        finishDrag();
                    });
                    box.add_controller(source);

                    const click = new Gtk.GestureClick();
                    click.connect('released', () => {
                        if (dragging || uris.length !== 1)
                            return;
                        try {
                            Gio.AppInfo.launch_default_for_uri(uris[0], null);
                        } catch (e) {
                            printerr(`shelf-dnd: launch failed: ${e.message}`);
                        }
                    });
                    box.add_controller(click);

                    fixed.put(box, Math.round(row.x ?? 0), Math.round(row.y ?? 0));
                    hitboxes.push(box);
                }
            });
        };

        this._signalId = Gio.DBus.session.signal_subscribe(null, IFACE, 'Changed', OBJECT_PATH,
            null, Gio.DBusSignalFlags.NONE, refreshOverlay);
        this._layoutSignalId = Gio.DBus.session.signal_subscribe(null, IFACE, 'LayoutChanged',
            OBJECT_PATH, null, Gio.DBusSignalFlags.NONE, refreshOverlay);
        refreshOverlay();
        win.present();
    }

    _buildWindow() {
        const win = new Gtk.ApplicationWindow({
            application: this,
            title: 'Shelf Drop',
            decorated: false,
            resizable: false,
            default_width: 420,
            default_height: 140,
        });
        win.add_css_class('di-shelf-helper');

        this._card = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8});
        this._card.add_css_class('di-helper-card');

        const head = new Gtk.Box({spacing: 8});
        const titles = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, hexpand: true});
        const title = new Gtk.Label({label: 'Drop files here', xalign: 0});
        title.add_css_class('di-helper-title');
        this._hint = new Gtk.Label({label: 'Drag chips out to share them', xalign: 0});
        this._hint.add_css_class('di-helper-hint');
        titles.append(title);
        titles.append(this._hint);
        const close = new Gtk.Button({label: '×', valign: Gtk.Align.START});
        close.add_css_class('di-helper-close');
        close.connect('clicked', () => win.close());
        head.append(titles);
        head.append(close);

        this._chips = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            max_children_per_line: 4,
            column_spacing: 6,
            row_spacing: 6,
        });
        const scroll = new Gtk.ScrolledWindow({
            child: this._chips,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            min_content_height: 34,
            max_content_height: 120,
            propagate_natural_height: true,
        });

        this._card.append(head);
        this._card.append(scroll);
        win.set_child(this._card);

        const drop = Gtk.DropTarget.new(GObject.TYPE_NONE, Gdk.DragAction.COPY);
        drop.set_gtypes([Gdk.FileList.$gtype, GObject.TYPE_STRING]);
        drop.connect('enter', () => {
            this._card.add_css_class('di-helper-over');
            return Gdk.DragAction.COPY;
        });
        drop.connect('leave', () => this._card.remove_css_class('di-helper-over'));
        drop.connect('drop', (_t, value) => {
            this._card.remove_css_class('di-helper-over');
            const uris = urisFromValue(value);
            sendUris(uris);
            return uris.length > 0;
        });
        win.add_controller(drop);

        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_c, keyval) => {
            if (keyval === Gdk.KEY_Escape) {
                win.close();
                return true;
            }
            return false;
        });
        win.add_controller(keys);

        this._signalId = Gio.DBus.session.signal_subscribe(null, IFACE, 'Changed', OBJECT_PATH,
            null, Gio.DBusSignalFlags.NONE, () => this._refresh());
        this._refresh();
        win.present();
    }

    _refresh() {
        callShelf('GetUris', null, reply => {
            this._uris = reply ? reply.deepUnpack()[0] : [];
            this._rebuildChips();
        });
    }

    _rebuildChips() {
        let child;
        while ((child = this._chips.get_first_child()))
            this._chips.remove(child);
        const items = this._uris.filter(
            u => u.startsWith('file://') || u.startsWith('http://') || u.startsWith('https://'));
        this._hint.label = items.length
            ? 'Drag chips out to share them'
            : 'Shelf is empty — drop files to hold them';
        if (items.length > 1)
            this._chips.append(this._chip(`All ${items.length} items`, items, true));
        for (const uri of items) {
            const label = uri.startsWith('file://')
                ? basename(uri)
                : uri.replace(/^https?:\/\//, '');
            this._chips.append(this._chip(label, [uri], false));
        }
    }

    _chip(text, uris, all) {
        const label = new Gtk.Label({label: text, ellipsize: Pango.EllipsizeMode.MIDDLE, max_width_chars: 18});
        label.add_css_class('di-helper-chip');
        if (all)
            label.add_css_class('di-helper-chip-all');
        const source = new Gtk.DragSource({
            actions: Gdk.DragAction.COPY | Gdk.DragAction.MOVE | Gdk.DragAction.LINK,
        });
        source.connect('prepare', () => fileListProvider(uris));
        source.connect('drag-begin', () => source.set_icon(Gtk.WidgetPaintable.new(label), 0, 0));
        label.add_controller(source);
        return label;
    }
});

const app = new ShelfHelper();
System.exit(app.run([System.programInvocationName]));
