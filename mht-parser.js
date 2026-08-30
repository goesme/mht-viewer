/**
 * MHT/MHTML Parser
 * Parses MIME multipart archives (RFC 2557) into HTML that can be rendered inline.
 *
 * Features:
 *  - Splits MIME multipart boundaries
 *  - Decodes quoted-printable, base64, 7bit/8bit/binary
 *  - Decodes RFC 2047 encoded-word headers (=?charset?Q/B?...?=)
 *  - Detects charset from Content-Type
 *  - Resolves cid: and Content-Location references to blob: URLs
 *  - Inlines linked CSS
 */
(function (global) {
  'use strict';

  // ---------- Byte utilities ----------

  function bytesToLatin1(bytes) {
    let s = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return s;
  }

  function latin1ToBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  }

  function decodeText(bytes, charset) {
    charset = (charset || 'utf-8').toLowerCase().replace(/^["']|["']$/g, '');
    // Normalize common aliases
    if (charset === 'gb2312') charset = 'gbk';
    try {
      return new TextDecoder(charset, { fatal: false }).decode(bytes);
    } catch (e) {
      try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); }
      catch (e2) { return bytesToLatin1(bytes); }
    }
  }

  // ---------- Transfer encodings ----------

  function decodeQuotedPrintable(str) {
    // Remove soft line breaks then decode =XX to bytes
    str = str.replace(/=\r?\n/g, '');
    const out = [];
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c === 0x3d /* = */ && i + 2 < str.length) {
        const hex = str.substr(i + 1, 2);
        if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
          out.push(parseInt(hex, 16));
          i += 2;
          continue;
        }
      }
      out.push(c & 0xff);
    }
    return new Uint8Array(out);
  }

  function decodeBase64(str) {
    str = str.replace(/[^A-Za-z0-9+/=]/g, '');
    const bin = atob(str);
    return latin1ToBytes(bin);
  }

  function decodeTransfer(rawText, encoding) {
    encoding = (encoding || '7bit').toLowerCase().trim();
    if (encoding === 'quoted-printable') return decodeQuotedPrintable(rawText);
    if (encoding === 'base64') return decodeBase64(rawText);
    // 7bit / 8bit / binary — keep bytes as-is
    return latin1ToBytes(rawText);
  }

  // ---------- Headers ----------

  function decodeRFC2047(str) {
    // Per RFC 2047: whitespace between adjacent encoded-words must be ignored.
    // Collapse those first, then decode. We also concatenate consecutive
    // encoded-word bytes with the SAME charset+encoding so multi-byte chars
    // that were split across encoded-words don't get mojibake'd.
    str = str.replace(/(\?=)\s+(=\?)/g, '$1$2');

    // Tokenize into encoded-words and literal text
    const re = /=\?([^?]+)\?([QqBb])\?([^?]*)\?=/g;
    let out = '';
    let last = 0;
    let pending = null; // { charset, enc, bytes: number[] }

    function flushPending() {
      if (!pending) return;
      try {
        out += decodeText(new Uint8Array(pending.bytes), pending.charset);
      } catch (e) {
        out += String.fromCharCode.apply(null, pending.bytes);
      }
      pending = null;
    }

    let m;
    while ((m = re.exec(str)) !== null) {
      if (m.index > last) {
        flushPending();
        out += str.slice(last, m.index);
      }
      const charset = m[1];
      const enc = m[2].toUpperCase();
      const text = m[3];
      let bytes;
      try {
        bytes = (enc === 'Q')
          ? decodeQuotedPrintable(text.replace(/_/g, ' '))
          : decodeBase64(text);
      } catch (e) { bytes = latin1ToBytes(text); }

      if (pending && pending.charset.toLowerCase() === charset.toLowerCase() && pending.enc === enc) {
        for (let i = 0; i < bytes.length; i++) pending.bytes.push(bytes[i]);
      } else {
        flushPending();
        pending = { charset, enc, bytes: Array.from(bytes) };
      }
      last = re.lastIndex;
    }
    flushPending();
    if (last < str.length) out += str.slice(last);
    return out;
  }

  function parseHeaders(headerBlock) {
    // Unfold: lines starting with whitespace continue the previous line
    const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
    const lines = unfolded.split(/\r?\n/);
    const headers = {};
    for (const line of lines) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const name = line.slice(0, idx).trim().toLowerCase();
      const value = decodeRFC2047(line.slice(idx + 1).trim());
      headers[name] = value;
    }
    return headers;
  }

  function parseContentType(value) {
    if (!value) return { type: '', params: {} };
    const parts = value.split(';');
    const type = parts.shift().trim().toLowerCase();
    const params = {};
    for (const p of parts) {
      const eq = p.indexOf('=');
      if (eq === -1) continue;
      let key = p.slice(0, eq).trim().toLowerCase();
      let val = p.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      params[key] = val;
    }
    return { type, params };
  }

  function stripAngle(s) {
    if (!s) return '';
    return s.trim().replace(/^<|>$/g, '');
  }

  // ---------- Multipart splitting ----------

  function findBoundary(rawText, boundary) {
    // Returns array of {start, end} for each part body
    const marker = '--' + boundary;
    const positions = [];
    let idx = 0;
    while (true) {
      const found = rawText.indexOf(marker, idx);
      if (found === -1) break;
      positions.push(found);
      idx = found + marker.length;
    }
    return positions;
  }

  function splitMultipart(rawText, boundary) {
    const positions = findBoundary(rawText, boundary);
    const parts = [];
    for (let i = 0; i < positions.length - 1; i++) {
      // Body starts after the boundary line ends
      let bodyStart = positions[i] + ('--' + boundary).length;
      // Skip optional CR/LF after boundary
      if (rawText[bodyStart] === '\r') bodyStart++;
      if (rawText[bodyStart] === '\n') bodyStart++;
      // Body ends right before the next boundary; back off trailing CRLF
      let bodyEnd = positions[i + 1];
      if (rawText[bodyEnd - 1] === '\n') bodyEnd--;
      if (rawText[bodyEnd - 1] === '\r') bodyEnd--;
      const chunk = rawText.slice(bodyStart, bodyEnd);
      // Split headers/body
      const sep = chunk.search(/\r?\n\r?\n/);
      if (sep === -1) continue;
      const headerBlock = chunk.slice(0, sep);
      const bodyText = chunk.slice(sep + (chunk.substr(sep, 4) === '\r\n\r\n' ? 4 : 2));
      parts.push({ headerBlock, bodyText });
    }
    return parts;
  }

  // ---------- Main parse ----------

  function parseMHT(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const rawText = bytesToLatin1(bytes); // preserve byte-for-byte

    // Split top-level headers vs body
    const sepIdx = rawText.search(/\r?\n\r?\n/);
    if (sepIdx === -1) throw new Error('MHT 파일 형식이 올바르지 않아요 (헤더 구분자를 찾을 수 없음).');

    const topHeaders = parseHeaders(rawText.slice(0, sepIdx));
    const bodyStart = sepIdx + (rawText.substr(sepIdx, 4) === '\r\n\r\n' ? 4 : 2);
    const bodyText = rawText.slice(bodyStart);

    const topCT = parseContentType(topHeaders['content-type'] || '');
    if (!topCT.type.startsWith('multipart/')) {
      throw new Error('multipart 형식이 아니에요. MHT 파일이 맞나요?');
    }
    const boundary = topCT.params.boundary;
    if (!boundary) throw new Error('multipart boundary를 찾을 수 없어요.');

    const rawParts = splitMultipart(bodyText, boundary);
    if (rawParts.length === 0) throw new Error('파일 안에서 파트를 하나도 찾을 수 없어요.');

    const parts = rawParts.map(function (rp) {
      const headers = parseHeaders(rp.headerBlock);
      const ct = parseContentType(headers['content-type'] || 'text/plain');
      const encoded = decodeTransfer(rp.bodyText, headers['content-transfer-encoding']);
      return {
        headers,
        contentType: ct.type,
        charset: ct.params.charset,
        contentId: stripAngle(headers['content-id']),
        location: (headers['content-location'] || '').trim(),
        bytes: encoded,
      };
    });

    return {
      subject: topHeaders['subject'] || '',
      snapshotLocation: (topHeaders['snapshot-content-location'] || '').trim(),
      parts,
    };
  }

  // ---------- Rendering: assemble into a single HTML blob ----------

  function findRoot(parsed) {
    // Prefer part whose Content-Location matches snapshot, else first text/html
    if (parsed.snapshotLocation) {
      const m = parsed.parts.find(function (p) {
        return p.contentType === 'text/html' && p.location === parsed.snapshotLocation;
      });
      if (m) return m;
    }
    return parsed.parts.find(function (p) { return p.contentType === 'text/html'; });
  }

  function buildResourceMap(parsed) {
    // Maps cid: and absolute URL references to blob URLs
    const map = new Map();
    const blobUrls = [];
    for (const part of parsed.parts) {
      if (part === parsed._root) continue;
      let mime = part.contentType;
      // For CSS, we'll re-serialize with resolved refs later; keep raw blob too
      const blob = new Blob([part.bytes], { type: mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      blobUrls.push(url);
      if (part.contentId) map.set('cid:' + part.contentId.toLowerCase(), { url, part });
      if (part.location) map.set(part.location, { url, part });
    }
    return { map, blobUrls };
  }

  function resolveRef(ref, resourceMap) {
    if (!ref) return null;
    const trimmed = ref.trim();
    if (trimmed.startsWith('cid:')) {
      const key = 'cid:' + trimmed.slice(4).replace(/^<|>$/g, '').toLowerCase();
      const hit = resourceMap.get(key);
      return hit ? hit.url : null;
    }
    const hit = resourceMap.get(trimmed);
    return hit ? hit.url : null;
  }

  function rewriteCss(cssText, resourceMap) {
    // Rewrite url(...) refs and @import
    return cssText
      .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (m, q, ref) {
        const resolved = resolveRef(ref, resourceMap);
        return 'url(' + (q || '"') + (resolved || ref) + (q || '"') + ')';
      })
      .replace(/@import\s+(?:url\()?\s*(['"])([^'"]+)\1\s*\)?\s*;/g, function (m, q, ref) {
        const resolved = resolveRef(ref, resourceMap);
        return '@import ' + q + (resolved || ref) + q + ';';
      });
  }

  function render(parsed) {
    const root = findRoot(parsed);
    if (!root) throw new Error('HTML 본문 파트를 찾을 수 없어요.');
    parsed._root = root;

    const { map: resourceMap, blobUrls } = buildResourceMap(parsed);
    let html = decodeText(root.bytes, root.charset);

    // Parse into a DOM so we can rewrite references
    const doc = new DOMParser().parseFromString(html, 'text/html');

    // Inline linked stylesheets that came bundled
    doc.querySelectorAll('link[rel~="stylesheet"][href]').forEach(function (link) {
      const href = link.getAttribute('href');
      const hit = resourceMap.get(href) || (href.startsWith('cid:')
        ? resourceMap.get('cid:' + href.slice(4).replace(/^<|>$/g, '').toLowerCase())
        : null);
      if (hit) {
        const cssText = decodeText(hit.part.bytes, hit.part.charset || 'utf-8');
        const style = doc.createElement('style');
        style.textContent = rewriteCss(cssText, resourceMap);
        link.replaceWith(style);
      }
    });

    // Rewrite src / href on img, script, iframe, source, video, audio
    const attrTargets = [
      ['img', 'src'], ['img', 'srcset'],
      ['script', 'src'],
      ['iframe', 'src'],
      ['source', 'src'], ['source', 'srcset'],
      ['video', 'src'], ['video', 'poster'],
      ['audio', 'src'],
      ['a', 'href'], // keep normal links unless they're cid:
      ['link', 'href'],
    ];
    for (const [tag, attr] of attrTargets) {
      doc.querySelectorAll(tag + '[' + attr + ']').forEach(function (el) {
        const val = el.getAttribute(attr);
        if (!val) return;
        if (attr === 'srcset') {
          const rewritten = val.split(',').map(function (piece) {
            const parts = piece.trim().split(/\s+/);
            const resolved = resolveRef(parts[0], resourceMap);
            if (resolved) parts[0] = resolved;
            return parts.join(' ');
          }).join(', ');
          el.setAttribute(attr, rewritten);
          return;
        }
        // Only rewrite cid: refs, or refs that exist in our bundle
        if (val.startsWith('cid:')) {
          const resolved = resolveRef(val, resourceMap);
          if (resolved) el.setAttribute(attr, resolved);
        } else if (resourceMap.has(val)) {
          el.setAttribute(attr, resolveRef(val, resourceMap));
        }
      });
    }

    // Rewrite inline <style> blocks
    doc.querySelectorAll('style').forEach(function (style) {
      style.textContent = rewriteCss(style.textContent || '', resourceMap);
    });

    // Neutralize scripts inside the rendered content (safety in sandboxed iframe anyway)
    doc.querySelectorAll('script').forEach(function (s) { s.remove(); });

    // Add <base> so relative links open in a new tab against the original page
    if (parsed.snapshotLocation) {
      let head = doc.head;
      if (!head) {
        head = doc.createElement('head');
        doc.documentElement.insertBefore(head, doc.body);
      }
      const base = doc.createElement('base');
      base.setAttribute('href', parsed.snapshotLocation);
      base.setAttribute('target', '_blank');
      head.insertBefore(base, head.firstChild);
    }

    const serialized = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
    return { html: serialized, blobUrls, subject: parsed.subject, snapshotLocation: parsed.snapshotLocation };
  }

  function extractText(parsed) {
    const root = findRoot(parsed);
    if (!root) return '';
    const html = decodeText(root.bytes, root.charset);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // Remove obvious noise
    doc.querySelectorAll('script, style, noscript, iframe').forEach(function (n) { n.remove(); });
    // Try common content containers first
    const selectors = ['.content', '.main', 'article', '.post', 'main', '.txtcont'];
    for (const sel of selectors) {
      for (const el of doc.querySelectorAll(sel)) {
        const t = (el.textContent || '').trim();
        if (t.length > 300) return t.replace(/\n{3,}/g, '\n\n');
      }
    }
    return (doc.body ? doc.body.textContent : '').trim().replace(/\n{3,}/g, '\n\n');
  }

  global.MHTParser = { parse: parseMHT, render: render, extractText: extractText };
})(window);
