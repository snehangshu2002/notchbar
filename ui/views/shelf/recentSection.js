import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {label} from '../dashboard/widgets.js';
import {formatAge} from '../dashboard/format.js';
import {VERTICAL} from '../../../core/compat.js';

const PREVIEW_CHARS = 120;
const TILE_SIZE = 72;

export function formatBytes(n) {
    if (n < 1024 * 1024)
        return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function filesTitle(uris) {
    if (uris.length !== 1)
        return `${uris.length} files`;
    const file = Gio.File.new_for_uri(uris[0]);
    return file.get_basename() || uris[0];
}

function iconButton(styleClass, iconName, accessibleName, onClick) {
    const btn = new St.Button({
        style_class: styleClass,
        can_focus: false,
        y_align: Clutter.ActorAlign.CENTER,
        accessible_name: accessibleName,
        child: new St.Icon({icon_name: iconName, icon_size: 12}),
    });
    btn.connect('clicked', onClick);
    return btn;
}

// The Shelf's lower half: what was copied lately (text, images, files), in memory only.
// Click a row to copy it again, pin it to keep it on the Shelf, ✕ to forget it. Images are
// tiles: click copies, right-click opens the big preview (pin and forget live there).
// actions: {copyClip(id), removeClip(id), clearClips(), pin(item), preview(item), layoutChanged()}
export class RecentSection {
    constructor(actions) {
        this._actions = actions;
        this._items = [];
        this._tiles = []; // {item, actor}
        this._passthrough = false;

        this.actor = new St.BoxLayout({style_class: 'di-shelf-recent', ...VERTICAL, x_expand: true});
        const head = new St.BoxLayout({style_class: 'di-shelf-section-head', x_expand: true});
        head.add_child(label('Recent', 'di-shelf-section-title', {x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        this._clearBtn = new St.Button({style_class: 'di-shelf-clear', label: 'Clear', y_align: Clutter.ActorAlign.CENTER});
        this._clearBtn.connect('clicked', () => this._actions.clearClips());
        head.add_child(this._clearBtn);
        this.actor.add_child(head);

        this._searchEntry = new St.Entry({
            style_class: 'di-shelf-search',
            hint_text: 'Filter recent…',
            can_focus: true,
            x_expand: true,
        });
        this._searchEntry.clutter_text.connect('text-changed', () => this._applyFilter());
        this.actor.add_child(this._searchEntry);

        // One row: history keeps at most 5 images, and 5 tiles fit the Shelf's width. (A
        // Clutter.FlowLayout here was allocated zero height inside the scroll view.)
        this._tileBox = new St.BoxLayout({style_class: 'di-shelf-tiles', x_expand: true});
        this.actor.add_child(this._tileBox);
        this._list = new St.BoxLayout({style_class: 'di-shelf-list', ...VERTICAL, x_expand: true});
        this.actor.add_child(this._list);
        this._noMatch = label('No matching recent items', 'di-shelf-recent-empty',
            {x_align: Clutter.ActorAlign.CENTER});
        this.actor.add_child(this._noMatch);
        this._empty = label('Copied text, images and files show up here (memory only)', 'di-shelf-recent-empty',
            {x_align: Clutter.ActorAlign.CENTER});
        this.actor.add_child(this._empty);
        this.update([]);
    }

    get count() {
        return this._items.length;
    }


    get images() {
        return this._items.filter(i => i.kind === 'image');
    }

    get imageCount() {
        return this.images.length;
    }

    imageItem(id) {
        return this._items.find(i => i.id === id && i.kind === 'image') ?? null;
    }

    // Image tiles on screen, for the drag helper's hit boxes.
    get tiles() {
        return this._tiles.filter(t => t.actor.mapped);
    }

    // button: 1 copies, 3 opens the preview. Also reached from the drag helper, which owns
    // the tiles' input while it runs.
    activate(id, button) {
        const tile = this._tiles.find(t => t.item.id === id);
        if (!tile)
            return;
        if (button === Clutter.BUTTON_SECONDARY) {
            this._actions.preview(tile.item);
            return;
        }
        this._actions.copyClip(id);
        tile.actor.add_style_pseudo_class('copied');
    }

    // While the drag helper runs it sits under the tiles and takes their clicks and drags.
    setPassthrough(on) {
        this._passthrough = Boolean(on);
        for (const t of this._tiles)
            t.actor.reactive = !this._passthrough;
    }

    update(items) {
        this._items = items ?? [];
        const any = this._items.length > 0;
        this._searchEntry.visible = any;
        this._empty.visible = !any;
        this._clearBtn.visible = any;
        this._applyFilter();
    }

    _matches(item, query) {
        if (!query)
            return true;
        if (item.kind === 'image')
            return `image ${formatBytes(item.size)}`.toLowerCase().includes(query);
        if (item.kind === 'files') {
            const uris = item.uris ?? [];
            return filesTitle(uris).toLowerCase().includes(query) || uris.join(' ').toLowerCase().includes(query);
        }
        return (item.text ?? '').toLowerCase().includes(query);
    }

    _applyFilter() {
        this._list.destroy_all_children();
        this._tileBox.destroy_all_children();
        this._tiles = [];
        if (this._items.length === 0) {
            this._list.visible = false;
            this._tileBox.visible = false;
            this._noMatch.visible = false;
            return;
        }
        const query = (this._searchEntry.text ?? '').trim().toLowerCase();
        const filtered = query ? this._items.filter(item => this._matches(item, query)) : this._items;
        for (const item of filtered) {
            if (item.kind === 'image') {
                const actor = this._tile(item);
                this._tiles.push({item, actor});
                this._tileBox.add_child(actor);
            } else {
                this._list.add_child(this._row(item));
            }
        }
        this._tileBox.visible = this._tiles.length > 0;
        this._list.visible = this._list.get_n_children() > 0;
        this._noMatch.visible = filtered.length === 0;
    }

    _tile(item) {
        const btn = new St.Button({
            style_class: 'di-shelf-tile',
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE,
            can_focus: false,
            reactive: !this._passthrough,
            accessible_name: `Image, ${formatBytes(item.size)}`,
            // Decoded by St's texture cache off the main thread, straight from memory.
            child: new St.Icon({style_class: 'di-shelf-tile-img', gicon: Gio.BytesIcon.new(item.bytes), icon_size: TILE_SIZE}),
        });
        btn.connect('clicked', (_b, button) => this.activate(item.id, button));
        // New tiles are sized after the list changed; the drag helper needs their real place.
        btn.connect('notify::allocation', () => this._actions.layoutChanged?.());
        return btn;
    }

    _content(item) {
        const box = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        let title;
        if (item.kind === 'files')
            title = filesTitle(item.uris);
        else
            title = item.text.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS);
        const text = label(title, 'di-shelf-recent-text', {x_expand: true});
        text.clutter_text.ellipsize = item.kind === 'files' ? Pango.EllipsizeMode.MIDDLE : Pango.EllipsizeMode.END;
        box.add_child(text);
        box.add_child(label(formatAge(GLib.get_real_time() / 1e6, item.time), 'di-shelf-recent-time'));

        const lead = new St.BoxLayout({x_expand: true, style_class: 'di-shelf-item-content'});
        const icon = item.kind === 'files' ? 'folder-documents-symbolic' : 'edit-paste-symbolic';
        lead.add_child(new St.Icon({style_class: 'di-shelf-item-icon', icon_name: icon, icon_size: 16, y_align: Clutter.ActorAlign.CENTER}));
        lead.add_child(box);
        return lead;
    }

    _row(item) {
        const row = new St.BoxLayout({style_class: 'di-shelf-item di-shelf-recent-row', x_expand: true});
        const main = new St.Button({style_class: 'di-shelf-item-main', x_expand: true, can_focus: false, child: this._content(item)});
        main.connect('clicked', () => {
            this._actions.copyClip(item.id);
            row.add_style_pseudo_class('copied');
        });
        row.add_child(main);
        row.add_child(iconButton('di-shelf-item-btn', 'view-pin-symbolic', 'Pin to Shelf', () => this._actions.pin(item)));
        row.add_child(iconButton('di-shelf-item-close', 'window-close-symbolic', 'Forget', () => this._actions.removeClip(item.id)));
        return row;
    }
}
