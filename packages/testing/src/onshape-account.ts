import { spawn } from 'node:child_process';
import { z } from 'zod';

/**
 * The Onshape account that test profiles sign in with. It lives in Windows Credential Manager, so
 * Windows encrypts it to the person's Windows account (and syncs it to their other Windows devices
 * if they sync passwords) and it never sits in a repository, a log or a file an agent could copy. Store it once with
 * `node packages/testing/src/onshape-sign-in.ts --store <email file> <password file>`.
 */
export interface OnshapeAccount {
  email: string;
  password: string;
}

export const accountTarget = 'cadflow/onshape-test-account';

const account = z.object({ email: z.string().min(1), password: z.string().min(1) });

// Windows' PasswordVault keeps it in Credential Manager (under Web Credentials) with no code to
// compile, so each call is one short PowerShell start. The values go through stdin and stdout only,
// never a command line another process could read.
const credentials = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[void][Windows.Security.Credentials.PasswordVault, Windows.Security.Credentials, ContentType = WindowsRuntime]
$vault = New-Object Windows.Security.Credentials.PasswordVault
$given = [Console]::In.ReadToEnd() | ConvertFrom-Json
# FindAllByResource throws when nothing is stored under the name (0x80070490); any other failure is real.
$stored = @(try { $vault.FindAllByResource($given.target) } catch { if ($_.Exception.InnerException.HResult -ne -2147023728) { throw } })
switch ($given.action) {
  'read' { if ($stored.Count -gt 0) { $stored[0].RetrievePassword(); @{ email = $stored[0].UserName; password = $stored[0].Password } | ConvertTo-Json -Compress } else { 'null' } }
  # Added before the old entry goes, so a failed store never loses the account. Adding the same email replaces its password.
  'store' { $vault.Add((New-Object Windows.Security.Credentials.PasswordCredential($given.target, $given.email, $given.password))); $stored | Where-Object { $_.UserName -ne $given.email } | ForEach-Object { $vault.Remove($_) }; 'null' }
  'forget' { $stored | ForEach-Object { $vault.Remove($_) }; 'null' }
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
