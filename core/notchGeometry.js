// SPDX-License-Identifier: GPL-3.0-or-later
// Pure geometry and detection logic for displays with a physical camera notch
// (zero GI imports so it runs directly under Node unit tests as well as GJS).

export const DEFAULT_NOTCH_WIDTH = 190;
export const DEFAULT_NOTCH_HEIGHT = 34;
export const MAX_NOTCH_WIDTH = 400;
export const MAX_NOTCH_HEIGHT = 80;
export const MIN_EXPANDED_SIDE_PAD = 24;

// Apple Silicon laptops with a physical display notch and their cutout sizes in native pixels.
export const APPLE_NOTCH_MODELS = Object.freeze({
    j314: {nativeWidth: 370, nativeHeight: 74},
    j414: {nativeWidth: 370, nativeHeight: 74},
    j514: {nativeWidth: 370, nativeHeight: 74},
    j614: {nativeWidth: 370, nativeHeight: 74},
    j316: {nativeWidth: 440, nativeHeight: 74},
    j416: {nativeWidth: 440, nativeHeight: 74},
    j516: {nativeWidth: 440, nativeHeight: 74},
    j616: {nativeWidth: 440, nativeHeight: 74},
    j413: {nativeWidth: 360, nativeHeight: 64},
    j613: {nativeWidth: 360, nativeHeight: 64},
    j713: {nativeWidth: 360, nativeHeight: 64},
    j415: {nativeWidth: 380, nativeHeight: 64},
    j615: {nativeWidth: 380, nativeHeight: 64},
    j715: {nativeWidth: 380, nativeHeight: 64},
});

export function parseShowNotchParam(text) {
    if (text === null || text === undefined)
        return null;
    const s = String(text).trim().toLowerCase();
    if (s === 'y' || s === '1' || s === 'true')
        return true;
    if (s === 'n' || s === '0' || s === 'false')
        return false;
    return null;
}

