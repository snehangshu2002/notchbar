import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import {formatBytes} from './recentSection.js';
import {VERTICAL} from '../../../core/compat.js';

const PREVIEW_SIZE = 150;

function iconButton(iconName, accessibleName, onClick) {
    const btn = new St.Button({
        style_class: 'di-shelf-item-btn',
        can_focus: false,
        y_align: Clutter.ActorAlign.CENTER,
        accessible_name: accessibleName,
        child: new St.Icon({icon_name: iconName, icon_size: 14}),
    });
    btn.connect('clicked', onClick);
    return btn;
}

// A Recent image shown large inside the Shelf (right-click a tile). Drag the image out into
// any app (the drag helper owns it while it runs); click copies, right-click or Back closes.
// actions: {copy(id), pin(item), forget(id), close()}
export class ImagePreview {
    constructor(actions) {
        this._actions = actions;
        this._item = null;

        this.actor = new St.BoxLayout({style_class: 'di-shelf-preview', ...VERTICAL, x_expand: true, visible: false});

        const head = new St.BoxLayout({style_class: 'di-shelf-section-head', x_expand: true});
        const back = new St.Button({style_class: 'di-shelf-pill', can_focus: false, y_align: Clutter.ActorAlign.CENTER, accessible_name: 'Back'});
        const backBox = new St.BoxLayout({style_class: 'di-shelf-pill-content'});
        backBox.add_child(new St.Icon({icon_name: 'go-previous-symbolic', icon_size: 12, y_align: Clutter.ActorAlign.CENTER}));
        backBox.add_child(new St.Label({text: 'Back', y_align: Clutter.ActorAlign.CENTER}));
        back.set_child(backBox);
        back.connect('clicked', () => this._actions.close());
        this._title = new St.Label({style_class: 'di-shelf-section-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        head.add_child(back);
        head.add_child(this._title);
        head.add_child(iconButton('edit-copy-symbolic', 'Copy', () => this._item && this._actions.copy(this._item.id)));
        head.add_child(iconButton('view-pin-symbolic', 'Pin to Shelf', () => this._item && this._actions.pin(this._item)));
        head.add_child(iconButton('window-close-symbolic', 'Forget', () => this._item && this._actions.forget(this._item.id)));
        this.actor.add_child(head);

        this._icon = new St.Icon({style_class: 'di-shelf-preview-img', icon_size: PREVIEW_SIZE});
        this.image = new St.Button({
            style_class: 'di-shelf-preview-btn',
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE,
            can_focus: false,
            x_align: Clutter.ActorAlign.CENTER,
            accessible_name: 'Image preview',
            child: this._icon,
        });
        this.image.connect('clicked', (_b, button) => this.activate(button));
        this.actor.add_child(this.image);
        this.actor.add_child(new St.Label({
            style_class: 'di-shelf-recent-time',
            text: 'Drag into any app · click to copy · right-click to go back',
            x_align: Clutter.ActorAlign.CENTER,
        }));
    }

    get item() {
        return this._item;
    }

    get isOpen() {
        return this._item !== null;
    }

    show(item) {
        this._item = item;
        this._icon.gicon = Gio.BytesIcon.new(item.bytes);
        this._title.text = `Image · ${formatBytes(item.size)}`;
        this.actor.visible = true;
    }

    hide() {
        this._item = null;
        this._icon.gicon = null;
        this.actor.visible = false;
    }

    activate(button) {
        if (!this._item)
            return;
        if (button === Clutter.BUTTON_SECONDARY)
            this._actions.close();
        else
            this._actions.copy(this._item.id);
    }

    setPassthrough(on) {
        this.image.reactive = !on;
    }
}
