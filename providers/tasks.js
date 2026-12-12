import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Priority} from '../core/activityQueue.js';
import {callerInfo} from './procInfo.js';

export const BUS_NAME = 'io.github.snehangshu2002.DynamicIsland';
export const OBJECT_PATH = '/io/github/snehangshu2002/DynamicIsland/Tasks';
const IFACE_NAME = `${BUS_NAME}.Tasks`;

const IFACE_XML = `<node>
  <interface name="${IFACE_NAME}">
    <method name="Start">
      <arg type="s" name="id" direction="in"/>
      <arg type="s" name="command" direction="in"/>
    </method>
    <method name="Progress">
      <arg type="s" name="id" direction="in"/>
      <arg type="d" name="fraction" direction="in"/>
    </method>
    <method name="Finish">
      <arg type="s" name="id" direction="in"/>
      <arg type="i" name="exitCode" direction="in"/>
      <arg type="d" name="durationSec" direction="in"/>
    </method>
  </interface>
</node>`;

// Any session client can call us, so keep what a caller can make us hold small.
const MAX_TASKS = 16;
const MAX_ID_LEN = 64;
const MAX_COMMAND_LEN = 200;
const MAX_HISTORY = 10;
const SUCCESS_SHOW_MS = 4000;
const FAILURE_SHOW_MS = 8000;
// A client's delayed Start can land after its Finish; ignore Starts for ids finished this recently.
const FINISHED_MEMORY_US = 60 * GLib.USEC_PER_SEC;
const MAX_FINISHED_MEMORY = 64;

// Session D-Bus service for terminal task events. Exit code and duration only:
// command output is never read. Clients call Start only once a command has run for the
// threshold (so short commands cost no D-Bus traffic) and the task shows at once; Finish is
// only flashed if the reported duration reaches `task-threshold-sec`.
export class TasksProvider {
    constructor(queue, settings) {
        this._queue = queue;
        this._settings = settings;
        this._tasks = new Map(); // id -> {command, startedUs, progress, terminal, ancestors}
        this._finished = new Map(); // id -> monotonic time of Finish
        this._finishedMeta = new Map(); // id -> {task, ancestors, terminal, finishedUs}
        this._history = []; // newest-first ring buffer, capped at MAX_HISTORY
        this._cancellable = new Gio.Cancellable();

        this._dbusImpl = Gio.DBusExportedObject.wrapJSObject(IFACE_XML, this);
        this._dbusImpl.export(Gio.DBus.session, OBJECT_PATH);
        this._nameId = Gio.bus_own_name_on_connection(Gio.DBus.session, BUS_NAME,
            Gio.BusNameOwnerFlags.NONE, null, () => {
                console.warn(`notchbar: could not own ${BUS_NAME}; task alerts still work via org.gnome.Shell`);
            });
    }

    get _thresholdUs() {
        return this._settings.get_int('task-threshold-sec') * GLib.USEC_PER_SEC;
    }

    _activityId(id) {
        return `task:${id}`;
    }

    _validId(id) {
        return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LEN;
    }

    _returnVoid(invocation) {
        try {
            invocation.return_value(null);
        } catch (e) {
            console.debug(`notchbar: task Start reply failed: ${e.message}`);
        }
    }

    // D-Bus methods (names must match the XML; StartAsync keeps the `(ss)` signature).
    StartAsync(params, invocation) {
        try {
            const [id, command] = params ?? [];
            if (!this._validId(id) || this._recentlyFinished(id)) {
                this._returnVoid(invocation);
                return;
            }
            this._dropTask(id);
            if (this._tasks.size >= MAX_TASKS) {
                this._returnVoid(invocation);
                return;
            }

            const task = {
                command: String(command).slice(0, MAX_COMMAND_LEN),
                startedUs: GLib.get_monotonic_time(),
                progress: null,
                terminal: null,
                ancestors: [],
            };
            this._tasks.set(id, task);
            this._pushAllRunning();
            this._returnVoid(invocation);

            const sender = invocation.get_sender();
            if (sender) {
                callerInfo(sender, this._cancellable, info => {
                    if (this._cancellable.is_cancelled())
                        return;
                    this._applyCallerInfo(id, task, info);
                });
            }
        } catch (e) {
            console.warn(`notchbar: task Start failed: ${e.message}`);
            this._returnVoid(invocation);
        }
    }

    _applyCallerInfo(id, task, info) {
        const terminal = info?.terminal ?? null;
        const ancestors = info?.ancestors ?? [];
        task.terminal = terminal;
        task.ancestors = ancestors;

        if (this._tasks.get(id) === task) {
            this._pushRunning(id, task);
            return;
        }

        const meta = this._finishedMeta.get(id);
        if (!meta || meta.task !== task)
            return;

        meta.terminal = terminal;
        meta.ancestors = ancestors;
        for (const entry of this._history) {
            if (entry._task === task) {
                entry.terminal = terminal;
                break;
            }
        }

        const act = this._queue?.get(this._activityId(id));
        if (act && act.source === 'tasks' && act.data?.state !== 'running') {
            const elapsedMs = Math.floor((GLib.get_monotonic_time() - meta.finishedUs) / 1000);
            const remainingMs = Math.max(200, act.timeoutMs - elapsedMs);
            this._queue.push({
                ...act,
                data: {
                    ...act.data,
                    runningCount: this._tasks.size,
                    canFocus: Boolean(this._findWindow(ancestors)),
                    terminal,
                },
                timeoutMs: remainingMs,
            });
        }
    }

