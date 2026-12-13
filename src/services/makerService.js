/**
 * Maker Service: Brat & Sticker Meme (Smeme) Generator
 * 100% Local Canvas Rendering via @napi-rs/canvas
 * No external API dependencies (No Litterbox, No Memegen, No Third-party APIs)
 */

import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { mediaCache } from '../utils/quickCache.js';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const FONTS_DIR = path.resolve('fonts');
const FONT_DEFS = [
  { name: 'Arial Narrow', file: 'arialn.ttf', url: 'https://files.catbox.moe/wyb9za.TTF' },
  { name: 'Arial Narrow Bold', file: 'arialnb.ttf', url: 'https://files.catbox.moe/wrgbt3.TTF' },
  { name: 'Impact', file: 'impact.ttf', url: 'https://files.catbox.moe/05ivrz.ttf' },
  { name: 'Bebas Neue', file: 'bebasneue.ttf', url: 'https://raw.githubusercontent.com/dharmatype/Bebas-Neue/master/fonts/BebasNeue(2018)ByDhamraType/ttf/BebasNeue-Regular.ttf' },
  { name: 'Arial Black', file: 'ariblk.ttf', url: 'https://raw.githubusercontent.com/zanjie1999/windows-fonts/main/ariblk.ttf' },
  { name: 'Noto Color Emoji', file: 'NotoColorEmoji.ttf', url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/notocoloremoji/NotoColorEmoji-Regular.ttf' }
];

let fontsLoaded = false;
async function ensureFonts() {
  if (fontsLoaded) return;
  try {
    await fs.mkdir(FONTS_DIR, { recursive: true });
    for (const f of FONT_DEFS) {
      const filePath = path.join(FONTS_DIR, f.file);
      if (!fsSync.existsSync(filePath)) {
        console.log(`[FontLoader] Downloading font ${f.name}...`);
        const res = await fetch(f.url);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          await fs.writeFile(filePath, buf);
          GlobalFonts.registerFromPath(filePath, f.name);
          console.log(`[FontLoader] Registered ${f.name}`);
        }
      } else {
        GlobalFonts.registerFromPath(filePath, f.name);
      }
    }
    fontsLoaded = true;
  } catch (err) {
    console.warn('[FontLoader] Failed to register fonts:', err.message);
  }
}
ensureFonts();

const BRAT_CONFIG_PATH = path.resolve('brat-config.json');

const DEFAULT_BRAT_CONFIG = {
  canvas: {
    width: 512,
    height: 512,
    backgroundColor: '#ffffff'
  },
  typography: {
    fontFamily: "'Arial Narrow', 'Noto Color Emoji', Arial, sans-serif",
    fontWeight: '400',
    baseFontSize: 76,
    autoScale: true,
    minFontSize: 24,
    maxFontSize: 115,
    lineHeight: 1.10,
    letterSpacing: '-0.5px',
    wordSpacing: '0px'
  },
  layout: {
    textAlign: 'left',
    verticalAlign: 'top',
    maxCharsPerLine: 13,
    paddingX: 45,
    offsetY: 0
  },
  aesthetic: {
    textColor: '#000000',
    blur: 2
  }
};

let currentBratConfig = { ...DEFAULT_BRAT_CONFIG };

