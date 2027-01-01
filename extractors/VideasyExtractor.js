/**
 * Videasy Extractor — Powered by VidEmt (vidnest.fun / promox.vidnest.fun)
 *
 * Remote hot-update CommonJS module for Android TV and React Native Mobile (Hermes/V8/Node).
 * Uses pure-JS SHA-256 + AES-256-GCM (no WebCrypto required) to decrypt v2 payloads.
 */
(function () {
  'use strict';

  var TAG = '[VideasyExtractor]';
  var VIDNEST_ORIGIN = 'https://vidnest.fun';
  var PROMOX_BASE = 'https://promox.vidnest.fun';
  var VIDNEST_SECRET = 'K3p8vQ2mX9rL5wZ0fN7bG1sH4tJ6dC9_y8S3wM1nQ5pL2';
  var USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var TMDB_KEY = 'a2dc7e427ce7dc4a54a518f239a51909';

  var SERVERS = [
    { key: 'hexa', name: 'Hexa', moviePath: '/primesrc-prem/movie', tvPath: '/primesrc-prem/tv' },
    { key: 'primesrc', name: 'Alfa', moviePath: '/primesrc/movie', tvPath: '/primesrc/tv' },
    { key: 'ophim', name: 'Ophim (Lamda)', moviePath: '/ophim/movie', tvPath: '/ophim/tv' },
    { key: 'flixhq', name: 'Beta (FlixHQ)', moviePath: '/flixhq/movie', tvPath: '/flixhq/tv' },
    { key: 'yflix', name: 'Catflix', moviePath: '/yflix/movie', tvPath: '/yflix/tv' },
    { key: 'rogflix', name: 'Filxer', moviePath: '/rogflix/movie', tvPath: '/rogflix/tv' },
    { key: 'vidzee', name: 'Gama', moviePath: '/vidzee/movie', tvPath: '/vidzee/tv' },
    { key: 'nextgen', name: 'Zeta', moviePath: '/nextgencloudfabric/movie', tvPath: '/nextgencloudfabric/tv' },
    { key: 'allmovies', name: 'Delta', moviePath: '/allmovies/movie', tvPath: '/allmovies/tv' },
  ];

  // ─── Pure-JS Crypto (SHA-256 + AES-256-GCM, Hermes/V8/Node safe) ──────────
  function utf8ToBytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function bytesToUtf8(bytes) {
    var out = '', i = 0;
    while (i < bytes.length) {
      var b0 = bytes[i++];
      if (b0 < 0x80) out += String.fromCharCode(b0);
      else if ((b0 & 0xe0) === 0xc0) out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
      else if ((b0 & 0xf0) === 0xe0) out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
      else {
        var cp = (((b0 & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) - 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      }
    }
    return out;
  }

  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function bytesToBase64Url(bytes) {
    var res = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      var t = (b0 << 16) | (b1 << 8) | b2;
      res += B64_CHARS[(t >> 18) & 63] + B64_CHARS[(t >> 12) & 63];
      if (i + 1 < bytes.length) res += B64_CHARS[(t >> 6) & 63];
      if (i + 2 < bytes.length) res += B64_CHARS[t & 63];
    }
    return res.replace(/\+/g, '-').replace(/\//g, '_');
  }

  function base64UrlToBytes(b64u) {
    var clean = String(b64u).replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    var out = [];
    for (var i = 0; i < clean.length; i += 4) {
      var c0 = B64_CHARS.indexOf(clean[i]);
      var c1 = B64_CHARS.indexOf(clean[i + 1]);
      var c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : -1;
      var c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : -1;
      out.push((c0 << 2) | (c1 >> 4));
      if (c2 !== -1) out.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 !== -1) out.push(((c2 & 3) << 6) | c3);
    }
    return new Uint8Array(out);
  }

  var SHA256_K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];

  function sha256Bytes(bytes) {
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var bitLen = bytes.length * 8;
    var padLen = (bytes.length + 9 + 63) & ~63;
    var buf = new Uint8Array(padLen);
    buf.set(bytes, 0);
    buf[bytes.length] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
    var w = new Uint32Array(64);
    for (var off = 0; off < padLen; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (var i = 16; i < 64; i++) {
        var s0 = ((w[i-15] >>> 7) | (w[i-15] << 25)) ^ ((w[i-15] >>> 18) | (w[i-15] << 14)) ^ (w[i-15] >>> 3);
        var s1 = ((w[i-2] >>> 17) | (w[i-2] << 15)) ^ ((w[i-2] >>> 19) | (w[i-2] << 13)) ^ (w[i-2] >>> 10);
        w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (var i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32), odv = new DataView(out.buffer);
    for (var i = 0; i < 8; i++) odv.setUint32(i * 4, H[i], false);
    return out;
  }

  var AES_SBOX = new Uint8Array([0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16]);
  var AES_RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];
  function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
  function gmul(a, b) { var p = 0; for (var i = 0; i < 8; i++) { if (b & 1) p ^= a; a = xtime(a); b >>= 1; } return p; }
  function aesExpandKey256(keyBytes) {
    var w = new Uint8Array(240); w.set(keyBytes, 0); var i = 32, rconIdx = 0;
    while (i < 240) {
      var t0 = w[i-4], t1 = w[i-3], t2 = w[i-2], t3 = w[i-1];
      if (i % 32 === 0) { var nt0 = AES_SBOX[t1] ^ AES_RCON[rconIdx++], nt1 = AES_SBOX[t2], nt2 = AES_SBOX[t3], nt3 = AES_SBOX[t0]; t0 = nt0; t1 = nt1; t2 = nt2; t3 = nt3; }
      else if (i % 32 === 16) { t0 = AES_SBOX[t0]; t1 = AES_SBOX[t1]; t2 = AES_SBOX[t2]; t3 = AES_SBOX[t3]; }
      w[i] = w[i-32] ^ t0; w[i+1] = w[i-31] ^ t1; w[i+2] = w[i-30] ^ t2; w[i+3] = w[i-29] ^ t3; i += 4;
    }
    return w;
  }
  function aesEncryptBlock(block, w) {
    var s = new Uint8Array(block), r, c, col, k;
    for (k = 0; k < 16; k++) s[k] ^= w[k];
    for (r = 1; r <= 14; r++) {
      for (k = 0; k < 16; k++) s[k] = AES_SBOX[s[k]];
      var t1 = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t1;
      var t2 = s[2]; s[2] = s[10]; s[10] = t2; t2 = s[6]; s[6] = s[14]; s[14] = t2;
      var t3 = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t3;
      if (r < 14) {
        for (c = 0; c < 4; c++) {
          col = c * 4; var a0 = s[col], a1 = s[col+1], a2 = s[col+2], a3 = s[col+3];
          s[col] = gmul(a0,2) ^ gmul(a1,3) ^ a2 ^ a3; s[col+1] = a0 ^ gmul(a1,2) ^ gmul(a2,3) ^ a3;
          s[col+2] = a0 ^ a1 ^ gmul(a2,2) ^ gmul(a3,3); s[col+3] = gmul(a0,3) ^ a1 ^ a2 ^ gmul(a3,2);
        }
      }
      var rk = r * 16; for (k = 0; k < 16; k++) s[k] ^= w[rk + k];
    }
    return s;
  }
  function aes256GcmDecrypt(key32, iv12, ct) {
    var w = aesExpandKey256(key32);
    var ctr = new Uint8Array(16);
    ctr.set(iv12, 0);
    ctr[15] = 1;
    var out = new Uint8Array(ct.length);
    for (var off = 0; off < ct.length; off += 16) {
      for (var bi = 15; bi >= 12; bi--) { ctr[bi] = (ctr[bi] + 1) & 0xff; if (ctr[bi] !== 0) break; }
      var ks = aesEncryptBlock(ctr, w);
      var take = Math.min(16, ct.length - off);
      for (var j = 0; j < take; j++) out[off + j] = ct[off + j] ^ ks[j];
    }
    return out;
  }

  function decryptVidnestV2(d, n) {
    var key = sha256Bytes(utf8ToBytes(String(n) + '|' + VIDNEST_SECRET));
    var raw = base64UrlToBytes(d);
    if (raw.length < 28) return null;
    var iv = raw.subarray(0, 12);
    var ct = raw.subarray(12, raw.length - 16);
    var pt = aes256GcmDecrypt(key, iv, ct);
    return JSON.parse(bytesToUtf8(pt));
  }

  // ─── Amharic Dub Catalog ───────────────────────────────────────────────────
  var AMHARIC_CATALOG = {
    tv: {
      '288673_1_8': {
        title: 'Carrie S1E8',
        uniqueId: 'AgADcR4AAnAzSFI',
        fallbackUrl: 'https://stream.unlockify.ink/internal-stream/AgADcR4AAnAzSFI',
      },
      '1407_1_8': {
        title: 'Carrie (Homeland) S1E8',
        uniqueId: 'AgADcR4AAnAzSFI',
        fallbackUrl: 'https://stream.unlockify.ink/internal-stream/AgADcR4AAnAzSFI',
      },
    },
    movies: {},
  };

  var dynamicCatalogCache = null;
  var dynamicCatalogExpiry = 0;

  async function getAmharicCatalog() {
    var now = Date.now();
    if (dynamicCatalogCache && now < dynamicCatalogExpiry) {
      return dynamicCatalogCache;
    }
    try {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timeoutId = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, 3500) : null;
      var res = await fetch('https://backendmasterstream.onrender.com/api/amharic/catalog', {
        signal: controller ? controller.signal : undefined,
      });
      if (timeoutId) clearTimeout(timeoutId);
      if (res && res.ok) {
        var data = await res.json();
        if (data && (data.tv || data.movies)) {
          dynamicCatalogCache = {
            tv: Object.assign({}, AMHARIC_CATALOG.tv, data.tv || {}),
            movies: Object.assign({}, AMHARIC_CATALOG.movies, data.movies || {}),
          };
          dynamicCatalogExpiry = now + 5 * 60 * 1000;
          return dynamicCatalogCache;
        }
      }
    } catch (e) {}
    return AMHARIC_CATALOG;
  }

  async function attachAmharicAudioTrack(result, tmdbId, isTvShow, season, episode, title) {
    if (!result || !result.url) return null;
    try {
      var catalog = await getAmharicCatalog();
      var s = Number(season || 1);
      var e = Number(episode || 1);
      var item = null;
      if (isTvShow) {
        var tvKey = String(tmdbId) + '_' + s + '_' + e;
        item = (catalog.tv && catalog.tv[tvKey]) || AMHARIC_CATALOG.tv[tvKey];
        if (!item && title && /homeland|carrie/i.test(title) && s === 1 && e === 8) {
          item = (catalog.tv && catalog.tv['288673_1_8']) || AMHARIC_CATALOG.tv['288673_1_8'];
        }
      } else {
        item = (catalog.movies && catalog.movies[String(tmdbId)]) || AMHARIC_CATALOG.movies[String(tmdbId)];
      }
      if (!item) return result;

      var amharicUrl = item.uniqueId
        ? 'https://backendmasterstream.onrender.com/api/cinejoy/telegram/' + encodeURIComponent(item.uniqueId) + '.mp4'
        : item.fallbackUrl || item.streamUrl;

      var englishQualities =
        result.qualities && result.qualities.length > 0
          ? result.qualities
          : [{ quality: result.quality || 'Auto', url: result.url }];

      var amharicLabel = 'Amharic (\u1260\u1275\u122d\u1309\u121d)';
      var existingAudio = result.audioTracks || [
        { language: 'English', url: result.url, qualities: englishQualities },
      ];
      if (!existingAudio.some(function (a) { return a.language === amharicLabel; })) {
        existingAudio.push({
          language: amharicLabel,
          url: amharicUrl,
          qualities: [{ quality: '1080p', url: amharicUrl }, { quality: 'Auto', url: amharicUrl }],
        });
      }
      result.audioTracks = existingAudio;
      console.log(TAG + ' 🇪🇹 Attached Amharic audio track (.mp4 redirect) to result');
    } catch (err) {}
    return result;
  }

  var KNOWN_TURKISH_SERIES = { '242551': true, '306215': true, '322280': true };
  var turkishSeriesCache = {};

  async function isTurkishTvSeries(tmdbId) {
    if (!tmdbId) return false;
    var idStr = String(tmdbId);
    if (KNOWN_TURKISH_SERIES[idStr]) return true;
    if (turkishSeriesCache[idStr] !== undefined) return turkishSeriesCache[idStr];
    try {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, 3000) : null;
      var endpoint = idStr.indexOf('tt') === 0
        ? 'find/' + encodeURIComponent(idStr) + '?external_source=imdb_id&api_key=' + TMDB_KEY
        : 'tv/' + encodeURIComponent(idStr) + '?api_key=' + TMDB_KEY;
      var res = await fetch('https://api.themoviedb.org/3/' + endpoint, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: controller ? controller.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (res && res.ok) {
        var data = await res.json();
        var item = data.tv_results && data.tv_results[0] ? data.tv_results[0] : data;
        var isTurkish = item.original_language === 'tr' ||
          (Array.isArray(item.origin_country) && item.origin_country.indexOf('TR') !== -1);
        turkishSeriesCache[idStr] = isTurkish;
        return isTurkish;
      }
    } catch (_) {}
    return false;
  }

  async function fetchPlayableStream(url, headers) {
    if (!url) return null;
    try {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timeoutId = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, 5500) : null;
      var isMp4 = /\.mp4(\?|$)/i.test(url);
      var reqHeaders = isMp4 ? Object.assign({}, headers || {}, { Range: 'bytes=0-10' }) : Object.assign({}, headers || {});
      var res = await fetch(url, {
        method: 'GET',
        headers: reqHeaders,
        signal: controller ? controller.signal : undefined,
      });
      if (timeoutId) clearTimeout(timeoutId);
      if (!res || res.status < 200 || res.status >= 400) return null;
      if (isMp4) return { isMp4: true, text: '' };
      var text = await res.text();
      if (!text || text.indexOf('<html') > -1 || text.indexOf('<!DOCTYPE') > -1) return null;
      if (text.indexOf('#EXTM3U') > -1) return { isMp4: false, text: text };
      return null;
    } catch (e) {
      return null;
    }
  }

  async function parseM3u8Qualities(m3u8Text, masterUrl) {
    var qualities = [{ quality: 'Auto', url: masterUrl }];
    if (!m3u8Text) return qualities;
    var lines = m3u8Text.split('\n');
    var hasDemuxedAudio = m3u8Text.indexOf('#EXT-X-MEDIA:TYPE=AUDIO') !== -1;
    var headerLines = [], audioLines = [], rawVariants = [];

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (
        line.indexOf('#EXTM3U') === 0 ||
        line.indexOf('#EXT-X-VERSION') === 0 ||
        line.indexOf('#EXT-X-INDEPENDENT-SEGMENTS') === 0
      ) {
        headerLines.push(line);
      } else if (line.indexOf('#EXT-X-MEDIA:TYPE=AUDIO') === 0) {
        var absAudioLine = line.replace(/URI="([^"]+)"/, function (match, uri) {
          try { return 'URI="' + new URL(uri, masterUrl).href + '"'; } catch (e) { return match; }
        });
        audioLines.push(absAudioLine);
      } else if (line.indexOf('#EXT-X-STREAM-INF') === 0) {
        var resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
        var nameMatch = line.match(/NAME="([^"]+)"/i);
        var qualityName = (nameMatch && nameMatch[1]) || (resMatch ? resMatch[1] + 'p' : null);
        var nextLine = (lines[i + 1] || '').trim();
        if (qualityName && nextLine && nextLine.indexOf('#') !== 0) {
          try {
            var variantUrl = new URL(nextLine, masterUrl).toString();
            rawVariants.push({ quality: qualityName, infLine: line, variantUrl: variantUrl });
          } catch (e) {}
        }
      }
    }
    if (rawVariants.length === 0) return qualities;

    if (hasDemuxedAudio && audioLines.length > 0) {
      try {
        var allItemsToStore = rawVariants.map(function (v) {
          var miniMaster = [headerLines.join('\n'), '', audioLines.join('\n'), '', v.infLine, v.variantUrl].join('\n');
          return { quality: v.quality, playlist: miniMaster, fallback: v.variantUrl };
        });
        var stored = await Promise.all(allItemsToStore.map(function (item) {
          var stCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          var stTimer = stCtrl ? setTimeout(function () { try { stCtrl.abort(); } catch (e) {} }, 4500) : null;
          return fetch('https://backendmasterstream.onrender.com/api/cinejoy/playlist/store', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playlist: item.playlist }),
            signal: stCtrl ? stCtrl.signal : undefined,
          })
            .then(function (res) { if (stTimer) clearTimeout(stTimer); return res.ok ? res.json() : null; })
            .then(function (data) { return { quality: item.quality, url: (data && data.url) ? data.url : item.fallback }; })
            .catch(function () { if (stTimer) clearTimeout(stTimer); return { quality: item.quality, url: item.fallback }; });
        }));
        return qualities.concat(stored);
      } catch (e) {}
    }

    var seen = { Auto: true };
    for (var k = 0; k < rawVariants.length; k++) {
      if (!seen[rawVariants[k].quality]) {
        seen[rawVariants[k].quality] = true;
        qualities.push({ quality: rawVariants[k].quality, url: rawVariants[k].variantUrl });
      }
    }
    return qualities;
  }

  async function tryVidnestServer(srv, id, isTvShow, season, episode) {
    try {
      var nonceBytes = new Uint8Array(16);
      for (var ni = 0; ni < 16; ni++) nonceBytes[ni] = Math.floor(Math.random() * 256);
      var nonce = bytesToBase64Url(nonceBytes);
      var apiPath = isTvShow
        ? srv.tvPath + '/' + encodeURIComponent(id) + '/' + (season || 1) + '/' + (episode || 1)
        : srv.moviePath + '/' + encodeURIComponent(id);
      var url = PROMOX_BASE + apiPath + '?_n=' + encodeURIComponent(nonce);

      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 6500) : null;
      var res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Referer: VIDNEST_ORIGIN + '/',
          Origin: VIDNEST_ORIGIN,
        },
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res || !res.ok) return null;

      var json = await res.json();
      var data = (json && json.v === 2 && json.d && json.n) ? decryptVidnestV2(json.d, json.n) : json;
      if (!data) return null;

      var candUrls = [];
      if (typeof data.url === 'string' && data.url) candUrls.push(data.url);
      if (Array.isArray(data.sources)) {
        for (var si = 0; si < data.sources.length; si++) {
          var su = data.sources[si] && data.sources[si].url;
          if (su && candUrls.indexOf(su) === -1) candUrls.push(su);
        }
      }
      if (Array.isArray(data.streams)) {
        for (var sti = 0; sti < data.streams.length; sti++) {
          var stUrl = data.streams[sti] && data.streams[sti].url;
          if (stUrl && candUrls.indexOf(stUrl) === -1) candUrls.push(stUrl);
        }
      }
      if (candUrls.length === 0) return null;

      var streamHeaders = {
        'User-Agent': USER_AGENT,
        Referer: VIDNEST_ORIGIN + '/',
        Origin: VIDNEST_ORIGIN,
      };

      var pickedUrl = null;
      var probeInfo = null;
      for (var ci = 0; ci < candUrls.length; ci++) {
        var probed = await fetchPlayableStream(candUrls[ci], streamHeaders);
        if (probed) {
          pickedUrl = candUrls[ci];
          probeInfo = probed;
          break;
        }
      }
      if (!pickedUrl || !probeInfo) return null;

      var subtitles = [];
      var rawSubs = data.subtitles || data.captions || [];
      if (Array.isArray(rawSubs)) {
        for (var c = 0; c < rawSubs.length; c++) {
          var cap = rawSubs[c];
          if (cap && cap.url) {
            subtitles.push({
              label: cap.label || cap.language || cap.lang || 'Subtitle',
              lang: cap.lang || cap.language || cap.id || 'en',
              url: cap.url,
            });
          }
        }
      }

      var qualities = probeInfo.isMp4
        ? [{ quality: '1080p', url: pickedUrl }]
        : await parseM3u8Qualities(probeInfo.text, pickedUrl);

      console.log(
        TAG +
          ' ✅ Extracted stream from [VidEmt/' +
          srv.name +
          ']: ' +
          pickedUrl.slice(0, 70) +
          '... (qualities: ' +
          qualities.length +
          ', subtitles: ' +
          subtitles.length +
          ')'
      );

      return {
        url: pickedUrl,
        quality: probeInfo.isMp4 ? '1080p' : 'Auto',
        provider: 'Videasy',
        headers: streamHeaders,
        subtitles: subtitles,
        qualities: qualities,
        isPlayableVerified: true,
      };
    } catch (e) {
      return null;
    }
  }

  async function extract(tmdbId, arg1, arg2, arg3, arg4, arg5, arg6) {
    var imdbId, title, isTv, season, episode;

    if (typeof arg1 === 'boolean') {
      isTv = arg1;
      season = arg2;
      episode = arg3;
    } else if (typeof arg2 === 'boolean') {
      imdbId = arg1;
      isTv = arg2;
      season = arg3;
      episode = arg4;
    } else {
      imdbId = arg1;
      title = arg2;
      isTv = arg3;
      season = arg4;
      episode = arg5;
    }

    var isTvShow = isTv === true || String(isTv) === 'true' || String(isTv) === 'tv';
    var id = tmdbId || imdbId;
    if (!id) {
      console.warn(TAG + ' ❌ Missing tmdbId and imdbId');
      return null;
    }

    // Temporary override: defer Tyler Perry's Sistas (TMDB 94686) S6E12 & S6E13 to VixSrcExtractor (set false to revert)
    var DEFER_94686_S6_E12_E13_TO_VIXSRC = true;
    if (
      DEFER_94686_S6_E12_E13_TO_VIXSRC &&
      isTvShow &&
      (String(tmdbId) === '94686' || String(imdbId) === 'tt10752770') &&
      Number(season || 1) === 6 &&
      (Number(episode) === 12 || Number(episode) === 13)
    ) {
      console.log(TAG + ' ⏭️ Deferring TMDB 94686 S6E' + episode + ' to VixSrcExtractor');
      return null;
    }

    // Warm up Amharic catalog and run Turkish series check without delaying server requests
    getAmharicCatalog().catch(function () {});
    var turkishPromise = isTvShow ? isTurkishTvSeries(tmdbId || id) : Promise.resolve(false);

    console.log(
      TAG +
        ' 🚀 Extracting via VidEmt for ' +
        (isTvShow ? 'tv/' + id + ' s=' + (season || 1) + ' e=' + (episode || 1) : 'movie/' + id)
    );

    // Query servers in parallel batches of 3 (FlixHQ + Prime + Catflix first)
    for (var bi = 0; bi < SERVERS.length; bi += 3) {
      var batch = SERVERS.slice(bi, bi + 3);
      var batchResults = await Promise.all(
        batch.map(function (srv) {
          return tryVidnestServer(srv, id, isTvShow, season, episode);
        })
      );
      if (await turkishPromise) {
        console.log(TAG + ' 🇹🇷 Skipping Turkish TV series (' + id + ') — VidSrcCC is the dedicated Turkish provider');
        return null;
      }
      for (var ri = 0; ri < batchResults.length; ri++) {
        if (batchResults[ri]) {
          return await attachAmharicAudioTrack(batchResults[ri], tmdbId, isTvShow, season, episode, title);
        }
      }
    }

    console.warn(TAG + ' ❌ All VidEmt servers failed or returned unplayable streams');
    return null;
  }

  var extractor = {
    name: 'Videasy',
    extract: extract,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = extractor;
  }
  var gObj =
    typeof globalThis !== 'undefined'
      ? globalThis
      : typeof window !== 'undefined'
      ? window
      : typeof global !== 'undefined'
      ? global
      : this;
  if (gObj) {
    gObj.VideasyExtractor = extractor;
    gObj.Videasy = extractor;
  }
})();
