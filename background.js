// background.js — orquestra o fluxo automatico: arma a sessao (ARM), abre e
// acompanha a aba do WhatsApp Web (OPEN_WA), detecta login, extrai a sessao
// quando o bridge.html pede (FORCE_EXTRACT) e envia direto para o backend do
// tenant usando a url/token recebidos do proprio sistema (nunca um relay
// nosso: cada instalacao do Whaticket fala direto com a extensao).
'use strict';

const WA_URL = 'https://web.whatsapp.com/';
const LOGIN_POLL_INTERVAL_MS = 1500;
const LOGIN_POLL_MAX_ATTEMPTS = 180; // ~4.5 min

let armed = null; // { url, token, connectorTabId }
let waTabId = null;
let loginTimer = null;
let loginAttempts = 0;

function sendStatus(step, extra) {
  if (!armed || !armed.connectorTabId) return;
  chrome.tabs
    .sendMessage(armed.connectorTabId, Object.assign({ type: 'STATUS', step }, extra || {}))
    .catch(() => {});
}

function stopLoginPolling() {
  if (loginTimer) {
    clearInterval(loginTimer);
    loginTimer = null;
  }
  loginAttempts = 0;
}

function probeLogin() {
  try {
    const wid = JSON.parse(localStorage.getItem('last-wid-md') || 'null');
    return { loggedIn: !!wid };
  } catch (e) {
    return { loggedIn: false };
  }
}

function startLoginPolling() {
  stopLoginPolling();
  loginTimer = setInterval(async () => {
    loginAttempts += 1;

    if (!waTabId) {
      stopLoginPolling();
      return;
    }

    try {
      await chrome.tabs.get(waTabId);
    } catch (e) {
      stopLoginPolling();
      sendStatus('error', { error: 'A aba do WhatsApp Web foi fechada.', canRetry: true });
      return;
    }

    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: waTabId },
        world: 'MAIN',
        func: probeLogin
      });
      if (result && result.loggedIn) {
        stopLoginPolling();
        sendStatus('logged_in');
        return;
      }
    } catch (e) {
      // aba ainda carregando ou navegou; tenta de novo no proximo tick
    }

    if (loginAttempts >= LOGIN_POLL_MAX_ATTEMPTS) {
      stopLoginPolling();
      sendStatus('error', { error: 'Tempo esgotado esperando login no WhatsApp Web.', canRetry: true });
    }
  }, LOGIN_POLL_INTERVAL_MS);
}

async function handleArm(msg, sender) {
  if (!msg.url || !msg.token) {
    return { ok: false, error: 'url/token ausentes.' };
  }
  armed = {
    url: msg.url,
    token: msg.token,
    connectorTabId: sender && sender.tab ? sender.tab.id : null
  };
  waTabId = null;
  stopLoginPolling();
  return { ok: true };
}

