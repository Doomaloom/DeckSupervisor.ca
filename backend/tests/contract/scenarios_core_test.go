package contract

func init() { registerFamily("core", coreScenarios) }

func coreScenarios() []Scenario {
	var all []Scenario
	all = append(all, healthScenarios()...)
	return all
}

func healthScenarios() []Scenario {
	get := func(name, method, path string, header map[string]string) Scenario {
		return Scenario{Name: name, Request: Request{Method: method, Path: path, Header: header}}
	}
	return []Scenario{
		get("health_get", "GET", "/api/health", nil),
		get("health_trailing_slash", "GET", "/api/health/", nil),
		get("health_head", "HEAD", "/api/health", nil),
		get("health_post", "POST", "/api/health", nil),
		get("health_double_slash", "GET", "//api/health", nil),
		get("health_unknown_api_path", "GET", "/api/does-not-exist", nil),
		get("health_cors_preflight_allowed", "OPTIONS", "/api/health", map[string]string{
			"Origin":                         "http://localhost:3000",
			"Access-Control-Request-Method":  "GET",
			"Access-Control-Request-Headers": "content-type",
		}),
		get("health_cors_preflight_rejected", "OPTIONS", "/api/health", map[string]string{
			"Origin":                        "https://other.example.test",
			"Access-Control-Request-Method": "GET",
		}),
		get("health_cors_simple_allowed_origin", "GET", "/api/health", map[string]string{"Origin": "http://localhost:3000"}),
		// The retired CSV routes must stay unregistered under the full stack too.
		get("retired_process_csv", "POST", "/api/process-csv", nil),
		get("retired_extract_classes", "POST", "/api/extract-classes", nil),
	}
}