// Load config from disk on startup if exists
try {
  if (fsSync.existsSync(BRAT_CONFIG_PATH)) {
    const raw = fsSync.readFileSync(BRAT_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    currentBratConfig = {
      canvas: { ...DEFAULT_BRAT_CONFIG.canvas, ...parsed.canvas },
      typography: { ...DEFAULT_BRAT_CONFIG.typography, ...parsed.typography },
      layout: { ...DEFAULT_BRAT_CONFIG.layout, ...parsed.layout },
      aesthetic: { ...DEFAULT_BRAT_CONFIG.aesthetic, ...parsed.aesthetic }
    };
  }
} catch (e) {
  console.warn('Could not load brat-config.json, using default:', e.message);
}

const SMEME_CONFIG_PATH = path.resolve('smeme-config.json');

const DEFAULT_SMEME_CONFIG = {
  canvas: {
    width: 512,
    height: 512
  },
  typography: {
    fontFamily: "Impact, 'Noto Color Emoji'",
    fontWeight: '900',
    fontSize: 46,
    autoScale: true,
    letterSpacing: '0px',
    wordSpacing: '0px',
    textTransform: 'uppercase'
  },
  styling: {
    textColor: '#ffffff',
    strokeColor: '#000000',
    strokeWidth: 6
  },
  layout: {
    textAlign: 'center',
    marginTop: 20,
    marginBottom: 20
  }
};

let currentSmemeConfig = { ...DEFAULT_SMEME_CONFIG };

// Load smeme config from disk on startup if exists
try {
  if (fsSync.existsSync(SMEME_CONFIG_PATH)) {
    const raw = fsSync.readFileSync(SMEME_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    currentSmemeConfig = {
      canvas: { ...DEFAULT_SMEME_CONFIG.canvas, ...(parsed.canvas || {}) },
      typography: { ...DEFAULT_SMEME_CONFIG.typography, ...(parsed.typography || {}) },
      styling: { ...DEFAULT_SMEME_CONFIG.styling, ...(parsed.styling || {}) },
      layout: { ...DEFAULT_SMEME_CONFIG.layout, ...(parsed.layout || {}) }
    };
  }
} catch (e) {
  console.warn('Could not load smeme-config.json, using default:', e.message);
}

const graphemeSegmenter = new Intl.Segmenter('id', { granularity: 'grapheme' });
function getGraphemeCount(str) {
  let count = 0;
  for (const _ of graphemeSegmenter.segment(str)) count++;
  return count;
}
function getGraphemes(str) {
  return [...graphemeSegmenter.segment(str)].map(s => s.segment);
}

/**
 * Helper untuk memecah teks ke beberapa baris dengan dukungan batas karakter per baris dan tanda '-'
 */
function wrapText(ctx, text, maxWidth, allowHyphen = true, maxCharsPerLine = 13) {
  const paragraphs = text.split('\n');
  const lines = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }

    let currentLine = '';

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      const testLineChars = maxCharsPerLine > 0 ? getGraphemeCount(testLine) : 0;
      const exceedsChars = maxCharsPerLine > 0 && testLineChars > maxCharsPerLine;
      const exceedsWidth = ctx.measureText(testLine).width > maxWidth;

      if (!exceedsChars && !exceedsWidth) {
        currentLine = testLine;
        continue;
      }

      if (currentLine) {
        const wordChars = maxCharsPerLine > 0 ? getGraphemeCount(word) : 0;
        const singleExceedsChars = maxCharsPerLine > 0 && wordChars > maxCharsPerLine;
        const singleExceedsWidth = ctx.measureText(word).width > maxWidth;

        if (!singleExceedsChars && !singleExceedsWidth) {
          lines.push(currentLine);
          currentLine = word;
          continue;
        } else {
          lines.push(currentLine);
          currentLine = '';
        }
      }

      if (allowHyphen) {
        let remaining = word;
        while (remaining.length > 0) {
          const remChars = maxCharsPerLine > 0 ? getGraphemeCount(remaining) : 0;
          const remExceedsChars = maxCharsPerLine > 0 && remChars > maxCharsPerLine;
          const remExceedsWidth = ctx.measureText(remaining).width > maxWidth;

          if (!remExceedsChars && !remExceedsWidth) {
            currentLine = remaining;
            break;
          }

          const graphemes = getGraphemes(remaining);
          let maxAllowedCut = graphemes.length - 1;
          if (maxCharsPerLine > 1) {
            maxAllowedCut = Math.min(maxAllowedCut, maxCharsPerLine - 1);
          }

          let cutIdx = 1;
          for (let i = 1; i <= maxAllowedCut; i++) {
            const chunk = graphemes.slice(0, i).join('') + '-';
            if (ctx.measureText(chunk).width <= maxWidth) {
              cutIdx = i;
            } else {
              break;
            }
          }

          cutIdx = Math.max(1, cutIdx);
          lines.push(graphemes.slice(0, cutIdx).join('') + '-');
          remaining = graphemes.slice(cutIdx).join('');
        }
      } else {
        lines.push(word);
        currentLine = '';
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines.length ? lines : [''];
}

/**
 * Mathematical 2D Separable Gaussian Blur
 * Menghasilkan blur Gaussian sejati yang halus dan presisi, 100% identik antara browser preview dan output bot.
 */
function applyGaussianBlur(ctx, width, height, radius) {
  if (!radius || radius <= 0) return;
  const sigma = Number(radius);
  const kSize = Math.min(Math.ceil(sigma * 2.5), 18);
  if (kSize <= 0) return;

  // Precompute 1D Gaussian kernel
  const kernel = new Float32Array(kSize * 2 + 1);
  let kernelSum = 0;
  for (let i = -kSize; i <= kSize; i++) {
    const val = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + kSize] = val;
    kernelSum += val;
  }
  for (let i = 0; i < kernel.length; i++) {
    kernel[i] /= kernelSum;
  }

  const imgData = ctx.getImageData(0, 0, width, height);
  const src = imgData.data;
  const temp = new Uint8ClampedArray(src.length);

  // Pass 1: Horizontal Gaussian Blur (src -> temp)
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -kSize; k <= kSize; k++) {
        let px = x + k;
        if (px < 0) px = 0;
        else if (px >= width) px = width - 1;
        const weight = kernel[k + kSize];
        const idx = rowOffset + (px * 4);
        r += src[idx] * weight;
        g += src[idx + 1] * weight;
        b += src[idx + 2] * weight;
        a += src[idx + 3] * weight;
      }
      const outIdx = rowOffset + (x * 4);
      temp[outIdx] = r;
      temp[outIdx + 1] = g;
      temp[outIdx + 2] = b;
      temp[outIdx + 3] = a;
    }
  }

  // Pass 2: Vertical Gaussian Blur (temp -> src)
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -kSize; k <= kSize; k++) {
        let py = y + k;
        if (py < 0) py = 0;
        else if (py >= height) py = height - 1;
        const weight = kernel[k + kSize];
        const idx = (py * width + x) * 4;
        r += temp[idx] * weight;
        g += temp[idx + 1] * weight;
        b += temp[idx + 2] * weight;
        a += temp[idx + 3] * weight;
      }
      const outIdx = (y * width + x) * 4;
      src[outIdx] = r;
      src[outIdx + 1] = g;
      src[outIdx + 2] = b;
      src[outIdx + 3] = a;
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Helper untuk memotong teks baris utuh sesuai jumlah kata yang sudah muncul
 */
function getProgressiveLines(fullLines, wordCount) {
  let wordsLeft = wordCount;
  const result = [];
  for (const line of fullLines) {
    if (wordsLeft <= 0) break;
    const lineWords = line.split(/\s+/).filter(Boolean);
    if (lineWords.length <= wordsLeft) {
      result.push(line);
      wordsLeft -= lineWords.length;
    } else {
      result.push(lineWords.slice(0, wordsLeft).join(' '));
      wordsLeft = 0;
      break;
    }
  }
  return result;
}

