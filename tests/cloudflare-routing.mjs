import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {companionInstallerRoute, installerOptions} from '../site/companion-routes.js';

const script = fs.readFileSync(new URL('../hosting/cloudflare/unified-flasher.js', import.meta.url), 'utf8');
const origin = 'https://valleytech-dragon-detector.pages.dev/';
const release = 'https://valleytechsolutions.github.io/Dragon-Detector-Flasher/';
function route(suffix) {
  let result;
  vm.runInNewContext(script, {URL, location: {href: origin + suffix, replace: value => result = value}});
  return result;
}
for (const suffix of ['', '#install', '#detector', '#ble-lab', '#can-commander']) assert.equal(route(suffix), release + '?ui=release-20261126');
assert.equal(route('?board=stopwatch#install'), release + '?board=stopwatch&ui=release-20261126');
assert.equal(route('index.html?board=m5dial'), release + '?board=m5dial&ui=release-20261126');
assert.equal(route('#clock-sync-panel'), release + '?ui=release-20261126#clock');
assert.equal(route('#esp32-drivers'), release + '?ui=release-20261126#connection-help');
assert.equal(route('#sd-files'), release + '?ui=release-20261126#sd-files');
for (const hash of ['studio', 'theme-studio', 'buy-hardware']) assert.equal(route('#' + hash), origin + 'companion#' + hash);
assert.equal(route('#hardware'), origin + 'companion#buy-hardware');
assert.equal(route('#hardware-features'), origin + 'companion#hardware-features');
assert.equal(route('?board=waveshare_p4_knob#install'), release + '?board=waveshare_p4_knob&ui=release-20261126');
assert.equal(route('?board=guition_185_beta'), origin + 'companion?board=guition_185_beta#install');
for (const board of ['chain_captain','waveshare_c5_169','waveshare_206']) {
  assert.equal(route('?board='+board), origin+'companion?board='+board+'#install');
}
assert.equal(route('?redirect=https%3A%2F%2Fexample.com'), release + '?redirect=https%3A%2F%2Fexample.com&ui=release-20261126');

const board = (id, version) => ({id, version, name:'Official '+id});
const catalog = {boards:[board('stopwatch','0.14.18'),board('waveshare_p4_knob','0.14.12'),board('waveshare_206','0.14.18')]};
const expected = new Map([
  ['chain_captain',origin+'?board=chain_captain#install'],
  ['waveshare_c5_169',origin+'?board=waveshare_c5_169#install'],
  ['guition_185_beta',origin+'?board=guition_185_beta#install'],
  ['waveshare_206',origin+'?board=waveshare_206#install'],
  ['t5_e1',origin+'guides/T5-E1-AMOLED-175.html'],
]);
for (const [id, url] of expected) assert.equal(companionInstallerRoute(id,catalog),url);
for (const id of ['stopwatch','waveshare_p4_knob','esp_mosaico','unknown','__proto__','https://example.com','waveshare_206&redirect=https://example.com']) {
  assert.equal(companionInstallerRoute(id,catalog),null);
}
for (const [id, version] of [['waveshare_206','0.14.18'],['chain_captain','0.14.18'],['waveshare_c5_169','0.14.18'],['guition_185_beta','0.14.18']]) {
  for (const older of ['0.9.9','0.14.16','0.14.17',version]) assert.equal(companionInstallerRoute(id,{boards:[board(id,older)]}),expected.get(id));
  for (const newer of ['0.14.19','0.15.0','1.0.0']) {
    const future={boards:[board(id,newer)]};
    assert.equal(companionInstallerRoute(id,future),null);
    assert.equal(installerOptions(future).find(option=>option.id===id).name,'Official '+id);
  }
  assert.equal(companionInstallerRoute(id,{boards:[board(id,'malformed')]}),null);
}
const options=installerOptions(catalog);
assert.equal(new Set(options.map(option=>option.id)).size,options.length);
for (const id of expected.keys()) assert(options.find(option=>option.id===id).name.includes('↗'));
assert.equal(installerOptions({boards:[...catalog.boards,board('chain_captain','0.14.18')]}).filter(option=>option.id==='chain_captain').length,1);

// Execute the real selection branch, including the separate Mosaico branch.
const app=fs.readFileSync(new URL('../site/app.js',import.meta.url),'utf8');
const selection=app.slice(app.indexOf('async function checkSelection() {'),app.indexOf('  const attempt = ++generation;'))+'return "local";}';
for (const [id,url] of [...expected,['esp_mosaico',release+'mosaico.html'],['waveshare_p4_knob',null]]) {
  let destination;
  const result=await new Function('$','location','catalog','companionInstallerRoute',selection+'; return checkSelection();')(
    ()=>({value:id}),{href:release,assign:value=>destination=value},catalog,companionInstallerRoute);
  assert.equal(destination,url??undefined);
  if (id==='waveshare_p4_knob') assert.equal(result,'local');
}
console.log('PASS: companion hardware routes, future official-version precedence, P4/Mosaico separation, unknown-route rejection and existing bookmarks.');
