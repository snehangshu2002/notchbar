# Trackpad swipes (smooth scroll events) and clipboard images.
# One swipe = one step: on the island it swaps once (no swap-and-back), sideways in the
# opened dashboard it moves one tab (also over a scrolling list), vertical over the tab bar
# moves one tab. Clipboard history keeps a copied PNG, shows a thumbnail, re-copies it.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const C=imports.gi.Clutter; const i=e._island; const d=e._views?.dashboard;'
state="$X JSON.stringify({main:e._displayed()?.view, exp:i.expanded, tab:d._tab})"
dev="$X global._diDev = (C.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat().create_virtual_device(C.InputDeviceType.POINTER_DEVICE); 'ok'"
posOf() { ev "$X const a=$1; const [x,y]=a.get_transformed_position(); JSON.stringify([Math.round(x+a.width/2), Math.round(y+a.height/2)])" | grep -o '\[[0-9]*,[0-9]*\]' | tr -d '[]' | tr ',' ' '; }
moveTo() { ev "$X global._diDev.notify_absolute_motion(GLib.get_monotonic_time(), $1, $2); 'ok'" >/dev/null; sleep 0.3; }
# swipe DX DY (pixels, like libinput; Clutter divides by 10): 15 small events (like a touchpad), then the finger-lift event.
swipe() { ev "$X const t=GLib.get_monotonic_time(); for (let k=0;k<15;k++) global._diDev.notify_scroll_continuous(t+k*8000, $1, $2, C.ScrollSource.FINGER, C.ScrollFinishFlags.NONE); global._diDev.notify_scroll_continuous(t+130000, 0, 0, C.ScrollSource.FINGER, C.ScrollFinishFlags.HORIZONTAL | C.ScrollFinishFlags.VERTICAL); 'ok'" >/dev/null; sleep 0.8; }

gnome-extensions enable $U; wait_active; sleep 2; ev "$dev" >/dev/null
ev "$X e._settings.set_boolean('scroll-volume', false); e._settings.set_boolean('enable-clipboard-history', true); 'ok'" >/dev/null; sleep 0.3
python3 "$HERE/fake_mpris.py" alpha "Song A" Playing > $T/alpha.log 2>&1 & A=$!
sleep 6.5
echo "-- open media; one sideways swipe swaps once to the dashboard (not back)"
ev "$X e._userExpanded=true; e._applyState(); 'ok'" >/dev/null; sleep 1
moveTo $(posOf i); swipe 6 0.5; ev "$state"; sleep 1.2
echo "-- sideways swipe inside the dashboard: one tab right, then one back (calendar -> system -> calendar)"
moveTo $(posOf "d.actor"); ev "$X const [x,y]=d.actor.get_transformed_position(); String(d.actor.contains(global.stage.get_actor_at_pos(C.PickMode.REACTIVE, x+d.actor.width/2, y+d.actor.height/2)))"; swipe 6 0; ev "$state"; swipe -6 0; ev "$state"
echo "-- sideways swipe over the notifications list still moves a tab"
ev "$X d._showTab('notifications'); 'ok'" >/dev/null; sleep 0.3
moveTo $(posOf "d._notifications.actor"); swipe 6 0; ev "$state"
echo "-- vertical swipe over the tab bar moves one tab back"
moveTo $(posOf "d._tabBar"); swipe 0 -6; ev "$state"
echo "-- tiny jitter does nothing"; swipe 0.3 0.3; ev "$state"
echo "-- scroll-volume ON, compact: vertical swipe changes volume in several steps, no swap"
ev "$X e._close?.(); e._userExpanded=false; e._applyState(); e._settings.set_boolean('scroll-volume', true); 'ok'" >/dev/null; sleep 1
ev "$X let n=0; const o=e._adjustVolume.bind(e); e._adjustVolume=v=>{n++;}; global._diVol=()=>n; 'ok'" >/dev/null
before=$(ev "$state"); moveTo $(posOf i); swipe 0 6; echo "   volume steps: $(ev 'String(global._diVol())')"; echo "   before $before"; echo "   after  $(ev "$state")"
ev "$X delete e._adjustVolume; e._settings.set_boolean('scroll-volume', false); 'ok'" >/dev/null

echo "-- clipboard: a copied PNG is kept as an image item with a thumbnail"
png='iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=='
ev "$X const St=imports.gi.St; St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'image/png', new GLib.Bytes(GLib.base64_decode('$png'))); 'ok'" >/dev/null; sleep 0.6
ev "$X const c=e._extras._clips.items; JSON.stringify(c.map(x=>({kind:x.kind, mime:x.mime, size:x.size})))"
ev "$X const tile=d._shelf.recent._tiles[0]?.actor; JSON.stringify({tile: tile?.style_class, thumb: tile?.child?.style_class, rows: d._shelf.recent._list.get_n_children()})"
echo "-- same image again stays one item; text then image keeps both"
ev "$X const St=imports.gi.St; St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'image/png', new GLib.Bytes(GLib.base64_decode('$png'))); 'ok'" >/dev/null; sleep 0.6
ev "$X const St=imports.gi.St; St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'hello'); 'ok'" >/dev/null; sleep 0.6
ev "$X JSON.stringify(e._extras._clips.items.map(x=>x.kind))"
echo "-- clicking the image tile puts the PNG back on the clipboard"
ev "$X d._shelf.recent._tiles[0].actor.emit('clicked', 1); 'ok'" >/dev/null; sleep 0.5
ev "const St=imports.gi.St; St.Clipboard.get_default().get_content(St.ClipboardType.CLIPBOARD, 'image/png', (_c, b) => { global._diImg = b?.get_size(); }); 'ok'" >/dev/null; sleep 0.4
ev "String(global._diImg)"
ev "$X JSON.stringify(e._extras._clips.items.map(x=>x.kind))"

kill $A; sleep 1
for n in 1 2; do gnome-extensions disable $U; sleep 0.5; gnome-extensions enable $U; wait_active; sleep 1; done
gnome-extensions disable $U; sleep 0.5; ev "String(Main.layoutManager.uiGroup.get_children().filter(a => a.style_class?.startsWith('di-island')).length)"
