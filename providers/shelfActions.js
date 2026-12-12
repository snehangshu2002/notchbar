import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {pushAlert} from '../core/alerts.js';
import {isFileUri, splitUriLines} from '../core/uris.js';
import {IMAGE_TYPES, MAX_IMAGE_BYTES, savePastedImage} from './pastedImages.js';
import {isCancelled} from '../core/signals.js';

// Checked against GSConnect v58 (service/plugins/share.js, nautilus-gsconnect.py) and GNOME
// Shell 46: devices live under the service's ObjectManager, each device path also exports
// org.gtk.Actions, and its 'shareFile' action takes (sb) = (uri or path, open-when-done).
const GSC_NAME = 'org.gnome.Shell.Extensions.GSConnect';
const GSC_PATH = '/org/gnome/Shell/Extensions/GSConnect';
const GSC_DEVICE_IFACE = 'org.gnome.Shell.Extensions.GSConnect.Device';

const URI_LIST = 'text/uri-list';
// What Nautilus puts on the clipboard for Copy/Cut: "copy\nfile:///...".
const GNOME_COPIED = 'x-special/gnome-copied-files';
const SOURCE = 'shelf';
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|bmp|tiff?)$/i;
// Folders are added recursively; two items with the same name get "name (1)" so neither is
// lost. Exits 1 (and leaves no file) when there was nothing to add.
const PYTHON_ZIP_SCRIPT =
    'import os,sys,zipfile\n' +
    'out=sys.argv[1];used=set();n=0\n' +
    'def uniq(name):\n' +
    ' b,e=os.path.splitext(name);c=name;i=1\n' +
    ' while c in used:\n' +
    '  c="%s (%d)%s"%(b,i,e);i+=1\n' +
    ' used.add(c);return c\n' +
    'with zipfile.ZipFile(out,"x",zipfile.ZIP_DEFLATED) as z:\n' +
    ' for p in sys.argv[2:]:\n' +
    '  p=os.path.abspath(p);top=uniq(os.path.basename(p) or "item")\n' +
    '  if os.path.isdir(p):\n' +
    '   for r,ds,fs in os.walk(p):\n' +
    '    for f in fs:\n' +
    '     fp=os.path.join(r,f)\n' +
    '     if os.path.isfile(fp):\n' +
    '      z.write(fp,os.path.join(top,os.path.relpath(fp,p)));n+=1\n' +
    '  elif os.path.isfile(p):\n' +
    '   z.write(p,top);n+=1\n' +
    'if not n:\n' +
    ' os.remove(out);sys.exit(1)\n';

function localPath(uri) {
    if (!isFileUri(uri))
        return null;
    try {
        return Gio.File.new_for_uri(uri).get_path() || null;
    } catch {
        return null;
    }
}

function ensureDirAsync(path, cancellable) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).make_directory_async(GLib.PRIORITY_DEFAULT, cancellable, (dir, res) => {
            try {
                dir.make_directory_finish(res);
                resolve();
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                    resolve();
                else
                    reject(e);
            }
        });
    });
}

function pathExistsAsync(path, cancellable) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).query_info_async(
            'standard::type', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable,
            (file, res) => {
                try {
                    file.query_info_finish(res);
                    resolve(true);
                } catch (e) {
                    if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                        resolve(false);
                    else
                        reject(e);
                }
            });
    });
}

async function pickWebpDest(srcPath, cancellable, reserved) {
    const dir = GLib.path_get_dirname(srcPath);
    const stem = GLib.path_get_basename(srcPath).replace(/\.[^.]+$/, '');
    for (let i = 0; i < 10000; i++) {
        const candidate = GLib.build_filenamev([dir, i === 0 ? `${stem}.webp` : `${stem}-${i}.webp`]);
        if (reserved.has(candidate))
            continue;
        if (!await pathExistsAsync(candidate, cancellable)) {
            reserved.add(candidate);
            return candidate;
        }
    }
    return null;
}

