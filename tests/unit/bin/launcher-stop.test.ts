/**
 * Launcher stop tests (bin/agenthive.js)
 *
 * WHY: Next.js waits for every open browser connection before it exits, so a
 * stop could hang for minutes. The launcher must kill a child that does not
 * stop in time, a second Ctrl+C must kill it at once, and a child that stops
 * in time must not be killed.
 *
 * WHAT: each test copies the launcher into a temp dir next to two fake
 * children (the Next.js server and ingest), so no real build runs.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'

const LAUNCHER = path.join(process.cwd(), 'bin', 'agenthive.js')

/**
 * A fake child: it writes its pid to `<name>.pid` and runs until stopped.
 * With FAKE_<NAME>_IGNORE=1 it ignores SIGINT and SIGTERM, like a Next.js
 * server that waits for a browser connection. Else it writes `<name>.stopped`
 * after FAKE_<NAME>_DELAY_MS and exits, like ingest that closes its database.
 */
function fakeChild(name: string): string {
  const key = name.toUpperCase()
  return `
const fs = require('fs')
const path = require('path')
const dir = process.env.FAKE_DIR
fs.writeFileSync(path.join(dir, '${name}.pid'), String(process.pid))
setInterval(() => {}, 1000)
const stop = () => {
  if (process.env.FAKE_${key}_IGNORE === '1') return
  setTimeout(() => {
    fs.writeFileSync(path.join(dir, '${name}.stopped'), 'yes')
    process.exit(0)
  }, Number(process.env.FAKE_${key}_DELAY_MS || 0))
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
`
}

interface Run {
  dir: string
  launcher: ChildProcess
  output: () => string
  exited: Promise<number>
}

let dirs: string[] = []
let launchers: ChildProcess[] = []

afterEach(() => {
  for (const launcher of launchers) launcher.kill('SIGKILL')
  for (const dir of dirs) {
    for (const name of ['server', 'ingest']) {
      const file = path.join(dir, `${name}.pid`)
      if (existsSync(file)) {
        try { process.kill(Number(readFileSync(file, 'utf8')), 'SIGKILL') } catch { /* already gone */ }
      }
    }
    rmSync(dir, { recursive: true, force: true })
  }
  dirs = []
  launchers = []
})

/**
 * Start a copy of the launcher with fake children, and wait until both run.
 *
 * @param env - The FAKE_* settings of the fake children
 */
async function start(env: Record<string, string>): Promise<Run> {
  const dir = mkdtempSync(path.join(tmpdir(), 'agenthive-launcher-'))
  dirs.push(dir)
  mkdirSync(path.join(dir, 'bin'))
  mkdirSync(path.join(dir, '.next', 'standalone'), { recursive: true })
  mkdirSync(path.join(dir, 'ingest', 'dist'), { recursive: true })
  copyFileSync(LAUNCHER, path.join(dir, 'bin', 'agenthive.js'))
  writeFileSync(path.join(dir, '.next', 'standalone', 'server.js'), fakeChild('server'))
  writeFileSync(path.join(dir, 'ingest', 'dist', 'index.js'), fakeChild('ingest'))

  const launcher = spawn(process.execPath, [path.join(dir, 'bin', 'agenthive.js')], {
    env: { ...process.env, ...env, FAKE_DIR: dir, INGEST_DB_PATH: path.join(dir, 'db', 'ingest.db'), AGENTHIVE_LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  launchers.push(launcher)
  let output = ''
  launcher.stdout?.on('data', (chunk) => { output += String(chunk) })
  launcher.stderr?.on('data', (chunk) => { output += String(chunk) })
  const exited = new Promise<number>((resolve) => launcher.on('exit', () => resolve(Date.now())))

  for (let i = 0; i < 100 && !(existsSync(path.join(dir, 'server.pid')) && existsSync(path.join(dir, 'ingest.pid'))); i += 1) {
    await sleep(50)
  }
  return { dir, launcher, output: () => output, exited }
}

/** True while the fake child `name` of the run still runs. */
function running(run: Run, name: string): boolean {
  try {
    process.kill(Number(readFileSync(path.join(run.dir, `${name}.pid`), 'utf8')), 0)
    return true
  } catch {
    return false
  }
}

describe('launcher stop', () => {
  it('kills a child that does not stop within 5 s', async () => {
    const run = await start({ FAKE_SERVER_IGNORE: '1' })
    const sent = Date.now()
    run.launcher.kill('SIGTERM')
    const took = (await run.exited) - sent

    expect(took).toBeGreaterThanOrEqual(4500)
    expect(took).toBeLessThan(8000)
    expect(running(run, 'server')).toBe(false)
    expect(run.output()).toContain('[agenthive] dashboard did not stop; killing it')
    // ingest stopped on its own before the time limit.
    expect(existsSync(path.join(run.dir, 'ingest.stopped'))).toBe(true)
  }, 15_000)

  it('kills it at once on a second Ctrl+C', async () => {
    const run = await start({ FAKE_SERVER_IGNORE: '1' })
    run.launcher.kill('SIGINT')
    await sleep(300)
    expect(run.output()).toContain('press Ctrl+C again to force')
    const sent = Date.now()
    run.launcher.kill('SIGINT')
    const took = (await run.exited) - sent

    expect(took).toBeLessThan(2000)
    expect(running(run, 'server')).toBe(false)
  }, 15_000)

  it('does not kill ingest while it stops, when the dashboard stops first', async () => {
    const run = await start({ FAKE_INGEST_DELAY_MS: '1000' })
    const sent = Date.now()
    run.launcher.kill('SIGTERM')
    const took = (await run.exited) - sent

    expect(took).toBeLessThan(4000)
    expect(existsSync(path.join(run.dir, 'ingest.stopped'))).toBe(true)
    expect(existsSync(path.join(run.dir, 'server.stopped'))).toBe(true)
    expect(run.output()).not.toContain('killing it')
  }, 15_000)
})
