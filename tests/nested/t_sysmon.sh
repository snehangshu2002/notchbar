# SysmonProvider (providers/sysmon.js): sampling, basic/detail modes, process table, cost,
# destroy. Takes ~110 s; if it hits the runner's 150 s limit set DI_TIMEOUT=240. Loaded directly: it is not wired into extension.js by this test.
URL="file://$HERE/../../providers/sysmon.js"
CORES=$(nproc)
shell_ticks() { ev "(()=>{const [ok,b]=GLib.file_get_contents('/proc/self/stat'); const s=new TextDecoder().decode(b); const f=s.slice(s.lastIndexOf(')')+2).split(' '); return String(+f[11] + +f[12]);})()" | sed 's/.*"\([0-9]*\)".*/\1/'; }
snap() { ev "JSON.stringify(global._snap)"; }
# Checks run in the shell; print one JSON verdict line each.
chk() { echo "   $1: $(ev "$2")"; }
BASIC='const s=global._snap, bad=[]; const pct=x=>typeof x==="number"&&x>=0&&x<=100;
 if(!pct(s.cpu.percent)) bad.push("cpu%"); if(s.cpu.cores!==null) bad.push("cores not null");
 if(!Array.isArray(s.cpu.history)||s.cpu.history.length<1||s.cpu.history.length>60) bad.push("history");
 if(!pct(s.mem.percent)||!(s.mem.totalBytes>s.mem.usedBytes&&s.mem.usedBytes>0)) bad.push("mem");
 if(!pct(s.swap.percent)||(s.swap.totalBytes===0&&s.swap.percent!==0)) bad.push("swap");
 for (const k of ["net","disk","load","uptimeSec","procs"]) if(s[k]!==null) bad.push(k+" not null");
 JSON.stringify({ok:bad.length===0, bad, keys:Object.keys(s).join(), cpu:s.cpu.percent, mem:s.mem, swap:s.swap})'
DETAIL='const s=global._snap, bad=[]; const pct=x=>typeof x==="number"&&x>=0&&x<=100;
 if(!Array.isArray(s.cpu.cores)||s.cpu.cores.length<1||!s.cpu.cores.every(pct)) bad.push("cores");
 const n=s.net; if(!n||!(n.rxBytesPerSec>=0)||!(n.txBytesPerSec>=0)||n.rxHistory.length<1||n.rxHistory.length>60||n.rxHistory.length!==n.txHistory.length) bad.push("net");
 const d=s.disk; if(!d||d.mount!=="/"||!pct(d.percent)||!(d.totalBytes>d.usedBytes&&d.usedBytes>0)) bad.push("disk");
 if(!s.load||s.load.length!==3||!s.load.every(x=>x>=0)) bad.push("load");
 if(!(s.uptimeSec>0)) bad.push("uptime");
 if(!s.procs||s.procs.length<1||s.procs.length>6||!s.procs.every(p=>p.pid>0&&p.name.length>0&&p.cpuPercent>=0&&p.memBytes>=0)) bad.push("procs");
 JSON.stringify({ok:bad.length===0, bad, cores:s.cpu.cores?.length, net:n&&[n.rxBytesPerSec,n.txBytesPerSec,n.rxHistory.length], disk:d, load:s.load, up:s.uptimeSec, procs:s.procs})'

