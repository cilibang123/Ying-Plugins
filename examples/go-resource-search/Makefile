.PHONY: build-amd64 build-arm64 pack-amd64 pack-arm64 test clean

PLUGIN_ID := example-go-search
VERSION := 0.1.0

build-amd64:
	@mkdir -p bin
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/plugin .

build-arm64:
	@mkdir -p bin
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o bin/plugin .

pack-amd64: build-amd64
	node ../../scripts/pack-kplugin.mjs \
		--plugin-dir . \
		--bin-path bin/plugin \
		--out $(PLUGIN_ID)-$(VERSION)-linux-x86_64.kplugin

pack-arm64: build-arm64
	@sed 's/arch = "linux-x86_64"/arch = "linux-aarch64"/' kino-plugin.toml > bin/kino-plugin-arm64.toml
	node ../../scripts/pack-kplugin.mjs \
		--plugin-dir . \
		--manifest-path bin/kino-plugin-arm64.toml \
		--bin-path bin/plugin \
		--out $(PLUGIN_ID)-$(VERSION)-linux-aarch64.kplugin

test:
	@printf '{"media":{"media_type":"movie","namespace":"tmdb","value":"603"},"title":"The Matrix","year":1999}' \
		| KINO_PLUGIN_ID=$(PLUGIN_ID) KINO_PLUGIN_ACTION=resource.search go run .

clean:
	rm -rf bin *.kplugin
