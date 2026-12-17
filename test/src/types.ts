/**
 * Type definition for Tsconfig Paths.
*/
export type TsConfigPaths = Record<string, Array<string>>;

/**
 * Options for resolving an import from a file.
*/
export interface ResolveImportPathOptions {
    /**
     * Import Path the source file is targeting.
    */
    importPath: string;
    
    /**
     * Optional explicit TsConfig Paths.
    */
    tsConfigPaths?: TsConfigPaths;

        /**
     * Path of the source file.
    */
    filePath?: string;

    /**
     * Path of the root directory.
     * Will use the current working directory if this not passed.
    */
    rootDir?: string;
    
    /**
     * File extension to use when searching for the import file. Defaults to the same extension as the input file.
     * @example
     * ```ts
     * // Use .ts when searching for files
     * {
     *     inputExtension: '.ts'
     * }
     * ```
    */
    inputExtension?: string|Record<string, string>;

    /**
     * File extension to use in the output import. Defaults to '.js'.
     * @example
     * ```ts
     * // Use .cjs in the output import
     * {
     *     outputExtension: '.cjs'
     * }
     * ```
    */
    outputExtension?: string|Record<string, string>;

    /**
     * Optional cache to use when resolving imports from TsConfig paths.
     * Ideally pass an empty map here, as the function will add to it.
    */
    pathCache?: Map<string, string>
}

/**
 * Result of the resolved import.
*/
export type ResolveImportPathResult = Required<Pick<
    ResolveImportPathOptions,
    'inputExtension'|
    'outputExtension'
>> & Pick<
    ResolveImportPathOptions,
    'pathCache'
> & {
    /**
     * Resolved path to the actual file. Includes file extension.
     * 
     * **Will return the original path if not resolved.**
    */
    resolvedInput: string;

    /**
     * Resolved import path to write to the output. Includes file extension.
     * 
     * **Will return the original import path if not resolved.**
    */
    resolvedOutput: string;

    /**
     * True if the original import was a folder, and an index file was found.
    */
    isIndexFile: boolean;
}