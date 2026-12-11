import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllRows, fetchAllByIds } from '../lib/data/fetch-all.ts';
import { readVacancyCandidatePages } from '../lib/guards/vacancy-candidate-pages.ts';

const rows = Array.from({length: 2103}, (_, i) => ({id: String(i)}));
const candidates = Array.from({length: 1203}, (_, i) => ({guard_id: String(i), site_service_assignment_id: 'fixture'}));

test('complete roster paging beyond default cap', async () => {
  const result = await fetchAllRows(() => ({range: async (a,b) => ({data:rows.slice(a,b+1),error:null})}));
  assert.deepEqual(result.data, rows);
  assert.equal(result.error, null);
});
test('ID chunks preserve all rows', async () => {
  const sizes = [];
  const ids = rows.map(x => x.id);
  const result = await fetchAllByIds(chunk => {
    sizes.push(chunk.length);
    return {range: async(a,b) => ({data:chunk.slice(a,b+1),error:null})};
  }, ids, 100);
  assert.deepEqual(result.data, ids);
  assert.ok(sizes.every(n => n <= 100));
});
test('candidate paging visits every offset', async () => {
  const offsets = [];
  const result = await readVacancyCandidatePages(async (o,l) => {
    offsets.push(o);
    return {data:candidates.slice(o,o+l),error:null};
  });
  assert.deepEqual(offsets,[0,500,1000]);
  assert.deepEqual(result.data,candidates);
  assert.equal(result.error,null);
});
test('later page failure clears partial candidate list', async () => {
  const result = await readVacancyCandidatePages(async(o,l) => o === 0 ?
    {data:candidates.slice(o,o+l),error:null} : {data:null,error:new Error('synthetic failure')});
  assert.ok(result.error);
  assert.deepEqual(result.data,[]);
});
test('repeated pages are rejected', async () => {
  const result = await readVacancyCandidatePages(async(_,l) => ({data:candidates.slice(0,l),error:null}));
  assert.ok(result.error);
  assert.deepEqual(result.data,[]);
});
test('malformed and oversized pages are rejected', async () => {
  for (const data of [null, [{}], candidates.slice(0,501)]) {
    const result = await readVacancyCandidatePages(async() => ({data,error:null}));
    assert.ok(result.error);
    assert.deepEqual(result.data,[]);
  }
});
test('empty page is a successful empty result', async () => {
  const result = await readVacancyCandidatePages(async() => ({data:[],error:null}));
  assert.deepEqual(result,{data:[],error:null});
});
test('safe paging limit fails closed', async () => {
  const result = await readVacancyCandidatePages(async(o,l) => ({data:candidates.slice(o,o+l),error:null}), 500, 1000);
  assert.ok(result.error);
  assert.deepEqual(result.data,[]);
});
