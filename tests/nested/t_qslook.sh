# Island-style Quick Settings: the tweak tags GNOME's menu with .di-qs (so the scoped CSS
# applies), the switch removes it live, and enable/disable cycles leave no class behind.
# If Blur my Shell is installed on the host, its stylesheet and popup class are loaded too,
# since its !important popup rules restyle the same menu.
U=$UUID
Q='const qs=Main.panel.statusArea.quickSettings; const m=qs.menu; const e=Main.extensionManager.lookup("notchbar@snehangshu2002.github.io")?.stateObj; const noAnim=imports.gi.St.ReducedMotion ? {animate: false} : false;'
info="$Q const box=m.box; JSON.stringify({tagged:m.actor.has_style_class_name('di-qs'), boxClass:box.get_style_class_name(), bg:box.get_theme_node().get_background_color().to_string(), toggles:m.actor.get_children().length})"
: "${SHOTS:=$T/shots}"; mkdir -p "$SHOTS"
shot() { gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot -m org.gnome.Shell.Screenshot.ScreenshotArea 1380 0 540 520 false "$SHOTS/$1.png" >/dev/null; }

gnome-extensions enable $U; wait_active; sleep 2
BMS_CSS=${BMS_CSS:-$HOME/.local/share/gnome-shell/extensions/blur-my-shell@aunetx/stylesheet.css}
if [ -f "$BMS_CSS" ]; then
  echo "-- 0: simulating Blur my Shell popup blur (dark)"
  ev "imports.gi.St.ThemeContext.get_for_stage(global.stage).get_theme().load_stylesheet(imports.gi.Gio.File.new_for_path('$BMS_CSS')); Main.uiGroup.add_style_class_name('bms-popup-background-dark'); Main.panel.statusArea.quickSettings.menu.box.add_style_class_name('bms-popup-blur-parent'); 'ok'"
fi
echo "-- 1: on by default, menu tagged, black background"
ev "$Q m.open(noAnim); 'ok'" >/dev/null; sleep 1
ev "$info"; shot qs_on
echo "-- 2: a toggle's checked colours come from our CSS"
ev "$Q const t=m._grid.get_children().find(c=>c.has_style_class_name?.('quick-toggle')); if (t) { t.checked=true; t.ensure_style?.(); } const n=t?.get_theme_node(); JSON.stringify({found:Boolean(t), bg:n?.get_background_color().to_string(), fg:n?.get_foreground_color().to_string()})"
sleep 0.5; shot qs_on_checked
ev "$Q m.close(noAnim); 'ok'" >/dev/null
echo "-- 3: switch off -> class removed, GNOME look back"
ev "$Q e._settings.set_boolean('tweak-island-quick-settings', false); m.open(noAnim); 'ok'" >/dev/null; sleep 1
ev "$info"; shot qs_off
ev "$Q m.close(noAnim); e._settings.set_boolean('tweak-island-quick-settings', true); 'ok'" >/dev/null; sleep 0.5
echo "-- 4: enable/disable cycles"
for k in 1 2 3; do gnome-extensions disable $U; sleep 0.5; gnome-extensions enable $U; wait_active; sleep 1; done
ev "$info"
gnome-extensions disable $U; sleep 0.5
ev "$info"
