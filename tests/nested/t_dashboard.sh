# Dashboard wired into the island: idle pill, real clicks open/keep/close it, System tab turns
# on detailed sampling, tray icons move in and back, clock hides, no dashboard pill beside media,
# disable with icons in the tray puts them back alive.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const C=imports.gi.Clutter; const i=e._island; const v=e._views?.dashboard;'
state="$X JSON.stringify({main:e._displayed()?.view ?? null, exp:i.expanded, w:Math.round(i.width), h:Math.round(i.height), reactive:i.reactive, time:v._compact._time.text, cpu:v._compact._cpuText.text, ram:v._compact._ramText.text, tab:v._tab, detail:v._detail, sysDetail: JSON.stringify({provDetail: e._dashboard?._sysmon?._detail, cores: e._dashboard?._data.sysmon?.cores?.length ?? null, procs: e._dashboard?._data.sysmon?.procs?.length ?? null})})"
# Real pointer input through a virtual device (moves first, then clicks, like a person).
dev="$X global._diDev = (C.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat().create_virtual_device(C.InputDeviceType.POINTER_DEVICE); 'ok'"
clickAt() { ev "$X const t=GLib.get_monotonic_time(); global._diDev.notify_absolute_motion(t, $1, $2); 'ok'" >/dev/null; sleep 0.3; ev "$X const t=GLib.get_monotonic_time(); global._diDev.notify_button(t, C.BUTTON_PRIMARY, C.ButtonState.PRESSED); global._diDev.notify_button(t+1000, C.BUTTON_PRIMARY, C.ButtonState.RELEASED); 'ok'" >/dev/null; sleep 0.8; }
centre="$X const [x,y]=i.get_transformed_position(); JSON.stringify([Math.round(x+i.width/2), Math.round(y+i.height/2)])"
xy() { ev "$centre" | grep -o '\[[0-9]*,[0-9]*\]' | tr -d '[]' | tr ',' ' '; }
right="$X JSON.stringify(Main.panel._rightBox.get_children().map(c => c.get_first_child()?.constructor?.name ?? c.constructor.name))"
tray="$X JSON.stringify(v.trayBox.get_children().map(c => c.get_first_child()?.constructor?.name ?? c.constructor.name))"
gnome-extensions enable $U; wait_active; sleep 3; ev "$dev" >/dev/null

echo "-- idle pill: dashboard compact with time, CPU, RAM"; ev "$state"
echo "-- real click opens the dashboard"; clickAt $(xy); ev "$state"
echo "-- click inside the dashboard (calendar side) keeps it open"
ev "$X const [x,y]=i.get_transformed_position(); global._p=[Math.round(x+120), Math.round(y+200)]; 'ok'" >/dev/null
clickAt $(ev "$X global._p.join(' ')" | grep -o "[0-9]* [0-9]*"); ev "$state"
echo "-- real click on System tab switches to it and turns on detailed sampling"
ev "$X const b=v._tabButtons.system; const [x,y]=b.get_transformed_position(); global._p=[Math.round(x+b.width/2), Math.round(y+b.height/2)]; 'ok'" >/dev/null
clickAt $(ev "$X global._p.join(' ')" | grep -o "[0-9]* [0-9]*"); sleep 2.5; ev "$state"
echo "-- click outside closes it and stops detailed sampling"; clickAt 200 600; sleep 2.2; ev "$state"

echo "-- tray: add a fake indicator, then move tray icons into the island"
ev "$X const PM=imports.ui.panelMenu; 'x'" >/dev/null
ev "(async () => { const PM=await import('resource:///org/gnome/shell/ui/panelMenu.js'); const St=imports.gi.St; const b=new PM.Button(0.5, 'di-fake'); b.add_child(new St.Icon({icon_name:'edit-paste-symbolic', style_class:'system-status-icon'})); b.menu.addAction('Item', () => {}); Main.panel.addToStatusArea('di-fake', b, 0, 'right'); })(); 'ok'" >/dev/null; sleep 0.5
echo "   right box before:"; ev "$right"
ev "$X e._settings.set_boolean('tweak-tray-in-island', true); 'ok'" >/dev/null; sleep 0.5
echo "   right box after:"; ev "$right"; echo "   tray:"; ev "$tray"
echo "-- an indicator added later follows into the tray"
ev "(async () => { const PM=await import('resource:///org/gnome/shell/ui/panelMenu.js'); const St=imports.gi.St; const b=new PM.Button(0.5, 'di-late'); b.add_child(new St.Icon({icon_name:'weather-clear-symbolic', style_class:'system-status-icon'})); Main.panel.addToStatusArea('di-late', b, 0, 'right'); })(); 'ok'" >/dev/null; sleep 0.6
ev "$tray"
echo "-- the fake indicator's menu opens from the tray"
ev "$X i.set_reactive(true); e._userExpanded=true; e._applyState(); 'ok'" >/dev/null; sleep 0.6
ev "$X const b=Main.panel.statusArea['di-fake']; b.menu.open(); const r=String(b.menu.isOpen); b.menu.close(); r"
ev "$X e._userExpanded=false; e._applyState(); 'ok'" >/dev/null

echo "-- hide clock"
ev "$X e._settings.set_boolean('tweak-hide-clock', true); 'ok'" >/dev/null; sleep 0.3
ev "String(Main.panel.statusArea.dateMenu.container.visible)"

echo "-- media playing: media takes the island, no dashboard pill beside it (expect sec:false, splitShown:false)"
python3 "$HERE/fake_mpris.py" alpha "Song A" Playing > $T/alpha.log 2>&1 & A=$!
sleep 6.5; ev "$X JSON.stringify({main:e._displayed()?.view, sec: i.secondaryContent === v.compactActor, splitShown: i.secondaryActor.shown})"
kill $A; sleep 1.5; ev "$state"

echo "-- disable with icons in the tray: they go back to the top bar, alive"
gnome-extensions disable $U; sleep 0.8
ev "JSON.stringify({right: Main.panel._rightBox.get_children().length, fake: !!Main.panel.statusArea['di-fake'] && Main.panel._rightBox.contains(Main.panel.statusArea['di-fake'].container), late: !!Main.panel.statusArea['di-late'] && Main.panel._rightBox.contains(Main.panel.statusArea['di-late'].container), clock: Main.panel.statusArea.dateMenu.container.visible, islands: Main.layoutManager.uiGroup.get_children().filter(a => a.style_class?.startsWith('di-island')).length})"
echo "-- re-enable: tray and clock tweaks re-apply"
gnome-extensions enable $U; wait_active; sleep 1.5
ev "$right"; ev "$tray"; ev "String(Main.panel.statusArea.dateMenu.container.visible)"
ev "$state"
