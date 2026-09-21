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

export type ReadinessCode='ready'|'waiting_confirmation'|'disputed'|'missing_original'|'matured'|'cancelled';
export interface ReceivableReadiness {code:ReadinessCode;ready:boolean;label:string;detail:string}

export function receivableReadiness(event:LedgerEvent,decision:Decision|undefined,today:string):ReceivableReadiness {
  if(event.reason_code==='cancellation'||scaledMoney(event.amount)===0n)return {code:'cancelled',ready:false,label:'취소 거래',detail:'취소 기록은 금융 검토 대상으로 제공하지 않습니다.'};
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

export function financingPackage(packets:EvidencePacket[],generatedAt:string){
  if(!packets.length||packets.length>20)throw new Error('검토 자료는 1~20건까지 묶을 수 있습니다.');
  const recipient=packets[0].consent.recipient_id;
  if(packets.some(packet=>packet.consent.recipient_id!==recipient))throw new Error('하나의 금융기관에 제공된 거래만 묶을 수 있습니다.');
  return {
    format:'napum-financing-evidence-v1' as const,
    generatedAt,
    purpose:'receivable_evidence_review' as const,
    notice:'거래 사실 증빙 자료입니다. 대출 승인, 채권 미지급 또는 회수 가능성을 플랫폼이 보증하지 않습니다.',
    recipientId:recipient,
    transactionCount:packets.length,
    totalAmount:sumRecordAmounts(packets.map(packet=>packet.event.amount)),
    transactions:packets,
  };
}
