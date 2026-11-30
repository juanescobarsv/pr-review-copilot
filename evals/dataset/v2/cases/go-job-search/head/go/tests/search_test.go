package tests

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"example.com/jobq/internal/jobs"
)

func (m *memStore) Search(_ context.Context, queue, q string, limit int) ([]jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []jobs.Job
	for _, j := range m.rows {
		if j.Queue == queue && (strings.Contains(j.Kind, q) || strings.Contains(j.LastError, q)) {
			out = append(out, j)
		}
	}
	return out, nil
}

func TestSearchMatchesKind(t *testing.T) {
	h := newAPI(t)
	do(h, http.MethodPost, "/jobs", `{"queue":"default","kind":"email.send"}`, testKey)
	do(h, http.MethodPost, "/jobs", `{"queue":"default","kind":"report.build"}`, testKey)

	rec := do(h, http.MethodGet, "/jobs/search?queue=default&q=email", "", testKey)
	if rec.Code != http.StatusOK {
		t.Fatalf("search: %d %s", rec.Code, rec.Body)
	}
	if body := rec.Body.String(); !strings.Contains(body, "email.send") || strings.Contains(body, "report.build") {
		t.Fatalf("unexpected results: %s", body)
	}
}

func TestSearchNeedsTerm(t *testing.T) {
	rec := do(newAPI(t), http.MethodGet, "/jobs/search?queue=default", "", testKey)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("missing q: %d", rec.Code)
	}
}
