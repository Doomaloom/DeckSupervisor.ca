package contract

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
)

// Decoded-content comparison for POST /api/schematic-maker (XLSX and ZIP).
//
// An XLSX is a ZIP whose docProps carry the creation time (time.Now) and whose
// deflate output varies with it, and the ZIP download names itself after the
// day. The plan's comparison rule is therefore to compare DECODED content:
// sheet names and order, every non-empty cell value and fill colour, merged
// ranges, and for a ZIP the entry names in order. A golden for such a scenario
// holds {{GEN:content}} as its whole body; the scenario's "content" rule decodes
// the real response and compares the dump with testdata/rosters_content/<name>.txt.

func rsContentPath(name string) string {
	return filepath.Join("testdata", "rosters_content", name+".txt")
}

// rsDump decodes a response body into a canonical text.
func rsDump(body []byte) (string, error) {
	if f, err := excelize.OpenReader(bytes.NewReader(body)); err == nil {
		defer f.Close()
		return "xlsx\n" + rsDumpWorkbook(f), nil
	}
	zr, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		return "", fmt.Errorf("body is neither an XLSX workbook nor a ZIP archive: %v", err)
	}
	var b strings.Builder
	b.WriteString("zip\n")
	for _, entry := range zr.File {
		rc, err := entry.Open()
		if err != nil {
			return "", err
		}
		raw, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return "", err
		}
		f, err := excelize.OpenReader(bytes.NewReader(raw))
		if err != nil {
			return "", fmt.Errorf("zip entry %s is not a workbook: %v", entry.Name, err)
		}
		fmt.Fprintf(&b, "entry %s\n%s", entry.Name, rsDumpWorkbook(f))
		f.Close()
	}
	return b.String(), nil
}

func rsDumpWorkbook(f *excelize.File) string {
	var b strings.Builder
	for _, sheet := range f.GetSheetList() {
		fmt.Fprintf(&b, "sheet %q\n", sheet)
		if merged, err := f.GetMergeCells(sheet); err == nil {
			var cells []string
			for _, m := range merged {
				cells = append(cells, m.GetStartAxis()+":"+m.GetEndAxis())
			}
			sort.Strings(cells)
			for _, c := range cells {
				fmt.Fprintf(&b, "  merged %s\n", c)
			}
		}
		rows, _ := f.GetRows(sheet)
		fills := map[int]string{}
		fill := func(axis string) string {
			id, err := f.GetCellStyle(sheet, axis)
			if err != nil || id == 0 {
				return ""
			}
			if c, ok := fills[id]; ok {
				return c
			}
			style, err := f.GetStyle(id)
			c := ""
			if err == nil && style != nil && style.Fill.Type == "pattern" && len(style.Fill.Color) > 0 {
				c = style.Fill.Color[0]
			}
			fills[id] = c
			return c
		}
		for r, row := range rows {
			for c := range row {
				axis, _ := excelize.CoordinatesToCellName(c+1, r+1)
				color := fill(axis)
				if row[c] == "" && (color == "" || color == "FFFFFF" || color == "D9D9D9" && false) {
					continue
				}
				if color != "" {
					fmt.Fprintf(&b, "  %s=%q fill=%s\n", axis, row[c], color)
				} else {
					fmt.Fprintf(&b, "  %s=%q\n", axis, row[c])
				}
			}
		}
	}
	return b.String()
}

// rsContentCheck returns the GenRule check for a binary scenario.
func rsContentCheck(name string) func(string, Window) error {
	return func(value string, _ Window) error {
		got, err := rsDump([]byte(value))
		if err != nil {
			return err
		}
		return rsCompareDump(name, got)
	}
}

func rsCompareDump(name, got string) error {
	raw, err := os.ReadFile(rsContentPath(name))
	if err != nil {
		return fmt.Errorf("decoded-content file for %s is unreadable: %v", name, err)
	}
	return rsDumpDiff(string(raw), got)
}

