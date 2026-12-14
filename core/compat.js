import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

// St.BoxLayout's `vertical` property was deprecated in GNOME 48 and is gone in 51 (checked
// against 51.1); `orientation` doesn't exist in 46. Spread this into BoxLayout params.
export const VERTICAL = GObject.Object.find_property.call(St.BoxLayout, 'orientation')
    ? {orientation: Clutter.Orientation.VERTICAL}
    : {vertical: true};

// GNOME 51 adds St.ReducedMotion alongside enable_animations (checked against GNOME Shell 51
// porting guide). Guard St.ReducedMotion so GNOME 46–50 (where both are undefined) keep animating.
export function animationsEnabled() {
    const st = St.Settings.get();
    if (!st.enable_animations)
        return false;
    return !St.ReducedMotion || st.reduced_motion !== St.ReducedMotion.REDUCE;
}
