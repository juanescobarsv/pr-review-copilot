package tests

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"example.com/jobq/internal/httpapi"
	"example.com/jobq/internal/jobs"
)

const testKey = "test-key-not-a-secret"

func newAPI(t *testing.T) http.Handler {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	return httpapi.New(jobs.NewService(newMemStore()), log, testKey, func() any { return nil })
}

func do(h http.Handler, method, path, body, key string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestHealthIsOpen(t *testing.T) {
	if rec := do(newAPI(t), http.MethodGet, "/healthz", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("healthz: %d", rec.Code)
	}
}

func TestJobsRequireKey(t *testing.T) {
	h := newAPI(t)
	if rec := do(h, http.MethodGet, "/jobs", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no key: %d", rec.Code)
	}
	if rec := do(h, http.MethodGet, "/jobs", "", "wrong"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong key: %d", rec.Code)
	}
}

func TestCreateThenGet(t *testing.T) {
	h := newAPI(t)
	rec := do(h, http.MethodPost, "/jobs", `{"queue":"default","kind":"noop"}`, testKey)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	if loc := rec.Header().Get("Location"); loc != "/jobs/1" {
		t.Fatalf("location: %q", loc)
	}
	if rec := do(h, http.MethodGet, "/jobs/1", "", testKey); rec.Code != http.StatusOK {
		t.Fatalf("get: %d", rec.Code)
	}
	if rec := do(h, http.MethodGet, "/jobs/99", "", testKey); rec.Code != http.StatusNotFound {
		t.Fatalf("missing job: %d", rec.Code)
	}
}

func TestCreateRejectsUnknownFields(t *testing.T) {
	rec := do(newAPI(t), http.MethodPost, "/jobs", `{"queue":"default","kind":"noop","extra":1}`, testKey)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("unknown field: %d", rec.Code)
	}
}
