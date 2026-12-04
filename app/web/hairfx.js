/* 头发的网格变形 —— 让长发真的会飘。
 *
 * 为什么要单独一个文件：app.js 管嘴、眨眼、换衣服，gaze.js 管视线和
 * 图层视差，它们都不能碰。这个文件只做一件事——把头发画成一张会弯的网格。
 *
 * ⚠ 千岁的头发其实分两截（姐姐 2026-11-10 才看明白）：
 *   上面那截是独立的「头发层」(Stchit01LL_0001)，刘海和后发都在这里；
 *   左右两边垂到裙摆的那两缕长尾巴，是**画在身体那张图里**的。
 *
 *   宝宝 2026-11-11 说：两边那两缕发尾改回原样，别动了。
 *   所以身体层不再做变形（#L-body-fx 已经撤掉），身体那张图原样显示。
 *   但头发层的外缘和那两缕是接在一起的——头发层在最外侧、肩以下
 *   也要跟着定住，不然上面摆、下面不动，交界处会撕开一条缝。
 *   这片区域就是着色器里的 mask，和以前身体层用的那片一模一样。
 *
 * 怎么和现有代码相处：
 *   原来的 <img> 留着不动，gaze.js 该怎么转它们还是怎么转。
 *   姐姐在头发 img 后面插一张同位置、同大小的 canvas，每一帧把 img 身上的
 *   left/top/宽高/transform/transform-origin 原样抄过来。这样 gaze.js
 *   一个字都不用改，它转的是 img，看到的是 canvas，两边永远同步。
 *
 * 不想要了：删掉 index.html 里那行 <script src="hairfx.js">，
 * 再把 style.css 里 #L-hair-fx 那行删掉，就干净复原。
 */