export function parseBigEndianU32(bytes) {
    if (!bytes || bytes.length < 4)
        return 0;
    const value = (((bytes[0] << 24) >>> 0) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    // Matches the Asahi kernel's MAX_NOTCH_HEIGHT sanity guard against garbage properties.
    return value > 200 ? 0 : value;
}

export function parseCompatible(input) {
    if (!input)
        return [];
    const str = typeof input === 'string' ? input : new TextDecoder().decode(input);
    return str
        .split('\0')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
}

export function matchAppleNotchModel(compatibleTokens) {
    for (const token of compatibleTokens ?? []) {
        const m = /^apple,(j\d{3})/.exec(String(token).trim().toLowerCase());
        if (m && APPLE_NOTCH_MODELS[m[1]])
            return APPLE_NOTCH_MODELS[m[1]];
    }
    return null;
}

// Notched MacBook panels sit above a 16:10 workspace strip; when apple_dcp exposes the notch,
// the logical monitor height exceeds monitorWidth * 10 / 16 by the notch height (~32–38 px).
export function inferNotchHeightFromAspect(monitorWidth, monitorHeight) {
    if (!(monitorWidth > 0 && monitorHeight > 0))
        return 0;
    const excess = Math.round(monitorHeight - (monitorWidth * 10) / 16);
    return excess >= 20 && excess <= MAX_NOTCH_HEIGHT ? excess : 0;
}

export function estimateNotchWidthPx(monitorWidth, scale, compatibleTokens) {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const maxW = monitorWidth > 0 ? Math.min(MAX_NOTCH_WIDTH, Math.floor(monitorWidth * 0.4)) : MAX_NOTCH_WIDTH;
    const model = matchAppleNotchModel(compatibleTokens);
    const raw = model
        ? Math.round(model.nativeWidth / s)
        : monitorWidth > 0
            ? Math.round(monitorWidth * 0.125)
            : DEFAULT_NOTCH_WIDTH;
    return Math.min(maxW, Math.max(Math.min(120, maxW), raw));
}

export function resolveHardwareNotch({
    mode = 'auto',
    overrideWidth = 0,
    overrideHeight = 0,
    detected = null,
    isBuiltinMonitor = false,
    monitorWidth = 0,
    monitorHeight = 0,
    scale = 1,
} = {}) {
    if (mode === 'off' || monitorWidth <= 0 || !isBuiltinMonitor)
        return {width: 0, height: 0};

    const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const det = detected ?? {};
    const compatible = det.compatible ?? [];
    const model = matchAppleNotchModel(compatible);
    const physicalH = det.physicalHeight > 0 ? det.physicalHeight : (model?.nativeHeight ?? 0);

    let width = 0;
    let height = 0;

    if (mode === 'auto') {
        if (det.showNotch === false)
            return {width: 0, height: 0};
        const aspectH = inferNotchHeightFromAspect(monitorWidth, monitorHeight);
        const active = det.showNotch === true
            ? (physicalH > 0 || aspectH > 0)
            : (det.physicalHeight > 0 || Boolean(model)) && aspectH > 0;
        if (!active)
            return {width: 0, height: 0};

        height = overrideHeight > 0
            ? overrideHeight
            : (physicalH > 0 ? Math.ceil(physicalH / s) : aspectH);
        width = overrideWidth > 0
            ? overrideWidth
            : estimateNotchWidthPx(monitorWidth, s, compatible);
    } else {
        height = overrideHeight > 0
            ? overrideHeight
            : (physicalH > 0 ? Math.ceil(physicalH / s) : DEFAULT_NOTCH_HEIGHT);
        width = overrideWidth > 0
            ? overrideWidth
            : (compatible.length > 0 ? estimateNotchWidthPx(monitorWidth, s, compatible) : DEFAULT_NOTCH_WIDTH);
    }

    const maxW = Math.min(MAX_NOTCH_WIDTH, Math.floor(monitorWidth * 0.4));
    width = Math.min(maxW, Math.max(0, Math.round(width)));
    height = Math.min(MAX_NOTCH_HEIGHT, Math.max(0, Math.round(height)));

    if (width <= 0 || height <= 0)
        return {width: 0, height: 0};
    return {width, height};
}

// Symmetric wing sizing so left and right compact content flank the hardware notch cleanly.
export function computeCompactWingSize(leftWidth, rightWidth, notch, {
    outerPad = 12,
    innerGap = 10,
    minHeight = 32,
} = {}) {
    if (!notch || notch.width <= 0 || notch.height <= 0)
        return null;
    const wingContentWidth = Math.max(0, Math.ceil(leftWidth), Math.ceil(rightWidth));
    const wingSide = outerPad + wingContentWidth + innerGap;
    const width = notch.width + 2 * wingSide;
    const height = Math.max(minHeight, notch.height);
    return {
        width,
        height,
        wingContentWidth,
        wingSide,
        notchWidth: notch.width,
        gapWidth: notch.width + 2 * innerGap,
    };
}

// Expanded frames wrap wider than the physical notch and push content down by topInset.
export function computeExpandedNotchFrame(size, notch, {minSidePad = MIN_EXPANDED_SIDE_PAD} = {}) {
    const [baseW, baseH] = size;
    if (!notch || notch.width <= 0 || notch.height <= 0)
        return {width: baseW, height: baseH, topInset: 0};
    return {
        width: Math.max(baseW, notch.width + 2 * minSidePad),
        height: baseH + notch.height,
        topInset: notch.height,
    };
}

export function computeIslandPosition({
    monitor,
    width,
    height,
    style,
    topMargin = 0,
    splitWidth = 0,
    splitHeight = 0,
    splitGap = 8,
    notch = null,
}) {
    const notchH = notch?.height > 0 ? notch.height : 0;
    const y = style === 'notch' ? monitor.y : monitor.y + notchH + topMargin;
    const wrapPhysicalNotch = style === 'notch' && (notch?.width > 0);
    const total = !wrapPhysicalNotch && splitWidth > 0 ? width + splitGap + splitWidth : width;
    const x = Math.round(monitor.x + (monitor.width - total) / 2);
    const splitX = x + Math.round(width) + (splitWidth > 0 ? splitGap : 0);
    const splitY = Math.round(y + (height - splitHeight) / 2);
    return {x, y, width, height, splitX, splitY};
}
