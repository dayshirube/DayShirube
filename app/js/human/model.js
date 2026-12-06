// 共通の人体モデル: 体型の変形・腕を下ろした姿勢・採寸・採寸値への当てはめ。
// 描画（three.js）とは分けてあり、Node でも動く。素材は app/assets/human/（MakeHuman の CC0 素材）。
// 単位: 入出力は cm。内部の素材はデシメートル（MakeHuman の単位）。

const RACES = ["african", "asian", "caucasian"];
const MEASURES = ["bust", "underbust", "waist", "hips", "upperarm", "thigh", "neck", "calf", "wrist"];

export async function load(base = "/assets/human/", fetchImpl = globalThis.fetch) {
  const manifest = await (await fetchImpl(base + "makehuman.json")).json();
  const buffer = await (await fetchImpl(base + "makehuman.bin")).arrayBuffer();
  return new HumanModel(manifest, buffer);
}

export class HumanModel {
  constructor(manifest, buffer) {
    this.manifest = manifest;
    const n = manifest.vertices;
    this.count = n;
    this.base = new Float32Array(buffer, manifest.positions, n * 3);
    this.groups = {};
    for (const [name, g] of Object.entries(manifest.groups)) this.groups[name] = new Uint16Array(buffer, g.offset, g.count);
    this.targets = {};
    for (const [name, t] of Object.entries(manifest.targets)) {
      this.targets[name] = {index: new Uint16Array(buffer, t.index, t.count), delta: new Int16Array(buffer, t.delta, t.count * 3), scale: t.scale};
    }
    // 肌の画像の貼り方（貼り方ごとに分けた頂点 → 元の頂点・UV・groups.body と同じ順の三角形）
    if (manifest.skin) {
      const s = manifest.skin;
      this.skinUV = {source: new Uint16Array(buffer, s.source, s.corners), uv: new Float32Array(buffer, s.uv, s.corners * 2), index: new Uint16Array(buffer, s.index, s.count)};
    }
    this.bones = manifest.bones;
    this.boneIndex = new Uint8Array(buffer, manifest.boneIndex, n * 4);
    this.boneWeight = new Uint8Array(buffer, manifest.boneWeight, n * 4);
    this.boneId = Object.fromEntries(this.bones.map((b, i) => [b.name, i]));
    // 採寸する高さは、その寸法を変える変形（measure-*）が動かす頂点の重心で決める。
    this.landmarks = {};
    for (const m of MEASURES) {
      const t = this.targets[`measure-${m}-incr`];
      if (!t) continue;
      let wx = 0, x = 0, y = 0, z = 0;
      for (let i = 0; i < t.index.length; i++) {
        const v = t.index[i], d = Math.hypot(t.delta[3*i], t.delta[3*i+1], t.delta[3*i+2]);
        if (this.base[3*v] < 0 && !["bust", "underbust", "waist", "hips", "neck"].includes(m)) continue;   // 手足は左側（+x）だけ
        x += this.base[3*v] * d; y += this.base[3*v+1] * d; z += this.base[3*v+2] * d; wx += d;
      }
      // 重心に近い頂点の番号を目印にする（体型が変わっても同じ場所を追える）
      const c = [x / wx, y / wx, z / wx];
      let best = -1, dist = Infinity;
      for (let i = 0; i < t.index.length; i++) {
        const v = t.index[i], d = (this.base[3*v]-c[0])**2 + (this.base[3*v+1]-c[1])**2 + (this.base[3*v+2]-c[2])**2;
        if (d < dist) { dist = d; best = v; }
      }
      this.landmarks[m] = best;
    }
  }

