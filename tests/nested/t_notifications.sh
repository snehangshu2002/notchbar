# NotificationsProvider: real GTK notifications (fake_notify.py) plus local sources for
# resident/markup cases. Only prints titles this test sent, never real data.
APP=org.example.NotifApp
mkdir -p $XDG_DATA_HOME/applications
printf '[Desktop Entry]\nType=Application\nName=NotifApp\nExec=true\nNoDisplay=true\n' > $XDG_DATA_HOME/applications/$APP.desktop
for i in $(seq 60); do
  r=$(ev "String(imports.gi.Shell.AppSystem.get_default().lookup_app('$APP.desktop') !== null)")
  case $r in *'"true"'*) echo "app visible after ${i}x0.5s"; break ;; esac; sleep 0.5
done
notify() { python3 "$HERE/fake_notify.py" "$@"; sleep 0.5; }
P='global._np'
# Titles, newest first, with the id, as one line.
items="JSON.stringify($P.snapshot().items.map(i => i.title))"
ids="JSON.stringify($P.snapshot().items.map(i => i.id))"
cnt="String(global._n || 0)"

echo "-- pre-existing notification, then provider"
notify $APP a1 "pre-existing" "plain body"
ev "import('resource:///org/gnome/shell/ui/messageTray.js').then(m => { global._MT = m; }); import('file://' + Main.extensionManager.lookup('notchbar@snehangshu2002.github.io').path + '/providers/notifications.js').then(m => { global._np = new m.NotificationsProvider({onUpdate: s => { global._n = (global._n||0)+1; global._s = s; }}); }); 'ok'"
sleep 1
echo "items:"; ev "$items"
echo "initial onUpdate fired, snapshot has dnd + app + time:"; ev "const s=global._s; JSON.stringify([global._n>=1, s.dnd, s.items[0].app, Math.abs(s.items[0].time - Date.now()/1000) < 30, s.items[0].body])"

echo "-- new ones appear newest first"
notify $APP a2 "second" "body two"
notify $APP a3 "third" "body three"
ev "$items"
ev "const i=$P.snapshot().items[0]; JSON.stringify([i.app, i.body, typeof i.id, i.gicon === null || i.gicon instanceof imports.gi.Gio.Icon])"

echo "-- update in place changes the item, keeps position count"
before=$(ev "$ids")
notify $APP a2 "second-updated" "body two changed"
ev "$items"
ev "const i=$P.snapshot().items; JSON.stringify([i.length, i[0].title, i[0].body])"
echo "ids before/after:"; echo "$before"; ev "$ids"

echo "-- dismiss removes one"
ev "const id=$P.snapshot().items.find(i => i.title==='third').id; $P.dismiss(id); $P.dismiss(id); $P.dismiss('nope'); 'ok'"
sleep 0.3; ev "$items"

echo "-- activate behaves like GNOME's click (non-resident notification goes away)"
ev "const id=$P.snapshot().items.find(i => i.title==='pre-existing').id; $P.activate(id); 'ok'"
sleep 0.3; ev "$items"

echo "-- local source: markup body stripped, resident survives clearAll"
ev "const MT=global._MT; const s=new MT.Source({title:'Local'}); Main.messageTray.add(s); global._src=s;
const mk=(t,b,res) => { const n=new MT.Notification({source:s, title:t, body:b, useBodyMarkup:true, resident:res}); s.addNotification(n); return n; };
global._res=mk('resident-one','<b>Bold</b> &amp; <i>it</i> &lt;x&gt; <a href=\"http://x\">link</a>', true); mk('local-normal','plain', false); 'ok'"
sleep 0.5
ev "const s=$P.snapshot().items; JSON.stringify([s.map(i=>i.title), s.find(i=>i.title==='resident-one').body, s.find(i=>i.title==='resident-one').app])"
ev "$P.activate($P.snapshot().items.find(i=>i.title==='resident-one').id); 'ok'"
sleep 0.3; echo "resident stays after activate:"; ev "$items"
ev "$P.clearAll(); 'ok'"; sleep 0.3
echo "after clearAll (resident only):"; ev "$items"

echo "-- update in place on the local notification"
ev "global._res.title='resident-renamed'; global._res.body='new body'; 'ok'"; sleep 0.5; ev "$items"

