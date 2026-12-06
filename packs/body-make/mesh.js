/* 身長に対する比率で表面を組み、実寸と採寸位置を一緒に返す。 */
const BodyMesh = (() => {
  "use strict";
  const tau = Math.PI * 2, sectors = 36;
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  function build(measurements, height) {
    const row = {...measurements, height};
    const section = field => {
      const {width,depth} = BodyMetrics.section(row,field);
      return [width/(2*height),depth/(2*height)];
    };
    const chest = section("chest"), waist = section("waist"), hip = section("hip");
    const arm = section("arm"), thigh = section("thigh");
    const shoulder = Math.max(chest[0] * 1.05, .106);
    const legX = Math.max(.054, hip[0] * .48);
    // Section layout: height, half width, half depth, lateral center, anterior center.
    const ring = (y, r, x = 0, z = 0, factor = 1) => [y, r[0] * factor, r[1] * factor, x, z];
    const torso = [
      [.458,.026,.020,0,-.005], ring(.477, hip, 0, -.009, .71), ring(.502, hip, 0, -.012, .92),
      ring(.535, hip, 0, -.010), ring(.563, hip, 0, -.006, .975), ring(.598, waist, 0, .001),
      ring(.638, waist, 0, .002, .985), ring(.678, chest, 0, .002, .91), ring(.725, chest, 0, .004),
      ring(.756, chest, 0, .002, 1.015), [.787,shoulder,.078,0,-.002],
      [.812,shoulder * .99,.064,0,-.003], [.831,shoulder * .79,.052,0,-.004],
      [.849,.047,.041,0,-.004], [.853,.030,.034,0,-.003],
    ];
    const neck = [[.821,.038,.039,0,-.004],[.854,.031,.034,0,-.004],[.877,.030,.032,0,-.001],[.903,.037,.040,0,.002]];
    const head = [[.866,.014,.019,0,.018],[.879,.033,.041,0,.013],[.902,.043,.053,0,.006],
      [.928,.047,.058,0,.002],[.953,.048,.058,0,-.002],[.976,.044,.052,0,-.004],
      [.992,.032,.039,0,-.004],[1,.003,.004,0,-.003]];
    const vertices = [], faces = [], bands = {};
    let radius = 0;
    const add = (sections, kind = "") => {
      const rings = [];
      for (let j = 0; j < sections.length - 1; j++) {
        const a = sections[j], b = sections[j + 1], p = sections[Math.max(0, j - 1)], n = sections[Math.min(sections.length - 1, j + 2)];
        const steps = Math.max(2, Math.ceil((b[0] - a[0]) / .012));
        for (let s = 0; s < steps; s++) {
          const t = s / steps, span = b[0] - a[0];
          const r = [a[0] + span * t];
          for (let k = 1; k <= 4; k++) {
            const slopeA = (b[k] - p[k]) * span / (b[0] - p[0]);
            const slopeB = (n[k] - a[k]) * span / (n[0] - a[0]);
            const value = a[k] + (b[k] - a[k]) * t * t * (3 - 2*t)
              + t * (1-t) * ((1-t) * slopeA - t * slopeB);
            r.push(clamp(value, Math.min(a[k], b[k]), Math.max(a[k], b[k])));
          }
          rings.push(r);
        }
      }
      rings.push(sections.at(-1));
      const surface = rings.map(([y, rx, rz, cx, cz]) => Array.from({length: sectors}, (_, i) => {
        const a = i * tau / sectors, u = Math.sin(a), front = Math.cos(a);
        let z = rz * front;
        if (kind === "head" && front > 0) {
          z += .018 * Math.exp(-((y - .922) ** 2) / .00013) * front ** 42;
          z += .004 * Math.exp(-((y - .892) ** 2) / .00007) * front ** 8;
        }
        if (kind === "torso") {
          const chestLobe = Math.exp(-((y - .76) ** 2) / .00048);
          z += front > 0 ? .006 * chestLobe * Math.sin(Math.abs(u) * Math.PI) * front : .0028 * (-front) ** 14;
        }
        return [cx + rx * u, y, cz + z];
      }));
      const base = vertices.length;
      for (const ring of surface) {
        for (const vertex of ring) {
          vertices.push(vertex);
          radius = Math.max(radius, Math.hypot(vertex[0],vertex[2]));
        }
      }
      // 法線は採寸が変わった時だけ求める。回転中は同じ頂点・面を投影し直す。
      for (let j = 0; j + 1 < surface.length; j++) {
        for (let i = 0; i < sectors; i++) {
          const k = (i+1) % sectors;
          const a = base+j*sectors+i, b = base+j*sectors+k, d = a+sectors, e = b+sectors;
          const [px,py,pz] = vertices[a], [bx,by,bz] = vertices[b], [dx,dy,dz] = vertices[d];
          const nx = (by-py)*(dz-pz) - (bz-pz)*(dy-py);
          const ny = (bz-pz)*(dx-px) - (bx-px)*(dz-pz);
          const nz = (bx-px)*(dy-py) - (by-py)*(dx-px);
          const length = Math.hypot(nx,ny,nz) || 1;
          faces.push({a,b,d,e,nx:nx/length,ny:ny/length,nz:nz/length,latitude:j%4 === 0,meridian:i%4 === 0});
        }
      }
    };
    add(torso, "torso"); add(neck); add(head, "head");
    bands.chest = [ring(.725, chest, 0, .004)]; bands.waist = [ring(.598, waist, 0, .001)]; bands.hip = [ring(.535, hip, 0, -.010)];
    bands.thigh = []; bands.arm = [];
    for (const side of [-1, 1]) {
      const x = v => side * v;
      const armX = shoulder + arm[0] * .64;
      const upper = ring(.703, arm, x(armX + .017), .001);
      add([[.397,.007,.011,x(armX + .065),.012],[.405,.014,.021,x(armX + .066),.010],
        [.445,.018,.025,x(armX + .064),.006],[.477,.015,.019,x(armX + .059),.003],
        [.521,.021,.024,x(armX + .051),.003],[.562,.026,.031,x(armX + .043),.002],
        [.596,.023,.025,x(armX + .039),-.002],ring(.643, arm, x(armX + .029),-.002,.86),upper,
        ring(.753,arm,x(armX + .007),-.001,1.02),ring(.785,arm,x(armX - .003),-.002,1.13),
        ring(.807,arm,x(armX - .015),-.002,1.1),ring(.822,arm,x(armX - .022),-.002,.70),
        [.828,.005,.008,x(armX - .024),-.003]]);
      bands.arm.push(upper);
      const mid = ring(.398, thigh, x(legX), .001);
      add([[.013,.018,.035,x(legX + .013),.019],[.033,.020,.038,x(legX + .013),.013],
        [.064,.018,.023,x(legX + .012),.001],[.111,.021,.029,x(legX + .012),-.004],
        [.174,.030,.039,x(legX + .012),-.009],[.209,.034,.041,x(legX + .011),-.008],
        [.255,.028,.033,x(legX + .008),.004],[.283,.032,.036,x(legX + .006),.007],
        ring(.33, thigh, x(legX + .003),.004,.79),mid,ring(.451, thigh, x(legX),-.005,1.06),
        ring(.488, thigh, x(legX * .99),-.010,1.02),ring(.518, thigh, x(legX * .9),-.010,.87),
        ring(.542, thigh, x(legX * .85),-.010,.56)]);
      add([[.002,.020,.051,x(legX + .014),.032],[.008,.024,.068,x(legX + .014),.038],
        [.019,.024,.066,x(legX + .014),.035],[.034,.021,.043,x(legX + .014),.019],
        [.05,.017,.024,x(legX + .013),.007]]);
      bands.thigh.push(mid);
    }
    return {vertices, faces, bands, height, radius};
  }

  return {build};
})();
