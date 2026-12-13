// Exécuter uniquement sur un hôte Windows équipé de la CLI Windows Sandbox.
// Les opérations d'installation sont limitées à l'instance créée par ce script.
import { spawnSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, copyFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const id = randomUUID(),
  dir = resolve(".local/wsb-" + id),
  input = join(dir, "in"),
  output = join(dir, "out");
mkdirSync(input, { recursive: true });
mkdirSync(output);
const publicBuild = process.argv.includes("--public");
copyFileSync(
  publicBuild
    ? "release/public/Impulsion-Music-0.1.0-x64-setup.exe"
    : "release/Impulsion-Music-0.1.0-x64-setup.exe",
  join(input, "setup.exe"),
);
const wsb = (action, ...args) => {
  const r = spawnSync("wsb.exe", [action, "--id", id, ...args], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 300000,
  });
  if (r.status !== 0) throw Error(r.stderr || r.stdout || r.error?.message);
  return r.stdout;
};
function run(cmd) {
  assert.equal(
    JSON.parse(wsb("exec", "-r", "ExistingLogin", "-c", cmd, "--raw")).ExitCode,
    0,
  );
}
const check = (cmd) => run("powershell.exe -NoProfile -Command " + cmd);
const log = (name) => readFileSync(join(output, name + ".txt"), "utf16le");
const install = () =>
  run(String.raw`C:\ImpulsionInput\setup.exe /S /D=C:\ImpulsionValidation`);
function test() {
  check(
    String.raw`$p=Start-Process C:\ImpulsionValidation\impulsion.exe -WindowStyle Hidden -PassThru; Start-Sleep -Seconds 9; Get-Process impulsion | Format-List Id,MainWindowTitle,Responding | Out-File C:\ImpulsionOutput\open.txt; Get-FileHash C:\ImpulsionValidation\binaries\*.exe | Format-List Hash | Out-File C:\ImpulsionOutput\tools.txt; $p.CloseMainWindow(); Start-Sleep -Seconds 4`,
  );
  assert.match(log("open"), /Impulsion Music/);
  assert.match(log("open"), /True/);
  if (publicBuild) {
    check(
      String.raw`@(Get-ChildItem C:\ImpulsionValidation\binaries -Recurse -Filter *.exe -ErrorAction Stop).Count | Out-File C:\ImpulsionOutput\count.txt`,
    );
    assert.equal(log("count").trim(), "0");
  } else {
    for (const rec of Object.values(
      JSON.parse(readFileSync("src-tauri/binaries/tool-lock.json", "utf8")),
    ))
      assert(log("tools").toLowerCase().includes(rec.sha256));
  }
  console.log(log("open"));
}
wsb(
  "start",
  "--config",
  "<Configuration><Networking>Disable</Networking><ClipboardRedirection>Disable</ClipboardRedirection></Configuration>",
);
try {
  spawn("wsb.exe", ["connect", "--id", id], {
    windowsHide: true,
    stdio: "ignore",
  }).unref();
  let ready = false;
  for (let i = 0; i < 30; i++) {
    await wait(2500);
    try {
      run("whoami.exe");
      ready = true;
      break;
    } catch {}
  }
  assert(ready, "Session Sandbox indisponible");
  wsb("share", "-f", input, "-s", "C:\\ImpulsionInput");
  wsb("share", "-f", output, "-s", "C:\\ImpulsionOutput", "--allow-write");
  check(
    String.raw`Set-Content -Path $env:USERPROFILE\Music\controle.txt -Value controle`,
  );
  install();
  test();
  run("C:\\ImpulsionValidation\\uninstall.exe /S");
  await wait(6000);
  check(
    String.raw`Test-Path C:\ImpulsionValidation\impulsion.exe | Out-File C:\ImpulsionOutput\removed.txt; Test-Path $env:LOCALAPPDATA\be.raph.impulsion.pc\music.sqlite | Out-File -Append C:\ImpulsionOutput\removed.txt; Get-Content $env:USERPROFILE\Music\controle.txt | Out-File -Append C:\ImpulsionOutput\removed.txt`,
  );
  assert.match(log("removed"), /False\s+True\s+controle/);
  install();
  test();
  console.log("Cycle terminé.", output);
} finally {
  wsb("stop");
}
