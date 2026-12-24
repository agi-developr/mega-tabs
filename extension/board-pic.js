// A note's own pictures inside the Board (option 1). Pure: no chrome.* and no document here, so node tests load it.
// The Board never loads a picture from the network or from a file: it asks the native helper's read-only `picture` op for the
// bytes of a RELATIVE picture beside the note (png, jpeg, gif, webp; never svg) and puts them in the page as a data:image URI,
// the one kind of src the Board's sanitizer already keeps. The sanitizer and the page's network rule are not touched.

const BoardPic = (() => {
  const PIC = /\.(png|jpe?g|gif|webp)$/i;
  const MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const DEPTH = 5; // as the helper: "a.png" to "1/2/3/4/a.png"

  // The path of a picture from an address or a note's src, or null when it is anything else: a scheme (http:, file:, javascript:, data:),
  // "//host", an absolute path, a "..", a backslash, an empty part, a name that is not a picture, deeper than the helper allows.
  // The helper checks all of this again; this only decides what is worth asking for.
  function notePic(src) {
    let p = String(src ?? '').trim().replace(/[?#].*$/, '');
    try { p = decodeURI(p); } catch { return null; }
    while (p.startsWith('./')) p = p.slice(2);
    if (!p || p.length > 400 || p.startsWith('/') || p.includes('\\') || p.includes(':')) return null;
    const parts = p.split('/');
    if (parts.length > DEPTH || parts.some((x) => !x || x === '.' || x === '..')) return null;
    return PIC.test(p) ? p : null;
  }

  // The address hash ("#Folder/pic.png", percent-encoded) as a picture path, or null when it names a note, a canvas or nothing
  function hashPicture(hash) {
    let h = String(hash ?? '').replace(/^#/, '');
    try { h = decodeURIComponent(h); } catch { return null; }
    return notePic(h);
  }

  // What the address (location.hash) asks for, against the listed notes: a picture, a listed note, something the Board cannot open
  // ('missing': never answered with another file), or nothing. `fromLast` is a hash taken from "the file last open here": it may fall back.
  function addressVerdict(hash, files, fromLast) {
    let h = String(hash ?? '').replace(/^#/, '');
    if (!h || fromLast) return { kind: 'none' };
    try { h = decodeURIComponent(h); } catch { return { kind: 'missing', key: h }; }
    if (h === ':canvas' || /\.canvas$/i.test(h)) return { kind: 'none' };
    const pic = notePic(h);
    if (pic) return { kind: 'picture', path: pic };
    if ((files || []).some((f) => f.key === h)) return { kind: 'note', key: h };
    return { kind: 'missing', key: h };
  }

  const toBase64 = (bytes) => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 32766) out += btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + 32766))); // 32766 = 3 x 10922: each slice ends on a base64 boundary
    return out;
  };

  // `call` is the Board's one request function. Reads the whole picture chunk by chunk through the `picture` op and answers
  // a data:image URI. A picture that changes while it is read is read again (twice at most); a reply that is not one of the four
  // picture types, or that never ends, is an error. `at` is { space, folder? }.
  async function load(call, at, file) {
    for (let tries = 0; ; tries++) {
      const parts = [];
      let first = null, offset = 0, total = 0;
      for (let n = 0; ; n++) {
        const r = await call('picture', { ...at, file, offset });
        if (!first) {
          first = r;
          if (!MIMES.includes(r.mime)) throw Object.assign(new Error('not a picture type'), { code: 'bad-image' });
        } else if (r.size !== first.size || r.mtime !== first.mtime) { first = null; break; }
        const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
        parts.push(bytes);
        offset += r.length;
        total += bytes.length;
        if (r.done || !r.length) {
          const all = new Uint8Array(total);
          let at2 = 0;
          for (const b of parts) { all.set(b, at2); at2 += b.length; }
          return `data:${first.mime};base64,${toBase64(all)}`;
        }
        if (n > 64) throw Object.assign(new Error('the picture does not end'), { code: 'bad-image' });
      }
      if (tries >= 2) throw Object.assign(new Error('the picture keeps changing'), { code: 'changed' });
    }
  }

  return { notePic, hashPicture, addressVerdict, load, PIC, MIMES };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BoardPic;
