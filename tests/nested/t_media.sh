# Media view: compact by default, click opens details, buttons drive the fake player.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const v=e._views?.media;'
state="$X const c=e._island._content.get_child(); JSON.stringify({exp:e._island.expanded, w:e._island.width, h:e._island.height, child:c?.style_class ?? null, title:v._title.text, artist:v._artist.text, play:v._playButton.child.icon_name, playerBtn:v._playerButton.visible, fill:Math.round(v._fill.scale_x*1000)/1000, poll:v._pollId>0})"
gnome-extensions enable $U; wait_active; sleep 1
echo "-- no player: idle"; ev "$state"
python3 "$HERE/fake_mpris.py" alpha "Song A" Playing > $T/alpha.log 2>&1 & A=$!
sleep 1.5; echo "-- playing: compact"; ev "$state"
echo "-- click background: expands"; ev "$X e._onIslandClicked(); 'ok'"; sleep 1.5; ev "$state"
echo "-- press play/pause + next buttons"; ev "$X v._playButton.emit('clicked', 1); v._nextButton.emit('clicked', 1); 'ok'"
sleep 1.5; ev "$state"; echo "alpha calls: $(grep CALL $T/alpha.log | tr '\n' ' ')"
echo "-- second player shows switch button"; python3 "$HERE/fake_mpris.py" beta "Song B" Playing > $T/beta.log 2>&1 & B=$!
sleep 1.5; ev "$state"
echo "-- player button switches back"; ev "$X v._playerButton.emit('clicked', 1); 'ok'"; sleep 0.5; ev "$state"
echo "-- click again: collapses, polling stops"; ev "$X e._onIslandClicked(); 'ok'"; sleep 1; ev "$state"

echo "-- Phase 3: audio output picker, sink switching, mute toggle, and destroy cleanup"
ev "$X JSON.stringify({snapKeys: Object.keys(e._audioOutput.getSnapshot()).sort(), badSink: e._audioOutput.setDefaultSink(999999)})"
ev "$X e._onIslandClicked(); 'ok'"; sleep 0.6
ev "$X v.setAudioState({sinks:[{id:1,name:'spk',description:'Built-in Speakers',iconName:'audio-speakers-symbolic',isDefault:true,isMuted:false},{id:2,name:'hp',description:'USB Headphones',iconName:'audio-headphones-symbolic',isDefault:false,isMuted:false}],defaultSinkId:1,muted:false}); JSON.stringify({outVis:v._outputButton.visible, muteVis:v._muteHeaderBtn.visible, pickerVis:v._sinkPicker.visible, size:v.expandedSize, h:Math.round(e._island.height)})"
ev "$X v._outputButton.emit('clicked', 1); 'opened'" >/dev/null; sleep 0.6
ev "$X JSON.stringify({pickerOpen:v._pickerOpen, pickerVis:v._sinkPicker.visible, size:v.expandedSize, h:Math.round(e._island.height), sinkLabels:v._sinkButtons.map(b=>b.child.get_child_at_index(1).text)})"
ev "$X global._sinkSwitched=null; global._muteToggled=0; const ao=e._audioOutput; const origSet=ao.setDefaultSink.bind(ao); const origMute=ao.toggleMute.bind(ao); ao.setDefaultSink=id=>{global._sinkSwitched=id; return true;}; ao.toggleMute=()=>{global._muteToggled++; return true;}; v._sinkButtons[1].emit('clicked', 1); v._muteButton.emit('clicked', 1); v._muteHeaderBtn.emit('clicked', 1); ao.setDefaultSink=origSet; ao.toggleMute=origMute; JSON.stringify({sinkSwitched:global._sinkSwitched, muteToggled:global._muteToggled})"
ev "$X v.setAudioState({sinks:[{id:1,name:'spk',description:'Built-in Speakers',iconName:'audio-speakers-symbolic',isDefault:false,isMuted:false},{id:2,name:'hp',description:'USB Headphones',iconName:'audio-headphones-symbolic',isDefault:true,isMuted:true}],defaultSinkId:2,muted:true}); JSON.stringify({outIcon:v._outputButton.child.icon_name, muteText:v._muteLabel.text, muteIcon:v._muteHeaderBtn.child.icon_name})"
ev "$X v.setAudioState(e._audioOutput.getSnapshot()); e._onIslandClicked(); 'ok'" >/dev/null; sleep 0.6
ev "$X JSON.stringify({pickerAfterCollapse:v._pickerOpen, pickerVis:v._sinkPicker.visible, size:v.expandedSize})"

