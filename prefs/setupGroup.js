import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GIRepository from 'gi://GIRepository';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

// Async health checks for optional tools and integrations; never edits dotfiles or settings.

function readFileAsync(path, cancellable) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).load_contents_async(cancellable, (file, res) => {
            try {
                const [, bytes] = file.load_contents_finish(res);
                resolve(new TextDecoder().decode(bytes));
            } catch {
                resolve(null);
            }
        });
    });
}

function queryInfoAsync(path, attributes, cancellable) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).query_info_async(
            attributes,
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (file, res) => {
                try {
                    resolve(file.query_info_finish(res));
                } catch {
                    resolve(null);
                }
            }
        );
    });
}

function dbusNameHasOwnerAsync(name, cancellable) {
    return new Promise(resolve => {
        Gio.DBus.session.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'NameHasOwner',
            new GLib.Variant('(s)', [name]),
            new GLib.VariantType('(b)'),
            Gio.DBusCallFlags.NONE,
            -1,
            cancellable,
            (conn, res) => {
                try {
                    const [owned] = conn.call_finish(res).deepUnpack();
                    resolve(Boolean(owned));
                } catch {
                    resolve(false);
                }
            }
        );
    });
}

function resolveAskHelperPath(settings) {
    const raw = settings.get_string('ask-helper-path').trim();
    const home = GLib.get_home_dir();
    if (!raw)
        return GLib.build_filenamev([home, '.local', 'bin', 'notchbar-ask']);
    if (raw === '~')
        return home;
    if (raw.startsWith('~/'))
        return GLib.build_filenamev([home, raw.slice(2)]);
    return raw;
}

function hasWebKit6() {
    try {
        // GLib 2.86+ / GIRepository 3.0 uses dup_default(); 2.0 uses get_default().
        const repo = GIRepository.Repository.get_default?.() ?? GIRepository.Repository.dup_default?.();
        return repo?.enumerate_versions('WebKit')?.includes('6.0') ?? false;
    } catch {
        return false;
    }
}

function createCheckRow(target, title, isDead) {
    const row = new Adw.ActionRow({title, subtitle: 'Checking…', use_markup: false});
    const badge = new Gtk.Image({
        icon_name: 'content-loading-symbolic',
        css_classes: ['dim-label'],
        valign: Gtk.Align.CENTER,
    });
    let copyCmd = '';
    const copyBtn = new Gtk.Button({
        label: 'Copy command',
        valign: Gtk.Align.CENTER,
        visible: false,
    });
    copyBtn.connect('clicked', () => {
        if (!copyCmd)
            return;
        copyBtn.get_clipboard().set(copyCmd);
        copyBtn.label = 'Copied';
    });
    row.add_prefix(badge);
    row.add_suffix(copyBtn);
    target.add(row);

    return (ok, subtitle, cmd = '', warnClass = 'warning') => {
        if (isDead())
            return;
        badge.icon_name = ok ? 'emblem-ok-symbolic' : 'dialog-warning-symbolic';
        badge.css_classes = [ok ? 'success' : warnClass];
        row.subtitle = subtitle;
        copyCmd = ok ? '' : cmd;
        copyBtn.label = 'Copy command';
        copyBtn.visible = Boolean(!ok && copyCmd);
    };
}

async function checkShellHook(update, extPath, cancellable) {
    const home = GLib.get_home_dir();
    const [bashText, zshText] = await Promise.all([
        readFileAsync(GLib.build_filenamev([home, '.bashrc']), cancellable),
        readFileAsync(GLib.build_filenamev([home, '.zshrc']), cancellable),
    ]);
    const inBash = bashText?.includes('shell-hook.sh') ?? false;
    const inZsh = zshText?.includes('shell-hook.sh') ?? false;
    const cmd = `echo 'source "${extPath}/tools/shell-hook.sh"' >> ~/.bashrc`;
    if (inBash && inZsh)
        update(true, 'Configured in ~/.bashrc and ~/.zshrc');
    else if (inBash)
        update(true, 'Configured in ~/.bashrc');
    else if (inZsh)
        update(true, 'Configured in ~/.zshrc');
    else
        update(false, 'Not found in ~/.bashrc or ~/.zshrc (for long-running task alerts)', cmd);
}

