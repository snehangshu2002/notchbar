import Adw from 'gi://Adw';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {buildDesktopPage} from './prefs/desktopPage.js';
import {buildExtrasPage} from './prefs/extrasPage.js';
import {makeRows} from './prefs/rows.js';

const ISLAND_STYLES = [
    ['notch', 'macOS Notch'],
    ['pill', 'Floating Pill'],
];

const MONITOR_MODES = [
    ['primary', 'Primary monitor'],
    ['active', 'Active monitor'],
    ['all', 'All monitors'],
];

const ANIMATION_STYLES = [
    ['spring', 'Spring (fluid, interruptible)'],
    ['macos', 'macOS Spring'],
    ['fluid', 'Fluid'],
    ['smooth', 'Smooth'],
    ['default', 'Default'],
    ['bouncy', 'Bouncy'],
    ['snappy', 'Snappy'],
];

const HARDWARE_NOTCH_MODES = [
    ['auto', 'Automatic (Asahi / MacBook)'],
    ['on', 'Always enabled'],
    ['off', 'Disabled'],
];

export default class DynamicIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const {group, addSwitch, addCombo, addSpin} = makeRows(settings);
        const page = new Adw.PreferencesPage({title: 'Island', icon_name: 'preferences-system-symbolic'});
        const appearance = group(page, 'Appearance');
        const hwNotch = group(page, 'Hardware Notch',
            'Wraps a physical display notch (such as on MacBook Pro/Air running Linux) so controls never hide behind the camera cutout');
        const behaviour = group(page, 'Features and Behavior');
        const alerts = group(page, 'System Alerts');

        addCombo(appearance, 'island-style', 'Island style', 'Docked notch with curved ears or floating pill', ISLAND_STYLES);
        addCombo(appearance, 'monitor-mode', 'Monitor placement', 'Which monitor shows the island', MONITOR_MODES);
        addCombo(appearance, 'animation-style', 'Animation style', 'Motion curve and timing', ANIMATION_STYLES);
        addSpin(appearance, 'top-margin', 'Pill top margin', 'Pixels from the top edge in Floating Pill mode', 64);
        addSpin(appearance, 'dashboard-width', 'Dashboard width', 'Size of the opened island in pixels', 900, 440);
        addSpin(appearance, 'dashboard-height', 'Dashboard height', 'Size of the opened island in pixels', 600, 260);
        addSwitch(appearance, 'tweak-macos-topbar', 'macOS transparent top bar',
            'Transparent over the desktop, solid black (fused with the notch) when a window is maximized');

        addCombo(hwNotch, 'hardware-notch-mode', 'Hardware notch handling',
            'Auto-detects Asahi Linux apple_dcp / device-tree notches on the built-in display', HARDWARE_NOTCH_MODES);
        const notchWidthRow = addSpin(hwNotch, 'hardware-notch-width', 'Notch width (px)',
            'Logical pixels; 0 uses automatic detection or 190 px default', 400);
        const notchHeightRow = addSpin(hwNotch, 'hardware-notch-height', 'Notch height (px)',
            'Logical pixels; 0 uses automatic detection or 34 px default', 80);
        const syncNotchRows = () => {
            const active = settings.get_string('hardware-notch-mode') !== 'off';
            notchWidthRow.sensitive = active;
            notchHeightRow.sensitive = active;
        };
        syncNotchRows();
        const notchModeId = settings.connect('changed::hardware-notch-mode', syncNotchRows);
        hwNotch.connect('destroy', () => settings.disconnect(notchModeId));

        addSwitch(behaviour, 'expand-on-hover', 'Expand on hover', 'Show details while the pointer is over the island');
        addSwitch(behaviour, 'auto-hide-idle', 'Hide when idle', 'Fade out when idle; reveal on top-edge hover');
        addSwitch(behaviour, 'notification-peek', 'Notification banner peek', 'Briefly expand incoming notifications inside the island');
        addSwitch(behaviour, 'scroll-volume', 'Scroll wheel volume', 'Adjust volume by scrolling on the collapsed island or media card');
        addSpin(behaviour, 'task-threshold-sec', 'Task alert threshold', 'Seconds a command must run before it is tracked', 3600, 1);
        addSwitch(behaviour, 'caffeine-during-tasks', 'Keep awake during tasks', 'Inhibit idle and sleep while a developer task is running; while locked only sleep is blocked, until you unlock');
        addSpin(behaviour, 'otp-clipboard-clear-sec', 'Clear OTP from clipboard', 'Seconds; 0 keeps it', 600);

        addSwitch(alerts, 'alert-bluetooth', 'Bluetooth devices', 'AirPods-style popup when devices connect or disconnect');
        addSwitch(alerts, 'alert-lock-keys', 'Caps Lock and Num Lock', 'When either is turned on or off');
        addSwitch(alerts, 'alert-dnd', 'Do Not Disturb', 'When it is turned on or off');
        addSwitch(alerts, 'alert-power', 'Battery and charger', 'Charger plugged or unplugged, fully charged, battery at 20% and 10%');
        addSwitch(alerts, 'alert-removable', 'USB drives and SD cards', 'When one is connected or removed');

        window.add(page);
        window.add(buildExtrasPage(settings, this.path));
        window.add(buildDesktopPage(settings));
    }
}
