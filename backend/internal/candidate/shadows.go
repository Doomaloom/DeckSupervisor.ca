package candidate

import (
	"net/http"
	"strings"

	"github.com/gorilla/mux"
)

// The framework's router is net/http's ServeMux, which refuses to register two
// patterns that overlap when neither is more specific (a more specific third
// pattern does not help: every pair is checked). The legacy router (gorilla
// mux) accepts them and lets the one registered first win. Today that is
// GET /api/sessions/current/{id} against nine GET /api/sessions/{sessionId}/<literal>
// routes: for GET /api/sessions/current/results the legacy answer is
// CurrentSession with id "results".
//
// Group replaces each set of mutually conflicting entries (same method) with one
// entry registered under the generalised pattern (GET /api/sessions/{a}/{b}).
// Its handler is a small gorilla mux router holding the members in legacy
// registration order, so the legacy rule decides which member runs, before any
// member runs. A request matching no member goes to the static handler, as in
// the legacy stack.

type segment struct {
	text     string
	variable bool
}

func parseTemplate(template string) []segment {
	var out []segment
	for _, s := range strings.Split(template, "/") {
		if strings.HasPrefix(s, "{") && strings.HasSuffix(s, "}") {
			out = append(out, segment{text: s[1 : len(s)-1], variable: true})
		} else {
			out = append(out, segment{text: s})
		}
	}
	return out
}

// within reports whether every path matched by a is matched by b.
func within(a, b []segment) bool {
	for i := range a {
		switch {
		case b[i].variable:
		case a[i].variable:
			return false
		case a[i].text != b[i].text:
			return false
		}
	}
	return true
}

func overlap(a, b []segment) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !a[i].variable && !b[i].variable && a[i].text != b[i].text {
			return false
		}
	}
	return true
}

func conflicts(a, b Entry) bool {
	if a.Method != b.Method || a.Template == b.Template {
		return false
	}
	sa, sb := parseTemplate(a.Template), parseTemplate(b.Template)
	return overlap(sa, sb) && !within(sa, sb) && !within(sb, sa)
}

// Group returns entries with every conflict group collapsed into one entry,
// and the number of groups. entries must be in legacy registration order.
func Group(entries []Entry, static http.Handler) ([]Entry, int) {
	parent := make([]int, len(entries))
	for i := range parent {
		parent[i] = i
	}
	var find func(int) int
	find = func(i int) int {
		for parent[i] != i {
			parent[i] = parent[parent[i]]
			i = parent[i]
		}
		return i
	}
	for i := range entries {
		for j := i + 1; j < len(entries); j++ {
			if conflicts(entries[i], entries[j]) {
				parent[find(j)] = find(i)
			}
		}
	}
	members := map[int][]Entry{}
	var order []int
	for i, e := range entries {
		root := find(i)
		if _, ok := members[root]; !ok {
			order = append(order, root)
		}
		members[root] = append(members[root], e)
	}
	var out []Entry
	groups := 0
	for _, root := range order {
		m := members[root]
		if len(m) == 1 {
			out = append(out, m[0])
			continue
		}
		groups++
		router := mux.NewRouter().SkipClean(true)
		router.NotFoundHandler = static
		segs := make([][]segment, len(m))
		for k, e := range m {
			router.Handle(e.Template, e.Handler).Methods(e.Method)
			segs[k] = parseTemplate(e.Template)
		}
		parts := make([]string, len(segs[0]))
		for p := range parts {
			same := true
			for _, s := range segs[1:] {
				if s[p].variable || segs[0][p].variable || s[p].text != segs[0][p].text {
					same = false
				}
			}
			if same {
				parts[p] = segs[0][p].text
			} else {
				parts[p] = "{g" + string(rune('0'+p)) + "}"
			}
		}
		out = append(out, Entry{Method: m[0].Method, Template: strings.Join(parts, "/"), Handler: router, Grouped: m})
	}
	return out, groups
}
