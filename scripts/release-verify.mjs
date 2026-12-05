import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {verifyRelease} from './release-lib.mjs';
assert.equal(process.argv.length,3,'Uso: npm run release:check -- DIRECTORIO_CANDIDATO');
const meta=verifyRelease(resolve(process.argv[2]));
console.log(JSON.stringify({status:'integrity-verified',name:meta.name,version:meta.version,sourceCommit:meta.sourceCommit,files:meta.files},null,2));
