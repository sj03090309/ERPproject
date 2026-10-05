import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalDocument, LegalSection } from '@/components/legal-document';
import { BRAND } from '@/lib/brand';
import { LEGAL, legalDate } from '@/lib/legal';

export const metadata: Metadata = {
  title: '이용약관',
  description: `${BRAND.name} 서비스의 이용 조건과 운영자·이용자의 책임을 안내합니다.`,
};

/** 이용약관. 내용을 바꾸면 LEGAL.termsVersion 을 올린다(가입 때 동의한 판이 계정에 남는다). */
export default function TermsPage() {
  return (
    <LegalDocument
      badge="이용약관"
      title={`${BRAND.name} 이용약관`}
      lead={<p>이 약관은 {LEGAL.operator}(이하 ‘운영자’)가 제공하는 {BRAND.name} 서비스를 이용하는 조건과 절차, 운영자와 이용자의 권리·의무를 정합니다.</p>}
    >
      <LegalSection id="definitions" title="제1조 (정의)">
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>‘서비스’는 기업 간 거래를 기록하고, 거래 상대 회사의 확인을 받아, 회사가 직접 제출할 증빙 자료를 만들도록 돕는 {BRAND.name}의 웹 서비스와 iOS 앱을 말합니다.</li>
          <li>‘이용자’는 이 약관에 동의하고 계정을 만든 사람을, ‘회사’는 이용자가 서비스에 등록한 사업자를 말합니다.</li>
          <li>‘장부’는 이용자 기기에 암호화해 저장하는 품목·거래·원본 파일 등의 자료를, ‘장부 비밀번호’는 그 장부를 여는 비밀번호를 말합니다.</li>
        </ol>
      </LegalSection>

      <LegalSection id="effect" title="제2조 (약관의 효력과 변경)">
        <p>이 약관은 서비스 화면에 게시하고, 이용자가 계정을 만들 때 동의함으로써 효력이 생깁니다. 운영자는 관련 법령을 어기지 않는 범위에서 약관을 바꿀 수 있으며, 바꾸는 경우 시행 7일 전(이용자에게 불리한 변경은 30일 전)부터 바뀌는 내용과 시행일을 서비스 화면에 알립니다. 바뀐 약관에 동의하지 않으면 이용을 멈추고 탈퇴할 수 있습니다.</p>
      </LegalSection>

      <LegalSection id="service" title="제3조 (서비스 내용)">
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>거래 기록과 상대 회사의 확인·이의, 정정·취소 이력 관리</li>
          <li>상대 회사가 확인한 거래로 제출 자료(검토 요약·거래 목록·검증자료·파일 목록) 만들기</li>
          <li>기기 암호화 장부, 암호화 백업과 복구</li>
        </ol>
        <p>제출 자료는 회사가 내려받아 직접 제출합니다. 운영자는 금융기관과 연동하거나 자료를 대신 보내지 않습니다.</p>
      </LegalSection>

      <LegalSection id="limits" title="제4조 (서비스가 보증하지 않는 것)">
        <p>서비스가 만드는 자료는 상대 회사가 확인한 거래 기록의 증빙입니다. 대출·팩토링 승인, 한도·금리, 현재 채권 잔액, 회수 가능성, 채권 양도·상계 가능 여부를 판단하거나 보증하지 않습니다. 제출처가 요구하는 서류와 심사 결과는 제출처의 기준을 따릅니다.</p>
      </LegalSection>

      <LegalSection id="account" title="제5조 (계정과 회사 등록)">
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>이용자는 본인의 정확한 정보로 계정을 만들고, 실제로 소속된 회사의 정보로 회사를 등록해야 합니다.</li>
          <li>회사 등록 때 국세청 사업자등록 정보와 일치하는지 확인하며, 일치하지 않으면 등록할 수 없습니다.</li>
          <li>이용자는 비밀번호와 추가 인증 수단을 다른 사람과 함께 쓰거나 넘겨서는 안 되며, 도용을 알게 되면 바로 운영자에게 알려야 합니다.</li>
        </ol>
      </LegalSection>

      <LegalSection id="device" title="제6조 (장부 비밀번호와 기기 자료)">
        <p>장부와 원본 파일은 이용자 기기에서 암호화하며 운영자는 장부 비밀번호를 받지 않습니다. 따라서 장부 비밀번호를 잊거나 기기와 백업을 모두 잃으면 운영자도 그 자료를 되돌릴 수 없습니다. 이용자는 암호화 백업을 기기 밖에 보관하고, 백업이 실제로 열리는지 주기적으로 확인해야 합니다. 퇴사자나 반납 기기에 남은 장부는 회사의 기기 관리 절차로 회수합니다.</p>
      </LegalSection>

      <LegalSection id="duties" title="제7조 (이용자의 의무)">
        <p>이용자는 다음 행위를 해서는 안 됩니다.</p>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>실제로 없는 거래를 등록하거나, 사실과 다른 확인·이의를 남기는 행위</li>
          <li>다른 사람이나 다른 회사의 계정·사업자 정보를 쓰는 행위</li>
          <li>서비스의 보안 장치를 우회하거나, 권한 없는 자료에 접근하려는 행위</li>
          <li>서비스 운영을 방해할 정도로 자동화된 요청을 보내는 행위</li>
        </ol>
      </LegalSection>

      <LegalSection id="suspension" title="제8조 (이용 제한)">
        <p>운영자는 계정 탈취 등 보안 사고가 생겼거나 이용자가 제7조를 어긴 경우, 피해를 막는 데 필요한 범위에서 계정 또는 회사의 접근을 중지할 수 있습니다. 이 경우 사유를 알리고, 원인이 해소되면 접근을 복구합니다. 접근을 중지해도 이미 남은 거래 기록은 바꾸거나 지우지 않습니다.</p>
      </LegalSection>

      <LegalSection id="withdrawal" title="제9조 (탈퇴)">
        <p>이용자는 언제든 <Link href="/privacy#officer" className="text-accent hover:underline">개인정보 보호책임자 연락처</Link>로 탈퇴를 요청할 수 있습니다. 탈퇴하면 계정 정보는 지체 없이 파기하며, 거래 상대 회사가 확인한 거래 기록과 이용 기록은 <Link href="/privacy#retention" className="text-accent hover:underline">개인정보 처리방침</Link>에 정한 기간 동안 보관한 뒤 파기합니다. 등록한 거래 기록은 상대 회사의 증빙이기도 하므로 탈퇴로 바로 지워지지 않습니다.</p>
      </LegalSection>

      <LegalSection id="changes" title="제10조 (서비스 변경과 중단)">
        <p>운영자는 서비스 내용을 바꾸거나 중단할 수 있으며, 이용자에게 영향이 큰 경우 30일 전에 서비스 화면으로 알립니다. 시스템 점검·장애·천재지변 등으로 서비스가 잠시 멈출 수 있습니다. 서비스를 끝낼 때는 이용자가 기기 장부의 백업과 제출 자료를 받아 둘 수 있도록 충분한 기간을 둡니다.</p>
      </LegalSection>

      <LegalSection id="liability" title="제11조 (책임의 제한)">
        <p>운영자는 고의 또는 중대한 과실이 없는 한 다음으로 생긴 손해를 책임지지 않습니다.</p>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>이용자가 장부 비밀번호·백업을 잃었거나, 이용자 기기의 고장·분실·악성 프로그램으로 생긴 손해</li>
          <li>이용자가 계정 정보를 관리하지 못해 생긴 손해</li>
          <li>이용자가 등록한 거래 내용이 사실과 달라 생긴 손해</li>
          <li>제출처의 심사 결과나 이용자와 제3자 사이의 거래로 생긴 손해</li>
        </ol>
      </LegalSection>

      <LegalSection id="law" title="제12조 (준거법과 분쟁 해결)">
        <p>이 약관은 대한민국 법을 따릅니다. 서비스 이용과 관련한 분쟁은 먼저 성실히 협의하며, 협의가 되지 않으면 「민사소송법」에 따른 관할 법원에서 해결합니다.</p>
        <p className="font-semibold">시행일: {legalDate(LEGAL.termsVersion)}</p>
      </LegalSection>
    </LegalDocument>
  );
}