export class MakerService {
  /**
   * Get Current Active Brat Configuration
   */
  /**
   * Get Current Active Brat Configuration (dengan helper flat untuk kemudahan akses)
   */
  static getBratConfig() {
    return {
      ...currentBratConfig,
      // Helper flat compatibility
      bgColor: currentBratConfig.canvas.backgroundColor,
      textColor: currentBratConfig.aesthetic.textColor,
      blurRadius: currentBratConfig.aesthetic.blur,
      fontFamily: currentBratConfig.typography.fontFamily,
      fontWeight: currentBratConfig.typography.fontWeight,
      manualFontSize: currentBratConfig.typography.baseFontSize,
      autoScale: currentBratConfig.typography.autoScale,
      allowHyphen: currentBratConfig.typography.hyphenateLongWords,
      minFontSize: currentBratConfig.typography.minFontSize,
      maxFontSize: currentBratConfig.typography.maxFontSize,
      lineHeightMultiplier: currentBratConfig.typography.lineHeight,
      letterSpacing: parseFloat(currentBratConfig.typography.letterSpacing) || 0,
      wordSpacing: parseFloat(currentBratConfig.typography.wordSpacing) || 0,
      align: currentBratConfig.layout.textAlign,
      vAlign: currentBratConfig.layout.verticalAlign,
      maxCharsPerLine: currentBratConfig.layout.maxCharsPerLine,
      paddingX: currentBratConfig.layout.paddingX,
      offsetY: currentBratConfig.layout.offsetY
    };
  }

  /**
   * Get Current Active Smeme Configuration (dengan helper flat)
   */
  static getSmemeConfig() {
    return {
      ...currentSmemeConfig,
      // Helper flat compatibility
      fontFamily: currentSmemeConfig.typography.fontFamily,
      autoFont: currentSmemeConfig.typography.autoScale,
      fontSize: currentSmemeConfig.typography.fontSize,
      strokeWidth: currentSmemeConfig.styling.strokeWidth,
      letterSpacing: parseFloat(currentSmemeConfig.typography.letterSpacing) || 0,
      wordSpacing: parseFloat(currentSmemeConfig.typography.wordSpacing) || 0,
      align: currentSmemeConfig.layout.textAlign,
      textColor: currentSmemeConfig.styling.textColor,
      strokeColor: currentSmemeConfig.styling.strokeColor,
      marginTop: currentSmemeConfig.layout.marginTop,
      marginBottom: currentSmemeConfig.layout.marginBottom
    };
  }

  /**
   * Save & Update Smeme Configuration dynamically
   * Menerima format NESTED maupun FLAT dari Maker Studio
   * @param {Object} newConfig
   */
  static async setSmemeConfig(newConfig) {
    if (!newConfig || typeof newConfig !== 'object') {
      throw new Error('Konfigurasi tidak valid');
    }

    const normalized = {
      canvas: {
        width: Number(newConfig.width || newConfig.canvas?.width || currentSmemeConfig.canvas.width || 512),
        height: Number(newConfig.height || newConfig.canvas?.height || currentSmemeConfig.canvas.height || 512)
      },
      typography: {
        fontFamily: newConfig.fontFamily || newConfig.typography?.fontFamily || currentSmemeConfig.typography.fontFamily || 'Impact',
        fontWeight: String(newConfig.fontWeight || newConfig.typography?.fontWeight || currentSmemeConfig.typography.fontWeight || '900'),
        fontSize: Number(newConfig.fontSize || newConfig.typography?.fontSize || currentSmemeConfig.typography.fontSize || 46),
        autoScale: typeof newConfig.autoFont === 'boolean' ? newConfig.autoFont : (typeof newConfig.autoScale === 'boolean' ? newConfig.autoScale : (newConfig.typography?.autoScale ?? currentSmemeConfig.typography.autoScale ?? true)),
        letterSpacing: typeof newConfig.letterSpacing === 'number' ? `${newConfig.letterSpacing}px` : (newConfig.letterSpacing || newConfig.typography?.letterSpacing || '0px'),
        wordSpacing: typeof newConfig.wordSpacing === 'number' ? `${newConfig.wordSpacing}px` : (newConfig.wordSpacing || newConfig.typography?.wordSpacing || '0px'),
        textTransform: newConfig.textTransform || newConfig.typography?.textTransform || currentSmemeConfig.typography.textTransform || 'uppercase'
      },
      styling: {
        textColor: newConfig.textColor || newConfig.styling?.textColor || currentSmemeConfig.styling.textColor || '#ffffff',
        strokeColor: newConfig.strokeColor || newConfig.styling?.strokeColor || currentSmemeConfig.styling.strokeColor || '#000000',
        strokeWidth: Number(newConfig.strokeWidth !== undefined ? newConfig.strokeWidth : (newConfig.styling?.strokeWidth !== undefined ? newConfig.styling.strokeWidth : currentSmemeConfig.styling.strokeWidth || 6))
      },
      layout: {
        textAlign: newConfig.align || newConfig.textAlign || newConfig.layout?.textAlign || currentSmemeConfig.layout.textAlign || 'center',
        marginTop: Number(newConfig.marginTop !== undefined ? newConfig.marginTop : (newConfig.layout?.marginTop !== undefined ? newConfig.layout.marginTop : currentSmemeConfig.layout.marginTop || 20)),
        marginBottom: Number(newConfig.marginBottom !== undefined ? newConfig.marginBottom : (newConfig.layout?.marginBottom !== undefined ? newConfig.layout.marginBottom : currentSmemeConfig.layout.marginBottom || 20))
      }
    };

    currentSmemeConfig = normalized;

    // Tulis ke disk agar permanen tahan restart
    await fs.writeFile(SMEME_CONFIG_PATH, JSON.stringify(currentSmemeConfig, null, 2), 'utf8');

    // Kosongkan cache media agar konfigurasi baru langsung aktif
    try {
      mediaCache.clear();
    } catch (_) {}

    return this.getSmemeConfig();
  }

