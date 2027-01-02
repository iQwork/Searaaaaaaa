import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Box,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Footprints,
  Grid2x2,
  LampCeiling,
  Layers,
  Maximize2,
  Minimize2,
  ReceiptText,
  RotateCw,
  Ruler,
  Search,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { fetchBranchPricingSmart } from '../../services/catalogCacheService';
import type {
  BranchRecord,
  ProductPricingRecord,
  ProductRecord,
} from '../../types/commerce';
import {
  calculateCeramicQuantity,
  formatCurrencyAmount,
} from '../../utils/ceramic';
import {
  inferTileGloss,
  parseTileDimensionsCm,
  suggestDefaultSurface,
} from '../../utils/tileDimensions';

/* -------------------------------------------------------------------------- */
/*  Types & Constants                                                          */
/* -------------------------------------------------------------------------- */

type SurfaceId = 'floor' | 'back' | 'right' | 'left' | 'front';
type WallId = 'back' | 'right' | 'left' | 'front';
type PlaceTarget = SurfaceId | 'walls';
type PanelTab = 'tiles' | 'borders' | 'lamp' | 'sun' | 'calc';
type WallHeightRatio = 'half' | 'three_quarter' | 'full';
type BorderSlot = 'bottom' | 'middle' | 'top';

interface RoomDims {
  W: number; // width X (meters)
  L: number; // length Z (meters)
  H: number; // height Y (meters)
}

interface TileItem {
  id: string;
  productId: string | null; // null = custom user-uploaded local photo
  name: string;
  sku: string;
  imageUrl: string;
  widthCm: number;
  heightCm: number;
  dimSource: 'dimensions' | 'carton_area' | 'default' | 'custom';
  gloss: number; // 0..10
  nog?: boolean;
  sqmPerCarton: number;
  piecesPerCarton: number;
  pricePerMeter: number;
  pricePerCarton: number;
  pricePerPiece: number;
  categoryId: string;
  origin: string;
  usage: string;
  surfaceFit: 'floor' | 'wall' | 'both';
  productRef: ProductRecord | null;
}

interface BorderTextureData {
  name: string;
  imgDataUrl: string;
  canvas: HTMLCanvasElement;
}

interface WallBorderConfig {
  bottom: BorderTextureData | null;
  middle: BorderTextureData | null;
  top: BorderTextureData | null;
  size: number; // exact height in meters (0.03..0.40)
  pieceWidthM: number; // exact single border piece length in meters (0.10..2.50)
}

const SURFACE_NAMES: Record<SurfaceId, string> = {
  floor: 'الأرضية (الكاشي)',
  back: 'الضلع الأمامي',
  right: 'الضلع الأيمن',
  left: 'الضلع الأيسر',
  front: 'الضلع الخلفي',
};

const HEIGHT_OPTIONS: Array<{ id: WallHeightRatio; label: string; sub: string; factor: number }> = [
  { id: 'half', label: 'نصف', sub: '50%', factor: 0.5 },
  { id: 'three_quarter', label: 'ثلاث أرباع', sub: '75%', factor: 0.75 },
  { id: 'full', label: 'كامل', sub: '100%', factor: 1.0 },
];

const BORDER_SLOT_LABELS: Record<BorderSlot, string> = {
  bottom: 'أرضية (سفلية)',
  middle: 'منتصف السيراميك',
  top: 'فوق السيراميك',
};

const ORDER: Array<SurfaceId | 'ceil'> = ['floor', 'ceil', 'left', 'right', 'back', 'front'];
const WALLS: WallId[] = ['left', 'right', 'back', 'front'];

const VS_SOURCE = `#version 300 es
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0, 1);
}`;

// Exact literal-meter ray-casted room shader:
// - Floor tiles use exact [tw/100, th/100] m against room W x L
// - Wall tiles are anchored from the FLOOR UP (uv.y = p.y) using exact [tw/100, th/100] m
// - Supports 3 independent decorative borders per wall simultaneously:
//   bottom (baseboard / أرضية), middle (منتصف السيراميك), and top (فوق السيراميك)
const FS_SOURCE = `#version 300 es
precision highp float;
out vec4 O;
uniform vec2 res, sz[6];
uniform float k, pow_, wm, sp, day, selv, gloss[6], grout[6], rot[6];
uniform vec3 R, eyeP, F, Rt, U, S, paint, lampP, col[6];
uniform int has, lamp, son, wi;
uniform sampler2D t0, t1, t2, t3, t4, t5;
uniform sampler2D bBot, bMid, bTop;
uniform sampler2D tc;
uniform float wh[6], bhBot[6], bhMid[6], bhTop[6];
uniform float bwBot[6], bwMid[6], bwTop[6];
uniform int painted_;

float y0, y1, z0, z1;

float glass(float y, float z) {
  float e = .006;
  return smoothstep(y0 - e, y0 + e, y)
       * smoothstep(y1 + e, y1 - e, y)
       * smoothstep(z0 - e, z0 + e, z)
       * smoothstep(z1 + e, z1 - e, z)
       * smoothstep(.022, .03, abs(y - (y0 + y1) * .5))
       * smoothstep(.022, .03, abs(z - (z0 + z1) * .5));
}

vec3 locD(vec3 v) {
  if (wi == 1) return vec3(-v.x, v.y, -v.z);
  if (wi == 2) return vec3(-v.z, v.y, v.x);
  if (wi == 3) return vec3(v.z, v.y, -v.x);
  return v;
}

vec3 loc(vec3 q) {
  vec3 o = vec3(0);
  if (wi == 1) o = vec3(R.x, 0, R.z);
  if (wi == 2) o = vec3(R.z, 0, 0);
  if (wi == 3) o = vec3(0, 0, R.x);
  return locD(q) + o;
}

float lit(vec3 p) {
  float t = p.x / -S.x;
  return glass(p.y + S.y * t, p.z + S.z * t);
}

vec3 tx(int i, vec2 u, float l) {
  if (i == 0) return textureLod(t0, u, l).rgb;
  if (i == 1) return textureLod(t1, u, l).rgb;
  if (i == 2) return textureLod(t2, u, l).rgb;
  if (i == 3) return textureLod(t3, u, l).rgb;
  if (i == 4) return textureLod(t4, u, l).rgb;
  return textureLod(t5, u, l).rgb;
}

vec3 sampleBot(int i, vec2 q) {
  float row = float(i - 2);
  return texture(bBot, vec2(q.x, (row + clamp(q.y, .01, .99)) * .25)).rgb;
}

vec3 sampleMid(int i, vec2 q) {
  float row = float(i - 2);
  return texture(bMid, vec2(q.x, (row + clamp(q.y, .01, .99)) * .25)).rgb;
}

vec3 sampleTop(int i, vec2 q) {
  float row = float(i - 2);
  return texture(bTop, vec2(q.x, (row + clamp(q.y, .01, .99)) * .25)).rgb;
}

void main() {
  y0 = min(.9, R.y * .35);
  y1 = min(2.3, R.y - .25);
  float Lw = wi < 2 ? R.z : R.x;
  float ww = min(1.8, Lw * .55);
  z0 = (Lw - ww) * .5;
  z1 = z0 + ww;

  vec3 sky = vec3(.55 + .45 * day, .65 + .5 * day, .8 + .6 * day) * (.12 + day);
  vec3 lc = vec3(1., .97 - .14 * wm, .95 - .4 * wm);
  vec2 a = (gl_FragCoord.xy - res * .5) * (2. * k / max(res.x, res.y * .5625));
  vec3 d = F + Rt * a.x + U * a.y;
  d += vec3(equal(d, vec3(0.))) * 1e-6;

  vec3 tt = (step(vec3(0.), d) * R - eyeP) / d;
  float t = min(tt.x, min(tt.y, tt.z));
  vec3 p = eyeP + d * t;
  vec3 n, c;
  vec2 uv;
  int i;

  if (t == tt.y) {
    if (d.y > 0.) {
      i = 1; n = vec3(0, -1, 0); uv = p.xz;
    } else {
      i = 0; n = vec3(0, 1, 0); uv = vec2(p.x, R.z - p.z);
    }
  } else if (t == tt.x) {
    if (d.x > 0.) {
      i = 3; n = vec3(-1, 0, 0); uv = vec2(R.z - p.z, p.y);
    } else {
      i = 2; n = vec3(1, 0, 0); uv = vec2(p.z, p.y);
    }
  } else {
    if (d.z > 0.) {
      i = 4; n = vec3(0, 0, -1); uv = vec2(p.x, p.y);
    } else {
      i = 5; n = vec3(0, 0, 1); uv = vec2(R.x - p.x, p.y);
    }
  }

  vec3 dn = normalize(d);
  vec3 lp = loc(p);
  vec3 ln = locD(n);
  vec3 ld = locD(dn);

  if (has == 1 && i == wi + 2 && lp.y > y0 - .05 && lp.y < y1 + .05 && lp.z > z0 - .05 && lp.z < z1 + .05) {
    float m = son == 1 ? max(dot(ld, S), 0.) : 0.;
    c = mix(vec3(.6 + .3 * day), sky * .92 + pow(m, 90.) * .35 + step(.999, m), glass(lp.y, lp.z));
  } else {
    vec3 al = col[i];
    float footScale = 2. * k / max(res.x, res.y * .5625);
    float ft = t * footScale / max(.25, abs(dot(dn, n)));

    if (i > 1) {
      float bBot = bhBot[i];
      float bMid = bhMid[i];
      float bTop = bhTop[i];
      float midY0 = wh[i] * .5 - bMid * .5;
      float midY1 = midY0 + bMid;

      // 1. Bottom baseboard border (إزارة أرضية / نعلة) — exact literal piece length x height
      if (bBot > 0. && p.y <= bBot) {
        float pw = bwBot[i] > 0. ? bwBot[i] : (bBot * 4.);
        float uTile = uv.x / pw;
        vec2 q = vec2(uTile, clamp((bBot - p.y) / bBot, .004, .996));
        al = sampleBot(i, q);
        float seam = min(fract(uTile), 1. - fract(uTile)) * pw;
        al = mix(vec3(.42, .40, .37), al, smoothstep(.001, .001 + ft, seam));
      }
      // 2. Top border above ceramic (إزارة فوق السيراميك) — exact literal piece length x height
      else if (sz[i].x > 0. && p.y > wh[i]) {
        if (bTop > 0. && p.y <= wh[i] + bTop && wh[i] < R.y - .01) {
          float pw = bwTop[i] > 0. ? bwTop[i] : (bTop * 4.);
          float uTile = uv.x / pw;
          vec2 q = vec2(uTile, clamp((wh[i] + bTop - p.y) / bTop, .004, .996));
          al = sampleTop(i, q);
          float seam = min(fract(uTile), 1. - fract(uTile)) * pw;
          al = mix(vec3(.42, .40, .37), al, smoothstep(.001, .001 + ft, seam));
        } else {
          al = painted_ == 1 ? paint : textureLod(tc, uv / 2., max(0., log2(ft * 256.))).rgb;
        }
      }
      // 3. Middle decorative border inside ceramic (إزارة منتصف السيراميك) — exact literal piece length x height
      else if (sz[i].x > 0. && bMid > 0. && p.y >= midY0 && p.y <= midY1) {
        float pw = bwMid[i] > 0. ? bwMid[i] : (bMid * 4.);
        float uTile = uv.x / pw;
        vec2 q = vec2(uTile, clamp((midY1 - p.y) / bMid, .004, .996));
        al = sampleMid(i, q);
        float seam = min(fract(uTile), 1. - fract(uTile)) * pw;
        al = mix(vec3(.42, .40, .37), al, smoothstep(.001, .001 + ft, seam));
      }
      // 4. Actual literal ceramic wall tiles (anchored from floor UP!)
      else if (sz[i].x > 0.) {
        vec2 effSz = rot[i] > .5 ? sz[i].yx : sz[i];
        vec2 tileUv = vec2(uv.x, p.y - bBot);
        vec2 q = tileUv / effSz;
        vec2 texQ = rot[i] > .5 ? vec2(q.y, q.x) : q;
        al = tx(i, texQ, max(0., log2(ft * 512. / max(effSz.x, effSz.y))));
        if (grout[i] > 0.) {
          vec2 e = min(fract(q), 1. - fract(q)) * effSz;
          al = mix(vec3(.55, .53, .49), al, smoothstep(.0014, .0014 + ft, min(e.x, e.y)));
        }
      } else {
        al = painted_ == 1 ? paint : textureLod(tc, uv / 2., max(0., log2(ft * 256.))).rgb;
      }
    } else if (sz[i].x > 0.) {
      // Floor or Ceiling exact literal dimensions
      vec2 effSz = rot[i] > .5 ? sz[i].yx : sz[i];
      vec2 q = uv / effSz;
      vec2 texQ = rot[i] > .5 ? vec2(q.y, q.x) : q;
      al = tx(i, texQ, max(0., log2(ft * 512. / max(effSz.x, effSz.y))));
      if (grout[i] > 0.) {
        vec2 e = min(fract(q), 1. - fract(q)) * effSz;
        al = mix(vec3(.55, .53, .49), al, smoothstep(.0014, .0014 + ft, min(e.x, e.y)));
      }
    }

    float sf = min(1., sp);
    vec3 e = vec3(.14 + (has == 1 ? .2 * day * sf : 0.));
    if (lamp == 1) {
      vec3 v = lampP - p;
      float sc = max(1., max(max(R.x, R.z) / 6., R.y / 3.));
      float d2 = dot(v, v);
      float cs = max(0., dot(v, n) / sqrt(d2));
      d2 /= sc * sc;
      e += lc * pow_ * (.9 * cs + .25) * 9. / (7. + d2);
    }
    if (has == 1) {
      vec3 v = vec3(0., (y0 + y1) * .5, (z0 + z1) * .5) - lp;
      float d2 = dot(v, v);
      float dd = sqrt(d2) + 1e-4;
      e += vec3(.85, .95, 1.1) * sp * day * .9 * max(0., dot(v, ln) / dd) * (lp.x / dd) / (.9 + d2 * .5);
      float cs = dot(S, ln);
      if (son == 1 && cs > 0.) {
        e += vec3(1., .93, .8) * sp * lit(lp) * min(1., selv * 6.) * (.45 + 1.1 * cs);
      }
    }

    c = al * e;
    vec3 hi = .745 + .255 * (1. - exp((.745 - c) * 2.3));
    c = mix(c, hi, step(.745, c));

    // Mirror reflection of the ceiling lamp disc and window on the floor
    if (i == 0) {
      vec3 rd = vec3(dn.x, -dn.y, dn.z);
      float fr = .05 + .95 * pow(1. - rd.y, 5.);
      float sh = max(gloss[0], sz[0].x > 0. && grout[0] > 0. ? .45 : .16);
      float rough = .004 + (1. - sh) * .07;
      if (lamp == 1 && pow_ > 0.) {
        float tr = (lampP.y - p.y) / rd.y;
        float r = length(p.xz + rd.xz * tr - lampP.xz);
        float b = rough * tr + .008;
        float disc = 1. - smoothstep(.22 - b, .22 + b, r);
        float halo = exp(-max(0., r - .22) / (.08 + b));
        c += lc * (disc * .85 + halo * .18) * (sh + fr * .5) * min(1.3, pow_);
      }
      vec3 lr = locD(rd);
      if (has == 1 && lr.x < 0.) {
        float tr = lp.x / -lr.x;
        c += sky * glass(lr.y * tr, lp.z + lr.z * tr) * sh * (.1 + fr);
      }
    }

    if (i == 1) {
      float r = length(p.xz - lampP.xz);
      if (r < .22) {
        c = lamp == 1 && pow_ > 0. ? lc : vec3(.27);
      } else if (lamp == 1) {
        c += lc * .24 * pow_ * exp(-(r - .22) * 5.);
      }
    }
  }

  if (has == 1 && son == 1) {
    float h = 0.;
    for (int j = 0; j < 16; j++) {
      float m = t * (float(j) + .5) / 16.;
      h += lit(loc(eyeP + d * m));
    }
    c += vec3(1., .88, .62) * h * t * .0015 * day * 2. * sp;
  }

  O = vec4(c, 1.);
}`;

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function classifySurfaceFit(product: Pick<ProductRecord, 'usage' | 'name' | 'dimensions'>, categoryName: string): 'floor' | 'wall' | 'both' {
  const txt = `${product.usage || ''} ${product.name || ''} ${categoryName}`.toLowerCase();
  const isFloor =
    txt.includes('أرض') ||
    txt.includes('ارض') ||
    txt.includes('كاشي') ||
    txt.includes('بورسلان') ||
    txt.includes('floor') ||
    txt.includes('porcelain');
  const isWall =
    txt.includes('جدار') ||
    txt.includes('جدران') ||
    txt.includes('حائط') ||
    txt.includes('حيطان') ||
    txt.includes('ضلع') ||
    txt.includes('مطبخ') ||
    txt.includes('حمام') ||
    txt.includes('wall');
  if (isFloor && isWall) return 'both';
  if (isWall) return 'wall';
  if (isFloor) return 'floor';
  return 'both';
}

