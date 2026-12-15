import type { Decision, LedgerEvent } from './workspace.ts';

const SCALE = 10000n;

export function scaledMoney(value:string):bigint {
  if(!/^(0|[1-9]\d{0,19})(\.\d{1,4})?$/.test(value))throw new Error('금액 형식이 올바르지 않습니다.');
  const [whole,fraction='']=value.split('.');
  return BigInt(whole)*SCALE+BigInt(fraction.padEnd(4,'0'));
}

/** 소수 4자리 고정 정수(scaledMoney)를 다시 금액 문자열로. 음수는 다루지 않는다. */
export function unscaleMoney(value:bigint):string {
  return `${value/SCALE}.${String(value%SCALE).padStart(4,'0')}`;
}

export function sumRecordAmounts(values:string[]):string {
  return unscaleMoney(values.reduce((sum,value)=>sum+scaledMoney(value),0n));
}

export type ReadinessCode='ready'|'future_delivery'|'waiting_confirmation'|'disputed'|'missing_original'|'matured'|'cancelled';
export interface ReceivableReadiness {code:ReadinessCode;ready:boolean;label:string;detail:string}

export function receivableReadiness(event:LedgerEvent,decision:Decision|undefined,today:string):ReceivableReadiness {
  // 화면에 그대로 보이는 말이다. 누구나 이해할 수 있게 짧게 쓴다(iOS Analytics.readiness 와 같은 말).
  if(event.reason_code==='cancellation'||scaledMoney(event.amount)===0n)return {code:'cancelled',ready:false,label:'취소됨',detail:'취소한 거래는 제출할 수 없어요.'};
  if(event.delivered_on>today)return {code:'future_delivery',ready:false,label:'납품 전',detail:'납품일이 아직 오지 않았어요. 납품한 뒤에 제출할 수 있어요.'};
  if(decision?.decision==='disputed')return {code:'disputed',ready:false,label:'문제 있음',detail:'상대 회사가 문제가 있다고 했어요. 거래를 고친 뒤 다시 확인받아야 해요.'};
  if(decision?.decision!=='confirmed')return {code:'waiting_confirmation',ready:false,label:'확인 전',detail:'상대 회사가 아직 확인하지 않았어요.'};
  if(event.evidence_hashes.length===0)return {code:'missing_original',ready:false,label:'서류 없음',detail:'거래명세서나 세금계산서 같은 서류를 붙여서 다시 기록해야 해요.'};
  if(event.due_on<today)return {code:'matured',ready:false,label:'결제일 지남',detail:'결제일이 지났어요. 이미 받은 돈인지 먼저 확인해 주세요.'};
  return {code:'ready',ready:true,label:'제출 가능',detail:'상대 회사가 확인했고 서류도 붙어 있어요.'};
}

export interface SubmissionPacket {
  event:LedgerEvent;
  confirmation:Decision;
  lineage:LedgerEvent[];
}

const HASH_PATTERN=/^[a-f0-9]{64}$/;

function validateLineage(packet:SubmissionPacket){
  const lineageById=new Map(packet.lineage.map(event=>[event.id,event]));
  if(lineageById.size!==packet.lineage.length)throw new Error('정정 이력에 중복 거래가 있습니다.');
  let cursor:LedgerEvent|undefined=packet.event;
  const visited=new Set<string>();
  while(cursor){
    if(visited.has(cursor.id))throw new Error('정정 이력이 순환합니다.');
    visited.add(cursor.id);
    cursor=cursor.previous_id?lineageById.get(cursor.previous_id):undefined;
    if(packet.event.previous_id&&visited.size===1&&!cursor)throw new Error('현재 거래의 직전 정정 기록이 없습니다.');
  }
  if(visited.size!==lineageById.size||!visited.has(packet.event.id))throw new Error('정정 이력이 현재 거래와 연속으로 연결되지 않습니다.');
}

const SEOUL_DAY=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});

