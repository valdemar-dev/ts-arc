import Module, { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import resolveImportPath from "./resolve";
import { findTsConfig, loadConfig } from "./tsconfig.ts";
import type { ResolveImportPathOptions, ResolveImportPathResult, TsConfigPaths, } from "./types";

const pathCache = new Map<string, string>();

const configPath = findTsConfig(process.cwd());
const config = configPath ? loadConfig(configPath) : null;

export function resolve(
    specifier: string,
    context: { parentURL?: string },
    _: Module.ResolveHookSync,
) {
    const path = specifier.startsWith("file://") ? fileURLToPath(specifier) : specifier;

    const resolved = resolveImportPath({
        importPath: path,
        filePath: context.parentURL ? fileURLToPath(context.parentURL) : undefined,
        pathCache,
        tsConfigPaths: config?.compilerOptions?.paths as Record<string, Array<string>> || {},
    })

    const finalPath = "file://" + resolved.resolvedInput;

    return { url: finalPath, shortCircuit: true };
}

export { resolveImportPath }

export type { ResolveImportPathOptions, ResolveImportPathResult, TsConfigPaths, };

registerHooks({
    resolve: resolve,
})