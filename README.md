# Multi Web API (extensão)

Extensão Chrome própria para importar a sessão do WhatsApp Web automaticamente
para qualquer instalação deste sistema (Whaticket), sem depender de nenhum
relay ou domínio de terceiro.

## Como funciona (modo automático)

1. O sistema (frontend) abre `<seu-dominio>/bridge.html?init=1` numa aba nova
   e, em seguida, navega essa aba para
   `<seu-dominio>/bridge.html#p=<url/token em base64url>` — sem mudanças
   nesta parte, já existente em `frontend/public/bridge.html` e `bridge.js`.
2. `content-bridge.js` roda em **qualquer domínio**, desde que o caminho seja
   `/bridge.html` (`"matches": ["*://*/bridge.html*"]` no manifest) — isso é
   o que permite a mesma extensão funcionar em qualquer instalação vendida,
   sem precisar republicar por causa de domínio novo do cliente.
3. `bridge.js` manda `ARM` (arma a sessão com `url`/`token`) e depois
   `OPEN_WA`. O `background.js` abre `web.whatsapp.com`, espera o login
   (poll em `localStorage['last-wid-md']`) e avisa `STATUS: logged_in`.
4. Usuário clica "Extrair agora" → `FORCE_EXTRACT` → `background.js` injeta
   o motor de extração (`runWaDump`, baseado no projeto próprio
   `wa-web-dump-main.zip` da raiz do repositório) na aba do WhatsApp Web,
   e envia o JSON resultante **diretamente** via `fetch` para o `url` do
   próprio tenant, com `Authorization: Bearer <token>`.
5. Sucesso → limpa o storage local do WhatsApp Web daquele navegador (sem
   deslogar do servidor, só localmente) e fecha a aba, evitando o mesmo
   device ficar ativo ao mesmo tempo no navegador do cliente e no backend.

**Não existe relay**: os dados vão direto do navegador do cliente para o
backend do próprio tenant (o `url` embutido no blob veio do próprio sistema
dele). Nenhum servidor nosso ou de terceiro fica no meio.

## Permissões — trade-off consciente

- `content_scripts.matches: ["*://*/bridge.html*"]` + `host_permissions:
  ["http://*/*", "https://*/*"]`: necessário porque cada comprador roda em
  um domínio diferente e não sabemos esses domínios em tempo de build. Isso
  faz o Chrome mostrar o aviso "Ler e alterar todos os seus dados em todos
  os sites" na instalação, e a revisão da Chrome Web Store deve pedir
  justificativa de propósito único ao publicar.
- Alternativa mais discreta seria fixar um único domínio (como o concorrente
  `wpp.multiapiwa.com.br` faz) — mas isso exigiria manter um relay próprio
  no meio do caminho, o que foi descartado deliberadamente por segurança
  (nenhuma sessão de cliente passa por infraestrutura fora do próprio
  tenant).

## Plano B (manual)

`popup.html`/`popup.js` (também baseados no `wa-web-dump-main`) oferecem um
modo 100% manual, sem depender do `bridge.html`/detecção automática:
"Abrir/focar WhatsApp Web" → "Fazer dump & baixar JSON" (ou "Copiar creds")
→ colar/subir no modal "Importar sessão em JSON" já existente no frontend,
ou preencher "Enviar para uma API REST" com o endpoint/token gerados pelo
sistema.

## Testar sem publicar (modo desenvolvedor)

1. `chrome://extensions` → ative "Modo do desenvolvedor".
2. "Carregar sem compactação" → selecione esta pasta
   (`whatsapp-connector-extension/`).
3. Teste o fluxo normal pelo modal de conexão do sistema
   (`Abrir WhatsApp Web` → `Já instalei → Continuar`).

## Publicar na Chrome Web Store

- Precisa de conta de desenvolvedor Google (taxa única).
- Na ficha, será pedido: justificativa para `host_permissions` amplos
  (explicar que é um conector multi-tenant, cada instalação em domínio
  próprio do cliente), política de privacidade (deixar claro que a extensão
  não envia dados para servidores da própria extensão/desenvolvedor — só
  para o backend do próprio usuário, escolhido por ele).
- Revisão costuma levar de alguns dias a semanas para extensões com
  permissões sensíveis (acesso amplo a sites + extração de sessão).

## Arquivos

- `manifest.json` — MV3.
- `content-bridge.js` — ponte `postMessage` ↔ `chrome.runtime`, roda em
  `*/bridge.html*` de qualquer domínio.
- `background.js` — orquestra abertura/acompanhamento da aba do WhatsApp
  Web, extração (`runWaDump`) e envio direto ao backend do tenant; também
  contém `clearWaStorage` (limpeza local pós-envio).
- `popup.html` / `popup.js` — modo manual (Plano B).
