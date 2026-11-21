/**
 * The open browser terminals.
 *
 * WHAT: a registry of pseudo-terminals, each running one tmux client that is
 * attached to a Claude Code session. Each gets a random id, which the browser
 * uses to send keys and size changes.
 *
 * WHY a tmux client per browser view: tmux then draws the full screen for
 * that view, and the terminal tab and the browser show the same claude
 * process. Closing a view kills only its tmux client; claude keeps running.
 *
 * @module ingest/terminal/hub
 */

import { randomUUID } from 'crypto';

/** The part of a node-pty IPty that terminal control uses. Tests pass a fake. */
export interface PtyLike {
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (event: { exitCode: number }) => void): { dispose(): void };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

/** Starts a program in a new pseudo-terminal. */
export type SpawnPty = (
  file: string,
  args: string[],
  options: { name: string; cols: number; rows: number; env: NodeJS.ProcessEnv },
) => PtyLike;

/** Registry of open terminals. */
export interface TerminalHub {
  /** Register a pty; returns its id. */
  add(pty: PtyLike): string;
  /** Send keys. False when the id is unknown. */
  write(id: string, data: string): boolean;
  /** Change the size. False when the id is unknown. */
  resize(id: string, cols: number, rows: number): boolean;
  /** Kill the pty (its tmux client) and forget it. */
  close(id: string): void;
  /** Forget a pty that exited by itself. */
  remove(id: string): void;
  /** How many are open. */
  size(): number;
}

/**
 * Create an empty terminal registry.
 *
 * @param newId - Id generator (tests pass a fixed one)
 */
export function createTerminalHub(newId: () => string = randomUUID): TerminalHub {
  const ptys = new Map<string, PtyLike>();
  return {
    add(pty) {
      const id = newId();
      ptys.set(id, pty);
      return id;
    },
    write(id, data) {
      const pty = ptys.get(id);
      if (!pty) return false;
      pty.write(data);
      return true;
    },
    resize(id, cols, rows) {
      const pty = ptys.get(id);
      if (!pty) return false;
      pty.resize(cols, rows);
      return true;
    },
    close(id) {
      const pty = ptys.get(id);
      ptys.delete(id);
      try {
        pty?.kill();
      } catch {
        // The pty exited already.
      }
    },
    remove(id) {
      ptys.delete(id);
    },
    size() {
      return ptys.size;
    },
  };
}

/**
 * Load node-pty on first use and give its spawn function.
 *
 * WHY lazy: node-pty is a native module. Where terminal control is off
 * (`pnpm dev`), ingest does not need it and must start without it.
 */
export async function loadNodePtySpawn(): Promise<SpawnPty> {
  const mod = (await import('node-pty')) as unknown as { spawn?: SpawnPty; default?: { spawn: SpawnPty } };
  const spawn = mod.spawn ?? mod.default?.spawn;
  if (!spawn) throw new Error('node-pty has no spawn export');
  return spawn;
}
