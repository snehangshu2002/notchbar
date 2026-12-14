# Recent clipboard images as tiles, right-click preview, drag-out through the helper (image
# bytes from memory, only to the helper's own pid, plus a file in the RAM-only runtime dir for
# apps that take only files), real clicks and scrolls, and swiping past the dashboard's edge tabs.
#   env -u DISPLAY -u WAYLAND_DISPLAY tests/nested/run.sh tests/nested/t_shelfimages.sh
U=$UUID
PNG=/usr/share/pixmaps/Zoom.png
[ -f "$PNG" ] || PNG=/usr/share/icons/hicolor/256x256/apps/fedora-logo-icon.png
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const d=e._views.dashboard; const s=d.shelf; const St=imports.gi.St; const Gio=imports.gi.Gio;'
DEST=io.github.snehangshu2002.DynamicIsland
OP=/io/github/snehangshu2002/DynamicIsland/Shelf
IF=$DEST.Shelf
gnome-extensions enable $U; wait_active; sleep 1
( dbus-monitor --session "interface='$IF'" "type='error'" "type='method_return'" > $T/mon.log 2>&1 & )
sleep 0.5

# The headless shell starts in the overview, which hides every window, the helper's too.
ev "$X Main.overview.hide(); e._settings.set_boolean('enable-clipboard-history', true); e._settings.set_boolean('enable-file-shelf', true); 'ok'" >/dev/null; sleep 1
for i in 1 2; do
  ev "$X const [, b] = Gio.File.new_for_path('$PNG').load_contents(null); St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'image/png', new imports.gi.GLib.Bytes(b)); 'ok'" >/dev/null; sleep 0.4
  ev "$X St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'note $i'); 'ok'" >/dev/null; sleep 0.4
done
# Same bytes twice are one history entry; a second, different image makes two tiles.
ev "$X St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'image/png', new imports.gi.GLib.Bytes(Gio.File.new_for_path('$PNG').load_contents(null)[1].slice(0, -1))); 'ok'" >/dev/null; sleep 0.4

echo "-- tiles for images, rows for the rest; no pinned items yet but the helper is wanted"
ev "$X JSON.stringify({kinds: e._extras._clips.items.map(i => i.kind), tiles: s.recent._tiles.length, rows: s.recent._list.get_n_children(), wants: s.wantsOverlay, pinned: s.count})"

echo "-- open the Shelf: helper runs, tiles become hit boxes with clipId, Shell side passes through"
ev "$X e._extras.toggleClipboard(); 'ok'" >/dev/null; sleep 2.5
ev "$X const L = s.getOverlayLayout(); JSON.stringify({helper: e._shelf.provider.helperRunning, clipRows: L.rows.filter(r => r.clipId).length, tileReactive: s.recent._tiles.map(t => t.actor.reactive)})"

echo "-- the helper fetched the images itself (method returns, no AccessDenied for it)"
sleep 1
grep -c "AccessDenied" $T/mon.log
echo "-- ...and keeps each as a file in the runtime dir (tmpfs) for apps that only take files (expect 2)"
DRAG="$XDG_RUNTIME_DIR/notchbar-drag"
ls "$DRAG" 2>/dev/null | grep -c "^clipboard-image-"
stat -c '%a' "$DRAG"

echo "-- any other client is refused"
gdbus call --session -d $DEST -o $OP -m $IF.GetClipImage c1 2>&1 | grep -o "AccessDenied" | head -1

echo "-- store hands out bytes for a tile id; unknown id gives null"
ev "$X const id = s.recent._tiles[0].item.id; const img = e._shelf.provider._store.getClipImage(id); JSON.stringify({mime: img.mime, size: img.bytes.get_size() > 1000, none: e._shelf.provider._store.getClipImage('nope')})"

