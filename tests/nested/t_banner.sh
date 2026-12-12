# Notification banner takeover: with notification-peek on and the island visible, the island
# peeks and GNOME's own banner is skipped (item still in the dashboard list); peek off, or the
# island hidden, falls back to GNOME's banner; the tray never gets stuck; disable restores
# MessageTray._showNotification. Also: tray indicators re-added to the bar move back to the
# island, a real third-party indicator (clipboard-indicator) is moved, top bar styles unwind.
# Prints only titles this test sent.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj;'
APP=org.example.BannerApp
mkdir -p $XDG_DATA_HOME/applications
printf '[Desktop Entry]\nType=Application\nName=BannerApp\nExec=true\nNoDisplay=true\n' > $XDG_DATA_HOME/applications/$APP.desktop
for i in $(seq 60); do
  r=$(ev "String(imports.gi.Shell.AppSystem.get_default().lookup_app('$APP.desktop') !== null)")
  case $r in *'"true"'*) break ;; esac; sleep 0.5
done
notify() { python3 "$HERE/fake_notify.py" "$@"; sleep 0.6; }
tray='JSON.stringify({banner: Main.messageTray._banner !== null, shown: Main.messageTray._notification?.title ?? null, state: Main.messageTray._notificationState, queued: Main.messageTray._notificationQueue.length})'
peek="$X JSON.stringify(e._queue.all.filter(a=>a.id==='notif-banner').map(a=>a.data.title))"
listed="$X JSON.stringify((e._queue.all.find(a=>a.id==='dashboard')?.data.notifications.items ?? []).map(i=>i.title))"
# Headless there is no user activity, so GNOME never expires a shown banner on its own;
# destroying the shown notification is GNOME's own path to hide it (_notificationRemoved).
waitHidden() {
  ev "Main.messageTray._notification?.destroy(); 'x'" >/dev/null
  for i in $(seq 30); do r=$(ev "String(Main.messageTray._notificationState)"); case $r in *'"0"'*) return ;; esac; sleep 0.3; done; echo "TRAY NOT HIDDEN"
}

gnome-extensions enable $U; wait_active; sleep 1
echo "-- clear the helper's 'unsafe mode' banner (and, on GNOME 51, 'Screen Lock disabled') so the tray starts idle"
ev "Main.messageTray._notificationQueue.slice().forEach(n => n.destroy()); 'x'" >/dev/null
waitHidden; ev "$tray"
ev "$X e._settings.set_boolean('notification-peek', true); 'peek on'"
echo "-- patched as an instance property"
ev "String(Object.hasOwn(Main.messageTray, '_showNotification'))"

echo "-- 1: peek on + island visible: island peeks, no GNOME banner, item listed, acknowledged"
notify $APP b1 "first" "body one"
ev "$peek"; ev "$tray"; sleep 0.3; ev "$listed"
ev "$X JSON.stringify({noActSize: e._views.notifBanner.expandedSize, rowVis: e._views.notifBanner._actionsRow.visible})"
ev "String(Main.messageTray.getSources().flatMap(s=>s.notifications).find(n=>n.title==='first')?.acknowledged)"

echo "-- 1b: a second one right after is also taken (tray not stuck)"
notify $APP b2 "second" "body two"
ev "$peek"; ev "$tray"

echo "-- 1c: a GTK in-place update replaces the notification, so the island peeks it again and no GNOME banner"
notify $APP b2 "second (edited)" "body two"
ev "$peek"; ev "$tray"; waitHidden

echo "-- 2a: peek off -> GNOME banner shows"
ev "$X e._settings.set_boolean('notification-peek', false); 'peek off'"
notify $APP b3 "third" "body three"
ev "$peek"; ev "$tray"; waitHidden

echo "-- 2b: peek on but island hidden (as over fullscreen) -> GNOME banner shows"
ev "$X e._settings.set_boolean('notification-peek', true); 'peek on'"
ev "$X e._island.visible=false; 'hidden'"
notify $APP b4 "fourth" "body four"
ev "$tray"
ev "$X e._island.visible=true; 'shown'"; waitHidden