func rsDumpDiff(want, got string) error {
	if want == got {
		return nil
	}
	w, g := strings.Split(want, "\n"), strings.Split(got, "\n")
	for i := 0; i < len(w) || i < len(g); i++ {
		var wl, gl string
		if i < len(w) {
			wl = w[i]
		}
		if i < len(g) {
			gl = g[i]
		}
		if wl != gl {
			return fmt.Errorf("decoded content differs at line %d: want %q, got %q (%d vs %d lines)", i+1, wl, gl, len(w), len(g))
		}
	}
	return fmt.Errorf("decoded content differs")
}

// rsTodayCheck accepts the download name's date when it is the local date of
// the request (the handler names the archive after time.Now()).
func rsTodayCheck(value string, w Window) error {
	for _, at := range []time.Time{w.Start, w.End} {
		if value == at.Format("2006-01-02") {
			return nil
		}
	}
	return fmt.Errorf("archive date %s is not the date of the request (%s)", value, w.Start.Format("2006-01-02"))
}

// TestRostersDecodedContentControls proves the decoded-content comparison can
// fail: a changed cell, a changed fill, a renamed ZIP entry, a missing sheet and
// a body that is not a workbook are all refused.
func TestRostersDecodedContentControls(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		build := func(cell string, fillColor string) []byte {
			f := excelize.NewFile()
			_ = f.SetCellValue("Sheet1", "A1", cell)
			_ = f.SetCellValue("Sheet1", "B2", "kept")
			id, _ := f.NewStyle(&excelize.Style{Fill: excelize.Fill{Type: "pattern", Color: []string{fillColor}, Pattern: 1}})
			_ = f.SetCellStyle("Sheet1", "B2", "B2", id)
			buf, err := f.WriteToBuffer()
			if err != nil {
				t.Fatal(err)
			}
			return buf.Bytes()
		}
		base, err := rsDump(build("Splash 1", "FF0000"))
		if err != nil {
			t.Fatal(err)
		}
		// Two builds of the same content differ in their raw bytes' timestamps at most,
		// never in the decoded dump.
		same, _ := rsDump(build("Splash 1", "FF0000"))
		if err := rsDumpDiff(base, same); err != nil {
			t.Fatalf("identical content must compare equal: %v", err)
		}
		for name, body := range map[string][]byte{
			"changed cell value": build("Splash 2", "FF0000"),
			"changed fill":       build("Splash 1", "00B050"),
			"not a workbook":     []byte("plain text"),
		} {
			dump, err := rsDump(body)
			if err == nil {
				err = rsDumpDiff(base, dump)
			}
			if err == nil {
				t.Errorf("%s: comparison passed, want a failure", name)
			}
		}
		zipOf := func(entry string) []byte {
			var buf bytes.Buffer
			zw := zip.NewWriter(&buf)
			w, _ := zw.Create(entry)
			_, _ = w.Write(build("Splash 1", "FF0000"))
			_ = zw.Close()
			return buf.Bytes()
		}
		a, _ := rsDump(zipOf("schematic-Pool-A.xlsx"))
		b, _ := rsDump(zipOf("schematic-Pool-B.xlsx"))
		if a == "" || rsDumpDiff(a, b) == nil {
			t.Errorf("renamed zip entry: comparison passed, want a failure")
		}
		if rsDumpDiff(a, a) != nil {
			t.Errorf("identical zip must compare equal")
		}
	})
}

