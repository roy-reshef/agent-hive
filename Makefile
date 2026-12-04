# Makefile: the common AgentHive actions in one place: run the dashboard,
# install, claude sessions, development and maintenance. `make` lists them.
#
# WHY a thin wrapper: the logic lives in scripts/, where the bash suites test
# it, so `make <target>` and `agenthive <command>` behave the same.

# Claude config dirs (one profile each) for start, restart and serve.
# WHY wildcard: it keeps the dirs that exist. A missing dir stops agenthive start.
DIRS ?= $(wildcard $(HOME)/.claude-personal $(HOME)/.claude)
# Host-mode SQLite index: the default of bin/agenthive.js.
DB := $(or $(INGEST_DB_PATH),$(HOME)/.agenthive/ingest.db)

AGENTHIVE := scripts/agenthive-cli.sh
PNPM := COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm
SCRIPT_TESTS := scripts/test_agenthive_cli.sh scripts/test_install.sh scripts/test_makefile.sh

# WHY: the native modules are built for the node of scripts/install.sh
# (Node 24). Another node on PATH, such as the shell default, cannot load
# better-sqlite3 ("did not self-register").
NODE_BIN := $(shell cat .agenthive-node 2>/dev/null)
ifneq ($(NODE_BIN),)
export PATH := $(dir $(NODE_BIN)):$(PATH)
endif

.DEFAULT_GOAL := help
.PHONY: help start stop restart status logs serve install reinstall uninstall update \
  sessions kill-session kill-sessions deps dev test typecheck lint check \
  doctor clean db-reset

help: ## list the targets
	@awk 'BEGIN { FS = ":.*## " } /^##@/ { printf "\n%s\n", substr($$0, 5) } /^[a-z-]+:.*## / { printf "  %-14s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo
	@echo "Attach a terminal to a claude session: agenthive attach <session-id>"

##@ Dashboard (http://127.0.0.1:3030)
start: ## start the dashboard in the background (DIRS="<dir> ..." sets the profiles)
	@$(AGENTHIVE) start $(DIRS)

stop: ## stop the dashboard; claude sessions keep running
	@$(AGENTHIVE) stop

restart: ## stop, then start with DIRS
	@$(AGENTHIVE) stop
	@$(AGENTHIVE) start $(DIRS)

status: ## show if the dashboard runs
	@$(AGENTHIVE) status || true

logs: ## follow the dashboard log
	@$(AGENTHIVE) logs

serve: ## run the dashboard in the foreground (Ctrl+C stops it)
	@$(AGENTHIVE) serve $(DIRS)

##@ Install
install: ## build with Node 24 and link ~/.local/bin/agenthive
	@scripts/install.sh

# WHY one make per target: a single "$(MAKE) stop install start" may run the
# three at the same time under make -j. DIRS goes to start through MAKEFLAGS.
reinstall: ## stop the dashboard, install, start it again with DIRS
	@$(MAKE) --no-print-directory stop
	@$(MAKE) --no-print-directory install
	@$(MAKE) --no-print-directory start

uninstall: ## stop the dashboard, remove the command link (keeps the DB and the build)
	@$(AGENTHIVE) stop
	@scripts/install.sh --uninstall

update: ## git pull, build again, start the dashboard again when it ran
	git pull --ff-only
	@if $(AGENTHIVE) status >/dev/null; then \
	  $(AGENTHIVE) stop && scripts/install.sh && $(AGENTHIVE) start $(DIRS); \
	else \
	  scripts/install.sh; \
	fi

##@ Claude sessions (agenthive tmux server)
sessions: ## list the claude sessions: tmux session, session id, cwd
	@$(AGENTHIVE) attach

kill-session: ## end one claude session (ID=<session-id or tmux session>)
	@test -n "$(ID)" || { echo "usage: make kill-session ID=<session-id or tmux session>" >&2; exit 2; }
	@$(AGENTHIVE) kill "$(ID)"

kill-sessions: ## end all claude sessions (CONFIRM=yes)
	@test "$(CONFIRM)" = yes || { echo "this ends every claude session; run: make kill-sessions CONFIRM=yes" >&2; exit 2; }
	@$(AGENTHIVE) kill --all

##@ Development
deps: ## install the dependencies
	$(PNPM) install

dev: ## ingest on :8077 and Next.js on :3029, with reload
	$(PNPM) dev

test: ## vitest and the bash suites; runs all, fails when one fails
	@status=0; \
	$(PNPM) test:run || status=1; \
	for t in $(SCRIPT_TESTS); do bash $$t || status=1; done; \
	exit $$status

typecheck: ## typecheck the frontend and ingest
	$(PNPM) typecheck
	$(PNPM) typecheck:ingest

lint: ## eslint
	$(PNPM) lint

check: lint typecheck test ## lint, typecheck and test, before a commit

##@ Maintenance
doctor: ## check node, tmux, claude, the build, the command link and the ports
	@$(AGENTHIVE) doctor

clean: ## stop the dashboard and remove the build (.next, ingest/dist); then make install
	@$(AGENTHIVE) stop
	rm -rf .next ingest/dist
	@echo "run make install before make start"

db-reset: ## stop the dashboard and delete the DB: index, notes, pins, reminders, metrics log (CONFIRM=yes)
	@test "$(CONFIRM)" = yes || { echo "this deletes $(DB), also your notes, pins, reminders and metrics log, which do not come back; run: make db-reset CONFIRM=yes" >&2; exit 2; }
	@$(AGENTHIVE) stop
	rm -f "$(DB)" "$(DB)-wal" "$(DB)-shm"
	@echo "deleted $(DB), with your notes, pins, reminders and metrics log; the next start indexes the session files again"