echo "-- 2d: island hidden by the screenshot UI as a notification arrives -> island peek only, no GNOME banner"
ev "$X e._island.setHidden('screenshot', true); 'screenshot ui'"
notify $APP b7 "shot" "screenshot captured"
ev "$X JSON.stringify({peek: e._queue.all.filter(a=>a.id==='notif-banner').map(a=>a.data.title), banner: Main.messageTray._banner !== null, queued: Main.messageTray._notificationQueue.length})"
ev "$X e._island.setHidden('screenshot', false); 'closed'"
echo "   and right after it closes:"
notify $APP b8 "shot2" "screenshot captured"
ev "$X JSON.stringify({peek: e._queue.all.filter(a=>a.id==='notif-banner').map(a=>a.data.title), banner: Main.messageTray._banner !== null, queued: Main.messageTray._notificationQueue.length})"
echo "   with the real screenshot UI open (if it opens headless):"
ev "Main.screenshotUI.open().catch(() => {}); 'opening'" >/dev/null; sleep 1
ev "String(Main.screenshotUI.visible)"
notify $APP b9 "shot3" "screenshot captured"
ev "$X JSON.stringify({peek: e._queue.all.filter(a=>a.id==='notif-banner').map(a=>a.data.title), banner: Main.messageTray._banner !== null})"
ev "Main.screenshotUI.close(true); 'closed'" >/dev/null; sleep 0.6
ev "$X e._queue.remove('notif-banner'); 'cleared'" >/dev/null; waitHidden

echo "-- 2e: CRITICAL -> GNOME banner only, island doesn't peek"
notify $APP b10 "urgent one" "body urgent" urgent
ev "$X JSON.stringify({peek: e._queue.all.filter(a=>a.id==='notif-banner').map(a=>a.data.title), urgency: Main.messageTray.getSources().flatMap(s=>s.notifications).find(n=>n.title==='urgent one')?.urgency, banner: Main.messageTray._banner !== null})"
waitHidden

echo "-- 2c: GSConnect source never peeks -> GNOME banner"
GSC=org.gnome.Shell.Extensions.GSConnect
printf '[Desktop Entry]\nType=Application\nName=GSConnect\nExec=true\nNoDisplay=true\n' > $XDG_DATA_HOME/applications/$GSC.desktop
# Match the quoted value: ev's own D-Bus success flag is also "true".
for i in $(seq 60); do
  r=$(ev "String(imports.gi.Shell.AppSystem.get_default().lookup_app('$GSC.desktop') !== null)")
  case $r in *'"true"'*) break ;; esac; sleep 0.5
done
notify $GSC g1 "phone" "hello"
ev "$tray"; waitHidden

echo "-- 2f: notification action buttons in banner & dashboard (no double activate)"
ev "import('resource:///org/gnome/shell/ui/messageTray.js').then(MT => {
  global._bAct = []; global._bActivated = 0;
  const s = new MT.Source({title: 'ActApp'}); Main.messageTray.add(s); global._bSrc = s;
  const n = new MT.Notification({source: s, title: 'act-banner', body: 'act-body', resident: true});
  n.connect('activated', () => global._bActivated++);
  n.addAction('Approve', () => global._bAct.push('approve'));
  n.addAction('Decline', () => global._bAct.push('decline'));
  s.addNotification(n);
}); 'sent'"
sleep 0.8
ev "$X const b=e._views.notifBanner; JSON.stringify({size:b.expandedSize, h:Math.round(e._island.height), rowVis:b._actionsRow.visible, btns:b._actionsRow.get_children().map(c=>c.label)})"
ev "$X e._views.notifBanner._actionsRow.get_child_at_index(1).emit('clicked', 1); 'clicked-banner'"
sleep 0.4
ev "$X JSON.stringify({calls:global._bAct, activated:global._bActivated, peekAfter:e._queue.all.filter(a=>a.id==='notif-banner').length})"
ev "$X const list=e._views.dashboard._notifications._list; const card=list.get_children().find(c=>c.get_children().length===2); const btns=card.get_child_at_index(1).get_children(); global._dLabels=btns.map(b=>b.label); btns[0].emit('clicked', 1); 'clicked-dash'"
sleep 0.4
ev "JSON.stringify({dashLabels:global._dLabels, calls:global._bAct, activated:global._bActivated})"
ev "global._bSrc.destroy(); 'cleaned-src'"
sleep 0.3

