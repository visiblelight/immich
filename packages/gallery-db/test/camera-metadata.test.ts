import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLensEvidence} from '../../gallery-core/src/camera-metadata.ts';
import {analyzeWithCameraDefault,type CaptureEvidence} from '../../gallery-core/src/capture-evidence.ts';
import {captureTime} from '../../gallery-core/src/capture-time.ts';
import {photoFilters} from '../../gallery-core/src/photo-filters.ts';
import {createPlaceResolver} from '../src/places.server.ts';
const ambiguous='Canon EF 24-70mm f/2.8L II USM or Sigma 24-70mm f/2.8 DG OS HSM | A';
test('explicit lens text resolves ID ambiguity without choosing the first candidate blindly',()=>{
  assert.equal(resolveLensEvidence({sourceModel:ambiguous,explicitModels:['EF24-70mm f/2.8L II USM']})?.resolvedModel,'Canon EF 24-70mm f/2.8L II USM');
  assert.equal(resolveLensEvidence({sourceModel:ambiguous,explicitModels:['Sigma 24-70mm f/2.8 DG OS HSM | A']})?.resolvedModel,'Sigma 24-70mm f/2.8 DG OS HSM | A');
  for(const explicitModels of [[],['24-70mm'],['EF16-35mm f/4L IS USM'],['EF24-70mm f/2.8L II USM','Sigma 24-70mm f/2.8 DG OS HSM | A']])assert.equal(resolveLensEvidence({sourceModel:ambiguous,explicitModels}),null);
});
const base:CaptureEvidence={cameraKey:'c'.repeat(64),clock:'2013-12-31T16:54:17.000Z',explicitOffset:null,dateSource:'original:DateTimeOriginal',destinationZone:'Asia/Shanghai',gpsUtc:null,gpsStatus:null,gpsPositionValid:true,gpsPositionMatches:true};
test('camera default is explicit, distinguishable, reversible, and never replaces stronger or conflicting evidence',()=>{
  assert.equal(analyzeWithCameraDefault(base,[],null).status,'unknown');
  const r=analyzeWithCameraDefault(base,[],'UTC+08:00');
  assert.equal(r.status,'defaulted');assert.equal(r.takenAt,'2013-12-31T08:54:17.000Z');assert.equal(r.localTakenAt,base.clock);
  assert.equal(analyzeWithCameraDefault({...base,destinationZone:'Asia/Amman'},[],'UTC+08:00').localTakenAt,'2013-12-31T10:54:17.000Z');
  assert.equal(analyzeWithCameraDefault({...base,explicitOffset:240},[],'UTC+08:00').sourceZone,'UTC+04:00');
  assert.equal(analyzeWithCameraDefault({...base,gpsUtc:'2013-12-31T12:54:17.000Z'},[],'UTC+08:00').sourceZone,'UTC+04:00');
  assert.equal(analyzeWithCameraDefault({...base,gpsUtc:'2013-12-20T08:54:17.000Z'},[],'UTC+08:00').status,'conflict');
  assert.equal(analyzeWithCameraDefault({...base,cameraKey:undefined},[],'UTC+08:00').status,'unknown');
  assert.equal(analyzeWithCameraDefault({...base,dateSource:'immich:recorded',explicitOffset:0},[],'UTC+08:00').status,'unknown');
  const noLocation=analyzeWithCameraDefault({...base,destinationZone:null},[],'UTC+08:00');assert.equal(noLocation.localTakenAt,base.clock);assert.equal(noLocation.timeZone,null);
  assert.match(captureTime({localTakenAt:base.clock,takenAt:null,timeZone:'Asia/Shanghai',captureStatus:'unknown'}).value,/相机时区未确认.*Asia\/Shanghai/);
  assert.match(captureTime({...r,captureStatus:r.status}).value,/按相机默认时区/);
  assert.match(captureTime({...noLocation,captureStatus:noLocation.status}).value,/UTC\+08:00.*拍摄地时区未知/);
});
test('WGS84 photo resolves city and district independently of nearest town, preserving privacy and manual choices',async()=>{
 const r=await createPlaceResolver();const s={asset_id:'fixture',latitude:25.956429,longitude:103.104646,city:'Dianweijie',state:'Yunnan',manual_place:null,location_mode:'exact'};
 for(const place of r.all.values())if(place.administrativeCode){
   const path=r.path(place.id);
   assert.equal(path[0]?.id,'country:CN',place.id);
   assert.equal(path.filter(p=>p.regionCode).length,1,place.id);
   assert.equal(new Set(path.map(p=>p.id)).size,path.length,place.id);
   assert.equal(photoFilters({place:place.id}).place,place.id);
 }
 assert.deepEqual(r.resolve(s).map(p=>p.name),['中国','云南','昆明市','东川区']);
 assert.deepEqual(r.resolve({...s,city:null,state:null}).map(p=>p.name),['中国','云南','昆明市','东川区']);
 assert.deepEqual(r.resolve({...s,location_mode:'hidden'}),[]);
 assert.deepEqual(r.resolve({...s,location_mode:'approximate'}).map(p=>p.name),['中国']);
 assert.deepEqual(r.resolve({...s,manual_place:'region:CN-YN'}).map(p=>p.name),['中国','云南']);
 assert.deepEqual(r.resolve({...s,latitude:null,longitude:null}),[]);
 // Province disagreement never guesses a county, and foreign handling stays intact.
 assert.equal(r.resolve({...s,latitude:37.9268,longitude:29.1292,city:'Pamukkale',state:'Denizli'}).at(-1)?.name,'棉花堡');
});
