// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 zickrian
//
// Adapted for Notchbar: sizes scale with St's theme context, motions are interruptible, and
// everything stops when the actor goes away.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {animationsEnabled} from '../core/compat.js';

// Short, one-shot nudges for an alert's icon as it appears: steps of [values, ms, easing]. Transforms only, so
// nothing is laid out or restyled again. None is longer than 500 ms and none loops.
const MOTIONS = {
    // A small hop: a task that finished, a code that arrived.
    bounce: [[{scale_x: 1.18, scale_y: 1.18}, 140, 'EASE_OUT_QUAD'], [{scale_x: 1, scale_y: 1}, 260, 'EASE_OUT_BACK']],
    // Once bigger and back: a plain system alert.
    pulse: [[{scale_x: 1.24, scale_y: 1.24}, 170, 'EASE_OUT_SINE'], [{scale_x: 1, scale_y: 1}, 230, 'EASE_IN_OUT_SINE']],
    // A bell ringing: a sway, a little bigger at first. Side to side rather than turned, which costs the GPU a
    // slow first frame.
    ring: [[{translation_x: -1.6, scale_x: 1.08, scale_y: 1.08}, 90, 'EASE_OUT_SINE'],
        [{translation_x: 1.6}, 110, 'EASE_IN_OUT_SINE'], [{translation_x: -1.1}, 100, 'EASE_IN_OUT_SINE'],
        [{translation_x: 0.6}, 90, 'EASE_IN_OUT_SINE'], [{translation_x: 0, scale_x: 1, scale_y: 1}, 100, 'EASE_OUT_SINE']],
    // Coming up from below as it fades in: a level that just appeared.
    rise: [[{translation_y: 0, opacity: 255}, 380, 'EASE_OUT_CUBIC']],
    // Side to side, as for a wrong password: something stopped.
    shake: [[{translation_x: -3}, 60, 'EASE_OUT_SINE'], [{translation_x: 3}, 80, 'EASE_IN_OUT_SINE'],
        [{translation_x: -2}, 70, 'EASE_IN_OUT_SINE'], [{translation_x: 0}, 60, 'EASE_OUT_SINE']],
};
const REST = {scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0, opacity: 255};
const PROPERTIES = ['scale-x', 'scale-y', 'translation-x', 'translation-y', 'opacity'];
const RISE_FROM_Y = 5;

// Per actor: the motion in progress or waiting for the actor to be on screen (GNOME skips eases on actors that
// are not). `run` is replaced by a newer motion; `token` makes a cancelled chain stop at its next step.
const states = new WeakMap();

function scale() {
    return St.ThemeContext.get_for_stage(global.stage).scale_factor;
}

function stateOf(actor) {
    let state = states.get(actor);
    if (state)
        return state;
    state = {token: 0, run: null};
    states.set(actor, state);
    actor.connect('notify::mapped', () => {
        if (!actor.mapped || !state.run)
            return;
        const later = state.run;
        state.run = null;
        later();
    });
    // A pending or running chain must not touch a destroyed actor.
    actor.connect('destroy', () => {
        state.token++;
        state.run = null;
    });
    return state;
}

/** Plays `motion` (see MOTIONS) on `actor` once, `delay` ms after it is on screen; nothing with animations off.
 * A motion still running on the actor is cancelled first and the new one starts from the values it had reached. */
export function playMotion(actor, motion, {delay = 0} = {}) {
    const state = stateOf(actor);
    state.token++;
    state.run = null;
    for (const name of PROPERTIES)
        actor.remove_transition(name);

    const steps = MOTIONS[motion];
    if (!steps || !animationsEnabled()) {
        actor.set(REST);
        return;
    }
    actor.set_pivot_point(0.5, motion === 'ring' ? 0 : 0.5);

    const token = state.token;
    const run = () => {
        const factor = scale();
        if (motion === 'rise')
            actor.set({translation_y: RISE_FROM_Y * factor, opacity: 0});
        const next = i => {
            if (token !== state.token || i >= steps.length)
                return;
            const [values, duration, mode] = steps[i];
            // Distances are in CSS pixels.
            const scaled = Object.fromEntries(Object.entries(values).map(([key, value]) =>
                [key, key.startsWith('translation_') ? value * factor : value]));
            actor.ease({...scaled, duration, delay: i === 0 ? delay : 0, mode: Clutter.AnimationMode[mode],
                onComplete: () => next(i + 1)});
        };
        next(0);
    };
    if (actor.mapped)
        run();
    else
        state.run = run;
}
