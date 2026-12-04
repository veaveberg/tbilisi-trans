import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = file => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const source = { id: 'tbilisi' }, fallback = { id: 'other' };
let now = 1000, rendered, stale, result;
const window = {};
const context = vm.createContext({
    window, console: { debug() {}, log() {}, warn() {} }, Date: { now: () => now },
    AbortController, setInterval: () => 1, clearInterval() {},
    sources: [source, fallback], defaultSource: source, getActiveLocale: () => 'en',
    sourceForAppId: () => source, restoreApiId: id => id, getApiBaseUrl: provider => provider.id,
    getArrivalsBlocklist: () => new Map(),
    getCachedArrivals: () => [{ realtime: true }], setCachedArrivals() {},
    fetchArrivalTimesJson: async url => result(url),
    fetchArrivalsOptimistic: async () => [],
    renderArrivals: arrivals => { rendered = arrivals; },
    setArrivalsLiveDataStale: value => { stale = value; },
    updateArrivalsLoadingState() {}
});

const api = read('api.js').split('export async function fetchArrivalsForStopIds')[1].split('\n/**')[0];
vm.runInContext(`async function fetchArrivalsForStopIds${api}
    const fetchArrivals = (stopId, options) => fetchArrivalsForStopIds(stopId === 'merged' ? ['primary', 'secondary'] : [stopId], options);
    ${read('arrivals-controller.js').replace(/import\s*\{[^}]*\}\s*from[^;]+;/, '').replace('export const', 'const')}
    globalThis.controller = arrivalsController;
`, context);
const { controller } = context;

result = async () => ({ ok: true, json: async () => [{ realtime: true, realtimeArrivalMinutes: 3 }] });
await controller.selectStop('merged');
assert.equal(rendered[0].realtimeArrivalMinutes, 3);
assert.equal(window.arrivalsDataTimestamp, 1000);

now = 2000;
result = async url => url.startsWith('other/') || url.includes('/primary/')
    ? { ok: true, json: async () => [] }
    : { ok: false, status: 503 };
await controller.refresh();
assert.equal(stale, true);
assert.equal(rendered[0].realtimeArrivalMinutes, 3);
assert.equal(window.arrivalsDataTimestamp, 1000);
assert.equal(controller.failedAt, 2000);

now = 3000;
result = async () => ({ ok: true, json: async () => ({ error: 'unavailable' }) });
await controller.refresh();
assert.equal(stale, true);
assert.equal(window.arrivalsDataTimestamp, 1000);

now = 4000;
result = async () => ({ ok: true, json: async () => [] });
await controller.refresh();
assert.equal(stale, false);
assert.equal(rendered.length, 0);
assert.equal(window.lastArrivals.length, 0);
assert.equal(window.arrivalsDataTimestamp, 4000);
assert.equal(controller.failedAt, null);
console.log('Live arrivals keep their timestamp on failure and clear on a successful empty refresh.');
