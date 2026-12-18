import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, it } from 'node:test';

const SRC_ROOT = resolve('src');

function collectTsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) out.push(full);
  }
  return out.sort();
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function hasRuntimeSpecifier(clause) {
  const braced = clause.match(/\{([\s\S]*?)\}/);
  if (!braced) return true;
  const parts = braced[1].split(',').map((s) => s.trim()).filter(Boolean);
  const rest = clause.replace(braced[0], '').replace(/,/g, '').trim();
  if (rest.length > 0) return true;
  return parts.some((part) => !/^type\s+/.test(part));
}

function extractRuntimeImports(filePath) {
  const code = stripComments(readFileSync(filePath, 'utf8'));
  const specs = [];
  const importRe = /\bimport\s+(?!type\b)([^;]*?)\s+from\s+['"](\.[^'"]+)['"]/g;
  const exportRe = /\bexport\s+(?!type\b)([^;]*?)\s+from\s+['"](\.[^'"]+)['"]/g;
  for (const re of [importRe, exportRe]) {
    let m;
    while ((m = re.exec(code)) !== null) {
      if (hasRuntimeSpecifier(m[1])) specs.push(m[2]);
    }
  }
  const sideEffectRe = /\bimport\s+['"](\.[^'"]+)['"]/g;
  let s;
  while ((s = sideEffectRe.exec(code)) !== null) specs.push(s[1]);
  return specs;
}

function resolveImport(fromFile, spec) {
  const base = resolve(dirname(fromFile), spec.split('?')[0]);
  for (const cand of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(cand) && statSync(cand).isFile() && cand.endsWith('.ts')) return cand;
  }
  return null;
}

describe('module architecture invariants', () => {
  it('has zero circular runtime imports across src/**/*.ts', () => {
    const files = collectTsFiles(SRC_ROOT);
    const graph = new Map();
    for (const file of files) {
      const deps = [];
      for (const spec of extractRuntimeImports(file)) {
        const target = resolveImport(file, spec);
        if (target) deps.push(target);
      }
      graph.set(file, [...new Set(deps)]);
    }

    const state = new Map(); // 0=unvisited, 1=visiting, 2=done
    const stack = [];
    const cycles = [];

    function visit(node) {
      state.set(node, 1);
      stack.push(node);
      for (const next of graph.get(node) ?? []) {
        const st = state.get(next) ?? 0;
        if (st === 1) {
          const idx = stack.indexOf(next);
          cycles.push([...stack.slice(idx), next].map((p) => relative(process.cwd(), p)).join(' -> '));
        } else if (st === 0) {
          visit(next);
        }
      }
      stack.pop();
      state.set(node, 2);
    }

    for (const file of files) {
      if ((state.get(file) ?? 0) === 0) visit(file);
    }

    assert.deepEqual(cycles, [], `circular runtime imports found:\n${cycles.join('\n')}`);
  });

  it('keeps every src/**/*.ts file under 250 lines', () => {
    const files = collectTsFiles(SRC_ROOT);
    const oversized = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const lines = text.length === 0 ? 0 : text.replace(/\n$/, '').split('\n').length;
      if (lines >= 250) oversized.push(`${relative(process.cwd(), file)} (${lines})`);
    }
    assert.deepEqual(oversized, [], `oversized src files:\n${oversized.join('\n')}`);
  });

  it('contains no explicit any, @ts-ignore, or @ts-expect-error in src/**/*.ts', () => {
    const hits = [];
    const forbidden = /:\s*any\b|\bas\s+any\b|@ts-ignore|@ts-expect-error/;
    for (const file of collectTsFiles(SRC_ROOT)) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (forbidden.test(line)) hits.push(`${relative(process.cwd(), file)}:${i + 1}`);
      });
    }
    assert.deepEqual(hits, [], `forbidden TS escapes:\n${hits.join('\n')}`);
  });

  it('keeps every sim WGSL file balanced and referenced by src/', () => {
    const wgslDir = join(SRC_ROOT, 'sim', 'shaders');
    const wgslFiles = readdirSync(wgslDir).filter((f) => f.endsWith('.wgsl')).sort();
    const sources = collectTsFiles(SRC_ROOT).map((f) => readFileSync(f, 'utf8'));
    const issues = [];
    for (const name of wgslFiles) {
      const text = readFileSync(join(wgslDir, name), 'utf8');
      let depth = 0;
      for (const ch of text) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        if (depth < 0) break;
      }
      if (depth !== 0) issues.push(`${name}: unbalanced braces (${depth})`);
      if (!sources.some((s) => s.includes(name))) issues.push(`${name}: unreferenced in src/`);
    }
    assert.deepEqual(issues, [], `WGSL issues:\n${issues.join('\n')}`);
  });
});
