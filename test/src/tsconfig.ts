import * as fs from 'fs';
import * as path from 'path';

function sanitiseJson(input: string): string {
    let out = '';
    let i = 0;
    const len = input.length;

    while (i < len) {
        if (input[i] === '"') {
            out += '"';
            i++;
            while (i < len) {
                const ch = input[i];
                if (ch === '\\') {
                    out += ch + (input[i + 1] ?? '');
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

        if (input[i] === '/' && input[i + 1] === '/') {
            i += 2;
            while (i < len && input[i] !== '\n') i++;
            continue;
        }

        if (input[i] === '/' && input[i + 1] === '*') {
            i += 2;
            while (i < len) {
                if (input[i] === '*' && input[i + 1] === '/') { i += 2; break; }
                i++;
            }
            continue;
        }

        out += input[i];
        i++;
    }

    return out.replace(/,(\s*[}\]])/g, '$1');
}

function resolveExtends(extendsVal: string, fromDir: string): string {
    if (extendsVal.startsWith('./') || extendsVal.startsWith('../')) {
        const p = path.resolve(fromDir, extendsVal);
        return p.endsWith('.json') ? p : `${p}.json`;
    }

    for (const candidate of [extendsVal, `${extendsVal}/tsconfig.json`]) {
        try { return require.resolve(candidate, { paths: [fromDir] }); }
        catch { }
    }

    throw new Error(`Cannot resolve tsconfig extends: "${extendsVal}" from "${fromDir}"`);
}

function rebaseCompilerOptions(
    co: Record<string, unknown>,
    baseDir: string,
    childDir: string,
): Record<string, unknown> {
    if (baseDir === childDir) return co;

    const rebased = { ...co };

    const singlePathKeys = ['outDir', 'rootDir', 'baseUrl', 'declarationDir', 'tsBuildInfoFile'];
    for (const key of singlePathKeys) {
        if (typeof rebased[key] === 'string' && !path.isAbsolute(rebased[key] as string)) {
            rebased[key] = path.relative(childDir, path.resolve(baseDir, rebased[key] as string)) || '.';
        }
    }

    const arrayPathKeys = ['typeRoots', 'rootDirs'];
    for (const key of arrayPathKeys) {
        if (Array.isArray(rebased[key])) {
            rebased[key] = (rebased[key] as string[]).map(p =>
                path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || '.',
            );
        }
    }

    if (rebased.paths && typeof rebased.paths === 'object') {
        const newPaths: Record<string, string[]> = {};
        for (const [alias, mappings] of Object.entries(rebased.paths as Record<string, string[]>)) {
            newPaths[alias] = mappings.map(p =>
                path.isAbsolute(p) ? p : path.relative(childDir, path.resolve(baseDir, p)) || '.',
            );
        }
        rebased.paths = newPaths;
    }

    return rebased;
}

type CompilerOptions = Record<string, unknown> & {
  paths?: Record<string, string[]>;
  baseUrl?: string;
  outDir?: string;
  rootDir?: string;
};

type TsConfig = Record<string, unknown> & {
  compilerOptions?: CompilerOptions;
  extends?: string | string[];
};

function mergeConfigs(base: TsConfig, child: TsConfig): TsConfig {
    const merged: TsConfig = { ...base, ...child };

    merged.compilerOptions = {
        ...(base.compilerOptions ?? {}),
        ...(child.compilerOptions ?? {}),
    };

    delete merged.extends;

    return merged;
}

function loadConfigInner(filePath: string, seen: Set<string>): TsConfig {
    const resolved = path.resolve(filePath);

    if (seen.has(resolved)) {
        throw new Error(`Circular tsconfig.extends detected: ${resolved}`);
    }
    seen.add(resolved);

    if (!fs.existsSync(resolved)) {
        throw new Error(`tsconfig not found: ${resolved}`);
    }

    const raw = fs.readFileSync(resolved, 'utf8');
    const config = JSON.parse(sanitiseJson(raw)) as TsConfig;
    const configDir = path.dirname(resolved);

    if (!config.extends) return config;

    const extendsArr = Array.isArray(config.extends) ? config.extends : [config.extends];

    let base: TsConfig = {};
    for (const extendsVal of extendsArr) {
        const extendsPath = resolveExtends(extendsVal, configDir);
        const baseDir = path.dirname(extendsPath);
        const rawBase = loadConfigInner(extendsPath, new Set(seen));

        if (rawBase.compilerOptions) {
            rawBase.compilerOptions = rebaseCompilerOptions(rawBase.compilerOptions, baseDir, configDir);
        }

        base = mergeConfigs(base, rawBase);
    }

    return mergeConfigs(base, config);
}

export function loadConfig(filePath: string): TsConfig {
    return loadConfigInner(filePath, new Set());
}

export function findTsConfig(startDir: string): string | null {
    let current = path.resolve(startDir);
    const { root } = path.parse(current);

    while (true) {
        const candidate = path.join(current, 'tsconfig.json');
        if (fs.existsSync(candidate)) return candidate;
        if (current === root) return null;
        current = path.dirname(current);
    }
}