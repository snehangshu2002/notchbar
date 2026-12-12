import Adw from 'gi://Adw';

import {makeRows} from './rows.js';
import {makeShortcutAdder} from './shortcutRow.js';
import {addPromptsGroup} from './promptsGroup.js';
import {addSetupGroup} from './setupGroup.js';

const SHAPES = [
    ['pixel', 'Pixel critter (walks)'],
    ['cloud', 'Cloud'],
    ['circle', 'Circle'],
    ['squircle', 'Squircle'],
    ['teardrop', 'Teardrop'],
    ['triangle', 'Triangle'],
    ['cube', 'Cube'],
    ['spark', 'Spark (animated)'],
];
const COLORS = [
    ['teal', 'Teal'],
    ['blue', 'Blue'],
    ['purple', 'Purple'],
    ['orange', 'Orange'],
    ['pink', 'Pink'],
    ['black', 'Black'],
    ['brown', 'Brown'],
    ['clay', 'Clay'],
];
const LAYOUTS = [
    ['with-date', 'Date and time'],
    ['with-stats', 'Time, CPU and RAM'],
    ['clean', 'Time only'],
];
const BACKENDS = [
    ['web', 'Web popout (sign in once, no key)'],
    ['cli', 'Local command (gemini or ollama)'],
    ['api', 'API key'],
];
const SERVICES = [
    ['gemini', 'Gemini'],
    ['chatgpt', 'ChatGPT'],
];
const UNITS = [
    ['celsius', 'Celsius'],
    ['fahrenheit', 'Fahrenheit'],
];

// Shelf, mascot, AI chat and the opt-in dashboard widgets.
export function buildExtrasPage(settings, extPath) {
    const page = new Adw.PreferencesPage({title: 'Extras', icon_name: 'applications-science-symbolic'});
    const {group, addSwitch, addCombo, addSpin, addEntry} = makeRows(settings);

    const addShortcut = makeShortcutAdder(settings);

    addSetupGroup(page, settings, extPath, {group});

    const shelf = group(page, 'Shelf', 'One tab for files you keep and what you copied lately. Pin a Recent item to keep it.');
    addSwitch(shelf, 'enable-file-shelf', 'File drop area', 'Drop files and links on the notch to hold them on the Shelf');
    addSwitch(shelf, 'enable-clipboard-history', 'Recent clipboard', 'Last 15 copied texts, images and files, in memory only; phone codes are never kept');
    addShortcut(shelf, 'clipboard-shortcut', 'Shelf shortcut (e.g. <Super>v)');

    addPromptsGroup(page, settings, extPath, {group, addSwitch, addSpin, addEntry, addShortcut});

    const mascot = group(page, 'Mascot Bot', 'A small companion in the idle island. Its eyes follow the pointer; click it to open AI chat.');
    addSwitch(mascot, 'mascot-enabled', 'Show the mascot');
    addCombo(mascot, 'mascot-shape', 'Shape', null, SHAPES);
    addCombo(mascot, 'mascot-color', 'Colour', null, COLORS);
    addCombo(mascot, 'mascot-layout', 'Idle island layout', null, LAYOUTS);

    const ai = group(page, 'AI Chat', 'Gemini or ChatGPT without an API key. Super+I toggles it from anywhere.');
    addSwitch(ai, 'enable-ai-chat', 'AI chat', 'AI tab, mascot click and keyboard shortcut');
    addCombo(ai, 'ai-backend', 'Backend', null, BACKENDS);
    addCombo(ai, 'ai-web-service', 'Web popout opens', null, SERVICES);
    addEntry(ai, 'ai-ollama-model', 'Ollama model');
    addShortcut(ai, 'ai-shortcut', 'Shortcut (e.g. <Super>i)');

    const voice = group(page, 'Voice Agent',
        'Press the shortcut, speak (English, Hindi or Bengali), press it again. Claude Code does the work ' +
        'with your own Claude Code permissions; the reply shows here and is read aloud. ' +
        'Run tools/voice-setup.sh once first.');
    addSwitch(voice, 'enable-voice-agent', 'Voice agent');
    addShortcut(voice, 'voice-shortcut', 'Shortcut (e.g. <Super><Alt>space)');
    addSwitch(voice, 'voice-speak-replies', 'Speak replies', 'English and Hindi; other languages are shown only');
    addEntry(voice, 'voice-model-dir', 'Voice files folder (empty = default)');

    const keys = group(page, 'AI API keys (optional)', 'Only for the API key backend. Stored in dconf as plain text; leave empty to never use them.');
    addEntry(keys, 'ai-gemini-api-key', 'Gemini API key', true);
    addEntry(keys, 'ai-gemini-model', 'Gemini model');
    addEntry(keys, 'ai-openai-api-key', 'OpenAI API key', true);
    addEntry(keys, 'ai-openai-model', 'OpenAI model');

    const widgets = group(page, 'Dashboard Widgets');
    addSwitch(widgets, 'enable-notes', 'Scratchpad', 'Notes saved to ~/.local/share/dynamic-island/scratchpad.txt');
    addSwitch(widgets, 'enable-reminders', 'Reminders', 'To-do list saved to ~/.local/share/dynamic-island/todo.json');
    addSwitch(widgets, 'enable-call-tab', 'Call tab', 'While a call app or a browser call holds the microphone: mute, back to call, live window preview');
    addSwitch(widgets, 'enable-weather', 'Weather', 'Asks Open-Meteo (internet) every 30 minutes; off means no network use');
    addEntry(widgets, 'weather-location', 'Weather city');
    addCombo(widgets, 'weather-units', 'Temperature unit', null, UNITS);
    addSwitch(widgets, 'show-desktop-calendars', 'Desktop calendars', 'Show events from GNOME Calendar / Evolution in the Calendar tab (read-only)');
    addSpin(widgets, 'event-alarm-minutes', 'Event alert', 'Minutes before a timed event to show an alert; 0 turns it off', 120);

    return page;
}
