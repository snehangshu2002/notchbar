# Dashboard extras: mascot bot (shape/colour/layout, pointer polling only while on screen,
# timer gone after disable), Super+I keybinding (real key press, removed on disable), AI tab
# typing under the grab with a fake `gemini` CLI, AI web popup process placed and killed on
# disable, clipboard history (records, skips OTP codes), scratchpad save/load, weather pill,
# and 3 enable/disable cycles with no leftover actors, processes or keybindings.
# Never touches the network: weather stays off; the popup's page load may fail headless.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const i=e._island; const d=e._views?.dashboard; const C=imports.gi.Clutter;'
kb="$X global._diKb ??= (C.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat().create_virtual_device(C.InputDeviceType.KEYBOARD_DEVICE); 'ok'"
key() { ev "$X const t=GLib.get_monotonic_time(); for (const k of [$1]) global._diKb.notify_keyval(t, k, C.KeyState.PRESSED); for (const k of [$1].reverse()) global._diKb.notify_keyval(t+2000, k, C.KeyState.RELEASED); 'ok'" >/dev/null; sleep 0.4; }
typeText() { for ch in $(echo "$1" | grep -o .); do key "C.KEY_$ch"; done; }
mascot="$X const m=d.mascot; JSON.stringify({vis:m.actor.visible, mapped:m.actor.mapped, ticking:m.ticking, shape:m._shape, w:d.compactSize[0], iw:Math.round(i.width), cpu:d._compact._cpu.visible})"
mkdir -p $T/bin
printf '#!/bin/sh\n# fake gemini CLI: -p <prompt>\necho "pong: $2"\n' > $T/bin/gemini; chmod +x $T/bin/gemini

gnome-extensions enable $U; wait_active; sleep 2; ev "$kb" >/dev/null

