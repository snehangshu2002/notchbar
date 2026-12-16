# Hardware notch wrapping: symmetric compact wings, vertical expanded inset, pill shift, and restore on off.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const i=e._island; const d=e._views.dashboard;'
state="$X const mon=Main.layoutManager.primaryMonitor; const notchW=i.activeNotch.width; const notchH=i.activeNotch.height; const wrapW=i.wrapNotchWidth; const nL=Math.round(mon.x+(mon.width-wrapW)/2); const nR=nL+wrapW; const [cX,cY]=i._contentBox.get_transformed_position(); const cbox=d._compact._box; const [lX]=cbox.left.get_transformed_position(); const lR=lX+cbox.left.width; const [rX]=cbox.right.get_transformed_position(); JSON.stringify({style:e._settings.get_string('island-style'), mode:e._settings.get_string('hardware-notch-mode'), exp:i.expanded, y:Math.round(i.y-mon.y), w:Math.round(i.width), h:Math.round(i.height), notchW, notchH, wrapW, topInset:i._topInset, relContentY:Math.round(cY-i.y), compactSize:d.compactSize, leftClearsNotch:wrapW>0 ? lR<=nL : null, rightClearsNotch:wrapW>0 ? rX>=nR : null, compactW:e._views.media.compactSize[0], taskW:e._views.task.compactSize[0], timerW:e._views.timer.compactSize[0], voiceW:e._views.voice.compactSize[0]})"

gnome-extensions enable $U; wait_active; sleep 1.5

echo "-- enable manual hardware notch (200x38) in notch mode"
ev "$X e._settings.set_string('island-style', 'notch'); e._settings.set_string('hardware-notch-mode', 'on'); e._settings.set_int('hardware-notch-width', 200); e._settings.set_int('hardware-notch-height', 38); 'ok'" >/dev/null
sleep 0.8; ev "$state"

echo "-- localized longer date widens wings dynamically without clipping"
ev "$X const before=d.compactSize[0]; d._compact.update('12:59 PM', null, 'Mittwoch, 30. Sept.'); e._applyState(); JSON.stringify({before, after:d.compactSize[0], grew:d.compactSize[0]>before})"

echo "-- expanded dashboard stays y=0 and pushes content below 38px notch"
ev "$X e._onIslandClicked(null); 'ok'" >/dev/null; sleep 0.8; ev "$state"
ev "$X e._close(); 'ok'" >/dev/null; sleep 0.8

echo "-- pill mode shifts below 38px notch + top-margin without compact wings"
ev "$X e._settings.set_string('island-style', 'pill'); e._settings.set_int('top-margin', 6); 'ok'" >/dev/null
sleep 0.8; ev "$state"

echo "-- hardware-notch-mode=off restores standard compact dimensions"
ev "$X e._settings.set_string('island-style', 'notch'); e._settings.set_string('hardware-notch-mode', 'off'); 'ok'" >/dev/null
sleep 0.8; ev "$state"

echo "-- reset hardware notch settings"
ev "$X e._settings.reset('hardware-notch-mode'); e._settings.reset('hardware-notch-width'); e._settings.reset('hardware-notch-height'); e._settings.reset('island-style'); e._settings.reset('top-margin'); 'ok'" >/dev/null
