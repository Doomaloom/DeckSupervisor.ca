package candidate

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"

	"github.com/gorilla/mux"
	"github.com/rs/cors"
	"go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"cob-aquatics/internal/app"
	appconfig "cob-aquatics/internal/config"
	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/http/routeparams"
	"cob-aquatics/internal/transport"
)

// Options are the knobs of New. The zero value builds the production-shaped
// candidate: the legacy CORS allow-list, the legacy static directory and a
// framework logger that keeps only warnings and errors.
type Options struct {
	// StaticDir is served for every path no API route matches (same meaning as
	// app.Deps.StaticDir). Empty means app.DefaultStaticDir.
	StaticDir string
	// AllowedOrigins overrides app.DefaultAllowedOrigins when non-nil.
	AllowedOrigins []string
	// Logger receives everything the framework logs. Nil means a logger that
	// writes warnings and above to w (stderr when nil) in the framework's text
	// form. Tests pass their own to capture and inspect what is logged.
	Logger *slog.Logger
	// LogWriter is where the default logger writes. Nil means io.Discard: the
	// candidate binary passes os.Stderr.
	LogWriter io.Writer
	// Env overrides framework settings (never read from the process
	// environment or a .env file). APP_ENV=production and APP_DEBUG=false
	// are always set first.
	Env map[string]string
	// Legacy reports the entries that stay with the legacy router. It is
	// consulted once per entry at construction and the answer is the owner
	// for every request: a request is routed to exactly one of the two stacks
	// before either runs, and nothing falls back after execution. Nil means
	// the candidate owns everything.
	Legacy func(Entry) bool
}

// App is a constructed candidate stack: CORS, then mux path cleaning, then an
// owner selector, then either the legacy router or the framework.
type App struct {
	handler http.Handler
	kernel  *laravel.App
	entries []Entry
}

// Handler is the complete candidate handler.
func (a *App) Handler() http.Handler { return a.handler }

// Framework exposes the framework application (Routes, Serve, Config) for
// probes. It is never needed to serve a request.
func (a *App) Framework() *laravel.App { return a.kernel }

// Entries is the registration inventory the candidate was built from.
func (a *App) Entries() []Entry { return slices_Clone(a.entries) }

// Close releases the framework application. The API stores belong to whoever
// built the handlers.API and are not closed here.
func (a *App) Close() error { return a.kernel.Close() }

// NewStandalone builds the candidate with its own handlers.API and transport,
// the way internal/app.New builds the legacy stack. The returned closer
// releases the stores and the framework.
func NewStandalone(cfg appconfig.Source, deps app.Deps, opts Options) (*App, func() error, error) {
	if cfg == nil {
		cfg = appconfig.FromOS()
	}
	tf := transport.NewWithRoundTripper(deps.Transport)
	api := handlers.NewAPI(handlers.Deps{Config: cfg, HTTPClient: tf.Client()})
	if opts.StaticDir == "" {
		opts.StaticDir = deps.StaticDir
	}
	if opts.AllowedOrigins == nil {
		opts.AllowedOrigins = deps.AllowedOrigins
	}
	a, err := New(api, opts)
	if err != nil {
		api.Release()
		tf.Close()
		return nil, nil, err
	}
	return a, func() error {
		err := a.Close()
		api.Release()
		tf.Close()
		return err
	}, nil
}

// New builds the candidate over api, the same *handlers.API the legacy stack
// uses, so process-scoped stores are shared when both are built from one API.
func New(api *handlers.API, opts Options) (*App, error) {
	if opts.StaticDir == "" {
		opts.StaticDir = app.DefaultStaticDir
	}
	if opts.AllowedOrigins == nil {
		opts.AllowedOrigins = app.DefaultAllowedOrigins
	}

	legacyRouter := httpapi.NewRouterFor(api)
	entries, err := InventoryOf(legacyRouter)
	if err != nil {
		return nil, err
	}
	static := http.FileServer(http.Dir(opts.StaticDir))
	legacyRouter.PathPrefix("/").Handler(static)

	owned := make([]Entry, 0, len(entries))
	legacyOwned := map[string]bool{}
	for _, e := range entries {
		if opts.Legacy != nil && opts.Legacy(e) {
			legacyOwned[e.Pair()] = true
			continue
		}
		owned = append(owned, e)
	}

	grouped, _ := Group(owned, static)
	kernel, err := newKernel(grouped, static, opts)
	if err != nil {
		return nil, err
	}

	// The selector decides the owner before anything runs. The legacy mux
	// matches first (it is the inventory); a request whose matched route is
	// legacy-owned goes to the legacy router, everything else to the framework
	// (whose catch-all hands unknown paths to the same static handler).
	var selector http.Handler = kernel
	if len(legacyOwned) > 0 {
		selector = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var m mux.RouteMatch
			if legacyRouter.Match(r, &m) && m.Route != nil && m.MatchErr == nil {
				if tpl, err := m.Route.GetPathTemplate(); err == nil && legacyOwned[r.Method+" "+tpl] {
					legacyRouter.ServeHTTP(w, r)
					return
				}
			}
			kernel.ServeHTTP(w, r)
		})
	}

	// mux supplies the path cleaning (301 redirects for //, . and ..) the
	// legacy stack has; the framework would answer those requests differently.
	clean := mux.NewRouter()
	clean.PathPrefix("/").Handler(selector)

	c := cors.New(cors.Options{
		AllowedOrigins:   opts.AllowedOrigins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"*"},
		AllowCredentials: true,
	})
	return &App{handler: c.Handler(clean), kernel: kernel.app, entries: entries}, nil
}

