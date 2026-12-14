# macOS Notch vs Pill mode, NotchEars, auto-hide-idle with Dashboard + edge reveal,
# TopBarLookTweaks transparent/glass + clean disable restore, Privacy dots, monitor-mode.
U=$UUID
X='const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io").stateObj; const i=e._island; const ears=i?._ears;'
count='JSON.stringify({islands:Main.layoutManager.uiGroup.get_children().filter(a => a.style_class?.startsWith("di-island")).length, ears:Main.layoutManager.uiGroup.get_children().filter(a => a.style_class === "di-notch-ear").length})'
gnome-extensions enable $U; wait_active; sleep 2

echo "-- 1: Notch mode (default): y=0, :notch pseudo-class, ears visible"
ev "$X JSON.stringify({style:e._settings.get_string('island-style'), y:i.y, monY:Main.layoutManager.primaryMonitor.y, notch:i.has_style_pseudo_class('notch'), pill:i.has_style_pseudo_class('pill'), earL:ears._left.visible, earR:ears._right.visible, earLX:Math.round(ears._left.x), earRX:Math.round(ears._right.x), iX:Math.round(i.x), iW:Math.round(i.width)})"

echo "-- 2: Switch to Pill mode: y=top-margin (6), :pill pseudo-class, ears hidden"
ev "$X e._settings.set_string('island-style', 'pill'); 'ok'" >/dev/null; sleep 0.4
ev "$X JSON.stringify({style:e._settings.get_string('island-style'), y:i.y, margin:e._settings.get_int('top-margin'), notch:i.has_style_pseudo_class('notch'), pill:i.has_style_pseudo_class('pill'), earL:ears._left.visible, earR:ears._right.visible})"
ev "$X e._settings.set_string('island-style', 'notch'); 'ok'" >/dev/null; sleep 0.4

echo "-- 3: auto-hide-idle with Dashboard: fades out when idle, reveals on edge hover, wakes on OSD"
ev "$X e._settings.set_boolean('auto-hide-idle', true); 'ok'" >/dev/null; sleep 0.5
ev "$X JSON.stringify({idleHidden:i.isHiddenBy('idle'), op:i.opacity, reactive:i.reactive, edgeVis:e._revealEdge.visible, earL:ears._left.visible})"
ev "$X const C=imports.gi.Clutter; global._diPtr = (C.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat().create_virtual_device(C.InputDeviceType.POINTER_DEVICE); global._diPtr.notify_absolute_motion(GLib.get_monotonic_time(), 960, 1); 'ok'" >/dev/null; sleep 0.5
ev "$X JSON.stringify({edgeHoverRevealOp:i.opacity, reactive:i.reactive, idleHidden:i.isHiddenBy('idle')})"
ev "$X global._diPtr.notify_absolute_motion(GLib.get_monotonic_time(), 960, 500); 'ok'" >/dev/null; sleep 0.8
ev "$X JSON.stringify({afterEdgeLeaveOp:i.opacity, idleHidden:i.isHiddenBy('idle')})"
ev "$X $OSD(new imports.gi.Gio.ThemedIcon({name:'audio-volume-medium-symbolic'}), null, 0.5, 1); 'ok'" >/dev/null; sleep 0.5
ev "$X JSON.stringify({osdWakesOp:i.opacity, main:e._displayed()?.view})"
sleep 1.8
ev "$X JSON.stringify({osdGoneOp:i.opacity, idleHidden:i.isHiddenBy('idle')})"
ev "$X e._settings.set_boolean('auto-hide-idle', false); 'ok'" >/dev/null; sleep 0.4

echo "-- 4: TopBarLookTweaks transparent on desktop, glass on overview & maximized window"
bar="$X JSON.stringify({panelCls:Main.panel.style_class, transp:Main.panel.has_style_class_name('di-topbar-transparent'), glass:Main.panel.has_style_class_name('di-topbar-glass'), rightClean:Main.panel._rightBox.has_style_class_name('di-topbar-right-clean'), qsClean:Main.panel.statusArea.quickSettings?.container?.has_style_class_name('di-topbar-right-clean') ?? null})"
ev "$bar"
ev "$X Main.overview.show(); 'ok'" >/dev/null; sleep 0.5; echo "overview:"; ev "$bar"
ev "$X Main.overview.hide(); 'ok'" >/dev/null; sleep 0.5; echo "desktop again:"; ev "$bar"

