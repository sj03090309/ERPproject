import { redirect } from 'next/navigation';
// 알림은 홈의 '지금 할 일'로 합쳤다. 예전 주소로 들어와도 홈으로 보낸다.
export default function Page() { redirect('/dashboard'); }