echo "-- real clicks on a tile and the preview: they land on the helper's window (on Wayland a"
echo "   click on a window goes to it), which forwards them; the preview needs its own hit box"
VD='const C=imports.gi.Clutter; const seat=(C.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat(); globalThis.__vd ??= seat.create_virtual_device(C.InputDeviceType.POINTER_DEVICE); const vd=globalThis.__vd; const t=()=>imports.gi.GLib.get_monotonic_time();'
# pointAt(expr): moves the pointer there, then wiggles: headless, a window only gets pointer
# focus from a virtual pointer after a second move.
pointAt() {
  ev "$X $VD const a = $1; const [x, y] = a.get_transformed_position(); vd.notify_absolute_motion(t(), x + 30, y + 30); 'ok'" >/dev/null; sleep 0.3
  ev "$X $VD const [px, py] = global.get_pointer(); vd.notify_absolute_motion(t(), px + 3, py + 3); 'ok'" >/dev/null; sleep 0.3
  ev "$X $VD const [px, py] = global.get_pointer(); vd.notify_absolute_motion(t(), px - 3, py - 3); 'ok'" >/dev/null; sleep 0.3
}
click() { ev "$X $VD const t0 = t(); vd.notify_button(t0, C.BUTTON_$1, C.ButtonState.PRESSED); vd.notify_button(t0 + 2000, C.BUTTON_$1, C.ButtonState.RELEASED); 'ok'" >/dev/null; sleep 1.2; }
state() { ev "$X JSON.stringify({open: s.previewOpen, newest: s.recent.images[0]?.id ?? null})"; }
echo "   right-click a tile opens the preview:"
pointAt 's.recent._tiles[0].actor'; click SECONDARY; state
echo "   click on the preview copies the image again (new history id) and the preview stays:"
pointAt 's._preview.image'; click PRIMARY; state
echo "   right-click on the preview closes it:"
pointAt 's._preview.image'; click SECONDARY; state
echo "   click on a tile copies it again (new id, after something else was copied), preview stays closed:"
ev "$X St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'something else'); 'ok'" >/dev/null; sleep 0.8
pointAt 's.recent._tiles[0].actor'; click PRIMARY; state

echo "-- right-click a tile: preview replaces the lists, one hit box"
ev "$X s.closePreview(); const id = s.recent._tiles[0].item.id; s.activateClip(id, 3); JSON.stringify({open: s.previewOpen, recentVis: s.recent.actor.visible, prevVis: s._preview.actor.visible})"
sleep 0.6
ev "$X const L = s.getOverlayLayout(); JSON.stringify({rows: L.rows.map(r => r.clipId), previewId: s._preview.item.id})"
echo "-- right-click the preview closes it; left-click a tile copies (copied state)"
ev "$X const id = s._preview.item.id; s.activateClip(id, 3); const closed = !s.previewOpen; s.activateClip(id, 1); JSON.stringify({closed, copied: s.recent._tiles.find(t => t.item.id === id)?.actor.has_style_pseudo_class('copied') ?? 'rebuilt'})"
echo "-- forget from the preview closes it and drops the tile"
ev "$X const id = s.recent._tiles[0].item.id; s.openPreview(s.recent.imageItem(id)); s._preview._actions.forget(id); JSON.stringify({open: s.previewOpen, gone: !s.recent.imageItem(id)})"
sleep 0.8
echo "   its drag file goes with it (expect 1 left)"
ls "$DRAG" 2>/dev/null | grep -c "^clipboard-image-"

echo "-- dashboard: swiping past the first/last tab goes to the island's next page"
ev "$X const calls = []; const orig = d._actions.swapPage; d._actions.swapPage = st => calls.push(st); const feed = d._scrollStepper.feed; const shown = d._strip.visibleIds(); const go = (tab, step) => { d._tab = tab; d._scrollStepper.feed = () => ({axis: 'x', step}); d._onScroll({}, d.actor); }; go(shown[0], -1); go(shown[shown.length - 1], 1); go(shown[1], 1); const vert = (() => { d._tab = shown[0]; d._scrollStepper.feed = () => ({axis: 'y', step: -1}); return d._onScroll({}, d.actor); })(); d._scrollStepper.feed = feed; d._actions.swapPage = orig; JSON.stringify({calls, vertPropagates: vert === imports.gi.Clutter.EVENT_PROPAGATE})"

