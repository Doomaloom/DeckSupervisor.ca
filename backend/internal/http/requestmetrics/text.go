package requestmetrics

import (
	"strconv"
	"strings"
)

// Metric names of the text rendering.
const (
	NameRequests = "decksupervisor_http_requests_total"
	NameLatency  = "decksupervisor_http_request_duration_seconds"
	NameInFlight = "decksupervisor_http_requests_in_flight"
	NameAborted  = "decksupervisor_http_requests_aborted_total"
)

// Text renders the snapshot in the Prometheus text exposition format. It is
// the building block of a future operator endpoint or shutdown log line; no
// route serves it today. Labels hold only method, route template and status.
func (s Snapshot) Text() string {
	var b strings.Builder
	b.WriteString("# TYPE " + NameRequests + " counter\n")
	for _, r := range s.Requests {
		b.WriteString(NameRequests + labels(r.Method, r.Template, "status", r.Status) + " " + strconv.FormatUint(r.Count, 10) + "\n")
	}
	b.WriteString("# TYPE " + NameAborted + " counter\n")
	for _, r := range s.Aborted {
		b.WriteString(NameAborted + labels(r.Method, r.Template, "", "") + " " + strconv.FormatUint(r.Count, 10) + "\n")
	}
	b.WriteString("# TYPE " + NameInFlight + " gauge\n")
	for _, r := range s.InFlight {
		b.WriteString(NameInFlight + labels(r.Method, r.Template, "", "") + " " + strconv.FormatInt(r.Value, 10) + "\n")
	}
	b.WriteString("# TYPE " + NameLatency + " histogram\n")
	for _, l := range s.Latency {
		for _, bk := range l.Buckets {
			le := "+Inf"
			if !bk.Inf {
				le = strconv.FormatFloat(bk.UpperBound, 'g', -1, 64)
			}
			b.WriteString(NameLatency + "_bucket" + labels(l.Method, l.Template, "le", le) + " " + strconv.FormatUint(bk.Cumulative, 10) + "\n")
		}
		b.WriteString(NameLatency + "_sum" + labels(l.Method, l.Template, "", "") + " " + strconv.FormatFloat(l.SumSeconds, 'g', -1, 64) + "\n")
		b.WriteString(NameLatency + "_count" + labels(l.Method, l.Template, "", "") + " " + strconv.FormatUint(l.Count, 10) + "\n")
	}
	return b.String()
}

func labels(method, template, extraName, extraValue string) string {
	out := `{method="` + escape(method) + `",template="` + escape(template) + `"`
	if extraName != "" {
		out += `,` + extraName + `="` + escape(extraValue) + `"`
	}
	return out + "}"
}

func escape(v string) string {
	return strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace(v)
}
