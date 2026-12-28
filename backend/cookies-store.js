import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ApiError } from './validation.js';
import { logger } from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const NETSCAPE_HEADER = '# Netscape HTTP Cookie File\n';
const NETSCAPE_DATA_LINE =
  /^[^\t]+\t(TRUE|FALSE)\t[^\t]*\t(TRUE|FALSE)\t\d+\t[^\t]+\t[^\t]+/;

const BROWSER_CHOICES = new Set([
  'brave',
  'chrome',
  'chromium',
  'edge',
  'firefox',
  'opera',
  'safari',
  'vivaldi',
]);

const defaultDataDir =
  process.env.DATA_DIR || path.join(__dirname, '../data');

export const isTikTokCookieDomain = (domain) => {
  if (domain === undefined || domain === null || domain === '') return false;
  const normalized = String(domain).replace(/^\./, '').toLowerCase();
  return normalized === 'tiktok.com' || normalized.endsWith('.tiktok.com');
};

/**
 * Build a Cookie request header from Netscape cookies.txt for TikTok hosts.
 * Expired cookies are still sent so a slightly stale export can authenticate.
 */
export const netscapeToCookieHeader = (text) => {
  const pairs = [];
  const seen = new Set();
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue;
    const parts = line.replace(/^#HttpOnly_/, '').split('\t');
    if (parts.length < 7) continue;
    const domain = parts[0];
    const name = parts[5];
    const value = parts.slice(6).join('\t');
    if (!name || !isTikTokCookieDomain(domain)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    pairs.push(`${name}=${value}`);
  }
  return pairs.join('; ');
};

const readMetaFile = (metaPath) => {
  if (!fs.existsSync(metaPath)) {
    return {
      mode: 'none',
      updatedAt: null,
      sourceFormat: null,
      browser: null,
      profile: null,
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    return {
      mode: parsed.mode === 'browser' ? 'browser' : parsed.mode === 'file' ? 'file' : 'none',
      updatedAt: parsed.updatedAt ?? null,
      sourceFormat: parsed.sourceFormat ?? null,
      browser: parsed.browser ?? null,
      profile: parsed.profile ?? null,
    };
  } catch {
    return {
      mode: 'none',
      updatedAt: null,
      sourceFormat: null,
      browser: null,
      profile: null,
    };
  }
};

const writeMetaFile = (metaPath, meta) => {
  const tmp = `${metaPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, metaPath);
};

const secureFileMode = (filePath) => {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best-effort; Windows may ignore or narrow permissions.
  }
};

const writeCookiesAtomically = (cookiesPath, content) => {
  const directory = path.dirname(cookiesPath);
  fs.mkdirSync(directory, { recursive: true });
  const tmp = path.join(directory, `.cookies.${process.pid}.tmp`);
  fs.writeFileSync(tmp, content, 'utf8');
  secureFileMode(tmp);
  fs.renameSync(tmp, cookiesPath);
  secureFileMode(cookiesPath);
};

const removeIfExists = (filePath) => {
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
};

const expirationSeconds = (cookie) => {
  const raw =
    cookie.expirationDate ??
    cookie.expires ??
    cookie.expiry ??
    cookie.expiration ??
    0;
  if (!raw || raw === 'Session') return 0;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  if (numeric > 1e12) return Math.floor(numeric / 1000);
  return Math.floor(numeric);
};

const netscapeDomainFields = (domain, hostOnly) => {
  let host = String(domain || '').trim();
  if (!host) return null;
  if (hostOnly === true) {
    return { domain: host.replace(/^\./, ''), flag: 'FALSE' };
  }
  if (!host.startsWith('.')) host = `.${host}`;
  return { domain: host, flag: 'TRUE' };
};

export const jsonArrayToNetscape = (items, { filterTikTok = true } = {}) => {
  if (!Array.isArray(items)) {
    throw new ApiError(400, 'INVALID_COOKIES', 'Cookie JSON must be a top-level array');
  }
  const lines = [NETSCAPE_HEADER.trimEnd()];
  let dropped = 0;
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') {
      throw new ApiError(400, 'INVALID_COOKIES', 'Each cookie entry must be an object');
    }
    const name = entry.name;
    const value = entry.value;
    const domainField = entry.domain ?? entry.host;
    if (typeof name !== 'string' || typeof value !== 'string' || !domainField) {
      throw new ApiError(
        400,
        'INVALID_COOKIES',
        'Each cookie needs string name, value, and domain',
      );
    }
    if (filterTikTok && !isTikTokCookieDomain(domainField)) {
      dropped += 1;
      continue;
    }
    const domainParts = netscapeDomainFields(domainField, entry.hostOnly);
    if (!domainParts) continue;
    const secure = entry.secure === true ? 'TRUE' : 'FALSE';
    const cookiePath = typeof entry.path === 'string' && entry.path ? entry.path : '/';
    const expiry = expirationSeconds(entry);
    lines.push(
      [
        domainParts.domain,
        domainParts.flag,
        cookiePath,
        secure,
        expiry,
        name,
        value,
      ].join('\t'),
    );
  }
  if (lines.length <= 1) {
    throw new ApiError(
      400,
      'INVALID_COOKIES',
      filterTikTok
        ? 'No TikTok cookies found after import'
        : 'No valid cookies found after import',
    );
  }
  if (dropped > 0) {
    logger.info('Dropped non-TikTok cookies during import', { count: dropped });
  }
  return `${lines.join('\n')}\n`;
};

const normalizeNetscapeInput = (raw, { filterTikTok = true } = {}) => {
  const lines = raw.split(/\r?\n/);
  const output = [];
  let dropped = 0;
  let sawData = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    if (line.startsWith('#') || !NETSCAPE_DATA_LINE.test(line)) {
      output.push(line);
      continue;
    }
    sawData = true;
    const domain = line.split('\t', 1)[0];
    if (filterTikTok && !isTikTokCookieDomain(domain)) {
      dropped += 1;
      continue;
    }
    output.push(line);
  }
  if (!sawData || output.every((line) => line.startsWith('#') || !line.trim())) {
    throw new ApiError(
      400,
      'INVALID_COOKIES',
      filterTikTok
        ? 'No TikTok cookie lines found in Netscape file'
        : 'No cookie lines found in Netscape file',
    );
  }
  let body = output.join('\n');
  if (!body.startsWith('# Netscape')) {
    body = `${NETSCAPE_HEADER}${body}`;
  }
  if (!body.endsWith('\n')) body += '\n';
  if (dropped > 0) {
    logger.info('Dropped non-TikTok cookies during import', { count: dropped });
  }
  return body;
};

export const normalizeCookieInput = (raw) => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new ApiError(400, 'INVALID_COOKIES', 'Cookies content is empty');
  }
  const firstLine = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) {
    throw new ApiError(400, 'INVALID_COOKIES', 'Cookies content is empty');
  }
  if (firstLine.startsWith('# Netscape') || NETSCAPE_DATA_LINE.test(firstLine)) {
    return { sourceFormat: 'netscape', content: normalizeNetscapeInput(trimmed) };
  }
  if (firstLine.startsWith('[') || firstLine.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ApiError(400, 'INVALID_COOKIES', 'Cookie JSON is not valid');
    }
    const array = Array.isArray(parsed) ? parsed : parsed?.cookies;
    return { sourceFormat: 'json', content: jsonArrayToNetscape(array) };
  }
  throw new ApiError(
    400,
    'INVALID_COOKIES',
    'Paste Netscape cookies.txt or a JSON array export',
  );
};

export const createCookiesStore = ({ dataDir = defaultDataDir } = {}) => {
  const cookiesPath = path.join(dataDir, 'cookies.txt');
  const metaPath = path.join(dataDir, 'cookies.meta.json');

  const readMeta = () => readMetaFile(metaPath);

  const persistMeta = (patch) => {
    const next = { ...readMeta(), ...patch };
    writeMetaFile(metaPath, next);
    return next;
  };

  const fileConfigured = () =>
    fs.existsSync(cookiesPath) && fs.statSync(cookiesPath).size > 0;

  const browserConfigured = () => {
    const meta = readMeta();
    return meta.mode === 'browser' && Boolean(meta.browser);
  };

  const getStatus = () => {
    const meta = readMeta();
    const file = fileConfigured();
    const browser = browserConfigured();
    return {
      configured: file || browser,
      updatedAt: meta.updatedAt,
      sourceFormat: file ? meta.sourceFormat : null,
      mode: browser ? 'browser' : file ? 'file' : 'none',
      browser: browser ? meta.browser : null,
      profile: browser && meta.profile ? meta.profile : null,
    };
  };

  const clearFileArtifacts = () => {
    removeIfExists(cookiesPath);
  };

  const saveRaw = (raw) => {
    const { sourceFormat, content } = normalizeCookieInput(raw);
    writeCookiesAtomically(cookiesPath, content);
    const updatedAt = new Date().toISOString();
    persistMeta({
      mode: 'file',
      updatedAt,
      sourceFormat,
      browser: null,
      profile: null,
    });
    return { updatedAt, sourceFormat };
  };

  const clear = () => {
    clearFileArtifacts();
    removeIfExists(metaPath);
    return { cleared: true };
  };

  const setBrowserMode = ({ enabled, browser, profile }) => {
    if (!enabled) {
      const meta = readMeta();
      if (meta.mode === 'browser') {
        persistMeta({
          mode: fileConfigured() ? 'file' : 'none',
          browser: null,
          profile: null,
        });
      }
      return getStatus();
    }
    const normalized = String(browser || '').trim().toLowerCase();
    if (!BROWSER_CHOICES.has(normalized)) {
      throw new ApiError(
        400,
        'INVALID_BODY',
        `browser must be one of: ${[...BROWSER_CHOICES].join(', ')}`,
      );
    }
    clearFileArtifacts();
    const updatedAt = new Date().toISOString();
    persistMeta({
      mode: 'browser',
      updatedAt,
      sourceFormat: null,
      browser: normalized,
      profile: profile ? String(profile).trim() : null,
    });
    return getStatus();
  };

  const hasCookies = () => fileConfigured() || browserConfigured();

  const readCookieHeader = () => {
    if (!fileConfigured()) return '';
    try {
      return netscapeToCookieHeader(fs.readFileSync(cookiesPath, 'utf8'));
    } catch {
      return '';
    }
  };

  const cookieArgs = () =>
    fileConfigured() ? ['--cookies', cookiesPath] : [];

  const ytDlpCookieArgs = () => {
    const meta = readMeta();
    if (meta.mode === 'browser' && meta.browser) {
      const target = meta.profile
        ? `${meta.browser}:${meta.profile}`
        : meta.browser;
      return ['--cookies-from-browser', target];
    }
    return cookieArgs();
  };

  return {
    cookiesPath,
    metaPath,
    getStatus,
    saveRaw,
    clear,
    setBrowserMode,
    hasCookies,
    cookieArgs,
    ytDlpCookieArgs,
    readCookieHeader,
  };
};

const defaultStore = createCookiesStore();

export const cookiesStore = defaultStore;

export const getStatus = () => defaultStore.getStatus();
export const saveRaw = (raw) => defaultStore.saveRaw(raw);
export const clear = () => defaultStore.clear();
export const setBrowserMode = (options) => defaultStore.setBrowserMode(options);
export const hasCookies = () => defaultStore.hasCookies();
export const cookieArgs = () => defaultStore.cookieArgs();
export const ytDlpCookieArgs = () => defaultStore.ytDlpCookieArgs();
export const readCookieHeader = () => defaultStore.readCookieHeader();