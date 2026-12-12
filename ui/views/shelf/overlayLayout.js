// Where the GTK drop/drag helper window (tools/shelf-dnd.js) has to sit over the Shelf, and
// where its drag-out hit boxes go: one per pinned file row, "Drag All", and one per Recent
// image tile (or the open image preview), which carry `clipId` instead of `uris`. Positions
// are stage coordinates; rows are relative to the layout's origin.

const HIDDEN = Object.freeze({visible: false, x: 0, y: 0, width: 0, height: 0, rows: []});

function boundsOf(actor) {
    const [x, y] = actor.get_transformed_position();
    const [w, h] = actor.get_transformed_size();
    return {x, y, w, h};
}

// shelf: {actor, scroll, uriItems: [ShelfItem], clipItems: [{id, actor}], dragAllBtn, uris}
export function computeOverlayLayout(shelf) {
    if (!shelf.actor.mapped)
        return HIDDEN;

    // Hidden rows keep a stale allocation; only what is on screen can be grabbed.
    const uriItems = shelf.uriItems.filter(item => item.main.mapped);
    const clipItems = (shelf.clipItems ?? []).filter(c => c.actor.mapped);
    if (uriItems.length === 0 && clipItems.length === 0) {
        const a = boundsOf(shelf.actor);
        return {
            visible: a.w >= 4 && a.h >= 4,
            x: Math.round(a.x),
            y: Math.round(a.y),
            width: Math.max(1, Math.round(a.w)),
            height: Math.max(1, Math.round(a.h)),
            rows: [],
        };
    }

    const s = boundsOf(shelf.scroll);
    const rawRows = [];
    // Only the part of a row the scroll view actually shows can be grabbed.
    const visiblePart = actor => {
        const r = boundsOf(actor);
        const top = Math.max(s.y, r.y);
        const bottom = Math.min(s.y + s.h, r.y + r.h);
        if (bottom - top < 4 || r.w < 4)
            return null;
        return {x: Math.round(r.x), y: Math.round(top), width: Math.round(r.w), height: Math.round(bottom - top)};
    };
    for (const item of uriItems) {
        const part = visiblePart(item.main);
        if (part)
            rawRows.push({uris: [item.uri], name: item.name, ...part});
    }
    for (const clip of clipItems) {
        const part = visiblePart(clip.actor);
        if (part)
            rawRows.push({clipId: clip.id, name: 'Image', ...part});
    }
    const drag = shelf.dragAllBtn;
    if (drag.visible && drag.mapped) {
        const d = boundsOf(drag);
        if (d.w >= 4 && d.h >= 4) {
            rawRows.push({uris: shelf.uris, name: `${shelf.uris.length} items`, x: Math.round(d.x),
                y: Math.round(d.y), width: Math.round(d.w), height: Math.round(d.h)});
        }
    }

    const x = Math.round(s.x);
    const y = Math.round(s.y);
    const maxRight = rawRows.reduce((m, r) => Math.max(m, r.x + r.width), Math.round(s.x + s.w));
    const maxBottom = rawRows.reduce((m, r) => Math.max(m, r.y + r.height), Math.round(s.y + s.h));
    return {
        visible: true,
        x,
        y,
        width: Math.max(1, maxRight - x),
        height: Math.max(1, maxBottom - y),
        rows: rawRows.map(r => ({...r, x: r.x - x, y: r.y - y})),
    };
}