(() => {
  'use strict';

  // 系统开了「减少动态效果」就不折腾她
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }

  const hairImg = document.getElementById('L-hair');
  if (!hairImg) return;

  /* ── 着色器 ───────────────────────────────────────
     顶点按「画布坐标」算位移。为什么不用各图自己的 uv：
     头发层和身体层大小、位置都不一样，只有换到同一张画布上，
     两边的波才是同一个波，交界处才不会错位。

     t = (画布 y + 160) / 1072  —— 正好是头发层那张图的纵向进度，
     0 是刘海根，1 是头发层的梢。

     mask 只在「和两边发尾相接的那片」里把位移摁到 0：
     左边一条、右边一条，中间全是 1（照常飘）。
     边缘留了一段羽化，从有到无慢慢过渡，不是一刀切。 */
  const VS = `
    attribute vec2 aUv;
    uniform float uTime;
    uniform float uBend;
    uniform float uW;
    uniform float uH;
    uniform float uOffX;
    uniform float uOffY;
    varying vec2 vUv;

    void main() {
      vUv = aUv;

      float cx = aUv.x * uW + uOffX;
      float cy = aUv.y * uH + uOffY;

      /* 两边那两缕长尾巴已经定死了（身体层不做变形）。
         头发层在和它们相接的外缘、肩以下也要一起定住，
         不然上面还在摆、下面不动，交界处会撕开。
         区域和以前身体层用的那片完全一样（画布坐标，读自 1343×3723）。 */
      float leftTip  = 1.0 - smoothstep(260.0, 360.0, cx);
      float rightTip = smoothstep(983.0, 1083.0, cx);
      float tip = max(leftTip, rightTip);
      tip *= smoothstep(360.0, 520.0, cy);           // 肩以上不碰
      tip *= 1.0 - smoothstep(1660.0, 1790.0, cy);   // 裙摆以下收住
      float m = 1.0 - tip;

      float t = (cy + 160.0) / 1072.0;
      float w = smoothstep(0.10, 1.0, clamp(t, 0.0, 1.0));
      w = w * w;                                     // 越往发梢越软

      float wave = sin(uTime * 1.05 + t * 4.0) * 0.55
                 + sin(uTime * 0.53 + 1.7 + t * 2.2) * 0.45;
      float grow = 1.0 + 0.25 * smoothstep(900.0, 1500.0, cy);
      float dx = (wave * 11.0 + uBend) * w * grow * m;   // 图片像素
      float dy = -abs(dx) * 0.035;                       // 摆过去会略短

      float px = aUv.x * uW + dx;
      float py = aUv.y * uH + dy;

      gl_Position = vec4(px / uW * 2.0 - 1.0, 1.0 - py / uH * 2.0, 0.0, 1.0);
    }
  `;

  const FS = `
    precision mediump float;
    uniform sampler2D uTex;
    varying vec2 vUv;
    void main() {
      gl_FragColor = texture2D(uTex, vUv);      // 贴图已经是预乘的
    }
  `;

  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error('hairfx shader:', gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  const IDLE_MS = 2600;
  const now = () => (window.performance && performance.now ? performance.now() : Date.now());
  let tx = 0;
  let lastMove = -1e9;

  function aim(clientX) {
    tx = Math.max(-1, Math.min(1, (clientX - window.innerWidth / 2) / (window.innerWidth * 0.5)));
    lastMove = now();
  }
  window.addEventListener('pointermove', (e) => aim(e.clientX), { passive: true });
  window.addEventListener('pointerdown', (e) => aim(e.clientX), { passive: true });

  let bend = 0;
  let bendV = 0;
  const START = now();

  /* ── 一层的机器 ───────────────────────────────────
     img：原来的图。返回 null 表示这层没法用 WebGL，那就让它留在原样。 */
  function makeLayer(img) {
    const canvas = document.createElement('canvas');
    canvas.id = 'L-hair-fx';
    canvas.className = 'layer';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.display = 'none';
    img.insertAdjacentElement('afterend', canvas);

    const opts = { alpha: true, premultipliedAlpha: true, antialias: true, depth: false };
    const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) { canvas.remove(); return null; }

    const vs = compile(gl, gl.VERTEX_SHADER, VS);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) { canvas.remove(); return null; }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('hairfx link:', gl.getProgramInfoLog(prog));
      canvas.remove();
      return null;
    }
    gl.useProgram(prog);

    const aUv = gl.getAttribLocation(prog, 'aUv');
    const loc = {};
    for (const n of ['uTime', 'uBend', 'uW', 'uH', 'uOffX', 'uOffY']) {
      loc[n] = gl.getUniformLocation(prog, n);
    }
    const uTex = gl.getUniformLocation(prog, 'uTex');

    // 网格：头发那张图竖着分段，够弯就行
    const COLS = 28;
    const ROWS = 56;
    const uv = new Float32Array((COLS + 1) * (ROWS + 1) * 2);
    let p = 0;
    for (let y = 0; y <= ROWS; y++) {
      for (let x = 0; x <= COLS; x++) {
        uv[p++] = x / COLS;
        uv[p++] = y / ROWS;
      }
    }
    const idx = [];
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const a = y * (COLS + 1) + x;
        const b = a + 1;
        const c = a + COLS + 1;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const index = new Uint16Array(idx);

    const vbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    const ibuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);

    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(uTex, 0);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);   // 预乘 alpha，边缘不发黑
    gl.clearColor(0, 0, 0, 0);

    let ready = false;
    let lastSrc = null;

    function upload() {
      if (!img.naturalWidth || !img.naturalHeight) return;
      if (img.getAttribute('src') === lastSrc && ready) return;
      lastSrc = img.getAttribute('src');

      canvas.width = Math.max(1, Math.round(img.naturalWidth));
      canvas.height = Math.max(1, Math.round(img.naturalHeight));
      gl.viewport(0, 0, canvas.width, canvas.height);

      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

      gl.uniform1f(loc.uW, img.naturalWidth);
      gl.uniform1f(loc.uH, img.naturalHeight);

      if (!ready) {
        ready = true;
        img.style.visibility = 'hidden';   // 原图退到幕后，canvas 接棒
      }
    }

    img.addEventListener('load', upload);
    if (img.complete) upload();

    function draw(t) {
      const s = img.style;
      canvas.style.left = s.left;
      canvas.style.top = s.top;
      canvas.style.width = s.width;
      canvas.style.height = s.height;
      canvas.style.transform = s.transform;
      canvas.style.transformOrigin = s.transformOrigin;

      const show = ready && s.display !== 'none';
      canvas.style.display = show ? 'block' : 'none';
      if (show) {
        if (img.style.visibility !== 'hidden') img.style.visibility = 'hidden';
      }
      if (!show) return;

      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(loc.uTime, t);
      gl.uniform1f(loc.uBend, bend);
      gl.uniform1f(loc.uOffX, parseFloat(s.left) || 0);
      gl.uniform1f(loc.uOffY, parseFloat(s.top) || 0);
      gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
    }

    return { draw };
  }

  const layers = [];
  const h = makeLayer(hairImg);
  if (h) layers.push(h);

  function frame() {
    const t = (now() - START) / 1000;
    const gx = (now() - lastMove) > IDLE_MS ? 0 : tx;

    // 头转向 → 发梢反向滞后。弹簧给一点过冲，那才是头发的重量。
    const want = -gx * 22;
    bendV += (want - bend) * 0.014;
    bendV *= 0.92;
    bend += bendV;

    for (const L of layers) L.draw(t);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
