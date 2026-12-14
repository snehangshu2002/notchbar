// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 zickrian
// Shared easing and icon helpers for the dashboard views.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';

import {animationsEnabled} from '../../../core/compat.js';

export const SLIDE_DURATION = 260;
export const EASE_OUT_CUBIC = Clutter.AnimationMode.EASE_OUT_CUBIC;

// False when the user turned animations off (or reduced motion): callers then snap.
export function animationsOn() {
    return animationsEnabled();
}

// Clutter's own implicit animation, without `ease`'s callbacks and bookkeeping: a later change
// to the same property takes over from where it is now.
export function easeTo(actor, props, duration, mode = Clutter.AnimationMode.EASE_OUT_QUAD) {
    if (!animationsOn()) {
        actor.remove_all_transitions();
        actor.set(props);
        return;
    }
    actor.save_easing_state();
    actor.set_easing_duration(duration);
    actor.set_easing_mode(mode);
    actor.set(props);
    actor.restore_easing_state();
}

// A `Gio.Icon` for `name`: a bundled one (icons/di-*.svg in the extension folder) or else a
// themed icon, chosen by name so no file is probed on the main loop. Not cached at module level:
// each strip holds its own, so nothing outlives disable().
export function icon(name) {
    if (name.startsWith('di-')) {
        const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_parent().get_parent();
        return new Gio.FileIcon({file: root.get_child('icons').get_child(`${name}.svg`)});
    }
    return new Gio.ThemedIcon({name});
}