echo "-- 3: disable restores _showNotification (prototype method again)"
gnome-extensions disable $U; sleep 0.5
ev "JSON.stringify([Object.hasOwn(Main.messageTray, '_showNotification'), Main.messageTray._showNotification === Object.getPrototypeOf(Main.messageTray)._showNotification])"
notify $APP b5 "fifth" "body five"
echo "   GNOME banner with extension off:"; ev "$tray"; waitHidden
gnome-extensions enable $U; wait_active; sleep 0.8
ev "String(Object.hasOwn(Main.messageTray, '_showNotification'))"
notify $APP b6 "sixth" "body six"
echo "   taken again after re-enable:"; ev "$tray"

echo "-- 4: tray-in-island: test indicator moved, re-added by its owner, moved again, restored"
ev "$X e._settings.set_boolean('tweak-macos-topbar', true); e._settings.set_boolean('tweak-tray-in-island', true); 'on'"
ev "import('resource:///org/gnome/shell/ui/panelMenu.js').then(m => { global._diInd = new m.Button(0.0, 'di-test-ind'); Main.panel.addToStatusArea('diTestInd', global._diInd, 1); }); 'added'"
sleep 0.8
where="$X const c=global._diInd.container.get_parent(); JSON.stringify({inTray: c===e._views.dashboard.trayBox, inBar: c===Main.panel._rightBox})"
ev "$where"
ev "Main.panel._addToPanelBox('diTestInd', global._diInd, 0, Main.panel._rightBox); 're-added'"; sleep 0.8
ev "$where"

echo "-- 4b: real clipboard-indicator extension, enabled after us"
CI=clipboard-indicator@tudmotu.com
if [ -d "$HOME/.local/share/gnome-shell/extensions/$CI" ]; then
  ln -s "$HOME/.local/share/gnome-shell/extensions/$CI" "$XDG_DATA_HOME/gnome-shell/extensions/$CI"
  # Linked after startup, so load it the way the extension manager does for a new install.
  ev "const d=imports.gi.Gio.File.new_for_path('$XDG_DATA_HOME/gnome-shell/extensions/$CI'); const x=Main.extensionManager.createExtensionObject('$CI', d, 2); Main.extensionManager.loadExtension(x); 'loaded'"
  gnome-extensions enable $CI; sleep 1.5
  cin="$X const c=Main.panel.statusArea.clipboardIndicator?.container; JSON.stringify({exists: !!c, inTray: c?.get_parent()===e._views.dashboard.trayBox})"
  ev "$cin"
  echo "   lock-style cycle: disable both, enable in list order (clipboard first)"
  gnome-extensions disable $U; gnome-extensions disable $CI; sleep 0.5
  gnome-extensions enable $CI; sleep 0.8; gnome-extensions enable $U; wait_active; sleep 1
  ev "$cin"
  echo "   ours re-enabled while clipboard stays on"
  gnome-extensions disable $U; sleep 0.5
  ev "JSON.stringify({inBar: Main.panel.statusArea.clipboardIndicator?.container.get_parent()===Main.panel._rightBox})"
  gnome-extensions enable $U; wait_active; sleep 1
  ev "$cin"
else
  echo "   SKIP: clipboard-indicator not installed"
fi

echo "-- 5: disable restores the bar: indicator back in the right box, no di- classes left"
gnome-extensions disable $U; sleep 0.8
ev "JSON.stringify({ind: global._diInd.container.get_parent()===Main.panel._rightBox, panel: Main.panel.style_class ?? '', right: Main.panel._rightBox.style_class ?? '', qs: Main.panel.statusArea.quickSettings.container.style_class ?? '', patched: Object.hasOwn(Main.messageTray, '_showNotification')})"
ev "global._diInd.destroy(); delete global._diInd; 'cleaned'"
gnome-extensions enable $U; wait_active; sleep 0.5
echo "-- no notification bodies in the log"
grep -c "body one\|body two\|body five\|screenshot captured\|body urgent\|act-body\|Approve\|Decline" "$LOG" || true
