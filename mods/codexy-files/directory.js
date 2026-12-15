// Adapted from Herdr Desktop v0.1.21 (defaults/mods/files/main.js) for Codexy Herdr.
import { spaces, panes, focused, exec, settings, window } from "herdr";

export function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
export const key = () => JSON.stringify(location());
export const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
export const PER_FOLDER = 500, TOTAL = 5000;
export const local = on => !on && !(window()?.platform === "windows" && settings()?.wsl);

const listWindows = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Get-ChildItem -LiteralPath . -Force -ErrorAction Stop |
  Where-Object Name -ne '.git' |
  Select-Object -First 501 |
  ForEach-Object {
    $folder = $_.PSIsContainer
    if ($folder -and $_.LinkType) {
      $parent = [IO.Path]::GetDirectoryName($_.FullName)
      $folder = $_.Target -and [IO.Directory]::Exists([IO.Path]::Combine($parent, $_.Target[0]))
    }
    @{name=$_.Name; dir=$folder}
  } | ConvertTo-Json -Compress
`;

async function windowsDirectory(cwd, on) {
  const r = await exec("powershell", ["-NoProfile", "-Command", listWindows], { cwd, on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const result = JSON.parse(r.stdout || "[]");
  return Array.isArray(result) ? result : [result];
}

export async function directory(path, on) {
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory(path, on);
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory(path, on);
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}
