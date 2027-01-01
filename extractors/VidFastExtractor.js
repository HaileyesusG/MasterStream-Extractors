/**
 * VidFastExtractor — powered by nxsha.space multi-server API.
 * Self-contained CommonJS JS for remote hot-update (Hermes, V8, Node.js).
 * Hosted at: HaileyesusG/MasterStream-Extractors/extractors/VidFastExtractor.js
 *
 * To update: edit this file, run Update-Manifest.ps1, commit and push.
 * The app will pick it up within 1 hour (no app release needed).
 */
(function () {
  var TAG = '[VidFastExtractor]';
  var SUPPORTS_MOVIE = true;
  var SUPPORTS_TV    = true;

  var DOMAIN = 'https://nxsha.space';
  var NXSHA_KEY = '38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120';
  var USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  // Server priority batches — edit here to change priority
  var PRIMARY_SERVERS   = ['mahalala', 'castle', 'icemango', 'nitro', 'streamflix', 'awsind'];
  var SECONDARY_SERVERS = ['watchout', 'vixolity', 'purstream', 'bdxs', 'stvv', 'ophim'];

  // ─── Pure-JS Crypto (MD5 + AES-256-CBC + OpenSSL EVP_BytesToKey) ──────────
  function utf8ToBytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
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
    var out = '';
    var i = 0;
    while (i < bytes.length) {
      var b0 = bytes[i++];
      if (b0 < 0x80) {
        out += String.fromCharCode(b0);
      } else if ((b0 & 0xe0) === 0xc0) {
        out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
      } else if ((b0 & 0xf0) === 0xe0) {
        out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
      } else {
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
      var b0 = bytes[i];
      var b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
      var b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      var triplet = (b0 << 16) | (b1 << 8) | b2;
      res += B64_CHARS[(triplet >> 18) & 63];
      res += B64_CHARS[(triplet >> 12) & 63];
      res += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 63] : '=';
      res += i + 2 < bytes.length ? B64_CHARS[triplet & 63] : '=';
    }
    return res;
  }

  function base64ToBytes(b64) {
    var clean = b64.replace(/=+$/, '');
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

  // MD5 implementation
  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  var MD5_K = (function () {
    var k = [];
    for (var i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    return k;
  })();

  function md5Bytes(msg) {
    var origLen = msg.length;
    var bitLen = origLen * 8;
    var padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
    var buf = new Uint8Array(origLen + 1 + padLen + 8);
    buf.set(msg, 0);
    buf[origLen] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(buf.length - 8, bitLen >>> 0, true);
    dv.setUint32(buf.length - 4, Math.floor(bitLen / 4294967296) >>> 0, true);

    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (var offset = 0; offset < buf.length; offset += 64) {
      var M = [];
      for (var j = 0; j < 16; j++) M[j] = dv.getUint32(offset + j * 4, true);
      var A = a0, B = b0, C = c0, D = d0;
      for (var i = 0; i < 64; i++) {
        var F, g;
        if (i < 16) { F = (B & C) | ((~B) & D); g = i; }
        else if (i < 32) { F = (D & B) | ((~D) & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | (~D)); g = (7 * i) % 16; }
        var sum = (A + F + MD5_K[i] + M[g]) >>> 0;
        var s = MD5_S[i];
        var rot = ((sum << s) | (sum >>> (32 - s))) >>> 0;
        A = D; D = C; C = B; B = (B + rot) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    var out = new Uint8Array(16);
    var odv = new DataView(out.buffer);
    odv.setUint32(0, a0, true); odv.setUint32(4, b0, true); odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
    return out;
  }

  function evpBytesToKey(passwordBytes, saltBytes) {
    var d = new Uint8Array(48);
    var filled = 0;
    var prev = new Uint8Array(0);
    while (filled < 48) {
      var input = new Uint8Array(prev.length + passwordBytes.length + saltBytes.length);
      input.set(prev, 0);
      input.set(passwordBytes, prev.length);
      input.set(saltBytes, prev.length + passwordBytes.length);
      prev = md5Bytes(input);
      var take = Math.min(prev.length, 48 - filled);
      d.set(prev.subarray(0, take), filled);
      filled += take;
    }
    return { key: d.subarray(0, 32), iv: d.subarray(32, 48) };
  }

  // AES-256-CBC implementation
  var AES_SBOX = new Uint8Array([
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
  ]);
  var AES_INV_SBOX = (function () {
    var inv = new Uint8Array(256);
    for (var i = 0; i < 256; i++) inv[AES_SBOX[i]] = i;
    return inv;
  })();
  var AES_RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];

  function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
  function gmul(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) {
      if (b & 1) p ^= a;
      a = xtime(a);
      b >>= 1;
    }
    return p;
  }

  function aesExpandKey256(keyBytes) {
    var w = new Uint8Array(240);
    w.set(keyBytes, 0);
    var i = 32;
    var rconIdx = 0;
    while (i < 240) {
      var t0 = w[i - 4], t1 = w[i - 3], t2 = w[i - 2], t3 = w[i - 1];
      if (i % 32 === 0) {
        var nt0 = AES_SBOX[t1] ^ AES_RCON[rconIdx++];
        var nt1 = AES_SBOX[t2];
        var nt2 = AES_SBOX[t3];
        var nt3 = AES_SBOX[t0];
        t0 = nt0; t1 = nt1; t2 = nt2; t3 = nt3;
      } else if (i % 32 === 16) {
        t0 = AES_SBOX[t0]; t1 = AES_SBOX[t1]; t2 = AES_SBOX[t2]; t3 = AES_SBOX[t3];
      }
      w[i]     = w[i - 32] ^ t0;
      w[i + 1] = w[i - 31] ^ t1;
      w[i + 2] = w[i - 30] ^ t2;
      w[i + 3] = w[i - 29] ^ t3;
      i += 4;
    }
    return w;
  }

  function aesEncryptBlock(block, w) {
    var s = new Uint8Array(block);
    var r, c, col;
    for (var k = 0; k < 16; k++) s[k] ^= w[k];
    for (r = 1; r <= 14; r++) {
      for (k = 0; k < 16; k++) s[k] = AES_SBOX[s[k]];
      var t1 = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t1;
      var t2 = s[2]; s[2] = s[10]; s[10] = t2; t2 = s[6]; s[6] = s[14]; s[14] = t2;
      var t3 = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t3;
      if (r < 14) {
        for (c = 0; c < 4; c++) {
          col = c * 4;
          var a0 = s[col], a1 = s[col + 1], a2 = s[col + 2], a3 = s[col + 3];
          s[col]     = gmul(a0, 2) ^ gmul(a1, 3) ^ a2 ^ a3;
          s[col + 1] = a0 ^ gmul(a1, 2) ^ gmul(a2, 3) ^ a3;
          s[col + 2] = a0 ^ a1 ^ gmul(a2, 2) ^ gmul(a3, 3);
          s[col + 3] = gmul(a0, 3) ^ a1 ^ a2 ^ gmul(a3, 2);
        }
      }
      var rk = r * 16;
      for (k = 0; k < 16; k++) s[k] ^= w[rk + k];
    }
    return s;
  }

  function aesDecryptBlock(block, w) {
    var s = new Uint8Array(block);
    var r, c, col, k;
    var rk = 14 * 16;
    for (k = 0; k < 16; k++) s[k] ^= w[rk + k];
    for (r = 13; r >= 0; r--) {
      var t1 = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t1;
      var t2 = s[2]; s[2] = s[10]; s[10] = t2; t2 = s[6]; s[6] = s[14]; s[14] = t2;
      var t3 = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t3;
      for (k = 0; k < 16; k++) s[k] = AES_INV_SBOX[s[k]];
      rk = r * 16;
      for (k = 0; k < 16; k++) s[k] ^= w[rk + k];
      if (r > 0) {
        for (c = 0; c < 4; c++) {
          col = c * 4;
          var a0 = s[col], a1 = s[col + 1], a2 = s[col + 2], a3 = s[col + 3];
          s[col]     = gmul(a0, 14) ^ gmul(a1, 11) ^ gmul(a2, 13) ^ gmul(a3, 9);
          s[col + 1] = gmul(a0, 9)  ^ gmul(a1, 14) ^ gmul(a2, 11) ^ gmul(a3, 13);
          s[col + 2] = gmul(a0, 13) ^ gmul(a1, 9)  ^ gmul(a2, 14) ^ gmul(a3, 11);
          s[col + 3] = gmul(a0, 11) ^ gmul(a1, 13) ^ gmul(a2, 9)  ^ gmul(a3, 14);
        }
      }
    }
    return s;
  }

  // ─── Pure-JS v8. Cipher (XChaCha20-Poly1305, no BigInt/WASM) ───────────────
  var V8_KEY = new Uint8Array([
    0x0e,0xae,0x2f,0xd1,0xe7,0x3b,0x7e,0x4d,0xc5,0x49,0xaf,0x03,0x0d,0x38,0x39,0xb6,
    0x2c,0x31,0xda,0xb1,0xa9,0xfa,0x77,0xe3,0xf9,0x4e,0x11,0x9a,0x64,0x65,0x9e,0xf2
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
      if (parsedV8 && typeof parsedV8 === 'object') {
        delete parsedV8._req_ts;
        delete parsedV8._req_salt;
      }
      return parsedV8;
    }
    var b64 = hash.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    var raw = base64ToBytes(b64);
    if (raw.length < 32) return null;
    var salt = raw.subarray(8, 16);
    var ct = raw.subarray(16);
    if (ct.length === 0 || ct.length % 16 !== 0) return null;

    var derived = evpBytesToKey(utf8ToBytes(NXSHA_KEY), salt);
    var w = aesExpandKey256(derived.key);
    var prev = derived.iv;
    var dec = new Uint8Array(ct.length);

    for (var i = 0; i < ct.length; i += 16) {
      var blk = ct.subarray(i, i + 16);
      var ptBlk = aesDecryptBlock(blk, w);
      for (var j = 0; j < 16; j++) dec[i + j] = ptBlk[j] ^ prev[j];
      prev = blk;
    }

    var pad = dec[dec.length - 1];
    if (pad < 1 || pad > 16) return null;
    var unpadded = dec.subarray(0, dec.length - pad);
    var parsed = JSON.parse(bytesToUtf8(unpadded));
    if (parsed && typeof parsed === 'object') {
      delete parsed._req_ts;
      delete parsed._req_salt;
    }
    return parsed;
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
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timeoutId = controller ? setTimeout(function () { controller.abort(); }, 3500) : null;
      var res = await fetch('https://backendmasterstream.onrender.com/api/amharic/catalog', {
        signal: controller ? controller.signal : undefined,
      });
      if (timeoutId) clearTimeout(timeoutId);
      if (res && res.ok) {
        var data = await res.json();
        if (data && (data.tv || data.movies)) {
          var mergedTv = Object.assign({}, AMHARIC_CATALOG.tv, data.tv || {});
          var mergedMovies = Object.assign({}, AMHARIC_CATALOG.movies, data.movies || {});
          dynamicCatalogCache = { tv: mergedTv, movies: mergedMovies };
          dynamicCatalogExpiry = now + (5 * 60 * 1000);
          return dynamicCatalogCache;
        }
      }
    } catch (fetchErr) {}
    return AMHARIC_CATALOG;
  }

  // ─── Stream Health Check ────────────────────────────────────────────────────
  async function isStreamPlayable(url, headers, sourceType) {
    if (!url) return false;
    var timeoutId = null;
    try {
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      timeoutId = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, 5000) : null;
      var isHlsHint = sourceType === 'hls' || sourceType === 'm3u8' || url.indexOf('.m3u8') > -1;
      var reqHeaders = Object.assign({}, headers || {});
      if (!isHlsHint) reqHeaders['Range'] = 'bytes=0-15';

      var res = await fetch(url, {
        method: 'GET',
        headers: reqHeaders,
        signal: controller ? controller.signal : undefined,
      });
      if (timeoutId) clearTimeout(timeoutId);
      if (!res || res.status < 200 || res.status >= 400) return false;

      var ct = (res.headers && typeof res.headers.get === 'function' ? (res.headers.get('content-type') || '') : '').toLowerCase();
      if (ct.indexOf('text/html') > -1) return false;

      if (isHlsHint || ct.indexOf('mpegurl') > -1) {
        var text = await res.text();
        if (text.indexOf('#EXTM3U') === -1) return false;
      }
      return true;
    } catch (e) {
      if (timeoutId) clearTimeout(timeoutId);
      return false;
    }
  }

  async function attachAmharicAudioTrack(result, tmdbId, isTvShow, season, episode, title) {
    if (!result || !result.url) return null;

    var isPlayable = await isStreamPlayable(result.url, result.headers, result._sourceType);
    if (!isPlayable) {
      console.warn(TAG + ' ⚠️ Primary stream health check failed — rejecting result');
      return null;
    }
    delete result._sourceType;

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
        : (item.fallbackUrl || item.streamUrl);

      var englishQualities = (result.qualities && result.qualities.length > 0)
        ? result.qualities
        : [{ quality: result.quality || 'Auto', url: result.url }];

      var amharicQualities = [
        { quality: '1080p', url: amharicUrl },
        { quality: 'Auto', url: amharicUrl },
      ];

      var amharicLabel = 'Amharic (\u1260\u1275\u122d\u1309\u121d)';
      var existingAudio = result.audioTracks || [
        { language: 'English', url: result.url, qualities: englishQualities },
      ];

      if (!existingAudio.some(function (a) { return a.language === amharicLabel; })) {
        existingAudio.push({
          language: amharicLabel,
          url: amharicUrl,
          qualities: amharicQualities,
        });
      }
      result.audioTracks = existingAudio;
      console.log(TAG + ' 🇪🇹 Attached Amharic audio track (.mp4 redirect) to result');
    } catch (attachErr) {}
    return result;
  }

  // ─── Language & Quality Scoring Helpers ─────────────────────────────────────
  function isNonDirectHosterUrl(url) {
    if (!url || typeof url !== 'string') return true;
    return /pixeldrain\.(dev|com)\/u\/|hubcloud\.mov|hubdrive\.blog|gdflix\.|filepress\.|gdtot\.|krakenfiles\./i.test(url);
  }

  function scoreSource(src) {
    if (!src || !src.url || src.isEmbed || src.type === 'embed' || isNonDirectHosterUrl(src.url)) return -1000;
    var label = String(src.quality || src.label || '').toLowerCase();
    var score = 0;
    // Language priority: 1) English -> 2) Original Audio -> 3) Other dubs/subs
    if (/\benglish\b|\beng\b/.test(label)) score += 200;
    else if (/original audio|\boriginal\b/.test(label)) score += 100;
    else if (/hindi|tamil|telugu|malayalam|kannada|vietsub|russian|french|spanish|arabic|ptbr|esla/.test(label)) score -= 50;
    if (/2160|4k/.test(label)) score += 40;
    else if (/1080/.test(label)) score += 30;
    else if (/720/.test(label)) score += 20;
    else if (/480/.test(label)) score += 10;
    if (src.type === 'hls' || src.type === 'm3u8' || src.url.indexOf('.m3u8') > -1) score += 5;
    if (/r2\.cloudflarestorage\.com|hakunaymatata\.com|googleusercontent\.com/i.test(src.url)) score += 5;
    return score;
  }

  function extractLanguageGroup(raw) {
    var s = String(raw || '').trim();
    var colonIdx = s.indexOf(':');
    if (colonIdx > 0) return s.slice(0, colonIdx).trim().toLowerCase();
    var bracketMatch = s.match(/^\[([^\]]+)\]/);
    if (bracketMatch) return bracketMatch[1].trim().toLowerCase();
    return '';
  }

  function extractQualityLabel(raw) {
    var s = String(raw || '');
    var m = s.match(/\b(2160p|4K|1080p|720p|480p|360p)\b/i);
    if (m) return m[1].toUpperCase() === '4K' ? '4K' : m[1].toLowerCase();
    if (/auto/i.test(s)) return 'Auto';
    return s || 'Auto';
  }

  async function fetchNxshaServerSources(providerId, params) {
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, 6500) : null;
    try {
      var q = encryptNxshaPayload({
        provider: providerId,
        tmdbId: String(params.tmdbId),
        imdb_id: params.imdbId ? String(params.imdbId) : '',
        type: params.isTv ? 'tv' : 'movie',
        season: String(params.season || 1),
        episode: String(params.episode || 1),
        method: 'watch',
      });
      var res = await fetch(DOMAIN + '/api/sources?q=' + encodeURIComponent(q), {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': DOMAIN + '/',
          'Origin': DOMAIN,
        },
        signal: controller ? controller.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res || !res.ok) return null;
      var json = await res.json();
      var dec = json && json._hash ? decryptNxshaHash(json._hash) : json;
      if (!dec || !Array.isArray(dec.sources) || dec.sources.length === 0) return null;

      var validSources = dec.sources.filter(function (s) {
        return s && s.url && !s.isEmbed && s.type !== 'embed' && !isNonDirectHosterUrl(s.url);
      });
      if (validSources.length === 0) return null;

      validSources.sort(function (a, b) { return scoreSource(b) - scoreSource(a); });
      return {
        provider: providerId,
        sources: validSources,
        tracks: dec.tracks || dec.subtitles || [],
      };
    } catch (e) {
      if (timer) clearTimeout(timer);
      return null;
    }
  }

  async function buildResultFromServer(serverData, tmdbId, isTv, season, episode, title) {
    var sources = serverData.sources;
    var subtitles = [];
    var rawSubs = serverData.tracks || [];
    for (var j = 0; j < rawSubs.length; j++) {
      var sub = rawSubs[j];
      var subUrl = sub.file || sub.url;
      var subLabel = sub.label || sub.name || sub.lang || 'English';
      if (subUrl) subtitles.push({ url: subUrl, lang: subLabel, label: subLabel });
    }

    for (var i = 0; i < Math.min(sources.length, 4); i++) {
      var primary = sources[i];
      var isPrimaryHls = primary.type === 'hls' || primary.type === 'm3u8' || primary.url.indexOf('.m3u8') > -1;
      var primaryLang = extractLanguageGroup(primary.quality || primary.label);

      var needsNxshaRef = /workers\.dev|itsnitrox\.tech|streamflixserver\.site|111477\.xyz/i.test(primary.url);
      var isHakuna = /hakunaymatata\.com/i.test(primary.url);
      var playbackHeaders = Object.assign(
        needsNxshaRef
          ? { 'User-Agent': USER_AGENT, 'Referer': DOMAIN + '/', 'Origin': DOMAIN }
          : (isHakuna ? { 'Referer': '' } : {}),
        primary.headers || {}
      );

      var primaryQLabel = extractQualityLabel(primary.quality || primary.label);
      var qualities = [];
      var seenQ = {};
      if (!isPrimaryHls) {
        seenQ[primaryQLabel] = true;
        qualities.push({ quality: primaryQLabel, url: primary.url });
      }
      for (var qIdx = 0; qIdx < sources.length; qIdx++) {
        var qs = sources[qIdx];
        if (isNonDirectHosterUrl(qs.url)) continue;
        if (primaryLang && extractLanguageGroup(qs.quality || qs.label) !== primaryLang) {
          continue;
        }
        var qLabel = extractQualityLabel(qs.quality || qs.label);
        if (!seenQ[qLabel]) {
          seenQ[qLabel] = true;
          qualities.push({ quality: qLabel, url: qs.url });
        }
      }
      qualities.sort(function (a, b) {
        var na = a.quality === '4K' ? 2160 : (parseInt(a.quality, 10) || 0);
        var nb = b.quality === '4K' ? 2160 : (parseInt(b.quality, 10) || 0);
        return nb - na;
      });
      // For HLS master streams (quality === 'Auto'), keep 'Auto' in qualities;
      // for direct MP4 streams, start on the second-lowest quality (e.g. 480p in [1080p, 480p, 360p]).
      var startUrl = primary.url;
      if (isPrimaryHls && !seenQ['Auto']) {
        qualities.unshift({ quality: 'Auto', url: primary.url });
      } else if (!isPrimaryHls && qualities.length >= 2) {
        var secondLowestIdx = qualities.length - 2;
        var secondLowest = qualities.splice(secondLowestIdx, 1)[0];
        qualities.unshift(secondLowest);
        startUrl = secondLowest.url;
      }

      var candidate = {
        url: startUrl,
        quality: (isPrimaryHls || qualities.length > 1) ? 'Auto' : (qualities[0] ? qualities[0].quality : extractQualityLabel(primary.quality || primary.label)),
        provider: 'VidFast-' + serverData.provider,
        headers: playbackHeaders,
        subtitles: subtitles,
        qualities: qualities,
        _sourceType: primary.type,
      };

      var finalRes = await attachAmharicAudioTrack(candidate, tmdbId, isTv, season, episode, title);
      if (finalRes && finalRes.url) {
        console.log(TAG + ' ✅ Stream extracted from nxsha [' + serverData.provider + '] (' + qualities.length + ' qualities)');
        return finalRes;
      }
    }
    return null;
  }

  async function extract(tmdbId, arg1, arg2, arg3, arg4, arg5, arg6) {
    var isTv, season, episode, imdbId, title;
    if (typeof arg1 === 'boolean') {
      isTv = arg1; season = arg2; episode = arg3;
    } else {
      imdbId = arg1; title = arg2; isTv = arg3; season = arg4; episode = arg5;
    }

    try {
      if (isTv && !SUPPORTS_TV)    { console.log(TAG + ' Skip TV'); return null; }
      if (!isTv && !SUPPORTS_MOVIE) { console.log(TAG + ' Skip Movie'); return null; }

      var id = tmdbId || imdbId;
      if (!id) {
        console.warn(TAG + ' ❌ Missing tmdbId/imdbId');
        return null;
      }

      // Temporary override: defer TMDB 1003596 (movie) to VideasyExtractor (set false to revert)
      var DEFER_1003596_TO_VIDEASY = true;
      if (
        DEFER_1003596_TO_VIDEASY &&
        !isTv &&
        (String(tmdbId) === '1003596' || String(imdbId) === 'tt21357150')
      ) {
        console.log(TAG + ' ⏭️ Deferring TMDB 1003596 to VideasyExtractor');
        return null;
      }

      // Temporary override: defer Tyler Perry's Sistas (TMDB 94686) S6E12 & S6E13 to VixSrcExtractor (set false to revert)
      var DEFER_94686_S6_E12_E13_TO_VIXSRC = true;
      if (
        DEFER_94686_S6_E12_E13_TO_VIXSRC &&
        isTv &&
        (String(tmdbId) === '94686' || String(imdbId) === 'tt10752770') &&
        Number(season || 1) === 6 &&
        (Number(episode) === 12 || Number(episode) === 13)
      ) {
        console.log(TAG + ' ⏭️ Deferring TMDB 94686 S6E' + episode + ' to VixSrcExtractor');
        return null;
      }

      console.log(TAG + ' 🚀 Querying nxsha.space for ' + (isTv ? 'tv/' + id + '/' + (season || 1) + '/' + (episode || 1) : 'movie/' + id));

      var params = { tmdbId: id, imdbId: imdbId, isTv: !!isTv, season: season || 1, episode: episode || 1 };

      // Fetch available server list first
      var activeSet = {};
      try {
        var srvQ = encryptNxshaPayload({
          tmdbId: String(id),
          type: isTv ? 'tv' : 'movie',
          imdb_id: imdbId ? String(imdbId) : '',
          season: String(season || 1),
          episode: String(episode || 1),
          method: 'watch',
        });
        var srvCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var srvTimer = srvCtrl ? setTimeout(function () { try { srvCtrl.abort(); } catch (e) {} }, 6000) : null;
        var srvRes = await fetch(DOMAIN + '/api/servers?q=' + encodeURIComponent(srvQ), {
          headers: { 'User-Agent': USER_AGENT, 'Referer': DOMAIN + '/' },
          signal: srvCtrl ? srvCtrl.signal : undefined,
        });
        if (srvTimer) clearTimeout(srvTimer);
        if (srvRes && srvRes.ok) {
          var srvJson = await srvRes.json();
          var srvDec = srvJson && srvJson._hash ? decryptNxshaHash(srvJson._hash) : null;
          if (srvDec && Array.isArray(srvDec.servers)) {
            for (var si = 0; si < srvDec.servers.length; si++) {
              var s = srvDec.servers[si];
              if (s && !s.isDisable && !s.disabled && s.web_support !== false) {
                activeSet[s.scraper || s.id] = true;
              }
            }
          }
        }
      } catch (e) {}

      var filterActive = function (list) {
        if (Object.keys(activeSet).length === 0) return list;
        return list.filter(function (p) { return activeSet[p]; });
      };

      var batches = [filterActive(PRIMARY_SERVERS), filterActive(SECONDARY_SERVERS)];
      for (var b = 0; b < batches.length; b++) {
        var batch = batches[b];
        if (!batch || batch.length === 0) continue;
        var serverResults = await Promise.all(batch.map(function (p) { return fetchNxshaServerSources(p, params); }));
        for (var rIdx = 0; rIdx < serverResults.length; rIdx++) {
          var sd = serverResults[rIdx];
          if (!sd) continue;
          var built = await buildResultFromServer(sd, id, !!isTv, season, episode, title);
          if (built) return built;
        }
      }

      console.warn(TAG + ' ❌ All nxsha.space servers exhausted');
      return null;
    } catch (e) {
      console.error(TAG + ' ❌ Fatal error: ' + (e.message || e));
      return null;
    }
  }

  // ─── Module Export ────────────────────────────────────────────────────────────
  var extractor = { extract: extract };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = extractor;
  }
  var gObj = typeof globalThis !== 'undefined' ? globalThis
    : typeof window !== 'undefined' ? window
    : typeof global !== 'undefined' ? global : this;
  if (gObj) {
    gObj.VidFastExtractor = extractor;
  }
})();
