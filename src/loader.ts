#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';
import { createRequire } from 'node:module';
import { builtinModules } from 'node:module';
import { ArcConfig, createDefaultConfig, loadConfigForDir } from './config';

const require = createRequire(import.meta.url);
const { transformSync } = require('esbuild');

let config: ArcConfig = createDefaultConfig();

export function initialize(data?: ArcConfig) {
    if (data && typeof data === 'object' && data.paths && typeof data.emitDecoratorMetadata === 'boolean') {
        config = data;
        return;
    }
    config = loadConfigForDir(process.cwd());
}

function getPathsBase(): string | null {
    return config.baseUrl ?? config.tsconfigDir;
}

function sortedPathKeys(paths: Record<string, string[]>): string[] {
    return Object.keys(paths).sort((a, b) => {
        const aStar = a.indexOf('*');
        const bStar = b.indexOf('*');
        if (aStar === -1 && bStar !== -1) return -1;
        if (aStar !== -1 && bStar === -1) return 1;
        const aPrefix = aStar === -1 ? a.length : aStar;
        const bPrefix = bStar === -1 ? b.length : bStar;
        return bPrefix - aPrefix;
    });
}

function matchPathPattern(key: string, specifier: string): string | null {
    const starIndex = key.indexOf('*');
    if (starIndex === -1) return specifier === key ? '' : null;

    const prefix = key.slice(0, starIndex);
    const suffix = key.slice(starIndex + 1);
    if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return null;
    if (specifier.length < prefix.length + suffix.length) return null;
    return specifier.slice(prefix.length, specifier.length - suffix.length);
}

function mapPathTarget(target: string, capture: string, isWildcard: boolean): string {
    return isWildcard ? target.replace(/\*/g, capture) : target;
}

function resolveLocalSync(baseDir: string, relativePath: string): { url: string } {
    const fullPath = path.resolve(baseDir, relativePath);
    const candidates = [fullPath];
    const ext = path.extname(fullPath).toLowerCase();
    const mappedExtensions: Record<string, string[]> = {
        '.js': ['.ts', '.tsx'],
        '.jsx': ['.tsx'],
        '.mjs': ['.mts'],
        '.cjs': ['.cts']
    };

    if (mappedExtensions[ext]) {
        const stem = fullPath.slice(0, -ext.length);
        for (const replacement of mappedExtensions[ext]) candidates.push(stem + replacement);
    }

    const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
    for (const extension of extensions) candidates.push(fullPath + extension);
    for (const extension of extensions) candidates.push(path.join(fullPath, 'index' + extension));

    for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return { url: url.pathToFileURL(candidate).href };
        }
    }

    throw Object.assign(new Error(`Cannot find module '${relativePath}'`), { code: 'ERR_MODULE_NOT_FOUND' });
}

async function resolveLocal(baseDir: string, relativePath: string): Promise<{ url: string }> {
    return resolveLocalSync(baseDir, relativePath);
}

function resolveBareSync(specifier: string, parentPath: string): string {
    const requireFromParent = createRequire(path.join(parentPath, 'index.js'));
    try {
        const resolved = requireFromParent.resolve(specifier);
        if (resolved === specifier) {
            const bare = specifier.replace(/^node:/, '');
            if (builtinModules.includes(bare) || builtinModules.includes(`node:${bare}`)) return `node:${bare}`;
        }
        return url.pathToFileURL(resolved).href;
    } catch (e: any) {
        if (e.code === 'MODULE_NOT_FOUND') {
            throw Object.assign(new Error(`Cannot find module '${specifier}'`), { code: 'ERR_MODULE_NOT_FOUND' });
        }
        throw e;
    }
}