  // params: sex（0=女性〜1=男性）・weight・muscle（0〜1、0.5 が平均）・height（0〜1）・proportions（0〜1）
  //   cup（-1〜1）・race（{asian:1} など）・measure（{bust:-1〜1, ...}）・shoulder・stomach・buttocks・torsoDepth（-1〜1）
  weights(p = {}) {
    const w = {}, sex = clamp(p.sex ?? 0, 0, 1);
    const sexes = [["female", 1 - sex], ["male", sex]];
    const tri = v => { v = clamp(v ?? .5, 0, 1); return v < .5 ? {min: (.5 - v) * 2, average: 1 - (.5 - v) * 2, max: 0} : {min: 0, average: 1 - (v - .5) * 2, max: (v - .5) * 2}; };
    const mu = tri(p.muscle), we = tri(p.weight);
    const race = p.race || {asian: 1};
    const raceTotal = RACES.reduce((s, r) => s + (race[r] || 0), 0) || 1;
    for (const [g, gw] of sexes) {
      if (!gw) continue;
      for (const m of ["min", "average", "max"]) for (const x of ["min", "average", "max"]) {
        const k = `macro-${g}-${m}muscle-${x}weight`;
        if (this.targets[k]) add(w, k, gw * mu[m] * we[x]);
      }
      for (const r of RACES) add(w, `race-${r}-${g}`, gw * (race[r] || 0) / raceTotal);
      const h = clamp(p.height ?? .5, 0, 1);
      add(w, `height-${g}-${h < .5 ? "min" : "max"}`, gw * Math.abs(h - .5) * 2);
      add(w, `proportions-${g}`, gw * clamp(p.proportions ?? .5, 0, 1));
    }
    const cup = clamp(p.cup ?? 0, -1.5, 1.5);
    add(w, cup < 0 ? "cup-min" : "cup-max", (1 - sex) * Math.abs(cup));
    const pair = (name, v) => { v = clamp(v || 0, -2, 2); add(w, `${name}-${v < 0 ? "decr" : "incr"}`, Math.abs(v)); };
    for (const [m, v] of Object.entries(p.measure || {})) pair(`measure-${m}`, v);
    pair("shoulder", p.shoulder); pair("stomach", p.stomach); pair("buttocks", p.buttocks); pair("torso-depth", p.torsoDepth);
    // 見た目の調整（looks.js）。向きのあるものは -1〜1、片方だけのもの（oval・smile など）は 0〜1
    for (const [k, v] of Object.entries(p.look || {})) {
      if (this.targets[`look-${k}-incr`]) pair(`look-${k}`, v);
      else add(w, `look-${k}`, clamp(v || 0, 0, 1));
    }
    return w;
  }

  // 変形が動かす頂点の重み（0〜1。動く量の大きさ）。唇に色を付けるなど、顔の部位を選ぶのに使う
  region(names) {
    const key = names.join(",");
    this._regions ||= {};
    if (this._regions[key]) return this._regions[key];
    const w = new Float32Array(this.count);
    for (const name of names) {
      const t = this.targets[name];
      if (!t) continue;
      for (let i = 0; i < t.index.length; i++) w[t.index[i]] = Math.max(w[t.index[i]], Math.hypot(t.delta[3*i], t.delta[3*i+1], t.delta[3*i+2]) * t.scale);
    }
    let top = 0;
    for (const x of w) top = Math.max(top, x);
    for (let i = 0; i < w.length; i++) w[i] = top ? w[i] / top : 0;
    return (this._regions[key] = w);
  }

  // 変形した休みの姿勢（A ポーズ）の頂点（デシメートル）
  morph(params) {
    const out = new Float32Array(this.base);
    for (const [name, k] of Object.entries(this.weights(params))) {
      const t = this.targets[name];
      if (!t || !k) continue;
      const s = t.scale * k;
      for (let i = 0; i < t.index.length; i++) {
        const v = 3 * t.index[i];
        out[v] += t.delta[3*i] * s; out[v+1] += t.delta[3*i+1] * s; out[v+2] += t.delta[3*i+2] * s;
      }
    }
    return out;
  }

  joint(pos, ids) {
    const c = [0, 0, 0];
    for (const v of ids) { c[0] += pos[3*v]; c[1] += pos[3*v+1]; c[2] += pos[3*v+2]; }
    return c.map(x => x / ids.length);
  }

  // 腕を体の横に下ろす（線形ブレンドスキニング）。pose は骨の名前 → 向けたい方向（世界座標。+x が体の左、+z が前）。
  // 骨は休みの姿勢の向きから、その方向へいちばん小さく回す。
  pose(rest, pose = standing()) {
    return this.skin(rest, this.poseMatrices(rest, pose));
  }

