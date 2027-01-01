import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {verifyManifestFiles,createVerifiedInstallManifest} from '../site/verified-install.js';
import {validateManifest} from '../site/board-profiles.js';

const original=new Uint8Array([1,2,3,4]);
const manifest={name:'Verified release',builds:[{chipFamily:'ESP32-P4',parts:[{path:'firmware.bin',offset:0x610000}]}]};
const checksums={'firmware.bin':createHash('sha256').update(original).digest('hex')};
let downloads=0,served=original;
const fetchImpl=async()=>{downloads++;return {ok:true,arrayBuffer:async()=>served.slice().buffer};};
const files=await verifyManifestFiles(manifest,'https://release.test/board/',checksums,{fetchImpl});
assert.equal(downloads,1);
served=new Uint8Array([9,9,9,9]); // The remote file changes after preflight.
const checked=createVerifiedInstallManifest(manifest,files);
assert.deepEqual(manifest.builds[0].parts,[{path:'firmware.bin',offset:0x610000}]);
const fetched=await (await globalThis.fetch(checked.manifestURL)).json();
assert.deepEqual(fetched,checked.manifest);

// Execute the real vendored flashing callback, replacing only USB transport
// and the ROM loader. Every file it receives must be the checked snapshot.
const source=readFileSync(new URL('../site/vendor/esp-web-tools-10.4.0/install-dialog-im156JnI.js',import.meta.url),'utf8');
const start=source.indexOf('(async(e,t,i,r,s)=>'),end=source.indexOf('})((e=>{this._installState',start);
assert(start>0&&end>start,'Pinned installer callback changed');
const writes=[],requested=[];
class qr {async disconnect(){}}
class Es {
  chip={CHIP_NAME:'ESP32-P4'};
  async main(){}
  async flashId(){}
  async writeFlash(options){writes.push(options.fileArray);}
}
const wa=async()=>{},window={},location={toString:()=> 'https://release.test/'};
const fetch=async url=>{
  requested.push(url);
  assert.match(url,/^blob:/,'Installation must never re-download an unchecked remote file');
  return globalThis.fetch(url);
};
class FileReader {
  addEventListener(type,callback){if(type==='load')this.loaded=callback;}
  readAsArrayBuffer(blob){blob.arrayBuffer().then(data=>{this.result=data;this.loaded();});}
}
const install=eval(source.slice(start,end+2));
const states=[];
await install(state=>states.push(state),{getInfo:()=>({})},checked.manifestURL,fetched,false);
assert.equal(states.at(-1).state,'finished');
assert.equal(writes.length,1);
assert.equal(writes[0][0].address,0x610000);
assert.deepEqual([...writes[0][0].data],[...original]);
assert.equal(downloads,1);
assert.equal(requested.length,1);
checked.revoke();checked.revoke();
await assert.rejects(globalThis.fetch(checked.manifestURL));
await assert.rejects(globalThis.fetch(fetched.builds[0].parts[0].path));

await assert.rejects(verifyManifestFiles(manifest,'https://release.test/',checksums,{fetchImpl}),/checksum verification/);
await assert.rejects(verifyManifestFiles(manifest,'https://release.test/',{}, {fetchImpl}),/no valid file checksum/);
const bad={builds:[{parts:[{path:'../firmware.bin'}]}]};
await assert.rejects(verifyManifestFiles(bad,'https://release.test/',{'../firmware.bin':checksums['firmware.bin']},{fetchImpl}),/no valid file checksum/);
assert.equal(downloads,2,'Invalid checksums and paths fail before downloading');
await assert.rejects(verifyManifestFiles(manifest,'https://release.test/',checksums,{fetchImpl:async()=>({ok:false})}),/could not be downloaded/);
const revoked=[];
const twoParts=structuredClone(manifest);
twoParts.builds[0].parts.push({path:'missing.bin',offset:0});
assert.throws(()=>createVerifiedInstallManifest(twoParts,files,{createURL:()=> 'blob:checked',revokeURL:url=>revoked.push(url)}),/was not checked/);
assert.deepEqual(revoked,['blob:checked'],'Partially-created URLs are revoked on failure');
console.log('PASS: actual installer writes only checked snapshot bytes at the selected slot; corrupted or missing files fail, and Blob URLs are released.');

// Exercise the production click handler too: the live-slot result must select
// the right manifest while keeping the already-checked bytes and cleanup.
const app=readFileSync(new URL('../site/app.js',import.meta.url),'utf8');
const marker="$('install').addEventListener('click', async () => {";
const clickStart=app.indexOf(marker),clickEnd=app.indexOf("\n});\n\n$('sync')",clickStart);
assert(clickStart>0&&clickEnd>clickStart,'Installer event boundary changed');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const update={name:'Dragon Detector — Waveshare ESP32-P4-Knob-Touch-AMOLED-1.75 (update)',version:'0.14.17',release_channel:'beta',beta_iteration:2,new_install_prompt_erase:false,new_install_improv_wait_time:0,builds:[{chipFamily:'ESP32-P4',parts:[{path:'firmware.bin',offset:0x10000}]}]};
const alternate=structuredClone(update);alternate.builds[0].parts[0].offset=0x610000;
for(const failOpen of [false,true]){
  let prepared,attached,closed=0;
  const events={};
  const port={async open(){if(failOpen)throw new Error('USB unavailable');},async close(){closed++;}};
  const dialog={addEventListener(type,callback){events[type]=callback;}};
  const inputs={mode:{value:'update'},confirm:{checked:true},'auto-clock':{checked:false}};
  const bindings={ready:true,busy:false,$:id=>inputs[id],selection:{id:'waveshare_p4_knob',name:'P4',flash_mb:32,version:'0.14.17',manifests:{update,'update-app1':alternate}},controls(){},
    navigator:{serial:{requestPort:async()=>port}},p4ManifestKey:async(p,mode)=>{assert.equal(p,port);assert.equal(mode,'update');return 'update-app1';},validateManifest,
    createVerifiedInstallManifest:(m,f)=>{assert.equal(f,files);prepared=createVerifiedInstallManifest(m,f);return prepared;},verifiedFiles:files,
    document:{createElement:name=>{assert.equal(name,'release-install-dialog');return dialog;},body:{appendChild:element=>{attached=element;}}},
    completeInstallSession:async(p,board,settings)=>{assert.equal(p,port);assert.equal(board,'waveshare_p4_knob');assert.equal(settings.succeeded,false);await p.close();return {cancelled:true};},status(){}
  };
  await new AsyncFunction(...Object.keys(bindings),app.slice(clickStart+marker.length,clickEnd))(...Object.values(bindings));
  assert(prepared,'Production handler created a checked-byte manifest');
  if(failOpen)assert.equal(attached,undefined);
  else{
    assert.equal(attached,dialog);
    assert.equal(dialog.manifestPath,prepared.manifestURL);
    assert.equal(dialog.expectedManifest,prepared.manifest);
    assert.equal(dialog.expectedManifest.builds[0].parts[0].offset,0x610000);
    assert.equal(dialog.expectedP4Revision,3);
    assert.equal(dialog.expectedFlashMB,32);
    dialog.installSucceeded=false;
    await events.closed();
  }
  assert.equal(closed,1);
  await assert.rejects(globalThis.fetch(prepared.manifestURL));
  await assert.rejects(globalThis.fetch(prepared.manifest.builds[0].parts[0].path));
}
console.log('PASS: production install handler applies the live P4 slot and exact checked manifest, then revokes all URLs on cancellation or open failure.');
