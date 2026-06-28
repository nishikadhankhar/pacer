# Pacer — AI Deadline Co-Pilot

**Problem Statement 1: AI-powered productivity companion** — Bharatiya Antariksh Hackathon-style solo build, powered end-to-end by the **Gemini API** via **Google AI Studio**.

Pacer skips passive reminders. You tell it what's on your plate in plain language, and it parses, prioritizes, and proactively nudges you toward the next concrete action — instead of just telling you what's due.

> Built and deployed using Google AI Studio's Build mode (Gemini-powered "vibe coding" + one-click Cloud Run deploy).

## What it does

1. **Parses** free-text input into structured tasks (title, deadline, category, effort) using Gemini structured output.
2. **Prioritizes** every pending task by urgency, effort, and stakes — not just due date — with a one-line AI reason per task.
3. **Nudges proactively**: instead of "Reminder: X is due," it suggests one concrete next action right now.
4. Visualizes everything on **the Runway** — a 7-day horizontal timeline with color-coded tasks by priority.
5. Supports both **Guest mode** (no account needed, instant use) and **Google Sign-In** for persistent, per-user task storage.

## Why this maps to the brief

| Problem statement ask | How Pacer answers it |
|---|---|
| Intelligent task prioritization | Gemini ranks tasks by urgency + effort + stakes, with a one-line reason per task |
| AI-powered scheduling assistance | The Runway timeline + nudge panel turn raw deadlines into a plan |
| Context-aware reminders | Nudges reason about *current time* and task stakes, not just deadlines |
| Calendar integration | One-click calendar export from any task card |
| Voice-enabled assistance | Mic input on the command bar |
| Autonomous task planning | Adding one task auto-triggers re-prioritization + a fresh nudge, no extra clicks |

## Tech stack

- **Frontend:** React + TypeScript (Vite)
- **Backend:** Express server (`server.ts`) — keeps the Gemini API key server-side only, never exposed to the client
- **AI:** Gemini API via `@google/genai`, with structured JSON output for parsing/prioritization/nudging, plus a retry/backoff handler for transient `503` errors
- **Data:** Firebase / Firestore, with security rules enforcing a default-deny policy and per-user data scoping
- **Auth:** Firebase Auth — Google Sign-In or anonymous Guest mode

## Run it locally

**Prerequisites:** Node.js

1. Install dependencies:
2. Create a `.env.local` file and add your Gemini API key: Get a free key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
3. Run the app:

Firebase config is already included in `firebase-applet-config.json` (this is safe to be public — Firebase web API keys identify a project, they don't grant access by themselves; actual access control lives in `firestore.rules`).

## Architecture
All AI reasoning (parsing, prioritizing, nudging) happens through Gemini calls made **server-side**, so the API key is never exposed to anyone viewing this public repo or using the deployed app.

## What's next (roadmap)

- OAuth-based two-way Google Calendar sync (read real free time, not just create events)
- Habit/streak tracking
- Daily digest nudges via notification/email instead of requiring the tab to stay open

## Live app

## Live app
Try it now: https://pacer-866281026399.us-west1.run.app
