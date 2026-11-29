# quantdesk-console. The gate is `make ci`; GitHub Actions is billing-blocked, so it is run locally.
IMAGE ?= quantdesk-console:local

.PHONY: ci install contracts doubles lint typecheck test build e2e docker

ci: install contracts doubles lint typecheck test build

install:
	pnpm install --frozen-lockfile

contracts:
	pnpm contracts:check

doubles:
	pnpm doubles

lint:
	pnpm lint

typecheck:
	pnpm typecheck

test:
	pnpm test

build:
	pnpm build

# Browser tests: the built standalone server against a local mock api. Needs `pnpm exec playwright install chromium` once.
e2e: build
	pnpm test:e2e

docker:
	docker build --build-arg BUILD_SHA=$$(git rev-parse HEAD) -t $(IMAGE) .
