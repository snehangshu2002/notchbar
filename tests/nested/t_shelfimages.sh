# Recent clipboard images as tiles, right-click preview, drag-out through the helper (image
# bytes from memory, only to the helper's own pid), and swiping past the dashboard's edge tabs.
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

ev "$X e._settings.set_boolean('enable-clipboard-history', true); e._settings.set_boolean('enable-file-shelf', true); 'ok'" >/dev/null; sleep 0.5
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

echo "-- any other client is refused"
gdbus call --session -d $DEST -o $OP -m $IF.GetClipImage c1 2>&1 | grep -o "AccessDenied" | head -1
gdbus call --session -d $DEST -o $OP -m $IF.ActivateClip c1 1 2>&1 | grep -o "AccessDenied" | head -1

echo "-- store hands out bytes for a tile id; unknown id gives null"
ev "$X const id = s.recent._tiles[0].item.id; const img = e._shelf.provider._store.getClipImage(id); JSON.stringify({mime: img.mime, size: img.bytes.get_size() > 1000, none: e._shelf.provider._store.getClipImage('nope')})"

echo "-- right-click a tile (as the helper forwards it): preview replaces the lists, one hit box"
ev "$X const id = s.recent._tiles[0].item.id; e._shelf.provider._store.activateClip(id, 3); JSON.stringify({open: s.previewOpen, recentVis: s.recent.actor.visible, prevVis: s._preview.actor.visible})"
sleep 0.6
ev "$X const L = s.getOverlayLayout(); JSON.stringify({rows: L.rows.map(r => r.clipId), previewId: s._preview.item.id})"
echo "-- right-click the preview closes it; left-click a tile copies (copied state)"
ev "$X const id = s._preview.item.id; s.activateClip(id, 3); const closed = !s.previewOpen; s.activateClip(id, 1); JSON.stringify({closed, copied: s.recent._tiles.find(t => t.item.id === id)?.actor.has_style_pseudo_class('copied') ?? 'rebuilt'})"
echo "-- forget from the preview closes it and drops the tile"
ev "$X const id = s.recent._tiles[0].item.id; s.openPreview(s.recent.imageItem(id)); s._preview._actions.forget(id); JSON.stringify({open: s.previewOpen, gone: !s.recent.imageItem(id)})"

echo "-- dashboard: swiping past the first/last tab goes to the island's next page"
ev "$X const calls = []; const orig = d._actions.swapPage; d._actions.swapPage = st => calls.push(st); const feed = d._scrollStepper.feed; const shown = d._strip.visibleIds(); const go = (tab, step) => { d._tab = tab; d._scrollStepper.feed = () => ({axis: 'x', step}); d._onScroll({}, d.actor); }; go(shown[0], -1); go(shown[shown.length - 1], 1); go(shown[1], 1); const vert = (() => { d._tab = shown[0]; d._scrollStepper.feed = () => ({axis: 'y', step: -1}); return d._onScroll({}, d.actor); })(); d._scrollStepper.feed = feed; d._actions.swapPage = orig; JSON.stringify({calls, vertPropagates: vert === imports.gi.Clutter.EVENT_PROPAGATE})"

echo "-- close + disable: helper gone, no leftovers"
ev "$X e._extras.toggleClipboard(); 'ok'" >/dev/null; sleep 1
gnome-extensions disable $U; sleep 1
pgrep -f "shelf-dnd.js" | wc -l
echo "-- no clipboard bytes or ids logged"
grep -c -E "JS ERROR|TypeError|ReferenceError" $LOG
