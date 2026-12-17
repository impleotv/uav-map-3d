import test from 'node:test';
import assert from 'node:assert/strict';
import {VideoQueue, VideoReports, runSensorView} from '../dist/video.js';

test('sensor rotation takes the short arc through north', async () => {
  const {interpolateAxes} = await import('../dist/sensorCamera.mjs');
  const pose = degrees => {
    const angle = degrees * Math.PI / 180;
    return {direction: {x: Math.sin(angle), y: Math.cos(angle), z: 0}, up: {x: 0, y: 0, z: 1}};
  };
  const {direction, up} = interpolateAxes(pose(359), pose(1), 0.5);
  assert.ok(Math.abs(direction.y - 1) < 1e-12);
  assert.ok(Math.abs(up.z - 1) < 1e-12);
});

test('adaptive ellipsoid meshes close the shared edge and fit their index buffer', async () => {
  const {videoProjection, ellipsoidCells, videoMesh, videoIndices} =
    await import('../dist/videoGeometry.mjs');
  for (const [size, grid] of [[0.005, 1], [0.03, 4], [0.1, 16]]) {
    const mapping = videoProjection([[0, size], [size, size], [size, 0], [0, 0]]
      .map(([longitude, latitude]) => ({longitude, latitude})));
    assert.equal(ellipsoidCells(mapping), grid);
    const {points, edge, corners} = videoMesh(mapping, () => 0, new Float32Array(17 * 17 * 6), grid);
    assert.equal(edge.length, grid * 4 + 1);
    assert.equal(edge.at(-1), edge[0]);
    assert.ok(corners.every((p, i) => edge[i * grid] === p));
    assert.equal(Math.max(...videoIndices(grid)), points.length - 1);
  }
});

test('geometry interpolates across the MPEG clock wrap, while detection packets stay intact',()=>{
  const reports=new VideoReports();
  const corners=longitude=>[0,1,2,3].map(latitude=>({longitude,latitude}));
  const decoded={position:{longitude:179,latitude:1,height:20},sensor:{},attitude:{},fov:{horizontal:40,vertical:25}};
  reports.add({pid:5,sequence:1,pts:2**33-3003,corners:corners(179),decoded,fields:['first'],detections:true});
  reports.add({pid:5,sequence:3,pts:3003,corners:corners(-179),decoded,fields:['future']});
  assert.equal(reports.lookup(0).span,undefined);
  reports.add({pid:5,sequence:2,pts:0,fields:[]});
  const frame=reports.lookup(0);
  assert.equal(frame.corners[0].longitude,-180);
  assert.equal(frame.camera.fraction,.5);
  assert.deepEqual(reports.presentation(0).fields,[]);
  reports.reset();
  assert.equal(reports.lookup(0),null);
  assert.equal(reports.presentation(0),null);
});

test('bounded presentation queue releases displaced frames and resets ownership',()=>{
  const closed=[];
  const queue=new VideoQueue(item=>closed.push(item.id));
  for(let id=1;id<=5;id++) queue.push({id,image:{},timing:{pts:3003*id}});
  assert.deepEqual(closed,[1]);
  assert.equal(queue.shift().id,2);
  queue.reset();
  assert.deepEqual(closed,[1,3,4,5]);
  assert.equal(queue.length,0);
});

test('deadline follows PTS through rollover, late refresh, seek and stale backlog',()=>{
  const released=[];
  const q=new VideoQueue(f=>released.push(f.id));
  const add=(id,pts,at)=>q.push({id,image:{},timing:{pts},capturedAt:performance.timeOrigin+at});
  add(1,2**33-3000,0);
  add(2,0,45);
  assert.equal(q.shouldRender(50,16.667),false);
  assert.ok(q.shouldRender(83,33));
  assert.equal(q.shift().id,1);
  assert.ok(q.shouldRender(100,17));
  assert.equal(q.shift().id,2);
  add(3,3000,67);
  add(4,100,100);
  assert.deepEqual(released,[3]);
  add(5,3100,134);
  assert.ok(q.shouldRender(250,16.7));
  assert.equal(q.shift().id,5);
  assert.deepEqual(released,[3,4]);
});

test('bounded jitter reserve increases after repeated lateness and decays slowly',()=>{
  for(const sparse of [false,true]){
    const q=new VideoQueue(()=>{});
    const push=(i,lag)=>{
      const capturedAt=performance.timeOrigin+i*33.37;
      q.push({image:{},timing:{pts:i*3003},capturedAt,readyAt:capturedAt+lag,sparse});
      q.shift();
    };
    push(0,0);
    const floor=sparse?270:67;
    assert.equal(q.reserveMs,floor);
    for(let i=1;i<=25;i++)push(i,310);
    assert.equal(q.reserveMs,sparse?300:120);
    for(let i=26;i<=750;i++)push(i,0);
    assert.equal(q.reserveMs,floor);
  }
});