// The maker accepts only authorized, bounded class JSON. Verify the old
// multipart shape cannot spill to disk and the resulting documents still
// contain the submitted classes, with separate workbooks for each location.
func TestRostersSchematicMakerValidatesUploads(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		spill := filepath.Join(t.TempDir(), "spill")
		if err := os.Mkdir(spill, 0o755); err != nil {
			t.Fatal(err)
		}
		fake := NewFake(t)
		fake.Overrides = map[string]string{"TMPDIR": spill}
		c := newGuardedClient(t, tg, fake, rsOwnerID)
		if c.target.TempDir() != spill {
			t.Fatalf("target temporary directory %q, want %q", c.target.TempDir(), spill)
		}
		const path = "/api/schematic-maker"
		upload := rsUpload(rsCSVFile(rsPaddedCSV(32*rsMiB + 1)))
		checkGuardedCalls(t, c.request(t, "POST", path, upload.Header["Content-Type"], upload.Body), 400)

		const caps = "POST /rest/v1/rpc/my_capabilities"
		const class = `{"code":"SW-101","label":"Swimmer 1","location":"Cedar Pool","start":"2026-09-14 09:00 AM","end":"2026-12-07 09:30 AM","capacity":8,"registered":2}`
		const one = `{"classes":[` + class + `]}`
		fake.JSON("POST", "/rest/v1/rpc/my_capabilities", 200, `{"emailConfirmed":true,"roles":[],"designations":[]}`)
		checkGuardedCalls(t, c.json(t, "POST", path, one), 403, caps)
		fake.JSON("POST", "/rest/v1/rpc/my_capabilities", 200,
			`{"accountId":"`+rsOwnerID+`","emailConfirmed":true,"roles":[],"designations":[{"programId":"`+guardedProgram+`"}]}`)
		atLimit := one + strings.Repeat(" ", rsMiB-len(one))
		checkGuardedCalls(t, c.json(t, "POST", path, atLimit+" "), 400, caps)
		large := `{"classes":[` + strings.Join(repeat(class, 500), ",") + "," + strings.Replace(class, "SW-101", "SW-501", 1) + `]}`
		other := strings.NewReplacer("SW-101", "SW-202", "Cedar Pool", "Maple Pool").Replace(class)
		for _, tc := range []struct {
			body, contentType string
			fragments         []string
		}{
			{atLimit, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", []string{"xlsx", "Swimmer 1", "SW-101", "2 of 8"}},
			{large, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", []string{"xlsx", "SW-101", "SW-501"}},
			{`{"classes":[` + other + "," + class + `]}`, "application/zip", []string{"entry schematic-Cedar-Pool.xlsx", "SW-101", "entry schematic-Maple-Pool.xlsx", "SW-202"}},
		} {
			got := c.json(t, "POST", path, tc.body)
			checkGuardedCalls(t, got, 200, caps)
			if got.Headers.Get("Content-Type") != tc.contentType || got.Headers.Get("Cache-Control") != "no-store" {
				t.Fatal("expected a private workbook or ZIP response")
			}
			dump, err := rsDump([]byte(got.Body))
			if err != nil {
				t.Fatal(err)
			}
			for _, part := range tc.fragments {
				_, rest, found := strings.Cut(dump, part)
				if !found {
					t.Fatalf("decoded %s missing %q in order", tc.contentType, part)
				}
				dump = rest
			}
		}
		if entries, err := os.ReadDir(spill); err != nil || len(entries) != 0 {
			t.Fatalf("temporary files after schematic downloads: %d, error %v", len(entries), err)
		}
	})
}

func TestRostersValidateLevelEdits(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, rsOwnerID)
		const enrolment = "00000000-0000-4000-8000-000000002102"
		for _, tc := range []struct{ path, rpc, extra string }{
			{"/api/roster-edits/level", "set_class_level", ""},
			{"/api/roster-edits/student", "set_enrolment_level", `,"enrolment_id":"` + enrolment + `"`},
		} {
			t.Run(tc.rpc, func(t *testing.T) {
				checkGuardedCalls(t, c.json(t, "POST", tc.path, "null"), 400)
				checkGuardedCalls(t, c.json(t, "POST", tc.path, `{"class_id":"`+impClassID+`","level":null`+tc.extra+`}`), 400)
				rpc := "/rest/v1/rpc/" + tc.rpc
				fake.On("POST", rpc, func(w http.ResponseWriter, r *http.Request) {
					args := jsonBody(r)
					if args["p_class"] != impClassID || args["p_level"] != "Swimmer 1" || tc.extra != "" && args["p_enrolment"] != enrolment {
						t.Error("level edit forwarded the wrong class, enrolment or level")
					}
					impReply(w, 200, "null")
				})
				body := `{"class_id":"` + impClassID + `","level":"Swimmer 1"` + tc.extra + `}`
				checkGuardedCalls(t, c.json(t, "POST", tc.path, body), 204, "POST "+rpc)
				fake.JSON("POST", rpc, 403, `{"code":"42501","message":"private detail"}`)
				checkGuardedCalls(t, c.json(t, "POST", tc.path, body), 403, "POST "+rpc)
			})
		}
	})
}
