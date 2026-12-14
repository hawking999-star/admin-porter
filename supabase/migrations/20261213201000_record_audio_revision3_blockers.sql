begin;

-- Preserve every source/reference. These rows are not eligible for automatic
-- requeue until their source or the storage capacity blocker is resolved.
update public.tracks
set metadata = coalesce(metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object(
  'audio_revision3_pending', true,
  'audio_revision3_blocker', case
    when storage_object_key like 'supabase-storage/%' then 'legacy_storage_unavailable'
    when id = 'f30e057e-25b7-43fb-bb61-9591ef892c16'::uuid then 'invalid_loudness_silent_source'
    when id = any(array[
      'f69afc3b-fa45-4cd3-b6ad-854741f63db7'::uuid,
      'f6d94744-83ce-4375-95ef-1bb5521f5523'::uuid,
      'f7129b2b-82ae-4026-a2fe-1c142c5d5799'::uuid
    ]) then 'storage_capacity'
    else 'managed_source_missing'
  end
)
where status = 'available'
  and coalesce(metadata#>>'{audio_v2,processing_revision}', '0')::integer < 3;

-- Correct the earlier completion wording: inaccessible sources were preserved,
-- never converted or replaced with unvalidated audio.
update public.app_release_notes
set content = pg_catalog.replace(content,
  'Catálogo de áudio integralmente padronizado em Opus',
  'Padronização em Opus das faixas processadas; fontes indisponíveis permanecem pendentes'),
  updated_at = pg_catalog.now()
where version_number = '2.8.5';

update public.app_notices
set title = 'Melhorias disponíveis; importações limitadas',
    message = E'As correções de turno, chamadas e capturas de tela estão disponíveis. A migração de áudio avançou, mas algumas faixas antigas ainda dependem da recuperação da fonte.\n\nNovos envios estão temporariamente limitados por falta de espaço no armazenamento. A reprodução das faixas disponíveis continua funcionando. Se precisar de suporte, envie uma captura da tela.',
    severity = 'warning', updated_at = pg_catalog.now()
where id = 'e1d0e665-182e-41bd-934a-85021dcf50f7'::uuid;

commit;
