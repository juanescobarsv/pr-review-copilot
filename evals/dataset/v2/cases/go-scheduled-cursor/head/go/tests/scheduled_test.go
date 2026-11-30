package tests

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"testing"
	"time"

	"example.com/jobq/internal/jobs"
)

func (m *memStore) ListScheduled(_ context.Context, queue string, after time.Time, limit int) ([]jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []jobs.Job
	for _, j := range m.rows {
		if j.Queue == queue && j.Status == jobs.StatusQueued && j.RunAt.After(after) {
			out = append(out, j)
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].RunAt.Before(out[b].RunAt) })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

type scheduledPage struct {
	Jobs      []jobs.Job `json:"jobs"`
	NextAfter string     `json:"next_after"`
}

func getPage(t *testing.T, h http.Handler, path string) scheduledPage {
	t.Helper()
	rec := do(h, http.MethodGet, path, "", testKey)
	if rec.Code != http.StatusOK {
		t.Fatalf("%s: %d %s", path, rec.Code, rec.Body)
	}
	var page scheduledPage
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	return page
}

func TestScheduledWalksTwoPages(t *testing.T) {
	h := newAPI(t)
	for _, at := range []string{"2030-01-01T00:00:00Z", "2030-01-01T00:00:10Z", "2030-01-01T00:00:20Z"} {
		body := `{"queue":"q","kind":"noop","run_at":"` + at + `"}`
		if rec := do(h, http.MethodPost, "/jobs", body, testKey); rec.Code != http.StatusCreated {
			t.Fatalf("create: %d", rec.Code)
		}
	}

	first := getPage(t, h, "/jobs/scheduled?queue=q&limit=2")
	if len(first.Jobs) != 2 || first.NextAfter != "2030-01-01T00:00:10Z" {
		t.Fatalf("first page: %+v", first)
	}
	second := getPage(t, h, "/jobs/scheduled?queue=q&limit=2&after="+first.NextAfter)
	if len(second.Jobs) != 1 || second.NextAfter != "" {
		t.Fatalf("second page: %+v", second)
	}
}

func TestScheduledRejectsBadCursor(t *testing.T) {
	rec := do(newAPI(t), http.MethodGet, "/jobs/scheduled?queue=q&after=yesterday", "", testKey)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad cursor: %d", rec.Code)
	}
}