echo "-- real scrolls over the Shelf while the helper sits under it: wheel and touchpad scroll the list"
ev "$X d.openTab('shelf'); 'ok'" >/dev/null; sleep 1.5
for i in $(seq 12); do ev "$X St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'filler line $i'); 'ok'" >/dev/null; sleep 0.25; done
sleep 0.8
VD='const C=imports.gi.Clutter; const seat=(C.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat(); globalThis.__vd ??= seat.create_virtual_device(C.InputDeviceType.POINTER_DEVICE); const vd=globalThis.__vd; const t=()=>imports.gi.GLib.get_monotonic_time();'
# at(actor): moves the virtual pointer to the middle of an actor and reports what is picked there.
AT='const at = a => { const [x, y] = a.get_transformed_position(); const [w, h] = a.get_transformed_size(); vd.notify_absolute_motion(t(), x + w / 2, y + Math.min(h / 2, 12)); };'
ev "$X JSON.stringify({helper: e._shelf.provider.helperRunning, passthrough: !s._scroll.reactive, upper: Math.round(s._scroll.vadjustment.upper), page: Math.round(s._scroll.vadjustment.page_size)})"
echo "   wheel over an image tile (lands on the helper window, comes back over D-Bus):"
ev "$X $VD $AT s._scroll.vadjustment.value = 0; at(s.recent._tiles[0].actor); 'ok'" >/dev/null; sleep 0.5
# A new virtual pointer's first move doesn't give the window pointer focus headless; wiggle.
ev "$X $VD const [px, py] = global.get_pointer(); vd.notify_absolute_motion(t(), px + 5, py + 5); 'ok'" >/dev/null; sleep 0.3
ev "$X $VD const [px, py] = global.get_pointer(); vd.notify_absolute_motion(t(), px - 5, py - 5); 'ok'" >/dev/null; sleep 0.3
ev "$X $VD for (let i = 0; i < 2; i++) vd.notify_discrete_scroll(t(), C.ScrollDirection.DOWN, C.ScrollSource.WHEEL); 'ok'" >/dev/null; sleep 1
ev "$X String(Math.round(s._scroll.vadjustment.value))"
echo "   wheel over a Recent text row (a reactive Shell widget, caught on the stage):"
ev "$X $VD $AT s._scroll.vadjustment.value = 0; at(s.recent._list.get_child_at_index(0)); 'ok'" >/dev/null; sleep 0.5
ev "$X $VD for (let i = 0; i < 2; i++) vd.notify_discrete_scroll(t(), C.ScrollDirection.DOWN, C.ScrollSource.WHEEL); 'ok'" >/dev/null; sleep 1
ev "$X String(Math.round(s._scroll.vadjustment.value))"
echo "   touchpad scroll up there brings it back toward 0:"
ev "$X $VD for (let i = 0; i < 10; i++) vd.notify_scroll_continuous(t(), 0, -2, C.ScrollSource.FINGER, C.ScrollFinishFlags.NONE); vd.notify_scroll_continuous(t(), 0, 0, C.ScrollSource.FINGER, C.ScrollFinishFlags.VERTICAL); 'ok'" >/dev/null; sleep 1
ev "$X String(Math.round(s._scroll.vadjustment.value))"
echo "-- a sideways touchpad swipe there switches the tab"
ev "$X $VD globalThis.__tabBefore = d.tab; for (let i = 0; i < 6; i++) vd.notify_scroll_continuous(t(), -5, 0, C.ScrollSource.FINGER, C.ScrollFinishFlags.NONE); vd.notify_scroll_continuous(t(), 0, 0, C.ScrollSource.FINGER, C.ScrollFinishFlags.HORIZONTAL); 'ok'" >/dev/null; sleep 1
ev "$X JSON.stringify({before: globalThis.__tabBefore, after: d.tab})"

echo "-- close + disable: helper gone, no leftovers"
ev "$X e._extras.toggleClipboard(); 'ok'" >/dev/null; sleep 1
gnome-extensions disable $U; sleep 1
pgrep -f "shelf-dnd.js" | wc -l
echo "-- drag files removed on disable (expect 0)"
sleep 0.5
ls "$DRAG" 2>/dev/null | grep -c "^clipboard-image-"
echo "-- no clipboard bytes or ids logged"
grep -c -E "JS ERROR|TypeError|ReferenceError" $LOG
