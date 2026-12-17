import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { ArcConfig } from './config';

const require = createRequire(import.meta.url);
const { transformSync } = require('esbuild');

export function getPackageType(filePath: string): 'module' | 'commonjs' {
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

export function getTsFormat(filePath: string, config: ArcConfig): 'module' | 'commonjs' {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.mts') return 'module';
    if (ext === '.cts') return 'commonjs';

    const moduleOption = typeof config.compilerOptions?.module === 'string'
        ? config.compilerOptions.module.toUpperCase()
        : '';
    if (['COMMONJS', 'UMD', 'AMD', 'SYSTEM'].includes(moduleOption)) return 'commonjs';
    if (/^(ES|ES6|ES2015|ES2020|ES2022|ESNEXT|PRESERVE)/.test(moduleOption)) return 'module';
    return getPackageType(filePath);
}

const metadataHelper = `
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
`;

export function transformTypeScript(
    filePath: string,
    rawSource: string,
    esbuildLoader: 'ts' | 'tsx',
    config: ArcConfig,
    format: 'esm' | 'cjs' = 'esm'
): string {
    if (config.emitDecoratorMetadata) {
        rawSource = addMetadataDecorators(rawSource);
    }

    let banner = '';
    if (format === 'esm' && !/\b(?:const|let|var|function|class)\s+require\b/.test(rawSource)) {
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
        format,
        target: `node${process.versions.node}`,
        sourcemap: 'inline',
        sourcefile: filePath,
        banner,
        tsconfigRaw: { compilerOptions }
    });
    return code;
}
