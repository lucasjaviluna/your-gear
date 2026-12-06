// Static program only: no user input or secret is interpolated into source.
// Windows PowerShell compiles the fixed interop code; the credential is read
// by C# from a private pipe, not evaluated or passed through a PS pipeline.
export const WINDOWS_CREDENTIAL_SCRIPT=String.raw`
$ErrorActionPreference = 'Stop'
$WarningPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
try {
  Microsoft.PowerShell.Utility\Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class GearCredential {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  private struct Credential {
    public UInt32 Flags, Type;
    [MarshalAs(UnmanagedType.LPWStr)] public string TargetName;
    [MarshalAs(UnmanagedType.LPWStr)] public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public UInt32 CredentialBlobSize;
    public IntPtr CredentialBlob;
    public UInt32 Persist, AttributeCount;
    public IntPtr Attributes;
    [MarshalAs(UnmanagedType.LPWStr)] public string TargetAlias;
    [MarshalAs(UnmanagedType.LPWStr)] public string UserName;
  }
  [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
  [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
  private static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr credential);
  [DllImport("advapi32.dll", EntryPoint="CredWriteW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
  [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
  private static extern bool CredWrite(ref Credential credential, UInt32 flags);
  [DllImport("advapi32.dll", EntryPoint="CredDeleteW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
  [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
  private static extern bool CredDelete(string target, UInt32 type, UInt32 flags);
  [DllImport("advapi32.dll", ExactSpelling=true)]
  [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
  private static extern void CredFree(IntPtr credential);

  private const UInt32 Generic=1, LocalMachine=2, MaxBlob=2560;
  private const int NotFound=1168;
  private static void Fail() { throw new InvalidOperationException("Credential operation failed."); }
  private static bool SafeSecret(string secret) {
    if (String.IsNullOrEmpty(secret) || secret.Length > MaxBlob) return false;
    foreach (char c in secret) if (c < 33 || c > 126) return false;
    return true;
  }
  public static void Run() {
    string operation=Console.In.ReadLine(), provider=Console.In.ReadLine();
    if (provider==null || !System.Text.RegularExpressions.Regex.IsMatch(provider, @"\A[A-Za-z0-9][A-Za-z0-9._-]{0,63}\z")) Fail();
    // Credential targets are case-insensitive; hex preserves exact provider identity.
    string target="YourGear/API/v1/"+BitConverter.ToString(Encoding.ASCII.GetBytes(provider)).Replace("-", "");
    string secret=Console.In.ReadToEnd();
    if(operation=="lookup" && secret.Length==0) {
      IntPtr pointer;
      if(!CredRead(target,Generic,0,out pointer)) {
        if(Marshal.GetLastWin32Error()==NotFound) { Console.Out.Write("absent"); return; }
        Fail();
      }
      if(pointer==IntPtr.Zero) Fail();
      try {
        Credential c=(Credential)Marshal.PtrToStructure(pointer,typeof(Credential));
        if(c.CredentialBlobSize==0 || c.CredentialBlobSize>MaxBlob || c.CredentialBlob==IntPtr.Zero) Fail();
        byte[] bytes=new byte[(int)c.CredentialBlobSize];
        try {
          Marshal.Copy(c.CredentialBlob,bytes,0,bytes.Length);
          foreach(byte b in bytes) if(b<33 || b>126) Fail();
          Console.Out.Write("found\n");
          Console.Out.Write(Encoding.ASCII.GetString(bytes));
        } finally { Array.Clear(bytes,0,bytes.Length); }
      } finally { CredFree(pointer); }
      return;
    }
    if(operation=="save" && SafeSecret(secret)) {
      byte[] bytes=Encoding.ASCII.GetBytes(secret);
      IntPtr pointer=Marshal.AllocHGlobal(bytes.Length);
      try {
        Marshal.Copy(bytes,0,pointer,bytes.Length);
        Credential c=new Credential();
        c.Type=Generic; c.TargetName=target; c.UserName="Your Gear API";
        c.Persist=LocalMachine; c.CredentialBlobSize=(UInt32)bytes.Length; c.CredentialBlob=pointer;
        if(!CredWrite(ref c,0)) Fail();
      } finally {
        for(int i=0;i<bytes.Length;i++) Marshal.WriteByte(pointer,i,0);
        Marshal.FreeHGlobal(pointer); Array.Clear(bytes,0,bytes.Length);
      }
      Console.Out.Write("ok"); return;
    }
    if(operation=="clear" && secret.Length==0) {
      if(!CredDelete(target,Generic,0) && Marshal.GetLastWin32Error()!=NotFound) Fail();
      Console.Out.Write("ok"); return;
    }
    Fail();
  }
}
'@ | Out-Null
  [GearCredential]::Run()
  exit 0
} catch { exit 1 }
`;
