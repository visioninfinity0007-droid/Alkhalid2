/** Candidate RPC has its own offset/limit, independently of PostgREST's range cap. */
export async function readVacancyCandidatePages(
  load: (offset:number,limit:number)=>PromiseLike<{data:any[]|null;error:any}>,
  pageSize=500,maxRows=20000,
):Promise<{data:any[];error:any}> {
  const rows:any[]=[];
  const seen=new Set<string>();
  for(let offset=0;offset<maxRows;offset+=pageSize){
    const {data,error}=await load(offset,pageSize);
    if(error)return {data:[],error};
    if(!Array.isArray(data)||data.length>pageSize)return {data:[],error:new Error('Invalid candidate page')};
    for(const row of data){
      if(!row?.guard_id||!row?.site_service_assignment_id)return {data:[],error:new Error('Candidate identity incomplete')};
      const key=row.guard_id+':'+row.site_service_assignment_id;
      if(seen.has(key))return {data:[],error:new Error('Candidate list changed or repeated during paging')};
      seen.add(key);rows.push(row);
    }
    if(data.length<pageSize)return {data:rows,error:null};
  }
  return {data:[],error:new Error('Candidate list exceeds safe paging limit')};
}
