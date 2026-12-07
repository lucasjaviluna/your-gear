import {realpathSync} from 'node:fs';

/** Match Go filepath.EvalSymlinks for the existing parent of a native SQLite
 * path. Windows' JS realpathSync can preserve the caller's casing and 8.3
 * aliases; native realpath returns the filesystem spelling. Go also
 * uppercases the drive letter. Never normalize a report after the fact:
 * the exact approved selection must be the one sent to and returned by YTK. */
export function canonicalStorageParent(path:string):string{
  if(process.platform!=='win32')return realpathSync(path);
  return realpathSync.native(path).replace(/^[a-z]:/,drive=>drive.toUpperCase());
}
