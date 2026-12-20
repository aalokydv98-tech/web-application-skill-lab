"""SQLite database initialization, connection handling, and optional seed data."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    course TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL CHECK (category IN ('Assignment', 'Homework', 'Project', 'Study Schedule')),
    priority TEXT NOT NULL CHECK (priority IN ('High', 'Medium', 'Low')),
    status TEXT NOT NULL CHECK (status IN ('Pending', 'In Progress', 'Completed')),
    due_date TEXT NOT NULL,
    due_time TEXT NOT NULL DEFAULT '23:59',
    estimated_minutes INTEGER NOT NULL DEFAULT 60,
    reminder_enabled INTEGER NOT NULL DEFAULT 1,
    reminder_minutes_before INTEGER NOT NULL DEFAULT 1440,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date, due_time);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_category ON tasks(category);
CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority);
"""


def get_connection(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path, seed_sample_data: bool = True) -> None:
    conn = get_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        conn.commit()
        if seed_sample_data:
            count = conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]
            if count == 0:
                _seed_tasks(conn)
                conn.commit()
    finally:
        conn.close()


def _seed_tasks(conn: sqlite3.Connection) -> None:
    now = datetime.now().replace(second=0, microsecond=0)
    iso_now = now.isoformat(timespec="seconds")

    def day(offset: int) -> str:
        return (now + timedelta(days=offset)).strftime("%Y-%m-%d")

    sample_tasks = [
        (
            "DBMS Normalization Assignment",
            "Convert the hospital schema into BCNF, write functional dependencies, and include ER diagrams.",
            "Database Systems",
            "Assignment",
            "High",
            "In Progress",
            day(0),
            "20:00",
            90,
            1,
            720,
            None,
            iso_now,
            iso_now,
        ),
        (
            "Calculus Problem Set 6",
            "Complete exercises 1–12 on multivariable partial derivatives and gradient vectors.",
            "Mathematics II",
            "Homework",
            "High",
            "Pending",
            day(-1),
            "18:00",
            60,
            1,
            1440,
            None,
            iso_now,
            iso_now,
        ),
        (
            "Web Application Lab Milestone",
            "Finalize responsive layout, connect SQLite persistence, and document API routes in README.",
            "Web Engineering",
            "Project",
            "High",
            "In Progress",
            day(2),
            "23:59",
            180,
            1,
            1440,
            None,
            iso_now,
            iso_now,
        ),
        (
            "Operating Systems CPU Scheduling Review",
            "Practice Gantt charts for Round Robin, SJF, and Priority Scheduling before the quiz.",
            "Operating Systems",
            "Study Schedule",
            "Medium",
            "Pending",
            day(1),
            "17:30",
            75,
            1,
            360,
            None,
            iso_now,
            iso_now,
        ),
        (
            "Computer Networks Lab Report",
            "Summarize Wireshark packet capture observations for TCP three-way handshake and DNS queries.",
            "Computer Networks",
            "Assignment",
            "Medium",
            "Pending",
            day(4),
            "22:00",
            90,
            1,
            1440,
            None,
            iso_now,
            iso_now,
        ),
        (
            "DSA Dynamic Programming Practice",
            "Solve knapsack, longest common subsequence, and coin change problems in Python.",
            "Data Structures",
            "Study Schedule",
            "Medium",
            "Pending",
            day(5),
            "19:00",
            120,
            1,
            720,
            None,
            iso_now,
            iso_now,
        ),
        (
            "English Technical Summary Draft",
            "Write a 500-word summary comparing agile and waterfall development methodologies.",
            "Technical Writing",
            "Homework",
            "Low",
            "Completed",
            day(-2),
            "16:00",
            45,
            0,
            1440,
            iso_now,
            iso_now,
            iso_now,
        ),
        (
            "Software Testing Slide Deck",
            "Create 8 slides covering unit testing, integration testing, and boundary value analysis.",
            "Software Engineering",
            "Project",
            "Low",
            "Completed",
            day(-3),
            "14:00",
            60,
            0,
            1440,
            iso_now,
            iso_now,
            iso_now,
        ),
    ]

    conn.executemany(
        """
        INSERT INTO tasks (
            title, description, course, category, priority, status,
            due_date, due_time, estimated_minutes,
            reminder_enabled, reminder_minutes_before,
            completed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        sample_tasks,
    )
