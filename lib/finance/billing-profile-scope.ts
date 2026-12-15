type Profile = {status:string;effective_from?:string|null;effective_to?:string|null;client?:{
  id:string;company_id:string;is_operational_active:boolean;master_client_id:string|null;
}|null};

export function currentBillingProfile(p:Profile,day:string) {
  return p.status==='active' && p.client?.company_id==='akss' && p.client.is_operational_active===true &&
    p.client.master_client_id===null && (!p.effective_from || p.effective_from<=day) && (!p.effective_to || p.effective_to>=day);
}

export function billingCoverage<P extends Profile,C extends {id:string}>(profiles:P[], clients:C[], day:string) {
  const current:P[]=[], history:P[]=[];
  const covered=new Set<string>();
  for(const p of profiles){
    if(currentBillingProfile(p,day)){current.push(p);covered.add(p.client!.id);}
    else history.push(p);
  }
  return {current,history,covered:covered.size,missing:clients.filter(c=>!covered.has(c.id))};
}
