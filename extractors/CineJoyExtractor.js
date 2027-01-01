/**
 * Vidly / CineJoy Extractor
 * Powered by https://vidly.pro
 *
 * Supports movies, TV series, multi-audio separate streams (mapped to audioTracks),
 * native HLS resolution variants (mapped to qualities), and multi-language subtitles.
 * Remote hot-update CommonJS module for Android TV and React Native Mobile.
 */
(function () {
  'use strict';

  var TAG = '[CineJoyExtractor]';
  // Active source domain — comment out the less performant one to switch:
  var DOMAIN = 'https://bingr.st';
  var WATCH_PREFIX = '/watch';
  // var DOMAIN = 'https://vidly.pro';
  // var WATCH_PREFIX = '';
  var CIPHER_KEY = 'vY7#qL2!mZ9@wK4$';
  var USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  // Base64 decoder compatible with Hermes, V8, Node, and browser
  function decodeBase64(b64) {
    if (typeof atob === 'function') {
      return atob(b64);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(b64, 'base64').toString('binary');
    }
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    var str = String(b64).replace(/[=]+$/, '');
    var output = '';
    for (
      var bc = 0, bs = 0, buffer, idx = 0;
      (buffer = str.charAt(idx++));
      ~buffer && ((bs = bc % 4 ? bs * 64 + buffer : buffer), bc++ % 4)
        ? (output += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6))))
        : 0
    ) {
      buffer = chars.indexOf(buffer);
    }
    return output;
  }

  // UTF-8 decoder compatible with Hermes, V8, Node, and browser
  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder().decode(bytes);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('utf8');
    }
    var out = '';
    var i = 0;
    while (i < bytes.length) {
      var c = bytes[i++];
      if (c >> 7 === 0) {
        out += String.fromCharCode(c);
      } else if (c >> 5 === 0x06) {
        out += String.fromCharCode(((c & 0x1f) << 6) | (bytes[i++] & 0x3f));
      } else if (c >> 4 === 0x0e) {
        out += String.fromCharCode(
          ((c & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)
        );
      }
    }
    return out;
  }

  /**
   * Decrypts Vidly's v1. sealed payload
   */
  function decryptPayload(sealed) {
    if (!sealed || typeof sealed !== 'string' || sealed.indexOf('v1.') !== 0) {
      return null;
    }
    try {
      var b64 = sealed.slice(3).replace(/-/g, '+').replace(/_/g, '/');
      var binaryStr = decodeBase64(b64);
      var rawBytes = new Uint8Array(binaryStr.length);
      for (var i = 0; i < binaryStr.length; i++) {
        rawBytes[i] = binaryStr.charCodeAt(i);
      }

      var nonce = rawBytes.subarray(0, 12);
      var payload = rawBytes.slice(12);

      // Key schedule
      var state = [];
      for (var s = 0; s < 4; s++) {
        var n = (0x811c9dc5 ^ (0x9e3779b9 * s)) >>> 0;
        for (var k = 0; k < CIPHER_KEY.length; k++) {
          n = Math.imul(n ^ CIPHER_KEY.charCodeAt(k), 0x1000193) >>> 0;
        }
        for (var p = 0; p < nonce.length; p++) {
          n = Math.imul(n ^ nonce[p], 0x1000193) >>> 0;
        }
        state.push(n);
      }

      var s0 = state[0],
        s1 = state[1],
        s2 = state[2],
        s3 = state[3];
      var keystreamWord = 0;

      for (var t = 0; t < payload.length; t++) {
        if ((3 & t) === 0) {
          s2 >>>= 0;
          s3 >>>= 0;
          var eSum = ((s0 >>>= 0) + (s1 >>>= 0)) | 0;
          s0 = s1 ^ (s1 >>> 9);
          s1 = (s2 + (s2 << 3)) | 0;
          s3 = (s3 + 1) | 0;
          s2 = ((s2 << 21) | (s2 >>> 11)) + (eSum = (eSum + s3) | 0) | 0;
          keystreamWord = eSum >>> 0;
        }
        payload[t] ^= (keystreamWord >>> ((3 & t) * 8)) & 255;
      }

      var jsonStr = decodeUtf8(payload);
      return JSON.parse(jsonStr);
    } catch (err) {
      return null;
    }
  }

  /**
   * Main extract function supporting dual calling conventions:
   *   Mobile: (tmdbId, isTv, season, episode)
   *   TV:     (tmdbId, imdbId, title, isTv, season, episode, year)
   */
  
  // Catalog of Amharic dubbed movies and TV series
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
    } catch (fetchErr) {
      // Fall back quietly
    }
    return AMHARIC_CATALOG;
  }

  
  async function isStreamPlayable(url, headers) {
    if (!url) return false;
    try {
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timeoutId = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, 5500) : null;
      var isHls = /\.m3u8(\?|$)/i.test(url);
      var reqHeaders = isHls
        ? Object.assign({}, headers || {})
        : Object.assign({}, headers || {}, { 'Range': 'bytes=0-10' });
      var res = await fetch(url, {
        method: 'GET',
        headers: reqHeaders,
        signal: controller ? controller.signal : undefined
      });
      if (timeoutId) clearTimeout(timeoutId);
      return res.status >= 200 && res.status < 400;
    } catch (e) {
      return false;
    }
  }
