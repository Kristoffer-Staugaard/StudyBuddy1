# StudyBuddy — common commands. Run `make help` for the list.

PY      := backend/.venv/bin/python
ALEMBIC := backend/.venv/bin/alembic -c backend/alembic.ini
FILE    ?= semesters/2026-autumn.toml

.PHONY: help setup dev test migrate migration import-semester build start app-install app-update app-restart app-status app-uninstall mcp-install backup restore

help:
	@awk -F':.*## ' '/^[a-z-]+:.*## /{printf "  make %-16s %s\n", $$1, $$2}' Makefile

setup: ## Install everything and create the database (run once)
	python3 -m venv backend/.venv
	$(PY) -m pip install -q --upgrade pip
	$(PY) -m pip install -q -e 'backend[dev]'
	cd frontend && npm install
	$(MAKE) migrate import-semester

dev: ## Run backend (:8000) + frontend (:5173) with live reload
	./scripts/dev.sh

test: ## Backend tests, frontend typecheck and frontend tests
	cd backend && .venv/bin/pytest -q
	cd frontend && npm run typecheck
	cd frontend && npm test

migrate: ## Apply pending database migrations
	$(ALEMBIC) upgrade head

migration: ## New migration from model changes: make migration MSG="add sheets"
	$(ALEMBIC) revision --autogenerate -m "$(MSG)"

import-semester: ## Import/update a semester: make import-semester FILE=semesters/2027-spring.toml
	$(PY) -m studybuddy.import_semester $(FILE)

build: ## Build the frontend so the backend can serve it
	cd frontend && npm run build

start: build migrate ## Run the built app as one process on http://localhost:8000
	backend/.venv/bin/uvicorn studybuddy.main:app --port 8000

app-install: build ## Keep StudyBuddy running in the background on http://localhost:8765 (starts at login)
	$(PY) scripts/service.py install

app-update: build ## After code changes: rebuild the background app and restart it
	$(PY) scripts/service.py restart

app-restart: ## Restart the background app
	$(PY) scripts/service.py restart

app-status: ## Is the background app running? (and its latest log lines)
	$(PY) scripts/service.py status

app-uninstall: ## Stop the background app and remove it
	$(PY) scripts/service.py uninstall

mcp-install: ## Add StudyBuddy as a tutor to Claude Desktop (backs up your config first)
	$(PY) scripts/install_mcp.py $(ARGS)

backup: ## Back up the database and photos now (also happens daily by itself)
	$(PY) -c "from studybuddy.backups import backup_now; print(backup_now())"

restore: ## List backups, or restore one: make restore BACKUP=2026-10-06
	$(PY) -m studybuddy.restore $(BACKUP)
