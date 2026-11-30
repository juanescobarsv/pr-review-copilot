// Command jobqd serves the job queue API and runs the worker pool.
package main

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"time"

	_ "github.com/lib/pq"

	"example.com/jobq/internal/config"
	"example.com/jobq/internal/httpapi"
	"example.com/jobq/internal/jobs"
	"example.com/jobq/internal/worker"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer db.Close()

	pingCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(pingCtx); err != nil {
		return fmt.Errorf("ping database: %w", err)
	}

	svc := jobs.NewService(jobs.NewSQLStore(db))
	handlers := map[string]worker.Handler{
		"noop": func(context.Context, jobs.Job) error { return nil },
	}
	host, _ := os.Hostname()
	pool := worker.NewPool(svc, cfg.Queue, host, cfg.Workers, handlers, log)
	go pool.Run(context.Background())
	go worker.RunJanitor(context.Background(), svc, 6*time.Hour, 30*24*time.Hour, log)

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           httpapi.New(svc, log, cfg.APIKey),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Info("listening", "addr", cfg.Addr)
	return srv.ListenAndServe()
}
