# Student Task Manager

A student-friendly full-stack web application for managing **assignments**, **homework**, **projects**, and **study schedules** with persistent **SQLite** storage, deadline reminders, and a live progress dashboard.

## Features

- **Full Task Management (CRUD)**: Add, edit, delete, and search tasks with instant persistence in SQLite across page refreshes.
- **Categories & Courses**: Organize work into *Assignment*, *Homework*, *Project*, or *Study Schedule*, with optional course/subject tags and estimated study duration.
- **Deadlines & Priorities**: Set due dates, due times, and priority levels (*High*, *Medium*, *Low*).
- **Status Tracking**: Track progress through *Pending*, *In Progress*, and *Completed* using the task list, quick checkboxes, or the drag-and-drop **Status Board**.
- **Study Schedule View**: Rolling 7-day planner showing daily deadlines, free days, and estimated study workload.
- **Deadline Reminders**: Overdue, due-today, and upcoming alert center with configurable lookahead windows, snooze support, in-app banners, and optional desktop notifications.
- **Progress Dashboard**: KPI cards, completion rate donut chart, 7-day workload bar chart, category/priority breakdowns, and per-course progress bars built with zero external chart libraries.
- **Responsive UI & Theme Toggle**: Clean light and dark themes that work on desktop, tablet, and mobile screens.
- **Search, Multi-Filter & CSV Export**: Debounced search, filters for category/status/priority/course/due window, sorting, and one-click CSV export.
- **Validation & Security**: Client-side and server-side input validation, parameterized SQLite queries, path traversal protection, security headers, and `.env`-based configuration.

## Tech Stack

- **Frontend**: HTML5, CSS3 (custom properties, responsive CSS Grid, dark mode), ES Modules JavaScript, inline SVG charts
- **Backend**: Python 3.9+ standard library (`http.server`, `json`, `urllib`, `datetime`) — zero `pip` dependencies required
- **Database**: SQLite 3 (WAL mode, indexed queries, automatic schema initialization)
- **Tests**: Python `unittest`

## Project Structure

```text
student-task-manager/
├── server.py               # HTTP server, static file serving, and REST API routes
├── app/
│   ├── __init__.py
│   ├── config.py           # Environment variable and .env loader
│   ├── database.py         # SQLite schema initialization and optional seed data
│   ├── repository.py       # CRUD, search/filter, dashboard metrics, reminders
│   └── validation.py       # Payload validation and domain rules
├── static/
│   ├── index.html          # Main SPA layout and accessible modals
│   ├── styles.css          # Responsive light/dark UI styling
│   └── js/
│       ├── api.js          # REST API client wrapper
│       ├── app.js          # Views, state management, modals, shortcuts
│       ├── charts.js       # Zero-dependency SVG/CSS charts
│       └── reminders.js    # Snooze, banner alerts, desktop notifications
├── tests/
│   └── test_app.py         # Unit and HTTP API integration tests
├── .env.example            # Example environment variables (no real secrets)
├── .gitignore
└── README.md
```

## Getting Started

### Prerequisites

- **Python 3.9+** (SQLite 3 is bundled with Python)
- No extra `pip` or `npm` packages required

### 1. Configure Environment Variables

Copy `.env.example` to `.env` if you want to customize defaults:

```bash
cp .env.example .env
```

Available environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Host interface to bind the HTTP server |
| `PORT` | `8000` | Port to serve the web app and API |
| `DB_PATH` | `data/student_tasks.db` | Path to the SQLite database file |
| `REMINDER_WINDOW_HOURS` | `48` | Default lookahead window for upcoming deadline reminders |
| `SEED_SAMPLE_DATA` | `true` | Seed sample student tasks automatically on an empty database |
| `MAX_BODY_BYTES` | `262144` | Maximum allowed JSON request payload size |
| `APP_SECRET` | *(placeholder)* | Reserved secret key placeholder for future auth extensions |
| `DEBUG` | `false` | Enable verbose server logging when `true` |

### 2. Run the Application

```bash
python3 server.py
```

Open your browser at [http://127.0.0.1:8000](http://127.0.0.1:8000).

All created, edited, and deleted tasks are saved directly to SQLite (`data/student_tasks.db`) and persist across server restarts and browser refreshes.

## REST API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check and active SQLite database name |
| `GET` | `/api/dashboard` | KPI summary, status/priority/category/course stats, 7-day workload |
| `GET` | `/api/reminders?window_hours=48` | Overdue, due today, due soon, and triggered deadline alerts |
| `GET` | `/api/courses` | List of distinct courses/subjects |
| `GET` | `/api/tasks` | List tasks (`search`, `status`, `priority`, `category`, `course`, `due`, `sort`) |
| `GET` | `/api/tasks/:id` | Fetch a single task |
| `POST` | `/api/tasks` | Create a new task |
| `PUT` | `/api/tasks/:id` | Fully update an existing task |
| `PATCH` | `/api/tasks/:id` | Partially update a task (e.g., status change) |
| `DELETE` | `/api/tasks/:id` | Delete a task |

## Running Tests

```bash
python3 -m unittest discover -s tests -v
```

## Keyboard Shortcuts

- `N` — Open the New Task modal
- `/` — Jump to task search
- `Esc` — Close open modals or mobile navigation