  // 骨ごとの変換（4x4・行優先）。服など体に付けるものも同じ変換で動かす
  poseMatrices(rest, pose = standing()) {
    const B = this.bones.length, mats = new Array(B);
    const matrix = b => {
      if (mats[b]) return mats[b];
      const bone = this.bones[b], parent = bone.parent ? matrix(this.boneId[bone.parent]) : identity();
      const want = pose[bone.name];
      if (!want) return (mats[b] = parent);
      const head = this.joint(rest, bone.head), tail = this.joint(rest, bone.tail);
      const from = normalize([tail[0]-head[0], tail[1]-head[1], tail[2]-head[2]]);
      // 親がすでに回した分を戻した方向に向ける（親 × 自分 で want になる）
      const local = normalize(applyInverseRotation(parent, normalize(want)));
      const axis = cross(from, local), angle = Math.acos(clamp(from[0]*local[0] + from[1]*local[1] + from[2]*local[2], -1, 1));
      mats[b] = Math.hypot(...axis) < 1e-6 ? parent : mul(parent, about(head, axis, angle));
      return mats[b];
    };
    for (let b = 0; b < B; b++) matrix(b);
    return mats;
  }

  skin(rest, mats) {
    const out = new Float32Array(rest.length);
    for (let v = 0; v < this.count; v++) {
      let x = 0, y = 0, z = 0, total = 0;
      for (let k = 0; k < 4; k++) {
        const w = this.boneWeight[4*v+k] / 255;
        if (!w) continue;
        const m = mats[this.boneIndex[4*v+k]];
        const px = rest[3*v], py = rest[3*v+1], pz = rest[3*v+2];
        x += w * (m[0]*px + m[1]*py + m[2]*pz + m[3]);
        y += w * (m[4]*px + m[5]*py + m[6]*pz + m[7]);
        z += w * (m[8]*px + m[9]*py + m[10]*pz + m[11]);
        total += w;
      }
      if (total < .5) { x = rest[3*v]; y = rest[3*v+1]; z = rest[3*v+2]; total = 1; }
      out[3*v] = x / total; out[3*v+1] = y / total; out[3*v+2] = z / total;
    }
    return out;
  }

  // 平面で体を切った輪のうち、目印に近いものの周囲（巻き尺のように凸包の長さ）と前後の厚み
  slice(pos, point, normal, group = "body", torso = false) {
    const tri = this.groups[group], n = normalize(normal);
    const side = v => (pos[3*v]-point[0])*n[0] + (pos[3*v+1]-point[1])*n[1] + (pos[3*v+2]-point[2])*n[2];
    const cut = new Map(), links = new Map();
    const key = (a, b) => a < b ? a * 65536 + b : b * 65536 + a;
    const at = (a, b) => {
      const k = key(a, b);
      if (!cut.has(k)) {
        const da = side(a), db = side(b), t = da / (da - db);
        const p = [0, 1, 2].map(i => pos[3*a+i] + (pos[3*b+i] - pos[3*a+i]) * t);
        p.edge = [a, b, t];   // 姿勢を変えた後も同じ場所を追えるように、辺と比率を残す
        cut.set(k, p);
      }
      return k;
    };
    for (let i = 0; i < tri.length; i += 3) {
      const v = [tri[i], tri[i+1], tri[i+2]], d = v.map(side), ends = [];
      for (let e = 0; e < 3; e++) {
        const a = v[e], b = v[(e+1) % 3];
        if ((d[e] < 0) !== (d[(e+1) % 3] < 0)) ends.push(at(a, b));
      }
      if (ends.length !== 2) continue;
      for (const [p, q] of [[ends[0], ends[1]], [ends[1], ends[0]]]) {
        if (!links.has(p)) links.set(p, []);
        links.get(p).push(q);
      }
    }
    // 線分をつないで輪にする
    const seen = new Set(), loops = [];
    for (const start of links.keys()) {
      if (seen.has(start)) continue;
      const loop = [];
      let cur = start, prev = -1;
      while (cur !== undefined && !seen.has(cur)) {
        seen.add(cur); loop.push(cut.get(cur));
        const next = (links.get(cur) || []).find(x => x !== prev && !seen.has(x));
        prev = cur; cur = next;
      }
      if (loop.length > 5) loops.push(loop);
    }
    if (!loops.length) return null;
    const centre = l => l.reduce((c, p) => c.map((x, i) => x + p[i] / l.length), [0, 0, 0]);
    let best = loops[0], dist = Infinity;
    if (torso) {
      // 胴: 腕（A ポーズで体から離れている）を除いた輪をまとめて巻く。股の高さなら両脚をまとめて測る
      const central = loops.filter(l => Math.abs(centre(l)[0]) < 1.4);
      best = central.flat();
      if (!best.length) return null;
      best.loops = central;
    } else for (const l of loops) {
      const c = centre(l), d = (c[0]-point[0])**2 + (c[1]-point[1])**2 + (c[2]-point[2])**2;
      if (d < dist) { dist = d; best = l; }
    }
    // 平面の上の2次元に移して凸包の長さを測る
    const u = normalize(cross(Math.abs(n[1]) < .9 ? [0, 1, 0] : [1, 0, 0], n)), w = cross(n, u);
    const flat = best.map(p => [p[0]*u[0] + p[1]*u[1] + p[2]*u[2], p[0]*w[0] + p[1]*w[1] + p[2]*w[2]]);
    const hull = convexHull(flat);
    let length = 0;
    for (let i = 0; i < hull.length; i++) { const a = hull[i], b = hull[(i+1) % hull.length]; length += Math.hypot(a[0]-b[0], a[1]-b[1]); }
    const zs = best.map(p => p[2]);
    return {circumference: length, depth: Math.max(...zs) - Math.min(...zs), loops: best.loops || [best]};
  }

