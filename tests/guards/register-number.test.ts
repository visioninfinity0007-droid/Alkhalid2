import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRegisterNumber, protectedNumberHolder } from '../../lib/guards/register-number';

test('register lookup accepts printed K numbers and refuses malformed or repeated searches', () => {
  for (const input of ['K-12345', 'k12345', ' 12345 ']) assert.equal(parseRegisterNumber(input), 12345);
  for (const input of ['0', '1e2', '-3', '1234567', '1,2', undefined, ['12345']]) assert.equal(parseRegisterNumber(input), null);
});
test('closed and deactivated holders cannot be rotated through new enrollments', () => {
  for (const status of ['inactive', 'discharged', 'suspended', 'terminated'])
    assert.equal(protectedNumberHolder({ status, enrollment_review_status: 'pending_review' }), true);
  for (const enrollment_review_status of ['approved','rejected'])
    assert.equal(protectedNumberHolder({status:'active',enrollment_review_status}),true);
  assert.equal(protectedNumberHolder({status:'active',enrollment_review_status:'pending_enroller_review'}),false);
  for (const file of ['people/actions.ts','people/enrollment/page.tsx','guards/register-action.ts','guards/[id]/profile-page.tsx']) {
    assert.doesNotMatch(readFileSync('app/(dashboard)/'+file,'utf8'), /updateEnrollmentKNo|swap_guard_k_no|correct_guard_register_number|Change K-No/);
  }
});
test('unlinked WhatsApp fronts are separate from the live approval list and require document access',()=>{
  const src=readFileSync('app/(dashboard)/people/enrollment/intake.tsx','utf8');
  for (const token of ['canReadDocumentReview(role)', 'cnic_enrollment', 'guard_cnic_front', 'review_required', ".is('deleted_at', null)", ".is('linked_record_id', null)"]) assert.ok(src.includes(token));
  assert.doesNotMatch(src,/createAdminClient|\.insert\(|\.update\(/);
  assert.equal(src.split(".eq('company_id', 'akss')").length-1,2);
});
