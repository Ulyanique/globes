// Outer glass, inner glass wall, sand-at-glass, and entry drop lens WGSL snippet for globes_trace.

export const TRACE_ENTRY_WGSL = /* wgsl */ `
  let hitO = globes_sphere(ro, rd, GLOBES_R_OUT);
  if (hitO.x <= 0.0) {
    // (Kelp globe: just past the rim, the pixel's other rays may meet the glass.)
    if (GLOBES_EDGES) {
      let b = dot(ro, rd);
      if (sqrt(max(dot(ro, ro) - b * b, 0.0)) - GLOBES_R_OUT < 3.0 * lit.z * abs(b)) { globesEdge |= 1u; }
    }
    return globes_bg(bgTex, bgSamp, ro, rd);
  }

  var col = vec3f(0.0);
  var thr = vec3f(1.0);

  // Outer glass surface.
  var p = ro + rd * hitO.x;
  let nO = normalize(p);
  if (GLOBES_EDGES && -dot(rd, nO) < 0.3) { globesEdge |= 1u; } // (towards the rim)
  let F0 = globes_fresnel(clamp(-dot(rd, nO), 0.0, 1.0), 1.0, GLOBES_IOR_GLASS);
  col += F0 * globes_bg(bgTex, bgSamp, p, reflect(rd, nO));
  thr *= 1.0 - F0;
  var dir = refract(rd, nO, 1.0 / GLOBES_IOR_GLASS);
  if (dot(dir, dir) < 0.5) { dir = rd; }

  // Through the glass wall. Rays near the rim never reach the cavity.
  let hitI = globes_sphere(p, dir, GLOBES_R_IN);
  if (hitI.x <= 0.0) {
    globesEdge |= 1u;
    let tOut = globes_sphere(p, dir, GLOBES_R_OUT).y;
    thr *= exp(-GLOBES_GLASS_ABS * tOut);
    col += thr * globes_exitGlass(p + dir * tOut, dir, bgTex, bgSamp);
    return col;
  }
  thr *= exp(-GLOBES_GLASS_ABS * hitI.x);
  p = p + dir * hitI.x;
  var pathLen = hitO.x + hitI.x; // camera to here, for the motes' pixel footprint

  // Sand pressed against the glass: we see the side of the sand layer.
  let nI = normalize(p);
  if (globes_sandAgainstGlass(sandTex, sandSamp, p)) {
    // (Kelp globe: near the line where the sand leaves the glass, the pixel's other rays may see
    // past it.)
    if (GLOBES_EDGES) {
      let hr = length(p.xz);
      let k = 1.0 - min(0.02, 0.5 * hr) / max(hr, 1e-5);
      if (globes_sandTop(sandTex, sandSamp, vec3f(p.x * k, p.y, p.z * k)) - p.y < 4.0 * lit.z * pathLen) { globesEdge |= 8u; }
    }
    col += thr * globes_sandAtGlass(p, rot);
    return col;
  }

  // Into the cavity: water below the line, air above.
  // (The lift at the glass itself: the water meets the glass at the top of its meniscus.)
  var inWater = globes_densRaw(densTex, densSamp, p - nI * probe - vec3f(0.0, globes_meniscus(p).x, 0.0), vol) > iso;
  var nMed = select(1.0, GLOBES_IOR_WATER, inWater);
  // A drop on the glass here (above the water: the splash's): the ray passes into its water and
  // out through its cap into the air, bent as by a lens.
  var drop = GlobesDrop(vec3f(0.0), vec3f(0.0), 0.0, 1.0, 0.0, 0.0, 1e9);
  if (!inWater) {
    drop = globes_dropAt(dropTex, rot, p);
    if (GLOBES_EDGES && abs(drop.edge) < 2.0 * lit.z * pathLen) { globesEdge |= 128u; }
  }
  if (drop.w > 0.0) {
    let FW = globes_fresnel(clamp(-dot(dir, nI), 0.0, 1.0), GLOBES_IOR_GLASS, GLOBES_IOR_WATER);
    col += thr * FW * globes_bg(bgTex, bgSamp, p, reflect(dir, nI));
    thr *= 1.0 - FW;
    let lens = globes_dropOut(drop, rot, p, refract(dir, nI, GLOBES_IOR_GLASS / GLOBES_IOR_WATER));
    if (lens.F >= 1.0) {
      // (Towards its edge the surface turns the ray back, out through the glass: the room behind
      // us, dimmed.)
      col += thr * 0.8 * globes_bg(bgTex, bgSamp, p, lens.dir);
      return col;
    }
    col += thr * lens.F * globes_bg(bgTex, bgSamp, p, reflect(dir, nI));
    thr *= 1.0 - lens.F;
    p = lens.p;
    dir = lens.dir;
  } else {
    let inDir = refract(dir, nI, GLOBES_IOR_GLASS / nMed);
    if (dot(inDir, inDir) < 0.5) {
      // Total internal reflection inside the wall: the ray skims round the shell.
      globesEdge |= 1u;
      let rdir = reflect(dir, nI);
      let tOut = globes_sphere(p, rdir, GLOBES_R_OUT).y;
      thr *= exp(-GLOBES_GLASS_ABS * tOut);
      col += thr * globes_exitGlass(p + rdir * tOut, rdir, bgTex, bgSamp);
      return col;
    }
    let FI = globes_fresnel(clamp(-dot(dir, nI), 0.0, 1.0), GLOBES_IOR_GLASS, nMed);
    col += thr * FI * globes_bg(bgTex, bgSamp, p, reflect(dir, nI));
    thr *= 1.0 - FI;
    dir = inDir;
  }
`;