async function checkIslandCli(update, extPath, cancellable) {
    const localBin = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'island']);
    const [inPath, localInfo] = await Promise.all([
        Promise.resolve().then(() => GLib.find_program_in_path('island')),
        queryInfoAsync(localBin, 'standard::type', cancellable),
    ]);
    if (inPath)
        update(true, `Found on $PATH (${inPath})`);
    else if (localInfo)
        update(false, '~/.local/bin/island exists, but ~/.local/bin is not on $PATH',
            'echo \'export PATH="$HOME/.local/bin:$PATH"\' >> ~/.bashrc');
    else
        update(false, 'Not found on $PATH or in ~/.local/bin',
            `mkdir -p ~/.local/bin && ln -sf "${extPath}/tools/island" ~/.local/bin/island`);
}

async function checkAskHelper(update, settings, extPath, cancellable) {
    const path = resolveAskHelperPath(settings);
    const info = await queryInfoAsync(path, 'standard::type,access::can-execute', cancellable);
    const isRegular = info?.get_file_type() === Gio.FileType.REGULAR;
    const canExec = info?.get_attribute_boolean('access::can-execute') ?? false;
    const cmd = `cd "${extPath}/helper" && ./install.sh`;
    if (isRegular && canExec)
        update(true, `Executable at ${path}`);
    else if (isRegular)
        update(false, `Found at ${path}, but not executable`, cmd);
    else
        update(false, `Not found at ${path} (needed for Prompts)`, cmd, 'dim-label');
}

async function checkGSConnect(update, cancellable) {
    const running = await dbusNameHasOwnerAsync('org.gnome.Shell.Extensions.GSConnect', cancellable);
    if (running)
        update(true, 'Running on session D-Bus (OTP copy & phone share ready)');
    else
        update(false, 'Not running on session D-Bus (optional, for OTP copy and Send to phone)',
            'gnome-extensions enable gsconnect@andyholmes.github.io', 'dim-label');
}

async function checkWebKit(update) {
    await Promise.resolve();
    if (hasWebKit6())
        update(true, 'GIRepository WebKit 6.0 available (in-app AI web popup ready)');
    else
        update(false, 'gir1.2-webkit-6.0 not found (AI chat falls back to your browser)',
            'sudo apt install gir1.2-webkit-6.0', 'dim-label');
}

// Displays async setup status and copyable install commands without modifying user files.
export function addSetupGroup(page, settings, extPath, {group}) {
    const g = group(page, 'Setup and Health Check',
        'Status of optional tools and integrations. Nothing here edits your files; copy a command to run it.');

    const cancellable = new Gio.Cancellable();
    let destroyed = false;
    g.connect('destroy', () => {
        destroyed = true;
        cancellable.cancel();
    });
    const isDead = () => destroyed || cancellable.is_cancelled();

    const updateShellHook = createCheckRow(g, 'Shell hook', isDead);
    const updateIslandCli = createCheckRow(g, 'island CLI', isDead);
    const updateAskHelper = createCheckRow(g, 'notchbar-ask helper', isDead);
    const updateGSConnect = createCheckRow(g, 'GSConnect', isDead);
    const updateWebKit = createCheckRow(g, 'WebKitGTK 6.0', isDead);

    checkShellHook(updateShellHook, extPath, cancellable);
    checkIslandCli(updateIslandCli, extPath, cancellable);
    checkAskHelper(updateAskHelper, settings, extPath, cancellable);
    checkGSConnect(updateGSConnect, cancellable);
    checkWebKit(updateWebKit);
}
