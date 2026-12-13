const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Charge le vrai code TypeScript, en remplaçant seulement les frontières natives/réseau.
function createLoader(mocks = {}, globals = {}) {
  const modules = new Map();
  function load(file) {
    file = path.resolve(file);
    if (modules.has(file)) return modules.get(file).exports;
    if (file.endsWith('.json')) return JSON.parse(fs.readFileSync(file, 'utf8'));
    const module = { exports: {} };
    modules.set(file, module);
    const localRequire = name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (!name.startsWith('.')) return require(name);
      const base = path.resolve(path.dirname(file), name);
      const target = [base, `${base}.ts`, `${base}.tsx`, `${base}.json`].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (!target) throw Error(`Module introuvable: ${name}`);
      if (Object.hasOwn(mocks, target)) return mocks[target];
      return load(target);
    };
    const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React, esModuleInterop: true },
      fileName: file,
    }).outputText;
    new Function('require', 'module', 'exports', ...Object.keys(globals), compiled)(
      localRequire, module, module.exports, ...Object.values(globals));
    return module.exports;
  }
  return load;
}

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: async key => data.get(key) ?? null,
    setItem: async (key, value) => { data.set(key, value); },
    removeItem: async key => { data.delete(key); },
    multiSet: async entries => { entries.forEach(([k, v]) => data.set(k, v)); },
    multiRemove: async keys => { keys.forEach(k => data.delete(k)); },
  };
}

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

module.exports = { createLoader, memoryStorage, deferred };
