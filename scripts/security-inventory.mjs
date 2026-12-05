// Offline inventory of the exact checked-in npm lock, not a vulnerability scan.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const raw=readFileSync(new URL('../package-lock.json',import.meta.url));
const lock=JSON.parse(raw);
const manifest=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
if(lock.lockfileVersion!==3||!lock.packages?.[''])throw new Error('Expected npm lockfile v3');
const packages=Object.entries(lock.packages).filter(([path])=>path!=='');
const direct=Object.entries(manifest.dependencies??{});
const unpinned=direct.filter(([name,version])=>!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)||lock.packages['node_modules/'+name]?.version!==version).map(([name])=>name);
const invalid=packages.filter(([,p])=>!p.version||!p.integrity||!p.license||typeof p.resolved!=='string'||!p.resolved.startsWith('https://registry.npmjs.org/')).map(([name])=>name);
console.log(JSON.stringify({schema:1,lockSha256:createHash('sha256').update(raw).digest('hex'),node:process.version,lockfileVersion:lock.lockfileVersion,
  entries:packages.length,runtime:packages.filter(([,p])=>!p.dev).length,optional:packages.filter(([,p])=>p.optional).length,
  direct:direct.map(([name,version])=>({name,version})),unpinned,invalid,advisories:'not-queried',licenseReview:'pending'},null,2));
if(unpinned.length||invalid.length)process.exitCode=1;
