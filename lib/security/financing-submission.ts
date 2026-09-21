import { strToU8, zipSync } from 'fflate';
import { sha256Hex } from '../crypto.ts';
import { financingPackage, type SubmissionPacket } from './finance.ts';

const encoder=new TextEncoder();

function escapeXml(value:string):string {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
}

function formatAmount(value:string):string {
  const [whole,fraction='']=value.split('.');
  const displayed=BigInt(whole).toLocaleString('ko-KR');
  return fraction.replace(/0+$/,'')?`${displayed}.${fraction.replace(/0+$/,'')} KRW`:`${displayed} KRW`;
}

function paragraph(text:string,options:{bold?:boolean;color?:string;size?:number;style?:string;after?:number}={}):string {
  const style=options.style?`<w:pStyle w:val="${options.style}"/>`:'';
  const after=options.after??100;
  const properties=`<w:pPr>${style}<w:spacing w:after="${after}"/></w:pPr>`;
  const runProperties=`<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Nanum Gothic" w:cs="Arial"/>${options.bold?'<w:b/>':''}${options.color?`<w:color w:val="${options.color}"/>`:''}${options.size?`<w:sz w:val="${options.size}"/><w:szCs w:val="${options.size}"/>`:''}<w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr>`;
  return `<w:p>${properties}<w:r>${runProperties}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function tableCell(text:string,width:number,header=false):string {
  const shade=header?'<w:shd w:fill="18324A"/>':'';
  const color=header?'FFFFFF':'243444';
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shade}<w:tcMar><w:top w:w="55" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="55" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>${paragraph(text,{bold:header,color,size:header?16:18,after:0})}</w:tc>`;
}

function tableRow(values:string[],widths:number[],header=false,index=0):string {
  const rowShade=!header&&index%2===1?'<w:shd w:fill="F2F6F8"/>':'';
  const headerProperty=header?'<w:tblHeader/>':'';
  const cells=values.map((value,column)=>tableCell(value,widths[column],header)).join('');
  return `<w:tr><w:trPr>${headerProperty}<w:cantSplit/>${rowShade}</w:trPr>${cells}</w:tr>`;
}

function summaryTable(rows:Array<[string,string]>):string {
  const body=rows.map(([label,value],index)=>tableRow([label,value],[2600,12500],false,index)).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="15100" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CDD7DF"/><w:left w:val="single" w:sz="4" w:color="CDD7DF"/><w:bottom w:val="single" w:sz="4" w:color="CDD7DF"/><w:right w:val="single" w:sz="4" w:color="CDD7DF"/><w:insideH w:val="single" w:sz="4" w:color="CDD7DF"/><w:insideV w:val="single" w:sz="4" w:color="CDD7DF"/></w:tblBorders></w:tblPr>${body}</w:tbl>${paragraph('',{after:80})}`;
}

function createDocumentXml(payload:ReturnType<typeof financingPackage>,packageId:string):string {
  const summary=payload.summary;
  const widths=[550,2100,2100,1700,1250,1250,1900,2050];
  const headers=['번호 / No.','공급기업 / Supplier','구매기업 / Buyer','금액 / Amount','납품일 / Delivery','만기일 / Due','확인일 / Confirmed','증빙 / Hashes'];
  const rows=payload.transactions.map((packet,index)=>tableRow([
    String(index+1),
    packet.event.supplier_number,
    packet.event.buyer_number,
    formatAmount(packet.event.amount),
    packet.event.delivered_on,
    packet.event.due_on,
    packet.confirmation.decided_at.slice(0,10),
    `${packet.event.evidence_hashes.length} · ${packet.event.event_hash.slice(0,8)}…`,
  ],widths,false,index)).join('');
  const transactionTable=`<w:tbl><w:tblPr><w:tblW w:w="12900" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="B9C6CF"/><w:left w:val="single" w:sz="4" w:color="B9C6CF"/><w:bottom w:val="single" w:sz="4" w:color="B9C6CF"/><w:right w:val="single" w:sz="4" w:color="B9C6CF"/><w:insideH w:val="single" w:sz="4" w:color="D8E0E6"/><w:insideV w:val="single" w:sz="4" w:color="D8E0E6"/></w:tblBorders></w:tblPr>${tableRow(headers,widths,true)}${rows}</w:tbl>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
${paragraph('매출채권 검토 자료 / RECEIVABLES REVIEW',{style:'Title',after:80})}
${paragraph(`자료 묶음 / Package ${packageId}`,{bold:true,color:'527083',size:19,after:220})}
${paragraph('거래 당사자의 확인과 증빙 해시를 은행 내부 검토에 쓸 수 있도록 정리한 자료입니다. 이 파일은 기업이 직접 제출하며 플랫폼은 은행에 자동 전송하지 않습니다. 은행은 잔액·지급·양도 제한을 별도로 확인해야 합니다. / Prepared for direct submission by the company. No automatic bank transmission. The reviewing institution must separately verify balance, payment and assignment restrictions.',{color:'3A4D5C',size:19,after:220})}
${paragraph('자료 개요 / PACKAGE SUMMARY',{style:'Heading1',after:100})}
${summaryTable([
  ['제출 기업 / Supplier',payload.preparedBy.supplierNumber],
  ['생성 시각 / Generated',payload.generatedAt],
  ['거래 및 합계 / Total',`${summary.transactionCount}건 / transactions · ${formatAmount(summary.totalAmount)}`],
  ['거래 당사자 / Parties',`공급기업 / suppliers ${summary.supplierCount} · 구매기업 / buyers ${summary.buyerCount}`],
  ['납품일 범위 / Delivery',`${summary.deliveredFrom} ~ ${summary.deliveredTo}`],
  ['만기일 범위 / Due',`${summary.dueFrom} ~ ${summary.dueTo}`],
])}
${paragraph('거래 목록 / TRANSACTIONS',{style:'Heading1',after:100})}
${transactionTable}
<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="650" w:right="720" w:bottom="650" w:left="720" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr>
</w:body></w:document>`;
}