echo "-- 1: mascot on by default, cloud, polling while the idle pill is on screen"
ev "$mascot"
echo "-- 1b: shape and colour switch live; clean layout narrows the pill"
ev "$X e._settings.set_string('mascot-shape', 'triangle'); e._settings.set_string('mascot-color', 'black'); e._settings.set_string('mascot-layout', 'clean'); 'ok'" >/dev/null; sleep 1
ev "$mascot"
ev "$X JSON.stringify({rgb:d.mascot._rgb.map(v=>Math.round(v*255))})"
for s in circle cloud teardrop cube squircle; do ev "$X e._settings.set_string('mascot-shape', '$s'); d.mascot._area.queue_repaint(); 'ok'" >/dev/null; sleep 0.2; done
ev "$X e._settings.set_string('mascot-layout', 'with-stats'); e._settings.set_boolean('mascot-enabled', false); 'ok'" >/dev/null; sleep 1
echo "   mascot off:"; ev "$mascot"
ev "$X e._settings.set_boolean('mascot-enabled', true); 'ok'" >/dev/null; sleep 1
echo "-- 1c: hidden by the screenshot UI -> polling stops; back -> resumes"
ev "$X i.setHidden('screenshot', true); e._applyState(); JSON.stringify({ticking:d.mascot.ticking})"
ev "$X i.setHidden('screenshot', false); e._applyState(); JSON.stringify({ticking:d.mascot.ticking})"
echo "-- 1c2: spark shape turns on its own while shown, stops when hidden"
ev "$X e._settings.set_string('mascot-shape', 'spark'); e._settings.set_string('mascot-color', 'clay'); global._diS = d.mascot._spin; 'ok'" >/dev/null; sleep 1
ev "$X JSON.stringify({shape:d.mascot._shape, spun: Math.round(d.mascot._spin - global._diS) > 0, rgb:d.mascot._rgb.map(v=>Math.round(v*255))})"
: "${SHOTS:=$T/shots}"; mkdir -p "$SHOTS"; gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot -m org.gnome.Shell.Screenshot.ScreenshotArea 810 0 300 40 false "$SHOTS/spark1.png" >/dev/null; sleep 0.6
gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot -m org.gnome.Shell.Screenshot.ScreenshotArea 810 0 300 40 false "$SHOTS/spark2.png" >/dev/null
ev "$X i.setHidden('screenshot', true); e._applyState(); global._diS = d.mascot._spin; 'ok'" >/dev/null; sleep 0.6
ev "$X JSON.stringify({ticking:d.mascot.ticking, stillSpinning: d.mascot._spin !== global._diS})"
ev "$X i.setHidden('screenshot', false); e._applyState(); e._settings.set_string('mascot-shape', 'cloud'); e._settings.set_string('mascot-color', 'teal'); 'ok'" >/dev/null
echo "-- 1c3: pixel critter (default) walks: legs swap while shown"
ev "$X e._settings.reset('mascot-shape'); e._settings.reset('mascot-color'); 'ok'" >/dev/null; sleep 0.5
ev "$X global._diW = []; for (let k = 0; k < 3; k++) global._diW.push(d.mascot._walk); JSON.stringify({shape:d.mascot._shape, rgb:d.mascot._rgb.map(v=>Math.round(v*255))})"
: "${SHOTS:=$T/shots}"; mkdir -p "$SHOTS"
shot() { gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot -m org.gnome.Shell.Screenshot.ScreenshotArea $2 $3 $4 $5 false "$SHOTS/$1.png" >/dev/null; }
shot pixel1 810 0 300 40; sleep 0.35; shot pixel2 810 0 300 40
ev "$X global._diSeen = new Set(); global._diT = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 45, () => { global._diSeen.add(d.mascot._walk < 7); return global._diSeen.size < 2; }); 'ok'" >/dev/null; sleep 1
ev "$X JSON.stringify({bothLegFrames: global._diSeen.size === 2, tilt: Math.round(d.mascot._area.rotation_angle_z)})"
echo "-- 1c4: default idle layout is date + time; widest date still fits the pill"
ev "$X e._settings.reset('mascot-layout'); 'ok'" >/dev/null; sleep 0.8
ev "$X const c=d._compact; c.update('12:59 PM', null, 'Wed 30 Sep'); JSON.stringify({layout:e._settings.get_string('mascot-layout'), date:c._date.visible, cpu:c._cpu.visible, need:Math.round(c.actor.get_preferred_width(-1)[1]), box:d.compactSize[0]-24, iw:Math.round(i.width)})"
shot datetime 810 0 300 40
echo "-- 1d: eyes follow the pointer (left of the bot -> negative x offset)"
ev "$X global._diPtr = (C.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat().create_virtual_device(C.InputDeviceType.POINTER_DEVICE); global._diPtr.notify_absolute_motion(GLib.get_monotonic_time(), 50, 600); 'ok'" >/dev/null; sleep 1
ev "$X JSON.stringify({eyeX: Math.round(d.mascot._eye[0]*10)/10, eyeY: Math.round(d.mascot._eye[1]*10)/10, tilt: Math.round(d.mascot._area.rotation_angle_z)})"
echo "-- 1e: a finished task bounces it (deferred while the task view owns the island)"
task() { gdbus call --session -d io.github.snehangshu2002.DynamicIsland -o /io/github/snehangshu2002/DynamicIsland/Tasks -m io.github.snehangshu2002.DynamicIsland.Tasks.$1 "${@:2}" >/dev/null; }
task Start t1 "make build"; sleep 0.3; task Finish t1 0 30
sleep 0.3; ev "$X JSON.stringify({main:e._displayed()?.view, pending:d.mascot._pendingBounce, ticking:d.mascot.ticking})"
for k in $(seq 40); do r=$(ev "$X String(e._displayed()?.view === 'dashboard' && d.mascot.ticking)"); case $r in *'"true"'*) break ;; esac; sleep 0.15; done
ev "$X JSON.stringify({main:e._displayed()?.view, pending:d.mascot._pendingBounce, hopping:Boolean(d.mascot.actor.get_transition('translation-y'))})"
echo "   OTP copy bounces it too (once the pill is back)"
ev "$X e._views.otp.update({code:'111222', app:'Phone'}); e._extras.noteOtpCopied('111222'); JSON.stringify({pending:d.mascot._pendingBounce || Boolean(d.mascot.actor.get_transition('translation-y'))})"

