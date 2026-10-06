import type { Metadata } from 'next';
import { LegalDocument, LegalRows, LegalSection } from '@/components/legal-document';
import { BRAND } from '@/lib/brand';
import { LEGAL, legalDate } from '@/lib/legal';

export const metadata: Metadata = {
  title: '개인정보 처리방침',
  description: `${BRAND.name}가 처리하는 개인정보의 항목·목적·보관 기간과 정보주체의 권리를 안내합니다.`,
};

const years = LEGAL.recordRetentionYears;

/**
 * 개인정보 처리방침(개인정보 보호법 제30조, 시행령 제31조).
 * 적힌 내용은 현재 코드와 운영 구성에서 확인한 사실만 쓴다. 수집 항목·위탁처가 바뀌면 이 문서와 LEGAL.privacyVersion 을 함께 바꾼다.
 */
export default function PrivacyPage() {
  return (
    <LegalDocument
      badge="개인정보 처리방침"
      title={`${BRAND.name} 개인정보 처리방침`}
      lead={<>
        <p>{LEGAL.operator}(이하 ‘운영자’)는 {BRAND.name} 서비스를 운영하면서 이용자의 개인정보를 「개인정보 보호법」에 따라 처리하고, 이 처리방침을 공개합니다.</p>
        <p className="mt-3 rounded-2xl border border-line bg-surface px-5 py-4 text-[15px] leading-7 text-foreground">
          품목·수량·단가·메모·거래처 연락처·결제 조건·원본 파일과 장부 비밀번호는 이용자의 기기에서 암호화해 회사 기기(또는 회사가 고른 폴더)에만 저장합니다. 운영자는 이 정보를 받지 않으며, 열거나 복구할 수도 없습니다.
        </p>
      </>}
    >
      <LegalSection id="items" title="1. 처리하는 개인정보와 목적">
        <p>서비스 이용계약을 맺고 이행하는 데 필요한 정보만 처리합니다(법 제15조 제1항 제4호). 따로 동의를 받아 처리하는 정보는 없습니다.</p>
        <LegalRows rows={[
          { label: '계정', body: '이메일, 비밀번호, 이름, 회사 안 권한(관리자·담당자)', note: '로그인과 본인 확인, 가입 확인·비밀번호 재설정 메일, 구성원 초대와 권한 관리에 씁니다. 비밀번호는 되돌릴 수 없는 방식으로 바꿔 저장합니다.' },
          { label: '추가 인증', body: '인증 앱 등록 정보(일회용 번호를 만드는 값)', note: '모든 업무 계정에 요구하는 로그인 보안 확인에 씁니다.' },
          { label: '기업 등록', body: '회사 이름, 사업자등록번호, 대표자 이름, 개업일, 회사 종류, 협력사 차수, 업종·주소(입력한 경우)', note: '기업이 실제로 등록된 사업자인지 확인하고, 거래 상대를 식별하는 데 씁니다. 개인사업자의 사업자등록번호와 대표자 이름은 개인정보일 수 있어 같은 기준으로 보호합니다.' },
          { label: '거래 기록', body: '거래 상대 회사의 사업자등록번호, 합계금액, 납품일·지급예정일, 확인·이의·정정·취소 기록, 원본 파일의 해시값', note: '해시값은 파일 내용이 아니라 파일이 바뀌지 않았는지 확인하는 지문값입니다. 상대 회사의 확인과 정정 이력을 남기고, 제출 자료를 검증하는 데 씁니다.' },
          { label: '자동으로 생기는 정보', body: '접속 IP 주소, 브라우저 정보, 로그인·이용 시각, 서비스 이용 기록(누가 언제 무엇을 했는지)', note: '로그인 수명 관리, 부정 이용 방지, 보안 사고 확인과 대응에 씁니다.' },
          { label: '방문 통계', body: '화면을 연 횟수, 하루 방문자 수, 계정이 서비스를 쓴 날짜', note: '서비스 운영과 개선에 씁니다. 쿠키를 쓰지 않습니다. IP 주소와 브라우저 정보는 서버에서 바로 지문값으로 바꾸고, 그날만 쓰는 임의 값과 섞어 그날 안의 중복만 거릅니다. 원래 값은 저장하지 않고 지문값은 다음 날 지웁니다. 운영자 화면에는 날짜별 합계만 보입니다. 브라우저에서 추적 거부(GPC·Do Not Track)를 켜면 방문 수를 세지 않습니다.' },
        ]} />
        <p className="text-muted">이 서비스는 기업 업무용이며 만 14세 미만 아동을 대상으로 하지 않습니다.</p>
      </LegalSection>

      <LegalSection id="retention" title="2. 보관 기간">
        <LegalRows rows={[
          { label: '계정·추가 인증', body: '탈퇴(계정 삭제)를 요청할 때까지', note: '요청을 받으면 본인 확인 뒤 지체 없이 파기합니다.' },
          { label: '기업 등록 정보', body: '회사의 모든 구성원이 탈퇴하거나 회사가 해지를 요청할 때까지', note: '아래 기록에 함께 남는 회사 이름·사업자등록번호는 그 기록의 보관 기간을 따릅니다.' },
          { label: '방문 통계', body: '방문자 지문값은 다음 날 삭제, 계정이 쓴 날짜는 90일, 날짜별 합계는 400일', note: '날짜별 합계에는 개인을 알아볼 수 있는 값이 없습니다.' },
          { label: '거래 기록·이용 기록', body: `기록이 생긴 날부터 ${years}년`, note: `거래 상대 회사가 확인한 사실은 상대 회사의 증빙이기도 해서, 탈퇴한 뒤에도 이 기간 동안 보관한 다음 파기합니다. 접속 IP 주소도 이용 기록과 같이 ${years}년 보관합니다.` },
        ]} />
      </LegalSection>

      <LegalSection id="destruction" title="3. 파기 절차와 방법">
        <p>보관 기간이 지나거나 처리 목적을 이루면 운영자가 대상을 확인한 뒤 데이터베이스에서 복구할 수 없게 지웁니다. 서비스 제공자가 보관하는 백업 사본은 그 백업의 보관 주기가 끝날 때 함께 지워집니다. 종이 문서로 받는 개인정보는 없습니다.</p>
        <p>이용자 기기에 저장한 장부와 백업 파일은 운영자가 지울 수 없습니다. 기기를 반납하거나 폐기하기 전에 회사에서 직접 지워 주세요.</p>
      </LegalSection>

      <LegalSection id="sharing" title="4. 다른 곳에 제공하는 개인정보">
        <LegalRows rows={[
          { label: '거래 상대 회사', body: '거래를 등록하면 상대 회사(구매기업)에게 등록한 회사의 사업자등록번호, 합계금액, 납품일·지급예정일, 정정·취소 관계, 원본 해시값과 등록한 계정의 내부 식별번호가 보입니다.', note: '상대 회사의 확인·이의 결과(사유와 시각 포함)는 등록한 회사에 보입니다. 이용자가 서비스로 직접 요청한 제공입니다.' },
          { label: '국세청', body: '기업 등록 때 사업자등록번호·대표자 이름·개업일을 국세청 사업자등록정보 진위확인 서비스(공공데이터포털)에 조회합니다.', note: '돌려받는 것은 등록 정보와 일치하는지 여부뿐입니다.' },
        ]} />
        <p>운영자는 금융기관에 개인정보를 제공하지 않습니다. 제출 자료(ZIP)는 회사가 기기에 내려받아 원하는 곳에 직접 냅니다.</p>
      </LegalSection>

      <LegalSection id="processors" title="5. 처리 업무 위탁과 국외 이전">
        <LegalRows rows={[
          { label: 'Supabase Inc.', body: '회원 인증(로그인·추가 인증·가입 확인과 비밀번호 재설정 메일)과 데이터베이스 운영', note: '데이터 저장 위치: 대한민국(서울) · 회사 소재지: 미국 · 연락처: privacy@supabase.io' },
          { label: 'Vercel Inc.', body: '웹 서비스와 보안 게이트웨이 운영', note: '요청 처리 위치: 대한민국(서울) · 회사 소재지: 미국 · 연락처: privacy@vercel.com' },
        ]} />
        <p>두 회사가 서비스 운영 중에 남기는 운영 기록은 미국 등 각 회사의 시스템에 보관될 수 있습니다(법 제28조의8 제1항 제3호).</p>
        <LegalRows rows={[
          { label: '이전되는 항목', body: '접속 IP 주소, 요청한 주소, 브라우저 정보, 접속 시각' },
          { label: '이전 국가·시기·방법', body: '미국 등 · 서비스를 이용할 때마다 · 네트워크로 전송' },
          { label: '이전받는 자', body: 'Vercel Inc.(privacy@vercel.com), Supabase Inc.(privacy@supabase.io)' },
          { label: '목적과 보관 기간', body: '서비스 운영과 장애·보안 대응 · 각 회사의 운영 기록 보관 기간까지' },
          { label: '거부 방법과 효과', body: '이전을 원하지 않으면 이용을 멈추고 아래 연락처로 탈퇴를 요청할 수 있습니다. 이 경우 서비스를 이용할 수 없습니다.' },
        ]} />
      </LegalSection>

      <LegalSection id="rights" title="6. 이용자의 권리와 행사 방법">
        <p>이용자는 언제든 자신의 개인정보 열람, 정정·삭제, 처리 정지와 탈퇴를 요청할 수 있습니다. 아래 보호책임자 이메일로 요청하면 본인 확인 뒤 10일 안에 처리 결과를 알려 드리고, 처리할 수 없는 경우에는 그 이유를 알려 드립니다. 대리인을 통해 요청할 때는 위임 사실을 확인할 수 있는 자료가 필요합니다.</p>
        <p>회사 관리자는 설정의 ‘구성원’에서 직원의 접근을 바로 중지할 수 있습니다. 다른 법령에서 보관을 요구하거나 다른 사람의 권리를 침해할 우려가 있는 경우에는 요청의 일부를 처리하지 못할 수 있습니다.</p>
      </LegalSection>

      <LegalSection id="security" title="7. 안전성 확보 조치">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>모든 업무 계정에 인증 앱 추가 인증을 요구합니다.</li>
          <li>비밀번호는 되돌릴 수 없는 방식으로 바꿔 저장하고, 모든 통신은 암호화(HTTPS)합니다.</li>
          <li>회사별로 권한을 나누고, 모든 요청을 서버에서 다시 검사합니다.</li>
          <li>30분 동안 쓰지 않거나 로그인 후 8시간이 지나면 다시 로그인해야 합니다.</li>
          <li>거래·이용 기록은 고치거나 지울 수 없는 방식으로 남깁니다.</li>
          <li>상세 거래 자료와 원본 파일은 이용자 기기에서 암호화해 운영자에게 보내지 않습니다.</li>
          <li>운영자의 관리자 화면에서는 고객의 장부·금액·품목을 볼 수 없고, 관리자 행위도 기록합니다.</li>
          <li>운영자가 문의 처리를 위해 회원 정보를 볼 때는 가린 값만 보이고, 원래 값은 사유와 문의·사건번호를 남긴 한 명씩만 열립니다(운영자마다 하루 50명까지). 열람할 때마다 기록합니다.</li>
        </ul>
      </LegalSection>

      <LegalSection id="cookies" title="8. 쿠키와 기기 저장소">
        <p>로그인 상태를 유지하는 쿠키와, ‘로그인 상태 유지’ 선택·화면 모드를 기억하는 쿠키를 씁니다. ‘이메일 기억하기’ 같은 화면 설정과 닫은 서비스 공지는 이 브라우저 저장소에만 둡니다. 방문 수를 셀 때도 쿠키를 쓰지 않으며, 광고나 행태 분석을 위한 쿠키는 쓰지 않습니다.</p>
        <p>브라우저 설정에서 쿠키를 막을 수 있지만, 그러면 로그인할 수 없습니다.</p>
      </LegalSection>

      <LegalSection id="officer" title="9. 개인정보 보호책임자">
        <LegalRows rows={[
          { label: '보호책임자', body: LEGAL.privacyOfficer.name },
          { label: '연락처', body: <a href={`mailto:${LEGAL.privacyOfficer.email}`} className="break-all text-accent hover:underline">{LEGAL.privacyOfficer.email}</a>, note: '개인정보 관련 문의, 열람·정정·삭제·탈퇴 요청과 불만을 받습니다.' },
        ]} />
      </LegalSection>

      <LegalSection id="remedy" title="10. 권익 침해 구제">
        <p>개인정보 침해에 대한 상담이나 분쟁 해결이 필요하면 아래 기관에 문의할 수 있습니다.</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>개인정보분쟁조정위원회: (국번 없이) 1833-6972 · www.kopico.go.kr</li>
          <li>개인정보침해신고센터: (국번 없이) 118 · privacy.kisa.or.kr</li>
          <li>대검찰청: (국번 없이) 1301 · www.spo.go.kr</li>
          <li>경찰청: (국번 없이) 182 · ecrm.police.go.kr</li>
        </ul>
      </LegalSection>

      <LegalSection id="changes" title="11. 처리방침 변경">
        <p>이 처리방침을 바꾸면 시행 7일 전(이용자 권리에 중요한 변경은 30일 전)부터 서비스 화면에 알립니다.</p>
        <p className="font-semibold">시행일: {legalDate(LEGAL.privacyVersion)}</p>
      </LegalSection>
    </LegalDocument>
  );
}
