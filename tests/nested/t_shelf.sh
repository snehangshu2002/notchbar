# File Drop Shelf: D-Bus AddUris/GetUris, dedupe, scheme filter, cap, Changed signal,
# clipboard round trip, Send to Phone without GSConnect, drop helper lifecycle, clean teardown.
# Run with the host display unset so the helper can only ever reach the headless compositor:
#   env -u DISPLAY -u WAYLAND_DISPLAY tests/nested/run.sh tests/nested/t_shelf.sh
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const s=e._views.dashboard.shelf;'
DEST=io.github.snehangshu2002.DynamicIsland
OP=/io/github/snehangshu2002/DynamicIsland/Shelf
IF=$DEST.Shelf
call() { gdbus call --session -d $DEST -o $OP -m $IF.$1 "${@:2}"; }
gnome-extensions enable $U; wait_active; sleep 1

echo "-- shell WAYLAND_DISPLAY / DISPLAY seen by children"
WD=$(ev 'JSON.stringify([GLib.getenv("WAYLAND_DISPLAY"), GLib.getenv("DISPLAY")])'); echo "$WD"

echo "-- add: path + uri dedupe, escaping dedupe, bad schemes dropped (expect 3)"
call AddUris "['file:///tmp/a%20b.txt', '/tmp/a b.txt', '/tmp/c.txt', 'file:///tmp/c.txt', 'javascript:alert(1)', 'data:text/plain,x', 'relative/path', 'https://example.com/x']"
call GetUris
echo "-- view agrees"; ev "$X JSON.stringify({count:s.count, actionBar:s._actionBar.visible, phone:s._phoneBtn.visible, copyAll:s._copyAllBtn.visible, paste:s._pasteBtn.visible, dragAll:s._dragAllBtn.visible})"

echo "-- Changed signal on add"
( timeout 3 gdbus monitor --session --dest $DEST --object-path $OP > $T/mon.log 2>&1 & ); sleep 1
call AddUris "['/tmp/d.txt']" >/dev/null; sleep 1.5
grep -c "Shelf.Changed" $T/mon.log

echo "-- cap at 20 items and 64 URIs per call"
LIST=$(python3 -c "print(repr(['/tmp/cap%d' % i for i in range(100)]))")
call AddUris "$LIST"; ev "$X String(s.count)"
echo "-- oversized uri refused"
call AddUris "['/tmp/$(printf 'y%.0s' $(seq 5000))']"

echo "-- clipboard: copy writes text/uri-list, paste reads it back"
ev "$X s.clear(); e._shelf._actions.copy(['file:///tmp/p1.txt','file:///tmp/p 2.txt']); 'copied'"
sleep 0.5
ev "$X (async () => { const St=imports.gi.St; const types=St.Clipboard.get_default().get_mimetypes(St.ClipboardType.CLIPBOARD); const got=await new Promise(r=>e._shelf._actions.paste(r)); return JSON.stringify({types, got}); })()"
echo "-- paste of plain-text paths"
ev "const St=imports.gi.St; St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, ['/tmp/t1.txt','~/t2.txt','not a path'].join(String.fromCharCode(10))); 'set'" >/dev/null; sleep 0.3
ev "$X (async () => JSON.stringify(await new Promise(r=>e._shelf._actions.paste(r))))()" | sed "s#$HOME#~HOME#g"

echo "-- send to phone without GSConnect: alert, no crash"
ev "$X s.addUris(['file:///tmp/p1.txt']); e._shelf._actions.sendToPhone(s.items); 'sent'" >/dev/null; sleep 1
ev "$X JSON.stringify(e._queue.all.filter(a=>a.source==='shelf').map(a=>a.data.title))"
ev "$X String(e._shelf._actions.canSendToPhone)"