async function handleOpenWa() {
  if (!armed) {
    return { ok: false, error: 'Sessao nao armada. Recarregue a pagina.' };
  }
  try {
    const tab = await chrome.tabs.create({ url: WA_URL });
    waTabId = tab.id;
    startLoginPolling();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

async function handleForceExtract() {
  if (!armed || !waTabId) {
    return { ok: false, error: 'Nada para extrair. Abra o WhatsApp Web primeiro.' };
  }

  sendStatus('extracting');

  let dumpResult;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: waTabId },
      world: 'MAIN', // necessario para acessar __d/require e os modulos internos do wa-web
      func: runWaDump,
      args: [{ triggerDownload: false }]
    });
    dumpResult = result;
  } catch (e) {
    const error = e && e.message ? e.message : String(e);
    sendStatus('error', { error, canRetry: true });
    return { ok: false, error };
  }

  if (!dumpResult || dumpResult.error) {
    const error = (dumpResult && dumpResult.error) || 'O dump nao retornou nada.';
    sendStatus('error', { error, canRetry: true });
    return { ok: false, error };
  }

  sendStatus('sending');

  try {
    const resp = await fetch(armed.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + armed.token
      },
      body: dumpResult.json
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      const error = 'HTTP ' + resp.status + (text ? ': ' + text.slice(0, 300) : '');
      sendStatus('error', { error, canRetry: true });
      return { ok: false, error };
    }

    const closingTabId = waTabId;
    waTabId = null;
    armed = null;

    // Limpa a copia local da sessao (sem deslogar do servidor) para evitar o
    // mesmo device rodando ao mesmo tempo no navegador e no backend do tenant.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: closingTabId },
        world: 'MAIN',
        func: clearWaStorage
      });
    } catch (e) {
      // best-effort; se falhar, a sessao no backend ja foi gravada mesmo assim
    }

    sendStatus('done');

    try {
      if (closingTabId) await chrome.tabs.remove(closingTabId);
    } catch (e) {
      // aba pode ja ter sido fechada pelo usuario, sem problema
    }

    return { ok: true };
  } catch (e) {
    const error = e && e.message ? e.message : String(e);
    sendStatus('error', { error, canRetry: true });
    return { ok: false, error };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  (async () => {
    let resp;
    switch (msg.type) {
      case 'ARM':
        resp = await handleArm(msg, sender);
        break;
      case 'OPEN_WA':
        resp = await handleOpenWa();
        break;
      case 'FORCE_EXTRACT':
        resp = await handleForceExtract();
        break;
      default:
        resp = { ok: false, error: 'Tipo de mensagem desconhecido: ' + msg.type };
    }
    sendResponse(resp);
  })();

  return true; // mantem o canal aberto para a resposta assincrona
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === waTabId) {
    waTabId = null;
    stopLoginPolling();
  }
});

/**
 * Apaga IndexedDB/localStorage/sessionStorage/caches/service-workers do
 * origin SEM chamar o logout do WhatsApp — o dispositivo continua registrado
 * no servidor, entao a sessao ja enviada ao backend do tenant segue valida.
 * Um logout normal invalidaria as credenciais que acabamos de exportar.
 * Serializada e injetada no MAIN world; precisa ficar autocontida.
 */
async function clearWaStorage() {
  const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
  try {
    let names = [];
    try {
      if (indexedDB.databases) names = (await indexedDB.databases()).map((d) => d.name).filter(Boolean);
    } catch {}
    const known = ['signal-storage', 'wawc_db_enc', 'model-storage', 'wawc-db', 'wam'];
    for (const name of Array.from(new Set(names.concat(known)))) {
      await withTimeout(
        new Promise((res) => {
          const req = indexedDB.deleteDatabase(name);
          req.onsuccess = () => res();
          req.onerror = () => res();
          req.onblocked = () => res();
        }),
        1500
      );
    }
    try { localStorage.clear(); } catch {}
    try { sessionStorage.clear(); } catch {}
    try {
      if (self.caches) for (const k of await caches.keys()) await caches.delete(k);
    } catch {}
    try {
      if (navigator.serviceWorker) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) await r.unregister();
      }
    } catch {}
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

/**
 * Extrai as credenciais de sessao (device + app-state) do WhatsApp Web.
 * Serializada e injetada na pagina no MAIN world (unico jeito de acessar os
 * modulos internos do wa-web). Precisa ficar 100% autocontida, sem closures
 * externas. Retorna { json, summary } ou { error }.
 *
 * Motor de extracao do projeto proprio wa-web-dump (ver wa-web-dump-main.zip
 * na raiz do repositorio) — nao foi copiado de nenhuma extensao de terceiros.
 */
