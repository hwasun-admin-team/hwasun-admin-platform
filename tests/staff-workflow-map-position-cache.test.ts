import { expect, it, vi } from "vitest";
import { MapPositionCache } from "../src/staff-workflow-map-position-cache";

it("batches only missing layouts, reuses concurrent reads and patches the local point cache on a confirmed drag", async () => {
  const cache = new MapPositionCache();
  const roots = Array.from({length:130}, (_, n) => ({rootDutyId:"r"+n, revision:1}));
  const read = vi.fn(async (ids: readonly string[]) => ids.map(rootDutyId => ({
    rootDutyId, revision:1, positions:[{nodeId:rootDutyId+"/p", x:17, y:25}],
  })));
  const loaded = cache.load(roots,read);
  await cache.load(roots.slice(128),read);
  await loaded;
  expect(read.mock.calls.map(([ids])=>ids.length)).toEqual([128,2]);
  await cache.load(roots,read);
  expect(read).toHaveBeenCalledTimes(2);
  cache.accept("r2",1,{positions:[{nodeId:"r2/q",x:23,y:5}]},{rootDutyId:"r2",revision:2,replayed:false});
  expect([...cache.get("r2",2)!.values()]).toEqual([{nodeId:"r2/p",x:17,y:25},{nodeId:"r2/q",x:23,y:5}]);
  await cache.load([{rootDutyId:"r2",revision:2}],read);
  expect(read).toHaveBeenCalledTimes(2);
  cache.accept("r2",1,{positions:[{nodeId:"r2/q",x:999,y:5}]},{rootDutyId:"r2",revision:3,replayed:true});
  expect(cache.get("r2",3)).toBeUndefined();
  await expect(cache.load([{rootDutyId:"r2",revision:3}],async () => [])).rejects.toThrow();
  expect(cache.get("r2",2)).toBeUndefined();
});
