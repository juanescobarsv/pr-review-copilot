package tests

import (
	"context"
	"net/http"
	"testing"

	"example.com/jobq/internal/jobs"
)

func (m *memStore) Cancel(_ context.Context, id int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if j, ok := m.rows[id]; !ok || j.Status != jobs.StatusQueued {
		return jobs.ErrNotFound
	}
	delete(m.rows, id)
	return nil
}

func TestCancelQueuedJob(t *testing.T) {
	h := newAPI(t)
	if rec := do(h, http.MethodPost, "/jobs", `{"queue":"default","kind":"noop"}`, testKey); rec.Code != http.StatusCreated {
		t.Fatalf("create: %d", rec.Code)
	}
	if rec := do(h, http.MethodDelete, "/jobs/1", "", testKey); rec.Code != http.StatusNoContent {
		t.Fatalf("cancel: %d", rec.Code)
	}
	if rec := do(h, http.MethodGet, "/jobs/1", "", testKey); rec.Code != http.StatusNotFound {
		t.Fatalf("job still there: %d", rec.Code)
	}
}

func TestCancelMissingJob(t *testing.T) {
	if rec := do(newAPI(t), http.MethodDelete, "/jobs/9", "", testKey); rec.Code != http.StatusNotFound {
		t.Fatalf("cancel missing: %d", rec.Code)
	}
}
