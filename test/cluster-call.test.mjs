// Cluster call-screen mouse + absolute mute/privacy (2026-12-21):
// canvas clicks must scale CSS (426x241) -> native 480x272, land in
// the descriptor callOpt row bands, set callSel, and send exactly
// the command Enter on that row sends. Mute/privacy commands carry
// the DESIRED state (1/0), never a bare toggle.
// Run: node test/cluster-call.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'public', 'cluster.html'), 'utf8');
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

async function loadCluster() {
  const cmds = [], timers = [], handlers = {};
  let bcInst = null;
  const ctx = { measureText: () => ({ width: 10 }), fillRect() {},
    fillText() {}, drawImage() {}, save() {}, restore() {},
    translate() {}, rotate() {}, strokeRect() {} };
  const canvas = { getContext: () => ctx, focus() {},
    addEventListener: (t, fn) => { handlers[t] = fn; },
    // CSS box 426x241 at an offset: clicks must subtract the
    // offset AND scale to native 480x272.
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 426, height: 241 }) };
  const sandbox = {
    c: canvas, console, Date, Math, JSON, Promise,
    Image: class {},
    BroadcastChannel: class {
      constructor() { bcInst = this; }
      postMessage(m) { if (m.t === 'clusterCmd') cmds.push([m.cmd, m.value]); }
    },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: {}, window: {},
    document: { fonts: { load: () => Promise.resolve() } },
    fetch: () => Promise.resolve({ ok: true, json: async () => ({}) }),
    addEventListener: (t, fn) => { handlers[t] = fn; },
    setInterval: () => 0,
    setTimeout: fn => { timers.push(fn); return timers.length; },
    clearTimeout() {},
    requestAnimationFrame: fn => fn(),
  };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  await new Promise(r => setImmediate(r)); // restore fetch settles
  const fireTimers = () => { while (timers.length) timers.shift()(); };
  fireTimers(); // key-on glow -> remembered screen (menu)
  const clickNative = (nx, ny) => handlers.click({
    clientX: 10 + nx / 480 * 426, clientY: 20 + ny / 272 * 241 });
  const key = k => handlers.keydown({ key: k, preventDefault() {} });
  const broadcast = call => bcInst.onmessage({ data: { t: 'clusterState',
    s: { call, climate: { temp: 72, fan: 3, power: true }, song: {},
         sourceId: 'usb', heading: 0, outsideTempF: 72 } } });
  return { cmds, clickNative, key, broadcast };
}

// Incoming: Accept y131-166, Reject y167-203, x123-408.
// Reject at native y185 is CSS y~164 -- inside the Accept band if
// the click were not scaled, so this also proves CSS->native scale.
{
  const { cmds, clickNative, broadcast } = await loadCluster();
  broadcast({ state: 'ringing', name: 'Alex Rivera', number: '5550101' });
  clickNative(50, 145);   // left of highlight: no-op
  clickNative(409, 145);  // right of highlight: no-op
  clickNative(200, 120);  // above Accept row: no-op
  assert.deepEqual(cmds, []);
  clickNative(200, 145);  // Accept
  assert.deepEqual(cmds, [['accept', undefined]]);
  clickNative(200, 185);  // Reject (still incoming until AS active)
  assert.deepEqual(cmds, [['accept', undefined], ['reject', undefined]]);
}

// Active: End y94-130, Privacy y131-166, Mute y167-203.
// Mute/privacy send desired state from the broadcast call object.
{
  const { cmds, clickNative, broadcast } = await loadCluster();
  broadcast({ state: 'active', name: 'X', number: '1', startedAt: Date.now(),
              muted: false, privacy: true });
  clickNative(200, 93);   // above End: no-op
  clickNative(200, 204);  // below Mute: no-op
  clickNative(409, 110);  // right of End row: no-op
  assert.deepEqual(cmds, []);
  clickNative(200, 185);  // Mute Call -> desired muted=1
  broadcast({ state: 'active', name: 'X', number: '1', startedAt: Date.now(),
              muted: true, privacy: true });
  clickNative(200, 185);  // Unmute Call -> desired muted=0
  clickNative(200, 145);  // Go to Hands-Free -> desired privacy=0
  broadcast({ state: 'active', name: 'X', number: '1', startedAt: Date.now(),
              muted: false, privacy: false });
  clickNative(200, 145);  // Go to Privacy Mode -> desired privacy=1
  clickNative(200, 110);  // End Call
  assert.deepEqual(cmds, [['mute', 1], ['mute', 0], ['privacy', 0],
                          ['privacy', 1], ['hangup', undefined]]);
}

// Keyboard Enter sends the same desired-state commands as clicks.
{
  const { cmds, key, broadcast } = await loadCluster();
  broadcast({ state: 'active', name: 'X', number: '1', startedAt: Date.now(),
              muted: true, privacy: false });
  key('ArrowDown'); key('ArrowDown'); key('Enter'); // Unmute -> 0
  key('ArrowUp'); key('Enter');                     // Privacy -> 1
  assert.deepEqual(cmds, [['mute', 0], ['privacy', 1]]);
}

// Idle broadcast returns to the pre-call screen; menu/now/sources
// rows are clickable (same actions as Right/Enter on the pad).
{
  const { cmds, clickNative, broadcast } = await loadCluster();
  clickNative(200, 150);  // menu -> Phone (root3)
  broadcast({ state: 'ringing', name: 'X', number: '1' });
  broadcast({ state: 'idle' }); // call cleared -> back to Phone
  clickNative(50, 150);   // back area -> menu
  clickNative(200, 70);   // menu -> Entertainment (now)
  clickNative(200, 150);  // now -> sources
  // Sources window opens on current source (USB, srcWin=2: SIRIUS/
  // CD/USB/BT visible), so slot1 is CD.
  clickNative(200, 110);
  assert.deepEqual(cmds, [['source', 'cd']]);
}

console.log('cluster-call: all assertions passed');
