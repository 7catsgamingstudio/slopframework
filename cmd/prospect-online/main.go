// Command prospect-online runs the online Prospect server.
package main

import (
	"flag"
	"log"

	prospect "github.com/plainsight/slopframework/games/prospect-online/server"
	"github.com/plainsight/slopframework/server/store"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8210", "listen address (keep it behind nginx, which must set X-Real-IP)")
	dbPath := flag.String("db", "data/prospect-online.db", "sqlite database path")
	identityURL := flag.String("identity", "http://127.0.0.1:8100", "identity server base URL")
	testing := flag.Bool("testing", false, "turn on the test buttons (anyone can use them)")
	fast := flag.Int("fast", 0, "for testing: play a match every this many seconds")
	flag.Parse()

	db, err := store.Open(*dbPath)
	if err != nil {
		log.Fatal(err)
	}
	srv, err := prospect.New(prospect.Config{DB: db, BackupTo: *dbPath, IdentityURL: *identityURL, Testing: *testing, Fast: *fast})
	if err != nil {
		log.Fatal(err)
	}
	log.Fatal(srv.ListenAndServe(*addr))
}
