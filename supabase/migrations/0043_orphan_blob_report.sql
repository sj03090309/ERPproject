-- =============================================================================
-- 0043. 고아 블롭 조회 — 보이지 않는 쓰레기를 보이게 만든다
-- =============================================================================
-- 문제
--   봉인 전달은 '브라우저 → Storage 업로드' 다음에 'DB 등록(seal_evidence_transfer)'
--   순서로 일어난다. 업로드가 성공하고 DB 등록이 실패하면, transfers 버킷에 아무도
--   읽을 수 없는 암호문이 남는다(전달 레코드가 없으면 수신 기업도 접근할 수 없다).
--   증빙 모듈의 evidence 버킷도 같은 구조다.
--
-- 왜 자동 삭제를 넣지 않았는가
--   storage.objects 행만 지우면 뒤에 있는 실제 파일이 남는다. 제대로 지우려면
--   Storage API 를 거쳐야 하고, 그러려면 service_role 키가 필요하다.
--   이 애플리케이션은 service_role 키를 쓰지 않는다는 전제로 만들어졌으므로,
--   그 전제를 깨는 자동 삭제 대신 '찾을 수 있게' 만드는 쪽을 택했다.
--
--   즉 이것은 해결이 아니라 관측이다. 운영자는 아래 함수로 목록을 뽑고
--   Storage API(대시보드 또는 CLI)로 지운다.
--
-- 업로드 직후 잠깐은 정상 상태이므로 1시간이 지난 것만 센다.
-- =============================================================================

create or replace function app.orphan_storage_objects()
returns table (
  bucket text,
  object_name text,
  size_bytes bigint,
  age interval
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return query
  -- 봉인 전달: evidence_transfers.storage_path 가 없는 블롭
  select 'transfers'::text,
         o.name,
         (o.metadata ->> 'size')::bigint,
         now() - o.created_at
    from storage.objects o
   where o.bucket_id = 'transfers'
     and o.created_at < now() - interval '1 hour'
     and not exists (
       select 1 from public.evidence_transfers t where t.storage_path = o.name
     )
  union all
  -- 증빙 원문: data_hashes.storage_path 가 없는 블롭
  select 'evidence'::text,
         o.name,
         (o.metadata ->> 'size')::bigint,
         now() - o.created_at
    from storage.objects o
   where o.bucket_id = 'evidence'
     and o.created_at < now() - interval '1 hour'
     and not exists (
       select 1 from public.data_hashes h where h.storage_path = o.name
     )
   order by 4 desc;
end;
$$;

comment on function app.orphan_storage_objects() is
  '전달·증빙 레코드가 없는 암호화 블롭 목록. 삭제는 Storage API 로 해야 한다(파일까지 지우기 위해).';

revoke all on function app.orphan_storage_objects()
  from public, anon, authenticated, service_role;