  /**
   * Save & Update Brat Configuration dynamically
   * Menerima format NESTED maupun FLAT dari Maker Studio
   * @param {Object} newConfig
   */
  static async setBratConfig(newConfig) {
    if (!newConfig || typeof newConfig !== 'object') {
      throw new Error('Konfigurasi tidak valid');
    }

    const normalized = {
      canvas: {
        width: Number(newConfig.width || newConfig.canvas?.width || currentBratConfig.canvas.width || 512),
        height: Number(newConfig.height || newConfig.canvas?.height || currentBratConfig.canvas.height || 512),
        backgroundColor: newConfig.bgColor || newConfig.backgroundColor || newConfig.canvas?.backgroundColor || currentBratConfig.canvas.backgroundColor || '#8ace00'
      },
      typography: {
        fontFamily: newConfig.fontFamily || newConfig.typography?.fontFamily || currentBratConfig.typography.fontFamily,
        fontWeight: String(newConfig.fontWeight || newConfig.typography?.fontWeight || currentBratConfig.typography.fontWeight || '400'),
        baseFontSize: Number(newConfig.manualFontSize || newConfig.baseFontSize || newConfig.typography?.baseFontSize || currentBratConfig.typography.baseFontSize || 76),
        autoScale: typeof newConfig.autoScale === 'boolean' ? newConfig.autoScale : (newConfig.typography?.autoScale ?? currentBratConfig.typography.autoScale ?? true),
        hyphenateLongWords: typeof newConfig.allowHyphen === 'boolean' ? newConfig.allowHyphen : (newConfig.typography?.hyphenateLongWords ?? currentBratConfig.typography.hyphenateLongWords ?? true),
        minFontSize: Number(newConfig.minFontSize || newConfig.typography?.minFontSize || currentBratConfig.typography.minFontSize || 24),
        maxFontSize: Number(newConfig.maxFontSize || newConfig.typography?.maxFontSize || currentBratConfig.typography.maxFontSize || 120),
        lineHeight: Number(newConfig.lineHeightMultiplier || newConfig.lineHeight || newConfig.typography?.lineHeight || currentBratConfig.typography.lineHeight || 1.10),
        letterSpacing: typeof newConfig.letterSpacing === 'number' ? `${newConfig.letterSpacing}px` : (newConfig.letterSpacing || newConfig.typography?.letterSpacing || '-0.5px'),
        wordSpacing: typeof newConfig.wordSpacing === 'number' ? `${newConfig.wordSpacing}px` : (newConfig.wordSpacing || newConfig.typography?.wordSpacing || '0px')
      },
      layout: {
        textAlign: newConfig.align || newConfig.textAlign || newConfig.layout?.textAlign || currentBratConfig.layout.textAlign || 'left',
        verticalAlign: newConfig.vAlign || newConfig.verticalAlign || newConfig.layout?.verticalAlign || currentBratConfig.layout.verticalAlign || 'middle',
        maxCharsPerLine: Number(newConfig.maxCharsPerLine || newConfig.layout?.maxCharsPerLine || currentBratConfig.layout.maxCharsPerLine || 13),
        paddingX: Number(newConfig.paddingX || newConfig.layout?.paddingX || currentBratConfig.layout.paddingX || 48),
        offsetY: Number(newConfig.offsetY !== undefined ? newConfig.offsetY : (newConfig.layout?.offsetY !== undefined ? newConfig.layout.offsetY : currentBratConfig.layout.offsetY || 0))
      },
      aesthetic: {
        textColor: newConfig.textColor || newConfig.aesthetic?.textColor || currentBratConfig.aesthetic.textColor || '#000000',
        blur: Number(newConfig.blurRadius !== undefined ? newConfig.blurRadius : (newConfig.blur !== undefined ? newConfig.blur : (newConfig.aesthetic?.blur !== undefined ? newConfig.aesthetic.blur : 2)))
      }
    };

    currentBratConfig = normalized;

    // Tulis ke disk agar permanen tahan restart
    await fs.writeFile(BRAT_CONFIG_PATH, JSON.stringify(currentBratConfig, null, 2), 'utf8');

    // Kosongkan cache media stiker brat agar konfigurasi baru langsung terlihat
    try {
      mediaCache.clear();
    } catch (_) {}

    return this.getBratConfig();
  }

