# Contributing to tokenlite

tokenlite is a free, open-source helper for every developer: it does the cheap work locally so paid AI is used less.
All help is welcome: bug reports, new log patterns for `trim`, tests, docs, and language specialists.

## Ground rules
- Everything must run on the developer's own machine. No telemetry, no servers, no accounts.
- No new network access except pinned, checksum-verified downloads.
- Keep the core free of dependencies; anything heavy goes behind an optional install.
- Never add code or data you do not have the right to share.

## Develop
    cd node && npm install && npm test
    cd python && PYTHONPATH=src python -m unittest discover -s tests

## Release
Maintainers bump the version in node/package.json and python/pyproject.toml (+ src/tokenlite/__init__.py),
then push a tag like v0.1.1. GitHub Actions tests on Windows, macOS and Linux and publishes to npm and PyPI.
