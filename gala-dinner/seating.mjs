export const countSeats=t=>t.capacity+t.reserve;
export const atSeat=(s,table,seat)=>s.records.find(r=>r.table===table&&r.seat===seat);
export const recordOf=(s,id)=>s.records.find(r=>r.guest===id);
export const byId=(items,id)=>items.find(x=>x.id===id);
export const emptyPlan=()=>({guests:[],tables:[],rows:[],records:[]});
export const displaySeat=(t,n)=>n>t.capacity?'后备 '+(n-t.capacity):String(n).padStart(2,'0')+' 席';
export function place(s, ids, tid, specificSeat, {replaceOccupied=false}={}) {
  const t=byId(s.tables,tid);
  if(!t)throw Error('请选择目标桌位');
  const people=[...new Set(ids)];
  if(!people.length || people.some(id=>!byId(s.guests,id)))throw Error('请先选择嘉宾');
  if(specificSeat!=null){
    if(people.length!==1||!Number.isInteger(specificSeat)||specificSeat<1||specificSeat>countSeats(t))throw Error('请选择有效座位');
    const id=people[0], old=recordOf(s,id), dest=atSeat(s,tid,specificSeat);
    if(dest?.guest===id)return false;
    if(dest&&!old){
      if(!replaceOccupied)throw Error('这个座位已有嘉宾，请选择空位');
      dest.guest=id;
      return true;
    }
    if(dest){dest.table=old.table;dest.seat=old.seat}
    if(old){old.table=tid;old.seat=specificSeat}else s.records.push({guest:id,table:tid,seat:specificSeat});
    return true;
  }
  const moving=people.filter(id=>recordOf(s,id)?.table!==tid);
  if(!moving.length)return false;
  const available=Array.from({length:countSeats(t)},(_,i)=>i+1).filter(n=>!atSeat(s,tid,n));
  if(available.length<moving.length)throw Error('本桌仅余 '+available.length+' 席，需安排 '+moving.length+' 人。请减少勾选人数或更换桌位。');
  s.records=s.records.filter(r=>!moving.includes(r.guest));
  moving.forEach((guest,i)=>s.records.push({guest,table:tid,seat:available[i]}));
  return true;
}
export function saveGuest(s, info){
  const name=info.name.trim(),org=info.org.trim(),title=info.title.trim();
  if(!name)throw Error('请输入嘉宾姓名');
  if(s.guests.some(g=>g.id!==info.id&&g.name===name&&g.org===org&&g.title===title))throw Error('名单中已有相同姓名、机构和职务的嘉宾');
  const value={id:info.id||crypto.randomUUID(),name,org,title};
  const old=byId(s.guests,value.id);
  if(old)Object.assign(old,value);else s.guests.push(value);
  return true;
}
export function saveTable(s,id,label,capacity,reserve){
  label=label.trim();
  if(!label||s.tables.some(t=>t.id!==id&&t.label.toLowerCase()===label.toLowerCase()))throw Error('请填写唯一的桌名');
  if(!Number.isInteger(capacity)||capacity<1||capacity>20||!Number.isInteger(reserve)||reserve<0||reserve>2)throw Error('主座可设 1 至 20 个，后备位可设 0 至 2 个');
  if(s.records.some(r=>r.table===id&&r.seat>capacity+reserve))throw Error('要移除的座位已有嘉宾，请先移座');
  const table=byId(s.tables,id);
  if(table)Object.assign(table,{label,capacity,reserve});
  else {
    s.tables.push({id:crypto.randomUUID(),label,capacity,reserve});
    if(s.rows.length&&s.rows.at(-1)<4)s.rows[s.rows.length-1]++;else s.rows.push(1);
  }
  return true;
}
export function removeTable(s,id){
  if(s.records.some(r=>r.table===id))throw Error('请先移出本桌嘉宾，再删除桌位');
  const index=s.tables.findIndex(t=>t.id===id);if(index<0)throw Error('桌位已变更');
  let end=0;const row=s.rows.findIndex(n=>(end+=n)>index);
  s.rows[row]--;s.rows=s.rows.filter(Boolean);s.tables.splice(index,1);return true;
}
export function layoutChange(s,rows){
  const total=rows.reduce((sum,n)=>sum+n,0);
  if(rows.some(n=>!Number.isSafeInteger(n)||n<1)||!Number.isSafeInteger(total))throw Error('请在每排填写正整数桌数');
  const add=Math.max(0,total-s.tables.length),remove=Math.max(0,s.tables.length-total);
  const occupancy=new Map();
  for(const r of s.records)occupancy.set(r.table,(occupancy.get(r.table)||0)+1);
  // Free tables go first. Within a tie, keep the earlier tables in their existing order.
  const ranked=[...s.tables].reverse().sort((a,b)=>(occupancy.get(a.id)||0)-(occupancy.get(b.id)||0));
  const removed=new Set(ranked.slice(0,remove).map(t=>t.id));
  return {total,add,removed,displaced:s.records.filter(r=>removed.has(r.table))};
}
export function tableLabels(tables,start=1){
  const used=new Set(tables.map(t=>/^0*(\d+)\s*号桌$/.exec(t.label.trim())?.[1]));
  return ()=>{
    while(used.has(String(start)))start++;
    const label=start+' 号桌';
    start++;
    return label;
  };
}
export function setRows(s,rows){
  const change=layoutChange(s,rows);
  if(change.removed.size){
    s.tables=s.tables.filter(t=>!change.removed.has(t.id));
    s.records=s.records.filter(r=>!change.removed.has(r.table));
  }
  const nextLabel=tableLabels(s.tables);
  for(let i=0;i<change.add;i++){
    const label=nextLabel();
    s.tables.push({id:crypto.randomUUID(),label,capacity:10,reserve:0});
  }
  s.rows=rows;
  return true;
}