    _recentlyFinished(id) {
        const now = GLib.get_monotonic_time();
        for (const [fid, at] of this._finished) {
            if (now - at > FINISHED_MEMORY_US)
                this._finished.delete(fid);
        }
        return this._finished.has(id);
    }

    Progress(id, fraction) {
        const task = this._tasks.get(id);
        if (!task || !Number.isFinite(fraction))
            return;
        task.progress = Math.min(1, Math.max(0, fraction));
        this._pushRunning(id, task);
    }

    _rememberBounded(map, id, value) {
        map.delete(id);
        map.set(id, value);
        if (map.size > MAX_FINISHED_MEMORY)
            map.delete(map.keys().next().value);
    }

    Finish(id, exitCode, durationSec) {
        const task = this._tasks.get(id);
        if (!task)
            return;

        const now = GLib.get_monotonic_time();
        this._rememberBounded(this._finished, id, now);

        // Prefer the caller's duration (it saw the real start); fall back to ours.
        const ourSec = (now - task.startedUs) / GLib.USEC_PER_SEC;
        const duration = Number.isFinite(durationSec) && durationSec >= 0 ? durationSec : ourSec;
        const success = exitCode === 0;
        const state = success ? 'success' : 'failure';

        this._rememberBounded(this._finishedMeta, id, {
            task,
            ancestors: task.ancestors,
            terminal: task.terminal,
            finishedUs: now,
        });

        this._history.unshift({
            id,
            command: task.command,
            exitCode,
            durationSec: duration,
            state,
            finishedAt: Date.now(),
            terminal: task.terminal,
            _task: task,
        });
        if (this._history.length > MAX_HISTORY)
            this._history.length = MAX_HISTORY;

        if (duration * GLib.USEC_PER_SEC < this._thresholdUs) {
            this._dropTask(id);
            return;
        }

        this._tasks.delete(id);
        this._queue.push({
            id: this._activityId(id),
            source: 'tasks',
            priority: Priority.TASK_FINISHED,
            view: 'task',
            data: {
                id,
                command: task.command,
                state,
                exitCode,
                durationSec: duration,
                runningCount: this._tasks.size,
                canFocus: Boolean(this._findWindow(task.ancestors)),
                terminal: task.terminal,
            },
            timeoutMs: success ? SUCCESS_SHOW_MS : FAILURE_SHOW_MS,
            sticky: false,
        });
        this._pushAllRunning();
    }

    // Checked against GNOME Shell / Mutter 46: global.get_window_actors(),
    // MetaWindow.get_pid() (also works for Wayland clients), and Main.activateWindow(win).
    _findWindow(ancestors) {
        if (!ancestors?.length)
            return null;
        try {
            for (const actor of global.get_window_actors()) {
                const win = actor.meta_window;
                const pid = win?.get_pid?.();
                if (pid > 0 && ancestors.includes(pid))
                    return win;
            }
        } catch {
            return null;
        }
        return null;
    }

    focusTask(id) {
        const ancestors = this._tasks.get(id)?.ancestors ??
            this._finishedMeta.get(id)?.ancestors;
        const win = this._findWindow(ancestors);
        if (!win)
            return false;
        try {
            Main.activateWindow(win);
            return true;
        } catch (e) {
            console.warn(`notchbar: focusTask failed: ${e.message}`);
            return false;
        }
    }

    getHistory() {
        return this._history.map(({id, command, exitCode, durationSec, state, finishedAt, terminal}) => ({
            id,
            command,
            exitCode,
            durationSec,
            state,
            finishedAt,
            terminal,
        }));
    }

    _pushAllRunning() {
        for (const [id, task] of this._tasks)
            this._pushRunning(id, task);
    }

    _pushRunning(id, task) {
        this._queue.push({
            id: this._activityId(id),
            source: 'tasks',
            priority: Priority.TASK_RUNNING,
            view: 'task',
            data: {
                id,
                command: task.command,
                state: 'running',
                startedUs: task.startedUs,
                progress: task.progress,
                runningCount: this._tasks.size,
                canFocus: Boolean(this._findWindow(task.ancestors)),
                terminal: task.terminal,
            },
            timeoutMs: 0,
            sticky: true,
        });
    }

    _dropTask(id) {
        if (!this._tasks.delete(id))
            return;
        this._queue.remove(this._activityId(id));
        this._pushAllRunning();
    }

    destroy() {
        this._cancellable.cancel();
        this._tasks.clear();
        // Finished flashes are not in _tasks; clear all task activities still on screen.
        for (const a of this._queue.all.filter(act => act.source === 'tasks'))
            this._queue.remove(a.id);
        this._finished.clear();
        this._finishedMeta.clear();
        this._history = [];
        Gio.bus_unown_name(this._nameId);
        this._dbusImpl.unexport();
        this._dbusImpl = null;
        this._queue = null;
        this._settings = null;
    }
}
