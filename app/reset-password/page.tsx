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
        <Card title="이 링크는 쓸 수 없어요">
          <Alert tone="warn">
            링크가 만료됐거나 이미 썼어요. 링크는 한 번만 쓸 수 있어요.
          </Alert>
          <Link href="/login" className="mt-4 inline-block font-medium text-accent hover:underline">
            로그인 화면에서 링크 다시 받기
          </Link>
        </Card>
      )}
    </StandaloneFrame>
  );
}