  /**
   * Hitung kalkulasi layout teks penuh (font size, lines, koordinat Y, dll)
   * Mendukung opsi overrides dinamis per-request
   */
  static calculateBratLayout(text, customMaxChars = null, overrides = {}) {
    const cfg = currentBratConfig;
    const width = Number(overrides.width || cfg.canvas.width || 512);
    const height = Number(overrides.height || cfg.canvas.height || 512);
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    const cleanText = text.trim();
    const paddingX = Number(overrides.paddingX ?? cfg.layout.paddingX ?? 48);
    const offsetY = Number(overrides.offsetY ?? cfg.layout.offsetY ?? 0);
    const maxWidth = width - (paddingX * 2);
    const maxHeight = height - (paddingX * 1.5);
    const lineHeightMultiplier = Number(overrides.lineHeight || cfg.typography.lineHeight || 1.10);
    const minFontSize = Number(overrides.minFontSize || cfg.typography.minFontSize || 24);
    const maxFontSize = Number(overrides.maxFontSize || cfg.typography.maxFontSize || 120);

    let rawFont = overrides.fontFamily || overrides.font || cfg.typography.fontFamily || "'Arial Narrow', Arial, sans-serif";
    const lowerFont = rawFont.toLowerCase();
    let fontFamily = rawFont;
    if (lowerFont.includes('impact')) {
      fontFamily = 'Impact, "Noto Color Emoji", sans-serif';
    } else if (lowerFont.includes('arial narrow')) {
      fontFamily = '"Arial Narrow", "Noto Color Emoji", sans-serif';
    } else if (!lowerFont.includes('noto color emoji')) {
      fontFamily = `${rawFont}, "Noto Color Emoji", sans-serif`;
    }

    const fontWeight = String(overrides.fontWeight || cfg.typography.fontWeight || '400');
    const maxCharsPerLine = customMaxChars !== null && customMaxChars !== undefined 
      ? Number(customMaxChars) 
      : (overrides.maxChars !== undefined ? Number(overrides.maxChars) : (cfg.layout.maxCharsPerLine ?? 13));

    const textAlign = overrides.align || overrides.textAlign || cfg.layout.textAlign || 'left';
    const verticalAlign = overrides.vAlign || overrides.verticalAlign || cfg.layout.verticalAlign || 'middle';
    const blur = overrides.blur !== undefined && overrides.blur !== null ? Number(overrides.blur) : (cfg.aesthetic.blur ?? 2);
    const textColor = overrides.textColor || overrides.color || cfg.aesthetic.textColor || '#000000';
    const bgColor = overrides.bgColor || overrides.bg || cfg.canvas.backgroundColor || '#8ace00';

    const letterSpacing = overrides.letterSpacing || cfg.typography.letterSpacing;
    if (letterSpacing) {
      try {
        ctx.letterSpacing = typeof letterSpacing === 'number' ? `${letterSpacing}px` : letterSpacing;
      } catch (_) {}
    }
    const wordSpacing = overrides.wordSpacing || cfg.typography.wordSpacing;
    if (wordSpacing) {
      try {
        ctx.wordSpacing = typeof wordSpacing === 'number' ? `${wordSpacing}px` : wordSpacing;
      } catch (_) {}
    }

    const allowHyphen = overrides.allowHyphen !== undefined ? overrides.allowHyphen : (cfg.typography.hyphenateLongWords !== false);
    const autoScale = overrides.autoScale !== undefined ? overrides.autoScale : (cfg.typography.autoScale !== false);
    let fontSize = Number(overrides.fontSize || overrides.manualFontSize || cfg.typography.baseFontSize || 76);
    let lines = [];

    // Auto-scale cerdas berdasarkan teks utuh
    if (autoScale) {
      let low = minFontSize;
      let high = maxFontSize;
      let bestSize = minFontSize;
      ctx.font = `${fontWeight} ${minFontSize}px ${fontFamily}`;
      let bestLines = wrapText(ctx, cleanText, maxWidth, allowHyphen, maxCharsPerLine);

      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        ctx.font = `${fontWeight} ${mid}px ${fontFamily}`;
        const testLines = wrapText(ctx, cleanText, maxWidth, allowHyphen, maxCharsPerLine);
        const totalH = testLines.length * (mid * lineHeightMultiplier);

        let fitsWidth = true;
        for (const l of testLines) {
          if (ctx.measureText(l).width > maxWidth + 2) {
            fitsWidth = false;
            break;
          }
        }

        if (fitsWidth && totalH <= maxHeight) {
          bestSize = mid;
          bestLines = testLines;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      fontSize = Math.max(minFontSize, bestSize);
      lines = bestLines;
    } else {
      ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
      lines = wrapText(ctx, cleanText, maxWidth, allowHyphen, maxCharsPerLine);
    }

    const lineHeight = fontSize * lineHeightMultiplier;
    const totalHeight = lines.length * lineHeight;

    let posX = paddingX;
    if (textAlign === 'center') {
      posX = width / 2;
    } else if (textAlign === 'right') {
      posX = width - paddingX;
    }

    let startY = paddingX + (lineHeight / 2) + offsetY;
    if (verticalAlign === 'middle' || verticalAlign === 'center') {
      startY = (height - totalHeight) / 2 + (lineHeight / 2) + offsetY;
    } else if (verticalAlign === 'bottom') {
      startY = (height - totalHeight) - paddingX + (lineHeight / 2) + offsetY;
    } else if (verticalAlign === 'custom') {
      startY = (height / 2) + offsetY;
    } else {
      startY = paddingX + (lineHeight / 2) + offsetY;
    }

    return {
      cfg,
      width,
      height,
      bgColor,
      fontFamily,
      fontWeight,
      fontSize,
      lineHeight,
      totalHeight,
      posX,
      startY,
      textAlign,
      textColor,
      blur,
      lines
    };
  }

  /**
   * Render Brat Image menggunakan Canvas Lokal
   * Membaca aturan dinamis dari currentBratConfig atau overrides per-request
   * @param {string} text - Teks brat
   * @param {boolean} [isWhiteBg=null] - Overwrite warna background bila disediakan
   * @param {number} [customMaxChars=null] - Overwrite batas karakter per baris bila disediakan
   * @param {Object} [overrides={}] - Overwrite opsi dinamis
   * @returns {Object} - { buffer: Buffer, width, height, fontFamily, bgColor, textColor, blur, lines }
   */
  static renderBratCanvas(text, isWhiteBg = null, customMaxChars = null, overrides = {}) {
    const layout = this.calculateBratLayout(text, customMaxChars, overrides);
    const canvas = createCanvas(layout.width, layout.height);
    const ctx = canvas.getContext('2d');

    // Background Brat:
    let bgColor = overrides.bgColor || overrides.bg || layout.bgColor || layout.cfg.canvas.backgroundColor || '#8ace00';
    if (isWhiteBg === false) {
      bgColor = '#8ace00';
    } else if (isWhiteBg === true) {
      bgColor = '#ffffff';
    }
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, layout.width, layout.height);

    ctx.font = `${layout.fontWeight} ${layout.fontSize}px ${layout.fontFamily}`;
    const letterSpacing = overrides.letterSpacing || layout.cfg.typography.letterSpacing;
    if (letterSpacing) {
      try { ctx.letterSpacing = typeof letterSpacing === 'number' ? `${letterSpacing}px` : letterSpacing; } catch (_) {}
    }
    const wordSpacing = overrides.wordSpacing || layout.cfg.typography.wordSpacing;
    if (wordSpacing) {
      try { ctx.wordSpacing = typeof wordSpacing === 'number' ? `${wordSpacing}px` : wordSpacing; } catch (_) {}
    }
    ctx.fillStyle = layout.textColor;
    ctx.textAlign = layout.textAlign;
    ctx.textBaseline = 'middle';

    let curY = layout.startY;
    for (const line of layout.lines) {
      ctx.fillText(line, layout.posX, curY);
      curY += layout.lineHeight;
    }

    if (layout.blur > 0) {
      applyGaussianBlur(ctx, layout.width, layout.height, layout.blur);
    }

    return {
      buffer: canvas.toBuffer('image/png'),
      width: layout.width,
      height: layout.height,
      bgColor,
      fontFamily: layout.fontFamily,
      textColor: layout.textColor,
      blur: layout.blur,
      lines: layout.lines
    };
  }

