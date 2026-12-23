#!/usr/bin/env node
/**
 * Fast, headless Node.js conformance runner for SMB (simulation + 2D Three.js GameRenderer).
 *
 * Usage:
 *   node scripts/run_conformance.mjs --game smb --tier smoke|full|stress|all
 *   node scripts/run_conformance.mjs --game smb --case smoke_fast --max-frame 200
 *   node scripts/run_conformance.mjs --game smb --case smoke_fast --frame 0 --save-png /tmp/f0.png
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {register} from 'tsx/esm/api';

register();

const BASE_URL = process.env.CONFORMANCE_URL || 'http://127.0.0.1:8790';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SMB_ROOT = path.join(ROOT, 'games/smb');
const GFX_ROOT = path.join(SMB_ROOT, 'assets/graphics');

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        opts[k] = true;
      } else {
        opts[k] = next;
        i++;
      }
    }
  }
  return opts;
}

// ---------------------------------------------------------------------------
// Minimal headless Canvas2D + DOM + fetch shim so games/smb/src/renderer.ts
// runs verbatim in pure Node.js with zero browser overhead.
// ---------------------------------------------------------------------------
class HeadlessImageData {
  constructor(width, height, data) {
    this.width = width;
    this.height = height;
    this.data = data || new Uint8ClampedArray(width * height * 4);
  }
}

class HeadlessCanvas2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.stack = [];
    this.tx = 0;
    this.ty = 0;
    this.sx = 1;
    this.sy = 1;
  }
  save() {
    this.stack.push([this.tx, this.ty, this.sx, this.sy]);
  }
  restore() {
    const s = this.stack.pop();
    if (s) [this.tx, this.ty, this.sx, this.sy] = s;
  }
  translate(x, y) {
    this.tx += x * this.sx;
    this.ty += y * this.sy;
  }
  scale(x, y) {
    this.sx *= x;
    this.sy *= y;
  }
  clearRect(x, y, w, h) {
    const c = this.canvas._ensureData();
    const {width, height, data} = c;
    c._ver++;
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.floor(x + w)), y1 = Math.min(height, Math.floor(y + h));
    for (let yy = y0; yy < y1; yy++) {
      const row = yy * width * 4;
      data.fill(0, row + x0 * 4, row + x1 * 4);
    }
  }
  drawImage(img, ...args) {
    const srcW = img.width, srcH = img.height, srcData = img.data;
    let sx = 0, sy = 0, sw = srcW, sh = srcH, dx = 0, dy = 0, dw = srcW, dh = srcH;
    if (args.length === 2) {
      [dx, dy] = args;
    } else if (args.length === 4) {
      [dx, dy, dw, dh] = args;
    } else if (args.length === 8) {
      [sx, sy, sw, sh, dx, dy, dw, dh] = args;
    }
    const c = this.canvas._ensureData();
    const {width: dstW, height: dstH, data: dstData} = c;
    c._ver++;
    const flipX = this.sx < 0;
    const flipY = this.sy < 0;
    const ox = Math.round(this.tx + dx * this.sx);
    const oy = Math.round(this.ty + dy * this.sy);
    // Fast path: 1:1 unflipped integer blit using Uint32Array
    if (!flipX && !flipY && sw === dw && sh === dh && (sx | 0) === sx && (sy | 0) === sy && (dw | 0) === dw && (dh | 0) === dh) {
      const pyStart = Math.max(0, -sy, -oy);
      const pyEnd = Math.min(dh, srcH - sy, dstH - oy);
      const pxStart = Math.max(0, -sx, -ox);
      const pxEnd = Math.min(dw, srcW - sx, dstW - ox);
      if (pxStart >= pxEnd || pyStart >= pyEnd) return;
      const src32 = new Uint32Array(srcData.buffer, srcData.byteOffset, srcW * srcH);
      const dst32 = new Uint32Array(dstData.buffer, dstData.byteOffset, dstW * dstH);
      for (let py = pyStart; py < pyEnd; py++) {
        let si = (sy + py) * srcW + sx + pxStart;
        let di = (oy + py) * dstW + ox + pxStart;
        const count = pxEnd - pxStart;
        for (let k = 0; k < count; k++, si++, di++) {
          const v = src32[si];
          const sa = v >>> 24;
          if (sa === 0) continue;
          if (sa === 255) {
            dst32[di] = v;
          } else {
            const sOff = si << 2, dOff = di << 2;
            const a = sa / 255, ia = 1 - a;
            dstData[dOff] = Math.round(srcData[sOff] * a + dstData[dOff] * ia);
            dstData[dOff + 1] = Math.round(srcData[sOff + 1] * a + dstData[dOff + 1] * ia);
            dstData[dOff + 2] = Math.round(srcData[sOff + 2] * a + dstData[dOff + 2] * ia);
            dstData[dOff + 3] = Math.min(255, Math.round(sa + dstData[dOff + 3] * ia));
          }
        }
      }
      return;
    }
    for (let py = 0; py < dh; py++) {
      const iy = sy + Math.floor((py * sh) / dh);
      if (iy < 0 || iy >= srcH) continue;
      const outY = flipY ? oy - 1 - py : oy + py;
      if (outY < 0 || outY >= dstH) continue;
      for (let px = 0; px < dw; px++) {
        const ix = sx + Math.floor((px * sw) / dw);
        if (ix < 0 || ix >= srcW) continue;
        const outX = flipX ? ox - 1 - px : ox + px;
        if (outX < 0 || outX >= dstW) continue;
        const si = (iy * srcW + ix) * 4;
        const sa = srcData[si + 3];
        if (sa === 0) continue;
        const di = (outY * dstW + outX) * 4;
        if (sa === 255) {
          dstData[di] = srcData[si];
          dstData[di + 1] = srcData[si + 1];
          dstData[di + 2] = srcData[si + 2];
          dstData[di + 3] = 255;
        } else {
          const a = sa / 255, ia = 1 - a;
          dstData[di] = Math.round(srcData[si] * a + dstData[di] * ia);
          dstData[di + 1] = Math.round(srcData[si + 1] * a + dstData[di + 1] * ia);
          dstData[di + 2] = Math.round(srcData[si + 2] * a + dstData[di + 2] * ia);
          dstData[di + 3] = Math.min(255, Math.round(sa + dstData[di + 3] * ia));
        }
      }
    }
  }
  getImageData(x, y, w, h) {
    const {width, height, data} = this.canvas._ensureData();
    const out = new Uint8ClampedArray(w * h * 4);
    const pyStart = Math.max(0, -y), pyEnd = Math.min(h, height - y);
    const pxStart = Math.max(0, -x), pxEnd = Math.min(w, width - x);
    if (pxStart < pxEnd && pyStart < pyEnd) {
      const rowBytes = (pxEnd - pxStart) * 4;
      for (let py = pyStart; py < pyEnd; py++) {
        const sOff = ((y + py) * width + (x + pxStart)) * 4;
        const dOff = (py * w + pxStart) * 4;
        out.set(data.subarray(sOff, sOff + rowBytes), dOff);
      }
    }
    return new HeadlessImageData(w, h, out);
  }
  putImageData(imgData, dx, dy) {
    const c = this.canvas._ensureData();
    const {width, height, data} = c;
    c._ver++;
    const sw = imgData.width, sh = imgData.height, src = imgData.data;
    const pyStart = Math.max(0, -dy), pyEnd = Math.min(sh, height - dy);
    const pxStart = Math.max(0, -dx), pxEnd = Math.min(sw, width - dx);
    if (pxStart < pxEnd && pyStart < pyEnd) {
      const rowBytes = (pxEnd - pxStart) * 4;
      for (let py = pyStart; py < pyEnd; py++) {
        const sOff = (py * sw + pxStart) * 4;
        const dOff = ((dy + py) * width + (dx + pxStart)) * 4;
        data.set(src.subarray(sOff, sOff + rowBytes), dOff);
      }
    }
  }
}

class HeadlessCanvas {
  constructor() {
    this._width = 0;
    this._height = 0;
    this._ver = 0;
    this.data = new Uint8ClampedArray(0);
    this._ctx = new HeadlessCanvas2D(this);
  }
  get width() { return this._width; }
  set width(v) { this._width = v; this._ver++; this.data = new Uint8ClampedArray(this._width * this._height * 4); }
  get height() { return this._height; }
  set height(v) { this._height = v; this._ver++; this.data = new Uint8ClampedArray(this._width * this._height * 4); }
  _ensureData() {
    if (this.data.length !== this._width * this._height * 4) {
      this._ver++;
      this.data = new Uint8ClampedArray(this._width * this._height * 4);
    }
    return this;
  }
  getContext(kind) {
    if (kind === '2d') return this._ctx;
    return null;
  }
}

const NES_2C02G_PALETTE = [
  [84,84,84],[0,30,116],[8,16,144],[48,0,136],[68,0,100],[92,0,48],[84,4,0],[60,24,0],
  [32,42,0],[8,58,0],[0,64,0],[0,60,0],[0,50,60],[0,0,0],[0,0,0],[0,0,0],
  [152,150,152],[8,76,196],[48,50,236],[92,30,228],[136,20,176],[160,20,100],[152,34,32],[120,60,0],
  [84,90,0],[40,114,0],[8,124,0],[0,118,40],[0,102,120],[0,0,0],[0,0,0],[0,0,0],
  [236,238,236],[76,154,236],[120,124,236],[176,98,236],[228,84,236],[236,88,180],[236,106,100],[212,136,32],
  [160,170,0],[116,196,0],[76,208,32],[56,204,108],[56,180,204],[60,60,60],[0,0,0],[0,0,0],
  [236,238,236],[168,204,236],[188,188,236],[212,178,236],[236,174,236],[236,174,212],[236,180,176],[228,196,144],
  [204,210,120],[180,222,120],[168,226,144],[152,226,180],[160,214,228],[160,162,160],[0,0,0],[0,0,0],
];
const _srcPalette = JSON.parse(fs.readFileSync(path.join(SMB_ROOT, 'assets/nes-rgb-palette.json'), 'utf8')).colors;
const RGB_TO_2C02G = new Map();
const RGB_TO_2C02G_PACKED = new Map();
for (let i = 0; i < Math.min(_srcPalette.length, NES_2C02G_PALETTE.length); i++) {
  const [r, g, b] = _srcPalette[i];
  const key = (r << 16) | (g << 8) | b;
  if (!RGB_TO_2C02G.has(key)) {
    const m = NES_2C02G_PALETTE[i];
    RGB_TO_2C02G.set(key, m);
    RGB_TO_2C02G_PACKED.set(key, (m[0] | (m[1] << 8) | (m[2] << 16)) >>> 0);
  }
}

function packRgb2C02G(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  const packed = RGB_TO_2C02G_PACKED.get(key);
  return packed !== undefined ? packed : ((r | (g << 8) | (b << 16)) >>> 0);
}

/** Return cached Uint32Array of image pixels pre-mapped to 2C02G RGB (bytes 0..2) + alpha (byte 3). */
function getMappedImage32(img) {
  const ver = img._ver ?? 0;
  if (img._mapped32 && img._mappedVer === ver) return img._mapped32;
  const n = img.width * img.height;
  const src = img.data;
  const out = new Uint32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = src[p + 3];
    if (a === 0) {
      out[i] = 0;
    } else {
      const key = (src[p] << 16) | (src[p + 1] << 8) | src[p + 2];
      const mapped = RGB_TO_2C02G_PACKED.get(key);
      const rgb = mapped !== undefined ? mapped : (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16));
      out[i] = (rgb | (a << 24)) >>> 0;
    }
  }
  img._mapped32 = out;
  img._mappedVer = ver;
  return out;
}