echo "-- pure parsers"
ev "import('$URL').then(m => {
  const f = Array(60).fill('0'); f[10]='40'; f[11]='2'; f[20]='25';        // fields 14, 15, 24 (index = field - 4: 'S' is field 3)
  const tricky = '4242 (we ) ird (x) y) S ' + f.join(' ');
  const p = m.parseProcStat(tricky);
  // gdbus turns a backslash-n into a real newline, so build multi-line input explicitly.
  const L = (...lines) => lines.join(String.fromCharCode(10)) + String.fromCharCode(10);
  const cpu = m.parseCpuStat(L('cpu  100 0 50 800 50 0 0 0 0 0', 'cpu0 60 0 20 400 20 0 0 0 0 0', 'cpu1 40 0 30 400 30 0 0 0 0 0', 'intr 1'));
  const mem = m.parseMeminfo(L('MemTotal: 1000 kB', 'MemAvailable: 250 kB', 'SwapTotal: 0 kB', 'SwapFree: 0 kB'));
  const net = m.parseNetDev(L('h1', 'h2', '    lo: 999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0', '  eth0: 100 1 0 0 0 0 0 0 40 1 0 0 0 0 0 0', ' wlan0: 5 1 0 0 0 0 0 0 7 1 0 0 0 0 0 0'));
  global._parse = JSON.stringify({p, cpu, mem, net});
}).catch(e => { global._parse = 'ERR ' + e + ' ' + e.stack; }); 'ok'" >/dev/null
sleep 1
ev "global._parse"
echo "   expect name 'we ) ird (x) y', ticks 42, memBytes 102400; cpu total busy 150 all 1000 (idle+iowait=850), 2 cores; mem 1024000/256000; net rx 105 tx 47 (lo skipped)"

echo "-- create provider, basic mode"
ev "import('$URL').then(m => {
  global._snaps = 0; global._runs = 0; global._wall = [];
  global._sm = new m.SysmonProvider({onUpdate: s => { global._snaps++; global._snap = s; }});
  const orig = global._sm._run;
  global._sm._run = async function () { const t = GLib.get_monotonic_time(); const busy = this._busy; await orig.call(this); if (!busy) global._wall.push((GLib.get_monotonic_time() - t) / 1000); };
}); 'ok'" >/dev/null
sleep 1.2
echo "   first sample (cpu 0, history length 1):"; ev "JSON.stringify([global._snaps, global._snap?.cpu.percent, global._snap?.cpu.history.length])"
sleep 3.5
chk "basic fields/nulls" "$BASIC"
ev "JSON.stringify({snaps: global._snaps, hist: global._snap.cpu.history.length})"
echo "   (expect ~3 snapshots after ~5 s, one per 2 s)"

echo "-- no overlapping samples: a tick while busy is skipped"
ev "const sm=global._sm; sm._busy=true; const n=global._snaps; GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2500, ()=>{ global._skipped = global._snaps===n; sm._busy=false; return GLib.SOURCE_REMOVE; }); 'ok'" >/dev/null
sleep 2.8; ev "String(global._skipped)"

echo "-- cost: gnome-shell CPU ticks over 8 s, basic mode"
T0=$(shell_ticks); sleep 8; T1=$(shell_ticks); echo "   basic: $((T1-T0)) ticks in 8 s (1 tick = 10 ms CPU)"

echo "-- setDetail(true) schedules an immediate sample"
ev "global._n0 = global._snaps; global._sm.setDetail(true); 'ok'" >/dev/null
sleep 0.8; ev "JSON.stringify({gotSampleWithin0_8s: global._snaps > global._n0, cores: global._snap.cpu.cores?.length ?? null, procs: global._snap.procs?.length ?? null})"
sleep 3
chk "detail fields" "$DETAIL"
ev "JSON.stringify(global._snap.procs.map(p=>p.name+':'+p.cpuPercent))"

echo "-- numbers change (cpu history grows, uptime moves, net history grows)"
ev "global._a = JSON.stringify([global._snap.uptimeSec, global._snap.cpu.history.length, global._snap.net.rxHistory.length]); 'ok'" >/dev/null
sleep 2.5
ev "JSON.stringify({before: JSON.parse(global._a), after: [global._snap.uptimeSec, global._snap.cpu.history.length, global._snap.net.rxHistory.length]})"

echo "-- cost: detail mode over 8 s, and wall time per detail sample"
ev "global._wall.length = 0; 'ok'" >/dev/null
T0=$(shell_ticks); sleep 8; T1=$(shell_ticks); echo "   detail: $((T1-T0)) ticks in 8 s (1 tick = 10 ms CPU)"
ev "JSON.stringify({samples: global._wall.length, wallMs: global._wall.map(x=>Math.round(x*10)/10)})"
ev "JSON.stringify({procCount: global._sm._prevProcs.size})"

