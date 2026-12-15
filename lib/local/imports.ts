/** Strict, bounded local import. No formulas, external fetches or server upload. */
import { unzipSync } from 'fflate';
import { bytesToBase64, base64ToBytes, sha256Hex } from '../crypto.ts';
import { recordSchema, type PublicRecord } from '../security/workspace.ts';
import { mappingSchema, type ImportMapping, type ImportBatch, type ImportRow } from './import-schema.ts';
import { readAttachment, type Attachment } from './vault.ts';

export interface ImportSheet {name:string; rows:string[][]; numericCells:Set<string>; date1904:boolean}
export interface ImportSource {file:Attachment; sheets:ImportSheet[]}
function fail(message:string):never{throw new Error(message);}
const LIMIT_ROWS=5001, LIMIT_COLS=128, LIMIT_CELLS=100000;
function checkedRows(rows:string[][]):string[][] {
  if(rows.length<2 || rows.length>LIMIT_ROWS)fail('머리글과 거래 행이 필요합니다. 한 파일은 5,000건까지 가져올 수 있습니다.');
  if(rows.reduce((n,r)=>n+r.length,0)>LIMIT_CELLS)fail('셀 수가 너무 많습니다. 파일을 나누어 주세요.');
  if(rows.some(row=>row.length>LIMIT_COLS || row.some(cell=>cell.length>10000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(cell))))fail('열 수·셀 길이 또는 문자 형식이 지원 범위를 벗어났습니다.');
  const headers=rows[0];
  if(!headers.length || headers.some(h=>!h.trim()) || new Set(headers.map(h=>h.trim())).size!==headers.length)fail('첫 행의 항목 이름은 비어 있거나 중복될 수 없습니다.');
  if(rows.some(row=>row.length>headers.length))fail('머리글보다 데이터 열이 많습니다. 원본 파일을 확인해 주세요.');
  return rows.map(row=>headers.map((_,i)=>row[i]??''));
}
export function parseCSV(bytes:Uint8Array):ImportSheet {
  if(bytes.length>10*1024*1024)fail('파일은 10MB까지 가져올 수 있습니다.');
  let value:string;try{value=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{ return fail('CSV를 UTF-8 형식으로 저장해 주세요.'); }
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false,closed=false;
  function pushCell(){row.push(cell);cell='';closed=false;if(row.length>LIMIT_COLS)fail('열은 128개까지 지원합니다.');}
  function pushRow(){pushCell();rows.push(row);row=[];if(rows.length>LIMIT_ROWS)fail('5,000건을 초과했습니다.');}
  for(let i=0;i<value.length;i++){
    const c=value[i];
    if(quoted){if(c==='"'){if(value[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;}
    else if(c==='"'){if(cell||closed)fail('CSV 따옴표 형식이 올바르지 않습니다.');quoted=true;}
    else if(c===',')pushCell();
    else if(c==='\n'||c==='\r'){if(c==='\r'&&value[i+1]==='\n')i++;pushRow();}
    else {if(closed)fail('CSV 따옴표 뒤에 잘못된 문자가 있습니다.');cell+=c;}
    if(cell.length>10000)fail('셀 내용이 너무 깁니다.');
  }
  if(quoted)fail('닫히지 않은 CSV 따옴표가 있습니다.');
  if(cell||row.length||closed)pushRow();
  return {name:'CSV',rows:checkedRows(rows),numericCells:new Set(),date1904:false};
}

function elements(root:Document|Element,tag:string):Element[]{return Array.from(root.getElementsByTagNameNS('*',tag));}
function richText(container:Element|undefined):string {
  if(!container)return '';
  // Phonetic annotations (rPh) are metadata, not the cell's actual value.
  return Array.from(container.childNodes).filter((n):n is Element=>n.nodeType===1).map(n=>n.localName==='t'?n.textContent??'':n.localName==='r'?elements(n,'t').map(t=>t.textContent??'').join(''):'').join('');
}
function xml(bytes:Uint8Array|undefined):Document {
  if(!bytes)fail('필요한 엑셀 구성 파일이 없습니다.');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  if(/<!DOCTYPE|<!ENTITY/i.test(text))fail('외부 정의가 있는 엑셀 파일은 지원하지 않습니다.');
  const doc=new DOMParser().parseFromString(text,'application/xml');
  if(elements(doc,'parsererror').length || !doc.documentElement)fail('손상된 엑셀 파일입니다.');
  return doc;
}
export function parseXLSX(bytes:Uint8Array):ImportSheet[] {
  if(bytes.length>10*1024*1024)fail('파일은 10MB까지 가져올 수 있습니다.');
  let expanded=0;const names=new Set<string>();
  const files=unzipSync(bytes,{filter:entry=>{
    expanded+=entry.originalSize;
    if(names.has(entry.name) || names.size>=2048 || expanded>16*1024*1024 || entry.name.includes('..') || entry.name.includes('\\') || entry.name.startsWith('/'))fail('엑셀 압축 구조가 안전한 처리 한도를 벗어났습니다.');
    names.add(entry.name);
    if(/vbaProject|externalLinks|embeddings|activeX/i.test(entry.name))fail('매크로·외부 연결·포함 개체가 있는 파일은 가져올 수 없습니다. 값만 복사한 파일을 사용해 주세요.');
    return entry.name.endsWith('.xml') || entry.name.endsWith('.rels');
  }});
  // Reject external relationships anywhere, including hidden sheets and links.
  for(const [name,bytes] of Object.entries(files)){
    if(name.endsWith('.rels') && elements(xml(bytes),'Relationship').some(r=>r.getAttribute('TargetMode')==='External'))fail('외부 연결이 있는 파일입니다. 연결을 제거한 사본을 사용해 주세요.');
    if(/^xl\/worksheets\//.test(name) && elements(xml(bytes),'f').length)fail('수식이 있는 파일입니다. 값을 복사해 새 파일로 저장한 뒤 가져와 주세요.');
  }
  const workbook=xml(files['xl/workbook.xml']);
  const relationships=elements(xml(files['xl/_rels/workbook.xml.rels']),'Relationship');
  const date1904=oneOf(elements(workbook,'workbookPr')[0]?.getAttribute('date1904')??'','1','true');
  const strings=files['xl/sharedStrings.xml']?elements(xml(files['xl/sharedStrings.xml']),'si').map(richText):[];
  if(strings.length>LIMIT_CELLS || strings.some(s=>s.length>10000))fail('엑셀 문자열 수나 길이가 너무 큽니다.');
  const sheets=elements(workbook,'sheet');if(!sheets.length||sheets.length>10)fail('엑셀 시트는 1~10개까지 지원합니다.');
  return sheets.map(sheet=>{
    if(oneOf(sheet.getAttribute('state')??'','hidden','veryHidden'))fail('숨긴 시트가 있습니다. 제출할 시트만 새 파일로 저장해 주세요.');
    const relation=relationships.find(r=>r.getAttribute('Id')===sheet.getAttribute('r:id'));
    const target=relation?.getAttribute('Target')??'';
    const path=target.startsWith('/xl/')?target.slice(1):`xl/${target}`;
    if(!/^xl\/worksheets\/[^/]+\.xml$/.test(path))fail('지원하지 않는 엑셀 시트 경로입니다.');
    const doc=xml(files[path]);
    if(elements(doc,'mergeCell').length)fail('병합 셀이 있습니다. 첫 행은 머리글, 거래 한 건은 한 행으로 정리해 주세요.');
    const rows:string[][]=[];const numericCells=new Set<string>();const seen=new Set<string>();let cellCount=0;
    for(const c of elements(doc,'c')){
      if(++cellCount>LIMIT_CELLS)fail('셀 수가 너무 많습니다.');
      const ref=c.getAttribute('r')??'';const match=/^([A-Z]{1,3})([1-9]\d*)$/.exec(ref);if(!match||seen.has(ref))fail('셀 위치가 올바르지 않습니다.');seen.add(ref);
      const col=Array.from(match[1]).reduce((n,v)=>n*26+v.charCodeAt(0)-64,0)-1;const row=Number(match[2])-1;
      if(col>=LIMIT_COLS || row>=LIMIT_ROWS)fail('엑셀은 머리글을 포함해 5,001행·128열까지 지원합니다.');
      const type=c.getAttribute('t')??'n';const raw=elements(c,'v')[0]?.textContent??'';
      let value='';
      if(type==='s'){if(!/^\d+$/.test(raw)||strings[Number(raw)]===undefined)fail('손상된 문자열 참조입니다.');value=strings[Number(raw)];}
      else if(type==='inlineStr')value=richText(elements(c,'is')[0]);
      else if(oneOf(type,'n','str','d')){value=raw;if(type==='n'&&raw)numericCells.add(`${row}:${col}`);}
      else fail('오류·논리값 셀이 있습니다. 거래 데이터는 문자 또는 숫자로 저장해 주세요.');
      rows[row]??=[];rows[row][col]=value;
    }
    const dense=Array.from({length:rows.length},(_,i)=>Array.from({length:rows[i]?.length??0},(_,j)=>rows[i]?.[j]??''));
    return {name:sheet.getAttribute('name')??'Sheet',rows:checkedRows(dense),numericCells,date1904};
  });
}
function oneOf(value:string,...choices:string[]){return choices.includes(value);}
export async function readImport(file:File):Promise<ImportSource>{
  if(!/\.(csv|xlsx)$/i.test(file.name))fail('UTF-8 CSV 또는 XLSX를 선택해 주세요.');
  const original=await readAttachment(file);
  const bytes=base64ToBytes(original.bytes);
  return {file:original,sheets:/\.csv$/i.test(file.name)?[parseCSV(bytes)]:parseXLSX(bytes)};
}
export function suggestMapping(headers:string[]):ImportMapping {
  const find=(patterns:string[])=>headers.findIndex(h=>patterns.includes(h.trim()));
  return {version:1,invoice:find(['거래번호','청구번호','전표번호']),buyer:find(['사업자등록번호','사업자번호']),date:find(['거래일','납품일']),due:find(['지급예정일','만기일']),amount:find(['합계금액','금액','총액']),vat:-1,amountMode:'total',dateMode:'iso'};
}
export async function correctImportedRow(companyId:string,batch:ImportBatch,previous:ImportRow,input:{kind:'correction'|'cancellation';amount:string;date:string;due:string;reason:string}):Promise<ImportRow>{
  if(previous.status!=='registered'||!previous.record||previous.record.reasonCode==='cancellation')fail('등록된 최신 거래만 정정할 수 있습니다.');
  if(!input.reason.trim()||input.reason.length>1000)fail('정정 사유를 1~1,000자로 입력해 주세요. 사유는 기기에만 보관됩니다.');
  const id=crypto.randomUUID();const nonce=bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
  const minimal={id,buyerNumber:previous.record.buyerNumber,amount:input.kind==='cancellation'?'0.0000':exactMoney(input.amount.trim()),
    deliveredOn:input.date,dueOn:input.due,previousId:previous.id,reasonCode:input.kind,evidenceHashes:[batch.sourceHash]};
  const checked=recordSchema.safeParse({...minimal,documentHash:await sha256Hex(new TextEncoder().encode(JSON.stringify({version:1,companyId,nonce,sourceHash:batch.sourceHash,previousHash:previous.record.documentHash,reason:input.reason,minimal})))});
  if(!checked.success)fail('정정할 금액과 날짜를 확인해 주세요. 만기일은 거래일 이후여야 합니다.');
  const record=checked.data;
  return {id,rowNumber:previous.rowNumber,key:previous.key,cells:previous.cells,nonce,record,issues:[],amendment:{reason:input.reason},status:'pending',lastError:''};
}
function exactMoney(value:string):string {
  if(!/^(?:(?:0|[1-9]\d{0,19})|[1-9]\d{0,2}(?:,\d{3}){1,6})(?:\.\d{1,4})?$/.test(value))return fail('금액은 음수가 아닌 숫자와 소수 4자리까지 입력해 주세요.');
  const [whole,frac='']=value.replaceAll(',','').split('.');if(whole.length>20)fail('금액이 너무 큽니다.');
  return `${whole}.${frac.padEnd(4,'0')}`;
}
function dateValue(value:string,mode:ImportMapping['dateMode'],date1904:boolean):string {
  if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
  if(mode==='excel'&&/^\d{1,6}$/.test(value)){
    const serial=Number(value);if(serial<1 || serial>2957000 || (!date1904&&serial===60))fail('엑셀 날짜 번호가 올바르지 않습니다.');
    const base=Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:31);
    return new Date(base+(serial-(!date1904&&serial>60?1:0))*86400000).toISOString().slice(0,10);
  }
  return fail('날짜는 YYYY-MM-DD로 입력하거나 엑셀 날짜 번호 방식을 선택해 주세요.');
}
export async function prepareImport(source:ImportSource,sheetIndex:number,input:ImportMapping,companyId:string,previous:ImportBatch[],existing:PublicRecord[]=[],options:{allowSameSignature?:boolean}={}):Promise<ImportBatch>{
  const parsedMapping=mappingSchema.safeParse(input);if(!parsedMapping.success)fail('필수 항목마다 원본 파일의 열을 선택해 주세요.');
  const mapping=parsedMapping.data;const sheet=source.sheets[sheetIndex];if(!sheet)fail('시트를 선택해 주세요.');
  const indexes=[mapping.invoice,mapping.buyer,mapping.date,mapping.due,mapping.amount,...(mapping.amountMode==='supply_vat'?[mapping.vat]:[])];
  if(indexes.some(i=>i<0||i>=sheet.rows[0].length)||new Set(indexes).size!==indexes.length)fail('필수 항목마다 서로 다른 열을 연결해 주세요.');
  const oldRows=previous.flatMap(b=>b.rows).filter(r=>r.record&&r.status!=='blocked');const oldKeys=new Set(oldRows.map(r=>r.key));
  const signature=(r:PublicRecord)=>`${r.buyerNumber}:${r.deliveredOn}:${r.dueOn}:${exactMoney(r.amount)}`;
  const oldSignatures=new Set([...existing,...oldRows.map(r=>r.record!)].map(signature));
  const keys=sheet.rows.slice(1).map(c=>`${c[mapping.buyer].replaceAll('-','').trim()}:${c[mapping.invoice].trim()}`);
  const counts=new Map<string,number>();for(const key of keys)counts.set(key,(counts.get(key)??0)+1);
  const sameFile=previous.some(b=>b.sourceHash===source.file.hash && b.sheet===sheet.name);
  const rows:ImportRow[]=[];
  for(const [index,cells] of sheet.rows.slice(1).entries()){
    const id=crypto.randomUUID();const nonce=bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));const issues:string[]=[];let record:PublicRecord|null=null;
    const key=keys[index];
    if(sameFile)issues.push('이 시트는 이미 가져왔습니다. 기존 대기 건에서 재시도해 주세요.');
    if((counts.get(key)??0)>1 || oldKeys.has(key))issues.push('중복 거래번호입니다. 품목별 반복 합계인지 확인하고 한 거래당 한 행으로 정리해 주세요.');
    try{
      if(cells.some(c=>/^\s*[=+@]/.test(c)))fail('수식으로 해석될 수 있는 값이 있습니다.');
      if(!cells[mapping.invoice].trim()||cells[mapping.invoice].length>1000)fail('거래번호가 비어 있거나 너무 깁니다.');
      if(sheet.numericCells.has(`${index+1}:${mapping.invoice}`))fail('거래번호를 문자 형식으로 저장해 주세요. 앞자리 0을 임의로 복원하지 않습니다.');
      let amount=exactMoney(cells[mapping.amount].trim());
      if(mapping.amountMode==='supply_vat'){
        const vat=exactMoney(cells[mapping.vat].trim());const sum=BigInt(amount.replace('.',''))+BigInt(vat.replace('.',''));
        amount=`${sum/10000n}.${String(sum%10000n).padStart(4,'0')}`;
      }
      const dto={id,buyerNumber:cells[mapping.buyer].replaceAll('-','').trim(),amount,
        deliveredOn:dateValue(cells[mapping.date].trim(),mapping.dateMode,sheet.date1904),dueOn:dateValue(cells[mapping.due].trim(),mapping.dateMode,sheet.date1904),
        previousId:null,reasonCode:'initial' as const,documentHash:await sha256Hex(new TextEncoder().encode(JSON.stringify({version:1,companyId,id,nonce,sourceHash:source.file.hash,sheet:sheet.name,row:index+2,mapping,cells}))),evidenceHashes:[source.file.hash]};
      const result=recordSchema.safeParse(dto);if(!result.success)fail('사업자번호·금액·거래일·만기일을 확인해 주세요. 만기일은 거래일 이후여야 합니다.');
      if(!options.allowSameSignature&&oldSignatures.has(signature(dto)))issues.push('동일 거래처·날짜·금액의 기존 거래가 있습니다. 중복 여부를 확인해 주세요.');
      record=result.data;
    }catch(error){issues.push(error instanceof Error?error.message:'행을 확인해 주세요.');}
    rows.push({id,rowNumber:index+2,key,cells,nonce,issues,record,status:issues.length?'blocked':'pending',lastError:''});
  }
  return {id:crypto.randomUUID(),sourceHash:source.file.hash,sheet:sheet.name,headers:sheet.rows[0],mapping,createdAt:new Date().toISOString(),rows};
}
