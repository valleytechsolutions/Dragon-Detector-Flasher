import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {installMosaico, sha256, validateMosaicoRelease, verifyMosaicoFiles, MOSAICO_REVISION_REGISTER} from '../site/mosaico-flash.js';

function image(size = 64) {
  const data = new Uint8Array(size);
  data.set([0xe9, 1, 2, 0x4f]);
  new DataView(data.buffer).setUint16(12, 32, true);
  new DataView(data.buffer).setUint16(17, 99, true);
  return data;
}
function partitions() {
  const data = new Uint8Array(0xc00).fill(0xff);
  const view = new DataView(data.buffer);
  const parts = [[1,2,0x9000,0x5000,'nvs'],[1,0,0xe000,0x2000,'otadata'],[0,0x10,0x10000,0x680000,'app0'],[0,0x11,0x690000,0x680000,'app1'],[1,0x82,0xd10000,0x2f0000,'spiffs']];
  parts.forEach(([type, subtype, offset, size, label], i) => {
    const p = i * 32;
    data.fill(0, p, p + 32);
    view.setUint16(p, 0x50aa, true); data[p + 2] = type; data[p + 3] = subtype;
    view.setUint32(p + 4, offset, true); view.setUint32(p + 8, size, true);
    data.set(new TextEncoder().encode(label), p + 12);
  });
  view.setUint16(160, 0xebeb, true);
  return data;
}
async function fixture(version='0.14.18') {
  const files = [image(), partitions(), new Uint8Array(0x2000).fill(0xff), image(128),new Uint8Array(0x2f0000).fill(0xff)];
  const release = {schema:1, board:'esp_mosaico', hardware_revision:'1.2', version, release_channel:'beta', beta_iteration:1,
    build_id:`${version}-mosaico-beta.1`, physical_validation:false, flash_size:0x1000000, installation_modes:['fresh'],
    archive:{path:`dragon-detector-esp_mosaico-${version}-beta.1.zip`,size:1024,sha256:'0'.repeat(64)}, parts:[]};
  for (const [i, [path, offset]] of [['bootloader.bin',0x2000],['partitions.bin',0x8000],['boot_app0.bin',0xe000],['firmware.bin',0x10000],['littlefs.bin',0xd10000]].entries()) {
    release.parts.push({path,offset,size:files[i].length,sha256:await sha256(files[i])});
  }
  const calls = [];
  const loader = {
    chip:{CHIP_NAME:'ESP32-S31',IMAGE_CHIP_ID:32,USB_OTG_SUPPORTED:true,watchdogReset(){},getChipRevision:async()=>0},
    secureDownloadMode:false,
    async main(){ calls.push('connect'); },
    async getSecurityInfo(){ calls.push('security'); return {chipId:32,flashCryptCnt:0,parsedFlags:{SECURE_BOOT_EN:false,SECURE_DOWNLOAD_ENABLE:false}}; },
    async readFlashId(){ calls.push('capacity'); return 0x1840ef; },
    async readReg(address){ assert.equal(address,MOSAICO_REVISION_REGISTER); calls.push('hardware-revision'); return 0x0102; },
    canVerifyWrittenFlashMd5(){ return true; },
    async eraseFlash(){ calls.push('erase'); },
    async writeFlash(options){
      calls.push('write');
      assert.deepEqual(options.fileArray.map(x=>x.address),[0x2000,0x8000,0xe000,0x10000,0xd10000]);
      assert.deepEqual(options.fileArray.map(x=>x.data),files);
      assert.equal(options.eraseAll,false); assert.equal(options.compress,true);
      assert.equal(options.flashMode,'keep'); assert.equal(options.flashFreq,'keep'); assert.equal(options.flashSize,'keep');
    },
    async after(mode){assert.equal(mode,'hard_reset');calls.push('restart');},
  };
  const transport = {async disconnect(){calls.push('close');}};
  return {release,files,loader,transport,calls,confirmedRevision:true,confirmedErase:true};
}

const pass = await fixture();
assert.deepEqual(await installMosaico(pass),{installed:true,reset:true});
assert.deepEqual(pass.calls,['connect','security','capacity','hardware-revision','erase','write','restart','close']);
for(const version of ['0.14.13','0.14.14','0.14.15','0.14.16','0.14.17','0.14.18']) {
  const test=await fixture(version);
  assert.equal(validateMosaicoRelease(test.release),test.release);
}
for(const version of ['0.14.12','0.14.19','0.15.0']) {
  const test=await fixture(version);
  assert.throws(()=>validateMosaicoRelease(test.release));
}
const wrongBuild=await fixture();wrongBuild.release.build_id='0.14.15-mosaico-beta.1';
assert.throws(()=>validateMosaicoRelease(wrongBuild.release));