  // 休みの姿勢で採寸する（cm）。scale はデシメートル → cm の倍率（身長合わせを含む）。
  measure(rest, scale = 10) {
    let low = Infinity, high = -Infinity;
    const body = this.groups.body;
    for (let i = 0; i < body.length; i++) { const y = rest[3*body[i]+1]; if (y < low) low = y; if (y > high) high = y; }
    const p = m => [rest[3*this.landmarks[m]], rest[3*this.landmarks[m]+1], rest[3*this.landmarks[m]+2]];
    const flat = m => { const q = p(m); return this.slice(rest, [0, q[1], q[2]], [0, 1, 0], "body", true); };
    // 腕は骨の向きに直角に切る
    const limb = (m, bone) => {
      const b = this.bones[this.boneId[bone]], h = this.joint(rest, b.head), t = this.joint(rest, b.tail);
      return this.slice(rest, p(m), [t[0]-h[0], t[1]-h[1], t[2]-h[2]]);
    };
    const r = {height: (high - low) * scale};
    r.loops = {};
    const put = (name, s, depth) => { if (s) { r[name] = s.circumference * scale; r.loops[name] = s.loops; if (depth) r[name + "Depth"] = s.depth * scale; } };
    put("chest", flat("bust"), true); put("waist", flat("waist"), true);
    // ヒップ: お尻のいちばん張った高さ。腹囲の高さから股までの 7 割下（巻き尺で測る位置）
    let crotch = Infinity;
    const span = high - low;
    for (let i = 0; i < body.length; i++) {
      const v = body[i], y = rest[3*v+1];
      if (Math.abs(rest[3*v]) < .08 && y > low + .3 * span && y < low + .6 * span && y < crotch) crotch = y;
    }
    const waistY = rest[3*this.landmarks.waist+1], hipY = waistY - .7 * (waistY - crotch);
    put("hip", this.slice(rest, [0, hipY, rest[3*this.landmarks.hips+2]], [0, 1, 0], "body", true), true);
    r.crotch = crotch;
    put("arm", limb("upperarm", "upperarm02.L")); put("thigh", this.slice(rest, p("thigh"), [0, 1, 0]));
    r.floor = low; r.top = high;
    return r;
  }

