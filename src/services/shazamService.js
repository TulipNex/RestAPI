/**
 * Shazam Service — Song Recognition via Apple / amp.shazam.com
 * Menggunakan FFT, Peak Spreading, Peak Recognition, Binary Signature Generator & CRC32
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';

// CRC32 IEEE 802.3
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

const SHAZAM_SAMPLE_RATE = 16000;
const SHAZAM_MAX_SECONDS = 12;
const SHAZAM_FFT_SIZE = 2048;
const SHAZAM_FFT_OUT_SIZE = SHAZAM_FFT_SIZE / 2 + 1;
const SHAZAM_NUM_FFTS = 256;
const SHAZAM_MIN_PEAK_MAG = 1.0 / 64.0;
const SHAZAM_MAGIC1 = 0xCAFE2580;
const SHAZAM_MAGIC2 = 0x94119C00;
const SHAZAM_FIXED_VALUE = (15 << 19) + 0x40000;
const SHAZAM_UA = 'Shazam/14.1.0 (iPhone; iOS 14.4; Scale/3.00)';

function shazamFFT(x) {
  const n = x.length;
  const real = new Float64Array(n);
  const imag = new Float64Array(n);
  for (let i = 0; i < n; i++) real[i] = x[i];

  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j &= ~bit;
    }
    j |= bit;
    if (i < j) {
      const tr = real[i]; real[i] = real[j]; real[j] = tr;
      const ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
    }
  }

  for (let size = 2; size <= n; size <<= 1) {
    const ang = -2 * Math.PI / size;
    const wStepR = Math.cos(ang);
    const wStepI = Math.sin(ang);
    for (let i = 0; i < n; i += size) {
      let wr = 1.0;
      let wi = 0.0;
      for (let k = 0; k < size / 2; k++) {
        const uR = real[i + k];
        const uI = imag[i + k];
        const vR = real[i + k + size / 2] * wr - imag[i + k + size / 2] * wi;
        const vI = real[i + k + size / 2] * wi + imag[i + k + size / 2] * wr;
        real[i + k] = uR + vR;
        imag[i + k] = uI + vI;
        real[i + k + size / 2] = uR - vR;
        imag[i + k + size / 2] = uI - vI;
        const nextWr = wr * wStepR - wi * wStepI;
        const nextWi = wr * wStepI + wi * wStepR;
        wr = nextWr;
        wi = nextWi;
      }
    }
  }
  return { real: real.subarray(0, n / 2 + 1), imag: imag.subarray(0, n / 2 + 1) };
}

class ShazamSigGen {
  constructor() {
    this.ring = new Int16Array(SHAZAM_FFT_SIZE);
    this.reordered = new Float64Array(SHAZAM_FFT_SIZE);
    this.fftOut = Array.from({ length: SHAZAM_NUM_FFTS }, () => new Float64Array(SHAZAM_FFT_OUT_SIZE));
    this.spread = Array.from({ length: SHAZAM_NUM_FFTS }, () => new Float64Array(SHAZAM_FFT_OUT_SIZE));
    this.peaks = { 0: [], 1: [], 2: [], 3: [] };
    this.ringIdx = 0;
    this.fftIdx = 0;
    this.spreadIdx = 0;
    this.numSpread = 0;
    this.hann = new Float64Array(SHAZAM_FFT_SIZE);
    for (let i = 0; i < SHAZAM_FFT_SIZE; i++) {
      this.hann[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / (SHAZAM_FFT_SIZE - 1)));
    }
  }

  doFFT(chunk) {
    for (let i = 0; i < chunk.length; i++) {
      this.ring[(this.ringIdx + i) % SHAZAM_FFT_SIZE] = chunk[i];
    }
    this.ringIdx = (this.ringIdx + chunk.length) % SHAZAM_FFT_SIZE;
    for (let i = 0; i < SHAZAM_FFT_SIZE; i++) {
      this.reordered[i] = this.ring[(this.ringIdx + i) % SHAZAM_FFT_SIZE] * this.hann[i];
    }
    const { real, imag } = shazamFFT(this.reordered);
    const out = this.fftOut[this.fftIdx];
    const divisor = 1 << 17;
    for (let i = 0; i < SHAZAM_FFT_OUT_SIZE; i++) {
      const mag = (real[i] * real[i] + imag[i] * imag[i]) / divisor;
      out[i] = Math.max(mag, 1e-10);
    }
    this.fftIdx = (this.fftIdx + 1) % SHAZAM_NUM_FFTS;
  }

  doPeakSpreading() {
    const last = this.fftOut[(this.fftIdx - 1 + SHAZAM_NUM_FFTS) % SHAZAM_NUM_FFTS];
    const sp = new Float64Array(SHAZAM_FFT_OUT_SIZE);
    for (let i = 0; i < SHAZAM_FFT_OUT_SIZE - 3; i++) {
      sp[i] = Math.max(last[i], Math.max(last[i + 1], last[i + 2]));
    }
    sp[SHAZAM_FFT_OUT_SIZE - 3] = last[SHAZAM_FFT_OUT_SIZE - 3];
    sp[SHAZAM_FFT_OUT_SIZE - 2] = last[SHAZAM_FFT_OUT_SIZE - 2];
    sp[SHAZAM_FFT_OUT_SIZE - 1] = last[SHAZAM_FFT_OUT_SIZE - 1];

    let prev = sp;
    for (const off of [-1, -3, -6]) {
      const pos = (this.spreadIdx + off + SHAZAM_NUM_FFTS) % SHAZAM_NUM_FFTS;
      const cur = this.spread[pos];
      for (let j = 0; j < SHAZAM_FFT_OUT_SIZE; j++) {
        if (prev[j] > cur[j]) {
          cur[j] = prev[j];
        }
      }
      prev = cur;
    }
    this.spread[this.spreadIdx] = sp;
    this.spreadIdx = (this.spreadIdx + 1) % SHAZAM_NUM_FFTS;
  }

  doPeakRecognition() {
    const minus46 = this.fftOut[(this.fftIdx - 46 + SHAZAM_NUM_FFTS) % SHAZAM_NUM_FFTS];
    const minus49 = this.spread[(this.spreadIdx - 49 + SHAZAM_NUM_FFTS) % SHAZAM_NUM_FFTS];
    for (let bin = 10; bin <= 1014; bin++) {
      if (minus46[bin] < SHAZAM_MIN_PEAK_MAG || minus46[bin] < minus49[bin - 1]) {
        continue;
      }
      let maxN = 0.0;
      for (const off of [-10, -7, -4, -3, 1, 2, 5, 8]) {
        const idx = bin + off;
        if (idx >= 0 && idx < SHAZAM_FFT_OUT_SIZE) {
          maxN = Math.max(maxN, minus49[idx]);
        }
      }
      if (minus46[bin] <= maxN) continue;

      let maxOther = maxN;
      for (const off of [-53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249]) {
        const other = this.spread[(this.spreadIdx + off + SHAZAM_NUM_FFTS) % SHAZAM_NUM_FFTS];
        if (bin - 1 >= 0 && bin - 1 < SHAZAM_FFT_OUT_SIZE) {
          maxOther = Math.max(maxOther, other[bin - 1]);
        }
      }
      if (minus46[bin] <= maxOther) continue;

      const mag = Math.log(Math.max(SHAZAM_MIN_PEAK_MAG, minus46[bin])) * 1477.4 + 6144.0;
      const magBefore = Math.log(Math.max(SHAZAM_MIN_PEAK_MAG, minus46[bin - 1])) * 1477.4 + 6144.0;
      const magAfter = Math.log(Math.max(SHAZAM_MIN_PEAK_MAG, minus46[bin + 1])) * 1477.4 + 6144.0;
      const var1 = mag * 2.0 - magBefore - magAfter;
      if (var1 <= 0) continue;

      const var2 = (magAfter - magBefore) * 32.0 / var1;
      const binCorr = Math.floor(bin * 64 + var2 + 0.5) & 0xFFFF;
      const hz = binCorr * (16000.0 / 2.0 / 1024.0 / 64.0);

      let band;
      if (hz > 250 && hz < 520) band = 0;
      else if (hz >= 520 && hz < 1450) band = 1;
      else if (hz >= 1450 && hz < 3500) band = 2;
      else if (hz >= 3500 && hz <= 5500) band = 3;
      else continue;

      if (band === 3) continue;

      this.peaks[band].push({
        passNumber: this.numSpread - 46,
        magnitude: Math.floor(mag) & 0xFFFF,
        freqBin: binCorr
      });
    }
  }
}

function shazamSignatureURI(samples) {
  const maxSamples = SHAZAM_MAX_SECONDS * SHAZAM_SAMPLE_RATE;
  let targetSamples = samples;
  if (targetSamples.length > maxSamples) {
    targetSamples = targetSamples.subarray(0, maxSamples);
  }

  const gen = new ShazamSigGen();
  for (let i = 0; i + 128 <= targetSamples.length; i += 128) {
    gen.doFFT(targetSamples.subarray(i, i + 128));
    gen.doPeakSpreading();
    gen.numSpread++;
    if (gen.numSpread >= 46) {
      gen.doPeakRecognition();
    }
  }

  const contentBuffers = [];
  for (let band = 0; band <= 2; band++) {
    const bandPeaks = gen.peaks[band] || [];
    const pb = [];
    let pass = 0;
    for (const p of bandPeaks) {
      if (p.passNumber - pass >= 255) {
        pb.push(Buffer.from([0xFF]));
        const pNumBuf = Buffer.alloc(4);
        pNumBuf.writeUInt32LE(p.passNumber, 0);
        pb.push(pNumBuf);
        pass = p.passNumber;
      }
      pb.push(Buffer.from([p.passNumber - pass]));
      const magBin = Buffer.alloc(4);
      magBin.writeUInt16LE(p.magnitude, 0);
      magBin.writeUInt16LE(p.freqBin, 2);
      pb.push(magBin);
      pass = p.passNumber;
    }
    const peakBytes = Buffer.concat(pb);
    const bandHdr = Buffer.alloc(8);
    bandHdr.writeUInt32LE(0x60030040 + band, 0);
    bandHdr.writeUInt32LE(peakBytes.length, 4);
    contentBuffers.push(bandHdr, peakBytes);
    const padLen = (4 - (peakBytes.length % 4)) % 4;
    if (padLen > 0) {
      contentBuffers.push(Buffer.alloc(padLen));
    }
  }

  const contents = Buffer.concat(contentBuffers);
  const sizeMinusHeader = contents.length + 8;

  const hdr = Buffer.alloc(48);
  hdr.writeUInt32LE(SHAZAM_MAGIC1, 0);
  hdr.writeUInt32LE(0, 4);
  hdr.writeUInt32LE(sizeMinusHeader, 8);
  hdr.writeUInt32LE(SHAZAM_MAGIC2, 12);
  hdr.writeUInt32LE(3 << 27, 28);
  hdr.writeUInt32LE(targetSamples.length + Math.floor(16000 * 0.24), 40);
  hdr.writeUInt32LE(SHAZAM_FIXED_VALUE, 44);

  const full = Buffer.concat([
    hdr,
    Buffer.from([0x00, 0x00, 0x00, 0x40]),
    (() => { const b = Buffer.alloc(4); b.writeUInt32LE(sizeMinusHeader, 0); return b; })(),
    contents
  ]);

  const crc = crc32(full.subarray(8));
  full.writeUInt32LE(crc, 4);

  const samplems = Math.floor((targetSamples.length / SHAZAM_SAMPLE_RATE) * 1000);
  return {
    uri: 'data:audio/vnd.shazam.sig;base64,' + full.toString('base64'),
    samplems
  };
}

function decodeAudioPCM16K(audioBuffer) {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', [
      '-v', 'error',
      '-i', 'pipe:0',
      '-vn',
      '-f', 's16le',
      '-acodec', 'pcm_s16le',
      '-ar', '16000',
      '-ac', '1',
      'pipe:1'
    ]);

    const chunks = [];
    ff.stdout.on('data', (d) => chunks.push(d));
    let stderr = '';
    ff.stderr.on('data', (d) => { stderr += d.toString(); });
    ff.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`ffmpeg decode failed (code ${code}): ${stderr}`));
      }
      const raw = Buffer.concat(chunks);
      if (raw.length < 32000) {
        return reject(new Error('Audio terlalu pendek (< 1 detik).'));
      }
      const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
      resolve(samples);
    });
    ff.on('error', reject);
    ff.stdin.end(audioBuffer);
  });
}

export class ShazamService {
  /**
   * Mengenali lagu dari URL audio atau Buffer
   */
  static async recognize(input) {
    let audioBuffer;

    if (Buffer.isBuffer(input)) {
      audioBuffer = input;
    } else if (typeof input === 'string') {
      const trimmed = input.trim();
      if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
        throw new Error('Input harus berupa URL audio publik yang valid.');
      }
      const res = await fetch(trimmed, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) {
        throw new Error(`Gagal mengunduh audio input: HTTP ${res.status}`);
      }
      const ab = await res.arrayBuffer();
      audioBuffer = Buffer.from(ab);
    } else {
      throw new Error('Input tidak valid (URL atau audio Buffer diperlukan).');
    }

    const samples = await decodeAudioPCM16K(audioBuffer);
    const { uri, samplems } = shazamSignatureURI(samples);

    const uuid1 = crypto.randomUUID().toUpperCase();
    const uuid2 = crypto.randomUUID().toLowerCase();
    const discoveryUrl = `https://amp.shazam.com/discovery/v5/id-ID/ID/${uuid1}/${uuid2}?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3`;

    const payload = {
      timezone: 'Asia/Jakarta',
      signature: { uri, samplems },
      timestamp: Date.now(),
      context: {},
      geolocation: {}
    };

    const res = await fetch(discoveryUrl, {
      method: 'POST',
      headers: {
        'User-Agent': SHAZAM_UA,
        'X-Shazam-Platform': 'IPHONE',
        'X-Shazam-AppVersion': '14.1.0',
        'Accept': 'application/json',
        'Content-Language': 'id_ID',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000)
    });

    if (res.status === 404) {
      return {
        success: false,
        error: 'Lagu tidak dikenali atau tidak ditemukan di database Shazam.',
        code: 'NOT_FOUND'
      };
    }

    if (!res.ok) {
      throw new Error(`Shazam discovery HTTP ${res.status}`);
    }

    const json = await res.json();
    const track = json.track;
    if (!track) {
      return {
        success: false,
        error: 'Lagu tidak ditemukan di database Shazam.',
        code: 'NOT_FOUND'
      };
    }

    let album = '';
    let label = '';
    let releaseYear = '';
    let lyrics = '';

    (track.sections || []).forEach((sec) => {
      if (sec.type === 'SONG') {
        (sec.metadata || []).forEach((m) => {
          const t = (m.title || '').toLowerCase();
          if (t === 'album') album = m.text;
          if (t === 'label') label = m.text;
          if (t === 'released' || t === 'dirilis') releaseYear = m.text;
        });
      }
      if (sec.type === 'LYRICS' && Array.isArray(sec.text)) {
        lyrics = sec.text.join('\n');
      }
    });

    let appleUrl = '';
    let spotifyUrl = '';
    if (track.hub?.options?.[0]?.actions?.[0]?.uri) {
      appleUrl = track.hub.options[0].actions[0].uri;
    }
    (track.hub?.providers || []).forEach((p) => {
      if (p.type?.toLowerCase() === 'spotify' && p.actions?.[0]?.uri) {
        spotifyUrl = p.actions[0].uri;
      }
    });

    return {
      success: true,
      data: {
        id: track.key,
        title: track.title || 'Unknown Title',
        artist: track.subtitle || 'Unknown Artist',
        album: album || '',
        label: label || '',
        release_year: releaseYear || '',
        genre: track.genres?.primary || '',
        cover: track.images?.coverarthq || track.images?.coverart || '',
        share_url: track.share?.href || '',
        apple_music_url: appleUrl || track.url || '',
        spotify_uri: spotifyUrl || '',
        has_lyrics: Boolean(lyrics),
        lyrics: lyrics || null
      }
    };
  }
}