echo "-- merged Shelf: Recent records copied files; pinning text and files moves them into Pinned"
ev "$X e._settings.set_boolean('enable-clipboard-history', true); s.clear(); 'ok'" >/dev/null; sleep 0.3
ev "const St=imports.gi.St; St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'x-special/gnome-copied-files', new GLib.Bytes(new TextEncoder().encode(['copy','file:///tmp/n1.txt','file:///tmp/n2.txt'].join(String.fromCharCode(10))))); 'ok'" >/dev/null; sleep 0.6
ev "const St=imports.gi.St; St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'pin me'); 'ok'" >/dev/null; sleep 0.6
ev "$X JSON.stringify(e._extras._clips.items.map(c=>({kind:c.kind, uris:c.uris})))"
ev "$X const it=e._extras._clips.items; s.pin(it.find(c=>c.kind==='text')); s.pin(it.find(c=>c.kind==='files')); JSON.stringify({pinned:s.count, uris:s.items, recent:e._extras._clips.items.length, recentRows:s.recent._list.get_n_children()})"
echo "-- tab shows while either half is on (expect true, true, false)"
ev "$X const b=()=>e._views.dashboard._tabButtons.shelf.visible; const r=[b()]; e._settings.set_boolean('enable-file-shelf', false); r.push(b()); e._settings.set_boolean('enable-clipboard-history', false); r.push(b()); e._settings.set_boolean('enable-file-shelf', true); JSON.stringify(r)"
ev "$X s.clear(); 'ok'" >/dev/null

echo "-- Phase 5: RecentSection filter entry visibility, instant filter, preserve query across update()"
ev "$X e._settings.set_boolean('enable-clipboard-history', true); 'ok'" >/dev/null; sleep 0.3
ev "$X s.setRecent([]); JSON.stringify({entryEmptyVis: s.recent._searchEntry.visible, count: s.recent.count})"
ev "const St=imports.gi.St; St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'alpha snippet'); 'ok'" >/dev/null; sleep 0.4
ev "const St=imports.gi.St; St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'beta report'); 'ok'" >/dev/null; sleep 0.4
ev "const St=imports.gi.St; St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'x-special/gnome-copied-files', new GLib.Bytes(new TextEncoder().encode(['copy','file:///tmp/gamma.txt'].join(String.fromCharCode(10))))); 'ok'" >/dev/null; sleep 0.4
ev "$X s.recent._searchEntry.text = 'ALPHA'; JSON.stringify({entryVis: s.recent._searchEntry.visible, total: s.recent.count, matched: s.recent._list.get_n_children(), noMatchVis: s.recent._noMatch.visible})"
ev "const St=imports.gi.St; St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'alpha second'); 'ok'" >/dev/null; sleep 0.5
ev "$X JSON.stringify({preserved: s.recent._searchEntry.text, matchedAfterUpdate: s.recent._list.get_n_children(), total: s.recent.count})"
ev "$X s.recent._searchEntry.text = 'nomatchxyz'; JSON.stringify({listVis: s.recent._list.visible, noMatchVis: s.recent._noMatch.visible, matched: s.recent._list.get_n_children()})"
ev "$X s.recent._searchEntry.text = ''; JSON.stringify({restored: s.recent._list.get_n_children()})"
ev "$X e._settings.set_boolean('enable-clipboard-history', false); 'ok'" >/dev/null