echo "-- 2: Super+I registered; with the CLI backend it opens the AI tab, typing goes to the entry"
ev "JSON.stringify({keyModes: Main.wm._allowedKeybindings['ai-shortcut'] ?? 0})"
ev "$X GLib.setenv('PATH', '$T/bin:' + GLib.getenv('PATH'), true); e._settings.set_string('ai-backend', 'cli'); 'ok'" >/dev/null; sleep 0.3
key "C.KEY_Super_L, C.KEY_i"; sleep 0.8
ev "$X JSON.stringify({main:e._displayed()?.view, exp:i.expanded, tab:d.tab, grab:Boolean(e._grab), focusIsEntry: global.stage.get_key_focus() === d._ai.entry.clutter_text, hint:d._ai._status.text})"
typeText hi; ev "$X JSON.stringify({entry:d._ai.entry.text, stillAi:d.tab})"
key "C.KEY_Return"; sleep 1.5
ev "$X JSON.stringify({reply:d._ai._replyLabel.text, copyable:d._ai._copyButton.reactive})"
echo "   Super+I again closes it (works under the grab)"
key "C.KEY_Super_L, C.KEY_i"; sleep 0.8
ev "$X JSON.stringify({exp:i.expanded, grab:Boolean(e._grab)})"
echo "   no CLI on PATH -> a clear error, no crash"
ev "$X GLib.setenv('PATH', '/usr/bin:/bin', true); e._extras._ai.ask('x', 'cli', (err, t) => { global._diErr = err; }); String(global._diErr)"

echo "-- 3: web backend: Super+I starts the popup, it is placed under the island; disable kills it"
ev "$X e._settings.set_string('ai-backend', 'web'); 'ok'" >/dev/null; sleep 0.3
key "C.KEY_Super_L, C.KEY_i"; sleep 6
ev "$X JSON.stringify({running:e._extras._ai.popupRunning, pid:e._extras._ai.popupPid > 0})"
ev "$X const w=global.get_window_actors().map(a=>a.meta_window).find(w=>w.get_gtk_application_id()==='io.github.snehangshu2002.DynamicIsland.AiPopup'); JSON.stringify(w ? {title:w.get_title(), above:w.is_above(), frame:[w.get_frame_rect().x, w.get_frame_rect().y, w.get_frame_rect().width, w.get_frame_rect().height], decorated:w.decorated} : null)"
echo "   popup processes now: $(pgrep -fc 'tools/ai-popup.js' || true)"

echo "-- 4: clipboard history records text, skips the copied OTP code, re-copy and delete"
ev "$X e._settings.set_boolean('enable-clipboard-history', true); 'ok'" >/dev/null; sleep 0.3
clip() { ev "imports.gi.St.Clipboard.get_default().set_text(imports.gi.St.ClipboardType.CLIPBOARD, '$1'); 'ok'" >/dev/null; sleep 0.5; }
clip "first snippet"; clip "second snippet"; clip "first snippet"
ev "$X JSON.stringify(e._extras._clips.items.map(c=>c.text))"
ev "$X e._views.otp.update({code:'482913', app:'Phone'}); e._views.otp._copy(); 'copied'" >/dev/null; sleep 0.6
ev "$X JSON.stringify({items:e._extras._clips.items.length, hasCode:e._extras._clips.items.some(c=>c.text==='482913'), recent:d._shelf.recent.actor.visible, rows:d._shelf.recent._list.get_n_children()})"
ev "$X d._shelf.recent._list.get_child_at_index(1).get_child_at_index(0).emit('clicked', 1); 'ok'" >/dev/null; sleep 0.5
ev "const St=imports.gi.St; St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, t) => { global._diClip = t; }); 'ok'" >/dev/null; sleep 0.3
ev "String(global._diClip)"
ev "$X d._shelf.recent._list.get_child_at_index(0).get_child_at_index(2).emit('clicked', 1); JSON.stringify(e._extras._clips.items.map(c=>c.text))"
ev "$X e._settings.set_boolean('enable-clipboard-history', false); JSON.stringify({provider: e._extras._clips, recent:d._shelf.recent.actor.visible})"

