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
export declare function loadConfig(filePath: string): TsConfig;
export declare function findTsConfig(startDir: string): string | null;
export {};
