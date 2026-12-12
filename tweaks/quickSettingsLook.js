import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {TweakSet} from './tweakSet.js';

const STYLE_CLASS = 'di-qs';

// Island-style Quick Settings menu (the right side of the top bar): black panel with a
// hairline edge, pill toggles that turn white when on, white sliders. Pure CSS scoped under
// one class on the menu's actor, so GNOME's own look is back the moment the class goes.
// Checked against GNOME Shell 46: ui/panel.js (statusArea.quickSettings), ui/quickSettings.js
// (.quick-settings, .quick-toggle, .quick-menu-toggle, .quick-slider, .quick-toggle-menu)
// and GNOME Shell 48–51 (.quick-toggle-has-menu, .quick-toggle-menu-button, .quick-toggle-separator).
function quickSettingsLookTweak() {
    let target = null;
    return {
        apply() {
            target = Main.panel.statusArea.quickSettings?.menu?.actor ?? null;
            if (!target)
                throw new Error('Quick Settings menu not found');
            target.add_style_class_name(STYLE_CLASS);
        },
        reset() {
            target?.remove_style_class_name(STYLE_CLASS);
            target = null;
        },
    };
}

export class QuickSettingsLookTweaks {
    constructor(settings) {
        this._set = new TweakSet(settings, {'tweak-island-quick-settings': quickSettingsLookTweak()});
    }

    get active() {
        return this._set.active;
    }

    destroy() {
        this._set?.destroy();
        this._set = null;
    }
}
