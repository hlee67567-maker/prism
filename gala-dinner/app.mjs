import {delimited,guestRows,mergeImport,readGuestFile} from './guest-import.mjs';
import {endpoint,publicKey} from './config.mjs';
import {countSeats,atSeat,recordOf,byId,displaySeat,place,saveGuest,saveTable,removeTable,setRows,layoutChange,tableLabels} from './seating.mjs?v=36fdd55d';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const a=esc;
const dialNumber=t=>/^(\d+)\s*号桌$/.exec(t.label)?.[1];
let board=null,boardRev=-1,admin=null,password='',revision=-1,undoStep=null,view=null;
let busy=false,fetching=false,filter='all',chosen=new Set(),focusTable='',focusSeat=0,drag=null;
let pickQuery='',pickTable='',pickSeat=0,pickFilter='all',sourceTable='',selectedFrom='',swapTarget='';
let syncTime=0,offline=false,timer,loginPending=false;
let rosterSelection=new Set(),batchTable='',moveId='';
const matchedTables=new Set();
const roundOrder=new Map();
let locatedName='';
const dialog=$('dialog');
const root=document.documentElement;
const mast=document.querySelector('.mast'),adminHead=document.querySelector('.adminhead');
const brand=document.querySelector('.brand');
let publicOpener=null;
function measureBars(){
 root.style.setProperty('--mast-height',mast.offsetHeight+'px');
 root.style.setProperty('--toolbar-height',adminHead.offsetHeight+'px');
}
measureBars();
if(window.ResizeObserver){
 const barSizes=new ResizeObserver(measureBars);barSizes.observe(mast);barSizes.observe(adminHead);
}else window.addEventListener('resize',measureBars);
brand.addEventListener('click',e=>{
 if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
 e.preventDefault();
 history.replaceState(history.state,'',brand.hash);
 window.scrollTo({top:0,behavior:'auto'});
});
const cloning=s=>structuredClone(s);
const errText=e=>e?.message||'连接失败，请稍后重试';
function showError(msg){const el=dialog.open&&$('formError');if(el)el.textContent=msg;else notify(msg)}
function notify(text){clearTimeout(timer);$('toast').textContent=text;$('toast').hidden=false;timer=setTimeout(()=>$('toast').hidden=true,4200)}
function markSync(ok){offline=!ok;$('sync').classList.toggle('off',!ok);$('sync').textContent=ok?'已同步 · 刷新':'连接中断 · 重试';if(ok)syncTime=Date.now()}
async function rpc(name,body={}){
 const ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),14000);
 try{
   const res=await fetch(endpoint+name,{method:'POST',cache:'no-store',headers:{apikey:publicKey,'Content-Type':'application/json'},body:JSON.stringify(body),signal:ctl.signal});
   if(!res.ok){
     const detail=await res.json().catch(()=>null);
     if(res.status===400&&detail?.code==='P0001'){const e=Error(detail.message);e.status=400;throw e}
     throw Error('服务暂时不可用，请稍后重试');
   }
   const data=await res.json();if(!data)throw Error('晚宴排座尚未初始化');
   if(data.error){const e=Error(data.error);e.status=data.status;throw e}return data;
 }catch(e){if(e.name==='AbortError')throw Error('连接超时，请刷新核对最新座次');throw e}finally{clearTimeout(timeout)}
}
function fromAdmin(data){
 const names=new Map(data.state.guests.map(g=>[g.id,g.name]));
 return {revision:data.revision,rows:data.state.rows,tables:data.state.tables,records:data.state.records.map(r=>({table:r.table,seat:r.seat,name:names.get(r.guest)}))};
}
function acceptAdmin(data){
 admin=data.state;revision=data.revision;board=fromAdmin(data);boardRev=revision;
 chosen=new Set([...chosen].filter(id=>byId(admin.guests,id)));markSync(true);renderAdmin();renderPublic();
}
async function refresh(manual=false){
 if(fetching||busy||drag)return;fetching=true;
 try{
   if(!admin){const data=await rpc('baobao_dinner_board');
     if(!admin&&data.revision>=boardRev){if(data.revision!==boardRev){board=data;boardRev=data.revision;renderPublic();if(view==='publicTable')openTable(sourceTable,false)}markSync(true)}}
   else if(manual||!dialog.open){
     const code=password, data=await rpc('baobao_dinner_admin',{management_code:code,action:'load'});
     if(password===code&&admin&&!busy&&!drag&&data.revision>=revision){
       if(data.revision!==revision&&(!dialog.open||manual)){undoStep=null;acceptAdmin(data)}
       else markSync(true);
     }
   }
 }catch(e){markSync(false);if(manual)notify(errText(e));if(!board){$('floorInfo').textContent='暂时无法读取座次，可点击页脚重试。';if($('publicSearch').value.trim())searchPublic()}}
 finally{fetching=false}
}
function modal(title,html,kind){
 view=kind;$('modalTitle').textContent=title;$('modalBody').innerHTML=html;
 if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
}
function restorePublicTable(){
 if(!publicOpener||dialog.open)return;
 const opener=[...$('publicMap').querySelectorAll('.table-node')].find(el=>el.dataset.id===publicOpener.table);
 opener?.focus({preventScroll:true});
 window.scrollTo({top:publicOpener.y,left:publicOpener.x,behavior:'instant'});
 publicOpener=null;
}
function closeModal(){
 if(busy||loginPending)return;
 dialog.close();view=null;restorePublicTable();
}
dialog.addEventListener('cancel',e=>{if(busy||loginPending)e.preventDefault()});
dialog.addEventListener('close',()=>{if(!dialog.open){view=null;restorePublicTable()}});
$('closeDialog').onclick=closeModal;dialog.onclick=e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal()}};
function errorBox(){return '<p class="form-error" id="formError" role="alert"></p>'}
function button(label,act,cls='sub',attrs=''){return '<button type="button" class="'+cls+'" data-act="'+act+'" '+attrs+'>'+label+'</button>'}
function optList(tables,selected){return tables.map(t=>'<option value="'+a(t.id)+'" '+(t.id===selected?'selected':'')+'>'+esc(t.label)+'</option>').join('')}
function normalize(value){return String(value??'').normalize('NFKC').toLocaleLowerCase().replace(/\s/g,'')}
function matchRank(value,query){
 const name=normalize(value),q=normalize(query);
 if(!q)return 0;if(name===q)return 0;if(name.startsWith(q))return 1;if(name.includes(q))return 2;
 let offset=0;for(const c of q){const i=name.indexOf(c,offset);if(i<0)return Infinity;offset=i+1}
 return 3;
}
function rowsOf(s){
 let start=0;
 return s.rows.map(size=>{const group=s.tables.slice(start,start+size);start+=size;return group});
}
function publicTable(s,t){
 const records=s.records.filter(r=>r.table===t.id).sort((a,b)=>a.seat-b.seat);
 const cap=countSeats(t),number=dialNumber(t),name=number?'号桌':t.label;
 const lit=focusTable?focusTable===t.id:matchedTables.has(t.id);
 const occupied=new Set(records.map(r=>r.seat));
 const chairs=Array.from({length:cap},(_,i)=>'<i aria-hidden="true" class="chair '+(occupied.has(i+1)?'occupied':'')+'" style="--angle:'+i*360/cap+'deg"></i>').join('');
 const q=$('publicSearch').value.trim();
 const hits=lit&&q?records.filter(r=>Number.isFinite(matchRank(r.name,q))&&(!focusTable||r.seat===focusSeat)):[];
 const names=hits.length?'<span class="guest-tags">'+hits.map(r=>'<span>'+esc(r.name)+'</span>').join('')+'</span>':'';
 return '<button class="table-node sheen '+(lit?'highlight':'')+'" data-act="public-table" data-id="'+a(t.id)+'" aria-label="'+a(t.label)+'"><span class="dial">'+chairs+'<strong>'+esc(number||String(s.tables.indexOf(t)+1).padStart(2,'0'))+'</strong><small>'+esc(name)+'</small></span>'+names+'</button>';
}
function paintPublicMap(){
 if(!board)return;
 if(!board.tables.length){$('publicMap').innerHTML='<p class="empty">桌位布局待公布</p>';return}
 const left=$('publicMap').querySelector('.mapscroll')?.scrollLeft||0;
 const max=board.rows.reduce((widest,n)=>Math.max(widest,n),1);
 $('publicMap').innerHTML='<div class="mapscroll"><div class="map-grid" style="--max:'+max+';--map-min:'+max*60+'px">'+rowsOf(board).map(group=>'<div class="map-row" style="--cols:'+group.length+'">'+group.map(t=>publicTable(board,t)).join('')+'</div>').join('')+'</div></div>';
 if(left)$('publicMap').querySelector('.mapscroll').scrollLeft=left;
}
function searchPublic(){
 const query=$('publicSearch').value.trim(),box=$('searchResults');
 matchedTables.clear();box.hidden=!query;$('matchItems').replaceChildren();
 if(!query){$('matchStatus').textContent='';paintPublicMap();return}
 if(!board){$('matchStatus').textContent=offline?'座次暂未同步，请稍后再试。':'正在读取座次…';return}
 const results=board.records.map(r=>({r,rank:matchRank(r.name,query)})).filter(x=>Number.isFinite(x.rank)).sort((a,b)=>a.rank-b.rank);
 for(const {r} of results)matchedTables.add(r.table);
 if(focusTable&&!results.some(({r})=>r.name===locatedName&&r.table===focusTable&&r.seat===focusSeat)){
   const same=results.filter(({r})=>r.name===locatedName);
   focusTable=same.length===1?same[0].r.table:'';focusSeat=same.length===1?same[0].r.seat:0;
 }
 $('matchStatus').textContent=(offline?'上次同步 · ':'')+(results.length?'匹配到 '+results.length+' 个席位':'暂未查到“'+query+'”的已排席位，请核对姓名或联系会务组。');
 $('matchItems').innerHTML=results.map(({r})=>{const t=byId(board.tables,r.table);return button('<b>'+esc(r.name)+'</b><span>'+esc(t.label)+' · '+displaySeat(t,r.seat)+'</span>','found','found-row','data-id="'+a(t.id)+'" data-seat="'+r.seat+'"')}).join('');
 paintPublicMap();
}
function renderPublic(){if(!board)return;$('floorInfo').textContent='';searchPublic()}
let composing=false;
$('publicSearch').oncompositionstart=()=>composing=true;
$('publicSearch').oncompositionend=()=>{composing=false;focusTable='';focusSeat=0;searchPublic()};
$('publicSearch').oninput=()=>{if(!composing){focusTable='';focusSeat=0;searchPublic()}};
$('searchForm').onsubmit=e=>{e.preventDefault();if(!composing)searchPublic()};
function login(){
 modal('管理员登录','<form id="loginForm"><label class="field">论坛管理员密码<input id="code" type="password" autocomplete="current-password" required maxlength="256"></label>'+errorBox()+'<div class="form-actions"><button class="gold">进入排座后台</button></div></form>','login');
 $('code').focus();$('loginForm').onsubmit=async e=>{e.preventDefault();if(loginPending)return;const code=$('code').value;loginPending=true;const b=e.submitter||$('loginForm').querySelector('button');b.disabled=true;
 try{const d=await rpc('baobao_dinner_admin',{management_code:code,action:'load'});password=code;dialog.close();view=null;$('publicPage').hidden=true;$('publicNav').hidden=true;$('adminPage').hidden=false;brand.href='#adminPage';brand.setAttribute('aria-label','返回排座后台顶部');$('adminEntry').textContent='退出后台';acceptAdmin(d);window.scrollTo({top:0,behavior:'instant'})}
 catch(e){showError(errText(e))}finally{loginPending=false;b.disabled=false}}
}
function logout(){if(busy)return;password='';admin=null;undoStep=null;chosen.clear();rosterSelection.clear();moveId='';batchTable='';$('moveStrip').replaceChildren();$('batchBar').hidden=true;filter='all';$('rosterQuery').value='';$('rosterList').replaceChildren();$('adminMap').replaceChildren();$('modalBody').replaceChildren();$('adminPage').hidden=true;$('publicPage').hidden=false;$('publicNav').hidden=false;brand.href='#top';brand.setAttribute('aria-label','论坛晚宴首页');$('adminEntry').innerHTML='<span class="lock" aria-hidden="true"></span> 管理入口';window.scrollTo({top:0,behavior:'instant'});refresh()}
$('adminEntry').onclick=()=>admin?logout():login();$('sync').onclick=()=>refresh(true);
const personMatches=(g,q)=>[g.name,g.org,g.title].some(v=>Number.isFinite(matchRank(v,q)));
const where=(s,id)=>{const r=recordOf(s,id);if(!r)return '待排座';const t=byId(s.tables,r.table);return t.label+' · '+displaySeat(t,r.seat)};
const profile=g=>[g.org,g.title].filter(Boolean).join(' · ');
function filteredGuests(){
 const query=$('rosterQuery').value.trim();
 return admin.guests.filter(g=>(!query||[g.name,g.org,g.title].some(v=>Number.isFinite(matchRank(v,query))))&&(filter==='all'||(filter==='seated')===!!recordOf(admin,g.id)));
}
function remaining(t){return countSeats(t)-admin.records.filter(r=>r.table===t.id).length}
function renderBatch(){
 const visible=filteredGuests(),selectedVisible=visible.filter(g=>rosterSelection.has(g.id)).length;
 $('allShown').checked=visible.length>0&&selectedVisible===visible.length;$('allShown').indeterminate=selectedVisible>0&&selectedVisible<visible.length;
 $('allShown').disabled=!visible.length;$('batchBar').hidden=!rosterSelection.size;
 if(!rosterSelection.size)return;
 if(!admin.tables.length){
  batchTable='';$('batchDest').replaceChildren();$('batchCount').textContent='已选 '+rosterSelection.size+' 位';
  $('batchHint').textContent='请先设置桌位布局';$('batchPlace').disabled=true;return;
 }
 if(!byId(admin.tables,batchTable))batchTable=admin.tables[0].id;
 $('batchDest').innerHTML=admin.tables.map(t=>'<option value="'+a(t.id)+'" '+(t.id===batchTable?'selected':'')+'>'+esc(t.label)+' · 余 '+remaining(t)+' 席</option>').join('');
 $('batchCount').textContent='已选 '+rosterSelection.size+' 位';
 const needed=[...rosterSelection].filter(id=>recordOf(admin,id)?.table!==batchTable).length,free=remaining(byId(admin.tables,batchTable));
 $('batchPlace').disabled=busy||!needed||needed>free;
 $('batchHint').textContent=!needed?'所选嘉宾已在本桌。':needed>free?'需 '+needed+' 个空席，本桌仅余 '+free+' 席。':'';
}
function renderRoster(){
 if(!admin)return;
 $('filters').innerHTML=[['all','全部'],['pending','待排'],['seated','已排']].map(([k,v])=>button(v,'filter',filter===k?'active':'','data-id="'+k+'" aria-pressed="'+(filter===k)+'"')).join('');
 $('rosterList').innerHTML=filteredGuests().map(g=>{
  const r=recordOf(admin,g.id),t=r&&byId(admin.tables,r.table);
  return '<div class="person"><label class="roster-choice"><input type="checkbox" name="rosterPick" value="'+a(g.id)+'" '+(rosterSelection.has(g.id)?'checked':'')+'><span class="person-info" data-person="'+a(g.id)+'"><b>'+esc(g.name)+'</b><small>'+esc(profile(g)||'')+'</small></span></label><span class="assignment">'+esc(t?.label||'待排')+'</span>'+button('编辑','guest-edit','mini','aria-label="编辑'+a(g.name)+'" data-id="'+a(g.id)+'"')+'<button type="button" class="grip roster-grip" data-drag="'+a(g.id)+'" aria-label="拖动或调整'+a(g.name)+'">⠿</button></div>';
 }).join('')||'<p class="empty">没有匹配的嘉宾</p>';
 renderBatch();
}
const cardGuestLimit=4;
function assignedSeats(t){
 return admin.records.filter(r=>r.table===t.id).sort((a,b)=>a.seat-b.seat);
}
function mapPerson(t,r){
 const g=byId(admin.guests,r.guest);
 if(!g)return '';
 const selected=r.guest===moveId,position=displaySeat(t,r.seat);
 return '<div class="map-person '+(selected?'moving':'')+'" data-drop-table="'+a(t.id)+'" data-drop-seat="'+r.seat+'" data-person="'+a(g.id)+'"><button type="button" data-act="seat-tap" data-id="'+a(g.id)+'" class="map-guest" aria-pressed="'+selected+'" aria-label="'+a(t.label+' '+position+' '+g.name+' '+profile(g))+'"><span class="seat-no">'+(r.seat>t.capacity?'备'+(r.seat-t.capacity):String(r.seat).padStart(2,'0'))+'</span><span class="person-info"><b>'+esc(g.name)+'</b><small>'+esc(profile(g))+'</small></span></button><button type="button" class="grip" data-drag="'+a(g.id)+'" aria-label="拖动'+a(g.name)+'">⠿</button></div>';
}
function unseatButton(t,count){
 return button('移出已入席嘉宾','table-unseat','text-btn unseat-link','data-id="'+a(t.id)+'" aria-label="'+a(t.label+' · 移出已入席嘉宾')+'"'+(count?'':' disabled'));
}
function adminTable(t){
 const assigned=assignedSeats(t);
 const top=assigned.slice(0,cardGuestLimit).map(r=>mapPerson(t,r)).join('');
 const extra=assigned.slice(cardGuestLimit);
 const overflow=extra.length
  ? '<details class="more-guests"><summary data-act="toggle-guests"><span class="when-closed">展开其余 '+extra.length+' 位</span><span class="when-open">收起名单</span><i aria-hidden="true"></i></summary><div class="extra-seats">'+extra.map(r=>mapPerson(t,r)).join('')+'</div></details>'
  : '';
 const occupied=new Set(assigned.map(r=>r.seat));
 const vacancy=Array.from({length:countSeats(t)},(_,i)=>i+1).find(n=>!occupied.has(n));
 const landing=vacancy
  ? button('<span>'+displaySeat(t,vacancy)+' · 空位</span><span class="vacancy-tag">入席</span>','card-place','table-drop vacancy',
    'data-id="'+a(t.id)+'" data-drop-table="'+a(t.id)+'" data-drop-seat="'+vacancy+'" data-seat="'+vacancy+'" aria-label="'+a(t.label+' '+displaySeat(t,vacancy)+' 空位，可入席')+'"')
  : '<div class="full-table">已满桌 · 可互换席位</div>';
 return '<article class="table-card sheen" data-drop-table="'+a(t.id)+'"><header><button class="table-title-btn" data-act="admin-table" data-id="'+a(t.id)+'">'+esc(t.label)+'</button>'+button('···','table-edit','table-menu','data-id="'+a(t.id)+'" aria-label="查看'+a(t.label)+'已入席嘉宾及桌位设置"')+'</header>'+landing+'<div class="card-seats">'+top+'</div>'+overflow+unseatButton(t,assigned.length)+'</article>';
}
function renderMove(){
 if(!admin)return;const g=byId(admin.guests,moveId);$('moveStrip').hidden=!g;
 if(!g)return;
 $('moveStrip').innerHTML='<span><b>'+esc(g.name)+'</b> · 点目标桌移动，点嘉宾互换</span><div>'+button('调整','seat-person','mini','data-id="'+a(g.id)+'"')+button('取消','cancel-move','mini')+'</div>';
}
function renderAdminMap(){
 const map=$('adminMap');
 const widest=admin.rows.reduce((max,n)=>Math.max(max,n),1);
 map.style.setProperty('--max',widest);
 const expanded=new Map([...map.querySelectorAll('.more-guests[open]')].map(el=>[
  el.closest('.table-card').dataset.dropTable,el.querySelector('.extra-seats').scrollTop
 ]));
 const rows=rowsOf(admin).map((group,i)=>'<section class="admin-row"><div class="row-caption">第 '+(i+1)+' 排</div><div class="admin-cards" style="--cols:'+group.length+'">'+group.map(adminTable).join('')+'</div></section>').join('');
 map.innerHTML=rows?'<div class="admin-plan">'+rows+'</div>':'<p class="empty">当前暂无桌位，可在「桌位布局」添加一排。</p>';
 for(const el of map.querySelectorAll('.more-guests')){
  const id=el.closest('.table-card').dataset.dropTable;
  if(expanded.has(id)){el.open=true;el.querySelector('.extra-seats').scrollTop=expanded.get(id)}
 }
 renderMove();
}
function renderAdmin(){
 if(!admin)return;
 rosterSelection=new Set([...rosterSelection].filter(id=>byId(admin.guests,id)));
 if(!recordOf(admin,moveId))moveId='';
 $('adminInfo').textContent='共 '+admin.guests.length+' 位嘉宾 · 已排 '+admin.records.length+' 位';$('undo').disabled=!undoStep||busy;
 renderAdminMap();renderRoster();
}
function clearRoster(){rosterSelection.clear();renderRoster()}
function placeGroup(tid,seat=null){
 if(rosterSelection.size){
   const ids=[...rosterSelection],t=byId(admin.tables,tid);
   commit(s=>place(s,ids,tid,ids.length===1?seat:null),'已安排到 '+t.label,clearRoster);return;
 }
 if(moveId){moveTo(tid,seat);return}
 if(seat){drawer({table:tid,seat});return}
 batchTable=tid;filter='all';renderRoster();$('rosterQuery').focus({preventScroll:true});document.querySelector('.roster').scrollIntoView({block:'start',behavior:'auto'});notify('勾选嘉宾后可直接安排到 '+byId(admin.tables,tid).label);
}
function moveTo(tid,seat){
 const id=moveId;if(!id)return;
 const dest=seat&&atSeat(admin,tid,seat),same=dest?.guest===id;
 if(same){moveId='';renderAdminMap();return}
 const label=dest?'两位嘉宾已互换席位':'已移动到 '+byId(admin.tables,tid).label;
 commit(s=>place(s,[id],tid,seat),label,()=>{moveId='';renderAdminMap()});
}
function pickMapGuest(id){
 const r=recordOf(admin,id);if(!r)return;
 if(moveId){moveTo(r.table,r.seat);return}
 moveId=id;clearRoster();renderAdminMap();
}
$('rosterQuery').oninput=renderRoster;
$('allShown').onchange=e=>{filteredGuests().forEach(g=>e.target.checked?rosterSelection.add(g.id):rosterSelection.delete(g.id));moveId='';renderRoster();renderAdminMap()};
$('batchDest').onchange=e=>{batchTable=e.target.value;renderBatch()};
document.addEventListener('change',e=>{if(e.target.name!=='rosterPick'||!admin)return;
 if(e.target.checked)rosterSelection.add(e.target.value);else rosterSelection.delete(e.target.value);if(moveId){moveId='';renderAdminMap()}renderBatch();
});
async function commit(mutate,success,after=null,{undo=false,keepOpen=false,submitter=null}={}){
 if(!admin||busy)return;
 const before=cloning(admin),next=cloning(admin);let changed;
 try{changed=mutate(next);if(changed===false){showError('嘉宾已经在所选位置');return}}catch(e){showError(errText(e));return}
 busy=true;const previousRevision=revision;$('adminPage').setAttribute('aria-busy','true');$('closeDialog').disabled=true;const submit=submitter||dialog.querySelector('button[type="submit"],.form-actions .gold');if(submit)submit.disabled=true;
 try{
   const data=await rpc('baobao_dinner_admin',{management_code:password,action:'save',expected_revision:previousRevision,proposal:next});
   undoStep=undo?null:before;acceptAdmin(data);if(!keepOpen){if(dialog.open)dialog.close();view=null}if(after)after();notify(success)
 }catch(e){
   if(e.status===409){undoStep=null;try{const data=await rpc('baobao_dinner_admin',{management_code:password,action:'load'});acceptAdmin(data);if(dialog.open)dialog.close();view=null;notify('现场座次已有更新，已载入最新版本。请重新操作。')}catch{markSync(false);showError('现场座次已有更新，重新连接后再试。')}}
   else{if(!e.status)markSync(false);showError(errText(e))}
 }finally{busy=false;$('closeDialog').disabled=false;if(submit)submit.disabled=false;$('adminPage').removeAttribute('aria-busy');$('undo').disabled=!undoStep;if(admin)renderBatch()}
}
function importGuests(){
 if(!admin.tables.length){layoutForm();return}
 const firstTarget=byId(admin.tables,batchTable)?batchTable:admin.tables[0].id;
 modal('批量导入嘉宾','<form id="importForm"><label class="field">目标桌位<select id="importTable">'+optList(admin.tables,firstTarget)+'</select></label><label class="field">粘贴名单<textarea id="pasteGuests" rows="5" placeholder="姓名　公司　职务（可直接从 WPS 表格复制）"></textarea></label><label class="file-input">选择表格文件<input type="file" id="importFile" accept=".xlsx,.csv,.tsv,.txt"></label><p class="hint">支持 XLSX 首个可见工作表或 CSV。同一嘉宾会复用名单记录。</p><div id="importPreview" class="import-preview" role="status"></div>'+errorBox()+'<div class="form-actions"><button type="submit" id="importSubmit" class="gold" disabled>导入并入桌</button></div></form>','import');
 let rows=[],fileVersion=0,fileBusy=false;
 function preview(){
   const out=$('importPreview'),err=$('formError'),btn=$('importSubmit');
   err.textContent='';out.replaceChildren();btn.disabled=true;
   if(fileBusy){out.textContent='正在读取名单…';return}if(!rows.length)return;
   try{
    const trial=cloning(admin),m=mergeImport(trial,rows),tid=$('importTable').value,needed=m.ids.filter(id=>recordOf(admin,id)?.table!==tid).length;
    out.textContent=m.ids.length+' 位嘉宾 · 新增 '+m.added+' 位 · 已在名单 '+(m.ids.length-m.added)+' 位';
    if(!needed){err.textContent='所有嘉宾已在所选桌位';return}
    place(trial,m.ids,tid);btn.disabled=false;
   }catch(e){err.textContent=errText(e)}
 }
 $('pasteGuests').oninput=e=>{fileVersion++;fileBusy=false;$('importFile').value='';rows=[];try{if(e.target.value.trim())rows=guestRows(delimited(e.target.value));preview()}catch(err){preview();showError(errText(err))}};
 $('importFile').onchange=async e=>{
   const file=e.target.files[0];if(!file)return;const version=++fileVersion;fileBusy=true;rows=[];$('pasteGuests').value='';preview();
   const form=$('importForm');
   try{const list=await readGuestFile(file);if(form!==$('importForm')||version!==fileVersion)return;rows=list;fileBusy=false;preview()}
   catch(err){if(form!==$('importForm')||version!==fileVersion)return;fileBusy=false;preview();showError(errText(err))}
 };
 $('importTable').onchange=preview;
 $('importForm').onsubmit=e=>{e.preventDefault();if(fileBusy||!rows.length||$('importSubmit').disabled)return;
   const tid=$('importTable').value;commit(s=>{const m=mergeImport(s,rows);return place(s,m.ids,tid)},'名单已导入并安排到 '+byId(admin.tables,tid).label,clearRoster);
 };
}

