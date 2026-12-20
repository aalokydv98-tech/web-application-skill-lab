"""Validation helpers and domain constants for Student Task Manager."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

CATEGORIES = ("Assignment", "Homework", "Project", "Study Schedule")
PRIORITIES = ("High", "Medium", "Low")
STATUSES = ("Pending", "In Progress", "Completed")
SORT_FIELDS = {
    "due_date": "due_date ASC, due_time ASC, id DESC",
    "due_date_desc": "due_date DESC, due_time DESC, id DESC",
    "priority": (
        "CASE priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END ASC, "
        "due_date ASC, due_time ASC"
    ),
    "status": (
        "CASE status WHEN 'In Progress' THEN 1 WHEN 'Pending' THEN 2 ELSE 3 END ASC, "
        "due_date ASC, due_time ASC"
    ),
    "created_at": "created_at DESC, id DESC",
    "title": "LOWER(title) ASC, id DESC",
}


class ValidationError(ValueError):
    """Raised when user input fails validation."""

    def __init__(self, message: str, field_errors: dict[str, str] | None = None):
        super().__init__(message)
        self.message = message
        self.field_errors = field_errors or {}


def _clean_text(value: Any, max_len: int) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        return str(value).strip()
    return value.strip()[:max_len]


def _parse_date(raw: str) -> str:
    try:
        parsed = datetime.strptime(raw, "%Y-%m-%d")
    except ValueError as exc:
        raise ValueError("Use YYYY-MM-DD format.") from exc
    return parsed.strftime("%Y-%m-%d")


def _parse_time(raw: str) -> str:
    if not raw:
        return "23:59"
    for fmt in ("%H:%M", "%H:%M:%S"):
        try:
            parsed = datetime.strptime(raw, fmt)
            return parsed.strftime("%H:%M")
        except ValueError:
            continue
    raise ValueError("Use HH:MM (24-hour) format.")


def _parse_reminder_minutes(raw: Any) -> int:
    if raw is None or raw == "":
        return 1440
    try:
        minutes = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("Reminder lead time must be a number of minutes.") from exc
    if minutes < 0 or minutes > 43200:
        raise ValueError("Reminder lead time must be between 0 and 43,200 minutes (30 days).")
    return minutes


def _parse_estimated_minutes(raw: Any) -> int:
    if raw is None or raw == "":
        return 60
    try:
        minutes = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("Estimated duration must be a number of minutes.") from exc
    if minutes < 5 or minutes > 10080:
        raise ValueError("Estimated duration must be between 5 and 10,080 minutes.")
    return minutes


def _parse_bool(raw: Any, default: bool = True) -> bool:
    if raw is None:
        return default
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, int):
        return raw != 0
    if isinstance(raw, str):
        lowered = raw.strip().lower()
        if lowered in ("1", "true", "yes", "on"):
            return True
        if lowered in ("0", "false", "no", "off"):
            return False
    return default


def validate_task_payload(payload: Any, partial: bool = False) -> dict[str, Any]:
    """Validate and normalize a task creation or update payload."""
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    errors: dict[str, str] = {}
    cleaned: dict[str, Any] = {}

    if not partial or "title" in payload:
        title = _clean_text(payload.get("title"), 160)
        if not title:
            errors["title"] = "Task title is required."
        elif len(title) < 2:
            errors["title"] = "Task title must be at least 2 characters."
        else:
            cleaned["title"] = title

    if not partial or "description" in payload:
        raw_desc = payload.get("description")
        if raw_desc is None:
            cleaned["description"] = ""
        elif not isinstance(raw_desc, str):
            errors["description"] = "Description must be text."
        elif len(raw_desc) > 2000:
            errors["description"] = "Description cannot exceed 2,000 characters."
        else:
            cleaned["description"] = raw_desc.strip()

    if not partial or "course" in payload:
        course = _clean_text(payload.get("course"), 80)
        cleaned["course"] = course

    if not partial or "category" in payload:
        category = _clean_text(payload.get("category") or "Assignment", 40)
        if category not in CATEGORIES:
            errors["category"] = f"Category must be one of: {', '.join(CATEGORIES)}."
        else:
            cleaned["category"] = category

    if not partial or "priority" in payload:
        priority = _clean_text(payload.get("priority") or "Medium", 20)
        if priority not in PRIORITIES:
            errors["priority"] = f"Priority must be one of: {', '.join(PRIORITIES)}."
        else:
            cleaned["priority"] = priority

    if not partial or "status" in payload:
        status = _clean_text(payload.get("status") or "Pending", 20)
        if status not in STATUSES:
            errors["status"] = f"Status must be one of: {', '.join(STATUSES)}."
        else:
            cleaned["status"] = status

    if not partial or "due_date" in payload:
        raw_date = _clean_text(payload.get("due_date"), 20)
        if not raw_date:
            errors["due_date"] = "Due date is required."
        else:
            try:
                cleaned["due_date"] = _parse_date(raw_date)
            except ValueError as exc:
                errors["due_date"] = str(exc)

    if not partial or "due_time" in payload:
        raw_time = _clean_text(payload.get("due_time"), 20)
        try:
            cleaned["due_time"] = _parse_time(raw_time)
        except ValueError as exc:
            errors["due_time"] = str(exc)

    if not partial or "estimated_minutes" in payload:
        try:
            cleaned["estimated_minutes"] = _parse_estimated_minutes(payload.get("estimated_minutes"))
        except ValueError as exc:
            errors["estimated_minutes"] = str(exc)

    if not partial or "reminder_enabled" in payload:
        cleaned["reminder_enabled"] = 1 if _parse_bool(payload.get("reminder_enabled"), default=True) else 0

    if not partial or "reminder_minutes_before" in payload:
        try:
            cleaned["reminder_minutes_before"] = _parse_reminder_minutes(
                payload.get("reminder_minutes_before")
            )
        except ValueError as exc:
            errors["reminder_minutes_before"] = str(exc)

    if errors:
        raise ValidationError("Please fix the highlighted fields.", errors)

    if partial and not cleaned:
        raise ValidationError("No valid fields provided to update.")

    return cleaned


def parse_due_datetime(due_date: str, due_time: str) -> datetime:
    """Combine YYYY-MM-DD and HH:MM strings into a local naive datetime."""
    safe_time = due_time or "23:59"
    try:
        return datetime.strptime(f"{due_date} {safe_time}", "%Y-%m-%d %H:%M")
    except ValueError:
        return datetime.strptime(due_date, "%Y-%m-%d") + timedelta(hours=23, minutes=59)