echo "-- 5: scratchpad saves (debounced) and loads after re-enable"
ev "$X e._settings.set_boolean('enable-notes', true); 'ok'" >/dev/null; sleep 0.5
ev "$X d._notes.entry.text = 'line one'; d._notes.entry.text = ['line one', 'line two'].join(String.fromCharCode(10)); 'typed'" >/dev/null
echo "   before debounce: $(cat $XDG_DATA_HOME/dynamic-island/scratchpad.txt 2>/dev/null | wc -l) lines"; sleep 1
echo "   after: $(tr '\n' '|' < $XDG_DATA_HOME/dynamic-island/scratchpad.txt)"
ev "$X d._notes.entry.text = 'typed right before disable'; 'ok'" >/dev/null
gnome-extensions disable $U; sleep 0.8
echo "   flushed on disable: $(cat $XDG_DATA_HOME/dynamic-island/scratchpad.txt)"
gnome-extensions enable $U; wait_active; sleep 1.5
ev "$X JSON.stringify({loaded:d._notes.entry.text, tab:d._tabButtons.notes.visible})"
ev "$X e._settings.set_boolean('enable-notes', false); 'ok'" >/dev/null

echo "-- 6: weather off by default (no session); the pill renders given data"
ev "$X JSON.stringify({session: e._extras._weather._session, pill: d._calendar._weather.visible})"
ev "$X d.setWeather({place:'Kolkata', temp:27, high:31, low:22, unit:'°C', label:'Partly cloudy', icon:'weather-few-clouds-symbolic'}); JSON.stringify({pill:d._calendar._weather.visible, text:d._calendar._weatherTemp.text + ' ' + d._calendar._weatherInfo.text})"
ev "$X d.setWeather(null); String(d._calendar._weather.visible)"

echo "-- 7: tab strip fits the dashboard with every tab on"
ev "$X e._settings.set_boolean('enable-clipboard-history', true); e._settings.set_boolean('enable-notes', true); 'ok'" >/dev/null; sleep 0.3
ev "$X JSON.stringify({tabs: d._tabBar.get_children().filter(c=>c.visible).length, need: Math.round(d._tabBar.get_preferred_width(-1)[1]), have: d.expandedSize[0]})"
ev "$X e._settings.set_boolean('enable-clipboard-history', false); e._settings.set_boolean('enable-notes', false); 'ok'" >/dev/null

echo "-- 7b: dashboard size is adjustable; smallest size still fits the calendar"
ev "$X e._settings.set_int('dashboard-width', 440); e._settings.set_int('dashboard-height', 260); e._openDashboard('calendar'); 'ok'" >/dev/null; sleep 1.5
ev "$X JSON.stringify({w:Math.round(i.width), h:Math.round(i.height), size:d.expandedSize, calNeed:Math.round(d._calendar.actor.get_preferred_width(-1)[0]), calHave:Math.round(d._calendar.actor.width)})"
shot dash-small 740 0 440 262
ev "$X e._close(); e._settings.reset('dashboard-width'); e._settings.reset('dashboard-height'); 'ok'" >/dev/null; sleep 1