function createStylesXml():string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Nanum Gothic" w:cs="Arial"/><w:sz w:val="18"/><w:szCs w:val="18"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="260" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:color w:val="18324A"/><w:sz w:val="34"/><w:szCs w:val="34"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:color w:val="18324A"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
</w:styles>`;
}

function createDocx(payload:ReturnType<typeof financingPackage>,packageId:string):Uint8Array {
  const documentXml=createDocumentXml(payload,packageId);
  return zipSync({
    '[Content_Types].xml':strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`),
    '_rels/.rels':strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`),
    'docProps/core.xml':strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>매출채권 검토 자료</dc:title><dc:creator>납품</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${payload.generatedAt}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${payload.generatedAt}</dcterms:modified></cp:coreProperties>`),
    'docProps/app.xml':strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>납품</Application><AppVersion>2.0</AppVersion></Properties>`),
    'word/document.xml':strToU8(documentXml),
    'word/styles.xml':strToU8(createStylesXml()),
    'word/settings.xml':strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:compat/></w:settings>`),
    'word/_rels/document.xml.rels':strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>`),
  },{level:6});
}

function csvCell(value:string|number):string {
  const text=String(value);
  return /[",\r\n]/.test(text)?`"${text.replaceAll('"','""')}"`:text;
}

function createCsv(payload:ReturnType<typeof financingPackage>):Uint8Array {
  const rows=[
    ['거래ID','공급기업','구매기업','금액','납품일','만기일','확인시각','증빙해시수','거래해시'],
    ...payload.transactions.map(packet=>[
      packet.event.id,
      packet.event.supplier_number,
      packet.event.buyer_number,
      packet.event.amount,
      packet.event.delivered_on,
      packet.event.due_on,
      packet.confirmation.decided_at,
      packet.event.evidence_hashes.length,
      packet.event.event_hash,
    ]),
  ];
  return encoder.encode(`\uFEFF${rows.map(row=>row.map(csvCell).join(',')).join('\r\n')}\r\n`);
}

export interface FinancingSubmissionArchive {
  bytes:Uint8Array;
  filename:string;
  packageId:string;
  archiveHash:string;
  manifest:{format:'napum-financing-manifest-v1';packageId:string;generatedAt:string;files:Array<{name:string;mediaType:string;bytes:number;sha256:string}>};
}

export async function createFinancingSubmissionArchive(packets:SubmissionPacket[],generatedAt:string,supplierId:string):Promise<FinancingSubmissionArchive> {
  const payload=financingPackage(packets,generatedAt,supplierId);
  const payloadBytes=encoder.encode(JSON.stringify(payload));
  const payloadHash=await sha256Hex(payloadBytes);
  const packageId=`NRP-${generatedAt.slice(0,10).replaceAll('-','')}-${payloadHash.slice(0,12).toUpperCase()}`;
  const submission={
    format:'napum-financing-submission-v3' as const,
    packageId,
    generatedAt,
    payloadHash,
    payload,
  };
  const files=[
    {name:'매출채권 검토요약.docx',mediaType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',bytes:createDocx(payload,packageId)},
    {name:'거래목록.csv',mediaType:'text/csv; charset=utf-8',bytes:createCsv(payload)},
    {name:'검증자료.json',mediaType:'application/json',bytes:encoder.encode(JSON.stringify(submission,null,2))},
  ];
  const manifestFiles=await Promise.all(files.map(async file=>({
    name:file.name,
    mediaType:file.mediaType,
    bytes:file.bytes.byteLength,
    sha256:await sha256Hex(file.bytes),
  })));
  const manifest={format:'napum-financing-manifest-v1' as const,packageId,generatedAt,files:manifestFiles};
  const manifestBytes=encoder.encode(JSON.stringify(manifest,null,2));
  const archive=zipSync(Object.fromEntries([...files.map(file=>[file.name,file.bytes]),['MANIFEST.json',manifestBytes]]),{level:6});
  return {
    bytes:archive,
    filename:`매출채권-은행제출-${packageId}.zip`,
    packageId,
    archiveHash:await sha256Hex(archive),
    manifest,
  };
}
