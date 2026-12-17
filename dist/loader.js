#!/usr/bin/env node

// src/loader.ts
import * as fs3 from "node:fs";
import * as path3 from "node:path";
import * as url from "node:url";
import { createRequire as createRequire3 } from "node:module";
import { builtinModules } from "node:module";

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

// src/transform.ts
import * as fs2 from "node:fs";
import * as path2 from "node:path";
import { createRequire as createRequire2 } from "node:module";
var require2 = createRequire2(import.meta.url);
var { transformSync } = require2("esbuild");
function getPackageType(filePath) {
  let currentDir = path2.dirname(filePath);
  const root = path2.parse(currentDir).root;
  while (true) {
    const pkgPath = path2.join(currentDir, "package.json");
    if (fs2.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs2.readFileSync(pkgPath, "utf8"));
      return pkg.type === "module" ? "module" : "commonjs";
    }
    if (currentDir === root) break;
    currentDir = path2.dirname(currentDir);
  }
  return "commonjs";
}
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
function getTsFormat(filePath, config) {
  const ext = path2.extname(filePath).toLowerCase();
  if (ext === ".mts") return "module";
  if (ext === ".cts") return "commonjs";
  const moduleOption = typeof config.compilerOptions?.module === "string" ? config.compilerOptions.module.toUpperCase() : "";
  if (["COMMONJS", "UMD", "AMD", "SYSTEM"].includes(moduleOption)) return "commonjs";
  if (/^(ES|ES6|ES2015|ES2020|ES2022|ESNEXT|PRESERVE)/.test(moduleOption)) return "module";
  return getPackageType(filePath);
}
var metadataHelper = `
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
`;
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

// src/loader.ts
var fallbackConfig = createDefaultConfig();
var configCache = /* @__PURE__ */ new Map();
function initialize(data) {
  if (data && typeof data === "object" && data.paths && typeof data.emitDecoratorMetadata === "boolean") {
    fallbackConfig = data;
  } else {
    fallbackConfig = loadConfigForDir(process.cwd());
  }
  configCache.clear();
}
function getConfigForDir(dir) {
  const resolved = path3.resolve(dir);
  const cached = configCache.get(resolved);
  if (cached) return cached;
  let loaded = loadConfigForDir(resolved);
  if (!loaded.tsconfigDir) loaded = fallbackConfig;
  configCache.set(resolved, loaded);
  return loaded;
}
function getConfigForFile(filePath) {
  return getConfigForDir(path3.dirname(filePath));
}
function getPathsBase(cfg) {
  return cfg.baseUrl ?? cfg.tsconfigDir;
}
function sortedPathKeys(paths) {
  return Object.keys(paths).sort((a, b) => {
    const aStar = a.indexOf("*");
    const bStar = b.indexOf("*");
    if (aStar === -1 && bStar !== -1) return -1;
    if (aStar !== -1 && bStar === -1) return 1;
    const aPrefix = aStar === -1 ? a.length : aStar;
    const bPrefix = bStar === -1 ? b.length : bStar;
    return bPrefix - aPrefix;
  });
}
function matchPathPattern(key, specifier) {
  const starIndex = key.indexOf("*");
  if (starIndex === -1) return specifier === key ? "" : null;
  const prefix = key.slice(0, starIndex);
  const suffix = key.slice(starIndex + 1);
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return null;
  if (specifier.length < prefix.length + suffix.length) return null;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}