  // 採寸値（cm）に合う体型を探す。spec: {sex, height, chest, waist, hip, arm, thigh, chestDepth, waistDepth, hipDepth, race, style}
  fit(spec) {
    // style: 見た目の調整（looks.js の muscle・proportions・shoulder・look）。寸法はこのあと採寸値に合わせ直す
    const base = {sex: spec.sex ?? 0, race: spec.race, muscle: .5, proportions: .5, height: .5, ...(spec.style || {})};
    // 身長は寸法を測ったあと全体の倍率で合わせる。まず身長の変形で体の比率を近づける。
    const heightCm = spec.height || (base.sex > .5 ? 171 : 158);
    base.height = clamp(.5 + (heightCm - (base.sex > .5 ? 172 : 160)) / 40, 0, 1);
    const keys = [["weight", "chest", 0, 1, .5]];
    const want = [];
    const add = (name, param, lo, hi, start = 0) => { if (spec[name]) { keys.push([param, name, lo, hi, start]); } };
    // 部位の変形は素材の範囲（±1）の2倍まで延ばしてよい（MakeHuman の変形は線形なので、少しの外挿は形が崩れない）
    add("waist", "measure.waist", -2, 2); add("hip", "measure.hips", -2, 2); add("arm", "measure.upperarm", -2, 2);
    add("thigh", "measure.thigh", -2, 2); add("chest", "measure.bust", -2, 2);
    add("waistDepth", "stomach", -1.5, 1.5); add("hipDepth", "buttocks", -1.5, 1.5);
    add("chestDepth", base.sex > .5 ? "torsoDepth" : "cup", -1.5, 1.5);
    // 最初の自由度（体重）は胸囲か腹囲か腰囲のどれかに合わせる
    keys[0][1] = spec.waist ? "waist" : spec.chest ? "chest" : spec.hip ? "hip" : null;
    if (!keys[0][1]) keys.shift();
    for (const k of keys) want.push(k[1]);
    const x = keys.map(k => k[4]);
    const build = vals => {
      const p = {...base, measure: {}};
      keys.forEach(([param], i) => {
        if (param.startsWith("measure.")) p.measure[param.slice(8)] = vals[i];
        else p[param] = vals[i];
      });
      return p;
    };
    const evaluate = vals => {
      const params = build(vals), rest = this.morph(params), m = this.measure(rest, 10);
      const scale = heightCm / m.height;
      return {params, rest, m, scale, values: want.map(n => (m[n] ?? 0) * scale)};
    };
    const target = want.map(n => spec[n]);
    let cur = evaluate(x);
    for (let iter = 0; iter < 6 && keys.length; iter++) {
      const r = cur.values.map((v, i) => v - target[i]);
      if (Math.max(...r.map(Math.abs)) < .3) break;
      // 差分で傾きを求め、減衰つきの最小二乗で1歩進める（Levenberg–Marquardt の簡単な形）
      const J = keys.map((k, j) => {
        const step = .08, xs = x.slice(); xs[j] = clamp(xs[j] + step, k[2], k[3]);
        const h = xs[j] - x[j] || -step;
        if (!(xs[j] - x[j])) xs[j] = x[j] - step;
        const e = evaluate(xs);
        return e.values.map((v, i) => (v - cur.values[i]) / h);
      });   // J[j][i] = d value_i / d x_j
      const n = keys.length, A = Array.from({length: n}, () => new Array(n).fill(0)), g = new Array(n).fill(0);
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) for (let i = 0; i < r.length; i++) A[a][b] += J[a][i] * J[b][i];
        for (let i = 0; i < r.length; i++) g[a] += J[a][i] * r[i];
        A[a][a] += .5 + A[a][a] * .1;
      }
      const dx = solve(A, g);
      const next = x.map((v, j) => clamp(v - dx[j], keys[j][2], keys[j][3]));
      const e = evaluate(next);
      const err = vs => vs.reduce((s, v, i) => s + (v - target[i]) ** 2, 0);
      if (err(e.values) >= err(cur.values)) break;
      x.splice(0, x.length, ...next); cur = e;
    }
    const measured = Object.fromEntries(Object.entries(cur.m).filter(([k]) => !["floor", "top", "loops", "crotch"].includes(k)).map(([k, v]) => [k, k === "height" ? heightCm : v * cur.scale]));
    return {params: cur.params, rest: cur.rest, scale: cur.scale, measured, loops: cur.m.loops};
  }

  // 表示用の体: 腕を下ろし、床を 0・身長を cm に合わせ、メートルに直した頂点
  body(spec) {
    const fit = spec.params ? {params: spec.params, rest: this.morph(spec.params)} : this.fit(spec);
    if (!fit.loops) fit.loops = this.measure(fit.rest).loops;
    const mats = this.poseMatrices(fit.rest), posed = this.skin(fit.rest, mats);
    let low = Infinity, high = -Infinity;
    const body = this.groups.body;
    for (let i = 0; i < body.length; i++) { const y = posed[3*body[i]+1]; low = Math.min(low, y); high = Math.max(high, y); }
    const heightCm = spec.height || (high - low) * 10;
    const s = heightCm / 100 / (high - low);   // デシメートル → メートル（身長に合わせる）
    const positions = new Float32Array(posed.length);
    for (let i = 0; i < posed.length; i += 3) {
      positions[i] = posed[i] * s; positions[i+1] = (posed[i+1] - low) * s; positions[i+2] = posed[i+2] * s;
    }
    // 採寸位置の輪（表示用、メートル）。休みの姿勢で切った辺を、腕を下ろした体の上でたどる
    const bands = {};
    for (const [k, loops] of Object.entries(fit.loops)) {
      bands[k] = loops.map(loop => loop.map(({edge: [a, b, t]}) => [0, 1, 2].map(i => positions[3*a+i] + (positions[3*b+i] - positions[3*a+i]) * t)));
    }
    // rest・mats・low は服（clothes.js）を休みの姿勢で合わせてから、同じ姿勢に動かすために使う
    return {positions, measured: fit.measured, params: fit.params, heightCm, scale: s, bands, rest: fit.rest, mats, low};
  }
}

