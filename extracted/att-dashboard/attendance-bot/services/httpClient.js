const http = require('http');
const https = require('https');
const tls = require('tls');
const { execFileSync } = require('child_process');

const DEFAULT_TIMEOUT = Number(process.env.HTTP_TIMEOUT_MS || 45000);
const MICROSOFT_HOSTS = /(^|\.)(sharepoint\.com|microsoft\.com|office\.com|office365\.com|microsoftonline\.com)$/i;

let proxyCache = { at: 0, proxy: null };
let insecureTlsWarned = false;

function normalizeProxy(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  let candidate = raw;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = `http://${candidate}`;
  try {
    const parsed = new URL(candidate);
    if (!parsed.hostname) return null;
    const protocol = parsed.protocol === 'https:' ? 'https:' : 'http:';
    const port = Number(parsed.port || (protocol === 'https:' ? 443 : 80));
    const auth = parsed.username
      ? `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password || '')}`
      : '';
    return { protocol, hostname: parsed.hostname, port, auth };
  } catch (error) {
    return null;
  }
}

function readWindowsProxy() {
  if (process.platform !== 'win32') return null;
  try {
    const enabled = execFileSync('reg', [
      'query',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      '/v',
      'ProxyEnable'
    ], { windowsHide: true, timeout: 2500 }).toString();
    if (!/0x1/i.test(enabled)) return null;

    const server = execFileSync('reg', [
      'query',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      '/v',
      'ProxyServer'
    ], { windowsHide: true, timeout: 2500 }).toString();
    const match = server.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
    if (!match) return null;
    const raw = match[1].trim();
    // Windows can store "http=host:port;https=host:port" or a single host:port.
    const httpsPart = raw.match(/(?:^|;)\s*https=([^;]+)/i);
    const httpPart = raw.match(/(?:^|;)\s*http=([^;]+)/i);
    return normalizeProxy(httpsPart?.[1] || httpPart?.[1] || raw);
  } catch (error) {
    return null;
  }
}

function noProxyMatch(hostname) {
  const raw = process.env.NO_PROXY || process.env.no_proxy || '';
  if (!raw) return false;
  const host = String(hostname || '').toLowerCase();
  return raw.split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean).some((entry) => {
    if (entry === '*') return true;
    const clean = entry.replace(/^\./, '').replace(/:\d+$/, '');
    return host === clean || host.endsWith(`.${clean}`);
  });
}

function getProxy(input) {
  const url = typeof input === 'string' ? new URL(input) : input;
  if (noProxyMatch(url.hostname)) return null;

  const envProxy = url.protocol === 'https:'
    ? (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy)
    : (process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy);
  if (envProxy) return normalizeProxy(envProxy);

  if (Date.now() - proxyCache.at < 30000) return proxyCache.proxy;
  const proxy = readWindowsProxy();
  proxyCache = { at: Date.now(), proxy };
  return proxy;
}

function isCertificateError(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  return code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
    || code === 'SELF_SIGNED_CERT_IN_CHAIN'
    || code === 'DEPTH_ZERO_SELF_SIGNED_CERT'
    || code === 'CERT_HAS_EXPIRED'
    || code === 'ERR_TLS_CERT_ALTNAME_INVALID'
    || message.includes('unable to verify')
    || message.includes('self-signed certificate')
    || message.includes('certificate');
}

function collectResponse(res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    res.on('end', () => resolve({
      status: res.statusCode || 0,
      headers: res.headers || {},
      body: Buffer.concat(chunks)
    }));
    res.on('error', reject);
  });
}

