-- AgentHive ingest index: the Claude Code session files, parsed into SQLite,
-- plus the user's session notes, mission pins and metrics log.
--
-- WHAT: the complete schema. ingest/db/index.ts runs this file at each start.
-- To change the schema, edit this file and raise SCHEMA_VERSION in
-- ingest/db/index.ts: ingest then rebuilds the index from the session files
-- and keeps session_notes, mission_pins and the metrics log.

-- ============================================================================
-- Sessions
-- ============================================================================

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,

  -- Source identification
  source TEXT NOT NULL,
  project TEXT NOT NULL,
  name TEXT,

  -- Missions page: the user gave the name (/rename), and claude's latest recap
  user_named INTEGER NOT NULL DEFAULT 0 CHECK(user_named IN (0, 1)),
  recap TEXT,
  recap_at TEXT,

  -- Timestamps
  started_at TEXT,
  ended_at TEXT,

  status TEXT NOT NULL CHECK(status IN ('active', 'idle', 'aborted', 'error', 'unknown')),

  -- Relationships
  root_session_id TEXT,
  parent_session_id TEXT,
  relationship_type TEXT CHECK(relationship_type IN ('root', 'subagent', 'fork', 'continuation')),

  -- Metrics
  message_count INTEGER NOT NULL DEFAULT 0,
  user_message_count INTEGER NOT NULL DEFAULT 0,
  total_output_tokens INTEGER,
  total_input_tokens INTEGER NOT NULL DEFAULT 0,
  total_cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  total_cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  total_reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,

  has_tool_calls INTEGER NOT NULL DEFAULT 0 CHECK(has_tool_calls IN (0, 1)),

  -- File provenance
  file_path TEXT NOT NULL,
  file_size INTEGER,
  file_mtime TEXT,
  file_hash TEXT,
  last_sync_at TEXT,

  -- Context metadata
  cwd TEXT,
  git_branch TEXT,

  -- Identifiers as the session file writes them
  source_session_id TEXT,
  source_version TEXT,

  -- Parser metadata
  parser_malformed_lines INTEGER NOT NULL DEFAULT 0,
  is_truncated INTEGER NOT NULL DEFAULT 0 CHECK(is_truncated IN (0, 1)),
  termination_status TEXT,

  FOREIGN KEY (root_session_id) REFERENCES sessions(id) ON DELETE SET NULL,
  FOREIGN KEY (parent_session_id) REFERENCES sessions(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_source_project ON sessions(source, project);
CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_source_started_at ON sessions(source, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_root_session_id ON sessions(root_session_id);
CREATE INDEX IF NOT EXISTS idx_sessions_parent_session_id ON sessions(parent_session_id);

-- ============================================================================
-- Messages
-- ============================================================================

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,

  role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system', 'tool_result')),
  content TEXT NOT NULL,
  timestamp TEXT,
  model TEXT,

  has_tool_use INTEGER NOT NULL DEFAULT 0 CHECK(has_tool_use IN (0, 1)),

  -- Turn provenance
  turn_id TEXT,
  turn_index INTEGER,
  is_real_user_input INTEGER NOT NULL DEFAULT 0 CHECK(is_real_user_input IN (0, 1)),

  -- Token usage (JSON string of the TokenUsage interface)
  token_usage_json TEXT,

  -- Where the message is in the session file
  source_file TEXT,
  source_line INTEGER,

  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
  UNIQUE(session_id, ordinal)
);

CREATE INDEX IF NOT EXISTS idx_messages_session_id ON messages(session_id);
CREATE INDEX IF NOT EXISTS idx_messages_session_ordinal ON messages(session_id, ordinal);
CREATE INDEX IF NOT EXISTS idx_messages_session_turn_index ON messages(session_id, turn_index);

-- ============================================================================
-- Tool calls
-- ============================================================================

CREATE TABLE IF NOT EXISTS tool_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  -- The message that made the call (messages.ordinal)
  message_ordinal INTEGER NOT NULL,

  tool_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT CHECK(category IN ('Bash', 'Edit', 'Read', 'Grep', 'Task', 'Agent', 'Other')),

  input_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'success', 'error')),
  error TEXT,
  duration_ms INTEGER,

  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tool_calls_session_id ON tool_calls(session_id);
CREATE INDEX IF NOT EXISTS idx_tool_calls_message_ordinal ON tool_calls(message_ordinal);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tool_calls_session_tool_id_unique
  ON tool_calls(session_id, tool_id);

-- ============================================================================
-- Tool result events
-- ============================================================================

