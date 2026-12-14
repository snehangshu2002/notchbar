import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';

import {extractUris, isFileUri} from '../../../core/uris.js';
import {ShelfItem} from './shelfItem.js';
import {ShelfTextItem} from './textItem.js';
import {RecentSection} from './recentSection.js';
import {ImagePreview} from './imagePreview.js';
import {ShelfScroll} from './shelfScroll.js';
import {computeOverlayLayout} from './overlayLayout.js';
import {VERTICAL} from '../../../core/compat.js';

const MAX_ITEMS = 20;
const DROP_HINT = 'Drop files on the notch, or Paste / +';

// Callbacks the owner may leave out until setActions() supplies them.
const NO_ACTIONS = {
    onCountChanged() {},
    onItemsChanged() {},
    onLayoutChanged() {},
    paste() {},
    pick() {},
    copy() {},
    copyText() {},
    sendToPhone() {},
    saveImage(_bytes, _mime, cb) {
        cb(null);
    },
    copyClip() {},
    removeClip() {},
    clearClips() {},
    swipe() {
        return null;
    },
    zipFiles() {},
    ocrImage() {},
    convertWebp() {},
};

// The dashboard's Shelf tab. Pinned: files and links (dropped, pasted, picked) and pinned text,
// in memory only. Recent: the clipboard history. Never copies or modifies files and never talks
// to D-Bus: the clipboard, the drop helper and GSConnect are reached through `actions`.
export class ShelfView {
    constructor(actions = {}) {
        this._actions = {...NO_ACTIONS, ...actions};
        this._items = new Map(); // uri -> ShelfItem
        this._texts = []; // ShelfTextItem
        this._passthrough = false;
        this._filesOn = true;
        this._recentOn = false;
        this._tools = {zip: false, ocr: false, webp: false};

        this.actor = new St.BoxLayout({style_class: 'di-shelf', ...VERTICAL, reactive: true, x_expand: true, y_expand: true});
        this.actor._delegate = this;
        this.actor.connect('leave-event', () => {
            this.actor.remove_style_class_name('di-shelf-dragover');
            return Clutter.EVENT_PROPAGATE;
        });

        this._buildHeader();
        this._buildBody();
        this._scrollFwd = new ShelfScroll(this.actor, this._scroll, {
            swipe: (dx, dy) => this._actions.swipe(dx, dy),
        });
        this._buildActionBar();
        this.setPhoneAvailable(false);
        this._syncState();
    }

    setActions(actions) {
        this._actions = {...this._actions, ...actions};
        this._syncActionBar();
    }

    // Pinned file and link URIs (what D-Bus GetUris, Copy All and the drag helper see).
    get items() {
        return [...this._items.keys()];
    }

    get count() {
        return this._items.size + this._texts.length;
    }

    get recent() {
        return this._recent;
    }

    get anyEnabled() {
        return this._filesOn || this._recentOn;
    }