function formatCutReadout(totalMeters: number, tileCm: number): string {
  const tileM = tileCm / 100;
  if (tileM <= 0) return '—';
  const exact = totalMeters / tileM;
  const full = Math.floor(exact + 1e-6);
  const remCm = Math.round((exact - full) * tileCm);
  if (remCm <= 1) return `${full} كاملة`;
  return `${full} كاملة + ${remCm} سم`;
}

function createConcreteCanvas(base: number): HTMLCanvasElement {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const imgData = ctx.createImageData(size, size);
  const d = imgData.data;

  const rnd = (n: number) => Array.from({ length: n * n }, () => Math.random());
  const oct: Array<[number, number, number[]]> = [
    [6, 6, rnd(6)],
    [24, 5, rnd(24)],
    [96, 7, rnd(96)],
  ];
  const sm = (t: number) => t * t * (3 - 2 * t);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = (Math.random() - 0.5) * 14 + (Math.random() < 0.006 ? -30 : 0);
      for (const [n, amp, grid] of oct) {
        const X = (x * n) / size;
        const Y = (y * n) / size;
        const i = X | 0;
        const j = Y | 0;
        const u = sm(X - i);
        const w = sm(Y - j);
        const at = (p: number, q: number) => grid[(q % n) * n + (p % n)];
        v +=
          amp *
          2 *
          ((at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) +
            (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w -
            0.5);
      }
      const o = (y * size + x) * 4;
      d[o] = Math.max(0, Math.min(255, base + v));
      d[o + 1] = Math.max(0, Math.min(255, base - 2 + v));
      d[o + 2] = Math.max(0, Math.min(255, base - 6 + v));
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return c;
}

function makeBorder(name: string, drawFn: (g: CanvasRenderingContext2D) => void): BorderTextureData {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  if (g) {
    g.scale(0.5, 2);
    drawFn(g);
  }
  return {
    name,
    imgDataUrl: canvas.toDataURL('image/jpeg', 0.85),
    canvas,
  };
}

function buildDefaultBorders(): BorderTextureData[] {
  const band = (g: CanvasRenderingContext2D, y: number, h: number, color: string) => {
    g.fillStyle = color;
    g.fillRect(0, y, 512, h);
  };
  const rhomb = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x, y - h);
    g.lineTo(x + w, y);
    g.lineTo(x, y + h);
    g.lineTo(x - w, y);
    g.fill();
  };
  const design = (bg: string, line: string, a: string, b: string) => (g: CanvasRenderingContext2D) => {
    band(g, 0, 128, bg);
    band(g, 6, 10, line);
    band(g, 112, 10, line);
    for (let x = 0; x <= 512; x += 128) {
      rhomb(g, x, 64, 46, 40, a);
      rhomb(g, x, 64, 22, 19, b);
      rhomb(g, x + 64, 64, 12, 12, line);
    }
  };

  return [
    makeBorder('ذهبية', design('#efe6d2', '#b08a3e', '#c9a24f', '#efe6d2')),
    makeBorder('سوداء', design('#1c1b1b', '#c9a24f', '#33312f', '#c9a24f')),
    makeBorder('زرقاء', design('#e9eef2', '#1f4e79', '#2a6f97', '#e9c46a')),
    makeBorder('بنية', design('#8a6a4d', '#4a3526', '#d9c3a0', '#6b4d36')),
    makeBorder('سادة', (g) => {
      band(g, 0, 128, '#5b5550');
      band(g, 8, 8, '#d8d2c8');
      band(g, 112, 8, '#d8d2c8');
    }),
  ];
}

function loadHtmlImage(url: string, withCors = true): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (withCors && !url.startsWith('data:') && !url.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image_load_failed'));
    img.src = url;
  });
}

function hexToRgbNorm(hex: string): [number, number, number] {
  const m = hex.match(/\w\w/g);
  if (!m || m.length < 3) return [0.86, 0.85, 0.81];
  return [parseInt(m[0], 16) / 255, parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255];
}

function computeSun(dateStr: string, timeHour: number, dirVal: string) {
  const r = Math.PI / 180;
  const d = new Date(dateStr || Date.now());
  const start = new Date(d.getFullYear(), 0, 0);
  const N = Math.floor((d.getTime() - start.getTime()) / 864e5);
  const dec = 23.44 * r * Math.sin((2 * Math.PI * (284 + N)) / 365);
  const lat = 33.3 * r;
  const ha = 15 * (timeHour - 12) * r;
  const el = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(
    Math.sin(ha),
    Math.cos(ha) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)
  );
  const rel = dirVal === 'auto' ? az * 0.35 : az - Number(dirVal) * r;
  return {
    el,
    day: Math.max(0, Math.min(1, Math.sin(el) * 1.6 + 0.05)),
    on: el > 0 && Math.cos(rel) > 0.05,
    s: [-Math.cos(el) * Math.cos(rel), Math.sin(el), Math.cos(el) * Math.sin(rel)] as [number, number, number],
  };
}

function formatClock(hourVal: number): string {
  const h = Math.floor(hourVal);
  const m = Math.round((hourVal - h) * 60);
  return `${h}:${String(m === 60 ? 0 : m).padStart(2, '0')}`;
}

