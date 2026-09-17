-- =============================================================================
-- 0032. 만료된 열람 권한 상태 정리 스케줄
-- =============================================================================
-- 보안상 만료는 이미 강제되고 있다. `expires_at > now()` 비교가
-- get_evidence_inbox · get_approved_evidence · Storage 정책 · 봉인 가드
-- 네 곳에서 각각 이뤄지므로, 스케줄러가 멈춰도 권한은 닫힌다.
--
-- 이 스케줄은 status 를 EXPIRED 로 정리해 화면·이력이 실제 상태와 맞게 보이도록 하는
-- 위생 작업이다. 그래서 실패해도 보안에 영향이 없다.
--
-- pg_cron 은 postgres 데이터베이스에서 동작하며, 작업은 cron 스키마에 기록된다.
-- =============================================================================

create extension if not exists pg_cron with schema pg_catalog;

-- 10분마다 정리. 이미 같은 이름의 작업이 있으면 교체한다.
select cron.unschedule(jobid)
  from cron.job
 where jobname = 'expire-access-requests';

select cron.schedule(
  'expire-access-requests',
  '*/10 * * * *',
  $$select public.expire_access_requests();$$
);

comment on function public.expire_access_requests() is
  '만료 시각이 지난 승인을 EXPIRED 로 정리한다. 실제 차단은 시각 비교가 담당하므로 위생 작업이다.';
