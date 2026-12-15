import test from 'node:test';
import assert from 'node:assert/strict';
import { outsideTerm, missingSalary, missingBankFields } from '../../lib/payroll/readiness-checks';

test('salary checks separate company gaps from client-paid zero duties',()=>{
  assert.equal(missingSalary(true,'client',0),false);
  assert.equal(missingSalary(true,'company',0),true);
  assert.equal(missingSalary(false,'company',0),false);
  assert.equal(missingSalary(true,'client',-1),true);
});
test('rates must cover the duty date including both boundaries',()=>{
  const term={effective_from:'2030-12-01',effective_to:'2030-12-31'};
  assert.equal(outsideTerm('2030-11-30',term),true);
  assert.equal(outsideTerm('2030-12-01',term),false);
  assert.equal(outsideTerm('2030-12-31',term),false);
  assert.equal(outsideTerm('2031-01-01',term),true);
  assert.equal(outsideTerm('2030-12-15',undefined),true);
});
test('IBAN alone does not supply the account field used by export',()=>{
  const guard={bank_iban:'test',cell_number:'03000000000',bank_account_no:' '};
  assert.equal(missingBankFields(guard),true);
  assert.equal(missingBankFields({...guard,bank_account_no:'001'}),false);
});