WAYLAND_DISPLAY=di-nested-$$ GDK_BACKEND=wayland python3 "$HERE/fake_window.py" >$T/win.log 2>&1 & W=$!
sleep 2.5
ev "$X const w=global.get_window_actors().find(a => a.meta_window.get_title()==='di-fake-window')?.meta_window; if (w) (typeof w.is_maximized === 'function' ? w.maximize() : w.maximize(imports.gi.Meta.MaximizeFlags.BOTH)); 'ok'" >/dev/null; sleep 0.4
echo "maximized:"; ev "$bar"
look="$X const tn=i.get_theme_node(); const pn=Main.panel.get_theme_node(); const c=pn.get_background_color(); JSON.stringify({earL:ears._left.visible, earR:ears._right.visible, islandH:Math.round(i.height), panelH:Main.panel.height, notchBorder:tn.get_border_width(imports.gi.St.Side.LEFT), notchShadow:tn.get_box_shadow() !== null, panelBg:[c.red,c.green,c.blue,c.alpha], panelBorderBottom:pn.get_border_width(imports.gi.St.Side.BOTTOM), panelShadow:pn.get_box_shadow() !== null})"
sleep 0.4; echo "   fused look (ears hidden, black bar, borderless notch at bar height):"; ev "$look"
ev "$X const w=global.get_window_actors().find(a => a.meta_window.get_title()==='di-fake-window')?.meta_window; if (w) (typeof w.is_maximized === 'function' ? w.unmaximize() : w.unmaximize(imports.gi.Meta.MaximizeFlags.BOTH)); 'ok'" >/dev/null; sleep 0.4
echo "unmaximized:"; ev "$bar"
sleep 0.5; echo "   ears back over the wallpaper:"; ev "$look"
echo "   expanded notch gets its hairline and shadow back:"
ev "$X e._userExpanded=true; e._applyState(); 'ok'" >/dev/null; sleep 1
ev "$X const tn=i.get_theme_node(); JSON.stringify({expanded:i.expanded, border:tn.get_border_width(imports.gi.St.Side.LEFT), shadow:tn.get_box_shadow() !== null})"
ev "$X e._close(); 'ok'" >/dev/null; sleep 0.8
kill $W; sleep 0.4

echo "-- 4b: Light wallpaper under the transparent bar switches to dark icons"
python3 -c "import sys; w,h=64,36; open(sys.argv[1],'wb').write(b'P6 %d %d 255\n'%(w,h)+bytes([200,228,145])*(w*h))" $T/light.ppm
python3 -c "import sys; w,h=64,36; open(sys.argv[1],'wb').write(b'P6 %d %d 255\n'%(w,h)+bytes([20,30,40])*(w*h))" $T/dark.ppm
tone="$X const find=a => a.has_style_class_name?.('system-status-icon') && a.mapped ? a : a.get_children().map(find).find(Boolean); const ic=find(Main.panel._rightBox); const fg=ic?.get_theme_node().get_foreground_color(); JSON.stringify({light:Main.panel.has_style_class_name('di-topbar-light'), transp:Main.panel.has_style_class_name('di-topbar-transparent'), iconFg:fg ? [fg.red,fg.green,fg.blue] : null})"
gsettings set org.gnome.desktop.background picture-options zoom
for k in picture-uri picture-uri-dark; do gsettings set org.gnome.desktop.background $k "file://$T/light.ppm"; done; sleep 1.2
echo "light wallpaper:"; ev "$tone"
ev "$X Main.overview.show(); 'ok'" >/dev/null; sleep 0.5; echo "light wallpaper, overview (black bar keeps white icons):"; ev "$tone"
ev "$X Main.overview.hide(); 'ok'" >/dev/null; sleep 0.5
python3 -c "import shutil,sys; shutil.copy(sys.argv[1], sys.argv[2])" $T/dark.ppm $T/light.ppm; sleep 1.5
echo "same path overwritten with a dark image:"; ev "$tone"
gsettings set org.gnome.desktop.background picture-options none; gsettings set org.gnome.desktop.background primary-color '#eeeeee'; sleep 1
echo "plain light colour:"; ev "$tone"
gsettings set org.gnome.desktop.background primary-color '#101010'; sleep 1
echo "plain dark colour:"; ev "$tone"

echo "-- 5: Privacy dots show/hide cleanly"
ev "$X i.setPrivacyDots({mic:true, camera:true, screen:true}); JSON.stringify({box:i._privacyDots.visible, mic:i._privacyDotMap.mic.visible, cam:i._privacyDotMap.camera.visible, scr:i._privacyDotMap.screen.visible})"
ev "$X i.setPrivacyDots({mic:false, camera:false, screen:false}); JSON.stringify({box:i._privacyDots.visible})"

echo "-- 6: monitor-mode active & all without leaks"
ev "$X e._settings.set_string('monitor-mode', 'active'); e._settings.set_string('monitor-mode', 'all'); e._settings.set_string('monitor-mode', 'primary'); 'ok'" >/dev/null; sleep 0.3

echo "-- 7: Clean disable restores panel classes and leaves 0 island/ear actors"
gnome-extensions disable $U; sleep 0.5
ev "$count"
ev "JSON.stringify({transp:Main.panel.has_style_class_name('di-topbar-transparent'), glass:Main.panel.has_style_class_name('di-topbar-glass'), panel:Main.panel.has_style_class_name('di-topbar-panel'), light:Main.panel.has_style_class_name('di-topbar-light'), rightClean:Main.panel._rightBox.has_style_class_name('di-topbar-right-clean')})"
ev "const c=Main.panel.get_theme_node().get_background_color(); JSON.stringify({panelBgRestored:[c.red,c.green,c.blue,c.alpha]})"
gnome-extensions enable $U; wait_active; sleep 0.5
ev "$count"