function getPackageType(filePath: string): 'module' | 'commonjs' {
    let currentDir = path.dirname(filePath);
    const root = path.parse(currentDir).root;

    while (true) {
        const pkgPath = path.join(currentDir, 'package.json');
        if (fs.existsSync(pkgPath)) {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
            return pkg.type === 'module' ? 'module' : 'commonjs';
        }
        if (currentDir === root) break;
        currentDir = path.dirname(currentDir);
    }
    return 'commonjs';
}

function getFormatSync(urlStr: string): string {
    const urlObj = new URL(urlStr);
    if (urlObj.protocol === 'node:') return 'builtin';
    if (urlObj.protocol !== 'file:') throw new Error(`Unsupported protocol: ${urlObj.protocol}`);

    const filePath = url.fileURLToPath(urlObj);
    const ext = path.extname(filePath).toLowerCase();

    if (ext === '.wasm') return 'wasm';
    if (ext === '.json') return 'json';
    if (ext === '.node') return 'addon';
    if (ext === '.mjs') return 'module';
    if (ext === '.cjs') return 'commonjs';
    if (ext !== '.js') throw new Error(`Unknown file extension: ${ext}`);
    return getPackageType(filePath);
}

function getRuntimeType(typeStr: string): string {
    typeStr = typeStr.replace(/\s+/g, '');
    typeStr = typeStr.replace(/^readonly(?=[A-Za-z_$[{(])/, '');
    if (!typeStr || typeStr.includes('|') || typeStr.includes('&') || typeStr === 'any' || typeStr === 'unknown' || typeStr === 'never') {
        return 'Object';
    }
    if (typeStr === 'void') {
        return 'undefined';
    }
    if (typeStr.endsWith('[]')) {
        return 'typeof Array === "undefined" ? Object : Array';
    }
    const genericMatch = typeStr.match(/^([A-Za-z_$][\w$]*)<.*>$/);
    if (genericMatch) {
        const base = genericMatch[1];
        return `typeof ${base} === "undefined" ? Object : ${base}`;
    }
    const mapped: Record<string, string> = {
        'string': 'String',
        'number': 'Number',
        'boolean': 'Boolean',
        'bigint': 'BigInt',
        'symbol': 'Symbol',
        'undefined': 'undefined',
        'object': 'Object',
        'function': 'Function',
    };
    const lower = typeStr.toLowerCase();
    if (mapped[lower]) {
        const val = mapped[lower];
        if (val !== 'undefined') {
            return `typeof ${val} === "undefined" ? Object : ${val}`;
        }
        return val;
    }
    if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(typeStr)) {
        return 'Object';
    }
    const parts = typeStr.split('.');
    const checks: string[] = [];
    let current = parts[0];
    checks.push(`typeof ${current} === "undefined"`);
    for (let i = 1; i < parts.length; i++) {
        current += '.' + parts[i];
        checks.push(`typeof ${current} === "undefined"`);
    }
    let result = current;
    for (let i = checks.length - 1; i >= 0; i--) {
        result = `${checks[i]} ? Object : (${result})`;
    }
    return result;
}

function splitTopLevel(input: string, delimiter: string): string[] {
    const parts: string[] = [];
    let current = '';
    let depth = 0;
    let angleDepth = 0;
    let quote = '';

    for (let i = 0; i < input.length; i++) {
        const char = input[i];
        if (quote) {
            current += char;
            if (char === '\\' && i + 1 < input.length) {
                current += input[++i];
            } else if (char === quote) {
                quote = '';
            }
            continue;
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char;
            current += char;
            continue;
        }
        if (char === '(' || char === '[' || char === '{') depth++;
        else if (char === ')' || char === ']' || char === '}') depth--;
        else if (char === '<') angleDepth++;
        else if (char === '>' && input[i - 1] !== '=' && angleDepth > 0) angleDepth--;
        if (char === delimiter && depth === 0 && angleDepth === 0) {
            parts.push(current);
            current = '';
            continue;
        }
        current += char;
    }
    parts.push(current);
    return parts;
}

function getParamType(param: string): string {
    const trimmed = param.trim();
    if (!trimmed) return 'Object';

    let colon = -1;
    let depth = 0;
    let quote = '';
    for (let i = 0; i < trimmed.length; i++) {
        const char = trimmed[i];
        if (quote) {
            if (char === '\\') { i++; continue; }
            if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '(' || char === '[' || char === '{' || char === '<') depth++;
        else if (char === ')' || char === ']' || char === '}' || char === '>') {
            if (depth > 0) depth--;
        } else if (char === ':' && depth === 0) {
            colon = i;
            break;
        }
    }
    if (colon === -1) return 'Object';

    let typeStr = trimmed.slice(colon + 1).trim();
    depth = 0;
    quote = '';
    for (let i = 0; i < typeStr.length; i++) {
        const char = typeStr[i];
        if (quote) {
            if (char === '\\') { i++; continue; }
            if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '(' || char === '[' || char === '{' || char === '<') depth++;
        else if (char === ')' || char === ']' || char === '}' || char === '>') {
            if (depth > 0) depth--;
        } else if (char === '=' && typeStr[i + 1] !== '>' && depth === 0) {
            typeStr = typeStr.slice(0, i).trim();
            break;
        }
    }
    return typeStr || 'Object';
}

function braceDelta(line: string): number {
    let delta = 0;
    let quote = '';
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (quote) {
            if (char === '\\') { i++; continue; }
            if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && line[i + 1] === '/') break;
        if (char === '{') delta++;
        else if (char === '}') delta--;
    }
    return delta;
}

function addMetadataDecorators(code: string): string {
    const lines = code.split('\n');
    const newLines = [...lines];
    const insertions: { line: number; content: string[] }[] = [];
    let inClass = false;
    let classDepth = 0;
    let classDecoratorEnd = -1;
    let classIndent = '';
    let constructorParamTypes: string[] = [];
    let currentDecorators: number[] = [];

    const addClassMetadata = () => {
        insertions.push({
            line: classDecoratorEnd,
            content: [`${classIndent}@__metadata("design:paramtypes", [${constructorParamTypes.join(', ')}])`]
        });
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimLine = line.trim();
        if (trimLine.startsWith('@')) {
            currentDecorators.push(i);
            continue;
        }
        if (/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+/.test(trimLine)) {
            inClass = true;
            constructorParamTypes = [];
            classIndent = line.match(/^\s*/)?.[0] || '';
            classDecoratorEnd = currentDecorators.length > 0 ? currentDecorators[currentDecorators.length - 1] + 1 : i;
            classDepth = braceDelta(line);
            currentDecorators = [];
            if (classDepth <= 0 && line.includes('{')) {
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
            if (propMatch && !trimLine.includes('(')) {
                const typeStr = propMatch[3];
                const runtimeType = getRuntimeType(typeStr);
                const indent = line.match(/^\s*/)?.[0] || '';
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
                const paramTypes = paramsStr
                    ? splitTopLevel(paramsStr, ',').filter(p => p.trim()).map(p => getRuntimeType(getParamType(p)))
                    : [];
                const runtimeReturn = getRuntimeType(returnStr);
                const indent = line.match(/^\s*/)?.[0] || '';
                const metas: string[] = [
                    `${indent}@__metadata("design:type", Function)`,
                    `${indent}@__metadata("design:paramtypes", [${paramTypes.join(', ')}])`,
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
                constructorParamTypes = paramsStr
                    ? splitTopLevel(paramsStr, ',').filter(p => p.trim()).map(p => getRuntimeType(getParamType(p)))
                    : [];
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
    return newLines.join('\n');
}

function resolveCopycat(specifier: string): string {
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

function resolvePathAlias(specifier: string): { url: string } | null {
    const base = getPathsBase();
    if (!base) return null;

    const paths = config.paths || {};
    for (const key of sortedPathKeys(paths)) {
        const capture = matchPathPattern(key, specifier);
        if (capture === null) continue;

        const targets = paths[key];
        if (!Array.isArray(targets)) continue;
        const isWildcard = key.includes('*');

        for (const target of targets) {
            const mapped = mapPathTarget(target, capture, isWildcard);
            try {
                return resolveLocalSync(base, mapped);
            } catch (error: any) {
                if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
            }
        }
    }
    return null;
}

function isPathLike(specifier: string): boolean {
    return specifier.startsWith('.') ||
        specifier.startsWith('/') ||
        specifier.startsWith('\\') ||
        /^[a-zA-Z]:[\\/]/.test(specifier);
}

export async function resolve(
    specifier: string,
    context: { parentURL?: string },
    nextResolve: (specifier: string, context: { parentURL?: string }) => Promise<{ url: string; format?: string; shortCircuit?: boolean }>
): Promise<{ url: string; format?: string; shortCircuit?: boolean }> {
    let parentPath = process.cwd();

    if (context.parentURL) {
        const parentUrl = new URL(context.parentURL);
        if (parentUrl.protocol === "file:") {
            parentPath = path.dirname(url.fileURLToPath(parentUrl));
        } else if (parentUrl.protocol === "copycat:") {
            parentPath = path.dirname(parentUrl.pathname);
        }
    }

    if (specifier.startsWith("copycat://")) {
        return { url: resolveCopycat(specifier), shortCircuit: true };
    }

    if (specifier.startsWith('file://')) {
        const fileUrl = new URL(specifier);
        const filePath = url.fileURLToPath(fileUrl);
        const resolved = resolveLocalSync(path.dirname(filePath), path.basename(filePath));
        const out = new URL(resolved.url);
        out.search = fileUrl.search;
        out.hash = fileUrl.hash;
        return { url: out.href, shortCircuit: true };
    }

    if (isPathLike(specifier)) {
        const resolved = resolveLocalSync(parentPath, specifier);
        return { ...resolved, shortCircuit: true };
    }

    const aliased = resolvePathAlias(specifier);
    if (aliased) return { ...aliased, shortCircuit: true };

    if (config.baseUrl) {
        try {
            const resolved = resolveLocalSync(config.baseUrl, specifier);
            return { ...resolved, shortCircuit: true };
        } catch (error: any) {
            if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
        }
    }

    return nextResolve(specifier, context);
}

export async function load(
    urlStr: string,
    context: { format?: string },
    nextLoad: (url: string, context: { format?: string }) => Promise<{ format: string; source?: string | Buffer; shortCircuit?: boolean }>
): Promise<{ format: string; source?: string | Buffer; shortCircuit?: boolean }> {
    const u = new URL(urlStr);
    if (u.protocol !== 'file:' && u.protocol !== 'node:') {
        return nextLoad(urlStr, context);
    }
    return loadSync(urlStr, context, () => { throw new Error('Chaining not supported'); });
}

const metadataHelper = `
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
`;

function transformTypeScript(filePath: string, rawSource: string, esbuildLoader: 'ts' | 'tsx'): string {
    if (config.emitDecoratorMetadata) {
        rawSource = addMetadataDecorators(rawSource);
    }

    const declaresRequire = /\b(?:const|let|var|function|class)\s+require\b/.test(rawSource);
    let banner = '';
    if (!declaresRequire) {
        banner += `import { createRequire } from 'module';\nconst require = createRequire(import.meta.url);\n`;
    }
    if (config.emitDecoratorMetadata) {
        banner += metadataHelper;
    }

    const sourceCompilerOptions = config.compilerOptions || {};
    const compilerOptions: Record<string, any> = {
        experimentalDecorators: config.experimentalDecorators || config.emitDecoratorMetadata
    };
    for (const key of ['jsx', 'jsxFactory', 'jsxFragmentFactory', 'jsxImportSource', 'useDefineForClassFields', 'verbatimModuleSyntax', 'alwaysStrict']) {
        if (sourceCompilerOptions[key] !== undefined) compilerOptions[key] = sourceCompilerOptions[key];
    }

    const { code } = transformSync(rawSource, {
        loader: esbuildLoader,
        format: 'esm',
        target: `node${process.versions.node}`,
        sourcemap: 'inline',
        sourcefile: filePath,
        banner,
        tsconfigRaw: { compilerOptions }
    });
    return code;
}

export function loadSync(
    urlStr: string,
    context: { format?: string },
    _nextLoadSync: (url: string, context: { format?: string }) => { format: string; source?: string | Buffer; shortCircuit?: boolean }
): { format: string; source?: string | Buffer; shortCircuit?: boolean } {
    const u = new URL(urlStr);

    if (u.searchParams.get("copycat") === "true") {
        const realPath = u.searchParams.get("real");
        if (!realPath) {
            throw new Error("Copycat file URI is missing the `real` searchparam.");
        }
        const ext = path.extname(realPath).toLowerCase();
        if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") {
            const code = transformTypeScript(realPath, fs.readFileSync(realPath, "utf8"), ext === ".tsx" ? "tsx" : "ts");
            return { format: "module", source: code, shortCircuit: true };
        }
        const format = ext === ".json" ? "json"
            : ext === ".wasm" ? "wasm"
            : ext === ".mjs" ? "module"
            : ext === ".cjs" ? "commonjs"
            : ext === ".js" ? getPackageType(realPath)
            : "module";
        return {
            format,
            source: fs.readFileSync(realPath),
            shortCircuit: true
        };
    }

    if (u.protocol === 'file:') {
        const filePath = url.fileURLToPath(u);
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.ts' || ext === '.tsx' || ext === '.mts' || ext === '.cts') {
            const code = transformTypeScript(filePath, fs.readFileSync(filePath, 'utf8'), ext === '.tsx' ? 'tsx' : 'ts');
            return {
                format: 'module',
                source: code,
                shortCircuit: true,
            };
        }

        const format = getFormatSync(urlStr);
        const source = format === 'builtin' ? undefined : fs.readFileSync(filePath);
        return { format, source, shortCircuit: true };
    }

    return { format: getFormatSync(urlStr), source: undefined, shortCircuit: true };
}

export function resolveSync(specifier: string, context: { parentURL?: string }) {
    let parentPath = process.cwd();
    if (context.parentURL) {
        const parentUrl = new URL(context.parentURL);
        if (parentUrl.protocol === "file:") {
            parentPath = path.dirname(url.fileURLToPath(parentUrl));
        } else if (parentUrl.protocol === "copycat:") {
            parentPath = path.dirname(parentUrl.pathname);
        }
    }

    if (specifier.startsWith("copycat://")) {
        return { url: resolveCopycat(specifier), shortCircuit: true };
    }

    if (specifier.startsWith("file://")) {
        const fileUrl = new URL(specifier);
        const filePath = url.fileURLToPath(fileUrl);
        const resolved = resolveLocalSync(path.dirname(filePath), path.basename(filePath));
        const out = new URL(resolved.url);
        out.search = fileUrl.search;
        out.hash = fileUrl.hash;
        return { url: out.href, shortCircuit: true };
    }

    if (isPathLike(specifier)) {
        const resolved = resolveLocalSync(parentPath, specifier);
        return { ...resolved, shortCircuit: true };
    }

    const aliased = resolvePathAlias(specifier);
    if (aliased) return { ...aliased, shortCircuit: true };

    if (config.baseUrl) {
        try {
            const resolved = resolveLocalSync(config.baseUrl, specifier);
            return { ...resolved, shortCircuit: true };
        } catch (e: any) {
            if (e.code !== "ERR_MODULE_NOT_FOUND") throw e;
        }
    }

    const resolvedUrl = resolveBareSync(specifier, parentPath);
    return { url: resolvedUrl, shortCircuit: true };
}
