-- =============================================================================
-- 0017. evidence 버킷 : 클라이언트에서 암호화된 원본 블롭 저장소
-- =============================================================================
-- 경로 규칙: <company_id>/<data_type>/<uuid>.enc
--   첫 번째 폴더가 테넌트 식별자이며, data_hashes.storage_path 검증과 동일한 규칙이다.
--
-- allowed_mime_types 를 application/octet-stream 으로 제한한 이유
--   이 버킷에는 AES-GCM 으로 암호화된 바이트만 올라가야 한다.
--   평문 PDF/이미지가 실수로 업로드되는 경로를 스토리지 차원에서 막는다.
--
-- UPDATE/DELETE 정책을 두지 않는다: 증빙 블롭은 사후 교체·삭제 대상이 아니다.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 52428800, array['application/octet-stream'])
on conflict (id) do nothing;

create policy "evidence_select_own_tenant"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] = (select app.current_company_id())::text
  );

create policy "evidence_insert_own_tenant"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] = (select app.current_company_id())::text
  );
