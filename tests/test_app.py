"""Unit and HTTP API integration tests for Student Task Manager."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from app.config import Config
from app.database import init_db
from app.repository import TaskRepository
from app.validation import ValidationError, validate_task_payload
from server import create_server


def _day(offset: int = 0) -> str:
    return (datetime.now() + timedelta(days=offset)).strftime("%Y-%m-%d")


class ValidationTests(unittest.TestCase):
    def test_valid_payload(self) -> None:
        cleaned = validate_task_payload(
            {
                "title": "  Linear Algebra Quiz Prep  ",
                "category": "Study Schedule",
                "priority": "High",
                "status": "Pending",
                "due_date": _day(2),
                "due_time": "18:30",
                "estimated_minutes": 90,
                "reminder_enabled": True,
                "reminder_minutes_before": 720,
            }
        )
        self.assertEqual(cleaned["title"], "Linear Algebra Quiz Prep")
        self.assertEqual(cleaned["category"], "Study Schedule")
        self.assertEqual(cleaned["reminder_enabled"], 1)

    def test_missing_title_and_bad_date(self) -> None:
        with self.assertRaises(ValidationError) as ctx:
            validate_task_payload({"title": " ", "due_date": "20-12-2026"})
        self.assertIn("title", ctx.exception.field_errors)
        self.assertIn("due_date", ctx.exception.field_errors)

    def test_invalid_category_and_status(self) -> None:
        with self.assertRaises(ValidationError) as ctx:
            validate_task_payload(
                {
                    "title": "Lab",
                    "due_date": _day(1),
                    "category": "Invalid",
                    "status": "Done",
                }
            )
        self.assertIn("category", ctx.exception.field_errors)
        self.assertIn("status", ctx.exception.field_errors)


class RepositoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test_tasks.db"
        init_db(self.db_path, seed_sample_data=False)
        self.repo = TaskRepository(self.db_path, reminder_window_hours=48)

    def tearDown(self) -> None:
        self.tmpdir.cleanup()

    def test_crud_search_dashboard_and_reminders(self) -> None:
        overdue = self.repo.create_task(
            validate_task_payload(
                {
                    "title": "Chemistry Lab Report",
                    "description": "Titration results",
                    "course": "Chemistry",
                    "category": "Assignment",
                    "priority": "High",
                    "status": "Pending",
                    "due_date": _day(-1),
                    "due_time": "12:00",
                    "estimated_minutes": 60,
                    "reminder_enabled": True,
                    "reminder_minutes_before": 1440,
                }
            )
        )
        upcoming = self.repo.create_task(
            validate_task_payload(
                {
                    "title": "History Essay Draft",
                    "course": "History",
                    "category": "Project",
                    "priority": "Medium",
                    "status": "In Progress",
                    "due_date": _day(1),
                    "due_time": "23:59",
                    "estimated_minutes": 120,
                    "reminder_enabled": True,
                    "reminder_minutes_before": 2880,
                }
            )
        )

        # Persistence check via fresh repository instance
        fresh_repo = TaskRepository(self.db_path)
        self.assertEqual(len(fresh_repo.list_tasks()), 2)

        # Search and filters
        found = fresh_repo.list_tasks(search="Titration")
        self.assertEqual([t["id"] for t in found], [overdue["id"]])

        # Reminders
        reminders = fresh_repo.get_reminders(window_hours=48)
        self.assertEqual(reminders["counts"]["overdue"], 1)
        self.assertEqual(reminders["counts"]["due_soon"], 1)
        self.assertGreaterEqual(reminders["counts"]["active_alerts"], 2)

        # Update status to Completed
        updated = fresh_repo.update_task(overdue["id"], {"status": "Completed"})
        self.assertIsNotNone(updated)
        self.assertEqual(updated["status"], "Completed")
        self.assertIsNotNone(updated["completed_at"])

        # Dashboard metrics
        dash = fresh_repo.get_dashboard()
        self.assertEqual(dash["summary"]["total"], 2)
        self.assertEqual(dash["summary"]["completed"], 1)
        self.assertEqual(dash["summary"]["completion_rate"], 50)
        self.assertEqual(dash["summary"]["overdue"], 0)
        self.assertEqual(len(dash["next_7_days"]), 7)

        # Delete
        self.assertTrue(fresh_repo.delete_task(upcoming["id"]))
        self.assertIsNone(fresh_repo.get_task(upcoming["id"]))


class HttpApiIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmpdir = tempfile.TemporaryDirectory()
        cfg = Config(
            host="127.0.0.1",
            port=0,
            db_path=Path(cls.tmpdir.name) / "api_test.db",
            reminder_window_hours=48,
            seed_sample_data=True,
            max_body_bytes=65536,
            app_secret="test-secret",
            debug=False,
        )
        cls.server = create_server(cfg)
        cls.port = cls.server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)
        cls.tmpdir.cleanup()

    def _req(self, method: str, path: str, body: dict | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urlopen(req) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, (json.loads(raw) if "application/json" in resp.headers.get("Content-Type", "") else raw)
        except HTTPError as err:
            raw = err.read().decode("utf-8")
            return err.code, json.loads(raw)

    def test_static_index_and_health(self) -> None:
        status, html = self._req("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("Student Task Manager", html)

        status, health = self._req("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(health["status"], "ok")

    def test_full_api_lifecycle_and_errors(self) -> None:
        # Seeded data exists
        status, listed = self._req("GET", "/api/tasks")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(listed["count"], 1)

        # Bad payload returns 400 with field errors
        status, err = self._req("POST", "/api/tasks", {"title": ""})
        self.assertEqual(status, 400)
        self.assertIn("field_errors", err)

        # Create
        status, created = self._req(
            "POST",
            "/api/tasks",
            {
                "title": "Physics Lab Viva Prep",
                "course": "Physics",
                "category": "Study Schedule",
                "priority": "High",
                "status": "Pending",
                "due_date": _day(2),
                "due_time": "10:00",
                "estimated_minutes": 45,
            },
        )
        self.assertEqual(status, 201)
        task_id = created["task"]["id"]

        # Patch status
        status, patched = self._req("PATCH", f"/api/tasks/{task_id}", {"status": "In Progress"})
        self.assertEqual(status, 200)
        self.assertEqual(patched["task"]["status"], "In Progress")

        # Dashboard and reminders
        status, dash = self._req("GET", "/api/dashboard")
        self.assertEqual(status, 200)
        self.assertIn("summary", dash)

        status, rem = self._req("GET", "/api/reminders?window_hours=72")
        self.assertEqual(status, 200)
        self.assertEqual(rem["window_hours"], 72)

        # Delete
        status, deleted = self._req("DELETE", f"/api/tasks/{task_id}")
        self.assertEqual(status, 200)
        self.assertTrue(deleted["deleted"])

        # Confirm 404 after delete
        status, missing = self._req("GET", f"/api/tasks/{task_id}")
        self.assertEqual(status, 404)
        self.assertIn("error", missing)

    def test_path_traversal_blocked(self) -> None:
        status, _ = self._req("GET", "/../server.py")
        self.assertIn(status, (403, 404))


if __name__ == "__main__":
    unittest.main()
