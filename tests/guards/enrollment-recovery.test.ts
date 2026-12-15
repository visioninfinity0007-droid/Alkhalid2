import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeGuardCnicFields } from '../../lib/documents/cnic-merge';

test('CNIC scan recognizes an alias and rejects a mixed pair', () => {
  const front = { document_type_key:'guard_cnic_front',fields:{cnic_number:'12345-1234567-1',name:'Example'} };
  const back = { document_type_key:'guard_cnic_back',fields:{cnic:'1234512345671',permanent_address:'Sample'} };
  assert.equal(mergeGuardCnicFields([front]).cnic,front.fields.cnic_number);
  assert.equal(mergeGuardCnicFields([front,back]).permanent_address,'Sample');
  assert.deepEqual(mergeGuardCnicFields([front,{...back,fields:{cnic:'1234512345672'}}]),{});
});

test('saved photos are polled without a second upload and completion requires usable fields', () => {
  const panel=readFileSync('components/guards/cnic-scan-panel.tsx','utf8');
  assert.match(panel,/if \(!documentIds.length\)[\s\S]*fetch\('\/api\/ocr\/process'[\s\S]*setSavedIds\(documentIds\)/);
  assert.match(panel,/!statusResponse.ok/);
  assert.match(panel,/numbers.size > 1/);
  assert.match(panel,/no readable fields/);
  const route=readFileSync('app/api/ocr/status/route.ts','utf8');
  assert.ok(route.includes(".eq('company_id','akss').is('deleted_at',null)"));
  assert.ok(route.includes(".eq('uploaded_by', user.id)"));
});

test('manual enrollment allows an initial register number but no replacement', () => {
  const wizard=readFileSync('components/guards/guard-wizard.tsx','utf8');
  assert.ok(wizard.includes('readOnly={Boolean(existingGuardId)}'));
  const actions=readFileSync('app/(dashboard)/guards/actions.ts','utf8');
  assert.match(actions,/Number\(existing.k_no\) !== kNo/);
  assert.doesNotMatch(actions.split('function enrollmentUpdateFields')[1].split('export async')[0],/k_no:/);
});

test('permanent deletion requires explicit enablement in both page and server action', () => {
  const page=readFileSync('app/(dashboard)/guards/[id]/profile-page.tsx','utf8');
  const action=readFileSync('app/(dashboard)/guards/register-action.ts','utf8');
  assert.ok(page.includes("process.env.AKSS_GUARD_MISTAKE_REMOVAL_ENABLED === 'true' && viewerProfile?.role === 'super_admin'"));
  const disabled=action.indexOf("process.env.AKSS_GUARD_MISTAKE_REMOVAL_ENABLED !== 'true'");
  assert.ok(disabled>=0 && disabled<action.indexOf("rpc('delete_unlinked_guard_mistake'"));
});
