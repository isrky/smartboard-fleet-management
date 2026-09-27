# Go and nfpm are not installed globally; wrap with nix if needed:
#   nix shell nixpkgs#go nixpkgs#nfpm -c make deb
# VERSION: agent-v* tag, else the base in ./VERSION. CI passes it explicitly
# (.github/workflows/agent.yml).
VERSION ?= $(shell git describe --tags --match 'agent-v*' 2>/dev/null | sed 's/^agent-v//' || true)
ifeq ($(strip $(VERSION)),)
VERSION := $(shell cat VERSION)
endif
PKG     := github.com/smartboard-fleet/agent
LDFLAGS := -s -w -X $(PKG)/internal/version.Version=$(VERSION)
GOENV   := CGO_ENABLED=0 GOOS=linux GOARCH=amd64
DIST    := dist

.PHONY: all build fake-fleet deb test vet clean

all: vet test build

build:
	$(GOENV) go build -trimpath -ldflags '$(LDFLAGS)' -o $(DIST)/etap-agent ./cmd/etap-agent

fake-fleet:
	$(GOENV) go build -trimpath -ldflags '$(LDFLAGS)' -o $(DIST)/fake-fleet ./cmd/fake-fleet

deb: build
	VERSION=$(VERSION) nfpm package -f packaging/nfpm.yaml -p deb -t $(DIST)/

test:
	go test ./...

vet:
	go vet ./...

clean:
	rm -rf $(DIST)