async function runWaDump(opts) {
  const triggerDownload = !opts || opts.triggerDownload !== false;
  try {
    function bytesToB64(bytes) {
      if (!bytes) return null;
      let u;
      if (bytes instanceof Uint8Array) u = bytes;
      else if (bytes instanceof ArrayBuffer) u = new Uint8Array(bytes);
      else if (typeof bytes === 'string') {
        u = Uint8Array.from(bytes, (c) => c.charCodeAt(0));
      } else return null;
      const chunks = [];
      const STEP = 0x8000;
      for (let i = 0; i < u.length; i += STEP) {
        chunks.push(String.fromCharCode.apply(null, u.subarray(i, i + STEP)));
      }
      return btoa(chunks.join(''));
    }

    function bufWrap(bytes) {
      const b = bytesToB64(bytes);
      return b == null ? null : { type: 'Buffer', data: b };
    }

    function deepBufWrap(value) {
      if (value == null) return value;
      if (value instanceof Uint8Array || value instanceof ArrayBuffer) return bufWrap(value);
      if (Array.isArray(value)) return value.map(deepBufWrap);
      if (typeof value === 'object') {
        const out = {};
        for (const k of Object.keys(value)) {
          if (k === '$$unknownFieldCount') continue;
          out[k] = deepBufWrap(value[k]);
        }
        return out;
      }
      return value;
    }

    function open(name) {
      return new Promise((res, rej) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
    }

    function getAll(db, store) {
      return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAll();
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
    }

    async function decryptRegMaterial(obj) {
      if (!obj || !obj.encKey || !obj.value) return null;
      const counter = new Uint8Array(16);
      const ct = obj.value instanceof Uint8Array ? obj.value : new Uint8Array(obj.value);
      const out = await crypto.subtle.decrypt(
        { name: 'AES-CTR', length: 128, counter },
        obj.encKey,
        ct
      );
      return new Uint8Array(out);
    }

    function getWaModule(name) {
      try {
        if (typeof require === 'function') return require(name);
      } catch {}
      try {
        if (typeof __d === 'function') {
          let captured;
          const sentinel = '__waDumpProbe_' + Math.random().toString(36).slice(2);
          __d(sentinel, [name], function (_t, _n, _r, _o) {
            captured = _o(name);
          });
          if (typeof __d.require === 'function') {
            captured = captured ?? __d.require(name);
          }
          if (captured) return captured;
        }
      } catch {}
      return null;
    }

    async function getNoiseInfoViaInternalModule() {
      const infoStore = getWaModule('WAWebUserPrefsInfoStore');
      if (!infoStore?.waNoiseInfo?.get) return null;
      try {
        const decrypted = await infoStore.waNoiseInfo.get();
        if (!decrypted?.staticKeyPair) return null;
        return {
          pubKey: new Uint8Array(decrypted.staticKeyPair.pubKey),
          privKey: new Uint8Array(decrypted.staticKeyPair.privKey)
        };
      } catch (e) {
        console.warn('[wa-connector] internal module getNoiseInfo failed:', e);
        return null;
      }
    }

    async function getNoiseInfoFallback() {
      const saltJson = localStorage.getItem('WAWebEncKeySalt');
      const noiseJson = localStorage.getItem('WANoiseInfo');
      const ivJson = localStorage.getItem('WANoiseInfoIv');
      if (!saltJson || !noiseJson || !ivJson) return null;

      const saltBytes = Uint8Array.from(atob(JSON.parse(saltJson)), (c) => c.charCodeAt(0));
      const noiseObj = JSON.parse(noiseJson);
      const ivs = JSON.parse(ivJson).map((b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));
      const encPub = Uint8Array.from(atob(noiseObj.pubKey), (c) => c.charCodeAt(0));
      const encPriv = Uint8Array.from(atob(noiseObj.privKey), (c) => c.charCodeAt(0));

      const dbEnc = await open('wawc_db_enc');
      const baseRows = await getAll(dbEnc, 'keys');
      dbEnc.close();
      if (!baseRows?.length) return null;

      for (const row of baseRows) {
        const baseKey = row.key;
        const candidateInfos = [new Uint8Array(1)];
        for (const info of candidateInfos) {
          try {
            const aesKey = await crypto.subtle.deriveKey(
              { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info },
              baseKey,
              { name: 'AES-CBC', length: 128 },
              false,
              ['decrypt']
            );
            const pub = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: ivs[1] }, aesKey, encPub);
            const priv = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: ivs[2] }, aesKey, encPriv);
            return { pubKey: new Uint8Array(pub), privKey: new Uint8Array(priv) };
          } catch {}
        }
      }
      return null;
    }

    async function getNoiseKey() {
      const viaModule = await getNoiseInfoViaInternalModule();
      if (viaModule) return viaModule;
      const viaFallback = await getNoiseInfoFallback();
      if (viaFallback) return viaFallback;
      console.warn('[wa-connector] FAILED to obtain noise key. Continuing without noiseKey.');
      return null;
    }

    async function getModelTable(schemaModuleName, tableGetterName) {
      const mod = getWaModule(schemaModuleName);
      const getter = mod?.[tableGetterName];
      if (typeof getter !== 'function') return [];
      try {
        const rows = await getter().all();
        return Array.isArray(rows) ? rows : [];
      } catch (e) {
        console.warn(`[wa-connector] ${schemaModuleName}.${tableGetterName}().all() failed:`, e);
        return [];
      }
    }

    function toUint8(v) {
      if (v == null) return null;
      if (v instanceof Uint8Array) return v;
      if (v instanceof ArrayBuffer) return new Uint8Array(v);
      if (typeof v === 'object' && v.buffer instanceof ArrayBuffer) {
        return new Uint8Array(v.buffer, v.byteOffset ?? 0, v.byteLength ?? v.buffer.byteLength);
      }
      if (typeof v === 'string') return Uint8Array.from(v, (c) => c.charCodeAt(0));
      return null;
    }

    const sg = await open('signal-storage');
    const [meta, signedPrekey] = await Promise.all([
      getAll(sg, 'signal-meta-store'),
      getAll(sg, 'signed-prekey-store')
    ]);
    sg.close();

    const metaMap = {};
    for (const r of meta) metaMap[r.key] = r.value;

    const staticPub = await decryptRegMaterial(metaMap.signal_static_pubkey);
    const staticPriv = await decryptRegMaterial(metaMap.signal_static_privkey);
    const noise = await getNoiseKey();
    const advSignedIdentity = metaMap.adv_signed_identity
      ? deepBufWrap(metaMap.adv_signed_identity)
      : null;

    const [syncKeysRows, collectionVersionRows, syncActionsRows] = await Promise.all([
      getModelTable('WAWebSchemaSyncKeys', 'getSyncKeysTable'),
      getModelTable('WAWebSchemaCollectionVersion', 'getCollectionVersionTable'),
      getModelTable('WAWebSchemaSyncActions', 'getSyncActionsTable')
    ]);

    let advSecretKey = null;
    try {
      const v = await getWaModule('WAWebUserPrefsMultiDevice')?.getADVSecretKey?.();
      if (typeof v === 'string') advSecretKey = Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
      else if (v) advSecretKey = toUint8(v);
    } catch {}

    const appStateSyncKeys = syncKeysRows
      .map((r) => {
        const keyId = toUint8(r.keyId);
        const keyData = toUint8(r.keyData);
        if (!keyId || !keyData) return null;
        return {
          keyId: bufWrap(keyId),
          keyData: bufWrap(keyData),
          timestamp: r.timestamp ?? 0,
          ...(r.fingerprint ? { fingerprint: r.fingerprint } : {}),
          ...(r.keyEpoch !== undefined ? { keyEpoch: r.keyEpoch } : {})
        };
      })
      .filter(Boolean);

    const indexValueByCollection = new Map();
    for (const a of syncActionsRows) {
      const im = toUint8(a.indexMac);
      const vm = toUint8(a.valueMac);
      if (!a.collection || !im || !vm) continue;
      const map = indexValueByCollection.get(a.collection) ?? {};
      map[bytesToB64(im)] = bufWrap(vm);
      indexValueByCollection.set(a.collection, map);
    }

    const appStateVersions = collectionVersionRows
      .map((r) => {
        const ltHash = toUint8(r.ltHash);
        if (!r.collection || !ltHash) return null;
        return {
          collection: r.collection,
          version: r.version ?? 0,
          hash: bufWrap(ltHash),
          indexValueMap: indexValueByCollection.get(r.collection) ?? {}
        };
      })
      .filter(Boolean);

    const lastWidMd = (() => {
      try {
        return JSON.parse(localStorage.getItem('last-wid-md') ?? 'null');
      } catch {
        return null;
      }
    })();
    const lid = (() => {
      try {
        return JSON.parse(localStorage.getItem('WALid') ?? 'null');
      } catch {
        return null;
      }
    })();
    const meDisplayName = (() => {
      try {
        return JSON.parse(localStorage.getItem('me-display-name') ?? 'null');
      } catch {
        return null;
      }
    })();

    function widToJid(wid) {
      if (!wid || typeof wid !== 'string') return null;
      const at = wid.lastIndexOf('@');
      const head = at >= 0 ? wid.slice(0, at) : wid;
      const server = at >= 0 ? wid.slice(at + 1) : 's.whatsapp.net';
      const colon = head.indexOf(':');
      const userAndAgent = colon >= 0 ? head.slice(0, colon) : head;
      const device = colon >= 0 ? Number(head.slice(colon + 1)) : 0;
      const dot = userAndAgent.indexOf('.');
      const user = dot >= 0 ? userAndAgent.slice(0, dot) : userAndAgent;
      return `${user}:${device}@${server}`;
    }

    const dump = {
      device: {
        registrationId: metaMap.signal_reg_id ?? null,
        noiseKey: noise
          ? { pubKey: bufWrap(noise.pubKey), privKey: bufWrap(noise.privKey) }
          : null,
        identityKey:
          staticPub && staticPriv
            ? { pubKey: bufWrap(staticPub), privKey: bufWrap(staticPriv) }
            : null,
        signedPreKey: signedPrekey[signedPrekey.length - 1]
          ? {
              keyId: signedPrekey[signedPrekey.length - 1].keyId,
              keyPair: {
                pubKey: bufWrap(signedPrekey[signedPrekey.length - 1].keyPair.pubKey),
                privKey: bufWrap(signedPrekey[signedPrekey.length - 1].keyPair.privKey)
              },
              signature: bufWrap(signedPrekey[signedPrekey.length - 1].signature)
            }
          : null,
        advSecretKey: advSecretKey ? bufWrap(advSecretKey) : bufWrap(new Uint8Array(0)),
        account: advSignedIdentity,
        meJid: widToJid(lastWidMd),
        meLid: widToJid(lid),
        meDisplayName: meDisplayName ?? null,
        platform: 'web'
      },
      appStateSyncKeys,
      appStateVersions
    };

    const summary = {
      regId: dump.device.registrationId,
      meJid: dump.device.meJid,
      meLid: dump.device.meLid,
      hasNoiseKey: !!dump.device.noiseKey,
      hasIdentityKey: !!dump.device.identityKey,
      hasSignedPreKey: !!dump.device.signedPreKey,
      appStateSyncKeys: dump.appStateSyncKeys.length,
      appStateVersions: dump.appStateVersions.length
    };

    const json = JSON.stringify(dump, null, 2);

    if (triggerDownload) {
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'wa-web-dump.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch (e) {
        console.warn('[wa-connector] page-side download failed:', e);
      }
    }

    return { json, summary };
  } catch (e) {
    return { error: e && e.message ? e.message : String(e) };
  }
}
