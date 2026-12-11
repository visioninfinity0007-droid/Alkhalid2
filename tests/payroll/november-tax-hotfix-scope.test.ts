import test from 'node:test';
import assert from 'node:assert/strict';
import { isNovember2026TaxHotfixPeriod } from '../../lib/finance/payroll-tax-year';
import { taxWithholdingResolved, taxWithholdingLabel } from '../../lib/payroll/ty2027-tax-status';
import { mapTy2027ProjectionEvidence } from '../../lib/payroll/ty2027-projection-loader';

test('November-only receipt scope preserves existing historical review markers',()=>{
  const legacy={human_review_required:false,calculation_review_status:'matched',payroll_engine_payload:{}};
  for(const [year,month] of [[2026,7],[2026,10],[2026,12],[2027,1],[2027,6],[2025,11],[2027,11]]) {
    assert.equal(isNovember2026TaxHotfixPeriod(year,month),false);
    assert.equal(taxWithholdingResolved(legacy,year,month),true);
    assert.equal(taxWithholdingLabel(legacy,year,month),'');
    assert.equal(taxWithholdingResolved({...legacy,calculation_review_status:'tax_review'},year,month),false);
    assert.equal(taxWithholdingResolved({...legacy,payroll_engine_payload:{tax_withholding_status:'unresolved_missing_schedule'}},year,month),false);
    assert.throws(()=>mapTy2027ProjectionEvidence([],{companyId:'akss',periodYear:year,periodMonth:month,guardIds:[]}));
  }
  assert.equal(isNovember2026TaxHotfixPeriod(2026,11),true);
  assert.equal(taxWithholdingResolved(legacy,2026,11),false);
});
