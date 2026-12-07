/** Published candidates are not compatible/trusted releases. Only a separately
 * reviewed, pinned trust root and contract test may promote one in a future cut. */
export const ytkCandidateVersion='0.1.13';
const assets=[
  {platform:'linux',arch:'x64',suffix:'linux_amd64.tar.gz',binary:'ytk-memory'},
  {platform:'win32',arch:'x64',suffix:'windows_amd64.zip',binary:'ytk-memory.exe'},
  {platform:'darwin',arch:'arm64',suffix:'darwin_arm64.tar.gz',binary:'ytk-memory'},
] as const;

export function ytkCatalog(platform:string=process.platform,arch:string=process.arch,version:string=ytkCandidateVersion){
  if(!/^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/.test(version))throw new Error('Versión YTK inválida.');
  const target=assets.find(a=>a.platform===platform&&a.arch===arch);
  return {component:'ytk-memory' as const,version,
    source:'github-release' as const,repository:'lucasjaviluna/your-team-knowledge' as const,
    target:target?{platform:target.platform,arch:target.arch,
      asset:'ytk-memory_'+version+'_'+target.suffix,binary:target.binary}:null,
    trust:'not-established' as const,compatibility:'not-verified' as const,
    installationAllowed:false as const};
}
