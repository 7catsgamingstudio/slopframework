package prospect

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/plainsight/slopframework/server/auth"
	"github.com/plainsight/slopframework/server/store"
)

type world struct {
	t    *testing.T
	s    *Server
	db   *store.DB
	path string
	key  ed25519.PrivateKey
	at   time.Time
}

func start(t *testing.T, path string, at time.Time, change func(*Config)) *world {
	t.Helper()
	db, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	w := &world{t: t, db: db, path: path, at: at, key: ed25519.NewKeyFromSeed([]byte(strings.Repeat("k", 32)))}
	cfg := Config{DB: db, BackupTo: path, PublicKey: w.key.Public().(ed25519.PublicKey), now: func() time.Time { return w.at }}
	if change != nil {
		change(&cfg)
	}
	if w.s, err = New(cfg); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(w.stop)
	return w
}

func (w *world) stop() { w.s.conn.Close(); w.db.Close() }

func (w *world) token(who, aud string) string {
	token, err := auth.Sign(w.key, auth.Claims{Sub: who, Aud: aud, Exp: w.at.Add(time.Minute).Unix()})
	if err != nil {
		w.t.Fatal(err)
	}
	return token
}

func (w *world) post(token, from, body string) (int, map[string]any) {
	w.t.Helper()
	r := httptest.NewRequest("POST", "/api", strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+token)
	r.Header.Set("X-Real-IP", from)
	rec := httptest.NewRecorder()
	w.s.Handler().ServeHTTP(rec, r)
	var said map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &said); err != nil {
		w.t.Fatalf("%d %q: %v", rec.Code, rec.Body, err)
	}
	return rec.Code, said
}

// join makes a player and returns the answer to the last request.
func (w *world) join(who, from string) (int, map[string]any) {
	w.t.Helper()
	token := w.token(who, audience)
	code, said := w.post(token, from, `{"do":"offers","position":"striker"}`)
	if code != 200 {
		w.t.Fatal(code, said)
	}
	club, _ := json.Marshal(said["offers"].([]any)[0].(map[string]any)["club"])
	return w.post(token, from, `{"do":"join","name":"`+who+`","position":"striker","strongest":"body","club":`+string(club)+`}`)
}

var newYear = time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC) // 1pm in New Zealand

// The rules were written for Node, so check they come to exactly the same answers here.
func TestSameAsNode(t *testing.T) {
	t.Parallel()
	raw, err := os.ReadFile("testdata/same.json")
	if err != nil {
		t.Fatal(err)
	}
	var want struct {
		Steps   []string
		Weeks   int
		Answers []string
	}
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	luck := int64(7)
	w := start(t, filepath.Join(t.TempDir(), "w.db"), time.UnixMilli(0), func(c *Config) {
		c.Testing, c.Fast = true, 1
		c.luck = func(below int64) int64 { luck = luck * 48271 % 2147483647; return luck % below }
	})
	n := 0
	ask := func(body string) {
		_, answer, err := w.s.ask("ana", body, "203.0.113.1")
		if err != nil {
			t.Fatal(err)
		}
		sum := sha256.Sum256([]byte(answer))
		if got := hex.EncodeToString(sum[:8]); got != want.Answers[n] {
			t.Fatalf("answer %d differs from Node's. Asked %s, got %.3000s", n, body, answer)
		}
		n++
	}
	for _, step := range want.Steps {
		ask(step)
	}
	for week := 1; week <= want.Weeks; week++ {
		w.at = time.UnixMilli(int64(week) * 1000)
		ask(`{"do":"look"}`)
	}
	if n != len(want.Answers) {
		t.Fatalf("compared %d answers of %d", n, len(want.Answers))
	}
}

func TestOnlyBelievesItsOwnTokens(t *testing.T) {
	t.Parallel()
	w := start(t, filepath.Join(t.TempDir(), "w.db"), newYear, nil)
	look := `{"do":"look"}`
	if code, said := w.post(w.token("ana", audience), "1.1.1.1", look); code != 200 || said["you"] != nil {
		t.Fatal(code, said)
	}
	expired := w.token("ana", audience)
	stranger, _ := auth.Sign(ed25519.NewKeyFromSeed([]byte(strings.Repeat("x", 32))), auth.Claims{Sub: "ana", Aud: audience, Exp: newYear.Add(time.Hour).Unix()})
	for name, token := range map[string]string{"none": "", "another game": w.token("ana", "rts"), "nobody": w.token("", audience), "forged": stranger} {
		if code, _ := w.post(token, "1.1.1.1", look); code != 401 {
			t.Errorf("%s: got %d, want 401", name, code)
		}
	}
	w.at = w.at.Add(2 * time.Minute)
	if code, _ := w.post(expired, "1.1.1.1", look); code != 401 {
		t.Errorf("expired: got %d, want 401", code)
	}
	token := w.token("ana", audience)
	for _, bad := range []string{"", "{", "null", `{"do":"play"}`, `{"do":"reset"}`, strings.Repeat(" ", 5000) + look, "\xff\xfe"} {
		if code, _ := w.post(token, "1.1.1.1", bad); code != 400 {
			t.Errorf("%.20q: got %d, want 400", bad, code)
		}
	}
}

