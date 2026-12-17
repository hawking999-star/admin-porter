# Implantação do áudio revision 3

Este roteiro aplica o perfil Ogg Opus 192 kbps VBR, 48 kHz, estéreo, -18 LUFS
e -2 dBTP sem publicar arquivos brutos e sem ultrapassar o teto de 9,5 GB do
R2.

## Ordem de implantação

1. Pause os consumidores de `music_import_tasks` e qualquer execução do
   reprocessador local.
2. Implante o gateway e confirme GET, HEAD, Range, `audio/ogg` e CORS para uma
   chave `.opus` de teste.
3. Aplique a migração
   `20261204120000_standardize_audio_opus_revision3.sql` e implante a Edge
   Function `music-upload`.
4. Implante o Railway worker com FFmpeg/FFprobe e a variável
   `R2_MAX_BUCKET_BYTES=9500000000` (ou mantenha um valor já configurado que
   seja menor).
5. Implante o Admin e, por último, distribua a versão do player que reconhece a
   revisão 3.
6. Libere novas ingestões somente depois de um upload administrativo terminar
   como `.opus` revision 3.

## Canário e lotes

1. No Admin, em **Músicas > Processamento**, use **Canário (10)**.
2. Execute o processador local com `--limit 10 --workers 2`.
3. Prossiga somente quando o resumo retornar `failed: 0` e
   `cleanup_pending: 0`. O script valida Range/MIME/tamanho, troca a referência
   atomicamente e drena a fila segura de exclusão.
4. Use **Lote (25)** e execute o processador com `--limit 25 --workers 2`.
5. Repita o passo anterior. A RPC bloqueia o próximo lote enquanto houver
   remediações ativas ou objetos antigos aguardando exclusão.

Interrompa a migração em qualquer falha de validação, em
`R2_STORAGE_CAPACITY_LIMIT`, ou se HEAD/Range/reprodução não confirmarem o novo
objeto. As faixas de origem legada inacessível permanecem preservadas e com
estado pendente; não tente excluí-las nem substituí-las até a origem voltar a
responder.
