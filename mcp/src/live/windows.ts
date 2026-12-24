import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** A process of the game on this computer, whoever started it. */
export interface GameProcess { pid: number; commandLine: string; created: string; megabytes: number }

/** Every Astroneer running on this computer. */
export async function gameProcesses(): Promise<GameProcess[]> {
  // Without the encoding named, a path with an accent comes back in the console's code page.
  const query = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name='Astro-Win64-Shipping.exe'\" | ForEach-Object { @{ pid = $_.ProcessId; commandLine = [string]$_.CommandLine; created = $_.CreationDate.ToUniversalTime().ToString('o'); megabytes = [int]($_.WorkingSetSize / 1MB) } } | ConvertTo-Json -Compress";
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", query], { windowsHide: true });
  if (stdout.trim() === "") {
    return [];
  }
  const found = JSON.parse(stdout) as GameProcess | GameProcess[];
  return Array.isArray(found) ? found : [found];
}

/** Does something to the window of a process: writes a picture of it to a file, or puts it behind the others. */
export async function window(pid: number, what: { picture: string } | "behind"): Promise<string> {
  const script = join(import.meta.dirname, "window.ps1");
  const args = what === "behind" ? ["-Behind"] : ["-Picture", what.picture];
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-ProcessId", String(pid), ...args], { windowsHide: true });
  return stdout.trim();
}
