// Command rts runs the RTS game server the way the framework's other game programs run: the login service
// (identity) is a program of its own, and the web server in front passes /games/rts/... on to this one.
package main

import (
	"flag"
	"log"

	rts "github.com/plainsight/slopframework/games/rts/server"
	"github.com/plainsight/slopframework/server/game"
	"github.com/plainsight/slopframework/server/store"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8209", "listen address")
	dbPath := flag.String("db", "data/rts.db", "sqlite database path")
	identityURL := flag.String("identity", "http://127.0.0.1:8100", "identity server base URL")
	flag.Parse()

	// The module writes nothing to the database itself; the framework is handed one, as every game is.
	db, err := store.Open(*dbPath)
	if err != nil {
		log.Fatal(err)
	}
	srv, err := rts.New(game.Config{Name: rts.Name, DB: db, IdentityURL: *identityURL}, rts.Defaults())
	if err != nil {
		log.Fatal(err)
	}
	log.Fatal(srv.ListenAndServe(*addr))
}
