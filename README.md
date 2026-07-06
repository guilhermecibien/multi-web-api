# Multi Web API Extension

Extensao para Chrome desenvolvida para apoiar a integracao entre o WhatsApp Web e a plataforma, com foco em instalacao simples, operacao previsivel e compatibilidade com multiplos dominios.

## Visao geral

A extensao atua como componente de apoio ao fluxo de conexao do sistema, permitindo:

- abrir e monitorar o WhatsApp Web a partir do navegador;
- integrar a sessao ao fluxo do aplicativo;
- oferecer um modo manual para casos em que a automacao nao esteja disponivel;
- manter a operacao no navegador do usuario, sem depender de servicos intermediarios.

## Funcionalidades

- Compatibilidade com o fluxo automatico de conexao.
- Suporte a execucao em dominios diferentes.
- Alternativa manual por meio do popup da extensao.
- Estrutura separada entre ponte de comunicacao, background e interface.

## Instalacao em modo desenvolvedor

1. Abra `chrome://extensions`.
2. Ative o `Modo do desenvolvedor`.
3. Clique em `Carregar sem compactacao`.
4. Selecione a pasta deste projeto.

## Estrutura do projeto

- `manifest.json` - configuracao da extensao.
- `background.js` - orquestra o fluxo principal da extensao.
- `content-bridge.js` - ponte de comunicacao entre a pagina e a extensao.
- `popup.html` / `popup.js` - interface manual da extensao.
- `icons/` - icones utilizados pela extensao.

## Observacoes

- A extensao utiliza permissoes amplas para funcionar em diferentes dominios.
- Recomenda-se revisar as politicas internas do ambiente antes de publicar em producao.
- Para distribuicao publica, valide tambem os requisitos da Chrome Web Store.
