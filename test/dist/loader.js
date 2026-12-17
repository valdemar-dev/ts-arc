var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// src/loader.ts
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// src/resolve.ts
import {
  dirname,
  extname,
  join,
  relative,
  resolve
} from "node:path";
import { existsSync, statSync } from "node:fs";
import { equal, ok } from "node:assert/strict";

// src/const.ts
var stringChars = `"'\``;
var stringRegex = new RegExp(`^([${stringChars}])([^$]+)\\1$`);
var relativePathRegex = /^\.{1,2}(\/|$)/;

// src/resolve.ts
var safeStat = (path2) => {
  try {
    return statSync(path2);
  } catch {
  }
};
var cleanRelPath = (path2) => (!path2.startsWith(".") ? `./` + path2 : path2).replaceAll("\\", "/");
function resolveImportPath(options) {
  equal(typeof options.importPath, "string", "importPath must be a string");
  options.tsConfigPaths !== void 0 && equal(typeof options.tsConfigPaths, "object", "tsConfigPaths must be an Object");
  options.rootDir !== void 0 && equal(typeof options.rootDir, "string", "rootDir must be a string");
  options.inputExtension !== void 0 && equal(typeof options.inputExtension, "string", "inputExtension must be a string");
  options.outputExtension !== void 0 && equal(typeof options.outputExtension, "string", "outputExtension must be a string");
  options.pathCache !== void 0 && ok(options.pathCache instanceof Map, "pathCache must be a map");
  const filePath = options.filePath;
  const importPath = options.importPath;
  const parentDir = filePath ? dirname(filePath) : "";
  const isRelative = relativePathRegex.test(importPath);
  const rootDir = options.rootDir ?? process.cwd();
  const importerExt = filePath ? extname(filePath) : ".ts";
  const inputExt = options.inputExtension ?? importerExt;
  const outputExt = options.outputExtension ?? importerExt;
  let resolvedFilePath = options.pathCache?.get(importPath);
  if (!resolvedFilePath && !isRelative && options.tsConfigPaths) {
    for (const k in options.tsConfigPaths) {
      const isDynamicPath = k.endsWith("/*");
      const prefixPath = isDynamicPath ? k.slice(0, -2) : k;
      if (k === importPath || isDynamicPath && importPath.startsWith(prefixPath + "/")) {
        const rest = importPath.slice(prefixPath.length + 1);
        let resolved;
        const paths = options.tsConfigPaths[k];
        ok(paths instanceof Array, `tsconfigPaths['${k}'] must be an array of string`);
        for (let j = 0; j < paths.length; j++) {
          const path2 = paths[j];
          equal(typeof path2, "string", `tsconfigPaths['${k}'][${j}] must be a string`);
          const tryImportPath = path2.replace(/\/\*$/, "/" + rest);
          const joinedPath = resolve(rootDir, tryImportPath);
          if (existsSync(joinedPath)) {
            resolved = joinedPath;
            break;
          } else {
            const secondStat = safeStat(joinedPath + inputExt);
            if (secondStat?.isFile()) {
              resolved = joinedPath + inputExt;
              break;
            }
          }
        }
        if (resolved) {
          resolvedFilePath = resolved;
          break;
        }
      }
    }
  }
  const resultingPath = resolvedFilePath ?? join(parentDir, importPath);
  const resultingExt = extname(resultingPath);
  const cleanImportStat = safeStat(resultingPath);
  const result = {
    inputExtension: inputExt,
    outputExtension: outputExt,
    isIndexFile: false,
    resolvedInput: resultingPath,
    resolvedOutput: importPath,
    pathCache: options.pathCache
  };
  switch (true) {
    // Folder / Clean file import
    case cleanImportStat !== void 0: {
      if (cleanImportStat.isFile()) {
        const rel = cleanRelPath(
          relative(parentDir, resultingPath)
        ).slice(
          0,
          -resultingExt.length
        ) + outputExt;
        options.pathCache?.set(importPath, resultingPath);
        result.resolvedOutput = rel;
        break;
      }
      const indexFile = join(resultingPath, "index" + inputExt);
      if (existsSync(indexFile)) {
        const joined = join(resultingPath, "index" + outputExt);
        const rel = cleanRelPath(relative(
          parentDir,
          joined
        ));
        options.pathCache?.set(importPath, joined);
        result.resolvedInput = indexFile;
        result.resolvedOutput = rel;
        result.isIndexFile = true;
        break;
      }
    }
    // File import without extension
    case existsSync(resultingPath + inputExt): {
      const rel = cleanRelPath(
        relative(parentDir, resultingPath) + outputExt
      );
      options.pathCache?.set(importPath, resultingPath + outputExt);
      result.resolvedInput = resultingPath + inputExt;
      result.resolvedOutput = rel;
      break;
    }
  }
  return result;
}

