package tests

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"testing"

	"example.com/jobq/internal/jobs"
)

func (m *memStore) ExportQueue(_ context.Context, queue string) ([]jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []jobs.Job
	for _, j := range m.rows {
		if j.Queue == queue {
			out = append(out, j)
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].ID < out[b].ID })
	return out, nil
}

func TestExportWritesOneLinePerJob(t *testing.T) {
	h := newAPI(t)
	for i := 0; i < 3; i++ {
		do(h, http.MethodPost, "/jobs", `{"queue":"payments","kind":"invoice.render"}`, testKey)
	}
	do(h, http.MethodPost, "/jobs", `{"queue":"other","kind":"noop"}`, testKey)

	rec := do(h, http.MethodGet, "/jobs/export?queue=payments", "", testKey)
	if rec.Code != http.StatusOK {
		t.Fatalf("export: %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/x-ndjson" {
		t.Fatalf("content type %q", ct)
	}
	lines := strings.Split(strings.TrimSpace(rec.Body.String()), "\n")
	if len(lines) != 3 || !strings.Contains(lines[0], `"id":1`) {
		t.Fatalf("unexpected export: %q", rec.Body.String())
	}
}

func TestExportNeedsQueue(t *testing.T) {
	if rec := do(newAPI(t), http.MethodGet, "/jobs/export", "", testKey); rec.Code != http.StatusBadRequest {
		t.Fatalf("export without queue: %d", rec.Code)
	}
}
