import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clockInstallDialogClass} from '../site/clock-install-dialog.js';
import {completeInstallSession,syncInstalledClock} from '../site/install-clock.js';
import {clockResultText} from '../site/clock-verification.js';
import {parseBadgeIdentity,parseBadgeInfo} from '../site/firmware-compat.js';

const source=readFileSync(new URL('../site/vendor/esp-web-tools-10.4.0/install-dialog-im156JnI.js',import.meta.url),'utf8');
const start=source.indexOf('async _initialize(e=!1)');
const end=source.indexOf('_startInstall(e)',start);
assert(start>0 && end>start,'Pinned post-install lifecycle changed');
const initialize=source.slice(start,end);
const manifest={name:'P4 factory',new_install_prompt_erase:true,new_install_improv_wait_time:0};
function fixture(failReload=false, autoClock=true) {
  let downloads=0;
  const fetch=async()=>{
    if (++downloads===2 && failReload) throw new Error('Network unavailable');
    return {json:async()=>structuredClone(manifest)};
  };
  const Base=new Function('fetch','location','return class {'+initialize+' _startInstall() {} _closeDialog() {this.closed=true;} }')(fetch,{toString:()=> 'https://example.test/'});
  const Dialog=clockInstallDialogClass(Base);
  const dialog=new Dialog();
  dialog.port={readable:{},writable:{}};
  dialog.manifestPath='factory.json'; dialog.expectedManifest=manifest;
  dialog.autoClock=autoClock; dialog.updateComplete=Promise.resolve();
  return dialog;
}
for (const failReload of [false,true]) {
  const dialog=fixture(failReload);
  await dialog._initialize();
  assert.equal(dialog._manifest.new_install_prompt_erase,false);
  assert.equal(manifest.new_install_prompt_erase,true);
  dialog._installState={state:'finished'};
  await dialog._initialize(true);
  assert.equal(dialog.installSucceeded,true);
  assert.equal(dialog.closed,true,'A completed write must reach the clock/USB handoff');
  if (failReload) assert.doesNotMatch(dialog.installError,/manifest changed/);
}

const manual=fixture(true,false);
await manual._initialize(); manual._installState={state:'finished'};
await manual._initialize(true);
assert.equal(manual.installSucceeded,true);
assert.match(manual.installError,/Firmware was written successfully/);
assert.equal(manual.closed,undefined);

const disconnected=fixture();
await disconnected._initialize(); disconnected._installState={state:'finished'};
disconnected.port.readable=null;
await disconnected._initialize(true);
assert.equal(disconnected.installSucceeded,true);
assert.equal(disconnected.closed,true);
assert.doesNotMatch(disconnected.installError,/manifest changed/);

// A successful UART flash can have no running native-USB clock endpoint.
// Handoff must report a setup failure without issuing clock writes or losing
// the already-completed firmware result.
let closes=0;
const commands=[];
const done=fixture(); done._installState={state:'finished'};
await assert.rejects(completeInstallSession({readable:null,writable:null},'waveshare_p4_knob',
  {succeeded:done.installSucceeded,autoClock:true},{delay:async()=>{},makeLink:()=>({
    open:async()=>{},close:async()=>closes++,write:async command=>commands.push(command),
    wait:async()=>{throw new Error('Board response timed out.');},
  })}),/timed out/);
assert.equal(done.installSucceeded,true);
assert.equal(closes,3);
assert.deepEqual(commands,Array(9).fill('badge info'));
console.log('PASS: actual vendored Fresh reload and UART clock handoff retain successful firmware writes and do not reuse a mutated manifest as a new verification result.');

// Back after a failed write must wait for the loader to relinquish the port.
// This runs the pinned vendor initializer again, including manifest reload.
for (const failures of [3,4,Infinity]) {
  const retry=fixture();
  await retry._initialize();
  let opens=0;
  retry.port={readable:null,writable:null,async open(){
    if(++opens<=failures)throw new DOMException('The port is already open.','InvalidStateError');
    this.readable={locked:false};this.writable={locked:false};
  }};
  retry.reopenAttempts=5;retry.reopenDelay=1;
  retry._installState={state:'error',message:'Failed to initialize.'};
  await retry._initialize();
  assert.equal(opens,Math.min(failures+1,5));
  if(failures===Infinity){
    assert.equal(retry._state,'ERROR');
    assert.match(retry._error,/could not be reopened.*Close this window/);
  }else{
    assert.notEqual(retry._state,'ERROR');
    assert.equal(typeof retry._manifest.beforeFlash,'function');
    assert.equal(retry._manifest.new_install_prompt_erase,false);
  }
}
const held=fixture();
await held._initialize();
held.port={readable:{locked:true},writable:{locked:true},open:async()=>assert.fail('Do not reopen a locked port')};
held.reopenAttempts=2;held.reopenDelay=1;held._installState={state:'error',message:'Loader still running'};
await held._initialize();
assert.equal(held._state,'ERROR');
assert.match(held._error,/could not be reopened/);
console.log('PASS: Back retries release of the real installer port with a bounded wait and rechecks a newly loaded manifest.');

// Clock setup does not require file storage, but it still requires exact board
// identity. Exercise the real query/write/readback pipeline using a fake link.
const now=new Date('2026-12-01T12:00:00Z'),epoch=now.getTime()/1000,offset=-now.getTimezoneOffset();
const identity='BADGE_INFO 0.14.17 466 NO_STORAGE Waveshare ESP32-S3-Touch-AMOLED-1.75C';
assert.equal(parseBadgeInfo(identity),null,'File operations keep the strict storage requirement');
assert.equal(parseBadgeIdentity(identity).storage,false);
for(const wrongBoard of [false,true]){
  const writes=[];let closed=0;
  const options={now:()=>now,delay:async()=>{},makeLink:()=>({
    async open(){},async close(){closed++;},async write(command){this.command=command;writes.push(command);},
    async wait(match){
      const command=this.command;
      const reply=command==='badge info'?identity.replace('Waveshare ESP32-S3-Touch-AMOLED-1.75C',wrongBoard?'M5Stack StopWatch C152':'Waveshare ESP32-S3-Touch-AMOLED-1.75C'):
        command.startsWith('time ')?'TIME_OK':command.startsWith('clock offset ')?'CLOCK_OK':
        command==='clock status'?`CLOCK_STATUS rtc=0 valid=1 epoch=${epoch} offset=${offset}`:
        command==='orientation status'?'ORIENTATION_STATUS manual=1 degrees=0':
        command==='clock hardware'?'CLOCK_HARDWARE detected=0 valid=0 epoch=0':assert.fail(command);
      assert(match(reply));return reply;
    }
  })};
  if(wrongBoard){
    await assert.rejects(syncInstalledClock({},'waveshare',options),/identity/);
    assert.deepEqual(writes,['badge info']);
  }else{
    const result=await syncInstalledClock({},'waveshare',options);
    assert.equal(result.storage,false);
    assert.match(clockResultText(result),/file storage did not mount/);
    assert.deepEqual(writes,['badge info',`time ${epoch}`,`clock offset ${offset}`,'clock status','orientation status','clock hardware']);
  }
  assert.equal(closed,1);
}
console.log('PASS: clock setup accepts storage failure only for the exact identified board, preserves strict file parsing, and closes USB.');
