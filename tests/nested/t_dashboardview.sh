# Dashboard view: layout, tabs, update-in-place, actions, setDetail sequence, destroy.
# The view isn't wired into the extension, so it's imported directly and placed in stand-ins for the island.
U=$UUID
OUT=${DASH_OUT:-/tmp/claude-1000}
J() { tr '\n' ' ' < "$T/$1.js"; }
shot() { gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot -m org.gnome.Shell.Screenshot.ScreenshotArea "$2" "$3" "$4" "$5" false "$OUT/dash-$1.png"; }
gnome-extensions enable $U; wait_active; sleep 1

cat > $T/setup.js <<'EOF'
const {St, GLib, Gio, Clutter} = imports.gi;
globalThis.__calls = [];
globalThis.__St = St;
const D = (...a) => GLib.DateTime.new_local(...a);
globalThis.__data = (o = {}) => {
  const hist = k => Array.from({length: 60}, (_, i) => Math.max(0, Math.min(100, 30 + 25 * Math.sin(i / 5 + k) + (i % 7) * 2)));
  const net = k => Array.from({length: 60}, (_, i) => 200000 + 150000 * Math.sin(i / 4 + k) * (i % 3 + 1));
  return Object.assign({
    time: '1:31 PM', date: 'Wednesday, 9 December', now: GLib.DateTime.new_now_local(), weekStart: 0,
    sysmon: {
      cpu: {percent: 37.4, cores: [12, 55, 91, 33, 78, 5, 64, 20], history: hist(0)},
      mem: {percent: 62, usedBytes: 9.6 * 2 ** 30, totalBytes: 15.4 * 2 ** 30},
      swap: {percent: 18, usedBytes: 0.7 * 2 ** 30, totalBytes: 4 * 2 ** 30},
      net: {rxBytesPerSec: 1.4 * 2 ** 20, txBytesPerSec: 83 * 1024, rxHistory: net(0), txHistory: net(2).map(x => x / 4)},
      disk: {mount: '/', percent: 82, usedBytes: 212 * 2 ** 30, totalBytes: 468 * 2 ** 30},
      load: [0.52, 0.48, 0.4], uptimeSec: 3 * 3600 + 12 * 60 + 5,
      procs: [
        {pid: 1, name: 'gnome-shell', cpuPercent: 12.4, memBytes: 410 * 2 ** 20},
        {pid: 2, name: 'firefox', cpuPercent: 9.1, memBytes: 1.8 * 2 ** 30},
        {pid: 3, name: 'code-insiders-helper-with-a-very-long-name', cpuPercent: 4.0, memBytes: 700 * 2 ** 20},
        {pid: 4, name: 'pipewire', cpuPercent: 1.2, memBytes: 22 * 2 ** 20},
        {pid: 5, name: 'Xwayland', cpuPercent: 0.7, memBytes: 95 * 2 ** 20},
        {pid: 6, name: 'bash', cpuPercent: 0.1, memBytes: 6 * 2 ** 20}]},
    notifications: {dnd: false, items: [
      {id: 'n1', app: 'Messages', title: 'Asha', body: 'Are we still on for dinner tonight? I booked a table at the place near the station for 8 and they said we can have the window seat if we arrive early. Also bring the umbrella, it is supposed to rain after nine and the walk back will be long.', time: Math.floor(Date.now() / 1000) - 300, gicon: new Gio.ThemedIcon({name: 'mail-unread-symbolic'})},
      {id: 'n2', app: 'Files', title: 'Copy finished', body: '3 items copied to Backup', time: Math.floor(Date.now() / 1000) - 4000, gicon: new Gio.ThemedIcon({name: 'folder-symbolic'})},
      {id: 'n3', app: 'Calendar', title: 'Standup in 10 minutes', body: '', time: Math.floor(Date.now() / 1000) - 90000, gicon: null}]},
  }, o);
};
globalThis.__holder = (actor, w, h, x, y, cls) => {
  const bg = new St.Widget({style: 'background-color: #5b6b82;', width: w + 40, height: h + 40}); bg.set_position(x - 20, y - 20);
  const isl = new St.Widget({style_class: 'di-island', layout_manager: new Clutter.BinLayout(), width: w, height: h}); isl.set_position(x, y);
  if (cls) isl.add_style_pseudo_class(cls);
  const bin = new St.Bin({style_class: 'di-island-content', x_expand: true, y_expand: true}); bin.set_child(actor); isl.add_child(bin);
  Main.layoutManager.uiGroup.add_child(bg); Main.layoutManager.uiGroup.add_child(isl);
  return [bg, isl];
};
import('file://' + Main.extensionManager.lookup('notchbar@snehangshu2002.github.io').path + '/ui/views/dashboard/dashboardView.js').then(m => {
  const a = globalThis.__calls;
  const acts = {setDetail: on => a.push('detail:' + on), activate: id => a.push('activate:' + id), dismiss: id => a.push('dismiss:' + id), clearAll: () => a.push('clearAll'), setDnd: on => a.push('dnd:' + on), setProcSort: mode => a.push('sort:' + mode), killProcess: pid => a.push('kill:' + pid), setPowerProfile: p => a.push('power:' + p), toggleCaffeine: () => a.push('caffeine')};
  const v = new m.DashboardView(acts); globalThis.__v = v; globalThis.__chrome = [];
  globalThis.__chrome.push(...__holder(v.compactActor, v.compactSize[0], v.compactSize[1], 100, 20));
  globalThis.__chrome.push(...__holder(v.actor, v.expandedSize[0], v.expandedSize[1], 100, 100, 'expanded'));
  v.update(__data());
  globalThis.__ready = true;
}).catch(e => { globalThis.__err = String(e) + e.stack; });
'queued'
EOF
ev "JSON.stringify(Main.layoutManager.uiGroup.get_children().filter(a=>a.style_class?.startsWith('di-')).length)"
ev "$(J setup)"; sleep 1.5
ev "const v=globalThis.__v; JSON.stringify({compactPref: v.compactActor.get_preferred_width(-1)[1], compactBox: v.compactSize[0]-28})"
ev "String(globalThis.__ready) + (globalThis.__err ?? '')"
state='const v=globalThis.__v; JSON.stringify({tab:v._tab, calls:globalThis.__calls.join(","), tray:v._trayRow.visible, badge:v._badge.visible ? v._badge.text : null})'
ev "$state"
tab() { ev "globalThis.__v._showTab('$1'); 'ok'" >/dev/null; sleep 0.5; }
echo "-- expand on calendar: no setDetail"
ev "globalThis.__v.setExpanded(true); 'ok'" >/dev/null; sleep 0.3
shot compact 80 0 240 72; shot calendar 80 80 600 370; ev "$state"
echo "-- System tab: setDetail(true) once"
tab system; shot system 80 80 600 370; ev "$state"
echo "-- update with changed numbers: labels change, same actors"
ev "const v=globalThis.__v; globalThis.__before = [v._system._ram.value, v._system._procs[0].name, v._notifications._list.get_child_at_index(0)]; const d=__data(); d.sysmon.mem={percent:93, usedBytes:14.3*2**30, totalBytes:15.4*2**30}; d.sysmon.cpu.percent=95; d.time='1:33 PM'; v.update(d); JSON.stringify({ram:v._system._ram.value.text, same:v._system._ram.value===__before[0] && v._system._procs[0].name===__before[1] && v._notifications._list.get_child_at_index(0)===__before[2], time:v._compact._time.text, cpu:v._compact._cpuText.text, ramTone:v._system._ram.bar._tone})"
shot system-hot 80 80 600 370; shot compact-hot 80 0 240 72
ev "globalThis.__v.update(__data()); 'ok'" >/dev/null
echo "-- null-field (basic mode) variant"
ev "const d=__data(); d.sysmon={cpu:{percent:7,cores:null,history:[3,5,7]}, mem:{percent:19,usedBytes:3*2**30,totalBytes:15.4*2**30}, swap:{percent:0,usedBytes:0,totalBytes:0}, net:null, disk:null, load:null, uptimeSec:null, procs:null}; globalThis.__v.update(d); 'ok'" >/dev/null
shot system-null 80 80 600 370
echo "-- GPU row and CPU temperature: shown with data, hidden without"
ev "const v=globalThis.__v; const d=__data(); d.sysmon.gpuPercent=42; d.sysmon.tempC=55.4; v.update(d); const on={gpuRow:v._system._gpu.row.visible, gpu:v._system._gpu.value.text, tempRow:v._system._temp.row.visible, temp:v._system._temp.value.text, cpu:v._system._cpu.value.text}; v.update(__data()); JSON.stringify({on, off:{gpuRow:v._system._gpu.row.visible, tempRow:v._system._temp.row.visible, cpu:v._system._cpu.value.text}})"
ev "const d=__data(); d.sysmon.gpuPercent=42; d.sysmon.tempC=55.4; globalThis.__v.update(d); 'ok'" >/dev/null
shot system-gpu 80 80 600 370
ev "globalThis.__v.update(__data()); 'ok'" >/dev/null
echo "-- wheel on tab bar: forward and back"
ev "const v=globalThis.__v; const C=imports.gi.Clutter; const out=[]; const fake=(dir, d=[0,0]) => ({get_flags:()=>0, get_scroll_direction:()=>dir, get_scroll_delta:()=>d, get_scroll_finish_flags:()=>C.ScrollFinishFlags.NONE}); const ev1=dir=>{ v._onScroll(fake(dir), v._tabBar); out.push(v._tab); }; ev1(C.ScrollDirection.DOWN); ev1(C.ScrollDirection.DOWN); ev1(C.ScrollDirection.DOWN); ev1(C.ScrollDirection.UP); v._onScroll(fake(C.ScrollDirection.SMOOTH, [0,-1.5]), v._tabBar); out.push(v._tab); out.join(',')"
ev "$state"
echo "-- Notifications tab (click via emit)"
ev "globalThis.__v.update(__data()); 'ok'" >/dev/null
ev "const v=globalThis.__v; v._tabButtons.notifications.emit('clicked', 1); 'ok'" >/dev/null; sleep 0.5
shot notifications 80 80 600 370; ev "$state"
ev "const v=globalThis.__v; const rows=v._notifications._list.get_children(); rows[1].get_child_at_index(0).get_child_at_index(0).emit('clicked',1); rows[0].get_child_at_index(0).get_child_at_index(1).emit('clicked',1); v._notifications._clear.emit('clicked',1); v._notifications._dnd.emit('clicked',1); globalThis.__calls.join(',')"
echo "-- DND on and empty state"
ev "const d=__data(); d.notifications={dnd:true, items:[]}; globalThis.__v.update(d); 'ok'" >/dev/null; sleep 0.3
shot notifications-empty 80 80 600 370; ev "$state"
echo "-- tray row: hidden when empty, shown with a child"
ev "const v=globalThis.__v; const b=new __St.Button({label:'tray', style:'color:#fff;padding:2px 8px'}); v.trayBox.add_child(b); globalThis.__trayBtn=b; 'ok'" >/dev/null; sleep 0.3
shot tray 80 80 600 370; ev "$state"
ev "const v=globalThis.__v; v.trayBox.remove_child(globalThis.__trayBtn); globalThis.__trayBtn.destroy(); String(v._trayRow.visible)"
echo "-- setDetail sequence: leave System, back, deactivate, reactivate, collapse"
ev "globalThis.__calls.length = 0; 'cleared'"
tab system; tab system; tab calendar; tab system
ev "const v=globalThis.__v; v.setActive(false); v.setActive(false); v.setActive(true); v.setExpanded(false); v.setExpanded(false); v.setExpanded(true); v._showTab('calendar'); globalThis.__calls.join(',')"
echo "-- month navigation and Today"
ev "const v=globalThis.__v; const c=v._calendar; c._next.emit('clicked',1); c._next.emit('clicked',1); const t=c._title.text; c._todayButton.emit('clicked',1); t + ' -> ' + c._title.text"
ev "const v=globalThis.__v; const c=v._calendar; c._prev.emit('clicked',1); 'ok'" >/dev/null; sleep 0.2
shot calendar-prev 80 80 600 370
ev "const v=globalThis.__v; const d=__data(); d.weekStart=1; v.update(d); v._calendar._todayButton.emit('clicked',1); v._calendar._heads.map(h=>h.text).join('')"
shot calendar-monday 80 80 600 370
echo "-- System tab with the tray row showing (tightest layout)"
ev "const v=globalThis.__v; v._showTab('system'); const b=new __St.Button({label:'tray', style:'color:#fff;padding:2px 8px'}); v.trayBox.add_child(b); globalThis.__trayBtn=b; 'ok'" >/dev/null; sleep 0.3
shot system-tray 80 80 600 370
ev "const v=globalThis.__v; v.trayBox.remove_child(globalThis.__trayBtn); globalThis.__trayBtn.destroy(); String(v._trayRow.visible)"
echo "-- many cores (24) and 24 h time"
ev "const v=globalThis.__v; v._showTab('system'); const d=__data(); d.sysmon.cpu.cores=Array.from({length:24},(_, i)=>(i*17)%100); d.time='13:31'; v.update(d); 'ok'" >/dev/null
shot system-24 80 80 600 370
echo "-- Reminders tab (optional): hidden until enabled, rows from setTodos, tick leaves a struck row"
ev "const v=globalThis.__v; const before=v._tabButtons.reminders.visible; v.setTabEnabled('reminders', true); v.setTodos([{id:1,text:'Buy milk',done:false,created:0},{id:2,text:'Call the dentist about the appointment next week, and ask about the invoice',done:false,created:0}]); v._showTab('reminders'); JSON.stringify({before, after:v._tabButtons.reminders.visible, rows:v._reminders._rows.size, count:v._reminders._count.text})"
sleep 0.3; shot reminders 80 80 600 370
ev "const v=globalThis.__v; v._reminders._rows.get(1).get_child_at_index(0).emit('clicked',1); JSON.stringify({leaving:[...v._reminders._leaving]})"
ev "const v=globalThis.__v; v.setTabEnabled('reminders', false); v.setTodos([]); v._showTab('system'); v._tab"
echo "-- Phase 4: SystemTab sort headers, 2-click kill confirm, power profile pill, caffeine dot"
ev "globalThis.__calls.length = 0; const v=globalThis.__v; const s=v._system; const d=__data(); d.sysmon.procs=[{pid:1,name:'systemd',cpuPercent:1.0,memBytes:100e6,own:false},{pid:10,name:'gnome-shell',cpuPercent:12.4,memBytes:410e6,own:false},{pid:4242,name:'my-worker',cpuPercent:5.0,memBytes:200e6,own:true},{pid:2,name:'firefox',cpuPercent:9.1,memBytes:1800e6,own:false}]; v.update(d); const initHead=[s._cpuHead.label, s._memHead.label, s._procs[0].name.text]; s._memHead.emit('clicked',1); const afterMem=[s._cpuHead.label, s._memHead.label, s._procs[0].name.text]; s._cpuHead.emit('clicked',1); const afterCpu=[s._cpuHead.label, s._memHead.label, s._procs[0].name.text]; JSON.stringify({initHead, afterMem, afterCpu, calls:globalThis.__calls.join(',')})"
ev "globalThis.__calls.length = 0; const s=globalThis.__v._system; const rShell=s._procs.find(e=>e.proc?.pid===10); const rOwn=s._procs.find(e=>e.proc?.pid===4242); rShell.row.hover=true; s._syncKillRow(rShell); const shellVis=rShell.kill.visible; rOwn.row.hover=true; s._syncKillRow(rOwn); const ownVis=rOwn.kill.visible; const l1=rOwn.kill.label; rOwn.kill.emit('clicked',1); const armed=[rOwn.kill.label, rOwn.kill.has_style_class_name('di-dash-proc-kill-confirm')]; rOwn.kill.emit('clicked',1); JSON.stringify({shellVis, ownVis, l1, armed, afterSecondClick:rOwn.kill.label, calls:globalThis.__calls.join(',')})"
ev "globalThis.__calls.length = 0; const v=globalThis.__v; const s=v._system; v.setPowerProfile({available:false,activeProfile:null,profiles:[]}); const hidden=s._powerBox.visible; v.setPowerProfile({available:true,activeProfile:'balanced',profiles:['power-saver','balanced','performance']}); const shown=s._powerBox.visible; const balActive=s._powerBtns.get('balanced').has_style_class_name('di-dash-power-active'); s._powerBtns.get('performance').emit('clicked',1); v.setCaffeine({active:false}); const dotOff=v._compact._caffeineDot.visible; v.setCaffeine({active:true,manual:true,autoTask:false}); const dotOn=v._compact._caffeineDot.visible; const btnOn=s._caffeineBtn.has_style_class_name('di-dash-caffeine-active'); s._caffeineBtn.emit('clicked',1); JSON.stringify({hidden, shown, balActive, dotOff, dotOn, btnOn, calls:globalThis.__calls.join(',')})"
echo "-- destroy: no actors left, detail released"
ev "globalThis.__calls.length = 0; 'ok'" >/dev/null
ev "const v=globalThis.__v; v.destroy(); v.destroy(); __chrome.forEach(a=>a.destroy()); JSON.stringify({calls:globalThis.__calls.join(','), actorGone:!v.actor.get_stage?.() })"
ev "JSON.stringify(Main.layoutManager.uiGroup.get_children().filter(a=>a.style_class?.startsWith('di-')).length)"
sleep 0.5
echo "-- Phase 4: live CaffeineProvider task inhibit + disable uninhibit"
python3 - <<'PY' > $T/sm.log 2>&1 & SM=$!
from gi.repository import Gio, GLib
XML = '<node><interface name="org.gnome.SessionManager"><method name="Inhibit"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="u" direction="out"/></method><method name="Uninhibit"><arg type="u" direction="in"/></method></interface></node>'
node = Gio.DBusNodeInfo.new_for_xml(XML)
def call(conn, sender, path, iface, name, params, inv):
    if name == 'Inhibit':
        print('SM INHIBIT', params.unpack(), flush=True)
        inv.return_value(GLib.Variant('(u)', (77,)))
    elif name == 'Uninhibit':
        print('SM UNINHIBIT', params.unpack(), flush=True)
        inv.return_value(None)
