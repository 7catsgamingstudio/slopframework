// Package prospect is the server for online Prospect: one shared football
// world, played at 7am and 7pm New Zealand time whether or not anyone is on.
//
// The game's rules are TypeScript, built into rules.js and run here with goja.
// This file gives them a database, random numbers and the time, checks who is
// asking, and answers POST /api. Edit the rules in the Prospect repository, not
// in rules.js.
package prospect

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	_ "time/tzdata" // the VM may have no time zone files

	"github.com/dop251/goja"
	"github.com/plainsight/slopframework/server/auth"
	"github.com/plainsight/slopframework/server/store"
)

//go:embed rules.js
var rulesJS string

const (
	audience    = "prospect" // the page asks the identity server for tokens with this aud
	longestBody = 4096       // no request needs more
	keepBackups = 7
)

// Config configures a Server.
type Config struct {
	DB *store.DB
	// BackupTo is the database's path. A copy is made beside it each day. Empty means no backups.
	BackupTo string
	// PublicKey of the identity server. If nil it is fetched from IdentityURL.
	PublicKey   ed25519.PublicKey
	IdentityURL string
	// Testing turns on the test buttons, and Fast plays a match every that many seconds.
	Testing bool
	Fast    int

	now  func() time.Time        // for tests
	luck func(below int64) int64 // for tests
}

// Server runs the world.
type Server struct {
	cfg  Config
	log  *slog.Logger
	conn *sql.Conn // the only connection, so a transaction's statements stay together

	mu                          sync.Mutex // goja runs one thing at a time
	vm                          *goja.Runtime
	askRules, tickRules, people goja.Callable
}

// New loads the world, or makes one, and plays any matches missed while the server was off.
func New(cfg Config) (*Server, error) {
	if cfg.now == nil {
		cfg.now = time.Now
	}
	if cfg.luck == nil {
		cfg.luck = func(below int64) int64 {
			n, err := rand.Int(rand.Reader, big.NewInt(below))
			if err != nil {
				panic(err)
			}
			return n.Int64()
		}
	}
	conn, err := cfg.DB.SQL.Conn(context.Background())
	if err != nil {
		return nil, err
	}
	s := &Server{cfg: cfg, log: slog.Default().With("game", "prospect-online"), conn: conn, vm: goja.New()}
	s.provide()
	if _, err := s.vm.RunScript("rules.js", rulesJS); err != nil {
		return nil, fmt.Errorf("prospect: loading the rules: %w", err)
	}
	rules := s.vm.Get("rules").ToObject(s.vm)
	open, _ := goja.AssertFunction(rules.Get("open"))
	s.askRules, _ = goja.AssertFunction(rules.Get("ask"))
	s.tickRules, _ = goja.AssertFunction(rules.Get("tick"))
	s.people, _ = goja.AssertFunction(rules.Get("people"))
	if _, err := open(goja.Undefined(), s.vm.ToValue(s.nowMs()), s.vm.ToValue(cfg.Testing), s.vm.ToValue(cfg.Fast)); err != nil {
		return nil, fmt.Errorf("prospect: opening the world: %w", err)
	}
	return s, nil
}

func (s *Server) nowMs() int64 { return s.cfg.now().UnixMilli() }

// provide gives the rules the few things they expect from Node.
func (s *Server) provide() {
	vm := s.vm
	// A Go error becomes a JavaScript one, so the rules can undo a half-made save.
	check := func(err error) {
		if err != nil {
			panic(vm.NewGoError(err))
		}
	}
	vm.Set("randomInt", s.cfg.luck)
	vm.Set("DatabaseSync", func(goja.ConstructorCall) *goja.Object {
		ctx := context.Background()
		values := func(in []goja.Value) []any {
			out := make([]any, len(in))
			for i, v := range in {
				out[i] = v.Export()
			}
			return out
		}
		prepared := map[string]*sql.Stmt{}
		db := vm.NewObject()
		db.Set("exec", func(query string) {
			_, err := s.conn.ExecContext(ctx, query)
			check(err)
		})
		db.Set("prepare", func(query string) *goja.Object {
			stmt := prepared[query]
			if stmt == nil {
				var err error
				stmt, err = s.conn.PrepareContext(ctx, query)
				check(err)
				prepared[query] = stmt
			}
			all := func(call goja.FunctionCall) []any {
				rows, err := stmt.Query(values(call.Arguments)...)
				check(err)
				defer rows.Close()
				columns, err := rows.Columns()
				check(err)
				found := []any{}
				for rows.Next() {
					cells, into := make([]any, len(columns)), make([]any, len(columns))
					for i := range cells {
						into[i] = &cells[i]
					}
					check(rows.Scan(into...))
					row := vm.NewObject()
					for i, name := range columns {
						row.Set(name, cells[i])
					}
					found = append(found, row)
				}
				check(rows.Err())
				return found
			}
			statement := vm.NewObject()
			statement.Set("run", func(call goja.FunctionCall) goja.Value {
				_, err := stmt.Exec(values(call.Arguments)...)
				check(err)
				return goja.Undefined()
			})
			statement.Set("all", func(call goja.FunctionCall) goja.Value { return vm.NewArray(all(call)...) })
			statement.Set("get", func(call goja.FunctionCall) goja.Value {
				if found := all(call); len(found) > 0 {
					return found[0].(*goja.Object)
				}
				return goja.Undefined()
			})
			return statement
		})
		return db
	})
	// The rules only use Intl to ask what hour it is somewhere.
	intl := vm.NewObject()
	intl.Set("DateTimeFormat", func(call goja.ConstructorCall) *goja.Object {
		zone, err := time.LoadLocation(call.Argument(1).ToObject(vm).Get("timeZone").String())
		check(err)
		format := vm.NewObject()
		format.Set("format", func(ms int64) string { return time.UnixMilli(ms).In(zone).Format("15") })
		return format
	})
	vm.Set("Intl", intl)
}

