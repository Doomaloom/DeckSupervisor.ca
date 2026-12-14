package transport

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestClientKeepsTheOriginalUpstreamSettings(t *testing.T) {
	f := New()
	defer f.Close()
	c := f.Client()
	if c.Timeout != 15*time.Second || UpstreamTimeout != 15*time.Second {
		t.Fatalf("timeout %v", c.Timeout)
	}
	if c.CheckRedirect != nil {
		t.Fatal("redirect policy must stay the standard library default")
	}
	tr, ok := c.Transport.(*http.Transport)
	if !ok || tr.Proxy == nil {
		t.Fatalf("expected a standard transport honouring proxy environment, got %#v", c.Transport)
	}
	if tr == http.DefaultTransport {
		t.Fatal("each factory owns a private transport")
	}
	if f.Client().Transport != c.Transport {
		t.Fatal("all clients of one factory share one transport (connection reuse)")
	}
}

func TestFactoriesDoNotShareTransports(t *testing.T) {
	a, b := New(), New()
	if a.Client().Transport == b.Client().Transport {
		t.Fatal("two factories must not share a transport")
	}
}

func TestRoundTripperOverrideAndClose(t *testing.T) {
	var closed bool
	rt := &closeSpy{closed: &closed}
	f := NewWithRoundTripper(rt)
	if f.Client().Transport != rt {
		t.Fatal("override ignored")
	}
	f.Close()
	if !closed {
		t.Fatal("Close must release idle connections")
	}
	// Plain round trips still work through the shared client.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer server.Close()
	g := New()
	defer g.Close()
	resp, err := g.Client().Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
}

type closeSpy struct{ closed *bool }

func (c *closeSpy) RoundTrip(*http.Request) (*http.Response, error) { return nil, http.ErrNotSupported }
func (c *closeSpy) CloseIdleConnections()                           { *c.closed = true }
