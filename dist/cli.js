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
  const require3 = createRequire(path.join(fromDir, "package.json"));
  try {
    return require3.resolve(extendsVal);
  } catch {
    try {
      return require3.resolve(extendsVal + "/tsconfig.json");
    } catch {
      return require3.resolve(extendsVal + ".json");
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

// src/transform.ts
import { createRequire as createRequire2 } from "node:module";
function getRuntimeType(typeStr) {
  typeStr = typeStr.replace(/\s+/g, "");
  typeStr = typeStr.replace(/^readonly(?=[A-Za-z_$[{(])/, "");
  if (!typeStr || typeStr.includes("|") || typeStr.includes("&") || typeStr === "any" || typeStr === "unknown" || typeStr === "never") {
    return "Object";
  }
  if (typeStr === "void") {
    return "undefined";
  }
  if (typeStr.endsWith("[]")) {
    return 'typeof Array === "undefined" ? Object : Array';
  }
  const genericMatch = typeStr.match(/^([A-Za-z_$][\w$]*)<.*>$/);
  if (genericMatch) {
    const base = genericMatch[1];
    return `typeof ${base} === "undefined" ? Object : ${base}`;
  }
  const mapped = {
    "string": "String",
    "number": "Number",
    "boolean": "Boolean",
    "bigint": "BigInt",
    "symbol": "Symbol",
    "undefined": "undefined",
    "object": "Object",
    "function": "Function"
  };
  const lower = typeStr.toLowerCase();
  if (mapped[lower]) {
    const val = mapped[lower];
    if (val !== "undefined") {
      return `typeof ${val} === "undefined" ? Object : ${val}`;
    }
    return val;
  }
  if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(typeStr)) {
    return "Object";
  }
  const parts = typeStr.split(".");
  const checks = [];
  let current = parts[0];
  checks.push(`typeof ${current} === "undefined"`);
  for (let i = 1; i < parts.length; i++) {
    current += "." + parts[i];
    checks.push(`typeof ${current} === "undefined"`);
  }
  let result = current;
  for (let i = checks.length - 1; i >= 0; i--) {
    result = `${checks[i]} ? Object : (${result})`;
  }
  return result;
}
function splitTopLevel(input, delimiter) {
  const parts = [];
  let current = "";
  let depth = 0;
  let angleDepth = 0;
  let quote = "";
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quote) {
      current += char;
      if (char === "\\" && i + 1 < input.length) {
        current += input[++i];
      } else if (char === quote) {
        quote = "";
      }
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") depth--;
    else if (char === "<") angleDepth++;
    else if (char === ">" && input[i - 1] !== "=" && angleDepth > 0) angleDepth--;
    if (char === delimiter && depth === 0 && angleDepth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}
function getParamType(param) {
  const trimmed = param.trim();
  if (!trimmed) return "Object";
  let colon = -1;
  let depth = 0;
  let quote = "";
  for (let i = 0; i < trimmed.length; i++) {
    const char = trimmed[i];
    if (quote) {
      if (char === "\\") {
        i++;
        continue;
      }
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(" || char === "[" || char === "{" || char === "<") depth++;
    else if (char === ")" || char === "]" || char === "}" || char === ">") {
      if (depth > 0) depth--;
    } else if (char === ":" && depth === 0) {
      colon = i;
      break;
    }
  }
  if (colon === -1) return "Object";
  let typeStr = trimmed.slice(colon + 1).trim();
  depth = 0;
  quote = "";
  for (let i = 0; i < typeStr.length; i++) {
    const char = typeStr[i];
    if (quote) {
      if (char === "\\") {
        i++;
        continue;
      }
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(" || char === "[" || char === "{" || char === "<") depth++;
    else if (char === ")" || char === "]" || char === "}" || char === ">") {
      if (depth > 0) depth--;
    } else if (char === "=" && typeStr[i + 1] !== ">" && depth === 0) {
      typeStr = typeStr.slice(0, i).trim();
      break;
    }
  }
  return typeStr || "Object";
}
function braceDelta(line) {
  let delta = 0;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote) {
      if (char === "\\") {
        i++;
        continue;
      }
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "/" && line[i + 1] === "/") break;
    if (char === "{") delta++;
    else if (char === "}") delta--;
  }
  return delta;
}
function addMetadataDecorators(code) {
  const lines = code.split("\n");
  const newLines = [...lines];
  const insertions = [];
  let inClass = false;
  let classDepth = 0;
  let classDecoratorEnd = -1;
  let classIndent = "";
  let constructorParamTypes = [];
  let currentDecorators = [];
  const addClassMetadata = () => {
    insertions.push({
      line: classDecoratorEnd,
      content: [`${classIndent}@__metadata("design:paramtypes", [${constructorParamTypes.join(", ")}])`]
    });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimLine = line.trim();
    if (trimLine.startsWith("@")) {
      currentDecorators.push(i);
      continue;
    }
    if (/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+/.test(trimLine)) {
      inClass = true;
      constructorParamTypes = [];
      classIndent = line.match(/^\s*/)?.[0] || "";
      classDecoratorEnd = currentDecorators.length > 0 ? currentDecorators[currentDecorators.length - 1] + 1 : i;
      classDepth = braceDelta(line);
      currentDecorators = [];
      if (classDepth <= 0 && line.includes("{")) {
        addClassMetadata();
        inClass = false;
      }
      continue;
    }
    if (inClass) {
      classDepth += braceDelta(line);
      if (classDepth <= 0) {
        addClassMetadata();
        inClass = false;
        currentDecorators = [];
        continue;
      }
      const propMatch = trimLine.match(/^((?:public|private|protected|static|readonly)\s+)*(\w+)\s*:\s*([^;]+);$/);
      if (propMatch && !trimLine.includes("(")) {
        const typeStr = propMatch[3];
        const runtimeType = getRuntimeType(typeStr);
        const indent = line.match(/^\s*/)?.[0] || "";
        const metadataLine = `${indent}@__metadata("design:type", ${runtimeType})`;
        const insertLine = currentDecorators.length > 0 ? currentDecorators[currentDecorators.length - 1] + 1 : i;
        insertions.push({ line: insertLine, content: [metadataLine] });
        currentDecorators = [];
        continue;
      }
      const methodMatch = trimLine.match(/^((?:public|private|protected|static|async)\s+)*(\w+)\s*\(([^)]*)\)\s*:\s*([^ {;]+)(;| \{)?$/);
      if (methodMatch) {
        const paramsStr = methodMatch[3];
        const returnStr = methodMatch[4];
        const paramTypes = paramsStr ? splitTopLevel(paramsStr, ",").filter((p) => p.trim()).map((p) => getRuntimeType(getParamType(p))) : [];
        const runtimeReturn = getRuntimeType(returnStr);
        const indent = line.match(/^\s*/)?.[0] || "";
        const metas = [
          `${indent}@__metadata("design:type", Function)`,
          `${indent}@__metadata("design:paramtypes", [${paramTypes.join(", ")}])`,
          `${indent}@__metadata("design:returntype", ${runtimeReturn})`
        ];
        const insertLine = currentDecorators.length > 0 ? currentDecorators[currentDecorators.length - 1] + 1 : i;
        insertions.push({ line: insertLine, content: metas });
        currentDecorators = [];
        continue;
      }
      const ctorMatch = trimLine.match(/^(?:(public|private|protected)\s+)?constructor\s*\(\s*(.*?)\s*\)\s*(?:\{|$|;)/);
      if (ctorMatch) {
        const paramsStr = ctorMatch[2];
        constructorParamTypes = paramsStr ? splitTopLevel(paramsStr, ",").filter((p) => p.trim()).map((p) => getRuntimeType(getParamType(p))) : [];
        currentDecorators = [];
        continue;
      }
    }
    currentDecorators = [];
  }
  insertions.sort((a, b) => b.line - a.line);
  for (const ins of insertions) {
    newLines.splice(ins.line, 0, ...ins.content);
  }
  return newLines.join("\n");
}
function transformTypeScript(filePath, rawSource, esbuildLoader, config, format = "esm") {
  if (config.emitDecoratorMetadata) {
    rawSource = addMetadataDecorators(rawSource);
  }
  let banner = "";
  if (format === "esm" && !/\b(?:const|let|var|function|class)\s+require\b/.test(rawSource)) {
    banner += `import { createRequire } from 'module';
const require = createRequire(import.meta.url);
`;
  }
  if (config.emitDecoratorMetadata) {
    banner += metadataHelper;
  }
  const sourceCompilerOptions = config.compilerOptions || {};
  const compilerOptions = {
    experimentalDecorators: config.experimentalDecorators || config.emitDecoratorMetadata
  };
  for (const key of ["jsx", "jsxFactory", "jsxFragmentFactory", "jsxImportSource", "useDefineForClassFields", "verbatimModuleSyntax", "alwaysStrict"]) {
    if (sourceCompilerOptions[key] !== void 0) compilerOptions[key] = sourceCompilerOptions[key];
  }
  const { code } = transformSync(rawSource, {
    loader: esbuildLoader,
    format,
    target: `node${process.versions.node}`,
    sourcemap: "inline",
    sourcefile: filePath,
    banner,
    tsconfigRaw: { compilerOptions }
  });
  return code;
}
var require2, transformSync, metadataHelper;
var init_transform = __esm({
  "src/transform.ts"() {
    require2 = createRequire2(import.meta.url);
    ({ transformSync } = require2("esbuild"));
    metadataHelper = `
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
`;
  }
});

// src/cjs.ts
import * as fs2 from "node:fs";
import * as path2 from "node:path";
import Module from "node:module";
function getConfig(filePath) {
  const dir = path2.dirname(filePath);
  let config = configCache.get(dir);
  if (!config) {
    config = loadConfigForDir(dir);
    configCache.set(dir, config);
  }
  return config;
}
function isPathLike(request) {
  return request.startsWith(".") || request.startsWith("/") || request.startsWith("\\") || /^[a-zA-Z]:[\\/]/.test(request);
}
function installCommonJsHooks() {
  if (installed) return;
  installed = true;
  const moduleAny = Module;
  for (const extension of extensions) {
    moduleAny._extensions[extension] = (module, filename) => {
      const source = fs2.readFileSync(filename, "utf8");
      const loader = extension === ".tsx" ? "tsx" : "ts";
      const code = transformTypeScript(filename, source, loader, getConfig(filename), "cjs");
      module._compile(code, filename);
    };
  }
  const originalResolveFilename = moduleAny._resolveFilename;
  moduleAny._resolveFilename = function(request, parent, isMain, options) {
    try {
      return originalResolveFilename.call(this, request, parent, isMain, options);
    } catch (error) {
      if (error?.code !== "MODULE_NOT_FOUND" || typeof request !== "string" || !isPathLike(request)) {
        throw error;
      }
      const ext = path2.extname(request).toLowerCase();
      const replacements = mappedExtensions[ext];
      if (!replacements) throw error;
      const stem = request.slice(0, -ext.length);
      for (const replacement of replacements) {
        try {
          return originalResolveFilename.call(this, stem + replacement, parent, isMain, options);
        } catch {
        }
      }
      throw error;
    }
  };
}
var extensions, mappedExtensions, configCache, installed;
var init_cjs = __esm({
  "src/cjs.ts"() {
    init_config();
    init_transform();
    extensions = [".ts", ".tsx", ".mts", ".cts"];
    mappedExtensions = {
      ".js": [".ts", ".tsx"],
      ".jsx": [".tsx"],
      ".mjs": [".mts"],
      ".cjs": [".cts"]
    };
    configCache = /* @__PURE__ */ new Map();
    installed = false;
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
import * as path3 from "node:path";
import * as url from "node:url";
function registerLoader() {
  installCommonJsHooks();
  register(loaderUrl, import.meta.url, { data: tsArcConfig });
}
async function setArcTsConfig(directory) {
  tsArcConfig = loadConfigForDir(directory);
}
async function loadModule(scriptUrl) {
  const scriptPath = url.fileURLToPath(scriptUrl);
  await setArcTsConfig(path3.dirname(scriptPath));
  registerLoader();
  await import(scriptUrl);
}
var __filename, __dirname, loaderPath, loaderUrl, tsArcConfig;
var init_bin = __esm({
  "src/bin.ts"() {
    init_config();
    init_cjs();
    __filename = url.fileURLToPath(import.meta.url);
    __dirname = path3.dirname(__filename);
    loaderPath = path3.join(__dirname, "loader.js");
    loaderUrl = url.pathToFileURL(loaderPath).href;
    tsArcConfig = loadConfigForDir(process.cwd());
  }
});

// src/cli.ts
import * as path4 from "node:path";
import * as url2 from "node:url";
import * as child_process from "node:child_process";
var __filename2 = url2.fileURLToPath(import.meta.url);
var __dirname2 = path4.dirname(__filename2);
var CHILD_ENV_VAR = "TS_ARC_IS_CHILD";
if (process.env[CHILD_ENV_VAR] !== "1") {
  const script = process.argv[2];
  if (!script) {
    console.error("Usage: ts-arc <script.ts> [args...]");
    process.exit(1);
  }
  const loaderPath2 = path4.join(__dirname2, "loader.js");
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
  const scriptPath = path4.resolve(script);
  const scriptUrl = url2.pathToFileURL(scriptPath).href;
  process.argv = [process.argv[0], scriptPath, ...process.argv.slice(3)];
  const { loadModule: loadModule2 } = await Promise.resolve().then(() => (init_bin(), bin_exports));
  await loadModule2(scriptUrl);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
