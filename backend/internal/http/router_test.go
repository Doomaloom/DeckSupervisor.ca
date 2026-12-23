package httpapi

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/mux"
)

const guestRosterCSV = "ServiceName,Booked,DayOfTheWeek,EventTime,EventID,EventSchedule,Facility,AttendeeName,AttendeeStatus\n" +
	"Little Splash 1,2,Th,03:30 PM - 04:00 PM,98001,From 2026-09-17 to 2026-12-10,Lakeside Demo Pool,Avery Test,Booked\n" +
	"Little Splash 1,2,Th,03:30 PM - 04:00 PM,98001,From 2026-09-17 to 2026-12-10,Lakeside Demo Pool,Blair Test,Booked\n"

func multipartCSV(t *testing.T, field string, content []byte) (*bytes.Buffer, string) {
	t.Helper()
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile(field, "roster.csv")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(content); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return body, writer.FormDataContentType()
}

func testRouter(t *testing.T) *mux.Router {
	t.Helper()
	t.Setenv("ALLOWED_ORIGINS", "http://localhost:3000")
	t.Setenv("SESSION_ENVELOPE_KEY", "VGVzdCBrZXkgZm9yIEhUVFAgcm91dGVzIG9ubHkhITE=")
	return NewRouter()
}

func serveGuest(t *testing.T, method, path string, body *bytes.Buffer, contentType string) *httptest.ResponseRecorder {
	t.Helper()
	t.Setenv("SUPABASE_URL", "")
	t.Setenv("SUPABASE_ANON_KEY", "")
	if body == nil {
		body = &bytes.Buffer{}
	}
	request := httptest.NewRequest(method, path, body)
	request.Header.Set("Origin", "http://localhost:3000")
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	response := httptest.NewRecorder()
	testRouter(t).ServeHTTP(response, request)
	return response
}

// Parsing happens in the browser. Even a well-formed upload must be refused
// without echoing participant data or forwarding it to another service.
func TestRosterUploadsStayLocal(t *testing.T) {
	for _, field := range []string{"csv_file", "wrong_field"} {
		body, contentType := multipartCSV(t, field, []byte(guestRosterCSV))
		w := serveGuest(t, http.MethodPost, "/api/analyzeCSV", body, contentType)
		if w.Code != http.StatusNotFound || strings.Contains(w.Body.String(), "Avery") {
			t.Fatalf("%s: unexpected response %d %q", field, w.Code, w.Body.String())
		}
	}
	w := serveGuest(t, http.MethodPost, "/api/analyzeCSV", bytes.NewBufferString("invalid CSV"), "text/plain")
	if w.Code != http.StatusNotFound {
		t.Fatalf("malformed upload returned %d", w.Code)
	}
	if w := serveGuest(t, http.MethodGet, "/api/analyzeCSV", nil, ""); w.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET returned %d", w.Code)
	}
}

func TestLegacyGuestCSVEndpointsAreNotRegistered(t *testing.T) {
	for _, path := range []string{"/api/process-csv", "/api/extract-classes"} {
		body, contentType := multipartCSV(t, "csv_file", []byte(guestRosterCSV))
		response := serveGuest(t, http.MethodPost, path, body, contentType)
		if response.Code != http.StatusNotFound {
			t.Fatalf("%s: expected 404, got %d", path, response.Code)
		}
	}
}
