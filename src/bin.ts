import { register } from 'node:module';
import * as path from 'node:path';
import * as url from 'node:url';
import { ArcConfig, loadConfigForDir } from './config';
import { installCommonJsHooks } from './cjs';

const __filename = url.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const loaderPath = path.join(__dirname, "loader.js");
const loaderUrl = url.pathToFileURL(loaderPath).href;

let tsArcConfig: ArcConfig = loadConfigForDir(process.cwd());

export function registerLoader() {
    installCommonJsHooks();
    register(loaderUrl, import.meta.url, { data: tsArcConfig });
}

export async function setArcTsConfig(directory: string) {
    tsArcConfig = loadConfigForDir(directory);
}

export async function loadModule(scriptUrl: string) {
    const scriptPath = url.fileURLToPath(scriptUrl);
    await setArcTsConfig(path.dirname(scriptPath));
    registerLoader();
    await import(scriptUrl);
}
