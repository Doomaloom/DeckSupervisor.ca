package contract

import (
	"fmt"
	"sort"
)

// Family registry. Each route family owns its own files, so workers on
// different families never edit the same file:
//
//	scenarios_<family>_test.go       calls registerFamily from init()
//	fake_<family>_test.go            upstream fake handlers specific to the family
//	testdata/golden/<family>/        one golden per scenario
//	testdata/covered/<family>.json   which manifest pairs the family covers
//
// Nothing here lists families: a new family file registers itself.

var familyBuilders = map[string]func() []Scenario{}

// registerFamily is called from the init() of scenarios_<family>_test.go.
func registerFamily(family string, build func() []Scenario) {
	if _, dup := familyBuilders[family]; dup {
		panic(fmt.Sprintf("contract: family %q registered twice", family))
	}
	familyBuilders[family] = build
}

// scenarios returns every registered scenario sorted by name (names are unique
// across families), with Family filled in. The order never depends on file or
// init order, so runs are deterministic. Each call builds fresh scenarios.
func scenarios() []Scenario {
	var all []Scenario
	seen := map[string]string{}
	for family, build := range familyBuilders {
		for _, s := range build() {
			if other, dup := seen[s.Name]; dup {
				panic(fmt.Sprintf("contract: scenario %q defined in families %q and %q", s.Name, other, family))
			}
			seen[s.Name] = family
			s.Family = family
			all = append(all, s)
		}
	}
	sort.Slice(all, func(i, j int) bool { return all[i].Name < all[j].Name })
	return all
}
