/* C++ compiler worker: runs Clang (WebAssembly) entirely in the browser. */
const SHIM = ['algorithm','array','bitset','cassert','cctype','climits','cmath','complex','cstdint','cstdio','cstdlib','cstring','ctime','deque',
  'functional','iomanip','iostream','iterator','limits','list','map','memory','numeric','queue','random','set','sstream','stack','string',
  'tuple','unordered_map','unordered_set','utility','vector','chrono','fstream','cfloat','optional','variant','string_view'].map(h => '#include <' + h + '>').join('\n') + '\n';
let runClang = null, base = '';
const dec = new TextDecoder();

self.onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.cmd === 'init') { await init(d.base); self.postMessage({type: 'inited'}); }
    else if (d.cmd === 'compile') await compile(d);
  } catch (err) { self.postMessage({type: 'fatal', id: d.id, error: String((err && err.message) || err)}); }
};

async function init(b) {
  base = b;
  const realFetch = self.fetch.bind(self);
  const man = await (await realFetch(base + 'clang/data/manifest.json')).json();
  let total = 0, loaded = 0, last = 0;
  Object.values(man).forEach(a => a.parts.forEach(p => total += p.size));
  self.fetch = async (input, init) => {
    const url = String(input && input.url ? input.url : input);
    const name = url.split('?')[0].split('/').pop();
    const a = man[name];
    if (!a) return realFetch(input, init);
    const bufs = [];
    for (const p of a.parts) {
      const r = await realFetch(base + 'clang/data/' + p.name);
      if (!r.ok) throw new Error('Could not download ' + p.name + ' (' + r.status + ')');
      const rd = r.body.getReader();
      for (;;) {
        const {done, value} = await rd.read();
        if (done) break;
        bufs.push(value); loaded += value.length;
        if (Date.now() - last > 200) { last = Date.now(); self.postMessage({type: 'progress', pct: Math.min(99, Math.round(100 * loaded / total))}); }
      }
    }
    return new Response(new Blob(bufs).stream().pipeThrough(new DecompressionStream('gzip')), {headers: {'content-type': a.type}});
  };
  ({runClang} = await import(base + 'clang/bundle.js'));
  /* warm-up compile so the first student run is faster */
  try { await compileOnce('#include <bits/stdc++.h>\nint main(){std::cout<<1;}', 1); } catch (x) {}
}

async function compileOnce(code, opt) {
  let err = '';
  const files = {'main.cpp': code, inc: {bits: {'stdc++.h': SHIM}}};
  try {
    const out = await runClang(['clang++', '-std=c++17', opt === 1 ? '-O1' : '-O2', '-fno-exceptions', '-w', '-Iinc', 'main.cpp', '-o', 'main.wasm',
      '-Wl,-z,stack-size=16777216'], files, {stderr: (b) => { if (b) err += dec.decode(b, {stream: true}); }});
    return {ok: true, wasm: out['main.wasm']};
  } catch (e) {
    return {ok: false, error: (err || String((e && e.message) || e)).replace(/\/tmp\/[A-Za-z0-9_.-]+/g, 'main')};
  }
}

async function compile(d) {
  const r = await compileOnce(d.code, 2);
  if (r.ok) self.postMessage({type: 'compiled', id: d.id, wasm: r.wasm}, [r.wasm.buffer]);
  else self.postMessage({type: 'compile-error', id: d.id, error: r.error});
}
