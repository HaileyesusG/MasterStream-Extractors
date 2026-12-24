/**
 * VidVault Remote Extractor (Dual-Engine: Vidlink Priority 1 + VidVault Fallback Priority 2)
 *
 * Dedicated to downloading and streaming movies & TV series in MasterStream (DownloadOptionsModal).
 *
 * ENGINE 1 (Vidlink Direct MP4 Priority):
 * - Primary fast high-speed CDN streams (1080p, 720p, 480p)
 * - Automatically performs a fast health check on candidate streams
 * - If Vidlink returns dead/blocked links (e.g. HTTP 429/428), it automatically falls through to VidVault native
 *
 * ENGINE 2 (Native VidVault Direct Fallback):
 * - Fallback if Vidlink does not have the title or Vidlink links are dead
 * - Queries https://vidvault.to/media/movie/{tmdbId} or /media/tv/{tmdbId}/{season}/{episode}
 * - Pre-converted MKV & MP4 1080p/720p/480p
 *
 * Hot-update: run Update-Manifest.ps1, commit and push.
 */
(function () {
  'use strict';

  var TAG = '[VidVaultExtractor]';
  var VIDVAULT_BASE = 'https://vidvault.to';
  var VIDLINK_BASE = 'https://vidlink.pro';
  var ENC_API = 'https://enc-dec.app/api/enc-vidlink';
  var BINGR_BASE = 'https://bingr.st';
  var BINGR_CIPHER_KEY = 'vY7#qL2!mZ9@wK4$';
  var USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  function parseQualityNumber(qStr) {
    if (!qStr) return 0;
    var m = qStr.toString().match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  async function fetchWithTimeout(url, opts, timeoutMs) {
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timeoutId = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, timeoutMs || 6000) : null;
    try {
      var res = await fetch(url, Object.assign({}, opts || {}, { signal: controller ? controller.signal : undefined }));
      if (timeoutId) clearTimeout(timeoutId);
      return res;
    } catch (e) {
      if (timeoutId) clearTimeout(timeoutId);
      throw e;
    }
  }

  async function probeVidVaultStream(url, headers, timeoutMs) {
    if (!url) return 'dead';
    try {
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timeoutId = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, timeoutMs || 4000) : null;
      var reqHeaders = Object.assign({}, headers || {}, { 'Range': 'bytes=0-10' });
      var res = await fetch(url, {
        method: 'GET',
        headers: reqHeaders,
        signal: controller ? controller.signal : undefined
      });
      if (timeoutId) clearTimeout(timeoutId);
      var ct = (res.headers && typeof res.headers.get === 'function' ? (res.headers.get('content-type') || '') : '').toLowerCase();
      if (/text\/html|dash\+xml|mpegurl|text\/xml|application\/xml|application\/json/i.test(ct)) {
        return 'dead';
      }
      if (res.status === 200 || res.status === 206) return 'ok';
      if (res.status >= 400) return 'dead';
      return 'dead';
    } catch (e) {
      if (e && (e.name === 'AbortError' || /abort|timeout/i.test(String(e.message || e)))) {
        return 'cold';
      }
      return 'dead';
    }
  }

  // Fast pre-flight health check to verify a stream link is actually reachable and not blocked (HTTP 429/428/403)
  async function isStreamPlayable(url, headers, timeoutMs) {
    if (!url) return false;
    try {
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timeoutId = controller ? setTimeout(function () { controller.abort(); }, timeoutMs || 4000) : null;
      var reqHeaders = Object.assign({}, headers || {}, { 'Range': 'bytes=0-10' });
      var res = await fetch(url, {
        method: 'GET',
        headers: reqHeaders,
        signal: controller ? controller.signal : undefined
      });
      if (timeoutId) clearTimeout(timeoutId);
      var ct = (res.headers && typeof res.headers.get === 'function' ? (res.headers.get('content-type') || '') : '').toLowerCase();
      if (/text\/html|dash\+xml|mpegurl|text\/xml|application\/xml|application\/json/i.test(ct)) {
        return false;
      }
      // Status 200 or 206 confirms the CDN is alive and serving video bytes!
      return res.status === 200 || res.status === 206;
    } catch (e) {
      return false;
    }
  }

  var NXSHA_DOMAIN = 'https://nxsha.space';
  var NXSHA_KEY = '38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120';
  var NXSHA_DL_SERVERS = ['mahalala', 'moviesdrive', 'filmyfly', 'k4khdhub', 'movone'];

  // ─── Pure-JS Crypto for nxsha.space (MD5 + AES-256-CBC + EVP_BytesToKey) ──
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
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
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
  function bytesToBase64(bytes) {
    var res = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      var t = (b0 << 16) | (b1 << 8) | b2;
      res += B64_CHARS[(t >> 18) & 63] + B64_CHARS[(t >> 12) & 63] + (i + 1 < bytes.length ? B64_CHARS[(t >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64_CHARS[t & 63] : '=');
    }
    return res;
  }
  function base64ToBytes(b64) {
    var clean = b64.replace(/=+$/, ''), out = [];
    for (var i = 0; i < clean.length; i += 4) {
      var c0 = B64_CHARS.indexOf(clean[i]), c1 = B64_CHARS.indexOf(clean[i + 1]);
      var c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : -1, c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : -1;
      out.push((c0 << 2) | (c1 >> 4));
      if (c2 !== -1) out.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 !== -1) out.push(((c2 & 3) << 6) | c3);
    }
    return new Uint8Array(out);
  }
  var MD5_S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  var MD5_K = (function () { var k = []; for (var i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0; return k; })();
  function md5Bytes(msg) {
    var origLen = msg.length, bitLen = origLen * 8, padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
    var buf = new Uint8Array(origLen + 1 + padLen + 8); buf.set(msg, 0); buf[origLen] = 0x80;
    var dv = new DataView(buf.buffer); dv.setUint32(buf.length - 8, bitLen >>> 0, true); dv.setUint32(buf.length - 4, Math.floor(bitLen / 4294967296) >>> 0, true);
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (var offset = 0; offset < buf.length; offset += 64) {
      var M = []; for (var j = 0; j < 16; j++) M[j] = dv.getUint32(offset + j * 4, true);
      var A = a0, B = b0, C = c0, D = d0;
      for (var i = 0; i < 64; i++) {
        var F, g;
        if (i < 16) { F = (B & C) | ((~B) & D); g = i; }
        else if (i < 32) { F = (D & B) | ((~D) & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | (~D)); g = (7 * i) % 16; }
        var sum = (A + F + MD5_K[i] + M[g]) >>> 0, s = MD5_S[i], rot = ((sum << s) | (sum >>> (32 - s))) >>> 0;
        A = D; D = C; C = B; B = (B + rot) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    var out = new Uint8Array(16), odv = new DataView(out.buffer);
    odv.setUint32(0, a0, true); odv.setUint32(4, b0, true); odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
    return out;
  }
  function evpBytesToKey(passwordBytes, saltBytes) {
    var d = new Uint8Array(48), filled = 0, prev = new Uint8Array(0);
    while (filled < 48) {
      var input = new Uint8Array(prev.length + passwordBytes.length + saltBytes.length);
      input.set(prev, 0); input.set(passwordBytes, prev.length); input.set(saltBytes, prev.length + passwordBytes.length);
      prev = md5Bytes(input);
      var take = Math.min(prev.length, 48 - filled);
      d.set(prev.subarray(0, take), filled); filled += take;
    }
    return { key: d.subarray(0, 32), iv: d.subarray(32, 48) };
  }
  var AES_SBOX = new Uint8Array([0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16]);
  var AES_INV_SBOX = (function () { var inv = new Uint8Array(256); for (var i = 0; i < 256; i++) inv[AES_SBOX[i]] = i; return inv; })();
  var AES_RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];
  function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
  function gmul(a, b) { var p = 0; for (var i = 0; i < 8; i++) { if (b & 1) p ^= a; a = xtime(a); b >>= 1; } return p; }
  function aesExpandKey256(keyBytes) {
    var w = new Uint8Array(240); w.set(keyBytes, 0); var i = 32, rconIdx = 0;
    while (i < 240) {
      var t0 = w[i-4], t1 = w[i-3], t2 = w[i-2], t3 = w[i-1];
      if (i % 32 === 0) { var nt0 = AES_SBOX[t1] ^ AES_RCON[rconIdx++], nt1 = AES_SBOX[t2], nt2 = AES_SBOX[t3], nt3 = AES_SBOX[t0]; t0=nt0; t1=nt1; t2=nt2; t3=nt3; }
      else if (i % 32 === 16) { t0 = AES_SBOX[t0]; t1 = AES_SBOX[t1]; t2 = AES_SBOX[t2]; t3 = AES_SBOX[t3]; }
      w[i]=w[i-32]^t0; w[i+1]=w[i-31]^t1; w[i+2]=w[i-30]^t2; w[i+3]=w[i-29]^t3; i += 4;
    }
    return w;
  }
  function aesEncryptBlock(block, w) {
    var s = new Uint8Array(block), r, c, col, k;
    for (k = 0; k < 16; k++) s[k] ^= w[k];
    for (r = 1; r <= 14; r++) {
      for (k = 0; k < 16; k++) s[k] = AES_SBOX[s[k]];
      var t1=s[1]; s[1]=s[5]; s[5]=s[9]; s[9]=s[13]; s[13]=t1;
      var t2=s[2]; s[2]=s[10]; s[10]=t2; t2=s[6]; s[6]=s[14]; s[14]=t2;
      var t3=s[15]; s[15]=s[11]; s[11]=s[7]; s[7]=s[3]; s[3]=t3;
      if (r < 14) {
        for (c = 0; c < 4; c++) {
          col = c * 4; var a0=s[col], a1=s[col+1], a2=s[col+2], a3=s[col+3];
          s[col]=gmul(a0,2)^gmul(a1,3)^a2^a3; s[col+1]=a0^gmul(a1,2)^gmul(a2,3)^a3; s[col+2]=a0^a1^gmul(a2,2)^gmul(a3,3); s[col+3]=gmul(a0,3)^a1^a2^gmul(a3,2);
        }
      }
      var rk = r * 16; for (k = 0; k < 16; k++) s[k] ^= w[rk + k];
    }
    return s;
  }
  function aesDecryptBlock(block, w) {
    var s = new Uint8Array(block), r, c, col, k, rk = 14 * 16;
    for (k = 0; k < 16; k++) s[k] ^= w[rk + k];
    for (r = 13; r >= 0; r--) {
      var t1=s[13]; s[13]=s[9]; s[9]=s[5]; s[5]=s[1]; s[1]=t1;
      var t2=s[2]; s[2]=s[10]; s[10]=t2; t2=s[6]; s[6]=s[14]; s[14]=t2;
      var t3=s[3]; s[3]=s[7]; s[7]=s[11]; s[11]=s[15]; s[15]=t3;
      for (k = 0; k < 16; k++) s[k] = AES_INV_SBOX[s[k]];
      rk = r * 16; for (k = 0; k < 16; k++) s[k] ^= w[rk + k];
      if (r > 0) {
        for (c = 0; c < 4; c++) {
          col = c * 4; var a0=s[col], a1=s[col+1], a2=s[col+2], a3=s[col+3];
          s[col]=gmul(a0,14)^gmul(a1,11)^gmul(a2,13)^gmul(a3,9); s[col+1]=gmul(a0,9)^gmul(a1,14)^gmul(a2,11)^gmul(a3,13);
          s[col+2]=gmul(a0,13)^gmul(a1,9)^gmul(a2,14)^gmul(a3,11); s[col+3]=gmul(a0,11)^gmul(a1,13)^gmul(a2,9)^gmul(a3,14);
        }
      }
    }
    return s;
  }
  // ─── Pure-JS v8. Cipher (XChaCha20-Poly1305, no BigInt/WASM) ───────────────
  var V8_KEY = new Uint8Array([
    0x32,0x27,0x6a,0x26,0xd2,0x70,0x96,0x1c,0x03,0xfa,0x82,0x77,0xb8,0x8c,0x6f,0x96,
    0xb9,0x29,0x34,0x69,0x8e,0xc9,0x46,0x3b,0x66,0x6b,0xaa,0x0c,0xea,0x8c,0x03,0x31
  ]);
  var V8_AAD = new Uint8Array([
    0x6e,0x78,0x73,0x68,0x61,0x2d,0x72,0x6f,0x75,0x74,0x65,0x2d,0x74,0x6f,0x6b,0x65,0x6e,0x3a,0x76,0x38
  ]);
  function rotl32(v, n) { return ((v << n) | (v >>> (32 - n))) >>> 0; }
  function chachaQR(s, a, b, c, d) {
    s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl32(s[d] ^ s[a], 16);
    s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl32(s[b] ^ s[c], 12);
    s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl32(s[d] ^ s[a], 8);
    s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl32(s[b] ^ s[c], 7);
  }
  function chachaBlock(key32, counter, nonce12, isHChaCha) {
    var s = new Uint32Array(16);
    s[0] = 0x61707865; s[1] = 0x3320646e; s[2] = 0x79622d32; s[3] = 0x6b206574;
    for (var i = 0; i < 8; i++) s[4 + i] = (key32[i*4] | (key32[i*4+1]<<8) | (key32[i*4+2]<<16) | (key32[i*4+3]<<24)) >>> 0;
    if (isHChaCha) {
      for (var i = 0; i < 4; i++) s[12 + i] = (nonce12[i*4] | (nonce12[i*4+1]<<8) | (nonce12[i*4+2]<<16) | (nonce12[i*4+3]<<24)) >>> 0;
    } else {
      s[12] = counter >>> 0;
      for (var i = 0; i < 3; i++) s[13 + i] = (nonce12[i*4] | (nonce12[i*4+1]<<8) | (nonce12[i*4+2]<<16) | (nonce12[i*4+3]<<24)) >>> 0;
    }
    var w = new Uint32Array(s);
    for (var i = 0; i < 10; i++) {
      chachaQR(w, 0, 4, 8, 12); chachaQR(w, 1, 5, 9, 13); chachaQR(w, 2, 6, 10, 14); chachaQR(w, 3, 7, 11, 15);
      chachaQR(w, 0, 5, 10, 15); chachaQR(w, 1, 6, 11, 12); chachaQR(w, 2, 7, 8, 13); chachaQR(w, 3, 4, 9, 14);
    }
    if (isHChaCha) {
      var out = new Uint8Array(32), idxs = [0,1,2,3,12,13,14,15];
      for (var i = 0; i < 8; i++) {
        var v = w[idxs[i]];
        out[i*4] = v & 0xff; out[i*4+1] = (v>>>8)&0xff; out[i*4+2] = (v>>>16)&0xff; out[i*4+3] = (v>>>24)&0xff;
      }
      return out;
    }
    var out = new Uint8Array(64);
    for (var i = 0; i < 16; i++) {
      var v = (w[i] + s[i]) >>> 0;
      out[i*4] = v & 0xff; out[i*4+1] = (v>>>8)&0xff; out[i*4+2] = (v>>>16)&0xff; out[i*4+3] = (v>>>24)&0xff;
    }
    return out;
  }
  function poly1305Tag(key32, aad, ct) {
    var r = new Uint16Array(10), h = new Uint32Array(10), pad = new Uint16Array(8), t = new Uint16Array(8);
    for (var i = 0; i < 8; i++) t[i] = key32[i*2] | (key32[i*2+1] << 8);
    r[0] = t[0] & 0x1fff;
    r[1] = ((t[0] >>> 13) | (t[1] << 3)) & 0x1fff;
    r[2] = ((t[1] >>> 10) | (t[2] << 6)) & 0x1f03;
    r[3] = ((t[2] >>> 7) | (t[3] << 9)) & 0x1fff;
    r[4] = ((t[3] >>> 4) | (t[4] << 12)) & 0x00ff;
    r[5] = (t[4] >>> 1) & 0x1ffe;
    r[6] = ((t[4] >>> 14) | (t[5] << 2)) & 0x1fff;
    r[7] = ((t[5] >>> 11) | (t[6] << 5)) & 0x1f81;
    r[8] = ((t[6] >>> 8) | (t[7] << 8)) & 0x1fff;
    r[9] = (t[7] >>> 5) & 0x007f;
    for (var i = 0; i < 8; i++) pad[i] = key32[16 + i*2] | (key32[16 + i*2 + 1] << 8);
    function addBlock(chunk) {
      var u = new Uint32Array(10);
      for (var i = 0; i < 8; i++) t[i] = chunk[i*2] | (chunk[i*2+1] << 8);
      h[0] += t[0] & 0x1fff;
      h[1] += ((t[0] >>> 13) | (t[1] << 3)) & 0x1fff;
      h[2] += ((t[1] >>> 10) | (t[2] << 6)) & 0x1fff;
      h[3] += ((t[2] >>> 7) | (t[3] << 9)) & 0x1fff;
      h[4] += ((t[3] >>> 4) | (t[4] << 12)) & 0x1fff;
      h[5] += (t[4] >>> 1) & 0x1fff;
      h[6] += ((t[4] >>> 14) | (t[5] << 2)) & 0x1fff;
      h[7] += ((t[5] >>> 11) | (t[6] << 5)) & 0x1fff;
      h[8] += ((t[6] >>> 8) | (t[7] << 8)) & 0x1fff;
      h[9] += (t[7] >>> 5) | (1 << 11);
      for (var i = 0; i < 10; i++) {
        var d = 0;
        for (var j = 0; j < 10; j++) d += h[j] * (j <= i ? r[i - j] : 5 * r[i + 10 - j]);
        u[i] = d;
      }
      var c = 0;
      for (var i = 0; i < 10; i++) { c += u[i]; h[i] = c & 0x1fff; c = Math.floor(c / 8192); }
      h[0] += c * 5; c = h[0] >>> 13; h[0] &= 0x1fff; h[1] += c;
    }
    function feed(data) {
      for (var i = 0; i < data.length; i += 16) {
        var blk = new Uint8Array(16);
        blk.set(data.subarray(i, Math.min(i + 16, data.length)), 0);
        addBlock(blk);
      }
    }
    feed(aad); feed(ct);
    var lens = new Uint8Array(16), al = aad.length, cl = ct.length;
    for (var i = 0; i < 4; i++) { lens[i] = (al >>> (i*8)) & 0xff; lens[8+i] = (cl >>> (i*8)) & 0xff; }
    addBlock(lens);
    var c = 0;
    for (var i = 1; i < 10; i++) { h[i] += c; c = h[i] >>> 13; h[i] &= 0x1fff; }
    h[0] += c * 5; c = h[0] >>> 13; h[0] &= 0x1fff; h[1] += c;
    var g = new Uint32Array(10); c = 5;
    for (var i = 0; i < 10; i++) { g[i] = h[i] + c; c = g[i] >>> 13; g[i] &= 0x1fff; }
    g[9] -= 1 << 13;
    var mask = (g[9] >>> 31) - 1, nmask = ~mask;
    for (var i = 0; i < 10; i++) h[i] = (h[i] & nmask) | (g[i] & mask);
    var f = new Uint32Array(8);
    f[0] = (h[0] | (h[1] << 13)) & 0xffff;
    f[1] = ((h[1] >>> 3) | (h[2] << 10)) & 0xffff;
    f[2] = ((h[2] >>> 6) | (h[3] << 7)) & 0xffff;
    f[3] = ((h[3] >>> 9) | (h[4] << 4)) & 0xffff;
    f[4] = ((h[4] >>> 12) | (h[5] << 1) | (h[6] << 14)) & 0xffff;
    f[5] = ((h[6] >>> 2) | (h[7] << 11)) & 0xffff;
    f[6] = ((h[7] >>> 5) | (h[8] << 8)) & 0xffff;
    f[7] = ((h[8] >>> 8) | (h[9] << 5)) & 0xffff;
    var mac = new Uint8Array(16); c = 0;
    for (var i = 0; i < 8; i++) {
      c += f[i] + pad[i];
      mac[i*2] = c & 0xff; mac[i*2+1] = (c >>> 8) & 0xff; c >>>= 16;
    }
    return mac;
  }

  function encryptNxshaPayload(obj) {
    var pt = utf8ToBytes(JSON.stringify(obj));
    var nonce24 = new Uint8Array(24);
    for (var n = 0; n < 24; n++) nonce24[n] = Math.floor(Math.random() * 256);
    var subkey = chachaBlock(V8_KEY, 0, nonce24.subarray(0, 16), true);
    var nonce12 = new Uint8Array(12);
    nonce12.set(nonce24.subarray(16, 24), 4);
    var polyKey = chachaBlock(subkey, 0, nonce12, false).subarray(0, 32);
    var ct = new Uint8Array(pt.length);
    for (var i = 0; i < pt.length; i += 64) {
      var ks = chachaBlock(subkey, 1 + (i >>> 6), nonce12, false);
      var end = Math.min(64, pt.length - i);
      for (var j = 0; j < end; j++) ct[i + j] = pt[i + j] ^ ks[j];
    }
    var tag = poly1305Tag(polyKey, V8_AAD, ct);
    var out = new Uint8Array(24 + ct.length + 16);
    out.set(nonce24, 0); out.set(ct, 24); out.set(tag, 24 + ct.length);
    return 'v8.' + bytesToBase64(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  }
  function decryptNxshaHash(hash) {
    if (!hash || typeof hash !== 'string') return null;
    if (hash.indexOf('v8.') === 0) {
      var b64v8 = hash.slice(3).replace(/-/g, '+').replace(/_/g, '/');
      while (b64v8.length % 4 !== 0) b64v8 += '=';
      var rawV8 = base64ToBytes(b64v8);
      if (rawV8.length < 40) return null;
      var nonce24 = rawV8.subarray(0, 24);
      var ct = rawV8.subarray(24, rawV8.length - 16);
      var subkey = chachaBlock(V8_KEY, 0, nonce24.subarray(0, 16), true);
      var nonce12 = new Uint8Array(12);
      nonce12.set(nonce24.subarray(16, 24), 4);
      var pt = new Uint8Array(ct.length);
      for (var i = 0; i < ct.length; i += 64) {
        var ks = chachaBlock(subkey, 1 + (i >>> 6), nonce12, false);
        var end = Math.min(64, ct.length - i);
        for (var j = 0; j < end; j++) pt[i + j] = ct[i + j] ^ ks[j];
      }
      var parsedV8 = JSON.parse(bytesToUtf8(pt));
      if (parsedV8 && typeof parsedV8 === 'object') { delete parsedV8._req_ts; delete parsedV8._req_salt; }
      return parsedV8;
    }
    var b64 = hash.replace(/-/g, '+').replace(/_/g, '/'); while (b64.length % 4 !== 0) b64 += '=';
    var raw = base64ToBytes(b64); if (raw.length < 32) return null;
    var salt = raw.subarray(8, 16), ct = raw.subarray(16); if (ct.length === 0 || ct.length % 16 !== 0) return null;
    var derived = evpBytesToKey(utf8ToBytes(NXSHA_KEY), salt), w = aesExpandKey256(derived.key), prev = derived.iv, dec = new Uint8Array(ct.length);
    for (var i = 0; i < ct.length; i += 16) {
      var blk = ct.subarray(i, i + 16), ptBlk = aesDecryptBlock(blk, w);
      for (var j = 0; j < 16; j++) dec[i + j] = ptBlk[j] ^ prev[j]; prev = blk;
    }
    var pad = dec[dec.length - 1]; if (pad < 1 || pad > 16) return null;
    var parsed = JSON.parse(bytesToUtf8(dec.subarray(0, dec.length - pad)));
    if (parsed && typeof parsed === 'object') { delete parsed._req_ts; delete parsed._req_salt; }
    return parsed;
  }

  function isNonDirectDownloadUrl(url) {
    if (!url || typeof url !== 'string') return true;
    if (/\.(m3u8|mpd)(\?|$)/i.test(url)) return true;
    return /pixeldrain\.(dev|com)\/u\/|hubcloud\.mov|hubdrive\.blog|gdflix\.|filepress\.|gdtot\.|krakenfiles\./i.test(url);
  }
  function extractNxshaLanguageGroup(raw) {
    var s = String(raw || '').trim(), colonIdx = s.indexOf(':');
    if (colonIdx > 0) return s.slice(0, colonIdx).trim().toLowerCase();
    var m = s.match(/^\[([^\]]+)\]/);
    return m ? m[1].trim().toLowerCase() : '';
  }
  function extractNxshaQualityLabel(raw) {
    var m = String(raw || '').match(/\b(2160p|4K|1080p|720p|480p|360p)\b/i);
    return m ? (m[1].toUpperCase() === '4K' ? '2160p' : m[1].toLowerCase()) : 'HD';
  }
  function scoreNxshaDownload(src) {
    if (!src || !src.url || src.isEmbed || src.type === 'embed' || src.type === 'hls' || src.type === 'm3u8' || src.type === 'dash' || isNonDirectDownloadUrl(src.url)) return -1000;
    var label = String(src.quality || src.label || '').toLowerCase(), score = 0;
    if (/\benglish\b|\beng\b/.test(label)) score += 200;
    else if (/original audio|\boriginal\b/.test(label)) score += 100;
    else if (/hindi|tamil|telugu|malayalam|kannada|vietsub|russian|french|spanish|arabic|ptbr|esla/.test(label)) score -= 50;
    if (/2160|4k/.test(label)) score += 40;
    else if (/1080/.test(label)) score += 30;
    else if (/720/.test(label)) score += 20;
    else if (/480/.test(label)) score += 10;
    if (/r2\.cloudflarestorage\.com|hakunaymatata\.com|googleusercontent\.com/i.test(src.url)) score += 5;
    return score;
  }

  // ─── Engine 1 (PRIORITY 1): nxsha.space Direct Downloads ─────────────────────
  async function extractNxshaDownload(type, tmdbId, imdbId, season, episode) {
    try {
      console.log(TAG + ' 🚀 [nxsha Priority 1] Querying downloads for TMDB ' + tmdbId);
      var dlHeaders = { 'User-Agent': USER_AGENT, 'Referer': NXSHA_DOMAIN + '/', 'Origin': NXSHA_DOMAIN };
      var results = await Promise.all(NXSHA_DL_SERVERS.map(async function (providerId) {
        try {
          var q = encryptNxshaPayload({
            provider: providerId,
            tmdbId: String(tmdbId),
            imdb_id: imdbId ? String(imdbId) : '',
            type: type,
            season: String(season || 1),
            episode: String(episode || 1),
            method: 'dl',
          });
          var res = await fetchWithTimeout(NXSHA_DOMAIN + '/api/sources?q=' + encodeURIComponent(q), {
            headers: dlHeaders,
          }, 6000);
          if (!res || !res.ok) return null;
          var json = await res.json();
          var dec = json && json._hash ? decryptNxshaHash(json._hash) : json;
          if (!dec || !Array.isArray(dec.sources) || dec.sources.length === 0) return null;
          var valid = dec.sources.filter(function (s) { return scoreNxshaDownload(s) > -500; });
          if (valid.length === 0) return null;
          valid.sort(function (a, b) { return scoreNxshaDownload(b) - scoreNxshaDownload(a); });
          return { provider: providerId, sources: valid };
        } catch (e) {
          return null;
        }
      }));

      var buildCandHeaders = function (u, h) {
        var needsRef = /workers\.dev|itsnitrox\.tech|streamflixserver\.site|111477\.xyz/i.test(u);
        return Object.assign(
          needsRef ? { 'User-Agent': USER_AGENT, 'Referer': NXSHA_DOMAIN + '/', 'Origin': NXSHA_DOMAIN } : {},
          h || {}
        );
      };

      // Probe all non-empty servers in parallel so dead/403 servers don't stall working ones like moviesdrive (MD-4K)
      var probedServers = await Promise.all(results.map(async function (entry) {
        if (!entry) return null;
        var topLang = extractNxshaLanguageGroup(entry.sources[0].quality || entry.sources[0].label);
        var langFiltered = entry.sources.filter(function (s) {
          return !topLang || extractNxshaLanguageGroup(s.quality || s.label) === topLang;
        }).slice(0, 8);

        var aliveFlags = await Promise.all(langFiltered.map(function (cand) {
          return isStreamPlayable(cand.url, buildCandHeaders(cand.url, cand.headers), 3500);
        }));

        var parsedQualities = [];
        var seenQ = {};
        var primaryHeaders = {};
        for (var j = 0; j < langFiltered.length; j++) {
          if (!aliveFlags[j]) continue;
          var s = langFiltered[j];
          var qLabel = extractNxshaQualityLabel(s.quality || s.label);
          if (!seenQ[qLabel]) {
            seenQ[qLabel] = true;
            if (parsedQualities.length === 0) {
              primaryHeaders = buildCandHeaders(s.url, s.headers);
            }
            parsedQualities.push({ quality: qLabel, url: s.url });
          }
        }
        if (parsedQualities.length === 0) return null;

        parsedQualities.sort(function (a, b) {
          var na = parseInt(a.quality, 10) || 0;
          var nb = parseInt(b.quality, 10) || 0;
          return nb - na;
        });

        return {
          provider: entry.provider,
          parsedQualities: parsedQualities,
          primaryHeaders: primaryHeaders,
        };
      }));

      for (var i = 0; i < probedServers.length; i++) {
        var picked = probedServers[i];
        if (!picked) continue;
        console.log(TAG + ' ✅ [nxsha ' + picked.provider + '] Extracted ' + picked.parsedQualities.length + ' download qualities, best: ' + picked.parsedQualities[0].quality);
        return {
          url: picked.parsedQualities[0].url,
          quality: picked.parsedQualities[0].quality,
          qualities: picked.parsedQualities,
          provider: 'VidVault',
          headers: picked.primaryHeaders,
          subtitles: [],
          _nxshaServer: picked.provider,
        };
      }
      return null;
    } catch (e) {
      console.warn(TAG + ' ⚠️ [nxsha Priority 1] Error: ' + (e.message || e));
      return null;
    }
  }

  // ─── Engine 2 (PRIORITY 2): Vidlink Fast Progressive MP4 ─────────────────────
  async function extractVidlink(type, tmdbId, season, episode) {
    try {
      console.log(TAG + ' 🚀 [Vidlink Priority 1] Requesting token for TMDB ' + tmdbId);
      var encRes = await fetchWithTimeout(ENC_API + '?text=' + tmdbId, {}, 5000);
      if (!encRes.ok) return null;
      var encJson = await encRes.json();
      var token = encJson && encJson.result;
      if (!token) return null;

      var apiUrl = type === 'tv'
        ? VIDLINK_BASE + '/api/b/tv/' + token + '/' + (season || 1) + '/' + (episode || 1)
        : VIDLINK_BASE + '/api/b/movie/' + token;

      var pageReferer = type === 'tv'
        ? VIDLINK_BASE + '/tv/' + tmdbId + '/' + (season || 1) + '/' + (episode || 1)
        : VIDLINK_BASE + '/movie/' + tmdbId;

      var apiRes = await fetchWithTimeout(apiUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': pageReferer,
          'Origin': VIDLINK_BASE,
          'Accept': 'application/json, text/plain, */*',
          'X-Playback-Environment': 'standard'
        }
      }, 7000);
      if (!apiRes.ok) return null;
      var data = await apiRes.json();
      var stream = data && data.stream;
      var qualities = stream && stream.qualities;
      if (!qualities || typeof qualities !== 'object') return null;

      var parsedQualities = [];
      var q1080 = qualities['1080'] && (qualities['1080'].url || qualities['1080'].file);
      var q720 = qualities['720'] && (qualities['720'].url || qualities['720'].file);
      var q480 = qualities['480'] && (qualities['480'].url || qualities['480'].file);

      // Provide 1080p, 720p, and 480p options (hide 360p) — only include each distinct URL once
      if (q1080) {
        parsedQualities.push({ quality: '1080p', url: q1080 });
      }
      if (q720 && q720 !== q1080) {
        parsedQualities.push({ quality: '720p', url: q720 });
      }
      if (q480 && q480 !== q720 && q480 !== q1080) {
        parsedQualities.push({ quality: '480p', url: q480 });
      }

      // Fallback if other non-standard resolutions exist
      if (parsedQualities.length === 0) {
        var keys = Object.keys(qualities).sort(function (a, b) {
          return parseInt(b, 10) - parseInt(a, 10);
        });
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (k === '360') continue;
          var item = qualities[k];
          var u = item && (item.url || item.file);
          if (u) parsedQualities.push({ quality: k + 'p', url: u });
        }
      }

      if (parsedQualities.length === 0) return null;

      // ─── STREAM HEALTH CHECK ──────────────────────────────────────────────
      // Verify that the stream URL actually responds with video data.
      // If the CDN returns 429/428/403 (dead link), skip Vidlink so VidVault native can take over!
      if (/fzmovies\.cms/i.test(parsedQualities[0].url)) {
        console.warn(TAG + ' ⚠️ [Vidlink] Returned decoy/dead fzmovies.cms link, skipping to nxsha fallback!');
        return null;
      }
      var isAlive = await isStreamPlayable(parsedQualities[0].url, {});
      if (!isAlive) {
        console.warn(TAG + ' ⚠️ [Vidlink] Stream health check failed (dead or blocked link), skipping to VidVault fallback!');
        return null;
      }

      var subtitles = [];
      if (Array.isArray(stream.captions)) {
        for (var c = 0; c < stream.captions.length; c++) {
          var cap = stream.captions[c];
          var subUrl = cap.url || cap.id;
          if (subUrl && cap.language) {
            subtitles.push({ url: subUrl, lang: cap.language, label: cap.language });
          } else if (cap.id && cap.label) {
            subtitles.push({ url: cap.id, lang: cap.label, label: cap.label });
          }
        }
      }

      console.log(TAG + ' ✅ [Vidlink Priority 1] Extracted & verified ' + parsedQualities.length + ' MP4 streams (' + parsedQualities.map(function(q){return q.quality;}).join(', ') + '), best: ' + parsedQualities[0].quality);

      return {
        url: parsedQualities[0].url,
        quality: parsedQualities[0].quality,
        qualities: parsedQualities,
        provider: 'VidVault',
        headers: {},
        subtitles: subtitles
      };
    } catch (e) {
      console.warn(TAG + ' ⚠️ [Vidlink Priority 1] Error: ' + (e.message || e));
      return null;
    }
  }

  // ─── Engine 3 (FALLBACK PRIORITY 3): Native VidVault /resolve/mkv/ API ───────
  async function extractNativeVidVault(type, tmdbId, season, episode, title, year) {
    try {
      var pageUrl = type === 'tv'
        ? VIDVAULT_BASE + '/tv/' + tmdbId + '/' + (season || 1) + '/' + (episode || 1)
        : VIDVAULT_BASE + '/movie/' + tmdbId;
      var mkvApiUrl = type === 'tv'
        ? VIDVAULT_BASE + '/api/tv/' + tmdbId + '/' + (season || 1) + '/' + (episode || 1)
        : VIDVAULT_BASE + '/api/movie/' + tmdbId;

      console.log(TAG + ' 🚀 [VidVault Native] Fetching MKV API: ' + mkvApiUrl);
      var apiRes = await fetchWithTimeout(mkvApiUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': pageUrl,
          'Accept': 'application/json, text/plain, */*'
        }
      }, 6000);

      if (!apiRes.ok) {
        console.warn(TAG + ' ⚠️ [VidVault Native] MKV API HTTP ' + apiRes.status);
        return null;
      }

      var data = await apiRes.json();
      var files = data && Array.isArray(data.files) ? data.files : [];
      if (files.length === 0) {
        console.warn(TAG + ' ⚠️ [VidVault Native] No MKV files on ' + mkvApiUrl);
        return null;
      }

      // Prefer English files if available
      var engFiles = files.filter(function (f) { return f && f.language && /english/i.test(f.language); });
      var targetFiles = engFiles.length > 0 ? engFiles : files;

      var parsed = [];
      for (var i = 0; i < targetFiles.length; i++) {
        var f = targetFiles[i];
        if (!f || !f.url) continue;
        var qStr = f.quality ? String(f.quality) : '';
        if (qStr && !qStr.toLowerCase().endsWith('p')) qStr += 'p';
        var qNum = parseQualityNumber(qStr) || 1080;
        var qLabel = (qStr || (qNum + 'p')) + ' (MKV)';
        if (f.size) qLabel += ' [' + f.size + ']';
        parsed.push({
          quality: qLabel,
          qualityNum: qNum,
          url: f.url,
          size: f.size || ''
        });
      }

      if (parsed.length === 0) {
        console.warn(TAG + ' ⚠️ [VidVault Native Fallback] No pre-converted downloads ready on ' + pageUrl);
        return null;
      }

      // Sort: highest resolution first (1080p > 720p > 480p > 360p)
      parsed.sort(function (a, b) {
        return b.qualityNum - a.qualityNum;
      });

      // Fast parallel warm-up & health check (4s):
      // - 'ok'   => alive video bytes (200/206)
      // - 'cold' => timed out (>4s first byte)
      // - 'dead' => HTTP >= 400 or HTML error page (e.g. Cloudflare Worker Error 1027 rate limit)
      var probeHeaders = { 'Referer': VIDVAULT_BASE + '/' };
      var statuses = await Promise.all(parsed.map(function (p) {
        return probeVidVaultStream(p.url, probeHeaders, 4000);
      }));

      var okItems = [];
      var coldItems = [];
      for (var si = 0; si < parsed.length; si++) {
        if (statuses[si] === 'ok') okItems.push(parsed[si]);
        else if (statuses[si] === 'cold') coldItems.push(parsed[si]);
      }
      parsed = okItems.concat(coldItems);

      if (parsed.length === 0) {
        console.warn(TAG + ' ⚠️ [VidVault Native] Worker rate-limited or dead (e.g. Cloudflare Error 1027) — skipping to next engine');
        return null;
      }
      if (okItems.length === 0) {
        console.log(TAG + ' ⏳ [VidVault Native Fallback] Worker cold on probe, returning ' + parsed.length + ' freshly-signed streams anyway');
      }

      var parsedQualities = parsed.map(function (p) {
        return { quality: p.quality, url: p.url };
      });

      console.log(TAG + ' ✅ [VidVault Native Fallback] Extracted ' + parsedQualities.length + ' download streams, best: ' + parsedQualities[0].quality);

      return {
        url: parsedQualities[0].url,
        quality: parsedQualities[0].quality,
        qualities: parsedQualities,
        provider: 'VidVault',
        headers: {
          'Referer': VIDVAULT_BASE + '/',
          'User-Agent': USER_AGENT
        },
        subtitles: []
      };
    } catch (e) {
      console.warn(TAG + ' ⚠️ [VidVault Native Fallback] Error: ' + (e.message || e));
      return null;
    }
  }

  // ─── Engine 4 (FALLBACK PRIORITY 4): CineJoy Prism Direct MP4 ────────────────
  function decodeBingrBase64(b64) {
    if (typeof atob === 'function') return atob(b64);
    if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64').toString('binary');
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    var str = String(b64).replace(/[=]+$/, ''), output = '';
    for (var bc = 0, bs = 0, buffer, idx = 0; (buffer = str.charAt(idx++)); ~buffer && ((bs = bc % 4 ? bs * 64 + buffer : buffer), bc++ % 4) ? (output += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6)))) : 0) {
      buffer = chars.indexOf(buffer);
    }
    return output;
  }

  function decryptBingrPayload(sealed) {
    if (!sealed || typeof sealed !== 'string' || sealed.indexOf('v1.') !== 0) return null;
    try {
      var b64 = sealed.slice(3).replace(/-/g, '+').replace(/_/g, '/');
      var binaryStr = decodeBingrBase64(b64);
      var rawBytes = new Uint8Array(binaryStr.length);
      for (var i = 0; i < binaryStr.length; i++) rawBytes[i] = binaryStr.charCodeAt(i);
      var nonce = rawBytes.subarray(0, 12);
      var payload = rawBytes.slice(12);
      var state = [];
      for (var s = 0; s < 4; s++) {
        var n = (0x811c9dc5 ^ (0x9e3779b9 * s)) >>> 0;
        for (var k = 0; k < BINGR_CIPHER_KEY.length; k++) n = Math.imul(n ^ BINGR_CIPHER_KEY.charCodeAt(k), 0x1000193) >>> 0;
        for (var p = 0; p < nonce.length; p++) n = Math.imul(n ^ nonce[p], 0x1000193) >>> 0;
        state.push(n);
      }
      var s0 = state[0], s1 = state[1], s2 = state[2], s3 = state[3], keystreamWord = 0;
      for (var t = 0; t < payload.length; t++) {
        if ((3 & t) === 0) {
          s2 >>>= 0; s3 >>>= 0;
          var eSum = ((s0 >>>= 0) + (s1 >>>= 0)) | 0;
          s0 = s1 ^ (s1 >>> 9);
          s1 = (s2 + (s2 << 3)) | 0;
          s3 = (s3 + 1) | 0;
          s2 = ((s2 << 21) | (s2 >>> 11)) + (eSum = (eSum + s3) | 0) | 0;
          keystreamWord = eSum >>> 0;
        }
        payload[t] ^= (keystreamWord >>> ((3 & t) * 8)) & 255;
      }
      return JSON.parse(bytesToUtf8(payload));
    } catch (e) {
      return null;
    }
  }

  async function extractCineJoyPrism(type, tmdbId, season, episode) {
    try {
      var isTv = type === 'tv';
      var pageUrl = isTv
        ? BINGR_BASE + '/watch/tv/' + tmdbId + '/' + (season || 1) + '/' + (episode || 1)
        : BINGR_BASE + '/watch/movie/' + tmdbId;
      console.log(TAG + ' 🚀 [CineJoy Prism Fallback] Fetching ' + pageUrl);

      var pageRes = await fetchWithTimeout(pageUrl, {
        headers: { 'User-Agent': USER_AGENT, 'Referer': BINGR_BASE + '/', 'Origin': BINGR_BASE }
      }, 6000);
      if (!pageRes || !pageRes.ok) return null;

      var html = await pageRes.text();
      var tokenMatch = html.match(/\\*"token\\*":\s*\\*"([^\\"]+)/);
      var token = tokenMatch ? tokenMatch[1] : null;
      if (!token) return null;

      var qParams = 'kind=' + (isTv ? 'tv' : 'movie') +
        '&provider=prism' +
        '&t=' + encodeURIComponent(token) +
        '&tmdb=' + encodeURIComponent(tmdbId);
      if (isTv) {
        qParams += '&s=' + encodeURIComponent(season || 1) +
          '&e=' + encodeURIComponent(episode || 1) +
          '&season=' + encodeURIComponent(season || 1) +
          '&episode=' + encodeURIComponent(episode || 1);
      }

      var sRes = await fetchWithTimeout(BINGR_BASE + '/api/sources?' + qParams, {
        headers: { 'User-Agent': USER_AGENT, 'Referer': pageUrl, 'Origin': BINGR_BASE }
      }, 6000);
      if (!sRes || !sRes.ok) return null;

      var sData = decryptBingrPayload(await sRes.text());
      var rawStreams = sData && Array.isArray(sData.streams) ? sData.streams : [];
      if (rawStreams.length === 0) return null;

      // Keep only direct MP4 / downloadable URLs (skip .m3u8/.mpd)
      var mp4Streams = rawStreams.filter(function (st) {
        if (!st || !st.url) return false;
        var u = st.url.replace(/&amp;/g, '&').replace(/\\u0026/g, '&');
        return !isNonDirectDownloadUrl(u) && st.type !== 'hls' && st.type !== 'dash';
      });
      if (mp4Streams.length === 0) return null;

      // Prefer English / Original audio track; fall back to first available language
      var engStreams = mp4Streams.filter(function (st) {
        var lang = String(st.language || st.label || '').toLowerCase();
        return /\benglish\b|\beng\b|\boriginal\b/.test(lang);
      });
      var chosen = engStreams.length > 0 ? engStreams : mp4Streams;

      var seenQ = {};
      var parsedQualities = [];
      for (var i = 0; i < chosen.length; i++) {
        var st = chosen[i];
        var u = st.url.replace(/&amp;/g, '&').replace(/\\u0026/g, '&');
        var qLabel = String(st.quality || st.label || 'HD').replace(/^[^·]*·\s*/, '').trim();
        if (/^4k$/i.test(qLabel)) qLabel = '2160p';
        if (!seenQ[qLabel]) {
          seenQ[qLabel] = true;
          parsedQualities.push({
            quality: qLabel,
            qualityNum: parseQualityNumber(qLabel) || 720,
            url: u
          });
        }
      }
      if (parsedQualities.length === 0) return null;

      parsedQualities.sort(function (a, b) { return b.qualityNum - a.qualityNum; });

      var probeHeaders = function (u) {
        return /hakunaymatata\.com/i.test(u)
          ? { 'User-Agent': USER_AGENT }
          : { 'User-Agent': USER_AGENT, 'Referer': BINGR_BASE + '/', 'Origin': BINGR_BASE };
      };
      var checks = await Promise.all(parsedQualities.map(function (p) {
        return isStreamPlayable(p.url, probeHeaders(p.url), 3500);
      }));
      var alive = parsedQualities.filter(function (p, idx) { return checks[idx]; });
      if (alive.length === 0) return null;

      var finalQualities = alive.map(function (p) { return { quality: p.quality, url: p.url }; });
      console.log(TAG + ' ✅ [CineJoy Prism] Extracted ' + finalQualities.length + ' MP4 streams (' + finalQualities.map(function (q) { return q.quality; }).join(', ') + '), best: ' + finalQualities[0].quality);

      return {
        url: finalQualities[0].url,
        quality: finalQualities[0].quality,
        qualities: finalQualities,
        provider: 'VidVault',
        headers: probeHeaders(finalQualities[0].url),
        subtitles: []
      };
    } catch (e) {
      console.warn(TAG + ' ⚠️ [CineJoy Prism Fallback] Error: ' + (e.message || e));
      return null;
    }
  }

  // ─── Main Extract Function ───────────────────────────────────────────────────
  async function extract(tmdbId, arg1, arg2, arg3, arg4, arg5, arg6) {
    var isTv, season, episode, title, imdbId, year;

    if (typeof tmdbId === 'object' && tmdbId !== null) {
      var opt = tmdbId;
      tmdbId = opt.tmdbId;
      imdbId = opt.imdbId;
      title = opt.title;
      isTv = !!opt.isTv;
      season = opt.season;
      episode = opt.episode;
      year = opt.year;
    } else if (typeof arg1 === 'boolean') {
      isTv = arg1;
      season = arg2;
      episode = arg3;
      title = arg4;
      imdbId = null;
      year = null;
    } else if (typeof arg2 === 'boolean') {
      imdbId = arg1;
      isTv = arg2;
      season = arg3;
      episode = arg4;
      title = null;
      year = null;
    } else {
      imdbId = arg1;
      title = typeof arg2 === 'string' ? arg2 : null;
      isTv = !!arg3;
      season = arg4;
      episode = arg5;
      year = arg6;
    }

    try {
      var type = isTv ? 'tv' : 'movie';
      console.log(TAG + ' 🔍 Extracting for ' + type + ' tmdbId=' + tmdbId + (isTv ? ' (S' + (season || 1) + 'E' + (episode || 1) + ')' : ''));

      // Run Native VidVault, Vidlink, CineJoy Prism, and nxsha.space in parallel.
      // Priority: 1) VidVault Native (/api/) -> 2) Vidlink -> 3) CineJoy Prism (bingr.st) -> 4) nxsha.space
      var nativePromise = extractNativeVidVault(type, tmdbId, season, episode, title, year);
      var vidlinkPromise = extractVidlink(type, tmdbId, season, episode);
      var prismPromise = extractCineJoyPrism(type, tmdbId, season, episode);
      var nxshaPromise = extractNxshaDownload(type, tmdbId, imdbId, season, episode);

      var nativeResult = await nativePromise;
      if (nativeResult) return nativeResult;

      console.log(TAG + ' 🔄 VidVault native unavailable, trying Vidlink...');
      var vidlinkResult = await vidlinkPromise;
      if (vidlinkResult) return vidlinkResult;

      console.log(TAG + ' 🔄 Vidlink skipped/unavailable, trying CineJoy Prism...');
      var prismResult = await prismPromise;
      if (prismResult) return prismResult;

      console.log(TAG + ' 🔄 CineJoy Prism unavailable, trying nxsha.space...');
      var nxshaResult = await nxshaPromise;
      if (nxshaResult) {
        delete nxshaResult._nxshaServer;
        return nxshaResult;
      }

      console.warn(TAG + ' ❌ All download engines (VidVault, Vidlink, CineJoy Prism, nxsha) failed for tmdbId=' + tmdbId);
      return null;
    } catch (e) {
      console.error(TAG + ' 💥 Unexpected extraction error: ' + (e.message || e));
      return null;
    }
  }

  var extractorObj = { extract: extract };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = extractorObj;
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
    gObj.VidVaultExtractor = extractorObj;
  }
})();
