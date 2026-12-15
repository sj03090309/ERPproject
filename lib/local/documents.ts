/** Local, bounded format checks only. Never render, convert or transmit a file. */
import { unzipSync } from 'fflate';

export const DOCUMENT_ACCEPT = '.pdf,.csv,.xls,.xlsx,.hwp,.hwpx,.doc,.docx,.png,.jpg,.jpeg,.xml';
export const DOCUMENT_HELP = 'PDF · CSV · 엑셀(XLS/XLSX) · 한글(HWP/HWPX) · 워드(DOC/DOCX) · PNG/JPG · XML / 파일당 10MB, 한 번에 20개·합계 40MB';
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_BATCH_FILES = 20;
const compoundSignature = [0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1];
const mime: Record<string,string> = {
  csv:'text/csv',pdf:'application/pdf',xls:'application/vnd.ms-excel',
  xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  hwp:'application/x-hwp',hwpx:'application/hwp+zip',doc:'application/msword',
  docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',xml:'application/xml',
};
const starts = (bytes:Uint8Array, signature:number[]) => signature.every((value,i)=>bytes[i]===value);

export function checkDocumentName(name:string):string {
  // Keep the exact original filename; reject ambiguous/control/path names.
  if(name.length>255 || /[\p{Cc}\p{Cf}\\/:]/u.test(name) || name.trim()!==name) {
    throw new Error('파일 이름에 쓸 수 없는 글자가 있어요. 이름을 바꾼 뒤 올려 주세요.');
  }
  const extension=name.split('.').at(-1)?.toLowerCase()??'';
  if(!Object.hasOwn(mime,extension))throw new Error('지원하지 않는 파일입니다. PDF·엑셀·한글·워드·PNG/JPG 파일을 선택해 주세요.');
  return extension;
}

/** Package directory only: filter=false means no document member is inflated.
 * Names/signatures are a basic mismatch check, not malware or validity proof. */
function packageNames(bytes:Uint8Array):Set<string> {
  const names=new Set<string>();
  let expandedBytes=0;
  unzipSync(bytes,{filter:entry=>{
    expandedBytes+=entry.originalSize;
    if(names.size>=2048 || expandedBytes>128*1024*1024 || !Number.isFinite(expandedBytes)
      || entry.name.length>1024 || names.has(entry.name)
      || entry.name.startsWith('/') || entry.name.split(/[\\/]/).includes('..')) {
      throw new Error('package_limit');
    }
    names.add(entry.name);
    return false;
  }});
  return names;
}

export function inspectDocument(name:string,bytes:Uint8Array):{type:string;format:string} {
  const extension=checkDocumentName(name);
  if(!bytes.length)throw new Error('빈 파일은 올릴 수 없어요.');
  if(bytes.length>MAX_FILE_BYTES)throw new Error('파일은 10MB까지 올릴 수 있어요.');
  let matches=false;
  try {
    if(extension==='csv')matches=!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    // 전자세금계산서 원본. UTF-8·EUC-KR 모두 태그는 ASCII 라 첫 글자와 외부 정의 유무만 본다.
    else if(extension==='xml') {
      const ascii=new TextDecoder('windows-1252').decode(bytes).replace(/^\u00ef\u00bb\u00bf/,'');
      matches=ascii.trimStart().startsWith('<') && !/<!DOCTYPE|<!ENTITY/i.test(ascii);
    }
    else if(extension==='pdf')matches=/^%PDF-(1\.[0-7]|2\.0)/.test(new TextDecoder().decode(bytes.subarray(0,8)));
    else if(['xls','hwp','doc'].includes(extension)) {
      // HWP 5 / binary Office share CFB. Do not claim to validate their content.
      const header=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      matches=bytes.length>=512 && starts(bytes,compoundSignature)
        && header.getUint16(28,true)===0xfffe
        && ((header.getUint16(26,true)===3&&header.getUint16(30,true)===9)
          || (header.getUint16(26,true)===4&&header.getUint16(30,true)===12));
    } else if(extension==='png')matches=starts(bytes,[137,80,78,71,13,10,26,10]);
    else if(extension==='jpg'||extension==='jpeg')matches=starts(bytes,[255,216,255]);
    else if(starts(bytes,[80,75,3,4])) {
      const names=packageNames(bytes);
      matches=extension==='hwpx'
        ? names.has('mimetype')&&names.has('Contents/content.hpf')&&names.has('Contents/header.xml')
        : names.has('[Content_Types].xml')&&names.has('_rels/.rels')
          && names.has(extension==='xlsx'?'xl/workbook.xml':'word/document.xml');
    }
  } catch { matches=false; }
  if(!matches)throw new Error('이 파일은 올릴 수 없어요. PDF·엑셀·한글·워드·사진 파일인지 확인해 주세요.');
  return {type:mime[extension],format:extension.toUpperCase()};
}

export function formatFileSize(bytes:number):string {
  return bytes>=1024*1024?`${(bytes/1024/1024).toFixed(1)} MB`:bytes>=1024?`${(bytes/1024).toFixed(1)} KB`:`${bytes} B`;
}
