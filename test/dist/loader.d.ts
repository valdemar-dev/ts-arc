import Module from "node:module";
import resolveImportPath from "./resolve";
import type { ResolveImportPathOptions, ResolveImportPathResult, TsConfigPaths } from "./types";
export declare function resolve(specifier: string, context: {
    parentURL?: string;
}, _: Module.ResolveHookSync): {
    url: string;
    shortCircuit: boolean;
};
export { resolveImportPath };
export type { ResolveImportPathOptions, ResolveImportPathResult, TsConfigPaths, };
