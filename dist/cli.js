#!/usr/bin/env node
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/config.ts
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
function createDefaultConfig() {
  return {
    baseUrl: null,
    paths: {},
    tsconfigDir: null,
    emitDecoratorMetadata: false,
    experimentalDecorators: false,
    compilerOptions: {}
  };
}
function copyString(input, start) {
  let i = start + 1;
  while (i < input.length) {
    const char = input[i];
    if (char === "\\") {
      i += 2;
      continue;
    }
    i++;
    if (char === '"') break;
  }
  return i;
}
function stripJsonComments(input) {
  let output = "";
  let i = 0;
  while (i < input.length) {
    const char = input[i];
    if (char === '"') {
      const end = copyString(input, i);
      output += input.slice(i, end);
      i = end;
      continue;
    }
    if (char === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") i++;
      continue;
    }
    if (char === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    output += char;
    i++;
  }
  const result = [];
  i = 0;
  while (i < output.length) {
    const char = output[i];
    if (char === '"') {
      const end = copyString(output, i);
      result.push(output.slice(i, end));
      i = end;
      continue;
    }
    if (char === ",") {
      let j = i + 1;
      while (j < output.length && /\s/.test(output[j])) j++;
      if (output[j] === "}" || output[j] === "]") {
        i++;
        continue;
      }
    }
    result.push(char);
    i++;
  }
  return result.join("");
}
function rebaseCompilerOptions(compilerOptions, baseDir, childDir) {
  if (baseDir === childDir) return compilerOptions;
  const rebased = { ...compilerOptions };
  const hasBaseUrl = typeof rebased.baseUrl === "string";
  const pathKeys = ["outDir", "rootDir", "baseUrl", "declarationDir", "tsBuildInfoFile"];
  for (const key of pathKeys) {
    if (typeof rebased[key] === "string" && !path.isAbsolute(rebased[key])) {
      rebased[key] = path.relative(childDir, path.resolve(baseDir, rebased[key])) || ".";
    }
  }
  for (const key of ["typeRoots", "rootDirs"]) {
    if (Array.isArray(rebased[key])) {
      rebased[key] = rebased[key].map(
        (p) => path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || "."
      );
    }
  }
  if (!hasBaseUrl && rebased.paths && typeof rebased.paths === "object") {
    const paths = {};
    for (const [alias, mappings] of Object.entries(rebased.paths)) {
      paths[alias] = Array.isArray(mappings) ? mappings.map((p) => path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || ".") : mappings;
    }
    rebased.paths = paths;
  }
  return rebased;
}
function resolveExtends(extendsVal, fromDir) {
  if (extendsVal.startsWith("./") || extendsVal.startsWith("../") || path.isAbsolute(extendsVal)) {
    const resolved = path.resolve(fromDir, extendsVal);
    return resolved.endsWith(".json") ? resolved : resolved + ".json";
  }
  const require2 = createRequire(path.join(fromDir, "package.json"));
  try {
    return require2.resolve(extendsVal);
  } catch {
    try {
      return require2.resolve(extendsVal + "/tsconfig.json");
    } catch {
      return require2.resolve(extendsVal + ".json");
    }
  }
}
function mergeConfigs(base, child) {
  const merged = { ...base, ...child };
  merged.compilerOptions = {
    ...base.compilerOptions || {},
    ...child.compilerOptions || {}
  };
  delete merged.extends;
  return merged;
}
function loadConfigInner(filePath, seen) {
  const resolved = path.resolve(filePath);
  if (seen.has(resolved)) {
    throw new Error(`Circular tsconfig extends detected: ${resolved}`);
  }
  seen.add(resolved);
  const content = fs.readFileSync(resolved, "utf8").replace(/^\uFEFF/, "");
  const config = JSON.parse(stripJsonComments(content));
  if (!config || typeof config !== "object" || !config.extends) return config || {};
  const extendsList = Array.isArray(config.extends) ? config.extends : [config.extends];
  const configDir = path.dirname(resolved);
  let base = {};
  for (const extendsVal of extendsList) {
    if (typeof extendsVal !== "string") continue;
    const extendsPath = resolveExtends(extendsVal, configDir);
    const extendsDir = path.dirname(extendsPath);
    const baseConfig = loadConfigInner(extendsPath, new Set(seen));
    if (baseConfig.compilerOptions && typeof baseConfig.compilerOptions === "object") {
      baseConfig.compilerOptions = rebaseCompilerOptions(baseConfig.compilerOptions, extendsDir, configDir);
    }
    base = mergeConfigs(base, baseConfig);
  }
  return mergeConfigs(base, config);
}
function loadConfig(filePath) {
  return loadConfigInner(filePath, /* @__PURE__ */ new Set());
}
function findTsConfig(dir) {
  let current = path.resolve(dir);
  const root = path.parse(current).root;
  while (true) {
    const tsconfigPath = path.join(current, "tsconfig.json");
    if (fs.existsSync(tsconfigPath)) return tsconfigPath;
    if (current === root) return null;
    current = path.dirname(current);
  }
}
function loadConfigForDir(dir) {
  const tsconfigPath = findTsConfig(dir);
  const result = createDefaultConfig();
  if (!tsconfigPath) return result;
  const merged = loadConfig(tsconfigPath);
  const compilerOptions = merged.compilerOptions || {};
  const tsconfigDir = path.dirname(tsconfigPath);
  result.baseUrl = typeof compilerOptions.baseUrl === "string" ? path.resolve(tsconfigDir, compilerOptions.baseUrl) : null;
  result.paths = compilerOptions.paths || {};
  result.tsconfigDir = tsconfigDir;
  result.emitDecoratorMetadata = !!compilerOptions.emitDecoratorMetadata;
  result.experimentalDecorators = !!compilerOptions.experimentalDecorators;
  result.compilerOptions = compilerOptions;
  return result;
}
var init_config = __esm({
  "src/config.ts"() {
  }
});

// src/bin.ts
var bin_exports = {};
__export(bin_exports, {
  loadModule: () => loadModule,
  registerLoader: () => registerLoader,
  setArcTsConfig: () => setArcTsConfig
});
import { register } from "node:module";
import * as path2 from "node:path";
import * as url from "node:url";
function registerLoader() {
  register(loaderUrl, import.meta.url, { data: tsArcConfig });
}
async function setArcTsConfig(directory) {
  tsArcConfig = loadConfigForDir(directory);
}
async function loadModule(scriptUrl) {
  const scriptPath = url.fileURLToPath(scriptUrl);
  await setArcTsConfig(path2.dirname(scriptPath));
  registerLoader();
  await import(scriptUrl);
}
var __filename, __dirname, loaderPath, loaderUrl, tsArcConfig;
var init_bin = __esm({
  "src/bin.ts"() {
    init_config();
    __filename = url.fileURLToPath(import.meta.url);
    __dirname = path2.dirname(__filename);
    loaderPath = path2.join(__dirname, "loader.js");
    loaderUrl = url.pathToFileURL(loaderPath).href;
    tsArcConfig = loadConfigForDir(process.cwd());
  }
});

// src/cli.ts
import * as path3 from "node:path";
import * as url2 from "node:url";
import * as child_process from "node:child_process";
var __filename2 = url2.fileURLToPath(import.meta.url);
var __dirname2 = path3.dirname(__filename2);
var CHILD_ENV_VAR = "TS_ARC_IS_CHILD";
if (process.env[CHILD_ENV_VAR] !== "1") {
  const script = process.argv[2];
  if (!script) {
    console.error("Usage: ts-arc <script.ts> [args...]");
    process.exit(1);
  }
  const loaderPath2 = path3.join(__dirname2, "loader.js");
  const loaderUrl2 = url2.pathToFileURL(loaderPath2).href;
  let childExecArgv = [...process.execArgv];
  const enableSourceMapsFlag = "--enable-source-maps";
  if (!childExecArgv.includes(enableSourceMapsFlag)) {
    childExecArgv.unshift(enableSourceMapsFlag);
  }
  const childEnv = {
    ...process.env,
    [CHILD_ENV_VAR]: "1"
  };
  const spawnArgs = [
    ...childExecArgv,
    __filename2,
    script,
    ...process.argv.slice(3)
  ];
  const result = child_process.spawnSync(
    process.execPath,
    spawnArgs,
    {
      stdio: "inherit",
      env: childEnv
    }
  );
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  if (result.signal) {
    process.kill(process.pid, result.signal);
  }
  process.exit(result.status ?? 0);
}
(async () => {
  const script = process.argv[2];
  if (!script) {
    console.error("Usage: ts-arc <script.ts> [args...]");
    process.exit(1);
  }
  const scriptPath = path3.resolve(script);
  const scriptUrl = url2.pathToFileURL(scriptPath).href;
  process.argv = [process.argv[0], scriptPath, ...process.argv.slice(3)];
  const { loadModule: loadModule2 } = await Promise.resolve().then(() => (init_bin(), bin_exports));
  await loadModule2(scriptUrl);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
