// SPDX-License-Identifier: GPL-3.0-or-later
// Run with: node tests/unit/notchGeometry.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source = readFileSync(new URL('../../core/notchGeometry.js', import.meta.url), 'utf8');
const {
    DEFAULT_NOTCH_HEIGHT,
    DEFAULT_NOTCH_WIDTH,
    computeCompactWingSize,
    computeExpandedNotchFrame,
    computeIslandPosition,
    estimateNotchWidthPx,
    inferNotchHeightFromAspect,
    matchAppleNotchModel,
    parseBigEndianU32,
    parseCompatible,
    parseShowNotchParam,
    resolveHardwareNotch,
} = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

let checks = 0;
const ok = fn => {
    fn();
    checks++;
};

// parseShowNotchParam
ok(() => {
    assert.equal(parseShowNotchParam('Y\n'), true);
    assert.equal(parseShowNotchParam('1'), true);
    assert.equal(parseShowNotchParam('true'), true);
    assert.equal(parseShowNotchParam('N\n'), false);
    assert.equal(parseShowNotchParam('0'), false);
    assert.equal(parseShowNotchParam('false'), false);
    assert.equal(parseShowNotchParam(''), null);
    assert.equal(parseShowNotchParam(null), null);
});

// parseBigEndianU32
ok(() => {
    assert.equal(parseBigEndianU32(new Uint8Array([0, 0, 0, 74])), 74);
    assert.equal(parseBigEndianU32(new Uint8Array([0, 0, 0, 64])), 64);
    assert.equal(parseBigEndianU32(new Uint8Array([0, 0, 1, 0])), 0);
    assert.equal(parseBigEndianU32(new Uint8Array([0, 0, 74])), 0);
    assert.equal(parseBigEndianU32(null), 0);
});

// parseCompatible & matchAppleNotchModel
ok(() => {
    const tokens = parseCompatible(Buffer.from('apple,j314s\0apple,t6000\0apple,arm-platform\0'));
    assert.deepEqual(tokens, ['apple,j314s', 'apple,t6000', 'apple,arm-platform']);
    assert.deepEqual(matchAppleNotchModel(tokens), {nativeWidth: 370, nativeHeight: 74});
    assert.deepEqual(matchAppleNotchModel(['apple,j316c']), {nativeWidth: 440, nativeHeight: 74});
    assert.deepEqual(matchAppleNotchModel(['apple,j413']), {nativeWidth: 360, nativeHeight: 64});
    assert.deepEqual(matchAppleNotchModel(['apple,j615']), {nativeWidth: 380, nativeHeight: 64});
    assert.equal(matchAppleNotchModel(['apple,j293', 'apple,t8103']), null);
    assert.equal(matchAppleNotchModel(['lenovo,thinkpad']), null);
});

// inferNotchHeightFromAspect
ok(() => {
    assert.equal(inferNotchHeightFromAspect(1512, 982), 37);
    assert.equal(inferNotchHeightFromAspect(1728, 1117), 37);
    assert.equal(inferNotchHeightFromAspect(1280, 832), 32);
    assert.equal(inferNotchHeightFromAspect(1440, 932), 32);
    assert.equal(inferNotchHeightFromAspect(3024, 1964), 74);
    assert.equal(inferNotchHeightFromAspect(1512, 945), 0);
    assert.equal(inferNotchHeightFromAspect(1920, 1080), 0);
    assert.equal(inferNotchHeightFromAspect(2560, 1440), 0);
});

// estimateNotchWidthPx
ok(() => {
    assert.equal(estimateNotchWidthPx(1512, 2, ['apple,j314s']), 185);
    assert.equal(estimateNotchWidthPx(1728, 2, ['apple,j316s']), 220);
    assert.equal(estimateNotchWidthPx(1280, 2, ['apple,j413']), 180);
    assert.equal(estimateNotchWidthPx(1440, 2, ['apple,j415']), 190);
    assert.equal(estimateNotchWidthPx(1600, 1, []), 200);
    assert.equal(estimateNotchWidthPx(360, 2, ['apple,j316s']), 144);
});