function warpPerspective(
  srcData: ImageData,
  pts: Array<[number, number]>,
  outSize: number
): HTMLCanvasElement {
  const [a, b, c, d] = pts;
  const dx1 = b[0] - c[0];
  const dx2 = d[0] - c[0];
  const dx3 = a[0] - b[0] + c[0] - d[0];
  const dy1 = b[1] - c[1];
  const dy2 = d[1] - c[1];
  const dy3 = a[1] - b[1] + c[1] - d[1];
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;

  const out = document.createElement('canvas');
  out.width = outSize;
  out.height = outSize;
  const octx = out.getContext('2d');
  if (!octx) return out;
  const outImg = octx.createImageData(outSize, outSize);
  const W = srcData.width;
  const H = srcData.height;
  const P = srcData.data;

  for (let y = 0; y < outSize; y++) {
    for (let x = 0; x < outSize; x++) {
      const u = (x + 0.5) / outSize;
      const v = (y + 0.5) / outSize;
      const w = g * u + h * v + 1;
      const X = Math.max(0, Math.min(W - 1.001, ((b[0] - a[0] + g * b[0]) * u + (d[0] - a[0] + h * d[0]) * v + a[0]) / w));
      const Y = Math.max(0, Math.min(H - 1.001, ((b[1] - a[1] + g * b[1]) * u + (d[1] - a[1] + h * d[1]) * v + a[1]) / w));
      const i = X | 0;
      const j = Y | 0;
      const fx = X - i;
      const fy = Y - j;
      const k = (j * W + i) * 4;
      const q = (y * outSize + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        outImg.data[q + ch] =
          (P[k + ch] * (1 - fx) + P[k + 4 + ch] * fx) * (1 - fy) +
          (P[k + W * 4 + ch] * (1 - fx) + P[k + W * 4 + 4 + ch] * fx) * fy;
      }
      outImg.data[q + 3] = 255;
    }
  }
  octx.putImageData(outImg, 0, 0);
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Component                                                                  */
/* -------------------------------------------------------------------------- */

interface RoomVisualizerViewProps {
  initialProductId?: string | null;
  branchSlug?: string | null;
  onNavigate: (path: string) => void;
}

export function RoomVisualizerView({
  initialProductId = null,
  branchSlug = null,
  onNavigate,
}: RoomVisualizerViewProps) {
  // ZERO extra Firestore reads: strictly reuse cached StoreContext & AuthContext!
  const { settings, categories, products, pricingMap, loading: storeLoading } = useStore();
  const { role, permissions } = useAuth();

  const canAccessDisabledVisualizer =
    role === 'root_owner' || (role === 'main_admin' && permissions.canUseRoomVisualizer === true);
  const featureAllowed = settings.roomVisualizerEnabled !== false || canAccessDisabledVisualizer;

  // Optional branch metadata (pricing uses localStorage-first cache!)
  const [branch, setBranch] = useState<BranchRecord | null>(null);
  const [branchPricingMap, setBranchPricingMap] = useState<Record<string, ProductPricingRecord>>({});

  useEffect(() => {
    if (!branchSlug) {
      setBranch(null);
      setBranchPricingMap({});
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const snap = await getDoc(doc(db, 'branches', branchSlug));
        if (cancelled) return;
        if (snap.exists() && snap.data()?.isActive === true) {
          const bData = { id: snap.id, ...(snap.data() as Omit<BranchRecord, 'id'>) };
          setBranch(bData);
          if (bData.hideAllPrices === false) {
            const pMap = await fetchBranchPricingSmart(bData.slug, bData.priceVersion);
            if (!cancelled) setBranchPricingMap(pMap);
          }
        }
      } catch {
        // Ignore gracefully and show main catalog without prices
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [branchSlug]);

  const isBranchMode = Boolean(branchSlug && branch);
  const showPrices = isBranchMode
    ? branch?.hideAllPrices === false
    : settings.showMainStorePrices;
  const activePricingMap = isBranchMode ? branchPricingMap : pricingMap;

  const categoryNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    categories.forEach((c) => {
      map[c.id] = c.name;
    });
    return map;
  }, [categories]);

  // Build live TileItem catalog strictly from StoreContext (0 extra reads)
  const catalogTiles = useMemo<TileItem[]>(() => {
    const allowedSet =
      isBranchMode && branch?.assignedProductIds && branch.assignedProductIds.length > 0
        ? new Set(branch.assignedProductIds)
        : null;

    return products
      .filter((p) => {
        if (!p.isPublished) return false;
        if (allowedSet && !allowedSet.has(p.id)) return false;
        return true;
      })
      .map((p) => {
        const dims = parseTileDimensionsCm(p);
        const pricing = showPrices ? activePricingMap[p.id] ?? null : null;
        const catName = categoryNameMap[p.categoryId] || '';
        return {
          id: p.id,
          productId: p.id,
          name: p.name,
          sku: p.sku,
          imageUrl: p.imageUrls[0] || '',
          widthCm: dims.widthCm,
          heightCm: dims.heightCm,
          dimSource: dims.source,
          gloss: inferTileGloss(p),
          sqmPerCarton: p.sqmPerCarton > 0 ? p.sqmPerCarton : 1,
          piecesPerCarton: Math.max(1, Math.round(p.piecesPerCarton > 0 ? p.piecesPerCarton : 1)),
          pricePerMeter: pricing ? Number(pricing.pricePerMeter || 0) : 0,
          pricePerCarton: pricing ? Number(pricing.pricePerCarton || 0) : 0,
          pricePerPiece: pricing ? Number(pricing.pricePerPiece || 0) : 0,
          categoryId: p.categoryId || '',
          origin: p.origin || '',
          usage: p.usage || '',
          surfaceFit: classifySurfaceFit(p, catName),
          productRef: p,
        };
      });
  }, [products, isBranchMode, branch, showPrices, activePricingMap, categoryNameMap]);

  // Custom local-only uploaded tiles (NEVER written to Firestore!)
  const [customTiles, setCustomTiles] = useState<TileItem[]>([]);
  const allTiles = useMemo(() => [...customTiles, ...catalogTiles], [customTiles, catalogTiles]);

  // Room dimensions & screen step
  const [step, setStep] = useState<'dims' | 'studio'>(() => (initialProductId ? 'studio' : 'dims'));
  const [draftW, setDraftW] = useState('4');
  const [draftL, setDraftL] = useState('5');
  const [draftH, setDraftH] = useState('3');
  const [room, setRoom] = useState<RoomDims>({ W: 4, L: 5, H: 3 });

  // Active target & selections
  const [place, setPlace] = useState<PlaceTarget>('floor');
  const [chosen, setChosen] = useState<Partial<Record<SurfaceId, TileItem>>>({});
  const [rotated, setRotated] = useState<Partial<Record<SurfaceId, boolean>>>({});
  const [wallHeightRatios, setWallHeightRatios] = useState<Partial<Record<WallId, WallHeightRatio>>>({});
  const [wallBorders, setWallBorders] = useState<Partial<Record<WallId, WallBorderConfig>>>({});
  const [activeBorderSlot, setActiveBorderSlot] = useState<BorderSlot>('bottom');
  const [borderSize, setBorderSize] = useState(0.12); // height in meters (12 cm default)
  const [borderPieceWidthM, setBorderPieceWidthM] = useState(0.6); // piece length in meters (60 cm default)
  const [defaultBorders] = useState<BorderTextureData[]>(() => buildDefaultBorders());
  const [customBorders, setCustomBorders] = useState<BorderTextureData[]>([]);
  const allBorders = useMemo(() => [...defaultBorders, ...customBorders], [defaultBorders, customBorders]);

  // Lighting, sun, paint & waste
  const [lampOn, setLampOn] = useState(true);
  const [lampPower, setLampPower] = useState(1.1);
  const [lampWarm, setLampWarm] = useState(0.55);
  const [lampX, setLampX] = useState(0.5);
  const [lampZ, setLampZ] = useState(0.5);

  const [hasWindow, setHasWindow] = useState(false);
  const [windowWall, setWindowWall] = useState<WallId>('left');
  const [windowDir, setWindowDir] = useState('auto');
  const [sunDate, setSunDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sunTime, setSunTime] = useState(12);
  const [sunPower, setSunPower] = useState(1.0);

  const [painted, setPainted] = useState(false);
  const [paintColor, setPaintColor] = useState('#dcd8cf');
  const [includeWaste10, setIncludeWaste10] = useState(true);

  // UI state (including mobile canvas height toggle + walkthrough collapsible tabbed dock!)
  const [activeTab, setActiveTab] = useState<PanelTab>('tiles');
  const [mobileCanvasTall, setMobileCanvasTall] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('smart');
  const [firstPerson, setFirstPerson] = useState(false);
  const [fpPanelOpen, setFpPanelOpen] = useState(false);
  const [fpHudHidden, setFpHudHidden] = useState(false);
  const [fpTab, setFpTab] = useState<PanelTab>('tiles');
  const [webglError, setWebglError] = useState<string | null>(null);
  const [loadingTileId, setLoadingTileId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Local custom tile photo perspective cropper state
  const [cropOpen, setCropOpen] = useState(false);
  const [cropImg, setCropImg] = useState<HTMLImageElement | null>(null);
  const [cropSrcData, setCropSrcData] = useState<ImageData | null>(null);
  const [cropPts, setCropPts] = useState<Array<[number, number]>>([]);
  const [cropName, setCropName] = useState('بلاطتي الخاصة');
  const [cropWidthCm, setCropWidthCm] = useState('60');
  const [cropHeightCm, setCropHeightCm] = useState('60');
  const [cropGloss, setCropGloss] = useState('6');
  const cropCanvasRef = useRef<HTMLCanvasElement>(null);
  const prevCanvasRef = useRef<HTMLCanvasElement>(null);
  const cropDragIdxRef = useRef<number>(-1);

  // WebGL2 Refs
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<WebGL2RenderingContext | null>(null);
  const programRef = useRef<WebGLProgram | null>(null);
  const uniformsRef = useRef<Record<string, WebGLUniformLocation | null>>({});
  const gpuTexCacheRef = useRef<Map<string, WebGLTexture>>(new Map());
  const borderAtlasRef = useRef<
    Record<BorderSlot, { key: string; tex: WebGLTexture | null; canvas: HTMLCanvasElement | null }>
  >({
    bottom: { key: '', tex: null, canvas: null },
    middle: { key: '', tex: null, canvas: null },
    top: { key: '', tex: null, canvas: null },
  });
  const concreteFloorRef = useRef<TileItem | null>(null);
  const concreteWallRef = useRef<TileItem | null>(null);
  const camRef = useRef({ x: 2, z: 0.4, yaw: 0, pitch: -0.25 });
  const rafDrawRef = useRef<number | null>(null);
  const rafTurnRef = useRef<number | null>(null);
  const rafWalkRef = useRef<number | null>(null);
  const keysRef = useRef<Record<string, boolean>>({});
  const joyVecRef = useRef({ x: 0, y: 0, pointerId: -1 });
  const joyKnobRef = useRef<HTMLDivElement>(null);
  const joyRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<{ active: boolean; x: number; y: number; moved: number }>({
    active: false,
    x: 0,
    y: 0,
    moved: 0,
  });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialAppliedRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 3400);
  }, []);

  const getWallHeightMeters = useCallback(
    (wall: WallId, r: RoomDims, ratios: Partial<Record<WallId, WallHeightRatio>>) => {
      const ratio = ratios[wall] ?? 'half';
      if (ratio === 'full') return r.H;
      if (ratio === 'three_quarter') return Number((r.H * 0.75).toFixed(2));
      return Number((r.H * 0.5).toFixed(2));
    },
    []
  );

  // Latest state ref for silky rAF rendering
  const stateRef = useRef({
    room,
    chosen,
    rotated,
    wallHeightRatios,
    wallBorders,
    lampOn,
    lampPower,
    lampWarm,
    lampX,
    lampZ,
    hasWindow,
    windowWall,
    windowDir,
    sunDate,
    sunTime,
    sunPower,
    painted,
    paintColor,
    firstPerson,
  });
  stateRef.current = {
    room,
    chosen,
    rotated,
    wallHeightRatios,
    wallBorders,
    lampOn,
    lampPower,
    lampWarm,
    lampX,
    lampZ,
    hasWindow,
    windowWall,
    windowDir,
    sunDate,
    sunTime,
    sunPower,
    painted,
    paintColor,
    firstPerson,
  };

  const uploadTextureCanvas = useCallback(
    (cacheKey: string, source: HTMLCanvasElement | HTMLImageElement): WebGLTexture | null => {
      const gl = glRef.current;
      if (!gl) return null;
      const existing = gpuTexCacheRef.current.get(cacheKey);
      if (existing) return existing;

      const tex = gl.createTexture();
      if (!tex) return null;

      let drawSource: HTMLCanvasElement;
      if (source instanceof HTMLCanvasElement && (source.width === 512 || source.width === 256) && source.width === source.height) {
        drawSource = source;
      } else {
        const tmp = document.createElement('canvas');
        tmp.width = 512;
        tmp.height = 512;
        const g = tmp.getContext('2d');
        if (g) g.drawImage(source, 0, 0, 512, 512);
        drawSource = tmp;
      }

      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawSource);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);

      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      if (aniso) {
        const maxAniso = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
        gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
      }

      gpuTexCacheRef.current.set(cacheKey, tex);
      return tex;
    },
    []
  );

  const ensureTileTexture = useCallback(
    async (tile: TileItem): Promise<boolean> => {
      if (!tile.imageUrl) return false;
      if (gpuTexCacheRef.current.has(tile.imageUrl)) return true;
      try {
        const img = await loadHtmlImage(tile.imageUrl, true);
        uploadTextureCanvas(tile.imageUrl, img);
        return true;
      } catch {
        return false;
      }
    },
    [uploadTextureCanvas]
  );

  const initWebGL = useCallback(() => {
    if (glRef.current) return true;
    const glCanvas = document.createElement('canvas');
    const gl = glCanvas.getContext('webgl2', { preserveDrawingBuffer: true });
    if (!gl) {
      setWebglError('متصفحك الحالي لا يدعم تقنية العرض ثلاثي الأبعاد (WebGL2).');
      return false;
    }

    const prog = gl.createProgram();
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!prog || !vs || !fs) return false;

    gl.shaderSource(vs, VS_SOURCE);
    gl.compileShader(vs);
    gl.shaderSource(fs, FS_SOURCE);
    gl.compileShader(fs);

    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      console.error('RoomVisualizer FS compile error:', gl.getShaderInfoLog(fs));
      setWebglError('تعذر تشغيل محرك العرض ثلاثي الأبعاد على هذا الجهاز.');
      return false;
    }

    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('RoomVisualizer link error:', gl.getProgramInfoLog(prog));
      setWebglError('تعذر تهيئة محرك العرض ثلاثي الأبعاد.');
      return false;
    }
    gl.useProgram(prog);

    glCanvasRef.current = glCanvas;
    glRef.current = gl;
    programRef.current = prog;
    uniformsRef.current = {};

    uploadTextureCanvas('__cf__', createConcreteCanvas(132));
    uploadTextureCanvas('__cw__', createConcreteCanvas(152));

    concreteFloorRef.current = {
      id: '__cf__',
      productId: null,
      name: 'أرضية إسمنتية',
      sku: '',
      imageUrl: '__cf__',
      widthCm: 200,
      heightCm: 200,
      dimSource: 'default',
      gloss: 0.8,
      nog: true,
      sqmPerCarton: 1,
      piecesPerCarton: 1,
      pricePerMeter: 0,
      pricePerCarton: 0,
      pricePerPiece: 0,
      categoryId: '',
      origin: '',
      usage: '',
      surfaceFit: 'floor',
      productRef: null,
    };
    concreteWallRef.current = {
      id: '__cw__',
      productId: null,
      name: 'ضلع إسمنتي',
      sku: '',
      imageUrl: '__cw__',
      widthCm: 200,
      heightCm: 200,
      dimSource: 'default',
      gloss: 0.4,
      nog: true,
      sqmPerCarton: 1,
      piecesPerCarton: 1,
      pricePerMeter: 0,
      pricePerCarton: 0,
      pricePerPiece: 0,
      categoryId: '',
      origin: '',
      usage: '',
      surfaceFit: 'wall',
      productRef: null,
    };

    defaultBorders.forEach((b) => uploadTextureCanvas(`__border__${b.name}`, b.canvas));
    return true;
  }, [defaultBorders, uploadTextureCanvas]);

  const getUniform = useCallback((name: string): WebGLUniformLocation | null => {
    const gl = glRef.current;
    const prog = programRef.current;
    if (!gl || !prog) return null;
    if (!(name in uniformsRef.current)) {
      uniformsRef.current[name] = gl.getUniformLocation(prog, name);
    }
    return uniformsRef.current[name] ?? null;
  }, []);

  const renderFrame = useCallback(
    (maxDim = 1500) => {
      const gl = glRef.current;
      const glCanvas = glCanvasRef.current;
      const cv = displayCanvasRef.current;
      if (!gl || !glCanvas || !cv) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(180, (cv.clientWidth || 360) * dpr);
      const ch = Math.max(200, (cv.clientHeight || 400) * dpr);
      const scale = Math.min(1, maxDim / Math.max(cw, ch));
      const w = Math.max(1, Math.round(cw * scale));
      const h = Math.max(1, Math.round(ch * scale));

      if (glCanvas.width !== w || glCanvas.height !== h) {
        glCanvas.width = w;
        glCanvas.height = h;
      }
      gl.viewport(0, 0, w, h);

      const s = stateRef.current;
      const R = s.room;
      const cam = camRef.current;
      const eyeY = Math.min(1.6, R.H - 0.2);
      const fov = s.firstPerson ? 0.46 : 0.62;
      const a = Math.sin(cam.yaw);
      const b = Math.cos(cam.yaw);
      const c = Math.sin(cam.pitch);
      const d = Math.cos(cam.pitch);
      const F: [number, number, number] = [a * d, c, b * d];
      const Rt: [number, number, number] = [b, 0, -a];
      const Up: [number, number, number] = [-a * c, d, -b * c];

      const sun = computeSun(s.sunDate, s.sunTime, s.windowDir);
      const paintRgb = hexToRgbNorm(s.paintColor);

      const sizes: number[] = [];
      const cols: number[] = [];
      const gls: number[] = [];
      const grouts: number[] = [];
      const rots: number[] = [];

      // Texture units 0..5: surface textures
      ORDER.forEach((id, i) => {
        const isCeil = id === 'ceil';
        const chosenTile = isCeil ? undefined : s.chosen[id];
        const fallback = isCeil
          ? s.painted
            ? null
            : concreteWallRef.current
          : id === 'floor'
          ? concreteFloorRef.current
          : s.painted
          ? null
          : concreteWallRef.current;
        const activeTile = chosenTile || fallback;
        const tex = activeTile ? gpuTexCacheRef.current.get(activeTile.imageUrl) : undefined;
        const hasTex = Boolean(activeTile && tex);

        sizes.push(hasTex && activeTile ? activeTile.widthCm / 100 : 0);
        sizes.push(hasTex && activeTile ? activeTile.heightCm / 100 : 0);
        if (isCeil && s.painted) {
          cols.push(0.92, 0.91, 0.89);
        } else {
          cols.push(paintRgb[0], paintRgb[1], paintRgb[2]);
        }
        gls.push(activeTile ? activeTile.gloss / 10 : 0);
        grouts.push(hasTex && activeTile && !activeTile.nog ? 1 : 0);
        rots.push(!isCeil && s.rotated[id] ? 1 : 0);

        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, tex || null);
        gl.uniform1i(getUniform(`t${i}`), i);
      });

      // Texture units 6..8: 3 per-slot 4-row border atlases (independent per wall!)
      // Texture unit 9: concrete wall fallback
      // Total active samplers = 10 (strictly <= WebGL2 minimum MAX_TEXTURE_IMAGE_UNITS = 16).
      const whs: number[] = [0, 0];
      const bhBots: number[] = [0, 0];
      const bhMids: number[] = [0, 0];
      const bhTops: number[] = [0, 0];
      const bwBots: number[] = [0, 0];
      const bwMids: number[] = [0, 0];
      const bwTops: number[] = [0, 0];

      WALLS.forEach((wallId) => {
        const cfg = s.wallBorders[wallId];
        const sz = cfg ? cfg.size : 0.12;
        const pw = cfg && cfg.pieceWidthM > 0 ? cfg.pieceWidthM : 0.6;
        const wH = getWallHeightMeters(wallId, R, s.wallHeightRatios);

        whs.push(wH);
        bhBots.push(cfg?.bottom ? sz : 0);
        bhMids.push(cfg?.middle ? sz : 0);
        bhTops.push(cfg?.top && wH < R.H - 0.01 ? sz : 0);
        bwBots.push(cfg?.bottom ? pw : 0);
        bwMids.push(cfg?.middle ? pw : 0);
        bwTops.push(cfg?.top && wH < R.H - 0.01 ? pw : 0);
      });

      const syncBorderAtlas = (slot: BorderSlot, unit: number, uniformName: string) => {
        const slotItems = WALLS.map((wallId) => s.wallBorders[wallId]?.[slot] ?? null);
        const cacheKey = slotItems
          .map((b) => (b ? `${b.name}:${b.imgDataUrl.length}:${b.imgDataUrl.slice(-16)}` : ''))
          .join('|');
        const entry = borderAtlasRef.current[slot];

        if (!entry.tex) {
          const tex = gl.createTexture();
          if (tex) {
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            entry.tex = tex;
            entry.key = '__init__';
          }
        }
        if (!entry.canvas) {
          const c = document.createElement('canvas');
          c.width = 256;
          c.height = 1024; // 4 rows x 256px (one row per wall)
          entry.canvas = c;
        }

        if (entry.tex && entry.canvas && entry.key !== cacheKey) {
          const ctx = entry.canvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, 256, 1024);
            slotItems.forEach((border, row) => {
              if (border?.canvas) {
                ctx.drawImage(border.canvas, 0, row * 256, 256, 256);
              }
            });
          }
          gl.bindTexture(gl.TEXTURE_2D, entry.tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.canvas);
          entry.key = cacheKey;
        }

        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, entry.tex);
        gl.uniform1i(getUniform(uniformName), unit);
      };

      syncBorderAtlas('bottom', 6, 'bBot');
      syncBorderAtlas('middle', 7, 'bMid');
      syncBorderAtlas('top', 8, 'bTop');

      gl.activeTexture(gl.TEXTURE0 + 9);
      gl.bindTexture(gl.TEXTURE_2D, gpuTexCacheRef.current.get('__cw__') || null);
      gl.uniform1i(getUniform('tc'), 9);

      gl.uniform2f(getUniform('res'), w, h);
      gl.uniform2fv(getUniform('sz'), sizes);
      gl.uniform1fv(getUniform('gloss'), gls);
      gl.uniform1fv(getUniform('grout'), grouts);
      gl.uniform1fv(getUniform('rot'), rots);
      gl.uniform3fv(getUniform('col'), cols);
      gl.uniform1f(getUniform('k'), fov);
      gl.uniform1f(getUniform('pow_'), s.lampPower);
      gl.uniform1f(getUniform('wm'), s.lampWarm);
      gl.uniform1f(getUniform('sp'), s.sunPower);
      gl.uniform1f(getUniform('day'), sun.day);
      gl.uniform1f(getUniform('selv'), sun.el);
      gl.uniform3f(getUniform('R'), R.W, R.H, R.L);
      gl.uniform3f(getUniform('eyeP'), cam.x, eyeY, cam.z);
      gl.uniform3fv(getUniform('F'), F);
      gl.uniform3fv(getUniform('Rt'), Rt);
      gl.uniform3fv(getUniform('U'), Up);
      gl.uniform3fv(getUniform('S'), sun.s);
      gl.uniform3f(getUniform('lampP'), R.W * s.lampX, R.H - 0.02, R.L * s.lampZ);
      gl.uniform1i(getUniform('has'), s.hasWindow ? 1 : 0);
      gl.uniform1i(getUniform('lamp'), s.lampOn ? 1 : 0);
      gl.uniform1i(getUniform('son'), sun.on ? 1 : 0);
      gl.uniform1fv(getUniform('wh'), whs);
      gl.uniform1fv(getUniform('bhBot'), bhBots);
      gl.uniform1fv(getUniform('bhMid'), bhMids);
      gl.uniform1fv(getUniform('bhTop'), bhTops);
      gl.uniform1fv(getUniform('bwBot'), bwBots);
      gl.uniform1fv(getUniform('bwMid'), bwMids);
      gl.uniform1fv(getUniform('bwTop'), bwTops);
      gl.uniform1i(getUniform('painted_'), s.painted ? 1 : 0);
      gl.uniform1i(getUniform('wi'), Math.max(0, WALLS.indexOf(s.windowWall)));

      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      const ctx = cv.getContext('2d');
      if (ctx) ctx.drawImage(glCanvas, 0, 0);
    },
    [getUniform, getWallHeightMeters]
  );

  const scheduleDraw = useCallback(() => {
    if (rafDrawRef.current !== null) return;
    rafDrawRef.current = requestAnimationFrame(() => {
      rafDrawRef.current = null;
      renderFrame(1500);
    });
  }, [renderFrame]);

  const smoothLookAt = useCallback(
    (target: PlaceTarget, customPitch?: number) => {
      const id: SurfaceId = target === 'walls' ? 'back' : target;
      const presets: Record<SurfaceId, [number, number]> = {
        back: [0, -0.1],
        right: [1.5708, -0.1],
        left: [-1.5708, -0.1],
        front: [3.1416, -0.1],
        floor: [camRef.current.yaw, -0.82],
      };
      const goal = presets[id];
      const goalPitch = customPitch !== undefined ? customPitch : goal[1];

      if (rafTurnRef.current !== null) cancelAnimationFrame(rafTurnRef.current);

      const from = { ...camRef.current };
      const dy = Math.atan2(Math.sin(goal[0] - from.yaw), Math.cos(goal[0] - from.yaw));
      const R = stateRef.current.room;
      const mx = R.W / 2;
      const mz = R.L / 2;
      const toXZ: [number, number] =
        stateRef.current.firstPerson || id === 'floor'
          ? [from.x, from.z]
          : id === 'back'
          ? [mx, Math.min(0.45, mz)]
          : id === 'front'
          ? [mx, R.L - Math.min(0.45, mz)]
          : id === 'right'
          ? [Math.min(0.45, mx), mz]
          : [R.W - Math.min(0.45, mx), mz];

      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const duration = reduceMotion ? 1 : 600;
      const start = performance.now();

      const stepFrame = (now: number) => {
        const k = Math.max(0, Math.min(1, (now - start) / duration));
        const e = k * k * (3 - 2 * k);
        camRef.current.yaw = from.yaw + dy * e;
        camRef.current.pitch = from.pitch + (goalPitch - from.pitch) * e;
        camRef.current.x = from.x + (toXZ[0] - from.x) * e;
        camRef.current.z = from.z + (toXZ[1] - from.z) * e;
        renderFrame(1500);
        if (k < 1) {
          rafTurnRef.current = requestAnimationFrame(stepFrame);
        } else {
          rafTurnRef.current = null;
        }
      };
      rafTurnRef.current = requestAnimationFrame(stepFrame);
    },
    [renderFrame]
  );

  // Clean GPU resources on unmount
  useEffect(() => {
    return () => {
      if (rafDrawRef.current !== null) cancelAnimationFrame(rafDrawRef.current);
      if (rafTurnRef.current !== null) cancelAnimationFrame(rafTurnRef.current);
      if (rafWalkRef.current !== null) cancelAnimationFrame(rafWalkRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      const gl = glRef.current;
      if (gl) {
        gpuTexCacheRef.current.forEach((t) => gl.deleteTexture(t));
        gpuTexCacheRef.current.clear();
        (['bottom', 'middle', 'top'] as BorderSlot[]).forEach((slot) => {
          const entry = borderAtlasRef.current[slot];
          if (entry.tex) gl.deleteTexture(entry.tex);
          entry.tex = null;
          entry.key = '';
          entry.canvas = null;
        });
        if (programRef.current) gl.deleteProgram(programRef.current);
      }
      glRef.current = null;
      glCanvasRef.current = null;
      programRef.current = null;
    };
  }, []);

  // Boot WebGL2 when entering studio
  useEffect(() => {
    if (step !== 'studio' || !featureAllowed) return;
    const ok = initWebGL();
    if (!ok) return;
    scheduleDraw();

    const onResize = () => scheduleDraw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [step, featureAllowed, initWebGL, scheduleDraw]);

  // Redraw when visual parameters change
  useEffect(() => {
    if (step !== 'studio' || !glRef.current) return;
    scheduleDraw();
  }, [
    step,
    room,
    chosen,
    rotated,
    wallHeightRatios,
    wallBorders,
    lampOn,
    lampPower,
    lampWarm,
    lampX,
    lampZ,
    hasWindow,
    windowWall,
    windowDir,
    sunDate,
    sunTime,
    sunPower,
    painted,
    paintColor,
    firstPerson,
    mobileCanvasTall,
    scheduleDraw,
  ]);

  // Apply tile to active surface(s)
  const applyTile = useCallback(
    async (tile: TileItem, targetOverride?: PlaceTarget, silent = false) => {
      const target = targetOverride ?? place;
      setLoadingTileId(tile.id);
      const ok = await ensureTileTexture(tile);
      setLoadingTileId(null);

      if (!ok) {
        showToast('تعذر تحميل صورة المنتج بسبب حماية المصدر الخارجي. يمكنك رفع صورة البلاطة من جهازك.');
        return;
      }

      const targets: SurfaceId[] = target === 'walls' ? ['back', 'right', 'left', 'front'] : [target];
      setChosen((prev) => {
        const next = { ...prev };
        targets.forEach((sId) => {
          next[sId] = tile;
        });
        return next;
      });
      if (!silent) {
        showToast(
          `طُبّق «${tile.name}» (${tile.widthCm}×${tile.heightCm} سم) على ${
            target === 'walls' ? 'كل الأضلع' : SURFACE_NAMES[target]
          }`
        );
      }
      scheduleDraw();
    },
    [place, ensureTileTexture, showToast, scheduleDraw]
  );

  // Auto-apply initialProductId
  useEffect(() => {
    if (!initialProductId || initialAppliedRef.current || allTiles.length === 0) return;
    if (step === 'studio' && !glRef.current) return;

    const key = initialProductId.trim().toLowerCase();
    const match = allTiles.find(
      (t) =>
        t.id.toLowerCase() === key ||
        (t.sku && t.sku.toLowerCase() === key) ||
        (t.productRef?.barcode && t.productRef.barcode.toLowerCase() === key)
    );
    if (!match) return;

    initialAppliedRef.current = true;
    const suggested = suggestDefaultSurface(match);
    setPlace(suggested);
    if (step === 'studio') {
      void applyTile(match, suggested, false).then(() => {
        smoothLookAt(suggested === 'walls' ? 'back' : 'floor');
      });
    }
  }, [initialProductId, allTiles, step, applyTile, smoothLookAt]);

  // First-person walkthrough loop
  useEffect(() => {
    if (!firstPerson) {
      keysRef.current = {};
      joyVecRef.current = { x: 0, y: 0, pointerId: -1 };
      return;
    }
    setFpPanelOpen(true);
    camRef.current = {
      x: room.W / 2,
      z: Math.min(0.45, room.L / 2),
      yaw: 0,
      pitch: -0.1,
    };
    scheduleDraw();

    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - prev) / 1000);
      prev = now;
      const ks = keysRef.current;
      const j = joyVecRef.current;
      const f = Math.max(-1, Math.min(1, -j.y + (ks.KeyW || ks.ArrowUp ? 1 : 0) - (ks.KeyS || ks.ArrowDown ? 1 : 0)));
      const s = Math.max(-1, Math.min(1, j.x + (ks.KeyD || ks.ArrowRight ? 1 : 0) - (ks.KeyA || ks.ArrowLeft ? 1 : 0)));

      if (f || s) {
        const a = Math.sin(camRef.current.yaw);
        const b = Math.cos(camRef.current.yaw);
        const R = stateRef.current.room;
        const speed = 1.45 * Math.max(1, Math.max(R.W, R.L) / 10) * dt;
        camRef.current.x = Math.max(0.18, Math.min(R.W - 0.18, camRef.current.x + (a * f + b * s) * speed));
        camRef.current.z = Math.max(0.18, Math.min(R.L - 0.18, camRef.current.z + (b * f - a * s) * speed));
        scheduleDraw();
      }
      rafWalkRef.current = requestAnimationFrame(tick);
    };
    rafWalkRef.current = requestAnimationFrame(tick);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        setFirstPerson(false);
        return;
      }
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        keysRef.current[e.code] = true;
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      delete keysRef.current[e.code];
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      if (rafWalkRef.current !== null) cancelAnimationFrame(rafWalkRef.current);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [firstPerson, room.W, room.L, scheduleDraw]);

  // Canvas drag-to-look & tap-surface-to-select
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (rafTurnRef.current !== null) {
      cancelAnimationFrame(rafTurnRef.current);
      rafTurnRef.current = null;
    }
    pointerRef.current = { active: true, x: e.clientX, y: e.clientY, moved: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointerRef.current.active) return;
    const dx = e.clientX - pointerRef.current.x;
    const dy = e.clientY - pointerRef.current.y;
    pointerRef.current.moved += Math.abs(dx) + Math.abs(dy);
    pointerRef.current.x = e.clientX;
    pointerRef.current.y = e.clientY;
    camRef.current.yaw -= dx * 0.0052;
    camRef.current.pitch = Math.max(-1.45, Math.min(1.45, camRef.current.pitch + dy * 0.0052));
    scheduleDraw();
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointerRef.current.active) return;
    const moved = pointerRef.current.moved;
    pointerRef.current.active = false;
    if (moved > 8) return;

    const cv = displayCanvasRef.current;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    const fov = firstPerson ? 0.46 : 0.62;
    const S2 = (2 * fov) / Math.max(cv.width, cv.height * 0.5625);
    const px = ((e.clientX - rect.left) / rect.width - 0.5) * cv.width * S2;
    const py = (0.5 - (e.clientY - rect.top) / rect.height) * cv.height * S2;
    const cam = camRef.current;
    const a = Math.sin(cam.yaw);
    const b = Math.cos(cam.yaw);
    const c = Math.sin(cam.pitch);
    const d = Math.cos(cam.pitch);
    const dx = a * d + b * px - a * c * py || 1e-9;
    const dy = c + d * py || 1e-9;
    const dz = b * d - a * px - b * c * py || 1e-9;
    const eyeY = Math.min(1.6, room.H - 0.2);

    const tx = ((dx > 0 ? room.W : 0) - cam.x) / dx;
    const ty = ((dy > 0 ? room.H : 0) - eyeY) / dy;
    const tz = ((dz > 0 ? room.L : 0) - cam.z) / dz;
    const t = Math.min(tx, ty, tz);

    let hitId: SurfaceId | 'ceil' = 'floor';
    if (t === ty) hitId = dy > 0 ? 'ceil' : 'floor';
    else if (t === tx) hitId = dx > 0 ? 'right' : 'left';
    else hitId = dz > 0 ? 'back' : 'front';

    if (hitId !== 'ceil') {
      setPlace(hitId);
      setSelectedCategoryId('smart');
      showToast(`تم تحديد: ${SURFACE_NAMES[hitId]}`);
    }
  };

  const updateJoystick = (clientX: number, clientY: number) => {
    const el = joyRef.current;
    if (!el) return;
    const q = el.getBoundingClientRect();
    let x = (clientX - q.left - q.width / 2) / 42;
    let y = (clientY - q.top - q.height / 2) / 42;
    const len = Math.max(1, Math.hypot(x, y));
    x /= len;
    y /= len;
    joyVecRef.current.x = x;
    joyVecRef.current.y = y;
    if (joyKnobRef.current) {
      joyKnobRef.current.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
    }
  };

  const openProductInfo = useCallback(
    (productId: string | null) => {
      if (!productId) return;
      const suffix = branchSlug ? `?branch=${encodeURIComponent(branchSlug)}` : '';
      onNavigate(`/p/${encodeURIComponent(productId)}${suffix}`);
    },
    [branchSlug, onNavigate]
  );

  const handleStartRoom = (e?: React.FormEvent) => {
    e?.preventDefault();
    const W = Number(draftW);
    const L = Number(draftL);
    const H = Number(draftH);
    if (!(W >= 1 && W <= 500 && L >= 1 && L <= 500 && H >= 2 && H <= 30)) {
      showToast('العرض والطول من 1 إلى 500 م، والارتفاع من 2 إلى 30 م.');
      return;
    }
    setRoom({ W, L, H });
    camRef.current = { x: W / 2, z: Math.min(0.45, L / 2), yaw: 0, pitch: -0.25 };
    setStep('studio');
  };

  const handleWindowDirChange = (val: string) => {
    setWindowDir(val);
    setHasWindow(true);
    if (val === 'auto') {
      showToast(`الشباك على ${SURFACE_NAMES[windowWall]} (اتجاه تلقائي)`);
      smoothLookAt(windowWall, -0.08);
      return;
    }
    let bestHour: number | null = null;
    let bestScore = 0;
    for (let t = 5; t <= 19; t += 0.25) {
      const s = computeSun(sunDate, t, val);
      const score = s.on ? -s.s[0] * Math.min(1, s.el * 3) : 0;
      if (score > bestScore) {
        bestScore = score;
        bestHour = t;
      }
    }
    if (bestHour !== null) {
      setSunTime(bestHour);
      showToast(`أقوى شمس على هذا الضلع الساعة ${formatClock(bestHour)}`);
    } else {
      showToast('هذه الجهة لا تدخلها شمس مباشرة بهذا التاريخ (ضوء نهار فقط)');
    }
    smoothLookAt(windowWall, -0.08);
  };

  // Smart filtering: floor ("الكاشي") vs walls ("سيراميك الأضلع") + store categories
  const isFloorSelected = place === 'floor';
  const filteredTiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTiles.filter((t) => {
      if (selectedCategoryId === 'smart' && t.productId !== null) {
        if (isFloorSelected && t.surfaceFit === 'wall') return false;
        if (!isFloorSelected && t.surfaceFit === 'floor') return false;
      } else if (
        selectedCategoryId !== 'all' &&
        selectedCategoryId !== 'smart' &&
        t.productId !== null &&
        t.categoryId !== selectedCategoryId
      ) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.sku.toLowerCase().includes(q) ||
        t.origin.toLowerCase().includes(q) ||
        `${t.widthCm}×${t.heightCm}`.includes(q) ||
        `${t.widthCm}x${t.heightCm}`.includes(q)
      );
    });
  }, [allTiles, selectedCategoryId, searchQuery, isFloorSelected]);

  // Live count per category for clear browsing in both studio & walkthrough
  const categoryTileCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    allTiles.forEach((t) => {
      if (t.categoryId) {
        counts[t.categoryId] = (counts[t.categoryId] ?? 0) + 1;
      }
    });
    return counts;
  }, [allTiles]);

  // If smart filter yielded zero results (e.g., store hasn't tagged usage), gracefully show all!
  const visibleTiles = filteredTiles.length === 0 && selectedCategoryId === 'smart' && !searchQuery.trim()
    ? allTiles
    : filteredTiles;

  const activeSurfaceId: SurfaceId = place === 'walls' ? 'back' : place;
  const activeTile = chosen[activeSurfaceId] ?? null;
  const activeRotated = Boolean(rotated[activeSurfaceId]);
  const targetWalls: WallId[] = WALLS.includes(place as WallId) ? [place as WallId] : WALLS;
  const activeWallRef = targetWalls[0];
  const activeWallRatio: WallHeightRatio = wallHeightRatios[activeWallRef] ?? 'half';
  const activeWallHeightM = getWallHeightMeters(activeWallRef, room, wallHeightRatios);
  const activeBorderCfg = wallBorders[activeWallRef];
  const currentSlotBorderName = activeBorderCfg?.[activeBorderSlot]?.name ?? 'بدون';

  const activeSurfaceSpan = useMemo(() => {
    if (activeSurfaceId === 'floor') {
      return { wM: room.W, hM: room.L, area: room.W * room.L };
    }
    const widthM = activeSurfaceId === 'left' || activeSurfaceId === 'right' ? room.L : room.W;
    const heightM = getWallHeightMeters(activeSurfaceId, room, wallHeightRatios);
    return { wM: widthM, hM: heightM, area: widthM * heightM };
  }, [activeSurfaceId, room, wallHeightRatios, getWallHeightMeters]);

  const activeTileCountGrid = useMemo(() => {
    if (!activeTile) return null;
    const effWCm = activeRotated ? activeTile.heightCm : activeTile.widthCm;
    const effHCm = activeRotated ? activeTile.widthCm : activeTile.heightCm;
    return {
      effWCm,
      effHCm,
      colsLabel: formatCutReadout(activeSurfaceSpan.wM, effWCm),
      rowsLabel: formatCutReadout(activeSurfaceSpan.hM, effHCm),
    };
  }, [activeTile, activeRotated, activeSurfaceSpan]);

  const calculationSummary = useMemo(() => {
    const surfaceList = (Object.keys(SURFACE_NAMES) as SurfaceId[]).filter((id) => Boolean(chosen[id]));
    let grandTotal = 0;
    let missingPrice = false;

    const rows = surfaceList.map((id) => {
      const tile = chosen[id]!;
      const isRot = Boolean(rotated[id]);
      const effWCm = isRot ? tile.heightCm : tile.widthCm;
      const effHCm = isRot ? tile.widthCm : tile.heightCm;
      const wM = id === 'floor' ? room.W : id === 'left' || id === 'right' ? room.L : room.W;
      const hM = id === 'floor' ? room.L : getWallHeightMeters(id, room, wallHeightRatios);

      let winArea = 0;
      if (id !== 'floor' && hasWindow && id === windowWall) {
        const ww = Math.min(1.8, wM * 0.55);
        const y0 = Math.min(0.9, room.H * 0.35);
        const y1 = Math.min(2.3, room.H - 0.25);
        const whWin = Math.max(0, Math.min(hM, y1) - y0);
        winArea = ww * whWin;
      }

      const netArea = Math.max(0.01, wM * hM - winArea);
      const billedArea = includeWaste10 ? netArea * 1.1 : netArea;
      const hasPricing = showPrices && tile.pricePerMeter > 0;
      const calc = calculateCeramicQuantity(
        { sqmPerCarton: tile.sqmPerCarton, piecesPerCarton: tile.piecesPerCarton },
        hasPricing
          ? {
              pricePerMeter: tile.pricePerMeter,
              pricePerCarton: tile.pricePerCarton,
              pricePerPiece: tile.pricePerPiece,
            }
          : null,
        'sqm',
        billedArea
      );

      if (hasPricing) grandTotal += calc.subtotal;
      else missingPrice = true;

      return {
        id,
        tile,
        wM,
        hM,
        effWCm,
        effHCm,
        colsLabel: formatCutReadout(wM, effWCm),
        rowsLabel: formatCutReadout(hM, effHCm),
        netArea,
        billedArea,
        winArea,
        calc,
        hasPricing,
      };
    });

    let borderLengthM = 0;
    let borderPiecesCount = 0;
    const borderBreakdown: Array<{ wall: WallId; slot: BorderSlot; name: string; lengthM: number; heightCm: number; pieceWidthCm: number; pieces: number }> = [];

    WALLS.forEach((wId) => {
      const cfg = wallBorders[wId];
      if (!cfg) return;
      const len = wId === 'left' || wId === 'right' ? room.L : room.W;
      const pw = cfg.pieceWidthM > 0 ? cfg.pieceWidthM : 0.6;
      const hCm = Math.round(cfg.size * 100);
      const pwCm = Math.round(pw * 100);
      (['bottom', 'middle', 'top'] as BorderSlot[]).forEach((slot) => {
        const b = cfg[slot];
        if (!b) return;
        const pieces = Math.ceil(len / pw);
        borderLengthM += len;
        borderPiecesCount += pieces;
        borderBreakdown.push({
          wall: wId,
          slot,
          name: b.name,
          lengthM: len,
          heightCm: hCm,
          pieceWidthCm: pwCm,
          pieces,
        });
      });
    });

    return { rows, borderLengthM, borderPiecesCount, borderBreakdown, grandTotal, missingPrice };
  }, [chosen, rotated, room, wallHeightRatios, wallBorders, hasWindow, windowWall, includeWaste10, showPrices, getWallHeightMeters]);

  const setWallHeightRatioForTargets = (ratio: WallHeightRatio) => {
    setWallHeightRatios((prev) => {
      const next = { ...prev };
      targetWalls.forEach((w) => {
        next[w] = ratio;
      });
      return next;
    });
    const label = HEIGHT_OPTIONS.find((h) => h.id === ratio)?.label ?? '';
    showToast(`ارتفاع سيراميك الأضلع: ${label}`);
    smoothLookAt(activeWallRef);
  };

  const applyBorderToSlot = (slot: BorderSlot, borderData: BorderTextureData | null, overrideAllWalls = false) => {
    const wallsToUpdate = overrideAllWalls ? WALLS : targetWalls;
    setWallBorders((prev) => {
      const next = { ...prev };
      wallsToUpdate.forEach((w) => {
        const current: WallBorderConfig = next[w] ?? {
          bottom: null,
          middle: null,
          top: null,
          size: borderSize,
          pieceWidthM: borderPieceWidthM,
        };
        next[w] = {
          ...current,
          [slot]: borderData,
          size: borderSize,
          pieceWidthM: borderPieceWidthM,
        };
      });
      return next;
    });
    smoothLookAt(activeWallRef);
  };

  const updateBorderDimsForTargets = (heightCm: number, pieceWidthCm: number) => {
    const safeH = Math.max(3, Math.min(40, heightCm)) / 100;
    const safeW = Math.max(10, Math.min(250, pieceWidthCm)) / 100;
    setBorderSize(safeH);
    setBorderPieceWidthM(safeW);
    setWallBorders((prev) => {
      const next = { ...prev };
      targetWalls.forEach((w) => {
        if (next[w]) {
          next[w] = { ...next[w]!, size: safeH, pieceWidthM: safeW };
        }
      });
      return next;
    });
  };

  const handleToggleRotate = () => {
    const targets: SurfaceId[] = place === 'walls' ? WALLS : [place];
    setRotated((prev) => {
      const next = { ...prev };
      const flipTo = !prev[activeSurfaceId];
      targets.forEach((id) => {
        next[id] = flipTo;
      });
      return next;
    });
    showToast('تم تدوير اتجاه البلاطة 90°');
  };

  const handleDownloadSnapshot = () => {
    renderFrame(2200);
    const cv = displayCanvasRef.current;
    if (!cv) return;
    const link = document.createElement('a');
    link.href = cv.toDataURL('image/jpeg', 0.93);
    link.download = `my-room-${room.W}x${room.L}m.jpg`;
    link.click();
    showToast('تم حفظ صورة الغرفة على جهازك');
  };

  // Cropper draw helper
  const drawCropOverlay = useCallback(
    (img: HTMLImageElement, pts: Array<[number, number]>, srcData?: ImageData) => {
      const cc = cropCanvasRef.current;
      if (!cc) return;
      const cg = cc.getContext('2d');
      if (!cg) return;
      cg.drawImage(img, 0, 0, cc.width, cc.height);
      cg.strokeStyle = '#C8A97E';
      cg.fillStyle = '#C8A97E';
      cg.lineWidth = 3;
      cg.beginPath();
      pts.forEach((p, i) => (i === 0 ? cg.moveTo(p[0], p[1]) : cg.lineTo(p[0], p[1])));
      cg.closePath();
      cg.stroke();
      pts.forEach((p) => {
        cg.beginPath();
        cg.arc(p[0], p[1], 11, 0, Math.PI * 2);
        cg.stroke();
        cg.beginPath();
        cg.arc(p[0], p[1], 4, 0, Math.PI * 2);
        cg.fill();
      });

      if (srcData && prevCanvasRef.current) {
        const tile = warpPerspective(srcData, pts, 120);
        const pg = prevCanvasRef.current.getContext('2d');
        if (pg) {
          for (const x of [0, 120]) {
            for (const y of [0, 120]) {
              pg.drawImage(tile, x, y);
            }
          }
        }
      }
    },
    []
  );

  const handleUploadCustomTileFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const im = await loadHtmlImage(url, false);
      const q = Math.min(1, 900 / Math.max(im.width, im.height));
      const w = Math.max(120, Math.round(im.width * q));
      const h = Math.max(120, Math.round(im.height * q));
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const cg = off.getContext('2d');
      if (cg) {
        cg.drawImage(im, 0, 0, w, h);
        const sData = cg.getImageData(0, 0, w, h);
        const pts: Array<[number, number]> = [
          [w * 0.1, h * 0.1],
          [w * 0.9, h * 0.1],
          [w * 0.9, h * 0.9],
          [w * 0.1, h * 0.9],
        ];
        setCropImg(im);
        setCropSrcData(sData);
        setCropPts(pts);
      }
      URL.revokeObjectURL(url);
    } catch {
      showToast('تعذر فتح هذه الصورة');
    }
  };

  useEffect(() => {
    if (!cropOpen || !cropImg || !cropSrcData || cropPts.length !== 4) return;
    const cc = cropCanvasRef.current;
    if (!cc) return;
    if (cc.width !== cropSrcData.width || cc.height !== cropSrcData.height) {
      cc.width = cropSrcData.width;
      cc.height = cropSrcData.height;
    }
    drawCropOverlay(cropImg, cropPts, cropSrcData);
  }, [cropOpen, cropImg, cropSrcData, cropPts, drawCropOverlay]);

  const handleApplyCroppedTile = async () => {
    if (!cropSrcData || cropPts.length !== 4) {
      showToast('اختر صورة وحدد زوايا البلاطة أولاً');
      return;
    }
    const tw = Math.max(5, Math.min(350, Number(cropWidthCm) || 60));
    const th = Math.max(5, Math.min(350, Number(cropHeightCm) || 60));
    const glossVal = Math.max(0, Math.min(10, Number(cropGloss) || 5));
    const warpedCanvas = warpPerspective(cropSrcData, cropPts, 512);
    const dataUrl = warpedCanvas.toDataURL('image/jpeg', 0.9);
    const tileId = `custom_${Date.now()}`;
    const customTile: TileItem = {
      id: tileId,
      productId: null,
      name: cropName.trim() || 'بلاطتي الخاصة',
      sku: 'LOCAL',
      imageUrl: dataUrl,
      widthCm: tw,
      heightCm: th,
      dimSource: 'custom',
      gloss: glossVal,
      sqmPerCarton: 1.44,
      piecesPerCarton: 4,
      pricePerMeter: 0,
      pricePerCarton: 0,
      pricePerPiece: 0,
      categoryId: '',
      origin: 'من جهازك',
      usage: 'مخصص',
      surfaceFit: 'both',
      productRef: null,
    };

    uploadTextureCanvas(dataUrl, warpedCanvas);
    setCustomTiles((prev) => [customTile, ...prev]);
    setCropOpen(false);
    setCropImg(null);
    setCropSrcData(null);
    await applyTile(customTile);
  };

  const handleUploadCustomBorder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const im = await loadHtmlImage(url, false);
      const bName = `إزارتي ${customBorders.length + 1}`;
      const newBorder = makeBorder(bName, (g) => g.drawImage(im, 0, 0, 512, 128));
      uploadTextureCanvas(`__border__${bName}`, newBorder.canvas);
      setCustomBorders((prev) => [...prev, newBorder]);
      applyBorderToSlot(activeBorderSlot, newBorder);
      URL.revokeObjectURL(url);
      showToast(`تم تطبيق ${bName} (${BORDER_SLOT_LABELS[activeBorderSlot]})`);
    } catch {
      showToast('تعذر فتح صورة الإزارة');
    }
  };

  const sunStatus = useMemo(() => computeSun(sunDate, sunTime, windowDir), [sunDate, sunTime, windowDir]);
  const backToStorePath = branchSlug ? `/branch/${encodeURIComponent(branchSlug)}` : '/';

  /* ------------------------------------------------------------------------ */
  /*  Guard: Feature disabled by Root Owner                                    */
  /* ------------------------------------------------------------------------ */
  if (!featureAllowed && !storeLoading) {
    return (
      <div
        dir="rtl"
        className="flex min-h-screen flex-col items-center justify-center bg-[#11100E] px-6 text-center text-[#FAF9F6]"
      >
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#C8A97E]/40 bg-[#C8A97E]/10 text-[#E8BE78]">
          <Box className="h-8 w-8" />
        </div>
        <h1 className="mt-5 font-display text-2xl font-bold text-white">
          ميزة معاينة الغرفة 3D غير مفعّلة حالياً
        </h1>
        <p className="mt-2 max-w-md text-xs leading-relaxed text-[#CFCAC2]">
          هذه الميزة خاضعة لصلاحية المبرمج الأعلى لإضافتها وتفعيلها لكل معرض. يمكنك تصفح الكتالوج الكامل الآن.
        </p>
        <button
          type="button"
          onClick={() => onNavigate(backToStorePath)}
          className="mt-6 rounded-full bg-white px-7 py-2.5 text-xs font-bold text-[#11100E] hover:bg-[#FAF9F6]"
        >
          العودة إلى المعرض
        </button>
      </div>
    );
  }

  /* ------------------------------------------------------------------------ */
  /*  Render: Step 1 — Clean Dimensions Input (NO quick presets!)              */
  /* ------------------------------------------------------------------------ */
  if (step === 'dims') {
    const previewProd = initialProductId
      ? allTiles.find((t) => t.id === initialProductId || t.sku === initialProductId)
      : null;

    return (
      <div
        dir="rtl"
        className="flex min-h-screen flex-col items-center justify-center bg-[#11100E] px-4 py-10 text-[#FAF9F6]"
      >
        <div className="w-full max-w-lg rounded-3xl border border-white/15 bg-[#1A1815] p-6 shadow-2xl sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#C8A97E]">{settings.storeName} · المحاكي ثلاثي الأبعاد</p>
              <h1 className="mt-1 font-display text-2xl font-bold text-white sm:text-3xl">
                صمّم وتجوّل في غرفتك
              </h1>
            </div>
            <button
              type="button"
              onClick={() => onNavigate(backToStorePath)}
              className="flex h-10 items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-4 text-xs font-medium text-white/90 transition hover:bg-white/15"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              العودة
            </button>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-[#CFCAC2]">
            أدخل أبعاد الغرفة الحقيقية بالمتر ليتم تطبيق الكاشي على الأرضية والسيراميك على الأضلع بمطابقة هندسية حرفية 100%.
          </p>

          {previewProd && (
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#C8A97E]/40 bg-[#C8A97E]/10 p-3">
              {previewProd.imageUrl && (
                <img
                  src={previewProd.imageUrl}
                  alt={previewProd.name}
                  className="h-12 w-12 rounded-xl object-cover"
                />
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-white">{previewProd.name}</p>
                <p className="mt-0.5 font-mono text-[11px] text-[#E6DFD3]">
                  المقاس الحقيقي: {previewProd.widthCm}×{previewProd.heightCm} سم
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleStartRoom} className="mt-6 space-y-5">
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: 'العرض (م)', val: draftW, set: setDraftW, min: 1, max: 500 },
                { label: 'الطول (م)', val: draftL, set: setDraftL, min: 1, max: 500 },
                { label: 'الارتفاع (م)', val: draftH, set: setDraftH, min: 2, max: 30 },
              ].map((f) => (
                <label key={f.label} className="block">
                  <span className="mb-1.5 block text-xs font-medium text-[#E2DFD9]">{f.label}</span>
                  <input
                    type="number"
                    step="0.1"
                    min={f.min}
                    max={f.max}
                    required
                    value={f.val}
                    onChange={(e) => f.set(e.target.value)}
                    dir="ltr"
                    className="h-12 w-full rounded-xl border border-white/20 bg-white/10 px-3 text-center font-mono text-base font-bold text-white focus:border-[#C8A97E] focus:outline-none focus:ring-2 focus:ring-[#C8A97E]/30"
                  />
                </label>
              ))}
            </div>

            {toastMsg && (
              <p className="rounded-xl border border-amber-400/30 bg-amber-500/15 px-3 py-2 text-center text-xs text-amber-200">
                {toastMsg}
              </p>
            )}

            <button
              type="submit"
              className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-l from-[#E8BE78] to-[#C8A97E] py-3.5 text-sm font-bold text-[#11100E] shadow-lg transition hover:brightness-105 active:scale-[0.99]"
            >
              <Ruler className="h-4 w-4" />
              أنشئ غرفتي وابدأ التركيب
            </button>
          </form>

          <p className="mt-4 text-center text-[11px] text-[#8E8A82]">
            {storeLoading ? 'جارٍ تحضير المنتجات...' : `جاهز مع ${catalogTiles.length} منتج بأبعاده الحقيقية`}
          </p>
        </div>
      </div>
    );
  }

  /* ------------------------------------------------------------------------ */
  /*  Shared Control Sections (reused seamlessly in Side Panel & Walkthrough)  */
  /* ------------------------------------------------------------------------ */

  const renderSurfaceAndTilesControls = (compact = false) => (
    <div className="space-y-3">
      {/* Organized Sections: Floor (الكاشي) vs Walls (سيراميك الأضلع) */}
      <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-2.5">
        <div className="grid grid-cols-1 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setPlace('floor');
              setSelectedCategoryId('smart');
              smoothLookAt('floor');
            }}
            className={`flex h-9 items-center justify-between rounded-xl border px-3 text-xs font-bold transition ${
              place === 'floor'
                ? 'border-[#E8BE78] bg-gradient-to-l from-[#C8A97E] to-[#E8BE78] text-[#11100E] shadow'
                : 'border-white/15 bg-white/5 text-white hover:border-[#C8A97E]/60'
            }`}
          >
            <span>الأرضية (الكاشي)</span>
            <span className="font-mono text-[10px] opacity-85" dir="ltr">
              {room.W}×{room.L}m
            </span>
          </button>
        </div>

        <div className="border-t border-white/10 pt-2">
          <p className="mb-1.5 text-[10px] font-semibold text-[#C8A97E]">السيراميك على الأضلع:</p>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:grid-cols-3">
            {([
              ['back', 'الأمامي'],
              ['right', 'الأيمن'],
              ['left', 'الأيسر'],
              ['front', 'الخلفي'],
              ['walls', 'كل الأضلع'],
            ] as Array<[PlaceTarget, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setPlace(id);
                  setSelectedCategoryId('smart');
                  smoothLookAt(id);
                }}
                className={`h-8 rounded-lg border text-[11px] font-bold transition ${
                  place === id
                    ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E]'
                    : 'border-white/15 bg-white/5 text-[#E6DFD3] hover:border-white/35'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Active Surface Product Readout + Read Info button */}
      {activeTile && !compact && (
        <div className="flex items-center gap-3 rounded-2xl border border-[#C8A97E]/35 bg-[#C8A97E]/10 p-2.5">
          {activeTile.imageUrl && (
            <img
              src={activeTile.imageUrl}
              alt={activeTile.name}
              className="h-12 w-12 shrink-0 rounded-xl object-cover"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold text-white">{activeTile.name}</p>
            <p className="mt-0.5 font-mono text-[10px] text-[#E6DFD3]">
              {activeTileCountGrid
                ? `${activeTileCountGrid.effWCm}×${activeTileCountGrid.effHCm} سم · ${activeTileCountGrid.colsLabel}`
                : `${activeTile.widthCm}×${activeTile.heightCm} سم`}
            </p>
            {activeTile.productId && (
              <button
                type="button"
                onClick={() => openProductInfo(activeTile.productId)}
                className="mt-1 inline-flex items-center gap-1 rounded-lg bg-white px-2 py-0.5 text-[10px] font-bold text-[#11100E] hover:bg-[#FAF9F6]"
              >
                <ExternalLink className="h-2.5 w-2.5" />
                قراءة معلومات المنتج والطلب
              </button>
            )}
          </div>
        </div>
      )}

      {/* Smooth Creative Category Browser (smart floor vs wall separation!) */}
      <div className="space-y-2">
        {!compact && (
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A7A196]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isFloorSelected ? 'ابحث في كاشي الأرضية...' : 'ابحث في سيراميك الأضلع...'}
              className="h-9 w-full rounded-xl border border-white/15 bg-white/5 pl-3 pr-9 text-xs text-white placeholder-[#A7A196] focus:border-[#C8A97E] focus:outline-none"
            />
          </div>
        )}

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('smart')}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
              selectedCategoryId === 'smart'
                ? 'bg-gradient-to-l from-[#E8BE78] to-[#C8A97E] text-[#11100E] shadow'
                : 'border border-white/15 bg-white/5 text-[#E6DFD3] hover:bg-white/10'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            <span>{isFloorSelected ? 'كاشي الأرضية' : 'سيراميك الأضلع'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-medium transition ${
              selectedCategoryId === 'all'
                ? 'bg-white text-[#11100E]'
                : 'border border-white/15 bg-white/5 text-[#CFCAC2] hover:bg-white/10'
            }`}
          >
            الكل ({allTiles.length})
          </button>
          {categories.map((cat) => {
            const count = categoryTileCounts[cat.id] ?? 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-medium transition ${
                  selectedCategoryId === cat.id
                    ? 'bg-white text-[#11100E] shadow'
                    : 'border border-white/15 bg-white/5 text-[#CFCAC2] hover:bg-white/10'
                }`}
              >
                {cat.name}
                <span className="mr-1 font-mono text-[9px] opacity-70">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Product Tile Strip (horizontal in compact walkthrough mode, crisp grid in studio!) */}
      <div
        className={
          compact
            ? 'flex gap-2 overflow-x-auto pb-1'
            : 'grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-2'
        }
      >
        {visibleTiles.length === 0 ? (
          <div className="col-span-full flex w-full flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-5 text-center">
            <p className="text-[11px] font-medium text-[#CFCAC2]">
              لا توجد منتجات مطابقة في هذا القسم حالياً
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedCategoryId('all');
                setSearchQuery('');
              }}
              className="mt-2 rounded-full bg-white px-3.5 py-1 text-[10px] font-bold text-[#11100E]"
            >
              عرض الكل ({allTiles.length})
            </button>
          </div>
        ) : (
          visibleTiles.map((tile) => {
            const isApplied = activeTile?.id === tile.id;
            const isBusy = loadingTileId === tile.id;
            return (
              <div
                key={tile.id}
                className={`group flex flex-col overflow-hidden rounded-2xl border transition ${
                  compact ? 'w-24 shrink-0' : ''
                } ${
                  isApplied
                    ? 'border-[#C8A97E] bg-[#C8A97E]/15 ring-1 ring-[#C8A97E]'
                    : 'border-white/12 bg-white/[0.04] hover:border-white/30'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void applyTile(tile)}
                  disabled={isBusy}
                  className="relative aspect-square w-full overflow-hidden bg-black/40 text-right"
                >
                  {tile.imageUrl ? (
                    <img
                      src={tile.imageUrl}
                      alt={tile.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[10px] text-white/40">
                      بدون صورة
                    </div>
                  )}
                  <span className="absolute right-1 top-1 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#E8BE78] backdrop-blur-sm">
                    {tile.widthCm}×{tile.heightCm}
                  </span>
                  {isBusy && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-[10px] font-bold text-white">
                      ...
                    </div>
                  )}
                </button>
                <div className="flex flex-1 flex-col justify-between p-1.5">
                  <button type="button" onClick={() => void applyTile(tile)} className="text-right">
                    <p className="line-clamp-1 text-[10px] font-bold text-white">{tile.name}</p>
                    {!compact && showPrices && tile.pricePerMeter > 0 && (
                      <p className="mt-0.5 font-mono text-[9px] text-[#C8A97E]">
                        {formatCurrencyAmount(tile.pricePerMeter, settings.currency)} / م²
                      </p>
                    )}
                  </button>
                  {!compact && tile.productId && (
                    <button
                      type="button"
                      onClick={() => openProductInfo(tile.productId)}
                      className="mt-1 flex w-full items-center justify-center gap-1 rounded-md border border-white/15 bg-white/5 py-1 text-[9px] font-semibold text-[#E6DFD3] transition hover:bg-white hover:text-[#11100E]"
                    >
                      <ExternalLink className="h-2.5 w-2.5" />
                      معلومات المنتج
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Wall Height (BUTTONS ONLY — NO range slider!) & 3-Position Decorative Borders */}
      {!isFloorSelected && (
        <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-bold text-white">طول السيراميك على الضلع</span>
              <span className="font-mono text-[#C8A97E]">{Math.round(activeWallHeightM * 100)} سم</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {HEIGHT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setWallHeightRatioForTargets(opt.id)}
                  className={`flex h-10 flex-col items-center justify-center rounded-xl border text-[11px] font-bold transition ${
                    activeWallRatio === opt.id
                      ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E]'
                      : 'border-white/15 bg-white/5 text-white hover:border-[#C8A97E]/60'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="text-[9px] font-mono opacity-80">{opt.sub}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Quick link to the dedicated Borders section (الإزارات) */}
          <button
            type="button"
            onClick={() => {
              if (firstPerson) {
                setFpTab('borders');
                setFpPanelOpen(true);
              } else {
                setActiveTab('borders');
              }
            }}
            className="flex w-full items-center justify-between rounded-xl border border-[#C8A97E]/45 bg-[#C8A97E]/10 px-3 py-2 text-[11px] font-bold text-[#E8BE78] transition hover:bg-[#C8A97E]/20"
          >
            <span className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5" />
              قسم الإزارات بأبعادها الحقيقية
            </span>
            <span className="font-mono text-[10px]">
              {Math.round(borderPieceWidthM * 100)}×{Math.round(borderSize * 100)} سم ←
            </span>
          </button>

          {!compact && (
            <div className="flex items-center justify-between border-t border-white/10 pt-2.5 text-[11px]">
              <span className="font-semibold text-white">لون طلاء الجدار فوق السيراميك</span>
              <div className="flex items-center gap-2">
                {painted && (
                  <button
                    type="button"
                    onClick={() => setPainted(false)}
                    className="text-[10px] text-[#A7A196] underline hover:text-white"
                  >
                    إسمنتي
                  </button>
                )}
                <input
                  type="color"
                  value={paintColor}
                  onChange={(e) => {
                    setPaintColor(e.target.value);
                    setPainted(true);
                  }}
                  className="h-7 w-10 cursor-pointer rounded border border-white/20 bg-transparent"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {!compact && (
        <button
          type="button"
          onClick={() => setCropOpen(true)}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#C8A97E]/60 bg-[#C8A97E]/10 text-xs font-bold text-[#E8BE78] transition hover:bg-[#C8A97E]/20"
        >
          <Upload className="h-4 w-4" />
          جرّب صورة بلاطة من جهازك (محلياً)
        </button>
      )}
    </div>
  );

  const renderLampControls = () => (
    <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-bold text-white">مصباح السقف</span>
        <input
          type="checkbox"
          checked={lampOn}
          onChange={(e) => setLampOn(e.target.checked)}
          className="h-4 w-4 accent-[#C8A97E]"
        />
      </div>
      <label className="block space-y-1">
        <span className="flex justify-between text-[#CFCAC2]">
          <span>قوة الإضاءة</span>
          <span className="font-mono text-[#C8A97E]">{lampPower.toFixed(1)}</span>
        </span>
        <input
          type="range"
          min={0}
          max={2.5}
          step={0.1}
          value={lampPower}
          onChange={(e) => {
            setLampOn(true);
            setLampPower(Number(e.target.value));
          }}
          className="w-full accent-[#C8A97E]"
        />
      </label>
      <label className="block space-y-1">
        <span className="flex justify-between text-[#CFCAC2]">
          <span>حرارة اللون (أبيض ← دافئ)</span>
          <span className="font-mono text-[#C8A97E]">{Math.round(lampWarm * 100)}%</span>
        </span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={lampWarm}
          onChange={(e) => setLampWarm(Number(e.target.value))}
          className="w-full accent-[#C8A97E]"
        />
      </label>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block space-y-1">
          <span className="flex justify-between text-[11px] text-[#CFCAC2]">
            <span>موضع ↔</span>
            <span className="font-mono text-[#C8A97E]">{(lampX * room.W).toFixed(1)}م</span>
          </span>
          <input
            type="range"
            min={0.1}
            max={0.9}
            step={0.01}
            value={lampX}
            onChange={(e) => setLampX(Number(e.target.value))}
            className="w-full accent-[#C8A97E]"
          />
        </label>
        <label className="block space-y-1">
          <span className="flex justify-between text-[11px] text-[#CFCAC2]">
            <span>موضع ↕</span>
            <span className="font-mono text-[#C8A97E]">{(lampZ * room.L).toFixed(1)}م</span>
          </span>
          <input
            type="range"
            min={0.1}
            max={0.9}
            step={0.01}
            value={lampZ}
            onChange={(e) => setLampZ(Number(e.target.value))}
            className="w-full accent-[#C8A97E]"
          />
        </label>
      </div>
    </div>
  );

  const renderSunControls = () => (
    <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-bold text-white">الشباك وضوء الشمس</span>
        <input
          type="checkbox"
          checked={hasWindow}
          onChange={(e) => {
            setHasWindow(e.target.checked);
            if (e.target.checked) smoothLookAt(windowWall, -0.08);
          }}
          className="h-4 w-4 accent-[#C8A97E]"
        />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block space-y-1">
          <span className="flex justify-between text-[11px] text-[#CFCAC2]">
            <span>الوقت</span>
            <span className="font-mono text-[#C8A97E]">{formatClock(sunTime)}</span>
          </span>
          <input
            type="range"
            min={5}
            max={19}
            step={0.25}
            value={sunTime}
            onChange={(e) => {
              setHasWindow(true);
              setSunTime(Number(e.target.value));
            }}
            className="w-full accent-[#C8A97E]"
          />
        </label>
        <label className="block space-y-1">
          <span className="flex justify-between text-[11px] text-[#CFCAC2]">
            <span>شدة الشمس</span>
            <span className="font-mono text-[#C8A97E]">{sunPower.toFixed(1)}</span>
          </span>
          <input
            type="range"
            min={0}
            max={2.5}
            step={0.1}
            value={sunPower}
            onChange={(e) => {
              setHasWindow(true);
              setSunPower(Number(e.target.value));
            }}
            className="w-full accent-[#C8A97E]"
          />
        </label>
      </div>
      <span className="block text-[10px] text-[#A7A196]">
        {!hasWindow
          ? 'فعّل الشباك لمحاكاة دخول أشعة الشمس'
          : sunStatus.on
          ? `الشمس داخلة — ارتفاعها ${Math.round(sunStatus.el * 57.3)}°`
          : 'لا توجد شمس مباشرة من هذا الاتجاه حالياً'}
      </span>
      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1">
          <span className="text-[10px] text-[#CFCAC2]">مكان الشباك</span>
          <select
            value={windowWall}
            onChange={(e) => {
              const w = e.target.value as WallId;
              setWindowWall(w);
              setHasWindow(true);
              smoothLookAt(w, -0.08);
            }}
            className="h-9 w-full rounded-xl border border-white/15 bg-[#1E1C19] px-2 text-xs text-white"
          >
            <option value="left">الضلع الأيسر</option>
            <option value="right">الضلع الأيمن</option>
            <option value="back">الضلع الأمامي</option>
            <option value="front">الضلع الخلفي</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="flex items-center gap-1 text-[10px] text-[#CFCAC2]">
            <Compass className="h-3 w-3 text-[#C8A97E]" />
            الاتجاه
          </span>
          <select
            value={windowDir}
            onChange={(e) => handleWindowDirChange(e.target.value)}
            className="h-9 w-full rounded-xl border border-white/15 bg-[#1E1C19] px-2 text-xs text-white"
          >
            <option value="auto">تلقائي</option>
            <option value="0">جنوب</option>
            <option value="-90">شرق</option>
            <option value="90">غرب</option>
            <option value="180">شمال</option>
          </select>
        </label>
      </div>
      <input
        type="date"
        value={sunDate}
        onChange={(e) => {
          setSunDate(e.target.value);
          setHasWindow(true);
        }}
        className="h-9 w-full rounded-xl border border-white/15 bg-[#1E1C19] px-3 font-mono text-xs text-white"
      />
    </div>
  );

  const renderCalcControls = () => (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2 font-medium text-white">
          <input
            type="checkbox"
            checked={includeWaste10}
            onChange={(e) => setIncludeWaste10(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#C8A97E]"
          />
          إضافة نسبة هدر القص (10%)
        </label>
        <span className="font-mono text-[10px] text-[#C8A97E]" dir="ltr">
          {room.W}×{room.L}×{room.H}m
        </span>
      </div>

      {calculationSummary.rows.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-center text-[#A7A196]">
          اختر كاشي الأرضية أو سيراميك الأضلع ليظهر الحساب الهندسي الحرفي هنا.
        </div>
      ) : (
        <div className="space-y-2">
          {calculationSummary.rows.map((row) => (
            <div key={row.id} className="rounded-2xl border border-white/12 bg-white/[0.04] p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-[#C8A97E]">{SURFACE_NAMES[row.id]}</span>
                  <p className="truncate font-bold text-white">{row.tile.name}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#CFCAC2]">
                    {row.effWCm}×{row.effHCm} سم · عرض: {row.colsLabel} · طول: {row.rowsLabel}
                  </p>
                </div>
                {row.tile.productId && (
                  <button
                    type="button"
                    onClick={() => openProductInfo(row.tile.productId)}
                    className="flex shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[10px] font-bold text-[#11100E] hover:bg-[#FAF9F6]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    المعلومات
                  </button>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2 text-[11px]">
                <span className="text-[#A7A196]">
                  الصافي: <strong className="font-mono text-white">{row.netArea.toFixed(2)} م²</strong>
                </span>
                <div className="text-left">
                  <span className="font-mono font-bold text-[#E8BE78]">{row.calc.breakdownShort}</span>
                  {row.hasPricing && (
                    <span className="block font-mono text-[10px] text-white">
                      {formatCurrencyAmount(row.calc.subtotal, settings.currency)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}

          {calculationSummary.borderLengthM > 0 && (
            <div className="space-y-1.5 rounded-2xl border border-[#C8A97E]/30 bg-[#C8A97E]/10 p-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#E8BE78]">الإزارات (بأبعادها الحقيقية)</span>
                <span className="font-mono font-bold text-white">
                  {calculationSummary.borderLengthM.toFixed(2)} م · {calculationSummary.borderPiecesCount} قطعة
                </span>
              </div>
              {calculationSummary.borderBreakdown.map((br, idx) => (
                <div
                  key={`${br.wall}-${br.slot}-${idx}`}
                  className="flex items-center justify-between text-[10px] text-[#E6DFD3]"
                >
                  <span>
                    {SURFACE_NAMES[br.wall]} · {BORDER_SLOT_LABELS[br.slot]} ({br.name})
                  </span>
                  <span className="font-mono text-[#E8BE78]">
                    {br.pieceWidthCm}×{br.heightCm} سم · {br.pieces} قطعة
                  </span>
                </div>
              ))}
            </div>
          )}

          {showPrices && !calculationSummary.missingPrice && calculationSummary.grandTotal > 0 && (
            <div className="flex items-center justify-between rounded-2xl border border-[#C8A97E]/40 bg-[#C8A97E]/15 px-4 py-3">
              <span className="font-bold text-white">الإجمالي التقديري</span>
              <span className="font-mono text-base font-bold text-[#E8BE78]">
                {formatCurrencyAmount(calculationSummary.grandTotal, settings.currency)}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 pt-1">
        <button
          type="button"
          onClick={handleDownloadSnapshot}
          className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-white text-xs font-bold text-[#11100E] hover:bg-[#FAF9F6]"
        >
          <Download className="h-3.5 w-3.5" />
          تنزيل الصورة
        </button>
        <button
          type="button"
          onClick={() => {
            setFpHudHidden(false);
            setFpPanelOpen(false);
            setFirstPerson(true);
          }}
          className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/5 text-xs font-bold text-white hover:border-[#C8A97E]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          تجول بملء الشاشة
        </button>
      </div>
    </div>
  );

  // Dedicated ultra-clear Walkthrough Categories & Tiles panel:
  // Categories and product tiles are ALWAYS immediately visible with zero scrolling!
  const renderWalkthroughCategoriesPanel = () => (
    <div className="space-y-2.5">
      {/* Row 1: Single-row compact surface switcher */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {([
          ['floor', 'الأرضية'],
          ['back', 'الأمامي'],
          ['right', 'الأيمن'],
          ['left', 'الأيسر'],
          ['front', 'الخلفي'],
          ['walls', 'كل الأضلع'],
        ] as Array<[PlaceTarget, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setPlace(id);
              setSelectedCategoryId('smart');
              smoothLookAt(id);
            }}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
              place === id
                ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E] shadow'
                : 'border-white/20 bg-white/8 text-white/90 hover:border-white/40'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Row 2: Prominent creative Categories bar with live counts */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <span className="shrink-0 pl-0.5 text-[10px] font-bold text-[#E8BE78]">الأقسام:</span>
        <button
          type="button"
          onClick={() => setSelectedCategoryId('smart')}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold transition ${
            selectedCategoryId === 'smart'
              ? 'bg-gradient-to-l from-[#E8BE78] to-[#C8A97E] text-[#11100E] shadow'
              : 'border border-white/20 bg-white/10 text-white hover:bg-white/20'
          }`}
        >
          <Sparkles className="h-3 w-3" />
          <span>{isFloorSelected ? 'كاشي الأرضية' : 'سيراميك الأضلع'}</span>
        </button>
        <button
          type="button"
          onClick={() => setSelectedCategoryId('all')}
          className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
            selectedCategoryId === 'all'
              ? 'bg-white text-[#11100E] shadow'
              : 'border border-white/20 bg-white/10 text-white/90 hover:bg-white/20'
          }`}
        >
          الكل ({allTiles.length})
        </button>
        {categories.map((cat) => {
          const count = categoryTileCounts[cat.id] ?? 0;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategoryId(cat.id)}
              className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                selectedCategoryId === cat.id
                  ? 'bg-white text-[#11100E] shadow'
                  : 'border border-white/20 bg-white/10 text-white/90 hover:bg-white/20'
              }`}
            >
              {cat.name}
              <span className="mr-1 font-mono text-[9px] opacity-75">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Row 3: Crisp horizontal tile carousel */}
      {visibleTiles.length === 0 ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-dashed border-white/20 bg-white/5 px-3.5 py-3 text-[11px] text-[#E6DFD3]">
          <span>لا توجد منتجات في هذا القسم حالياً</span>
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className="shrink-0 rounded-full bg-white px-3 py-1 text-[10px] font-bold text-[#11100E]"
          >
            عرض الكل ({allTiles.length})
          </button>
        </div>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {visibleTiles.map((tile) => {
            const isApplied = activeTile?.id === tile.id;
            const isBusy = loadingTileId === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => void applyTile(tile)}
                disabled={isBusy}
                className={`group flex w-[92px] shrink-0 flex-col overflow-hidden rounded-2xl border text-right transition active:scale-95 ${
                  isApplied
                    ? 'border-[#E8BE78] bg-[#C8A97E]/25 ring-1 ring-[#E8BE78]'
                    : 'border-white/18 bg-black/35 hover:border-white/45'
                }`}
              >
                <div className="relative h-[68px] w-full overflow-hidden bg-black/40">
                  {tile.imageUrl ? (
                    <img
                      src={tile.imageUrl}
                      alt={tile.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[9px] text-white/50">
                      بدون صورة
                    </div>
                  )}
                  <span className="absolute right-1 top-1 rounded bg-black/75 px-1 py-0.5 font-mono text-[8px] font-bold text-[#E8BE78]">
                    {tile.widthCm}×{tile.heightCm}
                  </span>
                  {isBusy && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-[10px] font-bold text-white">
                      ...
                    </div>
                  )}
                </div>
                <div className="p-1.5">
                  <p className="line-clamp-1 text-[10px] font-bold text-white">{tile.name}</p>
                  {showPrices && tile.pricePerMeter > 0 && (
                    <p className="truncate font-mono text-[8px] text-[#E8BE78]">
                      {formatCurrencyAmount(tile.pricePerMeter, settings.currency)}/م²
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Row 4: Compact wall height buttons + jump to dedicated الإزارات section */}
      {!isFloorSelected && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/12 pt-2">
          <span className="text-[10px] font-bold text-[#CFCAC2]">الارتفاع:</span>
          {HEIGHT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setWallHeightRatioForTargets(opt.id)}
              className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold transition ${
                activeWallRatio === opt.id
                  ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E]'
                  : 'border-white/20 bg-white/8 text-white hover:border-[#C8A97E]/60'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setFpTab('borders');
              setFpPanelOpen(true);
            }}
            className="mr-auto inline-flex items-center gap-1 rounded-lg border border-[#E8BE78]/60 bg-[#C8A97E]/20 px-2.5 py-1 text-[10px] font-bold text-[#E8BE78]"
          >
            <Layers className="h-3 w-3" />
            <span>الإزارات</span>
          </button>
        </div>
      )}
    </div>
  );

  // Dedicated independent BORDERS section (الإزارات) with exact real-world piece length & height
  const renderBordersControls = () => {
    const wallWidthM = activeWallRef === 'left' || activeWallRef === 'right' ? room.L : room.W;
    const heightCm = Math.round(borderSize * 100);
    const pieceWidthCm = Math.round(borderPieceWidthM * 100);
    const pieceFitReadout = formatCutReadout(wallWidthM, pieceWidthCm);
    const activeBorderData = activeBorderCfg?.[activeBorderSlot] ?? null;

    return (
      <div className="space-y-3 text-xs">
        {/* Wall selector specifically for borders */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-2.5">
          <p className="mb-1.5 text-[10px] font-bold text-[#C8A97E]">اختر الضلع لتطبيق الإزارة:</p>
          <div className="grid grid-cols-5 gap-1">
            {([
              ['back', 'الأمامي'],
              ['right', 'الأيمن'],
              ['left', 'الأيسر'],
              ['front', 'الخلفي'],
              ['walls', 'كل الأضلع'],
            ] as Array<[PlaceTarget, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setPlace(id);
                  smoothLookAt(id);
                }}
                className={`rounded-lg border py-1.5 text-[10px] font-bold transition ${
                  place === id || (place === 'floor' && id === 'walls')
                    ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E]'
                    : 'border-white/15 bg-white/5 text-[#E6DFD3] hover:border-white/35'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 3 Independent Border Slots */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <p className="mb-2 text-[11px] font-bold text-white">موضع الإزارة (يمكن تفعيل الثلاثة معاً):</p>
          <div className="grid grid-cols-3 gap-1.5">
            {(['bottom', 'middle', 'top'] as BorderSlot[]).map((slot) => {
              const isSelected = activeBorderSlot === slot;
              const appliedHere = activeBorderCfg?.[slot];
              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setActiveBorderSlot(slot)}
                  className={`rounded-xl border px-1.5 py-2 text-[10px] font-bold transition ${
                    isSelected
                      ? 'border-[#E8BE78] bg-[#C8A97E]/25 text-white ring-1 ring-[#E8BE78]/60'
                      : 'border-white/15 bg-white/5 text-[#CFCAC2] hover:border-white/35'
                  }`}
                >
                  <span className="block">{BORDER_SLOT_LABELS[slot]}</span>
                  <span className={`mt-0.5 block text-[9px] ${appliedHere ? 'text-[#E8BE78]' : 'text-white/40'}`}>
                    {appliedHere ? `✓ ${appliedHere.name}` : 'غير مفعّلة'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Exact Real-World Dimensions Relative to Room Wall */}
        <div className="space-y-3 rounded-2xl border border-[#C8A97E]/35 bg-[#C8A97E]/[0.07] p-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-white">الأبعاد الحقيقية للإزارة (سم)</span>
            <span className="font-mono text-[11px] font-bold text-[#E8BE78]" dir="ltr">
              {pieceWidthCm} × {heightCm} cm
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="block text-[10px] text-[#CFCAC2]">ارتفاع الإزارة (سم)</span>
              <input
                type="number"
                min={3}
                max={40}
                step={1}
                value={heightCm}
                onChange={(e) => {
                  const val = Math.max(3, Math.min(40, Number(e.target.value) || 12));
                  updateBorderDimsForTargets(val, pieceWidthCm);
                }}
                dir="ltr"
                className="h-9 w-full rounded-xl border border-white/20 bg-black/40 px-2.5 text-center font-mono text-xs font-bold text-white focus:border-[#E8BE78] focus:outline-none"
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {[8, 10, 12, 15, 20].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateBorderDimsForTargets(v, pieceWidthCm)}
                    className={`rounded-md border px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                      heightCm === v
                        ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E]'
                        : 'border-white/15 bg-white/5 text-[#CFCAC2]'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </label>

            <label className="space-y-1">
              <span className="block text-[10px] text-[#CFCAC2]">طول القطعة الواحدة (سم)</span>
              <input
                type="number"
                min={10}
                max={250}
                step={1}
                value={pieceWidthCm}
                onChange={(e) => {
                  const val = Math.max(10, Math.min(250, Number(e.target.value) || 60));
                  updateBorderDimsForTargets(heightCm, val);
                }}
                dir="ltr"
                className="h-9 w-full rounded-xl border border-white/20 bg-black/40 px-2.5 text-center font-mono text-xs font-bold text-white focus:border-[#E8BE78] focus:outline-none"
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {[30, 40, 60, 90, 120].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateBorderDimsForTargets(heightCm, v)}
                    className={`rounded-md border px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                      pieceWidthCm === v
                        ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E]'
                        : 'border-white/15 bg-white/5 text-[#CFCAC2]'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </label>
          </div>

          {/* Exact literal match readout vs selected room wall */}
          <div className="rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-[10px] text-[#E6DFD3]">
            <span className="font-bold text-[#E8BE78]">{SURFACE_NAMES[activeWallRef]}:</span>{' '}
            طول الضلع <strong className="font-mono text-white">{wallWidthM.toFixed(2)} م</strong> ÷{' '}
            <strong className="font-mono text-white">{pieceWidthCm} سم</strong> ={' '}
            <strong className="font-mono text-[#E8BE78]">{pieceFitReadout}</strong>
          </div>
        </div>

        {/* Pattern Gallery & Local Photo Upload */}
        <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-white">شكل الإزارة ({BORDER_SLOT_LABELS[activeBorderSlot]})</span>
            <label className="cursor-pointer rounded-lg border border-[#C8A97E]/60 bg-[#C8A97E]/10 px-2.5 py-1 text-[10px] font-bold text-[#E8BE78] hover:bg-[#C8A97E]/20">
              رفع صورة إزارة
              <input type="file" accept="image/*" hidden onChange={handleUploadCustomBorder} />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => applyBorderToSlot(activeBorderSlot, null)}
              className={`flex h-14 items-center justify-center rounded-xl border text-[11px] font-bold transition ${
                currentSlotBorderName === 'بدون'
                  ? 'border-[#E8BE78] bg-[#C8A97E] text-[#11100E]'
                  : 'border-white/15 bg-white/5 text-white hover:border-white/35'
              }`}
            >
              بدون
            </button>
            {allBorders.map((b) => (
              <button
                key={b.name}
                type="button"
                onClick={() => applyBorderToSlot(activeBorderSlot, b)}
                className={`flex h-14 flex-col items-center justify-center gap-1 rounded-xl border p-1.5 text-[10px] font-bold transition ${
                  currentSlotBorderName === b.name
                    ? 'border-[#E8BE78] bg-[#C8A97E]/25 text-white ring-1 ring-[#E8BE78]'
                    : 'border-white/15 bg-white/5 text-[#E6DFD3] hover:border-white/35'
                }`}
              >
                <img src={b.imgDataUrl} alt={b.name} className="h-5 w-full rounded object-cover" />
                <span>{b.name}</span>
              </button>
            ))}
          </div>

          {activeBorderData && (
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  applyBorderToSlot(activeBorderSlot, activeBorderData, true);
                  showToast(`تم تطبيق إزارة ${activeBorderData.name} على جميع الأضلع`);
                }}
                className="rounded-xl bg-white py-2 text-[10px] font-bold text-[#11100E] hover:bg-[#FAF9F6]"
              >
                تطبيق على كل الأضلع
              </button>
              <button
                type="button"
                onClick={() => {
                  applyBorderToSlot(activeBorderSlot, null, true);
                  showToast(`تمت إزالة إزارة ${BORDER_SLOT_LABELS[activeBorderSlot]} من كل الأضلع`);
                }}
                className="rounded-xl border border-rose-500/40 bg-rose-950/35 py-2 text-[10px] font-bold text-rose-200 hover:bg-rose-900/50"
              >
                إزالة من كل الأضلع
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  /* ------------------------------------------------------------------------ */
  /*  Render: Step 2 — Mobile-Pinned Split Studio & Full Walkthrough HUD       */
  /* ------------------------------------------------------------------------ */
  return (
    <div
      dir="rtl"
      className={
        firstPerson
          ? 'fixed inset-0 z-50 bg-black text-[#FAF9F6]'
          : 'flex h-[100dvh] flex-col overflow-hidden bg-[#11100E] text-[#FAF9F6] lg:block lg:h-auto lg:min-h-screen lg:overflow-visible'
      }
    >
      {/* Compact Header (hidden during walkthrough) */}
      {!firstPerson && (
        <header className="z-30 shrink-0 border-b border-white/10 bg-[#11100E]/95 backdrop-blur-xl lg:sticky lg:top-0">
          <div className="mx-auto flex h-13 max-w-7xl items-center justify-between gap-2 px-3 sm:px-6 lg:h-14">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate(backToStorePath)}
                className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-white/20 bg-white/5 px-2.5 text-[11px] font-medium text-white hover:bg-white/15 sm:h-9 sm:px-3 sm:text-xs"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">العودة للمعرض</span>
              </button>
              <div className="min-w-0 truncate">
                <span className="font-display text-sm font-bold text-white sm:text-base">
                  غرفتك 3D
                </span>
                <span className="mr-2 font-mono text-[10px] text-[#C8A97E] sm:text-[11px]" dir="ltr">
                  {room.W}×{room.L}×{room.H}m
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftW(String(room.W));
                  setDraftL(String(room.L));
                  setDraftH(String(room.H));
                  setStep('dims');
                }}
                className="flex h-8 items-center gap-1 rounded-full border border-white/20 bg-white/5 px-2.5 text-[11px] font-medium text-[#E6DFD3] hover:border-[#C8A97E] sm:h-9 sm:px-3 sm:text-xs"
              >
                <Ruler className="h-3.5 w-3.5 text-[#C8A97E]" />
                <span>الأبعاد</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFpHudHidden(false);
                  setFpPanelOpen(false);
                  setFirstPerson(true);
                }}
                className="flex h-8 items-center gap-1 rounded-full bg-gradient-to-l from-[#E8BE78] to-[#C8A97E] px-3 text-[11px] font-bold text-[#11100E] hover:brightness-105 active:scale-95 sm:h-9 sm:px-3.5 sm:text-xs"
              >
                <Footprints className="h-3.5 w-3.5" />
                <span>تجوّل</span>
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Split Layout: ALWAYS pinned live room preview at TOP on mobile, independent scroll below! */}
      <div
        className={
          firstPerson
            ? 'relative h-full w-full'
            : 'mx-auto flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:max-w-7xl lg:grid-cols-[1.25fr_440px] lg:gap-4 lg:overflow-visible lg:p-5'
        }
      >
        {/* Pinned 3D Room Canvas Viewport */}
        <div
          className={
            firstPerson
              ? 'relative h-full w-full bg-black'
              : `relative shrink-0 overflow-hidden bg-black transition-[height] duration-300 lg:sticky lg:top-[4.5rem] lg:h-[calc(100vh-6rem)] lg:rounded-3xl lg:border lg:border-white/15 lg:shadow-2xl ${
                  mobileCanvasTall ? 'h-[56dvh]' : 'h-[41dvh]'
                }`
          }
        >
          {webglError ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <p className="text-sm font-semibold text-white">{webglError}</p>
              <button
                type="button"
                onClick={() => onNavigate(backToStorePath)}
                className="mt-4 rounded-full bg-white px-5 py-2 text-xs font-bold text-[#11100E]"
              >
                العودة إلى المتجر
              </button>
            </div>
          ) : (
            <canvas
              ref={displayCanvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={() => {
                pointerRef.current.active = false;
              }}
              className="block h-full w-full touch-none bg-black"
            />
          )}

          {/* Toast Feedback Banner */}
          {toastMsg && !(firstPerson && fpHudHidden) && (
            <div
              className={`pointer-events-none absolute inset-x-3 z-20 mx-auto max-w-md rounded-2xl border border-[#C8A97E]/40 bg-[#11100E]/82 px-3.5 py-2 text-center text-[11px] font-medium text-[#FAF9F6] shadow-xl backdrop-blur-md ${
                firstPerson ? 'top-16' : 'top-2.5'
              }`}
            >
              {toastMsg}
            </div>
          )}

          {/* Mobile Viewport Size Toggle */}
          {!firstPerson && (
            <button
              type="button"
              onClick={() => setMobileCanvasTall((v) => !v)}
              aria-label="تغيير حجم شاشة المعاينة"
              className="absolute left-2.5 top-2.5 z-10 flex h-8 items-center gap-1 rounded-full border border-white/25 bg-[#11100E]/80 px-2.5 text-[10px] font-bold text-white backdrop-blur-md lg:hidden"
            >
              {mobileCanvasTall ? (
                <>
                  <Minimize2 className="h-3 w-3 text-[#C8A97E]" />
                  <span>تصغير</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3 w-3 text-[#C8A97E]" />
                  <span>تكبير</span>
                </>
              )}
            </button>
          )}

          {/* Live Literal Dimensions Readout + Rotate + Read Info Button */}
          {!firstPerson && (
            <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 flex flex-wrap items-end justify-between gap-2">
              <div className="pointer-events-auto rounded-xl border border-white/15 bg-[#11100E]/84 px-2.5 py-1.5 text-[10px] backdrop-blur-md sm:rounded-2xl sm:px-3 sm:py-2 sm:text-[11px]">
                <span className="font-bold text-[#C8A97E]">
                  {place === 'walls' ? 'كل الأضلع' : SURFACE_NAMES[place]}
                </span>
                <span className="mx-1 text-white/30">·</span>
                <span className="font-mono text-white/95" dir="ltr">
                  {activeSurfaceSpan.wM.toFixed(1)}×{activeSurfaceSpan.hM.toFixed(1)}m
                </span>
                {activeTileCountGrid && activeTile && (
                  <div className="mt-0.5 font-mono text-[9px] text-[#E6DFD3] sm:text-[10px]">
                    {activeTileCountGrid.effWCm}×{activeTileCountGrid.effHCm} سم · {activeTileCountGrid.colsLabel}
                  </div>
                )}
              </div>

              <div className="pointer-events-auto flex items-center gap-1.5">
                {activeTile && (
                  <button
                    type="button"
                    onClick={handleToggleRotate}
                    title="تدوير اتجاه البلاطة 90°"
                    className="flex h-8 items-center gap-1 rounded-full border border-white/25 bg-[#11100E]/85 px-2.5 text-[10px] font-semibold text-white backdrop-blur-md sm:h-9 sm:px-3 sm:text-[11px]"
                  >
                    <RotateCw className="h-3 w-3 text-[#C8A97E]" />
                    <span>90°</span>
                  </button>
                )}
                {activeTile?.productId && (
                  <button
                    type="button"
                    onClick={() => openProductInfo(activeTile.productId)}
                    className="flex h-8 items-center gap-1 rounded-full bg-white px-3 text-[10px] font-bold text-[#11100E] shadow-lg sm:h-9 sm:px-3.5 sm:text-[11px]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>معلومات المنتج</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* First-Person Walkthrough: Unobstructed Preview + Creative Hide/Show Layer + Bottom Glass Dock */}
          {firstPerson && (
            <>
              {/* Minimal floating restore button when ALL HUD layers are creatively hidden */}
              {fpHudHidden ? (
                <button
                  type="button"
                  onClick={() => setFpHudHidden(false)}
                  aria-label="إظهار الأدوات"
                  className="group absolute left-3 top-3 z-40 flex h-10 items-center gap-2 rounded-full border border-[#E8BE78]/60 bg-[#11100E]/55 px-4 text-xs font-bold text-white shadow-xl backdrop-blur-md transition duration-300 hover:bg-[#11100E]/80 active:scale-95"
                >
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#E8BE78]" />
                  <Eye className="h-4 w-4 text-[#E8BE78]" />
                  <span>إظهار الأدوات</span>
                </button>
              ) : (
                <>
                  {/* Slim Floating Top Bar (leaves entire center of room wide open!) */}
                  <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex items-center justify-between gap-2 transition-all duration-300">
                    <button
                      type="button"
                      onClick={() => {
                        setFpHudHidden(false);
                        setFirstPerson(false);
                      }}
                      className="pointer-events-auto flex h-9 items-center gap-1.5 rounded-full border border-white/25 bg-[#11100E]/55 px-3 text-xs font-bold text-white shadow-lg backdrop-blur-md transition hover:bg-[#11100E]/80"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>خروج</span>
                    </button>

                    <div className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-[#11100E]/45 px-3 py-1.5 text-[11px] backdrop-blur-md sm:flex">
                      <span className="font-bold text-[#E8BE78]">
                        {place === 'walls' ? 'كل الأضلع' : SURFACE_NAMES[place]}
                      </span>
                      <span className="text-white/30">·</span>
                      <span className="font-mono text-white/95" dir="ltr">
                        {room.W}×{room.L}×{room.H}m
                      </span>
                    </div>

                    <div className="pointer-events-auto flex items-center gap-1.5">
                      {activeTile?.productId && (
                        <button
                          type="button"
                          onClick={() => openProductInfo(activeTile.productId)}
                          className="flex h-9 items-center gap-1.5 rounded-full bg-white/95 px-3 text-[11px] font-bold text-[#11100E] shadow-lg transition hover:bg-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">معلومات المنتج</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setFpHudHidden(true)}
                        title="إخفاء جميع الطبقات لمعاينة صافية"
                        className="flex h-9 items-center gap-1.5 rounded-full border border-[#E8BE78]/50 bg-[#11100E]/60 px-3 text-[11px] font-bold text-[#FAF9F6] shadow-lg backdrop-blur-md transition hover:border-[#E8BE78] hover:bg-[#C8A97E] hover:text-[#11100E]"
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                        <span>معاينة صافية</span>
                      </button>
                    </div>
                  </div>

                  {/* Virtual Touch Joystick — cleanly floats above bottom bar without covering center */}
                  <div
                    ref={joyRef}
                    onPointerDown={(e) => {
                      joyVecRef.current.pointerId = e.pointerId;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      updateJoystick(e.clientX, e.clientY);
                    }}
                    onPointerMove={(e) => {
                      if (joyVecRef.current.pointerId === e.pointerId) {
                        updateJoystick(e.clientX, e.clientY);
                      }
                    }}
                    onPointerUp={() => {
                      joyVecRef.current = { x: 0, y: 0, pointerId: -1 };
                      if (joyKnobRef.current) joyKnobRef.current.style.transform = '';
                    }}
                    onPointerCancel={() => {
                      joyVecRef.current = { x: 0, y: 0, pointerId: -1 };
                      if (joyKnobRef.current) joyKnobRef.current.style.transform = '';
                    }}
                    className={`absolute left-4 z-20 h-24 w-24 touch-none rounded-full border-2 border-white/40 bg-black/30 backdrop-blur-sm transition-all duration-300 sm:h-28 sm:w-28 ${
                      fpPanelOpen
                        ? 'pointer-events-none bottom-24 scale-90 opacity-0 sm:pointer-events-auto sm:scale-100 sm:opacity-100'
                        : 'bottom-20 scale-100 opacity-100'
                    }`}
                  >
                    <div
                      ref={joyKnobRef}
                      className="absolute left-[28px] top-[28px] h-9 w-9 rounded-full bg-white/80 shadow-lg sm:left-[34px] sm:top-[34px] sm:h-10 sm:w-10"
                    />
                  </div>

                  {!fpPanelOpen && (
                    <div className="pointer-events-none absolute bottom-20 right-3.5 z-20 rounded-full bg-black/45 px-3 py-1 text-[10px] text-white/85 backdrop-blur-sm">
                      اسحب للالتفات · اضغط على أي جدار لاختياره
                    </div>
                  )}

                  {/* Creative Bottom Translucent Glass Sheet & Floating Tab Capsule */}
                  <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center px-2.5 pb-2.5 sm:px-4 sm:pb-3.5">
                    {/* Expandable Glass Content Drawer — floats gently at bottom edge so room stays wide open */}
                    <div
                      className={`pointer-events-auto w-full max-w-2xl origin-bottom overflow-hidden rounded-3xl border border-white/18 bg-[#11100E]/72 shadow-2xl backdrop-blur-xl transition-all duration-300 ease-out ${
                        fpPanelOpen
                          ? 'mb-2 max-h-[42dvh] translate-y-0 opacity-100'
                          : 'pointer-events-none mb-0 max-h-0 translate-y-4 border-transparent opacity-0'
                      }`}
                    >
                      <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2">
                        <div className="flex items-center gap-2">
                          <span className="h-1 w-8 rounded-full bg-white/30" />
                          <span className="text-[11px] font-bold text-[#E8BE78]">
                            {fpTab === 'tiles'
                              ? 'الأقسام والسيراميك'
                              : fpTab === 'borders'
                              ? 'الإزارات بأبعادها الحقيقية'
                              : fpTab === 'lamp'
                              ? 'إضاءة الغرفة'
                              : fpTab === 'sun'
                              ? 'الشباك وأشعة الشمس'
                              : 'الحساب الهندسي'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setFpPanelOpen(false)}
                          className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[10px] font-bold text-white transition hover:bg-white/20"
                        >
                          <span>إخفاء الطبقة</span>
                          <ChevronDown className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="max-h-[calc(42dvh-42px)] overflow-y-auto px-3 pb-3 pt-2.5">
                        {fpTab === 'tiles' && renderWalkthroughCategoriesPanel()}
                        {fpTab === 'borders' && renderBordersControls()}
                        {fpTab === 'lamp' && renderLampControls()}
                        {fpTab === 'sun' && renderSunControls()}
                        {fpTab === 'calc' && renderCalcControls()}
                      </div>
                    </div>

                    {/* Sleek Floating Bottom Tab Capsule (always one tap away!) */}
                    <div className="pointer-events-auto flex w-full max-w-lg items-center gap-1 rounded-full border border-white/22 bg-[#11100E]/68 p-1 shadow-2xl backdrop-blur-xl">
                      {([
                        ['tiles', 'الأقسام', Grid2x2],
                        ['borders', 'الإزارات', Layers],
                        ['lamp', 'الضوء', LampCeiling],
                        ['sun', 'الشمس', Sun],
                        ['calc', 'الحساب', ReceiptText],
                      ] as const).map(([id, label, Icon]) => {
                        const isActive = fpPanelOpen && fpTab === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => {
                              if (fpPanelOpen && fpTab === id) {
                                setFpPanelOpen(false);
                              } else {
                                setFpTab(id);
                                setFpPanelOpen(true);
                              }
                            }}
                            className={`flex flex-1 items-center justify-center gap-1 rounded-full py-2 text-[10px] font-bold transition sm:text-[11px] ${
                              isActive
                                ? 'bg-gradient-to-l from-[#E8BE78] to-[#C8A97E] text-[#11100E] shadow-md'
                                : 'text-white/90 hover:bg-white/12'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Independent Scrolling Control Drawer (ALWAYS visible right under the pinned room on mobile!) */}
        {!firstPerson && (
          <aside className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-white/12 bg-[#171512] lg:max-h-[calc(100vh-6rem)] lg:rounded-3xl lg:border lg:shadow-xl">
            {/* Fixed Tab Bar right at the top seam so thumb switch is instantaneous */}
            <div className="shrink-0 border-b border-white/10 bg-[#171512] px-2.5 pb-2 pt-2.5">
              <div className="grid grid-cols-5 gap-1 rounded-2xl bg-black/40 p-1">
                {([
                  { id: 'tiles' as const, label: 'السيراميك', icon: Grid2x2 },
                  { id: 'borders' as const, label: 'الإزارات', icon: Layers },
                  { id: 'lamp' as const, label: 'الضوء', icon: LampCeiling },
                  { id: 'sun' as const, label: 'الشمس', icon: Sun },
                  { id: 'calc' as const, label: 'الحساب', icon: ReceiptText },
                ]).map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[10px] font-bold transition ${
                        active
                          ? 'bg-gradient-to-l from-[#E8BE78] to-[#C8A97E] text-[#11100E] shadow'
                          : 'text-[#CFCAC2] hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Smoothly Scrolling Tab Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8 pt-3 sm:px-4">
              {activeTab === 'tiles' && renderSurfaceAndTilesControls(false)}
              {activeTab === 'borders' && renderBordersControls()}
              {activeTab === 'lamp' && renderLampControls()}
              {activeTab === 'sun' && renderSunControls()}
              {activeTab === 'calc' && renderCalcControls()}
            </div>
          </aside>
        )}
      </div>

      {/* Modal: Local-Only Custom Tile Photo Perspective Straightener */}
      {cropOpen && (
        <div
          dir="rtl"
          onClick={() => setCropOpen(false)}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-white/15 bg-[#171512] p-5 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">تجربة صورة بلاطة من جهازك</h2>
              <button
                type="button"
                onClick={() => setCropOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#A7A196]">
              تُحفظ الصورة مؤقتاً في جهازك فقط (لا تُرفع إلى السيرفر أو قاعدة البيانات).
            </p>

            <label className="mt-4 flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#C8A97E] bg-[#C8A97E]/10 text-xs font-bold text-[#E8BE78] hover:bg-[#C8A97E]/20">
              <Upload className="h-4 w-4" />
              اختر صورة البلاطة من هاتفك / جهازك
              <input type="file" accept="image/*" hidden onChange={handleUploadCustomTileFile} />
            </label>

            {cropImg && (
              <div className="mt-4 space-y-3">
                <p className="text-[11px] text-[#CFCAC2]">اسحب الدوائر الأربع على زوايا بلاطة واحدة بالضبط:</p>
                <canvas
                  ref={cropCanvasRef}
                  onPointerDown={(e) => {
                    const cc = cropCanvasRef.current;
                    if (!cc) return;
                    const q = cc.getBoundingClientRect();
                    const x = ((e.clientX - q.left) * cc.width) / q.width;
                    const y = ((e.clientY - q.top) * cc.height) / q.height;
                    const dists = cropPts.map((p) => Math.hypot(p[0] - x, p[1] - y));
                    cropDragIdxRef.current = dists.indexOf(Math.min(...dists));
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    const idx = cropDragIdxRef.current;
                    const cc = cropCanvasRef.current;
                    if (idx < 0 || !cc || !cropImg) return;
                    const q = cc.getBoundingClientRect();
                    const x = Math.max(0, Math.min(cc.width, ((e.clientX - q.left) * cc.width) / q.width));
                    const y = Math.max(0, Math.min(cc.height, ((e.clientY - q.top) * cc.height) / q.height));
                    const nextPts = cropPts.map((p, i) => (i === idx ? ([x, y] as [number, number]) : p));
                    setCropPts(nextPts);
                    drawCropOverlay(cropImg, nextPts);
                  }}
                  onPointerUp={() => {
                    cropDragIdxRef.current = -1;
                    if (cropImg && cropSrcData) drawCropOverlay(cropImg, cropPts, cropSrcData);
                  }}
                  className="w-full touch-none rounded-xl border border-white/15"
                />
                <p className="text-[11px] text-[#CFCAC2]">معاينة التكرار على الأرض:</p>
                <canvas ref={prevCanvasRef} width={240} height={240} className="mx-auto rounded-xl border border-white/15" />
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
              <input
                value={cropName}
                onChange={(e) => setCropName(e.target.value)}
                placeholder="اسم البلاطة"
                className="col-span-2 h-10 rounded-xl border border-white/15 bg-white/5 px-3 text-white"
              />
              <label className="space-y-1">
                <span className="text-[10px] text-[#A7A196]">العرض (سم)</span>
                <input
                  type="number"
                  value={cropWidthCm}
                  onChange={(e) => setCropWidthCm(e.target.value)}
                  className="h-10 w-full rounded-xl border border-white/15 bg-white/5 px-3 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#A7A196]">الطول (سم)</span>
                <input
                  type="number"
                  value={cropHeightCm}
                  onChange={(e) => setCropHeightCm(e.target.value)}
                  className="h-10 w-full rounded-xl border border-white/15 bg-white/5 px-3 font-mono text-white"
                />
              </label>
              <label className="col-span-2 space-y-1">
                <span className="text-[10px] text-[#A7A196]">اللمعان (0 مطفي — 10 مرايا)</span>
                <input
                  type="range"
                  min={0}
                  max={10}
                  value={cropGloss}
                  onChange={(e) => setCropGloss(e.target.value)}
                  className="w-full accent-[#C8A97E]"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={!cropImg}
              onClick={() => void handleApplyCroppedTile()}
              className="mt-5 h-11 w-full rounded-xl bg-gradient-to-l from-[#E8BE78] to-[#C8A97E] text-xs font-bold text-[#11100E] disabled:opacity-40"
            >
              اعتماد البلاطة وتطبيقها في الغرفة
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