Gio.bus_own_name(Gio.BusType.SESSION, 'org.gnome.SessionManager', Gio.BusNameOwnerFlags.NONE,
                 lambda c, n: c.register_object('/org/gnome/SessionManager', node.interfaces[0], call, None, None),
                 None, None)
GLib.MainLoop().run()
PY
sleep 0.6
ev "const e=Main.extensionManager.lookup('$U').stateObj; e._settings.set_boolean('caffeine-during-tasks', true); 'ok'"
gdbus call --session -d io.github.snehangshu2002.DynamicIsland -o /io/github/snehangshu2002/DynamicIsland/Tasks -m io.github.snehangshu2002.DynamicIsland.Tasks.Start caf1 "long build" >/dev/null
sleep 0.6
ev "const e=Main.extensionManager.lookup('$U').stateObj; JSON.stringify({caf:e._caffeine.getState(), dot:e._views.dashboard._compact._caffeineDot.visible})"
gnome-extensions disable $U; sleep 0.6
echo "-- screen lock: suspend-only inhibit (flags 4) carried over, released on unlock"
gnome-extensions enable $U; sleep 1
ev "const e=Main.extensionManager.lookup('$U').stateObj; e._caffeine.setManual(true); 'ok'"
sleep 0.4
# A real lock pushes the unlock-dialog mode and GNOME disables the extension; fake only isLocked.
ev "Object.defineProperty(Main.sessionMode, 'isLocked', {value: true, configurable: true}); const e=Main.extensionManager.lookup('$U').stateObj; e.disable(); 'ok'"
sleep 0.4
ev "delete Main.sessionMode.isLocked; const e=Main.extensionManager.lookup('$U').stateObj; e.enable(); JSON.stringify(e._caffeine.getState())"
sleep 0.4
ev "const e=Main.extensionManager.lookup('$U').stateObj; e._caffeine.setManual(false); 'ok'"
sleep 0.4
cat $T/sm.log
kill $SM 2>/dev/null; wait $SM 2>/dev/null || true
echo "-- no JS errors in the shell log"; grep -c -E "JS ERROR|TypeError|ReferenceError" $LOG
