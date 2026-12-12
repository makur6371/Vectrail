import { CaptionBlock, CaptionStyle, ColorGrade, MediaAsset, Project, RGBA, ScrubStripInfo, TextStyle, Transcript } from '../../shared/types';
import { bakeGradeLUT, GRADE_CUBE_DIM, isGradeNeutral, parseCubeText, ParsedCubeLUT } from '../../shared/colorGrade';
import {
  clipEnd,
  clipFadeGainAt,
  hexToRgba,
  rgbaToHex,
  TransitionPlan,
  transitionEdgeProgress,
  transitionPlanForClip,
} from '../../shared/project';
import { clipSourceTimeAt, clipSpeedAt } from '../../shared/speedRamp';
import { normalizeCrop, transformAt } from '../../shared/zoomMove';
import {
  buildCaptionBlocks,
  isCaptionWordEmphasized,
  joinCaptionWords,
  needsCaptionSpace,
} from '../../shared/captions';
import { WebCodecsVideoProvider } from './webcodecsPlayer';

function textEntranceMotion(entrance: TextStyle['entrance'], localT: number): {
  scale: number;
  dyFrac: number;
  alpha: number;
} {
  if (!entrance || entrance === 'none') return { scale: 1, dyFrac: 0, alpha: 1 };
  const dur = 0.28;
  const p = Math.min(1, Math.max(0, localT / dur));
  const smooth = p * p * (3 - 2 * p);
  if (entrance === 'fade') {
    return { scale: 1, dyFrac: 0, alpha: smooth };
  }
  if (entrance === 'slideUp') {
    return { scale: 1, dyFrac: 0.04 * (1 - smooth), alpha: smooth };
  }
  // Spring-like overshoot pop
  const overshoot = p < 0.7 ? 0.72 + (1.08 - 0.72) * (p / 0.7) : 1.08 - 0.08 * ((p - 0.7) / 0.3);
  return {
    scale: Math.min(1.12, Math.max(0.7, overshoot)),
    dyFrac: 0,
    alpha: Math.min(1, p / 0.35),
  };
}

