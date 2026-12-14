# Porter Music — Worker de download (Railway)

Este é o "robô" que baixa as músicas. Ele fica ligado 24h no Railway, de olho na
fila do Supabase. Quando você **aprova** um link do YouTube ou Spotify no admin, o admin
coloca um pedido na fila (`download_jobs`) e este worker faz o resto sozinho:

1. Lê o link do YouTube ou os metadados do Spotify (até `MAX_TRACKS` faixas).
2. Para Spotify, usa o cliente leve SpotipyFree apenas para ler metadados atuais.
3. Encaminha a URL canônica resolvida para o mesmo downloader do YouTube usado por links diretos.
4. Baixa o melhor áudio compatível e preserva MP3, AAC/M4A, Opus/WebM/Ogg, Vorbis ou FLAC; WAV vira FLAC, com **no máximo 40 MiB** por faixa.
5. Sobe cada arquivo pro **Cloudflare R2**.
6. Grava tudo nas tabelas `tracks` e `playlist_tracks` do Supabase.
6. Processa a fila backend de exclusões R2; só remove o registro global depois
   de o banco confirmar que a faixa continua sem referências.

Você acompanha o progresso na própria tela **Músicas** (por exemplo,
"Baixando 12/400" para uma playlist de Super Admin).

> Estado em 23/10/2026: o serviço remoto está desligado por falta de pagamento.
> O catálogo existente foi processado localmente; novas importações só voltam a
> ser automáticas depois que este worker for reativado ou substituído.

## Processamento local de emergência

Com Supabase CLI e Wrangler já autenticados, FFmpeg no `PATH` e o ambiente
`.venv-worker` instalado, execute na raiz do Admin:

```powershell
node scripts\run-audio-v2-remediation.mjs --workers 3
```

O comando busca apenas itens pendentes ou com falha, preserva codecs
compatíveis, valida o objeto publicado e troca a URL da faixa atomicamente. Ele
pode ser executado novamente sem duplicar faixas. O relatório fica em
`output/audio-v2-remediation-progress.json`; segredos não são gravados nele.

---

## O que você precisa me passar (as chaves)

Me mande estes valores e eu te ajudo a colar no Railway — ou você mesmo cola em
Variables. São 6 obrigatórios:

### Supabase (1 chave secreta)
1. `SUPABASE_SERVICE_ROLE_KEY` — no painel do Supabase:
   **Project Settings → API → Project API keys → `service_role` (secret) → Reveal/Copy**.
   ⚠️ É secreta. Só vive aqui no worker, nunca no app.

(`SUPABASE_URL` deve apontar para a produção: `https://cpokfffpppeigvdfbdqq.supabase.co`)

### Cloudflare R2 (5 valores)
2. `R2_ACCOUNT_ID` — Cloudflare → **R2** → canto direito mostra o *Account ID*.
3. `R2_BUCKET` — em produção, use o bucket gerenciado `porter-music-updates`.
4. `R2_ACCESS_KEY_ID` e 5. `R2_SECRET_ACCESS_KEY` — em **R2 → Manage R2 API Tokens
   → Create API Token** (permissão *Object Read & Write*). Ele mostra os dois valores
   **uma vez só** — copie na hora.
6. `R2_PUBLIC_BASE_URL` *(obrigatorio para tocar no app)* - se voce ligar o acesso publico do bucket
   (aba **Settings -> Public access / r2.dev**), cole a URL (ex.: `https://pub-xxxx.r2.dev`).
   Serve pra guardar o link tocavel de cada musica em `tracks.metadata.public_url`.

### CORS do R2 para o player

Alem do acesso publico, configure CORS no bucket R2. Sem isso, o arquivo pode abrir
via URL direta, mas o app Electron/browser pode falhar ao carregar o audio se usar
`fetch`, blob, Web Audio ou validacao de cabecalhos antes de tocar.

