import { zipSync, strToU8 } from 'fflate';

// Minimal format fixtures; no macros or executable document content.
export const pdfBytes=Buffer.from('%PDF-1.7\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\nPRIVATE-PDF-CONTENT');
export function officeBytes(kind='xlsx',extra={}){
  return zipSync({'[Content_Types].xml':strToU8('<Types/>'),'_rels/.rels':strToU8('<Relationships/>'),
    [kind==='xlsx'?'xl/workbook.xml':'word/document.xml']:strToU8('<document>PRIVATE-OFFICE-CONTENT</document>'),...extra});
}
export const hwpxBytes=zipSync({mimetype:strToU8('application/hwp+zip'),'Contents/content.hpf':strToU8('<package/>'),
  'Contents/header.xml':strToU8('<head/>'),'Contents/section0.xml':strToU8('<section>PRIVATE-HWPX-CONTENT</section>')});
export function compoundBytes(){
  const data=Buffer.alloc(512);data.set([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]);
  data.writeUInt16LE(3,26);data.writeUInt16LE(0xfffe,28);data.writeUInt16LE(9,30);
  return data;
}
