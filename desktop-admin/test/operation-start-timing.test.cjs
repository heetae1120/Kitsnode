const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
test('final confirmation respects the actual dated timetable, KST boundaries and expiry',()=>{
 const built=require('esbuild').buildSync({entryPoints:[path.join(__dirname,'../renderer/operation-start-flow.ts')],bundle:true,write:false,platform:'node',format:'cjs'}),module={exports:{}};new Function('module','exports',built.outputFiles[0].text)(module,module.exports);
 const {startTiming}=module.exports,at=s=>Date.parse(s+'+09:00'),profile={schedule:{mode:'dated',startDate:'2026-12-08',endDate:'2026-12-11',endAction:'stop_ad'},settings:{windows:[{day:1,startMinute:720,endMinute:1080},{day:2,startMinute:600,endMinute:960},{day:3,startMinute:720,endMinute:1080},{day:4,startMinute:720,endMinute:1080}]}};
 let r=startTiming(profile,at('2026-12-08T11:59:59'));assert.equal(r.inside,false);assert.equal(r.startsAtMs,at('2026-12-08T12:00:00'));
 r=startTiming(profile,at('2026-12-08T12:00:00'));assert.equal(r.inside,true);assert.equal(r.endsAtMs,at('2026-12-08T18:00:00'));
 r=startTiming(profile,at('2026-12-08T18:00:00'));assert.equal(r.inside,false);assert.equal(r.startsAtMs,at('2026-12-09T10:00:00'));
 r=startTiming(profile,at('2026-12-11T18:00:00'));assert.equal(r.inside,false);assert.equal(r.startsAtMs,null);
});
