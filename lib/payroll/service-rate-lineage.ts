/** Only explicit, approved and contiguous revisions of the same post can inherit a payroll rate. */
export type PayrollServiceRevision = {
  id:string; company_id:string; client_id:string; site_id:string;
  product_service_id:string|null; shift_template_id:string|null; shift_type:string|null;
  service_type:string|null; shift_start_time:string|null; shift_end_time:string|null;
  scheduled_hours:number|null; crosses_midnight:boolean|null;
  salary_payment_responsibility:string; approval_status:string; human_review_required:boolean|null;
  supersedes_assignment_id:string|null; start_date:string|null; effective_from:string|null;
  end_date:string|null; effective_to:string|null;
};
const samePostFields = ['company_id','client_id','site_id','product_service_id','shift_template_id','shift_type',
  'service_type','shift_start_time','shift_end_time','scheduled_hours','crosses_midnight','salary_payment_responsibility'] as const;
function date(value:unknown):string|null {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value?value:null;
}
function boundary(a:string|null,b:string|null):string|null {
  if(a!=null&&b!=null&&a!==b)return null;
  return date(a??b);
}
function approved(r:PayrollServiceRevision) {
  return r.company_id==='akss'&&Boolean(r.client_id&&r.site_id&&r.product_service_id&&r.shift_type&&r.service_type)
    &&r.approval_status==='approved'&&r.human_review_required===false&&r.salary_payment_responsibility==='company';
}
function nextDay(d:string){const t=new Date(d+'T00:00:00Z');t.setUTCDate(t.getUTCDate()+1);return t.toISOString().slice(0,10)}
export function isApprovedPayrollSuccessor(current:any,prior:any,revisions:ReadonlyMap<string,PayrollServiceRevision>):boolean {
  const currentId=current.site_service_assignment_id, priorId=prior.site_service_assignment_id;
  if(!currentId||!priorId||currentId===priorId)return false;
  const initial=revisions.get(currentId);
  const old=revisions.get(priorId);
  if(!initial||!old||!approved(initial)||!approved(old)||initial.client_id!==current.client_id||initial.site_id!==current.site_id
    ||old.client_id!==prior.client_id||old.site_id!==prior.site_id)return false;
  let r:PayrollServiceRevision=initial;
  const currentStart=boundary(r.start_date,r.effective_from),oldStart=boundary(old.start_date,old.effective_from),oldEnd=boundary(old.end_date,old.effective_to);
  const currentFirst=date(current.first_date),currentLast=date(current.last_date),priorFirst=date(prior.first_date),priorLast=date(prior.last_date);
  const currentEnd=boundary(r.end_date,r.effective_to);
  if(!currentStart||!oldStart||!oldEnd||!currentFirst||!currentLast||!priorFirst||!priorLast||
    currentFirst>currentLast||priorFirst>priorLast||currentFirst<currentStart||priorFirst<oldStart||priorLast>oldEnd||priorLast>=currentFirst
    ||((r.end_date!=null||r.effective_to!=null)&&(!currentEnd||currentLast>currentEnd)))return false;
  const visited=new Set<string>();
  for(let hop=0;hop<32;hop++){
    if(visited.has(r.id))return false;
    visited.add(r.id);
    const parent:PayrollServiceRevision|undefined=r.supersedes_assignment_id?revisions.get(r.supersedes_assignment_id):undefined;
    if(!parent||!approved(parent)||!samePostFields.every(k=>parent[k]===r[k]))return false;
    const parentStart=boundary(parent.start_date,parent.effective_from),parentEnd=boundary(parent.end_date,parent.effective_to),start=boundary(r.start_date,r.effective_from);
    if(!parentStart||!parentEnd||!start||parentStart>parentEnd||nextDay(parentEnd)!==start)return false;
    if(parent.id===priorId)return true;
    r=parent;
  }
  return false;
}