func TestPlaysOnTimeAndKeepsTheWorld(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "w.db")
	w := start(t, path, newYear, nil)
	if code, said := w.join("ana", "1.1.1.1"); code != 200 {
		t.Fatal(said)
	}
	played := func(w *world, at string) int64 {
		w.at, _ = time.Parse(time.RFC3339, at)
		n, err := w.s.tick()
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := played(w, "2027-01-01T05:59:59Z"); n != 0 {
		t.Fatalf("played %d before 7pm", n)
	}
	if n := played(w, "2027-01-01T06:00:00Z"); n != 1 {
		t.Fatalf("played %d at 7pm", n)
	}
	w.stop()
	w = start(t, path, w.at, nil)
	if n := played(w, "2027-01-02T18:00:00Z"); n != 3 {
		t.Fatalf("played %d of the 3 matches missed while it was off", n)
	}
	_, said := w.post(w.token("ana", audience), "1.1.1.1", `{"do":"look"}`)
	if said["week"] != 5.0 || said["people"] != 1.0 || said["you"] == nil {
		t.Fatal(said["week"], said["people"], said["you"])
	}
}

func TestWinterKickOff(t *testing.T) {
	t.Parallel()
	w := start(t, filepath.Join(t.TempDir(), "w.db"), time.Date(2027, 7, 1, 6, 59, 59, 0, time.UTC), nil)
	w.at = w.at.Add(time.Second)
	if n, err := w.s.tick(); n != 1 || err != nil {
		t.Fatal("at 7pm in winter it played", n, err)
	}
}

func TestAFailedSaveChangesNothing(t *testing.T) {
	t.Parallel()
	w := start(t, filepath.Join(t.TempDir(), "w.db"), newYear, nil)
	w.join("ana", "1.1.1.1")
	run := func(q string) {
		if _, err := w.s.conn.ExecContext(context.Background(), q); err != nil {
			t.Fatal(err)
		}
	}
	run(`CREATE TRIGGER full BEFORE INSERT ON members BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
	token := w.token("ana", audience)
	plan := `{"do":"plan","split":{"training":5,"recovery":0,"prep":0,"manager":0},"focus":"ball"}`
	if code, said := w.post(token, "1.1.1.1", plan); code != 500 || strings.Contains(said["error"].(string), "disk") {
		t.Fatal(code, said)
	}
	run(`DROP TRIGGER full`)
	focus := func(said map[string]any) any { return said["you"].(map[string]any)["career"].(map[string]any)["focus"] }
	if _, said := w.post(token, "1.1.1.1", `{"do":"look"}`); focus(said) != "body" {
		t.Fatal("it kept a plan it couldn't save")
	}
	if code, said := w.post(token, "1.1.1.1", plan); code != 200 || focus(said) != "ball" {
		t.Fatal(code, "it never recovered")
	}
}

func TestLimitsNewPlayersPerConnection(t *testing.T) {
	t.Parallel()
	w := start(t, filepath.Join(t.TempDir(), "w.db"), newYear, nil)
	for _, who := range []string{"a", "b", "c", "d", "e"} {
		if code, said := w.join(who, "1.1.1.1"); code != 200 {
			t.Fatal(who, said)
		}
	}
	if code, _ := w.join("f", "1.1.1.1"); code != 400 {
		t.Fatalf("a sixth player from one connection: got %d", code)
	}
	if code, said := w.join("g", "2.2.2.2"); code != 200 {
		t.Fatal(said)
	}
}

func TestBacksUpDaily(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "w.db")
	w := start(t, path, newYear, nil)
	w.join("ana", "1.1.1.1")
	for range 10 {
		for range 2 {
			if err := w.s.backup(); err != nil {
				t.Fatal(err)
			}
		}
		w.at = w.at.Add(24 * time.Hour)
	}
	kept, _ := filepath.Glob(filepath.Join(filepath.Dir(path), "w-backup-*"))
	if len(kept) != keepBackups || !strings.HasSuffix(kept[len(kept)-1], "2027-01-10.db") {
		t.Fatal(kept)
	}
	copied := start(t, kept[0], newYear, nil)
	if _, said := copied.post(copied.token("ana", audience), "1.1.1.1", `{"do":"look"}`); said["you"] == nil {
		t.Fatal("the backup lost a player")
	}
}