Configuracao recomendada do bucket:

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "Content-Type"],
    "ExposeHeaders": [
      "Accept-Ranges",
      "Content-Length",
      "Content-Range",
      "Content-Type"
    ],
    "MaxAgeSeconds": 86400
  }
]
```

---

## Como subir no Railway (passo a passo)

Você **não precisa programar nada**. Só cliques:

1. **Suba este projeto pro GitHub** (se ainda não está). A pasta `railway-worker/`
   precisa ir junto.
2. Entre em **railway.app → New Project → Deploy from GitHub repo** e escolha o repo.
3. Abra o serviço criado → **Settings → Root Directory** e coloque:
   ```
   railway-worker
   ```
   (assim o Railway usa o `Dockerfile` daqui — ele já instala ffmpeg, Deno e o yt-dlp.)
4. Vá em **Variables** e adicione as 6 chaves acima (mais `SUPABASE_URL`).
   Dá pra colar tudo de uma vez usando o **Raw Editor** e o conteúdo do
   arquivo `.env.example` como modelo.
5. Clique em **Deploy**. Acompanhe em **Deploy Logs** — deve aparecer:
   ```
   Worker iniciado. Aguardando jobs...
   ```
6. Pronto. Não precisa de domínio nem porta — é um worker de fundo.

---

## Testando

1. No admin, aprove uma playlist do **YouTube**.
2. Em segundos os logs do Railway mostram `Job ... — playlist ...` e `✓ 1/NN ...`.
3. Na tela **Músicas**, o selo muda para **Baixando** e depois **N baixadas**.

## Ajustes rápidos (opcionais)

No `Variables` do Railway dá pra mudar sem tocar em código:

O perfil final não é configurável por ambiente: todo áudio é convertido para
Ogg Opus VBR 192 kbps, 48 kHz, estéreo, -18 LUFS e no máximo -2 dBTP.

| Variável | Padrão | O que faz |
|---|---|---|
| `MAX_TRACKS` | 400 | Máximo técnico lido de uma playlist; a cota efetiva vem do Supabase |
| `MAX_TRACK_DURATION_SECONDS` | 960 | Duração máxima de cada faixa, em segundos |
| `MAX_FILE_MB` | 40 | Tamanho máximo do objeto final |
| `R2_MAX_BUCKET_BYTES` | 9500000000 | Teto operacional de 9,5 GB. Não desativar durante a migração; gravações aguardam espaço sem remover objetos referenciados. |
| `POLL_SECONDS` | 10 | De quanto em quanto tempo checa a fila |
| `MAX_ATTEMPTS` | 3 | Tentativas do job antes de marcar erro |
| `MAX_CONCURRENT_JOBS` | 1 | Limite global de jobs ativos entre todas as réplicas |
| `TRACK_CONCURRENCY` | 2 | Faixas processadas simultaneamente dentro do mesmo job |
| `TRACK_MAX_ATTEMPTS` | 2 | Máximo de claims/tentativas por faixa |
| `STALE_JOB_SECONDS` | 1800 | Recupera jobs abandonados após 30 minutos sem progresso |
| `STALE_JOB_CHECK_SECONDS` | 60 | Intervalo da verificação de jobs abandonados |
| `GLOBAL_FAILURE_ABORT_THRESHOLD` | 3 | Pausa após vídeos distintos falharem sem nenhum download bem-sucedido |
| `YOUTUBE_CIRCUIT_OPEN_SECONDS` | 900 | Pausa a fila após bloqueio global sem consumir novas tentativas por faixa |
| `SPOTIFY_METADATA_TIMEOUT_SECONDS` | 600 | Tempo máximo para ler os metadados atuais do Spotify |
| `SPOTIFY_SEARCH_LIMIT` | 5 | Candidatos do YouTube comparados para cada faixa do Spotify |
| `REQUEST_TIMEOUT_SECONDS` | 3600 | Tempo máximo da solicitação inteira |
| `SPOTIFY_RESOLVER_URL` | vazio | URL de um resolver interno separado; vazio usa SpotipyFree neste worker Docker |
| `SPOTIFY_RESOLVER_TOKEN` | vazio | Token secreto do resolver interno; obrigatório somente com a URL preenchida |
| `SPOTIFY_RESOLVER_ALLOW_PRIVATE` | false | Permite endpoint privado apenas quando explicitamente necessário |
| `POT_PROVIDER_BASE_URL` | vazio | URL privada do provedor automático de PO Token; cookies ficam como fallback |
| `YTDLP_IMPERSONATE_TARGET` | `chrome` | Perfil de navegador do `curl_cffi` usado nos downloads do YouTube; vazio desativa |
| `YT_PLAYER_CLIENTS` | `mweb,default,android_vr,web_safari,web_embedded` | Ordem dos clientes; `default`, `android_vr` e `web_embedded` nunca recebem o provedor |

### Segurança do importador

- somente hosts oficiais do YouTube e Spotify entram no downloader;
- toda URL é normalizada e validada novamente no backend;
- processos recebem listas de argumentos, sem `shell=True`;
- o resolver HTTP não segue redirects e limita o tamanho da resposta;
- tokens, cookies e chaves são removidos de logs e erros persistidos;
- o claim da fila é atômico, usa `SKIP LOCKED` e respeita o limite global;
- `SUPABASE_SERVICE_ROLE_KEY`, R2 e token do resolver existem somente no Worker.
- `mweb`/`web_safari` usam PO Token; `default`/`android_vr`/`web_embedded` são fallbacks
  independentes, e cookies só entram depois das tentativas públicas compatíveis.
- a imagem inclui Deno fixado, runtime recomendado pelo `yt-dlp` para resolver os
  desafios JavaScript do YouTube e disponibilizar os formatos de áudio completos.
- uma retomada é aditiva e, se a leitura do Spotify falhar, reutiliza o snapshot
  validado do mesmo envio; vínculos existentes em `playlist_tracks` não são apagados.
- cada novo envio exige leitura fresca do Spotify; snapshots de outras solicitações
  nunca são usados. Falhas transitórias aguardam 1 e 5 minutos antes da terceira tentativa.

## Como ele respeita os limites

- **170 ou 400 faixas na principal:** consulta no Supabase a cota do dono da playlist.
  Contas Super Admin ativas recebem 400; as demais permanecem com 170. Duplicadas não consomem vaga.
- **960 segundos/faixa:** descarta faixas sem duração confirmada ou acima desse teto.
- **Spotify sem áudio:** SpotipyFree fornece somente metadados; busca e MP3 continuam vindo do YouTube.
- **Um só importador:** Spotify e YouTube usam a mesma validação de duração, conversão MP3,
  deduplicação, upload R2, cadastro em `tracks` e vínculo em `playlist_tracks`.
- **Confiança não bloqueia:** uma correspondência encontrada não é rejeitada apenas por pontuação automática.
- **Revisão por sinais:** termos como `live`, `remix`, `cover`, `karaoke`, `instrumental`,
  `sped up`, `slowed`, `nightcore`, `acoustic`, `reverb` e `remastered`, ou uma diferença
  relevante de duração, marcam `review_recommended`; a faixa continua elegível para importação.

## Acompanhamento por faixa

Um álbum ou playlist continua sendo uma única solicitação. O worker registra em
`playlist_request_tracks` uma linha por faixa encontrada, com estados como
`resolved`, `processing`, `completed`, `not_found`, `duration_exceeded` e
`playlist_limit_exceeded`. O Worker agenda um pequeno lote por vez e reconta a
ocupação da playlist principal após cada inclusão. Ao chegar à cota retornada pelo Supabase, nenhuma nova
faixa chega ao downloader; as demais ficam registradas como fora do limite e o
relatório exibido no Admin informa a quantidade excluída. Isso não falha a
solicitação inteira.
- **Qualidade preservada:** arquivos já comprimidos não são recodificados; WAV vira FLAC e codecs incompatíveis usam Opus.
- **40 MiB/faixa:** objetos acima do limite são rejeitados antes da publicação.

## Processamento assíncrono e retomada

- A aprovação apenas cria um registro em `download_jobs` e retorna; nenhuma
  requisição HTTP permanece aberta durante a importação.
- O Worker consulta a fila em segundo plano e faz claim atômico com
  `FOR UPDATE SKIP LOCKED`.
- Cada faixa também possui claim, contador de tentativas e lock próprios.
- Faixas concluídas não são apagadas quando o Worker reinicia. Um job abandonado
  volta para a fila e continua somente nos itens ainda processáveis.
- `TRACK_CONCURRENCY` controla o pequeno pool interno de downloads e
  `TRACK_MAX_ATTEMPTS` limita as tentativas individuais.

Limitação atual: a fila usa polling no Postgres, portanto a latência para começar
um job pode chegar a `POLL_SECONDS`. O desenho prioriza simplicidade e a
infraestrutura já utilizada pelo projeto; não requer Redis, RabbitMQ ou outro
serviço de filas.
