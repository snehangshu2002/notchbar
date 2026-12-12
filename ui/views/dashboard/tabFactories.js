import {CalendarTab} from './calendarTab.js';
import {SystemTab} from './systemTab.js';
import {NotificationsTab} from './notificationsTab.js';
import {TimerTab} from './timerTab.js';
import {ShelfView} from '../shelf/shelfView.js';
import {AiTab} from './aiTab.js';
import {NotesTab} from './notesTab.js';
import {RemindersTab} from './remindersTab.js';
import {CallTab} from './callTab.js';

// id -> (actions, view) => tab. A tab exposes `actor` and optionally `focus()`; it may call
// view.setBadge(id, count) for a count on its icon.
export const TAB_FACTORIES = {
    calendar: () => new CalendarTab(),
    system: actions => new SystemTab(actions),
    notifications: actions => new NotificationsTab(actions),
    timer: actions => new TimerTab(actions),
    shelf: (actions, view) => new ShelfView({
        onCountChanged: c => view.setBadge('shelf', c),
        copyText: text => actions.copyText(text),
        copyClip: id => actions.copyClip(id),
        removeClip: id => actions.removeClip(id),
        clearClips: () => actions.clearClips(),
        swipe: (dx, dy) => view.feedSwipe(dx, dy),
    }),
    ai: actions => new AiTab(actions),
    notes: actions => new NotesTab(actions),
    reminders: actions => new RemindersTab(actions),
    call: () => new CallTab(),
};
