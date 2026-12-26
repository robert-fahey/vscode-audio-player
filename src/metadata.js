// Reads format info and basic tags from the start of FLAC, WAV and MP3 files.
// Only the header is read, so this is cheap even for very large files.
'use strict';

const fs = require('fs/promises');

const HEADER_BYTES = 512 * 1024;

async function readHead(file, bytes = HEADER_BYTES) {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, 0);
    return { buf, size };
  } finally {
    await fh.close();
  }
}

async function readMetadata(file) {
  const { buf, size } = await readHead(file);
  const info = { size, tags: {} };
  try {
    if (buf.toString('ascii', 0, 4) === 'fLaC') {
      Object.assign(info, parseFlac(buf));
    } else if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') {
      Object.assign(info, parseWav(buf, size));
    } else {
      Object.assign(info, parseMp3(buf, size));
    }
  } catch (err) {
    info.error = String(err && err.message || err);
  }
  return info;
}

// ---------- FLAC ----------
function parseFlac(buf) {
  const out = { format: 'FLAC', tags: {} };
  let p = 4;
  while (p + 4 <= buf.length) {
    const hdr = buf[p];
    const last = (hdr & 0x80) !== 0;
    const type = hdr & 0x7f;
    const len = buf.readUIntBE(p + 1, 3);
    const body = p + 4;
    if (body + len > buf.length) break;
    if (type === 0) {
      // STREAMINFO: 20 bits rate, 3 bits channels-1, 5 bits bps-1, 36 bits total samples
      const b = buf.subarray(body, body + len);
      const sampleRate = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
      const channels = ((b[12] >> 1) & 0x07) + 1;
      const bitsPerSample = (((b[12] & 0x01) << 4) | (b[13] >> 4)) + 1;
      const totalSamples = (b[13] & 0x0f) * 2 ** 32 + b.readUInt32BE(14);
      Object.assign(out, { sampleRate, channels, bitsPerSample });
      if (totalSamples && sampleRate) out.duration = totalSamples / sampleRate;
    } else if (type === 4) {
      out.tags = parseVorbisComments(buf.subarray(body, body + len));
    }
    p = body + len;
    if (last) break;
  }
  return out;
}

function parseVorbisComments(b) {
  const tags = {};
  let p = 0;
  const vendorLen = b.readUInt32LE(p); p += 4 + vendorLen;
  const count = b.readUInt32LE(p); p += 4;
  for (let i = 0; i < count && p + 4 <= b.length; i++) {
    const len = b.readUInt32LE(p); p += 4;
    const entry = b.toString('utf8', p, p + len); p += len;
    const eq = entry.indexOf('=');
    if (eq > 0) addTag(tags, entry.slice(0, eq).toLowerCase(), entry.slice(eq + 1));
  }
  return tags;
}

// ---------- WAV ----------
const WAV_CODECS = { 1: 'PCM', 3: 'IEEE float', 6: 'A-law', 7: 'µ-law', 0xfffe: 'Extensible' };

function parseWav(buf, fileSize) {
  const out = { format: 'WAV', tags: {} };
  let p = 12;
  let byteRate = 0;
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4);
    const len = buf.readUInt32LE(p + 4);
    const body = p + 8;
    if (id === 'fmt ') {
      let codec = buf.readUInt16LE(body);
      out.channels = buf.readUInt16LE(body + 2);
      out.sampleRate = buf.readUInt32LE(body + 4);
      byteRate = buf.readUInt32LE(body + 8);
      out.bitsPerSample = buf.readUInt16LE(body + 14);
      if (codec === 0xfffe && len >= 40) codec = buf.readUInt16LE(body + 24); // SubFormat GUID
      out.codec = WAV_CODECS[codec] || `codec 0x${codec.toString(16)}`;
    } else if (id === 'data') {
      // Size may be truncated in our header read; trust the chunk header, clamp to file size.
      const dataLen = Math.min(len, fileSize - body);
      if (byteRate) out.duration = dataLen / byteRate;
      break;
    } else if (id === 'LIST' && body + len <= buf.length && buf.toString('ascii', body, body + 4) === 'INFO') {
      Object.assign(out.tags, parseRiffInfo(buf.subarray(body + 4, body + len)));
    }
    p = body + len + (len & 1);
  }
  return out;
}

const RIFF_INFO = { INAM: 'title', IART: 'artist', IPRD: 'album', ICRD: 'date', IGNR: 'genre', ICMT: 'comment' };

function parseRiffInfo(b) {
  const tags = {};
  let p = 0;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const len = b.readUInt32LE(p + 4);
    const val = b.toString('utf8', p + 8, p + 8 + len).replace(/\0+$/, '');
    if (RIFF_INFO[id] && val) addTag(tags, RIFF_INFO[id], val);
    p += 8 + len + (len & 1);
  }
  return tags;
}

