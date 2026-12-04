// 令牌保管：默认只放在内存里；用户选择“记住”时，用口令派生的密钥加密后存到 localStorage。
// PBKDF2-SHA256 60 万次迭代（OWASP 2023 建议值）+ AES-256-GCM，密钥不可导出。

export const VAULT_KEY = 'writer.vault.v1';
export const PBKDF2_ITERATIONS = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function cryptoApi() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error('当前环境不支持 Web Crypto（需要 HTTPS 或 localhost）');
  return c;
}

export function toB64(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 0x8000) bin += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromB64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase, salt, iterations) {
  const c = cryptoApi();
  const base = await c.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** 把仓库与账号作为附加认证数据，密文换到别的仓库配置下无法解密 */
function aad(scope, login) {
  return enc.encode(`blog-writer|${scope}|${String(login).toLowerCase()}`);
}

export async function sealToken(token, passphrase, { scope, login, iterations = PBKDF2_ITERATIONS }) {
  const c = cryptoApi();
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const ct = await c.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(scope, login) }, key, enc.encode(token));
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: iterations, salt: toB64(salt), iv: toB64(iv), ct: toB64(new Uint8Array(ct)), scope, login, savedAt: new Date().toISOString() };
}

export async function openToken(record, passphrase) {
  if (!record || record.v !== 1 || record.kdf !== 'PBKDF2-SHA256') throw new Error('无法识别的保存格式');
  const iter = Number(record.iter);
  if (!Number.isInteger(iter) || iter < 100000 || iter > 10000000) throw new Error('保存的参数不合法');
  const key = await deriveKey(passphrase, fromB64(record.salt), iter);
  try {
    const pt = await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: fromB64(record.iv), additionalData: aad(record.scope, record.login) }, key, fromB64(record.ct));
    return dec.decode(pt);
  } catch (e) {
    throw new Error('口令不正确');
  }
}

/** localStorage 不可用（隐私模式、被禁用）时的替身：读不到、写入就报错，不能让页面误报“已保存” */
export function safeStorage(open = () => window.localStorage) {
  try {
    const s = open();
    s.getItem('x');
    return s;
  } catch (e) {
    return {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new Error('浏览器禁用了本地存储');
      },
      removeItem: () => {},
    };
  }
}

export function loadRecord(storage, scope) {
  try {
    const raw = storage.getItem(VAULT_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw);
    return rec && rec.scope === scope ? rec : null;
  } catch (e) {
    return null;
  }
}

export function saveRecord(storage, record) {
  storage.setItem(VAULT_KEY, JSON.stringify(record));
}

export function forgetRecord(storage) {
  try {
    storage.removeItem(VAULT_KEY);
  } catch (e) {
    /* 忽略 */
  }
}

const TOKEN_RE = /^github_pat_[A-Za-z0-9_]{40,255}$/;

/** 只接受细粒度令牌（github_pat_），它可以限定到单个仓库、单项权限并设置过期时间 */
export function checkTokenFormat(token) {
  const t = String(token || '').trim();
  if (!t) return '请粘贴令牌。';
  if (/^(ghp|gho|ghu|ghs|ghr)_/.test(t)) {
    return '这是经典令牌或 OAuth 令牌，权限无法限定到单个仓库。请按第 1 步创建细粒度令牌（以 github_pat_ 开头）。';
  }
  if (!TOKEN_RE.test(t)) return '格式不对：细粒度令牌以 github_pat_ 开头，只包含字母、数字和下划线。';
  return '';
}

export function checkPassphrase(p, confirm) {
  if (!p || p.length < 10) return '口令至少 10 个字符。它只用来在本机加密令牌，忘记后需要重新创建令牌。';
  if (/^(.)\1+$/.test(p)) return '口令太简单了。';
  if (confirm !== undefined && p !== confirm) return '两次输入的口令不一致。';
  return '';
}
