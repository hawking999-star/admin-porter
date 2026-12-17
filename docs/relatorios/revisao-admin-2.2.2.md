# Revisão do Porter Admin — versão 2.2.2 (16/12/2026)

## Bugs corrigidos

| # | Onde | Problema | Correção |
|---|---|---|---|
| 1 | Músicas › Biblioteca › Enviar músicas | "Cancelar" não limpava arquivos nem a declaração. Ao abrir o envio de outra playlist, os arquivos antigos continuavam selecionados e o botão "Enviar" ficava liberado (risco de enviar para a playlist errada). | O diálogo é recriado a cada abertura e sempre começa vazio. |
| 2 | Músicas › painel de detalhes | Ao aprovar ou rejeitar com um filtro de status ativo, ou ao abrir "Revisar" na Biblioteca para um pedido com mais de 7 dias, o painel ficava preso em "Carregando detalhes..." para sempre. | Mostra a mensagem "Esta solicitação não aparece mais com os filtros atuais" e um botão Fechar. |
| 3 | Login e permissões | A revalidação automática (a cada 30s, ao voltar para a aba ou ao reconectar) tratava falha de internet como "sem permissão": mostrava "Acesso negado" e apagava os dados da tela. | Falha de rede mantém o acesso e tenta de novo depois. Conta desativada continua sendo bloqueada. Dois testes novos. |
| 4 | Músicas › Biblioteca (cards) | "Com playlists", "Músicas importadas" e "Importações com erro" contam só a página atual, sem avisar. | Os cards mostram "Nesta página" quando há mais páginas. |
| 5 | Segurança | `react-router` 7.18.4 tinha 2 vulnerabilidades altas. Ferramentas de teste (`vitest`, `undici`, `source-map-js`) também tinham alertas. | Atualizados para versões de manutenção. `npm audit` não aponta mais nenhuma vulnerabilidade. |

### Encontrados no teste de telas (com login)

| # | Onde | Problema | Correção |
|---|---|---|---|
| 6 | Músicas › Biblioteca (janela estreita) | Os cartões dos operadores se sobrepunham: a foto cobria o texto e o nome sumia. | O layout em linha agora só entra em telas a partir de 1280 px. |
| 7 | Músicas › Processamento | Os status apareciam em inglês ("healthy"). | Agora aparecem em português ("Saudável", "Instável" etc.). |
| 8 | Músicas › Biblioteca › faixas | A coluna "#" repetia números (0, 1, 1, 2, 2…), copiados das posições gravadas no banco. | A tela numera as faixas pela ordem em que aparecem. |
| 9 | Músicas (introduzido nesta revisão) | Dois diálogos usavam a mesma chave interna, o que gerava aviso no console. | Cada diálogo ganhou uma chave própria. |
| 10 | `.env` local | A chave pública do Supabase estava desatualizada e o login local dava "Invalid API key". A produção não foi afetada. | Substituída pela chave pública atual. Backup em `.env.bak-2026-12-16`. |

Todas as 11 telas do menu abriram sem erro. As 4 áreas de Músicas e os painéis de detalhe também foram testados, só para leitura.

## Organização

- A tela de Músicas foi dividida: o `MusicasPage.tsx` passou de cerca de 4.400 para cerca de 850 linhas, distribuídas em arquivos por área (`PlaylistList`, `DetailPanel`, `OperatorLibraryPanel`, `MusicStorageSection`, `AudioProcessingSection`, `MusicasDialogs`, `RequestsToolbar`, `useMusicMutations`, `helpers`…). Nenhuma função ou texto foi perdido, e isso foi conferido por script.
- Oito diálogos de confirmação repetidos foram trocados por um componente único, `ConfirmActionDialog`.
- Removidos 25 componentes de interface sem uso, 23 dependências sem uso e 7 funções mortas.
- `docs/` foi organizada em `app-handoff/`, `relatorios/`, `operacao/` e `audit/`, com um `README.md` de índice. Notas soltas da raiz foram movidas para lá.
- `baixar_spotify_manual.bat` foi movido para `scripts/`.

## Pendências e observações (não alteradas)

- Na tela de login larga, os títulos dos três cartões da esquerda aparecem cortados ("Operação e…").
- `AtualizacoesPage.tsx` (cerca de 2.400 linhas) é o próximo candidato a ser dividido, do mesmo jeito que Músicas.
- O pacote principal do site tem cerca de 713 kB, e a compilação avisa que passa de 500 kB.
- O ambiente `.venv-worker` usa Python 3.13. O projeto pede 3.12, que não está instalado. Os testes passam mesmo assim.
- `tmp/supabase-recovery/` guarda cerca de 74 MB de cópias de dados da produção. Vale guardar em local seguro ou apagar.
- `output/` guarda logs antigos da migração de áudio.
- O worker no Railway continua desligado segundo `railway-worker/README.md`, mas a tela de Processamento mostra o worker "Online", com sinal de vida recente. Vale confirmar onde ele está rodando.
- **Dados:** a Armazenamento aponta 13 faixas cujos arquivos não existem mais no R2. Essas faixas não tocam até a origem ser recuperada.
- **Dados:** há playlists com posições repetidas no banco (por exemplo, a da Carolina Sousa). A tela foi corrigida, mas vale conferir se o app do operador ordena as faixas corretamente.
- Na Visão Geral, em janela estreita, a linha de filtros passa da borda direita.
- Os títulos das telas não batem com o menu: o menu diz "Relatórios" e a tela diz "Analytics"; o menu diz "Logs do sistema" e a tela diz "Logs".
