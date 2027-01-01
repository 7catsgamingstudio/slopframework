// Command dev runs everything for local development: identity, every game
// server, the client library, game files and the directory, using the same URL
// layout as the nginx deployment. Go servers run in this process, Node ones
// (games/<name>/server/main.js) as child processes.
//
//	go run ./cmd/dev            # http://localhost:8080
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"time"

	blockfall "github.com/plainsight/slopframework/games/blockfall/server"
	brawlbit "github.com/plainsight/slopframework/games/brawlbit/server"
	ironvale "github.com/plainsight/slopframework/games/ironvale/server"
	jackyd "github.com/plainsight/slopframework/games/jackyd/server"
	kartwheel "github.com/plainsight/slopframework/games/kartwheel/server"
	muster "github.com/plainsight/slopframework/games/muster/server"
	thornwood "github.com/plainsight/slopframework/games/thornwood/server"
	wildbound "github.com/plainsight/slopframework/games/wildbound/server"
	"github.com/plainsight/slopframework/identity"
	"github.com/plainsight/slopframework/server/auth"
	"github.com/plainsight/slopframework/server/game"
	"github.com/plainsight/slopframework/server/store"
)

// games maps a game directory name to its server constructor.
var games = map[string]func(game.Config) (*game.Server, error){
	"blockfall": blockfall.New,
	"brawlbit":  brawlbit.New,
	"kartwheel": kartwheel.New,
	"ironvale":  ironvale.New,
	"jackyd":    jackyd.New,
	"thornwood": thornwood.New,
	"wildbound": wildbound.New,
	"muster":    muster.New,
}

func main() {
	addr := flag.String("addr", ":8080", "listen address")
	root := flag.String("root", ".", "repository root")
	data := flag.String("data", "data/dev", "data directory")
	flag.Parse()

	idDB, err := store.Open(filepath.Join(*data, "identity.db"))
	if err != nil {
		log.Fatal(err)
	}
	key, err := auth.LoadOrCreateKey(filepath.Join(*data, "identity.key"))
	if err != nil {
		log.Fatal(err)
	}
	id, err := identity.New(identity.Config{DB: idDB, Key: key})
	if err != nil {
		log.Fatal(err)
	}

	// Same URL layout as production (deploy/nginx.conf): everything under /games/.
	const site = "/games"
	mux := http.NewServeMux()
	mux.Handle(site+"/id/", http.StripPrefix(site+"/id", id.Handler()))
	mux.Handle(site+"/lib/slop/", noCache(http.StripPrefix(site+"/lib/slop/", http.FileServer(http.Dir(filepath.Join(*root, "client/src"))))))

	manifests := []map[string]any{}
	// serve adds a game's server (under /ws and /status) and its client files.
	serve := func(name string, server http.Handler) {
		prefix := site + "/" + name
		h := http.StripPrefix(prefix, server)
		mux.Handle(prefix+"/ws", h)
		mux.Handle(prefix+"/status", h)
		mux.Handle(prefix+"/", noCache(http.StripPrefix(prefix+"/", http.FileServer(http.Dir(filepath.Join(*root, "games", name, "client"))))))
		if b, err := os.ReadFile(filepath.Join(*root, "games", name, "manifest.json")); err == nil {
			var m map[string]any
			if json.Unmarshal(b, &m) == nil {
				manifests = append(manifests, m)
			}
		}
	}
	for name, ctor := range games {
		db, err := store.Open(filepath.Join(*data, name+".db"))
		if err != nil {
			log.Fatal(err)
		}
		srv, err := ctor(game.Config{Name: name, DB: db, PublicKey: id.PublicKey()})
		if err != nil {
			log.Fatal(err)
		}
		srv.EnsureKey(context.Background())
		serve(name, srv.Handler())
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	identityURL := fmt.Sprintf("http://127.0.0.1:%d%s/id", ln.Addr().(*net.TCPAddr).Port, site)
	mains, _ := filepath.Glob(filepath.Join(*root, "games", "*", "server", "main.js"))
	for _, path := range mains {
		name := filepath.Base(filepath.Dir(filepath.Dir(path)))
		if _, dup := games[name]; dup {
			log.Fatalf("%s: %s already has a Go server", path, name)
		}
		serve(name, nodeServer(path, filepath.Join(*data, name+".db"), identityURL))
	}
	sort.Slice(manifests, func(i, j int) bool { return manifests[i]["name"].(string) < manifests[j]["name"].(string) })
	mux.HandleFunc("GET "+site+"/games.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"games": manifests})
	})
	mux.Handle(site+"/", noCache(http.StripPrefix(site+"/", http.FileServer(http.Dir(filepath.Join(*root, "web"))))))
	mux.Handle("/{$}", http.RedirectHandler(site+"/", http.StatusFound))

	slog.Info("dev server", "url", "http://localhost"+*addr+site+"/")
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.Serve(ln))
}

// nodeServer starts a Node game server and returns a proxy to it. The server
// ends when this process does, because it watches its stdin (SLOP_DEV).
func nodeServer(path, db, identityURL string) http.Handler {
	l, err := net.Listen("tcp", "127.0.0.1:0") // find a free port
	if err != nil {
		log.Fatal(err)
	}
	addr := l.Addr().String()
	l.Close()
	cmd := exec.Command("node", "--disable-warning=ExperimentalWarning", path, "--addr", addr, "--db", db, "--identity", identityURL)
	cmd.Env = append(os.Environ(), "SLOP_DEV=1")
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if _, err := cmd.StdinPipe(); err != nil {
		log.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		slog.Error("Node server not started (is Node 22.13+ installed, and server-js/ set up with npm ci?)", "path", path, "err", err)
	} else {
		go func() { slog.Error("Node server ended", "path", path, "err", cmd.Wait()) }()
	}
	return &httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) {
		r.SetURL(&url.URL{Scheme: "http", Host: addr})
		r.Out.Host = r.In.Host // the server compares it with Origin
	}}
}

func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		h.ServeHTTP(w, r)
	})
}