// Handler serves /api and /status.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api", s.serveAPI)
	mux.HandleFunc("GET /status", s.serveStatus)
	return mux
}

func reply(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	io.WriteString(w, body)
}

func problem(w http.ResponseWriter, status int, message string) {
	body, _ := json.Marshal(map[string]string{"error": message})
	reply(w, status, string(body))
}

func (s *Server) serveAPI(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, longestBody))
	if err != nil {
		problem(w, 400, "The game couldn’t read that")
		return
	}
	claims, err := auth.Verify(s.cfg.PublicKey, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), audience, s.cfg.now())
	if err != nil || claims.Sub == "" {
		problem(w, 401, "You need to sign in again")
		return
	}
	// nginx sets X-Real-IP. Without it everyone would share one limit on new players.
	from := r.Header.Get("X-Real-IP")
	if from == "" {
		from, _, _ = net.SplitHostPort(r.RemoteAddr)
	}
	status, answer, err := s.ask(claims.Sub, string(body), from)
	if err != nil {
		s.log.Error("a request failed", "err", err)
		problem(w, 500, "Something went wrong on the server. Nothing you did was lost")
		return
	}
	reply(w, status, answer)
}

func (s *Server) ask(who, body, from string) (int, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, err := s.askRules(goja.Undefined(), s.vm.ToValue(who), s.vm.ToValue(body), s.vm.ToValue(s.nowMs()), s.vm.ToValue(from))
	if err != nil {
		return 0, "", err
	}
	answer := v.ToObject(s.vm)
	return int(answer.Get("status").ToInteger()), answer.Get("body").String(), nil
}

func (s *Server) serveStatus(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	v, err := s.people(goja.Undefined())
	s.mu.Unlock()
	if err != nil {
		problem(w, 500, "unavailable")
		return
	}
	reply(w, 200, fmt.Sprintf(`{"name":"prospect-online","players":%d,"rooms":1}`, v.ToInteger()))
}

// tick plays every match that is due.
func (s *Server) tick() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, err := s.tickRules(goja.Undefined(), s.vm.ToValue(s.nowMs()))
	if err != nil {
		return 0, err
	}
	return v.ToInteger(), nil
}

// backup copies the database once a day, and keeps the last few copies.
func (s *Server) backup() error {
	if s.cfg.BackupTo == "" {
		return nil
	}
	start := strings.TrimSuffix(s.cfg.BackupTo, ".db") + "-backup-"
	today := start + s.cfg.now().UTC().Format("2006-01-02") + ".db"
	if _, err := os.Stat(today); err == nil {
		return nil
	}
	part := today + ".part"
	if err := os.Remove(part); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	s.mu.Lock()
	_, err := s.conn.ExecContext(context.Background(), "VACUUM INTO ?", part)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	if err := os.Rename(part, today); err != nil {
		return err
	}
	old, err := filepath.Glob(start + "????-??-??.db")
	if err != nil {
		return err
	}
	sort.Strings(old)
	for len(old) > keepBackups {
		if err := os.Remove(old[0]); err != nil {
			return err
		}
		old = old[1:]
	}
	return nil
}

// run keeps the world on time. After a fault it waits a minute before trying again.
func (s *Server) run() {
	for {
		wait := time.Second
		if played, err := s.tick(); err != nil {
			s.log.Error("the matches could not be played", "err", err)
			wait = time.Minute
		} else if played > 0 {
			s.log.Info("played", "matches", played)
		}
		if err := s.backup(); err != nil {
			s.log.Error("the backup failed", "err", err)
			wait = time.Minute
		}
		time.Sleep(wait)
	}
}

// ListenAndServe fetches the identity key if needed, starts the clock and serves on addr.
func (s *Server) ListenAndServe(addr string) error {
	if s.cfg.PublicKey == nil {
		key, err := fetchKey(s.cfg.IdentityURL)
		if err != nil {
			return err
		}
		s.cfg.PublicKey = key
	}
	go s.run()
	s.log.Info("listening", "addr", addr)
	srv := &http.Server{Addr: addr, Handler: s.Handler(), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 20 * time.Second}
	return srv.ListenAndServe()
}

// fetchKey retries for up to a minute, as the identity server may still be starting.
func fetchKey(site string) (ed25519.PublicKey, error) {
	client := http.Client{Timeout: 5 * time.Second}
	get := func() (ed25519.PublicKey, error) {
		res, err := client.Get(strings.TrimRight(site, "/") + "/api/pubkey")
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		var body struct{ Key string }
		if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
			return nil, err
		}
		return auth.DecodePublicKey(body.Key)
	}
	for deadline := time.Now().Add(time.Minute); ; time.Sleep(time.Second) {
		key, err := get()
		if err == nil {
			return key, nil
		}
		if time.Now().After(deadline) {
			return nil, fmt.Errorf("prospect: fetching the identity key: %w", err)
		}
	}
}