  /**
   * Render Brat Video Animasi (Kata per Kata) dengan Layout TERKUNCI
   * Ukuran font, posisi awal teks, dan letak baris dikunci sejak frame 1.
   * @param {string} text - Teks brat
   * @param {number} [customMaxChars=null]
   * @param {Object} [overrides={}]
   * @returns {Promise<Object>} - { buffer: Buffer, width, height, fontFamily, bgColor, textColor, blur, lines }
   */
  static async renderBratVideo(text, customMaxChars = null, overrides = {}) {
    const cleanText = text.trim();
    const layout = this.calculateBratLayout(cleanText, customMaxChars, overrides);
    const words = cleanText.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      return this.renderBratCanvas(cleanText, null, customMaxChars, overrides);
    }

    const bgColor = overrides.bgColor || overrides.bg || layout.bgColor || layout.cfg.canvas.backgroundColor || '#8ace00';
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brat-video-'));

    try {
      const frameBuffers = [];

      // Render kata demi kata dengan layout TERKUNCI
      for (let i = 1; i <= words.length; i++) {
        const frameLines = getProgressiveLines(layout.lines, i);
        const canvas = createCanvas(layout.width, layout.height);
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, layout.width, layout.height);

        ctx.font = `${layout.fontWeight} ${layout.fontSize}px ${layout.fontFamily}`;
        const letterSpacing = overrides.letterSpacing || layout.cfg.typography.letterSpacing;
        if (letterSpacing) {
          try { ctx.letterSpacing = typeof letterSpacing === 'number' ? `${letterSpacing}px` : letterSpacing; } catch (_) {}
        }
        const wordSpacing = overrides.wordSpacing || layout.cfg.typography.wordSpacing;
        if (wordSpacing) {
          try { ctx.wordSpacing = typeof wordSpacing === 'number' ? `${wordSpacing}px` : wordSpacing; } catch (_) {}
        }
        ctx.fillStyle = layout.textColor;
        ctx.textAlign = layout.textAlign;
        ctx.textBaseline = 'middle';

        let curY = layout.startY;
        for (const line of frameLines) {
          ctx.fillText(line, layout.posX, curY);
          curY += layout.lineHeight;
        }

        if (layout.blur > 0) {
          applyGaussianBlur(ctx, layout.width, layout.height, layout.blur);
        }

        frameBuffers.push(canvas.toBuffer('image/png'));
      }

      // Gandakan frame terakhir (3 frame = 1.5 detik kalimat penuh terbaca)
      if (frameBuffers.length > 0) {
        const last = frameBuffers[frameBuffers.length - 1];
        frameBuffers.push(last, last, last);
      }

      // Tulis frame ke folder temp
      for (let i = 0; i < frameBuffers.length; i++) {
        const framePath = path.join(tmpDir, `frame_${String(i).padStart(4, '0')}.png`);
        await fs.writeFile(framePath, frameBuffers[i]);
      }

      const outVideoPath = path.join(tmpDir, 'output.mp4');
      // FFmpeg: 2 frame per detik (0.5s per kata), encode h264 yuv420p
      await execFileAsync('ffmpeg', [
        '-y',
        '-framerate', '2',
        '-i', path.join(tmpDir, 'frame_%04d.png'),
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        outVideoPath
      ]);

