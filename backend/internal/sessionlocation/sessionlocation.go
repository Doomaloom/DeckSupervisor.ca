// Package sessionlocation holds the pure rules for session location values:
// trimming, case-insensitive de-duplication of source locations and the
// fallback from a single location.
package sessionlocation

import "strings"

func Normalize(value string) string {
	return strings.TrimSpace(value)
}

func NormalizeKey(value string) string {
	return strings.ToLower(Normalize(value))
}

func NormalizeAll(values []string) []string {
	if len(values) == 0 {
		return []string{}
	}

	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		trimmed := Normalize(value)
		if trimmed == "" {
			continue
		}
		key := NormalizeKey(trimmed)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, trimmed)
	}
	return result
}

func PayloadSourceLocations(payload map[string]any) []string {
	raw, exists := payload["source_locations"]
	if !exists || raw == nil {
		return nil
	}

	switch typed := raw.(type) {
	case []string:
		return typed
	case []any:
		values := make([]string, 0, len(typed))
		for _, item := range typed {
			if value, ok := item.(string); ok {
				values = append(values, value)
			}
		}
		return values
	default:
		return nil
	}
}

func NormalizePayload(payload map[string]any) {
	location, _ := payload["location"].(string)
	location = Normalize(location)
	if location == "" {
		payload["location"] = nil
	} else {
		payload["location"] = location
	}

	sourceLocations := NormalizeAll(PayloadSourceLocations(payload))
	if len(sourceLocations) == 0 && location != "" {
		sourceLocations = []string{location}
	}
	payload["source_locations"] = sourceLocations
}

func EffectiveSourceLocations(location *string, sourceLocations []string) []string {
	normalized := NormalizeAll(sourceLocations)
	if len(normalized) > 0 {
		return normalized
	}
	if location == nil {
		return []string{}
	}
	trimmed := Normalize(*location)
	if trimmed == "" {
		return []string{}
	}
	return []string{trimmed}
}
