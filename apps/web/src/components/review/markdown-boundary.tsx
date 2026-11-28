"use client";

import { Component, type ReactNode } from "react";

/** Backstop so one markdown body that fails on the client cannot hide the other findings. */
export class MarkdownBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