echo "-- CPU load shows up (2 busy loops for 6 s; $CORES cores)"
BURN=""
for i in 1 2; do timeout 6 sh -c 'while :; do :; done' & BURN="$BURN $!"; done
sleep 4.6
ev "JSON.stringify({cpu: global._snap.cpu.percent, cores: global._snap.cpu.cores, top: global._snap.procs.map(p=>p.name+':'+p.cpuPercent)})"
wait $BURN   # not a bare wait: that would also wait for the shell under test
sleep 2.5
echo "   after the loops end:"; ev "JSON.stringify({cpu: global._snap.cpu.percent, top: global._snap.procs.map(p=>p.name+':'+p.cpuPercent), hist: global._snap.cpu.history.slice(-5)})"

echo "-- network rate history is a list of sane numbers"
ev "JSON.stringify(global._snap.net.rxHistory.slice(-4))"

echo "-- setDetail(false) returns detail fields to null"
ev "global._sm.setDetail(false); 'ok'" >/dev/null
sleep 2.6
chk "back to basic" "$BASIC"
echo "-- re-enable detail: no stale-counter spike on net, procs"
ev "global._sm.setDetail(true); 'ok'" >/dev/null
sleep 1
ev "JSON.stringify({net: global._snap.net && [global._snap.net.rxBytesPerSec, global._snap.net.rxHistory.length], topCpu: global._snap.procs?.map(p=>p.cpuPercent)})"

echo "-- Phase 4: uid/own fields, setSort('mem' vs 'cpu'), killProcess safety + disposable sleep"
ev "const ps=global._snap.procs; JSON.stringify({hasUid:ps.every(p=>typeof p.uid==='number'||p.uid===null), hasOwn:ps.every(p=>typeof p.own==='boolean'), shellOwn:ps.find(p=>p.name==='gnome-shell')?.own ?? false})"
ev "global._sm.setSort('mem'); 'mem'" >/dev/null; sleep 1
ev "const m=global._snap.procs.map(p=>p.memBytes); JSON.stringify({memSorted: m.every((v,i)=>i===0||m[i-1]>=v)})"
ev "global._sm.setSort('cpu'); 'cpu'" >/dev/null; sleep 1
ev "const c=global._snap.procs.map(p=>p.cpuPercent); JSON.stringify({cpuSorted: c.every((v,i)=>i===0||c[i-1]>=v)})"
sleep 30 & SPID=$!
sleep 0.3
ev "Promise.all([global._sm.killProcess(1), global._sm.killProcess(global._sm._selfPid), global._sm.killProcess($SPID)]).then(r => { global._killRes = JSON.stringify(r); }); 'ok'" >/dev/null
sleep 0.8
ev "global._killRes"
kill -0 $SPID 2>/dev/null && echo "SLEEP STILL ALIVE" || echo "SLEEP TERMINATED"
wait $SPID 2>/dev/null || true

echo "-- destroy: updates stop, no timers left"
ev "global._sm.destroy(); global._n1 = global._snaps; JSON.stringify({timer: global._sm._timerId, idle: global._sm._idleId})"
sleep 4.5
ev "JSON.stringify({noMoreUpdates: global._snaps === global._n1})"
ev "global._sm.destroy(); global._sm.setDetail(true); 'second destroy and setDetail after destroy are harmless'"
echo "-- destroy during an in-flight sample"
ev "import('$URL').then(m => { global._snaps2 = 0; const s = new m.SysmonProvider({onUpdate: () => { global._snaps2++; }}); s.setDetail(true); s.destroy(); }); 'ok'" >/dev/null
sleep 3
ev "JSON.stringify({snapsAfterImmediateDestroy: global._snaps2})"