function installHeadlessShims(THREE) {
  // 1. Minimal document.createElement('canvas')
  if (!globalThis.document) {
    globalThis.document = {
      createElement(tag) {
        if (tag === 'canvas') return new HeadlessCanvas();
        return {};
      },
    };
  }
  // 2. Patch global fetch so /assets/graphics/... reads straight from disk
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (typeof url === 'string' && url.startsWith('/assets/graphics/')) {
      const rel = url.slice('/assets/graphics/'.length);
      const fp = path.join(GFX_ROOT, rel);
      const buf = fs.readFileSync(fp);
      return {
        ok: true,
        status: 200,
        async json() { return JSON.parse(buf.toString('utf8')); },
        async text() { return buf.toString('utf8'); },
        async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
      };
    }
    return origFetch(url, opts);
  };
  // 3. Patch THREE.TextureLoader.prototype.loadAsync to decode PNGs via pngjs
  THREE.TextureLoader.prototype.loadAsync = async function loadAsync(url) {
    const rel = url.replace(/^\/?assets\/graphics\//, '');
    const fp = path.join(GFX_ROOT, rel);
    const png = PNG.sync.read(fs.readFileSync(fp));
    const tex = new THREE.Texture({width: png.width, height: png.height, data: png.data});
    tex.needsUpdate = true;
    return tex;
  };
  // 4. Patch THREE.WebGLRenderer to a pure-Node software rasterizer
  //    that renders the exact Three.js orthographic pixel scene (256x240)
  //    with z-buffer, transparentSort, flipX/flipY, and stencil support.
  class SoftwareWebGLRenderer {
    constructor() {
      this.width = 256;
      this.height = 240;
      this.clearR = 0;
      this.clearG = 0;
      this.clearB = 0;
      this.clearPacked = 0;
      this.transparentSort = null;
      this.outputColorSpace = THREE.SRGBColorSpace;
      this.toneMapping = THREE.NoToneMapping;
      // Pre-mapped 2C02G packed RGB pixels (R | G<<8 | B<<16) for zero-Map-lookup rendering & cropping.
      this.fb32 = new Uint32Array(256 * 240);
      this.depth = new Float32Array(256 * 240);
      this.stencil = new Uint8Array(256 * 240);
      this.stencilDirty = false;
      this.cropRgb = new Uint8Array(240 * 224 * 3);
      this.domElement = { width: 256, height: 240 };
      this._clearCache = new Map();
      this._opaque = [];
      this._transparent = [];
      this._itemPool = [];
      this._tmpColor = new THREE.Color();
    }
    setPixelRatio() {}
    setSize(w, h) {
      this.width = w;
      this.height = h;
    }
    setTransparentSort(fn) {
      this.transparentSort = fn;
    }
    setClearColor(color) {
      if (typeof color === 'string') {
        let cached = this._clearCache.get(color);
        if (!cached) {
          const c = new THREE.Color(color);
          const s = c.clone().convertLinearToSRGB();
          const r = Math.round(Math.max(0, Math.min(1, s.r)) * 255);
          const g = Math.round(Math.max(0, Math.min(1, s.g)) * 255);
          const b = Math.round(Math.max(0, Math.min(1, s.b)) * 255);
          cached = {c, r, g, b, packed: packRgb2C02G(r, g, b)};
          this._clearCache.set(color, cached);
        }
        this.clearR = cached.r;
        this.clearG = cached.g;
        this.clearB = cached.b;
        this.clearPacked = cached.packed;
        this._clearColor = cached.c;
        return;
      }
      const c = color instanceof THREE.Color ? color : new THREE.Color(color);
      const s = this._tmpColor.copy(c).convertLinearToSRGB();
      this.clearR = Math.round(Math.max(0, Math.min(1, s.r)) * 255);
      this.clearG = Math.round(Math.max(0, Math.min(1, s.g)) * 255);
      this.clearB = Math.round(Math.max(0, Math.min(1, s.b)) * 255);
      this.clearPacked = packRgb2C02G(this.clearR, this.clearG, this.clearB);
      this._clearColor = c;
    }
    getClearColor(target) {
      if (this._clearColor) target.copy(this._clearColor);
      else target.setRGB(0, 0, 0);
      return target;
    }
    render(scene, camera) {
      this.fb32.fill(this.clearPacked);
      this.depth.fill(-1e9);
      if (this.stencilDirty) {
        this.stencil.fill(0);
        this.stencilDirty = false;
      }

      const opaque = this._opaque;
      const transparent = this._transparent;
      opaque.length = 0;
      transparent.length = 0;
      const pool = this._itemPool;
      let poolIdx = 0;
      const camZ = camera.position.z;
      const children = scene.children;
      const nChildren = children.length;
      let opaqueSorted = true;
      let prevOpaqueZ = -Infinity;
      let prevOpaqueOrder = -Infinity;
      for (let i = 0; i < nChildren; i++) {
        const obj = children[i];
        const mat = obj.material;
        if (!mat) continue;
        let item = pool[poolIdx];
        if (!item) {
          item = {object: obj, groupOrder: 0, renderOrder: 0, z: 0, posZ: 0, drawOrder: 0};
          pool[poolIdx] = item;
        }
        poolIdx++;
        const posZ = obj.position.z;
        const drawOrder = obj.userData?.drawOrder ?? i;
        item.object = obj;
        item.renderOrder = obj.renderOrder || 0;
        item.z = camZ - posZ;
        item.posZ = posZ;
        item.drawOrder = drawOrder;
        if (mat.transparent) {
          transparent.push(item);
        } else {
          if (posZ < prevOpaqueZ || (posZ === prevOpaqueZ && drawOrder < prevOpaqueOrder)) opaqueSorted = false;
          prevOpaqueZ = posZ;
          prevOpaqueOrder = drawOrder;
          opaque.push(item);
        }
      }

      // Draw opaque meshes (lower z first, then drawOrder; depth test >= ensures higher z wins)
      if (!opaqueSorted) opaque.sort((a, b) => (a.posZ - b.posZ) || (a.drawOrder - b.drawOrder));
      for (let i = 0, len = opaque.length; i < len; i++) {
        this._drawMesh(opaque[i].object, true);
      }

      // Draw transparent meshes using GameRenderer's exact transparentSort
      if (this.transparentSort) transparent.sort(this.transparentSort);
      else transparent.sort((a, b) => (b.z - a.z) || (a.drawOrder - b.drawOrder));
      for (let i = 0, len = transparent.length; i < len; i++) {
        this._drawMesh(transparent[i].object, false);
      }
    }
    _drawMesh(mesh, isOpaque) {
      const W = 256, H = 240;
      const mat = mesh.material;
      const geom = mesh.geometry;
      const params = geom.parameters;
      const scaleX = mesh.scale.x;
      const scaleY = mesh.scale.y;
      const flipX = scaleX < 0;
      const flipY = scaleY < 0;
      const w = Math.round(params.width * (flipX ? -scaleX : scaleX));
      const h = Math.round(params.height * (flipY ? -scaleY : scaleY));
      const dx = Math.round(mesh.position.x - w * 0.5);
      const dy = Math.round(H - mesh.position.y - h * 0.5);
      const z = mesh.position.z;

      let x0 = dx < 0 ? 0 : dx;
      let y0 = dy < 0 ? 0 : dy;
      let x1 = dx + w > W ? W : dx + w;
      let y1 = dy + h > H ? H : dy + h;
      if (x0 >= x1 || y0 >= y1) return;

      const fb32 = this.fb32, depth = this.depth;
      const stencilWrite = mat.stencilWrite === true;
      const stencilEqual = stencilWrite && mat.stencilFunc === THREE.EqualStencilFunc;
      const stencilReplace = stencilWrite && mat.stencilZPass === THREE.ReplaceStencilOp;
      const stencilRef = mat.stencilRef ?? 1;
      const depthWrite = isOpaque || mat.depthWrite === true;

      const map = mat.map;
      if (!map) {
        // Solid color quad (skyBand / splitBackdrops)
        const hex = mat.color.getHex();
        let packed = mat._packedColor;
        if (mat._packedHex !== hex) {
          const s = this._tmpColor.copy(mat.color).convertLinearToSRGB();
          const r = Math.round(Math.max(0, Math.min(1, s.r)) * 255);
          const g = Math.round(Math.max(0, Math.min(1, s.g)) * 255);
          const b = Math.round(Math.max(0, Math.min(1, s.b)) * 255);
          packed = packRgb2C02G(r, g, b);
          mat._packedHex = hex;
          mat._packedColor = packed;
        }
        if (!stencilEqual && !stencilReplace) {
          for (let py = y0; py < y1; py++) {
            let idx = py * W + x0;
            const end = py * W + x1;
            for (; idx < end; idx++) {
              if (z < depth[idx]) continue;
              fb32[idx] = packed;
              if (depthWrite) depth[idx] = z;
            }
          }
        } else {
          const stencil = this.stencil;
          if (stencilReplace) this.stencilDirty = true;
          for (let py = y0; py < y1; py++) {
            let idx = py * W + x0;
            const end = py * W + x1;
            for (; idx < end; idx++) {
              if (z < depth[idx]) continue;
              if (stencilEqual && stencil[idx] !== stencilRef) continue;
              fb32[idx] = packed;
              if (depthWrite) depth[idx] = z;
              if (stencilReplace) stencil[idx] = stencilRef;
            }
          }
        }
        return;
      }

      const img = map.image;
      const imgW = img.width, imgH = img.height;
      const src32 = getMappedImage32(img);
      let rect = geom._pixelRect;
      if (!rect) {
        const uv = geom.attributes.uv.array;
        rect = geom._pixelRect = [Math.round(uv[0] * imgW), Math.round((1 - uv[1]) * imgH)];
      }
      const sx0 = rect[0], sy0 = rect[1];
      const alphaCut = mat.alphaTest > 0 ? Math.round(mat.alphaTest * 255) : (mat.transparent ? 1 : 0);

      // Fast path A: opaque, unflipped, no stencil, no alphaCut (all background metatiles!)
      if (isOpaque && !flipX && !flipY && !stencilEqual && !stencilReplace && alphaCut === 0 && z >= -1e9) {
        if (sy0 + y0 - dy < 0) y0 = dy - sy0;
        if (sy0 + y1 - dy > imgH) y1 = dy + imgH - sy0;
        if (sx0 + x0 - dx < 0) x0 = dx - sx0;
        if (sx0 + x1 - dx > imgW) x1 = dx + imgW - sx0;
        if (x0 >= x1 || y0 >= y1) return;
        const rowW = x1 - x0;
        const sxOff = sx0 + x0 - dx;
        for (let py = y0; py < y1; py++) {
          let si = (sy0 + py - dy) * imgW + sxOff;
          let di = py * W + x0;
          for (let k = 0; k < rowW; k++, si++, di++) {
            fb32[di] = src32[si];
            depth[di] = z;
          }
        }
        return;
      }

      // Fast path B: non-stencil, non-depthWrite textured sprite (almost all sprites & HUD text!)
      if (!stencilEqual && !stencilReplace && !depthWrite) {
        const rowW = x1 - x0;
        if (!flipX && !flipY) {
          if (sy0 + y0 - dy < 0) y0 = dy - sy0;
          if (sy0 + y1 - dy > imgH) y1 = dy + imgH - sy0;
          if (sx0 + x0 - dx < 0) x0 = dx - sx0;
          if (sx0 + x1 - dx > imgW) x1 = dx + imgW - sx0;
          if (x0 >= x1 || y0 >= y1) return;
          const rw = x1 - x0;
          const sxOff = sx0 + x0 - dx;
          for (let py = y0; py < y1; py++) {
            let si = (sy0 + py - dy) * imgW + sxOff;
            let di = py * W + x0;
            for (let k = 0; k < rw; k++, si++, di++) {
              const v = src32[si];
              if ((v >>> 24) >= alphaCut && z >= depth[di]) {
                fb32[di] = v;
              }
            }
          }
          return;
        }
        // Flipped sprite without stencil/depthWrite
        for (let py = y0; py < y1; py++) {
          const ly = py - dy;
          const sy = sy0 + (flipY ? h - 1 - ly : ly);
          if (sy < 0 || sy >= imgH) continue;
          const srcRow = sy * imgW;
          let di = py * W + x0;
          if (flipX) {
            let sx = sx0 + w - 1 - (x0 - dx);
            for (let k = 0; k < rowW; k++, sx--, di++) {
              if (sx < 0 || sx >= imgW) continue;
              const v = src32[srcRow + sx];
              if ((v >>> 24) >= alphaCut && z >= depth[di]) fb32[di] = v;
            }
          } else {
            let sx = sx0 + (x0 - dx);
            for (let k = 0; k < rowW; k++, sx++, di++) {
              if (sx < 0 || sx >= imgW) continue;
              const v = src32[srcRow + sx];
              if ((v >>> 24) >= alphaCut && z >= depth[di]) fb32[di] = v;
            }
          }
        }
        return;
      }

      // General path (handles stencilEqual, stencilReplace, depthWrite, flipX, flipY)
      const stencil = this.stencil;
      if (stencilReplace) this.stencilDirty = true;
      for (let py = y0; py < y1; py++) {
        const ly = py - dy;
        const sy = sy0 + (flipY ? h - 1 - ly : ly);
        if (sy < 0 || sy >= imgH) continue;
        const srcRow = sy * imgW;
        let idx = py * W + x0;
        for (let px = x0; px < x1; px++, idx++) {
          const lx = px - dx;
          const sx = sx0 + (flipX ? w - 1 - lx : lx);
          if (sx < 0 || sx >= imgW) continue;
          const v = src32[srcRow + sx];
          if (alphaCut > 0 && (v >>> 24) < alphaCut) continue;
          if (z < depth[idx]) continue;
          if (stencilEqual && stencil[idx] !== stencilRef) continue;
          fb32[idx] = v;
          if (depthWrite) depth[idx] = z;
          if (stencilReplace) stencil[idx] = stencilRef;
        }
      }
    }
    /** Return the center 240x224x3 RGB24 crop (x in [8..247], y in [8..231]) mapped to 2C02G NTSC RGB. */
    croppedRgb24() {
      const fb32 = this.fb32, out = this.cropRgb;
      let dst = 0;
      for (let y = 8; y < 232; y++) {
        let src = y * 256 + 8;
        const end = src + 240;
        while (src < end) {
          const v = fb32[src++];
          out[dst++] = v & 255;
          out[dst++] = (v >>> 8) & 255;
          out[dst++] = (v >>> 16) & 255;
        }
      }
      return out;
    }
  }
  return SoftwareWebGLRenderer;
}

