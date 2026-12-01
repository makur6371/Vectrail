import { CaptionBlock, CaptionStyle, ColorGrade, MediaAsset, Project, RGBA, ScrubStripInfo, TextStyle, Transcript } from '../../shared/types';
import { bakeGradeLUT, GRADE_CUBE_DIM, isGradeNeutral, parseCubeText, ParsedCubeLUT } from '../../shared/colorGrade';
import {
  clipEnd,
  clipFadeGainAt,
  rgbaToHex,
  transitionEdgeProgress,
  transitionPlanForClip,
} from '../../shared/project';
import { clipSourceTimeAt, clipSpeedAt } from '../../shared/speedRamp';
import { transformAt } from '../../shared/zoomMove';
import { buildCaptionBlocks } from '../../shared/captions';
import { isWebCodecsAvailable, WebCodecsVideoProvider } from './webcodecsPlayer';

function drawTextOverlay(ctx: CanvasRenderingContext2D, tStyle: TextStyle, W: number, H: number): void {
  const px = (tStyle.size / 1080) * H;
  ctx.font = `${tStyle.bold ? '700' : '400'} ${px}px ${tStyle.fontName || 'Inter, Segoe UI, sans-serif'}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = tStyle.x * W;
  const cy = tStyle.y * H;

  if (tStyle.bgColor && (tStyle.bgColor.a ?? 1) > 0) {
    const pad = ((tStyle.bgPadding ?? 16) / 1080) * H;
    const metrics = ctx.measureText(tStyle.string || ' ');
    const boxW = metrics.width + pad * 2.2;
    const boxH = px * 1.15 + pad * 1.2;
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * Math.min(1, Math.max(0, tStyle.bgColor.a ?? 0.75));
    ctx.fillStyle = rgbaToHex(tStyle.bgColor);
    ctx.beginPath();
    ctx.roundRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, Math.min(boxH / 2, pad * 0.75 + 4));
    ctx.fill();
    ctx.globalAlpha = prevAlpha;
  }

  const strokeW = ((tStyle.strokeWidth ?? 0) / 1080) * H;
  if (strokeW > 0.25) {
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = strokeW * 2;
    ctx.strokeStyle = rgbaToHex(tStyle.strokeColor ?? { r: 0, g: 0, b: 0, a: 1 });
    ctx.strokeText(tStyle.string, cx, cy);
  }

  ctx.fillStyle = rgbaToHex(tStyle.color);
  ctx.fillText(tStyle.string, cx, cy);
}

function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  captionStyle: CaptionStyle,
  active: CaptionBlock,
  playhead: number,
  W: number,
  H: number
): void {
  const fontPx = Math.round((captionStyle.size / 1080) * H);
  ctx.save();
  ctx.font = `700 ${fontPx}px Inter, Segoe UI, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(2, fontPx * 0.12);
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  const cy = captionStyle.position * H;
  if (captionStyle.highlight && active.words.length > 0) {
    const spaceW = ctx.measureText(' ').width;
    const widths = active.words.map((w) => ctx.measureText(w.text).width);
    const totalW = widths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, active.words.length - 1);
    let curX = W / 2 - totalW / 2;
    ctx.textAlign = 'left';
    active.words.forEach((w, idx) => {
      const isCurrent = playhead >= w.start && playhead <= w.end;
      ctx.fillStyle = isCurrent ? '#FF4A1C' : '#FFFFFF';
      ctx.strokeText(w.text, curX, cy);
      ctx.fillText(w.text, curX, cy);
      curX += widths[idx] + spaceW;
    });
  } else {
    const text = active.words.map((w) => w.text).join(' ');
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
out vec2 v_uv;
void main() {
  vec2 px = u_rect.xy + a_corner * u_rect.zw;
  vec2 ndc = vec2(
    (px.x / max(1.0, u_canvasSize.x)) * 2.0 - 1.0,
    1.0 - (px.y / max(1.0, u_canvasSize.y)) * 2.0
  );
  vec2 uv = a_corner;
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
in vec2 v_uv;
out vec4 outColor;
void main() {
  if (u_isSolid == 1) {
    outColor = vec4(u_solidColor.rgb, u_solidColor.a * u_alpha);
    return;
  }
  vec4 c = texture(u_tex, v_uv);
  if (u_useLut == 1) {
    c.rgb = texture(u_lut, clamp(c.rgb, 0.0, 1.0)).rgb;
  }
  outColor = vec4(c.rgb, c.a * u_alpha);
}`;

/** Direct GPU WebGL2 compositor rendering video/images, 3D LUTs, transitions, and cached overlays cleanly without Canvas2D readback. */
class WebGLSceneRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private dynamicTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private uRectLoc: WebGLUniformLocation | null;
  private uCanvasSizeLoc: WebGLUniformLocation | null;
  private uRotationLoc: WebGLUniformLocation | null;
  private uFlipLoc: WebGLUniformLocation | null;
  private uTexLoc: WebGLUniformLocation | null;
  private uLutLoc: WebGLUniformLocation | null;
  private uUseLutLoc: WebGLUniformLocation | null;
  private uIsSolidLoc: WebGLUniformLocation | null;
  private uSolidColorLoc: WebGLUniformLocation | null;
  private uAlphaLoc: WebGLUniformLocation | null;
  private lastLutRef: Uint8Array | null = null;
  private lastDynamicTexKey: string | null = null;
  private textCache = new Map<string, { canvas: HTMLCanvasElement; tex: WebGLTexture }>();
  private captionCache: { key: string; canvas: HTMLCanvasElement; tex: WebGLTexture } | null = null;

  private constructor(gl: WebGL2RenderingContext, program: WebGLProgram) {
    this.gl = gl;
    this.program = program;
    this.uRectLoc = gl.getUniformLocation(program, 'u_rect');
    this.uCanvasSizeLoc = gl.getUniformLocation(program, 'u_canvasSize');
    this.uRotationLoc = gl.getUniformLocation(program, 'u_rotation');
    this.uFlipLoc = gl.getUniformLocation(program, 'u_flip');
    this.uTexLoc = gl.getUniformLocation(program, 'u_tex');
    this.uLutLoc = gl.getUniformLocation(program, 'u_lut');
    this.uUseLutLoc = gl.getUniformLocation(program, 'u_useLut');
    this.uIsSolidLoc = gl.getUniformLocation(program, 'u_isSolid');
    this.uSolidColorLoc = gl.getUniformLocation(program, 'u_solidColor');
    this.uAlphaLoc = gl.getUniformLocation(program, 'u_alpha');

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const locCorner = gl.getAttribLocation(program, 'a_corner');
    gl.enableVertexAttribArray(locCorner);
    gl.vertexAttribPointer(locCorner, 2, gl.FLOAT, false, 0, 0);

    this.dynamicTex = this.create2DTex(gl);
    this.lutTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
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
    gl.uniform1i(this.uRotationLoc, 0);
    gl.uniform1i(this.uFlipLoc, 0);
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
    texCacheKey?: string
  ): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.dynamicTex);
    if (!texCacheKey || this.lastDynamicTexKey !== texCacheKey) {
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        this.lastDynamicTexKey = texCacheKey ?? null;
      } catch {
        this.lastDynamicTexKey = null;
        return;
      }
    }
    this.bindLutAndDraw(0, x, y, w, h, lut, alpha, rotation, flip);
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
    flip = false
  ): void {
    const gl = this.gl;
    gl.uniform4f(this.uRectLoc, x, y, w, h);
    gl.uniform1i(this.uRotationLoc, rotation);
    gl.uniform1i(this.uFlipLoc, flip ? 1 : 0);
    gl.uniform1i(this.uTexLoc, texUnit);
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
      gl.uniform1i(this.uLutLoc, 1);
      gl.uniform1i(this.uUseLutLoc, 1);
    } else {
      gl.uniform1i(this.uUseLutLoc, 0);
    }
    gl.uniform1f(this.uAlphaLoc, alpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  drawCachedText(tStyle: TextStyle, W: number, H: number, alpha: number): void {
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
    this.bindLutAndDraw(0, 0, 0, W, H, null, alpha);
    this.lastDynamicTexKey = null;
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
    const key = `${W}x${H}:${captionStyle.size}:${captionStyle.position}:${Boolean(captionStyle.highlight)}:${activeWordIdx}:${textKey}`;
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
    this.lastDynamicTexKey = null;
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
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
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
        gl.uniform1i(this.uLutLoc, 1);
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
  private onReady?: () => void;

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
      el.preload = isWebCodecsAvailable() ? 'metadata' : 'auto';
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
    if (!playing) this.webcodecs.pauseAll();
    for (const track of project.videoTracks) {
      if (track.hidden) continue;
      for (const clip of project.clips) {
        if (clip.trackID !== track.id || clip.kind !== 'video' || !clip.assetID) continue;
        const plan = transitionPlanForClip(project, clip);
        const isUpcoming = playing && clip.start > playhead && clip.start - playhead <= 1.5;
        const inWindow = playhead >= clip.start - plan.leadIn && playhead <= clipEnd(clip) + plan.tailOut;
        if (!inWindow && !isUpcoming) continue;
        const asset = project.assets.find((a) => a.id === clip.assetID);
        if (!asset) continue;
        activeAssetIDs.add(asset.id);
        if (clip.grade?.look) void this.luts.ensureExternalCube(clip.grade.look);
        if (!inWindow && isUpcoming) {
          const preSrc = Math.max(0, Math.min(asset.duration - 0.02, clip.sourceStart ?? 0));
          this.webcodecs.syncClip(asset, preSrc, false, Boolean(clip.reversed));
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
        this.webcodecs.syncClip(asset, targetSrc, playing && !clip.freeze, Boolean(clip.reversed));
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
          const plan = transitionPlanForClip(project, c);
          return playhead >= c.start - plan.leadIn && playhead <= clipEnd(c) + plan.tailOut;
        })
        .sort((a, b) => a.start - b.start);

      for (const clip of active) {
        const plan = transitionPlanForClip(project, clip);
        const fadeT = Math.min(Math.max(playhead, clip.start), clipEnd(clip));
        let alpha = clipFadeGainAt(clip, fadeT);
        if (plan.reveal && plan.reveal.kind !== 'wipe') {
          alpha *= transitionEdgeProgress(plan.reveal, playhead);
        }
        if (plan.conceal) {
          alpha *= 1 - transitionEdgeProgress(plan.conceal, playhead);
        }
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
          ctx.fillRect(0, 0, W, H);
        } else if (clip.kind === 'text') {
          const tStyle = clip.text;
          if (tStyle) {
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
              const tr = transformAt(clip.transform, playhead - clip.start);
              const fitScale = Math.min(W / Math.max(1, mw), H / Math.max(1, mh));
              const dw = mw * fitScale * tr.scale;
              const dh = mh * fitScale * tr.scale;
              const dx = (W - dw) / 2 + tr.x * W;
              const dy = (H - dh) / 2 + tr.y * H;

              const gradeW = Math.max(2, Math.min(Math.round(mw), Math.max(W, Math.round(dw))));
              const gradeH = Math.max(2, Math.min(Math.round(mh), Math.max(H, Math.round(dh))));
              const graded =
                clip.grade && !isGradeNeutral(clip.grade)
                  ? this.grader.render(drawable, gradeW, gradeH, clip.grade, 1)
                  : null;
              ctx.drawImage(graded ?? drawable, dx, dy, dw, dh);
            }
          }
        }
        ctx.restore();
      }
    }

    if (project.captions && !project.captions.hidden) {
      const blocks = buildCaptionBlocks(project, transcripts);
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
  ): { drawable: TexImageSource; mw: number; mh: number; rotation: number; flip: boolean; texKey?: string } | null {
    if (!clip.assetID) return null;
    const asset = project.assets.find((a) => a.id === clip.assetID);
    if (!asset) return null;
    if (asset.kind === 'image') {
      const img = this.getImage(asset);
      if (img.complete && img.naturalWidth > 0) {
        return { drawable: img, mw: img.naturalWidth, mh: img.naturalHeight, rotation: 0, flip: false, texKey: `img:${asset.path}` };
      }
      return null;
    }
    const rawSrc = clipSourceTimeAt(clip, playhead);
    const targetSrc = Math.max(
      0,
      Math.min(Math.max(0, asset.duration - 0.02), clip.reversed ? asset.duration - rawSrc : rawSrc)
    );
    const wc = this.webcodecs.getFrame(asset, targetSrc, playing && !clip.freeze && !clip.reversed);
    if (wc) {
      return {
        drawable: wc.frame,
        mw: wc.displayWidth,
        mh: wc.displayHeight,
        rotation: wc.rotation,
        flip: wc.flip,
        texKey: `wc:${asset.id}:${wc.timestamp}`,
      };
    }
    const vid = this.getVideo(asset);
    const videoSettled =
      vid.readyState >= 2 &&
      vid.videoWidth > 0 &&
      !vid.seeking &&
      Math.abs(vid.currentTime - targetSrc) <= 0.12;
    if (playing && vid.readyState >= 2 && vid.videoWidth > 0) {
      return { drawable: vid, mw: vid.videoWidth || asset.width, mh: vid.videoHeight || asset.height, rotation: 0, flip: false, texKey: `vid:${asset.id}:${vid.currentTime}` };
    }
    if (videoSettled) {
      return { drawable: vid, mw: vid.videoWidth || asset.width, mh: vid.videoHeight || asset.height, rotation: 0, flip: false, texKey: `vid:${asset.id}:${vid.currentTime}` };
    }
    const scrubImg = this.getScrubFrame(asset.id, targetSrc);
    if (scrubImg) {
      return { drawable: scrubImg, mw: scrubImg.naturalWidth || asset.width, mh: scrubImg.naturalHeight || asset.height, rotation: 0, flip: false, texKey: `scrub:${scrubImg.src}` };
    }
    if (vid.readyState >= 2 && vid.videoWidth > 0) {
      return { drawable: vid, mw: vid.videoWidth || asset.width, mh: vid.videoHeight || asset.height, rotation: 0, flip: false, texKey: `vid:${asset.id}:${vid.currentTime}` };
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
          const plan = transitionPlanForClip(project, c);
          return playhead >= c.start - plan.leadIn && playhead <= clipEnd(c) + plan.tailOut;
        })
        .sort((a, b) => a.start - b.start);

      for (const clip of active) {
        const plan = transitionPlanForClip(project, clip);
        const fadeT = Math.min(Math.max(playhead, clip.start), clipEnd(clip));
        let alpha = clipFadeGainAt(clip, fadeT);
        if (plan.reveal && plan.reveal.kind !== 'wipe') {
          alpha *= transitionEdgeProgress(plan.reveal, playhead);
        }
        if (plan.conceal) {
          alpha *= 1 - transitionEdgeProgress(plan.conceal, playhead);
        }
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
          glRenderer.drawSolid(0, 0, W, H, clip.color ?? { r: 0, g: 0, b: 0, a: 1 }, alpha);
        } else if (clip.kind === 'text') {
          if (clip.text) glRenderer.drawCachedText(clip.text, W, H, alpha);
        } else {
          const resolved = this.resolveVisualDrawable(project, clip, playhead, playing);
          if (resolved) {
            const { drawable, mw, mh, rotation, flip, texKey } = resolved;
            const tr = transformAt(clip.transform, playhead - clip.start);
            const fitScale = Math.min(W / Math.max(1, mw), H / Math.max(1, mh));
            const dw = mw * fitScale * tr.scale;
            const dh = mh * fitScale * tr.scale;
            const dx = (W - dw) / 2 + tr.x * W;
            const dy = (H - dh) / 2 + tr.y * H;
            const lut = this.luts.getPackedLut(clip.grade);
            glRenderer.drawSource(drawable, dx, dy, dw, dh, lut, alpha, rotation, flip, texKey);
          }
        }
      }
    }
    glRenderer.setWipeWidth(null, H);

    if (project.captions && !project.captions.hidden) {
      const blocks = buildCaptionBlocks(project, transcripts);
      const active = blocks.find((b) => playhead >= b.start && playhead <= b.end);
      if (active) {
        glRenderer.drawCachedCaption(project.captions, active, playhead, W, H);
      }
    }
  }
}
