// Cavity ray-march loop (hardware RT or software dual-prefetch) and hit bisection for globes_trace.

const RT_MARCH = /* wgsl */ `    // (The same march, its samples taken only where the hardware finds there may be anything:
    // src/rt.)
    let marched = rt_march(tlas, p, dir, tStop, inWater, iso, stepLen, probe, vol, densTex, densSamp, sandTex, sandSamp, 3.0 * lit.z * pathLen, 3.0 * lit.z);
    event = marched.event;
    t = marched.t;
    tPrev = marched.tPrev;
    if (GLOBES_EDGES) {
      if (marched.edge) { globesEdge |= 4u; }
      nearBed = marched.nearBed;
    }`;

const SW_MARCH = /* wgsl */ `    // The next sample is read with this one, where it will be if this one is far enough above
    // the sand for a whole step (it nearly always is), so the two reads wait together rather
    // than in turn; it is used only if so. (The same samples, in the same order: the march waits
    // on its reads, and this took a third off a shaking globe's.)
    var ahead = false;
    var aheadAbove = 0.0;
    var aheadDv = 0.0;
    for (var it = 0; it < 768; it++) {
      // The last sample is taken right at the stop (the glass), so thin wedges against it (the
      // meniscus, the sand's edge) are never stepped over.
      let last = t >= tStop;
      t = min(t, tStop - 1e-4);
      let q = p + dir * t;
      var above: f32;
      var dv: f32;
      if (ahead) {
        above = aheadAbove;
        dv = aheadDv;
        ahead = false;
      } else {
        above = globes_aboveSand(sandTex, sandSamp, q);
        dv = globes_dens(densTex, densSamp, q, vol);
        let qn = p + dir * min(t + stepLen, tStop - 1e-4);
        aheadAbove = globes_aboveSand(sandTex, sandSamp, qn);
        aheadDv = globes_dens(densTex, densSamp, qn, vol);
        ahead = 0.5 * above >= stepLen;
      }
      if (above < 0.0) {
        event = 2;
        break;
      }
      // (Kelp globe: passing close to the water's surface or the sand, the pixel's other rays
      // may meet them.)
      if (GLOBES_EDGES) {
        // (Close to the water's surface out in the open: against the glass and the sand the
        // density dips a little without a surface there.)
        if (abs(dv - iso) < 0.15 && above > 3.0 * probe && length(q) < GLOBES_R_IN - 1.5 * probe) { globesEdge |= 4u; }
        if (above < 3.0 * lit.z * (pathLen + t)) { nearBed = true; }
      }
      if ((dv > iso) != inWater
          && !globes_boundarySliver(densTex, densSamp, sandTex, sandSamp, q, vol, iso, inWater, probe)) {
        event = 1;
        break;
      }
      if (last) { break; }
      tPrev = t;
      // Close to the sand, step by a fraction of the height above it so thin edges of the bed
      // (where it thins out against the glass) are not stepped over.
      t += clamp(0.5 * above, 0.2 * stepLen, stepLen);
    }`;

export function traceMarchWGSL(rt: boolean): string {
  return /* wgsl */ `
    // The water march: air/water interfaces and the sand bed, up to the koi, the kelp or the glass.
    var t = 0.5 * stepLen;
    var tPrev = 0.0;
    var event = 0; // 1: water surface, 2: sand, 3: koi
    var nearBed = false;
${rt ? RT_MARCH : SW_MARCH}
    // (Passing close by the bed without landing on it: the pixel's other rays may meet it.)
    if (GLOBES_EDGES && nearBed && event != 2) { globesEdge |= 8u; }
    if (event == 1 || event == 2) {
      var a = tPrev;
      var b = t;
      for (var k = 0; k < 6; k++) {
        let m = 0.5 * (a + b);
        let q = p + dir * m;
        var past = false;
        if (event == 2) {
          past = globes_inSand(sandTex, sandSamp, q);
        } else {
          past = (globes_dens(densTex, densSamp, q, vol) > iso) != inWater;
        }
        if (past) { b = m; } else { a = m; }
      }
      t = 0.5 * (a + b);
    } else if (GLOBES_FOOD && foodHit.k >= 0) {
      event = 7;
      t = foodHit.t;
    } else if (GLOBES_KOI && kh.body < tWall) {
      event = 3;
      t = kh.body;
    } else if (GLOBES_KELP && kelpHit.prim >= 0) {
      event = 4;
      t = kelpHit.t;
    } else if (GLOBES_CLOWN && fishRow >= 0) {
      event = 6;
      t = fishT;
    } else if (GLOBES_REEF && reefHit.prim >= 0) {
      event = 5;
      t = reefHit.t;
    } else {
      t = tWall;
    }
    if (!GLOBES_KOI && koiVisible && !globesKoiNear) {
      globesKoiNear = globes_koiNear(poseTex, fieldTex, fieldSamp, p, dir, t);
    }
    // (The reef's first pass: near a clownfish, the second pass must draw the pixel.)
    if (GLOBES_REEF && !GLOBES_CLOWN && !globesKoiNear) {
      globesKoiNear = globes_clownNear(poseTex, fieldTex, fieldSamp, p, dir, t);
    }
`;
}
