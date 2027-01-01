import assert from 'node:assert/strict';
import {boardProfiles, connectedProfile, validateManifest} from '../site/board-profiles.js';
import {parseBadgeInfo, parseBadgeIdentity, hasWifiClock} from '../site/firmware-compat.js';
import {companionInstallerRoute, installerOptions} from '../site/companion-routes.js';
import {resourcePack, resourceSetup} from '../site/sd-resources.js';
import {syncInstalledClock} from '../site/install-clock.js';

const board='waveshare_216', name='Waveshare ESP32-S3-Touch-AMOLED-2.16';
const profile=boardProfiles[board];
assert.equal(profile.size,480);
assert.equal(profile.shape,'square');
assert.equal(profile.filesystemOffset,0x810000);
assert.equal(profile.minVersion,'0.14.16');
assert.equal(profile.experimental,true);
const identity=version=>`BADGE_INFO ${version} 480 READY ${name}`;
for(const version of ['0.14.16','0.14.17','0.14.18']) {
  assert.equal(connectedProfile(parseBadgeInfo(identity(version))),board);
  assert.equal(hasWifiClock(board,version),true);
}
assert.equal(connectedProfile(parseBadgeInfo('BADGE_INFO 0.14.16 480 READY Elecrow CrowPanel 2.1 Rotary')),'elecrow_21');
for(const line of [identity('0.14.15'),identity('0.15.0'),identity('0.14.16').replace('480','466'),
  identity('0.14.16').replace('READY','RADAR_ONLY'),identity('0.14.16').replace('READY','LITE'),
  identity('0.14.16').replace(name,'Unknown 480 board')]) assert.equal(parseBadgeInfo(line),null,line);
assert.equal(hasWifiClock(board,'0.14.16'),true);
assert.equal(hasWifiClock(board,'0.14.15'),false);
const noStorage=identity('0.14.16').replace('READY','NO_STORAGE');
assert.equal(parseBadgeInfo(noStorage),null);
assert.equal(connectedProfile(parseBadgeIdentity(noStorage)),board);
assert.equal(parseBadgeIdentity(noStorage).storage,false);

for(const version of ['0.14.16','0.14.17','0.14.18']) for(const mode of ['update','factory']) {
  const parts=[['bootloader.bin',0],['partitions.bin',0x8000],['boot_app0.bin',0xe000],['firmware.bin',0x10000]];
  if(mode==='factory') parts.push(['littlefs.bin',0x810000]);
  const manifest={name:`Dragon Detector — ${name} (${mode})`,version,
    release_channel:'experimental',hardware_validation:'release-hardware-unverified',
    new_install_prompt_erase:true,new_install_improv_wait_time:0,sdResources:{...resourcePack},
    builds:[{chipFamily:'ESP32-S3',parts:parts.map(([path,offset])=>({path,offset}))}]};
  assert.equal(validateManifest(manifest,board,mode),manifest);
  assert.equal(resourceSetup(board,manifest).required,false);
  assert.throws(()=>validateManifest(manifest,'elecrow_21',mode));
  for(const modify of [
    m=>m.version='0.14.15',m=>delete m.release_channel,m=>m.release_channel='stable',
    m=>m.hardware_validation='physically-verified',m=>m.beta_iteration=1,
    m=>m.name=m.name.replace('2.16','1.75'),m=>m.builds[0].chipFamily='ESP32-P4',
    m=>m.builds[0].parts.find(p=>p.path==='firmware.bin').offset=0x20000,
    m=>m.sdResources.path='resources/unknown.zip',
  ]) {
    const invalid=structuredClone(manifest);modify(invalid);
    assert.throws(()=>validateManifest(invalid,board,mode));
  }
  if(mode==='factory') {
    const invalid=structuredClone(manifest);invalid.builds[0].parts.at(-1).offset=0xc10000;
    assert.throws(()=>validateManifest(invalid,board,mode));
  }
}
const catalog={boards:[{id:board,name,version:'0.14.16'}]};
assert.equal(companionInstallerRoute(board,catalog),null);
assert.match(installerOptions(catalog).find(value=>value.id===board).name,/Experimental/);

// Run the production USB identity, clock write, readback and RTC-ticking path.
async function clockFixture(line,rtc=true) {
  let current=Date.UTC(2026,11,26,12),command,closes=0;
  const writes=[];
  const link={open:async()=>{},close:async()=>closes++,write:async value=>{command=value;writes.push(value);},
    wait:async accept=>{
      const epoch=Math.floor(current/1000),offset=-new Date(current).getTimezoneOffset();
      const value=command==='badge info'?line:command.startsWith('time ')?'TIME_OK':
        command.startsWith('clock offset ')?'CLOCK_OK':
        command==='clock status'?`CLOCK_STATUS rtc=${Number(rtc)} valid=1 epoch=${epoch} offset=${offset}`:
        command==='orientation status'?'ORIENTATION_STATUS manual=1 degrees=0':
        command==='clock hardware'?`CLOCK_HARDWARE detected=${Number(rtc)} valid=1 epoch=${epoch}`:'UNKNOWN';
      assert(accept(value),`Unexpected reply for ${command}: ${value}`);return value;
    }};
  try {
    const result=await syncInstalledClock({},board,{makeLink:()=>link,now:()=>new Date(current),delay:async ms=>{current+=ms;}});
    return {result,writes,closes};
  } catch(error) {return {error,writes,closes};}
}
const clock=await clockFixture(identity('0.14.16'));
assert.equal(clock.error,undefined);
assert.equal(clock.result.rtcVerified,true);
assert.equal(clock.writes.filter(value=>value==='clock hardware').length,2);
assert.equal(clock.closes,1);
for(const wrong of [identity('0.14.15'),'BADGE_INFO 0.14.16 480 READY Elecrow CrowPanel 2.1 Rotary']) {
  const rejected=await clockFixture(wrong);
  assert.match(rejected.error.message,/identity/);
  assert.deepEqual(rejected.writes,['badge info']);
  assert.equal(rejected.closes,1);
}
const missingRtc=await clockFixture(identity('0.14.16'),false);
assert.match(missingRtc.error.message,/requires an RTC/);
console.log('PASS: AMOLED 2.16 exact identity, experimental manifests, SD resources, local release selection and verified RTC handoff; wrong boards and old builds cannot change clock settings.');