      const videoBuffer = await fs.readFile(outVideoPath);
      return {
        buffer: videoBuffer,
        width: layout.width,
        height: layout.height,
        bgColor,
        fontFamily: layout.fontFamily,
        textColor: layout.textColor,
        blur: layout.blur,
        lines: layout.lines
      };
    } finally {
      // Bersihkan temporary directory
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Generate Brat (Image or Video)
   * @param {string} text - Teks brat
   * @param {'image'|'video'} type - Tipe media
   * @param {number} [customMaxChars=null]
   * @param {Object} [overrides={}]
   * @returns {Promise<{ success: boolean, type: string, text: string, buffer: Buffer, contentType: string, width, height, bgColor, textColor, blur, lines }>}
   */
  static async generateBrat(text, type = 'image', customMaxChars = null, overrides = {}) {
    await ensureFonts();
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      throw new Error("Parameter 'text' tidak boleh kosong.");
    }
    if (cleanText.length > 300) {
      throw new Error("Teks terlalu panjang, maksimal 300 karakter.");
    }

    const activeMaxChars = customMaxChars !== null && customMaxChars !== undefined 
      ? Number(customMaxChars) 
      : (overrides.maxChars !== undefined ? Number(overrides.maxChars) : (currentBratConfig.layout.maxCharsPerLine ?? 13));

    const isVideo = (type === 'video' || type === 'vid');
    const mediaType = isVideo ? 'video' : 'image';

    const activeBgColor = overrides.bgColor || overrides.bg || currentBratConfig.canvas.backgroundColor || '#8ace00';
    const activeTextColor = overrides.textColor || overrides.color || currentBratConfig.aesthetic.textColor || '#000000';
    const activeBlur = overrides.blur !== undefined && overrides.blur !== null ? Number(overrides.blur) : (currentBratConfig.aesthetic.blur ?? 2);
    const activeFont = overrides.font || overrides.fontFamily || currentBratConfig.typography.fontFamily || 'Arial Narrow';
    const activeAlign = overrides.align || overrides.textAlign || currentBratConfig.layout.textAlign || 'left';
    const activeVAlign = overrides.vAlign || overrides.verticalAlign || currentBratConfig.layout.verticalAlign || 'middle';

    const configHash = `${activeBgColor}_${activeBlur}_${activeTextColor}_${activeFont}_${activeMaxChars}_${activeAlign}_${activeVAlign}`;
    const cacheKey = `brat:local:${mediaType}:${cleanText}:${configHash}`;

    const cached = mediaCache.get(cacheKey);
    if (cached) {
      return { ...cached, fromCache: true };
    }

    let rendered;
    let contentType;

    if (isVideo) {
      rendered = await this.renderBratVideo(cleanText, activeMaxChars, overrides);
      contentType = 'video/mp4';
    } else {
      rendered = this.renderBratCanvas(cleanText, null, activeMaxChars, overrides);
      contentType = 'image/png';
    }

    const result = {
      success: true,
      platform: 'brat',
      type: mediaType,
      text: cleanText,
      buffer: rendered.buffer,
      contentType,
      width: rendered.width,
      height: rendered.height,
      bgColor: rendered.bgColor,
      fontFamily: rendered.fontFamily,
      textColor: rendered.textColor,
      blur: rendered.blur,
      lines: rendered.lines,
      linesCount: rendered.lines ? rendered.lines.length : 1
    };

    mediaCache.set(cacheKey, result, 1800); // 30 menit
    return result;
  }

  /**
   * Render Sticker Meme (Smeme) menggunakan Canvas Lokal
   * @param {Object} options
   * @param {string} [options.imageUrl] - URL gambar latar
   * @param {string} [options.imageBase64] - Gambar format base64
   * @param {string} [options.top] - Teks atas
   * @param {string} [options.bottom] - Teks bawah
   * @param {string} [options.font] - Pilihan font
   * @param {Object} [options.overrides={}] - Opsi override dinamis
   * @returns {Promise<{ success: boolean, top: string, bottom: string, buffer: Buffer, contentType: string, width, height, textColor, strokeColor, strokeWidth, fontFamily }>}
   */
  static async generateSmeme({ imageUrl, imageBase64, top = '', bottom = '', font = null, overrides = {} }) {
    await ensureFonts();

    let imageBuffer = null;

    if (imageBase64) {
      const cleanBase64 = imageBase64.replace(/^data:image\/\w+;base64,/, '');
      imageBuffer = Buffer.from(cleanBase64, 'base64');
    } else if (imageUrl) {
      const res = await fetch(imageUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        },
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) {
        throw new Error(`Gagal mengunduh gambar latar: HTTP ${res.status}`);
      }
      const arrayBuf = await res.arrayBuffer();
      imageBuffer = Buffer.from(arrayBuf);
    }

    if (!imageBuffer || imageBuffer.length === 0) {
      throw new Error("Parameter 'imageUrl' atau 'imageBase64' yang valid wajib disertakan.");
    }

    let topText = String(top || '').trim();
    let bottomText = String(bottom || '').trim();
    if (!topText && !bottomText) {
      throw new Error("Minimal salah satu dari teks 'top' atau 'bottom' harus diisi.");
    }
    if (topText.length > 150 || bottomText.length > 150) {
      throw new Error('Teks terlalu panjang, maksimal 150 karakter per sisi.');
    }

    const cfg = currentSmemeConfig;

    // Apply textTransform if uppercase
    const textTransform = overrides.textTransform || cfg.typography.textTransform || 'uppercase';
    if (textTransform === 'uppercase') {
      topText = topText.toUpperCase();
      bottomText = bottomText.toUpperCase();
    }

    const fontFam = font || overrides.fontFamily || overrides.font || cfg.typography.fontFamily || 'Impact';
    const textColor = overrides.textColor || overrides.color || cfg.styling.textColor || '#ffffff';
    const strokeColor = overrides.strokeColor || overrides.stroke || cfg.styling.strokeColor || '#000000';
    const strokeWidthOverride = overrides.strokeWidth !== undefined ? Number(overrides.strokeWidth) : null;
    const textAlign = overrides.align || overrides.textAlign || cfg.layout.textAlign || 'center';
    const marginTopOverride = overrides.marginTop !== undefined ? Number(overrides.marginTop) : null;
    const marginBottomOverride = overrides.marginBottom !== undefined ? Number(overrides.marginBottom) : null;

    const configHash = `${fontFam}_${cfg.typography.fontSize}_${cfg.typography.autoScale}_${textColor}_${strokeColor}_${strokeWidthOverride ?? cfg.styling.strokeWidth}_${textAlign}_${marginTopOverride ?? cfg.layout.marginTop}_${marginBottomOverride ?? cfg.layout.marginBottom}_${textTransform}`;
    const imgKey = imageUrl || (imageBuffer ? imageBuffer.subarray(0, 64).toString('hex') : topText);
    const cacheKey = `smeme:local:${imgKey}:${topText}:${bottomText}:${configHash}`;

    const cached = mediaCache.get(cacheKey);
    if (cached) {
      return { ...cached, fromCache: true };
    }

    // Load gambar latar ke Canvas
    const img = await loadImage(imageBuffer);
    const width = img.width;
    const height = img.height;

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    // Gambar background asli
    ctx.drawImage(img, 0, 0, width, height);

    // Font size proporsional
    const baseDim = Math.min(width, height);
    let fontSize = 46;
    const autoFont = overrides.autoFont !== undefined ? overrides.autoFont : (overrides.autoScale !== undefined ? overrides.autoScale : cfg.typography.autoScale);
    if (autoFont) {
      fontSize = Math.max(28, Math.floor(baseDim * 0.09));
    } else {
      const rawFontSize = overrides.fontSize || cfg.typography.fontSize || 46;
      fontSize = Math.max(16, Math.round(rawFontSize * (baseDim / 512)));
    }

    // Stroke width
    let strokeWidth = 6;
    if (strokeWidthOverride !== null) {
      strokeWidth = strokeWidthOverride;
    } else if (autoFont) {
      strokeWidth = Math.max(3, Math.floor(fontSize / 7));
    } else {
      strokeWidth = Math.max(1, Math.round((cfg.styling.strokeWidth || 6) * (baseDim / 512)));
    }

    ctx.fillStyle = textColor;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    ctx.textAlign = textAlign;

    let posX = width / 2;
    if (textAlign === 'left') {
      posX = Math.max(15, Math.floor(width * 0.05));
    } else if (textAlign === 'right') {
      posX = width - Math.max(15, Math.floor(width * 0.05));
    }

    const maxTextWidth = width - Math.floor(width * 0.08);
    const lineHeight = fontSize * 1.1;

    // Hitung margin proporsional terhadap height gambar
    const rawMarginTop = marginTopOverride !== null ? marginTopOverride : (cfg.layout.marginTop || 20);
    const rawMarginBottom = marginBottomOverride !== null ? marginBottomOverride : (cfg.layout.marginBottom || 20);
    const marginTop = Math.max(10, Math.round(rawMarginTop * (height / 512)));
    const marginBottom = Math.max(10, Math.round(rawMarginBottom * (height / 512)));

    const fontWeight = overrides.fontWeight || cfg.typography.fontWeight || '900';
    const letterSpacing = overrides.letterSpacing || cfg.typography.letterSpacing;
    if (letterSpacing) {
      try { ctx.letterSpacing = typeof letterSpacing === 'number' ? `${letterSpacing}px` : letterSpacing; } catch (_) {}
    }
    const wordSpacing = overrides.wordSpacing || cfg.typography.wordSpacing;
    if (wordSpacing) {
      try { ctx.wordSpacing = typeof wordSpacing === 'number' ? `${wordSpacing}px` : wordSpacing; } catch (_) {}
    }

    // Render Teks Atas
    if (topText) {
      ctx.font = `${fontWeight} ${fontSize}px ${fontFam}, Impact, Arial Black, "Noto Color Emoji", sans-serif`;
      ctx.textBaseline = 'top';
      const topLines = wrapText(ctx, topText, maxTextWidth, false, 0);
      let y = marginTop;
      for (const line of topLines) {
        if (strokeWidth > 0) ctx.strokeText(line, posX, y);
        ctx.fillText(line, posX, y);
        y += lineHeight;
      }
    }

    // Render Teks Bawah
    if (bottomText) {
      ctx.font = `${fontWeight} ${fontSize}px ${fontFam}, Impact, Arial Black, "Noto Color Emoji", sans-serif`;
      ctx.textBaseline = 'bottom';
      const bottomLines = wrapText(ctx, bottomText, maxTextWidth, false, 0);
      let y = height - marginBottom - ((bottomLines.length - 1) * lineHeight);
      for (const line of bottomLines) {
        if (strokeWidth > 0) ctx.strokeText(line, posX, y);
        ctx.fillText(line, posX, y);
        y += lineHeight;
      }
    }

    const buffer = canvas.toBuffer('image/png');

    const result = {
      success: true,
      platform: 'smeme',
      top: topText,
      bottom: bottomText,
      buffer,
      contentType: 'image/png',
      width,
      height,
      textColor,
      strokeColor,
      strokeWidth,
      fontFamily: fontFam
    };

    mediaCache.set(cacheKey, result, 1800);
    return result;
  }
}