// 立ち姿: 上腕は体の横へ少し開いて下ろし、前腕は軽く前へ。
export function standing(open = 1) {
  const side = (x, y, z) => [[x, y, z], [-x, y, z]];
  const [ul, ur] = side(.17 * open, -1, -.03), [ll, lr] = side(.1 * open, -1, .2);
  return {"upperarm01.L": ul, "upperarm01.R": ur, "lowerarm01.L": ll, "lowerarm01.R": lr};
}

function add(w, k, v) { if (v) w[k] = (w[k] || 0) + v; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function cross(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
function normalize(a) { const l = Math.hypot(...a) || 1; return a.map(x => x / l); }
// 4x4 の回転部分の逆（転置）を方向にかける
function applyInverseRotation(m, v) {
  return [m[0]*v[0] + m[4]*v[1] + m[8]*v[2], m[1]*v[0] + m[5]*v[1] + m[9]*v[2], m[2]*v[0] + m[6]*v[1] + m[10]*v[2]];
}
function identity() { return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
function mul(a, b) {
  const o = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[4*r+c] = a[4*r]*b[c] + a[4*r+1]*b[4+c] + a[4*r+2]*b[8+c] + a[4*r+3]*b[12+c];
  return o;
}
// 点 p を通る軸 axis まわりに angle 回す 4x4（行優先）
function about(p, axis, angle) {
  const [x, y, z] = normalize(axis), c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  const R = [t*x*x+c, t*x*y-s*z, t*x*z+s*y, 0, t*x*y+s*z, t*y*y+c, t*y*z-s*x, 0, t*x*z-s*y, t*y*z+s*x, t*z*z+c, 0, 0, 0, 0, 1];
  const T = [1,0,0,p[0], 0,1,0,p[1], 0,0,1,p[2], 0,0,0,1], Ti = [1,0,0,-p[0], 0,1,0,-p[1], 0,0,1,-p[2], 0,0,0,1];
  return mul(mul(T, R), Ti);
}
function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cr(lower.at(-2), lower.at(-1), q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length >= 2 && cr(upper.at(-2), upper.at(-1), q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
function solve(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-9;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-9));
}