for (const mutate of [
  x=>x.confirmedRevision=false, x=>x.confirmedErase=false,
  x=>x.release.parts[0].offset=0, x=>x.release.parts[3].offset=0x690000,
  x=>x.release.parts[3].size=0x680001, x=>x.release.parts[3].path='../firmware.bin',
  x=>x.release.archive.path='https://example.test/image.zip', x=>x.release.hardware_revision='1.0',
  x=>x.release.physical_validation=true, x=>x.files[3][50]^=1,
  x=>x.release.installation_modes=['fresh','update'], x=>delete x.release.installation_modes,
  x=>x.release.parts.pop(), x=>x.release.parts[1].size=0x1000, x=>x.release.parts[4].offset=0xc10000, x=>x.release.parts[4].size--,
  x=>x.loader.chip.CHIP_NAME='ESP32-S3', x=>x.loader.chip.IMAGE_CHIP_ID=9,
  x=>x.loader.secureDownloadMode=true, x=>x.loader.getSecurityInfo=async()=>({chipId:32,flashCryptCnt:1,parsedFlags:{}}),
  x=>x.loader.getSecurityInfo=async()=>({chipId:32,flashCryptCnt:0,parsedFlags:{SECURE_BOOT_EN:true}}),
  x=>x.loader.getSecurityInfo=async()=>({chipId:32,flashCryptCnt:0}),
  x=>x.loader.readFlashId=async()=>0x1740ef, x=>x.loader.readFlashId=async()=>0x1940ef,
  x=>x.loader.readReg=async()=>0x0100, x=>x.loader.readReg=async()=>0x0101, x=>x.loader.readReg=async()=>0xffff,
  x=>x.loader.chip.getChipRevision=async()=>100, x=>x.loader.canVerifyWrittenFlashMd5=()=>false,
]) {
  const test = await fixture(); mutate(test);
  await assert.rejects(installMosaico(test));
  assert.equal(test.calls.includes('erase'),false); assert.equal(test.calls.includes('write'),false);
  assert.equal(test.calls.at(-1),'close');
}

for (const [index, mutate] of [[0,b=>b[12]=9],[3,b=>b[0]=0],[3,b=>b[3]=0x3f],[1,b=>b[35]=0x82]]) {
  const test = await fixture(); mutate(test.files[index]);
  test.release.parts[index].sha256 = await sha256(test.files[index]);
  await assert.rejects(verifyMosaicoFiles(test.release,test.files));
}
const extra = await fixture(); extra.files[1][160]=0xaa;extra.files[1][161]=0x50;
extra.release.parts[1].sha256=await sha256(extra.files[1]);
await assert.rejects(verifyMosaicoFiles(extra.release,extra.files));
for (const stage of ['main','readReg','eraseFlash','writeFlash']) {
  const test = await fixture();
  test.loader[stage]=async()=>{throw new Error(stage+' failed');};
  await assert.rejects(installMosaico(test),new RegExp(stage+' failed'));
  assert.equal(test.calls.includes('restart'),false); assert.equal(test.calls.at(-1),'close');
}
const manual = await fixture(); manual.loader.after=async()=>{throw new Error('USB removed');};
assert.deepEqual(await installMosaico(manual),{installed:true,reset:false});
const noReset = await fixture(); noReset.loader.chip.USB_OTG_SUPPORTED=false;
assert.deepEqual(await installMosaico(noReset),{installed:true,reset:false});

const vendor = readFileSync(new URL('../site/vendor/esptool-js-c3610b3/bundle.js',import.meta.url));
assert.equal(createHash('sha256').update(vendor).digest('hex'),'76d0b5f05b17e14de096b0efe761ef315a069d39b1ab2bf958aa5a8a90a386c2');
const {ESPLoader,getStubJsonByChipName}=await import('../site/vendor/esptool-js-c3610b3/bundle.js');
assert.equal(typeof ESPLoader,'function');
assert.equal(typeof ESPLoader.prototype.canVerifyWrittenFlashMd5,'function');
const stub = await getStubJsonByChipName('ESP32-S31');
assert(stub && stub.entry && stub.text && stub.data);

// Exercise the production picker branch: Mosaico must never enter the S3/P4 installer.
const app = readFileSync(new URL('../site/app.js', import.meta.url), 'utf8');
const selection = app.slice(app.indexOf('async function checkSelection() {'), app.indexOf('  const attempt = ++generation;')) + '}';
let destination;
await new Function('$', 'location', selection + '; return checkSelection();')(
  () => ({value:'esp_mosaico'}),
  {href:'https://example.test/Dragon-Detector-Flasher/?board=esp_mosaico',assign: url => destination=url}
);
assert.equal(destination,'https://example.test/Dragon-Detector-Flasher/mosaico.html');
assert(app.includes("new Option('ESP-Mosaico CoreBoard v1.2 · experimental beta', 'esp_mosaico')"));
const html=readFileSync(new URL('../site/mosaico.html',import.meta.url),'utf8');
const ui=readFileSync(new URL('../site/mosaico-install.js',import.meta.url),'utf8');
assert.match(html,/mosaico-install\.js\?v=0\.14\.18-mosaico1/);
assert.match(ui,/mosaico-flash\.js\?v=0\.14\.18-mosaico1/);
assert.match(html,/mosaico-build-materials-0\.14\.18-beta1\/README\.html/);
console.log('PASS: Mosaico package identity, image/partition geometry, checksums, chip/revision/capacity gates, safe failure cleanup and pinned S31 loader. No hardware accessed.');
