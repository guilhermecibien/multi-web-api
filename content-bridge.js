// content-bridge.js — roda em qualquer dominio, na pagina /bridge.html do
// sistema (padrao definido no manifest: "*://*/bridge.html*").
// Ponte entre a pagina (bridge.js, mundo isolado) e o background da extensao.
// A pagina fala via window.postMessage (mesma origem); este script repassa
// pro background via chrome.runtime.sendMessage e devolve o resultado pra
// pagina do mesmo jeito. Tambem relaia mensagens assincronas (STATUS) vindas
// do background.
'use strict';

function relayToPage(payload) {
  window.postMessage(Object.assign({ __waBridge: true }, payload), window.location.origin);
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || !data.__waBridgeReq) return;

  chrome.runtime.sendMessage({ type: data.type, url: data.url, token: data.token }, (resp) => {
    const err = chrome.runtime.lastError;
    relayToPage({
      type: data.type + '_RESULT',
      ok: !err && !!resp && resp.ok !== false,
      resp: resp || null,
      error: err ? err.message : (resp && resp.error)
    });
  });
});

// Mensagens assincronas vindas do background (status de progresso).
chrome.runtime.onMessage.addListener((msg) => {
  relayToPage(msg);
});

// A pagina so recebe isso se o content-script rodou -> ou seja, se a
// extensao estiver instalada. Sinaliza presenca assim que o DOM existir.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => relayToPage({ type: 'EXTENSION_PRESENT' }));
} else {
  relayToPage({ type: 'EXTENSION_PRESENT' });
}
