# Tasks D-Bus service: threshold, progress, success/failure flash, short tasks ignored, cleanup.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj;'
call() { gdbus call --session -d io.github.snehangshu2002.DynamicIsland -o /io/github/snehangshu2002/DynamicIsland/Tasks -m io.github.snehangshu2002.DynamicIsland.Tasks.$1 "${@:2}"; }
tasks="$X JSON.stringify(e._queue.all.filter(a=>a.source==='tasks').map(a=>[a.id, a.priority, a.data.state, a.data.command, a.data.progress ?? null, a.data.exitCode ?? null, a.data.durationSec ?? null, a.sticky]))"
gnome-extensions enable $U; wait_active; sleep 1
ev "$X e._settings.set_int('task-threshold-sec', 1); 'threshold=1s'"
echo "-- bus name owned"; gdbus call --session -d org.freedesktop.DBus -o /org/freedesktop/DBus -m org.freedesktop.DBus.NameHasOwner io.github.snehangshu2002.DynamicIsland
echo "-- start: shown at once (clients wait the threshold themselves)"; call Start t1 "make -j8 build"; ev "$tasks"
sleep 1.4; echo "-- after threshold: running"; ev "$tasks"
echo "-- progress 0.42"; call Progress t1 0.42; ev "$tasks"
echo "-- finish ok after 2.5s"; call Finish t1 0 2.5; ev "$tasks"
sleep 4.5; echo "-- success flash gone after 4s"; ev "$tasks"
echo "-- short task (0.2s) ignored"; call Start t2 "ls"; call Finish t2 0 0.2; sleep 1.3; ev "$tasks"
echo "-- failure"; call Start t3 "pytest"; sleep 1.3; call Finish t3 2 1.3; ev "$tasks"
echo "-- unknown id / bad input are harmless"; call Progress nope 0.5; call Finish nope 1 9; call Start "" "x"; call Progress t3 nan 2>&1 | head -1; ev "$tasks"
echo "-- long command truncated"; call Start t4 "$(printf 'x%.0s' $(seq 300))"; sleep 1.3; ev "$X String(e._queue.all.find(a=>a.id==='task:t4').data.command.length)"
echo "-- via org.gnome.Shell too"; gdbus call --session -d org.gnome.Shell -o /io/github/snehangshu2002/DynamicIsland/Tasks -m io.github.snehangshu2002.DynamicIsland.Tasks.Start t5 "via-shell"; sleep 1.3; ev "$X String(!!e._queue.all.find(a=>a.id==='task:t5'))"
echo "-- disable with pending timer + running tasks"; call Start t6 "pending"; gnome-extensions disable $U; sleep 1.5
gdbus call --session -d org.freedesktop.DBus -o /org/freedesktop/DBus -m org.freedesktop.DBus.NameHasOwner io.github.snehangshu2002.DynamicIsland
call Start t7 x 2>&1 | head -1
gnome-extensions enable $U; wait_active; sleep 0.5; ev "$tasks"; call Start t8 "again"; sleep 1.3; ev "$tasks"
call Finish t8 0 1.3; sleep 4.5

echo "-- StartAsync fields & runningCount across concurrent tasks"
call Start c1 "build-one"; call Start c2 "build-two"; sleep 0.3
ev "$X JSON.stringify(e._queue.all.filter(a=>a.source==='tasks').map(a=>[a.id, a.data.runningCount, a.data.canFocus, a.data.terminal]))"
call Finish c1 0 1.5; sleep 0.2
ev "$X JSON.stringify(e._queue.all.filter(a=>a.source==='tasks').map(a=>[a.id, a.data.state, a.data.runningCount]))"
call Finish c2 0 1.5; sleep 4.5

echo "-- focusTask(id) false without matching window"
call Start f0 "no-win"; sleep 0.3
ev "$X JSON.stringify({canFocus: e._queue.get('task:f0')?.data.canFocus, focused: e._tasks.focusTask('f0')})"
call Finish f0 0 1.5; sleep 4.5

echo "-- canFocus true + focusTask(id) with real Wayland window ancestor"
WAYLAND_DISPLAY=di-nested-$$ GDK_BACKEND=wayland python3 -c "
import subprocess, gi
gi.require_version('Gtk', '4.0')
from gi.repository import Gtk
def on_act(app):
    w = Gtk.ApplicationWindow(application=app, title='di-task-win')
    w.present()
    subprocess.Popen(['gdbus','call','--session','-d','io.github.snehangshu2002.DynamicIsland','-o','/io/github/snehangshu2002/DynamicIsland/Tasks','-m','io.github.snehangshu2002.DynamicIsland.Tasks.Start','fw1','make test'])
app = Gtk.Application(application_id='io.github.di.TaskWin')
app.connect('activate', on_act)
app.run(None)
" >$T/taskwin.log 2>&1 & W=$!
sleep 2
ev "$X JSON.stringify({canFocus: e._queue.get('task:fw1')?.data.canFocus, focused: e._tasks.focusTask('fw1'), activePid: global.display.focus_window?.get_pid?.() === $W})"
call Finish fw1 0 1.5; sleep 0.3
ev "$X JSON.stringify({finCanFocus: e._queue.get('task:fw1')?.data.canFocus, finFocused: e._tasks.focusTask('fw1')})"
kill $W 2>/dev/null; wait $W 2>/dev/null; sleep 4.5
ev "$X JSON.stringify({afterWinClosed: e._tasks.focusTask('fw1')})"

echo "-- getHistory() ring buffer (10 max, newest-first)"
for i in $(seq 1 12); do
  call Start "h$i" "cmd-$i" >/dev/null
  call Finish "h$i" $((i % 2)) 1.2 >/dev/null
done
ev "$X const h=e._tasks.getHistory(); JSON.stringify({len:h.length, first:h[0].id, firstState:h[0].state, firstExit:h[0].exitCode, last:h[h.length-1].id, keys:Object.keys(h[0]).sort(), hasInternal:'_task' in h[0]})"

echo "-- disable clears history"
gnome-extensions disable $U; sleep 0.5; gnome-extensions enable $U; wait_active; sleep 0.5
ev "$X JSON.stringify({historyAfterRestart: e._tasks.getHistory().length})"
