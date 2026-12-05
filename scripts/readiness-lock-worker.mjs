import {acquireWorkspaceLock} from '../dist/reliability/workspace-lock.js';
const [cwd,agent]=process.argv.slice(2);
try{const lock=acquireWorkspaceLock(cwd,agent);lock.release();console.log('acquired');}
catch(error){if(error?.code==='workspace-busy')console.log('busy');else{console.error('unexpected lock failure');process.exitCode=1;}}