function directRequest(url, options) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const headers = { ...(options.headers || {}) };
    if (!headers.Host) headers.Host = url.host;

    const req = transport.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname || '/'}${url.search || ''}`,
      method: options.method || 'GET',
      headers,
      timeout: options.timeout || DEFAULT_TIMEOUT,
      rejectUnauthorized: options.rejectUnauthorized !== false,
      servername: url.protocol === 'https:' ? url.hostname : undefined
    }, async (res) => {
      try {
        resolve(await collectResponse(res));
      } catch (error) {
        reject(error);
      }
    });

    req.on('timeout', () => req.destroy(new Error(`Request timed out after ${options.timeout || DEFAULT_TIMEOUT} ms.`)));
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function proxyHttpsRequest(url, proxy, options) {
  return new Promise((resolve, reject) => {
    const headers = {
      Host: url.host,
      'Proxy-Authorization': proxy.auth ? `Basic ${Buffer.from(proxy.auth).toString('base64')}` : undefined,
      ...(options.headers || {})
    };
    Object.keys(headers).forEach((key) => headers[key] === undefined && delete headers[key]);

    const connectReq = http.request({
      hostname: proxy.hostname,
      port: proxy.port,
      method: 'CONNECT',
      path: `${url.hostname}:${url.port || 443}`,
      headers,
      timeout: options.timeout || DEFAULT_TIMEOUT
    });

    connectReq.on('timeout', () => connectReq.destroy(new Error('Proxy CONNECT timed out.')));
    connectReq.on('error', reject);
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`Proxy CONNECT failed (${res.statusCode}).`));
        return;
      }

      const secureSocket = tls.connect({
        socket,
        servername: url.hostname,
        rejectUnauthorized: options.rejectUnauthorized !== false
      }, () => {
        const req = https.request({
          hostname: url.hostname,
          port: url.port || 443,
          path: `${url.pathname || '/'}${url.search || ''}`,
          method: options.method || 'GET',
          headers: options.headers || {},
          createConnection: () => secureSocket,
          timeout: options.timeout || DEFAULT_TIMEOUT
        }, async (response) => {
          try {
            resolve(await collectResponse(response));
          } catch (error) {
            reject(error);
          }
        });
        req.on('timeout', () => req.destroy(new Error('Request through proxy timed out.')));
        req.on('error', reject);
        if (options.body) req.write(options.body);
        req.end();
      });

      secureSocket.on('error', reject);
    });

    connectReq.end();
  });
}

function proxyHttpRequest(url, proxy, options) {
  return new Promise((resolve, reject) => {
    const headers = {
      ...(options.headers || {}),
      Host: url.host,
      'Proxy-Authorization': proxy.auth ? `Basic ${Buffer.from(proxy.auth).toString('base64')}` : undefined
    };
    Object.keys(headers).forEach((key) => headers[key] === undefined && delete headers[key]);

    const req = http.request({
      hostname: proxy.hostname,
      port: proxy.port,
      method: options.method || 'GET',
      path: url.href,
      headers,
      timeout: options.timeout || DEFAULT_TIMEOUT
    }, async (response) => {
      try {
        resolve(await collectResponse(response));
      } catch (error) {
        reject(error);
      }
    });
    req.on('timeout', () => req.destroy(new Error('Request through proxy timed out.')));
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function execute(url, proxy, options) {
  if (!proxy) return directRequest(url, options);
  if (url.protocol === 'https:') return proxyHttpsRequest(url, proxy, options);
  return proxyHttpRequest(url, proxy, options);
}

async function request(rawUrl, options = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch (error) {
    throw new Error(`Invalid request URL: ${rawUrl}`);
  }

  const method = String(options.method || 'GET').toUpperCase();
  const body = options.body === undefined || options.body === null
    ? null
    : (Buffer.isBuffer(options.body) ? options.body : Buffer.from(String(options.body)));
  const headers = { 'User-Agent': 'sei-attendance-bot', ...(options.headers || {}) };
  if (body && !headers['Content-Length'] && !headers['content-length']) {
    headers['Content-Length'] = String(body.length);
  }

  const proxy = options.proxy === null ? null : (normalizeProxy(options.proxy) || getProxy(url));
  const allowInsecure = options.allowInsecureTls !== false
    && process.env.ALLOW_INSECURE_TLS !== '0'
    && MICROSOFT_HOSTS.test(url.hostname);

  const attempts = [];
  if (proxy) attempts.push({ proxy, rejectUnauthorized: true, label: 'proxy' });
  attempts.push({ proxy: null, rejectUnauthorized: true, label: 'direct' });
  if (allowInsecure) {
    if (proxy) attempts.push({ proxy, rejectUnauthorized: false, label: 'proxy-insecure' });
    attempts.push({ proxy: null, rejectUnauthorized: false, label: 'direct-insecure' });
  }

  let lastError = null;
  for (const attempt of attempts) {
    try {
      const response = await execute(url, attempt.proxy, {
        method,
        headers,
        body,
        timeout: options.timeout || DEFAULT_TIMEOUT,
        rejectUnauthorized: attempt.rejectUnauthorized
      });

      if (attempt.rejectUnauthorized === false && !insecureTlsWarned) {
        insecureTlsWarned = true;
        console.warn(`[httpClient] Using relaxed TLS verification for ${url.hostname} after a certificate error. Set ALLOW_INSECURE_TLS=0 to disable.`);
      }
      if (response.status === 407) {
        lastError = new Error('Proxy authentication is required (407).');
        continue;
      }

      return {
        ...response,
        url: url.href,
        usedProxy: Boolean(attempt.proxy),
        insecureTls: attempt.rejectUnauthorized === false
      };
    } catch (error) {
      lastError = error;
      if (attempt.rejectUnauthorized === false) break;
      if (!isCertificateError(error) && proxy && attempt.label === 'proxy') continue;
    }
  }

  const error = new Error(`Network request failed for ${url.hostname}: ${lastError?.message || 'unknown error'}`);
  error.cause = lastError;
  throw error;
}

async function requestJson(rawUrl, options = {}) {
  const response = await request(rawUrl, options);
  const text = response.body.toString('utf8');
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (error) {
    data = {};
  }
  if (response.status < 200 || response.status >= 300) {
    const message = data?.error?.message || data?.message || response.body.toString('utf8').slice(0, 240) || `HTTP ${response.status}`;
    const err = new Error(`HTTP ${response.status}: ${message}`);
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return { data, response };
}

module.exports = {
  request,
  requestJson,
  normalizeProxy,
  getProxy
};
