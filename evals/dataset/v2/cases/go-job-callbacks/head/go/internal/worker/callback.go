package worker

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"time"

	"example.com/jobq/internal/jobs"
)

const callbackTimeout = 10 * time.Second

// Notifier tells a client's callback URL that one of its jobs finished.
type Notifier struct {
	client *http.Client
	log    *slog.Logger
}

// NewNotifier builds a notifier with a bounded request time.
func NewNotifier(log *slog.Logger) *Notifier {
	return &Notifier{client: &http.Client{Timeout: callbackTimeout}, log: log}
}

// Notify POSTs {"id", "kind", "status"} to the job's callback URL. Failures are logged and
// never change the job: its outcome is already recorded.
func (n *Notifier) Notify(ctx context.Context, j jobs.Job, status jobs.Status) {
	if j.CallbackURL == "" {
		return
	}
	body, err := json.Marshal(map[string]any{"id": j.ID, "kind": j.Kind, "status": status})
	if err != nil {
		n.log.Error("encode callback", "job", j.ID, "err", err)
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, j.CallbackURL, bytes.NewReader(body))
	if err != nil {
		n.log.Error("build callback", "job", j.ID, "err", err)
		return
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := n.client.Do(req)
	if err != nil {
		n.log.Warn("callback failed", "job", j.ID, "err", err)
		return
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode >= 300 {
		n.log.Warn("callback rejected", "job", j.ID, "status", resp.StatusCode)
	}
}