CREATE TABLE IF NOT EXISTS tool_result_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool_call_id INTEGER NOT NULL,

  timestamp TEXT,
  content TEXT NOT NULL,
  is_partial INTEGER NOT NULL DEFAULT 0 CHECK(is_partial IN (0, 1)),
  -- sha1 of content (toolResultContentHash). The unique index uses it, not the
  -- text, so a long tool output does not make a large index.
  content_hash TEXT,

  FOREIGN KEY (tool_call_id) REFERENCES tool_calls(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tool_result_events_tool_call_id ON tool_result_events(tool_call_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tool_result_events_unique
  ON tool_result_events(tool_call_id, COALESCE(timestamp, ''), content_hash, is_partial);

-- ============================================================================
-- Subagent links
-- ============================================================================

CREATE TABLE IF NOT EXISTS subagent_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,

  -- The child session. WHY no foreign key: the child row may not be indexed yet.
  subagent_session_id TEXT NOT NULL,
  subagent_source TEXT NOT NULL,
  relationship TEXT NOT NULL CHECK(relationship IN ('spawned', 'attached')),

  -- Ordinal of the message or tool call that spawned or attached the child
  message_ordinal INTEGER,

  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_subagent_links_session_id ON subagent_links(session_id);
CREATE INDEX IF NOT EXISTS idx_subagent_links_message_ordinal ON subagent_links(message_ordinal);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subagent_links_unique
  ON subagent_links(
    session_id,
    subagent_session_id,
    relationship,
    COALESCE(message_ordinal, -1)
  );

-- ============================================================================
-- Daily token rollups
-- ============================================================================

-- Rows come from event-level token usage when there is one, from message-level
-- usage when not, and from the session totals as the last fallback.
CREATE TABLE IF NOT EXISTS session_token_daily (
  session_id TEXT NOT NULL,
  source TEXT NOT NULL,
  project TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  -- The messages' model; '' when unknown (readers then use the session's
  -- latest model).
  model TEXT NOT NULL DEFAULT '',
  attribution TEXT NOT NULL CHECK(attribution IN ('event', 'message', 'session')),
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, usage_date, model),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_session_token_daily_source_date
  ON session_token_daily(source, usage_date);
CREATE INDEX IF NOT EXISTS idx_session_token_daily_project_date
  ON session_token_daily(project, usage_date);

-- ============================================================================
-- Ingest file cursors: where incremental sync stopped in each session file
-- ============================================================================

CREATE TABLE IF NOT EXISTS ingest_file_cursors (
  source_type TEXT NOT NULL,
  file_path TEXT NOT NULL,
  session_id TEXT,
  file_size INTEGER NOT NULL,
  file_mtime TEXT,
  file_inode INTEGER,
  file_device INTEGER,
  parser_version TEXT NOT NULL,
  last_message_ordinal INTEGER NOT NULL DEFAULT -1,
  last_turn_index INTEGER NOT NULL DEFAULT -1,
  last_success_at TEXT,
  last_fallback_reason TEXT,
  -- The provider's resume state (JSON), such as the byte offset it read to
  provider_state TEXT,
  PRIMARY KEY (source_type, file_path),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ingest_file_cursors_session_id
  ON ingest_file_cursors(session_id);

-- ============================================================================
-- Session notes: what the user wrote. The only data that is not in the
-- session files, so a rebuild of the index keeps it.
-- ============================================================================

-- WHY no foreign key to sessions: a rebuild of the sessions table must not
-- delete what the user wrote. Retention deletes a note together with its
-- session (db/retention.ts).
CREATE TABLE IF NOT EXISTS session_notes (
  session_id TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ============================================================================
-- Mission pins: the missions the user pinned on the Missions page. User data,
-- so a rebuild of the index keeps it, as it keeps the notes (db/pins.ts).
-- ============================================================================

-- pin_key: "<profile>\n<name>" for a name you gave, the session id for a
-- session you did not name. session_id and file_path: the newest session of
-- the mission, whose transcript AgentHive keeps a copy of (sync/pin-copies.ts).
CREATE TABLE IF NOT EXISTS mission_pins (
  pin_key TEXT PRIMARY KEY,
  profile TEXT NOT NULL,
  name TEXT NOT NULL,
  session_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  pinned_at TEXT NOT NULL
);

-- ============================================================================
-- Metrics log: when each live agent worked or waited, and when you looked at
-- a session page (db/metrics-log.ts). User data that the session files do not
-- hold, so a rebuild of the index leaves both tables in place.
-- ============================================================================

-- One row each time a live agent starts a new phase. phase: 'working', a
-- waiting reason (question, permission, turn_done, interrupted, new_session),
-- or 'gone' when it left the live agents. at: when the phase began. since:
-- the agent's stateSince then, which tells two waits of one kind apart. A
-- phase ends at the next row of its session.
CREATE TABLE IF NOT EXISTS agent_phases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  phase TEXT NOT NULL,
  at TEXT NOT NULL,
  since TEXT
);

CREATE INDEX IF NOT EXISTS idx_agent_phases_at ON agent_phases(at);
CREATE INDEX IF NOT EXISTS idx_agent_phases_session ON agent_phases(session_id, id);

-- One row each time you look at a session page after its agent changed phase
-- (lib/hive/seen-sessions.ts sends it).
CREATE TABLE IF NOT EXISTS session_seen (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_session_seen_session ON session_seen(session_id, at);

-- ============================================================================
-- Reminders: what you want to see at a set time (db/reminders.ts). User data
-- that the session files do not hold, so a rebuild of the index leaves the
-- table in place, as it leaves the metrics log.
-- ============================================================================

-- due_at: when it is due. fired_at: when ingest showed it; NULL while it
-- waits. done_at: when you marked it done; NULL while it is open. All ISO UTC,
-- so text order is time order.
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  due_at TEXT NOT NULL,
  fired_at TEXT,
  done_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_reminders_due_at ON reminders(due_at);

-- ============================================================================
-- Automation settings: the values you changed in Settings > Automation, for
-- each profile (db/automation-settings.ts). User data that the session files
-- do not hold, so a rebuild of the index leaves the table in place.
-- ============================================================================

-- A setting with no row has its default (ingest/automation/settings.ts).
-- value: the value as JSON. updated_at: ISO UTC.
CREATE TABLE IF NOT EXISTS automation_settings (
  profile TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (profile, key)
);

-- ============================================================================
-- Factory items: the work items of the software factory, one row for each
-- loop agent that AgentHive started (db/factory-items.ts). User data that the
-- session files do not hold, so a rebuild of the index leaves the table in place.
-- ============================================================================

-- id: in the branch, the item folder and the tmux session name.
-- item_key: the id you or the tracker gave, such as RES-190.
-- repo: the work folder of the profile when the item started.
-- folder: the item folder (the plan file and a worktree for each repository).
-- branch: the branch of the item in each of its repositories.
-- tmux_session: the loop agent's tmux session.
-- plan_approved_at: when you, or AgentHive for a plan that needs no
-- approval, approved the plan (ISO UTC), or NULL.
-- coder_runs: how many times the gate let the coder start.
CREATE TABLE IF NOT EXISTS factory_items (
  id TEXT PRIMARY KEY,
  profile TEXT NOT NULL,
  item_key TEXT NOT NULL,
  title TEXT NOT NULL,
  link TEXT NOT NULL,
  repo TEXT NOT NULL,
  folder TEXT NOT NULL,
  branch TEXT NOT NULL,
  tmux_session TEXT NOT NULL,
  created_at TEXT NOT NULL,
  plan_approved_at TEXT,
  coder_runs INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_factory_items_tmux ON factory_items(tmux_session);
CREATE INDEX IF NOT EXISTS idx_factory_items_profile ON factory_items(profile);

-- The repositories of the plan of a work item: the Repositories list of its
-- plan file (automation/plan-repos.ts). User data, kept on a rebuild.
-- path: the repository in the work folder, such as app or team/app; its
-- worktree is the same path in the item folder.
-- kind: existing (in the work folder), clone or new.
-- url: the clone URL; '' for existing and new.
-- worktree: the worktree, once AgentHive made it; else NULL.
-- error: why AgentHive could not make it; else NULL.
CREATE TABLE IF NOT EXISTS factory_item_repos (
  item_id TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  worktree TEXT,
  error TEXT,
  PRIMARY KEY (item_id, path)
);

-- The checks of the plan of a work item: the Checks list of its plan file.
-- AgentHive runs each command in the worktree of its repository before the
-- code critic starts (automation/checks.ts). User data, kept on a rebuild.
CREATE TABLE IF NOT EXISTS factory_item_checks (
  item_id TEXT NOT NULL,
  path TEXT NOT NULL,
  command TEXT NOT NULL,
  PRIMARY KEY (item_id, path)
);

-- The loops of a work item, as its gate counts them (automation/gate.ts).
-- User data, kept on a rebuild. A row is made on the first count.
-- plan_critic_runs, code_critic_runs: how many times each critic started.
-- check_fails: how many times in a row the checks failed.
-- coder_unchecked: 1 after the coder starts, 0 after the checks ran.
CREATE TABLE IF NOT EXISTS factory_item_loops (
  item_id TEXT PRIMARY KEY,
  plan_critic_runs INTEGER NOT NULL DEFAULT 0,
  code_critic_runs INTEGER NOT NULL DEFAULT 0,
  check_fails INTEGER NOT NULL DEFAULT 0,
  coder_unchecked INTEGER NOT NULL DEFAULT 0
);

-- The rules that the lessons of a work item propose (automation/lessons.ts).
-- User data, kept on a rebuild.
-- agent: sanitizer, planner, coder, critic or loop.
-- status: open (it waits for you), approved (it is in the Learned rules
-- setting of its agent) or rejected.
CREATE TABLE IF NOT EXISTS factory_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  rule TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_factory_rules_item ON factory_rules(item_id);

-- ============================================================================
-- WAL mode
-- ============================================================================

PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