// ---------- MP3 ----------
const MPEG_BITRATES = {
  // [version][layer] -> kbps table (index 1..14)
  V1L1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  V1L2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  V1L3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  V2L1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  V2L23: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MPEG_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

function parseMp3(buf, fileSize) {
  const out = { format: 'MP3', tags: {} };
  let p = 0;
  let audioStart = 0;
  if (buf.toString('ascii', 0, 3) === 'ID3') {
    const tagSize = syncsafe(buf, 6) + 10 + ((buf[5] & 0x10) ? 10 : 0);
    out.tags = parseId3v2(buf.subarray(0, Math.min(tagSize, buf.length)));
    p = audioStart = tagSize;
  }
  // Find first frame sync
  for (; p + 4 < buf.length; p++) {
    if (buf[p] !== 0xff || (buf[p + 1] & 0xe0) !== 0xe0) continue;
    const ver = (buf[p + 1] >> 3) & 3;      // 3=V1, 2=V2, 0=V2.5
    const layer = (buf[p + 1] >> 1) & 3;    // 3=L1, 2=L2, 1=L3
    const brIdx = buf[p + 2] >> 4;
    const srIdx = (buf[p + 2] >> 2) & 3;
    if (ver === 1 || layer === 0 || brIdx === 0 || brIdx === 15 || srIdx === 3) continue;
    const sampleRate = MPEG_RATES[ver][srIdx];
    const isV1 = ver === 3;
    const table = isV1 ? (layer === 3 ? 'V1L1' : layer === 2 ? 'V1L2' : 'V1L3') : (layer === 3 ? 'V2L1' : 'V2L23');
    const bitrate = MPEG_BITRATES[table][brIdx];
    const channelMode = buf[p + 3] >> 6;
    out.sampleRate = sampleRate;
    out.channels = channelMode === 3 ? 1 : 2;
    out.codec = `MPEG-${isV1 ? '1' : ver === 2 ? '2' : '2.5'} Layer ${4 - layer}`;
    out.bitrate = bitrate;

    // Xing/Info (VBR) header gives an exact frame count.
    const samplesPerFrame = layer === 3 ? 384 : (layer === 1 && !isV1) ? 576 : 1152;
    const sideInfo = isV1 ? (out.channels === 1 ? 17 : 32) : (out.channels === 1 ? 9 : 17);
    const x = p + 4 + sideInfo;
    const xtag = buf.toString('ascii', x, x + 4);
    if ((xtag === 'Xing' || xtag === 'Info') && (buf.readUInt32BE(x + 4) & 1)) {
      const frames = buf.readUInt32BE(x + 8);
      out.duration = (frames * samplesPerFrame) / sampleRate;
      out.vbr = xtag === 'Xing';
      if (out.vbr && out.duration) out.bitrate = Math.round(((fileSize - audioStart) * 8) / out.duration / 1000);
    } else if (bitrate) {
      out.duration = ((fileSize - audioStart) * 8) / (bitrate * 1000);
    }
    break;
  }
  return out;
}

function syncsafe(b, p) {
  return ((b[p] & 0x7f) << 21) | ((b[p + 1] & 0x7f) << 14) | ((b[p + 2] & 0x7f) << 7) | (b[p + 3] & 0x7f);
}

const ID3_FRAMES = { TIT2: 'title', TPE1: 'artist', TALB: 'album', TYER: 'date', TDRC: 'date', TCON: 'genre', TBPM: 'bpm', TKEY: 'key', TRCK: 'track' };

function parseId3v2(b) {
  const tags = {};
  const major = b[3];
  if (major < 3) return tags; // ID3v2.2 uses 3-char frame ids; rare, skip
  let p = 10;
  if (b[5] & 0x40) p += major === 4 ? syncsafe(b, 10) : b.readUInt32BE(10) + 4; // extended header
  while (p + 10 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const len = major === 4 ? syncsafe(b, p + 4) : b.readUInt32BE(p + 4);
    const body = p + 10;
    if (ID3_FRAMES[id] && body + len <= b.length) {
      const val = decodeId3Text(b.subarray(body, body + len));
      if (val) addTag(tags, ID3_FRAMES[id], val);
    }
    p = body + len;
  }
  return tags;
}

function decodeId3Text(b) {
  if (!b.length) return '';
  const enc = b[0];
  let data = b.subarray(1);
  let s;
  if (enc === 1 || enc === 2) {
    let le = true;
    if (data[0] === 0xfe && data[1] === 0xff) { le = false; data = data.subarray(2); }
    else if (data[0] === 0xff && data[1] === 0xfe) { data = data.subarray(2); }
    else if (enc === 2) le = false;
    if (!le) { data = Buffer.from(data); data.swap16 && data.length % 2 === 0 && data.swap16(); }
    s = data.toString('utf16le');
  } else if (enc === 3) {
    s = data.toString('utf8');
  } else {
    s = data.toString('latin1');
  }
  return s.replace(/\0+$/, '').split('\0')[0].trim();
}

function addTag(tags, key, val) {
  if (!tags[key]) tags[key] = val;
}

module.exports = { readMetadata };
