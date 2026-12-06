// 共通の人体モデルの描画（three.js）。1体でも2体並べても、同じ光・床・回し方で見せる。
import * as THREE from "../../vendor/three.module.js";

const STYLES = {
  // 試着用: 肌に近い色。顔の写真や服を重ねる土台
  skin: {body: 0xd8b8a0, roughness: .62, sheen: .35, background: null, floor: .2},
  // 体型の比較用: 色付きの半透明でなく、落ち着いた石膏の色
  clay: {body: 0xc9cfc6, roughness: .7, sheen: .2, background: null, floor: .22},
};

export function mount(canvas, model, options = {}) {
  const style = STYLES[options.style] || STYLES.skin;
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true, alpha: true, preserveDrawingBuffer: true});
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(18, 1, .1, 50);

  // 写真スタジオの光: 上からの柔らかい光・左前の主光・右の補助光・背中の縁取り
  scene.add(new THREE.HemisphereLight(0xfffaf2, 0x8d8273, 1.15));
  const key = new THREE.DirectionalLight(0xfff3e6, 1.9);
  key.position.set(-1.6, 3.2, 2.6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 6;
  key.shadow.bias = -.0004;
  Object.assign(key.shadow.camera, {left: -1.4, right: 1.4, top: 2.2, bottom: -.2, near: .5, far: 8});
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xe8f0ff, .55);
  fill.position.set(2.2, 1.4, 1.5);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, .9);
  rim.position.set(.4, 2.4, -2.8);
  scene.add(rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2.2, 64), new THREE.ShadowMaterial({opacity: style.floor}));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const turntable = new THREE.Group();
  scene.add(turntable);
  const skin = new THREE.MeshPhysicalMaterial({color: style.body, roughness: style.roughness, sheen: style.sheen, sheenRoughness: .8, sheenColor: 0xffe6d6});
  const eye = new THREE.MeshStandardMaterial({color: 0x2a2421, roughness: .25});
  const underwear = new THREE.MeshPhysicalMaterial({color: 0x4a4b4f, roughness: .85, sheen: .6, sheenRoughness: .6, sheenColor: 0x9a9ca3, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2});
  const index = new THREE.BufferAttribute(model.groups.body, 1);
  const eyes = new Uint16Array([...model.groups["helper-l-eye"], ...model.groups["helper-r-eye"]]);
  let figures = [], angle = options.angle ?? 0, pitch = options.pitch ?? 4, frame = 0, spinning = false, last = 0;

  function figure(body) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(body.positions, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    // 服で隠れる体の面は描かない（体の形が服を突き抜けないように）
    const shown = f => !body.garments?.hidden?.has(f);
    const pick = all => { const keep = []; for (let f = 0; f < all.length / 3; f++) if (shown(f)) keep.push(all[3*f], all[3*f+1], all[3*f+2]); return keep; };
    if (body.garments?.hidden?.size) geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(pick(model.groups.body)), 1));
    const group = new THREE.Group();
    let surface = body.color ? tinted(body.color) : body.skinColor ? skinned(body.skinColor) : skin;
    // 化粧（looks.js の makeup）: 唇・頬に、肌の色にかける倍率を頂点の色で付ける
    let col = null;
    if (!body.color && body.makeup) {
      const n = model.count;
      col = new Float32Array(n * 3).fill(1);
      const paint = (names, rgb, power) => {
        const w = model.region(names);
        for (let v = 0; v < n; v++) if (w[v] > .02) {
          const k = Math.min(1, Math.pow(w[v], power) * 1.3);
          for (let c = 0; c < 3; c++) col[3*v+c] *= 1 + (rgb[c] - 1) * k;
        }
      };
      if (body.makeup.blush) paint(["look-cheek-incr"], body.makeup.blush, 1.5);
      if (body.makeup.lips) paint(["look-upper-lip-incr", "look-lower-lip-incr"], body.makeup.lips, .8);
    }
    // 肌の画像（clothes.js の skins）: 貼り方ごとに分けた頂点で描く。法線は分ける前の頂点で求め、継ぎ目に段を出さない
    let drawn = geometry;
    if (!body.color && body.skinTexture && model.skinUV) {
      const S = model.skinUV, m = S.source.length, P = body.positions, N = geometry.getAttribute("normal").array;
      const pos = new Float32Array(m * 3), nrm = new Float32Array(m * 3), c = col && new Float32Array(m * 3);
      for (let i = 0; i < m; i++) for (let k = 0; k < 3; k++) {
        const v = S.source[i];
        pos[3*i+k] = P[3*v+k]; nrm[3*i+k] = N[3*v+k];
        if (c) c[3*i+k] = col[3*v+k];
      }
      drawn = new THREE.BufferGeometry();
      drawn.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      drawn.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
      drawn.setAttribute("uv", new THREE.BufferAttribute(S.uv, 2));
      drawn.setIndex(new THREE.BufferAttribute(body.garments?.hidden?.size ? new Uint16Array(pick(S.index)) : S.index, 1));
      if (c) drawn.setAttribute("color", new THREE.BufferAttribute(c, 3));
      surface = skinTextured(body.skinTexture, body.skinColor, !!c);
    } else if (col) {
      geometry.setAttribute("color", new THREE.BufferAttribute(col, 3));
      surface = surface.clone();
      surface.vertexColors = true;
    }
    const mesh = new THREE.Mesh(drawn, surface);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    const eyeGeometry = new THREE.BufferGeometry();
    eyeGeometry.setAttribute("position", geometry.getAttribute("position"));
    eyeGeometry.setIndex(new THREE.BufferAttribute(eyes, 1));
    eyeGeometry.computeVertexNormals();
    // 目の形（garments の eyes）があれば、体の目の下地（黒い玉）は描かない
    if (!body.garments?.some?.(g => g.part === "eyes")) group.add(new THREE.Mesh(eyeGeometry, body.color ? surface : eye));
    // 肌着: 体に沿う下地（首から足首まで）。服を着せないときも裸にしない
    if (options.underwear !== false && !body.garments?.length) {
      const tights = new THREE.BufferGeometry();
      tights.setAttribute("position", geometry.getAttribute("position"));
      tights.setIndex(new THREE.BufferAttribute(model.groups["helper-tights"], 1));
      tights.computeVertexNormals();
      const layer = new THREE.Mesh(tights, body.color ? surface.userData.layer : underwear);
      layer.castShadow = layer.receiveShadow = true;
      group.add(layer);
    }
    // 服（garments.js の dress()）。模様があれば貼り、無ければ服の色で塗る
    for (const g of body.garments || []) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
      geo.setIndex(new THREE.BufferAttribute(g.index, 1));
      if (g.normals) geo.setAttribute("normal", new THREE.BufferAttribute(g.normals, 3));
      else geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, clothMaterial(g));
      mesh.castShadow = !g.texture;   // 髪の板は影を落とさない（透ける部分まで影になるため）
      mesh.receiveShadow = true;
      mesh.renderOrder = g.layer || 0;
      group.add(mesh);
    }
    // 採寸位置の輪（巻き尺）: 表示日は続いた帯、比較日は点線の帯。肌着の外側に出す
    const tapes = [{loops: (options.part && body.bands?.[options.part]) || [], color: body.band, dashed: body.dashed}, ...(body.overlay || [])];
    for (const tape of tapes) for (const loop of tape.loops) {
      if (loop.length < 6) continue;
      const c = loop.reduce((a, p) => a.map((x, i) => x + p[i] / loop.length), [0, 0, 0]);
      // 重なった点があると曲線の向きが求まらず帯が消えるので、1mm より近い点は1つにまとめる
      const pts = [];
      for (const p of loop) {
        const dx = p[0]-c[0], dz = p[2]-c[2], r = Math.hypot(dx, dz) || 1;
        const v = new THREE.Vector3(c[0] + dx * (1 + .014 / r), p[1], c[2] + dz * (1 + .014 / r));
        if (!pts.length || v.distanceTo(pts.at(-1)) > .001) pts.push(v);
      }
      if (pts.length > 2 && pts[0].distanceTo(pts.at(-1)) <= .001) pts.pop();
      if (pts.length < 6) continue;
      const curve = new THREE.CatmullRomCurve3(pts, true);
      const material = new THREE.MeshBasicMaterial({color: tape.color || 0x9af6d2});
      if (tape.dashed) {
        const pieces = 28;
        for (let i = 0; i < pieces; i++) {
          const from = i / pieces, sub = new THREE.CatmullRomCurve3(Array.from({length: 4}, (_, k) => curve.getPointAt((from + k / 3 * .55 / pieces) % 1)));
          group.add(new THREE.Mesh(new THREE.TubeGeometry(sub, 3, .0038, 6, false), material));
        }
      } else group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 160, .0042, 8, true), material));
    }
    return group;
  }
  // 模様: {w, h, data(RGB)} を貼る。u は前を 0 とした角度、v は上から下
  const fabrics = new Map();
  function clothMaterial(g) {
    if (g.texture) return hairMaterial(g);
    const atlas = options.fabric?.(g.item, g.part, g.side);
    const key = atlas || (g.color || "#9a9488") + (g.part === "hair" ? "h" : g.part === "shoe" ? "s" : "");
    if (fabrics.has(key)) return fabrics.get(key);
    const rough = g.part === "shoe" ? .45 : g.part === "hair" ? .55 : .88;
    const m = new THREE.MeshStandardMaterial({roughness: rough, side: THREE.DoubleSide, color: atlas ? 0xffffff : new THREE.Color(g.color || "#9a9488")});
    if (atlas) {
      const rgba = new Uint8Array(atlas.w * atlas.h * 4);
      for (let i = 0, j = 0; i < atlas.w * atlas.h; i++, j += 3) { rgba[4*i] = atlas.data[j]; rgba[4*i+1] = atlas.data[j+1]; rgba[4*i+2] = atlas.data[j+2]; rgba[4*i+3] = 255; }
      const tex = new THREE.DataTexture(rgba, atlas.w, atlas.h, THREE.RGBAFormat);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.flipY = false;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      m.map = tex;
    }
    fabrics.set(key, m);
    return m;
  }
  // 髪の板: 濃淡と透け方の画像に髪の色をかける。透けるところは描かない（板の重なり順に左右されない）
  const hairs = new Map();
  function hairMaterial(g) {
    const key = g.textureKey + g.color;
    if (hairs.has(key)) return hairs.get(key);
    const t = g.texture, tex = new THREE.DataTexture(t.rgba, t.w, t.h, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.flipY = false;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    const m = g.keepColor   // 目: 画像の色のまま、つやを出す
      ? new THREE.MeshStandardMaterial({map: tex, roughness: .18, alphaTest: .3})
      : new THREE.MeshStandardMaterial({map: tex, color: new THREE.Color(g.color), roughness: .5, side: THREE.DoubleSide, alphaToCoverage: true,
        // 眉とまつ毛は細かく淡いので、切り捨てずに半透明で重ね、肌のすぐ上でも肌より手前に出す
        ...(g.part === "brow" || g.part === "lash"
          ? {transparent: true, depthWrite: false, alphaTest: .02, alphaToCoverage: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}
          : {alphaTest: .45})});
    hairs.set(key, m);
    return m;
  }
  // 肌の画像: 画像の明るさは平均 215 にそろえてあるので（clothes.js）、色に「肌の色 ÷ 215」をかける。
  // 写真の肌の色が無いときは、画像のもとの平均の色
  const skinMats = new Map(), skinTex = new WeakMap();
  function skinTextured(t, rgb, vertexColors) {
    const tone = rgb || t.mean, key = t.key + tone.join(",") + vertexColors;
    if (skinMats.has(key)) return skinMats.get(key);
    if (!skinTex.has(t)) {
      const tex = new THREE.DataTexture(t.rgba, t.w, t.h, THREE.RGBAFormat);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      skinTex.set(t, tex);
    }
    const m = skin.clone();
    m.map = skinTex.get(t);
    m.color = new THREE.Color().setRGB(tone[0] / 215, tone[1] / 215, tone[2] / 215, THREE.SRGBColorSpace);
    m.vertexColors = vertexColors;
    skinMats.set(key, m);
    return m;
  }
  const skins = new Map();
  function skinned(rgb) {
    const key = rgb.join(",");
    if (!skins.has(key)) {
      const m = skin.clone();
      m.color = new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
      skins.set(key, m);
    }
    return skins.get(key);
  }
  const tints = new Map();
  function tinted(color) {
    if (!tints.has(color)) {
      const m = new THREE.MeshPhysicalMaterial({color, roughness: .72, sheen: .25, sheenRoughness: .8, sheenColor: 0xffffff});
      m.userData.layer = new THREE.MeshPhysicalMaterial({color, roughness: .78, sheen: .3, sheenRoughness: .8, sheenColor: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2});
      tints.set(color, m);
    }
    return tints.get(color);
  }

  function set(bodies, part = options.part) {
    options.part = part;
    for (const f of figures) { turntable.remove(f); f.traverse(o => o.geometry?.dispose()); }
    figures = bodies.map(body => {
      const f = figure(body);
      turntable.add(f);
      return f;
    });
    tallest = Math.max(1.5, ...bodies.map(b => b.heightCm / 100));
    frameCamera(canvas.clientWidth, canvas.clientHeight);
    request();
  }

  let target = new THREE.Vector3(0, .85, 0), distance = 6, tallest = 1.5;
  // margin: {top, bottom}（px）を渡すと、頭の上と床の下にその余白を残して収める
  function frameCamera(w, h) {
    if (!w || !h) return;
    const count = figures.length, aspect = w / h;
    const width = options.gap === "halves" ? .7 * count : (count - 1) * (options.gap ?? .62) + .7;
    const tan = Math.tan(camera.fov * Math.PI / 360);
    const {top = h * .06, bottom = h * .04} = options.margin || {};
    const span = Math.max(40, h - top - bottom);   // 体の高さに使う px
    const fitH = h * tallest * 1.02 / (2 * span * tan);
    const fitW = width * 1.1 / (2 * tan * aspect);
    distance = Math.max(fitH, fitW);
    target.set(0, (h / 2 - bottom) * 2 * distance * tan / h, 0);
    // 左右の見出しの下にモデルを置く。画面幅が変われば間隔も更新する
    const gap = options.gap === "halves" ? distance * tan * aspect : options.gap ?? .62;
    figures.forEach((f, i) => { f.position.x = (i - (count - 1) / 2) * gap; });
  }

  let sized = "";
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return false;
    // 大きさが同じ canvas を引き継いだときも、最初の1回はカメラの縦横比を合わせる
    if (sized !== w + "x" + h || canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
      sized = w + "x" + h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      frameCamera(w, h);
    }
    return true;
  }

  function draw(now) {
    frame = 0;
    if (spinning) {   // 自動で回す（1秒に約25度）
      if (last) { angle = (angle + Math.min(now - last, 100) * .025) % 360; options.onTurn?.(Math.round(angle) % 360, pitch); }
      last = now;
    }
    if (!canvas.isConnected || !resize()) return;
    // 並べた体は、それぞれその場で回す
    for (const f of figures) f.rotation.y = angle * Math.PI / 180;
    const p = pitch * Math.PI / 180;
    camera.position.set(0, target.y + Math.sin(p) * distance, Math.cos(p) * distance);
    camera.lookAt(target);
    renderer.render(scene, camera);
    if (spinning) request();
  }
  function request() { if (!frame) frame = requestAnimationFrame(draw); }

  let drag = null;
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = {x: e.clientX, y: e.clientY, angle, pitch}; canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    if (!drag) return;
    angle = drag.angle + (e.clientX - drag.x) * .6;
    pitch = Math.max(-10, Math.min(25, drag.pitch + (e.clientY - drag.y) * .15));
    spinning = false;
    options.onTurn?.(((Math.round(angle) % 360) + 360) % 360, pitch);
    request();
  };
  canvas.onlostpointercapture = () => { drag = null; };
  const observer = new ResizeObserver(request);
  observer.observe(canvas);

  return {
    set,
    turn(deg) { spinning = false; angle = deg; request(); },
    tilt(deg) { pitch = Math.max(-10, Math.min(25, deg)); request(); },
    play(on) { spinning = on; last = 0; request(); },
    isPlaying: () => spinning,
    get angle() { return angle; }, get pitch() { return pitch; },
    render() { draw(); },
    destroy() {
      observer.disconnect(); cancelAnimationFrame(frame);
      canvas.onpointerdown = canvas.onpointermove = canvas.onlostpointercapture = null;
      turntable.traverse(o => o.geometry?.dispose());
      renderer.dispose(); renderer.forceContextLoss();   // 画面を描き直すたびに WebGL の文脈を増やさない
    },
    three: {THREE, scene, camera, renderer, turntable},
  };
}