function drawTextOverlay(ctx: CanvasRenderingContext2D, tStyle: TextStyle, W: number, H: number): void {
  const px = (tStyle.size / 1080) * H;
  ctx.font = `${tStyle.bold ? '700' : '400'} ${px}px ${tStyle.fontName || 'Inter, Segoe UI, sans-serif'}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = tStyle.x * W;
  const cy = tStyle.y * H;
  const rotRad = ((tStyle.rotation ?? 0) * Math.PI) / 180;
  ctx.save();
  if (Math.abs(rotRad) > 1e-4) {
    ctx.translate(cx, cy);
    ctx.rotate(rotRad);
  }
  const tx = Math.abs(rotRad) > 1e-4 ? 0 : cx;
  const ty = Math.abs(rotRad) > 1e-4 ? 0 : cy;

  if (tStyle.bgColor && (tStyle.bgColor.a ?? 1) > 0) {
    const pad = ((tStyle.bgPadding ?? 16) / 1080) * H;
    const metrics = ctx.measureText(tStyle.string || ' ');
    const boxW = metrics.width + pad * 2.2;
    const boxH = px * 1.15 + pad * 1.2;
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * Math.min(1, Math.max(0, tStyle.bgColor.a ?? 0.75));
    ctx.fillStyle = rgbaToHex(tStyle.bgColor);
    ctx.beginPath();
    ctx.roundRect(tx - boxW / 2, ty - boxH / 2, boxW, boxH, Math.min(boxH / 2, pad * 0.75 + 4));
    ctx.fill();
    ctx.globalAlpha = prevAlpha;
  }

  const strokeW = ((tStyle.strokeWidth ?? 0) / 1080) * H;
  if (strokeW > 0.25) {
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = strokeW * 2;
    ctx.strokeStyle = rgbaToHex(tStyle.strokeColor ?? { r: 0, g: 0, b: 0, a: 1 });
    ctx.strokeText(tStyle.string, tx, ty);
  }

  ctx.fillStyle = rgbaToHex(tStyle.color);
  ctx.fillText(tStyle.string, tx, ty);
  ctx.restore();
}

function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  captionStyle: CaptionStyle,
  active: CaptionBlock,
  playhead: number,
  W: number,
  H: number
): void {
  const baseFontPx = Math.round((captionStyle.size / 1080) * H);
  const preset = captionStyle.preset ?? 'classic';
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = preset === 'neonGlow' ? 'rgba(16,16,56,0.92)' : 'rgba(0,0,0,0.85)';
  const cy = captionStyle.position * H;

  const rawFull = joinCaptionWords(active.words);
  const hasBilingualBreak = rawFull.includes('\n');

  if (hasBilingualBreak) {
    const lines = rawFull.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const primary = lines[0] ?? '';
    const secondary = lines.slice(1).join(' ');
    ctx.font = `700 ${baseFontPx}px Inter, "Microsoft YaHei", sans-serif`;
    const pW = ctx.measureText(primary).width;
    const secPx = Math.max(12, Math.round(baseFontPx * 0.72));
    ctx.font = `600 ${secPx}px Inter, "Microsoft YaHei", sans-serif`;
    const sW = secondary ? ctx.measureText(secondary).width : 0;
    const maxW = Math.max(pW, sW);
    const fit = Math.min(1, (W * 0.88) / Math.max(1, maxW));
    const pPx = Math.round(baseFontPx * fit);
    const sPx = Math.round(secPx * fit);
    const gap = secondary ? pPx * 0.65 : 0;
    if (preset === 'viralPill') {
      const padX = pPx * 0.45;
      const padY = pPx * 0.3;
      const boxW = maxW * fit + padX * 2;
      const boxH = pPx * 1.1 + (secondary ? sPx * 1.1 + pPx * 0.25 : 0) + padY * 2;
      ctx.fillStyle = 'rgba(12, 12, 16, 0.76)';
      ctx.beginPath();
      ctx.roundRect(W / 2 - boxW / 2, cy - boxH / 2, boxW, boxH, pPx * 0.35);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.font = `700 ${pPx}px Inter, "Microsoft YaHei", sans-serif`;
    ctx.lineWidth = Math.max(2, pPx * 0.11);
    ctx.fillStyle = '#FFFFFF';
    const pY = secondary ? cy - gap * 0.55 : cy;
    ctx.strokeText(primary, W / 2, pY);
    ctx.fillText(primary, W / 2, pY);
    if (secondary) {
      ctx.font = `600 ${sPx}px Inter, "Microsoft YaHei", sans-serif`;
      ctx.lineWidth = Math.max(1.5, sPx * 0.1);
      ctx.fillStyle = '#E6E6EA';
      const sY = cy + pPx * 0.62;
      ctx.strokeText(secondary, W / 2, sY);
      ctx.fillText(secondary, W / 2, sY);
    }
    ctx.restore();
    return;
  }

  ctx.font = `700 ${baseFontPx}px Inter, "Microsoft YaHei", sans-serif`;
  const spaceW = ctx.measureText(' ').width;
  const rawWidths = active.words.map((w) => ctx.measureText(w.text).width);
  let rawTotalW = 0;
  for (let i = 0; i < active.words.length; i++) {
    if (i > 0 && needsCaptionSpace(active.words[i - 1].text, active.words[i].text)) rawTotalW += spaceW;
    rawTotalW += rawWidths[i];
  }
  const fitScale = Math.min(1, (W * 0.88) / Math.max(1, rawTotalW));
  const fontPx = Math.max(12, Math.round(baseFontPx * fitScale));
  ctx.font = `700 ${fontPx}px Inter, "Microsoft YaHei", sans-serif`;
  ctx.lineWidth = Math.max(2, fontPx * (preset === 'viralPill' ? 0.1 : 0.12));

  if ((captionStyle.highlight || captionStyle.emphasisWords?.length) && active.words.length > 0) {
    const spW = ctx.measureText(' ').width;
    const widths = active.words.map((w) => ctx.measureText(w.text).width);
    let totalW = 0;
    for (let i = 0; i < active.words.length; i++) {
      if (i > 0 && needsCaptionSpace(active.words[i - 1].text, active.words[i].text)) totalW += spW;
      totalW += widths[i];
    }
    if (preset === 'viralPill') {
      const padX = fontPx * 0.45;
      const padY = fontPx * 0.28;
      ctx.fillStyle = 'rgba(12, 12, 16, 0.76)';
      ctx.beginPath();
      ctx.roundRect(W / 2 - totalW / 2 - padX, cy - fontPx * 0.55 - padY, totalW + padX * 2, fontPx * 1.1 + padY * 2, fontPx * 0.35);
      ctx.fill();
    }
    let curX = W / 2 - totalW / 2;
    ctx.textAlign = 'left';
    active.words.forEach((w, idx) => {
      if (idx > 0 && needsCaptionSpace(active.words[idx - 1].text, w.text)) curX += spW;
      const isCurrent = Boolean(captionStyle.highlight) && playhead >= w.start && playhead <= w.end;
      const isEmph = isCaptionWordEmphasized(w.text, captionStyle.emphasisWords);
      if (isCurrent && preset === 'viralPill') {
        ctx.fillStyle = '#FFE82B';
      } else if (isCurrent && preset === 'neonGlow') {
        ctx.fillStyle = '#4FD5FF';
        ctx.shadowColor = 'rgba(79, 213, 255, 0.85)';
        ctx.shadowBlur = Math.max(6, fontPx * 0.28);
      } else if (isCurrent) {
        ctx.fillStyle = '#FF4A1C';
        ctx.shadowBlur = 0;
      } else if (isEmph) {
        ctx.fillStyle = '#FFE82B';
        ctx.shadowBlur = 0;
      } else {
        ctx.fillStyle = '#FFFFFF';
        ctx.shadowBlur = 0;
      }
      if ((isCurrent || isEmph) && preset !== 'classic') {
        ctx.save();
        const wordCx = curX + widths[idx] / 2;
        ctx.translate(wordCx, cy);
        ctx.scale(1.08, 1.08);
        ctx.strokeText(w.text, -widths[idx] / 2, 0);
        ctx.fillText(w.text, -widths[idx] / 2, 0);
        ctx.restore();
      } else {
        ctx.strokeText(w.text, curX, cy);
        ctx.fillText(w.text, curX, cy);
      }
      ctx.shadowBlur = 0;
      curX += widths[idx];
    });
  } else {
    const text = rawFull;
    if (preset === 'viralPill') {
      const wTxt = ctx.measureText(text).width;
      const padX = fontPx * 0.45;
      const padY = fontPx * 0.28;
      ctx.fillStyle = 'rgba(12, 12, 16, 0.76)';
      ctx.beginPath();
      ctx.roundRect(W / 2 - wTxt / 2 - padX, cy - fontPx * 0.55 - padY, wTxt + padX * 2, fontPx * 1.1 + padY * 2, fontPx * 0.35);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeText(text, W / 2, cy);
    ctx.fillText(text, W / 2, cy);
  }
  ctx.restore();
}

class LutLibrary {
  private lutCache = new Map<string, Uint8Array>();
  private cubeFileCache = new Map<string, ParsedCubeLUT>();

  async ensureExternalCube(path?: string): Promise<void> {
    if (!path || !path.toLowerCase().endsWith('.cube') || this.cubeFileCache.has(path)) return;
    const text = await window.vectrail.readTextFile(path);
    if (text) {
      const parsed = parseCubeText(text);
      if (parsed) this.cubeFileCache.set(path, parsed);
    }
  }

  getPackedLut(grade?: ColorGrade): Uint8Array | null {
    if (!grade || isGradeNeutral(grade)) return null;
    const key = JSON.stringify(grade);
    let lut = this.lutCache.get(key);
    if (!lut) {
      const ext = grade.look ? this.cubeFileCache.get(grade.look) : undefined;
      const fLut = bakeGradeLUT(grade, ext);
      if (!fLut) return null;
      const bytes = new Uint8Array(fLut.length);
      for (let i = 0; i < fLut.length; i++) {
        bytes[i] = Math.max(0, Math.min(255, Math.round(fLut[i] * 255)));
      }
      lut = bytes;
      if (this.lutCache.size > 120) this.lutCache.clear();
      this.lutCache.set(key, lut);
    }
    return lut;
  }
}

const SCENE_VS_SRC = `#version 300 es
in vec2 a_corner;
uniform vec4 u_rect;
uniform vec2 u_canvasSize;
uniform int u_rotation;
uniform int u_flip;
uniform float u_angleRad;
uniform vec2 u_skew;
uniform vec4 u_crop;
out vec2 v_uv;
out vec2 v_localUv;
void main() {
  vec2 center = u_rect.xy + 0.5 * u_rect.zw;
  vec2 local = (a_corner - 0.5) * u_rect.zw;
  local = vec2(local.x + local.y * u_skew.x, local.y + local.x * u_skew.y);
  float c = cos(u_angleRad);
  float s = sin(u_angleRad);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 px = center + rotated;
  vec2 ndc = vec2(
    (px.x / max(1.0, u_canvasSize.x)) * 2.0 - 1.0,
    1.0 - (px.y / max(1.0, u_canvasSize.y)) * 2.0
  );
  vec2 uv = mix(u_crop.xy, vec2(1.0) - u_crop.zw, a_corner);
  if (u_flip == 1) {
    uv.x = 1.0 - uv.x;
  }
  if (u_rotation == 90) {
    uv = vec2(uv.y, 1.0 - uv.x);
  } else if (u_rotation == 180) {
    uv = vec2(1.0 - uv.x, 1.0 - uv.y);
  } else if (u_rotation == 270) {
    uv = vec2(1.0 - uv.y, uv.x);
  }
  v_uv = uv;
  v_localUv = a_corner;
  gl_Position = vec4(ndc, 0.0, 1.0);
}`;

const SCENE_FS_SRC = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D u_tex;
uniform sampler3D u_lut;
uniform int u_useLut;
uniform int u_isSolid;
uniform vec4 u_solidColor;
uniform float u_alpha;
uniform vec2 u_rectSize;
uniform float u_cornerRadius;
uniform int u_useChromaKey;
uniform vec3 u_keyColor;
uniform float u_keySim;
uniform float u_keyBlend;
uniform int u_useLumaKey;
uniform float u_lumaThresh;
uniform float u_lumaTol;
uniform float u_lumaSoft;
uniform int u_maskType;
uniform vec4 u_maskRect;
uniform float u_maskFeather;
uniform float u_maskRotRad;
uniform int u_maskInvert;
in vec2 v_uv;
in vec2 v_localUv;
out vec4 outColor;
void main() {
  if (u_isSolid == 1) {
    outColor = vec4(u_solidColor.rgb, u_solidColor.a * u_alpha);
    return;
  }
  vec4 c = texture(u_tex, v_uv);
  float outA = c.a * u_alpha;
  if (u_useChromaKey == 1) {
    float dist = distance(c.rgb, u_keyColor);
    float keyMask = smoothstep(u_keySim, u_keySim + max(0.005, u_keyBlend), dist);
    outA *= keyMask;
    if (keyMask < 0.99) {
      float luma = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb = mix(vec3(luma), c.rgb, smoothstep(0.0, 0.85, keyMask));
    }
  }
  if (u_useLumaKey == 1) {
    float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
    float ldist = abs(lum - u_lumaThresh);
    float lMask = smoothstep(u_lumaTol, u_lumaTol + max(0.005, u_lumaSoft), ldist);
    outA *= lMask;
  }
  if (u_useLut == 1) {
    c.rgb = texture(u_lut, clamp(c.rgb, 0.0, 1.0)).rgb;
  }
  if (u_cornerRadius > 0.001) {
    vec2 sz = max(vec2(2.0), u_rectSize);
    vec2 halfSize = sz * 0.5;
    float rad = clamp(u_cornerRadius, 0.0, 0.5) * min(sz.x, sz.y);
    vec2 p = abs((v_localUv - 0.5) * sz) - (halfSize - vec2(rad));
    float sdf = length(max(p, 0.0)) + min(max(p.x, p.y), 0.0) - rad;
    outA *= 1.0 - smoothstep(-1.0, 0.75, sdf);
  }
  if (u_maskType > 0) {
    vec2 aspect = max(vec2(2.0), u_rectSize);
    vec2 q = (v_localUv - u_maskRect.xy) * aspect;
    float mc = cos(-u_maskRotRad);
    float ms = sin(-u_maskRotRad);
    vec2 qr = vec2(q.x * mc - q.y * ms, q.x * ms + q.y * mc);
    vec2 halfBox = max(vec2(2.0), u_maskRect.zw * aspect * 0.5);
    float featherPx = max(1.0, u_maskFeather * min(aspect.x, aspect.y));
    float mSdf = 0.0;
    if (u_maskType == 1) {
      vec2 e = qr / halfBox;
      mSdf = (length(e) - 1.0) * min(halfBox.x, halfBox.y);
    } else if (u_maskType == 2) {
      vec2 d = abs(qr) - halfBox;
      mSdf = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
    } else {
      mSdf = qr.x;
    }
    float mAlpha = 1.0 - smoothstep(-featherPx * 0.5, featherPx * 0.5, mSdf);
    if (u_maskInvert == 1) mAlpha = 1.0 - mAlpha;
    outA *= clamp(mAlpha, 0.0, 1.0);
  }
  outColor = vec4(c.rgb, outA);
}`;

export interface DrawVisualExtras {
  cropLeft?: number;
  cropTop?: number;
  cropRight?: number;
  cropBottom?: number;
  cornerRadius?: number;
  skewXRad?: number;
  skewYRad?: number;
  chromaKey?: { r: number; g: number; b: number; similarity: number; blend: number };
  lumaKey?: { threshold: number; tolerance: number; softness: number };
  mask?: {
    type: 1 | 2 | 3;
    x: number;
    y: number;
    width: number;
    height: number;
    feather: number;
    rotationRad: number;
    invert: boolean;
  };
}

/** Direct GPU WebGL2 compositor rendering video/images, 3D LUTs, transitions, and cached overlays cleanly without Canvas2D readback. */
class WebGLSceneRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private slotTextures = new Map<string, { tex: WebGLTexture; lastKey: string | null }>();
  private lutTex: WebGLTexture;
  private uRectLoc: WebGLUniformLocation | null;
  private uCanvasSizeLoc: WebGLUniformLocation | null;
  private uRotationLoc: WebGLUniformLocation | null;
  private uFlipLoc: WebGLUniformLocation | null;
  private uAngleRadLoc: WebGLUniformLocation | null;
  private uSkewLoc: WebGLUniformLocation | null;
  private uTexLoc: WebGLUniformLocation | null;
  private uLutLoc: WebGLUniformLocation | null;
  private uUseLutLoc: WebGLUniformLocation | null;
  private uIsSolidLoc: WebGLUniformLocation | null;
  private uSolidColorLoc: WebGLUniformLocation | null;
  private uAlphaLoc: WebGLUniformLocation | null;
  private uCropLoc: WebGLUniformLocation | null;
  private uRectSizeLoc: WebGLUniformLocation | null;
  private uCornerRadiusLoc: WebGLUniformLocation | null;
  private uUseChromaKeyLoc: WebGLUniformLocation | null;
  private uKeyColorLoc: WebGLUniformLocation | null;
  private uKeySimLoc: WebGLUniformLocation | null;
  private uKeyBlendLoc: WebGLUniformLocation | null;
  private uUseLumaKeyLoc: WebGLUniformLocation | null;
  private uLumaThreshLoc: WebGLUniformLocation | null;
  private uLumaTolLoc: WebGLUniformLocation | null;
  private uLumaSoftLoc: WebGLUniformLocation | null;
  private uMaskTypeLoc: WebGLUniformLocation | null;
  private uMaskRectLoc: WebGLUniformLocation | null;
  private uMaskFeatherLoc: WebGLUniformLocation | null;
  private uMaskRotRadLoc: WebGLUniformLocation | null;
  private uMaskInvertLoc: WebGLUniformLocation | null;
  private lastLutRef: Uint8Array | null = null;
  private textCache = new Map<string, { canvas: HTMLCanvasElement; tex: WebGLTexture }>();
  private captionCache: { key: string; canvas: HTMLCanvasElement; tex: WebGLTexture } | null = null;

  private constructor(gl: WebGL2RenderingContext, program: WebGLProgram) {
    this.gl = gl;
    this.program = program;
    this.uRectLoc = gl.getUniformLocation(program, 'u_rect');
    this.uCanvasSizeLoc = gl.getUniformLocation(program, 'u_canvasSize');
    this.uRotationLoc = gl.getUniformLocation(program, 'u_rotation');
    this.uFlipLoc = gl.getUniformLocation(program, 'u_flip');
    this.uAngleRadLoc = gl.getUniformLocation(program, 'u_angleRad');
    this.uSkewLoc = gl.getUniformLocation(program, 'u_skew');
    this.uTexLoc = gl.getUniformLocation(program, 'u_tex');
    this.uLutLoc = gl.getUniformLocation(program, 'u_lut');
    this.uUseLutLoc = gl.getUniformLocation(program, 'u_useLut');
    this.uIsSolidLoc = gl.getUniformLocation(program, 'u_isSolid');
    this.uSolidColorLoc = gl.getUniformLocation(program, 'u_solidColor');
    this.uAlphaLoc = gl.getUniformLocation(program, 'u_alpha');
    this.uCropLoc = gl.getUniformLocation(program, 'u_crop');
    this.uRectSizeLoc = gl.getUniformLocation(program, 'u_rectSize');
    this.uCornerRadiusLoc = gl.getUniformLocation(program, 'u_cornerRadius');
    this.uUseChromaKeyLoc = gl.getUniformLocation(program, 'u_useChromaKey');
    this.uKeyColorLoc = gl.getUniformLocation(program, 'u_keyColor');
    this.uKeySimLoc = gl.getUniformLocation(program, 'u_keySim');
    this.uKeyBlendLoc = gl.getUniformLocation(program, 'u_keyBlend');
    this.uUseLumaKeyLoc = gl.getUniformLocation(program, 'u_useLumaKey');
    this.uLumaThreshLoc = gl.getUniformLocation(program, 'u_lumaThresh');
    this.uLumaTolLoc = gl.getUniformLocation(program, 'u_lumaTol');
    this.uLumaSoftLoc = gl.getUniformLocation(program, 'u_lumaSoft');
    this.uMaskTypeLoc = gl.getUniformLocation(program, 'u_maskType');
    this.uMaskRectLoc = gl.getUniformLocation(program, 'u_maskRect');
    this.uMaskFeatherLoc = gl.getUniformLocation(program, 'u_maskFeather');
    this.uMaskRotRadLoc = gl.getUniformLocation(program, 'u_maskRotRad');
    this.uMaskInvertLoc = gl.getUniformLocation(program, 'u_maskInvert');

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const locCorner = gl.getAttribLocation(program, 'a_corner');
    gl.enableVertexAttribArray(locCorner);
    gl.vertexAttribPointer(locCorner, 2, gl.FLOAT, false, 0, 0);

    this.lutTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(program);
    gl.uniform1i(this.uTexLoc, 0);
    gl.uniform1i(this.uLutLoc, 1);
  }

  static tryCreate(canvas: HTMLCanvasElement): WebGLSceneRenderer | null {
    try {
      const gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      if (!gl) return null;
      const compile = (type: number, src: string): WebGLShader | null => {
        const s = gl.createShader(type);
        if (!s) return null;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
        return s;
      };
      const vs = compile(gl.VERTEX_SHADER, SCENE_VS_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, SCENE_FS_SRC);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      if (!prog) return null;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
      return new WebGLSceneRenderer(gl, prog);
    } catch {
      return null;
    }
  }

  private create2DTex(gl: WebGL2RenderingContext): WebGLTexture {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  beginFrame(W: number, H: number): void {
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.program);
    gl.uniform2f(this.uCanvasSizeLoc, W, H);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  setWipeWidth(wipeWidthPx: number | null, H: number): void {
    const gl = this.gl;
    if (wipeWidthPx === null) {
      gl.disable(gl.SCISSOR_TEST);
    } else {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, Math.max(0, Math.round(wipeWidthPx)), H);
    }
  }

  drawSolid(x: number, y: number, w: number, h: number, color: RGBA, alpha: number): void {
    const gl = this.gl;
    gl.uniform4f(this.uRectLoc, x, y, w, h);
    gl.uniform2f(this.uRectSizeLoc, w, h);
    gl.uniform4f(this.uCropLoc, 0, 0, 0, 0);
    gl.uniform1f(this.uCornerRadiusLoc, 0);
    gl.uniform1i(this.uUseChromaKeyLoc, 0);
    gl.uniform1i(this.uRotationLoc, 0);
    gl.uniform1i(this.uFlipLoc, 0);
    gl.uniform1f(this.uAngleRadLoc, 0);
    gl.uniform1i(this.uTexLoc, 0);
    gl.uniform1i(this.uLutLoc, 1);
    gl.uniform1i(this.uIsSolidLoc, 1);
    gl.uniform1i(this.uUseLutLoc, 0);
    gl.uniform4f(this.uSolidColorLoc, color.r, color.g, color.b, color.a ?? 1);
    gl.uniform1f(this.uAlphaLoc, alpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  drawSource(
    source: TexImageSource,
    x: number,
    y: number,
    w: number,
    h: number,
    lut: Uint8Array | null,
    alpha: number,
    rotation = 0,
    flip = false,
    texCacheKey?: string,
    angleRad = 0,
    extras?: DrawVisualExtras,
    slotKey = 'default'
  ): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    let entry = this.slotTextures.get(slotKey);
    if (!entry) {
      if (this.slotTextures.size >= 12) {
        const oldestKey = this.slotTextures.keys().next().value;
        if (oldestKey !== undefined) {
          const old = this.slotTextures.get(oldestKey);
          if (old) gl.deleteTexture(old.tex);
          this.slotTextures.delete(oldestKey);
        }
      }
      entry = { tex: this.create2DTex(gl), lastKey: null };
      this.slotTextures.set(slotKey, entry);
    } else {
      // Refresh LRU position
      this.slotTextures.delete(slotKey);
      this.slotTextures.set(slotKey, entry);
    }
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    if (!texCacheKey || entry.lastKey !== texCacheKey) {
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        entry.lastKey = texCacheKey ?? null;
      } catch {
        entry.lastKey = null;
        return;
      }
    }
    this.bindLutAndDraw(0, x, y, w, h, lut, alpha, rotation, flip, angleRad, extras);
  }

  private bindLutAndDraw(
    texUnit: number,
    x: number,
    y: number,
    w: number,
    h: number,
    lut: Uint8Array | null,
    alpha: number,
    rotation = 0,
    flip = false,
    angleRad = 0,
    extras?: DrawVisualExtras
  ): void {
    const gl = this.gl;
    gl.uniform4f(this.uRectLoc, x, y, w, h);
    gl.uniform2f(this.uRectSizeLoc, w, h);
    gl.uniform4f(
      this.uCropLoc,
      extras?.cropLeft ?? 0,
      extras?.cropTop ?? 0,
      extras?.cropRight ?? 0,
      extras?.cropBottom ?? 0
    );
    gl.uniform1f(this.uCornerRadiusLoc, extras?.cornerRadius ?? 0);
    gl.uniform2f(
      this.uSkewLoc,
      Math.tan(extras?.skewXRad ?? 0),
      Math.tan(extras?.skewYRad ?? 0)
    );
    if (extras?.chromaKey) {
      gl.uniform1i(this.uUseChromaKeyLoc, 1);
      gl.uniform3f(this.uKeyColorLoc, extras.chromaKey.r, extras.chromaKey.g, extras.chromaKey.b);
      gl.uniform1f(this.uKeySimLoc, extras.chromaKey.similarity);
      gl.uniform1f(this.uKeyBlendLoc, extras.chromaKey.blend);
    } else {
      gl.uniform1i(this.uUseChromaKeyLoc, 0);
    }
    if (extras?.lumaKey) {
      gl.uniform1i(this.uUseLumaKeyLoc, 1);
      gl.uniform1f(this.uLumaThreshLoc, extras.lumaKey.threshold);
      gl.uniform1f(this.uLumaTolLoc, extras.lumaKey.tolerance);
      gl.uniform1f(this.uLumaSoftLoc, extras.lumaKey.softness);
    } else {
      gl.uniform1i(this.uUseLumaKeyLoc, 0);
    }
    if (extras?.mask) {
      gl.uniform1i(this.uMaskTypeLoc, extras.mask.type);
      gl.uniform4f(
        this.uMaskRectLoc,
        extras.mask.x,
        extras.mask.y,
        extras.mask.width,
        extras.mask.height
      );
      gl.uniform1f(this.uMaskFeatherLoc, extras.mask.feather);
      gl.uniform1f(this.uMaskRotRadLoc, extras.mask.rotationRad);
      gl.uniform1i(this.uMaskInvertLoc, extras.mask.invert ? 1 : 0);
    } else {
      gl.uniform1i(this.uMaskTypeLoc, 0);
    }
    gl.uniform1i(this.uRotationLoc, rotation);
    gl.uniform1i(this.uFlipLoc, flip ? 1 : 0);
    gl.uniform1f(this.uAngleRadLoc, angleRad);
    gl.uniform1i(this.uTexLoc, texUnit);
    gl.uniform1i(this.uLutLoc, 1);
    gl.uniform1i(this.uIsSolidLoc, 0);
    if (lut) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
      if (this.lastLutRef !== lut) {
        gl.texImage3D(
          gl.TEXTURE_3D,
          0,
          gl.RGBA8,
          GRADE_CUBE_DIM,
          GRADE_CUBE_DIM,
          GRADE_CUBE_DIM,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          lut
        );
        this.lastLutRef = lut;
      }
      gl.uniform1i(this.uUseLutLoc, 1);
    } else {
      gl.uniform1i(this.uUseLutLoc, 0);
    }
    gl.uniform1f(this.uAlphaLoc, alpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  drawCachedText(tStyle: TextStyle, W: number, H: number, alpha: number, localT = 1): void {
    const gl = this.gl;
    const key = `${W}x${H}:${JSON.stringify(tStyle)}`;
    let cached = this.textCache.get(key);
    if (!cached) {
      if (this.textCache.size >= 24) {
        const oldestKey = this.textCache.keys().next().value;
        if (oldestKey) {
          const old = this.textCache.get(oldestKey);
          if (old) gl.deleteTexture(old.tex);
          this.textCache.delete(oldestKey);
        }
      }
      const off = document.createElement('canvas');
      off.width = W;
      off.height = H;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      drawTextOverlay(ctx, tStyle, W, H);
      const tex = this.create2DTex(gl);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, off);
      cached = { canvas: off, tex };
      this.textCache.set(key, cached);
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cached.tex);
    }
    const ent = textEntranceMotion(tStyle.entrance, localT);
    const finalAlpha = Math.min(1, Math.max(0, alpha * (tStyle.opacity ?? 1) * ent.alpha));
    const ox = tStyle.x * W;
    const oy = tStyle.y * H;
    const s = ent.scale;
    const dx = ox * (1 - s);
    const dy = oy * (1 - s) + ent.dyFrac * H;
    this.bindLutAndDraw(0, dx, dy, W * s, H * s, null, finalAlpha);
  }

  drawCachedCaption(
    captionStyle: CaptionStyle,
    active: CaptionBlock,
    playhead: number,
    W: number,
    H: number
  ): void {
    const gl = this.gl;
    const activeWordIdx = captionStyle.highlight
      ? active.words.findIndex((w) => playhead >= w.start && playhead <= w.end)
      : -1;
    const textKey = active.words.map((w) => w.text).join(' ');
    const emphKey = (captionStyle.emphasisWords ?? []).join(',');
    const key = `${W}x${H}:${captionStyle.preset ?? 'classic'}:${captionStyle.size}:${captionStyle.position}:${Boolean(captionStyle.highlight)}:${emphKey}:${activeWordIdx}:${textKey}`;
    if (!this.captionCache || this.captionCache.key !== key) {
      const off = this.captionCache?.canvas ?? document.createElement('canvas');
      if (off.width !== W || off.height !== H) {
        off.width = W;
        off.height = H;
      }
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);
      drawCaptionOverlay(ctx, captionStyle, active, playhead, W, H);
      const tex = this.captionCache?.tex ?? this.create2DTex(gl);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, off);
      this.captionCache = { key, canvas: off, tex };
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.captionCache.tex);
    }
    this.bindLutAndDraw(0, 0, 0, W, H, null, 1);
  }
}

