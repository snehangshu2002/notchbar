# Task view: compact spinner + elapsed while running, click for details, success/failure flash.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const v=e._views?.task;'
call() { gdbus call --session -d io.github.snehangshu2002.DynamicIsland -o /io/github/snehangshu2002/DynamicIsland/Tasks -m io.github.snehangshu2002.DynamicIsland.Tasks.$1 "${@:2}" >/dev/null; }
state="$X const c=e._island._content.get_child(); JSON.stringify({exp:e._island.expanded, w:e._island.width, h:e._island.height, child:c?.style_class ?? null, elapsed:v._compactElapsed.text, cmd:v._command.text, detail:v._detail.text, bar:v._bar.visible ? Math.round(v._fill.scale_x*100)/100 : null, icon:v._iconBin.get_child() === v._spinner ? 'spinner' : v._statusIcon.icon_name, cls:['di-task-success','di-task-failure'].filter(k=>v.actor.has_style_class_name(k)), tick:v._tickId>0, spin:v._compactSpinner._isPlaying ?? v._compactSpinner._playing ?? !!v._compactSpinner.get_content?.()})"
gnome-extensions enable $U; wait_active; sleep 1
ev "$X e._settings.set_int('task-threshold-sec', 1); 'ok'"
echo "-- running: compact spinner + elapsed"; call Start t1 "cargo build --release"; sleep 3.3; ev "$state"
echo "-- click: details"; ev "$X e._onIslandClicked(); 'ok'"; call Progress t1 0.6; sleep 0.6; ev "$state"
echo "-- success flash (auto-expand)"; call Finish t1 0 125; sleep 0.6; ev "$state"
sleep 4; echo "-- flash gone: idle, ticking stopped"; ev "$state"
echo "-- failure flash"; call Start t2 "npm test"; sleep 1.3; call Finish t2 1 3725; sleep 0.6; ev "$state"
echo "-- OSD interrupts failure? no: task finished outranks OSD -> GNOME OSD"; ev "$X const Gio=imports.gi.Gio; $OSD(new Gio.ThemedIcon({name:'audio-volume-high-symbolic'}), null, 0.5, 1); JSON.stringify([e._displayed().id, Main.osdWindowManager._osdWindows.map(w=>w.visible)])"
echo "-- running task outranks media"
python3 "$HERE/fake_mpris.py" alpha "Song A" Playing > $T/alpha.log 2>&1 & A=$!
sleep 8.5; ev "$X e._displayed().id"; call Start t3 "make"; sleep 1.3; ev "$X e._displayed().id + ' ' + e._island._content.get_child()?.style_class"
call Finish t3 0 1.3; sleep 4.5; ev "$X e._displayed().id + ' ' + e._island._content.get_child()?.style_class"; kill $A
echo "-- disable while running"; call Start t4 "long"; sleep 1.3; ev "$state"; gnome-extensions disable $U; sleep 0.5
ev 'JSON.stringify(Main.layoutManager.uiGroup.get_children().filter(a => a.style_class === "di-island").length)'
gnome-extensions enable $U; wait_active; sleep 0.5; ev "$X e._settings.get_int('task-threshold-sec')"; call Start t5 "again"; sleep 1.5; ev "$state"
call Finish t5 0 1.5; sleep 4.5

echo "-- multi-task +N compact badge & compactSize"
call Start m1 "cargo check"; sleep 0.5
ev "$X JSON.stringify({badgeVis:v._compactBadge.visible, size:v.compactSize, focusVis:v._focusBtn.visible})"
call Start m2 "cargo clippy"; sleep 0.6
ev "$X JSON.stringify({badgeVis:v._compactBadge.visible, badgeText:v._compactBadge.text, size:v.compactSize, w:Math.round(e._island.width)})"
call Finish m1 0 1.5; sleep 4.5
ev "$X JSON.stringify({afterOneFin:v._compactBadge.visible, size:v.compactSize})"
call Finish m2 0 1.5; sleep 4.5

echo "-- focus button label, visibility, click -> focusTask + collapse"
WAYLAND_DISPLAY=di-nested-$$ GDK_BACKEND=wayland python3 -c "
import subprocess, gi
gi.require_version('Gtk', '4.0')
from gi.repository import Gtk
def on_act(app):
    w = Gtk.ApplicationWindow(application=app, title='di-tv-win')
    w.present()
    subprocess.Popen(['gdbus','call','--session','-d','io.github.snehangshu2002.DynamicIsland','-o','/io/github/snehangshu2002/DynamicIsland/Tasks','-m','io.github.snehangshu2002.DynamicIsland.Tasks.Start','fw2','npm run dev'])
app = Gtk.Application(application_id='io.github.di.TvWin')
app.connect('activate', on_act)
app.run(None)
" >$T/tvwin.log 2>&1 & W=$!
sleep 2
ev "$X e._onIslandClicked(); 'ok'" >/dev/null; sleep 0.6
ev "$X JSON.stringify({exp:e._island.expanded, focusVis:v._focusBtn.visible, focusLabel:v._focusBtn.label})"
ev "$X v._focusBtn.emit('clicked', 1); 'ok'" >/dev/null; sleep 0.6
ev "$X JSON.stringify({expAfterClick:e._island.expanded, activePid:global.display.focus_window?.get_pid?.()===$W})"
call Finish fw2 0 1.5; sleep 0.6
ev "$X JSON.stringify({finExp:e._island.expanded, finFocusVis:v._focusBtn.visible, finFocusLabel:v._focusBtn.label})"
kill $W 2>/dev/null; wait $W 2>/dev/null; sleep 4.5
