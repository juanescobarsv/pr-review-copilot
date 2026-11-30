package tests

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"example.com/jobq/internal/jobs"
	"example.com/jobq/internal/worker"
)

func quietNotifier() *worker.Notifier {
	return worker.NewNotifier(slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func TestNotifyPostsOutcome(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Errorf("decode: %v", err)
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	quietNotifier().Notify(context.Background(),
		jobs.Job{ID: 7, Kind: "email.send", CallbackURL: srv.URL}, jobs.StatusSucceeded)

	if got["id"] != float64(7) || got["status"] != "succeeded" {
		t.Fatalf("unexpected callback body: %v", got)
	}
}

func TestNotifySkipsEmptyURL(t *testing.T) {
	quietNotifier().Notify(context.Background(), jobs.Job{ID: 1}, jobs.StatusSucceeded)
}

func TestEnqueueRejectsNonHTTPCallback(t *testing.T) {
	svc := jobs.NewService(newMemStore())
	for _, u := range []string{"ftp://example.com/hook", "not a url", "https://"} {
		_, err := svc.Enqueue(context.Background(), jobs.NewJob{Queue: "q", Kind: "noop", CallbackURL: u})
		if !errors.Is(err, jobs.ErrInvalid) {
			t.Fatalf("%q: want ErrInvalid, got %v", u, err)
		}
	}
}