function validateSubmissionPacket(packet:SubmissionPacket,generatedTime:number,supplierId:string){
  const {event,confirmation}=packet;
  if(event.supplier_id!==supplierId)throw new Error('현재 기업의 매출 거래만 제출 묶음에 포함할 수 있습니다.');
  if(confirmation.event_id!==event.id||confirmation.decision!=='confirmed')throw new Error('구매기업이 확인한 거래만 묶을 수 있습니다.');
  if(event.reason_code==='cancellation'||scaledMoney(event.amount)<=0n)throw new Error('취소 또는 0원 거래는 묶을 수 없습니다.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(event.delivered_on)||!/^\d{4}-\d{2}-\d{2}$/.test(event.due_on)||event.due_on<event.delivered_on)throw new Error('납품일과 만기일이 올바르지 않습니다.');
  // 납품일은 한국 날짜다. UTC 날짜와 비교하면 자정~오전 9시에 오늘 납품을 미래로 오판한다(준비 상태 판정과 같은 서울 기준).
  if(event.delivered_on>SEOUL_DAY.format(generatedTime))throw new Error('미래 납품 거래는 묶을 수 없습니다.');
  const eventTime=Date.parse(event.created_at),confirmationTime=Date.parse(confirmation.decided_at);
  if(!Number.isFinite(eventTime)||!Number.isFinite(confirmationTime)||eventTime>generatedTime||confirmationTime>generatedTime)throw new Error('거래 또는 확인 시각이 자료 생성 시각보다 늦습니다.');
  if(!HASH_PATTERN.test(event.document_hash)||!HASH_PATTERN.test(event.event_hash))throw new Error('거래 검증 해시 형식이 올바르지 않습니다.');
  if(!event.evidence_hashes.length||event.evidence_hashes.some(hash=>!HASH_PATTERN.test(hash)))throw new Error('원본 증빙 해시가 없거나 형식이 올바르지 않습니다.');
  validateLineage(packet);
}

export function financingPackage(packets:SubmissionPacket[],generatedAt:string,supplierId:string){
  if(!packets.length||packets.length>20)throw new Error('제출 자료는 1~20건까지 묶을 수 있습니다.');
  const generatedTime=Date.parse(generatedAt);
  if(!Number.isFinite(generatedTime))throw new Error('자료 생성 시각이 올바르지 않습니다.');
  const eventIds=new Set(packets.map(packet=>packet.event.id));
  if(eventIds.size!==packets.length)throw new Error('같은 거래가 중복되었습니다.');
  packets.forEach(packet=>validateSubmissionPacket(packet,generatedTime,supplierId));
  const ordered=[...packets].sort((left,right)=>left.event.id.localeCompare(right.event.id));
  const supplierNumber=ordered[0].event.supplier_number;
  if(ordered.some(packet=>packet.event.supplier_number!==supplierNumber))throw new Error('하나의 공급기업 거래만 묶을 수 있습니다.');
  const deliveredDates=ordered.map(packet=>packet.event.delivered_on).sort();
  const dueDates=ordered.map(packet=>packet.event.due_on).sort();
  return {
    format:'napum-financing-evidence-v3' as const,
    generatedAt,
    purpose:'receivable_submission_preparation' as const,
    notice:'기업이 직접 제출하기 위해 생성한 거래 사실 증빙 자료입니다. 플랫폼은 은행에 자료를 자동 전송하지 않으며 대출 승인, 현재 채권 잔액 또는 회수 가능성을 보증하지 않습니다.',
    preparedBy:{supplierNumber},
    summary:{
      transactionCount:ordered.length,
      totalAmount:sumRecordAmounts(ordered.map(packet=>packet.event.amount)),
      supplierCount:new Set(ordered.map(packet=>packet.event.supplier_number)).size,
      buyerCount:new Set(ordered.map(packet=>packet.event.buyer_number)).size,
      deliveredFrom:deliveredDates[0],
      deliveredTo:deliveredDates.at(-1)!,
      dueFrom:dueDates[0],
      dueTo:dueDates.at(-1)!,
    },
    validation:{
      ownership:'supplier_owned_records' as const,
      counterpartyConfirmation:'confirmed' as const,
      evidenceHash:'sha256_present' as const,
      correctionLineage:'continuous' as const,
    },
    transactions:ordered,
  };
}
