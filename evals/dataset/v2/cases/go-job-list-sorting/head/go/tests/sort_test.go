package tests

import (
	"errors"
	"net/http"
	"testing"

	"example.com/jobq/internal/jobs"
)

func TestOrderByMapsKnownKeys(t *testing.T) {
	cases := []struct {
		filter jobs.ListFilter
		want   string
	}{
		{jobs.ListFilter{}, "id DESC"},
		{jobs.ListFilter{Asc: true}, "id ASC"},
		{jobs.ListFilter{Sort: "run_at"}, "run_at DESC, id DESC"},
		{jobs.ListFilter{Sort: "attempts", Asc: true}, "attempts ASC, id ASC"},
	}
	for _, tc := range cases {
		got, err := tc.filter.OrderBy()
		if err != nil || got != tc.want {
			t.Fatalf("%+v: got %q, %v; want %q", tc.filter, got, err, tc.want)
		}
	}
}

func TestOrderByRejectsUnknownKeys(t *testing.T) {
	for _, key := range []string{"payload", "id; DROP TABLE jobs", "run_at DESC, (SELECT 1)", "ID"} {
		_, err := jobs.ListFilter{Sort: key}.OrderBy()
		if !errors.Is(err, jobs.ErrInvalid) {
			t.Fatalf("%q: want ErrInvalid, got %v", key, err)
		}
	}
}

func TestListRejectsBadOrder(t *testing.T) {
	rec := do(newAPI(t), http.MethodGet, "/jobs?order=sideways", "", testKey)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad order: %d", rec.Code)
	}
}