test('near-half-refresh jitter cannot cause alternating one- and three-tick draws',()=>{
  const q=new VideoQueue(()=>assert.fail('dropped picture'));
  const tick=1000/60;
  for(let n=0;n<60;n++){
    q.push({image:{},timing:{pts:3003*n},capturedAt:performance.timeOrigin+33.37*n});
    const now=(4+2*n)*tick-7+(n%2?1:-1);
    if(n) assert.equal(q.shouldRender(now-tick,tick),false);
    assert.ok(q.shouldRender(now,tick));
    q.shift();
  }
});

test('a delayed initial picture does not cause a persistent startup backlog',()=>{
  const q=new VideoQueue(()=>{});
  for(let n=0;n<45;n++){
    const arrival=Math.max(180,n*3003/90);
    q.push({image:{},timing:{pts:n*3003},capturedAt:performance.timeOrigin+arrival});
    if(n===44)assert.ok(q.shouldRender(arrival+92,16.67));
    q.shift();
  }
});

test('file reserves absorb late video and geometry without delaying a live queue',()=>{
  for(const sparse of [false,true]){
    const q=new VideoQueue(()=>assert.fail('unexpected drop'),undefined,'file');
    const floor=sparse?330:135;
    const first=performance.timeOrigin;
    assert.equal(q.capacity,6);
    assert.equal(new VideoQueue(()=>{}).capacity,4);
    q.push({image:{},capturedAt:first,sparse,timing:{pts:2**33-3003}});
    assert.equal(q.reserveMs,floor);
    const late=first+33.37+(sparse?312:114);
    const deadline=q.geometryDeadline(0,late,sparse);
    assert.ok(deadline>late && deadline<late+15);
    assert.equal(q.geometryDeadline(0,late+50,sparse),deadline,'late receipt never restarts the wait');
    assert.ok(q.geometryDeadline(90000,late,sparse)>late+120,'new epoch');
    assert.equal(q.shouldRender(floor-17,16.67),false);
    assert.ok(q.shouldRender(floor,16.67));
    q.shift();
    for(let n=0;n<25;n++){
      q.push({image:{},sparse,capturedAt:first+33.37*(n+1),readyAt:first+33.37*(n+1)+400,timing:{pts:n*3003}});
      q.shift();
    }
    assert.equal(q.reserveMs,sparse?350:150);
  }
});

test('file lookahead covers a delayed geometry batch and a delayed video burst',()=>{
  for(const sparse of [false,true]){
    const queue=new VideoQueue(()=>assert.fail('dropped a ready picture'),undefined,'file');
    const step=3003/90;
    const at=n=>performance.timeOrigin+n*step;
    // The sparse picture arrives normally, its following corner report
    // arrives 312 ms later. Dense video and metadata stall together.
    const resume=at(40)+(sparse?312:114);
    const frames=Array.from({length:100},(_,id)=>{
      const held=id>=40 && at(id)<resume;
      const capturedAt=held&&!sparse?resume:at(id);
      const readyAt=held?resume:at(id);
      return {id,capturedAt,readyAt,sparse,image:{},timing:{pts:id*3003}};
    });
    const draws=[];
    for(let now=0;now<4000;now+=1000/60){
      while(queue.length<queue.capacity && frames[0]?.readyAt<=performance.timeOrigin+now){
        const f=frames.shift();
        if(f.id===40)assert.ok(f.readyAt<queue.geometryDeadline(f.timing.pts,f.capturedAt,sparse));
        queue.push(f);
      }
      if(queue.length && queue.shouldRender(now,1000/60)){
        assert.equal(queue.shift().id,draws.length);
        if(draws.length)assert.ok(now-draws.at(-1)<51);
        draws.push(now);
      }
    }
    assert.equal(draws.length,100);
  }
});

test('coalesced sensor callbacks share a single deadline and release timers',t=>{
  let now=0, next, wake, draws=0, period=1001/60;
  const ticks=[];
  const viewer={scene:{msaaSamples:4,requestRender(){}},useDefaultRenderLoop:true,
    isDestroyed:()=>false,resize(){},render(){draws++;}};
  const originals={requestAnimationFrame:globalThis.requestAnimationFrame,
    cancelAnimationFrame:globalThis.cancelAnimationFrame};
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',callback=>{wake=callback;return 1;});
  t.mock.method(globalThis,'clearTimeout',()=>{wake=undefined;});
  globalThis.requestAnimationFrame=callback=>{next=callback;return 1;};
  globalThis.cancelAnimationFrame=()=>{next=undefined;};
  t.after(()=>Object.assign(globalThis,originals));
  const stop=runSensorView(viewer,time=>{ticks.push(time);return true;},assert.fail,undefined,()=>period);
  next(0);
  now=period+1;
  wake();
  next(period);
  next(period*2);
  assert.deepEqual(ticks,[0,period,2*period]);
  now=period*8+2;
  wake();
  assert.equal(draws,4);
  assert.ok(Math.abs(ticks.at(-1)-8*period)<1e-6);
  period=0;
  next(155);
  assert.equal(wake,undefined);
  assert.equal(ticks.at(-1),155);
  stop();
  assert.equal(next,undefined);
  assert.equal(viewer.useDefaultRenderLoop,true);
  assert.equal(viewer.scene.msaaSamples,4);
});