// ---------------------------------------------------------------------------
// Action decoding: 81-action space (9 dpad x 3 A-modes x 3 B-modes)
//   dpad = aid % 9: 0=none, 1=U, 2=UR, 3=R, 4=DR, 5=D, 6=DL, 7=L, 8=UL
//   aMode = floor(aid / 9) % 3: 0=off, 1=hold, 2=turbo (1010)
//   bMode = floor(aid / 27) % 3: 0=off, 1=hold, 2=turbo (1010)
// ---------------------------------------------------------------------------
const DPAD_BUTTONS = [
  [],
  ['up'],
  ['up', 'right'],
  ['right'],
  ['down', 'right'],
  ['down'],
  ['down', 'left'],
  ['left'],
  ['up', 'left'],
];

const ACTION_FRAMES_CACHE = new Map();
function actionButtonsForSubFrame(aid, subFrame) {
  let entry = ACTION_FRAMES_CACHE.get(aid);
  if (!entry) {
    const dpad = DPAD_BUTTONS[aid % 9] || [];
    const aMode = Math.floor(aid / 9) % 3;
    const bMode = Math.floor(aid / 27) % 3;
    entry = [0, 1, 2, 3].map((k) => {
      const btns = [...dpad];
      if (aMode === 1 || (aMode === 2 && (k & 1) === 0)) btns.push('a');
      if (bMode === 1 || (bMode === 2 && (k & 1) === 0)) btns.push('b');
      return btns;
    });
    ACTION_FRAMES_CACHE.set(aid, entry);
  }
  return entry[subFrame & 3];
}

