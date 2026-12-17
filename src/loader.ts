#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';
import { createRequire } from 'node:module';
import { builtinModules } from 'node:module';
import { ArcConfig, createDefaultConfig, loadConfigForDir } from './config';
import { getPackageType, getTsFormat, transformTypeScript } from './transform';

let fallbackConfig: ArcConfig = createDefaultConfig();
const configCache = new Map<string, ArcConfig>();

export function initialize(data?: ArcConfig) {
    if (data && typeof data === 'object' && data.paths && typeof data.emitDecoratorMetadata === 'boolean') {
        fallbackConfig = data;
    } else {
        fallbackConfig = loadConfigForDir(process.cwd());
    }
    configCache.clear();
}

function getConfigForDir(dir: string): ArcConfig {
    const resolved = path.resolve(dir);
    const cached = configCache.get(resolved);
    if (cached) return cached;
    let loaded = loadConfigForDir(resolved);
    if (!loaded.tsconfigDir) loaded = fallbackConfig;
    configCache.set(resolved, loaded);
    return loaded;
}

function getConfigForFile(filePath: string): ArcConfig {
    return getConfigForDir(path.dirname(filePath));
}

function getPathsBase(cfg: ArcConfig): string | null {
    return cfg.baseUrl ?? cfg.tsconfigDir;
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

function resolvePathAlias(specifier: string, cfg: ArcConfig): { url: string } | null {
    const base = getPathsBase(cfg);
    if (!base) return null;

    const paths = cfg.paths || {};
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

    const cfg = getConfigForDir(parentPath);
    const aliased = resolvePathAlias(specifier, cfg);
    if (aliased) return { ...aliased, shortCircuit: true };

    if (cfg.baseUrl) {
        try {
            const resolved = resolveLocalSync(cfg.baseUrl, specifier);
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

function loadTypeScript(filePath: string, ext: string): { format: string; source: string; shortCircuit: boolean } {
    const config = getConfigForFile(filePath);
    const tsFormat = getTsFormat(filePath, config);
    const esbuildFormat = tsFormat === 'module' ? 'esm' : 'cjs';
    const loader = ext === '.tsx' ? 'tsx' : 'ts';
    const source = fs.readFileSync(filePath, 'utf8');
    const code = transformTypeScript(filePath, source, loader, config, esbuildFormat);
    return { format: tsFormat, source: code, shortCircuit: true };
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
            return loadTypeScript(realPath, ext);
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
            return loadTypeScript(filePath, ext);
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

    const cfg = getConfigForDir(parentPath);
    const aliased = resolvePathAlias(specifier, cfg);
    if (aliased) return { ...aliased, shortCircuit: true };

    if (cfg.baseUrl) {
        try {
            const resolved = resolveLocalSync(cfg.baseUrl, specifier);
            return { ...resolved, shortCircuit: true };
        } catch (e: any) {
            if (e.code !== "ERR_MODULE_NOT_FOUND") throw e;
        }
    }

    const resolvedUrl = resolveBareSync(specifier, parentPath);
    return { url: resolvedUrl, shortCircuit: true };
}