function guestForm(id=''){
 const g=byId(admin.guests,id)||{id:'',name:'',org:'',title:''};
 modal(id?'编辑嘉宾':'新增嘉宾','<form id="guestForm"><label class="field">姓名<input name="name" maxlength="80" required value="'+a(g.name)+'"></label><label class="field">公司 / 机构<input name="org" maxlength="180" value="'+a(g.org)+'"></label><label class="field">职务<input name="title" maxlength="120" value="'+a(g.title)+'"></label>'+(id?'<p class="hint">当前席位 · '+esc(where(admin,id))+'</p>':'')+errorBox()+'<div class="form-actions">'+(id?button('移出名单','guest-delete','sub danger','data-id="'+a(id)+'"')+button('安排座位','pick-one','sub','data-id="'+a(id)+'"'):'')+'<button type="submit" class="gold">保存嘉宾</button></div></form>','guest');
 $('guestForm').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target);commit(s=>saveGuest(s,{id,name:f.get('name'),org:f.get('org'),title:f.get('title')}),'嘉宾资料已保存')};
}
function confirmAction(title,description,fn){
 modal(title,'<p>'+esc(description)+'</p>'+errorBox()+'<div class="form-actions">'+button('取消','close')+'<button type="button" class="gold" id="confirmAction">确认</button></div>','confirm');
 $('confirmAction').onclick=fn;
}
function tableGuestList(t){
 const seats=assignedSeats(t);
 const items=seats.map(r=>{
  const g=byId(admin.guests,r.guest);
  const details=profile(g);
  return '<li><label><input type="checkbox" name="returnGuest" value="'+a(g.id)+'"><span class="guest-seat">'+displaySeat(t,r.seat)+'</span><span class="person-info"><b>'+esc(g.name)+'</b>'+(details?'<small>'+esc(details)+'</small>':'')+'</span></label></li>';
 }).join('');
 return '<section class="table-guests" aria-labelledby="tableGuestTitle"><h3 id="tableGuestTitle">已入席嘉宾 <span>'+seats.length+' 位</span></h3>'+
  (items?'<form id="returnGuests"><ol aria-label="选择移回待排座的嘉宾">'+items+'</ol><div class="return-actions"><button class="sub" type="submit" disabled>移回待排座</button></div></form>':'<p>本桌暂无已入席嘉宾</p>')+'</section>';
}
function bindGuestReturn(t){
 const form=$('returnGuests');
 if(!form)return;
 const submit=form.querySelector('button[type="submit"]');
 const selected=()=>new Set(new FormData(form).getAll('returnGuest'));
 form.onchange=()=>{
  const count=selected().size;
  submit.disabled=!count;
  submit.textContent=count?'将 '+count+' 位移回待排座':'移回待排座';
 };
 form.onsubmit=e=>{
  e.preventDefault();
  const ids=selected();
  if(!ids.size||busy)return;
  const keepOpen=view==='tableForm';
  commit(s=>{
   for(const guest of ids){
    if(recordOf(s,guest)?.table!==t.id)throw Error('所选嘉宾的桌位已变更，请重新选择');
   }
   s.records=s.records.filter(r=>r.table!==t.id||!ids.has(r.guest));
  },ids.size+' 位嘉宾已移回待排座',()=>{
   if(keepOpen){
    form.closest('.table-guests').outerHTML=tableGuestList(t);
    bindGuestReturn(t);
    $('modalTitle').focus({preventScroll:true});
   }
  },{keepOpen,submitter:submit});
 };
}
function tableForm(id=''){
 const t=byId(admin.tables,id);
 const label=t?.label??tableLabels(admin.tables,admin.tables.length+1)();
 modal(t?t.label+' · 桌位设置':'新增桌位',(t?tableGuestList(t):'')+'<form id="tableForm"><label class="field">桌名<input name="label" maxlength="24" value="'+a(label)+'" required></label><div class="field-pair"><label class="field">主座数<input name="capacity" type="number" min="1" max="20" required value="'+(t?.capacity??10)+'"></label><label class="field">后备位<input name="reserve" type="number" min="0" max="2" required value="'+(t?.reserve??0)+'"></label></div>'+errorBox()+'<div class="form-actions">'+(t?button('删除空桌','table-delete','sub danger','data-id="'+a(t.id)+'"'):'')+'<button type="submit" class="gold">保存桌位</button></div></form>','tableForm');
 if(t)bindGuestReturn(t);
 $('tableForm').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target);commit(s=>saveTable(s,id,f.get('label'),Number(f.get('capacity')),Number(f.get('reserve'))),'桌位设置已保存',null,{submitter:e.submitter})};
}
function layoutForm(){
 const rows=[...admin.rows];
 modal('桌位布局','<form id="layoutForm"><p class="hint">从主舞台向后，依次设置每排桌数。</p><div id="rows"></div><button type="button" class="sub" id="addRow">＋ 增加一排</button><p class="candidate-info" id="rowTotal" role="status"></p><p class="layout-impact" id="layoutImpact" hidden></p>'+errorBox()+'<div class="form-actions"><button type="submit" class="gold" id="saveLayout">保存布局</button></div></form>','layout');
 function total(){
  const save=$('saveLayout'),impact=$('layoutImpact');
  impact.hidden=true;save.textContent='保存布局';$('formError').textContent='';
  let change;
  try{change=layoutChange(admin,rows.map(Number))}catch(e){$('rowTotal').textContent='';$('formError').textContent=e.message;save.disabled=true;return}
  save.disabled=false;
  const count=change.removed.size;
  const delta=change.add?' · 新增 '+change.add+' 桌':count?' · 减少 '+count+' 桌':'';
  $('rowTotal').textContent='共 '+rows.length+' 排 · '+change.total+' 桌'+delta;
  if(count){
   const removed=admin.tables.filter(t=>change.removed.has(t.id)).map(t=>t.label).join('、');
   let detail='将移除：'+removed+'。';
   if(change.displaced.length){
    detail+='以下嘉宾将回到待排名单：'+change.displaced.map(r=>byId(admin.guests,r.guest).name).join('、')+'。';
    save.textContent='保存布局，'+change.displaced.length+' 位回到待排';
   }
   impact.textContent=detail;impact.hidden=false;
  }
 }
 function draw(){
  $('rows').innerHTML=rows.map((n,i)=>'<div class="row-edit"><label for="row'+i+'">第 '+(i+1)+' 排</label><input type="number" inputmode="numeric" min="1" step="1" required id="row'+i+'" data-idx="'+i+'" value="'+a(n)+'"><span>桌</span><button type="button" class="mini" data-remove="'+i+'" aria-label="删除第 '+(i+1)+' 排">删除此排</button></div>').join('');
  total();
 }
 $('rows').oninput=e=>{if(e.target.matches('input')){rows[+e.target.dataset.idx]=e.target.value;total()}};
 $('rows').onclick=e=>{const b=e.target.closest('[data-remove]');if(b){rows.splice(+b.dataset.remove,1);draw()}};
 $('addRow').onclick=()=>{rows.push(1);draw();$('row'+(rows.length-1)).focus()};
 $('layoutForm').onsubmit=e=>{e.preventDefault();commit(s=>setRows(s,rows.map(Number)),'桌位布局已保存')};draw();
}
function publicRoundTable(t){
 const guests=board.records.filter(r=>r.table===t.id);
 // Random priorities belong to this viewing of the table. Live refreshes keep the names in place.
 for(const r of guests)if(!roundOrder.has(r.seat))roundOrder.set(r.seat,Math.random());
 guests.sort((a,b)=>roundOrder.get(a.seat)-roundOrder.get(b.seat));
 const query=$('publicSearch').value.trim();
 function nameTag(r){
  const hit=query&&(focusTable?focusTable===t.id&&focusSeat===r.seat:Number.isFinite(matchRank(r.name,query)));
  return '<span class="orbit-name'+(hit?' is-match':'')+'">'+esc(r.name)+'</span>';
 }
 const number=dialNumber(t);
 const label=number?'<strong>'+esc(number)+'</strong><small>号桌</small>':'<b>'+esc(t.label)+'</b>';
 return '<div class="round-view"><div class="guest-orbit"><div class="orbit-center" aria-hidden="true"><span class="dial">'+label+'</span></div>'+
  guests.map(nameTag).join('')+'</div>'+(!guests.length?'<p class="orbit-empty">本桌暂无已入席嘉宾</p>':'')+
  '<p class="round-note">桌内嘉宾次序随机显示</p></div>';
}
function layoutGuestOrbit(){
 const scene=dialog.open&&dialog.querySelector('.guest-orbit');
 if(!scene||!scene.clientWidth)return;
 const initialWidth=scene.clientWidth;
 positionOrbitNames(scene);
 if(scene.clientWidth!==initialWidth)positionOrbitNames(scene);
}
function positionOrbitNames(scene){
 const nodes=[...scene.querySelectorAll('.orbit-name')],count=nodes.length;
 const middle=scene.clientWidth/2,tableRadius=scene.querySelector('.dial').offsetWidth/2;
 const radiusX=Math.min(middle*.74,tableRadius+(count<=4?54:106)),gap=8;
 let radiusY=radiusX;
 const spread=Math.min(1,Math.max(0,(count-8)/8));
 const points=nodes.map((node,index)=>{
  const angle=2*Math.PI*index/count-(count===2?0:Math.PI/2);
  const dx=Math.cos(angle),dy=Math.sin(angle);
  const halfWidth=node.offsetWidth/2,halfHeight=node.offsetHeight/2;
  let x=radiusX*dx;
  // Keep a narrow central gutter between mirrored names near the poles.
  if(Math.abs(dx)>.001)x=Math.sign(dx)*Math.min(middle-halfWidth-3,Math.max(Math.abs(x),halfWidth+gap/2));
  // Distribute dense groups more evenly in height near the top and bottom.
  const y=dy*(1-spread)+(2/Math.PI)*Math.asin(dy)*spread;
  return {node,x,y,halfWidth,halfHeight};
 });
 for(const [i,p] of points.entries()){
  if(Math.abs(p.x)<tableRadius+p.halfWidth+gap&&Math.abs(p.y)>.001){
   radiusY=Math.max(radiusY,(tableRadius+p.halfHeight+gap)/Math.abs(p.y));
  }
  for(let j=0;j<i;j++){
   const q=points[j],dy=Math.abs(p.y-q.y);
   if(dy>.001&&Math.abs(p.x-q.x)<p.halfWidth+q.halfWidth+gap){
    radiusY=Math.max(radiusY,(p.halfHeight+q.halfHeight+gap)/dy);
   }
  }
 }
 const halfHeight=Math.ceil(Math.max(tableRadius+23,...points.map(p=>Math.abs(p.y*radiusY)+p.halfHeight))+13);
 scene.style.height=(halfHeight*2)+'px';
 for(const p of points){
  p.node.style.left=(middle+p.x-p.halfWidth)+'px';
  p.node.style.top=(halfHeight+radiusY*p.y-p.halfHeight)+'px';
 }
}
window.addEventListener('resize',layoutGuestOrbit);
if(window.ResizeObserver){
 let previousWidth=0;
 new ResizeObserver(([entry])=>{
  if(entry.contentRect.width!==previousWidth){previousWidth=entry.contentRect.width;layoutGuestOrbit()}
 }).observe($('modalBody'));
}
function seatGrid(s,t){
 return '<div class="seat-list">'+Array.from({length:countSeats(t)},(_,i)=>{
   const n=i+1,r=atSeat(s,t.id,n),g=r?byId(s.guests,r.guest):null;
   const inner='<span class="slot">'+displaySeat(t,n)+'</span> <span>'+esc(g?.name||'空位')+'</span>';
   return '<div class="seat '+(!r?'empty-slot':'')+'" data-drop-table="'+a(t.id)+'" data-drop-seat="'+n+'"><button type="button" class="seat-main" data-act="'+(g?'seat-person':'seat-pick')+'" data-id="'+a(g?.id||t.id)+'" data-table="'+a(t.id)+'" data-seat="'+n+'">'+inner+'</button>'+(g?'<button type="button" class="grip" data-drag="'+a(g.id)+'" aria-label="拖动或调整'+a(g.name)+'">⠿</button>':'')+'</div>'
 }).join('')+'</div>'
}
function openTable(id,manage){
 const s=manage?admin:board,t=s&&byId(s.tables,id);
 if(!t){if(dialog.open)closeModal();return}
 const refreshing=dialog.open&&view==='publicTable'&&sourceTable===id;
 sourceTable=id;
 if(!manage){
  if(!refreshing){roundOrder.clear();publicOpener={table:id,x:window.scrollX,y:window.scrollY}}
  const html=publicRoundTable(t);
  if(refreshing){$('modalTitle').textContent=t.label;$('modalBody').innerHTML=html}
  else modal(t.label,html,'publicTable');
  layoutGuestOrbit();
  return;
 }
 const assigned=s.records.filter(r=>r.table===id).length;
 const tools='<div class="table-tools">'+button('桌位设置','table-edit','mini','data-id="'+a(id)+'"')+button('批量安排','table-pick','mini','data-id="'+a(id)+'"')+'</div>';
 modal(t.label,'<div class="table-title"><p>'+t.capacity+' 个主座'+(t.reserve?' · '+t.reserve+' 个后备位':'')+' · 已安排 '+assigned+' 人</p>'+tools+'</div>'+seatGrid(s,t)+errorBox(),'adminTable');
}
function adjustSeat(id){
 if(!admin.tables.length){layoutForm();return}
 const g=byId(admin.guests,id),old=recordOf(admin,id);if(!g)return;
 selectedFrom=id;swapTarget=old?.table||admin.tables[0].id;
 modal('调整嘉宾席位','<p><b>'+esc(g.name)+'</b>　'+esc(where(admin,id))+'</p><p class="hint">选择目标桌与座位。两位已排座嘉宾可直接互换。</p><label class="field">目标桌<select id="moveTable">'+optList(admin.tables,swapTarget)+'</select></label><label class="field">目标座位<select id="moveSeat"></select></label>'+errorBox()+'<div class="form-actions">'+(old?button('移回待排座','unseat','sub danger','data-id="'+a(id)+'"'):'')+button('编辑资料','guest-edit','sub','data-id="'+a(id)+'"')+button('确认调整','move-confirm','gold')+'</div>','adjust');
 function seats(){const t=byId(admin.tables,swapTarget);$('moveSeat').innerHTML=Array.from({length:countSeats(t)},(_,i)=>{const n=i+1,r=atSeat(admin,t.id,n),g=r?byId(admin.guests,r.guest):null;return '<option value="'+n+'" '+(g&&(!old||g.id===id)?'disabled':'')+'>'+displaySeat(t,n)+' · '+esc(g?(g.id===id?'当前座位':'与 '+g.name+' 互换'):'空位')+'</option>'}).join('')}
 $('moveTable').onchange=e=>{swapTarget=e.target.value;seats()};seats()
}
function drawer({table='',seat=0,guest=''}={}){
 if(!admin)return;if(!admin.tables.length){layoutForm();return}chosen=new Set(guest?[guest]:[]);pickQuery='';pickFilter='all';pickTable=table||admin.tables[0].id;pickSeat=seat;
 const t=byId(admin.tables,pickTable);
 modal(seat?'安排指定座位':'魔法抽屉','<p class="hint">'+(seat?'选择一位嘉宾，安排到 '+esc(t.label)+' 的 '+displaySeat(t,seat)+'。':'勾选嘉宾，再选择目标桌。已排座的嘉宾会一起移到新桌。')+'</p><div class="drawer-toolbar"><input id="pickSearch" type="search" placeholder="搜索姓名、机构或职务" aria-label="搜索可选嘉宾">'+(!seat?button('全选筛选结果','pick-all','mini'):'')+'</div><div id="pickFilters" class="filters"></div><div class="picklist" id="pickList"></div><div class="fieldlabel" id="selectedCount"></div><label class="field">目标桌位<select id="pickDest" '+(seat?'disabled':'')+'>'+optList(admin.tables,pickTable)+'</select></label><p id="freeCount" class="hint"></p>'+errorBox()+'<div class="form-actions">'+button('清除选择','pick-clear')+button('确认安排','pick-save','gold','id="assignButton"')+'</div>','drawer');
 $('pickSearch').oninput=e=>{pickQuery=e.target.value;renderChoices()};$('pickDest').onchange=e=>{pickTable=e.target.value;pickStats()};renderChoices()
}
function choices(){return admin.guests.filter(g=>personMatches(g,pickQuery)&&(pickFilter==='all'||(pickFilter==='seated')===!!recordOf(admin,g.id)))}
function pickStats(){
 const t=byId(admin.tables,pickTable),free=countSeats(t)-admin.records.filter(r=>r.table===t.id).length;
 const needed=[...chosen].filter(id=>recordOf(admin,id)?.table!==t.id).length;
 $('selectedCount').textContent='已选 '+chosen.size+' 位嘉宾';$('freeCount').textContent=pickSeat?'目标座位 · '+displaySeat(t,pickSeat):'本桌剩余 '+free+' 席，本次需要 '+needed+' 个空位。';
 $('assignButton').disabled=!chosen.size||(!pickSeat&&needed>free);
 $('formError').textContent=!pickSeat&&needed>free?'本桌席位不足。请减少勾选人数，或选择其他桌位。':'';
}
function renderChoices(){
 $('pickFilters').innerHTML=[['all','全部'],['pending','待排座'],['seated','已排座']].map(([k,v])=>button(v,'pick-filter',pickFilter===k?'active':'','data-id="'+k+'"')).join('');
 $('pickList').innerHTML=choices().map(g=>'<label class="pickrow"><input type="'+(pickSeat?'radio':'checkbox')+'" name="picked" '+(chosen.has(g.id)?'checked':'')+' value="'+a(g.id)+'"><span class="person-info"><b>'+esc(g.name)+'</b><small>'+esc([g.org,g.title,where(admin,g.id)].filter(Boolean).join(' · '))+'</small></span></label>').join('')||'<p class="empty">没有匹配的嘉宾</p>';pickStats()
}
document.addEventListener('change',e=>{if(view==='drawer'&&e.target.name==='picked'){if(pickSeat)chosen.clear();if(e.target.checked)chosen.add(e.target.value);else chosen.delete(e.target.value);pickStats()}});
document.addEventListener('click',e=>{
 if(busy||drag?.active)return;
 const b=e.target.closest('[data-act]');if(!b){const card=e.target.closest('.table-card');if(card&&admin&&(moveId||rosterSelection.size))placeGroup(card.dataset.dropTable);return}
 const act=b.dataset.act,id=b.dataset.id,seat=Number(b.dataset.seat);
 if(act==='close'){closeModal();return}
 if(act==='found'){focusTable=id;focusSeat=seat;locatedName=atSeat(board,id,seat)?.name||'';paintPublicMap();const target=Array.from($('publicMap').querySelectorAll('.table-node')).find(el=>el.dataset.id===id);if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'center',inline:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}return}
 if(act==='public-table'){openTable(id,false);return}
 if(!admin)return;
 switch(act){
 case 'undo': if(undoStep){const prior=cloning(undoStep);commit(s=>Object.assign(s,prior),'已撤回刚刚的调整',()=>{moveId='';renderAdminMap()},{undo:true})}break;
 case 'layout':layoutForm();break;
 case 'import':importGuests();break;
 case 'batch-place':placeGroup(batchTable);break;
 case 'card-place':placeGroup(id,seat);break;
 case 'clear-selected':clearRoster();break;
 case 'seat-tap':pickMapGuest(id);break;
 case 'cancel-move':moveId='';renderAdminMap();break;
 case 'filter':filter=id;renderRoster();break;
 case 'guest-add':guestForm();break;
 case 'guest-edit':guestForm(id);break;
 case 'guest-delete':{const g=byId(admin.guests,id);confirmAction('移出嘉宾名单','将移出 '+g.name+' 并释放其晚宴席位。',()=>commit(s=>{s.guests=s.guests.filter(g=>g.id!==id);s.records=s.records.filter(r=>r.guest!==id)},'嘉宾已移出晚宴名单'));break}
 case 'table-add':tableForm();break;
 case 'table-edit':tableForm(id);break;
 case 'table-unseat':{
  const t=byId(admin.tables,id);
  if(t){modal(t.label+' · 移出已入席嘉宾',tableGuestList(t)+errorBox(),'tableUnseat');bindGuestReturn(t)}
  break;
 }
 case 'table-delete':confirmAction('删除空桌','仅可删除没有嘉宾的桌位，排布将同步调整。',()=>commit(s=>removeTable(s,id),'空桌已删除'));break;
 case 'admin-table':if(moveId||rosterSelection.size)placeGroup(id);else openTable(id,true);break;
 case 'table-pick':closeModal();placeGroup(id);break;
 case 'seat-pick':drawer({table:id,seat});break;
 case 'seat-person':adjustSeat(id);break;
 case 'unseat':confirmAction('移回待排座','将释放 '+byId(admin.guests,id).name+' 的晚宴席位，嘉宾仍在晚宴名单中。',()=>commit(s=>{s.records=s.records.filter(r=>r.guest!==id)},'嘉宾已移回待排座'));break;
 case 'pick-one':adjustSeat(id);break;
 case 'move-confirm':{const num=Number($('moveSeat').value),id=selectedFrom;if(!num){showError('该桌没有可选座位');break}commit(s=>place(s,[id],swapTarget,num),'嘉宾席位已更新');break}
 case 'pick-filter':pickFilter=id;renderChoices();break;
 case 'pick-clear':chosen.clear();renderChoices();break;
 case 'pick-all':for(const g of choices())chosen.add(g.id);renderChoices();break;
 case 'pick-save':{const ids=[...chosen],t=byId(admin.tables,pickTable);commit(s=>place(s,ids,t.id,pickSeat||null),'已安排到 '+t.label);break}
 }
});
let suppressUntil=0;
document.addEventListener('click',e=>{
 if(Date.now()<suppressUntil){e.preventDefault();e.stopImmediatePropagation();return}
 const grip=e.target.closest('[data-drag]');if(grip&&admin&&!busy){if(dialog.open||grip.classList.contains('roster-grip'))adjustSeat(grip.dataset.drag);else pickMapGuest(grip.dataset.drag);e.stopImmediatePropagation()}
},true);
function inspectDrop(element,id){
 const table=element.dataset.dropTable,seat=Number(element.dataset.dropSeat);
 const t=byId(admin.tables,table),dest=atSeat(admin,table,seat),location=t.label+' · '+displaySeat(t,seat);
 if(!dest)return {table,seat,kind:'vacant',label:'入席',detail:location,success:'已入席 '+location};
 if(dest.guest===id)return {table,seat,kind:'self',label:'原座位',detail:location};
 const name=byId(admin.guests,dest.guest).name;
 if(recordOf(admin,id))return {table,seat,kind:'occupied',label:'替换',detail:'与'+name+'互换席位',success:'已与'+name+'互换席位'};
 return {table,seat,kind:'occupied',label:'替换',detail:name+'将回到待排',success:'已入席，'+name+'已回到待排名单'};
}
function dropElement(x,y){
 return document.elementFromPoint(x,y)?.closest('[data-drop-table][data-drop-seat]')??null;
}
function unmarkDrop(){
 if(!drag.target)return;
 drag.target.classList.remove('drop-target');
 delete drag.target.dataset.dropKind;
 delete drag.target.dataset.dropBadge;
}
function previewDrop(x,y){
 const target=dropElement(x,y);
 if(target!==drag.target||!drag.previewed){
  unmarkDrop();drag.target=target;drag.previewed=true;
  const hint=target?inspectDrop(target,drag.id):null;
  drag.ghost.dataset.kind=hint?.kind||'idle';
  drag.badge.textContent=hint?.label||'拖动中';
  drag.detail.textContent=hint?.detail||byId(admin.guests,drag.id).name;
  if(target){
   target.classList.add('drop-target');
   target.dataset.dropKind=hint.kind;
   target.dataset.dropBadge=hint.label;
  }
 }
 const ghost=drag.ghost,offset=drag.touch?28:13;
 const left=Math.max(4,Math.min(x+(drag.touch?-ghost.offsetWidth/2:12),innerWidth-ghost.offsetWidth-4));
 const top=y>ghost.offsetHeight+offset+4?y-ghost.offsetHeight-offset:y+offset;
 ghost.style.transform='translate('+left+'px,'+top+'px)';
}
function followDrag(){
 if(!drag?.active)return;
 const y=drag.cy;
 const list=document.elementFromPoint(drag.cx,y)?.closest('.extra-seats');
 const scroller=dialog.open?dialog:window;
 const bounds=dialog.open?dialog.getBoundingClientRect():{top:Math.max(mast.getBoundingClientRect().bottom,adminHead.getBoundingClientRect().bottom),bottom:innerHeight};
 function speed(b,edge){
  if(y<b.top+edge)return -Math.min(15,Math.ceil((b.top+edge-y)/4));
  if(y>b.bottom-edge)return Math.min(15,Math.ceil((y-b.bottom+edge)/4));
  return 0;
 }
 const inner=list?speed(list.getBoundingClientRect(),28):0;
 if(inner&&((inner<0&&list.scrollTop>0)||(inner>0&&list.scrollTop+list.clientHeight<list.scrollHeight-1))){
  list.scrollBy(0,inner);previewDrop(drag.cx,y);
 }else{
  const outer=speed(bounds,56);
  if(outer){scroller.scrollBy({top:outer,behavior:'instant'});previewDrop(drag.cx,y)}
 }
 drag.frame=requestAnimationFrame(followDrag);
}
function clearDrag(){
 if(!drag)return;
 cancelAnimationFrame(drag.frame||0);unmarkDrop();
 if(drag.source.hasPointerCapture?.(drag.pid))drag.source.releasePointerCapture(drag.pid);
 drag.ghost?.remove();document.body.classList.remove('dragging');drag=null;
}
document.addEventListener('pointerdown',e=>{
 if(!admin||busy||e.button!==0||drag)return;
 const handle=e.target.closest('[data-drag]'),person=e.pointerType==='mouse'?e.target.closest('[data-person]'):null;
 const id=handle?.dataset.drag||person?.dataset.person;if(!id)return;
 drag={id,pid:e.pointerId,source:handle||person,x:e.clientX,y:e.clientY,touch:e.pointerType!=='mouse',active:false,target:null};
});
document.addEventListener('pointermove',e=>{
 if(!drag||e.pointerId!==drag.pid)return;
 if(!drag.active&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)return;
 if(!drag.active){
  drag.active=true;document.body.classList.add('dragging');
  if(e.isTrusted)drag.source.setPointerCapture?.(e.pointerId);
  const ghost=document.createElement('div');ghost.className='drag-ghost';ghost.setAttribute('role','status');
  drag.badge=document.createElement('b');drag.detail=document.createElement('span');ghost.append(drag.badge,drag.detail);
  (dialog.open?dialog:document.body).appendChild(ghost);
  if(typeof ghost.showPopover==='function'){ghost.setAttribute('popover','manual');ghost.showPopover()}
  drag.ghost=ghost;
 }
 if(e.cancelable)e.preventDefault();
 drag.cx=e.clientX;drag.cy=e.clientY;previewDrop(drag.cx,drag.cy);
 if(!drag.frame)drag.frame=requestAnimationFrame(followDrag);
},{passive:false});
document.addEventListener('pointerup',e=>{
 if(!drag||e.pointerId!==drag.pid)return;
 const {id,active}=drag,element=active&&dropElement(e.clientX,e.clientY);
 const hit=element?inspectDrop(element,id):null;
 clearDrag();if(!active)return;
 suppressUntil=Date.now()+350;
 if(!hit||hit.kind==='self')return;
 const returnTo=dialog.open?sourceTable:null;
 commit(s=>place(s,[id],hit.table,hit.seat,{replaceOccupied:true}),hit.success,()=>{
  moveId='';renderAdminMap();if(returnTo)openTable(returnTo,true);
 });
});
document.addEventListener('pointercancel',e=>{if(e.pointerId===drag?.pid)clearDrag()});
document.addEventListener('lostpointercapture',e=>{if(e.pointerId===drag?.pid&&e.target===drag.source)clearDrag()});
window.addEventListener('blur',clearDrag);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-syncTime>3500)refresh()});window.addEventListener('online',()=>refresh());
let edgeFrame=0,edgePanel=null,edgeX=0,edgeY=0;
document.addEventListener('pointermove',e=>{
 if(e.pointerType==='touch'||!matchMedia('(hover:hover)').matches)return;
 const panel=e.target.closest('.sheen');
 if(edgePanel!==panel){edgePanel?.classList.remove('edge-lit');edgePanel=panel}
 if(!panel)return;
 edgeX=e.clientX;edgeY=e.clientY;
 if(edgeFrame)return;
 edgeFrame=requestAnimationFrame(()=>{edgeFrame=0;if(!edgePanel)return;const r=edgePanel.getBoundingClientRect();edgePanel.style.setProperty('--px',(edgeX-r.left)+'px');edgePanel.style.setProperty('--py',(edgeY-r.top)+'px');edgePanel.classList.add('edge-lit')});
},{passive:true});
document.addEventListener('pointerout',e=>{if(!e.relatedTarget){edgePanel?.classList.remove('edge-lit');edgePanel=null}});
refresh();setInterval(()=>{if(!document.hidden)refresh()},6000);
