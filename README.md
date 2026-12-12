<div align="center">

# Notchbar

**A dynamic island for GNOME Shell, built for developers.**

A small black pill at the top of your screen that expands for what matters right now: the song
that is playing, the volume you just changed, the build that just finished, or the one-time code
that just arrived on your phone.

[![GNOME Shell 46–51](https://img.shields.io/badge/GNOME%20Shell-46%E2%80%9351-4a86cf?logo=gnome&logoColor=white)](#compatibility)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/snehangshu2002/notchbar?label=release)](https://github.com/snehangshu2002/notchbar/releases/latest)

<img src="docs/media/island-morph.svg" alt="The island changing shape for idle, now playing, volume, task finished and phone OTP" width="900">

[Features](#features) ·
[Install](#installation) ·
[Setup](#setup) ·
[Settings](#settings) ·
[Privacy](#privacy-and-network-use) ·
[Technical docs](docs/development.md)

</div>

---

## Why another island?

GNOME already has island extensions for music, volume and battery. Notchbar does those too, but it
is built around two things the others do not do:

- **Developer task alerts.** Any terminal command that runs longer than 10 seconds shows a spinner
  and a timer on the island, then flashes green or red with its exit status when it ends. You can
  switch windows while a build, test run or training script runs and still see when it is done.
- **One-tap OTP copy from your phone.** When your phone receives a verification code, the code
  appears on the island through [GSConnect](https://github.com/GSConnect/gnome-shell-extension-gsconnect).
  One click copies it, and it is removed from the clipboard again after a minute.

Everything else (media, OSD, system alerts, the dashboard) is there so the island can replace the
pieces of the top bar you would otherwise keep around.

> [!NOTE]
> Screenshots below are real captures of the extension running in GNOME Shell 46. The animated
> diagrams are illustrations drawn to the same sizes and timings as the code.

## Contents

- [Features](#features)
  - [Idle pill](#idle-pill)
  - [Now playing](#now-playing)
  - [Volume and brightness](#volume-and-brightness)
  - [Developer task alerts](#developer-task-alerts)
  - [Phone OTP copy](#phone-otp-copy)
  - [System alerts and notifications](#system-alerts-and-notifications)
  - [Dashboard](#dashboard)
  - [File Drop Shelf](#file-drop-shelf)
  - [Answer prompts in the island](#answer-prompts-in-the-island)
  - [Optional extras](#optional-extras)
  - [Desktop tweaks](#desktop-tweaks)
- [Installation](#installation)
- [Setup](#setup)
- [Settings](#settings)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Privacy and network use](#privacy-and-network-use)
- [Contributing](#contributing)
- [Compatibility](#compatibility)
- [Troubleshooting](#troubleshooting)
- [Uninstall](#uninstall)
- [Changelog](#changelog)
- [License and credits](#license-and-credits)

## Features

The island shows one activity at a time, chosen by priority. A more important activity (a code
from your phone, a finished build) briefly takes over and then hands the island back. A second
activity can wait next to it in a small split pill.

| Priority | Activity | Shows |
| ---: | --- | --- |
| 50 | Phone OTP | The code, ready to copy |
| 45 | Voice agent | Listening, thinking, reply (optional) |
| 40 | Task finished | Green or red flash with the duration |
| 30 | Volume / brightness | Level bar and percentage |
| 28 | Notification | A short peek of the new notification |
| 25 | System alert | Caps Lock, Do Not Disturb, battery, USB, Bluetooth |
| 20 | Task running | Spinner and elapsed time |
| 15 | Timer | Countdown ring |
| 10 | Media | Album art and equalizer |
| 0 | Idle | Clock, date and mascot |

### Idle pill

<img src="docs/media/screenshots/idle.png" alt="Idle island with mascot, date and time" width="400">

When nothing is happening the island shows the date and time, with a small pixel mascot whose eyes
follow your pointer. You can switch it to time + CPU + RAM, or time only. The island can dock flush
to the top edge like a notch (default) or float as a rounded pill, and can fade out completely
when idle.

### Now playing

| Compact | Expanded (click) |
| --- | --- |
| <img src="docs/media/screenshots/media-compact.png" alt="Compact media pill with album art and equalizer" width="400"> | <img src="docs/media/screenshots/media-expanded.png" alt="Expanded media card with title, artist, progress and controls" width="400"> |

Works with any MPRIS player: Spotify, Firefox, Chrome, Rhythmbox, mpv and others.

- Compact pill with album art and a live equalizer while music plays.
- Click to open the media card: title, artist, seekable progress bar, elapsed and remaining time,
  previous / play-pause / next.
- Click the album art or title/artist to focus the player window.
- Quick mute button in the card header, plus an audio output switcher when multiple output devices
  are available.
- A soft glow in the album's colour drifts behind the card.
- When more than one player is active, a button switches between them.
- After a track change the card opens for a few seconds on its own, then shrinks back.
- Scroll on the island to change the volume.

### Volume and brightness

| Volume | Brightness |
| --- | --- |
| <img src="docs/media/screenshots/osd-volume.png" alt="Volume level shown in the island" width="400"> | <img src="docs/media/screenshots/osd-brightness.png" alt="Brightness level shown in the island" width="400"> |

Volume, microphone, screen brightness and keyboard backlight changes are shown inside the island
instead of GNOME's pop-up in the middle of the screen. The bar turns orange above 100% when
over-amplification is on.

This takes over GNOME's OSD carefully: only pop-ups that carry a numeric level are handled. Anything
else, or any error, falls through to GNOME's own OSD, and GNOME's OSD is used while a fullscreen
window hides the island.

### Developer task alerts

<img src="docs/media/task-alert.svg" alt="A long terminal command shows a spinner on the island, then a success flash" width="900">

| Running | Details (click) |
| --- | --- |
| <img src="docs/media/screenshots/task-running.png" alt="Running task with spinner and timer" width="400"> | <img src="docs/media/screenshots/task-details.png" alt="Running task details with the command" width="400"> |
| **Succeeded** | **Failed** |
| <img src="docs/media/screenshots/task-done.png" alt="Task finished successfully" width="400"> | <img src="docs/media/screenshots/task-failed.png" alt="Task failed with exit code" width="400"> |

- A shell hook for **bash 5+ and zsh** reports commands that run longer than a threshold
  (default 10 s). Short commands cause no traffic at all.
- While it runs: spinner and elapsed time in a small pill (with a `+N` badge when more tasks are
  running). Click for the full command.
- Running and finished cards show a **Focus** button (labelled with your terminal when detected)
  to jump straight back to that terminal window.
- When it ends: a green "Done in 2:05" or a red "Failed (exit 1) after 1:02" flash.
- `island run <command>` shows any command at once, passes stdin and Ctrl-C through, and exits
  with the command's own exit code. `island progress 0.4` from inside it draws a progress bar.
- Only the command line, exit code and duration are sent. Terminal output is never read.

See [Setup](#shell-hook-for-task-alerts) to turn it on.

### Phone OTP copy

<img src="docs/media/otp-flow.svg" alt="A phone OTP arrives through GSConnect, shows on the island and is copied with one click" width="900">

<img src="docs/media/screenshots/otp.png" alt="OTP code on the island with a copy button" width="400">

- Needs [GSConnect](https://extensions.gnome.org/extension/1319/gsconnect/) with your Android phone
  paired and notification sync on. Without GSConnect the feature stays off quietly.
- Codes of 4 to 8 digits (and split codes like `123-456`) are picked out of notifications that
  mention an OTP, code, PIN, verification, 2FA or sign-in. Amounts and decimals are skipped.
- Click the code to copy it. After 60 seconds (configurable, or never) the clipboard is cleared,
  but only if it still holds that code, so nothing you copied afterwards is touched.
- Codes are never logged, stored or added to clipboard history.

### System alerts and notifications

| System alert | Notification peek |
| --- | --- |
| <img src="docs/media/screenshots/alert-dnd.png" alt="Do Not Disturb alert in the island" width="400"> | <img src="docs/media/screenshots/notif-peek.png" alt="A new notification peeking out of the island" width="400"> |

Short alerts for things you usually only notice later. Each one can be turned off in the settings.

- Caps Lock and Num Lock
- Do Not Disturb on or off
- Charger plugged or unplugged, fully charged, battery at 20% and 10%
- USB drive or SD card connected or removed
- Bluetooth device connected or disconnected

New notifications peek out of the island instead of GNOME's banner, and notifications with action
buttons show clickable action pills in both the peek banner and the Notifications tab. Critical
notifications still use GNOME's own banner, and so does everything while a fullscreen window is open.

### Dashboard

Click the idle island to open the dashboard. Its tabs are icons along the top; scroll or swipe on
the tab bar to switch tabs.

| Calendar | System |
| --- | --- |
| <img src="docs/media/screenshots/dash-calendar.png" alt="Dashboard calendar tab" width="400"> | <img src="docs/media/screenshots/dash-system.png" alt="Dashboard system monitor tab" width="400"> |
| **Notifications** | |
| <img src="docs/media/screenshots/dash-notifications.png" alt="Dashboard notifications tab" width="400"> | |

| Tab | What it has |
| --- | --- |
| **Calendar** | Large clock, month grid, today button, your own events (type "Dinner 20:00" and press Enter), optional weather |
| **System** | CPU graph and per-core bars, RAM / swap / disk, GPU and temperature when the machine reports them, network up and down, uptime, load, top processes (clickable CPU/Memory sort and 2-click safe kill for your own processes), Power Profiles segmented pill (when supported), and a Caffeine keep-awake toggle (lights a dot on the idle pill). Detailed sampling runs only while this tab is on screen. |
| **Notifications** | Notification list with action buttons, dismiss, Clear all and a Do Not Disturb switch |
| **Timer** | Countdown and Pomodoro timer; the island shows a ring while it runs |
| **Shelf** | **Pinned:** files you drop, paste or pick, then drag out, copy or send to your phone. **Recent:** your last 15 copies (text, images, files), optional (Super+V) ([details](#file-drop-shelf)) |
| **AI** | Chat with Gemini or ChatGPT (see below) |
| **Notes** | A scratchpad saved to your data folder, optional |

The top bar's tray icons can move into a row inside the dashboard, leaving only Quick Settings in
the bar.

### File Drop Shelf

A temporary tray for files you want to move between windows, apps or workspaces without
keeping two windows side by side. It has two parts: **Pinned** (what you keep) on top and
**Recent** (clipboard history, if you turn it on) below. Each Recent row has a pin button that
moves it up into Pinned; text stays in memory, an image is saved like a pasted one.

<img src="docs/media/screenshots/shelf.png" alt="The Shelf tab: pinned files and links on top, recent copies below with pin buttons" width="400">

- **Drop files on the notch.** Drag a file from Files, a browser or any app to the island: it
  opens on the Shelf tab, and you drop the file on the open panel. The thin top-bar strip above
  it doesn't take the drop.
- **Paste.** Copied files, file paths and copied images all work. A copied screenshot has no
  file behind it, so it is saved as `Pasted image <date time>.png` in
  `~/.cache/notchbar/shelf` and added from there (the newest 30 are kept).
- **Pick.** The **+** button opens a file chooser.
- **Take files out.** Drag a row (or **Drag All**) into any app or folder, click a row to open
  the file, use **Copy All** to paste the files in Files, or **Send to Phone** through
  [GSConnect](https://extensions.gnome.org/extension/1319/gsconnect/).
- **Quick actions (tool-aware).** When the matching local tool and files are present, **Zip**
  creates an archive in `~/Downloads` (`python3` or `zip`; folders included, same-named files
  kept as `name (1)`), **OCR** copies text from a single
  image to the clipboard (`tesseract`), and **WebP** converts local images alongside the originals
  without overwriting existing files (ImageMagick `magick`/`convert`).

Recent keeps the last 15 copied texts, images and files in memory only; phone codes are never
kept. Use the **Filter recent…** box to filter them in memory, and click a row to copy it again.
Copied images (screenshots) show as tiles: click one to copy it, drag it straight into any app
(a chat, a browser upload, an image editor), or right-click it for a big preview with Copy,
Pin and Forget. The drag sends the image itself, so nothing is written to disk; some file
managers only accept files, so pin the image first to drop it into a folder.

The Shelf holds references to your files, not copies. It empties when you lock the screen, log
out or disable the extension. On Wayland, drops and drags go through a small invisible helper window
over the island. Window-effect extensions such as Burn My Windows are told to leave it alone.

### Answer prompts in the island

Off by default. When Claude Code, `sudo`, `ssh` or `git` needs an answer, the island shows the
question and you answer there: a choice, Allow / Deny, or a password.

| Claude Code permission | Claude Code question |
| --- | --- |
| <img src="docs/media/screenshots/prompt-permission.png" alt="Claude Code asking to run a Bash command, with Deny and Allow" width="400"> | <img src="docs/media/screenshots/prompt-question.png" alt="A question from Claude Code with three options" width="400"> |
| **sudo password** | |
| <img src="docs/media/screenshots/prompt-sudo.png" alt="sudo asking for a password in the island" width="400"> | |

- **Claude Code** (in a terminal, or a Code session in the Claude app): permission requests and
  Claude's multiple-choice questions, through a hook. The Claude app's own notifications can't be
  answered from outside.
- **sudo, ssh, git:** passwords and passphrases through their standard "askpass" option.
- **Your scripts:** `island ask "Deploy?" yes no` prints the chosen answer.

It only asks when you are elsewhere: if the asking terminal or app is the focused window, the
question stays there. The island always shows who is asking. It never takes the keyboard by itself: click the
field or press Super+Return to type. **Answer in terminal** hands the question back. It needs the
small `notchbar-ask` helper, built from source with `helper/install.sh` (needs Rust). Setup and
the security model: [docs/prompts.md](docs/prompts.md).

### Optional extras

- **AI chat.** Super+I (or a click on the mascot) opens Gemini or ChatGPT in a small window, using
  your normal web sign-in; no API key needed. If you prefer, it can use a local `gemini` or
  `ollama` command, or your own Gemini / OpenAI API key, inside the AI tab.
- **Voice agent** (off by default). Press Super+Alt+Space, speak in English, Hindi or Bengali,
  and [Claude Code](https://claude.com/claude-code) does the request. Speech is recognised on
  your machine with whisper.cpp and replies are read aloud with Piper. The island shows each step.
  It runs with your own Claude Code permissions. Details: [docs/voice-agent.md](docs/voice-agent.md).
- **Clipboard history (the Shelf's Recent list), notes and weather** are off until you turn them on.

### Desktop tweaks

A small set of shell tweaks on a separate **Desktop** settings page. All are off by default and
every one is undone when you switch it off or disable the extension.

- Move the clock to the right, hide the keyboard layout indicator, hide the notification dot
- Hide events, world clocks and weather in the calendar menu
- Start on the desktop instead of the overview, no workspace switcher pop-up, no desktop
  right-click menu
- Super only toggles the overview; hide the overview search box
- Bring windows that ask for attention to the front
- Animation speed for all of GNOME Shell
- Hide the top bar clock (the island shows it), move tray icons into the dashboard
- Quick Settings menu styled to match the island (on by default)

The transparent top bar, which turns solid black and fuses with the notch when a window is
maximized, is on by default and can be turned off on the Island page.

## Installation

### Requirements

| | Required | Optional |
| --- | --- | --- |
| GNOME Shell | 46–51 (Wayland or X11) | |
| Task alerts | bash 5+ or zsh, `gdbus` (part of GLib) | |
| Phone OTP | | [GSConnect](https://extensions.gnome.org/extension/1319/gsconnect/) and a paired Android phone |
| AI chat window | | WebKitGTK 6.0 (`gir1.2-webkit-6.0` on Debian/Ubuntu); otherwise your browser opens |
| Voice agent | | PipeWire (`pw-record`), Claude Code, and the files from `tools/voice-setup.sh` |

### Option 1: from the GitHub release (recommended)

1. Download `notchbar@snehangshu2002.github.io.shell-extension.zip` from the
   [latest release](https://github.com/snehangshu2002/notchbar/releases/latest).
2. Install it:

   ```bash
   gnome-extensions install --force notchbar@snehangshu2002.github.io.shell-extension.zip
   ```

3. Log out and back in. On Wayland, GNOME Shell only loads new extensions at login. On X11 you
   can press `Alt+F2`, type `r` and press Enter instead.
4. Turn it on:

   ```bash
   gnome-extensions enable notchbar@snehangshu2002.github.io
   ```

   Or use the **Extensions** app or **Extension Manager**, where it now shows up as Notchbar.

To update, download the new zip from the latest release, run the same `install --force` command
and log in again. There are no automatic updates.

### Option 2: from source

```bash
git clone https://github.com/snehangshu2002/notchbar.git
cd notchbar
glib-compile-schemas schemas/
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/notchbar@snehangshu2002.github.io
```

Log out and back in, then enable it as in Option 1. `git pull` updates it; log in again to load
the new code.

## Setup

Media, volume, alerts and the dashboard work right after you enable the extension. Task alerts,
OTP copy and the voice agent need one extra step each.

### Shell hook for task alerts

Add this line to the end of `~/.bashrc` or `~/.zshrc`:

```bash
source ~/.local/share/gnome-shell/extensions/notchbar@snehangshu2002.github.io/tools/shell-hook.sh
```

Open a new terminal and run something slow, for example `sleep 12`. The island shows a spinner
after 10 seconds and a green flash when it ends.

- Change the threshold in the settings (**Task alert threshold**), or per shell with
  `DI_TASK_THRESHOLD=30` before the `source` line.
- Turn it off for one shell with `DI_DISABLE=1`.
- In bash the hook steps aside if another `DEBUG` trap is already set (for example by
  bash-preexec).

### The `island` command

To report a command explicitly, put the `island` helper on your `PATH`:

```bash
ln -s ~/.local/share/gnome-shell/extensions/notchbar@snehangshu2002.github.io/tools/island ~/.local/bin/island
```

```bash
island run make release           # shows on the island at once, exits with make's exit code
island run -- python train.py     # use -- if the command starts with a dash
island progress 0.4               # from inside `island run`, shows a progress bar
```

If the extension is not running, the command still runs normally.

### Phone OTPs

1. Install [GSConnect](https://extensions.gnome.org/extension/1319/gsconnect/) and the
   [KDE Connect app](https://kdeconnect.kde.org/) on your Android phone, and pair them.
2. In KDE Connect on the phone, allow **Send notifications** and make sure your SMS app is allowed
   to sync.

The next verification code that arrives on your phone appears on the island.

### Voice agent

```bash
~/.local/share/gnome-shell/extensions/notchbar@snehangshu2002.github.io/tools/voice-setup.sh
```

This builds whisper.cpp and downloads the speech models (about 0.65 GB, checked against pinned
hashes) into `~/.local/share/dynamic-island/voice`. Then turn on **Voice agent** on the
**Extras** settings page. You need [Claude Code](https://claude.com/claude-code) installed and
signed in.

## Settings

Open them with `gnome-extensions prefs notchbar@snehangshu2002.github.io`, or from the
Extensions app. There are three pages.

**Island**

| Setting | Default | Notes |
| --- | --- | --- |
| Island style | macOS Notch | Docked to the top edge with curved ears, or Floating Pill |
| Monitor placement | Primary monitor | Primary, active (the monitor with the focused window) or all monitors |
| Animation style | macOS Spring | macOS Spring, Fluid, Smooth, Default, Bouncy or Snappy |
| macOS transparent top bar | On | Transparent over the desktop, solid black when a window is maximized |
| Dashboard width / height | 560 × 330 | Size of the opened dashboard |
| Expand on hover | Off | Open details while the pointer is over the island |
| Hide when idle | Off | Fade out when there is nothing to show; hover the top edge to reveal |
| Notification banner peek | On | New notifications peek out of the island |
| Scroll wheel volume | On | Scroll on the island or media card |
| Task alert threshold | 10 s | Minimum command duration for task alerts |
| Keep awake during tasks | Off | Inhibit idle and sleep while a developer task is running (`caffeine-during-tasks`) |
| Clear OTP from clipboard | 60 s | 0 keeps it |
| System alerts | All on | Lock keys, Do Not Disturb, power, removable drives, Bluetooth |

**Extras:** **Setup and Health Check** (live status and copyable setup commands for the shell
hook, `island` CLI, `notchbar-ask`, GSConnect and WebKitGTK 6.0 without editing your files), Shelf
(file drop area, Recent clipboard, shortcut), prompts (on/off, passwords, wait time, shortcut,
helper path, setup lines), mascot (shape, colour, idle layout), AI chat backend and shortcut, voice
agent, notes, weather (location and units).

**Desktop:** the [desktop tweaks](#desktop-tweaks) listed above.

## Keyboard shortcuts

| Shortcut | Action | Notes |
| --- | --- | --- |
| Super+I | Open or close AI chat | Can be changed in Extras |
| Super+V | Open or close the Shelf | Only while Recent clipboard is on |
| Super+Return | Type into the prompt on the island | Only while prompts are on and one is showing |
| Super+Alt+Space | Start or stop listening | Only while the voice agent is on; pressing it while it works cancels |
| Right-click the island | Pin the current activity open | Right-click again to unpin |

## Privacy and network use

- **No telemetry.** The extension itself makes no network requests unless you turn on a feature
  that needs one.
- **Weather** contacts [Open-Meteo](https://open-meteo.com/) only when you turn it on.
- **AI chat** talks to the service you choose, only when you use it. API keys, if you store any,
  are kept in dconf as plain text; the default web mode needs no key.
- **Voice agent** recognises speech on your machine; only the text of your request goes to Claude.
- **OTP codes, clipboard contents, notes and AI conversations are never logged.** Clipboard
  history lives in memory only and never includes OTPs.
- **Task alerts** send only the command line, exit code and duration over the local session bus.
- **Shelf** items are kept in memory only. Images pasted into the Shelf are written to
  `~/.cache/notchbar/shelf` (the newest 30 are kept), because a copied image has no file of its own.

## Contributing

Contributions are welcome. Architecture, the task D-Bus API, the development setup, tests and
the release process are in [docs/development.md](docs/development.md).

## Compatibility

| | Status |
| --- | --- |
| GNOME Shell 46 | Tested |
| GNOME Shell 47–50 | Tested in headless test sessions (47.10, 48.8, 49.10, 50.6); not yet on a real desktop |
| GNOME Shell 51 | Tested in headless test sessions (51.1); not yet on a real desktop |
| Wayland | Tested |
| X11 | Expected to work, not fully tested |
| Multi-monitor | Primary, active or all monitors |

> [!WARNING]
> GNOME Shell 47–51 support was tested only in isolated test sessions (headless GNOME in
> containers, with simulated media players, batteries and devices), not yet on a real desktop.
> If something doesn't work or looks wrong on your GNOME version, please
> [open an issue](https://github.com/snehangshu2002/notchbar/issues/new) with your GNOME version
> (`gnome-shell --version`), your distribution, and the log from
> `journalctl -b -o cat /usr/bin/gnome-shell | grep -i notchbar`.

Parts of the extension use GNOME Shell internals (OSD, message tray, top bar), which change
between releases. Newer GNOME versions are added after the full test suite passes on them.
On GNOME 50 and later, GNOME's own Super+V (notification list) wins over the island's clipboard
shortcut; the Extras page warns about this and lets you pick another shortcut.

## Troubleshooting

- **Nothing appears after installing.** Log out and back in (Wayland), then check that it is
  enabled with `gnome-extensions info notchbar@snehangshu2002.github.io`.
- **Errors.** Run `journalctl -f -o cat /usr/bin/gnome-shell` and look for lines mentioning
  `dynamic-island`. Please include them when you open an issue.
- **Task alerts do not show.** Open a new terminal after adding the `source` line, and check that
  the command ran longer than the threshold. In bash, another `DEBUG` trap disables the hook.
- **No OTPs.** Check that phone notifications reach your desktop through GSConnect at all, and
  that the message mentions a code, OTP, PIN or verification.
- **Super+I or Super+V does nothing.** Another extension or GNOME itself may use the same
  shortcut. The Extras page shows a warning under a shortcut GNOME also uses; change it there.

## Uninstall

```bash
gnome-extensions uninstall notchbar@snehangshu2002.github.io
```

Remove the `source` line from `~/.bashrc` / `~/.zshrc`, the `~/.local/bin/island` link,
`~/.cache/notchbar` (images pasted into the Shelf), and, if you used the voice agent,
`~/.local/share/dynamic-island`.

## Changelog

### 0.3.0 (2026-12-12)

- **Answer prompts in the island** (off by default): Claude Code permission requests and
  questions, sudo / ssh / git passwords and `island ask` from your scripts show up in the island
  and you answer there. While you're in the asking terminal, it asks there instead. Needs the
  small `notchbar-ask` helper, built from source (`helper/install.sh`, needs Rust). Details:
  [docs/prompts.md](docs/prompts.md).
- **Shelf and clipboard in one tab:** Pinned (files, links, pinned text) on top, Recent (your last
  15 copies, now including files copied in Files) below, with a pin button. Super+V opens it.
- Fixed a task alert that stayed on "Running" after a command finished in terminals that add
  their own prompt hooks (Ghostty, oh-my-posh).

### 0.2.2 (2026-12-12)

- Cleaner, smaller code: about 560 fewer lines, with duplicated save/load, settings-row, shortcut
  and window-placement code now shared.
- Less work while idle: island settings are no longer read on every animation frame, the side
  "ears" redraw once per frame, and media updates skip player changes that don't affect the island.
- Notchbar is now distributed through GitHub releases only, not extensions.gnome.org. Install
  and update it from the [latest release](https://github.com/snehangshu2002/notchbar/releases/latest).

### 0.2.1 (2026-12-12)

- **GNOME 47, 48, 49, 50 and 51 support** (full test suite on 47.10, 48.8, 49.10, 50.6 and 51.1,
  in isolated test sessions; please report any problem on a real desktop as an issue).
- Fixed a GNOME Shell 51 crash when the extension was disabled (for example by the screen lock)
  while the dashboard was open.
- Shortcut settings warn when GNOME itself uses the same keys. On GNOME 50 and later GNOME's shortcut wins,
  so the default Super+V for clipboard history may need changing.

### 0.2.0 (2026-12-11)

- **Spring motion** (new default style): the island opens and closes on a smooth spring that
  you can reverse mid-way; it keeps its speed instead of jumping. Corner rounding now moves with the size,
  and content cross-fades pick up where they left off. The older styles are still in settings.
- **Icon tabs:** dashboard sections are now icons; the open tab shows its name. Pages slide left or right
  depending on direction. Ctrl+Tab and Ctrl+1–9 switch tabs.
- **Calendar events:** click a day, type something like "Dinner 20:00" and press Enter. Days with events
  get a dot, and an alert rings 10 minutes before a timed event. GNOME calendars can be shown
  read-only (off by default). World clocks from GNOME Clocks appear under the agenda.
- **Reminders tab** (optional): a to-do list saved to `~/.local/share/dynamic-island/todo.json`.
- **Call tab:** while a call app or a browser call uses the microphone, shows the app, call length,
  a mute button, "Back to call" and a live preview of the call window.
- **System tab:** labelled bars, plus GPU load and CPU temperature where available.
- **Alert motions:** short bounce, shake, rise and bell animations on volume/brightness, task results and codes.
- Preparation for GNOME 51: the newer BoxLayout, volume/brightness pop-up and keyboard APIs are used when present.
- License is now GPL-3.0-or-later.

### 0.1.3 (2026-12-11)

- Easier-to-read text on the black island: text colours use four contrast levels, each at least 4.5:1.
  Days from other months, weekday letters, process headers and page arrows were too faint before.
- The calendar's today cell is now black on the accent colour, for better contrast.
- Small text in activity views is slightly bolder (weight 500).
- The album-colour glow dims itself on pale covers, so text over it stays readable.
- Page dots and arrows have a larger click area (20x20).

### 0.1.2 (2026-12-10)

- File Drop Shelf: drag files onto the expanded notch on Wayland, paste copied images such as screenshots,
  open the shelf by dragging onto the notch. A close crash and hover flicker are fixed.
- The notch's ears stay joined to the island while it is pressed.
- Window effects from other extensions no longer apply to the shelf's helper windows.

### 0.1.1 (2026-12-10)

- New UUID: `notchbar@snehangshu2002.github.io`.
- The notch's ears blend smoothly into the island's bottom corners.
- Tray icons that their app has hidden stay hidden.
- Fixed a GNOME Shell crash caused by clipboard image thumbnails.

### 0.1.0 (2026-12-10)

- First release.

## License and credits

Notchbar is free software under the [GNU General Public License v3.0 or later](LICENSE).

- The shell tweaks were written from scratch for this project.
- Phone notifications come through [GSConnect](https://github.com/GSConnect/gnome-shell-extension-gsconnect).
- The voice agent uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp),
  [Piper](https://github.com/rhasspy/piper) and [Claude Code](https://claude.com/claude-code).