echo "-- Phase 3: AudioOutputProvider unit test (signals, switch, mute, disconnect on destroy)"
ev "import('file://' + Main.extensionManager.lookup('notchbar@snehangshu2002.github.io').path + '/providers/audioOutput.js').then(M => {
  const s1={id:1,name:'s1',description:'Speakers',icon_name:'audio-speakers-symbolic',is_muted:false,change_is_muted(m){this.is_muted=m; return true;}};
  const s2={id:2,name:'s2',description:'Headset',icon_name:'audio-headphones-symbolic',is_muted:false,change_is_muted(m){this.is_muted=m; return true;}};
  let def=s1; const cbs=new Map(); let next=1; const disconn=[];
  const mock={connect(n,fn){const id=next++; cbs.set(id,{n,fn}); return id;}, disconnect(id){disconn.push(id); cbs.delete(id);}, get_sinks(){return [s1,s2];}, get_default_sink(){return def;}, set_default_sink(s){def=s; return true;}};
  let updates=0; const p=new M.AudioOutputProvider(()=>{updates++;});
  const realSigCount=p._signalIds.length; p.destroy();
  p._destroyed=false; p._onChange=()=>{updates++;}; p._mixer=mock;
  p._signalIds=['default-sink-changed','stream-added','stream-removed','stream-changed'].map(sig=>mock.connect(sig, ()=>p._notify()));
  p._notify();
  const sw=p.setDefaultSink(2); cbs.forEach(c=>{if(c.n==='default-sink-changed')c.fn();});
  const mt=p.toggleMute(); const snap=p.getSnapshot();
  p.destroy(); const before=updates; cbs.forEach(c=>c.fn());
  global._aoTest=JSON.stringify({realSigCount, sigCount:disconn.length, sw, mt, defId:snap.defaultSinkId, muted:snap.muted, sinks:snap.sinks.length, ignoredAfterDestroy:updates===before});
}); 'ok'"
sleep 0.5; ev "global._aoTest"

echo "-- Phase 3: focusPlayer (button click collapses + DesktopEntry & PID window activation)"
WAYLAND_DISPLAY=di-nested-$$ GDK_BACKEND=wayland python3 -c "
import gi
gi.require_version('Gtk', '4.0')
from gi.repository import Gtk, Gio, GLib
def on_act(app):
    w = Gtk.ApplicationWindow(application=app, title='di-media-win')
    w.present()
app = Gtk.Application(application_id='io.github.di.MediaWin')
app.connect('activate', on_act)
app.run(None)
" >$T/mwin.log 2>&1 & MW=$!
sleep 2
ev "$X e._onIslandClicked(); 'ok'" >/dev/null; sleep 0.6
ev "$X const p=e._mpris._players.get('org.mpris.MediaPlayer2.alpha'); p.desktopEntry='io.github.di.MediaWin'; v._focusButton.emit('clicked', 1); 'clicked-focus'" >/dev/null; sleep 0.6
ev "$X JSON.stringify({expAfterFocus:e._island.expanded, activePid:global.display.focus_window?.get_pid?.()===$MW})"

echo "-- Phase 3: focusPlayer GetConnectionUnixProcessID fallback"
WAYLAND_DISPLAY=di-nested-$$ GDK_BACKEND=wayland python3 -c "
import gi
gi.require_version('Gtk', '4.0')
from gi.repository import Gtk, Gio, GLib
XML = '<node><interface name=\"org.mpris.MediaPlayer2\"><property name=\"Identity\" type=\"s\" access=\"read\"/></interface><interface name=\"org.mpris.MediaPlayer2.Player\"><property name=\"PlaybackStatus\" type=\"s\" access=\"read\"/><property name=\"Metadata\" type=\"a{sv}\" access=\"read\"/></interface></node>'
node = Gio.DBusNodeInfo.new_for_xml(XML)
def get_prop(c, s, p, i, prop):
    if prop == 'Identity': return GLib.Variant('s', 'WinPlayer')
    if prop == 'PlaybackStatus': return GLib.Variant('s', 'Paused')
    return GLib.Variant('a{sv}', {})
def on_act(app):
    w = Gtk.ApplicationWindow(application=app, title='di-mpris-pid')
    w.present()
    def on_bus(conn, name):
        for iface in node.interfaces:
            conn.register_object('/org/mpris/MediaPlayer2', iface, None, get_prop, None)
    Gio.bus_own_name(Gio.BusType.SESSION, 'org.mpris.MediaPlayer2.winpid', Gio.BusNameOwnerFlags.NONE, on_bus, None, None)
app = Gtk.Application(application_id='io.github.di.WinPid')
app.connect('activate', on_act)
app.run(None)
" >$T/mwin2.log 2>&1 & MW2=$!
sleep 2
ev "$X e._mpris.focusPlayer('org.mpris.MediaPlayer2.alpha'); 'focused-alpha'" >/dev/null; sleep 0.4
ev "$X JSON.stringify({beforePid: global.display.focus_window?.get_pid?.() === $MW})"
ev "$X e._mpris.focusPlayer('org.mpris.MediaPlayer2.winpid'); 'called'" >/dev/null; sleep 0.6
ev "JSON.stringify({pidFocus: global.display.focus_window?.get_pid?.() === $MW2})"
kill $MW $MW2 2>/dev/null; wait $MW $MW2 2>/dev/null

echo "-- disable/enable with players running"
gnome-extensions disable $U; sleep 0.5
ev 'JSON.stringify(Main.layoutManager.uiGroup.get_children().filter(a => a.style_class === "di-island").length)'
gnome-extensions enable $U; wait_active; sleep 1.5; ev "$state"
kill $A $B; sleep 1.5; echo "-- players gone: idle"; ev "$state"
