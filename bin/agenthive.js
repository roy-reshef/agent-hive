#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Dashboard entry for `agenthive serve`. Launches the ingest service and the
// Next.js standalone server in the same Node process tree without a shell
// dependency.

const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");

const pkgRoot = path.resolve(__dirname, "..");
const standaloneRoot = path.join(pkgRoot, ".next", "standalone");
const serverEntry = path.join(standaloneRoot, "server.js");
const ingestEntry = path.join(pkgRoot, "ingest", "dist", "index.js");
const logLevel = (
  process.env.AGENTHIVE_LOG_LEVEL ||
  "warn"
).toLowerCase();
const verboseLogs = logLevel === "debug";
const silentLogs = logLevel === "silent";
// Child log lines kept in memory, printed when a child fails.
const maxBufferedLines = 200;
const recentLogs = [];

function keyLog(message) {
  if (!silentLogs) console.log(message);
}

function rememberLog(label, stream, chunk) {
  const text = chunk.toString();
  if (verboseLogs) {
    const output = stream === "stderr" ? process.stderr : process.stdout;
    output.write(text);
  }

  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    recentLogs.push(`[${label}:${stream}] ${line}`);
    while (recentLogs.length > maxBufferedLines) recentLogs.shift();
  }
}

function flushRecentLogs(reason) {
  if (silentLogs || recentLogs.length === 0) return;
  console.error(`[agenthive] ${reason}`);
  console.error(`[agenthive] recent child logs:`);
  for (const line of recentLogs) {
    console.error(line);
  }
}

function spawnManaged(label, command, args, options) {
  // WHY no Semgrep finding: command is always process.execPath (the callers below), never user input.
  // nosemgrep: javascript.lang.security.detect-child-process.detect-child-process
  const child = spawn(command, args, {
    ...options,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => rememberLog(label, "stdout", chunk));
  child.stderr.on("data", (chunk) => rememberLog(label, "stderr", chunk));
  child.on("error", (err) => {
    console.error(`[agenthive] failed to start ${label}: ${err.message}`);
    flushRecentLogs(`${label} failed to spawn`);
    exitWith(1);
  });
  return child;
}

for (const [label, entry] of [
  ["Next.js standalone server", serverEntry],
  ["ingest service", ingestEntry],
]) {
  if (!fs.existsSync(entry)) {
    console.error(`[agenthive] missing ${label} at ${entry}`);
    console.error("[agenthive] run scripts/install.sh to build it.");
    process.exit(1);
  }
}

const port = process.env.PORT || "3030";
const ingestPort = process.env.INGEST_PORT || "8078";
const ingestDbPath =
  process.env.INGEST_DB_PATH ||
  path.join(os.homedir(), ".agenthive", "ingest.db");

fs.mkdirSync(path.dirname(ingestDbPath), { recursive: true });

const baseEnv = {
  ...process.env,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  AGENTHIVE_LOG_LEVEL: logLevel,
  INGEST_PORT: ingestPort,
  INGEST_DB_PATH: ingestDbPath,
  // Session shells run scripts/agenthive-pane.sh with scripts/tmux/agenthive.tmux.conf.
  AGENTHIVE_ROOT: pkgRoot,
};

const ingest = spawnManaged("ingest", process.execPath, [ingestEntry], {
  env: baseEnv,
});

keyLog(`[agenthive] dashboard: http://localhost:${port}`);
const server = spawnManaged("dashboard", process.execPath, [serverEntry], {
  cwd: standaloneRoot,
  env: { ...baseEnv, PORT: port, HOSTNAME: process.env.HOSTNAME || "127.0.0.1" },
});

// WHY a time limit: Next.js waits for every open browser connection before it
// exits, and a live stream (events, terminal) can stay open for minutes. A stop
// must not depend on the browser.
const FORCE_STOP_MS = 5000;

let shuttingDown = false;
/**
 * Ask both children to stop, and force them after FORCE_STOP_MS.
 *
 * @param {NodeJS.Signals} signal - The signal to send to the children
 */
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (verboseLogs) keyLog(`[agenthive] received ${signal}, shutting down`);
  for (const child of [ingest, server]) {
    if (!child.killed) child.kill(signal);
  }
  // unref: a normal stop must not wait for this timer.
  setTimeout(forceStop, FORCE_STOP_MS).unref();
}

/**
 * Kill (SIGKILL) each child that still runs, and name it in the log.
 *
 * WHY only running children: a child that has exited may have a new process
 * with its pid.
 */
function forceStop() {
  for (const [label, child] of [["ingest", ingest], ["dashboard", server]]) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    keyLog(`[agenthive] ${label} did not stop; killing it`);
    child.kill("SIGKILL");
  }
}

// WHY a second signal forces: a second Ctrl+C means "stop now". Only a signal
// from outside does this; exitWith() also calls shutdown(), and must not kill
// ingest while it closes its database.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!shuttingDown) {
      keyLog("[agenthive] stopping; press Ctrl+C again to force");
      shutdown(signal);
    } else {
      forceStop();
    }
  });
}

let exiting = false;
function exitWith(code) {
  if (exiting) return;
  exiting = true;
  process.exitCode = code ?? 0;
  shutdown("SIGTERM");
}

server.on("exit", (code, signal) => {
  if (shuttingDown || signal) {
    exitWith(0);
  } else {
    if ((code ?? 0) !== 0) {
      flushRecentLogs(`dashboard exited unexpectedly (code=${code})`);
    }
    exitWith(code ?? 0);
  }
});

ingest.on("exit", (code, signal) => {
  if (shuttingDown || exiting) return;
  flushRecentLogs(
    `ingest exited unexpectedly (code=${code} signal=${signal})`,
  );
  exitWith(code ?? 1);
});
