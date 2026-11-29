const clean=v=>String(v??'').replace(/^\uFEFF/,'').trim();
const aliases={name:['姓名','嘉宾姓名','名字','name'],org:['公司','单位','机构','公司名称','单位名称','机构名称','所在单位','org','company'],title:['职务','职位','头衔','岗位','title','position']};

export function delimited(text){
  text=String(text).replace(/^\uFEFF/,'');
  const first=text.split(/\r?\n/,1)[0];
  const sep=first.includes('\t')?'\t':first.includes(',')?',':first.includes('，')?'，':',';
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){field+='"';i++}
      else if(quoted||!field)quoted=!quoted;
      else field+=c;
    }else if(!quoted&&c===sep){row.push(field);field=''}
    else if(!quoted&&(c==='\n'||c==='\r')){row.push(field);rows.push(row);row=[];field='';if(c==='\r'&&text[i+1]==='\n')i++}
    else field+=c;
  }
  if(quoted)throw Error('引号尚未闭合，请检查名单格式');
  row.push(field);rows.push(row);return rows;
}
export function guestRows(matrix){
  const rows=matrix.map(r=>Array.from(r,clean)).filter(r=>r.some(Boolean));
  if(!rows.length)throw Error('请粘贴名单或选择文件');
  const first=rows[0].map(x=>x.toLowerCase());
  const columns=Object.fromEntries(Object.entries(aliases).map(([k,names])=>[k,first.findIndex(x=>names.includes(x))]));
  const headed=columns.name>=0;
  const indices=headed?columns:{name:0,org:1,title:2};
  const seen=new Set(),result=[];
  for(const [idx,row] of rows.slice(headed?1:0).entries()){
    const get=k=>clean(row[indices[k]]), name=get('name'),org=get('org'),title=get('title');
    if(!name||name.length>80||org.length>180||title.length>120)throw Error('第 '+(idx+(headed?2:1))+' 行的姓名、公司或职务无效');
    const key=JSON.stringify([name,org,title]);if(!seen.has(key)){seen.add(key);result.push({name,org,title})}
  }
  if(!result.length)throw Error('名单中没有可导入的嘉宾');
  if(result.length>1500)throw Error('单次最多导入 1500 位嘉宾');
  return result;
}
export function mergeImport(s,rows,newId=()=>crypto.randomUUID()){
  const ids=new Set();let added=0;
  for(const row of rows){
    const same=s.guests.filter(g=>g.name===row.name);
    const matches=same.filter(g=>(!row.org||row.org===g.org)&&(!row.title||row.title===g.title));
    if(matches.length>1)throw Error('“'+row.name+'”有多位同名嘉宾，请补全公司和职务后再导入');
    if(matches.length){ids.add(matches[0].id);continue}
    if(same.some(g=>!g.org||!row.org||g.org===row.org)){
      throw Error('“'+row.name+'”与现有资料部分重合，请先核对并补全名单');
    }
    const id=newId();s.guests.push({id,...row});ids.add(id);added++;
  }
  return {ids:[...ids],added};
}
function loadZip(){
  if(window.JSZip)return Promise.resolve(window.JSZip);
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src=new URL('assets/jszip.min.js',import.meta.url).href;
    script.onload=()=>resolve(window.JSZip);script.onerror=()=>reject(Error('表格解析组件未能载入，请重试或粘贴名单'));document.head.append(script);
  });
}
async function xlsx(file){
  const Zip=await loadZip(),zip=await Zip.loadAsync(file);
  async function xml(path,optional=false){
    const entry=zip.file(path);if(!entry&&optional)return null;
    if(!entry)throw Error('工作簿结构不完整，请另存为 XLSX 或直接粘贴');
    if(entry._data?.uncompressedSize>12*1024*1024)throw Error('工作表太大，请只保留本次名单');
    const doc=new DOMParser().parseFromString(await entry.async('string'),'application/xml');
    if(doc.getElementsByTagName('parsererror').length)throw Error('工作表无法读取');
    return doc;
  }
  const nodes=(el,tag)=>Array.from(el.getElementsByTagNameNS('*',tag));
  const book=await xml('xl/workbook.xml'),rels=await xml('xl/_rels/workbook.xml.rels');
  const sheet=nodes(book,'sheet').find(e=>!['hidden','veryHidden'].includes(e.getAttribute('state')));
  if(!sheet)throw Error('没有可读取的工作表');
  const rel=nodes(rels,'Relationship').find(e=>e.getAttribute('Id')===(sheet.getAttribute('r:id')||sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')));
  if(!rel)throw Error('找不到工作表');
  const path=new URL(rel.getAttribute('Target'),'https://sheet.invalid/xl/workbook.xml').pathname.slice(1);
  const sheetDoc=await xml(path),strings=await xml('xl/sharedStrings.xml',true);
  const shared=strings?nodes(strings,'si').map(si=>nodes(si,'t').map(t=>t.textContent).join('')):[];
  return nodes(sheetDoc,'row').map(row=>{
    const result=[];
    for(const c of nodes(row,'c')){
      const letters=(c.getAttribute('r')||'').match(/^[A-Z]+/i)?.[0]||'';
      const index=letters?Array.from(letters.toUpperCase()).reduce((n,k)=>n*26+k.charCodeAt(0)-64,0)-1:result.length;
      if(index>255)continue;
      const raw=nodes(c,'v')[0]?.textContent??'',type=c.getAttribute('t');
      result[index]=type==='s'?(shared[Number(raw)]??''):type==='inlineStr'?nodes(c,'t').map(t=>t.textContent).join(''):raw;
    }return result;
  });
}
export async function readGuestFile(file){
  if(file.size>5*1024*1024)throw Error('文件超过 5 MB，请仅保留嘉宾名单');
  if(/\.xlsx$/i.test(file.name))return guestRows(await xlsx(file));
  if(!/\.(csv|tsv|txt)$/i.test(file.name))throw Error('支持 XLSX、CSV、TSV 或 TXT 文件');
  const bytes=await file.arrayBuffer(),utf=new TextDecoder('utf-8').decode(bytes);
  const text=utf.includes('\uFFFD')?new TextDecoder('gb18030').decode(bytes):utf;
  return guestRows(delimited(text));
}
