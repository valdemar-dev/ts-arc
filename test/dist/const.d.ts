/**
 * Default RegEx filter for EsBuild. Detect ts/js files.
*/
export declare const defaultFilter: RegExp;
/**
 * RegEx pattern to detect ESM import/export statements. Does not affect dynamic imports.
*/
export declare const importRegex: RegExp;
/**
 * RegEx pattern to detect CJS require statements.
*/
export declare const requireRegex: RegExp;
/**
 * RegEx pattern to detect dynamic ESM import statements.
*/
export declare const dynamicImportRegex: RegExp;
/**
 * Chars used to detect strings.
*/
export declare const stringChars = "\"'`";
/**
 * RegEx used to capture string content.
*/
export declare const stringRegex: RegExp;
/**
 * RegEx used to check if an import path is relative.
*/
export declare const relativePathRegex: RegExp;