    _pill(label, iconName, onClick = null, extraClass = '') {
        const box = new St.BoxLayout({style_class: 'di-shelf-pill-content'});
        if (iconName)
            box.add_child(new St.Icon({icon_name: iconName, icon_size: 12, y_align: Clutter.ActorAlign.CENTER}));
        box.add_child(new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER}));
        const btn = new St.Button({style_class: `di-shelf-pill ${extraClass}`.trim(), y_align: Clutter.ActorAlign.CENTER, accessible_name: label, child: box});
        if (onClick)
            btn.connect('clicked', onClick);
        return btn;
    }

    _buildHeader() {
        const header = new St.BoxLayout({style_class: 'di-shelf-head', x_expand: true});
        this._title = new St.Label({style_class: 'di-shelf-title', text: 'Shelf', y_align: Clutter.ActorAlign.CENTER});
        this._pasteBtn = this._pill('Paste', 'edit-paste-symbolic', () => this._actions.paste(uris => this.addUris(uris)));
        this._pickBtn = this._pill('', 'list-add-symbolic', () => this._actions.pick(), 'di-shelf-pill-icon');
        this._clearBtn = new St.Button({style_class: 'di-shelf-clear', label: 'Clear All', y_align: Clutter.ActorAlign.CENTER});
        this._clearBtn.connect('clicked', () => this.clear());
        header.add_child(this._title);
        header.add_child(new St.Widget({x_expand: true}));
        header.add_child(this._pasteBtn);
        header.add_child(this._pickBtn);
        header.add_child(this._clearBtn);
        this.actor.add_child(header);
    }

    _buildBody() {
        this._scroll = new St.ScrollView({
            style_class: 'di-shelf-scroll',
            x_expand: true,
            y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
        });
        const content = new St.BoxLayout({...VERTICAL, x_expand: true});

        this._empty = new St.BoxLayout({style_class: 'di-shelf-empty', ...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._empty.add_child(new St.Icon({style_class: 'di-shelf-empty-icon', icon_name: 'folder-download-symbolic', icon_size: 28, x_align: Clutter.ActorAlign.CENTER}));
        this._emptyText = new St.Label({style_class: 'di-shelf-empty-text', text: DROP_HINT, x_align: Clutter.ActorAlign.CENTER});
        this._empty.add_child(this._emptyText);

        this._list = new St.BoxLayout({style_class: 'di-shelf-list', ...VERTICAL, x_expand: true});
        this._recent = new RecentSection({
            copyClip: id => this._actions.copyClip(id),
            removeClip: id => this._actions.removeClip(id),
            clearClips: () => this._actions.clearClips(),
            pin: item => this.pin(item),
            preview: item => this.openPreview(item),
            layoutChanged: () => this._actions.onLayoutChanged(),
        });
        this._preview = new ImagePreview({
            copy: id => this._actions.copyClip(id),
            pin: item => {
                this.closePreview();
                this.pin(item);
            },
            forget: id => {
                this.closePreview();
                this._actions.removeClip(id);
            },
            close: () => this.closePreview(),
        });

        content.add_child(this._empty);
        content.add_child(this._list);
        content.add_child(this._recent.actor);
        content.add_child(this._preview.actor);
        this._scroll.add_child(content);
        this._scroll.connect('notify::allocation', () => this._actions.onLayoutChanged());
        this._list.connect('notify::allocation', () => this._actions.onLayoutChanged());
        // The drag helper's hit boxes follow the tiles and the preview image, which are sized
        // only after they are shown; without this the open preview had no hit box at all.
        content.connect('notify::allocation', () => this._actions.onLayoutChanged());
        this._preview.image.connect('notify::allocation', () => this._actions.onLayoutChanged());
        this._scroll.vadjustment.connect('notify::value', () => this._actions.onLayoutChanged());
        this.actor.add_child(this._scroll);
    }

    _buildActionBar() {
        this._actionBar = new St.BoxLayout({style_class: 'di-shelf-actions', x_expand: true});
        this._dragAllBtn = this._pill('Drag All', 'view-paged-symbolic');
        this._copyAllBtn = this._pill('Copy All', 'edit-copy-symbolic', () => this._actions.copy(this.items));
        this._phoneBtn = this._pill('Send to Phone', 'phone-symbolic', () => this._actions.sendToPhone(this.items));
        this._zipBtn = this._pill('Zip', 'package-x-generic-symbolic', () => this._actions.zipFiles(this.items.filter(isFileUri)));
        this._ocrBtn = this._pill('OCR', 'insert-text-symbolic', () => {
            const imgs = this._localImages();
            if (imgs.length === 1)
                this._actions.ocrImage(imgs[0]);
        });
        this._webpBtn = this._pill('WebP', 'image-x-generic-symbolic', () => this._actions.convertWebp(this._localImages()));
        this._actionBar.add_child(this._dragAllBtn);
        this._actionBar.add_child(this._copyAllBtn);
        this._actionBar.add_child(this._phoneBtn);
        this._actionBar.add_child(this._zipBtn);
        this._actionBar.add_child(this._ocrBtn);
        this._actionBar.add_child(this._webpBtn);
        this.actor.add_child(this._actionBar);
    }

    // Which halves are switched on: the file drop area and the Recent clipboard list.
    setSections({files = this._filesOn, recent = this._recentOn} = {}) {
        this._filesOn = Boolean(files);
        this._recentOn = Boolean(recent);
        this._pasteBtn.visible = this._filesOn;
        this._pickBtn.visible = this._filesOn;
        if (!this._recentOn)
            this._preview.hide();
        this._syncState();
    }

    setRecent(items) {
        this._recent.update(items);
        // Copying an image moves it to the top of history under a new id; keep showing it.
        const shown = this._preview.item;
        if (shown && !this._recent.imageItem(shown.id)) {
            const same = shown.hash ? this._recent.images.find(i => i.hash === shown.hash) : null;
            if (same)
                this._preview.show(same);
            else
                this._preview.hide();
        }
        // Changed, so the drag helper starts (or stops) for Recent images and refetches them.
        this._syncState(true);
    }

    // Shows a Recent image large in place of the lists (right-click on its tile).
    openPreview(item) {
        if (item?.kind !== 'image')
            return;
        this._preview.show(item);
        this._syncState();
        this._actions.onLayoutChanged();
    }

    closePreview() {
        if (!this._preview.isOpen)
            return;
        this._preview.hide();
        this._syncState();
        this._actions.onLayoutChanged();
    }

    get previewOpen() {
        return this._preview.isOpen;
    }

    // Image bytes for the drag helper (Recent stays in memory; nothing is written to disk).
    recentImage(id) {
        const item = this._recent.imageItem(id);
        return item ? {mime: item.mime, bytes: item.bytes} : null;
    }

    // A click on a Recent tile or the preview: 1 copies, 3 opens (or closes) the preview.
    activateClip(id, button) {
        if (this._preview.item?.id === id)
            this._preview.activate(button);
        else
            this._recent.activate(id, button);
    }

    // A scroll the drag helper caught on its window (see ShelfScroll).
    scrollBy(dx, dy, pixels = false) {
        this._scrollFwd.scrollBy(dx, dy, pixels);
    }

    get recentImageIds() {
        return this._recent.images.map(i => i.id);
    }

    // The drag helper is needed for pinned files and for dragging Recent images out.
    get wantsOverlay() {
        return this.count > 0 || (this._recentOn && this._recent.imageCount > 0);
    }

    // Moves a Recent clipboard item up into Pinned, then forgets it from Recent.
    pin(item) {
        const done = ok => {
            if (ok)
                this._actions.removeClip(item.id);
        };
        if (item.kind === 'files')
            done(this.addUris(item.uris) > 0);
        else if (item.kind === 'image')
            this._actions.saveImage(item.bytes, item.mime, uri => done(uri ? this.addUris([uri]) > 0 : false));
        else if (typeof item.text === 'string')
            done(this.addText(item.text));
    }

    addText(text) {
        if (this.count >= MAX_ITEMS || this._texts.some(t => t.text === text))
            return false;
        const item = new ShelfTextItem(text, {
            copy: t => this._actions.copyText(t),
            remove: it => this._removeText(it),
        });
        this._texts.push(item);
        this._list.add_child(item.row);
        this._syncState(true);
        return true;
    }

    _removeText(item) {
        this._texts = this._texts.filter(t => t !== item);
        item.row.destroy();
        this._syncState(true);
    }

    setDragHover(active) {
        if (active)
            this.closePreview();
        if (active)
            this.actor.add_style_class_name('di-shelf-dragover');
        else
            this.actor.remove_style_class_name('di-shelf-dragover');
        this._emptyText.text = active ? 'Drop files or links to add to Shelf' : DROP_HINT;
        // While dragging, the drop hint is the target even if Recent has items.
        if (active && this._filesOn)
            this._empty.visible = true;
        else
            this._syncState();
    }

    // While the GTK helper owns pinned-file rows (drag-out), the Shell side must let clicks
    // through to it. Recent rows and pinned text rows have no helper hit box, so they stay live.
    setPassthrough(on) {
        this._passthrough = Boolean(on);
        this._scrollFwd.setActive(this._passthrough);
        this.actor.reactive = !on;
        this._scroll.reactive = !on;
        this._list.reactive = !on;
        this._empty.reactive = !on;
        this._dragAllBtn.reactive = !on;
        for (const item of this._items.values())
            item.setPassthrough(on);
        this._recent.setPassthrough(on);
        this._preview.setPassthrough(on);
    }

    getOverlayLayout() {
        return computeOverlayLayout({
            actor: this.actor,
            scroll: this._scroll,
            uriItems: [...this._items.values()],
            clipItems: this._preview.isOpen
                ? [{id: this._preview.item.id, actor: this._preview.image}]
                : this._recent.tiles.map(t => ({id: t.item.id, actor: t.actor})),
            dragAllBtn: this._dragAllBtn,
            uris: this.items,
        });
    }

    setPhoneAvailable(available) {
        this._phoneAvailable = available;
        this._syncActionBar();
    }

    setAvailableTools(tools) {
        this._tools = {...this._tools, ...(tools ?? {})};
        this._syncActionBar();
    }

    _localImages() {
        return this.items.filter(u => isFileUri(u) && /\.(png|jpe?g|gif|bmp|tiff?)(\?.*)?$/i.test(u));
    }

    _syncActionBar() {
        const uris = this._items.size;
        const localFiles = this.items.filter(isFileUri);
        const localImages = this._localImages();
        this._actionBar.visible = uris > 0;
        this._dragAllBtn.visible = uris > 1;
        // Hidden, not greyed: no GSConnect means the feature quietly isn't there.
        this._phoneBtn.visible = this._phoneAvailable && localFiles.length > 0;
        this._zipBtn.visible = Boolean(this._tools.zip && localFiles.length >= 1);
        this._ocrBtn.visible = Boolean(this._tools.ocr && localFiles.length === 1 && localImages.length === 1);
        this._webpBtn.visible = Boolean(this._tools.webp && localImages.length >= 1);
    }

    addUris(uris) {
        let added = 0;
        for (const uri of extractUris(uris)) {
            if (this.count >= MAX_ITEMS)
                break;
            if (this._items.has(uri))
                continue;
            const item = new ShelfItem(uri, {
                copy: u => this._actions.copy([u]),
                remove: u => this.remove(u),
            });
            item.setPassthrough(this._passthrough);
            this._items.set(uri, item);
            this._list.add_child(item.row);
            added++;
        }
        if (added > 0)
            this._syncState(true);
        return added;
    }

    remove(uri) {
        const item = this._items.get(uri);
        if (!item)
            return false;
        item.cancel();
        this._items.delete(uri);
        item.row.destroy();
        this._syncState(true);
        return true;
    }

    // Clears Pinned only; Recent has its own Clear.
    clear() {
        const had = this.count > 0;
        for (const item of this._items.values())
            item.cancel();
        this._items.clear();
        this._texts = [];
        this._list.destroy_all_children();
        this._syncState(had);
    }

    handleDragOver(source, _actor, _x, _y, _time) {
        if (this._filesOn && extractUris(source).length > 0) {
            this.actor.add_style_class_name('di-shelf-dragover');
            return DND.DragMotionResult.COPY_DROP;
        }
        return DND.DragMotionResult.CONTINUE;
    }

    acceptDrop(source, _actor, _x, _y, _time) {
        this.actor.remove_style_class_name('di-shelf-dragover');
        const uris = this._filesOn ? extractUris(source) : [];
        if (uris.length === 0)
            return false;
        this.addUris(uris);
        return true;
    }

    _syncState(changed = false) {
        const count = this.count;
        const any = count > 0;
        const recentShown = this._recentOn;
        this._list.visible = any;
        // The big drop hint only when it is all there is; with Recent below it shrinks.
        this._empty.visible = !any && this._filesOn;
        if (recentShown)
            this._empty.add_style_class_name('di-shelf-empty-compact');
        else
            this._empty.remove_style_class_name('di-shelf-empty-compact');
        this._empty.y_expand = !recentShown;
        this._clearBtn.visible = this._filesOn || any;
        this._clearBtn.reactive = any;
        this._clearBtn.opacity = any ? 255 : 90;
        this._title.text = any ? `Shelf · ${count}` : 'Shelf';
        this._syncActionBar();
        // The preview takes the lists' place while it is open.
        if (this._preview?.isOpen) {
            this._empty.visible = false;
            this._list.visible = false;
            this._recent.actor.visible = false;
        } else {
            this._recent.actor.visible = this._recentOn;
        }
        this._actions.onCountChanged(count);
        if (changed)
            this._actions.onItemsChanged(this.items);
    }

    destroy() {
        this._scrollFwd.destroy();
        for (const item of this._items.values())
            item.cancel();
        this._items.clear();
        this._texts = [];
        // Recent's actor is a child of ours and goes with it.
        this._recent = null;
        this.actor._delegate = null;
        this.actor.destroy();
    }
}
