package newmode

import "testing"

func TestPlannerRestrictedKeysIncludeEmptyValues(t *testing.T) {
	for _, ds := range []map[string]any{
		{"callRecords": map[string]any{}},
		{"classes": []any{map[string]any{"phone": ""}}},
		{"ccEmail": nil},
	} {
		if !datasetHasRestrictedFields(ds) {
			t.Errorf("restricted keys were missed: %#v", ds)
		}
	}
	if datasetHasRestrictedData(map[string]any{"phone": "", "callRecords": map[string]any{}}) {
		t.Fatal("empty creation fields should not restrict a share")
	}
	if datasetHasRestrictedFields(map[string]any{"classes": []any{map[string]any{"level": "Swimmer 1"}}}) {
		t.Fatal("ordinary class data was restricted")
	}
}
