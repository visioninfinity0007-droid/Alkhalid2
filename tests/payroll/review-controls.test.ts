import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deductionValue,bankBlockers} from '../../lib/payroll/review-controls';

test('an explicit zero is distinct from a missing or invalid deduction',()=>{
  assert.equal(deductionValue('0'),0);
  assert.equal(deductionValue('0.00'),0);
  assert.equal(deductionValue('17.25'),17.25);
  for(const value of ['',' ','-1','1e3','3.999','NaN','Infinity','1,000']) assert.equal(deductionValue(value),null);
});
const locked={status:'locked',canWrite:true,filtered:false,failed:false,ready:1,missing:0,tax:0,operations:0,stale:false,legacy:0,details:true};
test('a locked or exported complete batch is downloadable',()=>{
  for(const status of ['locked','exported']) assert.deepEqual(bankBlockers({...locked,status}),[]);
});
test('each missing prerequisite is explained before download',()=>{
  for(const change of [{canWrite:false},{filtered:true},{failed:true},{ready:0},{missing:1},{tax:1},{operations:1},{stale:true},{legacy:1},{details:false},{status:'approved'},{status:'paid'}])
    assert.ok(bankBlockers({...locked,...change}).length);
  assert.deepEqual(bankBlockers({...locked,status:'calculated'}),['Approve payroll.','Lock the batch.']);
});