const VS_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FS_SRC = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D u_tex;
uniform sampler3D u_lut;
uniform int u_useLut;
uniform float u_alpha;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  if (u_useLut == 1) {
    vec3 graded = texture(u_lut, clamp(c.rgb, 0.0, 1.0)).rgb;
    c.rgb = graded;
  }
  outColor = vec4(c.rgb, c.a * u_alpha);
}`;

class WebGLGrader {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private uTexLoc: WebGLUniformLocation | null = null;
  private uLutLoc: WebGLUniformLocation | null = null;
  private uUseLutLoc: WebGLUniformLocation | null = null;
  private uAlphaLoc: WebGLUniformLocation | null = null;

  constructor(private readonly luts: LutLibrary) {
    this.canvas = document.createElement('canvas');
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) return;
    this.gl = gl;
    const vs = this.compile(gl, gl.VERTEX_SHADER, VS_SRC);
    const fs = this.compile(gl, gl.FRAGMENT_SHADER, FS_SRC);
    if (!vs || !fs) return;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    this.program = prog;
    this.uTexLoc = gl.getUniformLocation(prog, 'u_tex');
    this.uLutLoc = gl.getUniformLocation(prog, 'u_lut');
    this.uUseLutLoc = gl.getUniformLocation(prog, 'u_useLut');
    this.uAlphaLoc = gl.getUniformLocation(prog, 'u_alpha');

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -1, -1, 0, 1,
         1, -1, 1, 1,
        -1,  1, 0, 0,
         1,  1, 1, 0,
      ]),
      gl.STATIC_DRAW
    );
    const locPos = gl.getAttribLocation(prog, 'a_pos');
    const locUv = gl.getAttribLocation(prog, 'a_uv');
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(locUv);
    gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, 16, 8);

    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.lutTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    gl.activeTexture(gl.TEXTURE0);
  }

  private compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
    return s;
  }

  render(
    source: HTMLVideoElement | HTMLImageElement,
    width: number,
    height: number,
    grade?: ColorGrade,
    alpha = 1
  ): HTMLCanvasElement | null {
    const gl = this.gl;
    if (!gl || !this.program || !this.tex || !this.lutTex) return null;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return null;
    }
    gl.uniform1i(this.uTexLoc, 0);
    gl.uniform1i(this.uLutLoc, 1);

    const lut = this.luts.getPackedLut(grade);
    if (lut) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
        gl.texImage3D(
          gl.TEXTURE_3D,
          0,
          gl.RGBA8,
          GRADE_CUBE_DIM,
          GRADE_CUBE_DIM,
          GRADE_CUBE_DIM,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          lut
        );
        gl.uniform1i(this.uUseLutLoc, 1);
    } else {
      gl.uniform1i(this.uUseLutLoc, 0);
    }

    gl.uniform1f(this.uAlphaLoc, alpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }
}

export class PreviewCompositor {
  private videos = new Map<string, HTMLVideoElement>();
  private images = new Map<string, HTMLImageElement>();
  private webcodecs = new WebCodecsVideoProvider();
  private scrubStrips: Record<string, ScrubStripInfo> = {};
  private scrubImages = new Map<string, HTMLImageElement>();
  private luts = new LutLibrary();
  private grader = new WebGLGrader(this.luts);
  private glRenderers = new WeakMap<HTMLCanvasElement, WebGLSceneRenderer>();
  private failedGlCanvases = new WeakSet<HTMLCanvasElement>();
  private transitionPlanCache = new WeakMap<Project, Map<string, TransitionPlan>>();
  private captionBlocksCache: {
    project: Project;
    transcripts: Record<string, Transcript>;
    blocks: CaptionBlock[];
  } | null = null;
  private onReady?: () => void;

  private getTransitionPlan(project: Project, clip: Project['clips'][number]): TransitionPlan {
    let byClip = this.transitionPlanCache.get(project);
    if (!byClip) {
      byClip = new Map<string, TransitionPlan>();
      this.transitionPlanCache.set(project, byClip);
    }
    let plan = byClip.get(clip.id);
    if (!plan) {
      plan = transitionPlanForClip(project, clip);
      byClip.set(clip.id, plan);
    }
    return plan;
  }

  private getCaptionBlocks(project: Project, transcripts: Record<string, Transcript>): CaptionBlock[] {
    if (
      this.captionBlocksCache &&
      this.captionBlocksCache.project === project &&
      this.captionBlocksCache.transcripts === transcripts
    ) {
      return this.captionBlocksCache.blocks;
    }
    const blocks = buildCaptionBlocks(project, transcripts);
    this.captionBlocksCache = { project, transcripts, blocks };
    return blocks;
  }

  private getGlRenderer(canvas: HTMLCanvasElement): WebGLSceneRenderer | null {
    if (this.failedGlCanvases.has(canvas)) return null;
    let renderer = this.glRenderers.get(canvas);
    if (!renderer) {
      const created = WebGLSceneRenderer.tryCreate(canvas);
      if (!created) {
        this.failedGlCanvases.add(canvas);
        return null;
      }
      this.glRenderers.set(canvas, created);
      renderer = created;
    }
    return renderer;
  }

  setOnReady(cb?: () => void): void {
    this.onReady = cb;
    this.webcodecs.setOnReady(cb);
  }

  dispose(): void {
    this.webcodecs.dispose();
    for (const v of this.videos.values()) {
      if (!v.paused) v.pause();
      v.removeAttribute('src');
      v.load();
    }
    this.videos.clear();
  }

  setScrubStrips(strips: Record<string, ScrubStripInfo> = {}): void {
    this.scrubStrips = strips;
  }

  private getScrubFrame(assetId: string, sourceTime: number): HTMLImageElement | null {
    const strip = this.scrubStrips[assetId];
    if (!strip || !strip.files.length || strip.rate <= 0) return null;
    const idx = Math.min(strip.files.length - 1, Math.max(0, Math.round(sourceTime * strip.rate)));
    const pickUrl = (i: number) => this.mediaUrl(strip.files[i]);
    const load = (i: number) => {
      const url = pickUrl(i);
      let img = this.scrubImages.get(url);
      if (!img) {
        img = document.createElement('img');
        img.crossOrigin = 'anonymous';
        img.src = url;
        img.addEventListener('load', () => this.onReady?.());
        if (this.scrubImages.size > 480) this.scrubImages.clear();
        this.scrubImages.set(url, img);
      }
      return img;
    };
    const target = load(idx);
    if (target.complete && target.naturalWidth > 0) return target;
    for (const offset of [-1, 1, -2, 2]) {
      const ni = idx + offset;
      if (ni >= 0 && ni < strip.files.length) {
        const neighbor = this.scrubImages.get(pickUrl(ni));
        if (neighbor && neighbor.complete && neighbor.naturalWidth > 0) return neighbor;
      }
    }
    return null;
  }

  private mediaUrl(filePath: string): string {
    return `vectrail-media://local?path=${encodeURIComponent(filePath)}`;
  }

  private getVideo(asset: MediaAsset): HTMLVideoElement {
    const srcPath = asset.playablePath ?? asset.path;
    let el = this.videos.get(srcPath);
    if (!el) {
      el = document.createElement('video');
      el.crossOrigin = 'anonymous';
      el.src = this.mediaUrl(srcPath);
      el.muted = true;
      el.preload = 'auto';
      el.playsInline = true;
      el.addEventListener('loadedmetadata', () => {
        const pending = Number(el!.dataset.pendingSeek);
        if (Number.isFinite(pending) && pending >= 0) {
          el!.currentTime = pending;
          delete el!.dataset.pendingSeek;
        }
        this.onReady?.();
      });
      el.addEventListener('loadeddata', () => this.onReady?.());
      el.addEventListener('canplay', () => this.onReady?.());
      el.addEventListener('seeked', () => this.onReady?.());
      el.addEventListener('error', () => {
        console.error('[Vectrail] video load error:', srcPath, el?.error?.code, el?.error?.message);
      });
      this.videos.set(srcPath, el);
    }
    return el;
  }

  private getImage(asset: MediaAsset): HTMLImageElement {
    let el = this.images.get(asset.path);
    if (!el) {
      el = document.createElement('img');
      el.crossOrigin = 'anonymous';
      el.src = this.mediaUrl(asset.path);
      el.addEventListener('load', () => this.onReady?.());
      this.images.set(asset.path, el);
    }
    return el;
  }

  renderSourcePreview(canvas: HTMLCanvasElement, asset: MediaAsset, time: number): void {
    const glRenderer = this.getGlRenderer(canvas);
    const w = canvas.width;
    const h = canvas.height;
    if (glRenderer) {
      glRenderer.beginFrame(w, h);
      let drawable: TexImageSource | null = null;
      let mw = asset.width;
      let mh = asset.height;
      let rotation = 0;
      let flip = false;
      if (asset.kind === 'image') {
        const img = this.getImage(asset);
        if (img.complete && img.naturalWidth > 0) {
          drawable = img;
          mw = img.naturalWidth;
          mh = img.naturalHeight;
        }
      } else if (asset.kind === 'video') {
        const clamped = Math.max(0, Math.min(Math.max(0, asset.duration - 0.02), time));
        this.webcodecs.syncClip(asset, clamped, false, false);
        const wc = this.webcodecs.getFrame(asset, clamped, false);
        if (wc) {
          drawable = wc.frame;
          mw = wc.displayWidth;
          mh = wc.displayHeight;
          rotation = wc.rotation;
          flip = wc.flip;
        } else {
          const el = this.getVideo(asset);
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - clamped) > 0.04) {
            if (el.readyState < 1) el.dataset.pendingSeek = String(clamped);
            else el.currentTime = clamped;
          }
          const videoSettled = el.readyState >= 2 && el.videoWidth > 0 && !el.seeking && Math.abs(el.currentTime - clamped) <= 0.08;
          const scrubImg = !videoSettled ? this.getScrubFrame(asset.id, clamped) : null;
          if (videoSettled) {
            drawable = el;
            mw = el.videoWidth;
            mh = el.videoHeight;
          } else if (scrubImg) {
            drawable = scrubImg;
            mw = scrubImg.naturalWidth;
            mh = scrubImg.naturalHeight;
          } else if (el.readyState >= 2 && el.videoWidth > 0) {
            drawable = el;
            mw = el.videoWidth;
            mh = el.videoHeight;
          }
        }
      }
      if (drawable && mw > 0 && mh > 0) {
        const ratio = Math.min(w / mw, h / mh);
        const dw = mw * ratio;
        const dh = mh * ratio;
        glRenderer.drawSource(drawable, (w - dw) / 2, (h - dh) / 2, dw, dh, null, 1, rotation, flip);
      }
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);

    if (asset.kind === 'image') {
      const img = this.getImage(asset);
      if (!img.complete || img.naturalWidth === 0) return;
      const ratio = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * ratio;
      const dh = img.naturalHeight * ratio;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      return;
    }

    if (asset.kind === 'video') {
      const el = this.getVideo(asset);
      if (!el.paused) el.pause();
      const clamped = Math.max(0, Math.min(Math.max(0, asset.duration - 0.02), time));
      if (Math.abs(el.currentTime - clamped) > 0.04) {
        if (el.readyState < 1) el.dataset.pendingSeek = String(clamped);
        else el.currentTime = clamped;
      }
      const videoSettled = el.readyState >= 2 && el.videoWidth > 0 && !el.seeking && Math.abs(el.currentTime - clamped) <= 0.08;
      const scrubImg = !videoSettled ? this.getScrubFrame(asset.id, clamped) : null;
      const drawable: CanvasImageSource | null = videoSettled
        ? el
        : scrubImg ?? (el.readyState >= 2 && el.videoWidth > 0 ? el : null);
      if (!drawable) return;
      const mw = drawable === el ? el.videoWidth : (drawable as HTMLImageElement).naturalWidth;
      const mh = drawable === el ? el.videoHeight : (drawable as HTMLImageElement).naturalHeight;
      if (mw <= 0 || mh <= 0) return;
      const ratio = Math.min(w / mw, h / mh);
      const dw = mw * ratio;
      const dh = mh * ratio;
      ctx.drawImage(drawable, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
  }

  syncMediaElements(project: Project, playhead: number, playing: boolean): void {
    const activeAssetIDs = new Set<string>();
    const activeSlotKeys = new Set<string>();
    if (!playing) this.webcodecs.pauseAll();
    for (const track of project.videoTracks) {
      if (track.hidden) continue;
      for (const clip of project.clips) {
        if (clip.trackID !== track.id || clip.kind !== 'video' || !clip.assetID) continue;
        const plan = this.getTransitionPlan(project, clip);
        const isUpcoming = playing && clip.start > playhead && clip.start - playhead <= 2.2;
        const inWindow = playhead >= clip.start - plan.leadIn && playhead <= clipEnd(clip) + plan.tailOut;
        if (!inWindow && !isUpcoming) continue;
        const asset = project.assets.find((a) => a.id === clip.assetID);
        if (!asset) continue;
        activeAssetIDs.add(asset.id);
        activeSlotKeys.add(clip.id);
        if (clip.grade?.look) void this.luts.ensureExternalCube(clip.grade.look);
        if (!inWindow && isUpcoming) {
          const preSrc = Math.max(0, Math.min(asset.duration - 0.02, clip.sourceStart ?? 0));
          this.webcodecs.prefetchClip(asset, preSrc, Boolean(clip.reversed), clip.id);
          if (!this.webcodecs.isAssetReady(asset)) {
            const el = this.getVideo(asset);
            if (!el.paused) el.pause();
            if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - preSrc) > 0.15) {
              el.currentTime = preSrc;
            } else if (el.readyState < 1) {
              el.dataset.pendingSeek = String(preSrc);
            }
          }
          continue;
        }
        const rawSrc = clipSourceTimeAt(clip, playhead);
        const targetSrc = Math.max(
          0,
          Math.min(asset.duration - 0.02, clip.reversed ? asset.duration - rawSrc : rawSrc)
        );
        this.webcodecs.syncClip(asset, targetSrc, playing && !clip.freeze, Boolean(clip.reversed), clip.id);
        if (this.webcodecs.isAssetReady(asset)) {
          const existingFallback = this.videos.get(asset.playablePath ?? asset.path);
          if (existingFallback && !existingFallback.paused) existingFallback.pause();
          continue;
        }
        const el = this.getVideo(asset);
        if (playing && !clip.freeze && !clip.reversed) {
          const baseSpeed = Math.min(4, Math.max(0.1, clipSpeedAt(clip, playhead - clip.start) || 1));
          const drift = targetSrc - el.currentTime;
          if (el.readyState < 1) {
            el.dataset.pendingSeek = String(targetSrc);
          } else if (Math.abs(drift) > 0.55 && !el.seeking) {
            el.currentTime = targetSrc;
          } else if (!el.paused && Math.abs(drift) > 0.08) {
            // Micro-nudge playbackRate instead of flushing hardware decoder with hard seeks.
            const adjusted = baseSpeed * Math.max(0.92, Math.min(1.08, 1 + drift * 0.25));
            el.playbackRate = Math.min(4, Math.max(0.1, adjusted));
          } else {
            el.playbackRate = baseSpeed;
          }
          if (el.paused && el.readyState >= 2) void el.play().catch(() => {});
        } else {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - targetSrc) > 0.03) {
            if (el.readyState < 1) el.dataset.pendingSeek = String(targetSrc);
            else el.currentTime = targetSrc;
          }
        }
      }
    }
    for (const asset of project.assets) {
      if (asset.kind === 'video' && !activeAssetIDs.has(asset.id)) {
        const el = this.videos.get(asset.playablePath ?? asset.path);
        if (el && !el.paused) el.pause();
      }
    }
    if (playing) {
      this.webcodecs.pruneSlots(activeSlotKeys);
    }
  }

  renderFrame(
    canvas: HTMLCanvasElement,
    project: Project,
    playhead: number,
    transcripts: Record<string, Transcript> = {},
    playing = false
  ): void {
    const W = canvas.width;
    const H = canvas.height;
    const glRenderer = this.getGlRenderer(canvas);
    if (glRenderer) {
      this.renderFrameWebGL(glRenderer, W, H, project, playhead, transcripts, playing);
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    for (const track of project.videoTracks) {
      if (track.hidden) continue;
      const active = project.clips
        .filter((c) => {
          if (c.trackID !== track.id || c.kind === 'audio') return false;
          const plan = this.getTransitionPlan(project, c);
          return playhead >= c.start - plan.leadIn && playhead <= clipEnd(c) + plan.tailOut;
        })
        .sort((a, b) => a.start - b.start);

      for (const clip of active) {
        const plan = this.getTransitionPlan(project, clip);
        const fadeT = Math.min(Math.max(playhead, clip.start), clipEnd(clip));
        let alpha = clipFadeGainAt(clip, fadeT);
        let transDx = 0;
        let transDy = 0;
        let transScale = 1;
        if (plan.reveal) {
          const p = transitionEdgeProgress(plan.reveal, playhead);
          const smoothP = p * p * (3 - 2 * p);
          if (plan.reveal.kind === 'slideLeft') {
            transDx = (1 - smoothP) * W;
          } else if (plan.reveal.kind === 'slideUp') {
            transDy = (1 - smoothP) * H;
          } else if (plan.reveal.kind === 'zoomIn') {
            transScale = 0.78 + 0.22 * smoothP;
            alpha *= smoothP;
          } else if (plan.reveal.kind !== 'wipe') {
            alpha *= p;
          }
        }
        if (plan.conceal) {
          alpha *= 1 - transitionEdgeProgress(plan.conceal, playhead);
        }
        const trClip = transformAt(clip.transform, playhead - clip.start);
        alpha *= trClip.opacity;
        alpha = Math.min(1, Math.max(0, alpha));
        if (alpha <= 0.001) continue;

        ctx.save();
        ctx.globalAlpha = alpha;
        if (plan.reveal && plan.reveal.kind === 'wipe' && playhead < plan.reveal.end) {
          const p = transitionEdgeProgress(plan.reveal, playhead);
          const wipeFrac = p * p * (3 - 2 * p);
          ctx.beginPath();
          ctx.rect(0, 0, W * wipeFrac, H);
          ctx.clip();
        }

        if (clip.kind === 'solid') {
          ctx.fillStyle = rgbaToHex(clip.color);
          ctx.fillRect(transDx, transDy, W, H);
        } else if (clip.kind === 'text') {
          const tStyle = clip.text;
          if (tStyle) {
            const ent = textEntranceMotion(tStyle.entrance, playhead - clip.start);
            ctx.globalAlpha = alpha * (tStyle.opacity ?? 1) * ent.alpha;
            const ox = tStyle.x * W;
            const oy = tStyle.y * H;
            ctx.translate(transDx + ox, transDy + oy + ent.dyFrac * H);
            ctx.scale(ent.scale, ent.scale);
            ctx.translate(-ox, -oy);
            drawTextOverlay(ctx, tStyle, W, H);
          }
        } else if (clip.assetID) {
          const asset = project.assets.find((a) => a.id === clip.assetID);
          if (asset) {
            let drawable: CanvasImageSource | null = null;
            let mw = asset.width;
            let mh = asset.height;
            if (asset.kind === 'image') {
              const img = this.getImage(asset);
              if (img.complete && img.naturalWidth > 0) {
                drawable = img;
                mw = img.naturalWidth;
                mh = img.naturalHeight;
              }
            } else {
              const vid = this.getVideo(asset);
              const rawSrc = clipSourceTimeAt(clip, playhead);
              const targetSrc = Math.max(
                0,
                Math.min(Math.max(0, asset.duration - 0.02), clip.reversed ? asset.duration - rawSrc : rawSrc)
              );
              const videoSettled =
                vid.readyState >= 2 &&
                vid.videoWidth > 0 &&
                !vid.seeking &&
                Math.abs(vid.currentTime - targetSrc) <= 0.12;
              if (playing && vid.readyState >= 2 && vid.videoWidth > 0) {
                // Never downgrade to low-res JPEG scrub thumbnails during live playback.
                drawable = vid;
                mw = vid.videoWidth || asset.width;
                mh = vid.videoHeight || asset.height;
              } else if (videoSettled) {
                drawable = vid;
                mw = vid.videoWidth || asset.width;
                mh = vid.videoHeight || asset.height;
              } else {
                const scrubImg = this.getScrubFrame(asset.id, targetSrc);
                if (scrubImg) {
                  drawable = scrubImg;
                  mw = scrubImg.naturalWidth || asset.width;
                  mh = scrubImg.naturalHeight || asset.height;
                } else if (vid.readyState >= 2 && vid.videoWidth > 0) {
                  drawable = vid;
                  mw = vid.videoWidth || asset.width;
                  mh = vid.videoHeight || asset.height;
                }
              }
            }
            if (drawable) {
              const tr = trClip;
              const crop = normalizeCrop(clip.transform);
              const effMw = mw * Math.max(0.1, 1 - crop.left - crop.right);
              const effMh = mh * Math.max(0.1, 1 - crop.top - crop.bottom);
              const fitScale = Math.min(W / Math.max(1, effMw), H / Math.max(1, effMh));
              const dw = effMw * fitScale * tr.scale * tr.scaleX * transScale;
              const dh = effMh * fitScale * tr.scale * tr.scaleY * transScale;
              const dx = (W - dw) / 2 + tr.x * W + transDx;
              const dy = (H - dh) / 2 + tr.y * H + transDy;

              const sx = crop.left * mw;
              const sy = crop.top * mh;
              const sw = Math.max(1, effMw);
              const sh = Math.max(1, effMh);
              const gradeW = Math.max(2, Math.min(Math.round(mw), Math.max(W, Math.round(dw))));
              const gradeH = Math.max(2, Math.min(Math.round(mh), Math.max(H, Math.round(dh))));
              const graded =
                clip.grade && !isGradeNeutral(clip.grade)
                  ? this.grader.render(drawable, gradeW, gradeH, clip.grade, 1)
                  : null;
              const srcForDraw = graded ?? drawable;
              const drawX0 = graded ? crop.left * gradeW : sx;
              const drawY0 = graded ? crop.top * gradeH : sy;
              const drawW0 = graded ? gradeW * Math.max(0.1, 1 - crop.left - crop.right) : sw;
              const drawH0 = graded ? gradeH * Math.max(0.1, 1 - crop.top - crop.bottom) : sh;
              const rad = (clip.transform?.cornerRadius ?? 0) * Math.min(dw, dh);
              const clipRoundRect = (cx: number, cy: number) => {
                if (rad <= 0.5) return;
                ctx.beginPath();
                ctx.roundRect(cx, cy, dw, dh, rad);
                ctx.clip();
              };
              const clipShapeMask = (cx: number, cy: number) => {
                const m = clip.mask;
                if (!m) return;
                const mx = cx + m.x * dw;
                const my = cy + m.y * dh;
                const mwBox = Math.max(4, m.width * dw);
                const mhBox = Math.max(4, m.height * dh);
                ctx.save();
                ctx.translate(mx, my);
                if (m.rotation) ctx.rotate((m.rotation * Math.PI) / 180);
                ctx.beginPath();
                if (m.shape === 'circle') {
                  ctx.ellipse(0, 0, mwBox / 2, mhBox / 2, 0, 0, Math.PI * 2);
                } else if (m.shape === 'rect') {
                  ctx.rect(-mwBox / 2, -mhBox / 2, mwBox, mhBox);
                } else {
                  ctx.rect(-dw * 2, -dh * 2, dw * 2, dh * 4);
                }
                if (m.invert) {
                  ctx.rect(-dw * 2, -dh * 2, dw * 4, dh * 4);
                  ctx.restore();
                  ctx.clip('evenodd');
                } else {
                  ctx.restore();
                  ctx.clip();
                }
              };
              const hasSkew = Math.abs(tr.skewX) > 0.05 || Math.abs(tr.skewY) > 0.05;
              if (Math.abs(tr.rotation) > 0.05 || hasSkew) {
                ctx.translate(dx + dw / 2, dy + dh / 2);
                ctx.rotate((tr.rotation * Math.PI) / 180);
                if (hasSkew) {
                  ctx.transform(
                    1,
                    Math.tan((tr.skewY * Math.PI) / 180),
                    Math.tan((tr.skewX * Math.PI) / 180),
                    1,
                    0,
                    0
                  );
                }
                clipRoundRect(-dw / 2, -dh / 2);
                clipShapeMask(-dw / 2, -dh / 2);
                ctx.drawImage(srcForDraw, drawX0, drawY0, drawW0, drawH0, -dw / 2, -dh / 2, dw, dh);
              } else {
                clipRoundRect(dx, dy);
                clipShapeMask(dx, dy);
                ctx.drawImage(srcForDraw, drawX0, drawY0, drawW0, drawH0, dx, dy, dw, dh);
              }
            }
          }
        }
        ctx.restore();
      }
    }

    if (project.captions && !project.captions.hidden) {
      const blocks = this.getCaptionBlocks(project, transcripts);
      const active = blocks.find((b) => playhead >= b.start && playhead <= b.end);
      if (active) {
        drawCaptionOverlay(ctx, project.captions, active, playhead, W, H);
      }
    }
  }

  private resolveVisualDrawable(
    project: Project,
    clip: Project['clips'][number],
    playhead: number,
    playing: boolean
  ): { drawable: TexImageSource; mw: number; mh: number; rotation: number; flip: boolean; texKey?: string; slotKey: string } | null {
    if (!clip.assetID) return null;
    const asset = project.assets.find((a) => a.id === clip.assetID);
    if (!asset) return null;
    if (asset.kind === 'image') {
      const img = this.getImage(asset);
      if (img.complete && img.naturalWidth > 0) {
        return { drawable: img, mw: img.naturalWidth, mh: img.naturalHeight, rotation: 0, flip: false, texKey: `img:${asset.path}`, slotKey: clip.id };
      }
      return null;
    }
    const rawSrc = clipSourceTimeAt(clip, playhead);
    const targetSrc = Math.max(
      0,
      Math.min(Math.max(0, asset.duration - 0.02), clip.reversed ? asset.duration - rawSrc : rawSrc)
    );
    const wc = this.webcodecs.getFrame(asset, targetSrc, playing && !clip.freeze && !clip.reversed, clip.id);
    if (wc) {
      return {
        drawable: wc.frame,
        mw: wc.displayWidth,
        mh: wc.displayHeight,
        rotation: wc.rotation,
        flip: wc.flip,
        texKey: `wc:${asset.id}:${wc.timestamp}`,
        slotKey: clip.id,
      };
    }
    const vid = this.getVideo(asset);
    const wcOwned = this.webcodecs.isAssetReady(asset);
    const videoSettled =
      vid.readyState >= 2 &&
      vid.videoWidth > 0 &&
      !vid.seeking &&
      Math.abs(vid.currentTime - targetSrc) <= 0.12;
    if (playing && !wcOwned && vid.readyState >= 2 && vid.videoWidth > 0) {
      return { drawable: vid, mw: vid.videoWidth || asset.width, mh: vid.videoHeight || asset.height, rotation: 0, flip: false, texKey: `vid:${asset.id}:${vid.currentTime}`, slotKey: clip.id };
    }
    if (videoSettled) {
      return { drawable: vid, mw: vid.videoWidth || asset.width, mh: vid.videoHeight || asset.height, rotation: 0, flip: false, texKey: `vid:${asset.id}:${vid.currentTime}`, slotKey: clip.id };
    }
    const scrubImg = this.getScrubFrame(asset.id, targetSrc);
    if (scrubImg) {
      return { drawable: scrubImg, mw: scrubImg.naturalWidth || asset.width, mh: scrubImg.naturalHeight || asset.height, rotation: 0, flip: false, texKey: `scrub:${scrubImg.src}`, slotKey: clip.id };
    }
    if (vid.readyState >= 2 && vid.videoWidth > 0) {
      return { drawable: vid, mw: vid.videoWidth || asset.width, mh: vid.videoHeight || asset.height, rotation: 0, flip: false, texKey: `vid:${asset.id}:${vid.currentTime}`, slotKey: clip.id };
    }
    return null;
  }

  private renderFrameWebGL(
    glRenderer: WebGLSceneRenderer,
    W: number,
    H: number,
    project: Project,
    playhead: number,
    transcripts: Record<string, Transcript>,
    playing: boolean
  ): void {
    glRenderer.beginFrame(W, H);
    for (const track of project.videoTracks) {
      if (track.hidden) continue;
      const active = project.clips
        .filter((c) => {
          if (c.trackID !== track.id || c.kind === 'audio') return false;
          const plan = this.getTransitionPlan(project, c);
          return playhead >= c.start - plan.leadIn && playhead <= clipEnd(c) + plan.tailOut;
        })
        .sort((a, b) => a.start - b.start);

      for (const clip of active) {
        const plan = this.getTransitionPlan(project, clip);
        const fadeT = Math.min(Math.max(playhead, clip.start), clipEnd(clip));
        let alpha = clipFadeGainAt(clip, fadeT);
        let transDx = 0;
        let transDy = 0;
        let transScale = 1;
        if (plan.reveal) {
          const p = transitionEdgeProgress(plan.reveal, playhead);
          const smoothP = p * p * (3 - 2 * p);
          if (plan.reveal.kind === 'slideLeft') {
            transDx = (1 - smoothP) * W;
          } else if (plan.reveal.kind === 'slideUp') {
            transDy = (1 - smoothP) * H;
          } else if (plan.reveal.kind === 'zoomIn') {
            transScale = 0.78 + 0.22 * smoothP;
            alpha *= smoothP;
          } else if (plan.reveal.kind !== 'wipe') {
            alpha *= p;
          }
        }
        if (plan.conceal) {
          alpha *= 1 - transitionEdgeProgress(plan.conceal, playhead);
        }
        const trClip = transformAt(clip.transform, playhead - clip.start);
        alpha *= trClip.opacity;
        alpha = Math.min(1, Math.max(0, alpha));
        if (alpha <= 0.001) continue;

        if (plan.reveal && plan.reveal.kind === 'wipe' && playhead < plan.reveal.end) {
          const p = transitionEdgeProgress(plan.reveal, playhead);
          const wipeFrac = p * p * (3 - 2 * p);
          glRenderer.setWipeWidth(W * wipeFrac, H);
        } else {
          glRenderer.setWipeWidth(null, H);
        }

        if (clip.kind === 'solid') {
          glRenderer.drawSolid(transDx, transDy, W, H, clip.color ?? { r: 0, g: 0, b: 0, a: 1 }, alpha);
        } else if (clip.kind === 'text') {
          if (clip.text) glRenderer.drawCachedText(clip.text, W, H, alpha, playhead - clip.start);
        } else {
          const resolved = this.resolveVisualDrawable(project, clip, playhead, playing);
          if (resolved) {
            const { drawable, mw, mh, rotation, flip, texKey, slotKey } = resolved;
            const tr = trClip;
            const crop = normalizeCrop(clip.transform);
            const effMw = mw * Math.max(0.1, 1 - crop.left - crop.right);
            const effMh = mh * Math.max(0.1, 1 - crop.top - crop.bottom);
            const fitScale = Math.min(W / Math.max(1, effMw), H / Math.max(1, effMh));
            const dw = effMw * fitScale * tr.scale * tr.scaleX * transScale;
            const dh = effMh * fitScale * tr.scale * tr.scaleY * transScale;
            const dx = (W - dw) / 2 + tr.x * W + transDx;
            const dy = (H - dh) / 2 + tr.y * H + transDy;
            const lut = this.luts.getPackedLut(clip.grade);
            const angleRad = (tr.rotation * Math.PI) / 180;
            const skewXRad = (tr.skewX * Math.PI) / 180;
            const skewYRad = (tr.skewY * Math.PI) / 180;
            const parsedKey = clip.chromaKey ? hexToRgba(clip.chromaKey.color) : undefined;
            const maskTypeNum: 1 | 2 | 3 | undefined = clip.mask
              ? clip.mask.shape === 'circle'
                ? 1
                : clip.mask.shape === 'rect'
                ? 2
                : 3
              : undefined;
            const extras: DrawVisualExtras | undefined =
              crop.left > 0 ||
              crop.right > 0 ||
              crop.top > 0 ||
              crop.bottom > 0 ||
              (clip.transform?.cornerRadius ?? 0) > 0 ||
              Math.abs(skewXRad) > 1e-4 ||
              Math.abs(skewYRad) > 1e-4 ||
              parsedKey ||
              clip.lumaKey ||
              clip.mask
                ? {
                    cropLeft: crop.left,
                    cropRight: crop.right,
                    cropTop: crop.top,
                    cropBottom: crop.bottom,
                    cornerRadius: clip.transform?.cornerRadius ?? 0,
                    skewXRad,
                    skewYRad,
                    chromaKey: parsedKey
                      ? {
                          r: parsedKey.r,
                          g: parsedKey.g,
                          b: parsedKey.b,
                          similarity: Math.min(0.6, Math.max(0.02, clip.chromaKey!.similarity)),
                          blend: Math.min(0.3, Math.max(0, clip.chromaKey!.blend ?? 0.08)),
                        }
                      : undefined,
                    lumaKey: clip.lumaKey
                      ? {
                          threshold: Math.min(1, Math.max(0, clip.lumaKey.threshold)),
                          tolerance: Math.min(0.5, Math.max(0.005, clip.lumaKey.tolerance)),
                          softness: Math.min(0.5, Math.max(0, clip.lumaKey.softness ?? 0.04)),
                        }
                      : undefined,
                    mask:
                      clip.mask && maskTypeNum
                        ? {
                            type: maskTypeNum,
                            x: clip.mask.x,
                            y: clip.mask.y,
                            width: Math.max(0.05, clip.mask.width),
                            height: Math.max(0.05, clip.mask.height),
                            feather: Math.min(0.5, Math.max(0, clip.mask.feather)),
                            rotationRad: ((clip.mask.rotation ?? 0) * Math.PI) / 180,
                            invert: Boolean(clip.mask.invert),
                          }
                        : undefined,
                  }
                : undefined;
            glRenderer.drawSource(drawable, dx, dy, dw, dh, lut, alpha, rotation, flip, texKey, angleRad, extras, slotKey);
          }
        }
      }
    }
    glRenderer.setWipeWidth(null, H);

    if (project.captions && !project.captions.hidden) {
      const blocks = this.getCaptionBlocks(project, transcripts);
      const active = blocks.find((b) => playhead >= b.start && playhead <= b.end);
      if (active) {
        glRenderer.drawCachedCaption(project.captions, active, playhead, W, H);
      }
    }
  }
}