// src/tsconfig.ts
import * as fs from "fs";
import * as path from "path";
function sanitiseJson(input) {
  let out = "";
  let i = 0;
  const len = input.length;
  while (i < len) {
    if (input[i] === '"') {
      out += '"';
      i++;
      while (i < len) {
        const ch = input[i];
        if (ch === "\\") {
          out += ch + (input[i + 1] ?? "");
          i += 2;
        } else if (ch === '"') {
          out += '"';
          i++;
          break;
        } else {
          out += ch;
          i++;
        }
      }
      continue;
    }
    if (input[i] === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < len && input[i] !== "\n") i++;
      continue;
    }
    if (input[i] === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < len) {
        if (input[i] === "*" && input[i + 1] === "/") {
          i += 2;
          break;
        }
        i++;
      }
      continue;
    }
    out += input[i];
    i++;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}
function resolveExtends(extendsVal, fromDir) {
  if (extendsVal.startsWith("./") || extendsVal.startsWith("../")) {
    const p = path.resolve(fromDir, extendsVal);
    return p.endsWith(".json") ? p : `${p}.json`;
  }
  for (const candidate of [extendsVal, `${extendsVal}/tsconfig.json`]) {
    try {
      return __require.resolve(candidate, { paths: [fromDir] });
    } catch {
    }
  }
  throw new Error(`Cannot resolve tsconfig extends: "${extendsVal}" from "${fromDir}"`);
}
function rebaseCompilerOptions(co, baseDir, childDir) {
  if (baseDir === childDir) return co;
  const rebased = { ...co };
  const singlePathKeys = ["outDir", "rootDir", "baseUrl", "declarationDir", "tsBuildInfoFile"];
  for (const key of singlePathKeys) {
    if (typeof rebased[key] === "string" && !path.isAbsolute(rebased[key])) {
      rebased[key] = path.relative(childDir, path.resolve(baseDir, rebased[key])) || ".";
    }
  }
  const arrayPathKeys = ["typeRoots", "rootDirs"];
  for (const key of arrayPathKeys) {
    if (Array.isArray(rebased[key])) {
      rebased[key] = rebased[key].map(
        (p) => path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || "."
      );
    }
  }
  if (rebased.paths && typeof rebased.paths === "object") {
    const newPaths = {};
    for (const [alias, mappings] of Object.entries(rebased.paths)) {
      newPaths[alias] = mappings.map(
        (p) => path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || "."
      );
    }
    rebased.paths = newPaths;
  }
  return rebased;
}
function mergeConfigs(base, child) {
  const merged = { ...base, ...child };
  merged.compilerOptions = {
    ...base.compilerOptions ?? {},
    ...child.compilerOptions ?? {}
  };
  delete merged.extends;
  return merged;
}
function loadConfigInner(filePath, seen) {
  const resolved = path.resolve(filePath);
  if (seen.has(resolved)) {
    throw new Error(`Circular tsconfig.extends detected: ${resolved}`);
  }
  seen.add(resolved);
  if (!fs.existsSync(resolved)) {
    throw new Error(`tsconfig not found: ${resolved}`);
  }
  const raw = fs.readFileSync(resolved, "utf8");
  const config2 = JSON.parse(sanitiseJson(raw));
  const configDir = path.dirname(resolved);
  if (!config2.extends) return config2;
  const extendsArr = Array.isArray(config2.extends) ? config2.extends : [config2.extends];
  let base = {};
  for (const extendsVal of extendsArr) {
    const extendsPath = resolveExtends(extendsVal, configDir);
    const baseDir = path.dirname(extendsPath);
    const rawBase = loadConfigInner(extendsPath, new Set(seen));
    if (rawBase.compilerOptions) {
      rawBase.compilerOptions = rebaseCompilerOptions(rawBase.compilerOptions, baseDir, configDir);
    }
    base = mergeConfigs(base, rawBase);
  }
  return mergeConfigs(base, config2);
}
function loadConfig(filePath) {
  return loadConfigInner(filePath, /* @__PURE__ */ new Set());
}
function findTsConfig(startDir) {
  let current = path.resolve(startDir);
  const { root } = path.parse(current);
  while (true) {
    const candidate = path.join(current, "tsconfig.json");
    if (fs.existsSync(candidate)) return candidate;
    if (current === root) return null;
    current = path.dirname(current);
  }
}

// src/loader.ts
var pathCache = /* @__PURE__ */ new Map();
var configPath = findTsConfig(process.cwd());
var config = configPath ? loadConfig(configPath) : null;
function resolve3(specifier, context, _) {
  const path2 = specifier.startsWith("file://") ? fileURLToPath(specifier) : specifier;
  const resolved = resolveImportPath({
    importPath: path2,
    filePath: context.parentURL ? fileURLToPath(context.parentURL) : void 0,
    pathCache,
    tsConfigPaths: config?.compilerOptions?.paths || {}
  });
  const finalPath = "file://" + resolved.resolvedInput;
  return { url: finalPath, shortCircuit: true };
}
registerHooks({
  resolve: resolve3
});
export {
  resolve3 as resolve,
  resolveImportPath
};
