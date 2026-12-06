# Developer entry points. CI runs the same targets (.github/workflows/ci.yml, job "make").
#
#   make install   install dependencies for the packages below
#   make check     documentation integrity, vendor denylist, lint and type checks
#   make test      unit tests
#
# Scope: the core protocol packages - the Python SDK, the TypeScript SDK,
# @grantex/mcp-auth, the auth service, the agent request signing libraries
# (@grantex/agent-httpsig, grantex-agent-httpsig), the Agent Passport libraries
# (@grantex/agent-passport, grantex-agent-passport), the mock accredited
# issuer (@grantex/mock-issuer, which uses the local @grantex/agent-passport
# build) and the relying-party verifier (grantex-verifier, which uses the
# local grantex-agent-passport and grantex-agent-httpsig) - plus the
# repository-wide documentation and vendor-denylist checks and the tests of
# those scripts.
# Other packages keep their own commands (see CONTRIBUTING.md) and CI jobs.

SHELL := bash
.SHELLFLAGS := -eu -o pipefail -c
.DEFAULT_GOAL := help

ifeq ($(OS),Windows_NT)
PYTHON ?= python
else
PYTHON ?= python3
endif
NPM ?= npm

PY_SDK := packages/sdk-py
PY_AGENT_PASSPORT := packages/agent-passport-py
PY_VERIFIER := packages/verifier-py
TS_PACKAGES := packages/sdk-ts packages/mcp-auth packages/agent-passport apps/auth-service packages/agent-httpsig packages/mock-issuer
PY_HTTPSIG := packages/agent-httpsig-py

.PHONY: help install check test check-docs check-denylist check-py check-ts test-py test-scripts test-ts demo-attest demo-verify

help:
	@echo "make install   install dependencies"
	@echo "make check     documentation integrity, vendor denylist, lint and type checks"
	@echo "make test      unit tests"
	@echo "make demo-attest  attestation demo against the mock issuer (Postgres in DATABASE_URL, Redis in REDIS_URL)"
	@echo "make demo-verify  one-call verification demo: passport-bound grant, verify(), revocation, adversarial fixtures"

# Demo 1: register -> prove key -> attest -> level attested -> revoke -> level
# drops, against the mock issuer and a real auth service on a local port.
# Needs apps/auth-service built, the SDK installed (pip install -e packages/sdk-py)
# and `make install`; scripts/demo-attest.mjs says what is missing.
demo-attest:
	node scripts/demo-attest.mjs

# Demo 2: passport issued -> grant bound to it -> verify() passes -> issuer
# revokes -> verify() denies -> every adversarial fixture denied. Needs the
# same as demo-attest plus the Python verifier packages
# (pip install -e packages/agent-passport-py -e packages/agent-httpsig-py -e "packages/verifier-py[dev]").
demo-verify:
	node scripts/demo-verify.mjs

install:
	$(NPM) ci --no-audit --no-fund
	@for pkg in $(TS_PACKAGES); do \
	  echo "==> $(NPM) ci ($$pkg)"; \
	  $(NPM) --prefix "$$pkg" ci --no-audit --no-fund; \
	done
	# @grantex/mcp-auth resolves @grantex/sdk from the local build.
	$(NPM) --prefix packages/sdk-ts run build
	# @grantex/mock-issuer resolves @grantex/agent-passport from the local build.
	$(NPM) --prefix packages/agent-passport run build
	$(PYTHON) -m pip install --disable-pip-version-check -e "$(PY_SDK)[dev]" -e "$(PY_AGENT_PASSPORT)[dev]" ruff
	$(PYTHON) -m pip install --disable-pip-version-check -e "$(PY_AGENT_PASSPORT)" -e "$(PY_HTTPSIG)" -e "$(PY_VERIFIER)[dev]"
	$(PYTHON) -m pip install --disable-pip-version-check -e "$(PY_SDK)[dev]" -e "$(PY_HTTPSIG)[dev]" ruff

check: check-docs check-denylist check-py check-ts

check-docs:
	node scripts/check-docs-integrity.mjs

# Vendor names in every tracked file; house-terminology matches only warn.
# Needs Python 3.9+ and git. The Vendor Denylist workflow also scans each
# change's commit messages, branch name and pull request text.
check-denylist:
	$(PYTHON) scripts/check_denylist.py audit

check-py:
	cd $(PY_SDK) && $(PYTHON) -m ruff check src tests
	cd $(PY_SDK) && $(PYTHON) -m mypy --strict src/grantex
	cd $(PY_AGENT_PASSPORT) && $(PYTHON) -m ruff check src tests
	cd $(PY_AGENT_PASSPORT) && $(PYTHON) -m mypy --strict src
	cd $(PY_VERIFIER) && $(PYTHON) -m ruff check src tests
	cd $(PY_VERIFIER) && $(PYTHON) -m mypy --strict src
	cd $(PY_HTTPSIG) && $(PYTHON) -m ruff check src tests
	cd $(PY_HTTPSIG) && $(PYTHON) -m mypy --strict src

check-ts:
	@for pkg in $(TS_PACKAGES); do \
	  echo "==> typecheck ($$pkg)"; \
	  $(NPM) --prefix "$$pkg" run typecheck; \
	done

test: test-py test-scripts test-ts

test-py:
	cd $(PY_SDK) && $(PYTHON) -m pytest -q
	cd $(PY_AGENT_PASSPORT) && $(PYTHON) -m pytest -q
	cd $(PY_VERIFIER) && $(PYTHON) -m pytest -q
	cd $(PY_HTTPSIG) && $(PYTHON) -m pytest -q

# Tests of the repository scripts (the vendor denylist check).
test-scripts:
	$(PYTHON) -m pytest -q tests/scripts
	node --test tests/scripts/security-boundaries.test.mjs tests/scripts/licensing.test.mjs tests/scripts/emergency-stop-race.test.mjs tests/scripts/package-release-identity.test.mjs
	node --test tests/scripts/npm-release-availability.test.mjs tests/scripts/mcp-release-workflow.test.mjs tests/scripts/mcp-publication.test.mjs

test-ts:
	@for pkg in $(TS_PACKAGES); do \
	  echo "==> test ($$pkg)"; \
	  $(NPM) --prefix "$$pkg" test; \
	done
