import * as fs from 'node:fs';
import * as path from 'node:path';
import Module from 'node:module';
import { ArcConfig, loadConfigForDir } from './config';
import { transformTypeScript } from './transform';

const extensions = ['.ts', '.tsx', '.mts', '.cts'];
const mappedExtensions: Record<string, string[]> = {
    '.js': ['.ts', '.tsx'],
    '.jsx': ['.tsx'],
    '.mjs': ['.mts'],
    '.cjs': ['.cts']
};

const configCache = new Map<string, ArcConfig>();
let installed = false;

function getConfig(filePath: string): ArcConfig {
    const dir = path.dirname(filePath);
    let config = configCache.get(dir);
    if (!config) {
        config = loadConfigForDir(dir);
        configCache.set(dir, config);
    }
    return config;
}

function isPathLike(request: string): boolean {
    return request.startsWith('.') ||
        request.startsWith('/') ||
        request.startsWith('\\') ||
        /^[a-zA-Z]:[\\/]/.test(request);
}

export function installCommonJsHooks() {
    if (installed) return;
    installed = true;

    const moduleAny = Module as any;

    for (const extension of extensions) {
        moduleAny._extensions[extension] = (module: any, filename: string) => {
            const source = fs.readFileSync(filename, 'utf8');
            const loader = extension === '.tsx' ? 'tsx' : 'ts';
            const code = transformTypeScript(filename, source, loader, getConfig(filename), 'cjs');
            module._compile(code, filename);
        };
    }

    const originalResolveFilename = moduleAny._resolveFilename;
    moduleAny._resolveFilename = function (request: string, parent: any, isMain: boolean, options: any) {
        try {
            return originalResolveFilename.call(this, request, parent, isMain, options);
        } catch (error: any) {
            if (error?.code !== 'MODULE_NOT_FOUND' || typeof request !== 'string' || !isPathLike(request)) {
                throw error;
            }
            const ext = path.extname(request).toLowerCase();
            const replacements = mappedExtensions[ext];
            if (!replacements) throw error;
            const stem = request.slice(0, -ext.length);
            for (const replacement of replacements) {
                try {
                    return originalResolveFilename.call(this, stem + replacement, parent, isMain, options);
                } catch {}
            }
            throw error;
        }
    };
}