echo "-- 7c: with two pages (media playing) the page dots don't cover the AI entry row"
python3 "$HERE/fake_mpris.py" alpha "Song A" Playing > $T/alpha.log 2>&1 & MP=$!
sleep 6
ev "$X e._settings.set_string('ai-backend', 'cli'); e._openDashboard('ai'); 'ok'" >/dev/null; sleep 1.5
ev "$X const r=a=>{const [x,y]=a.get_transformed_position(); return [Math.round(x),Math.round(y),Math.round(a.width),Math.round(a.height)];}; const btns=[i._prevPage, ...i._dotRow.get_children().filter(c=>c.visible), i._nextPage].map(r); const row=r(d._ai.entry.get_parent()); const hit=btns.some(([x,y,w,h]) => x < row[0]+row[2] && x+w > row[0] && y < row[1]+row[3] && y+h > row[1]); JSON.stringify({dots:i._dots.visible, row, overlap:hit})"
shot dash-ai 680 0 560 332
ev "$X e._close(); 'ok'" >/dev/null; kill $MP; sleep 1.5

echo "-- 7d: preferences window opens without errors"
gnome-extensions prefs $U; sleep 6
ev "JSON.stringify(global.get_window_actors().map(a=>[a.meta_window.get_title(), a.meta_window.get_gtk_application_id()]))"
grep -i -E "error|exception|typeerror|referenceerror" "$T/session.err" | grep -v -i "atspi\|keyring\|calendar-server" | head -5
ev "global.get_window_actors().map(a=>a.meta_window).filter(w=>/Dynamic/i.test(w.get_title() ?? '')).forEach(w=>w.delete(global.get_current_time())); 'closed'" >/dev/null

echo "-- 7e: setupGroup builds 5 async check rows and cancels cleanly on destroy"
cat > "$T/test_setup.mjs" <<GJS
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {makeRows} from 'file://$PWD/prefs/rows.js';
import {addSetupGroup} from 'file://$PWD/prefs/setupGroup.js';

Adw.init();
const repo = ARGV[0];
const src = Gio.SettingsSchemaSource.new_from_directory(repo + '/schemas', null, false);
const schema = src.lookup('org.gnome.shell.extensions.notchbar', false);
const settings = new Gio.Settings({settings_schema: schema});
const page = new Adw.PreferencesPage();
let grp = null;
const {group} = makeRows(settings);
addSetupGroup(page, settings, repo, {group: (p, t, d) => { grp = group(p, t, d); return grp; }});
const loop = GLib.MainLoop.new(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
    const titles = [];
    const walk = w => {
        if (!w) return;
        if (w instanceof Adw.ActionRow) titles.push([w.title, w.subtitle]);
        for (let c = w.get_first_child(); c; c = c.get_next_sibling()) walk(c);
    };
    walk(grp);
    print(JSON.stringify({rows: titles.length, allResolved: titles.every(([,s])=>s && s!=='Checking…'), details: titles}));
    page.run_dispose();
    loop.quit();
    return GLib.SOURCE_REMOVE;
});
loop.run();
GJS
WAYLAND_DISPLAY=di-nested-$$ GDK_BACKEND=wayland gjs -m "$T/test_setup.mjs" "$PWD"

echo "-- 8: 3 disable/enable cycles: no actors, timers, keybinding or popup left behind"
ev "$X e._settings.set_string('ai-backend', 'web'); e._extras.toggleAi(); global.__m = d.mascot; 'ok'" >/dev/null; sleep 3
for c in 1 2 3; do
  gnome-extensions disable $U; sleep 1
  ev "JSON.stringify({di: Main.layoutManager.uiGroup.get_children().filter(a => (a.style_class ?? '').startsWith('di-')).length, keyModes: Main.wm._allowedKeybindings['ai-shortcut'] ?? 0, mascotTimer: global.__m?._tickId ?? null})"
  echo "   popup processes: $(pgrep -fc 'tools/ai-popup.js' || true)"
  gnome-extensions enable $U; wait_active; sleep 1.5
  ev "$X global.__m = d.mascot; JSON.stringify({keyModes: Main.wm._allowedKeybindings['ai-shortcut'] ?? 0, ticking: d.mascot.ticking})"
done
echo "-- no clipboard or scratchpad text in the log"
grep -c "first snippet\|482913\|line one\|pong" "$LOG" || true