function mapPathTarget(target, capture, isWildcard) {
  return isWildcard ? target.replace(/\*/g, capture) : target;
}
function resolveLocalSync(baseDir, relativePath) {
  const fullPath = path3.resolve(baseDir, relativePath);
  const candidates = [fullPath];
  const ext = path3.extname(fullPath).toLowerCase();
  const mappedExtensions = {
    ".js": [".ts", ".tsx"],
    ".jsx": [".tsx"],
    ".mjs": [".mts"],
    ".cjs": [".cts"]
  };
  if (mappedExtensions[ext]) {
    const stem = fullPath.slice(0, -ext.length);
    for (const replacement of mappedExtensions[ext]) candidates.push(stem + replacement);
  }
  const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
  for (const extension of extensions) candidates.push(fullPath + extension);
  for (const extension of extensions) candidates.push(path3.join(fullPath, "index" + extension));
  for (const candidate of candidates) {
    if (fs3.existsSync(candidate) && fs3.statSync(candidate).isFile()) {
      return { url: url.pathToFileURL(candidate).href };
    }
  }
  throw Object.assign(new Error(`Cannot find module '${relativePath}'`), { code: "ERR_MODULE_NOT_FOUND" });
}
function resolveBareSync(specifier, parentPath) {
  const requireFromParent = createRequire3(path3.join(parentPath, "index.js"));
  try {
    const resolved = requireFromParent.resolve(specifier);
    if (resolved === specifier) {
      const bare = specifier.replace(/^node:/, "");
      if (builtinModules.includes(bare) || builtinModules.includes(`node:${bare}`)) return `node:${bare}`;
    }
    return url.pathToFileURL(resolved).href;
  } catch (e) {
    if (e.code === "MODULE_NOT_FOUND") {
      throw Object.assign(new Error(`Cannot find module '${specifier}'`), { code: "ERR_MODULE_NOT_FOUND" });
    }
    throw e;
  }
}
function getFormatSync(urlStr) {
  const urlObj = new URL(urlStr);
  if (urlObj.protocol === "node:") return "builtin";
  if (urlObj.protocol !== "file:") throw new Error(`Unsupported protocol: ${urlObj.protocol}`);
  const filePath = url.fileURLToPath(urlObj);
  const ext = path3.extname(filePath).toLowerCase();
  if (ext === ".wasm") return "wasm";
  if (ext === ".json") return "json";
  if (ext === ".node") return "addon";
  if (ext === ".mjs") return "module";
  if (ext === ".cjs") return "commonjs";
  if (ext !== ".js") throw new Error(`Unknown file extension: ${ext}`);
  return getPackageType(filePath);
}
function resolveCopycat(specifier) {
  const u = new URL(specifier);
  const real = u.searchParams.get("real");
  if (!real) {
    throw new Error("Copycat file URI is missing the `real` searchparam.");
  }
  const pretendPath = url.fileURLToPath(new URL(`file://${u.pathname}`));
  const out = new URL(url.pathToFileURL(pretendPath).href);
  out.searchParams.set("copycat", "true");
  out.searchParams.set("real", real);
  return out.href;
}
function resolvePathAlias(specifier, cfg) {
  const base = getPathsBase(cfg);
  if (!base) return null;
  const paths = cfg.paths || {};
  for (const key of sortedPathKeys(paths)) {
    const capture = matchPathPattern(key, specifier);
    if (capture === null) continue;
    const targets = paths[key];
    if (!Array.isArray(targets)) continue;
    const isWildcard = key.includes("*");
    for (const target of targets) {
      const mapped = mapPathTarget(target, capture, isWildcard);
      try {
        return resolveLocalSync(base, mapped);
      } catch (error) {
        if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
      }
    }
  }
  return null;
}
function isPathLike(specifier) {
  return specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("\\") || /^[a-zA-Z]:[\\/]/.test(specifier);
}
async function resolve3(specifier, context, nextResolve) {
  let parentPath = process.cwd();
  if (context.parentURL) {
    const parentUrl = new URL(context.parentURL);
    if (parentUrl.protocol === "file:") {
      parentPath = path3.dirname(url.fileURLToPath(parentUrl));
    } else if (parentUrl.protocol === "copycat:") {
      parentPath = path3.dirname(parentUrl.pathname);
    }
  }
  if (specifier.startsWith("copycat://")) {
    return { url: resolveCopycat(specifier), shortCircuit: true };
  }
  if (specifier.startsWith("file://")) {
    const fileUrl = new URL(specifier);
    const filePath = url.fileURLToPath(fileUrl);
    const resolved = resolveLocalSync(path3.dirname(filePath), path3.basename(filePath));
    const out = new URL(resolved.url);
    out.search = fileUrl.search;
    out.hash = fileUrl.hash;
    return { url: out.href, shortCircuit: true };
  }
  if (isPathLike(specifier)) {
    const resolved = resolveLocalSync(parentPath, specifier);
    return { ...resolved, shortCircuit: true };
  }
  const cfg = getConfigForDir(parentPath);
  const aliased = resolvePathAlias(specifier, cfg);
  if (aliased) return { ...aliased, shortCircuit: true };
  if (cfg.baseUrl) {
    try {
      const resolved = resolveLocalSync(cfg.baseUrl, specifier);
      return { ...resolved, shortCircuit: true };
    } catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    }
  }
  return nextResolve(specifier, context);
}
async function load(urlStr, context, nextLoad) {
  const u = new URL(urlStr);
  if (u.protocol !== "file:" && u.protocol !== "node:") {
    return nextLoad(urlStr, context);
  }
  return loadSync(urlStr, context, () => {
    throw new Error("Chaining not supported");
  });
}
function loadTypeScript(filePath, ext) {
  const config = getConfigForFile(filePath);
  const tsFormat = getTsFormat(filePath, config);
  const esbuildFormat = tsFormat === "module" ? "esm" : "cjs";
  const loader = ext === ".tsx" ? "tsx" : "ts";
  const source = fs3.readFileSync(filePath, "utf8");
  const code = transformTypeScript(filePath, source, loader, config, esbuildFormat);
  return { format: tsFormat, source: code, shortCircuit: true };
}
function loadSync(urlStr, context, _nextLoadSync) {
  const u = new URL(urlStr);
  if (u.searchParams.get("copycat") === "true") {
    const realPath = u.searchParams.get("real");
    if (!realPath) {
      throw new Error("Copycat file URI is missing the `real` searchparam.");
    }
    const ext = path3.extname(realPath).toLowerCase();
    if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") {
      return loadTypeScript(realPath, ext);
    }
    const format = ext === ".json" ? "json" : ext === ".wasm" ? "wasm" : ext === ".mjs" ? "module" : ext === ".cjs" ? "commonjs" : ext === ".js" ? getPackageType(realPath) : "module";
    return {
      format,
      source: fs3.readFileSync(realPath),
      shortCircuit: true
    };
  }
  if (u.protocol === "file:") {
    const filePath = url.fileURLToPath(u);
    const ext = path3.extname(filePath).toLowerCase();
    if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") {
      return loadTypeScript(filePath, ext);
    }
    const format = getFormatSync(urlStr);
    const source = format === "builtin" ? void 0 : fs3.readFileSync(filePath);
    return { format, source, shortCircuit: true };
  }
  return { format: getFormatSync(urlStr), source: void 0, shortCircuit: true };
}
function resolveSync(specifier, context) {
  let parentPath = process.cwd();
  if (context.parentURL) {
    const parentUrl = new URL(context.parentURL);
    if (parentUrl.protocol === "file:") {
      parentPath = path3.dirname(url.fileURLToPath(parentUrl));
    } else if (parentUrl.protocol === "copycat:") {
      parentPath = path3.dirname(parentUrl.pathname);
    }
  }
  if (specifier.startsWith("copycat://")) {
    return { url: resolveCopycat(specifier), shortCircuit: true };
  }
  if (specifier.startsWith("file://")) {
    const fileUrl = new URL(specifier);
    const filePath = url.fileURLToPath(fileUrl);
    const resolved = resolveLocalSync(path3.dirname(filePath), path3.basename(filePath));
    const out = new URL(resolved.url);
    out.search = fileUrl.search;
    out.hash = fileUrl.hash;
    return { url: out.href, shortCircuit: true };
  }
  if (isPathLike(specifier)) {
    const resolved = resolveLocalSync(parentPath, specifier);
    return { ...resolved, shortCircuit: true };
  }
  const cfg = getConfigForDir(parentPath);
  const aliased = resolvePathAlias(specifier, cfg);
  if (aliased) return { ...aliased, shortCircuit: true };
  if (cfg.baseUrl) {
    try {
      const resolved = resolveLocalSync(cfg.baseUrl, specifier);
      return { ...resolved, shortCircuit: true };
    } catch (e) {
      if (e.code !== "ERR_MODULE_NOT_FOUND") throw e;
    }
  }
  const resolvedUrl = resolveBareSync(specifier, parentPath);
  return { url: resolvedUrl, shortCircuit: true };
}
export {
  initialize,
  load,
  loadSync,
  resolve3 as resolve,
  resolveSync
};
