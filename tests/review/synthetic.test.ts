import test from 'node:test';
import assert from 'node:assert/strict';
import { operationalPin, selectedPin } from '../../lib/sites/pin';
import { mergeGuardCnicFields } from '../../lib/documents/cnic-merge';
import { invoiceLineDisplay } from '../../lib/finance/invoice-line-display';
import { csvResponse } from '../../lib/server/csv';

test('same legacy coordinates at different addresses cannot enter operations',()=>{
  const old = { latitude: 25, longitude: 65, coordinate_status:'legacy', coordinate_review_required:false };
  for (const address of ['One Street','Two Street']) {
    const site = { ...old, address };
    assert.equal(operationalPin(site),null);
    assert.equal(operationalPin({...site,coordinate_status:'verified',coordinate_review_required:true}),null);
  }
  assert.equal(operationalPin(null),null);
  assert.equal(operationalPin({...old,coordinate_status:'verified',latitude:null}),null);
  assert.deepEqual(operationalPin({...old,coordinate_status:'verified'}),{latitude:25,longitude:65});
});
test('both coordinates must be deliberate valid decimal values',()=>{
  for (const invalid of ['',null,'  ','25x','0x19',0,39,NaN]) assert.equal(selectedPin(invalid,65),null);
  assert.equal(selectedPin(25,''),null);
  assert.deepEqual(selectedPin('25.1','65.2'),{latitude:25.1,longitude:65.2});
});
test('partial OCR does not prefill an identity and conflicting sides cannot merge',()=>{
  const front = {document_type_key:'guard_cnic_front',fields:{name:'Example',cnic:'123'}};
  assert.deepEqual(mergeGuardCnicFields([front]),{name:'Example'});
  const full = {...front,fields:{cnic_number:'1234512345671'}};
  assert.deepEqual(mergeGuardCnicFields([full,{document_type_key:'guard_cnic_back',fields:{cnic:'1234512345672'}}]),{});
  assert.equal(mergeGuardCnicFields([full,full]).cnic,'1234512345671');
});
test('deduction uses actual amount and a zero rate stays distinct from missing',()=>{
  const render=(line:Parameters<typeof invoiceLineDisplay>[0])=>invoiceLineDisplay(line,String);
  assert.deepEqual(render({line_direction:'deduction',line_type:'absence_salary',rate:56789,amount:431}),{rate:'—',total:'-431',absence:true});
  assert.deepEqual(render({rate:0,amount:0}),{rate:'0',total:'0',absence:false});
  assert.equal(render({rate:null}).rate,'—');
});
test('quoted seven-field synthetic transfer preserves zeroes and escapes punctuation',async()=>{
  const data = await csvResponse('test.csv',null,[['A, "B"','0012','40.00','PAY1000','03000000000','0003','2030-01-01']]).text();
  assert.equal(data,'"A, ""B""","0012","40.00","PAY1000","03000000000","0003","2030-01-01"');
});