async function attachAmharicAudioTrack(result, tmdbId, isTvShow, season, episode, title) {
    if (!result || !result.url) return null;

    // Validate that the primary stream is actually playable before returning success or attaching any dub!
    var isPlayable = await isStreamPlayable(result.url, result.headers);
    if (!isPlayable) {
      console.warn(TAG + ' ⚠️ Primary stream health check failed (unplayable/403/dead) — rejecting result');
      return null;
    }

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
        {
          language: 'English',
          url: result.url,
          qualities: englishQualities,
        },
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
  var KNOWN_TURKISH_SERIES = {
    '242551': true,
    '306215': true,
    '322280': true
  };
  var turkishSeriesCache = {};
  var TMDB_KEY = 'a2dc7e427ce7dc4a54a518f239a51909';

  async function isTurkishTvSeries(tmdbId) {
    if (!tmdbId) return false;
    var idStr = String(tmdbId);
    if (KNOWN_TURKISH_SERIES[idStr]) return true;
    if (turkishSeriesCache[idStr] !== undefined) return turkishSeriesCache[idStr];

    try {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, 3000) : null;
      var endpoint = (idStr.indexOf('tt') === 0)
        ? 'find/' + encodeURIComponent(idStr) + '?external_source=imdb_id&api_key=' + TMDB_KEY
        : 'tv/' + encodeURIComponent(idStr) + '?api_key=' + TMDB_KEY;
      var res = await fetch('https://api.themoviedb.org/3/' + endpoint, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller ? controller.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (res && res.ok) {
        var data = await res.json();
        var item = data.tv_results && data.tv_results[0] ? data.tv_results[0] : data;
        var isTurkish = (item.original_language === 'tr') ||
          (Array.isArray(item.origin_country) && item.origin_country.indexOf('TR') !== -1);
        turkishSeriesCache[idStr] = isTurkish;
        return isTurkish;
      }
    } catch (_) {}
    return false;
  }

  async function extract(tmdbId, arg1, arg2, arg3, arg4, arg5, arg6) {
    var imdbId, title, isTv, season, episode, year;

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
      year = arg6;
    }

    var isTvShow = isTv === true || String(isTv) === 'true' || String(isTv) === 'tv';
    var id = tmdbId || imdbId;
    if (!id) {
      console.warn(TAG + ' ❌ Missing tmdbId and imdbId');
      return null;
    }

    // Temporary override: defer TMDB 1003596 (movie) to VideasyExtractor (set false to revert)
    var DEFER_1003596_TO_VIDEASY = true;
    if (
      DEFER_1003596_TO_VIDEASY &&
      !isTvShow &&
      (String(tmdbId) === '1003596' || String(imdbId) === 'tt21357150')
    ) {
      console.log(TAG + ' ⏭️ Deferring TMDB 1003596 to VideasyExtractor');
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

    if (isTvShow && (await isTurkishTvSeries(tmdbId || id))) {
      console.log(TAG + ' 🇹🇷 Skipping Turkish TV series (' + (tmdbId || id) + ') — VidSrcCC is the dedicated Turkish provider');
      return null;
    }

    var pageUrl = isTvShow
      ? DOMAIN + WATCH_PREFIX + '/tv/' + id + '/' + (season || 1) + '/' + (episode || 1)
      : DOMAIN + WATCH_PREFIX + '/movie/' + id;

    console.log(TAG + ' 🚀 Fetching embed page: ' + pageUrl);

    try {
      var pageRes = await fetch(pageUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          Referer: DOMAIN + '/',
          Origin: DOMAIN,
        },
      });

      if (!pageRes.ok) {
        console.warn(TAG + ' ❌ HTTP ' + pageRes.status + ' for ' + pageUrl);
        return null;
      }

      var html = await pageRes.text();

      // Extract session token from HTML script props
      var tokenMatch = html.match(/\\*"token\\*":\s*\\*"([^\\"]+)/);
      var token = tokenMatch ? tokenMatch[1] : null;

      // Find all encrypted v1. payloads in page HTML
      var v1Matches = html.match(/v1\.[a-zA-Z0-9_-]{50,}/g) || [];
      var initialStreams = [];
      var servers = [];

      for (var vi = 0; vi < v1Matches.length; vi++) {
        var data = decryptPayload(v1Matches[vi]);
        if (data) {
          if (Array.isArray(data.streams) && data.streams.length > 0) {
            initialStreams = initialStreams.concat(data.streams);
          }
          if (Array.isArray(data.servers) && servers.length === 0) {
            servers = data.servers;
          }
        }
      }

      // Preferred server query order — edit here to change priority (GitHub hot-update)
      // Server IDs: prism=Prism(MULTI), singularity=Edge(HD), flux=Flux(HD),
      //             pulse=Pulse(HD), volt=Volt(HD), nimbus=Nimbus(HD), citadel=Citadel(MULTI)
      // Server priority rank: Prism (0), Edge (1), Orbit (2), Zephyr (3), Comet (4), Flux (5), Pulse (6), Volt (7), Nimbus (8), Ember (9), Citadel (10)
      function getServerRank(s) {
        if (!s) return 999;
        var label = ((s && s.label) || '').toLowerCase();
        var id = ((s && s.id) || String(s)).toLowerCase();
        if (label === 'prism' || id === 'prism') return 0;
        if (label === 'edge' || id === 'singularity' || id === 'evion' || id === 'edge') return 1;
        if (label === 'orbit' || id === 'orbit') return 2;
        if (label === 'zephyr' || id === 'zephyr') return 3;
        if (label === 'comet' || id === 'comet') return 4;
        if (label === 'flux' || id === 'flux') return 5;
        if (label === 'pulse' || id === 'pulse') return 6;
        if (label === 'volt' || id === 'volt') return 7;
        if (label === 'nimbus' || id === 'nimbus') return 8;
        if (label === 'ember' || id === 'ember') return 9;
        if (label === 'citadel' || id === 'citadel') return 10;
        return 999;
      }

      var orderedServers = servers.slice().sort(function (a, b) {
        return getServerRank(a) - getServerRank(b);
      });
      console.log(TAG + ' \u{1F522} Server order: ' + orderedServers.map(function (s) { return (s && s.label) || s; }).join(' -> '));

      var streams = [];

      function getProbeHeaders(url) {
        if (/hakunaymatata\.com/i.test(url || '')) {
          // Mobile WebViewPlayer always injects a browser User-Agent; probe with it so 428s are caught
          return { 'User-Agent': USER_AGENT };
        }
        return { 'User-Agent': USER_AGENT, Referer: DOMAIN + '/', Origin: DOMAIN };
      }

      if (token && orderedServers.length > 0) {
        for (var svi = 0; svi < orderedServers.length; svi++) {
          var sItem = orderedServers[svi];
          var sId = (sItem && sItem.id) || sItem;
          var sLabel = (sItem && sItem.label) || sId;

          // If this is Edge and initial page load already provided Edge HLS stream, verify it before breaking;
          // if it fails or is empty, fall through to query /api/sources?provider=sId instead of skipping Edge.
          var isEdge = (sLabel.toLowerCase() === 'edge' || sId === 'singularity' || sId === 'evion' || sId === 'edge');
          if (isEdge && initialStreams.length > 0) {
            var initUrl = initialStreams[0] && initialStreams[0].url;
            if (initUrl && !/\.mp4(\?|$)/i.test(initUrl) && (await isStreamPlayable(initUrl, getProbeHeaders(initUrl)))) {
              console.log(TAG + ' \u2705 [' + sLabel + '] Using ready initial stream (' + initialStreams.length + ' streams)');
              streams = initialStreams;
              break;
            }
            console.warn(TAG + ' ⚠️ [' + sLabel + '] initial stream unavailable — querying /api/sources for ' + sId);
          }

          try {
            var qParams = 'kind=' + (isTvShow ? 'tv' : 'movie') +
              '&provider=' + encodeURIComponent(sId) +
              '&t=' + encodeURIComponent(token) +
              '&tmdb=' + encodeURIComponent(id);
            if (isTvShow) {
              qParams += '&s=' + encodeURIComponent(season || 1) +
                '&e=' + encodeURIComponent(episode || 1) +
                '&season=' + encodeURIComponent(season || 1) +
                '&episode=' + encodeURIComponent(episode || 1);
            }
            var sRes = await fetch(DOMAIN + '/api/sources?' + qParams, {
              headers: {
                'User-Agent': USER_AGENT,
                Referer: pageUrl,
                Origin: DOMAIN,
              },
            });
            if (sRes.ok) {
              var sText = await sRes.text();
              var sData = decryptPayload(sText);
              if (sData && Array.isArray(sData.streams) && sData.streams.length > 0) {
                // Probe up to 4 candidate streams in parallel so a single dead quality/language doesn't reject the whole server
                var probeSlice = sData.streams.slice(0, 4);
                var probeFlags = await Promise.all(probeSlice.map(function (st) {
                  return st && st.url ? isStreamPlayable(st.url, getProbeHeaders(st.url)) : Promise.resolve(false);
                }));
                if (probeFlags.indexOf(true) !== -1) {
                  console.log(TAG + ' \u2705 [' + sLabel + '] Got ' + sData.streams.length + ' streams');
                  streams = streams.concat(sData.streams);
                  break;
                }
                console.warn(TAG + ' ⚠️ [' + sLabel + '] stream failed health check — trying next server');
              }
            }
          } catch (svErr) {
            // Ignore single server query error
          }
        }
      }

      if (streams.length === 0) {
        console.log(TAG + ' \u26A0\uFE0F All server queries empty, falling back to initial page streams');
        streams = initialStreams;
      }

      // Fallback: If no streams decrypted from v1., extract raw .m3u8 URLs from HTML
      if (streams.length === 0) {
        var m3u8Links = html.match(/https?:\/\/[^\s"'`\\]+\.m3u8[^\s"'`\\]*/g) || [];
        for (var mi = 0; mi < m3u8Links.length; mi++) {
          var cleanUrl = m3u8Links[mi].replace(/&amp;/g, '&').replace(/\\u0026/g, '&');
          streams.push({
            url: cleanUrl,
            quality: 'Auto',
            type: 'hls',
          });
        }
      }

      if (streams.length === 0) {
        console.warn(TAG + ' ❌ No streams found on ' + DOMAIN);
        return null;
      }

      // Group all streams by audio language:
      // Map: language -> [{ quality: '1080p', url: '...' }]
      var langMap = {};
      var langOrder = [];
      var seenStreamUrls = {};

      for (var stIdx = 0; stIdx < streams.length; stIdx++) {
        var sObj = streams[stIdx];
        if (!sObj || !sObj.url) continue;
        var sUrl = sObj.url.replace(/&amp;/g, '&').replace(/\\u0026/g, '&');
        if (seenStreamUrls[sUrl]) continue;
        seenStreamUrls[sUrl] = true;

        var rawLang = (sObj.language || '').trim();
        if (!rawLang || rawLang.toLowerCase() === 'undefined') {
          if (sObj.label && sObj.label.indexOf('·') !== -1) {
            rawLang = sObj.label.split('·')[0].trim();
          } else {
            rawLang = 'English';
          }
        }
        // Normalize language label
        var langName = rawLang.charAt(0).toUpperCase() + rawLang.slice(1);
        if (langName.toLowerCase() === 'original') {
          langName = 'English';
        }

        // Special case: Lupin (TMDB 96677) Season 3+ has English audio mistakenly labeled as 'French' on Vidly
        var isLupinS3Plus = (
          String(id) === '96677' ||
          String(tmdbId) === '96677' ||
          (typeof imdbId === 'string' && imdbId === 'tt2531336') ||
          (typeof id === 'string' && id === 'tt2531336') ||
          (title && /lupin/i.test(title))
        ) && isTvShow && Number(season) >= 3;
        if (isLupinS3Plus && (langName.toLowerCase() === 'french' || langName.toLowerCase() === 'français' || langName.toLowerCase() === 'francais')) {
          console.log(TAG + ' 🔄 Lupin S' + season + ': mapping French track to English');
          langName = 'English';
        }

        if (!langMap[langName]) {
          langMap[langName] = [];
          langOrder.push(langName);
        }

        var qLabel = sObj.quality || 'Auto';
        if (/^4k$/i.test(String(qLabel).trim())) qLabel = '2160p';
        langMap[langName].push({
          quality: qLabel,
          url: sUrl,
          isMp4: /\.mp4(\?|$)/i.test(sUrl) || sObj.type === 'mp4',
        });
      }

      function sortMp4QualitiesDesc(arr) {
        var seen = {};
        var out = [];
        for (var i = 0; i < arr.length; i++) {
          var q = arr[i].quality || 'HD';
          if (!seen[q]) {
            seen[q] = true;
            out.push({ quality: q, url: arr[i].url });
          }
        }
        out.sort(function (a, b) {
          var na = parseInt(String(a.quality).replace(/\D/g, ''), 10) || 0;
          var nb = parseInt(String(b.quality).replace(/\D/g, ''), 10) || 0;
          return nb - na;
        });
        return out;
      }

      // Sort audio languages: English is FIRST. If English is not listed, Turkish, Spanish, French, etc. are prioritized over Russian.
      function getLangRank(l) {
        var s = (l || '').toLowerCase().trim();
        if (s.indexOf('english') === 0 || s === 'en') return 0;
        if (s.indexOf('turkish') === 0 || s.indexOf('türk') === 0 || s === 'tr') return 1;
        if (s.indexOf('spanish') === 0 || s.indexOf('espan') === 0 || s.indexOf('españ') === 0 || s === 'es') return 2;
        if (s.indexOf('french') === 0 || s.indexOf('fran') === 0 || s === 'fr') return 3;
        if (s.indexOf('korean') === 0 || s === 'ko') return 4;
        if (s.indexOf('japanese') === 0 || s === 'ja') return 5;
        if (s.indexOf('hindi') === 0 || s === 'hi') return 6;
        if (s.indexOf('german') === 0 || s === 'de') return 7;
        if (s.indexOf('italian') === 0 || s === 'it') return 8;
        if (s.indexOf('portuguese') === 0 || s === 'pt') return 9;
        if (s.indexOf('russian') === 0 || s === 'ru') return 20;
        return 10;
      }

      langOrder.sort(function (a, b) {
        var ra = getLangRank(a);
        var rb = getLangRank(b);
        if (ra !== rb) return ra - rb;
        return a.localeCompare(b);
      });

      // Build AudioTrackVariant array for Mobile and TV app
      var audioTracks = [];
      for (var lo = 0; lo < langOrder.length; lo++) {
        var lKey = langOrder[lo];
        var qArr = langMap[lKey];
        if (qArr && qArr.length > 0) {
          var trackIsMp4 = qArr.every(function (item) { return item.isMp4; });
          if (trackIsMp4) {
            var sortedMp4 = sortMp4QualitiesDesc(qArr);
            var defIdx = sortedMp4.length >= 2 ? sortedMp4.length - 2 : 0;
            langMap[lKey] = sortedMp4;
            audioTracks.push({
              language: lKey,
              url: sortedMp4[defIdx].url,
              quality: sortedMp4[defIdx].quality,
              qualities: sortedMp4,
              _isMp4: true,
            });
          } else {
            audioTracks.push({
              language: lKey,
              url: qArr[0].url,
              qualities: qArr,
              _isMp4: false,
            });
          }
        }
      }

      var BACKEND_URL = 'https://backendmasterstream.onrender.com';

      // Helper to extract audio URI for a specific language from an m3u8 playlist text
      function extractAudioUri(m3u8Text, masterUrl, targetLang, allowFallback) {
        if (!m3u8Text) return null;
        var lines = m3u8Text.split('\n');
        var audioLines = [];
        for (var i = 0; i < lines.length; i++) {
          if (lines[i].trim().indexOf('#EXT-X-MEDIA:TYPE=AUDIO') === 0) {
            audioLines.push(lines[i].trim());
          }
        }
        if (audioLines.length === 0) return null;

        var tLow = (targetLang || '').toLowerCase().trim();
        var bestLine = null;

        // 1. Try to find matching line by NAME or LANGUAGE
        for (var j = 0; j < audioLines.length; j++) {
          var al = audioLines[j];
          var nameMatch = al.match(/NAME=["']?([^"',]+)["']?/i);
          var langMatch = al.match(/LANGUAGE=["']?([^"',]+)["']?/i);
          var n = (nameMatch ? nameMatch[1] : '').toLowerCase();
          var l = (langMatch ? langMatch[1] : '').toLowerCase();

          if (tLow === 'english' || tLow === 'en') {
            if (n.indexOf('eng') !== -1 || l === 'eng' || l === 'en' || n.indexOf('original') !== -1) {
              bestLine = al;
              break;
            }
          } else if (tLow === 'french' || tLow === 'fr') {
            if (
              n.indexOf('fren') !== -1 ||
              n.indexOf('fran') !== -1 ||
              l === 'fra' ||
              l === 'fre' ||
              l === 'fr'
            ) {
              bestLine = al;
              break;
            }
          } else if (tLow === 'hindi' || tLow === 'hi') {
            if (n.indexOf('hin') !== -1 || l === 'hin' || l === 'hi') {
              bestLine = al;
              break;
            }
          } else if (tLow === 'tamil' || tLow === 'ta') {
            if (n.indexOf('tam') !== -1 || l === 'tam' || l === 'ta') {
              bestLine = al;
              break;
            }
          } else if (tLow === 'telugu' || tLow === 'te') {
            if (n.indexOf('tel') !== -1 || l === 'tel' || l === 'te') {
              bestLine = al;
              break;
            }
          } else if (tLow === 'esla' || tLow === 'spanish' || tLow === 'es') {
            if (n.indexOf('span') !== -1 || n.indexOf('esla') !== -1 || l === 'spa' || l === 'es') {
              bestLine = al;
              break;
            }
          } else if (tLow === 'ptbr' || tLow === 'portuguese' || tLow === 'pt') {
            if (n.indexOf('port') !== -1 || n.indexOf('ptbr') !== -1 || l === 'por' || l === 'pt') {
              bestLine = al;
              break;
            }
          } else {
            if (n.indexOf(tLow) !== -1 || l.indexOf(tLow) !== -1) {
              bestLine = al;
              break;
            }
          }
        }

        // 2. Fallback to DEFAULT=YES if looking for English
        if (!bestLine && (tLow === 'english' || tLow === 'en')) {
          for (var k = 0; k < audioLines.length; k++) {
            if (/DEFAULT=YES/i.test(audioLines[k])) {
              bestLine = audioLines[k];
              break;
            }
          }
        }

        // 3. Fallback to first line ONLY if allowFallback is true (e.g. single audio stream)
        if (!bestLine && allowFallback) {
          bestLine = audioLines[0];
        }

        if (!bestLine) return null;

        var uriMatch = bestLine.match(/URI=["']([^"']+)["']/i);
        if (!uriMatch) return null;
        var uri = uriMatch[1];
        if (uri.indexOf('http') !== 0) {
          try {
            uri = new URL(uri, masterUrl).href;
          } catch (e) {
            var lastSlash = masterUrl.lastIndexOf('/');
            uri = masterUrl.substring(0, lastSlash + 1) + uri;
          }
        }
        return uri;
      }

      // Choose primary audio track (English is guaranteed at index 0)
      var primaryTrack = audioTracks[0];
      var primaryUrl = primaryTrack.url;
      var primaryIsMp4 = !!primaryTrack._isMp4;

      // Fetch primary master playlist text (only for HLS / non-MP4 streams)
      var primaryManifestText = '';
      if (!primaryIsMp4) {
        try {
          var pmRes = await fetch(primaryUrl, {
            headers: {
              'User-Agent': USER_AGENT,
              Referer: DOMAIN + '/',
              Origin: DOMAIN,
            },
          });
          if (pmRes.ok) {
            primaryManifestText = await pmRes.text();
          }
        } catch (pmErr) {}
      }

      // Discover video variants from primaryManifestText
      var parsedVariants = [];
      if (primaryManifestText) {
        var pLines = primaryManifestText.split('\n');
        var seenVar = {};
        for (var pi = 0; pi < pLines.length; pi++) {
          var pLine = pLines[pi].trim();
          if (pLine.indexOf('#EXT-X-STREAM-INF:') === 0) {
            var resM = pLine.match(/RESOLUTION=(\d+x\d+)/i);
            var bwM = pLine.match(/BANDWIDTH=(\d+)/i);
            var nextL = pLines[pi + 1] ? pLines[pi + 1].trim() : '';
            if (nextL && nextL.indexOf('#') !== 0) {
              var absVUrl = nextL;
              try {
                absVUrl = new URL(nextL, primaryUrl).href;
              } catch (e) {
                if (nextL.indexOf('http') !== 0) {
                  var lastSlash = primaryUrl.lastIndexOf('/');
                  absVUrl = primaryUrl.substring(0, lastSlash + 1) + nextL;
                }
              }
              var qLab = '1080p';
              if (resM) {
                var rParts = resM[1].split('x');
                qLab = (rParts[1] || rParts[0]) + 'p';
              } else if (bwM) {
                var bwVal = parseInt(bwM[1], 10);
                if (bwVal > 3000000) qLab = '1080p';
                else if (bwVal > 1500000) qLab = '720p';
                else if (bwVal > 600000) qLab = '480p';
                else qLab = '360p';
              }
              if (!seenVar[qLab]) {
                seenVar[qLab] = true;
                parsedVariants.push({ quality: qLab, url: absVUrl, line: pLine });
              }
            }
          }
        }
        parsedVariants.sort(function (a, b) {
          var aNum = parseInt(a.quality.replace(/\D/g, ''), 10) || 0;
          var bNum = parseInt(b.quality.replace(/\D/g, ''), 10) || 0;
          return bNum - aNum;
        });
      }

      // If we have multiple audio tracks and demuxed audio, fetch audio URIs for all languages
      // and construct a unified master playlist containing ALL audio dubs (like Money Heist)
      var synthesizedPlaylist = null;
      var primaryAudioUri = extractAudioUri(primaryManifestText, primaryUrl, primaryTrack.language, true);

      if (primaryManifestText && primaryAudioUri && audioTracks.length > 1) {
        try {
          var audioUriMap = {};
          audioUriMap[primaryTrack.language] = primaryAudioUri;

          // Check if primary master playlist already has other languages embedded (strict, no fallback)
          for (var pli = 0; pli < audioTracks.length; pli++) {
            var plName = audioTracks[pli].language;
            if (!audioUriMap[plName]) {
              var pFound = extractAudioUri(primaryManifestText, primaryUrl, plName, false);
              if (pFound && pFound !== primaryAudioUri) {
                audioUriMap[plName] = pFound;
              }
            }
          }

          var fetchPromises = [];
          for (var ati = 1; ati < audioTracks.length; ati++) {
            (function (track) {
              if (audioUriMap[track.language]) return;
              var p = (async function () {
                try {
                  var atRes = await fetch(track.url, {
                    headers: {
                      'User-Agent': USER_AGENT,
                      Referer: DOMAIN + '/',
                      Origin: DOMAIN,
                    },
                  });
                  if (atRes.ok) {
                    var atTxt = await atRes.text();
                    var aUri = extractAudioUri(atTxt, track.url, track.language, true);
                    if (aUri) {
                      audioUriMap[track.language] = aUri;
                    }
                  }
                } catch (e) {}
              })();
              fetchPromises.push(p);
            })(audioTracks[ati]);
          }

          await Promise.all(fetchPromises);

          var langCodes = {
            english: 'en',
            hindi: 'hi',
            arabic: 'ar',
            spanish: 'es',
            esla: 'es',
            french: 'fr',
            francais: 'fr',
            'français': 'fr',
            kannada: 'kn',
            malayalam: 'ml',
            portuguese: 'pt',
            ptbr: 'pt',
            tamil: 'ta',
            telugu: 'te',
            german: 'de',
            italian: 'it',
            russian: 'ru',
            japanese: 'ja',
            korean: 'ko',
            chinese: 'zh',
          };

          var masterLines = [];
          masterLines.push('#EXTM3U');
          masterLines.push('#EXT-X-VERSION:7');

          // Audio track declarations: English first (DEFAULT=YES), other languages DEFAULT=NO
          for (var li = 0; li < audioTracks.length; li++) {
            var lName = audioTracks[li].language;
            var aUrl = audioUriMap[lName];
            if (!aUrl) continue;
            var lCode = langCodes[lName.toLowerCase()] || lName.substring(0, 2).toLowerCase();
            var isDef = li === 0 ? 'YES' : 'NO';
            var isAuto = li === 0 ? 'YES' : 'NO';
            masterLines.push(
              '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="' +
                lCode +
                '",NAME="' +
                lName +
                '",DEFAULT=' +
                isDef +
                ',AUTOSELECT=' +
                isAuto +
                ',URI="' +
                aUrl +
                '"'
            );
          }

          // Video variant declarations
          for (var pvi = 0; pvi < parsedVariants.length; pvi++) {
            var vLine = parsedVariants[pvi].line;
            if (vLine.indexOf('AUDIO=') !== -1) {
              vLine = vLine.replace(/AUDIO=["']?[^"',]+["']?/i, 'AUDIO="audio"');
            } else {
              vLine = vLine + ',AUDIO="audio"';
            }
            masterLines.push(vLine);
            masterLines.push(parsedVariants[pvi].url);
          }

          synthesizedPlaylist = masterLines.join('\n');
        } catch (synthErr) {
          console.warn(TAG + ' ⚠️ Failed to synthesize multi-audio playlist: ' + synthErr.message);
        }
      }

      var finalQualities = [];
      var storedId = null;

      if (primaryIsMp4) {
        finalQualities = primaryTrack.qualities || [];
      } else if (synthesizedPlaylist) {
        try {
          var storeRes = await fetch(BACKEND_URL + '/api/cinejoy/playlist/store', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playlist: synthesizedPlaylist }),
          });
          if (storeRes.ok) {
            var storeData = await storeRes.json();
            if (storeData && storeData.id) {
              storedId = storeData.id;
            }
          }
        } catch (stErr) {
          console.warn(TAG + ' ⚠️ Backend store failed: ' + stErr.message);
        }
      }

      if (primaryIsMp4) {
        // Already populated with sorted MP4 qualities (no fake Auto), default URL is second-smallest
      } else if (storedId) {
        var baseMasterUrl =
          BACKEND_URL + '/api/cinejoy/playlist?id=' + encodeURIComponent(storedId) + '&ext=.m3u8';
        primaryUrl = baseMasterUrl;
        finalQualities.push({ quality: 'Auto', url: baseMasterUrl });
        for (var qi = 0; qi < parsedVariants.length; qi++) {
          finalQualities.push({
            quality: parsedVariants[qi].quality,
            url: baseMasterUrl + '&res=' + encodeURIComponent(parsedVariants[qi].quality),
          });
        }
      } else {
        finalQualities.push({ quality: 'Auto', url: primaryUrl });

        // Synthesize single-variant master playlists locally (preserving #EXT-X-MEDIA audio/subtitles
        // with absolute URIs) instead of ?master=...&res=..., which fails with 502 when CDNs block Render's IP.
        var mediaLines = [];
        var hasAudioMedia = false;
        if (primaryManifestText) {
          var mLines = primaryManifestText.split('\n');
          for (var mi = 0; mi < mLines.length; mi++) {
            var ml = mLines[mi].trim();
            if (ml.indexOf('#EXT-X-MEDIA:') === 0) {
              if (ml.indexOf('TYPE=AUDIO') > -1) hasAudioMedia = true;
              ml = ml.replace(/URI="([^"]+)"/i, function (_, relUri) {
                try {
                  return 'URI="' + new URL(relUri, primaryUrl).href + '"';
                } catch (e) {
                  return 'URI="' + relUri + '"';
                }
              });
              mediaLines.push(ml);
            }
          }
        }

        if (hasAudioMedia && parsedVariants.length > 0) {
          var storedVariants = await Promise.all(parsedVariants.map(async function (pv) {
            try {
              var singlePl = ['#EXTM3U', '#EXT-X-VERSION:3']
                .concat(mediaLines)
                .concat([pv.line, pv.url])
                .join('\n');
              var sRes = await fetch(BACKEND_URL + '/api/cinejoy/playlist/store', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ playlist: singlePl }),
              });
              if (sRes && sRes.ok) {
                var sData = await sRes.json();
                if (sData && sData.id) {
                  return {
                    quality: pv.quality,
                    url: BACKEND_URL + '/api/cinejoy/playlist?id=' + encodeURIComponent(sData.id) + '&ext=.m3u8',
                  };
                }
              }
            } catch (e) {}
            return null;
          }));
          for (var svi = 0; svi < storedVariants.length; svi++) {
            if (storedVariants[svi]) finalQualities.push(storedVariants[svi]);
          }
        } else {
          for (var qi = 0; qi < parsedVariants.length; qi++) {
            finalQualities.push({
              quality: parsedVariants[qi].quality,
              url: parsedVariants[qi].url,
            });
          }
        }
      }

      // Assign language-specific master playlist qualities to each audio track
      for (var atIdx = 0; atIdx < audioTracks.length; atIdx++) {
        var trackLang = audioTracks[atIdx].language;
        var originalQualities = langMap[trackLang] || [];
        var hasSeparateStream = originalQualities.length > 0 && originalQualities[0].url && originalQualities[0].url !== primaryTrack.url;
        delete audioTracks[atIdx]._isMp4;

        if (primaryIsMp4) {
          // Keep each language's own sorted MP4 qualities & second-smallest default URL
          continue;
        } else if (hasSeparateStream) {
          // If this language has its own independent stream (e.g. Turkish or Russian with distinct video/burned-in subtitles),
          // preserve its own distinct master URL and qualities so the on-screen video is NOT overwritten!
          audioTracks[atIdx].url = originalQualities[0].url;
          audioTracks[atIdx].qualities = originalQualities;
        } else if (storedId) {
          var tBaseUrl = baseMasterUrl + '&lang=' + encodeURIComponent(trackLang);
          audioTracks[atIdx].url = tBaseUrl;
          var trackQualities = [{ quality: 'Auto', url: tBaseUrl }];
          for (var qi = 0; qi < parsedVariants.length; qi++) {
            trackQualities.push({
              quality: parsedVariants[qi].quality,
              url: tBaseUrl + '&res=' + encodeURIComponent(parsedVariants[qi].quality),
            });
          }
          audioTracks[atIdx].qualities = trackQualities;
        } else {
          audioTracks[atIdx].qualities = finalQualities;
        }
      }
      primaryTrack.url = primaryUrl;

      // 1. Parse subtitles embedded in the primary M3U8 master playlist (#EXT-X-MEDIA:TYPE=SUBTITLES)
      // These are muxed/synced specifically to the chosen server's video stream.
      var subtitles = [];
      var seenSubUrls = {};

      if (primaryManifestText) {
        var subMediaLines = primaryManifestText.split('\n');
        var m3u8SubSpecs = [];
        for (var smi = 0; smi < subMediaLines.length; smi++) {
          var sml = subMediaLines[smi].trim();
          if (sml.indexOf('#EXT-X-MEDIA:') === 0 && sml.indexOf('TYPE=SUBTITLES') > -1) {
            var sUriM = sml.match(/URI="([^"]+)"/i);
            if (!sUriM) continue;
            var sNameM = sml.match(/NAME="([^"]+)"/i);
            var sLangM = sml.match(/LANGUAGE="([^"]+)"/i);
            var absSubUri = sUriM[1];
            try { absSubUri = new URL(sUriM[1], primaryUrl).href; } catch (e) {}
            m3u8SubSpecs.push({
              url: absSubUri,
              label: (sNameM && sNameM[1]) || (sLangM && sLangM[1]) || 'English',
              lang: (sLangM && sLangM[1]) || (sNameM && sNameM[1]) || 'en',
            });
          }
        }
        if (m3u8SubSpecs.length > 0) {
          var resolvedM3u8Subs = await Promise.all(m3u8SubSpecs.map(async function (spec) {
            var finalSubUrl = spec.url;
            if (/\.m3u8(\?|$)/i.test(spec.url)) {
              try {
                var sr = await fetch(spec.url, { headers: { 'User-Agent': USER_AGENT, Referer: pageUrl, Origin: DOMAIN } });
                if (sr && sr.ok) {
                  var st = await sr.text();
                  var vttLine = st.split('\n').map(function (l) { return l.trim(); }).find(function (l) { return l && l.indexOf('#') !== 0; });
                  if (vttLine) {
                    finalSubUrl = new URL(vttLine, spec.url).href;
                  }
                }
              } catch (e) {}
            }
            return {
              url: finalSubUrl,
              lang: spec.lang,
              label: spec.label,
              headers: { Referer: DOMAIN + '/', Origin: DOMAIN },
            };
          }));
          for (var rsi = 0; rsi < resolvedM3u8Subs.length; rsi++) {
            var rSub = resolvedM3u8Subs[rsi];
            if (rSub && rSub.url && !seenSubUrls[rSub.url]) {
              seenSubUrls[rSub.url] = true;
              subtitles.push(rSub);
            }
          }
        }
      }

      // 2. Add subtitles embedded in stream JSON
      for (var sc = 0; sc < streams.length; sc++) {
        var strItem = streams[sc];
        if (strItem && Array.isArray(strItem.subtitles)) {
          for (var psubi = 0; psubi < strItem.subtitles.length; psubi++) {
            var subObj = strItem.subtitles[psubi];
            if (subObj && subObj.url && !seenSubUrls[subObj.url]) {
              seenSubUrls[subObj.url] = true;
              subtitles.push({
                url: subObj.url,
                lang: subObj.lang || subObj.label || 'English',
                label: subObj.label || subObj.lang || 'English',
              });
            }
          }
        }
      }

      // 3. Only fall back to /api/subtitles (cache.vdrk.site) when no synced embedded subtitles exist
      if (subtitles.length === 0) {
        try {
          var subParams = 'kind=' + (isTvShow ? 'tv' : 'movie') +
            '&tmdb=' + encodeURIComponent(id);
          if (isTvShow) {
            subParams += '&s=' + encodeURIComponent(season || 1) +
              '&e=' + encodeURIComponent(episode || 1);
          }

          var subRes = await fetch(DOMAIN + '/api/subtitles?' + subParams, {
            headers: {
              'User-Agent': USER_AGENT,
              Referer: pageUrl,
              Origin: DOMAIN,
            },
          });

          if (subRes.ok) {
            var subData = await subRes.json();
            if (subData && Array.isArray(subData.subtitles)) {
              for (var sj = 0; sj < subData.subtitles.length; sj++) {
                var sSub = subData.subtitles[sj];
                if (sSub && sSub.url && !seenSubUrls[sSub.url]) {
                  seenSubUrls[sSub.url] = true;
                  subtitles.push({
                    url: sSub.url,
                    lang: sSub.lang || sSub.label || 'Unknown',
                    label: sSub.label || sSub.lang || 'Unknown',
                  });
                }
              }
            }
          }
        } catch (subErr) {
          // Subtitles are non-fatal
        }
      }

      console.log(
        TAG +
          ' ✅ Extracted vidly stream: ' +
          primaryUrl.slice(0, 60) +
          '... (audioTracks: ' +
          audioTracks.length +
          ', qualities: ' +
          finalQualities.length +
          ', subtitles: ' +
          subtitles.length +
          ')'
      );

      var isHakuna = /hakunaymatata\.com/i.test(primaryUrl);
      var playbackHeaders = isHakuna
        ? { 'User-Agent': USER_AGENT, Referer: '' }
        : {
            'User-Agent': USER_AGENT,
            Referer: DOMAIN + '/',
            Origin: DOMAIN,
          };

      var defaultQualityLabel = primaryIsMp4
        ? (primaryTrack.quality || (finalQualities[0] && finalQualities[0].quality) || '480p')
        : ((primaryUrl.indexOf('.m3u8') === -1 && finalQualities.length <= 1) ? (primaryTrack.quality || '1080p') : 'Auto');

      var cineJoyResult = {
        url: primaryUrl,
        quality: defaultQualityLabel,
        provider: 'CineJoy',
        headers: playbackHeaders,
        subtitles: subtitles,
        qualities: finalQualities,
        audioTracks: audioTracks.length > 1 ? audioTracks : undefined,
      };
      var finalRes = await attachAmharicAudioTrack(cineJoyResult, tmdbId, isTvShow, season, episode, title);
      if (!finalRes || !finalRes.url) {
        console.warn(TAG + ' ⚠️ CineJoy stream rejected by health check');
        return null;
      }
      return finalRes;
    } catch (err) {
      console.error(TAG + ' ❌ Extraction failed: ' + (err.message || err));
      return null;
    }
  }

  var extractor = { extract: extract };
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
    gObj.CineJoyExtractor = extractor;
  }
})();
