"""Data access layer for tasks, dashboard metrics, and deadline reminders."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from .database import get_connection
from .validation import CATEGORIES, PRIORITIES, SORT_FIELDS, STATUSES, parse_due_datetime


def _format_row(row: sqlite3.Row, now: datetime | None = None) -> dict[str, Any]:
    now = now or datetime.now().replace(second=0, microsecond=0)
    data = dict(row)
    data["reminder_enabled"] = bool(data["reminder_enabled"])

    due_dt = parse_due_datetime(data["due_date"], data["due_time"])
    delta_seconds = int((due_dt - now).total_seconds())
    delta_minutes = delta_seconds // 60

    is_completed = data["status"] == "Completed"
    is_overdue = (not is_completed) and (due_dt < now)
    is_due_today = (not is_completed) and (due_dt.date() == now.date()) and (not is_overdue)
    reminder_trigger = due_dt - timedelta(minutes=int(data["reminder_minutes_before"]))
    is_reminder_due = (
        bool(data["reminder_enabled"])
        and (not is_completed)
        and (now >= reminder_trigger)
    )

    if is_completed:
        urgency = "completed"
    elif is_overdue:
        urgency = "overdue"
    elif is_due_today:
        urgency = "today"
    elif delta_minutes <= 48 * 60:
        urgency = "soon"
    else:
        urgency = "upcoming"

    data["due_iso"] = due_dt.isoformat(timespec="minutes")
    data["minutes_until_due"] = delta_minutes
    data["is_overdue"] = is_overdue
    data["is_due_today"] = is_due_today
    data["is_reminder_due"] = is_reminder_due
    data["urgency"] = urgency
    return data


class TaskRepository:
    def __init__(self, db_path: Path, reminder_window_hours: int = 48):
        self.db_path = db_path
        self.reminder_window_hours = reminder_window_hours

    def list_tasks(
        self,
        *,
        search: str = "",
        status: str = "",
        priority: str = "",
        category: str = "",
        course: str = "",
        due_filter: str = "",
        sort: str = "due_date",
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []

        if search:
            like = f"%{search.strip()}%"
            clauses.append("(title LIKE ? OR description LIKE ? OR course LIKE ? OR category LIKE ?)")
            params.extend([like, like, like, like])

        if status and status in STATUSES:
            clauses.append("status = ?")
            params.append(status)

        if priority and priority in PRIORITIES:
            clauses.append("priority = ?")
            params.append(priority)

        if category and category in CATEGORIES:
            clauses.append("category = ?")
            params.append(category)

        if course:
            clauses.append("LOWER(course) = LOWER(?)")
            params.append(course.strip())

        order_sql = SORT_FIELDS.get(sort, SORT_FIELDS["due_date"])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        query = f"SELECT * FROM tasks {where_sql} ORDER BY {order_sql}"

        now = datetime.now().replace(second=0, microsecond=0)
        conn = get_connection(self.db_path)
        try:
            rows = conn.execute(query, params).fetchall()
        finally:
            conn.close()

        tasks = [_format_row(r, now) for r in rows]

        if due_filter == "overdue":
            tasks = [t for t in tasks if t["is_overdue"]]
        elif due_filter == "today":
            tasks = [t for t in tasks if t["is_due_today"]]
        elif due_filter == "week":
            tasks = [
                t for t in tasks
                if t["status"] != "Completed" and 0 <= t["minutes_until_due"] <= 7 * 24 * 60
            ]
        elif due_filter == "upcoming":
            tasks = [t for t in tasks if t["status"] != "Completed" and not t["is_overdue"]]

        return tasks

    def get_task(self, task_id: int) -> dict[str, Any] | None:
        conn = get_connection(self.db_path)
        try:
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        finally:
            conn.close()
        return _format_row(row) if row else None

    def create_task(self, data: dict[str, Any]) -> dict[str, Any]:
        now_iso = datetime.now().replace(second=0, microsecond=0).isoformat(timespec="seconds")
        completed_at = now_iso if data["status"] == "Completed" else None

        conn = get_connection(self.db_path)
        try:
            cursor = conn.execute(
                """
                INSERT INTO tasks (
                    title, description, course, category, priority, status,
                    due_date, due_time, estimated_minutes,
                    reminder_enabled, reminder_minutes_before,
                    completed_at, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["title"],
                    data["description"],
                    data["course"],
                    data["category"],
                    data["priority"],
                    data["status"],
                    data["due_date"],
                    data["due_time"],
                    data["estimated_minutes"],
                    data["reminder_enabled"],
                    data["reminder_minutes_before"],
                    completed_at,
                    now_iso,
                    now_iso,
                ),
            )
            task_id = cursor.lastrowid
            conn.commit()
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        finally:
            conn.close()
        return _format_row(row)

    def update_task(self, task_id: int, updates: dict[str, Any]) -> dict[str, Any] | None:
        now_iso = datetime.now().replace(second=0, microsecond=0).isoformat(timespec="seconds")
        conn = get_connection(self.db_path)
        try:
            existing = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
            if not existing:
                return None

            merged = dict(existing)
            merged.update(updates)

            if "status" in updates:
                if updates["status"] == "Completed" and existing["status"] != "Completed":
                    merged["completed_at"] = now_iso
                elif updates["status"] != "Completed":
                    merged["completed_at"] = None

            merged["updated_at"] = now_iso

            conn.execute(
                """
                UPDATE tasks SET
                    title = ?,
                    description = ?,
                    course = ?,
                    category = ?,
                    priority = ?,
                    status = ?,
                    due_date = ?,
                    due_time = ?,
                    estimated_minutes = ?,
                    reminder_enabled = ?,
                    reminder_minutes_before = ?,
                    completed_at = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    merged["title"],
                    merged["description"],
                    merged["course"],
                    merged["category"],
                    merged["priority"],
                    merged["status"],
                    merged["due_date"],
                    merged["due_time"],
                    merged["estimated_minutes"],
                    merged["reminder_enabled"],
                    merged["reminder_minutes_before"],
                    merged["completed_at"],
                    merged["updated_at"],
                    task_id,
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        finally:
            conn.close()
        return _format_row(row)

    def delete_task(self, task_id: int) -> bool:
        conn = get_connection(self.db_path)
        try:
            cursor = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
            conn.commit()
            return cursor.rowcount > 0
        finally:
            conn.close()

    def get_courses(self) -> list[str]:
        conn = get_connection(self.db_path)
        try:
            rows = conn.execute(
                "SELECT DISTINCT course FROM tasks WHERE TRIM(course) != '' ORDER BY LOWER(course) ASC"
            ).fetchall()
        finally:
            conn.close()
        return [r[0] for r in rows]

    def get_reminders(self, window_hours: int | None = None) -> dict[str, Any]:
        hours = window_hours if window_hours is not None else self.reminder_window_hours
        window_minutes = hours * 60
        now = datetime.now().replace(second=0, microsecond=0)
        all_tasks = self.list_tasks(sort="due_date")

        overdue = []
        due_today = []
        due_soon = []
        triggered = []

        for task in all_tasks:
            if task["status"] == "Completed":
                continue
            if task["is_overdue"]:
                overdue.append(task)
            elif task["is_due_today"]:
                due_today.append(task)
            elif 0 <= task["minutes_until_due"] <= window_minutes:
                due_soon.append(task)

            if task["is_reminder_due"]:
                triggered.append(task)

        return {
            "window_hours": hours,
            "generated_at": now.isoformat(timespec="seconds"),
            "counts": {
                "overdue": len(overdue),
                "due_today": len(due_today),
                "due_soon": len(due_soon),
                "active_alerts": len(triggered),
                "total_attention": len(overdue) + len(due_today) + len(due_soon),
            },
            "overdue": overdue,
            "due_today": due_today,
            "due_soon": due_soon,
            "triggered": triggered,
        }

    def get_dashboard(self) -> dict[str, Any]:
        now = datetime.now().replace(second=0, microsecond=0)
        today = now.date()
        all_tasks = self.list_tasks(sort="due_date")

        total = len(all_tasks)
        status_counts = {s: 0 for s in STATUSES}
        priority_counts = {p: 0 for p in PRIORITIES}
        category_counts = {c: 0 for c in CATEGORIES}
        category_completed = {c: 0 for c in CATEGORIES}
        course_totals: dict[str, dict[str, int]] = {}

        overdue_count = 0
        due_today_count = 0
        due_week_count = 0
        study_minutes_remaining = 0
        study_minutes_completed = 0

        for task in all_tasks:
            status_counts[task["status"]] += 1
            priority_counts[task["priority"]] += 1
            category_counts[task["category"]] += 1
            if task["status"] == "Completed":
                category_completed[task["category"]] += 1
                study_minutes_completed += int(task["estimated_minutes"])
            else:
                study_minutes_remaining += int(task["estimated_minutes"])
                if task["is_overdue"]:
                    overdue_count += 1
                elif task["is_due_today"]:
                    due_today_count += 1
                if 0 <= task["minutes_until_due"] <= 7 * 24 * 60:
                    due_week_count += 1

            course_name = task["course"] or "General"
            bucket = course_totals.setdefault(course_name, {"total": 0, "completed": 0})
            bucket["total"] += 1
            if task["status"] == "Completed":
                bucket["completed"] += 1

        # Next 7 days workload breakdown
        next_7_days = []
        for offset in range(7):
            d = today + timedelta(days=offset)
            d_str = d.strftime("%Y-%m-%d")
            day_tasks = [t for t in all_tasks if t["due_date"] == d_str]
            next_7_days.append(
                {
                    "date": d_str,
                    "label": d.strftime("%a"),
                    "day_num": d.strftime("%d"),
                    "total": len(day_tasks),
                    "completed": sum(1 for t in day_tasks if t["status"] == "Completed"),
                    "pending": sum(1 for t in day_tasks if t["status"] != "Completed"),
                    "minutes": sum(
                        int(t["estimated_minutes"]) for t in day_tasks if t["status"] != "Completed"
                    ),
                }
            )

        upcoming = [t for t in all_tasks if t["status"] != "Completed"][:6]
        completion_rate = round((status_counts["Completed"] / total) * 100) if total > 0 else 0

        courses = sorted(
            [
                {
                    "name": name,
                    "total": vals["total"],
                    "completed": vals["completed"],
                    "rate": round((vals["completed"] / vals["total"]) * 100) if vals["total"] else 0,
                }
                for name, vals in course_totals.items()
            ],
            key=lambda item: (-item["total"], item["name"].lower()),
        )

        reminders = self.get_reminders()

        return {
            "generated_at": now.isoformat(timespec="seconds"),
            "summary": {
                "total": total,
                "pending": status_counts["Pending"],
                "in_progress": status_counts["In Progress"],
                "completed": status_counts["Completed"],
                "completion_rate": completion_rate,
                "overdue": overdue_count,
                "due_today": due_today_count,
                "due_this_week": due_week_count,
                "active_alerts": reminders["counts"]["active_alerts"],
                "study_minutes_remaining": study_minutes_remaining,
                "study_minutes_completed": study_minutes_completed,
            },
            "by_status": status_counts,
            "by_priority": priority_counts,
            "by_category": [
                {
                    "name": c,
                    "total": category_counts[c],
                    "completed": category_completed[c],
                    "active": category_counts[c] - category_completed[c],
                }
                for c in CATEGORIES
            ],
            "by_course": courses,
            "next_7_days": next_7_days,
            "upcoming_tasks": upcoming,
            "reminders": reminders["counts"],
        }