echo "-- DND"
ev "JSON.stringify($P.snapshot().dnd)"
ev "$cnt" ; c1=$(ev "$cnt")
ev "$P.setDnd(true); 'ok'"; sleep 0.3
echo "dnd after setDnd(true), schema value, updated:"; ev "JSON.stringify([$P.snapshot().dnd, global._s.dnd, new imports.gi.Gio.Settings({schema_id:'org.gnome.desktop.notifications'}).get_boolean('show-banners')])"
ev "new imports.gi.Gio.Settings({schema_id:'org.gnome.desktop.notifications'}).set_boolean('show-banners', true); 'ok'"; sleep 0.3
echo "external show-banners=true -> dnd false in last update:"; ev "String(global._s.dnd)"

echo "-- burst of 5 coalesces"
b0=$(ev "$cnt"); ev "const MT=global._MT; for (let i=0;i<5;i++) global._src.addNotification(new MT.Notification({source:global._src, title:'burst'+i, body:'b'})); 'ok'"
sleep 0.5; b1=$(ev "$cnt")
echo "calls before: $b0  after: $b1"; ev "JSON.stringify(global._s.items.map(i=>i.title))"

echo "-- actions: extraction (max 3), action-added/removed, invokeAction (resident vs non-resident)"
ev "const MT=global._MT; global._actLog=[]; global._activated=0;
const nr=new MT.Notification({source:global._src, title:'act-res', body:'action-body', resident:true});
nr.connect('activated', ()=>global._activated++);
nr.addAction('  First  ', ()=>global._actLog.push('first'));
nr.addAction('Second', ()=>global._actLog.push('second'));
nr.addAction('Third-long-' + 'x'.repeat(40), ()=>global._actLog.push('third'));
nr.addAction('Fourth', ()=>global._actLog.push('fourth'));
global._actRes=nr; global._src.addNotification(nr);
const nn=new MT.Notification({source:global._src, title:'act-nonres', body:'action-body-2', resident:false});
nn.addAction('OneShot', ()=>global._actLog.push('oneshot'));
nn.addAction('Throws', ()=>{ throw new Error('boom'); });
global._src.addNotification(nn); 'ok'"
sleep 0.5
ev "const it=$P.snapshot().items.find(i=>i.title==='act-res'); JSON.stringify({len:it.actions.length, labels:it.actions.map(a=>a.label), idx:it.actions.map(a=>a.index), thirdLen:it.actions[2].label.length})"
ev "const idR=$P.snapshot().items.find(i=>i.title==='act-res').id; $P.invokeAction(idR, 1); $P.invokeAction(idR, -1); $P.invokeAction(idR, 99); 'ok'"
sleep 0.3
ev "JSON.stringify({log:global._actLog, resStillThere:!!$P.snapshot().items.find(i=>i.title==='act-res'), activated:global._activated})"
ev "const idN=$P.snapshot().items.find(i=>i.title==='act-nonres').id; $P.invokeAction(idN, 0); 'ok'"
sleep 0.3
ev "JSON.stringify({log:global._actLog, nonResGone:!$P.snapshot().items.find(i=>i.title==='act-nonres')})"
ev "const idN2=new global._MT.Notification({source:global._src, title:'act-err', body:'x', resident:true}); idN2.addAction('Boom', ()=>{ throw new Error('action-err'); }); global._src.addNotification(idN2); 'ok'"
sleep 0.4
ev "$P.invokeAction($P.snapshot().items.find(i=>i.title==='act-err').id, 0); 'err-ok'"
ev "global._actRes.clearActions(); 'cleared'"
sleep 0.4
ev "JSON.stringify({afterClear: $P.snapshot().items.find(i=>i.title==='act-res').actions.length})"

echo "-- destroy disconnects"
ev "$P.destroy(); global._n0 = global._n; 'destroyed'"
notify $APP a9 "after-destroy" "x"
ev "const MT=global._MT; global._src.addNotification(new MT.Notification({source:global._src, title:'after-destroy-2', body:'x'})); global._res.title='changed-after-destroy'; const S=new imports.gi.Gio.Settings({schema_id:'org.gnome.desktop.notifications'}); S.set_boolean('show-banners', false); S.set_boolean('show-banners', true); 'ok'"
sleep 0.5
echo "counter unchanged:"; ev "String(global._n === global._n0)"
echo "-- construct/destroy cycle again, no errors"
ev "import('file://' + Main.extensionManager.lookup('notchbar@snehangshu2002.github.io').path + '/providers/notifications.js').then(m => { for (let i=0;i<3;i++) new m.NotificationsProvider({onUpdate(){}}).destroy(); global._cyc = 'done'; }); 'ok'"
sleep 0.5; ev "global._cyc"
echo "-- notification text never in the log"; grep -c -E "pre-existing|body two|burst|resident-one|action-body|OneShot|Fourth" $LOG
