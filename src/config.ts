import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';

export interface ArcConfig {
    baseUrl: string | null;
    paths: Record<string, string[]>;
    tsconfigDir: string | null;
    emitDecoratorMetadata: boolean;
    experimentalDecorators: boolean;
    compilerOptions: Record<string, any>;
}

export function createDefaultConfig(): ArcConfig {
    return {
        baseUrl: null,
        paths: {},
        tsconfigDir: null,
        emitDecoratorMetadata: false,
        experimentalDecorators: false,
        compilerOptions: {}
    };
}

function copyString(input: string, start: number): number {
    let i = start + 1;
    while (i < input.length) {
        const char = input[i];
        if (char === '\\') {
            i += 2;
            continue;
        }
        i++;
        if (char === '"') break;
    }
    return i;
}

function stripJsonComments(input: string): string {
    let output = '';
    let i = 0;

    while (i < input.length) {
        const char = input[i];

        if (char === '"') {
            const end = copyString(input, i);
            output += input.slice(i, end);
            i = end;
            continue;
        }

        if (char === '/' && input[i + 1] === '/') {
            i += 2;
            while (i < input.length && input[i] !== '\n') i++;
            continue;
        }

        if (char === '/' && input[i + 1] === '*') {
            i += 2;
            while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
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

        if (char === ',') {
            let j = i + 1;
            while (j < output.length && /\s/.test(output[j])) j++;
            if (output[j] === '}' || output[j] === ']') {
                i++;
                continue;
            }
        }

        result.push(char);
        i++;
    }

    return result.join('');
}

function rebaseCompilerOptions(compilerOptions: Record<string, any>, baseDir: string, childDir: string): Record<string, any> {
    if (baseDir === childDir) return compilerOptions;

    const rebased = { ...compilerOptions };
    const hasBaseUrl = typeof rebased.baseUrl === 'string';
    const pathKeys = ['outDir', 'rootDir', 'baseUrl', 'declarationDir', 'tsBuildInfoFile'];

    for (const key of pathKeys) {
        if (typeof rebased[key] === 'string' && !path.isAbsolute(rebased[key])) {
            rebased[key] = path.relative(childDir, path.resolve(baseDir, rebased[key])) || '.';
        }
    }

    for (const key of ['typeRoots', 'rootDirs']) {
        if (Array.isArray(rebased[key])) {
            rebased[key] = rebased[key].map((p: string) =>
                path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || '.'
            );
        }
    }

    if (!hasBaseUrl && rebased.paths && typeof rebased.paths === 'object') {
        const paths: Record<string, string[]> = {};
        for (const [alias, mappings] of Object.entries(rebased.paths as Record<string, string[]>)) {
            paths[alias] = Array.isArray(mappings)
                ? mappings.map(p => path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || '.')
                : mappings;
        }
        rebased.paths = paths;
    }

    return rebased;
}

function resolveExtends(extendsVal: string, fromDir: string): string {
    if (extendsVal.startsWith('./') || extendsVal.startsWith('../') || path.isAbsolute(extendsVal)) {
        const resolved = path.resolve(fromDir, extendsVal);
        return resolved.endsWith('.json') ? resolved : resolved + '.json';
    }

    const require = createRequire(path.join(fromDir, 'package.json'));
    try {
        return require.resolve(extendsVal);
    } catch {
        try {
            return require.resolve(extendsVal + '/tsconfig.json');
        } catch {
            return require.resolve(extendsVal + '.json');
        }
    }
}

function mergeConfigs(base: Record<string, any>, child: Record<string, any>): Record<string, any> {
    const merged = { ...base, ...child };
    merged.compilerOptions = {
        ...(base.compilerOptions || {}),
        ...(child.compilerOptions || {})
    };
    delete merged.extends;
    return merged;
}

function loadConfigInner(filePath: string, seen: Set<string>): Record<string, any> {
    const resolved = path.resolve(filePath);
    if (seen.has(resolved)) {
        throw new Error(`Circular tsconfig extends detected: ${resolved}`);
    }
    seen.add(resolved);

    const content = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
    const config = JSON.parse(stripJsonComments(content));
    if (!config || typeof config !== 'object' || !config.extends) return config || {};

    const extendsList = Array.isArray(config.extends) ? config.extends : [config.extends];
    const configDir = path.dirname(resolved);
    let base: Record<string, any> = {};

    for (const extendsVal of extendsList) {
        if (typeof extendsVal !== 'string') continue;
        const extendsPath = resolveExtends(extendsVal, configDir);
        const extendsDir = path.dirname(extendsPath);
        const baseConfig = loadConfigInner(extendsPath, new Set(seen));

        if (baseConfig.compilerOptions && typeof baseConfig.compilerOptions === 'object') {
            baseConfig.compilerOptions = rebaseCompilerOptions(baseConfig.compilerOptions, extendsDir, configDir);
        }

        base = mergeConfigs(base, baseConfig);
    }

    return mergeConfigs(base, config);
}

export function loadConfig(filePath: string): Record<string, any> {
    return loadConfigInner(filePath, new Set());
}

export function findTsConfig(dir: string): string | null {
    let current = path.resolve(dir);
    const root = path.parse(current).root;

    while (true) {
        const tsconfigPath = path.join(current, 'tsconfig.json');
        if (fs.existsSync(tsconfigPath)) return tsconfigPath;
        if (current === root) return null;
        current = path.dirname(current);
    }
}

export function loadConfigForDir(dir: string): ArcConfig {
    const tsconfigPath = findTsConfig(dir);
    const result = createDefaultConfig();
    if (!tsconfigPath) return result;

    const merged = loadConfig(tsconfigPath);
    const compilerOptions = merged.compilerOptions || {};
    const tsconfigDir = path.dirname(tsconfigPath);

    result.baseUrl = typeof compilerOptions.baseUrl === 'string'
        ? path.resolve(tsconfigDir, compilerOptions.baseUrl)
        : null;
    result.paths = compilerOptions.paths || {};
    result.tsconfigDir = tsconfigDir;
    result.emitDecoratorMetadata = !!compilerOptions.emitDecoratorMetadata;
    result.experimentalDecorators = !!compilerOptions.experimentalDecorators;
    result.compilerOptions = compilerOptions;
    return result;
}
