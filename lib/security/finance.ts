import type { Decision, Grant, LedgerEvent } from './workspace.ts';

const SCALE = 10000n;

function scaledMoney(value:string):bigint {
  if(!/^(0|[1-9]\d{0,19})(\.\d{1,4})?$/.test(value))throw new Error('금액 형식이 올바르지 않습니다.');
  const [whole,fraction='']=value.split('.');
  return BigInt(whole)*SCALE+BigInt(fraction.padEnd(4,'0'));
}

export function sumRecordAmounts(values:string[]):string {
  const total=values.reduce((sum,value)=>sum+scaledMoney(value),0n);
  return `${total/SCALE}.${String(total%SCALE).padStart(4,'0')}`;
}

export type ReadinessCode='ready'|'future_delivery'|'waiting_confirmation'|'disputed'|'missing_original'|'matured'|'cancelled';
export interface ReceivableReadiness {code:ReadinessCode;ready:boolean;label:string;detail:string}

export function receivableReadiness(event:LedgerEvent,decision:Decision|undefined,today:string):ReceivableReadiness {
  if(event.reason_code==='cancellation'||scaledMoney(event.amount)===0n)return {code:'cancelled',ready:false,label:'취소 거래',detail:'취소 기록은 금융 검토 대상으로 제공하지 않습니다.'};
  if(event.delivered_on>today)return {code:'future_delivery',ready:false,label:'납품일 확인 필요',detail:'미래 납품일로 기록된 거래입니다. 실제 납품 후에 검토 자료를 준비할 수 있습니다.'};
  if(decision?.decision==='disputed')return {code:'disputed',ready:false,label:'이의 확인 필요',detail:'상대 기업이 이의를 제기했습니다. 정정 또는 분쟁 처리가 먼저입니다.'};
  if(decision?.decision!=='confirmed')return {code:'waiting_confirmation',ready:false,label:'상대방 확인 대기',detail:'구매기업의 거래 사실 확인이 필요합니다.'};
  if(event.evidence_hashes.length===0)return {code:'missing_original',ready:false,label:'원본 연결 필요',detail:'기기에 보관한 거래명세·세금계산서 등 원본을 연결한 새 기록이 필요합니다.'};
  if(event.due_on<today)return {code:'matured',ready:false,label:'만기 경과 확인',detail:'이미 지급됐는지 연체 중인지 플랫폼이 알 수 없습니다. 현재 채권 상태를 확인해 주세요.'};
  return {code:'ready',ready:true,label:'검토 자료 준비',detail:'거래 확인과 원본 해시가 있습니다. 금융 실행 여부와 조건은 금융기관이 심사합니다.'};
}

export function activeGrant(grant:Grant,now:number):boolean {
  return !grant.revoked && new Date(grant.expires_at).getTime()>now;
}

export interface EvidencePacket {
  consent:Grant;
  event:LedgerEvent;
  confirmation:Decision;
  lineage:LedgerEvent[];
}

const HASH_PATTERN=/^[a-f0-9]{64}$/;

function validateLineage(packet:EvidencePacket){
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

function validateEvidencePacket(packet:EvidencePacket,generatedTime:number){
  const {consent,event,confirmation}=packet;
  if(consent.event_id!==event.id||consent.supplier_id!==event.supplier_id)throw new Error('동의 범위와 거래가 일치하지 않습니다.');
  if(consent.revoked||new Date(consent.expires_at).getTime()<=generatedTime)throw new Error('철회되었거나 만료된 동의는 묶을 수 없습니다.');
  if(confirmation.event_id!==event.id||confirmation.decision!=='confirmed')throw new Error('구매기업이 확인한 거래만 묶을 수 있습니다.');
  if(event.reason_code==='cancellation'||scaledMoney(event.amount)<=0n)throw new Error('취소 또는 0원 거래는 묶을 수 없습니다.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(event.delivered_on)||!/^\d{4}-\d{2}-\d{2}$/.test(event.due_on)||event.due_on<event.delivered_on)throw new Error('납품일과 만기일이 올바르지 않습니다.');
  if(event.delivered_on>new Date(generatedTime).toISOString().slice(0,10))throw new Error('미래 납품 거래는 묶을 수 없습니다.');
  const eventTime=Date.parse(event.created_at),confirmationTime=Date.parse(confirmation.decided_at);
  if(!Number.isFinite(eventTime)||!Number.isFinite(confirmationTime)||eventTime>generatedTime||confirmationTime>generatedTime)throw new Error('거래 또는 확인 시각이 자료 생성 시각보다 늦습니다.');
  if(!HASH_PATTERN.test(event.document_hash)||!HASH_PATTERN.test(event.event_hash))throw new Error('거래 검증 해시 형식이 올바르지 않습니다.');
  if(!event.evidence_hashes.length||event.evidence_hashes.some(hash=>!HASH_PATTERN.test(hash)))throw new Error('원본 증빙 해시가 없거나 형식이 올바르지 않습니다.');
  validateLineage(packet);
}

export function financingPackage(packets:EvidencePacket[],generatedAt:string){
  if(!packets.length||packets.length>20)throw new Error('검토 자료는 1~20건까지 묶을 수 있습니다.');
  const generatedTime=Date.parse(generatedAt);
  if(!Number.isFinite(generatedTime))throw new Error('자료 생성 시각이 올바르지 않습니다.');
  const recipient=packets[0].consent.recipient_id;
  if(packets.some(packet=>packet.consent.recipient_id!==recipient))throw new Error('하나의 금융기관에 제공된 거래만 묶을 수 있습니다.');
  const eventIds=new Set(packets.map(packet=>packet.event.id));
  const grantIds=new Set(packets.map(packet=>packet.consent.id));
  if(eventIds.size!==packets.length||grantIds.size!==packets.length)throw new Error('같은 거래 또는 동의가 중복되었습니다.');
  packets.forEach(packet=>validateEvidencePacket(packet,generatedTime));
  const ordered=[...packets].sort((left,right)=>left.event.id.localeCompare(right.event.id));
  const deliveredDates=ordered.map(packet=>packet.event.delivered_on).sort();
  const dueDates=ordered.map(packet=>packet.event.due_on).sort();
  return {
    format:'napum-financing-evidence-v2' as const,
    generatedAt,
    purpose:'receivable_evidence_review' as const,
    notice:'거래 사실 증빙 자료입니다. 대출 승인, 채권 미지급 또는 회수 가능성을 플랫폼이 보증하지 않습니다.',
    recipientId:recipient,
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
      consent:'active_at_generation' as const,
      counterpartyConfirmation:'confirmed' as const,
      evidenceHash:'sha256_present' as const,
      correctionLineage:'continuous' as const,
    },
    transactions:ordered,
  };
}
