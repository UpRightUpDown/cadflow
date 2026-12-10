import { spawn } from 'node:child_process';
import { z } from 'zod';

/**
 * The Onshape account that test profiles sign in with. It lives in Windows Credential Manager as a
 * generic credential, so Windows encrypts it to the person's Windows account and it never sits in a
 * repository, a log or a file an agent could copy. Store it once with
 * `node packages/testing/src/onshape-sign-in.ts --store <email file> <password file>`.
 */
export interface OnshapeAccount {
  email: string;
  password: string;
}

export const accountTarget = 'cadflow/onshape-test-account';

const account = z.object({ email: z.string().min(1), password: z.string().min(1) });

// Credential Manager has no command that reads a password back, so this calls its API. The values go
// through stdin and stdout only, never a command line another process could read.
const credentials = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CadflowCredentials {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Credential {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public long LastWritten; public int BlobSize; public IntPtr Blob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWriteW(ref Credential credential, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDeleteW(string target, int type, int flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr buffer);
  const int Generic = 1, LocalMachine = 2, NotFound = 1168;
  public static string[] Read(string target) {
    IntPtr found;
    if (!CredReadW(target, Generic, 0, out found)) {
      if (Marshal.GetLastWin32Error() == NotFound) return null;
      throw new System.ComponentModel.Win32Exception();
    }
    try {
      var c = (Credential)Marshal.PtrToStructure(found, typeof(Credential));
      return new[] { c.UserName, Marshal.PtrToStringUni(c.Blob, c.BlobSize / 2) };
    } finally { CredFree(found); }
  }
  public static void Write(string target, string user, string secret) {
    var blob = Marshal.StringToCoTaskMemUni(secret);
    try {
      var c = new Credential { Type = Generic, TargetName = target, UserName = user, Blob = blob, BlobSize = secret.Length * 2, Persist = LocalMachine };
      if (!CredWriteW(ref c, 0)) throw new System.ComponentModel.Win32Exception();
    } finally { Marshal.ZeroFreeCoTaskMemUnicode(blob); }
  }
  public static void Delete(string target) {
    if (!CredDeleteW(target, Generic, 0) && Marshal.GetLastWin32Error() != NotFound) throw new System.ComponentModel.Win32Exception();
  }
}
'@
$given = [Console]::In.ReadToEnd() | ConvertFrom-Json
switch ($given.action) {
  'read' { $found = [CadflowCredentials]::Read($given.target); if ($found) { @{ email = $found[0]; password = $found[1] } | ConvertTo-Json -Compress } else { 'null' } }
  'store' { [CadflowCredentials]::Write($given.target, $given.email, $given.password); 'null' }
  'forget' { [CadflowCredentials]::Delete($given.target); 'null' }
}
`;

function run(given: Record<string, string>): Promise<unknown> {
  if (process.platform !== 'win32') return Promise.reject(new Error('The Onshape test account is kept in Windows Credential Manager, so this needs Windows.'));
  const encoded = Buffer.from(credentials, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
  child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
  // PowerShell reads stdin in the console's code page; escaping every non-ASCII character keeps it intact.
  child.stdin.end(JSON.stringify(given).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      // stderr never holds a value: PowerShell reports only the failing call.
      if (code !== 0) return reject(new Error(`Windows Credential Manager failed: ${err.trim() || `exit code ${code}`}`));
      try {
        resolve(JSON.parse(out.trim()));
      } catch {
        reject(new Error('Windows Credential Manager answered with something that is not JSON.'));
      }
    });
  });
}

/** The stored account, or null when none is stored yet. */
export async function readAccount(target = accountTarget): Promise<OnshapeAccount | null> {
  const found = await run({ action: 'read', target });
  return found === null ? null : account.parse(found);
}

export async function storeAccount(given: OnshapeAccount, target = accountTarget): Promise<void> {
  const { email, password } = account.parse(given);
  await run({ action: 'store', target, email, password });
}

export async function forgetAccount(target = accountTarget): Promise<void> {
  await run({ action: 'forget', target });
}
