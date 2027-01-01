/**
 * VixSrcExtractor v4.0.0 — Official vixsrc.to Extractor for MasterStream.
 * Directly integrates https://vixsrc.to API & HLS master playlist.
 * Hosted at: HaileyesusG/MasterStream-Extractors/extractors/VixSrcExtractor.js
 */
(function () {
  'use strict';

  var TAG = '[VixSrcExtractor]';
  var DOMAIN = 'https://vixsrc.to';
  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  // ─── AMHARIC CATALOG (Dynamic + Static Fallback) ───────────────────────────
  var AMHARIC_CATALOG_URL = 'https://backendmasterstream.onrender.com/api/amharic/catalog';
  var AMHARIC_CATALOG = {
    tv: {
      '288673_1_8': {
        title: 'Carrie S1E8',
        uniqueId: 'AgADcR4AAnAzSFI',
        audioLanguage: 'Amharic (በትርጉም)'
      },
      '1407_1_8': {
        title: 'Carrie S1E8',
        uniqueId: 'AgADcR4AAnAzSFI',
        audioLanguage: 'Amharic (በትርጉም)'
      }
    },
    movies: {
      '969681': {
        title: 'Spider-Man: Brand New Day',
        uniqueId: 'AgADaR4AAgdRIVI',
        audioLanguage: 'Amharic (በትርጉም)'
      }
    }
  };

  var cachedCatalog = null;
  var catalogExpiresAt = 0;

  async function getAmharicCatalog() {
    var now = Date.now();
    if (cachedCatalog && catalogExpiresAt > now) {
      return cachedCatalog;
    }
    try {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, 3000) : null;
      var resp = await fetch(AMHARIC_CATALOG_URL, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller ? controller.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (resp && resp.ok) {
        var data = await resp.json();
        if (data && (data.tv || data.movies)) {
          cachedCatalog = data;
          catalogExpiresAt = now + 5 * 60 * 1000;
          return data;
        }
      }
    } catch (_) {}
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
      if (res.status < 200 || res.status >= 400) return false;
      if (isHls) {
        var text = await res.text();
        return text.indexOf('#EXTM3U') !== -1;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  async function attachAmharicAudioTrack(result, tmdbId, isTvShow, season, episode, title) {
    if (!result || !result.url) return null;

    if (!result.isPlayableVerified) {
      // Validate that the primary stream is actually playable before returning success or attaching any dub!
      var isPlayable = await isStreamPlayable(result.url, result.headers);
      if (!isPlayable) {
        console.warn(TAG + ' ⚠️ Primary stream health check failed (unplayable/403/dead) — rejecting result');
        return null;
      }
      result.isPlayableVerified = true;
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

      var audioTracks = [
        {
          language: 'English',
          url: result.url,
          qualities: englishQualities
        },
        {
          language: item.audioLanguage || 'Amharic (\u1260\u1275\u122d\u1309\u121d)',
          url: amharicUrl,
          qualities: [{ quality: 'Auto', url: amharicUrl }]
        }
      ];

      result.audioTracks = audioTracks;
      console.log(TAG + ' 🇪🇹 Attached Amharic audio track (.mp4 redirect) to result');
    } catch (err) {
      console.warn(TAG + ' ⚠️ Failed to attach Amharic audio: ' + (err.message || err));
    }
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
        headers: { 'User-Agent': 'Mozilla/5.0' },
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
    // Dual calling-convention:
    // Mobile: extract(tmdbId, isTv, season, episode, title)              — 5 params
    // TV:     extract(tmdbId, imdbId, title, isTv, season, episode, year) — 7 params
    var isTv, season, episode, title;
    if (typeof arg1 === 'boolean') {
      isTv = arg1;
      season = arg2;
      episode = arg3;
      title = (typeof arg4 === 'string' ? arg4 : '') || '';
    } else {
      title = arg2 || '';
      isTv = arg3;
      season = arg4;
      episode = arg5;
    }

    try {
      // Temporary override: defer TMDB 1003596 (movie) to VideasyExtractor (set false to revert)
      var DEFER_1003596_TO_VIDEASY = true;
      if (DEFER_1003596_TO_VIDEASY && !isTv && String(tmdbId) === '1003596') {
        console.log(TAG + ' ⏭️ Deferring TMDB 1003596 to VideasyExtractor');
        return null;
      }

      if (isTv && (await isTurkishTvSeries(tmdbId))) {
        console.log(TAG + ' 🇹🇷 Skipping Turkish TV series (' + tmdbId + ') — VidSrcCC is the dedicated Turkish provider');
        return null;
      }

      var s = season || 1;
      var e = episode || 1;
      var apiUrl = isTv
        ? DOMAIN + '/api/tv/' + tmdbId + '/' + s + '/' + e
        : DOMAIN + '/api/movie/' + tmdbId;

      console.log(TAG + ' 🚀 Calling VixSrc API: ' + apiUrl);

      var apiCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var apiTimer = apiCtrl ? setTimeout(function () { try { apiCtrl.abort(); } catch (e) {} }, 6000) : null;
      var apiResp = await fetch(apiUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': DOMAIN + '/'
        },
        signal: apiCtrl ? apiCtrl.signal : undefined
      });
      if (apiTimer) clearTimeout(apiTimer);

      if (!apiResp.ok) {
        console.warn(TAG + ' ❌ API HTTP ' + apiResp.status);
        return null;
      }

      var apiData = await apiResp.json();
      if (!apiData || !apiData.src) {
        console.warn(TAG + ' ❌ No src in API response');
        return null;
      }

      var embedUrl = DOMAIN + apiData.src;
      console.log(TAG + ' 📄 Fetching embed page: ' + embedUrl);

      var embedCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var embedTimer = embedCtrl ? setTimeout(function () { try { embedCtrl.abort(); } catch (e) {} }, 6000) : null;
      var embedResp = await fetch(embedUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          'Referer': isTv ? DOMAIN + '/tv/' + tmdbId + '/' + s + '/' + e : DOMAIN + '/movie/' + tmdbId
        },
        signal: embedCtrl ? embedCtrl.signal : undefined
      });
      if (embedTimer) clearTimeout(embedTimer);

      if (!embedResp.ok) {
        console.warn(TAG + ' ❌ Embed HTTP ' + embedResp.status);
        return null;
      }

      var embedHtml = await embedResp.text();

      // Extract window.masterPlaylist parameters and window.streams (Server1 ?cf=1, Server2 ?cf=0)
      var tokenMatch = embedHtml.match(/'token':\s*'([^']+)'/);
      var expiresMatch = embedHtml.match(/'expires':\s*'([^']+)'/);
      var asnMatch = embedHtml.match(/'asn':\s*'([^']*)'/);
      var urlMatch = embedHtml.match(/url:\s*'([^']+)'/);

      if (!tokenMatch || !expiresMatch || !urlMatch) {
        console.warn(TAG + ' ❌ Failed to parse masterPlaylist from embed HTML');
        return null;
      }

      var token = tokenMatch[1];
      var expires = expiresMatch[1];
      var asn = asnMatch ? asnMatch[1] : '';
      var streamBase = urlMatch[1];

      var candidateBases = [];
      var streamsMatch = embedHtml.match(/window\.streams\s*=\s*(\[[\s\S]*?\]);/);
      if (streamsMatch) {
        try {
          var parsedStreams = JSON.parse(streamsMatch[1]);
          if (Array.isArray(parsedStreams) && parsedStreams.length > 0) {
            parsedStreams.sort(function (a, b) { return (b.active ? 1 : 0) - (a.active ? 1 : 0); });
            for (var si = 0; si < parsedStreams.length; si++) {
              if (parsedStreams[si] && parsedStreams[si].url) {
                candidateBases.push({ name: parsedStreams[si].name || ('Server' + (si + 1)), url: parsedStreams[si].url });
              }
            }
          }
        } catch (e) {}
      }
      if (candidateBases.length === 0) {
        candidateBases.push({ name: 'Default', url: streamBase });
      }

      var subtitles = [];
      // Parse subtitles if embedded in page
      var subRegex = /name:\s*["']([^"']+)["'],\s*url:\s*["']([^"']+)["']/g;
      var subMatch;
      while ((subMatch = subRegex.exec(embedHtml)) !== null) {
        subtitles.push({
          label: subMatch[1],
          lang: subMatch[1],
          url: subMatch[2]
        });
      }

      var playbackHeaders = {
        'User-Agent': USER_AGENT,
        'Referer': DOMAIN + '/',
        'Origin': DOMAIN
      };

      for (var ci = 0; ci < candidateBases.length; ci++) {
        var cand = candidateBases[ci];
        // Construct Master HLS playlist URL with explicit .m3u8 extension on the path
        // (preserving any existing query params like ?cf=1 or ?b=1)
        var baseParts = cand.url.split('?');
        var basePath = baseParts[0].replace(/\.m3u8$/i, '') + '.m3u8';
        var existingQuery = baseParts[1] ? (baseParts[1] + '&') : '';
        var masterPlaylistUrl = basePath + '?' + existingQuery + 'token=' + token + '&expires=' + expires + (asn ? '&asn=' + encodeURIComponent(asn) : '') + '&lang=en';
        console.log(TAG + ' ✅ [' + cand.name + '] Extracted master HLS stream URL in <400ms: ' + masterPlaylistUrl);

        var qualities = await buildVixSrcQualities(masterPlaylistUrl, playbackHeaders);

        var vixSrcResult = {
          url: masterPlaylistUrl,
          quality: 'Auto',
          provider: 'VixSrc',
          headers: playbackHeaders,
          subtitles: subtitles,
          qualities: qualities,
          isPlayableVerified: qualities.length > 1
        };

        var vsFinal = await attachAmharicAudioTrack(vixSrcResult, tmdbId, isTv, s, e, title);
        if (vsFinal && vsFinal.url) {
          return vsFinal;
        }
        console.warn(TAG + ' ⚠️ [' + cand.name + '] rejected by health check — trying next server');
      }

      return null;

    } catch (err) {
      console.error(TAG + ' 💥 Extraction error: ' + (err.message || err));
      return null;
    }
  }

  var PLAYLIST_STORE_URL = 'https://backendmasterstream.onrender.com/api/cinejoy/playlist/store';
  var PLAYLIST_BASE_URL = 'https://backendmasterstream.onrender.com/api/cinejoy/playlist';

  async function storePlaylist(playlistText) {
    try {
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 4000) : null;
      var res = await fetch(PLAYLIST_STORE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlist: playlistText }),
        signal: ctrl ? ctrl.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (res && res.ok) {
        var data = await res.json();
        if (data && data.id) {
          return PLAYLIST_BASE_URL + '?id=' + encodeURIComponent(data.id) + '&ext=.m3u8';
        }
      }
    } catch (e) {}
    return null;
  }

  /**
   * VixSrc master playlists separate audio (#EXT-X-MEDIA:TYPE=AUDIO) from video-only
   * renditions (?type=video&rendition=720p). Selecting a raw video rendition directly
   * drops audio and lacks a .m3u8 extension for ExoPlayer.
   * For each resolution, synthesize a single-variant master .m3u8 preserving audio/subs
   * so selecting 720p/480p plays with full audio.
   */
  async function buildVixSrcQualities(masterUrl, headers) {
    var qualities = [{ quality: 'Auto', url: masterUrl }];
    try {
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 5000) : null;
      var res = await fetch(masterUrl, { headers: headers, signal: ctrl ? ctrl.signal : undefined });
      if (timer) clearTimeout(timer);
      if (!res || !res.ok) return qualities;
      var text = await res.text();
      if (text.indexOf('#EXTM3U') === -1) return qualities;

      var lines = text.split('\n');
      var mediaLines = [];
      var variants = [];
      var hasAudioGroup = false;

      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line) continue;
        if (line.indexOf('#EXT-X-MEDIA:') === 0) {
          mediaLines.push(line);
          if (line.indexOf('TYPE=AUDIO') > -1) hasAudioGroup = true;
        } else if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
          var nextLine = (lines[i + 1] || '').trim();
          if (!nextLine || nextLine.indexOf('#') === 0) continue;
          var resMatch = line.match(/RESOLUTION=(\d+x\d+)/i);
          var qLabel = null;
          if (resMatch) {
            var parts = resMatch[1].split('x');
            var h = parseInt(parts[1] || parts[0], 10);
            if (h > 0) qLabel = h + 'p';
          }
          if (!qLabel) {
            var rMatch = nextLine.match(/rendition=(\d+p)/i);
            if (rMatch) qLabel = rMatch[1].toLowerCase();
          }
          if (qLabel) {
            var absVariantUrl = nextLine.indexOf('http') === 0 ? nextLine : new URL(nextLine, masterUrl).href;
            variants.push({ quality: qLabel, infLine: line, url: absVariantUrl });
          }
        }
      }

      if (variants.length === 0) return qualities;

      if (!hasAudioGroup) {
        variants.sort(function (a, b) { return (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0); });
        for (var v = 0; v < variants.length; v++) {
          qualities.push({ quality: variants[v].quality, url: variants[v].url });
        }
        return qualities;
      }

      var storedList = await Promise.all(variants.map(async function (vItem) {
        var singleMaster = ['#EXTM3U']
          .concat(mediaLines)
          .concat([vItem.infLine, vItem.url])
          .join('\n');
        var storedUrl = await storePlaylist(singleMaster);
        return storedUrl ? { quality: vItem.quality, url: storedUrl } : null;
      }));

      var validStored = storedList.filter(Boolean);
      validStored.sort(function (a, b) { return (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0); });
      return qualities.concat(validStored);
    } catch (e) {
      return qualities;
    }
  }

  // ─── Module Export ────────────────────────────────────────────────────────────
  var extractor = {
    name: 'VixSrc',
    extract: extract
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = extractor;
  }
  var gObj = typeof globalThis !== 'undefined' ? globalThis
    : typeof window !== 'undefined' ? window
    : typeof global !== 'undefined' ? global : this;
  if (gObj) {
    gObj.VixSrcExtractor = extractor;
  }
})();