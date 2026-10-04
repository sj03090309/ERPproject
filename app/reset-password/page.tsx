import Link from 'next/link';
import { getSessionProfile } from '@/app/actions/auth';
import { Alert, Card, PageHeader } from '@/components/ui';
import { ResetPasswordForm } from './reset-password-form';
import { StandaloneFrame } from '@/components/standalone-frame';

export default async function ResetPasswordPage() {
  const session = await getSessionProfile();

  return (
    <StandaloneFrame>
      <PageHeader title="비밀번호 재설정" />

      {session.authenticated ? (
        <ResetPasswordForm />
      ) : (
        <Card title="링크가 유효하지 않습니다">
          <Alert tone="warn">
            재설정 링크가 만료되었거나 이미 사용되었습니다. 링크는 한 번만 쓸 수 있습니다.
          </Alert>
          <Link href="/login" className="mt-4 inline-block font-medium text-accent hover:underline">
            로그인 화면으로 돌아가 다시 요청하기
          </Link>
        </Card>
      )}
    </StandaloneFrame>
  );
}