// ---------------------------------------------------------------------------
// Case fetching with local SHA-256 verified disk cache
// ---------------------------------------------------------------------------
async function getJson(urlPath) {
  const res = await fetch(`${BASE_URL}${urlPath}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadCase(game, caseInfo, cacheDir) {
  if (caseInfo._cachePath && fs.existsSync(caseInfo._cachePath)) {
    const cached = JSON.parse(fs.readFileSync(caseInfo._cachePath, 'utf8'));
    if (Array.isArray(cached.pacing_holds)) return cached;
  }
  const cachePath = path.join(cacheDir, `${caseInfo.case_id}.${caseInfo.sha256.slice(0, 12)}.json`);
  if (fs.existsSync(cachePath)) {
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (Array.isArray(cached.pacing_holds)) return cached;
  }
  const data = await getJson(`/case/${encodeURIComponent(game)}/${encodeURIComponent(caseInfo.case_id)}`);
  fs.writeFileSync(cachePath, JSON.stringify(data));
  return data;
}

function listCachedCases(cacheDir, tier) {
  const byId = new Map();
  for (const name of fs.readdirSync(cacheDir)) {
    if (!name.endsWith('.json')) continue;
    const full = path.join(cacheDir, name);
    const stat = fs.statSync(full);
    const parts = name.split('.');
    const id = parts[0];
    const prev = byId.get(id);
    if (!prev || stat.mtimeMs > prev.mtimeMs) byId.set(id, {full, mtimeMs: stat.mtimeMs, sha: parts[1] || ''});
  }
  const out = [];
  for (const [id, info] of byId) {
    const raw = fs.readFileSync(info.full, 'utf8');
    // Fast header parse without parsing giant trace if needed, or just JSON.parse
    const d = JSON.parse(raw);
    if (tier && d.tier !== tier) continue;
    out.push({case_id: d.case_id || id, tier: d.tier, sha256: info.sha, n_frames: d.total_frames || 0, _cachePath: info.full});
  }
  return out;
}

function evaluateLocal(cases, outDir, cacheDir, requirePixels, maxFrame) {
  const FIELDS = ['level', 'x', 'y', 'vx', 'vy', 'camera_x', 'power', 'lives', 'coins'];
  let passed = 0, totalEvents = 0, totalFrames = 0, pxChecked = 0, pxExact = 0;
  const failures = [];
  for (const c of cases) {
    const tracePath = path.join(outDir, `${c.case_id}.jsonl`);
    if (!fs.existsSync(tracePath)) continue;
    const cp = c._cachePath || path.join(cacheDir, `${c.case_id}.${c.sha256.slice(0, 12)}.json`);
    const ref = JSON.parse(fs.readFileSync(cp, 'utf8'));
    const candLines = fs.readFileSync(tracePath, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const candByF = new Map(candLines.map((r) => [r.f, r]));
    let ev = 0, first = null, firstPx = null, missing = 0, cPxChecked = 0, cPxExact = 0;
    for (const r of ref.trace) {
      if (r.f > maxFrame) break;
      totalFrames++;
      const g = candByF.get(r.f);
      if (!g) { missing++; continue; }
      let diffField = null;
      for (const k of FIELDS) {
        if (r[k] !== g[k]) { diffField = k; break; }
      }
      if (diffField) {
        ev++;
        if (!first) first = {f: r.f, level: r.level, field: diffField, exp: r[diffField], got: g[diffField], ref: r, gotRow: g};
      }
      if (Array.isArray(r.px_sha4) && r.px_sha4.length === 4 && Array.isArray(g.px_sha4) && g.px_sha4.length === 4) {
        for (let s = 0; s < 4; s++) {
          pxChecked++; cPxChecked++;
          if (g.px_sha4[s] === r.px_sha4[s]) { pxExact++; cPxExact++; }
          else if (!firstPx) firstPx = {f: r.f - 3 + s, sub: s, level: r.level, exp: r.px_sha4[s], got: g.px_sha4[s]};
        }
      } else if (g.px_sha && r.px_sha) {
        pxChecked++; cPxChecked++;
        if (g.px_sha === r.px_sha) { pxExact++; cPxExact++; }
        else if (!firstPx) firstPx = {f: r.f, sub: 3, level: r.level, exp: r.px_sha, got: g.px_sha};
      }
    }
    totalEvents += ev;
    const ok = ev === 0 && missing === 0 && (!requirePixels || (cPxChecked > 0 && cPxExact === cPxChecked));
    if (ok) passed++;
    else failures.push({case_id: c.case_id, ev, missing, first, firstPx, cPxChecked, cPxExact});
  }
  const pxPct = pxChecked ? ((100 * pxExact) / pxChecked).toFixed(2) + '%' : 'N/A';
  console.log(`=== LOCAL GATE : ${passed}/${cases.length} passed | Frames: ${totalFrames} | Events: ${totalEvents} | Pixels: ${pxExact}/${pxChecked} (${pxPct}) ===`);
  failures.sort((a, b) => (a.first?.f ?? Infinity) - (b.first?.f ?? Infinity));
  for (const x of failures) {
    if (x.first) {
      const f = x.first;
      console.log(`  ${x.case_id.padEnd(36)} ev=${String(x.ev).padStart(6)} f=${String(f.f).padStart(6)} lvl=${f.level} ${f.field}: exp=${f.exp} got=${f.got} (x=${f.ref.x}->${f.gotRow.x} y=${f.ref.y}->${f.gotRow.y} vx=${f.ref.vx}->${f.gotRow.vx} vy=${f.ref.vy}->${f.gotRow.vy})`);
    } else if (x.firstPx) {
      console.log(`  ${x.case_id.padEnd(36)} px=${x.cPxExact}/${x.cPxChecked} first_px_mismatch f=${x.firstPx.f} (sub=${x.firstPx.sub}) lvl=${x.firstPx.level} exp=${x.firstPx.exp} got=${x.firstPx.got}`);
    } else {
      console.log(`  ${x.case_id.padEnd(36)} missing=${x.missing}`);
    }
  }
}

function attachFastHeadlessScene(renderer) {
  const sc = renderer.scene;
  sc.clear = function () { this.children.length = 0; return this; };
  sc.add = function (obj) { this.children.push(obj); return this; };
  sc.remove = function (obj) {
    const idx = this.children.indexOf(obj);
    if (idx !== -1) this.children.splice(idx, 1);
    return this;
  };
}

function renderPixelHash(sim, renderer) {
  renderer.render(sim);
  const rgb = renderer.renderer.croppedRgb24();
  return crypto.createHash('sha256').update(rgb).digest('hex').slice(0, 16);
}

function recordSnapshot(sim, f, pxSha4) {
  const rawY = Math.floor(sim.player.y) - 32;
  const wrappedY = (rawY < 0 && rawY >= -24) ? rawY : (rawY & 255);
  const areaOff = sim.nativeAreaOffset || 0;
  const rec = {
    f,
    level: sim.level.id,
    x: (Math.floor(sim.player.x) - areaOff) & 0xffff,
    y: (sim.phase === 'intro' && sim.player.y < -100) ? 0 : wrappedY,
    vx: Math.floor(Math.round(sim.player.vx * 4096) / 256),
    vy: Math.floor(sim.player.vy),
    camera_x: (Math.floor(sim.camera) - areaOff) & 0xffff,
    power: sim.powerChange ? sim.powerChange.to : sim.player.size,
    lives: sim.lives - 1,
    coins: sim.coins,
  };
  if (pxSha4) {
    rec.px_sha = pxSha4[3];
    rec.px_sha4 = pxSha4;
  }
  return rec;
}

function saveRgb24Png(rgb24, outPath) {
  const png = new PNG({width: 240, height: 224});
  for (let i = 0, s = 0, d = 0; i < 240 * 224; i++, s += 3, d += 4) {
    png.data[d] = rgb24[s];
    png.data[d + 1] = rgb24[s + 1];
    png.data[d + 2] = rgb24[s + 2];
    png.data[d + 3] = 255;
  }
  fs.writeFileSync(outPath, PNG.sync.write(png));
}

function resetConformingSim(s, nativeSoundEngine) {
  s.reset(true);
  // Conformance oracle replays inputs with 0-frame input queue latency, odd FrameCounter ($09), GameTimerCtrlTimer=20 (timerFrames=4), and IntervalTimerControl=18 on f=0.
  s.inputs = [];
  s.broClock += 13;
  s.random.frame = (s.random.frame + 13) & 255;
  s.colorRotations = 1;
  s.paletteClock.draw = 1;
  s.timerFrames = 4;
  s.intervalControl = 18;
  s.alignLifeClock(18);
  // By f=0 Mario has already run OnGroundStateSub on 1-1 at speed 0 (PlayerAnimTimerSet $070C = 7) and 1-1 overworld music has run 6 NMI ticks.
  s.playerAnim.timerSet = 7;
  s.playerAnim.fresh = false;
  if (nativeSoundEngine) {
    s.soundRam[0x770] = 1;
    s.soundRam[0xfb] = 1;
    for (let i = 0; i < 6; i++) nativeSoundEngine(s.soundRam);
  }
  s.hud.seed({score: '000000', coins: '00', time: '400'});
  s.random.bytes = [0x7c, 0x68, 0x90, 0x41, 0x61, 0xe3, 0x20];
  s.random.prev = [0xf8, 0xd1, 0x20, 0x82, 0xc3, 0xc6, 0x41];
}

function buildRenderFrames(trace, firstWanted, lastWanted, computePixels, renderer) {
  const renderFrames = new Set();
  if (computePixels && renderer) {
    for (const t of trace) {
      if (t.f > lastWanted) break;
      renderFrames.add(t.f);
      if (t.f > firstWanted) {
        if (t.f - 1 >= 0) renderFrames.add(t.f - 1);
        if (t.f - 2 >= 0) renderFrames.add(t.f - 2);
        if (t.f - 3 >= 0) renderFrames.add(t.f - 3);
      }
    }
  }
  return renderFrames;
}

let _nativeSoundEngine = null;
function replayAndWriteTrace({sim, startF, startFrameHash = null, inputsRle, data, caseId, outDir, maxFrame, renderer, computePixels, savePngPath, savePngFrame}) {
  const wantedFrames = new Set(data.trace.map((t) => t.f));
  const firstWanted = data.trace.length ? data.trace[0].f : startF;
  const lastWanted = Math.min(maxFrame, data.trace.length ? data.trace[data.trace.length - 1].f : startF);
  const renderFrames = buildRenderFrames(data.trace, firstWanted, lastWanted, computePixels, renderer);

  const outLines = [];
  const hashByFrame = new Map();
  let frames = 0;
  let snapshots = 0;

  if (renderFrames.has(startF)) {
    hashByFrame.set(startF, startFrameHash ?? renderPixelHash(sim, renderer));
  }
  if (wantedFrames.has(startF)) {
    const h0 = hashByFrame.get(startF);
    const pxSha4 = h0 ? [h0, h0, h0, h0] : null;
    outLines.push(JSON.stringify(recordSnapshot(sim, startF, pxSha4)));
    snapshots++;
  }
  if (savePngPath && savePngFrame === startF) {
    renderer.render(sim);
    saveRgb24Png(renderer.renderer.croppedRgb24(), savePngPath);
  }

  const pacingHolds = new Set(data.pacing_holds || []);
  let f = startF;
  outer: for (const [aid, _mask, count] of inputsRle) {
    for (let k = 0; k < count; k++) {
      if (f >= lastWanted) break outer;
      const nextF = f + 1;
      // NES PPU renders frame (f+1) using OAM/scroll state produced on frame f (before stepping to f+1).
      if (renderFrames.has(nextF)) {
        hashByFrame.set(nextF, nextF === 1 && hashByFrame.has(0) ? hashByFrame.get(0) : renderPixelHash(sim, renderer));
      }
      if (savePngPath && nextF === savePngFrame) {
        renderer.render(sim);
        saveRgb24Png(renderer.renderer.croppedRgb24(), savePngPath);
      }
      if (pacingHolds.has(nextF)) sim.lagFramesPending = 1;
      const btns = actionButtonsForSubFrame(aid, k & 3);
      sim.step(btns, 1);
      f = nextF;
      frames++;
      if (sim.phase === 'gameover' && (f & 3) === 0) {
        resetConformingSim(sim, _nativeSoundEngine);
      }
      if (wantedFrames.has(f)) {
        let pxSha4 = null;
        if (computePixels && renderer) {
          const hf = hashByFrame.get(f);
          if (f === firstWanted) {
            pxSha4 = [hf, hf, hf, hf];
          } else {
            pxSha4 = [
              hashByFrame.get(f - 3) ?? hf,
              hashByFrame.get(f - 2) ?? hf,
              hashByFrame.get(f - 1) ?? hf,
              hf,
            ];
          }
          hashByFrame.delete(f - 3);
          hashByFrame.delete(f - 2);
          hashByFrame.delete(f - 1);
          hashByFrame.delete(f);
        }
        outLines.push(JSON.stringify(recordSnapshot(sim, f, pxSha4)));
        snapshots++;
      }
    }
  }

  const outPath = path.join(outDir, `${caseId}.jsonl`);
  fs.writeFileSync(outPath, outLines.join('\n') + '\n');
  return {frames, snapshots};
}

async function runPrefixGroup({game, prefixInfo, branches, includePrefix, cacheDir, outDir, maxFrame, Simulation, levels, renderer, computePixels}) {
  const prefixData = await loadCase(game, prefixInfo, cacheDir);
  const branchesByFrame = new Map();
  let maxBranchFrame = 0;
  for (const bc of branches) {
    const bdata = await loadCase(game, bc, cacheDir);
    const bf = bdata.branch_at_frame ?? bc.branch_at_frame;
    if (bf === undefined || !bdata.branch_inputs_rle) {
      throw new Error(`Branched case ${bc.case_id} missing branch_at_frame or branch_inputs_rle`);
    }
    if (!branchesByFrame.has(bf)) branchesByFrame.set(bf, []);
    branchesByFrame.get(bf).push({info: bc, data: bdata});
    if (bf > maxBranchFrame) maxBranchFrame = bf;
  }

  const prefixWanted = includePrefix ? new Set(prefixData.trace.map((t) => t.f)) : null;
  const prefixFirstWanted = includePrefix && prefixData.trace.length ? prefixData.trace[0].f : 0;
  const prefixLastWanted = includePrefix && prefixData.trace.length
    ? Math.min(maxFrame, prefixData.trace[prefixData.trace.length - 1].f)
    : -1;
  const prefixRenderFrames = includePrefix
    ? buildRenderFrames(prefixData.trace, prefixFirstWanted, prefixLastWanted, computePixels, renderer)
    : null;
  const stopFrame = Math.min(maxFrame, Math.max(maxBranchFrame, prefixLastWanted));

  const sim = new Simulation(levels);
  resetConformingSim(sim, _nativeSoundEngine);

  const prefixOutLines = [];
  const hashByFrame = new Map();
  let frames = 0;
  let snapshots = 0;

  const runBranchesAt = (curF, startHash = null) => {
    const list = branchesByFrame.get(curF);
    if (!list) return;
    for (const {info: bc, data: bdata} of list) {
      const bsim = sim.clone();
      const r = replayAndWriteTrace({
        sim: bsim,
        startF: curF,
        startFrameHash: startHash,
        inputsRle: bdata.branch_inputs_rle,
        data: bdata,
        caseId: bc.case_id,
        outDir,
        maxFrame,
        renderer,
        computePixels,
        savePngPath: '',
        savePngFrame: -1,
      });
      frames += r.frames;
      snapshots += r.snapshots;
    }
  };

  if (includePrefix) {
    if (prefixRenderFrames.has(0)) hashByFrame.set(0, renderPixelHash(sim, renderer));
    if (prefixWanted.has(0)) {
      const h0 = hashByFrame.get(0);
      prefixOutLines.push(JSON.stringify(recordSnapshot(sim, 0, h0 ? [h0, h0, h0, h0] : null)));
      snapshots++;
    }
  }
  runBranchesAt(0, computePixels && renderer && branchesByFrame.has(0) ? (hashByFrame.get(0) ?? renderPixelHash(sim, renderer)) : null);

  const prefixPacingHolds = new Set(prefixData.pacing_holds || []);
  let f = 0;
  outer: for (const [aid, _mask, count] of prefixData.inputs_rle) {
    for (let k = 0; k < count; k++) {
      if (f >= stopFrame) break outer;
      const nextF = f + 1;
      let nextFrameHash = null;
      const needPrefixPx = includePrefix && nextF <= prefixLastWanted && prefixRenderFrames.has(nextF);
      const needBranchStartPx = computePixels && renderer && branchesByFrame.has(nextF);
      if (needPrefixPx || needBranchStartPx) {
        nextFrameHash = (nextF === 1 && hashByFrame.has(0)) ? hashByFrame.get(0) : renderPixelHash(sim, renderer);
        if (needPrefixPx) hashByFrame.set(nextF, nextFrameHash);
      }
      if (prefixPacingHolds.has(nextF)) sim.lagFramesPending = 1;
      const btns = actionButtonsForSubFrame(aid, k & 3);
      sim.step(btns, 1);
      f = nextF;
      frames++;
      if (sim.phase === 'gameover' && (f & 3) === 0) {
        resetConformingSim(sim, _nativeSoundEngine);
      }
      if (includePrefix && f <= prefixLastWanted) {
        if (prefixWanted.has(f)) {
          let pxSha4 = null;
          if (computePixels && renderer) {
            const hf = hashByFrame.get(f);
            pxSha4 = f === prefixFirstWanted
              ? [hf, hf, hf, hf]
              : [hashByFrame.get(f - 3) ?? hf, hashByFrame.get(f - 2) ?? hf, hashByFrame.get(f - 1) ?? hf, hf];
            hashByFrame.delete(f - 3);
            hashByFrame.delete(f - 2);
            hashByFrame.delete(f - 1);
            hashByFrame.delete(f);
          }
          prefixOutLines.push(JSON.stringify(recordSnapshot(sim, f, pxSha4)));
          snapshots++;
        }
      }
      runBranchesAt(f, nextFrameHash);
    }
  }

  if (includePrefix) {
    const outPath = path.join(outDir, `${prefixInfo.case_id}.jsonl`);
    fs.writeFileSync(outPath, prefixOutLines.join('\n') + '\n');
  }
  return {frames, snapshots};
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const game = opts.game || 'smb';
  const tier = opts.tier === 'all' ? '' : (opts.tier || (opts.case ? '' : 'smoke'));
  const targetCase = opts.case || '';
  const maxFrame = opts['max-frame'] !== undefined ? Number(opts['max-frame']) : Infinity;
  const outDir = path.resolve(ROOT, opts['traces-dir'] || opts['out-dir'] || '.tmp_conformance_traces');
  const cacheDir = path.join(outDir, '.cache');
  const computePixels = !opts['no-pixels'];
  const savePngPath = opts['save-png'] || '';
  const savePngFrame = opts.frame !== undefined ? Number(opts.frame) : -1;
  const disablePrefixCache = Boolean(opts['no-prefix-cache']);

  fs.mkdirSync(cacheDir, {recursive: true});

  const t0 = performance.now();
  const isWorker = Boolean(opts['worker']);
  const maxJobs = opts.jobs !== undefined ? Number(opts.jobs) : Math.min(24, os.cpus().length);

  if (!isWorker) {
    let allCatalog = [];
    let allCases;
    try {
      const fullListing = await getJson(`/cases?game=${encodeURIComponent(game)}`);
      allCatalog = fullListing.cases.map((c) => {
        const cp = path.join(cacheDir, `${c.case_id}.${c.sha256.slice(0, 12)}.json`);
        return fs.existsSync(cp) ? {...c, _cachePath: cp} : c;
      });
      allCases = tier ? allCatalog.filter((c) => c.tier === tier) : allCatalog;
    } catch {
      allCatalog = listCachedCases(cacheDir, '');
      allCases = tier ? allCatalog.filter((c) => c.tier === tier) : allCatalog;
      console.log(`[run_conformance] Server unreachable; using ${allCases.length} cached case(s) from ${cacheDir}`);
    }
    const cases = targetCase
      ? allCases.filter((c) => c.case_id === targetCase)
      : allCases;

    if (!cases.length) {
      throw new Error(`No matching cases for game=${game} tier=${tier || 'all'} case=${targetCase || '*'}`);
    }

    // Group branched cases by shared prefix_case to avoid re-simulating shared prefixes 200+ times.
    const catalogById = new Map(allCatalog.map((c) => [c.case_id, c]));
    const selectedIds = new Set(cases.map((c) => c.case_id));
    const branchesByPrefix = new Map();
    const standalone = [];
    if (!disablePrefixCache && !savePngPath && cases.length > 1) {
      for (const c of cases) {
        if (c.prefix_case && catalogById.has(c.prefix_case)) {
          if (!branchesByPrefix.has(c.prefix_case)) branchesByPrefix.set(c.prefix_case, []);
          branchesByPrefix.get(c.prefix_case).push(c);
        } else {
          standalone.push(c);
        }
      }
    } else {
      standalone.push(...cases);
    }

    const tasks = [];
    const absorbedPrefixes = new Set();
    for (const [prefixId, branches] of branchesByPrefix) {
      if (branches.length >= 2) {
        const includePrefix = selectedIds.has(prefixId);
        if (includePrefix) absorbedPrefixes.add(prefixId);
        // When rendering pixels across many branches, shard branches into chunks so multiple CPU cores render in parallel while still caching the prefix per shard.
        const shardCount = (computePixels && branches.length > 32 && maxJobs > 1) ? Math.min(maxJobs, branches.length) : 1;
        if (shardCount === 1) {
          tasks.push({
            type: 'prefix_group',
            prefixInfo: catalogById.get(prefixId),
            branches,
            includePrefix,
            weight: (catalogById.get(prefixId).frames || 100000) + branches.length * 500,
          });
        } else {
          const sortedBranches = [...branches].sort((a, b) => (a.branch_at_frame || 0) - (b.branch_at_frame || 0));
          const shards = Array.from({length: shardCount}, () => []);
          sortedBranches.forEach((b, idx) => shards[idx % shardCount].push(b));
          shards.forEach((sb, idx) => {
            if (!sb.length) return;
            tasks.push({
              type: 'prefix_group',
              prefixInfo: catalogById.get(prefixId),
              branches: sb,
              includePrefix: includePrefix && idx === 0,
              weight: (catalogById.get(prefixId).frames || 100000) + sb.length * 500,
            });
          });
        }
      } else {
        standalone.push(...branches);
      }
    }
    for (const c of standalone) {
      if (absorbedPrefixes.has(c.case_id)) continue;
      tasks.push({type: 'case', info: c, weight: c.n_frames || c.frames || 0});
    }
    tasks.sort((a, b) => b.weight - a.weight);

    if (tasks.length > 1 && maxJobs > 1 && !savePngPath) {
      let nextIdx = 0;
      let totalFramesSimulated = 0;
      let totalSnapshots = 0;
      const numWorkers = Math.min(maxJobs, tasks.length);
      const scriptPath = fileURLToPath(import.meta.url);
      const workerArgs = ['--worker', '--game', game, '--out-dir', outDir];
      if (!computePixels) workerArgs.push('--no-pixels');
      if (Number.isFinite(maxFrame)) workerArgs.push('--max-frame', String(maxFrame));

      await new Promise((resolve, reject) => {
        let alive = numWorkers;
        let failed = false;
        for (let w = 0; w < numWorkers; w++) {
          const child = fork(scriptPath, workerArgs, {stdio: ['ignore', 'inherit', 'inherit', 'ipc']});
          const sendNext = () => {
            if (failed || nextIdx >= tasks.length) {
              child.send({type: 'done'});
            } else {
              child.send(tasks[nextIdx++]);
            }
          };
          child.on('message', (msg) => {
            if (msg.type === 'ready') sendNext();
            else if (msg.type === 'result') {
              totalFramesSimulated += msg.frames;
              totalSnapshots += msg.snapshots;
              sendNext();
            } else if (msg.type === 'error') {
              failed = true;
              reject(new Error(msg.error));
            }
          });
          child.on('exit', (code) => {
            if (code !== 0 && !failed) {
              failed = true;
              reject(new Error(`Worker exited with code ${code}`));
              return;
            }
            if (--alive === 0 && !failed) resolve();
          });
        }
      });

      const elapsedMs = Math.round(performance.now() - t0);
      const cacheNote = branchesByPrefix.size ? `, prefix-cached` : '';
      console.log(`[run_conformance] ${cases.length} case(s), ${totalFramesSimulated} frames, ${totalSnapshots} snapshots (${computePixels ? 'with pixels' : 'logic only'}, ${numWorkers} workers${cacheNote}) in ${elapsedMs}ms`);
      if (opts['check'] || opts['check-pixels']) evaluateLocal(cases, outDir, cacheDir, Boolean(opts['check-pixels']), maxFrame);
      return;
    }

    const THREE = await import('three');
    const SoftwareWebGLRenderer = installHeadlessShims(THREE);
    const {Simulation} = await import('../games/smb/src/simulation.ts');
    const {nativeSoundEngine} = await import('../games/smb/src/native-nmi-timing.ts');
    _nativeSoundEngine = nativeSoundEngine;
    const {observedLevels} = await import('../games/smb/src/levels.ts');
    const {GameRenderer} = await import('../games/smb/src/renderer.ts');
    const levels = observedLevels();
    let renderer = null;
    if (computePixels || savePngPath) {
      renderer = new GameRenderer({}, new SoftwareWebGLRenderer());
      attachFastHeadlessScene(renderer);
      await renderer.load();
    }
    let totalFramesSimulated = 0;
    let totalSnapshots = 0;
    for (const task of tasks) {
      const r = task.type === 'prefix_group'
        ? await runPrefixGroup({game, prefixInfo: task.prefixInfo, branches: task.branches, includePrefix: task.includePrefix, cacheDir, outDir, maxFrame, Simulation, levels, renderer, computePixels})
        : await runOneCase({game, c: task.info, cacheDir, outDir, maxFrame, Simulation, levels, renderer, computePixels, savePngPath, savePngFrame});
      totalFramesSimulated += r.frames;
      totalSnapshots += r.snapshots;
    }
    const elapsedMs = Math.round(performance.now() - t0);
    const cacheNote = branchesByPrefix.size ? `, prefix-cached` : '';
    console.log(`[run_conformance] ${cases.length} case(s), ${totalFramesSimulated} frames, ${totalSnapshots} snapshots (${computePixels ? 'with pixels' : 'logic only'}${cacheNote}) in ${elapsedMs}ms`);
    if (opts['check'] || opts['check-pixels']) evaluateLocal(cases, outDir, cacheDir, Boolean(opts['check-pixels']), maxFrame);
    return;
  }

  // Worker mode
  const THREE = await import('three');
  const SoftwareWebGLRenderer = installHeadlessShims(THREE);
  const {Simulation} = await import('../games/smb/src/simulation.ts');
  const {nativeSoundEngine} = await import('../games/smb/src/native-nmi-timing.ts');
  _nativeSoundEngine = nativeSoundEngine;
  const {observedLevels} = await import('../games/smb/src/levels.ts');
  const {GameRenderer} = await import('../games/smb/src/renderer.ts');
  const levels = observedLevels();
  let renderer = null;
  if (computePixels) {
    renderer = new GameRenderer({}, new SoftwareWebGLRenderer());
    attachFastHeadlessScene(renderer);
    await renderer.load();
  }
  process.on('message', async (msg) => {
    if (msg.type === 'done') {
      process.exit(0);
    } else if (msg.type === 'case') {
      try {
        const r = await runOneCase({game, c: msg.info, cacheDir, outDir, maxFrame, Simulation, levels, renderer, computePixels, savePngPath: '', savePngFrame: -1});
        process.send({type: 'result', frames: r.frames, snapshots: r.snapshots});
      } catch (err) {
        process.send({type: 'error', error: err.stack || String(err)});
        process.exit(1);
      }
    } else if (msg.type === 'prefix_group') {
      try {
        const r = await runPrefixGroup({game, prefixInfo: msg.prefixInfo, branches: msg.branches, includePrefix: msg.includePrefix, cacheDir, outDir, maxFrame, Simulation, levels, renderer, computePixels});
        process.send({type: 'result', frames: r.frames, snapshots: r.snapshots});
      } catch (err) {
        process.send({type: 'error', error: err.stack || String(err)});
        process.exit(1);
      }
    }
  });
  process.send({type: 'ready'});
}

async function runOneCase({game, c, cacheDir, outDir, maxFrame, Simulation, levels, renderer, computePixels, savePngPath, savePngFrame}) {
  const data = await loadCase(game, c, cacheDir);
  const sim = new Simulation(levels);
  resetConformingSim(sim, _nativeSoundEngine);
  return replayAndWriteTrace({
    sim,
    startF: 0,
    inputsRle: data.inputs_rle,
    data,
    caseId: c.case_id,
    outDir,
    maxFrame,
    renderer,
    computePixels,
    savePngPath,
    savePngFrame,
  });
}

main().catch((err) => {
  console.error('[run_conformance] ERROR:', err);
  process.exit(1);
});
