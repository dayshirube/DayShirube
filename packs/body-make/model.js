/* 共通の床面・縮尺・回転角で、1日分の断面または2日分の全身を描く。 */
const BodyModel = (() => {
  "use strict";
  const tau = 2*Math.PI;
  const tilt = .09, level = Math.sqrt(1 - tilt*tilt);
  const mint = "#9af6d2", amber = "#ffca82";

  function palette(shadow, light) {
    return Array.from({length:96}, (_,i) => {
      const c = shadow.map((base,k) => Math.round(base + (light[k]-base)*i/95));
      return `rgb(${c.join(",")})`;
    });
  }
  const jade = palette([31,61,54],[225,242,230]);
  const sandstone = palette([57,59,49],[240,225,196]);

  // Use physical centimetres to fit all bodies. The floor and scale stay fixed while rotating.
  function layout(figures, width, height) {
    const paired = figures.length === 2;
    const floor = height - (paired ? 41 : 17);
    const tallest = Math.max(...figures.map(f => f.height));
    const radius = Math.max(...figures.map(f => f.radius*f.height));
    const availableHeight = Math.max(1, floor - (paired ? 53 : 16));
    const pixelsPerCm = Math.min(availableHeight / tallest, width*(paired ? .225 : .38) / radius);
    return {floor, pixelsPerCm, centers:paired ? [width*.25,width*.75] : [width*.49]};
  }

  function projection(xCenter, floor, scale, cos, sin) {
    return ([x,y,z]) => {
      const depth = z*cos - x*sin;
      return [xCenter+(x*cos+z*sin)*scale, floor-(y*level-depth*tilt)*scale, (depth*level+y*tilt)*scale];
    };
  }
  function pedestal(ctx, x, floor, size) {
    ctx.save(); ctx.translate(x,floor+1); ctx.scale(1,.14);
    const radius = Math.max(2,size*.22);
    const shade = ctx.createRadialGradient(0,0,1,0,0,radius);
    shade.addColorStop(0,"rgba(2,13,10,.76)"); shade.addColorStop(1,"rgba(2,13,10,0)");
    ctx.fillStyle = shade; ctx.fillRect(-radius,-radius,2*radius,2*radius); ctx.restore();
    for (const f of [1,.8]) {
      ctx.beginPath(); ctx.ellipse(x,floor+1,size*.245*f,size*.032*f,0,0,tau);
      ctx.strokeStyle = f === 1 ? "#546f63" : "#3b554a"; ctx.lineWidth = .8; ctx.stroke();
    }
  }
  function paint(ctx, mesh, project, cos, sin, colors) {
    const projected = mesh.vertices.map(project);
    const visible = [];
    for (const face of mesh.faces) {
      const depth = face.nz*cos-face.nx*sin;
      const toward = depth*level + face.ny*tilt;
      if (toward <= 0) continue;
      const horizontal = face.nx*cos+face.nz*sin, vertical = face.ny*level-depth*tilt;
      const diffuse = (-.56*horizontal+.65*vertical+.5*toward+1)/2;
      const rim = (1-Math.min(1,toward))**3;
      const shade = Math.min(1, Math.max(0, .04+.89*diffuse**1.45+.08*rim));
      const a = projected[face.a], b = projected[face.b], d = projected[face.d], e = projected[face.e];
      visible.push({a,b,d,e,face,color:colors[Math.round(shade*95)],depth:a[2]+b[2]+d[2]+e[2]});
    }
    visible.sort((a,b) => a.depth-b.depth);
    ctx.lineJoin = "round";
    for (const {a,b,d,e,face,color} of visible) {
      ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]); ctx.lineTo(e[0],e[1]); ctx.lineTo(d[0],d[1]); ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle = color; ctx.lineWidth = .57; ctx.fill(); ctx.stroke();
      if (face.latitude || face.meridian) {
        const end = face.latitude ? b : d;
        ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.lineTo(end[0],end[1]);
        ctx.strokeStyle = "rgba(36,59,46,.20)"; ctx.lineWidth = .49; ctx.stroke();
      }
    }
  }

  function tape(ctx, ring, camera, color, dashed) {
    const [y,rx,rz,x,z] = ring, {cos,sin,project} = camera;
    // The silhouette of an ellipse moves with both radii as the camera turns.
    const edgeAngle = Math.atan2(rx*cos,rz*sin);
    ctx.beginPath();
    for (let i=0; i<=48; i++) {
      const a = edgeAngle - Math.PI + Math.PI*i/48;
      const p = project([x+rx*Math.sin(a),y,z+rz*Math.cos(a)]);
      if (i) ctx.lineTo(p[0],p[1]); else ctx.moveTo(p[0],p[1]);
    }
    ctx.strokeStyle = color; ctx.lineWidth = dashed ? 1.8 : 2.5;
    ctx.setLineDash(dashed ? [4,3] : []); ctx.stroke(); ctx.setLineDash([]);
    return project([x+rx*Math.sin(edgeAngle),y,z+rz*Math.cos(edgeAngle)]);
  }
  function leader(ctx, edge, label) {
    const end = label.offsetLeft-6;
    if (end <= edge[0]+20) return;
    const elbow = (edge[0]+end)/2;
    ctx.beginPath(); ctx.moveTo(edge[0],edge[1]); ctx.lineTo(elbow,edge[1]);
    ctx.lineTo(elbow+8,label.offsetTop+7); ctx.lineTo(end,label.offsetTop+7);
    ctx.strokeStyle = "rgba(172,225,194,.55)"; ctx.lineWidth = .85; ctx.stroke();
    ctx.beginPath(); ctx.arc(edge[0],edge[1],2,0,tau); ctx.fillStyle = mint; ctx.fill();
  }

  function mountCanvas(canvas, row, comparison, options) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const paired = options.paired && !!comparison;
    const height = row?.height || comparison?.height || 170;
    const current = BodyMesh.build(row,height);
    const prior = comparison ? BodyMesh.build(comparison,comparison.height || height) : null;
    const figures = paired ? [prior,current] : [current];
    const part = options.part, stage = canvas.parentElement;
    const readout = stage.closest(".bm-model-card").querySelector(".bm-angle"), label = stage.querySelector(".bm-stage-metric");
    let angle = options.angle, frame = 0, gesture;

    function draw() {
      frame = 0;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h || !canvas.isConnected) return;
      const density = Math.min(window.devicePixelRatio || 1,2);
      const width = Math.round(w*density), height = Math.round(h*density);
      if (canvas.width !== width || canvas.height !== height) {canvas.width=width; canvas.height=height;}
      ctx.setTransform(density,0,0,density,0,0); ctx.clearRect(0,0,w,h);
      const theta = angle*Math.PI/180, cos = Math.cos(theta), sin = Math.sin(theta);
      const {floor,pixelsPerCm,centers} = layout(figures,w,h);
      for (const [i,figure] of figures.entries()) {
        const earlier = figure === prior, record = earlier ? comparison : row;
        const scale = pixelsPerCm*figure.height, x = centers[i];
        const project = projection(x,floor,scale,cos,sin);
        pedestal(ctx,x,floor,scale); paint(ctx,figure,project,cos,sin,earlier ? sandstone : jade);
        if (!BodyMetrics.measured(record,part)) continue;
        const edges = figure.bands[part].map(r => tape(ctx,r,{project,cos,sin},earlier ? amber : mint,earlier));
        if (!paired) {
          if (BodyMetrics.measured(comparison,part)) {
            const priorCamera = {project:projection(x,floor,pixelsPerCm*prior.height,cos,sin),cos,sin};
            prior.bands[part].forEach(r => tape(ctx,r,priorCamera,amber,true));
          }
          if (label) leader(ctx,edges.reduce((a,b) => a[0]>b[0] ? a : b),label);
        }
      }
      const degrees = Math.round(angle) % 360;
      readout.textContent = `${degrees}°`;
      canvas.setAttribute("aria-valuenow",degrees);
      canvas.setAttribute("aria-valuetext",`${degrees}°`);
    }
    const schedule = () => {if (!frame) frame=requestAnimationFrame(draw);};
    function turn(value) {angle=(value%360+360)%360; options.onAngle?.(angle); schedule();}
    canvas.onpointerdown = e => {
      if (!e.isPrimary || e.button!==0) return;
      gesture={id:e.pointerId,x:e.clientX,angle}; canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = e => {if (gesture?.id===e.pointerId) turn(gesture.angle+(e.clientX-gesture.x)*.8);};
    canvas.onlostpointercapture = () => {gesture=null;};
    canvas.onkeydown = e => {
      const changes = {ArrowLeft:-10,ArrowDown:-10,ArrowRight:10,ArrowUp:10};
      if (!(e.key in changes) && !["Home","End"].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation(); turn(e.key==="Home" ? 0 : e.key==="End" ? 359 : angle+changes[e.key]);
    };
    const observer=new ResizeObserver(schedule); observer.observe(canvas); draw();
    return {turn,destroy(){observer.disconnect(); cancelAnimationFrame(frame);}};
  }
  // 共通の人体モデル（app/js/human/）で描く。読み込みに失敗したら、上の簡易な描き方に戻す。
  let human = null;
  const loadHuman = () => human ||= Promise.all([import("/js/human/model.js"), import("/js/human/viewer.js")])
    .then(async ([m, v]) => ({model: await m.load("/assets/human/"), mount: v.mount}));
  const bodies = new Map();
  function spec(row, height, sex) {
    const s = {sex, height};
    for (const k of ["chest","waist","hip","arm","thigh","chestDepth","waistDepth","hipDepth"]) if (BodyMetrics.measured(row,k)) s[k] = row[k];
    return s;
  }
  function bodyFor(model, s) {
    const key = JSON.stringify(s);
    if (!bodies.has(key)) {
      if (bodies.size > 12) bodies.delete(bodies.keys().next().value);
      bodies.set(key, model.body(s));
    }
    return bodies.get(key);
  }
  // WebGL が使えるか（最初の1回だけ調べ、試しに作った描画面はすぐ手放す。作りっぱなしだと上限に達する）
  let webglOk = null;
  function supportsWebGL() {
    if (webglOk === null) {
      try {
        const gl = document.createElement("canvas").getContext("webgl2");
        webglOk = !!gl;
        gl?.getExtension("WEBGL_lose_context")?.loseContext();
      } catch { webglOk = false; }
    }
    return webglOk;
  }
  function mount(canvas, row, comparison, options) {
    if (!supportsWebGL()) return mountCanvas(canvas, row, comparison, options);
    const stage = canvas.parentElement, readout = stage.closest(".bm-model-card").querySelector(".bm-angle");
    const paired = options.paired && !!comparison, part = options.part;
    const height = row?.height || comparison?.height || 170;
    const formula = [row, comparison].find(r => ["male","female"].includes(r?.formula))?.formula;
    const sex = formula === "male" ? 1 : formula === "female" ? 0 : .5;
    let angle = options.angle, view = null, fallback = null, dead = false;
    const show = value => {
      const degrees = ((Math.round(value) % 360) + 360) % 360;
      readout.textContent = `${degrees}°`;
      canvas.setAttribute("aria-valuenow", degrees);
      canvas.setAttribute("aria-valuetext", `${degrees}°`);
    };
    function turn(value) {
      if (fallback) { fallback.turn(value); return; }
      angle = (value % 360 + 360) % 360;
      options.onAngle?.(angle); show(angle); view?.turn(angle);
    }
    canvas.onkeydown = e => {
      const changes = {ArrowLeft:-10,ArrowDown:-10,ArrowRight:10,ArrowUp:10};
      if (!(e.key in changes) && !["Home","End"].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation(); turn(e.key==="Home" ? 0 : e.key==="End" ? 359 : angle+changes[e.key]);
    };
    show(angle);
    stage.setAttribute("aria-busy", "true");
    loadingWait(loadHuman()).then(({model, mount: mount3d}) => {
      if (dead || !canvas.isConnected) return;
      const current = bodyFor(model, spec(row, height, sex));
      const prior = comparison ? bodyFor(model, spec(comparison, comparison.height || height, sex)) : null;
      const shown = BodyMetrics.measured(row, part);
      const now = {...current, color: 0xa6d6bf, band: 0x0e9f70, bands: shown ? current.bands : {}};
      const list = paired ? [{...prior, color: 0xd8c6a2, band: 0xffca82, dashed: true, bands: BodyMetrics.measured(comparison, part) ? prior.bands : {}}, now] : [now];
      // 1体のときは、比較日の採寸位置を点線で重ねる
      if (!paired && prior && BodyMetrics.measured(comparison, part)) now.overlay = [{loops: prior.bands[part] || [], color: 0xd98a1c, dashed: true}];
      view = mount3d(canvas, model, {angle, part, gap: "halves", margin: paired ? {top: 58, bottom: 44} : {top: 18, bottom: 20}, onTurn: a => { angle = a; options.onAngle?.(a); show(a); }});
      view.set(list, part);
      canvas.dataset.renderer = "human";
      canvas.dataset.tapes = list.map(b => (b.bands[part] || []).length + (b.overlay ? "+" + b.overlay.length : "")).join(",");
      stage.setAttribute("aria-busy", "false");
    }).catch(err => {
      console.warn("人体モデルを読み込めないため、簡易表示にします", err);
      if (dead || !canvas.isConnected) return;
      stage.setAttribute("aria-busy", "false");
      view?.destroy();
      view = null;
      const fresh = canvas.cloneNode(true);
      canvas.replaceWith(fresh);
      fallback = mountCanvas(fresh, row, comparison, {...options, angle});
    });
    return {turn, destroy() { dead = true; view?.destroy(); fallback?.destroy(); }};
  }
  return {mount};
})();
