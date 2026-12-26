import { spawn } from 'node:child_process'
import { join } from 'node:path'

import type { Running } from './chats'

// Closes a session and what it started. Process ids are reused, so a process
// is only touched when it is provably the one in the record, and is held open
// from that check on so the id can't pass to another one in between.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$id = [int]$env:PHONE_PID
$self = [int]$env:PHONE_SELF
$startedAt = [long]$env:PHONE_STARTED
$procStart = [long]$env:PHONE_PROC_START
function Get-All { @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate | Where-Object { $_.CreationDate }) }
try { $main = [Diagnostics.Process]::GetProcessById($id); [void]$main.Handle; $start = $main.StartTime.ToFileTimeUtc() } catch [ArgumentException] { 'gone'; exit }
if ([long][Math]::Floor($start / 10000) - 11644473600000 -gt $startedAt) { 'other'; exit }
if ($procStart -gt 0 -and [Math]::Abs($start - $procStart) -gt 10000) { 'other'; exit }

$tree = @{ $id = $main.StartTime }
$held = New-Object Collections.ArrayList
function Add-Children {
  $all = Get-All
  do {
    $found = $false
    foreach ($p in $all) {
      $child = [int]$p.ProcessId; $parent = [int]$p.ParentProcessId
      # A parent id can be a reused one too: a child is never older.
      if ($tree.ContainsKey($child) -or -not $tree.ContainsKey($parent) -or $p.CreationDate -lt $tree[$parent].AddMilliseconds(-1)) { continue }
      try {
        $q = [Diagnostics.Process]::GetProcessById($child); [void]$q.Handle
        if ([Math]::Abs(($q.StartTime - $p.CreationDate).TotalMilliseconds) -gt 1) { continue }
      } catch { continue }
      $tree[$child] = $p.CreationDate
      [void]$held.Add($q)
      $found = $true
    }
  } while ($found)
}
Add-Children
if ($tree.ContainsKey($self)) { 'self'; exit }
# The session first, so it doesn't react to its commands ending.
$main.Kill()
if (-not $main.WaitForExit(5000)) { 'failed'; exit }
Add-Children
foreach ($q in $held) { try { $q.Kill() } catch { } }
'closed'
`

// 'other': the record is left over, and its id belongs to another program now.
// 'self': this helper was started from within that session.
export type Closed = 'closed' | 'gone' | 'other' | 'self' | 'failed'

export function closeSession(r: Running, self = process.pid): Promise<Closed> {
  if (process.platform !== 'win32') return Promise.resolve('failed')

  return new Promise(done => {
    const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 20_000,
      env: {
        ...process.env,
        PHONE_PID: String(r.pid),
        PHONE_SELF: String(self),
        PHONE_STARTED: String(Math.floor(Number(r.startedAt)) || 0),
        PHONE_PROC_START: /^\d+$/.test(String(r.procStart)) ? String(r.procStart) : '0',
      },
    })
    let said = ''
    child.stdout.on('data', d => (said += d))
    child.on('error', () => done('failed'))
    child.on('close', () => {
      const word = said.trim() as Closed
      done(['closed', 'gone', 'other', 'self'].includes(word) ? word : 'failed')
    })
  })
}