// resolveHardwareNotch
ok(() => {
    // mode 'off' disables even with Apple MacBook DT and overrides
    assert.deepEqual(resolveHardwareNotch({
        mode: 'off',
        overrideWidth: 200,
        overrideHeight: 38,
        detected: {showNotch: true, compatible: ['apple,j314s'], physicalHeight: 74},
        isBuiltinMonitor: true,
        monitorWidth: 1512,
        monitorHeight: 982,
        scale: 2,
    }), {width: 0, height: 0});

    // Asahi cropped mode (show_notch=N) -> no notch
    assert.deepEqual(resolveHardwareNotch({
        mode: 'auto',
        detected: {showNotch: false, compatible: ['apple,j314s'], physicalHeight: 74},
        isBuiltinMonitor: true,
        monitorWidth: 1512,
        monitorHeight: 945,
        scale: 2,
    }), {width: 0, height: 0});

    // Asahi with apple_dcp.show_notch=1 on MBP 14" (2x)
    assert.deepEqual(resolveHardwareNotch({
        mode: 'auto',
        detected: {showNotch: true, compatible: ['apple,j314s'], physicalHeight: 74},
        isBuiltinMonitor: true,
        monitorWidth: 1512,
        monitorHeight: 982,
        scale: 2,
    }), {width: 185, height: 37});

    // simpledrm / missing showNotch param on MBA 13" M2 with notch aspect ratio
    assert.deepEqual(resolveHardwareNotch({
        mode: 'auto',
        detected: {showNotch: null, compatible: ['apple,j413'], physicalHeight: 0},
        isBuiltinMonitor: true,
        monitorWidth: 1280,
        monitorHeight: 832,
        scale: 2,
    }), {width: 180, height: 32});

    // External monitor stays unnotched even if MacBook internal monitor has a notch
    assert.deepEqual(resolveHardwareNotch({
        mode: 'auto',
        detected: {showNotch: true, compatible: ['apple,j314s'], physicalHeight: 74},
        isBuiltinMonitor: false,
        monitorWidth: 2560,
        monitorHeight: 1440,
        scale: 1,
    }), {width: 0, height: 0});

    // Standard non-Apple PC stays unnotched in auto mode
    assert.deepEqual(resolveHardwareNotch({
        mode: 'auto',
        detected: {showNotch: null, compatible: [], physicalHeight: 0},
        isBuiltinMonitor: true,
        monitorWidth: 1920,
        monitorHeight: 1080,
        scale: 1,
    }), {width: 0, height: 0});

    // Manual 'on' with defaults and overrides on internal monitor only
    assert.deepEqual(resolveHardwareNotch({
        mode: 'on',
        isBuiltinMonitor: true,
        monitorWidth: 1920,
        monitorHeight: 1080,
        scale: 1,
    }), {width: DEFAULT_NOTCH_WIDTH, height: DEFAULT_NOTCH_HEIGHT});

    assert.deepEqual(resolveHardwareNotch({
        mode: 'on',
        overrideWidth: 210,
        overrideHeight: 40,
        isBuiltinMonitor: true,
        monitorWidth: 1920,
        monitorHeight: 1080,
        scale: 1,
    }), {width: 210, height: 40});

    assert.deepEqual(resolveHardwareNotch({
        mode: 'on',
        overrideWidth: 210,
        overrideHeight: 40,
        isBuiltinMonitor: false,
        monitorWidth: 2560,
        monitorHeight: 1440,
        scale: 1,
    }), {width: 0, height: 0});
});

