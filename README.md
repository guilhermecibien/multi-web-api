# Multi Web API Extension

Extensão para Chrome desenvolvida para apoiar a integração entre o WhatsApp Web e a plataforma, com foco em instalação simples, operação previsível e compatibilidade com múltiplos domínios.

## Visão geral

A extensão atua como componente de apoio ao fluxo de conexão do sistema, permitindo:

- abrir e monitorar o WhatsApp Web a partir do navegador;
- integrar a sessão ao fluxo do aplicativo;
- oferecer um modo manual para casos em que a automação não esteja disponível;
- manter a operação no navegador do usuário, sem depender de serviços intermediários.

## Funcionalidades

- Compatibilidade com o fluxo automático de conexão.
- Suporte à execução em domínios diferentes.
- Alternativa manual por meio do popup da extensão.
- Estrutura separada entre ponte de comunicação, background e interface.

## Instalação em modo desenvolvedor

1. Abra `chrome://extensions`.
2. Ative o `Modo do desenvolvedor`.
3. Clique em `Carregar sem compactação`.
4. Selecione a pasta deste projeto.

## Estrutura do projeto

- `manifest.json` - configuração da extensão.
- `background.js` - orquestra o fluxo principal da extensão.
- `content-bridge.js` - ponte de comunicação entre a página e a extensão.
- `popup.html` / `popup.js` - interface manual da extensão.
- `icons/` - ícones utilizados pela extensão.

## Observações

- A extensão utiliza permissões amplas para funcionar em diferentes domínios.
- Recomenda-se revisar as políticas internas do ambiente antes de publicar em produção.
- Para distribuição pública, valide também os requisitos da Chrome Web Store.

## Aviso de marca

Esta extensão não é afiliada, endossada ou patrocinada pelo WhatsApp Inc., Meta
Platforms, Inc. ou qualquer empresa do grupo Meta. "WhatsApp" é marca registrada
de seus respectivos proprietários. A menção a "WhatsApp Web" descreve apenas a
compatibilidade funcional da extensão.
