package httpapi

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"strings"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

type exportInput struct {
	Session   string `json:"sessionId"`
	HostToken string `json:"hostToken"`
	Packages  []struct {
		InstructorID string          `json:"instructorId"`
		Package      json.RawMessage `json:"package"`
	} `json:"packages"`
}

// Mirror the setup checklist, including a supervisor's explicit acceptance
// of gaps on this revision. Never export an unassigned placeholder.
func exportAssignments(setup *authz.SetupSnapshot) (map[string]string, map[string]string) {
	if setup.Record == nil || setup.Progress == nil {
		return nil, nil
	}
	var layout struct {
		Assignments []struct {
			Instructor string   `json:"instructorId"`
			Classes    []string `json:"classIds"`
		} `json:"assignments"`
	}
	if json.Unmarshal(setup.Record.Data, &layout) != nil {
		return nil, nil
	}
	accepted := setup.Progress.AcceptedRevision
	confirmed := accepted != nil && int(*accepted) == setup.Record.Revision
	names := map[string]string{}
	for _, i := range setup.Detail.Instructors {
		if i.Active && strings.TrimSpace(i.DisplayName) != "" {
			names[i.ID] = i.DisplayName
		}
	}
	placed := map[string]string{}
	for _, column := range layout.Assignments {
		for _, id := range column.Classes {
			placed[id] = column.Instructor
		}
	}
	assigned := map[string]string{}
	for _, class := range setup.Detail.Classes {
		if !class.Active {
			continue
		}
		teacher := placed[class.ID]
		if names[teacher] == "" {
			if !confirmed {
				return nil, nil
			}
		} else if teacher != class.SessionInstructorID {
			return nil, nil
		}
		if names[class.SessionInstructorID] != "" {
			assigned[class.ID] = class.SessionInstructorID
		}
	}
	return names, assigned
}

func (s *server) startExports(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var input exportInput
	if !decodeLimit(w, r, &input, false, exportMaxRequestBytes) {
		return
	}
	if len(input.Packages) == 0 || len(input.Packages) > exportMaxInstructors {
		fail(w, authz.ErrInvalid)
		return
	}
	setup, err := authz.LoadSessionSetup(r.Context(), c, c.User.ID, input.Session)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	names, assigned := exportAssignments(setup)
	if len(assigned) == 0 {
		fail(w, authz.ErrNotAllowed)
		return
	}
	// Without sync credentials RecTablet keys profiles by dataset and
	// trimmed instructor name. A collision would combine two class lists.
	profiles := make(map[string]string)
	for _, id := range assigned {
		name := strings.TrimSpace(names[id])
		if other, exists := profiles[name]; exists && other != id {
			fail(w, authz.ErrInvalid)
			return
		}
		profiles[name] = id
	}
	var registry tabletBinding
	if err = c.RPC(r.Context(), "result_registry", map[string]any{"p_session": input.Session}, &registry); err != nil {
		fail(w, authz.Map(err))
		return
	}
	if registry.SessionID != input.Session || registry.DatasetID == "" {
		fail(w, authz.ErrNotAllowed)
		return
	}
	groups := map[string][]tabletCourse{}
	for _, course := range registry.Courses {
		teacher, exists := assigned[course.ClassID]
		if !exists {
			continue
		}
		if teacher != course.InstructorID {
			fail(w, authz.ErrNotAllowed)
			return
		}
		delete(assigned, course.ClassID)
		active := []tabletSwimmer{}
		for _, swimmer := range course.Swimmers {
			if swimmer.Active {
				active = append(active, swimmer)
			}
		}
		course.Swimmers = active
		groups[teacher] = append(groups[teacher], course)
	}
	if len(assigned) != 0 || len(groups) != len(input.Packages) {
		fail(w, authz.ErrInvalid)
		return
	}
	packages := make([]exportPackage, 0, len(input.Packages))
	for _, item := range input.Packages {
		id := item.InstructorID
		pkg, e := validateTabletPackage(item.Package, tabletBinding{DatasetID: registry.DatasetID, Courses: groups[id]})
		if e != nil || pkg["instructor"] != names[id] {
			fail(w, authz.ErrInvalid)
			return
		}
		delete(groups, id)
		// A reusable code conveys no result upload/read grant.
		delete(pkg, "sync")
		data, e := json.Marshal(pkg)
		if e != nil {
			fail(w, authz.ErrInvalid)
			return
		}
		packages = append(packages, exportPackage{instructor: names[id], data: data})
	}
	if id := routeparams.Param(r, "id"); id != "" {
		store := &s.shares
		store.Lock()
		store.purge(s.api.Now())
		room := store.rooms[id]
		if room == nil || room.owner != c.User.ID || room.session != input.Session || room.HostToken != input.HostToken || len(room.Codes) != len(packages) {
			store.Unlock()
			fail(w, authz.ErrNotFound)
			return
		}
		for i, code := range room.Codes {
			if !bytes.Equal(room.packages[code.Code], packages[i].data) {
				store.Unlock()
				fail(w, authz.ErrInvalid)
				return
			}
		}
		// Ignore a late pagehide from the old document after a successful reload.
		room.HostToken = rand.Text()
		room.suspended = false
		result := room.exportWindow
		store.Unlock()
		ok(w, 200, result)
		return
	}
	result, failure := s.shares.publish(s.api.Now(), c.User.ID, input.Session, packages)
	if failure != nil {
		fail(w, failure)
		return
	}
	ok(w, 200, result)
}