// computeCompactWingSize — prove wings never overlap physical notch
ok(() => {
    assert.equal(computeCompactWingSize(100, 80, {width: 0, height: 0}), null);

    const monitorWidth = 1512;
    const notch = {width: 185, height: 37};
    const m = computeCompactWingSize(114, 76, notch, {outerPad: 12, innerGap: 10, minHeight: 32});
    assert.equal(m.height, 37);
    assert.equal(m.wingContentWidth, 114);
    assert.equal(m.gapWidth, 185 + 20);
    assert.equal(m.width, 185 + 2 * (12 + 114 + 10));

    const islandX = Math.round((monitorWidth - m.width) / 2);
    const notchLeft = Math.round((monitorWidth - notch.width) / 2);
    const notchRight = notchLeft + notch.width;
    const leftWingRight = islandX + 12 + m.wingContentWidth;
    const rightWingLeft = islandX + m.width - 12 - m.wingContentWidth;
    assert.ok(leftWingRight <= notchLeft - 9, `left wing (${leftWingRight}) clears notchLeft (${notchLeft})`);
    assert.ok(rightWingLeft >= notchRight + 9, `right wing (${rightWingLeft}) clears notchRight (${notchRight})`);
});

// computeExpandedNotchFrame — prove content starts below notchHeight and frame wraps notch
ok(() => {
    assert.deepEqual(computeExpandedNotchFrame([560, 330], {width: 0, height: 0}), {
        width: 560,
        height: 330,
        topInset: 0,
    });

    const osd = computeExpandedNotchFrame([280, 44], {width: 185, height: 37});
    assert.equal(osd.width, 280);
    assert.equal(osd.height, 44 + 37);
    assert.equal(osd.topInset, 37);

    // Very narrow expanded view beside a wide 220px notch expands horizontally to wrap it
    const narrow = computeExpandedNotchFrame([220, 44], {width: 220, height: 38});
    assert.equal(narrow.width, 220 + 48);
    assert.equal(narrow.height, 44 + 38);
    assert.equal(narrow.topInset, 38);
});

// computeIslandPosition — notch style stays y=0 (and keeps physical-notch wings centered with split),
// while pill style drops below physical notch and centers island + split together
ok(() => {
    const mon = {x: 0, y: 0, width: 1512, height: 982};
    const notch = {width: 185, height: 37};

    const docked = computeIslandPosition({monitor: mon, width: 560, height: 367, style: 'notch', topMargin: 6, notch});
    assert.equal(docked.y, 0);
    assert.equal(docked.x, Math.round((1512 - 560) / 2));

    const notchedSplit = computeIslandPosition({
        monitor: mon,
        width: 420,
        height: 37,
        style: 'notch',
        topMargin: 6,
        splitWidth: 34,
        splitHeight: 34,
        splitGap: 8,
        notch,
    });
    assert.equal(notchedSplit.y, 0);
    assert.equal(notchedSplit.x, Math.round((1512 - 420) / 2));
    assert.equal(notchedSplit.splitX, notchedSplit.x + 420 + 8);

    const flatNotchSplit = computeIslandPosition({
        monitor: mon,
        width: 200,
        height: 32,
        style: 'notch',
        topMargin: 6,
        splitWidth: 34,
        splitHeight: 34,
        splitGap: 8,
        notch: {width: 0, height: 0},
    });
    assert.equal(flatNotchSplit.y, 0);
    assert.equal(flatNotchSplit.x, Math.round((1512 - (200 + 8 + 34)) / 2));
    assert.equal(flatNotchSplit.splitX, flatNotchSplit.x + 200 + 8);

    const pill = computeIslandPosition({
        monitor: mon,
        width: 200,
        height: 32,
        style: 'pill',
        topMargin: 6,
        splitWidth: 34,
        splitHeight: 34,
        splitGap: 8,
        notch,
    });
    assert.equal(pill.y, 37 + 6);
    assert.equal(pill.x, Math.round((1512 - (200 + 8 + 34)) / 2));
    assert.equal(pill.splitX, pill.x + 200 + 8);
    assert.equal(pill.splitY, 43 - 1);
});

console.log(`notchGeometry: ${checks} test groups passed`);
