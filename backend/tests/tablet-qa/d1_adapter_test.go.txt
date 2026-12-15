package repository

// Test-only adapter copied into a disposable copy of pinned rec-tablet a202064.
// Production tablet source remains read-only. The proxy discards the first
// upload response after the real server commits it, simulating a lost receipt.
import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"rectablet/src/workflows/swimming/transfer"
	"sync/atomic"
	"testing"
	"time"
)

func TestD1NewSchemaRestartRetry(t *testing.T) {
	base, err := url.Parse(os.Getenv("COB_D1_SERVER"))
	if err != nil || base.Host == "" {
		t.Fatal("missing server")
	}
	var dropped atomic.Bool
	proxy := httputil.NewSingleHostReverseProxy(base)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/device-results/upload" && dropped.CompareAndSwap(false, true) {
			rec := httptest.NewRecorder()
			proxy.ServeHTTP(rec, r)
			if rec.Code != 200 {
				t.Errorf("upstream upload %d", rec.Code)
			}
			http.Error(w, "synthetic lost receipt", 503)
			return
		}
		proxy.ServeHTTP(w, r)
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pkg, err := transfer.FetchSharedPackage(ctx, srv.URL, os.Getenv("COB_D1_CODE"))
	if err != nil {
		t.Fatal(err)
	}
	if pkg.Credentials == nil {
		t.Fatal("missing grant")
	}
	path := filepath.Join(t.TempDir(), "tablet.sqlite")
	s := must(Open(path))
	if _, err = s.Import(pkg); err != nil {
		t.Fatal(err)
	}
	if err = s.ConfigureSync(pkg); err != nil {
		t.Fatal(err)
	}
	person := must(s.queryOne("SELECT id FROM enrollments")).String("id")
	lesson := must(s.queryOne("SELECT id FROM lessons")).String("id")
	if err = s.SetAttendance(person, lesson, "present"); err != nil {
		t.Fatal(err)
	}
	if err = s.UploadPending(ctx); err == nil {
		t.Fatal("lost response was not observed")
	}
	pending, _, err := s.SyncStatus()
	if err != nil || pending != 1 {
		t.Fatalf("queue after loss: %d %v", pending, err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s = must(Open(path))
	defer s.Close()
	if err = s.UploadPending(ctx); err != nil {
		t.Fatal(err)
	}
	pending, review, err := s.SyncStatus()
	if err != nil || pending != 0 || review != 0 {
		t.Fatalf("retry pending=%d review=%d err=%v", pending, review, err)
	}
	if !dropped.Load() {
		t.Fatal(errors.New("upload interception did not run"))
	}
}
