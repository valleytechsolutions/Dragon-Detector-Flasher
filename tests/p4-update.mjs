import assert from 'node:assert/strict';
import {readP4UpdateSlot, p4ManifestKey} from '../site/p4-install.js';
import {deviceQuery} from '../site/device-query.js';

const identity = 'BADGE_INFO 0.14.12 466 READY Waveshare ESP32-P4-Knob-Touch-AMOLED-1.75';
const layout = (running, boot = running, revision = 302) =>
  `P4_LAYOUT layout=1 revision=${revision} running=${running} boot=${boot}`;

// Run the real BadgeSerial, identity check and query retry code over in-memory
// USB streams. No serial device or firmware installation is involved.
function usbFixture({info = identity, installedLayout = layout(0x10000), busyOnce = false} = {}) {
  const calls = [];
  let incoming;
  let layoutQueries = 0;
  return {
    calls,
    async open(options) {
      calls.push('open');
      assert.equal(options.baudRate, 115200);
      this.readable = new ReadableStream({start(controller) { incoming = controller; }});
      this.writable = new WritableStream({write(data) {
        const command = new TextDecoder().decode(data).trim();
        calls.push(command);
        let response;
        if (command === 'badge info') response = info;
        else if (command === 'install layout') {
          response = busyOnce && layoutQueries++ === 0 ? 'NODE_BUSY' : installedLayout;
        } else throw new Error('Unexpected USB write: ' + command);
        incoming.enqueue(new TextEncoder().encode(response + '\n'));
      }});
    },
    getInfo() { return {usbVendorId: 0x303a, usbProductId: 0x0002}; },
    async setSignals(signals) {
      assert.deepEqual(signals, {dataTerminalReady: true, requestToSend: true});
      calls.push('signals');
    },
    async close() { calls.push('close'); }
  };
}

for (const [address, slot] of [[0x10000, 0], [0x610000, 1]]) {
  const port = usbFixture({installedLayout: layout(address)});
  assert.equal(await p4ManifestKey(port, 'update'), slot === 1 ? 'update-app1' : 'update');
  assert.deepEqual(port.calls, ['open', 'signals', 'badge info', 'install layout', 'close']);
}

const noStorage=usbFixture({info:identity.replace(' READY ',' NO_STORAGE ')});
assert.equal(await readP4UpdateSlot(noStorage),0,'Layout and identity queries require no mounted filesystem');
assert.deepEqual(noStorage.calls,['open','signals','badge info','install layout','close']);

// Recovery must work when the board has factory firmware or only its ROM loader.
// It must never require a running Dragon Detector identity or layout response.
const recovery = usbFixture({info:'Factory demo', installedLayout:'UNKNOWN'});
assert.equal(await p4ManifestKey(recovery, 'factory'), 'factory');
assert.deepEqual(recovery.calls, []);
await assert.rejects(p4ManifestKey(recovery, 'erase'), /Choose Update or Fresh/);
assert.deepEqual(recovery.calls, []);

const retry = usbFixture({busyOnce: true});
assert.equal(await readP4UpdateSlot(retry), 0);
assert.deepEqual(retry.calls, ['open', 'signals', 'badge info', 'install layout', 'install layout', 'close']);

for (const [config, error, queriedLayout] of [
  [{info:'Factory demo'}, /P4 Update needs Dragon Detector running on native USB/, false],
  [{info: 'BADGE_INFO 0.14.13 466 READY M5Stack StopWatch C152'}, /running Waveshare P4/, false],
  [{info: 'BADGE_INFO 0.14.13 466 NO_STORAGE M5Stack StopWatch C152'}, /running Waveshare P4/, false],
  [{installedLayout: layout(0x10000, 0x610000)}, /pending boot change/, true],
  [{installedLayout: layout(0x10000, 0x10000, 102)}, /revision 3/, true],
  [{installedLayout: layout(0x2000)}, /outside the supported P4 slots/, true]
]) {
  const port = usbFixture(config);
  await assert.rejects(readP4UpdateSlot(port), error);
  assert.equal(port.calls.includes('install layout'), queriedLayout);
  assert.equal(port.calls.at(-1), 'close');
}

for (const command of ['install layout erase', 'install layout\nreboot', 'reboot', 'node stop', 'sd format']) {
  const calls = [];
  await assert.rejects(deviceQuery({write: async value => calls.push(value)}, command, () => true), /Only read-only/);
  assert.deepEqual(calls, []);
}

const timeouts = [];
await assert.rejects(deviceQuery({
  write: async command => timeouts.push(command),
  wait: async () => { throw new Error('Board response timed out.'); }
}, 'install layout', () => true), /timed out/);
assert.deepEqual(timeouts, ['install layout', 'install layout', 'install layout']);

console.log('PASS: P4 Update queries both real app slots and handles retries/errors; Fresh recovery skips running-app queries; unapproved commands are rejected.');
