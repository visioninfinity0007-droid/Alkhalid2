import test from 'node:test';
import assert from 'node:assert/strict';
import {jsPDF} from 'jspdf';
import {autoTable} from 'jspdf-autotable';
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
import {invoiceLineDisplay} from './lib/finance/invoice-line-display';
import {csvResponse} from './lib/server/csv';
import {billingCoverage} from './lib/finance/billing-profile-scope';
import {deductionValue,bankBlockers} from './lib/payroll/review-controls';

test('effective profiles reconcile by customer, superseded and expired isolated',()=>{
 const day='2030-01-01',client={company_id:'akss',id:'x',is_operational_active:true,master_client_id:null};
 const p={client,status:'active',effective_from:day,effective_to:day};
 const r=billingCoverage([p,p,{...p,client:{...client,is_operational_active:false}},{...p,effective_to:'2029-12-31'},{...p,client:{...client,master_client_id:'y'}}],[client,{id:'missing'}],day);
 assert.deepEqual([r.current.length,r.history.length,r.covered,r.missing.length],[2,3,1,1]);
});
test('PDF table with and without a deduction',()=>{
 for(const deduction of [true,false]){
 const lines:any[]=[{description:'Service',rate:10000,amount:10000}];
 if(deduction)lines.push({description:'Absence',line_type:'absence_salary',line_direction:'deduction',rate:56789,amount:431});
 const doc=new jsPDF(), y=20, margin=16, navy:[number,number,number]=[1,2,3],formatPKR=(v:number)=>'PKR '+v.toFixed(2);
  autoTable(doc,{startY:y,margin:{left:margin,right:margin},head:[['Particulars','Rate / Unit / Month','Qty','Days','Line amount']],body:lines.length?lines.map((line:any)=>[
    String(line.description??''),invoiceLineDisplay(line,formatPKR).rate,String(line.guard_count??''),String(line.days??''),invoiceLineDisplay(line,formatPKR).total
  ]):[['No invoice lines','','','','']],headStyles:{fillColor:navy},styles:{fontSize:8.2},columnStyles:{1:{halign:'right'},2:{halign:'right'},3:{halign:'right'},4:{halign:'right'}}});
 const pdf=doc.output();
 assert.ok(pdf.startsWith('%PDF'));
 assert.equal(pdf.includes('Absence'),deduction);
 assert.equal(pdf.includes('-PKR 431.00'),deduction);
 assert.ok(!pdf.includes('56789'));
 }
});
test('actual seven-field projection and serializer, synthetic values',async()=>{
 const data=[{guard:{name:'Sample',bank_account_no:'000001',cell_number:'03000000000'},company_paid_amount:120.5}],batch={debit_account:'000002',value_date:'2030-01-01'};
  const rows: ExportRow[] = (data ?? []).map((row: any, index: number): ExportRow => [
    String(row.guard.name),
    String(row.guard.bank_account_no),
    Number(row.company_paid_amount).toFixed(2),
    String(row.payment_reference || `${batch.reference_prefix ?? 'Payroll'}${String(index + 1000).padStart(4, '0')}`),
    String(row.guard.cell_number),
    String(batch.debit_account),
    String(batch.value_date),
  ]);
 assert.equal(await csvResponse('sample.csv',null,rows).text(),'"Sample","000001","120.50","Payroll1000","03000000000","000002","2030-01-01"');
});
test('zero decision and explicit bank prerequisites',()=>{
 assert.equal(deductionValue('0'),0);assert.equal(deductionValue(''),null);
 const base={canWrite:true,filtered:false,failed:false,status:'locked',ready:1,missing:0,tax:0,operations:0,stale:false,legacy:0,details:true};
 assert.deepEqual(bankBlockers(base),[]);
 assert.equal(bankBlockers({...base,status:'draft',missing:1,filtered:true}).length,4);
});
test('synthetic 21 column worksheet scroll at two viewports',async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true});
 try{
 for(const [width,height] of [[1363,936],[390,844]]){
 const page=await browser.newPage({viewport:{width,height}});
 const row=(t:string)=>Array.from({length:21},(_,i)=>'<'+t+(i===16?' data-tax':'')+'>'+(i===16?'Income Tax to Deduct':'Column')+'</'+t+'>').join('');
 await page.setContent('<style>'+readFileSync('components/payroll/worksheet.module.css','utf8')+'</style><div style="overflow:auto"><table style="min-width:2300px" class="sheet"><thead><tr>'+row('th')+'</tr></thead><tbody><tr>'+row('td')+'</tr></tbody></table></div>');
 const metrics=await page.evaluate(()=>{
 const box=document.querySelector('div')!,k=document.querySelector('td:nth-child(2)')!,name=document.querySelector('td:nth-child(3)')!;
 box.scrollLeft=600;
 return [box.scrollLeft,k.getBoundingClientRect().x,name.getBoundingClientRect().x,document.querySelector('td[data-tax]')!.getBoundingClientRect().width,getComputedStyle(document.querySelector('th')!).fontSize,document.body.scrollWidth];
 });
 console.log(width,metrics);
 assert.equal(metrics[0],600);assert.ok(metrics[1]>=0 && metrics[1]<60);if(width>760)assert.ok(metrics[2]>100);
 assert.ok(metrics[3]>=224);assert.equal(metrics[4],'12px');assert.ok(metrics[5]<=width);
 await page.close();
 }
 }finally{await browser.close()}
});