function runCheckAsync(argv, flags, cancellable, cwd = null) {
    return new Promise((resolve, reject) => {
        let proc;
        try {
            const launcher = new Gio.SubprocessLauncher({flags});
            if (cwd)
                launcher.set_cwd(cwd);
            proc = launcher.spawnv(argv);
        } catch (e) {
            reject(e);
            return;
        }
        proc.wait_check_async(cancellable, (p, res) => {
            try {
                resolve(p.wait_check_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function runCommunicateUtf8Async(argv, flags, cancellable) {
    return new Promise((resolve, reject) => {
        let proc;
        try {
            proc = Gio.Subprocess.new(argv, flags);
        } catch (e) {
            reject(e);
            return;
        }
        proc.communicate_utf8_async(null, cancellable, (p, res) => {
            try {
                const [, stdout] = p.communicate_utf8_finish(res);
                resolve({successful: p.get_successful(), stdout: stdout ?? ''});
            } catch (e) {
                reject(e);
            }
        });
    });
}

function dbusCall(name, path, iface, method, params, replyType, cancellable, cb) {
    Gio.DBus.session.call(name, path, iface, method, params, replyType,
        Gio.DBusCallFlags.NO_AUTO_START, 10000, cancellable, (conn, res) => {
            try {
                cb(conn.call_finish(res), null);
            } catch (e) {
                cb(null, e);
            }
        });
}

// Shelf quick actions: clipboard in/out and Send to Phone. Results are shown through
// core/alerts.js. Clipboard goes through St.Clipboard (Mutter's own selection), so no
// wl-copy/wl-paste child is ever spawned or left holding the selection after disable.
export class ShelfActions {
    constructor(queue) {
        this._queue = queue;
        this._cancellable = new Gio.Cancellable();
        this._zipReserved = new Set();
        this._gsconnect = false;
        // Watching (not polling) keeps the Send to Phone button in step with the service.
        this._onGsconnectChanged = null;
        this._watchId = Gio.bus_watch_name(Gio.BusType.SESSION, GSC_NAME, Gio.BusNameWatcherFlags.NONE,
            () => this._setGsconnect(true), () => this._setGsconnect(false));
        this._zipBin = GLib.find_program_in_path('python3')
            ? 'python3'
            : (GLib.find_program_in_path('zip') ? 'zip' : null);
        this._ocrBin = GLib.find_program_in_path('tesseract') ? 'tesseract' : null;
        this._webpBin = GLib.find_program_in_path('magick')
            ? 'magick'
            : (GLib.find_program_in_path('convert') ? 'convert' : null);
    }

    get availableTools() {
        return {
            zip: Boolean(this._zipBin),
            ocr: Boolean(this._ocrBin),
            webp: Boolean(this._webpBin),
        };
    }

    set onGsconnectChanged(fn) {
        this._onGsconnectChanged = fn;
        fn(this._gsconnect);
    }

    get canSendToPhone() {
        return this._gsconnect;
    }

    _setGsconnect(on) {
        this._gsconnect = on;
        this._onGsconnectChanged?.(on);
    }

    // Reads files from the clipboard: text/uri-list, then Nautilus' copied-files, then image
    // data (a copied screenshot, saved to a file first), then plain text holding paths or
    // URIs. cb(uris) is called once, possibly with [].
    paste(cb) {
        const clipboard = St.Clipboard.get_default();
        const types = clipboard.get_mimetypes(St.ClipboardType.CLIPBOARD) ?? [];
        const done = uris => {
            if (this._cancellable && !this._cancellable.is_cancelled())
                cb(uris);
        };
        const readAs = (mime, strip) => clipboard.get_content(St.ClipboardType.CLIPBOARD, mime, (_c, bytes) => {
            const data = bytes?.get_data();
            let text = data ? new TextDecoder().decode(data) : '';
            if (strip)
                text = text.replace(/^(copy|cut)\s*\n/, '');
            done(splitUriLines(text));
        });

        if (types.includes(URI_LIST))
            readAs(URI_LIST, false);
        else if (types.includes(GNOME_COPIED))
            readAs(GNOME_COPIED, true);
        else if (IMAGE_TYPES.some(t => types.includes(t)))
            this._pasteImage(clipboard, IMAGE_TYPES.find(t => types.includes(t)), done);
        else
            clipboard.get_text(St.ClipboardType.CLIPBOARD, (_c, text) => done(splitUriLines(text ?? '')));
    }

    _pasteImage(clipboard, mime, done) {
        clipboard.get_content(St.ClipboardType.CLIPBOARD, mime, (_c, bytes) => {
            const size = bytes?.get_size() ?? 0;
            if (this._cancellable?.is_cancelled())
                return;
            // Too large gets its own alert; done([]) would add a misleading "no files" one.
            if (size > MAX_IMAGE_BYTES) {
                this._alert('image-x-generic-symbolic', 'Image too large', 'Over 32 MB', 'warn');
                return;
            }
            if (size === 0) {
                done([]);
                return;
            }
            // The clipboard owns these bytes only for this callback; the write is async.
            const copy = new GLib.Bytes(bytes.toArray());
            savePastedImage(copy, mime, this._cancellable, uri => done(uri ? [uri] : []));
        });
    }

    // A clipboard-history image pinned to the Shelf: written to the pasted-image cache so it
    // becomes a file like any other. cb(uri) or cb(null).
    saveImage(bytes, mime, cb) {
        if (!bytes || bytes.get_size() > MAX_IMAGE_BYTES) {
            cb(null);
            return;
        }
        savePastedImage(bytes, mime, this._cancellable, cb);
    }

    // File items go out as text/uri-list so a file manager pastes the files themselves; a
    // shelf holding only web links goes out as plain text, which is what a browser wants.
    copy(uris) {
        if (!uris?.length)
            return;
        const clipboard = St.Clipboard.get_default();
        if (uris.some(isFileUri)) {
            const body = `${uris.join('\r\n')}\r\n`;
            clipboard.set_content(St.ClipboardType.CLIPBOARD, URI_LIST, new GLib.Bytes(new TextEncoder().encode(body)));
        } else {
            clipboard.set_text(St.ClipboardType.CLIPBOARD, uris.join('\n'));
        }
        pushAlert(this._queue, SOURCE, {
            icon: 'edit-copy-symbolic',
            title: uris.length === 1 ? 'Copied' : `Copied ${uris.length} items`,
            tone: 'good',
        });
    }

    // Sends regular files to the first connected, paired phone. A successful reply means
    // GSConnect accepted the request; the transfer itself is GSConnect's to report.
    sendToPhone(uris) {
        const files = (uris ?? []).filter(isFileUri);
        if (!files.length) {
            this._alert('phone-symbolic', 'Nothing to send', 'Only local files can go to a phone', 'warn');
            return;
        }
        dbusCall(GSC_NAME, GSC_PATH, 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects', null,
            new GLib.VariantType('(a{oa{sa{sv}}})'), this._cancellable, (reply, err) => {
                if (isCancelled(err))
                    return;
                if (err) {
                    this._alert('phone-disconnected-symbolic', 'GSConnect not running', '', 'warn');
                    return;
                }
                const device = this._pickDevice(reply);
                if (!device) {
                    this._alert('phone-disconnected-symbolic', 'No phone connected', 'Pair one in GSConnect', 'warn');
                    return;
                }
                this._shareFiles(device, files);
            });
    }

    _pickDevice(reply) {
        const objects = reply.recursiveUnpack()[0];
        for (const [path, ifaces] of Object.entries(objects)) {
            const props = ifaces[GSC_DEVICE_IFACE];
            if (props?.Connected && props?.Paired)
                return {path, name: props.Name || 'phone'};
        }
        return null;
    }

    _shareFiles(device, files) {
        let pending = files.length;
        let failed = 0;
        for (const uri of files) {
            // Activate on the device's org.gtk.Actions directly: a fresh DBusActionGroup
            // reports every action disabled until it has fetched the list.
            const params = new GLib.Variant('(sava{sv})', [
                'shareFile', [new GLib.Variant('(sb)', [uri, false])], {},
            ]);
            dbusCall(GSC_NAME, device.path, 'org.gtk.Actions', 'Activate', params, null, this._cancellable,
                (_r, err) => {
                    if (isCancelled(err))
                        return;
                    if (err)
                        failed++;
                    if (--pending > 0)
                        return;
                    if (failed === files.length)
                        this._alert('phone-disconnected-symbolic', `Couldn't send to ${device.name}`, '', 'warn');
                    else
                        this._alert('phone-symbolic', `Sending to ${device.name}`,
                            files.length === 1 ? '1 file' : `${files.length - failed} files`, 'good');
                });
        }
    }

    _isActive(cancellable) {
        return Boolean(cancellable && this._cancellable === cancellable && !cancellable.is_cancelled());
    }

    // A name no file has yet: `zip` adds to an existing archive instead of replacing it, so two
    // quick clicks would otherwise merge into one. _zipReserved covers zips still being written.
    async _pickZipDest(dir, cancellable) {
        const stamp = GLib.DateTime.new_now_local().format('%Y%m%d-%H%M%S');
        for (let i = 0; i < 1000; i++) {
            const path = GLib.build_filenamev([dir, i === 0 ? `shelf-${stamp}.zip` : `shelf-${stamp}-${i}.zip`]);
            if (!this._zipReserved.has(path) && !await pathExistsAsync(path, cancellable)) {
                this._zipReserved.add(path);
                return path;
            }
        }
        return null;
    }

    async _writeZip(outPath, paths, cancellable) {
        const flags = Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;
        if (this._zipBin === 'python3')
            return runCheckAsync(['python3', '-c', PYTHON_ZIP_SCRIPT, outPath, ...paths], flags, cancellable);
        // zip alone can't rename entries: each item is added from its own folder so folders keep
        // their structure; a later item with the same name replaces an earlier one.
        let added = 0;
        for (const path of paths) {
            const parent = GLib.path_get_dirname(path);
            const name = GLib.path_get_basename(path);
            try {
                if (await runCheckAsync(['zip', '-q', '-r', outPath, `./${name}`], flags, cancellable, parent))
                    added++;
            } catch (e) {
                if (isCancelled(e))
                    throw e;
            }
        }
        return added > 0;
    }

    async zipFiles(uris) {
        const cancellable = this._cancellable;
        const paths = (uris ?? []).map(localPath).filter(Boolean);
        if (!this._zipBin || !paths.length || !this._isActive(cancellable))
            return;

        const dir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ||
            GLib.build_filenamev([GLib.get_home_dir(), 'Downloads']);
        let outPath = null;
        try {
            await ensureDirAsync(dir, cancellable);
            outPath = await this._pickZipDest(dir, cancellable);
            const ok = outPath !== null && await this._writeZip(outPath, paths, cancellable);
            if (!this._isActive(cancellable))
                return;
            if (ok)
                this._alert('package-x-generic-symbolic', 'Created archive', GLib.path_get_basename(outPath), 'good');
            else
                this._alert('package-x-generic-symbolic', 'Could not create archive', '', 'warn');
        } catch (e) {
            if (isCancelled(e) || !this._isActive(cancellable))
                return;
            this._alert('package-x-generic-symbolic', 'Could not create archive', '', 'warn');
        } finally {
            if (outPath)
                this._zipReserved.delete(outPath);
        }
    }

    async ocrImage(uri) {
        const cancellable = this._cancellable;
        const path = localPath(uri);
        if (!this._ocrBin || !path || !this._isActive(cancellable))
            return;

        try {
            const {successful, stdout} = await runCommunicateUtf8Async(
                ['tesseract', path, 'stdout'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
                cancellable);
            if (!this._isActive(cancellable))
                return;
            if (!successful) {
                this._alert('insert-text-symbolic', 'OCR failed', '', 'warn');
                return;
            }
            const text = stdout.trim();
            if (text) {
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
                this._alert('insert-text-symbolic', 'Copied OCR text', '', 'good');
            } else {
                this._alert('insert-text-symbolic', 'No text found', '', 'warn');
            }
        } catch (e) {
            if (isCancelled(e) || !this._isActive(cancellable))
                return;
            this._alert('insert-text-symbolic', 'OCR failed', '', 'warn');
        }
    }

    async convertWebp(uris) {
        const cancellable = this._cancellable;
        const paths = (uris ?? []).map(localPath).filter(p => p && IMAGE_EXT_RE.test(p));
        if (!this._webpBin || !paths.length || !this._isActive(cancellable))
            return;

        const reserved = new Set();
        let ok = 0;
        let firstOut = null;

        for (const srcPath of paths) {
            if (!this._isActive(cancellable))
                return;
            try {
                const dstPath = await pickWebpDest(srcPath, cancellable, reserved);
                if (!dstPath)
                    continue;
                if (await runCheckAsync([this._webpBin, srcPath, dstPath], Gio.SubprocessFlags.NONE, cancellable)) {
                    ok++;
                    if (!firstOut)
                        firstOut = dstPath;
                }
            } catch (e) {
                if (isCancelled(e) || !this._isActive(cancellable))
                    return;
            }
        }

        if (!this._isActive(cancellable))
            return;
        if (ok > 0)
            this._alert('image-x-generic-symbolic', 'Converted to WebP',
                ok === 1 ? GLib.path_get_basename(firstOut) : `${ok} images`, 'good');
        else
            this._alert('image-x-generic-symbolic', 'WebP conversion failed', '', 'warn');
    }

    _alert(icon, title, detail, tone) {
        pushAlert(this._queue, SOURCE, {icon, title, detail, tone});
    }

    destroy() {
        this._cancellable.cancel();
        this._cancellable = null;
        Gio.bus_unwatch_name(this._watchId);
        this._watchId = 0;
        this._onGsconnectChanged = null;
        this._queue = null;
    }
}