echo "-- Phase 5: ShelfView tool-aware Zip/OCR/WebP buttons & async zipFiles"
ev "$X const t=e._shelf._actions.availableTools; JSON.stringify({tools:t})"
ev "$X s.clear(); s.setAvailableTools({zip:false, ocr:false, webp:false}); s.addUris(['file:///tmp/pic.png']); const off=[s._zipBtn.visible, s._ocrBtn.visible, s._webpBtn.visible]; s.setAvailableTools({zip:true, ocr:true, webp:true}); const img1=[s._zipBtn.visible, s._ocrBtn.visible, s._webpBtn.visible]; s.addUris(['file:///tmp/pic2.jpg']); const img2=[s._zipBtn.visible, s._ocrBtn.visible, s._webpBtn.visible]; s.clear(); s.addUris(['file:///tmp/doc.txt']); const nonImg=[s._zipBtn.visible, s._ocrBtn.visible, s._webpBtn.visible]; s.setAvailableTools(e._shelf._actions.availableTools); s.clear(); JSON.stringify({off, img1, img2, nonImg})"
printf 'one\n' > "$T/z1.txt"; printf 'two\n' > "$T/z2.txt"
DL_DIR=$(ev 'GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) || GLib.build_filenamev([GLib.get_home_dir(), "Downloads"])' | sed 's/^(true, '\''\(.*\)'\'')$/\1/; s/^"\(.*\)"$/\1/')
ev "$X s.addUris(['file://$T/z1.txt','file://$T/z2.txt']); s._zipBtn.emit('clicked', 1); 'zipped'" >/dev/null; sleep 1.5
ev "$X const a=e._queue.all.find(x=>x.source==='shelf'); JSON.stringify({title:a?.data.title, detail:a?.data.detail, tone:a?.data.tone})"
ZIP_NAME=$(ev "$X e._queue.all.find(x=>x.source==='shelf')?.data.detail ?? ''" | sed 's/^(true, '\''\(.*\)'\'')$/\1/; s/^"\(.*\)"$/\1/')
if [ -n "$ZIP_NAME" ] && [ -f "$DL_DIR/$ZIP_NAME" ]; then
  python3 -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); print('zipEntries:', sorted(z.namelist()))" "$DL_DIR/$ZIP_NAME"
  rm -f "$DL_DIR/$ZIP_NAME"
else
  echo "ZIP MISSING: $DL_DIR/$ZIP_NAME"
fi
ev "$X s.clear(); 'ok'" >/dev/null

case "$WD" in
  *di-nested*)
    echo "-- drop helper: start, window placed, overlay mode"
    ev "$X e._shelf.provider.openDropHelper({mode:'drop'}); JSON.stringify({running:e._shelf.provider.isDropHelperOpen(), mode:e._shelf.provider.helperMode})"
    sleep 4
    pgrep -fc "gjs -m .*tools/shelf-dn[d]" || true
    ev "JSON.stringify(global.get_window_actors().map(a=>a.meta_window).filter(w=>w.get_gtk_application_id()==='io.github.snehangshu2002.DynamicIsland.ShelfHelper').map(w=>{const r=w.get_frame_rect(); return {x:r.x,y:r.y,w:r.width,h:r.height,above:w.is_above()};}))"
    echo "-- closeDropHelper kills it"
    ev "$X e._shelf.provider.closeDropHelper(); String(e._shelf.provider.isDropHelperOpen())"; sleep 1
    pgrep -fc "gjs -m .*tools/shelf-dn[d]" || true
    echo "-- start again, then disable must kill it"
    ev "$X e._shelf.provider.openDropHelper({mode:'drop'}); 'started'" >/dev/null; sleep 3
    pgrep -fc "gjs -m .*tools/shelf-dn[d]" || true
    ;;
  *)
    echo "-- SKIP helper spawn: shell children would not be on the headless display"
    ;;
esac

echo "-- disable: object gone, no helper, no island actors"
gnome-extensions disable $U; sleep 1.5
call GetUris 2>&1 | head -1 | cut -c1-80
pgrep -fc "gjs -m .*tools/shelf-dn[d]" || true
ev "JSON.stringify({islands:Main.layoutManager.uiGroup.get_children().filter(a=>a.style_class?.startsWith('di-island')).length, helperWins:global.get_window_actors().filter(a=>a.meta_window.get_gtk_application_id()==='io.github.snehangshu2002.DynamicIsland.ShelfHelper').length})"

echo "-- enable again: empty shelf, service back; then cycle twice more"
gnome-extensions enable $U; wait_active; sleep 0.5
call GetUris
for i in 1 2; do gnome-extensions disable $U; sleep 0.5; gnome-extensions enable $U; wait_active; sleep 0.5; done
call AddUris "['/tmp/z.txt']"
echo "-- no shelf paths or clipboard text logged"
grep -c "a b.txt\|p1.txt\|cap1\b\|t1.txt\|alpha snippet\|beta report\|gamma.txt" "$LOG" || true
