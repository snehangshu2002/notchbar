import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {label} from '../dashboard/widgets.js';
import {formatAge} from '../dashboard/format.js';
import {VERTICAL} from '../../../core/compat.js';

const PREVIEW_CHARS = 120;
const THUMB_SIZE = 36;

function formatBytes(n) {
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
// Click a row to copy it again, pin it to keep it on the Shelf, ✕ to forget it.
// actions: {copyClip(id), removeClip(id), clearClips(), pin(item)}
export class RecentSection {
    constructor(actions) {
        this._actions = actions;
        this._items = [];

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
        if (this._items.length === 0) {
            this._list.visible = false;
            this._noMatch.visible = false;
            return;
        }
        const query = (this._searchEntry.text ?? '').trim().toLowerCase();
        const filtered = query ? this._items.filter(item => this._matches(item, query)) : this._items;
        for (const item of filtered)
            this._list.add_child(this._row(item));
        const hasMatches = filtered.length > 0;
        this._list.visible = hasMatches;
        this._noMatch.visible = !hasMatches;
    }

    _content(item) {
        const box = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        let title;
        if (item.kind === 'image')
            title = `Image · ${formatBytes(item.size)}`;
        else if (item.kind === 'files')
            title = filesTitle(item.uris);
        else
            title = item.text.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS);
        const text = label(title, 'di-shelf-recent-text', {x_expand: true});
        text.clutter_text.ellipsize = item.kind === 'files' ? Pango.EllipsizeMode.MIDDLE : Pango.EllipsizeMode.END;
        box.add_child(text);
        box.add_child(label(formatAge(GLib.get_real_time() / 1e6, item.time), 'di-shelf-recent-time'));

        const lead = new St.BoxLayout({x_expand: true, style_class: 'di-shelf-item-content'});
        if (item.kind === 'image') {
            // Decoded by St's texture cache off the main thread, straight from memory.
            lead.add_child(new St.Icon({style_class: 'di-shelf-recent-thumb', gicon: Gio.BytesIcon.new(item.bytes), icon_size: THUMB_SIZE}));
        } else {
            const icon = item.kind === 'files' ? 'folder-documents-symbolic' : 'edit-paste-symbolic';
            lead.add_child(new St.Icon({style_class: 'di-shelf-item-icon', icon_name: icon, icon_size: 16, y_align: Clutter.ActorAlign.CENTER}));
        }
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