// kernelHandler is the framework application behind the request adapters.
type kernelHandler struct {
	app    *laravel.App
	static http.Handler
}

func (k *kernelHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The framework always removes one trailing slash before routing, so
	// /api/health/ would reach /api/health. The legacy router has no such
	// route and answers from the static handler: do the same without the
	// framework.
	if p := r.URL.Path; len(p) > 1 && strings.HasSuffix(r.URL.EscapedPath(), "/") {
		k.static.ServeHTTP(w, r)
		return
	}
	// The framework matches routes on the escaped path, so %2F stays inside a
	// segment, while the legacy router matches the decoded path. Give the
	// framework the canonical encoding of the decoded path, and keep the
	// request URL for the handlers.
	original := r.URL
	routed := *original
	routed.RawPath = ""
	r = r.WithContext(context.WithValue(r.Context(), originalURL{}, original))
	r2 := r.Clone(r.Context())
	r2.URL = &routed
	k.app.ServeHTTP(&stripWriter{ResponseWriter: w}, r2)
}

type originalURL struct{}

func newKernel(owned []Entry, static http.Handler, opts Options) (*kernelHandler, error) {
	vars := map[string]string{"APP_ENV": "production", "APP_DEBUG": "false"}
	for k, v := range opts.Env {
		vars[k] = v
	}
	cfg := config.FromEnv(config.NewEnv(vars))

	logger := opts.Logger
	if logger == nil {
		w := opts.LogWriter
		if w == nil {
			w = io.Discard
		}
		logger = slog.New(slog.NewTextHandler(w, &slog.HandlerOptions{Level: slog.LevelWarn}))
	}

	k := &kernelHandler{static: static}
	fw, err := laravel.New(laravel.Options{
		Config: cfg,
		Logger: logger,
		Middleware: func(m *laravel.Middleware, _ *config.Config) {
			// Every default changes the wire: security headers, host
			// checks, CORS, method override, string trimming, empty-to-null,
			// cookies/session/CSRF. Legacy has none of them.
			m.Global, m.Web, m.API, m.Proxies = nil, nil, nil, nil
		},
		Routes: laravel.Routes{Bare: func(route *routing.Router, _ *config.Config) {
			mount(route, owned, static)
		}},
	})
	if err != nil {
		return nil, fmt.Errorf("candidate: framework: %w", err)
	}
	k.app = fw
	return k, nil
}

// mount registers every owned entry as a standard handler, then a catch-all
// that hands every other (method, path) to the legacy static handler.
func mount(route *routing.Router, owned []Entry, static http.Handler) {
	noLimits := web.Limits{Body: web.NoLimit, Uploads: web.NoLimit, Fields: web.NoLimit, Files: web.NoLimit}
	registered := map[string]bool{}
	for _, e := range owned {
		registered[e.Pair()] = true
	}
	for _, e := range owned {
		names := templateNames(e.Template)
		h := adapt(e, names, registered, static)
		route.Handle(e.Method+" "+e.Template, h).Limits(noLimits).Timeout(0)
	}
	route.Handle("/{rest...}", static).Limits(noLimits).Timeout(0)
}

// adapt wraps a legacy handler for the framework. Request-scoped only: it
// reads the path variables the framework matched and hands them to the legacy
// seam, restores the URL the client sent, and keeps legacy method semantics
// for HEAD (the framework's GET patterns also answer HEAD, the legacy
// router's do not).
func adapt(e Entry, names []string, registered map[string]bool, static http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead && !registered["HEAD "+e.Template] {
			restoreURL(r)
			static.ServeHTTP(w, r)
			return
		}
		values := make(map[string]string, len(names))
		for _, n := range names {
			values[n] = r.PathValue(n)
		}
		restoreURL(r)
		if e.Grouped != nil {
			// The group's own router sets the variables (legacy seam).
			e.Handler.ServeHTTP(w, r)
			return
		}
		r = routeparams.WithSource(r, func(_ *http.Request, name string) string { return values[name] })
		e.Handler.ServeHTTP(w, r)
	})
}

func restoreURL(r *http.Request) {
	if u, ok := r.Context().Value(originalURL{}).(*url.URL); ok {
		r.URL = u
	}
}

// templateNames returns the {name} variables of a mux template.
func templateNames(template string) []string {
	var names []string
	for _, seg := range strings.Split(template, "/") {
		if strings.HasPrefix(seg, "{") && strings.HasSuffix(seg, "}") {
			names = append(names, strings.TrimSuffix(strings.TrimPrefix(seg, "{"), "}"))
		}
	}
	return names
}

func slices_Clone[T any](s []T) []T { return append([]T(nil), s...) }
