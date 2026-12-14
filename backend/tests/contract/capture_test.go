package contract

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Run-value capture from a JSON response body.
//
// Some servers generate values the scenario cannot know in advance (a share
// code, a participant id). A scenario never predicts them, because a different
// implementation draws randomness differently. It captures them from a response
// instead and uses them as {{VAR:name}} in later request paths, queries and
// bodies and in golden expectations.
//
// A capture names where the value is (a JSON pointer, or a regexp with exactly
// one group over the raw body) and the shape it must have. The shape is a rule
// defined in code (captureShapes), so a candidate that returns a malformed
// value fails even though the value is then used as the expectation for the
// rest of the same response.

// BodyCapture describes one value to take from a response body.
type BodyCapture struct {
	// Pointer is an RFC 6901 JSON pointer into a JSON body ("/session/code").
	// The value at it must be a JSON string. Exactly one of Pointer and Regexp is set.
	Pointer string
	// Regexp has exactly one group; the first match over the raw body is the value.
	Regexp string
	// Shape names a rule in captureShapes. It is required.
	Shape string
}

// captureShapes holds the reviewed shape rules. Each is matched against the
// whole captured value.
var captureShapes = map[string]*regexp.Regexp{
	// Planner share code: six characters of the share alphabet (no I, O, 0, 1).
	"share-code": regexp.MustCompile(`^[A-HJ-NP-Z2-9]{6}$`),
	// Planner participant id: sixteen characters of the same alphabet.
	"participant-id": regexp.MustCompile(`^[A-HJ-NP-Z2-9]{16}$`),
	// Device share room id: 24 random bytes, lower-case hex.
	"device-share-id": regexp.MustCompile(`^[0-9a-f]{48}$`),
	// Device share host token: 32 random bytes, lower-case hex.
	"device-share-host-token": regexp.MustCompile(`^[0-9a-f]{64}$`),
	// Device share redeem code: six decimal digits.
	"device-share-code": regexp.MustCompile(`^[0-9]{6}$`),
}

// Derive computes a run value from another one. Op is a name in deriveOps.
type Derive struct {
	From string
	Op   string
}

var deriveOps = map[string]func(string) string{
	"lower": strings.ToLower,
}

// extractCapture returns the captured value, found=false when the body does not
// hold it (not an error for the final request: the golden then fails on the
// unsubstituted placeholder), and an error when it is found but malformed or the
// capture itself is badly defined.
func extractCapture(c BodyCapture, body []byte) (value string, found bool, err error) {
	shape, ok := captureShapes[c.Shape]
	if !ok {
		return "", false, fmt.Errorf("scenario bug: unknown capture shape %q", c.Shape)
	}
	switch {
	case c.Pointer != "" && c.Regexp == "":
		var doc any
		if json.Unmarshal(body, &doc) != nil {
			return "", false, nil
		}
		v, ok := jsonPointer(doc, c.Pointer)
		if !ok {
			return "", false, nil
		}
		s, isString := v.(string)
		if !isString {
			return "", true, fmt.Errorf("captured value at %s is not a JSON string", c.Pointer)
		}
		value = s
	case c.Regexp != "" && c.Pointer == "":
		re, err := regexp.Compile(c.Regexp)
		if err != nil || re.NumSubexp() != 1 {
			return "", false, fmt.Errorf("scenario bug: capture regexp %q must compile and hold exactly one group", c.Regexp)
		}
		m := re.FindSubmatch(body)
		if m == nil {
			return "", false, nil
		}
		value = string(m[1])
	default:
		return "", false, fmt.Errorf("scenario bug: a capture sets exactly one of Pointer and Regexp")
	}
	if !shape.MatchString(value) {
		return "", true, fmt.Errorf("captured value %q does not have shape %s (%s)", value, c.Shape, shape)
	}
	return value, true, nil
}

// jsonPointer resolves an RFC 6901 pointer in a decoded JSON document.
func jsonPointer(doc any, pointer string) (any, bool) {
	if pointer == "" {
		return doc, true
	}
	if !strings.HasPrefix(pointer, "/") {
		return nil, false
	}
	cur := doc
	for _, raw := range strings.Split(pointer[1:], "/") {
		token := strings.ReplaceAll(strings.ReplaceAll(raw, "~1", "/"), "~0", "~")
		switch node := cur.(type) {
		case map[string]any:
			next, ok := node[token]
			if !ok {
				return nil, false
			}
			cur = next
		case []any:
			i, err := strconv.Atoi(token)
			if err != nil || i < 0 || i >= len(node) {
				return nil, false
			}
			cur = node[i]
		default:
			return nil, false
		}
	}
	return cur, true
}

// applyCaptures runs the captures against a body and stores what it finds in
// vars. When final is false a missing value is an error (the next steps depend
// on it); for the final request it is not.
func applyCaptures(caps map[string]BodyCapture, body []byte, vars map[string]string, final bool) (problems []string) {
	names := make([]string, 0, len(caps))
	for name := range caps {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		value, found, err := extractCapture(caps[name], body)
		switch {
		case err != nil:
			problems = append(problems, fmt.Sprintf("capture %s: %v", name, err))
		case !found && !final:
			problems = append(problems, fmt.Sprintf("capture %s: nothing in the response body at %s%s", name, caps[name].Pointer, caps[name].Regexp))
		case found:
			vars[name] = value
		}
	}
	return problems
}

// applyDerived sets every derived value whose source is known.
func applyDerived(rules map[string]Derive, vars map[string]string) {
	for name, rule := range rules {
		if src, ok := vars[rule.From]; ok {
			vars[name] = deriveOps[rule.Op](src)
		}
	}
}
